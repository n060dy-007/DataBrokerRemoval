export const DEFAULT_PROFILE_HUB_URL = 'https://profilehub.win';

export async function fetchProfileHubProfile() {
  try {
    const res = await fetch('/api/profile/me', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        status: res.status,
        error: data?.error || `http_${res.status}`,
        configured: false,
        reachable: false,
        links: null,
        userProfile: null,
        siteUserProfile: null,
        siteProfile: null,
      };
    }
    return { ok: true, ...data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'network_error',
      configured: false,
      reachable: false,
      links: null,
      userProfile: null,
      siteUserProfile: null,
      siteProfile: null,
    };
  }
}

export async function saveProfileHubProfile({ userProfile, siteUserProfile }, csrfToken) {
  try {
    const payload = {
      ...(userProfile !== undefined ? { userProfile } : {}),
      ...(siteUserProfile !== undefined ? { siteUserProfile } : {}),
    };
    const res = await fetch('/api/profile/me', {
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
      return { ok: false, status: res.status, error: data?.error || `http_${res.status}` };
    }
    return { ok: true, ...data };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'network_error' };
  }
}

export async function syncD4t4SiteProfile(csrfToken) {
  try {
    const res = await fetch('/api/profile/site', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'X-CSRF-Token': String(csrfToken || ''),
      },
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status, error: data?.error || `http_${res.status}` };
    }
    return { ok: true, ...data };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'network_error' };
  }
}
