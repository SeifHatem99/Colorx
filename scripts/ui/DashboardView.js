import { AnalyticsService } from '../services/AnalyticsService.js';
import { getSettings, getSyncMeta } from '../storage.js';
import { notify } from '../notifications.js';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function fmt(value) {
  return String(value ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function badgeLabel(meta, mockMode) {
  if (mockMode) return 'MOCK MODE';
  if (meta.connectionState === 'connected') return 'LIVE';
  if (meta.connectionState === 'offline') return 'OFFLINE';
  if (meta.connectionState === 'error') return 'ERROR';
  return 'NOT CONFIGURED';
}

function barSvg(items, colorVar) {
  const max = Math.max(...items.map((item) => item.count), 1);
  const width = 520;
  const height = 220;
  const gap = 10;
  const barWidth = Math.max(24, Math.floor((width - gap * (items.length + 1)) / Math.max(items.length, 1)));
  const bars = items.map((item, index) => {
    const barHeight = Math.round((item.count / max) * (height - 50));
    const x = gap + index * (barWidth + gap);
    const y = height - barHeight - 30;
    return `
      <g>
        <rect x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" rx="8" fill="var(${colorVar})"></rect>
        <text x="${x + barWidth / 2}" y="${height - 10}" text-anchor="middle" class="chart-label">${escapeHtml(item.label)}</text>
        <title>${escapeHtml(item.label)}: ${item.count}</title>
      </g>
    `;
  }).join('');
  return `<svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="${escapeHtml(items.map((item) => `${item.label} ${item.count}`).join(', '))}">${bars}</svg>`;
}

class DashboardView {
  constructor(root, { orderService, repository } = {}) {
    this.root = root;
    this.orderService = orderService;
    this.repository = repository;
    this.analytics = new AnalyticsService();
    this.filters = { range: 'all', supplier: '', status: '', customStart: '', customEnd: '' };
    this.unsubscribe = null;
    this.devMode = document.body.dataset.devMode === 'true';
    this.refreshing = false;
  }

  mount() {
    if (!this.unsubscribe && this.repository?.subscribe) {
      this.unsubscribe = this.repository.subscribe(() => this.render());
    }
    this.render();
    this.bind();
  }

  destroy() {
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
    this.root.innerHTML = '';
  }

  get orders() {
    return this.orderService?.orders || this.repository?.getAll?.() || [];
  }

  get filteredOrders() {
    return this.analytics.applyFilters(this.orders, this.filters);
  }

  bind() {
    this.root.querySelectorAll('[data-filter]').forEach((el) => {
      el.addEventListener('change', () => {
        this.filters[el.dataset.filter] = el.value;
        this.render();
      });
    });
    const refresh = this.root.querySelector('#refreshDashboard');
    if (refresh) refresh.addEventListener('click', () => this.refresh());
    const reset = this.root.querySelector('#resetDashboardFilters');
    if (reset) reset.addEventListener('click', () => {
      this.filters = { range: 'all', supplier: '', status: '', customStart: '', customEnd: '' };
      this.render();
    });
    const create = this.root.querySelector('#dashboardCreateOrder');
    if (create) create.addEventListener('click', () => document.querySelector('[data-view="orders"]')?.click());
  }

  async refresh() {
    if (this.refreshing) return;
    this.refreshing = true;
    this.render(true);
    try {
      if (this.orderService) {
        await this.orderService.loadOrders({ forceLive: true });
      }
      this.render();
    } catch (error) {
      notify('warning', 'Dashboard refresh failed', error.message || 'Unable to refresh dashboard.');
      this.render();
    } finally {
      this.refreshing = false;
    }
  }

  render(isRefreshing = false) {
    const meta = getSyncMeta();
    const mockMode = Boolean(getSettings().mockModeEnabled);
    const summary = this.analytics.summarize(this.orders, this.filters);
    const cards = [
      ['Total Orders', summary.totalOrders],
      ['Draft', summary.statusCounts.Draft],
      ['Open', summary.statusCounts.Open],
      ['Confirmed', summary.statusCounts.Confirmed],
      ['Shipped', summary.statusCounts.Shipped],
      ['Under Clearance', summary.statusCounts['Under Clearance']],
      ['Arrived', summary.statusCounts.Arrived],
      ['Cancelled', summary.statusCounts.Cancelled],
      ['Material Lines', summary.materialLines],
      ['Unique Suppliers', summary.uniqueSuppliers],
    ];
    const filterSummary = [
      this.filters.range !== 'all' ? this.filters.range.replace(/(^|-)(\w)/g, (m) => m.toUpperCase()) : 'All Time',
      this.filters.supplier ? `Supplier: ${this.filters.supplier}` : '',
      this.filters.status ? `Status: ${this.filters.status}` : '',
    ].filter(Boolean).join(' · ');
    this.root.innerHTML = `
      <section class="dashboard-view">
        <div class="page-header">
          <div>
            <h1>Dashboard</h1>
            <p>Live procurement performance and operating visibility.</p>
          </div>
          <div class="toolbar-actions">
            <button class="secondary-button" id="refreshDashboard" type="button">${isRefreshing ? 'Refreshing...' : 'Refresh Dashboard'}</button>
            <button class="secondary-button" id="dashboardCreateOrder" type="button">Create Order</button>
          </div>
        </div>
        <div class="dashboard-status-row">
          <span class="panel-badge">${badgeLabel(meta, document.body.dataset.mockMode === 'true')}</span>
          <span class="dashboard-sync">Last Sync: ${escapeHtml(meta.lastSuccess || 'Never')}</span>
          <span class="dashboard-sync">${escapeHtml(filterSummary || 'All Time')}</span>
        </div>
        <section class="dashboard-filters panel">
          <div class="form-grid">
            <label>Date Range
              <select data-filter="range">
                ${['all', 'this-month', 'last-30-days', 'this-year', 'custom'].map((opt) => `<option value="${opt}" ${this.filters.range === opt ? 'selected' : ''}>${opt === 'all' ? 'All Time' : opt.replace(/-/g, ' ')}</option>`).join('')}
              </select>
            </label>
            <label>Supplier <input data-filter="supplier" value="${escapeHtml(this.filters.supplier)}" placeholder="Filter supplier"></label>
            <label>Status
              <select data-filter="status">
                <option value="">All</option>
                ${summary.statusLabels.map((status) => `<option value="${escapeHtml(status)}" ${this.filters.status === status ? 'selected' : ''}>${escapeHtml(status)}</option>`).join('')}
              </select>
            </label>
            <label>Custom Start <input data-filter="customStart" type="date" value="${escapeHtml(this.filters.customStart)}"></label>
            <label>Custom End <input data-filter="customEnd" type="date" value="${escapeHtml(this.filters.customEnd)}"></label>
          </div>
          <div class="button-row">
            <button class="secondary-button" id="resetDashboardFilters" type="button">Reset Filters</button>
          </div>
        </section>
        <section class="kpi-grid dashboard-kpis">
          ${cards.map(([label, value]) => `
            <article class="panel kpi-card">
              <div class="kpi-label">${escapeHtml(label)}</div>
              <h3>${fmt(value)}</h3>
            </article>
          `).join('')}
          <article class="panel kpi-card">
            <div class="kpi-label">Last Successful Sync</div>
            <h3>${escapeHtml(meta.lastSuccess || 'Never')}</h3>
          </article>
          <article class="panel kpi-card">
            <div class="kpi-label">Connection</div>
            <h3>${escapeHtml(meta.connectionState === 'connected' ? 'Live' : meta.connectionState === 'offline' ? 'Offline' : 'Not Configured')}</h3>
          </article>
        </section>
        <section class="dashboard-grid">
          <article class="panel chart-panel">
            <div class="panel-header"><h2>Orders by Status</h2><span class="panel-badge">${this.refreshing ? 'Refreshing' : 'Live'}</span></div>
            ${summary.statusCounts ? barSvg(summary.statusLabels.map((label) => ({ label, count: summary.statusCounts[label] || 0 })), '--primary') : '<div class="empty-state">No data</div>'}
            <p class="chart-summary">Counts unique orders by their current status. Other includes unknown statuses.</p>
          </article>
          <article class="panel chart-panel">
            <div class="panel-header"><h2>Orders by Month</h2><span class="panel-badge">${summary.monthlyTrend.length} months</span></div>
            ${summary.monthlyTrend.length ? barSvg(summary.monthlyTrend, '--accent') : '<div class="empty-state">No live orders are available yet.</div>'}
            <p class="chart-summary">Grouped by issuing date month.</p>
          </article>
          <article class="panel chart-panel">
            <div class="panel-header"><h2>Top Suppliers</h2><span class="panel-badge">Top 10</span></div>
            ${summary.topSuppliers.length ? barSvg(summary.topSuppliers, '--success') : '<div class="empty-state">No matching supplier data.</div>'}
            <p class="chart-summary">Unique order count by supplier.</p>
          </article>
          <article class="panel chart-panel">
            <div class="panel-header"><h2>Top Materials</h2><span class="panel-badge">Top 10</span></div>
            ${summary.topMaterials.length ? barSvg(summary.topMaterials, '--warning') : '<div class="empty-state">No matching material data.</div>'}
            <p class="chart-summary">Material line frequency by manufacture description.</p>
          </article>
        </section>
      </section>
    `;
    if (this.devMode) {
      console.log('[Dashboard] quality', summary.quality, 'unknownStatuses', summary.unknownStatuses);
    }
    this.bind();
  }
}

export { DashboardView };
