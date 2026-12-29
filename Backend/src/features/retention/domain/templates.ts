import type { Locale, TemplateRow } from '../data/types';

export const LOCALES: readonly Locale[] = ['fr', 'ar-TN', 'en'] as const;

export function isLocale(value: unknown): value is Locale {
  return value === 'fr' || value === 'ar-TN' || value === 'en';
}

export const DEFAULT_TEMPLATE_BODIES: Record<Locale, string> = {
  fr:
    'Bonjour {{client_name}}, votre {{service_name}} chez {{business_name}} arrive à échéance le {{due_date}}. Répondez à ce message pour réserver votre créneau. Merci !',
  'ar-TN':
    'مرحبا {{client_name}}، موعد تجديد {{service_name}} في {{business_name}} يوم {{due_date}}. جاوب على هذه الرسالة لحجز موعدك. شكراً!',
  en:
    'Hello {{client_name}}, your {{service_name}} at {{business_name}} is due on {{due_date}}. Reply to this message to book your appointment. Thank you!',
};

export const DEFAULT_TEMPLATES: ReadonlyArray<{ locale: Locale; body: string }> = [
  { locale: 'fr', body: DEFAULT_TEMPLATE_BODIES.fr },
  { locale: 'ar-TN', body: DEFAULT_TEMPLATE_BODIES['ar-TN'] },
  { locale: 'en', body: DEFAULT_TEMPLATE_BODIES.en },
];

export const KNOWN_PLACEHOLDERS = [
  'client_name',
  'service_name',
  'business_name',
  'due_date',
] as const;

/** Default ordered body variables for automated WhatsApp provider templates. */
export const DEFAULT_PROVIDER_VARIABLES: readonly string[] = KNOWN_PLACEHOLDERS;

/** Retention locales mapped to Meta template language codes. */
export const PROVIDER_LOCALE_BY_LOCALE: Record<Locale, string> = {
  fr: 'fr',
  en: 'en',
  'ar-TN': 'ar',
};

export function providerLocaleFor(locale: Locale): string {
  return PROVIDER_LOCALE_BY_LOCALE[locale] ?? 'fr';
}

/**
 * Parses the JSON-encoded `provider_variables` column into an ordered list of
 * placeholder names. Returns null when unset or malformed so callers can fall
 * back to DEFAULT_PROVIDER_VARIABLES.
 */
export function parseProviderVariables(raw: unknown): string[] | null {
  if (raw === null || raw === undefined) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const names = parsed
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return names.length > 0 ? names : null;
}

export type TemplateVariables = {
  client_name: string;
  service_name: string;
  business_name: string;
  due_date: string;
};

const PLACEHOLDER_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;

export type RenderedTemplate = {
  body: string;
  warnings: string[];
};

/**
 * Replaces known `{{placeholder}}` tokens. Unknown tokens are reported once
 * in `warnings` and replaced with an empty string so no raw braces leak into
 * a WhatsApp message.
 */
export function renderTemplate(templateBody: string, variables: Record<string, string>): RenderedTemplate {
  const warnings: string[] = [];
  const reported = new Set<string>();
  const body = templateBody.replace(PLACEHOLDER_RE, (_match, rawName: string) => {
    if (Object.prototype.hasOwnProperty.call(variables, rawName)) {
      return variables[rawName] ?? '';
    }
    if (!reported.has(rawName)) {
      reported.add(rawName);
      warnings.push(`Unknown placeholder: {{${rawName}}}`);
    }
    return '';
  });
  return { body, warnings };
}

export function buildTemplateVariables(input: {
  customerName: string | null | undefined;
  serviceName: string;
  businessName: string;
  dueDate: string;
}): TemplateVariables {
  const clientName = (input.customerName ?? '').trim() || 'client';
  return {
    client_name: clientName,
    service_name: input.serviceName,
    business_name: input.businessName,
    due_date: input.dueDate,
  };
}

export type ResolvedTemplate = {
  locale: Locale;
  template: TemplateRow | null;
  body: string;
};

/**
 * Picks the first candidate locale that has an active template. Falls back to
 * `fr` and finally to the built-in French default so a message is always
 * renderable once provisioning has run.
 */
export function resolveTemplateForLocales(
  templatesByLocale: Map<string, TemplateRow>,
  candidates: Array<string | null | undefined>,
): ResolvedTemplate {
  for (const candidate of candidates) {
    if (isLocale(candidate)) {
      const template = templatesByLocale.get(candidate);
      if (template) {
        return { locale: candidate, template, body: template.body };
      }
    }
  }
  const frTemplate = templatesByLocale.get('fr') ?? null;
  if (frTemplate) return { locale: 'fr', template: frTemplate, body: frTemplate.body };
  const first = templatesByLocale.values().next();
  if (!first.done) {
    const template = first.value;
    return { locale: template.locale, template, body: template.body };
  }
  return { locale: 'fr', template: null, body: DEFAULT_TEMPLATE_BODIES.fr };
}
