import { Gift, Percent, Stamp, Users, AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonCard } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { interpolate, type LoyaltyCopy } from '../copy';
import type { LoyaltyKpis, UiLocale } from '../types';

export interface KpiCardsProps {
  kpis: LoyaltyKpis | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  copy: LoyaltyCopy;
  locale: UiLocale;
}

function formatNumber(value: number, locale: UiLocale): string {
  try {
    return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'fr-FR').format(value);
  } catch {
    return String(value);
  }
}

export function KpiCards({ kpis, loading, error, onRetry, copy, locale }: KpiCardsProps) {
  if (!kpis && loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true">
        {Array.from({ length: 4 }, (_, index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
    );
  }

  if (!kpis && error) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 border-warning-600/30 bg-warning-50 px-4 py-3 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200">
        <span className="flex min-w-0 items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{error}</span>
        </span>
        <Button type="button" variant="outline" size="xs" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          {copy.common.retry}
        </Button>
      </Card>
    );
  }

  if (!kpis) return null;

  return (
    <div className="flex flex-col gap-2">
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{error}</span>
          </span>
          <Button type="button" variant="outline" size="xs" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={copy.kpi.cards}
          value={formatNumber(kpis.totalCards, locale)}
          icon={Users}
          hint={interpolate(copy.kpi.cardsHint, {
            active: formatNumber(kpis.activeCards, locale),
            total: formatNumber(kpis.totalCards, locale),
          })}
        />
        <StatCard
          label={copy.kpi.stamps}
          value={formatNumber(kpis.lifetimeStamps, locale)}
          icon={Stamp}
          hint={interpolate(copy.kpi.stampsHint, {
            count: formatNumber(kpis.rewardedMembers, locale),
          })}
        />
        <StatCard
          label={copy.kpi.rewards}
          value={formatNumber(kpis.pendingRedemptions, locale)}
          icon={Gift}
          hint={interpolate(copy.kpi.rewardsHint, {
            ready: formatNumber(kpis.rewardReadyCards, locale),
          })}
        />
        <StatCard
          label={copy.kpi.rate}
          value={`${formatNumber(kpis.redemptionRate, locale)}%`}
          icon={Percent}
          hint={interpolate(copy.kpi.rateHint, {
            count: formatNumber(kpis.totalRedemptions, locale),
          })}
          featured
        />
      </div>
    </div>
  );
}

export default KpiCards;
