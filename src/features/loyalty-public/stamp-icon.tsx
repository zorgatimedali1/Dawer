import { Coffee, Crown, Flower2, Gift, Heart, Star } from 'lucide-react';
import type { LoyaltyStampIcon } from './types';

type StampIconProps = {
  icon: LoyaltyStampIcon;
  className?: string;
  strokeWidth?: number;
};

export function StampIcon({ icon, className, strokeWidth }: StampIconProps) {
  switch (icon) {
    case 'heart':
      return <Heart className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'coffee':
      return <Coffee className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'gift':
      return <Gift className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'flower':
      return <Flower2 className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'crown':
      return <Crown className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'star':
    default:
      return <Star className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
  }
}
