import fs from 'node:fs';
import path from 'node:path';
import { CM, R } from '../src/data/brokers.js';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL_RE = /^[^\s@?&<>'"]+@[^\s@?&<>'"]+\.[^\s@?&<>'"]+$/;
const VALID_RISK = new Set(['h', 'm', 'l']);
const VALID_METHOD = new Set(['w', 'e']);
const VALID_DIFF = new Set(['e', 'm', 'h']);
const VALID_PRIO = new Set(['c', 'h', 'n']);
const BOT_PROTECTED_STATUSES = new Set([401, 403, 406, 429, 451, 503]);
const UA = 'Mozilla/5.0 (compatible; d4t4-link-audit/1.0; +https://d4t4.win)';

function parseArgs(argv) {
  const opts = { live: false, out: null, concurrency: 25, timeoutMs: 6000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--live') {
      opts.live = true;
    } else if (arg === '--out' && argv[i + 1]) {
      opts.out = argv[i + 1];
      i += 1;
    } else if (arg === '--concurrency' && argv[i + 1]) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(n) && n > 0 && n <= 100) opts.concurrency = n;
      i += 1;
    } else if (arg === '--timeout' && argv[i + 1]) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(n) && n >= 1000 && n <= 30000) opts.timeoutMs = n;
      i += 1;
    }
  }
  return opts;
}

function normalizeUrlForCompare(raw) {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${host}${pathname}`;
  } catch {
    return raw;
  }
}

function runStaticAudit() {
  const schemaErrors = [];
  const seenIds = new Set();
  const seenNames = new Set();
  const categoryCounts = {};
  const riskCounts = { h: 0, m: 0, l: 0 };
  const diffCounts = { e: 0, m: 0, h: 0 };
  const methodCounts = { w: 0, e: 0 };
  const prioCounts = { c: 0, h: 0, n: 0 };
  const domainMap = new Map();
  const highPriorityMissingEmails = [];
  let crucialCount = 0;
  let explicitEmailCount = 0;
  let missingEmailCount = 0;

  for (let idx = 0; idx < R.length; idx += 1) {
    const row = R[idx];
    if (!Array.isArray(row) || row.length !== 11) {
      schemaErrors.push({ index: idx, error: 'invalid_row_length', length: row?.length });
      continue;
    }
    const [id, name, cat, risk, url, method, diff, time, email, types, prio] = row;
    const rowRef = `${idx}:${id}`;

    if (typeof id !== 'string' || !ID_RE.test(id)) {
      schemaErrors.push({ ref: rowRef, field: 'id', value: id });
    } else if (seenIds.has(id)) {
      schemaErrors.push({ ref: rowRef, field: 'id', error: 'duplicate_id', value: id });
    } else {
      seenIds.add(id);
    }

    if (typeof name !== 'string' || !name.trim()) {
      schemaErrors.push({ ref: rowRef, field: 'name', value: name });
    } else {
      const lower = name.trim().toLowerCase();
      if (seenNames.has(lower)) {
        schemaErrors.push({ ref: rowRef, field: 'name', error: 'duplicate_name', value: name });
      } else {
        seenNames.add(lower);
      }
    }

    if (typeof cat !== 'string' || !Object.prototype.hasOwnProperty.call(CM, cat)) {
      schemaErrors.push({ ref: rowRef, field: 'cat', value: cat });
    } else {
      categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    }

    if (!VALID_RISK.has(risk)) {
      schemaErrors.push({ ref: rowRef, field: 'risk', value: risk });
    } else {
      riskCounts[risk] += 1;
    }

    let parsedUrl = null;
    try {
      parsedUrl = new URL(url);
      if (parsedUrl.protocol !== 'https:') {
        schemaErrors.push({ ref: rowRef, field: 'url', error: 'non_https', value: url });
      }
    } catch {
      schemaErrors.push({ ref: rowRef, field: 'url', error: 'invalid_url', value: url });
    }

    if (!VALID_METHOD.has(method)) {
      schemaErrors.push({ ref: rowRef, field: 'method', value: method });
    } else {
      methodCounts[method] += 1;
    }

    if (!VALID_DIFF.has(diff)) {
      schemaErrors.push({ ref: rowRef, field: 'diff', value: diff });
    } else {
      diffCounts[diff] += 1;
    }

    if (typeof time !== 'string' || !time.trim()) {
      schemaErrors.push({ ref: rowRef, field: 'time', value: time });
    }

    if (typeof email !== 'string' || (email !== '' && !EMAIL_RE.test(email))) {
      schemaErrors.push({ ref: rowRef, field: 'email', value: email });
    } else if (email === '') {
      missingEmailCount += 1;
      if (prio === 'c' || prio === 'h' || risk === 'h') {
        highPriorityMissingEmails.push({ id, name, cat, risk, prio, url });
      }
    } else {
      explicitEmailCount += 1;
    }

    if (typeof types !== 'string' || !types.trim()) {
      schemaErrors.push({ ref: rowRef, field: 'types', value: types });
    }

    if (!VALID_PRIO.has(prio)) {
      schemaErrors.push({ ref: rowRef, field: 'prio', value: prio });
    } else {
      prioCounts[prio] += 1;
      if (prio === 'c') crucialCount += 1;
    }

    if (parsedUrl) {
      const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
      const list = domainMap.get(host) || [];
      list.push({ id, name });
      domainMap.set(host, list);
    }
  }

  const parentDomains = [...domainMap.entries()]
    .filter(([, brokers]) => brokers.length >= 2)
    .map(([domain, brokers]) => ({ domain, count: brokers.length, brokers }))
    .sort((a, b) => b.count - a.count);

  return {
    generatedAt: new Date().toISOString(),
    schemaErrors,
    summary: {
      total: R.length,
      categoryCounts,
      riskCounts,
      diffCounts,
      methodCounts,
      prioCounts,
      crucialCount,
      explicitEmailCount,
      missingEmailCount,
      highPriorityMissingEmailCount: highPriorityMissingEmails.length,
      parentDomainGroupCount: parentDomains.length,
    },
    highPriorityMissingEmails,
    parentDomains,
  };
}

async function probeUrl(url, timeoutMs) {
  const attempt = async (method) => {
    const res = await fetch(url, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      },
    });
    if (method === 'GET') {
      await res.body?.cancel().catch(() => undefined);
    }
    return res;
  };

  try {
    let res = await attempt('HEAD');
    let methodUsed = 'HEAD';
    if (res.status === 405 || res.status === 403 || res.status === 501) {
      res = await attempt('GET');
      methodUsed = 'GET';
    }
    const status = res.status;
    const finalUrl = res.url || url;
    const redirected = normalizeUrlForCompare(finalUrl) !== normalizeUrlForCompare(url);
    let classification = 'dead';
    if (status >= 200 && status < 300) {
      classification = 'ok';
    } else if (BOT_PROTECTED_STATUSES.has(status)) {
      classification = 'bot_protected';
    }
    return {
      url,
      methodUsed,
      status,
      finalUrl,
      redirected,
      classification,
      error: null,
    };
  } catch (err) {
    return {
      url,
      methodUsed: 'HEAD/GET',
      status: 0,
      finalUrl: null,
      redirected: false,
      classification: 'dead',
      error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    };
  }
}

async function runLiveAudit(concurrency, timeoutMs) {
  const urlBrokers = new Map();
  for (const [id, name, , , url] of R) {
    const list = urlBrokers.get(url) || [];
    list.push({ id, name });
    urlBrokers.set(url, list);
  }
  const uniqueUrls = [...urlBrokers.keys()];
  const results = new Array(uniqueUrls.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < uniqueUrls.length) {
      const idx = cursor;
      cursor += 1;
      const url = uniqueUrls[idx];
      const probe = await probeUrl(url, timeoutMs);
      results[idx] = { ...probe, brokers: urlBrokers.get(url) };
    }
  };

  const poolSize = Math.min(concurrency, uniqueUrls.length);
  await Promise.all(Array.from({ length: poolSize }, () => worker()));

  const ok = results.filter((r) => r.classification === 'ok');
  const botProtected = results.filter((r) => r.classification === 'bot_protected');
  const dead = results.filter((r) => r.classification === 'dead');
  const redirected = results.filter((r) => r.redirected);

  return {
    uniqueUrlsProbed: uniqueUrls.length,
    concurrency: poolSize,
    timeoutMs,
    counts: {
      ok: ok.length,
      bot_protected: botProtected.length,
      dead: dead.length,
      redirected: redirected.length,
    },
    dead,
    redirected,
    botProtected,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const staticReport = runStaticAudit();

  console.log(`Broker dataset audit: ${staticReport.summary.total} rows`);
  console.log(`Schema errors: ${staticReport.schemaErrors.length}`);
  if (staticReport.schemaErrors.length > 0) {
    console.log(staticReport.schemaErrors.slice(0, 20));
  }
  console.log(
    `Crucial: ${staticReport.summary.crucialCount} | Explicit email: ${staticReport.summary.explicitEmailCount} | Missing email: ${staticReport.summary.missingEmailCount} (high-priority/crucial: ${staticReport.summary.highPriorityMissingEmailCount})`,
  );
  console.log(
    `Parent domains (>=2 brokers): ${staticReport.summary.parentDomainGroupCount}`,
  );
  console.log('Categories:', JSON.stringify(staticReport.summary.categoryCounts));

  const report = { ...staticReport };
  if (opts.live) {
    console.log(`Running live probe (concurrency=${opts.concurrency}, timeout=${opts.timeoutMs}ms)...`);
    const liveReport = await runLiveAudit(opts.concurrency, opts.timeoutMs);
    report.live = liveReport;
    console.log(
      `Live URLs probed: ${liveReport.uniqueUrlsProbed} | ok: ${liveReport.counts.ok} | bot_protected: ${liveReport.counts.bot_protected} | dead: ${liveReport.counts.dead} | redirected: ${liveReport.counts.redirected}`,
    );
  }

  if (opts.out) {
    const outPath = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`Wrote audit report to ${outPath}`);
  }

  if (staticReport.schemaErrors.length > 0) {
    process.exitCode = 1;
  }
}

await main();
