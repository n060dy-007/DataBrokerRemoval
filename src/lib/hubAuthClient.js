// GENERATED from login-profile-hub/packages/pages-auth/hubAuthClient.js. Do not edit here; edit the hub copy and run: npm run sites:sync-auth
export const AUTH_ERROR_MESSAGES = {
  denied: 'Sign-in was canceled at Profile Hub.',
  missing_state: 'Sign-in session expired before returning. Please try again.',
  invalid_state: 'Sign-in verification failed. Please start again.',
  token_exchange_failed: 'Could not complete sign-in with Profile Hub. Please try again.',
  missing_tokens: 'Profile Hub did not return required session tokens.',
  verification_failed: 'Could not verify your Profile Hub session.',
  invalid_id_token: 'Profile Hub identity signature check failed.',
  unconfigured: 'Profile Hub login is not configured on this environment.',
};

export function initialsFor(auth) {
  const src =
    auth?.profile?.displayName || auth?.profile?.username || auth?.user?.email || 'U';
  const parts = src.trim().split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

export function formatTimestamp(ts) {
  if (!ts || !Number.isFinite(Number(ts))) return '';
  try {
    const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
    return new Date(ms).toLocaleString();
  } catch (err) {
    return err ? '' : '';
  }
}

export function getHubLoginUrl(nextPath = '/') {
  const safe =
    typeof nextPath === 'string' &&
    nextPath.startsWith('/') &&
    !nextPath.startsWith('//') &&
    !nextPath.startsWith('/\\')
      ? nextPath
      : '/';
  return `/auth/login?next=${encodeURIComponent(safe)}`;
}

export function getHubRegisterUrl(hubBase = 'https://auth.aisecurity.win', siteSlug = '') {
  const base = String(hubBase || 'https://auth.aisecurity.win').replace(/\/+$/, '');
  const slug = String(siteSlug || '').trim().toLowerCase();
  if (slug && /^[a-z0-9][a-z0-9-]{0,48}$/.test(slug)) {
    return `${base}/register?site=${encodeURIComponent(slug)}`;
  }
  return `${base}/register`;
}

export function getProfileHubSiteUrl(profileHubUrl = 'https://profilehub.win', siteSlug = '') {
  const base = String(profileHubUrl || 'https://profilehub.win').replace(/\/+$/, '');
  const slug = String(siteSlug || '').trim().toLowerCase();
  if (slug && /^[a-z0-9][a-z0-9-]{0,48}$/.test(slug)) {
    return `${base}/s/${encodeURIComponent(slug)}`;
  }
  return base;
}

export function getProfileHubUserUrl(profileHubUrl = 'https://profilehub.win', username = '') {
  const base = String(profileHubUrl || 'https://profilehub.win').replace(/\/+$/, '');
  const clean = String(username || '').trim().toLowerCase();
  if (clean && /^[a-z0-9][a-z0-9_-]{1,29}$/.test(clean)) {
    return `${base}/u/${encodeURIComponent(clean)}`;
  }
  return base;
}

export async function fetchSiteProfile(fetchImpl = fetch) {
  try {
    const res = await fetchImpl('/api/auth/site-profile', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.site || null;
  } catch (err) {
    return err ? null : null;
  }
}

const DEFAULT_AUTH_STATE = {
  configured: false,
  siteSlug: '',
  authenticated: false,
  via: 'none',
  csrfToken: '',
  hubBaseUrl: 'https://auth.aisecurity.win',
  profileHubUrl: 'https://profilehub.win',
  siteProfile: null,
  user: null,
  profile: null,
  siteRole: null,
  siteConfigVersion: 0,
  groups: [],
  mfa: false,
  zeroTrust: null,
};

async function configRequest(url, options) {
  const res = await fetch(url, { credentials: 'same-origin', ...options });
  const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
  if (!res.ok || !data?.ok) {
    return {
      ok: false,
      error: data?.error || `http_${res.status}`,
      currentVersion: data?.currentVersion,
    };
  }
  return data;
}

export async function fetchHubAuth() {
  try {
    const res = await fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ...DEFAULT_AUTH_STATE, error: 'status_unavailable' };
    }
    const data = await res.json();
    return {
      ...DEFAULT_AUTH_STATE,
      ...data,
      authenticated: Boolean(data?.authenticated),
      configured: Boolean(data?.configured),
    };
  } catch (err) {
    return {
      ...DEFAULT_AUTH_STATE,
      error: err instanceof Error ? err.message : 'network_error',
    };
  }
}

export function fetchSyncedConfig() {
  return configRequest('/api/auth/config', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
}

export function saveSyncedConfig({ settings, expectedVersion, changeSummary, csrfToken }) {
  const payload = {
    settings,
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
    ...(changeSummary ? { changeSummary } : {}),
  };
  return configRequest('/api/auth/config', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-CSRF-Token': String(csrfToken || ''),
    },
    body: JSON.stringify(payload),
  });
}

export function restoreSyncedConfig({ targetVersion, expectedVersion, csrfToken }) {
  return configRequest('/api/auth/config/restore', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-CSRF-Token': String(csrfToken || ''),
    },
    body: JSON.stringify({
      targetVersion,
      ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
    }),
  });
}

export async function signOutFromHub(csrfToken) {
  const res = await fetch('/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'X-CSRF-Token': String(csrfToken || ''),
    },
  });
  if (!res.ok) {
    return { ok: false, error: `http_${res.status}` };
  }
  const data = await res.json().catch(() => ({ ok: true, logoutUrl: '/' }));
  if (typeof window !== 'undefined') {
    window.location.assign(data?.logoutUrl || '/');
  }
  return { ok: true };
}
