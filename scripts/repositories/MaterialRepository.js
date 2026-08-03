import { MATERIAL_MASTER_DATA } from '../data/material-master-data.js';

const MATERIAL_CACHE_VERSION = 2;

function normalizeText(value) {
  return String(value ?? '').trim();
}

function storageAvailable() {
  return typeof localStorage !== 'undefined';
}

function normalizeMaterial(record, index) {
  const materialCode = normalizeText(record.materialCode || record.id || record.code || record.material_id);
  const manufactureDescription = normalizeText(record.manufactureDescription || record.manufactureName || record.itemName || record.name);
  const supplierDescription = normalizeText(record.supplierDescription || record.supplierName || '');
  const supplierName = normalizeText(record.supplierName || record.supplier || '');
  const unit = normalizeText(record.unit || '');
  const itemGroup = normalizeText(record.itemGroup || record.item_group || '');
  const category = normalizeText(record.category || '');
  const itemName = normalizeText(record.itemName || '');
  const type = normalizeText(record.type || record.typeName || '');
  const source = normalizeText(record.source || '');
  const active = record.active === false ? false : true;
  const id = normalizeText(record.id || materialCode || `material-${index}`);
  return {
    id,
    materialCode,
    manufactureDescription,
    supplierDescription,
    supplierName,
    unit,
    itemGroup,
    category,
    itemName,
    type,
    source,
    active,
  };
}

class MaterialRepository {
  constructor(storageKey = 'clorox.procurement.portal.materialCache') {
    this.storageKey = storageKey;
  }

  normalize(records = MATERIAL_MASTER_DATA) {
    const seen = new Set();
    const normalized = [];
    const codeCounts = new Map();
    records.forEach((record, index) => {
      const item = normalizeMaterial(record, index);
      const key = `${item.materialCode}|${item.manufactureDescription}|${item.supplierName}|${item.supplierDescription}|${item.itemName}|${item.itemGroup}|${item.type}`.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const codeKey = item.materialCode.toLowerCase();
      const nextCount = (codeCounts.get(codeKey) || 0) + 1;
      codeCounts.set(codeKey, nextCount);
      if (nextCount > 1) {
        item.id = `${item.materialCode}::${item.source || 'sheet2'}::${nextCount}`;
      }
      normalized.push(item);
    });
    return normalized;
  }

  getAll() {
    if (storageAvailable()) {
      const cached = localStorage.getItem(this.storageKey);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed && typeof parsed === 'object' && parsed.version === MATERIAL_CACHE_VERSION && Array.isArray(parsed.value) && parsed.value.length) {
            return this.normalize(parsed.value);
          }
        } catch {}
      }
    }
    return this.normalize(MATERIAL_MASTER_DATA);
  }

  saveAll(materials) {
    if (storageAvailable()) {
      localStorage.setItem(this.storageKey, JSON.stringify({
        version: MATERIAL_CACHE_VERSION,
        cachedAt: new Date().toISOString(),
        value: materials,
      }));
    }
  }

  refresh() {
    const materials = this.normalize(MATERIAL_MASTER_DATA);
    this.saveAll(materials);
    return materials;
  }
}

export { MaterialRepository };
