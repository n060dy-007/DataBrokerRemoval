const enc = new TextEncoder();
const MIN_SECRET_LENGTH = 32;
const MAX_SKEW_SECONDS = 300;

export const INTERNAL_AUTH_HEADER = 'x-d4t4-internal-auth';
export const CRM_SIGNATURE_HEADER = 'x-d4t4-signature';
export const CRM_EVENTS_URL = 'https://aicrm.win/api/integrations/d4t4/events';

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function randomId(prefix = 'id', byteLen = 12) {
  return `${prefix}_${bytesToBase64Url(crypto.getRandomValues(new Uint8Array(byteLen)))}`;
}

export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(input)));
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message)));
  return bytesToHex(new Uint8Array(sig));
}

export async function signTimestampedPayload(secret, timestampSec, message) {
  const v1 = await hmacSha256Hex(secret, `${timestampSec}.${message}`);
  return `t=${timestampSec},v1=${v1}`;
}

export function parseTimestampedSignature(headerValue) {
  if (typeof headerValue !== 'string' || headerValue.length > 256) return null;
  let tRaw = '';
  let v1 = '';
  for (const part of headerValue.split(',')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k === 't') tRaw = v;
    else if (k === 'v1') v1 = v.toLowerCase();
  }
  if (!/^\d{9,12}$/.test(tRaw) || !/^[0-9a-f]{64}$/.test(v1)) return null;
  const timestampSec = Number.parseInt(tRaw, 10);
  if (!Number.isSafeInteger(timestampSec)) return null;
  return { timestampSec, signatureHex: v1 };
}

export async function verifyTimestampedSignature({ secret, headerValue, message, nowSec = Math.floor(Date.now() / 1000) }) {
  if (typeof secret !== 'string' || secret.trim().length < MIN_SECRET_LENGTH) {
    return { ok: false, status: 503, error: 'auth_unconfigured' };
  }
  const parsed = parseTimestampedSignature(headerValue);
  if (!parsed) {
    return { ok: false, status: 401, error: 'invalid_signature_header' };
  }
  if (Math.abs(nowSec - parsed.timestampSec) > MAX_SKEW_SECONDS) {
    return { ok: false, status: 401, error: 'signature_expired' };
  }
  const expected = await hmacSha256Hex(secret.trim(), `${parsed.timestampSec}.${message}`);
  if (!constantTimeEqual(parsed.signatureHex, expected)) {
    return { ok: false, status: 401, error: 'signature_mismatch' };
  }
  return { ok: true, timestampSec: parsed.timestampSec };
}

/** Generates a subaddressed reply token `removals+<token>@d4t4.win` and stores only its SHA-256 hash. */
export async function generateReplyToken(hmacSecret, requestId) {
  const nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
  const mac = (await hmacSha256Hex(hmacSecret, `${requestId}.${nonce}`)).slice(0, 16);
  const token = `${nonce}.${mac}`;
  const tokenHash = await sha256Hex(token);
  return {
    token,
    tokenHash,
    replyTo: `removals+${token}@d4t4.win`,
  };
}

export function extractReplySubaddressToken(address) {
  const raw = String(address || '').trim().toLowerCase();
  const match = raw.match(/removals\+([0-9a-f]{16}\.[0-9a-f]{16})@d4t4\.win/);
  return match ? match[1] : null;
}
