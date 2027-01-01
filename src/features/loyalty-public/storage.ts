import type { LoyaltyLocale } from './types';

export const LOCALE_STORAGE_KEY = 'loyalty_locale';
export const DEVICE_ID_STORAGE_KEY = 'loyalty_device_id';

const DEVICE_ID_RE = /^[A-Za-z0-9._:-]{4,160}$/;
let memoryDeviceId: string | null = null;

function createDeviceId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `dev-${crypto.randomUUID()}`;
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      return `dev-${hex}`;
    }
  } catch {
    // Fall through to the time-based id below.
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Returns a stable per-browser device id used to bind the loyalty card
 * session to this device. Only an opaque random id is stored locally; the
 * server hashes it before persisting anything.
 */
export function loadOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && DEVICE_ID_RE.test(existing)) {
      memoryDeviceId = existing;
      return existing;
    }
    const created = createDeviceId();
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    memoryDeviceId = created;
    return created;
  } catch {
    if (!memoryDeviceId) memoryDeviceId = createDeviceId();
    return memoryDeviceId;
  }
}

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
