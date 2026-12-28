import type { UiLocale, VisitAttribution } from './types';

export const MILLIMES_PER_DINAR = 1000;

export const KNOWN_REASONS = [
  'returned_before_reminder',
  'return_after_window',
  'service_archived',
  'opted_out',
  'visit_voided',
  'manual_skip',
  'do_not_contact',
  'expired',
  'not_due_yet',
  'cooldown',
  'duplicate_visit',
  'visit_updated',
  'customer_archived',
] as const;
export type KnownReason = (typeof KNOWN_REASONS)[number];

function intlLocale(locale: UiLocale): string {
  return locale === 'fr' ? 'fr-TN' : 'en-GB';
}

/**
 * Parses a decimal TND amount typed by a merchant ("12", "12,5", "12.500")
 * into integer millimes without floating point arithmetic. Returns null for
 * blank, negative, non-numeric or more-than-3-decimal input.
 */
export function parseTndToMillimes(raw: string): number | null {
  const cleaned = raw.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (!cleaned) return null;
  const match = /^(\d*)(?:\.(\d{1,3}))?$/.exec(cleaned);
  if (!match) return null;
  const intPart = match[1] ?? '';
  const decPart = match[2] ?? '';
  if (!intPart && !decPart) return null;
  // Keep well within Number.MAX_SAFE_INTEGER once multiplied by 1000.
  if (intPart.length > 9) return null;
  const whole = intPart ? Number(intPart) : 0;
  const millimes = Number((decPart + '000').slice(0, 3));
  const total = whole * MILLIMES_PER_DINAR + millimes;
  return Number.isSafeInteger(total) ? total : null;
}

/** Integer millimes -> localized TND currency text (fr-TN / en-GB, TND). */
export function formatTnd(millimes: number | null | undefined, locale: UiLocale): string {
  const safe = typeof millimes === 'number' && Number.isFinite(millimes) ? millimes : 0;
  const fractionDigits = Math.abs(safe) % MILLIMES_PER_DINAR === 0 ? 0 : 3;
  try {
    return new Intl.NumberFormat(locale === 'fr' ? 'fr-TN' : 'en-TN', {
      style: 'currency',
      currency: 'TND',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: 3,
    }).format(safe / MILLIMES_PER_DINAR);
  } catch {
    return `${(safe / MILLIMES_PER_DINAR).toFixed(fractionDigits)} TND`;
  }
}

/**
 * Recovery rate as a percentage. The API may send a 0..1 ratio (preferred)
 * or an already-scaled percentage; both are rendered consistently.
 */
export function formatRatePercent(value: number | null | undefined, locale: UiLocale): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const ratio = value > 1 ? value / 100 : value;
  const clamped = Math.max(0, Math.min(1, ratio));
  try {
    return new Intl.NumberFormat(intlLocale(locale), {
      style: 'percent',
      maximumFractionDigits: 0,
    }).format(clamped);
  } catch {
    return `${Math.round(clamped * 100)}%`;
  }
}

function parseLocalDateParts(value: string): [number, number, number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isLocalDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Formats a business-local YYYY-MM-DD date without any timezone shift. */
export function formatDate(value: string | null | undefined, locale: UiLocale): string {
  if (!value) return '—';
  const parts = parseLocalDateParts(value);
  const date = parts ? new Date(parts[0], parts[1] - 1, parts[2]) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(intlLocale(locale), {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return value;
  }
}

/** Formats an ISO timestamp (or local date) for compact table display. */
export function formatDateTime(value: string | null | undefined, locale: UiLocale): string {
  if (!value) return '—';
  if (isLocalDateString(value)) return formatDate(value, locale);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(intlLocale(locale), {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return value;
  }
}

/** Formats either a YYYY-MM-DD local date or an ISO timestamp. */
export function formatAnyDate(value: string | null | undefined, locale: UiLocale): string {
  if (!value) return '—';
  return isLocalDateString(value) ? formatDate(value, locale) : formatDateTime(value, locale);
}

export function toLocalDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayLocalDate(): string {
  return toLocalDateString(new Date());
}

export function addDays(localDate: string, days: number): string {
  const parts = parseLocalDateParts(localDate);
  if (!parts) return localDate;
  const date = new Date(parts[0], parts[1] - 1, parts[2] + days);
  return toLocalDateString(date);
}

/** Minutes since midnight -> "HH:MM" (supports 1440 -> "24:00"). */
export function formatMinutes(minute: number): string {
  const safe = Math.max(0, Math.min(1440, Math.round(minute)));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Value for an <input type="time"> (1440 cannot be represented, so 23:59). */
export function minutesToTimeInput(minute: number): string {
  const safe = Math.max(0, Math.min(1440, Math.round(minute)));
  if (safe >= 1440) return '23:59';
  return formatMinutes(safe);
}

/** Parses "HH:MM" from a time input into minutes since midnight. */
export function timeInputToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h === 24 && m === 0) return 1440;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/** Strips formatting characters from a phone number, keeping a leading "+". */
export function cleanPhone(raw: string): string {
  const trimmed = raw.trim();
  const plus = trimmed.startsWith('+') ? '+' : '';
  return plus + trimmed.replace(/\D/g, '');
}

/** Plausibility check only; the backend remains the source of truth. */
export function isPlausiblePhone(raw: string): boolean {
  const cleaned = cleanPhone(raw);
  const digits = cleaned.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export function newRequestId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Case/accent-insensitive text folding for client-side search. */
export function foldText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Extracts the recovered amount from the visit attribution payload. */
export function attributionAmount(attribution: VisitAttribution | null | undefined): number | null {
  if (!attribution) return null;
  const candidates = [
    attribution.recoveredAmountMillimes,
    attribution.amountMillimes,
    (attribution as { recoveredMillimes?: unknown }).recoveredMillimes,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
  }
  return null;
}

export function cancelledCyclesCount(value: number | unknown[] | null | undefined): number {
  if (Array.isArray(value)) return value.length;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
