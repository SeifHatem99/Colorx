const SHEET_TABS = {
  orders: 'Orders',
  materialMaster: 'Material Master',
  referenceLists: 'Reference Lists',
  auditLog: 'Audit Log',
  settings: 'Settings',
};

function isValidUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol);
  } catch {
    return false;
  }
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function devLog(...args) {
  if (document.body?.dataset?.devMode === 'true') {
    console.log('[api-client]', ...args);
  }
}

function stageMeta(stage, response, startedAt) {
  return {
    stage,
    status: response.status,
    url: response.url,
    redirected: response.redirected,
    elapsedMs: Math.round(performance.now() - startedAt),
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 30000, stage = 'unknown') {
  const startedAt = performance.now();
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    devLog('stage start:', stage, 'requestStartTime:', new Date().toISOString(), 'timeoutMs:', timeoutMs);
    const fetchOptions = { ...options, signal: controller.signal, redirect: 'follow', cache: 'no-store' };
    const response = await fetch(url, fetchOptions);
    const text = await response.text();
    const data = safeJson(text);
    devLog(
      'stage end:',
      stage,
      'requestEndTime:',
      new Date().toISOString(),
      'elapsedMs:',
      Math.round(performance.now() - startedAt),
      'response.status:',
      response.status,
      'response.url:',
      response.url,
      'response.redirected:',
      response.redirected,
      'abortError:',
      false,
    );
    devLog('response.text:', text);
    devLog('parsed.response:', data?.success, data?.errorCode || null);
    if (!response.ok) {
      const message = data?.message || response.statusText || 'Request failed';
      throw Object.assign(new Error(message), {
        code: data?.errorCode || `HTTP_${response.status}`,
        details: { ...(data || {}), status: response.status, url: response.url, redirected: response.redirected, responseText: text },
      });
    }
    if (!data || typeof data !== 'object') throw Object.assign(new Error('Invalid API response'), { code: 'INVALID_API_RESPONSE' });
    return { payload: data, meta: stageMeta(stage, response, startedAt), rawText: text };
  } catch (error) {
    devLog(
      'stage end:',
      stage,
      'requestEndTime:',
      new Date().toISOString(),
      'elapsedMs:',
      Math.round(performance.now() - startedAt),
      'abortError:',
      error.name === 'AbortError',
    );
    if (error.name === 'AbortError') {
      const timeoutError = new Error('Request timed out');
      timeoutError.code = 'TIMEOUT';
      throw timeoutError;
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchWithoutTimeout(url, options = {}, stage = 'unknown') {
  const startedAt = performance.now();
  const response = await fetch(url, { ...options, redirect: 'follow', cache: 'no-store' });
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    const error = new Error(`Invalid JSON response during ${stage}`);
    error.code = 'INVALID_JSON';
    error.details = { stage, status: response.status, url: response.url, bodyPreview: text.slice(0, 300) };
    throw error;
  }
  return { payload, meta: stageMeta(stage, response, startedAt), rawText: text };
}

async function requestJson(url, options = {}, timeoutMs = 30000, stageName = 'request') {
  const result = await fetchWithTimeout(url, options, timeoutMs, stageName);
  return result.payload;
}

function mockResponse(success, message, data = {}, errorCode = null, details = {}) {
  return {
    success,
    message,
    data,
    errorCode,
    details,
    timestamp: new Date().toISOString(),
  };
}

function mockHeaders() {
  return {
    orders: [
      'Order#','Issuing date','Supplier Name','Material Code','Manufacture description',
      'Supplier Description','Quantity','Unit','Delivery Term','RDD','Status','ETS / ETD','ETA','ATA',
      'Arrived at warehouse',
    ],
    materialMaster: ['Material Code','Manufacture Description','Supplier Description','Supplier Name','Unit','Item Group','Category','Active','Last Updated'],
    referenceLists: ['List Type','Value','Display Order','Active'],
    auditLog: ['Audit ID','Timestamp','User','Action','Entity Type','Entity ID','Previous Value','New Value','Source'],
    settings: ['Setting Key','Setting Value','Description','Updated At'],
  };
}

function mockData() {
  return {
    spreadsheetName: 'Clorox Procurement Orders Tracker',
    sheetHeaders: mockHeaders(),
    settings: { autoSyncEnabled: true, mockModeEnabled: true },
    referenceLists: [
      { listType: 'Order Status', value: 'Open', displayOrder: 1, active: true },
      { listType: 'Order Status', value: 'In Transit', displayOrder: 2, active: true },
      { listType: 'Delivery Term', value: 'FOB', displayOrder: 1, active: true },
    ],
    materialMaster: [
      { materialCode: 'MAT-1001', manufactureDescription: 'Cleaning Solution', supplierDescription: 'Industrial cleaner', supplierName: 'Clorox Supply Co.', unit: 'EA', itemGroup: 'Chemicals', category: 'Maintenance', active: true, lastUpdated: new Date().toISOString() },
      { materialCode: 'MAT-2002', manufactureDescription: 'Packaging Tape', supplierDescription: 'Heavy duty tape', supplierName: 'Acme Packaging', unit: 'RL', itemGroup: 'Packaging', category: 'Operations', active: true, lastUpdated: new Date().toISOString() },
    ],
    orders: [],
  };
}

class GoogleSheetsApiClient {
  constructor(config = {}) {
    this.config = config;
  }

  async callWithMeta(action, method = 'GET', body = null, options = {}) {
    if (this.config.mockModeEnabled) {
      const payload = await this.mockCall(action, body);
      return { payload, meta: { stage: action, status: 200, url: 'mock://local', redirected: false, elapsedMs: 0 } };
    }
    if (!isValidUrl(this.config.webAppUrl)) {
      throw Object.assign(new Error('Invalid Apps Script URL'), { code: 'INVALID_WEB_APP_URL' });
    }
    const url = new URL(this.config.webAppUrl);
    url.searchParams.set('action', action);
    if (this.config.accessToken && method === 'GET') url.searchParams.set('token', this.config.accessToken);
    if (this.config.spreadsheetId) url.searchParams.set('spreadsheetId', this.config.spreadsheetId);
    devLog('getRequestHasToken:', method === 'GET' ? url.searchParams.has('token') : Boolean(this.config.accessToken), 'accessTokenExists:', Boolean(this.config.accessToken), 'accessTokenLength:', String(this.config.accessToken || '').length);
    if (method === 'GET') {
      devLog('requestUrl:', url.toString());
      return fetchWithTimeout(url.toString(), { method: 'GET', mode: 'cors' }, options.timeout ?? this.config.connectionTimeout, action);
    }
    devLog('postHasToken:', Boolean(this.config.accessToken));
    return fetchWithTimeout(url.toString(), {
      method: 'POST',
      mode: 'cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: this.config.accessToken, spreadsheetId: this.config.spreadsheetId, ...body }),
    }, options.timeout ?? this.config.connectionTimeout, action);
  }

  async call(action, method = 'GET', body = null, options = {}) {
    const result = await this.callWithMeta(action, method, body, options);
    return result.payload;
  }

  async connectionCheck(options = {}) {
    if (this.config.mockModeEnabled) {
      const payload = await this.mockCall('connectionCheck', null);
      return { payload, meta: { stage: 'connectionCheck', status: 200, url: 'mock://local', redirected: false, elapsedMs: 0 }, rawText: JSON.stringify(payload) };
    }
    if (!isValidUrl(this.config.webAppUrl)) {
      throw Object.assign(new Error('Invalid Apps Script URL'), { code: 'INVALID_WEB_APP_URL' });
    }
    const url = new URL(this.config.webAppUrl);
    url.searchParams.set('action', 'connectionCheck');
    if (this.config.accessToken) url.searchParams.set('token', this.config.accessToken);
    if (this.config.spreadsheetId) url.searchParams.set('spreadsheetId', this.config.spreadsheetId);
    devLog('getRequestHasToken:', url.searchParams.has('token'), 'accessTokenExists:', Boolean(this.config.accessToken), 'accessTokenLength:', String(this.config.accessToken || '').length, 'tokenIncludedInRequest:', url.searchParams.has('token'));
    devLog('requestUrl:', url.toString());
    return fetchWithoutTimeout(url.toString(), { method: 'GET', mode: 'cors' }, 'connectionCheck');
  }

  async mockCall(action, body = null) {
    const data = mockData();
    switch (action) {
      case 'health':
        return mockResponse(true, 'Connection successful', { mode: 'mock' });
      case 'getWorkbookInfo':
        return mockResponse(true, 'Workbook info loaded', {
          spreadsheetName: data.spreadsheetName,
          spreadsheetId: this.config.spreadsheetId || 'mock-spreadsheet-id',
          tabs: Object.values(SHEET_TABS),
        });
      case 'getSheetHeaders':
        return mockResponse(true, 'Headers loaded', data.sheetHeaders);
      case 'getSettings':
        return mockResponse(true, 'Settings loaded', data.settings);
      case 'getReferenceLists':
        return mockResponse(true, 'Reference lists loaded', data.referenceLists);
      case 'getMaterialMaster':
        return mockResponse(true, 'Material master loaded', data.materialMaster);
      case 'createMaterial':
      case 'updateMaterial':
      case 'deactivateMaterial':
      case 'duplicateMaterial':
        return mockResponse(true, `${action} completed`, { material: body.material || body });
      case 'createReferenceValue':
      case 'updateReferenceValue':
      case 'deactivateReferenceValue':
        return mockResponse(true, `${action} completed`, { reference: body.reference || body });
      case 'configureWorkbookVisibility':
        return mockResponse(true, 'Workbook visibility configured', { report: [] });
      case 'validateWorkbookVisibility':
        return mockResponse(true, 'Workbook visibility validated', { visibleTabs: ['Orders'], hiddenTabs: ['Material Master', 'Reference Lists', 'Order Metadata', 'Audit Log', 'Settings'] });
      case 'getOrders':
        return mockResponse(true, 'Orders loaded', data.orders);
      case 'getOrder':
        return mockResponse(true, 'Order loaded', { order: data.orders[0] || null });
      case 'connectionCheck':
        return mockResponse(true, 'Connection verified', {
          status: 'live',
          spreadsheetName: data.spreadsheetName,
          spreadsheetId: this.config.spreadsheetId || 'mock-spreadsheet-id',
          requiredTabsValid: true,
          missingTabs: [],
          missingHeaders: {},
          tabs: Object.values(SHEET_TABS),
        });
      case 'testWrite':
        return mockResponse(true, 'Test write successful', { written: true });
      case 'createOrder':
      case 'updateOrder':
      case 'updateOrderStatus':
      case 'archiveOrder':
      case 'restoreOrder':
      case 'deleteOrder':
      case 'appendAuditLog':
        return mockResponse(true, `${action} completed`, { action, payload: body });
      default:
        throw Object.assign(new Error('Action not allowed'), { code: 'ACTION_NOT_ALLOWED' });
    }
  }

  async health(options = {}) { return this.call('health', 'GET', null, options); }
  async getWorkbookInfo(options = {}) { return this.call('getWorkbookInfo', 'GET', null, options); }
  async getSheetHeaders(options = {}) { return this.call('validateWorkbookStructure', 'GET', null, options); }
  async getSettings(options = {}) { return this.call('getSettings', 'GET', null, options); }
  async getReferenceLists(options = {}) { return this.call('getReferenceLists', 'GET', null, options); }
  async getMaterialMaster(options = {}) { return this.call('getMaterialMaster', 'GET', null, options); }
  async createMaterial(payload = {}, options = {}) { return this.call('createMaterial', 'POST', payload, options); }
  async updateMaterial(payload = {}, options = {}) { return this.call('updateMaterial', 'POST', payload, options); }
  async deactivateMaterial(payload = {}, options = {}) { return this.call('deactivateMaterial', 'POST', payload, options); }
  async duplicateMaterial(payload = {}, options = {}) { return this.call('duplicateMaterial', 'POST', payload, options); }
  async createReferenceValue(payload = {}, options = {}) { return this.call('createReferenceValue', 'POST', payload, options); }
  async updateReferenceValue(payload = {}, options = {}) { return this.call('updateReferenceValue', 'POST', payload, options); }
  async deactivateReferenceValue(payload = {}, options = {}) { return this.call('deactivateReferenceValue', 'POST', payload, options); }
  async configureWorkbookVisibility(payload = {}, options = {}) { return this.call('configureWorkbookVisibility', 'POST', payload, options); }
  async validateWorkbookVisibility(options = {}) { return this.call('validateWorkbookVisibility', 'GET', null, options); }
  async getOrders(options = {}) { return this.call('getOrders', 'GET', null, options); }
  async getOrder(payload = {}, options = {}) { return this.call('getOrder', 'POST', payload, options); }
  async getAuditLog(options = {}) { return this.call('getAuditLog', 'GET', null, options); }
  async testWrite(payload = {}, options = {}) { return this.call('testWrite', 'POST', payload, options); }
  async createOrder(payload = {}, options = {}) { return this.call('createOrder', 'POST', payload, options); }
  async updateOrder(payload = {}, options = {}) { return this.call('updateOrder', 'POST', payload, options); }
  async archiveOrder(payload = {}, options = {}) { return this.call('archiveOrder', 'POST', payload, options); }
  async restoreOrder(payload = {}, options = {}) { return this.call('restoreOrder', 'POST', payload, options); }
  async deleteOrder(payload = {}, options = {}) { return this.call('deleteOrder', 'POST', payload, options); }
  async updateOrderStatus(payload = {}, options = {}) { return this.call('updateOrderStatus', 'POST', payload, options); }
  async appendAuditLog(payload = {}, options = {}) { return this.call('appendAuditLog', 'POST', payload, options); }
}

export { GoogleSheetsApiClient, SHEET_TABS, isValidUrl, fetchWithTimeout, requestJson };
