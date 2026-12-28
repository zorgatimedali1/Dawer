import type { Env } from '../../../types';
import { DEFAULT_TIMEZONE, isValidTimezone } from '../domain/dates';
import type { SettingsRow } from './types';

const DEFAULT_SETTINGS_TEMPLATES: Array<{ locale: 'fr' | 'ar-TN' | 'en'; body: string }> = [
  {
    locale: 'fr',
    body:
      'Bonjour {{client_name}}, votre {{service_name}} chez {{business_name}} arrive à échéance le {{due_date}}. Répondez à ce message pour réserver votre créneau. Merci !',
  },
  {
    locale: 'ar-TN',
    body:
      'مرحبا {{client_name}}، موعد تجديد {{service_name}} في {{business_name}} يوم {{due_date}}. جاوب على هذه الرسالة لحجز موعدك. شكراً!',
  },
  {
    locale: 'en',
    body:
      'Hello {{client_name}}, your {{service_name}} at {{business_name}} is due on {{due_date}}. Reply to this message to book your appointment. Thank you!',
  },
];

/**
 * Creates the tenant's retention settings and the three default manual
 * WhatsApp win-back templates on first use. Guarded inserts make concurrent
 * first requests safe without ever touching the existing business row.
 */
export async function ensureRetentionProvisioned(env: Env, businessId: string): Promise<void> {
  const existing = await env.DB.prepare(
    `SELECT business_id FROM retention_settings WHERE business_id = ? LIMIT 1`,
  )
    .bind(businessId)
    .first<{ business_id: string }>();

  if (existing) return;

  const business = await env.DB.prepare(
    `SELECT name, timezone FROM businesses WHERE id = ? LIMIT 1`,
  )
    .bind(businessId)
    .first<{ name: string; timezone: string | null }>();

  const timezone = isValidTimezone(business?.timezone) ? business.timezone : DEFAULT_TIMEZONE;
  const now = new Date().toISOString();

  const statements = [
    env.DB.prepare(
      `INSERT OR IGNORE INTO retention_settings (
         business_id, enabled, timezone, default_locale, fallback_locale,
         send_window_start_minute, send_window_end_minute, automation_enabled,
         cooldown_days, post_visit_quiet_days, attribution_window_days,
         overdue_grace_days, currency, data_retention_months, booking_url,
         updated_by_user_id, created_at, updated_at
       ) VALUES (?, 1, ?, 'fr', 'fr', 600, 1200, 0, 14, 7, 30, 14, 'TND', 18, NULL, NULL, ?, ?)`,
    ).bind(businessId, timezone, now, now),
  ];

  for (const template of DEFAULT_SETTINGS_TEMPLATES) {
    statements.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO retention_templates (
           id, business_id, key, channel, locale, variant_key, body, subject,
           provider_template_name, provider_template_locale, provider_variables,
           status, version, active, created_by_user_id, created_at, updated_at
         ) VALUES (?, ?, 'winback', 'manual_whatsapp', ?, 'A', ?, NULL, NULL, NULL, NULL, 'active', 1, 1, NULL, ?, ?)`,
      ).bind(crypto.randomUUID(), businessId, template.locale, template.body, now, now),
    );
  }

  await env.DB.batch(statements);
}

export async function loadSettingsRow(env: Env, businessId: string): Promise<SettingsRow | null> {
  return env.DB.prepare(`SELECT * FROM retention_settings WHERE business_id = ? LIMIT 1`)
    .bind(businessId)
    .first<SettingsRow>();
}
