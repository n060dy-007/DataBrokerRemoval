// GENERATED from login-profile-hub/packages/pages-auth/useProfileHubSync.js. Do not edit here; edit the hub copy and run: npm run sites:sync-auth
import { useCallback, useEffect, useState } from 'react';
import {
  AUTH_ERROR_MESSAGES,
  fetchSyncedConfig,
  getHubLoginUrl,
  getHubRegisterUrl,
  getProfileHubSiteUrl,
  getProfileHubUserUrl,
  restoreSyncedConfig,
  saveSyncedConfig,
  signOutFromHub,
} from './hubAuthClient.js';

export function useProfileHubSync({
  open,
  onClose,
  hubAuth,
  authError,
  getSnapshot,
  applySynced,
  changeSummary,
}) {
  const [syncState, setSyncState] = useState({
    loading: false,
    saving: false,
    version: 0,
    sha256: null,
    updatedAt: null,
    settings: null,
    archives: [],
    statusText: '',
    errorText: '',
  });
  const [signingOut, setSigningOut] = useState(false);

  const isAuthenticated = Boolean(hubAuth?.authenticated);
  const canSyncCloud = Boolean(isAuthenticated && hubAuth?.via === 'hub_session');

  const loadConfig = useCallback(async () => {
    if (!canSyncCloud) return;
    setSyncState((prev) => ({ ...prev, loading: true, errorText: '', statusText: '' }));
    const res = await fetchSyncedConfig();
    if (!res.ok) {
      setSyncState((prev) => ({
        ...prev,
        loading: false,
        errorText: `Could not load synced data (${res.error}).`,
      }));
      return;
    }
    setSyncState((prev) => ({
      ...prev,
      loading: false,
      version: Number(res.version || 0),
      sha256: res.sha256 || null,
      updatedAt: res.updatedAt || null,
      settings: res.settings || {},
      archives: Array.isArray(res.archives) ? res.archives : [],
    }));
  }, [canSyncCloud]);

  useEffect(() => {
    if (!open) return undefined;
    if (canSyncCloud) {
      loadConfig();
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, canSyncCloud, loadConfig, onClose]);

  const hubBase = (hubAuth?.hubBaseUrl || 'https://auth.aisecurity.win').replace(/\/+$/, '');
  const profileHubBase = (hubAuth?.profileHubUrl || 'https://profilehub.win').replace(/\/+$/, '');
  const siteProfile = hubAuth?.siteProfile || null;
  const profileHubSiteUrl =
    siteProfile?.profile_url || getProfileHubSiteUrl(profileHubBase, hubAuth?.siteSlug);
  const profileHubUserUrl = getProfileHubUserUrl(profileHubBase, hubAuth?.profile?.username);
  const registerUrl = getHubRegisterUrl(hubBase, hubAuth?.siteSlug);
  const returnPath =
    typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}`
      : '/';
  const loginUrl = getHubLoginUrl(returnPath);
  const errorMessage = authError
    ? AUTH_ERROR_MESSAGES[authError] || 'Sign-in could not be completed. Please try again.'
    : '';

  const save = async () => {
    if (!canSyncCloud) return;
    const snapshot = getSnapshot ? getSnapshot() : {};
    setSyncState((prev) => ({ ...prev, saving: true, errorText: '', statusText: '' }));
    const res = await saveSyncedConfig({
      settings: snapshot,
      expectedVersion: syncState.version,
      changeSummary,
      csrfToken: hubAuth?.csrfToken || '',
    });
    if (!res.ok) {
      setSyncState((prev) => ({
        ...prev,
        saving: false,
        errorText:
          res.error === 'version_conflict'
            ? `Version conflict (cloud is v${res.currentVersion}). Reload and try again.`
            : `Could not save data (${res.error}).`,
      }));
      return;
    }
    setSyncState((prev) => ({
      ...prev,
      saving: false,
      version: Number(res.version || prev.version + 1),
      sha256: res.sha256 || null,
      updatedAt: res.updatedAt || null,
      settings: res.settings || snapshot,
      statusText: `Saved encrypted snapshot v${res.version}.`,
    }));
    await loadConfig();
  };

  const load = () => {
    if (!syncState.settings || !applySynced) return;
    applySynced(syncState.settings);
    setSyncState((prev) => ({
      ...prev,
      statusText: `Applied synced snapshot v${prev.version}.`,
      errorText: '',
    }));
  };

  const restore = async (targetVersion) => {
    setSyncState((prev) => ({ ...prev, saving: true, errorText: '', statusText: '' }));
    const res = await restoreSyncedConfig({
      targetVersion,
      expectedVersion: syncState.version,
      csrfToken: hubAuth?.csrfToken || '',
    });
    if (!res.ok) {
      setSyncState((prev) => ({
        ...prev,
        saving: false,
        errorText: `Could not restore v${targetVersion} (${res.error}).`,
      }));
      return;
    }
    if (res.settings && applySynced) {
      applySynced(res.settings);
    }
    setSyncState((prev) => ({
      ...prev,
      saving: false,
      version: Number(res.version || prev.version + 1),
      sha256: res.sha256 || null,
      updatedAt: res.updatedAt || null,
      settings: res.settings || {},
      statusText: `Restored v${targetVersion} as v${res.version}.`,
    }));
    await loadConfig();
  };

  const signOut = async () => {
    setSigningOut(true);
    const res = await signOutFromHub(hubAuth?.csrfToken || '');
    if (!res.ok) {
      setSigningOut(false);
      setSyncState((prev) => ({
        ...prev,
        errorText: `Sign out failed (${res.error}). Reload and try again.`,
      }));
    }
  };

  return {
    isAuthenticated,
    canSyncCloud,
    syncState,
    signingOut,
    save,
    load,
    restore,
    signOut,
    loginUrl,
    registerUrl,
    hubBase,
    profileHubBase,
    profileHubSiteUrl,
    profileHubUserUrl,
    siteProfile,
    errorMessage,
  };
}
