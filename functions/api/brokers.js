import { CM, R } from '../../src/data/brokers.js';
import { CATALOG_HEALTH } from '../../src/data/catalogHealth.js';
import { buildParentNetworks } from '../../src/data/networks.js';
import { UNIVERSAL_OPT_OUTS } from '../../src/data/universalOptOuts.js';
import { jsonResponse } from '../_lib/hubAuth.js';
import { auth, handleOptionsDisallowed } from '../_lib/site.js';

const NETWORKS = buildParentNetworks(R);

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

export async function handleGetBrokers(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated) {
    const cookies = session.clearCookie ? [buildClearedSessionCookie(isDev)] : [];
    console.warn(JSON.stringify({
      event: 'brokers_unauthorized',
      reason: session.decision.reason || 'unauthenticated',
      clearCookie: Boolean(session.clearCookie),
    }));
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401, {}, cookies);
  }
  return jsonResponse(
    request,
    {
      ok: true,
      categories: CM,
      brokers: R,
      networks: NETWORKS,
      universalOptOuts: UNIVERSAL_OPT_OUTS,
      catalogHealth: CATALOG_HEALTH,
    },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export function onRequestGet({ request, env }) {
  return handleGetBrokers(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') {
    return handleGetBrokers(request, env);
  }
  return handleOptionsDisallowed(request, 'GET');
}
