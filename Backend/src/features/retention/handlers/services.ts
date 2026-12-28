import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { TenantContext } from '../http/context';
import { requireOwner } from '../http/context';
import { ApiError, ok, parseWithSchema, readJsonBody } from '../http/response';
import { serializeService } from '../data/serialize';
import type { ServiceRow } from '../data/types';

const MAX_MILLIMES = 1_000_000_000;

const serviceNameSchema = z.string().trim().min(1).max(120);
const cycleDaysSchema = z.number().int().min(1).max(730);
const reminderLeadDaysSchema = z.number().int().min(0).max(730);
const priceSchema = z.number().int().min(0).max(MAX_MILLIMES);

const serviceCreateSchema = z
  .object({
    name: serviceNameSchema,
    cycleDays: cycleDaysSchema,
    reminderLeadDays: reminderLeadDaysSchema.optional().default(0),
    defaultPriceMillimes: priceSchema.optional().default(0),
  })
  .refine((value) => value.reminderLeadDays <= value.cycleDays, {
    message: 'Reminder lead days cannot exceed cycle days.',
    path: ['reminderLeadDays'],
  });

const servicePatchSchema = z.object({
  name: serviceNameSchema.optional(),
  cycleDays: cycleDaysSchema.optional(),
  reminderLeadDays: reminderLeadDaysSchema.optional(),
  defaultPriceMillimes: priceSchema.optional(),
});

function isUniqueConstraintError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|constraint failed/i.test(message);
}

function normalizeServiceNameCollision(error: unknown): never {
  if (isUniqueConstraintError(error)) {
    throw new ApiError(409, 'An active service with this name already exists.');
  }
  throw error;
}

export async function handleServicesList(env: Env, context: TenantContext): Promise<Response> {
  const result = await env.DB.prepare(
    `SELECT * FROM retention_services WHERE business_id = ? ORDER BY active DESC, name ASC`,
  )
    .bind(context.businessId)
    .all<ServiceRow>();
  return ok({ services: (result.results ?? []).map(serializeService) });
}

export async function handleServiceCreate(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  requireOwner(context);
  const input = parseWithSchema(serviceCreateSchema, await readJsonBody(request));

  const duplicate = await env.DB.prepare(
    `SELECT id FROM retention_services
     WHERE business_id = ? AND lower(name) = lower(?) AND archived_at IS NULL
     LIMIT 1`,
  )
    .bind(context.businessId, input.name)
    .first<{ id: string }>();
  if (duplicate) {
    throw new ApiError(409, 'An active service with this name already exists.');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  try {
    await env.DB.prepare(
      `INSERT INTO retention_services (
         id, business_id, name, cycle_days, reminder_lead_days, default_price_millimes,
         active, archived_at, created_by_user_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?, ?, ?)`,
    )
      .bind(
        id,
        context.businessId,
        input.name,
        input.cycleDays,
        input.reminderLeadDays,
        input.defaultPriceMillimes,
        context.user.id,
        now,
        now,
      )
      .run();
  } catch (error) {
    normalizeServiceNameCollision(error);
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.service.created',
    entityType: 'retention_service',
    entityId: id,
    metadata: {
      name: input.name,
      cycleDays: input.cycleDays,
      reminderLeadDays: input.reminderLeadDays,
      defaultPriceMillimes: input.defaultPriceMillimes,
    },
  });

  const created = await env.DB.prepare(
    `SELECT * FROM retention_services WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(id, context.businessId)
    .first<ServiceRow>();
  return ok({ service: serializeService(created as ServiceRow) }, 201);
}

export async function handleServicePatch(
  request: Request,
  env: Env,
  context: TenantContext,
  serviceId: string,
): Promise<Response> {
  requireOwner(context);
  const input = parseWithSchema(servicePatchSchema, await readJsonBody(request));

  if (!Object.values(input).some((value) => value !== undefined)) {
    throw new ApiError(400, 'Provide at least one field to update.');
  }

  const existing = await env.DB.prepare(
    `SELECT * FROM retention_services WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(serviceId, context.businessId)
    .first<ServiceRow>();
  if (!existing) throw new ApiError(404, 'Service not found.');
  if (existing.archived_at !== null) {
    throw new ApiError(409, 'Archived services cannot be updated.');
  }

  const nextCycleDays = input.cycleDays ?? Number(existing.cycle_days);
  const nextLeadDays = input.reminderLeadDays ?? Number(existing.reminder_lead_days);
  if (nextLeadDays > nextCycleDays) {
    throw new ApiError(400, 'Reminder lead days cannot exceed cycle days.', {
      field: 'reminderLeadDays',
    });
  }

  if (input.name !== undefined) {
    const duplicate = await env.DB.prepare(
      `SELECT id FROM retention_services
       WHERE business_id = ? AND lower(name) = lower(?) AND archived_at IS NULL AND id <> ?
       LIMIT 1`,
    )
      .bind(context.businessId, input.name, serviceId)
      .first<{ id: string }>();
    if (duplicate) {
      throw new ApiError(409, 'An active service with this name already exists.');
    }
  }

  const updates: string[] = [];
  const params: unknown[] = [];
  if (input.name !== undefined) {
    updates.push('name = ?');
    params.push(input.name);
  }
  if (input.cycleDays !== undefined) {
    updates.push('cycle_days = ?');
    params.push(input.cycleDays);
  }
  if (input.reminderLeadDays !== undefined) {
    updates.push('reminder_lead_days = ?');
    params.push(input.reminderLeadDays);
  }
  if (input.defaultPriceMillimes !== undefined) {
    updates.push('default_price_millimes = ?');
    params.push(input.defaultPriceMillimes);
  }
  updates.push('updated_at = ?');
  const now = new Date().toISOString();
  params.push(now);

  try {
    await env.DB.prepare(
      `UPDATE retention_services SET ${updates.join(', ')} WHERE id = ? AND business_id = ?`,
    )
      .bind(...params, serviceId, context.businessId)
      .run();
  } catch (error) {
    normalizeServiceNameCollision(error);
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.service.updated',
    entityType: 'retention_service',
    entityId: serviceId,
    metadata: input,
  });

  const updated = await env.DB.prepare(
    `SELECT * FROM retention_services WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(serviceId, context.businessId)
    .first<ServiceRow>();
  return ok({ service: serializeService(updated as ServiceRow) });
}

export async function handleServiceDelete(
  env: Env,
  context: TenantContext,
  serviceId: string,
): Promise<Response> {
  requireOwner(context);
  const existing = await env.DB.prepare(
    `SELECT * FROM retention_services WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(serviceId, context.businessId)
    .first<ServiceRow>();
  if (!existing) throw new ApiError(404, 'Service not found.');

  const now = new Date().toISOString();
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE retention_services
       SET active = 0, archived_at = COALESCE(archived_at, ?), updated_at = ?
       WHERE id = ? AND business_id = ?`,
    ).bind(now, now, serviceId, context.businessId),
    env.DB.prepare(
      `UPDATE retention_cycles
       SET status = 'skipped', status_reason = 'service_archived', updated_at = ?
       WHERE business_id = ? AND service_id = ? AND status = 'pending'`,
    ).bind(now, context.businessId, serviceId),
  ]);

  const skippedCycles = Number(results[1]?.meta?.changes ?? 0);

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.service.archived',
    entityType: 'retention_service',
    entityId: serviceId,
    metadata: { name: existing.name, skippedCycles },
  });

  const archived = await env.DB.prepare(
    `SELECT * FROM retention_services WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(serviceId, context.businessId)
    .first<ServiceRow>();
  return ok({ service: serializeService(archived as ServiceRow) });
}
