import * as React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useT } from '@/hooks/use-t';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone?: 'neutral' | 'success' | 'danger' | 'warning';
}

interface ToastContextValue {
  toast: (item: Omit<ToastItem, 'id'>) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

/** How long a toast stays before starting its exit animation. */
const TOAST_DURATION_MS = 4600;
/** Matches the `fade-out` keyframe (180ms). */
const TOAST_EXIT_MS = 180;

const toneStyles = {
  neutral: 'border-line-strong',
  success: 'border-success-600/40',
  danger: 'border-danger-600/40',
  warning: 'border-warning-600/40',
} as const;

const toneBar = {
  neutral: 'bg-ink-subtle',
  success: 'bg-success-500',
  danger: 'bg-danger-500',
  warning: 'bg-warning-500',
} as const;

/**
 * Minimal toast surface. Opt-in: nothing renders it until `toast()` is called,
 * so existing pages keep their current feedback behaviour.
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const t = useT();
  const [items, setItems] = React.useState<ToastItem[]>([]);
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const toast = React.useCallback((item: Omit<ToastItem, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setItems((prev) => [...prev.slice(-3), { ...item, id }]);
  }, []);

  const remove = React.useCallback((id: string) => {
    setItems((prev) => prev.filter((entry) => entry.id !== id));
  }, []);

  const value = React.useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {mounted
        ? createPortal(
            <div
              role="region"
              aria-label={t.common.notifications}
              className="pointer-events-none fixed inset-x-0 bottom-0 z-[120] flex flex-col items-center gap-2 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:inset-x-auto sm:right-0 sm:items-end"
            >
              {items.map((item) => (
                <ToastCard
                  key={item.id}
                  item={item}
                  onRemove={remove}
                  dismissLabel={t.common.close}
                />
              ))}
            </div>,
            document.body,
          )
        : null}
    </ToastContext.Provider>
  );
}

/**
 * One toast. Owns its auto-dismiss timer so hover/focus can pause it and
 * keyboard users get a real dismiss button — and so the timer is always
 * cleaned up on unmount.
 */
function ToastCard({
  item,
  onRemove,
  dismissLabel,
}: {
  item: ToastItem;
  onRemove: (id: string) => void;
  dismissLabel: string;
}) {
  const [paused, setPaused] = React.useState(false);
  const [leaving, setLeaving] = React.useState(false);

  // Auto-dismiss countdown; restarts whenever the pointer or focus leaves.
  React.useEffect(() => {
    if (paused || leaving) return undefined;
    const timer = window.setTimeout(() => setLeaving(true), TOAST_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [paused, leaving]);

  // Let the fade-out finish before removing the node from the tree.
  React.useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(() => onRemove(item.id), TOAST_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, item.id, onRemove]);

  return (
    <div
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        'pointer-events-auto relative flex w-full max-w-sm animate-slide-up items-start gap-3 overflow-hidden rounded-lg border bg-elevated px-4 py-3 pr-10 shadow-pop',
        'motion-reduce:animate-none',
        leaving && 'animate-fade-out motion-reduce:animate-none',
        toneStyles[item.tone ?? 'neutral'],
      )}
    >
      <span
        aria-hidden
        className={cn('absolute left-0 top-0 h-full w-1', toneBar[item.tone ?? 'neutral'])}
      />
      <div className="min-w-0 pl-1">
        <p className="text-[13.5px] font-semibold text-ink">{item.title}</p>
        {item.description ? (
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-muted">{item.description}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => setLeaving(true)}
        aria-label={dismissLabel}
        className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-subtle transition-colors duration-150 hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 pointer-coarse:h-11 pointer-coarse:w-11"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

export function useToast(): ToastContextValue {
  return React.useContext(ToastContext) ?? { toast: () => undefined };
}

/** Single-line progress bar. Decorative; pair with a labelled value. */
export function Progress({
  value,
  className,
  tone = 'brand',
  label,
}: {
  value: number;
  className?: string;
  tone?: 'brand' | 'ink';
  label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-line', className)}
    >
      <div
        className={cn(
          'h-full origin-left animate-bar-grow rounded-full motion-reduce:animate-none',
          tone === 'brand' ? 'bg-brand-500 dark:bg-brand-400' : 'bg-ink-subtle',
        )}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
