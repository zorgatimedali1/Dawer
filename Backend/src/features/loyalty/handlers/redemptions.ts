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
import type { RedemptionRow } from '../data/types';

type RedemptionListRow = RedemptionRow & {
  customer_full_name: string;
  customer_phone_e164: string;
  card_balance: number;
  card_status: string;
};

const validateSchema = z.object({
  code: z.string().trim().min(1).max(32),
});

export async function handleRedemptionsList(
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  const url = new URL(request.url);
  const filter = (url.searchParams.get('status') ?? '').trim();
  const limit = parseLimit(url.searchParams.get('limit'), 100, 200);
  const now = new Date();
  await expireDueRewardsForBusiness(env, context.businessId, context.timezone, now);
  const nowIso = now.toISOString();

  const clauses = ['r.business_id = ?'];
  const params: unknown[] = [context.businessId];
  if (filter === 'pending') {
    clauses.push(`r.status = 'issued' AND r.code_expires_at > ?`);
    params.push(nowIso);
  } else if (filter === 'history') {
    clauses.push(`(r.status <> 'issued' OR r.code_expires_at <= ?)`);
    params.push(nowIso);
  } else if (filter && filter !== 'all') {
    throw new ApiError(400, 'status must be pending, history or all.', { field: 'status' });
  }

  const result = await env.DB.prepare(
    `SELECT r.*, c.full_name AS customer_full_name, c.phone_e164 AS customer_phone_e164,
            card.balance AS card_balance, card.status AS card_status
     FROM loyalty_redemptions r
     JOIN loyalty_cards card ON card.business_id = r.business_id AND card.id = r.card_id
     JOIN retention_customers c ON c.business_id = card.business_id AND c.id = card.customer_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY r.created_at DESC, r.rowid DESC
     LIMIT ?`,
  )
    .bind(...params, limit)
    .all<RedemptionListRow>();

  return ok({
    now: nowIso,
    redemptions: (result.results ?? []).map((row) => ({
      ...serializeRedemption(row),
      cardId: row.card_id,
      customerFirstName: firstNameOf(row.customer_full_name),
      customerPhoneMasked: maskPhone(row.customer_phone_e164),
      cardBalance: Number(row.card_balance),
      cardStatus: row.card_status,
      codeActive:
        row.status === 'issued' &&
        row.code_expires_at > nowIso &&
        row.expires_at > nowIso &&
        row.card_status === 'reward_ready',
    })),
  });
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
  // Both owners and staff can validate a reward code at the counter.
  const input = parseWithSchema(validateSchema, await readJsonBody(request));
  const code = normalizeRedemptionCode(input.code);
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

  if (card.reward_unlocked_at) {
    const selfUnlocked = await env.DB.prepare(
      `SELECT id FROM loyalty_events
       WHERE business_id = ? AND card_id = ? AND type = 'reward_issued'
         AND source = 'manual' AND actor_user_id = ? AND created_at = ?
       LIMIT 1`,
    )
      .bind(
        context.businessId,
        card.id,
        context.user.id,
        card.reward_unlocked_at,
      )
      .first<{ id: string }>();
    if (selfUnlocked) {
      throw new ApiError(
        403,
        'A reward unlocked by your own adjustment must be validated by another owner or manager.',
        { reason: 'self_redemption' },
      );
    }
  }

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

  await writeAuditLog(env, {
    businessId: context.businessId,
    userId: context.user.id,
    action: 'loyalty.reward.redeemed',
    entityType: 'loyalty_card',
    entityId: card.id,
    metadata: {
      redemptionId: redemption.id,
      rewardTitle: redemption.reward_title_snapshot,
      previousBalance,
      codeIssuedAt: redemption.issued_at,
    },
  });

  const [freshCard, freshRedemption, customer] = await Promise.all([
    loadCardById(env, context.businessId, card.id),
    env.DB.prepare(
      `SELECT * FROM loyalty_redemptions WHERE id = ? AND business_id = ? LIMIT 1`,
    )
      .bind(redemption.id, context.businessId)
      .first<RedemptionRow>(),
    env.DB.prepare(
      `SELECT full_name FROM retention_customers WHERE id = ? AND business_id = ? LIMIT 1`,
    )
      .bind(card.customer_id, context.businessId)
      .first<{ full_name: string }>(),
  ]);
  if (!freshCard || !freshRedemption) {
    throw new ApiError(500, 'Unable to load the redeemed reward.');
  }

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
