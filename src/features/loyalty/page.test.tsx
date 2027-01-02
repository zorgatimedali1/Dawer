import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoyaltyOverviewPage from '@/app/dashboard/loyalty/page';
import LoyaltyCardsPage from '@/app/dashboard/loyalty/cards/page';
import LoyaltyRewardsPage from '@/app/dashboard/loyalty/rewards/page';
import LoyaltyQrPage from '@/app/dashboard/loyalty/qr/page';
import LoyaltyTemplatesPage from '@/app/dashboard/loyalty/templates/page';
import LoyaltyAnalyticsPage from '@/app/dashboard/loyalty/analytics/page';
import LoyaltySettingsPage from '@/app/dashboard/loyalty/settings/page';
import LoyaltyWorkspaceLayout from '@/app/dashboard/loyalty/layout';
import { invalidateCachedResource } from '@/hooks/useCachedResource';
import type {
  DesignData,
  LoyaltyCard,
  LoyaltyKpis,
  LoyaltyProgram,
  LoyaltyTemplate,
  ProgramResponse,
  QrCodeItem,
  RedemptionListItem,
  RedemptionValidateResult,
  TemplatePreview,
} from './types';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const PROGRAM: LoyaltyProgram = {
  exists: true,
  name: 'Carte fidélité Salon Yasmine',
  description: 'Cumulez des tampons à chaque visite.',
  mode: 'stamps',
  targetStamps: 8,
  welcomeStamp: true,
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
  retentionServiceId: null,
  active: true,
  updatedAt: '2026-12-20T09:00:00.000Z',
};

const PROGRAM_RESPONSE: ProgramResponse = {
  program: PROGRAM,
  business: { name: 'Salon Yasmine', logo: null, timezone: 'Africa/Tunis' },
  services: [{ id: 'svc-1', name: 'Gel Nails', active: true }],
  permissions: { canManage: true, canAdjustCards: true },
};

const DESIGN: DesignData = {
  themes: [
    {
      key: 'classic',
      label: 'Classic',
      description: 'Teal and warm gold.',
      primaryColor: '#0F766E',
      accentColor: '#F59E0B',
      background: '#F0FDFA',
      textColor: '#134E4A',
      mutedColor: '#5F8F8A',
      defaultStampIcon: 'star',
    },
  ],
  stampIcons: ['star'],
  posterTemplates: [
    { key: 'counter_standee_a5', label: 'Chevalet comptoir A5', width: 148, height: 210, unit: 'mm' },
  ],
  locales: ['fr', 'ar-TN', 'en'],
};

const KPIS: LoyaltyKpis = {
  totalCards: 12,
  activeCards: 10,
  rewardReadyCards: 2,
  lifetimeStamps: 128,
  totalRedemptions: 5,
  pendingRedemptions: 1,
  rewardsUnlocked: 6,
  rewardsExpired: 0,
  rewardsCancelled: 0,
  joinEvents: 12,
  earnEvents: 116,
  scanCount: 40,
  joinCount: 12,
  rewardedMembers: 6,
  redemptionRate: 83,
};

const QR: QrCodeItem = {
  id: 'qr-1',
  publicCode: 'AB12CD34EF',
  label: 'Comptoir',
  location: 'Tunis',
  latitude: null,
  longitude: null,
  radiusM: 150,
  active: true,
  scanCount: 12,
  joinCount: 4,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
};

const CARD: LoyaltyCard = {
  id: 'card-1',
  firstName: 'Amine',
  fullName: 'Amine Ben Salah',
  phone: '+21622345678',
  preferredLocale: 'fr',
  customerId: 'cus-1',
  balance: 8,
  targetStamps: 8,
  lifetimeStamps: 8,
  status: 'reward_ready',
  rewardReady: true,
  rewardUnlockedAt: '2026-12-28T10:00:00.000Z',
  rewardExpiresAt: '2027-01-27T10:00:00.000Z',
  lastCreditAt: '2026-12-28T10:00:00.000Z',
  lastScanAt: '2026-12-28T10:00:00.000Z',
  nextCreditAt: null,
  stampsRemaining: 0,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-28T10:00:00.000Z',
};

const REDEMPTION: RedemptionListItem = {
  id: 'red-1',
  rewardTitle: 'Une boisson offerte',
  status: 'issued',
  issuedAt: '2026-12-28T10:00:00.000Z',
  codeExpiresAt: new Date(Date.now() + 9 * 60 * 1000).toISOString(),
  expiresAt: '2027-01-27T10:00:00.000Z',
  redeemedAt: null,
  createdAt: '2026-12-28T10:00:00.000Z',
  cardId: 'card-1',
  customerFirstName: 'Amine',
  customerPhoneMasked: '••••••78',
  cardBalance: 8,
  cardTargetStamps: 8,
  cardStatus: 'reward_ready',
  codeActive: true,
  pendingSource: 'card',
};

const TEMPLATE: LoyaltyTemplate = {
  id: 'tpl-1',
  key: 'loyalty_welcome',
  channel: 'manual_whatsapp',
  locale: 'fr',
  variantKey: 'A',
  body: 'Bonjour {{client_name}}, votre carte {{program_name}} est active.',
  subject: null,
  providerTemplateName: 'loyalty_welcome',
  providerTemplateLocale: 'fr',
  providerVariables: ['client_name', 'program_name'],
  active: true,
  version: 2,
  updatedAt: '2026-12-20T09:00:00.000Z',
};

interface RecordedRequest {
  method: string;
  url: string;
  body: Record<string, unknown> | null;
}

type Handler = (request: {
  method: string;
  url: URL;
  body: Record<string, unknown> | null;
}) => Response | Promise<Response>;

function installFetch(overrides: Record<string, Handler> = {}) {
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
    requests.push({ method, url: urlString, body });
    const key = `${method} ${url.pathname}`;
    const override = overrides[key];
    if (override) return await override({ method, url, body });
    if (key === 'GET /api/loyalty/program') {
      return jsonResponse({ success: true, ...PROGRAM_RESPONSE });
    }
    if (key === 'GET /api/loyalty/design') {
      return jsonResponse({ success: true, ...DESIGN });
    }
    if (key === 'GET /api/loyalty/kpis') {
      return jsonResponse({ success: true, kpis: KPIS });
    }
    if (key === 'GET /api/loyalty/qr') {
      return jsonResponse({ success: true, qrCodes: [QR] });
    }
    if (key === 'GET /api/loyalty/poster/photo') {
      return jsonResponse({ success: true, photo: null });
    }
    if (key === 'GET /api/loyalty/cards') {
      return jsonResponse({ success: true, cards: [CARD] });
    }
    if (key === 'GET /api/loyalty/redemptions') {
      return jsonResponse({ success: true, now: new Date().toISOString(), redemptions: [REDEMPTION] });
    }
    if (key === 'GET /api/loyalty/templates') {
      return jsonResponse({ success: true, templates: [TEMPLATE] });
    }
    return jsonResponse({ success: false, message: `No mock for ${key}` }, 500);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, requests };
}

function renderLoyalty(path = '/dashboard/loyalty') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/dashboard/loyalty" element={<LoyaltyWorkspaceLayout />}>
          <Route index element={<LoyaltyOverviewPage />} />
          <Route path="cards" element={<LoyaltyCardsPage />} />
          <Route path="rewards" element={<LoyaltyRewardsPage />} />
          <Route path="qr" element={<LoyaltyQrPage />} />
          <Route path="templates" element={<LoyaltyTemplatesPage />} />
          <Route path="analytics" element={<LoyaltyAnalyticsPage />} />
          <Route path="settings" element={<LoyaltySettingsPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  invalidateCachedResource();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  invalidateCachedResource();
});

describe('Loyalty workspace', () => {
  it('loads the program, KPIs and quick links and shows the inactive banner when needed', async () => {
    installFetch({
      'GET /api/loyalty/program': () =>
        jsonResponse({
          success: true,
          ...PROGRAM_RESPONSE,
          program: { ...PROGRAM, active: false },
        }),
    });
    renderLoyalty();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Carte de fidélité' }),
    ).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Tampons distribués')).toBeInTheDocument();
    expect(screen.getByText('128')).toBeInTheDocument();
    expect(screen.getByText('6 membre(s) récompensé(s)')).toBeInTheDocument();
    expect(screen.getByText(/Le programme de fidélité est inactif/)).toBeInTheDocument();

    expect(screen.getByRole('link', { name: /Cartes clients/ })).toHaveAttribute(
      'href',
      '/dashboard/loyalty/cards',
    );
    expect(screen.getByRole('link', { name: /Validation des récompenses/ })).toHaveAttribute(
      'href',
      '/dashboard/loyalty/rewards',
    );
    expect(screen.getByRole('link', { name: /Points de scan/ })).toHaveAttribute(
      'href',
      '/dashboard/loyalty/qr',
    );
    expect(screen.getByRole('link', { name: /Modèles de messages/ })).toHaveAttribute(
      'href',
      '/dashboard/loyalty/templates',
    );
    expect(screen.getByRole('link', { name: /Analytique fidélité/ })).toHaveAttribute(
      'href',
      '/dashboard/loyalty/analytics',
    );
    expect(screen.getByRole('link', { name: /Programme de fidélité/ })).toHaveAttribute(
      'href',
      '/dashboard/loyalty/settings',
    );
    expect(screen.queryByText('Accès en lecture seule')).not.toBeInTheDocument();
  });

  it('shows a dedicated unavailable state when the operator disabled the loyalty card', async () => {
    installFetch({
      'GET /api/loyalty/program': () =>
        jsonResponse(
          {
            success: false,
            message: 'The loyalty card is currently disabled by the platform administrator.',
          },
          403,
        ),
    });
    renderLoyalty();

    expect(
      await screen.findByText('Carte de fidélité indisponible'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/La carte de fidélité est désactivée pour ce compte/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument();
  });

  it('redirects legacy ?tab= links to the matching workspace page', async () => {
    installFetch();
    renderLoyalty('/dashboard/loyalty?tab=rewards');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Validation des récompenses' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Récompenses à remettre')).toBeInTheDocument();
  });

  it('hands over a reward from the pending list with confirmation and refreshes', async () => {
    let redemptionCalls = 0;
    const result: RedemptionValidateResult = {
      redemption: {
        id: 'red-1',
        rewardTitle: 'Une boisson offerte',
        status: 'redeemed',
        issuedAt: '2026-12-28T10:00:00.000Z',
        codeExpiresAt: '2026-12-28T10:09:00.000Z',
        expiresAt: '2027-01-27T10:00:00.000Z',
        redeemedAt: '2026-12-28T10:03:00.000Z',
        createdAt: '2026-12-28T10:00:00.000Z',
        active: false,
      },
      card: {
        id: 'card-1',
        firstName: 'Amine',
        balance: 0,
        targetStamps: 8,
        lifetimeStamps: 8,
        status: 'active',
        rewardReady: false,
        rewardUnlockedAt: null,
        rewardExpiresAt: null,
        lastCreditAt: '2026-12-28T10:00:00.000Z',
        lastScanAt: '2026-12-28T10:00:00.000Z',
        nextCreditAt: null,
        stampsRemaining: 8,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-28T10:03:00.000Z',
      },
    };
    const { requests } = installFetch({
      'GET /api/loyalty/redemptions': () => {
        redemptionCalls += 1;
        return jsonResponse({
          success: true,
          now: new Date().toISOString(),
          redemptions: [REDEMPTION],
        });
      },
      'POST /api/loyalty/redemptions/validate': () =>
        jsonResponse({ success: true, ...result }),
    });
    renderLoyalty('/dashboard/loyalty/rewards');
    const user = userEvent.setup();

    expect(await screen.findByText('Récompenses à remettre')).toBeInTheDocument();
    expect(screen.getByText('Amine')).toBeInTheDocument();
    expect(screen.getByText('••••••78')).toBeInTheDocument();
    expect(screen.getByText('8 / 8')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Remettre la récompense/ }));
    expect(
      await screen.findByRole('dialog', { name: 'Remettre la récompense ?' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirmer la remise' }));

    expect(
      await screen.findByText(/Récompense « Une boisson offerte » validée pour Amine/),
    ).toBeInTheDocument();
    const validateRequest = requests.find(
      (request) =>
        request.method === 'POST' && request.url === '/api/loyalty/redemptions/validate',
    );
    expect(validateRequest?.body).toEqual({ cardId: 'card-1' });
    await waitFor(() => expect(redemptionCalls).toBeGreaterThanOrEqual(2));
  });

  it('previews and saves a WhatsApp template with provider metadata', async () => {
    const updatedTemplate: LoyaltyTemplate = {
      ...TEMPLATE,
      body: 'Bonjour {{client_name}}, votre récompense {{reward_title}} est prête !',
      providerTemplateName: 'loyalty_ready_v2',
      providerTemplateLocale: 'fr_TN',
      providerVariables: ['client_name', 'reward_title'],
      version: 3,
    };
    const preview: TemplatePreview = {
      body: 'Bonjour Amira, votre récompense Une boisson offerte est prête !',
      characterCount: 62,
      waUrl: 'https://wa.me/21622123456?text=Apercu',
      warnings: [],
    };
    const { requests } = installFetch({
      'POST /api/loyalty/templates/preview': () =>
        jsonResponse({ success: true, preview }),
      'PUT /api/loyalty/templates/loyalty_welcome/fr': () =>
        jsonResponse({ success: true, template: updatedTemplate }),
    });
    renderLoyalty('/dashboard/loyalty/templates');
    const user = userEvent.setup();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Modèles de messages WhatsApp' }),
    ).toBeInTheDocument();

    const textarea = await screen.findByLabelText(/Texte du modèle de message/);
    await waitFor(() => expect(textarea).toHaveValue(TEMPLATE.body));

    const nextBody = 'Bonjour {{client_name}}, votre récompense {{reward_title}} est prête !';
    fireEvent.change(textarea, { target: { value: nextBody } });
    expect(textarea).toHaveValue(nextBody);
    await waitFor(() =>
      expect(screen.getByText('Modifications non enregistrées')).toBeInTheDocument(),
    );

    await user.click(screen.getByRole('button', { name: /Aperçu/ }));
    expect(
      await screen.findByText('Bonjour Amira, votre récompense Une boisson offerte est prête !'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ouvrir dans WhatsApp/ })).toHaveAttribute(
      'href',
      preview.waUrl,
    );
    const previewRequest = requests.find(
      (request) =>
        request.method === 'POST' && request.url === '/api/loyalty/templates/preview',
    );
    expect(previewRequest?.body).toMatchObject({
      body: nextBody,
      locale: 'fr',
    });

    const nameInput = screen.getByLabelText(/Nom du modèle Meta/);
    await user.clear(nameInput);
    await user.type(nameInput, 'loyalty_ready_v2');
    const localeInput = screen.getByLabelText(/Langue Meta/);
    await user.clear(localeInput);
    await user.type(localeInput, 'fr_TN');

    // Keep only client_name and reward_title allowed in the provider mapping.
    await user.click(screen.getByRole('checkbox', { name: /Nom du programme/ }));
    await user.click(screen.getByRole('checkbox', { name: /Titre de la récompense/ }));

    await user.click(screen.getByRole('button', { name: /Enregistrer le modèle/ }));

    expect(await screen.findByText('À jour')).toBeInTheDocument();
    const putRequest = requests.find(
      (request) => request.method === 'PUT' && request.url === '/api/loyalty/templates/loyalty_welcome/fr',
    );
    expect(putRequest?.body).toEqual({
      body: nextBody,
      providerTemplateName: 'loyalty_ready_v2',
      providerTemplateLocale: 'fr_TN',
      providerVariables: ['client_name', 'reward_title'],
    });
  });

  it('shows a read-only program and template editor for non-owners', async () => {
    installFetch({
      'GET /api/loyalty/program': () =>
        jsonResponse({
          success: true,
          ...PROGRAM_RESPONSE,
          permissions: { canManage: false, canAdjustCards: false },
        }),
    });
    renderLoyalty('/dashboard/loyalty/settings');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Programme de fidélité' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Accès en lecture seule')).toBeInTheDocument();
  });

  it('shows a read-only template editor for non-owners', async () => {
    installFetch({
      'GET /api/loyalty/program': () =>
        jsonResponse({
          success: true,
          ...PROGRAM_RESPONSE,
          permissions: { canManage: false, canAdjustCards: false },
        }),
    });
    renderLoyalty('/dashboard/loyalty/templates');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Modèles de messages WhatsApp' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Seul le propriétaire du compte peut modifier les modèles/),
    ).toBeInTheDocument();
    const textarea = await screen.findByLabelText(/Texte du modèle de message/);
    await waitFor(() => expect(textarea).toHaveValue(TEMPLATE.body));
    expect(textarea).toBeDisabled();
    expect(screen.getByRole('button', { name: /Enregistrer le modèle/ })).toBeDisabled();
  });

  it('renders the analytics page with detailed loyalty metrics', async () => {
    installFetch();
    renderLoyalty('/dashboard/loyalty/analytics');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Analytique fidélité' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Scans QR')).toBeInTheDocument();
    expect(screen.getByText('Taux de rédemption')).toBeInTheDocument();
    expect(screen.getByText('83%')).toBeInTheDocument();
  });

  it('hides stamp adjustments and reward cancellation from staff without card management rights', async () => {
    installFetch({
      'GET /api/loyalty/program': () =>
        jsonResponse({
          success: true,
          ...PROGRAM_RESPONSE,
          permissions: { canManage: false, canAdjustCards: false },
        }),
      'GET /api/loyalty/cards/card-1': () =>
        jsonResponse({
          success: true,
          card: CARD,
          events: [],
          redemptions: [],
        }),
    });
    renderLoyalty('/dashboard/loyalty/cards');
    const user = userEvent.setup();

    const detailButton = await screen.findByRole('button', { name: 'Voir la carte de Amine' });
    await user.click(detailButton);

    await screen.findByText('Historique des événements');
    expect(screen.queryByText('Ajuster les tampons')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Annuler la récompense' })).not.toBeInTheDocument();
  });

  it('shows stamp adjustments and reward cancellation to owners and managers', async () => {
    installFetch({
      'GET /api/loyalty/cards/card-1': () =>
        jsonResponse({
          success: true,
          card: CARD,
          events: [],
          redemptions: [],
        }),
    });
    renderLoyalty('/dashboard/loyalty/cards');
    const user = userEvent.setup();

    const detailButton = await screen.findByRole('button', { name: 'Voir la carte de Amine' });
    await user.click(detailButton);

    expect(await screen.findByText('Ajuster les tampons')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Annuler la récompense' })).toBeInTheDocument();
  });

  it('explains self-redemption refusal when validating a reward unlocked by the same user', async () => {
    installFetch({
      'POST /api/loyalty/redemptions/validate': () =>
        jsonResponse(
          {
            success: false,
            message:
              'A reward unlocked by your own adjustment must be validated by another owner or manager.',
            details: { reason: 'self_redemption' },
          },
          403,
        ),
    });
    renderLoyalty('/dashboard/loyalty/rewards');
    const user = userEvent.setup();

    await screen.findByText('Récompenses à remettre');
    await user.click(screen.getByRole('button', { name: /Remettre la récompense/ }));
    await user.click(await screen.findByRole('button', { name: 'Confirmer la remise' }));

    expect(
      await screen.findByText(
        'Cette récompense a été débloquée par votre propre ajustement : un autre propriétaire ou manager doit la valider.',
      ),
    ).toBeInTheDocument();
  });

  it('permanently deletes an inactive QR code only after confirmation', async () => {
    const inactiveQr: QrCodeItem = { ...QR, active: false, label: 'Ancien comptoir' };
    const { requests } = installFetch({
      'GET /api/loyalty/qr': () =>
        jsonResponse({ success: true, qrCodes: [inactiveQr] }),
      'DELETE /api/loyalty/qr/qr-1': () =>
        jsonResponse({ success: true, deleted: true, id: 'qr-1' }),
    });
    renderLoyalty('/dashboard/loyalty/qr');
    const user = userEvent.setup();

    expect(await screen.findByText('Ancien comptoir')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Supprimer' }));
    expect(
      await screen.findByRole('dialog', { name: 'Supprimer définitivement ce QR code ?' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Supprimer définitivement' }));

    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === 'DELETE' &&
            request.url === '/api/loyalty/qr/qr-1?permanent=true',
        ),
      ).toBe(true),
    );
    expect(await screen.findByText('Aucun QR code')).toBeInTheDocument();
  });

  it('loads and removes the saved poster photo from the poster studio', async () => {
    const { requests } = installFetch({
      'GET /api/loyalty/poster/photo': () =>
        jsonResponse({ success: true, photo: 'data:image/jpeg;base64,AAAA' }),
      'DELETE /api/loyalty/poster/photo': () =>
        jsonResponse({ success: true, photo: null }),
    });
    renderLoyalty('/dashboard/loyalty/qr');
    const user = userEvent.setup();

    expect(
      await screen.findByText('Photo de l’affiche (facultatif)'),
    ).toBeInTheDocument();
    const removeButton = await screen.findByRole('button', { name: 'Retirer la photo' });
    await user.click(removeButton);

    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === 'DELETE' && request.url === '/api/loyalty/poster/photo',
        ),
      ).toBe(true),
    );
    expect(await screen.findByRole('button', { name: 'Ajouter une photo' })).toBeInTheDocument();
  });

  it('captures the venue location and radius when creating and editing a QR code', async () => {
    const originalGeolocation = window.navigator.geolocation;
    Object.defineProperty(window.navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          success: (position: { coords: { latitude: number; longitude: number } }) => void,
        ) => success({ coords: { latitude: 36.8065123, longitude: 10.1815123 } }),
      },
    });
    try {
      const { requests } = installFetch({
        'POST /api/loyalty/qr': ({ body }) =>
          jsonResponse(
            {
              success: true,
              qr: {
                ...QR,
                id: 'qr-new',
                publicCode: 'NEWCODE123',
                latitude: body?.latitude ?? null,
                longitude: body?.longitude ?? null,
                radiusM: body?.radiusM ?? 150,
              },
            },
            201,
          ),
        'PATCH /api/loyalty/qr/qr-1': ({ body }) =>
          jsonResponse({
            success: true,
            qr: {
              ...QR,
              ...(body ?? {}),
            },
          }),
      });
      renderLoyalty('/dashboard/loyalty/qr');
      const user = userEvent.setup();

      expect(
        await screen.findByRole('heading', { level: 1, name: 'Points de scan (QR)' }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Utiliser ma position actuelle' }));
      expect(
        await screen.findByText('Position enregistrée : 36.80651, 10.18151'),
      ).toBeInTheDocument();

      const radiusInput = screen.getByLabelText('Rayon autorisé (m)');
      await user.clear(radiusInput);
      await user.type(radiusInput, '250');
      await user.click(screen.getByRole('button', { name: 'Créer le QR code' }));

      await waitFor(() =>
        expect(
          requests.some(
            (request) => request.method === 'POST' && request.url.endsWith('/api/loyalty/qr'),
          ),
        ).toBe(true),
      );
      const createRequest = requests.find(
        (request) => request.method === 'POST' && request.url.endsWith('/api/loyalty/qr'),
      );
      expect(createRequest?.body).toMatchObject({
        latitude: 36.806512,
        longitude: 10.181512,
        radiusM: 250,
      });

      // Editing an existing QR without coordinates attaches the venue too.
      const editButtons = await screen.findAllByRole('button', { name: 'Modifier' });
      await user.click(editButtons[editButtons.length - 1]!);
      const locateButtons = screen.getAllByRole('button', {
        name: 'Utiliser ma position actuelle',
      });
      await user.click(locateButtons[locateButtons.length - 1]!);
      expect(
        await screen.findByText('Position enregistrée : 36.80651, 10.18151'),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

      await waitFor(() =>
        expect(
          requests.some(
            (request) => request.method === 'PATCH' && request.url.endsWith('/api/loyalty/qr/qr-1'),
          ),
        ).toBe(true),
      );
      const patchRequest = requests.find(
        (request) => request.method === 'PATCH' && request.url.endsWith('/api/loyalty/qr/qr-1'),
      );
      expect(patchRequest?.body).toMatchObject({
        latitude: 36.806512,
        longitude: 10.181512,
        radiusM: 150,
      });
    } finally {
      Object.defineProperty(window.navigator, 'geolocation', {
        configurable: true,
        value: originalGeolocation,
      });
    }
  });
});
