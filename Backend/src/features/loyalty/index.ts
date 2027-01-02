import { ZodError } from 'zod';
import type { Env } from '../../types';
import { getAuthenticatedUser, getPrimaryBusinessId } from '../../lib/tenant';
import { assertFeatureEnabled, FeatureDisabledError } from '../../lib/feature-access';
import { ApiError, fail } from './http/response';
import { loadLoyaltyTenantContext, type LoyaltyTenantContext } from './http/context';
import { handleProgramGet, handleProgramPut } from './handlers/program';
import { handleThemes } from './handlers/design';
import { handleQrCreate, handleQrDelete, handleQrList, handleQrPatch } from './handlers/qr';
import {
  handlePosterPhotoDelete,
  handlePosterPhotoGet,
  handlePosterPhotoPut,
} from './handlers/poster';
import {
  handleCardAdjust,
  handleCardCancelReward,
  handleCardDetail,
  handleCardsList,
} from './handlers/cards';
import { handleRedemptionValidate, handleRedemptionsList } from './handlers/redemptions';
import { handleLoyaltyKpis } from './handlers/kpis';
import {
  handleLoyaltyTemplatePreview,
  handleLoyaltyTemplatePut,
  handleLoyaltyTemplatesList,
} from './handlers/templates';

type RouteHandler = (
  request: Request,
  env: Env,
  context: LoyaltyTenantContext,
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
    pattern: ['program'],
    handler: (_request, env, context) => handleProgramGet(env, context),
  },
  {
    method: 'PUT',
    pattern: ['program'],
    handler: (request, env, context) => handleProgramPut(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['design'],
    handler: (request, env, context) => handleThemes(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['qr'],
    handler: (_request, env, context) => handleQrList(env, context),
  },
  {
    method: 'POST',
    pattern: ['qr'],
    handler: (request, env, context) => handleQrCreate(request, env, context),
  },
  {
    method: 'PATCH',
    pattern: ['qr', ':id'],
    handler: (request, env, context, params) => handleQrPatch(request, env, context, params.id),
  },
  {
    method: 'DELETE',
    pattern: ['qr', ':id'],
    handler: (request, env, context, params) => handleQrDelete(request, env, context, params.id),
  },
  {
    method: 'GET',
    pattern: ['poster', 'photo'],
    handler: (_request, env, context) => handlePosterPhotoGet(env, context),
  },
  {
    method: 'PUT',
    pattern: ['poster', 'photo'],
    handler: (request, env, context) => handlePosterPhotoPut(request, env, context),
  },
  {
    method: 'DELETE',
    pattern: ['poster', 'photo'],
    handler: (_request, env, context) => handlePosterPhotoDelete(env, context),
  },
  {
    method: 'GET',
    pattern: ['cards'],
    handler: (request, env, context) => handleCardsList(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['cards', ':id'],
    handler: (_request, env, context, params) => handleCardDetail(env, context, params.id),
  },
  {
    method: 'POST',
    pattern: ['cards', ':id', 'adjust'],
    handler: (request, env, context, params) =>
      handleCardAdjust(request, env, context, params.id),
  },
  {
    method: 'POST',
    pattern: ['cards', ':id', 'cancel-reward'],
    handler: (request, env, context, params) =>
      handleCardCancelReward(request, env, context, params.id),
  },
  {
    method: 'GET',
    pattern: ['redemptions'],
    handler: (request, env, context) => handleRedemptionsList(request, env, context),
  },
  {
    method: 'POST',
    pattern: ['redemptions', 'validate'],
    handler: (request, env, context) => handleRedemptionValidate(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['kpis'],
    handler: (request, env, context) => handleLoyaltyKpis(request, env, context),
  },
  {
    method: 'GET',
    pattern: ['templates'],
    handler: (_request, env, context) => handleLoyaltyTemplatesList(env, context),
  },
  {
    method: 'POST',
    pattern: ['templates', 'preview'],
    handler: (request, env, context) => handleLoyaltyTemplatePreview(request, env, context),
  },
  {
    method: 'PUT',
    pattern: ['templates', ':key', ':channel', ':locale'],
    handler: (request, env, context, params) =>
      handleLoyaltyTemplatePut(request, env, context, params.key, params.locale, params.channel),
  },
  {
    method: 'PUT',
    pattern: ['templates', ':key', ':locale'],
    handler: (request, env, context, params) =>
      handleLoyaltyTemplatePut(request, env, context, params.key, params.locale),
  },
];

function parseSegments(pathname: string): string[] {
  let rest: string;

  if (pathname === '/api/loyalty') {
    rest = '/';
  } else if (pathname.startsWith('/api/loyalty/')) {
    rest = pathname.slice('/api/loyalty'.length);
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

export async function handleLoyaltyRoute(request: Request, env: Env): Promise<Response> {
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

    const context = await loadLoyaltyTenantContext(env, user, businessId);
    if ('error' in context) {
      return fail('You do not have access to this business.', 403);
    }

    await assertFeatureEnabled(env, businessId, 'loyalty');

    return await selected.route.handler(request, env, context, selected.params);
  } catch (error) {
    if (error instanceof FeatureDisabledError) {
      return fail(error.message, 403, { code: 'loyalty_disabled' });
    }
    if (error instanceof ApiError) {
      return fail(error.message, error.status, error.details);
    }
    if (error instanceof ZodError) {
      return fail('Validation failed.', 400, error.flatten());
    }
    console.error('loyalty.route.error', error);
    return fail('An unexpected error occurred.', 500);
  }
}
