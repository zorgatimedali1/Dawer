import type { CSSProperties } from 'react';
import type { LoyaltyCopy } from '../copy';
import { readableInk, withAlpha } from '../format';
import { StampIcon } from '../stamp-icon';
import type { LoyaltyStampIcon } from '../types';

type StampGridProps = {
  balance: number;
  target: number;
  icon: LoyaltyStampIcon;
  primary: string;
  accent: string;
  t: LoyaltyCopy;
};

function columnCounts(target: number): { mobile: number; desktop: number } {
  if (target <= 5) return { mobile: Math.max(1, target), desktop: Math.max(1, target) };
  if (target <= 8) return { mobile: 4, desktop: 4 };
  if (target <= 10) return { mobile: 5, desktop: 5 };
  if (target <= 12) return { mobile: 4, desktop: 6 };
  return { mobile: 5, desktop: 10 };
}

export function StampGrid({ balance, target, icon, primary, accent, t }: StampGridProps) {
  const safeTarget = Math.max(1, Math.min(50, Math.floor(target)));
  const filledCount = Math.max(0, Math.min(safeTarget, Math.floor(balance)));
  const cols = columnCounts(safeTarget);
  const compact = safeTarget > 12;
  const gridStyle = {
    '--lp-cols-m': String(cols.mobile),
    '--lp-cols-d': String(cols.desktop),
  } as CSSProperties;

  return (
    <div
      role="group"
      aria-label={t.stampProgress(filledCount, safeTarget)}
      className="grid gap-2 sm:gap-2.5 grid-cols-[repeat(var(--lp-cols-m),minmax(0,1fr))] sm:grid-cols-[repeat(var(--lp-cols-d),minmax(0,1fr))]"
      style={gridStyle}
    >
      {Array.from({ length: safeTarget }, (_, index) => {
        const filled = index < filledCount;
        const sizeClasses = compact
          ? 'h-7 w-7 sm:h-9 sm:w-9'
          : 'h-10 w-10 sm:h-12 sm:w-12';
        const iconClasses = compact ? 'h-3.5 w-3.5 sm:h-4 sm:w-4' : 'h-5 w-5 sm:h-6 sm:w-6';
        return (
          <span
            key={index}
            role="img"
            aria-label={t.stampAria(index + 1, safeTarget, filled)}
            className={`mx-auto flex aspect-square items-center justify-center rounded-full ${sizeClasses}`}
            style={
              filled
                ? {
                    backgroundColor: accent,
                    color: readableInk(accent),
                    border: `2px solid ${accent}`,
                    boxShadow: `0 4px 10px ${withAlpha(accent, 0.28)}`,
                  }
                : {
                    backgroundColor: withAlpha(primary, 0.04),
                    color: withAlpha(primary, 0.32),
                    border: `2px dashed ${withAlpha(primary, 0.28)}`,
                  }
            }
          >
            <StampIcon icon={icon} className={iconClasses} strokeWidth={filled ? 2.4 : 2} />
          </span>
        );
      })}
    </div>
  );
}
