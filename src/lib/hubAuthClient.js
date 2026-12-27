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

const DEFAULT_AUTH_STATE = {
  configured: false,
  authenticated: false,
  via: 'none',
  csrfToken: '',
  hubBaseUrl: 'https://auth.aisecurity.win',
  user: null,
  profile: null,
  siteRole: null,
  siteConfigVersion: 0,
  groups: [],
  mfa: false,
  zeroTrust: null,
};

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

export async function fetchSyncedVaultConfig() {
  const res = await fetch('/api/auth/config', {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });
  const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
  if (!res.ok || !data?.ok) {
    return { ok: false, error: data?.error || `http_${res.status}` };
  }
  return data;
}

export async function saveSyncedVaultConfig({
  settings,
  expectedVersion,
  changeSummary,
  csrfToken,
}) {
  const payload = {
    settings,
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
    ...(changeSummary ? { changeSummary } : {}),
  };
  const res = await fetch('/api/auth/config', {
    method: 'PUT',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-CSRF-Token': String(csrfToken || ''),
    },
    body: JSON.stringify(payload),
  });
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

export async function restoreSyncedVaultConfig({
  targetVersion,
  expectedVersion,
  csrfToken,
}) {
  const res = await fetch('/api/auth/config/restore', {
    method: 'POST',
    credentials: 'same-origin',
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
