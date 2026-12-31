import React, { useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileJson, Upload, Printer, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  buildBackupJson,
  buildTrackerCsv,
  MAX_BACKUP_BYTES,
  parseAndValidateBackupJson,
  triggerFileDownload,
} from '../utils/exportUtils';
import { computeComplianceBuckets } from '../utils/deadlines';
import { computeExposureMetrics } from '../utils/riskScore';
import { requestManagedCleansing, syncSnapshotToCrm } from '../lib/crmClient';

export default function ExportCenter({
  brokers,
  categories,
  progress,
  notes,
  timestamps,
  snapshot,
  hubAuth,
  userData,
  onImportBackup,
  onNotify,
}) {
  const fileInputRef = useRef(null);
  const [crmBusy, setCrmBusy] = useState(null);
  const dateStamp = new Date().toISOString().slice(0, 10);

  const handleSyncToCrm = async () => {
    setCrmBusy('sync');
    const metrics = computeExposureMetrics(brokers, progress);
    const buckets = computeComplianceBuckets(brokers, progress, timestamps);
    const escalations = [...buckets.overdueCcpa, ...buckets.overdueGdpr].slice(0, 50).map((item) => ({
      brokerId: item.broker[0],
      days: item.days,
    }));
    const removed = Object.values(progress).filter((s) => s === 'done').length;
    const pending = Object.values(progress).filter((s) => s === 'pending').length;
    const res = await syncSnapshotToCrm(
      {
        totalBrokers: brokers.length,
        removed,
        pending,
        overdueCount: buckets.overdueCcpa.length + buckets.overdueGdpr.length,
        exposureScore: metrics.remainingRiskScore,
        escalations,
      },
      hubAuth?.csrfToken || '',
    );
    setCrmBusy(null);
    if (!res.ok) {
      onNotify(`Could not sync to AiCRM (${res.error}).`, 'error');
      return;
    }
    onNotify(
      res.data.duplicated
        ? 'AiCRM already has this exact snapshot.'
        : `Synced snapshot to AiCRM (${res.data.snapshotSha256?.slice(0, 10) || 'ok'}).`,
      'success',
    );
  };

  const handleRequestManaged = async () => {
    setCrmBusy('intake');
    const removed = Object.values(progress).filter((s) => s === 'done').length;
    const res = await requestManagedCleansing(
      {
        fullName: userData?.fullName || hubAuth?.profile?.displayName || '',
        email: userData?.email || hubAuth?.user?.email || '',
        phone: userData?.phone || '',
        summary: `Managed removal request from d4t4.win (${removed}/${brokers.length} removed).`,
      },
      hubAuth?.csrfToken || '',
    );
    setCrmBusy(null);
    if (!res.ok) {
      onNotify(`Could not submit managed request (${res.error}).`, 'error');
      return;
    }
    onNotify(
      res.data.duplicated
        ? 'A managed cleansing request was already submitted today.'
        : 'Submitted managed cleansing request to AiCRM.',
      'success',
    );
  };

  const trackedRows = brokers.filter((b) => {
    const st = progress[b[0]];
    return st === 'pending' || st === 'done' || Boolean(notes[b[0]]);
  });

  const handleExportCsv = () => {
    const csv = buildTrackerCsv(brokers, progress, notes, timestamps, categories);
    triggerFileDownload(`d4t4-tracker-${dateStamp}.csv`, csv, 'text/csv;charset=utf-8');
    onNotify(`Exported ${brokers.length} brokers to formula-safe CSV.`, 'success');
  };

  const handleExportJson = () => {
    const json = buildBackupJson(snapshot);
    triggerFileDownload(`d4t4-backup-${dateStamp}.json`, json, 'application/json;charset=utf-8');
    onNotify('Exported portable JSON backup.', 'success');
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      onNotify('Backup file exceeds 512 KB limit.', 'error');
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseAndValidateBackupJson(text);
      if (!parsed.ok) {
        onNotify(`Import rejected: ${parsed.error}`, 'error');
        return;
      }
      onImportBackup(parsed.data);
      onNotify('Imported and validated backup snapshot.', 'success');
    } catch {
      onNotify('Could not read the selected backup file.', 'error');
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-5">
      <div className="glass rounded-2xl p-6 space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-white inline-flex items-center gap-2">
              <Download className="text-blue-400" size={18} />
              Export &amp; Backup Center
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Download a formula-safe CSV tracker, export or restore a validated JSON backup, or print a compliance report.
            </p>
          </div>
          <span className="text-xs text-slate-400">
            {trackedRows.length} tracked entries
          </span>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-4 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 text-xs font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <FileSpreadsheet size={15} />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="px-4 py-2.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-blue-200 text-xs font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <FileJson size={15} />
            Export JSON Backup
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <Upload size={15} />
            Import JSON Backup
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            aria-label="Import JSON backup file"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={handlePrint}
            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <Printer size={15} />
            Print Compliance Report
          </button>
          <button
            type="button"
            disabled={crmBusy !== null || !hubAuth?.authenticated}
            onClick={handleSyncToCrm}
            className="px-4 py-2.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 text-blue-200 text-xs font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={15} />
            {crmBusy === 'sync' ? 'Syncing…' : 'Sync Snapshot to AiCRM'}
          </button>
          <button
            type="button"
            disabled={crmBusy !== null || !hubAuth?.authenticated}
            onClick={handleRequestManaged}
            className="px-4 py-2.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-purple-200 text-xs font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            <ShieldCheck size={15} />
            {crmBusy === 'intake' ? 'Submitting…' : 'Request Managed Cleansing'}
          </button>
        </div>
      </div>

      {/* Print-only compliance summary table */}
      <div className="print-only">
        <h1 style={{ fontSize: '18pt', fontWeight: 700, marginBottom: '4pt' }}>
          d4t4.win — Compliance Audit Report
        </h1>
        <p style={{ fontSize: '10pt', marginBottom: '12pt' }}>
          Generated {dateStamp} · {brokers.length} brokers in catalog · {trackedRows.length} tracked records
        </p>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9pt' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #000', padding: '4px' }}>Broker</th>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #000', padding: '4px' }}>Status</th>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #000', padding: '4px' }}>Requested</th>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #000', padding: '4px' }}>Completed</th>
              <th style={{ textAlign: 'left', borderBottom: '1px solid #000', padding: '4px' }}>Notes</th>
            </tr>
          </thead>
          <tbody>
            {trackedRows.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ padding: '6px' }}>No pending or completed broker records yet.</td>
              </tr>
            ) : (
              trackedRows.map((b) => {
                const id = b[0];
                const ts = timestamps?.[id] || {};
                const st = progress[id] || 'notstarted';
                return (
                  <tr key={id}>
                    <td style={{ borderBottom: '1px solid #ccc', padding: '4px' }}>{b[1]}</td>
                    <td style={{ borderBottom: '1px solid #ccc', padding: '4px' }}>{st}</td>
                    <td style={{ borderBottom: '1px solid #ccc', padding: '4px' }}>{ts.requestedAt ? ts.requestedAt.slice(0, 10) : '—'}</td>
                    <td style={{ borderBottom: '1px solid #ccc', padding: '4px' }}>{ts.completedAt ? ts.completedAt.slice(0, 10) : '—'}</td>
                    <td style={{ borderBottom: '1px solid #ccc', padding: '4px' }}>{notes[id] || ''}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
