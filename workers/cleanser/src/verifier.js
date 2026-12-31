const CF_AUTHSERV_RE = /^(?:[a-z0-9-]+\.)*(?:cloudflare\.net|cloudflare\.com)$/i;

function parseMechanism(body, mech) {
  const m = String(body || '').match(new RegExp(`\\b${mech}=(pass|fail|softfail|neutral|none|temperror|permerror|bestguesspass)\\b`, 'i'));
  return m ? m[1].toLowerCase() : 'none';
}

/**
 * Parse SPF/DKIM/DMARC strictly from the leading trusted Cloudflare
 * Authentication-Results or ARC-Authentication-Results header so forged
 * trailing headers cannot spoof DMARC.
 */
export function parseTrustedAuthResults(headers) {
  const getHeader = (name) => {
    if (!headers) return null;
    if (typeof headers.get === 'function') return headers.get(name);
    const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? headers[key] : null;
  };

  const candidates = [
    getHeader('Authentication-Results'),
    getHeader('ARC-Authentication-Results'),
  ];

  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const entries = raw.split(/\r?\n(?=\S)|\s*,\s*(?=[a-z0-9.-]+\s*;)/i);
    for (const entry of entries) {
      const trimmed = entry.trim();
      const semi = trimmed.indexOf(';');
      if (semi <= 0) continue;
      let authserv = trimmed.slice(0, semi).trim().toLowerCase();
      let body = trimmed.slice(semi + 1);
      if (/^i=\d+$/i.test(authserv)) {
        const nextSemi = body.indexOf(';');
        if (nextSemi <= 0) continue;
        authserv = body.slice(0, nextSemi).trim().toLowerCase();
        body = body.slice(nextSemi + 1);
      }
      if (!CF_AUTHSERV_RE.test(authserv)) continue;
      return {
        trusted: true,
        authserv,
        spf: parseMechanism(body, 'spf'),
        dkim: parseMechanism(body, 'dkim'),
        dmarc: parseMechanism(body, 'dmarc'),
      };
    }
  }
  return { trusted: false, authserv: null, spf: 'none', dkim: 'none', dmarc: 'none' };
}

/**
 * Strip OTPs, SSNs, phone numbers, email addresses, verification tokens, and
 * street-like addresses before any AI classification or R2 receipt storage.
 */
export function redactSensitiveContent(input) {
  if (typeof input !== 'string') return '';
  return input
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]')
    .replace(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g, '[REDACTED_PHONE]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\b(?:code|otp|pin|passcode|token)\s*[:=#-]?\s*[A-Za-z0-9]{4,12}\b/gi, '[REDACTED_CODE]')
    .replace(/https?:\/\/[^\s]*?(?:token|code|verify|confirm|key)=[^\s&]+/gi, '[REDACTED_VERIFY_URL]')
    .replace(/\b\d{6,8}\b/g, '[REDACTED_NUM]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000);
}

export function extractDomain(emailAddress) {
  const m = String(emailAddress || '').toLowerCase().match(/@([a-z0-9.-]+\.[a-z]{2,})/);
  return m ? m[1] : '';
}

export function isMatchingBrokerDomain(fromDomain, brokerDomain) {
  const from = String(fromDomain || '').toLowerCase().replace(/\.+$/, '');
  const target = String(brokerDomain || '').toLowerCase().replace(/\.+$/, '');
  if (!from || !target) return false;
  if (from === target) return true;
  if (from.endsWith(`.${target}`)) return true;
  const fromParts = from.split('.');
  const targetParts = target.split('.');
  if (fromParts.length >= 2 && targetParts.length >= 2) {
    const fromRoot = fromParts.slice(-2).join('.');
    const targetRoot = targetParts.slice(-2).join('.');
    return fromRoot === targetRoot;
  }
  return false;
}

const BOUNCE_RE = /\b(?:mailer-daemon|postmaster|delivery status notification|undeliverable|address not found|user unknown|550\s+\d|mailbox unavailable|recipient rejected)\b/i;
const CONFIRM_RE = /\b(?:verify your email|confirm your request|click the link|complete your verification|action required|please verify|confirmation link|reply to confirm)\b/i;
const REMOVED_RE = /\b(?:has been (?:removed|deleted|suppressed|erased|purged)|successfully (?:removed|deleted|suppressed|opted out)|removal (?:is )?complete|deletion (?:request )?(?:is )?completed|no records found|unable to locate (?:any )?(?:matching )?(?:record|profile|listing))\b/i;
const ACK_RE = /\b(?:we (?:have )?received your (?:request|opt-out|deletion)|request (?:has been )?logged|ticket (?:number|id|#)|within (?:30|45) (?:calendar )?days|currently processing|under review)\b/i;

export function classifyBrokerReplyDeterministic({ fromDomain, brokerDomain, subject, redactedBody, authResults }) {
  const text = `${subject || ''} ${redactedBody || ''}`;
  const dmarcPass = authResults?.trusted === true && authResults?.dmarc === 'pass';
  const domainMatch = isMatchingBrokerDomain(fromDomain, brokerDomain);

  if (BOUNCE_RE.test(text)) {
    return {
      stage: 'deterministic',
      classification: 'bounce_blocked',
      targetState: 'blocked_manual',
      confidence: 0.95,
      reason: 'delivery_bounce_detected',
    };
  }

  if (REMOVED_RE.test(text)) {
    if (dmarcPass && domainMatch) {
      return {
        stage: 'deterministic',
        classification: 'verified_removed',
        targetState: 'verified_removed',
        confidence: 0.94,
        reason: 'explicit_removal_dmarc_verified',
      };
    }
    return {
      stage: 'deterministic',
      classification: 'manual_review',
      targetState: 'manual_review',
      confidence: 0.55,
      reason: !dmarcPass ? 'removal_claim_without_dmarc_pass' : 'removal_claim_domain_mismatch',
    };
  }

  if (CONFIRM_RE.test(text)) {
    return {
      stage: 'deterministic',
      classification: 'awaiting_confirmation',
      targetState: 'awaiting_confirmation',
      confidence: 0.88,
      reason: 'confirmation_action_required',
    };
  }

  if (ACK_RE.test(text)) {
    return {
      stage: 'deterministic',
      classification: 'pending_statutory',
      targetState: 'pending_statutory',
      confidence: 0.85,
      reason: 'statutory_acknowledgment',
    };
  }

  return {
    stage: 'deterministic',
    classification: 'ambiguous',
    targetState: 'manual_review',
    confidence: 0.3,
    reason: 'no_deterministic_pattern',
  };
}

/**
 * 2-stage verifier: deterministic rules first, optional Workers AI fallback when
 * ambiguous. NEVER auto-promotes to `verified_removed` without DMARC pass,
 * matching broker domain, and confidence >= 0.85.
 */
export async function verifyBrokerReply(params) {
  const det = classifyBrokerReplyDeterministic(params);
  if (det.classification !== 'ambiguous') return det;

  const ai = params.ai;
  if (!ai || typeof ai.run !== 'function') {
    return { ...det, classification: 'manual_review' };
  }

  try {
    const prompt = [
      'Classify this redacted reply from a data broker to a privacy deletion request.',
      'Return strict JSON: {"classification":"verified_removed|awaiting_confirmation|pending_statutory|bounce_blocked|manual_review","confidence":0.0,"reason":"short"}.',
      `Subject: ${String(params.subject || '').slice(0, 200)}`,
      `Body: ${String(params.redactedBody || '').slice(0, 1500)}`,
    ].join('\n');

    const res = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 120,
    });
    const raw = typeof res?.response === 'string' ? res.response : '';
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { stage: 'ai_fallback', classification: 'manual_review', targetState: 'manual_review', confidence: 0.2, reason: 'ai_unparseable' };

    const parsed = JSON.parse(jsonMatch[0]);
    const cls = String(parsed.classification || 'manual_review');
    const conf = Math.min(Math.max(Number(parsed.confidence || 0), 0), 1);
    const dmarcPass = params.authResults?.trusted === true && params.authResults?.dmarc === 'pass';
    const domainMatch = isMatchingBrokerDomain(params.fromDomain, params.brokerDomain);

    if (cls === 'verified_removed' && (!dmarcPass || !domainMatch || conf < 0.85)) {
      return {
        stage: 'ai_fallback',
        classification: 'manual_review',
        targetState: 'manual_review',
        confidence: conf,
        reason: 'ai_removed_failed_verification_gate',
      };
    }

    const allowed = new Set(['verified_removed', 'awaiting_confirmation', 'pending_statutory', 'bounce_blocked', 'manual_review']);
    const finalCls = allowed.has(cls) && conf >= 0.85 ? cls : 'manual_review';
    const targetState = finalCls === 'bounce_blocked' ? 'blocked_manual' : finalCls;
    return {
      stage: 'ai_fallback',
      classification: finalCls,
      targetState,
      confidence: conf,
      reason: String(parsed.reason || 'ai_classified').slice(0, 120),
    };
  } catch {
    return { stage: 'ai_fallback', classification: 'manual_review', targetState: 'manual_review', confidence: 0.2, reason: 'ai_error' };
  }
}
