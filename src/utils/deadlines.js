export const DAY_MS = 24 * 60 * 60 * 1000;

export function formatShortDate(iso) {
  if (typeof iso !== 'string' || !iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString();
}

export function daysSince(iso, nowMs = Date.now()) {
  if (typeof iso !== 'string' || !iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((nowMs - ms) / DAY_MS));
}

export function updateTimestampsForStatus(prev, brokerIds, nextStatus, nowIso = new Date().toISOString()) {
  const next = { ...(prev && typeof prev === 'object' ? prev : {}) };
  const ids = Array.isArray(brokerIds) ? brokerIds : [brokerIds];
  for (const id of ids) {
    if (!id) continue;
    if (nextStatus === 'notstarted') {
      delete next[id];
    } else if (nextStatus === 'pending') {
      const existing = next[id] || {};
      next[id] = {
        requestedAt: existing.requestedAt || nowIso,
      };
    } else if (nextStatus === 'done') {
      const existing = next[id] || {};
      next[id] = {
        ...(existing.requestedAt ? { requestedAt: existing.requestedAt } : {}),
        completedAt: nowIso,
      };
    }
  }
  return next;
}

export function computeComplianceBuckets(brokers, progress = {}, timestamps = {}, nowMs = Date.now()) {
  const overdueCcpa = [];
  const overdueGdpr = [];
  const recheck180 = [];
  const recheck90 = [];

  for (const broker of brokers) {
    const id = broker[0];
    const status = progress[id] || 'notstarted';
    const entry = timestamps?.[id];
    if (!entry || typeof entry !== 'object') continue;

    if (status === 'pending' && entry.requestedAt) {
      const days = daysSince(entry.requestedAt, nowMs);
      if (days !== null && days > 45) {
        overdueCcpa.push({ broker, days, requestedAt: entry.requestedAt });
      } else if (days !== null && days > 30) {
        overdueGdpr.push({ broker, days, requestedAt: entry.requestedAt });
      }
    } else if (status === 'done' && entry.completedAt) {
      const days = daysSince(entry.completedAt, nowMs);
      if (days !== null && days >= 180) {
        recheck180.push({ broker, days, completedAt: entry.completedAt });
      } else if (days !== null && days >= 90) {
        recheck90.push({ broker, days, completedAt: entry.completedAt });
      }
    }
  }

  overdueCcpa.sort((a, b) => b.days - a.days);
  overdueGdpr.sort((a, b) => b.days - a.days);
  recheck180.sort((a, b) => b.days - a.days);
  recheck90.sort((a, b) => b.days - a.days);

  return { overdueCcpa, overdueGdpr, recheck180, recheck90 };
}
