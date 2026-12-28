/**
 * Calendar-date helpers for the retention module.
 *
 * Cycle dates are stored as date-only `YYYY-MM-DD` strings in the tenant's
 * timezone. All arithmetic on those strings happens on UTC midnights so the
 * server's local timezone can never introduce a one-day drift. When a real
 * UTC instant is needed (KPI periods, "today"), we resolve the tenant's IANA
 * timezone explicitly with Intl.
 */

export const DEFAULT_TIMEZONE = 'Africa/Tunis';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

type DateParts = { year: number; month: number; day: number };

export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!value || value.length > 100) return false;
  if (value !== value.trim()) return false;
  // Reject raw offsets and numeric abbreviations: those are not IANA zones.
  if (/^[+-]/.test(value)) return false;
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function partsFromUtcDate(date: Date): DateParts {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function parseLocalDateParts(date: string): DateParts {
  const match = DATE_RE.exec(date);
  if (!match) {
    throw new Error(`Invalid date string: ${date}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`Invalid date string: ${date}`);
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  check.setUTCFullYear(year);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid date string: ${date}`);
  }
  return { year, month, day };
}

export function isValidLocalDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!DATE_RE.test(value)) return false;
  try {
    parseLocalDateParts(value);
    return true;
  } catch {
    return false;
  }
}

export function formatUtcDateParts(parts: DateParts): string {
  return `${pad(parts.year, 4)}-${pad(parts.month, 2)}-${pad(parts.day, 2)}`;
}

/** Local calendar date (`YYYY-MM-DD`) for an instant in an IANA timezone. */
export function formatLocalDate(input: Date | number | string, timeZone: string): string {
  const date = input instanceof Date ? input : new Date(input);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return `${values.year}-${values.month}-${values.day}`;
}

/** Calendar-day arithmetic on a `YYYY-MM-DD` string (no timestamp drift). */
export function addDays(date: string, days: number): string {
  const parts = parseLocalDateParts(date);
  const base = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  base.setUTCFullYear(parts.year);
  const shifted = new Date(base.getTime() + days * 86_400_000);
  return formatUtcDateParts(partsFromUtcDate(shifted));
}

/** Signed calendar-day difference (`to - from`) between two local dates. */
export function diffDays(from: string, to: string): number {
  const a = parseLocalDateParts(from);
  const b = parseLocalDateParts(to);
  const aMs = Date.UTC(a.year, a.month - 1, a.day);
  const bMs = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((bMs - aMs) / 86_400_000);
}

function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  const hour = values.hour === '24' ? 0 : Number(values.hour);
  const asUtc = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    hour,
    Number(values.minute),
    Number(values.second),
  );
  // Drop milliseconds: the formatted wall clock has second precision.
  const truncated = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - truncated;
}

/**
 * UTC instant corresponding to a wall-clock time on `date` in `timeZone`.
 * Offset resolution is iterative so DST transitions settle on the offset in
 * force at that instant. For a nonexistent spring-forward time this lands on
 * the first valid instant after the gap (the offset after the transition).
 */
export function localWallTimeToUtc(
  date: string,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const parts = parseLocalDateParts(date);
  const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, 0, 0);
  let instant = wallAsUtc - timeZoneOffsetMs(new Date(wallAsUtc), timeZone);
  for (let i = 0; i < 3; i += 1) {
    const next = wallAsUtc - timeZoneOffsetMs(new Date(instant), timeZone);
    if (next === instant) break;
    instant = next;
  }
  return new Date(instant);
}

/**
 * UTC instant corresponding to local midnight at the start of `date` in
 * `timeZone`.
 */
export function localMidnightToUtc(date: string, timeZone: string): Date {
  return localWallTimeToUtc(date, 0, 0, timeZone);
}

export function todayInTimezone(timeZone: string, now: Date = new Date()): string {
  return formatLocalDate(now, timeZone);
}

export function addUtcDaysToIso(nowMs: number, days: number): string {
  return new Date(nowMs + days * 86_400_000).toISOString();
}
