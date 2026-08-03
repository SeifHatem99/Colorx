import { bindOnlineState, initializeConnectionUi, mirrorDashboardState } from './google-sync.js';
import { notify } from './notifications.js';
import { getSettings, getSidebarState, getSyncMeta, getTheme, saveSettings, saveSyncMeta, setSidebarState, setTheme } from './storage.js';
import { OrderRepository } from './repositories/OrderRepository.js';
import { OrderService } from './services/OrderService.js';
import { DashboardView } from './ui/DashboardView.js';
import { OrdersView } from './ui/OrdersView.js';
import { ReferenceManagementView } from './ui/ReferenceManagementView.js';

const sharedOrderRepository = new OrderRepository();
const sharedOrderService = new OrderService(sharedOrderRepository);

function formatDate(date) {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(date);
}

const router = {
  current: 'dashboard',
  dashboardView: null,
  ordersView: null,
  referenceManagementView: null,
};

function activatePage(viewId) {
  document.querySelectorAll('.page').forEach((page) => page.classList.toggle('active', page.id === viewId));
  document.querySelectorAll('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.view === viewId));
  document.title = viewId === 'dashboard'
    ? 'Clorox Procurement Portal'
    : `${viewId.charAt(0).toUpperCase()}${viewId.slice(1)} - Clorox Procurement Portal`;
}

function showPlaceholderView(viewId) {
  const node = document.getElementById(viewId);
  if (!node) return;
  const titles = {
    'master-data': 'Master Data page placeholder',
    analytics: 'Analytics page placeholder',
    reports: 'Reports page placeholder',
  };
  if (!node.dataset.rendered) {
    node.dataset.rendered = 'true';
    if (titles[viewId]) node.innerHTML = `<div class="placeholder-page">${titles[viewId]}</div>`;
  }
}

function mountOrdersView() {
  const root = document.getElementById('orders');
  if (!root) return;
  if (!router.ordersView) router.ordersView = new OrdersView(root, { orderService: sharedOrderService });
  router.ordersView.root = root;
  router.ordersView.mount();
}

function unmountOrdersView() {
  if (router.ordersView) {
    router.ordersView.destroy();
    router.ordersView = null;
  }
}

function mountDashboardView() {
  const root = document.getElementById('dashboard');
  if (!root) return;
  if (!router.dashboardView) router.dashboardView = new DashboardView(root, { orderService: sharedOrderService, repository: sharedOrderRepository });
  router.dashboardView.root = root;
  router.dashboardView.mount();
}

function mountReferenceManagementView() {
  const root = document.getElementById('reference-management');
  if (!root) return;
  if (!router.referenceManagementView) router.referenceManagementView = new ReferenceManagementView(root);
  router.referenceManagementView.root = root;
  router.referenceManagementView.mount();
}

function unmountReferenceManagementView() {
  if (router.referenceManagementView) {
    router.referenceManagementView.destroy();
    router.referenceManagementView = null;
  }
}

function unmountDashboardView() {
  if (router.dashboardView) {
    router.dashboardView.destroy();
    router.dashboardView = null;
  }
}

function routeTo(viewId, { pushState = true } = {}) {
  const normalized = ['dashboard', 'orders', 'reference-management', 'master-data', 'analytics', 'reports', 'settings'].includes(viewId) ? viewId : 'dashboard';
  if (router.current === 'dashboard' && normalized !== 'dashboard') {
    unmountDashboardView();
  }
  if (router.current === 'orders' && normalized !== 'orders') {
    unmountOrdersView();
  }
  if (router.current === 'reference-management' && normalized !== 'reference-management') {
    unmountReferenceManagementView();
  }
  router.current = normalized;
  activatePage(normalized);
  if (normalized === 'orders') {
    mountOrdersView();
  } else if (normalized === 'reference-management') {
    mountReferenceManagementView();
  } else if (normalized === 'dashboard') {
    mountDashboardView();
  } else {
    showPlaceholderView(normalized);
  }
  if (pushState) history.replaceState(null, '', `#${normalized}`);
}

function wireNavigation() {
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', (event) => {
      event.preventDefault();
      routeTo(item.dataset.view);
      if (window.innerWidth < 900) document.getElementById('sidebar').classList.remove('open');
    });
  });
}

function initThemeToggle() {
  const applyTheme = (theme) => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    setTheme(theme);
  };
  applyTheme(getTheme() || 'light');
  document.getElementById('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });
}

function initSidebarToggle() {
  const sidebar = document.getElementById('sidebar');
  const collapsed = getSidebarState() === 'collapsed';
  sidebar.classList.toggle('collapsed', collapsed);
  document.getElementById('sidebarToggle').addEventListener('click', () => {
    const next = !sidebar.classList.contains('collapsed');
    sidebar.classList.toggle('collapsed', next);
    setSidebarState(next ? 'collapsed' : 'expanded');
  });
}

function initHeaderClock() {
  document.getElementById('currentDate').textContent = formatDate(new Date());
}

function initDialogs() {
  const aboutDialog = document.getElementById('aboutDialog');
  const setupDialog = document.getElementById('setupDialog');
  document.getElementById('settingsButton').addEventListener('click', () => routeTo('settings'));
  document.getElementById('syncStatusButton').addEventListener('click', () => routeTo('settings'));
  document.getElementById('closeAbout').addEventListener('click', () => aboutDialog.close());
  document.getElementById('setupGuideButton').addEventListener('click', () => setupDialog.showModal());
  document.getElementById('closeSetup').addEventListener('click', () => setupDialog.close());
}

function initAboutShortcut() {
  const aboutTrigger = document.querySelector('.about-card');
  aboutTrigger.addEventListener('click', () => document.getElementById('aboutDialog').showModal());
}

function bindKeyboardShortcuts() {
  document.addEventListener('keydown', (event) => {
    const isModifier = event.ctrlKey || event.metaKey;
    const key = String(event.key || '').toLowerCase();
    const activeTag = document.activeElement?.tagName?.toLowerCase?.() || '';
    const isTyping = ['input', 'textarea', 'select'].includes(activeTag) || document.activeElement?.isContentEditable;
    if (event.key === 'Escape') {
      document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
      return;
    }
    if (!isModifier) return;
    if (key === 'f') {
      event.preventDefault();
      if (router.current === 'orders' && router.ordersView?.focusSearch) router.ordersView.focusSearch();
      return;
    }
    if (key === 'n') {
      event.preventDefault();
      if (router.current === 'orders') router.ordersView?.setView('create');
      return;
    }
    if (key === 's') {
      if (isTyping && router.current !== 'orders') return;
      event.preventDefault();
      if (router.current === 'orders' && router.ordersView?.saveOrder) router.ordersView.saveOrder();
    }
  });
}

async function preloadLiveOrders() {
  const settings = getSettings();
  if (!settings.mockModeEnabled && settings.webAppUrl) {
    try {
      await sharedOrderService.loadOrders({ forceLive: true });
    } catch (error) {
      console.warn('Live order preload failed:', error);
    }
  }
}

function hideLoadingOverlay() {
  const overlay = document.getElementById('loadingScreen');
  if (overlay) {
    overlay.classList.add('hidden');
  }
}

async function loadAppConfig() {
  try {
    const response = await fetch('config/app.json', { cache: 'no-store' });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

function initPlaceholders(config) {
  const syncMeta = getSyncMeta();
  const settings = getSettings();
  const devMode = Boolean(config?.developmentMode);
  if (devMode) {
    document.body.dataset.devMode = 'true';
  }
  if (settings.mockModeEnabled || config?.mockModeEnabled) {
    notify('info', devMode ? 'Mock mode' : 'Connection ready', 'Mock mode is enabled. Live Google Sheets connection is not active yet.');
  }
  saveSyncMeta(syncMeta);
}

async function init() {
  const startupTimeout = window.setTimeout(() => {
    notify('warning', 'Startup timeout', 'The portal took too long to initialize. The interface will continue without the loading overlay.');
    hideLoadingOverlay();
  }, 8000);

  try {
    const config = await loadAppConfig();
    wireNavigation();
    initThemeToggle();
    initSidebarToggle();
    initHeaderClock();
    initDialogs();
    initAboutShortcut();
    bindKeyboardShortcuts();
    initializeConnectionUi();
    bindOnlineState({});
    initPlaceholders(config);
    await preloadLiveOrders();
    routeTo(window.location.hash.replace('#', '') || 'dashboard', { pushState: false });
    mirrorDashboardState(getSyncMeta());
  } catch (error) {
    console.error('Initialization failed:', error);
    notify('error', 'Startup error', error?.message || 'The portal could not finish initializing.');
  } finally {
    window.clearTimeout(startupTimeout);
    hideLoadingOverlay();
  }
}

window.addEventListener('DOMContentLoaded', init);
