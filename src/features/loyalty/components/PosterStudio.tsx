import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Download, Image as ImageIcon, Printer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SegmentedControl } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import type { ToastItem } from '@/components/ui/toast';
import { FALLBACK_DESIGN } from '../constants';
import { interpolate, type LoyaltyCopy } from '../copy';
import { downloadPngBlob, downloadSvgFile, renderSvgToPngBlob } from '../download';
import { errorText, publicCardUrl } from '../format';
import { buildPosterSvg, escapeXml, posterDimensions } from '../poster';
import type {
  ContentLocale,
  DesignData,
  LoyaltyBusiness,
  LoyaltyProgram,
  PosterTemplateInfo,
  QrCodeItem,
  ThemePreset,
} from '../types';

export interface PosterStudioProps {
  program: LoyaltyProgram;
  business: LoyaltyBusiness;
  qr: QrCodeItem | null;
  templates: PosterTemplateInfo[];
  themes: ThemePreset[];
  copy: LoyaltyCopy;
  toast: (item: Omit<ToastItem, 'id'>) => void;
}

interface QrRenderState {
  url: string;
  svg: string;
  error: string | null;
}

function basePixelWidth(templateKey: string): number {
  const dims = posterDimensions(templateKey);
  if (dims.unit === 'px') return dims.width;
  return Math.round(dims.width * 8);
}

function templateName(template: PosterTemplateInfo, copy: LoyaltyCopy): string {
  const names: Record<string, string> = copy.poster.templateNames;
  return names[template.key] ?? template.label;
}

function posterTheme(themes: ThemePreset[], program: LoyaltyProgram): ThemePreset {
  return (
    themes.find((theme) => theme.key === program.themeKey) ??
    themes[0] ??
    FALLBACK_DESIGN.themes[0]!
  );
}

export function PosterStudio({
  program,
  business,
  qr,
  templates,
  themes,
  copy,
  toast,
}: PosterStudioProps) {
  const [templateKey, setTemplateKey] = useState<string>(
    () => templates[0]?.key ?? 'counter_standee_a5',
  );
  const [locale, setLocale] = useState<ContentLocale>('fr');
  const [pngScale, setPngScale] = useState<'2' | '3'>('2');
  const [pngBusy, setPngBusy] = useState(false);
  const [qrState, setQrState] = useState<QrRenderState | null>(null);

  const cardUrl = qr ? publicCardUrl(qr.publicCode) : '';

  useEffect(() => {
    if (!cardUrl) return undefined;
    let cancelled = false;
    QRCode.toString(cardUrl, { type: 'svg', margin: 1, width: 512 })
      .then((svg) => {
        if (!cancelled) setQrState({ url: cardUrl, svg, error: null });
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setQrState({
            url: cardUrl,
            svg: '',
            error: errorText(cause, copy.poster.qrError),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cardUrl, copy.poster.qrError]);

  const currentQr = qrState && qrState.url === cardUrl ? qrState : null;
  const qrSvg = currentQr?.svg ?? '';
  const qrLoading = Boolean(cardUrl) && !currentQr;
  const qrError = currentQr?.error ?? null;

  const theme = useMemo(() => posterTheme(themes, program), [themes, program]);

  const posterSvg = useMemo(() => {
    if (!qrSvg) return '';
    return buildPosterSvg({
      templateKey,
      locale,
      businessName: business.name,
      businessLogo: business.logo,
      programName: program.name,
      rewardTitle: program.rewardTitle,
      targetStamps: program.targetStamps,
      primaryColor: program.primaryColor || theme.primaryColor,
      accentColor: program.accentColor || theme.accentColor,
      background: theme.background,
      textColor: theme.textColor,
      mutedColor: theme.mutedColor,
      qrSvg,
    });
  }, [qrSvg, templateKey, locale, business.name, business.logo, program, theme]);

  const posterDataUri = useMemo(
    () => (posterSvg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(posterSvg)}` : ''),
    [posterSvg],
  );

  const dims = posterDimensions(templateKey);
  const activeTemplate =
    templates.find((item) => item.key === templateKey) ?? templates[0] ?? null;
  const previewLabel = activeTemplate
    ? interpolate(copy.poster.previewAria, { template: templateName(activeTemplate, copy) })
    : copy.poster.previewTitle;

  const svgFilename = `loyalty-poster-${templateKey}-${locale}.svg`;

  const handleDownloadSvg = () => {
    if (!posterSvg) return;
    try {
      downloadSvgFile(posterSvg, svgFilename);
    } catch (cause) {
      toast({
        title: copy.poster.pngError,
        description: errorText(cause, copy.poster.pngErrorDescription),
        tone: 'danger',
      });
    }
  };

  const handleDownloadPng = async () => {
    if (!posterSvg || pngBusy) return;
    setPngBusy(true);
    try {
      const scale = Number(pngScale);
      const width = basePixelWidth(templateKey);
      const height = Math.round((width * dims.viewH) / dims.viewW);
      const blob = await renderSvgToPngBlob(posterSvg, width, height, scale);
      downloadPngBlob(blob, `loyalty-poster-${templateKey}-${locale}@${pngScale}x.png`);
    } catch (cause) {
      toast({
        title: copy.poster.pngError,
        description: errorText(cause, copy.poster.pngErrorDescription),
        tone: 'danger',
      });
    } finally {
      setPngBusy(false);
    }
  };

  const handlePrint = () => {
    if (!posterSvg) return;
    const printWindow = window.open('', '_blank', 'width=900,height=1200');
    if (!printWindow) {
      toast({
        title: copy.poster.popupBlockedTitle,
        description: copy.poster.popupBlockedDescription,
        tone: 'warning',
      });
      return;
    }
    const pageSize = dims.unit === 'mm' ? `${dims.width}mm ${dims.height}mm` : 'auto';
    const html = `<!doctype html>
<html lang="${locale === 'ar-TN' ? 'ar' : locale}" dir="${locale === 'ar-TN' ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${escapeXml(business.name || copy.page.title)}</title>
<style>
@page { size: ${pageSize}; margin: 0; }
html, body { margin: 0; padding: 0; background: #ffffff; }
body { display: flex; align-items: center; justify-content: center; }
svg { display: block; width: 100%; height: auto; max-height: 100vh; }
</style>
</head>
<body>
${posterSvg}
<script>
window.addEventListener('load', function () {
  window.setTimeout(function () { window.focus(); window.print(); }, 180);
});
</script>
</body>
</html>`;
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    try {
      printWindow.focus();
    } catch {
      // Focus can be denied by the browser; printing still proceeds from onload.
    }
  };

  const templateOptions = templates.length > 0 ? templates : FALLBACK_DESIGN.posterTemplates;
  const localeOptions = (['fr', 'ar-TN', 'en'] as const).map((value) => ({
    value,
    label: copy.locales[value],
  }));

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,440px)]">
      <Card className="flex min-w-0 flex-col gap-5 p-5 sm:p-6">
        <div>
          <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
            {copy.poster.title}
          </h3>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
            {copy.poster.description}
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-[13px] font-medium text-ink">{copy.poster.templateLabel}</p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="group" aria-label={copy.poster.templateLabel}>
            {templateOptions.map((template) => {
              const selected = template.key === templateKey;
              return (
                <button
                  key={template.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setTemplateKey(template.key)}
                  className={
                    selected
                      ? 'flex flex-col gap-1 rounded-lg border border-accent bg-accent-soft/70 p-3 text-left shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50'
                      : 'flex flex-col gap-1 rounded-lg border border-line bg-surface-2/40 p-3 text-left transition-colors duration-180 hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50'
                  }
                >
                  <span className="text-[13px] font-semibold text-ink">
                    {templateName(template, copy)}
                  </span>
                  <span className="text-[12px] text-ink-subtle">
                    {interpolate(copy.poster.dimensions, {
                      width: template.width,
                      height: template.height,
                      unit: template.unit,
                    })}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-[13px] font-medium text-ink">{copy.poster.localeLabel}</p>
          <div className="dw-scroll max-w-full overflow-x-auto pb-0.5">
            <SegmentedControl<ContentLocale>
              value={locale}
              onChange={setLocale}
              options={localeOptions}
              size="sm"
              aria-label={copy.poster.localeLabel}
            />
          </div>
        </div>

        {!qr ? (
          <p className="rounded-lg border border-line bg-surface-2/60 px-3.5 py-3 text-[13px] text-ink-muted">
            {copy.poster.noQr}
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-muted">
            <Badge size="sm" tone="brand">
              {qr.label || interpolate(copy.qr.defaultQrName, { code: qr.publicCode })}
            </Badge>
            <span className="min-w-0 break-all font-mono text-[11.5px] text-ink-subtle">{cardUrl}</span>
          </div>
        )}

        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleDownloadSvg}
              disabled={!posterSvg}
            >
              <Download className="h-4 w-4" aria-hidden />
              {copy.poster.downloadSvg}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleDownloadPng()}
              loading={pngBusy}
              disabled={!posterSvg || pngBusy}
            >
              <ImageIcon className="h-4 w-4" aria-hidden />
              {copy.poster.downloadPng}
            </Button>
            <div className="flex items-center gap-1.5">
              <span className="text-[11.5px] font-medium text-ink-subtle">
                {copy.poster.pngScaleLabel}
              </span>
              <SegmentedControl<'2' | '3'>
                value={pngScale}
                onChange={setPngScale}
                options={[
                  { value: '2', label: '2×' },
                  { value: '3', label: '3×' },
                ]}
                size="sm"
                aria-label={copy.poster.pngScaleLabel}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePrint}
              disabled={!posterSvg}
            >
              <Printer className="h-4 w-4" aria-hidden />
              {copy.poster.print}
            </Button>
            <p className="text-[12px] leading-snug text-ink-subtle">{copy.poster.printHint}</p>
          </div>
        </div>
      </Card>

      <Card className="flex min-w-0 flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-ink">{copy.poster.previewTitle}</h3>
          {activeTemplate ? (
            <Badge size="sm" tone="neutral">
              {interpolate(copy.poster.dimensions, {
                width: activeTemplate.width,
                height: activeTemplate.height,
                unit: activeTemplate.unit,
              })}
            </Badge>
          ) : null}
        </div>

        <div
          className="flex min-h-[320px] items-center justify-center rounded-xl border border-line bg-surface-2/50 p-3 sm:p-4"
          dir={locale === 'ar-TN' ? 'rtl' : 'ltr'}
        >
          {!qr ? (
            <p className="max-w-xs text-center text-[13px] text-ink-muted">{copy.poster.noQr}</p>
          ) : qrLoading ? (
            <div className="flex w-full flex-col items-center gap-3 py-10" role="status">
              <Skeleton className="aspect-[3/4] w-full max-w-[240px] rounded-lg" />
              <span className="text-[12.5px] text-ink-subtle">{copy.poster.qrLoading}</span>
            </div>
          ) : qrError ? (
            <p role="alert" className="max-w-xs text-center text-[13px] font-medium text-danger-700 dark:text-danger-300">
              {qrError}
            </p>
          ) : posterDataUri ? (
            <img
              src={posterDataUri}
              alt={previewLabel}
              className="max-h-[68vh] w-auto max-w-full rounded-md shadow-soft"
            />
          ) : null}
        </div>
      </Card>
    </div>
  );
}

export default PosterStudio;
