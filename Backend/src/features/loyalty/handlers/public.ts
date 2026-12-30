import { z, ZodError } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import { sha256Hex } from '../../../lib/crypto';
import { verifyTurnstile } from '../../../lib/turnstile';
import { jsonResponse } from '../../../lib/http';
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
  QrCodeRow,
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
  mintCardToken,
  splitCardToken,
  verifyCardToken,
} from '../domain/token';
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
const CREDIT_THROTTLE_LIMIT = 30;
const CREDIT_THROTTLE_WINDOW_SECONDS = 600;
const CODE_THROTTLE_LIMIT = 20;
const CODE_THROTTLE_WINDOW_SECONDS = 600;

const LOCALES = ['fr', 'ar-TN', 'en'] as const;
const localeSchema = z.enum(LOCALES);

type PublicContext = {
  qr: {
    id: string;
    businessId: string;
    publicCode: string;
    label: string | null;
    location: string | null;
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
  active: number;
  business_name: string;
  business_logo: string | null;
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

async function loadPublicContext(env: Env, rawCode: string): Promise<PublicContext | null> {
  const publicCode = decodeURIComponent(rawCode).trim().toUpperCase();
  if (!/^[A-Z0-9]{4,32}$/.test(publicCode)) return null;
  const row = await env.DB.prepare(
    `SELECT q.id, q.business_id, q.public_code, q.label, q.location, q.active,
            b.name AS business_name, b.logo AS business_logo, b.timezone AS business_timezone,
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
  // on public join/credit/reward-code traffic.
  const limiter = (env as Env & { LOYALTY_RATE_LIMITER?: RateLimit }).LOYALTY_RATE_LIMITER;
  if (limiter) {
    try {
      const { success } = await limiter.limit({ key });
      return success;
    } catch {
      // Best-effort: the edge public rate limiter remains the floor.
      return true;
    }
  }
  // KV fallback for local/test environments without the binding.
  try {
    if (!env.TOKENS) return true;
    const raw = await env.TOKENS.get(key);
    const current = raw ? Number.parseInt(raw, 10) : 0;
    const count = Number.isFinite(current) && current >= 0 ? current : 0;
    if (count >= limit) return false;
    await env.TOKENS.put(key, String(count + 1), { expirationTtl: windowSeconds });
    return true;
  } catch {
    return true;
  }
}

async function enforceTurnstile(
  request: Request,
  env: Env,
  token: string | undefined,
  action: string,
): Promise<void> {
  if (!env.TURNSTILE_SECRET_KEY) return;
  const passed = await verifyTurnstile(request, env, token, action);
  if (!passed) {
    throw new ApiError(403, 'Captcha verification failed. Please try again.', {
      reason: 'turnstile',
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
};

async function authenticateCard(
  env: Env,
  context: PublicContext,
  rawToken: unknown,
): Promise<AuthenticatedCard> {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  const parsed = token ? splitCardToken(token) : null;
  if (!parsed) {
    throw new ApiError(401, 'Invalid or expired card link.');
  }
  const valid = await verifyCardToken(env, context.qr.businessId, parsed.cardId, token);
  if (!valid) throw new ApiError(401, 'Invalid or expired card link.');
  const card = await loadCardById(env, context.qr.businessId, parsed.cardId);
  if (!card) throw new ApiError(401, 'Invalid or expired card link.');
  const customer = await loadPublicCustomer(env, context.qr.businessId, card.customer_id);
  if (!customer) throw new ApiError(401, 'Invalid or expired card link.');
  return { card, customer, token };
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
});

async function handleConfigGet(request: Request, env: Env, code: string): Promise<Response> {
  if (request.method !== 'GET') throw new ApiError(405, 'Method not allowed.');
  const context = await requirePublicContext(env, code);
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
  return ok(publicConfigPayload(env, context));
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

  const phoneHash = await sha256Hex(phone);
  const throttleOk = await allowThrottle(
    env,
    `loyalty:throttle:join:${context.qr.businessId}:${phoneHash}`,
    JOIN_THROTTLE_LIMIT,
    JOIN_THROTTLE_WINDOW_SECONDS,
  );
  if (!throttleOk) {
    throw new ApiError(429, 'Too many attempts. Please wait a moment and try again.');
  }

  await ensureLoyaltyProvisioned(env, context.qr.businessId);
  const now = new Date();
  const nowIso = now.toISOString();
  const localDate = formatLocalDate(now, context.timezone);
  const locale = input.locale ?? context.defaultLocale;

  let customer = await env.DB.prepare(
    `SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ? LIMIT 1`,
  )
    .bind(context.qr.businessId, phone)
    .first<CustomerRow>();

  if (customer && customer.status !== 'active') {
    throw new ApiError(409, 'This phone number is not available for loyalty enrollment.');
  }

  let createdCustomer = false;
  if (!customer) {
    const customerId = crypto.randomUUID();
    const inserted = await env.DB.prepare(
      `INSERT OR IGNORE INTO retention_customers (
         id, business_id, full_name, phone_e164, email, preferred_locale,
         marketing_customer_id, next_contact_after, do_not_contact_at,
         do_not_contact_reason, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, NULL, ?, NULL, NULL, NULL, NULL, 'active', ?, ?)`,
    )
      .bind(customerId, context.qr.businessId, firstName, phone, locale, nowIso, nowIso)
      .run();
    createdCustomer = Number(inserted.meta?.changes ?? 0) > 0;
    customer = await env.DB.prepare(
      `SELECT * FROM retention_customers WHERE business_id = ? AND phone_e164 = ? LIMIT 1`,
    )
      .bind(context.qr.businessId, phone)
      .first<CustomerRow>();
  }
  if (!customer) {
    throw new ApiError(500, 'Unable to create the loyalty profile.');
  }

  if (input.whatsappConsent === true) {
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
      .bind(
        crypto.randomUUID(),
        context.qr.businessId,
        customer.id,
        nowIso,
        nowIso,
      )
      .run();
  }

  let card = await loadCardByCustomer(env, context.qr.businessId, customer.id);
  let createdCard = false;
  if (!card) {
    const cardId = crypto.randomUUID();
    const welcomeCount = Number(context.program.welcome_stamp) === 1 ? 1 : 0;
    const inserted = await env.DB.prepare(
      `INSERT OR IGNORE INTO loyalty_cards (
         id, business_id, customer_id, balance, lifetime_stamps, status,
         credit_period_key, credit_period_count, last_credit_at, last_scan_at,
         reward_unlocked_at, reward_expires_at, joined_via_qr_id, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'active', '', 0, NULL, ?, NULL, NULL, ?, ?, ?)`,
    )
      .bind(
        cardId,
        context.qr.businessId,
        customer.id,
        welcomeCount,
        welcomeCount,
        nowIso,
        context.qr.id,
        nowIso,
        nowIso,
      )
      .run();
    createdCard = Number(inserted.meta?.changes ?? 0) > 0;
    card = await loadCardByCustomer(env, context.qr.businessId, customer.id);
    if (card && createdCard) {
      const welcomeCountApplied = Number(card.balance) === welcomeCount ? welcomeCount : 0;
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
          welcomeCountApplied,
          context.qr.id,
          `loyalty:join:${card.id}`,
          localDate,
          JSON.stringify({
            qrPublicCode: context.qr.publicCode,
            locale,
            whatsappConsent: input.whatsappConsent === true,
            termsAcceptedAt: nowIso,
            createdCustomer,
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
        locale,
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
          locale,
          whatsappConsent: input.whatsappConsent === true,
          termsAcceptedAt: nowIso,
          welcomeStamp: welcomeCountApplied,
          createdCustomer,
        },
      });
    }
  }
  if (!card) {
    throw new ApiError(500, 'Unable to create the loyalty card.');
  }

  const token = await mintCardToken(env, context.qr.businessId, card.id);
  return ok(
    {
      token,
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
  const { card, customer } = await authenticateCard(env, context, url.searchParams.get('token'));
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
  const { card: initialCard, customer } = await authenticateCard(env, context, input.token);
  const businessId = context.qr.businessId;
  const program = context.program;

  const throttleOk = await allowThrottle(
    env,
    `loyalty:throttle:credit:${businessId}:${initialCard.id}`,
    CREDIT_THROTTLE_LIMIT,
    CREDIT_THROTTLE_WINDOW_SECONDS,
  );
  if (!throttleOk) {
    throw new ApiError(429, 'Too many stamp requests. Please wait a moment and try again.');
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const timezone = context.timezone;
  const localDate = formatLocalDate(now, timezone);
  const period = program.credit_period as CreditPeriod;
  const periodKey = periodKeyFor(now, timezone, period);
  const creditLimit = Number(program.credit_limit);
  const target = Number(program.target_stamps);

  let card = await expireRewardIfDue(env, initialCard, timezone, now);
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
  const { card: initialCard, customer } = await authenticateCard(env, context, input.token);
  const businessId = context.qr.businessId;
  const program = context.program;

  const throttleOk = await allowThrottle(
    env,
    `loyalty:throttle:code:${businessId}:${initialCard.id}`,
    CODE_THROTTLE_LIMIT,
    CODE_THROTTLE_WINDOW_SECONDS,
  );
  if (!throttleOk) {
    throw new ApiError(429, 'Too many reward code requests. Please wait a moment and try again.');
  }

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
    if (segments.length === 0 || segments.length > 2) {
      return fail('Not found.', 404);
    }
    let code: string;
    try {
      code = decodeURIComponent(segments[0]!);
    } catch {
      return fail('Not found.', 404);
    }
    const method = request.method.toUpperCase();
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
