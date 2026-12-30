import type { Env } from '../../../types';
import { themePreset } from '../domain/themes';
import {
  DEFAULT_REWARD_DESCRIPTION,
  DEFAULT_REWARD_TITLE,
  defaultProgramName,
} from './serialize';
import type { Locale, ProgramRow } from './types';

export const LOYALTY_TEMPLATE_KEYS = [
  'loyalty_welcome',
  'loyalty_reward_ready',
  'loyalty_reward_expiring',
] as const;

export type LoyaltyTemplateKey = (typeof LOYALTY_TEMPLATE_KEYS)[number];

export const LOYALTY_TEMPLATE_VARIABLES = [
  'client_name',
  'business_name',
  'program_name',
  'balance',
  'target',
  'unit',
  'reward_title',
  'expires_date',
  'card_url',
] as const;

export type LoyaltyTemplateVariable = (typeof LOYALTY_TEMPLATE_VARIABLES)[number];

export const DEFAULT_LOYALTY_PROVIDER_VARIABLES: Record<LoyaltyTemplateKey, string[]> = {
  loyalty_welcome: [
    'client_name',
    'business_name',
    'program_name',
    'balance',
    'target',
    'unit',
    'reward_title',
  ],
  loyalty_reward_ready: [
    'client_name',
    'business_name',
    'program_name',
    'reward_title',
    'expires_date',
  ],
  loyalty_reward_expiring: [
    'client_name',
    'business_name',
    'reward_title',
    'expires_date',
  ],
};

type TemplateSeed = { key: LoyaltyTemplateKey; locale: Locale; body: string };

export const DEFAULT_LOYALTY_TEMPLATES: readonly TemplateSeed[] = [
  {
    key: 'loyalty_welcome',
    locale: 'fr',
    body:
      'Bonjour {{client_name}}, bienvenue chez {{business_name}} ! Votre carte {{program_name}} est active : {{balance}}/{{target}} tampons. Chaque visite vous rapproche de votre récompense : {{reward_title}}. Suivez votre carte ici : {{card_url}}',
  },
  {
    key: 'loyalty_welcome',
    locale: 'ar-TN',
    body:
      'مرحبا {{client_name}}، أهلاً بك في {{business_name}}! بطاقة {{program_name}} مفعّلة: {{balance}}/{{target}} ختمات. كل زيارة تقرّبك من مكافأتك: {{reward_title}}. تابع بطاقتك من هنا: {{card_url}}',
  },
  {
    key: 'loyalty_welcome',
    locale: 'en',
    body:
      'Hello {{client_name}}, welcome to {{business_name}}! Your {{program_name}} card is active: {{balance}}/{{target}} stamps. Every visit brings you closer to your reward: {{reward_title}}. Track your card here: {{card_url}}',
  },
  {
    key: 'loyalty_reward_ready',
    locale: 'fr',
    body:
      'Bravo {{client_name}} ! Votre récompense « {{reward_title}} » chez {{business_name}} est débloquée. Présentez votre carte avant le {{expires_date}} pour en profiter : {{card_url}}',
  },
  {
    key: 'loyalty_reward_ready',
    locale: 'ar-TN',
    body:
      'مبروك {{client_name}}! مكافأتك « {{reward_title}} » في {{business_name}} أصبحت متاحة. اعرض بطاقتك قبل {{expires_date}} للاستفادة منها: {{card_url}}',
  },
  {
    key: 'loyalty_reward_ready',
    locale: 'en',
    body:
      'Congratulations {{client_name}}! Your reward "{{reward_title}}" at {{business_name}} is unlocked. Show your card before {{expires_date}} to enjoy it: {{card_url}}',
  },
  {
    key: 'loyalty_reward_expiring',
    locale: 'fr',
    body:
      'Bonjour {{client_name}}, votre récompense « {{reward_title}} » chez {{business_name}} expire bientôt ({{expires_date}}). Présentez votre carte pour en profiter : {{card_url}}',
  },
  {
    key: 'loyalty_reward_expiring',
    locale: 'ar-TN',
    body:
      'مرحبا {{client_name}}، مكافأتك « {{reward_title}} » في {{business_name}} تنتهي قريباً ({{expires_date}}). اعرض بطاقتك للاستفادة منها: {{card_url}}',
  },
  {
    key: 'loyalty_reward_expiring',
    locale: 'en',
    body:
      'Hello {{client_name}}, your reward "{{reward_title}}" at {{business_name}} is expiring soon ({{expires_date}}). Show your card to enjoy it: {{card_url}}',
  },
];

function isLoyaltyTemplateKey(value: string): value is LoyaltyTemplateKey {
  return (LOYALTY_TEMPLATE_KEYS as readonly string[]).includes(value);
}

export function getLoyaltyTemplateKey(value: string): LoyaltyTemplateKey | null {
  return isLoyaltyTemplateKey(value) ? value : null;
}

export function defaultTemplateBody(key: LoyaltyTemplateKey, locale: Locale): string {
  return (
    DEFAULT_LOYALTY_TEMPLATES.find((item) => item.key === key && item.locale === locale)?.body ??
    DEFAULT_LOYALTY_TEMPLATES.find((item) => item.key === key && item.locale === 'fr')?.body ??
    ''
  );
}

/**
 * Seeds the nine default loyalty WhatsApp templates (3 keys x 3 locales) for a
 * tenant. Idempotent and additive: existing edited rows are never overwritten.
 */
export async function ensureLoyaltyProvisioned(env: Env, businessId: string): Promise<void> {
  const now = new Date().toISOString();

  // Create the default active program on first tenant access so a merchant can
  // print a QR poster immediately without a separate "create program" step.
  const existingProgram = await env.DB.prepare(
    `SELECT business_id FROM loyalty_programs WHERE business_id = ? LIMIT 1`,
  )
    .bind(businessId)
    .first<{ business_id: string }>();
  if (!existingProgram) {
    const business = await env.DB.prepare(
      `SELECT name FROM businesses WHERE id = ? LIMIT 1`,
    )
      .bind(businessId)
      .first<{ name: string }>();
    if (business) {
      const theme = themePreset('classic');
      await env.DB.prepare(
        `INSERT OR IGNORE INTO loyalty_programs (
           business_id, name, description, mode, target_stamps, welcome_stamp,
           credit_limit, credit_period, reward_title, reward_description,
           reward_expiry_days, redemption_ttl_minutes, theme_key, primary_color,
           accent_color, stamp_icon, retention_service_id, active,
           updated_by_user_id, created_at, updated_at
         ) VALUES (?, ?, ?, 'stamps', 8, 0, 1, 'day', ?, ?, 30, 10, ?, ?, ?, ?, NULL, 1, NULL, ?, ?)`,
      )
        .bind(
          businessId,
          defaultProgramName(business.name),
          'Cumulez des tampons à chaque visite et profitez de votre récompense.',
          DEFAULT_REWARD_TITLE,
          DEFAULT_REWARD_DESCRIPTION,
          theme.key,
          theme.primaryColor,
          theme.accentColor,
          theme.defaultStampIcon,
          now,
          now,
        )
        .run();
    }
  }

  const existing = await env.DB.prepare(
    `SELECT key, locale FROM retention_templates
     WHERE business_id = ? AND key IN ('loyalty_welcome', 'loyalty_reward_ready', 'loyalty_reward_expiring')
       AND channel = 'manual_whatsapp' AND active = 1`,
  )
    .bind(businessId)
    .all<{ key: string; locale: string }>();

  if ((existing.results ?? []).length >= DEFAULT_LOYALTY_TEMPLATES.length) return;

  const present = new Set(
    (existing.results ?? []).map((row) => `${row.key}:${row.locale}`),
  );
  const statements: D1PreparedStatement[] = [];

  for (const template of DEFAULT_LOYALTY_TEMPLATES) {
    if (present.has(`${template.key}:${template.locale}`)) continue;
    statements.push(
      env.DB.prepare(
        `INSERT OR IGNORE INTO retention_templates (
           id, business_id, key, channel, locale, variant_key, body, subject,
           provider_template_name, provider_template_locale, provider_variables,
           status, version, active, created_by_user_id, created_at, updated_at
         ) VALUES (?, ?, ?, 'manual_whatsapp', ?, 'A', ?, NULL, NULL, NULL, ?, 'active', 1, 1, NULL, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        businessId,
        template.key,
        template.locale,
        template.body,
        JSON.stringify(DEFAULT_LOYALTY_PROVIDER_VARIABLES[template.key]),
        now,
        now,
      ),
    );
  }

  if (statements.length > 0) await env.DB.batch(statements);
}

export async function loadProgramRow(env: Env, businessId: string): Promise<ProgramRow | null> {
  return env.DB.prepare(`SELECT * FROM loyalty_programs WHERE business_id = ? LIMIT 1`)
    .bind(businessId)
    .first<ProgramRow>();
}
