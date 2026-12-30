import { Coffee, Crown, Flower2, Gift, Heart, Star, type LucideIcon } from 'lucide-react';
import type { StampIconKey } from './types';

export const STAMP_ICON_COMPONENTS: Record<StampIconKey, LucideIcon> = {
  star: Star,
  heart: Heart,
  coffee: Coffee,
  gift: Gift,
  flower: Flower2,
  crown: Crown,
};
