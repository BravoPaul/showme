const BEIJING_OFFSET_MS = 8 * 3600 * 1000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatBeijingLabel(date = new Date()) {
  const ms = date instanceof Date ? date.getTime() : Number(date);
  const bj = new Date((Number.isFinite(ms) ? ms : Date.now()) + BEIJING_OFFSET_MS);
  const yyyy = bj.getUTCFullYear();
  const mm = pad2(bj.getUTCMonth() + 1);
  const dd = pad2(bj.getUTCDate());
  const hh = pad2(bj.getUTCHours());
  const mi = pad2(bj.getUTCMinutes());
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

export function getBeijingNow() {
  const nowMs = Date.now();
  const bj = new Date(nowMs + BEIJING_OFFSET_MS);
  const yyyy = bj.getUTCFullYear();
  const mm = pad2(bj.getUTCMonth() + 1);
  const dd = pad2(bj.getUTCDate());
  const hh = pad2(bj.getUTCHours());
  const mi = pad2(bj.getUTCMinutes());
  return {
    dateStr: `${yyyy}-${mm}-${dd}`,
    hhmm: `${hh}:${mi}`,
    label: `${yyyy}-${mm}-${dd} ${hh}:${mi}`,
  };
}

export function getDateStrWithOffset(daysOffset = 0) {
  const nowMs = Date.now();
  const bj = new Date(nowMs + BEIJING_OFFSET_MS + Number(daysOffset || 0) * 86400 * 1000);
  const yyyy = bj.getUTCFullYear();
  const mm = pad2(bj.getUTCMonth() + 1);
  const dd = pad2(bj.getUTCDate());
  return `${yyyy}-${mm}-${dd}`;
}

export function getTodayDateStr() {
  return getBeijingNow().dateStr;
}
