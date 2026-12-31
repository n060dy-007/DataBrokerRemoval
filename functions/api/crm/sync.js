import {
  checkKvRateLimit,
  getClientIp,
  jsonResponse,
  readBoundedRequestJson,
  verifyMutationCsrf,
} from '../../_lib/hubAuth.js';
import { sendCrmEvent, sha256Hex } from '../../_lib/crmClient.js';
import { auth, handleOptionsDisallowed } from '../../_lib/site.js';

function isLocalDevRequest(request) {
  try {
    const u = new URL(request.url);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch (err) {
    return !err;
  }
}

function clampInt(value, min, max) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(Math.max(n, min), max);
}

export async function handlePostCrmSync(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const session = await auth.getHubAuth(request, env, { ...opts, isDev });
  if (!session.decision.authenticated) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }

  const csrf = await verifyMutationCsrf(request, isDev, auth.cookieNames(isDev).csrf);
  if (!csrf.ok) {
    return jsonResponse(request, { ok: false, error: csrf.error }, 403);
  }

  const userId = session.decision.user?.id || getClientIp(request);
  const rl = await checkKvRateLimit(env?.SESSION, 'rl:crm_sync', userId, 20, 15 * 60);
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const parsed = await readBoundedRequestJson(request, 24 * 1024);
  if (!parsed.ok) {
    return jsonResponse(request, { ok: false, error: parsed.error }, parsed.status);
  }

  const totalBrokers = clampInt(parsed.data.totalBrokers, 0, 5000);
  const removed = clampInt(parsed.data.removed, 0, 5000);
  const pending = clampInt(parsed.data.pending, 0, 5000);
  const overdueCount = clampInt(parsed.data.overdueCount, 0, 5000);
  const exposureScore = clampInt(parsed.data.exposureScore, 0, 100);
  const escalations = Array.isArray(parsed.data.escalations)
    ? parsed.data.escalations
        .slice(0, 50)
        .filter((e) => e && typeof e === 'object')
        .map((e) => ({
          brokerId: typeof e.brokerId === 'string' ? e.brokerId.slice(0, 64) : '',
          days: clampInt(e.days, 0, 9999),
        }))
        .filter((e) => e.brokerId)
    : [];

  const canonical = JSON.stringify({
    hubUserId: session.decision.user?.id || null,
    totalBrokers,
    removed,
    pending,
    overdueCount,
    exposureScore,
    escalations,
  });
  const snapshotSha256 = await sha256Hex(canonical);
  const res = await sendCrmEvent(
    env,
    {
      eventType: 'd4t4.cleansing.synced',
      idempotencyKey: `sync:${(await sha256Hex(`${userId}:${snapshotSha256}`)).slice(0, 24)}`,
      correlationId: request.headers.get('CF-Ray') || undefined,
      payload: {
        hubUserId: session.decision.user?.id || null,
        totalBrokers,
        removed,
        pending,
        overdueCount,
        exposureScore,
        escalations,
        snapshotSha256,
      },
    },
    opts,
  );

  if (!res.ok) {
    return jsonResponse(request, { ok: false, error: res.error }, res.status || 502);
  }

  return jsonResponse(
    request,
    {
      ok: true,
      duplicated: res.duplicated,
      eventId: res.eventId,
      snapshotSha256,
      status: res.eventStatus,
    },
    res.duplicated ? 200 : 201,
  );
}

export function onRequestPost({ request, env }) {
  return handlePostCrmSync(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'POST');
}

export function onRequest({ request, env }) {
  if (request.method === 'POST') {
    return handlePostCrmSync(request, env);
  }
  return handleOptionsDisallowed(request, 'POST');
}
