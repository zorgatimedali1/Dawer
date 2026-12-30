import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Gift,
  IdCard,
  MessageSquare,
  QrCode,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton, SkeletonCard } from '@/components/ui/skeleton';
import { TabPanel, Tabs, type TabItem } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useLocale } from '@/hooks/use-t';
import { loyaltyApi } from './api';
import { CardsTab } from './components/CardsTab';
import { KpiCards } from './components/KpiCards';
import { ProgramTab } from './components/ProgramTab';
import { QrPosterTab } from './components/QrPosterTab';
import { RewardsTab } from './components/RewardsTab';
import { TemplatesTab } from './components/TemplatesTab';
import { FALLBACK_DESIGN, normalizeDesign } from './constants';
import { getCopy } from './copy';
import { errorText } from './format';
import type {
  DesignData,
  LoyaltyKpis,
  LoyaltyProgram,
  LoyaltyTab,
  ProgramResponse,
  UiLocale,
} from './types';

const ID_PREFIX = 'loyalty-tab';
const VALID_TABS: readonly LoyaltyTab[] = ['program', 'qr', 'cards', 'rewards', 'templates'];

function initialTabFromUrl(): LoyaltyTab {
  if (typeof window === 'undefined') return 'program';
  const requested = new URLSearchParams(window.location.search).get('tab');
  return VALID_TABS.includes(requested as LoyaltyTab) ? (requested as LoyaltyTab) : 'program';
}

function PageSkeleton({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label={label}>
      <Card className="p-5 sm:p-6">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="mt-2 h-3 w-72 max-w-full" />
        <Skeleton className="mt-4 h-9 w-full max-w-md rounded-md" />
      </Card>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
      <Card className="space-y-3 p-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-28 w-full rounded-lg" />
      </Card>
    </div>
  );
}

export default function LoyaltyPage() {
  const locale = useLocale() as UiLocale;
  const copy = useMemo(() => getCopy(locale), [locale]);
  const { toast } = useToast();

  const [data, setData] = useState<ProgramResponse | null>(null);
  const [design, setDesign] = useState<DesignData>(FALLBACK_DESIGN);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [kpis, setKpis] = useState<LoyaltyKpis | null>(null);
  const [kpiLoading, setKpiLoading] = useState(true);
  const [kpiError, setKpiError] = useState<string | null>(null);

  const [tab, setTab] = useState<LoyaltyTab>(initialTabFromUrl);
  const [refreshToken, setRefreshToken] = useState(0);

  const bootSeq = useRef(0);
  const kpiSeq = useRef(0);

  const loadBootstrap = useCallback(async () => {
    const current = ++bootSeq.current;
    setBootLoading(true);
    setBootError(null);
    try {
      const [programResponse, designResponse] = await Promise.all([
        loyaltyApi.getProgram(),
        loyaltyApi.getDesign().catch(() => FALLBACK_DESIGN),
      ]);
      if (current !== bootSeq.current) return;
      setData(programResponse);
      setDesign(normalizeDesign(designResponse));
    } catch (cause) {
      if (current !== bootSeq.current) return;
      setBootError(errorText(cause, copy.page.loadErrorDescription));
    } finally {
      if (current === bootSeq.current) setBootLoading(false);
    }
  }, [copy.page.loadErrorDescription]);

  const loadKpis = useCallback(async () => {
    const current = ++kpiSeq.current;
    setKpiLoading(true);
    setKpiError(null);
    try {
      const result = await loyaltyApi.getKpis();
      if (current !== kpiSeq.current) return;
      setKpis(result);
    } catch (cause) {
      if (current !== kpiSeq.current) return;
      setKpiError(errorText(cause, copy.kpi.errorTitle));
    } finally {
      if (current === kpiSeq.current) setKpiLoading(false);
    }
  }, [copy.kpi.errorTitle]);

  useEffect(() => {
    void loadBootstrap();
    void loadKpis();
  }, [loadBootstrap, loadKpis]);

  const handleRefresh = () => {
    setRefreshToken((value) => value + 1);
    void Promise.allSettled([loadBootstrap(), loadKpis()]);
  };

  const handleKpisRefresh = useCallback(() => {
    void loadKpis();
  }, [loadKpis]);

  const handleProgramSaved = useCallback(
    (program: LoyaltyProgram) => {
      setData((previous) => (previous ? { ...previous, program } : previous));
      void loadKpis();
    },
    [loadKpis],
  );

  const tabItems = useMemo<TabItem[]>(
    () => [
      {
        value: 'program',
        label: copy.page.tabs.program,
        icon: <Settings2 className="h-4 w-4" aria-hidden />,
      },
      {
        value: 'qr',
        label: copy.page.tabs.qr,
        icon: <QrCode className="h-4 w-4" aria-hidden />,
      },
      {
        value: 'cards',
        label: copy.page.tabs.cards,
        icon: <IdCard className="h-4 w-4" aria-hidden />,
      },
      {
        value: 'rewards',
        label: copy.page.tabs.rewards,
        icon: <Gift className="h-4 w-4" aria-hidden />,
        badge:
          kpis && kpis.pendingRedemptions > 0 ? (
            <Badge size="sm" tone="warning">
              {kpis.pendingRedemptions}
            </Badge>
          ) : undefined,
      },
      {
        value: 'templates',
        label: copy.page.tabs.templates,
        icon: <MessageSquare className="h-4 w-4" aria-hidden />,
      },
    ],
    [copy, kpis],
  );

  const showInitialError = !data && !bootLoading && Boolean(bootError);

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
            onClick={handleRefresh}
            loading={bootLoading || kpiLoading}
            aria-label={copy.page.refreshAria}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.refresh}
          </Button>
        }
      />

      {data && !data.program.active && tab !== 'program' ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{copy.page.inactiveBanner}</span>
        </div>
      ) : null}

      {bootError && data ? (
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

      {bootLoading && !data ? (
        <PageSkeleton label={copy.page.loading} />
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
      ) : data ? (
        <>
          <KpiCards
            kpis={kpis}
            loading={kpiLoading}
            error={kpiError}
            onRetry={() => void loadKpis()}
            copy={copy}
            locale={locale}
          />

          <div className="flex flex-col gap-4">
            <Tabs
              value={tab}
              onChange={(value) => setTab(value as LoyaltyTab)}
              items={tabItems}
              aria-label={copy.page.tabs.aria}
              idPrefix={ID_PREFIX}
            />

            <TabPanel value="program" active={tab} idPrefix={ID_PREFIX}>
              <ProgramTab
                program={data.program}
                business={data.business}
                services={data.services}
                canManage={data.permissions.canManage}
                design={design}
                copy={copy}
                toast={toast}
                onSaved={handleProgramSaved}
              />
            </TabPanel>

            <TabPanel value="qr" active={tab} idPrefix={ID_PREFIX}>
              <QrPosterTab
                program={data.program}
                business={data.business}
                canManage={data.permissions.canManage}
                design={design}
                copy={copy}
                toast={toast}
                refreshToken={refreshToken}
              />
            </TabPanel>

            <TabPanel value="cards" active={tab} idPrefix={ID_PREFIX}>
              <CardsTab
                canManage={data.permissions.canManage}
                copy={copy}
                locale={locale}
                toast={toast}
                refreshToken={refreshToken}
              />
            </TabPanel>

            <TabPanel value="rewards" active={tab} idPrefix={ID_PREFIX}>
              <RewardsTab
                copy={copy}
                locale={locale}
                toast={toast}
                refreshToken={refreshToken}
                onChanged={handleKpisRefresh}
              />
            </TabPanel>

            <TabPanel value="templates" active={tab} idPrefix={ID_PREFIX}>
              <TemplatesTab
                canManage={data.permissions.canManage}
                copy={copy}
                locale={locale}
                toast={toast}
                refreshToken={refreshToken}
              />
            </TabPanel>
          </div>
        </>
      ) : null}
    </div>
  );
}
