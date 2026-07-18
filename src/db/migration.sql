-- ─────────────────────────────────────────────────────────────
-- Voice-complaint columns for the BMC voice agent.
-- Run once against your existing complaints database.
--   psql "$DATABASE_URL" -f src/db/migration.sql
-- ─────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE complaint_source AS ENUM ('qr_scan', 'ai_voice_call', 'web', 'app');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE complaint_status AS ENUM ('pending_review', 'under_review', 'resolved', 'closed');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE complaint_category AS ENUM (
    'tanker_delay', 'no_water_supply', 'water_quality',
    'tanker_not_arrived', 'driver_misconduct', 'other'
  );
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- If the complaints table does not exist yet, create a minimal one.
CREATE TABLE IF NOT EXISTS complaints (
  id           BIGSERIAL PRIMARY KEY,
  complaint_id TEXT UNIQUE NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE complaints
  ADD COLUMN IF NOT EXISTS source                  complaint_source NOT NULL DEFAULT 'qr_scan',
  ADD COLUMN IF NOT EXISTS call_sid                TEXT,
  ADD COLUMN IF NOT EXISTS caller_number           TEXT,
  ADD COLUMN IF NOT EXISTS ward                    TEXT,
  ADD COLUMN IF NOT EXISTS category                complaint_category,
  ADD COLUMN IF NOT EXISTS description             TEXT,
  ADD COLUMN IF NOT EXISTS locality                TEXT,
  ADD COLUMN IF NOT EXISTS full_transcript         JSONB,
  ADD COLUMN IF NOT EXISTS low_confidence_segments JSONB DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS needs_review            BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS recording_url           TEXT,
  ADD COLUMN IF NOT EXISTS recording_s3_key        TEXT,
  ADD COLUMN IF NOT EXISTS status                  complaint_status DEFAULT 'pending_review';

CREATE INDEX IF NOT EXISTS idx_complaints_source        ON complaints(source);
CREATE INDEX IF NOT EXISTS idx_complaints_ward          ON complaints(ward);
CREATE INDEX IF NOT EXISTS idx_complaints_caller_number ON complaints(caller_number);
CREATE INDEX IF NOT EXISTS idx_complaints_needs_review  ON complaints(needs_review) WHERE needs_review = true;
