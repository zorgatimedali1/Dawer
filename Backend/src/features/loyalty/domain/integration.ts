import type { Env } from '../../../types';
import {
  addDays,
  addUtcDaysToIso,
  formatLocalDate,
} from '../../retention/domain/dates';
import type { ProgramRow, CardRow } from '../data/types';

type LoyaltyServiceRow = {
  id: string;
  name: string;
  cycle_days: number;
  reminder_lead_days: number;
  default_price_millimes: number;
};

function maxIsoInstant(existing: string | null | undefined, candidate: string): string {
  const existingMs = existing ? Date.parse(existing) : Number.NaN;
  const candidateMs = Date.parse(candidate);
  if (Number.isFinite(existingMs) && existingMs > candidateMs) {
    return new Date(existingMs).toISOString();
  }
  return candidate;
}

/**
 * Optional retention integration: when the merchant linked a retention
 * service to the loyalty program, each earned visit-stamp also records a
 * retention visit and opens the normal win-back cycle. Failures are logged
 * and never block the loyalty stamp itself.
 */
export async function recordLoyaltyRetentionVisit(
  env: Env,
  input: {
    card: CardRow;
    program: ProgramRow;
    eventId: string;
    nowIso: string;
    timezone: string;
    currency: string;
    postVisitQuietDays: number;
    overdueGraceDays: number;
  },
): Promise<void> {
  if (!input.program.retention_service_id) return;
  try {
    const service = await env.DB.prepare(
      `SELECT id, name, cycle_days, reminder_lead_days, default_price_millimes
       FROM retention_services
       WHERE id = ? AND business_id = ? AND active = 1 AND archived_at IS NULL
       LIMIT 1`,
    )
      .bind(input.program.retention_service_id, input.card.business_id)
      .first<LoyaltyServiceRow>();
    if (!service) return;

    const requestId = `loyalty:${input.eventId}`;
    const existing = await env.DB.prepare(
      `SELECT id FROM retention_visits WHERE business_id = ? AND request_id = ? LIMIT 1`,
    )
      .bind(input.card.business_id, requestId)
      .first<{ id: string }>();
    if (existing) return;

    const nowMs = Date.parse(input.nowIso);
    const localDate = formatLocalDate(nowMs, input.timezone);
    const dueDate = addDays(localDate, Number(service.cycle_days));
    const remindFromDate = addDays(dueDate, -Number(service.reminder_lead_days));
    const sendByDate = addDays(dueDate, input.overdueGraceDays);
    const visitId = crypto.randomUUID();
    const cycleId = crypto.randomUUID();

    const openCycle = await env.DB.prepare(
      `SELECT id FROM retention_cycles
       WHERE business_id = ? AND customer_id = ? AND service_id = ? AND status IN ('pending', 'sent')
       LIMIT 1`,
    )
      .bind(input.card.business_id, input.card.customer_id, service.id)
      .first<{ id: string }>();

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT OR IGNORE INTO retention_visits (
           id, business_id, customer_id, service_id, visited_at, local_date, timezone,
           service_name_snapshot, cycle_days_snapshot, lead_days_snapshot,
           amount_millimes, refunded_millimes, currency, source, created_by_user_id,
           request_id, status, voided_at, voided_by_user_id, void_reason,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'api', NULL, ?, 'active', NULL, NULL, NULL, ?, ?)`,
      ).bind(
        visitId,
        input.card.business_id,
        input.card.customer_id,
        service.id,
        input.nowIso,
        localDate,
        input.timezone,
        service.name,
        Number(service.cycle_days),
        Number(service.reminder_lead_days),
        Number(service.default_price_millimes),
        input.currency,
        requestId,
        input.nowIso,
        input.nowIso,
      ),
    ];

    if (!openCycle) {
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
          input.card.business_id,
          input.card.customer_id,
          service.id,
          visitId,
          dueDate,
          remindFromDate,
          sendByDate,
          input.nowIso,
          input.nowIso,
        ),
      );
    }

    const customer = await env.DB.prepare(
      `SELECT next_contact_after FROM retention_customers WHERE id = ? AND business_id = ? LIMIT 1`,
    )
      .bind(input.card.customer_id, input.card.business_id)
      .first<{ next_contact_after: string | null }>();
    const quietCandidate = addUtcDaysToIso(nowMs, input.postVisitQuietDays);
    const nextContactAfter = maxIsoInstant(customer?.next_contact_after, quietCandidate);
    statements.push(
      env.DB.prepare(
        `UPDATE retention_customers SET next_contact_after = ?, updated_at = ?
         WHERE id = ? AND business_id = ?`,
      ).bind(nextContactAfter, input.nowIso, input.card.customer_id, input.card.business_id),
    );

    await env.DB.batch(statements);
  } catch (error) {
    console.error('loyalty.retention_visit.failed', error);
  }
}
