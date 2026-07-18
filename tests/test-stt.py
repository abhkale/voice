"""
Phase 1 — Marathi STT quality test (free, runs offline on CPU).

Usage:
    1. Normalise your audio first:
         ffmpeg -i audio.wav -ar 16000 -ac 1 audio16k.wav
    2. Run:
         py -3.12 tests/test-stt.py

Reads audio16k.wav from the current folder and prints the Marathi
transcript with per-segment timing and a language-confidence score.

Judge the result on two things, not word-perfection:
    - Did the WARD NUMBER survive?
    - Is the COMPLAINT MEANING recoverable?
If yes to both, STT is viable and Claude can recover the rest.
If the ward loanword is mangled, keep DTMF as the reliable ward path.
"""

from faster_whisper import WhisperModel

# "small" is the floor; switch to "medium" for markedly better Indian-language accuracy
MODEL_SIZE = "small"
AUDIO_FILE = "audio16k.wav"

model = WhisperModel(MODEL_SIZE, device="cpu", compute_type="int8")
segments, info = model.transcribe(AUDIO_FILE, language="mr")

print(f"Model: {MODEL_SIZE}")
print(f"Detected language: {info.language}  (probability {info.language_probability:.2f})")
print("-" * 50)

found = False
for seg in segments:
    found = True
    print(f"[{seg.start:5.1f}s -> {seg.end:5.1f}s]  {seg.text.strip()}")

if not found:
    print("(no speech segments detected — try MODEL_SIZE='medium', "
          "or confirm the clip actually contains speech)")
