import { MaterialService } from '../services/MaterialService.js';
import { OrderService } from '../services/OrderService.js';
import { STATUSES, getQuantityError, normalizeQuantity } from '../services/ValidationService.js';
import { Autocomplete, escapeHtml, highlight } from './Autocomplete.js';
import { notify } from '../notifications.js';
import { clearRecentSearches, getRecentSearches, getSettings, getSyncMeta, pushRecentSearch } from '../storage.js';

function uuid() {
  return crypto.randomUUID();
}

function debounce(fn, delay = 250) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

function statusClass(status) {
  return `badge status-${String(status || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

function connectionBadgeLabel() {
  const settings = getSettings();
  const meta = getSyncMeta();
  if (settings.mockModeEnabled) return 'MOCK MODE';
  if (meta.connectionState === 'connected') return 'LIVE DATA';
  if (meta.connectionState === 'offline') return 'OFFLINE';
  return 'NOT CONFIGURED';
}

class OrdersView {
  constructor(root, { materialService = null, orderService = null } = {}) {
    this.root = root;
    this.materialService = materialService || new MaterialService();
    this.orderService = orderService || new OrderService();
    this.view = 'list';
    this.gridMode = 'orders';
    this.query = '';
    this.status = '';
    this.filters = {
      supplierName: '',
      deliveryTerm: '',
      unit: '',
      materialCode: '',
      manufactureDescription: '',
      arrivedAtWarehouse: 'any',
      issuingDateStart: '',
      issuingDateEnd: '',
      rddStart: '',
      rddEnd: '',
      etaStart: '',
      etaEnd: '',
    };
    this.sort = { column: 'orderNumber', direction: 'asc' };
    this.page = 1;
    this.pageSize = 25;
    this.selectedId = null;
    this.selectedRows = new Set();
    this.columnVisibility = {};
    this.formErrors = {};
    this.materialCount = 0;
    this.lineAutocomplete = new Map();
    this.editCell = null;
    this.devMode = document.body.dataset.devMode === 'true';
    this.filtersKey = 'clorox.procurement.portal.orders.filters';
    this.gridKey = 'clorox.procurement.portal.orders.grid';
    this.recentSearches = getRecentSearches();
    this.restorePrefs();
    this.searchDebounced = debounce((value) => {
      this.query = value;
      this.page = 1;
      if (String(value || '').trim()) this.recentSearches = pushRecentSearch(value);
      if (this.devMode) console.log('[Orders] search query after debounce', value);
      this.renderList();
    }, 250);
  }

  mount() {
    this.materials = this.materialService.load();
    this.materialCount = this.materials.length;
    if (this.devMode) console.log('[Orders] material dataset count', this.materialCount);
    this.lines = this.createDraftLines();
    this.renderShell();
    this.loadState = 'loading';
    this.loadError = null;
    this.renderList();
    this.orderService.loadOrders()
      .then(() => {
        this.loadState = 'ready';
        this.loadError = null;
        this.renderList();
      })
      .catch((error) => {
        this.loadState = 'error';
        this.loadError = error;
        this.renderList();
      });
  }

  restorePrefs() {
    try {
      const raw = localStorage.getItem(this.filtersKey);
      if (raw) this.filters = { ...this.filters, ...JSON.parse(raw) };
    } catch {}
    try {
      const raw = localStorage.getItem(this.gridKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.gridMode = parsed.gridMode || this.gridMode;
        this.pageSize = Number(parsed.pageSize || this.pageSize);
        this.columnVisibility = parsed.columnVisibility || {};
        this.query = parsed.query || this.query;
      }
    } catch {}
    try {
      localStorage.removeItem('clorox.procurement.portal.orders.selection');
      localStorage.removeItem('clorox.procurement.portal.orders.selectedRows');
    } catch {}
  }

  persistPrefs() {
    try {
      localStorage.setItem(this.filtersKey, JSON.stringify(this.filters));
      localStorage.setItem(this.gridKey, JSON.stringify({
        gridMode: this.gridMode,
        pageSize: this.pageSize,
        columnVisibility: this.columnVisibility,
        query: this.query,
      }));
    } catch {}
  }

  createEmptyLine(lineNo = 10) {
    return {
      lineId: uuid(),
      lineNo,
      materialId: '',
      orderNumber: '',
      issuingDate: '',
      supplierName: '',
      arrivedAtWarehouse: '',
      materialCode: '',
      manufactureDescription: '',
      supplierDescription: '',
      quantity: '',
      unit: '',
      itemGroup: '',
      category: '',
      deliveryTerm: 'CIF',
      rdd: '',
      status: 'Draft',
      etsEtd: '',
      eta: '',
      ata: '',
      notes: '',
    };
  }

  createDraftLines() {
    return [this.createEmptyLine(10)];
  }

  normalizeLine(line) {
    return {
      ...line,
      lineId: line.lineId || uuid(),
      materialId: line.materialId || '',
      orderNumber: line.orderNumber || '',
      issuingDate: line.issuingDate || '',
      supplierName: line.supplierName || '',
      arrivedAtWarehouse: line.arrivedAtWarehouse || '',
      materialCode: line.materialCode || '',
      manufactureDescription: line.manufactureDescription || '',
      supplierDescription: line.supplierDescription || '',
      quantity: line.quantity ?? '',
      unit: line.unit || '',
      itemGroup: line.itemGroup || '',
      category: line.category || '',
      deliveryTerm: line.deliveryTerm || 'CIF',
      rdd: line.rdd || '',
      status: line.status || 'Draft',
      etsEtd: line.etsEtd || '',
      eta: line.eta || '',
      ata: line.ata || '',
      notes: line.notes || '',
    };
  }

  get rows() {
    return this.orderService.list({ query: this.query, status: this.status });
  }

  get totalPages() {
    return Math.max(1, Math.ceil(this.rows.length / this.pageSize));
  }

  setView(view, rowId = null) {
    this.view = view;
    this.selectedId = rowId;
    if (view === 'create') {
      this.selectedOrder = null;
      this.lines = this.createDraftLines();
    }
    if (view === 'list') this.selectedOrder = null;
    if (view === 'details' || view === 'edit') this.loadSelectedOrder(rowId);
    this.renderMain();
  }

  loadSelectedOrder(rowId) {
    const order = this.orderService.getById(rowId);
    this.selectedOrder = order || null;
    this.lines = order ? order.lines.map((line) => this.normalizeLine({
      ...line,
      orderNumber: order.orderNumber,
      supplierName: order.supplierName,
      status: order.status,
      rdd: order.rdd,
      deliveryTerm: order.deliveryTerm,
      eta: order.eta,
      notes: order.notes,
      issuingDate: order.issuingDate,
      arrivedAtWarehouse: order.arrivedAtWarehouse,
      etsEtd: order.etsEtd,
    })) : this.createDraftLines();
  }

  renderShell() {
    this.root.classList.add('orders-module');
    this.root.innerHTML = `
      <section class="orders-page">
        <div class="page-header">
          <div>
            <h1>Orders</h1>
            <p>Procurement orders module with mock enterprise workflow.</p>
          </div>
          <div class="module-badge">${connectionBadgeLabel()}</div>
        </div>
        <div class="orders-toolbar" id="ordersToolbar">
          <div class="quick-filters">
            <div class="search-field">
              <span class="search-icon">⌕</span>
              <input id="orderSearch" type="search" placeholder="Search orders, suppliers, materials, status" autocomplete="off" value="${escapeHtml(this.query)}">
              <button id="clearSearch" class="search-clear" type="button" aria-label="Clear search" ${this.query ? '' : 'hidden'}>×</button>
            </div>
            <select id="statusFilter" aria-label="Filter by status">
              <option value="">All Statuses</option>
              ${STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${this.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}
            </select>
            <select id="gridMode" aria-label="View mode">
              <option value="orders" ${this.gridMode === 'orders' ? 'selected' : ''}>Orders</option>
              <option value="lines" ${this.gridMode === 'lines' ? 'selected' : ''}>Material Lines</option>
            </select>
            <select id="pageSize" aria-label="Rows per page">
              ${[25,50,100,250].map((n) => `<option value="${n}" ${this.pageSize === n ? 'selected' : ''}>${n} rows</option>`).join('')}
            </select>
            <button class="secondary-button" id="filtersButton" type="button">Filters</button>
            <button class="secondary-button" id="columnsButton" type="button">Columns</button>
          </div>
          <div class="toolbar-actions">
            <button class="secondary-button" id="bulkStatus" type="button">Update Status</button>
            <button class="secondary-button" id="refreshOrders" type="button">Refresh Orders</button>
            <button class="secondary-button" id="refreshMaterials" type="button">Refresh Material Cache</button>
            <button class="primary-button" id="createOrder" type="button">Create Order</button>
          </div>
        </div>
        <div id="searchHistory" class="search-history" hidden></div>
        <div class="orders-filters panel" id="advancedFilters">
          <div class="form-grid grid-4">
            <label>Supplier Name <input data-filter="supplierName" value="${escapeHtml(this.filters.supplierName)}"></label>
            <label>Delivery Term <input data-filter="deliveryTerm" value="${escapeHtml(this.filters.deliveryTerm)}"></label>
            <label>Material Code <input data-filter="materialCode" value="${escapeHtml(this.filters.materialCode)}"></label>
            <label>Manufacture description <input data-filter="manufactureDescription" value="${escapeHtml(this.filters.manufactureDescription)}"></label>
            <label>Unit <input data-filter="unit" value="${escapeHtml(this.filters.unit)}"></label>
            <label>Issued from <input data-filter="issuingDateStart" type="date" value="${escapeHtml(this.filters.issuingDateStart)}"></label>
            <label>Issued to <input data-filter="issuingDateEnd" type="date" value="${escapeHtml(this.filters.issuingDateEnd)}"></label>
            <label>RDD from <input data-filter="rddStart" type="date" value="${escapeHtml(this.filters.rddStart)}"></label>
            <label>RDD to <input data-filter="rddEnd" type="date" value="${escapeHtml(this.filters.rddEnd)}"></label>
            <label>ETA from <input data-filter="etaStart" type="date" value="${escapeHtml(this.filters.etaStart)}"></label>
            <label>ETA to <input data-filter="etaEnd" type="date" value="${escapeHtml(this.filters.etaEnd)}"></label>
            <label>Arrived <select data-filter="arrivedAtWarehouse">
              <option value="any" ${this.filters.arrivedAtWarehouse === 'any' ? 'selected' : ''}>Any</option>
              <option value="blank" ${this.filters.arrivedAtWarehouse === 'blank' ? 'selected' : ''}>Blank</option>
              <option value="hasDate" ${this.filters.arrivedAtWarehouse === 'hasDate' ? 'selected' : ''}>Has Date</option>
            </select></label>
          </div>
          <div class="button-row">
            <button class="secondary-button" id="resetFilters" type="button">Reset All</button>
            <span class="filter-summary" id="filterSummary"></span>
          </div>
        </div>
        <div id="ordersContent"></div>
        <div id="ordersFormHost"></div>
        <dialog id="bulkStatusDialog" class="dialog-sheet">
          <form method="dialog" class="panel form-panel" id="bulkStatusDialogForm">
            <h3>Update Selected Status</h3>
            <p class="text-muted" id="bulkStatusSummary"></p>
            <label class="field-required">Status
              <select id="bulkStatusValue">${STATUSES.map((status) => `<option value="${escapeHtml(status)}">${escapeHtml(status)}</option>`).join('')}</select>
            </label>
            <div class="button-row">
              <button class="primary-button" value="confirm" type="submit">Apply</button>
              <button class="secondary-button" value="cancel" type="submit">Cancel</button>
            </div>
          </form>
        </dialog>
      </section>
    `;
    this.bindShellEvents();
  }

  bindShellEvents() {
    this.searchInput = this.root.querySelector('#orderSearch');
    this.clearSearchButton = this.root.querySelector('#clearSearch');
    this.statusFilter = this.root.querySelector('#statusFilter');
    this.gridModeSelect = this.root.querySelector('#gridMode');
    this.pageSizeSelect = this.root.querySelector('#pageSize');
    this.filterHost = this.root.querySelector('#advancedFilters');
    this.contentHost = this.root.querySelector('#ordersContent');
    this.formHost = this.root.querySelector('#ordersFormHost');
    this.bulkStatusDialog = this.root.querySelector('#bulkStatusDialog');
    this.bulkStatusSummary = this.root.querySelector('#bulkStatusSummary');
    this.bulkStatusValue = this.root.querySelector('#bulkStatusValue');
    this.root.querySelector('#createOrder').addEventListener('click', () => this.setView('create'));
    this.root.querySelector('#refreshOrders').addEventListener('click', () => {
      this.orderService.loadOrders({ forceLive: true }).then(() => this.renderList());
    });
    this.root.querySelector('#filtersButton').addEventListener('click', () => {
      this.filterHost?.classList.toggle('is-open');
    });
    this.root.querySelector('#columnsButton').addEventListener('click', () => {
      notify('info', 'Columns', 'Column visibility controls will appear in a future refinement. The grid remains functional.');
    });
    this.bulkStatusDialog?.addEventListener('close', () => {
      if (this.bulkStatusDialog.returnValue !== 'confirm') return;
      this.applyBulkStatus(this.bulkStatusValue?.value);
    });
    this.root.querySelector('#refreshMaterials').addEventListener('click', () => {
      this.materials = this.materialService.refresh();
      this.materialCount = this.materials.length;
      if (this.devMode) console.log('[Orders] material refresh', this.materialCount);
      notify('success', 'Cache refreshed', `Loaded ${this.materialCount} materials.`);
      if (this.view !== 'list') this.renderForm();
      this.orderService.loadOrders().then(() => this.renderList());
    });
    this.searchInput.addEventListener('input', (event) => {
      this.page = 1;
      this.updateSearchUI(event.target.value);
    });
    this.searchInput.addEventListener('focus', () => this.showSearchHistory());
    this.searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.searchInput.value) {
        event.preventDefault();
        this.clearSearch(true);
      }
    });
    this.clearSearchButton.addEventListener('click', () => this.clearSearch(true));
    this.statusFilter.addEventListener('change', (event) => {
      this.status = event.target.value;
      this.page = 1;
      this.renderList();
    });
    this.gridModeSelect.addEventListener('change', (event) => {
      this.gridMode = event.target.value;
      this.persistPrefs();
      this.page = 1;
      this.renderList();
    });
    this.pageSizeSelect.addEventListener('change', (event) => {
      this.pageSize = Number(event.target.value || 25);
      this.persistPrefs();
      this.page = 1;
      this.renderList();
    });
    this.root.querySelector('#resetFilters').addEventListener('click', () => {
      this.query = '';
      this.status = '';
      this.filters = {
        supplierName: '',
        deliveryTerm: '',
        unit: '',
        materialCode: '',
        manufactureDescription: '',
        arrivedAtWarehouse: 'any',
        issuingDateStart: '',
        issuingDateEnd: '',
        rddStart: '',
        rddEnd: '',
        etaStart: '',
        etaEnd: '',
      };
      this.searchInput.value = '';
      this.clearSearchButton.hidden = true;
      this.persistPrefs();
      this.renderList();
    });
    this.root.querySelectorAll('[data-filter]').forEach((input) => {
      input.addEventListener('input', (event) => {
        this.filters[input.dataset.filter] = event.target.value;
        this.persistPrefs();
        this.page = 1;
        this.renderList();
      });
    });
  }

  updateSearchUI(value) {
    this.query = value;
    this.clearSearchButton.hidden = !value;
    this.searchDebounced(value);
    if (value) this.showSearchHistory(); else this.hideSearchHistory();
  }

  clearSearch(keepFocus = false) {
    this.searchInput.value = '';
    this.clearSearchButton.hidden = true;
    this.query = '';
    this.page = 1;
    this.hideSearchHistory();
    this.renderList();
    if (keepFocus) this.searchInput.focus({ preventScroll: true });
  }

  showSearchHistory() {
    const root = this.root.querySelector('#searchHistory');
    if (!root) return;
    const items = (this.recentSearches || []).slice(0, 5);
    if (!items.length) {
      root.hidden = true;
      root.innerHTML = '';
      return;
    }
    root.hidden = false;
    root.innerHTML = `
      <div class="recent-searches-label">Recent searches</div>
      <div class="recent-searches-list">
        ${items.map((item) => `<button type="button" class="recent-search-chip" data-search-chip="${escapeHtml(item)}">${escapeHtml(item)}</button>`).join('')}
        <button type="button" class="recent-search-chip recent-search-clear" data-clear-search-history>Clear history</button>
      </div>
    `;
    root.querySelectorAll('[data-search-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.searchInput.value = btn.dataset.searchChip;
        this.updateSearchUI(btn.dataset.searchChip);
        this.searchInput.focus({ preventScroll: true });
      });
    });
    root.querySelector('[data-clear-search-history]')?.addEventListener('click', () => {
      clearRecentSearches();
      this.recentSearches = [];
      this.hideSearchHistory();
    });
  }

  hideSearchHistory() {
    const root = this.root.querySelector('#searchHistory');
    if (!root) return;
    root.hidden = true;
  }

  focusSearch() {
    if (!this.searchInput) return;
    this.searchInput.focus({ preventScroll: true });
    this.searchInput.select?.();
  }

  showSearchHistory() {
    const root = this.root.querySelector('#searchHistory');
    if (!root) return;
    const items = (this.recentSearches || []).slice(0, 5);
    if (!items.length) {
      root.hidden = true;
      root.innerHTML = '';
      return;
    }
    root.hidden = false;
    root.innerHTML = `
      <div class="recent-searches-label">Recent searches</div>
      <div class="recent-searches-list">
        ${items.map((item) => `<button type="button" class="recent-search-chip" data-search-chip="${escapeHtml(item)}">${escapeHtml(item)}</button>`).join('')}
        <button type="button" class="recent-search-chip recent-search-clear" data-clear-search-history>Clear history</button>
      </div>
    `;
    root.querySelectorAll('[data-search-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.searchInput.value = btn.dataset.searchChip;
        this.updateSearchUI(btn.dataset.searchChip);
        this.searchInput.focus({ preventScroll: true });
      });
    });
    root.querySelector('[data-clear-search-history]')?.addEventListener('click', () => {
      clearRecentSearches();
      this.recentSearches = [];
      this.hideSearchHistory();
    });
  }

  hideSearchHistory() {
    const root = this.root.querySelector('#searchHistory');
    if (!root) return;
    root.hidden = true;
  }

  filteredRows() {
    const query = this.query.trim().toLowerCase();
    const rows = this.orderService.list({ query, status: this.status, includeArchived: false });
    const filtered = rows.filter((row) => {
      if (this.gridMode === 'orders') {
        // Order list already flattened by service; group later in render.
      }
      const filters = this.filters;
      const supplierMatch = !filters.supplierName || String(row.supplierName || '').toLowerCase().includes(filters.supplierName.trim().toLowerCase());
      const deliveryMatch = !filters.deliveryTerm || String(row.deliveryTerm || '').toLowerCase().includes(filters.deliveryTerm.trim().toLowerCase());
      const unitMatch = !filters.unit || String(row.unit || '').toLowerCase().includes(filters.unit.trim().toLowerCase());
      const materialMatch = !filters.materialCode || String(row.materialCode || '').toLowerCase().includes(filters.materialCode.trim().toLowerCase());
      const descMatch = !filters.manufactureDescription || String(row.manufactureDescription || '').toLowerCase().includes(filters.manufactureDescription.trim().toLowerCase());
      const dateInRange = (field, start, end) => {
        if (!start && !end) return true;
        const value = row[field];
        if (!value) return false;
        const time = new Date(value).getTime();
        if (Number.isNaN(time)) return false;
        if (start && time < new Date(start).getTime()) return false;
        if (end && time > new Date(end).getTime()) return false;
        return true;
      };
      const arrivedOk = this.filters.arrivedAtWarehouse === 'any'
        || (this.filters.arrivedAtWarehouse === 'blank' && !String(row.arrivedAtWarehouse || '').trim())
        || (this.filters.arrivedAtWarehouse === 'hasDate' && Boolean(String(row.arrivedAtWarehouse || '').trim()));
      return supplierMatch && deliveryMatch && unitMatch && materialMatch && descMatch && arrivedOk
        && dateInRange('issuingDate', filters.issuingDateStart, filters.issuingDateEnd)
        && dateInRange('rdd', filters.rddStart, filters.rddEnd)
        && dateInRange('eta', filters.etaStart, filters.etaEnd);
    });
    return filtered;
  }

  groupRows(rows) {
    const map = new Map();
    rows.forEach((row) => {
      const key = String(row.orderNumber || '').trim();
      if (!key) return;
      const existing = map.get(key) || {
        orderNumber: row.orderNumber,
        supplierName: row.supplierName,
        issuingDate: row.issuingDate,
        materialCode: row.materialCode,
        manufactureDescription: row.manufactureDescription,
        supplierDescription: row.supplierDescription,
        quantity: row.quantity,
        unit: row.unit,
        status: row.status,
        rdd: row.rdd,
        deliveryTerm: row.deliveryTerm,
        eta: row.eta,
        ata: row.ata,
        arrivedAtWarehouse: row.arrivedAtWarehouse,
        materialCount: 0,
        lineCount: 0,
        selected: this.selectedRows.has(key),
        version: row.version,
        recordId: row.recordId,
        lineId: row.lineId,
        rows: [],
      };
      existing.rows.push(row);
      existing.materialCount += 1;
      existing.lineCount += 1;
      map.set(key, existing);
    });
    return [...map.values()].map((order) => ({
      ...order,
      materialCount: order.rows.length,
    }));
  }

  sortRows(rows) {
    const { column, direction } = this.sort;
    const factor = direction === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
      const av = a[column];
      const bv = b[column];
      const emptyA = av === '' || av == null;
      const emptyB = bv === '' || bv == null;
      if (emptyA && emptyB) return 0;
      if (emptyA) return 1;
      if (emptyB) return -1;
      if (column === 'quantity') return factor * (Number(av) - Number(bv));
      const ad = new Date(av).getTime();
      const bd = new Date(bv).getTime();
      if (!Number.isNaN(ad) && !Number.isNaN(bd) && String(av).includes('-')) return factor * (ad - bd);
      return factor * String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
    });
  }

  renderList() {
    if (!this.contentHost) return;
    if (this.loadState === 'loading') {
      this.contentHost.innerHTML = `
        <div class="orders-loading">
          <div class="skeleton-line"></div>
          <div class="skeleton-grid">
            ${Array.from({ length: 5 }).map(() => '<div class="skeleton-card"></div>').join('')}
          </div>
          <p class="loading-note">Loading live orders...</p>
        </div>
      `;
      return;
    }
    const filtered = this.filteredRows();
    const rows = this.gridMode === 'lines' ? filtered : this.groupRows(filtered);
    const sorted = this.sortRows(rows);
    this.rowsSnapshot = sorted;
    const pageRows = sorted.slice((this.page - 1) * this.pageSize, this.page * this.pageSize);
    const hasOrders = this.orderService.getAll().length > 0;
    const empty = !rows.length;
    const filteredEmpty = hasOrders && !sorted.length && (this.query.trim() || this.status || Object.values(this.filters).some((value) => String(value || '').trim() && String(value) !== 'any'));
    this.contentHost.innerHTML = `
      <div class="orders-summary">
        <div class="results-count">${rows.length} result${rows.length === 1 ? '' : 's'} · ${this.gridMode === 'orders' ? 'Orders view' : 'Material lines view'}</div>
        <div class="results-count">${this.selectedRows.size ? `${this.selectedRows.size} selected` : 'No rows selected'}</div>
      </div>
      ${this.loadState === 'error' ? `
        <div class="empty-state error-state">
          <h3>Orders could not be refreshed</h3>
          <p>${escapeHtml(this.loadError?.message || 'The grid is showing cached data if available.')}</p>
          <div class="button-row">
            <button class="primary-button" type="button" data-action="create-order-empty">Create Order</button>
            <button class="secondary-button" type="button" data-action="retry-load">Refresh Orders</button>
          </div>
        </div>
      ` : empty && !filteredEmpty && !hasOrders ? `
        <div class="empty-state">
          <h3>No orders yet</h3>
          <p>Create your first procurement order to start tracking live orders.</p>
          <div class="button-row">
            <button class="primary-button" type="button" data-action="create-order-empty">Create Order</button>
            <button class="secondary-button" type="button" data-action="retry-load">Refresh Orders</button>
          </div>
        </div>
      ` : filteredEmpty ? `
        <div class="empty-state">
          <h3>No matching orders</h3>
          <p>Try changing your search or filters.</p>
          <div class="button-row">
            <button class="secondary-button" type="button" data-action="clear-filters">Clear Filters</button>
            <button class="secondary-button" type="button" data-action="reset-search">Reset Search</button>
          </div>
        </div>
      ` : `
      <div class="table-wrap">
        <table class="orders-table">
          <thead>
            <tr>
              <th><input type="checkbox" aria-label="Select all filtered rows" id="selectAllRows"></th>
              <th data-sort="orderNumber">Order#</th>
              <th data-sort="issuingDate">Issuing date</th>
              <th data-sort="supplierName">Supplier Name</th>
              <th data-sort="materialCode">Material Code</th>
              <th data-sort="manufactureDescription">Manufacture description</th>
              <th data-sort="supplierDescription">Supplier Description</th>
              <th data-sort="quantity">Quantity</th>
              <th data-sort="unit">Unit</th>
              <th data-sort="deliveryTerm">Delivery Term</th>
              <th data-sort="rdd">RDD</th>
              <th data-sort="status">Status</th>
              <th data-sort="etsEtd">ETS / ETD</th>
              <th data-sort="eta">ETA</th>
              <th data-sort="ata">ATA</th>
              <th data-sort="arrivedAtWarehouse">Arrived at warehouse</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${pageRows.map((row) => `
              <tr data-order-number="${escapeHtml(row.orderNumber)}" class="${this.selectedRows.has(row.orderNumber) ? 'row-selected' : ''}">
                <td><input type="checkbox" class="row-select" data-order-number="${escapeHtml(row.orderNumber)}" ${this.selectedRows.has(row.orderNumber) ? 'checked' : ''}></td>
                <td>${escapeHtml(row.orderNumber)}</td>
                <td>${escapeHtml(row.issuingDate || '')}</td>
                <td>${escapeHtml(row.supplierName)}</td>
                <td>${escapeHtml(row.materialCode || '')}</td>
                <td>${escapeHtml(row.manufactureDescription || '')}</td>
                <td>${escapeHtml(row.supplierDescription || '')}</td>
                <td>${this.renderCell(row, 'quantity', row.quantity)}</td>
                <td>${this.renderCell(row, 'unit', row.unit)}</td>
                <td>${this.renderCell(row, 'deliveryTerm', row.deliveryTerm)}</td>
                <td>${escapeHtml(row.rdd || '')}</td>
                <td>${this.renderCell(row, 'status', `<span class="${statusClass(row.status)}">${escapeHtml(row.status)}</span>`)}</td>
                <td>${this.renderCell(row, 'etsEtd', row.etsEtd || '')}</td>
                <td>${escapeHtml(row.eta || '')}</td>
                <td>${this.renderCell(row, 'ata', row.ata || '')}</td>
                <td>${this.renderCell(row, 'arrivedAtWarehouse', row.arrivedAtWarehouse || '')}</td>
                <td>
                  <button class="text-button" data-action="details" data-id="${row.id}">View</button>
                  <button class="text-button" data-action="edit" data-id="${row.id}">Edit</button>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="pagination">
        <button class="secondary-button" data-page="prev">Prev</button>
        <span>Page ${this.page} of ${this.totalPages}</span>
        <button class="secondary-button" data-page="next">Next</button>
        <button class="secondary-button" data-action="bulk-update-status">Bulk Status</button>
      </div>`}
    `;
    this.bindListEvents();
  }

  bindListEvents() {
    this.contentHost.querySelectorAll('[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const column = th.dataset.sort;
        this.sort.direction = this.sort.column === column && this.sort.direction === 'asc' ? 'desc' : 'asc';
        this.sort.column = column;
        this.renderList();
      });
    });
    const selectAll = this.contentHost.querySelector('#selectAllRows');
    if (selectAll) {
      selectAll.checked = this.rowsSnapshot?.length && this.rowsSnapshot.every((row) => this.selectedRows.has(row.orderNumber));
      selectAll.addEventListener('change', (event) => {
        const checked = event.target.checked;
        (this.rowsSnapshot || []).forEach((row) => {
          if (checked) this.selectedRows.add(row.orderNumber); else this.selectedRows.delete(row.orderNumber);
        });
        this.renderList();
      });
    }
    this.contentHost.querySelectorAll('.row-select').forEach((checkbox) => {
      checkbox.addEventListener('change', (event) => {
        const orderNumber = checkbox.dataset.orderNumber;
        if (event.target.checked) this.selectedRows.add(orderNumber); else this.selectedRows.delete(orderNumber);
        this.renderList();
      });
    });
    this.contentHost.querySelectorAll('[data-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.page === 'prev') this.page = Math.max(1, this.page - 1);
        if (btn.dataset.page === 'next') this.page = Math.min(this.totalPages, this.page + 1);
        this.renderList();
      });
    });
    this.contentHost.querySelectorAll('[data-action="create-order-empty"]').forEach((btn) => btn.addEventListener('click', () => this.setView('create')));
    this.contentHost.querySelectorAll('[data-action="retry-load"]').forEach((btn) => btn.addEventListener('click', () => {
      this.loadState = 'loading';
      this.renderList();
      this.orderService.loadOrders({ forceLive: true }).then(() => {
        this.loadState = 'ready';
        this.loadError = null;
        this.renderList();
      }).catch((error) => {
        this.loadState = 'error';
        this.loadError = error;
        this.renderList();
      });
    }));
    this.contentHost.querySelectorAll('[data-action="clear-filters"]').forEach((btn) => btn.addEventListener('click', () => {
      this.filters = {
        supplierName: '',
        deliveryTerm: '',
        unit: '',
        materialCode: '',
        manufactureDescription: '',
        arrivedAtWarehouse: 'any',
        issuingDateStart: '',
        issuingDateEnd: '',
        rddStart: '',
        rddEnd: '',
        etaStart: '',
        etaEnd: '',
      };
      this.persistPrefs();
      this.renderList();
    }));
    this.contentHost.querySelectorAll('[data-action="reset-search"]').forEach((btn) => btn.addEventListener('click', () => {
      this.query = '';
      if (this.searchInput) this.searchInput.value = '';
      if (this.clearSearchButton) this.clearSearchButton.hidden = true;
      this.renderList();
    }));
    this.contentHost.querySelector('[data-action="bulk-update-status"]')?.addEventListener('click', () => this.bulkUpdateStatus());
    this.contentHost.querySelectorAll('[data-action="details"]').forEach((btn) => btn.addEventListener('click', () => this.setView('details', btn.dataset.id)));
    this.contentHost.querySelectorAll('[data-action="edit"]').forEach((btn) => btn.addEventListener('click', () => this.setView('edit', btn.dataset.id)));
    this.contentHost.querySelectorAll('[data-editable-cell]').forEach((cell) => {
      cell.addEventListener('dblclick', () => this.openCellEditor(cell));
      cell.addEventListener('click', () => {
        if (!cell.querySelector('input, select')) this.openCellEditor(cell);
      });
    });
  }

  renderCell(row, field, value) {
    const isEditable = ['quantity', 'unit', 'deliveryTerm', 'rdd', 'status', 'etsEtd', 'eta', 'ata', 'arrivedAtWarehouse'].includes(field);
    const attrs = `data-editable-cell="true" data-field="${field}" data-order-number="${escapeHtml(row.orderNumber)}" data-line-id="${escapeHtml(row.lineId || '')}" data-record-id="${escapeHtml(row.recordId || '')}" data-version="${escapeHtml(String(row.version || 1))}"`;
    const content = field === 'status' ? `<span class="${statusClass(row.status)}">${escapeHtml(row.status)}</span>` : escapeHtml(String(value ?? ''));
    return isEditable ? `<span class="editable-cell" ${attrs}>${content}</span>` : content;
  }

  openCellEditor(cell) {
    const field = cell.dataset.field;
    const orderNumber = cell.dataset.orderNumber;
    const row = (this.rowsSnapshot || []).find((item) => item.orderNumber === orderNumber);
    if (!row) return;
    if (this.editCell && this.editCell !== cell) this.cancelEdit();
    const original = field === 'status' ? row.status : row[field];
    this.editCell = cell;
    let editor = null;
    if (field === 'status') {
      editor = document.createElement('select');
      editor.innerHTML = STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${String(original) === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('');
    } else if (['rdd', 'etsEtd', 'eta', 'ata'].includes(field)) {
      editor = document.createElement('input');
      editor.type = 'date';
      editor.value = original || '';
    } else if (field === 'quantity') {
      editor = document.createElement('input');
      editor.type = 'number';
      editor.step = 'any';
      editor.min = '0.01';
      editor.inputMode = 'decimal';
      editor.value = original ?? '';
    } else {
      editor = document.createElement('input');
      editor.type = 'text';
      editor.value = original || '';
    }
    editor.className = 'inline-editor';
    const save = async () => {
      const next = field === 'quantity' ? normalizeQuantity(editor.value) : editor.value;
      if (String(next ?? '') === String(original ?? '')) return this.cancelEdit();
      try {
        cell.classList.add('saving');
        if (field === 'quantity' || field === 'unit') {
          const targetLine = row.lineId || row.materialCode;
          await this.orderService.updateOrderLineField(orderNumber, targetLine, field, next, row.version);
        } else if (field === 'status') {
          await this.orderService.updateOrderStatus(orderNumber, next, row.version);
        } else {
          await this.orderService.updateOrderField(orderNumber, field, next, row.version);
        }
        notify('success', 'Saved', 'Changes synced to Google Sheets.');
        await this.orderService.loadOrders({ forceLive: true });
        this.renderList();
      } catch (error) {
        notify('error', 'Save failed', error?.message || 'Unable to save changes.');
        this.renderList();
      } finally {
        this.editCell = null;
      }
    };
    const cancel = () => this.renderList();
    editor.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); save(); }
      if (event.key === 'Escape') { event.preventDefault(); cancel(); }
    });
    editor.addEventListener('blur', () => save());
    cell.innerHTML = '';
    cell.append(editor);
    editor.focus({ preventScroll: true });
  }

  cancelEdit() {
    this.editCell = null;
    this.renderList();
  }

  bulkUpdateStatus() {
    const orderNumbers = [...this.selectedRows];
    if (!orderNumbers.length) {
      notify('warning', 'No selection', 'Select one or more orders first.');
      return;
    }
    if (this.bulkStatusSummary) {
      this.bulkStatusSummary.textContent = `${orderNumbers.length} selected order${orderNumbers.length === 1 ? '' : 's'} will be updated.`;
    }
    if (this.bulkStatusValue) this.bulkStatusValue.value = this.status && STATUSES.includes(this.status) ? this.status : 'Open';
    this.bulkStatusDialog?.showModal();
  }

  applyBulkStatus(status) {
    const orderNumbers = [...this.selectedRows];
    if (!status || !STATUSES.includes(status) || !orderNumbers.length) return;
    this.orderService.bulkUpdateStatus(orderNumbers, status).then(() => {
      notify('success', 'Bulk status updated', `${orderNumbers.length} order(s) updated.`);
      this.orderService.loadOrders({ forceLive: true }).then(() => this.renderList());
    });
  }

  currentLineIndexById(lineId) {
    return this.lines.findIndex((line) => line.lineId === lineId);
  }

  clearAutocompleteInstances() {
    this.lineAutocomplete.forEach((instance) => instance.destroy());
    this.lineAutocomplete.clear();
  }

  syncFromLine(lineId) {
    const index = this.currentLineIndexById(lineId);
    return index >= 0 ? this.lines[index] : null;
  }

  applyMaterialToLine(lineId, material) {
    const index = this.currentLineIndexById(lineId);
    if (index < 0) return;
    const line = this.lines[index];
    Object.assign(line, {
      materialId: material.id,
      manufactureDescription: material.manufactureDescription,
      materialCode: material.materialCode,
      supplierDescription: material.supplierDescription || '',
      supplierName: material.supplierName || '',
      unit: material.unit || '',
      itemGroup: material.itemGroup || '',
      category: material.category || '',
    });
    if (this.devMode) console.log('[Orders] material selected', material.id, material.materialCode);
    this.renderForm({ preserveLineId: lineId });
  }

  clearMaterialFromLine(lineId, { preserveQuery = false, reopen = false } = {}) {
    const index = this.currentLineIndexById(lineId);
    if (index < 0) return;
    const line = this.lines[index];
    this.resetMaterialFields(line);
    if (reopen) {
      this.renderForm({ preserveLineId: lineId });
      return;
    }
    this.renderForm({ preserveLineId: preserveQuery ? lineId : null });
  }

  resetMaterialFields(line) {
    if (!line) return;
    Object.assign(line, {
      materialId: '',
      materialCode: '',
      manufactureDescription: '',
      supplierDescription: '',
      supplierName: '',
      unit: '',
      itemGroup: '',
      category: '',
    });
  }

  lineSearch(term, { open = false } = {}) {
    const query = String(term || '').trim().toLowerCase();
    const list = this.materials || [];
    if (!list.length) return [];
    if (!query && !open) return [];
    const matches = list.filter((item) => [item.manufactureDescription, item.materialCode, item.supplierDescription, item.supplierName, item.itemName]
      .some((value) => String(value || '').toLowerCase().includes(query)));
    return (open && !query ? list : matches).slice(0, 10);
  }

  mountAutocompleteForLine(lineId, input, button, popup) {
    const line = this.syncFromLine(lineId);
    if (!line) return;
    const existing = this.lineAutocomplete.get(lineId);
    if (existing) existing.destroy();
    const instance = new Autocomplete({
      lineId,
      input,
      button,
      popup,
      clearButton: this.root.querySelector(`[data-line-id="${lineId}"] [data-action="clear-material"]`),
      devMode: this.devMode,
      selectedMaterialId: line.materialId || '',
      selectedDisplayValue: line.manufactureDescription || '',
      datasetStatus: !this.materialService.lastError ? (this.materials?.length ? 'loaded' : 'empty') : 'unavailable',
      search: (term, options) => {
        const searchTerm = options?.mode === 'all' ? '' : term;
        const items = this.lineSearch(searchTerm, options).map((item) => item);
        return items.map((item) => ({
          id: item.id || item.materialCode,
          ...item,
        }));
      },
      onSelect: (material) => this.applyMaterialToLine(lineId, material),
      onClear: (options = {}) => this.clearMaterialFromLine(lineId, options),
      onOpen: () => {
        const count = this.materials?.length || 0;
        if (this.devMode) console.log('[Orders] autocomplete open', lineId, count);
      },
      onValidate: (value) => {
        if (!this.materials || !this.materials.length) return 'empty';
        if (!value) return 'empty';
        const match = this.materials.find((item) => item.manufactureDescription.toLowerCase() === String(value).trim().toLowerCase());
        return match ? '' : 'invalid';
      },
    });
    this.lineAutocomplete.set(lineId, instance);
    if (this.devMode) {
      console.log('[Orders] autocomplete mount', lineId, this.lineAutocomplete.size);
    }
  }

  createLineCard(line, index, errors = {}) {
    const safeId = line.lineId;
    return `
      <article class="order-line-card" data-line-id="${safeId}">
        <div class="form-grid">
          <label>Manufacture Description
            <div class="autocomplete-control">
              <input data-field="manufactureDescription" data-line-id="${safeId}" value="${escapeHtml(line.manufactureDescription)}" autocomplete="off" aria-invalid="${errors.manufactureDescription ? 'true' : 'false'}">
              <button type="button" class="autocomplete-clear" data-action="clear-material" aria-label="Clear material" ${line.manufactureDescription ? '' : 'hidden'}>×</button>
              <button type="button" class="autocomplete-chevron" aria-label="Open material list" data-action="open-material">⌄</button>
              <div class="autocomplete-popup" id="autocomplete-${safeId}" data-role="popup"></div>
            </div>
            ${errors.manufactureDescription ? `<span class="field-error">${escapeHtml(errors.manufactureDescription)}</span>` : ''}
          </label>
          <label>Material Code <input data-field="materialCode" value="${escapeHtml(line.materialCode)}" readonly class="read-only-field"></label>
          <label>Supplier Description <input data-field="supplierDescription" value="${escapeHtml(line.supplierDescription)}" readonly class="read-only-field"></label>
          <label>Supplier Name <input data-field="supplierName" value="${escapeHtml(line.supplierName)}" readonly class="read-only-field"></label>
          <label>Quantity
            <input data-field="quantity" type="number" min="0.01" step="any" inputmode="decimal" value="${escapeHtml(line.quantity)}" aria-invalid="${errors.quantity ? 'true' : 'false'}">
            ${errors.quantity ? `<span class="field-error">${escapeHtml(errors.quantity)}</span>` : ''}
          </label>
          <label>Unit <input data-field="unit" list="unitOptions" value="${escapeHtml(line.unit)}"></label>
          <label>Delivery Term <input data-field="deliveryTerm" value="${escapeHtml(line.deliveryTerm)}"></label>
          <label>RDD <input data-field="rdd" type="date" value="${escapeHtml(line.rdd)}" aria-invalid="${errors.rdd ? 'true' : 'false'}">${errors.rdd ? `<span class="field-error">${escapeHtml(errors.rdd)}</span>` : ''}</label>
          <label>Status
            <select data-field="status">${STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${line.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select>
            ${errors.status ? `<span class="field-error">${escapeHtml(errors.status)}</span>` : ''}
          </label>
          <label>ETS / ETD <input data-field="etsEtd" type="date" value="${escapeHtml(line.etsEtd || '')}" aria-invalid="${errors.etsEtd ? 'true' : 'false'}">${errors.etsEtd ? `<span class="field-error">${escapeHtml(errors.etsEtd)}</span>` : ''}</label>
          <label>ETA <input data-field="eta" type="date" value="${escapeHtml(line.eta)}" aria-invalid="${errors.eta ? 'true' : 'false'}">${errors.eta ? `<span class="field-error">${escapeHtml(errors.eta)}</span>` : ''}</label>
          <label>ATA <input data-field="ata" type="date" value="${escapeHtml(line.ata)}" aria-invalid="${errors.ata ? 'true' : 'false'}">${errors.ata ? `<span class="field-error">${escapeHtml(errors.ata)}</span>` : ''}</label>
        </div>
        <div class="line-action-buttons">
          <button type="button" data-action="move-up">Up</button>
          <button type="button" data-action="move-down">Down</button>
          <button type="button" data-action="duplicate-line">Duplicate</button>
          <button type="button" data-action="remove-line">Remove</button>
        </div>
      </article>
    `;
  }

  renderForm({ preserveLineId = null } = {}) {
    if (!this.formHost) return;
    this.clearAutocompleteInstances();
    const order = this.lines[0] || this.createEmptyLine();
    const selectedMaterial = order.materialId ? this.materials.find((item) => item.id === order.materialId) : null;
    const cacheStatus = this.materials?.length ? 'Cached' : 'Empty';
    this.formHost.innerHTML = `
      <div class="orders-form-shell">
        <div class="form-header">
          <h2>${this.view === 'edit' ? 'Edit Order' : this.view === 'details' ? 'Order Details' : 'Create Order'}</h2>
          <div class="mock-badge">${connectionBadgeLabel()}</div>
        </div>
        <div class="cache-meta">Last refresh: ${this.materialService.lastRefresh || 'Never'} | Records: ${this.materialCount} | Status: ${cacheStatus}${selectedMaterial ? ` | Selected: ${escapeHtml(selectedMaterial.materialCode)}` : ''}</div>
        ${this.view === 'details' ? this.renderDetailsCard(order) : ''}
        ${this.view !== 'details' ? this.renderFormBody() : ''}
      </div>
    `;
    if (this.view !== 'details') {
      this.mountFormLineAutocompletes();
      this.bindFormEvents();
    }
    if (preserveLineId) {
      const current = this.root.querySelector(`[data-line-id="${preserveLineId}"] [data-field="manufactureDescription"]`);
      if (current) current.focus({ preventScroll: true });
    }
  }

  renderFormBody() {
    const order = this.lines[0] || this.createEmptyLine();
    return `
      <section class="panel form-panel">
        <h3>Order Information</h3>
        <div class="form-grid">
          <label>Order# <input data-order-field="orderNumber" value="${escapeHtml(order.orderNumber)}"></label>
          <label>Supplier Name <input data-order-field="supplierName" value="${escapeHtml(order.supplierName)}"></label>
          <label>Status
            <select data-order-field="status">${STATUSES.map((status) => `<option value="${escapeHtml(status)}" ${order.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}</select>
          </label>
          <label>Issuing date <input data-order-field="issuingDate" type="date" value="${escapeHtml(order.issuingDate)}"></label>
          <label>Arrived at warehouse <input data-order-field="arrivedAtWarehouse" value="${escapeHtml(order.arrivedAtWarehouse)}"></label>
        </div>
      </section>
      <section class="panel form-panel">
        <h3>Supplier and Material</h3>
        <div id="linesHost">
          ${this.lines.map((line, index) => this.createLineCard(line, index, this.formErrors[index] || {})).join('')}
        </div>
        <div class="button-row">
          <button class="secondary-button" type="button" data-action="add-line">Add Line</button>
        </div>
      </section>
      <datalist id="unitOptions">
        ${['KG','TON','L','PCS','DRUM','BAG','BOX','PALLET'].map((unit) => `<option value="${unit}"></option>`).join('')}
      </datalist>
      <div class="button-row">
        <button class="primary-button" type="button" data-action="save-order">Save</button>
        <button class="secondary-button" type="button" data-action="cancel-order">Cancel</button>
        <button class="secondary-button" type="button" data-action="reset-order">Reset</button>
      </div>
    `;
  }

  renderDetailsCard(row) {
    return `
      <div class="panel details-panel">
        <div class="details-grid">
          <div><span>Order Number</span><strong>${escapeHtml(row.orderNumber)}</strong></div>
          <div><span>Supplier</span><strong>${escapeHtml(row.supplierName)}</strong></div>
          <div><span>Material</span><strong>${escapeHtml(row.materialCode)}</strong></div>
          <div><span>Description</span><strong>${escapeHtml(row.manufactureDescription)}</strong></div>
          <div><span>Status</span><strong><span class="${statusClass(row.status)}">${escapeHtml(row.status)}</span></strong></div>
          <div><span>Quantity</span><strong>${escapeHtml(row.quantity)}</strong></div>
        </div>
        <div class="button-row"><button class="secondary-button" type="button" data-action="cancel-order">Back</button></div>
      </div>
    `;
  }

  mountFormLineAutocompletes() {
    this.lines.forEach((line) => {
      const input = this.root.querySelector(`[data-line-id="${line.lineId}"] [data-field="manufactureDescription"]`);
      const button = this.root.querySelector(`[data-line-id="${line.lineId}"] [data-action="open-material"]`);
      const popup = this.root.querySelector(`#autocomplete-${line.lineId}`);
      if (!input || !button || !popup) return;
      this.mountAutocompleteForLine(line.lineId, input, button, popup);
    });
  }

  bindFormEvents() {
    const orderMap = ['orderNumber', 'supplierName', 'status', 'issuingDate', 'arrivedAtWarehouse'];
    orderMap.forEach((field) => {
      const el = this.root.querySelector(`[data-order-field="${field}"]`);
      if (el) {
        el.addEventListener('input', (event) => {
          this.lines[0][field] = event.target.value;
        });
      }
    });

    this.root.querySelectorAll('[data-action="add-line"]').forEach((btn) => btn.addEventListener('click', () => this.addLine()));
    this.root.querySelectorAll('[data-action="cancel-order"]').forEach((btn) => btn.addEventListener('click', () => this.setView('list')));
    this.root.querySelectorAll('[data-action="reset-order"]').forEach((btn) => btn.addEventListener('click', () => { this.lines = this.createDraftLines(); this.formErrors = {}; this.renderForm(); }));
    this.root.querySelectorAll('[data-action="save-order"]').forEach((btn) => btn.addEventListener('click', () => this.saveOrder()));

    this.root.querySelectorAll('.order-line-card').forEach((card) => {
      const lineId = card.dataset.lineId;
      const index = this.currentLineIndexById(lineId);
      const line = this.lines[index];
      card.querySelector('[data-action="duplicate-line"]').addEventListener('click', () => this.duplicateLine(lineId));
      card.querySelector('[data-action="remove-line"]').addEventListener('click', () => this.removeLine(lineId));
      card.querySelector('[data-action="move-up"]').addEventListener('click', () => this.reorderLine(lineId, -1));
      card.querySelector('[data-action="move-down"]').addEventListener('click', () => this.reorderLine(lineId, 1));
      card.querySelectorAll('[data-field]').forEach((input) => {
        input.addEventListener('input', (event) => {
          const field = input.dataset.field;
          if (field === 'manufactureDescription') {
            const line = this.lines[this.currentLineIndexById(lineId)];
            if (line?.materialId && String(event.target.value).trim() !== String(line.manufactureDescription || '').trim()) {
              this.resetMaterialFields(line);
            }
          }
          this.updateLineField(lineId, input.dataset.field, event.target.value);
        });
        input.addEventListener('change', (event) => this.updateLineField(lineId, input.dataset.field, event.target.value));
        input.addEventListener('blur', () => this.validateLine(lineId));
      });
      const clearButton = card.querySelector('[data-action="clear-material"]');
      if (clearButton) {
        clearButton.addEventListener('click', () => {
          this.clearMaterialFromLine(lineId);
        });
      }
      if (this.devMode) console.log('[Orders] line mounted', lineId, index);
      if (line && line.materialId) {
        const material = this.materials.find((item) => item.id === line.materialId || item.materialCode === line.materialCode);
        if (material) this.applyMaterialToLine(lineId, material);
      }
    });
  }

  updateLineField(lineId, field, value) {
    const index = this.currentLineIndexById(lineId);
    if (index < 0) return;
    const line = this.lines[index];
    if (field === 'quantity') {
      const raw = String(value ?? '').trim();
      const normalized = raw === '' ? null : Number(raw);
      line.quantity = Number.isFinite(normalized) ? normalized : value;
      if (this.devMode) {
        console.log('[Orders] quantity update', {
          lineId,
          raw,
          normalized,
          normalizedType: typeof normalized,
          valid: Number.isFinite(normalized) && normalized > 0,
          line,
        });
      }
      this.validateLine(lineId);
      return;
    }
    line[field] = value;
    if (field === 'manufactureDescription') {
      if (!value) this.clearMaterialFromLine(lineId);
      const matches = this.materialService.search(value, 1);
      const exact = matches.find((item) => item.manufactureDescription.toLowerCase() === String(value).trim().toLowerCase());
      if (exact) this.applyMaterialToLine(lineId, exact);
    }
    if (field === 'materialCode') {
      const exact = this.materialService.findByMaterialCode(value);
      if (exact) this.applyMaterialToLine(lineId, exact);
    }
    this.validateLine(lineId);
  }

  validateLine(lineId) {
    const index = this.currentLineIndexById(lineId);
    if (index < 0) return;
    const line = this.lines[index];
    const errors = {};
    if (!line.manufactureDescription) errors.manufactureDescription = 'Select a valid material from the list.';
    else if (!line.materialId) errors.manufactureDescription = 'Select a valid material from the list.';
    const quantityError = getQuantityError(line.quantity);
    if (quantityError) errors.quantity = quantityError;
    if (line.rdd && Number.isNaN(new Date(line.rdd).getTime())) errors.rdd = 'Enter a valid date.';
    if (line.eta && Number.isNaN(new Date(line.eta).getTime())) errors.eta = 'Enter a valid date.';
    if (line.status && !STATUSES.includes(line.status)) errors.status = 'Select a valid status.';
    const duplicates = this.lines.filter((item) => item.materialCode && item.materialCode === line.materialCode);
    if (line.materialCode && duplicates.length > 1) errors.materialCode = 'Duplicate material lines are not allowed.';
    this.formErrors[index] = errors;
    this.renderLineErrors(lineId, errors);
    return errors;
  }

  renderLineErrors(lineId, errors) {
    const card = this.root.querySelector(`[data-line-id="${lineId}"]`);
    if (!card) return;
    const index = this.currentLineIndexById(lineId);
    const line = index >= 0 ? this.lines[index] : null;
    const mdLabel = card.querySelector('[data-field="manufactureDescription"]').closest('label');
    let existing = mdLabel.querySelector('.field-error');
    if (existing) existing.remove();
    if (errors.manufactureDescription) {
      const span = document.createElement('span');
      span.className = 'field-error';
      span.textContent = errors.manufactureDescription;
      mdLabel.appendChild(span);
    }
    ['quantity', 'rdd', 'eta', 'status', 'materialCode'].forEach((field) => {
      const input = card.querySelector(`[data-field="${field}"]`);
      if (input) input.setAttribute('aria-invalid', errors[field] ? 'true' : 'false');
    });
    const quantityInput = card.querySelector('[data-field="quantity"]');
    if (quantityInput) quantityInput.value = !line || line.quantity === '' || line.quantity == null ? '' : String(line.quantity);
    const qtyError = card.querySelector('.field-error[data-quantity-error="true"]');
    if (qtyError) qtyError.remove();
    if (errors.quantity && quantityInput) {
      const span = document.createElement('span');
      span.className = 'field-error';
      span.dataset.quantityError = 'true';
      span.textContent = errors.quantity;
      quantityInput.closest('label').appendChild(span);
    }
  }

  addLine() {
    const maxNo = this.lines.length ? Math.max(...this.lines.map((line) => line.lineNo)) : 0;
    this.lines.push(this.createEmptyLine(maxNo + 10));
    this.renderForm();
  }

  duplicateLine(lineId) {
    const index = this.currentLineIndexById(lineId);
    if (index < 0) return;
    const source = this.lines[index];
    const duplicate = this.normalizeLine({
      ...source,
      lineId: uuid(),
      lineNo: Math.max(...this.lines.map((line) => line.lineNo)) + 10,
    });
    this.lines.splice(index + 1, 0, duplicate);
    this.renderForm();
  }

  removeLine(lineId) {
    if (this.lines.length === 1) return;
    const index = this.currentLineIndexById(lineId);
    if (index < 0) return;
    const [removed] = this.lines.splice(index, 1);
    const instance = this.lineAutocomplete.get(removed.lineId);
    if (instance) instance.destroy();
    this.lineAutocomplete.delete(removed.lineId);
    if (this.devMode) console.log('[Orders] autocomplete destroy', removed.lineId);
    this.renderForm();
  }

  reorderLine(lineId, delta) {
    const index = this.currentLineIndexById(lineId);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= this.lines.length) return;
    const [moved] = this.lines.splice(index, 1);
    this.lines.splice(target, 0, moved);
    this.renderForm();
  }

  saveOrder() {
    const errors = {};
    let hasErrors = false;
    this.lines.forEach((line, index) => {
      const lineErrors = this.validateLine(line.lineId);
      if (Object.keys(lineErrors || {}).length) {
        errors[index] = lineErrors;
        hasErrors = true;
      }
    });
    this.formErrors = errors;
    if (hasErrors) {
      notify('error', 'Validation error', 'Please correct the highlighted fields before saving.');
      this.renderForm();
      return;
    }
    const order = {
      recordId: this.selectedOrder?.recordId || this.selectedId || crypto.randomUUID(),
      version: this.selectedOrder?.version || 1,
      orderNumber: this.lines[0]?.orderNumber || '',
      supplierName: this.lines[0]?.supplierName || '',
      issuingDate: this.lines[0]?.issuingDate || '',
      status: this.lines[0]?.status || 'Draft',
      rdd: this.lines[0]?.rdd || '',
      deliveryTerm: this.lines[0]?.deliveryTerm || '',
      arrivedAtWarehouse: this.lines[0]?.arrivedAtWarehouse || '',
      eta: this.lines[0]?.eta || '',
      etsEtd: this.lines[0]?.etsEtd || '',
      lines: this.lines.map((line, index) => ({
        ...line,
        lineNumber: line.lineNumber || ((index + 1) * 10),
        quantity: Number(line.quantity || 0),
      })),
    };
    const action = this.view === 'edit' ? 'updateOrder' : 'createOrder';
    const runner = action === 'updateOrder' ? this.orderService.updateOrder(order) : this.orderService.createOrder(order);
    runner.then((result) => {
      if (result?.queued) {
        notify('warning', 'Queued Offline', 'Saved locally and queued for sync.');
      } else {
        notify('success', 'Order saved and synced to Google Sheets.', 'The order was saved.');
      }
      this.orderService.loadOrders().then(() => this.renderList());
      this.setView('details', result?.order?.recordId || order.recordId);
    }).catch((error) => {
      if (error?.code === 'CONFLICT_VERSION_MISMATCH') {
        notify('error', 'Conflict detected', 'This order was changed by another user. Refresh it before saving your changes.');
      } else {
        notify('error', 'Save failed', error?.message || 'Unable to save order.');
      }
    });
  }

  renderDetails() {
    const row = this.lines[0] || this.createEmptyLine();
    return this.renderDetailsCard(row);
  }

  renderMain() {
    if (this.view === 'list') {
      this.clearAutocompleteInstances();
      this.formHost.innerHTML = '';
      this.renderList();
    } else {
      this.contentHost.innerHTML = '';
      this.renderForm();
    }
  }

  destroy() {
    this.clearAutocompleteInstances();
    if (this.searchDebounced?.cancel) this.searchDebounced.cancel();
    this.root.innerHTML = '';
  }
}

export { OrdersView };
