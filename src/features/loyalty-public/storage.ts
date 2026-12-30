import type { LoyaltyLocale } from './types';

export const LOCALE_STORAGE_KEY = 'loyalty_locale';

export function tokenStorageKey(code: string): string {
  return `loyalty_card_token:${code.trim().toUpperCase()}`;
}

export function loadStoredToken(code: string): string | null {
  try {
    const value = window.localStorage.getItem(tokenStorageKey(code));
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export function saveStoredToken(code: string, token: string): void {
  try {
    window.localStorage.setItem(tokenStorageKey(code), token);
  } catch {
    // Storage unavailable (private mode / quota): the in-memory session works.
  }
}

export function clearStoredToken(code: string): void {
  try {
    window.localStorage.removeItem(tokenStorageKey(code));
  } catch {
    // Ignore.
  }
}

export function normalizeLocale(value: string | null | undefined): LoyaltyLocale | null {
  if (!value) return null;
  const lower = value.trim().toLowerCase();
  if (lower === 'fr' || lower.startsWith('fr-')) return 'fr';
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  if (lower === 'ar' || lower === 'ar-tn' || lower.startsWith('ar-')) return 'ar-TN';
  return null;
}

export function detectBrowserLocale(): LoyaltyLocale {
  try {
    return normalizeLocale(window.navigator.language) ?? 'fr';
  } catch {
    return 'fr';
  }
}

export function loadStoredLocale(): LoyaltyLocale | null {
  try {
    return normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveStoredLocale(locale: LoyaltyLocale): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore.
  }
}
