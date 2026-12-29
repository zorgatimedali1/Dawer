-- Automated Client Retention & Win-Back Engine (Phase 2: automated WhatsApp sending).
-- Additive and data-preserving: rebuilds retention_settings only to relax the
-- Phase 1 `automation_enabled = 0` CHECK to a real boolean switch, and adds
-- indexes used by the cron dispatcher and inbound opt-out lookup.

CREATE TABLE retention_settings_next (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  timezone TEXT NOT NULL,
  default_locale TEXT NOT NULL DEFAULT 'fr' CHECK (default_locale IN ('fr', 'ar-TN', 'en')),
  fallback_locale TEXT NOT NULL DEFAULT 'fr' CHECK (fallback_locale IN ('fr', 'ar-TN', 'en')),
  send_window_start_minute INTEGER NOT NULL DEFAULT 600 CHECK (send_window_start_minute BETWEEN 0 AND 1439),
  send_window_end_minute INTEGER NOT NULL DEFAULT 1200 CHECK (send_window_end_minute BETWEEN 1 AND 1440),
  automation_enabled INTEGER NOT NULL DEFAULT 0 CHECK (automation_enabled IN (0, 1)),
  cooldown_days INTEGER NOT NULL DEFAULT 14 CHECK (cooldown_days BETWEEN 1 AND 90),
  post_visit_quiet_days INTEGER NOT NULL DEFAULT 7 CHECK (post_visit_quiet_days BETWEEN 0 AND 60),
  attribution_window_days INTEGER NOT NULL DEFAULT 30 CHECK (attribution_window_days BETWEEN 1 AND 180),
  overdue_grace_days INTEGER NOT NULL DEFAULT 14 CHECK (overdue_grace_days BETWEEN 0 AND 90),
  currency TEXT NOT NULL DEFAULT 'TND' CHECK (currency = 'TND'),
  data_retention_months INTEGER NOT NULL DEFAULT 18 CHECK (data_retention_months BETWEEN 1 AND 120),
  booking_url TEXT,
  updated_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (send_window_start_minute < send_window_end_minute)
);

INSERT INTO retention_settings_next (
  business_id, enabled, timezone, default_locale, fallback_locale,
  send_window_start_minute, send_window_end_minute, automation_enabled,
  cooldown_days, post_visit_quiet_days, attribution_window_days,
  overdue_grace_days, currency, data_retention_months, booking_url,
  updated_by_user_id, created_at, updated_at
)
SELECT
  business_id, enabled, timezone, default_locale, fallback_locale,
  send_window_start_minute, send_window_end_minute, automation_enabled,
  cooldown_days, post_visit_quiet_days, attribution_window_days,
  overdue_grace_days, currency, data_retention_months, booking_url,
  updated_by_user_id, created_at, updated_at
FROM retention_settings;

DROP TABLE retention_settings;
ALTER TABLE retention_settings_next RENAME TO retention_settings;

CREATE INDEX IF NOT EXISTS idx_retention_settings_automation_enabled
  ON retention_settings(enabled, automation_enabled)
  WHERE automation_enabled = 1;

CREATE INDEX IF NOT EXISTS idx_retention_cycles_automation_due
  ON retention_cycles(status, remind_from_date, send_by_date)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_retention_logs_automation_dispatch
  ON retention_logs(status, next_attempt_at)
  WHERE channel = 'whatsapp' AND status IN ('queued', 'retry_wait', 'sending');

CREATE INDEX IF NOT EXISTS idx_retention_customers_phone
  ON retention_customers(phone_e164);
