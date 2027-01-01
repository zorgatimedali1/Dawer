import * as React from 'react';
import { cn } from '@/lib/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
  title?: string;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  size?: 'sm' | 'md';
  /** `neutral` lifts the active pill off the track; `brand` fills it with Dawer green. */
  selectedTone?: 'neutral' | 'brand';
  className?: string | undefined;
  'aria-label'?: string;
}

type PillBox = { x: number; width: number };

// Avoid the SSR warning: the landing prerender renders the language switcher.
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

/**
 * Slider-style segmented control used for filters, period pickers, the theme
 * switch and the language switch. Selection is conveyed by the brand green
 * fill plus `aria-checked`, never by colour alone.
 *
 * The active pill is a single measured element translated behind the options,
 * so switching segments slides the selection instead of snapping a background.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  size = 'md',
  selectedTone = 'neutral',
  className,
  'aria-label': ariaLabel,
}: SegmentedControlProps<T>) {
  const listRef = React.useRef<HTMLDivElement>(null);
  const [pill, setPill] = React.useState<PillBox | null>(null);
  // Slide only after the first measurement so the pill does not fly in from
  // the left edge on initial paint.
  const [animated, setAnimated] = React.useState(false);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const enabled = options.filter((o) => !o.disabled);
    if (enabled.length === 0) return;
    event.preventDefault();
    const index = enabled.findIndex((o) => o.value === value);
    const next =
      event.key === 'ArrowRight'
        ? (index + 1) % enabled.length
        : event.key === 'ArrowLeft'
          ? (index - 1 + enabled.length) % enabled.length
          : event.key === 'Home'
            ? 0
            : enabled.length - 1;
    const target = enabled[next];
    if (target) {
      onChange(target.value);
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
      buttons?.[next]?.focus();
    }
  };

  const measure = React.useCallback(() => {
    const track = listRef.current;
    if (!track) return;
    const selected = track.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]');
    if (!selected) {
      setPill((previous) => (previous === null ? previous : null));
      return;
    }
    const trackRect = track.getBoundingClientRect();
    const buttonRect = selected.getBoundingClientRect();
    const next: PillBox = {
      x: buttonRect.left - trackRect.left - track.clientLeft,
      width: buttonRect.width,
    };
    setPill((previous) =>
      previous && previous.x === next.x && previous.width === next.width ? previous : next,
    );
  }, []);

  // Depends on the option value signature (not the array identity) so inline
  // option arrays in callers do not re-measure on every parent render.
  const valueKey = options.map((option) => option.value).join('|');

  React.useEffect(() => {
    if (typeof window.requestAnimationFrame !== 'function') {
      setAnimated(true);
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => setAnimated(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useIsomorphicLayoutEffect(() => {
    measure();
    const track = listRef.current;
    if (!track) return undefined;
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure());
    observer?.observe(track);
    track.querySelectorAll('[role="radio"]').forEach((node) => observer?.observe(node));
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure, valueKey, value]);

  const pillVisible = pill !== null;

  return (
    <div
      ref={listRef}
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn(
        'relative inline-flex items-center gap-0.5 rounded-lg border border-line bg-surface-2 p-0.5',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute bottom-0.5 left-0 top-0.5 rounded-[7px]',
          animated && 'transition-[transform,width] duration-240 ease-swift motion-reduce:transition-none',
          selectedTone === 'brand'
            ? 'bg-brand-500 shadow-xs dark:bg-brand-400 dark:shadow-none'
            : 'bg-elevated shadow-xs ring-1 ring-line',
          pillVisible ? 'opacity-100' : 'opacity-0',
        )}
        style={pill ? { width: pill.width, transform: `translateX(${pill.x}px)` } : undefined}
      />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={option.disabled}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={cn(
              'relative inline-flex items-center gap-1.5 rounded-[7px] font-medium whitespace-nowrap pointer-coarse:min-h-11',
              'transition-[background-color,color,box-shadow] duration-180 ease-swift motion-reduce:transition-none',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
              'disabled:cursor-not-allowed disabled:opacity-50',
              size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : 'h-8 px-3 text-[13px]',
              selected
                ? cn(
                    selectedTone === 'brand' ? 'text-accent-ink' : 'text-ink',
                    // Static first paint (SSR / before measurement): the button
                    // itself carries the fill; once the pill is measured it
                    // takes over so only it animates.
                    !pillVisible &&
                      (selectedTone === 'brand'
                        ? 'bg-brand-500 shadow-xs dark:bg-brand-400 dark:shadow-none'
                        : 'bg-elevated shadow-xs ring-1 ring-line'),
                  )
                : 'text-ink-muted hover:text-ink',
            )}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export default SegmentedControl;
