import { callCleanser } from '../../_lib/cleanserClient.js';
import { jsonResponse } from '../../_lib/hubAuth.js';
import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

function isLocalDevRequest(request) {
  try {
    const u = new URL(request.url);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch (err) {
    return !err;
  }
}

export async function handleGetCleansingHealth(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const res = await callCleanser(env, { method: 'GET', path: '/internal/health' }, opts);
  if (!res.ok) {
    return jsonResponse(request, { ok: false, error: res.error }, res.status || 502);
  }
  return jsonResponse(
    request,
    { ok: true, catalogHealth: res.data.catalogHealth },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export function onRequestGet({ request, env }) {
  return handleGetCleansingHealth(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') return handleGetCleansingHealth(request, env);
  return handleOptionsDisallowed(request, 'GET');
}
