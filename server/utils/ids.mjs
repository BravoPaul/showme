import crypto from 'node:crypto';

export function makeId(prefix = 'id') {
  const cleanPrefix = String(prefix || 'id').replace(/[^a-zA-Z0-9_-]/g, '') || 'id';
  return `${cleanPrefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

export function sliceChars(str, start = 0, end) {
  const chars = [...String(str ?? '')];
  return chars.slice(start, end).join('');
}
