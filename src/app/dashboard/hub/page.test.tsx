import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardHubPage from '@/app/dashboard/hub/page';
import { AppProvider } from '@/contexts/app-context';
import { goToPublicDemo } from '@/lib/public-demo';

vi.mock('@/lib/public-demo', () => ({ goToPublicDemo: vi.fn() }));

function jsonResponse(payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function billingPayload(canManage: boolean, loyaltyEnabled = true) {
  return {
    success: true,
    plans: [],
    subscription: null,
    pendingRequest: null,
    usage: { campaigns: 0, customers: 0 },
    features: {
      whatsappEnabled: true,
      emailEnabled: true,
      rewardsEnabled: true,
      smsEnabled: true,
      loyaltyEnabled,
    },
    access: {
      state: canManage ? 'active' : 'expired',
      canManage,
      startsAt: '2026-10-01T00:00:00.000Z',
      endsAt: '2027-10-01T00:00:00.000Z',
      plan: {
        id: 'plan_growth',
        name: 'Pro',
        slug: 'growth',
        priceCents: 34900,
        interval: 'year',
        features: { limits: { campaigns: -1, customers: 1000 }, features: [] },
      },
    },
  };
}

function renderHub(canManage: boolean, loyaltyEnabled = true) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/session')) {
        return jsonResponse({
          success: true,
          user: { id: 'u1', email: 'ada@example.test', firstName: 'Ada', lastName: 'Lovelace', role: 'merchant' },
        });
      }
      return jsonResponse(billingPayload(canManage, loyaltyEnabled));
    }),
  );
  return render(
    <AppProvider>
      <MemoryRouter initialEntries={['/dashboard']}>
        <DashboardHubPage />
      </MemoryRouter>
    </AppProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(goToPublicDemo).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DashboardHubPage', () => {
  it('shows the two workspace buttons linking to loyalty and the wheel', async () => {
    renderHub(true);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Que souhaitez-vous gérer ?' }),
    ).toBeInTheDocument();
    const loyalty = await screen.findByRole('link', { name: /Carte de fidélité/ });
    expect(loyalty).toHaveAttribute('href', '/dashboard/loyalty');
    const wheel = screen.getByRole('link', { name: /Roue de la fortune/ });
    expect(wheel).toHaveAttribute('href', '/dashboard/overview');
    expect(screen.getByRole('link', { name: /Facturation/ })).toHaveAttribute(
      'href',
      '/dashboard/billing',
    );
  });

  it('locks the modules towards billing when the subscription cannot manage the workspace', async () => {
    renderHub(false);

    expect(await screen.findAllByText('Abonnement requis')).toHaveLength(2);
    const lockedLinks = screen.getAllByRole('link', { name: /Voir les offres/ });
    expect(lockedLinks).toHaveLength(2);
    for (const link of lockedLinks) {
      expect(link).toHaveAttribute('href', '/dashboard/billing');
    }
  });

  it('hides the loyalty module when the operator disables the loyalty card', async () => {
    renderHub(true, false);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Que souhaitez-vous gérer ?' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Carte de fidélité/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Roue de la fortune/ })).toHaveAttribute(
      'href',
      '/dashboard/overview',
    );
  });

  it('signs out and returns to the public demo section', async () => {
    renderHub(true);
    await screen.findByRole('heading', { level: 1, name: 'Que souhaitez-vous gérer ?' });

    await userEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    await waitFor(() => expect(goToPublicDemo).toHaveBeenCalledTimes(1));
  });
});
