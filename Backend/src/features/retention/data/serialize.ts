import { parseProviderVariables } from '../domain/templates';
import type {
  CycleRow,
  CustomerRow,
  LogRow,
  SerializedCycle,
  SerializedCustomer,
  SerializedLog,
  SerializedService,
  SerializedSettings,
  SerializedTemplate,
  SerializedVisit,
  ServiceRow,
  SettingsRow,
  TemplateRow,
  VisitRow,
} from './types';

export function serializeSettings(row: SettingsRow): SerializedSettings {
  return {
    enabled: Number(row.enabled) === 1,
    timezone: row.timezone,
    defaultLocale: row.default_locale,
    fallbackLocale: row.fallback_locale,
    windowStartMinute: Number(row.send_window_start_minute),
    windowEndMinute: Number(row.send_window_end_minute),
    automationEnabled: Number(row.automation_enabled) === 1,
    cooldownDays: Number(row.cooldown_days),
    postVisitQuietDays: Number(row.post_visit_quiet_days),
    attributionWindowDays: Number(row.attribution_window_days),
    overdueGraceDays: Number(row.overdue_grace_days),
    currency: row.currency,
    bookingUrl: row.booking_url,
    updatedAt: row.updated_at,
  };
}

export function serializeService(row: ServiceRow): SerializedService {
  return {
    id: row.id,
    name: row.name,
    cycleDays: Number(row.cycle_days),
    reminderLeadDays: Number(row.reminder_lead_days),
    defaultPriceMillimes: Number(row.default_price_millimes),
    active: Number(row.active) === 1,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeTemplate(row: TemplateRow): SerializedTemplate {
  return {
    id: row.id,
    key: row.key,
    channel: row.channel,
    locale: row.locale,
    variantKey: row.variant_key,
    body: row.body,
    subject: row.subject,
    providerTemplateName: row.provider_template_name ?? null,
    providerTemplateLocale: row.provider_template_locale ?? null,
    providerVariables: parseProviderVariables(row.provider_variables),
    active: Number(row.active) === 1,
    version: Number(row.version),
    updatedAt: row.updated_at,
  };
}

export function serializeCustomer(row: CustomerRow): SerializedCustomer {
  return {
    id: row.id,
    fullName: row.full_name,
    phone: row.phone_e164,
    email: row.email,
    preferredLocale: row.preferred_locale,
    doNotContact: row.do_not_contact_at !== null && row.do_not_contact_at !== undefined,
    doNotContactAt: row.do_not_contact_at,
    nextContactAfter: row.next_contact_after,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function effectiveAmount(amountMillimes: number, refundedMillimes: number): number {
  return Math.max(0, Number(amountMillimes ?? 0) - Number(refundedMillimes ?? 0));
}

export function serializeVisit(row: VisitRow): SerializedVisit {
  const amount = Number(row.amount_millimes ?? 0);
  const refunded = Number(row.refunded_millimes ?? 0);
  return {
    id: row.id,
    customerId: row.customer_id,
    serviceId: row.service_id,
    visitedAt: row.visited_at,
    localDate: row.local_date,
    timezone: row.timezone,
    serviceName: row.service_name_snapshot,
    cycleDays: Number(row.cycle_days_snapshot),
    reminderLeadDays: Number(row.lead_days_snapshot),
    amountMillimes: amount,
    refundedMillimes: refunded,
    effectiveAmountMillimes: effectiveAmount(amount, refunded),
    status: row.status,
    requestId: row.request_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeCycle(row: CycleRow): SerializedCycle {
  return {
    id: row.id,
    customerId: row.customer_id,
    serviceId: row.service_id,
    sourceVisitId: row.source_visit_id,
    status: row.status,
    statusReason: row.status_reason,
    dueDate: row.due_date,
    remindFromDate: row.remind_from_date,
    sendByDate: row.send_by_date,
    attributionExpiresOn: row.attribution_expires_on,
    firstSentAt: row.first_sent_at,
    contactedChannel: row.contacted_channel,
    convertedVisitId: row.converted_visit_id,
    conversionType: row.conversion_type,
    convertedAt: row.converted_at,
    recoveredAmountMillimes: Number(row.recovered_amount_millimes ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeLog(row: LogRow): SerializedLog {
  return {
    id: row.id,
    cycleId: row.cycle_id,
    channel: row.channel,
    kind: row.kind,
    provider: row.provider,
    status: row.status,
    locale: row.locale,
    templateVersion: row.template_version === null || row.template_version === undefined
      ? null
      : Number(row.template_version),
    errorCode: row.error_code ?? null,
    openedAt: row.opened_at,
    confirmedAt: row.confirmed_at,
    sentAt: row.sent_at,
    deliveredAt: row.delivered_at ?? null,
    failedAt: row.failed_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
