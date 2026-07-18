/**
 * server.js
 *
 * Express + WebSocket server.
 * Exotel connects to this server for every inbound call on your toll-free number.
 *
 * Exotel config (set in Exotel dashboard):
 *   - App type: "Connect Caller to a WebApp"
 *   - WebSocket URL: wss://your-server.com/voice/stream
 *   - Status callback URL: https://your-server.com/voice/status
 */

require('dotenv').config();

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { ExotelWebSocketHandler } = require('./src/telephony/ExotelWebSocketHandler');

const app = express();
app.use(express.json());

const server = http.createServer(app);

// ─── WebSocket endpoint ───────────────────────────────────────────────────────
// One WS connection per active call — Exotel opens and closes it.

const wss = new WebSocket.Server({ server, path: '/voice/stream' });

wss.on('connection', ws => {
  console.log('[Server] New Exotel WebSocket connection');
  new ExotelWebSocketHandler(ws);
});

// ─── Exotel status callback (POST) ───────────────────────────────────────────
// Called by Exotel when a call starts, ends, or changes state.
// Not used for audio — just for logging / monitoring.

app.post('/voice/status', (req, res) => {
  const { CallSid, Status, From, Duration } = req.body;
  console.log(`[Status] sid=${CallSid} status=${Status} from=${From} duration=${Duration}s`);
  res.sendStatus(200);
});

// ─── Health check ─────────────────────────────────────────────────────────────

app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ─── Start ────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`[Server] Voice agent listening on port ${PORT}`);
  console.log(`[Server] WebSocket endpoint: ws://localhost:${PORT}/voice/stream`);
});
