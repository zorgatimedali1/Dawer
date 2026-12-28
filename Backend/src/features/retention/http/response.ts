import { z } from 'zod';
import { errorResponse, jsonResponse } from '../../../lib/http';

/** Every retention response, success or error, is uncacheable JSON. */
function withNoStore(response: Response): Response {
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function ok<T extends Record<string, unknown>>(payload: T, status = 200): Response {
  return withNoStore(jsonResponse({ success: true, ...payload }, status));
}

export function fail(message: string, status = 400, details?: unknown): Response {
  return withNoStore(errorResponse(message, status, details));
}

export class ApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export function parseWithSchema<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ApiError(400, 'Validation failed.', result.error.flatten());
  }
  return result.data;
}

export async function readJsonBody(
  request: Request,
  options: { allowEmpty?: boolean } = {},
): Promise<unknown> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw new ApiError(400, 'Unable to read the request body.');
  }
  if (!text.trim()) {
    if (options.allowEmpty) return {};
    throw new ApiError(400, 'Request body is required.');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(400, 'Invalid JSON body.');
  }
}

export function parseLimit(
  raw: string | null,
  defaultValue: number,
  max: number,
): number {
  if (raw === null || raw === '') return defaultValue;
  if (!/^\d+$/.test(raw)) {
    throw new ApiError(400, `limit must be an integer between 1 and ${max}.`, { field: 'limit' });
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new ApiError(400, `limit must be an integer between 1 and ${max}.`, { field: 'limit' });
  }
  return value;
}
