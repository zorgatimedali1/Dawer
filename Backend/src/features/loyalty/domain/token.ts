import type { Env } from '../../../types';
import {
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqualString,
} from '../../../lib/crypto';

const LOCAL_FALLBACK_SECRET = 'dawer-loyalty-local-development-secret';

export function loyaltySecret(env: Env): string {
  return (
    (env.LOYALTY_TOKEN_SECRET ?? '').trim() ||
    (env.COOKIE_SIGNING_KEY ?? '').trim() ||
    LOCAL_FALLBACK_SECRET
  );
}

/**
 * Stable, browser-storable access token for a card. The card id is not secret
 * on its own; the HMAC over business + card binds it to the tenant and makes
 * guessing another card's token infeasible.
 */
export async function mintCardToken(env: Env, businessId: string, cardId: string): Promise<string> {
  const signature = await hmacSha256Hex(loyaltySecret(env), `loyalty-card:${businessId}:${cardId}`);
  return `${cardId}.${signature}`;
}

export function splitCardToken(token: string): { cardId: string; signature: string } | null {
  if (typeof token !== 'string' || token.length > 200) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const cardId = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(cardId)) return null;
  if (!/^[0-9a-f]{64}$/.test(signature)) return null;
  return { cardId, signature };
}

export async function verifyCardToken(
  env: Env,
  businessId: string,
  cardId: string,
  token: string,
): Promise<boolean> {
  const parsed = splitCardToken(token);
  if (!parsed || parsed.cardId !== cardId) return false;
  const expected = await hmacSha256Hex(
    loyaltySecret(env),
    `loyalty-card:${businessId}:${cardId}`,
  );
  return timingSafeEqualString(parsed.signature, expected);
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
