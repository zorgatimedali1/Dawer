import { z } from 'zod';
import type { Env } from '../../../types';
import { sha256Hex } from '../../../lib/crypto';
import { writeAuditLog } from '../../../lib/tenant';
import type { TenantContext } from '../http/context';
import { requireRetentionEnabled } from '../http/context';
import { ApiError, ok, parseWithSchema, readJsonBody } from '../http/response';
import { serializeCycle, serializeLog } from '../data/serialize';
import type { CustomerRow, CycleRow, LogRow, TemplateRow, VisitRow } from '../data/types';
import { computeDueState } from '../domain/cycles';
import {
  addDays,
  addUtcDaysToIso,
  formatLocalDate,
  todayInTimezone,
} from '../domain/dates';
import { buildWhatsAppUrl } from '../domain/phone';
import {
  buildTemplateVariables,
  renderTemplate,
  resolveTemplateForLocales,
} from '../domain/templates';

const manualLinkSchema = z.object({
  locale: z.string().max(40).optional(),
});

const manualConfirmSchema = z.object({
  logId: z.string().min(1).max(100),
});

const skipSchema = z.object({
  reason: z.string().max(200).nullish(),
});

/**
 * Server-side enforcement of the same blockers surfaced by the queue. The UI
 * disables actions, but direct API calls must not bypass expiry, the
 * not-due-yet gate, or the post-visit/contact cooldown.
 */
function assertContactableNow(
  customer: CustomerRow,
  cycle: CycleRow,
  context: TenantContext,
): void {
  const nowMs = Date.now();
  const today = todayInTimezone(context.settings.timezone, new Date(nowMs));
  const dueState = computeDueState(
    today,
    cycle.remind_from_date,
    cycle.due_date,
    cycle.send_by_date,
  );
  if (dueState === 'expired') {
    throw new ApiError(409, 'This cycle has expired and can no longer be contacted.');
  }
  if (today < cycle.remind_from_date) {
    throw new ApiError(409, 'This reminder is not due yet.');
  }
  if (customer.next_contact_after) {
    const nextMs = Date.parse(customer.next_contact_after);
    if (Number.isFinite(nextMs) && nextMs > nowMs) {
      throw new ApiError(409, 'Customer is in a contact cooldown period.');
    }
  }
}

function maxIsoInstant(existing: string | null | undefined, candidate: string): string {
  const existingMs = existing ? Date.parse(existing) : Number.NaN;
  const candidateMs = Date.parse(candidate);
  if (Number.isFinite(existingMs) && existingMs > candidateMs) {
    return new Date(existingMs).toISOString();
  }
  return candidate;
}

async function loadCycleForTenant(
  env: Env,
  businessId: string,
  cycleId: string,
): Promise<CycleRow | null> {
  return env.DB.prepare(`SELECT * FROM retention_cycles WHERE id = ? AND business_id = ? LIMIT 1`)
    .bind(cycleId, businessId)
    .first<CycleRow>();
}

async function loadCustomerForTenant(
  env: Env,
  businessId: string,
  customerId: string,
): Promise<CustomerRow | null> {
  return env.DB.prepare(`SELECT * FROM retention_customers WHERE id = ? AND business_id = ? LIMIT 1`)
    .bind(customerId, businessId)
    .first<CustomerRow>();
}

async function loadManualReminderLog(
  env: Env,
  businessId: string,
  cycleId: string,
): Promise<LogRow | null> {
  return env.DB.prepare(
    `SELECT * FROM retention_logs
     WHERE business_id = ? AND cycle_id = ? AND channel = 'manual_whatsapp' AND kind = 'reminder'
     LIMIT 1`,
  )
    .bind(businessId, cycleId)
    .first<LogRow>();
}

async function loadTemplatesByLocale(
  env: Env,
  businessId: string,
): Promise<Map<string, TemplateRow>> {
  const result = await env.DB.prepare(
    `SELECT * FROM retention_templates
     WHERE business_id = ? AND key = 'winback' AND channel = 'manual_whatsapp' AND active = 1
     ORDER BY variant_key ASC, version DESC`,
  )
    .bind(businessId)
    .all<TemplateRow>();
  const map = new Map<string, TemplateRow>();
  for (const row of result.results ?? []) {
    if (!map.has(row.locale)) map.set(row.locale, row);
  }
  return map;
}

export async function handleManualLink(
  request: Request,
  env: Env,
  context: TenantContext,
  cycleId: string,
): Promise<Response> {
  const body = await readJsonBody(request, { allowEmpty: true });
  const input = parseWithSchema(manualLinkSchema, body);
  requireRetentionEnabled(context);

  const cycle = await loadCycleForTenant(env, context.businessId, cycleId);
  if (!cycle) throw new ApiError(404, 'Cycle not found.');
  if (cycle.status !== 'pending') {
    throw new ApiError(409, 'Only pending cycles can be opened for manual contact.');
  }

  const customer = await loadCustomerForTenant(env, context.businessId, cycle.customer_id);
  if (!customer) throw new ApiError(404, 'Customer not found.');
  if (customer.do_not_contact_at !== null) {
    throw new ApiError(409, 'Customer has opted out of contact.');
  }
  if (customer.status !== 'active') {
    throw new ApiError(409, 'Customer is not active.');
  }

  assertContactableNow(customer, cycle, context);

  const sourceVisit = await env.DB.prepare(
    `SELECT * FROM retention_visits WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(cycle.source_visit_id, context.businessId)
    .first<VisitRow>();
  if (!sourceVisit) throw new ApiError(404, 'Source visit not found.');

  const templates = await loadTemplatesByLocale(env, context.businessId);
  const resolved = resolveTemplateForLocales(templates, [
    input.locale,
    customer.preferred_locale,
    context.settings.fallback_locale,
    'fr',
  ]);
  const rendered = renderTemplate(
    resolved.body,
    buildTemplateVariables({
      customerName: customer.full_name,
      serviceName: sourceVisit.service_name_snapshot,
      businessName: context.businessName,
      dueDate: cycle.due_date,
    }),
  );

  const now = new Date().toISOString();
  const messageHash = await sha256Hex(rendered.body);
  const idempotencyKey = `retention:${context.businessId}:${cycleId}:manual_whatsapp:reminder`;

  let existingLog = await loadManualReminderLog(env, context.businessId, cycleId);

  // Defensive: the idempotency key is globally unique; if a row exists under
  // this exact key on this cycle it is the same reminder log.
  if (!existingLog) {
    const byKey = await env.DB.prepare(
      `SELECT * FROM retention_logs WHERE idempotency_key = ? LIMIT 1`,
    )
      .bind(idempotencyKey)
      .first<LogRow>();
    if (byKey && byKey.business_id === context.businessId && byKey.cycle_id === cycleId) {
      existingLog = byKey;
    }
  }

  let logId: string;
  let openedAt = now;

  if (existingLog) {
    if (existingLog.status === 'manual_confirmed') {
      throw new ApiError(409, 'This reminder has already been confirmed.');
    }
    if (existingLog.status !== 'manual_opened') {
      throw new ApiError(409, 'This reminder log cannot be reopened.');
    }
    logId = existingLog.id;
    const updateResult = await env.DB.prepare(
      `UPDATE retention_logs
       SET opened_at = ?, message_hash = ?, template_id = ?, template_version = ?,
           locale = ?, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'manual_opened'
         AND EXISTS (
           SELECT 1 FROM retention_cycles rc
           WHERE rc.id = ? AND rc.business_id = ? AND rc.status = 'pending'
         )`,
    )
      .bind(
        now,
        messageHash,
        resolved.template?.id ?? null,
        resolved.template?.version ?? null,
        resolved.locale,
        now,
        logId,
        context.businessId,
        cycleId,
        context.businessId,
      )
      .run();

    if (Number(updateResult.meta?.changes ?? 0) <= 0) {
      const [raced, freshCycle] = await Promise.all([
        loadManualReminderLog(env, context.businessId, cycleId),
        loadCycleForTenant(env, context.businessId, cycleId),
      ]);
      if (raced?.status === 'manual_confirmed') {
        throw new ApiError(409, 'This reminder has already been confirmed.');
      }
      if (freshCycle && freshCycle.status !== 'pending') {
        throw new ApiError(409, 'Only pending cycles can be opened for manual contact.');
      }
      throw new ApiError(409, 'Unable to reopen this reminder log.');
    }
  } else {
    logId = crypto.randomUUID();
    openedAt = now;
    try {
      const insertResult = await env.DB.prepare(
        `INSERT INTO retention_logs (
           id, business_id, cycle_id, customer_id, channel, provider, kind,
           template_id, template_version, locale, message_hash, idempotency_key,
           status, attempt_count, opened_at, created_at, updated_at
         )
         SELECT ?, ?, ?, ?, 'manual_whatsapp', 'manual', 'reminder', ?, ?, ?, ?, ?, 'manual_opened', 1, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM retention_cycles rc
           WHERE rc.id = ? AND rc.business_id = ? AND rc.status = 'pending'
         )`,
      )
        .bind(
          logId,
          context.businessId,
          cycleId,
          customer.id,
          resolved.template?.id ?? null,
          resolved.template?.version ?? null,
          resolved.locale,
          messageHash,
          idempotencyKey,
          now,
          now,
          now,
          cycleId,
          context.businessId,
        )
        .run();
      if (Number(insertResult.meta?.changes ?? 0) <= 0) {
        throw new ApiError(409, 'Only pending cycles can be opened for manual contact.');
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      if (!/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|constraint failed/i.test(message)) {
        throw error;
      }
      const raced = await loadManualReminderLog(env, context.businessId, cycleId);
      if (raced?.status === 'manual_confirmed') {
        throw new ApiError(409, 'This reminder has already been confirmed.');
      }
      if (!raced || raced.status !== 'manual_opened') {
        throw new ApiError(409, 'Unable to open this reminder log.');
      }
      logId = raced.id;
      const racedUpdate = await env.DB.prepare(
        `UPDATE retention_logs
         SET opened_at = ?, message_hash = ?, template_id = ?, template_version = ?,
             locale = ?, updated_at = ?
         WHERE id = ? AND business_id = ? AND status = 'manual_opened'
           AND EXISTS (
             SELECT 1 FROM retention_cycles rc
             WHERE rc.id = ? AND rc.business_id = ? AND rc.status = 'pending'
           )`,
      )
        .bind(
          now,
          messageHash,
          resolved.template?.id ?? null,
          resolved.template?.version ?? null,
          resolved.locale,
          now,
          logId,
          context.businessId,
          cycleId,
          context.businessId,
        )
        .run();
      if (Number(racedUpdate.meta?.changes ?? 0) <= 0) {
        const freshCycle = await loadCycleForTenant(env, context.businessId, cycleId);
        if (freshCycle && freshCycle.status !== 'pending') {
          throw new ApiError(409, 'Only pending cycles can be opened for manual contact.');
        }
        throw new ApiError(409, 'Unable to reopen this reminder log.');
      }
    }
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.manual_link.opened',
    entityType: 'retention_cycle',
    entityId: cycleId,
    metadata: {
      cycleId,
      logId,
      locale: resolved.locale,
      templateVersion: resolved.template?.version ?? null,
    },
  });

  return ok({
    logId,
    url: buildWhatsAppUrl(customer.phone_e164, rendered.body),
    body: rendered.body,
    locale: resolved.locale,
    openedAt,
  });
}

export async function handleManualConfirm(
  request: Request,
  env: Env,
  context: TenantContext,
  cycleId: string,
): Promise<Response> {
  const input = parseWithSchema(manualConfirmSchema, await readJsonBody(request));

  const cycle = await loadCycleForTenant(env, context.businessId, cycleId);
  if (!cycle) throw new ApiError(404, 'Cycle not found.');

  const logRow = await env.DB.prepare(
    `SELECT * FROM retention_logs WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(input.logId, context.businessId)
    .first<LogRow>();

  const logMatchesCycle =
    logRow !== null &&
    logRow.cycle_id === cycleId &&
    logRow.channel === 'manual_whatsapp' &&
    logRow.kind === 'reminder';

  // Idempotent replay of a successful confirmation.
  if (cycle.status === 'sent' && logMatchesCycle && logRow?.status === 'manual_confirmed') {
    return ok({ cycle: serializeCycle(cycle) });
  }

  requireRetentionEnabled(context);

  if (cycle.status !== 'pending') {
    throw new ApiError(409, 'Cycle is no longer pending.');
  }

  if (!logRow || !logMatchesCycle) {
    throw new ApiError(404, 'Reminder log not found.');
  }
  if (logRow.status !== 'manual_opened') {
    throw new ApiError(409, 'Reminder is not awaiting confirmation.');
  }

  const customer = await loadCustomerForTenant(env, context.businessId, cycle.customer_id);
  if (!customer) throw new ApiError(404, 'Customer not found.');
  if (customer.do_not_contact_at !== null) {
    throw new ApiError(409, 'Customer has opted out of contact.');
  }
  assertContactableNow(customer, cycle, context);

  const now = new Date();
  const nowIso = now.toISOString();
  const today = formatLocalDate(now, context.settings.timezone);
  const attributionExpiresOn = addDays(today, Number(context.settings.attribution_window_days));
  const cooldownCandidate = addUtcDaysToIso(now.getTime(), Number(context.settings.cooldown_days));
  const nextContactAfter = maxIsoInstant(customer.next_contact_after, cooldownCandidate);

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE retention_cycles
       SET status = 'sent', first_sent_at = ?, contacted_channel = 'manual_whatsapp',
           attribution_expires_on = ?, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'pending'`,
    ).bind(nowIso, attributionExpiresOn, nowIso, cycleId, context.businessId),
    env.DB.prepare(
      `UPDATE retention_logs
       SET status = 'manual_confirmed', confirmed_at = ?, sent_at = ?, updated_at = ?
       WHERE id = ? AND business_id = ? AND cycle_id = ?
         AND channel = 'manual_whatsapp' AND kind = 'reminder' AND status = 'manual_opened'
         AND EXISTS (
           SELECT 1 FROM retention_cycles rc
           WHERE rc.id = ? AND rc.business_id = ? AND rc.status = 'sent' AND rc.first_sent_at = ?
         )`,
    ).bind(
      nowIso,
      nowIso,
      nowIso,
      logRow.id,
      context.businessId,
      cycleId,
      cycleId,
      context.businessId,
      nowIso,
    ),
    env.DB.prepare(
      `UPDATE retention_customers
       SET next_contact_after = ?, updated_at = ?
       WHERE id = ? AND business_id = ?
         AND EXISTS (
           SELECT 1 FROM retention_cycles rc
           WHERE rc.id = ? AND rc.business_id = ? AND rc.status = 'sent' AND rc.first_sent_at = ?
         )`,
    ).bind(
      nextContactAfter,
      nowIso,
      customer.id,
      context.businessId,
      cycleId,
      context.businessId,
      nowIso,
    ),
  ];

  const results = await env.DB.batch(statements);
  const cycleChanged = Number(results[0]?.meta?.changes ?? 0);
  const logChanged = Number(results[1]?.meta?.changes ?? 0);

  if (logChanged <= 0 || cycleChanged <= 0) {
    const [freshCycle, freshLog] = await Promise.all([
      loadCycleForTenant(env, context.businessId, cycleId),
      env.DB.prepare(
        `SELECT * FROM retention_logs WHERE id = ? AND business_id = ? LIMIT 1`,
      )
        .bind(logRow.id, context.businessId)
        .first<LogRow>(),
    ]);
    if (
      freshCycle &&
      freshCycle.status === 'sent' &&
      freshLog &&
      freshLog.status === 'manual_confirmed' &&
      freshLog.cycle_id === cycleId
    ) {
      return ok({ cycle: serializeCycle(freshCycle) });
    }
    if (freshCycle && freshCycle.status !== 'pending') {
      throw new ApiError(409, 'Cycle is no longer pending.');
    }
    throw new ApiError(409, 'Unable to confirm this reminder. Please refresh and try again.');
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.cycle.manual_confirmed',
    entityType: 'retention_cycle',
    entityId: cycleId,
    metadata: {
      cycleId,
      logId: logRow.id,
      locale: logRow.locale,
      attributionExpiresOn,
    },
  });

  const updated = await loadCycleForTenant(env, context.businessId, cycleId);
  return ok({ cycle: serializeCycle(updated as CycleRow) });
}

export async function handleCycleSkip(
  request: Request,
  env: Env,
  context: TenantContext,
  cycleId: string,
): Promise<Response> {
  const body = await readJsonBody(request, { allowEmpty: true });
  const input = parseWithSchema(skipSchema, body);

  const cycle = await loadCycleForTenant(env, context.businessId, cycleId);
  if (!cycle) throw new ApiError(404, 'Cycle not found.');
  if (cycle.status !== 'pending') {
    throw new ApiError(409, 'Only pending cycles can be skipped.');
  }

  const trimmed = (input.reason ?? '').trim();
  const reason = trimmed.length > 0 ? trimmed : 'manual_skip';
  const now = new Date().toISOString();

  const result = await env.DB.prepare(
    `UPDATE retention_cycles
     SET status = 'skipped', status_reason = ?, updated_at = ?
     WHERE id = ? AND business_id = ? AND status = 'pending'`,
  )
    .bind(reason, now, cycleId, context.businessId)
    .run();

  if (Number(result.meta?.changes ?? 0) <= 0) {
    throw new ApiError(409, 'Only pending cycles can be skipped.');
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.cycle.skipped',
    entityType: 'retention_cycle',
    entityId: cycleId,
    metadata: { cycleId, reason },
  });

  const updated = await loadCycleForTenant(env, context.businessId, cycleId);
  return ok({ cycle: serializeCycle(updated as CycleRow) });
}

export async function handleCycleLogs(
  env: Env,
  context: TenantContext,
  cycleId: string,
): Promise<Response> {
  const cycle = await loadCycleForTenant(env, context.businessId, cycleId);
  if (!cycle) throw new ApiError(404, 'Cycle not found.');

  const result = await env.DB.prepare(
    `SELECT * FROM retention_logs
     WHERE business_id = ? AND cycle_id = ?
     ORDER BY created_at DESC, rowid DESC`,
  )
    .bind(context.businessId, cycleId)
    .all<LogRow>();

  return ok({ logs: (result.results ?? []).map(serializeLog) });
}
