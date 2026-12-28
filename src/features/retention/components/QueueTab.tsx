import { useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  ExternalLink,
  Eye,
  Inbox,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  SkipForward,
  UserCheck,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/segmented';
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
import {
  blockerLabel,
  conversionTypeLabel,
  interpolate,
  reasonLabel,
  type RetentionCopy,
} from '../copy';
import { foldText, formatDate, formatTnd } from '../format';
import type { ManualLinkResult, QueueRow, UiLocale } from '../types';
import { CycleStatusBadge, DueStateBadge } from './badges';
import { ConfirmModal } from './ConfirmModal';
import { CycleDetailModal } from './CycleDetailModal';

type QueueFilter = 'pending' | 'sent' | 'converted' | 'all';

export interface QueueTabProps {
  rows: QueueRow[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onChanged: () => void | Promise<void>;
  hasServices: boolean;
  onGoToServices: () => void;
  locale: UiLocale;
  copy: RetentionCopy;
  toast: (item: Omit<ToastItem, 'id'>) => void;
}

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

export function QueueTab({
  rows,
  loading,
  error,
  onRetry,
  onChanged,
  hasServices,
  onGoToServices,
  locale,
  copy,
  toast,
}: QueueTabProps) {
  const skipReasonId = useId();
  const [filter, setFilter] = useState<QueueFilter>('pending');
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [manualLinks, setManualLinks] = useState<Record<string, ManualLinkResult>>({});
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [skipId, setSkipId] = useState<string | null>(null);
  const [skipReason, setSkipReason] = useState('');
  const [skipLoading, setSkipLoading] = useState(false);
  const [skipError, setSkipError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  // A manual link opened in this session marks the row as awaiting confirmation
  // immediately, even before the queue refresh comes back from the server.
  const viewRows = useMemo(
    () =>
      rows.map((row): QueueRow => {
        const local = manualLinks[row.id];
        if (!local || row.status !== 'pending') return row;
        const serverBlocker =
          row.blocker && row.blocker !== 'manual_awaiting_confirmation' ? row.blocker : null;
        return {
          ...row,
          manualOpened: true,
          // Server-side blockers (disabled, cooldown, expiry, opt-out, ...)
          // always win over the optimistic local state.
          canConfirmManual: serverBlocker
            ? row.canConfirmManual
            : row.manualOpened
              ? row.canConfirmManual
              : true,
          canOpenManual: serverBlocker ? row.canOpenManual : row.canOpenManual || Boolean(local.url),
          blocker: serverBlocker ?? 'manual_awaiting_confirmation',
          waUrl: row.waUrl ?? local.url,
        };
      }),
    [rows, manualLinks],
  );

  const counts = useMemo(() => {
    let pending = 0;
    let sent = 0;
    let converted = 0;
    for (const row of viewRows) {
      if (row.status === 'pending') pending += 1;
      else if (row.status === 'sent') sent += 1;
      else if (row.status === 'converted') converted += 1;
    }
    return { pending, sent, converted, all: viewRows.length };
  }, [viewRows]);

  const filterOptions = useMemo<ReadonlyArray<SegmentedOption<QueueFilter>>>(() => {
    const make = (value: QueueFilter, label: string): SegmentedOption<QueueFilter> => ({
      value,
      label: `${label} · ${counts[value]}`,
    });
    return [
      make('pending', copy.queue.filterPending),
      make('sent', copy.queue.filterSent),
      make('converted', copy.queue.filterConverted),
      make('all', copy.queue.filterAll),
    ];
  }, [counts, copy]);

  const filteredRows = useMemo(() => {
    const query = foldText(search);
    const queryDigits = query.replace(/\D/g, '');
    const looksLikePhone = query.length > 0 && /^[\d\s+().-]+$/.test(query);
    return viewRows.filter((row) => {
      if (filter !== 'all' && row.status !== filter) return false;
      if (!query) return true;
      const haystack = foldText(`${row.customerName} ${row.serviceName}`);
      if (haystack.includes(query)) return true;
      if (!looksLikePhone || queryDigits.length === 0) return false;
      return row.phone.replace(/\D/g, '').includes(queryDigits);
    });
  }, [viewRows, filter, search]);

  const confirmRow = confirmId ? viewRows.find((row) => row.id === confirmId) ?? null : null;
  const skipRow = skipId ? viewRows.find((row) => row.id === skipId) ?? null : null;
  const detailRow = detailId ? viewRows.find((row) => row.id === detailId) ?? null : null;

  const removeManualLink = (cycleId: string) => {
    setManualLinks((prev) => {
      if (!(cycleId in prev)) return prev;
      const next = { ...prev };
      delete next[cycleId];
      return next;
    });
  };

  const handleOpenManual = async (row: QueueRow) => {
    const url = row.waUrl ?? manualLinks[row.id]?.url ?? null;
    if (!url) {
      toast({
        title: copy.queue.noUrlTitle,
        description: copy.queue.noUrlDescription,
        tone: 'warning',
      });
      return;
    }
    // Opened synchronously in the click handler so popup blockers let it through.
    const popup = window.open(url, '_blank', 'noopener,noreferrer');
    if (popup === null) {
      toast({
        title: copy.queue.popupBlockedTitle,
        description: copy.queue.popupBlockedDescription,
        tone: 'warning',
      });
    }
    setBusyKey(`${row.id}:open`);
    try {
      const result = await retentionApi.createManualLink(row.id, row.locale);
      setManualLinks((prev) => ({ ...prev, [row.id]: result }));
      await onChanged();
    } catch (cause) {
      const message = errorMessage(cause, '');
      toast({
        title: copy.queue.openErrorTitle,
        description: message
          ? `${copy.queue.openErrorDescription} (${message})`
          : copy.queue.openErrorDescription,
        tone: 'warning',
      });
    } finally {
      setBusyKey(null);
    }
  };

  const openConfirm = (row: QueueRow) => {
    setConfirmError(null);
    setConfirmId(row.id);
  };

  const handleConfirmSend = async () => {
    if (!confirmRow || confirmLoading) return;
    const target = confirmRow;
    setConfirmLoading(true);
    setConfirmError(null);
    try {
      let logId = manualLinks[target.id]?.logId ?? null;
      if (!logId) {
        const logs = await retentionApi.getCycleLogs(target.id);
        // Logs are returned newest-first by the API.
        const opened = logs.find((log) => log.status === 'manual_opened');
        logId = opened?.id ?? null;
      }
      if (!logId) {
        setConfirmError(copy.queue.confirmNoLog);
        return;
      }
      await retentionApi.confirmManual(target.id, logId);
      removeManualLink(target.id);
      setConfirmId(null);
      toast({
        title: copy.queue.confirmSuccessTitle,
        description: interpolate(copy.queue.confirmSuccessDescription, {
          name: target.customerName,
        }),
        tone: 'success',
      });
      await onChanged();
    } catch (cause) {
      setConfirmError(errorMessage(cause, copy.queue.confirmErrorTitle));
    } finally {
      setConfirmLoading(false);
    }
  };

  const openSkip = (row: QueueRow) => {
    setSkipReason('');
    setSkipError(null);
    setSkipId(row.id);
  };

  const handleSkip = async () => {
    if (!skipRow || skipLoading) return;
    const target = skipRow;
    setSkipLoading(true);
    setSkipError(null);
    try {
      const reason = skipReason.trim();
      await retentionApi.skipCycle(target.id, reason || undefined);
      removeManualLink(target.id);
      setSkipId(null);
      toast({
        title: copy.queue.skipSuccessTitle,
        description: interpolate(copy.queue.skipSuccessDescription, {
          name: target.customerName,
        }),
        tone: 'success',
      });
      await onChanged();
    } catch (cause) {
      setSkipError(errorMessage(cause, copy.queue.skipErrorTitle));
    } finally {
      setSkipLoading(false);
    }
  };

  const statusCell = (row: QueueRow) => {
    const showReason =
      (row.status === 'skipped' || row.status === 'cancelled' || row.status === 'failed') &&
      Boolean(row.statusReason);
    return (
      <div className="flex flex-col items-start gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <CycleStatusBadge status={row.status} copy={copy} />
          {row.status === 'pending' && row.manualOpened ? (
            <Badge size="sm" tone="info" dot>
              {copy.queue.awaitingConfirmation}
            </Badge>
          ) : null}
        </div>
        {row.status === 'converted' ? (
          <span className="text-[12px] font-medium text-success-700 dark:text-success-300">
            {formatTnd(row.recoveredAmountMillimes, locale)}
            {row.conversionType ? ` · ${conversionTypeLabel(copy, row.conversionType)}` : ''}
          </span>
        ) : null}
        {showReason ? (
          <span className="text-[12px] leading-snug text-ink-subtle">
            {reasonLabel(copy, row.statusReason)}
          </span>
        ) : null}
      </div>
    );
  };

  const clientCell = (row: QueueRow) => (
    <div className="min-w-0">
      <p className="truncate text-[13.5px] font-medium text-ink">{row.customerName}</p>
      <p className="numeric truncate text-[12px] text-ink-subtle">{row.phone}</p>
      {row.doNotContact ? (
        <p className="mt-0.5 text-[11.5px] font-medium text-danger-700 dark:text-danger-300">
          {copy.clients.dnc}
        </p>
      ) : null}
    </div>
  );

  const dueCell = (row: QueueRow) => (
    <div className="flex flex-col items-start gap-1">
      <span className="numeric text-[13px] font-medium text-ink">
        {formatDate(row.dueDate, locale)}
      </span>
      {row.status === 'pending' ? <DueStateBadge state={row.dueState} copy={copy} /> : null}
    </div>
  );

  const actionButtons = (row: QueueRow, compact: boolean) => {
    const openBusy = busyKey === `${row.id}:open`;
    const pending = row.status === 'pending';
    const blocker =
      row.blocker && row.blocker !== 'manual_awaiting_confirmation' ? row.blocker : null;
    const canOpen = row.canOpenManual && Boolean(row.waUrl ?? manualLinks[row.id]?.url);
    const detailsButton = (
      <Button
        type="button"
        variant="ghost"
        size={compact ? 'icon-sm' : 'sm'}
        onClick={() => setDetailId(row.id)}
        aria-label={interpolate(copy.queue.detailAria, { name: row.customerName })}
        title={copy.common.details}
      >
        <Eye className="h-4 w-4" aria-hidden />
        {compact ? null : copy.common.details}
      </Button>
    );

    if (!pending) {
      return <>{detailsButton}</>;
    }

    const awaiting = row.manualOpened;
    return (
      <>
        {awaiting ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => openConfirm(row)}
            disabled={!row.canConfirmManual}
            title={row.canConfirmManual ? copy.queue.helperText : blockerLabel(copy, blocker)}
            aria-label={interpolate(copy.queue.confirmAria, { name: row.customerName })}
          >
            <CheckCheck className="h-4 w-4" aria-hidden />
            {copy.queue.confirmSend}
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => void handleOpenManual(row)}
            loading={openBusy}
            disabled={!canOpen || Boolean(blocker)}
            title={blocker ? blockerLabel(copy, blocker) : copy.queue.helperShort}
            aria-label={interpolate(copy.queue.openAria, { name: row.customerName })}
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            {copy.queue.openWhatsApp}
          </Button>
        )}

        {awaiting ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleOpenManual(row)}
            loading={openBusy}
            disabled={!canOpen || Boolean(blocker)}
            title={blocker ? blockerLabel(copy, blocker) : copy.queue.helperShort}
            aria-label={interpolate(copy.queue.reopenAria, { name: row.customerName })}
          >
            <ExternalLink className="h-4 w-4" aria-hidden />
            {copy.queue.reopenWhatsApp}
          </Button>
        ) : null}

        {row.canSkip ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => openSkip(row)}
            aria-label={interpolate(copy.queue.skipAria, { name: row.customerName })}
          >
            <SkipForward className="h-4 w-4" aria-hidden />
            {copy.queue.skip}
          </Button>
        ) : null}

        {detailsButton}
      </>
    );
  };

  const blockerAndHelper = (row: QueueRow) => {
    if (row.status !== 'pending') return null;
    const blocker =
      row.blocker && row.blocker !== 'manual_awaiting_confirmation' ? row.blocker : null;
    if (blocker) {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-warning-700 dark:text-warning-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {blockerLabel(copy, blocker)}
        </span>
      );
    }
    if (row.manualOpened) {
      return <span className="text-[11.5px] text-ink-subtle">{copy.queue.helperShort}</span>;
    }
    return null;
  };

  const renderEmpty = () => {
    if (!hasServices) {
      return (
        <EmptyState
          icon={Inbox}
          title={copy.queue.emptyNoServicesTitle}
          description={copy.queue.emptyNoServicesDescription}
          action={
            <Button type="button" variant="primary" size="sm" onClick={onGoToServices}>
              {copy.queue.emptyNoServicesAction}
            </Button>
          }
        />
      );
    }
    const query = search.trim();
    if (query) {
      return (
        <EmptyState
          icon={Search}
          size="sm"
          title={copy.queue.emptySearchTitle}
          description={interpolate(copy.queue.emptySearchDescription, { query })}
        />
      );
    }
    if (filter === 'pending') {
      return (
        <EmptyState
          icon={CheckCheck}
          size="sm"
          title={copy.queue.emptyPendingTitle}
          description={copy.queue.emptyPendingDescription}
        />
      );
    }
    if (filter === 'sent') {
      return (
        <EmptyState
          icon={Send}
          size="sm"
          title={copy.queue.emptySentTitle}
          description={copy.queue.emptySentDescription}
        />
      );
    }
    if (filter === 'converted') {
      return (
        <EmptyState
          icon={UserCheck}
          size="sm"
          title={copy.queue.emptyConvertedTitle}
          description={copy.queue.emptyConvertedDescription}
        />
      );
    }
    if (viewRows.length === 0) {
      return (
        <EmptyState
          icon={Inbox}
          size="sm"
          title={copy.queue.emptyTitle}
          description={copy.queue.emptyDescription}
        />
      );
    }
    return (
      <EmptyState
        icon={Inbox}
        size="sm"
        title={copy.queue.emptyFilteredTitle}
        description={copy.queue.emptyFilteredDescription}
      />
    );
  };

  const summary = interpolate(copy.queue.summary, {
    shown: filteredRows.length,
    total: viewRows.length,
  });

  if (loading && rows.length === 0) {
    return (
      <section className="flex flex-col gap-4" aria-busy="true" aria-label={copy.queue.loading}>
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-3 w-2/3 max-w-md" />
        </div>
        <div className="flex flex-wrap gap-3">
          <Skeleton className="h-9 w-72 max-w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-md lg:ml-auto lg:w-72" />
        </div>
        <Card className="hidden overflow-hidden lg:block">
          <div className="space-y-0 divide-y divide-line">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="flex items-center gap-6 px-4 py-4">
                <Skeleton className="h-9 w-40" />
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-6 w-24 rounded-full" />
                <Skeleton className="ml-auto h-8 w-48 rounded-md" />
              </div>
            ))}
          </div>
        </Card>
        <div className="space-y-3 lg:hidden">
          {Array.from({ length: 3 }, (_, index) => (
            <Card key={index} className="space-y-3 p-4">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-8 w-full rounded-md" />
            </Card>
          ))}
        </div>
      </section>
    );
  }

  if (error && rows.length === 0) {
    return (
      <Card className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-danger-100 text-danger-700 dark:bg-danger-900/40 dark:text-danger-200">
          <AlertTriangle className="h-5 w-5" aria-hidden />
        </span>
        <div className="space-y-1">
          <p className="text-sm font-semibold text-ink">{copy.queue.errorTitle}</p>
          <p className="max-w-md text-[13px] text-ink-muted">{error}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          {copy.common.retry}
        </Button>
      </Card>
    );
  }

  return (
    <section className="flex flex-col gap-4" aria-label={copy.queue.title}>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
            {copy.queue.title}
          </h2>
          <p className="text-[12.5px] text-ink-subtle" aria-live="polite">
            {summary}
          </p>
        </div>
        <p className="max-w-3xl text-[13px] leading-relaxed text-ink-muted">
          {copy.queue.description}
        </p>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="dw-scroll -mx-1 max-w-full overflow-x-auto px-1 pb-1 lg:pb-0">
          <SegmentedControl<QueueFilter>
            value={filter}
            onChange={setFilter}
            options={filterOptions}
            size="sm"
            aria-label={copy.queue.filterAria}
          />
        </div>
        <div className="w-full lg:w-72">
          <Input
            type="search"
            inputSize="sm"
            iconStart={<Search aria-hidden />}
            placeholder={copy.queue.searchPlaceholder}
            aria-label={copy.queue.searchAria}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>

      {error ? (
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

      {filteredRows.length === 0 ? (
        <Card>{renderEmpty()}</Card>
      ) : (
        <>
          <Card className="hidden overflow-hidden lg:block">
            <TableWrap>
              <Table className="min-w-[880px]">
                <TableHead>
                  <TableRow>
                    <TableHeadCell>{copy.queue.columns.client}</TableHeadCell>
                    <TableHeadCell>{copy.queue.columns.service}</TableHeadCell>
                    <TableHeadCell>{copy.queue.columns.lastVisit}</TableHeadCell>
                    <TableHeadCell>{copy.queue.columns.due}</TableHeadCell>
                    <TableHeadCell>{copy.queue.columns.status}</TableHeadCell>
                    <TableHeadCell className="text-right">
                      {copy.queue.columns.actions}
                    </TableHeadCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredRows.map((row) => (
                    <TableRow key={row.id} interactive>
                      <TableCell className="max-w-[13rem]">{clientCell(row)}</TableCell>
                      <TableCell>
                        <span className="text-[13.5px] text-ink">{row.serviceName}</span>
                      </TableCell>
                      <TableCell>
                        <span className="numeric text-[13px] text-ink-muted">
                          {formatDate(row.localDate, locale)}
                        </span>
                      </TableCell>
                      <TableCell>{dueCell(row)}</TableCell>
                      <TableCell>{statusCell(row)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {actionButtons(row, true)}
                        </div>
                        <div className="mt-1.5 flex justify-end">{blockerAndHelper(row)}</div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableWrap>
          </Card>

          <div className="flex flex-col gap-3 lg:hidden">
            {filteredRows.map((row) => (
              <Card key={row.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {clientCell(row)}
                    <p className="mt-1 text-[13px] text-ink-muted">{row.serviceName}</p>
                  </div>
                  <div className="shrink-0">{statusCell(row)}</div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-line bg-surface-2/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
                      {copy.queue.columns.lastVisit}
                    </p>
                    <p className="numeric mt-0.5 text-[13px] text-ink">
                      {formatDate(row.localDate, locale)}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
                      {copy.queue.columns.due}
                    </p>
                    <div className="mt-0.5">{dueCell(row)}</div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {actionButtons(row, false)}
                </div>
                <div className="mt-2">{blockerAndHelper(row)}</div>
              </Card>
            ))}
          </div>
        </>
      )}

      <ConfirmModal
        open={confirmRow !== null}
        title={copy.queue.confirmTitle}
        description={
          confirmRow
            ? interpolate(copy.queue.confirmDescription, { name: confirmRow.customerName })
            : undefined
        }
        confirmLabel={copy.queue.confirmAction}
        cancelLabel={copy.common.cancel}
        loading={confirmLoading}
        error={confirmError}
        onCancel={() => {
          if (!confirmLoading) setConfirmId(null);
        }}
        onConfirm={() => void handleConfirmSend()}
      >
        <p className="text-[13px] leading-relaxed text-ink-muted">{copy.queue.confirmBody}</p>
        {confirmRow ? (
          <div className="rounded-lg border border-line bg-surface-2/70 px-3 py-2.5 text-[13px]">
            <p className="font-medium text-ink">{confirmRow.customerName}</p>
            <p className="numeric text-[12px] text-ink-subtle">
              {confirmRow.phone} · {confirmRow.serviceName}
            </p>
          </div>
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={skipRow !== null}
        title={copy.queue.skipTitle}
        description={
          skipRow
            ? interpolate(copy.queue.skipDescription, {
                name: skipRow.customerName,
                service: skipRow.serviceName,
              })
            : undefined
        }
        confirmLabel={copy.queue.skipAction}
        cancelLabel={copy.common.cancel}
        tone="danger"
        loading={skipLoading}
        error={skipError}
        onCancel={() => {
          if (!skipLoading) setSkipId(null);
        }}
        onConfirm={() => void handleSkip()}
      >
        <Field label={copy.queue.skipReasonLabel} htmlFor={skipReasonId}>
          <Input
            id={skipReasonId}
            data-autofocus
            type="text"
            maxLength={160}
            placeholder={copy.queue.skipReasonPlaceholder}
            value={skipReason}
            onChange={(event) => setSkipReason(event.target.value)}
          />
        </Field>
        <div className="space-y-1.5">
          <p className="text-[12px] font-medium text-ink-subtle">{copy.queue.skipSuggestionsLabel}</p>
          <div className="flex flex-wrap gap-1.5">
            {[copy.queue.skipSuggestion1, copy.queue.skipSuggestion2, copy.queue.skipSuggestion3].map(
              (suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => setSkipReason(suggestion)}
                  className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[12px] text-ink-muted transition-colors hover:border-accent hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                >
                  {suggestion}
                </button>
              ),
            )}
          </div>
        </div>
      </ConfirmModal>

      <CycleDetailModal
        row={detailRow}
        onClose={() => setDetailId(null)}
        copy={copy}
        locale={locale}
      />
    </section>
  );
}

export default QueueTab;
