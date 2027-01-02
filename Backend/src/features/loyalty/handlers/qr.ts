import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { LoyaltyTenantContext } from '../http/context';
import { requireOwner } from '../http/context';
import { ApiError, ok, parseWithSchema, readJsonBody } from '../http/response';
import { serializeQrCode } from '../data/serialize';
import { generateRedemptionCode } from '../domain/token';
import type { QrCodeRow } from '../data/types';

const latitudeSchema = z.number().finite().min(-90).max(90);
const longitudeSchema = z.number().finite().min(-180).max(180);
const radiusSchema = z.number().int().min(30).max(5000);

const qrCreateSchema = z.object({
  label: z.string().trim().max(80).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  latitude: latitudeSchema.nullable().optional(),
  longitude: longitudeSchema.nullable().optional(),
  radiusM: radiusSchema.optional(),
});

const qrPatchSchema = z.object({
  label: z.string().trim().max(80).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  latitude: latitudeSchema.nullable().optional(),
  longitude: longitudeSchema.nullable().optional(),
  radiusM: radiusSchema.optional(),
  active: z.boolean().optional(),
});

function normalizeNullable(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeCoordinate(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : value;
}

function assertVenuePair(latitude: number | null, longitude: number | null): void {
  if ((latitude === null) !== (longitude === null)) {
    throw new ApiError(400, 'Provide both latitude and longitude for the venue.', {
      field: 'latitude',
    });
  }
}

async function loadQr(env: Env, businessId: string, id: string): Promise<QrCodeRow | null> {
  return env.DB.prepare(
    `SELECT * FROM loyalty_qr_codes WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(id, businessId)
    .first<QrCodeRow>();
}

export async function handleQrList(env: Env, context: LoyaltyTenantContext): Promise<Response> {
  const result = await env.DB.prepare(
    `SELECT * FROM loyalty_qr_codes WHERE business_id = ? ORDER BY active DESC, created_at DESC`,
  )
    .bind(context.businessId)
    .all<QrCodeRow>();
  return ok({ qrCodes: (result.results ?? []).map(serializeQrCode) });
}

export async function handleQrCreate(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  requireOwner(context);
  const input = parseWithSchema(qrCreateSchema, await readJsonBody(request, { allowEmpty: true }));
  const latitude = normalizeCoordinate(input.latitude);
  const longitude = normalizeCoordinate(input.longitude);
  assertVenuePair(latitude, longitude);
  const radiusM = input.radiusM ?? 150;
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  let publicCode = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    publicCode = generateRedemptionCode(10);
    const existing = await env.DB.prepare(
      `SELECT id FROM loyalty_qr_codes WHERE public_code = ? LIMIT 1`,
    )
      .bind(publicCode)
      .first<{ id: string }>();
    if (!existing) break;
    if (attempt === 4) throw new ApiError(500, 'Unable to generate a unique QR code.');
  }

  await env.DB.prepare(
    `INSERT INTO loyalty_qr_codes (
       id, business_id, public_code, label, location, latitude, longitude, radius_m,
       active, scan_count, join_count, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)`,
  )
    .bind(
      id,
      context.businessId,
      publicCode,
      normalizeNullable(input.label),
      normalizeNullable(input.location),
      latitude,
      longitude,
      radiusM,
      now,
      now,
    )
    .run();

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.qr.created',
    entityType: 'loyalty_qr_code',
    entityId: id,
    metadata: {
      publicCode,
      label: input.label ?? null,
      location: input.location ?? null,
      latitude,
      longitude,
      radiusM,
    },
  });

  const saved = await loadQr(env, context.businessId, id);
  return ok({ qr: serializeQrCode(saved as QrCodeRow) }, 201);
}

export async function handleQrPatch(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
  id: string,
): Promise<Response> {
  requireOwner(context);
  const input = parseWithSchema(qrPatchSchema, await readJsonBody(request));
  if (!Object.values(input).some((value) => value !== undefined)) {
    throw new ApiError(400, 'Provide at least one field to update.');
  }
  const existing = await loadQr(env, context.businessId, id);
  if (!existing) throw new ApiError(404, 'QR code not found.');

  const updates: string[] = [];
  const params: unknown[] = [];
  if (input.label !== undefined) {
    updates.push('label = ?');
    params.push(normalizeNullable(input.label));
  }
  if (input.location !== undefined) {
    updates.push('location = ?');
    params.push(normalizeNullable(input.location));
  }
  const nextLatitude =
    input.latitude !== undefined ? normalizeCoordinate(input.latitude) : existing.latitude ?? null;
  const nextLongitude =
    input.longitude !== undefined
      ? normalizeCoordinate(input.longitude)
      : existing.longitude ?? null;
  if (input.latitude !== undefined || input.longitude !== undefined) {
    assertVenuePair(nextLatitude, nextLongitude);
    updates.push('latitude = ?', 'longitude = ?');
    params.push(nextLatitude, nextLongitude);
  }
  if (input.radiusM !== undefined) {
    updates.push('radius_m = ?');
    params.push(input.radiusM);
  }
  if (input.active !== undefined) {
    updates.push('active = ?');
    params.push(input.active ? 1 : 0);
  }
  const now = new Date().toISOString();
  updates.push('updated_at = ?');
  params.push(now);

  await env.DB.prepare(
    `UPDATE loyalty_qr_codes SET ${updates.join(', ')} WHERE id = ? AND business_id = ?`,
  )
    .bind(...params, id, context.businessId)
    .run();

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.qr.updated',
    entityType: 'loyalty_qr_code',
    entityId: id,
    metadata: {
      fields: Object.entries(input)
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key),
      active: input.active,
    },
  });

  const saved = await loadQr(env, context.businessId, id);
  return ok({ qr: serializeQrCode(saved as QrCodeRow) });
}

export async function handleQrDelete(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
  id: string,
): Promise<Response> {
  requireOwner(context);
  const existing = await loadQr(env, context.businessId, id);
  if (!existing) throw new ApiError(404, 'QR code not found.');
  const permanent = new URL(request.url).searchParams.get('permanent') === 'true';

  if (permanent) {
    if (Number(existing.active) === 1) {
      throw new ApiError(409, 'Deactivate the QR code before deleting it.');
    }
    await env.DB.prepare('DELETE FROM loyalty_qr_codes WHERE id = ? AND business_id = ?')
      .bind(id, context.businessId)
      .run();

    await writeAuditLog(env, {
      businessId: context.businessId,
      userId: context.user.id,
      action: 'loyalty.qr.deleted',
      entityType: 'loyalty_qr_code',
      entityId: id,
      metadata: {
        publicCode: existing.public_code,
        scanCount: existing.scan_count,
        joinCount: existing.join_count,
      },
    });

    return ok({ deleted: true, id });
  }

  const now = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE loyalty_qr_codes SET active = 0, updated_at = ? WHERE id = ? AND business_id = ?`,
  )
    .bind(now, id, context.businessId)
    .run();

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.qr.deactivated',
    entityType: 'loyalty_qr_code',
    entityId: id,
    metadata: { publicCode: existing.public_code },
  });

  const saved = await loadQr(env, context.businessId, id);
  return ok({ qr: serializeQrCode(saved as QrCodeRow) });
}
