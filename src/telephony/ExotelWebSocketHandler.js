/**
 * ExotelWebSocketHandler.js
 *
 * Manages the Exotel WebSocket connection for a single call.
 * Exotel streams bidirectional audio over WebSocket when a call connects.
 *
 * Events from Exotel (inbound):
 *   - connected   : initial handshake
 *   - start       : call has been answered, streaming begins
 *   - media       : audio chunk (base64 µ-law)
 *   - dtmf        : caller pressed a keypad button
 *   - stop        : call ended
 *
 * Events to Exotel (outbound):
 *   - media       : audio chunk to play to caller (base64 µ-law)
 *   - stop        : end the call
 *   - transfer    : transfer to a human agent
 */

const { VoiceAgentOrchestrator } = require('../VoiceAgentOrchestrator');
const { SmsClient } = require('../telephony/SmsClient');
const config = require('../../config');

class ExotelWebSocketHandler {
  constructor(ws) {
    this.ws = ws;
    this.orchestrator = null;
    this.callSid = null;
    this.callerNumber = null;
    this.sms = new SmsClient();

    // Silence detection: if no audio for N ms after speech detected, treat as end-of-speech
    this._silenceTimer = null;
    this._isSpeaking = false;

    ws.on('message', data => this._onMessage(data));
    ws.on('close', () => this._onClose());
    ws.on('error', err => console.error('[WS] Error:', err.message));

    // Wire orchestrator-level events back to this WebSocket
    // (orchestrator calls ws.emit('transfer') or ws.emit('end_call'))
    ws.on('transfer', ({ callSid }) => this._transferCall(callSid));
    ws.on('end_call', ({ callSid }) => this._endCall(callSid));
  }

  // ─── Inbound WebSocket message handler ───────────────────────────────────

  async _onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    switch (msg.event) {

      case 'connected':
        console.log('[WS] Exotel connected');
        break;

      case 'start':
        // Extract call metadata from Exotel's start event
        this.callSid = msg.start?.callSid || msg.start?.call_sid;
        this.callerNumber = msg.start?.customParameters?.caller_number
          || msg.start?.from;

        console.log(`[WS] Call started sid=${this.callSid} caller=${this.callerNumber}`);

        // Create one orchestrator per call
        this.orchestrator = new VoiceAgentOrchestrator(
          this.callSid,
          this.callerNumber,
          this.ws
        );

        // Kick off the greeting
        await this.orchestrator.start();
        break;

      case 'media':
        if (!this.orchestrator) break;

        // Exotel sends audio as base64 — decode to buffer before feeding STT
        const audioBuffer = Buffer.from(msg.media.payload, 'base64');
        this.orchestrator.onAudioChunk(audioBuffer);
        this._handleSilenceDetection(audioBuffer);
        break;

      case 'dtmf':
        if (!this.orchestrator) break;
        const digit = msg.dtmf?.digit;
        if (digit) await this.orchestrator.onDTMFDigit(digit);
        break;

      case 'stop':
        console.log(`[WS] Call stopped sid=${this.callSid}`);
        this._clearSilenceTimer();
        break;

      default:
        break;
    }
  }

  // ─── Silence detection (Exotel doesn't always send an end-of-speech event) ─

  _handleSilenceDetection(audioBuffer) {
    // Simple energy-based voice activity detection:
    // if audio buffer is all near-zero (silence), start the silence timer.
    const energy = audioBuffer.reduce((sum, byte) => sum + Math.abs(byte - 128), 0) / audioBuffer.length;
    const isSilent = energy < config.stt.silenceEnergyThreshold; // e.g. 5

    if (!isSilent) {
      this._isSpeaking = true;
      this._clearSilenceTimer();
    } else if (this._isSpeaking) {
      // Was speaking, now silent → start countdown
      if (!this._silenceTimer) {
        this._silenceTimer = setTimeout(async () => {
          this._isSpeaking = false;
          this._silenceTimer = null;
          if (this.orchestrator) {
            await this.orchestrator.onSpeechEnd();
          }
        }, config.stt.silenceTimeoutMs); // e.g. 1500ms
      }
    }
  }

  _clearSilenceTimer() {
    if (this._silenceTimer) {
      clearTimeout(this._silenceTimer);
      this._silenceTimer = null;
    }
  }

  // ─── Send audio back to caller ────────────────────────────────────────────

  send(audioBuffer) {
    const msg = JSON.stringify({
      event: 'media',
      media: {
        payload: audioBuffer.toString('base64'),
      },
    });
    if (this.ws.readyState === this.ws.OPEN) {
      this.ws.send(msg);
    }
  }

  // ─── Call control ─────────────────────────────────────────────────────────

  async _transferCall(callSid) {
    // Send SMS to caller with helpline number before transferring
    if (this.callerNumber) {
      await this.sms.send(
        this.callerNumber,
        config.sms.transferMessage
      );
    }

    // Exotel transfer: send a stop event with transfer instructions
    // (actual transfer done via Exotel REST API — see ExotelRestClient)
    this.ws.send(JSON.stringify({ event: 'transfer', callSid }));
  }

  async _endCall(callSid) {
    // Send SMS with complaint ID + tracking link
    if (this.callerNumber) {
      await this.sms.send(
        this.callerNumber,
        config.sms.complaintReceivedMessage
      );
    }
    this.ws.send(JSON.stringify({ event: 'stop', callSid }));
  }

  _onClose() {
    this._clearSilenceTimer();
    if (this.orchestrator) {
      this.orchestrator = null;
    }
  }
}

module.exports = { ExotelWebSocketHandler };
