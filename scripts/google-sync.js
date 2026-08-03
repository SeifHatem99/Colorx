import { GoogleSheetsApiClient, SHEET_TABS, isValidUrl } from './api-client.js';
import { notify } from './notifications.js';
import { clearCache, getCache, getSettings, getSyncMeta, saveSettings, saveSyncMeta, setCache } from './storage.js';

const MASKED_TOKEN_HINT = 'Saved locally';

function now() {
  return new Date().toISOString();
}

let activeConnectionTestId = '';
let activeConnectionTestWarningTimer = null;
let activeConnectionTestButtons = false;

function devLog(...args) {
  if (document.body.dataset.devMode === 'true') {
    console.log('[google-sync]', ...args);
  }
}

function resolveAccessToken(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw === MASKED_TOKEN_HINT || /^[*•]+$/.test(raw)) {
    return getSettings().accessToken || '';
  }
  return raw;
}

function timeoutForConnection(settings) {
  const value = Number(settings?.connectionTimeout || 30000);
  return [10000, 20000, 30000, 60000].includes(value) ? value : 30000;
}

function withStageTimeout(settings, stageTimeout) {
  return { ...settings, connectionTimeout: stageTimeout };
}

function clearConnectionTestState() {
  if (activeConnectionTestWarningTimer) {
    window.clearTimeout(activeConnectionTestWarningTimer);
    activeConnectionTestWarningTimer = null;
  }
  activeConnectionTestId = '';
}

function startConnectionTestState() {
  clearConnectionTestState();
  activeConnectionTestId = `conn_${crypto.randomUUID()}`;
  activeConnectionTestWarningTimer = window.setTimeout(() => {
    if (!activeConnectionTestId) return;
    notify('warning', 'Connection test running', 'The test connection request is taking longer than expected, but it is still running.');
  }, 60000);
  return activeConnectionTestId;
}

function sanitizeUrlForDiagnostics(url, token) {
  if (!url) return '';
  try {
    const next = new URL(url);
    if (next.searchParams.has('token')) next.searchParams.set('token', '***');
    if (token && next.searchParams.has('token')) next.searchParams.set('token', '***');
    return next.toString();
  } catch {
    return String(url).replace(/([?&]token=)[^&]+/i, '$1***');
  }
}

function writeDiagnostic(entry) {
  const box = document.getElementById('connectionDiagnostics');
  if (!box || document.body.dataset.devMode !== 'true') return;
  box.hidden = false;
  box.innerHTML = `
    <div><strong>Stage:</strong> ${entry.stage || ''}</div>
    <div><strong>Request URL:</strong> ${entry.url || ''}</div>
    <div><strong>Status:</strong> ${entry.status ?? ''}</div>
    <div><strong>Redirected:</strong> ${String(Boolean(entry.redirected))}</div>
    <div><strong>Elapsed:</strong> ${entry.elapsedMs ?? ''} ms</div>
    <div><strong>Success:</strong> ${String(Boolean(entry.success))}</div>
    <div><strong>Error code:</strong> ${entry.errorCode || ''}</div>
    <div><strong>Message:</strong> ${entry.message || ''}</div>
    <div><strong>Raw response:</strong> ${entry.rawText || ''}</div>
    <div><strong>Parsed payload:</strong> ${entry.parsedPayload || ''}</div>
    <div><strong>Caller success:</strong> ${entry.callerSuccess ?? ''}</div>
    <div><strong>Return shape:</strong> ${entry.returnShape || ''}</div>
  `;
}

function stageErrorMessage(error, stage) {
  const code = String(error?.code || error?.errorCode || '').toUpperCase();
  const message = String(error?.message || error?.details?.message || '');
  if (code === 'UNAUTHORIZED') return 'Unauthorized access. Check the Access Token.';
  if (code === 'TIMEOUT') return `${stage} timed out after 30 seconds.`;
  if (code === 'NETWORK_ERROR' || message.includes('Failed to fetch')) return `Network request failed during ${stage}.`;
  if (code === 'INVALID_JSON') return `Invalid response received during ${stage}.`;
  if (code === 'SHEET_NOT_FOUND') return 'Spreadsheet could not be opened.';
  if (code === 'REQUIRED_SHEET_MISSING') return 'Required sheet is missing.';
  if (code === 'VALIDATION_ERROR') return 'Workbook validation failed.';
  if (message) return `Connection failed during ${stage}: ${message}`;
  return `Connection failed during ${stage}: Unknown error`;
}

function updateHeaderStatus(state, label, meta) {
  const button = document.getElementById('syncStatusButton');
  const syncLabel = document.getElementById('syncLabel');
  const syncMeta = document.getElementById('syncMeta');
  button.dataset.state = state;
  syncLabel.textContent = label;
  syncMeta.textContent = meta;
}

function updateConnectionPanel(meta) {
  const badge = document.getElementById('connectionBadge');
  const state = meta.connectionState || 'not-configured';
  badge.textContent = state === 'connected' ? 'Connected' : state === 'connecting' ? 'Connecting' : state === 'offline' ? 'Offline' : state === 'error' ? 'Error' : 'Not Configured';
  badge.dataset.state = state;
  document.getElementById('apiStatus').textContent = meta.apiStatus || 'API idle';
  document.getElementById('lastSuccess').textContent = meta.lastSuccess || 'Never';
  document.getElementById('lastFailure').textContent = meta.lastFailure || 'Never';
  document.getElementById('spreadsheetName').textContent = meta.spreadsheetName || 'Not loaded';
  document.getElementById('masterCacheStatus').textContent = meta.masterCacheStatus || 'Empty';
  document.getElementById('onlineState').textContent = navigator.onLine ? 'Online' : 'Offline';
  document.getElementById('connectionNote').textContent = meta.connectionNote || 'Ready';
}

function bindOnlineState(syncState) {
  function refresh() {
    syncState.online = navigator.onLine;
    const meta = getSyncMeta();
    meta.connectionState = navigator.onLine ? meta.connectionState : 'offline';
    meta.apiStatus = navigator.onLine ? meta.apiStatus : 'Offline';
    saveSyncMeta(meta);
    updateConnectionPanel(meta);
    updateHeaderStatus(meta.connectionState, meta.connectionState === 'offline' ? 'Offline' : (meta.connectionState || 'Not Configured').replace(/^\w/, (m) => m.toUpperCase()), navigator.onLine ? meta.apiStatus : 'Browser offline');
  }
  window.addEventListener('online', () => {
    notify('success', 'Sync restored', 'Browser connection restored.');
    refresh();
  });
  window.addEventListener('offline', () => {
    notify('warning', 'Offline mode', 'Browser is offline. Cached data remains available.');
    refresh();
  });
  refresh();
}

function buildClient(overrides = {}) {
  const settings = { ...getSettings(), ...overrides };
  devLog('accessTokenExists:', Boolean(settings.accessToken), 'accessTokenLength:', String(settings.accessToken || '').length);
  return new GoogleSheetsApiClient(settings);
}

function normalizeSettings(formValues) {
  const existing = getSettings();
  return {
    webAppUrl: formValues.webAppUrl.trim(),
    accessToken: resolveAccessToken(formValues.accessToken),
    spreadsheetId: formValues.spreadsheetId.trim(),
    connectionTimeout: Number(formValues.connectionTimeout) || 10000,
    autoSyncEnabled: Boolean(formValues.autoSyncEnabled),
    mockModeEnabled: Boolean(formValues.mockModeEnabled),
    currentUserName: existing.currentUserName || '',
    currentUserEmail: existing.currentUserEmail || '',
    enablePermanentDelete: Boolean(existing.enablePermanentDelete),
    autoRefreshInterval: Number(existing.autoRefreshInterval || 0),
    offlineQueueEnabled: Boolean(existing.offlineQueueEnabled),
    confirmBeforeArchive: Boolean(existing.confirmBeforeArchive),
  };
}

async function testConnection(options = {}) {
  const settings = normalizeSettings(options);
  if (!settings.mockModeEnabled && !isValidUrl(settings.webAppUrl)) {
    throw Object.assign(new Error('Invalid Apps Script URL'), { code: 'INVALID_WEB_APP_URL' });
  }
  const testRunId = startConnectionTestState();
  const meta = getSyncMeta();
  meta.connectionState = 'connecting';
  meta.apiStatus = 'Connecting to Google Sheets...';
  saveSyncMeta(meta);
  updateHeaderStatus('connecting', 'Connecting', 'Connecting to Google Sheets...');
  updateConnectionPanel(meta);
  try {
    const client = new GoogleSheetsApiClient(settings);
    updateHeaderStatus('connecting', 'Connecting', 'Connecting to Google Sheets...');
    const result = await client.connectionCheck();
    const payload = result?.payload || {};
    const metaInfo = result?.meta || {};
    const data = payload.data || {};
    devLog('stage:', 'connectionCheck', 'requestStartTime:', now(), 'requestEndTime:', now(), 'elapsedMs:', metaInfo.elapsedMs, 'responseUrl:', sanitizeUrlForDiagnostics(metaInfo.url, settings.accessToken), 'status:', metaInfo.status, 'redirected:', metaInfo.redirected, 'abortError:', false);
    devLog('stage result:', 'connectionCheck', 'success:', payload.success, 'errorCode:', payload.errorCode || null, 'raw response text:', result?.rawText || '');
    writeDiagnostic({
      stage: 'connectionCheck',
      url: sanitizeUrlForDiagnostics(metaInfo.url, settings.accessToken),
      status: metaInfo.status,
      redirected: metaInfo.redirected,
      elapsedMs: metaInfo.elapsedMs,
      success: payload.success,
      errorCode: payload.errorCode || '',
      message: payload.message || '',
      rawText: (result?.rawText || '').slice(0, 800),
      parsedPayload: JSON.stringify(payload).slice(0, 800),
      callerSuccess: Boolean(payload.success),
      returnShape: '{ payload, meta, rawText }',
    });
    if (!payload.success) {
      throw Object.assign(new Error(payload.message || 'Connection check failed'), { code: payload.errorCode || 'API_ERROR', details: payload.details || {} });
    }
    const missingTabs = Array.isArray(data.missingTabs) ? data.missingTabs : [];
    const missingHeaders = data.missingHeaders && typeof data.missingHeaders === 'object' ? data.missingHeaders : {};
    const hasStructureIssues = missingTabs.length > 0 || Object.keys(missingHeaders).length > 0;
    const workbookName = data.spreadsheetName || '';
    const nextMeta = {
      ...meta,
      lastSuccess: now(),
      lastFailure: '',
      spreadsheetName: workbookName,
      apiStatus: 'Live',
      connectionState: 'connected',
      masterCacheStatus: meta.masterCacheStatus || 'Empty',
      connectionNote: hasStructureIssues ? 'Live connection verified with workbook issues' : 'Live connection verified',
    };
    saveSyncMeta(nextMeta);
    updateHeaderStatus('connected', 'Live', workbookName || 'Google Sheets connected');
    updateConnectionPanel(nextMeta);
    clearConnectionTestState();
    if (hasStructureIssues) {
      notify('warning', 'Workbook setup required', `Missing tabs: ${missingTabs.join(', ') || 'none'}.`);
      return { success: true, testRunId, connection: result, structureIssues: { missingTabs, missingHeaders } };
    }
    notify('success', 'Connection successful', 'Google Sheets connection verified.');
    return { success: true, testRunId, connection: result };
  } catch (error) {
    const userMessage = stageErrorMessage(error, 'connectionCheck');
    const failedMeta = getSyncMeta();
    failedMeta.lastFailure = now();
    failedMeta.connectionState = navigator.onLine ? 'error' : 'offline';
    failedMeta.apiStatus = userMessage;
    saveSyncMeta(failedMeta);
    updateConnectionPanel(failedMeta);
    updateHeaderStatus(failedMeta.connectionState, failedMeta.connectionState === 'offline' ? 'Offline' : 'Error', userMessage);
    notify('error', 'Connection failed', userMessage);
    throw Object.assign(new Error(userMessage), { code: error.code || 'API_ERROR' });
  } finally {
    clearConnectionTestState();
  }
}

async function refreshMaterialMaster() {
  const client = buildClient();
  const response = await client.getMaterialMaster();
  const rows = Array.isArray(response?.data) ? response.data : [];
  setCache('materialMaster', rows);
  const meta = getSyncMeta();
  meta.masterCacheStatus = rows.length ? `${rows.length} cached` : 'Empty';
  meta.apiStatus = 'Material master cached';
  meta.lastSuccess = now();
  saveSyncMeta(meta);
  updateConnectionPanel(meta);
  notify('success', 'Cache refreshed', `Cached ${rows.length} material master records.`);
  return rows;
}

function loadCachedMaterialMaster() {
  const cache = getCache('materialMaster');
  return cache?.value || [];
}

function clearMaterialCache() {
  clearCache('materialMaster');
  const meta = getSyncMeta();
  meta.masterCacheStatus = 'Empty';
  saveSyncMeta(meta);
  updateConnectionPanel(meta);
  notify('info', 'Cache cleared', 'Local material master cache cleared.');
}

function syncFormToUI() {
  const settings = getSettings();
  document.getElementById('webAppUrl').value = settings.webAppUrl || '';
  const tokenInput = document.getElementById('accessToken');
  tokenInput.value = '';
  tokenInput.placeholder = settings.accessToken ? MASKED_TOKEN_HINT : 'Token stored locally for prototype use';
  tokenInput.dataset.hasToken = settings.accessToken ? 'true' : 'false';
  document.getElementById('spreadsheetId').value = settings.spreadsheetId || '';
  document.getElementById('connectionTimeout').value = String(settings.connectionTimeout || 10000);
  document.getElementById('autoSyncEnabled').checked = Boolean(settings.autoSyncEnabled);
  document.getElementById('mockModeEnabled').checked = Boolean(settings.mockModeEnabled);
}

function readForm() {
  return {
    webAppUrl: document.getElementById('webAppUrl').value,
    accessToken: document.getElementById('accessToken').value,
    spreadsheetId: document.getElementById('spreadsheetId').value,
    connectionTimeout: document.getElementById('connectionTimeout').value,
    autoSyncEnabled: document.getElementById('autoSyncEnabled').checked,
    mockModeEnabled: document.getElementById('mockModeEnabled').checked,
  };
}

function saveConnectionSettings() {
  const settings = normalizeSettings(readForm());
  saveSettings(settings);
  const tokenInput = document.getElementById('accessToken');
  tokenInput.value = '';
  tokenInput.type = 'password';
  tokenInput.placeholder = settings.accessToken ? MASKED_TOKEN_HINT : 'Token stored locally for prototype use';
  tokenInput.dataset.hasToken = settings.accessToken ? 'true' : 'false';
  document.getElementById('toggleToken').textContent = 'Show';
  const meta = getSyncMeta();
  meta.connectionState = settings.mockModeEnabled ? 'not-configured' : meta.connectionState;
  meta.apiStatus = settings.mockModeEnabled ? 'Mock mode configured' : meta.apiStatus;
  saveSyncMeta(meta);
  updateConnectionPanel(meta);
  notify('success', 'Settings saved', 'Connection settings were saved locally.');
  return settings;
}

function resetConnectionSettings() {
  const defaults = {
    webAppUrl: '',
    accessToken: '',
    spreadsheetId: '',
    connectionTimeout: 10000,
    autoSyncEnabled: false,
    mockModeEnabled: true,
  };
  saveSettings(defaults);
  syncFormToUI();
  notify('info', 'Settings reset', 'Connection settings restored to defaults.');
}

function initTokenToggle() {
  const button = document.getElementById('toggleToken');
  const input = document.getElementById('accessToken');
  button.addEventListener('click', () => {
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    button.textContent = hidden ? 'Hide' : 'Show';
    if (hidden && input.dataset.hasToken === 'true' && !input.value) {
      input.value = MASKED_TOKEN_HINT;
    }
  });
}

function initSetupDialog() {
  const dialog = document.getElementById('setupDialog');
  document.getElementById('setupGuideButton').addEventListener('click', () => dialog.showModal());
  document.getElementById('closeSetup').addEventListener('click', () => dialog.close());
}

function initSettingsActions(syncState) {
  document.getElementById('testConnectionButton').addEventListener('click', async () => {
    const button = document.getElementById('testConnectionButton');
    if (syncState.busy) return;
    try {
      syncState.busy = true;
      button.disabled = true;
      const settings = normalizeSettings(readForm());
      updateHeaderStatus('connecting', 'Connecting', 'Connecting to Google Sheets...');
      const result = await testConnection(settings);
      const payload = result?.connection?.payload || {};
      const data = payload.data || {};
      if (data.requiredTabsValid === false || Object.keys(data.missingHeaders || {}).length > 0 || (data.missingTabs || []).length > 0) {
        const missingTabs = Array.isArray(data.missingTabs) ? data.missingTabs.join(', ') : '';
        const missingHeaders = data.missingHeaders && typeof data.missingHeaders === 'object' ? Object.entries(data.missingHeaders).map(([sheet, headers]) => `${sheet}: ${Array.isArray(headers) ? headers.join(', ') : ''}`).join(' | ') : '';
        const detail = [missingTabs ? `Missing tabs: ${missingTabs}` : '', missingHeaders ? `Missing headers: ${missingHeaders}` : ''].filter(Boolean).join(' ');
        notify('warning', 'Workbook setup required', detail || 'Workbook structure has missing tabs or headers.');
      }
    } catch (error) {
      const meta = getSyncMeta();
      meta.lastFailure = now();
      meta.connectionState = navigator.onLine ? 'error' : 'offline';
      meta.apiStatus = error.message || 'API error';
      saveSyncMeta(meta);
      updateConnectionPanel(meta);
      updateHeaderStatus(meta.connectionState, meta.connectionState === 'offline' ? 'Offline' : 'Error', error.message || 'Connection failed');
      notify('error', 'Connection failed', error.message || 'Unable to connect.');
    } finally {
      syncState.busy = false;
      button.disabled = false;
    }
  });

  document.getElementById('saveSettingsButton').addEventListener('click', () => saveConnectionSettings());
  document.getElementById('resetSettingsButton').addEventListener('click', () => resetConnectionSettings());
  document.getElementById('refreshMasterDataButton').addEventListener('click', async () => {
    try {
      updateHeaderStatus('syncing', 'Syncing', 'Refreshing material master');
      const rows = await refreshMaterialMaster();
      updateHeaderStatus('connected', 'Connected', `${rows.length} master records cached`);
    } catch (error) {
      notify('error', 'API error', error.message || 'Failed to refresh master data.');
    }
  });
  document.getElementById('clearCacheButton').addEventListener('click', clearMaterialCache);
  document.getElementById('syncStatusButton').addEventListener('click', () => document.getElementById('settingsButton').click());
}

function initDashboardConnectionCard() {
  const card = document.createElement('article');
  card.className = 'panel system-status-card';
  card.innerHTML = `
    <div class="panel-header">
      <h2>System Status</h2>
      <span class="panel-badge" id="systemModeBadge">Mock Mode</span>
    </div>
    <div class="status-list">
      <div><dt>Google Sheets</dt><dd id="dashSheetsStatus">Not Configured</dd></div>
      <div><dt>API status</dt><dd id="dashApiStatus">Idle</dd></div>
      <div><dt>Last sync</dt><dd id="dashLastSync">Never</dd></div>
      <div><dt>Master data cache</dt><dd id="dashMasterCache">Empty</dd></div>
      <div><dt>Network</dt><dd id="dashNetworkStatus">Unknown</dd></div>
    </div>
  `;
  const dashboard = document.getElementById('dashboard');
  dashboard.insertBefore(card, dashboard.querySelector('#kpiGrid'));
}

function getConnectionModeLabel() {
  const settings = getSettings();
  const meta = getSyncMeta();
  if (settings.mockModeEnabled) return 'MOCK MODE';
  if (meta.connectionState === 'connected') return 'LIVE DATA';
  if (meta.connectionState === 'offline') return 'OFFLINE';
  return 'NOT CONFIGURED';
}

function mirrorDashboardState(meta) {
  const refs = {
    dashSheetsStatus: document.getElementById('dashSheetsStatus'),
    dashApiStatus: document.getElementById('dashApiStatus'),
    dashLastSync: document.getElementById('dashLastSync'),
    dashMasterCache: document.getElementById('dashMasterCache'),
    dashNetworkStatus: document.getElementById('dashNetworkStatus'),
    systemModeBadge: document.getElementById('systemModeBadge'),
  };
  if (!refs.dashSheetsStatus) return;
  refs.dashSheetsStatus.textContent = meta.connectionState === 'connected' ? meta.spreadsheetName || 'Connected' : (meta.connectionState || 'Not Configured');
  refs.dashApiStatus.textContent = meta.apiStatus || 'Idle';
  refs.dashLastSync.textContent = meta.lastSuccess || 'Never';
  refs.dashMasterCache.textContent = meta.masterCacheStatus || 'Empty';
  refs.dashNetworkStatus.textContent = navigator.onLine ? 'Online' : 'Offline';
  refs.systemModeBadge.textContent = getConnectionModeLabel();
}

function initializeConnectionUi() {
  syncFormToUI();
  initTokenToggle();
  initSetupDialog();
  initDashboardConnectionCard();
  initSettingsActions({});
  const meta = getSyncMeta();
  updateConnectionPanel(meta);
  updateHeaderStatus(meta.connectionState || 'not-configured', meta.connectionState === 'connected' ? 'Connected' : meta.connectionState === 'offline' ? 'Offline' : 'Not Configured', meta.connectionNote || 'Mock mode ready');
  mirrorDashboardState(meta);
  document.getElementById('mockModeEnabled').addEventListener('change', () => {
    const settings = normalizeSettings(readForm());
    saveSettings(settings);
    const nextMeta = getSyncMeta();
    nextMeta.connectionState = settings.mockModeEnabled ? 'not-configured' : nextMeta.connectionState;
    saveSyncMeta(nextMeta);
    mirrorDashboardState(nextMeta);
    updateConnectionPanel(nextMeta);
  });
  clearConnectionTestState();
  devLog('accessTokenExists:', Boolean(getSettings().accessToken), 'accessTokenLength:', String(getSettings().accessToken || '').length);
}

export {
  bindOnlineState,
  clearMaterialCache,
  initializeConnectionUi,
  loadCachedMaterialMaster,
  mirrorDashboardState,
  refreshMaterialMaster,
  saveConnectionSettings,
  testConnection,
  updateConnectionPanel,
  updateHeaderStatus,
};
