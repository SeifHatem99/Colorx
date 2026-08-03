const STATUSES = ['Draft', 'Open', 'Confirmed', 'Shipped', 'Under Clearance', 'Arrived', 'Cancelled'];

function isValidDate(value) {
  if (!value) return false;
  const d = new Date(value);
  return !Number.isNaN(d.getTime());
}

function validateQuantity(value) {
  const raw = String(value ?? '').trim();
  if (raw === '') return false;
  const normalized = Number(raw);
  return Number.isFinite(normalized) && normalized > 0;
}

function normalizeQuantity(value) {
  const raw = String(value ?? '').trim();
  if (raw === '') return null;
  const normalized = Number(raw);
  return Number.isFinite(normalized) ? normalized : null;
}

function getQuantityError(value) {
  const raw = String(value ?? '').trim();
  if (raw === '') return 'Quantity is required.';
  const normalized = Number(raw);
  if (!Number.isFinite(normalized)) return 'Quantity must be a valid number.';
  if (normalized <= 0) return 'Quantity must be greater than zero.';
  return '';
}

function validateOrderLine(line, materials, existingLines = []) {
  const errors = {};
  if (!line.manufactureDescription) errors.manufactureDescription = 'Manufacture description is required.';
  if (!line.materialCode) errors.materialCode = 'Material code is required.';
  if (!line.supplierName) errors.supplierName = 'Supplier name is required.';
  const quantityError = getQuantityError(line.quantity);
  if (quantityError) errors.quantity = quantityError;
  if (!STATUSES.includes(line.status)) errors.status = 'Select a valid status.';
  if (line.rdd && !isValidDate(line.rdd)) errors.rdd = 'RDD must be a valid date.';
  if (line.eta && !isValidDate(line.eta)) errors.eta = 'ETA must be a valid date.';
  if (line.ata && !isValidDate(line.ata)) errors.ata = 'ATA must be a valid date.';
  const duplicate = existingLines.find((item) => item.lineNo !== line.lineNo && item.materialCode === line.materialCode);
  if (duplicate) errors.materialCode = 'Duplicate material lines are not allowed.';
  if (materials && !materials.some((m) => m.materialCode === line.materialCode)) errors.materialCode = 'Unknown material code.';
  return errors;
}

export { STATUSES, getQuantityError, isValidDate, normalizeQuantity, validateOrderLine, validateQuantity };
