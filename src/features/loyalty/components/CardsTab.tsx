import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, IdCard, RefreshCw, Search } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { Progress, type ToastItem } from '@/components/ui/toast';
import { loyaltyApi } from '../api';
import { interpolate, type LoyaltyCopy } from '../copy';
import { errorText, formatDateTime } from '../format';
import type {
  CardFilterStatus,
  CardStatus,
  LoyaltyCard,
  UiLocale,
} from '../types';
import { CardDetailModal } from './CardDetailModal';

export interface CardsTabProps {
  canManage: boolean;
  copy: LoyaltyCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  refreshToken: number;
}

function cardTone(status: CardStatus): BadgeTone {
  if (status === 'active') return 'success';
  if (status === 'reward_ready') return 'warning';
  return 'neutral';
}

export function CardsTab({ canManage, copy, locale, toast, refreshToken }: CardsTabProps) {
  const baseId = useId();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [status, setStatus] = useState<CardFilterStatus>('all');
  const [searchTick, setSearchTick] = useState(0);
  const [cards, setCards] = useState<LoyaltyCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailCardId, setDetailCardId] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  const loadCards = useCallback(async () => {
    const current = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const result = await loyaltyApi.listCards({
        query: debouncedQuery,
        status,
        limit: 100,
      });
      if (current !== seq.current) return;
      setCards(result);
    } catch (cause) {
      if (current !== seq.current) return;
      setError(errorText(cause, copy.cards.errorTitle));
    } finally {
      if (current === seq.current) setLoading(false);
    }
  }, [debouncedQuery, status, copy.cards.errorTitle]);

  useEffect(() => {
    void loadCards();
  }, [loadCards, refreshToken, searchTick]);

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDebouncedQuery(query.trim());
    setSearchTick((tick) => tick + 1);
  };

  const handleCardUpdated = useCallback(
    (updated: LoyaltyCard) => {
      setCards((prev) => {
        const next: LoyaltyCard[] = [];
        for (const card of prev) {
          if (card.id !== updated.id) {
            next.push(card);
            continue;
          }
          if (status === 'all' || updated.status === status) next.push(updated);
        }
        return next;
      });
    },
    [status],
  );

  const filterOptions: ReadonlyArray<{ value: CardFilterStatus; label: string }> = [
    { value: 'all', label: copy.cards.filters.all },
    { value: 'active', label: copy.cards.filters.active },
    { value: 'reward_ready', label: copy.cards.filters.reward_ready },
    { value: 'archived', label: copy.cards.filters.archived },
  ];

  const hasFilters = debouncedQuery.length > 0 || status !== 'all';

  return (
    <div className="flex flex-col gap-5">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">{copy.cards.title}</h2>
        <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-ink-muted">
          {copy.cards.description}
        </p>
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <form
            className="flex w-full max-w-xl flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={handleSearchSubmit}
          >
            <Field label={copy.cards.searchLabel} htmlFor={`${baseId}-search`} className="min-w-0 flex-1">
              <Input
                id={`${baseId}-search`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={copy.cards.searchPlaceholder}
                iconStart={<Search aria-hidden />}
                autoComplete="off"
              />
            </Field>
            <Button type="submit" variant="primary" size="md" className="sm:shrink-0">
              <Search className="h-4 w-4" aria-hidden />
              {copy.cards.searchSubmit}
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <div className="dw-scroll max-w-full overflow-x-auto">
              <SegmentedControl<CardFilterStatus>
                value={status}
                onChange={setStatus}
                options={filterOptions}
                size="sm"
                aria-label={copy.cards.filterAria}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadCards()}
              loading={loading && cards.length > 0}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              {copy.common.refresh}
            </Button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] text-ink-subtle">
            {interpolate(copy.cards.count, { count: cards.length })}
          </span>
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
            <Button type="button" variant="outline" size="xs" onClick={() => void loadCards()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              {copy.common.retry}
            </Button>
          </div>
        ) : null}

        {loading && cards.length === 0 && !error ? (
          <Card className="overflow-hidden p-4" aria-busy="true">
            <div className="flex flex-col gap-3">
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} className="h-12 w-full rounded-lg" />
              ))}
            </div>
          </Card>
        ) : cards.length === 0 && !error ? (
          <Card>
            <EmptyState
              icon={IdCard}
              title={hasFilters ? copy.cards.emptyFilteredTitle : copy.cards.emptyTitle}
              description={
                hasFilters ? copy.cards.emptyFilteredDescription : copy.cards.emptyDescription
              }
              size="sm"
            />
          </Card>
        ) : cards.length > 0 ? (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto" aria-busy={loading || undefined}>
              <table className="w-full min-w-[860px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-surface-2/60 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
                    <th scope="col" className="px-4 py-3">{copy.cards.columns.client}</th>
                    <th scope="col" className="px-4 py-3">{copy.cards.columns.phone}</th>
                    <th scope="col" className="px-4 py-3">{copy.cards.columns.stamps}</th>
                    <th scope="col" className="px-4 py-3">{copy.cards.columns.lifetime}</th>
                    <th scope="col" className="px-4 py-3">{copy.cards.columns.status}</th>
                    <th scope="col" className="px-4 py-3">{copy.cards.columns.rewardExpiry}</th>
                    <th scope="col" className="px-4 py-3">{copy.cards.columns.nextCredit}</th>
                    <th scope="col" className="px-4 py-3 text-right">{copy.cards.columns.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {cards.map((card) => {
                    const progress =
                      card.targetStamps > 0 ? (card.balance / card.targetStamps) * 100 : 0;
                    return (
                      <tr key={card.id} className="align-middle hover:bg-surface-2/40">
                        <td className="px-4 py-3">
                          <span className="text-[13px] font-semibold text-ink">
                            {card.firstName}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-mono text-[12px] text-ink-muted">{card.phone}</span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="min-w-[92px]">
                            <span className="numeric text-[12.5px] font-semibold text-ink">
                              {interpolate(copy.cards.stampsValue, {
                                balance: card.balance,
                                target: card.targetStamps,
                              })}
                            </span>
                            <Progress
                              value={progress}
                              className="mt-1.5 w-24"
                              label={copy.cards.columns.stamps}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="numeric text-[12.5px] text-ink-muted">
                            {card.lifetimeStamps}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <Badge size="sm" tone={cardTone(card.status)} dot>
                            {copy.status.cards[card.status]}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-muted">
                          {card.rewardExpiresAt
                            ? formatDateTime(card.rewardExpiresAt, locale)
                            : copy.common.none}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-muted">
                          {card.nextCreditAt
                            ? formatDateTime(card.nextCreditAt, locale)
                            : copy.cards.nextCreditNone}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => setDetailCardId(card.id)}
                            aria-label={interpolate(copy.cards.detailAria, {
                              name: card.firstName,
                            })}
                          >
                            {copy.cards.detail}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        ) : null}
      </div>

      <CardDetailModal
        cardId={detailCardId}
        onClose={() => setDetailCardId(null)}
        onCardUpdated={handleCardUpdated}
        copy={copy}
        locale={locale}
        toast={toast}
      />
      {!canManage ? <span className="sr-only">{copy.common.readOnly}</span> : null}
    </div>
  );
}

export default CardsTab;
