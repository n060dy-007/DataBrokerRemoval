import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createCleanserRepository } from '../src/repository.js';
import {
  assertTransition,
  canTransition,
  computeStatutoryDates,
  verifyAuditChain,
} from '../src/state-machine.js';

function makeNodeSqliteAdapter() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  return {
    exec(query, ...params) {
      const trimmed = query.trim();
      const isSelect = /^SELECT\b/i.test(trimmed);
      if (isSelect) {
        const rows = db.prepare(trimmed).all(...params);
        return { toArray: () => rows };
      }
      db.prepare(trimmed).run(...params);
      return { toArray: () => [] };
    },
  };
}

test('state-machine enforces valid transitions and calculates statutory SLAs', () => {
  assert.equal(canTransition('queued', 'pending_statutory'), true);
  assert.equal(canTransition('pending_statutory', 'verified_removed'), true);
  assert.equal(canTransition('pending_statutory', 'escalated'), true);
  assert.equal(canTransition('verified_removed', 'queued'), false);
  assert.throws(() => assertTransition('verified_removed', 'queued'), /Invalid broker request transition/);

  const baseMs = Date.parse('2026-12-31T00:00:00.000Z');
  const gdpr = computeStatutoryDates('gdpr', baseMs);
  assert.equal(gdpr.slaDays, 30);
  assert.equal(gdpr.dueAt, '2027-01-30T00:00:00.000Z');

  const ccpa = computeStatutoryDates('ccpa', baseMs);
  assert.equal(ccpa.slaDays, 45);
  assert.equal(ccpa.dueAt, '2027-02-14T00:00:00.000Z');
  assert.equal(ccpa.recheckAt, '2027-03-31T00:00:00.000Z');
});

test('repository runs schema, CHECK enums, optimistic concurrency, and hash-chained audit_events on SQLite', async () => {
  const repo = createCleanserRepository(makeNodeSqliteAdapter());
  repo.initSchema();

  const run = repo.createRun({
    id: 'run_1',
    hubUserId: 'usr_1',
    templateFramework: 'ccpa',
    totalCount: 1,
  });
  assert.equal(run.status, 'preparing');

  // Invalid CHECK enum must fail
  assert.throws(() => {
    repo.insertBrokerRequest({
      id: 'req_bad',
      runId: 'run_1',
      hubUserId: 'usr_1',
      brokerId: 'spokeo',
      brokerName: 'Spokeo',
      state: 'bogus_state',
    });
  });

  const req = repo.insertBrokerRequest({
    id: 'req_1',
    runId: 'run_1',
    hubUserId: 'usr_1',
    brokerId: 'spokeo',
    brokerName: 'Spokeo',
    brokerEmail: 'privacy@example.com',
    replyTokenHash: 'tokhash_1',
    state: 'queued',
    templateFramework: 'ccpa',
  });
  assert.equal(req.version, 1);

  // Optimistic version mismatch fails closed
  const conflict = repo.transitionBrokerRequest({
    requestId: 'req_1',
    expectedVersion: 99,
    toState: 'pending_statutory',
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error, 'version_conflict');

  const ok = repo.transitionBrokerRequest({
    requestId: 'req_1',
    expectedVersion: 1,
    toState: 'pending_statutory',
    updates: { dueAt: '2027-02-14T00:00:00.000Z' },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.request.state, 'pending_statutory');
  assert.equal(ok.request.version, 2);

  const receipt = repo.recordReceipt({
    id: 'rcpt_1',
    requestId: 'req_1',
    hubUserId: 'usr_1',
    brokerId: 'spokeo',
    source: 'inbound_email',
    authSpf: 'pass',
    authDkim: 'pass',
    authDmarc: 'pass',
    fromDomain: 'example.com',
    classification: 'verified_removed',
    confidence: 0.99,
    sha256Hash: 'a'.repeat(64),
    r2Key: 'receipts/usr_1/rcpt_1.json',
    summary: 'Broker confirmed removal.',
  });
  assert.equal(receipt.classification, 'verified_removed');

  await repo.appendAuditEvent({ eventType: 'run_created', entityType: 'run', entityId: 'run_1', actorId: 'usr_1', payload: { total: 1 } });
  await repo.appendAuditEvent({ eventType: 'request_sent', entityType: 'request', entityId: 'req_1', actorId: 'usr_1', payload: { brokerId: 'spokeo' } });
  const events = repo.listAuditEvents();
  const chainCheck = await verifyAuditChain(events);
  assert.equal(chainCheck.ok, true);
  assert.equal(chainCheck.count, 2);

  // Tamper check
  events[0].payload_json = '{"total":999}';
  const tampered = await verifyAuditChain(events);
  assert.equal(tampered.ok, false);
  assert.equal(tampered.reason, 'event_hash_mismatch');
});

test('catalogHealth tracks consecutive failures', () => {
  const repo = createCleanserRepository(makeNodeSqliteAdapter());
  repo.initSchema();
  repo.upsertCatalogHealth({ brokerId: 'b1', httpStatus: 404, mxValid: null, classification: 'dead_http' });
  repo.upsertCatalogHealth({ brokerId: 'b1', httpStatus: 404, mxValid: null, classification: 'dead_http' });
  repo.upsertCatalogHealth({ brokerId: 'b1', httpStatus: 404, mxValid: null, classification: 'dead_http' });
  const summary = repo.getCatalogHealthSummary();
  assert.equal(summary.total, 1);
  assert.equal(summary.failingThreePlus, 1);
  repo.upsertCatalogHealth({ brokerId: 'b1', httpStatus: 200, mxValid: true, classification: 'verified_live' });
  assert.equal(repo.getCatalogHealthSummary().failingThreePlus, 0);
});
