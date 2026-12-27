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

test('normalizeSettings accepts valid vault payload and rejects unknown keys/bad types', () => {
  const ok = normalizeSettings({
    progress: { b1: 'done' },
    notes: { b1: 'submitted' },
    userInfo: { fullName: 'Ada Lovelace', email: 'ada@example.com' },
    activityLog: [{ id: 1 }],
    preferences: { theme: 'dark' },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.progress.b1, 'done');

  const unknown = normalizeSettings({ extra: true });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error, 'unexpected_settings_fields');
  assert.deepEqual(unknown.fields, ['extra']);

  assert.equal(normalizeSettings({ progress: 'bad' }).ok, false);
  assert.equal(normalizeSettings({ userInfo: { fullName: 123 } }).ok, false);
  assert.equal(normalizeSettings({ activityLog: {} }).ok, false);
});

test('all Pages route modules export expected HTTP handlers', () => {
  assert.equal(typeof loginRoute.onRequestGet, 'function');
  assert.equal(typeof loginRoute.onRequestOptions, 'function');
  assert.equal(typeof callbackRoute.onRequestGet, 'function');
  assert.equal(typeof callbackRoute.onRequestOptions, 'function');
  assert.equal(typeof logoutRoute.onRequestPost, 'function');
  assert.equal(typeof logoutRoute.onRequestOptions, 'function');
  assert.equal(typeof meRoute.onRequestGet, 'function');
  assert.equal(typeof meRoute.onRequestOptions, 'function');
  assert.equal(typeof configRoute.onRequestGet, 'function');
  assert.equal(typeof configRoute.onRequestPut, 'function');
  assert.equal(typeof configRoute.onRequestOptions, 'function');
  assert.equal(typeof restoreRoute.onRequestPost, 'function');
  assert.equal(typeof restoreRoute.onRequestOptions, 'function');
  assert.equal(typeof brokersRoute.onRequestGet, 'function');
  assert.equal(typeof brokersRoute.onRequestOptions, 'function');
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

test('GET /api/brokers fails closed when unauthenticated and returns 679 brokers when authenticated', async () => {
  const env = {
    AUTH_HUB_ISSUER: 'https://auth.aisecurity.win',
    AUTH_HUB_SITE_SLUG: 'd4t4',
    AUTH_HUB_CLIENT_ID: 'site_d4t4',
    AUTH_HUB_CLIENT_SECRET: 'secret',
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
  assert.deepEqual(await unauthRes.json(), { ok: false, error: 'unauthorized' });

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
