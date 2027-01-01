import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Ticket,
} from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton, SkeletonText } from '@/components/ui/skeleton';
import { Progress, type ToastItem } from '@/components/ui/toast';
import { loyaltyApi } from '../api';
import { interpolate, type LoyaltyCopy } from '../copy';
import {
  errorText,
  formatDateTime,
  newIdempotencyKey,
  parseInteger,
} from '../format';
import type {
  CardDetail,
  CardRedemption,
  CardStatus,
  LoyaltyCard,
  RedemptionStatus,
  UiLocale,
} from '../types';
import { ConfirmModal } from './ConfirmModal';

export interface CardDetailModalProps {
  cardId: string | null;
  onClose: () => void;
  onCardUpdated: (card: LoyaltyCard) => void;
  canAdjustCards: boolean;
  copy: LoyaltyCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
}

function cardTone(status: CardStatus): BadgeTone {
  if (status === 'active') return 'success';
  if (status === 'reward_ready') return 'warning';
  return 'neutral';
}

function redemptionTone(status: RedemptionStatus): BadgeTone {
  if (status === 'redeemed') return 'success';
  if (status === 'issued') return 'info';
  if (status === 'cancelled') return 'neutral';
  return 'danger';
}

interface CardDetailBodyProps {
  detail: CardDetail;
  onDetailChange: (detail: CardDetail) => void;
  onCardUpdated: (card: LoyaltyCard) => void;
  canAdjustCards: boolean;
  copy: LoyaltyCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
}

function CardDetailBody({
  detail,
  onDetailChange,
  onCardUpdated,
  canAdjustCards,
  copy,
  locale,
  toast,
}: CardDetailBodyProps) {
  const baseId = useId();
  const { card } = detail;
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [deltaError, setDeltaError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [adjustNotice, setAdjustNotice] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  const idempotencyKeyRef = useRef(newIdempotencyKey());

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const adjustDisabled = card.status !== 'active';
  const progress = card.targetStamps > 0 ? (card.balance / card.targetStamps) * 100 : 0;

  const stepDelta = (step: number) => {
    const current = parseInteger(delta) ?? 0;
    const next = Math.max(-50, Math.min(50, current + step));
    setDelta(String(next));
    setDeltaError(null);
    setAdjustError(null);
    setAdjustNotice(null);
  };

  const handleAdjust = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (adjustDisabled || adjusting) return;
    const parsedDelta = parseInteger(delta);
    const trimmedReason = reason.trim();
    const nextDeltaError =
      parsedDelta === null || parsedDelta === 0 || parsedDelta < -50 || parsedDelta > 50
        ? copy.cardDetail.deltaInvalid
        : null;
    const nextReasonError = !trimmedReason
      ? copy.cardDetail.reasonRequired
      : trimmedReason.length > 240
        ? copy.cardDetail.reasonTooLong
        : null;
    setDeltaError(nextDeltaError);
    setReasonError(nextReasonError);
    setAdjustError(null);
    setAdjustNotice(null);
    if (nextDeltaError || nextReasonError || parsedDelta === null) return;

    setAdjusting(true);
    try {
      const updated = await loyaltyApi.adjustCard(card.id, {
        delta: parsedDelta,
        reason: trimmedReason,
        idempotencyKey: idempotencyKeyRef.current,
      });
      onDetailChange(updated);
      onCardUpdated(updated.card);
      idempotencyKeyRef.current = newIdempotencyKey();
      setDelta('');
      setReason('');
      if (updated.replayed) {
        setAdjustNotice(copy.cardDetail.adjustReplayed);
        toast({
          title: copy.cardDetail.adjustSuccess,
          description: copy.cardDetail.adjustReplayed,
          tone: 'success',
        });
      } else {
        toast({
          title: copy.cardDetail.adjustSuccess,
          description: copy.cardDetail.adjustSuccessDescription,
          tone: 'success',
        });
      }
    } catch (cause) {
      const message = errorText(cause, copy.cardDetail.adjustError);
      setAdjustError(message);
      toast({
        title: copy.cardDetail.adjustError,
        description: message,
        tone: 'danger',
      });
    } finally {
      setAdjusting(false);
    }
  };

  const handleCancelReward = async () => {
    if (cancelBusy) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      const trimmedReason = cancelReason.trim();
      const updated = trimmedReason
        ? await loyaltyApi.cancelReward(card.id, trimmedReason)
        : await loyaltyApi.cancelReward(card.id);
      onDetailChange(updated);
      onCardUpdated(updated.card);
      setCancelOpen(false);
      setCancelReason('');
      toast({
        title: copy.cardDetail.cancelRewardSuccess,
        description: copy.cardDetail.cancelRewardSuccessDescription,
        tone: 'success',
      });
    } catch (cause) {
      const message = errorText(cause, copy.cardDetail.cancelRewardError);
      setCancelError(message);
      toast({
        title: copy.cardDetail.cancelRewardError,
        description: message,
        tone: 'danger',
      });
    } finally {
      setCancelBusy(false);
    }
  };

  const renderRedemption = (redemption: CardRedemption) => (
    <li key={redemption.id} className="rounded-lg border border-line bg-surface-2/40 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 break-words text-[13px] font-semibold text-ink">
          {redemption.rewardTitle}
        </p>
        <Badge size="sm" tone={redemptionTone(redemption.status)}>
          {copy.status.redemptions[redemption.status]}
        </Badge>
      </div>
      <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-muted">
        <div className="flex gap-1">
          <dt>{copy.rewards.issuedAt}:</dt>
          <dd className="font-medium text-ink-muted">{formatDateTime(redemption.issuedAt, locale)}</dd>
        </div>
        <div className="flex gap-1">
          <dt>{copy.rewards.expires}:</dt>
          <dd className="font-medium text-ink-muted">{formatDateTime(redemption.expiresAt, locale)}</dd>
        </div>
        {redemption.redeemedAt ? (
          <div className="flex gap-1">
            <dt>{copy.rewards.redeemedAt}:</dt>
            <dd className="font-medium text-ink-muted">
              {formatDateTime(redemption.redeemedAt, locale)}
            </dd>
          </div>
        ) : null}
      </dl>
    </li>
  );

  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-lg border border-line bg-surface-2/30 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="numeric text-[24px] font-semibold leading-none tracking-[-0.03em] text-ink">
                {card.balance}
              </span>
              <span className="text-[13px] text-ink-muted">/ {card.targetStamps}</span>
              <Badge size="sm" tone={cardTone(card.status)} dot>
                {copy.status.cards[card.status]}
              </Badge>
            </div>
            <p className="mt-2 text-[12.5px] text-ink-subtle">
              {copy.cardDetail.memberSince}: {formatDateTime(card.createdAt, locale)}
            </p>
          </div>
          {canAdjustCards && card.status === 'reward_ready' ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                setCancelOpen(true);
                setCancelError(null);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              {copy.cardDetail.cancelReward}
            </Button>
          ) : null}
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="font-medium text-ink">{copy.cardDetail.progressLabel}</span>
            <span className="font-semibold text-ink-muted">
              {interpolate(copy.cards.stampsValue, {
                balance: card.balance,
                target: card.targetStamps,
              })}
            </span>
          </div>
          <Progress value={progress} label={copy.cardDetail.progressLabel} />
        </div>

        <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-line pt-4 text-[12.5px] sm:grid-cols-2">
          <div>
            <dt className="text-ink-subtle">{copy.cardDetail.phone}</dt>
            <dd className="mt-0.5 font-medium text-ink">{card.phone}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">{copy.cardDetail.locale}</dt>
            <dd className="mt-0.5 font-medium text-ink">{copy.locales[card.preferredLocale]}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">{copy.cardDetail.lifetime}</dt>
            <dd className="mt-0.5 font-medium text-ink">{card.lifetimeStamps}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">{copy.cardDetail.remaining}</dt>
            <dd className="mt-0.5 font-medium text-ink">{card.stampsRemaining}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">{copy.cardDetail.lastCredit}</dt>
            <dd className="mt-0.5 font-medium text-ink">{formatDateTime(card.lastCreditAt, locale)}</dd>
          </div>
          <div>
            <dt className="text-ink-subtle">{copy.cardDetail.nextCredit}</dt>
            <dd className="mt-0.5 font-medium text-ink">
              {card.nextCreditAt ? formatDateTime(card.nextCreditAt, locale) : copy.cards.nextCreditNone}
            </dd>
          </div>
          {card.status === 'reward_ready' ? (
            <>
              <div>
                <dt className="text-ink-subtle">{copy.cardDetail.rewardUnlocked}</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {formatDateTime(card.rewardUnlockedAt, locale)}
                </dd>
              </div>
              <div>
                <dt className="text-ink-subtle">{copy.cardDetail.rewardExpiry}</dt>
                <dd className="mt-0.5 font-medium text-warning-800 dark:text-warning-200">
                  {formatDateTime(card.rewardExpiresAt, locale)}
                </dd>
              </div>
            </>
          ) : (
            <div className="sm:col-span-2">
              <dt className="text-ink-subtle">{copy.cardDetail.rewardExpiry}</dt>
              <dd className="mt-0.5 font-medium text-ink-muted">{copy.cardDetail.noReward}</dd>
            </div>
          )}
        </dl>
      </section>

      {canAdjustCards ? (
      <section className="rounded-lg border border-line p-4">
        <h3 className="text-[14px] font-semibold text-ink">{copy.cardDetail.adjustTitle}</h3>
        <p className="mt-1 text-[12.5px] leading-relaxed text-ink-muted">
          {copy.cardDetail.adjustDescription}
        </p>

        {adjustDisabled ? (
          <p
            role="status"
            className="mt-3 flex items-start gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3 py-2.5 text-[12.5px] leading-snug text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0">
              {card.status === 'reward_ready'
                ? copy.cardDetail.adjustDisabledReward
                : copy.cardDetail.adjustDisabledArchived}
            </span>
          </p>
        ) : null}

        <form className="mt-3 flex flex-col gap-3" onSubmit={(event) => void handleAdjust(event)}>
          {adjustError ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[12.5px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{adjustError}</span>
            </p>
          ) : null}
          {adjustNotice ? (
            <p
              role="status"
              className="flex items-start gap-2 rounded-lg border border-success-600/30 bg-success-50 px-3 py-2.5 text-[12.5px] leading-snug text-success-800 dark:bg-success-900/25 dark:text-success-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{adjustNotice}</span>
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)]">
            <Field
              label={copy.cardDetail.deltaLabel}
              htmlFor={`${baseId}-delta`}
              hint={copy.cardDetail.deltaHint}
              error={deltaError}
              required
            >
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => stepDelta(-1)}
                  disabled={adjustDisabled || adjusting}
                  aria-label={copy.cardDetail.decrease}
                >
                  <Minus className="h-3.5 w-3.5" aria-hidden />
                </Button>
                <Input
                  id={`${baseId}-delta`}
                  type="number"
                  inputMode="numeric"
                  min={-50}
                  max={50}
                  step={1}
                  value={delta}
                  onChange={(event) => {
                    setDelta(event.target.value);
                    setDeltaError(null);
                    setAdjustError(null);
                    setAdjustNotice(null);
                  }}
                  disabled={adjustDisabled || adjusting}
                  aria-invalid={Boolean(deltaError) || undefined}
                  className="text-center"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => stepDelta(1)}
                  disabled={adjustDisabled || adjusting}
                  aria-label={copy.cardDetail.increase}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                </Button>
              </div>
            </Field>

            <Field
              label={copy.cardDetail.reasonLabel}
              htmlFor={`${baseId}-reason`}
              error={reasonError}
              required
            >
              <Input
                id={`${baseId}-reason`}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  setReasonError(null);
                  setAdjustError(null);
                  setAdjustNotice(null);
                }}
                placeholder={copy.cardDetail.reasonPlaceholder}
                maxLength={260}
                disabled={adjustDisabled || adjusting}
                aria-invalid={Boolean(reasonError) || undefined}
              />
            </Field>
          </div>

          <div>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={adjusting}
              disabled={adjustDisabled || adjusting}
            >
              {adjusting ? copy.cardDetail.adjusting : copy.cardDetail.adjustSubmit}
            </Button>
          </div>
        </form>
      </section>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="min-w-0">
          <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <History className="h-4 w-4 text-ink-subtle" aria-hidden />
            {copy.cardDetail.eventsTitle}
          </h3>
          {detail.events.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-ink-subtle">{copy.cardDetail.eventsEmpty}</p>
          ) : (
            <ul className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
              {detail.events.map((event) => (
                <li
                  key={event.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-line bg-surface-2/30 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge size="sm" tone="neutral">
                        {copy.eventTypes[event.type]}
                      </Badge>
                      {event.delta !== 0 ? (
                        <span
                          className={
                            event.delta > 0
                              ? 'numeric text-[12px] font-semibold text-success-700 dark:text-success-300'
                              : 'numeric text-[12px] font-semibold text-danger-700 dark:text-danger-300'
                          }
                        >
                          {event.delta > 0 ? '+' : ''}
                          {event.delta}
                        </span>
                      ) : null}
                    </div>
                    {event.note ? (
                      <p className="mt-1 break-words text-[12.5px] text-ink-muted">{event.note}</p>
                    ) : null}
                    <p className="mt-0.5 text-[11.5px] text-ink-subtle">
                      {copy.sources[event.source]} · {formatDateTime(event.createdAt, locale)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="min-w-0">
          <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <Ticket className="h-4 w-4 text-ink-subtle" aria-hidden />
            {copy.cardDetail.redemptionsTitle}
          </h3>
          {detail.redemptions.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-ink-subtle">{copy.cardDetail.redemptionsEmpty}</p>
          ) : (
            <ul className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
              {detail.redemptions.map(renderRedemption)}
            </ul>
          )}
        </section>
      </div>

      <ConfirmModal
        open={cancelOpen}
        title={copy.cardDetail.cancelRewardTitle}
        description={copy.cardDetail.cancelRewardBody}
        confirmLabel={copy.cardDetail.cancelRewardConfirm}
        cancelLabel={copy.common.cancel}
        loading={cancelBusy}
        onConfirm={() => void handleCancelReward()}
        onClose={() => {
          if (!cancelBusy) {
            setCancelOpen(false);
            setCancelError(null);
          }
        }}
      >
        {cancelError ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[12.5px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{cancelError}</span>
          </p>
        ) : null}
        <Field
          label={copy.cardDetail.cancelRewardReasonLabel}
          htmlFor={`${baseId}-cancel-reason`}
        >
          <Textarea
            id={`${baseId}-cancel-reason`}
            rows={2}
            value={cancelReason}
            onChange={(event) => setCancelReason(event.target.value)}
            placeholder={copy.cardDetail.cancelRewardReasonPlaceholder}
            maxLength={240}
            disabled={cancelBusy}
          />
        </Field>
      </ConfirmModal>
    </div>
  );
}

export function CardDetailModal({
  cardId,
  onClose,
  onCardUpdated,
  canAdjustCards,
  copy,
  locale,
  toast,
}: CardDetailModalProps) {
  const [detail, setDetail] = useState<CardDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const loadDetail = useCallback(async () => {
    if (!cardId) return;
    const current = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const result = await loyaltyApi.getCard(cardId);
      if (current !== seq.current) return;
      setDetail(result);
    } catch (cause) {
      if (current !== seq.current) return;
      setError(errorText(cause, copy.cardDetail.errorTitle));
    } finally {
      if (current === seq.current) setLoading(false);
    }
  }, [cardId, copy.cardDetail.errorTitle]);

  useEffect(() => {
    if (!cardId) {
      seq.current += 1;
      return;
    }
    void loadDetail();
  }, [cardId, loadDetail]);

  const visibleDetail = cardId && detail?.card.id === cardId ? detail : null;
  const title = visibleDetail
    ? interpolate(copy.cardDetail.title, { name: visibleDetail.card.firstName })
    : copy.cards.detail;
  const description = visibleDetail
    ? interpolate(copy.cardDetail.description, {
        phone: visibleDetail.card.phone,
        status: copy.status.cards[visibleDetail.card.status],
      })
    : undefined;

  return (
    <Modal
      open={Boolean(cardId)}
      onClose={onClose}
      title={title}
      description={description}
      size="lg"
      closeOnBackdrop={!loading}
    >
      {loading && !visibleDetail ? (
        <div className="flex flex-col gap-4" aria-busy="true">
          <Skeleton className="h-28 w-full rounded-lg" />
          <SkeletonText lines={4} />
          <Skeleton className="h-36 w-full rounded-lg" />
        </div>
      ) : error && !visibleDetail ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-lg border border-warning-600/30 bg-warning-50 p-4 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <span className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{error}</span>
          </span>
          <Button type="button" variant="outline" size="xs" onClick={() => void loadDetail()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </div>
      ) : visibleDetail ? (
        <>
          {error ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[12.5px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
            >
              <span className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{error}</span>
              </span>
              <Button type="button" variant="outline" size="xs" onClick={() => void loadDetail()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                {copy.common.retry}
              </Button>
            </div>
          ) : null}
          <CardDetailBody
            detail={visibleDetail}
            onDetailChange={setDetail}
            onCardUpdated={onCardUpdated}
            canAdjustCards={canAdjustCards}
            copy={copy}
            locale={locale}
            toast={toast}
          />
        </>
      ) : (
        <div className="flex flex-col gap-4" aria-busy="true">
          <Skeleton className="h-28 w-full rounded-lg" />
          <SkeletonText lines={4} />
        </div>
      )}
    </Modal>
  );
}

export default CardDetailModal;
