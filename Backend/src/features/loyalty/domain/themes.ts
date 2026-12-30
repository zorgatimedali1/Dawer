import type { StampIcon, ThemeKey, ThemePreset } from '../data/types';

export const THEME_KEYS: readonly ThemeKey[] = [
  'classic',
  'minimal',
  'nature',
  'luxe',
  'tunisian',
] as const;

export const STAMP_ICONS: readonly StampIcon[] = [
  'star',
  'heart',
  'coffee',
  'gift',
  'flower',
  'crown',
] as const;

export const THEME_PRESETS: readonly ThemePreset[] = [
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
] as const;

export function isThemeKey(value: unknown): value is ThemeKey {
  return typeof value === 'string' && (THEME_KEYS as readonly string[]).includes(value);
}

export function isStampIcon(value: unknown): value is StampIcon {
  return typeof value === 'string' && (STAMP_ICONS as readonly string[]).includes(value);
}

export function themePreset(key: string | null | undefined): ThemePreset {
  return THEME_PRESETS.find((preset) => preset.key === key) ?? THEME_PRESETS[0]!;
}

export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
