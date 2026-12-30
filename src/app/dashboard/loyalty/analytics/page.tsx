import { RefreshCw, QrCode, Stamp, Ticket, Users, Gift, Percent, IdCard } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { StatCard } from '@/components/ui/stat-card';
import { KpiCards } from '@/features/loyalty/components/KpiCards';
import { WorkspaceGate } from '@/features/loyalty/components/WorkspaceGate';
import { useLoyaltyWorkspace } from '@/features/loyalty/workspace';

function fmt(value: number, locale: 'fr' | 'en'): string {
  try {
    return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'fr-FR').format(value);
  } catch {
    return String(value);
  }
}

export default function LoyaltyAnalyticsPage() {
  const { copy, locale, kpis, kpiLoading, kpiError, reloadKpis, bootLoading } =
    useLoyaltyWorkspace();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={copy.page.eyebrow}
        title={copy.analytics.title}
        description={copy.analytics.description}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={reloadKpis}
            loading={bootLoading || kpiLoading}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.refresh}
          </Button>
        }
      />

      <WorkspaceGate>
        <KpiCards
          kpis={null}
          loading={kpiLoading}
          error={kpiError}
          onRetry={reloadKpis}
          copy={copy}
          locale={locale}
        />

        {kpis ? (
          <>
            <section aria-label={copy.analytics.totalsTitle} className="flex flex-col gap-3">
              <h2 className="text-[15px] font-semibold text-ink">{copy.analytics.totalsTitle}</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                  label={copy.analytics.totalCards}
                  value={fmt(kpis.totalCards, locale)}
                  icon={Users}
                />
                <StatCard
                  label={copy.analytics.activeCards}
                  value={fmt(kpis.activeCards, locale)}
                  icon={IdCard}
                />
                <StatCard
                  label={copy.analytics.lifetimeStamps}
                  value={fmt(kpis.lifetimeStamps, locale)}
                  icon={Stamp}
                />
                <StatCard
                  label={copy.analytics.redemptionRate}
                  value={`${fmt(kpis.redemptionRate, locale)}%`}
                  icon={Percent}
                />
              </div>
            </section>

            <section aria-label={copy.analytics.activityTitle} className="flex flex-col gap-3">
              <h2 className="text-[15px] font-semibold text-ink">{copy.analytics.activityTitle}</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                  label={copy.analytics.scanCount}
                  value={fmt(kpis.scanCount, locale)}
                  icon={QrCode}
                />
                <StatCard
                  label={copy.analytics.joinCount}
                  value={fmt(kpis.joinCount, locale)}
                  icon={Users}
                />
                <StatCard
                  label={copy.analytics.joinEvents}
                  value={fmt(kpis.joinEvents, locale)}
                  icon={Users}
                />
                <StatCard
                  label={copy.analytics.earnEvents}
                  value={fmt(kpis.earnEvents, locale)}
                  icon={Stamp}
                />
              </div>
            </section>

            <section aria-label={copy.analytics.rewardsTitle} className="flex flex-col gap-3">
              <h2 className="text-[15px] font-semibold text-ink">{copy.analytics.rewardsTitle}</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                  label={copy.analytics.rewardReadyCards}
                  value={fmt(kpis.rewardReadyCards, locale)}
                  icon={Gift}
                />
                <StatCard
                  label={copy.analytics.pendingRedemptions}
                  value={fmt(kpis.pendingRedemptions, locale)}
                  icon={Ticket}
                />
                <StatCard
                  label={copy.analytics.totalRedemptions}
                  value={fmt(kpis.totalRedemptions, locale)}
                  icon={Ticket}
                />
                <StatCard
                  label={copy.analytics.rewardedMembers}
                  value={fmt(kpis.rewardedMembers, locale)}
                  icon={Gift}
                />
                <StatCard
                  label={copy.analytics.rewardsUnlocked}
                  value={fmt(kpis.rewardsUnlocked, locale)}
                  icon={Gift}
                />
                <StatCard
                  label={copy.analytics.rewardsExpired}
                  value={fmt(kpis.rewardsExpired, locale)}
                  icon={Gift}
                />
                <StatCard
                  label={copy.analytics.rewardsCancelled}
                  value={fmt(kpis.rewardsCancelled, locale)}
                  icon={Gift}
                />
              </div>
            </section>
          </>
        ) : null}
      </WorkspaceGate>
    </div>
  );
}
