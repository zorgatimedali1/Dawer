import type { Env } from '../../../types';
import { sha256Hex } from '../../../lib/crypto';
import { writeAuditLog } from '../../../lib/tenant';
import { getWhatsAppConfig, pacingGateFor, sendTemplateMessage } from '../../../lib/whatsapp';
import type { TemplateRow } from '../../retention/data/types';
import { formatLocalDate } from '../../retention/domain/dates';
import {
  parseProviderVariables,
  providerLocaleFor,
  renderTemplate,
  resolveTemplateForLocales,
} from '../../retention/domain/templates';
import {
  DEFAULT_LOYALTY_PROVIDER_VARIABLES,
  type LoyaltyTemplateKey,
} from '../data/provisioning';
import type { Locale, NotificationKind, OutboxRow } from '../data/types';
import { mintCardToken } from '../domain/token';
import { firstNameOf } from '../data/serialize';

export type LoyaltyAutomationReport = {
  sent: number;
  retried: number;
  failed: number;
  suppressed: number;
  ambiguous: number;
  skipped: number;
};

const MAX_ATTEMPTS = 3;
const LEASE_MS = 5 * 60_000;
const RETRY_BACKOFF_MS = [15 * 60_000, 60 * 60_000, 4 * 60 * 60_000];
const BATCH_LIMIT = 100;
const EXPIRING_REMINDER_LEAD_MS = 3 * 86_400_000;

const ENV_TEMPLATE_FALLBACK: Record<NotificationKind, keyof Env> = {
  loyalty_welcome: 'LOYALTY_WHATSAPP_TEMPLATE_WELCOME',
  loyalty_reward_ready: 'LOYALTY_WHATSAPP_TEMPLATE_READY',
  loyalty_reward_expiring: 'LOYALTY_WHATSAPP_TEMPLATE_EXPIRING',
};

type EligibleCustomerRow = {
  status: string;
  do_not_contact_at: string | null;
  preferred_locale: Locale;
  whatsapp_consent_status: string | null;
};

async function hasWhatsAppConsent(
  env: Env,
  businessId: string,
  customerId: string,
): Promise<{ allowed: boolean; locale: Locale | null }> {
  const row = await env.DB.prepare(
    `SELECT c.status, c.do_not_contact_at, c.preferred_locale,
            (SELECT cc.status FROM retention_customer_consents cc
              WHERE cc.business_id = c.business_id AND cc.customer_id = c.id
                AND cc.channel = 'whatsapp' LIMIT 1) AS whatsapp_consent_status
     FROM retention_customers c
     WHERE c.id = ? AND c.business_id = ? LIMIT 1`,
  )
    .bind(customerId, businessId)
    .first<EligibleCustomerRow>();
  if (!row) return { allowed: false, locale: null };
  const allowed =
    row.status === 'active' &&
    row.do_not_contact_at === null &&
    row.whatsapp_consent_status === 'granted';
  return { allowed, locale: row.preferred_locale ?? 'fr' };
}

export async function maybeEnqueueLoyaltyNotification(
  env: Env,
  input: {
    businessId: string;
    cardId: string;
    customerId: string;
    kind: NotificationKind;
    idempotencyKey: string;
    dueAt?: string;
    locale?: Locale;
  },
): Promise<boolean> {
  try {
    const consent = await hasWhatsAppConsent(env, input.businessId, input.customerId);
    if (!consent.allowed) return false;
    const now = new Date().toISOString();
    const result = await env.DB.prepare(
      `INSERT OR IGNORE INTO loyalty_notification_outbox (
         id, business_id, card_id, customer_id, kind, locale, status, attempt_count,
         due_at, next_attempt_at, idempotency_key, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, NULL, ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        input.businessId,
        input.cardId,
        input.customerId,
        input.kind,
        input.locale ?? consent.locale ?? 'fr',
        input.dueAt ?? now,
        input.idempotencyKey,
        now,
        now,
      )
      .run();
    return Number(result.meta?.changes ?? 0) > 0;
  } catch (error) {
    console.error('loyalty.notification.enqueue_failed', error);
    return false;
  }
}

export async function enqueueRewardNotifications(
  env: Env,
  input: {
    businessId: string;
    cardId: string;
    customerId: string;
    rewardUnlockedAt: string;
    rewardExpiresAt: string;
    locale?: Locale;
  },
): Promise<void> {
  const nowMs = Date.now();
  const readyKey = `loyalty:${input.cardId}:ready:${input.rewardUnlockedAt}`;
  await maybeEnqueueLoyaltyNotification(env, {
    ...input,
    kind: 'loyalty_reward_ready',
    idempotencyKey: readyKey,
    locale: input.locale,
  });
  const expiryMs = Date.parse(input.rewardExpiresAt);
  const dueMs = expiryMs - EXPIRING_REMINDER_LEAD_MS;
  // Short expiries (<= 3 days) would collapse the reminder onto the
  // reward-ready message, so skip the separate reminder in that case.
  if (Number.isFinite(dueMs) && dueMs > nowMs) {
    const expiringKey = `loyalty:${input.cardId}:expiring:${input.rewardUnlockedAt}`;
    await maybeEnqueueLoyaltyNotification(env, {
      ...input,
      kind: 'loyalty_reward_expiring',
      idempotencyKey: expiringKey,
      dueAt: new Date(dueMs).toISOString(),
      locale: input.locale,
    });
  }
}

export function welcomeNotificationKey(cardId: string): string {
  return `loyalty:${cardId}:welcome`;
}

type DueOutboxRow = OutboxRow & {
  customer_full_name: string;
  customer_phone_e164: string;
  customer_preferred_locale: Locale;
  customer_status: string;
  customer_do_not_contact_at: string | null;
  whatsapp_consent_status: string | null;
  card_status: string;
  card_balance: number;
  card_reward_expires_at: string | null;
  business_name: string;
  business_timezone: string | null;
  program_name: string;
  target_stamps: number;
  reward_title: string;
};

async function loadLoyaltyTemplatesByLocale(
  env: Env,
  businessId: string,
  key: string,
): Promise<Map<string, TemplateRow>> {
  const result = await env.DB.prepare(
    `SELECT * FROM retention_templates
     WHERE business_id = ? AND key = ? AND active = 1
       AND channel IN ('whatsapp', 'manual_whatsapp')
     ORDER BY CASE channel WHEN 'whatsapp' THEN 0 ELSE 1 END,
              variant_key ASC, version DESC`,
  )
    .bind(businessId, key)
    .all<TemplateRow>();
  const map = new Map<string, TemplateRow>();
  for (const row of result.results ?? []) {
    if (!map.has(row.locale)) map.set(row.locale, row);
  }
  return map;
}

async function resolveCardUrl(env: Env, row: DueOutboxRow): Promise<string> {
  const origin = (env.APP_ORIGIN ?? 'https://dawer.tn').replace(/\/+$/, '');
  const qr = await env.DB.prepare(
    `SELECT public_code FROM loyalty_qr_codes
     WHERE business_id = ? AND active = 1 ORDER BY created_at ASC LIMIT 1`,
  )
    .bind(row.business_id)
    .first<{ public_code: string }>();
  if (!qr) return origin;
  const token = await mintCardToken(env, row.business_id, row.card_id);
  return `${origin}/l/${qr.public_code}?card=${encodeURIComponent(token)}`;
}

export async function runLoyaltyNotifications(
  env: Env,
  nowInput: Date = new Date(),
): Promise<LoyaltyAutomationReport> {
  const nowMs = nowInput.getTime();
  const nowIso = nowInput.toISOString();
  const report: LoyaltyAutomationReport = {
    sent: 0,
    retried: 0,
    failed: 0,
    suppressed: 0,
    ambiguous: 0,
    skipped: 0,
  };

  const stale = await env.DB.prepare(
    `UPDATE loyalty_notification_outbox
     SET status = 'ambiguous', last_error = 'lease_expired', lease_owner = NULL,
         lease_expires_at = NULL, updated_at = ?
     WHERE status = 'sending' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?`,
  )
    .bind(nowIso, nowIso)
    .run();
  report.ambiguous += Number(stale.meta?.changes ?? 0);

  if (!getWhatsAppConfig(env)) return report;

  const gate = pacingGateFor(env);
  const due = await env.DB.prepare(
    `SELECT o.*,
            c.full_name AS customer_full_name,
            c.phone_e164 AS customer_phone_e164,
            c.preferred_locale AS customer_preferred_locale,
            c.status AS customer_status,
            c.do_not_contact_at AS customer_do_not_contact_at,
            (SELECT cc.status FROM retention_customer_consents cc
              WHERE cc.business_id = o.business_id AND cc.customer_id = o.customer_id
                AND cc.channel = 'whatsapp' LIMIT 1) AS whatsapp_consent_status,
            card.status AS card_status,
            card.balance AS card_balance,
            card.reward_expires_at AS card_reward_expires_at,
            b.name AS business_name,
            b.timezone AS business_timezone,
            p.name AS program_name,
            p.target_stamps AS target_stamps,
            p.reward_title AS reward_title
     FROM loyalty_notification_outbox o
     JOIN retention_customers c
       ON c.business_id = o.business_id AND c.id = o.customer_id
     JOIN loyalty_cards card
       ON card.business_id = o.business_id AND card.id = o.card_id
     JOIN businesses b ON b.id = o.business_id
     JOIN loyalty_programs p ON p.business_id = o.business_id
     WHERE o.status IN ('queued', 'retry_wait')
       AND (o.due_at IS NULL OR o.due_at <= ?)
       AND (o.next_attempt_at IS NULL OR o.next_attempt_at <= ?)
     ORDER BY o.created_at ASC, o.rowid ASC
     LIMIT ?`,
  )
    .bind(nowIso, nowIso, BATCH_LIMIT)
    .all<DueOutboxRow>();

  for (const row of due.results ?? []) {
    const businessId = row.business_id;
    try {
      const permanentBlock =
        row.customer_status !== 'active'
          ? 'customer_inactive'
          : row.customer_do_not_contact_at !== null
            ? 'do_not_contact'
            : row.whatsapp_consent_status === 'revoked'
              ? 'consent_revoked'
              : row.whatsapp_consent_status !== 'granted'
                ? 'no_consent'
                : row.kind !== 'loyalty_welcome' && row.card_status !== 'reward_ready'
                  ? 'reward_not_ready'
                  : null;
      if (permanentBlock) {
        const suppressed = await env.DB.prepare(
          `UPDATE loyalty_notification_outbox
           SET status = 'suppressed', last_error = ?, lease_owner = NULL,
               lease_expires_at = NULL, next_attempt_at = NULL, updated_at = ?
           WHERE id = ? AND business_id = ? AND status IN ('queued', 'retry_wait')`,
        )
          .bind(permanentBlock, nowIso, row.id, businessId)
          .run();
        if (Number(suppressed.meta?.changes ?? 0) > 0) report.suppressed += 1;
        continue;
      }

      if (Number(row.attempt_count) >= MAX_ATTEMPTS) {
        const failed = await env.DB.prepare(
          `UPDATE loyalty_notification_outbox
           SET status = 'failed', failed_at = ?, last_error = 'exhausted',
               lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = ?
           WHERE id = ? AND business_id = ? AND status IN ('queued', 'retry_wait')`,
        )
          .bind(nowIso, nowIso, row.id, businessId)
          .run();
        if (Number(failed.meta?.changes ?? 0) > 0) report.failed += 1;
        continue;
      }

      const kind = row.kind as LoyaltyTemplateKey;
      const templates = await loadLoyaltyTemplatesByLocale(env, businessId, kind);
      const resolved = resolveTemplateForLocales(templates, [
        row.customer_preferred_locale,
        row.locale,
        'fr',
      ]);
      const envFallback = String(env[ENV_TEMPLATE_FALLBACK[row.kind]] ?? '').trim();
      const templateName =
        (resolved.template?.provider_template_name ?? '').trim() || envFallback;
      if (!templateName) {
        await env.DB.prepare(
          `UPDATE loyalty_notification_outbox
           SET last_error = 'template_name_missing', next_attempt_at = ?, updated_at = ?
           WHERE id = ? AND business_id = ? AND status IN ('queued', 'retry_wait')`,
        )
          .bind(new Date(nowMs + 60 * 60_000).toISOString(), nowIso, row.id, businessId)
          .run();
        report.skipped += 1;
        continue;
      }
      const language =
        (resolved.template?.provider_template_locale ?? '').trim() ||
        providerLocaleFor(resolved.locale);
      const variableNames =
        parseProviderVariables(resolved.template?.provider_variables) ?? [
          ...DEFAULT_LOYALTY_PROVIDER_VARIABLES[kind],
        ];
      const timezone = row.business_timezone || 'Africa/Tunis';
      const expiresDate = row.card_reward_expires_at
        ? formatLocalDate(row.card_reward_expires_at, timezone)
        : '';
      const cardUrl = await resolveCardUrl(env, row);
      const variablesMap: Record<string, string> = {
        client_name: firstNameOf(row.customer_full_name) || 'client',
        business_name: row.business_name,
        program_name: row.program_name,
        balance: String(row.card_balance),
        target: String(row.target_stamps),
        unit: row.target_stamps > 1 ? 'tampons' : 'tampon',
        reward_title: row.reward_title,
        expires_date: expiresDate,
        card_url: cardUrl,
      };
      const variables = variableNames.map((name) => variablesMap[name] ?? '');
      const renderedBody = renderTemplate(resolved.body, variablesMap).body;
      const messageHash = await sha256Hex(renderedBody);

      const owner = crypto.randomUUID();
      const leaseExpiresAt = new Date(nowMs + LEASE_MS).toISOString();
      const claim = await env.DB.prepare(
        `UPDATE loyalty_notification_outbox
         SET status = 'sending', attempt_count = attempt_count + 1,
             lease_owner = ?, lease_expires_at = ?, next_attempt_at = NULL,
             template_id = ?, template_version = ?, updated_at = ?
         WHERE id = ? AND business_id = ? AND status IN ('queued', 'retry_wait')
           AND (next_attempt_at IS NULL OR next_attempt_at <= ?)`,
      )
        .bind(
          owner,
          leaseExpiresAt,
          resolved.template?.id ?? null,
          resolved.template?.version ?? null,
          nowIso,
          row.id,
          businessId,
          nowIso,
        )
        .run();
      if (Number(claim.meta?.changes ?? 0) <= 0) {
        report.skipped += 1;
        continue;
      }
      void messageHash;
      const attemptNumber = Number(row.attempt_count) + 1;

      const permit = await gate.acquire();
      if (!permit.allowed) {
        const waitMs = Math.max(0, Number(permit.waitMs ?? 0));
        await env.DB.prepare(
          `UPDATE loyalty_notification_outbox
           SET status = 'retry_wait', attempt_count = MAX(attempt_count - 1, 0),
               next_attempt_at = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
           WHERE id = ? AND business_id = ? AND status = 'sending' AND lease_owner = ?`,
        )
          .bind(new Date(nowMs + waitMs).toISOString(), nowIso, row.id, businessId, owner)
          .run();
        report.retried += 1;
        break;
      }

      const result = await sendTemplateMessage(env, {
        to: row.customer_phone_e164,
        templateName,
        language,
        variables,
      });

      if (result.ok) {
        await env.DB.prepare(
          `UPDATE loyalty_notification_outbox
           SET status = 'accepted', sent_at = ?, provider_message_id = ?,
               lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL,
               last_error = NULL, updated_at = ?
           WHERE id = ? AND business_id = ? AND status = 'sending' AND lease_owner = ?`,
        )
          .bind(nowIso, result.messageId ?? null, nowIso, row.id, businessId, owner)
          .run();
        report.sent += 1;
        await writeAuditLog(env, {
          businessId,
          userId: null,
          action: 'loyalty.notification.sent',
          entityType: 'loyalty_notification',
          entityId: row.id,
          metadata: {
            cardId: row.card_id,
            kind: row.kind,
            templateName,
            language,
            locale: resolved.locale,
            providerMessageId: result.messageId ?? null,
          },
        });
        continue;
      }

      const errorCode =
        result.errorCode !== undefined
          ? String(result.errorCode)
          : result.status !== undefined
            ? String(result.status)
            : result.error ?? 'unknown';
      let errorClass: string;
      if (result.error === 'WhatsApp is not configured.') errorClass = 'config';
      else if (result.authFailed) errorClass = 'auth';
      else if (result.templateBlocked) errorClass = 'template';
      else if (result.status === 429) errorClass = 'rate_limited';
      else if (result.status !== undefined && result.status >= 500) errorClass = 'provider_5xx';
      else if (result.status === undefined) errorClass = 'network';
      else errorClass = 'client';

      if (result.status === 429) await gate.reportRateLimit(result.retryAfterMs);
      const retryable =
        errorClass === 'rate_limited' ||
        errorClass === 'provider_5xx' ||
        errorClass === 'network';

      if (retryable && attemptNumber < MAX_ATTEMPTS) {
        const backoff =
          RETRY_BACKOFF_MS[Math.min(attemptNumber - 1, RETRY_BACKOFF_MS.length - 1)]!;
        await env.DB.prepare(
          `UPDATE loyalty_notification_outbox
           SET status = 'retry_wait', next_attempt_at = ?, last_error = ?,
               lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
           WHERE id = ? AND business_id = ? AND status = 'sending' AND lease_owner = ?`,
        )
          .bind(
            new Date(nowMs + backoff).toISOString(),
            `${errorClass}:${errorCode}`,
            nowIso,
            row.id,
            businessId,
            owner,
          )
          .run();
        report.retried += 1;
        if (errorClass === 'rate_limited') break;
        continue;
      }

      await env.DB.prepare(
        `UPDATE loyalty_notification_outbox
         SET status = 'failed', failed_at = ?, last_error = ?,
             lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = ?
         WHERE id = ? AND business_id = ? AND status = 'sending' AND lease_owner = ?`,
      )
        .bind(nowIso, `${errorClass}:${errorCode}`, nowIso, row.id, businessId, owner)
        .run();
      report.failed += 1;
    } catch (error) {
      console.error('loyalty.notification.row_failed', row.id, error);
    }
  }

  return report;
}
