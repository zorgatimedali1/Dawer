import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  Award,
  BarChart3,
  ChevronRight,
  CreditCard,
  Gift,
  IdCard,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  MessageSquare,
  PlayCircle,
  QrCode,
  Send,
  Settings,
  Settings2,
  Sparkles,
  Stamp,
  Ticket,
  UserRound,
  Wand2,
  X,
} from 'lucide-react';
import { memo, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { RouteProgress } from '@/components/ui/route-progress';
import { LanguageSwitcher } from '@/components/language-switcher';
import { ThemeToggle } from '@/components/theme-toggle';
import { DawerLogo } from '@/components/brand/dawer-logo';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { useAppContext } from '@/contexts/app-context';
import { DashboardBillingProvider, useDashboardBilling } from '@/contexts/billing-context';
import { useT } from '@/hooks/use-t';
import { goToPublicDemo } from '@/lib/public-demo';
import { prefetchRoute, prefetchWorkspaceRoutes } from '@/lib/route-prefetch';
import { smsAllowedForPlan } from '@/lib/plan-catalog';

type NavItem = { name: string; href: string; icon: typeof LayoutDashboard };
type NavGroup = { label: string; items: NavItem[] };

function isLoyaltyPath(pathname: string): boolean {
  return pathname === '/dashboard/loyalty' || pathname.startsWith('/dashboard/loyalty/');
}

function isNavActive(href: string, pathname: string): boolean {
  if (href === '/dashboard/loyalty') return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The dashboard shell. Billing lives in a provider so the layout and every
 *  page read the same /api/billing response instead of refetching it. */
export default function DashboardLayout() {
  return (
    <DashboardBillingProvider>
      <DashboardChrome />
    </DashboardBillingProvider>
  );
}

function DashboardChrome() {
  const { pathname } = useLocation();
  const { user, logout } = useAppContext();
  const t = useT();
  const { access, features, loading: accessLoading } = useDashboardBilling();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const hamburgerRef = useRef<HTMLButtonElement | null>(null);
  const drawerWasOpen = useRef(false);

  const workspace = isLoyaltyPath(pathname) ? 'loyalty' : 'wheel';

  const visibleGroups = useMemo<NavGroup[]>(() => {
    const canManage = Boolean(access?.canManage);
    const accountItems: NavItem[] = [
      { name: t.nav.billing, href: '/dashboard/billing', icon: CreditCard },
      { name: t.nav.settings, href: '/dashboard/settings', icon: Settings },
    ];

    if (!canManage) {
      return [
        {
          label: t.nav.account,
          items: [
            { name: t.nav.demo, href: '/dashboard/demo', icon: PlayCircle },
            ...accountItems.filter((item) => item.href === '/dashboard/billing'),
          ],
        },
      ];
    }

    if (workspace === 'loyalty') {
      const loyaltyGroups: NavGroup[] = [
        {
          label: t.nav.loyaltyWorkspace,
          items: [
            { name: t.nav.loyaltyOverview, href: '/dashboard/loyalty', icon: LayoutDashboard },
            { name: t.nav.loyaltyCards, href: '/dashboard/loyalty/cards', icon: IdCard },
            { name: t.nav.rewards, href: '/dashboard/loyalty/rewards', icon: Gift },
            { name: t.nav.loyaltyQr, href: '/dashboard/loyalty/qr', icon: QrCode },
            {
              name: t.nav.loyaltyTemplates,
              href: '/dashboard/loyalty/templates',
              icon: MessageSquare,
            },
            { name: t.nav.analytics, href: '/dashboard/loyalty/analytics', icon: BarChart3 },
            {
              name: t.nav.loyaltySettings,
              href: '/dashboard/loyalty/settings',
              icon: Settings2,
            },
          ],
        },
        { label: t.nav.account, items: accountItems },
      ];
      return loyaltyGroups;
    }

    const hasAnalytics =
      access?.plan?.features?.features?.some((feature) => /analytics/i.test(feature)) ?? false;
    const hasRewards =
      access?.plan?.features?.features?.some((feature) => /récompenses?|rewards?/i.test(feature)) ??
      false;
    const smsPageAllowed =
      smsAllowedForPlan(access?.plan.slug ?? null) && (features?.smsEnabled ?? true);

    const wheelGroups: NavGroup[] = [
      {
        label: t.nav.workspace,
        items: [
          { name: t.nav.overview, href: '/dashboard/overview', icon: LayoutDashboard },
          { name: t.nav.analytics, href: '/dashboard/analytics', icon: BarChart3 },
        ],
      },
      {
        label: t.nav.campaigns,
        items: [
          { name: t.nav.myCampaigns, href: '/dashboard/campaigns', icon: Megaphone },
          { name: t.nav.configureWheel, href: '/dashboard/wheel', icon: Wand2 },
          { name: t.nav.rewards, href: '/dashboard/rewards', icon: Award },
          { name: t.nav.qrCodes, href: '/dashboard/qr-codes', icon: QrCode },
          { name: t.nav.posterEditor, href: '/dashboard/poster', icon: Sparkles },
        ],
      },
      {
        label: t.nav.audience,
        items: [
          { name: t.nav.myCustomers, href: '/dashboard/customers', icon: UserRound },
          { name: t.nav.coupons, href: '/dashboard/coupons', icon: Ticket },
        ],
      },
      {
        label: t.nav.marketing,
        items: [
          { name: t.nav.emailMarketing, href: '/dashboard/email', icon: Mail },
          { name: t.nav.whatsappMarketing, href: '/dashboard/whatsapp', icon: Send },
          { name: t.nav.sms, href: '/dashboard/sms', icon: MessageSquare },
        ],
      },
      { label: t.nav.account, items: accountItems },
    ];

    return wheelGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          if (item.href === '/dashboard/analytics') return hasAnalytics;
          if (item.href === '/dashboard/rewards') {
            return hasRewards && (features?.rewardsEnabled ?? true);
          }
          if (item.href === '/dashboard/email') return features?.emailEnabled ?? true;
          if (item.href === '/dashboard/whatsapp') return features?.whatsappEnabled ?? true;
          if (item.href === '/dashboard/sms') return smsPageAllowed;
          return true;
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [access, features, t, workspace]);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  // Warm up only the current workspace's route chunks, on idle, so login and
  // initial paint are not competing with six large downloads.
  useEffect(() => {
    prefetchWorkspaceRoutes(workspace);
  }, [workspace]);

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSidebarOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      // Keep focus inside the open drawer while it is modal on mobile.
      const drawer = drawerRef.current;
      if (!drawer) return;
      const focusables = Array.from(
        drawer.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === drawer) {
          event.preventDefault();
          last?.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sidebarOpen]);

  // Move keyboard focus into the drawer on open and back to the opener on close.
  useEffect(() => {
    if (sidebarOpen) {
      drawerWasOpen.current = true;
      drawerRef.current?.focus();
    } else if (drawerWasOpen.current) {
      drawerWasOpen.current = false;
      hamburgerRef.current?.focus();
    }
  }, [sidebarOpen]);

  const displayName = user
    ? [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.email
    : t.layout.merchant;
  const accountLabel = t.layout.merchantAccount;
  const isBillingPage = pathname === '/dashboard/billing';
  const isDemoPage = pathname === '/dashboard/demo';
  const hasAnalytics = useMemo(
    () => access?.plan?.features?.features?.some((feature) => /analytics/i.test(feature)) ?? false,
    [access],
  );
  const hasRewards = useMemo(
    () =>
      access?.plan?.features?.features?.some((feature) => /récompenses?|rewards?/i.test(feature)) ??
      false,
    [access],
  );
  const smsPageAllowed =
    smsAllowedForPlan(access?.plan?.slug ?? null) && (features?.smsEnabled ?? true);

  let activeTitle = t.layout.dashboard;
  let activeGroup = workspace === 'loyalty' ? t.nav.loyaltyWorkspace : t.nav.workspace;
  for (const group of visibleGroups) {
    const found = group.items.find((item) => isNavActive(item.href, pathname));
    if (found) {
      activeTitle = found.name;
      activeGroup = group.label;
      break;
    }
  }

  const handleLogout = () => {
    // Wait for the server-side session revocation, then hard-navigate to the
    // public landing page's demo video section (/#demo).
    void logout().finally(() => goToPublicDemo());
  };

  if (!isBillingPage && !isDemoPage && accessLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface" role="status">
        <div className="flex flex-col items-center gap-3">
          <span className="relative flex h-8 w-8 items-center justify-center">
            <span className="absolute inset-0 rounded-full border-2 border-line" />
            <span className="absolute inset-0 animate-spin-slow rounded-full border-2 border-transparent border-t-brand-500 motion-reduce:animate-none" />
          </span>
          <p className="text-[13px] font-medium text-ink-subtle">{t.layout.checkingSubscription}</p>
        </div>
      </div>
    );
  }

  if (!isBillingPage && !isDemoPage && !access?.canManage) {
    // Trial users now manage freely (canManage is true while the trial runs);
    // expired/none land on Billing to contact support and pick a plan.
    return <Navigate to={access?.state === 'trial' ? '/dashboard/demo' : '/dashboard/billing'} replace />;
  }

  if (isDemoPage && access && !access.canManage && access.state !== 'trial') {
    // An ended trial must not live on the demo screen: send it to Billing to
    // contact support and buy a plan.
    return <Navigate to="/dashboard/billing" replace />;
  }

  if (pathname === '/dashboard/analytics' && !hasAnalytics) {
    return <Navigate to="/dashboard/billing" replace />;
  }

  if (pathname === '/dashboard/rewards' && !hasRewards) {
    return <Navigate to="/dashboard/billing" replace />;
  }

  if (pathname === '/dashboard/email' && features && !features.emailEnabled) {
    return <Navigate to="/dashboard/overview" replace />;
  }

  if (pathname === '/dashboard/whatsapp' && features && !features.whatsappEnabled) {
    return <Navigate to="/dashboard/overview" replace />;
  }

  if (pathname === '/dashboard/sms' && !smsPageAllowed) {
    return <Navigate to="/dashboard/overview" replace />;
  }

  if (pathname === '/dashboard/rewards' && features && !features.rewardsEnabled) {
    return <Navigate to="/dashboard/overview" replace />;
  }

  if (isLoyaltyPath(pathname) && features && !features.loyaltyEnabled) {
    return <Navigate to="/dashboard/overview" replace />;
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-line px-5">
        <Link
          to="/dashboard"
          aria-label={t.layout.dawerHome}
          title={t.nav.backToModules}
          className="flex min-w-0 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        >
          <DawerLogo className="h-8 w-auto shrink-0" />
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="-mr-1.5 inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-subtle transition-colors duration-150 hover:bg-ink/[0.06] hover:text-ink lg:hidden pointer-coarse:h-11 pointer-coarse:w-11"
          aria-label={t.layout.closeSidebar}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <nav className="dw-scroll flex-1 overflow-y-auto px-3 py-5" aria-label={t.layout.mainNav}>
        <div className="flex flex-col gap-6">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-[12.5px] font-semibold text-ink-muted transition-colors duration-150 hover:bg-ink/[0.045] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {t.nav.backToModules}
          </Link>
          {visibleGroups.map((group) => (
            <div key={group.label}>
              <p className="px-3 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
                {group.label}
              </p>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isNavActive(item.href, pathname);
                  return (
                    <li key={item.href}>
                      <Link
                        to={item.href}
                        aria-current={active ? 'page' : undefined}
                        onMouseEnter={() => prefetchRoute(item.href)}
                        onFocus={() => prefetchRoute(item.href)}
                        className={cn(
                          'group relative flex items-center gap-3 rounded-lg py-2 pl-3 pr-2.5 text-[13.5px] font-medium pointer-coarse:min-h-11',
                          'transition-[background-color,color] duration-180 ease-swift',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface',
                          active
                            ? 'bg-accent-soft text-brand-800 dark:bg-accent-soft dark:text-accent-bright'
                            : 'text-ink-muted hover:bg-ink/[0.045] hover:text-ink',
                        )}
                      >
                        {/* Active-state indicator: a short brand bar on the leading edge. */}
                        <span
                          aria-hidden
                          className={cn(
                            'absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-brand-500 transition-[opacity,transform] duration-240 ease-swift motion-reduce:transition-none dark:bg-brand-400',
                            active ? 'opacity-100' : 'scale-y-0 opacity-0',
                          )}
                        />
                        <Icon
                          aria-hidden
                          className={cn(
                            'h-4 w-4 shrink-0 transition-colors duration-180',
                            active
                              ? 'text-brand-600 dark:text-accent-bright'
                              : 'text-ink-subtle group-hover:text-ink-muted',
                          )}
                        />
                        <span className="truncate">{item.name}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>

      <div className="shrink-0 border-t border-line p-3">
        <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2/60 p-2.5 transition-colors duration-180 hover:border-line-strong">
          <Avatar name={displayName} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-ink">{displayName}</p>
            <p className="truncate text-[11.5px] text-ink-subtle">{accountLabel}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-subtle transition-colors duration-150 hover:bg-elevated hover:text-danger-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 dark:hover:text-danger-300 pointer-coarse:h-11 pointer-coarse:w-11"
            aria-label={t.layout.logout} title={t.layout.logout}
          >
            <LogOut className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );

  const sidebarContent = <SidebarContent sidebar={sidebar} />;

  return (
    <div className="h-screen overflow-hidden bg-surface-2 text-ink">
      <div className="flex h-full">
        {/* Mobile drawer */}
        <div
          className={cn(
            'fixed inset-0 z-40 lg:hidden',
            sidebarOpen ? 'pointer-events-auto visible' : 'pointer-events-none invisible',
          )}
          aria-hidden={!sidebarOpen}
        >
          <div
            onClick={() => setSidebarOpen(false)}
            className={cn(
              'absolute inset-0 bg-[#0D120B]/45 transition-opacity duration-240',
              sidebarOpen ? 'opacity-100' : 'opacity-0',
            )}
          />
          <aside
            ref={drawerRef}
            tabIndex={-1}
            className={cn(
              'absolute inset-y-0 left-0 w-[17rem] border-r border-line shadow-pop focus:outline-none',
              'transition-transform duration-320 ease-swift motion-reduce:transition-none',
              sidebarOpen ? 'translate-x-0' : '-translate-x-full',
            )}
          >
            {/* Kept mounted so the slide-out keeps its content while closing. */}
            {sidebarContent}
          </aside>
        </div>

        {/* Desktop sidebar */}
        <aside className="hidden w-[17rem] shrink-0 border-r border-line lg:block">{sidebarContent}</aside>

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="sticky top-0 z-30 shrink-0 border-b border-line bg-surface/95">
            <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  ref={hamburgerRef}
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line text-ink-muted transition-colors duration-150 hover:bg-surface-2 hover:text-ink lg:hidden pointer-coarse:h-11 pointer-coarse:w-11"
                  aria-label={t.layout.openSidebar}
                >
                  <Menu className="h-4 w-4" aria-hidden />
                </button>
                <Link to="/dashboard" className="lg:hidden" aria-label={t.layout.dawerHome}>
                  <DawerLogo className="h-7 w-auto" alt="" />
                </Link>
                <div className="hidden min-w-0 sm:block">
                  <nav aria-label={t.layout.breadcrumb} className="flex items-center gap-1.5 text-[13px]">
                    <span className="truncate text-ink-subtle">{activeGroup}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-subtle/70" aria-hidden />
                    <span className="truncate font-semibold text-ink">{activeTitle}</span>
                  </nav>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                <LanguageSwitcher className="hidden sm:inline-flex" />
                <ThemeToggle />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleLogout}
                  aria-label={t.layout.logout} title={t.layout.logout}
                  className="text-ink-subtle hover:text-danger-600 sm:hidden dark:hover:text-danger-300"
                >
                  <LogOut className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            </div>
          </header>

          <main className="relative flex-1 overflow-x-hidden overflow-y-auto">
            <Suspense fallback={<RouteProgress />}>
              <div className="mx-auto max-w-[84rem] px-4 py-6 sm:px-6 sm:py-8">
                <Outlet />
              </div>
            </Suspense>
          </main>
        </div>
      </div>
    </div>
  );
}

const SidebarContent = memo(function SidebarContent({ sidebar }: { sidebar: React.ReactNode }) {
  return <>{sidebar}</>;
});
