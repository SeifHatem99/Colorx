import { ORDER_FIXTURE } from '../data/reference-orders-data.js';

function storageAvailable() {
  return typeof localStorage !== 'undefined';
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function currentSpreadsheetId() {
  try {
    const raw = localStorage.getItem('clorox.procurement.portal.settings');
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    return String(parsed.spreadsheetId || '').trim();
  } catch {
    return '';
  }
}

function stableOrderKey(order) {
  return String(order.recordId || order.orderNumber || '').trim();
}

function normalizeLine(line, order = {}) {
  return {
    lineId: String(line.lineId || crypto.randomUUID()),
    lineNumber: Number(line.lineNumber || line.lineNo || 10),
    materialId: String(line.materialId || ''),
    materialCode: String(line.materialCode || ''),
    manufactureDescription: String(line.manufactureDescription || ''),
    supplierDescription: String(line.supplierDescription || ''),
    supplierName: String(line.supplierName || order.supplierName || ''),
    quantity: Number(line.quantity || 0),
    unit: String(line.unit || ''),
    itemGroup: String(line.itemGroup || ''),
    category: String(line.category || ''),
  };
}

function normalizeOrder(order) {
  const lines = Array.isArray(order.lines) ? order.lines.map((line) => normalizeLine(line, order)).sort((a, b) => a.lineNumber - b.lineNumber) : [];
  return {
    recordId: String(order.recordId || crypto.randomUUID()),
    orderNumber: String(order.orderNumber || ''),
    issuingDate: String(order.issuingDate || ''),
    supplierName: String(order.supplierName || ''),
    status: String(order.status || 'Draft'),
    rdd: String(order.rdd || ''),
    deliveryTerm: String(order.deliveryTerm || ''),
    etsEtd: String(order.etsEtd || ''),
    eta: String(order.eta || ''),
    ata: String(order.ata || ''),
    arrivedAtWarehouse: String(order.arrivedAtWarehouse || ''),
    notes: String(order.notes || ''),
    isArchived: Boolean(order.isArchived),
    version: Number(order.version || 1),
    createdAt: String(order.createdAt || new Date().toISOString()),
    updatedAt: String(order.updatedAt || new Date().toISOString()),
    createdBy: String(order.createdBy || ''),
    updatedBy: String(order.updatedBy || ''),
    lines,
  };
}

function flattenOrders(orders) {
  return orders.flatMap((order) => order.lines.map((line) => ({
    id: `${order.recordId}-${line.lineId}`,
    recordId: order.recordId,
    orderNumber: order.orderNumber,
    lineId: line.lineId,
    lineNumber: line.lineNumber,
    issuingDate: order.issuingDate,
    supplierName: order.supplierName,
    materialId: line.materialId,
    materialCode: line.materialCode,
    manufactureDescription: line.manufactureDescription,
    supplierDescription: line.supplierDescription,
    quantity: line.quantity,
    unit: line.unit,
    itemGroup: line.itemGroup,
    category: line.category,
    deliveryTerm: order.deliveryTerm,
    rdd: order.rdd,
    status: order.status,
    etsEtd: order.etsEtd,
    eta: order.eta,
    ata: order.ata,
    arrivedAtWarehouse: order.arrivedAtWarehouse,
    notes: order.notes,
    isArchived: order.isArchived,
    version: order.version,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    createdBy: order.createdBy,
    updatedBy: order.updatedBy,
  })));
}

class OrderRepository {
  constructor(storageKey = 'clorox.procurement.portal.orders.grouped') {
    this.storageKey = storageKey;
    this.listeners = new Set();
  }

  load() {
    if (storageAvailable()) {
      const cached = localStorage.getItem(this.storageKey);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          const orders = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.value) ? parsed.value : [];
          const cachedSpreadsheetId = String(parsed?.spreadsheetId || '').trim();
          if (cachedSpreadsheetId && currentSpreadsheetId() && cachedSpreadsheetId !== currentSpreadsheetId()) return [];
          if (Array.isArray(orders)) return orders.map(normalizeOrder);
        } catch {}
      }
    }
    return [];
  }

  loadMockSeed() {
    return ORDER_FIXTURE.map((order, index) => normalizeOrder({
      recordId: order.recordId || `${String(order.orderNumber || 'mock-order')}-${index}`,
      orderNumber: order.orderNumber,
      supplierName: order.supplierName,
      issuingDate: order.issuedAt || order.issuingDate || '',
      status: order.status || 'Arrived',
      rdd: order.rdd || '',
      deliveryTerm: order.deliveryTerm || '',
      notes: order.notes || '',
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      lines: (order.lines || []).map((line, lineIndex) => ({
        lineId: line.lineId || `${String(order.orderNumber || 'mock-order')}-${line.lineNo || (lineIndex + 1) * 10}`,
        lineNumber: line.lineNo || (lineIndex + 1) * 10,
        materialId: line.materialId || '',
        materialCode: line.materialCode || '',
        manufactureDescription: line.manufactureDescription || '',
        supplierDescription: line.supplierDescription || '',
        supplierName: line.supplierName || order.supplierName || '',
        quantity: line.quantity || 0,
        unit: line.unit || '',
        itemGroup: line.itemGroup || '',
        category: line.category || '',
      })),
    }));
  }

  save(orders) {
    if (storageAvailable()) {
      localStorage.setItem(this.storageKey, JSON.stringify({
        version: 1,
        cachedAt: new Date().toISOString(),
        lastSuccessfulSync: new Date().toISOString(),
        source: 'live',
        spreadsheetId: currentSpreadsheetId(),
        value: orders.map(normalizeOrder),
      }));
    }
    this.emitChange();
  }

  replaceAll(orders) {
    const normalized = orders.map(normalizeOrder);
    this.save(normalized);
    return normalized;
  }

  getAll() { return this.load(); }

  getById(recordId) { return this.load().find((order) => order.recordId === recordId) || null; }

  getArchived() { return this.load().filter((order) => order.isArchived); }

  getPending() { return []; }

  create(order) {
    const orders = this.load();
    const normalized = normalizeOrder(order);
    orders.unshift(normalized);
    this.save(orders);
    return normalized;
  }

  update(order) {
    const orders = this.load();
    const index = orders.findIndex((item) => item.recordId === order.recordId);
    const normalized = normalizeOrder(order);
    if (index >= 0) orders[index] = normalized; else orders.unshift(normalized);
    this.save(orders);
    return normalized;
  }

  archive(recordId) {
    const orders = this.load();
    const order = orders.find((item) => item.recordId === recordId);
    if (!order) return null;
    order.isArchived = true;
    order.updatedAt = new Date().toISOString();
    this.save(orders);
    return order;
  }

  restore(recordId) {
    const orders = this.load();
    const order = orders.find((item) => item.recordId === recordId);
    if (!order) return null;
    order.isArchived = false;
    order.updatedAt = new Date().toISOString();
    this.save(orders);
    return order;
  }

  remove(recordId) {
    const orders = this.load().filter((item) => item.recordId !== recordId);
    this.save(orders);
  }

  upsert(order) { return this.update(order); }

  clear() {
    if (storageAvailable()) localStorage.removeItem(this.storageKey);
    this.emitChange();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emitChange() {
    this.listeners.forEach((listener) => {
      try {
        listener(this.getAll());
      } catch {}
    });
  }
}

export { OrderRepository, flattenOrders, normalizeOrder };
