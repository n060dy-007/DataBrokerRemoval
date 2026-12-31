import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { CM, R } from '../src/data/brokers.js';
import { buildParentNetworks } from '../src/data/networks.js';
import { UNIVERSAL_OPT_OUTS } from '../src/data/universalOptOuts.js';
import {
  canonicalizeOptOutUrl,
  classifyHttpProbe,
  detectCatalogDuplicates,
  isPrivateIp,
  normalizePrivacyEmail,
  scoreOptOutRelevance,
} from '../src/utils/brokerCleanser.js';

const UA = 'Mozilla/5.0 (compatible; d4t4-cleanser/1.0; +https://d4t4.win)';
const MAX_BODY_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

function parseArgs(argv) {
  const opts = { live: false, out: null, concurrency: 20, timeoutMs: 7000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--live') opts.live = true;
    else if (arg === '--out' && argv[i + 1]) {
      opts.out = argv[i + 1];
      i += 1;
    } else if (arg === '--concurrency' && argv[i + 1]) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(n) && n > 0 && n <= 50) opts.concurrency = n;
      i += 1;
    } else if (arg === '--timeout' && argv[i + 1]) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(n) && n >= 1000 && n <= 30000) opts.timeoutMs = n;
      i += 1;
    }
  }
  return opts;
}

async function resolveSafeHost(hostname) {
  if (!hostname || hostname.length > 253) return { safe: false, reason: 'invalid_host' };
  let foundAny = false;
  try {
    const v4 = await dns.resolve4(hostname);
    for (const ip of v4) {
      foundAny = true;
      if (isPrivateIp(ip)) return { safe: false, reason: `private_ipv4:${ip}` };
    }
  } catch {
    // May be IPv6-only or CNAME
  }
  try {
    const v6 = await dns.resolve6(hostname);
    for (const ip of v6) {
      foundAny = true;
      if (isPrivateIp(ip)) return { safe: false, reason: `private_ipv6:${ip}` };
    }
  } catch {
    // May be IPv4-only
  }
  if (!foundAny) return { safe: false, reason: 'no_dns_records' };
  return { safe: true, reason: null };
}

async function verifyEmailDomainMx(domain) {
  try {
    const records = await dns.resolveMx(domain);
    if (Array.isArray(records) && records.length > 0) {
      const hosts = records
        .sort((a, b) => a.priority - b.priority)
        .map((r) => `${r.priority} ${r.exchange}`)
        .slice(0, 5);
      return { domain, mxValid: true, method: 'MX', hosts, error: null };
    }
  } catch {
    // RFC 5321 fallback: check A/AAAA
  }
  const hostCheck = await resolveSafeHost(domain);
  return {
    domain,
    mxValid: hostCheck.safe,
    method: hostCheck.safe ? 'A/AAAA_fallback' : 'none',
    hosts: [],
    error: hostCheck.safe ? null : hostCheck.reason,
  };
}

async function probeUrlSafe(startUrl, timeoutMs) {
  let currentUrl = startUrl;
  let redirected = false;
  const origCanon = canonicalizeOptOutUrl(startUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:') {
      const r = {
        url: startUrl,
        finalUrl: currentUrl,
        redirected,
        status: 0,
        ssrfBlocked: false,
        relevance: { score: 0, parkedOrSoft404: false, matchedTerms: [] },
        error: 'redirect_to_non_https',
      };
      return { ...r, classification: classifyHttpProbe(r) };
    }

    const hostCheck = await resolveSafeHost(parsed.hostname);
    if (!hostCheck.safe) {
      const isPrivate = String(hostCheck.reason || '').startsWith('private_');
      const r = {
        url: startUrl,
        finalUrl: currentUrl,
        redirected,
        status: 0,
        ssrfBlocked: isPrivate,
        relevance: { score: 0, parkedOrSoft404: false, matchedTerms: [] },
        error: hostCheck.reason,
      };
      return { ...r, classification: classifyHttpProbe(r) };
    }

    try {
      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
      });

      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get('location');
        await res.body?.cancel().catch(() => undefined);
        if (!loc) {
          const r = {
            url: startUrl,
            finalUrl: currentUrl,
            redirected,
            status: res.status,
            ssrfBlocked: false,
            relevance: { score: 0, parkedOrSoft404: false, matchedTerms: [] },
            error: 'redirect_missing_location',
          };
          return { ...r, classification: classifyHttpProbe(r) };
        }
        const nextUrl = new URL(loc, currentUrl).toString();
        const nextCanon = canonicalizeOptOutUrl(nextUrl);
        if (origCanon.ok && nextCanon.ok && nextCanon.compareKey !== origCanon.compareKey) {
          redirected = true;
        }
        currentUrl = nextUrl;
        continue;
      }

      let htmlSnippet = '';
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.status >= 200 && res.status < 300 && ct.includes('text/html') && res.body) {
        const reader = res.body.getReader();
        const chunks = [];
        let total = 0;
        try {
          while (total < MAX_BODY_BYTES) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            const take = Math.min(value.byteLength, MAX_BODY_BYTES - total);
            chunks.push(value.subarray(0, take));
            total += take;
          }
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
        const merged = new Uint8Array(total);
        let off = 0;
        for (const ch of chunks) {
          merged.set(ch, off);
          off += ch.byteLength;
        }
        htmlSnippet = new TextDecoder().decode(merged);
      } else {
        await res.body?.cancel().catch(() => undefined);
      }

      const relevance = scoreOptOutRelevance(htmlSnippet);
      const result = {
        url: startUrl,
        finalUrl: currentUrl,
        redirected,
        status: res.status,
        ssrfBlocked: false,
        relevance,
        error: null,
      };
      return { ...result, classification: classifyHttpProbe(result) };
    } catch (err) {
      const errorStr = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      const result = {
        url: startUrl,
        finalUrl: currentUrl,
        redirected,
        status: 0,
        ssrfBlocked: false,
        relevance: { score: 0, parkedOrSoft404: false, matchedTerms: [] },
        error: errorStr,
      };
      return { ...result, classification: classifyHttpProbe(result) };
    }
  }

  const maxHopResult = {
    url: startUrl,
    finalUrl: currentUrl,
    redirected: true,
    status: 0,
    ssrfBlocked: false,
    relevance: { score: 0, parkedOrSoft404: false, matchedTerms: [] },
    error: 'too_many_redirects',
  };
  return { ...maxHopResult, classification: classifyHttpProbe(maxHopResult) };
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await fn(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const networks = buildParentNetworks(R);
  const urlNormalizationProposals = [];
  const emailIssues = [];
  const uniqueEmailDomains = new Set();
  const uniqueUrls = new Map();

  for (const row of R) {
    const [id, name, cat, , url, , , , email] = row;
    if (!Object.prototype.hasOwnProperty.call(CM, cat)) {
      urlNormalizationProposals.push({ id, name, issue: 'invalid_category', value: cat });
    }
    const canon = canonicalizeOptOutUrl(url);
    if (!canon.ok) {
      urlNormalizationProposals.push({ id, name, issue: canon.error, value: url });
    } else if (canon.changed) {
      urlNormalizationProposals.push({ id, name, issue: 'canonicalize_url', from: url, to: canon.url });
    }
    const emailNorm = normalizePrivacyEmail(email);
    if (!emailNorm.ok) {
      emailIssues.push({ id, name, issue: emailNorm.error, value: email });
    } else if (emailNorm.domain) {
      uniqueEmailDomains.add(emailNorm.domain);
    }
    if (canon.ok) {
      const list = uniqueUrls.get(url) || [];
      list.push({ source: 'broker', id, name });
      uniqueUrls.set(url, list);
    }
  }

  for (const u of UNIVERSAL_OPT_OUTS) {
    const canon = canonicalizeOptOutUrl(u.url);
    if (canon.ok) {
      const list = uniqueUrls.get(u.url) || [];
      list.push({ source: 'universal', id: u.id, name: u.name });
      uniqueUrls.set(u.url, list);
    }
  }

  const duplicates = detectCatalogDuplicates(R);
  console.log(`Catalog cleanse audit: ${R.length} brokers, ${Object.keys(networks).length} networks, ${UNIVERSAL_OPT_OUTS.length} universal portals`);
  console.log(`URL proposals: ${urlNormalizationProposals.length} | Email format issues: ${emailIssues.length}`);
  console.log(`Exact dupes (id/name/url): ${duplicates.exactIds.length}/${duplicates.exactNames.length}/${duplicates.exactUrls.length} | Fuzzy name pairs: ${duplicates.fuzzyNames.length}`);

  const report = {
    generatedAt: new Date().toISOString(),
    static: {
      brokerCount: R.length,
      networkCount: Object.keys(networks).length,
      universalCount: UNIVERSAL_OPT_OUTS.length,
      urlNormalizationProposals,
      emailIssues,
      duplicates,
    },
  };

  if (opts.live) {
    console.log(`Verifying MX for ${uniqueEmailDomains.size} email domains...`);
    const mxResults = await runPool([...uniqueEmailDomains], Math.min(opts.concurrency, 15), verifyEmailDomainMx);
    const mxInvalid = mxResults.filter((r) => !r.mxValid);

    const urlList = [...uniqueUrls.keys()];
    console.log(`Probing ${urlList.length} unique HTTPS URLs (SSRF-safe, concurrency=${opts.concurrency}, timeout=${opts.timeoutMs}ms)...`);
    const urlResults = await runPool(urlList, opts.concurrency, async (u) => {
      const probe = await probeUrlSafe(u, opts.timeoutMs);
      return { ...probe, targets: uniqueUrls.get(u) };
    });

    const classCounts = {};
    for (const r of urlResults) {
      classCounts[r.classification] = (classCounts[r.classification] || 0) + 1;
    }

    report.live = {
      mxDomainsChecked: mxResults.length,
      mxInvalidCount: mxInvalid.length,
      mxInvalid,
      mxResults,
      urlsChecked: urlResults.length,
      classificationCounts: classCounts,
      urlResults,
    };
    console.log(`MX valid: ${mxResults.length - mxInvalid.length}/${mxResults.length} (invalid: ${mxInvalid.length})`);
    console.log('HTTP classifications:', JSON.stringify(classCounts));
  }

  if (opts.out) {
    const outPath = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`Wrote cleansing report to ${outPath}`);
  }
}

await main();
