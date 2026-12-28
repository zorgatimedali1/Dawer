import { useEffect, useId, useMemo, useState } from 'react';
import { AlertTriangle, Ban, RefreshCw, Save } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import type { ToastItem } from '@/components/ui/toast';
import { retentionApi } from '../api';
import {
  TEMPLATE_LOCALES,
  interpolate,
  reasonLabel,
  templateLocaleLabel,
  type RetentionCopy,
} from '../copy';
import { clearFieldErrors } from '../form';
import { formatAnyDate, formatDate, formatDateTime, formatTnd } from '../format';
import type {
  CustomerDetail,
  CustomerPatch,
  RetentionCustomer,
  RetentionService,
  TemplateLocale,
  UiLocale,
} from '../types';
import { CycleStatusBadge } from './badges';

export interface CustomerDetailModalProps {
  customerId: string | null;
  services: RetentionService[];
  copy: RetentionCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
  onRequestOptOut: (customer: RetentionCustomer) => void;
}

export function CustomerDetailModal({
  customerId,
  services,
  copy,
  locale,
  toast,
  onClose,
  onChanged,
  onRequestOptOut,
}: CustomerDetailModalProps) {
  const baseId = useId();
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [preferredLocale, setPreferredLocale] = useState<TemplateLocale>('fr');
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; email?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!customerId) {
      setDetail(null);
      setLoading(false);
      setError(null);
      setFormError(null);
      setFieldErrors({});
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetail(null);
    setFormError(null);
    setFieldErrors({});
    retentionApi
      .getCustomer(customerId)
      .then((result) => {
        if (cancelled) return;
        setDetail(result);
        setFullName(result.customer.fullName);
        setEmail(result.customer.email ?? '');
        setPreferredLocale(result.customer.preferredLocale);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(
            cause instanceof Error && cause.message ? cause.message : copy.clients.detailErrorTitle,
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [customerId, reloadKey, copy]);

  const serviceNames = useMemo(
    () => new Map(services.map((service) => [service.id, service.name])),
    [services],
  );

  const customer = detail?.customer ?? null;
  const dirty =
    customer !== null &&
    (fullName.trim() !== customer.fullName ||
      email.trim() !== (customer.email ?? '') ||
      preferredLocale !== customer.preferredLocale);

  const handleSave = async () => {
    if (!customer || !detail || saving) return;
    const nextErrors: { name?: string; email?: string } = {};
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName) nextErrors.name = copy.clients.nameRequired;
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextErrors.email = copy.clients.invalidEmail;
    }
    if (nextErrors.name || nextErrors.email) {
      setFieldErrors(nextErrors);
      return;
    }

    const patch: CustomerPatch = {};
    if (trimmedName !== customer.fullName) patch.fullName = trimmedName;
    const nextEmail = trimmedEmail || null;
    if (nextEmail !== (customer.email ?? null)) patch.email = nextEmail;
    if (preferredLocale !== customer.preferredLocale) patch.preferredLocale = preferredLocale;
    if (Object.keys(patch).length === 0) return;

    setSaving(true);
    setFormError(null);
    setFieldErrors({});
    try {
      const updated = await retentionApi.patchCustomer(customer.id, patch);
      setDetail((prev) => (prev ? { ...prev, customer: updated } : prev));
      setFullName(updated.fullName);
      setEmail(updated.email ?? '');
      setPreferredLocale(updated.preferredLocale);
      toast({ title: copy.clients.profileSaved, tone: 'success' });
      await onChanged();
    } catch (cause) {
      setFormError(
        cause instanceof Error && cause.message ? cause.message : copy.clients.profileError,
      );
    } finally {
      setSaving(false);
    }
  };

  const handleClose = () => {
    if (!saving) onClose();
  };

  return (
    <Modal
      open={customerId !== null}
      onClose={handleClose}
      title={copy.clients.detailTitle}
      description={
        detail
          ? `${detail.customer.fullName} · ${detail.customer.phone} · ${templateLocaleLabel(
              copy,
              detail.customer.preferredLocale,
            )}`
          : undefined
      }
      size="lg"
      footer={
        <Button type="button" variant="outline" size="sm" onClick={handleClose} disabled={saving}>
          {copy.common.close}
        </Button>
      }
    >
      {loading ? (
        <div className="space-y-4" aria-busy="true" aria-label={copy.clients.detailLoading}>
          <Skeleton className="h-16 w-full rounded-lg" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-32" />
          </div>
          <Skeleton className="h-24 w-full rounded-lg" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col items-center gap-3 rounded-xl border border-danger-600/30 bg-danger-50 px-4 py-6 text-center text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
        >
          <AlertTriangle className="h-5 w-5" aria-hidden />
          <div className="space-y-1">
            <p className="text-sm font-semibold">{copy.clients.detailErrorTitle}</p>
            <p className="text-[13px]">{error}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </div>
      ) : detail && customer ? (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2.5">
            {customer.doNotContact ? (
              <p className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-danger-800 dark:bg-danger-900/25 dark:text-danger-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span>
                  {interpolate(copy.clients.dncBanner, {
                    date: formatAnyDate(customer.doNotContactAt, locale),
                  })}
                </span>
              </p>
            ) : null}
            {customer.nextContactAfter ? (
              <p className="text-[12.5px] text-ink-muted">
                {interpolate(copy.clients.nextContactAfter, {
                  date: formatAnyDate(customer.nextContactAfter, locale),
                })}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              {customer.doNotContact ? (
                <Badge tone="danger" size="sm" dot>
                  {copy.clients.dnc}
                </Badge>
              ) : null}
              <Badge tone="outline" size="sm">
                {customer.status === 'archived' ? copy.clients.archived : copy.clients.active}
              </Badge>
              {!customer.doNotContact ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onRequestOptOut(customer)}
                  className="ml-auto text-danger-700 hover:border-danger-400 hover:bg-danger-50 hover:text-danger-800 dark:text-danger-300 dark:hover:bg-danger-900/30"
                >
                  <Ban className="h-4 w-4" aria-hidden />
                  {copy.clients.optOutButton}
                </Button>
              ) : null}
            </div>
          </div>

          <section className="space-y-3" aria-label={copy.clients.profile}>
            <h3 className="text-[13px] font-semibold text-ink">{copy.clients.profile}</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label={copy.clients.fullName}
                htmlFor={`${baseId}-name`}
                required
                error={fieldErrors.name}
              >
                <Input
                  id={`${baseId}-name`}
                  type="text"
                  autoComplete="off"
                  value={fullName}
                  onChange={(event) => {
                    setFullName(event.target.value);
                    setFieldErrors((prev) => clearFieldErrors(prev, 'name'));
                    setFormError(null);
                  }}
                  aria-invalid={fieldErrors.name ? true : undefined}
                  disabled={saving}
                />
              </Field>
              <Field label={copy.clients.email} htmlFor={`${baseId}-email`} error={fieldErrors.email}>
                <Input
                  id={`${baseId}-email`}
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  placeholder={copy.clients.emailPlaceholder}
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setFieldErrors((prev) => clearFieldErrors(prev, 'email'));
                    setFormError(null);
                  }}
                  aria-invalid={fieldErrors.email ? true : undefined}
                  disabled={saving}
                />
              </Field>
              <Field label={copy.clients.locale} htmlFor={`${baseId}-locale`}>
                <Select
                  id={`${baseId}-locale`}
                  value={preferredLocale}
                  onChange={(event) => {
                    setPreferredLocale(event.target.value as TemplateLocale);
                    setFormError(null);
                  }}
                  disabled={saving}
                >
                  {TEMPLATE_LOCALES.map((item) => (
                    <option key={item} value={item}>
                      {templateLocaleLabel(copy, item)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  loading={saving}
                  disabled={!dirty || saving}
                  onClick={() => void handleSave()}
                  className="w-full sm:w-auto"
                >
                  <Save className="h-4 w-4" aria-hidden />
                  {saving ? copy.clients.savingProfile : copy.clients.saveProfile}
                </Button>
              </div>
            </div>
            {formError ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{formError}</span>
              </p>
            ) : null}
          </section>

          <section className="space-y-2.5" aria-label={copy.clients.visitsTitle}>
            <h3 className="text-[13px] font-semibold text-ink">{copy.clients.visitsTitle}</h3>
            {detail.visits.length === 0 ? (
              <p className="text-[13px] text-ink-muted">{copy.clients.visitsEmpty}</p>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
                {detail.visits.map((visit) => (
                  <li key={visit.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-ink">
                        {visit.serviceName}
                        {visit.status && visit.status !== 'active' ? (
                          <Badge size="sm" tone="neutral" className="ml-2 align-middle">
                            {copy.status.cancelled}
                          </Badge>
                        ) : null}
                      </p>
                      <p className="numeric text-[12px] text-ink-subtle">
                        {formatDate(visit.localDate, locale)} ·{' '}
                        {interpolate(copy.settings.services.cycle, { days: visit.cycleDays })}
                      </p>
                    </div>
                    <span className="numeric text-[13px] font-medium text-ink">
                      {formatTnd(visit.effectiveAmountMillimes, locale)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2.5" aria-label={copy.clients.cyclesTitle}>
            <h3 className="text-[13px] font-semibold text-ink">{copy.clients.cyclesTitle}</h3>
            {detail.cycles.length === 0 ? (
              <p className="text-[13px] text-ink-muted">{copy.clients.cyclesEmpty}</p>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
                {detail.cycles.map((cycle) => (
                  <li key={cycle.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-ink">
                        {serviceNames.get(cycle.serviceId) ?? copy.common.none}
                      </p>
                      <p className="numeric text-[12px] text-ink-subtle">
                        {interpolate(copy.clients.cycleDue, {
                          date: formatDate(cycle.dueDate, locale),
                        })}
                      </p>
                      {cycle.statusReason ? (
                        <p className="text-[12px] text-ink-subtle">
                          {reasonLabel(copy, cycle.statusReason)}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <CycleStatusBadge status={cycle.status} copy={copy} />
                      {cycle.status === 'converted' ? (
                        <span className="numeric text-[12px] font-medium text-success-700 dark:text-success-300">
                          {formatTnd(cycle.recoveredAmountMillimes, locale)}
                        </span>
                      ) : null}
                      {cycle.status === 'converted' && cycle.convertedAt ? (
                        <span className="text-[11.5px] text-ink-subtle">
                          {formatDateTime(cycle.convertedAt, locale)}
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </Modal>
  );
}

export default CustomerDetailModal;
