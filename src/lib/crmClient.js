async function postJson(url, body, csrfToken) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRF-Token': String(csrfToken || ''),
      },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status, error: data?.error || `http_${res.status}` };
    }
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'network_error',
    };
  }
}

export async function fetchCrmStatus() {
  try {
    const res = await fetch('/api/crm/status', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status, error: data?.error || `http_${res.status}` };
    }
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'network_error',
    };
  }
}

export function requestManagedCleansing(payload, csrfToken) {
  return postJson('/api/crm/intake', payload, csrfToken);
}

export function syncSnapshotToCrm(payload, csrfToken) {
  return postJson('/api/crm/sync', payload, csrfToken);
}
