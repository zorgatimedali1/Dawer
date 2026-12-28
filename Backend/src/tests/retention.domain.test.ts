import { describe, expect, it } from 'vitest';
import {
  addDays,
  addUtcDaysToIso,
  diffDays,
  formatLocalDate,
  isValidLocalDate,
  isValidTimezone,
  localMidnightToUtc,
} from '../features/retention/domain/dates';
import { buildWhatsAppUrl, normalizeRetentionPhone, waMeNumber } from '../features/retention/domain/phone';
import {
  DEFAULT_TEMPLATE_BODIES,
  renderTemplate,
  resolveTemplateForLocales,
} from '../features/retention/domain/templates';
import { computeBlocker, computeDueState } from '../features/retention/domain/cycles';
import type { TemplateRow } from '../features/retention/data/types';

describe('retention domain: phone normalization', () => {
  it('normalizes local and international Tunisian mobile forms', () => {
    expect(normalizeRetentionPhone('22123456')).toBe('+21622123456');
    expect(normalizeRetentionPhone('  22123456  ')).toBe('+21622123456');
    expect(normalizeRetentionPhone('022123456')).toBe('+21622123456');
    expect(normalizeRetentionPhone('21622123456')).toBe('+21622123456');
    expect(normalizeRetentionPhone('0021622123456')).toBe('+21622123456');
    expect(normalizeRetentionPhone('+21622123456')).toBe('+21622123456');
    expect(normalizeRetentionPhone('+33612345678')).toBe('+33612345678');
    expect(normalizeRetentionPhone('+14155552671')).toBe('+14155552671');
  });

  it('rejects malformed or ambiguous numbers', () => {
    expect(normalizeRetentionPhone('')).toBeNull();
    expect(normalizeRetentionPhone('   ')).toBeNull();
    expect(normalizeRetentionPhone(null)).toBeNull();
    expect(normalizeRetentionPhone(22123456)).toBeNull();
    expect(normalizeRetentionPhone('2212345')).toBeNull();
    expect(normalizeRetentionPhone('221234567')).toBeNull();
    expect(normalizeRetentionPhone('22 123 456')).toBeNull();
    expect(normalizeRetentionPhone('+216 22 123 456')).toBeNull();
    expect(normalizeRetentionPhone('22123456x')).toBeNull();
    expect(normalizeRetentionPhone('+21622123456 ext 2')).toBeNull();
    expect(normalizeRetentionPhone('012345678')).toBeNull();
    expect(normalizeRetentionPhone('+012345678')).toBeNull();
    expect(normalizeRetentionPhone('00216012345678')).toBeNull();
    expect(normalizeRetentionPhone('+1234567')).toBeNull();
    expect(normalizeRetentionPhone('+1234567890123456')).toBeNull();
    expect(normalizeRetentionPhone('00216221234')).toBeNull();
  });

  it('builds wa.me URLs without a leading plus', () => {
    expect(waMeNumber('+21622123456')).toBe('21622123456');
    expect(buildWhatsAppUrl('+21622123456', 'Bonjour & bienvenue')).toBe(
      'https://wa.me/21622123456?text=Bonjour%20%26%20bienvenue',
    );
  });
});

describe('retention domain: dates and timezones', () => {
  it('adds calendar days without drift', () => {
    expect(addDays('2026-03-10', 21)).toBe('2026-03-31');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-31', -21)).toBe('2026-03-10');
    expect(diffDays('2026-03-10', '2026-03-31')).toBe(21);
    expect(diffDays('2026-03-31', '2026-03-10')).toBe(-21);
  });

  it('validates local dates and IANA timezones', () => {
    expect(isValidLocalDate('2026-03-10')).toBe(true);
    expect(isValidLocalDate('2026-02-30')).toBe(false);
    expect(isValidLocalDate('2026-13-01')).toBe(false);
    expect(isValidLocalDate('2026-3-1')).toBe(false);
    expect(isValidLocalDate('not-a-date')).toBe(false);
    expect(isValidLocalDate(20260310)).toBe(false);

    expect(isValidTimezone('Europe/Paris')).toBe(true);
    expect(isValidTimezone('Africa/Tunis')).toBe(true);
    expect(isValidTimezone('America/New_York')).toBe(true);
    expect(isValidTimezone('UTC')).toBe(true);
    expect(isValidTimezone('+01:00')).toBe(false);
    expect(isValidTimezone('-05:00')).toBe(false);
    expect(isValidTimezone('Invalid/Zone')).toBe(false);
    expect(isValidTimezone('')).toBe(false);
    expect(isValidTimezone(' Paris ')).toBe(false);
    expect(isValidTimezone(null)).toBe(false);
  });

  it('formats local dates across UTC day boundaries', () => {
    expect(formatLocalDate('2026-03-10T23:30:00Z', 'Africa/Tunis')).toBe('2026-03-11');
    expect(formatLocalDate('2026-03-10T22:59:59Z', 'Africa/Tunis')).toBe('2026-03-10');
    expect(formatLocalDate('2026-03-10T23:30:00Z', 'Europe/Paris')).toBe('2026-03-11');
    expect(formatLocalDate('2026-07-01T22:00:00Z', 'Europe/Paris')).toBe('2026-07-02');
    expect(formatLocalDate('2026-03-10T10:00:00Z', 'UTC')).toBe('2026-03-10');
  });

  it('resolves local midnight to UTC, including DST transitions', () => {
    expect(localMidnightToUtc('2026-03-10', 'UTC').toISOString()).toBe('2026-03-10T00:00:00.000Z');
    expect(localMidnightToUtc('2026-03-10', 'Africa/Tunis').toISOString()).toBe(
      '2026-03-09T23:00:00.000Z',
    );
    // Europe/Paris: winter CET (+1) until 2026-03-29 02:00 local.
    expect(localMidnightToUtc('2026-03-10', 'Europe/Paris').toISOString()).toBe(
      '2026-03-09T23:00:00.000Z',
    );
    expect(localMidnightToUtc('2026-03-29', 'Europe/Paris').toISOString()).toBe(
      '2026-03-28T23:00:00.000Z',
    );
    // After spring-forward the offset is CEST (+2).
    expect(localMidnightToUtc('2026-03-30', 'Europe/Paris').toISOString()).toBe(
      '2026-03-29T22:00:00.000Z',
    );
    // DST ends 2026-10-25 03:00 local -> 02:00; midnight is still CEST (+2).
    expect(localMidnightToUtc('2026-10-25', 'Europe/Paris').toISOString()).toBe(
      '2026-10-24T22:00:00.000Z',
    );
    expect(localMidnightToUtc('2026-10-26', 'Europe/Paris').toISOString()).toBe(
      '2026-10-25T23:00:00.000Z',
    );
    expect(addUtcDaysToIso(Date.parse('2026-03-10T10:00:00.000Z'), 7)).toBe(
      '2026-03-17T10:00:00.000Z',
    );
  });
});

describe('retention domain: templates', () => {
  it('renders known placeholders and reports unknown ones once', () => {
    const rendered = renderTemplate(
      'Hi {{client_name}}, {{ service_name }} at {{business_name}} due {{due_date}}. {{unknown_name}} {{unknown_name}}',
      {
        client_name: 'Amira',
        service_name: 'Gel Nails',
        business_name: 'Alice Beauty',
        due_date: '2026-03-31',
      },
    );
    expect(rendered.body).toBe(
      'Hi Amira, Gel Nails at Alice Beauty due 2026-03-31.  ',
    );
    expect(rendered.warnings).toEqual(['Unknown placeholder: {{unknown_name}}']);
  });

  it('ships the three default locale bodies', () => {
    expect(DEFAULT_TEMPLATE_BODIES.fr).toContain('{{client_name}}');
    expect(DEFAULT_TEMPLATE_BODIES['ar-TN']).toContain('{{service_name}}');
    expect(DEFAULT_TEMPLATE_BODIES.en).toContain('{{due_date}}');
  });

  it('resolves locale with fallback to fr', () => {
    const now = '2026-03-10T00:00:00.000Z';
    const makeRow = (locale: TemplateRow['locale'], body: string): TemplateRow => ({
      id: `tpl-${locale}`,
      business_id: 'biz',
      key: 'winback',
      channel: 'manual_whatsapp',
      locale,
      variant_key: 'A',
      body,
      subject: null,
      provider_template_name: null,
      provider_template_locale: null,
      provider_variables: null,
      status: 'active',
      version: 1,
      active: 1,
      created_by_user_id: null,
      created_at: now,
      updated_at: now,
    });
    const map = new Map<string, TemplateRow>([
      ['fr', makeRow('fr', 'fr body')],
      ['en', makeRow('en', 'en body')],
    ]);
    expect(resolveTemplateForLocales(map, ['ar-TN', 'en']).locale).toBe('en');
    expect(resolveTemplateForLocales(map, ['de']).locale).toBe('fr');
    expect(resolveTemplateForLocales(new Map(), ['en']).body).toBe(DEFAULT_TEMPLATE_BODIES.fr);
  });
});

describe('retention domain: cycle state and blockers', () => {
  it('computes due state boundaries', () => {
    expect(computeDueState('2026-03-09', '2026-03-10', '2026-03-20', '2026-04-03')).toBe('upcoming');
    expect(computeDueState('2026-03-10', '2026-03-10', '2026-03-20', '2026-04-03')).toBe('due');
    expect(computeDueState('2026-03-20', '2026-03-10', '2026-03-20', '2026-04-03')).toBe('due');
    expect(computeDueState('2026-03-21', '2026-03-10', '2026-03-20', '2026-04-03')).toBe('overdue');
    expect(computeDueState('2026-04-03', '2026-03-10', '2026-03-20', '2026-04-03')).toBe('overdue');
    expect(computeDueState('2026-04-04', '2026-03-10', '2026-03-20', '2026-04-03')).toBe('expired');
  });

  it('orders queue blockers', () => {
    const base = {
      status: 'pending',
      doNotContact: false,
      dueState: 'due' as const,
      manualOpened: false,
      manualConfirmed: false,
      nextContactAfter: null,
      nowMs: Date.parse('2026-03-10T10:00:00Z'),
      today: '2026-03-10',
      remindFromDate: '2026-03-05',
    };
    expect(computeBlocker({ ...base, doNotContact: true, dueState: 'expired' })).toBe('do_not_contact');
    expect(computeBlocker({ ...base, dueState: 'expired', manualOpened: true })).toBe('expired');
    expect(computeBlocker({ ...base, manualOpened: true, nextContactAfter: '2026-03-20T00:00:00Z' })).toBe(
      'manual_awaiting_confirmation',
    );
    expect(computeBlocker({ ...base, nextContactAfter: '2026-03-20T00:00:00Z' })).toBe('cooldown');
    expect(computeBlocker({ ...base, today: '2026-03-01', remindFromDate: '2026-03-05' })).toBe(
      'not_due_yet',
    );
    expect(computeBlocker({ ...base, status: 'sent', doNotContact: true })).toBeNull();
    expect(computeBlocker(base)).toBeNull();
  });
});
