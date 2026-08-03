import { MaterialRepository } from '../repositories/MaterialRepository.js';

class MaterialService {
  constructor(repository = new MaterialRepository()) {
    this.repository = repository;
    this.cache = null;
    this.lastRefresh = null;
    this.lastError = null;
  }

  load({ forceRefresh = false } = {}) {
    if (forceRefresh || !this.cache) {
      try {
        this.cache = this.repository.getAll();
        this.lastRefresh = new Date().toISOString();
        this.lastError = null;
      } catch (error) {
        this.lastError = error;
        this.cache = [];
      }
    }
    return this.cache;
  }

  refresh() {
    try {
      this.cache = this.repository.refresh();
      this.lastRefresh = new Date().toISOString();
      this.lastError = null;
    } catch (error) {
      this.lastError = error;
      this.cache = [];
    }
    return this.cache;
  }

  search(term, limit = 10) {
    const query = term.trim().toLowerCase();
    const materials = this.load();
    if (!query) return materials.slice(0, limit);
    return materials
      .filter((item) =>
        [item.manufactureDescription, item.materialCode, item.supplierName, item.supplierDescription, item.itemGroup, item.category, item.itemName]
          .some((value) => String(value || '').toLowerCase().includes(query)))
      .slice(0, limit);
  }

  findByMaterialCode(code) {
    return this.load().find((item) => item.materialCode === code) || null;
  }

  findByDescription(description) {
    const needle = String(description || '').toLowerCase();
    return this.load().find((item) => item.manufactureDescription.toLowerCase() === needle) || null;
  }
}

export { MaterialService };
