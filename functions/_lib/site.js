import {
  createHubAuth,
  findUnknownKeys,
  handleOptionsDisallowed,
  isPlainObject,
} from './hubAuth.js';

const MAX_ACTIVITY_ENTRIES = 100;
const MAX_BROKER_ENTRIES = 1500;
const MAX_PREFERENCE_ENTRIES = 50;
const MAX_UNIVERSAL_ENTRIES = 50;
const MAX_CUSTOM_BROKERS = 50;
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CUSTOM_ID_RE = /^custom_[A-Za-z0-9_-]{1,48}$/;
const EMAIL_RE = /^[^\s@?&<>'"]+@[^\s@?&<>'"]+\.[^\s@?&<>'"]+$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const ALLOWED_PROGRESS_STATUSES = new Set(['notstarted', 'pending', 'done']);
const ALLOWED_TIMESTAMP_FIELDS = ['requestedAt', 'completedAt'];
const ALLOWED_CUSTOM_BROKER_FIELDS = ['id', 'name', 'url', 'email', 'category', 'note'];
const ALLOWED_SETTINGS_KEYS = [
  'progress',
  'notes',
  'userInfo',
  'activityLog',
  'preferences',
  'universalOptOuts',
  'timestamps',
  'customBrokers',
];
const ALLOWED_USER_INFO_FIELDS = [
  'fullName',
  'email',
  'phone',
  'address',
  'city',
  'state',
  'aliases',
  'previousAddresses',
];
const USER_INFO_LIMITS = {
  fullName: 200,
  email: 200,
  phone: 200,
  address: 200,
  city: 200,
  state: 200,
  aliases: 200,
  previousAddresses: 400,
};
const ALLOWED_ACTIVITY_FIELDS = ['id', 'timestamp', 'broker', 'action', 'details'];
const ACTIVITY_STRING_LIMITS = {
  id: 64,
  timestamp: 64,
  broker: 120,
  action: 80,
  details: 300,
};

export function normalizeSettings(raw) {
  if (!isPlainObject(raw)) return { ok: false, error: 'invalid_settings' };
  const unknown = findUnknownKeys(raw, ALLOWED_SETTINGS_KEYS);
  if (unknown.length > 0) {
    return { ok: false, error: 'unexpected_settings_fields', fields: unknown };
  }
  const out = {};
  if (raw.progress !== undefined) {
    if (!isPlainObject(raw.progress)) return { ok: false, error: 'invalid_progress' };
    const entries = Object.entries(raw.progress);
    if (entries.length > MAX_BROKER_ENTRIES) return { ok: false, error: 'invalid_progress' };
    const progress = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k) || typeof v !== 'string' || !ALLOWED_PROGRESS_STATUSES.has(v)) {
        return { ok: false, error: 'invalid_progress' };
      }
      progress[k] = v;
    }
    out.progress = progress;
  }
  if (raw.notes !== undefined) {
    if (!isPlainObject(raw.notes)) return { ok: false, error: 'invalid_notes' };
    const entries = Object.entries(raw.notes);
    if (entries.length > MAX_BROKER_ENTRIES) return { ok: false, error: 'invalid_notes' };
    const notes = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k) || typeof v !== 'string') {
        return { ok: false, error: 'invalid_notes' };
      }
      notes[k] = v.slice(0, 1000);
    }
    out.notes = notes;
  }
  if (raw.userInfo !== undefined) {
    if (!isPlainObject(raw.userInfo)) return { ok: false, error: 'invalid_user_info' };
    if (findUnknownKeys(raw.userInfo, ALLOWED_USER_INFO_FIELDS).length > 0) {
      return { ok: false, error: 'invalid_user_info' };
    }
    const info = {};
    for (const field of ALLOWED_USER_INFO_FIELDS) {
      if (raw.userInfo[field] !== undefined) {
        if (typeof raw.userInfo[field] !== 'string') return { ok: false, error: 'invalid_user_info' };
        info[field] = raw.userInfo[field].slice(0, USER_INFO_LIMITS[field] || 200);
      }
    }
    out.userInfo = info;
  }
  if (raw.activityLog !== undefined) {
    if (!Array.isArray(raw.activityLog)) return { ok: false, error: 'invalid_activity_log' };
    const sanitizedLog = [];
    for (const item of raw.activityLog.slice(0, MAX_ACTIVITY_ENTRIES)) {
      if (!isPlainObject(item)) return { ok: false, error: 'invalid_activity_log' };
      if (findUnknownKeys(item, ALLOWED_ACTIVITY_FIELDS).length > 0) {
        return { ok: false, error: 'invalid_activity_log' };
      }
      const entry = {};
      for (const field of ALLOWED_ACTIVITY_FIELDS) {
        if (item[field] === undefined) continue;
        const val = item[field];
        if (field === 'id') {
          if ((typeof val === 'string' && val.length <= ACTIVITY_STRING_LIMITS.id)
            || (typeof val === 'number' && Number.isFinite(val))) {
            entry.id = val;
          } else {
            return { ok: false, error: 'invalid_activity_log' };
          }
        } else if (typeof val === 'string' && val.length <= ACTIVITY_STRING_LIMITS[field]) {
          entry[field] = val;
        } else {
          return { ok: false, error: 'invalid_activity_log' };
        }
      }
      sanitizedLog.push(entry);
    }
    out.activityLog = sanitizedLog;
  }
  if (raw.preferences !== undefined) {
    if (!isPlainObject(raw.preferences)) return { ok: false, error: 'invalid_preferences' };
    const entries = Object.entries(raw.preferences);
    if (entries.length > MAX_PREFERENCE_ENTRIES) return { ok: false, error: 'invalid_preferences' };
    const preferences = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k)) return { ok: false, error: 'invalid_preferences' };
      if (typeof v === 'string') {
        preferences[k] = v.slice(0, 200);
      } else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean') {
        preferences[k] = v;
      } else {
        return { ok: false, error: 'invalid_preferences' };
      }
    }
    out.preferences = preferences;
  }
  if (raw.universalOptOuts !== undefined) {
    if (!isPlainObject(raw.universalOptOuts)) return { ok: false, error: 'invalid_universal_opt_outs' };
    const entries = Object.entries(raw.universalOptOuts);
    if (entries.length > MAX_UNIVERSAL_ENTRIES) return { ok: false, error: 'invalid_universal_opt_outs' };
    const universalOptOuts = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k) || typeof v !== 'string' || !ALLOWED_PROGRESS_STATUSES.has(v)) {
        return { ok: false, error: 'invalid_universal_opt_outs' };
      }
      universalOptOuts[k] = v;
    }
    out.universalOptOuts = universalOptOuts;
  }
  if (raw.timestamps !== undefined) {
    if (!isPlainObject(raw.timestamps)) return { ok: false, error: 'invalid_timestamps' };
    const entries = Object.entries(raw.timestamps);
    if (entries.length > MAX_BROKER_ENTRIES) return { ok: false, error: 'invalid_timestamps' };
    const timestamps = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k) || !isPlainObject(v)) {
        return { ok: false, error: 'invalid_timestamps' };
      }
      if (findUnknownKeys(v, ALLOWED_TIMESTAMP_FIELDS).length > 0) {
        return { ok: false, error: 'invalid_timestamps' };
      }
      const cleaned = {};
      for (const field of ALLOWED_TIMESTAMP_FIELDS) {
        if (v[field] === undefined) continue;
        if (typeof v[field] !== 'string' || !ISO_DATE_RE.test(v[field]) || Number.isNaN(Date.parse(v[field]))) {
          return { ok: false, error: 'invalid_timestamps' };
        }
        cleaned[field] = v[field];
      }
      timestamps[k] = cleaned;
    }
    out.timestamps = timestamps;
  }
  if (raw.customBrokers !== undefined) {
    if (!Array.isArray(raw.customBrokers) || raw.customBrokers.length > MAX_CUSTOM_BROKERS) {
      return { ok: false, error: 'invalid_custom_brokers' };
    }
    const seen = new Set();
    const customBrokers = [];
    for (const item of raw.customBrokers) {
      if (!isPlainObject(item) || findUnknownKeys(item, ALLOWED_CUSTOM_BROKER_FIELDS).length > 0) {
        return { ok: false, error: 'invalid_custom_brokers' };
      }
      if (typeof item.id !== 'string' || !CUSTOM_ID_RE.test(item.id) || seen.has(item.id)) {
        return { ok: false, error: 'invalid_custom_brokers' };
      }
      seen.add(item.id);
      if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120) {
        return { ok: false, error: 'invalid_custom_brokers' };
      }
      if (typeof item.url !== 'string' || item.url.length > 300) {
        return { ok: false, error: 'invalid_custom_brokers' };
      }
      let parsedUrl;
      try {
        parsedUrl = new URL(item.url);
      } catch {
        return { ok: false, error: 'invalid_custom_brokers' };
      }
      if (parsedUrl.protocol !== 'https:') {
        return { ok: false, error: 'invalid_custom_brokers' };
      }
      const email = item.email === undefined ? '' : item.email;
      if (typeof email !== 'string' || (email !== '' && (email.length > 200 || !EMAIL_RE.test(email)))) {
        return { ok: false, error: 'invalid_custom_brokers' };
      }
      const category = item.category === undefined ? 'P' : item.category;
      const note = item.note === undefined ? '' : item.note;
      if (typeof category !== 'string' || category.length > 32 || typeof note !== 'string' || note.length > 500) {
        return { ok: false, error: 'invalid_custom_brokers' };
      }
      customBrokers.push({
        id: item.id,
        name: item.name.trim(),
        url: item.url,
        email,
        category: category || 'P',
        note,
      });
    }
    out.customBrokers = customBrokers;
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
