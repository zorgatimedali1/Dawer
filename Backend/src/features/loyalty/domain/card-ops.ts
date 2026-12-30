import type { Env } from '../../../types';
import { formatLocalDate } from '../../retention/domain/dates';
import type { CardRow, ProgramRow } from '../data/types';

export async function loadCardById(env: Env, businessId: string, cardId: string): Promise<CardRow | null> {
  return env.DB.prepare(
    `SELECT * FROM loyalty_cards WHERE id = ? AND business_id = ? LIMIT 1`,
  )
    .bind(cardId, businessId)
    .first<CardRow>();
}

/**
 * Lazily expires a reward whose validity elapsed. Guarded so concurrent reads
 * or a reconcile tick can only expire it once; resets the stamp balance while
 * preserving lifetime totals and the current credit-period counter.
 */
export async function expireRewardIfDue(
  env: Env,
  card: CardRow,
  timeZone: string,
  now: Date = new Date(),
): Promise<CardRow> {
  if (card.status !== 'reward_ready' || !card.reward_expires_at) return card;
  const expiresMs = Date.parse(card.reward_expires_at);
  if (!Number.isFinite(expiresMs) || expiresMs > now.getTime()) return card;

  const nowIso = now.toISOString();
  const localDate = formatLocalDate(now, timeZone);
  const eventKey = `loyalty:expire:${card.id}:${card.reward_unlocked_at ?? card.reward_expires_at}`;

  // Claim the transition first: only the request that actually moves the card
  // off `reward_ready` may close its codes and write the expiry event, so a
  // stale read can never corrupt a newer reward cycle.
  const updated = await env.DB.prepare(
    `UPDATE loyalty_cards
     SET balance = 0, status = 'active', reward_unlocked_at = NULL,
         reward_expires_at = NULL, updated_at = ?
     WHERE id = ? AND business_id = ? AND status = 'reward_ready'
       AND reward_expires_at IS NOT NULL AND reward_expires_at <= ?`,
  )
    .bind(nowIso, card.id, card.business_id, nowIso)
    .run();
  if (Number(updated.meta?.changes ?? 0) === 0) {
    const fresh = await loadCardById(env, card.business_id, card.id);
    return fresh ?? card;
  }

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE loyalty_redemptions
       SET status = 'expired', updated_at = ?
       WHERE business_id = ? AND card_id = ? AND status = 'issued'
         AND expires_at <= ?`,
    ).bind(nowIso, card.business_id, card.id, nowIso),
    env.DB.prepare(
      `INSERT OR IGNORE INTO loyalty_events (
         id, business_id, card_id, type, delta, source, qr_code_id, actor_user_id,
         note, idempotency_key, local_date, metadata, created_at
       ) VALUES (?, ?, ?, 'expire', ?, 'system', NULL, NULL, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      card.business_id,
      card.id,
      -Number(card.balance),
      'reward_expired',
      eventKey,
      localDate,
      JSON.stringify({ expiredAt: card.reward_expires_at }),
      nowIso,
    ),
  ]);

  const fresh = await loadCardById(env, card.business_id, card.id);
  return fresh ?? card;
}

/**
 * Lazily expires every lapsed reward for a tenant before a read path filters
 * or counts cards, so status-filtered lists and KPIs stay consistent even if
 * the cron reconciler has not ticked yet.
 */
export async function expireDueRewardsForBusiness(
  env: Env,
  businessId: string,
  timeZone: string,
  now: Date = new Date(),
): Promise<void> {
  const nowIso = now.toISOString();
  const rows = await env.DB.prepare(
    `SELECT * FROM loyalty_cards
     WHERE business_id = ? AND status = 'reward_ready'
       AND reward_expires_at IS NOT NULL AND reward_expires_at <= ?
     ORDER BY reward_expires_at ASC LIMIT 200`,
  )
    .bind(businessId, nowIso)
    .all<CardRow>();
  for (const row of rows.results ?? []) {
    try {
      await expireRewardIfDue(env, row, timeZone, now);
    } catch (error) {
      console.error('loyalty.expire.lazy_failed', row.id, error);
    }
  }
}

export async function expireRewardForAdmin(
  env: Env,
  card: CardRow,
  timeZone: string,
  now: Date = new Date(),
): Promise<CardRow> {
  return expireRewardIfDue(env, card, timeZone, now);
}

export type CardWithProgram = { card: CardRow; program: ProgramRow };
