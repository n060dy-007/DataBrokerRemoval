import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runDailySlaSweep, runWeeklyHealthReport } from '../src/cron.js';
import { createCleanserRepository } from '../src/repository.js';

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

test('runDailySlaSweep escalates overdue requests, flags 90d rechecks, and syncs CRM', async () => {
  const repo = makeRepo();
  let crmBody = null;
  const env = {
    D4T4_CRM_SHARED_SECRET: 'test_crm_shared_secret_32_bytes_minimum_len',
    AICRM: {
      async fetch(_url, init) {
        crmBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ ok: true, eventId: 'evt_cron' }), { status: 201 });
      },
    },
  };

  repo.createRun({ id: 'run_1', hubUserId: 'usr_1', templateFramework: 'ccpa', totalCount: 2 });
  repo.insertBrokerRequest({
    id: 'req_overdue',
    runId: 'run_1',
    hubUserId: 'usr_1',
    brokerId: 'b_late',
    brokerName: 'Late Broker',
    state: 'pending_statutory',
    templateFramework: 'ccpa',
    dueAt: '2026-11-01T00:00:00.000Z',
  });
  repo.insertBrokerRequest({
    id: 'req_recheck',
    runId: 'run_1',
    hubUserId: 'usr_1',
    brokerId: 'b_done',
    brokerName: 'Done Broker',
    state: 'verified_removed',
    templateFramework: 'ccpa',
    recheckAt: '2026-12-01T00:00:00.000Z',
  });

  const out = await runDailySlaSweep(repo, env, { nowMs: Date.parse('2026-12-31T06:00:00.000Z') });
  assert.equal(out.escalatedCount, 1);
  assert.equal(out.recheckCount, 1);
  assert.equal(repo.getRequestById('req_overdue').state, 'escalated');
  assert.equal(repo.getRequestById('req_recheck').state, 'verification_due');
  assert.equal(crmBody.eventType, 'd4t4.cleansing.synced');
  assert.equal(crmBody.payload.overdueCount, 1);

  repo.upsertCatalogHealth({ brokerId: 'b_late', httpStatus: 404, mxValid: null, classification: 'dead_http' });
  const health = await runWeeklyHealthReport(repo, env);
  assert.equal(health.total, 1);
});
