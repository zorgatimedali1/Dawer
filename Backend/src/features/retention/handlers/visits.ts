import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { TenantContext } from '../http/context';
import { requireOwner, requireRetentionEnabled } from '../http/context';
import { ApiError, ok, parseLimit, parseWithSchema, readJsonBody } from '../http/response';
import {
  effectiveAmount,
  serializeCustomer,
  serializeCycle,
  serializeVisit,
} from '../data/serialize';
import type {
  CustomerRow,
  CycleRow,
  ServiceRow,
  VisitRow,
} from '../data/types';
import {
  addDays,
  addUtcDaysToIso,
  formatLocalDate,
  isValidLocalDate,
  localMidnightToUtc,
  localWallTimeToUtc,
  todayInTimezone,
} from '../domain/dates';
import { normalizeRetentionPhone } from '../domain/phone';

const MAX_MILLIMES = 1_000_000_000;
const MAX_FUTURE_SKEW_MS = 10 * 60_000;

const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

function parseIsoDateTime(value: string): number | null {
  if (!ISO_DATETIME_RE.test(value)) return null;
  if (!isValidLocalDate(value.slice(0, 10))) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|constraint failed/i.test(message);
}

const visitCreateSchema = z.object({
  requestId: z.string().trim().min(1).max(120),
  phone: z.string().min(1).max(50),
  fullName: z.string().max(120).optional(),
  serviceId: z.string().min(1).max(100),
  visitedAt: z.string().optional(),
  amountMillimes: z.number().int().min(0).max(MAX_MILLIMES).optional(),
});

const visitPatchSchema = z.object({
  amountMillimes: z.number().int().min(0).max(MAX_MILLIMES).optional(),
  refundedMillimes: z.number().int().min(0).max(MAX_MILLIMES).optional(),
  reason: z.string().max(500).optional(),
});

const visitDeleteSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

function maxIsoInstant(existing: string | null | undefined, candidate: string): string {
  const existingMs = existing ? Date.parse(existing) : Number.NaN;
  const candidateMs = Date.parse(candidate);
  if (Number.isFinite(existingMs) && existingMs > candidateMs) {
    return new Date(existingMs).toISOString();
  }
  return candidate;
}

async function loadVisit(env: Env, businessId: string, visitId: string): Promise<VisitRow | null> {
  return env.DB.prepare(`SELECT * FROM retention_visits WHERE id = ? AND business_id = ? LIMIT 1`)
    .bind(visitId, businessId)
    .first<VisitRow>();
}

async function loadCycle(env: Env, businessId: string, cycleId: string): Promise<CycleRow | null> {
  return env.DB.prepare(`SELECT * FROM retention_cycles WHERE id = ? AND business_id = ? LIMIT 1`)
    .bind(cycleId, businessId)
    .first<CycleRow>();
}

async function loadCustomer(env: Env, businessId: string, customerId: string): Promise<CustomerRow | null> {
  return env.DB.prepare(`SELECT * FROM retention_customers WHERE id = ? AND business_id = ? LIMIT 1`)
    .bind(customerId, businessId)
    .first<CustomerRow>();
}

async function buildReplayResponse(
  env: Env,
  context: TenantContext,
  existingVisit: VisitRow,
): Promise<Response> {
  const customer = await loadCustomer(env, context.businessId, existingVisit.customer_id);
  let cycle = await env.DB.prepare(
    `SELECT * FROM retention_cycles WHERE business_id = ? AND source_visit_id = ? LIMIT 1`,
  )
    .bind(context.businessId, existingVisit.id)
    .first<CycleRow>();
  if (!cycle) {
    cycle = await env.DB.prepare(
      `SELECT * FROM retention_cycles
       WHERE business_id = ? AND customer_id = ? AND service_id = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
      .bind(context.businessId, existingVisit.customer_id, existingVisit.service_id)
      .first<CycleRow>();
  }

  return ok({
    replay: true,
    visit: serializeVisit(existingVisit),
    customer: customer ? serializeCustomer(customer) : null,
    cycle: cycle ? serializeCycle(cycle) : null,
    closedCycles: [],
    attribution: null,
  });
}

export async function handleVisitCreate(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  const input = parseWithSchema(visitCreateSchema, await readJsonBody(request));

  // Idempotent replay wins before any state-dependent validation (an archived
  // service or renamed customer must not make a retried request fail).
  const replayVisit = await env.DB.prepare(
    `SELECT * FROM retention_visits WHERE business_id = ? AND request_id = ? LIMIT 1`,
  )
    .bind(context.businessId, input.requestId)
    .first<VisitRow>();
  if (replayVisit) {
    return buildReplayResponse(env, context, replayVisit);
  }

  requireRetentionEnabled(context);

  const phone = normalizeRetentionPhone(input.phone);
  if (!phone) {
    throw new ApiError(
      400,
      'Invalid phone number. Use a Tunisian mobile number or an international number starting with +.',
      { field: 'phone' },
    );
  }

  const nowMs = Date.now();
  let visitedMs = nowMs;
  if (input.visitedAt !== undefined) {
    const zone = context.settings.timezone;
    let parsed: number | null;
    if (isValidLocalDate(input.visitedAt)) {
      // Quick Log sends a date-only value from its date input. "Today" means
      // now; a backdated visit is anchored at local noon so it keeps its
      // calendar date in the tenant timezone on both sides of DST and at the
      // edges of the UTC day.
      const today = todayInTimezone(zone, new Date(nowMs));
      if (input.visitedAt === today) {
        parsed = nowMs;
      } else if (input.visitedAt > today) {
        throw new ApiError(400, 'visitedAt cannot be in the future.', { field: 'visitedAt' });
      } else {
        parsed = localWallTimeToUtc(input.visitedAt, 12, 0, zone).getTime();
      }
    } else {
      parsed = parseIsoDateTime(input.visitedAt);
    }
    if (parsed === null || !Number.isFinite(parsed)) {
      throw new ApiError(
        400,
        'visitedAt must be a YYYY-MM-DD date or an ISO datetime with a timezone.',
        { field: 'visitedAt' },
      );
    }
    if (parsed > nowMs + MAX_FUTURE_SKEW_MS) {
      throw new ApiError(400, 'visitedAt cannot be in the future.', { field: 'visitedAt' });
    }
    visitedMs = parsed;
  }

  const service = await env.DB.prepare(
    `SELECT * FROM retention_services
     WHERE id = ? AND business_id = ? AND active = 1 AND archived_at IS NULL
     LIMIT 1`,
  )
    .bind(input.serviceId, context.businessId)
    .first<ServiceRow>();
  if (!service) {
    throw new ApiError(404, 'Service not found.');
  }

  const settings = context.settings;
  const nowIso = new Date(nowMs).toISOString();
  const localDate = formatLocalDate(visitedMs, settings.timezone);
  const visitedAtIso = new Date(visitedMs).toISOString();
  const dueDate = addDays(localDate, Number(service.cycle_days));
  const remindFromDate = addDays(dueDate, -Number(service.reminder_lead_days));
  const sendByDate = addDays(dueDate, Number(settings.overdue_grace_days));
  const amountMillimes = input.amountMillimes ?? Number(service.default_price_millimes);

  // Resolve or create the customer. Existing names are never overwritten.
  let customer = await env.DB.prepare(
    `SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ? LIMIT 1`,
  )
    .bind(context.businessId, phone)
    .first<CustomerRow>();

  if (!customer) {
    const fullName = (input.fullName ?? '').trim();
    if (!fullName || fullName.length > 120) {
      throw new ApiError(400, 'fullName is required for a new customer (1-120 characters).', {
        field: 'fullName',
      });
    }
    const customerId = crypto.randomUUID();
    const quietNextContact = addUtcDaysToIso(visitedMs, Number(settings.post_visit_quiet_days));
    await env.DB.prepare(
      `INSERT OR IGNORE INTO retention_customers (
         id, business_id, full_name, phone_e164, email, preferred_locale,
         marketing_customer_id, next_contact_after, do_not_contact_at,
         do_not_contact_reason, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, NULL, NULL, 'active', ?, ?)`,
    )
      .bind(
        customerId,
        context.businessId,
        fullName,
        phone,
        settings.default_locale,
        quietNextContact,
        nowIso,
        nowIso,
      )
      .run();

    customer = await env.DB.prepare(
      `SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ? LIMIT 1`,
    )
      .bind(context.businessId, phone)
      .first<CustomerRow>();
  }

  if (!customer) {
    throw new ApiError(500, 'Unable to resolve the customer.');
  }

  const customerId = customer.id;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      const racedReplay = await env.DB.prepare(
        `SELECT * FROM retention_visits WHERE business_id = ? AND request_id = ? LIMIT 1`,
      )
        .bind(context.businessId, input.requestId)
        .first<VisitRow>();
      if (racedReplay) return buildReplayResponse(env, context, racedReplay);
    }

    const visitId = crypto.randomUUID();
    const cycleId = crypto.randomUUID();
    const effective = effectiveAmount(amountMillimes, 0);
    // A reminder can only be credited by a visit that happened on or after the
    // local calendar day the reminder was sent. Backdated Quick Log entries
    // predating the send must never inflate recovered revenue.
    const sentCutoffIso = localMidnightToUtc(addDays(localDate, 1), settings.timezone).toISOString();

    const sameCycle = await env.DB.prepare(
      `SELECT * FROM retention_cycles
       WHERE business_id = ? AND customer_id = ? AND service_id = ? AND status IN ('pending', 'sent')
       LIMIT 1`,
    )
      .bind(context.businessId, customerId, service.id)
      .first<CycleRow>();

    type CycleUpdatePlan = {
      kind: 'same_pending_skip' | 'same_convert' | 'same_sent_skip' | 'cross_convert';
      cycleId: string;
    };

    const updatePlans: CycleUpdatePlan[] = [];
    let sameConverted = false;

    if (sameCycle) {
      if (sameCycle.status === 'pending') {
        updatePlans.push({ kind: 'same_pending_skip', cycleId: sameCycle.id });
      } else if (sameCycle.status === 'sent') {
        const sentMs = sameCycle.first_sent_at ? Date.parse(sameCycle.first_sent_at) : Number.NaN;
        const sentLocalDate = Number.isFinite(sentMs)
          ? formatLocalDate(sentMs, settings.timezone)
          : null;
        const withinWindow =
          sentLocalDate !== null &&
          sentLocalDate <= localDate &&
          sameCycle.attribution_expires_on !== null &&
          sameCycle.attribution_expires_on >= localDate &&
          sameCycle.converted_visit_id === null &&
          sameCycle.conversion_reversed_at === null;
        if (withinWindow) {
          updatePlans.push({ kind: 'same_convert', cycleId: sameCycle.id });
          sameConverted = true;
        } else {
          updatePlans.push({ kind: 'same_sent_skip', cycleId: sameCycle.id });
        }
      }
    }

    if (!sameConverted) {
      const crossCandidate = await env.DB.prepare(
        `SELECT * FROM retention_cycles
         WHERE business_id = ? AND customer_id = ? AND service_id <> ?
           AND status = 'sent'
           AND converted_visit_id IS NULL
           AND conversion_reversed_at IS NULL
           AND attribution_expires_on IS NOT NULL
           AND attribution_expires_on >= ?
           AND first_sent_at IS NOT NULL
           AND first_sent_at < ?
         ORDER BY first_sent_at DESC, created_at DESC
         LIMIT 1`,
      )
        .bind(context.businessId, customerId, service.id, localDate, sentCutoffIso)
        .first<CycleRow>();
      if (crossCandidate) {
        updatePlans.push({ kind: 'cross_convert', cycleId: crossCandidate.id });
      }
    }

    const statements: D1PreparedStatement[] = [];
    const resultIndexByPlan: number[] = [];

    statements.push(
      env.DB.prepare(
        `INSERT INTO retention_visits (
           id, business_id, customer_id, service_id, visited_at, local_date, timezone,
           service_name_snapshot, cycle_days_snapshot, lead_days_snapshot,
           amount_millimes, refunded_millimes, currency, source, created_by_user_id,
           request_id, status, voided_at, voided_by_user_id, void_reason,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'manual', ?, ?, 'active', NULL, NULL, NULL, ?, ?)`,
      ).bind(
        visitId,
        context.businessId,
        customerId,
        service.id,
        visitedAtIso,
        localDate,
        settings.timezone,
        service.name,
        Number(service.cycle_days),
        Number(service.reminder_lead_days),
        amountMillimes,
        settings.currency,
        context.user.id,
        input.requestId,
        nowIso,
        nowIso,
      ),
    );

    for (const plan of updatePlans) {
      resultIndexByPlan.push(statements.length);
      if (plan.kind === 'same_pending_skip') {
        statements.push(
          env.DB.prepare(
            `UPDATE retention_cycles
             SET status = 'skipped', status_reason = 'returned_before_reminder', updated_at = ?
             WHERE id = ? AND business_id = ? AND status = 'pending'`,
          ).bind(nowIso, plan.cycleId, context.businessId),
        );
      } else if (plan.kind === 'same_convert') {
        statements.push(
          env.DB.prepare(
            `UPDATE retention_cycles
             SET status = 'converted', status_reason = NULL, converted_visit_id = ?,
                 conversion_type = 'same_service', converted_at = ?,
                 recovered_amount_millimes = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND status = 'sent'
               AND converted_visit_id IS NULL AND conversion_reversed_at IS NULL
               AND attribution_expires_on IS NOT NULL AND attribution_expires_on >= ?
               AND first_sent_at IS NOT NULL AND first_sent_at < ?`,
          ).bind(
            visitId,
            nowIso,
            effective,
            nowIso,
            plan.cycleId,
            context.businessId,
            localDate,
            sentCutoffIso,
          ),
        );
      } else if (plan.kind === 'same_sent_skip') {
        statements.push(
          env.DB.prepare(
            `UPDATE retention_cycles
             SET status = 'skipped', status_reason = 'return_after_window', updated_at = ?
             WHERE id = ? AND business_id = ? AND status = 'sent' AND converted_visit_id IS NULL`,
          ).bind(nowIso, plan.cycleId, context.businessId),
        );
      } else {
        statements.push(
          env.DB.prepare(
            `UPDATE retention_cycles
             SET status = 'converted', status_reason = NULL, converted_visit_id = ?,
                 conversion_type = 'cross_service', converted_at = ?,
                 recovered_amount_millimes = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND status = 'sent'
               AND converted_visit_id IS NULL AND conversion_reversed_at IS NULL
               AND attribution_expires_on IS NOT NULL AND attribution_expires_on >= ?
               AND first_sent_at IS NOT NULL AND first_sent_at < ?`,
          ).bind(
            visitId,
            nowIso,
            effective,
            nowIso,
            plan.cycleId,
            context.businessId,
            localDate,
            sentCutoffIso,
          ),
        );
      }
    }

    statements.push(
      env.DB.prepare(
        `INSERT INTO retention_cycles (
           id, business_id, customer_id, service_id, source_visit_id, status, status_reason,
           due_date, remind_from_date, send_by_date, attribution_expires_on,
           first_sent_at, contacted_channel, converted_visit_id, conversion_type,
           converted_at, recovered_amount_millimes, conversion_reversed_at,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'pending', NULL, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, 0, NULL, ?, ?)`,
      ).bind(
        cycleId,
        context.businessId,
        customerId,
        service.id,
        visitId,
        dueDate,
        remindFromDate,
        sendByDate,
        nowIso,
        nowIso,
      ),
    );

    // Quiet days run from the visit itself, not from when it was typed in, so
    // backdated Quick Log entries do not create a fresh cooldown today.
    const quietNextContact = addUtcDaysToIso(visitedMs, Number(settings.post_visit_quiet_days));
    const nextContactAfter = maxIsoInstant(customer.next_contact_after, quietNextContact);
    statements.push(
      env.DB.prepare(
        `UPDATE retention_customers
         SET next_contact_after = ?, updated_at = ?
         WHERE id = ? AND business_id = ?`,
      ).bind(nextContactAfter, nowIso, customerId, context.businessId),
    );

    try {
      const results = await env.DB.batch(statements);

      const [visitRow, cycleRow, customerRow] = await Promise.all([
        loadVisit(env, context.businessId, visitId),
        loadCycle(env, context.businessId, cycleId),
        loadCustomer(env, context.businessId, customerId),
      ]);
      if (!visitRow || !cycleRow || !customerRow) {
        throw new ApiError(500, 'Unable to load the saved visit.');
      }

      const closedCycles: Array<{
        id: string;
        status: string;
        statusReason: string | null;
        conversionType: string | null;
        recoveredAmountMillimes: number;
      }> = [];
      let attribution:
        | {
            cycleId: string;
            conversionType: 'same_service' | 'cross_service';
            recoveredAmountMillimes: number;
          }
        | null = null;

      for (let i = 0; i < updatePlans.length; i += 1) {
        const plan = updatePlans[i];
        const resultIndex = resultIndexByPlan[i];
        const changed = Number(results[resultIndex]?.meta?.changes ?? 0);
        if (changed <= 0) continue;
        const updatedCycle = await loadCycle(env, context.businessId, plan.cycleId);
        if (!updatedCycle) continue;
        closedCycles.push({
          id: updatedCycle.id,
          status: updatedCycle.status,
          statusReason: updatedCycle.status_reason,
          conversionType: updatedCycle.conversion_type,
          recoveredAmountMillimes: Number(updatedCycle.recovered_amount_millimes ?? 0),
        });
        if (plan.kind === 'same_convert' || plan.kind === 'cross_convert') {
          attribution = {
            cycleId: updatedCycle.id,
            conversionType: plan.kind === 'same_convert' ? 'same_service' : 'cross_service',
            recoveredAmountMillimes: Number(updatedCycle.recovered_amount_millimes ?? 0),
          };
        }
      }

      return ok(
        {
          replay: false,
          visit: serializeVisit(visitRow),
          customer: serializeCustomer(customerRow),
          cycle: serializeCycle(cycleRow),
          closedCycles,
          attribution,
        },
        201,
      );
    } catch (error) {
      if (isUniqueConstraintError(error) && attempt === 0) {
        continue;
      }
      if (isUniqueConstraintError(error)) {
        throw new ApiError(409, 'Could not record the visit because of a concurrent update. Please retry.');
      }
      throw error;
    }
  }

  throw new ApiError(409, 'Could not record the visit because of a concurrent update. Please retry.');
}

export async function handleVisitsList(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  const url = new URL(request.url);
  const customerId = url.searchParams.get('customerId')?.trim() || undefined;
  const from = url.searchParams.get('from')?.trim() || undefined;
  const to = url.searchParams.get('to')?.trim() || undefined;
  const limit = parseLimit(url.searchParams.get('limit'), 50, 200);

  if (from !== undefined && !isValidLocalDate(from)) {
    throw new ApiError(400, 'from must be a YYYY-MM-DD date.', { field: 'from' });
  }
  if (to !== undefined && !isValidLocalDate(to)) {
    throw new ApiError(400, 'to must be a YYYY-MM-DD date.', { field: 'to' });
  }
  if (from && to && from > to) {
    throw new ApiError(400, 'from must be on or before to.', { field: 'from' });
  }

  const clauses = [`business_id = ?`];
  const params: unknown[] = [context.businessId];
  if (customerId) {
    clauses.push('customer_id = ?');
    params.push(customerId);
  }
  if (from) {
    clauses.push('local_date >= ?');
    params.push(from);
  }
  if (to) {
    clauses.push('local_date <= ?');
    params.push(to);
  }

  const result = await env.DB.prepare(
    `SELECT * FROM retention_visits
     WHERE ${clauses.join(' AND ')}
     ORDER BY visited_at DESC, created_at DESC
     LIMIT ?`,
  )
    .bind(...params, limit)
    .all<VisitRow>();

  return ok({ visits: (result.results ?? []).map(serializeVisit) });
}

export async function handleVisitPatch(
  request: Request,
  env: Env,
  context: TenantContext,
  visitId: string,
): Promise<Response> {
  requireOwner(context);
  const input = parseWithSchema(visitPatchSchema, await readJsonBody(request));

  if (input.amountMillimes === undefined && input.refundedMillimes === undefined) {
    throw new ApiError(400, 'Provide amountMillimes or refundedMillimes.');
  }

  const existing = await loadVisit(env, context.businessId, visitId);
  if (!existing) throw new ApiError(404, 'Visit not found.');
  if (existing.status !== 'active') {
    throw new ApiError(409, 'Only active visits can be updated.');
  }

  const nextAmount = input.amountMillimes ?? Number(existing.amount_millimes);
  const nextRefunded = input.refundedMillimes ?? Number(existing.refunded_millimes);
  if (nextRefunded > nextAmount) {
    throw new ApiError(400, 'Refunded amount cannot exceed the visit amount.', {
      field: 'refundedMillimes',
    });
  }
  const nextEffective = nextAmount - nextRefunded;
  const now = new Date().toISOString();

  const convertedCycle = await env.DB.prepare(
    `SELECT * FROM retention_cycles
     WHERE business_id = ? AND converted_visit_id = ?
     LIMIT 1`,
  )
    .bind(context.businessId, visitId)
    .first<CycleRow>();

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE retention_visits
       SET amount_millimes = ?, refunded_millimes = ?, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'active'`,
    ).bind(nextAmount, nextRefunded, now, visitId, context.businessId),
  ];

  let recoveredAdjustment: {
    cycleId: string;
    previousRecoveredAmountMillimes: number;
    recoveredAmountMillimes: number;
  } | null = null;
  if (convertedCycle) {
    const previousRecovered = Number(convertedCycle.recovered_amount_millimes ?? 0);
    const reversed = convertedCycle.conversion_reversed_at !== null;
    const recoveredAmount = reversed ? 0 : nextEffective;
    recoveredAdjustment = {
      cycleId: convertedCycle.id,
      previousRecoveredAmountMillimes: previousRecovered,
      recoveredAmountMillimes: recoveredAmount,
    };
    if (reversed) {
      if (previousRecovered !== 0) {
        statements.push(
          env.DB.prepare(
            `UPDATE retention_cycles
             SET recovered_amount_millimes = 0, updated_at = ?
             WHERE id = ? AND business_id = ? AND converted_visit_id = ?
               AND conversion_reversed_at IS NOT NULL`,
          ).bind(now, convertedCycle.id, context.businessId, visitId),
        );
      }
    } else {
      statements.push(
        env.DB.prepare(
          `UPDATE retention_cycles
           SET recovered_amount_millimes = ?, updated_at = ?
           WHERE id = ? AND business_id = ? AND converted_visit_id = ?
             AND conversion_reversed_at IS NULL`,
        ).bind(recoveredAmount, now, convertedCycle.id, context.businessId, visitId),
      );
    }
  }

  const results = await env.DB.batch(statements);
  if (Number(results[0]?.meta?.changes ?? 0) <= 0) {
    throw new ApiError(409, 'Only active visits can be updated.');
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.visit.updated',
    entityType: 'retention_visit',
    entityId: visitId,
    metadata: {
      previousAmountMillimes: Number(existing.amount_millimes),
      previousRefundedMillimes: Number(existing.refunded_millimes),
      amountMillimes: nextAmount,
      refundedMillimes: nextRefunded,
      reason: input.reason ?? null,
      recoveredAdjustment,
    },
  });

  const updated = await loadVisit(env, context.businessId, visitId);
  return ok({
    visit: serializeVisit(updated as VisitRow),
    recoveredAdjustment,
  });
}

export async function handleVisitDelete(
  request: Request,
  env: Env,
  context: TenantContext,
  visitId: string,
): Promise<Response> {
  requireOwner(context);
  const input = parseWithSchema(visitDeleteSchema, await readJsonBody(request));

  const existing = await loadVisit(env, context.businessId, visitId);
  if (!existing) throw new ApiError(404, 'Visit not found.');
  if (existing.status !== 'active') {
    throw new ApiError(409, 'Visit is already voided.');
  }

  const now = new Date().toISOString();
  const convertedCycle = await env.DB.prepare(
    `SELECT * FROM retention_cycles WHERE business_id = ? AND converted_visit_id = ? LIMIT 1`,
  )
    .bind(context.businessId, visitId)
    .first<CycleRow>();

  // next_contact_after is derived from two sources: the latest active visit
  // (post-visit quiet days) and the latest confirmed manual reminder (contact
  // cooldown). Recompute it after voiding so a voided visit stops gating the
  // client while any unrelated cooldown remains intact.
  const [latestActiveVisit, latestConfirmedCycle] = await Promise.all([
    env.DB.prepare(
      `SELECT MAX(visited_at) AS latest FROM retention_visits
       WHERE business_id = ? AND customer_id = ? AND status = 'active' AND id != ?`,
    )
      .bind(context.businessId, existing.customer_id, visitId)
      .first<{ latest: string | null }>(),
    env.DB.prepare(
      `SELECT MAX(first_sent_at) AS latest FROM retention_cycles
       WHERE business_id = ? AND customer_id = ?
         AND contacted_channel = 'manual_whatsapp' AND first_sent_at IS NOT NULL`,
    )
      .bind(context.businessId, existing.customer_id)
      .first<{ latest: string | null }>(),
  ]);
  const quietDays = Number(context.settings.post_visit_quiet_days);
  const cooldownDays = Number(context.settings.cooldown_days);
  const latestVisitMs = latestActiveVisit?.latest ? Date.parse(latestActiveVisit.latest) : Number.NaN;
  const latestSentMs = latestConfirmedCycle?.latest
    ? Date.parse(latestConfirmedCycle.latest)
    : Number.NaN;
  const visitCandidate = Number.isFinite(latestVisitMs)
    ? addUtcDaysToIso(latestVisitMs, quietDays)
    : null;
  const contactCandidate = Number.isFinite(latestSentMs)
    ? addUtcDaysToIso(latestSentMs, cooldownDays)
    : null;
  let nextContactAfter: string | null = visitCandidate;
  if (contactCandidate) {
    nextContactAfter = nextContactAfter
      ? maxIsoInstant(nextContactAfter, contactCandidate)
      : contactCandidate;
  }

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE retention_visits
       SET status = 'voided', voided_at = ?, voided_by_user_id = ?, void_reason = ?, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'active'`,
    ).bind(now, context.user.id, input.reason, now, visitId, context.businessId),
  ];

  if (convertedCycle) {
    statements.push(
      env.DB.prepare(
        `UPDATE retention_cycles
         SET recovered_amount_millimes = 0,
             conversion_reversed_at = COALESCE(conversion_reversed_at, ?),
             updated_at = ?
         WHERE business_id = ? AND converted_visit_id = ?`,
      ).bind(now, now, context.businessId, visitId),
    );
  }

  const sourceCycleIndex = statements.length;
  statements.push(
    env.DB.prepare(
      `UPDATE retention_cycles
       SET status = 'cancelled', status_reason = 'visit_voided', updated_at = ?
       WHERE business_id = ? AND source_visit_id = ? AND status IN ('pending', 'sent')`,
    ).bind(now, context.businessId, visitId),
  );

  statements.push(
    env.DB.prepare(
      `UPDATE retention_customers
       SET next_contact_after = ?, updated_at = ?
       WHERE id = ? AND business_id = ?`,
    ).bind(nextContactAfter, now, existing.customer_id, context.businessId),
  );

  const results = await env.DB.batch(statements);
  if (Number(results[0]?.meta?.changes ?? 0) <= 0) {
    throw new ApiError(409, 'Visit is already voided.');
  }

  const sourceCycleCancelled = Number(results[sourceCycleIndex]?.meta?.changes ?? 0) > 0;

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.visit.voided',
    entityType: 'retention_visit',
    entityId: visitId,
    metadata: {
      reason: input.reason,
      convertedCycleId: convertedCycle?.id ?? null,
      sourceCycleCancelled,
    },
  });

  const updated = await loadVisit(env, context.businessId, visitId);
  return ok({ visit: serializeVisit(updated as VisitRow) });
}
