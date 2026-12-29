import type { Env } from '../../../types';
import { sha256Hex } from '../../../lib/crypto';
import { writeAuditLog } from '../../../lib/tenant';
import { getWhatsAppConfig, pacingGateFor, sendTemplateMessage } from '../../../lib/whatsapp';
import type { Locale, LogRow, SettingsRow, TemplateRow } from '../data/types';
import { addDays, addUtcDaysToIso, formatLocalDate } from '../domain/dates';
import {
  DEFAULT_PROVIDER_VARIABLES,
  buildTemplateVariables,
  parseProviderVariables,
  providerLocaleFor,
  renderTemplate,
  resolveTemplateForLocales,
} from '../domain/templates';

export type RetentionAutomationReport = {
  tenants: number;
  sent: number;
  retried: number;
  failed: number;
  suppressed: number;
  ambiguous: number;
  skipped: number;
};

const TEMPLATE_KEY = 'winback';
const MAX_ATTEMPTS = 3;
const LEASE_MS = 5 * 60_000;
/** Bounded backoff after the 1st, 2nd and 3rd failed attempts. */
const RETRY_BACKOFF_MS = [15 * 60_000, 60 * 60_000, 4 * 60 * 60_000];
const CYCLE_BATCH_LIMIT = 50;
const TENANT_BATCH_LIMIT = 200;

type DueCycleRow = {
  id: string;
  business_id: string;
  customer_id: string;
  service_id: string;
  status: string;
  due_date: string;
  remind_from_date: string;
  send_by_date: string;
  customer_full_name: string;
  customer_phone_e164: string;
  customer_preferred_locale: Locale;
  customer_next_contact_after: string | null;
  customer_do_not_contact_at: string | null;
  customer_status: string;
  visit_local_date: string;
  visit_service_name: string;
  visit_status: string;
  whatsapp_consent_status: string | null;
};

function localMinuteOfDay(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  });
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  const rawHour = values.hour === '24' ? '0' : values.hour;
  const hour = Number(rawHour ?? '0');
  const minute = Number(values.minute ?? '0');
  return hour * 60 + minute;
}

function maxIsoInstant(existing: string | null | undefined, candidate: string): string {
  const existingMs = existing ? Date.parse(existing) : Number.NaN;
  const candidateMs = Date.parse(candidate);
  if (Number.isFinite(existingMs) && existingMs > candidateMs) {
    return new Date(existingMs).toISOString();
  }
  return candidate;
}

async function loadTemplatesByLocale(
  env: Env,
  businessId: string,
): Promise<Map<string, TemplateRow>> {
  // Automated rows shadow the manual_whatsapp rows so merchants can configure
  // provider metadata from the UI while a dedicated `whatsapp` row still wins.
  const result = await env.DB.prepare(
    `SELECT * FROM retention_templates
     WHERE business_id = ? AND key = ? AND active = 1
       AND channel IN ('whatsapp', 'manual_whatsapp')
     ORDER BY CASE channel WHEN 'whatsapp' THEN 0 ELSE 1 END,
              variant_key ASC, version DESC`,
  )
    .bind(businessId, TEMPLATE_KEY)
    .all<TemplateRow>();
  const map = new Map<string, TemplateRow>();
  for (const row of result.results ?? []) {
    if (!map.has(row.locale)) map.set(row.locale, row);
  }
  return map;
}

async function loadReminderLog(
  env: Env,
  businessId: string,
  cycleId: string,
): Promise<LogRow | null> {
  return env.DB.prepare(
    `SELECT * FROM retention_logs
     WHERE business_id = ? AND cycle_id = ? AND channel = 'whatsapp' AND kind = 'reminder'
     LIMIT 1`,
  )
    .bind(businessId, cycleId)
    .first<LogRow>();
}

async function suppressWaitingLog(
  env: Env,
  businessId: string,
  logId: string,
  reason: string,
  nowIso: string,
): Promise<number> {
  const result = await env.DB.prepare(
    `UPDATE retention_logs
     SET status = 'suppressed', error_class = ?, lease_owner = NULL, lease_expires_at = NULL,
         next_attempt_at = NULL, updated_at = ?
     WHERE id = ? AND business_id = ? AND status IN ('queued', 'retry_wait')`,
  )
    .bind(reason, nowIso, logId, businessId)
    .run();
  return Number(result.meta?.changes ?? 0);
}

/**
 * Automated retention dispatcher (cron: every 10 minutes).
 *
 * Sends due win-back reminders through the shared Meta WhatsApp template API
 * with strict tenant isolation, idempotent per-cycle logs, lease claiming,
 * bounded retries, consent/quiet/cooldown gates and webhook-receipt tracking.
 */
export async function runRetentionAutomation(
  env: Env,
  nowInput: Date = new Date(),
): Promise<RetentionAutomationReport> {
  const now = nowInput;
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const report: RetentionAutomationReport = {
    tenants: 0,
    sent: 0,
    retried: 0,
    failed: 0,
    suppressed: 0,
    ambiguous: 0,
    skipped: 0,
  };

  // A previous worker crashed mid-send: never retry (duplicate risk), settle
  // the log as ambiguous so it is terminal and visible in audits.
  const stale = await env.DB.prepare(
    `UPDATE retention_logs
     SET status = 'ambiguous', error_class = 'lease_expired', lease_owner = NULL,
         lease_expires_at = NULL, updated_at = ?
     WHERE channel = 'whatsapp' AND kind = 'reminder' AND status = 'sending'
       AND lease_expires_at IS NOT NULL AND lease_expires_at < ?`,
  )
    .bind(nowIso, nowIso)
    .run();
  report.ambiguous += Number(stale.meta?.changes ?? 0);

  if (!getWhatsAppConfig(env)) return report;

  const gate = pacingGateFor(env);
  const tenants = await env.DB.prepare(
    `SELECT rs.*, b.name AS business_name
     FROM retention_settings rs
     JOIN businesses b ON b.id = rs.business_id
     WHERE rs.enabled = 1 AND rs.automation_enabled = 1
     ORDER BY rs.updated_at ASC
     LIMIT ?`,
  )
    .bind(TENANT_BATCH_LIMIT)
    .all<SettingsRow & { business_name: string }>();

  for (const settings of tenants.results ?? []) {
    report.tenants += 1;
    const businessId = settings.business_id;

    try {
      const minuteOfDay = localMinuteOfDay(now, settings.timezone);
      if (
        minuteOfDay < Number(settings.send_window_start_minute) ||
        minuteOfDay >= Number(settings.send_window_end_minute)
      ) {
        report.skipped += 1;
        continue;
      }

      const today = formatLocalDate(now, settings.timezone);
      const templates = await loadTemplatesByLocale(env, businessId);
      const cycles = await env.DB.prepare(
        `SELECT rc.id, rc.business_id, rc.customer_id, rc.service_id, rc.status,
                rc.due_date, rc.remind_from_date, rc.send_by_date,
                c.full_name AS customer_full_name,
                c.phone_e164 AS customer_phone_e164,
                c.preferred_locale AS customer_preferred_locale,
                c.next_contact_after AS customer_next_contact_after,
                c.do_not_contact_at AS customer_do_not_contact_at,
                c.status AS customer_status,
                v.local_date AS visit_local_date,
                v.service_name_snapshot AS visit_service_name,
                v.status AS visit_status,
                (SELECT cc.status FROM retention_customer_consents cc
                  WHERE cc.business_id = rc.business_id
                    AND cc.customer_id = rc.customer_id
                    AND cc.channel = 'whatsapp'
                  LIMIT 1) AS whatsapp_consent_status
         FROM retention_cycles rc
         JOIN retention_customers c
           ON c.business_id = rc.business_id AND c.id = rc.customer_id
         JOIN retention_visits v
           ON v.business_id = rc.business_id AND v.id = rc.source_visit_id
         WHERE rc.business_id = ? AND rc.status = 'pending'
           AND rc.remind_from_date <= ? AND rc.send_by_date >= ?
         ORDER BY rc.due_date ASC, rc.created_at ASC, rc.rowid ASC
         LIMIT ?`,
      )
        .bind(businessId, today, today, CYCLE_BATCH_LIMIT)
        .all<DueCycleRow>();

      let tenantStopped = false;

      for (const cycle of cycles.results ?? []) {
        if (tenantStopped) break;

        const existing = await loadReminderLog(env, businessId, cycle.id);

        let permanentBlock: string | null = null;
        if (cycle.customer_status !== 'active') permanentBlock = 'customer_inactive';
        else if (cycle.customer_do_not_contact_at !== null) permanentBlock = 'do_not_contact';
        else if (cycle.visit_status !== 'active') permanentBlock = 'visit_voided';
        else if (cycle.whatsapp_consent_status === 'revoked') permanentBlock = 'consent_revoked';

        if (permanentBlock) {
          if (existing) {
            const suppressed = await suppressWaitingLog(
              env,
              businessId,
              existing.id,
              permanentBlock,
              nowIso,
            );
            if (suppressed > 0) report.suppressed += suppressed;
          }
          report.skipped += 1;
          continue;
        }

        const quietUntil = addDays(cycle.visit_local_date, Number(settings.post_visit_quiet_days));
        if (today < quietUntil) {
          report.skipped += 1;
          continue;
        }

        if (cycle.customer_next_contact_after) {
          const nextMs = Date.parse(cycle.customer_next_contact_after);
          if (Number.isFinite(nextMs) && nextMs > nowMs) {
            report.skipped += 1;
            continue;
          }
        }

        if (existing) {
          if (!['queued', 'retry_wait'].includes(existing.status)) {
            report.skipped += 1;
            continue;
          }
          if (existing.next_attempt_at) {
            const nextAttemptMs = Date.parse(existing.next_attempt_at);
            if (Number.isFinite(nextAttemptMs) && nextAttemptMs > nowMs) {
              report.skipped += 1;
              continue;
            }
          }
          if (Number(existing.attempt_count) >= MAX_ATTEMPTS) {
            const failed = await env.DB.prepare(
              `UPDATE retention_logs
               SET status = 'failed', failed_at = ?, error_class = 'exhausted',
                   lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = ?
               WHERE id = ? AND business_id = ? AND status IN ('queued', 'retry_wait')`,
            )
              .bind(nowIso, nowIso, existing.id, businessId)
              .run();
            if (Number(failed.meta?.changes ?? 0) > 0) report.failed += 1;
            continue;
          }
        }

        const resolved = resolveTemplateForLocales(templates, [
          cycle.customer_preferred_locale,
          settings.default_locale,
          settings.fallback_locale,
          'fr',
        ]);
        const templateName =
          (resolved.template?.provider_template_name ?? '').trim() ||
          (env.RETENTION_WHATSAPP_TEMPLATE_NAME ?? '').trim();
        if (!templateName) {
          report.skipped += 1;
          tenantStopped = true;
          break;
        }
        const language =
          (resolved.template?.provider_template_locale ?? '').trim() ||
          providerLocaleFor(resolved.locale);
        const variableNames =
          parseProviderVariables(resolved.template?.provider_variables) ?? [
            ...DEFAULT_PROVIDER_VARIABLES,
          ];
        const variablesMap = buildTemplateVariables({
          customerName: cycle.customer_full_name,
          serviceName: cycle.visit_service_name,
          businessName: settings.business_name,
          dueDate: cycle.due_date,
        });
        const variables = variableNames.map(
          (name) => (variablesMap as Record<string, string>)[name] ?? '',
        );
        const renderedBody = renderTemplate(resolved.body, variablesMap).body;
        const messageHash = await sha256Hex(renderedBody);

        const owner = crypto.randomUUID();
        const leaseExpiresAt = new Date(nowMs + LEASE_MS).toISOString();
        let logId: string;
        let attemptNumber: number;

        if (existing) {
          const claim = await env.DB.prepare(
            `UPDATE retention_logs
             SET status = 'sending', attempt_count = attempt_count + 1,
                 lease_owner = ?, lease_expires_at = ?, next_attempt_at = NULL,
                 template_id = ?, template_version = ?, locale = ?, message_hash = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND status IN ('queued', 'retry_wait')
               AND (next_attempt_at IS NULL OR next_attempt_at <= ?)`,
          )
            .bind(
              owner,
              leaseExpiresAt,
              resolved.template?.id ?? null,
              resolved.template?.version ?? null,
              resolved.locale,
              messageHash,
              nowIso,
              existing.id,
              businessId,
              nowIso,
            )
            .run();
          if (Number(claim.meta?.changes ?? 0) <= 0) {
            report.skipped += 1;
            continue;
          }
          logId = existing.id;
          attemptNumber = Number(existing.attempt_count) + 1;
        } else {
          logId = crypto.randomUUID();
          attemptNumber = 1;
          const idempotencyKey = `retention:${businessId}:${cycle.id}:whatsapp:reminder`;
          const insert = await env.DB.prepare(
            `INSERT OR IGNORE INTO retention_logs (
               id, business_id, cycle_id, customer_id, channel, provider, kind,
               template_id, template_version, locale, message_hash, idempotency_key,
               status, attempt_count, lease_owner, lease_expires_at, created_at, updated_at
             )
             SELECT ?, ?, ?, ?, 'whatsapp', 'meta', 'reminder', ?, ?, ?, ?, ?,
                    'sending', 1, ?, ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM retention_cycles rc
               WHERE rc.id = ? AND rc.business_id = ? AND rc.status = 'pending'
             )`,
          )
            .bind(
              logId,
              businessId,
              cycle.id,
              cycle.customer_id,
              resolved.template?.id ?? null,
              resolved.template?.version ?? null,
              resolved.locale,
              messageHash,
              idempotencyKey,
              owner,
              leaseExpiresAt,
              nowIso,
              nowIso,
              cycle.id,
              businessId,
            )
            .run();
          if (Number(insert.meta?.changes ?? 0) <= 0) {
            report.skipped += 1;
            continue;
          }
        }

        const permit = await gate.acquire();
        if (!permit.allowed) {
          const waitMs = Math.max(0, Number(permit.waitMs ?? 0));
          await env.DB.prepare(
            `UPDATE retention_logs
             SET status = 'retry_wait', attempt_count = MAX(attempt_count - 1, 0),
                 next_attempt_at = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
             WHERE id = ? AND business_id = ? AND status = 'sending' AND lease_owner = ?`,
          )
            .bind(new Date(nowMs + waitMs).toISOString(), nowIso, logId, businessId, owner)
            .run();
          report.retried += 1;
          tenantStopped = true;
          break;
        }

        const result = await sendTemplateMessage(env, {
          to: cycle.customer_phone_e164,
          templateName,
          language,
          variables,
        });

        if (result.ok) {
          const attributionExpiresOn = addDays(
            today,
            Number(settings.attribution_window_days),
          );
          const cooldownCandidate = addUtcDaysToIso(nowMs, Number(settings.cooldown_days));
          const nextContactAfter = maxIsoInstant(
            cycle.customer_next_contact_after,
            cooldownCandidate,
          );

          const [cycleResult, logResult] = await env.DB.batch([
            env.DB.prepare(
              `UPDATE retention_cycles
               SET status = 'sent', first_sent_at = ?, contacted_channel = 'whatsapp',
                   attribution_expires_on = ?, updated_at = ?
               WHERE id = ? AND business_id = ? AND status = 'pending'`,
            ).bind(nowIso, attributionExpiresOn, nowIso, cycle.id, businessId),
            env.DB.prepare(
              `UPDATE retention_logs
               SET status = 'accepted', sent_at = ?, provider_message_id = ?,
                   lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL,
                   error_code = NULL, error_class = NULL, updated_at = ?
               WHERE id = ? AND business_id = ? AND status = 'sending' AND lease_owner = ?`,
            ).bind(nowIso, result.messageId ?? null, nowIso, logId, businessId, owner),
            env.DB.prepare(
              `UPDATE retention_customers
               SET next_contact_after = ?, updated_at = ?
               WHERE id = ? AND business_id = ?
                 AND EXISTS (
                   SELECT 1 FROM retention_cycles rc
                   WHERE rc.id = ? AND rc.business_id = ? AND rc.status = 'sent'
                     AND rc.first_sent_at = ?
                 )`,
            ).bind(
              nextContactAfter,
              nowIso,
              cycle.customer_id,
              businessId,
              cycle.id,
              businessId,
              nowIso,
            ),
          ]);

          const logChanged = Number(logResult?.meta?.changes ?? 0);
          const cycleChanged = Number(cycleResult?.meta?.changes ?? 0);
          if (logChanged > 0 || cycleChanged > 0) report.sent += 1;

          await writeAuditLog(env, {
            businessId,
            userId: null,
            action: 'retention.auto.sent',
            entityType: 'retention_cycle',
            entityId: cycle.id,
            metadata: {
              cycleId: cycle.id,
              logId,
              templateName,
              language,
              locale: resolved.locale,
              providerMessageId: result.messageId ?? null,
              attributionExpiresOn,
            },
          });
          continue;
        }

        const errorCode =
          result.errorCode !== undefined
            ? String(result.errorCode)
            : result.status !== undefined
              ? String(result.status)
              : null;

        let errorClass: string;
        if (result.error === 'WhatsApp is not configured.') errorClass = 'config';
        else if (result.authFailed) errorClass = 'auth';
        else if (result.templateBlocked) errorClass = 'template';
        else if (result.status === 429) errorClass = 'rate_limited';
        else if (result.status !== undefined && result.status >= 500) errorClass = 'provider_5xx';
        else if (result.status === undefined) errorClass = 'network';
        else errorClass = 'client';

        if (result.status === 429) {
          await gate.reportRateLimit(result.retryAfterMs);
        }

        const retryable =
          errorClass === 'rate_limited' ||
          errorClass === 'provider_5xx' ||
          errorClass === 'network';

        if (retryable && attemptNumber < MAX_ATTEMPTS) {
          const backoff =
            RETRY_BACKOFF_MS[Math.min(attemptNumber - 1, RETRY_BACKOFF_MS.length - 1)] ??
            RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1]!;
          const nextAttemptAt = new Date(nowMs + backoff).toISOString();
          await env.DB.prepare(
            `UPDATE retention_logs
             SET status = 'retry_wait', next_attempt_at = ?, error_code = ?, error_class = ?,
                 lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
             WHERE id = ? AND business_id = ? AND status = 'sending' AND lease_owner = ?`,
          )
            .bind(nextAttemptAt, errorCode, errorClass, nowIso, logId, businessId, owner)
            .run();
          report.retried += 1;
          await writeAuditLog(env, {
            businessId,
            userId: null,
            action: 'retention.auto.retry_scheduled',
            entityType: 'retention_cycle',
            entityId: cycle.id,
            metadata: {
              cycleId: cycle.id,
              logId,
              attempt: attemptNumber,
              errorCode,
              errorClass,
              nextAttemptAt,
            },
          });
          if (errorClass === 'rate_limited') tenantStopped = true;
          continue;
        }

        await env.DB.prepare(
          `UPDATE retention_logs
           SET status = 'failed', failed_at = ?, error_code = ?, error_class = ?,
               lease_owner = NULL, lease_expires_at = NULL, next_attempt_at = NULL, updated_at = ?
           WHERE id = ? AND business_id = ? AND status = 'sending' AND lease_owner = ?`,
        )
          .bind(nowIso, errorCode, errorClass, nowIso, logId, businessId, owner)
          .run();
        report.failed += 1;
        await writeAuditLog(env, {
          businessId,
          userId: null,
          action: 'retention.auto.failed',
          entityType: 'retention_cycle',
          entityId: cycle.id,
          metadata: {
            cycleId: cycle.id,
            logId,
            attempt: attemptNumber,
            errorCode,
            errorClass,
          },
        });
        if (
          result.authFailed ||
          result.templateBlocked ||
          errorClass === 'config' ||
          errorClass === 'rate_limited'
        ) {
          tenantStopped = true;
        }
      }
    } catch (error) {
      console.error('Retention automation failed for tenant.', businessId, error);
    }
  }

  return report;
}
