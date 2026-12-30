import {
  addDays,
  formatLocalDate,
  localMidnightToUtc,
} from '../../retention/domain/dates';
import type { CreditPeriod } from '../data/types';

/**
 * Returns the identifier of the credit period containing `now` in the
 * business timezone. Weeks start on Monday and months are calendar months,
 * matching the merchant-facing wording "N tampons par jour / semaine / mois".
 */
export function periodKeyFor(
  now: Date | number | string,
  timeZone: string,
  period: CreditPeriod,
): string {
  const localDate = formatLocalDate(now, timeZone);
  if (period === 'day') return `day:${localDate}`;
  if (period === 'month') return `month:${localDate.slice(0, 7)}`;
  return `week:${weekStartDate(localDate)}`;
}

export function weekStartDate(localDate: string): string {
  const [year, month, day] = localDate.split('-').map(Number);
  const weekday = new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1)).getUTCDay();
  const daysSinceMonday = (weekday + 6) % 7;
  return addDays(localDate, -daysSinceMonday);
}

/** First local calendar date of the period following the one containing `now`. */
export function nextPeriodLocalDate(
  now: Date | number | string,
  timeZone: string,
  period: CreditPeriod,
): string {
  const localDate = formatLocalDate(now, timeZone);
  if (period === 'day') return addDays(localDate, 1);
  if (period === 'month') {
    const [year, month] = localDate.split('-').map(Number);
    const nextYear = (month ?? 1) === 12 ? (year ?? 0) + 1 : (year ?? 0);
    const nextMonth = (month ?? 1) === 12 ? 1 : (month ?? 1) + 1;
    return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-01`;
  }
  return addDays(weekStartDate(localDate), 7);
}

/** UTC ISO instant at which the next credit period begins in the business timezone. */
export function nextCreditAtIso(
  now: Date | number | string,
  timeZone: string,
  period: CreditPeriod,
): string {
  return localMidnightToUtc(nextPeriodLocalDate(now, timeZone, period), timeZone).toISOString();
}

export function creditPeriodLabel(period: CreditPeriod): string {
  if (period === 'week') return 'week';
  if (period === 'month') return 'month';
  return 'day';
}
