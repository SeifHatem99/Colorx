import { GoogleSheetsApiClient } from '../api-client.js';
import { createQueueRecord, getQueue, getSettings, getSyncMeta, saveQueue, saveSyncMeta, setCache } from '../storage.js';
import { notify } from '../notifications.js';
import { OrderRepository, normalizeOrder } from '../repositories/OrderRepository.js';
import { validateOrderLine } from './ValidationService.js';

const MAX_QUEUE_ATTEMPTS = 5;

function uid() {
  return crypto.randomUUID();
}

function now() {
  return new Date().toISOString();
}

function currentUser() {
  const settings = getSettings();
  return settings.currentUserName || settings.currentUserEmail || 'Current User';
}

function online() {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

function rowFromOrder(order) {
  const normalized = normalizeOrder(order);
  return normalized.lines.map((line) => ({
    ...normalized,
    ...line,
    id: `${normalized.recordId}-${line.lineId}`,
  }));
}

class OrderService {
  constructor(repository = new OrderRepository(), client = new GoogleSheetsApiClient(getSettings())) {
    this.repository = repository;
    this.client = client;
    this.orders = this.repository.getAll();
    this.lastError = null;
  }

  refreshFromRepository() {
    this.orders = this.repository.getAll();
    return this.orders;
  }

  loadOrders({ forceLive = false } = {}) {
    const settings = getSettings();
    if (settings.mockModeEnabled) {
      const seeded = this.repository.getAll().length ? this.repository.getAll() : this.repository.loadMockSeed();
      this.repository.replaceAll(seeded);
      this.orders = this.repository.getAll();
      return Promise.resolve(this.refreshFromRepository());
    }
    if (forceLive || (settings.webAppUrl && online())) {
      return this.client.getOrders()
        .then((response) => {
          if (!response?.success) throw Object.assign(new Error(response?.message || 'Failed to load orders'), { code: response?.errorCode || 'NETWORK_ERROR' });
          const grouped = this.groupRows(Array.isArray(response.data?.rows) ? response.data.rows : Array.isArray(response.data) ? response.data : []);
          this.repository.replaceAll(grouped);
          this.orders = grouped;
          saveSyncMeta({
            ...getSyncMeta(),
            lastSuccess: now(),
            apiStatus: 'Live',
            connectionState: 'connected',
            lastError: '',
            lastErrorCode: '',
          });
          setCache('orders', grouped);
          return grouped;
        })
        .catch((error) => {
          this.lastError = error;
          const cached = this.repository.getAll();
          this.orders = cached;
          saveSyncMeta({
            ...getSyncMeta(),
            lastFailure: now(),
            apiStatus: online() ? (error.message || 'API error') : 'Offline',
            connectionState: online() ? 'error' : 'offline',
            lastError: error.message || 'API error',
            lastErrorCode: error.code || 'UNKNOWN_ERROR',
          });
          return cached;
        });
    }
    return Promise.resolve(this.repository.getAll());
  }

  groupRows(rows = []) {
    if (Array.isArray(rows) && rows.length && rows[0] && Array.isArray(rows[0].lines)) {
      return rows.map((order) => this.normalizeOrder(order));
    }
    const map = new Map();
    rows.forEach((row, index) => {
      const recordId = String(row['Internal Record ID'] || row.recordId || row['Order#'] || row.orderNumber || `legacy-${index}`).trim();
      const orderNumber = String(row['Order#'] || row.orderNumber || '').trim();
      const lineNumber = Number(row.lineNumber || ((index + 1) * 10));
      const order = map.get(recordId) || {
        recordId,
        orderNumber,
        issuingDate: String(row['Issuing date'] || row['Issuing Date'] || row.issuingDate || ''),
        supplierName: String(row['Supplier Name'] || row.supplierName || ''),
        status: String(row.Status || row.status || 'Draft'),
        rdd: String(row.RDD || row.rdd || ''),
        deliveryTerm: String(row['Delivery Term'] || row.deliveryTerm || ''),
        etsEtd: String(row['ETS / ETD'] || row.etsEtd || ''),
        eta: String(row.ETA || row.eta || ''),
        ata: String(row.ATA || row.ata || ''),
        arrivedAtWarehouse: String(row['Arrived at warehouse'] || row['Arrived at Warehouse'] || row.arrivedAtWarehouse || ''),
        isArchived: String(row['Is Archived'] || row.isArchived || '').toLowerCase() === 'true',
        version: Number(row.Version || row.version || 1),
        createdAt: String(row['Created At'] || row.createdAt || ''),
        updatedAt: String(row['Updated At'] || row.updatedAt || ''),
        createdBy: String(row['Created By'] || row.createdBy || ''),
        updatedBy: String(row['Updated By'] || row.updatedBy || ''),
        lines: [],
      };
      order.lines.push({
        lineId: String(row.lineId || `${recordId}-${lineNumber}`),
        lineNumber,
        materialId: String(row['Material ID'] || row.materialId || row['Material Code'] || row.materialCode || ''),
        materialCode: String(row['Material Code'] || row.materialCode || ''),
        manufactureDescription: String(row['Manufacture description'] || row['Manufacture Description'] || row.manufactureDescription || ''),
        supplierDescription: String(row['Supplier Description'] || row.supplierDescription || ''),
        supplierName: String(row['Supplier Name'] || row.supplierName || ''),
        quantity: Number(row.Quantity || row.quantity || 0),
        unit: String(row.Unit || row.unit || ''),
        itemGroup: String(row['Item Group'] || row.itemGroup || ''),
        category: String(row.Category || row.category || ''),
      });
      map.set(recordId, order);
    });
    return [...map.values()].map((order) => ({
      ...order,
      lines: order.lines.sort((a, b) => a.lineNumber - b.lineNumber),
    }));
  }

  list(filters = {}) {
    const query = String(filters.query || '').toLowerCase();
    const status = String(filters.status || '').toLowerCase();
    const includeArchived = Boolean(filters.includeArchived);
    const rows = this.orders.flatMap((order) => rowFromOrder(order));
    return rows.filter((row) => {
      if (!includeArchived && row.isArchived) return false;
      const matchesQuery = !query || [row.orderNumber, row.supplierName, row.status, row.materialCode, row.manufactureDescription]
        .some((value) => String(value || '').toLowerCase().includes(query));
      const matchesStatus = !status || String(row.status || '').toLowerCase() === status;
      return matchesQuery && matchesStatus;
    });
  }

  getById(recordId) {
    return this.orders.find((order) => order.recordId === recordId) || null;
  }

  normalizeOrder(order) {
    return normalizeOrder({
      recordId: order.recordId || uid(),
      orderNumber: String(order.orderNumber || '').trim(),
      issuingDate: order.issuingDate || '',
      supplierName: String(order.supplierName || '').trim(),
      arrivedAtWarehouse: String(order.arrivedAtWarehouse || '').trim(),
      status: order.status || 'Draft',
      rdd: order.rdd || '',
      deliveryTerm: order.deliveryTerm || '',
      etsEtd: order.etsEtd || '',
      eta: order.eta || '',
      ata: order.ata || '',
      notes: order.notes || '',
      isArchived: Boolean(order.isArchived),
      version: Number(order.version || 1),
      createdAt: order.createdAt || now(),
      updatedAt: now(),
      createdBy: order.createdBy || currentUser(),
      updatedBy: currentUser(),
      lines: (order.lines || []).map((line, index) => ({
        ...line,
        lineId: line.lineId || uid(),
        lineNumber: Number(line.lineNumber || ((index + 1) * 10)),
        quantity: Number(line.quantity ?? 0),
      })),
    });
  }

  validateOrder(order, materials) {
    const errors = {};
    if (!order.orderNumber) errors.orderNumber = 'Order number is required.';
    if (!order.supplierName) errors.supplierName = 'Supplier name is required.';
    if (!Array.isArray(order.lines) || !order.lines.length) errors.lines = 'At least one line is required.';
    (order.lines || []).forEach((line) => {
      const lineErrors = validateOrderLine(line, materials, order.lines);
      if (Object.keys(lineErrors).length) errors[line.lineId] = lineErrors;
    });
    return errors;
  }

  ensureClient() {
    this.client = new GoogleSheetsApiClient(getSettings());
    return this.client;
  }

  async createOrder(order) {
    const normalized = this.normalizeOrder(order);
    if (!online() || getSettings().mockModeEnabled) {
      return this.queueAction('createOrder', normalized);
    }
    const response = await this.ensureClient().createOrder({
      action: 'createOrder',
      recordId: normalized.recordId,
      requestId: uid(),
      expectedVersion: 1,
      order: normalized,
    });
    if (!response?.success) throw Object.assign(new Error(response?.message || 'Create failed'), { code: response?.errorCode || 'WRITE_FAILED' });
    const saved = this.normalizeOrder(response.data?.order || normalized);
    this.repository.create(saved);
    this.orders = this.repository.getAll();
    saveSyncMeta({ ...getSettings(), lastSuccess: now(), lastSyncedOrderNumber: saved.orderNumber, connectionState: 'connected', apiStatus: 'Live' });
    return { success: true, order: saved, response };
  }

  async updateOrder(order) {
    const normalized = this.normalizeOrder(order);
    if (!online() || getSettings().mockModeEnabled) {
      return this.queueAction('updateOrder', normalized);
    }
    const response = await this.ensureClient().updateOrder({
      action: 'updateOrder',
      recordId: normalized.recordId,
      requestId: uid(),
      expectedVersion: normalized.version,
      order: normalized,
    });
    if (!response?.success) throw Object.assign(new Error(response?.message || 'Update failed'), { code: response?.errorCode || 'WRITE_FAILED', details: response?.details });
    const saved = this.normalizeOrder(response.data?.order || normalized);
    this.repository.update(saved);
    this.orders = this.repository.getAll();
    saveSyncMeta({ ...getSettings(), lastSuccess: now(), lastSyncedOrderNumber: saved.orderNumber, connectionState: 'connected', apiStatus: 'Live' });
    return { success: true, order: saved, response };
  }

  updateOrderField(orderNumber, field, value, expectedVersion) {
    const order = this.orders.find((item) => item.orderNumber === orderNumber) || this.repository.getAll().find((item) => item.orderNumber === orderNumber);
    if (!order) return Promise.reject(Object.assign(new Error('Order not found'), { code: 'ORDER_NOT_FOUND' }));
    const next = this.normalizeOrder({
      ...order,
      [field]: value,
      version: expectedVersion || order.version,
    });
    return this.updateOrder(next);
  }

  updateOrderLineField(orderNumber, lineId, field, value, expectedVersion) {
    const order = this.orders.find((item) => item.orderNumber === orderNumber) || this.repository.getAll().find((item) => item.orderNumber === orderNumber);
    if (!order) return Promise.reject(Object.assign(new Error('Order not found'), { code: 'ORDER_NOT_FOUND' }));
    const next = this.normalizeOrder({
      ...order,
      version: expectedVersion || order.version,
      lines: order.lines.map((line) => (
        line.lineId === lineId
          ? { ...line, [field]: field === 'quantity' ? Number(value) : value }
          : line
      )),
    });
    return this.updateOrder(next);
  }

  updateOrderStatus(orderNumber, status, expectedVersion) {
    const order = this.orders.find((item) => item.orderNumber === orderNumber) || this.repository.getAll().find((item) => item.orderNumber === orderNumber);
    if (!order) return Promise.reject(Object.assign(new Error('Order not found'), { code: 'ORDER_NOT_FOUND' }));
    const next = this.normalizeOrder({
      ...order,
      status,
      version: expectedVersion || order.version,
    });
    return this.updateOrder(next);
  }

  async updateStatus(recordId, status) {
    if (!online() || getSettings().mockModeEnabled) {
      return this.queueAction('updateOrderStatus', { recordId, status });
    }
    const response = await this.ensureClient().updateOrderStatus({ action: 'updateOrderStatus', recordId, status });
    if (!response?.success) throw Object.assign(new Error(response?.message || 'Status update failed'), { code: response?.errorCode || 'WRITE_FAILED' });
    const order = this.getById(recordId);
    if (order) {
      order.status = status;
      order.version = Number(order.version || 1) + 1;
      order.updatedAt = now();
      order.updatedBy = currentUser();
      this.repository.update(order);
      this.orders = this.repository.getAll();
    }
    return { success: true, order };
  }

  async bulkUpdateStatus(orderNumbers = [], status) {
    const results = [];
    for (const orderNumber of orderNumbers) {
      const order = this.orders.find((item) => item.orderNumber === orderNumber) || this.repository.getAll().find((item) => item.orderNumber === orderNumber);
      if (!order) {
        results.push({ orderNumber, success: false, error: 'ORDER_NOT_FOUND' });
        continue;
      }
      try {
        const result = await this.updateOrderStatus(orderNumber, status, order.version);
        results.push({ orderNumber, success: true, result });
      } catch (error) {
        results.push({ orderNumber, success: false, error: error.code || error.message || 'UNKNOWN_ERROR' });
      }
    }
    return results;
  }

  async archiveOrder(recordId) {
    if (!online() || getSettings().mockModeEnabled) {
      return this.queueAction('archiveOrder', { recordId });
    }
    const response = await this.ensureClient().archiveOrder({ action: 'archiveOrder', recordId });
    if (!response?.success) throw Object.assign(new Error(response?.message || 'Archive failed'), { code: response?.errorCode || 'WRITE_FAILED' });
    const order = this.repository.archive(recordId);
    this.orders = this.repository.getAll();
    return { success: true, order, response };
  }

  async restoreOrder(recordId) {
    if (!online() || getSettings().mockModeEnabled) {
      return this.queueAction('restoreOrder', { recordId });
    }
    const response = await this.ensureClient().restoreOrder({ action: 'restoreOrder', recordId });
    if (!response?.success) throw Object.assign(new Error(response?.message || 'Restore failed'), { code: response?.errorCode || 'WRITE_FAILED' });
    const order = this.repository.restore(recordId);
    this.orders = this.repository.getAll();
    return { success: true, order, response };
  }

  async deleteOrder(recordId) {
    if (!online() || getSettings().mockModeEnabled) {
      return this.queueAction('deleteOrder', { recordId });
    }
    const response = await this.ensureClient().deleteOrder({ action: 'deleteOrder', recordId });
    if (!response?.success) throw Object.assign(new Error(response?.message || 'Delete failed'), { code: response?.errorCode || 'WRITE_FAILED' });
    this.repository.remove(recordId);
    this.orders = this.repository.getAll();
    return { success: true, response };
  }

  queueAction(action, payload) {
    const queue = getQueue();
    const record = createQueueRecord(action, { ...payload, requestId: uid() });
    queue.push({ ...record, attempts: 0, updatedAt: now(), status: 'pending', lastError: '' });
    saveQueue(queue);
    const order = payload.recordId ? this.getById(payload.recordId) : null;
    if (order) {
      order.pendingSync = true;
      this.repository.update(order);
    }
    saveSyncMeta({
      ...getSyncMeta(),
      connectionState: online() ? 'not-configured' : 'offline',
      apiStatus: 'Pending Sync',
      pendingQueueCount: queue.filter((item) => item.status === 'pending' || item.status === 'failed').length,
    });
    return { success: true, queued: true, queueItem: record };
  }

  async processOfflineQueue() {
    const queue = getQueue();
    const pending = queue.filter((item) => item.status === 'pending' || item.status === 'failed');
    for (const item of pending) {
      if (item.attempts >= MAX_QUEUE_ATTEMPTS) continue;
      await this.retryQueueItem(item.id);
    }
    return getQueue();
  }

  async retryQueueItem(queueId) {
    const queue = getQueue();
    const index = queue.findIndex((item) => item.id === queueId);
    if (index < 0) return null;
    const item = queue[index];
    if (item.attempts >= MAX_QUEUE_ATTEMPTS) return item;
    item.status = 'syncing';
    item.attempts += 1;
    item.updatedAt = now();
    saveQueue(queue);
    try {
      const liveClient = this.ensureClient();
      let result;
      if (item.action === 'createOrder') result = await liveClient.createOrder({ action: 'createOrder', requestId: item.payload.requestId || uid(), recordId: item.payload.order?.recordId || item.entityId, order: item.payload.order || item.payload });
      else if (item.action === 'updateOrder') result = await liveClient.updateOrder({ action: 'updateOrder', requestId: item.payload.requestId || uid(), expectedVersion: item.payload.expectedVersion || (item.payload.order && item.payload.order.version) || 1, recordId: item.payload.order?.recordId || item.entityId, order: item.payload.order || item.payload });
      else if (item.action === 'archiveOrder') result = await liveClient.archiveOrder({ action: 'archiveOrder', requestId: item.payload.requestId || uid(), recordId: item.entityId || item.payload.recordId });
      else if (item.action === 'restoreOrder') result = await liveClient.restoreOrder({ action: 'restoreOrder', requestId: item.payload.requestId || uid(), recordId: item.entityId || item.payload.recordId });
      else if (item.action === 'updateOrderStatus') result = await liveClient.updateOrderStatus({ action: 'updateOrderStatus', requestId: item.payload.requestId || uid(), recordId: item.entityId || item.payload.recordId, status: item.payload.status });
      item.status = 'completed';
      item.lastError = '';
      item.updatedAt = now();
      saveQueue(queue);
      const savedOrder = result?.data?.order || item.payload.order || null;
      if (savedOrder) {
        const normalized = this.normalizeOrder(savedOrder);
        if (item.action === 'createOrder') this.repository.create(normalized);
        else this.repository.update(normalized);
        this.orders = this.repository.getAll();
      }
      return result;
    } catch (error) {
      item.status = item.attempts >= MAX_QUEUE_ATTEMPTS ? 'failed' : 'pending';
      item.lastError = error.message || 'Sync failed';
      item.updatedAt = now();
      saveQueue(queue);
      throw error;
    }
  }

  getArchived() {
    return this.repository.getArchived();
  }

  getPending() {
    return getQueue().filter((item) => item.status === 'pending' || item.status === 'failed' || item.status === 'syncing');
  }
}

export { OrderService };
