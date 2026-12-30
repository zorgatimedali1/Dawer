import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Info,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import type { ToastItem } from '@/components/ui/toast';
import { loyaltyApi } from '../api';
import {
  CONTENT_LOCALES,
  TEMPLATE_KEYS,
  TEMPLATE_VARIABLES,
  isContentLocale,
  isTemplateKey,
  type TemplateVariable,
} from '../constants';
import { interpolate, type LoyaltyCopy } from '../copy';
import { errorText } from '../format';
import type {
  ContentLocale,
  LoyaltyTemplate,
  TemplateKey,
  TemplatePreview,
  UiLocale,
} from '../types';

export interface TemplatesTabProps {
  canManage: boolean;
  copy: LoyaltyCopy;
  locale: UiLocale;
  toast: (item: Omit<ToastItem, 'id'>) => void;
  refreshToken: number;
}

function isTemplateVariable(value: string): value is TemplateVariable {
  return (TEMPLATE_VARIABLES as readonly string[]).includes(value);
}

export function TemplatesTab({
  canManage,
  copy,
  locale,
  toast,
  refreshToken,
}: TemplatesTabProps) {
  const baseId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const seq = useRef(0);

  const [templates, setTemplates] = useState<LoyaltyTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<TemplateKey>('loyalty_welcome');
  const [selectedLocale, setSelectedLocale] = useState<ContentLocale>('fr');

  const [draftBody, setDraftBody] = useState('');
  const [draftProviderName, setDraftProviderName] = useState('');
  const [draftProviderLocale, setDraftProviderLocale] = useState('');
  const [draftProviderVars, setDraftProviderVars] = useState<TemplateVariable[]>([]);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const loadTemplates = useCallback(async () => {
    const current = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const items = await loyaltyApi.listTemplates();
      if (current !== seq.current) return;
      setTemplates(items);
    } catch (cause) {
      if (current !== seq.current) return;
      setError(errorText(cause, copy.templates.errorTitle));
    } finally {
      if (current === seq.current) setLoading(false);
    }
  }, [copy.templates.errorTitle]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates, refreshToken]);

  const savedTemplate = useMemo(
    () => templates.find((item) => item.key === selectedKey && item.locale === selectedLocale) ?? null,
    [templates, selectedKey, selectedLocale],
  );

  useEffect(() => {
    setDraftBody(savedTemplate?.body ?? '');
    setDraftProviderName(savedTemplate?.providerTemplateName ?? '');
    setDraftProviderLocale(savedTemplate?.providerTemplateLocale ?? '');
    setDraftProviderVars(
      (savedTemplate?.providerVariables ?? []).filter(isTemplateVariable),
    );
    setFormError(null);
    setPreview(null);
    setPreviewError(null);
  }, [savedTemplate, selectedKey, selectedLocale]);

  const savedProviderName = savedTemplate?.providerTemplateName ?? '';
  const savedProviderLocale = savedTemplate?.providerTemplateLocale ?? '';
  const savedProviderVars = useMemo(
    () => (savedTemplate?.providerVariables ?? []).filter(isTemplateVariable),
    [savedTemplate],
  );

  const dirty =
    draftBody !== (savedTemplate?.body ?? '') ||
    draftProviderName.trim() !== savedProviderName.trim() ||
    draftProviderLocale.trim() !== savedProviderLocale.trim() ||
    draftProviderVars.join('|') !== savedProviderVars.join('|');

  const writable = canManage && !saving;

  const handleReset = () => {
    if (saving) return;
    setDraftBody(savedTemplate?.body ?? '');
    setDraftProviderName(savedTemplate?.providerTemplateName ?? '');
    setDraftProviderLocale(savedTemplate?.providerTemplateLocale ?? '');
    setDraftProviderVars(savedProviderVars);
    setFormError(null);
    setPreview(null);
    setPreviewError(null);
  };

  const insertVariable = (variable: TemplateVariable) => {
    if (!writable) return;
    const token = `{{${variable}}}`;
    const textarea = textareaRef.current;
    if (!textarea) {
      setDraftBody((previous) => `${previous}${token}`);
      setPreview(null);
      return;
    }
    const start = textarea.selectionStart ?? draftBody.length;
    const end = textarea.selectionEnd ?? start;
    const next = `${draftBody.slice(0, start)}${token}${draftBody.slice(end)}`;
    setDraftBody(next);
    setFormError(null);
    setPreview(null);
    window.setTimeout(() => {
      const cursor = start + token.length;
      textarea.focus();
      textarea.setSelectionRange(cursor, cursor);
    }, 0);
  };

  const toggleProviderVariable = (variable: TemplateVariable) => {
    if (!writable) return;
    setDraftProviderVars((previous) =>
      previous.includes(variable)
        ? previous.filter((item) => item !== variable)
        : [...previous, variable],
    );
    setFormError(null);
  };

  const handlePreview = async () => {
    if (previewLoading) return;
    if (!draftBody.trim()) {
      setPreview(null);
      setPreviewError(copy.templates.previewEmpty);
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const result = await loyaltyApi.previewTemplate(draftBody, selectedLocale, {
        clientName: copy.templates.sampleClient,
        unit: copy.templates.sampleUnit,
      });
      setPreview(result);
    } catch (cause) {
      setPreview(null);
      setPreviewError(errorText(cause, copy.templates.previewError));
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSave = async () => {
    if (!canManage || saving) return;
    const trimmed = draftBody.trim();
    if (!trimmed) {
      setFormError(copy.templates.emptyError);
      return;
    }
    if (draftBody.length > 1000) {
      setFormError(copy.templates.tooLongError);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const updated = await loyaltyApi.updateTemplate(selectedKey, selectedLocale, {
        body: draftBody,
        providerTemplateName: draftProviderName.trim() || null,
        providerTemplateLocale: draftProviderLocale.trim() || null,
        providerVariables: draftProviderVars.length > 0 ? draftProviderVars : null,
      });
      setTemplates((previous) => {
        const exists = previous.some((item) => item.id === updated.id);
        return exists
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : [...previous, updated];
      });
      toast({
        title: interpolate(copy.templates.saveSuccess, {
          locale: copy.locales[selectedLocale],
        }),
        tone: 'success',
      });
    } catch (cause) {
      const message = errorText(cause, copy.templates.saveError);
      setFormError(message);
      toast({
        title: copy.templates.saveError,
        description: message,
        tone: 'danger',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
          {copy.templates.title}
        </h2>
        <p className="max-w-3xl text-[13px] leading-relaxed text-ink-muted">
          {copy.templates.description}
        </p>
      </div>

      {!canManage ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-info-600/25 bg-info-50 px-4 py-3.5 text-info-900 dark:bg-info-900/25 dark:text-info-100"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-info-600 dark:text-info-300" aria-hidden />
          <p className="min-w-0 text-[13px] leading-relaxed">{copy.templates.readOnlyNotice}</p>
        </div>
      ) : null}

      <Card className="p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={copy.templates.keyLabel} htmlFor={`${baseId}-key`}>
            <Select
              id={`${baseId}-key`}
              value={selectedKey}
              onChange={(event) => {
                if (isTemplateKey(event.target.value)) setSelectedKey(event.target.value);
              }}
              disabled={saving}
            >
              {TEMPLATE_KEYS.map((key) => (
                <option key={key} value={key}>
                  {copy.templates.keys[key]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={copy.templates.localeLabel} htmlFor={`${baseId}-locale`}>
            <Select
              id={`${baseId}-locale`}
              value={selectedLocale}
              onChange={(event) => {
                if (isContentLocale(event.target.value)) setSelectedLocale(event.target.value);
              }}
              disabled={saving}
            >
              {CONTENT_LOCALES.map((contentLocale) => (
                <option key={contentLocale} value={contentLocale}>
                  {copy.locales[contentLocale]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {savedTemplate ? (
            <Badge size="sm" tone={dirty ? 'warning' : 'neutral'} dot>
              {dirty ? copy.templates.dirty : copy.templates.saved}
            </Badge>
          ) : (
            <Badge size="sm" tone="warning" dot>
              {copy.templates.noTemplate}
            </Badge>
          )}
          {savedTemplate ? (
            <Badge size="sm" tone="outline">
              {interpolate(copy.templates.version, { version: savedTemplate.version })}
            </Badge>
          ) : null}
        </div>
      </Card>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-3 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{error}</span>
          </span>
          <Button type="button" variant="outline" size="xs" onClick={() => void loadTemplates()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </div>
      ) : null}

      {loading && templates.length === 0 && !error ? (
        <Card className="p-5" aria-busy="true">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-3 h-28 w-full rounded-lg" />
          <Skeleton className="mt-3 h-9 w-32 rounded-md" />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card className="flex min-w-0 flex-col gap-4 p-5 sm:p-6">
            <Field
              label={interpolate(copy.templates.editorLabel, {
                locale: copy.locales[selectedLocale],
              })}
              htmlFor={`${baseId}-body`}
              error={formError}
            >
              <Textarea
                ref={textareaRef}
                id={`${baseId}-body`}
                rows={7}
                value={draftBody}
                onChange={(event) => {
                  setDraftBody(event.target.value);
                  setFormError(null);
                  setPreview(null);
                }}
                placeholder={copy.templates.placeholder}
                aria-label={copy.templates.editorAria}
                maxLength={1200}
                disabled={!writable}
                dir={selectedLocale === 'ar-TN' ? 'rtl' : 'ltr'}
                lang={selectedLocale}
              />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-ink-subtle">
              <span>{interpolate(copy.templates.charCount, { count: draftBody.length })}</span>
              {!savedTemplate ? (
                <span className="text-warning-700 dark:text-warning-300">
                  {copy.templates.noTemplate}
                </span>
              ) : null}
            </div>

            <div className="space-y-2">
              <p className="text-[13px] font-medium text-ink">{copy.templates.variablesLabel}</p>
              <div className="flex flex-wrap gap-1.5">
                {TEMPLATE_VARIABLES.map((variable) => (
                  <button
                    key={variable}
                    type="button"
                    onClick={() => insertVariable(variable)}
                    disabled={!writable}
                    aria-label={interpolate(copy.templates.insertAria, {
                      token: `{{${variable}}}`,
                    })}
                    className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2/50 px-2.5 py-1 text-[11.5px] font-medium text-ink-muted transition-colors duration-150 hover:border-line-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <span>{copy.templates.variableLabels[variable]}</span>
                    <code className="font-mono text-[10.5px] text-ink-subtle">{`{{${variable}}}`}</code>
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-line bg-surface-2/40 p-4">
              <h3 className="text-[13.5px] font-semibold text-ink">{copy.templates.providerTitle}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-muted">
                {copy.templates.providerDescription}
              </p>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label={copy.templates.providerNameLabel}
                  htmlFor={`${baseId}-provider-name`}
                >
                  <Input
                    id={`${baseId}-provider-name`}
                    value={draftProviderName}
                    onChange={(event) => {
                      setDraftProviderName(event.target.value);
                      setFormError(null);
                    }}
                    placeholder={copy.templates.providerNamePlaceholder}
                    maxLength={256}
                    disabled={!writable}
                  />
                </Field>
                <Field
                  label={copy.templates.providerLocaleLabel}
                  htmlFor={`${baseId}-provider-locale`}
                >
                  <Input
                    id={`${baseId}-provider-locale`}
                    value={draftProviderLocale}
                    onChange={(event) => {
                      setDraftProviderLocale(event.target.value);
                      setFormError(null);
                    }}
                    placeholder={copy.templates.providerLocalePlaceholder}
                    maxLength={32}
                    disabled={!writable}
                  />
                </Field>
              </div>
              <fieldset className="mt-3 min-w-0">
                <legend className="text-[13px] font-medium text-ink">
                  {copy.templates.providerVariablesLabel}
                </legend>
                <p className="mt-0.5 text-[12px] text-ink-subtle">
                  {copy.templates.providerVariablesHint}
                </p>
                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {TEMPLATE_VARIABLES.map((variable) => {
                    const checked = draftProviderVars.includes(variable);
                    return (
                      <label
                        key={variable}
                        className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[12.5px] text-ink-muted hover:bg-ink/[0.03]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleProviderVariable(variable)}
                          disabled={!writable}
                          className="h-3.5 w-3.5 shrink-0 accent-brand-500 disabled:cursor-not-allowed disabled:opacity-55"
                        />
                        <span className="min-w-0 truncate">
                          {copy.templates.variableLabels[variable]}
                        </span>
                        <code className="ms-auto shrink-0 font-mono text-[10.5px] text-ink-subtle">
                          {`{{${variable}}}`}
                        </code>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => void handleSave()}
                loading={saving}
                disabled={!canManage || saving || !dirty}
                title={!canManage ? copy.common.ownerOnly : undefined}
              >
                <Save className="h-4 w-4" aria-hidden />
                {saving ? copy.templates.saving : copy.templates.save}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleReset}
                disabled={!dirty || saving}
                aria-label={copy.templates.resetAria}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                {copy.templates.reset}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handlePreview()}
                loading={previewLoading}
                disabled={previewLoading || !draftBody.trim()}
              >
                <Eye className="h-4 w-4" aria-hidden />
                {previewLoading ? copy.templates.previewing : copy.templates.preview}
              </Button>
            </div>
          </Card>

          <Card className="flex min-w-0 flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-brand-700 dark:text-accent-bright">
                  <MessageSquare className="h-4 w-4" aria-hidden />
                </span>
                <h3 className="text-[14px] font-semibold text-ink">
                  {copy.templates.previewTitle}
                </h3>
              </div>
              {preview ? (
                <Badge size="sm" tone="neutral">
                  {interpolate(copy.templates.charCount, { count: preview.characterCount })}
                </Badge>
              ) : null}
            </div>

            {previewError ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3 py-2.5 text-[13px] leading-snug text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{previewError}</span>
              </p>
            ) : null}

            {preview ? (
              <>
                <div
                  className="whitespace-pre-wrap break-words rounded-xl border border-line bg-surface-2/50 p-4 text-[13px] leading-relaxed text-ink"
                  dir={selectedLocale === 'ar-TN' ? 'rtl' : 'ltr'}
                  lang={selectedLocale}
                >
                  {preview.body}
                </div>
                {preview.warnings.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-[12.5px] font-medium text-warning-800 dark:text-warning-200">
                      {copy.templates.warningsLabel}
                    </p>
                    <ul className="list-inside list-disc space-y-1 text-[12.5px] text-warning-800 dark:text-warning-200">
                      {preview.warnings.map((warning, index) => (
                        <li key={`${warning}-${index}`}>{warning}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <p className="text-[12px] text-ink-subtle">{copy.templates.previewNote}</p>
                <div>
                  <a
                    href={preview.waUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex h-[34px] items-center justify-center gap-1.5 rounded-md border border-line-strong px-3 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-accent hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden />
                    {copy.templates.openWhatsApp}
                  </a>
                </div>
              </>
            ) : !previewError ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-4 py-10 text-center">
                <Eye className="h-5 w-5 text-ink-subtle" aria-hidden />
                <p className="max-w-xs text-[12.5px] leading-relaxed text-ink-muted">
                  {draftBody.trim() ? copy.templates.previewNote : copy.templates.previewEmpty}
                </p>
                {locale !== selectedLocale ? (
                  <span className="text-[11.5px] text-ink-subtle">{copy.locales[selectedLocale]}</span>
                ) : null}
              </div>
            ) : null}
          </Card>
        </div>
      )}
    </div>
  );
}

export default TemplatesTab;
