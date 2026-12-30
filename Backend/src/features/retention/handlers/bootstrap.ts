import type { Env } from '../../../types';
import { ok } from '../http/response';
import type { TenantContext } from '../http/context';
import { serializeService, serializeSettings, serializeTemplate } from '../data/serialize';
import type { ServiceRow, TemplateRow } from '../data/types';
import { todayInTimezone } from '../domain/dates';

export async function handleBootstrap(env: Env, context: TenantContext): Promise<Response> {
  const [servicesResult, templatesResult] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM retention_services WHERE business_id = ? ORDER BY active DESC, name ASC`,
    )
      .bind(context.businessId)
      .all<ServiceRow>(),
    env.DB.prepare(
      `SELECT * FROM retention_templates
       WHERE business_id = ? AND key = 'winback' AND channel = 'manual_whatsapp' AND active = 1
       ORDER BY locale ASC, key ASC, variant_key ASC`,
    )
      .bind(context.businessId)
      .all<TemplateRow>(),
  ]);

  const today = todayInTimezone(context.settings.timezone);

  return ok({
    business: {
      name: context.businessName,
      timezone: context.settings.timezone,
    },
    settings: serializeSettings(context.settings),
    services: (servicesResult.results ?? []).map(serializeService),
    templates: (templatesResult.results ?? []).map(serializeTemplate),
    capabilities: {
      manualWhatsApp: true,
      automated: true,
    },
    permissions: {
      canManage: context.isOwner,
    },
    today,
  });
}
