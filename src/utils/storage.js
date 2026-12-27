/**
 * Persistence layer for Data Broker Removal Agent.
 * Uses user-scoped localStorage keys to isolate progress, notes, and profile data.
 */

const LEGACY_STORAGE_KEY = 'antigravity_dbr_state';
const STORAGE_KEY_PREFIX = 'antigravity_dbr_state:';

const keyForUser = (userId) => {
  if (typeof userId !== 'string') return null;
  const trimmed = userId.trim();
  return trimmed ? `${STORAGE_KEY_PREFIX}${trimmed}` : null;
};

export const saveState = (state, userId) => {
  const key = keyForUser(userId);
  if (!key) return;
  try {
    const dataToSave = {
      progress: state.progress || {},
      notes: state.notes || {},
      userInfo: state.userInfo || {
        fullName: '',
        email: '',
        phone: '',
        address: '',
        city: '',
        state: '',
        aliases: '',
        previousAddresses: '',
      },
      activityLog: (state.activityLog || []).slice(0, 100),
      universalOptOuts: state.universalOptOuts || {},
      timestamps: state.timestamps || {},
      customBrokers: Array.isArray(state.customBrokers) ? state.customBrokers.slice(0, 50) : [],
    };
    localStorage.setItem(key, JSON.stringify(dataToSave));
  } catch (error) {
    console.error('Failed to save state:', error);
  }
};

export const loadState = (userId) => {
  const key = keyForUser(userId);
  if (!key) return null;
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return null;
    return JSON.parse(saved);
  } catch (error) {
    console.error('Failed to load state:', error);
    return null;
  }
};

export const clearLegacyState = () => {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch (error) {
    console.error('Failed to clear legacy state:', error);
  }
};

export const clearState = (userId) => {
  const key = keyForUser(userId);
  try {
    if (key) localStorage.removeItem(key);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch (error) {
    console.error('Failed to clear state:', error);
  }
};

export const clearAllStates = () => {
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key === LEGACY_STORAGE_KEY || (key && key.startsWith(STORAGE_KEY_PREFIX))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch (error) {
    console.error('Failed to clear all states:', error);
  }
};
