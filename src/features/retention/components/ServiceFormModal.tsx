import { useEffect, useId, useState, type FormEvent } from 'react';
import { AlertTriangle, CalendarClock, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import type { ToastItem } from '@/components/ui/toast';
import { retentionApi } from '../api';
import { interpolate, type RetentionCopy } from '../copy';
import { clearFieldErrors } from '../form';
import { formatTnd, parseTndToMillimes } from '../format';
import type { RetentionService, UiLocale } from '../types';

type FormErrors = Partial<Record<'name' | 'cycle' | 'lead' | 'price' | 'form', string>>;

export interface ServiceFormModalProps {
  open: boolean;
  /** null = create mode, otherwise the service being edited. */
  service: RetentionService | null;
  canManage: boolean;
  copy: RetentionCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  onClose: () => void;
  onSaved: (service: RetentionService, mode: 'add' | 'edit') => void | Promise<void>;
}

function parseWholeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

export function ServiceFormModal({
  open,
  service,
  canManage,
  copy,
  locale,
  toast,
  onClose,
  onSaved,
}: ServiceFormModalProps) {
  const baseId = useId();
  const formId = `${baseId}-form`;
  const [name, setName] = useState('');
  const [cycleDays, setCycleDays] = useState('');
  const [leadDays, setLeadDays] = useState('');
  const [price, setPrice] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(service?.name ?? '');
    setCycleDays(service ? String(service.cycleDays) : '');
    setLeadDays(service ? String(service.reminderLeadDays) : '');
    setPrice(service ? String(service.defaultPriceMillimes / 1000) : '');
    setErrors({});
    setSubmitting(false);
  }, [open, service]);

  const isEdit = service !== null;
  const cycleValue = parseWholeInt(cycleDays);
  const cycleValid = cycleValue !== null && cycleValue >= 1 && cycleValue <= 730;
  const leadValue = parseWholeInt(leadDays);
  const leadValid = cycleValid && leadValue !== null && leadValue >= 0 && leadValue <= (cycleValue ?? 0);
  const priceMillimes = price.trim() === '' ? 0 : parseTndToMillimes(price);
  const priceValid = priceMillimes !== null;

  const previewCycle = cycleValid
    ? interpolate(copy.settings.serviceForm.preview, { cycle: cycleValue })
    : null;
  const previewLead = leadValid
    ? leadValue === 0
      ? copy.settings.serviceForm.previewReminderSameDay
      : interpolate(copy.settings.serviceForm.previewReminder, { lead: leadValue })
    : null;

  const presets = [
    copy.settings.serviceForm.presetGel,
    copy.settings.serviceForm.presetHaircut,
    copy.settings.serviceForm.presetColoration,
  ].map((label) => {
    const [presetName = '', rest = ''] = label.split(' · ');
    const [cyclePart = '', leadPart = ''] = rest.split(' / ');
    return { label, name: presetName, cycle: cyclePart, lead: leadPart };
  });

  const handleClose = () => {
    if (!submitting) onClose();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const next: FormErrors = {};
    const trimmedName = name.trim();
    if (!trimmedName) next.name = copy.settings.serviceForm.errorName;
    if (!cycleValid) next.cycle = copy.settings.serviceForm.errorCycle;
    if (!leadValid) {
      next.lead = interpolate(copy.settings.serviceForm.errorLead, {
        cycle: cycleValid ? cycleValue : 730,
      });
    }
    if (!priceValid) next.price = copy.settings.serviceForm.errorPrice;
    if (
      Object.keys(next).length > 0 ||
      !cycleValid ||
      cycleValue === null ||
      leadValue === null ||
      priceMillimes === null
    ) {
      setErrors(next);
      return;
    }

    const input = {
      name: trimmedName,
      cycleDays: cycleValue,
      reminderLeadDays: leadValue,
      defaultPriceMillimes: priceMillimes,
    };

    setSubmitting(true);
    setErrors({});
    try {
      const saved = service
        ? await retentionApi.updateService(service.id, input)
        : await retentionApi.createService(input);
      toast({
        title: isEdit
          ? interpolate(copy.settings.serviceForm.editSuccess, { name: saved?.name ?? trimmedName })
          : interpolate(copy.settings.serviceForm.addSuccess, { name: saved?.name ?? trimmedName }),
        description: `${interpolate(copy.settings.services.cycle, { days: input.cycleDays })} · ${
          input.reminderLeadDays === 0
            ? copy.settings.services.leadSameDay
            : interpolate(copy.settings.services.lead, { days: input.reminderLeadDays })
        } · ${formatTnd(input.defaultPriceMillimes, locale)}`,
        tone: 'success',
      });
      await onSaved(saved, isEdit ? 'edit' : 'add');
    } catch (cause) {
      setErrors({
        form: cause instanceof Error && cause.message ? cause.message : copy.settings.serviceForm.errorTitle,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={isEdit ? copy.settings.serviceForm.editTitle : copy.settings.serviceForm.addTitle}
      description={copy.settings.serviceForm.description}
      size="md"
      closeOnBackdrop={!submitting}
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={handleClose} disabled={submitting}>
            {copy.settings.serviceForm.cancel}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            size="sm"
            loading={submitting}
            disabled={!canManage || submitting}
          >
            {submitting
              ? copy.settings.serviceForm.submitting
              : isEdit
                ? copy.settings.serviceForm.submitEdit
                : copy.settings.serviceForm.submitAdd}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {!isEdit ? (
          <div className="flex flex-col gap-1.5">
            <p className="text-[12px] font-medium text-ink-subtle">
              {copy.settings.serviceForm.presetsLabel}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setName(preset.name);
                    setCycleDays(preset.cycle);
                    setLeadDays(preset.lead);
                    setErrors({});
                  }}
                  className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[12px] font-medium text-ink-muted transition-colors hover:border-accent hover:bg-accent-soft hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 dark:hover:text-accent-bright"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <Field
          label={copy.settings.serviceForm.nameLabel}
          htmlFor={`${baseId}-name`}
          error={errors.name}
          required
        >
          <Input
            id={`${baseId}-name`}
            type="text"
            autoComplete="off"
            maxLength={80}
            placeholder={copy.settings.serviceForm.namePlaceholder}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((prev) => clearFieldErrors(prev, 'name', 'form'));
            }}
            aria-invalid={errors.name ? true : undefined}
            disabled={submitting}
          />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={copy.settings.serviceForm.cycleLabel}
            htmlFor={`${baseId}-cycle`}
            hint={copy.settings.serviceForm.cycleHint}
            error={errors.cycle}
            required
          >
            <Input
              id={`${baseId}-cycle`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="21"
              value={cycleDays}
              onChange={(event) => {
                setCycleDays(event.target.value);
                setErrors((prev) => clearFieldErrors(prev, 'cycle', 'lead', 'form'));
              }}
              aria-invalid={errors.cycle ? true : undefined}
              disabled={submitting}
            />
          </Field>

          <Field
            label={copy.settings.serviceForm.leadLabel}
            htmlFor={`${baseId}-lead`}
            hint={interpolate(copy.settings.serviceForm.leadHint, {
              cycle: cycleValid ? cycleValue : 730,
            })}
            error={errors.lead}
            required
          >
            <Input
              id={`${baseId}-lead`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="2"
              value={leadDays}
              onChange={(event) => {
                setLeadDays(event.target.value);
                setErrors((prev) => clearFieldErrors(prev, 'lead', 'form'));
              }}
              aria-invalid={errors.lead ? true : undefined}
              disabled={submitting}
            />
          </Field>
        </div>

        <Field
          label={copy.settings.serviceForm.priceLabel}
          htmlFor={`${baseId}-price`}
          hint={copy.settings.serviceForm.priceHint}
          error={errors.price}
        >
          <Input
            id={`${baseId}-price`}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder={copy.settings.serviceForm.pricePlaceholder}
            value={price}
            onChange={(event) => {
              setPrice(event.target.value);
              setErrors((prev) => clearFieldErrors(prev, 'price', 'form'));
            }}
            aria-invalid={errors.price ? true : undefined}
            disabled={submitting}
          />
        </Field>

        {previewCycle || previewLead ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-line bg-surface-2/70 px-3.5 py-3 text-[13px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-ink">
              <Sparkles className="h-4 w-4 text-brand-600 dark:text-accent-bright" aria-hidden />
              {previewCycle ?? copy.common.none}
            </span>
            {previewLead ? (
              <span className="inline-flex items-center gap-1.5 text-ink-muted">
                <CalendarClock className="h-4 w-4 text-ink-subtle" aria-hidden />
                {previewLead}
              </span>
            ) : null}
          </div>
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
      </form>
    </Modal>
  );
}

export default ServiceFormModal;
