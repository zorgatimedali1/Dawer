import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Ban, Eye, RefreshCw, Search, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeadCell,
  TableRow,
  TableWrap,
} from '@/components/ui/table';
import type { ToastItem } from '@/components/ui/toast';
import { retentionApi } from '../api';
import { interpolate, templateLocaleLabel, type RetentionCopy } from '../copy';
import { formatAnyDate } from '../format';
import type { RetentionCustomer, RetentionService, UiLocale } from '../types';
import { CustomerDetailModal } from './CustomerDetailModal';
import { OptOutModal } from './OptOutModal';

export interface ClientsTabProps {
  services: RetentionService[];
  copy: RetentionCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  onMutated: () => void | Promise<void>;
}

export function ClientsTab({ services, copy, locale, toast, onMutated }: ClientsTabProps) {
  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<RetentionCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [optOutTarget, setOptOutTarget] = useState<RetentionCustomer | null>(null);

  const reload = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    let cancelled = false;
    const trimmed = query.trim();
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(
      () => {
        retentionApi
          .listCustomers(trimmed || undefined, 100)
          .then((list) => {
            if (cancelled) return;
            setCustomers(list);
            setLoading(false);
          })
          .catch((cause: unknown) => {
            if (cancelled) return;
            setError(
              cause instanceof Error && cause.message ? cause.message : copy.clients.errorTitle,
            );
            setLoading(false);
          });
      },
      trimmed ? 250 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, reloadKey, copy]);

  const handleChanged = async () => {
    reload();
    await onMutated();
  };

  const handleOptOutDone = async () => {
    setOptOutTarget(null);
    reload();
    await onMutated();
  };

  const visitsText = (customer: RetentionCustomer) =>
    typeof customer.visitCount === 'number'
      ? interpolate(copy.clients.visitsCount, { count: customer.visitCount })
      : copy.common.none;

  const lastVisitText = (customer: RetentionCustomer) =>
    customer.lastVisitAt ? formatAnyDate(customer.lastVisitAt, locale) : copy.common.none;

  const statusBadge = (customer: RetentionCustomer) => (
    <div className="flex flex-wrap items-center gap-1.5">
      {customer.doNotContact ? (
        <Badge tone="danger" size="sm" dot>
          {copy.clients.dnc}
        </Badge>
      ) : null}
      {customer.status === 'archived' ? (
        <Badge tone="neutral" size="sm">
          {copy.clients.archived}
        </Badge>
      ) : !customer.doNotContact ? (
        <Badge tone="outline" size="sm" dot>
          {copy.clients.active}
        </Badge>
      ) : null}
    </div>
  );

  const actionButtons = (customer: RetentionCustomer, compact: boolean) => (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setDetailId(customer.id)}
        aria-label={interpolate(copy.clients.detailAria, { name: customer.fullName })}
      >
        <Eye className="h-4 w-4" aria-hidden />
        {compact ? null : copy.clients.detailAction}
      </Button>
      {!customer.doNotContact ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setOptOutTarget(customer)}
          aria-label={interpolate(copy.clients.optOutAria, { name: customer.fullName })}
          className="text-danger-700 hover:bg-danger-50 hover:text-danger-800 dark:text-danger-300 dark:hover:bg-danger-900/30"
        >
          <Ban className="h-4 w-4" aria-hidden />
          {compact ? null : copy.clients.optOutAction}
        </Button>
      ) : null}
    </>
  );

  const trimmedQuery = query.trim();

  return (
    <section className="flex flex-col gap-4" aria-label={copy.clients.title} aria-busy={loading || undefined}>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
            {copy.clients.title}
          </h2>
          <p className="text-[12.5px] text-ink-subtle" aria-live="polite">
            {interpolate(copy.clients.count, { count: customers.length })}
          </p>
        </div>
        <p className="max-w-3xl text-[13px] leading-relaxed text-ink-muted">
          {copy.clients.description}
        </p>
      </div>

      <div className="w-full sm:max-w-sm">
        <Input
          type="search"
          iconStart={<Search aria-hidden />}
          placeholder={copy.clients.searchPlaceholder}
          aria-label={copy.clients.searchAria}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {error && customers.length > 0 ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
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

      {loading && customers.length === 0 ? (
        <div className="space-y-3" aria-label={copy.clients.loading}>
          <Card className="hidden overflow-hidden lg:block">
            <div className="divide-y divide-line">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="flex items-center gap-6 px-4 py-3.5">
                  <Skeleton className="h-9 w-40" />
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="ml-auto h-8 w-36 rounded-md" />
                </div>
              ))}
            </div>
          </Card>
          <div className="space-y-3 lg:hidden">
            {Array.from({ length: 3 }, (_, index) => (
              <Card key={index} className="space-y-3 p-4">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3 w-28" />
                <Skeleton className="h-16 w-full rounded-lg" />
              </Card>
            ))}
          </div>
        </div>
      ) : error && customers.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 px-5 py-10 text-center">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-danger-100 text-danger-700 dark:bg-danger-900/40 dark:text-danger-200">
            <AlertTriangle className="h-5 w-5" aria-hidden />
          </span>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-ink">{copy.clients.errorTitle}</p>
            <p className="max-w-md text-[13px] text-ink-muted">{error}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={reload}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </Card>
      ) : customers.length === 0 ? (
        <Card>
          {trimmedQuery ? (
            <EmptyState
              icon={Search}
              size="sm"
              title={copy.clients.emptySearchTitle}
              description={interpolate(copy.clients.emptySearchDescription, {
                query: trimmedQuery,
              })}
            />
          ) : (
            <EmptyState
              icon={Users}
              title={copy.clients.emptyTitle}
              description={copy.clients.emptyDescription}
            />
          )}
        </Card>
      ) : (
        <>
          <Card className="hidden overflow-hidden lg:block">
            <TableWrap>
              <Table className="min-w-[820px]">
                <TableHead>
                  <TableRow>
                    <TableHeadCell>{copy.clients.columns.client}</TableHeadCell>
                    <TableHeadCell>{copy.clients.columns.phone}</TableHeadCell>
                    <TableHeadCell>{copy.clients.columns.locale}</TableHeadCell>
                    <TableHeadCell>{copy.clients.columns.visits}</TableHeadCell>
                    <TableHeadCell>{copy.clients.columns.lastVisit}</TableHeadCell>
                    <TableHeadCell>{copy.clients.columns.status}</TableHeadCell>
                    <TableHeadCell className="text-right">
                      {copy.clients.columns.actions}
                    </TableHeadCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {customers.map((customer) => (
                    <TableRow key={customer.id} interactive>
                      <TableCell>
                        <span className="text-[13.5px] font-medium text-ink">
                          {customer.fullName}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="numeric text-[13px] text-ink-muted">
                          {customer.phone}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="text-[13px] text-ink-muted">
                          {templateLocaleLabel(copy, customer.preferredLocale)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="numeric text-[13px] text-ink-muted">
                          {visitsText(customer)}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="numeric text-[13px] text-ink-muted">
                          {lastVisitText(customer)}
                        </span>
                      </TableCell>
                      <TableCell>{statusBadge(customer)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {actionButtons(customer, true)}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableWrap>
          </Card>

          <div className="flex flex-col gap-3 lg:hidden">
            {customers.map((customer) => (
              <Card key={customer.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{customer.fullName}</p>
                    <p className="numeric text-[12.5px] text-ink-subtle">{customer.phone}</p>
                  </div>
                  <div className="shrink-0">{statusBadge(customer)}</div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2.5 text-[12.5px]">
                  <div className="min-w-0">
                    <dt className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
                      {copy.clients.columns.locale}
                    </dt>
                    <dd className="mt-0.5 text-ink">
                      {templateLocaleLabel(copy, customer.preferredLocale)}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
                      {copy.clients.columns.visits}
                    </dt>
                    <dd className="numeric mt-0.5 text-ink">{visitsText(customer)}</dd>
                  </div>
                  <div className="col-span-2 min-w-0">
                    <dt className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
                      {copy.clients.columns.lastVisit}
                    </dt>
                    <dd className="numeric mt-0.5 text-ink">{lastVisitText(customer)}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {actionButtons(customer, false)}
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      <CustomerDetailModal
        customerId={detailId}
        services={services}
        copy={copy}
        locale={locale}
        toast={toast}
        onClose={() => setDetailId(null)}
        onChanged={handleChanged}
        onRequestOptOut={(customer) => {
          setDetailId(null);
          setOptOutTarget(customer);
        }}
      />

      <OptOutModal
        customer={optOutTarget}
        copy={copy}
        toast={toast}
        onClose={() => setOptOutTarget(null)}
        onDone={handleOptOutDone}
      />
    </section>
  );
}

export default ClientsTab;
