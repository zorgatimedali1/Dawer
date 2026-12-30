import { Link } from 'react-router-dom';
import {
  BarChart3,
  ChevronRight,
  Gift,
  IdCard,
  MessageSquare,
  QrCode,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { KpiCards } from '@/features/loyalty/components/KpiCards';
import { WorkspaceGate } from '@/features/loyalty/components/WorkspaceGate';
import { useLoyaltyWorkspace } from '@/features/loyalty/workspace';

export default function LoyaltyOverviewPage() {
  const {
    copy,
    locale,
    kpis,
    kpiLoading,
    kpiError,
    reloadKpis,
    bootLoading,
    refreshAll,
  } = useLoyaltyWorkspace();

  const shortcuts = [
    {
      href: '/dashboard/loyalty/cards',
      title: copy.cards.title,
      description: copy.cards.description,
      icon: IdCard,
    },
    {
      href: '/dashboard/loyalty/rewards',
      title: copy.rewards.title,
      description: copy.rewards.description,
      icon: Gift,
    },
    {
      href: '/dashboard/loyalty/qr',
      title: copy.qr.title,
      description: copy.qr.description,
      icon: QrCode,
    },
    {
      href: '/dashboard/loyalty/templates',
      title: copy.templates.title,
      description: copy.templates.description,
      icon: MessageSquare,
    },
    {
      href: '/dashboard/loyalty/analytics',
      title: copy.analytics.title,
      description: copy.analytics.description,
      icon: BarChart3,
    },
    {
      href: '/dashboard/loyalty/settings',
      title: copy.program.title,
      description: copy.program.description,
      icon: Settings2,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={copy.page.eyebrow}
        title={copy.page.title}
        description={copy.page.description}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={refreshAll}
            loading={bootLoading || kpiLoading}
            aria-label={copy.page.refreshAria}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.refresh}
          </Button>
        }
      />

      <WorkspaceGate>
        <KpiCards
          kpis={kpis}
          loading={kpiLoading}
          error={kpiError}
          onRetry={reloadKpis}
          copy={copy}
          locale={locale}
        />

        <section aria-label={copy.analytics.quickLinks} className="flex flex-col gap-3">
          <h2 className="text-[15px] font-semibold text-ink">{copy.analytics.quickLinks}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {shortcuts.map(({ href, title, description, icon: Icon }) => (
              <Link
                key={href}
                to={href}
                className="group flex items-start gap-3 rounded-xl border border-line bg-card p-4 transition-colors duration-150 hover:border-line-strong hover:bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-brand-700 dark:text-accent-bright">
                  <Icon className="h-5 w-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-[14px] font-semibold text-ink">
                    <span className="truncate">{title}</span>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </span>
                  <span className="mt-1 line-clamp-2 block text-[12.5px] leading-relaxed text-ink-muted">
                    {description}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      </WorkspaceGate>
    </div>
  );
}
