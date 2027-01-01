export type LoyaltyLocale = 'fr' | 'ar-TN' | 'en';

export type LoyaltyThemeKey = 'classic' | 'minimal' | 'nature' | 'luxe' | 'tunisian';

export type LoyaltyStampIcon = 'star' | 'heart' | 'coffee' | 'gift' | 'flower' | 'crown';

export type LoyaltyCreditPeriod = 'day' | 'week' | 'month';

export type LoyaltyCardStatus = 'active' | 'reward_ready' | 'archived';

export interface PublicTheme {
  key: LoyaltyThemeKey;
  label: string;
  description: string;
  primaryColor: string;
  accentColor: string;
  background: string;
  textColor: string;
  mutedColor: string;
  defaultStampIcon: LoyaltyStampIcon;
}

export interface PublicProgram {
  mode: 'stamps';
  name: string;
  description: string | null;
  targetStamps: number;
  welcomeStamp: boolean;
  creditLimit: number;
  creditPeriod: LoyaltyCreditPeriod;
  rewardTitle: string;
  rewardDescription: string | null;
  rewardExpiryDays: number;
  redemptionTtlMinutes: number;
  themeKey: LoyaltyThemeKey;
  primaryColor: string;
  accentColor: string;
  stampIcon: LoyaltyStampIcon;
  theme: PublicTheme;
}

export interface PublicBusiness {
  name: string;
  logo: string | null;
}

export interface PublicQr {
  publicCode: string;
  label: string | null;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
}

export type JoinOtpPurpose = 'claim' | 'consent' | 'new_device';

export interface PublicLoyaltyConfig {
  program: PublicProgram;
  business: PublicBusiness;
  qr: PublicQr;
  turnstileSiteKey: string | null;
}

export interface LoyaltyCard {
  id: string;
  firstName: string;
  balance: number;
  targetStamps: number;
  lifetimeStamps: number;
  status: LoyaltyCardStatus;
  rewardReady: boolean;
  rewardUnlockedAt: string | null;
  rewardExpiresAt: string | null;
  lastCreditAt: string | null;
  lastScanAt: string | null;
  nextCreditAt: string | null;
  stampsRemaining: number;
  welcomeStampPending?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface JoinResponse {
  token: string;
  tokenExpiresAt: string;
  card: LoyaltyCard;
  program: PublicProgram;
  business: PublicBusiness;
  qr: PublicQr;
  created: boolean;
}

export interface JoinOtpRequiredResponse {
  otpRequired: true;
  challengeId: string;
  phoneMasked: string;
  expiresAt: string;
  purpose: JoinOtpPurpose;
}

export type JoinResult = JoinResponse | JoinOtpRequiredResponse;

export interface VerifyJoinInput {
  challengeId: string;
  code: string;
}

export interface CardResponse {
  card: LoyaltyCard;
  program: PublicProgram;
  business: PublicBusiness;
  qr: PublicQr;
  turnstileSiteKey: string | null;
}

export interface CreditResponse {
  card: LoyaltyCard;
  rewardUnlocked: boolean;
  replayed: boolean;
}

export interface PublicRedemption {
  id: string;
  rewardTitle: string;
  status: string;
  issuedAt: string;
  codeExpiresAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  createdAt: string;
}

export interface RedemptionResponse {
  code: string;
  codeExpiresAt: string;
  expiresAt: string;
  redemption: PublicRedemption;
  card: LoyaltyCard;
}

export interface JoinInput {
  firstName: string;
  phone: string;
  acceptTerms: true;
  whatsappConsent?: boolean;
  locale?: LoyaltyLocale;
  turnstileToken?: string;
}

export interface CreditInput {
  token: string;
  requestId: string;
  turnstileToken?: string;
  latitude?: number;
  longitude?: number;
}

export interface LoyaltyApiErrorPayload {
  message?: string;
  error?: string;
  details?: unknown;
}

export interface ZodFlattenDetails {
  formErrors?: string[];
  fieldErrors?: Record<string, string[] | undefined>;
}

export interface Palette {
  primary: string;
  accent: string;
  background: string;
  textColor: string;
  mutedColor: string;
  stampIcon: LoyaltyStampIcon;
}

export interface RedemptionState {
  code: string;
  codeExpiresAt: string;
  expiresAt: string;
  expired: boolean;
}
