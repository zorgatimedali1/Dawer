import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Inbox,
  RefreshCw,
  Settings2,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton, SkeletonCard } from '@/components/ui/skeleton';
import { TabPanel, Tabs, type TabItem } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useLocale } from '@/hooks/use-t';
import { retentionApi } from './api';
import { ClientsTab } from './components/ClientsTab';
import { KpiCards } from './components/KpiCards';
import { QueueTab } from './components/QueueTab';
import { QuickLogCard } from './components/QuickLogCard';
import { SettingsTab } from './components/SettingsTab';
import { getCopy, type RetentionCopy } from './copy';
import { formatDate, todayLocalDate } from './format';
import type {
  BootstrapData,
  KpiData,
  KpiPeriod,
  QueueRow,
  RetentionTab,
  TemplateLocale,
  UiLocale,
} from './types';

const ID_PREFIX = 'retention-tab';

function initialTabFromUrl(): RetentionTab {
  if (typeof window === 'undefined') return 'queue';
  const requested = new URLSearchParams(window.location.search).get('tab');
  return requested === 'queue' || requested === 'clients' || requested === 'settings'
    ? requested
    : 'queue';
}

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function PageSkeleton({ copy }: { copy: RetentionCopy }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label={copy.page.loading}>
      <Card className="p-5 sm:p-6">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="mt-2 h-3 w-72 max-w-full" />
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-16 w-full rounded-md" />
          <Skeleton className="h-16 w-full rounded-md" />
          <Skeleton className="h-16 w-full rounded-md" />
          <Skeleton className="h-10 w-full rounded-md sm:col-span-2 lg:col-span-1 lg:mt-[22px] lg:h-[42px]" />
        </div>
      </Card>
      <div className="space-y-2.5">
        <Skeleton className="h-4 w-36" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      </div>
      <div className="space-y-4">
        <Skeleton className="h-10 w-full max-w-md rounded-lg" />
        <Card className="space-y-3 p-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-24 w-full rounded-lg" />
        </Card>
      </div>
    </div>
  );
}

export default function RetentionPage() {
  const locale = useLocale() as UiLocale;
  const copy = useMemo(() => getCopy(locale), [locale]);
  const { toast } = useToast();

  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [rows, setRows] = useState<QueueRow[]>([]);
  const [queueLoading, setQueueLoading] = useState(true);
  const [queueError, setQueueError] = useState<string | null>(null);

  const [kpis, setKpis] = useState<KpiData | null>(null);
  const [period, setPeriod] = useState<KpiPeriod | null>(null);
  const [kpiLoading, setKpiLoading] = useState(true);
  const [kpiError, setKpiError] = useState<string | null>(null);

  const [tab, setTab] = useState<RetentionTab>(initialTabFromUrl);
  const [templateDrafts, setTemplateDrafts] = useState<Partial<Record<TemplateLocale, string>>>({});

  const bootSeq = useRef(0);
  const queueSeq = useRef(0);
  const kpiSeq = useRef(0);

  const loadBootstrap = useCallback(async () => {
    const seq = ++bootSeq.current;
    setBootLoading(true);
    setBootError(null);
    try {
      const data = await retentionApi.getBootstrap();
      if (seq !== bootSeq.current) return;
      setBootstrap(data);
    } catch (cause) {
      if (seq !== bootSeq.current) return;
      setBootError(errorText(cause, copy.page.loadErrorDescription));
    } finally {
      if (seq === bootSeq.current) setBootLoading(false);
    }
  }, [copy]);

  const loadQueue = useCallback(async () => {
    const seq = ++queueSeq.current;
    setQueueLoading(true);
    setQueueError(null);
    try {
      const result = await retentionApi.getQueue('all', 200);
      if (seq !== queueSeq.current) return;
      setRows(result.rows);
    } catch (cause) {
      if (seq !== queueSeq.current) return;
      setQueueError(errorText(cause, copy.queue.errorTitle));
    } finally {
      if (seq === queueSeq.current) setQueueLoading(false);
    }
  }, [copy]);

  const loadKpis = useCallback(async () => {
    const seq = ++kpiSeq.current;
    setKpiLoading(true);
    setKpiError(null);
    try {
      const result = await retentionApi.getKpis();
      if (seq !== kpiSeq.current) return;
      setKpis(result.kpis);
      setPeriod(result.period ?? null);
    } catch (cause) {
      if (seq !== kpiSeq.current) return;
      setKpiError(errorText(cause, copy.kpi.errorTitle));
    } finally {
      if (seq === kpiSeq.current) setKpiLoading(false);
    }
  }, [copy]);

  useEffect(() => {
    void loadBootstrap();
    void loadQueue();
    void loadKpis();
  }, [loadBootstrap, loadQueue, loadKpis]);

  const refreshQueueAndKpis = useCallback(async () => {
    await Promise.allSettled([loadQueue(), loadKpis()]);
  }, [loadQueue, loadKpis]);

  const refreshAll = useCallback(async () => {
    await Promise.allSettled([loadBootstrap(), loadQueue(), loadKpis()]);
  }, [loadBootstrap, loadQueue, loadKpis]);

  const handleRefresh = () => {
    void refreshAll();
  };

  const handleDraftChange = useCallback((draftLocale: TemplateLocale, value: string) => {
    setTemplateDrafts((prev) => ({ ...prev, [draftLocale]: value }));
  }, []);

  const handleDraftReset = useCallback((draftLocale: TemplateLocale) => {
    setTemplateDrafts((prev) => {
      if (!(draftLocale in prev)) return prev;
      const next = { ...prev };
      delete next[draftLocale];
      return next;
    });
  }, []);

  const goToServices = useCallback(() => {
    setTab('settings');
  }, []);

  const activeServiceCount = useMemo(
    () =>
      bootstrap
        ? bootstrap.services.filter((service) => service.active && !service.archivedAt).length
        : 0,
    [bootstrap],
  );

  const pendingCount = useMemo(
    () => rows.reduce((count, row) => (row.status === 'pending' ? count + 1 : count), 0),
    [rows],
  );

  const today = bootstrap?.today || todayLocalDate();
  const refreshing = bootLoading || queueLoading || kpiLoading;

  const tabItems = useMemo<TabItem[]>(
    () => [
      {
        value: 'queue',
        label: copy.tabs.queue,
        icon: <Inbox className="h-4 w-4" aria-hidden />,
        badge:
          pendingCount > 0 ? (
            <Badge size="sm" tone="warning">
              {pendingCount}
            </Badge>
          ) : undefined,
      },
      {
        value: 'clients',
        label: copy.tabs.clients,
        icon: <Users className="h-4 w-4" aria-hidden />,
      },
      {
        value: 'settings',
        label: copy.tabs.settings,
        icon: <Settings2 className="h-4 w-4" aria-hidden />,
      },
    ],
    [copy, pendingCount],
  );

  const showInitialError = !bootstrap && !bootLoading && Boolean(bootError);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={copy.page.eyebrow}
        title={copy.page.title}
        description={copy.page.description}
        meta={
          bootstrap ? (
            <Badge size="sm" tone="outline">
              {formatDate(today, locale)}
            </Badge>
          ) : undefined
        }
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            loading={refreshing}
            aria-label={copy.page.refreshAria}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.refresh}
          </Button>
        }
      />

      {bootstrap && !bootstrap.settings.enabled ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{copy.page.disabledBanner}</span>
        </div>
      ) : null}

      {bootError && bootstrap ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{bootError}</span>
          </span>
          <Button type="button" variant="outline" size="xs" onClick={() => void loadBootstrap()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </div>
      ) : null}

      {bootLoading && !bootstrap ? (
        <PageSkeleton copy={copy} />
      ) : showInitialError ? (
        <Card className="flex flex-col items-center gap-3 px-5 py-12 text-center">
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-danger-100 text-danger-700 dark:bg-danger-900/40 dark:text-danger-200">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </span>
          <div className="max-w-md space-y-1">
            <p className="text-[15px] font-semibold text-ink">{copy.page.loadErrorTitle}</p>
            <p className="text-[13px] leading-relaxed text-ink-muted">
              {bootError || copy.page.loadErrorDescription}
            </p>
          </div>
          <Button type="button" variant="primary" size="sm" onClick={() => void loadBootstrap()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </Card>
      ) : bootstrap ? (
        <>
          <QuickLogCard
            services={bootstrap.services}
            today={today}
            locale={locale}
            copy={copy}
            toast={toast}
            onLogged={refreshQueueAndKpis}
            onGoToServices={goToServices}
          />

          <KpiCards
            kpis={kpis}
            period={period}
            loading={kpiLoading}
            error={kpiError}
            onRetry={() => void loadKpis()}
            locale={locale}
            copy={copy}
          />

          <div className="flex flex-col gap-4">
            <Tabs
              value={tab}
              onChange={(value) => setTab(value as RetentionTab)}
              items={tabItems}
              aria-label={copy.tabs.aria}
              idPrefix={ID_PREFIX}
            />

            <TabPanel value="queue" active={tab} idPrefix={ID_PREFIX}>
              <QueueTab
                rows={rows}
                loading={queueLoading}
                error={queueError}
                onRetry={() => void loadQueue()}
                onChanged={refreshQueueAndKpis}
                hasServices={activeServiceCount > 0}
                onGoToServices={goToServices}
                locale={locale}
                copy={copy}
                toast={toast}
              />
            </TabPanel>

            <TabPanel value="clients" active={tab} idPrefix={ID_PREFIX}>
              <ClientsTab
                services={bootstrap.services}
                copy={copy}
                locale={locale}
                toast={toast}
                onMutated={refreshQueueAndKpis}
              />
            </TabPanel>

            <TabPanel value="settings" active={tab} idPrefix={ID_PREFIX}>
              <SettingsTab
                bootstrap={bootstrap}
                drafts={templateDrafts}
                onDraftChange={handleDraftChange}
                onDraftReset={handleDraftReset}
                onChanged={refreshAll}
                copy={copy}
                locale={locale}
                toast={toast}
              />
            </TabPanel>
          </div>
        </>
      ) : null}
    </div>
  );
}
