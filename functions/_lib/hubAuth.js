const SESSION_TTL_SECONDS = 24 * 60 * 60;
const FLOW_TTL_SECONDS = 600;
const LOGIN_RL_LIMIT = 30;
const LOGIN_RL_WINDOW_SEC = 15 * 60;
const CONFIG_WRITE_RL_LIMIT = 30;
const CONFIG_WRITE_RL_WINDOW_SEC = 5 * 60;
const MAX_CONFIG_BODY_BYTES = 48 * 1024;
const MAX_UPSTREAM_JSON_BYTES = 128 * 1024;
const MAX_JSON_DEPTH = 16;
const MAX_ACTIVITY_ENTRIES = 100;
const CSRF_TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DEFAULT_SCOPES = 'openid profile email groups sites offline_access';
const DEFAULT_SITE_SLUG = 'd4t4';
const COOKIE_PREFIX = 'd4t4';
const RL_PREFIX = 'd4t4:rl';
const MFA_AMR_VALUES = new Set([
  'mfa',
  'hwk',
  'swk',
  'otp',
  'fpt',
  'pin',
  'sc',
  'sms',
  'tel',
  'pop',
]);
const REJECTED_UPSTREAM_CTS = [
  'text/html',
  'application/xhtml',
  'application/xml',
  'text/xml',
  'image/',
  'audio/',
  'video/',
  'application/octet-stream',
];

const enc = new TextEncoder();
const dec = new TextDecoder();
const jwksCache = new Map();

export function isLocalDevRequest(request) {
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

export function cookieNames(isDev) {
  if (isDev) {
    return {
      flow: `${COOKIE_PREFIX}-oidc`,
      session: `${COOKIE_PREFIX}-hub`,
      csrf: `${COOKIE_PREFIX}-csrf`,
    };
  }
  return {
    flow: `__Host-${COOKIE_PREFIX}-oidc`,
    session: `__Host-${COOKIE_PREFIX}-hub`,
    csrf: `__Host-${COOKIE_PREFIX}-csrf`,
  };
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function base64UrlToBytes(input) {
  const padded = String(input)
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .padEnd(Math.ceil(String(input).length / 4) * 4, '=');
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function randomBase64Url(byteLen = 32) {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(byteLen)));
}

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(input)));
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function sha256Base64Url(input) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(input)));
  return bytesToBase64Url(new Uint8Array(digest));
}

async function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const [ah, bh] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const av = new Uint8Array(ah);
  const bv = new Uint8Array(bh);
  let diff = 0;
  for (let i = 0; i < av.length; i += 1) {
    diff |= av[i] ^ bv[i];
  }
  return diff === 0;
}

function parseCookieValue(cookieHeader, name) {
  if (!cookieHeader) return '';
  const parts = cookieHeader.split(';');
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      const raw = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch (err) {
        return err ? raw : '';
      }
    }
  }
  return '';
}

function buildCookieHeader(name, value, maxAge, isDev) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (!isDev) parts.push('Secure');
  return parts.join('; ');
}

function requestIdFrom(request) {
  const ray = request.headers.get('CF-Ray');
  if (ray && ray.trim()) return ray.trim().slice(0, 64);
  return crypto.randomUUID();
}

export function apiSecurityHeaders(request, extra = {}) {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Request-Id': requestIdFrom(request),
  });
  for (const [k, v] of Object.entries(extra)) {
    headers.set(k, v);
  }
  return headers;
}

export function jsonResponse(request, body, status = 200, extraHeaders = {}, cookies = []) {
  const headers = apiSecurityHeaders(request, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(body), { status, headers });
}

export function redirectResponse(request, status, location, cookies = []) {
  const headers = apiSecurityHeaders(request, { Location: location });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status, headers });
}

export function handleOptionsDisallowed(request, allowMethods = 'GET, POST, PUT') {
  const headers = apiSecurityHeaders(request, { Allow: allowMethods });
  return new Response(null, { status: 405, headers });
}

export function safeNextPath(raw, fallback = '/') {
  if (!raw || typeof raw !== 'string') return fallback;
  if (raw.length > 300 || /[\r\n]/.test(raw)) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  return raw;
}

export function normalizeIssuer(raw, isDev = false) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    return err ? '' : '';
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return '';
  const isLocalHttp =
    isDev &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) return '';
  const path = parsed.pathname.replace(/\/+$/, '');
  return path && path !== '/' ? `${parsed.origin}${path}` : parsed.origin;
}

export function sanitizeAvatarUrl(raw, issuerOrigin) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500 || /[\r\n]/.test(trimmed)) return null;
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const allowed = issuerOrigin ? new URL(issuerOrigin).origin : '';
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      !allowed ||
      parsed.origin !== allowed
    ) {
      return null;
    }
    return parsed.href;
  } catch (err) {
    return err ? null : null;
  }
}

export function hasForbiddenKeys(value, depth = 0) {
  if (depth > MAX_JSON_DEPTH) return true;
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (hasForbiddenKeys(value[i], depth + 1)) return true;
    }
    return false;
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys(value[key], depth + 1)) return true;
  }
  return false;
}

function findUnknownKeys(obj, allowed) {
  const allowedSet = new Set(allowed);
  return Object.keys(obj).filter((k) => !allowedSet.has(k));
}

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function normalizeVaultSettings(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'invalid_settings' };
  const out = {};
  if (raw.progress !== undefined) {
    if (!isPlainObject(raw.progress)) return { ok: false, error: 'invalid_progress' };
    out.progress = raw.progress;
  }
  if (raw.notes !== undefined) {
    if (!isPlainObject(raw.notes)) return { ok: false, error: 'invalid_notes' };
    out.notes = raw.notes;
  }
  if (raw.userInfo !== undefined) {
    if (!isPlainObject(raw.userInfo)) return { ok: false, error: 'invalid_user_info' };
    const info = {};
    for (const field of ['fullName', 'email', 'phone', 'address', 'city', 'state']) {
      if (raw.userInfo[field] !== undefined) {
        if (typeof raw.userInfo[field] !== 'string') return { ok: false, error: 'invalid_user_info' };
        info[field] = raw.userInfo[field].slice(0, 200);
      }
    }
    out.userInfo = info;
  }
  if (raw.activityLog !== undefined) {
    if (!Array.isArray(raw.activityLog)) return { ok: false, error: 'invalid_activity_log' };
    out.activityLog = raw.activityLog.slice(0, MAX_ACTIVITY_ENTRIES);
  }
  if (raw.preferences !== undefined) {
    if (!isPlainObject(raw.preferences)) return { ok: false, error: 'invalid_preferences' };
    out.preferences = raw.preferences;
  }
  const unknown = findUnknownKeys(raw, ['progress', 'notes', 'userInfo', 'activityLog', 'preferences']);
  if (unknown.length > 0) {
    return { ok: false, error: 'unexpected_settings_fields', fields: unknown };
  }
  return { ok: true, settings: out };
}

export async function safeHubFetch(url, opts = {}) {
  const { timeoutMs = 5000, isDev = false, fetchImpl = fetch, ...init } = opts;
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch (err) {
    throw new Error(`Invalid hub URL: ${err instanceof Error ? err.message : 'parse failed'}`);
  }
  const isLocalHttp =
    isDev &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Hub URL must use HTTPS.');
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new Error('Hub URL must not contain credentials or fragments.');
  }
  return fetchImpl(parsed.toString(), {
    ...init,
    redirect: 'error',
    signal: init.signal || AbortSignal.timeout(timeoutMs),
  });
}

async function readBoundedBytes(res, maxBytes) {
  const declaredRaw = res.headers.get('content-length');
  if (declaredRaw) {
    const declared = Number(declaredRaw);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error('Upstream response too large.');
    }
  }
  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new Error('Upstream response too large.');
    }
    return bytes;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total <= maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Upstream response too large.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < chunks.length; i += 1) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

export async function readBoundedJson(res, maxBytes = MAX_UPSTREAM_JSON_BYTES) {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (REJECTED_UPSTREAM_CTS.some((bad) => ct.includes(bad))) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error('Unexpected upstream content-type.');
  }
  const bytes = await readBoundedBytes(res, maxBytes);
  const parsed = JSON.parse(dec.decode(bytes));
  if (hasForbiddenKeys(parsed)) {
    throw new Error('Unsafe JSON structure.');
  }
  return parsed;
}

async function readBoundedRequestJson(request, maxBytes = MAX_CONFIG_BODY_BYTES) {
  const ct = (request.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
  if (ct !== 'application/json') {
    return { ok: false, status: 415, error: 'unsupported_media_type' };
  }
  let bytes;
  try {
    bytes = await readBoundedBytes(request, maxBytes);
  } catch (err) {
    return { ok: false, status: 413, error: err ? 'payload_too_large' : 'payload_too_large' };
  }
  let parsed;
  try {
    parsed = JSON.parse(dec.decode(bytes));
  } catch (err) {
    return { ok: false, status: 400, error: err ? 'invalid_json' : 'invalid_json' };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, status: 400, error: 'invalid_json' };
  }
  if (hasForbiddenKeys(parsed)) {
    return { ok: false, status: 400, error: 'forbidden_keys' };
  }
  return { ok: true, data: parsed };
}

function getClientIp(request) {
  return (request.headers.get('CF-Connecting-IP') || '').trim().slice(0, 64) || 'unknown';
}

async function checkKvRateLimit(kv, keyPrefix, identifier, limit, windowSec, nowMs) {
  if (!kv) return { allowed: true, retryAfter: 0 };
  const bucket = Math.floor(nowMs / (windowSec * 1000));
  const idHash = (await sha256Hex(identifier)).slice(0, 24);
  const key = `${keyPrefix}:${idHash}:${bucket}`;
  const raw = await kv.get(key).catch(() => null);
  const count = raw ? Number.parseInt(raw, 10) || 0 : 0;
  if (count >= limit) {
    return { allowed: false, retryAfter: windowSec };
  }
  await kv.put(key, String(count + 1), { expirationTtl: windowSec }).catch(() => undefined);
  return { allowed: true, retryAfter: 0 };
}

async function deleteKv(kv, key) {
  if (!kv) return;
  if (typeof kv.delete === 'function') {
    await kv.delete(key).catch(() => undefined);
    return;
  }
  await kv.put(key, '', { expirationTtl: 60 }).catch(() => undefined);
}

function ensureCsrfCookie(request, isDev) {
  const names = cookieNames(isDev);
  const existing = parseCookieValue(request.headers.get('Cookie'), names.csrf);
  if (CSRF_TOKEN_RE.test(existing)) {
    return { token: existing, setCookie: null };
  }
  const token = randomBase64Url(32);
  return {
    token,
    setCookie: buildCookieHeader(names.csrf, token, SESSION_TTL_SECONDS, isDev),
  };
}

function isSameOriginHeader(request) {
  const reqOrigin = new URL(request.url).origin;
  const originHeader = request.headers.get('Origin');
  const fetchSite = (request.headers.get('Sec-Fetch-Site') || '').trim().toLowerCase();
  if (originHeader && originHeader !== 'null') {
    try {
      return new URL(originHeader).origin === reqOrigin;
    } catch (err) {
      return !err;
    }
  }
  return fetchSite === 'same-origin';
}

export async function verifyMutationCsrf(request, isDev) {
  if (!isSameOriginHeader(request)) {
    return { ok: false, error: 'origin_mismatch' };
  }
  const names = cookieNames(isDev);
  const cookieToken = parseCookieValue(request.headers.get('Cookie'), names.csrf);
  const headerToken = (request.headers.get('X-CSRF-Token') || '').trim();
  if (
    !CSRF_TOKEN_RE.test(cookieToken) ||
    !CSRF_TOKEN_RE.test(headerToken) ||
    !(await safeEqual(headerToken, cookieToken))
  ) {
    return { ok: false, error: 'csrf_invalid' };
  }
  return { ok: true };
}

async function fetchJwksKeys(issuer, opts = {}) {
  if (Array.isArray(opts.jwksKeys)) {
    return opts.jwksKeys;
  }
  const nowMs = opts.nowMs || Date.now();
  const useCache = !opts.fetchImpl || opts.fetchImpl === fetch;
  if (useCache) {
    const cached = jwksCache.get(issuer);
    if (cached && cached.expiresAt > nowMs) {
      return cached.keys;
    }
  }
  const res = await safeHubFetch(`${issuer}/oauth2/jwks`, {
    isDev: Boolean(opts.isDev),
    fetchImpl: opts.fetchImpl,
    timeoutMs: 5000,
  });
  if (!res.ok) {
    throw new Error('Failed to fetch JWKS.');
  }
  const data = await readBoundedJson(res, 64 * 1024);
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  if (useCache && keys.length > 0) {
    jwksCache.set(issuer, { keys, expiresAt: nowMs + 5 * 60 * 1000 });
  }
  return keys;
}

export async function verifyIdTokenRs256(idToken, expected, opts = {}) {
  if (!idToken || typeof idToken !== 'string') return { ok: false, error: 'missing_id_token' };
  const parts = idToken.split('.');
  if (parts.length !== 3) return { ok: false, error: 'malformed_id_token' };

  let header;
  let payload;
  try {
    header = JSON.parse(dec.decode(base64UrlToBytes(parts[0])));
    payload = JSON.parse(dec.decode(base64UrlToBytes(parts[1])));
  } catch (err) {
    return { ok: false, error: err ? 'malformed_id_token' : 'malformed_id_token' };
  }

  if (
    !header ||
    header.alg !== 'RS256' ||
    header.typ === 'site-config+jwt' ||
    !payload ||
    typeof payload !== 'object' ||
    payload.token_use === 'access'
  ) {
    return { ok: false, error: 'invalid_token_type' };
  }

  let keys;
  try {
    keys = await fetchJwksKeys(expected.issuer, opts);
  } catch (err) {
    return { ok: false, error: err ? 'jwks_unavailable' : 'jwks_unavailable' };
  }

  const candidates = keys.filter(
    (k) =>
      k &&
      k.kty === 'RSA' &&
      k.n &&
      k.e &&
      (!header.kid || !k.kid || k.kid === header.kid),
  );
  if (candidates.length === 0) return { ok: false, error: 'signing_key_not_found' };

  const signedBytes = enc.encode(`${parts[0]}.${parts[1]}`);
  const sigBytes = base64UrlToBytes(parts[2]);
  let verified = false;
  for (let i = 0; i < candidates.length; i += 1) {
    try {
      const pubJwk = { kty: candidates[i].kty, n: candidates[i].n, e: candidates[i].e };
      const key = await crypto.subtle.importKey(
        'jwk',
        pubJwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      if (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sigBytes, signedBytes)) {
        verified = true;
        break;
      }
    } catch (err) {
      if (err) continue;
    }
  }
  if (!verified) return { ok: false, error: 'bad_signature' };

  const audOk =
    payload.aud === expected.clientId ||
    (Array.isArray(payload.aud) && payload.aud.includes(expected.clientId));
  const nowSec = Math.floor((opts.nowMs || Date.now()) / 1000);
  if (payload.iss !== expected.issuer || !audOk) {
    return { ok: false, error: 'issuer_or_aud_mismatch' };
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp + 60 < nowSec) {
    return { ok: false, error: 'token_expired' };
  }
  if (payload.sub !== expected.sub) {
    return { ok: false, error: 'sub_mismatch' };
  }
  if (typeof payload.nonce !== 'string' || !(await safeEqual(payload.nonce, expected.nonce))) {
    return { ok: false, error: 'nonce_mismatch' };
  }
  return { ok: true, payload };
}

function anonymousDecision(reason = 'unauthenticated') {
  return {
    authenticated: false,
    reason,
    principalType: 'anonymous',
    groups: [],
  };
}

function hasMfaAmr(amr) {
  return Array.isArray(amr) && amr.some((m) => MFA_AMR_VALUES.has(String(m).toLowerCase()));
}

function sanitizeDecisionForClient(decision, issuerOrigin) {
  if (!decision || !decision.authenticated) {
    return {
      authenticated: false,
      reason: decision?.reason || 'unauthenticated',
      principalType: 'anonymous',
      groups: [],
      mfa: false,
    };
  }
  const amr = Array.isArray(decision.amr) ? decision.amr : decision.zeroTrust?.amr || [];
  return {
    authenticated: true,
    principalType: decision.principalType || 'user',
    user: decision.user
      ? {
          id: decision.user.id,
          email: decision.user.email,
          emailVerified: Boolean(decision.user.emailVerified),
          isAdmin: Boolean(decision.user.isAdmin),
        }
      : null,
    profile: decision.profile
      ? {
          username: decision.profile.username || null,
          displayName: decision.profile.displayName || '',
          avatarUrl: sanitizeAvatarUrl(decision.profile.avatarUrl, issuerOrigin),
        }
      : null,
    siteRole: decision.siteRole || null,
    siteConfigVersion: Number.isInteger(decision.siteConfigVersion) ? decision.siteConfigVersion : 0,
    groups: Array.isArray(decision.groups) ? decision.groups : [],
    mfa: hasMfaAmr(amr),
    zeroTrust: decision.zeroTrust
      ? {
          authMethod: decision.zeroTrust.authMethod,
          isWarp: Boolean(decision.zeroTrust.isWarp),
          isGateway: Boolean(decision.zeroTrust.isGateway),
        }
      : null,
  };
}

async function verifyAccessToken(env, accessToken, ip, opts = {}) {
  const isDev = Boolean(opts.isDev);
  const siteSlug = (env.AUTH_HUB_SITE_SLUG || DEFAULT_SITE_SLUG).trim();
  if (env.AUTH_HUB && typeof env.AUTH_HUB.verifyRequest === 'function') {
    try {
      return await env.AUTH_HUB.verifyRequest({
        siteSlug,
        oidcBearerToken: accessToken,
        ip,
      });
    } catch (err) {
      return anonymousDecision(err ? 'rpc_error' : 'rpc_error');
    }
  }
  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);
  if (!issuer) return anonymousDecision('unconfigured');
  try {
    const res = await safeHubFetch(`${issuer}/oauth2/userinfo`, {
      isDev,
      fetchImpl: opts.fetchImpl,
      timeoutMs: 4000,
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return anonymousDecision('invalid_token');
    const info = await readBoundedJson(res, 64 * 1024);
    const sub = typeof info?.sub === 'string' ? info.sub : '';
    const email = typeof info?.email === 'string' ? info.email : '';
    if (!sub || !email) return anonymousDecision('invalid_userinfo');
    const roles = info?.roles && typeof info.roles === 'object' ? info.roles : {};
    const rawRole = roles[siteSlug];
    const siteRole =
      rawRole === 'viewer' || rawRole === 'member' || rawRole === 'editor' || rawRole === 'admin'
        ? rawRole
        : null;
    return {
      authenticated: true,
      principalType: 'user',
      user: {
        id: sub,
        email,
        emailVerified: Boolean(info.email_verified),
        isAdmin: Boolean(info.is_admin),
      },
      profile: {
        username: typeof info.username === 'string' ? info.username : null,
        displayName: typeof info.name === 'string' ? info.name : email.split('@')[0] || email,
        avatarUrl: typeof info.picture === 'string' ? info.picture : null,
      },
      siteRole,
      groups: Array.isArray(info.groups) ? info.groups.filter((g) => typeof g === 'string') : [],
      amr: Array.isArray(info.amr) ? info.amr.filter((a) => typeof a === 'string') : [],
    };
  } catch (err) {
    return anonymousDecision(err ? 'userinfo_error' : 'userinfo_error');
  }
}

export async function startHubLogin(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const nowMs = opts.nowMs || Date.now();
  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);
  const clientId = (env.AUTH_HUB_CLIENT_ID || '').trim();
  const clientSecret = (env.AUTH_HUB_CLIENT_SECRET || '').trim();
  if (!issuer || !clientId || !clientSecret) {
    return redirectResponse(request, 303, '/?auth_error=unconfigured');
  }

  const rl = await checkKvRateLimit(
    env.SESSION,
    `${RL_PREFIX}:login`,
    getClientIp(request),
    LOGIN_RL_LIMIT,
    LOGIN_RL_WINDOW_SEC,
    nowMs,
  );
  if (!rl.allowed) {
    return jsonResponse(
      request,
      { ok: false, error: 'rate_limited' },
      429,
      { 'Retry-After': String(rl.retryAfter) },
    );
  }

  const reqUrl = new URL(request.url);
  const next = safeNextPath(reqUrl.searchParams.get('next'), '/');
  const redirectUri = new URL('/auth/callback', reqUrl.origin).toString();
  const state = randomBase64Url(24);
  const verifier = randomBase64Url(32);
  const nonce = randomBase64Url(24);
  const challenge = await sha256Base64Url(verifier);
  const flowCookie = buildCookieHeader(
    cookieNames(isDev).flow,
    JSON.stringify({ state, verifier, nonce, next }),
    FLOW_TTL_SECONDS,
    isDev,
  );

  try {
    const parRes = await safeHubFetch(`${issuer}/oauth2/par`, {
      method: 'POST',
      isDev,
      fetchImpl: opts.fetchImpl,
      timeoutMs: 4000,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: DEFAULT_SCOPES,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      }),
    });
    if (parRes.ok) {
      const par = await readBoundedJson(parRes, 16 * 1024);
      if (typeof par?.request_uri === 'string' && par.request_uri.startsWith('urn:')) {
        const authorizeUrl = new URL(`${issuer}/oauth2/authorize`);
        authorizeUrl.searchParams.set('client_id', clientId);
        authorizeUrl.searchParams.set('request_uri', par.request_uri);
        return redirectResponse(request, 302, authorizeUrl.toString(), [flowCookie]);
      }
    }
  } catch (err) {
    console.warn('PAR fallback triggered:', err instanceof Error ? err.message : 'network');
  }

  const authorizeUrl = new URL(`${issuer}/oauth2/authorize`);
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('scope', DEFAULT_SCOPES);
  authorizeUrl.searchParams.set('state', state);
  authorizeUrl.searchParams.set('nonce', nonce);
  authorizeUrl.searchParams.set('code_challenge', challenge);
  authorizeUrl.searchParams.set('code_challenge_method', 'S256');
  return redirectResponse(request, 302, authorizeUrl.toString(), [flowCookie]);
}

export async function handleHubCallback(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const names = cookieNames(isDev);
  const clearFlow = buildCookieHeader(names.flow, '', 0, isDev);
  const reqUrl = new URL(request.url);

  if (reqUrl.searchParams.get('error')) {
    return redirectResponse(request, 303, '/?auth_error=denied', [clearFlow]);
  }
  const rawFlow = parseCookieValue(request.headers.get('Cookie'), names.flow);
  if (!rawFlow) {
    return redirectResponse(request, 303, '/?auth_error=missing_state', [clearFlow]);
  }

  let flow;
  try {
    flow = JSON.parse(rawFlow);
  } catch (err) {
    return redirectResponse(request, 303, err ? '/?auth_error=invalid_state' : '/', [clearFlow]);
  }

  const code = reqUrl.searchParams.get('code') || '';
  const state = reqUrl.searchParams.get('state') || '';
  if (!code || !state || typeof flow?.state !== 'string' || !(await safeEqual(state, flow.state))) {
    return redirectResponse(request, 303, '/?auth_error=invalid_state', [clearFlow]);
  }

  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);
  const clientId = (env.AUTH_HUB_CLIENT_ID || '').trim();
  const clientSecret = (env.AUTH_HUB_CLIENT_SECRET || '').trim();
  if (!issuer || !clientId || !clientSecret || !env.SESSION) {
    return redirectResponse(request, 303, '/?auth_error=unconfigured', [clearFlow]);
  }

  const redirectUri = new URL('/auth/callback', reqUrl.origin).toString();
  let tokens;
  try {
    const tokenRes = await safeHubFetch(`${issuer}/oauth2/token`, {
      method: 'POST',
      isDev,
      fetchImpl: opts.fetchImpl,
      timeoutMs: 5000,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
        code_verifier: String(flow.verifier || ''),
      }),
    });
    if (!tokenRes.ok) {
      return redirectResponse(request, 303, '/?auth_error=token_exchange_failed', [clearFlow]);
    }
    tokens = await readBoundedJson(tokenRes, 64 * 1024);
  } catch (err) {
    console.warn('OIDC token exchange failed:', err instanceof Error ? err.message : 'network');
    return redirectResponse(request, 303, '/?auth_error=token_exchange_failed', [clearFlow]);
  }

  if (!tokens?.access_token || !tokens?.id_token) {
    return redirectResponse(request, 303, '/?auth_error=missing_tokens', [clearFlow]);
  }

  const decision = await verifyAccessToken(env, tokens.access_token, getClientIp(request), {
    isDev,
    fetchImpl: opts.fetchImpl,
  });
  if (!decision.authenticated || !decision.user?.id) {
    return redirectResponse(request, 303, '/?auth_error=verification_failed', [clearFlow]);
  }

  const idCheck = await verifyIdTokenRs256(
    tokens.id_token,
    {
      issuer,
      clientId,
      sub: decision.user.id,
      nonce: String(flow.nonce || ''),
    },
    { isDev, fetchImpl: opts.fetchImpl, jwksKeys: opts.jwksKeys, nowMs: opts.nowMs },
  );
  if (!idCheck.ok) {
    console.warn('OIDC id_token verification rejected:', idCheck.error);
    return redirectResponse(request, 303, '/?auth_error=invalid_id_token', [clearFlow]);
  }

  const sessionToken = randomBase64Url(32);
  const csrfToken = randomBase64Url(32);
  const kvKey = `hub:sess:${await sha256Hex(sessionToken)}`;
  await env.SESSION.put(
    kvKey,
    JSON.stringify({
      accessToken: tokens.access_token,
      refreshToken: typeof tokens.refresh_token === 'string' ? tokens.refresh_token : undefined,
      createdAt: new Date(opts.nowMs || Date.now()).toISOString(),
    }),
    { expirationTtl: SESSION_TTL_SECONDS },
  );

  return redirectResponse(request, 303, safeNextPath(flow.next, '/'), [
    clearFlow,
    buildCookieHeader(names.session, sessionToken, SESSION_TTL_SECONDS, isDev),
    buildCookieHeader(names.csrf, csrfToken, SESSION_TTL_SECONDS, isDev),
  ]);
}

export async function getHubAuth(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const siteSlug = (env.AUTH_HUB_SITE_SLUG || DEFAULT_SITE_SLUG).trim();
  const ip = getClientIp(request);

  const cfAccessJwt = request.headers.get('Cf-Access-Jwt-Assertion');
  const cfAuthCookie = parseCookieValue(request.headers.get('Cookie'), 'CF_Authorization');
  if ((cfAccessJwt || cfAuthCookie) && env.AUTH_HUB && typeof env.AUTH_HUB.verifyRequest === 'function') {
    try {
      const ztDecision = await env.AUTH_HUB.verifyRequest({
        siteSlug,
        cfAccessJwt,
        cfAuthCookie: cfAuthCookie || null,
        ip,
      });
      if (ztDecision?.authenticated) {
        return { decision: ztDecision, via: 'zero_trust', accessToken: null, clearCookie: false };
      }
    } catch (err) {
      console.warn('Zero Trust RPC check failed:', err instanceof Error ? err.message : 'rpc');
    }
  }

  if (!env.SESSION) {
    return { decision: anonymousDecision('unauthenticated'), via: 'none', accessToken: null, clearCookie: false };
  }

  const sessionToken = parseCookieValue(request.headers.get('Cookie'), cookieNames(isDev).session);
  if (!sessionToken || sessionToken.length < 16) {
    return { decision: anonymousDecision('unauthenticated'), via: 'none', accessToken: null, clearCookie: false };
  }

  const kvKey = `hub:sess:${await sha256Hex(sessionToken)}`;
  const raw = await env.SESSION.get(kvKey).catch(() => null);
  if (!raw) {
    return { decision: anonymousDecision('session_expired'), via: 'none', accessToken: null, clearCookie: true };
  }

  let stored;
  try {
    stored = JSON.parse(raw);
  } catch (err) {
    await deleteKv(env.SESSION, kvKey);
    return {
      decision: anonymousDecision(err ? 'session_corrupt' : 'session_corrupt'),
      via: 'none',
      accessToken: null,
      clearCookie: true,
    };
  }

  let decision = await verifyAccessToken(env, stored.accessToken, ip, {
    isDev,
    fetchImpl: opts.fetchImpl,
  });
  if (decision.authenticated) {
    return { decision, via: 'hub_session', accessToken: stored.accessToken, clearCookie: false };
  }

  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);
  const clientId = (env.AUTH_HUB_CLIENT_ID || '').trim();
  const clientSecret = (env.AUTH_HUB_CLIENT_SECRET || '').trim();
  if (stored.refreshToken && issuer && clientId && clientSecret) {
    try {
      const refRes = await safeHubFetch(`${issuer}/oauth2/token`, {
        method: 'POST',
        isDev,
        fetchImpl: opts.fetchImpl,
        timeoutMs: 4000,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: stored.refreshToken,
          client_id: clientId,
          client_secret: clientSecret,
        }),
      });
      if (refRes.ok) {
        const refreshed = await readBoundedJson(refRes, 64 * 1024);
        if (typeof refreshed?.access_token === 'string' && refreshed.access_token) {
          await env.SESSION.put(
            kvKey,
            JSON.stringify({
              accessToken: refreshed.access_token,
              refreshToken:
                typeof refreshed.refresh_token === 'string'
                  ? refreshed.refresh_token
                  : stored.refreshToken,
              createdAt: new Date(opts.nowMs || Date.now()).toISOString(),
            }),
            { expirationTtl: SESSION_TTL_SECONDS },
          );
          decision = await verifyAccessToken(env, refreshed.access_token, ip, {
            isDev,
            fetchImpl: opts.fetchImpl,
          });
          if (decision.authenticated) {
            return {
              decision,
              via: 'hub_session',
              accessToken: refreshed.access_token,
              clearCookie: false,
            };
          }
        }
      }
    } catch (err) {
      console.warn('Refresh rotation failed:', err instanceof Error ? err.message : 'network');
    }
  }

  await deleteKv(env.SESSION, kvKey);
  return { decision: anonymousDecision('session_invalid'), via: 'none', accessToken: null, clearCookie: true };
}

export async function handleGetAuthMe(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);
  const configured = Boolean(
    (issuer && (env.AUTH_HUB_CLIENT_ID || '').trim() && (env.AUTH_HUB_CLIENT_SECRET || '').trim()) ||
      env.AUTH_HUB,
  );
  const auth = await getHubAuth(request, env, opts);
  const csrf = ensureCsrfCookie(request, isDev);
  const cookies = [];
  if (auth.clearCookie) {
    cookies.push(buildCookieHeader(cookieNames(isDev).session, '', 0, isDev));
  }
  if (csrf.setCookie) cookies.push(csrf.setCookie);

  return jsonResponse(
    request,
    {
      ok: true,
      configured,
      via: auth.via,
      csrfToken: csrf.token,
      hubBaseUrl: issuer || 'https://auth.aisecurity.win',
      ...sanitizeDecisionForClient(auth.decision, issuer),
    },
    200,
    {},
    cookies,
  );
}

export async function handleHubLogout(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const csrfCheck = await verifyMutationCsrf(request, isDev);
  if (!csrfCheck.ok) {
    return jsonResponse(request, { ok: false, error: csrfCheck.error }, 403);
  }

  const names = cookieNames(isDev);
  if (env.SESSION) {
    const sessionToken = parseCookieValue(request.headers.get('Cookie'), names.session);
    if (sessionToken) {
      await deleteKv(env.SESSION, `hub:sess:${await sha256Hex(sessionToken)}`);
    }
  }

  const origin = new URL(request.url).origin;
  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);
  const logoutUrl = issuer
    ? `${issuer}/oauth2/logout?post_logout_redirect_uri=${encodeURIComponent(`${origin}/?logged_out=1`)}`
    : '/?logged_out=1';
  const clearCookies = [
    buildCookieHeader(names.session, '', 0, isDev),
    buildCookieHeader(names.csrf, '', 0, isDev),
  ];

  const accept = (request.headers.get('Accept') || '').toLowerCase();
  if (accept.includes('application/json')) {
    return jsonResponse(request, { ok: true, logoutUrl }, 200, {}, clearCookies);
  }
  return redirectResponse(request, 303, logoutUrl, clearCookies);
}

export async function handleGetUserConfig(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const auth = await getHubAuth(request, env, opts);
  if (!auth.decision.authenticated || !auth.accessToken) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }
  const siteSlug = (env.AUTH_HUB_SITE_SLUG || DEFAULT_SITE_SLUG).trim();
  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);

  if (
    env.AUTH_HUB &&
    typeof env.AUTH_HUB.getSiteConfig === 'function' &&
    typeof env.AUTH_HUB.listSiteConfigArchives === 'function'
  ) {
    const [cfg, arch] = await Promise.all([
      env.AUTH_HUB.getSiteConfig({ siteSlug, oidcBearerToken: auth.accessToken, scope: 'user' }),
      env.AUTH_HUB.listSiteConfigArchives({
        siteSlug,
        oidcBearerToken: auth.accessToken,
        scope: 'user',
        limit: 10,
      }),
    ]);
    if (!cfg?.ok) {
      return jsonResponse(request, { ok: false, error: cfg?.error || 'config_unavailable' }, 502);
    }
    return jsonResponse(request, {
      ok: true,
      version: Number(cfg.version || 0),
      sha256: cfg.sha256 || null,
      changeSummary: cfg.changeSummary || '',
      updatedAt: cfg.updatedAt || null,
      settings: cfg.settings && typeof cfg.settings === 'object' ? cfg.settings : {},
      archives: arch?.ok ? arch.archives || [] : [],
    });
  }

  if (!issuer) return jsonResponse(request, { ok: false, error: 'unconfigured' }, 503);
  try {
    const [cfgRes, archRes] = await Promise.all([
      safeHubFetch(`${issuer}/api/v1/site-config?scope=user`, {
        isDev,
        fetchImpl: opts.fetchImpl,
        timeoutMs: 5000,
        headers: { Authorization: `Bearer ${auth.accessToken}` },
      }),
      safeHubFetch(`${issuer}/api/v1/site-config/archives?scope=user&limit=10`, {
        isDev,
        fetchImpl: opts.fetchImpl,
        timeoutMs: 5000,
        headers: { Authorization: `Bearer ${auth.accessToken}` },
      }),
    ]);
    const cfgData = await readBoundedJson(cfgRes, MAX_UPSTREAM_JSON_BYTES);
    if (!cfgRes.ok || !cfgData?.ok) {
      return jsonResponse(
        request,
        { ok: false, error: cfgData?.error || 'config_unavailable' },
        cfgRes.status || 502,
      );
    }
    const archData = archRes.ok ? await readBoundedJson(archRes, MAX_UPSTREAM_JSON_BYTES).catch(() => null) : null;
    return jsonResponse(request, {
      ok: true,
      version: Number(cfgData.version || 0),
      sha256: cfgData.sha256 || null,
      changeSummary: cfgData.change_summary || '',
      updatedAt: cfgData.updated_at || null,
      settings: cfgData.settings && typeof cfgData.settings === 'object' ? cfgData.settings : {},
      archives: Array.isArray(archData?.archives) ? archData.archives : [],
    });
  } catch (err) {
    console.warn('Config fetch failed:', err instanceof Error ? err.message : 'network');
    return jsonResponse(request, { ok: false, error: 'config_unavailable' }, 502);
  }
}

export async function handlePutUserConfig(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const csrfCheck = await verifyMutationCsrf(request, isDev);
  if (!csrfCheck.ok) {
    return jsonResponse(request, { ok: false, error: csrfCheck.error }, 403);
  }
  const auth = await getHubAuth(request, env, opts);
  if (!auth.decision.authenticated || !auth.decision.user?.id || !auth.accessToken) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }
  const rl = await checkKvRateLimit(
    env.SESSION,
    `${RL_PREFIX}:cfg`,
    auth.decision.user.id,
    CONFIG_WRITE_RL_LIMIT,
    CONFIG_WRITE_RL_WINDOW_SEC,
    opts.nowMs || Date.now(),
  );
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const parsed = await readBoundedRequestJson(request, MAX_CONFIG_BODY_BYTES);
  if (!parsed.ok) {
    return jsonResponse(request, { ok: false, error: parsed.error }, parsed.status);
  }
  const unknown = findUnknownKeys(parsed.data, ['settings', 'expectedVersion', 'changeSummary']);
  if (unknown.length > 0) {
    return jsonResponse(request, { ok: false, error: 'unexpected_fields', fields: unknown }, 400);
  }
  const normalized = normalizeVaultSettings(parsed.data.settings);
  if (!normalized.ok) {
    return jsonResponse(
      request,
      { ok: false, error: normalized.error, ...(normalized.fields ? { fields: normalized.fields } : {}) },
      400,
    );
  }
  const expectedVersion =
    Number.isInteger(parsed.data.expectedVersion) && parsed.data.expectedVersion >= 0
      ? parsed.data.expectedVersion
      : undefined;
  const changeSummary =
    typeof parsed.data.changeSummary === 'string'
      ? parsed.data.changeSummary.slice(0, 200)
      : 'Saved from d4t4.win';

  const siteSlug = (env.AUTH_HUB_SITE_SLUG || DEFAULT_SITE_SLUG).trim();
  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);
  if (env.AUTH_HUB && typeof env.AUTH_HUB.updateSiteConfig === 'function') {
    const res = await env.AUTH_HUB.updateSiteConfig({
      siteSlug,
      oidcBearerToken: auth.accessToken,
      scope: 'user',
      settings: normalized.settings,
      expectedVersion,
      changeSummary,
    });
    if (!res?.ok) {
      const status = res?.error === 'version_conflict' ? 409 : 400;
      return jsonResponse(
        request,
        { ok: false, error: res?.error || 'update_failed', currentVersion: res?.currentVersion },
        status,
      );
    }
    return jsonResponse(request, {
      ok: true,
      version: Number(res.version || 0),
      archivedVersion: res.archivedVersion ?? null,
      sha256: res.sha256 || null,
      changeSummary: res.changeSummary || '',
      updatedAt: res.updatedAt || null,
      settings: res.settings || normalized.settings,
    });
  }

  if (!issuer) return jsonResponse(request, { ok: false, error: 'unconfigured' }, 503);
  try {
    const res = await safeHubFetch(`${issuer}/api/v1/site-config?scope=user`, {
      method: 'PUT',
      isDev,
      fetchImpl: opts.fetchImpl,
      timeoutMs: 5000,
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
        ...(expectedVersion !== undefined ? { 'If-Match': `"v${expectedVersion}"` } : {}),
      },
      body: JSON.stringify({
        settings: normalized.settings,
        expected_version: expectedVersion,
        change_summary: changeSummary,
      }),
    });
    const data = await readBoundedJson(res, MAX_UPSTREAM_JSON_BYTES);
    if (!res.ok || !data?.ok) {
      return jsonResponse(
        request,
        { ok: false, error: data?.error || 'update_failed', currentVersion: data?.current_version },
        res.status || 400,
      );
    }
    return jsonResponse(request, {
      ok: true,
      version: Number(data.version || 0),
      archivedVersion: data.archived_version ?? null,
      sha256: data.sha256 || null,
      changeSummary: data.change_summary || '',
      updatedAt: data.updated_at || null,
      settings: data.settings || normalized.settings,
    });
  } catch (err) {
    console.warn('Config update failed:', err instanceof Error ? err.message : 'network');
    return jsonResponse(request, { ok: false, error: 'update_failed' }, 502);
  }
}

export async function handleRestoreUserConfig(request, env, opts = {}) {
  const isDev = Boolean(opts.isDev ?? isLocalDevRequest(request));
  const csrfCheck = await verifyMutationCsrf(request, isDev);
  if (!csrfCheck.ok) {
    return jsonResponse(request, { ok: false, error: csrfCheck.error }, 403);
  }
  const auth = await getHubAuth(request, env, opts);
  if (!auth.decision.authenticated || !auth.decision.user?.id || !auth.accessToken) {
    return jsonResponse(request, { ok: false, error: 'unauthorized' }, 401);
  }
  const rl = await checkKvRateLimit(
    env.SESSION,
    `${RL_PREFIX}:cfg`,
    auth.decision.user.id,
    CONFIG_WRITE_RL_LIMIT,
    CONFIG_WRITE_RL_WINDOW_SEC,
    opts.nowMs || Date.now(),
  );
  if (!rl.allowed) {
    return jsonResponse(request, { ok: false, error: 'rate_limited' }, 429, {
      'Retry-After': String(rl.retryAfter),
    });
  }

  const parsed = await readBoundedRequestJson(request, 8 * 1024);
  if (!parsed.ok) {
    return jsonResponse(request, { ok: false, error: parsed.error }, parsed.status);
  }
  const unknown = findUnknownKeys(parsed.data, ['targetVersion', 'expectedVersion']);
  if (unknown.length > 0) {
    return jsonResponse(request, { ok: false, error: 'unexpected_fields', fields: unknown }, 400);
  }
  const targetVersion = parsed.data.targetVersion;
  if (!Number.isInteger(targetVersion) || targetVersion < 1) {
    return jsonResponse(request, { ok: false, error: 'invalid_version' }, 400);
  }
  const expectedVersion =
    Number.isInteger(parsed.data.expectedVersion) && parsed.data.expectedVersion >= 0
      ? parsed.data.expectedVersion
      : undefined;

  const siteSlug = (env.AUTH_HUB_SITE_SLUG || DEFAULT_SITE_SLUG).trim();
  const issuer = normalizeIssuer(env.AUTH_HUB_ISSUER, isDev);
  if (env.AUTH_HUB && typeof env.AUTH_HUB.restoreSiteConfigArchive === 'function') {
    const res = await env.AUTH_HUB.restoreSiteConfigArchive({
      siteSlug,
      oidcBearerToken: auth.accessToken,
      scope: 'user',
      targetVersion,
      expectedVersion,
    });
    if (!res?.ok) {
      const status =
        res?.error === 'version_conflict' ? 409 : res?.error === 'archive_not_found' ? 404 : 400;
      return jsonResponse(
        request,
        { ok: false, error: res?.error || 'restore_failed', currentVersion: res?.currentVersion },
        status,
      );
    }
    return jsonResponse(request, {
      ok: true,
      version: Number(res.version || 0),
      archivedVersion: res.archivedVersion ?? null,
      restoredFromVersion: Number(res.restoredFromVersion ?? targetVersion),
      sha256: res.sha256 || null,
      changeSummary: res.changeSummary || '',
      updatedAt: res.updatedAt || null,
      settings: res.settings || {},
    });
  }

  if (!issuer) return jsonResponse(request, { ok: false, error: 'unconfigured' }, 503);
  try {
    const res = await safeHubFetch(
      `${issuer}/api/v1/site-config/archives/${targetVersion}/restore?scope=user`,
      {
        method: 'POST',
        isDev,
        fetchImpl: opts.fetchImpl,
        timeoutMs: 5000,
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          'Content-Type': 'application/json',
          ...(expectedVersion !== undefined ? { 'If-Match': `"v${expectedVersion}"` } : {}),
        },
        body: JSON.stringify({ expected_version: expectedVersion }),
      },
    );
    const data = await readBoundedJson(res, MAX_UPSTREAM_JSON_BYTES);
    if (!res.ok || !data?.ok) {
      return jsonResponse(
        request,
        { ok: false, error: data?.error || 'restore_failed', currentVersion: data?.current_version },
        res.status || 400,
      );
    }
    return jsonResponse(request, {
      ok: true,
      version: Number(data.version || 0),
      archivedVersion: data.archived_version ?? null,
      restoredFromVersion: Number(data.restored_from_version || targetVersion),
      sha256: data.sha256 || null,
      changeSummary: data.change_summary || '',
      updatedAt: data.updated_at || null,
      settings: data.settings || {},
    });
  } catch (err) {
    console.warn('Config restore failed:', err instanceof Error ? err.message : 'network');
    return jsonResponse(request, { ok: false, error: 'restore_failed' }, 502);
  }
}
