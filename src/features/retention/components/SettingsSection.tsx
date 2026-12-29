import { useId, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Info, RotateCcw, Save } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import type { ToastItem } from '@/components/ui/toast';
import { retentionApi } from '../api';
import {
  TEMPLATE_LOCALES,
  interpolate,
  templateLocaleLabel,
  type RetentionCopy,
} from '../copy';
import { formatMinutes, minutesToTimeInput, timeInputToMinutes } from '../format';
import type {
  RetentionSettings,
  SettingsUpdate,
  TemplateLocale,
} from '../types';

const TIMEZONE_SUGGESTIONS = [
  'Africa/Tunis',
  'Europe/Paris',
  'UTC',
  'Africa/Algiers',
  'Africa/Casablanca',
  'Africa/Tripoli',
  'Europe/London',
  'Europe/Brussels',
  'America/New_York',
  'Asia/Dubai',
];

type ErrorKey =
  | 'timezone'
  | 'window'
  | 'cooldown'
  | 'quietDays'
  | 'attribution'
  | 'grace'
  | 'bookingUrl';
type FormErrors = Partial<Record<ErrorKey, string>>;

export interface SettingsSectionProps {
  settings: RetentionSettings;
  businessTimezone: string;
  canManage: boolean;
  copy: RetentionCopy;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  onSaved: () => void | Promise<void>;
}

function parseWholeNumber(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min || value > max) return null;
  return value;
}

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function SettingsSection({
  settings,
  businessTimezone,
  canManage,
  copy,
  toast,
  onSaved,
}: SettingsSectionProps) {
  const baseId = useId();
  const timezoneListId = `${baseId}-timezones`;

  const initial = useMemo(
    () => ({
      enabled: settings.enabled,
      automationEnabled: settings.automationEnabled,
      timezone: settings.timezone,
      defaultLocale: settings.defaultLocale,
      fallbackLocale: settings.fallbackLocale,
      windowStart: minutesToTimeInput(settings.windowStartMinute),
      windowEnd: minutesToTimeInput(settings.windowEndMinute),
      cooldown: String(settings.cooldownDays),
      quietDays: String(settings.postVisitQuietDays),
      attribution: String(settings.attributionWindowDays),
      grace: String(settings.overdueGraceDays),
      bookingUrl: settings.bookingUrl ?? '',
    }),
    [settings],
  );

  const [enabled, setEnabled] = useState(initial.enabled);
  const [automationEnabled, setAutomationEnabled] = useState(initial.automationEnabled);
  const [timezone, setTimezone] = useState(initial.timezone);
  const [defaultLocale, setDefaultLocale] = useState<TemplateLocale>(initial.defaultLocale);
  const [fallbackLocale, setFallbackLocale] = useState<TemplateLocale>(initial.fallbackLocale);
  const [windowStart, setWindowStart] = useState(initial.windowStart);
  const [windowEnd, setWindowEnd] = useState(initial.windowEnd);
  // <input type="time"> cannot represent 24:00, so a stored end of 1440 is
  // displayed as 23:59. Preserve the real 1440 value unless the user edits it.
  const [windowEndEdited, setWindowEndEdited] = useState(false);
  const [cooldown, setCooldown] = useState(initial.cooldown);
  const [quietDays, setQuietDays] = useState(initial.quietDays);
  const [attribution, setAttribution] = useState(initial.attribution);
  const [grace, setGrace] = useState(initial.grace);
  const [bookingUrl, setBookingUrl] = useState(initial.bookingUrl);
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty =
    enabled !== initial.enabled ||
    automationEnabled !== initial.automationEnabled ||
    timezone !== initial.timezone ||
    defaultLocale !== initial.defaultLocale ||
    fallbackLocale !== initial.fallbackLocale ||
    windowStart !== initial.windowStart ||
    windowEnd !== initial.windowEnd ||
    cooldown !== initial.cooldown ||
    quietDays !== initial.quietDays ||
    attribution !== initial.attribution ||
    grace !== initial.grace ||
    bookingUrl !== initial.bookingUrl;

  const clearError = (key: ErrorKey) => {
    setErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setFormError(null);
  };

  const handleReset = () => {
    setEnabled(initial.enabled);
    setAutomationEnabled(initial.automationEnabled);
    setTimezone(initial.timezone);
    setDefaultLocale(initial.defaultLocale);
    setFallbackLocale(initial.fallbackLocale);
    setWindowStart(initial.windowStart);
    setWindowEnd(initial.windowEnd);
    setWindowEndEdited(false);
    setCooldown(initial.cooldown);
    setQuietDays(initial.quietDays);
    setAttribution(initial.attribution);
    setGrace(initial.grace);
    setBookingUrl(initial.bookingUrl);
    setErrors({});
    setFormError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !canManage) return;

    const next: FormErrors = {};
    const trimmedTimezone = timezone.trim();
    if (!trimmedTimezone) next.timezone = copy.settings.general.timezoneRequired;
    else if (!isValidTimezone(trimmedTimezone)) next.timezone = copy.settings.general.timezoneInvalid;

    const startMinute = timeInputToMinutes(windowStart);
    const endMinute =
      !windowEndEdited && settings.windowEndMinute >= 1440
        ? 1440
        : timeInputToMinutes(windowEnd);
    if (startMinute === null || endMinute === null) {
      next.window = copy.settings.general.windowRequired;
    } else if (startMinute >= endMinute) {
      next.window = copy.settings.general.windowInvalid;
    }

    const cooldownValue = parseWholeNumber(cooldown, 1, 90);
    if (cooldownValue === null) next.cooldown = copy.settings.general.cooldownInvalid;
    const quietValue = parseWholeNumber(quietDays, 0, 60);
    if (quietValue === null) next.quietDays = copy.settings.general.quietDaysInvalid;
    const attributionValue = parseWholeNumber(attribution, 1, 180);
    if (attributionValue === null) next.attribution = copy.settings.general.attributionInvalid;
    const graceValue = parseWholeNumber(grace, 0, 90);
    if (graceValue === null) next.grace = copy.settings.general.graceInvalid;

    const trimmedBooking = bookingUrl.trim();
    let bookingValid = true;
    if (trimmedBooking) {
      try {
        const parsed = new URL(trimmedBooking);
        bookingValid = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        bookingValid = false;
      }
    }
    if (!bookingValid) next.bookingUrl = copy.settings.general.bookingInvalid;

    if (
      Object.keys(next).length > 0 ||
      startMinute === null ||
      endMinute === null ||
      cooldownValue === null ||
      quietValue === null ||
      attributionValue === null ||
      graceValue === null
    ) {
      setErrors(next);
      return;
    }

    const patch: SettingsUpdate = {
      enabled,
      automationEnabled,
      timezone: trimmedTimezone,
      defaultLocale,
      fallbackLocale,
      windowStartMinute: startMinute,
      windowEndMinute: endMinute,
      cooldownDays: cooldownValue,
      postVisitQuietDays: quietValue,
      attributionWindowDays: attributionValue,
      overdueGraceDays: graceValue,
      bookingUrl: trimmedBooking || null,
    };

    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      await retentionApi.updateSettings(patch);
      toast({ title: copy.settings.general.saveSuccess, tone: 'success' });
      await onSaved();
    } catch (cause) {
      setFormError(
        cause instanceof Error && cause.message ? cause.message : copy.settings.general.saveError,
      );
    } finally {
      setSaving(false);
    }
  };

  const disabled = !canManage || saving;

  return (
    <Card>
      <form onSubmit={handleSubmit} noValidate>
        <div className="flex flex-col gap-5 p-5 sm:p-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
                {copy.settings.general.title}
              </h3>
              {!canManage ? (
                <Badge size="sm" tone="neutral">
                  {copy.settings.general.readOnly}
                </Badge>
              ) : null}
            </div>
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
              {copy.settings.general.description}
            </p>
          </div>

          <p className="flex items-start gap-2.5 rounded-lg border border-info-600/25 bg-info-50 px-3.5 py-3 text-[13px] leading-relaxed text-info-900 dark:bg-info-900/25 dark:text-info-100">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-info-600 dark:text-info-300" aria-hidden />
            <span>{copy.settings.general.automationNotice}</span>
          </p>

          <label
            htmlFor={`${baseId}-enabled`}
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-surface-2/40 px-3.5 py-3"
          >
            <input
              id={`${baseId}-enabled`}
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
              checked={enabled}
              disabled={disabled}
              onChange={(event) => {
                setEnabled(event.target.checked);
                setFormError(null);
              }}
            />
            <span className="min-w-0">
              <span className="block text-[13.5px] font-medium text-ink">
                {copy.settings.general.enabledLabel}
              </span>
              <span className="mt-0.5 block text-[12.5px] leading-relaxed text-ink-muted">
                {copy.settings.general.enabledHint}
              </span>
            </span>
          </label>

          <label
            htmlFor={`${baseId}-automation`}
            className="flex cursor-pointer items-start gap-3 rounded-lg border border-line bg-surface-2/40 px-3.5 py-3"
          >
            <input
              id={`${baseId}-automation`}
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
              checked={automationEnabled}
              disabled={disabled}
              onChange={(event) => {
                setAutomationEnabled(event.target.checked);
                setFormError(null);
              }}
            />
            <span className="min-w-0">
              <span className="block text-[13.5px] font-medium text-ink">
                {copy.settings.general.automationLabel}
              </span>
              <span className="mt-0.5 block text-[12.5px] leading-relaxed text-ink-muted">
                {copy.settings.general.automationHint}
              </span>
            </span>
          </label>

          <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                className="sm:col-span-2"
                label={copy.settings.general.timezoneLabel}
                htmlFor={`${baseId}-timezone`}
                hint={copy.settings.general.timezoneHint}
                error={errors.timezone}
                required
              >
                <Input
                  id={`${baseId}-timezone`}
                  type="text"
                  autoComplete="off"
                  list={timezoneListId}
                  value={timezone}
                  onChange={(event) => {
                    setTimezone(event.target.value);
                    clearError('timezone');
                  }}
                  aria-invalid={errors.timezone ? true : undefined}
                />
                <datalist id={timezoneListId}>
                  {TIMEZONE_SUGGESTIONS.map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
              </Field>

              <Field
                label={copy.settings.general.defaultLocaleLabel}
                htmlFor={`${baseId}-default-locale`}
              >
                <Select
                  id={`${baseId}-default-locale`}
                  value={defaultLocale}
                  onChange={(event) => {
                    setDefaultLocale(event.target.value as TemplateLocale);
                    setFormError(null);
                  }}
                >
                  {TEMPLATE_LOCALES.map((item) => (
                    <option key={item} value={item}>
                      {templateLocaleLabel(copy, item)}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field
                label={copy.settings.general.fallbackLocaleLabel}
                htmlFor={`${baseId}-fallback-locale`}
              >
                <Select
                  id={`${baseId}-fallback-locale`}
                  value={fallbackLocale}
                  onChange={(event) => {
                    setFallbackLocale(event.target.value as TemplateLocale);
                    setFormError(null);
                  }}
                >
                  {TEMPLATE_LOCALES.map((item) => (
                    <option key={item} value={item}>
                      {templateLocaleLabel(copy, item)}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field
                className="sm:col-span-2"
                label={copy.settings.general.windowLabel}
                hint={copy.settings.general.windowHint}
                error={errors.window}
              >
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${baseId}-window-start`}
                      className="block text-[12px] text-ink-subtle"
                    >
                      {copy.settings.general.windowStartLabel}
                    </label>
                    <Input
                      id={`${baseId}-window-start`}
                      type="time"
                      step={300}
                      value={windowStart}
                      onChange={(event) => {
                        setWindowStart(event.target.value);
                        clearError('window');
                      }}
                      aria-invalid={errors.window ? true : undefined}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${baseId}-window-end`}
                      className="block text-[12px] text-ink-subtle"
                    >
                      {copy.settings.general.windowEndLabel}
                    </label>
                    <Input
                      id={`${baseId}-window-end`}
                      type="time"
                      step={300}
                      value={windowEnd}
                      onChange={(event) => {
                        setWindowEnd(event.target.value);
                        setWindowEndEdited(true);
                        clearError('window');
                      }}
                      aria-invalid={errors.window ? true : undefined}
                    />
                  </div>
                </div>
              </Field>

              <Field
                label={copy.settings.general.cooldownLabel}
                htmlFor={`${baseId}-cooldown`}
                hint={copy.settings.general.cooldownHint}
                error={errors.cooldown}
              >
                <Input
                  id={`${baseId}-cooldown`}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={cooldown}
                  onChange={(event) => {
                    setCooldown(event.target.value);
                    clearError('cooldown');
                  }}
                  aria-invalid={errors.cooldown ? true : undefined}
                />
              </Field>

              <Field
                label={copy.settings.general.quietDaysLabel}
                htmlFor={`${baseId}-quiet-days`}
                hint={copy.settings.general.quietDaysHint}
                error={errors.quietDays}
              >
                <Input
                  id={`${baseId}-quiet-days`}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={quietDays}
                  onChange={(event) => {
                    setQuietDays(event.target.value);
                    clearError('quietDays');
                  }}
                  aria-invalid={errors.quietDays ? true : undefined}
                />
              </Field>

              <Field
                label={copy.settings.general.attributionLabel}
                htmlFor={`${baseId}-attribution`}
                hint={copy.settings.general.attributionHint}
                error={errors.attribution}
              >
                <Input
                  id={`${baseId}-attribution`}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={attribution}
                  onChange={(event) => {
                    setAttribution(event.target.value);
                    clearError('attribution');
                  }}
                  aria-invalid={errors.attribution ? true : undefined}
                />
              </Field>

              <Field
                label={copy.settings.general.graceLabel}
                htmlFor={`${baseId}-grace`}
                hint={copy.settings.general.graceHint}
                error={errors.grace}
              >
                <Input
                  id={`${baseId}-grace`}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={grace}
                  onChange={(event) => {
                    setGrace(event.target.value);
                    clearError('grace');
                  }}
                  aria-invalid={errors.grace ? true : undefined}
                />
              </Field>

              <Field
                className="sm:col-span-2"
                label={copy.settings.general.bookingLabel}
                htmlFor={`${baseId}-booking`}
                hint={copy.settings.general.bookingHint}
                error={errors.bookingUrl}
              >
                <Input
                  id={`${baseId}-booking`}
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  placeholder={copy.settings.general.bookingPlaceholder}
                  value={bookingUrl}
                  onChange={(event) => {
                    setBookingUrl(event.target.value);
                    clearError('bookingUrl');
                  }}
                  aria-invalid={errors.bookingUrl ? true : undefined}
                />
              </Field>
            </div>
          </fieldset>

          <dl className="grid grid-cols-1 gap-3 rounded-lg border border-line bg-surface-2/60 px-3.5 py-3 text-[12.5px] sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="font-semibold text-ink-subtle">
                {copy.settings.general.currencyLabel}
              </dt>
              <dd className="mt-0.5 text-ink">{copy.settings.general.currencyValue}</dd>
            </div>
            <div className="min-w-0">
              <dt className="font-semibold text-ink-subtle">
                {copy.settings.general.timezoneLabel}
              </dt>
              <dd className="mt-0.5 text-ink">
                {interpolate(copy.settings.general.businessTimezone, {
                  tz: businessTimezone || settings.timezone,
                })}
              </dd>
            </div>
          </dl>

          {formError ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{formError}</span>
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={saving}
              disabled={!canManage || !dirty || saving}
              title={!canManage ? copy.settings.services.ownerOnly : undefined}
            >
              <Save className="h-4 w-4" aria-hidden />
              {saving ? copy.settings.general.saving : copy.settings.general.save}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReset}
              disabled={!canManage || !dirty || saving}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              {copy.settings.general.reset}
            </Button>
            <span className="text-[12px] text-ink-subtle">
              {`${formatMinutes(settings.windowStartMinute)} – ${formatMinutes(settings.windowEndMinute)} · ${settings.timezone}`}
            </span>
          </div>
        </div>
      </form>
    </Card>
  );
}

export default SettingsSection;
