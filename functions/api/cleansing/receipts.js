import { callCleanser } from '../../_lib/cleanserClient.js';
import {
  checkKvRateLimit,
  jsonResponse,
  readBoundedRequestJson,
  verifyMutationCsrf,
} from '../../_lib/hubAuth.js';
import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

function isLocalDevRequest(request) {
  try {
    const u = new URL(request.url);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch (err) {
    return !err;
  }
}

export async function handleGetCleansingReceipts(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated || !session.decision.user?.id) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const url = new URL(request.url);
  const params = new URLSearchParams({ hubUserId: session.decision.user.id });
  const requestId = (url.searchParams.get('requestId') || '').trim();
  if (requestId) params.set('requestId', requestId.slice(0, 128));
  const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100, 1), 200);
  params.set('limit', String(limit));

  const res = await callCleanser(env, { method: 'GET', path: '/internal/receipts', query: params.toString() }, opts);
  if (!res.ok) {
    return jsonResponse(request, { ok: false, error: res.error }, res.status || 502);
  }
  return jsonResponse(
    request,
    { ok: true, receipts: res.data.receipts || [] },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

export async function handlePostCleansingReceiptReview(request, env, opts = {}) {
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
  const rl = await checkKvRateLimit(env?.SESSION, 'rl:cleanse_review', userId, 30, 15 * 60);
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const parsed = await readBoundedRequestJson(request, 8 * 1024);
  if (!parsed.ok) {
    return jsonResponse(request, { ok: false, error: parsed.error }, parsed.status);
  }

  const res = await callCleanser(
    env,
    {
      method: 'POST',
      path: '/internal/receipts/review',
      body: {
        hubUserId: userId,
        requestId: parsed.data.requestId,
        decision: parsed.data.decision,
        note: typeof parsed.data.note === 'string' ? parsed.data.note.slice(0, 400) : '',
      },
    },
    opts,
  );
  if (!res.ok) {
    return jsonResponse(request, { ok: false, error: res.error }, res.status || 502);
  }
  return jsonResponse(request, res.data, 200);
}

export function onRequestGet({ request, env }) {
  return handleGetCleansingReceipts(request, env);
}

export function onRequestPost({ request, env }) {
  return handlePostCleansingReceiptReview(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET, POST');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') return handleGetCleansingReceipts(request, env);
  if (request.method === 'POST') return handlePostCleansingReceiptReview(request, env);
  return handleOptionsDisallowed(request, 'GET, POST');
}
