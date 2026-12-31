import React, { useState } from 'react';
import { ExternalLink, Mail, ChevronDown, ChevronUp, StickyNote, X, RefreshCw, Check, Layers, Clock, ShieldCheck } from 'lucide-react';
import { daysSince } from '../utils/deadlines';

const VERIFIED_STATE_BADGE = {
  verified_removed: {
    label: 'Verified · DMARC',
    cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-500/35 hover:bg-emerald-500/30',
  },
  awaiting_confirmation: {
    label: 'Awaiting Confirm',
    cls: 'bg-blue-500/15 text-blue-200 border-blue-500/30 hover:bg-blue-500/25',
  },
  manual_review: {
    label: 'Manual Review',
    cls: 'bg-amber-500/20 text-amber-200 border-amber-500/35 hover:bg-amber-500/30',
  },
  escalated: {
    label: 'Escalated',
    cls: 'bg-rose-500/20 text-rose-200 border-rose-500/35 hover:bg-rose-500/30',
  },
  blocked_manual: {
    label: 'Bounced/Manual',
    cls: 'bg-rose-500/15 text-rose-200 border-rose-500/30 hover:bg-rose-500/25',
  },
  verification_due: {
    label: 'Re-Check Due',
    cls: 'bg-purple-500/20 text-purple-200 border-purple-500/35 hover:bg-purple-500/30',
  },
  pending_statutory: {
    label: 'Pending Verified',
    cls: 'bg-cyan-500/15 text-cyan-200 border-cyan-500/30 hover:bg-cyan-500/25',
  },
  relisted: {
    label: 'Relisted',
    cls: 'bg-rose-500/20 text-rose-200 border-rose-500/35 hover:bg-rose-500/30',
  },
  queued: {
    label: 'Queued',
    cls: 'bg-slate-500/15 text-slate-200 border-white/20 hover:bg-white/10',
  },
  dispatched: {
    label: 'Dispatched',
    cls: 'bg-blue-500/15 text-blue-200 border-blue-500/30 hover:bg-blue-500/25',
  },
};

const safeOptOutUrl = (raw) => {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
};

const BrokerCard = ({
  broker,
  status = 'notstarted',
  note = '',
  network = null,
  health = null,
  requestRecord = null,
  timestampEntry = null,
  selected = false,
  onToggleSelect,
  onSimulate,
  onEscalate,
  onOpenReceipts,
  onStatusChange,
  onCascadeStatus,
  onNoteChange
}) => {
  const [id, name, , risk, url, method, diff, time, email, types, priority] = broker;
  const optOutUrl = safeOptOutUrl(url);
  const [isExpanded, setIsExpanded] = useState(false);

  const riskBadge = {
    h: { label: 'High Risk', cls: 'bg-rose-500/10 text-rose-300 border-rose-500/20' },
    m: { label: 'Med Risk', cls: 'bg-amber-500/10 text-amber-300 border-amber-500/20' },
    l: { label: 'Low Risk', cls: 'bg-slate-500/10 text-slate-300 border-white/10' },
  }[risk] || { label: 'Med Risk', cls: 'bg-slate-500/10 text-slate-300 border-white/10' };

  const difficultyStyles = {
    e: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20',
    m: 'bg-amber-500/10 text-amber-300 border-amber-500/20',
    h: 'bg-rose-500/10 text-rose-300 border-rose-500/20'
  }[diff] || 'bg-slate-500/10 text-slate-300 border-slate-500/20';

  const statusColors = {
    done: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
    pending: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
    notstarted: 'text-slate-400 bg-slate-500/10 border-white/10'
  };

  const statusLabels = {
    done: 'Removed',
    pending: 'In Progress',
    notstarted: 'Not Started'
  };

  const pendingDays = status === 'pending' ? daysSince(timestampEntry?.requestedAt) : null;
  const completedDays = status === 'done' ? daysSince(timestampEntry?.completedAt) : null;
  const isOverdueCcpa = pendingDays !== null && pendingDays > 45;
  const isOverdueGdpr = pendingDays !== null && pendingDays > 30 && pendingDays <= 45;
  const isRecheckDue = completedDays !== null && completedDays >= 90;

  return (
    <div
      className={`glass glass-card rounded-xl flex flex-col border transition-colors duration-200 ${
        selected
          ? 'border-blue-500/70 bg-blue-500/[0.04]'
          : status === 'done'
            ? 'border-emerald-500/25'
            : 'border-white/10'
      } hover:border-blue-500/40 overflow-hidden`}
    >
      <div className="p-5 flex flex-col gap-3">
        <div className="flex justify-between items-start gap-3">
          {onToggleSelect && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect(id)}
              aria-label={`Select ${name}`}
              className="mt-1 w-4 h-4 accent-blue-600 rounded cursor-pointer shrink-0"
            />
          )}
          <div className="flex-1 min-w-0">
            <h3 className="text-base font-bold text-white truncate mb-1">{name}</h3>
            <div className="flex flex-wrap gap-2 items-center">
              <span className="text-[11px] font-medium text-slate-400">{time}</span>
              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none uppercase border ${riskBadge.cls}`}>
                {riskBadge.label}
              </span>
              {priority === 'c' && (
                <span className="text-[10px] font-semibold bg-rose-500/20 text-rose-300 border border-rose-500/30 px-1.5 py-0.5 rounded leading-none uppercase">
                  Crucial
                </span>
              )}
              {priority === 'h' && (
                <span className="text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30 px-1.5 py-0.5 rounded leading-none uppercase">
                  High
                </span>
              )}
              {network && network.count >= 2 && (
                <span
                  title={network.note}
                  className="text-[10px] font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/25 px-1.5 py-0.5 rounded leading-none inline-flex items-center gap-1"
                >
                  <Layers size={10} />
                  {network.name} · {network.count}
                </span>
              )}
              {health?.s === 'verified_live' && (
                <span
                  title={`HTTP ${health.code || 200} live opt-out portal`}
                  className="text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 px-1.5 py-0.5 rounded leading-none uppercase"
                >
                  Live
                </span>
              )}
              {health?.s === 'bot_protected_live' && (
                <span
                  title={`WAF/bot-protected live site (HTTP ${health.code})`}
                  className="text-[10px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/25 px-1.5 py-0.5 rounded leading-none uppercase"
                >
                  WAF Live
                </span>
              )}
              {(health?.s === 'dead_http' || health?.s === 'dns_or_tls_dead' || health?.s === 'timeout' || health?.s === 'ssrf_blocked') && (
                <span
                  title={`Last verification check: ${health.s}${health.code ? ` (HTTP ${health.code})` : ''}`}
                  className="text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/25 px-1.5 py-0.5 rounded leading-none uppercase"
                >
                  Check Portal
                </span>
              )}
              {health?.mx === true && (
                <span
                  title="Privacy email domain has valid MX records"
                  className="text-[10px] font-semibold bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 px-1.5 py-0.5 rounded leading-none uppercase"
                >
                  MX OK
                </span>
              )}
              {requestRecord?.state && VERIFIED_STATE_BADGE[requestRecord.state] && (
                <button
                  type="button"
                  onClick={() => onOpenReceipts?.(requestRecord)}
                  title="Open verification receipts and review history"
                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded leading-none uppercase border inline-flex items-center gap-1 transition-colors ${VERIFIED_STATE_BADGE[requestRecord.state].cls}`}
                >
                  <ShieldCheck size={10} />
                  {VERIFIED_STATE_BADGE[requestRecord.state].label}
                </button>
              )}
            </div>
          </div>
          <div className={`px-2 py-1 rounded text-[10px] font-semibold border uppercase tracking-wider shrink-0 ${difficultyStyles}`}>
            {diff === 'h' ? 'Hard' : diff === 'm' ? 'Medium' : 'Easy'}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 mt-1">
          <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${statusColors[status]}`}>
            <div
              className={`w-1.5 h-1.5 rounded-full ${
                status === 'done' ? 'bg-emerald-400' : status === 'pending' ? 'bg-amber-400' : 'bg-slate-400'
              }`}
            />
            {statusLabels[status]}
          </div>

          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => onStatusChange(id, 'notstarted')}
              className={`w-7 h-7 rounded-lg flex-center border transition-colors ${
                status === 'notstarted'
                  ? 'bg-slate-800 border-white/25 text-white'
                  : 'bg-transparent border-white/10 text-slate-400 hover:border-white/25 hover:text-white'
              }`}
              title="Mark as not started"
              aria-label={`Mark ${name} as not started`}
            >
              <X size={14} />
            </button>
            <button
              type="button"
              onClick={() => onStatusChange(id, 'pending')}
              className={`w-7 h-7 rounded-lg flex-center border transition-colors ${
                status === 'pending'
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-transparent border-white/10 text-slate-400 hover:border-amber-500/30 hover:text-amber-300'
              }`}
              title="Mark as in progress"
              aria-label={`Mark ${name} as in progress`}
            >
              <RefreshCw size={12} />
            </button>
            <button
              type="button"
              onClick={() => onStatusChange(id, 'done')}
              className={`w-7 h-7 rounded-lg flex-center border transition-colors ${
                status === 'done'
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                  : 'bg-transparent border-white/10 text-slate-400 hover:border-emerald-500/30 hover:text-emerald-300'
              }`}
              title="Mark as removed"
              aria-label={`Mark ${name} as removed`}
            >
              <Check size={14} />
            </button>
          </div>
        </div>
      </div>

      {(pendingDays !== null || completedDays !== null) && (
        <div className="px-5 pb-3">
          <div className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[10px] ${
            isOverdueCcpa
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-200'
              : isOverdueGdpr
                ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                : isRecheckDue
                  ? 'bg-purple-500/15 border-purple-500/30 text-purple-200'
                  : 'bg-white/5 border-white/10 text-slate-400'
          }`}>
            <span className="inline-flex items-center gap-1 font-medium">
              <Clock size={10} />
              {pendingDays !== null && (
                isOverdueCcpa
                  ? `Overdue: ${pendingDays}d (>45d CCPA)`
                  : isOverdueGdpr
                    ? `Overdue: ${pendingDays}d (>30d GDPR)`
                    : `Requested ${pendingDays}d ago`
              )}
              {completedDays !== null && (
                isRecheckDue
                  ? `Re-check due (${completedDays}d)`
                  : `Completed ${completedDays}d ago`
              )}
            </span>
            {(isOverdueCcpa || isOverdueGdpr) && onEscalate && (
              <button
                type="button"
                onClick={() => onEscalate(broker)}
                className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-rose-100 font-semibold transition-colors"
              >
                Escalate
              </button>
            )}
          </div>
        </div>
      )}

      {network && network.count >= 2 && onCascadeStatus && (
        <div className="px-5 pb-3">
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-[10px]">
            <span className="text-blue-200 font-medium truncate" title={network.note}>
              Shared portal ({network.count} sites)
            </span>
            <div className="flex gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onCascadeStatus(network, 'pending')}
                className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 font-semibold transition-colors"
                title={`Mark all ${network.count} brokers in ${network.name} as In Progress`}
              >
                All Pending
              </button>
              <button
                type="button"
                onClick={() => onCascadeStatus(network, 'done')}
                className="px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 font-semibold transition-colors"
                title={`Mark all ${network.count} brokers in ${network.name} as Removed`}
              >
                All Done
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="px-5 pb-4">
        <button
          type="button"
          onClick={() => setIsExpanded(!isExpanded)}
          aria-expanded={isExpanded}
          aria-label={`${isExpanded ? 'Hide' : 'Show'} data collected by ${name}`}
          className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-400 hover:text-slate-200 transition-colors py-2 border-t border-white/10"
        >
          <span>Data Collected</span>
          {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>

        {isExpanded && (
          <div className="py-2.5 flex flex-wrap gap-1.5">
            {types.split(',').map((type, idx) => (
              <span key={idx} className="bg-white/5 text-slate-300 px-2 py-0.5 rounded text-[11px] border border-white/10">
                {type.trim()}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="px-5 pb-4">
        <div className="relative group">
          <StickyNote size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-400 transition-colors" />
          <input
            type="text"
            placeholder="Add a private note..."
            aria-label={`Note for ${name}`}
            className="w-full bg-black/40 border border-white/10 rounded-lg py-2 pl-8 pr-3 text-xs text-slate-200 focus:border-blue-500/60 outline-none transition-colors placeholder:text-slate-500"
            value={note}
            onChange={(e) => onNoteChange(id, e.target.value)}
          />
        </div>
      </div>

      <div className="p-5 pt-0 mt-auto flex gap-2">
        {optOutUrl ? (
          <a
            href={optOutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 bg-white/5 hover:bg-white/10 text-white py-2.5 rounded-lg flex-center gap-2 transition-colors text-xs font-semibold border border-white/10"
          >
            <ExternalLink size={14} />
            Opt-Out Page
          </a>
        ) : (
          <div className="flex-1 bg-slate-900/50 text-slate-400 py-2.5 rounded-lg flex-center gap-2 text-[11px] font-medium border border-white/10">
            Invalid URL
          </div>
        )}

        {method === 'e' || email ? (
          <button
            type="button"
            onClick={() => onSimulate(broker)}
            className="flex-1 bg-blue-600 hover:bg-blue-500 text-white py-2.5 rounded-lg flex-center gap-2 transition-colors text-xs font-semibold"
          >
            <Mail size={14} />
            Draft Email
          </button>
        ) : (
          <div className="flex-1 bg-slate-900/50 text-slate-400 py-2.5 rounded-lg flex-center gap-2 text-[11px] font-medium border border-white/10">
            Web Form Only
          </div>
        )}
      </div>
    </div>
  );
};

export default BrokerCard;
