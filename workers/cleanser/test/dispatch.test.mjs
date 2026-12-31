import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  extractReplySubaddressToken,
  generateReplyToken,
  INTERNAL_AUTH_HEADER,
  signTimestampedPayload,
  verifyTimestampedSignature,
} from '../src/crypto.js';
import {
  finalizeRemovalBatch,
  prepareRemovalBatch,
  reviewVerificationReceipt,
} from '../src/dispatch.js';
import { createCleanserRepository } from '../src/repository.js';
import { verifyAuditChain } from '../src/state-machine.js';

const REPLY_KEY = 'test_reply_hmac_key_32_bytes_minimum_length';
const CRM_SECRET = 'test_crm_shared_secret_32_bytes_minimum_len';
const INTERNAL_SECRET = 'test_internal_cleanser_secret_32_bytes_min';

function makeNodeSqliteRepo() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const repo = createCleanserRepository({
    exec(query, ...params) {
      const trimmed = query.trim();
      if (/^SELECT\b/i.test(trimmed)) {
        return { toArray: () => db.prepare(trimmed).all(...params) };
      }
      db.prepare(trimmed).run(...params);
      return { toArray: () => [] };
    },
  });
  repo.initSchema();
  return repo;
}

test('crypto generates verifiable reply subaddress tokens and timestamped HMAC headers', async () => {
  const tok = await generateReplyToken(REPLY_KEY, 'req_123');
  assert.match(tok.replyTo, /^removals\+[A-Za-z0-9_-]+\.[0-9a-f]{16}@d4t4\.win$/);
  assert.equal(extractReplySubaddressToken(tok.replyTo), tok.token);
  assert.match(tok.tokenHash, /^[0-9a-f]{64}$/);

  const nowSec = 1798730000;
  const sig = await signTimestampedPayload(INTERNAL_SECRET, nowSec, '{"ok":true}');
  assert.equal(
    (await verifyTimestampedSignature({ secret: INTERNAL_SECRET, headerValue: sig, message: '{"ok":true}', nowSec })).ok,
    true,
  );
  assert.equal(
    (await verifyTimestampedSignature({ secret: INTERNAL_SECRET, headerValue: sig, message: '{"ok":false}', nowSec })).status,
    401,
  );
  assert.equal(
    (await verifyTimestampedSignature({ secret: INTERNAL_SECRET, headerValue: sig, message: '{"ok":true}', nowSec: nowSec + 301 })).error,
    'signature_expired',
  );
  assert.equal(
    (await verifyTimestampedSignature({ secret: 'short', headerValue: sig, message: '{"ok":true}', nowSec })).status,
    503,
  );
  assert.equal(INTERNAL_AUTH_HEADER, 'x-d4t4-internal-auth');
});

test('prepare -> finalize enforces batch cap, 30d cooldown, non-PII audit chain, and CRM sync', async () => {
  const repo = makeNodeSqliteRepo();
  let crmBody = null;
  const env = {
    REPLY_TOKEN_HMAC_KEY: REPLY_KEY,
    D4T4_CRM_SHARED_SECRET: CRM_SECRET,
    AICRM: {
      async fetch(_url, init) {
        crmBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ ok: true, eventId: 'crm_evt_1', duplicated: false }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
  };

  // Batch > 10 rejected
  const tooMany = Array.from({ length: 11 }, (_, i) => ({
    brokerId: `b${i}`,
    brokerName: `Broker ${i}`,
    to: `privacy@b${i}.example.com`,
    subject: 'Delete',
    text: 'Please delete.',
  }));
  const capped = await prepareRemovalBatch(repo, env, { hubUserId: 'usr_1', items: tooMany });
  assert.equal(capped.ok, false);
  assert.equal(capped.error, 'batch_limit_exceeded');

  const nowMs = Date.parse('2026-12-31T12:00:00.000Z');
  const prep = await prepareRemovalBatch(
    repo,
    env,
    {
      hubUserId: 'usr_1',
      templateFramework: 'gdpr',
      items: [
        { brokerId: 'b1', brokerName: 'Broker One', to: 'privacy@broker1.example.com', subject: 'GDPR Art 17', text: 'Erase my data.' },
        { brokerId: 'b2', brokerName: 'Broker Two', to: 'privacy@broker2.example.com', subject: 'GDPR Art 17', text: 'Erase my data.' },
      ],
    },
    { nowMs },
  );
  assert.equal(prep.ok, true);
  assert.equal(prep.items.length, 2);
  assert.match(prep.items[0].replyTo, /^removals\+.+@d4t4\.win$/);

  const fin = await finalizeRemovalBatch(
    repo,
    env,
    {
      hubUserId: 'usr_1',
      runId: prep.runId,
      results: [
        { requestId: prep.items[0].requestId, ok: true },
        { requestId: prep.items[1].requestId, ok: false, error: 'blocked_by_jev_policy' },
      ],
    },
    { nowMs: nowMs + 1000 },
  );
  assert.equal(fin.ok, true);
  assert.equal(fin.dispatchedCount, 1);
  assert.equal(fin.failedCount, 1);
  assert.equal(fin.crmSynced, true);
  assert.equal(crmBody.eventType, 'd4t4.cleansing.synced');
  assert.equal(crmBody.payload.pending, 1);
  assert.equal(JSON.stringify(crmBody).includes('broker1.example.com'), false);

  // Cooldown blocks repeat dispatch within 30d
  const repeat = await prepareRemovalBatch(
    repo,
    env,
    {
      hubUserId: 'usr_1',
      templateFramework: 'gdpr',
      items: [{ brokerId: 'b1', brokerName: 'Broker One', to: 'privacy@broker1.example.com', subject: 'Again', text: 'Again' }],
    },
    { nowMs: nowMs + 86400000 },
  );
  assert.equal(repeat.ok, false);
  assert.equal(repeat.error, 'no_dispatchable_requests');
  assert.equal(repeat.skipped[0].reason, 'cooldown_active');

  // Review receipt transitions to verified_removed + emits CRM verification event
  const rev = await reviewVerificationReceipt(
    repo,
    env,
    { hubUserId: 'usr_1', requestId: prep.items[0].requestId, decision: 'approve_removed', note: 'Confirmed removed' },
    { nowMs: nowMs + 2000 },
  );
  assert.equal(rev.ok, true);
  assert.equal(rev.state, 'verified_removed');
  assert.equal(crmBody.eventType, 'd4t4.verification.recorded');

  // Audit log stays intact and contains zero raw user email addresses
  const auditEvents = repo.listAuditEvents();
  assert.equal((await verifyAuditChain(auditEvents)).ok, true);
  assert.equal(JSON.stringify(auditEvents).includes('broker1.example.com'), false);
});
