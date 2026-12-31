const TRACKING_PARAM_RE = /^(?:utm_[a-z0-9_]+|fbclid|gclid|msclkid|mc_cid|mc_eid|ref_src|_ga|_gl)$/i;
const EMAIL_RE = /^[^\s@?&<>'"]+@[^\s@?&<>'"]+\.[^\s@?&<>'"]+$/;
const CTRL_RE = /[\r\n\u0000-\u001F\u007F]/;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'guerrillamail.com',
  'tempmail.com',
  'throwawaymail.com',
  '10minutemail.com',
  'yopmail.com',
  'sharklasers.com',
]);

const IPV4_PRIVATE_PATTERNS = [
  /^0\./,
  /^10\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.0\.0\./,
  /^192\.0\.2\./,
  /^192\.168\./,
  /^198\.1[89]\./,
  /^198\.51\.100\./,
  /^203\.0\.113\./,
  /^(22[4-9]|2[3-5]\d)\./,
];

const IPV6_PRIVATE_PATTERNS = [
  /^::1$/i,
  /^::$/,
  /^::ffff:(?:0\.|10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|100\.(?:6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\.)/i,
  /^fe[89ab][0-9a-f]:/i,
  /^f[cd][0-9a-f]{2}:/i,
  /^ff[0-9a-f]{2}:/i,
  /^100::/i,
  /^2001:db8:/i,
];

const PARKED_OR_SOFT_404_MARKERS = [
  /domain is for sale/i,
  /buy this domain/i,
  /this domain (?:may be|is) (?:parked|for sale)/i,
  /sedoparking/i,
  /hugedomains/i,
  /afternic\.com/i,
  /parkingcrew/i,
  /page not found/i,
  /\b404\s*(?:error|not found)\b/i,
  /we can(?:'|’)t find that page/i,
  /sorry,?\s+this page (?:doesn(?:'|’)t exist|could not be found|has been removed)/i,
];

const OPT_OUT_RELEVANCE_TERMS = [
  { term: /opt[\s-]?out/i, weight: 22 },
  { term: /do not sell/i, weight: 22 },
  { term: /\bsuppression\b/i, weight: 18 },
  { term: /\b(?:ccpa|cpra|gdpr|tdpsa|vcdpa|cpa)\b/i, weight: 18 },
  { term: /\b(?:delete|deletion|erasure)\s+(?:my|your|personal|data|request)/i, weight: 16 },
  { term: /\bremove\s+(?:my|your|listing|profile|record|info)/i, weight: 16 },
  { term: /\bprivacy\s+(?:choices|rights|policy|center|portal|request)/i, weight: 14 },
  { term: /\bdata\s+(?:subject|broker|privacy|request)\b/i, weight: 10 },
  { term: /\bunsubscribe\b/i, weight: 6 },
];

export function isPrivateIp(rawIp) {
  if (typeof rawIp !== 'string') return true;
  const ip = rawIp.trim().toLowerCase().split('%')[0];
  if (!ip) return true;
  if (ip.includes(':')) {
    return IPV6_PRIVATE_PATTERNS.some((re) => re.test(ip));
  }
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return true;
  const octets = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  return IPV4_PRIVATE_PATTERNS.some((re) => re.test(ip));
}

export function canonicalizeOptOutUrl(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'invalid_url', url: null };
  const trimmed = raw.trim();
  if (!trimmed || CTRL_RE.test(trimmed)) return { ok: false, error: 'invalid_url', url: null };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'invalid_url', url: null };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'non_https', url: null };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'embedded_credentials', url: null };
  }

  parsed.hostname = parsed.hostname.toLowerCase();
  parsed.hash = '';
  for (const key of [...parsed.searchParams.keys()]) {
    if (TRACKING_PARAM_RE.test(key)) {
      parsed.searchParams.delete(key);
    }
  }
  parsed.pathname = parsed.pathname.replace(/\/{2,}/g, '/');
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }

  const canonical = parsed.toString();
  return {
    ok: true,
    url: canonical,
    changed: canonical !== trimmed,
    compareKey: `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname}${parsed.search}`,
  };
}

export function normalizePrivacyEmail(raw) {
  if (raw === '' || raw === null || raw === undefined) {
    return { ok: true, email: '', domain: null, changed: false };
  }
  if (typeof raw !== 'string' || CTRL_RE.test(raw)) {
    return { ok: false, error: 'invalid_email', email: null, domain: null };
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return { ok: true, email: '', domain: null, changed: raw !== '' };
  }
  if (normalized.length > 200 || !EMAIL_RE.test(normalized)) {
    return { ok: false, error: 'invalid_email', email: null, domain: null };
  }
  const domain = normalized.split('@')[1] || '';
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return { ok: false, error: 'disposable_domain', email: null, domain };
  }
  return {
    ok: true,
    email: normalized,
    domain,
    changed: normalized !== raw,
  };
}

function normalizeNameForFuzzy(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(?:inc|llc|ltd|corp|corporation|company|co|the|com|net|org)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function diceBigrams(str) {
  const clean = str.replace(/\s+/g, '');
  if (clean.length < 2) return clean ? [clean] : [];
  const out = [];
  for (let i = 0; i < clean.length - 1; i += 1) {
    out.push(clean.slice(i, i + 2));
  }
  return out;
}

export function diceSimilarity(a, b) {
  const na = normalizeNameForFuzzy(a);
  const nb = normalizeNameForFuzzy(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ba = diceBigrams(na);
  const bb = diceBigrams(nb);
  if (ba.length === 0 || bb.length === 0) return 0;
  const counts = new Map();
  for (const g of ba) counts.set(g, (counts.get(g) || 0) + 1);
  let overlap = 0;
  for (const g of bb) {
    const c = counts.get(g) || 0;
    if (c > 0) {
      overlap += 1;
      counts.set(g, c - 1);
    }
  }
  return (2 * overlap) / (ba.length + bb.length);
}

export function detectCatalogDuplicates(brokers) {
  const exactIds = [];
  const exactNames = [];
  const exactUrls = [];
  const fuzzyNames = [];

  const seenIds = new Map();
  const seenNames = new Map();
  const seenUrls = new Map();
  const entries = [];

  for (const row of brokers) {
    const [id, name, , , url] = row;
    if (seenIds.has(id)) {
      exactIds.push({ id, pair: [seenIds.get(id), { id, name }] });
    } else {
      seenIds.set(id, { id, name });
    }

    const nameKey = String(name || '').trim().toLowerCase();
    if (seenNames.has(nameKey)) {
      exactNames.push({ name, pair: [seenNames.get(nameKey), { id, name }] });
    } else {
      seenNames.set(nameKey, { id, name });
    }

    const canon = canonicalizeOptOutUrl(url);
    if (canon.ok) {
      if (seenUrls.has(canon.compareKey)) {
        exactUrls.push({ url: canon.compareKey, pair: [seenUrls.get(canon.compareKey), { id, name }] });
      } else {
        seenUrls.set(canon.compareKey, { id, name });
      }
    }

    entries.push({ id, name, norm: normalizeNameForFuzzy(name), url });
  }

  for (let i = 0; i < entries.length; i += 1) {
    const a = entries[i];
    if (!a.norm || a.norm.length < 4) continue;
    for (let j = i + 1; j < entries.length; j += 1) {
      const b = entries[j];
      if (!b.norm || b.norm.length < 4) continue;
      if (Math.abs(a.norm.length - b.norm.length) > 4) continue;
      if (a.norm === b.norm && a.name.toLowerCase() === b.name.toLowerCase()) continue;
      const score = diceSimilarity(a.name, b.name);
      if (score >= 0.88) {
        fuzzyNames.push({
          score: Number(score.toFixed(3)),
          a: { id: a.id, name: a.name },
          b: { id: b.id, name: b.name },
        });
      }
    }
  }

  return {
    exactIds,
    exactNames,
    exactUrls,
    fuzzyNames: fuzzyNames.sort((x, y) => y.score - x.score).slice(0, 50),
  };
}

export function scoreOptOutRelevance(htmlSnippet) {
  if (typeof htmlSnippet !== 'string' || !htmlSnippet.trim()) {
    return { score: 0, parkedOrSoft404: false, matchedTerms: [] };
  }
  const text = htmlSnippet
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 80000);

  const parkedOrSoft404 = PARKED_OR_SOFT_404_MARKERS.some((re) => re.test(text));
  let score = 0;
  const matchedTerms = [];
  for (const rule of OPT_OUT_RELEVANCE_TERMS) {
    if (rule.term.test(text)) {
      score += rule.weight;
      matchedTerms.push(rule.term.source);
    }
  }
  return {
    score: parkedOrSoft404 ? 0 : Math.min(100, score),
    parkedOrSoft404,
    matchedTerms,
  };
}

export function classifyHttpProbe(probe) {
  if (!probe) return 'dns_or_tls_dead';
  const errText = String(probe.error || '');
  if (probe.ssrfBlocked) return 'ssrf_blocked';
  if (errText.includes('TimeoutError') || errText.includes('AbortError')) return 'timeout';
  if (!probe.status || probe.status === 0) return 'dns_or_tls_dead';
  if (probe.status === 401 || probe.status === 403 || probe.status === 406 || probe.status === 429 || probe.status === 451 || probe.status === 503) {
    return 'bot_protected_live';
  }
  if (probe.status >= 400) return 'dead_http';
  if (probe.status >= 200 && probe.status < 300) {
    if (probe.relevance?.parkedOrSoft404) return 'soft_404_or_parked';
    if (probe.redirected) return 'redirected_canonical';
    return 'verified_live';
  }
  return 'dead_http';
}
