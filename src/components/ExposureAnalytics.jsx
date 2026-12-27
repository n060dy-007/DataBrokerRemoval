import React, { useMemo } from 'react';
import { Activity, ChevronRight } from 'lucide-react';
import { computeCategoryBreakdown, computeExposureMetrics } from '../utils/riskScore';

export default function ExposureAnalytics({
  brokers,
  categories,
  progress,
  onSelectCategory,
}) {
  const metrics = useMemo(
    () => computeExposureMetrics(brokers, progress),
    [brokers, progress],
  );
  const breakdown = useMemo(
    () => computeCategoryBreakdown(brokers, progress, categories),
    [brokers, progress, categories],
  );

  const scoreTone = metrics.remainingRiskScore >= 80
    ? 'text-rose-400 bg-rose-500/15 border-rose-500/30'
    : metrics.remainingRiskScore >= 50
      ? 'text-amber-300 bg-amber-500/15 border-amber-500/30'
      : metrics.remainingRiskScore >= 20
        ? 'text-blue-300 bg-blue-500/15 border-blue-500/30'
        : 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30';

  return (
    <div className="glass p-6 rounded-2xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-bold text-white inline-flex items-center gap-2">
            <Activity className="text-blue-400" size={16} />
            Exposure Risk Score &amp; Category Breakdown
          </h2>
          <p className="text-xs text-slate-400">
            Weighted by broker risk (High = 3, Medium = 2, Low = 1) plus priority bonus (Crucial +2, High +1).
            {metrics.highRiskRemaining > 0 ? ` ${metrics.highRiskRemaining} high-risk brokers remaining.` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <div className="text-right">
            <div className="text-2xl font-bold text-white leading-none">
              {metrics.remainingRiskScore}<span className="text-sm text-slate-400">/100</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1">
              {metrics.exposureReductionPct}% risk reduced
            </div>
          </div>
          <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold uppercase tracking-wider ${scoreTone}`}>
            {metrics.riskLabel}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {breakdown.map((cat) => (
          <button
            key={cat.code}
            type="button"
            onClick={() => onSelectCategory(cat.code)}
            className="text-left p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-blue-500/40 transition-colors space-y-2 group"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-200 truncate">{cat.label}</span>
              <span className="text-slate-400 inline-flex items-center gap-1 shrink-0">
                {cat.removed}/{cat.total}
                <ChevronRight size={12} className="opacity-50 group-hover:opacity-100" />
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all duration-300"
                style={{ width: `${cat.pct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-400">
              <span>{cat.pct}% removed</span>
              {cat.pending > 0 && <span className="text-amber-300">{cat.pending} pending</span>}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
