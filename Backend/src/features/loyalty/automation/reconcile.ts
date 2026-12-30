import type { Env } from '../../../types';
import { resolveBusinessTimezone } from '../http/context';
import { expireRewardIfDue } from '../domain/card-ops';
import type { CardRow } from '../data/types';

export type LoyaltyReconcileReport = {
  expiredCards: number;
  expiredCodes: number;
};

type ExpiringCardRow = CardRow & {
  business_timezone: string | null;
  settings_timezone: string | null;
};

/**
 * Cron reconciler for loyalty: expires lapsed rewards (resetting stamp
 * balances while preserving lifetime totals) and lapsed one-time redemption
 * codes. Isolated in the cron tick so a failure cannot break other jobs.
 */
export async function reconcileLoyalty(
  env: Env,
  now: Date = new Date(),
): Promise<LoyaltyReconcileReport> {
  const nowIso = now.toISOString();
  const report: LoyaltyReconcileReport = { expiredCards: 0, expiredCodes: 0 };

  const cards = await env.DB.prepare(
    `SELECT card.*, b.timezone AS business_timezone, s.timezone AS settings_timezone
     FROM loyalty_cards card
     JOIN businesses b ON b.id = card.business_id
     LEFT JOIN retention_settings s ON s.business_id = card.business_id
     WHERE card.status = 'reward_ready'
       AND card.reward_expires_at IS NOT NULL
       AND card.reward_expires_at <= ?
     ORDER BY card.reward_expires_at ASC
     LIMIT 500`,
  )
    .bind(nowIso)
    .all<ExpiringCardRow>();

  for (const row of cards.results ?? []) {
    try {
      const timezone = resolveBusinessTimezone(row.business_timezone, row.settings_timezone);
      const fresh = await expireRewardIfDue(env, row, timezone, now);
      if (fresh.status !== 'reward_ready') report.expiredCards += 1;
    } catch (error) {
      console.error('loyalty.reconcile.card_failed', row.id, error);
    }
  }

  const codes = await env.DB.prepare(
    `UPDATE loyalty_redemptions
     SET status = 'expired', updated_at = ?
     WHERE status = 'issued' AND code_expires_at <= ?`,
  )
    .bind(nowIso, nowIso)
    .run();
  report.expiredCodes = Number(codes.meta?.changes ?? 0);

  return report;
}
