import type { Env } from '../../../types';
import { sha256Hex } from '../../../lib/crypto';

export function loyaltySecret(env: Env): string {
  const secret =
    (env.LOYALTY_TOKEN_SECRET ?? '').trim() || (env.COOKIE_SIGNING_KEY ?? '').trim();
  if (!secret) {
    // Fail closed: never sign or hash loyalty credentials with a public fallback.
    throw new Error('Loyalty signing secret is not configured.');
  }
  return secret;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRedemptionCode(length = 8): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let index = 0; index < length; index += 1) {
    code += CODE_ALPHABET[bytes[index]! % CODE_ALPHABET.length];
  }
  return code;
}

export function normalizeRedemptionCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length < 6 || cleaned.length > 16) return null;
  return cleaned;
}

export async function hashRedemptionCode(businessId: string, code: string): Promise<string> {
  return sha256Hex(`loyalty-redemption:${businessId}:${code}`);
}
