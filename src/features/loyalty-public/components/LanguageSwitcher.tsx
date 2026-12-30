import { withAlpha } from '../format';
import type { LoyaltyLocale, Palette } from '../types';

type LanguageSwitcherProps = {
  locale: LoyaltyLocale;
  onChange: (locale: LoyaltyLocale) => void;
  label: string;
  palette: Palette;
};

const OPTIONS: Array<{ value: LoyaltyLocale; short: string; long: string }> = [
  { value: 'fr', short: 'FR', long: 'Français' },
  { value: 'ar-TN', short: 'العربية', long: 'العربية' },
  { value: 'en', short: 'EN', long: 'English' },
];

export function LanguageSwitcher({ locale, onChange, label, palette }: LanguageSwitcherProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center gap-0.5 rounded-full border bg-white/85 p-0.5 shadow-sm backdrop-blur"
      style={{ borderColor: withAlpha(palette.textColor, 0.12) }}
    >
      {OPTIONS.map((option) => {
        const active = option.value === locale;
        return (
          <button
            key={option.value}
            type="button"
            aria-label={option.long}
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className="rounded-full px-2.5 py-1 text-xs font-semibold transition-colors duration-150"
            style={
              active
                ? {
                    backgroundColor: palette.primary,
                    color: '#FFFFFF',
                  }
                : { color: palette.mutedColor }
            }
          >
            {option.short}
          </button>
        );
      })}
    </div>
  );
}
