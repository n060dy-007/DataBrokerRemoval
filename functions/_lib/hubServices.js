const CRM_WORKSPACE_URL = 'https://aicrm.win/sites/d4t4';
const STAFF_ROLES = new Set(['admin', 'editor']);
const ALLOWED_EMAIL_CATEGORIES = new Set(['otp', 'totp', 'transactional', 'notification']);

function isStaffSiteMembership(site) {
  if (!site || typeof site !== 'object') return false;
  const slug = String(site.slug || '').trim().toLowerCase();
  const role = String(site.role || '').trim().toLowerCase();
  if (!STAFF_ROLES.has(role)) return false;
  return slug === 'aicrm' || slug === 'd4t4';
}

export async function getUserSiteMemberships(env, decision) {
  const userId = decision?.user?.id;
  const isAdmin = Boolean(decision?.user?.isAdmin);
  const baseResult = {
    sites: [],
    canOpenCrmWorkspace: isAdmin,
    crmWorkspaceUrl: CRM_WORKSPACE_URL,
  };

  if (!userId || !env?.AUTH_HUB || typeof env.AUTH_HUB.getUserSites !== 'function') {
    return baseResult;
  }

  try {
    const rawSites = await env.AUTH_HUB.getUserSites(userId);
    const sites = Array.isArray(rawSites)
      ? rawSites
          .filter((s) => s && typeof s === 'object' && typeof s.slug === 'string')
          .map((s) => ({
            siteId: typeof s.siteId === 'string' ? s.siteId : '',
            slug: s.slug.trim().toLowerCase(),
            name: typeof s.name === 'string' ? s.name : s.slug,
            role: typeof s.role === 'string' ? s.role.trim().toLowerCase() : 'viewer',
            domains: Array.isArray(s.domains)
              ? s.domains.filter((d) => typeof d === 'string').slice(0, 12)
              : [],
          }))
      : [];

    const canOpenCrmWorkspace = isAdmin || sites.some(isStaffSiteMembership);
    return {
      sites,
      canOpenCrmWorkspace,
      crmWorkspaceUrl: CRM_WORKSPACE_URL,
    };
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'hub_get_user_sites_failed',
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return baseResult;
  }
}

export async function dispatchHubSiteEmail(env, params = {}) {
  const clientId = String(env?.AUTH_HUB_CLIENT_ID || '').trim();
  const clientSecret = String(env?.AUTH_HUB_CLIENT_SECRET || '').trim();
  const siteSlug = String(env?.AUTH_HUB_SITE_SLUG || 'd4t4').trim().toLowerCase();

  if (!env?.AUTH_HUB || typeof env.AUTH_HUB.sendSiteEmail !== 'function' || !clientId || !clientSecret) {
    return { ok: false, error: 'hub_email_unconfigured' };
  }

  const category = ALLOWED_EMAIL_CATEGORIES.has(String(params.category || '').toLowerCase())
    ? String(params.category).toLowerCase()
    : 'transactional';

  try {
    const res = await env.AUTH_HUB.sendSiteEmail({
      siteSlug,
      clientId,
      clientSecret,
      to: String(params.to || '').trim(),
      subject: String(params.subject || '').trim(),
      text: String(params.text || ''),
      ...(params.html ? { html: String(params.html) } : {}),
      fromAddress: String(params.fromAddress || 'privacy@aisecurity.win').trim().toLowerCase(),
      fromName: String(params.fromName || 'd4t4.win Privacy').trim(),
      ...(params.replyTo ? { replyTo: String(params.replyTo).trim().toLowerCase() } : {}),
      category,
      ip: String(params.ip || 'pages').slice(0, 64),
    });

    if (!res?.ok) {
      console.warn(JSON.stringify({
        event: 'hub_site_email_rejected',
        siteSlug,
        error: res?.error || 'unknown_error',
      }));
      return {
        ok: false,
        error: res?.error || 'delivery_failed',
        ...(res?.retryAfterSeconds ? { retryAfterSeconds: res.retryAfterSeconds } : {}),
        ...(res?.message ? { message: res.message } : {}),
      };
    }

    return {
      ok: true,
      siteSlug: res.siteSlug || siteSlug,
      from: res.from || 'privacy@aisecurity.win',
      provider: res.provider || 'profile_hub_jev_email',
    };
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'hub_site_email_failed',
      siteSlug,
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return { ok: false, error: 'delivery_failed' };
  }
}

export async function evaluateHubEmailDecision(env, payload = {}) {
  const clientId = String(env?.AUTH_HUB_CLIENT_ID || '').trim();
  const clientSecret = String(env?.AUTH_HUB_CLIENT_SECRET || '').trim();
  const siteSlug = String(env?.AUTH_HUB_SITE_SLUG || 'd4t4').trim().toLowerCase();

  if (!env?.AUTH_HUB || typeof env.AUTH_HUB.evaluateEmailDecision !== 'function' || !clientId || !clientSecret) {
    return { ok: false, error: 'hub_jev_unconfigured' };
  }

  try {
    return await env.AUTH_HUB.evaluateEmailDecision({
      ...payload,
      siteSlug,
      clientId,
      clientSecret,
    });
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'hub_jev_evaluate_failed',
      siteSlug,
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return { ok: false, error: 'jev_evaluate_failed' };
  }
}

export async function listHubEmailDecisions(env, params = {}) {
  const clientId = String(env?.AUTH_HUB_CLIENT_ID || '').trim();
  const clientSecret = String(env?.AUTH_HUB_CLIENT_SECRET || '').trim();
  const siteSlug = String(env?.AUTH_HUB_SITE_SLUG || 'd4t4').trim().toLowerCase();

  if (!env?.AUTH_HUB || typeof env.AUTH_HUB.listEmailDecisions !== 'function' || !clientId || !clientSecret) {
    return { ok: false, error: 'hub_jev_unconfigured' };
  }

  try {
    return await env.AUTH_HUB.listEmailDecisions({
      ...params,
      siteSlug,
      clientId,
      clientSecret,
    });
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'hub_jev_list_failed',
      siteSlug,
      error: err instanceof Error ? err.name : 'unknown_error',
    }));
    return { ok: false, error: 'jev_list_failed' };
  }
}
