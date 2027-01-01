import type { ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton, SkeletonCard } from '@/components/ui/skeleton';
import { useLoyaltyWorkspace } from '../workspace';

function PageSkeleton({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label={label}>
      <Card className="p-5 sm:p-6">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="mt-2 h-3 w-72 max-w-full" />
        <Skeleton className="mt-4 h-9 w-full max-w-md rounded-md" />
      </Card>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
      <Card className="space-y-3 p-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-28 w-full rounded-lg" />
      </Card>
    </div>
  );
}

/**
 * Shared loading / error / inactive-program boundary for every loyalty
 * workspace page. The data itself lives in the workspace provider so moving
 * between pages never re-triggers the full-page skeleton once loaded.
 */
export function WorkspaceGate({
  children,
  isSettings = false,
}: {
  children: ReactNode;
  isSettings?: boolean;
}) {
  const { copy, data, bootLoading, bootError, reloadBootstrap } = useLoyaltyWorkspace();
  const showInitialError = !data && !bootLoading && Boolean(bootError);

  if (bootLoading && !data) {
    return <PageSkeleton label={copy.page.loading} />;
  }

  if (showInitialError) {
    const disabled = Boolean(
      bootError && /disabled by the platform administrator/i.test(bootError),
    );
    return (
      <Card className="flex flex-col items-center gap-3 px-5 py-12 text-center">
        <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-danger-100 text-danger-700 dark:bg-danger-900/40 dark:text-danger-200">
          <AlertTriangle className="h-5 w-5" aria-hidden />
        </span>
        <div className="max-w-md space-y-1">
          <p className="text-[15px] font-semibold text-ink">
            {disabled ? copy.page.disabledTitle : copy.page.loadErrorTitle}
          </p>
          <p className="text-[13px] leading-relaxed text-ink-muted">
            {disabled ? copy.page.disabledBody : bootError || copy.page.loadErrorDescription}
          </p>
        </div>
        {disabled ? null : (
          <Button type="button" variant="primary" size="sm" onClick={reloadBootstrap}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        )}
      </Card>
    );
  }

  if (!data) return null;

  return (
    <div className="flex flex-col gap-6">
      {bootError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[13px] text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{bootError}</span>
          </span>
          <Button type="button" variant="outline" size="xs" onClick={reloadBootstrap}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {copy.common.retry}
          </Button>
        </div>
      ) : null}

      {!data.program.active && !isSettings ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-warning-600/30 bg-warning-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-warning-800 dark:bg-warning-900/25 dark:text-warning-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{copy.page.inactiveBanner}</span>
        </div>
      ) : null}

      {children}
    </div>
  );
}
