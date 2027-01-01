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
import * as siteAccessRoute from '../functions/api/sites/access.js';
import * as crmStatusRoute from '../functions/api/crm/status.js';
import * as crmIntakeRoute from '../functions/api/crm/intake.js';
import * as crmSyncRoute from '../functions/api/crm/sync.js';
import * as cleansingRunsRoute from '../functions/api/cleansing/runs.js';
import * as cleansingReceiptsRoute from '../functions/api/cleansing/receipts.js';
import * as cleansingHealthRoute from '../functions/api/cleansing/health.js';
import * as profileMeRoute from '../functions/api/profile/me.js';
import * as profileSiteRoute from '../functions/api/profile/site.js';
import * as apiCatchAllRoute from '../functions/api/[[path]].js';
import { callCleanser, signInternalCleanserPayload } from '../functions/_lib/cleanserClient.js';
import {
  buildCanonicalD4t4SiteProfile,
  buildProfileHubLinks,
  resolveProfileHubUrl,
  validateD4t4ProfilePatch,
} from '../functions/_lib/profileHubClient.js';
import { sendCrmEvent, signD4t4CrmPayload } from '../functions/_lib/crmClient.js';
import {
  dispatchHubSiteEmail,
  evaluateHubEmailDecision,
  getUserSiteMemberships,
  listHubEmailDecisions,
} from '../functions/_lib/hubServices.js';
import {
  clearAllStates,
  clearLegacyState,
  clearState,
  loadState,
  saveState,
} from '../src/utils/storage.js';
import {
  LEGAL_TEMPLATES,
  buildEmlContent,
  generateEmailTemplate,
  sanitizeFilename,
} from '../src/utils/simulator.js';
import { extractHostname, filterAndSortBrokers, parseTurnaroundHours } from '../src/utils/brokerFilters.js';
import { computeComplianceBuckets, updateTimestampsForStatus } from '../src/utils/deadlines.js';
import {
  buildBackupJson,
  buildTrackerCsv,
  parseAndValidateBackupJson,
  sanitizeCsvCell,
} from '../src/utils/exportUtils.js';
import { computeCategoryBreakdown, computeExposureMetrics } from '../src/utils/riskScore.js';
import {
  canonicalizeOptOutUrl,
  classifyHttpProbe,
  detectCatalogDuplicates,
  isPrivateIp,
  normalizePrivacyEmail,
  scoreOptOutRelevance,
} from '../src/utils/brokerCleanser.js';
import { CM, R } from '../src/data/brokers.js';
import { CATALOG_HEALTH } from '../src/data/catalogHealth.js';
import { buildParentNetworks } from '../src/data/networks.js';
import { UNIVERSAL_OPT_OUTS, UNIVERSAL_OPT_OUT_CATEGORIES } from '../src/data/universalOptOuts.js';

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
  for (let i = 0; i < 1501; i += 1) tooManyProgress[`b${i}`] = 'done';
  assert.equal(normalizeSettings({ progress: tooManyProgress }).ok, false);

  assert.equal(normalizeSettings({ notes: { b1: 42 } }).ok, false);
  assert.equal(normalizeSettings({ notes: { 'bad/key': 'hi' } }).ok, false);

  assert.equal(normalizeSettings({ userInfo: { fullName: 123 } }).ok, false);
  assert.equal(normalizeSettings({ userInfo: { ssn: '000-00-0000' } }).ok, false);
  assert.equal(normalizeSettings({ userInfo: { aliases: 99 } }).ok, false);
  const extInfo = normalizeSettings({
    userInfo: { aliases: 'A'.repeat(250), previousAddresses: 'B'.repeat(450) },
  });
  assert.equal(extInfo.ok, true);
  assert.equal(extInfo.settings.userInfo.aliases.length, 200);
  assert.equal(extInfo.settings.userInfo.previousAddresses.length, 400);

  assert.equal(normalizeSettings({ activityLog: {} }).ok, false);
  assert.equal(normalizeSettings({ activityLog: ['not-an-object'] }).ok, false);
  assert.equal(normalizeSettings({ activityLog: [{ id: 1, extra: 'nope' }] }).ok, false);
  assert.equal(normalizeSettings({ activityLog: [{ id: { nested: true } }] }).ok, false);
  assert.equal(normalizeSettings({ activityLog: [{ broker: 123 }] }).ok, false);

  assert.equal(normalizeSettings({ preferences: { nested: { a: 1 } } }).ok, false);
  assert.equal(normalizeSettings({ preferences: { 'bad key': true } }).ok, false);

  assert.equal(normalizeSettings({ universalOptOuts: { calif_drop: 'done', equifax: 'pending' } }).ok, true);
  assert.equal(normalizeSettings({ universalOptOuts: { calif_drop: 'invalid' } }).ok, false);
  assert.equal(normalizeSettings({ universalOptOuts: { 'bad key': 'done' } }).ok, false);
  const tooManyUniversal = {};
  for (let i = 0; i < 51; i += 1) tooManyUniversal[`u${i}`] = 'done';
  assert.equal(normalizeSettings({ universalOptOuts: tooManyUniversal }).ok, false);

  assert.equal(
    normalizeSettings({
      timestamps: { spokeo: { requestedAt: '2026-10-01T00:00:00.000Z', completedAt: '2026-11-01T00:00:00Z' } },
    }).ok,
    true,
  );
  assert.equal(normalizeSettings({ timestamps: { spokeo: { requestedAt: 'not-a-date' } } }).ok, false);
  assert.equal(normalizeSettings({ timestamps: { spokeo: { extra: '2026-10-01T00:00:00Z' } } }).ok, false);

  assert.equal(
    normalizeSettings({
      customBrokers: [{ id: 'custom_abc1', name: 'My Broker', url: 'https://example.com/opt', email: 'p@example.com', category: 'P', note: 'hi' }],
    }).ok,
    true,
  );
  assert.equal(normalizeSettings({ customBrokers: [{ id: 'bad_id', name: 'X', url: 'https://example.com' }] }).ok, false);
  assert.equal(
    normalizeSettings({
      customBrokers: [
        { id: 'custom_dup', name: 'A', url: 'https://example.com' },
        { id: 'custom_dup', name: 'B', url: 'https://example.org' },
      ],
    }).ok,
    false,
  );
  assert.equal(normalizeSettings({ customBrokers: [{ id: 'custom_http', name: 'X', url: 'http://example.com' }] }).ok, false);
  assert.equal(normalizeSettings({ customBrokers: [{ id: 'custom_x', name: 'X', url: 'https://example.com', extra: 1 }] }).ok, false);
  const tooManyCustom = Array.from({ length: 51 }, (_, i) => ({
    id: `custom_${i}`,
    name: `Broker ${i}`,
    url: 'https://example.com',
  }));
  assert.equal(normalizeSettings({ customBrokers: tooManyCustom }).ok, false);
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

test('GET /api/brokers fails closed, clears stale cookie, and returns full broker catalog when authenticated', async () => {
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
  assert.equal(body.brokers.length, R.length);
  assert.equal(body.categories.P, 'People Search');
  assert.equal(body.networks['suppression.peopleconnect.us'].count, 13);
  assert.equal(body.networks['suppression.peopleconnect.us'].name, 'PeopleConnect');
  assert.equal(Array.isArray(body.universalOptOuts), true);
  assert.equal(body.universalOptOuts.length, UNIVERSAL_OPT_OUTS.length);
  assert.equal(body.catalogHealth.summary.total, R.length);
  assert.equal(body.catalogHealth.summary.mxInvalid, 0);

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

test('broker dataset satisfies schema and uniqueness invariants', () => {
  const idRe = /^[A-Za-z0-9_-]{1,64}$/;
  const emailRe = /^[^\s@?&<>'"]+@[^\s@?&<>'"]+\.[^\s@?&<>'"]+$/;
  const validRisk = new Set(['h', 'm', 'l']);
  const validMethod = new Set(['w', 'e']);
  const validDiff = new Set(['e', 'm', 'h']);
  const validPrio = new Set(['c', 'h', 'n']);
  const ids = new Set();
  const names = new Set();

  assert.ok(Array.isArray(R) && R.length >= 725);
  for (const row of R) {
    assert.equal(Array.isArray(row) && row.length === 11, true);
    const [id, name, cat, risk, url, method, diff, time, email, types, prio] = row;
    assert.match(id, idRe);
    assert.equal(ids.has(id), false, `duplicate id: ${id}`);
    ids.add(id);

    assert.ok(typeof name === 'string' && name.trim().length > 0);
    const lowerName = name.trim().toLowerCase();
    assert.equal(names.has(lowerName), false, `duplicate name: ${name}`);
    names.add(lowerName);

    assert.equal(Object.prototype.hasOwnProperty.call(CM, cat), true, `invalid category: ${cat}`);
    assert.equal(validRisk.has(risk), true, `invalid risk: ${risk}`);
    const parsedUrl = new URL(url);
    assert.equal(parsedUrl.protocol, 'https:', `non-HTTPS URL for ${id}: ${url}`);
    assert.equal(validMethod.has(method), true, `invalid method: ${method}`);
    assert.equal(validDiff.has(diff), true, `invalid difficulty: ${diff}`);
    assert.ok(typeof time === 'string' && time.trim().length > 0, `empty time for ${id}`);
    assert.equal(email === '' || emailRe.test(email), true, `invalid email for ${id}: ${email}`);
    assert.ok(typeof types === 'string' && types.trim().length > 0, `empty types for ${id}`);
    assert.equal(validPrio.has(prio), true, `invalid priority for ${id}: ${prio}`);
  }
});

test('brokerFilters supports deep search, status/risk/method filters, and sorting', () => {
  assert.equal(extractHostname('https://www.Example.COM/optout'), 'example.com');
  assert.equal(parseTurnaroundHours('24–48h'), 24);
  assert.equal(parseTurnaroundHours('3–7d'), 72);
  assert.equal(parseTurnaroundHours('1–2w'), 168);
  assert.equal(parseTurnaroundHours('Instant'), 0);

  const sample = [
    ['a', 'Alpha Data', 'M', 'l', 'https://www.alpha-example.com/opt', 'w', 'h', '30–45d', '', 'Purchase History', 'n'],
    ['b', 'Beta Check', 'K', 'h', 'https://beta-privacy.example.org/del', 'e', 'e', '24–48h', 'privacy@beta.example.org', 'Criminal Records,Photos', 'c'],
    ['c', 'Gamma Ads', 'A', 'm', 'https://gamma.example.net/out', 'w', 'm', '7–14d', '', 'GPS Location,Ad ID', 'h'],
  ];
  const progress = { a: 'done', c: 'pending' };

  assert.deepEqual(
    filterAndSortBrokers(sample, progress, { searchTerm: 'photos' }).map((x) => x[0]),
    ['b'],
  );
  assert.deepEqual(
    filterAndSortBrokers(sample, progress, { searchTerm: 'alpha-example.com' }).map((x) => x[0]),
    ['a'],
  );
  assert.deepEqual(
    filterAndSortBrokers(sample, progress, { statusFilter: 'notstarted' }).map((x) => x[0]),
    ['b'],
  );
  assert.deepEqual(
    filterAndSortBrokers(sample, progress, { riskFilter: 'h' }).map((x) => x[0]),
    ['b'],
  );
  assert.deepEqual(
    filterAndSortBrokers(sample, progress, { methodFilter: 'e' }).map((x) => x[0]),
    ['b'],
  );
  assert.deepEqual(
    filterAndSortBrokers(sample, progress, { methodFilter: 'w', sortBy: 'turnaround' }).map((x) => x[0]),
    ['c', 'a'],
  );
  assert.deepEqual(
    filterAndSortBrokers(sample, progress, { sortBy: 'name' }).map((x) => x[0]),
    ['a', 'b', 'c'],
  );
  assert.deepEqual(
    filterAndSortBrokers(sample, progress, { sortBy: 'difficulty' }).map((x) => x[0]),
    ['b', 'c', 'a'],
  );
});

test('buildParentNetworks groups shared suppression portals accurately', () => {
  const nets = buildParentNetworks(R);
  const values = Object.values(nets);
  assert.ok(values.length >= 20);
  for (const net of values) {
    assert.ok(net.count >= 2);
    assert.equal(net.count, net.brokerIds.length);
    assert.equal(new URL(net.portalUrl).protocol, 'https:');
    assert.ok(typeof net.name === 'string' && net.name.length > 0);
  }
  assert.equal(nets['suppression.peopleconnect.us'].count, 13);
  assert.equal(nets['beenverified.com'].count, 5);
  assert.equal(nets['spokeo.com'].count, 4);
});

test('buildEmlContent and sanitizeFilename produce RFC-safe draft files', () => {
  assert.equal(sanitizeFilename('../../Evil Broker "Inc."!'), 'evil-broker-inc');
  assert.equal(sanitizeFilename('   '), 'data-broker');
  assert.equal(sanitizeFilename('a'.repeat(80)).length, 48);

  const eml = buildEmlContent(
    {
      to: 'privacy@example.com\r\nBcc: attacker@evil.test',
      subject: 'Deletion Request\r\nInjected: yes',
      body: 'Line 1\nLine 2',
    },
    'ada@example.com\r\nCc: bad@evil.test',
  );
  assert.match(eml, /^From: ada@example\.comCc:bad@evil\.test\r\n/m);
  assert.match(eml, /^To: privacy@example\.comBcc:attacker@evil\.test\r\n/m);
  assert.match(eml, /^Subject: Deletion Request Injected: yes\r\n/m);
  assert.match(eml, /^MIME-Version: 1\.0\r\n/m);
  assert.match(eml, /^X-Unsent: 1\r\n/m);
  assert.ok(eml.endsWith('\r\n\r\nLine 1\r\nLine 2\r\n'));
  assert.equal(eml.includes('\nBcc:'), false);
  assert.equal(eml.includes('\nInjected:'), false);
});

test('generateEmailTemplate supports legal frameworks and extended profile fields', () => {
  const broker = ['test', 'Example Broker', 'P', 'h', 'https://example.com/optout', 'e', 'e', '24h', 'privacy@example.com'];
  const user = {
    fullName: 'Ada Lovelace',
    email: 'ada@example.com',
    aliases: 'Ada Byron',
    previousAddresses: '10 Old St, London',
  };
  assert.equal(LEGAL_TEMPLATES.length, 4);

  const ccpa = generateEmailTemplate(broker, user, 'ccpa');
  assert.match(ccpa.subject, /CCPA\/CPRA/);
  assert.match(ccpa.body, /45 calendar days/);
  assert.match(ccpa.body, /Ada Byron/);
  assert.match(ccpa.body, /10 Old St, London/);

  const gdpr = generateEmailTemplate(broker, user, 'gdpr');
  assert.match(gdpr.subject, /GDPR Article 17/);
  assert.match(gdpr.body, /30 calendar days/);

  const ms = generateEmailTemplate(broker, user, 'us_multistate');
  assert.match(ms.subject, /State Privacy Deletion/);
  assert.match(ms.body, /TX TDPSA/);

  const esc = generateEmailTemplate(broker, user, 'escalation');
  assert.match(esc.subject, /OVERDUE FOLLOW-UP/);
  assert.match(esc.body, /10 business days/);

  const fallback = generateEmailTemplate(broker, user, 'unknown_framework');
  assert.match(fallback.subject, /CCPA\/CPRA/);
});

test('universalOptOuts catalog has unique IDs, valid categories, and HTTPS URLs', () => {
  const validCats = new Set(UNIVERSAL_OPT_OUT_CATEGORIES);
  const ids = new Set();
  assert.ok(UNIVERSAL_OPT_OUTS.length >= 15);
  for (const item of UNIVERSAL_OPT_OUTS) {
    assert.match(item.id, /^[A-Za-z0-9_-]{1,64}$/);
    assert.equal(ids.has(item.id), false, `duplicate universal id: ${item.id}`);
    ids.add(item.id);
    assert.equal(validCats.has(item.category), true, `invalid category: ${item.category}`);
    assert.equal(new URL(item.url).protocol, 'https:');
    assert.ok(item.name && item.summary && item.duration && item.impact);
  }
});

test('deadlines helpers update timestamps and bucket overdue/recheck brokers', () => {
  const nowIso = '2026-12-27T12:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  let ts = updateTimestampsForStatus({}, 'b1', 'pending', '2026-11-01T12:00:00.000Z');
  assert.equal(ts.b1.requestedAt, '2026-11-01T12:00:00.000Z');
  // Re-marking pending preserves original requestedAt
  ts = updateTimestampsForStatus(ts, 'b1', 'pending', nowIso);
  assert.equal(ts.b1.requestedAt, '2026-11-01T12:00:00.000Z');
  ts = updateTimestampsForStatus(ts, 'b1', 'done', nowIso);
  assert.equal(ts.b1.completedAt, nowIso);
  ts = updateTimestampsForStatus(ts, 'b1', 'notstarted', nowIso);
  assert.equal(ts.b1, undefined);

  const brokers = [
    ['ccpa_late', 'Late CCPA'],
    ['gdpr_late', 'Late GDPR'],
    ['rc90', 'Recheck 90'],
    ['rc180', 'Recheck 180'],
  ];
  const progress = { ccpa_late: 'pending', gdpr_late: 'pending', rc90: 'done', rc180: 'done' };
  const dates = {
    ccpa_late: { requestedAt: new Date(nowMs - 50 * 86400000).toISOString() },
    gdpr_late: { requestedAt: new Date(nowMs - 35 * 86400000).toISOString() },
    rc90: { completedAt: new Date(nowMs - 95 * 86400000).toISOString() },
    rc180: { completedAt: new Date(nowMs - 190 * 86400000).toISOString() },
  };
  const buckets = computeComplianceBuckets(brokers, progress, dates, nowMs);
  assert.deepEqual(buckets.overdueCcpa.map((x) => x.broker[0]), ['ccpa_late']);
  assert.deepEqual(buckets.overdueGdpr.map((x) => x.broker[0]), ['gdpr_late']);
  assert.deepEqual(buckets.recheck90.map((x) => x.broker[0]), ['rc90']);
  assert.deepEqual(buckets.recheck180.map((x) => x.broker[0]), ['rc180']);
});

test('exportUtils neutralizes CSV formulas and validates JSON backup imports', () => {
  assert.equal(sanitizeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
  assert.equal(sanitizeCsvCell('+1-800'), `"'+1-800"`);
  assert.equal(sanitizeCsvCell('@SUM(A1)'), `"'@SUM(A1)"`);
  assert.equal(sanitizeCsvCell('\t=1'), `"'\t=1"`);
  assert.equal(sanitizeCsvCell('Normal "Name"'), '"Normal ""Name"""');

  const csv = buildTrackerCsv(
    [['b1', '=Evil', 'P', 'h', 'https://example.com/opt', 'e', 'e', '24h', 'p@example.com', '+note', 'c']],
    { b1: 'pending' },
    { b1: '+note' },
    { b1: { requestedAt: '2026-12-01T00:00:00.000Z' } },
    { P: 'People Search' },
  );
  assert.ok(csv.startsWith('"ID","Name","Category"'));
  assert.ok(csv.includes(`"'=Evil"`));
  assert.ok(csv.includes(`"'+note"`));

  const validJson = buildBackupJson({
    progress: { b1: 'done' },
    notes: { b1: 'confirmed' },
    userInfo: { fullName: 'Ada Lovelace', aliases: 'Ada Byron' },
    customBrokers: [{ id: 'custom_1', name: 'Local Dir', url: 'https://example.com/out', email: '', category: 'P', note: '' }],
  });
  const ok = parseAndValidateBackupJson(validJson);
  assert.equal(ok.ok, true);
  assert.equal(ok.data.progress.b1, 'done');
  assert.equal(ok.data.customBrokers.length, 1);

  assert.equal(parseAndValidateBackupJson('{bad').ok, false);
  assert.equal(parseAndValidateBackupJson('{"__proto__":{"polluted":true}}').ok, false);
  assert.equal(
    parseAndValidateBackupJson(JSON.stringify({ customBrokers: [{ id: 'custom_1', name: 'Bad', url: 'javascript:alert(1)' }] })).ok,
    false,
  );
});

test('riskScore computes weighted exposure metrics and category breakdowns', () => {
  const sample = [
    ['a', 'A', 'P', 'h', 'https://a.example', 'w', 'e', '24h', '', 'Name', 'c'], // weight 5
    ['b', 'B', 'P', 'm', 'https://b.example', 'w', 'e', '24h', '', 'Name', 'n'], // weight 2
    ['c', 'C', 'M', 'l', 'https://c.example', 'w', 'e', '24h', '', 'Name', 'n'], // weight 1
  ];
  const progress = { a: 'done', b: 'pending' };
  const metrics = computeExposureMetrics(sample, progress);
  assert.equal(metrics.totalWeight, 8);
  assert.equal(metrics.removedWeight, 5);
  assert.equal(metrics.pendingWeight, 2);
  assert.equal(metrics.exposureReductionPct, 63);
  assert.equal(metrics.remainingRiskScore, 37);
  assert.equal(metrics.riskLabel, 'Moderate');
  assert.equal(metrics.highRiskRemaining, 0);

  const breakdown = computeCategoryBreakdown(sample, progress, { P: 'People Search', M: 'Marketing Data' });
  assert.equal(breakdown[0].code, 'P');
  assert.equal(breakdown[0].removed, 1);
  assert.equal(breakdown[0].pending, 1);
  assert.equal(breakdown[0].total, 2);
  assert.equal(breakdown[0].pct, 50);
  assert.equal(breakdown[1].code, 'M');
  assert.equal(breakdown[1].total, 1);
});

test('hubServices wraps AUTH_HUB RPCs and /api/sites/access fails closed', async () => {
  let lastEmailPayload = null;
  const env = {
    AUTH_HUB_ISSUER: 'https://auth.aisecurity.win',
    AUTH_HUB_SITE_SLUG: 'd4t4',
    AUTH_HUB_CLIENT_ID: 'site_d4t4',
    AUTH_HUB_CLIENT_SECRET: 'test_secret_value_not_real',
    SESSION: { async get() { return null; }, async delete() {} },
    AUTH_HUB: {
      async verifyRequest({ cfAccessJwt }) {
        if (cfAccessJwt === 'zt_staff') {
          return {
            authenticated: true,
            principalType: 'user',
            user: { id: 'usr_staff', email: 'staff@example.com', emailVerified: true, isAdmin: false },
            groups: [],
            amr: ['pwd', 'otp'],
          };
        }
        return { authenticated: false, principalType: 'anonymous', groups: [] };
      },
      async getUserSites(userId) {
        if (userId === 'usr_staff') {
          return [{ siteId: 'site-d4t4', slug: 'd4t4', name: 'd4t4.win', role: 'editor', domains: ['d4t4.win'] }];
        }
        return [];
      },
      async sendSiteEmail(payload) {
        lastEmailPayload = payload;
        return { ok: true, siteSlug: payload.siteSlug, from: payload.fromAddress, provider: 'profile_hub_jev_email' };
      },
      async evaluateEmailDecision(payload) {
        return { ok: true, decision: 'allow', siteSlug: payload.siteSlug };
      },
      async listEmailDecisions(payload) {
        return { ok: true, decisions: [], siteSlug: payload.siteSlug };
      },
    },
  };

  assert.equal(typeof siteAccessRoute.onRequestGet, 'function');
  assert.equal(typeof siteAccessRoute.onRequestOptions, 'function');
  assert.equal(typeof siteAccessRoute.onRequest, 'function');

  const disallowed = siteAccessRoute.onRequest({
    request: new Request('https://d4t4.win/api/sites/access', { method: 'POST' }),
    env,
  });
  assert.equal(disallowed.status, 405);
  assert.equal(disallowed.headers.get('Allow'), 'GET');

  const unauth = await siteAccessRoute.handleGetSiteAccess(
    new Request('https://d4t4.win/api/sites/access'),
    env,
  );
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers.get('Cache-Control'), 'no-store');

  const authed = await siteAccessRoute.handleGetSiteAccess(
    new Request('https://d4t4.win/api/sites/access', {
      headers: { 'Cf-Access-Jwt-Assertion': 'zt_staff' },
    }),
    env,
  );
  assert.equal(authed.status, 200);
  assert.equal(authed.headers.get('Cache-Control'), 'private, no-store');
  const body = await authed.json();
  assert.equal(body.ok, true);
  assert.equal(body.canOpenCrmWorkspace, true);
  assert.equal(body.crmWorkspaceUrl, 'https://aicrm.win/sites/d4t4');
  assert.equal(body.sites[0].slug, 'd4t4');

  const viewerAccess = await getUserSiteMemberships(
    { AUTH_HUB: { async getUserSites() { return [{ slug: 'd4t4', role: 'viewer' }]; } } },
    { user: { id: 'u2', isAdmin: false } },
  );
  assert.equal(viewerAccess.canOpenCrmWorkspace, false);

  const emailRes = await dispatchHubSiteEmail(env, {
    to: 'privacy@example.com',
    subject: 'Deletion Request',
    text: 'Please delete my record.',
    replyTo: 'removals@d4t4.win',
  });
  assert.equal(emailRes.ok, true);
  assert.equal(lastEmailPayload.siteSlug, 'd4t4');
  assert.equal(lastEmailPayload.fromAddress, 'privacy@aisecurity.win');
  assert.equal(lastEmailPayload.category, 'transactional');

  const unconfigured = await dispatchHubSiteEmail({}, { to: 'a@example.com', subject: 'x', text: 'y' });
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.error, 'hub_email_unconfigured');

  assert.equal((await evaluateHubEmailDecision(env, { subject: 'Test' })).ok, true);
  assert.equal((await listHubEmailDecisions(env, { limit: 10 })).ok, true);
});

test('crmClient signs HMAC payloads and /api/crm/* routes enforce auth, CSRF, and HTTP methods', async () => {
  const secret = 'test_d4t4_crm_shared_secret_32_bytes_min';
  const sig = await signD4t4CrmPayload(secret, 1798730000, '{"a":1}');
  assert.match(sig, /^t=1798730000,v1=[0-9a-f]{64}$/);

  let captured = null;
  const env = {
    D4T4_CRM_SHARED_SECRET: secret,
    AUTH_HUB_ISSUER: 'https://auth.aisecurity.win',
    AUTH_HUB_SITE_SLUG: 'd4t4',
    AUTH_HUB_CLIENT_ID: 'site_d4t4',
    AUTH_HUB_CLIENT_SECRET: 'secret',
    SESSION: {
      async get() { return null; },
      async put() {},
      async delete() {},
    },
    AICRM: {
      async fetch(url, init) {
        captured = { url, init };
        return new Response(JSON.stringify({ ok: true, duplicated: false, eventId: 'evt_1', status: 'processed' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
    AUTH_HUB: {
      async verifyRequest({ cfAccessJwt }) {
        if (cfAccessJwt === 'zt_ok') {
          return {
            authenticated: true,
            principalType: 'user',
            user: { id: 'usr_1', email: 'u@example.com', emailVerified: true, isAdmin: false },
            profile: { displayName: 'Ada' },
            groups: [],
            amr: ['pwd', 'otp'],
          };
        }
        return { authenticated: false, principalType: 'anonymous', groups: [] };
      },
    },
  };

  assert.equal((await sendCrmEvent({}, { eventType: 'd4t4.cleansing.synced', idempotencyKey: 'k1', payload: {} })).error, 'crm_unconfigured');
  const sent = await sendCrmEvent(env, {
    eventType: 'd4t4.cleansing.synced',
    idempotencyKey: 'k1',
    payload: { removed: 3 },
  });
  assert.equal(sent.ok, true);
  assert.equal(captured.url, 'https://aicrm.win/api/integrations/d4t4/events');
  assert.match(captured.init.headers['X-D4T4-Signature'], /^t=\d+,v1=[0-9a-f]{64}$/);

  assert.equal(crmStatusRoute.onRequest({ request: new Request('https://d4t4.win/api/crm/status', { method: 'POST' }), env }).status, 405);
  assert.equal(crmIntakeRoute.onRequest({ request: new Request('https://d4t4.win/api/crm/intake', { method: 'GET' }), env }).status, 405);
  assert.equal(crmSyncRoute.onRequest({ request: new Request('https://d4t4.win/api/crm/sync', { method: 'GET' }), env }).status, 405);

  assert.equal((await crmStatusRoute.handleGetCrmStatus(new Request('https://d4t4.win/api/crm/status'), env)).status, 401);
  assert.equal((await crmIntakeRoute.handlePostCrmIntake(new Request('https://d4t4.win/api/crm/intake', { method: 'POST' }), env)).status, 401);
  assert.equal((await crmSyncRoute.handlePostCrmSync(new Request('https://d4t4.win/api/crm/sync', { method: 'POST' }), env)).status, 401);

  // Authenticated POST without CSRF token fails closed with 403
  const csrfFail = await crmSyncRoute.handlePostCrmSync(
    new Request('https://d4t4.win/api/crm/sync', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_ok',
        Origin: 'https://d4t4.win',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ totalBrokers: 739, removed: 10 }),
    }),
    env,
  );
  assert.equal(csrfFail.status, 403);

  // Authenticated POST with matching Origin + CSRF succeeds
  const csrfToken = 'a'.repeat(40);
  const syncOk = await crmSyncRoute.handlePostCrmSync(
    new Request('https://d4t4.win/api/crm/sync', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_ok',
        Origin: 'https://d4t4.win',
        Cookie: `__Host-d4t4-csrf=${csrfToken}`,
        'X-CSRF-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ totalBrokers: 739, removed: 10, pending: 2, overdueCount: 1, exposureScore: 80 }),
    }),
    env,
  );
  assert.equal(syncOk.status, 201);
  const syncBody = await syncOk.json();
  assert.equal(syncBody.ok, true);
  assert.match(syncBody.snapshotSha256, /^[0-9a-f]{64}$/);
});

test('brokerCleanser enforces SSRF private-IP checks, URL/email canonicalization, fuzzy dedup, and soft-404 scoring', () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('172.16.0.1'), true);
  assert.equal(isPrivateIp('192.168.1.10'), true);
  assert.equal(isPrivateIp('100.64.0.1'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('fe80::1'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('93.184.216.34'), false);
  assert.equal(isPrivateIp('2606:2800:220:1:248:1893:25c8:1946'), false);

  const canon = canonicalizeOptOutUrl('https://WWW.Example.COM/opt-out/?utm_source=x&fbclid=y&tab=1#top');
  assert.equal(canon.ok, true);
  assert.equal(canon.url, 'https://www.example.com/opt-out?tab=1');
  assert.equal(canonicalizeOptOutUrl('http://example.com').ok, false);
  assert.equal(canonicalizeOptOutUrl('https://user:pass@example.com').ok, false);

  assert.equal(normalizePrivacyEmail('  Privacy@Example.COM ').email, 'privacy@example.com');
  assert.equal(normalizePrivacyEmail('x@mailinator.com').ok, false);
  assert.equal(normalizePrivacyEmail('bad\r\n@example.com').ok, false);

  const dupes = detectCatalogDuplicates([
    ['b1', 'Spokeo Inc', 'P', 'h', 'https://www.spokeo.com/optout'],
    ['b2', 'Spokeo LLC', 'P', 'h', 'https://spokeo.com/optout/'],
  ]);
  assert.equal(dupes.exactUrls.length, 1);
  assert.equal(dupes.fuzzyNames.length, 1);

  const relOk = scoreOptOutRelevance('<h1>Opt-Out &amp; CCPA Privacy Choices</h1><p>Do Not Sell or delete my personal data.</p>');
  assert.equal(relOk.parkedOrSoft404, false);
  assert.ok(relOk.score >= 60);

  const relParked = scoreOptOutRelevance('<html><body><h1>Domain is for sale — Buy this domain</h1></body></html>');
  assert.equal(relParked.parkedOrSoft404, true);
  assert.equal(relParked.score, 0);

  assert.equal(classifyHttpProbe({ status: 200, redirected: false, relevance: relOk }), 'verified_live');
  assert.equal(classifyHttpProbe({ status: 200, redirected: true, relevance: relOk }), 'redirected_canonical');
  assert.equal(classifyHttpProbe({ status: 200, redirected: false, relevance: relParked }), 'soft_404_or_parked');
  assert.equal(classifyHttpProbe({ status: 403 }), 'bot_protected_live');
  assert.equal(classifyHttpProbe({ status: 404 }), 'dead_http');
  assert.equal(classifyHttpProbe({ status: 0, error: 'TimeoutError: timed out' }), 'timeout');
  assert.equal(classifyHttpProbe({ status: 0, ssrfBlocked: true }), 'ssrf_blocked');
});

test('catalogHealth covers every broker row with zero invalid MX domains', () => {
  assert.equal(CATALOG_HEALTH.summary.total, R.length);
  assert.equal(CATALOG_HEALTH.summary.mxInvalid, 0);
  assert.equal(Object.keys(CATALOG_HEALTH.byBrokerId).length, R.length);
  const validStatuses = new Set([
    'verified_live',
    'bot_protected_live',
    'redirected_canonical',
    'soft_404_or_parked',
    'dead_http',
    'dns_or_tls_dead',
    'timeout',
    'ssrf_blocked',
  ]);
  for (const row of R) {
    const entry = CATALOG_HEALTH.byBrokerId[row[0]];
    assert.ok(entry, `missing catalogHealth for ${row[0]}`);
    assert.equal(validStatuses.has(entry.s), true, `invalid status ${entry.s} for ${row[0]}`);
    assert.equal(entry.mx === null || typeof entry.mx === 'boolean', true);
    if (entry.mx === false) {
      assert.fail(`unexpected invalid MX for ${row[0]}`);
    }
  }
});

test('cleanserClient signs internal HMAC payloads and /api/cleansing/* routes enforce auth, CSRF, methods, and 2-step dispatch', async () => {
  const secret = 'test_cleanser_internal_secret_32_bytes_min';
  const sig = await signInternalCleanserPayload(secret, 1798730000, 'GET:/internal/health');
  assert.match(sig, /^t=1798730000,v1=[0-9a-f]{64}$/);

  const unconfigured = await callCleanser({}, { method: 'GET', path: '/internal/health' });
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfigured.error, 'cleanser_unconfigured');

  const cleanserCalls = [];
  const hubEmails = [];
  const env = {
    CLEANSER_INTERNAL_SECRET: secret,
    AUTH_HUB_ISSUER: 'https://auth.aisecurity.win',
    AUTH_HUB_SITE_SLUG: 'd4t4',
    AUTH_HUB_CLIENT_ID: 'site_d4t4',
    AUTH_HUB_CLIENT_SECRET: 'secret',
    SESSION: {
      async get() { return null; },
      async put() {},
      async delete() {},
    },
    CLEANSER: {
      async fetch(url, init) {
        const parsedUrl = new URL(url);
        const body = init.body ? JSON.parse(init.body) : null;
        cleanserCalls.push({
          method: init.method,
          path: parsedUrl.pathname + parsedUrl.search,
          authHeader: init.headers['X-D4T4-Internal-Auth'],
          body,
        });
        if (parsedUrl.pathname === '/internal/dispatch/prepare') {
          return new Response(JSON.stringify({
            ok: true,
            runId: 'run_1',
            templateFramework: body.templateFramework,
            items: [{
              requestId: 'req_1',
              brokerId: body.items[0].brokerId,
              brokerName: body.items[0].brokerName,
              to: body.items[0].to,
              subject: body.items[0].subject,
              text: body.items[0].text,
              replyTo: 'removals+aaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbb@d4t4.win',
            }],
            skipped: [],
          }), { status: 201, headers: { 'Content-Type': 'application/json' } });
        }
        if (parsedUrl.pathname === '/internal/dispatch/finalize') {
          return new Response(JSON.stringify({
            ok: true,
            runId: body.runId,
            status: 'active',
            dispatchedCount: 1,
            failedCount: 0,
            updated: [{ requestId: 'req_1', brokerId: 'spokeo', state: 'pending_statutory' }],
            crmSynced: true,
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (parsedUrl.pathname === '/internal/runs') {
          return new Response(JSON.stringify({
            ok: true,
            runs: [{ id: 'run_1', status: 'active' }],
            requests: [{ id: 'req_1', broker_id: 'spokeo', state: 'pending_statutory' }],
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (parsedUrl.pathname === '/internal/receipts' && init.method === 'GET') {
          return new Response(JSON.stringify({
            ok: true,
            receipts: [{ id: 'rcpt_1', classification: 'verified_removed' }],
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (parsedUrl.pathname === '/internal/receipts/review') {
          return new Response(JSON.stringify({
            ok: true,
            requestId: body.requestId,
            state: 'verified_removed',
            receiptId: 'rcpt_2',
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (parsedUrl.pathname === '/internal/health') {
          return new Response(JSON.stringify({
            ok: true,
            catalogHealth: { total: 739, verifiedLive: 417 },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ ok: false, error: 'not_found' }), { status: 404 });
      },
    },
    AUTH_HUB: {
      async verifyRequest({ cfAccessJwt }) {
        if (cfAccessJwt === 'zt_clean') {
          return {
            authenticated: true,
            principalType: 'user',
            user: { id: 'usr_clean', email: 'u@example.com', emailVerified: true, isAdmin: false },
            groups: [],
            amr: ['pwd', 'otp'],
          };
        }
        return { authenticated: false, principalType: 'anonymous', groups: [] };
      },
      async sendSiteEmail(payload) {
        hubEmails.push(payload);
        return { ok: true, siteSlug: payload.siteSlug, from: payload.fromAddress };
      },
    },
  };

  // Disallowed HTTP methods return 405
  assert.equal(cleansingRunsRoute.onRequest({ request: new Request('https://d4t4.win/api/cleansing/runs', { method: 'DELETE' }), env }).status, 405);
  assert.equal(cleansingReceiptsRoute.onRequest({ request: new Request('https://d4t4.win/api/cleansing/receipts', { method: 'PUT' }), env }).status, 405);
  assert.equal(cleansingHealthRoute.onRequest({ request: new Request('https://d4t4.win/api/cleansing/health', { method: 'POST' }), env }).status, 405);

  // Unauthenticated requests fail closed with 401
  assert.equal((await cleansingRunsRoute.handleGetCleansingRuns(new Request('https://d4t4.win/api/cleansing/runs'), env)).status, 401);
  assert.equal((await cleansingRunsRoute.handlePostCleansingRuns(new Request('https://d4t4.win/api/cleansing/runs', { method: 'POST' }), env)).status, 401);
  assert.equal((await cleansingReceiptsRoute.handleGetCleansingReceipts(new Request('https://d4t4.win/api/cleansing/receipts'), env)).status, 401);
  assert.equal((await cleansingReceiptsRoute.handlePostCleansingReceiptReview(new Request('https://d4t4.win/api/cleansing/receipts', { method: 'POST' }), env)).status, 401);
  assert.equal((await cleansingHealthRoute.handleGetCleansingHealth(new Request('https://d4t4.win/api/cleansing/health'), env)).status, 401);

  // Missing CSRF on POST fails closed with 403
  const runsNoCsrf = await cleansingRunsRoute.handlePostCleansingRuns(
    new Request('https://d4t4.win/api/cleansing/runs', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_clean',
        Origin: 'https://d4t4.win',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ items: [{ brokerId: 'spokeo', brokerName: 'Spokeo', to: 'p@example.com', subject: 'Del', text: 'Please delete.' }] }),
    }),
    env,
  );
  assert.equal(runsNoCsrf.status, 403);

  const reviewNoCsrf = await cleansingReceiptsRoute.handlePostCleansingReceiptReview(
    new Request('https://d4t4.win/api/cleansing/receipts', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_clean',
        Origin: 'https://d4t4.win',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requestId: 'req_1', decision: 'approve_removed' }),
    }),
    env,
  );
  assert.equal(reviewNoCsrf.status, 403);

  // Happy path: 2-step prepare -> Hub sendSiteEmail -> finalize
  const csrfToken = 'c'.repeat(40);
  const dispatchRes = await cleansingRunsRoute.handlePostCleansingRuns(
    new Request('https://d4t4.win/api/cleansing/runs', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_clean',
        Origin: 'https://d4t4.win',
        Cookie: `__Host-d4t4-csrf=${csrfToken}`,
        'X-CSRF-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        templateFramework: 'ccpa',
        items: [{ brokerId: 'spokeo', brokerName: 'Spokeo', to: 'privacy@example.com', subject: 'CCPA Deletion', text: 'Please delete my data.' }],
      }),
    }),
    env,
  );
  assert.equal(dispatchRes.status, 201);
  const dispatchBody = await dispatchRes.json();
  assert.equal(dispatchBody.ok, true);
  assert.equal(dispatchBody.dispatchedCount, 1);
  assert.equal(dispatchBody.crmSynced, true);
  assert.equal(hubEmails.length, 1);
  assert.equal(hubEmails[0].replyTo, 'removals+aaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbb@d4t4.win');
  assert.equal(cleanserCalls[0].path, '/internal/dispatch/prepare');
  assert.equal(cleanserCalls[1].path, '/internal/dispatch/finalize');
  assert.equal(cleanserCalls[1].body.results[0].ok, true);
  assert.match(cleanserCalls[0].authHeader, /^t=\d+,v1=[0-9a-f]{64}$/);

  // Authenticated GET endpoints return private, no-store
  const runsGet = await cleansingRunsRoute.handleGetCleansingRuns(
    new Request('https://d4t4.win/api/cleansing/runs', {
      headers: { 'Cf-Access-Jwt-Assertion': 'zt_clean' },
    }),
    env,
  );
  assert.equal(runsGet.status, 200);
  assert.equal(runsGet.headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await runsGet.json()).requests.length, 1);

  const receiptsGet = await cleansingReceiptsRoute.handleGetCleansingReceipts(
    new Request('https://d4t4.win/api/cleansing/receipts?requestId=req_1', {
      headers: { 'Cf-Access-Jwt-Assertion': 'zt_clean' },
    }),
    env,
  );
  assert.equal(receiptsGet.status, 200);
  assert.equal((await receiptsGet.json()).receipts.length, 1);

  const reviewOk = await cleansingReceiptsRoute.handlePostCleansingReceiptReview(
    new Request('https://d4t4.win/api/cleansing/receipts', {
      method: 'POST',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_clean',
        Origin: 'https://d4t4.win',
        Cookie: `__Host-d4t4-csrf=${csrfToken}`,
        'X-CSRF-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requestId: 'req_1', decision: 'approve_removed', note: 'Confirmed' }),
    }),
    env,
  );
  assert.equal(reviewOk.status, 200);
  assert.equal((await reviewOk.json()).state, 'verified_removed');

  const healthGet = await cleansingHealthRoute.handleGetCleansingHealth(
    new Request('https://d4t4.win/api/cleansing/health', {
      headers: { 'Cf-Access-Jwt-Assertion': 'zt_clean' },
    }),
    env,
  );
  assert.equal(healthGet.status, 200);
  assert.equal((await healthGet.json()).catalogHealth.total, 739);
});

test('profileHubClient validates patches and /api/profile/* routes enforce auth, CSRF, admin RBAC, and profilehub.win RPC sync', async () => {
  assert.equal(resolveProfileHubUrl({}), 'https://profilehub.win');
  assert.equal(resolveProfileHubUrl({ PROFILE_HUB_URL: 'https://profilehub.win/' }), 'https://profilehub.win');
  assert.equal(resolveProfileHubUrl({ PROFILE_HUB_URL: 'http://evil.example' }), 'https://profilehub.win');

  const links = buildProfileHubLinks('https://profilehub.win/', 'd4t4', 'Ada_01');
  assert.deepEqual(links, {
    hubHome: 'https://profilehub.win',
    sitePage: 'https://profilehub.win/s/d4t4',
    userPage: 'https://profilehub.win/u/ada_01',
  });
  assert.equal(buildProfileHubLinks('https://profilehub.win', 'd4t4', 'bad user!').userPage, null);

  const canonical = buildCanonicalD4t4SiteProfile({ theme: { color_scheme: 'dark' }, settings: { keep: true } });
  assert.equal(canonical.display_name, 'd4t4.win');
  assert.deepEqual(canonical.theme, { color_scheme: 'dark' });
  assert.deepEqual(canonical.settings, { keep: true });

  assert.equal(validateD4t4ProfilePatch({}).ok, false);
  assert.equal(validateD4t4ProfilePatch({ userProfile: { display_name: 'Ada', website: 'javascript:alert(1)' } }).ok, false);
  assert.equal(validateD4t4ProfilePatch({ userProfile: { display_name: 'Ada', username: 'bad name' } }).ok, false);
  const protoPayload = JSON.parse('{"userProfile":{"display_name":"Ada"},"__proto__":{"polluted":true}}');
  assert.equal(validateD4t4ProfilePatch(protoPayload).ok, false);
  assert.equal(
    validateD4t4ProfilePatch({
      userProfile: { display_name: 'Ada', username: 'ada_01', website: 'https://example.com', is_public: false },
      siteUserProfile: { display_name_override: 'Ada Lovelace', preferences: { userInfo: { fullName: 'Ada Lovelace', email: 'ada@example.com' } } },
    }).ok,
    true,
  );

  // Disallowed methods
  assert.equal(profileMeRoute.onRequest({ request: new Request('https://d4t4.win/api/profile/me', { method: 'POST' }), env: {} }).status, 405);
  assert.equal(profileSiteRoute.onRequest({ request: new Request('https://d4t4.win/api/profile/site', { method: 'DELETE' }), env: {} }).status, 405);

  const siteUsers = new Map();
  const userProfiles = new Map();
  const siteProfiles = new Map([
    ['d4t4', { slug: 'd4t4', display_name: 'd4t4.win', tagline: 'Old', domains: ['d4t4.win'], version: 1, settings: { secret_cfg: true }, is_public: true, is_active: true }],
  ]);

  const mockEnv = {
    PROFILE_HUB_URL: 'https://profilehub.win',
    AUTH_HUB_ISSUER: 'https://auth.aisecurity.win',
    AUTH_HUB_SITE_SLUG: 'd4t4',
    AUTH_HUB_CLIENT_ID: 'site_d4t4',
    AUTH_HUB_CLIENT_SECRET: 'secret',
    SESSION: {
      async get() { return null; },
      async put() {},
      async delete() {},
    },
    AUTH_HUB: {
      async verifyRequest({ cfAccessJwt }) {
        if (cfAccessJwt === 'zt_member') {
          return {
            authenticated: true,
            principalType: 'user',
            user: { id: 'usr_mem', email: 'mem@example.com', emailVerified: true, isAdmin: false },
            profile: { displayName: 'Member One', username: 'mem_one' },
            siteRole: 'member',
            groups: [],
            amr: ['pwd', 'otp'],
          };
        }
        if (cfAccessJwt === 'zt_admin') {
          return {
            authenticated: true,
            principalType: 'user',
            user: { id: 'usr_adm', email: 'adm@example.com', emailVerified: true, isAdmin: true },
            profile: { displayName: 'Admin One', username: 'adm_one' },
            siteRole: 'admin',
            groups: [],
            amr: ['pwd', 'otp'],
          };
        }
        if (cfAccessJwt === 'zt_taken') {
          return {
            authenticated: true,
            principalType: 'user',
            user: { id: 'usr_taken', email: 't@example.com', emailVerified: true, isAdmin: false },
            groups: [],
            amr: ['pwd', 'otp'],
          };
        }
        return { authenticated: false, principalType: 'anonymous', groups: [] };
      },
    },
    PROFILE_HUB: {
      async getSiteProfile(slug) { return siteProfiles.get(slug) || null; },
      async putSiteProfile(slug, input) {
        const next = { slug, ...input, version: (siteProfiles.get(slug)?.version || 0) + 1 };
        siteProfiles.set(slug, next);
        return next;
      },
      async getUserProfile(userId) { return userProfiles.get(userId) || null; },
      async putUserProfile(userId, input) {
        if (input.username === 'taken_name') throw new Error('username_taken');
        const next = { user_id: userId, ...input, version: (userProfiles.get(userId)?.version || 0) + 1 };
        userProfiles.set(userId, next);
        return next;
      },
      async getSiteUserProfile(slug, userId) { return siteUsers.get(`${slug}:${userId}`) || null; },
      async putSiteUserProfile(slug, userId, input) {
        const next = { slug, user_id: userId, ...input, version: (siteUsers.get(`${slug}:${userId}`)?.version || 0) + 1 };
        siteUsers.set(`${slug}:${userId}`, next);
        return next;
      },
    },
  };

  // Unauthenticated fails closed
  assert.equal((await profileMeRoute.handleGetProfileMe(new Request('https://d4t4.win/api/profile/me'), mockEnv)).status, 401);
  assert.equal((await profileMeRoute.handlePutProfileMe(new Request('https://d4t4.win/api/profile/me', { method: 'PUT' }), mockEnv)).status, 401);
  assert.equal((await profileSiteRoute.handleGetProfileSite(new Request('https://d4t4.win/api/profile/site'), mockEnv)).status, 401);
  assert.equal((await profileSiteRoute.handlePutProfileSite(new Request('https://d4t4.win/api/profile/site', { method: 'PUT' }), mockEnv)).status, 401);

  // Authenticated GET auto-provisions siteUserProfile & private userProfile on profilehub.win and strips site settings
  const meGet = await profileMeRoute.handleGetProfileMe(
    new Request('https://d4t4.win/api/profile/me', { headers: { 'Cf-Access-Jwt-Assertion': 'zt_member' } }),
    mockEnv,
  );
  assert.equal(meGet.status, 200);
  assert.equal(meGet.headers.get('Cache-Control'), 'private, no-store');
  const meBody = await meGet.json();
  assert.equal(meBody.source, 'profilehub.win');
  assert.equal(meBody.configured, true);
  assert.equal(meBody.reachable, true);
  assert.equal(meBody.userProfile.user_id, 'usr_mem');
  assert.equal(meBody.siteUserProfile.slug, 'd4t4');
  assert.deepEqual(meBody.siteProfile.settings, {});

  // Missing CSRF fails closed with 403
  assert.equal(
    (await profileMeRoute.handlePutProfileMe(
      new Request('https://d4t4.win/api/profile/me', {
        method: 'PUT',
        headers: { 'Cf-Access-Jwt-Assertion': 'zt_member', Origin: 'https://d4t4.win', 'Content-Type': 'application/json' },
        body: JSON.stringify({ userProfile: { display_name: 'Member One' } }),
      }),
      mockEnv,
    )).status,
    403,
  );

  // Seed existing progress preferences, then PUT userInfo merges without wiping progress
  siteUsers.set('d4t4:usr_mem', { slug: 'd4t4', user_id: 'usr_mem', role: 'member', preferences: { progress: { spokeo: 'done' } }, version: 1 });
  const csrf = 'p'.repeat(40);
  const mePut = await profileMeRoute.handlePutProfileMe(
    new Request('https://d4t4.win/api/profile/me', {
      method: 'PUT',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_member',
        Origin: 'https://d4t4.win',
        Cookie: `__Host-d4t4-csrf=${csrf}`,
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        siteUserProfile: {
          display_name_override: 'Ada L.',
          preferences: { userInfo: { fullName: 'Ada Lovelace', email: 'ada@example.com' } },
        },
      }),
    }),
    mockEnv,
  );
  assert.equal(mePut.status, 200);
  const putBody = await mePut.json();
  assert.deepEqual(putBody.siteUserProfile.preferences.progress, { spokeo: 'done' });
  assert.equal(putBody.siteUserProfile.preferences.userInfo.fullName, 'Ada Lovelace');

  // Username taken maps to 409
  const takenRes = await profileMeRoute.handlePutProfileMe(
    new Request('https://d4t4.win/api/profile/me', {
      method: 'PUT',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_taken',
        Origin: 'https://d4t4.win',
        Cookie: `__Host-d4t4-csrf=${csrf}`,
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ userProfile: { display_name: 'Taken', username: 'taken_name' } }),
    }),
    mockEnv,
  );
  assert.equal(takenRes.status, 409);

  // Unbound PROFILE_HUB fails closed with 503 on PUT
  const unboundRes = await profileMeRoute.handlePutProfileMe(
    new Request('https://d4t4.win/api/profile/me', {
      method: 'PUT',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_member',
        Origin: 'https://d4t4.win',
        Cookie: `__Host-d4t4-csrf=${csrf}`,
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ userProfile: { display_name: 'Ada' } }),
    }),
    { ...mockEnv, PROFILE_HUB: undefined },
  );
  assert.equal(unboundRes.status, 503);

  // Non-admin cannot sync site profile (403); admin can (200)
  assert.equal(
    (await profileSiteRoute.handlePutProfileSite(
      new Request('https://d4t4.win/api/profile/site', {
        method: 'PUT',
        headers: {
          'Cf-Access-Jwt-Assertion': 'zt_member',
          Origin: 'https://d4t4.win',
          Cookie: `__Host-d4t4-csrf=${csrf}`,
          'X-CSRF-Token': csrf,
        },
      }),
      mockEnv,
    )).status,
    403,
  );
  const sitePut = await profileSiteRoute.handlePutProfileSite(
    new Request('https://d4t4.win/api/profile/site', {
      method: 'PUT',
      headers: {
        'Cf-Access-Jwt-Assertion': 'zt_admin',
        Origin: 'https://d4t4.win',
        Cookie: `__Host-d4t4-csrf=${csrf}`,
        'X-CSRF-Token': csrf,
      },
    }),
    mockEnv,
  );
  assert.equal(sitePut.status, 200);
  const siteBody = await sitePut.json();
  assert.equal(siteBody.synced, true);
  assert.equal(siteProfiles.get('d4t4').display_name, 'd4t4.win');
});

test('PUT /api/auth/config mirrors saved vault snapshots directly to profilehub.win', async () => {
  const mirrored = [];
  const sessionToken = 's'.repeat(40);
  const csrf = 'c'.repeat(40);
  const env = {
    AUTH_HUB_ISSUER: 'https://auth.aisecurity.win',
    AUTH_HUB_SITE_SLUG: 'd4t4',
    AUTH_HUB_CLIENT_ID: 'site_d4t4',
    AUTH_HUB_CLIENT_SECRET: 'secret',
    SESSION_ENC_KEY: Buffer.alloc(32, 7).toString('base64url'),
    PROFILE_HUB_URL: 'https://profilehub.win',
    SESSION: {
      async get() { return null; },
      async put() {},
      async delete() {},
    },
    AUTH_HUB: {
      async verifyRequest() {
        return {
          authenticated: true,
          principalType: 'user',
          user: { id: 'usr_mirror', email: 'm@example.com', emailVerified: true, isAdmin: false },
          profile: { displayName: 'Mirror User', username: 'mirror_u' },
          siteRole: 'member',
          groups: [],
          amr: ['pwd', 'otp'],
        };
      },
    },
    PROFILE_HUB: {
      async getSiteProfile() { return null; },
      async getUserProfile() { return null; },
      async putUserProfile(userId, input) {
        mirrored.push({ kind: 'user', userId, input });
        return { user_id: userId, ...input, version: 1 };
      },
      async getSiteUserProfile() { return null; },
      async putSiteUserProfile(slug, userId, input) {
        mirrored.push({ kind: 'site_user', slug, userId, input });
        return { slug, user_id: userId, ...input, version: 1 };
      },
    },
  };

  // Use zero-trust check via handlePutConfigWithMirror with a valid encrypted KV session
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', Buffer.alloc(32, 7), { name: 'AES-GCM' }, false, ['encrypt']);
  const kvKeyHash = Buffer.from(await crypto.subtle.digest('SHA-256', enc.encode(sessionToken))).toString('hex');
  const kvKey = `hub:sess:${kvKeyHash}`;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = JSON.stringify({
    accessToken: 'at_valid',
    createdAt: new Date().toISOString(),
    loginAt: new Date().toISOString(),
  });
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(kvKey) }, key, enc.encode(payload));
  const sealed = `v1.${Buffer.from(iv).toString('base64url')}.${Buffer.from(ct).toString('base64url')}`;
  env.SESSION.get = async (k) => (k === kvKey ? sealed : null);

  const fetchImpl = async () =>
    new Response(JSON.stringify({
      ok: true,
      version: 2,
      archivedVersion: 1,
      sha256: 'abc123',
      changeSummary: 'Saved backup',
      updatedAt: new Date().toISOString(),
      settings: { userInfo: { fullName: 'Mirror User', email: 'm@example.com' }, progress: { spokeo: 'done' } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  const res = await configRoute.handlePutConfigWithMirror(
    new Request('https://d4t4.win/api/auth/config', {
      method: 'PUT',
      headers: {
        Origin: 'https://d4t4.win',
        Cookie: `__Host-d4t4-hub=${sessionToken}; __Host-d4t4-csrf=${csrf}`,
        'X-CSRF-Token': csrf,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ settings: { userInfo: { fullName: 'Mirror User', email: 'm@example.com' }, progress: { spokeo: 'done' } } }),
    }),
    env,
    undefined,
    { fetchImpl },
  );
  assert.equal(res.status, 200);
  assert.equal(mirrored.some((m) => m.kind === 'site_user' && m.slug === 'd4t4' && m.userId === 'usr_mirror'), true);
  assert.equal(mirrored.some((m) => m.kind === 'user' && m.userId === 'usr_mirror'), true);
});
