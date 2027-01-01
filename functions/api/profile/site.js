import {
  checkKvRateLimit,
  jsonResponse,
  verifyMutationCsrf,
} from '../../_lib/hubAuth.js';
import {
  loadD4t4ProfileFromProfileHub,
  syncD4t4SiteProfileToProfileHub,
} from '../../_lib/profileHubClient.js';
import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

function isLocalDevRequest(request) {
  try {
    const u = new URL(request.url);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch (err) {
    return !err;
  }
}

export async function handleGetProfileSite(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated || !session.decision.user?.id) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const result = await loadD4t4ProfileFromProfileHub(env, session.decision.user.id, {
    ensureSiteUser: false,
    fallbackUsername: session.decision.profile?.username || null,
  });

  return jsonResponse(
    request,
    {
      ok: true,
      source: 'profilehub.win',
      configured: result.configured,
      reachable: result.reachable,
      links: result.links,
      siteProfile: result.siteProfile,
    },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export async function handlePutProfileSite(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated || !session.decision.user?.id) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const isAdmin = Boolean(session.decision.user.isAdmin || session.decision.siteRole === 'admin');
  if (!isAdmin) {
    return jsonResponse(request, { ok: false, error: 'forbidden' }, 403);
  }

  const csrf = await verifyMutationCsrf(request, isDev, auth.cookieNames(isDev).csrf);
  if (!csrf.ok) {
    return jsonResponse(request, { ok: false, error: csrf.error }, 403);
  }

  const userId = session.decision.user.id;
  const rl = await checkKvRateLimit(env?.SESSION, 'rl:profile_site_write', userId, 10, 5 * 60);
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const result = await syncD4t4SiteProfileToProfileHub(
    env,
    { type: 'admin', id: userId },
    'Synced d4t4.win site profile from d4t4.win',
  );
  if (!result.ok) {
    return jsonResponse(request, { ok: false, error: result.error }, result.status || 502);
  }

  return jsonResponse(
    request,
    { ok: true, source: 'profilehub.win', ...result },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export function onRequestGet({ request, env }) {
  return handleGetProfileSite(request, env);
}

export function onRequestPut({ request, env }) {
  return handlePutProfileSite(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET, PUT');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') return handleGetProfileSite(request, env);
  if (request.method === 'PUT') return handlePutProfileSite(request, env);
  return handleOptionsDisallowed(request, 'GET, PUT');
}
