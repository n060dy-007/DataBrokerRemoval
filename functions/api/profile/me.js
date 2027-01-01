import {
  checkKvRateLimit,
  jsonResponse,
  readBoundedRequestJson,
  verifyMutationCsrf,
} from '../../_lib/hubAuth.js';
import {
  loadD4t4ProfileFromProfileHub,
  saveD4t4ProfileToProfileHub,
  validateD4t4ProfilePatch,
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

export async function handleGetProfileMe(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated || !session.decision.user?.id) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const result = await loadD4t4ProfileFromProfileHub(env, session.decision.user.id, {
    ensureSiteUser: true,
    siteRole: session.decision.siteRole,
    fallbackDisplayName: session.decision.profile?.displayName || session.decision.user?.email || '',
    fallbackUsername: session.decision.profile?.username || null,
  });

  return jsonResponse(
    request,
    { ok: true, source: 'profilehub.win', ...result },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export async function handlePutProfileMe(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated || !session.decision.user?.id) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const csrf = await verifyMutationCsrf(request, isDev, auth.cookieNames(isDev).csrf);
  if (!csrf.ok) {
    return jsonResponse(request, { ok: false, error: csrf.error }, 403);
  }

  const userId = session.decision.user.id;
  const rl = await checkKvRateLimit(env?.SESSION, 'rl:profile_write', userId, 30, 5 * 60);
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const parsed = await readBoundedRequestJson(request, 48 * 1024);
  if (!parsed.ok) {
    return jsonResponse(request, { ok: false, error: parsed.error }, parsed.status);
  }

  const validated = validateD4t4ProfilePatch(parsed.data);
  if (!validated.ok) {
    return jsonResponse(request, { ok: false, error: validated.error }, 400);
  }

  const saved = await saveD4t4ProfileToProfileHub(env, userId, validated.value, {
    mergePreferences: true,
    siteRole: session.decision.siteRole,
    fallbackDisplayName: session.decision.profile?.displayName || session.decision.user?.email || '',
    fallbackUsername: session.decision.profile?.username || null,
  });
  if (!saved.ok) {
    return jsonResponse(request, { ok: false, error: saved.error }, saved.status || 502);
  }

  return jsonResponse(
    request,
    {
      ok: true,
      source: 'profilehub.win',
      links: saved.links,
      userProfile: saved.userProfile,
      siteUserProfile: saved.siteUserProfile,
    },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export function onRequestGet({ request, env }) {
  return handleGetProfileMe(request, env);
}

export function onRequestPut({ request, env }) {
  return handlePutProfileMe(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET, PUT');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') return handleGetProfileMe(request, env);
  if (request.method === 'PUT') return handlePutProfileMe(request, env);
  return handleOptionsDisallowed(request, 'GET, PUT');
}
