import { interpolate, type LoyaltyCopy } from '../copy';
import { STAMP_ICON_COMPONENTS } from '../icons';
import type { StampIconKey } from '../types';

export interface StampCardPreviewProps {
  businessName: string;
  logo: string | null;
  programName: string;
  rewardTitle: string;
  targetStamps: number;
  primaryColor: string;
  accentColor: string;
  background: string;
  textColor: string;
  mutedColor: string;
  stampIcon: StampIconKey;
  copy: LoyaltyCopy;
}

export function StampCardPreview({
  businessName,
  logo,
  programName,
  rewardTitle,
  targetStamps,
  primaryColor,
  accentColor,
  background,
  textColor,
  mutedColor,
  stampIcon,
  copy,
}: StampCardPreviewProps) {
  const target = Math.max(2, Math.min(50, Math.round(targetStamps) || 8));
  const sampleBalance = target <= 2 ? 1 : Math.min(3, target - 1);
  const Icon = STAMP_ICON_COMPONENTS[stampIcon] ?? STAMP_ICON_COMPONENTS.star;

  return (
    <div
      className="flex flex-col gap-4 rounded-2xl border p-5 shadow-soft sm:p-6"
      style={{ backgroundColor: background, color: textColor, borderColor: primaryColor }}
      aria-label={copy.program.previewAria}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {logo ? (
            <img
              src={logo}
              alt=""
              className="h-9 w-9 shrink-0 rounded-lg bg-white object-contain p-1"
              onError={(event) => {
                event.currentTarget.style.display = 'none';
              }}
            />
          ) : null}
          <span
            className="truncate text-[12px] font-semibold uppercase tracking-[0.08em]"
            style={{ color: mutedColor }}
          >
            {businessName || copy.program.previewBusinessFallback}
          </span>
        </div>
        <span
          className="shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em]"
          style={{ backgroundColor: primaryColor, color: '#FFFFFF' }}
        >
          {copy.program.previewLoyaltyLabel}
        </span>
      </div>

      <div className="space-y-1">
        <h3 className="text-[20px] font-semibold leading-tight tracking-[-0.02em]">
          {programName || copy.program.nameLabel}
        </h3>
        <p className="text-[13px] font-medium" style={{ color: primaryColor }}>
          {interpolate(copy.program.previewReward, { title: rewardTitle || copy.program.rewardTitleLabel })}
        </p>
      </div>

      <div
        className="grid gap-2.5"
        style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(2.5rem, 1fr))' }}
        role="img"
        aria-label={interpolate(copy.program.previewStamps, { balance: sampleBalance, target })}
      >
        {Array.from({ length: target }, (_, index) => {
          const filled = index < sampleBalance;
          return (
            <span
              key={index}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border-2"
              style={
                filled
                  ? { backgroundColor: primaryColor, borderColor: primaryColor, color: '#FFFFFF' }
                  : { borderColor: accentColor, color: mutedColor, borderStyle: 'dashed' }
              }
              aria-hidden
            >
              {filled ? <Icon className="h-4 w-4" aria-hidden /> : null}
            </span>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-2 border-t pt-3" style={{ borderColor: `${primaryColor}33` }}>
        <span className="text-[12.5px] font-semibold" style={{ color: mutedColor }}>
          {interpolate(copy.program.previewStamps, { balance: sampleBalance, target })}
        </span>
        <span
          className="h-2 flex-1 max-w-[160px] overflow-hidden rounded-full"
          style={{ backgroundColor: `${primaryColor}22` }}
          aria-hidden
        >
          <span
            className="block h-full rounded-full"
            style={{ width: `${Math.round((sampleBalance / target) * 100)}%`, backgroundColor: accentColor }}
          />
        </span>
      </div>
    </div>
  );
}

export default StampCardPreview;
