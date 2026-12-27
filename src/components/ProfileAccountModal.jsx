import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  History,
  KeyRound,
  LogIn,
  LogOut,
  RotateCcw,
  Shield,
  Upload,
  X,
} from 'lucide-react';
import {
  fetchSyncedVaultConfig,
  getHubLoginUrl,
  restoreSyncedVaultConfig,
  saveSyncedVaultConfig,
  signOutFromHub,
} from '../lib/hubAuthClient.js';

const AUTH_ERROR_MESSAGES = {
  denied: 'Sign-in was canceled at Profile Hub.',
  missing_state: 'Sign-in session expired before returning. Please try again.',
  invalid_state: 'Sign-in verification failed. Please start again.',
  token_exchange_failed: 'Could not complete sign-in with Profile Hub. Please try again.',
  missing_tokens: 'Profile Hub did not return required session tokens.',
  verification_failed: 'Could not verify your Profile Hub session.',
  invalid_id_token: 'Profile Hub identity signature check failed.',
  unconfigured: 'Profile Hub login is not configured on this environment.',
};

function initialsFor(auth) {
  const src =
    auth?.profile?.displayName || auth?.profile?.username || auth?.user?.email || 'U';
  const parts = src.trim().split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function formatTimestamp(ts) {
  if (!ts || !Number.isFinite(Number(ts))) return '';
  try {
    const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
    return new Date(ms).toLocaleString();
  } catch (err) {
    return err ? '' : '';
  }
}

export default function ProfileAccountModal({
  open,
  onClose,
  hubAuth,
  authError,
  onGetVaultSnapshot,
  onApplySyncedVault,
}) {
  const [syncState, setSyncState] = useState({
    loading: false,
    saving: false,
    version: 0,
    sha256: null,
    updatedAt: null,
    settings: null,
    archives: [],
    statusText: '',
    errorText: '',
  });
  const [signingOut, setSigningOut] = useState(false);

  const isAuthenticated = Boolean(hubAuth?.authenticated);
  const canSyncCloud = Boolean(isAuthenticated && hubAuth?.via === 'hub_session');

  const loadConfig = useCallback(async () => {
    if (!canSyncCloud) return;
    setSyncState((prev) => ({ ...prev, loading: true, errorText: '', statusText: '' }));
    const res = await fetchSyncedVaultConfig();
    if (!res.ok) {
      setSyncState((prev) => ({
        ...prev,
        loading: false,
        errorText: `Could not load synced vault (${res.error}).`,
      }));
      return;
    }
    setSyncState((prev) => ({
      ...prev,
      loading: false,
      version: Number(res.version || 0),
      sha256: res.sha256 || null,
      updatedAt: res.updatedAt || null,
      settings: res.settings || {},
      archives: Array.isArray(res.archives) ? res.archives : [],
    }));
  }, [canSyncCloud]);

  useEffect(() => {
    if (!open) return undefined;
    if (canSyncCloud) {
      loadConfig();
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, canSyncCloud, loadConfig, onClose]);

  if (!open) return null;

  const hubBase = (hubAuth?.hubBaseUrl || 'https://auth.aisecurity.win').replace(/\/+$/, '');
  const returnPath =
    typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}`
      : '/';
  const loginUrl = getHubLoginUrl(returnPath);
  const errorMessage = authError
    ? AUTH_ERROR_MESSAGES[authError] || 'Sign-in could not be completed. Please try again.'
    : '';

  const handleSaveVault = async () => {
    if (!canSyncCloud) return;
    const snapshot = onGetVaultSnapshot ? onGetVaultSnapshot() : {};
    setSyncState((prev) => ({ ...prev, saving: true, errorText: '', statusText: '' }));
    const res = await saveSyncedVaultConfig({
      settings: snapshot,
      expectedVersion: syncState.version,
      changeSummary: 'Saved encrypted d4t4.win removal vault backup',
      csrfToken: hubAuth?.csrfToken || '',
    });
    if (!res.ok) {
      setSyncState((prev) => ({
        ...prev,
        saving: false,
        errorText:
          res.error === 'version_conflict'
            ? `Version conflict (cloud is v${res.currentVersion}). Reload and try again.`
            : `Could not save vault (${res.error}).`,
      }));
      return;
    }
    setSyncState((prev) => ({
      ...prev,
      saving: false,
      version: Number(res.version || prev.version + 1),
      sha256: res.sha256 || null,
      updatedAt: res.updatedAt || null,
      settings: res.settings || snapshot,
      statusText: `Saved encrypted Profile Hub snapshot v${res.version}.`,
    }));
    await loadConfig();
  };

  const handleLoadVault = () => {
    if (!syncState.settings || !onApplySyncedVault) return;
    onApplySyncedVault(syncState.settings);
    setSyncState((prev) => ({
      ...prev,
      statusText: `Loaded synced vault snapshot v${prev.version}.`,
      errorText: '',
    }));
  };

  const handleRestoreVersion = async (targetVersion) => {
    setSyncState((prev) => ({ ...prev, saving: true, errorText: '', statusText: '' }));
    const res = await restoreSyncedVaultConfig({
      targetVersion,
      expectedVersion: syncState.version,
      csrfToken: hubAuth?.csrfToken || '',
    });
    if (!res.ok) {
      setSyncState((prev) => ({
        ...prev,
        saving: false,
        errorText: `Could not restore v${targetVersion} (${res.error}).`,
      }));
      return;
    }
    if (res.settings && onApplySyncedVault) {
      onApplySyncedVault(res.settings);
    }
    setSyncState((prev) => ({
      ...prev,
      saving: false,
      version: Number(res.version || prev.version + 1),
      sha256: res.sha256 || null,
      updatedAt: res.updatedAt || null,
      settings: res.settings || {},
      statusText: `Restored v${targetVersion} as v${res.version}.`,
    }));
    await loadConfig();
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    const res = await signOutFromHub(hubAuth?.csrfToken || '');
    if (!res.ok) {
      setSigningOut(false);
      setSyncState((prev) => ({
        ...prev,
        errorText: `Sign out failed (${res.error}). Reload the page and try again.`,
      }));
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/85"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="d4t4-profile-modal-title"
        className="glass w-full max-w-2xl max-h-[90vh] rounded-3xl border border-white/10 bg-[#0b0d12] text-slate-100 flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center shrink-0">
              <Shield className="text-blue-400" size={18} />
            </div>
            <div className="min-w-0">
              <h2 id="d4t4-profile-modal-title" className="text-base font-black uppercase italic tracking-tight text-white truncate">
                Profile Hub · d4t4.win
              </h2>
              <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                auth.aisecurity.win
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile dialog"
            className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-slate-400 hover:text-white shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {errorMessage && (
            <div role="alert" className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs font-semibold">
              {errorMessage}
            </div>
          )}

          {syncState.statusText && (
            <div role="status" className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-200 text-xs font-semibold">
              {syncState.statusText}
            </div>
          )}

          {syncState.errorText && (
            <div role="alert" className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs font-semibold">
              {syncState.errorText}
            </div>
          )}

          {!isAuthenticated ? (
            <div className="space-y-5">
              <div className="p-5 rounded-2xl bg-white/5 border border-white/10 space-y-2">
                <h3 className="text-sm font-black uppercase tracking-tight text-white">
                  Sign in with Profile Hub
                </h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Back up and sync your data-broker removal progress, notes, activity log, and
                  identity vault across devices with encrypted storage on auth.aisecurity.win,
                  protected by Passkeys, TOTP 2FA, and Cloudflare Zero Trust.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <a
                  href={loginUrl}
                  className="px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black uppercase tracking-widest inline-flex items-center gap-2 transition-colors"
                >
                  <LogIn size={15} />
                  <span>Sign In with Profile Hub</span>
                </a>
                <a
                  href={`${hubBase}/register`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-5 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-black uppercase tracking-widest inline-flex items-center gap-2 transition-colors"
                >
                  <KeyRound size={15} />
                  <span>Create Account</span>
                  <ExternalLink size={13} />
                </a>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  {hubAuth.profile?.avatarUrl ? (
                    <img
                      src={hubAuth.profile.avatarUrl}
                      alt=""
                      className="w-12 h-12 rounded-xl border border-white/15 object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black text-sm shrink-0">
                      {initialsFor(hubAuth)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-black text-white truncate">
                      {hubAuth.profile?.displayName || hubAuth.user?.email || 'Account'}
                    </div>
                    <div className="text-xs text-slate-400 truncate">
                      {hubAuth.profile?.username ? `@${hubAuth.profile.username} · ` : ''}
                      {hubAuth.user?.email}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                        {hubAuth.via === 'zero_trust' ? 'Cloudflare Zero Trust' : 'Profile Hub SSO'}
                      </span>
                      {hubAuth.mfa && (
                        <span className="px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-blue-300 text-[10px] font-bold uppercase tracking-wider">
                          MFA
                        </span>
                      )}
                      {hubAuth.siteRole && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-bold uppercase tracking-wider">
                          {hubAuth.siteRole}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={handleSignOut}
                  className="px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-black uppercase tracking-widest inline-flex items-center gap-2 transition-colors disabled:opacity-50"
                >
                  <LogOut size={14} />
                  <span>{signingOut ? 'Signing Out...' : 'Sign Out'}</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <a
                  href={`${hubBase}/profile/edit`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                >
                  <span>Edit Profile</span>
                  <ExternalLink size={12} />
                </a>
                <a
                  href={`${hubBase}/settings`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                >
                  <span>Security &amp; Passkeys</span>
                  <ExternalLink size={12} />
                </a>
                <a
                  href={`${hubBase}/settings#zk-vault`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                >
                  <span>Zero-Knowledge Vault</span>
                  <ExternalLink size={12} />
                </a>
              </div>

              {canSyncCloud ? (
                <div className="p-4 rounded-2xl bg-black/40 border border-white/10 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-black uppercase tracking-widest text-white inline-flex items-center gap-2">
                      <CheckCircle2 size={15} className="text-emerald-400" />
                      <span>Encrypted Vault Sync</span>
                    </h3>
                    <span className="text-[11px] font-mono text-slate-400">
                      v{syncState.version}
                      {syncState.sha256 ? ` · ${syncState.sha256.slice(0, 10)}` : ''}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    <button
                      type="button"
                      disabled={syncState.saving || syncState.loading}
                      onClick={handleSaveVault}
                      className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black uppercase tracking-widest inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      <Upload size={14} />
                      <span>{syncState.saving ? 'Saving...' : 'Save Vault to Profile Hub'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!syncState.version || syncState.loading}
                      onClick={handleLoadVault}
                      className="px-4 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 text-xs font-black uppercase tracking-widest inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      <Download size={14} />
                      <span>Load Synced Vault</span>
                    </button>
                  </div>

                  {syncState.archives.length > 0 && (
                    <div className="pt-3 border-t border-white/10 space-y-2">
                      <div className="text-[10px] font-black uppercase tracking-widest text-slate-400 inline-flex items-center gap-1.5">
                        <History size={12} />
                        <span>Archived Versions</span>
                      </div>
                      <ul className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                        {syncState.archives.map((item) => (
                          <li
                            key={item.version}
                            className="p-2.5 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 truncate">
                              <span className="font-mono font-bold text-white">v{item.version}</span>
                              <span className="ml-2 text-slate-400">
                                {item.changeSummary || item.change_summary || item.archiveReason || 'snapshot'}
                              </span>
                              {(item.archivedAt || item.archived_at) && (
                                <span className="hidden sm:inline ml-2 text-[10px] text-slate-500">
                                  {formatTimestamp(item.archivedAt || item.archived_at)}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={syncState.saving}
                              onClick={() => handleRestoreVersion(item.version)}
                              className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                            >
                              <RotateCcw size={11} />
                              <span>Restore</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-black/40 border border-white/10 text-xs text-slate-400">
                  Signed in via Cloudflare Zero Trust. Encrypted vault backups require a Profile
                  Hub SSO session.
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
