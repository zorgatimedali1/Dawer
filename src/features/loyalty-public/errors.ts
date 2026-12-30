import { LoyaltyApiError } from './api';
import type { LoyaltyCopy } from './copy';

function mapKnownServerMessage(message: string, t: LoyaltyCopy): string | null {
  const lower = message.toLowerCase();
  if (!lower) return null;
  if (lower.includes('phone number is not available')) return t.phoneUnavailable;
  if (lower.includes('too many attempts') || lower.includes('too many stamp') || lower.includes('too many reward code')) {
    return t.tooManyAttempts;
  }
  if (lower.includes('captcha') || lower.includes('turnstile')) return t.captchaFailed;
  if (lower.includes('invalid or expired card link')) return t.sessionExpired;
  if (lower.includes('enter a valid phone number')) return t.phoneInvalid;
  if (lower.includes('reward has expired')) return t.rewardExpired;
  if (lower.includes('no reward is ready')) return t.noRewardReady;
  if (lower.includes('card is no longer active') || lower.includes('card is not active')) {
    return t.cardInactive;
  }
  if (lower.includes('validation failed')) return t.validationError;
  if (lower.includes('stamp limit for this period')) return t.periodLimitTitle;
  if (lower.includes('reward is ready')) return t.rewardReadyTitle;
  if (lower.includes('unexpected error')) return t.unexpectedError;
  return null;
}

/**
 * Translates the public API error surface into readable copy. Known backend
 * messages (English contract strings) are mapped to the active locale, any
 * other message is shown as provided, and a localized fallback covers empty or
 * network failures.
 */
export function describeLoyaltyError(
  error: unknown,
  t: LoyaltyCopy,
  fallback: string,
): string {
  if (!(error instanceof LoyaltyApiError)) {
    return t.networkError;
  }
  if (error.status === 401) return t.sessionExpired;
  if (error.status === 403) return t.captchaFailed;
  if (error.status === 429) return t.tooManyAttempts;
  if (error.status === 404) return t.notFoundTitle;
  const mapped = mapKnownServerMessage(error.message, t);
  if (mapped) return mapped;
  const message = error.message.trim();
  if (message && !message.startsWith('Request failed (')) return message;
  return fallback;
}
