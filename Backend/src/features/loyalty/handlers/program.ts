import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { LoyaltyTenantContext } from '../http/context';
import { canManageCards, requireOwner } from '../http/context';
import { ApiError, ok, parseWithSchema, readJsonBody } from '../http/response';
import { loadProgramRow } from '../data/provisioning';
import { serializeProgram } from '../data/serialize';
import { HEX_COLOR_RE, STAMP_ICONS, THEME_KEYS } from '../domain/themes';
import type { ProgramRow } from '../data/types';

const nullableText = (max: number) =>
  z.union([z.string().trim().max(max), z.null()]).optional();

const programSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.union([z.string().trim().max(300), z.null()]).optional(),
  targetStamps: z.number().int().min(2).max(50).optional(),
  welcomeStamp: z.boolean().optional(),
  creditLimit: z.number().int().min(1).max(10).optional(),
  creditPeriod: z.enum(['day', 'week', 'month']).optional(),
  rewardTitle: z.string().trim().min(1).max(80).optional(),
  rewardDescription: z.union([z.string().trim().max(300), z.null()]).optional(),
  rewardExpiryDays: z.number().int().min(1).max(365).optional(),
  redemptionTtlMinutes: z.number().int().min(5).max(120).optional(),
  themeKey: z.enum(THEME_KEYS as [string, ...string[]]).optional(),
  primaryColor: z
    .string()
    .trim()
    .refine((value) => HEX_COLOR_RE.test(value), 'Invalid hex color.')
    .optional(),
  accentColor: z
    .string()
    .trim()
    .refine((value) => HEX_COLOR_RE.test(value), 'Invalid hex color.')
    .optional(),
  stampIcon: z.enum(STAMP_ICONS as [string, ...string[]]).optional(),
  retentionServiceId: nullableText(100),
  active: z.boolean().optional(),
});

export async function handleProgramGet(env: Env, context: LoyaltyTenantContext): Promise<Response> {
  const [programRow, services] = await Promise.all([
    loadProgramRow(env, context.businessId),
    env.DB.prepare(
      `SELECT id, name, active FROM retention_services
       WHERE business_id = ? AND archived_at IS NULL
       ORDER BY active DESC, name ASC LIMIT 100`,
    )
      .bind(context.businessId)
      .all<{ id: string; name: string; active: number }>(),
  ]);
  return ok({
    program: serializeProgram(programRow, context.businessName),
    business: {
      name: context.businessName,
      logo: context.businessLogo,
      timezone: context.timezone,
    },
    services: (services.results ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      active: Number(row.active) === 1,
    })),
    permissions: { canManage: context.isOwner, canAdjustCards: canManageCards(context) },
  });
}

export async function handleProgramPut(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  requireOwner(context);
  const input = parseWithSchema(programSchema, await readJsonBody(request));
  if (!Object.values(input).some((value) => value !== undefined)) {
    throw new ApiError(400, 'Provide at least one program field to update.');
  }

  const existing = await loadProgramRow(env, context.businessId);
  const defaults = serializeProgram(null, context.businessName);

  let retentionServiceId: string | null;
  if (input.retentionServiceId !== undefined) {
    retentionServiceId = input.retentionServiceId;
    if (retentionServiceId) {
      const service = await env.DB.prepare(
        `SELECT id FROM retention_services
         WHERE id = ? AND business_id = ? AND archived_at IS NULL LIMIT 1`,
      )
        .bind(retentionServiceId, context.businessId)
        .first<{ id: string }>();
      if (!service) {
        throw new ApiError(400, 'The selected retention service was not found.', {
          field: 'retentionServiceId',
        });
      }
    }
  } else {
    retentionServiceId = existing?.retention_service_id ?? null;
  }

  const next = {
    name: input.name ?? existing?.name ?? defaults.name,
    description:
      input.description !== undefined ? input.description || null : existing?.description ?? defaults.description,
    target_stamps: input.targetStamps ?? Number(existing?.target_stamps ?? defaults.targetStamps),
    welcome_stamp:
      input.welcomeStamp !== undefined
        ? input.welcomeStamp
          ? 1
          : 0
        : Number(existing?.welcome_stamp ?? (defaults.welcomeStamp ? 1 : 0)),
    credit_limit: input.creditLimit ?? Number(existing?.credit_limit ?? defaults.creditLimit),
    credit_period: input.creditPeriod ?? existing?.credit_period ?? defaults.creditPeriod,
    reward_title: input.rewardTitle ?? existing?.reward_title ?? defaults.rewardTitle,
    reward_description:
      input.rewardDescription !== undefined
        ? input.rewardDescription || null
        : existing?.reward_description ?? defaults.rewardDescription,
    reward_expiry_days:
      input.rewardExpiryDays ?? Number(existing?.reward_expiry_days ?? defaults.rewardExpiryDays),
    redemption_ttl_minutes:
      input.redemptionTtlMinutes ??
      Number(existing?.redemption_ttl_minutes ?? defaults.redemptionTtlMinutes),
    theme_key: input.themeKey ?? existing?.theme_key ?? defaults.themeKey,
    primary_color: input.primaryColor ?? existing?.primary_color ?? defaults.primaryColor,
    accent_color: input.accentColor ?? existing?.accent_color ?? defaults.accentColor,
    stamp_icon: input.stampIcon ?? existing?.stamp_icon ?? defaults.stampIcon,
    active:
      input.active !== undefined
        ? input.active
          ? 1
          : 0
        : Number(existing?.active ?? (defaults.active ? 1 : 0)),
  };

  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO loyalty_programs (
       business_id, name, description, mode, target_stamps, welcome_stamp,
       credit_limit, credit_period, reward_title, reward_description,
       reward_expiry_days, redemption_ttl_minutes, theme_key, primary_color,
       accent_color, stamp_icon, retention_service_id, active,
       updated_by_user_id, created_at, updated_at
     ) VALUES (?, ?, ?, 'stamps', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(business_id) DO UPDATE SET
       name = excluded.name,
       description = excluded.description,
       target_stamps = excluded.target_stamps,
       welcome_stamp = excluded.welcome_stamp,
       credit_limit = excluded.credit_limit,
       credit_period = excluded.credit_period,
       reward_title = excluded.reward_title,
       reward_description = excluded.reward_description,
       reward_expiry_days = excluded.reward_expiry_days,
       redemption_ttl_minutes = excluded.redemption_ttl_minutes,
       theme_key = excluded.theme_key,
       primary_color = excluded.primary_color,
       accent_color = excluded.accent_color,
       stamp_icon = excluded.stamp_icon,
       retention_service_id = excluded.retention_service_id,
       active = excluded.active,
       updated_by_user_id = excluded.updated_by_user_id,
       updated_at = excluded.updated_at`,
  )
    .bind(
      context.businessId,
      next.name,
      next.description,
      next.target_stamps,
      next.welcome_stamp,
      next.credit_limit,
      next.credit_period,
      next.reward_title,
      next.reward_description,
      next.reward_expiry_days,
      next.redemption_ttl_minutes,
      next.theme_key,
      next.primary_color,
      next.accent_color,
      next.stamp_icon,
      retentionServiceId,
      next.active,
      context.user.id,
      now,
      now,
    )
    .run();

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.program.updated',
    entityType: 'loyalty_program',
    entityId: context.businessId,
    metadata: {
      fields: Object.entries(input)
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key),
      active: next.active === 1,
      targetStamps: next.target_stamps,
      creditLimit: next.credit_limit,
      creditPeriod: next.credit_period,
      themeKey: next.theme_key,
    },
  });

  const saved = await loadProgramRow(env, context.businessId);
  return ok({ program: serializeProgram(saved as ProgramRow, context.businessName) });
}
