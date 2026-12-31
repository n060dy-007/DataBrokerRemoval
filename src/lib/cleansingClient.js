export async function fetchCleansingRuns() {
  try {
    const res = await fetch('/api/cleansing/runs', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status, error: data?.error || `http_${res.status}`, runs: [], requests: [] };
    }
    return {
      ok: true,
      runs: Array.isArray(data.runs) ? data.runs : [],
      requests: Array.isArray(data.requests) ? data.requests : [],
    };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'network_error', runs: [], requests: [] };
  }
}

export async function dispatchVerifiedRemoval({ items, templateFramework }, csrfToken) {
  try {
    const res = await fetch('/api/cleansing/runs', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRF-Token': String(csrfToken || ''),
      },
      body: JSON.stringify({ items, templateFramework }),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status, error: data?.error || `http_${res.status}`, skipped: data?.skipped || [] };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'network_error' };
  }
}

export async function fetchVerificationReceipts(requestId = '') {
  try {
    const qs = requestId ? `?requestId=${encodeURIComponent(requestId)}` : '';
    const res = await fetch(`/api/cleansing/receipts${qs}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status, error: data?.error || `http_${res.status}`, receipts: [] };
    }
    return { ok: true, receipts: Array.isArray(data.receipts) ? data.receipts : [] };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'network_error', receipts: [] };
  }
}

export async function submitReceiptReview({ requestId, decision, note = '' }, csrfToken) {
  try {
    const res = await fetch('/api/cleansing/receipts', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRF-Token': String(csrfToken || ''),
      },
      body: JSON.stringify({ requestId, decision, note }),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, status: res.status, error: data?.error || `http_${res.status}` };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'network_error' };
  }
}
