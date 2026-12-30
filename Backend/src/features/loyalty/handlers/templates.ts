import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { LoyaltyTenantContext } from '../http/context';
import { requireOwner } from '../http/context';
import { ApiError, ok, parseWithSchema, readJsonBody } from '../http/response';
import { serializeLoyaltyTemplate, serializeProgram } from '../data/serialize';
import { loadProgramRow } from '../data/provisioning';
import {
  DEFAULT_LOYALTY_PROVIDER_VARIABLES,
  LOYALTY_TEMPLATE_KEYS,
  LOYALTY_TEMPLATE_VARIABLES,
  getLoyaltyTemplateKey,
} from '../data/provisioning';
import type { TemplateRow } from '../../retention/data/types';
import { addDays, isValidLocalDate, todayInTimezone } from '../../retention/domain/dates';
import { buildWhatsAppUrl } from '../../retention/domain/phone';
import { isLocale, renderTemplate } from '../../retention/domain/templates';

const SAMPLE_PHONE = '+21622123456';
const TEMPLATE_CHANNEL = 'manual_whatsapp';

const templateBodySchema = z
  .string()
  .min(1)
  .max(1000)
  .refine((value) => value.trim().length > 0, 'Template body cannot be blank.');

const providerVariableSchema = z.enum(
  LOYALTY_TEMPLATE_VARIABLES as unknown as [string, ...string[]],
);

const templatePutSchema = z.object({
  body: templateBodySchema,
  subject: z.string().max(200).nullable().optional(),
  providerTemplateName: z.string().trim().max(256).nullable().optional(),
  providerTemplateLocale: z.string().trim().max(32).nullable().optional(),
  providerVariables: z.array(providerVariableSchema).min(1).max(24).nullable().optional(),
});

const previewSampleSchema = z.object({
  clientName: z.string().max(120).optional(),
  businessName: z.string().max(120).optional(),
  programName: z.string().max(120).optional(),
  balance: z.number().int().min(0).max(500).optional(),
  target: z.number().int().min(2).max(50).optional(),
  unit: z.string().max(40).optional(),
  rewardTitle: z.string().max(120).optional(),
  expiresDate: z
    .string()
    .refine((value) => isValidLocalDate(value), 'expiresDate must be a YYYY-MM-DD date.')
    .optional(),
  cardUrl: z.string().max(500).optional(),
});

const templatePreviewSchema = z.object({
  body: templateBodySchema,
  locale: z.enum(['fr', 'ar-TN', 'en']).optional(),
  sample: previewSampleSchema.optional(),
});

function normalizeNullableText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function serializeProviderVariables(value: string[] | null | undefined): string | null {
  if (!value || value.length === 0) return null;
  const names = value.map((item) => item.trim()).filter((item) => item.length > 0);
  return names.length > 0 ? JSON.stringify(names) : null;
}

export async function handleLoyaltyTemplatesList(
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  const result = await env.DB.prepare(
    `SELECT * FROM retention_templates
     WHERE business_id = ? AND channel = ? AND active = 1
       AND key IN ('loyalty_welcome', 'loyalty_reward_ready', 'loyalty_reward_expiring')
     ORDER BY key ASC, locale ASC, variant_key ASC`,
  )
    .bind(context.businessId, TEMPLATE_CHANNEL)
    .all<TemplateRow>();
  return ok({ templates: (result.results ?? []).map(serializeLoyaltyTemplate) });
}

export async function handleLoyaltyTemplatePut(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
  key: string,
  locale: string,
  channel?: string,
): Promise<Response> {
  requireOwner(context);
  const templateKey = getLoyaltyTemplateKey(key);
  if (!templateKey) {
    throw new ApiError(400, 'Only loyalty template keys are supported.', { field: 'key' });
  }
  if (channel !== undefined && channel !== TEMPLATE_CHANNEL) {
    throw new ApiError(400, 'Only the manual_whatsapp channel is supported.', { field: 'channel' });
  }
  if (!isLocale(locale)) {
    throw new ApiError(400, 'Locale must be one of fr, ar-TN, en.', { field: 'locale' });
  }

  const input = parseWithSchema(templatePutSchema, await readJsonBody(request));
  const now = new Date().toISOString();

  const existing = await env.DB.prepare(
    `SELECT * FROM retention_templates
     WHERE business_id = ? AND key = ? AND channel = ? AND locale = ? AND variant_key = 'A' AND active = 1
     LIMIT 1`,
  )
    .bind(context.businessId, templateKey, TEMPLATE_CHANNEL, locale)
    .first<TemplateRow>();

  let templateId: string;

  if (existing) {
    templateId = existing.id;
    const nextSubject = input.subject === undefined ? existing.subject : normalizeNullableText(input.subject);
    const nextProviderName =
      input.providerTemplateName === undefined
        ? existing.provider_template_name
        : normalizeNullableText(input.providerTemplateName);
    const nextProviderLocale =
      input.providerTemplateLocale === undefined
        ? existing.provider_template_locale
        : normalizeNullableText(input.providerTemplateLocale);
    const nextProviderVariables =
      input.providerVariables === undefined
        ? existing.provider_variables
        : serializeProviderVariables(input.providerVariables);
    await env.DB.prepare(
      `UPDATE retention_templates
       SET body = ?, subject = ?, provider_template_name = ?, provider_template_locale = ?,
           provider_variables = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND business_id = ? AND active = 1`,
    )
      .bind(
        input.body,
        nextSubject,
        nextProviderName,
        nextProviderLocale,
        nextProviderVariables,
        now,
        existing.id,
        context.businessId,
      )
      .run();
  } else {
    templateId = crypto.randomUUID();
    try {
      await env.DB.prepare(
        `INSERT INTO retention_templates (
           id, business_id, key, channel, locale, variant_key, body, subject,
           provider_template_name, provider_template_locale, provider_variables,
           status, version, active, created_by_user_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'A', ?, ?, ?, ?, ?, 'active', 1, 1, ?, ?, ?)`,
      )
        .bind(
          templateId,
          context.businessId,
          templateKey,
          TEMPLATE_CHANNEL,
          locale,
          input.body,
          normalizeNullableText(input.subject),
          normalizeNullableText(input.providerTemplateName),
          normalizeNullableText(input.providerTemplateLocale),
          serializeProviderVariables(
            input.providerVariables ?? DEFAULT_LOYALTY_PROVIDER_VARIABLES[templateKey],
          ),
          context.user.id,
          now,
          now,
        )
        .run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|constraint failed/i.test(message)) {
        throw new ApiError(409, 'The template was modified concurrently. Please retry.');
      }
      throw error;
    }
  }

  const saved = await env.DB.prepare(
    `SELECT * FROM retention_templates WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(templateId, context.businessId)
    .first<TemplateRow>();
  if (!saved) throw new ApiError(500, 'Unable to save the template.');

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.template.updated',
    entityType: 'loyalty_template',
    entityId: saved.id,
    metadata: {
      key: saved.key,
      channel: saved.channel,
      locale: saved.locale,
      version: saved.version,
      bodyLength: input.body.length,
      providerTemplateName: saved.provider_template_name,
      providerTemplateLocale: saved.provider_template_locale,
    },
  });

  return ok({ template: serializeLoyaltyTemplate(saved) });
}

export async function handleLoyaltyTemplatePreview(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  const input = parseWithSchema(templatePreviewSchema, await readJsonBody(request));
  const [programRow, business] = await Promise.all([
    loadProgramRow(env, context.businessId),
    env.DB.prepare(`SELECT name, logo FROM businesses WHERE id = ? LIMIT 1`)
      .bind(context.businessId)
      .first<{ name: string; logo: string | null }>(),
  ]);
  const program = serializeProgram(programRow, business?.name ?? context.businessName);
  const today = todayInTimezone(context.timezone, new Date());
  const sample = input.sample ?? {};
  const target = sample.target ?? program.targetStamps;
  const origin = (env.APP_ORIGIN ?? 'https://dawer.tn').replace(/\/+$/, '');

  const rendered = renderTemplate(input.body, {
    client_name: (sample.clientName ?? '').trim() || 'Amira',
    business_name: (sample.businessName ?? '').trim() || business?.name || context.businessName,
    program_name: (sample.programName ?? '').trim() || program.name,
    balance: String(sample.balance ?? 3),
    target: String(target),
    unit: (sample.unit ?? '').trim() || (target > 1 ? 'tampons' : 'tampon'),
    reward_title: (sample.rewardTitle ?? '').trim() || program.rewardTitle,
    expires_date: sample.expiresDate ?? addDays(today, 14),
    card_url: (sample.cardUrl ?? '').trim() || `${origin}/l/demo`,
  });

  return ok({
    preview: {
      body: rendered.body,
      characterCount: rendered.body.length,
      waUrl: buildWhatsAppUrl(SAMPLE_PHONE, rendered.body),
      warnings: rendered.warnings,
    },
  });
}

export const LOYALTY_TEMPLATE_KEYS_LIST = LOYALTY_TEMPLATE_KEYS;
