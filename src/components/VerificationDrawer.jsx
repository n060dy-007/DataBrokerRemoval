import React, { useEffect, useState } from 'react';
import { Check, ShieldCheck, X, AlertCircle, Clock } from 'lucide-react';
import { fetchVerificationReceipts, submitReceiptReview } from '../lib/cleansingClient';

const STATE_LABEL = {
  queued: 'Queued',
  dispatched: 'Dispatched',
  awaiting_confirmation: 'Awaiting Confirm',
  pending_statutory: 'Pending Statutory',
  verification_due: 'Re-Check Due',
  verified_removed: 'Verified · Removed',
  relisted: 'Relisted',
  escalated: 'Escalated',
  blocked_manual: 'Blocked / Manual',
  manual_review: 'Manual Review',
};

export default function VerificationDrawer({
  open,
  requestRecord,
  csrfToken,
  onClose,
  onReviewed,
  onNotify,
}) {
  const [receipts, setReceipts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open || !requestRecord?.id) return undefined;
    let active = true;
    setLoading(true);
    fetchVerificationReceipts(requestRecord.id).then((res) => {
      if (!active) return;
      setReceipts(res.ok ? res.receipts : []);
      setLoading(false);
    });
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, requestRecord?.id, onClose]);

  if (!open || !requestRecord) return null;

  const handleDecision = async (decision) => {
    setBusy(true);
    const res = await submitReceiptReview(
      { requestId: requestRecord.id, decision, note },
      csrfToken,
    );
    setBusy(false);
    if (!res.ok) {
      onNotify?.(`Could not record review (${res.error}).`, 'error');
      return;
    }
    setNote('');
    onNotify?.(`Updated verification state to ${STATE_LABEL[res.data.state] || res.data.state}.`, 'success');
    onReviewed?.(res.data);
    const nextReceipts = await fetchVerificationReceipts(requestRecord.id);
    if (nextReceipts.ok) setReceipts(nextReceipts.receipts);
  };

  return (
    <div
      className="fixed inset-0 z-[115] flex items-center justify-end bg-black/75"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="verification-drawer-title"
        className="w-full max-w-lg h-full bg-[#0b0d12] border-l border-white/10 text-slate-100 flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 id="verification-drawer-title" className="text-base font-bold text-white flex items-center gap-2 truncate">
              <ShieldCheck className="text-emerald-400 shrink-0" size={18} />
              <span>{requestRecord.broker_name}</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              State: <span className="text-blue-300 font-semibold">{STATE_LABEL[requestRecord.state] || requestRecord.state}</span>
              {requestRecord.due_at ? ` · Due ${String(requestRecord.due_at).slice(0, 10)}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close verification drawer"
            className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex-center text-slate-400 hover:text-white shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Verification Receipts ({receipts.length})
            </h3>
            {loading ? (
              <p className="text-xs text-slate-400">Loading receipts...</p>
            ) : receipts.length === 0 ? (
              <div className="p-4 rounded-xl bg-white/[0.03] border border-white/10 text-xs text-slate-400 flex items-center gap-2">
                <Clock size={14} className="shrink-0" />
                <span>No verification receipts recorded yet. Replies to removals@d4t4.win appear here automatically.</span>
              </div>
            ) : (
              <ul className="space-y-3">
                {receipts.map((r) => (
                  <li key={r.id} className="p-4 rounded-xl bg-white/[0.03] border border-white/10 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        {STATE_LABEL[r.classification] || r.classification}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {String(r.created_at || '').slice(0, 19).replace('T', ' ')}
                      </span>
                    </div>
                    <p className="text-slate-300 leading-relaxed">{r.summary}</p>
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold uppercase">
                      {r.auth_spf && (
                        <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300">
                          SPF: {r.auth_spf}
                        </span>
                      )}
                      {r.auth_dkim && (
                        <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300">
                          DKIM: {r.auth_dkim}
                        </span>
                      )}
                      {r.auth_dmarc && (
                        <span className={`px-2 py-0.5 rounded border ${
                          r.auth_dmarc === 'pass'
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                            : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                        }`}>
                          DMARC: {r.auth_dmarc}
                        </span>
                      )}
                    </div>
                    {r.sha256_hash && (
                      <div className="text-[10px] font-mono text-slate-500 break-all">
                        SHA-256: {r.sha256_hash}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="p-4 rounded-xl bg-black/40 border border-white/10 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Record Review Decision
            </h3>
            <input
              type="text"
              placeholder="Optional verification note..."
              aria-label="Verification review note"
              maxLength={400}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDecision('approve_removed')}
                className="py-2 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Check size={14} />
                Confirm Removed
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDecision('needs_action')}
                className="py-2 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <AlertCircle size={14} />
                Needs Action
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDecision('reject_relisted')}
                className="py-2 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-semibold disabled:opacity-50"
              >
                Mark Relisted
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDecision('mark_blocked')}
                className="py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-semibold disabled:opacity-50"
              >
                Blocked / Manual
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
