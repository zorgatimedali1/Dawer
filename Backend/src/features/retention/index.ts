import { ZodError } from 'zod';
import type { Env } from '../../types';
import { getAuthenticatedUser, getPrimaryBusinessId } from '../../lib/tenant';
import { ApiError, fail, ok } from './http/response';
import { loadTenantContext, type TenantContext } from './http/context';
import { handleBootstrap } from './handlers/bootstrap';
import { handleSettingsGet, handleSettingsPut } from './handlers/settings';
import {
  handleServiceCreate,
  handleServiceDelete,
  handleServicePatch,
  handleServicesList,
} from './handlers/services';
import {
  handleTemplatePreview,
  handleTemplatePut,
  handleTemplatesList,
} from './handlers/templates';
import {
  handleVisitCreate,
  handleVisitDelete,
  handleVisitPatch,
  handleVisitsList,
} from './handlers/visits';
import {
  handleCustomerDetail,
  handleCustomerLookup,
  handleCustomerOptOut,
  handleCustomerPatch,
  handleCustomersList,
} from './handlers/customers';
import {
  handleCycleLogs,
  handleCycleSkip,
  handleManualConfirm,
  handleManualLink,
} from './handlers/cycles';
import { handleQueue } from './handlers/queue';
import { handleKpis } from './handlers/kpis';

type RouteHandler = (
  request: Request,
  env: Env,
  context: TenantContext,
  params: Record<string, string>,
) => Promise<Response>;

type Route = {
  method: string;
  pattern: string[];
  handler: RouteHandler;
};

function matchPattern(
  pattern: string[],
  segments: string[],
): Record<string, string> | null {
  if (pattern.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i += 1) {
    const expected = pattern[i];
    const actual = segments[i];
    if (expected.startsWith(':')) {
      if (!actual) return null;
      params[expected.slice(1)] = actual;
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

const ROUTES: Route[] = [
  {
    method: 'GET',
    pattern: ['bootstrap'],
    handler: (request, env, context) => handleBootstrap(env, context),
  },
  {
    method: 'GET',
    pattern: ['settings'],
    handler: (_request, env, context) => handleSettingsGet(env, context),
  },
  {
    method: 'PUT',
    pattern: ['settings'],
    handler: (request, env, context) => handleSettingsPut(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['services'],
    handler: (_request, env, context) => handleServicesList(env, context),
  },
  {
    method: 'POST',
    pattern: ['services'],
    handler: (request, env, context) => handleServiceCreate(request, env, context),
  },
  {
    method: 'PATCH',
    pattern: ['services', ':id'],
    handler: (request, env, context, params) =>
      handleServicePatch(request, env, context, params.id),
  },
  {
    method: 'DELETE',
    pattern: ['services', ':id'],
    handler: (_request, env, context, params) =>
      handleServiceDelete(env, context, params.id),
  },
  {
    method: 'GET',
    pattern: ['templates'],
    handler: (_request, env, context) => handleTemplatesList(env, context),
  },
  {
    method: 'POST',
    pattern: ['templates', 'preview'],
    handler: (request, env, context) => handleTemplatePreview(request, env, context),
  },
  {
    method: 'PUT',
    pattern: ['templates', ':key', ':channel', ':locale'],
    handler: (request, env, context, params) =>
      handleTemplatePut(request, env, context, params.key, params.channel, params.locale),
  },
  {
    method: 'POST',
    pattern: ['visits'],
    handler: (request, env, context) => handleVisitCreate(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['visits'],
    handler: (request, env, context) => handleVisitsList(request, env, context),
  },
  {
    method: 'PATCH',
    pattern: ['visits', ':id'],
    handler: (request, env, context, params) =>
      handleVisitPatch(request, env, context, params.id),
  },
  {
    method: 'DELETE',
    pattern: ['visits', ':id'],
    handler: (request, env, context, params) =>
      handleVisitDelete(request, env, context, params.id),
  },
  {
    method: 'GET',
    pattern: ['customers'],
    handler: (request, env, context) => handleCustomersList(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['customers', 'lookup'],
    handler: (request, env, context) => handleCustomerLookup(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['customers', ':id'],
    handler: (_request, env, context, params) =>
      handleCustomerDetail(env, context, params.id),
  },
  {
    method: 'PATCH',
    pattern: ['customers', ':id'],
    handler: (request, env, context, params) =>
      handleCustomerPatch(request, env, context, params.id),
  },
  {
    method: 'POST',
    pattern: ['customers', ':id', 'opt-out'],
    handler: (request, env, context, params) =>
      handleCustomerOptOut(request, env, context, params.id),
  },
  {
    method: 'GET',
    pattern: ['queue'],
    handler: (request, env, context) => handleQueue(request, env, context),
  },
  {
    method: 'POST',
    pattern: ['cycles', ':id', 'manual-link'],
    handler: (request, env, context, params) =>
      handleManualLink(request, env, context, params.id),
  },
  {
    method: 'POST',
    pattern: ['cycles', ':id', 'manual-confirm'],
    handler: (request, env, context, params) =>
      handleManualConfirm(request, env, context, params.id),
  },
  {
    method: 'POST',
    pattern: ['cycles', ':id', 'skip'],
    handler: (request, env, context, params) =>
      handleCycleSkip(request, env, context, params.id),
  },
  {
    method: 'GET',
    pattern: ['cycles', ':id', 'logs'],
    handler: (_request, env, context, params) =>
      handleCycleLogs(env, context, params.id),
  },
  {
    method: 'GET',
    pattern: ['kpis'],
    handler: (request, env, context) => handleKpis(request, env, context),
  },
];

function parseSegments(pathname: string): string[] {
  let rest: string;

  if (pathname === '/api/retention') {
    rest = '/';
  } else if (pathname.startsWith('/api/retention/')) {
    rest = pathname.slice('/api/retention'.length);
  } else {
    throw new ApiError(404, 'Not found.');
  }

  const trimmed = rest.replace(/\/+$/, '');
  if (!trimmed || trimmed === '/') return [];

  const rawSegments = trimmed.split('/').filter(Boolean);
  return rawSegments.map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      throw new ApiError(400, 'Invalid URL encoding in path.');
    }
  });
}

export async function handleRetentionRoute(request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const segments = parseSegments(url.pathname);
    const method = request.method.toUpperCase();

    const matchingRoutes: Array<{ route: Route; params: Record<string, string> }> = [];
    for (const route of ROUTES) {
      const params = matchPattern(route.pattern, segments);
      if (params) matchingRoutes.push({ route, params });
    }

    if (matchingRoutes.length === 0) {
      return fail('Not found.', 404);
    }

    const selected = matchingRoutes.find((entry) => entry.route.method === method);
    if (!selected) {
      const allowed = Array.from(new Set(matchingRoutes.map((entry) => entry.route.method))).sort();
      const response = fail('Method not allowed.', 405, { allowed });
      response.headers.set('Allow', allowed.join(', '));
      return response;
    }

    const user = await getAuthenticatedUser(request, env);
    if (!user) {
      return fail('Authentication required.', 401);
    }

    const businessId = await getPrimaryBusinessId(user.id, env);
    if (!businessId) {
      return fail('You do not have access to a business.', 403);
    }

    const context = await loadTenantContext(env, user, businessId);
    if ('error' in context) {
      return fail('You do not have access to this business.', 403);
    }

    return await selected.route.handler(request, env, context, selected.params);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.message, error.status, error.details);
    }
    if (error instanceof ZodError) {
      return fail('Validation failed.', 400, error.flatten());
    }
    console.error('retention.route.error', error);
    return fail('An unexpected error occurred.', 500);
  }
}

export { ok };
