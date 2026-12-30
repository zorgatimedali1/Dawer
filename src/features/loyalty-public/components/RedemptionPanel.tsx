import { useEffect, useState } from 'react';
import { AlertCircle, Check, Clock, Copy, Loader2, RefreshCw } from 'lucide-react';
import type { LoyaltyCopy } from '../copy';
import {
  formatCountdown,
  formatDateTime,
  formatRedemptionCode,
  readableInk,
  secondsUntil,
  withAlpha,
} from '../format';
import type { LoyaltyLocale, Palette, RedemptionState } from '../types';

type RedemptionPanelProps = {
  redemption: RedemptionState;
  generating: boolean;
  error: string | null;
  locale: LoyaltyLocale;
  t: LoyaltyCopy;
  palette: Palette;
  onRegenerate: () => void;
  onExpired: () => void;
};

function fallbackCopy(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok =
      typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function RedemptionPanel({
  redemption,
  generating,
  error,
  locale,
  t,
  palette,
  onRegenerate,
  onExpired,
}: RedemptionPanelProps) {
  const [now, setNow] = useState(() => Date.now());
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (redemption.expired || !redemption.code) return;
    const id = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      const target = Date.parse(redemption.codeExpiresAt);
      if (!Number.isNaN(target) && target <= current) onExpired();
    }, 1000);
    return () => window.clearInterval(id);
  }, [redemption.expired, redemption.code, redemption.codeExpiresAt, onExpired]);

  const remaining = secondsUntil(redemption.codeExpiresAt, now);
  const expired = redemption.expired || !redemption.code || remaining <= 0;

  const handleCopy = async () => {
    if (!redemption.code) return;
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(redemption.code);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) ok = fallbackCopy(redemption.code);
    setCopyState(ok ? 'copied' : 'failed');
  };

  return (
    <div
      className="animate-pop-in rounded-3xl border bg-white p-5 shadow-lg"
      style={{
        borderColor: withAlpha(palette.primary, 0.2),
        background: `linear-gradient(180deg, ${withAlpha(palette.accent, 0.1)} 0%, #FFFFFF 42%)`,
        color: palette.textColor,
      }}
    >
      <h2 className="text-base font-semibold">{t.redemptionTitle}</h2>

      {expired ? (
        <div role="status" className="mt-4 text-center">
          <div
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-full"
            style={{ backgroundColor: withAlpha(palette.primary, 0.08), color: palette.primary }}
          >
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="mt-3 text-base font-semibold">{t.codeExpiredTitle}</p>
          <p className="mt-1 text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
            {t.codeExpiredBody}
          </p>
          <button
            type="button"
            onClick={onRegenerate}
            disabled={generating}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
            style={{ backgroundColor: palette.primary, color: readableInk(palette.primary) }}
          >
            {generating ? (
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            {generating ? t.generatingCode : t.newCode}
          </button>
        </div>
      ) : (
        <>
          <p
            className="mt-4 text-center text-[11px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: palette.mutedColor }}
          >
            {t.codeLabel}
          </p>
          <div
            dir="ltr"
            className="mt-2 rounded-2xl border border-dashed px-3 py-4 text-center font-mono text-3xl font-bold tracking-[0.18em] sm:text-4xl"
            style={{
              borderColor: withAlpha(palette.primary, 0.3),
              backgroundColor: withAlpha(palette.primary, 0.05),
              color: palette.textColor,
            }}
          >
            {formatRedemptionCode(redemption.code)}
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold transition hover:bg-black/5"
            style={{
              borderColor: withAlpha(palette.primary, 0.3),
              color: palette.primary,
            }}
          >
            {copyState === 'copied' ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4" aria-hidden="true" />
            )}
            {copyState === 'copied' ? t.copied : t.copyCode}
          </button>
          {copyState === 'failed' && (
            <p role="alert" className="mt-2 text-center text-xs font-medium text-red-600">
              {t.copyFailed}
            </p>
          )}

          <div className="mt-4 flex flex-col gap-1.5 text-xs sm:flex-row sm:items-center sm:justify-between">
            <span
              className="inline-flex items-center justify-center gap-1.5 font-semibold sm:justify-start"
              style={{ color: palette.primary }}
              aria-live="off"
            >
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t.codeExpiresIn(formatCountdown(remaining))}</span>
            </span>
            <span style={{ color: palette.mutedColor }}>
              {t.rewardValidUntil(formatDateTime(redemption.expiresAt, locale))}
            </span>
          </div>

          <p className="mt-4 text-center text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
            {t.redemptionInstructions}
          </p>
        </>
      )}

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-red-200 bg-red-50 p-2.5 text-center text-xs font-medium text-red-700"
        >
          {error}
        </p>
      )}
    </div>
  );
}
