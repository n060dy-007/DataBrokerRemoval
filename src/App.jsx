import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Search, Shield, Mail, X, Copy, Check, Globe,
  AlertCircle, LayoutGrid, BarChart3, LogIn,
  History, User, Play, Sparkles, ExternalLink, Trash2, MapPin, Phone, Download, ShieldCheck, RefreshCw
} from 'lucide-react';
import { motion } from 'framer-motion';
import BrokerCard from './components/BrokerCard';
import CustomBrokersPanel from './components/CustomBrokersPanel';
import ExportCenter from './components/ExportCenter';
import ExposureAnalytics from './components/ExposureAnalytics';
import LoginLanding from './components/LoginLanding';
import ProfileAccountModal from './components/ProfileAccountModal';
import VerificationDrawer from './components/VerificationDrawer';
import { fetchBrokers } from './lib/brokersClient';
import { dispatchVerifiedRemoval, fetchCleansingRuns } from './lib/cleansingClient';
import { fetchHubAuth } from './lib/hubAuthClient';
import {
  DEFAULT_PROFILE_HUB_URL,
  fetchProfileHubProfile,
  saveProfileHubProfile,
} from './lib/profileHubClient';
import { fetchSiteAccess } from './lib/sitesClient';
import {
  LEGAL_TEMPLATES,
  generateEmailTemplate,
  createGmailDraft,
  copyBatchDrafts,
  copyToClipboard,
  downloadEmlDraft,
} from './utils/simulator';
import { filterAndSortBrokers } from './utils/brokerFilters';
import { computeComplianceBuckets, updateTimestampsForStatus } from './utils/deadlines';
import { saveState, loadState, clearState, clearLegacyState, clearAllStates } from './utils/storage';

const VIEW_META = {
  dashboard: 'Overview',
  brokers: 'Data Brokers',
  universal: 'Universal Opt-Outs',
  profile: 'Your Profile',
  activity: 'Activity Log',
};

const NAV_ITEMS = [
  { id: 'dashboard', icon: BarChart3, label: 'Overview' },
  { id: 'brokers', icon: LayoutGrid, label: 'Brokers' },
  { id: 'universal', icon: ShieldCheck, label: 'Universal' },
  { id: 'profile', icon: User, label: 'Profile' },
  { id: 'activity', icon: History, label: 'Activity' },
];

const safeExternalHttpsUrl = (raw) => {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
};

const createLogId = (offset = 0) =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${offset}-${Math.random().toString(36).slice(2, 8)}`;

const EMPTY_USER_DATA = {
  fullName: '',
  email: '',
  phone: '',
  address: '',
  city: '',
  state: '',
  aliases: '',
  previousAddresses: '',
};

const App = () => {
  const [currentView, setCurrentView] = useState('dashboard');

  const [searchTerm, setSearchTerm] = useState('');
  const [category, setCategory] = useState('ALL');
  const [difficulty, setDifficulty] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [riskFilter, setRiskFilter] = useState('ALL');
  const [methodFilter, setMethodFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('priority');
  const [priorityOnly, setPriorityOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(48);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [batchSize, setBatchSize] = useState(5);
  const [templateFramework, setTemplateFramework] = useState('ccpa');
  const [showSimulator, setShowSimulator] = useState(false);
  const [selectedBroker, setSelectedBroker] = useState(null);
  const [copied, setCopied] = useState(false);
  const [isDrafting, setIsDrafting] = useState(null);
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const [progress, setProgress] = useState({});
  const [notes, setNotes] = useState({});
  const [timestamps, setTimestamps] = useState({});
  const [customBrokers, setCustomBrokers] = useState([]);
  const [userData, setUserData] = useState(EMPTY_USER_DATA);
  const [activityLog, setActivityLog] = useState([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const [hubAuth, setHubAuth] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authError, setAuthError] = useState('');
  const [loggedOutNotice, setLoggedOutNotice] = useState(false);
  const [siteAccess, setSiteAccess] = useState(null);
  const [profileHubData, setProfileHubData] = useState(null);
  const [savingProfileHub, setSavingProfileHub] = useState(false);
  const [cleansingRequestsByBroker, setCleansingRequestsByBroker] = useState({});
  const [activeReceiptRequest, setActiveReceiptRequest] = useState(null);
  const [dispatchingVerified, setDispatchingVerified] = useState(false);
  const [confirmVerifiedSend, setConfirmVerifiedSend] = useState(false);

  const [brokers, setBrokers] = useState([]);
  const [categories, setCategories] = useState({});
  const [networks, setNetworks] = useState({});
  const [universalItems, setUniversalItems] = useState([]);
  const [catalogHealth, setCatalogHealth] = useState(null);
  const [universalProgress, setUniversalProgress] = useState({});
  const [universalCategory, setUniversalCategory] = useState('ALL');
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState(null);

  const showToast = useCallback((message, tone = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, tone });
    toastTimerRef.current = setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    let active = true;
    clearLegacyState();
    const params = new URLSearchParams(window.location.search);
    const errParam = params.get('auth_error');
    const loggedOutParam = params.get('logged_out');
    let dirty = false;
    if (errParam) {
      setAuthError(errParam);
      params.delete('auth_error');
      dirty = true;
    }
    if (loggedOutParam) {
      clearAllStates();
      setLoggedOutNotice(true);
      params.delete('logged_out');
      dirty = true;
    }
    if (dirty) {
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
      );
    }
    fetchHubAuth().then((data) => {
      if (!active) return;
      setHubAuth(data);
      setAuthLoading(false);
    });
    return () => { active = false; };
  }, []);

  const isAuthenticated = Boolean(hubAuth?.authenticated);
  const authScopeId = isAuthenticated
    ? hubAuth?.user?.id || hubAuth?.user?.email || null
    : null;

  useEffect(() => {
    if (!isAuthenticated) {
      setBrokers([]);
      setCategories({});
      setNetworks({});
      setUniversalItems([]);
      setCatalogHealth(null);
      setUniversalProgress({});
      setUniversalCategory('ALL');
      setDataLoading(true);
      setDataError(null);
      setIsLoaded(false);
      setProgress({});
      setNotes({});
      setTimestamps({});
      setCustomBrokers([]);
      setUserData(EMPTY_USER_DATA);
      setActivityLog([]);
      setSelectedBroker(null);
      setShowSimulator(false);
      setAuthModalOpen(false);
      setSelectedIds(new Set());
      setSiteAccess(null);
      setProfileHubData(null);
      setSavingProfileHub(false);
      setCleansingRequestsByBroker({});
      setActiveReceiptRequest(null);
      setDispatchingVerified(false);
      setConfirmVerifiedSend(false);
      return undefined;
    }

    let mounted = true;
    setDataLoading(true);
    setDataError(null);

    fetchSiteAccess().then((res) => {
      if (!mounted) return;
      if (res.ok) setSiteAccess(res);
    });

    fetchCleansingRuns().then((res) => {
      if (!mounted || !res.ok) return;
      const byBroker = {};
      for (const req of res.requests) {
        if (req?.broker_id && !byBroker[req.broker_id]) {
          byBroker[req.broker_id] = req;
        }
      }
      setCleansingRequestsByBroker(byBroker);
    });

    fetchBrokers().then((res) => {
      if (!mounted) return;
      if (res.unauthorized) {
        setHubAuth((prev) =>
          prev ? { ...prev, authenticated: false, user: null, profile: null } : prev
        );
        return;
      }
      if (!res.ok) {
        setDataError('Failed to load the data broker list. Reload the page to try again.');
        setDataLoading(false);
        return;
      }
      setBrokers(res.brokers);
      setCategories(res.categories);
      setNetworks(res.networks || {});
      setUniversalItems(res.universalOptOuts || []);
      setCatalogHealth(res.catalogHealth || null);
      setDataLoading(false);
    });

    const saved = loadState(authScopeId);
    const savedUserInfo = saved?.userInfo && typeof saved.userInfo === 'object' ? saved.userInfo : null;
    const hasLocalUserInfo = Boolean(savedUserInfo && Object.values(savedUserInfo).some((v) => typeof v === 'string' && v.trim()));

    fetchProfileHubProfile().then((res) => {
      if (!mounted || !res.ok) return;
      setProfileHubData(res);
      const remoteInfo = res.siteUserProfile?.preferences?.userInfo;
      if (!hasLocalUserInfo && remoteInfo && typeof remoteInfo === 'object') {
        setUserData((prev) => ({ ...EMPTY_USER_DATA, ...prev, ...remoteInfo }));
      }
    });

    setProgress(saved?.progress && typeof saved.progress === 'object' ? saved.progress : {});
    setNotes(saved?.notes && typeof saved.notes === 'object' ? saved.notes : {});
    setTimestamps(saved?.timestamps && typeof saved.timestamps === 'object' ? saved.timestamps : {});
    setCustomBrokers(Array.isArray(saved?.customBrokers) ? saved.customBrokers : []);
    setUserData(
      saved?.userInfo && typeof saved.userInfo === 'object'
        ? { ...EMPTY_USER_DATA, ...saved.userInfo }
        : EMPTY_USER_DATA
    );
    setActivityLog(Array.isArray(saved?.activityLog) ? saved.activityLog.slice(0, 100) : []);
    setUniversalProgress(
      saved?.universalOptOuts && typeof saved.universalOptOuts === 'object'
        ? saved.universalOptOuts
        : {}
    );
    setIsLoaded(true);

    return () => { mounted = false; };
  }, [isAuthenticated, authScopeId]);

  useEffect(() => {
    if (!showSimulator) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowSimulator(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showSimulator]);

  const getVaultSnapshot = useCallback(() => ({
    progress,
    notes,
    userInfo: userData,
    activityLog: activityLog.slice(0, 100),
    universalOptOuts: universalProgress,
    timestamps,
    customBrokers,
  }), [progress, notes, userData, activityLog, universalProgress, timestamps, customBrokers]);

  const applySyncedVault = useCallback((settings) => {
    if (!settings || typeof settings !== 'object') return;
    if (settings.progress && typeof settings.progress === 'object') {
      setProgress(settings.progress);
    }
    if (settings.notes && typeof settings.notes === 'object') {
      setNotes(settings.notes);
    }
    if (settings.userInfo && typeof settings.userInfo === 'object') {
      setUserData((prev) => ({ ...prev, ...settings.userInfo }));
    }
    if (Array.isArray(settings.activityLog)) {
      setActivityLog(settings.activityLog.slice(0, 100));
    }
    if (settings.universalOptOuts && typeof settings.universalOptOuts === 'object') {
      setUniversalProgress(settings.universalOptOuts);
    }
    if (settings.timestamps && typeof settings.timestamps === 'object') {
      setTimestamps(settings.timestamps);
    }
    if (Array.isArray(settings.customBrokers)) {
      setCustomBrokers(settings.customBrokers);
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated && isLoaded && authScopeId) {
      saveState({
        progress,
        notes,
        userInfo: userData,
        activityLog,
        universalOptOuts: universalProgress,
        timestamps,
        customBrokers,
      }, authScopeId);
    }
  }, [progress, notes, userData, activityLog, universalProgress, timestamps, customBrokers, isLoaded, isAuthenticated, authScopeId]);

  const allBrokers = useMemo(() => {
    const customRows = customBrokers.map((cb) => ([
      cb.id,
      cb.name,
      cb.category || 'P',
      'm',
      cb.url,
      cb.email ? 'e' : 'w',
      'm',
      'Varies',
      cb.email || '',
      'Custom Entry',
      'n',
    ]));
    return [...brokers, ...customRows];
  }, [brokers, customBrokers]);

  const stats = useMemo(() => {
    const total = allBrokers.length;
    const removed = Object.values(progress).filter((s) => s === 'done').length;
    const pending = Object.values(progress).filter((s) => s === 'pending').length;
    const remaining = Math.max(0, total - removed);
    const progressPct = total > 0 ? Math.round((removed / total) * 100) : 0;
    const crucialCount = allBrokers.filter((b) => b[10] === 'c').length;
    return { total, removed, pending, remaining, progressPct, crucialCount };
  }, [allBrokers, progress]);

  const filteredBrokers = useMemo(() => (
    filterAndSortBrokers(allBrokers, progress, {
      searchTerm,
      category,
      difficulty,
      statusFilter,
      riskFilter,
      methodFilter,
      priorityOnly,
      sortBy,
    })
  ), [allBrokers, progress, searchTerm, category, difficulty, statusFilter, riskFilter, methodFilter, priorityOnly, sortBy]);

  useEffect(() => {
    setVisibleCount(48);
  }, [searchTerm, category, difficulty, statusFilter, riskFilter, methodFilter, priorityOnly, sortBy]);

  const hasActiveFilters = Boolean(
    searchTerm.trim()
    || category !== 'ALL'
    || difficulty !== 'ALL'
    || statusFilter !== 'ALL'
    || riskFilter !== 'ALL'
    || methodFilter !== 'ALL'
    || priorityOnly
    || sortBy !== 'priority'
  );

  const clearAllFilters = () => {
    setSearchTerm('');
    setCategory('ALL');
    setDifficulty('ALL');
    setStatusFilter('ALL');
    setRiskFilter('ALL');
    setMethodFilter('ALL');
    setPriorityOnly(false);
    setSortBy('priority');
  };

  const addLog = useCallback((brokerName, action, details) => {
    const entry = {
      id: createLogId(),
      timestamp: new Date().toISOString(),
      broker: brokerName,
      action,
      details
    };
    setActivityLog((prev) => [entry, ...prev].slice(0, 100));
  }, []);

  const handleUniversalStatus = useCallback((item, nextStatus) => {
    setUniversalProgress((prev) => ({ ...prev, [item.id]: nextStatus }));
    const label = nextStatus === 'done' ? 'Completed' : nextStatus === 'pending' ? 'In Progress' : 'Not Started';
    addLog(item.name, 'Universal Opt-Out', `Marked as ${label}`);
  }, [addLog]);

  const universalCategories = useMemo(() => (
    ['ALL', ...new Set(universalItems.map((item) => item.category))]
  ), [universalItems]);

  const filteredUniversalItems = useMemo(() => (
    universalCategory === 'ALL'
      ? universalItems
      : universalItems.filter((item) => item.category === universalCategory)
  ), [universalItems, universalCategory]);

  const universalDoneCount = useMemo(() => (
    universalItems.filter((item) => universalProgress[item.id] === 'done').length
  ), [universalItems, universalProgress]);

  const complianceBuckets = useMemo(() => (
    computeComplianceBuckets(allBrokers, progress, timestamps)
  ), [allBrokers, progress, timestamps]);

  const handleAddCustomBroker = useCallback((entry) => {
    const rawId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const id = `custom_${rawId}`;
    const record = { ...entry, id };
    setCustomBrokers((prev) => [...prev, record]);
    if (entry.note) {
      setNotes((prev) => ({ ...prev, [id]: entry.note }));
    }
    addLog(entry.name, 'Custom Broker Added', entry.url);
    showToast(`Added custom broker "${entry.name}".`, 'success');
  }, [addLog, showToast]);

  const handleRemoveCustomBroker = useCallback((id, name) => {
    setCustomBrokers((prev) => prev.filter((cb) => cb.id !== id));
    setProgress((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setNotes((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setTimestamps((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    addLog(name, 'Custom Broker Removed', id);
    showToast(`Removed custom broker "${name}".`, 'info');
  }, [addLog, showToast]);

  const handleStatusChange = useCallback((id, status) => {
    setProgress((prev) => ({ ...prev, [id]: status }));
    setTimestamps((prev) => updateTimestampsForStatus(prev, id, status));
  }, []);

  const handleNoteChange = useCallback((id, note) => {
    setNotes((prev) => ({ ...prev, [id]: note }));
  }, []);

  const brokerNetworkMap = useMemo(() => {
    const map = {};
    for (const net of Object.values(networks)) {
      if (!net || !Array.isArray(net.brokerIds)) continue;
      for (const bid of net.brokerIds) {
        map[bid] = net;
      }
    }
    return map;
  }, [networks]);

  const handleCascadeStatus = useCallback((network, nextStatus) => {
    if (!network || !Array.isArray(network.brokerIds) || network.brokerIds.length === 0) return;
    setProgress((prev) => {
      const next = { ...prev };
      for (const bid of network.brokerIds) next[bid] = nextStatus;
      return next;
    });
    setTimestamps((prev) => updateTimestampsForStatus(prev, network.brokerIds, nextStatus));
    const label = nextStatus === 'done' ? 'Removed' : nextStatus === 'pending' ? 'In Progress' : 'Not Started';
    const entry = {
      id: createLogId(),
      timestamp: new Date().toISOString(),
      broker: `${network.name} (${network.count} sites)`,
      action: 'Network Cascade',
      details: `Marked all as ${label}`,
    };
    setActivityLog((prev) => [entry, ...prev].slice(0, 100));
    showToast(`Updated ${network.count} brokers in ${network.name} to ${label}.`, 'success');
  }, [showToast]);

  const refreshCleansingRuns = useCallback(async () => {
    const res = await fetchCleansingRuns();
    if (!res.ok) return;
    const byBroker = {};
    for (const req of res.requests) {
      if (req?.broker_id && !byBroker[req.broker_id]) {
        byBroker[req.broker_id] = req;
      }
    }
    setCleansingRequestsByBroker(byBroker);
    setActiveReceiptRequest((prev) => (prev?.broker_id ? (byBroker[prev.broker_id] || prev) : prev));
  }, []);

  const closeReceiptDrawer = useCallback(() => {
    setActiveReceiptRequest(null);
  }, []);

  const handleSimulate = (broker) => {
    setConfirmVerifiedSend(false);
    setSelectedBroker(broker);
    setShowSimulator(true);
  };

  const handleEscalate = (broker) => {
    setConfirmVerifiedSend(false);
    setTemplateFramework('escalation');
    setSelectedBroker(broker);
    setShowSimulator(true);
  };

  const handleSendVerifiedRequest = async (broker, template) => {
    if (!broker || !template) return;
    if (!userData.fullName || !userData.email) {
      showToast('Add your full name and email in Your Profile first.', 'error');
      setConfirmVerifiedSend(false);
      setShowSimulator(false);
      setCurrentView('profile');
      return;
    }
    if (!confirmVerifiedSend) {
      setConfirmVerifiedSend(true);
      return;
    }

    setConfirmVerifiedSend(false);
    setDispatchingVerified(true);
    const res = await dispatchVerifiedRemoval(
      {
        items: [{
          brokerId: broker[0],
          brokerName: broker[1],
          to: template.to,
          subject: template.subject,
          text: template.body,
        }],
        templateFramework,
      },
      hubAuth?.csrfToken || '',
    );
    setDispatchingVerified(false);

    if (!res.ok) {
      const skippedReason = res.skipped?.[0]?.reason;
      if (skippedReason === 'cooldown_active') {
        showToast('A verified request was already sent to this broker within the last 30 days.', 'info');
      } else {
        showToast(`Could not send verified request (${res.error}).`, 'error');
      }
      return;
    }

    await refreshCleansingRuns();
    if (res.data.dispatchedCount > 0) {
      handleStatusChange(broker[0], 'pending');
      addLog(broker[1], 'Verified Request Sent', `Dispatched via d4t4.win (${templateFramework.toUpperCase()})`);
      showToast(`Verified deletion request sent to ${broker[1]}. Replies will appear in Receipts.`, 'success');
    } else if (res.data.failedCount > 0) {
      addLog(broker[1], 'Verified Send Blocked', 'Delivery failed; switched to manual review');
      showToast('Delivery failed. The request is flagged Blocked / Manual for follow-up.', 'error');
    } else if (res.data.skipped?.length > 0) {
      showToast(`Skipped (${res.data.skipped[0].reason}).`, 'info');
    }
  };

  const handleGmailDraft = async (broker) => {
    if (!userData.fullName || !userData.email) {
      showToast('Add your full name and email in Your Profile first.', 'error');
      setShowSimulator(false);
      setCurrentView('profile');
      return;
    }

    setIsDrafting(broker[0]);
    const template = generateEmailTemplate(broker, userData, templateFramework);
    const result = await createGmailDraft(template.to, template.subject, template.body);

    if (result.ok) {
      handleStatusChange(broker[0], 'pending');
      addLog(broker[1], 'Email Drafted', `Prepared for ${template.to}`);
      showToast(result.message, 'success');
    } else {
      showToast(result.message, 'error');
    }
    setIsDrafting(null);
  };

  const handleBatchDraft = async () => {
    if (!userData.fullName || !userData.email) {
      showToast('Add your full name and email in Your Profile before drafting batch emails.', 'error');
      setCurrentView('profile');
      return;
    }

    const targetBrokers = brokers
      .filter((b) => (b[5] === 'e' || b[8]) && progress[b[0]] !== 'done')
      .slice(0, batchSize);

    if (targetBrokers.length === 0) {
      showToast('No pending email-based brokers left.', 'info');
      return;
    }

    const templates = targetBrokers.map((b) => ({
      brokerName: b[1],
      ...generateEmailTemplate(b, userData, templateFramework),
    }));

    const result = await copyBatchDrafts(templates);
    if (!result.ok) {
      showToast(result.message, 'error');
      return;
    }

    const nowIso = new Date().toISOString();
    setProgress((prev) => {
      const next = { ...prev };
      for (const b of targetBrokers) next[b[0]] = 'pending';
      return next;
    });
    setTimestamps((prev) => updateTimestampsForStatus(prev, targetBrokers.map((b) => b[0]), 'pending', nowIso));
    setActivityLog((prev) => [
      ...targetBrokers.map((b, idx) => ({
        id: createLogId(idx),
        timestamp: nowIso,
        broker: b[1],
        action: 'Batch Draft Copied',
        details: `Prepared for ${templates[idx].to}`,
      })),
      ...prev,
    ].slice(0, 100));
    showToast(`${result.message} Paste into your email client to send each request.`, 'success');
  };

  const toggleSelectBroker = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectVisibleBrokers = () => {
    const visible = filteredBrokers.slice(0, visibleCount);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const b of visible) next.add(b[0]);
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleBulkStatus = (nextStatus) => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setProgress((prev) => {
      const next = { ...prev };
      for (const id of ids) next[id] = nextStatus;
      return next;
    });
    setTimestamps((prev) => updateTimestampsForStatus(prev, ids, nextStatus));
    const label = nextStatus === 'done' ? 'Removed' : nextStatus === 'pending' ? 'In Progress' : 'Not Started';
    addLog(`Bulk Update (${ids.length} brokers)`, 'Status Updated', `Marked selected as ${label}`);
    showToast(`Marked ${ids.length} selected ${ids.length === 1 ? 'broker' : 'brokers'} as ${label}.`, 'success');
    setSelectedIds(new Set());
  };

  const handleBulkCopyDrafts = async () => {
    if (!userData.fullName || !userData.email) {
      showToast('Add your full name and email in Your Profile before drafting batch emails.', 'error');
      setCurrentView('profile');
      return;
    }
    const targetBrokers = brokers.filter((b) => selectedIds.has(b[0]) && (b[5] === 'e' || b[8]));
    if (targetBrokers.length === 0) {
      showToast('None of the selected brokers support email opt-outs.', 'info');
      return;
    }
    const templates = targetBrokers.map((b) => ({
      brokerName: b[1],
      ...generateEmailTemplate(b, userData, templateFramework),
    }));
    const result = await copyBatchDrafts(templates);
    if (!result.ok) {
      showToast(result.message, 'error');
      return;
    }
    const nowIso = new Date().toISOString();
    setProgress((prev) => {
      const next = { ...prev };
      for (const b of targetBrokers) next[b[0]] = 'pending';
      return next;
    });
    setTimestamps((prev) => updateTimestampsForStatus(prev, targetBrokers.map((b) => b[0]), 'pending', nowIso));
    setActivityLog((prev) => [
      ...targetBrokers.map((b, idx) => ({
        id: createLogId(idx),
        timestamp: nowIso,
        broker: b[1],
        action: 'Bulk Draft Copied',
        details: `Prepared for ${templates[idx].to}`,
      })),
      ...prev,
    ].slice(0, 100));
    showToast(`${result.message} Paste into your email client to send each request.`, 'success');
    setSelectedIds(new Set());
  };

  const handleDownloadEml = (broker, template) => {
    if (!broker || !template) return;
    const res = downloadEmlDraft(broker[1], template, userData.email);
    if (res.ok) {
      handleStatusChange(broker[0], 'pending');
      addLog(broker[1], 'EML Draft Downloaded', `Saved ${res.filename}`);
      showToast(`Downloaded ${res.filename}. Open it in your mail client to send.`, 'success');
    } else {
      showToast('Could not generate .eml draft file.', 'error');
    }
  };

  const handleSaveProfileToProfileHub = async () => {
    setSavingProfileHub(true);
    const res = await saveProfileHubProfile(
      {
        siteUserProfile: {
          display_name_override: (userData.fullName || '').slice(0, 80),
          preferences: { userInfo: userData },
          change_summary: 'Updated d4t4.win profile details',
        },
      },
      hubAuth?.csrfToken || '',
    );
    setSavingProfileHub(false);
    if (!res.ok) {
      showToast(`Could not save profile to profilehub.win (${res.error}).`, 'error');
      return;
    }
    setProfileHubData((prev) => ({
      ...(prev || {}),
      ok: true,
      configured: true,
      reachable: true,
      links: res.links || prev?.links || null,
      userProfile: res.userProfile || prev?.userProfile || null,
      siteUserProfile: res.siteUserProfile || prev?.siteUserProfile || null,
    }));
    addLog('profilehub.win', 'Profile Saved', 'Synced personal profile details to profilehub.win');
    showToast('Saved profile to profilehub.win.', 'success');
  };

  const handleLoadProfileFromProfileHub = () => {
    const remoteInfo = profileHubData?.siteUserProfile?.preferences?.userInfo;
    if (!remoteInfo || typeof remoteInfo !== 'object') {
      showToast('No saved d4t4.win profile details found on profilehub.win yet.', 'info');
      return;
    }
    setUserData((prev) => ({ ...EMPTY_USER_DATA, ...prev, ...remoteInfo }));
    showToast('Loaded profile details from profilehub.win.', 'success');
  };

  const handleBeforeSignOut = useCallback(() => {
    clearAllStates();
  }, []);

  const handleReset = () => {
    if (confirm('Clear all local progress, notes, and profile details? This cannot be undone.')) {
      clearState(authScopeId);
      window.location.reload();
    }
  };

  const clearActivityLog = () => {
    if (activityLog.length === 0) return;
    if (confirm(`Clear all ${activityLog.length} activity log entries?`)) {
      setActivityLog([]);
    }
  };

  const copyTemplate = async (text) => {
    const success = await copyToClipboard(text);
    if (success) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      addLog(selectedBroker?.[1] || 'Broker', 'Draft Copied', 'Copied message body to clipboard');
      showToast('Message body copied to clipboard.', 'success');
    } else {
      showToast('Could not copy to clipboard.', 'error');
    }
  };

  const currentTemplate = selectedBroker
    ? generateEmailTemplate(selectedBroker, userData, templateFramework)
    : null;
  const activeTemplateMeta = LEGAL_TEMPLATES.find((t) => t.id === templateFramework) || LEGAL_TEMPLATES[0];

  if (authLoading) {
    return (
      <div style={{
        minHeight: '100vh',
        background: '#060606',
        color: '#e2e8f0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: 'system-ui, sans-serif'
      }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{
            width: 48,
            height: 48,
            margin: '0 auto 20px',
            borderRadius: 14,
            background: 'rgba(37, 99, 235, 0.12)',
            border: '1px solid rgba(37, 99, 235, 0.25)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <Shield color="#3b82f6" size={24} />
          </div>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.12em', color: '#60a5fa', marginBottom: 6 }}>
            d4t4.win
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>
            Checking session...
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <LoginLanding
        hubAuth={hubAuth}
        authError={authError}
        loggedOut={loggedOutNotice}
      />
    );
  }

  if (!isLoaded || dataLoading) {
    return (
      <div style={{
        minHeight: '100vh',
        background: '#060606',
        color: '#e2e8f0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: 'system-ui, sans-serif'
      }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{
            width: 48,
            height: 48,
            margin: '0 auto 20px',
            borderRadius: 14,
            background: 'rgba(37, 99, 235, 0.12)',
            border: '1px solid rgba(37, 99, 235, 0.25)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            <Shield color="#3b82f6" size={24} />
          </div>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.12em', color: '#60a5fa', marginBottom: 6 }}>
            d4t4.win
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>
            Loading data brokers...
          </div>
        </div>
      </div>
    );
  }

  if (dataError) {
    return (
      <div style={{
        minHeight: '100vh',
        background: '#060606',
        color: '#e2e8f0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        fontFamily: 'system-ui, sans-serif'
      }}>
        <div style={{
          maxWidth: 420,
          textAlign: 'center',
          background: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.1)',
          padding: 36,
          borderRadius: 16
        }}>
          <AlertCircle color="#f87171" size={36} style={{ margin: '0 auto 14px' }} />
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>Data Load Failed</div>
          <p style={{ fontSize: 14, color: '#94a3b8' }}>{dataError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: 20,
              padding: '10px 20px',
              background: '#2563eb',
              border: 'none',
              borderRadius: 10,
              color: '#ffffff',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#060606] text-slate-100 font-sans overflow-x-hidden">
      {/* Desktop Sidebar */}
      <aside className="fixed left-0 top-0 h-full w-20 hidden lg:flex flex-col items-center py-8 glass border-r border-white/10 z-50">
        <div className="w-11 h-11 bg-blue-600 rounded-xl flex-center mb-10">
          <Shield className="text-white" size={22} />
        </div>

        <nav className="flex flex-col gap-5" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setCurrentView(item.id)}
              aria-label={item.label}
              aria-current={currentView === item.id ? 'page' : undefined}
              className={`p-3 rounded-xl transition-colors group relative ${
                currentView === item.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <item.icon size={20} />
              <span className="absolute left-full ml-3 px-2.5 py-1 bg-slate-900 border border-white/10 rounded text-[11px] font-semibold text-white opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap">
                {item.label}
              </span>
            </button>
          ))}
        </nav>

        <button
          type="button"
          onClick={handleReset}
          className="mt-auto p-3 text-slate-400 hover:text-rose-400 transition-colors"
          title="Clear local data"
          aria-label="Clear local data"
        >
          <Trash2 size={18} />
        </button>
      </aside>

      <div className="lg:pl-20 min-h-screen">
        {/* Mobile Navbar */}
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden sticky top-0 z-40 glass border-b border-white/10 py-3.5 px-5 flex items-center justify-between"
        >
          <div className="flex items-center gap-2">
            <Shield className="text-blue-500" size={18} />
            <span className="text-sm font-bold tracking-tight text-white">d4t4.win</span>
          </div>
          <div className="flex gap-4 items-center">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setCurrentView(item.id)}
                aria-label={item.label}
                aria-current={currentView === item.id ? 'page' : undefined}
                className={currentView === item.id ? 'text-blue-400' : 'text-slate-400 hover:text-white'}
              >
                <item.icon size={19} />
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className={hubAuth?.authenticated ? 'text-emerald-400' : 'text-blue-400'}
              aria-label={hubAuth?.authenticated ? 'Open Profile Hub account' : 'Sign in with Profile Hub'}
            >
              {hubAuth?.authenticated ? <Shield size={19} /> : <LogIn size={19} />}
            </button>
          </div>
        </nav>

        <header className="px-6 md:px-10 py-8 flex flex-col md:flex-row md:items-end justify-between gap-5">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-white mb-1.5">
              {VIEW_META[currentView]}
            </h1>
            <p className="text-slate-400 text-xs font-medium flex flex-wrap items-center gap-2">
              <Globe size={13} className="text-blue-400" />
              <span>Tracking {allBrokers.length} data brokers</span>
              {catalogHealth?.summary && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[10px] font-semibold">
                  {catalogHealth.summary.verifiedLive + catalogHealth.summary.botProtectedLive} live · {catalogHealth.summary.mxValid} MX OK
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="glass px-4 py-2 rounded-xl hidden md:block">
              <p className="text-[11px] font-medium text-slate-400 mb-0.5">Progress</p>
              <p className="text-xs font-semibold text-white">
                <span className="text-emerald-400">{stats.removed}</span> Done /{' '}
                <span className="text-blue-400">{stats.remaining}</span> Remaining
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className={`px-4 py-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
                hubAuth?.authenticated
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200 hover:bg-emerald-500/25'
                  : 'bg-blue-600 border-blue-500/40 text-white hover:bg-blue-500'
              }`}
            >
              {hubAuth?.authenticated ? <Shield size={14} /> : <LogIn size={14} />}
              <span>
                {hubAuth?.authenticated
                  ? hubAuth.profile?.displayName || hubAuth.profile?.username || 'Profile Hub'
                  : 'Sign In'}
              </span>
            </button>
          </div>
        </header>

        {toast && (
          <div className="px-6 md:px-10 mb-5 max-w-[1440px]">
            <div
              role="status"
              className={`px-4 py-3 rounded-xl border flex items-center justify-between gap-3 text-sm ${
                toast.tone === 'error'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  : toast.tone === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : 'bg-blue-500/10 border-blue-500/30 text-blue-200'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss notification"
                className="text-current opacity-70 hover:opacity-100 shrink-0"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        )}

        <main className="px-6 md:px-10 pb-20 max-w-[1440px]">
          {currentView === 'dashboard' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: 'Total Brokers', value: stats.total, color: 'text-white' },
                  { label: 'Removed', value: stats.removed, color: 'text-emerald-400' },
                  { label: 'In Progress', value: stats.pending, color: 'text-amber-400' },
                  { label: 'Completed', value: `${stats.progressPct}%`, color: 'text-blue-400' }
                ].map((card) => (
                  <div key={card.label} className="glass p-5 rounded-2xl flex flex-col gap-1">
                    <span className={`text-3xl font-bold tracking-tight ${card.color}`}>{card.value}</span>
                    <span className="text-xs font-medium text-slate-400">{card.label}</span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                  <div className="glass p-7 rounded-2xl flex flex-col md:flex-row items-center gap-8">
                    <div className="w-40 h-40 flex-shrink-0 relative">
                      <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100" aria-hidden="true">
                        <circle cx="50" cy="50" r="45" fill="transparent" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
                        <motion.circle
                          cx="50"
                          cy="50"
                          r="45"
                          fill="transparent"
                          stroke="#2563eb"
                          strokeWidth="6"
                          strokeDasharray="282.7"
                          initial={{ strokeDashoffset: 282.7 }}
                          animate={{ strokeDashoffset: 282.7 - (282.7 * stats.progressPct) / 100 }}
                          transition={{ duration: 0.8, ease: 'easeOut' }}
                          strokeLinecap="round"
                        />
                      </svg>
                      <div className="absolute inset-0 flex-center flex-col">
                        <span className="text-3xl font-bold text-white leading-none">{stats.progressPct}%</span>
                        <span className="text-xs text-slate-400 mt-1">Done</span>
                      </div>
                    </div>

                    <div className="flex-1 space-y-3 text-center md:text-left">
                      <h2 className="text-2xl font-bold tracking-tight text-white">Removal Progress</h2>
                      <p className="text-slate-300 text-sm leading-relaxed max-w-md">
                        {stats.removed} of {stats.total} brokers marked removed. {stats.remaining} remaining to review or follow up.
                      </p>
                      <button
                        type="button"
                        onClick={() => setCurrentView('brokers')}
                        className="text-xs font-semibold text-blue-400 hover:text-blue-300 inline-flex items-center gap-1.5 transition-colors pt-1"
                      >
                        Browse Brokers <Play size={12} />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="glass p-6 rounded-2xl space-y-3 flex flex-col">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-purple-500/10 rounded-lg border border-purple-500/20">
                          <Sparkles className="text-purple-400" size={18} />
                        </div>
                        <h3 className="text-sm font-bold text-white">Batch Email Drafts</h3>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed flex-1">
                        Prepare and copy deletion email drafts for up to {batchSize} pending email-based brokers at once.
                      </p>
                      <div className="flex gap-2">
                        <select
                          aria-label="Batch draft count"
                          value={batchSize}
                          onChange={(e) => setBatchSize(Number(e.target.value))}
                          className="bg-black/50 border border-white/10 rounded-xl px-3 py-2 text-xs font-medium text-slate-200 outline-none focus:border-blue-500 cursor-pointer"
                        >
                          <option value={5}>5</option>
                          <option value={10}>10</option>
                          <option value={20}>20</option>
                        </select>
                        <button
                          type="button"
                          onClick={handleBatchDraft}
                          className="flex-1 py-2.5 bg-white/5 border border-white/10 rounded-xl text-xs font-semibold hover:bg-white/10 transition-colors text-slate-200"
                        >
                          Copy Batch Drafts (Up to {batchSize})
                        </button>
                      </div>
                    </div>

                    <div className="glass p-6 rounded-2xl space-y-3 flex flex-col">
                      <div className="flex items-center gap-3">
                        <div className="p-2 bg-emerald-500/10 rounded-lg border border-emerald-500/20">
                          <Shield className="text-emerald-400" size={18} />
                        </div>
                        <h3 className="text-sm font-bold text-white">High-Priority Brokers</h3>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed flex-1">
                        {stats.crucialCount} crucial brokers are flagged as high priority. Start with these first.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          clearAllFilters();
                          setPriorityOnly(true);
                          setCurrentView('brokers');
                        }}
                        className="w-full py-2.5 bg-emerald-500/15 border border-emerald-500/30 rounded-xl text-xs font-semibold hover:bg-emerald-500/25 transition-colors text-emerald-200"
                      >
                        View Crucial Brokers
                      </button>
                    </div>
                  </div>

                  {(complianceBuckets.overdueCcpa.length > 0
                    || complianceBuckets.overdueGdpr.length > 0
                    || complianceBuckets.recheck90.length > 0
                    || complianceBuckets.recheck180.length > 0) && (
                    <div className="glass p-6 rounded-2xl space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-white">Compliance Deadlines &amp; Re-Checks</h3>
                        <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                          {complianceBuckets.overdueCcpa.length > 0 && (
                            <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-200">
                              {complianceBuckets.overdueCcpa.length} Overdue &gt;45d
                            </span>
                          )}
                          {complianceBuckets.overdueGdpr.length > 0 && (
                            <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-200">
                              {complianceBuckets.overdueGdpr.length} Overdue &gt;30d
                            </span>
                          )}
                          {(complianceBuckets.recheck90.length + complianceBuckets.recheck180.length) > 0 && (
                            <span className="px-2 py-0.5 rounded bg-purple-500/15 border border-purple-500/30 text-purple-200">
                              {complianceBuckets.recheck90.length + complianceBuckets.recheck180.length} Re-check 90d+
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="divide-y divide-white/10">
                        {[...complianceBuckets.overdueCcpa, ...complianceBuckets.overdueGdpr].slice(0, 5).map((item) => (
                          <div key={item.broker[0]} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <span className="font-semibold text-white">{item.broker[1]}</span>
                              <span className="ml-2 text-rose-300">{item.days}d pending</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleEscalate(item.broker)}
                              className="px-3 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 font-semibold shrink-0"
                            >
                              Draft Escalation
                            </button>
                          </div>
                        ))}
                        {[...complianceBuckets.recheck180, ...complianceBuckets.recheck90].slice(0, 3).map((item) => (
                          <div key={item.broker[0]} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <span className="font-semibold text-white">{item.broker[1]}</span>
                              <span className="ml-2 text-purple-300">Completed {item.days}d ago</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleStatusChange(item.broker[0], 'pending')}
                              className="px-3 py-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-purple-200 font-semibold shrink-0"
                            >
                              Start Re-Check
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="glass p-6 rounded-2xl flex flex-col">
                  <h2 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-5 flex items-center justify-between">
                    Recent Activity
                    <History size={14} />
                  </h2>

                  <div className="space-y-4 flex-1 overflow-y-auto max-h-[360px] pr-2 custom-scrollbar">
                    {activityLog.length === 0 ? (
                      <div className="text-center py-12">
                        <p className="text-xs text-slate-400">No activity recorded yet.</p>
                      </div>
                    ) : (
                      activityLog.slice(0, 12).map((log) => (
                        <div key={log.id} className="border-l-2 border-blue-500/40 pl-3.5 py-0.5">
                          <p className="text-[11px] text-slate-400 mb-0.5">{new Date(log.timestamp).toLocaleTimeString()}</p>
                          <p className="text-xs font-semibold text-white">{log.broker}</p>
                          <p className="text-[11px] text-blue-300">{log.action}: {log.details}</p>
                        </div>
                      ))
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setCurrentView('activity')}
                    className="w-full py-3 mt-5 border-t border-white/10 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
                  >
                    View Full Activity Log
                  </button>
                </div>
              </div>

              <ExposureAnalytics
                brokers={allBrokers}
                categories={categories}
                progress={progress}
                onSelectCategory={(code) => {
                  clearAllFilters();
                  setCategory(code);
                  setCurrentView('brokers');
                }}
              />
            </div>
          )}

          {currentView === 'brokers' && (
            <div>
              <CustomBrokersPanel
                customBrokers={customBrokers}
                categories={categories}
                onAdd={handleAddCustomBroker}
                onRemove={handleRemoveCustomBroker}
              />
              <div className="mb-6 space-y-3">
                <div className="glass p-3 rounded-2xl space-y-2.5">
                  <div className="relative flex items-center">
                    <Search className="absolute left-4 text-slate-400" size={18} />
                    <input
                      type="text"
                      placeholder="Search name, data type, or domain..."
                      aria-label="Search data brokers"
                      className="w-full bg-black/30 border border-white/10 rounded-xl outline-none py-2.5 pl-11 pr-4 text-sm text-white placeholder-slate-500 focus:border-blue-500 transition-colors"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <select
                      aria-label="Filter by category"
                      className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2 text-xs font-medium outline-none focus:border-blue-500 transition-colors cursor-pointer text-slate-200"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="ALL">All Categories</option>
                      {Object.entries(categories).map(([key, label]) => (
                        <option key={key} value={key}>{label}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by status"
                      className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2 text-xs font-medium outline-none focus:border-blue-500 transition-colors cursor-pointer text-slate-200"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="notstarted">Not Started</option>
                      <option value="pending">In Progress</option>
                      <option value="done">Removed</option>
                    </select>
                    <select
                      aria-label="Filter by risk"
                      className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2 text-xs font-medium outline-none focus:border-blue-500 transition-colors cursor-pointer text-slate-200"
                      value={riskFilter}
                      onChange={(e) => setRiskFilter(e.target.value)}
                    >
                      <option value="ALL">All Risk Levels</option>
                      <option value="h">High Risk</option>
                      <option value="m">Medium Risk</option>
                      <option value="l">Low Risk</option>
                    </select>
                    <select
                      aria-label="Filter by difficulty"
                      className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2 text-xs font-medium outline-none focus:border-blue-500 transition-colors cursor-pointer text-slate-200"
                      value={difficulty}
                      onChange={(e) => setDifficulty(e.target.value)}
                    >
                      <option value="ALL">All Difficulty</option>
                      <option value="e">Easy</option>
                      <option value="m">Medium</option>
                      <option value="h">Hard</option>
                    </select>
                    <select
                      aria-label="Filter by method"
                      className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2 text-xs font-medium outline-none focus:border-blue-500 transition-colors cursor-pointer text-slate-200"
                      value={methodFilter}
                      onChange={(e) => setMethodFilter(e.target.value)}
                    >
                      <option value="ALL">All Methods</option>
                      <option value="e">Email Available</option>
                      <option value="w">Web Form Only</option>
                    </select>
                    <select
                      aria-label="Sort brokers"
                      className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2 text-xs font-medium outline-none focus:border-blue-500 transition-colors cursor-pointer text-slate-200"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                    >
                      <option value="priority">Sort: Priority</option>
                      <option value="risk">Sort: Risk (High → Low)</option>
                      <option value="difficulty">Sort: Difficulty (Easy → Hard)</option>
                      <option value="turnaround">Sort: Turnaround (Fast → Slow)</option>
                      <option value="name">Sort: Name (A–Z)</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setPriorityOnly((v) => !v)}
                      aria-pressed={priorityOnly}
                      className={`px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                        priorityOnly
                          ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                          : 'bg-black/50 border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      Crucial Only
                    </button>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={clearAllFilters}
                        className="px-3.5 py-2 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs font-semibold text-slate-300 transition-colors"
                      >
                        Clear Filters
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-400">
                  <span>
                    Showing <span className="text-slate-200 font-semibold">{Math.min(visibleCount, filteredBrokers.length)}</span> of{' '}
                    <span className="text-slate-200 font-semibold">{filteredBrokers.length}</span> matches
                    {filteredBrokers.length !== allBrokers.length ? ` (${allBrokers.length} total)` : ''}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {filteredBrokers.length > 0 && (
                      <button
                        type="button"
                        onClick={selectVisibleBrokers}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-slate-300 transition-colors"
                      >
                        Select Visible ({Math.min(visibleCount, filteredBrokers.length)})
                      </button>
                    )}
                    {selectedIds.size > 0 && (
                      <button
                        type="button"
                        onClick={clearSelection}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-semibold text-slate-300 transition-colors"
                      >
                        Clear ({selectedIds.size})
                      </button>
                    )}
                  </div>
                </div>
                {selectedIds.size > 0 && (
                  <div className="sticky top-2 z-30 glass bg-[#0b0d12]/95 border border-blue-500/40 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 shadow-xl">
                    <span className="text-xs font-semibold text-blue-200">
                      {selectedIds.size} selected
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleBulkStatus('pending')}
                        className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-semibold transition-colors"
                      >
                        Mark In Progress
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBulkStatus('done')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 text-xs font-semibold transition-colors"
                      >
                        Mark Removed
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBulkStatus('notstarted')}
                        className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold transition-colors"
                      >
                        Mark Not Started
                      </button>
                      <button
                        type="button"
                        onClick={handleBulkCopyDrafts}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5"
                      >
                        <Copy size={13} />
                        Copy Email Drafts
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredBrokers.slice(0, visibleCount).map((broker) => (
                  <BrokerCard
                    key={broker[0]}
                    broker={broker}
                    status={progress[broker[0]]}
                    note={notes[broker[0]]}
                    network={brokerNetworkMap[broker[0]]}
                    health={catalogHealth?.byBrokerId?.[broker[0]] || null}
                    requestRecord={cleansingRequestsByBroker[broker[0]] || null}
                    timestampEntry={timestamps[broker[0]]}
                    selected={selectedIds.has(broker[0])}
                    onToggleSelect={toggleSelectBroker}
                    onSimulate={handleSimulate}
                    onEscalate={handleEscalate}
                    onOpenReceipts={setActiveReceiptRequest}
                    onStatusChange={handleStatusChange}
                    onCascadeStatus={handleCascadeStatus}
                    onNoteChange={handleNoteChange}
                  />
                ))}
              </div>

              {filteredBrokers.length > visibleCount && (
                <div className="flex flex-wrap items-center justify-center gap-3 mt-7">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((n) => n + 48)}
                    className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                  >
                    Load {Math.min(48, filteredBrokers.length - visibleCount)} More ({filteredBrokers.length - visibleCount} remaining)
                  </button>
                  {filteredBrokers.length - visibleCount <= 250 && (
                    <button
                      type="button"
                      onClick={() => setVisibleCount(filteredBrokers.length)}
                      className="px-5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold transition-colors"
                    >
                      Show All ({filteredBrokers.length})
                    </button>
                  )}
                </div>
              )}

              {filteredBrokers.length === 0 && (
                <div className="text-center py-24 glass rounded-2xl border-dashed border-white/15 space-y-3">
                  <p className="text-slate-400 text-sm font-medium">No brokers match your current filters.</p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                    >
                      Clear Filters
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {currentView === 'universal' && (
            <div className="space-y-6">
              <div className="glass p-6 rounded-2xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-white">Universal Opt-Outs &amp; Credit Freezes</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      High-leverage portals covering credit bureaus, secondary screening agencies, federal registries, and search/ad controls.
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-bold text-emerald-400">
                      {universalDoneCount}/{universalItems.length}
                    </div>
                    <div className="text-[11px] text-slate-400">Completed</div>
                  </div>
                </div>
                <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-300"
                    style={{
                      width: `${universalItems.length > 0 ? Math.round((universalDoneCount / universalItems.length) * 100) : 0}%`,
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {universalCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setUniversalCategory(cat)}
                      aria-pressed={universalCategory === cat}
                      className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                        universalCategory === cat
                          ? 'bg-blue-600 border-blue-500/60 text-white'
                          : 'bg-black/40 border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {cat === 'ALL' ? 'All Categories' : cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredUniversalItems.map((item) => {
                  const st = universalProgress[item.id] || 'notstarted';
                  const portalUrl = safeExternalHttpsUrl(item.url);
                  const badgeCls = st === 'done'
                    ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30'
                    : st === 'pending'
                      ? 'text-amber-300 bg-amber-500/15 border-amber-500/30'
                      : 'text-slate-400 bg-slate-500/10 border-white/10';
                  const statusLabel = st === 'done' ? 'Completed' : st === 'pending' ? 'In Progress' : 'Not Started';
                  return (
                    <div
                      key={item.id}
                      className={`glass rounded-xl p-5 flex flex-col gap-3 border transition-colors ${
                        st === 'done' ? 'border-emerald-500/30' : 'border-white/10'
                      } hover:border-blue-500/40`}
                    >
                      <div className="flex justify-between items-start gap-3">
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-white">{item.name}</h3>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-500/25 text-blue-300 uppercase">
                              {item.category}
                            </span>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300 uppercase">
                              {item.impact} Impact
                            </span>
                            <span className="text-[10px] text-slate-400">{item.duration}</span>
                          </div>
                        </div>
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed flex-1">{item.summary}</p>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${badgeCls}`}>
                          {statusLabel}
                        </span>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => handleUniversalStatus(item, 'notstarted')}
                            aria-label={`Mark ${item.name} as not started`}
                            className={`w-7 h-7 rounded-lg flex-center border transition-colors ${
                              st === 'notstarted'
                                ? 'bg-slate-800 border-white/25 text-white'
                                : 'bg-transparent border-white/10 text-slate-400 hover:border-white/25 hover:text-white'
                            }`}
                          >
                            <X size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUniversalStatus(item, 'pending')}
                            aria-label={`Mark ${item.name} as in progress`}
                            className={`w-7 h-7 rounded-lg flex-center border transition-colors ${
                              st === 'pending'
                                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                                : 'bg-transparent border-white/10 text-slate-400 hover:border-amber-500/30 hover:text-amber-300'
                            }`}
                          >
                            <RefreshCw size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUniversalStatus(item, 'done')}
                            aria-label={`Mark ${item.name} as completed`}
                            className={`w-7 h-7 rounded-lg flex-center border transition-colors ${
                              st === 'done'
                                ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                                : 'bg-transparent border-white/10 text-slate-400 hover:border-emerald-500/30 hover:text-emerald-300'
                            }`}
                          >
                            <Check size={13} />
                          </button>
                        </div>
                      </div>
                      {portalUrl && (
                        <a
                          href={portalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex-center gap-2 transition-colors"
                        >
                          <ExternalLink size={14} />
                          Open Official Portal
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {currentView === 'profile' && (
            <div className="max-w-xl mx-auto">
              <div className="glass p-8 md:p-10 rounded-2xl">
                <div className="flex flex-col items-center mb-8 text-center">
                  <div className="w-16 h-16 bg-blue-600/15 border border-blue-500/25 rounded-2xl flex-center mb-4 text-blue-400">
                    <User size={30} />
                  </div>
                  <h2 className="text-xl font-bold text-white">Your Profile</h2>
                  <p className="text-xs text-slate-400 mt-1">Details used to populate deletion request emails</p>
                </div>

                <div className="space-y-5">
                  {[
                    { id: 'fullName', label: 'Full Name', placeholder: 'Jane Doe' },
                    { id: 'email', label: 'Email', type: 'email', placeholder: 'you@example.com' },
                    { id: 'phone', label: 'Phone', placeholder: '(555) 123-4567' },
                    { id: 'address', label: 'Street Address', placeholder: '123 Main St' },
                    { id: 'city', label: 'City', placeholder: 'Austin' },
                    { id: 'state', label: 'State / Region', placeholder: 'TX' },
                    { id: 'aliases', label: 'Aliases / Former Names (Optional)', placeholder: 'Maiden name, nicknames', maxLength: 200 },
                    { id: 'previousAddresses', label: 'Previous Addresses (Optional)', placeholder: '456 Oak Ave, Denver, CO 80202', maxLength: 400 }
                  ].map((field) => (
                    <div key={field.id} className="space-y-1.5">
                      <label htmlFor={`profile-${field.id}`} className="text-xs font-medium text-slate-300 block">
                        {field.label}
                      </label>
                      <div className="relative group/input">
                        <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within/input:text-blue-400 transition-colors">
                          {(field.id === 'fullName' || field.id === 'aliases') && <User size={16} />}
                          {field.id === 'email' && <Mail size={16} />}
                          {field.id === 'phone' && <Phone size={16} />}
                          {(field.id === 'address' || field.id === 'city' || field.id === 'state' || field.id === 'previousAddresses') && <MapPin size={16} />}
                        </div>
                        <input
                          id={`profile-${field.id}`}
                          type={field.type || 'text'}
                          placeholder={field.placeholder}
                          maxLength={field.maxLength || 200}
                          className="w-full bg-black/40 border border-white/10 rounded-xl py-3 pl-11 pr-4 text-sm text-white placeholder:text-slate-500 outline-none focus:border-blue-500/60 transition-colors"
                          value={userData[field.id]}
                          onChange={(e) => setUserData({ ...userData, [field.id]: e.target.value })}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-8 p-5 rounded-2xl bg-black/40 border border-white/10 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Shield className={hubAuth?.authenticated ? 'text-emerald-400' : 'text-blue-400'} size={16} />
                      <span className="text-xs font-bold text-white">profilehub.win Storage &amp; Sync</span>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      {profileHubData?.reachable
                        ? 'Synced with profilehub.win'
                        : hubAuth?.authenticated
                          ? 'Signed in via auth.aisecurity.win'
                          : 'Not signed in'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {hubAuth?.authenticated && (
                      <>
                        <button
                          type="button"
                          disabled={savingProfileHub}
                          onClick={handleSaveProfileToProfileHub}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold"
                        >
                          {savingProfileHub ? 'Saving...' : 'Save Profile to profilehub.win'}
                        </button>
                        {profileHubData?.siteUserProfile?.preferences?.userInfo && (
                          <button
                            type="button"
                            onClick={handleLoadProfileFromProfileHub}
                            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold"
                          >
                            Load from profilehub.win
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <LogIn size={13} />
                      <span>{hubAuth?.authenticated ? 'Manage Backup & Sync' : 'Sign In to Sync'}</span>
                    </button>
                    {hubAuth?.authenticated && (
                      <button
                        type="button"
                        onClick={() => {
                          setUserData((prev) => ({
                            ...prev,
                            fullName: prev.fullName || hubAuth.profile?.displayName || '',
                            email: prev.email || hubAuth.user?.email || '',
                          }));
                          showToast('Filled empty name and email fields from Profile Hub.', 'success');
                        }}
                        className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold"
                      >
                        Fill Name &amp; Email from Hub
                      </button>
                    )}
                    <a
                      href={profileHubData?.links?.hubHome || DEFAULT_PROFILE_HUB_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <span>Open profilehub.win</span>
                      <ExternalLink size={12} />
                    </a>
                    <a
                      href={profileHubData?.links?.sitePage || `${DEFAULT_PROFILE_HUB_URL}/s/d4t4`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <span>d4t4 Site Profile</span>
                      <ExternalLink size={12} />
                    </a>
                  </div>
                </div>

                <div className="mt-6 p-4 bg-blue-950/30 rounded-xl border border-blue-500/20 flex gap-3">
                  <Shield className="text-blue-400 shrink-0 mt-0.5" size={18} />
                  <p className="text-xs text-blue-200 leading-relaxed">
                    Data is scoped to your account in this browser&apos;s local storage and cleared on sign-out. Website and user profiles, plus encrypted vault backups, are stored on profilehub.win (authenticated via auth.aisecurity.win).
                  </p>
                </div>
              </div>
            </div>
          )}

          {currentView === 'activity' && (
            <div className="max-w-4xl mx-auto space-y-6">
              <ExportCenter
                brokers={allBrokers}
                categories={categories}
                progress={progress}
                notes={notes}
                timestamps={timestamps}
                snapshot={getVaultSnapshot()}
                hubAuth={hubAuth}
                userData={userData}
                onImportBackup={applySyncedVault}
                onNotify={showToast}
              />
              <div className="glass rounded-2xl overflow-hidden no-print">
                <div className="px-6 py-5 border-b border-white/10 flex justify-between items-center bg-white/[0.03]">
                  <h2 className="text-lg font-bold text-white flex items-center gap-2.5">
                    <History className="text-blue-400" size={18} />
                    Activity Log
                  </h2>
                  <button
                    type="button"
                    onClick={clearActivityLog}
                    className="text-xs font-semibold text-slate-400 hover:text-white transition-colors inline-flex items-center gap-1.5"
                  >
                    Clear Log <Trash2 size={13} />
                  </button>
                </div>

                {activityLog.length === 0 ? (
                  <div className="py-20 text-center">
                    <p className="text-slate-400 text-sm">No activity logged yet.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-white/10">
                    {activityLog.map((log) => (
                      <div key={log.id} className="px-6 py-4 flex flex-col md:flex-row md:items-center gap-3 hover:bg-white/[0.04] transition-colors">
                        <div className="w-32 flex-shrink-0">
                          <p className="text-[11px] text-slate-400">{new Date(log.timestamp).toLocaleDateString()}</p>
                          <p className="text-xs font-semibold text-slate-200">{new Date(log.timestamp).toLocaleTimeString()}</p>
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="text-sm font-semibold text-white truncate">{log.broker}</h3>
                          <p className="text-xs text-blue-300">{log.action}</p>
                        </div>
                        <div className="text-xs text-slate-300 bg-white/5 px-3 py-1.5 rounded-lg">
                          {log.details}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Email Draft Modal */}
      {showSimulator && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 md:p-8 bg-black/85"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setConfirmVerifiedSend(false);
              setShowSimulator(false);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="draft-modal-title"
            className="glass w-full max-w-5xl max-h-[90vh] rounded-2xl overflow-hidden flex flex-col border border-white/10 bg-[#0b0d12]"
          >
            <div className="px-6 py-5 border-b border-white/10 flex justify-between items-center bg-white/[0.03] shrink-0">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-11 h-11 bg-blue-600/15 rounded-xl flex-center border border-blue-500/25 shrink-0">
                  <Mail className="text-blue-400" size={20} />
                </div>
                <div className="min-w-0">
                  <h2 id="draft-modal-title" className="text-lg font-bold text-white truncate">
                    Deletion Request Draft
                  </h2>
                  <p className="text-xs text-blue-300 truncate">{selectedBroker?.[1]}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setConfirmVerifiedSend(false);
                  setShowSimulator(false);
                }}
                aria-label="Close draft dialog"
                className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 hover:bg-white/10 text-slate-400 hover:text-white transition-colors flex-center shrink-0"
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex flex-col lg:flex-row overflow-hidden flex-1">
              <div className="w-full lg:w-[340px] bg-black/40 border-b lg:border-b-0 lg:border-r border-white/10 p-6 space-y-6 overflow-y-auto">
                <div>
                  <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider mb-4">Your Details</h3>
                  <div className="space-y-3.5">
                    {[
                      { id: 'fullName', label: 'Full Name', maxLength: 200 },
                      { id: 'email', label: 'Email', maxLength: 200 },
                      { id: 'phone', label: 'Phone', maxLength: 200 },
                      { id: 'address', label: 'Street Address', maxLength: 200 },
                      { id: 'aliases', label: 'Aliases / Former Names', maxLength: 200 },
                      { id: 'previousAddresses', label: 'Previous Addresses', maxLength: 400 },
                    ].map((field) => (
                      <div key={field.id}>
                        <label htmlFor={`draft-${field.id}`} className="text-xs font-medium text-slate-400 mb-1 block">
                          {field.label}
                        </label>
                        <input
                          id={`draft-${field.id}`}
                          type={field.id === 'email' ? 'email' : 'text'}
                          maxLength={field.maxLength}
                          className="w-full bg-white/5 border border-white/10 rounded-xl p-2.5 text-xs text-white focus:border-blue-500/60 outline-none placeholder:text-slate-500"
                          value={userData[field.id]}
                          onChange={(e) => setUserData({ ...userData, [field.id]: e.target.value })}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-3.5 bg-blue-950/30 rounded-xl border border-blue-500/20 flex gap-2.5">
                  <AlertCircle className="text-blue-400 shrink-0 mt-0.5" size={16} />
                  <p className="text-xs text-blue-200 leading-relaxed">
                    Confirm these details match what {selectedBroker?.[1]} may have on file.
                  </p>
                </div>
              </div>

              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="flex-1 p-6 overflow-y-auto space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">Legal Template</h3>
                    <span className="text-[11px] font-medium text-blue-300 bg-blue-500/10 border border-blue-500/20 px-2.5 py-0.5 rounded-full">
                      Response window: {activeTemplateMeta.deadline}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2" role="tablist" aria-label="Legal framework template">
                    {LEGAL_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        role="tab"
                        aria-selected={templateFramework === tpl.id}
                        onClick={() => setTemplateFramework(tpl.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                          templateFramework === tpl.id
                            ? 'bg-blue-600 border-blue-500/60 text-white'
                            : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>

                  <div className="bg-black/60 rounded-2xl p-5 border border-white/10 font-mono text-xs relative space-y-4">
                    <div className="p-3.5 bg-white/[0.03] rounded-xl border border-white/10 pr-14">
                      <span className="text-slate-400 text-[11px] block mb-1">To</span>
                      <span className="text-blue-300 font-semibold break-all">{currentTemplate?.to}</span>
                    </div>

                    <div className="p-3.5 bg-white/[0.03] rounded-xl border border-white/10">
                      <span className="text-slate-400 text-[11px] block mb-1">Subject</span>
                      <span className="text-white font-semibold">{currentTemplate?.subject}</span>
                    </div>

                    <div className="p-4 rounded-xl bg-white/[0.03] border border-white/10">
                      <span className="text-slate-400 text-[11px] block mb-2">Message Body</span>
                      <pre className="whitespace-pre-wrap leading-relaxed text-slate-200 font-sans text-xs">
                        {currentTemplate?.body}
                      </pre>
                    </div>

                    <button
                      type="button"
                      onClick={() => copyTemplate(currentTemplate?.body)}
                      aria-label="Copy message body"
                      className="absolute top-5 right-5 p-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border border-white/10"
                    >
                      {copied ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
                    </button>
                  </div>
                </div>

                <div className="p-5 bg-black/40 border-t border-white/10 flex flex-col sm:flex-row flex-wrap gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleSendVerifiedRequest(selectedBroker, currentTemplate)}
                    disabled={dispatchingVerified}
                    className={`flex-1 min-w-[180px] py-3 border text-xs font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors disabled:opacity-50 ${
                      confirmVerifiedSend
                        ? 'bg-amber-500/25 border-amber-400/60 text-amber-100 hover:bg-amber-500/35'
                        : 'bg-cyan-500/15 border-cyan-500/35 hover:bg-cyan-500/25 text-cyan-200'
                    }`}
                  >
                    <ShieldCheck size={15} />
                    {dispatchingVerified
                      ? 'Sending...'
                      : confirmVerifiedSend
                        ? 'Click Again to Confirm Send'
                        : 'Send Verified Request'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGmailDraft(selectedBroker)}
                    disabled={isDrafting === selectedBroker?.[0]}
                    className="flex-1 py-3 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
                  >
                    <Copy size={15} />
                    Copy Email to Clipboard
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadEml(selectedBroker, currentTemplate)}
                    className="flex-1 py-3 bg-emerald-500/15 border border-emerald-500/30 hover:bg-emerald-500/25 text-emerald-200 text-xs font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
                  >
                    <Download size={15} />
                    Download .eml
                  </button>
                  <a
                    href={currentTemplate?.mailto}
                    className="flex-1 py-3 bg-white/5 border border-white/10 hover:bg-white/10 text-white text-xs font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors"
                  >
                    <ExternalLink size={15} />
                    Open in Mail Client
                  </a>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      <ProfileAccountModal
        open={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthError('');
        }}
        hubAuth={hubAuth}
        siteAccess={siteAccess}
        profileHubData={profileHubData}
        authError={authError}
        onGetVaultSnapshot={getVaultSnapshot}
        onApplySyncedVault={applySyncedVault}
        onBeforeSignOut={handleBeforeSignOut}
      />

      <VerificationDrawer
        open={Boolean(activeReceiptRequest)}
        requestRecord={activeReceiptRequest}
        csrfToken={hubAuth?.csrfToken || ''}
        onClose={closeReceiptDrawer}
        onReviewed={refreshCleansingRuns}
        onNotify={showToast}
      />
    </div>
  );
};

export default App;
