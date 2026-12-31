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

function safeText(val, maxLen = 200) {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

export async function handlePostCrmIntake(request, env, opts = {}) {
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
  const rl = await checkKvRateLimit(env?.SESSION, 'rl:crm_intake', userId, 10, 15 * 60);
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const parsed = await readBoundedRequestJson(request, 16 * 1024);
  if (!parsed.ok) {
    return jsonResponse(request, { ok: false, error: parsed.error }, parsed.status);
  }

  const fullName = safeText(parsed.data.fullName || session.decision.profile?.displayName, 200);
  const email = safeText(parsed.data.email || session.decision.user?.email, 200);
  const phone = safeText(parsed.data.phone, 40);
  const summary = safeText(parsed.data.summary, 1000);
  if (!email) {
    return jsonResponse(request, { ok: false, error: 'email_required' }, 400);
  }

  const dayBucket = new Date().toISOString().slice(0, 10);
  const keyHash = (await sha256Hex(`${userId}:${email.toLowerCase()}:${dayBucket}`)).slice(0, 24);
  const res = await sendCrmEvent(
    env,
    {
      eventType: 'd4t4.intake.requested',
      idempotencyKey: `intake:${keyHash}`,
      correlationId: request.headers.get('CF-Ray') || undefined,
      payload: {
        hubUserId: session.decision.user?.id || null,
        summary: summary || 'Managed data broker cleansing request submitted via d4t4.win.',
        contact: {
          ...(fullName ? { fullName } : {}),
          email,
          ...(phone ? { phone } : {}),
        },
        company: {
          name: fullName || email,
        },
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
      status: res.eventStatus,
      result: res.result,
    },
    res.duplicated ? 200 : 201,
  );
}

export function onRequestPost({ request, env }) {
  return handlePostCrmIntake(request, env);
}

export function onRequestOptions({ request }) {
  return handleOptionsDisallowed(request, 'POST');
}

export function onRequest({ request, env }) {
  if (request.method === 'POST') {
    return handlePostCrmIntake(request, env);
  }
  return handleOptionsDisallowed(request, 'POST');
}
