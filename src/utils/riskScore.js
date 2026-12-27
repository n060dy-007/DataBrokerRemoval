const RISK_WEIGHT = { h: 3, m: 2, l: 1 };
const PRIO_BONUS = { c: 2, h: 1, n: 0 };

export function brokerExposureWeight(broker) {
  const risk = RISK_WEIGHT[broker?.[3]] ?? 2;
  const bonus = PRIO_BONUS[broker?.[10]] ?? 0;
  return risk + bonus;
}

export function computeExposureMetrics(brokers, progress = {}) {
  let totalWeight = 0;
  let removedWeight = 0;
  let pendingWeight = 0;
  let highRiskRemaining = 0;

  for (const broker of brokers) {
    const w = brokerExposureWeight(broker);
    const st = progress[broker[0]] || 'notstarted';
    totalWeight += w;
    if (st === 'done') {
      removedWeight += w;
    } else {
      if (st === 'pending') pendingWeight += w;
      if (broker[3] === 'h') highRiskRemaining += 1;
    }
  }

  const remainingWeight = Math.max(0, totalWeight - removedWeight);
  const exposureReductionPct = totalWeight > 0 ? Math.round((removedWeight / totalWeight) * 100) : 0;
  const remainingRiskScore = totalWeight > 0 ? Math.max(0, 100 - exposureReductionPct) : 0;

  let riskLabel = 'Minimal';
  if (remainingRiskScore >= 80) riskLabel = 'Critical';
  else if (remainingRiskScore >= 50) riskLabel = 'Elevated';
  else if (remainingRiskScore >= 20) riskLabel = 'Moderate';
  else if (remainingRiskScore > 0) riskLabel = 'Low';

  return {
    totalWeight,
    removedWeight,
    pendingWeight,
    remainingWeight,
    exposureReductionPct,
    remainingRiskScore,
    riskLabel,
    highRiskRemaining,
  };
}

export function computeCategoryBreakdown(brokers, progress = {}, categories = {}) {
  const buckets = new Map();
  for (const broker of brokers) {
    const code = broker[2] || 'OTHER';
    const entry = buckets.get(code) || {
      code,
      label: categories[code] || code,
      total: 0,
      removed: 0,
      pending: 0,
    };
    entry.total += 1;
    const st = progress[broker[0]] || 'notstarted';
    if (st === 'done') entry.removed += 1;
    else if (st === 'pending') entry.pending += 1;
    buckets.set(code, entry);
  }

  return [...buckets.values()]
    .map((entry) => ({
      ...entry,
      pct: entry.total > 0 ? Math.round((entry.removed / entry.total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
}
