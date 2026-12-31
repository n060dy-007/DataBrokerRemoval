import { SCHEMA_STATEMENTS } from './schema.js';
import {
  assertTransition,
  computeAuditChainHash,
  sha256Hex,
} from './state-machine.js';

/**
 * Clean SQL repository compatible with BOTH:
 *  - Cloudflare Durable Object SQLite (`ctx.storage.sql`)
 *  - Node `node:sqlite` DatabaseSync wrapper in unit tests
 */
export function createCleanserRepository(sql) {
  function exec(query, ...params) {
    return sql.exec(query, ...params);
  }

  function all(query, ...params) {
    const cursor = exec(query, ...params);
    if (cursor && typeof cursor.toArray === 'function') {
      return cursor.toArray();
    }
    return Array.isArray(cursor) ? cursor : [];
  }

  function first(query, ...params) {
    const rows = all(query, ...params);
    return rows.length > 0 ? rows[0] : null;
  }

  function initSchema() {
    for (const stmt of SCHEMA_STATEMENTS) {
      exec(stmt);
    }
  }

  async function appendAuditEvent({ eventType, entityType, entityId, actorId = 'system', payload = {}, nowIso = new Date().toISOString() }) {
    const last = first('SELECT seq, event_hash FROM audit_events ORDER BY seq DESC LIMIT 1');
    const seq = last ? Number(last.seq) + 1 : 1;
    const prevHash = last ? String(last.event_hash) : 'GENESIS';
    const actorHash = (await sha256Hex(String(actorId))).slice(0, 24);
    const payloadJson = JSON.stringify(payload);
    const eventHash = await computeAuditChainHash(prevHash, {
      seq,
      eventType,
      entityType,
      entityId,
      actorHash,
      payloadJson,
      createdAt: nowIso,
    });
    const id = `aud_${seq}_${eventHash.slice(0, 12)}`;
    exec(
      `INSERT INTO audit_events (id, seq, event_type, entity_type, entity_id, actor_hash, payload_json, prev_hash, event_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      seq,
      eventType,
      entityType,
      entityId,
      actorHash,
      payloadJson,
      prevHash,
      eventHash,
      nowIso,
    );
    return { id, seq, prevHash, eventHash };
  }

  function listAuditEvents(limit = 100) {
    return all('SELECT * FROM audit_events ORDER BY seq ASC LIMIT ?', Math.min(Math.max(Number(limit) || 100, 1), 1000));
  }

  function createRun({ id, hubUserId, templateFramework = 'ccpa', totalCount = 0, nowIso = new Date().toISOString() }) {
    exec(
      `INSERT INTO cleansing_runs (id, hub_user_id, status, template_framework, total_count, created_at, version)
       VALUES (?, ?, 'preparing', ?, ?, ?, 1)`,
      id,
      hubUserId,
      templateFramework,
      totalCount,
      nowIso,
    );
    return first('SELECT * FROM cleansing_runs WHERE id = ?', id);
  }

  function updateRunStatus(runId, { status, dispatchedCount = 0, failedCount = 0, crmEventId = null, completedAt = null }) {
    exec(
      `UPDATE cleansing_runs
       SET status = ?, dispatched_count = ?, failed_count = ?, crm_event_id = COALESCE(?, crm_event_id), completed_at = COALESCE(?, completed_at), version = version + 1
       WHERE id = ?`,
      status,
      dispatchedCount,
      failedCount,
      crmEventId,
      completedAt,
      runId,
    );
    return first('SELECT * FROM cleansing_runs WHERE id = ?', runId);
  }

  function insertBrokerRequest(req) {
    const nowIso = req.nowIso || new Date().toISOString();
    exec(
      `INSERT INTO broker_requests (
        id, run_id, hub_user_id, broker_id, broker_name, broker_email, channel, state,
        template_framework, reply_token_hash, message_id, dispatched_at, due_at, recheck_at, recheck_180_at,
        created_at, updated_at, version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      req.id,
      req.runId,
      req.hubUserId,
      req.brokerId,
      req.brokerName,
      req.brokerEmail ?? null,
      req.channel || 'email',
      req.state || 'queued',
      req.templateFramework || 'ccpa',
      req.replyTokenHash ?? null,
      req.messageId ?? null,
      req.dispatchedAt ?? null,
      req.dueAt ?? null,
      req.recheckAt ?? null,
      req.recheck180At ?? null,
      nowIso,
      nowIso,
    );
    return first('SELECT * FROM broker_requests WHERE id = ?', req.id);
  }

  function getLatestBrokerRequestForUser(hubUserId, brokerId) {
    return first(
      `SELECT * FROM broker_requests
       WHERE hub_user_id = ? AND broker_id = ?
       ORDER BY created_at DESC LIMIT 1`,
      hubUserId,
      brokerId,
    );
  }

  function getRequestById(requestId) {
    return first('SELECT * FROM broker_requests WHERE id = ?', requestId);
  }

  function findRequestByReplyTokenHash(tokenHash) {
    return first('SELECT * FROM broker_requests WHERE reply_token_hash = ? LIMIT 1', tokenHash);
  }

  function findOpenRequestByMessageId(messageId) {
    return first('SELECT * FROM broker_requests WHERE message_id = ? ORDER BY updated_at DESC LIMIT 1', messageId);
  }

  function findOpenRequestByBrokerEmailDomain(domain) {
    const clean = String(domain || '').toLowerCase().trim();
    if (!clean) return null;
    return first(
      `SELECT * FROM broker_requests
       WHERE lower(broker_email) LIKE ? AND state IN ('pending_statutory', 'awaiting_confirmation', 'dispatched', 'escalated')
       ORDER BY updated_at DESC LIMIT 1`,
      `%@${clean}`,
    );
  }

  function transitionBrokerRequest({ requestId, expectedVersion, toState, updates = {}, nowIso = new Date().toISOString() }) {
    const existing = getRequestById(requestId);
    if (!existing) return { ok: false, error: 'request_not_found' };
    if (Number(existing.version) !== Number(expectedVersion)) {
      return { ok: false, error: 'version_conflict', currentVersion: Number(existing.version) };
    }
    if (existing.state !== toState) {
      assertTransition(existing.state, toState);
    }
    exec(
      `UPDATE broker_requests
       SET state = ?,
           dispatched_at = COALESCE(?, dispatched_at),
           due_at = COALESCE(?, due_at),
           recheck_at = COALESCE(?, recheck_at),
           recheck_180_at = COALESCE(?, recheck_180_at),
           last_receipt_id = COALESCE(?, last_receipt_id),
           confidence = COALESCE(?, confidence),
           last_error = ?,
           updated_at = ?,
           version = version + 1
       WHERE id = ? AND version = ?`,
      toState,
      updates.dispatchedAt ?? null,
      updates.dueAt ?? null,
      updates.recheckAt ?? null,
      updates.recheck180At ?? null,
      updates.lastReceiptId ?? null,
      updates.confidence ?? null,
      updates.lastError ?? null,
      nowIso,
      requestId,
      expectedVersion,
    );
    return { ok: true, request: getRequestById(requestId) };
  }

  function recordReceipt(receipt) {
    const nowIso = receipt.nowIso || new Date().toISOString();
    exec(
      `INSERT INTO verification_receipts (
        id, request_id, hub_user_id, broker_id, source,
        auth_spf, auth_dkim, auth_dmarc, from_domain,
        classification, confidence, sha256_hash, r2_key, summary,
        reviewed_by, reviewed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      receipt.id,
      receipt.requestId,
      receipt.hubUserId,
      receipt.brokerId,
      receipt.source,
      receipt.authSpf ?? null,
      receipt.authDkim ?? null,
      receipt.authDmarc ?? null,
      receipt.fromDomain ?? null,
      receipt.classification,
      Number(receipt.confidence || 0),
      receipt.sha256Hash,
      receipt.r2Key ?? null,
      String(receipt.summary || '').slice(0, 1000),
      receipt.reviewedBy ?? null,
      receipt.reviewedAt ?? null,
      nowIso,
    );
    return first('SELECT * FROM verification_receipts WHERE id = ?', receipt.id);
  }

  function listUserRunsAndRequests(hubUserId, limit = 100) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
    const runs = all(
      'SELECT * FROM cleansing_runs WHERE hub_user_id = ? ORDER BY created_at DESC LIMIT ?',
      hubUserId,
      Math.min(safeLimit, 50),
    );
    const requests = all(
      'SELECT * FROM broker_requests WHERE hub_user_id = ? ORDER BY updated_at DESC LIMIT ?',
      hubUserId,
      safeLimit,
    );
    return { runs, requests };
  }

  function listReceiptsForUser(hubUserId, requestId = null, limit = 100) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
    if (requestId) {
      return all(
        'SELECT * FROM verification_receipts WHERE hub_user_id = ? AND request_id = ? ORDER BY created_at DESC LIMIT ?',
        hubUserId,
        requestId,
        safeLimit,
      );
    }
    return all(
      'SELECT * FROM verification_receipts WHERE hub_user_id = ? ORDER BY created_at DESC LIMIT ?',
      hubUserId,
      safeLimit,
    );
  }

  function getReceiptById(receiptId) {
    return first('SELECT * FROM verification_receipts WHERE id = ?', receiptId);
  }

  function listOverdueRequests(nowIso = new Date().toISOString()) {
    return all(
      `SELECT * FROM broker_requests
       WHERE state IN ('pending_statutory', 'awaiting_confirmation') AND due_at IS NOT NULL AND due_at < ?
       ORDER BY due_at ASC LIMIT 200`,
      nowIso,
    );
  }

  function listRecheckDueRequests(nowIso = new Date().toISOString()) {
    return all(
      `SELECT * FROM broker_requests
       WHERE state = 'verified_removed' AND recheck_at IS NOT NULL AND recheck_at < ?
       ORDER BY recheck_at ASC LIMIT 200`,
      nowIso,
    );
  }

  function upsertCatalogHealth(entry) {
    const existing = first('SELECT consecutive_failures FROM catalog_health WHERE broker_id = ?', entry.brokerId);
    const isFail = ['dead_http', 'dns_or_tls_dead', 'timeout', 'ssrf_blocked', 'soft_404_or_parked'].includes(entry.classification);
    const nextFailures = isFail ? (Number(existing?.consecutive_failures || 0) + 1) : 0;
    exec(
      `INSERT INTO catalog_health (broker_id, last_checked_at, http_status, mx_valid, classification, suggested_url, consecutive_failures)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(broker_id) DO UPDATE SET
         last_checked_at = excluded.last_checked_at,
         http_status = excluded.http_status,
         mx_valid = excluded.mx_valid,
         classification = excluded.classification,
         suggested_url = excluded.suggested_url,
         consecutive_failures = excluded.consecutive_failures`,
      entry.brokerId,
      entry.lastCheckedAt || new Date().toISOString(),
      Number(entry.httpStatus || 0),
      entry.mxValid === null || entry.mxValid === undefined ? null : (entry.mxValid ? 1 : 0),
      entry.classification,
      entry.suggestedUrl ?? null,
      nextFailures,
    );
  }

  function getCatalogHealthSummary() {
    const rows = all('SELECT * FROM catalog_health ORDER BY last_checked_at DESC LIMIT 1000');
    const counts = {};
    let failing = 0;
    for (const row of rows) {
      counts[row.classification] = (counts[row.classification] || 0) + 1;
      if (Number(row.consecutive_failures) >= 3) failing += 1;
    }
    return {
      total: rows.length,
      failingThreePlus: failing,
      counts,
      items: rows,
    };
  }

  return {
    initSchema,
    appendAuditEvent,
    listAuditEvents,
    createRun,
    updateRunStatus,
    insertBrokerRequest,
    getLatestBrokerRequestForUser,
    getRequestById,
    findRequestByReplyTokenHash,
    findOpenRequestByMessageId,
    findOpenRequestByBrokerEmailDomain,
    transitionBrokerRequest,
    recordReceipt,
    getReceiptById,
    listUserRunsAndRequests,
    listReceiptsForUser,
    listOverdueRequests,
    listRecheckDueRequests,
    upsertCatalogHealth,
    getCatalogHealthSummary,
  };
}
