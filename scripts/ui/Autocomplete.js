function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function highlight(text, term) {
  const source = escapeHtml(text);
  const query = String(term || '').trim();
  if (!query) return source;
  const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig');
  return source.replace(regex, '<mark>$1</mark>');
}

class Autocomplete {
  constructor({
    lineId,
    input,
    button,
    popup,
    clearButton = null,
    search,
    onSelect,
    onClear,
    onOpen,
    onValidate,
    selectedMaterialId = '',
    selectedDisplayValue = '',
    datasetStatus = 'loaded',
    devMode = false,
  }) {
    this.lineId = lineId;
    this.input = input;
    this.button = button;
    this.popup = popup;
    this.clearButton = clearButton;
    this.search = search;
    this.onSelect = onSelect;
    this.onClear = onClear;
    this.onOpen = onOpen;
    this.onValidate = onValidate;
    this.selectedMaterialId = selectedMaterialId;
    this.selectedDisplayValue = selectedDisplayValue;
    this.inputQuery = input.value || '';
    this.filterQuery = '';
    this.datasetStatus = datasetStatus;
    this.filteredResults = [];
    this.devMode = devMode;
    this.items = [];
    this.activeIndex = -1;
    this.open = false;
    this.debounceTimer = null;
    this.destroyed = false;
    this.boundOnInput = this.handleInput.bind(this);
    this.boundOnKeydown = this.handleKeydown.bind(this);
    this.boundOnBlur = this.handleBlur.bind(this);
    this.boundOnButton = this.handleButton.bind(this);
    this.boundOnClear = this.handleClear.bind(this);
    this.boundOnResultsClick = this.handleResultsClick.bind(this);
    this.boundOnDocumentClick = this.handleDocumentClick.bind(this);
    this.boundOnFocus = this.handleFocus.bind(this);
    this.bind();
    this.render();
  }

  log(...args) {
    if (this.devMode) console.log('[Autocomplete]', ...args);
  }

  bind() {
    this.input.setAttribute('role', 'combobox');
    this.input.setAttribute('aria-autocomplete', 'list');
    this.input.setAttribute('aria-expanded', 'false');
    this.input.setAttribute('aria-controls', this.popup.id);
    this.input.addEventListener('input', this.boundOnInput);
    this.input.addEventListener('keydown', this.boundOnKeydown);
    this.input.addEventListener('blur', this.boundOnBlur);
    this.input.addEventListener('focus', this.boundOnFocus);
    this.button.addEventListener('click', this.boundOnButton);
    if (this.clearButton) this.clearButton.addEventListener('click', this.boundOnClear);
    this.popup.addEventListener('click', this.boundOnResultsClick);
    document.addEventListener('click', this.boundOnDocumentClick);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.debounceTimer);
    this.input.removeEventListener('input', this.boundOnInput);
    this.input.removeEventListener('keydown', this.boundOnKeydown);
    this.input.removeEventListener('blur', this.boundOnBlur);
    this.input.removeEventListener('focus', this.boundOnFocus);
    this.button.removeEventListener('click', this.boundOnButton);
    if (this.clearButton) this.clearButton.removeEventListener('click', this.boundOnClear);
    this.popup.removeEventListener('click', this.boundOnResultsClick);
    document.removeEventListener('click', this.boundOnDocumentClick);
    this.log('destroy', this.lineId);
  }

  setBusy(isBusy) {
    this.popup.dataset.state = isBusy ? 'loading' : '';
  }

  setError(message) {
    this.popup.innerHTML = `<div class="autocomplete-error" role="alert">${escapeHtml(message)}</div>`;
    this.openPopup();
  }

  openPopup() {
    this.open = true;
    this.popup.dataset.open = 'true';
    this.input.setAttribute('aria-expanded', 'true');
    this.button.setAttribute('aria-expanded', 'true');
  }

  closePopup() {
    this.open = false;
    this.popup.dataset.open = 'false';
    this.input.setAttribute('aria-expanded', 'false');
    this.button.setAttribute('aria-expanded', 'false');
    this.activeIndex = -1;
  }

  render() {
    const term = this.filterQuery || '';
    const items = this.items.slice(0, 10);
    if (!items.length) {
      const message = this.datasetStatus === 'empty'
        ? 'No materials are available.'
        : this.datasetStatus === 'unavailable'
          ? 'Material master is unavailable.'
          : 'No matching materials found.';
      this.popup.innerHTML = `<div class="autocomplete-empty" role="status">${message}</div>`;
      this.openPopup();
      return;
    }
    this.popup.innerHTML = items.map((item, index) => `
      <button
        type="button"
        class="autocomplete-item ${index === this.activeIndex ? 'active' : ''} ${item.id === this.selectedMaterialId ? 'selected' : ''}"
        role="option"
        id="${this.popup.id}-opt-${index}"
        aria-selected="${index === this.activeIndex ? 'true' : 'false'}"
        data-index="${index}"
        data-material-id="${escapeHtml(item.id)}"
      >
        <div class="autocomplete-primary">${highlight(item.manufactureDescription, term)}</div>
        <div class="autocomplete-secondary">${highlight(item.materialCode, term)}</div>
        <div class="autocomplete-tertiary">${highlight(item.supplierName || item.supplierDescription || '', term)}</div>
      </button>
    `).join('');
    this.popup.setAttribute('role', 'listbox');
    const selectedIndex = this.selectedMaterialId ? items.findIndex((item) => item.id === this.selectedMaterialId) : -1;
    if (selectedIndex >= 0 && this.activeIndex < 0) {
      this.activeIndex = selectedIndex;
    }
    this.openPopup();
    this.syncActiveDescendant();
  }

  syncActiveDescendant() {
    const option = this.popup.querySelector('.autocomplete-item.active');
    if (option) {
      this.input.setAttribute('aria-activedescendant', option.id);
    } else {
      this.input.removeAttribute('aria-activedescendant');
    }
  }

  query(term, { open = false } = {}) {
    this.searchFor(term, { open, mode: 'filtered' });
  }

  searchFor(term, { open = false, mode = 'filtered' } = {}) {
    clearTimeout(this.debounceTimer);
    this.setBusy(true);
    const query = String(term ?? '');
    this.debounceTimer = window.setTimeout(() => {
      if (this.destroyed) return;
      try {
        this.items = this.search(query, { open, mode, selectedMaterialId: this.selectedMaterialId, selectedDisplayValue: this.selectedDisplayValue });
        this.filteredResults = this.items;
        const selectedIndex = this.selectedMaterialId ? this.items.findIndex((item) => item.id === this.selectedMaterialId) : -1;
        this.activeIndex = selectedIndex >= 0 && (!query || !String(query).trim()) ? selectedIndex : -1;
        this.log('query', this.lineId, mode, query, this.items.length);
        this.render();
      } catch (error) {
        this.setError('Material master is unavailable.');
      } finally {
        this.setBusy(false);
      }
    }, 80);
  }

  handleInput() {
    this.inputQuery = this.input.value;
    this.filterQuery = this.input.value;
    if (this.selectedMaterialId && this.input.value.trim() !== this.selectedDisplayValue.trim()) {
      this.selectedMaterialId = '';
      this.selectedDisplayValue = '';
      this.onClear?.({ preserveQuery: true, fromTyping: true });
    }
    this.searchFor(this.input.value, { open: true, mode: 'filtered' });
  }

  handleFocus() {
    if (this.selectedMaterialId && this.input.value.trim() === this.selectedDisplayValue.trim()) {
      this.openAll();
      return;
    }
    if (this.input.value) this.openFiltered(this.input.value);
  }

  handleButton(event) {
    event.preventDefault();
    this.onOpen?.();
    this.openAll();
  }

  handleKeydown(event) {
    if (event.key === 'Escape') {
      if (this.input.value) {
        event.preventDefault();
        this.input.value = '';
        this.onClear?.();
        this.closePopup();
      } else {
        this.closePopup();
      }
      return;
    }
    if (!this.open && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
      this.query(this.input.value, { open: true });
      return;
    }
    if (!this.items.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.activeIndex = Math.min(this.activeIndex + 1, this.items.length - 1);
      this.render();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activeIndex = Math.max(this.activeIndex - 1, 0);
      this.render();
    } else if (event.key === 'Enter' && this.activeIndex >= 0) {
      event.preventDefault();
      this.select(this.items[this.activeIndex]);
    } else if (event.key === 'Tab') {
      this.closePopup();
    }
  }

  handleBlur() {
    window.setTimeout(() => {
      if (!this.popup.contains(document.activeElement) && document.activeElement !== this.button) {
        this.closePopup();
        this.onValidate?.(this.input.value);
      }
    }, 120);
  }

  handleClear(event) {
    event?.preventDefault();
    this.input.value = '';
    this.inputQuery = '';
    this.selectedMaterialId = '';
    this.selectedDisplayValue = '';
    this.onClear?.({ reopen: true, fromButton: true });
    this.inputQuery = '';
    this.searchFor('', { open: true, mode: 'all' });
    this.input.focus({ preventScroll: true });
  }

  openAll() {
    this.filterQuery = '';
    this.searchFor('', { open: true, mode: 'all' });
  }

  openFiltered(query) {
    this.filterQuery = String(query ?? '');
    this.searchFor(this.filterQuery, { open: true, mode: 'filtered' });
  }

  handleResultsClick(event) {
    const button = event.target.closest('.autocomplete-item');
    if (!button) return;
    const index = Number(button.dataset.index);
    const item = this.items[index];
    if (item) this.select(item);
  }

  handleDocumentClick(event) {
    if (!this.popup.contains(event.target) && event.target !== this.input && event.target !== this.button) {
      this.closePopup();
    }
  }

  select(item) {
    this.log('select', this.lineId, item.id, item.materialCode);
    this.selectedMaterialId = item.id;
    this.selectedDisplayValue = item.manufactureDescription;
    this.inputQuery = item.manufactureDescription;
    this.filterQuery = '';
    this.input.value = item.manufactureDescription;
    this.onSelect?.(item);
    this.closePopup();
  }
}

export { Autocomplete, escapeHtml, highlight };
