import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RetentionPage from './page';
import type { BootstrapData, KpiData, KpiPeriod, QueueRow } from './types';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const BOOTSTRAP: BootstrapData = {
  business: { name: 'Salon Yasmine', timezone: 'Africa/Tunis' },
  settings: {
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
  },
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
  capabilities: { manualWhatsApp: true, automated: false },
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

const ROW: QueueRow = {
  id: 'cyc-1',
  customerId: 'cus-1',
  customerName: 'Amira Ben Salah',
  phone: '+216 12 345 678',
  locale: 'fr',
  serviceId: 'svc-1',
  serviceName: 'Gel Nails',
  visitedAt: '2026-12-05T10:00:00.000Z',
  localDate: '2026-12-05',
  amountMillimes: 45_000,
  effectiveAmountMillimes: 45_000,
  dueDate: '2026-12-26',
  remindFromDate: '2026-12-24',
  sendByDate: '2026-12-30',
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

const CUSTOMER = {
  id: 'cus-1',
  fullName: 'Amira Ben Salah',
  phone: '+216 12 345 678',
  email: null,
  preferredLocale: 'fr' as const,
  doNotContact: false,
  doNotContactAt: null,
  nextContactAfter: null,
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  visitCount: 2,
  lastVisitAt: '2026-12-05',
};

interface RecordedRequest {
  method: string;
  url: string;
  body: unknown;
}

function installFetch() {
  const requests: RecordedRequest[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    let body: unknown = null;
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
      return jsonResponse({ success: true, ...BOOTSTRAP });
    }
    if (path === '/api/retention/kpis') {
      return jsonResponse({ success: true, period: KPI_PERIOD, kpis: KPIS });
    }
    if (path === '/api/retention/queue') {
      return jsonResponse({ success: true, rows: [ROW], total: 1, today: '2026-12-27' });
    }
    if (path === '/api/retention/customers/lookup') {
      const phoneDigits = (parsed.searchParams.get('phone') ?? '').replace(/\D/g, '');
      const match = phoneDigits.endsWith('12345678') ? CUSTOMER : null;
      return jsonResponse({ success: true, match });
    }
    if (path === '/api/retention/cycles/cyc-1/manual-link') {
      return jsonResponse({
        success: true,
        logId: 'log-1',
        url: ROW.waUrl,
        body: ROW.manualMessage,
        locale: 'fr',
        openedAt: '2026-12-27T09:00:00.000Z',
      });
    }
    if (path === '/api/retention/cycles/cyc-1/logs') {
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

describe('RetentionPage', () => {
  it('renders KPIs, the quick log form and the pending queue', async () => {
    installFetch();
    render(<RetentionPage />);

    expect(screen.getByRole('heading', { name: 'Relances clients' })).toBeInTheDocument();
    expect(await screen.findByText('CA récupéré')).toBeInTheDocument();
    expect(screen.getAllByText(/^125\s*DT$/).length).toBeGreaterThan(0);
    expect(screen.getByText('Clients regagnés')).toBeInTheDocument();
    expect(screen.getAllByText('Amira Ben Salah').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /Ouvrir WhatsApp pour Amira Ben Salah/ }).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/^Téléphone/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /File de relance/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Clients/ })).toBeInTheDocument();
  });

  it('shows an inline error when submitting without a phone and does not POST a visit', async () => {
    const { requests } = installFetch();
    const user = userEvent.setup();
    render(<RetentionPage />);

    const submit = await screen.findByRole('button', { name: /Enregistrer la visite/ });
    await user.click(submit);

    expect(await screen.findByText('Le numéro de téléphone est requis.')).toBeInTheDocument();
    expect(
      requests.some((request) => request.method === 'POST' && request.url.includes('/api/retention/visits')),
    ).toBe(false);
  });

  it('looks up an existing client and locks the stored name', async () => {
    const { requests } = installFetch();
    const user = userEvent.setup();
    render(<RetentionPage />);

    const phoneInput = await screen.findByLabelText(/^Téléphone/);
    await user.type(phoneInput, '+216 12 345 678');
    await user.tab();

    expect(await screen.findByText('Client existant')).toBeInTheDocument();
    expect(
      requests.some((request) => request.url.includes('/api/retention/customers/lookup')),
    ).toBe(true);
    const nameInput = screen.getByLabelText(/^Nom du client/);
    await waitFor(() => expect(nameInput).toHaveValue('Amira Ben Salah'));
    expect(nameInput).toHaveAttribute('readonly');
  });

  it('opens WhatsApp synchronously and records the manual link as awaiting confirmation', async () => {
    const { requests } = installFetch();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const user = userEvent.setup();
    render(<RetentionPage />);

    const openButton = (await screen.findAllByRole('button', { name: /Ouvrir WhatsApp pour Amira Ben Salah/ }))[0];
    expect(openButton).toBeDefined();
    if (!openButton) throw new Error('Open WhatsApp button missing');
    await user.click(openButton);

    expect(openSpy).toHaveBeenCalledWith(ROW.waUrl, '_blank', 'noopener,noreferrer');
    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.method === 'POST' &&
            request.url.includes('/api/retention/cycles/cyc-1/manual-link'),
        ),
      ).toBe(true),
    );
    expect(
      (await screen.findAllByRole('button', { name: /Confirmer l.*Amira Ben Salah/ })).length,
    ).toBeGreaterThan(0);
  });
});
