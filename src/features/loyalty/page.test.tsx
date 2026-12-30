import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LoyaltyPage from './page';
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
  permissions: { canManage: true },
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
  cardStatus: 'reward_ready',
  codeActive: true,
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LoyaltyPage', () => {
  it('loads the program, KPIs and tabs and shows the inactive banner when needed', async () => {
    installFetch({
      'GET /api/loyalty/program': () =>
        jsonResponse({
          success: true,
          ...PROGRAM_RESPONSE,
          program: { ...PROGRAM, active: false },
        }),
    });
    render(<LoyaltyPage />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Carte de fidélité' }),
    ).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Tampons distribués')).toBeInTheDocument();
    expect(screen.getByText('128')).toBeInTheDocument();
    expect(screen.getByText('6 membre(s) récompensé(s)')).toBeInTheDocument();
    expect(screen.getByText(/Le programme de fidélité est inactif/)).toBeInTheDocument();

    expect(screen.getByRole('tab', { name: /Programme/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /QR & Affiches/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Cartes/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Récompenses/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Modèles/ })).toBeInTheDocument();
    expect(screen.getByLabelText(/Nom du programme/)).toHaveValue(PROGRAM.name);
    expect(screen.queryByText('Accès en lecture seule')).not.toBeInTheDocument();
  });

  it('validates a reward code from the rewards tab and refreshes the list', async () => {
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
    render(<LoyaltyPage />);
    const user = userEvent.setup();

    await screen.findByRole('heading', { level: 1, name: 'Carte de fidélité' });
    await user.click(screen.getByRole('tab', { name: /Récompenses/ }));

    expect(await screen.findByText('Codes en attente')).toBeInTheDocument();
    expect(screen.getByText('Amine')).toBeInTheDocument();
    expect(screen.getByText('••••••78')).toBeInTheDocument();

    const codeInput = screen.getByLabelText(/Code de récompense/);
    await user.type(codeInput, 'ab12cd34');
    await user.click(screen.getByRole('button', { name: /Valider le code/ }));

    expect(
      await screen.findByText(/Récompense « Une boisson offerte » validée pour Amine/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Nouveau solde : 0 \/ 8 tampons/)).toBeInTheDocument();
    const validateRequest = requests.find(
      (request) =>
        request.method === 'POST' && request.url === '/api/loyalty/redemptions/validate',
    );
    expect(validateRequest?.body).toEqual({ code: 'ab12cd34' });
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
    render(<LoyaltyPage />);
    const user = userEvent.setup();

    await screen.findByRole('heading', { level: 1, name: 'Carte de fidélité' });
    await user.click(screen.getByRole('tab', { name: /Modèles/ }));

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

  it('switches to a read-only template editor for non-owners', async () => {
    installFetch({
      'GET /api/loyalty/program': () =>
        jsonResponse({
          success: true,
          ...PROGRAM_RESPONSE,
          permissions: { canManage: false },
        }),
    });
    render(<LoyaltyPage />);
    const user = userEvent.setup();

    await screen.findByRole('heading', { level: 1, name: 'Carte de fidélité' });
    expect(screen.getByText('Accès en lecture seule')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Modèles/ }));
    expect(
      await screen.findByText(/Seul le propriétaire du compte peut modifier les modèles/),
    ).toBeInTheDocument();
    const textarea = await screen.findByLabelText(/Texte du modèle de message/);
    await waitFor(() => expect(textarea).toHaveValue(TEMPLATE.body));
    expect(textarea).toBeDisabled();
    expect(screen.getByRole('button', { name: /Enregistrer le modèle/ })).toBeDisabled();
  });
});
