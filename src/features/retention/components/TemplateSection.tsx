import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCheck, Plus, RotateCcw, Save } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import type { ToastItem } from '@/components/ui/toast';
import { retentionApi } from '../api';
import {
  TEMPLATE_LOCALES,
  interpolate,
  templateLocaleLabel,
  type RetentionCopy,
} from '../copy';
import { addDays, todayLocalDate } from '../format';
import type { RetentionTemplate, TemplateLocale, TemplatePreview } from '../types';

export interface TemplateSectionProps {
  templates: RetentionTemplate[];
  businessName: string;
  today: string;
  canManage: boolean;
  drafts: Partial<Record<TemplateLocale, string>>;
  onDraftChange: (locale: TemplateLocale, value: string) => void;
  onDraftReset: (locale: TemplateLocale) => void;
  onSaved: () => void | Promise<void>;
  copy: RetentionCopy;
  toast: (item: Omit<ToastItem, 'id'>) => void;
}

function findTemplate(
  templates: RetentionTemplate[],
  locale: TemplateLocale,
): RetentionTemplate | null {
  const exact = templates.filter(
    (template) =>
      template.locale === locale && template.key === 'winback' && template.channel === 'manual_whatsapp',
  );
  return (
    exact.find((template) => template.variantKey === 'A') ??
    exact[0] ??
    templates.find((template) => template.locale === locale && template.channel === 'manual_whatsapp') ??
    null
  );
}

const VARIABLE_TOKENS = ['{{client_name}}', '{{service_name}}', '{{business_name}}', '{{due_date}}'] as const;

export function TemplateSection({
  templates,
  businessName,
  today,
  canManage,
  drafts,
  onDraftChange,
  onDraftReset,
  onSaved,
  copy,
  toast,
}: TemplateSectionProps) {
  const textareaId = useId();
  const [templateLocale, setTemplateLocale] = useState<TemplateLocale>('fr');
  const [preview, setPreview] = useState<{ locale: TemplateLocale; data: TemplatePreview } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const savedByLocale = useMemo(() => {
    const map: Partial<Record<TemplateLocale, RetentionTemplate>> = {};
    for (const locale of TEMPLATE_LOCALES) {
      const template = findTemplate(templates, locale);
      if (template) map[locale] = template;
    }
    return map;
  }, [templates]);

  const sample = useMemo(
    () => ({
      customerName: copy.settings.templates.sampleCustomer,
      serviceName: copy.settings.templates.sampleService,
      businessName: businessName || copy.settings.templates.sampleBusiness,
      dueDate: addDays(today || todayLocalDate(), 21),
    }),
    [businessName, today, copy],
  );

  const savedTemplate = savedByLocale[templateLocale] ?? null;
  const savedBody = savedTemplate?.body ?? '';
  const draft = drafts[templateLocale];
  const value = draft !== undefined ? draft : savedBody;
  const savedProviderName = savedTemplate?.providerTemplateName ?? '';
  const savedProviderLocale = savedTemplate?.providerTemplateLocale ?? '';
  const savedProviderVariables = savedTemplate?.providerVariables ?? [];
  const [providerName, setProviderName] = useState(savedProviderName);
  const [providerLocale, setProviderLocale] = useState(savedProviderLocale);
  const [providerVariables, setProviderVariables] = useState(savedProviderVariables.join(', '));

  useEffect(() => {
    setProviderName(savedTemplate?.providerTemplateName ?? '');
    setProviderLocale(savedTemplate?.providerTemplateLocale ?? '');
    setProviderVariables((savedTemplate?.providerVariables ?? []).join(', '));
  }, [
    templateLocale,
    savedTemplate?.id,
    savedTemplate?.updatedAt,
    savedTemplate?.providerTemplateName,
    savedTemplate?.providerTemplateLocale,
    savedTemplate?.providerVariables,
  ]);

  const parsedProviderVariables = providerVariables
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  const providerDirty =
    providerName.trim() !== savedProviderName ||
    providerLocale.trim() !== savedProviderLocale ||
    parsedProviderVariables.join(',') !== savedProviderVariables.join(',');
  const dirty = (draft !== undefined && draft !== savedBody) || providerDirty;
  const isRtl = templateLocale === 'ar-TN';
  const visiblePreview = preview && preview.locale === templateLocale ? preview.data : null;
  const warnings = visiblePreview && Array.isArray(visiblePreview.warnings) ? visiblePreview.warnings : [];

  useEffect(() => {
    if (!value.trim()) {
      setPreview(null);
      setPreviewError(null);
      return undefined;
    }
    let cancelled = false;
    setPreviewError(null);
    const timer = window.setTimeout(() => {
      retentionApi
        .previewTemplate(value, templateLocale, sample)
        .then((data) => {
          if (!cancelled) setPreview({ locale: templateLocale, data });
        })
        .catch((cause: unknown) => {
          if (cancelled) return;
          setPreview(null);
          setPreviewError(
            cause instanceof Error && cause.message
              ? cause.message
              : copy.settings.templates.previewError,
          );
        });
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, templateLocale, sample, copy]);

  const variableLabels: Record<(typeof VARIABLE_TOKENS)[number], string> = {
    '{{client_name}}': copy.settings.templates.varClient,
    '{{service_name}}': copy.settings.templates.varService,
    '{{business_name}}': copy.settings.templates.varBusiness,
    '{{due_date}}': copy.settings.templates.varDueDate,
  };

  const insertVariable = (token: string) => {
    if (!canManage || saving) return;
    const element = textareaRef.current;
    const current = value;
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    const next = current.slice(0, start) + token + current.slice(end);
    onDraftChange(templateLocale, next);
    const focusBack = () => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      const position = start + token.length;
      node.setSelectionRange(position, position);
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(focusBack);
    } else {
      window.setTimeout(focusBack, 0);
    }
  };

  const handleSave = async () => {
    if (!canManage || saving || !dirty) return;
    if (!value.trim()) {
      setSaveError(copy.settings.templates.emptyError);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await retentionApi.updateTemplate(templateLocale, value, {
        providerTemplateName: providerName.trim() || null,
        providerTemplateLocale: providerLocale.trim() || null,
        providerVariables: parsedProviderVariables.length > 0 ? parsedProviderVariables : null,
      });
      onDraftChange(templateLocale, saved?.body ?? value);
      toast({
        title: interpolate(copy.settings.templates.saveSuccess, {
          locale: templateLocaleLabel(copy, templateLocale),
        }),
        tone: 'success',
      });
      await onSaved();
    } catch (cause) {
      setSaveError(
        cause instanceof Error && cause.message ? cause.message : copy.settings.templates.saveError,
      );
    } finally {
      setSaving(false);
    }
  };

  const localeOptions = TEMPLATE_LOCALES.map((locale) => ({
    value: locale,
    label: copy.templateLocales[locale],
  }));

  const charCount =
    visiblePreview && typeof visiblePreview.characterCount === 'number'
      ? visiblePreview.characterCount
      : value.length;

  return (
    <Card>
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
              {copy.settings.templates.title}
            </h3>
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
              {copy.settings.templates.description}
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.07em] text-ink-subtle">
              {copy.settings.templates.localeLabel}
            </span>
            <div className="dw-scroll max-w-full overflow-x-auto">
              <SegmentedControl<TemplateLocale>
                value={templateLocale}
                onChange={(next) => {
                  setTemplateLocale(next);
                  setSaveError(null);
                }}
                options={localeOptions}
                size="sm"
                aria-label={copy.settings.templates.localeLabel}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor={textareaId}
                className="text-[13px] font-medium text-ink"
              >
                {interpolate(copy.settings.templates.editorLabel, {
                  locale: templateLocaleLabel(copy, templateLocale),
                })}
              </label>
              {savedTemplate ? (
                <Badge size="sm" tone="outline">
                  {interpolate(copy.settings.templates.version, {
                    version: savedTemplate.version,
                  })}
                </Badge>
              ) : null}
              {dirty ? (
                <Badge size="sm" tone="warning" dot>
                  {copy.settings.templates.unsaved}
                </Badge>
              ) : savedTemplate ? (
                <Badge size="sm" tone="neutral">
                  {copy.settings.templates.saved}
                </Badge>
              ) : null}
              {!canManage ? (
                <Badge size="sm" tone="neutral">
                  {copy.settings.templates.readOnly}
                </Badge>
              ) : null}
            </div>

            {!savedTemplate ? (
              <p className="rounded-lg border border-line bg-surface-2/70 px-3 py-2.5 text-[12.5px] leading-relaxed text-ink-muted">
                {copy.settings.templates.noTemplate}
              </p>
            ) : null}

            <Textarea
              ref={textareaRef}
              id={textareaId}
              rows={8}
              dir={isRtl ? 'rtl' : 'ltr'}
              className={isRtl ? 'text-right' : undefined}
              aria-label={copy.settings.templates.editorAria}
              placeholder={copy.settings.templates.placeholder}
              value={value}
              onChange={(event) => {
                onDraftChange(templateLocale, event.target.value);
                setSaveError(null);
              }}
              disabled={saving || !canManage}
            />

            <div className="space-y-1.5">
              <p className="text-[12px] font-medium text-ink-subtle">
                {copy.settings.templates.variablesLabel}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {VARIABLE_TOKENS.map((token) => (
                  <button
                    key={token}
                    type="button"
                    onClick={() => insertVariable(token)}
                    disabled={saving || !canManage}
                    aria-label={interpolate(copy.settings.templates.insertAria, { token })}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[12px] font-medium text-ink-muted transition-colors hover:border-accent hover:bg-accent-soft hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-55 dark:hover:text-accent-bright"
                  >
                    <Plus className="h-3 w-3" aria-hidden />
                    <span>{variableLabels[token]}</span>
                    <code className="font-mono text-[10.5px] text-ink-subtle">{token}</code>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 rounded-lg border border-line bg-surface-2/40 px-3.5 py-3">
              <div>
                <p className="text-[12.5px] font-medium text-ink">
                  {copy.settings.templates.providerTitle}
                </p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-subtle">
                  {copy.settings.templates.providerDescription}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor={`${textareaId}-provider-name`}
                    className="block text-[12px] text-ink-subtle"
                  >
                    {copy.settings.templates.providerNameLabel}
                  </label>
                  <Input
                    id={`${textareaId}-provider-name`}
                    type="text"
                    autoComplete="off"
                    placeholder={copy.settings.templates.providerNamePlaceholder}
                    value={providerName}
                    onChange={(event) => {
                      setProviderName(event.target.value);
                      setSaveError(null);
                    }}
                    disabled={saving || !canManage}
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`${textareaId}-provider-locale`}
                    className="block text-[12px] text-ink-subtle"
                  >
                    {copy.settings.templates.providerLocaleLabel}
                  </label>
                  <Input
                    id={`${textareaId}-provider-locale`}
                    type="text"
                    autoComplete="off"
                    placeholder={copy.settings.templates.providerLocalePlaceholder}
                    value={providerLocale}
                    onChange={(event) => {
                      setProviderLocale(event.target.value);
                      setSaveError(null);
                    }}
                    disabled={saving || !canManage}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor={`${textareaId}-provider-variables`}
                  className="block text-[12px] text-ink-subtle"
                >
                  {copy.settings.templates.providerVariablesLabel}
                </label>
                <Input
                  id={`${textareaId}-provider-variables`}
                  type="text"
                  autoComplete="off"
                  placeholder="client_name, service_name, business_name, due_date"
                  value={providerVariables}
                  onChange={(event) => {
                    setProviderVariables(event.target.value);
                    setSaveError(null);
                  }}
                  disabled={saving || !canManage}
                />
                <p className="text-[11.5px] leading-relaxed text-ink-subtle">
                  {copy.settings.templates.providerVariablesHint}
                </p>
              </div>
            </div>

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
                title={!canManage ? copy.settings.services.ownerOnly : undefined}
              >
                <Save className="h-4 w-4" aria-hidden />
                {saving ? copy.settings.templates.saving : copy.settings.templates.save}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onDraftReset(templateLocale);
                  setProviderName(savedProviderName);
                  setProviderLocale(savedProviderLocale);
                  setProviderVariables(savedProviderVariables.join(', '));
                  setSaveError(null);
                }}
                disabled={!dirty || saving}
                aria-label={copy.settings.templates.resetAria}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                {copy.settings.templates.reset}
              </Button>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-[13px] font-semibold text-ink">
                {copy.settings.templates.previewTitle}
              </h4>
              <span className="text-[12px] text-ink-subtle">
                {interpolate(copy.settings.templates.charCount, { count: charCount })}
              </span>
            </div>

            <div
              className="rounded-xl border border-line bg-[#EFEAE2] p-3 sm:p-4 dark:bg-[#0B141A]"
              aria-label={copy.settings.templates.previewLabel}
              aria-live="polite"
            >
              {!value.trim() ? (
                <p className="py-4 text-center text-[12.5px] text-ink-subtle dark:text-white/60">
                  {copy.settings.templates.previewEmpty}
                </p>
              ) : visiblePreview ? (
                <div className="flex justify-end">
                  <div
                    dir={isRtl ? 'rtl' : 'ltr'}
                    className={`max-w-[92%] rounded-xl rounded-tr-sm bg-[#D9FDD3] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#111B21] shadow-xs ${
                      isRtl ? 'text-right' : 'text-left'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{visiblePreview.body || value}</p>
                    <div className="mt-1 flex items-center justify-end gap-1 text-[10.5px] text-[#667781]">
                      <span className="numeric">10:00</span>
                      <CheckCheck className="h-3.5 w-3.5" aria-hidden />
                    </div>
                  </div>
                </div>
              ) : previewError ? (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-lg bg-danger-50 px-3 py-2.5 text-[12.5px] leading-snug text-danger-800 dark:bg-danger-900/40 dark:text-danger-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{previewError}</span>
                </p>
              ) : (
                <div className="flex justify-end" aria-label={copy.settings.templates.previewLabel}>
                  <Skeleton className="h-20 w-3/4 rounded-xl" />
                </div>
              )}
            </div>

            {warnings.length > 0 ? (
              <div className="rounded-lg border border-warning-600/30 bg-warning-50 px-3 py-2.5 text-[12.5px] leading-relaxed text-warning-800 dark:bg-warning-900/25 dark:text-warning-200">
                <p className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                  {copy.settings.templates.warningsLabel}
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <p className="text-[11.5px] leading-relaxed text-ink-subtle">
              {copy.settings.templates.sampleNote}
            </p>
          </div>
        </div>
      </div>
    </Card>
  );
}

export default TemplateSection;
