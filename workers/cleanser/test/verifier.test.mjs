import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { generateReplyToken } from '../src/crypto.js';
import { processInboundBrokerEmail } from '../src/inbound.js';
import { createCleanserRepository } from '../src/repository.js';
import {
  classifyBrokerReplyDeterministic,
  parseTrustedAuthResults,
  redactSensitiveContent,
  verifyBrokerReply,
} from '../src/verifier.js';

const REPLY_KEY = 'test_reply_hmac_key_32_bytes_minimum_length';
const CRM_SECRET = 'test_crm_shared_secret_32_bytes_minimum_len';

function makeRepo() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const repo = createCleanserRepository({
    exec(query, ...params) {
      const trimmed = query.trim();
      if (/^SELECT\b/i.test(trimmed)) return { toArray: () => db.prepare(trimmed).all(...params) };
      db.prepare(trimmed).run(...params);
      return { toArray: () => [] };
    },
  });
  repo.initSchema();
  return repo;
}

test('parseTrustedAuthResults trusts only Cloudflare authserv headers', () => {
  const forged = new Headers({
    'Authentication-Results': 'evil.example; dmarc=pass spf=pass dkim=pass',
  });
  assert.equal(parseTrustedAuthResults(forged).trusted, false);
  assert.equal(parseTrustedAuthResults(forged).dmarc, 'none');

  const real = new Headers({
    'Authentication-Results': 'mx.cloudflare.net; spf=pass dkim=pass dmarc=pass',
  });
  assert.equal(parseTrustedAuthResults(real).trusted, true);
  assert.equal(parseTrustedAuthResults(real).dmarc, 'pass');
});

test('redactSensitiveContent strips SSNs, phones, emails, OTPs, and verification URLs', () => {
  const out = redactSensitiveContent(
    'SSN 123-45-6789, phone 555-123-4567, email user@example.com, code: 482910, click https://broker.example/opt?token=secret123',
  );
  assert.equal(out.includes('123-45-6789'), false);
  assert.equal(out.includes('555-123-4567'), false);
  assert.equal(out.includes('user@example.com'), false);
  assert.equal(out.includes('482910'), false);
  assert.equal(out.includes('secret123'), false);
});

test('verifier gates verified_removed on DMARC pass + domain match + confidence >= 0.85', async () => {
  const goodAuth = { trusted: true, spf: 'pass', dkim: 'pass', dmarc: 'pass' };
  const badAuth = { trusted: false, spf: 'none', dkim: 'none', dmarc: 'none' };

  assert.equal(
    classifyBrokerReplyDeterministic({
      fromDomain: 'mail.broker.example',
      brokerDomain: 'broker.example',
      subject: 'Removal Complete',
      redactedBody: 'Your record has been removed from our directory.',
      authResults: goodAuth,
    }).classification,
    'verified_removed',
  );

  // Spoofed/unsigned removal claim routed to manual_review
  assert.equal(
    classifyBrokerReplyDeterministic({
      fromDomain: 'broker.example',
      brokerDomain: 'broker.example',
      subject: 'Removal Complete',
      redactedBody: 'Your record has been removed.',
      authResults: badAuth,
    }).classification,
    'manual_review',
  );

  // Domain mismatch routed to manual_review
  assert.equal(
    classifyBrokerReplyDeterministic({
      fromDomain: 'attacker.example',
      brokerDomain: 'broker.example',
      subject: 'Removal Complete',
      redactedBody: 'Your record has been removed.',
      authResults: goodAuth,
    }).classification,
    'manual_review',
  );

  // Bounce & confirmation detection
  assert.equal(
    classifyBrokerReplyDeterministic({
      fromDomain: 'broker.example',
      brokerDomain: 'broker.example',
      subject: 'Delivery Status Notification',
      redactedBody: '550 5.1.1 user unknown',
      authResults: goodAuth,
    }).targetState,
    'blocked_manual',
  );
  assert.equal(
    classifyBrokerReplyDeterministic({
      fromDomain: 'broker.example',
      brokerDomain: 'broker.example',
      subject: 'Action Required',
      redactedBody: 'Please click the link to verify your email.',
      authResults: goodAuth,
    }).targetState,
    'awaiting_confirmation',
  );

  // AI fallback low confidence -> manual_review
  const lowAi = await verifyBrokerReply({
    fromDomain: 'broker.example',
    brokerDomain: 'broker.example',
    subject: 'Hi there',
    redactedBody: 'Thanks for reaching out about your profile.',
    authResults: goodAuth,
    ai: {
      async run() {
        return { response: '{"classification":"verified_removed","confidence":0.72,"reason":"maybe"}' };
      },
    },
  });
  assert.equal(lowAi.classification, 'manual_review');
});

test('processInboundBrokerEmail correlates reply token, archives redacted receipt to R2, and syncs CRM', async () => {
  const repo = makeRepo();
  const r2Writes = [];
  let crmEvent = null;
  const env = {
    D4T4_CRM_SHARED_SECRET: CRM_SECRET,
    EVIDENCE: { async put(key, body) { r2Writes.push({ key, body }); } },
    AICRM: {
      async fetch(_url, init) {
        crmEvent = JSON.parse(init.body);
        return new Response(JSON.stringify({ ok: true, eventId: 'evt_v1' }), { status: 201 });
      },
    },
  };

  repo.createRun({ id: 'run_1', hubUserId: 'usr_1', templateFramework: 'ccpa', totalCount: 1 });
  const tok = await generateReplyToken(REPLY_KEY, 'req_1');
  repo.insertBrokerRequest({
    id: 'req_1',
    runId: 'run_1',
    hubUserId: 'usr_1',
    brokerId: 'spokeo',
    brokerName: 'Spokeo',
    brokerEmail: 'privacy@example.com',
    replyTokenHash: tok.tokenHash,
    state: 'pending_statutory',
    templateFramework: 'ccpa',
  });

  const res = await processInboundBrokerEmail(repo, env, {
    to: tok.replyTo,
    from: 'support@example.com',
    subject: 'Request Complete',
    text: 'Your personal record has been removed. Contact 555-123-4567 if needed.',
    authResults: { trusted: true, spf: 'pass', dkim: 'pass', dmarc: 'pass' },
  });

  assert.equal(res.ok, true);
  assert.equal(res.matched, true);
  assert.equal(res.targetState, 'verified_removed');
  assert.equal(r2Writes.length, 1);
  assert.equal(r2Writes[0].body.includes('555-123-4567'), false);
  assert.equal(crmEvent.eventType, 'd4t4.verification.recorded');
  assert.equal(crmEvent.payload.dmarc, 'pass');
});
