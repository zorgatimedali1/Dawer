import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  RefreshCw,
  Ticket,
} from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import type { ToastItem } from '@/components/ui/toast';
import { useCachedResource } from '@/hooks/useCachedResource';
import { loyaltyApi } from '../api';
import { interpolate, type LoyaltyCopy } from '../copy';
import { errorText, formatDateTime, minutesUntil } from '../format';
import type {
  RedemptionListItem,
  RedemptionStatus,
  RedemptionValidateResult,
  UiLocale,
} from '../types';

export interface RewardsTabProps {
  copy: LoyaltyCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  refreshToken: number;
  onChanged?: () => void | Promise<void>;
}

function displayStatus(item: RedemptionListItem): RedemptionStatus {
  if (item.status === 'issued' && !item.codeActive) return 'expired';
  return item.status;
}

function redemptionTone(status: RedemptionStatus): BadgeTone {
  if (status === 'redeemed') return 'success';
  if (status === 'issued') return 'info';
  if (status === 'expired') return 'danger';
  return 'neutral';
}

export function RewardsTab({
  copy,
  locale,
  toast,
  refreshToken,
  onChanged,
}: RewardsTabProps) {
  const baseId = useId();
  const {
    data: redemptionsData,
    loading,
    updating,
    error,
    reload,
  } = useCachedResource<RedemptionListItem[]>('loyalty:redemptions', async () => {
    const response = await loyaltyApi.listRedemptions('all', 200);
    return response.redemptions;
  });
  const redemptions = redemptionsData ?? [];
  const [historyPage, setHistoryPage] = useState(1);

  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [result, setResult] = useState<RedemptionValidateResult | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (refreshToken === 0) return;
    reload();
  }, [refreshToken, reload]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const pending = useMemo(
    () => redemptions.filter((item) => item.status === 'issued' && item.codeActive),
    [redemptions],
  );
  const history = useMemo(
    () => redemptions.filter((item) => !(item.status === 'issued' && item.codeActive)),
    [redemptions],
  );

  const HISTORY_PAGE_SIZE = 20;
  const historyPageCount = Math.max(1, Math.ceil(history.length / HISTORY_PAGE_SIZE));
  const currentHistoryPage = Math.min(historyPage, historyPageCount);
  const visibleHistory = history.slice(
    (currentHistoryPage - 1) * HISTORY_PAGE_SIZE,
    currentHistoryPage * HISTORY_PAGE_SIZE,
  );

  const handleValidate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (validating) return;
    const cleaned = code.trim();
    if (!cleaned) {
      setCodeError(copy.rewards.codeRequired);
      return;
    }
    setCodeError(null);
    setValidationError(null);
    setValidating(true);
    try {
      const response = await loyaltyApi.validateRedemption(cleaned);
      setResult(response);
      setCode('');
      toast({
        title: copy.rewards.validateSuccessTitle,
        description: interpolate(copy.rewards.validateSuccess, {
          reward: response.redemption.rewardTitle,
          name: response.card.firstName,
        }),
        tone: 'success',
      });
      reload();
      void onChanged?.();
    } catch (cause) {
      const rawMessage = errorText(cause, copy.rewards.validateErrorTitle);
      const message = /your own adjustment|self[- ]?redemption/i.test(rawMessage)
        ? copy.rewards.selfRedemptionError
        : rawMessage;
      setValidationError(message);
      toast({
        title: copy.rewards.validateErrorTitle,
        description: message,
        tone: 'danger',
      });
      reload();
    } finally {
      setValidating(false);
    }
  };

  const codeTimeLeft = (item: RedemptionListItem): string => {
    const minutes = minutesUntil(item.codeExpiresAt, nowMs);
    if (minutes <= 0) return copy.rewards.expired;
    if (minutes < 1) return copy.rewards.timeLeftSoon;
    return interpolate(copy.rewards.expiresIn, { minutes });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
            {copy.rewards.title}
          </h2>
          <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-ink-muted">
            {copy.rewards.description}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={reload}
          loading={updating && redemptions.length > 0}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          {copy.rewards.refresh}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-brand-700 dark:text-accent-bright">
              <Ticket className="h-4 w-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <h3 className="text-[14px] font-semibold text-ink">{copy.rewards.validateTitle}</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                {copy.rewards.validateDescription}
              </p>
            </div>
          </div>

          <form className="mt-4 flex flex-col gap-3" onSubmit={(event) => void handleValidate(event)}>
            {validationError ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{validationError}</span>
              </p>
            ) : null}
            <Field
              label={copy.rewards.codeLabel}
              htmlFor={`${baseId}-code`}
              error={codeError}
              required
            >
              <Input
                id={`${baseId}-code`}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                  setCodeError(null);
                  setValidationError(null);
                }}
                placeholder={copy.rewards.codePlaceholder}
                aria-label={copy.rewards.codeAria}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={32}
                inputSize="lg"
                disabled={validating}
                className="font-mono uppercase tracking-[0.12em]"
              />
            </Field>
            <div>
              <Button type="submit" variant="primary" size="sm" loading={validating} disabled={validating}>
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                {validating ? copy.rewards.validating : copy.rewards.validate}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-[14px] font-semibold text-ink">{copy.rewards.validateResultTitle}</h3>
            {result ? (
              <Badge size="sm" tone="success" dot>
                {copy.status.redemptions.redeemed}
              </Badge>
            ) : null}
          </div>
          {result ? (
            <div className="mt-3 space-y-2.5">
              <div className="flex items-start gap-2 rounded-lg border border-success-600/30 bg-success-50 px-3 py-2.5 text-[13px] leading-relaxed text-success-800 dark:bg-success-900/25 dark:text-success-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold">
                    {interpolate(copy.rewards.validateSuccess, {
                      reward: result.redemption.rewardTitle,
                      name: result.card.firstName,
                    })}
                  </p>
                  <p>
                    {interpolate(copy.rewards.validateSuccessBalance, {
                      balance: result.card.balance,
                      target: result.card.targetStamps,
                    })}
                  </p>
                </div>
              </div>
              <p className="text-[12.5px] text-ink-muted">
                {copy.rewards.reward}: <span className="font-medium text-ink">{result.redemption.rewardTitle}</span>
              </p>
              <p className="text-[12.5px] text-ink-muted">
                {copy.rewards.redeemedAt}:{' '}
                <span className="font-medium text-ink">
                  {formatDateTime(result.redemption.redeemedAt, locale)}
                </span>
              </p>
            </div>
          ) : (
            <p className="mt-3 text-[13px] leading-relaxed text-ink-muted">
              {copy.rewards.validateDescription}
            </p>
          )}
        </Card>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-3 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{error}</span>
          </span>
          <Button type="button" variant="outline" size="xs" onClick={reload}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </div>
      ) : null}

      {loading && redemptions.length === 0 && !error ? (
        <Card className="p-4" aria-busy="true">
          <div className="flex flex-col gap-3">
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
        </Card>
      ) : (
        <>
          <section className="flex flex-col gap-3" aria-label={copy.rewards.pendingTitle}>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[14px] font-semibold text-ink">{copy.rewards.pendingTitle}</h3>
                <p className="mt-0.5 text-[12.5px] text-ink-muted">
                  {copy.rewards.pendingDescription}
                </p>
              </div>
              <Badge size="sm" tone={pending.length > 0 ? 'warning' : 'neutral'}>
                {interpolate(copy.rewards.pendingCount, { count: pending.length })}
              </Badge>
            </div>

            {pending.length === 0 ? (
              <Card>
                <EmptyState
                  icon={Clock}
                  title={copy.rewards.pendingEmpty}
                  description={copy.rewards.pendingEmptyDescription}
                  size="sm"
                />
              </Card>
            ) : (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-line bg-surface-2/60 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                        <th scope="col" className="px-4 py-3">{copy.rewards.customer}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.phone}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.reward}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.balance}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.codeExpires}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.status}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {pending.map((item) => (
                        <tr key={item.id} className="align-middle hover:bg-surface-2/40">
                          <td className="px-4 py-3 text-[13px] font-semibold text-ink">
                            {item.customerFirstName}
                          </td>
                          <td className="px-4 py-3 font-mono text-[12px] text-ink-muted">
                            {item.customerPhoneMasked}
                          </td>
                          <td className="px-4 py-3 text-[13px] text-ink">{item.rewardTitle}</td>
                          <td className="numeric px-4 py-3 text-[12.5px] text-ink-muted">
                            {item.cardBalance}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-muted">
                            <span className="block">{formatDateTime(item.codeExpiresAt, locale)}</span>
                            <span className="mt-0.5 block text-[11.5px] text-warning-700 dark:text-warning-300">
                              {codeTimeLeft(item)}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <Badge size="sm" tone={redemptionTone(displayStatus(item))} dot>
                              {copy.status.redemptions[displayStatus(item)]}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </section>

          <section className="flex flex-col gap-3" aria-label={copy.rewards.historyTitle}>
            <div className="min-w-0">
              <h3 className="text-[14px] font-semibold text-ink">{copy.rewards.historyTitle}</h3>
              <p className="mt-0.5 text-[12.5px] text-ink-muted">{copy.rewards.historyDescription}</p>
            </div>

            {history.length === 0 ? (
              <Card>
                <EmptyState
                  icon={History}
                  title={copy.rewards.historyEmpty}
                  description={copy.rewards.historyDescription}
                  size="sm"
                />
              </Card>
            ) : (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-line bg-surface-2/60 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                        <th scope="col" className="px-4 py-3">{copy.rewards.customer}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.reward}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.status}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.issuedAt}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.expires}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.redeemedAt}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {visibleHistory.map((item) => {
                        const status = displayStatus(item);
                        return (
                          <tr key={item.id} className="align-middle hover:bg-surface-2/40">
                            <td className="px-4 py-3">
                              <span className="block text-[13px] font-semibold text-ink">
                                {item.customerFirstName}
                              </span>
                              <span className="block font-mono text-[11.5px] text-ink-muted">
                                {item.customerPhoneMasked}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-[13px] text-ink">{item.rewardTitle}</td>
                            <td className="px-4 py-3">
                              <Badge size="sm" tone={redemptionTone(status)} dot>
                                {copy.status.redemptions[status]}
                              </Badge>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-muted">
                              {formatDateTime(item.issuedAt, locale)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-muted">
                              {formatDateTime(item.expiresAt, locale)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-muted">
                              {item.redeemedAt
                                ? formatDateTime(item.redeemedAt, locale)
                                : copy.common.none}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {historyPageCount > 1 ? (
                  <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={currentHistoryPage <= 1}
                      onClick={() => setHistoryPage((value) => Math.max(1, value - 1))}
                    >
                      {copy.common.previous}
                    </Button>
                    <span className="text-[12px] text-ink-subtle">
                      {interpolate(copy.common.pageOf, {
                        page: currentHistoryPage,
                        pages: historyPageCount,
                      })}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={currentHistoryPage >= historyPageCount}
                      onClick={() => setHistoryPage((value) => Math.min(historyPageCount, value + 1))}
                    >
                      {copy.common.next}
                    </Button>
                  </div>
                ) : null}
              </Card>
            )}
          </section>
        </>
      )}

    </div>
  );
}

export default RewardsTab;
