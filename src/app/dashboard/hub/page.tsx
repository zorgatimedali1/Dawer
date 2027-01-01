import { Link } from 'react-router-dom';
import { ArrowRight, Award, CreditCard, Lock, LogOut, Stamp } from 'lucide-react';
import { DawerLogo } from '@/components/brand/dawer-logo';
import { LanguageSwitcher } from '@/components/language-switcher';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { useAppContext } from '@/contexts/app-context';
import { DashboardBillingProvider, useDashboardBilling } from '@/contexts/billing-context';
import { useT } from '@/hooks/use-t';
import { cn } from '@/lib/cn';
import { goToPublicDemo } from '@/lib/public-demo';

/** Post-login module chooser. Rendered outside the workspace shell so the
 *  merchant picks a workspace before seeing any module-specific sidebar. */
export default function DashboardHubPage() {
  return (
    <DashboardBillingProvider>
      <HubContent />
    </DashboardBillingProvider>
  );
}

function HubContent() {
  const { user, logout } = useAppContext();
  const { access, features, loading } = useDashboardBilling();
  const t = useT();

  const canManage = access ? access.canManage : true;
  const displayName = user
    ? [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.email
    : t.layout.merchant;

  const handleLogout = () => {
    void logout().finally(() => goToPublicDemo());
  };

  const allModules = [
    {
      href: '/dashboard/loyalty',
      title: t.hub.loyaltyTitle,
      description: t.hub.loyaltyDescription,
      cta: t.hub.loyaltyCta,
      icon: Stamp,
      accent:
        'from-emerald-500/15 via-accent-soft/60 to-transparent text-emerald-700 dark:text-emerald-300',
    },
    {
      href: '/dashboard/overview',
      title: t.hub.wheelTitle,
      description: t.hub.wheelDescription,
      cta: t.hub.wheelCta,
      icon: Award,
      accent:
        'from-amber-500/15 via-warning-50/60 to-transparent text-amber-700 dark:text-amber-300',
    },
  ];
  const modules = allModules.filter(
    (module) => module.href !== '/dashboard/loyalty' || (features?.loyaltyEnabled ?? true),
  );

  return (
    <div className="min-h-screen bg-surface-2 text-ink">
      <header className="border-b border-line bg-surface/90">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            to="/dashboard"
            className="flex min-w-0 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            aria-label={t.layout.dawerHome}
          >
            <DawerLogo className="h-8 w-auto shrink-0" />
          </Link>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <span className="hidden max-w-[12rem] truncate text-[13px] font-medium text-ink-muted md:inline">
              {displayName}
            </span>
            <LanguageSwitcher className="hidden sm:inline-flex" />
            <ThemeToggle />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleLogout}
              aria-label={t.layout.logout}
              title={t.layout.logout}
              className="text-ink-subtle hover:text-danger-600 dark:hover:text-danger-300"
            >
              <LogOut className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-10 sm:px-6 sm:py-14">
        <div className="max-w-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-700 dark:text-accent-bright">
            {t.hub.eyebrow}
          </p>
          <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-[-0.03em] text-ink sm:text-[36px]">
            {t.hub.title}
          </h1>
          <p className="mt-2 text-[14.5px] leading-relaxed text-ink-muted">{t.hub.description}</p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {modules.map(({ href, title, description, cta, icon: Icon, accent }) => {
            const target = canManage ? href : '/dashboard/billing';
            return (
              <Link
                key={href}
                to={target}
                className={cn(
                  'group relative flex min-h-[240px] flex-col overflow-hidden rounded-2xl border border-line bg-surface p-6 shadow-card transition-[border-color,box-shadow,transform] duration-240 ease-swift',
                  'hover:-translate-y-0.5 hover:border-line-strong hover:shadow-pop motion-reduce:hover:translate-y-0',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
                )}
              >
                <div
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-br opacity-90',
                    accent,
                  )}
                />
                <div className="relative flex items-start justify-between gap-4">
                  <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface shadow-card">
                    <Icon className="h-7 w-7 text-brand-600 dark:text-accent-bright" aria-hidden />
                  </span>
                  {access && !access.canManage ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-ink-muted">
                      <Lock className="h-3.5 w-3.5" aria-hidden />
                      {t.hub.locked}
                    </span>
                  ) : null}
                </div>

                <div className="relative mt-5 flex flex-1 flex-col">
                  <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">{title}</h2>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-muted">{description}</p>
                  <span className="mt-auto inline-flex items-center gap-2 pt-6 text-[13.5px] font-semibold text-brand-700 dark:text-accent-bright">
                    {access && !access.canManage ? t.hub.managePlan : cta}
                    <ArrowRight
                      className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-muted">
          {loading ? <span>{t.hub.loadingAccess}</span> : null}
          <Link
            to="/dashboard/billing"
            className="inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <CreditCard className="h-3.5 w-3.5" aria-hidden />
            {t.hub.openBilling}
          </Link>
        </div>
      </main>
    </div>
  );
}
