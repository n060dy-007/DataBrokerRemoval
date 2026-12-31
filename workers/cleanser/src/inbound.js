import PostalMime from 'postal-mime';
import { extractReplySubaddressToken, randomId, sha256Hex } from './crypto.js';
import { pushCrmEvent } from './dispatch.js';
import { computeRecheckDates, canTransition } from './state-machine.js';
import {
  extractDomain,
  parseTrustedAuthResults,
  redactSensitiveContent,
  verifyBrokerReply,
} from './verifier.js';

const MAX_INBOUND_BYTES = 2 * 1024 * 1024;

async function readBoundedBytes(stream, maxBytes = MAX_INBOUND_BYTES) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

export async function processInboundBrokerEmail(repo, env, emailInput, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const toAddress = String(emailInput.to || '').trim().toLowerCase();
  const fromAddress = String(emailInput.from || '').trim().toLowerCase();
  const fromDomain = extractDomain(fromAddress);
  const subject = String(emailInput.subject || '').slice(0, 300);
  const inReplyTo = String(emailInput.inReplyTo || '').trim();
  const rawBody = String(emailInput.text || '');

  const authResults = emailInput.authResults || parseTrustedAuthResults(emailInput.headers);

  // Correlate request: (1) subaddressed HMAC token, (2) In-Reply-To Message-ID, (3) open broker domain fallback
  let matched = null;
  let matchMethod = 'none';
  const token = extractReplySubaddressToken(toAddress);
  if (token) {
    const tokenHash = await sha256Hex(token);
    matched = repo.findRequestByReplyTokenHash(tokenHash);
    if (matched) matchMethod = 'reply_token';
  }
  if (!matched && inReplyTo) {
    matched = repo.findOpenRequestByMessageId(inReplyTo);
    if (matched) matchMethod = 'in_reply_to';
  }
  if (!matched && fromDomain) {
    matched = repo.findOpenRequestByBrokerEmailDomain(fromDomain);
    if (matched) matchMethod = 'broker_domain';
  }

  if (!matched) {
    await repo.appendAuditEvent({
      eventType: 'inbound_unmatched',
      entityType: 'inbound_email',
      entityId: randomId('inb'),
      actorId: 'email_router',
      payload: { fromDomain: fromDomain || 'unknown', dmarc: authResults.dmarc },
      nowIso,
    });
    return { ok: true, matched: false, reason: 'no_matching_request' };
  }

  const brokerDomain = extractDomain(matched.broker_email || '');
  const redactedSubject = redactSensitiveContent(subject).slice(0, 200);
  const redactedBody = redactSensitiveContent(rawBody);

  const verdict = await verifyBrokerReply({
    fromDomain,
    brokerDomain,
    subject: redactedSubject,
    redactedBody,
    authResults,
    ai: env?.AI,
  });

  const receiptId = randomId('rcpt');
  const receiptPayload = {
    receiptId,
    requestId: matched.id,
    brokerId: matched.broker_id,
    source: 'inbound_email',
    matchMethod,
    auth: authResults,
    fromDomain,
    classification: verdict.classification,
    confidence: verdict.confidence,
    reason: verdict.reason,
    stage: verdict.stage,
    redactedSubject,
    redactedBody: redactedBody.slice(0, 2000),
    receivedAt: nowIso,
  };
  const receiptJson = JSON.stringify(receiptPayload);
  const sha256Hash = await sha256Hex(receiptJson);
  const r2Key = `receipts/${matched.hub_user_id}/${receiptId}.json`;

  if (env?.EVIDENCE && typeof env.EVIDENCE.put === 'function') {
    await env.EVIDENCE.put(r2Key, receiptJson, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    }).catch(() => undefined);
  }

  repo.recordReceipt({
    id: receiptId,
    requestId: matched.id,
    hubUserId: matched.hub_user_id,
    brokerId: matched.broker_id,
    source: 'inbound_email',
    authSpf: authResults.spf,
    authDkim: authResults.dkim,
    authDmarc: authResults.dmarc,
    fromDomain,
    classification: verdict.classification,
    confidence: verdict.confidence,
    sha256Hash,
    r2Key,
    summary: `${verdict.reason} (DMARC: ${authResults.dmarc}, match: ${matchMethod})`.slice(0, 500),
    nowIso,
  });

  const targetState = canTransition(matched.state, verdict.targetState)
    ? verdict.targetState
    : matched.state;
  const recheck = targetState === 'verified_removed' ? computeRecheckDates(nowMs) : {};
  repo.transitionBrokerRequest({
    requestId: matched.id,
    expectedVersion: Number(matched.version),
    toState: targetState,
    updates: {
      lastReceiptId: receiptId,
      confidence: verdict.confidence,
      ...recheck,
    },
    nowIso,
  });

  await repo.appendAuditEvent({
    eventType: 'inbound_verified',
    entityType: 'broker_request',
    entityId: matched.id,
    actorId: 'inbound_verifier',
    payload: {
      brokerId: matched.broker_id,
      classification: verdict.classification,
      targetState,
      dmarc: authResults.dmarc,
      matchMethod,
      sha256Hash,
    },
    nowIso,
  });

  await pushCrmEvent(
    env,
    {
      eventType: 'd4t4.verification.recorded',
      idempotencyKey: `verify:${receiptId}`,
      payload: {
        hubUserId: matched.hub_user_id,
        brokerId: matched.broker_id,
        brokerName: matched.broker_name,
        state: targetState,
        classification: verdict.classification,
        dmarc: authResults.dmarc,
        confidence: verdict.confidence,
        receiptSha256: sha256Hash,
      },
    },
    opts,
  );

  return {
    ok: true,
    matched: true,
    requestId: matched.id,
    receiptId,
    classification: verdict.classification,
    targetState,
    sha256Hash,
  };
}

export async function handleInboundEmailMessage(message, env) {
  const bytes = await readBoundedBytes(message.raw, MAX_INBOUND_BYTES);
  if (!bytes) {
    console.warn(JSON.stringify({ event: 'cleanser_inbound_too_large' }));
    return;
  }

  let parsed;
  try {
    parsed = await PostalMime.parse(bytes);
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'cleanser_inbound_parse_failed',
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return;
  }

  const stub = env.STORE.getByName('d4t4-primary');
  const authResults = parseTrustedAuthResults(message.headers);
  const res = await stub.fetch('https://cleanser.internal/internal/inbound', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: message.to || '',
      from: parsed.from?.address || message.from || '',
      subject: parsed.subject || '',
      inReplyTo: parsed.inReplyTo || '',
      text: parsed.text || (typeof parsed.html === 'string' ? parsed.html.replace(/<[^>]+>/g, ' ') : ''),
      authResults,
    }),
  });
  if (!res.ok) {
    console.warn(JSON.stringify({ event: 'cleanser_inbound_store_failed', status: res.status }));
  }
}
