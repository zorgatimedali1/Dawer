import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { LoyaltyTenantContext } from '../http/context';
import { requireCardManager } from '../http/context';
import { ApiError, ok, parseLimit, parseWithSchema, readJsonBody } from '../http/response';
import {
  firstNameOf,
  serializeCard,
  serializeEvent,
  serializeRedemption,
} from '../data/serialize';
import { loadProgramRow } from '../data/provisioning';
import {
  expireDueRewardsForBusiness,
  expireRewardIfDue,
  loadCardById,
} from '../domain/card-ops';
import { enqueueRewardNotifications } from '../automation/outbox';
import { formatLocalDate, addUtcDaysToIso } from '../../retention/domain/dates';
import type {
  CardRow,
  EventRow,
  ProgramRow,
  RedemptionRow,
} from '../data/types';

type CustomerLite = {
  id: string;
  business_id: string;
  full_name: string;
  phone_e164: string;
  preferred_locale: 'fr' | 'ar-TN' | 'en';
};

type CardListRow = CardRow & {
  customer_full_name: string;
  customer_phone_e164: string;
  customer_preferred_locale: 'fr' | 'ar-TN' | 'en';
};

const adjustSchema = z.object({
  delta: z.number().int().min(-50).max(50).refine((value) => value !== 0, 'Delta cannot be zero.'),
  reason: z.string().trim().min(1).max(240),
  idempotencyKey: z.string().trim().min(1).max(120).optional(),
});

const cancelRewardSchema = z.object({
  reason: z.string().trim().max(240).optional(),
});

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function adminCardPayload(
  card: CardRow,
  program: ProgramRow,
  customer: CustomerLite,
  timeZone: string,
  now: Date,
) {
  return {
    ...serializeCard(card, program, firstNameOf(customer.full_name), now, timeZone),
    fullName: customer.full_name,
    phone: customer.phone_e164,
    preferredLocale: customer.preferred_locale,
    customerId: customer.id,
  };
}

async function loadCustomer(env: Env, businessId: string, customerId: string): Promise<CustomerLite | null> {
  return env.DB.prepare(
    `SELECT id, business_id, full_name, phone_e164, preferred_locale
     FROM retention_customers WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(customerId, businessId)
    .first<CustomerLite>();
}

async function loadCardDetail(
  env: Env,
  context: LoyaltyTenantContext,
  cardId: string,
): Promise<Response> {
  let card = await loadCardById(env, context.businessId, cardId);
  if (!card) throw new ApiError(404, 'Loyalty card not found.');
  const [program, customer] = await Promise.all([
    loadProgramRow(env, context.businessId),
    loadCustomer(env, context.businessId, card.customer_id),
  ]);
  if (!program || !customer) throw new ApiError(404, 'Loyalty card not found.');
  const now = new Date();
  card = await expireRewardIfDue(env, card, context.timezone, now);
  const [eventsResult, redemptionsResult] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM loyalty_events
       WHERE business_id = ? AND card_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 100`,
    )
      .bind(context.businessId, cardId)
      .all<EventRow>(),
    env.DB.prepare(
      `SELECT * FROM loyalty_redemptions
       WHERE business_id = ? AND card_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 20`,
    )
      .bind(context.businessId, cardId)
      .all<RedemptionRow>(),
  ]);
  const nowIso = now.toISOString();
  return ok({
    card: adminCardPayload(card, program, customer, context.timezone, now),
    events: (eventsResult.results ?? []).map(serializeEvent),
    redemptions: (redemptionsResult.results ?? []).map((row) => ({
      ...serializeRedemption(row),
      active:
        row.status === 'issued' &&
        row.code_expires_at > nowIso &&
        card.status === 'reward_ready',
    })),
  });
}

export async function handleCardsList(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  const url = new URL(request.url);
  const query = (url.searchParams.get('query') ?? '').trim();
  const status = (url.searchParams.get('status') ?? '').trim();
  const limit = parseLimit(url.searchParams.get('limit'), 100, 200);

  const program = await loadProgramRow(env, context.businessId);
  if (!program) return ok({ cards: [] });

  await expireDueRewardsForBusiness(env, context.businessId, context.timezone);

  const clauses = [`card.business_id = ?`];
  const params: unknown[] = [context.businessId];
  if (query) {
    const like = `%${escapeLike(query.toLowerCase())}%`;
    clauses.push(`(LOWER(c.full_name) LIKE ? ESCAPE '\\' OR LOWER(c.phone_e164) LIKE ? ESCAPE '\\')`);
    params.push(like, like);
  }
  if (status) {
    if (status !== 'active' && status !== 'reward_ready' && status !== 'archived') {
      throw new ApiError(400, 'Invalid card status.');
    }
    clauses.push(`card.status = ?`);
    params.push(status);
  }

  const result = await env.DB.prepare(
    `SELECT card.*, c.full_name AS customer_full_name,
            c.phone_e164 AS customer_phone_e164,
            c.preferred_locale AS customer_preferred_locale
     FROM loyalty_cards card
     JOIN retention_customers c
       ON c.business_id = card.business_id AND c.id = card.customer_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY card.updated_at DESC, card.created_at DESC
     LIMIT ?`,
  )
    .bind(...params, limit)
    .all<CardListRow>();

  const now = new Date();
  const cards = [];
  for (const row of result.results ?? []) {
    const fresh = await expireRewardIfDue(env, row, context.timezone, now);
    cards.push(
      adminCardPayload(
        fresh,
        program,
        {
          id: row.customer_id,
          business_id: context.businessId,
          full_name: row.customer_full_name,
          phone_e164: row.customer_phone_e164,
          preferred_locale: row.customer_preferred_locale,
        },
        context.timezone,
        now,
      ),
    );
  }
  return ok({ cards });
}

export async function handleCardDetail(
  env: Env,
  context: LoyaltyTenantContext,
  cardId: string,
): Promise<Response> {
  return loadCardDetail(env, context, cardId);
}

const PENDING_ADJUST_METADATA = '{"pending":true}';

async function loadCardDetailPayload(
  env: Env,
  context: LoyaltyTenantContext,
  cardId: string,
): Promise<Record<string, unknown>> {
  const response = await loadCardDetail(env, context, cardId);
  return (await response.json()) as Record<string, unknown>;
}

export async function handleCardAdjust(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
  cardId: string,
): Promise<Response> {
  requireCardManager(context);
  const input = parseWithSchema(adjustSchema, await readJsonBody(request));
  const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
  const eventKey = `loyalty:adjust:${context.businessId}:${cardId}:${idempotencyKey}`;

  const existingEvent = await env.DB.prepare(
    `SELECT * FROM loyalty_events WHERE idempotency_key = ? LIMIT 1`,
  )
    .bind(eventKey)
    .first<EventRow>();
  if (existingEvent) {
    if (existingEvent.business_id !== context.businessId || existingEvent.card_id !== cardId) {
      throw new ApiError(409, 'This idempotency key was already used.');
    }
    if (existingEvent.metadata === PENDING_ADJUST_METADATA) {
      throw new ApiError(409, 'A matching adjustment is still being processed. Please retry.');
    }
    const payload = await loadCardDetailPayload(env, context, cardId);
    return ok({
      card: payload.card,
      events: payload.events,
      redemptions: payload.redemptions,
      replayed: true,
    });
  }

  const [initialCard, program] = await Promise.all([
    loadCardById(env, context.businessId, cardId),
    loadProgramRow(env, context.businessId),
  ]);
  if (!initialCard || !program) throw new ApiError(404, 'Loyalty card not found.');

  const now = new Date();
  let card = await expireRewardIfDue(env, initialCard, context.timezone, now);
  if (card.status === 'archived') {
    throw new ApiError(409, 'This card is archived and cannot be adjusted.');
  }
  if (card.status === 'reward_ready') {
    throw new ApiError(409, 'A reward is waiting to be redeemed. Validate or cancel the reward first.');
  }

  const target = Number(program.target_stamps);
  const nowIso = now.toISOString();
  const localDate = formatLocalDate(now, context.timezone);

  // Claim the idempotency key atomically before touching the balance so a
  // concurrent duplicate can never apply the same adjustment twice.
  const adjustEventId = crypto.randomUUID();
  const claim = await env.DB.prepare(
    `INSERT OR IGNORE INTO loyalty_events (
       id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
       note, idempotency_key, local_date, metadata, created_at
     ) VALUES (?, ?, ?, 'adjust', 0, 'manual', NULL, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      adjustEventId,
      context.businessId,
      cardId,
      context.user.id,
      input.reason,
      eventKey,
      localDate,
      PENDING_ADJUST_METADATA,
      nowIso,
    )
    .run();
  if (Number(claim.meta?.changes ?? 0) === 0) {
    throw new ApiError(409, 'A matching adjustment is already being processed. Please retry.');
  }

  let applied = 0;
  let rewardUnlocked = false;
  let beforeBalance = Number(card.balance);
  let welcomeStampApplied = 0;
  let finalCard: CardRow | null = null;

  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) {
        const fresh = await loadCardById(env, context.businessId, cardId);
        if (!fresh) throw new ApiError(404, 'Loyalty card not found.');
        card = fresh;
        if (card.status !== 'active') {
          throw new ApiError(409, 'The card changed while adjusting. Please retry.');
        }
      }
      const balanceBefore = Number(card.balance);
      const pendingWelcome = Number(card.welcome_stamp_pending ?? 0) === 1;
      let balanceAfter: number;
      welcomeStampApplied = 0;
      if (input.delta > 0) {
        if (balanceBefore >= target) {
          throw new ApiError(409, 'The card is already at the maximum stamp balance.');
        }
        const requested = input.delta + (pendingWelcome ? 1 : 0);
        applied = Math.min(requested, target - balanceBefore);
        if (pendingWelcome) welcomeStampApplied = 1;
        balanceAfter = balanceBefore + applied;
        rewardUnlocked = balanceAfter >= target;
      } else {
        if (balanceBefore + input.delta < 0) {
          throw new ApiError(409, 'The adjustment would make the stamp balance negative.');
        }
        applied = input.delta;
        balanceAfter = balanceBefore + applied;
        rewardUnlocked = false;
      }
      beforeBalance = balanceBefore;
      const nextStatus = rewardUnlocked ? 'reward_ready' : 'active';
      const unlockedAt = rewardUnlocked ? nowIso : null;
      const expiresAt = rewardUnlocked
        ? addUtcDaysToIso(now.getTime(), Number(program.reward_expiry_days))
        : null;
      const nextPendingWelcome = input.delta > 0 ? 0 : pendingWelcome ? 1 : 0;
      const result = await env.DB.prepare(
        `UPDATE loyalty_cards
         SET balance = ?, lifetime_stamps = lifetime_stamps + ?, status = ?,
             welcome_stamp_pending = ?, reward_unlocked_at = ?, reward_expires_at = ?,
             updated_at = ?
         WHERE id = ? AND business_id = ? AND status = 'active' AND balance = ?
           AND welcome_stamp_pending = ?`,
      )
        .bind(
          balanceAfter,
          applied > 0 ? applied : 0,
          nextStatus,
          nextPendingWelcome,
          unlockedAt,
          expiresAt,
          nowIso,
          cardId,
          context.businessId,
          balanceBefore,
          pendingWelcome ? 1 : 0,
        )
        .run();
      if (Number(result.meta?.changes ?? 0) > 0) {
        finalCard = await loadCardById(env, context.businessId, cardId);
        break;
      }
    }

    if (!finalCard) {
      throw new ApiError(409, 'The card changed while adjusting. Please retry.');
    }

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `UPDATE loyalty_events
         SET delta = ?, metadata = ?
         WHERE id = ? AND business_id = ?`,
      ).bind(
        applied,
        JSON.stringify({
          balanceBefore: beforeBalance,
          balanceAfter: Number(finalCard.balance),
          requestedDelta: input.delta,
          welcomeStampApplied,
        }),
        adjustEventId,
        context.businessId,
      ),
    ];
    if (rewardUnlocked) {
      statements.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO loyalty_events (
             id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
             note, idempotency_key, local_date, metadata, created_at
           ) VALUES (?, ?, ?, 'reward_issued', 0, 'manual', NULL, ?, NULL, ?, ?, ?, ?)`,
        ).bind(
          crypto.randomUUID(),
          context.businessId,
          cardId,
          context.user.id,
          `loyalty:reward:${cardId}:${nowIso}`,
          localDate,
          JSON.stringify({
            rewardTitle: program.reward_title,
            rewardExpiresAt: finalCard.reward_expires_at,
          }),
          nowIso,
        ),
      );
    }
    await env.DB.batch(statements);
  } catch (error) {
    try {
      await env.DB.prepare(
        `DELETE FROM loyalty_events WHERE id = ? AND business_id = ? AND idempotency_key = ?`,
      )
        .bind(adjustEventId, context.businessId, eventKey)
        .run();
    } catch (releaseError) {
      console.error('loyalty.adjust.claim_release_failed', releaseError);
    }
    throw error;
  }

  if (rewardUnlocked) {
    await enqueueRewardNotifications(env, {
      businessId: context.businessId,
      cardId,
      customerId: finalCard.customer_id,
      rewardUnlockedAt: nowIso,
      rewardExpiresAt: finalCard.reward_expires_at as string,
    });
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.card.adjusted',
    entityType: 'loyalty_card',
    entityId: cardId,
    metadata: {
      delta: applied,
      requestedDelta: input.delta,
      reason: input.reason,
      rewardUnlocked,
      balanceAfter: Number(finalCard.balance),
      welcomeStampApplied,
      eventId: adjustEventId,
    },
  });

  return loadCardDetail(env, context, cardId);
}

export async function handleCardCancelReward(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
  cardId: string,
): Promise<Response> {
  requireCardManager(context);
  const input = parseWithSchema(cancelRewardSchema, await readJsonBody(request, { allowEmpty: true }));
  let card = await loadCardById(env, context.businessId, cardId);
  const program = await loadProgramRow(env, context.businessId);
  if (!card || !program) throw new ApiError(404, 'Loyalty card not found.');
  const now = new Date();
  card = await expireRewardIfDue(env, card, context.timezone, now);
  if (card.status !== 'reward_ready') {
    throw new ApiError(409, 'This card has no pending reward to cancel.');
  }

  const nowIso = now.toISOString();
  const localDate = formatLocalDate(now, context.timezone);
  const previousBalance = Number(card.balance);
  const eventId = crypto.randomUUID();
  const eventKey = `loyalty:cancel-reward:${cardId}:${nowIso}`;
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE loyalty_cards
       SET balance = 0, status = 'active', reward_unlocked_at = NULL,
           reward_expires_at = NULL, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'reward_ready'`,
    ).bind(nowIso, cardId, context.businessId),
    env.DB.prepare(
      `UPDATE loyalty_redemptions SET status = 'cancelled', updated_at = ?
       WHERE business_id = ? AND card_id = ? AND status = 'issued'`,
    ).bind(nowIso, context.businessId, cardId),
    env.DB.prepare(
      `INSERT INTO loyalty_events (
         id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
         note, idempotency_key, local_date, metadata, created_at
       )
       SELECT ?, ?, ?, 'cancel_reward', ?, 'manual', NULL, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM loyalty_cards
         WHERE id = ? AND business_id = ? AND status = 'active'
           AND reward_unlocked_at IS NULL AND reward_expires_at IS NULL AND updated_at = ?
       )`,
    ).bind(
      eventId,
      context.businessId,
      cardId,
      -previousBalance,
      context.user.id,
      input.reason?.trim() || 'reward_cancelled',
      eventKey,
      localDate,
      JSON.stringify({ rewardTitle: program.reward_title }),
      nowIso,
      cardId,
      context.businessId,
      nowIso,
    ),
  ]);
  if (Number(results[0]?.meta?.changes ?? 0) === 0) {
    throw new ApiError(409, 'This card has no pending reward to cancel.');
  }

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.card.reward_cancelled',
    entityType: 'loyalty_card',
    entityId: cardId,
    metadata: { reason: input.reason?.trim() || null, previousBalance, eventId },
  });

  return loadCardDetail(env, context, cardId);
}
