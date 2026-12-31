const CRM_EVENTS_URL = 'https://aicrm.win/api/integrations/d4t4/events';
const CRM_SIGNATURE_HEADER = 'X-D4T4-Signature';
const MIN_SECRET_LENGTH = 32;
const enc = new TextEncoder();

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(input)));
  return bytesToHex(new Uint8Array(digest));
}

export async function signD4t4CrmPayload(secret, timestampSec, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${timestampSec}.${message}`));
  return `t=${timestampSec},v1=${bytesToHex(new Uint8Array(sig))}`;
}

function resolveSecret(env) {
  const raw = typeof env?.D4T4_CRM_SHARED_SECRET === 'string' ? env.D4T4_CRM_SHARED_SECRET.trim() : '';
  return raw.length >= MIN_SECRET_LENGTH ? raw : null;
}

function resolveFetchImpl(env, opts = {}) {
  if (typeof opts.fetchImpl === 'function') return opts.fetchImpl;
  if (env?.AICRM && typeof env.AICRM.fetch === 'function') {
    return (url, init) => env.AICRM.fetch(url, init);
  }
  return fetch;
}

export async function sendCrmEvent(env, params = {}, opts = {}) {
  const secret = resolveSecret(env);
  if (!secret) {
    return { ok: false, status: 503, error: 'crm_unconfigured' };
  }

  const eventType = String(params.eventType || '').trim();
  const idempotencyKey = String(params.idempotencyKey || '').trim();
  if (!eventType || !idempotencyKey) {
    return { ok: false, status: 400, error: 'invalid_event_input' };
  }

  const body = JSON.stringify({
    siteSlug: 'd4t4',
    eventType,
    idempotencyKey,
    ...(params.externalEventId ? { externalEventId: String(params.externalEventId).slice(0, 160) } : {}),
    ...(params.correlationId ? { correlationId: String(params.correlationId).slice(0, 128) } : {}),
    payload: params.payload && typeof params.payload === 'object' ? params.payload : {},
  });

  const timestampSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const signature = await signD4t4CrmPayload(secret, timestampSec, body);
  const fetchImpl = resolveFetchImpl(env, opts);

  try {
    const res = await fetchImpl(CRM_EVENTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        [CRM_SIGNATURE_HEADER]: signature,
      },
      body,
      signal: AbortSignal.timeout(5000),
    });

    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_crm_response' }));
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        status: res.status || 502,
        error: data?.error || 'crm_rejected',
      };
    }
    return {
      ok: true,
      status: res.status,
      duplicated: Boolean(data.duplicated),
      eventId: data.eventId || null,
      eventStatus: data.status || 'processed',
      result: data.result || null,
    };
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'crm_event_send_failed',
      eventType,
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return { ok: false, status: 502, error: 'crm_unreachable' };
  }
}

export async function fetchCrmStatus(env, params = {}, opts = {}) {
  const secret = resolveSecret(env);
  if (!secret) {
    return { ok: false, status: 503, error: 'crm_unconfigured' };
  }

  const url = new URL(CRM_EVENTS_URL);
  if (params.hubUserId) {
    url.searchParams.set('hubUserId', String(params.hubUserId).slice(0, 128));
  }
  url.searchParams.set('limit', String(Math.min(Math.max(Number(params.limit) || 25, 1), 100)));

  const message = `GET:${url.pathname}${url.search}`;
  const timestampSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const signature = await signD4t4CrmPayload(secret, timestampSec, message);
  const fetchImpl = resolveFetchImpl(env, opts);

  try {
    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        [CRM_SIGNATURE_HEADER]: signature,
      },
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_crm_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status || 502, error: data?.error || 'crm_rejected' };
    }
    return { ok: true, status: 200, data };
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'crm_status_fetch_failed',
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return { ok: false, status: 502, error: 'crm_unreachable' };
  }
}
