import { apiRequest, buildQuery } from '@/services/http';
import type {
  AdjustCardInput,
  CardDetail,
  CardFilterStatus,
  ContentLocale,
  DesignData,
  LoyaltyCard,
  LoyaltyKpis,
  LoyaltyProgram,
  LoyaltyTemplate,
  ProgramResponse,
  ProgramUpdate,
  QrCodeItem,
  QrInput,
  QrPatch,
  RedemptionValidateResult,
  RedemptionsResponse,
  TemplatePreview,
  TemplatePreviewSample,
  TemplateUpdateInput,
} from './types';

const BASE = '/api/loyalty';

type WithSuccess<T> = T & { success?: boolean };

export const loyaltyApi = {
  getProgram(): Promise<ProgramResponse> {
    return apiRequest<WithSuccess<ProgramResponse>>('GET', `${BASE}/program`);
  },

  updateProgram(patch: ProgramUpdate): Promise<LoyaltyProgram> {
    return apiRequest<WithSuccess<{ program: LoyaltyProgram }>>('PUT', `${BASE}/program`, patch).then(
      (res) => res.program,
    );
  },

  getDesign(): Promise<DesignData> {
    return apiRequest<WithSuccess<DesignData>>('GET', `${BASE}/design`);
  },

  listQr(): Promise<QrCodeItem[]> {
    return apiRequest<WithSuccess<{ qrCodes: QrCodeItem[] }>>('GET', `${BASE}/qr`).then((res) =>
      Array.isArray(res.qrCodes) ? res.qrCodes : [],
    );
  },

  createQr(input: QrInput): Promise<QrCodeItem> {
    return apiRequest<WithSuccess<{ qr: QrCodeItem }>>('POST', `${BASE}/qr`, input).then(
      (res) => res.qr,
    );
  },

  updateQr(id: string, patch: QrPatch): Promise<QrCodeItem> {
    return apiRequest<WithSuccess<{ qr: QrCodeItem }>>(
      'PATCH',
      `${BASE}/qr/${encodeURIComponent(id)}`,
      patch,
    ).then((res) => res.qr);
  },

  deactivateQr(id: string): Promise<QrCodeItem> {
    return apiRequest<WithSuccess<{ qr: QrCodeItem }>>(
      'DELETE',
      `${BASE}/qr/${encodeURIComponent(id)}`,
    ).then((res) => res.qr);
  },

  removeQr(id: string): Promise<void> {
    return apiRequest<WithSuccess<{ deleted: boolean; id: string }>>(
      'DELETE',
      `${BASE}/qr/${encodeURIComponent(id)}?permanent=true`,
    ).then(() => undefined);
  },

  getPosterPhoto(): Promise<string | null> {
    return apiRequest<WithSuccess<{ photo: string | null }>>('GET', `${BASE}/poster/photo`).then(
      (res) => (typeof res.photo === 'string' && res.photo ? res.photo : null),
    );
  },

  uploadPosterPhoto(input: { mimeType: string; dataBase64: string }): Promise<string> {
    return apiRequest<WithSuccess<{ photo: string | null }>>('PUT', `${BASE}/poster/photo`, input).then(
      (res) => {
        if (typeof res.photo !== 'string' || !res.photo) {
          throw new Error('The server did not return the poster photo.');
        }
        return res.photo;
      },
    );
  },

  deletePosterPhoto(): Promise<void> {
    return apiRequest<WithSuccess<{ photo: null }>>('DELETE', `${BASE}/poster/photo`).then(
      () => undefined,
    );
  },

  listCards(params?: { query?: string; status?: CardFilterStatus; limit?: number }): Promise<LoyaltyCard[]> {
    const query = params?.query ?? '';
    const status = params?.status && params.status !== 'all' ? params.status : undefined;
    const limit = params?.limit ?? 100;
    return apiRequest<WithSuccess<{ cards: LoyaltyCard[] }>>(
      'GET',
      `${BASE}/cards${buildQuery({ query: query || undefined, status, limit })}`,
    ).then((res) => (Array.isArray(res.cards) ? res.cards : []));
  },

  getCard(id: string): Promise<CardDetail> {
    return apiRequest<WithSuccess<CardDetail>>('GET', `${BASE}/cards/${encodeURIComponent(id)}`);
  },

  adjustCard(id: string, input: AdjustCardInput): Promise<CardDetail & { replayed?: boolean }> {
    return apiRequest<WithSuccess<CardDetail & { replayed?: boolean }>>(
      'POST',
      `${BASE}/cards/${encodeURIComponent(id)}/adjust`,
      input,
    );
  },

  cancelReward(id: string, reason?: string): Promise<CardDetail> {
    const body = reason && reason.trim() ? { reason: reason.trim() } : {};
    return apiRequest<WithSuccess<CardDetail>>(
      'POST',
      `${BASE}/cards/${encodeURIComponent(id)}/cancel-reward`,
      body,
    );
  },

  listRedemptions(status: 'pending' | 'history' | 'all' = 'all', limit = 100): Promise<RedemptionsResponse> {
    return apiRequest<WithSuccess<RedemptionsResponse>>(
      'GET',
      `${BASE}/redemptions${buildQuery({ status, limit })}`,
    ).then((res) => ({
      now: typeof res.now === 'string' ? res.now : new Date().toISOString(),
      redemptions: Array.isArray(res.redemptions) ? res.redemptions : [],
    }));
  },

  validateRedemption(
    input: string | { code: string } | { cardId: string },
  ): Promise<RedemptionValidateResult> {
    const body = typeof input === 'string' ? { code: input } : input;
    return apiRequest<WithSuccess<RedemptionValidateResult>>(
      'POST',
      `${BASE}/redemptions/validate`,
      body,
    ).then((res) => ({ redemption: res.redemption, card: res.card }));
  },

  getKpis(): Promise<LoyaltyKpis> {
    return apiRequest<WithSuccess<{ kpis: LoyaltyKpis }>>('GET', `${BASE}/kpis`).then((res) => res.kpis);
  },

  listTemplates(): Promise<LoyaltyTemplate[]> {
    return apiRequest<WithSuccess<{ templates: LoyaltyTemplate[] }>>('GET', `${BASE}/templates`).then(
      (res) => (Array.isArray(res.templates) ? res.templates : []),
    );
  },

  updateTemplate(
    key: string,
    locale: ContentLocale,
    input: TemplateUpdateInput,
  ): Promise<LoyaltyTemplate> {
    return apiRequest<WithSuccess<{ template: LoyaltyTemplate }>>(
      'PUT',
      `${BASE}/templates/${encodeURIComponent(key)}/${encodeURIComponent(locale)}`,
      input,
    ).then((res) => res.template);
  },

  previewTemplate(
    body: string,
    locale: ContentLocale,
    sample?: TemplatePreviewSample,
  ): Promise<TemplatePreview> {
    const payload: { body: string; locale: ContentLocale; sample?: TemplatePreviewSample } = {
      body,
      locale,
    };
    if (sample) payload.sample = sample;
    return apiRequest<WithSuccess<{ preview: TemplatePreview }>>(
      'POST',
      `${BASE}/templates/preview`,
      payload,
    ).then((res) => res.preview);
  },
};

export default loyaltyApi;
