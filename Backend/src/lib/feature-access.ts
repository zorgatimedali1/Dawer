import type { Env } from '../types';

export type FeatureName = 'whatsapp' | 'email' | 'wheel' | 'rewards' | 'sms' | 'loyalty';

export interface FeatureFlags {
  whatsappEnabled: boolean;
  emailEnabled: boolean;
  wheelDesignEnabled: boolean;
  rewardsEnabled: boolean;
  smsEnabled: boolean;
  loyaltyEnabled: boolean;
}

const PLATFORM_KEYS: Record<FeatureName, string> = {
  whatsapp: 'whatsapp_enabled',
  email: 'email_enabled',
  wheel: 'wheel_design_enabled',
  rewards: 'rewards_enabled',
  sms: 'sms_enabled',
  loyalty: 'loyalty_enabled',
};

function toBool(value: string | number | null | undefined): boolean {
  return value === 1 || value === '1';
}

/**
 * Platform-wide master switches. A missing row means "off" so a fresh database
 * (or a failed migration) leaves the marketing channels disabled until the
 * operator explicitly turns them on.
 */
export async function getPlatformFeatures(env: Env): Promise<FeatureFlags> {
  const rows = await env.DB.prepare('SELECT key, value FROM platform_settings').all<{
    key: string;
    value: string;
  }>();

  const settings = new Map((rows.results ?? []).map((row) => [row.key, row.value]));

  return {
    whatsappEnabled: settings.has(PLATFORM_KEYS.whatsapp) ? toBool(settings.get(PLATFORM_KEYS.whatsapp)) : false,
    emailEnabled: settings.has(PLATFORM_KEYS.email) ? toBool(settings.get(PLATFORM_KEYS.email)) : false,
    // Wheel design has had a plan gate since before this switch existed, so a
    // missing row (fresh DB / failed migration) keeps that gate intact rather
    // than killing a feature Pro+ merchants already pay for.
    wheelDesignEnabled: settings.has(PLATFORM_KEYS.wheel)
      ? toBool(settings.get(PLATFORM_KEYS.wheel))
      : true,
    // Rewards are the payout mechanic of live campaigns, so like the wheel
    // switch the missing row (fresh DB / failed migration) keeps access open
    // rather than turning the feature off for paying merchants.
    rewardsEnabled: settings.has(PLATFORM_KEYS.rewards)
      ? toBool(settings.get(PLATFORM_KEYS.rewards))
      : true,
    // SMS is a new, cost-per-message channel: like WhatsApp/email a missing
    // row (fresh DB / failed migration) keeps it off until the operator
    // explicitly turns it on.
    smsEnabled: settings.has(PLATFORM_KEYS.sms) ? toBool(settings.get(PLATFORM_KEYS.sms)) : false,
    // The QR loyalty card is live for existing merchants: a missing row keeps
    // it on so deploying the switch never strands an active QR code.
    loyaltyEnabled: settings.has(PLATFORM_KEYS.loyalty)
      ? toBool(settings.get(PLATFORM_KEYS.loyalty))
      : true,
  };
}

/** Per-business switches written by the operator console. */
export async function getBusinessFeatures(env: Env, businessId: string): Promise<FeatureFlags> {
  const row = await env.DB.prepare(
    'SELECT whatsapp_enabled, email_enabled, wheel_design_enabled, rewards_enabled, sms_enabled, loyalty_enabled FROM businesses WHERE id = ? LIMIT 1',
  )
    .bind(businessId)
    .first<{ whatsapp_enabled: number; email_enabled: number; wheel_design_enabled: number; rewards_enabled: number; sms_enabled: number; loyalty_enabled: number }>();

  if (!row) {
    return {
      whatsappEnabled: false,
      emailEnabled: false,
      wheelDesignEnabled: false,
      rewardsEnabled: false,
      smsEnabled: false,
      loyaltyEnabled: true,
    };
  }

  return {
    whatsappEnabled: toBool(row.whatsapp_enabled),
    emailEnabled: toBool(row.email_enabled),
    wheelDesignEnabled: toBool(row.wheel_design_enabled),
    rewardsEnabled: toBool(row.rewards_enabled),
    smsEnabled: toBool(row.sms_enabled),
    loyaltyEnabled: toBool(row.loyalty_enabled),
  };
}

/**
 * Platform-wide switch: upserts the master row AND applies the value to every
 * business at once, so the per-account switches in the operator console stay
 * in sync with the Platform controls card. A single account can still be
 * overridden afterwards from the accounts page.
 */
export async function setPlatformFeature(env: Env, feature: FeatureName, enabled: boolean): Promise<void> {
  const column = PLATFORM_KEYS[feature];
  const value = enabled ? '1' : '0';
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(column, value, new Date().toISOString()),
    env.DB.prepare(`UPDATE businesses SET ${column} = ?, updated_at = ?`).bind(enabled ? 1 : 0, new Date().toISOString()),
  ]);
}

export async function setBusinessFeatures(env: Env, businessId: string, features: Partial<FeatureFlags>): Promise<void> {
  const sets: string[] = [];
  const binds: Array<string | number> = [];

  if (features.whatsappEnabled !== undefined) {
    sets.push('whatsapp_enabled = ?');
    binds.push(features.whatsappEnabled ? 1 : 0);
  }
  if (features.emailEnabled !== undefined) {
    sets.push('email_enabled = ?');
    binds.push(features.emailEnabled ? 1 : 0);
  }
  if (features.wheelDesignEnabled !== undefined) {
    sets.push('wheel_design_enabled = ?');
    binds.push(features.wheelDesignEnabled ? 1 : 0);
  }
  if (features.rewardsEnabled !== undefined) {
    sets.push('rewards_enabled = ?');
    binds.push(features.rewardsEnabled ? 1 : 0);
  }
  if (features.smsEnabled !== undefined) {
    sets.push('sms_enabled = ?');
    binds.push(features.smsEnabled ? 1 : 0);
  }
  if (features.loyaltyEnabled !== undefined) {
    sets.push('loyalty_enabled = ?');
    binds.push(features.loyaltyEnabled ? 1 : 0);
  }
  if (sets.length === 0) return;

  sets.push('updated_at = ?');
  binds.push(new Date().toISOString());

  await env.DB.prepare(`UPDATE businesses SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...binds, businessId)
    .run();
}

export class FeatureDisabledError extends Error {
  readonly feature: FeatureName;

  constructor(feature: FeatureName) {
    super(
      feature === 'whatsapp'
        ? 'WhatsApp marketing is currently disabled by the platform administrator.'
        : feature === 'email'
          ? 'Email marketing is currently disabled by the platform administrator.'
          : feature === 'rewards'
            ? 'Rewards are currently disabled by the platform administrator.'
            : feature === 'sms'
              ? 'SMS marketing is currently disabled by the platform administrator.'
              : feature === 'loyalty'
                ? 'The loyalty card is currently disabled by the platform administrator.'
                : 'Wheel design is currently disabled by the platform administrator.',
    );
    this.name = 'FeatureDisabledError';
    this.feature = feature;
  }
}

/**
 * Effective access = the business switch. The platform master switch only
 * seeds new businesses and bulk-applies via `setPlatformFeature`; a
 * per-account switch always wins for that merchant. Status endpoints return
 * this as `enabled` so the UI can render a disabled banner; every mutation
 * path rejects through `assertFeatureEnabled`.
 */
export async function getEffectiveFeatures(env: Env, businessId: string): Promise<FeatureFlags> {
  return getBusinessFeatures(env, businessId);
}

export async function assertFeatureEnabled(env: Env, businessId: string, feature: FeatureName): Promise<void> {
  const features = await getEffectiveFeatures(env, businessId);
  const enabled =
    feature === 'whatsapp'
      ? features.whatsappEnabled
      : feature === 'email'
        ? features.emailEnabled
        : feature === 'rewards'
          ? features.rewardsEnabled
          : feature === 'sms'
            ? features.smsEnabled
            : feature === 'loyalty'
              ? features.loyaltyEnabled
              : features.wheelDesignEnabled;

  if (!enabled) throw new FeatureDisabledError(feature);
}
