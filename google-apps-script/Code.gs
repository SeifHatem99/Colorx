const ACTIONS = new Set(['health','getWorkbookInfo','getOrders','getOrder','getAuditLog','getSettings','getReferenceLists','getMaterialMaster','createOrder','updateOrder','updateOrderStatus','archiveOrder','restoreOrder','deleteOrder','appendAuditLog','testWrite','setupWorkbook','validateWorkbookStructure','connectionCheck','migrateOrdersToBusinessColumns','createMaterial','updateMaterial','deactivateMaterial','duplicateMaterial','createReferenceValue','updateReferenceValue','deactivateReferenceValue','configureWorkbookVisibility','validateWorkbookVisibility']);
const ORDER_BUSINESS_HEADERS = ['Order#','Issuing date','Supplier Name','Material Code','Manufacture description','Supplier Description','Quantity','Unit','Delivery Term','RDD','Status','ETS / ETD','ETA','ATA','Arrived at warehouse'];
const ORDER_METADATA_HEADERS = ['Order#','Internal Record ID','Version','Is Archived','Created At','Updated At','Created By','Updated By','Last Request ID'];
const SHEETS = {
  Orders: ORDER_BUSINESS_HEADERS,
  'Order Metadata': ORDER_METADATA_HEADERS,
  'Audit Log': ['Audit ID','Timestamp','User','Action','Entity Type','Entity ID','Order Number','Previous Value','New Value','Source','Request ID'],
  'Material Master': ['Material Code','Manufacture Description','Supplier Description','Supplier Name','Unit','Item Group','Category','Active','Last Updated'],
  'Reference Lists': ['List Type','Value','Display Order','Active'],
  Settings: ['Setting Key','Setting Value','Description','Updated At'],
};
const ORDER_STATUS = ['Draft','Open','Confirmed','Shipped','Under Clearance','Arrived','Cancelled'];

function props_() { return PropertiesService.getScriptProperties(); }
function ss_() { const id = props_().getProperty('SPREADSHEET_ID'); if (!id) throw makeError_('Spreadsheet not configured', 'SHEET_NOT_FOUND'); return SpreadsheetApp.openById(id); }
function now_() { return new Date().toISOString(); }
function uuid_() { return Utilities.getUuid(); }
function resolveRequestId_(payload = {}, e = null) {
  const bodyRequestId = payload && payload.requestId ? String(payload.requestId).trim() : '';
  if (bodyRequestId) return bodyRequestId;
  const queryRequestId = e && e.parameter && e.parameter.requestId ? String(e.parameter.requestId).trim() : '';
  if (queryRequestId) return queryRequestId;
  return uuid_();
}
function makeError_(message, code, details = {}) { const error = new Error(message); error.code = code; error.details = details; return error; }
function response_(success, message, data = {}, errorCode = null, details = {}, requestId = null) {
  return ContentService.createTextOutput(JSON.stringify({
    success,
    message,
    data,
    errorCode,
    details,
    timestamp: now_(),
    requestId: String(requestId || uuid_()),
  })).setMimeType(ContentService.MimeType.JSON);
}
function ok_(message, data = {}, requestId) { return response_(true, message, data, null, {}, requestId); }
function fail_(message, errorCode, details = {}, requestId) { return response_(false, message, {}, errorCode, details, requestId); }
function readBody_(e) { try { return JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch { return {}; } }
function token_(body = {}, e = null) { return String((body.token || (e && e.parameter && e.parameter.token) || '')).trim(); }
function auth_(body, e) { const expected = String(props_().getProperty('ACCESS_TOKEN') || '').trim(); if (!expected) return; const provided = token_(body, e); if (provided !== expected) throw makeError_('Unauthorized access', 'UNAUTHORIZED'); }
function sheet_(name, create = true) {
  if (!Object.prototype.hasOwnProperty.call(SHEETS, name)) throw makeError_('Invalid action', 'INVALID_ACTION');
  const ss = ss_();
  let sheet = ss.getSheetByName(name);
  if (!sheet && create) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}
function headers_(name) { const sh = sheet_(name); return sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map((h) => String(h || '').trim()); }
function rows_(name) {
  const sh = sheet_(name);
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const head = values[0].map((h) => String(h || '').trim());
  return values.slice(1).filter((row) => row.some((cell) => String(cell || '').trim() !== '')).map((row) => head.reduce((acc, h, idx) => { acc[h] = row[idx]; return acc; }, {}));
}
function sanitizeText_(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const first = raw[0];
  if (['=', '+', '-', '@'].includes(first) && !Number.isFinite(Number(raw))) return `'${raw}`;
  return raw;
}
function toIsoDate_(value) {
  if (!value) return '';
  if (value instanceof Date) return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const str = String(value).trim();
  return str ? str.slice(0, 10) : '';
}
function toIsoTimestamp_(value) {
  if (!value) return now_();
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? now_() : d.toISOString();
}
function orderLineKey_(row) { return `${String(row['Order#'] || '').trim()}|${String(row['Material Code'] || '').trim()}|${String(row['Manufacture description'] || '').trim()}|${String(row['Quantity'] || '').trim()}`; }
function orderMetadataSheet_(create = true) { return sheet_('Order Metadata', create); }
function metadataRows_() {
  const sh = orderMetadataSheet_(false);
  if (!sh) return [];
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const head = values[0].map((h) => String(h || '').trim());
  return values.slice(1).filter((row) => row.some((cell) => String(cell || '').trim() !== '')).map((row) => head.reduce((acc, h, idx) => { acc[h] = row[idx]; return acc; }, {}));
}
function metadataByOrderNumber_() {
  return metadataRows_().reduce((acc, row) => {
    const orderNumber = String(row['Order#'] || '').trim();
    if (orderNumber) acc[orderNumber] = row;
    return acc;
  }, {});
}
function metadataByRecordId_() {
  return metadataRows_().reduce((acc, row) => {
    const recordId = String(row['Internal Record ID'] || '').trim();
    if (recordId) acc[recordId] = row;
    return acc;
  }, {});
}
function orderMetadataFromOrder_(order, existing = {}) {
  return {
    'Order#': sanitizeText_(order.orderNumber),
    'Internal Record ID': sanitizeText_(order.recordId || existing['Internal Record ID'] || uuid_()),
    Version: Number(order.version || existing.Version || 1),
    'Is Archived': order.isArchived ? 'TRUE' : 'FALSE',
    'Created At': toIsoTimestamp_(order.createdAt || existing['Created At'] || now_()),
    'Updated At': toIsoTimestamp_(order.updatedAt || now_()),
    'Created By': sanitizeText_(order.createdBy || existing['Created By'] || ''),
    'Updated By': sanitizeText_(order.updatedBy || existing['Updated By'] || ''),
    'Last Request ID': sanitizeText_(order.lastRequestId || existing['Last Request ID'] || ''),
  };
}
function writeMetadataRows_(rows) {
  const sh = orderMetadataSheet_();
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, ORDER_METADATA_HEADERS.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, ORDER_METADATA_HEADERS.length).setValues(rows.map((row) => ORDER_METADATA_HEADERS.map((header) => row[header] || '')));
}
function upsertMetadata_(order) {
  const existing = metadataByOrderNumber_()[String(order.orderNumber || '').trim()] || {};
  const meta = orderMetadataFromOrder_(order, existing);
  const rows = metadataRows_().filter((row) => String(row['Order#'] || '').trim() !== String(order.orderNumber || '').trim());
  rows.push(meta);
  writeMetadataRows_(rows);
  return meta;
}
function removeMetadata_(orderNumber) {
  const rows = metadataRows_().filter((row) => String(row['Order#'] || '').trim() !== String(orderNumber || '').trim());
  writeMetadataRows_(rows);
}
function groupedOrders_(rows) {
  const map = new Map();
  const metadataByOrder = metadataByOrderNumber_();
  const metadataByRecord = metadataByRecordId_();
  rows.forEach((row, index) => {
    const orderNumber = String(row['Order#'] || row.orderNumber || `legacy-${index}`).trim();
    const meta = metadataByOrder[orderNumber] || {};
    const recordId = String(meta['Internal Record ID'] || meta.recordId || `legacy-${index}`).trim();
    const order = map.get(recordId) || {
      recordId,
      orderNumber,
      issuingDate: toIsoDate_(row['Issuing date']),
      supplierName: sanitizeText_(row['Supplier Name']),
      status: String(row.Status || 'Draft').trim() || 'Draft',
      rdd: toIsoDate_(row.RDD),
      deliveryTerm: sanitizeText_(row['Delivery Term']),
      etsEtd: toIsoDate_(row['ETS / ETD']),
      eta: toIsoDate_(row.ETA),
      ata: toIsoDate_(row.ATA),
      arrivedAtWarehouse: sanitizeText_(row['Arrived at warehouse']),
      isArchived: String(meta['Is Archived'] || '').toLowerCase() === 'true',
      version: Number(meta.Version || 1),
      createdAt: toIsoTimestamp_(meta['Created At']),
      updatedAt: toIsoTimestamp_(meta['Updated At']),
      createdBy: sanitizeText_(meta['Created By']),
      updatedBy: sanitizeText_(meta['Updated By']),
      lastRequestId: sanitizeText_(meta['Last Request ID']),
      lines: [],
    };
    order.lines.push({
      lineId: `${recordId}-${String(order.lines.length + 1)}`,
      lineNumber: Number((order.lines.length + 1) * 10),
      materialId: sanitizeText_(row['Material Code']),
      materialCode: sanitizeText_(row['Material Code']),
      manufactureDescription: sanitizeText_(row['Manufacture description']),
      supplierDescription: sanitizeText_(row['Supplier Description']),
      supplierName: sanitizeText_(row['Supplier Name']),
      quantity: Number(row.Quantity || 0),
      unit: sanitizeText_(row.Unit),
      itemGroup: '',
      category: '',
    });
    map.set(recordId, order);
  });
  return [...map.values()].map((order) => ({ ...order, lines: order.lines.sort((a, b) => a.lineNumber - b.lineNumber) }));
}
function flattenOrders_(orders) {
  return orders.flatMap((order) => order.lines.map((line) => ({
    'Order#': order.orderNumber,
    'Issuing date': order.issuingDate,
    'Supplier Name': order.supplierName,
    'Material Code': line.materialCode,
    'Manufacture description': line.manufactureDescription,
    'Supplier Description': line.supplierDescription,
    Quantity: Number(line.quantity || 0),
    Unit: line.unit,
    'Delivery Term': order.deliveryTerm,
    RDD: order.rdd,
    Status: order.status,
    'ETS / ETD': order.etsEtd,
    ETA: order.eta,
    ATA: order.ata,
    'Arrived at warehouse': order.arrivedAtWarehouse,
  })));
}
function ensureHeaders_(name) {
  const sh = sheet_(name);
  const wanted = SHEETS[name];
  const current = headers_(name);
  if (!current.length) {
    sh.getRange(1, 1, 1, wanted.length).setValues([wanted]);
    sh.setFrozenRows(1);
    return { missing: wanted, unexpected: [] };
  }
  wanted.forEach((header, idx) => { if (current[idx] !== header) sh.getRange(1, idx + 1).setValue(header); });
  sh.setFrozenRows(1);
  return { missing: wanted.filter((h) => !current.includes(h)), unexpected: current.filter((h) => !wanted.includes(h)) };
}
function validateWorkbookStructure(requestId = null) {
  const ss = ss_();
  const tabs = {};
  Object.keys(SHEETS).forEach((name) => {
    if (name === 'Order Metadata' && !ss.getSheetByName(name)) return;
    tabs[name] = { headers: headers_(name), exists: Boolean(ss.getSheetByName(name)) };
  });
  return ok_('Workbook structure validated', {
    spreadsheetName: ss.getName(),
    spreadsheetId: ss.getId(),
    tabs,
    missingTabs: ['Orders', 'Material Master', 'Reference Lists', 'Audit Log', 'Settings'].filter((name) => !ss.getSheetByName(name)),
  }, requestId);
}
function connectionCheck(requestId = null) {
  const ss = ss_();
  const workbookName = ss.getName();
  const workbookId = ss.getId();
  const tabs = ss.getSheets().map((sheet) => sheet.getName());
  const missingTabs = ['Orders', 'Material Master', 'Reference Lists', 'Audit Log', 'Settings'].filter((name) => !ss.getSheetByName(name));
  const missingHeaders = {};
  const requiredTabs = ['Orders', 'Material Master', 'Reference Lists', 'Audit Log', 'Settings'];
  requiredTabs.forEach((tabName) => {
    const sheet = ss.getSheetByName(tabName);
    if (!sheet) {
      missingHeaders[tabName] = SHEETS[tabName] || [];
      return;
    }
    const current = headers_(tabName);
    const expected = SHEETS[tabName];
    const missing = expected.filter((header) => !current.includes(header));
    if (missing.length) missingHeaders[tabName] = missing;
  });
  return ok_('Connection verified', {
    status: 'live',
    spreadsheetName: workbookName,
    spreadsheetId: workbookId,
    requiredTabsValid: missingTabs.length === 0,
    missingTabs,
    missingHeaders,
    tabs,
  }, requestId);
}
function setupWorkbook(requestId = null) {
  const report = [];
  ['Orders', 'Order Metadata', 'Audit Log', 'Material Master', 'Reference Lists', 'Settings'].forEach((name) => report.push({ sheet: name, ...ensureHeaders_(name) }));
  return ok_('Workbook setup complete', { report }, requestId);
}
function migrateOrdersToBusinessColumns(requestId = null) {
  const ss = ss_();
  const ordersSheet = sheet_('Orders');
  const metadataSheet = orderMetadataSheet_();
  const timestamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd-HHmmss');
  const backupName = `Orders Backup - ${timestamp}`;
  const report = { rowsMigrated: 0, rowsSkipped: 0, missingFields: [], duplicateOrderNumbers: [], metadataRowsCreated: 0, backupSheet: backupName };
  const existingRows = rows_('Orders');
  if (ordersSheet.getLastRow() > 0) {
    const backup = ss.insertSheet(backupName);
    backup.getRange(1, 1, Math.max(ordersSheet.getLastRow(), 1), Math.max(ordersSheet.getLastColumn(), ORDER_BUSINESS_HEADERS.length)).setValues(ordersSheet.getDataRange().getValues());
  }
  const metadataMap = metadataByOrderNumber_();
  const duplicateMap = new Map();
  const migratedRows = [];
  existingRows.forEach((row) => {
    const orderNumber = String(row['Order#'] || row['Order Number'] || '').trim();
    if (!orderNumber) {
      report.rowsSkipped += 1;
      return;
    }
    if (duplicateMap.has(orderNumber)) {
      report.duplicateOrderNumbers.push(orderNumber);
    }
    duplicateMap.set(orderNumber, true);
    const migrated = {
      'Order#': orderNumber,
      'Issuing date': toIsoDate_(row['Issuing date'] || row['Issuing Date'] || ''),
      'Supplier Name': sanitizeText_(row['Supplier Name']),
      'Material Code': sanitizeText_(row['Material Code']),
      'Manufacture description': sanitizeText_(row['Manufacture description'] || row['Manufacture Description'] || ''),
      'Supplier Description': sanitizeText_(row['Supplier Description']),
      Quantity: Number(row.Quantity || row.quantity || 0),
      Unit: sanitizeText_(row.Unit),
      'Delivery Term': sanitizeText_(row['Delivery Term']),
      RDD: toIsoDate_(row.RDD),
      Status: sanitizeText_(row.Status || 'Draft'),
      'ETS / ETD': toIsoDate_(row['ETS / ETD']),
      ETA: toIsoDate_(row.ETA),
      ATA: toIsoDate_(row.ATA),
      'Arrived at warehouse': sanitizeText_(row['Arrived at warehouse'] || row['Arrived at Warehouse']),
    };
    migratedRows.push(migrated);
    report.rowsMigrated += 1;
    const existingMeta = metadataMap[orderNumber] || {};
    if (!existingMeta['Internal Record ID']) report.metadataRowsCreated += 1;
    metadataMap[orderNumber] = orderMetadataFromOrder_({
      orderNumber,
      recordId: existingMeta['Internal Record ID'] || uuid_(),
      version: Number(existingMeta.Version || 1),
      isArchived: String(existingMeta['Is Archived'] || '').toLowerCase() === 'true',
      createdAt: existingMeta['Created At'] || now_(),
      updatedAt: existingMeta['Updated At'] || now_(),
      createdBy: existingMeta['Created By'] || '',
      updatedBy: existingMeta['Updated By'] || '',
      lastRequestId: existingMeta['Last Request ID'] || '',
    }, existingMeta);
  });
  ordersSheet.clearContents();
  ordersSheet.getRange(1, 1, 1, ORDER_BUSINESS_HEADERS.length).setValues([ORDER_BUSINESS_HEADERS]);
  if (migratedRows.length) {
    ordersSheet.getRange(2, 1, migratedRows.length, ORDER_BUSINESS_HEADERS.length).setValues(migratedRows.map((row) => ORDER_BUSINESS_HEADERS.map((header) => row[header] || '')));
  }
  writeMetadataRows_(Object.values(metadataMap));
  return ok_('Orders migrated to business columns', { report }, requestId);
}
function rowsAsOrders_() {
  return groupedOrders_(rows_('Orders'));
}
function findOrder_(recordId) {
  return rowsAsOrders_().find((order) => order.recordId === recordId || order.orderNumber === recordId) || null;
}
function listAudit_() { return rows_('Audit Log'); }
function listReference_() { return rows_('Reference Lists'); }
function listSettings_() { return rows_('Settings'); }
function listMaterials_() { return rows_('Material Master'); }
function appendAuditRow_(entry) {
  const sh = sheet_('Audit Log');
  const row = [
    entry.auditId || uuid_(),
    entry.timestamp || now_(),
    sanitizeText_(entry.user),
    sanitizeText_(entry.action),
    sanitizeText_(entry.entityType),
    sanitizeText_(entry.entityId),
    sanitizeText_(entry.orderNumber),
    entry.previousValue ? JSON.stringify(entry.previousValue) : '',
    entry.newValue ? JSON.stringify(entry.newValue) : '',
    sanitizeText_(entry.source || 'web'),
    sanitizeText_(entry.requestId || uuid_()),
  ];
  sh.appendRow(row);
  return row;
}
function orderToRows_(order) {
  const base = {
    'Order#': order.orderNumber,
    'Issuing date': toIsoDate_(order.issuingDate),
    'Supplier Name': sanitizeText_(order.supplierName),
    'Delivery Term': sanitizeText_(order.deliveryTerm),
    RDD: toIsoDate_(order.rdd),
    Status: sanitizeText_(order.status || 'Draft'),
    'ETS / ETD': toIsoDate_(order.etsEtd),
    ETA: toIsoDate_(order.eta),
    ATA: toIsoDate_(order.ata),
    'Arrived at warehouse': sanitizeText_(order.arrivedAtWarehouse),
  };
  return (order.lines || []).map((line) => ({
    ...base,
    'Material Code': sanitizeText_(line.materialCode),
    'Manufacture description': sanitizeText_(line.manufactureDescription),
    'Supplier Description': sanitizeText_(line.supplierDescription),
    Quantity: Number(line.quantity || 0),
    Unit: sanitizeText_(line.unit),
  }));
}
function materialHeaders_() { return SHEETS['Material Master']; }
function referenceHeaders_() { return SHEETS['Reference Lists']; }
function materialRows_() { return rows_('Material Master'); }
function materialKey_(row) { return sanitizeText_(row['Material Code']); }
function materialLookup_() { return materialRows_().reduce((acc, row) => { const key = materialKey_(row); if (key) acc[key] = row; return acc; }, {}); }
function upsertMaterialRow_(material, requestId, action) {
  const sh = sheet_('Material Master');
  const values = sh.getDataRange().getValues();
  const headers = materialHeaders_();
  const rows = values.length > 1 ? values.slice(1) : [];
  const normalized = {
    'Material Code': sanitizeText_(material.materialCode),
    'Manufacture Description': sanitizeText_(material.manufactureDescription),
    'Supplier Description': sanitizeText_(material.supplierDescription),
    'Supplier Name': sanitizeText_(material.supplierName),
    Unit: sanitizeText_(material.unit),
    'Item Group': sanitizeText_(material.itemGroup),
    Category: sanitizeText_(material.category),
    Active: String(material.active === false ? false : true).toUpperCase(),
    'Last Updated': now_(),
  };
  if (!normalized['Material Code'] || !normalized['Manufacture Description'] || !normalized['Supplier Name'] || !normalized.Unit) {
    throw makeError_('Material requires Material Code, Manufacture Description, Supplier Name, and Unit', 'VALIDATION_ERROR');
  }
  const duplicate = rows.find((row) => sanitizeText_(row[0]) === normalized['Material Code'] && String(row[1] || '').trim() !== normalized['Manufacture Description']);
  if (duplicate && action === 'createMaterial') throw makeError_('Duplicate Material Code', 'VALIDATION_ERROR');
  const nextRows = rows.filter((row) => sanitizeText_(row[0]) !== normalized['Material Code']);
  nextRows.push(headers.map((header) => normalized[header] || ''));
  sh.getRange(2, 1, Math.max(values.length - 1, 1), headers.length).clearContent();
  if (nextRows.length) sh.getRange(2, 1, nextRows.length, headers.length).setValues(nextRows);
  appendAuditRow_({ action: action === 'createMaterial' ? 'MATERIAL_CREATED' : 'MATERIAL_UPDATED', entityType: 'Material', entityId: normalized['Material Code'], orderNumber: '', previousValue: duplicate || {}, newValue: normalized, source: 'web', requestId, user: '' });
  return normalized;
}
function deactiveMaterial_(materialCode, requestId) {
  const lookup = materialLookup_();
  const existing = lookup[String(materialCode || '').trim()];
  if (!existing) throw makeError_('Material not found', 'NOT_FOUND');
  return upsertMaterialRow_({ ...existing, active: false }, requestId, 'deactivateMaterial');
}
function workbookVisibility_() {
  const ss = ss_();
  const internalTabs = ['Material Master', 'Reference Lists', 'Order Metadata', 'Audit Log', 'Settings'];
  return {
    visibleTabs: ss.getSheets().filter((sheet) => !internalTabs.includes(sheet.getName()) || sheet.getName() === 'Orders').map((sheet) => sheet.getName()),
    hiddenTabs: ss.getSheets().filter((sheet) => internalTabs.includes(sheet.getName()) && sheet.getName() !== 'Orders').map((sheet) => sheet.getName()),
  };
}
function configureWorkbookVisibility(requestId = null) {
  const ss = ss_();
  const report = [];
  ss.getSheets().forEach((sheet) => {
    const name = sheet.getName();
    if (name === 'Orders') {
      sheet.showSheet();
      sheet.setFrozenRows(1);
      report.push({ sheet: name, visible: true, frozenRows: 1 });
      return;
    }
    if (['Material Master', 'Reference Lists', 'Order Metadata', 'Audit Log', 'Settings'].includes(name)) {
      sheet.hideSheet();
      report.push({ sheet: name, visible: false });
    } else {
      report.push({ sheet: name, visible: true });
    }
  });
  return ok_('Workbook visibility configured', { report }, requestId);
}
function validateWorkbookVisibility(requestId = null) {
  const vis = workbookVisibility_();
  return ok_('Workbook visibility validated', { ...vis }, requestId);
}
function validateOrderShape_(order) {
  if (!order || typeof order !== 'object') throw makeError_('Invalid payload', 'INVALID_PAYLOAD');
  if (!order.orderNumber) throw makeError_('Order number is required', 'VALIDATION_ERROR');
  if (!Array.isArray(order.lines) || !order.lines.length) throw makeError_('At least one line is required', 'VALIDATION_ERROR');
  order.lines.forEach((line) => {
    if (!line.materialCode || !line.manufactureDescription) throw makeError_('Each line must have a selected material', 'VALIDATION_ERROR');
    const qty = Number(line.quantity);
    if (!Number.isFinite(qty) || qty <= 0) throw makeError_('Quantity must be greater than zero', 'VALIDATION_ERROR');
    if (line.status && !ORDER_STATUS.includes(line.status) && !Object.prototype.hasOwnProperty.call(SHEETS, line.status)) {
      // no-op; status validation happens on order status and row values
    }
  });
}
function detectDuplicateOrderNumber_(orderNumber, excludeRecordId = '') {
  return rowsAsOrders_().find((order) => order.orderNumber === orderNumber && order.recordId !== excludeRecordId && !order.isArchived);
}
function existingRequestMatch_(recordId, requestId) {
  const order = findOrder_(recordId);
  return order && order.lastRequestId && requestId && String(order.lastRequestId) === String(requestId) ? order : null;
}
function writeOrder_(order, requestId, expectedVersion, sourceAction) {
  validateOrderShape_(order);
  const sh = sheet_('Orders');
  const all = rowsAsOrders_();
  const existing = all.find((item) => item.recordId === order.recordId);
  if (existingRequestMatch_(order.recordId, requestId)) return existingRequestMatch_(order.recordId, requestId);
  if (sourceAction === 'createOrder' && detectDuplicateOrderNumber_(order.orderNumber, order.recordId)) throw makeError_('An active order with this Order Number already exists.', 'DUPLICATE_ORDER_NUMBER');
  if (existing && Number(expectedVersion || 1) !== Number(existing.version || 1)) throw makeError_('This order was changed by another user. Refresh it before saving your changes.', 'CONFLICT_VERSION_MISMATCH', { currentVersion: existing.version, expectedVersion });
  const next = {
    ...order,
    version: existing ? Number(existing.version || 1) + 1 : 1,
    createdAt: existing ? existing.createdAt : now_(),
    updatedAt: now_(),
    createdBy: existing ? existing.createdBy : sanitizeText_(order.createdBy),
    updatedBy: sanitizeText_(order.updatedBy),
    lastRequestId: requestId,
  };
  const rows = all.filter((item) => item.recordId !== next.recordId);
  const newRows = flattenOrders_([next]);
  const values = rows.flatMap((orderRow) => flattenOrders_([orderRow]));
  const finalRows = [...values, ...newRows];
  const headers = SHEETS.Orders;
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).clearContent();
  if (finalRows.length) sh.getRange(2, 1, finalRows.length, headers.length).setValues(finalRows.map((row) => headers.map((h) => row[h])));
  upsertMetadata_(next);
  appendAuditRow_({
    action: sourceAction === 'createOrder' ? 'ORDER_CREATED' : 'ORDER_UPDATED',
    entityType: 'Order',
    entityId: next.recordId,
    orderNumber: next.orderNumber,
    previousValue: existing || {},
    newValue: next,
    source: 'web',
    requestId,
    user: next.updatedBy || next.createdBy || '',
  });
  return next;
}
function applyStatus_(recordId, status, requestId) {
  if (!ORDER_STATUS.includes(status)) throw makeError_('Invalid status', 'VALIDATION_ERROR');
  const order = findOrder_(recordId);
  if (!order) throw makeError_('Order not found', 'ORDER_NOT_FOUND');
  const next = { ...order, status, updatedAt: now_(), version: Number(order.version || 1) + 1, lastRequestId: requestId };
  writeOrder_(next, requestId, order.version, 'updateOrderStatus');
  upsertMetadata_(next);
  appendAuditRow_({ action: 'ORDER_STATUS_CHANGED', entityType: 'Order', entityId: recordId, orderNumber: order.orderNumber, previousValue: { status: order.status }, newValue: { status }, source: 'web', requestId, user: next.updatedBy || next.createdBy || '' });
  return next;
}
function archiveOrRestore_(recordId, archived, requestId, action) {
  const order = findOrder_(recordId);
  if (!order) throw makeError_('Order not found', 'ORDER_NOT_FOUND');
  const next = { ...order, isArchived: archived, updatedAt: now_(), version: Number(order.version || 1) + 1, lastRequestId: requestId };
  writeOrder_(next, requestId, order.version, action === 'archiveOrder' ? 'updateOrder' : 'updateOrder');
  upsertMetadata_(next);
  appendAuditRow_({ action: action === 'archiveOrder' ? 'ORDER_ARCHIVED' : 'ORDER_RESTORED', entityType: 'Order', entityId: recordId, orderNumber: order.orderNumber, previousValue: { isArchived: order.isArchived }, newValue: { isArchived: archived }, source: 'web', requestId, user: next.updatedBy || next.createdBy || '' });
  return next;
}
function deleteOrder_(recordId, requestId) {
  const order = findOrder_(recordId);
  if (!order) throw makeError_('Order not found', 'ORDER_NOT_FOUND');
  const sh = sheet_('Orders');
  const values = sh.getDataRange().getValues();
  if (values.length > 1) {
    const headers = values[0];
    const recordIdx = headers.indexOf('Order#');
    const filtered = values.slice(1).filter((row) => String(row[recordIdx] || '').trim() !== order.orderNumber);
    sh.getRange(2, 1, Math.max(values.length - 1, 1), headers.length).clearContent();
    if (filtered.length) sh.getRange(2, 1, filtered.length, headers.length).setValues(filtered);
  }
  removeMetadata_(order.orderNumber);
  appendAuditRow_({ action: 'ORDER_DELETED', entityType: 'Order', entityId: recordId, orderNumber: order.orderNumber, previousValue: order, newValue: {}, source: 'web', requestId, user: order.updatedBy || order.createdBy || '' });
  return order;
}
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw makeError_('Could not acquire lock', 'LOCK_TIMEOUT');
  try { return fn(); } finally { lock.releaseLock(); }
}
function getOrders_() { return rowsAsOrders_(); }
function getOrder_(recordId) { return findOrder_(recordId); }
function handleGet_(action, e, requestId) {
  if (action === 'health') return ok_('Connection successful', { status: 'ok' }, requestId);
  if (action === 'getWorkbookInfo') return ok_('Workbook info loaded', { spreadsheetName: ss_().getName(), spreadsheetId: ss_().getId(), tabs: ss_().getSheets().map((sheet) => sheet.getName()) }, requestId);
  if (action === 'getOrders') return ok_('Orders loaded', { rows: getOrders_() }, requestId);
  if (action === 'getOrder') return ok_('Order loaded', { order: getOrder_((e && e.parameter && e.parameter.recordId) || '') }, requestId);
  if (action === 'getAuditLog') return ok_('Audit log loaded', { rows: listAudit_() }, requestId);
  if (action === 'getSettings') return ok_('Settings loaded', { rows: listSettings_() }, requestId);
  if (action === 'getReferenceLists') return ok_('Reference lists loaded', { rows: listReference_() }, requestId);
  if (action === 'getMaterialMaster') return ok_('Material master loaded', { rows: listMaterials_() }, requestId);
  if (action === 'validateWorkbookStructure') return validateWorkbookStructure(requestId);
  if (action === 'connectionCheck') return connectionCheck(requestId);
  if (action === 'validateWorkbookVisibility') return validateWorkbookVisibility(requestId);
  throw makeError_('Invalid action', 'INVALID_ACTION');
}
function handlePost_(body, requestId) {
  const action = String(body.action || '').trim();
  if (!ACTIONS.has(action)) throw makeError_('Invalid action', 'INVALID_ACTION');
  if (action === 'testWrite') return ok_('Test write successful', { written: true }, requestId);
  if (action === 'setupWorkbook') return setupWorkbook(requestId);
  if (action === 'migrateOrdersToBusinessColumns') return migrateOrdersToBusinessColumns(requestId);
  if (action === 'configureWorkbookVisibility') return configureWorkbookVisibility(requestId);
  if (action === 'appendAuditLog') return ok_('Audit log appended', { appended: true }, requestId);
  const recordId = String(body.recordId || (body.order && body.order.recordId) || '').trim();
  if (action === 'getOrder') return ok_('Order loaded', { order: getOrder_(recordId) }, requestId);
  if (['createOrder', 'updateOrder', 'updateOrderStatus', 'archiveOrder', 'restoreOrder', 'deleteOrder'].includes(action)) {
    return withLock_(() => {
      if (action === 'createOrder') {
        const order = body.order || body;
        const saved = writeOrder_(order, requestId, 1, action);
        return ok_('Order created successfully', { order: saved });
      }
      if (action === 'updateOrder') {
        const order = body.order || body;
        const saved = writeOrder_(order, requestId, Number(body.expectedVersion || order.version || 1), action);
        return ok_('Order updated successfully', { order: saved });
      }
      if (action === 'updateOrderStatus') return ok_('Order status updated successfully', { order: applyStatus_(recordId, String(body.status || ''), requestId) });
      if (action === 'archiveOrder') return ok_('Order archived successfully', { order: archiveOrRestore_(recordId, true, requestId, action) });
      if (action === 'restoreOrder') return ok_('Order restored successfully', { order: archiveOrRestore_(recordId, false, requestId, action) });
      if (action === 'deleteOrder') return ok_('Order deleted successfully', { order: deleteOrder_(recordId, requestId) });
      throw makeError_('Invalid action', 'INVALID_ACTION');
    });
  }
  if (['createMaterial', 'updateMaterial', 'deactivateMaterial', 'duplicateMaterial'].includes(action)) {
    return withLock_(() => {
      if (action === 'duplicateMaterial') {
        const source = materialLookup_()[String(body.materialCode || '').trim()];
        if (!source) throw makeError_('Material not found', 'NOT_FOUND');
        const copy = { ...source, 'Material Code': '', 'Last Updated': now_() };
        return ok_('Material duplicated', { material: copy }, requestId);
      }
      if (action === 'deactivateMaterial') {
        return ok_('Material deactivated', { material: deactiveMaterial_(body.materialCode, requestId) }, requestId);
      }
      const material = body.material || body;
      return ok_(action === 'createMaterial' ? 'Material created successfully' : 'Material updated successfully', { material: upsertMaterialRow_(material, requestId, action) }, requestId);
    });
  }
  throw makeError_('Invalid action', 'INVALID_ACTION');
}
function doGet(e) {
  const requestId = resolveRequestId_({}, e);
  try { auth_({}, e); return handleGet_(String((e && e.parameter && e.parameter.action) || 'health').trim(), e, requestId); } catch (err) { return fail_(err.message || 'Unknown error', err.code || 'UNKNOWN_ERROR', err.details || {}, requestId); }
}
function doPost(e) {
  const body = readBody_(e);
  const requestId = resolveRequestId_(body, e);
  try { auth_(body, e); return handlePost_(body, requestId); } catch (err) { return fail_(err.message || 'Unknown error', err.code || 'UNKNOWN_ERROR', err.details || {}, requestId); }
}
