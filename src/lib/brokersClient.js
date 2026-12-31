export async function fetchBrokers() {
  try {
    const res = await fetch('/api/brokers', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (res.status === 401) {
      return { ok: false, unauthorized: true, error: 'unauthorized' };
    }
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || !data?.ok) {
      return { ok: false, unauthorized: false, error: data?.error || `http_${res.status}` };
    }
    return {
      ok: true,
      brokers: Array.isArray(data.brokers) ? data.brokers : [],
      categories: data.categories && typeof data.categories === 'object' ? data.categories : {},
      networks: data.networks && typeof data.networks === 'object' ? data.networks : {},
      universalOptOuts: Array.isArray(data.universalOptOuts) ? data.universalOptOuts : [],
      catalogHealth: data.catalogHealth && typeof data.catalogHealth === 'object' ? data.catalogHealth : null,
    };
  } catch (err) {
    return {
      ok: false,
      unauthorized: false,
      error: err instanceof Error ? err.message : 'network_error',
    };
  }
}
