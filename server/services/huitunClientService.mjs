import crypto from 'node:crypto';
import fs from 'node:fs';
import { getHuitunAesKey, getHuitunStorageStatePath } from '../env.mjs';

const HUITUN_API_BASE = 'https://xhsapi.huitun.com';
const HUITUN_REFERER = 'https://xhs.huitun.com/';
const HUITUN_CLIENT_VS = '16101520.52.102';
const DEFAULT_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 20_000;

export class HuitunAuthError extends Error {
  constructor(message, { code = 'AUTH_EXPIRED', status = 401 } = {}) {
    super(message);
    this.name = 'HuitunAuthError';
    this.code = code;
    this.status = status;
  }
}

let customTransport = null;
let customShortUrlResolver = null;
let cookieCache = { path: '', mtimeMs: -1, header: '', cookieCount: 0 };
let lastRequestAt = 0;

export function setHuitunTransport(fn) {
  customTransport = typeof fn === 'function' ? fn : null;
}

export function resetHuitunTransport() {
  customTransport = null;
}

export function setShortUrlResolverForMonitor(fn) {
  customShortUrlResolver = typeof fn === 'function' ? fn : null;
}

export function resetShortUrlResolverForMonitor() {
  customShortUrlResolver = null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitterMs() {
  return 1200 + Math.floor(Math.random() * 800);
}

function isAuthFailureMessage(msg) {
  return /未登录|登录失效|登录过期|unauthorized|token.*(失效|过期|无效)/i.test(String(msg || ''));
}

function loadCookieHeader() {
  const statePath = getHuitunStorageStatePath();
  if (!statePath || !fs.existsSync(statePath)) {
    const err = new HuitunAuthError(`未找到灰豚登录态文件: ${statePath}`, {
      code: 'MISSING_STATE',
      status: 401,
    });
    throw err;
  }
  const stat = fs.statSync(statePath);
  if (cookieCache.path === statePath && cookieCache.mtimeMs === stat.mtimeMs && cookieCache.header) {
    return cookieCache.header;
  }
  let state;
  try {
    state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch (err) {
    throw new HuitunAuthError(`灰豚登录态文件解析失败: ${err?.message || 'invalid_json'}`, {
      code: 'INVALID_STATE',
      status: 401,
    });
  }
  const huitunCookies = (Array.isArray(state?.cookies) ? state.cookies : []).filter((c) =>
    String(c?.domain || '').includes('huitun.com')
  );
  const header = huitunCookies.map((c) => `${c.name}=${c.value}`).join('; ');
  if (!header) {
    throw new HuitunAuthError('灰豚登录态文件中无有效 huitun.com Cookie', {
      code: 'EMPTY_COOKIES',
      status: 401,
    });
  }
  cookieCache = {
    path: statePath,
    mtimeMs: stat.mtimeMs,
    header,
    cookieCount: huitunCookies.length,
  };
  return header;
}

export function getHuitunAuthStatus() {
  if (customTransport) {
    return {
      configured: true,
      mode: 'mock',
      statePath: 'mock',
      hasAesKey: true,
      mtimeIso: null,
      cookieCount: 1,
    };
  }
  const statePath = getHuitunStorageStatePath();
  const exists = Boolean(statePath && fs.existsSync(statePath));
  let mtimeIso = null;
  let cookieCount = 0;
  let error = '';
  if (exists) {
    try {
      const stat = fs.statSync(statePath);
      mtimeIso = stat.mtime.toISOString();
      const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      cookieCount = (Array.isArray(raw?.cookies) ? raw.cookies : []).filter((c) =>
        String(c?.domain || '').includes('huitun.com')
      ).length;
    } catch (err) {
      error = err?.message || 'read_failed';
    }
  }
  const hasAesKey = Boolean(getHuitunAesKey());
  return {
    configured: exists && cookieCount > 0 && hasAesKey,
    mode: 'live',
    statePath,
    stateExists: exists,
    cookieCount,
    hasAesKey,
    mtimeIso,
    ...(error ? { error } : {}),
  };
}

function decryptExtData(b64, aesKey) {
  if (!aesKey) {
    throw new Error('缺少灰豚解密密钥（HUITUN_AES_KEY）');
  }
  const cleaned = String(b64 || '').replace(/ /g, '+').trim();
  const decipher = crypto.createDecipheriv('aes-128-ecb', Buffer.from(aesKey, 'utf8'), null);
  decipher.setAutoPadding(true);
  const out = Buffer.concat([decipher.update(Buffer.from(cleaned, 'base64')), decipher.final()]);
  const txt = out.toString('utf8');
  try {
    return JSON.parse(txt);
  } catch {
    return JSON.parse(txt.replace(/([{,])(\d+):/g, '$1"$2":'));
  }
}

function normalizeMatchText(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function extractXhsHexUserId(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  if (/^[0-9a-f]{24}$/i.test(s)) return s.toLowerCase();
  const m = s.match(/user\/profile\/([0-9a-f]{24})/i);
  return m ? m[1].toLowerCase() : '';
}

export function extractXhsHexNoteId(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  if (/^[0-9a-f]{24}$/i.test(s)) return s.toLowerCase();
  const m = s.match(/(?:explore|discovery\/item|notes)\/([0-9a-f]{24})/i);
  return m ? m[1].toLowerCase() : '';
}

export async function resolveXhsShortUrlFree(rawUrl) {
  const clean = String(rawUrl || '').trim();
  const urlMatch = clean.match(/https?:\/\/(?:www\.)?(?:xhslink\.com|xiaohongshu\.com)\/[^\s"'<>，,。)）】\]]+/i);
  if (!urlMatch) return { finalUrl: '', xhsUserId: '', xhsNoteId: '' };
  const targetUrl = urlMatch[0];

  const directUser = extractXhsHexUserId(targetUrl);
  const directNote = extractXhsHexNoteId(targetUrl);
  if (directUser || directNote) {
    return { finalUrl: targetUrl, xhsUserId: directUser, xhsNoteId: directNote };
  }

  if (customShortUrlResolver) {
    const resolved = await customShortUrlResolver(targetUrl);
    if (typeof resolved === 'string') {
      return {
        finalUrl: resolved,
        xhsUserId: extractXhsHexUserId(resolved),
        xhsNoteId: extractXhsHexNoteId(resolved),
      };
    }
    if (resolved && typeof resolved === 'object') {
      const f = String(resolved.finalUrl || '').trim();
      return {
        finalUrl: f,
        xhsUserId: String(resolved.xhsUserId || extractXhsHexUserId(f)).toLowerCase(),
        xhsNoteId: String(resolved.xhsNoteId || extractXhsHexNoteId(f)).toLowerCase(),
      };
    }
    return { finalUrl: '', xhsUserId: '', xhsNoteId: '' };
  }

  let current = targetUrl;
  for (let hop = 0; hop < 3; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'User-Agent': DEFAULT_UA },
        signal: controller.signal,
      });
      const loc = res.headers.get('location') || '';
      if (!loc) break;
      const nextUrl = new URL(loc, current).toString();
      const uid = extractXhsHexUserId(nextUrl);
      const nid = extractXhsHexNoteId(nextUrl);
      if (uid || nid) {
        return { finalUrl: nextUrl, xhsUserId: uid, xhsNoteId: nid };
      }
      current = nextUrl;
    } catch {
      break;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    finalUrl: current === targetUrl ? '' : current,
    xhsUserId: extractXhsHexUserId(current),
    xhsNoteId: extractXhsHexNoteId(current),
  };
}

async function callHuitun(apiPath, params = {}) {
  if (customTransport) {
    const out = await customTransport(apiPath, params);
    if (out && out.__huitunAuthError) {
      throw new HuitunAuthError(out.message || `灰豚登录态失效 (${apiPath})`, {
        code: out.code || 'AUTH_EXPIRED',
        status: out.status || 401,
      });
    }
    return out;
  }

  const cookieHeader = loadCookieHeader();
  const aesKey = getHuitunAesKey();
  if (!aesKey) {
    throw new Error('缺少灰豚响应解密密钥（HUITUN_AES_KEY）');
  }

  const now = Date.now();
  const elapsed = now - lastRequestAt;
  const wait = jitterMs() - elapsed;
  if (lastRequestAt > 0 && wait > 0) {
    await sleep(wait);
  }
  lastRequestAt = Date.now();

  const qs = new URLSearchParams({
    _t: String(Date.now()),
    vs: HUITUN_CLIENT_VS,
    source: 'web',
    ...Object.fromEntries(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
    ),
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
  let res;
  let body;
  try {
    res = await fetch(`${HUITUN_API_BASE}${apiPath}?${qs.toString()}`, {
      method: 'GET',
      headers: {
        Cookie: cookieHeader,
        Referer: HUITUN_REFERER,
        'User-Agent': DEFAULT_UA,
      },
      signal: controller.signal,
    });
    body = await res.json();
  } catch (err) {
    throw new Error(`灰豚接口请求失败 (${apiPath}): ${err?.message || 'network_error'}`);
  } finally {
    clearTimeout(timer);
  }

  const msg = String(body?.message || '');
  if (
    res.status === 401 ||
    res.status === 403 ||
    body?.status === 401 ||
    body?.status === 403 ||
    isAuthFailureMessage(msg)
  ) {
    throw new HuitunAuthError(
      `灰豚登录态已失效 (${apiPath}: http=${res.status}, status=${body?.status}, message=${msg || 'unauthorized'})`,
      { code: 'AUTH_EXPIRED', status: res.status || 401 }
    );
  }

  if (res.status >= 400 || (body?.status !== undefined && body.status !== 0)) {
    return { _huitunErr: true, status: body?.status ?? res.status, message: msg || `HTTP ${res.status}` };
  }

  if (typeof body?.extData === 'string') {
    return decryptExtData(body.extData, aesKey);
  }
  return body?.extData ?? body?.data ?? body;
}

export async function fetchAnchorDetail(anchorId) {
  const aid = String(anchorId || '').trim();
  if (!aid) return null;
  const data = await callHuitun('/anchor/detail', { anchorId: aid });
  if (!data || data._huitunErr) return null;
  return data;
}

/**
 * Strictly matches an anchor without fuzzy nickname fallback, preventing
 * collisions like "静静" matching 1.5M-fan "静静香".
 */
export async function searchAnchorExact({ redId = '', nick = '', xhsUserId = '' } = {}) {
  const normUid = String(xhsUserId || '').trim().toLowerCase();
  const normRed = normalizeMatchText(redId);
  const normNick = normalizeMatchText(nick);
  const keyword = String(redId || nick || '').trim();
  if (!keyword) return null;

  const data = await callHuitun('/anchor/v2/search', {
    page: '1',
    pageSize: '10',
    keyword,
    sort: '0',
    searchType: '1,2,3,4',
  });
  if (!data || data._huitunErr) return null;
  const list = Array.isArray(data.list) ? data.list : [];
  if (list.length === 0) return null;

  if (normUid) {
    const byUid = list.find((x) => String(x?.anchorId || '').trim().toLowerCase() === normUid);
    if (byUid) return byUid;
  }

  if (normRed) {
    const byRed = list.find((x) => normalizeMatchText(x?.redId) === normRed);
    if (byRed) return byRed;
    // Never fall back to nickname when caller gave an explicit redId or xhsUserId
    return null;
  }

  if (normUid) {
    return null;
  }

  if (normNick) {
    const exactMatches = list.filter((x) => normalizeMatchText(x?.nick) === normNick);
    if (exactMatches.length === 1) return exactMatches[0];
    if (exactMatches.length > 1) return null;
  }

  return null;
}

export async function fetchAnchorNotes(
  anchorId,
  { dateStart, dateEnd, page = 1, pageSize = 20, sort = 0 } = {}
) {
  const aid = String(anchorId || '').trim();
  if (!aid) return { list: [], total: 0 };
  const data = await callHuitun('/anchor/detail/notesV2', {
    page: String(page),
    pageSize: String(pageSize),
    sort: String(sort),
    random: '0',
    anchorId: aid,
    dateStart,
    dateEnd,
  });
  if (!data || data._huitunErr) return { list: [], total: 0, error: data?.message || '' };
  const list = Array.isArray(data.list) ? data.list : [];
  return { list, total: Number(data.total ?? list.length) || 0 };
}

export async function fetchNoteDetail(noteId) {
  const nid = String(noteId || '').trim();
  if (!nid) return null;
  const data = await callHuitun('/note/detail', { noteId: nid });
  if (!data || data._huitunErr) return null;
  const noteLink = String(data.noteLink || '').trim();
  return {
    ...data,
    xhsHexNoteId: extractXhsHexNoteId(noteLink),
    noteLink,
  };
}

export async function fetchNoteCommentInsights(noteId) {
  const nid = String(noteId || '').trim();
  if (!nid) return { hotWords: [], emotion: null };
  const [hw, em] = await Promise.allSettled([
    callHuitun('/note/detail/commentHotWords', { noteId: nid }),
    callHuitun('/note/detail/comment/emotion', { noteId: nid }),
  ]);
  // Propagate auth failure immediately
  if (hw.status === 'rejected' && hw.reason instanceof HuitunAuthError) throw hw.reason;
  if (em.status === 'rejected' && em.reason instanceof HuitunAuthError) throw em.reason;

  let hotWords = [];
  if (hw.status === 'fulfilled' && hw.value && !hw.value._huitunErr) {
    const wc = hw.value.wordCounter;
    if (wc && typeof wc === 'object' && !Array.isArray(wc)) {
      hotWords = Object.entries(wc)
        .map(([word, count]) => ({ word: String(word).trim(), count: Number(count || 0) }))
        .filter((x) => x.word && Number.isFinite(x.count) && x.count > 0)
        .sort((a, b) => b.count - a.count)
        .slice(0, 15);
    } else if (Array.isArray(wc)) {
      hotWords = wc
        .map((x) => ({ word: String(x?.word || x?.name || '').trim(), count: Number(x?.count || x?.value || 0) }))
        .filter((x) => x.word && Number.isFinite(x.count) && x.count > 0)
        .sort((a, b) => b.count - a.count)
        .slice(0, 15);
    }
  }

  let emotion = null;
  if (em.status === 'fulfilled' && em.value && !em.value._huitunErr && typeof em.value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(em.value)) {
      if (v !== undefined && v !== null) clean[k] = v;
    }
    if (Object.keys(clean).length > 0) emotion = clean;
  }

  return { hotWords, emotion };
}
