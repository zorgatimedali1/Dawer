import type { Locale } from '../../retention/data/types';

export type { Locale };

export type CreditPeriod = 'day' | 'week' | 'month';
export type ThemeKey = 'classic' | 'minimal' | 'nature' | 'luxe' | 'tunisian';
export type StampIcon = 'star' | 'heart' | 'coffee' | 'gift' | 'flower' | 'crown';
export type CardStatus = 'active' | 'reward_ready' | 'archived';
export type LoyaltyEventType =
  | 'join'
  | 'earn'
  | 'adjust'
  | 'reward_issued'
  | 'redeem'
  | 'expire'
  | 'undo'
  | 'cancel_reward';
export type LoyaltyEventSource = 'qr_scan' | 'manual' | 'system';
export type RedemptionStatus = 'issued' | 'redeemed' | 'expired' | 'cancelled';
export type NotificationKind =
  | 'loyalty_welcome'
  | 'loyalty_reward_ready'
  | 'loyalty_reward_expiring';
export type NotificationStatus =
  | 'queued'
  | 'sending'
  | 'retry_wait'
  | 'accepted'
  | 'delivered'
  | 'failed'
  | 'suppressed'
  | 'ambiguous';

export type ProgramRow = {
  business_id: string;
  name: string;
  description: string | null;
  mode: 'stamps';
  target_stamps: number;
  welcome_stamp: number;
  credit_limit: number;
  credit_period: CreditPeriod;
  reward_title: string;
  reward_description: string | null;
  reward_expiry_days: number;
  redemption_ttl_minutes: number;
  theme_key: ThemeKey;
  primary_color: string;
  accent_color: string;
  stamp_icon: StampIcon;
  retention_service_id: string | null;
  active: number;
  updated_by_user_id: string | null;
  created_at: string;
  updated_at: string;
};

export type QrCodeRow = {
  id: string;
  business_id: string;
  public_code: string;
  label: string | null;
  location: string | null;
  active: number;
  scan_count: number;
  join_count: number;
  created_at: string;
  updated_at: string;
  latitude: number | null;
  longitude: number | null;
  radius_m: number;
};

export type CardRow = {
  id: string;
  business_id: string;
  customer_id: string;
  balance: number;
  lifetime_stamps: number;
  status: CardStatus;
  credit_period_key: string;
  credit_period_count: number;
  last_credit_at: string | null;
  last_scan_at: string | null;
  reward_unlocked_at: string | null;
  reward_expires_at: string | null;
  joined_via_qr_id: string | null;
  created_at: string;
  updated_at: string;
  welcome_stamp_pending: number;
};

export type EventRow = {
  id: string;
  business_id: string;
  card_id: string;
  type: LoyaltyEventType;
  delta: number;
  source: LoyaltyEventSource;
  qr_code_id: string | null;
  actor_user_id: string | null;
  note: string | null;
  idempotency_key: string;
  local_date: string;
  metadata: string | null;
  created_at: string;
};

export type RedemptionRow = {
  id: string;
  business_id: string;
  card_id: string;
  reward_title_snapshot: string;
  code_hash: string;
  status: RedemptionStatus;
  issued_at: string;
  code_expires_at: string;
  expires_at: string;
  redeemed_at: string | null;
  redeemed_by_user_id: string | null;
  created_at: string;
  updated_at: string;
};

export type OutboxRow = {
  id: string;
  business_id: string;
  card_id: string;
  customer_id: string;
  kind: NotificationKind;
  locale: Locale;
  template_id: string | null;
  template_version: number | null;
  status: NotificationStatus;
  attempt_count: number;
  due_at: string | null;
  next_attempt_at: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  provider_message_id: string | null;
  last_error: string | null;
  idempotency_key: string;
  sent_at: string | null;
  delivered_at: string | null;
  failed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ThemePreset = {
  key: ThemeKey;
  label: string;
  description: string;
  primaryColor: string;
  accentColor: string;
  background: string;
  textColor: string;
  mutedColor: string;
  defaultStampIcon: StampIcon;
};

export type SerializedProgram = {
  exists: boolean;
  name: string;
  description: string | null;
  mode: 'stamps';
  targetStamps: number;
  welcomeStamp: boolean;
  creditLimit: number;
  creditPeriod: CreditPeriod;
  rewardTitle: string;
  rewardDescription: string | null;
  rewardExpiryDays: number;
  redemptionTtlMinutes: number;
  themeKey: ThemeKey;
  primaryColor: string;
  accentColor: string;
  stampIcon: StampIcon;
  retentionServiceId: string | null;
  active: boolean;
  updatedAt: string | null;
};

export type SerializedQrCode = {
  id: string;
  publicCode: string;
  label: string | null;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
  active: boolean;
  scanCount: number;
  joinCount: number;
  createdAt: string;
  updatedAt: string;
};

export type SerializedCard = {
  id: string;
  firstName: string;
  balance: number;
  targetStamps: number;
  lifetimeStamps: number;
  status: CardStatus;
  rewardReady: boolean;
  rewardUnlockedAt: string | null;
  rewardExpiresAt: string | null;
  lastCreditAt: string | null;
  lastScanAt: string | null;
  nextCreditAt: string | null;
  stampsRemaining: number;
  welcomeStampPending: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SerializedEvent = {
  id: string;
  type: LoyaltyEventType;
  delta: number;
  source: LoyaltyEventSource;
  note: string | null;
  localDate: string;
  createdAt: string;
};

export type SerializedRedemption = {
  id: string;
  rewardTitle: string;
  status: RedemptionStatus;
  issuedAt: string;
  codeExpiresAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  createdAt: string;
};

export type SerializedTemplate = {
  id: string;
  key: string;
  channel: string;
  locale: Locale;
  variantKey: string;
  body: string;
  subject: string | null;
  providerTemplateName: string | null;
  providerTemplateLocale: string | null;
  providerVariables: string[] | null;
  active: boolean;
  version: number;
  updatedAt: string;
};
