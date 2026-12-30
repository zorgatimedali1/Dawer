-- QR Loyalty / Carte de fidélité (Phase 3).
-- Additive and data-preserving. Reuses retention_customers, consents, visits
-- and templates so loyalty joins feed the existing retention engine.

CREATE TABLE IF NOT EXISTS loyalty_programs (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  mode TEXT NOT NULL DEFAULT 'stamps' CHECK (mode IN ('stamps')),
  target_stamps INTEGER NOT NULL DEFAULT 8 CHECK (target_stamps BETWEEN 2 AND 50),
  welcome_stamp INTEGER NOT NULL DEFAULT 0 CHECK (welcome_stamp IN (0, 1)),
  credit_limit INTEGER NOT NULL DEFAULT 1 CHECK (credit_limit BETWEEN 1 AND 10),
  credit_period TEXT NOT NULL DEFAULT 'day' CHECK (credit_period IN ('day', 'week', 'month')),
  reward_title TEXT NOT NULL,
  reward_description TEXT,
  reward_expiry_days INTEGER NOT NULL DEFAULT 30 CHECK (reward_expiry_days BETWEEN 1 AND 365),
  redemption_ttl_minutes INTEGER NOT NULL DEFAULT 10 CHECK (redemption_ttl_minutes BETWEEN 5 AND 120),
  theme_key TEXT NOT NULL DEFAULT 'classic'
    CHECK (theme_key IN ('classic', 'minimal', 'nature', 'luxe', 'tunisian')),
  primary_color TEXT NOT NULL DEFAULT '#0F766E',
  accent_color TEXT NOT NULL DEFAULT '#F59E0B',
  stamp_icon TEXT NOT NULL DEFAULT 'star'
    CHECK (stamp_icon IN ('star', 'heart', 'coffee', 'gift', 'flower', 'crown')),
  retention_service_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  updated_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (business_id, retention_service_id)
    REFERENCES retention_services(business_id, id)
);

CREATE TABLE IF NOT EXISTS loyalty_qr_codes (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  public_code TEXT NOT NULL UNIQUE,
  label TEXT,
  location TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  scan_count INTEGER NOT NULL DEFAULT 0 CHECK (scan_count >= 0),
  join_count INTEGER NOT NULL DEFAULT 0 CHECK (join_count >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_qr_codes_business
  ON loyalty_qr_codes(business_id, active, created_at);

CREATE TABLE IF NOT EXISTS loyalty_cards (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  lifetime_stamps INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_stamps >= 0),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'reward_ready', 'archived')),
  credit_period_key TEXT NOT NULL DEFAULT '',
  credit_period_count INTEGER NOT NULL DEFAULT 0 CHECK (credit_period_count >= 0),
  last_credit_at TEXT,
  last_scan_at TEXT,
  reward_unlocked_at TEXT,
  reward_expires_at TEXT,
  joined_via_qr_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id),
  UNIQUE (business_id, customer_id),
  FOREIGN KEY (business_id, customer_id)
    REFERENCES retention_customers(business_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_loyalty_cards_business_status
  ON loyalty_cards(business_id, status, updated_at);

CREATE INDEX IF NOT EXISTS idx_loyalty_cards_customer
  ON loyalty_cards(customer_id);

CREATE TABLE IF NOT EXISTS loyalty_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL,
  type TEXT NOT NULL
    CHECK (type IN ('join', 'earn', 'adjust', 'reward_issued', 'redeem', 'expire', 'undo', 'cancel_reward')),
  delta INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'system'
    CHECK (source IN ('qr_scan', 'manual', 'system')),
  qr_code_id TEXT,
  actor_user_id TEXT,
  note TEXT,
  idempotency_key TEXT NOT NULL,
  local_date TEXT NOT NULL,
  metadata TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (idempotency_key),
  FOREIGN KEY (business_id, card_id)
    REFERENCES loyalty_cards(business_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_loyalty_events_card
  ON loyalty_events(business_id, card_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_loyalty_events_business_created
  ON loyalty_events(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS loyalty_redemptions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL,
  reward_title_snapshot TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'issued'
    CHECK (status IN ('issued', 'redeemed', 'expired', 'cancelled')),
  issued_at TEXT NOT NULL,
  code_expires_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  redeemed_at TEXT,
  redeemed_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id),
  FOREIGN KEY (business_id, card_id)
    REFERENCES loyalty_cards(business_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_redemptions_one_issued_per_card
  ON loyalty_redemptions(business_id, card_id)
  WHERE status = 'issued';

CREATE INDEX IF NOT EXISTS idx_loyalty_redemptions_code
  ON loyalty_redemptions(business_id, code_hash, status);

CREATE INDEX IF NOT EXISTS idx_loyalty_redemptions_expiry
  ON loyalty_redemptions(status, code_expires_at);

CREATE TABLE IF NOT EXISTS loyalty_notification_outbox (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  kind TEXT NOT NULL
    CHECK (kind IN ('loyalty_welcome', 'loyalty_reward_ready', 'loyalty_reward_expiring')),
  locale TEXT NOT NULL DEFAULT 'fr' CHECK (locale IN ('fr', 'ar-TN', 'en')),
  template_id TEXT,
  template_version INTEGER,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sending', 'retry_wait', 'accepted', 'delivered', 'failed', 'suppressed', 'ambiguous')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  due_at TEXT,
  next_attempt_at TEXT,
  lease_owner TEXT,
  lease_expires_at TEXT,
  provider_message_id TEXT,
  last_error TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  sent_at TEXT,
  delivered_at TEXT,
  failed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (business_id, card_id)
    REFERENCES loyalty_cards(business_id, id) ON DELETE CASCADE,
  FOREIGN KEY (business_id, customer_id)
    REFERENCES retention_customers(business_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_loyalty_outbox_dispatch
  ON loyalty_notification_outbox(status, next_attempt_at, due_at)
  WHERE status IN ('queued', 'retry_wait', 'sending');

CREATE INDEX IF NOT EXISTS idx_loyalty_outbox_card
  ON loyalty_notification_outbox(business_id, card_id, kind);

CREATE INDEX IF NOT EXISTS idx_loyalty_outbox_provider_message
  ON loyalty_notification_outbox(provider_message_id)
  WHERE provider_message_id IS NOT NULL;
