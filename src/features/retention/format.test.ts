import { describe, expect, it } from 'vitest';
import {
  addDays,
  cancelledCyclesCount,
  cleanPhone,
  foldText,
  formatDate,
  formatMinutes,
  formatRatePercent,
  formatTnd,
  isPlausiblePhone,
  minutesToTimeInput,
  parseTndToMillimes,
  timeInputToMinutes,
  attributionAmount,
} from './format';

describe('parseTndToMillimes', () => {
  it('accepts whole dinars, comma and dot decimals with up to 3 places', () => {
    expect(parseTndToMillimes('25')).toBe(25_000);
    expect(parseTndToMillimes('25,5')).toBe(25_500);
    expect(parseTndToMillimes('25.500')).toBe(25_500);
    expect(parseTndToMillimes('12,345')).toBe(12_345);
    expect(parseTndToMillimes(' 1 200,050 ')).toBe(1_200_050);
    expect(parseTndToMillimes('0')).toBe(0);
    expect(parseTndToMillimes(',5')).toBe(500);
  });

  it('rejects blank, negative, malformed and over-precise input', () => {
    expect(parseTndToMillimes('')).toBeNull();
    expect(parseTndToMillimes('   ')).toBeNull();
    expect(parseTndToMillimes('-1')).toBeNull();
    expect(parseTndToMillimes('25,5555')).toBeNull();
    expect(parseTndToMillimes('abc')).toBeNull();
    expect(parseTndToMillimes('1.2.3')).toBeNull();
    expect(parseTndToMillimes('.')).toBeNull();
  });
});

describe('TND formatting', () => {
  it('formats whole dinars and millimes localized', () => {
    const whole = formatTnd(12_000, 'fr');
    expect(whole).toContain('12');
    expect(whole).toMatch(/DT/);
    expect(whole).not.toContain('000');
    const fractional = formatTnd(12_500, 'fr');
    expect(fractional).toContain('12');
    expect(fractional).toContain('500');
    expect(formatTnd(12_500, 'en')).toContain('TND');
    expect(formatTnd(12_500, 'en')).toContain('12.5');
    expect(formatTnd(0, 'fr')).toMatch(/0.*DT|DT.*0/);
    expect(formatTnd(null, 'fr')).toMatch(/DT/);
  });

  it('formats rates from ratio or scaled percentage', () => {
    expect(formatRatePercent(0.42, 'fr').replace(/\u00a0/g, ' ')).toBe('42 %');
    expect(formatRatePercent(42, 'en')).toBe('42%');
    expect(formatRatePercent(0, 'en')).toBe('0%');
    expect(formatRatePercent(1, 'en')).toBe('100%');
    expect(formatRatePercent(undefined, 'en')).toBe('—');
  });
});

describe('date and time helpers', () => {
  it('formats local dates without timezone shift', () => {
    expect(formatDate('2026-12-27', 'fr')).toMatch(/27/);
    expect(formatDate('2026-12-27', 'fr')).toMatch(/2026/);
    expect(formatDate('2026-12-27', 'fr')).toMatch(/déc/i);
    expect(formatDate('2026-12-27', 'en')).toContain('27 Dec 2026');
    expect(formatDate('', 'en')).toBe('—');
  });

  it('adds days across month boundaries', () => {
    expect(addDays('2026-12-27', 21)).toBe('2027-01-17');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('maps minutes to time inputs including the 1440 edge', () => {
    expect(formatMinutes(540)).toBe('09:00');
    expect(formatMinutes(1440)).toBe('24:00');
    expect(minutesToTimeInput(1440)).toBe('23:59');
    expect(minutesToTimeInput(1140)).toBe('19:00');
    expect(timeInputToMinutes('09:00')).toBe(540);
    expect(timeInputToMinutes('23:59')).toBe(1439);
    expect(timeInputToMinutes('24:00')).toBe(1440);
    expect(timeInputToMinutes('')).toBeNull();
    expect(timeInputToMinutes('25:00')).toBeNull();
    expect(timeInputToMinutes('09:75')).toBeNull();
  });
});

describe('phone and text helpers', () => {
  it('cleans and plausibility-checks phone numbers', () => {
    expect(cleanPhone(' +216 12-345-678 ')).toBe('+21612345678');
    expect(cleanPhone('12 345 678')).toBe('12345678');
    expect(isPlausiblePhone('+216 12 345 678')).toBe(true);
    expect(isPlausiblePhone('12 345 678')).toBe(true);
    expect(isPlausiblePhone('123')).toBe(false);
    expect(isPlausiblePhone('1234567890123456')).toBe(false);
  });

  it('folds accents and case for search', () => {
    expect(foldText('  Amira BEN ALÎ  ')).toBe('amira ben ali');
  });
});

describe('defensive payload helpers', () => {
  it('extracts attribution amounts from several candidate keys', () => {
    expect(attributionAmount({ recoveredAmountMillimes: 4500 })).toBe(4500);
    expect(attributionAmount({ amountMillimes: 3200 })).toBe(3200);
    expect(attributionAmount({})).toBeNull();
    expect(attributionAmount(null)).toBeNull();
  });

  it('counts cancelled cycles from either number or array', () => {
    expect(cancelledCyclesCount(3)).toBe(3);
    expect(cancelledCyclesCount([1, 2])).toBe(2);
    expect(cancelledCyclesCount(null)).toBe(0);
  });
});
