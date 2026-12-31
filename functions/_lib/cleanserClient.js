const CLEANSER_ORIGIN = 'https://cleanser.internal';
const INTERNAL_AUTH_HEADER = 'X-D4T4-Internal-Auth';
const MIN_SECRET_LENGTH = 32;
const enc = new TextEncoder();

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function signInternalCleanserPayload(secret, timestampSec, message) {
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

export async function callCleanser(env, { method = 'GET', path, query = '', body = null }, opts = {}) {
  const secret = typeof env?.CLEANSER_INTERNAL_SECRET === 'string' ? env.CLEANSER_INTERNAL_SECRET.trim() : '';
  if (secret.length < MIN_SECRET_LENGTH || !env?.CLEANSER || typeof env.CLEANSER.fetch !== 'function') {
    return { ok: false, status: 503, error: 'cleanser_unconfigured' };
  }

  const cleanPath = String(path || '').startsWith('/internal/') ? path : `/internal/${String(path || '').replace(/^\/+/, '')}`;
  const fullPath = query ? `${cleanPath}?${query}` : cleanPath;
  const serializedBody = body !== null && (method === 'POST' || method === 'PUT') ? JSON.stringify(body) : '';
  const signMessage = method === 'GET' ? `GET:${fullPath}` : serializedBody;
  const timestampSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const signature = await signInternalCleanserPayload(secret, timestampSec, signMessage);

  try {
    const res = await env.CLEANSER.fetch(`${CLEANSER_ORIGIN}${fullPath}`, {
      method,
      headers: {
        Accept: 'application/json',
        [INTERNAL_AUTH_HEADER]: signature,
        ...(serializedBody ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(serializedBody ? { body: serializedBody } : {}),
      signal: AbortSignal.timeout(5000),
    });

    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_cleanser_response' }));
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        status: res.status || 502,
        error: data?.error || 'cleanser_error',
        ...(data?.skipped ? { skipped: data.skipped } : {}),
      };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'cleanser_rpc_failed',
      path: cleanPath,
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return { ok: false, status: 502, error: 'cleanser_unreachable' };
  }
}
