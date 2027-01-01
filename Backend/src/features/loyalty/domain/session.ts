import type { Env } from '../../../types';
import { hmacSha256Hex, secureRandomHex, timingSafeEqualString } from '../../../lib/crypto';
import { loyaltySecret } from './token';

export const CARD_SESSION_INACTIVITY_DAYS = 30;
export const CARD_SESSION_INACTIVITY_MS = CARD_SESSION_INACTIVITY_DAYS * 86_400_000;
export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_CODE_LENGTH = 6;

const DEVICE_ID_RE = /^[A-Za-z0-9._:-]{4,160}$/;

export type OtpPurpose = 'claim' | 'consent' | 'new_device';

export type CardSessionRow = {
  id: string;
  business_id: string;
  card_id: string;
  token_hash: string;
  device_hash: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
};

export type OtpChallengeRow = {
  id: string;
  business_id: string;
  phone_e164: string;
  purpose: OtpPurpose;
  code_hash: string;
  pending_payload: string;
  device_hash: string;
  attempts: number;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
  updated_at: string;
};

export function clientIpHashSource(request: Request): string {
  const ip =
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown-ip';
  return ip;
}

/**
 * Resolves a stable device fingerprint from the explicit client id (body or
 * header) and falls back to request headers when a client does not send one.
 * The raw value is never stored; only its HMAC hash reaches D1.
 */
export async function deviceHashForRequest(
  env: Env,
  request: Request,
  explicitDeviceId?: string | null,
): Promise<string> {
  const headerId =
    request.headers.get('x-loyalty-device') ?? request.headers.get('x-device-id') ?? '';
  const candidate = (explicitDeviceId ?? '').trim() || headerId.trim();
  let fingerprint: string;
  if (DEVICE_ID_RE.test(candidate)) {
    fingerprint = `id:${candidate}`;
  } else {
    const ua = request.headers.get('user-agent') ?? 'no-user-agent';
    const lang = request.headers.get('accept-language') ?? 'no-language';
    fingerprint = `hdr:${ua}|${lang}`;
  }
  return hmacSha256Hex(loyaltySecret(env), `loyalty-device:${fingerprint}`);
}

export async function clientIpHash(env: Env, request: Request): Promise<string> {
  return hmacSha256Hex(loyaltySecret(env), `loyalty-ip:${clientIpHashSource(request)}`);
}

export async function generateCardSessionToken(): Promise<string> {
  // Random opaque token: 256 bits of entropy, URL-safe. Only its HMAC is stored.
  return `cs_${secureRandomHex(32)}`;
}

export async function hashCardSessionToken(env: Env, token: string): Promise<string> {
  return hmacSha256Hex(loyaltySecret(env), `loyalty-session:${token}`);
}

export async function createCardSession(
  env: Env,
  businessId: string,
  cardId: string,
  deviceHash: string,
  now: Date = new Date(),
  options: { revokeExisting?: boolean } = {},
): Promise<{ id: string; token: string; expiresAt: string }> {
  const token = await generateCardSessionToken();
  const tokenHash = await hashCardSessionToken(env, token);
  const id = crypto.randomUUID();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + CARD_SESSION_INACTIVITY_MS).toISOString();
  const statements: D1PreparedStatement[] = [];
  if (options.revokeExisting !== false) {
    statements.push(
      env.DB.prepare(
        `UPDATE loyalty_card_sessions SET revoked_at = ?
         WHERE business_id = ? AND card_id = ? AND revoked_at IS NULL`,
      ).bind(nowIso, businessId, cardId),
    );
  }
  statements.push(
    env.DB.prepare(
      `INSERT INTO loyalty_card_sessions (
         id, business_id, card_id, token_hash, device_hash,
         created_at, last_seen_at, expires_at, revoked_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    ).bind(id, businessId, cardId, tokenHash, deviceHash, nowIso, nowIso, expiresAt),
  );
  await env.DB.batch(statements);
  return { id, token, expiresAt };
}

export async function revokeCardSessions(
  env: Env,
  businessId: string,
  cardId: string,
  now: Date = new Date(),
): Promise<void> {
  await env.DB.prepare(
    `UPDATE loyalty_card_sessions SET revoked_at = ?
     WHERE business_id = ? AND card_id = ? AND revoked_at IS NULL`,
  )
    .bind(now.toISOString(), businessId, cardId)
    .run();
}

export type CardSessionAuthResult =
  | { ok: true; session: CardSessionRow }
  | { ok: false; reason: 'invalid' | 'expired' | 'revoked' | 'device_mismatch' };

/**
 * Validates a card session token. Sliding expiry is refreshed on every
 * successful use; a token presented from another device never authenticates.
 */
export async function authenticateCardSession(
  env: Env,
  businessId: string,
  rawToken: string,
  deviceHash: string,
  now: Date = new Date(),
): Promise<CardSessionAuthResult> {
  const token = rawToken.trim();
  if (!/^cs_[0-9a-f]{64}$/.test(token)) return { ok: false, reason: 'invalid' };
  const tokenHash = await hashCardSessionToken(env, token);
  const session = await env.DB.prepare(
    `SELECT * FROM loyalty_card_sessions
     WHERE business_id = ? AND token_hash = ? LIMIT 1`,
  )
    .bind(businessId, tokenHash)
    .first<CardSessionRow>();
  if (!session) return { ok: false, reason: 'invalid' };
  const nowIso = now.toISOString();
  if (session.revoked_at) return { ok: false, reason: 'revoked' };
  if (session.expires_at <= nowIso) return { ok: false, reason: 'expired' };
  if (!timingSafeEqualString(session.device_hash, deviceHash)) {
    return { ok: false, reason: 'device_mismatch' };
  }
  const expiresAt = new Date(now.getTime() + CARD_SESSION_INACTIVITY_MS).toISOString();
  await env.DB.prepare(
    `UPDATE loyalty_card_sessions
     SET last_seen_at = ?, expires_at = ?
     WHERE id = ? AND business_id = ? AND revoked_at IS NULL`,
  )
    .bind(nowIso, expiresAt, session.id, businessId)
    .run();
  return {
    ok: true,
    session: { ...session, last_seen_at: nowIso, expires_at: expiresAt },
  };
}

export function generateOtpCode(): string {
  // Rejection sampling keeps the 6-digit code uniform.
  const max = 1_000_000;
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value = buffer[0]!;
    if (value < limit) return String(value % max).padStart(OTP_CODE_LENGTH, '0');
  }
}

export async function hashOtpCode(
  env: Env,
  businessId: string,
  phoneE164: string,
  challengeId: string,
  code: string,
): Promise<string> {
  return hmacSha256Hex(
    loyaltySecret(env),
    `loyalty-otp:${businessId}:${phoneE164}:${challengeId}:${code}`,
  );
}

export async function createOtpChallenge(
  env: Env,
  input: {
    businessId: string;
    phoneE164: string;
    purpose: OtpPurpose;
    pendingPayload: unknown;
    deviceHash: string;
    now?: Date;
  },
): Promise<{ id: string; code: string; expiresAt: string }> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const id = crypto.randomUUID();
  const code = generateOtpCode();
  const codeHash = await hashOtpCode(env, input.businessId, input.phoneE164, id, code);
  const expiresAt = new Date(now.getTime() + OTP_TTL_MINUTES * 60_000).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE loyalty_otp_challenges
       SET consumed_at = ?, updated_at = ?
       WHERE business_id = ? AND phone_e164 = ? AND consumed_at IS NULL`,
    ).bind(nowIso, nowIso, input.businessId, input.phoneE164),
    env.DB.prepare(
      `INSERT INTO loyalty_otp_challenges (
         id, business_id, phone_e164, purpose, code_hash, pending_payload,
         device_hash, attempts, expires_at, consumed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?)`,
    ).bind(
      id,
      input.businessId,
      input.phoneE164,
      input.purpose,
      codeHash,
      JSON.stringify(input.pendingPayload ?? {}),
      input.deviceHash,
      expiresAt,
      nowIso,
      nowIso,
    ),
  ]);
  return { id, code, expiresAt };
}

export type OtpVerifyResult =
  | { ok: true; challenge: OtpChallengeRow }
  | {
      ok: false;
      reason:
        | 'not_found'
        | 'consumed'
        | 'expired'
        | 'device_mismatch'
        | 'too_many_attempts'
        | 'invalid_code';
    };

export async function verifyOtpChallenge(
  env: Env,
  input: {
    businessId: string;
    challengeId: string;
    code: string;
    deviceHash: string;
    now?: Date;
  },
): Promise<OtpVerifyResult> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const challenge = await env.DB.prepare(
    `SELECT * FROM loyalty_otp_challenges
     WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(input.challengeId, input.businessId)
    .first<OtpChallengeRow>();
  if (!challenge) return { ok: false, reason: 'not_found' };
  if (challenge.expires_at <= nowIso) return { ok: false, reason: 'expired' };
  if (!timingSafeEqualString(challenge.device_hash, input.deviceHash)) {
    return { ok: false, reason: 'device_mismatch' };
  }
  // A locked challenge keeps reporting too_many_attempts even though the
  // fifth failure also marks it consumed, so the UI can prompt for a resend.
  if (Number(challenge.attempts) >= OTP_MAX_ATTEMPTS) {
    return { ok: false, reason: 'too_many_attempts' };
  }
  if (challenge.consumed_at) return { ok: false, reason: 'consumed' };

  const candidateHash = await hashOtpCode(
    env,
    input.businessId,
    challenge.phone_e164,
    challenge.id,
    input.code,
  );
  if (!timingSafeEqualString(candidateHash, challenge.code_hash)) {
    const nextAttempts = Number(challenge.attempts) + 1;
    const lockNow = nextAttempts >= OTP_MAX_ATTEMPTS;
    await env.DB.prepare(
      `UPDATE loyalty_otp_challenges
       SET attempts = attempts + 1, consumed_at = COALESCE(consumed_at, ?), updated_at = ?
       WHERE id = ? AND business_id = ? AND consumed_at IS NULL`,
    )
      .bind(lockNow ? nowIso : null, nowIso, input.challengeId, input.businessId)
      .run();
    return { ok: false, reason: 'invalid_code' };
  }

  const consumed = await env.DB.prepare(
    `UPDATE loyalty_otp_challenges
     SET consumed_at = ?, updated_at = ?, attempts = attempts + 1
     WHERE id = ? AND business_id = ? AND code_hash = ?
       AND consumed_at IS NULL AND expires_at > ? AND attempts < ?`,
  )
    .bind(
      nowIso,
      nowIso,
      input.challengeId,
      input.businessId,
      challenge.code_hash,
      nowIso,
      OTP_MAX_ATTEMPTS,
    )
    .run();
  if (Number(consumed.meta?.changes ?? 0) === 0) {
    return { ok: false, reason: 'consumed' };
  }
  return {
    ok: true,
    challenge: { ...challenge, consumed_at: nowIso, updated_at: nowIso },
  };
}
