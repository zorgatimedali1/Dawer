import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoyaltyPublicPage from '@/app/l/[code]/page';
import { DEVICE_ID_STORAGE_KEY, LOCALE_STORAGE_KEY, tokenStorageKey } from './storage';
import type { LoyaltyCard, PublicLoyaltyConfig, PublicProgram, PublicQr } from './types';

const THEME = {
  key: 'classic',
  label: 'Classic',
  description: 'Teal and warm gold, timeless loyalty card.',
  primaryColor: '#0F766E',
  accentColor: '#F59E0B',
  background: '#F0FDFA',
  textColor: '#134E4A',
  mutedColor: '#5F8F8A',
  defaultStampIcon: 'star',
} as const;

const PROGRAM: PublicProgram = {
  mode: 'stamps',
  name: 'Carte de fidélité Café Yasmine',
  description: 'Cumulez des tampons à chaque visite.',
  targetStamps: 8,
  welcomeStamp: false,
  creditLimit: 1,
  creditPeriod: 'day',
  rewardTitle: 'Une boisson offerte',
  rewardDescription: 'Une boisson chaude au choix.',
  rewardExpiryDays: 30,
  redemptionTtlMinutes: 10,
  themeKey: 'classic',
  primaryColor: '#0F766E',
  accentColor: '#F59E0B',
  stampIcon: 'star',
  theme: { ...THEME },
};

const BUSINESS = { name: 'Café Yasmine', logo: null };
const QR: PublicQr = {
  publicCode: 'AB12CD',
  label: 'Comptoir',
  location: 'Tunis',
  latitude: null,
  longitude: null,
  radiusM: 150,
};

const QR_GEO: PublicQr = { ...QR, latitude: 36.8065, longitude: 10.1815, radiusM: 150 };

const CONFIG: PublicLoyaltyConfig = {
  program: PROGRAM,
  business: BUSINESS,
  qr: QR,
  turnstileSiteKey: null,
};

function makeCard(overrides: Partial<LoyaltyCard> = {}): LoyaltyCard {
  return {
    id: 'card-1',
    firstName: 'Amine',
    balance: 2,
    targetStamps: 8,
    lifetimeStamps: 2,
    status: 'active',
    rewardReady: false,
    rewardUnlockedAt: null,
    rewardExpiresAt: null,
    lastCreditAt: null,
    lastScanAt: null,
    nextCreditAt: null,
    stampsRemaining: 6,
    welcomeStampPending: false,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type RecordedRequest = {
  method: string;
  path: string;
  url: string;
  body: Record<string, unknown> | null;
  headers: Record<string, string>;
};

function recordHeaders(input: HeadersInit | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!input) return headers;
  if (input instanceof Headers) {
    input.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return headers;
  }
  if (Array.isArray(input)) {
    for (const [key, value] of input) headers[key.toLowerCase()] = value;
    return headers;
  }
  for (const [key, value] of Object.entries(input)) {
    headers[key.toLowerCase()] = String(value);
  }
  return headers;
}

type Handler = (request: {
  method: string;
  url: URL;
  body: Record<string, unknown> | null;
  init?: RequestInit;
}) => Response | Promise<Response>;

function installFetch(routes: Record<string, Handler>) {
  const requests: RecordedRequest[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlString =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlString, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: Record<string, unknown> | null = null;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        body = null;
      }
    }
    requests.push({
      method,
      path: url.pathname,
      url: urlString,
      body,
      headers: recordHeaders(init?.headers),
    });
    const key = `${method} ${url.pathname}`;
    const handler = routes[key];
    if (!handler) {
      return jsonResponse({ success: false, message: `No mock for ${key}` }, 500);
    }
    return await handler({ method, url, body, ...(init ? { init } : {}) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, requests };
}

function renderPage(initialEntry = '/l/AB12CD') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/l/:code" element={<LoyaltyPublicPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const configHandler: Handler = () => jsonResponse({ success: true, ...CONFIG });

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window.navigator, 'language', {
    configurable: true,
    value: 'fr-FR',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(window.navigator, 'geolocation', {
    configurable: true,
    value: undefined,
  });
});

describe('LoyaltyPublicPage', () => {
  it('shows the friendly not-found state on a 404 config without a retry button', async () => {
    installFetch({
      'GET /api/public/loyalty/AB12CD': () =>
        jsonResponse({ success: false, message: 'Loyalty program not found.' }, 404),
    });
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Programme introuvable' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Ce programme de fidélité n'existe pas ou n'est plus actif/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Réessayer/ })).not.toBeInTheDocument();
  });

  it('shows a network error with retry, then loads the join screen', async () => {
    let configCalls = 0;
    installFetch({
      'GET /api/public/loyalty/AB12CD': () => {
        configCalls += 1;
        if (configCalls === 1) return Promise.reject(new TypeError('Failed to fetch'));
        return jsonResponse({ success: true, ...CONFIG });
      },
    });
    renderPage();
    const user = userEvent.setup();

    expect(
      await screen.findByRole('heading', { name: 'Impossible de charger la carte' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Problème de connexion/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Réessayer/ }));
    expect(await screen.findByRole('button', { name: 'Obtenir ma carte' })).toBeInTheDocument();
    expect(configCalls).toBe(2);
  });

  it('validates first name, phone and required terms before joining', async () => {
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
    });
    renderPage();
    const user = userEvent.setup();

    const submit = await screen.findByRole('button', { name: 'Obtenir ma carte' });
    expect(document.querySelector('.cf-turnstile')).toBeNull();

    await user.click(submit);
    expect(await screen.findByText('Le prénom est requis.')).toBeInTheDocument();
    expect(screen.getByText('Le numéro de téléphone est requis.')).toBeInTheDocument();
    expect(
      screen.getByText(/Veuillez accepter l'utilisation de vos informations/),
    ).toBeInTheDocument();
    expect(requests.some((request) => request.method === 'POST')).toBe(false);

    await user.type(screen.getByLabelText('Prénom'), 'Amine');
    await user.type(screen.getByLabelText('Téléphone'), '22345678');
    await user.click(screen.getByRole('button', { name: 'Obtenir ma carte' }));
    expect(
      await screen.findByText(/Veuillez accepter l'utilisation de vos informations/),
    ).toBeInTheDocument();
    expect(requests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('joins successfully, stores the token and shows the stamp card', async () => {
    const joinedCard = makeCard({ balance: 2, stampsRemaining: 6 });
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'POST /api/public/loyalty/AB12CD/join': () =>
        jsonResponse(
          {
            success: true,
            token: 'card-1.sig',
            tokenExpiresAt: '2027-01-29T10:00:00.000Z',
            card: joinedCard,
            program: PROGRAM,
            business: BUSINESS,
            qr: QR,
            created: true,
          },
          201,
        ),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('button', { name: 'Obtenir ma carte' });
    await user.type(screen.getByLabelText('Prénom'), 'Amine');
    await user.type(screen.getByLabelText('Téléphone'), '22 345 678');
    await user.click(screen.getByLabelText(/En continuant, vous acceptez/));
    await user.click(screen.getByRole('button', { name: 'Obtenir ma carte' }));

    expect(await screen.findByRole('heading', { name: 'Bonjour Amine' })).toBeInTheDocument();
    expect(screen.getByText('2 / 8 tampons')).toBeInTheDocument();
    expect(screen.getByText('Une boisson offerte')).toBeInTheDocument();
    expect(window.localStorage.getItem(tokenStorageKey('AB12CD'))).toBe('card-1.sig');

    const joinRequest = requests.find((request) => request.path.endsWith('/join'));
    expect(joinRequest?.body).toMatchObject({
      firstName: 'Amine',
      phone: '22345678',
      acceptTerms: true,
      whatsappConsent: false,
      locale: 'fr',
    });
    const deviceId = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    expect(deviceId).toMatch(/^[A-Za-z0-9._:-]{4,160}$/);
    expect(joinRequest?.headers['x-loyalty-device']).toBe(deviceId);
  });

  it('verifies an existing phone with an SMS code and then shows the card', async () => {
    const joinedCard = makeCard({ balance: 3, stampsRemaining: 5 });
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'POST /api/public/loyalty/AB12CD/join': () =>
        jsonResponse(
          {
            success: true,
            otpRequired: true,
            challengeId: 'challenge-12345678',
            phoneMasked: '••••••78',
            expiresAt: '2026-12-31T10:10:00.000Z',
            purpose: 'consent',
          },
          202,
        ),
      'POST /api/public/loyalty/AB12CD/join/verify': ({ body }) => {
        expect(body).toMatchObject({ challengeId: 'challenge-12345678', code: '123456' });
        return jsonResponse(
          {
            success: true,
            token: 'card-session-token',
            tokenExpiresAt: '2027-01-30T10:00:00.000Z',
            card: joinedCard,
            program: PROGRAM,
            business: BUSINESS,
            qr: QR,
            created: false,
          },
          200,
        );
      },
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('button', { name: 'Obtenir ma carte' });
    await user.type(screen.getByLabelText('Prénom'), 'Amine');
    await user.type(screen.getByLabelText('Téléphone'), '22 345 678');
    await user.click(screen.getByLabelText(/En continuant, vous acceptez/));
    await user.click(screen.getByRole('button', { name: 'Obtenir ma carte' }));

    expect(await screen.findByRole('heading', { name: 'Vérifiez votre numéro' })).toBeInTheDocument();
    expect(screen.getByText(/Nous avons envoyé un code à 6 chiffres au ••••••78/)).toBeInTheDocument();
    expect(screen.getByText(/Vérifiez ce numéro pour mettre à jour vos préférences/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Code de vérification'), '12');
    await user.click(screen.getByRole('button', { name: 'Vérifier' }));
    expect(await screen.findByText('Entrez le code à 6 chiffres reçu par SMS.')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Code de vérification'), '3456');
    await user.click(screen.getByRole('button', { name: 'Vérifier' }));

    expect(await screen.findByRole('heading', { name: 'Bonjour Amine' })).toBeInTheDocument();
    expect(window.localStorage.getItem(tokenStorageKey('AB12CD'))).toBe('card-session-token');
    expect(
      requests.some((request) => request.path.endsWith('/join/verify')),
    ).toBe(true);
  });

  it('shows a localized error when the OTP code is rejected', async () => {
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'POST /api/public/loyalty/AB12CD/join': () =>
        jsonResponse(
          {
            success: true,
            otpRequired: true,
            challengeId: 'challenge-12345678',
            phoneMasked: '••••••78',
            expiresAt: '2026-12-31T10:10:00.000Z',
            purpose: 'claim',
          },
          202,
        ),
      'POST /api/public/loyalty/AB12CD/join/verify': () =>
        jsonResponse(
          {
            success: false,
            message: 'Invalid or expired verification code.',
            details: { reason: 'otp_invalid' },
          },
          400,
        ),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('button', { name: 'Obtenir ma carte' });
    await user.type(screen.getByLabelText('Prénom'), 'Amine');
    await user.type(screen.getByLabelText('Téléphone'), '22345678');
    await user.click(screen.getByLabelText(/En continuant, vous acceptez/));
    await user.click(screen.getByRole('button', { name: 'Obtenir ma carte' }));

    await screen.findByRole('heading', { name: 'Vérifiez votre numéro' });
    await user.type(screen.getByLabelText('Code de vérification'), '000000');
    await user.click(screen.getByRole('button', { name: 'Vérifier' }));

    expect(await screen.findByText('Code de vérification invalide.')).toBeInTheDocument();
    expect(window.localStorage.getItem(tokenStorageKey('AB12CD'))).toBeNull();
  });

  it('resends the verification code and lets the user edit their details', async () => {
    let joinCalls = 0;
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'POST /api/public/loyalty/AB12CD/join': () => {
        joinCalls += 1;
        return jsonResponse(
          {
            success: true,
            otpRequired: true,
            challengeId: `challenge-1234567${joinCalls}`,
            phoneMasked: '••••••78',
            expiresAt: '2026-12-31T10:10:00.000Z',
            purpose: 'claim',
          },
          202,
        );
      },
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('button', { name: 'Obtenir ma carte' });
    await user.type(screen.getByLabelText('Prénom'), 'Amine');
    await user.type(screen.getByLabelText('Téléphone'), '22345678');
    await user.click(screen.getByLabelText(/En continuant, vous acceptez/));
    await user.click(screen.getByRole('button', { name: 'Obtenir ma carte' }));

    await screen.findByRole('heading', { name: 'Vérifiez votre numéro' });
    await user.click(screen.getByRole('button', { name: 'Renvoyer le code' }));
    expect(await screen.findByText('Un nouveau code a été envoyé.')).toBeInTheDocument();
    expect(joinCalls).toBe(2);

    await user.click(screen.getByRole('button', { name: 'Modifier mes informations' }));
    expect(await screen.findByRole('button', { name: 'Obtenir ma carte' })).toBeInTheDocument();
    expect(screen.getByLabelText('Prénom')).toHaveValue('Amine');
    expect(requests.filter((request) => request.path.endsWith('/join'))).toHaveLength(2);
  });

  it('rejects an unavailable phone on join with a localized message', async () => {
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'POST /api/public/loyalty/AB12CD/join': () =>
        jsonResponse(
          {
            success: false,
            message: 'This phone number is not available for loyalty enrollment.',
          },
          409,
        ),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('button', { name: 'Obtenir ma carte' });
    await user.type(screen.getByLabelText('Prénom'), 'Amine');
    await user.type(screen.getByLabelText('Téléphone'), '22345678');
    await user.click(screen.getByLabelText(/En continuant, vous acceptez/));
    await user.click(screen.getByRole('button', { name: 'Obtenir ma carte' }));

    expect(
      await screen.findByText(
        "Ce numéro de téléphone n'est pas disponible pour l'inscription au programme de fidélité.",
      ),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem(tokenStorageKey('AB12CD'))).toBeNull();
  });

  it('uses a stored token to fetch the card without showing the join form', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'stored-token');
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': ({ url }) => {
        expect(url.searchParams.get('token')).toBe('stored-token');
        return jsonResponse({
          success: true,
          card: makeCard({ balance: 5, stampsRemaining: 3, lifetimeStamps: 5 }),
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        });
      },
    });
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Bonjour Amine' })).toBeInTheDocument();
    expect(screen.getByText('5 / 8 tampons')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Obtenir ma carte' })).not.toBeInTheDocument();
    expect(requests.some((request) => request.path.endsWith('/join'))).toBe(false);
  });

  it('accepts ?card= links, stores the token and cleans the URL', async () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: makeCard(),
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        }),
    });
    renderPage('/l/AB12CD?card=link-token&lang=fr');

    expect(await screen.findByRole('heading', { name: 'Bonjour Amine' })).toBeInTheDocument();
    expect(window.localStorage.getItem(tokenStorageKey('AB12CD'))).toBe('link-token');
    expect(
      requests.some(
        (request) =>
          request.path.endsWith('/card') && request.url.includes('token=link-token'),
      ),
    ).toBe(true);
    const cleanedUrl = String(replaceSpy.mock.calls[0]?.[2] ?? '');
    expect(cleanedUrl).not.toContain('card=');
    expect(cleanedUrl).toContain('lang=fr');
  });

  it('clears an invalid stored token on 401 and shows the join form', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'bad-token');
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({ success: false, message: 'Invalid or expired card link.' }, 401),
    });
    renderPage();

    expect(await screen.findByRole('button', { name: 'Obtenir ma carte' })).toBeInTheDocument();
    expect(window.localStorage.getItem(tokenStorageKey('AB12CD'))).toBeNull();
    expect(
      screen.getByText(/Votre carte n'est plus valide sur cet appareil/),
    ).toBeInTheDocument();
  });

  it('adds a stamp and unlocks the reward-ready view', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    const before = makeCard({ balance: 7, stampsRemaining: 1, lifetimeStamps: 7 });
    const ready = makeCard({
      balance: 8,
      stampsRemaining: 0,
      lifetimeStamps: 8,
      status: 'reward_ready',
      rewardReady: true,
      rewardUnlockedAt: '2026-12-29T10:00:00.000Z',
      rewardExpiresAt: '2027-01-28T10:00:00.000Z',
      lastCreditAt: '2026-12-29T10:00:00.000Z',
    });
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: before,
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        }),
      'POST /api/public/loyalty/AB12CD/credit': () =>
        jsonResponse({ success: true, card: ready, rewardUnlocked: true, replayed: false }),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Bonjour Amine' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un tampon' }));

    expect(
      await screen.findByRole('heading', { name: 'Votre récompense est prête !' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Afficher mon code' })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Le commerçant valide la remise depuis son espace. Votre carte repart ensuite automatiquement à 0 tampon.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('8 / 8 tampons')).toBeInTheDocument();
    expect(screen.getByText('Bravo ! Votre récompense est débloquée !')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ajouter un tampon' })).not.toBeInTheDocument();

    const creditRequest = requests.find((request) => request.path.endsWith('/credit'));
    expect(creditRequest?.body).toMatchObject({ token: 'tok' });
    expect(creditRequest?.body?.requestId).toMatch(/^[A-Za-z0-9_-]{8,120}$/);
  });

  it('requires and submits browser coordinates when the QR venue has a geofence', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    Object.defineProperty(window.navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          success: (position: { coords: { latitude: number; longitude: number } }) => void,
        ) => success({ coords: { latitude: 36.8066, longitude: 10.1816 } }),
      },
    });
    const before = makeCard({ balance: 2, stampsRemaining: 6, lifetimeStamps: 2 });
    const after = makeCard({ balance: 3, stampsRemaining: 5, lifetimeStamps: 3 });
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': () =>
        jsonResponse({ success: true, ...CONFIG, qr: QR_GEO }),
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: before,
          program: PROGRAM,
          business: BUSINESS,
          qr: QR_GEO,
          turnstileSiteKey: null,
        }),
      'POST /api/public/loyalty/AB12CD/credit': () =>
        jsonResponse({ success: true, card: after, rewardUnlocked: false, replayed: false }),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Bonjour Amine' });
    expect(
      screen.getByText('Votre position est vérifiée pour ajouter un tampon sur place.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ajouter un tampon' }));

    expect(await screen.findByText('3 / 8 tampons')).toBeInTheDocument();
    const creditRequest = requests.find((request) => request.path.endsWith('/credit'));
    expect(creditRequest?.body).toMatchObject({
      token: 'tok',
      latitude: 36.8066,
      longitude: 10.1816,
    });
  });

  it('blocks earning with a localized message when geolocation is unavailable', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    Object.defineProperty(window.navigator, 'geolocation', {
      configurable: true,
      value: undefined,
    });
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': () =>
        jsonResponse({ success: true, ...CONFIG, qr: QR_GEO }),
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: makeCard(),
          program: PROGRAM,
          business: BUSINESS,
          qr: QR_GEO,
          turnstileSiteKey: null,
        }),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Bonjour Amine' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un tampon' }));

    expect(
      await screen.findByText(
        'Activez la localisation de votre appareil pour ajouter un tampon depuis le commerce.',
      ),
    ).toBeInTheDocument();
    expect(requests.some((request) => request.path.endsWith('/credit'))).toBe(false);
  });

  it('shows the geofence-outside message when the server rejects the location', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    Object.defineProperty(window.navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          success: (position: { coords: { latitude: number; longitude: number } }) => void,
        ) => success({ coords: { latitude: 36.8, longitude: 10.1 } }),
      },
    });
    installFetch({
      'GET /api/public/loyalty/AB12CD': () =>
        jsonResponse({ success: true, ...CONFIG, qr: QR_GEO }),
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: makeCard(),
          program: PROGRAM,
          business: BUSINESS,
          qr: QR_GEO,
          turnstileSiteKey: null,
        }),
      'POST /api/public/loyalty/AB12CD/credit': () =>
        jsonResponse(
          {
            success: false,
            message: 'You need to be at the venue to add a stamp.',
            details: { reason: 'geofence_outside', radiusM: 150 },
          },
          403,
        ),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Bonjour Amine' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un tampon' }));

    expect(
      await screen.findByText('Vous devez être sur place chez le commerçant pour ajouter un tampon.'),
    ).toBeInTheDocument();
  });

  it('asks the customer to scan the QR code on site when the scan window expired', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: makeCard(),
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        }),
      'POST /api/public/loyalty/AB12CD/credit': () =>
        jsonResponse(
          {
            success: false,
            message: 'Scan the QR code at the venue to add a stamp.',
            details: { reason: 'scan_required' },
          },
          403,
        ),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Bonjour Amine' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un tampon' }));

    expect(
      await screen.findByText('Scannez le QR code sur place pour ajouter un tampon.'),
    ).toBeInTheDocument();
  });

  it('shows a notice while the welcome stamp is pending verification', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: makeCard({ balance: 0, stampsRemaining: 8, lifetimeStamps: 0, welcomeStampPending: true }),
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        }),
    });
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Bonjour Amine' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Votre tampon de bienvenue sera ajouté lors de votre prochaine visite ou après vérification de votre numéro.',
      ),
    ).toBeInTheDocument();
  });

  it('shows the period-limit notice and disables earning on a period_limit 409', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    const before = makeCard({ balance: 3, stampsRemaining: 5, lifetimeStamps: 3 });
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: before,
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        }),
      'POST /api/public/loyalty/AB12CD/credit': () =>
        jsonResponse(
          {
            success: false,
            message: 'The stamp limit for this period has been reached.',
            details: { reason: 'period_limit', nextCreditAt: '2027-01-05T09:00:00.000Z' },
          },
          409,
        ),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Bonjour Amine' });
    await user.click(screen.getByRole('button', { name: 'Ajouter un tampon' }));

    expect(await screen.findByText('Limite atteinte pour cette période')).toBeInTheDocument();
    expect(screen.getByText(/Prochain tampon possible le/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ajouter un tampon' })).toBeDisabled();
  });

  it('shows handover instructions on a reward-ready card without generating a code', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    const rewardExpiresAt = new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString();
    const ready = makeCard({
      balance: 8,
      stampsRemaining: 0,
      lifetimeStamps: 8,
      status: 'reward_ready',
      rewardReady: true,
      rewardExpiresAt,
    });
    const { requests } = installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: ready,
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        }),
    });
    renderPage();

    await screen.findByRole('heading', { name: 'Votre récompense est prête !' });
    expect(screen.getByText('Une boisson offerte')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Le commerçant valide la remise depuis son espace. Votre carte repart ensuite automatiquement à 0 tampon.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Afficher mon code' })).not.toBeInTheDocument();
    expect(requests.some((request) => request.path.endsWith('/redemption'))).toBe(false);
  });

  it('refreshes the card when returning to the tab after the merchant hands over the reward', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'tok');
    const rewardExpiresAt = new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString();
    const ready = makeCard({
      balance: 8,
      stampsRemaining: 0,
      lifetimeStamps: 8,
      status: 'reward_ready',
      rewardReady: true,
      rewardExpiresAt,
    });
    const reset = makeCard({
      balance: 0,
      stampsRemaining: 8,
      lifetimeStamps: 8,
      status: 'active',
      rewardReady: false,
    });
    let cardCalls = 0;
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () => {
        cardCalls += 1;
        return jsonResponse({
          success: true,
          card: cardCalls === 1 ? ready : reset,
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        });
      },
    });
    renderPage();

    await screen.findByRole('heading', { name: 'Votre récompense est prête !' });
    fireEvent.focus(window);

    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Votre récompense est prête !' })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText('0 / 8 tampons')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ajouter un tampon' })).toBeInTheDocument();
    expect(cardCalls).toBeGreaterThanOrEqual(2);
  });

  it('sets RTL and Arabic copy for ?lang=ar-TN, and switches back to French', async () => {
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
    });
    renderPage('/l/AB12CD?lang=ar-TN');

    const page = screen.getByTestId('loyalty-public-page');
    expect(page).toHaveAttribute('dir', 'rtl');
    expect(page).toHaveAttribute('lang', 'ar-TN');
    expect(
      await screen.findByRole('heading', { name: /انضم إلى/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'احصل على بطاقتي' })).toBeInTheDocument();
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ar-TN');

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Français' }));
    expect(page).toHaveAttribute('dir', 'ltr');
    expect(page).toHaveAttribute('lang', 'fr');
    expect(screen.getByRole('button', { name: 'Obtenir ma carte' })).toBeInTheDocument();
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('fr');
  });

  it('detects an Arabic browser locale and renders RTL without a lang param', async () => {
    Object.defineProperty(window.navigator, 'language', {
      configurable: true,
      value: 'ar-TN',
    });
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
    });
    renderPage();

    const page = screen.getByTestId('loyalty-public-page');
    expect(page).toHaveAttribute('dir', 'rtl');
    expect(
      await screen.findByRole('heading', { name: /انضم إلى/ }),
    ).toBeInTheDocument();
  });

  it('asks for confirmation before switching customer and clears the stored token', async () => {
    window.localStorage.setItem(tokenStorageKey('AB12CD'), 'stored-token');
    installFetch({
      'GET /api/public/loyalty/AB12CD': configHandler,
      'GET /api/public/loyalty/AB12CD/card': () =>
        jsonResponse({
          success: true,
          card: makeCard(),
          program: PROGRAM,
          business: BUSINESS,
          qr: QR,
          turnstileSiteKey: null,
        }),
    });
    renderPage();
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: 'Bonjour Amine' });
    await user.click(screen.getByRole('button', { name: "Ce n'est pas vous ?" }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Changer de carte ?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Changer de carte' }));

    expect(await screen.findByRole('button', { name: 'Obtenir ma carte' })).toBeInTheDocument();
    expect(window.localStorage.getItem(tokenStorageKey('AB12CD'))).toBeNull();
  });
});
