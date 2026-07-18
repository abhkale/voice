/**
 * transcriptionQueue.js
 *
 * BullMQ queue for async post-call jobs:
 *   - Fetch Exotel recording URL (available after call ends, not during)
 *   - Upload recording to S3 (don't rely on Exotel's URL long-term)
 *   - Update complaint record with recording reference
 *
 * Uses your existing Redis + BullMQ setup.
 */

const { Queue, Worker } = require('bullmq');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const axios = require('axios');
const { ComplaintRepository } = require('../db/ComplaintRepository');
const config = require('../../config');

const connection = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379'),
};

// ─── Queue definition ─────────────────────────────────────────────────────────

const transcriptionQueue = new Queue('voice-complaint-post-call', { connection });

// ─── Worker ───────────────────────────────────────────────────────────────────

const s3 = new S3Client({ region: process.env.AWS_REGION });
const db = new ComplaintRepository();

const worker = new Worker(
  'voice-complaint-post-call',
  async job => {
    if (job.name !== 'store-recording') return;

    const { callSid, complaintId } = job.data;

    // ① Fetch recording URL from Exotel REST API
    // Exotel makes this available a few seconds after call ends
    const recordingUrl = await _fetchExotelRecordingUrl(callSid);
    if (!recordingUrl) {
      throw new Error(`No recording URL found for callSid=${callSid}`);
    }

    // ② Download the recording audio
    const response = await axios.get(recordingUrl, {
      responseType: 'arraybuffer',
      auth: {
        username: process.env.EXOTEL_API_KEY,
        password: process.env.EXOTEL_API_TOKEN,
      },
    });

    // ③ Upload to S3 — don't rely on Exotel's presigned URL expiring
    const s3Key = `voice-recordings/${new Date().toISOString().split('T')[0]}/${complaintId}.wav`;

    await s3.send(new PutObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET,
      Key: s3Key,
      Body: Buffer.from(response.data),
      ContentType: 'audio/wav',
      Metadata: {
        complaintId,
        callSid,
      },
    }));

    // ④ Update complaint record
    const permanentUrl = `https://${process.env.AWS_S3_BUCKET}.s3.amazonaws.com/${s3Key}`;
    await db.attachRecording(complaintId, {
      recordingUrl: permanentUrl,
      recordingS3Key: s3Key,
    });

    console.log(`[Queue] Recording stored for complaint=${complaintId} key=${s3Key}`);
  },
  {
    connection,
    attempts: 3,         // Retry up to 3 times (Exotel recording may not be ready immediately)
    backoff: {
      type: 'exponential',
      delay: 5000,       // 5s, 10s, 20s — gives Exotel time to process the recording
    },
  }
);

worker.on('failed', (job, err) => {
  console.error(`[Queue] Job failed complaintId=${job?.data?.complaintId}:`, err.message);
});

// ─── Exotel recording fetch ───────────────────────────────────────────────────

async function _fetchExotelRecordingUrl(callSid) {
  try {
    const url = `https://api.exotel.com/v1/Accounts/${process.env.EXOTEL_SID}/Calls/${callSid}.json`;
    const { data } = await axios.get(url, {
      auth: {
        username: process.env.EXOTEL_API_KEY,
        password: process.env.EXOTEL_API_TOKEN,
      },
    });
    return data?.Call?.RecordingUrl || null;
  } catch (err) {
    console.error('[Queue] Failed to fetch Exotel recording:', err.message);
    return null;
  }
}

module.exports = { transcriptionQueue };
