import React from 'react';
import { ExternalLink, KeyRound, LogIn, Shield } from 'lucide-react';
import { AUTH_ERROR_MESSAGES, getHubLoginUrl } from '../lib/hubAuthClient.js';

function currentReturnPath() {
  if (typeof window === 'undefined') return '/';
  const params = new URLSearchParams(window.location.search);
  params.delete('auth_error');
  params.delete('logged_out');
  const qs = params.toString();
  return `${window.location.pathname}${qs ? `?${qs}` : ''}`;
}

export default function LoginLanding({ hubAuth, authError, loggedOut }) {
  const hubBase = (hubAuth?.hubBaseUrl || 'https://auth.aisecurity.win').replace(/\/+$/, '');
  const loginUrl = getHubLoginUrl(currentReturnPath());
  const isUnconfigured = Boolean(hubAuth && !hubAuth.configured);
  const errorMessage = authError
    ? AUTH_ERROR_MESSAGES[authError] || 'Sign-in could not be completed. Please try again.'
    : '';

  return (
    <main className="min-h-screen bg-[#060606] text-slate-100 font-sans flex items-center justify-center p-6">
      <div className="glass w-full max-w-md rounded-2xl border border-white/10 p-8 space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-blue-600 flex-center shrink-0">
            <Shield className="text-white" size={22} />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight text-white">d4t4.win</div>
            <div className="text-xs text-slate-400">Data Broker Removal</div>
          </div>
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl font-bold tracking-tight text-white">Sign in to continue</h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Access to the 679-broker opt-out tracker, CCPA/GDPR email draft generator, and
            encrypted vault sync requires authentication.
          </p>
        </div>

        {loggedOut && !errorMessage && (
          <div
            role="status"
            className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-200 text-xs font-medium"
          >
            You have been signed out.
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs font-medium"
          >
            {errorMessage}
          </div>
        )}

        {isUnconfigured ? (
          <div
            role="alert"
            className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs font-medium"
          >
            Profile Hub authentication is not configured for this environment. Access is disabled.
          </div>
        ) : (
          <div className="space-y-3">
            <a
              href={loginUrl}
              className="w-full px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <LogIn size={16} />
              <span>Sign In with Profile Hub</span>
            </a>
            <a
              href={`${hubBase}/register`}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full px-5 py-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <KeyRound size={15} />
              <span>Create Account</span>
              <ExternalLink size={14} />
            </a>
          </div>
        )}

        <p className="text-xs text-slate-400 leading-relaxed border-t border-white/10 pt-4">
          Protected by Profile Hub SSO (auth.aisecurity.win), Passkeys, TOTP 2FA, and Cloudflare
          Zero Trust.
        </p>
      </div>
    </main>
  );
}
