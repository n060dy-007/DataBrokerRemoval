import { sha256Hex } from './crypto.js';
import { pushCrmEvent } from './dispatch.js';

export async function runDailySlaSweep(repo, env, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const overdue = repo.listOverdueRequests(nowIso);
  const rechecks = repo.listRecheckDueRequests(nowIso);

  const escalatedIds = [];
  const recheckIds = [];

  for (const req of overdue) {
    const tr = repo.transitionBrokerRequest({
      requestId: req.id,
      expectedVersion: Number(req.version),
      toState: 'escalated',
      updates: { lastError: 'statutory_sla_expired' },
      nowIso,
    });
    if (tr.ok) {
      escalatedIds.push({ requestId: req.id, brokerId: req.broker_id, hubUserId: req.hub_user_id });
    }
  }

  for (const req of rechecks) {
    const tr = repo.transitionBrokerRequest({
      requestId: req.id,
      expectedVersion: Number(req.version),
      toState: 'verification_due',
      nowIso,
    });
    if (tr.ok) {
      recheckIds.push({ requestId: req.id, brokerId: req.broker_id, hubUserId: req.hub_user_id });
    }
  }

  if (escalatedIds.length > 0 || recheckIds.length > 0) {
    await repo.appendAuditEvent({
      eventType: 'cron_daily_sla_sweep',
      entityType: 'scheduler',
      entityId: 'daily_sla',
      actorId: 'cron',
      payload: {
        escalatedCount: escalatedIds.length,
        recheckCount: recheckIds.length,
      },
      nowIso,
    });

    const dayKey = nowIso.slice(0, 10);
    const snapshotSha256 = await sha256Hex(`${dayKey}:${escalatedIds.length}:${recheckIds.length}`);
    await pushCrmEvent(
      env,
      {
        eventType: 'd4t4.cleansing.synced',
        idempotencyKey: `cron:sla:${dayKey}:${snapshotSha256.slice(0, 12)}`,
        payload: {
          totalBrokers: 0,
          removed: 0,
          pending: recheckIds.length,
          overdueCount: escalatedIds.length,
          exposureScore: 0,
          escalations: escalatedIds.slice(0, 50).map((e) => ({ brokerId: e.brokerId, days: 46 })),
          snapshotSha256,
        },
      },
      opts,
    );
  }

  return {
    ok: true,
    checkedAt: nowIso,
    escalatedCount: escalatedIds.length,
    recheckCount: recheckIds.length,
  };
}

export async function runWeeklyHealthReport(repo, env, opts = {}) {
  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();
  const summary = repo.getCatalogHealthSummary();
  await repo.appendAuditEvent({
    eventType: 'cron_weekly_health_check',
    entityType: 'catalog_health',
    entityId: 'catalog',
    actorId: 'cron',
    payload: { total: summary.total, failingThreePlus: summary.failingThreePlus },
    nowIso,
  });
  return { ok: true, checkedAt: nowIso, ...summary };
}
