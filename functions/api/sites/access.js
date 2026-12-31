import { jsonResponse } from '../../_lib/hubAuth.js';
import { getUserSiteMemberships } from '../../_lib/hubServices.js';
import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

function isLocalDevRequest(request) {
  try {
    const u = new URL(request.url);
    return (
      u.protocol === 'http:' &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
    );
  } catch (err) {
    return !err;
  }
}

function buildClearedSessionCookie(isDev) {
  const parts = [
    `${auth.cookieNames(isDev).session}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (!isDev) parts.push('Secure');
  return parts.join('; ');
}

export async function handleGetSiteAccess(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated) {
    const cookies = session.clearCookie ? [buildClearedSessionCookie(isDev)] : [];
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401, {}, cookies);
  }

  const access = await getUserSiteMemberships(env, session.decision);
  return jsonResponse(
    request,
    { ok: true, ...access },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export function onRequestGet({ request, env }) {
  return handleGetSiteAccess(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') {
    return handleGetSiteAccess(request, env);
  }
  return handleOptionsDisallowed(request, 'GET');
}
