import { useId, useMemo, useState } from 'react';
import { AlertTriangle, Check, Lock, RotateCcw, Save } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import type { ToastItem } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { loyaltyApi } from '../api';
import { FALLBACK_DESIGN } from '../constants';
import { interpolate, type LoyaltyCopy } from '../copy';
import { errorText, isHexColor, parseInteger } from '../format';
import { STAMP_ICON_COMPONENTS } from '../icons';
import type {
  CreditPeriod,
  DesignData,
  LoyaltyBusiness,
  LoyaltyProgram,
  LoyaltyServiceOption,
  StampIconKey,
  ThemeKey,
} from '../types';
import { StampCardPreview } from './StampCardPreview';

interface ProgramFormState {
  name: string;
  description: string;
  targetStamps: string;
  welcomeStamp: boolean;
  creditLimit: string;
  creditPeriod: CreditPeriod;
  rewardTitle: string;
  rewardDescription: string;
  rewardExpiryDays: string;
  redemptionTtlMinutes: string;
  themeKey: ThemeKey;
  primaryColor: string;
  accentColor: string;
  stampIcon: StampIconKey;
  retentionServiceId: string;
  active: boolean;
}

type ProgramErrorKey =
  | 'name'
  | 'description'
  | 'targetStamps'
  | 'creditLimit'
  | 'rewardTitle'
  | 'rewardDescription'
  | 'rewardExpiryDays'
  | 'redemptionTtlMinutes'
  | 'primaryColor'
  | 'accentColor';

type ProgramErrors = Partial<Record<ProgramErrorKey, string>>;

function toForm(program: LoyaltyProgram): ProgramFormState {
  return {
    name: program.name,
    description: program.description ?? '',
    targetStamps: String(program.targetStamps),
    welcomeStamp: program.welcomeStamp,
    creditLimit: String(program.creditLimit),
    creditPeriod: program.creditPeriod,
    rewardTitle: program.rewardTitle,
    rewardDescription: program.rewardDescription ?? '',
    rewardExpiryDays: String(program.rewardExpiryDays),
    redemptionTtlMinutes: String(program.redemptionTtlMinutes),
    themeKey: program.themeKey,
    primaryColor: program.primaryColor.toUpperCase(),
    accentColor: program.accentColor.toUpperCase(),
    stampIcon: program.stampIcon,
    retentionServiceId: program.retentionServiceId ?? '',
    active: program.active,
  };
}

function serializeForm(form: ProgramFormState): string {
  return [
    form.name,
    form.description,
    form.targetStamps,
    form.welcomeStamp ? '1' : '0',
    form.creditLimit,
    form.creditPeriod,
    form.rewardTitle,
    form.rewardDescription,
    form.rewardExpiryDays,
    form.redemptionTtlMinutes,
    form.themeKey,
    form.primaryColor,
    form.accentColor,
    form.stampIcon,
    form.retentionServiceId,
    form.active ? '1' : '0',
  ].join('\u0000');
}

export interface ProgramTabProps {
  program: LoyaltyProgram;
  business: LoyaltyBusiness;
  services: LoyaltyServiceOption[];
  canManage: boolean;
  design: DesignData;
  copy: LoyaltyCopy;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  onSaved: (program: LoyaltyProgram) => void;
}

export function ProgramTab({
  program,
  business,
  services,
  canManage,
  design,
  copy,
  toast,
  onSaved,
}: ProgramTabProps) {
  const baseId = useId();
  const [form, setForm] = useState<ProgramFormState>(() => toForm(program));
  const [errors, setErrors] = useState<ProgramErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const baseline = useMemo(() => toForm(program), [program]);
  const baselineSerialized = useMemo(() => serializeForm(baseline), [baseline]);
  const dirty = serializeForm(form) !== baselineSerialized;

  const targetNumber = parseInteger(form.targetStamps) ?? program.targetStamps;
  const currentTheme =
    design.themes.find((theme) => theme.key === form.themeKey) ??
    design.themes[0] ??
    FALLBACK_DESIGN.themes[0]!;
  const previewPrimary = isHexColor(form.primaryColor) ? form.primaryColor : program.primaryColor;
  const previewAccent = isHexColor(form.accentColor) ? form.accentColor : program.accentColor;

  const setField = <K extends keyof ProgramFormState>(key: K, value: ProgramFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors({});
    setSaveError(null);
  };

  const selectTheme = (themeKey: ThemeKey) => {
    if (!canManage) return;
    const theme = design.themes.find((item) => item.key === themeKey);
    setForm((prev) => ({
      ...prev,
      themeKey,
      ...(theme
        ? {
            primaryColor: theme.primaryColor.toUpperCase(),
            accentColor: theme.accentColor.toUpperCase(),
            stampIcon: theme.defaultStampIcon,
          }
        : {}),
    }));
    setErrors({});
    setSaveError(null);
  };

  const validate = (): { update: Parameters<typeof loyaltyApi.updateProgram>[0] | null; errors: ProgramErrors } => {
    const nextErrors: ProgramErrors = {};
    const name = form.name.trim();
    const description = form.description.trim();
    const target = parseInteger(form.targetStamps);
    const creditLimit = parseInteger(form.creditLimit);
    const rewardTitle = form.rewardTitle.trim();
    const rewardDescription = form.rewardDescription.trim();
    const rewardExpiryDays = parseInteger(form.rewardExpiryDays);
    const redemptionTtlMinutes = parseInteger(form.redemptionTtlMinutes);
    const primaryColor = form.primaryColor.trim().toUpperCase();
    const accentColor = form.accentColor.trim().toUpperCase();

    if (!name) nextErrors.name = copy.program.nameRequired;
    else if (name.length > 80) nextErrors.name = copy.program.nameTooLong;
    if (description.length > 300) nextErrors.description = copy.program.descriptionTooLong;
    if (target === null || target < 2 || target > 50) nextErrors.targetStamps = copy.program.targetInvalid;
    if (creditLimit === null || creditLimit < 1 || creditLimit > 10) {
      nextErrors.creditLimit = copy.program.creditLimitInvalid;
    }
    if (!rewardTitle) nextErrors.rewardTitle = copy.program.rewardTitleRequired;
    else if (rewardTitle.length > 80) nextErrors.rewardTitle = copy.program.rewardTitleTooLong;
    if (rewardDescription.length > 300) {
      nextErrors.rewardDescription = copy.program.rewardDescriptionTooLong;
    }
    if (rewardExpiryDays === null || rewardExpiryDays < 1 || rewardExpiryDays > 365) {
      nextErrors.rewardExpiryDays = copy.program.rewardExpiryInvalid;
    }
    if (redemptionTtlMinutes === null || redemptionTtlMinutes < 5 || redemptionTtlMinutes > 120) {
      nextErrors.redemptionTtlMinutes = copy.program.ttlInvalid;
    }
    if (!isHexColor(primaryColor)) nextErrors.primaryColor = copy.program.colorInvalid;
    if (!isHexColor(accentColor)) nextErrors.accentColor = copy.program.colorInvalid;

    if (Object.keys(nextErrors).length > 0) return { update: null, errors: nextErrors };

    return {
      errors: nextErrors,
      update: {
        name,
        description: description || null,
        targetStamps: target ?? program.targetStamps,
        welcomeStamp: form.welcomeStamp,
        creditLimit: creditLimit ?? program.creditLimit,
        creditPeriod: form.creditPeriod,
        rewardTitle,
        rewardDescription: rewardDescription || null,
        rewardExpiryDays: rewardExpiryDays ?? program.rewardExpiryDays,
        redemptionTtlMinutes: redemptionTtlMinutes ?? program.redemptionTtlMinutes,
        themeKey: form.themeKey,
        primaryColor,
        accentColor,
        stampIcon: form.stampIcon,
        retentionServiceId: form.retentionServiceId || null,
        active: form.active,
      },
    };
  };

  const handleSave = async () => {
    if (!canManage || saving) return;
    const result = validate();
    if (!result.update) {
      setErrors(result.errors);
      setSaveError(copy.program.validationError);
      return;
    }
    setSaving(true);
    setSaveError(null);
    setErrors({});
    try {
      const saved = await loyaltyApi.updateProgram(result.update);
      toast({
        title: copy.program.saveSuccess,
        description: copy.program.saveSuccessDescription,
        tone: 'success',
      });
      onSaved(saved);
    } catch (cause) {
      const message = errorText(cause, copy.program.saveError);
      setSaveError(message);
      toast({ title: copy.program.saveError, description: message, tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setForm(baseline);
    setErrors({});
    setSaveError(null);
  };

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col gap-5">
        {!canManage ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-line bg-surface-2/70 px-3.5 py-3 text-[13px] leading-relaxed text-ink-muted"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-semibold text-ink">{copy.program.readOnlyTitle}</p>
              <p className="mt-0.5">{copy.program.readOnlyDescription}</p>
            </div>
          </div>
        ) : null}

        {!form.active ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{copy.page.inactiveBanner}</span>
          </div>
        ) : null}

        <Card className="p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
                {copy.program.title}
              </h2>
              <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
                {copy.program.description}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.active}
                  aria-label={copy.program.activeLabel}
                  disabled={!canManage || saving}
                  onClick={() => setField('active', !form.active)}
                  className={cn(
                    'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-180 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-60',
                    form.active ? 'bg-brand-500 dark:bg-brand-400' : 'bg-line-strong',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform duration-180',
                      form.active ? 'translate-x-[22px]' : 'translate-x-0.5',
                    )}
                  />
                </button>
                <span className="text-[13px] font-medium text-ink">{copy.program.activeLabel}</span>
                <Badge size="sm" tone={form.active ? 'success' : 'neutral'} dot>
                  {form.active ? copy.qr.active : copy.qr.inactive}
                </Badge>
              </div>
              <p className="max-w-xs text-[11.5px] leading-snug text-ink-subtle">
                {copy.program.activeHint}
              </p>
            </div>
          </div>

          <div className="mt-5 space-y-4 border-t border-line pt-5">
            <h3 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
              {copy.program.identityTitle}
            </h3>
            <Field
              label={copy.program.nameLabel}
              htmlFor={`${baseId}-name`}
              error={errors.name}
              required
            >
              <Input
                id={`${baseId}-name`}
                value={form.name}
                onChange={(event) => setField('name', event.target.value)}
                placeholder={copy.program.namePlaceholder}
                maxLength={90}
                disabled={!canManage || saving}
                aria-invalid={Boolean(errors.name) || undefined}
              />
            </Field>
            <Field
              label={copy.program.descriptionLabel}
              htmlFor={`${baseId}-description`}
              error={errors.description}
            >
              <Textarea
                id={`${baseId}-description`}
                rows={2}
                value={form.description}
                onChange={(event) => setField('description', event.target.value)}
                placeholder={copy.program.descriptionPlaceholder}
                disabled={!canManage || saving}
                aria-invalid={Boolean(errors.description) || undefined}
              />
            </Field>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h3 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
            {copy.program.rulesTitle}
          </h3>

          <div className="mt-4 flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-start">
              <Field
                label={copy.program.targetLabel}
                htmlFor={`${baseId}-target`}
                hint={copy.program.targetHint}
                error={errors.targetStamps}
                required
              >
                <Input
                  id={`${baseId}-target`}
                  type="number"
                  inputMode="numeric"
                  min={2}
                  max={50}
                  step={1}
                  value={form.targetStamps}
                  onChange={(event) => setField('targetStamps', event.target.value)}
                  disabled={!canManage || saving}
                  aria-invalid={Boolean(errors.targetStamps) || undefined}
                />
              </Field>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface-2/40 px-3.5 py-3 sm:mt-[22px]">
                <input
                  type="checkbox"
                  checked={form.welcomeStamp}
                  onChange={(event) => setField('welcomeStamp', event.target.checked)}
                  disabled={!canManage || saving}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-line accent-brand-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-ink">
                    {copy.program.welcomeLabel}
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-ink-subtle">
                    {copy.program.welcomeHint}
                  </span>
                </span>
              </label>
            </div>

            <Field
              label={copy.program.creditTitle}
              htmlFor={`${baseId}-credit-limit`}
              hint={interpolate(copy.program.creditHint, { tz: business.timezone })}
              error={errors.creditLimit}
            >
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2/40 px-3.5 py-3 text-[13px] font-medium text-ink">
                <span>{copy.program.creditSentencePrefix}</span>
                <Input
                  id={`${baseId}-credit-limit`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10}
                  step={1}
                  value={form.creditLimit}
                  onChange={(event) => setField('creditLimit', event.target.value)}
                  disabled={!canManage || saving}
                  aria-label={copy.program.creditLimitAria}
                  aria-invalid={Boolean(errors.creditLimit) || undefined}
                  className="w-20 text-center"
                />
                <span>{copy.program.creditLimitSuffix}</span>
                <Select
                  value={form.creditPeriod}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === 'day' || value === 'week' || value === 'month') {
                      setField('creditPeriod', value);
                    }
                  }}
                  disabled={!canManage || saving}
                  aria-label={copy.program.creditPeriodAria}
                  className="w-36"
                >
                  <option value="day">{copy.program.creditPeriods.day}</option>
                  <option value="week">{copy.program.creditPeriods.week}</option>
                  <option value="month">{copy.program.creditPeriods.month}</option>
                </Select>
              </div>
            </Field>

            <Field
              label={copy.program.rewardTitleLabel}
              htmlFor={`${baseId}-reward-title`}
              error={errors.rewardTitle}
              required
            >
              <Input
                id={`${baseId}-reward-title`}
                value={form.rewardTitle}
                onChange={(event) => setField('rewardTitle', event.target.value)}
                placeholder={copy.program.rewardTitlePlaceholder}
                disabled={!canManage || saving}
                aria-invalid={Boolean(errors.rewardTitle) || undefined}
              />
            </Field>

            <Field
              label={copy.program.rewardDescriptionLabel}
              htmlFor={`${baseId}-reward-description`}
              error={errors.rewardDescription}
            >
              <Textarea
                id={`${baseId}-reward-description`}
                rows={2}
                value={form.rewardDescription}
                onChange={(event) => setField('rewardDescription', event.target.value)}
                placeholder={copy.program.rewardDescriptionPlaceholder}
                disabled={!canManage || saving}
                aria-invalid={Boolean(errors.rewardDescription) || undefined}
              />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label={copy.program.rewardExpiryLabel}
                htmlFor={`${baseId}-reward-expiry`}
                hint={copy.program.rewardExpiryHint}
                error={errors.rewardExpiryDays}
              >
                <Input
                  id={`${baseId}-reward-expiry`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={365}
                  step={1}
                  value={form.rewardExpiryDays}
                  onChange={(event) => setField('rewardExpiryDays', event.target.value)}
                  disabled={!canManage || saving}
                  aria-invalid={Boolean(errors.rewardExpiryDays) || undefined}
                />
              </Field>
              <Field
                label={copy.program.ttlLabel}
                htmlFor={`${baseId}-ttl`}
                hint={copy.program.ttlHint}
                error={errors.redemptionTtlMinutes}
              >
                <Input
                  id={`${baseId}-ttl`}
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={120}
                  step={1}
                  value={form.redemptionTtlMinutes}
                  onChange={(event) => setField('redemptionTtlMinutes', event.target.value)}
                  disabled={!canManage || saving}
                  aria-invalid={Boolean(errors.redemptionTtlMinutes) || undefined}
                />
              </Field>
            </div>

            <Field
              label={copy.program.serviceLabel}
              htmlFor={`${baseId}-service`}
              hint={copy.program.serviceHint}
            >
              <Select
                id={`${baseId}-service`}
                value={form.retentionServiceId}
                onChange={(event) => setField('retentionServiceId', event.target.value)}
                disabled={!canManage || saving}
              >
                <option value="">{copy.program.serviceNone}</option>
                {services.map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name}
                    {service.active ? '' : ` (${copy.qr.inactive})`}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h3 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
            {copy.program.designTitle}
          </h3>

          <div className="mt-4 flex flex-col gap-5">
            <div className="space-y-2">
              <p className="text-[13px] font-medium text-ink">{copy.program.themeLabel}</p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {design.themes.map((theme) => {
                  const selected = form.themeKey === theme.key;
                  return (
                    <button
                      key={theme.key}
                      type="button"
                      aria-pressed={selected}
                      disabled={!canManage || saving}
                      onClick={() => selectTheme(theme.key)}
                      className={cn(
                        'flex flex-col gap-2 rounded-lg border p-3 text-left transition-colors duration-180 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-60',
                        selected
                          ? 'border-accent bg-accent-soft/70 shadow-xs'
                          : 'border-line bg-surface-2/40 hover:border-line-strong',
                      )}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5">
                          <span
                            className="h-4 w-4 rounded-full border border-black/10"
                            style={{ backgroundColor: theme.primaryColor }}
                            aria-hidden
                          />
                          <span
                            className="h-4 w-4 rounded-full border border-black/10"
                            style={{ backgroundColor: theme.accentColor }}
                            aria-hidden
                          />
                        </span>
                        {selected ? (
                          <Check className="h-4 w-4 text-brand-700 dark:text-accent-bright" aria-hidden />
                        ) : null}
                      </span>
                      <span className="text-[13px] font-semibold text-ink">{theme.label}</span>
                      <span className="text-[11.5px] leading-snug text-ink-muted">
                        {theme.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[13px] font-medium text-ink">{copy.program.customColorsLabel}</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label={copy.program.primaryColorLabel}
                  htmlFor={`${baseId}-primary`}
                  error={errors.primaryColor}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={isHexColor(form.primaryColor) ? form.primaryColor : '#000000'}
                      onChange={(event) => setField('primaryColor', event.target.value.toUpperCase())}
                      aria-label={copy.program.colorPickerPrimary}
                      disabled={!canManage || saving}
                      className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-line bg-elevated p-1 disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    <Input
                      id={`${baseId}-primary`}
                      value={form.primaryColor}
                      onChange={(event) => setField('primaryColor', event.target.value.toUpperCase())}
                      maxLength={7}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="#0F766E"
                      disabled={!canManage || saving}
                      aria-invalid={Boolean(errors.primaryColor) || undefined}
                    />
                  </div>
                </Field>
                <Field
                  label={copy.program.accentColorLabel}
                  htmlFor={`${baseId}-accent`}
                  error={errors.accentColor}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={isHexColor(form.accentColor) ? form.accentColor : '#000000'}
                      onChange={(event) => setField('accentColor', event.target.value.toUpperCase())}
                      aria-label={copy.program.colorPickerAccent}
                      disabled={!canManage || saving}
                      className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-line bg-elevated p-1 disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    <Input
                      id={`${baseId}-accent`}
                      value={form.accentColor}
                      onChange={(event) => setField('accentColor', event.target.value.toUpperCase())}
                      maxLength={7}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="#F59E0B"
                      disabled={!canManage || saving}
                      aria-invalid={Boolean(errors.accentColor) || undefined}
                    />
                  </div>
                </Field>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-[13px] font-medium text-ink">{copy.program.stampIconLabel}</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label={copy.program.stampIconLabel}>
                {design.stampIcons.map((iconKey) => {
                  const Icon = STAMP_ICON_COMPONENTS[iconKey] ?? STAMP_ICON_COMPONENTS.star;
                  const selected = form.stampIcon === iconKey;
                  return (
                    <button
                      key={iconKey}
                      type="button"
                      aria-pressed={selected}
                      disabled={!canManage || saving}
                      onClick={() => setField('stampIcon', iconKey)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors duration-180 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-60',
                        selected
                          ? 'border-accent bg-accent-soft text-brand-800 dark:text-accent-bright'
                          : 'border-line bg-surface-2/40 text-ink-muted hover:border-line-strong hover:text-ink',
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden />
                      {copy.stampIcons[iconKey]}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>

        <div className="flex flex-col gap-3">
          {saveError ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-danger-600/30 bg-danger-50 px-3 py-2.5 text-[13px] leading-snug text-danger-800 dark:bg-danger-900/25 dark:text-danger-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{saveError}</span>
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleSave()}
              loading={saving}
              disabled={!canManage || !dirty || saving}
              title={!canManage ? copy.common.ownerOnly : undefined}
            >
              <Save className="h-4 w-4" aria-hidden />
              {saving ? copy.program.saving : copy.program.save}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReset}
              disabled={!dirty || saving}
              aria-label={copy.program.resetAria}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              {copy.program.reset}
            </Button>
            <Badge size="sm" tone={dirty ? 'warning' : 'neutral'} dot>
              {dirty ? copy.program.dirty : copy.program.clean}
            </Badge>
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3 xl:sticky xl:top-4 xl:self-start">
        <h3 className="text-[13px] font-semibold text-ink">{copy.program.previewTitle}</h3>
        <StampCardPreview
          businessName={business.name}
          logo={business.logo}
          programName={form.name.trim()}
          rewardTitle={form.rewardTitle.trim()}
          targetStamps={targetNumber}
          primaryColor={previewPrimary}
          accentColor={previewAccent}
          background={currentTheme.background}
          textColor={currentTheme.textColor}
          mutedColor={currentTheme.mutedColor}
          stampIcon={form.stampIcon}
          copy={copy}
        />
      </div>
    </div>
  );
}

export default ProgramTab;
