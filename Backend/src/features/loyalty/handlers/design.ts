import type { Env } from '../../../types';
import type { LoyaltyTenantContext } from '../http/context';
import { ok } from '../http/response';
import { STAMP_ICONS, THEME_PRESETS } from '../domain/themes';

export const POSTER_TEMPLATES = [
  { key: 'counter_standee_a5', label: 'Chevalet comptoir A5', width: 148, height: 210, unit: 'mm' },
  { key: 'table_tent_a5', label: 'Chevalet de table A5', width: 148, height: 210, unit: 'mm' },
  { key: 'round_sticker', label: 'Sticker vitrine rond 100 mm', width: 100, height: 100, unit: 'mm' },
  { key: 'social_square', label: 'Post carré 1080 × 1080', width: 1080, height: 1080, unit: 'px' },
] as const;

export async function handleThemes(_request: Request, _env: Env, _context: LoyaltyTenantContext): Promise<Response> {
  return ok({
    themes: THEME_PRESETS,
    stampIcons: STAMP_ICONS,
    posterTemplates: POSTER_TEMPLATES,
    locales: ['fr', 'ar-TN', 'en'],
  });
}
