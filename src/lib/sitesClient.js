export async function fetchSiteAccess() {
  try {
    const res = await fetch('/api/sites/access', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (res.status === 401) {
      return { ok: false, unauthorized: true, canOpenCrmWorkspace: false, sites: [] };
    }
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, unauthorized: false, canOpenCrmWorkspace: false, sites: [] };
    }
    return {
      ok: true,
      canOpenCrmWorkspace: Boolean(data.canOpenCrmWorkspace),
      crmWorkspaceUrl: typeof data.crmWorkspaceUrl === 'string'
        ? data.crmWorkspaceUrl
        : 'https://aicrm.win/sites/d4t4',
      sites: Array.isArray(data.sites) ? data.sites : [],
    };
  } catch (err) {
    return {
      ok: false,
      unauthorized: false,
      canOpenCrmWorkspace: false,
      sites: [],
      error: err instanceof Error ? err.message : 'network_error',
    };
  }
}
