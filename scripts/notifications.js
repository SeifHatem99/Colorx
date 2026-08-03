let container;

function ensureContainer() {
  if (container) return container;
  container = document.createElement('div');
  container.className = 'toast-container';
  container.setAttribute('aria-live', 'polite');
  document.body.appendChild(container);
  return container;
}

function notify(type, title, message, timeout = 3500) {
  const root = ensureContainer();
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<div class="title">${title}</div><div>${message}</div>`;
  root.appendChild(toast);
  window.setTimeout(() => toast.remove(), timeout);
}

export { notify };
