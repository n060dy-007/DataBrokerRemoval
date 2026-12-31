import { callCleanser } from '../../_lib/cleanserClient.js';
import {
  checkKvRateLimit,
  getClientIp,
  jsonResponse,
  readBoundedRequestJson,
  verifyMutationCsrf,
} from '../../_lib/hubAuth.js';
import { dispatchHubSiteEmail } from '../../_lib/hubServices.js';
import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

function isLocalDevRequest(request) {
  try {
    const u = new URL(request.url);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch (err) {
    return !err;
  }
}

export async function handleGetCleansingRuns(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated || !session.decision.user?.id) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') || '100', 10) || 100, 1), 200);
  const query = new URLSearchParams({
    hubUserId: session.decision.user.id,
    limit: String(limit),
  }).toString();

  const res = await callCleanser(env, { method: 'GET', path: '/internal/runs', query }, opts);
  if (!res.ok) {
    return jsonResponse(request, { ok: false, error: res.error }, res.status || 502);
  }
  return jsonResponse(
    request,
    { ok: true, runs: res.data.runs || [], requests: res.data.requests || [] },
    200,
    { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  );
}

/**
 * Executes the 2-step least-privilege verified dispatch:
 *  1) prepareRemovalBatch on d4t4-cleanser (validates cooldowns + generates reply token)
 *  2) sendSiteEmail on Profile Hub (Jev-policy-gated; Pages owns AUTH_HUB_CLIENT_SECRET)
 *  3) finalizeRemovalBatch on d4t4-cleanser (persists outcomes + non-PII audit + AiCRM sync)
 */
export async function handlePostCleansingRuns(request, env, opts = {}) {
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
  const ip = getClientIp(request);
  const rl = await checkKvRateLimit(env?.SESSION, 'rl:cleanse_dispatch', userId, 10, 15 * 60);
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const parsed = await readBoundedRequestJson(request, 32 * 1024);
  if (!parsed.ok) {
    return jsonResponse(request, { ok: false, error: parsed.error }, parsed.status);
  }

  const items = Array.isArray(parsed.data.items) ? parsed.data.items.slice(0, 10) : [];
  if (items.length === 0) {
    return jsonResponse(request, { ok: false, error: 'empty_batch' }, 400);
  }

  const templateFramework = typeof parsed.data.templateFramework === 'string'
    ? parsed.data.templateFramework
    : 'ccpa';

  // Step 1: Prepare on d4t4-cleanser
  const prep = await callCleanser(
    env,
    {
      method: 'POST',
      path: '/internal/dispatch/prepare',
      body: { hubUserId: userId, templateFramework, items },
    },
    opts,
  );
  if (!prep.ok) {
    return jsonResponse(
      request,
      { ok: false, error: prep.error, ...(prep.skipped ? { skipped: prep.skipped } : {}) },
      prep.status || 502,
    );
  }

  // Step 2: Send via Profile Hub (Jev-policy-gated)
  const sendResults = [];
  for (const item of prep.data.items || []) {
    const mailRes = await dispatchHubSiteEmail(env, {
      to: item.to,
      subject: item.subject,
      text: item.text,
      fromAddress: 'privacy@aisecurity.win',
      fromName: 'd4t4.win Privacy',
      replyTo: item.replyTo,
      category: 'transactional',
      ip,
    });
    sendResults.push({
      requestId: item.requestId,
      ok: Boolean(mailRes.ok),
      ...(mailRes.ok ? {} : { error: mailRes.error || 'delivery_failed' }),
    });
  }

  // Step 3: Finalize on d4t4-cleanser
  const fin = await callCleanser(
    env,
    {
      method: 'POST',
      path: '/internal/dispatch/finalize',
      body: {
        hubUserId: userId,
        runId: prep.data.runId,
        results: sendResults,
      },
    },
    opts,
  );
  if (!fin.ok) {
    return jsonResponse(request, { ok: false, error: fin.error }, fin.status || 502);
  }

  return jsonResponse(
    request,
    {
      ok: true,
      runId: fin.data.runId,
      status: fin.data.status,
      dispatchedCount: fin.data.dispatchedCount,
      failedCount: fin.data.failedCount,
      updated: fin.data.updated || [],
      skipped: prep.data.skipped || [],
      crmSynced: Boolean(fin.data.crmSynced),
    },
    201,
  );
}

export function onRequestGet({ request, env }) {
  return handleGetCleansingRuns(request, env);
}

export function onRequestPost({ request, env }) {
  return handlePostCleansingRuns(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'GET, POST');
}

export function onRequest({ request, env }) {
  if (request.method === 'GET') return handleGetCleansingRuns(request, env);
  if (request.method === 'POST') return handlePostCleansingRuns(request, env);
  return handleOptionsDisallowed(request, 'GET, POST');
}
