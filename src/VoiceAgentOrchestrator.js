/**
 * VoiceAgentOrchestrator.js
 *
 * Core brain of the AI voice agent.
 * Manages the full call lifecycle:
 *   Exotel WebSocket → STT → Claude LLM → TTS → back to caller
 *
 * Also handles:
 *   - Confidence-threshold retries
 *   - DTMF fallback after repeated STT failures
 *   - Circuit breaker (max turns → human transfer)
 */

const { StreamingSTTClient } = require('./stt/StreamingSTTClient');
const { TTSClient } = require('./tts/TTSClient');
const { ClauseAgentClient } = require('./llm/ClaudeAgentClient');
const { ComplaintRepository } = require('./db/ComplaintRepository');
const { transcriptionQueue } = require('./queues/transcriptionQueue');
const config = require('../config');

const AGENT_STATE = {
  GREETING: 'GREETING',
  COLLECTING: 'COLLECTING',
  CLARIFYING: 'CLARIFYING',
  DTMF_FALLBACK: 'DTMF_FALLBACK',
  CONFIRMING: 'CONFIRMING',
  TRANSFERRING: 'TRANSFERRING',
  ENDED: 'ENDED',
};

const MAX_TURNS = 10;                  // circuit breaker — max back-and-forths
const MAX_CLARIFY_RETRIES = 2;         // retries before DTMF fallback
const STT_CONFIDENCE_THRESHOLD = 0.60; // below this → trigger clarification

class VoiceAgentOrchestrator {
  constructor(callSid, callerNumber, ws) {
    this.callSid = callSid;
    this.callerNumber = callerNumber;
    this.ws = ws;               // Exotel WebSocket connection for bidirectional audio

    this.state = AGENT_STATE.GREETING;
    this.turnCount = 0;
    this.clarifyRetries = 0;

    // Accumulated complaint context — filled turn by turn
    this.complaintContext = {
      ward: null,
      category: null,
      description: null,
      locality: null,
    };

    // Full conversation history for Claude (multi-turn)
    this.conversationHistory = [];

    // Low-confidence transcript segments accumulated for human review
    this.lowConfidenceSegments = [];

    this.stt = new StreamingSTTClient({ language: config.stt.language });
    this.tts = new TTSClient({ language: config.tts.language });
    this.agent = new ClauseAgentClient();
    this.db = new ComplaintRepository();
  }

  // ─── Entry point called by Exotel WebSocket handler ──────────────────────

  async start() {
    await this._playAndListen(config.prompts.greeting);
  }

  /**
   * Called by Exotel WebSocket handler on each incoming audio chunk.
   * Feeds raw PCM audio into the streaming STT client.
   */
  onAudioChunk(audioBuffer) {
    this.stt.write(audioBuffer);
  }

  /**
   * Called when Exotel signals the caller has stopped speaking
   * (via silence detection or Exotel's speech-end event).
   * Finalises the STT transcript and drives the agent forward.
   */
  async onSpeechEnd() {
    const { transcript, confidence, words } = await this.stt.finalise();
    await this._handleTranscript(transcript, confidence, words);
  }

  /**
   * Called by Exotel WebSocket handler when a DTMF digit is pressed.
   * Only active when state === DTMF_FALLBACK.
   */
  async onDTMFDigit(digit) {
    if (this.state !== AGENT_STATE.DTMF_FALLBACK) return;
    await this._handleDTMFInput(digit);
  }

  // ─── Core transcript handler ──────────────────────────────────────────────

  async _handleTranscript(transcript, confidence, words) {
    console.log(`[${this.callSid}] STT transcript="${transcript}" confidence=${confidence}`);

    // ① Low-confidence → log segment and ask to repeat
    if (confidence < STT_CONFIDENCE_THRESHOLD) {
      this.lowConfidenceSegments.push({ transcript, confidence, turn: this.turnCount });
      this.clarifyRetries++;

      if (this.clarifyRetries > MAX_CLARIFY_RETRIES) {
        // Repeated failures → switch to DTMF fallback
        await this._enterDTMFFallback();
        return;
      }

      this.state = AGENT_STATE.CLARIFYING;
      await this._speak(config.prompts.didNotCatch);
      return;
    }

    // ② Good transcript — reset clarify counter, send to Claude
    this.clarifyRetries = 0;
    await this._runAgentTurn(transcript);
  }

  // ─── Claude LLM agent turn ────────────────────────────────────────────────

  async _runAgentTurn(userText) {
    this.turnCount++;

    // Circuit breaker: too many turns → transfer to human
    if (this.turnCount > MAX_TURNS) {
      await this._transferToHuman();
      return;
    }

    // Append user message to conversation history
    this.conversationHistory.push({ role: 'user', content: userText });

    const { action, payload, replyText } = await this.agent.think(
      this.conversationHistory,
      this.complaintContext
    );

    // Append assistant response to history
    this.conversationHistory.push({ role: 'assistant', content: replyText });

    if (action === 'ASK') {
      // Agent needs more information — speak the follow-up question
      this.state = AGENT_STATE.COLLECTING;
      await this._speak(replyText);

    } else if (action === 'CLARIFY') {
      // Agent detected something unclear in what was said — targeted clarification
      this.state = AGENT_STATE.CLARIFYING;
      await this._speak(replyText);

    } else if (action === 'LOG_COMPLAINT') {
      // Agent has all fields — update context and create ticket
      this.complaintContext = { ...this.complaintContext, ...payload };
      await this._logComplaint(replyText);

    } else if (action === 'TRANSFER') {
      await this._transferToHuman();
    }
  }

  // ─── Complaint logging ────────────────────────────────────────────────────

  async _logComplaint(confirmationText) {
    this.state = AGENT_STATE.CONFIRMING;

    const complaintId = await this.db.create({
      source: 'ai_voice_call',
      callSid: this.callSid,
      callerNumber: this.callerNumber,
      ward: this.complaintContext.ward,
      category: this.complaintContext.category,
      description: this.complaintContext.description,
      locality: this.complaintContext.locality,
      fullTranscript: this.conversationHistory,
      lowConfidenceSegments: this.lowConfidenceSegments,
      needsReview: this.lowConfidenceSegments.length > 0,
      status: 'pending_review',
    });

    // Queue async job to store recording (Exotel gives URL after call ends)
    await transcriptionQueue.add('store-recording', {
      callSid: this.callSid,
      complaintId,
    });

    // Speak confirmation with the actual complaint ID
    const msg = confirmationText.replace('{COMPLAINT_ID}', complaintId);
    await this._speak(msg);

    this.state = AGENT_STATE.ENDED;
    this._endCall();
  }

  // ─── DTMF fallback (triggered after repeated STT failures) ───────────────

  async _enterDTMFFallback() {
    this.state = AGENT_STATE.DTMF_FALLBACK;
    this.dtmfBuffer = '';
    this.dtmfExpecting = this._nextMissingField();

    const prompt = config.prompts.dtmfFallback[this.dtmfExpecting];
    await this._speak(prompt);
  }

  async _handleDTMFInput(digit) {
    if (digit === '#') {
      // # confirms end of DTMF input (e.g., ward "12#")
      const value = this.dtmfBuffer.trim();
      this.complaintContext[this.dtmfExpecting] = value;
      this.dtmfBuffer = '';
      this.clarifyRetries = 0;

      const next = this._nextMissingField();
      if (next) {
        this.dtmfExpecting = next;
        await this._speak(config.prompts.dtmfFallback[next]);
      } else {
        // All required fields collected via DTMF — log complaint
        await this._logComplaint(config.prompts.complaintConfirmation);
      }
    } else {
      this.dtmfBuffer += digit;
    }
  }

  _nextMissingField() {
    const required = ['ward', 'category'];
    return required.find(f => !this.complaintContext[f]) || null;
  }

  // ─── Human transfer ───────────────────────────────────────────────────────

  async _transferToHuman() {
    this.state = AGENT_STATE.TRANSFERRING;
    await this._speak(config.prompts.transferring);
    // Signal Exotel to transfer via REST API (handled by ExotelWebhookHandler)
    this.ws.emit('transfer', { callSid: this.callSid });
  }

  // ─── Audio helpers ────────────────────────────────────────────────────────

  async _speak(text) {
    const audioBuffer = await this.tts.synthesise(text);
    this.ws.send(audioBuffer);
  }

  async _playAndListen(text) {
    await this._speak(text);
    this.stt.startListening();
  }

  _endCall() {
    this.stt.destroy();
    this.ws.emit('end_call', { callSid: this.callSid });
  }
}

module.exports = { VoiceAgentOrchestrator };
