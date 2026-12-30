import { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LoyaltyWorkspaceProvider } from '@/features/loyalty/workspace';

const LEGACY_TAB_ROUTES: Record<string, string> = {
  program: '/dashboard/loyalty/settings',
  qr: '/dashboard/loyalty/qr',
  cards: '/dashboard/loyalty/cards',
  rewards: '/dashboard/loyalty/rewards',
  templates: '/dashboard/loyalty/templates',
};

/**
 * Nested layout for /dashboard/loyalty/*: owns the shared program/KPI cache
 * for the whole workspace and keeps old ?tab= links working.
 */
export default function LoyaltyWorkspaceLayout() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (location.pathname !== '/dashboard/loyalty') return;
    const tab = new URLSearchParams(location.search).get('tab');
    if (!tab) return;
    const target = LEGACY_TAB_ROUTES[tab];
    if (target) navigate(target, { replace: true });
  }, [location.pathname, location.search, navigate]);

  return (
    <LoyaltyWorkspaceProvider>
      <Outlet />
    </LoyaltyWorkspaceProvider>
  );
}
