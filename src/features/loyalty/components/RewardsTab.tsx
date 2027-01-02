import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Gift,
  History,
  RefreshCw,
} from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import type { ToastItem } from '@/components/ui/toast';
import { useCachedResource } from '@/hooks/useCachedResource';
import { loyaltyApi } from '../api';
import { interpolate, type LoyaltyCopy } from '../copy';
import { errorText, formatDateTime } from '../format';
import type {
  RedemptionListItem,
  RedemptionStatus,
  UiLocale,
} from '../types';

export interface RewardsTabProps {
  copy: LoyaltyCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  refreshToken: number;
  onChanged?: () => void | Promise<void>;
}

const AUTO_REFRESH_MS = 10_000;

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

function pendingTimeLeft(
  item: RedemptionListItem,
  nowMs: number,
  copy: LoyaltyCopy,
): string {
  const expiresMs = new Date(item.expiresAt).getTime();
  if (!Number.isFinite(expiresMs)) return '';
  const remainingMs = expiresMs - nowMs;
  if (remainingMs <= 0) return copy.rewards.expired;
  const minutes = Math.ceil(remainingMs / 60_000);
  if (minutes < 1) return copy.rewards.timeLeftSoon;
  if (minutes < 60) return interpolate(copy.rewards.expiresIn, { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return interpolate(copy.rewards.expiresInHours, { hours });
  const days = Math.max(1, Math.ceil(hours / 24));
  return interpolate(copy.rewards.expiresInDays, { days });
}

export function RewardsTab({
  copy,
  locale,
  toast,
  refreshToken,
  onChanged,
}: RewardsTabProps) {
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
  const redemptions = useMemo(() => redemptionsData ?? [], [redemptionsData]);
  const [historyPage, setHistoryPage] = useState(1);

  const [confirmItem, setConfirmItem] = useState<RedemptionListItem | null>(null);
  const [redeemingCardId, setRedeemingCardId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (refreshToken === 0) return;
    reload();
  }, [refreshToken, reload]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Keep the handover list fresh while the merchant stays on the page.
  useEffect(() => {
    const refreshIfVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      reload();
    };
    const interval = window.setInterval(refreshIfVisible, AUTO_REFRESH_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshIfVisible();
    };
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reload]);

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

  const closeConfirm = () => {
    if (redeemingCardId) return;
    setConfirmItem(null);
  };

  const handleConfirmRedeem = async () => {
    const item = confirmItem;
    if (!item || redeemingCardId) return;
    setRedeemingCardId(item.cardId);
    setActionError(null);
    setSuccessMessage(null);
    try {
      const response = await loyaltyApi.validateRedemption({ cardId: item.cardId });
      const message = interpolate(copy.rewards.validateSuccess, {
        reward: response.redemption.rewardTitle,
        name: response.card.firstName,
      });
      setConfirmItem(null);
      setSuccessMessage(message);
      toast({
        title: copy.rewards.validateSuccessTitle,
        description: message,
        tone: 'success',
      });
      reload();
      void onChanged?.();
    } catch (cause) {
      const rawMessage = errorText(cause, copy.rewards.validateErrorTitle);
      const message = /your own adjustment|self[- ]?redemption/i.test(rawMessage)
        ? copy.rewards.selfRedemptionError
        : /no longer available|not found/i.test(rawMessage)
          ? copy.rewards.unavailableError
          : rawMessage;
      setConfirmItem(null);
      setActionError(message);
      toast({
        title: copy.rewards.validateErrorTitle,
        description: message,
        tone: 'danger',
      });
      reload();
    } finally {
      setRedeemingCardId(null);
    }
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

      {actionError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3.5 py-3 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{actionError}</span>
        </div>
      ) : null}

      {successMessage ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-success-600/30 bg-success-50 px-3.5 py-3 text-[13px] leading-snug text-success-800 dark:bg-success-900/25 dark:text-success-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{successMessage}</span>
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
                  <table className="w-full min-w-[820px] border-collapse text-left">
                    <thead>
                      <tr className="border-b border-line bg-surface-2/60 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                        <th scope="col" className="px-4 py-3">{copy.rewards.customer}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.reward}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.stamps}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.unlockedAt}</th>
                        <th scope="col" className="px-4 py-3">{copy.rewards.expires}</th>
                        <th scope="col" className="px-4 py-3 text-right">{copy.rewards.action}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {pending.map((item) => {
                        const busy = redeemingCardId === item.cardId;
                        return (
                          <tr key={`${item.cardId}-${item.id}`} className="align-middle hover:bg-surface-2/40">
                            <td className="px-4 py-3">
                              <span className="block text-[13px] font-semibold text-ink">
                                {item.customerFirstName}
                              </span>
                              <span className="block font-mono text-[11.5px] text-ink-muted">
                                {item.customerPhoneMasked}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-[13px] text-ink">{item.rewardTitle}</td>
                            <td className="numeric px-4 py-3 text-[12.5px] text-ink-muted">
                              {interpolate(copy.rewards.balanceValue, {
                                balance: item.cardBalance,
                                target: item.cardTargetStamps,
                              })}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-muted">
                              {formatDateTime(item.issuedAt, locale)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-muted">
                              <span className="block">{formatDateTime(item.expiresAt, locale)}</span>
                              <span className="mt-0.5 block text-[11.5px] text-warning-700 dark:text-warning-300">
                                {pendingTimeLeft(item, nowMs, copy)}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                loading={busy}
                                disabled={redeemingCardId !== null && !busy}
                                onClick={() => {
                                  setActionError(null);
                                  setSuccessMessage(null);
                                  setConfirmItem(item);
                                }}
                              >
                                <Gift className="h-3.5 w-3.5" aria-hidden />
                                {busy ? copy.rewards.redeeming : copy.rewards.redeem}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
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
                          <tr key={`${item.id}-${item.cardId}`} className="align-middle hover:bg-surface-2/40">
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

      <Modal
        open={confirmItem !== null}
        onClose={closeConfirm}
        title={copy.rewards.confirmTitle}
        description={copy.rewards.confirmDescription}
        size="sm"
        closeOnBackdrop={false}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={redeemingCardId !== null}
              onClick={closeConfirm}
            >
              {copy.common.cancel}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={redeemingCardId !== null}
              disabled={redeemingCardId !== null}
              onClick={() => void handleConfirmRedeem()}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden />
              {copy.rewards.confirmAction}
            </Button>
          </>
        }
      >
        {confirmItem ? (
          <dl className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                {copy.rewards.customer}
              </dt>
              <dd className="mt-0.5 font-semibold text-ink">{confirmItem.customerFirstName}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                {copy.rewards.reward}
              </dt>
              <dd className="mt-0.5 text-ink">{confirmItem.rewardTitle}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                {copy.rewards.stamps}
              </dt>
              <dd className="mt-0.5 text-ink">
                {interpolate(copy.rewards.balanceValue, {
                  balance: confirmItem.cardBalance,
                  target: confirmItem.cardTargetStamps,
                })}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                {copy.rewards.expires}
              </dt>
              <dd className="mt-0.5 text-ink">
                {formatDateTime(confirmItem.expiresAt, locale)}
              </dd>
            </div>
          </dl>
        ) : null}
      </Modal>
    </div>
  );
}

export default RewardsTab;
