import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Lock,
  Phone,
  Plus,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import type { ToastItem } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { retentionApi } from '../api';
import { interpolate, type RetentionCopy } from '../copy';
import { clearFieldErrors } from '../form';
import {
  attributionAmount,
  cleanPhone,
  formatDate,
  formatTnd,
  isPlausiblePhone,
  newRequestId,
  parseTndToMillimes,
} from '../format';
import type {
  CreateVisitResult,
  RetentionCustomer,
  RetentionService,
  UiLocale,
  VisitInput,
} from '../types';

type FieldKey = 'phone' | 'name' | 'service' | 'amount' | 'form';
type FieldErrors = Partial<Record<FieldKey, string>>;
type LookupState =
  | { status: 'idle' | 'loading' | 'none' | 'error'; customer: null }
  | { status: 'found'; customer: RetentionCustomer };

interface LastResult {
  dueDate: string | null;
  customerName: string;
  serviceName: string;
  attributionMillimes: number | null;
}

export interface QuickLogCardProps {
  services: RetentionService[];
  today: string;
  locale: UiLocale;
  copy: RetentionCopy;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  onLogged: (result: CreateVisitResult) => void | Promise<void>;
  onGoToServices: () => void;
}

const IDLE_LOOKUP: LookupState = { status: 'idle', customer: null };

export function QuickLogCard({
  services,
  today,
  locale,
  copy,
  toast,
  onLogged,
  onGoToServices,
}: QuickLogCardProps) {
  const baseId = useId();
  const activeServices = useMemo(
    () => services.filter((service) => service.active && !service.archivedAt),
    [services],
  );

  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [visitedAt, setVisitedAt] = useState(today);
  const [amount, setAmount] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [lookup, setLookup] = useState<LookupState>(IDLE_LOOKUP);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState<LastResult | null>(null);

  const phoneRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef<string | null>(null);
  const lookupSeqRef = useRef(0);
  const lookupTimerRef = useRef<number | null>(null);
  const lastLookupPhoneRef = useRef<string | null>(null);
  const nameFromLookupRef = useRef(false);

  const selectedService = activeServices.find((service) => service.id === serviceId) ?? null;
  const nameLocked = lookup.status === 'found';

  // Keep the selected service valid as services load, are added, or archived.
  useEffect(() => {
    const first = activeServices[0];
    if (first && !activeServices.some((service) => service.id === serviceId)) {
      setServiceId(first.id);
    } else if (!first && serviceId) {
      setServiceId('');
    }
  }, [activeServices, serviceId]);

  // Keep the default visit date current when bootstrap arrives/resolves today.
  useEffect(() => {
    setVisitedAt((prev) => (prev === '' ? today : prev));
  }, [today]);

  useEffect(
    () => () => {
      lookupSeqRef.current += 1;
    },
    [],
  );

  const clearSuccess = useCallback(() => {
    setLastResult(null);
  }, []);

  const runLookup = useCallback(async (rawPhone: string) => {
    const cleaned = cleanPhone(rawPhone);
    if (!isPlausiblePhone(cleaned)) return;
    if (lastLookupPhoneRef.current === cleaned) return;
    lastLookupPhoneRef.current = cleaned;
    const seq = ++lookupSeqRef.current;
    setLookup({ status: 'loading', customer: null });
    try {
      const match = await retentionApi.lookupCustomer(cleaned);
      if (lookupSeqRef.current !== seq) return;
      if (match) {
        setLookup({ status: 'found', customer: match });
        setName(match.fullName);
        nameFromLookupRef.current = true;
        setErrors((prev) => clearFieldErrors(prev, 'phone', 'name'));
      } else {
        setLookup({ status: 'none', customer: null });
        if (nameFromLookupRef.current) {
          setName('');
          nameFromLookupRef.current = false;
        }
      }
    } catch {
      if (lookupSeqRef.current !== seq) return;
      // Allow a later blur (or re-focus) to retry the same number.
      lastLookupPhoneRef.current = null;
      setLookup({ status: 'error', customer: null });
    }
  }, []);

  // Debounced lookup while typing a plausible number.
  useEffect(() => {
    const cleaned = cleanPhone(phone);
    if (!isPlausiblePhone(cleaned)) return undefined;
    if (lastLookupPhoneRef.current === cleaned) return undefined;
    const timer = window.setTimeout(() => {
      lookupTimerRef.current = null;
      void runLookup(cleaned);
    }, 450);
    lookupTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (lookupTimerRef.current === timer) lookupTimerRef.current = null;
    };
  }, [phone, runLookup]);

  const handlePhoneChange = (value: string) => {
    setPhone(value);
    lookupSeqRef.current += 1;
    lastLookupPhoneRef.current = null;
    if (lookup.status !== 'idle') {
      setLookup(IDLE_LOOKUP);
    }
    if (nameFromLookupRef.current) {
      setName('');
      nameFromLookupRef.current = false;
    }
    setErrors((prev) => clearFieldErrors(prev, 'phone', 'form'));
    clearSuccess();
  };

  const handlePhoneBlur = () => {
    const cleaned = cleanPhone(phone);
    if (!cleaned || !isPlausiblePhone(cleaned)) return;
    if (lastLookupPhoneRef.current !== cleaned) {
      if (lookupTimerRef.current !== null) {
        window.clearTimeout(lookupTimerRef.current);
        lookupTimerRef.current = null;
      }
      void runLookup(cleaned);
    }
  };

  const handleNameChange = (value: string) => {
    setName(value);
    setErrors((prev) => clearFieldErrors(prev, 'name', 'form'));
    clearSuccess();
  };

  const handleServiceChange = (value: string) => {
    setServiceId(value);
    setErrors((prev) => clearFieldErrors(prev, 'service', 'form'));
    clearSuccess();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const cleanedPhone = cleanPhone(phone);
    const nextErrors: FieldErrors = {};
    if (!cleanedPhone) {
      nextErrors.phone = copy.quickLog.phoneRequired;
    } else if (!isPlausiblePhone(cleanedPhone)) {
      nextErrors.phone = copy.quickLog.phoneInvalid;
    }

    const trimmedName = name.trim();
    const existing = lookup.status === 'found' ? lookup.customer : null;
    const nameRequired = lookup.status === 'none' || lookup.status === 'idle';
    if (!existing && !trimmedName && nameRequired) {
      nextErrors.name = copy.quickLog.nameRequired;
    }

    if (!serviceId || !selectedService) {
      nextErrors.service = copy.quickLog.serviceRequired;
    }

    let amountMillimes: number | null = null;
    const trimmedAmount = amount.trim();
    if (trimmedAmount) {
      const parsed = parseTndToMillimes(trimmedAmount);
      if (parsed === null) {
        nextErrors.amount = copy.quickLog.amountInvalid;
      } else {
        amountMillimes = parsed;
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.phone) phoneRef.current?.focus();
      return;
    }
    if (!selectedService) return;

    // One requestId per logical submission, reused across network retries.
    if (!requestIdRef.current) requestIdRef.current = newRequestId();
    const fullName = existing ? existing.fullName : trimmedName || undefined;
    const payload: VisitInput = {
      requestId: requestIdRef.current,
      phone: cleanedPhone,
      serviceId,
      ...(fullName ? { fullName } : {}),
      ...(visitedAt ? { visitedAt } : {}),
      ...(amountMillimes !== null ? { amountMillimes } : {}),
    };

    setSubmitting(true);
    setErrors({});
    try {
      const result = await retentionApi.createVisit(payload);
      requestIdRef.current = null;
      const dueDate = result.cycle?.dueDate ?? null;
      const resolvedName = result.customer?.fullName || fullName || cleanedPhone;
      const recovered = attributionAmount(result.attribution);

      setLastResult({
        dueDate,
        customerName: resolvedName,
        serviceName: result.visit?.serviceName || selectedService.name,
        attributionMillimes: recovered,
      });

      // Reset the quick-entry fields; keep the selected service for speed.
      lookupSeqRef.current += 1;
      lastLookupPhoneRef.current = null;
      nameFromLookupRef.current = false;
      setPhone('');
      setName('');
      setAmount('');
      setVisitedAt(today);
      setLookup(IDLE_LOOKUP);
      setShowOptions(false);

      if (result.attribution) {
        const description = interpolate(copy.quickLog.attributionToastDescription, {
          name: resolvedName,
        });
        toast({
          title:
            recovered !== null
              ? interpolate(copy.quickLog.attributionToast, {
                  amount: formatTnd(recovered, locale),
                })
              : copy.quickLog.attributionToastPlain,
          description,
          tone: 'success',
        });
      } else {
        toast({
          title: copy.quickLog.successTitle,
          description: dueDate
            ? interpolate(copy.quickLog.nextDue, { date: formatDate(dueDate, locale) })
            : copy.quickLog.successNoCycle,
          tone: 'success',
        });
      }

      await onLogged(result);
      phoneRef.current?.focus();
    } catch (cause) {
      const message = cause instanceof Error && cause.message ? cause.message : copy.common.error;
      const lower = message.toLowerCase();
      if (/phone|t[ée]l[ée]phone|num[ée]ro|mobile/.test(lower)) {
        setErrors({ phone: copy.quickLog.phoneInvalid });
      } else if (/fullname|full name|\bname\b|\bnom\b/.test(lower)) {
        setErrors({ name: copy.quickLog.nameRequired });
      } else {
        setErrors({ form: message });
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (activeServices.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={Sparkles}
          title={copy.quickLog.noServicesTitle}
          description={copy.quickLog.noServicesDescription}
          action={
            <Button type="button" variant="primary" size="sm" onClick={onGoToServices}>
              <Plus className="h-4 w-4" aria-hidden />
              {copy.quickLog.goToServices}
            </Button>
          }
        />
      </Card>
    );
  }

  const defaultPriceHint =
    selectedService && selectedService.defaultPriceMillimes > 0
      ? interpolate(copy.quickLog.amountHint, {
          price: formatTnd(selectedService.defaultPriceMillimes, locale),
        })
      : copy.quickLog.amountHintNoDefault;

  const phoneHint =
    lookup.status === 'loading' ? (
      <span className="inline-flex items-center gap-1.5">
        <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        {copy.quickLog.lookupLoading}
      </span>
    ) : lookup.status === 'found' ? (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <Badge size="sm" tone="brand" dot>
          {copy.quickLog.existingClient}
        </Badge>
        <span>{copy.quickLog.existingClientHint}</span>
      </span>
    ) : lookup.status === 'none' ? (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <Badge size="sm" tone="outline">
          {copy.quickLog.newClient}
        </Badge>
        <span>{copy.quickLog.newClientHint}</span>
      </span>
    ) : lookup.status === 'error' ? (
      <span className="text-warning-700 dark:text-warning-300">{copy.quickLog.lookupFailed}</span>
    ) : (
      copy.quickLog.phoneHint
    );

  return (
    <Card className="overflow-hidden">
      <form onSubmit={handleSubmit} noValidate>
        <div className="flex flex-col gap-1 border-b border-line bg-surface-2/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
              {copy.quickLog.title}
            </h2>
            <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
              {copy.quickLog.subtitle}
            </p>
          </div>
          <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-brand-800 sm:inline-flex dark:text-accent-bright">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {copy.page.eyebrow}
          </span>
        </div>

        <div className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12">
            <Field
              className="lg:col-span-3"
              label={copy.quickLog.phoneLabel}
              htmlFor={`${baseId}-phone`}
              error={errors.phone}
              hint={phoneHint}
              required
            >
              <Input
                ref={phoneRef}
                id={`${baseId}-phone`}
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                autoFocus
                placeholder={copy.quickLog.phonePlaceholder}
                value={phone}
                onChange={(event) => handlePhoneChange(event.target.value)}
                onBlur={handlePhoneBlur}
                iconStart={<Phone aria-hidden />}
                aria-invalid={errors.phone ? true : undefined}
              />
            </Field>

            <Field
              className="lg:col-span-3"
              label={copy.quickLog.nameLabel}
              htmlFor={`${baseId}-name`}
              error={errors.name}
              hint={nameLocked ? copy.quickLog.nameLockedHint : undefined}
              required={!nameLocked}
            >
              <Input
                id={`${baseId}-name`}
                name="fullName"
                type="text"
                autoComplete="off"
                placeholder={copy.quickLog.namePlaceholder}
                value={name}
                onChange={(event) => handleNameChange(event.target.value)}
                readOnly={nameLocked}
                iconStart={<UserRound aria-hidden />}
                iconEnd={nameLocked ? <Lock aria-hidden /> : undefined}
                aria-invalid={errors.name ? true : undefined}
                aria-readonly={nameLocked || undefined}
                className={cn(nameLocked && 'cursor-default bg-surface-2 text-ink-muted')}
              />
            </Field>

            <Field
              className="lg:col-span-3"
              label={copy.quickLog.serviceLabel}
              htmlFor={`${baseId}-service`}
              error={errors.service}
              required
            >
              <Select
                id={`${baseId}-service`}
                name="serviceId"
                value={serviceId}
                onChange={(event) => handleServiceChange(event.target.value)}
                aria-invalid={errors.service ? true : undefined}
              >
                {!selectedService ? (
                  <option value="">{copy.quickLog.servicePlaceholder}</option>
                ) : null}
                {activeServices.map((service) => (
                  <option key={service.id} value={service.id}>
                    {interpolate(copy.quickLog.serviceOption, {
                      name: service.name,
                      days: service.cycleDays,
                    })}
                  </option>
                ))}
              </Select>
            </Field>

            <div className="flex items-start pt-0 sm:col-span-2 lg:col-span-3 lg:pt-[22px]">
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={submitting}
                className="w-full"
              >
                <Plus className="h-4 w-4" aria-hidden />
                {submitting ? copy.quickLog.submitting : copy.quickLog.submit}
              </Button>
            </div>
          </div>

          {lookup.status === 'found' && lookup.customer.doNotContact ? (
            <p className="flex items-start gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3 py-2.5 text-[13px] leading-snug text-warning-800 dark:bg-warning-900/25 dark:text-warning-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{copy.quickLog.dncNotice}</span>
            </p>
          ) : null}

          {errors.form ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{errors.form}</span>
            </p>
          ) : null}

          <div className="flex flex-col gap-3">
            <div>
              <button
                type="button"
                onClick={() => setShowOptions((prev) => !prev)}
                aria-expanded={showOptions}
                aria-controls={`${baseId}-options`}
                className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] font-medium text-ink-muted transition-colors hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <ChevronDown
                  className={cn(
                    'h-4 w-4 transition-transform duration-180',
                    showOptions && 'rotate-180',
                  )}
                  aria-hidden
                />
                {showOptions ? copy.quickLog.optionsHide : copy.quickLog.optionsToggle}
              </button>

              {showOptions ? (
                <div
                  id={`${baseId}-options`}
                  className="mt-3 grid grid-cols-1 gap-4 rounded-lg border border-line bg-surface-2/50 p-4 sm:grid-cols-2"
                >
                  <Field
                    label={copy.quickLog.visitedAtLabel}
                    htmlFor={`${baseId}-visited-at`}
                    hint={copy.quickLog.visitedAtHint}
                  >
                    <Input
                      id={`${baseId}-visited-at`}
                      name="visitedAt"
                      type="date"
                      max={today}
                      value={visitedAt}
                      onChange={(event) => setVisitedAt(event.target.value)}
                    />
                  </Field>
                  <Field
                    label={copy.quickLog.amountLabel}
                    htmlFor={`${baseId}-amount`}
                    hint={defaultPriceHint}
                    error={errors.amount}
                  >
                    <Input
                      id={`${baseId}-amount`}
                      name="amount"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={copy.quickLog.amountPlaceholder}
                      value={amount}
                      onChange={(event) => {
                        setAmount(event.target.value);
                        setErrors((prev) => clearFieldErrors(prev, 'amount', 'form'));
                      }}
                      aria-invalid={errors.amount ? true : undefined}
                    />
                  </Field>
                </div>
              ) : null}
            </div>

            {lastResult ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-start gap-2.5 rounded-lg border border-success-600/30 bg-success-50 px-3.5 py-3 text-success-900 dark:bg-success-900/30 dark:text-success-100"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-600 dark:text-success-300" aria-hidden />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-[13px] font-semibold">
                    {copy.quickLog.successTitle} · {lastResult.customerName} ·{' '}
                    {lastResult.serviceName}
                  </p>
                  <p className="text-[13px]">
                    {lastResult.dueDate
                      ? interpolate(copy.quickLog.nextDue, {
                          date: formatDate(lastResult.dueDate, locale),
                        })
                      : copy.quickLog.successNoCycle}
                  </p>
                  {lastResult.attributionMillimes !== null ? (
                    <p className="text-[12.5px] text-success-800 dark:text-success-200">
                      {interpolate(copy.quickLog.successAttribution, {
                        amount: formatTnd(lastResult.attributionMillimes, locale),
                      })}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </form>
    </Card>
  );
}

export default QuickLogCard;
