import type { Env } from '../../../types';
import type { AuthenticatedUser } from '../../../lib/tenant';
import { getPrimaryBusinessId } from '../../../lib/tenant';
import { ensureRetentionProvisioned, loadSettingsRow } from '../data/provisioning';
import type { SettingsRow } from '../data/types';
import { ApiError } from './response';

export type TenantContext = {
  user: AuthenticatedUser;
  businessId: string;
  role: string;
  isOwner: boolean;
  businessName: string;
  businessTimezone: string | null;
  settings: SettingsRow;
};

/**
 * Loads the tenant context for an already-authenticated user. The retention
 * tenant is always the caller's primary business; clients never pick a
 * business_id. Provisioning runs here so every first tenant request has its
 * settings and templates ready.
 */
export async function loadTenantContext(
  env: Env,
  user: AuthenticatedUser,
  businessId: string,
): Promise<TenantContext | { error: 'no-business' | 'no-membership' }> {
  const membership = await env.DB.prepare(
    `SELECT role FROM business_members WHERE business_id = ? AND user_id = ? LIMIT 1`,
  )
    .bind(businessId, user.id)
    .first<{ role: string }>();

  if (!membership) return { error: 'no-membership' };

  const business = await env.DB.prepare(
    `SELECT name, timezone FROM businesses WHERE id = ? LIMIT 1`,
  )
    .bind(businessId)
    .first<{ name: string; timezone: string | null }>();

  if (!business) return { error: 'no-business' };

  await ensureRetentionProvisioned(env, businessId);
  const settings = await loadSettingsRow(env, businessId);
  if (!settings) return { error: 'no-business' };

  const role = String(membership.role ?? '').toUpperCase();
  return {
    user,
    businessId,
    role: membership.role,
    isOwner: role === 'OWNER',
    businessName: business.name,
    businessTimezone: business.timezone,
    settings,
  };
}

export function requireOwner(context: TenantContext): void {
  if (!context.isOwner) {
    throw new ApiError(403, 'Only the business owner can perform this action.');
  }
}

/**
 * Tenant-level kill switch. Configuration and history stay accessible so an
 * owner can re-enable the module, but operational writes (logging visits,
 * opening/confirming manual reminders) are rejected while disabled.
 */
export function requireRetentionEnabled(context: TenantContext): void {
  if (Number(context.settings.enabled) !== 1) {
    throw new ApiError(409, 'Retention is disabled for this business.');
  }
}

export { getPrimaryBusinessId };
