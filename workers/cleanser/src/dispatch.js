import {
  CRM_EVENTS_URL,
  CRM_SIGNATURE_HEADER,
  generateReplyToken,
  randomId,
  sha256Hex,
  signTimestampedPayload,
} from './crypto.js';
import {
  FRAMEWORK_SLA_DAYS,
  computeRecheckDates,
  computeStatutoryDates,
} from './state-machine.js';

const MAX_BATCH_SIZE = 10;
const COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@?&<>'"]+@[^\s@?&<>'"]+\.[^\s@?&<>'"]+$/;
const BROKER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ALLOWED_FRAMEWORKS = new Set(Object.keys(FRAMEWORK_SLA_DAYS));

function safeText(value, maxLen = 200) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, maxLen);
}

export async function pushCrmEvent(env, { eventType, idempotencyKey, payload, correlationId }, opts = {}) {
  const secret = typeof env?.D4T4_CRM_SHARED_SECRET === 'string' ? env.D4T4_CRM_SHARED_SECRET.trim() : '';
  if (secret.length < 32) {
    return { ok: false, skipped: true, error: 'crm_unconfigured' };
  }
  const fetchImpl = typeof opts.fetchImpl === 'function'
    ? opts.fetchImpl
    : env?.AICRM && typeof env.AICRM.fetch === 'function'
      ? (url, init) => env.AICRM.fetch(url, init)
      : fetch;

  const body = JSON.stringify({
    siteSlug: 'd4t4',
    eventType,
    idempotencyKey,
    ...(correlationId ? { correlationId: String(correlationId).slice(0, 128) } : {}),
    payload,
  });
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const sig = await signTimestampedPayload(secret, nowSec, body);

  try {
    const res = await fetchImpl(CRM_EVENTS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        [CRM_SIGNATURE_HEADER]: sig,
      },
      body,
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_crm_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status || 502, error: data?.error || 'crm_rejected' };
    }
    return { ok: true, eventId: data.eventId || null, duplicated: Boolean(data.duplicated) };
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'cleanser_crm_sync_failed',
      eventType,
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return { ok: false, error: 'crm_unreachable' };
  }
}

/**
 * Step 1 of 2-step dispatch (prepare -> Pages Hub send -> finalize).
 * Validates batch bounds and 30d per-broker cooldown, creates queued requests with
 * reply_token_hash, and returns replyTo subaddresses for Hub dispatch.
 */
export async function prepareRemovalBatch(repo, env, input, opts = {}) {
  const hubUserId = safeText(input?.hubUserId, 128);
  if (!hubUserId) return { ok: false, status: 400, error: 'missing_hub_user_id' };

  const frameworkRaw = String(input?.templateFramework || 'ccpa').trim().toLowerCase();
  const templateFramework = ALLOWED_FRAMEWORKS.has(frameworkRaw) ? frameworkRaw : 'ccpa';
  const rawItems = Array.isArray(input?.items) ? input.items : [];
  if (rawItems.length === 0) return { ok: false, status: 400, error: 'empty_batch' };
  if (rawItems.length > MAX_BATCH_SIZE) {
    return { ok: false, status: 400, error: 'batch_limit_exceeded', maxBatchSize: MAX_BATCH_SIZE };
  }

  const replyHmacKey = typeof env?.REPLY_TOKEN_HMAC_KEY === 'string' ? env.REPLY_TOKEN_HMAC_KEY.trim() : '';
  if (replyHmacKey.length < 32) {
    return { ok: false, status: 503, error: 'reply_token_unconfigured' };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const runId = randomId('run');
  const prepared = [];
  const skipped = [];

  const validCandidates = [];
  for (const raw of rawItems) {
    const brokerId = safeText(raw?.brokerId, 64);
    const brokerName = safeText(raw?.brokerName, 160);
    const to = safeText(raw?.to, 200).toLowerCase();
    const subject = safeText(raw?.subject, 200);
    const text = typeof raw?.text === 'string' ? raw.text.slice(0, 15000) : '';
    if (!BROKER_ID_RE.test(brokerId) || !brokerName || !EMAIL_RE.test(to) || !subject || !text.trim()) {
      skipped.push({ brokerId: brokerId || 'invalid', reason: 'invalid_request_fields' });
      continue;
    }

    const latest = repo.getLatestBrokerRequestForUser(hubUserId, brokerId);
    if (latest) {
      const lastRefMs = Date.parse(latest.dispatched_at || latest.created_at || '');
      const withinCooldown = Number.isFinite(lastRefMs) && (nowMs - lastRefMs) < COOLDOWN_MS;
      const isAllowedEscalation = templateFramework === 'escalation' && latest.state === 'escalated';
      if (withinCooldown && !isAllowedEscalation) {
        skipped.push({
          brokerId,
          reason: 'cooldown_active',
          existingRequestId: latest.id,
          existingState: latest.state,
        });
        continue;
      }
    }
    validCandidates.push({ brokerId, brokerName, to, subject, text });
  }

  if (validCandidates.length === 0) {
    return { ok: false, status: 409, error: 'no_dispatchable_requests', skipped };
  }

  repo.createRun({
    id: runId,
    hubUserId,
    templateFramework,
    totalCount: validCandidates.length,
    nowIso,
  });

  for (const item of validCandidates) {
    const requestId = randomId('req');
    const tok = await generateReplyToken(replyHmacKey, requestId);
    const row = repo.insertBrokerRequest({
      id: requestId,
      runId,
      hubUserId,
      brokerId: item.brokerId,
      brokerName: item.brokerName,
      brokerEmail: item.to,
      channel: 'email',
      state: 'queued',
      templateFramework,
      replyTokenHash: tok.tokenHash,
      nowIso,
    });
    prepared.push({
      requestId: row.id,
      version: Number(row.version),
      brokerId: item.brokerId,
      brokerName: item.brokerName,
      to: item.to,
      subject: item.subject,
      text: item.text,
      replyTo: tok.replyTo,
      templateFramework,
    });
  }

  await repo.appendAuditEvent({
    eventType: 'run_prepared',
    entityType: 'cleansing_run',
    entityId: runId,
    actorId: hubUserId,
    payload: {
      templateFramework,
      preparedCount: prepared.length,
      skippedCount: skipped.length,
    },
    nowIso,
  });

  return { ok: true, runId, templateFramework, items: prepared, skipped };
}

/**
 * Step 2 of 2-step dispatch: records Hub send results, advances requests to
 * pending_statutory or blocked_manual, writes hash-chained non-PII audit events,
 * and pushes a non-PII d4t4.cleansing.synced summary to aicrm.win.
 */
export async function finalizeRemovalBatch(repo, env, input, opts = {}) {
  const hubUserId = safeText(input?.hubUserId, 128);
  const runId = safeText(input?.runId, 128);
  const results = Array.isArray(input?.results) ? input.results : [];
  if (!hubUserId || !runId || results.length === 0) {
    return { ok: false, status: 400, error: 'invalid_finalize_input' };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let dispatchedCount = 0;
  let failedCount = 0;
  const updated = [];

  for (const res of results.slice(0, MAX_BATCH_SIZE)) {
    const requestId = safeText(res?.requestId, 128);
    const req = repo.getRequestById(requestId);
    if (!req || req.hub_user_id !== hubUserId || req.run_id !== runId) {
      continue;
    }

    if (res?.ok) {
      const dates = computeStatutoryDates(req.template_framework, nowMs);
      const tr = repo.transitionBrokerRequest({
        requestId: req.id,
        expectedVersion: Number(req.version),
        toState: 'pending_statutory',
        updates: {
          dispatchedAt: dates.dispatchedAt,
          dueAt: dates.dueAt,
          recheckAt: dates.recheckAt,
          recheck180At: dates.recheck180At,
          lastError: null,
        },
        nowIso,
      });
      if (tr.ok) {
        dispatchedCount += 1;
        updated.push({ requestId: req.id, brokerId: req.broker_id, state: 'pending_statutory', dueAt: dates.dueAt });
      }
    } else {
      const errCode = safeText(res?.error || 'dispatch_failed', 120);
      const tr = repo.transitionBrokerRequest({
        requestId: req.id,
        expectedVersion: Number(req.version),
        toState: 'blocked_manual',
        updates: { lastError: errCode },
        nowIso,
      });
      if (tr.ok) {
        failedCount += 1;
        updated.push({ requestId: req.id, brokerId: req.broker_id, state: 'blocked_manual', error: errCode });
      }
    }
  }

  const runStatus = failedCount === 0
    ? 'active'
    : dispatchedCount === 0
      ? 'partial_failure'
      : 'partial_failure';

  await repo.appendAuditEvent({
    eventType: 'run_finalized',
    entityType: 'cleansing_run',
    entityId: runId,
    actorId: hubUserId,
    payload: { dispatchedCount, failedCount, runStatus },
    nowIso,
  });

  const userData = repo.listUserRunsAndRequests(hubUserId, 200);
  const removed = userData.requests.filter((r) => r.state === 'verified_removed').length;
  const pending = userData.requests.filter((r) => r.state === 'pending_statutory' || r.state === 'awaiting_confirmation').length;
  const overdueCount = userData.requests.filter((r) => r.state === 'escalated').length;
  const snapshotSha256 = await sha256Hex(`${runId}:${dispatchedCount}:${failedCount}:${removed}:${pending}`);

  const crmRes = await pushCrmEvent(
    env,
    {
      eventType: 'd4t4.cleansing.synced',
      idempotencyKey: `cleanser:${runId}`,
      payload: {
        hubUserId,
        totalBrokers: userData.requests.length,
        removed,
        pending,
        overdueCount,
        exposureScore: 0,
        snapshotSha256,
      },
    },
    opts,
  );

  repo.updateRunStatus(runId, {
    status: runStatus,
    dispatchedCount,
    failedCount,
    crmEventId: crmRes.ok ? crmRes.eventId : null,
    completedAt: nowIso,
  });

  return {
    ok: true,
    runId,
    status: runStatus,
    dispatchedCount,
    failedCount,
    updated,
    crmSynced: Boolean(crmRes.ok),
  };
}

/**
 * Allows an authenticated user to approve or reject a manual_review receipt, or
 * record manual completion proof.
 */
export async function reviewVerificationReceipt(repo, env, input, opts = {}) {
  const hubUserId = safeText(input?.hubUserId, 128);
  const requestId = safeText(input?.requestId, 128);
  const decision = String(input?.decision || '').trim().toLowerCase();
  const note = safeText(input?.note, 400);
  if (!hubUserId || !requestId || !['approve_removed', 'needs_action', 'reject_relisted', 'mark_blocked'].includes(decision)) {
    return { ok: false, status: 400, error: 'invalid_review_input' };
  }

  const req = repo.getRequestById(requestId);
  if (!req || req.hub_user_id !== hubUserId) {
    return { ok: false, status: 404, error: 'request_not_found' };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const targetState = decision === 'approve_removed'
    ? 'verified_removed'
    : decision === 'needs_action'
      ? 'awaiting_confirmation'
      : decision === 'reject_relisted'
        ? 'relisted'
        : 'blocked_manual';

  const recheck = targetState === 'verified_removed' ? computeRecheckDates(nowMs) : {};
  const classification = targetState === 'verified_removed'
    ? 'verified_removed'
    : targetState === 'awaiting_confirmation'
      ? 'awaiting_confirmation'
      : targetState === 'relisted'
        ? 'relisted'
        : 'bounce_blocked';

  const receiptId = randomId('rcpt');
  const receiptHash = await sha256Hex(`${receiptId}:${requestId}:${decision}:${nowIso}`);
  repo.recordReceipt({
    id: receiptId,
    requestId: req.id,
    hubUserId,
    brokerId: req.broker_id,
    source: 'manual_review',
    classification,
    confidence: 1,
    sha256Hash: receiptHash,
    summary: note || `User recorded decision: ${decision}.`,
    reviewedBy: hubUserId,
    reviewedAt: nowIso,
    nowIso,
  });

  const tr = repo.transitionBrokerRequest({
    requestId: req.id,
    expectedVersion: Number(req.version),
    toState: targetState,
    updates: {
      lastReceiptId: receiptId,
      confidence: 1,
      ...recheck,
    },
    nowIso,
  });
  if (!tr.ok) return { ok: false, status: 409, error: tr.error };

  await repo.appendAuditEvent({
    eventType: 'receipt_reviewed',
    entityType: 'broker_request',
    entityId: req.id,
    actorId: hubUserId,
    payload: { brokerId: req.broker_id, decision, targetState, receiptHash },
    nowIso,
  });

  await pushCrmEvent(
    env,
    {
      eventType: 'd4t4.verification.recorded',
      idempotencyKey: `verify:${receiptId}`,
      payload: {
        hubUserId,
        brokerId: req.broker_id,
        brokerName: req.broker_name,
        state: targetState,
        classification,
        dmarc: 'manual',
        confidence: 1,
        receiptSha256: receiptHash,
      },
    },
    opts,
  );

  return { ok: true, requestId: req.id, state: targetState, receiptId, sha256Hash: receiptHash };
}
