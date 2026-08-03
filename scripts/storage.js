const STORAGE_PREFIX = 'clorox.procurement.portal.';
const SETTINGS_SCHEMA_VERSION = 2;
const CACHE_VERSION = 1;

function key(name) {
  return `${STORAGE_PREFIX}${name}`;
}

function safeParse(value, fallback = null) {
  if (value == null) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function getJSON(name, fallback = null) {
  return safeParse(localStorage.getItem(key(name)), fallback);
}

function setJSON(name, value) {
  localStorage.setItem(key(name), JSON.stringify(value));
}

function getText(name, fallback = '') {
  return localStorage.getItem(key(name)) ?? fallback;
}

function setText(name, value) {
  localStorage.setItem(key(name), value);
}

function remove(name) {
  localStorage.removeItem(key(name));
}

function getSettings() {
  const defaults = {
    webAppUrl: '',
    accessToken: '',
    spreadsheetId: '',
    connectionTimeout: 30000,
    autoSyncEnabled: false,
    mockModeEnabled: true,
    currentUserName: '',
    currentUserEmail: '',
    enablePermanentDelete: false,
    autoRefreshInterval: 0,
    offlineQueueEnabled: true,
    confirmBeforeArchive: true,
  };
  const stored = getJSON('settings', null);
  if (!stored || typeof stored !== 'object') {
    return { ...defaults };
  }
  const migrated = {
    ...defaults,
    ...stored,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    accessToken: String(stored.accessToken || '').trim(),
    connectionTimeout: [10000, 20000, 30000, 60000].includes(Number(stored.connectionTimeout)) ? Number(stored.connectionTimeout) : 30000,
  };
  if (migrated.accessToken === '••••••••' || migrated.accessToken === '********' || migrated.accessToken === 'Saved locally') {
    migrated.accessToken = defaults.accessToken;
  }
  return migrated;
}

function saveSettings(settings) {
  const current = getSettings();
  setJSON('settings', {
    ...current,
    ...settings,
    accessToken: Object.prototype.hasOwnProperty.call(settings, 'accessToken')
      ? String(settings.accessToken ?? '')
      : current.accessToken,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
  });
}

function getTheme() {
  return getText('theme', 'light');
}

function setTheme(theme) {
  setText('theme', theme);
}

function getSidebarState() {
  return getText('sidebarState', 'expanded');
}

function setSidebarState(state) {
  setText('sidebarState', state);
}

function getSyncMeta() {
  return getJSON('syncMeta', {
    lastSuccess: null,
    lastFailure: null,
    spreadsheetName: '',
    apiStatus: 'Not Configured',
    connectionState: 'not-configured',
    masterCacheStatus: 'Empty',
    pendingQueueCount: 0,
    failedQueueCount: 0,
    lastError: '',
    lastErrorCode: '',
    lastSyncedOrderNumber: '',
  });
}

function saveSyncMeta(meta) {
  setJSON('syncMeta', meta);
}

function getCache(name) {
  const payload = getJSON(`cache.${name}`, null);
  if (!payload || payload.version !== CACHE_VERSION) return null;
  return payload;
}

function setCache(name, value) {
  setJSON(`cache.${name}`, {
    version: CACHE_VERSION,
    savedAt: new Date().toISOString(),
    value,
  });
}

function getRecentSearches() {
  return getJSON('recentSearches', []);
}

function pushRecentSearch(query) {
  const normalized = String(query ?? '').trim();
  if (!normalized) return getRecentSearches();
  const next = [normalized, ...getRecentSearches().filter((item) => String(item || '').trim().toLowerCase() !== normalized.toLowerCase())].slice(0, 5);
  setJSON('recentSearches', next);
  return next;
}

function clearRecentSearches() {
  remove('recentSearches');
}

function clearCache(name) {
  remove(`cache.${name}`);
}

function getQueue() {
  return getJSON('offlineQueue', []);
}

function saveQueue(queue) {
  setJSON('offlineQueue', queue);
}

function createQueueRecord(action, payload) {
  return {
    id: `queue_${crypto.randomUUID()}`,
    action,
    entityId: payload?.order?.recordId || payload?.recordId || '',
    payload,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'pending',
    attempts: 0,
    lastError: '',
  };
}

export {
  CACHE_VERSION,
  SETTINGS_SCHEMA_VERSION,
  createQueueRecord,
  clearCache,
  clearRecentSearches,
  getCache,
  getQueue,
  getSettings,
  getRecentSearches,
  getSidebarState,
  getSyncMeta,
  getTheme,
  saveQueue,
  saveSettings,
  saveSyncMeta,
  pushRecentSearch,
  setCache,
  setSidebarState,
  setTheme,
};
