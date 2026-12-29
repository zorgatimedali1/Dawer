import type { Env } from '../../../types';
import type { TenantContext } from '../http/context';
import { ApiError, ok } from '../http/response';
import {
  addDays,
  diffDays,
  isValidLocalDate,
  localMidnightToUtc,
  todayInTimezone,
} from '../domain/dates';

const DEFAULT_PERIOD_DAYS = 30;
const MAX_PERIOD_DAYS = 366;

type RevenueRow = {
  revenue_millimes: number | null;
  clients: number | null;
};

type CohortRow = {
  contacted: number | null;
  converted: number | null;
  failed: number | null;
};

export async function handleKpis(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  const url = new URL(request.url);
  const rawFrom = url.searchParams.get('from')?.trim() || null;
  const rawTo = url.searchParams.get('to')?.trim() || null;

  if (rawFrom !== null && !isValidLocalDate(rawFrom)) {
    throw new ApiError(400, 'from must be a YYYY-MM-DD date.', { field: 'from' });
  }
  if (rawTo !== null && !isValidLocalDate(rawTo)) {
    throw new ApiError(400, 'to must be a YYYY-MM-DD date.', { field: 'to' });
  }

  const timezone = context.settings.timezone;
  const today = todayInTimezone(timezone);
  const to = rawTo ?? today;
  const from = rawFrom ?? addDays(to, -(DEFAULT_PERIOD_DAYS - 1));

  if (from > to) {
    throw new ApiError(400, 'from must be on or before to.', { field: 'from' });
  }
  if (diffDays(from, to) + 1 > MAX_PERIOD_DAYS) {
    throw new ApiError(400, `The date range cannot exceed ${MAX_PERIOD_DAYS} days.`, {
      fields: ['from', 'to'],
    });
  }

  const fromIso = localMidnightToUtc(from, timezone).toISOString();
  const toExclusiveIso = localMidnightToUtc(addDays(to, 1), timezone).toISOString();
  const weekEnd = addDays(today, 6);
  const businessId = context.businessId;

  const [
    revenueRow,
    cohortRow,
    deliveredRow,
    dueThisWeekRow,
    overdueRow,
    manualAwaitingRow,
  ] = await Promise.all([
    env.DB.prepare(
      `SELECT COALESCE(SUM(recovered_amount_millimes), 0) AS revenue_millimes,
              COUNT(DISTINCT customer_id) AS clients
       FROM retention_cycles
       WHERE business_id = ?
         AND status = 'converted'
         AND conversion_reversed_at IS NULL
         AND converted_at IS NOT NULL
         AND converted_at >= ?
         AND converted_at < ?`,
    )
      .bind(businessId, fromIso, toExclusiveIso)
      .first<RevenueRow>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS contacted,
              COALESCE(SUM(CASE
                WHEN status = 'converted'
                 AND conversion_reversed_at IS NULL
                 AND converted_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS converted,
              COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed
       FROM retention_cycles
       WHERE business_id = ?
         AND first_sent_at IS NOT NULL
         AND first_sent_at >= ?
         AND first_sent_at < ?`,
    )
      .bind(businessId, fromIso, toExclusiveIso)
      .first<CohortRow>(),
    env.DB.prepare(
      `SELECT COUNT(DISTINCT cycle_id) AS total
       FROM retention_logs
       WHERE business_id = ?
         AND kind = 'reminder'
         AND status = 'delivered'
         AND delivered_at IS NOT NULL
         AND delivered_at >= ?
         AND delivered_at < ?`,
    )
      .bind(businessId, fromIso, toExclusiveIso)
      .first<{ total: number | null }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM retention_cycles
       WHERE business_id = ?
         AND status = 'pending'
         AND due_date >= ?
         AND due_date <= ?`,
    )
      .bind(businessId, today, weekEnd)
      .first<{ total: number | null }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM retention_cycles
       WHERE business_id = ?
         AND status = 'pending'
         AND due_date < ?
         AND send_by_date >= ?`,
    )
      .bind(businessId, today, today)
      .first<{ total: number | null }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM retention_cycles c
       WHERE c.business_id = ?
         AND c.status = 'pending'
         AND EXISTS (
           SELECT 1 FROM retention_logs l
           WHERE l.business_id = c.business_id
             AND l.cycle_id = c.id
             AND l.channel = 'manual_whatsapp'
             AND l.kind = 'reminder'
             AND l.status = 'manual_opened'
         )`,
    )
      .bind(businessId)
      .first<{ total: number | null }>(),
  ]);

  const contacted = Number(cohortRow?.contacted ?? 0);
  const numerator = Number(cohortRow?.converted ?? 0);
  const denominator = contacted;

  return ok({
    period: {
      from,
      to,
      timezone,
    },
    kpis: {
      recoveredRevenueMillimes: Number(revenueRow?.revenue_millimes ?? 0),
      clientsWonBack: Number(revenueRow?.clients ?? 0),
      recoveryRate: {
        numerator,
        denominator,
        value: denominator > 0 ? numerator / denominator : 0,
      },
      dueThisWeek: Number(dueThisWeekRow?.total ?? 0),
      overdue: Number(overdueRow?.total ?? 0),
      contacted,
      delivered: Number(deliveredRow?.total ?? 0),
      failed: Number(cohortRow?.failed ?? 0),
      manualAwaitingConfirmation: Number(manualAwaitingRow?.total ?? 0),
    },
  });
}
