/**
 * Strict phone normalizer for retention contacts.
 *
 * Unlike the broadcast helper, this intentionally accepts only well-formed
 * Tunisian mobile numbers (local or international form) and explicit `+`
 * international E.164 numbers. Anything with letters, extensions, separators
 * or an ambiguous leading form is rejected so WhatsApp links never go to the
 * wrong person.
 */

export function normalizeRetentionPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 32) return null;
  if (!/^\+?\d+$/.test(value)) return null;

  if (value.startsWith('+')) {
    const digits = value.slice(1);
    if (digits.length < 8 || digits.length > 15) return null;
    if (digits.startsWith('0')) return null;
    return `+${digits}`;
  }

  const digits = value;

  // 00216 + 8-digit Tunisian mobile
  const withDoubleZero = /^00216([2459]\d{7})$/.exec(digits);
  if (withDoubleZero) return `+216${withDoubleZero[1]}`;

  // 216 + 8-digit Tunisian mobile
  const withCountryCode = /^216([2459]\d{7})$/.exec(digits);
  if (withCountryCode) return `+216${withCountryCode[1]}`;

  // Local 8-digit Tunisian mobile
  const localMobile = /^([2459]\d{7})$/.exec(digits);
  if (localMobile) return `+216${localMobile[1]}`;

  // Local 9-digit national significant number with trunk prefix 0
  const localTrunk = /^0([2459]\d{7})$/.exec(digits);
  if (localTrunk) return `+216${localTrunk[1]}`;

  return null;
}

/** `wa.me` expects the number as digits only (no leading +). */
export function waMeNumber(e164: string): string {
  return e164.replace(/^\+/, '');
}

export function buildWhatsAppUrl(e164: string, message: string): string {
  return `https://wa.me/${waMeNumber(e164)}?text=${encodeURIComponent(message)}`;
}
