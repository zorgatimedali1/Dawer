import { useMemo } from 'react';
import { PrizeWheel, type WheelSegment } from '@/components/wheel/prize-wheel';
import { type WheelTheme } from '@/lib/wheel-theme';
import { useT } from '@/hooks/use-t';

/**
 * Sample rewards for the hero simulator. Weights are display odds (sum 100);
 * the retry slices keep the game believable ("Réessayez" is a non-prize).
 * Slices alternate between the Dawer brand green and white.
 */
type DemoSegmentKey =
  | 'wheelSegCoffee'
  | 'wheelSegDiscount10'
  | 'wheelSegDessert'
  | 'wheelSegGift'
  | 'wheelSegDiscount20'
  | 'wheelSegRetry';

const BRAND_GREEN = '#7DAB4B';

const DEMO_SEGMENTS: readonly {
  key: DemoSegmentKey;
  weight: number;
  color: string;
}[] = [
  { key: 'wheelSegCoffee', weight: 24, color: BRAND_GREEN },
  { key: 'wheelSegDiscount10', weight: 22, color: '#ffffff' },
  { key: 'wheelSegDessert', weight: 16, color: BRAND_GREEN },
  { key: 'wheelSegGift', weight: 10, color: '#ffffff' },
  { key: 'wheelSegDiscount20', weight: 14, color: BRAND_GREEN },
  { key: 'wheelSegRetry', weight: 14, color: '#ffffff' },
];

const DEMO_THEME: WheelTheme = {
  colors: {
    segments: DEMO_SEGMENTS.map((segment) => segment.color),
    rim: '#ffffff',
    pointer: '#0f172a',
  },
  motion: { preset: 'fast' },
  centerLogo: false,
  stepsColor: BRAND_GREEN,
  labelInk: 'auto',
};

/**
 * The landing hero centerpiece: the actual `PrizeWheel` renderer used on the
 * public play page, drifting on its own at a slow steady pace so visitors see
 * the product experience (QR scan → wheel → coupon) without touching it.
 *
 * The idle roll is a CSS keyframe on the rotor (`wheel-idle`, one turn every
 * 24s = the old 15°/s pace) so it runs on the compositor with zero React
 * re-renders per frame, and `motion-reduce:animate-none` freezes it for users
 * who ask for reduced motion.
 */
export function WheelDemo() {
  const t = useT();

  const labels = useMemo(
    () => DEMO_SEGMENTS.map((segment) => t.landing[segment.key]),
    [t],
  );

  const segments = useMemo<WheelSegment[]>(
    () =>
      DEMO_SEGMENTS.map((segment, index) => {
        const total = DEMO_SEGMENTS.reduce((sum, entry) => sum + entry.weight, 0);
        return {
          id: `demo-${index}`,
          label: labels[index] ?? '',
          percent: Math.round((segment.weight * 100) / total),
          color: segment.color,
          angle: ((index + 0.5) * 360) / DEMO_SEGMENTS.length,
        };
      }),
    [labels],
  );

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-full max-w-[400px]">
        <PrizeWheel
          segments={segments}
          rotation={0}
          spinning={false}
          transitionMs={0}
          testId="landing-wheel-demo"
          theme={DEMO_THEME}
          wrapperClassName="cf-wheel-float"
          rotorClassName="animate-wheel-idle motion-reduce:animate-none"
        />

        {/* Floating prize hints framing the wheel (decorative). */}
        <span
          aria-hidden
          className="cf-wheel-float pointer-events-none absolute -left-3 top-10 hidden rounded-full border border-line bg-elevated px-3 py-1.5 text-[12px] font-semibold text-ink shadow-card md:inline-flex motion-reduce:hidden"
          style={{ animationDelay: '0.8s' }}
        >
          {t.landing.wheelSegDiscount10}
        </span>
        <span
          aria-hidden
          className="cf-wheel-float pointer-events-none absolute -right-3 top-28 hidden rounded-full border border-line bg-elevated px-3 py-1.5 text-[12px] font-semibold text-ink shadow-card md:inline-flex motion-reduce:hidden"
          style={{ animationDelay: '2.2s' }}
        >
          {t.landing.wheelSegCoffee}
        </span>
      </div>
    </div>
  );
}
