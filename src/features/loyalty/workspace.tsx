import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useCachedResource } from '@/hooks/useCachedResource';
import { useLocale } from '@/hooks/use-t';
import { loyaltyApi } from './api';
import { FALLBACK_DESIGN, normalizeDesign } from './constants';
import { getCopy, type LoyaltyCopy } from './copy';
import { errorText } from './format';
import type {
  DesignData,
  LoyaltyKpis,
  LoyaltyProgram,
  ProgramResponse,
  UiLocale,
} from './types';

export const LOYALTY_BOOTSTRAP_KEY = 'loyalty:bootstrap';
export const LOYALTY_KPIS_KEY = 'loyalty:kpis';

type LoyaltyBootstrap = { data: ProgramResponse; design: DesignData };

export interface LoyaltyWorkspaceValue {
  locale: UiLocale;
  copy: LoyaltyCopy;
  data: ProgramResponse | null;
  design: DesignData;
  bootLoading: boolean;
  bootError: string | null;
  kpis: LoyaltyKpis | null;
  kpiLoading: boolean;
  kpiError: string | null;
  refreshToken: number;
  refreshAll: () => void;
  reloadBootstrap: () => void;
  reloadKpis: () => void;
  handleProgramSaved: (program: LoyaltyProgram) => void;
  handleKpisRefresh: () => void;
}

const LoyaltyWorkspaceContext = createContext<LoyaltyWorkspaceValue | null>(null);

/**
 * Shared data layer for the loyalty workspace. Mounted once by the nested
 * /dashboard/loyalty layout so switching between its pages reuses the loaded
 * program + KPIs instead of showing skeletons again, and the read path is
 * stale-while-revalidate via useCachedResource.
 */
export function LoyaltyWorkspaceProvider({ children }: { children: ReactNode }) {
  const locale = useLocale() as UiLocale;
  const copy = useMemo(() => getCopy(locale), [locale]);
  const [refreshToken, setRefreshToken] = useState(0);

  const {
    data: bootstrap,
    loading: bootLoadingRaw,
    error: bootErrorRaw,
    reload: reloadBootstrap,
    mutate: mutateBootstrap,
  } = useCachedResource<LoyaltyBootstrap>(LOYALTY_BOOTSTRAP_KEY, async () => {
    const [programResponse, designResponse] = await Promise.all([
      loyaltyApi.getProgram(),
      loyaltyApi.getDesign().catch(() => FALLBACK_DESIGN),
    ]);
    return { data: programResponse, design: normalizeDesign(designResponse) };
  });

  const {
    data: kpis,
    loading: kpiLoadingRaw,
    updating: kpiUpdating,
    error: kpiErrorRaw,
    reload: reloadKpis,
  } = useCachedResource<LoyaltyKpis>(LOYALTY_KPIS_KEY, () => loyaltyApi.getKpis());

  const refreshAll = useCallback(() => {
    setRefreshToken((value) => value + 1);
    reloadBootstrap();
    reloadKpis();
  }, [reloadBootstrap, reloadKpis]);

  const handleProgramSaved = useCallback(
    (program: LoyaltyProgram) => {
      if (bootstrap) {
        mutateBootstrap({ ...bootstrap, data: { ...bootstrap.data, program } });
      }
      reloadKpis();
    },
    [bootstrap, mutateBootstrap, reloadKpis],
  );

  const handleKpisRefresh = useCallback(() => {
    reloadKpis();
  }, [reloadKpis]);

  const bootError = bootErrorRaw
    ? errorText(new Error(bootErrorRaw), copy.page.loadErrorDescription)
    : null;
  const kpiError = kpiErrorRaw ? errorText(new Error(kpiErrorRaw), copy.kpi.errorTitle) : null;
  const data = bootstrap?.data ?? null;
  const design = bootstrap?.design ?? FALLBACK_DESIGN;

  const value = useMemo<LoyaltyWorkspaceValue>(
    () => ({
      locale,
      copy,
      data,
      design,
      bootLoading: bootLoadingRaw,
      bootError,
      kpis,
      kpiLoading: kpiLoadingRaw || kpiUpdating,
      kpiError,
      refreshToken,
      refreshAll,
      reloadBootstrap,
      reloadKpis,
      handleProgramSaved,
      handleKpisRefresh,
    }),
    [
      locale,
      copy,
      data,
      design,
      bootLoadingRaw,
      bootError,
      kpis,
      kpiLoadingRaw,
      kpiUpdating,
      kpiError,
      refreshToken,
      refreshAll,
      reloadBootstrap,
      reloadKpis,
      handleProgramSaved,
      handleKpisRefresh,
    ],
  );

  return (
    <LoyaltyWorkspaceContext.Provider value={value}>{children}</LoyaltyWorkspaceContext.Provider>
  );
}

export function useLoyaltyWorkspace(): LoyaltyWorkspaceValue {
  const value = useContext(LoyaltyWorkspaceContext);
  if (!value) {
    throw new Error('useLoyaltyWorkspace must be used inside LoyaltyWorkspaceProvider.');
  }
  return value;
}
