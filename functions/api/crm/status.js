import { checkKvRateLimit, getClientIp, jsonResponse } from '../../_lib/hubAuth.js';
import { fetchCrmStatus } from '../../_lib/crmClient.js';
import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

function isLocalDevRequest(request) {
  try {
    const u = new URL(request.url);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch (err) {
    return !err;
  }
}

export async function handleGetCrmStatus(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const rl = await checkKvRateLimit(
    env?.SESSION,
    'rl:crm_status',
    session.decision.user?.id || getClientIp(request),
    30,
    5 * 60,
  );
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const res = await fetchCrmStatus(
    env,
    { hubUserId: session.decision.user?.id || undefined, limit: 25 },
    opts,
  );
  if (!res.ok) {
    return jsonResponse(request, { ok: false, error: res.error }, res.status || 502);
  }
  return jsonResponse(
    request,
    { ok: true, siteSlug: 'd4t4', summary: res.data },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export function onRequestGet({ request, env }) {
  return handleGetCrmStatus(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') {
    return handleGetCrmStatus(request, env);
  }
  return handleOptionsDisallowed(request, 'GET');
}
