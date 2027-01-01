import { normalizeSettings } from './site.js';

export const DEFAULT_PROFILE_HUB_URL = 'https://profilehub.win';
export const DEFAULT_PROFILE_HUB_SITE_SLUG = 'd4t4';
export const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_-]{1,28}[a-z0-9])$/;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_OBJECT_DEPTH = 16;

const D4T4_SITE_DESCRIPTION =
  'Track opt-out progress, statutory removal deadlines, and verified broker replies across 739 data brokers in 13 categories.';
const D4T4_SITE_TAGLINE = 'Sign in to d4t4.win · Data Broker Removal';
const D4T4_SITE_DOMAINS = ['d4t4.win', 'www.d4t4.win', 'databrokerremoval.pages.dev'];
const D4T4_SITE_LINKS = [{ label: 'Website', url: 'https://d4t4.win' }];

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function hasForbiddenPrototypeKeys(value, depth = 0) {
  if (depth > MAX_OBJECT_DEPTH) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (hasForbiddenPrototypeKeys(value[i], depth + 1)) return true;
    }
    return false;
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenPrototypeKeys(value[key], depth + 1)) return true;
  }
  return false;
}

function stableJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
}

function sameStringList(a, b) {
  const left = Array.isArray(a) ? a.map((item) => String(item).trim().toLowerCase()) : [];
  const right = Array.isArray(b) ? b.map((item) => String(item).trim().toLowerCase()) : [];
  if (left.length !== right.length) return false;
  return left.every((val, idx) => val === right[idx]);
}

export function resolveProfileHubUrl(env) {
  const raw = typeof env?.PROFILE_HUB_URL === 'string' ? env.PROFILE_HUB_URL.trim() : '';
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
      }
    } catch (err) {
      void err;
    }
  }
  return DEFAULT_PROFILE_HUB_URL;
}

export function resolveProfileHubSiteSlug(env) {
  const raw = typeof env?.AUTH_HUB_SITE_SLUG === 'string' ? env.AUTH_HUB_SITE_SLUG.trim().toLowerCase() : '';
  return raw && /^[a-z0-9][a-z0-9-]{0,48}$/.test(raw) ? raw : DEFAULT_PROFILE_HUB_SITE_SLUG;
}

export function buildProfileHubLinks(baseUrl, siteSlug, username = null) {
  const cleanBase = String(baseUrl || DEFAULT_PROFILE_HUB_URL).replace(/\/+$/, '');
  const slug = encodeURIComponent(String(siteSlug || DEFAULT_PROFILE_HUB_SITE_SLUG).trim().toLowerCase());
  const rawUser = typeof username === 'string' ? username.trim().toLowerCase() : '';
  const validUser = USERNAME_RE.test(rawUser) ? encodeURIComponent(rawUser) : null;
  return {
    hubHome: cleanBase,
    sitePage: `${cleanBase}/s/${slug}`,
    userPage: validUser ? `${cleanBase}/u/${validUser}` : null,
  };
}

export function buildCanonicalD4t4SiteProfile(existing = null) {
  const hasTheme = isPlainObject(existing?.theme) && Object.keys(existing.theme).length > 0;
  const hasSettings = isPlainObject(existing?.settings) && Object.keys(existing.settings).length > 0;
  return {
    display_name: 'd4t4.win',
    tagline: D4T4_SITE_TAGLINE,
    description: D4T4_SITE_DESCRIPTION,
    domains: [...D4T4_SITE_DOMAINS],
    ...(hasTheme ? { theme: existing.theme } : {}),
    ...(hasSettings ? { settings: existing.settings } : {}),
    links: D4T4_SITE_LINKS.map((l) => ({ ...l })),
    is_public: true,
    is_active: true,
  };
}

function isValidOptionalHttpUrl(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.length > 300) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password;
  } catch (err) {
    return !err;
  }
}

function parseUserProfileSection(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'invalid_user_profile' };
  const displayName = typeof raw.display_name === 'string' ? raw.display_name.trim() : '';
  if (!displayName || displayName.length > 50) {
    return { ok: false, error: 'invalid_display_name' };
  }
  const out = { display_name: displayName };
  if (raw.username !== undefined && raw.username !== null && raw.username !== '') {
    if (typeof raw.username !== 'string') return { ok: false, error: 'invalid_username' };
    const username = raw.username.trim().toLowerCase();
    if (!USERNAME_RE.test(username)) return { ok: false, error: 'invalid_username' };
    out.username = username;
  }
  if (raw.bio !== undefined) {
    if (typeof raw.bio !== 'string' || raw.bio.length > 500) return { ok: false, error: 'invalid_bio' };
    out.bio = raw.bio.trim();
  }
  if (raw.location !== undefined) {
    if (typeof raw.location !== 'string' || raw.location.length > 100) {
      return { ok: false, error: 'invalid_location' };
    }
    out.location = raw.location.trim();
  }
  if (raw.website !== undefined) {
    if (!isValidOptionalHttpUrl(raw.website)) return { ok: false, error: 'invalid_website_url' };
    out.website = raw.website.trim();
  }
  if (raw.is_public !== undefined) {
    if (typeof raw.is_public !== 'boolean') return { ok: false, error: 'invalid_is_public' };
    out.is_public = raw.is_public;
  }
  return { ok: true, value: out };
}

function parseSiteUserProfileSection(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'invalid_site_user_profile' };
  const out = {};
  if (raw.display_name_override !== undefined) {
    if (typeof raw.display_name_override !== 'string' || raw.display_name_override.trim().length > 80) {
      return { ok: false, error: 'invalid_display_name_override' };
    }
    out.display_name_override = raw.display_name_override.trim();
  }
  if (raw.preferences !== undefined) {
    const normalized = normalizeSettings(raw.preferences);
    if (!normalized.ok) return { ok: false, error: normalized.error };
    out.preferences = normalized.settings;
  }
  if (raw.change_summary !== undefined) {
    if (typeof raw.change_summary !== 'string') return { ok: false, error: 'invalid_change_summary' };
    out.change_summary = raw.change_summary.trim().slice(0, 200);
  }
  return { ok: true, value: out };
}

export function validateD4t4ProfilePatch(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'invalid_payload' };
  if (hasForbiddenPrototypeKeys(raw)) return { ok: false, error: 'forbidden_object_key' };

  const value = {};
  if (raw.userProfile !== undefined) {
    const parsed = parseUserProfileSection(raw.userProfile);
    if (!parsed.ok) return parsed;
    value.userProfile = parsed.value;
  }
  if (raw.siteUserProfile !== undefined) {
    const parsed = parseSiteUserProfileSection(raw.siteUserProfile);
    if (!parsed.ok) return parsed;
    value.siteUserProfile = parsed.value;
  }
  if (!value.userProfile && !value.siteUserProfile) {
    return { ok: false, error: 'empty_profile_patch' };
  }
  return { ok: true, value };
}

function isProfileHubBound(env) {
  return Boolean(
    env?.PROFILE_HUB
      && typeof env.PROFILE_HUB.getSiteProfile === 'function'
      && typeof env.PROFILE_HUB.getUserProfile === 'function'
      && typeof env.PROFILE_HUB.getSiteUserProfile === 'function',
  );
}

function sanitizeFallbackUsername(raw) {
  if (typeof raw !== 'string') return undefined;
  const candidate = raw.trim().toLowerCase();
  return USERNAME_RE.test(candidate) ? candidate : undefined;
}

function classifyProfileHubError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  if (/username_taken/i.test(msg)) return { status: 409, error: 'username_taken' };
  if (/version_conflict/i.test(msg)) return { status: 409, error: 'version_conflict' };
  return { status: 502, error: 'profile_hub_unavailable' };
}

export async function loadD4t4ProfileFromProfileHub(env, userId, opts = {}) {
  const hubUrl = resolveProfileHubUrl(env);
  const slug = resolveProfileHubSiteSlug(env);
  const fallbackLinks = buildProfileHubLinks(hubUrl, slug, opts.fallbackUsername);

  if (!isProfileHubBound(env) || !userId) {
    return {
      configured: isProfileHubBound(env),
      reachable: false,
      links: fallbackLinks,
      userProfile: null,
      siteUserProfile: null,
      siteProfile: null,
    };
  }

  try {
    let [userProfile, siteUserProfile, siteProfile] = await Promise.all([
      env.PROFILE_HUB.getUserProfile(userId),
      env.PROFILE_HUB.getSiteUserProfile(slug, userId),
      env.PROFILE_HUB.getSiteProfile(slug),
    ]);

    if (opts.ensureSiteUser && !siteUserProfile && typeof env.PROFILE_HUB.putSiteUserProfile === 'function') {
      const displayName = typeof opts.fallbackDisplayName === 'string'
        ? opts.fallbackDisplayName.trim().slice(0, 80)
        : '';
      siteUserProfile = await env.PROFILE_HUB.putSiteUserProfile(
        slug,
        userId,
        {
          role: typeof opts.siteRole === 'string' && opts.siteRole ? opts.siteRole : 'member',
          ...(displayName ? { display_name_override: displayName } : {}),
          change_summary: 'Initial d4t4.win sign-in',
        },
        { type: 'site', id: slug },
      );
    }

    if (opts.ensureSiteUser && !userProfile && typeof env.PROFILE_HUB.putUserProfile === 'function') {
      const displayName = typeof opts.fallbackDisplayName === 'string'
        ? opts.fallbackDisplayName.trim().slice(0, 50)
        : '';
      if (displayName) {
        const username = sanitizeFallbackUsername(opts.fallbackUsername);
        userProfile = await env.PROFILE_HUB.putUserProfile(userId, {
          ...(username ? { username } : {}),
          display_name: displayName,
          is_public: false,
        });
      }
    }

    const links = buildProfileHubLinks(
      hubUrl,
      slug,
      userProfile?.username ?? opts.fallbackUsername,
    );
    return {
      configured: true,
      reachable: true,
      links,
      userProfile: userProfile ?? null,
      siteUserProfile: siteUserProfile ?? null,
      siteProfile: siteProfile ? { ...siteProfile, settings: {} } : null,
    };
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'profile_hub_load_failed',
      slug,
      error: err instanceof Error ? err.name : 'rpc_error',
    }));
    return {
      configured: true,
      reachable: false,
      links: fallbackLinks,
      userProfile: null,
      siteUserProfile: null,
      siteProfile: null,
    };
  }
}

export async function saveD4t4ProfileToProfileHub(env, userId, patch, opts = {}) {
  if (!isProfileHubBound(env)) {
    return { ok: false, status: 503, error: 'profile_hub_unconfigured' };
  }
  const hubUrl = resolveProfileHubUrl(env);
  const slug = resolveProfileHubSiteSlug(env);

  try {
    let userProfile = await env.PROFILE_HUB.getUserProfile(userId);
    let siteUserProfile = await env.PROFILE_HUB.getSiteUserProfile(slug, userId);

    if (patch.userProfile && typeof env.PROFILE_HUB.putUserProfile === 'function') {
      userProfile = await env.PROFILE_HUB.putUserProfile(userId, patch.userProfile);
    } else if (!userProfile && typeof env.PROFILE_HUB.putUserProfile === 'function') {
      const displayName = (
        patch.siteUserProfile?.display_name_override
        || opts.fallbackDisplayName
        || ''
      ).trim().slice(0, 50);
      if (displayName) {
        const username = sanitizeFallbackUsername(opts.fallbackUsername);
        userProfile = await env.PROFILE_HUB.putUserProfile(userId, {
          ...(username ? { username } : {}),
          display_name: displayName,
          is_public: false,
        });
      }
    }

    if (patch.siteUserProfile && typeof env.PROFILE_HUB.putSiteUserProfile === 'function') {
      const existingPrefs = isPlainObject(siteUserProfile?.preferences) ? siteUserProfile.preferences : {};
      const nextPrefs = patch.siteUserProfile.preferences !== undefined
        ? (opts.mergePreferences
            ? {
                ...existingPrefs,
                ...patch.siteUserProfile.preferences,
                ...(isPlainObject(existingPrefs.userInfo) && isPlainObject(patch.siteUserProfile.preferences.userInfo)
                  ? {
                      userInfo: {
                        ...existingPrefs.userInfo,
                        ...patch.siteUserProfile.preferences.userInfo,
                      },
                    }
                  : {}),
              }
            : patch.siteUserProfile.preferences)
        : existingPrefs;

      siteUserProfile = await env.PROFILE_HUB.putSiteUserProfile(
        slug,
        userId,
        {
          ...(patch.siteUserProfile.display_name_override !== undefined
            ? { display_name_override: patch.siteUserProfile.display_name_override }
            : {}),
          role: typeof opts.siteRole === 'string' && opts.siteRole ? opts.siteRole : (siteUserProfile?.role || 'member'),
          preferences: nextPrefs,
          change_summary: patch.siteUserProfile.change_summary || 'Updated d4t4.win profile on profilehub.win',
        },
        { type: 'user', id: userId },
      );
    }

    const links = buildProfileHubLinks(
      hubUrl,
      slug,
      userProfile?.username ?? opts.fallbackUsername,
    );
    return {
      ok: true,
      links,
      userProfile: userProfile ?? null,
      siteUserProfile: siteUserProfile ?? null,
    };
  } catch (err) {
    const mapped = classifyProfileHubError(err);
    console.warn(JSON.stringify({
      event: 'profile_hub_save_failed',
      slug,
      error: mapped.error,
    }));
    return { ok: false, ...mapped };
  }
}

export async function syncD4t4VaultToProfileHub(env, userId, settings, opts = {}) {
  if (!isProfileHubBound(env) || !userId || !isPlainObject(settings)) {
    return { ok: false, skipped: true };
  }
  const slug = resolveProfileHubSiteSlug(env);
  try {
    const displayName = typeof settings?.userInfo?.fullName === 'string' && settings.userInfo.fullName.trim()
      ? settings.userInfo.fullName.trim()
      : (typeof opts.fallbackDisplayName === 'string' ? opts.fallbackDisplayName.trim() : '');

    if (typeof env.PROFILE_HUB.putSiteUserProfile === 'function') {
      await env.PROFILE_HUB.putSiteUserProfile(
        slug,
        userId,
        {
          ...(displayName ? { display_name_override: displayName.slice(0, 80) } : {}),
          ...(typeof opts.siteRole === 'string' && opts.siteRole ? { role: opts.siteRole } : {}),
          preferences: settings,
          change_summary: (opts.changeSummary || 'Mirrored d4t4.win vault backup').slice(0, 200),
        },
        { type: 'user', id: userId },
      );
    }

    const existingUser = await env.PROFILE_HUB.getUserProfile(userId);
    if (!existingUser && displayName && typeof env.PROFILE_HUB.putUserProfile === 'function') {
      const username = sanitizeFallbackUsername(opts.fallbackUsername);
      await env.PROFILE_HUB.putUserProfile(userId, {
        ...(username ? { username } : {}),
        display_name: displayName.slice(0, 50),
        is_public: false,
      });
    }
    return { ok: true };
  } catch (err) {
    console.warn(JSON.stringify({
      event: 'profile_hub_vault_mirror_failed',
      slug,
      error: err instanceof Error ? err.name : 'rpc_error',
    }));
    return { ok: false, skipped: true };
  }
}

export async function syncD4t4SiteProfileToProfileHub(env, actor, changeSummary = 'Synced from d4t4.win') {
  if (!isProfileHubBound(env) || typeof env.PROFILE_HUB.putSiteProfile !== 'function') {
    return { ok: false, status: 503, error: 'profile_hub_unconfigured' };
  }
  const hubUrl = resolveProfileHubUrl(env);
  const slug = resolveProfileHubSiteSlug(env);
  const links = buildProfileHubLinks(hubUrl, slug);

  try {
    const existing = await env.PROFILE_HUB.getSiteProfile(slug);
    const payload = {
      ...buildCanonicalD4t4SiteProfile(existing),
      change_summary: String(changeSummary || 'Synced from d4t4.win').slice(0, 200),
    };
    const unchanged = Boolean(existing)
      && existing.display_name === payload.display_name
      && existing.tagline === payload.tagline
      && existing.description === payload.description
      && sameStringList(existing.domains, payload.domains)
      && stableJson(existing.links ?? []) === stableJson(payload.links)
      && existing.is_public === payload.is_public
      && existing.is_active === payload.is_active;

    if (unchanged && existing) {
      return { ok: true, synced: false, version: existing.version, links, siteProfile: { ...existing, settings: {} } };
    }

    const saved = await env.PROFILE_HUB.putSiteProfile(slug, payload, actor, 'd4t4.win');
    return { ok: true, synced: true, version: saved.version, links, siteProfile: { ...saved, settings: {} } };
  } catch (err) {
    const mapped = classifyProfileHubError(err);
    console.warn(JSON.stringify({
      event: 'profile_hub_site_sync_failed',
      slug,
      error: mapped.error,
    }));
    return { ok: false, ...mapped };
  }
}
