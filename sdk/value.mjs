export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function record(value, label) {
  if (!isRecord(value)) throw new TypeError(`${label} must be an object`);
  return value;
}

export function identifier(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a nonempty string`);
  }
  return value;
}

export function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function items(value, label) {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  return value;
}
