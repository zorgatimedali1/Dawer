import { AlertTriangle, CalendarClock, Percent, RefreshCw, UserCheck, Wallet } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonCard } from '@/components/ui/skeleton';
import { StatCard } from '@/components/ui/stat-card';
import { formatDate, formatRatePercent, formatTnd } from '../format';
import { interpolate, type RetentionCopy } from '../copy';
import type { KpiData, KpiPeriod, UiLocale } from '../types';

export interface KpiCardsProps {
  kpis: KpiData | null;
  period: KpiPeriod | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  locale: UiLocale;
  copy: RetentionCopy;
}

export function KpiCards({ kpis, period, loading, error, onRetry, locale, copy }: KpiCardsProps) {
  const rangeLabel = period
    ? interpolate(copy.kpi.periodRange, {
        from: formatDate(period.from, locale),
        to: formatDate(period.to, locale),
      })
    : null;

  return (
    <section aria-label={copy.kpi.title} aria-busy={loading || undefined} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">{copy.kpi.title}</h2>
        <Badge size="sm" tone="outline">
          {copy.kpi.period}
        </Badge>
        {rangeLabel ? <span className="text-[12.5px] text-ink-subtle">{rangeLabel}</span> : null}
      </div>

      {error && kpis ? (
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

      {loading && !kpis ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      ) : error && !kpis ? (
        <Card className="flex flex-col items-center gap-3 px-5 py-8 text-center">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-warning-100 text-warning-800 dark:bg-warning-900/40 dark:text-warning-200">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </span>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">{copy.kpi.errorTitle}</p>
            <p className="text-[13px] text-ink-muted">{error}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </Card>
      ) : kpis ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            featured
            label={copy.kpi.recoveredRevenue}
            value={formatTnd(kpis.recoveredRevenueMillimes, locale)}
            icon={Wallet}
            hint={copy.kpi.recoveredRevenueHint}
          />
          <StatCard
            label={copy.kpi.clientsWonBack}
            value={kpis.clientsWonBack}
            icon={UserCheck}
            hint={copy.kpi.clientsWonBackHint}
          />
          <StatCard
            label={copy.kpi.recoveryRate}
            value={formatRatePercent(kpis.recoveryRate?.value, locale)}
            icon={Percent}
            hint={`${kpis.recoveryRate?.numerator ?? 0}/${kpis.recoveryRate?.denominator ?? 0} · ${copy.kpi.recoveryRateHint}`}
          />
          <StatCard
            label={copy.kpi.dueThisWeek}
            value={kpis.dueThisWeek}
            icon={CalendarClock}
            hint={
              kpis.overdue > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium text-warning-700 dark:text-warning-300">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                  {interpolate(copy.kpi.overdueCount, { count: kpis.overdue })}
                </span>
              ) : (
                copy.kpi.noOverdue
              )
            }
          />
        </div>
      ) : null}
    </section>
  );
}

export default KpiCards;
