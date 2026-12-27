import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getHubAuth,
  handleGetAuthMe,
  handleGetUserConfig,
  handleHubCallback,
  handleHubLogout,
  handleOptionsDisallowed,
  handlePutUserConfig,
  handleRestoreUserConfig,
  startHubLogin,
} from '../functions/_lib/hubAuth.js';

const ISSUER = 'https://auth.aisecurity.win';
const SITE_ORIGIN = 'https://d4t4.win';
const CLIENT_ID = 'site_d4t4';
const CLIENT_SECRET = 'test-client-secret-value';

function b64u(input) {
  const bytes = input instanceof Uint8Array ? input : new TextEncoder().encode(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function createRsaKeypair(kid = 'hub-test-1') {
  const kp = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return {
    privateKey: kp.privateKey,
    publicJwk: { ...pubJwk, kid, alg: 'RS256', use: 'sig' },
    kid,
  };
}

async function signRs256(kp, payload, headerExtra = {}) {
  const header = { alg: 'RS256', typ: 'JWT', kid: kp.kid, ...headerExtra };
  const h = b64u(JSON.stringify(header));
  const p = b64u(JSON.stringify(payload));
  const sig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`)),
  );
  return `${h}.${p}.${b64u(sig)}`;
}

function createMemoryKv() {
  const store = new Map();
  return {
    store,
    async get(k) {
      return store.get(k) ?? null;
    },
    async put(k, v) {
      store.set(k, v);
    },
    async delete(k) {
      store.delete(k);
    },
  };
}

function extractCookies(res) {
  const jar = new Map();
  for (const sc of res.headers.getSetCookie()) {
    const pair = sc.split(';')[0];
    const idx = pair.indexOf('=');
    const name = pair.slice(0, idx).trim();
    const val = decodeURIComponent(pair.slice(idx + 1).trim());
    jar.set(name, val);
  }
  return jar;
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
}

function createSessionEnv(kv, authHubOverride) {
  return {
    AUTH_HUB_ISSUER: ISSUER,
    AUTH_HUB_SITE_SLUG: 'd4t4',
    AUTH_HUB_CLIENT_ID: CLIENT_ID,
    AUTH_HUB_CLIENT_SECRET: CLIENT_SECRET,
    SESSION: kv,
    AUTH_HUB: authHubOverride,
  };
}

async function establishSession(kv, kp, nowMs = 1_798_000_000_000) {
  let seenState = '';
  let seenNonce = '';
  const fakeFetch = async (url, init) => {
    const u = String(url);
    if (u === `${ISSUER}/oauth2/par`) {
      const body = new URLSearchParams(String(init.body));
      seenState = body.get('state');
      seenNonce = body.get('nonce');
      return new Response(JSON.stringify({ request_uri: 'urn:ietf:params:oauth:request_uri:ok' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u === `${ISSUER}/oauth2/token`) {
      const idToken = await signRs256(kp, {
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: 'usr_123',
        nonce: seenNonce,
        exp: Math.floor(nowMs / 1000) + 600,
      });
      return new Response(
        JSON.stringify({ access_token: 'at_valid', id_token: idToken, refresh_token: 'rt_1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };
  const authHub = {
    async verifyRequest() {
      return {
        authenticated: true,
        principalType: 'user',
        user: { id: 'usr_123', email: 'user@example.com', emailVerified: true, isAdmin: false },
        profile: { username: 'tester', displayName: 'Test User', avatarUrl: null },
        siteRole: 'member',
        groups: [],
        amr: ['pwd', 'otp'],
      };
    },
  };
  const env = createSessionEnv(kv, authHub);
  const loginRes = await startHubLogin(
    new Request(`${SITE_ORIGIN}/auth/login?next=%2F`),
    env,
    { fetchImpl: fakeFetch, nowMs },
  );
  const flowJar = extractCookies(loginRes);
  const cbRes = await handleHubCallback(
    new Request(`${SITE_ORIGIN}/auth/callback?code=code_1&state=${encodeURIComponent(seenState)}`, {
      headers: { Cookie: cookieHeader(flowJar) },
    }),
    env,
    { fetchImpl: fakeFetch, jwksKeys: [kp.publicJwk], nowMs },
  );
  assert.equal(cbRes.status, 303);
  return { jar: extractCookies(cbRes), env };
}

test('startHubLogin uses PAR + PKCE S256, sets __Host-d4t4-oidc, and enforces 429 rate limit', async () => {
  const kv = createMemoryKv();
  const env = createSessionEnv(kv);
  const fakeFetch = async (url, init) => {
    assert.equal(String(url), `${ISSUER}/oauth2/par`);
    const body = new URLSearchParams(String(init.body));
    assert.equal(body.get('code_challenge_method'), 'S256');
    return new Response(JSON.stringify({ request_uri: 'urn:ietf:params:oauth:request_uri:abc123' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const res = await startHubLogin(
    new Request(`${SITE_ORIGIN}/auth/login`, { headers: { 'CF-Connecting-IP': '203.0.113.10' } }),
    env,
    { fetchImpl: fakeFetch, nowMs: 1_798_000_000_000 },
  );
  assert.equal(res.status, 302);
  assert.ok(extractCookies(res).has('__Host-d4t4-oidc'));
  assert.equal(
    res.headers.get('location'),
    `${ISSUER}/oauth2/authorize?client_id=site_d4t4&request_uri=urn%3Aietf%3Aparams%3Aoauth%3Arequest_uri%3Aabc123`,
  );

  let limited = null;
  for (let i = 0; i < 31; i += 1) {
    limited = await startHubLogin(
      new Request(`${SITE_ORIGIN}/auth/login`, { headers: { 'CF-Connecting-IP': '203.0.113.10' } }),
      env,
      { fetchImpl: fakeFetch, nowMs: 1_798_000_000_000 },
    );
  }
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get('retry-after'));
});

test('callback rejects tampered, wrong-nonce, and site-config+jwt id_tokens', async () => {
  const kv = createMemoryKv();
  const kp = await createRsaKeypair();
  const otherKp = await createRsaKeypair('other');
  const nowMs = 1_798_000_000_000;
  const authHub = {
    async verifyRequest() {
      return {
        authenticated: true,
        principalType: 'user',
        user: { id: 'usr_123', email: 'user@example.com', emailVerified: true, isAdmin: false },
        profile: { username: 'tester', displayName: 'Test User', avatarUrl: null },
        siteRole: 'member',
        groups: [],
        amr: ['pwd'],
      };
    },
  };
  const env = createSessionEnv(kv, authHub);
  const flowCookie = `__Host-d4t4-oidc=${encodeURIComponent(
    JSON.stringify({ state: 'st1', verifier: 'v1', nonce: 'expected-nonce', next: '/' }),
  )}`;

  const cases = [
    await signRs256(otherKp, { iss: ISSUER, aud: CLIENT_ID, sub: 'usr_123', nonce: 'expected-nonce', exp: Math.floor(nowMs / 1000) + 600 }),
    await signRs256(kp, { iss: ISSUER, aud: CLIENT_ID, sub: 'usr_123', nonce: 'wrong-nonce', exp: Math.floor(nowMs / 1000) + 600 }),
    await signRs256(kp, { iss: ISSUER, aud: CLIENT_ID, sub: 'usr_123', nonce: 'expected-nonce', exp: Math.floor(nowMs / 1000) + 600 }, { typ: 'site-config+jwt' }),
    await signRs256(kp, { iss: ISSUER, aud: CLIENT_ID, sub: 'usr_123', nonce: 'expected-nonce', token_use: 'access', exp: Math.floor(nowMs / 1000) + 600 }),
  ];

  for (const badToken of cases) {
    const fakeFetch = async () =>
      new Response(JSON.stringify({ access_token: 'at_ok', id_token: badToken }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const res = await handleHubCallback(
      new Request(`${SITE_ORIGIN}/auth/callback?code=c1&state=st1`, { headers: { Cookie: flowCookie } }),
      env,
      { fetchImpl: fakeFetch, jwksKeys: [kp.publicJwk], nowMs },
    );
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/?auth_error=invalid_id_token');
  }
});

test('Zero Trust RPC header passes through getHubAuth and /api/auth/me sets OWASP headers', async () => {
  const kv = createMemoryKv();
  const env = createSessionEnv(kv, {
    async verifyRequest(input) {
      assert.equal(input.siteSlug, 'd4t4');
      assert.equal(input.cfAccessJwt, 'zt.jwt.token');
      return {
        authenticated: true,
        principalType: 'user',
        user: { id: 'zt_1', email: 'zt@example.com', emailVerified: true, isAdmin: false },
        profile: { username: 'ztuser', displayName: 'ZT User', avatarUrl: null },
        siteRole: 'member',
        groups: ['ops'],
        amr: ['hwk'],
        zeroTrust: { authMethod: 'access_jwt', isWarp: true, isGateway: false, amr: ['hwk'] },
      };
    },
  });
  const req = new Request(`${SITE_ORIGIN}/api/auth/me`, {
    headers: { 'Cf-Access-Jwt-Assertion': 'zt.jwt.token' },
  });
  const auth = await getHubAuth(req, env);
  assert.equal(auth.via, 'zero_trust');
  assert.equal(auth.decision.authenticated, true);

  const meRes = await handleGetAuthMe(req, env);
  assert.equal(meRes.status, 200);
  assert.equal(meRes.headers.get('cache-control'), 'no-store');
  assert.equal(meRes.headers.get('x-robots-tag'), 'noindex, nofollow');
  const me = await meRes.json();
  assert.equal(me.authenticated, true);
  assert.equal(me.via, 'zero_trust');
  assert.equal(me.mfa, true);

  const opt = handleOptionsDisallowed(req, 'GET');
  assert.equal(opt.status, 405);
});

test('CSRF, 415/400 validation, encrypted vault config GET/PUT/restore, and 409 conflict', async () => {
  const kv = createMemoryKv();
  const kp = await createRsaKeypair();
  const { jar } = await establishSession(kv, kp);
  const csrf = jar.get('__Host-d4t4-csrf');

  const store = { version: 0, settings: {}, archives: [] };
  const env = createSessionEnv(kv, {
    async verifyRequest() {
      return {
        authenticated: true,
        principalType: 'user',
        user: { id: 'usr_123', email: 'user@example.com', emailVerified: true, isAdmin: false },
        profile: { username: 'tester', displayName: 'Test User', avatarUrl: null },
        siteRole: 'member',
        groups: [],
        amr: ['otp'],
      };
    },
    async getSiteConfig() {
      return { ok: true, version: store.version, sha256: 'abc123', settings: store.settings, updatedAt: 100 };
    },
    async listSiteConfigArchives() {
      return { ok: true, archives: store.archives };
    },
    async updateSiteConfig(input) {
      if (input.expectedVersion !== undefined && input.expectedVersion !== store.version) {
        return { ok: false, error: 'version_conflict', currentVersion: store.version };
      }
      if (store.version > 0) {
        store.archives.unshift({ version: store.version, changeSummary: 'prev', archivedAt: 100, settings: store.settings });
      }
      store.version += 1;
      store.settings = input.settings;
      return { ok: true, version: store.version, sha256: 'def456', settings: store.settings, updatedAt: 200 };
    },
    async restoreSiteConfigArchive(input) {
      const target = store.archives.find((a) => a.version === input.targetVersion);
      if (!target) return { ok: false, error: 'archive_not_found' };
      store.version += 1;
      store.settings = target.settings;
      return { ok: true, version: store.version, restoredFromVersion: input.targetVersion, sha256: 'ghi789', settings: store.settings, updatedAt: 300 };
    },
  });

  // Logout without CSRF -> 403
  const badLogout = await handleHubLogout(
    new Request(`${SITE_ORIGIN}/auth/logout`, { method: 'POST', headers: { Cookie: cookieHeader(jar) } }),
    env,
  );
  assert.equal(badLogout.status, 403);

  // Wrong Content-Type -> 415
  const badCt = await handlePutUserConfig(
    new Request(`${SITE_ORIGIN}/api/auth/config`, {
      method: 'PUT',
      headers: {
        Origin: SITE_ORIGIN,
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': csrf,
        'Content-Type': 'text/plain',
      },
      body: 'hi',
    }),
    env,
  );
  assert.equal(badCt.status, 415);

  // Forbidden __proto__ key -> 400
  const badProto = await handlePutUserConfig(
    new Request(`${SITE_ORIGIN}/api/auth/config`, {
      method: 'PUT',
      headers: {
        Origin: SITE_ORIGIN,
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: '{"settings":{"__proto__":{"polluted":true}}}',
    }),
    env,
  );
  assert.equal(badProto.status, 400);

  // Unknown top-level field -> 400
  const badField = await handlePutUserConfig(
    new Request(`${SITE_ORIGIN}/api/auth/config`, {
      method: 'PUT',
      headers: {
        Origin: SITE_ORIGIN,
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ settings: {}, extra: true }),
    }),
    env,
  );
  assert.equal(badField.status, 400);

  // PUT v1
  const put1 = await handlePutUserConfig(
    new Request(`${SITE_ORIGIN}/api/auth/config`, {
      method: 'PUT',
      headers: {
        Origin: SITE_ORIGIN,
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        expectedVersion: 0,
        settings: { progress: { b1: 'done' }, userInfo: { fullName: 'Ada', email: 'ada@example.com' } },
      }),
    }),
    env,
  );
  assert.equal(put1.status, 200);
  assert.equal((await put1.json()).version, 1);

  // Conflict -> 409
  const conflict = await handlePutUserConfig(
    new Request(`${SITE_ORIGIN}/api/auth/config`, {
      method: 'PUT',
      headers: {
        Origin: SITE_ORIGIN,
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expectedVersion: 0, settings: { progress: {} } }),
    }),
    env,
  );
  assert.equal(conflict.status, 409);

  // PUT v2 then GET + restore v1
  const put2 = await handlePutUserConfig(
    new Request(`${SITE_ORIGIN}/api/auth/config`, {
      method: 'PUT',
      headers: {
        Origin: SITE_ORIGIN,
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expectedVersion: 1, settings: { progress: { b1: 'pending' } } }),
    }),
    env,
  );
  assert.equal(put2.status, 200);

  const getRes = await handleGetUserConfig(
    new Request(`${SITE_ORIGIN}/api/auth/config`, { headers: { Cookie: cookieHeader(jar) } }),
    env,
  );
  const got = await getRes.json();
  assert.equal(got.version, 2);
  assert.equal(got.archives.length, 1);

  const restoreRes = await handleRestoreUserConfig(
    new Request(`${SITE_ORIGIN}/api/auth/config/restore`, {
      method: 'POST',
      headers: {
        Origin: SITE_ORIGIN,
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ targetVersion: 1, expectedVersion: 2 }),
    }),
    env,
  );
  assert.equal(restoreRes.status, 200);
  const restored = await restoreRes.json();
  assert.equal(restored.version, 3);
  assert.equal(restored.settings.progress.b1, 'done');
});
