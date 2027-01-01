import { parseProviderVariables } from '../../retention/domain/templates';
import { nextCreditAtIso, periodKeyFor } from '../domain/periods';
import { themePreset } from '../domain/themes';
import type {
  CardRow,
  EventRow,
  ProgramRow,
  QrCodeRow,
  RedemptionRow,
  SerializedCard,
  SerializedEvent,
  SerializedProgram,
  SerializedQrCode,
  SerializedRedemption,
  SerializedTemplate,
  ThemePreset,
  ThemeKey,
  CreditPeriod,
  StampIcon,
} from './types';
import type { TemplateRow } from '../../retention/data/types';

export const DEFAULT_REWARD_TITLE = 'Récompense fidélité';
export const DEFAULT_REWARD_DESCRIPTION = 'Une récompense offerte par votre commerçant.';

export function defaultProgramName(businessName: string): string {
  const name = businessName.trim();
  return name ? `Carte de fidélité ${name}` : 'Carte de fidélité';
}

export function serializeProgram(
  row: ProgramRow | null,
  businessName: string,
): SerializedProgram {
  if (!row) {
    const theme = themePreset('classic');
    return {
      exists: false,
      name: defaultProgramName(businessName),
      description: 'Cumulez des tampons à chaque visite et profitez de votre récompense.',
      mode: 'stamps',
      targetStamps: 8,
      welcomeStamp: false,
      creditLimit: 1,
      creditPeriod: 'day',
      rewardTitle: DEFAULT_REWARD_TITLE,
      rewardDescription: DEFAULT_REWARD_DESCRIPTION,
      rewardExpiryDays: 30,
      redemptionTtlMinutes: 10,
      themeKey: theme.key,
      primaryColor: theme.primaryColor,
      accentColor: theme.accentColor,
      stampIcon: theme.defaultStampIcon,
      retentionServiceId: null,
      active: true,
      updatedAt: null,
    };
  }
  return {
    exists: true,
    name: row.name,
    description: row.description,
    mode: row.mode,
    targetStamps: Number(row.target_stamps),
    welcomeStamp: Number(row.welcome_stamp) === 1,
    creditLimit: Number(row.credit_limit),
    creditPeriod: row.credit_period,
    rewardTitle: row.reward_title,
    rewardDescription: row.reward_description,
    rewardExpiryDays: Number(row.reward_expiry_days),
    redemptionTtlMinutes: Number(row.redemption_ttl_minutes),
    themeKey: row.theme_key,
    primaryColor: row.primary_color,
    accentColor: row.accent_color,
    stampIcon: row.stamp_icon,
    retentionServiceId: row.retention_service_id,
    active: Number(row.active) === 1,
    updatedAt: row.updated_at,
  };
}

export function serializePublicTheme(program: SerializedProgram): ThemePreset {
  const preset = themePreset(program.themeKey);
  return {
    ...preset,
    primaryColor: program.primaryColor,
    accentColor: program.accentColor,
    defaultStampIcon: program.stampIcon,
  };
}

export function serializeQrCode(row: QrCodeRow): SerializedQrCode {
  return {
    id: row.id,
    publicCode: row.public_code,
    label: row.label,
    location: row.location,
    latitude: row.latitude === null || row.latitude === undefined ? null : Number(row.latitude),
    longitude:
      row.longitude === null || row.longitude === undefined ? null : Number(row.longitude),
    radiusM: Number(row.radius_m ?? 150),
    active: Number(row.active) === 1,
    scanCount: Number(row.scan_count),
    joinCount: Number(row.join_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function firstNameOf(fullName: string): string {
  const trimmed = fullName.trim();
  if (!trimmed) return '';
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

export function serializeCard(
  row: CardRow,
  program: Pick<ProgramRow, 'target_stamps' | 'credit_limit' | 'credit_period' | 'active'>,
  firstName: string,
  now: Date = new Date(),
  timeZone = 'Africa/Tunis',
): SerializedCard {
  const target = Number(program.target_stamps);
  const balance = Number(row.balance);
  const periodKey = periodKeyFor(now, timeZone, program.credit_period as CreditPeriod);
  const periodCount =
    row.credit_period_key === periodKey ? Number(row.credit_period_count) : 0;
  const limitReached = periodCount >= Number(program.credit_limit);
  const nextCreditAt =
    row.status === 'active' && limitReached
      ? nextCreditAtIso(now, timeZone, program.credit_period as CreditPeriod)
      : null;
  return {
    id: row.id,
    firstName,
    balance,
    targetStamps: target,
    lifetimeStamps: Number(row.lifetime_stamps),
    status: row.status,
    rewardReady: row.status === 'reward_ready',
    rewardUnlockedAt: row.reward_unlocked_at,
    rewardExpiresAt: row.reward_expires_at,
    lastCreditAt: row.last_credit_at,
    lastScanAt: row.last_scan_at,
    nextCreditAt,
    stampsRemaining: Math.max(0, target - balance),
    welcomeStampPending: Number(row.welcome_stamp_pending ?? 0) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeEvent(row: EventRow): SerializedEvent {
  return {
    id: row.id,
    type: row.type,
    delta: Number(row.delta),
    source: row.source,
    note: row.note,
    localDate: row.local_date,
    createdAt: row.created_at,
  };
}

export function serializeRedemption(row: RedemptionRow): SerializedRedemption {
  return {
    id: row.id,
    rewardTitle: row.reward_title_snapshot,
    status: row.status,
    issuedAt: row.issued_at,
    codeExpiresAt: row.code_expires_at,
    expiresAt: row.expires_at,
    redeemedAt: row.redeemed_at,
    createdAt: row.created_at,
  };
}

export function serializeLoyaltyTemplate(row: TemplateRow): SerializedTemplate {
  return {
    id: row.id,
    key: row.key,
    channel: row.channel,
    locale: row.locale,
    variantKey: row.variant_key,
    body: row.body,
    subject: row.subject,
    providerTemplateName: row.provider_template_name,
    providerTemplateLocale: row.provider_template_locale,
    providerVariables: parseProviderVariables(row.provider_variables),
    active: Number(row.active) === 1,
    version: Number(row.version),
    updatedAt: row.updated_at,
  };
}

export const THEME_KEY_FALLBACK: ThemeKey = 'classic';
export const STAMP_ICON_FALLBACK: StampIcon = 'star';
