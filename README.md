# BMC Voice Agent

AI voice agent for **BMC water tanker complaints**. A citizen calls a toll-free
number, describes the problem in **Marathi or Hindi**, and the agent captures a
structured complaint — routed to the right ward and vendor — with a DTMF and
human-transfer fallback when speech isn't clear.

**Stack:** Exotel (telephony) · Google Cloud STT + TTS · Claude (Anthropic) ·
Node.js · PostgreSQL · BullMQ + Redis · AWS S3.

---

## Start here: the build & test console

Open **`docs/voice-agent-setup-dashboard.html`** in any browser. It's a
self-explanatory, click-through guide to every setup step and test phase — with
copyable commands, expected output, and the exact fix for each common error.
Work through it top to bottom; the rest of this README is the reference version
of the same journey.

---

## Folder layout

```
bmc-voice-agent/
├── README.md
├── package.json
├── .env.example              ← copy to .env and fill in
├── .gitignore
├── server.js                 ← Express + WebSocket entry point
│
├── config/
│   └── index.js              ← all tuneable constants + Marathi/Hindi prompts
│
├── src/
│   ├── VoiceAgentOrchestrator.js   ← call state machine (the brain)
│   ├── llm/ClaudeAgentClient.js    ← Claude + tools (clarify / log_complaint)
│   ├── stt/StreamingSTTClient.js   ← Google STT streaming + confidence
│   ├── tts/TTSClient.js            ← Google TTS (Hindi/Marathi WaveNet)
│   ├── telephony/
│   │   ├── ExotelWebSocketHandler.js  ← bridges Exotel audio ↔ orchestrator
│   │   └── SmsClient.js               ← complaint-ID SMS via Exotel
│   ├── db/
│   │   ├── ComplaintRepository.js  ← PostgreSQL data layer
│   │   └── migration.sql           ← run once to add voice columns
│   └── queues/
│       └── transcriptionQueue.js   ← BullMQ: store recording to S3 after call
│
├── tests/
│   ├── test-stt.py           ← Phase 1: Marathi STT quality (free, offline)
│   └── test-agent.js         ← Phase 2: Claude extraction logic
│
└── docs/
    └── voice-agent-setup-dashboard.html   ← the interactive guide
```

---

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Configure
cp .env.example .env        # then edit .env with your real keys

# 3. Set up the database
npm run migrate             # applies src/db/migration.sql

# 4. Run the server
npm start                   # listens on PORT (default 3001)
```

---

## The four test phases

Validate the two riskiest parts (Marathi STT, Claude extraction) **before**
touching telephony. Each phase is independent.

### Phase 1 — Marathi STT quality (free, offline)

Needs Python 3.12 + faster-whisper + ffmpeg (see the dashboard's Setup tab).

```bash
ffmpeg -i audio.wav -ar 16000 -ac 1 audio16k.wav
py -3.12 tests/test-stt.py
```

Judge on: did the **ward number** and the **complaint meaning** survive? If the
ward loanword ("वॉर्ड") gets mangled, that's expected — it's why DTMF is the
reliable path for the ward field.

### Phase 2 — Claude extraction logic

```bash
npm install @anthropic-ai/sdk
# PowerShell:  $env:ANTHROPIC_API_KEY = "sk-ant-..."
node tests/test-agent.js
```

Checks that Claude recovers "ward 12" from garbled speech, asks for a missing
ward instead of inventing one, and files a clean complaint directly.

### Phase 3 — WebSocket server (local, no phone)

```bash
node server.js
# in another terminal:
npx wscat -c ws://localhost:3001/voice/stream
# paste:  {"event":"start","start":{"callSid":"TEST123","from":"+919876543210"}}
# paste:  {"event":"dtmf","dtmf":{"digit":"1"}}
```

### Phase 4 — Live Exotel call

```bash
ngrok http 3001
# point your Exotel app's WebSocket URL at wss://<ngrok-host>/voice/stream
# then call your toll-free number and speak a complaint
```

> **Confirm with Exotel that media streaming (WebSocket) is enabled on your
> account** — recording-only plans can't stream live audio, which the agent
> requires.

---

## How a call flows

```
Citizen → Exotel (toll-free, WebSocket audio)
        → Node.js server (ExotelWebSocketHandler)
        → VoiceAgentOrchestrator (state machine)
            ├─→ Google STT     (transcript + confidence)
            ├─→ Claude          (clarify? or log_complaint?)
            └─→ Google TTS      (spoken reply → back to caller)
        → PostgreSQL (complaint row)
        → BullMQ job → S3 (store recording)
        → Exotel SMS (complaint ID + tracking link → citizen)
```

Reliability built into the orchestrator:
- STT confidence below threshold → ask the caller to repeat
- Repeated failures → DTMF fallback (key in ward + category)
- Too many turns → transfer to a human agent

---

## Notes

- **Keys never go in git** — `.gitignore` excludes `.env` and Google key files.
- **Costs at test scale are near-zero** — Google gives 60 STT min/month +
  1M WaveNet chars/month free; Phase 1 is fully offline; Phase 2 is fractions
  of a cent per run.
- Tune thresholds and edit all spoken prompts in `config/index.js`.
