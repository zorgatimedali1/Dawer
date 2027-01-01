import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { AlertCircle, Loader2, QrCode, RefreshCw } from 'lucide-react';
import { fetchLoyaltyCard, fetchLoyaltyConfig, isLoyaltyApiError } from '@/features/loyalty-public/api';
import { copyForLocale, localeDirection } from '@/features/loyalty-public/copy';
import { resolvePalette, readableInk, withAlpha } from '@/features/loyalty-public/format';
import {
  clearStoredToken,
  detectBrowserLocale,
  loadStoredLocale,
  loadStoredToken,
  normalizeLocale,
  saveStoredLocale,
  saveStoredToken,
} from '@/features/loyalty-public/storage';
import type {
  JoinResponse,
  LoyaltyCard,
  LoyaltyLocale,
  Palette,
  PublicLoyaltyConfig,
} from '@/features/loyalty-public/types';
import { CardScreen } from '@/features/loyalty-public/components/CardScreen';
import { JoinScreen } from '@/features/loyalty-public/components/JoinScreen';
import { LanguageSwitcher } from '@/features/loyalty-public/components/LanguageSwitcher';

type Phase = 'loading-config' | 'not-found' | 'error' | 'checking' | 'join' | 'card';
type ErrorKind = 'config' | 'session';

function LoadingState({ text, palette }: { text: string; palette: Palette }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-16 text-center"
    >
      <div
        className="h-16 w-16 animate-pulse rounded-3xl"
        style={{ backgroundColor: withAlpha(palette.primary, 0.18) }}
      />
      <div
        className="mt-5 h-4 w-40 animate-pulse rounded-full"
        style={{ backgroundColor: withAlpha(palette.textColor, 0.12) }}
      />
      <div
        className="mt-2 h-3 w-56 animate-pulse rounded-full"
        style={{ backgroundColor: withAlpha(palette.textColor, 0.08) }}
      />
      <p
        className="mt-5 inline-flex items-center gap-2 text-sm"
        style={{ color: palette.mutedColor }}
      >
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        {text}
      </p>
    </div>
  );
}

function NotFoundState({
  title,
  body,
  palette,
}: {
  title: string;
  body: string;
  palette: Palette;
}) {
  return (
    <section className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-16 text-center">
      <div
        className="flex h-16 w-16 items-center justify-center rounded-3xl"
        style={{ backgroundColor: withAlpha(palette.primary, 0.12), color: palette.primary }}
      >
        <QrCode className="h-8 w-8" aria-hidden="true" />
      </div>
      <h1 className="mt-5 text-xl font-bold sm:text-2xl" style={{ color: palette.textColor }}>
        {title}
      </h1>
      <p className="mt-2 max-w-sm text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
        {body}
      </p>
    </section>
  );
}

function ErrorState({
  title,
  body,
  retryLabel,
  onRetry,
  palette,
}: {
  title: string;
  body: string;
  retryLabel: string;
  onRetry: () => void;
  palette: Palette;
}) {
  return (
    <section className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center py-16 text-center">
      <div
        className="flex h-16 w-16 items-center justify-center rounded-3xl"
        style={{ backgroundColor: withAlpha(palette.accent, 0.18), color: palette.primary }}
      >
        <AlertCircle className="h-8 w-8" aria-hidden="true" />
      </div>
      <h1 className="mt-5 text-xl font-bold sm:text-2xl" style={{ color: palette.textColor }}>
        {title}
      </h1>
      <p className="mt-2 max-w-sm text-sm leading-relaxed" style={{ color: palette.mutedColor }}>
        {body}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-5 inline-flex items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-semibold shadow-md transition hover:brightness-95 active:brightness-90"
        style={{ backgroundColor: palette.primary, color: readableInk(palette.primary) }}
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        {retryLabel}
      </button>
    </section>
  );
}

export default function LoyaltyPublicPage() {
  const { code: rawCode = '' } = useParams<{ code: string }>();
  const location = useLocation();
  const code = rawCode.trim().toUpperCase();

  const [locale, setLocale] = useState<LoyaltyLocale>(() => {
    const params = new URLSearchParams(location.search);
    return normalizeLocale(params.get('lang')) ?? loadStoredLocale() ?? detectBrowserLocale();
  });
  const [phase, setPhase] = useState<Phase>('loading-config');
  const [config, setConfig] = useState<PublicLoyaltyConfig | null>(null);
  const [card, setCard] = useState<LoyaltyCard | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const [errorKind, setErrorKind] = useState<ErrorKind>('config');
  const [errorIsNetwork, setErrorIsNetwork] = useState(false);

  const t = copyForLocale(locale);
  const palette = resolvePalette(config?.program);
  const dir = localeDirection(locale);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      const params = new URLSearchParams(location.search);
      const urlLocale = normalizeLocale(params.get('lang'));
      if (urlLocale) {
        saveStoredLocale(urlLocale);
      }

      const urlToken = params.get('card')?.trim() ?? '';
      if (urlToken) {
        saveStoredToken(code, urlToken);
        params.delete('card');
        const query = params.toString();
        const cleanUrl = `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
        try {
          window.history.replaceState(window.history.state, '', cleanUrl);
        } catch {
          // History API unavailable (rare embedded webviews): token is still saved.
        }
      }

      const activeToken = urlToken || loadStoredToken(code);
      setToken(activeToken || null);
      setCard(null);
      setConfig(null);
      setSessionExpiredNotice(false);
      setErrorKind('config');
      setErrorIsNetwork(false);
      setPhase('loading-config');

      if (!code) {
        setPhase('not-found');
        return;
      }

      let loadedConfig: PublicLoyaltyConfig;
      try {
        loadedConfig = await fetchLoyaltyConfig(code);
      } catch (error) {
        if (cancelled) return;
        setErrorIsNetwork(!isLoyaltyApiError(error));
        if (isLoyaltyApiError(error) && error.status === 404) {
          setPhase('not-found');
          return;
        }
        setErrorKind('config');
        setPhase('error');
        return;
      }
      if (cancelled) return;
      setConfig(loadedConfig);

      if (!activeToken) {
        setPhase('join');
        return;
      }

      setPhase('checking');
      try {
        const response = await fetchLoyaltyCard(code, activeToken);
        if (cancelled) return;
        setCard(response.card);
        setConfig({
          program: response.program,
          business: response.business,
          qr: response.qr,
          turnstileSiteKey: response.turnstileSiteKey,
        });
        setToken(activeToken);
        setPhase('card');
      } catch (error) {
        if (cancelled) return;
        if (isLoyaltyApiError(error) && error.status === 401) {
          clearStoredToken(code);
          setToken(null);
          setSessionExpiredNotice(true);
          setPhase('join');
          return;
        }
        setErrorIsNetwork(!isLoyaltyApiError(error));
        setErrorKind('session');
        setPhase('error');
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [code, location.search, location.pathname, location.hash]);

  const loadSession = (activeToken: string) => {
    setPhase('checking');
    void fetchLoyaltyCard(code, activeToken)
      .then((response) => {
        setCard(response.card);
        setConfig({
          program: response.program,
          business: response.business,
          qr: response.qr,
          turnstileSiteKey: response.turnstileSiteKey,
        });
        setToken(activeToken);
        setPhase('card');
      })
      .catch((error: unknown) => {
        if (isLoyaltyApiError(error) && error.status === 401) {
          clearStoredToken(code);
          setToken(null);
          setSessionExpiredNotice(true);
          setPhase('join');
          return;
        }
        setErrorIsNetwork(!isLoyaltyApiError(error));
        setErrorKind('session');
        setPhase('error');
      });
  };

  const handleRetry = () => {
    if (!code) {
      setPhase('not-found');
      return;
    }
    if (errorKind === 'session' && token) {
      loadSession(token);
      return;
    }
    setPhase('loading-config');
    void fetchLoyaltyConfig(code)
      .then((loadedConfig) => {
        setConfig(loadedConfig);
        if (token) {
          loadSession(token);
        } else {
          setPhase('join');
        }
      })
      .catch((error: unknown) => {
        setErrorIsNetwork(!isLoyaltyApiError(error));
        if (isLoyaltyApiError(error) && error.status === 404) {
          setPhase('not-found');
          return;
        }
        setErrorKind('config');
        setPhase('error');
      });
  };

  const handleLocaleChange = (nextLocale: LoyaltyLocale) => {
    setLocale(nextLocale);
    saveStoredLocale(nextLocale);
  };

  const handleJoined = (response: JoinResponse) => {
    saveStoredToken(code, response.token);
    setToken(response.token);
    setCard(response.card);
    setConfig((previous) => ({
      program: response.program,
      business: response.business,
      qr: response.qr,
      turnstileSiteKey: previous?.turnstileSiteKey ?? null,
    }));
    setSessionExpiredNotice(false);
    setPhase('card');
  };

  const handleSessionInvalid = () => {
    clearStoredToken(code);
    setToken(null);
    setCard(null);
    setSessionExpiredNotice(true);
    setPhase('join');
  };

  const handleSwitchCard = () => {
    clearStoredToken(code);
    setToken(null);
    setCard(null);
    setSessionExpiredNotice(false);
    setPhase('join');
  };

  const loadingText = phase === 'checking' ? t.checkingCard : t.loading;

  return (
    <div
      data-testid="loyalty-public-page"
      dir={dir}
      lang={locale}
      className="relative min-h-screen w-full overflow-x-hidden font-sans"
      style={{ backgroundColor: palette.background, color: palette.textColor }}
    >
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="absolute -top-24 end-[-5rem] h-72 w-72 rounded-full opacity-25 blur-3xl"
          style={{ backgroundColor: palette.accent }}
        />
        <div
          className="absolute bottom-[-8rem] start-[-4rem] h-80 w-80 rounded-full opacity-20 blur-3xl"
          style={{ backgroundColor: palette.primary }}
        />
      </div>

      <div className="relative z-10 flex min-h-screen flex-col">
        <header className="mx-auto flex w-full max-w-md items-center justify-between gap-3 px-4 pt-4">
          <span
            className="text-[11px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: palette.mutedColor }}
          >
            {phase === 'not-found' || phase === 'error' ? '' : t.loyaltyCard}
          </span>
          <LanguageSwitcher
            locale={locale}
            onChange={handleLocaleChange}
            label={t.languageLabel}
            palette={palette}
          />
        </header>

        <main className="flex flex-1 flex-col px-4 pb-12 pt-4">
          {/* One keyed wrapper per phase so loading → join → card each enter
              with a short, consistent rise/fade instead of hard-swapping. */}
          <div
            key={phase}
            className="flex flex-1 flex-col animate-slide-up motion-reduce:animate-none"
          >
            {phase === 'loading-config' && <LoadingState text={t.loading} palette={palette} />}

            {phase === 'checking' && <LoadingState text={loadingText} palette={palette} />}

            {phase === 'not-found' && (
              <NotFoundState title={t.notFoundTitle} body={t.notFoundBody} palette={palette} />
            )}

            {phase === 'error' && (
              <ErrorState
                title={t.errorTitle}
                body={errorIsNetwork ? t.networkError : t.unexpectedError}
                retryLabel={t.retry}
                palette={palette}
                onRetry={handleRetry}
              />
            )}

            {phase === 'join' && config && (
              <JoinScreen
                code={code}
                program={config.program}
                business={config.business}
                qr={config.qr}
                turnstileSiteKey={config.turnstileSiteKey}
                locale={locale}
                t={t}
                palette={palette}
                showExpiredNotice={sessionExpiredNotice}
                onJoined={handleJoined}
              />
            )}

            {phase === 'card' && config && card && token && (
              <CardScreen
                code={code}
                token={token}
                card={card}
                program={config.program}
                business={config.business}
                qr={config.qr}
                turnstileSiteKey={config.turnstileSiteKey}
                locale={locale}
                t={t}
                palette={palette}
                onCardChange={setCard}
                onSessionInvalid={handleSessionInvalid}
                onSwitchCard={handleSwitchCard}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
