import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { LoyaltyTenantContext } from '../http/context';
import { requireOwner } from '../http/context';
import { ok, parseWithSchema, readJsonBody } from '../http/response';

const POSTER_PHOTO_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
const MAX_POSTER_PHOTO_BYTES = 1_000_000;

const posterPhotoSchema = z.object({
  mimeType: z.enum(POSTER_PHOTO_MIME_TYPES),
  dataBase64: z
    .string()
    .min(1)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'The photo data is not valid base64.')
    .refine((value) => Math.ceil((value.length * 3) / 4) <= MAX_POSTER_PHOTO_BYTES, {
      message: 'The photo must be 1 MB or smaller.',
    }),
});

type PosterPhotoRow = {
  mime_type: string;
  image_data: string;
  updated_at: string;
};

function toDataUrl(row: PosterPhotoRow | null): string | null {
  if (!row) return null;
  return `data:${row.mime_type};base64,${row.image_data}`;
}

export async function handlePosterPhotoGet(
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT mime_type, image_data, updated_at
     FROM loyalty_poster_photos
     WHERE business_id = ?
     LIMIT 1`,
  )
    .bind(context.businessId)
    .first<PosterPhotoRow>();
  return ok({ photo: toDataUrl(row) });
}

export async function handlePosterPhotoPut(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  requireOwner(context);
  const input = parseWithSchema(posterPhotoSchema, await readJsonBody(request));
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO loyalty_poster_photos (business_id, mime_type, image_data, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(business_id) DO UPDATE SET
       mime_type = excluded.mime_type,
       image_data = excluded.image_data,
       updated_at = excluded.updated_at`,
  )
    .bind(context.businessId, input.mimeType, input.dataBase64, now)
    .run();

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.poster_photo.updated',
    entityType: 'loyalty_poster_photo',
    entityId: context.businessId,
    metadata: { mimeType: input.mimeType },
  });

  const row = await env.DB.prepare(
    `SELECT mime_type, image_data, updated_at
     FROM loyalty_poster_photos
     WHERE business_id = ?
     LIMIT 1`,
  )
    .bind(context.businessId)
    .first<PosterPhotoRow>();
  return ok({ photo: toDataUrl(row), updatedAt: row?.updated_at ?? now });
}

export async function handlePosterPhotoDelete(
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  requireOwner(context);
  await env.DB.prepare('DELETE FROM loyalty_poster_photos WHERE business_id = ?')
    .bind(context.businessId)
    .run();

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.poster_photo.deleted',
    entityType: 'loyalty_poster_photo',
    entityId: context.businessId,
  });

  return ok({ photo: null });
}
