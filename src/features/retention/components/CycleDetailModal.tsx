import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, Clock, History, MessageSquareText, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { retentionApi } from '../api';
import {
  conversionTypeLabel,
  interpolate,
  reasonLabel,
  templateLocaleLabel,
  type RetentionCopy,
} from '../copy';
import { formatDate, formatDateTime, formatTnd } from '../format';
import type { CycleLog, QueueRow, UiLocale } from '../types';
import { CycleStatusBadge, DueStateBadge } from './badges';

const LOG_TONE: Record<string, string> = {
  queued: 'bg-warning-500',
  sending: 'bg-warning-500',
  retry_wait: 'bg-warning-500',
  accepted: 'bg-success-500',
  delivered: 'bg-success-500',
  manual_confirmed: 'bg-success-500',
  manual_opened: 'bg-info-500',
  failed: 'bg-danger-500',
  ambiguous: 'bg-ink-subtle',
  suppressed: 'bg-ink-subtle',
};

function logStatusLabel(copy: RetentionCopy, status: string | undefined): string {
  if (!status) return copy.common.none;
  return copy.detail.logStatus[status] ?? status;
}

function logTimestamp(
  copy: RetentionCopy,
  log: CycleLog,
): { label: string; value: string | undefined } {
  if (log.openedAt) return { label: copy.detail.logOpenedAt, value: log.openedAt };
  if (log.confirmedAt) return { label: copy.detail.logConfirmedAt, value: log.confirmedAt };
  if (log.deliveredAt) return { label: copy.detail.logDeliveredAt, value: log.deliveredAt };
  if (log.sentAt) return { label: copy.detail.logSentAt, value: log.sentAt };
  if (log.failedAt) return { label: copy.detail.logFailedAt, value: log.failedAt };
  return { label: copy.detail.logCreatedAt, value: log.createdAt ?? log.updatedAt };
}

function MetaItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
        {label}
      </dt>
      <dd className="text-[13.5px] leading-snug text-ink">{children}</dd>
    </div>
  );
}

export interface CycleDetailModalProps {
  row: QueueRow | null;
  onClose: () => void;
  copy: RetentionCopy;
  locale: UiLocale;
}

export function CycleDetailModal({ row, onClose, copy, locale }: CycleDetailModalProps) {
  const open = row !== null;
  const cycleId = row?.id ?? null;
  const [logs, setLogs] = useState<CycleLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!cycleId) {
      setLogs([]);
      setLogsError(null);
      setLogsLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLogs([]);
    setLogsError(null);
    setLogsLoading(true);
    retentionApi
      .getCycleLogs(cycleId)
      .then((result) => {
        if (!cancelled) setLogs(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setLogsError(cause instanceof Error && cause.message ? cause.message : copy.detail.logsError);
        }
      })
      .finally(() => {
        if (!cancelled) setLogsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cycleId, reloadKey, copy]);

  const handleClose = () => onClose();
  const isRtl = row?.locale === 'ar-TN';

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={copy.detail.title}
      description={
        row
          ? interpolate(copy.detail.description, {
              name: row.customerName,
              service: row.serviceName,
            })
          : undefined
      }
      size="lg"
      footer={
        <Button type="button" variant="outline" size="sm" onClick={handleClose}>
          {copy.detail.close}
        </Button>
      }
    >
      {row ? (
        <div className="flex flex-col gap-5">
          <section aria-label={copy.detail.status}>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
              <MetaItem label={copy.detail.status}>
                <span className="flex flex-wrap items-center gap-1.5">
                  <CycleStatusBadge status={row.status} copy={copy} />
                  {row.manualOpened && row.status === 'pending' ? (
                    <Badge size="sm" tone="info" dot>
                      {copy.queue.awaitingConfirmation}
                    </Badge>
                  ) : null}
                </span>
              </MetaItem>
              <MetaItem label={copy.detail.dueDate}>
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="numeric">{formatDate(row.dueDate, locale)}</span>
                  <DueStateBadge state={row.dueState} copy={copy} />
                </span>
              </MetaItem>
              <MetaItem label={copy.detail.client}>
                {row.customerName}
                <span className="block text-[12.5px] text-ink-subtle">{row.phone}</span>
              </MetaItem>
              <MetaItem label={copy.detail.service}>{row.serviceName}</MetaItem>
              <MetaItem label={copy.detail.visitDate}>{formatDate(row.localDate, locale)}</MetaItem>
              <MetaItem label={copy.detail.visitAmount}>
                {formatTnd(row.effectiveAmountMillimes, locale)}
              </MetaItem>
              <MetaItem label={copy.detail.remindFrom}>{formatDate(row.remindFromDate, locale)}</MetaItem>
              <MetaItem label={copy.detail.sendBy}>{formatDate(row.sendByDate, locale)}</MetaItem>
              <MetaItem label={copy.detail.locale}>{templateLocaleLabel(copy, row.locale)}</MetaItem>
              <MetaItem label={copy.detail.firstSentAt}>
                {row.firstSentAt ? formatDateTime(row.firstSentAt, locale) : copy.common.none}
              </MetaItem>
              {row.status === 'converted' ? (
                <>
                  <MetaItem label={copy.detail.recovered}>
                    <span className="font-semibold text-success-700 dark:text-success-300">
                      {formatTnd(row.recoveredAmountMillimes, locale)}
                    </span>
                  </MetaItem>
                  <MetaItem label={copy.detail.conversionType}>
                    {conversionTypeLabel(copy, row.conversionType) || copy.common.none}
                  </MetaItem>
                </>
              ) : null}
              {row.convertedAt ? (
                <MetaItem label={copy.detail.convertedAt}>
                  {formatDateTime(row.convertedAt, locale)}
                </MetaItem>
              ) : null}
              {row.statusReason ? (
                <MetaItem label={copy.detail.reason}>{reasonLabel(copy, row.statusReason)}</MetaItem>
              ) : null}
            </dl>
          </section>

          {row.status === 'pending' ? (
            <p className="flex items-start gap-2 rounded-lg border border-line bg-surface-2/70 px-3 py-2.5 text-[12.5px] leading-relaxed text-ink-muted">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle" aria-hidden />
              <span>{copy.queue.helperText}</span>
            </p>
          ) : null}

          <section aria-label={copy.detail.messageTitle} className="space-y-2">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
              <MessageSquareText className="h-4 w-4 text-ink-subtle" aria-hidden />
              {copy.detail.messageTitle}
            </h3>
            {row.manualMessage ? (
              <div className="rounded-xl border border-line bg-surface-2 p-3 sm:p-4">
                <div className="flex justify-end">
                  <div
                    dir={isRtl ? 'rtl' : 'ltr'}
                    className={`max-w-[92%] whitespace-pre-wrap break-words rounded-xl rounded-tr-sm bg-[#D9FDD3] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#111B21] shadow-xs ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    {row.manualMessage}
                  </div>
                </div>
                <p className="mt-2 text-[11.5px] text-ink-subtle">{copy.settings.templates.sampleNote}</p>
              </div>
            ) : (
              <p className="text-[13px] text-ink-muted">{copy.detail.noMessage}</p>
            )}
          </section>

          <section aria-label={copy.detail.logsTitle} className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
              <History className="h-4 w-4 text-ink-subtle" aria-hidden />
              {copy.detail.logsTitle}
            </h3>
            {logsLoading ? (
              <div className="space-y-2.5" aria-label={copy.detail.logsLoading}>
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-5/6" />
              </div>
            ) : logsError ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
              >
                <span className="min-w-0 break-words">{logsError}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setReloadKey((key) => key + 1)}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  {copy.detail.logsRetry}
                </Button>
              </div>
            ) : logs.length === 0 ? (
              <p className="text-[13px] text-ink-muted">{copy.detail.logsEmpty}</p>
            ) : (
              <ol className="relative space-y-3 border-l border-line pl-4">
                {logs.map((log, index) => {
                  const stamp = logTimestamp(copy, log);
                  const dotClass = LOG_TONE[log.status ?? ''] ?? 'bg-ink-subtle';
                  return (
                    <li key={log.id ?? index} className="relative">
                      <span
                        aria-hidden
                        className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-card ${dotClass}`}
                      />
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <p className="text-[13px] font-medium text-ink">
                          {logStatusLabel(copy, log.status)}
                        </p>
                        <p className="inline-flex items-center gap-1 text-[12px] text-ink-subtle">
                          <Clock className="h-3 w-3" aria-hidden />
                          <span>
                            {stamp.label}{' '}
                            <span className="numeric">{formatDateTime(stamp.value, locale)}</span>
                          </span>
                        </p>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-subtle">
                        {log.channel ? (
                          <span className="font-mono text-[11px]">{log.channel}</span>
                        ) : null}
                        {log.locale ? <span>{log.locale}</span> : null}
                        {typeof log.templateVersion === 'number' ? (
                          <span>
                            {interpolate(copy.detail.logTemplate, { version: log.templateVersion })}
                          </span>
                        ) : null}
                        {log.errorCode ? (
                          <span className="text-danger-700 dark:text-danger-300">
                            {interpolate(copy.detail.logError, { code: log.errorCode })}
                          </span>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      ) : null}
    </Modal>
  );
}

export default CycleDetailModal;
