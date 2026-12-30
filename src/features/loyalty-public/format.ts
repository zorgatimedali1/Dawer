import type { LoyaltyLocale, Palette, PublicProgram } from './types';

export const FALLBACK_PALETTE: Palette = {
  primary: '#0F766E',
  accent: '#F59E0B',
  background: '#F8F5EF',
  textColor: '#1F2937',
  mutedColor: '#6B7280',
  stampIcon: 'star',
};

export function resolvePalette(program: PublicProgram | null | undefined): Palette {
  if (!program) return FALLBACK_PALETTE;
  const theme = program.theme;
  return {
    primary: program.primaryColor || theme?.primaryColor || FALLBACK_PALETTE.primary,
    accent: program.accentColor || theme?.accentColor || FALLBACK_PALETTE.accent,
    background: theme?.background || FALLBACK_PALETTE.background,
    textColor: theme?.textColor || FALLBACK_PALETTE.textColor,
    mutedColor: theme?.mutedColor || FALLBACK_PALETTE.mutedColor,
    stampIcon: program.stampIcon || theme?.defaultStampIcon || FALLBACK_PALETTE.stampIcon,
  };
}

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match?.[1]) return null;
  const value = match[1];
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

export function withAlpha(hex: string, alpha: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const [r, g, b] = rgb;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** Picks a readable foreground (near-black or white) for a coloured surface. */
export function readableInk(hex: string): string {
  const rgb = parseHex(hex);
  if (!rgb) return '#FFFFFF';
  const [r, g, b] = rgb;
  const luminance =
    0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
  return luminance > 0.36 ? '#111827' : '#FFFFFF';
}

const INTL_LOCALES: Record<LoyaltyLocale, string> = {
  fr: 'fr-FR',
  en: 'en-GB',
  'ar-TN': 'ar-TN',
};

export function formatDateTime(iso: string | null | undefined, locale: LoyaltyLocale): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(INTL_LOCALES[locale], {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function formatRedemptionCode(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

export function secondsUntil(iso: string, nowMs: number = Date.now()): number {
  const target = Date.parse(iso);
  if (Number.isNaN(target)) return 0;
  return Math.max(0, Math.ceil((target - nowMs) / 1000));
}

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.charAt(0) ?? '';
  const second = parts.length > 1 ? (parts[1]?.charAt(0) ?? '') : '';
  return `${first}${second}`.toUpperCase() || '?';
}

export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16) | 0;
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}
