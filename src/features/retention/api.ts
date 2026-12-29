import { apiRequest, buildQuery } from '@/services/http';
import type {
  BootstrapData,
  CreateVisitResult,
  CustomerDetail,
  CustomerPatch,
  CycleLog,
  KpiData,
  KpiPeriod,
  ManualLinkResult,
  OptOutResult,
  OptOutScope,
  QueueRow,
  RetentionCustomer,
  RetentionCycle,
  RetentionService,
  RetentionSettings,
  RetentionTemplate,
  ServiceInput,
  SettingsUpdate,
  TemplateLocale,
  TemplatePreview,
  TemplatePreviewSample,
  VisitInput,
} from './types';

const BASE = '/api/retention';

type WithSuccess<T> = T & { success?: boolean };

export const retentionApi = {
  getBootstrap(): Promise<BootstrapData> {
    return apiRequest<WithSuccess<BootstrapData>>('GET', `${BASE}/bootstrap`);
  },

  updateSettings(patch: SettingsUpdate): Promise<RetentionSettings> {
    return apiRequest<{ success?: boolean; settings: RetentionSettings }>(
      'PUT',
      `${BASE}/settings`,
      patch,
    ).then((res) => res.settings);
  },

  createService(input: ServiceInput): Promise<RetentionService> {
    return apiRequest<{ success?: boolean; service: RetentionService }>(
      'POST',
      `${BASE}/services`,
      input,
    ).then((res) => res.service);
  },

  updateService(id: string, input: Partial<ServiceInput>): Promise<RetentionService> {
    return apiRequest<{ success?: boolean; service: RetentionService }>(
      'PATCH',
      `${BASE}/services/${encodeURIComponent(id)}`,
      input,
    ).then((res) => res.service);
  },

  archiveService(id: string): Promise<void> {
    return apiRequest<{ success?: boolean }>(
      'DELETE',
      `${BASE}/services/${encodeURIComponent(id)}`,
    ).then(() => undefined);
  },

  updateTemplate(
    locale: TemplateLocale,
    body: string,
    provider?: {
      providerTemplateName?: string | null;
      providerTemplateLocale?: string | null;
      providerVariables?: string[] | null;
    },
  ): Promise<RetentionTemplate> {
    return apiRequest<{ success?: boolean; template: RetentionTemplate }>(
      'PUT',
      `${BASE}/templates/winback/manual_whatsapp/${encodeURIComponent(locale)}`,
      { body, ...(provider ?? {}) },
    ).then((res) => res.template);
  },

  previewTemplate(
    body: string,
    locale: TemplateLocale,
    sample?: TemplatePreviewSample,
  ): Promise<TemplatePreview> {
    return apiRequest<{ success?: boolean; preview: TemplatePreview }>(
      'POST',
      `${BASE}/templates/preview`,
      sample ? { body, locale, sample } : { body, locale },
    ).then((res) => res.preview);
  },

  lookupCustomer(phone: string): Promise<RetentionCustomer | null> {
    return apiRequest<{ success?: boolean; match: RetentionCustomer | null }>(
      'GET',
      `${BASE}/customers/lookup${buildQuery({ phone })}`,
    ).then((res) => res.match ?? null);
  },

  listCustomers(query?: string, limit = 100): Promise<RetentionCustomer[]> {
    return apiRequest<{ success?: boolean; customers: RetentionCustomer[] }>(
      'GET',
      `${BASE}/customers${buildQuery({ query, limit })}`,
    ).then((res) => (Array.isArray(res.customers) ? res.customers : []));
  },

  getCustomer(id: string): Promise<CustomerDetail> {
    return apiRequest<{ success?: boolean } & CustomerDetail>(
      'GET',
      `${BASE}/customers/${encodeURIComponent(id)}`,
    );
  },

  patchCustomer(id: string, patch: CustomerPatch): Promise<RetentionCustomer> {
    return apiRequest<{ success?: boolean; customer: RetentionCustomer }>(
      'PATCH',
      `${BASE}/customers/${encodeURIComponent(id)}`,
      patch,
    ).then((res) => res.customer);
  },

  optOutCustomer(
    id: string,
    input: { scope: OptOutScope; source?: string; note?: string },
  ): Promise<OptOutResult> {
    return apiRequest<{ success?: boolean } & OptOutResult>(
      'POST',
      `${BASE}/customers/${encodeURIComponent(id)}/opt-out`,
      input,
    );
  },

  createVisit(input: VisitInput): Promise<CreateVisitResult> {
    return apiRequest<{ success?: boolean } & CreateVisitResult>('POST', `${BASE}/visits`, input);
  },

  getQueue(view: 'open' | 'closed' | 'all' = 'all', limit = 200): Promise<{ rows: QueueRow[]; total: number; today: string }> {
    return apiRequest<{ success?: boolean; rows: QueueRow[]; total: number; today: string }>(
      'GET',
      `${BASE}/queue${buildQuery({ view, limit })}`,
    ).then((res) => ({
      rows: Array.isArray(res.rows) ? res.rows : [],
      total: typeof res.total === 'number' ? res.total : Array.isArray(res.rows) ? res.rows.length : 0,
      today: res.today,
    }));
  },

  createManualLink(cycleId: string, locale?: TemplateLocale): Promise<ManualLinkResult> {
    return apiRequest<{ success?: boolean } & ManualLinkResult>(
      'POST',
      `${BASE}/cycles/${encodeURIComponent(cycleId)}/manual-link`,
      locale ? { locale } : {},
    );
  },

  confirmManual(cycleId: string, logId: string): Promise<RetentionCycle> {
    return apiRequest<{ success?: boolean; cycle: RetentionCycle }>(
      'POST',
      `${BASE}/cycles/${encodeURIComponent(cycleId)}/manual-confirm`,
      { logId },
    ).then((res) => res.cycle);
  },

  skipCycle(cycleId: string, reason?: string): Promise<RetentionCycle> {
    return apiRequest<{ success?: boolean; cycle: RetentionCycle }>(
      'POST',
      `${BASE}/cycles/${encodeURIComponent(cycleId)}/skip`,
      reason ? { reason } : {},
    ).then((res) => res.cycle);
  },

  getCycleLogs(cycleId: string): Promise<CycleLog[]> {
    return apiRequest<{ success?: boolean; logs: CycleLog[] }>(
      'GET',
      `${BASE}/cycles/${encodeURIComponent(cycleId)}/logs`,
    ).then((res) => (Array.isArray(res.logs) ? res.logs.filter((l): l is CycleLog => Boolean(l && typeof l === 'object')) : []));
  },

  getKpis(from?: string, to?: string): Promise<{ period: KpiPeriod; kpis: KpiData }> {
    return apiRequest<{ success?: boolean; period: KpiPeriod; kpis: KpiData }>(
      'GET',
      `${BASE}/kpis${buildQuery({ from, to })}`,
    );
  },
};

export default retentionApi;
