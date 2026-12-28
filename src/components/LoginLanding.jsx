import React from 'react';
import {
  Clock,
  Download,
  ExternalLink,
  FileText,
  KeyRound,
  Layers,
  Lock,
  LogIn,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { AUTH_ERROR_MESSAGES, getHubLoginUrl, getHubRegisterUrl } from '../lib/hubAuthClient.js';

function currentReturnPath() {
  if (typeof window === 'undefined') return '/';
  const params = new URLSearchParams(window.location.search);
  params.delete('auth_error');
  params.delete('logged_out');
  const qs = params.toString();
  return `${window.location.pathname}${qs ? `?${qs}` : ''}`;
}

const OFFERINGS = [
  {
    icon: Shield,
    title: '739-Broker Opt-Out Tracker',
    desc: 'Deep search, status/risk/method filters, sorting, and bulk actions across 13 categories.',
  },
  {
    icon: Layers,
    title: 'Parent-Network Cascades',
    desc: 'Identify 23 shared suppression portals and update sibling listings in one click.',
  },
  {
    icon: FileText,
    title: 'Statutory Legal Templates',
    desc: 'Generate CCPA/CPRA, GDPR Art. 17, US Multi-State, and overdue escalation drafts or .eml files.',
  },
  {
    icon: ShieldCheck,
    title: '19-Portal Universal Opt-Out Hub',
    desc: 'Checklist for state registries, credit freezes, secondary screening bureaus, and ad controls.',
  },
  {
    icon: Clock,
    title: 'Deadlines & Re-Check Alerts',
    desc: 'Track request dates, surface overdue 30/45-day responses, and schedule 90/180-day re-checks.',
  },
  {
    icon: Download,
    title: 'Custom Brokers & Audit Export',
    desc: 'Add custom HTTPS brokers, export formula-safe CSV/JSON backups, or print compliance reports.',
  },
];

export default function LoginLanding({ hubAuth, authError, loggedOut }) {
  const hubBase = (hubAuth?.hubBaseUrl || 'https://auth.aisecurity.win').replace(/\/+$/, '');
  const loginUrl = getHubLoginUrl(currentReturnPath());
  const registerUrl = getHubRegisterUrl(hubBase, hubAuth?.siteSlug || 'd4t4');
  const isUnconfigured = Boolean(hubAuth && !hubAuth.configured);
  const errorMessage = authError
    ? AUTH_ERROR_MESSAGES[authError] || 'Sign-in could not be completed. Please try again.'
    : '';

  return (
    <main className="min-h-[100dvh] bg-[#060606] text-slate-100 font-sans flex items-center justify-center p-6 md:p-10">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <section className="lg:col-span-7 space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-none bg-blue-600 flex-center shrink-0">
              <Shield className="text-white" size={22} />
            </div>
            <div>
              <div className="text-base font-bold tracking-tight text-white">d4t4.win</div>
              <div className="text-xs text-slate-400">Personal Data Broker Removal</div>
            </div>
          </div>

          <div className="space-y-3">
            <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-white leading-tight">
              Systematic privacy opt-outs, backed by statutory deadlines.
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed max-w-xl">
              Track removal requests across 739 data brokers, freeze major credit and screening
              bureaus, draft enforceable CCPA/GDPR emails, and sync encrypted backups through Profile
              Hub. Broker records stay behind authentication.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {OFFERINGS.map((item) => (
              <div
                key={item.title}
                className="p-4 rounded-none bg-white/[0.03] border border-white/10 space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <item.icon size={14} className="text-blue-400 shrink-0" />
                  <span>{item.title}</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-slate-400 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <Lock size={12} className="text-emerald-400" />
              OIDC + PAR + PKCE S256
            </span>
            <span>AES-256-GCM sessions</span>
            <span>Strict CSP &amp; HSTS preload</span>
            <span>Zero client-side broker leak</span>
          </div>
        </section>

        <section className="lg:col-span-5 glass w-full rounded-none border border-white/10 p-8 space-y-6 text-center">
          <div className="space-y-1.5">
            <h2 className="text-xl font-bold tracking-tight text-white">Sign in to continue</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Authentication is required before loading the catalog or accessing local storage.
            </p>
          </div>

          {loggedOut && !errorMessage && (
            <div
              role="status"
              className="p-3.5 rounded-none border border-emerald-500/30 bg-emerald-500/10 text-emerald-200 text-xs font-medium"
            >
              You have been signed out and local session data was cleared.
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="p-3.5 rounded-none border border-rose-500/30 bg-rose-500/10 text-rose-200 text-xs font-medium"
            >
              {errorMessage}
            </div>
          )}

          {isUnconfigured ? (
            <div
              role="alert"
              className="p-3.5 rounded-none border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs font-medium"
            >
              Profile Hub authentication is not configured for this environment. Access is disabled.
            </div>
          ) : (
            <div className="space-y-3">
              <a
                href={loginUrl}
                className="signin-btn w-full px-5 py-3 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <LogIn size={16} />
                <span>Sign In with Profile Hub</span>
              </a>
              <a
                href={registerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full px-5 py-3 rounded-none bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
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
        </section>
      </div>
    </main>
  );
}
