import type {
  CardResponse,
  CreditInput,
  CreditResponse,
  JoinInput,
  JoinResponse,
  PublicLoyaltyConfig,
  RedemptionResponse,
} from './types';

const API_BASE = '/api/public/loyalty';

/**
 * Error thrown by the public loyalty endpoints. Kept separate from the
 * merchant API helper so a public 401 (expired card token) never clears the
 * merchant auth state of a logged-in browser.
 */
export class LoyaltyApiError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'LoyaltyApiError';
    this.status = status;
    this.details = details;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function parseJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

async function publicRequest<T>(code: string, suffix: string, init?: RequestInit): Promise<T> {
  const url = `${API_BASE}/${encodeURIComponent(code)}${suffix}`;
  const headers: Record<string, string> = {};
  if (init?.body !== undefined) headers['content-type'] = 'application/json';

  // Network failures bubble as a non-API error so callers can show the
  // localized "check your connection" state with a retry button.
  const response = await fetch(url, {
    ...init,
    headers,
    cache: 'no-store',
  });

  const payload = await parseJson(response);
  const body = isRecord(payload) ? payload : {};
  const message =
    typeof body.message === 'string'
      ? body.message
      : typeof body.error === 'string'
        ? body.error
        : '';

  if (!response.ok || body.success !== true) {
    const details = 'details' in body ? body.details : undefined;
    throw new LoyaltyApiError(
      response.status,
      message || `Request failed (${response.status}).`,
      details,
    );
  }

  return body as unknown as T;
}

export function fetchLoyaltyConfig(code: string): Promise<PublicLoyaltyConfig> {
  return publicRequest<PublicLoyaltyConfig>(code, '', { method: 'GET' });
}

export function joinLoyalty(code: string, input: JoinInput): Promise<JoinResponse> {
  const body: Record<string, unknown> = {
    firstName: input.firstName,
    phone: input.phone,
    acceptTerms: input.acceptTerms,
  };
  if (input.whatsappConsent !== undefined) body.whatsappConsent = input.whatsappConsent;
  if (input.locale !== undefined) body.locale = input.locale;
  if (input.turnstileToken) body.turnstileToken = input.turnstileToken;

  return publicRequest<JoinResponse>(code, '/join', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function fetchLoyaltyCard(code: string, token: string): Promise<CardResponse> {
  return publicRequest<CardResponse>(
    code,
    `/card?token=${encodeURIComponent(token)}`,
    { method: 'GET' },
  );
}

export function creditLoyalty(code: string, input: CreditInput): Promise<CreditResponse> {
  const body: Record<string, unknown> = {
    token: input.token,
    requestId: input.requestId,
  };
  if (input.turnstileToken) body.turnstileToken = input.turnstileToken;

  return publicRequest<CreditResponse>(code, '/credit', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function generateRedemption(code: string, token: string): Promise<RedemptionResponse> {
  return publicRequest<RedemptionResponse>(code, '/redemption', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
}

export function isLoyaltyApiError(error: unknown): error is LoyaltyApiError {
  return error instanceof LoyaltyApiError;
}

export function isZodFlattenDetails(details: unknown): details is {
  formErrors?: string[];
  fieldErrors?: Record<string, string[] | undefined>;
} {
  return isRecord(details) && ('fieldErrors' in details || 'formErrors' in details);
}
