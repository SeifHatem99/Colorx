import { STATUSES } from './ValidationService.js';

const CANONICAL_STATUSES = [...STATUSES];

function normalizeText(value) {
  return String(value ?? '').trim();
}

function normalizeStatus(value) {
  const raw = normalizeText(value);
  if (!raw) return '';
  const lower = raw.toLowerCase();
  const match = CANONICAL_STATUSES.find((status) => status.toLowerCase() === lower);
  return match || raw;
}

function monthKey(date) {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(key) {
  if (!key) return '';
  const [year, month] = key.split('-').map(Number);
  if (!year || !month) return key;
  return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(new Date(year, month - 1, 1));
}

function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function addMonths(date, amount) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function inRange(date, start, end) {
  const value = new Date(date);
  return value >= start && value <= end;
}

class AnalyticsService {
  normalizeOrders(orders = []) {
    return orders
      .map((order) => ({
        ...order,
        orderNumber: normalizeText(order.orderNumber),
        supplierName: normalizeText(order.supplierName),
        status: normalizeStatus(order.status) || 'Draft',
        issuingDate: normalizeText(order.issuingDate),
        lines: Array.isArray(order.lines) ? order.lines.map((line) => ({
          ...line,
          manufactureDescription: normalizeText(line.manufactureDescription),
          materialCode: normalizeText(line.materialCode),
          supplierName: normalizeText(line.supplierName || order.supplierName),
          quantity: Number(line.quantity || 0),
          unit: normalizeText(line.unit),
        })) : [],
      }))
      .filter((order) => order.orderNumber || order.lines.length);
  }

  resolveFilters({ range = 'all', supplier = '', status = '', customStart = '', customEnd = '' } = {}) {
    const now = new Date();
    let start = null;
    let end = null;
    if (range === 'this-month') {
      start = startOfMonth(now);
      end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    } else if (range === 'last-30-days') {
      start = new Date(now);
      start.setDate(start.getDate() - 29);
      start.setHours(0, 0, 0, 0);
      end = new Date(now);
    } else if (range === 'this-year') {
      start = new Date(now.getFullYear(), 0, 1);
      end = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
    } else if (range === 'custom') {
      start = customStart ? new Date(customStart) : null;
      end = customEnd ? new Date(customEnd) : null;
      if (start) start.setHours(0, 0, 0, 0);
      if (end) end.setHours(23, 59, 59, 999);
    }
    return {
      range,
      supplier: normalizeText(supplier).toLowerCase(),
      status: normalizeText(status).toLowerCase(),
      start,
      end,
    };
  }

  applyFilters(orders, filters = {}) {
    const resolved = this.resolveFilters(filters);
    return this.normalizeOrders(orders).filter((order) => {
      if (resolved.supplier && !normalizeText(order.supplierName).toLowerCase().includes(resolved.supplier)) return false;
      if (resolved.status && normalizeStatus(order.status).toLowerCase() !== resolved.status) return false;
      if (resolved.start || resolved.end) {
        const date = order.issuingDate ? new Date(order.issuingDate) : null;
        if (!date || Number.isNaN(date.getTime())) return false;
        if (resolved.start && date < resolved.start) return false;
        if (resolved.end && date > resolved.end) return false;
      }
      return true;
    });
  }

  summarize(orders, filters = {}) {
    const normalized = this.applyFilters(orders, filters);
    const uniqueOrders = new Map();
    const statusMap = new Map();
    const supplierMap = new Map();
    const monthMap = new Map();
    const materialMap = new Map();
    let invalidDates = 0;
    let blankSuppliers = 0;
    let blankMaterials = 0;
    const unknownStatuses = new Set();

    normalized.forEach((order) => {
      if (!order.orderNumber) return;
      if (!uniqueOrders.has(order.orderNumber)) {
        uniqueOrders.set(order.orderNumber, order);
        const displayStatus = normalizeStatus(order.status) || 'Draft';
        const statusKey = CANONICAL_STATUSES.includes(displayStatus) ? displayStatus : 'Other';
        if (statusKey === 'Other') unknownStatuses.add(order.status || '');
        statusMap.set(statusKey, (statusMap.get(statusKey) || 0) + 1);
        const supplierValue = normalizeText(order.supplierName);
        const supplierKey = supplierValue ? supplierValue.toLowerCase() : 'Unspecified';
        const supplierLabel = supplierValue || 'Unspecified';
        if (supplierKey === 'Unspecified') blankSuppliers += 1;
        const currentSupplier = supplierMap.get(supplierKey);
        supplierMap.set(supplierKey, currentSupplier ? { label: currentSupplier.label, count: currentSupplier.count + 1 } : { label: supplierLabel, count: 1 });
        const key = monthKey(order.issuingDate);
        if (key) {
          monthMap.set(key, (monthMap.get(key) || 0) + 1);
        } else if (order.issuingDate) {
          invalidDates += 1;
        }
      }
      (order.lines || []).forEach((line) => {
        const label = normalizeText(line.manufactureDescription) || normalizeText(line.materialCode);
        if (!label) {
          blankMaterials += 1;
          return;
        }
        materialMap.set(label, (materialMap.get(label) || 0) + 1);
      });
    });

    const monthKeys = [...monthMap.keys()].sort();
    return {
      totalOrders: uniqueOrders.size,
      materialLines: normalized.reduce((sum, order) => sum + (order.lines?.length || 0), 0),
      uniqueSuppliers: supplierMap.size,
      lastSuccessfulSync: '',
      statusCounts: Object.fromEntries([...CANONICAL_STATUSES, 'Other'].map((status) => [status, statusMap.get(status) || 0])),
      statusLabels: [...CANONICAL_STATUSES, 'Other'],
      monthlyTrend: monthKeys.map((key) => ({ key, label: monthLabel(key), count: monthMap.get(key) || 0 })),
      topSuppliers: [...supplierMap.values()].sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label)).slice(0, 10),
      topMaterials: [...materialMap.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0])).slice(0, 10).map(([label, count]) => ({ label, count })),
      unknownStatuses: [...unknownStatuses].filter(Boolean),
      quality: {
        invalidDates,
        blankSuppliers,
        blankMaterials,
        rawRows: normalized.length,
      },
    };
  }
}

export { AnalyticsService, normalizeStatus };
