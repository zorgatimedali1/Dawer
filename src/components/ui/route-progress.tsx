import { cn } from '@/lib/cn';
import { useT } from '@/hooks/use-t';

/**
 * Slim indeterminate progress bar used as the Suspense fallback while a lazy
 * dashboard route chunk resolves. Replaces the full-height brand loader so a
 * fast navigation never flashes a big centered logo.
 */
export function RouteProgress({ className }: { className?: string }) {
  const t = useT();

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'pointer-events-none sticky top-0 z-20 h-0.5 w-full overflow-hidden bg-brand-500/15',
        className,
      )}
    >
      <span className="block h-full w-1/3 animate-[dw-progress_1.1s_ease-in-out_infinite] rounded-full bg-brand-500 motion-reduce:animate-none dark:bg-brand-400" />
      <span className="sr-only">{t.loader.loading}</span>
    </div>
  );
}

export default RouteProgress;
