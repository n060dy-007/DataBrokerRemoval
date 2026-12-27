const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CUSTOM_ID_RE = /^custom_[A-Za-z0-9_-]{1,48}$/;
const EMAIL_RE = /^[^\s@?&<>'"]+@[^\s@?&<>'"]+\.[^\s@?&<>'"]+$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_STATUSES = new Set(['notstarted', 'pending', 'done']);
const ALLOWED_USER_FIELDS = {
  fullName: 200,
  email: 200,
  phone: 200,
  address: 200,
  city: 200,
  state: 200,
  aliases: 200,
  previousAddresses: 400,
};
const ALLOWED_CUSTOM_FIELDS = new Set(['id', 'name', 'url', 'email', 'category', 'note']);
const ALLOWED_BACKUP_FIELDS = new Set([
  'version',
  'exportedAt',
  'progress',
  'notes',
  'userInfo',
  'activityLog',
  'universalOptOuts',
  'timestamps',
  'customBrokers',
]);
const ALLOWED_ACTIVITY_LIMITS = {
  id: 64,
  timestamp: 64,
  broker: 120,
  action: 80,
  details: 300,
};

export const MAX_BACKUP_BYTES = 512 * 1024;
export const MAX_CUSTOM_BROKERS = 50;
const MAX_BROKER_ENTRIES = 1500;
const MAX_UNIVERSAL_ENTRIES = 50;
const MAX_ACTIVITY_ENTRIES = 100;

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function hasForbiddenKeys(value, depth = 0) {
  if (depth > 12) return true;
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  return Object.keys(value).some(
    (key) => FORBIDDEN_KEYS.has(key) || hasForbiddenKeys(value[key], depth + 1),
  );
}

export function isValidHttpsUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 300) return false;
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidEmailOrEmpty(raw) {
  if (raw === undefined || raw === '') return true;
  return typeof raw === 'string' && raw.length <= 200 && EMAIL_RE.test(raw);
}

export function sanitizeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildTrackerCsv(brokers, progress = {}, notes = {}, timestamps = {}, categories = {}) {
  const header = [
    'ID',
    'Name',
    'Category',
    'Risk',
    'Status',
    'RequestedAt',
    'CompletedAt',
    'OptOutUrl',
    'Email',
    'Note',
  ].map(sanitizeCsvCell).join(',');

  const riskLabels = { h: 'High', m: 'Medium', l: 'Low' };
  const statusLabels = { notstarted: 'Not Started', pending: 'In Progress', done: 'Removed' };

  const rows = brokers.map((b) => {
    const id = b[0];
    const st = progress[id] || 'notstarted';
    const ts = timestamps?.[id] || {};
    return [
      id,
      b[1],
      categories[b[2]] || b[2],
      riskLabels[b[3]] || b[3],
      statusLabels[st] || st,
      ts.requestedAt || '',
      ts.completedAt || '',
      b[4],
      b[8] || '',
      notes[id] || '',
    ].map(sanitizeCsvCell).join(',');
  });

  return `${[header, ...rows].join('\r\n')}\r\n`;
}

export function buildBackupJson(snapshot) {
  return `${JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    progress: snapshot?.progress || {},
    notes: snapshot?.notes || {},
    userInfo: snapshot?.userInfo || {},
    activityLog: Array.isArray(snapshot?.activityLog) ? snapshot.activityLog.slice(0, MAX_ACTIVITY_ENTRIES) : [],
    universalOptOuts: snapshot?.universalOptOuts || {},
    timestamps: snapshot?.timestamps || {},
    customBrokers: Array.isArray(snapshot?.customBrokers) ? snapshot.customBrokers.slice(0, MAX_CUSTOM_BROKERS) : [],
  }, null, 2)}\n`;
}

export function parseAndValidateBackupJson(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return { ok: false, error: 'Empty backup file.' };
  }
  if (rawText.length > MAX_BACKUP_BYTES) {
    return { ok: false, error: 'Backup file exceeds 512 KB limit.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Backup file is not valid JSON.' };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }
  if (hasForbiddenKeys(parsed)) {
    return { ok: false, error: 'Backup contains forbidden object keys.' };
  }
  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_BACKUP_FIELDS.has(key)) {
      return { ok: false, error: `Unexpected backup field: ${key}` };
    }
  }

  const out = {};
  if (parsed.progress !== undefined) {
    if (!isPlainObject(parsed.progress)) return { ok: false, error: 'Invalid progress map.' };
    const entries = Object.entries(parsed.progress);
    if (entries.length > MAX_BROKER_ENTRIES) return { ok: false, error: 'Too many progress entries.' };
    const progress = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k) || !ALLOWED_STATUSES.has(v)) {
        return { ok: false, error: 'Invalid progress entry.' };
      }
      progress[k] = v;
    }
    out.progress = progress;
  }

  if (parsed.notes !== undefined) {
    if (!isPlainObject(parsed.notes)) return { ok: false, error: 'Invalid notes map.' };
    const entries = Object.entries(parsed.notes);
    if (entries.length > MAX_BROKER_ENTRIES) return { ok: false, error: 'Too many note entries.' };
    const notes = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k) || typeof v !== 'string') return { ok: false, error: 'Invalid note entry.' };
      notes[k] = v.slice(0, 1000);
    }
    out.notes = notes;
  }

  if (parsed.userInfo !== undefined) {
    if (!isPlainObject(parsed.userInfo)) return { ok: false, error: 'Invalid userInfo.' };
    const info = {};
    for (const [k, v] of Object.entries(parsed.userInfo)) {
      if (!Object.prototype.hasOwnProperty.call(ALLOWED_USER_FIELDS, k) || typeof v !== 'string') {
        return { ok: false, error: 'Invalid userInfo field.' };
      }
      info[k] = v.slice(0, ALLOWED_USER_FIELDS[k]);
    }
    out.userInfo = info;
  }

  if (parsed.activityLog !== undefined) {
    if (!Array.isArray(parsed.activityLog)) return { ok: false, error: 'Invalid activityLog.' };
    const activityLog = [];
    for (const item of parsed.activityLog.slice(0, MAX_ACTIVITY_ENTRIES)) {
      if (!isPlainObject(item)) return { ok: false, error: 'Invalid activityLog item.' };
      const entry = {};
      for (const [k, v] of Object.entries(item)) {
        if (!Object.prototype.hasOwnProperty.call(ALLOWED_ACTIVITY_LIMITS, k)) {
          return { ok: false, error: 'Unexpected activityLog field.' };
        }
        if (k === 'id') {
          if ((typeof v === 'string' && v.length <= 64) || (typeof v === 'number' && Number.isFinite(v))) {
            entry.id = v;
          } else {
            return { ok: false, error: 'Invalid activityLog id.' };
          }
        } else if (typeof v === 'string' && v.length <= ALLOWED_ACTIVITY_LIMITS[k]) {
          entry[k] = v;
        } else {
          return { ok: false, error: `Invalid activityLog ${k}.` };
        }
      }
      activityLog.push(entry);
    }
    out.activityLog = activityLog;
  }

  if (parsed.universalOptOuts !== undefined) {
    if (!isPlainObject(parsed.universalOptOuts)) return { ok: false, error: 'Invalid universalOptOuts.' };
    const entries = Object.entries(parsed.universalOptOuts);
    if (entries.length > MAX_UNIVERSAL_ENTRIES) return { ok: false, error: 'Too many universalOptOuts entries.' };
    const universalOptOuts = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k) || !ALLOWED_STATUSES.has(v)) {
        return { ok: false, error: 'Invalid universalOptOuts entry.' };
      }
      universalOptOuts[k] = v;
    }
    out.universalOptOuts = universalOptOuts;
  }

  if (parsed.timestamps !== undefined) {
    if (!isPlainObject(parsed.timestamps)) return { ok: false, error: 'Invalid timestamps.' };
    const entries = Object.entries(parsed.timestamps);
    if (entries.length > MAX_BROKER_ENTRIES) return { ok: false, error: 'Too many timestamp entries.' };
    const timestamps = {};
    for (const [k, v] of entries) {
      if (!KEY_RE.test(k) || !isPlainObject(v)) return { ok: false, error: 'Invalid timestamp entry.' };
      const cleaned = {};
      for (const [fk, fv] of Object.entries(v)) {
        if ((fk !== 'requestedAt' && fk !== 'completedAt')
          || typeof fv !== 'string'
          || !ISO_DATE_RE.test(fv)
          || Number.isNaN(Date.parse(fv))) {
          return { ok: false, error: 'Invalid timestamp value.' };
        }
        cleaned[fk] = fv;
      }
      timestamps[k] = cleaned;
    }
    out.timestamps = timestamps;
  }

  if (parsed.customBrokers !== undefined) {
    if (!Array.isArray(parsed.customBrokers) || parsed.customBrokers.length > MAX_CUSTOM_BROKERS) {
      return { ok: false, error: 'Invalid customBrokers list.' };
    }
    const seen = new Set();
    const customBrokers = [];
    for (const item of parsed.customBrokers) {
      if (!isPlainObject(item)) return { ok: false, error: 'Invalid customBroker item.' };
      for (const k of Object.keys(item)) {
        if (!ALLOWED_CUSTOM_FIELDS.has(k)) return { ok: false, error: 'Unexpected customBroker field.' };
      }
      if (typeof item.id !== 'string' || !CUSTOM_ID_RE.test(item.id) || seen.has(item.id)) {
        return { ok: false, error: 'Invalid or duplicate customBroker id.' };
      }
      seen.add(item.id);
      if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120) {
        return { ok: false, error: 'Invalid customBroker name.' };
      }
      if (!isValidHttpsUrl(item.url)) {
        return { ok: false, error: 'Custom broker URL must use HTTPS.' };
      }
      if (!isValidEmailOrEmpty(item.email)) {
        return { ok: false, error: 'Invalid customBroker email.' };
      }
      const category = item.category === undefined ? 'P' : item.category;
      const note = item.note === undefined ? '' : item.note;
      if (typeof category !== 'string' || category.length > 32 || typeof note !== 'string' || note.length > 500) {
        return { ok: false, error: 'Invalid customBroker metadata.' };
      }
      customBrokers.push({
        id: item.id,
        name: item.name.trim(),
        url: item.url,
        email: item.email || '',
        category: category || 'P',
        note,
      });
    }
    out.customBrokers = customBrokers;
  }

  return { ok: true, data: out };
}

export function triggerFileDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
