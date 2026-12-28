-- Automated Client Retention & Win-Back Engine (Phase 1: manual-first MVP).
-- Additive only: no existing table or column is modified. Every tenant row is
-- scoped by business_id, and child tables use composite foreign keys so a
-- cross-tenant reference is rejected by SQLite even if application code slips.

CREATE TABLE IF NOT EXISTS retention_settings (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  timezone TEXT NOT NULL,
  default_locale TEXT NOT NULL DEFAULT 'fr' CHECK (default_locale IN ('fr', 'ar-TN', 'en')),
  fallback_locale TEXT NOT NULL DEFAULT 'fr' CHECK (fallback_locale IN ('fr', 'ar-TN', 'en')),
  send_window_start_minute INTEGER NOT NULL DEFAULT 600 CHECK (send_window_start_minute BETWEEN 0 AND 1439),
  send_window_end_minute INTEGER NOT NULL DEFAULT 1200 CHECK (send_window_end_minute BETWEEN 1 AND 1440),
  automation_enabled INTEGER NOT NULL DEFAULT 0 CHECK (automation_enabled = 0),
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

CREATE TABLE IF NOT EXISTS retention_services (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cycle_days INTEGER NOT NULL CHECK (cycle_days BETWEEN 1 AND 730),
  reminder_lead_days INTEGER NOT NULL DEFAULT 0 CHECK (reminder_lead_days BETWEEN 0 AND 730),
  default_price_millimes INTEGER NOT NULL DEFAULT 0 CHECK (default_price_millimes >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  archived_at TEXT,
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id),
  CHECK (reminder_lead_days <= cycle_days)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_retention_services_active_name
  ON retention_services(business_id, lower(name))
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_retention_services_business_active
  ON retention_services(business_id, active, name);

CREATE TABLE IF NOT EXISTS retention_customers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone_e164 TEXT NOT NULL,
  email TEXT,
  preferred_locale TEXT NOT NULL DEFAULT 'fr' CHECK (preferred_locale IN ('fr', 'ar-TN', 'en')),
  marketing_customer_id TEXT,
  next_contact_after TEXT,
  do_not_contact_at TEXT,
  do_not_contact_reason TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id),
  UNIQUE (business_id, phone_e164)
);

CREATE INDEX IF NOT EXISTS idx_retention_customers_business_next_contact
  ON retention_customers(business_id, next_contact_after);

CREATE TABLE IF NOT EXISTS retention_customer_consents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'sms', 'email')),
  status TEXT NOT NULL CHECK (status IN ('granted', 'revoked')),
  source TEXT NOT NULL,
  evidence_hash TEXT,
  occurred_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id),
  UNIQUE (business_id, customer_id, channel),
  FOREIGN KEY (business_id, customer_id) REFERENCES retention_customers(business_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS retention_visits (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  visited_at TEXT NOT NULL,
  local_date TEXT NOT NULL,
  timezone TEXT NOT NULL,
  service_name_snapshot TEXT NOT NULL,
  cycle_days_snapshot INTEGER NOT NULL CHECK (cycle_days_snapshot BETWEEN 1 AND 730),
  lead_days_snapshot INTEGER NOT NULL CHECK (lead_days_snapshot BETWEEN 0 AND 730),
  amount_millimes INTEGER NOT NULL DEFAULT 0 CHECK (amount_millimes >= 0),
  refunded_millimes INTEGER NOT NULL DEFAULT 0 CHECK (refunded_millimes >= 0),
  currency TEXT NOT NULL DEFAULT 'TND' CHECK (currency = 'TND'),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'import', 'api')),
  created_by_user_id TEXT,
  request_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
  voided_at TEXT,
  voided_by_user_id TEXT,
  void_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id),
  UNIQUE (business_id, request_id),
  FOREIGN KEY (business_id, customer_id) REFERENCES retention_customers(business_id, id),
  FOREIGN KEY (business_id, service_id) REFERENCES retention_services(business_id, id),
  CHECK (refunded_millimes <= amount_millimes)
);

CREATE INDEX IF NOT EXISTS idx_retention_visits_business_customer_visited
  ON retention_visits(business_id, customer_id, visited_at DESC);

CREATE INDEX IF NOT EXISTS idx_retention_visits_business_visited
  ON retention_visits(business_id, visited_at, service_id);

CREATE TABLE IF NOT EXISTS retention_cycles (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  source_visit_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'converted', 'skipped', 'failed', 'cancelled')),
  status_reason TEXT,
  due_date TEXT NOT NULL,
  remind_from_date TEXT NOT NULL,
  send_by_date TEXT NOT NULL,
  attribution_expires_on TEXT,
  first_sent_at TEXT,
  contacted_channel TEXT,
  converted_visit_id TEXT,
  conversion_type TEXT CHECK (conversion_type IN ('same_service', 'cross_service')),
  converted_at TEXT,
  recovered_amount_millimes INTEGER NOT NULL DEFAULT 0 CHECK (recovered_amount_millimes >= 0),
  conversion_reversed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id),
  UNIQUE (business_id, source_visit_id),
  FOREIGN KEY (business_id, customer_id) REFERENCES retention_customers(business_id, id),
  FOREIGN KEY (business_id, service_id) REFERENCES retention_services(business_id, id),
  FOREIGN KEY (business_id, source_visit_id) REFERENCES retention_visits(business_id, id),
  FOREIGN KEY (business_id, converted_visit_id) REFERENCES retention_visits(business_id, id)
);

-- At most one open cycle per client + service.
CREATE UNIQUE INDEX IF NOT EXISTS idx_retention_cycles_one_open_per_service
  ON retention_cycles(business_id, customer_id, service_id)
  WHERE status IN ('pending', 'sent');

-- A return visit can be credited to at most one reminder cycle.
CREATE UNIQUE INDEX IF NOT EXISTS idx_retention_cycles_one_conversion_per_visit
  ON retention_cycles(business_id, converted_visit_id)
  WHERE converted_visit_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_retention_cycles_due_queue
  ON retention_cycles(business_id, status, due_date, remind_from_date)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_retention_cycles_customer_due
  ON retention_cycles(business_id, customer_id, status, due_date);

CREATE INDEX IF NOT EXISTS idx_retention_cycles_converted
  ON retention_cycles(business_id, converted_at)
  WHERE status = 'converted';

CREATE INDEX IF NOT EXISTS idx_retention_cycles_contacted
  ON retention_cycles(business_id, first_sent_at)
  WHERE first_sent_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_retention_cycles_source_visit
  ON retention_cycles(business_id, source_visit_id);

CREATE TABLE IF NOT EXISTS retention_templates (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  key TEXT NOT NULL DEFAULT 'winback',
  channel TEXT NOT NULL CHECK (channel IN ('manual_whatsapp', 'whatsapp', 'sms', 'email')),
  locale TEXT NOT NULL CHECK (locale IN ('fr', 'ar-TN', 'en')),
  variant_key TEXT NOT NULL DEFAULT 'A',
  body TEXT NOT NULL,
  subject TEXT,
  provider_template_name TEXT,
  provider_template_locale TEXT,
  provider_variables TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft', 'paused')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by_user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_retention_templates_active
  ON retention_templates(business_id, key, channel, locale, variant_key)
  WHERE active = 1;

CREATE TABLE IF NOT EXISTS retention_logs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  cycle_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('manual_whatsapp', 'whatsapp', 'sms', 'email')),
  provider TEXT NOT NULL DEFAULT 'manual',
  kind TEXT NOT NULL DEFAULT 'reminder' CHECK (kind IN ('reminder', 'opt_out', 'delivery_receipt', 'inbound')),
  template_id TEXT,
  template_version INTEGER,
  locale TEXT CHECK (locale IN ('fr', 'ar-TN', 'en')),
  message_hash TEXT,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL
    CHECK (status IN ('queued', 'sending', 'retry_wait', 'accepted', 'delivered', 'manual_opened',
                      'manual_confirmed', 'failed', 'ambiguous', 'suppressed')),
  attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count >= 0),
  next_attempt_at TEXT,
  lease_owner TEXT,
  lease_expires_at TEXT,
  provider_message_id TEXT,
  provider_status_at TEXT,
  error_code TEXT,
  error_class TEXT,
  opened_at TEXT,
  confirmed_at TEXT,
  sent_at TEXT,
  delivered_at TEXT,
  failed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, id),
  UNIQUE (idempotency_key),
  FOREIGN KEY (business_id, cycle_id) REFERENCES retention_cycles(business_id, id) ON DELETE CASCADE,
  FOREIGN KEY (business_id, customer_id) REFERENCES retention_customers(business_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_retention_logs_one_reminder_per_channel
  ON retention_logs(business_id, cycle_id, channel, kind)
  WHERE kind = 'reminder';

CREATE INDEX IF NOT EXISTS idx_retention_logs_cycle
  ON retention_logs(business_id, cycle_id, created_at);

CREATE INDEX IF NOT EXISTS idx_retention_logs_dispatch
  ON retention_logs(business_id, status, next_attempt_at)
  WHERE status IN ('queued', 'retry_wait', 'sending');

CREATE INDEX IF NOT EXISTS idx_retention_logs_provider_message
  ON retention_logs(provider, provider_message_id)
  WHERE provider_message_id IS NOT NULL;
