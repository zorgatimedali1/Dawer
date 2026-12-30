import type { Env } from '../../../types';
import type { LoyaltyTenantContext } from '../http/context';
import { ok } from '../http/response';
import { expireDueRewardsForBusiness } from '../domain/card-ops';

type TotalsRow = {
  total_cards: number | null;
  active_cards: number | null;
  reward_ready_cards: number | null;
  lifetime_stamps: number | null;
  total_redemptions: number | null;
  pending_redemptions: number | null;
};

type CountRow = { total: number | null };

export async function handleLoyaltyKpis(
  _request: Request,
  env: Env,
  context: LoyaltyTenantContext,
): Promise<Response> {
  const businessId = context.businessId;
  const now = new Date();
  await expireDueRewardsForBusiness(env, businessId, context.timezone, now);
  const [totals, scans, joins, rewardedMembers, events] = await Promise.all([
    env.DB.prepare(
      `SELECT COUNT(*) AS total_cards,
              COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_cards,
              COALESCE(SUM(CASE WHEN status = 'reward_ready' THEN 1 ELSE 0 END), 0) AS reward_ready_cards,
              COALESCE(SUM(lifetime_stamps), 0) AS lifetime_stamps,
              (SELECT COUNT(*) FROM loyalty_redemptions r
                WHERE r.business_id = ? AND r.status = 'redeemed') AS total_redemptions,
              (SELECT COUNT(*) FROM loyalty_redemptions r
                WHERE r.business_id = ? AND r.status = 'issued'
                  AND r.code_expires_at > ?) AS pending_redemptions
       FROM loyalty_cards WHERE business_id = ?`,
    )
      .bind(businessId, businessId, now.toISOString(), businessId)
      .first<TotalsRow>(),
    env.DB.prepare(
      `SELECT COALESCE(SUM(scan_count), 0) AS total FROM loyalty_qr_codes WHERE business_id = ?`,
    )
      .bind(businessId)
      .first<CountRow>(),
    env.DB.prepare(
      `SELECT COALESCE(SUM(join_count), 0) AS total FROM loyalty_qr_codes WHERE business_id = ?`,
    )
      .bind(businessId)
      .first<CountRow>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS total FROM loyalty_cards
       WHERE business_id = ? AND lifetime_stamps >= (
         SELECT target_stamps FROM loyalty_programs WHERE business_id = ?
       )`,
    )
      .bind(businessId, businessId)
      .first<CountRow>(),
    env.DB.prepare(
      `SELECT type, COUNT(*) AS total FROM loyalty_events
       WHERE business_id = ? GROUP BY type`,
    )
      .bind(businessId)
      .all<{ type: string; total: number | null }>(),
  ]);

  const eventCounts: Record<string, number> = {};
  for (const row of events.results ?? []) {
    eventCounts[row.type] = Number(row.total ?? 0);
  }
  const totalCards = Number(totals?.total_cards ?? 0);
  const totalRedemptions = Number(totals?.total_redemptions ?? 0);

  return ok({
    kpis: {
      totalCards,
      activeCards: Number(totals?.active_cards ?? 0),
      rewardReadyCards: Number(totals?.reward_ready_cards ?? 0),
      lifetimeStamps: Number(totals?.lifetime_stamps ?? 0),
      totalRedemptions,
      pendingRedemptions: Number(totals?.pending_redemptions ?? 0),
      rewardsUnlocked: eventCounts.reward_issued ?? 0,
      rewardsExpired: eventCounts.expire ?? 0,
      rewardsCancelled: eventCounts.cancel_reward ?? 0,
      joinEvents: eventCounts.join ?? 0,
      earnEvents: eventCounts.earn ?? 0,
      scanCount: Number(scans?.total ?? 0),
      joinCount: Number(joins?.total ?? 0),
      rewardedMembers: Number(rewardedMembers?.total ?? 0),
      redemptionRate: totalRedemptions > 0 && (eventCounts.reward_issued ?? 0) > 0
        ? Math.round((totalRedemptions / (eventCounts.reward_issued ?? 1)) * 100)
        : 0,
    },
  });
}
