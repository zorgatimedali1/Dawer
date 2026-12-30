import type {
  ContentLocale,
  CreditPeriod,
  DesignData,
  PosterTemplateInfo,
  StampIconKey,
  TemplateKey,
  ThemeKey,
} from './types';

export const CONTENT_LOCALES: readonly ContentLocale[] = ['fr', 'ar-TN', 'en'];
export const CREDIT_PERIODS: readonly CreditPeriod[] = ['day', 'week', 'month'];
export const TEMPLATE_KEYS: readonly TemplateKey[] = [
  'loyalty_welcome',
  'loyalty_reward_ready',
  'loyalty_reward_expiring',
];
export const STAMP_ICON_KEYS: readonly StampIconKey[] = [
  'star',
  'heart',
  'coffee',
  'gift',
  'flower',
  'crown',
];
export const THEME_KEYS: readonly ThemeKey[] = [
  'classic',
  'minimal',
  'nature',
  'luxe',
  'tunisian',
];

export const TEMPLATE_VARIABLES = [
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

export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];

export const FALLBACK_POSTER_TEMPLATES: readonly PosterTemplateInfo[] = [
  { key: 'counter_standee_a5', label: 'Chevalet comptoir A5', width: 148, height: 210, unit: 'mm' },
  { key: 'table_tent_a5', label: 'Chevalet de table A5', width: 148, height: 210, unit: 'mm' },
  { key: 'round_sticker', label: 'Sticker vitrine rond 100 mm', width: 100, height: 100, unit: 'mm' },
  { key: 'social_square', label: 'Post carré 1080 × 1080', width: 1080, height: 1080, unit: 'px' },
];

export const FALLBACK_DESIGN: DesignData = {
  themes: [
    {
      key: 'classic',
      label: 'Classic',
      description: 'Teal and warm gold, timeless loyalty card.',
      primaryColor: '#0F766E',
      accentColor: '#F59E0B',
      background: '#F0FDFA',
      textColor: '#134E4A',
      mutedColor: '#5F8F8A',
      defaultStampIcon: 'star',
    },
    {
      key: 'minimal',
      label: 'Minimal',
      description: 'Clean monochrome with generous whitespace.',
      primaryColor: '#111827',
      accentColor: '#6B7280',
      background: '#FFFFFF',
      textColor: '#111827',
      mutedColor: '#6B7280',
      defaultStampIcon: 'heart',
    },
    {
      key: 'nature',
      label: 'Nature',
      description: 'Fresh forest greens and soft botanical warmth.',
      primaryColor: '#166534',
      accentColor: '#CA8A04',
      background: '#F0FDF4',
      textColor: '#14532D',
      mutedColor: '#5B8062',
      defaultStampIcon: 'flower',
    },
    {
      key: 'luxe',
      label: 'Luxe',
      description: 'Deep indigo and gold for premium rewards.',
      primaryColor: '#1E1B4B',
      accentColor: '#D4AF37',
      background: '#FAF5FF',
      textColor: '#1E1B4B',
      mutedColor: '#786C9A',
      defaultStampIcon: 'crown',
    },
    {
      key: 'tunisian',
      label: 'Tunisian',
      description: 'Warm red and deep blue inspired by Tunisian tiles.',
      primaryColor: '#B91C1C',
      accentColor: '#1D4ED8',
      background: '#FEF2F2',
      textColor: '#7F1D1D',
      mutedColor: '#9A6A6A',
      defaultStampIcon: 'coffee',
    },
  ],
  stampIcons: [...STAMP_ICON_KEYS],
  posterTemplates: [...FALLBACK_POSTER_TEMPLATES],
  locales: [...CONTENT_LOCALES],
};

export function isTemplateKey(value: string): value is TemplateKey {
  return (TEMPLATE_KEYS as readonly string[]).includes(value);
}

export function isContentLocale(value: string): value is ContentLocale {
  return (CONTENT_LOCALES as readonly string[]).includes(value);
}

export function isThemeKey(value: string): value is ThemeKey {
  return (THEME_KEYS as readonly string[]).includes(value);
}

export function isStampIconKey(value: string): value is StampIconKey {
  return (STAMP_ICON_KEYS as readonly string[]).includes(value);
}

export function isCreditPeriod(value: string): value is CreditPeriod {
  return (CREDIT_PERIODS as readonly string[]).includes(value);
}

export function normalizeDesign(data: DesignData | null | undefined): DesignData {
  if (!data) return FALLBACK_DESIGN;
  return {
    themes: Array.isArray(data.themes) && data.themes.length > 0 ? data.themes : FALLBACK_DESIGN.themes,
    stampIcons:
      Array.isArray(data.stampIcons) && data.stampIcons.length > 0
        ? data.stampIcons
        : FALLBACK_DESIGN.stampIcons,
    posterTemplates:
      Array.isArray(data.posterTemplates) && data.posterTemplates.length > 0
        ? data.posterTemplates
        : FALLBACK_DESIGN.posterTemplates,
    locales: Array.isArray(data.locales) && data.locales.length > 0 ? data.locales : FALLBACK_DESIGN.locales,
  };
}
