const DAY_MS = 24 * 60 * 60 * 1000;

export const REQUEST_STATES = [
  'queued',
  'dispatched',
  'awaiting_confirmation',
  'pending_statutory',
  'verification_due',
  'verified_removed',
  'relisted',
  'escalated',
  'blocked_manual',
  'manual_review',
];

export const ALLOWED_TRANSITIONS = {
  queued: new Set(['dispatched', 'pending_statutory', 'blocked_manual']),
  dispatched: new Set(['awaiting_confirmation', 'pending_statutory', 'verified_removed', 'blocked_manual', 'manual_review']),
  awaiting_confirmation: new Set(['pending_statutory', 'verified_removed', 'escalated', 'blocked_manual', 'manual_review']),
  pending_statutory: new Set(['awaiting_confirmation', 'verified_removed', 'escalated', 'blocked_manual', 'manual_review', 'verification_due']),
  verification_due: new Set(['verified_removed', 'relisted', 'escalated', 'pending_statutory']),
  verified_removed: new Set(['verification_due', 'relisted']),
  relisted: new Set(['queued', 'pending_statutory', 'escalated']),
  escalated: new Set(['pending_statutory', 'verified_removed', 'blocked_manual', 'manual_review']),
  blocked_manual: new Set(['queued', 'pending_statutory', 'verified_removed']),
  manual_review: new Set(['verified_removed', 'awaiting_confirmation', 'pending_statutory', 'blocked_manual', 'escalated']),
};

export const FRAMEWORK_SLA_DAYS = {
  ccpa: 45,
  gdpr: 30,
  us_multistate: 45,
  escalation: 14,
};

export function canTransition(fromState, toState) {
  const allowed = ALLOWED_TRANSITIONS[fromState];
  return Boolean(allowed && allowed.has(toState));
}

export function assertTransition(fromState, toState) {
  if (!canTransition(fromState, toState)) {
    throw new Error(`Invalid broker request transition: ${fromState} -> ${toState}`);
  }
}

export function computeStatutoryDates(framework = 'ccpa', nowMs = Date.now()) {
  const slaDays = FRAMEWORK_SLA_DAYS[framework] ?? 45;
  return {
    slaDays,
    dispatchedAt: new Date(nowMs).toISOString(),
    dueAt: new Date(nowMs + slaDays * DAY_MS).toISOString(),
    recheckAt: new Date(nowMs + 90 * DAY_MS).toISOString(),
    recheck180At: new Date(nowMs + 180 * DAY_MS).toISOString(),
  };
}

export function computeRecheckDates(completedAtMs = Date.now()) {
  return {
    recheckAt: new Date(completedAtMs + 90 * DAY_MS).toISOString(),
    recheck180At: new Date(completedAtMs + 180 * DAY_MS).toISOString(),
  };
}

const enc = new TextEncoder();

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(input)));
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function computeAuditChainHash(prevHash, eventObj) {
  const canonical = JSON.stringify({
    prevHash: String(prevHash || 'GENESIS'),
    seq: eventObj.seq,
    eventType: eventObj.eventType,
    entityType: eventObj.entityType,
    entityId: eventObj.entityId,
    actorHash: eventObj.actorHash,
    payloadJson: eventObj.payloadJson,
    createdAt: eventObj.createdAt,
  });
  return sha256Hex(canonical);
}

export async function verifyAuditChain(events) {
  let prevHash = 'GENESIS';
  for (const evt of events) {
    if (evt.prev_hash !== prevHash) {
      return { ok: false, brokenAtSeq: evt.seq, reason: 'prev_hash_mismatch' };
    }
    const expected = await computeAuditChainHash(evt.prev_hash, {
      seq: evt.seq,
      eventType: evt.event_type,
      entityType: evt.entity_type,
      entityId: evt.entity_id,
      actorHash: evt.actor_hash,
      payloadJson: evt.payload_json,
      createdAt: evt.created_at,
    });
    if (expected !== evt.event_hash) {
      return { ok: false, brokenAtSeq: evt.seq, reason: 'event_hash_mismatch' };
    }
    prevHash = evt.event_hash;
  }
  return { ok: true, count: events.length, headHash: prevHash };
}
