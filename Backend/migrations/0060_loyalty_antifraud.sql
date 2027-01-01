-- QR Loyalty anti-fraud hardening.
-- Additive and data-preserving: opaque device-bound card sessions, SMS OTP
-- challenges for claim/consent/new-device verification, deferred welcome
-- stamps, and optional QR venue geofence coordinates.

ALTER TABLE loyalty_qr_codes ADD COLUMN latitude REAL;
ALTER TABLE loyalty_qr_codes ADD COLUMN longitude REAL;
ALTER TABLE loyalty_qr_codes ADD COLUMN radius_m INTEGER NOT NULL DEFAULT 150;

ALTER TABLE loyalty_cards ADD COLUMN welcome_stamp_pending INTEGER NOT NULL DEFAULT 0
  CHECK (welcome_stamp_pending IN (0, 1));

CREATE TABLE IF NOT EXISTS loyalty_card_sessions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  device_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE (business_id, id),
  FOREIGN KEY (business_id, card_id)
    REFERENCES loyalty_cards(business_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_loyalty_card_sessions_card
  ON loyalty_card_sessions(business_id, card_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_loyalty_card_sessions_expiry
  ON loyalty_card_sessions(expires_at);

CREATE TABLE IF NOT EXISTS loyalty_otp_challenges (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  phone_e164 TEXT NOT NULL,
  purpose TEXT NOT NULL
    CHECK (purpose IN ('claim', 'consent', 'new_device')),
  code_hash TEXT NOT NULL,
  pending_payload TEXT NOT NULL,
  device_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_otp_challenges_phone
  ON loyalty_otp_challenges(business_id, phone_e164, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_loyalty_otp_challenges_expiry
  ON loyalty_otp_challenges(expires_at);
