import { STATUSES } from '../services/ValidationService.js';

function statusClass(status) {
  return `badge status-${String(status).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

function renderTable(rows, sortState, page, pageSize) {
  const sorted = [...rows].sort((a, b) => {
    const dir = sortState.direction === 'asc' ? 1 : -1;
    const av = String(a[sortState.column] ?? '');
    const bv = String(b[sortState.column] ?? '');
    return av.localeCompare(bv, undefined, { numeric: true }) * dir;
  });
  const start = (page - 1) * pageSize;
  return sorted.slice(start, start + pageSize);
}

export { renderTable, statusClass, STATUSES };
