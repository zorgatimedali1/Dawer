import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Gift,
  Loader2,
  Plus,
  QrCode,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { TurnstileWidget } from '@/components/turnstile';
import {
  creditLoyalty,
  fetchLoyaltyCard,
  generateRedemption,
  isLoyaltyApiError,
} from '../api';
import type { LoyaltyCopy } from '../copy';
import { describeLoyaltyError } from '../errors';
import { createRequestId, formatDateTime, readableInk, withAlpha } from '../format';
import type {
  LoyaltyCard,
  LoyaltyLocale,
  Palette,
  PublicBusiness,
  PublicProgram,
  PublicQr,
  RedemptionState,
} from '../types';
import { BrandMark } from './BrandMark';
import { ConfirmDialog } from './ConfirmDialog';
import { RedemptionPanel } from './RedemptionPanel';
import { StampGrid } from './StampGrid';

type CardScreenProps = {
  code: string;
  token: string;
  card: LoyaltyCard;
  program: PublicProgram;
  business: PublicBusiness;
  qr: PublicQr;
  turnstileSiteKey: string | null;
  locale: LoyaltyLocale;
  t: LoyaltyCopy;
  palette: Palette;
  onCardChange: (card: LoyaltyCard) => void;
  onSessionInvalid: () => void;
  onSwitchCard: () => void;
};

type Feedback = {
  kind: 'stamp' | 'reward';
  id: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getBrowserPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('geolocation_unavailable'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
      },
      (error) => reject(error),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  });
}

export function CardScreen({
  code,
  token,
  card,
  program,
  business,
  qr,
  turnstileSiteKey,
  locale,
  t,
  palette,
  onCardChange,
  onSessionInvalid,
  onSwitchCard,
}: CardScreenProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [earning, setEarning] = useState(false);
  const [creditError, setCreditError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [redemption, setRedemption] = useState<RedemptionState | null>(null);
  const [redemptionLoading, setRedemptionLoading] = useState(false);
  const [redemptionError, setRedemptionError] = useState<string | null>(null);
  const [confirmSwitchOpen, setConfirmSwitchOpen] = useState(false);

  const rewardReady = card.rewardReady || card.status === 'reward_ready';
  const archived = card.status === 'archived';
  const periodLimited = !rewardReady && !archived && Boolean(card.nextCreditAt);
  const needsTurnstile =
    Boolean(turnstileSiteKey) && !rewardReady && !archived && !periodLimited;
  const earnBlockedByCaptcha = needsTurnstile && !turnstileToken;
  const requiresLocation = qr.latitude !== null && qr.longitude !== null;
  const welcomePending = Boolean(card.welcomeStampPending) && !archived;

  useEffect(() => {
    if (!feedback) return;
    const id = window.setTimeout(() => setFeedback(null), 4000);
    return () => window.clearTimeout(id);
  }, [feedback]);

  const closeConfirmSwitch = useCallback(() => setConfirmSwitchOpen(false), []);

  const handleConfirmSwitch = () => {
    setConfirmSwitchOpen(false);
    onSwitchCard();
  };

  const handleRedemptionExpired = useCallback(() => {
    setRedemption((prev) =>
      prev && !prev.expired ? { ...prev, code: '', expired: true } : prev,
    );
  }, []);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const response = await fetchLoyaltyCard(code, token);
      onCardChange(response.card);
      const stillRewardReady =
        response.card.rewardReady || response.card.status === 'reward_ready';
      if (!stillRewardReady) {
        setRedemption(null);
        setRedemptionError(null);
      }
    } catch (error) {
      if (isLoyaltyApiError(error) && error.status === 401) {
        onSessionInvalid();
        return;
      }
      setRefreshError(describeLoyaltyError(error, t, t.updateError));
    } finally {
      setRefreshing(false);
    }
  };

  const handleEarn = async () => {
    if (earning) return;
    if (earnBlockedByCaptcha) {
      setCreditError(t.captchaRequired);
      return;
    }
    setEarning(true);
    setCreditError(null);
    let apiCalled = false;
    try {
      let coords: { latitude: number; longitude: number } | undefined;
      if (requiresLocation) {
        try {
          coords = await getBrowserPosition();
        } catch {
          setCreditError(t.geolocationUnavailable);
          return;
        }
      }
      apiCalled = true;
      const response = await creditLoyalty(code, {
        token,
        requestId: createRequestId(),
        ...(turnstileToken ? { turnstileToken } : {}),
        ...(coords ? coords : {}),
      });
      onCardChange(response.card);
      if (response.rewardUnlocked) {
        setFeedback({ kind: 'reward', id: Date.now() });
      } else if (!response.replayed) {
        setFeedback({ kind: 'stamp', id: Date.now() });
      }
    } catch (error) {
      if (isLoyaltyApiError(error) && error.status === 401) {
        onSessionInvalid();
        return;
      }
      if (isLoyaltyApiError(error) && error.status === 409) {
        const details = isRecord(error.details) ? error.details : {};
        const reason = typeof details.reason === 'string' ? details.reason : null;
        if (reason === 'period_limit') {
          const nextCreditAt =
            typeof details.nextCreditAt === 'string'
              ? details.nextCreditAt
              : card.nextCreditAt;
          if (nextCreditAt) {
            onCardChange({ ...card, nextCreditAt });
          }
          setCreditError(null);
        } else if (reason === 'reward_ready') {
          const rewardExpiresAt =
            typeof details.rewardExpiresAt === 'string'
              ? details.rewardExpiresAt
              : card.rewardExpiresAt;
          try {
            const fresh = await fetchLoyaltyCard(code, token);
            onCardChange(fresh.card);
          } catch (refreshError) {
            if (isLoyaltyApiError(refreshError) && refreshError.status === 401) {
              onSessionInvalid();
              return;
            }
            onCardChange({
              ...card,
              status: 'reward_ready',
              rewardReady: true,
              rewardExpiresAt: rewardExpiresAt ?? card.rewardExpiresAt,
              stampsRemaining: 0,
            });
          }
        } else {
          setCreditError(describeLoyaltyError(error, t, t.genericError));
        }
      } else {
        setCreditError(describeLoyaltyError(error, t, t.genericError));
      }
    } finally {
      setEarning(false);
      if (needsTurnstile && apiCalled) {
        setTurnstileToken(null);
        setResetSignal((value) => value + 1);
      }
    }
  };

  const handleShowCode = async () => {
    if (redemptionLoading) return;
    setRedemptionLoading(true);
    setRedemptionError(null);
    try {
      const response = await generateRedemption(code, token);
      setRedemption({
        code: response.code,
        codeExpiresAt: response.codeExpiresAt,
        expiresAt: response.expiresAt,
        expired: false,
      });
      if (response.card) onCardChange(response.card);
    } catch (error) {
      if (isLoyaltyApiError(error) && error.status === 401) {
        onSessionInvalid();
        return;
      }
      if (isLoyaltyApiError(error) && error.status === 409) {
        setRedemptionError(describeLoyaltyError(error, t, t.noRewardReady));
        try {
          const fresh = await fetchLoyaltyCard(code, token);
          onCardChange(fresh.card);
          if (!(fresh.card.rewardReady || fresh.card.status === 'reward_ready')) {
            setRedemption(null);
          }
        } catch (refreshError) {
          if (isLoyaltyApiError(refreshError) && refreshError.status === 401) {
            onSessionInvalid();
          }
        }
      } else {
        setRedemptionError(describeLoyaltyError(error, t, t.genericError));
      }
    } finally {
      setRedemptionLoading(false);
    }
  };

  const feedbackText =
    feedback?.kind === 'reward' ? t.rewardUnlocked : feedback ? t.stampAdded : '';
  const feedbackBackground =
    feedback?.kind === 'reward' ? palette.accent : palette.primary;

  return (
    <section className="mx-auto w-full max-w-md space-y-4">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <BrandMark name={business.name} logo={business.logo} primary={palette.primary} size="md" />
          <div className="min-w-0 text-start">
            <p className="truncate text-sm font-semibold" style={{ color: palette.textColor }}>
              {business.name}
            </p>
            <p className="truncate text-xs" style={{ color: palette.mutedColor }}>
              {program.name}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-white/85 px-3 py-1.5 text-xs font-semibold shadow-sm backdrop-blur transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
          style={{ borderColor: withAlpha(palette.textColor, 0.12), color: palette.textColor }}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`}
            aria-hidden="true"
          />
          {refreshing ? t.refreshing : t.refresh}
        </button>
      </header>

      <div className="text-start">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" style={{ color: palette.textColor }}>
          {t.greeting(card.firstName)}
        </h1>
      </div>

      {welcomePending && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border p-3.5 text-start"
          style={{
            backgroundColor: withAlpha(palette.accent, 0.12),
            borderColor: withAlpha(palette.accent, 0.35),
          }}
        >
          <Sparkles
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: palette.primary }}
            aria-hidden="true"
          />
          <p className="text-xs leading-relaxed" style={{ color: palette.textColor }}>
            {t.welcomePendingNotice}
          </p>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="flex animate-pop-in items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold shadow-md"
          style={{ backgroundColor: feedbackBackground, color: readableInk(feedbackBackground) }}
        >
          {feedback.kind === 'reward' ? (
            <Gift className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Check className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{feedbackText}</span>
        </div>
      )}

      {refreshError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {refreshError}
        </div>
      )}

      <div
        className="overflow-hidden rounded-3xl border bg-white shadow-xl"
        style={{ borderColor: withAlpha(palette.textColor, 0.08) }}
      >
        <div
          className="h-1.5 w-full"
          style={{ background: `linear-gradient(90deg, ${palette.primary}, ${palette.accent})` }}
          aria-hidden="true"
        />
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="text-sm font-bold" style={{ color: palette.primary }}>
              {t.stampProgress(card.balance, card.targetStamps)}
            </p>
            {!rewardReady && !archived && (
              <p className="text-xs" style={{ color: palette.mutedColor }}>
                {t.stampsRemaining(card.stampsRemaining)}
              </p>
            )}
          </div>

          <div className="mt-4">
            <StampGrid
              balance={card.balance}
              target={card.targetStamps}
              icon={palette.stampIcon}
              primary={palette.primary}
              accent={palette.accent}
              t={t}
            />
          </div>

          <p className="mt-4 text-center text-xs" style={{ color: palette.mutedColor }}>
            {t.lifetimeStamps(card.lifetimeStamps)}
          </p>
        </div>
      </div>

      {rewardReady && !archived && (
        <div
          className="animate-pop-in rounded-3xl border p-5 text-center shadow-lg"
          style={{
            borderColor: withAlpha(palette.accent, 0.35),
            background: `linear-gradient(155deg, ${withAlpha(palette.accent, 0.24)} 0%, #FFFFFF 62%)`,
            color: palette.textColor,
          }}
        >
          <div
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-full shadow-sm"
            style={{ backgroundColor: palette.accent, color: readableInk(palette.accent) }}
          >
            <Gift className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-xl font-bold tracking-tight">{t.rewardReadyTitle}</h2>
          <p className="mt-1 text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
            {t.rewardReadyBody}
          </p>

          <div
            className="mt-4 rounded-2xl border bg-white/85 p-3.5"
            style={{ borderColor: withAlpha(palette.textColor, 0.08) }}
          >
            <p
              className="text-[10px] font-semibold uppercase tracking-[0.16em]"
              style={{ color: palette.mutedColor }}
            >
              {t.rewardLabel}
            </p>
            <p className="mt-0.5 text-base font-semibold">{program.rewardTitle}</p>
            {program.rewardDescription && (
              <p className="mt-1 text-xs leading-relaxed" style={{ color: palette.mutedColor }}>
                {program.rewardDescription}
              </p>
            )}
            {card.rewardExpiresAt && (
              <p className="mt-2 text-xs font-semibold" style={{ color: palette.primary }}>
                {t.rewardExpiresAt(formatDateTime(card.rewardExpiresAt, locale))}
              </p>
            )}
          </div>

          {!redemption && (
            <button
              type="button"
              onClick={() => void handleShowCode()}
              disabled={redemptionLoading}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3.5 text-base font-semibold shadow-md transition hover:brightness-95 active:brightness-90 disabled:cursor-not-allowed disabled:opacity-60"
              style={{ backgroundColor: palette.primary, color: readableInk(palette.primary) }}
            >
              {redemptionLoading ? (
                <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <QrCode className="h-5 w-5" aria-hidden="true" />
              )}
              {redemptionLoading ? t.generatingCode : t.showCode}
            </button>
          )}

          {redemptionError && !redemption && (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {redemptionError}
            </div>
          )}
        </div>
      )}

      {redemption && rewardReady && !archived && (
        <RedemptionPanel
          redemption={redemption}
          generating={redemptionLoading}
          error={redemptionError}
          locale={locale}
          t={t}
          palette={palette}
          onRegenerate={() => void handleShowCode()}
          onExpired={handleRedemptionExpired}
        />
      )}

      {archived && (
        <div
          role="status"
          className="rounded-2xl border p-4 text-start"
          style={{
            backgroundColor: withAlpha(palette.textColor, 0.04),
            borderColor: withAlpha(palette.textColor, 0.1),
          }}
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" style={{ color: palette.mutedColor }} aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold" style={{ color: palette.textColor }}>
                {t.archivedTitle}
              </p>
              <p className="mt-1 text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
                {t.archivedBody}
              </p>
            </div>
          </div>
        </div>
      )}

      {!rewardReady && !archived && (
        <div
          className="flex items-start gap-3 rounded-2xl border bg-white/85 p-4 text-start shadow-sm"
          style={{ borderColor: withAlpha(palette.textColor, 0.08) }}
        >
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
            style={{ backgroundColor: withAlpha(palette.accent, 0.18), color: palette.primary }}
          >
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p
              className="text-[10px] font-semibold uppercase tracking-[0.16em]"
              style={{ color: palette.mutedColor }}
            >
              {t.rewardLabel}
            </p>
            <p className="mt-0.5 text-sm font-semibold" style={{ color: palette.textColor }}>
              {program.rewardTitle}
            </p>
            {program.rewardDescription && (
              <p className="mt-1 text-xs leading-relaxed" style={{ color: palette.mutedColor }}>
                {program.rewardDescription}
              </p>
            )}
          </div>
        </div>
      )}

      {!rewardReady && !archived && (
        <div className="space-y-3">
          {periodLimited && card.nextCreditAt && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-2xl border p-3.5 text-start"
              style={{
                backgroundColor: withAlpha(palette.primary, 0.06),
                borderColor: withAlpha(palette.primary, 0.18),
              }}
            >
              <Clock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: palette.primary }} aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold" style={{ color: palette.textColor }}>
                  {t.periodLimitTitle}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed" style={{ color: palette.mutedColor }}>
                  {t.periodLimitBody(formatDateTime(card.nextCreditAt, locale))}
                </p>
              </div>
            </div>
          )}

          {needsTurnstile && turnstileSiteKey && (
            <div
              className="rounded-2xl border bg-white/85 p-3.5 shadow-sm"
              style={{ borderColor: withAlpha(palette.textColor, 0.08) }}
            >
              <TurnstileWidget
                siteKey={turnstileSiteKey}
                action="loyalty_credit"
                onToken={setTurnstileToken}
                resetSignal={resetSignal}
              />
              {earnBlockedByCaptcha && (
                <p className="mt-1.5 text-xs" style={{ color: palette.mutedColor }}>
                  {t.captchaHint}
                </p>
              )}
            </div>
          )}

          {creditError && (
            <div
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {creditError}
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleEarn()}
            disabled={earning || periodLimited || earnBlockedByCaptcha}
            className="flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3.5 text-base font-semibold shadow-md transition hover:brightness-95 active:brightness-90 disabled:cursor-not-allowed disabled:opacity-60"
            style={{ backgroundColor: palette.primary, color: readableInk(palette.primary) }}
          >
            {earning ? (
              <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <Plus className="h-5 w-5" aria-hidden="true" />
            )}
            {earning ? t.earning : t.earnButton}
          </button>
          <p className="text-center text-xs" style={{ color: palette.mutedColor }}>
            {t.earnHint}
          </p>
          {requiresLocation && (
            <p className="text-center text-xs" style={{ color: palette.mutedColor }}>
              {t.locationHint}
            </p>
          )}
        </div>
      )}

      <div className="pt-2 text-center">
        <button
          type="button"
          onClick={() => setConfirmSwitchOpen(true)}
          className="text-xs font-medium underline decoration-1 underline-offset-2 transition hover:opacity-80"
          style={{ color: palette.mutedColor }}
        >
          {t.switchCard}
        </button>
      </div>

      <ConfirmDialog
        open={confirmSwitchOpen}
        title={t.switchCardTitle}
        body={t.switchCardBody}
        confirmLabel={t.switchCardConfirm}
        cancelLabel={t.switchCardCancel}
        palette={palette}
        onConfirm={handleConfirmSwitch}
        onCancel={closeConfirmSwitch}
      />
    </section>
  );
}
