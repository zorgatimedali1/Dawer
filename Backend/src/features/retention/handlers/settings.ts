import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { TenantContext } from '../http/context';
import { requireOwner } from '../http/context';
import { ApiError, ok, parseWithSchema, readJsonBody } from '../http/response';
import { serializeSettings } from '../data/serialize';
import { loadSettingsRow } from '../data/provisioning';
import type { Locale, SettingsRow } from '../data/types';
import { isValidTimezone } from '../domain/dates';

const LOCALES = ['fr', 'ar-TN', 'en'] as const;
const localeSchema = z.enum(LOCALES);

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

const settingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((value) => isValidTimezone(value), 'Invalid IANA timezone.')
    .optional(),
  defaultLocale: localeSchema.optional(),
  fallbackLocale: localeSchema.optional(),
  windowStartMinute: z.number().int().min(0).max(1439).optional(),
  windowEndMinute: z.number().int().min(1).max(1440).optional(),
  cooldownDays: z.number().int().min(1).max(90).optional(),
  postVisitQuietDays: z.number().int().min(0).max(60).optional(),
  attributionWindowDays: z.number().int().min(1).max(180).optional(),
  overdueGraceDays: z.number().int().min(0).max(90).optional(),
  bookingUrl: z
    .union([
      z
        .string()
        .max(2048)
        .refine((value) => isHttpUrl(value), 'Booking URL must be a valid http or https URL.'),
      z.null(),
    ])
    .optional(),
  automationEnabled: z.boolean().optional(),
});

export async function handleSettingsGet(env: Env, context: TenantContext): Promise<Response> {
  const fresh = await loadSettingsRow(env, context.businessId);
  return ok({ settings: serializeSettings(fresh ?? context.settings) });
}

export async function handleSettingsPut(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  requireOwner(context);
  const body = await readJsonBody(request);
  const input = parseWithSchema(settingsPatchSchema, body);

  if (input.automationEnabled === true) {
    throw new ApiError(400, 'Automation is not available in Phase 1.', {
      field: 'automationEnabled',
    });
  }


  const hasField = Object.values(input).some((value) => value !== undefined);
  if (!hasField) {
    throw new ApiError(400, 'Provide at least one setting to update.');
  }

  const current = (await loadSettingsRow(env, context.businessId)) ?? context.settings;
  const nextStart = input.windowStartMinute ?? Number(current.send_window_start_minute);
  const nextEnd = input.windowEndMinute ?? Number(current.send_window_end_minute);
  if (nextStart >= nextEnd) {
    throw new ApiError(400, 'Window start must be before window end.', {
      fields: ['windowStartMinute', 'windowEndMinute'],
    });
  }

  const now = new Date().toISOString();
  const updates: string[] = [];
  const params: unknown[] = [];

  if (input.enabled !== undefined) {
    updates.push('enabled = ?');
    params.push(input.enabled ? 1 : 0);
  }
  if (input.timezone !== undefined) {
    updates.push('timezone = ?');
    params.push(input.timezone);
  }
  if (input.defaultLocale !== undefined) {
    updates.push('default_locale = ?');
    params.push(input.defaultLocale);
  }
  if (input.fallbackLocale !== undefined) {
    updates.push('fallback_locale = ?');
    params.push(input.fallbackLocale);
  }
  if (input.windowStartMinute !== undefined) {
    updates.push('send_window_start_minute = ?');
    params.push(input.windowStartMinute);
  }
  if (input.windowEndMinute !== undefined) {
    updates.push('send_window_end_minute = ?');
    params.push(input.windowEndMinute);
  }
  if (input.cooldownDays !== undefined) {
    updates.push('cooldown_days = ?');
    params.push(input.cooldownDays);
  }
  if (input.postVisitQuietDays !== undefined) {
    updates.push('post_visit_quiet_days = ?');
    params.push(input.postVisitQuietDays);
  }
  if (input.attributionWindowDays !== undefined) {
    updates.push('attribution_window_days = ?');
    params.push(input.attributionWindowDays);
  }
  if (input.overdueGraceDays !== undefined) {
    updates.push('overdue_grace_days = ?');
    params.push(input.overdueGraceDays);
  }
  if (input.bookingUrl !== undefined) {
    updates.push('booking_url = ?');
    params.push(input.bookingUrl);
  }
  if (input.automationEnabled === false) {
    updates.push('automation_enabled = 0');
  }

  updates.push('updated_by_user_id = ?', 'updated_at = ?');
  params.push(context.user.id, now);

  await env.DB.prepare(
    `UPDATE retention_settings SET ${updates.join(', ')} WHERE business_id = ?`,
  )
    .bind(...params, context.businessId)
    .run();

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'retention.settings.updated',
    entityType: 'retention_settings',
    entityId: context.businessId,
    metadata: input,
  });

  const updated = await loadSettingsRow(env, context.businessId);
  return ok({ settings: serializeSettings((updated ?? current) as SettingsRow) });
}

export type { Locale };
