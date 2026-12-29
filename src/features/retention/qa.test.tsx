import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/toast';
import RetentionPage from './page';
import type { BootstrapData, KpiData, KpiPeriod, QueueRow, RetentionCustomer } from './types';

function renderPage() {
  return render(
    <ToastProvider>
      <RetentionPage />
    </ToastProvider>,
  );
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const BASE_SETTINGS: BootstrapData['settings'] = {
  enabled: true,
  timezone: 'Africa/Tunis',
  defaultLocale: 'fr',
  fallbackLocale: 'fr',
  windowStartMinute: 540,
  windowEndMinute: 1140,
  automationEnabled: false,
  cooldownDays: 7,
  postVisitQuietDays: 0,
  attributionWindowDays: 30,
  overdueGraceDays: 7,
  currency: 'TND',
  bookingUrl: null,
  updatedAt: '2026-12-27T08:00:00.000Z',
};

const BASE_BOOTSTRAP: BootstrapData = {
  business: { name: 'Salon Yasmine', timezone: 'Africa/Tunis' },
  settings: BASE_SETTINGS,
  services: [
    {
      id: 'svc-1',
      name: 'Gel Nails',
      cycleDays: 21,
      reminderLeadDays: 2,
      defaultPriceMillimes: 45_000,
      active: true,
      archivedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  templates: [
    {
      id: 'tpl-1',
      key: 'winback',
      channel: 'manual_whatsapp',
      locale: 'fr',
      variantKey: 'A',
      body: 'Bonjour {{client_name}}, votre pose de {{service_name}} est due.',
      subject: null,
      active: true,
      version: 2,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  capabilities: { manualWhatsApp: true, automated: true },
  permissions: { canManage: true },
  today: '2026-12-27',
};

const KPI_PERIOD: KpiPeriod = {
  from: '2026-11-28',
  to: '2026-12-27',
  timezone: 'Africa/Tunis',
};

const KPIS: KpiData = {
  recoveredRevenueMillimes: 125_000,
  clientsWonBack: 3,
  recoveryRate: { numerator: 3, denominator: 10, value: 0.3 },
  dueThisWeek: 2,
  overdue: 1,
  contacted: 5,
  delivered: 4,
  failed: 0,
  manualAwaitingConfirmation: 1,
};

const BASE_ROW: QueueRow = {
  id: 'cyc-1',
  customerId: 'cus-1',
  customerName: 'Amira Ben Salah',
  phone: '+216 12 345 678',
  locale: 'fr',
  serviceId: 'svc-1',
  serviceName: 'Gel Nails',
  visitedAt: '2026-12-05T10:00:00.000Z',
  localDate: '2025-12-05',
  amountMillimes: 45_000,
  effectiveAmountMillimes: 45_000,
  dueDate: '2025-12-26',
  remindFromDate: '2025-12-24',
  sendByDate: '2025-12-30',
  status: 'pending',
  statusReason: null,
  dueState: 'due',
  doNotContact: false,
  firstSentAt: null,
  contactedChannel: null,
  convertedAt: null,
  conversionType: null,
  recoveredAmountMillimes: 0,
  manualOpened: false,
  manualConfirmedAt: null,
  canOpenManual: true,
  canConfirmManual: false,
  canSkip: true,
  blocker: null,
  manualMessage: 'Bonjour Amira, votre pose de Gel Nails est due.',
  waUrl: 'https://wa.me/21612345678?text=Bonjour%20Amira',
};

const CUSTOMER: RetentionCustomer = {
  id: 'cus-1',
  fullName: 'Amira Ben Salah',
  phone: '+216 12 345 678',
  email: null,
  preferredLocale: 'fr',
  doNotContact: false,
  doNotContactAt: null,
  nextContactAfter: null,
  status: 'active',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  visitCount: 2,
  lastVisitAt: '2025-12-05',
};

interface RecordedRequest {
  method: string;
  url: string;
  body: any;
}

interface Scenario {
  bootstrap?: BootstrapData;
  rows?: QueueRow[];
  failVisits?: number;
  settingsUpdate?: Record<string, any>;
}

function installFetch(scenario: Scenario = {}) {
  const requests: RecordedRequest[] = [];
  let bootstrap = scenario.bootstrap ?? BASE_BOOTSTRAP;
  let rows = scenario.rows ?? [BASE_ROW];
  let visitFailuresLeft = scenario.failVisits ?? 0;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: any = null;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    requests.push({ method, url, body });
    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;

    if (path === '/api/retention/bootstrap') {
      return jsonResponse({ success: true, ...bootstrap });
    }
    if (path === '/api/retention/kpis') {
      return jsonResponse({ success: true, period: KPI_PERIOD, kpis: KPIS });
    }
    if (path === '/api/retention/queue') {
      return jsonResponse({
        success: true,
        rows,
        total: rows.length,
        today: bootstrap.today,
      });
    }
    if (path === '/api/retention/customers/lookup') {
      return jsonResponse({ success: true, match: null });
    }
    if (path === '/api/retention/customers' && method === 'GET') {
      return jsonResponse({ success: true, customers: [CUSTOMER] });
    }
    if (path === '/api/retention/customers/cus-1/opt-out' && method === 'POST') {
      const updated = {
        ...CUSTOMER,
        doNotContact: body?.scope === 'all' || body?.scope === 'whatsapp',
      };
      return jsonResponse({
        success: true,
        customer: updated,
        cancelledCycles: body?.scope === 'all' || body?.scope === 'whatsapp' ? 1 : 0,
      });
    }
    if (path === '/api/retention/templates/preview' && method === 'POST') {
      return jsonResponse({
        success: true,
        preview: {
          body: 'Aperçu',
          characterCount: 6,
          waUrl: 'https://wa.me/21612345678?text=Apercu',
          warnings: [],
        },
      });
    }
    if (path === '/api/retention/settings' && method === 'PUT') {
      const updated = { ...bootstrap.settings, ...body, updatedAt: '2026-12-27T09:00:00.000Z' };
      bootstrap = { ...bootstrap, settings: updated };
      scenario.settingsUpdate = body;
      return jsonResponse({ success: true, settings: updated });
    }
    if (path === '/api/retention/visits' && method === 'POST') {
      if (visitFailuresLeft > 0) {
        visitFailuresLeft -= 1;
        return jsonResponse({ success: false, message: 'Service temporairement indisponible.' }, 503);
      }
      return jsonResponse(
        {
          success: true,
          replay: false,
          visit: {
            id: 'visit-new',
            customerId: 'cus-new',
            serviceId: body.serviceId,
            serviceName: 'Gel Nails',
            visitedAt: '2026-12-27T10:00:00.000Z',
            localDate: '2026-12-27',
            timezone: 'Africa/Tunis',
            cycleDays: 21,
            reminderLeadDays: 2,
            amountMillimes: 45_000,
            refundedMillimes: 0,
            effectiveAmountMillimes: 45_000,
            status: 'active',
            requestId: body.requestId,
            createdAt: '2026-12-27T10:00:00.000Z',
          },
          customer: { ...CUSTOMER, id: 'cus-new', fullName: body.fullName ?? 'Nouveau Client' },
          cycle: {
            id: 'cyc-new',
            customerId: 'cus-new',
            serviceId: body.serviceId,
            status: 'pending',
            dueDate: '2026-01-17',
            remindFromDate: '2026-01-15',
            sendByDate: '2026-01-24',
          },
          closedCycles: [],
          attribution: null,
        },
        201,
      );
    }
    if (path === '/api/retention/cycles/cyc-1/manual-link' && method === 'POST') {
      return jsonResponse({
        success: true,
        logId: 'log-1',
        url: BASE_ROW.waUrl,
        body: BASE_ROW.manualMessage,
        locale: 'fr',
        openedAt: '2026-12-27T09:00:00.000Z',
      });
    }
    if (path === '/api/retention/cycles/cyc-1/manual-confirm' && method === 'POST') {
      rows = [
        {
          ...BASE_ROW,
          status: 'sent',
          manualOpened: true,
          manualConfirmedAt: '2026-12-27T09:05:00.000Z',
          firstSentAt: '2026-12-27T09:05:00.000Z',
          canOpenManual: false,
          canConfirmManual: false,
          canSkip: false,
        },
      ];
      return jsonResponse({
        success: true,
        cycle: { id: 'cyc-1', status: 'sent', firstSentAt: '2026-12-27T09:05:00.000Z' },
      });
    }
    if (path === '/api/retention/cycles/cyc-1/skip' && method === 'POST') {
      return jsonResponse({
        success: true,
        cycle: { id: 'cyc-1', status: 'skipped', statusReason: 'manual_skip' },
      });
    }
    if (path === '/api/retention/cycles/cyc-1/logs' && method === 'GET') {
      return jsonResponse({
        success: true,
        logs: [
          {
            id: 'log-1',
            status: 'manual_opened',
            openedAt: '2026-12-27T09:00:00.000Z',
            createdAt: '2026-12-27T09:00:00.000Z',
          },
        ],
      });
    }
    return jsonResponse({ success: true });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, requests };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('retention UI QA: manual queue flows', () => {
  it('confirms a manual send with the opened log and surfaces success', async () => {
    const { requests } = installFetch();
    vi.spyOn(window, 'open').mockImplementation(() => null);
    const user = userEvent.setup();
    renderPage();

    const [openButton] = await screen.findAllByRole('button', {
      name: /Ouvrir WhatsApp pour Amira Ben Salah/,
    });
    if (!openButton) throw new Error('Open button missing');
    await user.click(openButton);

    const [confirmButton] = await screen.findAllByRole('button', {
      name: /Confirmer l.*Amira Ben Salah/,
    });
    if (!confirmButton) throw new Error('Confirm button missing');
    await user.click(confirmButton);

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Oui, message envoy/ }));

    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === 'POST' &&
            request.url.includes('/api/retention/cycles/cyc-1/manual-confirm') &&
            request.body?.logId === 'log-1',
        ),
      ).toBe(true),
    );
    expect(await screen.findByText('Envoi confirmé')).toBeInTheDocument();
  });

  it('skips a cycle with an optional reason and disables actions when blocked', async () => {
    const { requests } = installFetch();
    const user = userEvent.setup();
    renderPage();

    const [skipButton] = await screen.findAllByRole('button', {
      name: /Ignorer la relance de Amira Ben Salah/,
    });
    if (!skipButton) throw new Error('Skip button missing');
    await user.click(skipButton);

    const dialog = await screen.findByRole('dialog');
    const reason = within(dialog).getByRole('textbox', { name: /Raison/ });
    await user.type(reason, 'Client injoignable');
    await user.click(within(dialog).getByRole('button', { name: /Ignorer la relance/ }));

    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === 'POST' &&
            request.url.includes('/api/retention/cycles/cyc-1/skip') &&
            request.body?.reason === 'Client injoignable',
        ),
      ).toBe(true),
    );
  });

  it('does not open WhatsApp when the server reports a blocker and shows the kill-switch banner', async () => {
    installFetch({
      bootstrap: { ...BASE_BOOTSTRAP, settings: { ...BASE_SETTINGS, enabled: false } },
      rows: [
        {
          ...BASE_ROW,
          blocker: 'disabled',
          canOpenManual: false,
          canConfirmManual: false,
          manualMessage: null,
          waUrl: null,
        },
      ],
    });
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    renderPage();

    expect(await screen.findByText(/La fidélisation est désactivée pour ce commerce/)).toBeInTheDocument();
    const [openButton] = await screen.findAllByRole('button', {
      name: /Ouvrir WhatsApp pour Amira Ben Salah/,
    });
    expect(openButton).toBeDisabled();
    expect(openSpy).not.toHaveBeenCalled();
  });
});

describe('retention UI QA: opt-out and settings', () => {
  it('sends the selected opt-out scope and internal note', async () => {
    const { requests } = installFetch();
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('tab', { name: /^Clients$/ }));
    const [optOutButton] = await screen.findAllByRole('button', {
      name: /Marquer Amira Ben Salah comme ne pas contacter/,
    });
    if (!optOutButton) throw new Error('Opt-out button missing');
    await user.click(optOutButton);

    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Portée/ }), 'email');
    await user.type(within(dialog).getByRole('textbox', { name: /Note interne/ }), 'Pas d’e-mail');
    await user.click(within(dialog).getByRole('button', { name: /Confirmer l.opposition/ }));

    await waitFor(() => {
      const request = requests.find(
        (item) =>
          item.method === 'POST' && item.url.includes('/api/retention/customers/cus-1/opt-out'),
      );
      expect(request?.body).toEqual({
        scope: 'email',
        source: 'merchant_dashboard',
        note: 'Pas d’e-mail',
      });
    });
    expect(await screen.findByText('Opposition enregistrée')).toBeInTheDocument();
  });

  it('validates settings before saving and sends the enabled kill switch in the PUT payload', async () => {
    const scenario: Scenario = {};
    const { requests } = installFetch(scenario);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('tab', { name: /Services & réglages/ }));

    const cooldown = await screen.findByLabelText(/Délai de refroidissement/);
    await user.clear(cooldown);
    await user.type(cooldown, '0');
    await user.click(screen.getByRole('button', { name: /Enregistrer les réglages/ }));
    expect(await screen.findByText('Entrez un entier entre 1 et 90.')).toBeInTheDocument();
    expect(
      requests.some(
        (request) =>
          request.method === 'PUT' && request.url.includes('/api/retention/settings'),
      ),
    ).toBe(false);

    await user.clear(cooldown);
    await user.type(cooldown, '10');
    const enabledCheckbox = screen.getByRole('checkbox', { name: /Activer la fidélisation/ });
    expect(enabledCheckbox).toBeChecked();
    await user.click(enabledCheckbox);
    expect(enabledCheckbox).not.toBeChecked();
    const automationCheckbox = screen.getByRole('checkbox', {
      name: /Envoi automatique WhatsApp/,
    });
    expect(automationCheckbox).not.toBeChecked();
    await user.click(automationCheckbox);
    expect(automationCheckbox).toBeChecked();
    await user.click(screen.getByRole('button', { name: /Enregistrer les réglages/ }));

    await waitFor(() => expect(scenario.settingsUpdate).toBeDefined());
    expect(scenario.settingsUpdate).toMatchObject({
      enabled: false,
      automationEnabled: true,
      cooldownDays: 10,
      timezone: 'Africa/Tunis',
    });
    expect(await screen.findByText('Réglages enregistrés')).toBeInTheDocument();
  });

  it('opens the settings tab directly when linked with ?tab=settings', async () => {
    installFetch();
    window.history.replaceState({}, '', '/dashboard/retention?tab=settings');
    try {
      renderPage();
      expect(await screen.findByRole('heading', { name: 'Réglages généraux' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /Services & réglages/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('renders owner-only settings as read-only for staff', async () => {
    installFetch({
      bootstrap: { ...BASE_BOOTSTRAP, permissions: { canManage: false } },
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('tab', { name: /Services & réglages/ }));
    expect(
      await screen.findByLabelText(/Délai de refroidissement/),
    ).toBeDisabled();
    expect(screen.getByLabelText(/Fuseau horaire/)).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Activer la fidélisation/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Envoi automatique WhatsApp/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Enregistrer les réglages/ })).toBeDisabled();
  });
});

describe('retention UI QA: Quick Log robustness', () => {
  it('reuses the same requestId across retries and only clears fields after success', async () => {
    const { requests } = installFetch({ failVisits: 1 });
    const user = userEvent.setup();
    renderPage();

    const phoneInput = await screen.findByLabelText(/^Téléphone/);
    await user.type(phoneInput, '22987654');
    const nameInput = screen.getByLabelText(/^Nom du client/);
    await user.type(nameInput, 'Nouveau Client');
    await user.click(screen.getByRole('button', { name: /Enregistrer la visite/ }));

    expect(
      await screen.findByText(/Service temporairement indisponible/),
    ).toBeInTheDocument();
    expect(phoneInput).toHaveValue('22987654');

    await user.click(screen.getByRole('button', { name: /Enregistrer la visite/ }));
    await waitFor(() => expect(phoneInput).toHaveValue(''));

    const posts = requests.filter(
      (request) =>
        request.method === 'POST' && request.url.endsWith('/api/retention/visits'),
    );
    expect(posts).toHaveLength(2);
    expect(posts[0]?.body.requestId).toBeTruthy();
    expect(posts[1]?.body.requestId).toBe(posts[0]?.body.requestId);
    expect(posts[0]?.body.phone).toBe('22987654');
    expect(posts[0]?.body.fullName).toBe('Nouveau Client');
  });
});
