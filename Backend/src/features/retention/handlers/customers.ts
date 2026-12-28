import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { TenantContext } from '../http/context';
import { ApiError, ok, parseLimit, parseWithSchema, readJsonBody } from '../http/response';
import { serializeCustomer, serializeCycle, serializeVisit } from '../data/serialize';
import type { CustomerRow, CycleRow, VisitRow } from '../data/types';
import { normalizeRetentionPhone } from '../domain/phone';

type CustomerListRow = CustomerRow & {
  visit_count: number | null;
  last_visit_at: string | null;
};

const customerListEntrySchema = z.object({
  fullName: z.string().trim().min(1).max(120).optional(),
  email: z
    .union([z.string().trim().email().max(254), z.null()])
    .optional(),
  preferredLocale: z.enum(['fr', 'ar-TN', 'en']).optional(),
});

const optOutSchema = z.object({
  scope: z.enum(['all', 'whatsapp', 'sms', 'email']),
  source: z.string().trim().min(1).max(100).optional(),
  note: z.string().max(500).optional(),
});

const CHANNEL_BY_SCOPE: Record<'all' | 'whatsapp' | 'sms' | 'email', string[]> = {
  all: ['whatsapp', 'sms', 'email'],
  whatsapp: ['whatsapp'],
  sms: ['sms'],
  email: ['email'],
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

async function loadCustomer(env: Env, businessId: string, customerId: string): Promise<CustomerRow | null> {
  return env.DB.prepare(`SELECT * FROM retention_customers WHERE id = ? AND business_id = ? LIMIT 1`)
    .bind(customerId, businessId)
    .first<CustomerRow>();
}

export async function handleCustomersList(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  const url = new URL(request.url);
  const query = (url.searchParams.get('query') ?? '').trim();
  const limit = parseLimit(url.searchParams.get('limit'), 100, 200);

  const clauses = [`c.business_id = ?`];
  const params: unknown[] = [context.businessId];
  if (query) {
    const like = `%${escapeLike(query.toLowerCase())}%`;
    clauses.push(`(
      LOWER(c.full_name) LIKE ? ESCAPE '\\'
      OR LOWER(c.phone_e164) LIKE ? ESCAPE '\\'
      OR LOWER(COALESCE(c.email, '')) LIKE ? ESCAPE '\\'
    )`);
    params.push(like, like, like);
  }

  const result = await env.DB.prepare(
    `SELECT c.*,
            (SELECT COUNT(*) FROM retention_visits v
             WHERE v.business_id = c.business_id AND v.customer_id = c.id
               AND v.status = 'active') AS visit_count,
            (SELECT MAX(v.visited_at) FROM retention_visits v
             WHERE v.business_id = c.business_id AND v.customer_id = c.id
               AND v.status = 'active') AS last_visit_at
     FROM retention_customers c
     WHERE ${clauses.join(' AND ')}
     ORDER BY c.updated_at DESC, c.created_at DESC
     LIMIT ?`,
  )
    .bind(...params, limit)
    .all<CustomerListRow>();

  return ok({
    customers: (result.results ?? []).map((row) => ({
      ...serializeCustomer(row),
      visitCount: Number(row.visit_count ?? 0),
      lastVisitAt: row.last_visit_at ?? null,
    })),
  });
}

export async function handleCustomerLookup(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  const url = new URL(request.url);
  const rawPhone = url.searchParams.get('phone') ?? '';
  const phone = normalizeRetentionPhone(rawPhone);
  if (!phone) {
    return ok({ match: null });
  }

  const row = await env.DB.prepare(
    `SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ? LIMIT 1`,
  )
    .bind(context.businessId, phone)
    .first<CustomerRow>();

  return ok({ match: row ? serializeCustomer(row) : null });
}

export async function handleCustomerDetail(
  env: Env,
  context: TenantContext,
  customerId: string,
): Promise<Response> {
  const customer = await loadCustomer(env, context.businessId, customerId);
  if (!customer) throw new ApiError(404, 'Customer not found.');

  const [visitsResult, cyclesResult] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM retention_visits
       WHERE business_id = ? AND customer_id = ?
       ORDER BY visited_at DESC, created_at DESC
       LIMIT 50`,
    )
      .bind(context.businessId, customerId)
      .all<VisitRow>(),
    env.DB.prepare(
      `SELECT * FROM retention_cycles
       WHERE business_id = ? AND customer_id = ?
       ORDER BY created_at DESC, due_date DESC
       LIMIT 100`,
    )
      .bind(context.businessId, customerId)
      .all<CycleRow>(),
  ]);

  return ok({
    customer: serializeCustomer(customer),
    visits: (visitsResult.results ?? []).map(serializeVisit),
    cycles: (cyclesResult.results ?? []).map(serializeCycle),
  });
}

export async function handleCustomerPatch(
  request: Request,
  env: Env,
  context: TenantContext,
  customerId: string,
): Promise<Response> {
  const input = parseWithSchema(customerListEntrySchema, await readJsonBody(request));
  if (!Object.values(input).some((value) => value !== undefined)) {
    throw new ApiError(400, 'Provide at least one field to update.');
  }

  const existing = await loadCustomer(env, context.businessId, customerId);
  if (!existing) throw new ApiError(404, 'Customer not found.');

  const updates: string[] = [];
  const params: unknown[] = [];
  if (input.fullName !== undefined) {
    updates.push('full_name = ?');
    params.push(input.fullName);
  }
  if (input.email !== undefined) {
    updates.push('email = ?');
    params.push(input.email);
  }
  if (input.preferredLocale !== undefined) {
    updates.push('preferred_locale = ?');
    params.push(input.preferredLocale);
  }
  updates.push('updated_at = ?');
  const now = new Date().toISOString();
  params.push(now);

  await env.DB.prepare(
    `UPDATE retention_customers SET ${updates.join(', ')} WHERE id = ? AND business_id = ?`,
  )
    .bind(...params, customerId, context.businessId)
    .run();

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.customer.updated',
    entityType: 'retention_customer',
    entityId: customerId,
    metadata: {
      fields: Object.entries(input)
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key),
      preferredLocale: input.preferredLocale,
    },
  });

  const updated = await loadCustomer(env, context.businessId, customerId);
  return ok({ customer: serializeCustomer(updated as CustomerRow) });
}

export async function handleCustomerOptOut(
  request: Request,
  env: Env,
  context: TenantContext,
  customerId: string,
): Promise<Response> {
  const input = parseWithSchema(optOutSchema, await readJsonBody(request));
  const existing = await loadCustomer(env, context.businessId, customerId);
  if (!existing) throw new ApiError(404, 'Customer not found.');

  const now = new Date().toISOString();
  const consentSource = input.source?.trim() || 'manual_opt_out';
  const reason = input.note?.trim() || consentSource;
  const channels = CHANNEL_BY_SCOPE[input.scope];
  // Phase 1 only sends manual WhatsApp messages. Revoking SMS or email consent
  // is recorded per channel for future phases, but must not block WhatsApp or
  // cancel WhatsApp follow-up cycles. "all" and "whatsapp" include WhatsApp.
  const blocksManualWhatsApp = channels.includes('whatsapp');

  const statements: D1PreparedStatement[] = [];
  for (const channel of channels) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO retention_customer_consents (
           id, business_id, customer_id, channel, status, source, evidence_hash, occurred_at, updated_at
         ) VALUES (?, ?, ?, ?, 'revoked', ?, NULL, ?, ?)
         ON CONFLICT(business_id, customer_id, channel) DO UPDATE SET
           status = 'revoked',
           source = excluded.source,
           occurred_at = excluded.occurred_at,
           updated_at = excluded.updated_at`,
      ).bind(crypto.randomUUID(), context.businessId, customerId, channel, consentSource, now, now),
    );
  }

  let cancelledCycles = 0;
  if (blocksManualWhatsApp) {
    const dncStatement = env.DB.prepare(
      `UPDATE retention_customers
       SET do_not_contact_at = ?, do_not_contact_reason = ?, updated_at = ?
       WHERE id = ? AND business_id = ?`,
    ).bind(now, reason, now, customerId, context.businessId);
    const cancelStatement = env.DB.prepare(
      `UPDATE retention_cycles
       SET status = 'cancelled', status_reason = 'opted_out', updated_at = ?
       WHERE business_id = ? AND customer_id = ? AND status = 'pending'`,
    ).bind(now, context.businessId, customerId);
    const results = await env.DB.batch([dncStatement, cancelStatement, ...statements]);
    cancelledCycles = Number(results[1]?.meta?.changes ?? 0);
  } else if (statements.length > 0) {
    await env.DB.batch(statements);
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.customer.opted_out',
    entityType: 'retention_customer',
    entityId: customerId,
    metadata: {
      scope: input.scope,
      channels,
      source: consentSource,
      cancelledCycles,
      blocksManualWhatsApp,
    },
  });

  const updated = await loadCustomer(env, context.businessId, customerId);
  return ok({
    customer: serializeCustomer(updated as CustomerRow),
    cancelledCycles,
  });
}
