import { CM, R } from '../../src/data/brokers.js';
import { jsonResponse } from '../_lib/hubAuth.js';
import { auth, handleOptionsDisallowed } from '../_lib/site.js';

export async function handleGetBrokers(request, env, opts = {}) {
  const session = await auth.getHubAuth(request, env, opts);
  if (!session.decision.authenticated) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }
  return jsonResponse(
    request,
    { ok: true, categories: CM, brokers: R },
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
