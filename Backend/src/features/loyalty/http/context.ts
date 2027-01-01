import type { Env } from '../../../types';
import type { AuthenticatedUser } from '../../../lib/tenant';
import { ensureLoyaltyProvisioned } from '../data/provisioning';
import { DEFAULT_TIMEZONE, isValidTimezone } from '../../retention/domain/dates';
import type { Locale } from '../data/types';
import { ApiError } from './response';

export type LoyaltyTenantContext = {
  user: AuthenticatedUser;
  businessId: string;
  role: string;
  isOwner: boolean;
  businessName: string;
  businessLogo: string | null;
  timezone: string;
  currency: 'TND';
  defaultLocale: Locale;
  postVisitQuietDays: number;
  overdueGraceDays: number;
};

type BusinessRow = {
  name: string;
  logo: string | null;
  timezone: string | null;
};

type SettingsRow = {
  timezone: string | null;
  default_locale: string | null;
  currency: string | null;
  post_visit_quiet_days: number | null;
  overdue_grace_days: number | null;
};

function asLocale(value: unknown): Locale {
  return value === 'ar-TN' || value === 'en' ? value : 'fr';
}

export function resolveBusinessTimezone(
  businessTimezone: string | null | undefined,
  settingsTimezone?: string | null,
): string {
  if (isValidTimezone(businessTimezone) && businessTimezone !== 'UTC') return businessTimezone;
  if (isValidTimezone(settingsTimezone)) return settingsTimezone;
  if (isValidTimezone(businessTimezone)) return businessTimezone;
  return DEFAULT_TIMEZONE;
}

export async function loadLoyaltyTenantContext(
  env: Env,
  user: AuthenticatedUser,
  businessId: string,
): Promise<LoyaltyTenantContext | { error: 'no-business' | 'no-membership' }> {
  const membership = await env.DB.prepare(
    `SELECT role FROM business_members WHERE business_id = ? AND user_id = ? LIMIT 1`,
  )
    .bind(businessId, user.id)
    .first<{ role: string }>();

  if (!membership) return { error: 'no-membership' };

  const business = await env.DB.prepare(
    `SELECT name, logo, timezone FROM businesses WHERE id = ? LIMIT 1`,
  )
    .bind(businessId)
    .first<BusinessRow>();

  if (!business) return { error: 'no-business' };

  const settings = await env.DB.prepare(
    `SELECT timezone, default_locale, currency, post_visit_quiet_days, overdue_grace_days
     FROM retention_settings WHERE business_id = ? LIMIT 1`,
  )
    .bind(businessId)
    .first<SettingsRow>();

  await ensureLoyaltyProvisioned(env, businessId);

  const role = String(membership.role ?? '').toUpperCase();
  return {
    user,
    businessId,
    role: membership.role,
    isOwner: role === 'OWNER',
    businessName: business.name,
    businessLogo: business.logo,
    timezone: resolveBusinessTimezone(business.timezone, settings?.timezone),
    currency: 'TND',
    defaultLocale: asLocale(settings?.default_locale),
    postVisitQuietDays: Number(settings?.post_visit_quiet_days ?? 7),
    overdueGraceDays: Number(settings?.overdue_grace_days ?? 14),
  };
}

export function canManageCards(context: LoyaltyTenantContext): boolean {
  const role = String(context.role ?? '').toUpperCase();
  return role === 'OWNER' || role === 'MANAGER';
}

export function requireOwner(context: LoyaltyTenantContext): void {
  if (!context.isOwner) {
    throw new ApiError(403, 'Only the business owner can perform this action.');
  }
}

export function requireCardManager(context: LoyaltyTenantContext): void {
  if (!canManageCards(context)) {
    throw new ApiError(403, 'Only the business owner or a manager can perform this action.');
  }
}
