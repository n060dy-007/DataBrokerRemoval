import {
  createHubAuth,
  findUnknownKeys,
  handleOptionsDisallowed,
  isPlainObject,
} from './hubAuth.js';

const MAX_ACTIVITY_ENTRIES = 100;
const ALLOWED_SETTINGS_KEYS = ['progress', 'notes', 'userInfo', 'activityLog', 'preferences'];
const ALLOWED_USER_INFO_FIELDS = ['fullName', 'email', 'phone', 'address', 'city', 'state'];

export function normalizeSettings(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'invalid_settings' };
  const unknown = findUnknownKeys(raw, ALLOWED_SETTINGS_KEYS);
  if (unknown.length > 0) {
    return { ok: false, error: 'unexpected_settings_fields', fields: unknown };
  }
  const out = {};
  if (raw.progress !== undefined) {
    if (!isPlainObject(raw.progress)) return { ok: false, error: 'invalid_progress' };
    out.progress = raw.progress;
  }
  if (raw.notes !== undefined) {
    if (!isPlainObject(raw.notes)) return { ok: false, error: 'invalid_notes' };
    out.notes = raw.notes;
  }
  if (raw.userInfo !== undefined) {
    if (!isPlainObject(raw.userInfo)) return { ok: false, error: 'invalid_user_info' };
    const info = {};
    for (const field of ALLOWED_USER_INFO_FIELDS) {
      if (raw.userInfo[field] !== undefined) {
        if (typeof raw.userInfo[field] !== 'string') return { ok: false, error: 'invalid_user_info' };
        info[field] = raw.userInfo[field].slice(0, 200);
      }
    }
    out.userInfo = info;
  }
  if (raw.activityLog !== undefined) {
    if (!Array.isArray(raw.activityLog)) return { ok: false, error: 'invalid_activity_log' };
    out.activityLog = raw.activityLog.slice(0, MAX_ACTIVITY_ENTRIES);
  }
  if (raw.preferences !== undefined) {
    if (!isPlainObject(raw.preferences)) return { ok: false, error: 'invalid_preferences' };
    out.preferences = raw.preferences;
  }
  return { ok: true, settings: out };
}

export const auth = createHubAuth({
  siteSlug: 'd4t4',
  cookiePrefix: 'd4t4',
  defaultChangeSummary: 'Saved from d4t4.win',
  normalizeSettings,
});

export { handleOptionsDisallowed };
