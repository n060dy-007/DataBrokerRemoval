import assert from 'node:assert/strict';
import test from 'node:test';
import { auth, normalizeSettings } from '../functions/_lib/site.js';
import * as loginRoute from '../functions/auth/login.js';
import * as callbackRoute from '../functions/auth/callback.js';
import * as logoutRoute from '../functions/auth/logout.js';
import * as meRoute from '../functions/api/auth/me.js';
import * as configRoute from '../functions/api/auth/config.js';
import * as restoreRoute from '../functions/api/auth/config/restore.js';
import * as brokersRoute from '../functions/api/brokers.js';
import * as apiCatchAllRoute from '../functions/api/[[path]].js';
import {
  clearAllStates,
  clearLegacyState,
  clearState,
  loadState,
  saveState,
} from '../src/utils/storage.js';
import { generateEmailTemplate } from '../src/utils/simulator.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key(index) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(String(key), String(value));
    },
    removeItem(key) {
      store.delete(String(key));
    },
    clear() {
      store.clear();
    },
  };
}

test('normalizeSettings accepts valid vault payload and rejects unknown keys/bad types', () => {
  const ok = normalizeSettings({
    progress: { b1: 'done', spokeo: 'pending', whitepages: 'notstarted' },
    notes: { b1: 'submitted', longNote: 'x'.repeat(1200) },
    userInfo: { fullName: 'Ada Lovelace', email: 'ada@example.com' },
    activityLog: [
      { id: 1 },
      {
        id: 'evt_2',
        timestamp: '2026-12-26T20:00:00.000Z',
        broker: 'Spokeo',
        action: 'Email Drafted',
        details: 'Prepared request',
      },
    ],
    preferences: { theme: 'dark', pageSize: 80, compact: true },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.progress.b1, 'done');
  assert.equal(ok.settings.notes.longNote.length, 1000);
  assert.equal(ok.settings.activityLog.length, 2);

  const unknown = normalizeSettings({ extra: true });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error, 'unexpected_settings_fields');
  assert.deepEqual(unknown.fields, ['extra']);

  assert.equal(normalizeSettings({ progress: 'bad' }).ok, false);
  assert.equal(normalizeSettings({ progress: { b1: 'archived' } }).ok, false);
  assert.equal(normalizeSettings({ progress: { 'bad key!': 'done' } }).ok, false);
  const tooManyProgress = {};
  for (let i = 0; i < 751; i += 1) tooManyProgress[`b${i}`] = 'done';
  assert.equal(normalizeSettings({ progress: tooManyProgress }).ok, false);

  assert.equal(normalizeSettings({ notes: { b1: 42 } }).ok, false);
  assert.equal(normalizeSettings({ notes: { 'bad/key': 'hi' } }).ok, false);

  assert.equal(normalizeSettings({ userInfo: { fullName: 123 } }).ok, false);
  assert.equal(normalizeSettings({ userInfo: { ssn: '000-00-0000' } }).ok, false);

  assert.equal(normalizeSettings({ activityLog: {} }).ok, false);
  assert.equal(normalizeSettings({ activityLog: ['not-an-object'] }).ok, false);
  assert.equal(normalizeSettings({ activityLog: [{ id: 1, extra: 'nope' }] }).ok, false);
  assert.equal(normalizeSettings({ activityLog: [{ id: { nested: true } }] }).ok, false);
  assert.equal(normalizeSettings({ activityLog: [{ broker: 123 }] }).ok, false);

  assert.equal(normalizeSettings({ preferences: { nested: { a: 1 } } }).ok, false);
  assert.equal(normalizeSettings({ preferences: { 'bad key': true } }).ok, false);
});

test('all Pages route modules export expected HTTP handlers and reject disallowed methods', () => {
  assert.equal(typeof loginRoute.onRequestGet, 'function');
  assert.equal(typeof loginRoute.onRequestOptions, 'function');
  assert.equal(typeof loginRoute.onRequest, 'function');
  assert.equal(typeof callbackRoute.onRequestGet, 'function');
  assert.equal(typeof callbackRoute.onRequestOptions, 'function');
  assert.equal(typeof callbackRoute.onRequest, 'function');
  assert.equal(typeof logoutRoute.onRequestPost, 'function');
  assert.equal(typeof logoutRoute.onRequestOptions, 'function');
  assert.equal(typeof logoutRoute.onRequest, 'function');
  assert.equal(typeof meRoute.onRequestGet, 'function');
  assert.equal(typeof meRoute.onRequestOptions, 'function');
  assert.equal(typeof meRoute.onRequest, 'function');
  assert.equal(typeof configRoute.onRequestGet, 'function');
  assert.equal(typeof configRoute.onRequestPut, 'function');
  assert.equal(typeof configRoute.onRequestOptions, 'function');
  assert.equal(typeof configRoute.onRequest, 'function');
  assert.equal(typeof restoreRoute.onRequestPost, 'function');
  assert.equal(typeof restoreRoute.onRequestOptions, 'function');
  assert.equal(typeof restoreRoute.onRequest, 'function');
  assert.equal(typeof brokersRoute.onRequestGet, 'function');
  assert.equal(typeof brokersRoute.onRequestOptions, 'function');
  assert.equal(typeof brokersRoute.onRequest, 'function');
  assert.equal(typeof apiCatchAllRoute.onRequest, 'function');

  const cases = [
    [meRoute, 'POST', 'GET'],
    [configRoute, 'DELETE', 'GET, PUT'],
    [restoreRoute, 'GET', 'POST'],
    [loginRoute, 'POST', 'GET'],
    [callbackRoute, 'POST', 'GET'],
    [logoutRoute, 'GET', 'POST'],
    [brokersRoute, 'POST', 'GET'],
  ];
  for (const [mod, method, allow] of cases) {
    const res = mod.onRequest({
      request: new Request('https://d4t4.win/test', { method }),
      env: {},
    });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('Allow'), allow);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  }
});

test('unknown /api/* routes return 404 JSON with security headers', async () => {
  const res = apiCatchAllRoute.onRequest({
    request: new Request('https://d4t4.win/api/nonexistent'),
  });
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.deepEqual(await res.json(), { ok: false, error: 'not_found' });
});

test('login fails closed when SESSION_ENC_KEY is missing', async () => {
  const res = await auth.startHubLogin(new Request('https://d4t4.win/auth/login'), {
    AUTH_HUB_ISSUER: 'https://auth.aisecurity.win',
    AUTH_HUB_CLIENT_ID: 'site_d4t4',
    AUTH_HUB_CLIENT_SECRET: 'secret',
  });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/?auth_error=unconfigured');
});

test('GET /api/brokers fails closed, clears stale cookie, and returns 679 brokers when authenticated', async () => {
  const env = {
    AUTH_HUB_ISSUER: 'https://auth.aisecurity.win',
    AUTH_HUB_SITE_SLUG: 'd4t4',
    AUTH_HUB_CLIENT_ID: 'site_d4t4',
    AUTH_HUB_CLIENT_SECRET: 'secret',
    SESSION: {
      async get() {
        return null;
      },
      async delete() {},
    },
    AUTH_HUB: {
      async verifyRequest({ cfAccessJwt }) {
        if (cfAccessJwt === 'zt_good') {
          return {
            authenticated: true,
            principalType: 'user',
            user: { id: 'usr_123', email: 'user@example.com', emailVerified: true, isAdmin: false },
            groups: [],
            amr: ['pwd', 'otp'],
          };
        }
        return { authenticated: false, principalType: 'anonymous', groups: [] };
      },
    },
  };

  const unauthRes = await brokersRoute.handleGetBrokers(
    new Request('https://d4t4.win/api/brokers'),
    env,
  );
  assert.equal(unauthRes.status, 401);
  assert.equal(unauthRes.headers.get('Cache-Control'), 'no-store');
  assert.equal(unauthRes.headers.get('Set-Cookie'), null);
  assert.deepEqual(await unauthRes.json(), { ok: false, error: 'unauthorized' });

  const staleCookieRes = await brokersRoute.handleGetBrokers(
    new Request('https://d4t4.win/api/brokers', {
      headers: { Cookie: '__Host-d4t4-hub=expiredsessiontoken1234' },
    }),
    env,
  );
  assert.equal(staleCookieRes.status, 401);
  const setCookie = staleCookieRes.headers.get('Set-Cookie') || '';
  assert.match(setCookie, /^__Host-d4t4-hub=;/);
  assert.match(setCookie, /Max-Age=0/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);

  const ztRes = await brokersRoute.handleGetBrokers(
    new Request('https://d4t4.win/api/brokers', {
      headers: { 'Cf-Access-Jwt-Assertion': 'zt_good' },
    }),
    env,
  );
  assert.equal(ztRes.status, 200);
  assert.equal(ztRes.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(ztRes.headers.get('Vary'), 'Cookie');
  const body = await ztRes.json();
  assert.equal(body.ok, true);
  assert.equal(body.brokers.length, 679);
  assert.equal(body.categories.P, 'People Search');

  const optRes = brokersRoute.onRequestOptions({
    request: new Request('https://d4t4.win/api/brokers', { method: 'OPTIONS' }),
  });
  assert.equal(optRes.status, 405);
});

test('localStorage helpers isolate state per user and clear scoped and legacy keys', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const mock = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: mock,
    configurable: true,
    writable: true,
  });
  try {
    mock.setItem('unrelated_key', 'keep-me');
    mock.setItem('antigravity_dbr_state', JSON.stringify({ userInfo: { fullName: 'Legacy User' } }));

    saveState({ progress: { spokeo: 'done' } }, '');
    saveState({ progress: { spokeo: 'pending' } }, null);
    assert.equal(loadState(''), null);
    assert.equal(loadState(null), null);

    saveState({ progress: { spokeo: 'done' }, userInfo: { fullName: 'User A' } }, 'usr_a');
    saveState({ progress: { whitepages: 'pending' }, userInfo: { fullName: 'User B' } }, 'usr_b');

    assert.equal(loadState('usr_a').userInfo.fullName, 'User A');
    assert.equal(loadState('usr_b').userInfo.fullName, 'User B');
    assert.equal(loadState('usr_c'), null);

    clearLegacyState();
    assert.equal(mock.getItem('antigravity_dbr_state'), null);
    assert.equal(loadState('usr_a').userInfo.fullName, 'User A');

    mock.setItem('antigravity_dbr_state', '{}');
    clearState('usr_a');
    assert.equal(loadState('usr_a'), null);
    assert.equal(mock.getItem('antigravity_dbr_state'), null);
    assert.equal(loadState('usr_b').userInfo.fullName, 'User B');

    mock.setItem('antigravity_dbr_state', '{}');
    clearAllStates();
    assert.equal(mock.getItem('antigravity_dbr_state'), null);
    assert.equal(loadState('usr_b'), null);
    assert.equal(mock.getItem('unrelated_key'), 'keep-me');
  } finally {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      delete globalThis.localStorage;
    }
  }
});

test('generateEmailTemplate sanitizes CRLF in subject and unsafe chars in mailto recipient', () => {
  const broker = ['test', 'Test Broker', 'P', 'h', 'https://example.com/optout', 'e', 'e', '1d', 'privacy@example.com?cc=evil@bad.test\r\n&bcc=x"y<z>\' '];
  const tpl = generateEmailTemplate(broker, {
    fullName: 'Ada\r\nBcc: evil@bad.test',
    email: 'ada@example.com',
  });
  assert.equal(/[\r\n]/.test(tpl.subject), false);
  assert.equal(tpl.to, 'privacy@example.comcc=evil@bad.testbcc=xyz');
  assert.equal(tpl.mailto.startsWith('mailto:privacy@example.comcc=evil@bad.testbcc=xyz?subject='), true);
  assert.equal(/[\r\n]/.test(tpl.mailto), false);
  assert.equal(tpl.mailto.includes('?cc='), false);

  const emptyEmailBroker = ['test2', 'Test 2', 'P', 'h', 'https://example.com/optout', 'e', 'e', '1d', ' ?&<>'];
  const tpl2 = generateEmailTemplate(emptyEmailBroker, { fullName: 'Ada', email: 'ada@example.com' });
  assert.equal(tpl2.to, 'privacy@data-broker.com');
  assert.equal(tpl2.mailto.startsWith('mailto:privacy@data-broker.com?subject='), true);
});
