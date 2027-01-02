import { z, ZodError } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import { sha256Hex } from '../../../lib/crypto';
import { verifyTurnstile } from '../../../lib/turnstile';
import { jsonResponse } from '../../../lib/http';
import { distanceMetersBetween } from '../../../lib/geo';
import { getSmsGatewayConfig, sendSmsMessage } from '../../../lib/sms';
import { ApiError, fail, ok, parseWithSchema, readJsonBody } from '../http/response';
import { resolveBusinessTimezone } from '../http/context';
import {
  firstNameOf,
  serializeCard,
  serializeProgram,
  serializePublicTheme,
  serializeRedemption,
} from '../data/serialize';
import {
  ensureLoyaltyProvisioned,
  loadProgramRow,
} from '../data/provisioning';
import type {
  CardRow,
  CreditPeriod,
  Locale,
  ProgramRow,
  RedemptionRow,
} from '../data/types';
import type { CustomerRow } from '../../retention/data/types';
import {
  addUtcDaysToIso,
  formatLocalDate,
  isValidTimezone,
} from '../../retention/domain/dates';
import { normalizeRetentionPhone } from '../../retention/domain/phone';
import { expireRewardIfDue, loadCardById } from '../domain/card-ops';
import {
  nextCreditAtIso,
  periodKeyFor,
} from '../domain/periods';
import {
  generateRedemptionCode,
  hashRedemptionCode,
} from '../domain/token';
import {
  authenticateCardSession,
  clientIpHash,
  createCardSession,
  createOtpChallenge,
  deviceHashForRequest,
  OTP_TTL_MINUTES,
  verifyOtpChallenge,
  type OtpPurpose,
} from '../domain/session';
import {
  enqueueRewardNotifications,
  maybeEnqueueLoyaltyNotification,
  welcomeNotificationKey,
} from '../automation/outbox';
import { recordLoyaltyRetentionVisit } from '../domain/integration';

const TURNSTILE_ACTION_JOIN = 'loyalty_join';
const TURNSTILE_ACTION_CREDIT = 'loyalty_credit';
const JOIN_THROTTLE_LIMIT = 30;
const JOIN_THROTTLE_WINDOW_SECONDS = 600;
const JOIN_IP_THROTTLE_LIMIT = 60;
const OTP_SEND_PHONE_LIMIT = 5;
const OTP_SEND_IP_LIMIT = 20;
const OTP_VERIFY_IP_LIMIT = 30;
const OTP_THROTTLE_WINDOW_SECONDS = 600;
const CREDIT_THROTTLE_LIMIT = 30;
const CREDIT_THROTTLE_WINDOW_SECONDS = 600;
const CREDIT_DEVICE_THROTTLE_LIMIT = 60;
const CREDIT_IP_THROTTLE_LIMIT = 120;
const CODE_THROTTLE_LIMIT = 20;
const CODE_THROTTLE_WINDOW_SECONDS = 600;
const CODE_DEVICE_THROTTLE_LIMIT = 40;
const CODE_IP_THROTTLE_LIMIT = 80;
/** Opening the QR page starts a short window during which a stamp can be claimed on site. */
const FRESH_SCAN_WINDOW_MS = 10 * 60_000;
/** KV marker lifetime; slightly longer than the window so the timestamp check decides. */
const FRESH_SCAN_TTL_SECONDS = 15 * 60;

const LOCALES = ['fr', 'ar-TN', 'en'] as const;
const localeSchema = z.enum(LOCALES);

type PublicContext = {
  qr: {
    id: string;
    businessId: string;
    publicCode: string;
    label: string | null;
    location: string | null;
    latitude: number | null;
    longitude: number | null;
    radiusM: number;
  };
  business: {
    id: string;
    name: string;
    logo: string | null;
  };
  program: ProgramRow;
  timezone: string;
  defaultLocale: Locale;
  postVisitQuietDays: number;
  overdueGraceDays: number;
  settings: {
    timezone: string | null;
    default_locale: string | null;
    post_visit_quiet_days: number | null;
    overdue_grace_days: number | null;
  } | null;
};

type PublicQrLookupRow = {
  id: string;
  business_id: string;
  public_code: string;
  label: string | null;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  radius_m: number;
  active: number;
  business_name: string;
  business_logo: string | null;
  business_loyalty_enabled: number;
  business_timezone: string | null;
  settings_timezone: string | null;
  default_locale: string | null;
  post_visit_quiet_days: number | null;
  overdue_grace_days: number | null;
};

function asLocale(value: unknown): Locale {
  return value === 'ar-TN' || value === 'en' ? value : 'fr';
}

function sanitizeFirstName(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function maskPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return trimmed;
  return `${'•'.repeat(Math.max(0, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

async function loadPublicContext(env: Env, rawCode: string): Promise<PublicContext | null> {
  const publicCode = decodeURIComponent(rawCode).trim().toUpperCase();
  if (!/^[A-Z0-9]{4,32}$/.test(publicCode)) return null;
  const row = await env.DB.prepare(
    `SELECT q.id, q.business_id, q.public_code, q.label, q.location,
            q.latitude, q.longitude, q.radius_m, q.active,
            b.name AS business_name, b.logo AS business_logo,
            b.loyalty_enabled AS business_loyalty_enabled, b.timezone AS business_timezone,
            s.timezone AS settings_timezone, s.default_locale AS default_locale,
            s.post_visit_quiet_days AS post_visit_quiet_days,
            s.overdue_grace_days AS overdue_grace_days
     FROM loyalty_qr_codes q
     JOIN businesses b ON b.id = q.business_id
     LEFT JOIN retention_settings s ON s.business_id = q.business_id
     WHERE q.public_code = ? LIMIT 1`,
  )
    .bind(publicCode)
    .first<PublicQrLookupRow>();
  if (!row || Number(row.active) !== 1) return null;
  if (Number(row.business_loyalty_enabled) !== 1) {
    throw new ApiError(404, 'Loyalty program is currently unavailable.', {
      code: 'loyalty_disabled',
    });
  }
  const program = await loadProgramRow(env, row.business_id);
  if (!program || Number(program.active) !== 1) return null;
  const timezone = resolveBusinessTimezone(row.business_timezone, row.settings_timezone);
  return {
    qr: {
      id: row.id,
      businessId: row.business_id,
      publicCode: row.public_code,
      label: row.label,
      location: row.location,
      latitude: row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
      longitude:
        row.longitude === null || row.longitude === undefined ? null : Number(row.longitude),
      radiusM: Number(row.radius_m ?? 150),
    },
    business: {
      id: row.business_id,
      name: row.business_name,
      logo: row.business_logo,
    },
    program,
    timezone,
    defaultLocale: asLocale(row.default_locale),
    postVisitQuietDays: Number(row.post_visit_quiet_days ?? 7),
    overdueGraceDays: Number(row.overdue_grace_days ?? 14),
    settings: {
      timezone: row.settings_timezone,
      default_locale: row.default_locale,
      post_visit_quiet_days: row.post_visit_quiet_days,
      overdue_grace_days: row.overdue_grace_days,
    },
  };
}

async function requirePublicContext(env: Env, rawCode: string): Promise<PublicContext> {
  const context = await loadPublicContext(env, rawCode);
  if (!context) throw new ApiError(404, 'Loyalty program not found.');
  return context;
}

function publicProgramPayload(program: ProgramRow, businessName: string) {
  const base = serializeProgram(program, businessName);
  const theme = serializePublicTheme(base);
  return {
    mode: base.mode,
    name: base.name,
    description: base.description,
    targetStamps: base.targetStamps,
    welcomeStamp: base.welcomeStamp,
    creditLimit: base.creditLimit,
    creditPeriod: base.creditPeriod,
    rewardTitle: base.rewardTitle,
    rewardDescription: base.rewardDescription,
    rewardExpiryDays: base.rewardExpiryDays,
    redemptionTtlMinutes: base.redemptionTtlMinutes,
    themeKey: base.themeKey,
    primaryColor: base.primaryColor,
    accentColor: base.accentColor,
    stampIcon: base.stampIcon,
    theme,
  };
}

function publicBusinessPayload(context: PublicContext) {
  return { name: context.business.name, logo: context.business.logo };
}

function publicQrPayload(context: PublicContext) {
  return {
    publicCode: context.qr.publicCode,
    label: context.qr.label,
    location: context.qr.location,
    latitude: context.qr.latitude,
    longitude: context.qr.longitude,
    radiusM: context.qr.radiusM,
  };
}

function publicConfigPayload(env: Env, context: PublicContext) {
  return {
    program: publicProgramPayload(context.program, context.business.name),
    business: publicBusinessPayload(context),
    qr: publicQrPayload(context),
    turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
  };
}

function publicCardPayload(
  card: CardRow,
  program: ProgramRow,
  customer: CustomerRow,
  timezone: string,
  now: Date,
) {
  return serializeCard(card, program, firstNameOf(customer.full_name), now, timezone);
}

async function allowThrottle(
  env: Env,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  // Production uses the Workers Rate Limiting binding: no KV quota is spent
  // on public join/credit/reward-code traffic. Any limiter error fails closed.
  const limiter = (env as Env & { LOYALTY_RATE_LIMITER?: RateLimit }).LOYALTY_RATE_LIMITER;
  if (limiter) {
    try {
      const { success } = await limiter.limit({ key });
      return success === true;
    } catch {
      return false;
    }
  }
  // KV fallback for local/test environments without the binding.
  if (!env.TOKENS) return false;
  try {
    const raw = await env.TOKENS.get(key);
    const current = raw ? Number.parseInt(raw, 10) : 0;
    const count = Number.isFinite(current) && current >= 0 ? current : 0;
    if (count >= limit) return false;
    await env.TOKENS.put(key, String(count + 1), { expirationTtl: windowSeconds });
    return true;
  } catch {
    return false;
  }
}

type ThrottleBucket = { key: string; limit: number; windowSeconds: number };

async function enforceThrottles(
  env: Env,
  buckets: ThrottleBucket[],
  message: string,
): Promise<void> {
  for (const bucket of buckets) {
    const allowed = await allowThrottle(env, bucket.key, bucket.limit, bucket.windowSeconds);
    if (!allowed) throw new ApiError(429, message);
  }
}

async function enforceTurnstile(
  request: Request,
  env: Env,
  token: string | undefined,
  action: string,
): Promise<void> {
  if (!env.TURNSTILE_SECRET_KEY) {
    // Fail closed: a missing secret must never silently disable robot checks.
    throw new ApiError(403, 'Captcha verification failed. Please try again.', {
      reason: 'turnstile',
      code: 'turnstile_unconfigured',
    });
  }
  const passed = await verifyTurnstile(request, env, token, action);
  if (!passed) {
    throw new ApiError(403, 'Captcha verification failed. Please try again.', {
      reason: 'turnstile',
    });
  }
}

async function enforceGeofence(
  context: PublicContext,
  input: { latitude?: number; longitude?: number },
): Promise<void> {
  const venueLat = context.qr.latitude;
  const venueLng = context.qr.longitude;
  if (venueLat === null || venueLng === null) return;
  if (typeof input.latitude !== 'number' || typeof input.longitude !== 'number') {
    throw new ApiError(403, 'Location verification is required to add a stamp here.', {
      reason: 'geofence_required',
    });
  }
  const distance = distanceMetersBetween(
    input.latitude,
    input.longitude,
    venueLat,
    venueLng,
  );
  if (!Number.isFinite(distance) || distance > context.qr.radiusM) {
    throw new ApiError(403, 'You need to be at the venue to add a stamp.', {
      reason: 'geofence_outside',
      radiusM: context.qr.radiusM,
    });
  }
}

async function loadPublicCustomer(env: Env, businessId: string, customerId: string) {
  return env.DB.prepare(
    `SELECT * FROM retention_customers WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(customerId, businessId)
    .first<CustomerRow>();
}

async function loadCardByCustomer(
  env: Env,
  businessId: string,
  customerId: string,
): Promise<CardRow | null> {
  return env.DB.prepare(
    `SELECT * FROM loyalty_cards WHERE business_id = ? AND customer_id = ? LIMIT 1`,
  )
    .bind(businessId, customerId)
    .first<CardRow>();
}

type AuthenticatedCard = {
  card: CardRow;
  customer: CustomerRow;
  token: string;
  deviceHash: string;
  sessionId: string;
};

async function authenticateCard(
  env: Env,
  context: PublicContext,
  request: Request,
  rawToken: unknown,
): Promise<AuthenticatedCard> {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token) throw new ApiError(401, 'Invalid or expired card link.');
  const deviceHash = await deviceHashForRequest(env, request);
  const auth = await authenticateCardSession(
    env,
    context.qr.businessId,
    token,
    deviceHash,
  );
  if (!auth.ok) {
    throw new ApiError(401, 'Invalid or expired card link.', {
      reason: auth.reason === 'device_mismatch' ? 'new_device' : 'session_expired',
    });
  }
  const card = await loadCardById(env, context.qr.businessId, auth.session.card_id);
  if (!card) throw new ApiError(401, 'Invalid or expired card link.');
  const customer = await loadPublicCustomer(env, context.qr.businessId, card.customer_id);
  if (!customer) throw new ApiError(401, 'Invalid or expired card link.');
  return { card, customer, token, deviceHash, sessionId: auth.session.id };
}

const joinSchema = z.object({
  firstName: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .refine((value) => sanitizeFirstName(value).length > 0, 'firstName is required.'),
  phone: z.string().trim().min(1).max(32),
  acceptTerms: z.literal(true),
  whatsappConsent: z.boolean().optional(),
  locale: localeSchema.optional(),
  turnstileToken: z.string().max(2048).optional(),
  deviceId: z.string().trim().max(160).optional(),
});

const joinVerifySchema = z.object({
  challengeId: z.string().trim().min(8).max(120),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
  deviceId: z.string().trim().max(160).optional(),
});

const tokenSchema = z.object({
  token: z.string().trim().min(1).max(300),
});

const creditSchema = z.object({
  token: z.string().trim().min(1).max(300),
  requestId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{8,120}$/, 'requestId must be 8-120 URL-safe characters.')
    .optional(),
  turnstileToken: z.string().max(2048).optional(),
  latitude: z.number().finite().min(-90).max(90).optional(),
  longitude: z.number().finite().min(-180).max(180).optional(),
});

async function recordPublicScan(
  env: Env,
  request: Request,
  context: PublicContext,
): Promise<void> {
  if (!env.TOKENS) return;
  try {
    const day = formatLocalDate(new Date(), context.timezone);
    const ipHash = (await clientIpHash(env, request)).slice(0, 24);
    const deviceHash = (await deviceHashForRequest(env, request)).slice(0, 24);
    const key = `loyalty:scan:${context.qr.id}:${ipHash}:${deviceHash}:${day}`;
    const existing = await env.TOKENS.get(key);
    if (existing) return;
    await env.TOKENS.put(key, '1', { expirationTtl: 172800 });
  } catch (error) {
    // Guard unavailable: skip counting rather than inflating scan_count.
    console.error('loyalty.public.scan_guard_failed', error);
    return;
  }
  try {
    await env.DB.prepare(
      `UPDATE loyalty_qr_codes SET scan_count = scan_count + 1, updated_at = ?
       WHERE id = ? AND business_id = ?`,
    )
      .bind(new Date().toISOString(), context.qr.id, context.qr.businessId)
      .run();
  } catch (error) {
    console.error('loyalty.public.scan_failed', error);
  }
}

function freshScanKey(qrId: string, deviceHash: string): string {
  return `loyalty:fresh-scan:${qrId}:${deviceHash}`;
}

/**
 * Marks that this device just opened the QR page. Credit requests check this
 * marker so a stamp can only be claimed right after a fresh page load (the
 * geofence independently proves the device is on site). Best-effort: a failed
 * marker write only means the next stamp is rejected with `scan_required`.
 */
async function markFreshScan(
  env: Env,
  request: Request,
  context: PublicContext,
): Promise<void> {
  if (!env.TOKENS) return;
  try {
    const deviceHash = await deviceHashForRequest(env, request);
    await env.TOKENS.put(freshScanKey(context.qr.id, deviceHash), String(Date.now()), {
      expirationTtl: FRESH_SCAN_TTL_SECONDS,
    });
  } catch (error) {
    console.error('loyalty.public.fresh_scan_mark_failed', error);
  }
}

async function hasFreshScan(
  env: Env,
  qrId: string,
  deviceHash: string,
  nowMs: number,
): Promise<boolean> {
  if (!env.TOKENS) return false;
  try {
    const raw = await env.TOKENS.get(freshScanKey(qrId, deviceHash));
    if (!raw) return false;
    const scannedAt = Number.parseInt(raw, 10);
    if (!Number.isFinite(scannedAt)) return false;
    const age = nowMs - scannedAt;
    // Timestamp check makes the window deterministic even if KV expiry lags.
    return age >= -60_000 && age <= FRESH_SCAN_WINDOW_MS;
  } catch (error) {
    console.error('loyalty.public.fresh_scan_check_failed', error);
    return false;
  }
}

async function handleConfigGet(request: Request, env: Env, code: string): Promise<Response> {
  if (request.method !== 'GET') throw new ApiError(405, 'Method not allowed.');
  const context = await requirePublicContext(env, code);
  await recordPublicScan(env, request, context);
  await markFreshScan(env, request, context);
  return ok(publicConfigPayload(env, context));
}

type PendingJoinPayload = {
  firstName: string;
  locale: Locale;
  whatsappConsent: boolean | null;
  qrId: string | null;
  qrPublicCode: string | null;
  termsAcceptedAt: string;
};

function parsePendingPayload(raw: string): PendingJoinPayload | null {
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (!value || typeof value !== 'object') return null;
    const firstName =
      typeof value.firstName === 'string' ? sanitizeFirstName(value.firstName) : '';
    if (!firstName) return null;
    return {
      firstName,
      locale: asLocale(value.locale),
      whatsappConsent:
        typeof value.whatsappConsent === 'boolean' ? value.whatsappConsent : null,
      qrId: typeof value.qrId === 'string' ? value.qrId : null,
      qrPublicCode: typeof value.qrPublicCode === 'string' ? value.qrPublicCode : null,
      termsAcceptedAt:
        typeof value.termsAcceptedAt === 'string'
          ? value.termsAcceptedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function applyWhatsAppConsent(
  env: Env,
  businessId: string,
  customerId: string,
  consent: boolean | null | undefined,
  nowIso: string,
): Promise<void> {
  if (consent === true) {
    await env.DB.prepare(
      `INSERT INTO retention_customer_consents (
         id, business_id, customer_id, channel, status, source, evidence_hash,
         occurred_at, updated_at
       ) VALUES (?, ?, ?, 'whatsapp', 'granted', 'loyalty_qr', NULL, ?, ?)
       ON CONFLICT(business_id, customer_id, channel) DO UPDATE SET
         status = 'granted',
         source = excluded.source,
         occurred_at = excluded.occurred_at,
         updated_at = excluded.updated_at`,
    )
      .bind(crypto.randomUUID(), businessId, customerId, nowIso, nowIso)
      .run();
    return;
  }
  if (consent === false) {
    await env.DB.prepare(
      `UPDATE retention_customer_consents
       SET status = 'revoked', source = 'loyalty_qr', occurred_at = ?, updated_at = ?
       WHERE business_id = ? AND customer_id = ? AND channel = 'whatsapp'
         AND status = 'granted'`,
    )
      .bind(nowIso, nowIso, businessId, customerId)
      .run();
  }
}

async function ensureCustomer(
  env: Env,
  context: PublicContext,
  input: { firstName: string; phone: string; locale: Locale; nowIso: string },
): Promise<{ customer: CustomerRow; createdCustomer: boolean }> {
  const customerId = crypto.randomUUID();
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO retention_customers (
       id, business_id, full_name, phone_e164, email, preferred_locale,
       marketing_customer_id, next_contact_after, do_not_contact_at,
       do_not_contact_reason, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, NULL, ?, NULL, NULL, NULL, NULL, 'active', ?, ?)`,
  )
    .bind(
      customerId,
      context.qr.businessId,
      input.firstName,
      input.phone,
      input.locale,
      input.nowIso,
      input.nowIso,
    )
    .run();
  const createdCustomer = Number(inserted.meta?.changes ?? 0) > 0;
  const customer = await env.DB.prepare(
    `SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ? LIMIT 1`,
  )
    .bind(context.qr.businessId, input.phone)
    .first<CustomerRow>();
  if (!customer) throw new ApiError(500, 'Unable to create the loyalty profile.');
  return { customer, createdCustomer };
}

async function createJoinCardIfMissing(
  env: Env,
  context: PublicContext,
  customer: CustomerRow,
  input: {
    locale: Locale;
    whatsappConsent: boolean | null;
    termsAcceptedAt: string;
    createdCustomer: boolean;
    verified: boolean;
    now: Date;
    localDate: string;
  },
): Promise<{ card: CardRow; createdCard: boolean }> {
  const existing = await loadCardByCustomer(env, context.qr.businessId, customer.id);
  if (existing) return { card: existing, createdCard: false };

  const nowIso = input.now.toISOString();
  const welcomeEnabled = Number(context.program.welcome_stamp) === 1;
  const applyWelcomeNow = input.verified && welcomeEnabled;
  const initialBalance = applyWelcomeNow ? 1 : 0;
  const pendingWelcome = welcomeEnabled && !input.verified ? 1 : 0;

  const cardId = crypto.randomUUID();
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO loyalty_cards (
       id, business_id, customer_id, balance, lifetime_stamps, status,
       credit_period_key, credit_period_count, last_credit_at, last_scan_at,
       reward_unlocked_at, reward_expires_at, joined_via_qr_id, created_at, updated_at,
       welcome_stamp_pending
     ) VALUES (?, ?, ?, ?, ?, 'active', '', 0, NULL, ?, NULL, NULL, ?, ?, ?, ?)`,
  )
    .bind(
      cardId,
      context.qr.businessId,
      customer.id,
      initialBalance,
      initialBalance,
      nowIso,
      context.qr.id,
      nowIso,
      nowIso,
      pendingWelcome,
    )
    .run();
  const createdCard = Number(inserted.meta?.changes ?? 0) > 0;
  const card = await loadCardByCustomer(env, context.qr.businessId, customer.id);
  if (!card) throw new ApiError(500, 'Unable to create the loyalty card.');
  if (!createdCard) return { card, createdCard: false };

  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO loyalty_events (
         id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
         note, idempotency_key, local_date, metadata, created_at
       ) VALUES (?, ?, ?, 'join', ?, 'qr_scan', ?, NULL, NULL, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      context.qr.businessId,
      card.id,
      initialBalance,
      context.qr.id,
      `loyalty:join:${card.id}`,
      input.localDate,
      JSON.stringify({
        qrPublicCode: context.qr.publicCode,
        locale: input.locale,
        whatsappConsent: input.whatsappConsent === true,
        termsAcceptedAt: input.termsAcceptedAt,
        createdCustomer: input.createdCustomer,
        verified: input.verified,
        welcomeStamp: initialBalance,
        welcomeStampPending: pendingWelcome === 1,
      }),
      nowIso,
    ),
    env.DB.prepare(
      `UPDATE loyalty_qr_codes SET join_count = join_count + 1, updated_at = ?
       WHERE id = ? AND business_id = ?`,
    ).bind(nowIso, context.qr.id, context.qr.businessId),
  ]);

  await maybeEnqueueLoyaltyNotification(env, {
    businessId: context.qr.businessId,
    cardId: card.id,
    customerId: customer.id,
    kind: 'loyalty_welcome',
    idempotencyKey: welcomeNotificationKey(card.id),
    locale: input.locale,
  });
  await writeAuditLog(env, {
    businessId: context.qr.businessId,
    userId: null,
    action: 'loyalty.card.joined',
    entityType: 'loyalty_card',
    entityId: card.id,
    metadata: {
      qrId: context.qr.id,
      qrPublicCode: context.qr.publicCode,
      locale: input.locale,
      whatsappConsent: input.whatsappConsent === true,
      termsAcceptedAt: input.termsAcceptedAt,
      welcomeStamp: initialBalance,
      welcomeStampPending: pendingWelcome === 1,
      createdCustomer: input.createdCustomer,
      verified: input.verified,
    },
  });
  return { card, createdCard: true };
}

async function applyPendingWelcomeForVerifiedCard(
  env: Env,
  context: PublicContext,
  card: CardRow,
  customer: CustomerRow,
  now: Date,
  localDate: string,
): Promise<CardRow> {
  if (Number(card.welcome_stamp_pending ?? 0) !== 1) return card;
  const businessId = context.qr.businessId;
  const nowIso = now.toISOString();
  if (card.status !== 'active') {
    await env.DB.prepare(
      `UPDATE loyalty_cards SET welcome_stamp_pending = 0, updated_at = ?
       WHERE id = ? AND business_id = ? AND welcome_stamp_pending = 1`,
    )
      .bind(nowIso, card.id, businessId)
      .run();
    return (await loadCardById(env, businessId, card.id)) ?? { ...card, welcome_stamp_pending: 0 };
  }
  const target = Number(context.program.target_stamps);
  const balanceBefore = Number(card.balance);
  const balanceAfter = balanceBefore + 1;
  if (balanceBefore >= target) {
    await env.DB.prepare(
      `UPDATE loyalty_cards SET welcome_stamp_pending = 0, updated_at = ?
       WHERE id = ? AND business_id = ? AND welcome_stamp_pending = 1`,
    )
      .bind(nowIso, card.id, businessId)
      .run();
    return (await loadCardById(env, businessId, card.id)) ?? { ...card, welcome_stamp_pending: 0 };
  }
  const unlocked = balanceAfter >= target;
  const rewardExpiresAt = unlocked
    ? addUtcDaysToIso(now.getTime(), Number(context.program.reward_expiry_days))
    : null;
  const updated = await env.DB.prepare(
    `UPDATE loyalty_cards
     SET balance = ?, lifetime_stamps = lifetime_stamps + 1, welcome_stamp_pending = 0,
         status = ?, reward_unlocked_at = ?, reward_expires_at = ?, updated_at = ?
     WHERE id = ? AND business_id = ? AND welcome_stamp_pending = 1
       AND status = 'active' AND balance = ?`,
  )
    .bind(
      balanceAfter,
      unlocked ? 'reward_ready' : 'active',
      unlocked ? nowIso : null,
      rewardExpiresAt,
      nowIso,
      card.id,
      businessId,
      balanceBefore,
    )
    .run();
  if (Number(updated.meta?.changes ?? 0) === 0) {
    return (await loadCardById(env, businessId, card.id)) ?? card;
  }
  await env.DB.prepare(
    `INSERT OR IGNORE INTO loyalty_events (
       id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
       note, idempotency_key, local_date, metadata, created_at
     ) VALUES (?, ?, ?, 'earn', 1, 'qr_scan', ?, NULL, 'welcome_stamp', ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      businessId,
      card.id,
      context.qr.id,
      `loyalty:welcome:${card.id}`,
      localDate,
      JSON.stringify({ verified: true }),
      nowIso,
    )
    .run();
  if (unlocked) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO loyalty_events (
         id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
         note, idempotency_key, local_date, metadata, created_at
       ) VALUES (?, ?, ?, 'reward_issued', 0, 'qr_scan', ?, NULL, NULL, ?, ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        businessId,
        card.id,
        context.qr.id,
        `loyalty:reward:${card.id}:${nowIso}:welcome`,
        localDate,
        JSON.stringify({
          rewardTitle: context.program.reward_title,
          rewardExpiresAt,
        }),
        nowIso,
      )
      .run();
    await enqueueRewardNotifications(env, {
      businessId,
      cardId: card.id,
      customerId: customer.id,
      rewardUnlockedAt: nowIso,
      rewardExpiresAt: rewardExpiresAt as string,
      locale: customer.preferred_locale,
    });
  }
  return (await loadCardById(env, businessId, card.id)) ?? card;
}

async function startJoinOtp(
  env: Env,
  context: PublicContext,
  input: {
    phone: string;
    phoneHash: string;
    ipHash: string;
    deviceHash: string;
    purpose: OtpPurpose;
    payload: PendingJoinPayload;
    now: Date;
  },
): Promise<Response> {
  const businessId = context.qr.businessId;
  const smsConfig = getSmsGatewayConfig(env);
  if (!smsConfig.configured) {
    throw new ApiError(503, 'Phone verification is temporarily unavailable.', {
      reason: 'verification_unavailable',
    });
  }
  await enforceThrottles(
    env,
    [
      {
        key: `loyalty:throttle:otp:${businessId}:${input.phoneHash}`,
        limit: OTP_SEND_PHONE_LIMIT,
        windowSeconds: OTP_THROTTLE_WINDOW_SECONDS,
      },
      {
        key: `loyalty:throttle:otp:ip:${businessId}:${input.ipHash}`,
        limit: OTP_SEND_IP_LIMIT,
        windowSeconds: OTP_THROTTLE_WINDOW_SECONDS,
      },
    ],
    'Too many attempts. Please wait a moment and try again.',
  );
  const challenge = await createOtpChallenge(env, {
    businessId,
    phoneE164: input.phone,
    purpose: input.purpose,
    pendingPayload: input.payload,
    deviceHash: input.deviceHash,
    now: input.now,
  });
  const text = `Dawer : votre code de vérification est ${challenge.code}. Valable ${OTP_TTL_MINUTES} minutes.`;
  const sent = await sendSmsMessage(env, smsConfig, text, input.phone);
  if (!sent.ok) {
    const nowIso = input.now.toISOString();
    try {
      await env.DB.prepare(
        `UPDATE loyalty_otp_challenges SET consumed_at = ?, updated_at = ?
         WHERE id = ? AND business_id = ?`,
      )
        .bind(nowIso, nowIso, challenge.id, businessId)
        .run();
    } catch (error) {
      console.error('loyalty.public.otp_cleanup_failed', error);
    }
    throw new ApiError(502, 'Unable to send verification code. Please try again.', {
      reason: 'sms_failed',
    });
  }
  return ok(
    {
      otpRequired: true,
      challengeId: challenge.id,
      phoneMasked: maskPhone(input.phone),
      expiresAt: challenge.expiresAt,
      purpose: input.purpose,
    },
    202,
  );
}

async function handleJoin(request: Request, env: Env, code: string): Promise<Response> {
  const context = await requirePublicContext(env, code);
  const input = parseWithSchema(joinSchema, await readJsonBody(request));
  const firstName = sanitizeFirstName(input.firstName);
  const phone = normalizeRetentionPhone(input.phone);
  if (!phone) {
    throw new ApiError(400, 'Enter a valid phone number.', { field: 'phone' });
  }
  await enforceTurnstile(request, env, input.turnstileToken, TURNSTILE_ACTION_JOIN);

  const deviceHash = await deviceHashForRequest(env, request, input.deviceId);
  const ipHash = await clientIpHash(env, request);
  const phoneHash = await sha256Hex(phone);
  const businessId = context.qr.businessId;
  await enforceThrottles(
    env,
    [
      {
        key: `loyalty:throttle:join:${businessId}:${phoneHash}`,
        limit: JOIN_THROTTLE_LIMIT,
        windowSeconds: JOIN_THROTTLE_WINDOW_SECONDS,
      },
      {
        key: `loyalty:throttle:join:ip:${businessId}:${ipHash}`,
        limit: JOIN_IP_THROTTLE_LIMIT,
        windowSeconds: JOIN_THROTTLE_WINDOW_SECONDS,
      },
    ],
    'Too many attempts. Please wait a moment and try again.',
  );

  await ensureLoyaltyProvisioned(env, businessId);
  const now = new Date();
  const nowIso = now.toISOString();
  const localDate = formatLocalDate(now, context.timezone);
  const locale = input.locale ?? context.defaultLocale;

  let customer = await env.DB.prepare(
    `SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ? LIMIT 1`,
  )
    .bind(businessId, phone)
    .first<CustomerRow>();

  if (customer && customer.status !== 'active') {
    throw new ApiError(409, 'This phone number is not available for loyalty enrollment.');
  }

  const pendingPayload: PendingJoinPayload = {
    firstName,
    locale,
    whatsappConsent: input.whatsappConsent === undefined ? null : input.whatsappConsent,
    qrId: context.qr.id,
    qrPublicCode: context.qr.publicCode,
    termsAcceptedAt: nowIso,
  };

  if (customer) {
    const purpose: OtpPurpose = input.whatsappConsent !== undefined ? 'consent' : 'claim';
    return await startJoinOtp(env, context, {
      phone,
      phoneHash,
      ipHash,
      deviceHash,
      purpose,
      payload: pendingPayload,
      now,
    });
  }

  const ensured = await ensureCustomer(env, context, {
    firstName,
    phone,
    locale,
    nowIso,
  });
  customer = ensured.customer;
  if (!ensured.createdCustomer) {
    // Lost a creation race with a concurrent join: treat as a returning phone.
    if (customer.status !== 'active') {
      throw new ApiError(409, 'This phone number is not available for loyalty enrollment.');
    }
    return await startJoinOtp(env, context, {
      phone,
      phoneHash,
      ipHash,
      deviceHash,
      purpose: 'claim',
      payload: pendingPayload,
      now,
    });
  }
  await applyWhatsAppConsent(env, businessId, customer.id, input.whatsappConsent, nowIso);

  const { card, createdCard } = await createJoinCardIfMissing(env, context, customer, {
    locale,
    whatsappConsent: pendingPayload.whatsappConsent,
    termsAcceptedAt: nowIso,
    createdCustomer: true,
    verified: false,
    now,
    localDate,
  });
  const session = await createCardSession(env, businessId, card.id, deviceHash, now, {
    revokeExisting: true,
  });
  return ok(
    {
      token: session.token,
      tokenExpiresAt: session.expiresAt,
      card: publicCardPayload(card, context.program, customer, context.timezone, now),
      program: publicProgramPayload(context.program, context.business.name),
      business: publicBusinessPayload(context),
      qr: publicQrPayload(context),
      created: createdCard,
    },
    createdCard ? 201 : 200,
  );
}

async function handleJoinVerify(request: Request, env: Env, code: string): Promise<Response> {
  const context = await requirePublicContext(env, code);
  const input = parseWithSchema(joinVerifySchema, await readJsonBody(request));
  const businessId = context.qr.businessId;
  const deviceHash = await deviceHashForRequest(env, request, input.deviceId);
  const ipHash = await clientIpHash(env, request);
  await enforceThrottles(
    env,
    [
      {
        key: `loyalty:throttle:otp-verify:${businessId}:${ipHash}`,
        limit: OTP_VERIFY_IP_LIMIT,
        windowSeconds: OTP_THROTTLE_WINDOW_SECONDS,
      },
    ],
    'Too many attempts. Please wait a moment and try again.',
  );

  const verified = await verifyOtpChallenge(env, {
    businessId,
    challengeId: input.challengeId,
    code: input.code,
    deviceHash,
  });
  if (!verified.ok) {
    if (verified.reason === 'too_many_attempts') {
      throw new ApiError(429, 'Too many attempts. Please wait a moment and try again.', {
        reason: 'otp_locked',
      });
    }
    if (verified.reason === 'device_mismatch') {
      throw new ApiError(403, 'This verification code was requested from another device.', {
        reason: 'otp_device_mismatch',
      });
    }
    throw new ApiError(
      400,
      'Invalid or expired verification code.',
      { reason: verified.reason === 'expired' || verified.reason === 'consumed' ? 'otp_expired' : 'otp_invalid' },
    );
  }

  const payload = parsePendingPayload(verified.challenge.pending_payload);
  if (!payload) {
    throw new ApiError(400, 'Verification session is no longer valid.', { reason: 'otp_invalid' });
  }
  await ensureLoyaltyProvisioned(env, businessId);
  const now = new Date();
  const nowIso = now.toISOString();
  const localDate = formatLocalDate(now, context.timezone);
  const phone = verified.challenge.phone_e164;

  let customer = await env.DB.prepare(
    `SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ? LIMIT 1`,
  )
    .bind(businessId, phone)
    .first<CustomerRow>();
  let createdCustomer = false;
  if (customer && customer.status !== 'active') {
    throw new ApiError(409, 'This phone number is not available for loyalty enrollment.');
  }
  if (!customer) {
    const ensured = await ensureCustomer(env, context, {
      firstName: payload.firstName,
      phone,
      locale: payload.locale,
      nowIso,
    });
    customer = ensured.customer;
    createdCustomer = ensured.createdCustomer;
  } else {
    await env.DB.prepare(
      `UPDATE retention_customers SET preferred_locale = ?, updated_at = ?
       WHERE id = ? AND business_id = ?`,
    )
      .bind(payload.locale, nowIso, customer.id, businessId)
      .run();
  }
  await applyWhatsAppConsent(env, businessId, customer.id, payload.whatsappConsent, nowIso);

  const existingCard = await loadCardByCustomer(env, businessId, customer.id);
  let card: CardRow;
  let createdCard = false;
  if (!existingCard) {
    const created = await createJoinCardIfMissing(env, context, customer, {
      locale: payload.locale,
      whatsappConsent: payload.whatsappConsent,
      termsAcceptedAt: payload.termsAcceptedAt,
      createdCustomer,
      verified: true,
      now,
      localDate,
    });
    card = created.card;
    createdCard = created.createdCard;
  } else {
    card = await applyPendingWelcomeForVerifiedCard(
      env,
      context,
      existingCard,
      customer,
      now,
      localDate,
    );
  }

  const session = await createCardSession(env, businessId, card.id, deviceHash, now, {
    revokeExisting: true,
  });
  return ok(
    {
      token: session.token,
      tokenExpiresAt: session.expiresAt,
      card: publicCardPayload(card, context.program, customer, context.timezone, now),
      program: publicProgramPayload(context.program, context.business.name),
      business: publicBusinessPayload(context),
      qr: publicQrPayload(context),
      created: createdCard,
    },
    createdCard ? 201 : 200,
  );
}

async function handleSessionGet(request: Request, env: Env, code: string): Promise<Response> {
  const context = await requirePublicContext(env, code);
  const url = new URL(request.url);
  const { card, customer } = await authenticateCard(
    env,
    context,
    request,
    url.searchParams.get('token'),
  );
  const now = new Date();
  const fresh = await expireRewardIfDue(env, card, context.timezone, now);
  return ok({
    card: publicCardPayload(fresh, context.program, customer, context.timezone, now),
    program: publicProgramPayload(context.program, context.business.name),
    business: publicBusinessPayload(context),
    qr: publicQrPayload(context),
    turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
  });
}

async function handleCredit(request: Request, env: Env, code: string): Promise<Response> {
  const context = await requirePublicContext(env, code);
  const input = parseWithSchema(creditSchema, await readJsonBody(request));
  await enforceTurnstile(request, env, input.turnstileToken, TURNSTILE_ACTION_CREDIT);
  const { card: initialCard, customer, deviceHash } = await authenticateCard(
    env,
    context,
    request,
    input.token,
  );
  const businessId = context.qr.businessId;
  const program = context.program;
  const ipHash = await clientIpHash(env, request);

  await enforceThrottles(
    env,
    [
      {
        key: `loyalty:throttle:credit:${businessId}:${initialCard.id}`,
        limit: CREDIT_THROTTLE_LIMIT,
        windowSeconds: CREDIT_THROTTLE_WINDOW_SECONDS,
      },
      {
        key: `loyalty:throttle:credit:device:${businessId}:${deviceHash}`,
        limit: CREDIT_DEVICE_THROTTLE_LIMIT,
        windowSeconds: CREDIT_THROTTLE_WINDOW_SECONDS,
      },
      {
        key: `loyalty:throttle:credit:ip:${businessId}:${ipHash}`,
        limit: CREDIT_IP_THROTTLE_LIMIT,
        windowSeconds: CREDIT_THROTTLE_WINDOW_SECONDS,
      },
    ],
    'Too many stamp requests. Please wait a moment and try again.',
  );

  await enforceGeofence(context, input);

  const now = new Date();
  const nowIso = now.toISOString();
  const timezone = context.timezone;
  const localDate = formatLocalDate(now, timezone);
  const period = program.credit_period as CreditPeriod;
  const periodKey = periodKeyFor(now, timezone, period);
  const creditLimit = Number(program.credit_limit);
  const target = Number(program.target_stamps);

  const card = await expireRewardIfDue(env, initialCard, timezone, now);
  const requestId = input.requestId ?? crypto.randomUUID();
  const eventKey = `loyalty:earn:${card.id}:${requestId}`;

  // Replays of an already-settled request return the current card even if
  // the card has since hit the period limit or become reward-ready; retries
  // must be idempotent regardless of what changed after the first attempt.
  const settled = await env.DB.prepare(
    `SELECT id FROM loyalty_events
     WHERE business_id = ? AND card_id = ? AND idempotency_key = ? AND type = 'earn'
     LIMIT 1`,
  )
    .bind(businessId, card.id, eventKey)
    .first<{ id: string }>();
  if (settled) {
    return ok({
      card: publicCardPayload(card, program, customer, timezone, now),
      rewardUnlocked: card.status === 'reward_ready',
      replayed: true,
    });
  }

  // Stamps are only claimable shortly after the QR page was opened on this
  // device; combined with the venue geofence above this keeps self-stamping
  // on site instead of from a saved link opened at home later.
  if (!(await hasFreshScan(env, context.qr.id, deviceHash, now.getTime()))) {
    throw new ApiError(403, 'Scan the QR code at the venue to add a stamp.', {
      reason: 'scan_required',
    });
  }

  if (card.status === 'archived') {
    throw new ApiError(409, 'This loyalty card is no longer active.');
  }
  if (card.status === 'reward_ready') {
    throw new ApiError(409, 'Your reward is ready! Present your card to redeem it before earning new stamps.', {
      reason: 'reward_ready',
      rewardExpiresAt: card.reward_expires_at,
    });
  }
  if (card.status !== 'active') {
    throw new ApiError(409, 'This loyalty card is not active.');
  }
  const currentPeriodCount =
    card.credit_period_key === periodKey ? Number(card.credit_period_count) : 0;
  if (currentPeriodCount >= creditLimit) {
    throw new ApiError(409, 'The stamp limit for this period has been reached.', {
      reason: 'period_limit',
      nextCreditAt: nextCreditAtIso(now, timezone, period),
    });
  }

  const eventId = crypto.randomUUID();
  const claim = await env.DB.prepare(
    `INSERT OR IGNORE INTO loyalty_events (
       id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
       note, idempotency_key, local_date, metadata, created_at
     ) VALUES (?, ?, ?, 'earn', 1, 'qr_scan', ?, NULL, NULL, ?, ?, NULL, ?)`,
  )
    .bind(
      eventId,
      businessId,
      card.id,
      context.qr.id,
      eventKey,
      localDate,
      nowIso,
    )
    .run();

  if (Number(claim.meta?.changes ?? 0) === 0) {
    // Concurrent duplicate: another request already claimed this client id.
    const reloaded = (await loadCardById(env, businessId, card.id)) ?? initialCard;
    const fresh = await expireRewardIfDue(env, reloaded, timezone, now);
    return ok({
      card: publicCardPayload(fresh, program, customer, timezone, now),
      rewardUnlocked: fresh.status === 'reward_ready',
      replayed: true,
    });
  }

  const releaseClaim = async () => {
    try {
      await env.DB.prepare(`DELETE FROM loyalty_events WHERE id = ? AND business_id = ?`)
        .bind(eventId, businessId)
        .run();
    } catch (error) {
      console.error('loyalty.public.claim_release_failed', error);
    }
  };

  let finalCard: CardRow | null = null;
  let rewardUnlocked = false;
  let denied: ApiError | null = null;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = attempt === 0 ? card : await loadCardById(env, businessId, card.id);
    if (!current) {
      denied = new ApiError(401, 'Invalid or expired card link.');
      break;
    }
    if (current.status !== 'active') {
      denied =
        current.status === 'reward_ready'
          ? new ApiError(409, 'Your reward is ready! Present your card to redeem it before earning new stamps.', {
              reason: 'reward_ready',
              rewardExpiresAt: current.reward_expires_at,
            })
          : new ApiError(409, 'This loyalty card is not active.');
      break;
    }
    const periodCount =
      current.credit_period_key === periodKey ? Number(current.credit_period_count) : 0;
    if (periodCount >= creditLimit) {
      denied = new ApiError(409, 'The stamp limit for this period has been reached.', {
        reason: 'period_limit',
        nextCreditAt: nextCreditAtIso(now, timezone, period),
      });
      break;
    }
    const balanceBefore = Number(current.balance);
    const balanceAfter = balanceBefore + 1;
    const unlocked = balanceAfter >= target;
    const rewardExpiresAt = unlocked
      ? addUtcDaysToIso(now.getTime(), Number(program.reward_expiry_days))
      : null;
    const update = await env.DB.prepare(
      `UPDATE loyalty_cards
       SET balance = ?, lifetime_stamps = lifetime_stamps + 1, status = ?,
           credit_period_key = ?, credit_period_count = ?, last_credit_at = ?,
           last_scan_at = ?, reward_unlocked_at = ?, reward_expires_at = ?, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'active'
         AND balance = ? AND credit_period_key = ? AND credit_period_count = ?`,
    )
      .bind(
        balanceAfter,
        unlocked ? 'reward_ready' : 'active',
        periodKey,
        periodCount + 1,
        nowIso,
        nowIso,
        unlocked ? nowIso : null,
        rewardExpiresAt,
        nowIso,
        current.id,
        businessId,
        balanceBefore,
        current.credit_period_key,
        Number(current.credit_period_count),
      )
      .run();
    if (Number(update.meta?.changes ?? 0) > 0) {
      rewardUnlocked = unlocked;
      finalCard = await loadCardById(env, businessId, current.id);
      break;
    }
  }

  if (!finalCard) {
    await releaseClaim();
    throw denied ?? new ApiError(409, 'The card changed while adding your stamp. Please try again.');
  }

  if (rewardUnlocked) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO loyalty_events (
         id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
         note, idempotency_key, local_date, metadata, created_at
       ) VALUES (?, ?, ?, 'reward_issued', 0, 'qr_scan', ?, NULL, NULL, ?, ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        businessId,
        finalCard.id,
        context.qr.id,
        `loyalty:reward:${finalCard.id}:${nowIso}`,
        localDate,
        JSON.stringify({
          rewardTitle: program.reward_title,
          rewardExpiresAt: finalCard.reward_expires_at,
        }),
        nowIso,
      )
      .run();
    await enqueueRewardNotifications(env, {
      businessId,
      cardId: finalCard.id,
      customerId: finalCard.customer_id,
      rewardUnlockedAt: nowIso,
      rewardExpiresAt: finalCard.reward_expires_at as string,
      locale: customer.preferred_locale,
    });
  }

  await recordLoyaltyRetentionVisit(env, {
    card: finalCard,
    program,
    eventId,
    nowIso,
    timezone,
    currency: 'TND',
    postVisitQuietDays: context.postVisitQuietDays,
    overdueGraceDays: context.overdueGraceDays,
  });

  return ok({
    card: publicCardPayload(finalCard, program, customer, timezone, now),
    rewardUnlocked,
    replayed: false,
  });
}

async function handleGenerateRedemption(
  request: Request,
  env: Env,
  code: string,
): Promise<Response> {
  const context = await requirePublicContext(env, code);
  const input = parseWithSchema(tokenSchema, await readJsonBody(request));
  const { card: initialCard, customer, deviceHash } = await authenticateCard(
    env,
    context,
    request,
    input.token,
  );
  const businessId = context.qr.businessId;
  const program = context.program;
  const ipHash = await clientIpHash(env, request);

  await enforceThrottles(
    env,
    [
      {
        key: `loyalty:throttle:code:${businessId}:${initialCard.id}`,
        limit: CODE_THROTTLE_LIMIT,
        windowSeconds: CODE_THROTTLE_WINDOW_SECONDS,
      },
      {
        key: `loyalty:throttle:code:device:${businessId}:${deviceHash}`,
        limit: CODE_DEVICE_THROTTLE_LIMIT,
        windowSeconds: CODE_THROTTLE_WINDOW_SECONDS,
      },
      {
        key: `loyalty:throttle:code:ip:${businessId}:${ipHash}`,
        limit: CODE_IP_THROTTLE_LIMIT,
        windowSeconds: CODE_THROTTLE_WINDOW_SECONDS,
      },
    ],
    'Too many reward code requests. Please wait a moment and try again.',
  );

  const now = new Date();
  const nowIso = now.toISOString();
  const card = await expireRewardIfDue(env, initialCard, context.timezone, now);
  if (card.status !== 'reward_ready' || !card.reward_expires_at) {
    throw new ApiError(409, 'No reward is ready to redeem yet.');
  }
  if (card.reward_expires_at <= nowIso) {
    throw new ApiError(409, 'This reward has expired.');
  }

  const rawTtlMs = Number(program.redemption_ttl_minutes) * 60_000;
  const rewardExpiresMs = Date.parse(card.reward_expires_at);
  const codeExpiresMs = Math.min(now.getTime() + rawTtlMs, rewardExpiresMs);
  const codeExpiresAt = new Date(codeExpiresMs).toISOString();
  const plainCode = generateRedemptionCode(8);
  const codeHash = await hashRedemptionCode(businessId, plainCode);
  const redemptionId = crypto.randomUUID();

  const issued = await env.DB.batch([
    env.DB.prepare(
      `UPDATE loyalty_redemptions SET status = 'expired', updated_at = ?
       WHERE business_id = ? AND card_id = ? AND status = 'issued'`,
    ).bind(nowIso, businessId, card.id),
    env.DB.prepare(
      `INSERT INTO loyalty_redemptions (
         id, business_id, card_id, reward_title_snapshot, code_hash, status,
         issued_at, code_expires_at, expires_at, redeemed_at, redeemed_by_user_id,
         created_at, updated_at
       )
       SELECT ?, ?, ?, ?, ?, 'issued', ?, ?, ?, NULL, NULL, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM loyalty_cards
         WHERE id = ? AND business_id = ? AND status = 'reward_ready'
           AND reward_expires_at IS NOT NULL AND reward_expires_at > ?
       )`,
    ).bind(
      redemptionId,
      businessId,
      card.id,
      program.reward_title,
      codeHash,
      nowIso,
      codeExpiresAt,
      card.reward_expires_at,
      nowIso,
      nowIso,
      card.id,
      businessId,
      nowIso,
    ),
  ]);
  if (Number(issued[1]?.meta?.changes ?? 0) === 0) {
    throw new ApiError(409, 'No reward is ready to redeem yet.');
  }

  const redemption = await env.DB.prepare(
    `SELECT * FROM loyalty_redemptions WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(redemptionId, businessId)
    .first<RedemptionRow>();
  if (!redemption) throw new ApiError(500, 'Unable to issue the reward code.');

  return ok({
    code: plainCode,
    codeExpiresAt,
    expiresAt: card.reward_expires_at,
    redemption: serializeRedemption(redemption),
    card: publicCardPayload(card, program, customer, context.timezone, now),
  });
}

export async function handleLoyaltyPublicRoute(request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const prefix = '/api/public/loyalty';
    if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
      return fail('Not found.', 404);
    }
    const rest = url.pathname.slice(prefix.length).replace(/^\/+|\/+$/g, '');
    const segments = rest ? rest.split('/').filter(Boolean) : [];
    if (segments.length === 0 || segments.length > 3) {
      return fail('Not found.', 404);
    }
    let code: string;
    try {
      code = decodeURIComponent(segments[0]!);
    } catch {
      return fail('Not found.', 404);
    }
    const method = request.method.toUpperCase();

    if (segments.length === 3) {
      if (segments[1] !== 'join' || segments[2] !== 'verify') {
        return fail('Not found.', 404);
      }
      if (method !== 'POST') return methodNotAllowed(['POST']);
      return await handleJoinVerify(request, env, code);
    }

    const action = segments[1] ?? null;
    if (action === null) {
      if (method !== 'GET') return methodNotAllowed(['GET']);
      return await handleConfigGet(request, env, code);
    }
    if (action === 'join') {
      if (method !== 'POST') return methodNotAllowed(['POST']);
      return await handleJoin(request, env, code);
    }
    if (action === 'card') {
      if (method !== 'GET') return methodNotAllowed(['GET']);
      return await handleSessionGet(request, env, code);
    }
    if (action === 'credit') {
      if (method !== 'POST') return methodNotAllowed(['POST']);
      return await handleCredit(request, env, code);
    }
    if (action === 'redemption') {
      if (method !== 'POST') return methodNotAllowed(['POST']);
      return await handleGenerateRedemption(request, env, code);
    }
    return fail('Not found.', 404);
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 405) {
        const response = fail(error.message, 405, error.details);
        response.headers.set('Allow', 'GET, POST');
        return response;
      }
      return fail(error.message, error.status, error.details);
    }
    if (error instanceof ZodError) {
      return fail('Validation failed.', 400, error.flatten());
    }
    console.error('loyalty.public.route_error', error);
    return fail('An unexpected error occurred.', 500);
  }
}

function methodNotAllowed(allowed: string[]): Response {
  const response = jsonResponse(
    { success: false, message: 'Method not allowed.', error: 'Method not allowed.' },
    405,
  );
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Allow', allowed.join(', '));
  return response;
}

export const loyaltyPublicInternals = {
  loadPublicContext,
  publicProgramPayload,
  publicCardPayload,
  allowThrottle,
  isValidTimezone,
};
