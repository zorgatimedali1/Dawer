import { z } from 'zod';
import type { Env } from '../../../types';
import { writeAuditLog } from '../../../lib/tenant';
import type { LoyaltyTenantContext } from '../http/context';
import { ApiError, ok, parseLimit, parseWithSchema, readJsonBody } from '../http/response';
import { serializeCard, serializeRedemption, firstNameOf } from '../data/serialize';
import { loadProgramRow } from '../data/provisioning';
import {
  expireDueRewardsForBusiness,
  expireRewardIfDue,
  loadCardById,
} from '../domain/card-ops';
import { formatLocalDate } from '../../retention/domain/dates';
import { hashRedemptionCode, normalizeRedemptionCode } from '../domain/token';
import type { CardRow, ProgramRow, RedemptionRow } from '../data/types';

type RedemptionListRow = RedemptionRow & {
  customer_full_name: string;
  customer_phone_e164: string;
  card_balance: number;
  card_status: string;
};

type PendingCardRow = {
  id: string;
  balance: number;
  status: string;
  reward_unlocked_at: string | null;
  reward_expires_at: string | null;
  created_at: string;
  customer_full_name: string;
  customer_phone_e164: string;
};

const validateSchema = z.object({
  code: z.string().trim().min(1).max(32).optional(),
  cardId: z.string().trim().min(1).max(64).optional(),
});

export async function handleRedemptionsList(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  const url = new URL(request.url);
  const rawFilter = (url.searchParams.get('status') ?? '').trim();
  const filter = rawFilter || 'all';
  const limit = parseLimit(url.searchParams.get('limit'), 100, 200);
  const now = new Date();
  await expireDueRewardsForBusiness(env, context.businessId, context.timezone, now);
  const nowIso = now.toISOString();

  if (filter !== 'pending' && filter !== 'history' && filter !== 'all') {
    throw new ApiError(400, 'status must be pending, history or all.', { field: 'status' });
  }

  const program = await loadProgramRow(env, context.businessId);
  const targetStamps = Number(program?.target_stamps ?? 0);
  const rewardTitle = program?.reward_title ?? 'Reward';
  const redemptions: Array<Record<string, unknown>> = [];

  if (filter === 'pending' || filter === 'all') {
    // Reward-ready cards are pending by themselves: the customer does not need
    // to generate a code for the merchant to see the reward to hand over.
    const pendingRows = await env.DB.prepare(
      `SELECT card.id, card.balance, card.status, card.reward_unlocked_at,
              card.reward_expires_at, card.created_at,
              c.full_name AS customer_full_name, c.phone_e164 AS customer_phone_e164
       FROM loyalty_cards card
       JOIN retention_customers c
         ON c.business_id = card.business_id AND c.id = card.customer_id
       WHERE card.business_id = ? AND card.status = 'reward_ready'
         AND card.reward_expires_at IS NOT NULL AND card.reward_expires_at > ?
       ORDER BY COALESCE(card.reward_unlocked_at, card.created_at) DESC, card.created_at DESC
       LIMIT ?`,
    )
      .bind(context.businessId, nowIso, limit)
      .all<PendingCardRow>();

    for (const row of pendingRows.results ?? []) {
      const unlockedAt = row.reward_unlocked_at ?? row.created_at;
      const expiresAt = row.reward_expires_at ?? nowIso;
      redemptions.push({
        id: row.id,
        rewardTitle,
        status: 'issued',
        issuedAt: unlockedAt,
        codeExpiresAt: expiresAt,
        expiresAt,
        redeemedAt: null,
        createdAt: row.created_at,
        cardId: row.id,
        customerFirstName: firstNameOf(row.customer_full_name),
        customerPhoneMasked: maskPhone(row.customer_phone_e164),
        cardBalance: Number(row.balance),
        cardTargetStamps: targetStamps,
        cardStatus: row.status,
        codeActive: true,
        pendingSource: 'card',
      });
    }
  }

  if (filter === 'history' || filter === 'all') {
    // Active issued codes (legacy customer-generated codes) are represented by
    // their reward-ready card above, so exclude them from the history section.
    const historyRows = await env.DB.prepare(
      `SELECT r.*, c.full_name AS customer_full_name, c.phone_e164 AS customer_phone_e164,
              card.balance AS card_balance, card.status AS card_status
       FROM loyalty_redemptions r
       JOIN loyalty_cards card ON card.business_id = r.business_id AND card.id = r.card_id
       JOIN retention_customers c ON c.business_id = card.business_id AND c.id = card.customer_id
       WHERE r.business_id = ?
         AND (r.status <> 'issued' OR r.code_expires_at <= ? OR card.status <> 'reward_ready')
       ORDER BY r.created_at DESC, r.rowid DESC
       LIMIT ?`,
    )
      .bind(context.businessId, nowIso, limit)
      .all<RedemptionListRow>();

    for (const row of historyRows.results ?? []) {
      redemptions.push({
        ...serializeRedemption(row),
        cardId: row.card_id,
        customerFirstName: firstNameOf(row.customer_full_name),
        customerPhoneMasked: maskPhone(row.customer_phone_e164),
        cardBalance: Number(row.card_balance),
        cardTargetStamps: targetStamps,
        cardStatus: row.card_status,
        codeActive:
          row.status === 'issued' &&
          row.code_expires_at > nowIso &&
          row.expires_at > nowIso &&
          row.card_status === 'reward_ready',
        pendingSource: 'redemption',
      });
    }
  }

  return ok({ now: nowIso, redemptions });
}

function maskPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return trimmed;
  return `${'•'.repeat(Math.max(0, trimmed.length - 8))}${trimmed.slice(-4)}`;
}

export async function handleRedemptionValidate(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  // Both owners and staff can validate a reward at the counter, either from
  // the pending list ({ cardId }) or with a legacy reward code ({ code }).
  const input = parseWithSchema(validateSchema, await readJsonBody(request));
  const hasCode = typeof input.code === 'string' && input.code.length > 0;
  const hasCardId = typeof input.cardId === 'string' && input.cardId.length > 0;
  if (hasCode === hasCardId) {
    throw new ApiError(400, 'Provide either a reward code or a card id.', {
      field: hasCardId ? 'code' : 'cardId',
    });
  }

  if (input.cardId) {
    return validateCardReward(env, context, input.cardId);
  }
  return validateRewardCode(env, context, input.code as string);
}

async function validateCardReward(
  env: Env,
  context: LoyaltyTenantContext,
  cardId: string,
): Promise<Response> {
  const now = new Date();
  const nowIso = now.toISOString();
  const initialCard = await loadCardById(env, context.businessId, cardId);
  if (!initialCard) throw new ApiError(404, 'Loyalty card not found.');
  const card = await expireRewardIfDue(env, initialCard, context.timezone, now);
  if (card.status !== 'reward_ready') {
    throw new ApiError(409, 'The reward on this card is no longer available.');
  }
  if (!card.reward_expires_at || card.reward_expires_at <= nowIso) {
    throw new ApiError(409, 'This reward has expired.');
  }

  const program = await loadProgramRow(env, context.businessId);
  if (!program) throw new ApiError(404, 'Loyalty program not found.');

  await assertNotSelfUnlocked(env, context, card);

  const previousBalance = Number(card.balance);
  const expiration = card.reward_expires_at;
  const redemptionId = crypto.randomUUID();
  const issuedAt = card.reward_unlocked_at ?? nowIso;
  const codeHash = await hashRedemptionCode(context.businessId, `counter:${redemptionId}`);
  const localDate = formatLocalDate(now, context.timezone);
  const eventKey = `loyalty:redeem:${businessIdPrefix(context.businessId)}:${redemptionId}`;

  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO loyalty_redemptions (
         id, business_id, card_id, reward_title_snapshot, code_hash, status,
         issued_at, code_expires_at, expires_at, redeemed_at, redeemed_by_user_id,
         created_at, updated_at
       )
       SELECT ?, ?, ?, ?, ?, 'redeemed', ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM loyalty_cards
         WHERE id = ? AND business_id = ? AND status = 'reward_ready'
           AND reward_expires_at IS NOT NULL AND reward_expires_at > ?
       )`,
    ).bind(
      redemptionId,
      context.businessId,
      card.id,
      program.reward_title,
      codeHash,
      issuedAt,
      nowIso,
      expiration,
      nowIso,
      context.user.id,
      nowIso,
      nowIso,
      card.id,
      context.businessId,
      nowIso,
    ),
    env.DB.prepare(
      `UPDATE loyalty_cards
       SET balance = 0, status = 'active', reward_unlocked_at = NULL,
           reward_expires_at = NULL, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'reward_ready'
         AND EXISTS (
           SELECT 1 FROM loyalty_redemptions
           WHERE id = ? AND business_id = ? AND status = 'redeemed'
             AND redeemed_at = ? AND redeemed_by_user_id = ?
         )`,
    ).bind(
      nowIso,
      card.id,
      context.businessId,
      redemptionId,
      context.businessId,
      nowIso,
      context.user.id,
    ),
    env.DB.prepare(
      `INSERT OR IGNORE INTO loyalty_events (
         id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
         note, idempotency_key, local_date, metadata, created_at
       )
       SELECT ?, ?, ?, 'redeem', ?, 'manual', NULL, ?, NULL, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM loyalty_redemptions
         WHERE id = ? AND business_id = ? AND status = 'redeemed'
           AND redeemed_at = ? AND redeemed_by_user_id = ?
       )`,
    ).bind(
      crypto.randomUUID(),
      context.businessId,
      card.id,
      -previousBalance,
      context.user.id,
      eventKey,
      localDate,
      JSON.stringify({
        redemptionId,
        rewardTitle: program.reward_title,
        rewardUnlockedAt: card.reward_unlocked_at,
      }),
      nowIso,
      redemptionId,
      context.businessId,
      nowIso,
      context.user.id,
    ),
  ]);

  if (Number(results[0]?.meta?.changes ?? 0) === 0) {
    throw new ApiError(409, 'The reward on this card is no longer available.');
  }

  await recordRewardRedeemedAudit(
    env,
    context,
    card.id,
    redemptionId,
    program.reward_title,
    previousBalance,
    issuedAt,
  );

  return loadRedeemedResponse(env, context, program, card.id, redemptionId, now);
}

async function validateRewardCode(
  env: Env,
  context: LoyaltyTenantContext,
  rawCode: string,
): Promise<Response> {
  const code = normalizeRedemptionCode(rawCode);
  if (!code) {
    throw new ApiError(400, 'Enter a valid reward code.', { field: 'code' });
  }
  const codeHash = await hashRedemptionCode(context.businessId, code);
  const redemption = await env.DB.prepare(
    `SELECT * FROM loyalty_redemptions
     WHERE business_id = ? AND code_hash = ?
     ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  )
    .bind(context.businessId, codeHash)
    .first<RedemptionRow>();

  if (!redemption) {
    throw new ApiError(404, 'Reward code not found.');
  }
  if (redemption.status === 'redeemed') {
    throw new ApiError(409, 'This reward code has already been redeemed.');
  }
  if (redemption.status === 'cancelled') {
    throw new ApiError(409, 'This reward code was cancelled.');
  }
  if (redemption.status === 'expired') {
    throw new ApiError(409, 'This reward code has expired.');
  }

  const now = new Date();
  const nowIso = now.toISOString();
  if (redemption.code_expires_at <= nowIso) {
    await env.DB.prepare(
      `UPDATE loyalty_redemptions SET status = 'expired', updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'issued'`,
    )
      .bind(nowIso, redemption.id, context.businessId)
      .run();
    throw new ApiError(409, 'This reward code has expired. Ask the customer to refresh it on their card.');
  }

  const initialCard = await loadCardById(env, context.businessId, redemption.card_id);
  if (!initialCard) throw new ApiError(404, 'Loyalty card not found.');
  const card = await expireRewardIfDue(env, initialCard, context.timezone, now);
  if (card.status !== 'reward_ready') {
    await env.DB.prepare(
      `UPDATE loyalty_redemptions SET status = 'expired', updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'issued'`,
    )
      .bind(nowIso, redemption.id, context.businessId)
      .run();
    throw new ApiError(409, 'The reward on this card is no longer available.');
  }
  if (redemption.expires_at <= nowIso) {
    await env.DB.prepare(
      `UPDATE loyalty_redemptions SET status = 'expired', updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'issued'`,
    )
      .bind(nowIso, redemption.id, context.businessId)
      .run();
    throw new ApiError(409, 'This reward has expired.');
  }

  const program = await loadProgramRow(env, context.businessId);
  if (!program) throw new ApiError(404, 'Loyalty program not found.');

  await assertNotSelfUnlocked(env, context, card);

  const previousBalance = Number(card.balance);
  const localDate = formatLocalDate(now, context.timezone);
  const eventKey = `loyalty:redeem:${businessIdPrefix(context.businessId)}:${redemption.id}`;
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE loyalty_redemptions
       SET status = 'redeemed', redeemed_at = ?, redeemed_by_user_id = ?, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'issued'
         AND code_expires_at > ? AND expires_at > ?`,
    ).bind(nowIso, context.user.id, nowIso, redemption.id, context.businessId, nowIso, nowIso),
    env.DB.prepare(
      `UPDATE loyalty_cards
       SET balance = 0, status = 'active', reward_unlocked_at = NULL,
           reward_expires_at = NULL, updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'reward_ready'
         AND EXISTS (
           SELECT 1 FROM loyalty_redemptions
           WHERE id = ? AND business_id = ? AND status = 'redeemed'
             AND redeemed_at = ? AND redeemed_by_user_id = ?
         )`,
    ).bind(
      nowIso,
      card.id,
      context.businessId,
      redemption.id,
      context.businessId,
      nowIso,
      context.user.id,
    ),
    env.DB.prepare(
      `INSERT OR IGNORE INTO loyalty_events (
         id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
         note, idempotency_key, local_date, metadata, created_at
       )
       SELECT ?, ?, ?, 'redeem', ?, 'manual', NULL, ?, NULL, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM loyalty_redemptions
         WHERE id = ? AND business_id = ? AND status = 'redeemed'
           AND redeemed_at = ? AND redeemed_by_user_id = ?
       )`,
    ).bind(
      crypto.randomUUID(),
      context.businessId,
      card.id,
      -previousBalance,
      context.user.id,
      eventKey,
      localDate,
      JSON.stringify({
        redemptionId: redemption.id,
        rewardTitle: redemption.reward_title_snapshot,
        rewardUnlockedAt: card.reward_unlocked_at,
      }),
      nowIso,
      redemption.id,
      context.businessId,
      nowIso,
      context.user.id,
    ),
  ]);

  if (Number(results[0]?.meta?.changes ?? 0) === 0) {
    throw new ApiError(409, 'This reward code is no longer valid.');
  }

  await recordRewardRedeemedAudit(
    env,
    context,
    card.id,
    redemption.id,
    redemption.reward_title_snapshot,
    previousBalance,
    redemption.issued_at,
  );

  return loadRedeemedResponse(env, context, program, card.id, redemption.id, now);
}

async function assertNotSelfUnlocked(
  env: Env,
  context: LoyaltyTenantContext,
  card: CardRow,
): Promise<void> {
  if (!card.reward_unlocked_at) return;
  const selfUnlocked = await env.DB.prepare(
    `SELECT id FROM loyalty_events
     WHERE business_id = ? AND card_id = ? AND type = 'reward_issued'
       AND source = 'manual' AND actor_user_id = ? AND created_at = ?
     LIMIT 1`,
  )
    .bind(context.businessId, card.id, context.user.id, card.reward_unlocked_at)
    .first<{ id: string }>();
  if (selfUnlocked) {
    throw new ApiError(
      403,
      'A reward unlocked by your own adjustment must be validated by another owner or manager.',
      { reason: 'self_redemption' },
    );
  }
}

async function recordRewardRedeemedAudit(
  env: Env,
  context: LoyaltyTenantContext,
  cardId: string,
  redemptionId: string,
  rewardTitle: string,
  previousBalance: number,
  issuedAt: string,
): Promise<void> {
  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.reward.redeemed',
    entityType: 'loyalty_card',
    entityId: cardId,
    metadata: {
      redemptionId,
      rewardTitle,
      previousBalance,
      codeIssuedAt: issuedAt,
    },
  });
}

async function loadRedeemedResponse(
  env: Env,
  context: LoyaltyTenantContext,
  program: ProgramRow,
  cardId: string,
  redemptionId: string,
  now: Date,
): Promise<Response> {
  const [freshCard, freshRedemption] = await Promise.all([
    loadCardById(env, context.businessId, cardId),
    env.DB.prepare(
      `SELECT * FROM loyalty_redemptions WHERE id = ? AND business_id = ? LIMIT 1`,
    )
      .bind(redemptionId, context.businessId)
      .first<RedemptionRow>(),
  ]);
  if (!freshCard || !freshRedemption) {
    throw new ApiError(500, 'Unable to load the redeemed reward.');
  }
  const customer = await env.DB.prepare(
    `SELECT full_name FROM retention_customers WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(freshCard.customer_id, context.businessId)
    .first<{ full_name: string }>();

  return ok({
    redemption: serializeRedemption(freshRedemption),
    card: serializeCard(
      freshCard,
      program,
      firstNameOf(customer?.full_name ?? ''),
      now,
      context.timezone,
    ),
  });
}

function businessIdPrefix(businessId: string): string {
  return businessId.slice(0, 8);
}
