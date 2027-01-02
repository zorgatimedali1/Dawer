export type UiLocale = 'fr' | 'en';
export type ContentLocale = 'fr' | 'ar-TN' | 'en';
export type LoyaltyTab = 'program' | 'qr' | 'cards' | 'rewards' | 'templates';
export type CreditPeriod = 'day' | 'week' | 'month';
export type ThemeKey = 'classic' | 'minimal' | 'nature' | 'luxe' | 'tunisian';
export type StampIconKey = 'star' | 'heart' | 'coffee' | 'gift' | 'flower' | 'crown';
export type TemplateKey = 'loyalty_welcome' | 'loyalty_reward_ready' | 'loyalty_reward_expiring';
export type CardStatus = 'active' | 'reward_ready' | 'archived';
export type CardFilterStatus = 'all' | CardStatus;
export type RedemptionStatus = 'issued' | 'redeemed' | 'expired' | 'cancelled';
export type EventType =
  | 'join'
  | 'earn'
  | 'adjust'
  | 'reward_issued'
  | 'redeem'
  | 'expire'
  | 'undo'
  | 'cancel_reward';
export type EventSource = 'qr_scan' | 'manual' | 'system';

export interface LoyaltyBusiness {
  name: string;
  logo: string | null;
  timezone: string;
}

export interface LoyaltyServiceOption {
  id: string;
  name: string;
  active: boolean;
}

export interface Permissions {
  canManage: boolean;
  canAdjustCards: boolean;
}

export interface LoyaltyProgram {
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
  stampIcon: StampIconKey;
  retentionServiceId: string | null;
  active: boolean;
  updatedAt: string | null;
}

export interface ProgramResponse {
  program: LoyaltyProgram;
  business: LoyaltyBusiness;
  services: LoyaltyServiceOption[];
  permissions: Permissions;
}

export interface ProgramUpdate {
  name?: string;
  description?: string | null;
  targetStamps?: number;
  welcomeStamp?: boolean;
  creditLimit?: number;
  creditPeriod?: CreditPeriod;
  rewardTitle?: string;
  rewardDescription?: string | null;
  rewardExpiryDays?: number;
  redemptionTtlMinutes?: number;
  themeKey?: ThemeKey;
  primaryColor?: string;
  accentColor?: string;
  stampIcon?: StampIconKey;
  retentionServiceId?: string | null;
  active?: boolean;
}

export interface ThemePreset {
  key: ThemeKey;
  label: string;
  description: string;
  primaryColor: string;
  accentColor: string;
  background: string;
  textColor: string;
  mutedColor: string;
  defaultStampIcon: StampIconKey;
}

export interface PosterTemplateInfo {
  key: string;
  label: string;
  width: number;
  height: number;
  unit: 'mm' | 'px';
}

export interface DesignData {
  themes: ThemePreset[];
  stampIcons: StampIconKey[];
  posterTemplates: PosterTemplateInfo[];
  locales: ContentLocale[];
}

export interface QrCodeItem {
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
}

export interface QrInput {
  label: string | null;
  location: string | null;
  latitude?: number | null;
  longitude?: number | null;
  radiusM?: number;
}

export interface QrPatch {
  label?: string | null;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  radiusM?: number;
  active?: boolean;
}

export interface LoyaltyCardBase {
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
  createdAt: string;
  updatedAt: string;
}

export interface LoyaltyCard extends LoyaltyCardBase {
  fullName: string;
  phone: string;
  preferredLocale: ContentLocale;
  customerId: string;
}

export interface CardEvent {
  id: string;
  type: EventType;
  delta: number;
  source: EventSource;
  note: string | null;
  localDate: string;
  createdAt: string;
}

export interface CardRedemption {
  id: string;
  rewardTitle: string;
  status: RedemptionStatus;
  issuedAt: string;
  codeExpiresAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface CardDetail {
  card: LoyaltyCard;
  events: CardEvent[];
  redemptions: CardRedemption[];
}

export interface AdjustCardInput {
  delta: number;
  reason: string;
  idempotencyKey: string;
}

export interface RedemptionListItem {
  id: string;
  rewardTitle: string;
  status: RedemptionStatus;
  issuedAt: string;
  codeExpiresAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  createdAt: string;
  cardId: string;
  customerFirstName: string;
  customerPhoneMasked: string;
  cardBalance: number;
  cardTargetStamps: number;
  cardStatus: string;
  codeActive: boolean;
  pendingSource?: 'card' | 'redemption';
}

export interface RedemptionsResponse {
  now: string;
  redemptions: RedemptionListItem[];
}

export interface RedemptionValidateResult {
  redemption: CardRedemption;
  card: LoyaltyCardBase;
}

export interface LoyaltyKpis {
  totalCards: number;
  activeCards: number;
  rewardReadyCards: number;
  lifetimeStamps: number;
  totalRedemptions: number;
  pendingRedemptions: number;
  rewardsUnlocked: number;
  rewardsExpired: number;
  rewardsCancelled: number;
  joinEvents: number;
  earnEvents: number;
  scanCount: number;
  joinCount: number;
  rewardedMembers: number;
  redemptionRate: number;
}

export interface LoyaltyTemplate {
  id: string;
  key: TemplateKey;
  channel: string;
  locale: ContentLocale;
  variantKey: string;
  body: string;
  subject: string | null;
  providerTemplateName: string | null;
  providerTemplateLocale: string | null;
  providerVariables: string[] | null;
  active: boolean;
  version: number;
  updatedAt: string;
}

export interface TemplateUpdateInput {
  body: string;
  subject?: string | null;
  providerTemplateName?: string | null;
  providerTemplateLocale?: string | null;
  providerVariables?: string[] | null;
}

export interface TemplatePreviewSample {
  clientName?: string;
  businessName?: string;
  programName?: string;
  balance?: number;
  target?: number;
  unit?: string;
  rewardTitle?: string;
  expiresDate?: string;
  cardUrl?: string;
}

export interface TemplatePreview {
  body: string;
  characterCount: number;
  waUrl: string;
  warnings: string[];
}
