import { STATUSES } from '../services/ValidationService.js';
import { createAutocomplete } from './Autocomplete.js';

function createLineTemplate(line, index, error = {}) {
  return `
    <article class="order-line-card" data-line-index="${index}">
      <div class="line-actions">
        <strong>Item ${line.lineNo}</strong>
        <div class="line-action-buttons">
          <button type="button" data-action="duplicate-line">Duplicate</button>
          <button type="button" data-action="remove-line">Remove</button>
        </div>
      </div>
      <div class="form-grid">
        <label>Manufacture Description
          <input data-field="manufactureDescription" value="${line.manufactureDescription || ''}" autocomplete="off">
          ${error.manufactureDescription ? `<span class="field-error">${error.manufactureDescription}</span>` : ''}
        </label>
        <label>Material Code
          <input data-field="materialCode" value="${line.materialCode || ''}">
          ${error.materialCode ? `<span class="field-error">${error.materialCode}</span>` : ''}
        </label>
        <label>Supplier Description
          <input data-field="supplierDescription" value="${line.supplierDescription || ''}">
        </label>
        <label>Supplier Name
          <input data-field="supplierName" value="${line.supplierName || ''}">
          ${error.supplierName ? `<span class="field-error">${error.supplierName}</span>` : ''}
        </label>
        <label>Quantity
          <input data-field="quantity" type="number" min="1" value="${line.quantity ?? ''}">
          ${error.quantity ? `<span class="field-error">${error.quantity}</span>` : ''}
        </label>
        <label>Unit
          <input data-field="unit" value="${line.unit || ''}">
        </label>
        <label>Item Group
          <input data-field="itemGroup" value="${line.itemGroup || ''}">
        </label>
        <label>Category
          <input data-field="category" value="${line.category || ''}">
        </label>
        <label>Delivery Term
          <input data-field="deliveryTerm" value="${line.deliveryTerm || ''}">
        </label>
        <label>RDD
          <input data-field="rdd" type="date" value="${line.rdd || ''}">
          ${error.rdd ? `<span class="field-error">${error.rdd}</span>` : ''}
        </label>
        <label>Status
          <select data-field="status">${STATUSES.map((s) => `<option ${line.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
          ${error.status ? `<span class="field-error">${error.status}</span>` : ''}
        </label>
        <label>ETA
          <input data-field="eta" type="date" value="${line.eta || ''}">
          ${error.eta ? `<span class="field-error">${error.eta}</span>` : ''}
        </label>
        <label>ATA
          <input data-field="ata" type="date" value="${line.ata || ''}">
          ${error.ata ? `<span class="field-error">${error.ata}</span>` : ''}
        </label>
        <label>Notes
          <textarea data-field="notes">${line.notes || ''}</textarea>
        </label>
      </div>
      <div class="autocomplete-shell">
        <div class="autocomplete-results" data-role="results"></div>
      </div>
    </article>
  `;
}

export { createLineTemplate };
