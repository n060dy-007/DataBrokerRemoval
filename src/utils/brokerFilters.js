const PRIORITY_RANK = { c: 0, h: 1, n: 2 };
const RISK_RANK = { h: 0, m: 1, l: 2 };
const DIFF_RANK = { e: 0, m: 1, h: 2 };

export function extractHostname(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function parseTurnaroundHours(timeStr) {
  if (typeof timeStr !== 'string') return 9999;
  const s = timeStr.trim().toLowerCase();
  if (!s) return 9999;
  if (s.includes('instant')) return 0;
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:[–-]\s*\d+(?:\.\d+)?)?\s*(m|min|h|hr|d|day|w|wk|mo)/);
  if (!m) return 9999;
  const value = Number.parseFloat(m[1]);
  const unit = m[2];
  if (!Number.isFinite(value)) return 9999;
  if (unit === 'm' || unit === 'min') return value / 60;
  if (unit === 'h' || unit === 'hr') return value;
  if (unit === 'd' || unit === 'day') return value * 24;
  if (unit === 'w' || unit === 'wk') return value * 168;
  if (unit === 'mo') return value * 720;
  return 9999;
}

export function filterAndSortBrokers(
  brokers,
  progress = {},
  {
    searchTerm = '',
    category = 'ALL',
    difficulty = 'ALL',
    statusFilter = 'ALL',
    riskFilter = 'ALL',
    methodFilter = 'ALL',
    priorityOnly = false,
    sortBy = 'priority',
  } = {},
) {
  const q = searchTerm.trim().toLowerCase();
  return brokers
    .filter((b) => {
      if (q) {
        const nameMatch = b[1].toLowerCase().includes(q);
        const typesMatch = (b[9] || '').toLowerCase().includes(q);
        const hostMatch = extractHostname(b[4]).includes(q);
        if (!nameMatch && !typesMatch && !hostMatch) return false;
      }
      if (category !== 'ALL' && b[2] !== category) return false;
      if (difficulty !== 'ALL' && b[6] !== difficulty) return false;
      if (riskFilter !== 'ALL' && b[3] !== riskFilter) return false;
      if (priorityOnly && b[10] !== 'c') return false;
      if (statusFilter !== 'ALL') {
        const currentStatus = progress[b[0]] || 'notstarted';
        if (currentStatus !== statusFilter) return false;
      }
      if (methodFilter !== 'ALL') {
        const canEmail = b[5] === 'e' || Boolean(b[8]);
        if (methodFilter === 'e' && !canEmail) return false;
        if (methodFilter === 'w' && canEmail) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'name') {
        return a[1].localeCompare(b[1]);
      }
      if (sortBy === 'risk') {
        const rDiff = (RISK_RANK[a[3]] ?? 3) - (RISK_RANK[b[3]] ?? 3);
        if (rDiff !== 0) return rDiff;
        const pDiff = (PRIORITY_RANK[a[10]] ?? 3) - (PRIORITY_RANK[b[10]] ?? 3);
        return pDiff !== 0 ? pDiff : a[1].localeCompare(b[1]);
      }
      if (sortBy === 'difficulty') {
        const dDiff = (DIFF_RANK[a[6]] ?? 3) - (DIFF_RANK[b[6]] ?? 3);
        if (dDiff !== 0) return dDiff;
        const rDiff = (RISK_RANK[a[3]] ?? 3) - (RISK_RANK[b[3]] ?? 3);
        return rDiff !== 0 ? rDiff : a[1].localeCompare(b[1]);
      }
      if (sortBy === 'turnaround') {
        const tDiff = parseTurnaroundHours(a[7]) - parseTurnaroundHours(b[7]);
        return tDiff !== 0 ? tDiff : a[1].localeCompare(b[1]);
      }
      // Default: priority
      const pDiff = (PRIORITY_RANK[a[10]] ?? 3) - (PRIORITY_RANK[b[10]] ?? 3);
      if (pDiff !== 0) return pDiff;
      const rDiff = (RISK_RANK[a[3]] ?? 3) - (RISK_RANK[b[3]] ?? 3);
      return rDiff !== 0 ? rDiff : a[1].localeCompare(b[1]);
    });
}
