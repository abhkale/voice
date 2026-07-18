/**
 * StreamingSTTClient.js
 *
 * Wraps Google Cloud Speech-to-Text streaming API.
 *
 * Key features:
 *   - Uses phone_call model (tuned for 8kHz narrowband audio from Exotel)
 *   - Hindi + Marathi language support with code-switching
 *   - Phrase hints / speech adaptation for BMC-domain vocabulary
 *   - Returns per-word confidence scores so orchestrator can decide
 *     whether to trust the transcript or ask for clarification
 */

const speech = require('@google-cloud/speech');
const { Transform } = require('stream');

// ─── BMC domain vocabulary for phrase hints ───────────────────────────────────
// Google STT uses these to bias recognition toward domain-specific words.
// Include ward names, locality names, and common complaint phrases.
const PHRASE_HINTS = [
  // Complaint types
  'टँकर आला नाही', 'टँकर उशिरा आला', 'पाणी नाही', 'पाणी गंदे आहे',
  'tanker nahi aaya', 'tanker late hai', 'paani nahi', 'supply band hai',
  'driver ne galat kiya', 'driver ne maara',
  // BMC ward names (all 24 wards)
  'A ward', 'B ward', 'C ward', 'D ward', 'E ward', 'F North', 'F South',
  'G North', 'G South', 'H East', 'H West', 'K East', 'K West', 'L ward',
  'M East', 'M West', 'N ward', 'P North', 'P South', 'R Central',
  'R North', 'R South', 'S ward', 'T ward',
  // Common Mumbai localities
  'Dharavi', 'Kurla', 'Bandra', 'Andheri', 'Borivali', 'Mulund',
  'Ghatkopar', 'Govandi', 'Mankhurd', 'Vikhroli', 'Chembur', 'Worli',
  'Parel', 'Dadar', 'Wadala', 'Sewri', 'Matunga', 'Sion',
  // Numbers that matter
  'एक', 'दोन', 'तीन', 'चार', 'पाच', 'सहा', 'सात', 'आठ', 'नऊ', 'दहा',
];

class StreamingSTTClient {
  constructor({ language = 'hi-IN' }) {
    this.language = language;
    this.client = new speech.SpeechClient();
    this._recognizeStream = null;
    this._pendingResolve = null;
    this._finalTranscript = '';
    this._finalConfidence = 0;
    this._wordConfidences = [];
  }

  // ─── Start listening — call once per speaking turn ──────────────────────

  startListening() {
    this._finalTranscript = '';
    this._finalConfidence = 0;
    this._wordConfidences = [];
    this._pendingResolve = null;

    const request = {
      config: {
        encoding: 'MULAW',       // Exotel streams µ-law encoded audio
        sampleRateHertz: 8000,   // Standard telephony narrowband
        languageCode: this.language,

        // Second language for code-switched Hindi-Marathi calls
        alternativeLanguageCodes: ['mr-IN', 'en-IN'],

        // phone_call model is specifically tuned for 8kHz narrowband audio
        // — much better accuracy than the default model on phone audio
        model: 'phone_call',
        useEnhanced: true,

        // Enable per-word confidence — essential for our low-confidence detection
        enableWordTimeOffsets: false,
        enableWordConfidence: true,

        // Domain vocabulary biasing
        speechContexts: [
          {
            phrases: PHRASE_HINTS,
            boost: 15, // 15 is aggressive — suits a narrow domain like BMC complaints
          },
        ],

        // Noise robustness
        metadata: {
          interactionType: 'PHONE_CALL',
          microphoneDistance: 'NEARFIELD',
          originalMediaType: 'AUDIO',
          recordingDeviceType: 'PHONE_LINE',
        },
      },
      interimResults: false, // We only act on final results
    };

    this._recognizeStream = this.client
      .streamingRecognize(request)
      .on('error', err => {
        console.error('[STT] Stream error:', err.message);
        if (this._pendingResolve) {
          this._pendingResolve({
            transcript: '',
            confidence: 0,
            words: [],
          });
        }
      })
      .on('data', data => {
        const result = data.results?.[0];
        if (!result?.isFinal) return;

        const alt = result.alternatives?.[0];
        if (!alt) return;

        this._finalTranscript = alt.transcript || '';
        this._finalConfidence = alt.confidence ?? 0;
        this._wordConfidences = (alt.words || []).map(w => ({
          word: w.word,
          confidence: w.confidence ?? 0,
        }));
      });
  }

  // ─── Write audio chunk from Exotel WebSocket ────────────────────────────

  write(audioBuffer) {
    if (this._recognizeStream && !this._recognizeStream.destroyed) {
      this._recognizeStream.write(audioBuffer);
    }
  }

  // ─── Finalise — called when Exotel signals end-of-speech ───────────────

  finalise() {
    return new Promise(resolve => {
      this._pendingResolve = resolve;

      if (this._recognizeStream) {
        this._recognizeStream.end();
        // Give STT up to 5s to return the final result
        const timeout = setTimeout(() => {
          resolve({ transcript: '', confidence: 0, words: [] });
        }, 5000);

        this._recognizeStream.once('finish', () => {
          clearTimeout(timeout);
          resolve({
            transcript: this._finalTranscript,
            confidence: this._finalConfidence,
            words: this._wordConfidences,
          });
        });
      } else {
        resolve({ transcript: '', confidence: 0, words: [] });
      }
    });
  }

  destroy() {
    if (this._recognizeStream && !this._recognizeStream.destroyed) {
      this._recognizeStream.destroy();
    }
  }
}

module.exports = { StreamingSTTClient };
