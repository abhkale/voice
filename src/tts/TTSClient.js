/**
 * TTSClient.js
 *
 * Wraps Google Cloud Text-to-Speech.
 * Synthesises Hindi/Marathi text and returns µ-law encoded audio
 * that Exotel can stream back to the caller at 8kHz.
 *
 * Caches frequently used prompts (greetings, standard messages)
 * to avoid repeated API calls and reduce latency.
 */

const textToSpeech = require('@google-cloud/text-to-speech');
const NodeCache = require('node-cache');

// Cache synthesised audio for static prompts — TTL 1 hour
const audioCache = new NodeCache({ stdTTL: 3600 });

// ─── Voice configs by language ────────────────────────────────────────────────
// Google TTS has native Hindi and Marathi WaveNet voices.
// WaveNet > Standard for naturalness — worth the extra cost for civic-facing calls.
const VOICES = {
  'hi-IN': {
    languageCode: 'hi-IN',
    name: 'hi-IN-Wavenet-D', // Female Hindi voice — tends to sound more approachable
    ssmlGender: 'FEMALE',
  },
  'mr-IN': {
    languageCode: 'mr-IN',
    name: 'mr-IN-Wavenet-A', // Female Marathi voice
    ssmlGender: 'FEMALE',
  },
};

class TTSClient {
  constructor({ language = 'hi-IN' }) {
    this.language = language;
    this.client = new textToSpeech.TextToSpeechClient();
    this.voice = VOICES[language] || VOICES['hi-IN'];
  }

  /**
   * Synthesise text → audio buffer (µ-law, 8kHz — Exotel compatible).
   * Returns a Buffer ready to be sent over the Exotel WebSocket.
   */
  async synthesise(text) {
    // Check cache first (useful for static prompts like greeting)
    const cacheKey = `${this.language}:${text}`;
    const cached = audioCache.get(cacheKey);
    if (cached) return cached;

    const [response] = await this.client.synthesizeSpeech({
      input: { text },
      voice: this.voice,
      audioConfig: {
        audioEncoding: 'MULAW',   // Matches Exotel's expected format
        sampleRateHertz: 8000,    // Telephony narrowband
        effectsProfileId: ['telephony-class-application'], // Optimise for phone playback
        speakingRate: 0.9,        // Slightly slower than default — clearer for citizens
        pitch: 0,
      },
    });

    const audioBuffer = Buffer.from(response.audioContent);
    audioCache.set(cacheKey, audioBuffer);
    return audioBuffer;
  }
}

module.exports = { TTSClient };
