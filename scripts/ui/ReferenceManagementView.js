import { GoogleSheetsApiClient } from '../api-client.js';
import { MaterialService } from '../services/MaterialService.js';
import { escapeHtml } from './Autocomplete.js';
import { notify } from '../notifications.js';
import { getSettings } from '../storage.js';

function debounce(fn, delay = 250) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

class ReferenceManagementView {
  constructor(root) {
    this.root = root;
    this.service = new MaterialService();
    this.client = new GoogleSheetsApiClient(getSettings());
    this.tab = 'materials';
    this.query = '';
    this.filters = { supplier: '', unit: '', status: '', updated: '' };
    this.page = 1;
    this.pageSize = 25;
    this.rows = [];
    this.editCell = null;
    this.devMode = document.body.dataset.devMode === 'true';
    this.searchDebounced = debounce((value) => {
      this.query = value;
      this.page = 1;
      this.render();
    }, 250);
    this.materialSubscription = null;
  }

  mount() {
    this.materials = this.service.load();
    this.renderShell();
    this.materialSubscription = setInterval(() => {
      const next = this.service.load({ forceRefresh: true });
      this.materials = next;
      this.render();
    }, 60000);
    this.render();
  }

  destroy() {
    clearInterval(this.materialSubscription);
    this.searchDebounced.cancel?.();
    this.root.innerHTML = '';
  }

  renderShell() {
    this.root.innerHTML = `
      <section class="reference-management-page">
        <div class="page-header">
          <div>
            <h1>Reference Management</h1>
            <p>Manage materials, suppliers, units, delivery terms, and status values directly in the portal.</p>
          </div>
          <div class="toolbar-actions">
            <button class="secondary-button" type="button" data-action="add">Add Material</button>
            <button class="secondary-button" type="button" data-action="refresh">Refresh</button>
          </div>
        </div>
        <div class="orders-toolbar">
          <div class="quick-filters">
            <div class="search-field">
              <span class="search-icon">⌕</span>
              <input id="referenceSearch" type="search" placeholder="Search materials..." autocomplete="off">
              <button id="clearReferenceSearch" class="search-clear" type="button" aria-label="Clear search" hidden>×</button>
            </div>
            <select id="materialFilterStatus"><option value="">All Statuses</option><option value="true">Active</option><option value="false">Inactive</option></select>
          </div>
          <div class="toolbar-actions">
            <button class="secondary-button" type="button" data-tab="materials">Materials</button>
            <button class="secondary-button" type="button" data-tab="suppliers">Suppliers</button>
            <button class="secondary-button" type="button" data-tab="units">Units</button>
            <button class="secondary-button" type="button" data-tab="delivery-terms">Delivery Terms</button>
            <button class="secondary-button" type="button" data-tab="status-values">Status Values</button>
          </div>
        </div>
        <div id="referenceContent"></div>
        <dialog id="materialDialog" class="dialog-sheet"></dialog>
      </section>
    `;
    this.bindShell();
  }

  bindShell() {
    this.searchInput = this.root.querySelector('#referenceSearch');
    this.clearButton = this.root.querySelector('#clearReferenceSearch');
    this.statusFilter = this.root.querySelector('#materialFilterStatus');
    this.content = this.root.querySelector('#referenceContent');
    this.dialog = this.root.querySelector('#materialDialog');
    this.root.querySelector('[data-action="refresh"]').addEventListener('click', () => this.refresh());
    this.root.querySelector('[data-action="add"]').addEventListener('click', () => this.openEditor());
    this.searchInput.addEventListener('input', (e) => {
      this.clearButton.hidden = !e.target.value;
      this.searchDebounced(e.target.value);
    });
    this.clearButton.addEventListener('click', () => {
      this.searchInput.value = '';
      this.clearButton.hidden = true;
      this.query = '';
      this.render();
    });
    this.statusFilter.addEventListener('change', () => this.render());
    this.root.querySelectorAll('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
      this.tab = btn.dataset.tab;
      this.render();
    }));
  }

  async refresh() {
    this.materials = this.service.refresh();
    this.render();
  }

  get filteredMaterials() {
    const query = String(this.query || '').trim().toLowerCase();
    return (this.materials || []).filter((item) => {
      if (this.statusFilter.value && String(item.active) !== this.statusFilter.value) return false;
      if (!query) return true;
      return [item.manufactureDescription, item.materialCode, item.supplierName, item.supplierDescription, item.unit]
        .some((value) => String(value || '').toLowerCase().includes(query));
    });
  }

  render() {
    const materials = this.filteredMaterials;
    const pageRows = materials.slice((this.page - 1) * this.pageSize, this.page * this.pageSize);
    const empty = !materials.length;
    if (this.tab !== 'materials') {
      this.content.innerHTML = `<div class="empty-state"><h3>${escapeHtml(this.tab.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()))}</h3><p>This tab is scaffolded for future portal-managed reference workflows.</p></div>`;
      return;
    }
    this.content.innerHTML = `
      <div class="orders-summary">
        <div class="results-count">${materials.length} result${materials.length === 1 ? '' : 's'}</div>
        <div class="results-count">Page ${this.page}</div>
      </div>
      ${empty ? '<div class="empty-state"><h3>No matching material</h3><p>Add a new material or clear your filters.</p><div class="button-row"><button class="primary-button" data-action="add">Add Material</button></div></div>' : `
      <div class="table-wrap">
        <table class="orders-table">
          <thead><tr>
            <th>Manufacture Description</th><th>Material Code</th><th>Supplier Description</th><th>Supplier Name</th><th>Unit</th><th>Status</th><th>Created</th><th>Updated</th><th>Actions</th>
          </tr></thead>
          <tbody>
            ${pageRows.map((item) => `
              <tr>
                <td data-field="manufactureDescription" data-code="${escapeHtml(item.materialCode)}">${escapeHtml(item.manufactureDescription)}</td>
                <td data-field="materialCode" data-code="${escapeHtml(item.materialCode)}">${escapeHtml(item.materialCode)}</td>
                <td data-field="supplierDescription" data-code="${escapeHtml(item.materialCode)}">${escapeHtml(item.supplierDescription)}</td>
                <td data-field="supplierName" data-code="${escapeHtml(item.materialCode)}">${escapeHtml(item.supplierName)}</td>
                <td data-field="unit" data-code="${escapeHtml(item.materialCode)}">${escapeHtml(item.unit)}</td>
                <td data-field="active" data-code="${escapeHtml(item.materialCode)}">${item.active ? 'Active' : 'Inactive'}</td>
                <td>${escapeHtml(item.createdAt || item.lastUpdated || '')}</td>
                <td>${escapeHtml(item.lastUpdated || '')}</td>
                <td>
                  <button class="text-button" data-action="edit" data-code="${escapeHtml(item.materialCode)}">Edit</button>
                  <button class="text-button" data-action="duplicate" data-code="${escapeHtml(item.materialCode)}">Duplicate</button>
                  <button class="text-button" data-action="deactivate" data-code="${escapeHtml(item.materialCode)}">${item.active ? 'Deactivate' : 'Activate'}</button>
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`}
    `;
    this.bindTable();
  }

  bindTable() {
    this.content.querySelectorAll('[data-field]').forEach((cell) => {
      cell.addEventListener('dblclick', () => this.editCellInline(cell));
    });
    this.content.querySelectorAll('[data-action="edit"]').forEach((btn) => btn.addEventListener('click', () => this.openEditor(btn.dataset.code)));
    this.content.querySelectorAll('[data-action="duplicate"]').forEach((btn) => btn.addEventListener('click', () => this.duplicateMaterial(btn.dataset.code)));
    this.content.querySelectorAll('[data-action="deactivate"]').forEach((btn) => btn.addEventListener('click', () => this.deactivateMaterial(btn.dataset.code)));
  }

  editCellInline(cell) {
    const code = cell.dataset.code;
    const field = cell.dataset.field;
    const material = (this.materials || []).find((item) => item.materialCode === code);
    if (!material) return;
    if (this.editCell && this.editCell !== cell) this.render();
    this.editCell = cell;
    const input = document.createElement(field === 'active' ? 'select' : 'input');
    if (field === 'active') {
      input.innerHTML = `<option value="true">Active</option><option value="false">Inactive</option>`;
      input.value = String(material.active);
    } else {
      input.value = material[field] || '';
    }
    input.className = 'inline-editor';
    const save = async () => {
      try {
        const next = { ...material, [field]: field === 'active' ? input.value === 'true' : input.value };
        await this.client.updateMaterial({ material: next });
        notify('success', 'Saved', 'Reference row updated.');
        this.service.refresh();
        this.render();
      } catch (error) {
        notify('error', 'Save failed', error.message || 'Unable to save material.');
        this.render();
      }
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); save(); }
      if (event.key === 'Escape') { event.preventDefault(); this.render(); }
    });
    input.addEventListener('blur', save);
    cell.innerHTML = '';
    cell.append(input);
    input.focus({ preventScroll: true });
  }

  openEditor(code = '') {
    const material = code ? (this.materials || []).find((item) => item.materialCode === code) : {
      manufactureDescription: '', materialCode: '', supplierDescription: '', supplierName: '', unit: '', active: true,
    };
    this.dialog.innerHTML = `
      <form method="dialog" class="panel form-panel">
        <h3>${code ? 'Edit Material' : 'Add Material'}</h3>
        <div class="form-grid">
          <label class="field-required">Manufacture Description <input id="md" value="${escapeHtml(material.manufactureDescription || '')}"></label>
          <label class="field-required">Material Code <input id="mc" value="${escapeHtml(material.materialCode || '')}"></label>
          <label class="field-required">Supplier Description <input id="sd" value="${escapeHtml(material.supplierDescription || '')}"></label>
          <label class="field-required">Supplier Name <input id="sn" value="${escapeHtml(material.supplierName || '')}"></label>
          <label class="field-required">Unit <input id="unit" value="${escapeHtml(material.unit || '')}"></label>
          <label>Status <select id="status"><option value="true" ${material.active !== false ? 'selected' : ''}>Active</option><option value="false" ${material.active === false ? 'selected' : ''}>Inactive</option></select></label>
        </div>
        <div class="button-row">
          <button class="primary-button" id="saveMaterial" value="confirm" type="submit">Save</button>
          <button class="secondary-button" value="cancel" type="submit">Cancel</button>
        </div>
      </form>
    `;
    this.dialog.showModal();
    const form = this.dialog.querySelector('form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const next = {
        manufactureDescription: this.dialog.querySelector('#md').value.trim(),
        materialCode: this.dialog.querySelector('#mc').value.trim(),
        supplierDescription: this.dialog.querySelector('#sd').value.trim(),
        supplierName: this.dialog.querySelector('#sn').value.trim(),
        unit: this.dialog.querySelector('#unit').value.trim(),
        active: this.dialog.querySelector('#status').value === 'true',
      };
      try {
        if (!next.manufactureDescription || !next.materialCode || !next.supplierName || !next.unit) throw new Error('Required fields missing');
        if (code) {
          await this.client.updateMaterial({ material: next });
        } else {
          await this.client.createMaterial({ material: next });
        }
        notify('success', 'Saved', 'Material updated in Google Sheets.');
        this.service.refresh();
        this.render();
        this.dialog.close();
      } catch (error) {
        notify('error', 'Validation failed', error.message || 'Unable to save material.');
      }
    }, { once: true });
  }

  async duplicateMaterial(code) {
    await this.client.duplicateMaterial({ materialCode: code });
    const src = (this.materials || []).find((item) => item.materialCode === code);
    if (src) {
      this.openEditor('');
      this.dialog.querySelector('#md').value = src.manufactureDescription || '';
      this.dialog.querySelector('#mc').value = '';
      this.dialog.querySelector('#sd').value = src.supplierDescription || '';
      this.dialog.querySelector('#sn').value = src.supplierName || '';
      this.dialog.querySelector('#unit').value = src.unit || '';
    }
  }

  async deactivateMaterial(code) {
    await this.client.deactivateMaterial({ materialCode: code });
    notify('warning', 'Material updated', 'Material status changed.');
    this.service.refresh();
    this.render();
  }
}

export { ReferenceManagementView };
