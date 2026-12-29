export type UiLocale = 'fr' | 'en';
export type TemplateLocale = 'fr' | 'ar-TN' | 'en';
export type RetentionTab = 'queue' | 'clients' | 'settings';

export interface RetentionSettings {
  enabled: boolean;
  timezone: string;
  defaultLocale: TemplateLocale;
  fallbackLocale: TemplateLocale;
  windowStartMinute: number;
  windowEndMinute: number;
  automationEnabled: boolean;
  cooldownDays: number;
  postVisitQuietDays: number;
  attributionWindowDays: number;
  overdueGraceDays: number;
  currency: 'TND';
  bookingUrl: string | null;
  updatedAt: string;
}

export interface RetentionService {
  id: string;
  name: string;
  cycleDays: number;
  reminderLeadDays: number;
  defaultPriceMillimes: number;
  active: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RetentionTemplate {
  id: string;
  key: string;
  channel: string;
  locale: TemplateLocale;
  variantKey: string;
  body: string;
  subject: string | null;
  providerTemplateName?: string | null;
  providerTemplateLocale?: string | null;
  providerVariables?: string[] | null;
  active: boolean;
  version: number;
  updatedAt: string;
}

export interface RetentionCustomer {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  preferredLocale: TemplateLocale;
  doNotContact: boolean;
  doNotContactAt: string | null;
  nextContactAfter: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  visitCount?: number;
  lastVisitAt?: string | null;
}

export type CycleStatus = 'pending' | 'sent' | 'converted' | 'skipped' | 'failed' | 'cancelled';
export type DueState = 'upcoming' | 'due' | 'overdue' | 'expired';
export type CycleBlocker =
  | 'disabled'
  | 'do_not_contact'
  | 'expired'
  | 'manual_awaiting_confirmation'
  | 'cooldown'
  | 'not_due_yet'
  | null;

export interface RetentionVisit {
  id: string;
  customerId: string;
  serviceId: string;
  visitedAt: string;
  localDate: string;
  timezone: string;
  serviceName: string;
  cycleDays: number;
  reminderLeadDays: number;
  amountMillimes: number;
  refundedMillimes: number;
  effectiveAmountMillimes: number;
  status: string;
  requestId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RetentionCycle {
  id: string;
  customerId: string;
  serviceId: string;
  sourceVisitId: string;
  status: CycleStatus;
  statusReason: string | null;
  dueDate: string;
  remindFromDate: string;
  sendByDate: string;
  attributionExpiresOn: string | null;
  firstSentAt: string | null;
  contactedChannel: string | null;
  convertedVisitId: string | null;
  conversionType: string | null;
  convertedAt: string | null;
  recoveredAmountMillimes: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface QueueRow {
  id: string;
  customerId: string;
  customerName: string;
  phone: string;
  locale: TemplateLocale;
  serviceId: string;
  serviceName: string;
  visitedAt: string;
  localDate: string;
  amountMillimes: number;
  effectiveAmountMillimes: number;
  dueDate: string;
  remindFromDate: string;
  sendByDate: string;
  status: CycleStatus;
  statusReason: string | null;
  dueState: DueState;
  doNotContact: boolean;
  firstSentAt: string | null;
  contactedChannel: string | null;
  convertedAt: string | null;
  conversionType: string | null;
  recoveredAmountMillimes: number;
  manualOpened: boolean;
  manualConfirmedAt: string | null;
  canOpenManual: boolean;
  canConfirmManual: boolean;
  canSkip: boolean;
  blocker: CycleBlocker;
  manualMessage: string | null;
  waUrl: string | null;
}

export interface RecoveryRate {
  numerator: number;
  denominator: number;
  value: number;
}

export interface KpiData {
  recoveredRevenueMillimes: number;
  clientsWonBack: number;
  recoveryRate: RecoveryRate;
  dueThisWeek: number;
  overdue: number;
  contacted: number;
  delivered: number;
  failed: number;
  manualAwaitingConfirmation: number;
}

export interface KpiPeriod {
  from: string;
  to: string;
  timezone: string;
}

export interface Capabilities {
  manualWhatsApp: boolean;
  automated: boolean;
}

export interface Permissions {
  canManage: boolean;
}

export interface BootstrapData {
  business: { name: string; timezone: string };
  settings: RetentionSettings;
  services: RetentionService[];
  templates: RetentionTemplate[];
  capabilities: Capabilities;
  permissions: Permissions;
  today: string;
}

export interface TemplatePreview {
  body: string;
  characterCount: number;
  waUrl: string;
  warnings: string[];
}

export interface TemplatePreviewSample {
  customerName: string;
  serviceName: string;
  businessName: string;
  dueDate: string;
}

export interface CycleLog {
  id: string;
  cycleId?: string;
  channel?: string;
  kind?: string;
  provider?: string;
  locale?: string | null;
  status?: string;
  templateVersion?: number | null;
  openedAt?: string | null;
  confirmedAt?: string | null;
  sentAt?: string | null;
  deliveredAt?: string | null;
  failedAt?: string | null;
  errorCode?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ManualLinkResult {
  logId: string;
  url: string;
  body: string;
  locale: TemplateLocale;
  openedAt: string;
}

export interface VisitAttribution {
  cycleId?: string;
  recoveredAmountMillimes?: number;
  amountMillimes?: number;
  conversionType?: string | null;
  [key: string]: unknown;
}

export interface CreateVisitResult {
  replay: boolean;
  visit: RetentionVisit;
  customer: RetentionCustomer;
  cycle: RetentionCycle | null;
  closedCycles: unknown;
  attribution: VisitAttribution | null;
}

export interface CustomerDetail {
  customer: RetentionCustomer;
  visits: RetentionVisit[];
  cycles: RetentionCycle[];
}

export interface SettingsUpdate {
  timezone?: string;
  defaultLocale?: TemplateLocale;
  fallbackLocale?: TemplateLocale;
  windowStartMinute?: number;
  windowEndMinute?: number;
  cooldownDays?: number;
  postVisitQuietDays?: number;
  attributionWindowDays?: number;
  overdueGraceDays?: number;
  bookingUrl?: string | null;
  enabled?: boolean;
  automationEnabled?: boolean;
}

export interface ServiceInput {
  name: string;
  cycleDays: number;
  reminderLeadDays: number;
  defaultPriceMillimes: number;
}

export interface VisitInput {
  requestId: string;
  phone: string;
  fullName?: string;
  serviceId: string;
  visitedAt?: string;
  amountMillimes?: number;
}

export interface CustomerPatch {
  fullName?: string;
  email?: string | null;
  preferredLocale?: TemplateLocale;
}

export type OptOutScope = 'all' | 'whatsapp' | 'sms' | 'email';

export interface OptOutResult {
  customer: RetentionCustomer;
  cancelledCycles: number | unknown[];
}
