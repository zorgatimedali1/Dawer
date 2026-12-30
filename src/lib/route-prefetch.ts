/**
 * Route chunk prefetch for the dashboard sidebar.
 *
 * Every page is a lazy `import()` chunk; a first click downloads, parses and
 * evaluates it before the page renders. Hovering a link for a moment is a
 * free head start, so nav links prefetch their page chunk on hover/focus, and
 * each workspace warms up its two busiest routes once the shell is idle.
 */

const ROUTE_CHUNKS: Record<string, () => Promise<unknown>> = {
  '/': () => import('@/app/page'),
  '/privacy': () => import('@/app/privacy/page'),
  '/auth/login': () => import('@/app/auth/login/page'),
  '/auth/register': () => import('@/app/auth/register/page'),
  '/auth/forgot-password': () => import('@/app/auth/forgot-password/page'),
  '/auth/reset-password': () => import('@/app/auth/reset-password/page'),
  '/dashboard': () => import('@/app/dashboard/hub/page'),
  '/dashboard/overview': () => import('@/app/dashboard/overview/page'),
  '/dashboard/analytics': () => import('@/app/dashboard/analytics/page'),
  '/dashboard/billing': () => import('@/app/dashboard/billing/page'),
  '/dashboard/campaigns': () => import('@/app/dashboard/campaigns/page'),
  '/dashboard/coupons': () => import('@/app/dashboard/coupons/page'),
  '/dashboard/customers': () => import('@/app/dashboard/customers/page'),
  '/dashboard/demo': () => import('@/app/dashboard/demo/page'),
  '/dashboard/email': () => import('@/app/dashboard/email/page'),
  '/dashboard/poster': () => import('@/app/dashboard/poster/page'),
  '/dashboard/qr-codes': () => import('@/app/dashboard/qr-codes/page'),
  '/dashboard/rewards': () => import('@/app/dashboard/rewards/page'),
  '/dashboard/settings': () => import('@/app/dashboard/settings/page'),
  '/dashboard/wheel': () => import('@/app/dashboard/wheel/page'),
  '/dashboard/whatsapp': () => import('@/app/dashboard/whatsapp/page'),
  '/dashboard/sms': () => import('@/app/dashboard/sms/page'),
  '/dashboard/loyalty': () => import('@/app/dashboard/loyalty/page'),
  '/dashboard/loyalty/cards': () => import('@/app/dashboard/loyalty/cards/page'),
  '/dashboard/loyalty/rewards': () => import('@/app/dashboard/loyalty/rewards/page'),
  '/dashboard/loyalty/qr': () => import('@/app/dashboard/loyalty/qr/page'),
  '/dashboard/loyalty/templates': () => import('@/app/dashboard/loyalty/templates/page'),
  '/dashboard/loyalty/analytics': () => import('@/app/dashboard/loyalty/analytics/page'),
  '/dashboard/loyalty/settings': () => import('@/app/dashboard/loyalty/settings/page'),
};

/** Most likely next clicks inside each workspace, warmed up when idle. */
const WORKSPACE_ROUTES: Record<'loyalty' | 'wheel', string[]> = {
  loyalty: ['/dashboard/loyalty/cards', '/dashboard/loyalty/rewards'],
  wheel: ['/dashboard/overview', '/dashboard/campaigns'],
};

const prefetched = new Set<string>();

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
};

type NetworkInformationLike = {
  saveData?: boolean;
  effectiveType?: string;
};

function prefersLightNetwork(): boolean {
  if (typeof navigator === 'undefined') return false;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!connection) return false;
  if (connection.saveData) return true;
  return connection.effectiveType === 'slow-2g' || connection.effectiveType === '2g';
}

/** Starts downloading a route's chunk once per session; unknown paths no-op. */
export function prefetchRoute(pathname: string): void {
  const load = ROUTE_CHUNKS[pathname];
  if (!load || prefetched.has(pathname)) return;
  prefetched.add(pathname);
  void load().catch(() => {
    // A failed warm-up is invisible; navigation will fetch it again.
    prefetched.delete(pathname);
  });
}

/** Warms up the current workspace's top routes on idle, one chunk at a time. */
export function prefetchWorkspaceRoutes(workspace: 'loyalty' | 'wheel'): void {
  if (prefersLightNetwork()) return;
  const remaining = WORKSPACE_ROUTES[workspace].filter((path) => !prefetched.has(path));
  if (remaining.length === 0) return;

  const idle = (window as IdleWindow).requestIdleCallback;
  let index = 0;
  const next = () => {
    const path = remaining[index];
    index += 1;
    if (!path) return;
    prefetchRoute(path);
    if (index < remaining.length) schedule();
  };
  const schedule = () => {
    if (idle) idle(next, { timeout: 3500 });
    else window.setTimeout(next, 1200);
  };
  schedule();
}

/** Backwards-compatible alias: warms up the wheel workspace routes. */
export function prefetchCommonRoutes(): void {
  prefetchWorkspaceRoutes('wheel');
}
