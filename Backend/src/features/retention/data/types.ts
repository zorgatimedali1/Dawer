export type Locale = 'fr' | 'ar-TN' | 'en';

export type SettingsRow = {
  business_id: string;
  enabled: number;
  timezone: string;
  default_locale: Locale;
  fallback_locale: Locale;
  send_window_start_minute: number;
  send_window_end_minute: number;
  automation_enabled: number;
  cooldown_days: number;
  post_visit_quiet_days: number;
  attribution_window_days: number;
  overdue_grace_days: number;
  currency: string;
  data_retention_months: number;
  booking_url: string | null;
  updated_by_user_id: string | null;
  created_at: string;
  updated_at: string;
};

export type ServiceRow = {
  id: string;
  business_id: string;
  name: string;
  cycle_days: number;
  reminder_lead_days: number;
  default_price_millimes: number;
  active: number;
  archived_at: string | null;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
};

export type TemplateRow = {
  id: string;
  business_id: string;
  key: string;
  channel: string;
  locale: Locale;
  variant_key: string;
  body: string;
  subject: string | null;
  provider_template_name: string | null;
  provider_template_locale: string | null;
  provider_variables: string | null;
  status: string;
  version: number;
  active: number;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
};

export type CustomerRow = {
  id: string;
  business_id: string;
  full_name: string;
  phone_e164: string;
  email: string | null;
  preferred_locale: Locale;
  marketing_customer_id: string | null;
  next_contact_after: string | null;
  do_not_contact_at: string | null;
  do_not_contact_reason: string | null;
  status: string;
  created_at: string;
  updated_at: string;
};

export type VisitRow = {
  id: string;
  business_id: string;
  customer_id: string;
  service_id: string;
  visited_at: string;
  local_date: string;
  timezone: string;
  service_name_snapshot: string;
  cycle_days_snapshot: number;
  lead_days_snapshot: number;
  amount_millimes: number;
  refunded_millimes: number;
  currency: string;
  source: string;
  created_by_user_id: string | null;
  request_id: string | null;
  status: string;
  voided_at: string | null;
  voided_by_user_id: string | null;
  void_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type CycleRow = {
  id: string;
  business_id: string;
  customer_id: string;
  service_id: string;
  source_visit_id: string;
  status: string;
  status_reason: string | null;
  due_date: string;
  remind_from_date: string;
  send_by_date: string;
  attribution_expires_on: string | null;
  first_sent_at: string | null;
  contacted_channel: string | null;
  converted_visit_id: string | null;
  conversion_type: string | null;
  converted_at: string | null;
  recovered_amount_millimes: number;
  conversion_reversed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LogRow = {
  id: string;
  business_id: string;
  cycle_id: string;
  customer_id: string;
  channel: string;
  provider: string;
  kind: string;
  template_id: string | null;
  template_version: number | null;
  locale: Locale | null;
  message_hash: string | null;
  idempotency_key: string;
  status: string;
  attempt_count: number;
  next_attempt_at: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  provider_message_id: string | null;
  provider_status_at: string | null;
  error_code: string | null;
  error_class: string | null;
  opened_at: string | null;
  confirmed_at: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  failed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SerializedSettings = {
  enabled: boolean;
  timezone: string;
  defaultLocale: Locale;
  fallbackLocale: Locale;
  windowStartMinute: number;
  windowEndMinute: number;
  automationEnabled: boolean;
  cooldownDays: number;
  postVisitQuietDays: number;
  attributionWindowDays: number;
  overdueGraceDays: number;
  currency: string;
  bookingUrl: string | null;
  updatedAt: string;
};

export type SerializedService = {
  id: string;
  name: string;
  cycleDays: number;
  reminderLeadDays: number;
  defaultPriceMillimes: number;
  active: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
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

export type SerializedCustomer = {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  preferredLocale: Locale;
  doNotContact: boolean;
  doNotContactAt: string | null;
  nextContactAfter: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type SerializedVisit = {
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
};

export type SerializedCycle = {
  id: string;
  customerId: string;
  serviceId: string;
  sourceVisitId: string;
  status: string;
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
  createdAt: string;
  updatedAt: string;
};

export type SerializedLog = {
  id: string;
  cycleId: string;
  channel: string;
  kind: string;
  provider: string;
  status: string;
  locale: Locale | null;
  templateVersion: number | null;
  errorCode: string | null;
  openedAt: string | null;
  confirmedAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
