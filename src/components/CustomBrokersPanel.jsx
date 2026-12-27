import React, { useState } from 'react';
import { Plus, Trash2, ChevronDown, ChevronUp } from 'lucide-react';
import { isValidEmailOrEmpty, isValidHttpsUrl, MAX_CUSTOM_BROKERS } from '../utils/exportUtils';

export default function CustomBrokersPanel({
  customBrokers = [],
  categories = {},
  onAdd,
  onRemove,
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [email, setEmail] = useState('');
  const [category, setCategory] = useState('P');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (customBrokers.length >= MAX_CUSTOM_BROKERS) {
      setError(`Limit of ${MAX_CUSTOM_BROKERS} custom brokers reached.`);
      return;
    }
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName || trimmedName.length > 120) {
      setError('Enter a broker name (1–120 characters).');
      return;
    }
    if (!isValidHttpsUrl(trimmedUrl)) {
      setError('Enter a valid HTTPS opt-out URL (starting with https://).');
      return;
    }
    if (!isValidEmailOrEmpty(trimmedEmail)) {
      setError('Enter a valid privacy email address or leave it blank.');
      return;
    }
    onAdd({
      name: trimmedName,
      url: trimmedUrl,
      email: trimmedEmail,
      category: category || 'P',
      note: note.trim().slice(0, 500),
    });
    setName('');
    setUrl('');
    setEmail('');
    setNote('');
    setOpen(false);
  };

  return (
    <div className="glass rounded-2xl border border-white/10 p-4 mb-5 space-y-3 no-print">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold text-white uppercase tracking-wider">
            Custom Brokers ({customBrokers.length}/{MAX_CUSTOM_BROKERS})
          </h3>
          <p className="text-[11px] text-slate-400">
            Track additional sites not listed in the built-in catalog. Synced encrypted with Profile Hub.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="px-3.5 py-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-blue-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
        >
          <Plus size={14} />
          <span>Add Custom Broker</span>
          {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>

      {open && (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-white/10">
          {error && (
            <div role="alert" className="md:col-span-2 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs font-medium">
              {error}
            </div>
          )}
          <input
            type="text"
            placeholder="Broker name (required)"
            aria-label="Custom broker name"
            maxLength={120}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
          />
          <input
            type="url"
            placeholder="https://example.com/opt-out (required)"
            aria-label="Custom broker HTTPS opt-out URL"
            maxLength={300}
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
          />
          <input
            type="email"
            placeholder="Privacy email (optional)"
            aria-label="Custom broker privacy email"
            maxLength={200}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
          />
          <select
            aria-label="Custom broker category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-slate-200 outline-none focus:border-blue-500 cursor-pointer"
          >
            {Object.entries(categories).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Short note (optional)"
            aria-label="Custom broker note"
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="md:col-span-2 bg-black/40 border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-blue-500"
          />
          <div className="md:col-span-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => { setOpen(false); setError(''); }}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
            >
              Save Broker
            </button>
          </div>
        </form>
      )}

      {customBrokers.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {customBrokers.map((cb) => (
            <span
              key={cb.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-[11px] text-slate-200"
            >
              <span className="truncate max-w-[160px]">{cb.name}</span>
              <button
                type="button"
                onClick={() => onRemove(cb.id, cb.name)}
                aria-label={`Remove custom broker ${cb.name}`}
                className="text-slate-400 hover:text-rose-300 transition-colors"
              >
                <Trash2 size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
