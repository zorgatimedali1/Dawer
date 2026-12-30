import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { TenantContext } from '../http/context';
import { requireOwner } from '../http/context';
import { ApiError, ok, parseWithSchema, readJsonBody } from '../http/response';
import { serializeTemplate } from '../data/serialize';
import type { TemplateRow } from '../data/types';
import { addDays, isValidLocalDate, todayInTimezone } from '../domain/dates';
import { buildWhatsAppUrl } from '../domain/phone';
import { isLocale, renderTemplate } from '../domain/templates';

const TEMPLATE_CHANNEL = 'manual_whatsapp';
const TEMPLATE_KEY = 'winback';
const SAMPLE_PHONE = '+21622123456';

const templateBodySchema = z
  .string()
  .min(1)
  .max(1000)
  .refine((value) => value.trim().length > 0, 'Template body cannot be blank.');

const templatePutSchema = z.object({
  body: templateBodySchema,
  subject: z.string().max(200).nullable().optional(),
  providerTemplateName: z.string().trim().max(256).nullable().optional(),
  providerTemplateLocale: z.string().trim().max(32).nullable().optional(),
  providerVariables: z
    .array(z.enum(['client_name', 'service_name', 'business_name', 'due_date']))
    .max(24)
    .nullable()
    .optional(),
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

const previewSampleSchema = z.object({
  customerName: z.string().max(120).optional(),
  serviceName: z.string().max(120).optional(),
  businessName: z.string().max(120).optional(),
  dueDate: z
    .string()
    .refine((value) => isValidLocalDate(value), 'dueDate must be a YYYY-MM-DD date.')
    .optional(),
});

const templatePreviewSchema = z.object({
  body: templateBodySchema,
  locale: z.enum(['fr', 'ar-TN', 'en']).optional(),
  sample: previewSampleSchema.optional(),
});

export async function handleTemplatesList(env: Env, context: TenantContext): Promise<Response> {
  const result = await env.DB.prepare(
    `SELECT * FROM retention_templates
     WHERE business_id = ? AND key = 'winback' AND channel = 'manual_whatsapp' AND active = 1
     ORDER BY locale ASC, key ASC, variant_key ASC`,
  )
    .bind(context.businessId)
    .all<TemplateRow>();
  return ok({ templates: (result.results ?? []).map(serializeTemplate) });
}

export async function handleTemplatePut(
  request: Request,
  env: Env,
  context: TenantContext,
  key: string,
  channel: string,
  locale: string,
): Promise<Response> {
  requireOwner(context);

  if (key !== TEMPLATE_KEY) {
    throw new ApiError(400, 'Only the winback template key is supported.', { field: 'key' });
  }
  if (channel !== TEMPLATE_CHANNEL) {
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
    .bind(context.businessId, key, channel, locale)
    .first<TemplateRow>();

  let templateId: string;

  if (existing) {
    templateId = existing.id;
    const nextSubject = input.subject === undefined ? existing.subject : input.subject;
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
    const providerName = normalizeNullableText(input.providerTemplateName);
    const providerLocale = normalizeNullableText(input.providerTemplateLocale);
    const providerVariables = serializeProviderVariables(input.providerVariables);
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
          key,
          channel,
          locale,
          input.body,
          input.subject ?? null,
          providerName,
          providerLocale,
          providerVariables,
          context.user.id,
          now,
          now,
        )
        .run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|constraint failed/i.test(message)) {
        const raced = await env.DB.prepare(
          `SELECT * FROM retention_templates
           WHERE business_id = ? AND key = ? AND channel = ? AND locale = ? AND variant_key = 'A' AND active = 1
           LIMIT 1`,
        )
          .bind(context.businessId, key, channel, locale)
          .first<TemplateRow>();
        if (!raced) throw error;
        templateId = raced.id;
        const nextSubject = input.subject === undefined ? raced.subject : input.subject;
        const nextProviderName =
          input.providerTemplateName === undefined
            ? raced.provider_template_name
            : normalizeNullableText(input.providerTemplateName);
        const nextProviderLocale =
          input.providerTemplateLocale === undefined
            ? raced.provider_template_locale
            : normalizeNullableText(input.providerTemplateLocale);
        const nextProviderVariables =
          input.providerVariables === undefined
            ? raced.provider_variables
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
            raced.id,
            context.businessId,
          )
          .run();
      } else {
        throw error;
      }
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
    action: 'retention.template.updated',
    entityType: 'retention_template',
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

  return ok({ template: serializeTemplate(saved) });
}

export async function handleTemplatePreview(
  request: Request,
  env: Env,
  context: TenantContext,
): Promise<Response> {
  const input = parseWithSchema(templatePreviewSchema, await readJsonBody(request));
  const today = todayInTimezone(context.settings.timezone);
  const sample = input.sample ?? {};

  const rendered = renderTemplate(input.body, {
    client_name: (sample.customerName ?? '').trim() || 'Amira',
    service_name: (sample.serviceName ?? '').trim() || 'Gel Nails',
    business_name: (sample.businessName ?? '').trim() || context.businessName,
    due_date: sample.dueDate ?? addDays(today, 21),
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
