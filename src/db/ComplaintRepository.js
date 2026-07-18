/**
 * ComplaintRepository.js
 *
 * PostgreSQL data layer for voice-originated complaints.
 * Extends your existing complaints table with voice-specific columns.
 *
 * MIGRATION (run once):
 *   See the SQL at the bottom of this file.
 */

const { Pool } = require('pg');
const { nanoid } = require('nanoid');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

class ComplaintRepository {
  /**
   * Create a new complaint from a voice call.
   * Returns the generated complaint_id (e.g. "BMC-2024-A1B2C3").
   */
  async create({
    source,
    callSid,
    callerNumber,
    ward,
    category,
    description,
    locality,
    fullTranscript,
    lowConfidenceSegments,
    needsReview,
    status,
  }) {
    const complaintId = `BMC-${new Date().getFullYear()}-${nanoid(6).toUpperCase()}`;

    await pool.query(
      `INSERT INTO complaints (
        complaint_id,
        source,
        call_sid,
        caller_number,
        ward,
        category,
        description,
        locality,
        full_transcript,
        low_confidence_segments,
        needs_review,
        status,
        created_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW()
      )`,
      [
        complaintId,
        source,
        callSid,
        callerNumber,
        ward,
        category,
        description,
        locality || null,
        JSON.stringify(fullTranscript),
        JSON.stringify(lowConfidenceSegments),
        needsReview,
        status,
      ]
    );

    return complaintId;
  }

  /**
   * Update a complaint after async recording is stored.
   */
  async attachRecording(complaintId, { recordingUrl, recordingS3Key }) {
    await pool.query(
      `UPDATE complaints
       SET recording_url = $1, recording_s3_key = $2
       WHERE complaint_id = $3`,
      [recordingUrl, recordingS3Key, complaintId]
    );
  }

  /**
   * Fetch complaints pending human review (low-confidence transcripts).
   */
  async getPendingReview({ limit = 20, offset = 0 } = {}) {
    const { rows } = await pool.query(
      `SELECT complaint_id, ward, category, description,
              caller_number, low_confidence_segments, created_at
       FROM complaints
       WHERE needs_review = true AND status = 'pending_review'
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    return rows;
  }
}

module.exports = { ComplaintRepository };

/*
──────────────────────────────────────────────────────────────────────────────
MIGRATION SQL — add to your existing complaints table
(or create fresh if this is new)
──────────────────────────────────────────────────────────────────────────────

CREATE TYPE complaint_source AS ENUM ('qr_scan', 'ai_voice_call', 'web', 'app');
CREATE TYPE complaint_status AS ENUM ('pending_review', 'under_review', 'resolved', 'closed');
CREATE TYPE complaint_category AS ENUM (
  'tanker_delay', 'no_water_supply', 'water_quality',
  'tanker_not_arrived', 'driver_misconduct', 'other'
);

ALTER TABLE complaints
  ADD COLUMN IF NOT EXISTS source          complaint_source NOT NULL DEFAULT 'qr_scan',
  ADD COLUMN IF NOT EXISTS call_sid        TEXT,
  ADD COLUMN IF NOT EXISTS caller_number   TEXT,
  ADD COLUMN IF NOT EXISTS ward            TEXT,
  ADD COLUMN IF NOT EXISTS category        complaint_category,
  ADD COLUMN IF NOT EXISTS locality        TEXT,
  ADD COLUMN IF NOT EXISTS full_transcript JSONB,
  ADD COLUMN IF NOT EXISTS low_confidence_segments JSONB DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS needs_review    BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS recording_url   TEXT,
  ADD COLUMN IF NOT EXISTS recording_s3_key TEXT,
  ADD COLUMN IF NOT EXISTS status          complaint_status DEFAULT 'pending_review';

CREATE INDEX IF NOT EXISTS idx_complaints_source ON complaints(source);
CREATE INDEX IF NOT EXISTS idx_complaints_ward ON complaints(ward);
CREATE INDEX IF NOT EXISTS idx_complaints_needs_review ON complaints(needs_review) WHERE needs_review = true;
CREATE INDEX IF NOT EXISTS idx_complaints_caller_number ON complaints(caller_number);
*/
