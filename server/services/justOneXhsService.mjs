import {
  callChatCompletion,
  callChatCompletionWithMeta,
  canCallLlm,
  extractJsonObject,
} from './llmService.mjs';
import { getBeijingNow, getTodayDateStr } from '../utils/time.mjs';
import {
  getCreatorMaterialPoolStats,
  maybeGenerateNextPostFromMaterialPool,
} from '../microTaskEngine.mjs';
import {
  findLocalCorpusForCreator,
  findLocalNoteById,
  getLocalBenchmarkTopNotes,
  getLocalCreatorNotesWithTopComments,
  getLocalCreatorRecentNotesWithComments,
  searchLocalCorpusByKeyword,
} from './localCorpusService.mjs';
import { mirrorNotesCovers } from './xhsCoverStorageService.mjs';
import {
  findExternalCachedAccount,
  findExternalCachedKeyword,
  findExternalCachedNoteById,
  isJustOneBatchEnabled,
  mergeRichestNoteFields,
  publishShowMeDeltaNote,
  reloadExternalXhsCache,
} from './externalXhsCacheService.mjs';
import {
  extractTagsFromText,
  getContentCompleteness,
  hasRichNoteContent,
} from './noteDigestService.mjs';

export { isJustOneBatchEnabled };

function isTrustedLocalCoverUrl(url) {
  const s = String(url || '').trim();
  return s.startsWith('/uploads/xhs-covers/') || s.startsWith('/xhs-cache-media/');
}

const ACCOUNT_DECISION_LABELS = {
  upgrade_existing: '保留老号，升级人设与选题聚焦度',
  pivot_existing: '保留老号，清理简介并平稳转向新定位',
  recommend_new: '老号历史标签偏杂，建议同步筹备垂直新号',
};

const NEGATIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FORCE_REFRESH_COOLDOWN_MS = 10 * 60 * 1000;
const MAX_ARCHIVED_ACCOUNT_NOTES = 120;
const MAX_ARCHIVED_KEYWORD_NOTES = 100;
const MAX_RECENT_SAMPLE_NOTES = 40;

let customXhsDataProvider = null;
let customShortUrlResolver = null;
let noteDetailV4Forbidden = false;
const inFlightRequests = new Map();

export function setXhsDataProvider(providerFn) {
  customXhsDataProvider = typeof providerFn === 'function' ? providerFn : null;
  noteDetailV4Forbidden = false;
}

export function resetXhsDataProvider() {
  customXhsDataProvider = null;
  noteDetailV4Forbidden = false;
}

export function setShortUrlResolver(resolverFn) {
  customShortUrlResolver = typeof resolverFn === 'function' ? resolverFn : null;
}

export function resetShortUrlResolver() {
  customShortUrlResolver = null;
}

function isTestRuntime() {
  return (
    process.env.NODE_ENV === 'test' ||
    process.execArgv.includes('--test') ||
    process.argv.some((a) => String(a).includes('.test.'))
  );
}

export function recordJustOneUsage(
  db,
  { kind = 'api_call', endpoint = '', query = '', detail = '' } = {}
) {
  if (!db || typeof db !== 'object') return;
  if (!db.justOneApiUsage || typeof db.justOneApiUsage !== 'object') {
    db.justOneApiUsage = { daily: {}, recentLogs: [] };
  }
  if (!db.justOneApiUsage.daily || typeof db.justOneApiUsage.daily !== 'object') {
    db.justOneApiUsage.daily = {};
  }
  if (!Array.isArray(db.justOneApiUsage.recentLogs)) {
    db.justOneApiUsage.recentLogs = [];
  }
  const day = getTodayDateStr();
  if (!db.justOneApiUsage.daily[day]) {
    db.justOneApiUsage.daily[day] = {
      apiCalls: 0,
      cacheHits: 0,
      dedupHits: 0,
      freeRedirects: 0,
      errors: 0,
      byEndpoint: {},
    };
  }
  const bucket = db.justOneApiUsage.daily[day];
  if (!bucket.byEndpoint || typeof bucket.byEndpoint !== 'object') {
    bucket.byEndpoint = {};
  }
  if (kind === 'api_call') {
    bucket.apiCalls += 1;
    if (endpoint) bucket.byEndpoint[endpoint] = (bucket.byEndpoint[endpoint] || 0) + 1;
  } else if (kind === 'cache_hit') {
    bucket.cacheHits += 1;
  } else if (kind === 'dedup_hit') {
    bucket.dedupHits += 1;
  } else if (kind === 'free_redirect') {
    bucket.freeRedirects += 1;
  } else if (kind === 'error') {
    bucket.errors += 1;
  }
  if (kind === 'api_call' || kind === 'error' || kind === 'free_redirect') {
    db.justOneApiUsage.recentLogs.unshift({
      time: getBeijingNow().label,
      kind,
      endpoint: String(endpoint || ''),
      query: String(query || '').slice(0, 60),
      detail: String(detail || '').slice(0, 100),
    });
    if (db.justOneApiUsage.recentLogs.length > 100) {
      db.justOneApiUsage.recentLogs = db.justOneApiUsage.recentLogs.slice(0, 100);
    }
  }
}

async function withInFlightDedup(key, db, fn) {
  const dedupKey = String(key || '').trim();
  if (!dedupKey) return fn();
  const existing = inFlightRequests.get(dedupKey);
  if (existing) {
    recordJustOneUsage(db, { kind: 'dedup_hit', endpoint: dedupKey.split(':')[0], query: dedupKey });
    return existing;
  }
  const promise = Promise.resolve().then(fn);
  inFlightRequests.set(dedupKey, promise);
  try {
    return await promise;
  } finally {
    if (inFlightRequests.get(dedupKey) === promise) {
      inFlightRequests.delete(dedupKey);
    }
  }
}

function shouldFallbackEndpointError(err) {
  const httpStatus = Number(err?.httpStatus || 0);
  if (httpStatus === 404 || httpStatus === 500 || httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
    return true;
  }
  const code = String(err?.apiCode ?? '').trim();
  const msg = String(err?.message || '').toLowerCase();
  if (code === '404' || code === '500' || code === '502' || code === '503') return true;
  if (
    msg.includes('not found') ||
    msg.includes('deprecated') ||
    msg.includes('unsupported') ||
    msg.includes('下线') ||
    msg.includes('接口不存在')
  ) {
    // Distinguish "user/note not found" business error from endpoint-missing error
    if (
      msg.includes('user') ||
      msg.includes('note') ||
      msg.includes('用户') ||
      msg.includes('笔记') ||
      msg.includes('私密') ||
      msg.includes('private')
    ) {
      return false;
    }
    return true;
  }
  return false;
}

function isJustOneSuccess(payload) {
  if (!payload || typeof payload !== 'object') return false;
  return payload.code === 0 || payload.code === '0' || payload.code === 200;
}

async function callJustOneGet(baseUrl, token, apiPath, params = {}, timeoutMs = 20_000, db = null) {
  const queryHint = String(
    params?.userId || params?.noteId || params?.keyword || params?.shareUrl || ''
  ).slice(0, 60);

  if (customXhsDataProvider) {
    recordJustOneUsage(db, { kind: 'api_call', endpoint: apiPath, query: queryHint });
    try {
      return await customXhsDataProvider({ baseUrl, token, apiPath, params, timeoutMs });
    } catch (err) {
      recordJustOneUsage(db, {
        kind: 'error',
        endpoint: apiPath,
        query: queryHint,
        detail: err?.message || 'provider error',
      });
      throw err;
    }
  }

  const cleanBase = String(baseUrl || 'https://api.justoneapi.com').replace(/\/+$/, '');
  const usp = new URLSearchParams();
  usp.set('token', token);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      usp.set(k, String(v).trim());
    }
  }
  const url = `${cleanBase}${apiPath}?${usp.toString()}`;
  recordJustOneUsage(db, { kind: 'api_call', endpoint: apiPath, query: queryHint });
  let resp;
  try {
    resp = await fetch(url, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    recordJustOneUsage(db, {
      kind: 'error',
      endpoint: apiPath,
      query: queryHint,
      detail: err?.message || 'network error',
    });
    throw err;
  }
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    const err = new Error(`外部数据服务返回非预期响应 (${resp.status})`);
    err.httpStatus = resp.status;
    recordJustOneUsage(db, { kind: 'error', endpoint: apiPath, query: queryHint, detail: err.message });
    throw err;
  }
  if (!isJustOneSuccess(json)) {
    const code = json?.code ?? resp.status;
    const msg = json?.message || json?.msg || '未知业务错误';
    const err = new Error(`外部数据服务错误 (${code}): ${msg}`);
    err.apiCode = code;
    err.httpStatus = resp.status;
    recordJustOneUsage(db, { kind: 'error', endpoint: apiPath, query: queryHint, detail: err.message });
    throw err;
  }
  return json.data;
}

async function fetchJustOneNoteDetailPayload({ baseUrl, token, noteId, db = null, timeoutMs = 20_000 }) {
  const skipV4 = noteDetailV4Forbidden && !customXhsDataProvider;
  if (!skipV4) {
    try {
      const v4Payload = await callJustOneGet(
        baseUrl,
        token,
        '/api/xiaohongshu/get-note-detail/v4',
        { noteId },
        timeoutMs,
        db
      );
      if (unwrapRawNoteDetail(v4Payload)) {
        return v4Payload;
      }
    } catch (err) {
      const msg = String(err?.message || '');
      if (/403|600|NO PERMISSION/i.test(msg) && !customXhsDataProvider) {
        noteDetailV4Forbidden = true;
        console.warn('[justOneXhsService] get-note-detail/v4 returned NO PERMISSION; switching to v1 fallback');
      }
      if (!/403|600|NO PERMISSION|404|300|API INVALID|EMPTY/i.test(msg)) {
        throw err;
      }
    }
  }
  return callJustOneGet(
    baseUrl,
    token,
    '/api/xiaohongshu/get-note-detail/v1',
    { noteId },
    timeoutMs,
    db
  );
}

async function resolveShortUrlFree(shortUrl, db = null) {
  const clean = String(shortUrl || '').trim();
  if (!clean) return '';
  if (customShortUrlResolver) {
    try {
      const resolved = String((await customShortUrlResolver(clean)) || '').trim();
      if (resolved) {
        recordJustOneUsage(db, { kind: 'free_redirect', endpoint: 'http-302', query: clean, detail: resolved.slice(0, 80) });
        return resolved;
      }
    } catch {
      return '';
    }
    return '';
  }
  if (isTestRuntime()) return '';
  let currentUrl = clean;
  for (let hop = 0; hop < 3; hop += 1) {
    try {
      const resp = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(6_000),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
        },
      });
      const locRaw = String(resp.headers.get('location') || '').trim();
      if (!locRaw) break;
      const loc = new URL(locRaw, currentUrl).toString();
      if (extractProfileIdFromText(loc) || extractNoteIdFromText(loc)) {
        recordJustOneUsage(db, { kind: 'free_redirect', endpoint: 'http-302', query: clean, detail: loc.slice(0, 80) });
        return loc;
      }
      if (resp.status >= 300 && resp.status < 400) {
        currentUrl = loc;
        continue;
      }
      break;
    } catch {
      break;
    }
  }
  return '';
}

function normalizeShareTextChars(raw) {
  return String(raw || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/ｈｔｔｐｓ：\/\//gi, 'https://')
    .replace(/ｈｔｔｐ：\/\//gi, 'http://')
    .replace(/ｘｈｓｌｉｎｋ．ｃｏｍ/gi, 'xhslink.com')
    .replace(/ｘｉａｏｈｏｎｇｓｈｕ．ｃｏｍ/gi, 'xiaohongshu.com')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

export function extractShareTitleHint(raw) {
  const flat = normalizeShareTextChars(raw);
  if (!flat) return '';
  const cleaned = flat
    .replace(/https?:\/\/[^\s"'<>]+/gi, ' ')
    .replace(/xhslink\.com\/[A-Za-z0-9/_-]+/gi, ' ')
    .replace(/【小红书】[^】]{0,60}/g, ' ')
    .replace(/复制(?:这段话|口令|本条)?[^，。!！]{0,30}(?:打开|查看)[^，。!！]{0,20}/g, ' ')
    .replace(/￥[A-Za-z0-9]+￥/g, ' ')
    .replace(/里有答案[,，]?\s*快去围观[~～!！]*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[「"'\[]+|[」"'\]，,。!！~～]+$/g, '')
    .trim();
  if (!cleaned || cleaned.length < 3 || /^[A-Za-z0-9/_-]+$/.test(cleaned)) return '';
  return cleaned.slice(0, 40);
}

export function cleanXhsAccountInput(raw) {
  const flat = normalizeShareTextChars(raw);
  if (!flat) return '';

  const xhsShort = flat.match(/https?:\/\/xhslink\.com\/[A-Za-z0-9/_-]+/i);
  if (xhsShort) return xhsShort[0].replace(/[，,。)）】\]>]+$/, '');

  const xhsFull = flat.match(
    /https?:\/\/(?:www\.|m\.)?xiaohongshu\.com\/(?:user\/profile\/[A-Za-z0-9_-]+(?:\/[a-f0-9]{24})?|explore\/[A-Za-z0-9_-]+|discovery\/item\/[A-Za-z0-9_-]+)(?:\?[^\s"'<>]*)?/i
  );
  if (xhsFull) return xhsFull[0].replace(/[，,。)）】\]>]+$/, '');

  const bareShort = flat.match(/(xhslink\.com\/[A-Za-z0-9/_-]+)/i);
  if (bareShort) return `https://${bareShort[1].replace(/[，,。)）】\]>]+$/, '')}`;

  const labeledId = flat.match(/小红书号\s*[:：]?\s*([A-Za-z0-9_.-]{4,32})/i);
  if (labeledId) return labeledId[1].trim();

  return flat
    .replace(/^小红书号\s*[:：]?\s*/i, '')
    .replace(/^[「"'\[]+|[」"'\]，,。]+$/g, '')
    .trim();
}

function cleanUserInput(raw) {
  return cleanXhsAccountInput(raw);
}

function extractFirstUrl(text, pattern) {
  const m = String(text || '').match(pattern);
  return m ? m[0].replace(/[，,。)）】\]>]+$/, '') : '';
}

function extractProfileIdFromText(text) {
  const s = String(text || '');
  if (/\/user\/profile\/[0-9a-fA-F]{24,29}\/[0-9a-fA-F]{24}/.test(s)) return '';
  const m = s.match(/\/user\/profile\/([0-9a-fA-F]{24,29})/);
  if (m) return m[1];
  const bare = s.trim();
  if (/^[0-9a-fA-F]{24}$/.test(bare)) return bare;
  return '';
}

function extractNoteIdFromText(text) {
  const s = String(text || '');
  const mProfileNote = s.match(/\/user\/profile\/[0-9a-fA-F]{24,29}\/([0-9a-fA-F]{24})/i);
  if (mProfileNote) return mProfileNote[1];
  const m = s.match(/\/(?:discovery\/item|explore)\/([0-9a-fA-F]{24})/i);
  return m ? m[1] : '';
}

async function extractXhsUrlWithLlmFallback(rawInput, llmConfig) {
  const text = String(rawInput || '').trim();
  if (text.length < 6 || !canCallLlm(llmConfig)) return null;
  try {
    const meta = await callChatCompletionWithMeta(llmConfig, {
      systemPrompt:
        '你是链接容错提取器。请从用户粘贴的杂乱小红书分享文案中修复并提取出链接（例如去掉误插入的空格/换行、还原被截断的 xhslink.com 或 xiaohongshu.com 链接）以及笔记标题。严禁臆造不存在的 ID。只返回合法 JSON：{"url":"","noteId":"","titleHint":""}',
      userPrompt: text.slice(0, 600),
      temperature: 0,
      timeoutMs: 15_000,
      primaryTimeoutMs: 10_000,
      fallbackTimeoutMs: 8_000,
      fastFallbackTimeoutMs: 8_000,
      reasoningEffort: 'low',
      responseFormatJson: true,
    });
    const parsed = meta?.content ? extractJsonObject(meta.content) : null;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      url: String(parsed.url || '').trim(),
      noteId: /^[a-f0-9]{24}$/i.test(String(parsed.noteId || '').trim())
        ? String(parsed.noteId).trim().toLowerCase()
        : '',
      titleHint: String(parsed.titleHint || '').trim(),
    };
  } catch {
    return null;
  }
}

function normalizeCacheKey(raw) {
  const cleaned = cleanUserInput(raw || '');
  if (!cleaned) return '';
  const profileId = extractProfileIdFromText(cleaned);
  if (profileId) return profileId.toLowerCase();
  return cleaned.replace(/^@+/, '').trim().toLowerCase();
}

function normalizeNickKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[\s_()（）【】[\]·•|｜:：,，/\\-]+/g, '');
}

function isExplicitAccountKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/https?:\/\//i.test(s) || /xhslink\.com/i.test(s)) return true;
  if (/^[0-9a-fA-F]{24,29}$/.test(s)) return true;
  if (/^[A-Za-z0-9_.-]{4,32}$/.test(s)) return true;
  return false;
}

function extractCandidateKeys({
  rawInput = '',
  xhsUserId = '',
  xhsAccountId = '',
  redId = '',
  xhsHandle = '',
  name = '',
  nickname = '',
  rawInputs = [],
} = {}) {
  const strictKeys = new Set();
  const addStrict = (val) => {
    const s = String(val || '').trim();
    if (!s) return;
    const cleaned = cleanUserInput(s);
    if (cleaned) {
      strictKeys.add(cleaned.replace(/^@+/, '').trim().toLowerCase());
      const pid = extractProfileIdFromText(cleaned);
      if (pid) strictKeys.add(pid.toLowerCase());
    }
    strictKeys.add(s.replace(/^@+/, '').trim().toLowerCase());
  };
  addStrict(rawInput);
  addStrict(xhsUserId);
  addStrict(xhsAccountId);
  addStrict(redId);
  for (const r of Array.isArray(rawInputs) ? rawInputs : []) addStrict(r);

  const nickKeys = new Set();
  const addNick = (val) => {
    const nk = normalizeNickKey(val);
    if (nk && nk.length >= 2) nickKeys.add(nk);
  };
  addNick(xhsHandle);
  addNick(name);
  addNick(nickname);

  const hasExplicitAccountId = Boolean(
    isExplicitAccountKey(rawInput) ||
      isExplicitAccountKey(xhsUserId) ||
      isExplicitAccountKey(xhsAccountId) ||
      isExplicitAccountKey(redId)
  );
  return { strictKeys, nickKeys, hasExplicitAccountId };
}

function hasOverlap(setA, setB) {
  for (const v of setA) {
    if (setB.has(v)) return true;
  }
  return false;
}

function hasConflictingExplicitId(query, entry) {
  const qUid = normalizeCacheKey(query.xhsUserId);
  const eUid = normalizeCacheKey(entry.xhsUserId);
  if (qUid && eUid && qUid !== eUid) return true;
  const qRed = normalizeCacheKey(query.redId || (isExplicitAccountKey(query.xhsAccountId) ? query.xhsAccountId : ''));
  const eRed = normalizeCacheKey(entry.redId || entry.profileSnapshot?.redId || '');
  if (qRed && eRed && qRed !== eRed && !/https?:\/\//i.test(qRed)) return true;
  return false;
}

function buildLocalCorpusCacheHit(localCorpus, fallbackInput = '') {
  const p = localCorpus.profile || {};
  const followersNum = Number(p.fans || 0);
  const likedNum = Number(p.liked || 0);
  const collectedNum = Number(p.collected || 0);
  const profileSnapshot = {
    nickname: String(p.nickname || '').trim(),
    redId: String(p.redId || p.slug || fallbackInput).trim(),
    bio: String(p.bio || '').trim(),
    avatarUrl: String(p.avatarUrl || '').trim(),
    followersText: followersNum > 0 ? String(followersNum) : '',
    likedCount: likedNum,
    collectedCount: collectedNum,
    likedCollectedText: likedNum + collectedNum > 0 ? `${likedNum + collectedNum}` : '',
    ipLocation: String(p.ipLocation || '').trim(),
  };
  const recentNotesSample = [...(localCorpus.notes || [])]
    .sort((a, b) => b.engagementScore - a.engagementScore)
    .slice(0, 15)
    .map((n) => ({
      noteId: n.noteId,
      title: n.title,
      type: n.type,
      likes: n.likes,
      collected: n.collected,
      comments: n.comments,
      coverUrl: n.coverUrl,
      descSnippet: n.descSnippet,
      topComments: Array.isArray(n.topComments) ? n.topComments.slice(0, 20) : [],
    }));
  return {
    hit: true,
    source: 'local_knowledge_corpus',
    xhsUserId: String(p.userId || '').trim(),
    profileSnapshot,
    recentNotesSample,
    cachedAt: getBeijingNow().label,
  };
}

function mergeArchivedNotes(existingList = [], incomingList = [], maxKeep = MAX_ARCHIVED_ACCOUNT_NOTES) {
  const byId = new Map();
  const keyOf = (n, idx) => {
    const id = String(n?.noteId || n?.xhsNoteId || '').trim();
    if (id) return id;
    return `title:${String(n?.title || '').trim().slice(0, 40)}:${idx}`;
  };
  for (let i = 0; i < (Array.isArray(existingList) ? existingList.length : 0); i += 1) {
    const prev = existingList[i];
    if (!prev || typeof prev !== 'object') continue;
    byId.set(keyOf(prev, i), { ...prev });
  }
  for (let i = 0; i < (Array.isArray(incomingList) ? incomingList.length : 0); i += 1) {
    const inc = incomingList[i];
    if (!inc || typeof inc !== 'object') continue;
    const k = keyOf(inc, i + 10000);
    const prev = byId.get(k);
    if (prev) {
      const mergedComments =
        Array.isArray(inc.topComments) && inc.topComments.length > 0
          ? inc.topComments.slice(0, 20)
          : Array.isArray(prev.topComments) && prev.topComments.length > 0
            ? prev.topComments.slice(0, 20)
            : [];
      const localCover = prev.localCoverUrl || inc.localCoverUrl || '';
      const coverUrl = isTrustedLocalCoverUrl(localCover)
        ? localCover
        : inc.coverUrl || prev.coverUrl || '';
      byId.set(k, {
        ...prev,
        ...inc,
        coverUrl,
        ...(localCover ? { localCoverUrl: localCover } : {}),
        ...(prev.originCoverUrl || inc.originCoverUrl
          ? { originCoverUrl: prev.originCoverUrl || inc.originCoverUrl }
          : {}),
        likes: Math.max(Number(inc.likes || 0), Number(prev.likes || 0)),
        collected: Math.max(Number(inc.collected || 0), Number(prev.collected || 0)),
        comments: Math.max(Number(inc.comments || 0), Number(prev.comments || 0)),
        ...(mergedComments.length > 0 ? { topComments: mergedComments } : {}),
      });
    } else {
      byId.set(k, { ...inc });
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => {
      const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
      if (dt !== 0) return dt;
      return (
        Number(b.likes || 0) +
        Number(b.collected || 0) -
        (Number(a.likes || 0) + Number(a.collected || 0))
      );
    })
    .slice(0, maxKeep);
}

export function saveCachedXhsAccount(
  db,
  {
    rawInput = '',
    xhsUserId = '',
    profileSnapshot = null,
    recentNotesSample = [],
    source = 'justoneapi',
    fetchedAt = '',
    allowEmptyNegative = false,
    negativeReason = '',
  } = {}
) {
  if (!db) return null;
  const hasNotes = Array.isArray(recentNotesSample) && recentNotesSample.length > 0;
  if (!hasNotes && !allowEmptyNegative) return null;

  db.xhsAccountCache = db.xhsAccountCache && typeof db.xhsAccountCache === 'object' ? db.xhsAccountCache : {};
  const cleanedRaw = cleanUserInput(rawInput || '');
  const uid = String(xhsUserId || '').trim();
  const redId = String(profileSnapshot?.redId || '').trim();
  const canonicalKey =
    normalizeCacheKey(uid) || normalizeCacheKey(redId) || normalizeCacheKey(cleanedRaw);
  if (!canonicalKey) return null;

  const existing = db.xhsAccountCache[canonicalKey] || null;
  const rawSet = new Set(Array.isArray(existing?.rawInputs) ? existing.rawInputs : []);
  if (cleanedRaw) rawSet.add(cleanedRaw);
  if (rawInput && String(rawInput).trim()) rawSet.add(String(rawInput).trim());
  if (redId) rawSet.add(redId);
  if (uid) rawSet.add(uid);
  const rawInputs = [...rawSet].filter(Boolean).slice(0, 16);
  const nowMs = Date.now();
  const nowLabel = fetchedAt || getBeijingNow().label;

  if (!hasNotes && allowEmptyNegative) {
    // Do NOT overwrite an existing populated archive with an empty negative hit
    if (Array.isArray(existing?.archivedNotes) && existing.archivedNotes.length > 0) {
      existing.lastSyncedMs = nowMs;
      existing.cachedAt = nowLabel;
      return existing;
    }
    const negEntry = {
      key: canonicalKey,
      source: source || 'justoneapi',
      syncStatus: 'empty_negative',
      negativeReason: negativeReason || '未读取到公开笔记',
      negativeUntilMs: nowMs + NEGATIVE_CACHE_TTL_MS,
      xhsUserId: uid || existing?.xhsUserId || '',
      redId: redId || existing?.redId || '',
      rawInputs,
      profileSnapshot: profileSnapshot || existing?.profileSnapshot || null,
      recentNotesSample: [],
      archivedNotes: [],
      cachedAt: nowLabel,
      lastSyncedMs: nowMs,
    };
    db.xhsAccountCache[canonicalKey] = negEntry;
    return negEntry;
  }

  const prevArchive = Array.isArray(existing?.archivedNotes)
    ? existing.archivedNotes
    : Array.isArray(existing?.recentNotesSample)
      ? existing.recentNotesSample
      : [];
  const archivedNotes = mergeArchivedNotes(prevArchive, recentNotesSample, MAX_ARCHIVED_ACCOUNT_NOTES);
  const mergedRecent = archivedNotes.slice(0, MAX_RECENT_SAMPLE_NOTES);

  const entry = {
    key: canonicalKey,
    source: source || existing?.source || 'justoneapi',
    syncStatus: 'synced',
    negativeUntilMs: 0,
    xhsUserId: uid || existing?.xhsUserId || '',
    redId: redId || existing?.redId || '',
    rawInputs,
    profileSnapshot: profileSnapshot || existing?.profileSnapshot || null,
    recentNotesSample: mergedRecent,
    archivedNotes,
    cachedAt: nowLabel,
    lastSyncedMs: nowMs,
  };
  db.xhsAccountCache[canonicalKey] = entry;
  return entry;
}

export function findCachedXhsAccount({
  rawInput = '',
  xhsUserId = '',
  creator = null,
  db = null,
  includeDynamicCache = true,
} = {}) {
  const cleaned = cleanUserInput(rawInput || creator?.xhsAccountId || '');
  // Tier 0: Isolated external T+1 disk cache (read-only, freshest notes & permanent local media)
  const extHit = includeDynamicCache
    ? findExternalCachedAccount({
        rawInput: cleaned,
        xhsUserId,
        creator,
      })
    : { hit: false };
  if (extHit.hit && Array.isArray(extHit.archivedNotes) && extHit.archivedNotes.length > 0) {
    return extHit;
  }
  // Tier 1: Static knowledge corpus (always checked, zero network quota)
  const localCorpus = findLocalCorpusForCreator({
    xhsUserId: xhsUserId || creator?.xhsDiagnosis?.xhsUserId,
    rawInput: cleaned,
    xhsAccountId: creator?.xhsAccountId,
    xhsHandle: creator?.xhsHandle,
    name: creator?.name,
  });
  if (localCorpus && Array.isArray(localCorpus.notes) && localCorpus.notes.length > 0) {
    return buildLocalCorpusCacheHit(localCorpus, cleaned);
  }
  if (!includeDynamicCache) return { hit: false };
  if (extHit.hit && extHit.isZeroNotesSynced) {
    return extHit;
  }

  const queryMeta = {
    rawInput: cleaned,
    xhsUserId: String(xhsUserId || '').trim(),
    xhsAccountId: String(creator?.xhsAccountId || '').trim(),
    redId: '',
    xhsHandle: String(creator?.xhsHandle || '').trim(),
    name: String(creator?.name || '').trim(),
  };
  const qKeys = extractCandidateKeys(queryMeta);

  // Tier 2a: Check creator's own completed diagnosis if keys match
  const ownDiag = creator?.xhsDiagnosis;
  if (
    ownDiag &&
    ownDiag.status === 'completed' &&
    Array.isArray(ownDiag.recentNotesSample) &&
    ownDiag.recentNotesSample.length > 0
  ) {
    const ownKeys = extractCandidateKeys({
      rawInput: ownDiag.rawInput,
      xhsUserId: ownDiag.xhsUserId,
      redId: ownDiag.profileSnapshot?.redId,
      nickname: ownDiag.profileSnapshot?.nickname,
    });
    const matchesOwn =
      !cleaned ||
      hasOverlap(qKeys.strictKeys, ownKeys.strictKeys) ||
      (!qKeys.hasExplicitAccountId && hasOverlap(qKeys.nickKeys, ownKeys.nickKeys));
    if (matchesOwn) {
      return {
        hit: true,
        source: ownDiag.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
        xhsUserId: String(ownDiag.xhsUserId || '').trim(),
        profileSnapshot: ownDiag.profileSnapshot || null,
        recentNotesSample: ownDiag.recentNotesSample,
        cachedAt: ownDiag.fetchedAt || getBeijingNow().label,
      };
    }
  }

  // Tier 2b: Check db.xhsAccountCache (including active negative cache entries)
  const nowMs = Date.now();
  const allCacheEntries = Object.values(db?.xhsAccountCache || {}).filter(Boolean);
  const cacheEntries = allCacheEntries.filter((e) => {
    const notesArr = Array.isArray(e.archivedNotes) && e.archivedNotes.length > 0
      ? e.archivedNotes
      : e.recentNotesSample;
    if (Array.isArray(notesArr) && notesArr.length > 0) return true;
    return e.syncStatus === 'empty_negative' && Number(e.negativeUntilMs || 0) > nowMs;
  });
  const formatCacheHit = (e) => {
    const notesArr =
      Array.isArray(e.archivedNotes) && e.archivedNotes.length > 0
        ? e.archivedNotes.slice(0, MAX_RECENT_SAMPLE_NOTES)
        : Array.isArray(e.recentNotesSample)
          ? e.recentNotesSample.slice(0, MAX_RECENT_SAMPLE_NOTES)
          : [];
    const isNegativeEmpty = notesArr.length === 0 && e.syncStatus === 'empty_negative';
    return {
      hit: true,
      isNegativeEmpty,
      negativeReason: e.negativeReason || '',
      source: e.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
      xhsUserId: String(e.xhsUserId || '').trim(),
      profileSnapshot: e.profileSnapshot || null,
      recentNotesSample: notesArr,
      cachedAt: e.cachedAt || getBeijingNow().label,
      lastSyncedMs: Number(e.lastSyncedMs || 0),
      cacheEntry: e,
    };
  };
  // First pass: strict ID / URL / redId / rawInputs match
  for (const e of cacheEntries) {
    const eKeys = extractCandidateKeys({
      xhsUserId: e.xhsUserId,
      redId: e.redId || e.profileSnapshot?.redId,
      nickname: e.profileSnapshot?.nickname,
      rawInputs: e.rawInputs,
    });
    if (qKeys.strictKeys.size > 0 && hasOverlap(qKeys.strictKeys, eKeys.strictKeys)) {
      return formatCacheHit(e);
    }
  }
  // Second pass: nickname match only when no conflicting explicit account IDs
  if (qKeys.nickKeys.size > 0 && !qKeys.hasExplicitAccountId) {
    for (const e of cacheEntries) {
      if (hasConflictingExplicitId(queryMeta, e)) continue;
      const eKeys = extractCandidateKeys({
        xhsUserId: e.xhsUserId,
        redId: e.redId || e.profileSnapshot?.redId,
        nickname: e.profileSnapshot?.nickname,
        rawInputs: e.rawInputs,
      });
      if (hasOverlap(qKeys.nickKeys, eKeys.nickKeys)) {
        return formatCacheHit(e);
      }
    }
  }

  // Tier 2c: Scan existing db.creators for completed diagnoses with notes
  const otherCreators = (db?.creators || []).filter(
    (c) =>
      c &&
      c.xhsDiagnosis?.status === 'completed' &&
      Array.isArray(c.xhsDiagnosis.recentNotesSample) &&
      c.xhsDiagnosis.recentNotesSample.length > 0
  );
  for (const c of otherCreators) {
    const d = c.xhsDiagnosis;
    const cKeys = extractCandidateKeys({
      rawInput: d.rawInput,
      xhsUserId: d.xhsUserId,
      xhsAccountId: c.xhsAccountId,
      redId: d.profileSnapshot?.redId,
      xhsHandle: c.xhsHandle,
      name: c.name,
      nickname: d.profileSnapshot?.nickname,
    });
    if (qKeys.strictKeys.size > 0 && hasOverlap(qKeys.strictKeys, cKeys.strictKeys)) {
      return {
        hit: true,
        source: d.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
        xhsUserId: String(d.xhsUserId || '').trim(),
        profileSnapshot: d.profileSnapshot || null,
        recentNotesSample: d.recentNotesSample,
        cachedAt: d.fetchedAt || getBeijingNow().label,
      };
    }
  }
  if (qKeys.nickKeys.size > 0 && !qKeys.hasExplicitAccountId) {
    for (const c of otherCreators) {
      const d = c.xhsDiagnosis;
      if (hasConflictingExplicitId(queryMeta, { xhsUserId: d.xhsUserId, redId: d.profileSnapshot?.redId, profileSnapshot: d.profileSnapshot })) {
        continue;
      }
      const cKeys = extractCandidateKeys({
        rawInput: d.rawInput,
        xhsUserId: d.xhsUserId,
        xhsAccountId: c.xhsAccountId,
        redId: d.profileSnapshot?.redId,
        xhsHandle: c.xhsHandle,
        name: c.name,
        nickname: d.profileSnapshot?.nickname,
      });
      if (hasOverlap(qKeys.nickKeys, cKeys.nickKeys)) {
        return {
          hit: true,
          source: d.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
          xhsUserId: String(d.xhsUserId || '').trim(),
          profileSnapshot: d.profileSnapshot || null,
          recentNotesSample: d.recentNotesSample,
          cachedAt: d.fetchedAt || getBeijingNow().label,
        };
      }
    }
  }

  return { hit: false };
}

export function buildDiagnosisFromCachedAccount({ cached, rawInput = '', creator = null } = {}) {
  const fetchedAt = getBeijingNow().label;
  const cleaned = cleanUserInput(rawInput || creator?.xhsAccountId || '');
  const profileSnapshot = cached?.profileSnapshot || {
    nickname: String(creator?.name || '').trim(),
    redId: cleaned,
    bio: '',
    avatarUrl: '',
    followersText: '',
    likedCount: 0,
    collectedCount: 0,
    ipLocation: '',
  };
  const recentNotesSample = Array.isArray(cached?.recentNotesSample)
    ? cached.recentNotesSample.slice(0, 30).map((n) => {
        const cov = String(n.localCoverUrl || n.coverUrl || '').trim();
        const imgs = Array.isArray(n.images) && n.images.length > 0 ? n.images : cov ? [cov] : [];
        return {
          noteId: String(n.noteId || '').trim(),
          title: String(n.title || '（无标题日常笔记）').trim(),
          type: n.type === 'video' ? 'video' : 'normal',
          likes: Number(n.likes || 0),
          collected: Number(n.collected || 0),
          comments: Number(n.comments || 0),
          coverUrl: cov,
          ...(n.localCoverUrl ? { localCoverUrl: n.localCoverUrl } : {}),
          ...(n.originCoverUrl ? { originCoverUrl: n.originCoverUrl } : {}),
          ...(imgs.length > 0 ? { images: imgs } : {}),
          descSnippet: String(n.descSnippet || '').trim(),
          ...(n.fullDesc ? { fullDesc: String(n.fullDesc) } : {}),
          createTime: Number(n.createTime || 0),
          timeDesc: String(n.timeDesc || '').trim(),
          ...(Array.isArray(n.topComments) && n.topComments.length > 0
            ? { topComments: n.topComments.slice(0, 20) }
            : {}),
        };
      })
    : [];
  const det = buildDeterministicDiagnosis({
    profileSnapshot,
    recentNotesSample,
    onboardingProfile: creator?.onboardingProfile,
  });
  return {
    status: 'completed',
    source:
      cached?.source === 'local_knowledge_corpus'
        ? 'local_knowledge_corpus'
        : cached?.source === 'external_xhs_cache'
          ? 'external_xhs_cache'
          : 'xhs_notes_cache',
    fetchedAt: cached?.cachedAt || fetchedAt,
    rawInput: cleaned,
    xhsUserId: String(cached?.xhsUserId || '').trim(),
    ...det,
    profileSnapshot,
    recentNotesSample,
  };
}

function normalizeNumber(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const s = String(val || '').trim();
  if (!s) return 0;
  const wan = s.match(/([\d.]+)\s*[万wW]/);
  if (wan) return Math.round(Number(wan[1]) * 10000);
  const num = Number(s.replace(/[^\d.]/g, ''));
  return Number.isFinite(num) ? Math.round(num) : 0;
}

function normalizeNoteItem(n) {
  if (!n || typeof n !== 'object') return null;
  const noteId = String(n.id || n.note_id || n.noteId || n.cursor || '').trim();
  const title = String(
    n.title || n.display_title || n.name || String(n.desc || '').slice(0, 32) || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  const likes = normalizeNumber(
    n.likes ?? n.liked_count ?? n.interact_info?.liked_count ?? n.like_count ?? 0
  );
  const collected = normalizeNumber(
    n.collected_count ?? n.interact_info?.collected_count ?? n.collect_count ?? 0
  );
  const comments = normalizeNumber(
    n.comments_count ?? n.comment_count ?? n.interact_info?.comment_count ?? 0
  );
  const localCoverUrl = String(n.localCoverUrl || '').trim();
  const rawCoverUrl = String(
    n.coverUrl ||
      n.images_list?.[0]?.url ||
      n.images_list?.[0]?.url_size_large ||
      n.cover?.url_default ||
      n.cover?.url ||
      n.image_list?.[0]?.url ||
      ''
  ).trim();
  const coverUrl = isTrustedLocalCoverUrl(localCoverUrl)
    ? localCoverUrl
    : rawCoverUrl;
  const originCoverUrl = String(n.originCoverUrl || '').trim();
  const extractedImages = (() => {
    if (Array.isArray(n.images) && n.images.length > 0) {
      return n.images.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 9);
    }
    const listSrc = Array.isArray(n.images_list)
      ? n.images_list
      : Array.isArray(n.image_list)
        ? n.image_list
        : [];
    const listUrls = listSrc
      .map((item) =>
        String(
          typeof item === 'string'
            ? item
            : item?.url || item?.url_size_large || item?.original || item?.info_list?.[0]?.url || ''
        ).trim()
      )
      .filter(Boolean)
      .slice(0, 9);
    if (listUrls.length > 0) return listUrls;
    return coverUrl ? [coverUrl] : [];
  })();
  const images = extractedImages;
  const type =
    n.type === 'video' || n.is_video || Boolean(n.video_info_v2) ? 'video' : 'normal';
  const rawTime = Number(n.createTime ?? n.create_time ?? n.time ?? 0);
  const createTime =
    Number.isFinite(rawTime) && rawTime > 0
      ? rawTime > 1e12
        ? Math.floor(rawTime / 1000)
        : Math.floor(rawTime)
      : 0;
  const timeDesc = String(n.timeDesc || n.time_desc || '').trim();
  const fullDesc = String(n.fullDesc || n.desc || n.descSnippet || '').trim();
  const noteUrl = String(n.noteUrl || '').trim();
  const ipLocation = String(n.ipLocation || n.ip_location || '').trim();
  const tags = Array.isArray(n.tags) && n.tags.length > 0
    ? n.tags.map((t) => String(t || '').trim()).filter(Boolean)
    : Array.isArray(n.hash_tag)
      ? n.hash_tag
          .map((h) => String(h?.name || h?.title || '').trim())
          .filter(Boolean)
          .slice(0, 12)
      : [];
  return {
    noteId,
    title: title || '（无标题日常笔记）',
    type,
    likes,
    collected,
    comments,
    coverUrl,
    ...(localCoverUrl ? { localCoverUrl } : {}),
    ...(originCoverUrl ? { originCoverUrl } : {}),
    ...(images.length > 0 ? { images } : {}),
    descSnippet: String(n.desc || n.descSnippet || fullDesc).replace(/\s+/g, ' ').trim().slice(0, 140),
    ...(fullDesc ? { fullDesc } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(noteUrl ? { noteUrl } : {}),
    ...(ipLocation ? { ipLocation } : {}),
    createTime,
    timeDesc,
    ...(Array.isArray(n.topComments) ? { topComments: n.topComments } : {}),
  };
}

function buildDeterministicDiagnosis({ profileSnapshot, recentNotesSample, onboardingProfile }) {
  const notes = Array.isArray(recentNotesSample) ? recentNotesSample : [];
  const count = notes.length;
  const totalLikes = notes.reduce((s, n) => s + Number(n.likes || 0), 0);
  const totalCollected = notes.reduce((s, n) => s + Number(n.collected || 0), 0);
  const totalComments = notes.reduce((s, n) => s + Number(n.comments || 0), 0);
  const avgLikes = count > 0 ? Math.round(totalLikes / count) : 0;
  const avgCollected = count > 0 ? Math.round(totalCollected / count) : 0;
  const avgComments = count > 0 ? Math.round(totalComments / count) : 0;
  const imageCount = notes.filter((n) => n.type !== 'video').length;
  const imageNoteRatio = count > 0 ? Math.round((imageCount / count) * 100) : 100;

  const bio = String(profileSnapshot?.bio || '').trim();
  const nickname = String(profileSnapshot?.nickname || '').trim();
  const job = String(onboardingProfile?.occupationDetail || '').trim();

  const weaknesses = [];
  const improvementSuggestions = [];

  if (!bio || bio.length < 16) {
    weaknesses.push('主页简介过于简略或留白，新访客 3 秒内看不清你是做什么的、关注你能得到什么');
    improvementSuggestions.push(
      `用 4 行高转化简介写清「${job || '本职专业身份'} + 日常分享主题 + 真实人设亮点 + 互动钩子」`
    );
  }
  if (count === 0) {
    weaknesses.push('主页暂未抓取到公开历史笔记，属于近似空白的沉睡老号，尚未建立领域标签');
    improvementSuggestions.push('无需从零换号，直接按定制四件套改好昵称与简介，连续发 7 篇垂直笔记即可快速打标');
  } else {
    const shortTitleCount = notes.filter((n) => [...String(n.title || '')].length < 8).length;
    if (shortTitleCount >= Math.ceil(count * 0.45)) {
      weaknesses.push('过往不少笔记标题偏随性或像朋友圈日记，缺少搜索关键词与痛点钩子，自然流难以点开');
      improvementSuggestions.push('每篇笔记严格控制在 20 字内「人群/痛点 + 反差结果」标题，直接贴合小红书搜索流量');
    }
    if (avgLikes < 30 && avgCollected < 15) {
      weaknesses.push(`近期 ${count} 篇笔记均值赞藏偏低（均赞 ${avgLikes} / 均藏 ${avgCollected}），内容偏记录日常、缺少可收藏的干货或避坑结论`);
      improvementSuggestions.push('把「纯随手记」升级为「原相机实拍 + 1 句大实话避坑/选型结论」，显著拉高收藏率与长尾推荐');
    } else if (avgCollected < avgLikes * 0.35) {
      weaknesses.push('点赞高于收藏较多，说明画面或情绪有共鸣，但信息密度和实用清单感还不够强');
      improvementSuggestions.push('在图 2–图 4 加入极简大字结论卡和适用/劝退人群总结，把路过点赞转化为高意向收藏与私信');
    }
    if (imageNoteRatio < 45) {
      weaknesses.push('历史内容以视频为主，制作成本偏高，容易断更且不易批量保持稳定日更节奏');
      improvementSuggestions.push('切入「每日 3 分钟图文 4 图流」，用原相机实拍 + AI 整理文字即可稳定日更，跑出流量后再叠加爆款视频');
    }
  }

  if (weaknesses.length < 2) {
    weaknesses.push('内容方向和职业专业度尚未完全绑定，容易流于泛生活分享，难以形成高意向咨询与商业变现');
  }
  if (improvementSuggestions.length < 3) {
    improvementSuggestions.push(
      `紧扣「${job || onboardingProfile?.occupationCategory || '核心专长'}」建立 3 大固定栏目，坚持 14 天集中投喂让系统锁定精准人群`
    );
  }
  if (improvementSuggestions.length < 3) {
    improvementSuggestions.push('保留真人实拍的原生信任感，去掉广告套话，每篇只讲透 1 个小切口并引导评论区提问');
  }

  const followersNum = normalizeNumber(profileSnapshot?.followersText || profileSnapshot?.followers);
  let accountDecision = 'upgrade_existing';
  if (count >= 8 && avgLikes < 8 && followersNum < 200) {
    accountDecision = 'pivot_existing';
  }

  const pastStyleSummary =
    count > 0
      ? `专属内容官已梳理你近期 ${count} 篇公开笔记（图文占比 ${imageNoteRatio}%，均赞 ${avgLikes}、均藏 ${avgCollected}）。客观来看：${
          avgLikes >= 50
            ? '账号基础不错，已经有读者愿意点赞互动，接下来把内容更聚焦到变现切口，转化效率会更高。'
            : '内容目前偏「随手记录」，系统较难快速识别你的核心垂直标签与目标读者。'
        }${bio ? `另外当前简介为「${bio.slice(0, 42)}」，新访客 3 秒内还不容易看懂你的核心价值。` : '另外简介区信息较空，建议尽快补全清晰的定位说明。'}`
      : `专属内容官已查看你的主页：目前公开笔记较少，反而没有杂乱标签包袱，前 7 篇按规划聚焦发布即可快速建立精准标签。`;

  let overallScore = 72;
  if (count === 0) overallScore = 76;
  else {
    overallScore = Math.min(
      88,
      Math.max(
        62,
        66 +
          (avgLikes >= 50 ? 10 : avgLikes >= 15 ? 5 : 0) +
          (avgCollected >= 30 ? 8 : avgCollected >= 10 ? 4 : 0) +
          (bio.length >= 16 ? 4 : 0)
      )
    );
  }

  const headlineVerdict =
    count === 0
      ? `全新账号更好聚焦！按「${job || '真实行业经验'}」切口起步，冷启动更高效`
      : avgLikes >= 50
        ? `账号基础很稳！把「随手分享」收敛为「清晰垂类人设」，更利于持续涨粉`
        : `内容方向还不够聚焦，帮你把人设标签与选题切口梳理清晰`;

  return {
    auntieTitle: '专属内容官 · 账号现状分析报告',
    overallScore,
    scoreAvailable: true,
    headlineVerdict,
    metrics: {
      sampledNotesCount: count,
      avgLikes,
      avgCollected,
      avgComments,
      imageNoteRatio,
    },
    pastStyleSummary,
    weaknesses: weaknesses.slice(0, 4),
    improvementSuggestions: improvementSuggestions.slice(0, 3),
    accountDecision,
    accountDecisionLabel: ACCOUNT_DECISION_LABELS[accountDecision],
  };
}

export function buildZeroStartPotentialDiagnosis(creator) {
  const fetchedAt = getBeijingNow().label;
  const profile = creator?.onboardingProfile || {};
  const category = profile.occupationCategory || '其他行业';
  const job = String(profile.occupationDetail || creator?.roleTitle || '一线从业者').trim();
  const strengths = Array.isArray(profile.strengths) ? profile.strengths : [];
  const boundaries = profile.boundaries || {};
  const topStrength =
    strengths.find((s) => !s.includes('暂时说不上来')) || '真实一线经验与大白话信任感';

  const boundaryNote = boundaries.canShowFace
    ? '你愿意真人出镜，在小红书天然比纯搬运号信任度高一截'
    : '不露脸同样非常适合起号，采用「第一视角手部/桌面特写 + 清晰干货字卡」即可持续稳定输出';

  return {
    status: 'completed',
    source: 'zero_start_eval',
    fetchedAt,
    rawInput: '',
    xhsUserId: '',
    auntieTitle: '专属内容官 · 0 起号定位分析',
    overallScore: 81,
    scoreAvailable: true,
    headlineVerdict: `全新起步优势明显：切入「${job}」赛道，定位干净更容易打准标签`,
    profileSnapshot: null,
    recentNotesSample: [],
    metrics: null,
    pastStyleSummary: `专属内容官已结合你的基础资料完成评估：你本身从事「${job}」（${category}），自带难被模仿的「${topStrength}」，而且${boundaryNote}。建议先确定清晰的定位和主页四件套再开号发布。`,
    weaknesses: [
      '新手常见误区一：没定好定位就随意起名、发生活照，导致系统标签分散、推荐不稳定',
      '新手常见误区二：容易堆砌专业术语，缺少贴近读者的真实痛点与简洁表达',
      '新手常见误区三：独自选题、写稿、配图耗时较长，很难稳定坚持前 10 篇',
    ],
    improvementSuggestions: [
      '先解锁下方定制的《账号定位与成长蓝图》及开号四件套，确定好方向再注册开号',
      '前 7 篇聚焦「实用避坑 + 简洁干货清单」，快速建立清晰垂直的账号标签',
      '后续每天只需按舒适区边界花 3 分钟交素材，标题、正文、排版由系统协助完成',
    ],
    accountDecision: 'upgrade_existing',
    accountDecisionLabel: '0 起号黄金白纸期 · 先定定位四件套再开号',
  };
}

export async function diagnoseManualXhsInput({
  rawInput = '',
  manualBio = '',
  manualNotesText = '',
  creator,
  llmConfig,
}) {
  const fetchedAt = getBeijingNow().label;
  const noteLines = String(manualNotesText || '')
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
  const recentNotesSample = noteLines.map((line, idx) => ({
    noteId: `manual-${idx + 1}`,
    title: line.slice(0, 40),
    type: 'normal',
    likes: 0,
    collected: 0,
    comments: 0,
    coverUrl: '',
    descSnippet: line.slice(0, 120),
  }));
  const profileSnapshot = {
    nickname: creator?.xhsHandle?.replace(/^@/, '') || creator?.name || '老号博主',
    redId: cleanUserInput(rawInput || creator?.xhsAccountId || ''),
    bio: String(manualBio || '').trim(),
    avatarUrl: '',
    followersText: String(creator?.xhsFollowers || ''),
    likedCount: 0,
    collectedCount: 0,
    ipLocation: '',
  };
  const base = buildDeterministicDiagnosis({
    profileSnapshot,
    recentNotesSample,
    onboardingProfile: creator?.onboardingProfile,
  });
  const llmEnhanced = await enhanceDiagnosisWithLlm({
    profileSnapshot,
    recentNotesSample,
    onboardingProfile: creator?.onboardingProfile,
    llmConfig,
  });
  const merged = llmEnhanced ? { ...base, ...llmEnhanced } : base;
  return {
    status: 'completed',
    source: 'manual_paste',
    fetchedAt,
    rawInput: cleanUserInput(rawInput || creator?.xhsAccountId || ''),
    xhsUserId: '',
    profileSnapshot,
    recentNotesSample,
    ...merged,
    accountDecisionLabel:
      ACCOUNT_DECISION_LABELS[merged.accountDecision] || ACCOUNT_DECISION_LABELS.upgrade_existing,
  };
}

async function enhanceDiagnosisWithLlm({
  profileSnapshot,
  recentNotesSample,
  onboardingProfile,
  llmConfig,
}) {
  if (
    !llmConfig?.enabled ||
    !llmConfig?.enableBlueprintLlm ||
    !(llmConfig?.geminiApiKey || llmConfig?.apiKey)
  ) {
    return null;
  }
  const notesPreview = (recentNotesSample || [])
    .slice(0, 10)
    .map(
      (n, idx) =>
        `${idx + 1}. [${n.type === 'video' ? '视频' : '图文'}] ${n.title}（赞 ${n.likes} / 藏 ${n.collected} / 评 ${n.comments}）`
    )
    .join('\n');

  const raw = await callChatCompletion(llmConfig, {
    systemPrompt:
      '你是「资深小红书内容运营顾问」。说话专业清爽、直击重点又真诚克制，严禁官话套话或「老阿姨」等油腻口吻。请严格只输出一个 JSON 对象，不要包含 markdown 或多余说明。字段：headlineVerdict (string, 25-42字核心结论), pastStyleSummary (string, 70-120字现状客观分析), weaknesses (string[], 3条具体问题), improvementSuggestions (string[], 3条可落地建议), accountDecision ("upgrade_existing"|"pivot_existing"|"recommend_new")。',
    userPrompt: `博主现实职业：${onboardingProfile?.occupationCategory || ''} - ${onboardingProfile?.occupationDetail || ''}
博主自选亮点：${(onboardingProfile?.strengths || []).join('、') || '暂无'}
拍摄底线：露脸=${onboardingProfile?.boundaries?.canShowFace ? '可' : '不可'}，出声=${onboardingProfile?.boundaries?.canRecordVoice ? '可' : '不可'}，拍工作现场=${onboardingProfile?.boundaries?.canShootWorkplace ? '可' : '不可'}
小红书主页资料：昵称=${profileSnapshot.nickname || '未知'}，小红书号=${profileSnapshot.redId || '未知'}，粉丝=${profileSnapshot.followersText || '未知'}，获赞=${profileSnapshot.likedCount || 0}，收藏=${profileSnapshot.collectedCount || 0}，简介=${profileSnapshot.bio || '空'}
近期公开笔记：
${notesPreview || '（暂无公开笔记）'}`,
    temperature: 0.4,
    timeoutMs: 22_000,
  });

  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed !== 'object') return null;
  const decision = ACCOUNT_DECISION_LABELS[parsed.accountDecision]
    ? parsed.accountDecision
    : 'upgrade_existing';
  return {
    ...(typeof parsed.headlineVerdict === 'string' && parsed.headlineVerdict.trim()
      ? { headlineVerdict: parsed.headlineVerdict.trim() }
      : {}),
    ...(typeof parsed.pastStyleSummary === 'string' && parsed.pastStyleSummary.trim()
      ? { pastStyleSummary: parsed.pastStyleSummary.trim() }
      : {}),
    ...(Array.isArray(parsed.weaknesses) && parsed.weaknesses.length > 0
      ? { weaknesses: parsed.weaknesses.map((s) => String(s).trim()).filter(Boolean).slice(0, 4) }
      : {}),
    ...(Array.isArray(parsed.improvementSuggestions) && parsed.improvementSuggestions.length > 0
      ? {
          improvementSuggestions: parsed.improvementSuggestions
            .map((s) => String(s).trim())
            .filter(Boolean)
            .slice(0, 4),
        }
      : {}),
    accountDecision: decision,
    accountDecisionLabel: ACCOUNT_DECISION_LABELS[decision],
  };
}

export async function fetchAndDiagnoseXhsAccount({
  rawInput,
  creator,
  db = null,
  integrationConfig,
  llmConfig,
  forceRefresh = false,
  skipProfileIfCached = false,
  maxPages = 1,
}) {
  const fetchedAt = getBeijingNow().label;
  const cleaned = cleanUserInput(rawInput || creator?.xhsAccountId || '');
  const token = String(
    integrationConfig?.justOneApiToken || process.env.JUSTONEAPI_TOKEN || ''
  ).trim();
  const baseUrl = String(
    integrationConfig?.justOneApiBaseUrl ||
      process.env.JUSTONEAPI_BASE_URL ||
      'https://api.justoneapi.com'
  ).replace(/\/+$/, '');

  const jobLabel = String(
    creator?.onboardingProfile?.occupationDetail || creator?.roleTitle || '本职赛道'
  )
    .split('·')[0]
    .trim();

  if (!cleaned) {
    return {
      status: 'not_found',
      fetchedAt,
      rawInput: '',
      xhsUserId: '',
      overallScore: 0,
      scoreAvailable: false,
      headlineVerdict: `已结合你的「${jobLabel}」专长生成起号诊断`,
      profileSnapshot: null,
      recentNotesSample: [],
      pastStyleSummary: '尚未填写小红书号或主页链接，已先根据你的职业背景与拍摄偏好为你定制起步建议。',
      weaknesses: ['暂未读取到公开主页，新访客难以在 3 秒内看清你的领域标签'],
      improvementSuggestions: ['先按定制四件套打磨昵称与 4 行简介，前 7 篇集中发布垂直实拍即可快速打标'],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }

  // Unified cache lookup: Tier 1 static corpus + Tier 1.5 external T+1 disk cache + Tier 2 DB cache
  const batchEnabled = isJustOneBatchEnabled(integrationConfig);
  if (forceRefresh && !batchEnabled) {
    reloadExternalXhsCache();
  }
  const preHit = findCachedXhsAccount({
    rawInput: cleaned,
    creator,
    db,
    includeDynamicCache: !forceRefresh || !batchEnabled,
  });
  if (preHit.hit) {
    recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'account-cache', query: cleaned });
    if (preHit.isNegativeEmpty) {
      return {
        status: 'not_found',
        source: 'xhs_negative_cache',
        fetchedAt: preHit.cachedAt || fetchedAt,
        rawInput: cleaned,
        xhsUserId: preHit.xhsUserId || '',
        overallScore: 0,
        scoreAvailable: false,
        headlineVerdict: `暂未检索到公开历史笔记（缓存中），已按你的「${jobLabel}」底牌生成起步诊断`,
        profileSnapshot: preHit.profileSnapshot || null,
        recentNotesSample: [],
        pastStyleSummary: `该账号近期暂未读取到公开笔记（${preHit.negativeReason || '新号或私密'}），24 小时内避免重复查询额度。`,
        weaknesses: ['暂未读取到公开历史笔记，建议检查主页公开状态并尽快完善 4 行定位简介'],
        improvementSuggestions: ['确认小红书主页未开启隐私隐藏，或直接按定制四件套打磨主页并开始日更'],
        accountDecision: 'upgrade_existing',
        accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
      };
    }
    if (db && preHit.source === 'xhs_notes_cache') {
      saveCachedXhsAccount(db, {
        rawInput: cleaned,
        xhsUserId: preHit.xhsUserId,
        profileSnapshot: preHit.profileSnapshot,
        recentNotesSample: preHit.recentNotesSample,
        source: preHit.source,
        fetchedAt: preHit.cachedAt,
      });
    }
    return buildDiagnosisFromCachedAccount({
      cached: preHit,
      rawInput: cleaned,
      creator,
    });
  }

  if (!batchEnabled) {
    return {
      status: 'pending_t1',
      source: 'pending_t1',
      fetchedAt,
      rawInput: cleaned,
      xhsUserId: '',
      overallScore: 0,
      scoreAvailable: false,
      headlineVerdict: '今日刚加入的新账号，主页与历史笔记数据将在明天（T+1）准备好',
      profileSnapshot: {
        nickname: creator?.xhsHandle?.replace(/^@/, '') || creator?.name || '',
        redId: cleaned,
        bio: '',
        avatarUrl: '',
        followersText: '',
        likedCount: 0,
        collectedCount: 0,
        ipLocation: '',
      },
      recentNotesSample: [],
      pastStyleSummary:
        '今日刚加进来的博主第二天（T+1）才能看到同步好的主页与历史笔记数据，今天可以先参考已缓存的对标账号与赛道爆款正常推进。',
      weaknesses: ['账号数据将在次日（T+1）自动同步完成，暂不影响先按赛道方向准备内容'],
      improvementSuggestions: ['明天可回来查看同步好的主页分析与历史笔记，今天先完成选题与素材准备即可'],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }

  if (!token && !customXhsDataProvider) {
    return {
      status: 'pending_token',
      fetchedAt,
      rawInput: cleaned,
      xhsUserId: '',
      overallScore: 0,
      scoreAvailable: false,
      headlineVerdict: `暂未读取到公开主页笔记，已先按你的「${jobLabel}」底牌生成起步诊断`,
      profileSnapshot: {
        nickname: creator?.xhsHandle?.replace(/^@/, '') || creator?.name || '',
        redId: cleaned,
        bio: '',
        avatarUrl: '',
        followersText: '',
        likedCount: 0,
        collectedCount: 0,
        ipLocation: '',
      },
      recentNotesSample: [],
      pastStyleSummary: `当前链接暂未返回公开历史动态，我们已先结合你的「${jobLabel}」背景与拍摄偏好给出专属起步方向，解锁下方蓝图即可直接按步骤起号。`,
      weaknesses: ['主页暂未读取到公开垂直笔记，新访客难以在 3 秒内识别你的领域定位'],
      improvementSuggestions: ['按定制四件套完善昵称与 4 行简介，连续发布 7 篇垂直实拍建立精准人群标签'],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }

  const dedupKey = `acct:${normalizeCacheKey(cleaned)}:${forceRefresh ? 'r' : 'c'}`;
  return withInFlightDedup(dedupKey, db, async () => {
    try {
      let xhsUserId = extractProfileIdFromText(cleaned);
      let searchHit = null;

      // 1. Resolve short share link (xhslink.com): FREE HTTP 302 first, paid API only on fallback!
      const shortUrl = extractFirstUrl(cleaned, /https?:\/\/xhslink\.com\/[^\s]+/i);
      if (!xhsUserId && shortUrl) {
        let redirectUrl = await resolveShortUrlFree(shortUrl, db);
        if (!redirectUrl) {
          const transferData = await callJustOneGet(
            baseUrl,
            token,
            '/api/xiaohongshu/share-url-transfer/v1',
            { shareUrl: shortUrl },
            20_000,
            db
          );
          redirectUrl = String(transferData?.redirect_url || transferData?.url || '').trim();
        }
        xhsUserId = extractProfileIdFromText(redirectUrl);
        if (!xhsUserId) {
          const noteId = extractNoteIdFromText(redirectUrl);
          if (noteId) {
            const noteDetail = await fetchJustOneNoteDetailPayload({
              baseUrl,
              token,
              noteId,
              timeoutMs: 20_000,
              db,
            }).catch(() => null);
            const unwrapped = unwrapRawNoteDetail(noteDetail);
            const author =
              unwrapped?.user ||
              noteDetail?.user ||
              noteDetail?.note_list?.[0]?.user ||
              noteDetail?.items?.[0]?.note_card?.user ||
              null;
            xhsUserId = String(author?.userid || author?.user_id || author?.id || '').trim();
          }
        }
      }

      // 2. If user pasted a direct note URL instead of a profile URL
      if (!xhsUserId) {
        const directNoteId = extractNoteIdFromText(cleaned);
        if (directNoteId) {
          const noteDetail = await fetchJustOneNoteDetailPayload({
            baseUrl,
            token,
            noteId: directNoteId,
            timeoutMs: 20_000,
            db,
          }).catch(() => null);
          const unwrapped = unwrapRawNoteDetail(noteDetail);
          const author =
            unwrapped?.user ||
            noteDetail?.user ||
            noteDetail?.note_list?.[0]?.user ||
            noteDetail?.items?.[0]?.note_card?.user ||
            null;
          xhsUserId = String(author?.userid || author?.user_id || author?.id || '').trim();
        }
      }

      // 3. Search by Red ID or nickname
      if (!xhsUserId) {
        const keyword = cleaned.replace(/^@/, '').replace(/https?:\/\/\S+/g, '').trim() || cleaned;
        const searchData = await callJustOneGet(
          baseUrl,
          token,
          '/api/xiaohongshu/search-user/v2',
          { keyword, page: 1 },
          20_000,
          db
        );
        const users = Array.isArray(searchData?.users)
          ? searchData.users
          : Array.isArray(searchData?.items)
            ? searchData.items
            : [];
        const lowerKw = keyword.toLowerCase();
        searchHit =
          users.find((u) => String(u?.red_id || '').trim().toLowerCase() === lowerKw) ||
          users.find((u) => String(u?.desc || '').toLowerCase().includes(lowerKw)) ||
          users.find((u) => String(u?.name || '').trim().toLowerCase() === lowerKw) ||
          users[0] ||
          null;
        xhsUserId = String(searchHit?.id || searchHit?.userid || searchHit?.user_id || '').trim();
      }

      if (!xhsUserId) {
        if (db) {
          saveCachedXhsAccount(db, {
            rawInput: cleaned,
            allowEmptyNegative: true,
            negativeReason: '未检索到公开主页',
            source: 'justoneapi',
            fetchedAt,
          });
        }
        return {
          status: 'not_found',
          fetchedAt,
          rawInput: cleaned,
          xhsUserId: '',
          overallScore: 0,
          scoreAvailable: false,
          headlineVerdict: `暂未检索到公开主页，已按你的「${jobLabel}」底牌生成起步诊断`,
          profileSnapshot: null,
          recentNotesSample: [],
          pastStyleSummary: `未在公开主页检索到「${cleaned}」（可能为新号或开启了隐私保护），我们已先根据你的「${jobLabel}」专长与拍摄习惯整理好起号建议。`,
          weaknesses: ['暂未读取到公开历史笔记，建议检查主页公开状态并尽快完善 4 行定位简介'],
          improvementSuggestions: ['确认小红书主页未开启隐私隐藏，或直接按下方定制四件套打磨主页并开始日更'],
          accountDecision: 'upgrade_existing',
          accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
        };
      }

      // Re-check Tier 1 & Tier 2 cache right after xhsUserId is resolved from share links
      const resolvedHit = findCachedXhsAccount({
        xhsUserId,
        rawInput: cleaned,
        db,
        includeDynamicCache: !forceRefresh,
      });
      if (resolvedHit.hit && !resolvedHit.isNegativeEmpty) {
        recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'account-cache-resolved', query: xhsUserId });
        if (db && resolvedHit.source === 'xhs_notes_cache') {
          saveCachedXhsAccount(db, {
            rawInput: cleaned,
            xhsUserId: resolvedHit.xhsUserId || xhsUserId,
            profileSnapshot: resolvedHit.profileSnapshot,
            recentNotesSample: resolvedHit.recentNotesSample,
            source: resolvedHit.source,
            fetchedAt: resolvedHit.cachedAt,
          });
        }
        return buildDiagnosisFromCachedAccount({
          cached: resolvedHit,
          rawInput: cleaned,
          creator,
        });
      }

      // 4. Fetch User Profile (skip when caller already has a cached profileSnapshot!)
      const existingProfile =
        (resolvedHit.hit && resolvedHit.profileSnapshot) ||
        (creator?.xhsDiagnosis?.xhsUserId === xhsUserId ? creator?.xhsDiagnosis?.profileSnapshot : null) ||
        null;
      let userData = null;
      if (!(skipProfileIfCached && existingProfile && existingProfile.nickname)) {
        try {
          userData = await callJustOneGet(
            baseUrl,
            token,
            '/api/xiaohongshu/get-user/v3',
            { userId: xhsUserId },
            20_000,
            db
          );
        } catch (err) {
          if (shouldFallbackEndpointError(err)) {
            userData = await callJustOneGet(
              baseUrl,
              token,
              '/api/xiaohongshu/get-user/v4',
              { userId: xhsUserId },
              20_000,
              db
            ).catch(() => null);
          }
        }
      }

      // 5. Fetch Recent Notes (smart v4 -> v2 fallback, optional up to maxPages pagination)
      const safeMaxPages = Math.max(1, Math.min(3, Number(maxPages) || 1));
      const cutoff30dSec = Math.floor(Date.now() / 1000) - 30 * 86400;
      const collectedRawNotes = [];
      let cursor = '';
      for (let pageIdx = 0; pageIdx < safeMaxPages; pageIdx += 1) {
        const params = { userId: xhsUserId, ...(cursor ? { lastCursor: cursor } : {}) };
        let notesData = null;
        try {
          notesData = await callJustOneGet(
            baseUrl,
            token,
            '/api/xiaohongshu/get-user-note-list/v4',
            params,
            20_000,
            db
          );
        } catch (err) {
          if (shouldFallbackEndpointError(err)) {
            notesData = await callJustOneGet(
              baseUrl,
              token,
              '/api/xiaohongshu/get-user-note-list/v2',
              params,
              20_000,
              db
            ).catch(() => null);
          }
        }
        const pageNotes = Array.isArray(notesData?.notes)
          ? notesData.notes
          : Array.isArray(notesData?.data?.notes)
            ? notesData.data.notes
            : [];
        if (pageNotes.length === 0) break;
        collectedRawNotes.push(...pageNotes);
        const nextCursor = String(notesData?.cursor || notesData?.lastCursor || notesData?.data?.cursor || '').trim();
        const hasMore = notesData?.has_more !== false && notesData?.data?.has_more !== false;
        const pageTimes = pageNotes
          .map((n) => normalizeNoteItem(n)?.createTime || 0)
          .filter((t) => t > 0);
        const oldestOnPage = pageTimes.length > 0 ? Math.min(...pageTimes) : 0;
        if (!hasMore || !nextCursor || (oldestOnPage > 0 && oldestOnPage < cutoff30dSec)) {
          break;
        }
        cursor = nextCursor;
      }

      const recentNotesSample = collectedRawNotes
        .slice(0, 30)
        .map(normalizeNoteItem)
        .filter(Boolean);

      if (recentNotesSample.length > 0) {
        await mirrorNotesCovers(recentNotesSample);
      }

      const nickname = String(
        userData?.nickname ||
          userData?.name ||
          userData?.share_info?.title ||
          existingProfile?.nickname ||
          searchHit?.name ||
          creator?.name ||
          ''
      ).trim();
      const redId = String(
        userData?.red_id ||
          existingProfile?.redId ||
          searchHit?.red_id ||
          (!/https?:\/\//i.test(cleaned) ? cleaned : '') ||
          ''
      ).trim();
      const bio = String(
        userData?.desc ||
          userData?.user_desc_info?.desc ||
          userData?.share_info?.content ||
          existingProfile?.bio ||
          ''
      ).trim();
      const avatarUrl = String(
        userData?.images || userData?.imageb || existingProfile?.avatarUrl || searchHit?.image || ''
      ).trim();
      const followersRaw =
        userData?.fans ?? userData?.follower_count ?? searchHit?.sub_title ?? existingProfile?.followersText ?? '';
      const followersText =
        typeof followersRaw === 'number'
          ? `${followersRaw}`
          : String(followersRaw || '').replace(/^粉丝\s*/, '').trim();

      const profileSnapshot = {
        nickname,
        redId,
        bio,
        avatarUrl,
        followersText,
        likedCount: normalizeNumber(userData?.liked ?? userData?.liked_count ?? existingProfile?.likedCount ?? 0),
        collectedCount: normalizeNumber(
          userData?.collected ?? userData?.collected_count ?? existingProfile?.collectedCount ?? 0
        ),
        ipLocation: String(userData?.ip_location || userData?.location || existingProfile?.ipLocation || '').trim(),
        officialVerify: String(userData?.red_official_verify_content || existingProfile?.officialVerify || '').trim(),
      };

      const base = buildDeterministicDiagnosis({
        profileSnapshot,
        recentNotesSample,
        onboardingProfile: creator?.onboardingProfile,
      });
      const llmEnhanced = await enhanceDiagnosisWithLlm({
        profileSnapshot,
        recentNotesSample,
        onboardingProfile: creator?.onboardingProfile,
        llmConfig,
      });
      const merged = llmEnhanced ? { ...base, ...llmEnhanced } : base;

      let finalRecentNotes = recentNotesSample;
      if (db) {
        if (recentNotesSample.length > 0) {
          const savedEntry = saveCachedXhsAccount(db, {
            rawInput: cleaned,
            xhsUserId,
            profileSnapshot,
            recentNotesSample,
            source: 'justoneapi',
            fetchedAt,
          });
          if (
            savedEntry &&
            Array.isArray(savedEntry.recentNotesSample) &&
            savedEntry.recentNotesSample.length > 0
          ) {
            finalRecentNotes = savedEntry.recentNotesSample;
          }
        } else {
          const savedEntry = saveCachedXhsAccount(db, {
            rawInput: cleaned,
            xhsUserId,
            profileSnapshot,
            recentNotesSample: [],
            allowEmptyNegative: true,
            negativeReason: '公开主页暂无历史笔记',
            source: 'justoneapi',
            fetchedAt,
          });
          if (
            savedEntry &&
            Array.isArray(savedEntry.recentNotesSample) &&
            savedEntry.recentNotesSample.length > 0
          ) {
            finalRecentNotes = savedEntry.recentNotesSample;
          }
        }
      }

      return {
        status: 'completed',
        source: 'justoneapi',
        fetchedAt,
        rawInput: cleaned,
        xhsUserId,
        profileSnapshot,
        recentNotesSample: finalRecentNotes,
        ...merged,
        accountDecisionLabel:
          ACCOUNT_DECISION_LABELS[merged.accountDecision] || ACCOUNT_DECISION_LABELS.upgrade_existing,
      };
    } catch (err) {
      return {
        status: 'failed',
        fetchedAt,
        rawInput: cleaned,
        xhsUserId: '',
        overallScore: 0,
        scoreAvailable: false,
        headlineVerdict: `暂未读取到公开主页数据，已先按你的「${jobLabel}」底牌出诊断`,
        error: String(err?.message || '抓取异常'),
        profileSnapshot: null,
        recentNotesSample: [],
        pastStyleSummary: `当前主页公开信息读取较慢，已先结合你的「${jobLabel}」专长与拍摄习惯生成定制起步建议，不影响继续解锁你的起号蓝图。`,
        weaknesses: ['暂未读取到历史笔记数据，建议先聚焦 4 行简介与前 7 篇垂直实拍立住人设'],
        improvementSuggestions: ['可在后台点击「重新抓取历史笔记」复查，或直接按定制蓝图开启第 1 天任务'],
        accountDecision: 'upgrade_existing',
        accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
      };
    }
  });
}

function normalizeTextForCompare(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}_]+/gu, '')
    .trim();
}

function titlesLikelyMatch(expectedTitle, observedTitle) {
  const a = normalizeTextForCompare(expectedTitle);
  const b = normalizeTextForCompare(observedTitle);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 6 && b.includes(a.slice(0, 6))) return true;
  if (b.length >= 6 && a.includes(b.slice(0, 6))) return true;
  // Character bigram Jaccard similarity >= 0.55
  if (a.length < 4 || b.length < 4) return false;
  const setA = new Set();
  const setB = new Set();
  for (let i = 0; i < a.length - 1; i += 1) setA.add(a.slice(i, i + 2));
  for (let i = 0; i < b.length - 1; i += 1) setB.add(b.slice(i, i + 2));
  let inter = 0;
  for (const bg of setA) {
    if (setB.has(bg)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 && inter / union >= 0.55;
}

/**
 * v2.4.0 小红书主页巡检服务：
 * 1) 昵称/简介变动次日软性流量波动提醒（不惩罚不锁死）；
 * 2) 自动比对近期公开笔记核销已下发待发笔记（通道 A），核销后立即从素材库弹出下一篇草稿。
 */
export async function inspectCreatorXhsProfileAndPosts({
  creator,
  org = null,
  db,
  integrationConfig = null,
  mockProfileData = null,
}) {
  if (!creator || !db) {
    return {
      ok: false,
      driftDetected: false,
      autoPublishedPost: null,
      nextGeneratedPost: null,
      materialPoolCount: 0,
    };
  }
  if (creator.entryType === 'org' && creator.orgAdmissionStatus === 'pending_approval') {
    return {
      ok: false,
      skipped: 'pending_org_approval',
      driftDetected: false,
      autoPublishedPost: null,
      nextGeneratedPost: null,
      materialPoolCount: 0,
    };
  }

  let profileSnapshot = null;
  let recentNotesSample = [];
  let source = 'none';

  if (mockProfileData && typeof mockProfileData === 'object') {
    profileSnapshot = mockProfileData.profileSnapshot || null;
    recentNotesSample = Array.isArray(mockProfileData.recentNotesSample)
      ? mockProfileData.recentNotesSample
      : [];
    source = 'mock';
  } else if (creator.xhsAccountId) {
    const effectiveCfg = integrationConfig || db.integrationConfig;
    if (!isJustOneBatchEnabled(effectiveCfg)) {
      reloadExternalXhsCache();
      const cachedHit = findCachedXhsAccount({
        rawInput: creator.xhsAccountId,
        creator,
        db,
        includeDynamicCache: true,
      });
      if (cachedHit.hit && !cachedHit.isNegativeEmpty) {
        profileSnapshot = cachedHit.profileSnapshot || null;
        recentNotesSample = Array.isArray(cachedHit.archivedNotes)
          ? cachedHit.archivedNotes
          : Array.isArray(cachedHit.recentNotesSample)
            ? cachedHit.recentNotesSample
            : [];
        source = cachedHit.source || 'external_xhs_cache';
      } else {
        source = 'pending_t1';
      }
    } else {
      const cachedHit = findCachedXhsAccount({
        rawInput: creator.xhsAccountId,
        creator,
        db,
        includeDynamicCache: true,
      });
      const isVeryFresh =
        cachedHit.hit &&
        cachedHit.lastSyncedMs > 0 &&
        Date.now() - cachedHit.lastSyncedMs < FORCE_REFRESH_COOLDOWN_MS;
      const diag = await fetchAndDiagnoseXhsAccount({
        rawInput: creator.xhsAccountId,
        creator,
        db,
        integrationConfig: effectiveCfg,
        llmConfig: null,
        forceRefresh: !isVeryFresh,
        skipProfileIfCached: Boolean(cachedHit.hit && cachedHit.profileSnapshot?.nickname),
      });
      if (diag?.status === 'completed') {
        profileSnapshot = diag.profileSnapshot || null;
        recentNotesSample = Array.isArray(diag.recentNotesSample) ? diag.recentNotesSample : [];
        source = diag.source || 'justoneapi';
      }
    }
  }

  const nowIso = new Date().toISOString();
  const nowLabel = getBeijingNow().label;
  let driftDetected = false;

  // 1) Check nickname / bio drift against expected baseline
  const expectedNickname = String(
    creator.accountPlan?.expectedNickname ||
      creator.accountPlan?.starterKit?.suggestedNicknames?.[0] ||
      ''
  ).trim();
  const expectedBio = String(
    creator.accountPlan?.expectedBio ||
      (Array.isArray(creator.accountPlan?.starterKit?.bioLines)
        ? creator.accountPlan.starterKit.bioLines.join('\n')
        : '')
  ).trim();

  if (profileSnapshot && (expectedNickname || expectedBio)) {
    const observedNickname = String(profileSnapshot.nickname || '').trim();
    const observedBio = String(profileSnapshot.bio || '').trim();
    const changedFields = [];
    if (
      expectedNickname &&
      observedNickname &&
      normalizeTextForCompare(observedNickname) !== normalizeTextForCompare(expectedNickname)
    ) {
      changedFields.push('nickname');
    }
    if (
      expectedBio &&
      observedBio &&
      normalizeTextForCompare(observedBio) !== normalizeTextForCompare(expectedBio)
    ) {
      changedFields.push('bio');
    }

    if (changedFields.length > 0) {
      const sig = `${observedNickname}|${observedBio.slice(0, 60)}`;
      if (creator.dismissedDriftSignature !== sig) {
        driftDetected = true;
        creator.profileDriftAlert = {
          detectedAt: nowIso,
          detectedLabel: nowLabel,
          changedFields,
          currentNickname: observedNickname,
          expectedNickname,
          signature: sig,
          message:
            '检测到你近期调整了小红书昵称或简介～温馨提醒：起号期改动主页信息容易让算法重新识别账号标签，短期可能引起自然流量波动哦。如需调整定位，每月可在小程序免费申请一次官方精修。',
        };
      }
    }
  }

  // 2) Auto-verify published Xiaohongshu note (Channel A)
  let autoPublishedPost = null;
  let nextGeneratedPost = null;
  const activePost = (db.xhsPosts || []).find(
    (p) =>
      p.creatorId === creator.id &&
      (p.publishStatus === 'ready' || p.publishStatus === 'claimed')
  );
  if (activePost && recentNotesSample.length > 0) {
    const matchedNote = recentNotesSample.find((n) =>
      titlesLikelyMatch(activePost.title, n?.title || '')
    );
    if (matchedNote) {
      activePost.publishStatus = 'monitored_published';
      activePost.monitoredPublishedAt = nowLabel;
      activePost.publishedAt = nowIso;
      if (matchedNote.noteId) {
        activePost.publishedNoteUrl = `https://www.xiaohongshu.com/explore/${matchedNote.noteId}`;
      }
      activePost.verifiedBy = 'justoneapi_auto';
      activePost.updatedAt = nowLabel;
      autoPublishedPost = activePost;

      const nextRes = await maybeGenerateNextPostFromMaterialPool({
        creator,
        org,
        db,
      });
      if (nextRes.generated && nextRes.post) {
        nextGeneratedPost = nextRes.post;
      }
    }
  }

  creator.lastXhsInspectedAt = nowLabel;
  const poolStats = getCreatorMaterialPoolStats(creator.id, db);
  return {
    ok: true,
    source,
    driftDetected,
    profileDriftAlert: creator.profileDriftAlert || null,
    autoPublishedPost,
    nextGeneratedPost,
    materialPoolCount: poolStats.materialPoolCount,
  };
}

function getJustOneCredentials(integrationConfig) {
  const token = String(
    integrationConfig?.justOneApiToken || process.env.JUSTONEAPI_TOKEN || ''
  ).trim();
  const baseUrl = String(
    integrationConfig?.justOneApiBaseUrl ||
      process.env.JUSTONEAPI_BASE_URL ||
      'https://api.justoneapi.com'
  ).replace(/\/+$/, '');
  return { token, baseUrl };
}

function normalizeCommentItem(c, idx = 0) {
  if (!c || typeof c !== 'object') return null;
  const content = String(c.content || c.text || c.comment || '').replace(/\s+/g, ' ').trim();
  if (!content) return null;
  return {
    commentId: String(c.id || c.comment_id || `cmt-${idx + 1}`).trim(),
    content: content.slice(0, 260),
    likes: normalizeNumber(c.like_count ?? c.likes ?? c.liked_count ?? 0),
    authorNickname: String(c.user_info?.nickname || c.nickname || c.user?.nickname || '').trim(),
    createTime: String(c.create_time || c.time || '').trim(),
  };
}

/**
 * v3.1.0 抓单篇高互动笔记精选评论（v2 -> v1 降级，异常绝不抛出）
 */
export async function fetchNoteComments({ noteId, integrationConfig, limit = 25, db = null } = {}) {
  const cleanId = String(noteId || '').trim();
  if (!cleanId) return { ok: false, source: 'none', items: [], error: '缺少 noteId' };
  const localNote = findLocalNoteById(cleanId);
  if (localNote && Array.isArray(localNote.topComments) && localNote.topComments.length > 0) {
    recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'comment-local', query: cleanId });
    return {
      ok: true,
      source: 'local_knowledge_corpus',
      items: localNote.topComments.slice(0, Math.max(1, Math.min(50, Number(limit) || 25))),
    };
  }
  const extNote = findExternalCachedNoteById(cleanId);
  if (extNote && Array.isArray(extNote.topComments) && extNote.topComments.length > 0) {
    recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'comment-external', query: cleanId });
    return {
      ok: true,
      source: 'external_xhs_cache',
      items: extNote.topComments.slice(0, Math.max(1, Math.min(50, Number(limit) || 25))),
    };
  }
  // Check db.xhsAccountCache for already-persisted comments on this noteId
  if (db?.xhsAccountCache && typeof db.xhsAccountCache === 'object') {
    for (const entry of Object.values(db.xhsAccountCache)) {
      const pool = Array.isArray(entry?.archivedNotes) && entry.archivedNotes.length > 0
        ? entry.archivedNotes
        : entry?.recentNotesSample || [];
      const found = pool.find((n) => String(n?.noteId || '') === cleanId);
      if (found && Array.isArray(found.topComments) && found.topComments.length > 0) {
        recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'comment-cache', query: cleanId });
        return {
          ok: true,
          source: 'xhs_notes_cache',
          items: found.topComments.slice(0, Math.max(1, Math.min(50, Number(limit) || 25))),
        };
      }
    }
  }
  if (!isJustOneBatchEnabled(integrationConfig)) {
    return {
      ok: false,
      pendingT1: true,
      source: 'pending_t1',
      items: [],
      error: '批量抓取已暂停，等待 T+1 本地缓存同步',
    };
  }
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  if (!token && !customXhsDataProvider) {
    return { ok: false, source: 'no_token', items: [], error: '未配置 JustOneAPI Token，可改用手动粘贴评论' };
  }
  return withInFlightDedup(`cmt:${cleanId}`, db, async () => {
    try {
      let data = null;
      try {
        data = await callJustOneGet(
          baseUrl,
          token,
          '/api/xiaohongshu/get-note-comment/v2',
          { noteId: cleanId },
          20_000,
          db
        );
      } catch (err) {
        if (shouldFallbackEndpointError(err)) {
          data = await callJustOneGet(
            baseUrl,
            token,
            '/api/xiaohongshu/get-note-comment/v1',
            { noteId: cleanId },
            20_000,
            db
          );
        } else {
          throw err;
        }
      }
      const rawList = Array.isArray(data?.comments)
        ? data.comments
        : Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.data?.comments)
            ? data.data.comments
            : [];
      const items = rawList
        .map(normalizeCommentItem)
        .filter(Boolean)
        .sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0))
        .slice(0, Math.max(1, Math.min(50, Number(limit) || 25)));
      return { ok: true, source: 'justoneapi', items };
    } catch (err) {
      return {
        ok: false,
        source: 'error',
        items: [],
        error: String(err?.message || '抓取评论失败'),
      };
    }
  });
}

/**
 * v3.1.0 内生选题专用：拉取博主近期笔记，仅对 Top K 高互动笔记抓评论以控额
 */
export async function fetchCreatorNotesWithTopComments({
  creator,
  db = null,
  integrationConfig,
  topCommentNotes = 3,
  forceRefresh = false,
} = {}) {
  const maxTop = Math.max(1, Math.min(5, Number(topCommentNotes) || 3));
  const batchEnabled = isJustOneBatchEnabled(integrationConfig);
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  let notes = [];
  let source = 'diagnosis_cache';
  let error = '';
  let cachedEntry = null;

  // Tier 0: Isolated external T+1 disk cache (takes precedence over stale static corpus)
  if (!forceRefresh || !batchEnabled) {
    const extHit = findExternalCachedAccount({
      rawInput: creator?.xhsAccountId,
      xhsUserId: creator?.xhsDiagnosis?.xhsUserId,
      creator,
    });
    if (extHit.hit && Array.isArray(extHit.archivedNotes) && extHit.archivedNotes.length > 0) {
      notes = extHit.archivedNotes
        .map((n) => ({
          ...normalizeNoteItem(n),
          ...(Array.isArray(n?.topComments) && n.topComments.length > 0
            ? { topComments: n.topComments }
            : {}),
        }))
        .filter(Boolean);
      source = 'external_xhs_cache';
    }
  }

  // Tier 1: Static knowledge corpus
  if (notes.length === 0) {
    const localRes = getLocalCreatorNotesWithTopComments(creator, maxTop);
    if (localRes && localRes.notes.length > 0) {
      return localRes;
    }
  }

  // Tier 2 cache check BEFORE hitting JustOneAPI search-user / get-user-note-list
  if (notes.length === 0 && !forceRefresh) {
    const cachedHit = findCachedXhsAccount({
      rawInput: creator?.xhsAccountId,
      xhsUserId: creator?.xhsDiagnosis?.xhsUserId,
      creator,
      db,
      includeDynamicCache: true,
    });
    if (cachedHit.hit && Array.isArray(cachedHit.recentNotesSample) && cachedHit.recentNotesSample.length > 0) {
      notes = cachedHit.recentNotesSample.map((n) => ({
        ...normalizeNoteItem(n),
        ...(Array.isArray(n?.topComments) && n.topComments.length > 0
          ? { topComments: n.topComments }
          : {}),
      })).filter(Boolean);
      source =
        cachedHit.source === 'local_knowledge_corpus'
          ? 'local_knowledge_corpus'
          : cachedHit.source === 'external_xhs_cache'
            ? 'external_xhs_cache'
            : 'xhs_notes_cache';
      cachedEntry = cachedHit.cacheEntry || null;
    }
  }

  if (notes.length === 0 && token && creator?.xhsAccountId && batchEnabled) {
    try {
      let userId =
        String(creator.xhsDiagnosis?.xhsUserId || '').trim() ||
        extractProfileIdFromText(cleanUserInput(creator.xhsAccountId));
      if (!userId) {
        const kw = cleanUserInput(creator.xhsAccountId).replace(/^@/, '').trim();
        if (kw) {
          const searchData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-user/v2', {
            keyword: kw,
            page: 1,
          }).catch(() => null);
          const users = Array.isArray(searchData?.users)
            ? searchData.users
            : Array.isArray(searchData?.items)
              ? searchData.items
              : [];
          const hit =
            users.find((u) => String(u?.red_id || '').toLowerCase() === kw.toLowerCase()) ||
            users[0] ||
            null;
          userId = String(hit?.id || hit?.userid || hit?.user_id || '').trim();
        }
      }
      if (userId) {
        let notesData = null;
        try {
          notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v4', {
            userId,
          });
        } catch {
          notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v2', {
            userId,
          }).catch(() => null);
        }
        const rawNotes = Array.isArray(notesData?.notes)
          ? notesData.notes
          : Array.isArray(notesData?.data?.notes)
            ? notesData.data.notes
            : [];
        notes = rawNotes.slice(0, 15).map(normalizeNoteItem).filter(Boolean);
        source = 'justoneapi';
        if (db && notes.length > 0) {
          cachedEntry = saveCachedXhsAccount(db, {
            rawInput: creator.xhsAccountId,
            xhsUserId: userId,
            profileSnapshot: creator?.xhsDiagnosis?.profileSnapshot || null,
            recentNotesSample: notes,
            source: 'justoneapi',
          });
        }
      }
    } catch (err) {
      error = String(err?.message || '拉取主页笔记失败');
    }
  }

  if (notes.length === 0 && Array.isArray(creator?.xhsDiagnosis?.recentNotesSample)) {
    notes = creator.xhsDiagnosis.recentNotesSample.map(normalizeNoteItem).filter(Boolean);
    source = notes.length > 0 ? 'xhs_notes_cache' : source;
  }

  if (notes.length === 0) {
    if (!batchEnabled) {
      return {
        ok: false,
        pendingT1: true,
        source: 'pending_t1',
        notes: [],
        error: '今日刚加进来的博主暂未入库，预计明天（T+1）准备好数据',
      };
    }
    return {
      ok: false,
      source: token ? 'empty' : 'no_token',
      notes: [],
      error: error || (token ? '未获取到该博主近期公开笔记' : '未配置 JustOneAPI Token，可改用手动粘贴笔记/评论'),
    };
  }

  const ranked = [...notes]
    .map((n) => ({
      ...n,
      engagementScore:
        Number(n.likes || 0) + Number(n.comments || 0) * 3 + Number(n.collected || 0) * 1.5,
    }))
    .sort((a, b) => b.engagementScore - a.engagementScore);

  const enriched = [];
  for (let i = 0; i < ranked.length; i += 1) {
    const note = ranked[i];
    if (Array.isArray(note.topComments) && note.topComments.length > 0) {
      enriched.push({ ...note, topComments: note.topComments.slice(0, 20) });
    } else if (i < maxTop && (token || customXhsDataProvider) && note.noteId && !String(note.noteId).startsWith('manual-')) {
      const cmtRes = await fetchNoteComments({
        noteId: note.noteId,
        integrationConfig,
        limit: 20,
        db,
      });
      const fetchedCmts = cmtRes.items || [];
      if (fetchedCmts.length > 0) {
        if (!cachedEntry && db) {
          cachedEntry = saveCachedXhsAccount(db, {
            rawInput: creator?.xhsAccountId || '',
            xhsUserId: creator?.xhsDiagnosis?.xhsUserId || '',
            profileSnapshot: creator?.xhsDiagnosis?.profileSnapshot || null,
            recentNotesSample: ranked.slice(0, 30),
            source: source === 'justoneapi' ? 'justoneapi' : 'xhs_notes_cache',
          });
        }
        if (cachedEntry) {
          const pools = [cachedEntry.recentNotesSample, cachedEntry.archivedNotes].filter(Array.isArray);
          for (const pool of pools) {
            const target = pool.find((cn) => String(cn?.noteId || '') === String(note.noteId));
            if (target) target.topComments = fetchedCmts.slice(0, 20);
          }
        }
        if (Array.isArray(creator?.xhsDiagnosis?.recentNotesSample)) {
          const dt = creator.xhsDiagnosis.recentNotesSample.find(
            (cn) => String(cn?.noteId || '') === String(note.noteId)
          );
          if (dt) dt.topComments = fetchedCmts.slice(0, 20);
        }
      }
      enriched.push({ ...note, topComments: fetchedCmts });
    } else {
      enriched.push({ ...note, topComments: [] });
    }
  }

  return { ok: true, source, notes: enriched, error };
}

function normalizeSearchViralItem(raw, sourceKind, sourceQuery) {
  if (!raw || typeof raw !== 'object') return null;
  const noteObj = raw.note_card || raw.note || raw;
  const noteId = String(noteObj.id || noteObj.note_id || noteObj.noteId || raw.id || '').trim();
  const title = String(
    noteObj.display_title || noteObj.title || noteObj.desc || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  if (!title && !noteId) return null;
  const likes = normalizeNumber(
    noteObj.interact_info?.liked_count ?? noteObj.liked_count ?? noteObj.likes ?? 0
  );
  const collected = normalizeNumber(
    noteObj.interact_info?.collected_count ?? noteObj.collected_count ?? noteObj.collected ?? 0
  );
  const comments = normalizeNumber(
    noteObj.interact_info?.comment_count ?? noteObj.comments_count ?? noteObj.comments ?? 0
  );
  const coverUrl = String(
    noteObj.cover?.url_default ||
      noteObj.cover?.url ||
      noteObj.images_list?.[0]?.url ||
      noteObj.image_list?.[0]?.url ||
      ''
  ).trim();
  const noteType =
    noteObj.type === 'video' || noteObj.is_video || Boolean(noteObj.video_info_v2)
      ? 'video'
      : 'normal';
  const rawTime = Number(noteObj.createTime ?? noteObj.create_time ?? noteObj.time ?? 0);
  const createTime =
    Number.isFinite(rawTime) && rawTime > 0
      ? rawTime > 1e12
        ? Math.floor(rawTime / 1000)
        : Math.floor(rawTime)
      : 0;
  const timeDesc = String(noteObj.timeDesc || noteObj.time_desc || '').trim();
  const fullDesc = String(noteObj.fullDesc || noteObj.desc || noteObj.content || '').trim();
  const videoTranscript = String(
    noteObj.videoTranscript || noteObj.transcript || noteObj.asrText || noteObj.subtitleText || ''
  ).trim();
  const tags = extractTagsFromText(`${fullDesc}\n${videoTranscript}`, noteObj.tags || noteObj.tag_list);
  const topComments = Array.isArray(noteObj.topComments) ? noteObj.topComments : [];
  const detailSynced = Boolean(
    noteObj.detailSynced || hasRichNoteContent({ fullDesc, videoTranscript, topComments })
  );
  const contentCompleteness = getContentCompleteness({
    fullDesc,
    videoTranscript,
    topComments,
    detailSynced: noteObj.detailSynced,
  });
  return {
    sourceKind,
    sourceQuery: String(sourceQuery || '').trim(),
    xhsNoteId: noteId || `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    noteUrl: noteId ? `https://www.xiaohongshu.com/explore/${noteId}` : '',
    authorNickname: String(
      noteObj.user?.nickname || noteObj.user?.nick_name || noteObj.author_nickname || ''
    ).trim(),
    title: title.slice(0, 80) || '（无标题爆款参考）',
    descSnippet: String(noteObj.desc || fullDesc || '').replace(/\s+/g, ' ').trim().slice(0, 220),
    ...(fullDesc ? { fullDesc } : {}),
    ...(videoTranscript ? { videoTranscript } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(topComments.length > 0 ? { topComments } : {}),
    detailSynced,
    contentCompleteness,
    coverUrl,
    noteType,
    createTime,
    timeDesc,
    metrics: { likes, collected, comments },
  };
}

/**
 * v3.9.0 全球共享关键词 Top 20 爆款缓存与增量抓取（跨机构/跨博主零重复消耗）
 */
function ensureKeywordCacheMap(db) {
  if (!db) return null;
  if (!db.xhsKeywordCache || typeof db.xhsKeywordCache !== 'object') {
    db.xhsKeywordCache = {};
  }
  return db.xhsKeywordCache;
}

export function normalizeKeywordCacheKey(keyword) {
  return String(keyword || '').replace(/^#/, '').trim().toLowerCase();
}

export function getKeywordCacheStatus(db, keyword) {
  const clean = String(keyword || '').replace(/^#/, '').trim();
  const ext = findExternalCachedKeyword(clean);
  if (ext.hit && ext.items.length > 0) {
    return {
      keyword: clean,
      matchedKey: ext.matchedKey,
      status: 'ready',
      count: ext.items.length,
      lastSyncedAt: ext.lastSyncedAt || '',
      lastSyncedMs: Number(ext.lastSyncedMs || 0),
      hitCount: 0,
      error: '',
      source: 'external_xhs_cache',
    };
  }
  const key = normalizeKeywordCacheKey(keyword);
  const entry = key ? db?.xhsKeywordCache?.[key] : null;
  if (!entry) {
    return {
      keyword: clean,
      status: !isJustOneBatchEnabled(db?.integrationConfig) ? 'pending_t1' : 'empty',
      count: 0,
      lastSyncedAt: '',
      lastSyncedMs: 0,
      hitCount: 0,
      error: '',
    };
  }
  const items = Array.isArray(entry.items) ? entry.items : [];
  const rawStatus = entry.status || (items.length > 0 ? 'ready' : 'empty');
  return {
    keyword: entry.keyword || clean,
    status:
      items.length === 0 &&
      rawStatus !== 'fetching' &&
      !isJustOneBatchEnabled(db?.integrationConfig)
        ? 'pending_t1'
        : rawStatus,
    count: items.length,
    lastSyncedAt: entry.lastSyncedAt || '',
    lastSyncedMs: Number(entry.lastSyncedMs || 0),
    hitCount: Number(entry.hitCount || 0),
    error: entry.error || '',
    source: entry.source || 'global_keyword_cache',
  };
}

function mergeKeywordArchivedItems(existingItems = [], incomingItems = [], maxKeep = MAX_ARCHIVED_KEYWORD_NOTES) {
  const byId = new Map();
  const keyOf = (it, idx) => String(it?.xhsNoteId || it?.noteId || `kw-${idx}`).trim();
  for (let i = 0; i < (Array.isArray(existingItems) ? existingItems.length : 0); i += 1) {
    const p = existingItems[i];
    if (!p || typeof p !== 'object') continue;
    byId.set(keyOf(p, i), { ...p });
  }
  for (let i = 0; i < (Array.isArray(incomingItems) ? incomingItems.length : 0); i += 1) {
    const inc = incomingItems[i];
    if (!inc || typeof inc !== 'object') continue;
    const k = keyOf(inc, i + 10000);
    const prev = byId.get(k);
    if (prev) {
      const localCover = prev.localCoverUrl || inc.localCoverUrl || '';
      const coverUrl = isTrustedLocalCoverUrl(localCover)
        ? localCover
        : inc.coverUrl || prev.coverUrl || '';
      byId.set(k, {
        ...prev,
        ...inc,
        coverUrl,
        ...(localCover ? { localCoverUrl: localCover } : {}),
        ...(prev.originCoverUrl || inc.originCoverUrl
          ? { originCoverUrl: prev.originCoverUrl || inc.originCoverUrl }
          : {}),
        metrics: {
          likes: Math.max(Number(inc.metrics?.likes || 0), Number(prev.metrics?.likes || 0)),
          collected: Math.max(Number(inc.metrics?.collected || 0), Number(prev.metrics?.collected || 0)),
          comments: Math.max(Number(inc.metrics?.comments || 0), Number(prev.metrics?.comments || 0)),
        },
      });
    } else {
      byId.set(k, { ...inc });
    }
  }
  return Array.from(byId.values())
    .sort(
      (a, b) =>
        Number(b.metrics?.likes || 0) +
        Number(b.metrics?.collected || 0) * 1.5 +
        Number(b.metrics?.comments || 0) * 2 -
        (Number(a.metrics?.likes || 0) +
          Number(a.metrics?.collected || 0) * 1.5 +
          Number(a.metrics?.comments || 0) * 2)
    )
    .slice(0, maxKeep);
}

export async function searchAndCacheKeywordTop20({
  keyword,
  db = null,
  integrationConfig,
  forceRefresh = false,
  targetCount = 20,
  noteTypeFilter = 'all',
  maxPages = 2,
  cooldownMs = FORCE_REFRESH_COOLDOWN_MS,
  bypassCooldown = false,
  allowOnDemandJustOne = false,
} = {}) {
  const cleanKw = String(keyword || '').replace(/^#/, '').trim();
  if (!cleanKw) return { ok: false, source: 'none', items: [], syncStatus: 'empty', error: '缺少搜索关键词' };
  const key = normalizeKeywordCacheKey(cleanKw);
  const cappedTarget = Math.max(1, Math.min(20, Number(targetCount) || 20));
  const safeFilter = noteTypeFilter === 'video' ? 'video' : noteTypeFilter === 'normal' ? 'normal' : 'all';
  const kwCache = ensureKeywordCacheMap(db);
  const existing = kwCache?.[key] || null;
  const filterItems = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((it) => {
        if (safeFilter === 'video') return it.noteType === 'video';
        if (safeFilter === 'normal') return it.noteType !== 'video';
        return true;
      })
      .slice(0, cappedTarget);

  // 0) External isolated T+1 disk cache (never writes into db.xhsKeywordCache)
  const batchEnabled = isJustOneBatchEnabled(integrationConfig);
  if (forceRefresh && !batchEnabled) {
    reloadExternalXhsCache();
  }
  if (!forceRefresh || !batchEnabled) {
    const extKw = findExternalCachedKeyword(cleanKw);
    if (extKw.hit && extKw.items.length > 0) {
      recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'keyword-external-cache', query: cleanKw });
      return {
        ok: true,
        source: 'external_xhs_cache',
        fromGlobalCache: true,
        syncStatus: 'ready',
        lastSyncedAt: extKw.lastSyncedAt || '',
        items: filterItems(extKw.items),
      };
    }
  }

  // 1) Global cache hit (zero API cost across ALL orgs & creators!)
  if (
    existing &&
    Array.isArray(existing.items) &&
    existing.items.length > 0 &&
    !forceRefresh
  ) {
    existing.hitCount = Number(existing.hitCount || 0) + 1;
    recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'keyword-global-cache', query: cleanKw });
    return {
      ok: true,
      source: 'global_keyword_cache',
      fromGlobalCache: true,
      syncStatus: 'ready',
      lastSyncedAt: existing.lastSyncedAt || '',
      items: filterItems(existing.items),
    };
  }

  // 2) Force-refresh cooldown guard
  if (
    forceRefresh &&
    !bypassCooldown &&
    existing &&
    Array.isArray(existing.items) &&
    existing.items.length > 0 &&
    Number(existing.lastSyncedMs || 0) > 0 &&
    Date.now() - Number(existing.lastSyncedMs) < cooldownMs
  ) {
    recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'keyword-cooldown', query: cleanKw });
    return {
      ok: true,
      source: 'global_keyword_cache',
      fromGlobalCache: true,
      cooldownSkipped: true,
      syncStatus: 'ready',
      lastSyncedAt: existing.lastSyncedAt || '',
      items: filterItems(existing.items),
    };
  }

  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  const localHit = searchLocalCorpusByKeyword(cleanKw, cappedTarget, {
    noteTypeFilter: safeFilter === 'video' ? 'video' : 'all',
  });
  if (
    (localHit.exactMatchCount || 0) >= Math.min(15, cappedTarget) ||
    (!(token || customXhsDataProvider) && localHit.items.length >= 1)
  ) {
    const nowLabel = getBeijingNow().label;
    if (kwCache) {
      const merged = mergeKeywordArchivedItems(existing?.archivedItems, localHit.items);
      kwCache[key] = {
        keyword: cleanKw,
        status: 'ready',
        source: 'local_knowledge_corpus',
        items: merged.slice(0, 20),
        archivedItems: merged,
        lastSyncedAt: nowLabel,
        lastSyncedMs: Date.now(),
        hitCount: Number(existing?.hitCount || 0),
        error: '',
      };
    }
    return {
      ...localHit,
      fromGlobalCache: false,
      syncStatus: 'ready',
      lastSyncedAt: nowLabel,
      items: filterItems(localHit.items),
    };
  }

  if (!batchEnabled && !allowOnDemandJustOne) {
    return {
      ok: false,
      pendingT1: true,
      source: 'pending_t1',
      items: [],
      syncStatus: 'pending_t1',
      error: '该关键词暂无本地数据，已登记，我们将在明天（T+1）为您准备好',
    };
  }

  if (!token && !customXhsDataProvider) {
    return { ok: false, source: 'no_token', items: [], syncStatus: 'empty', error: '未配置外部抓取密钥' };
  }

  return withInFlightDedup(`kw:${key}:${forceRefresh ? 'r' : 'c'}`, db, async () => {
    const startedLabel = getBeijingNow().label;
    if (kwCache) {
      kwCache[key] = {
        ...(existing || {}),
        keyword: cleanKw,
        status: 'fetching',
        items: Array.isArray(existing?.items) ? existing.items : [],
        archivedItems: Array.isArray(existing?.archivedItems) ? existing.archivedItems : [],
        lastSyncedAt: existing?.lastSyncedAt || '',
        lastSyncedMs: Number(existing?.lastSyncedMs || 0),
        hitCount: Number(existing?.hitCount || 0),
        startedAt: startedLabel,
        error: '',
      };
    }
    try {
      const safeMaxPages = Math.max(1, Math.min(2, Number(maxPages) || 2));
      const rawAll = [];
      for (let page = 1; page <= safeMaxPages; page += 1) {
        let data = null;
        try {
          data = await callJustOneGet(
            baseUrl,
            token,
            '/api/xiaohongshu/search-note/v2',
            { keyword: cleanKw, sort: 'popularity_descending', page },
            20_000,
            db
          );
        } catch (err) {
          if (shouldFallbackEndpointError(err)) {
            data = await callJustOneGet(
              baseUrl,
              token,
              '/api/xiaohongshu/search-note/v1',
              { keyword: cleanKw, page },
              20_000,
              db
            );
          } else {
            throw err;
          }
        }
        const pageItems = Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.notes)
            ? data.notes
            : Array.isArray(data?.data?.items)
              ? data.data.items
              : [];
        rawAll.push(...pageItems);
        const normalizedCount = pageItems
          .map((item) => normalizeSearchViralItem(item, 'keyword', cleanKw))
          .filter(Boolean).length;
        if (normalizedCount === 0 || data?.has_more === false || rawAll.length >= cappedTarget) {
          break;
        }
      }

      const normalized = rawAll
        .map((item) => normalizeSearchViralItem(item, 'keyword', cleanKw))
        .filter(Boolean);
      const deduped = mergeKeywordArchivedItems([], normalized, cappedTarget);
      if (deduped.length > 0) {
        await mirrorNotesCovers(deduped);
      }
      const nowLabel = getBeijingNow().label;
      if (kwCache) {
        const mergedArchive = mergeKeywordArchivedItems(
          existing?.archivedItems,
          deduped,
          MAX_ARCHIVED_KEYWORD_NOTES
        );
        kwCache[key] = {
          keyword: cleanKw,
          status: 'ready',
          source: 'justoneapi',
          items: mergedArchive.slice(0, 20),
          archivedItems: mergedArchive,
          lastSyncedAt: nowLabel,
          lastSyncedMs: Date.now(),
          hitCount: Number(existing?.hitCount || 0),
          error: '',
        };
      }
      return {
        ok: true,
        source: 'justoneapi',
        fromGlobalCache: false,
        syncStatus: 'ready',
        lastSyncedAt: nowLabel,
        items: filterItems(kwCache?.[key]?.items || deduped),
      };
    } catch (err) {
      const msg = String(err?.message || `关键词「${cleanKw}」搜索失败`);
      if (kwCache) {
        const prevItems = Array.isArray(existing?.items) ? existing.items : [];
        kwCache[key] = {
          ...(existing || {}),
          keyword: cleanKw,
          status: prevItems.length > 0 ? 'ready' : 'failed',
          items: prevItems,
          error: msg,
        };
      }
      return {
        ok: false,
        source: 'error',
        fromGlobalCache: false,
        syncStatus: 'failed',
        items: [],
        error: msg,
      };
    }
  });
}

/**
 * v3.1.0 / v3.9.0 关键词搜外部爆款笔记（最多 20 条，优先走全局共享缓存）
 */
export async function searchHotNotesByKeyword({
  keyword,
  db = null,
  integrationConfig,
  limit = 20,
  noteTypeFilter = 'all',
  forceRefresh = false,
} = {}) {
  const cappedLimit = Math.max(1, Math.min(20, Number(limit) || 20));
  if (db) {
    return searchAndCacheKeywordTop20({
      keyword,
      db,
      integrationConfig,
      forceRefresh,
      targetCount: cappedLimit,
      noteTypeFilter,
    });
  }
  const cleanKw = String(keyword || '').replace(/^#/, '').trim();
  if (!cleanKw) return { ok: false, source: 'none', items: [], error: '缺少搜索关键词' };
  const safeFilter = noteTypeFilter === 'video' ? 'video' : 'all';
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  const localHit = searchLocalCorpusByKeyword(cleanKw, cappedLimit, {
    noteTypeFilter: safeFilter,
  });
  if (localHit.items.length >= 2 || (!(token || customXhsDataProvider) && localHit.items.length >= 1)) {
    return localHit;
  }
  if (!token && !customXhsDataProvider) {
    return { ok: false, source: 'no_token', items: [], error: '未配置外部抓取密钥' };
  }
  try {
    let data = null;
    try {
      data = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-note/v2', {
        keyword: cleanKw,
        sort: 'popularity_descending',
        page: 1,
      });
    } catch (err) {
      if (shouldFallbackEndpointError(err)) {
        data = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-note/v1', {
          keyword: cleanKw,
          page: 1,
        });
      } else {
        throw err;
      }
    }
    const rawItems = Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.notes)
        ? data.notes
        : Array.isArray(data?.data?.items)
          ? data.data.items
          : [];
    const items = rawItems
      .map((item) => normalizeSearchViralItem(item, 'keyword', cleanKw))
      .filter(Boolean)
      .filter((item) => safeFilter !== 'video' || item.noteType === 'video')
      .sort(
        (a, b) =>
          b.metrics.likes + b.metrics.collected - (a.metrics.likes + a.metrics.collected)
      )
      .slice(0, cappedLimit);
    return { ok: true, source: 'justoneapi', items };
  } catch (err) {
    return {
      ok: false,
      source: 'error',
      items: [],
      error: String(err?.message || `关键词「${cleanKw}」搜索失败`),
    };
  }
}

/**
 * v3.1.0 / v3.3.0 拉取对标博主近 30 天内容（优先命中本地知识库与缓存）
 */
export async function fetchBenchmarkAccountTopNotes({
  benchmarkAccount,
  db = null,
  integrationConfig,
  limit = 20,
  days = 30,
  forceRefresh = false,
  maxPages = 2,
  cooldownMs = FORCE_REFRESH_COOLDOWN_MS,
  bypassCooldown = false,
} = {}) {
  const safeDays = Math.max(1, Math.min(90, Number(days) || 30));
  const cutoffSec = Math.floor(Date.now() / 1000) - safeDays * 86400;
  const maxItems = Math.max(1, Math.min(30, Number(limit) || 20));
  const rawInput = cleanUserInput(benchmarkAccount?.rawInput || benchmarkAccount?.nickname || '');
  const batchEnabled = isJustOneBatchEnabled(integrationConfig);
  if (forceRefresh && !batchEnabled) {
    reloadExternalXhsCache();
  }
  const formatCachedBenchmark = (cachedHit, extra = {}) => {
    const query =
      benchmarkAccount?.nickname ||
      benchmarkAccount?.rawInput ||
      cachedHit.profileSnapshot?.nickname ||
      '';
    const normalized = cachedHit.recentNotesSample.map((n) => normalizeNoteItem(n)).filter(Boolean);
    const sorted = [...normalized].sort((a, b) => {
      const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
      if (dt !== 0) return dt;
      return Number(b.likes || 0) + Number(b.collected || 0) - (Number(a.likes || 0) + Number(a.collected || 0));
    });
    const recent = sorted.filter((n) => Number(n.createTime || 0) >= cutoffSec);
    const picked =
      recent.length >= Math.min(maxItems, 3)
        ? recent.slice(0, maxItems)
        : [...recent, ...sorted.filter((n) => Number(n.createTime || 0) < cutoffSec)].slice(0, maxItems);
    const items = picked.map((n) => {
      const cov = String(n.localCoverUrl || n.coverUrl || '').trim();
      const imgs = Array.isArray(n.images) && n.images.length > 0 ? n.images : cov ? [cov] : [];
      return {
        sourceKind: 'benchmark_account',
        sourceQuery: String(query).trim(),
        xhsNoteId: String(n.noteId || '').trim(),
        noteUrl: n.noteId ? `https://www.xiaohongshu.com/explore/${n.noteId}` : '',
        authorNickname: String(cachedHit.profileSnapshot?.nickname || benchmarkAccount?.nickname || '').trim(),
        title: String(n.title || '').slice(0, 80),
        descSnippet: String(n.descSnippet || '').slice(0, 220),
        ...(n.fullDesc ? { fullDesc: String(n.fullDesc) } : {}),
        ...(n.videoTranscript ? { videoTranscript: String(n.videoTranscript) } : {}),
        ...(Array.isArray(n.tags) && n.tags.length > 0 ? { tags: n.tags } : {}),
        detailSynced: Boolean(n.detailSynced || hasRichNoteContent(n)),
        contentCompleteness: getContentCompleteness(n),
        coverUrl: cov,
        ...(n.localCoverUrl ? { localCoverUrl: n.localCoverUrl } : {}),
        ...(imgs.length > 0 ? { images: imgs } : {}),
        ...(Array.isArray(n.topComments) && n.topComments.length > 0 ? { topComments: n.topComments } : {}),
        noteType: n.type === 'video' ? 'video' : 'normal',
        createTime: Number(n.createTime || 0),
        timeDesc: String(n.timeDesc || '').trim(),
        inRecent30Days: Boolean(Number(n.createTime || 0) >= cutoffSec),
        metrics: {
          likes: Number(n.likes || 0),
          collected: Number(n.collected || 0),
          comments: Number(n.comments || 0),
        },
      };
    });
    return {
      ok: true,
      source:
        cachedHit.source === 'local_knowledge_corpus'
          ? 'local_knowledge_corpus'
          : cachedHit.source === 'external_xhs_cache'
            ? 'external_xhs_cache'
            : 'xhs_notes_cache',
      fromGlobalCache: true,
      syncStatus: 'ready',
      lastSyncedAt: cachedHit.cachedAt || '',
      xhsUserId: cachedHit.xhsUserId || '',
      nickname: cachedHit.profileSnapshot?.nickname || benchmarkAccount?.nickname || '',
      items,
      ...extra,
    };
  };

  // Tier 0: External T+1 disk cache (takes precedence over stale static corpus)
  if (!forceRefresh || !batchEnabled) {
    const extHit = findExternalCachedAccount({
      rawInput: rawInput || benchmarkAccount?.nickname || '',
      xhsUserId: benchmarkAccount?.xhsUserId || '',
    });
    if (extHit.hit && Array.isArray(extHit.archivedNotes) && extHit.archivedNotes.length > 0) {
      recordJustOneUsage(db, {
        kind: 'cache_hit',
        endpoint: 'benchmark-external-cache',
        query: rawInput || benchmarkAccount?.nickname || '',
      });
      return formatCachedBenchmark(extHit);
    }
  }

  // Tier 1: Static knowledge corpus
  const localRes = getLocalBenchmarkTopNotes(benchmarkAccount, maxItems, { days: safeDays });
  if (localRes && localRes.items.length > 0) {
    recordJustOneUsage(db, {
      kind: 'cache_hit',
      endpoint: 'benchmark-local',
      query: benchmarkAccount?.nickname || benchmarkAccount?.rawInput || '',
    });
    return { ...localRes, fromGlobalCache: true, syncStatus: 'ready' };
  }

  const cachedHit = findCachedXhsAccount({
    rawInput: rawInput || benchmarkAccount?.nickname || '',
    xhsUserId: benchmarkAccount?.xhsUserId || '',
    db,
    includeDynamicCache: true,
  });
  if (cachedHit.hit && !cachedHit.isNegativeEmpty) {
    if (cachedHit.isZeroNotesSynced) {
      return {
        ok: true,
        source: cachedHit.source || 'external_xhs_cache',
        fromGlobalCache: true,
        syncStatus: 'ready',
        lastSyncedAt: cachedHit.cachedAt || '',
        xhsUserId: cachedHit.xhsUserId || '',
        nickname: cachedHit.profileSnapshot?.nickname || benchmarkAccount?.nickname || '',
        items: [],
      };
    }
    if (Array.isArray(cachedHit.recentNotesSample) && cachedHit.recentNotesSample.length > 0) {
      const withinCooldown =
        Number(cachedHit.lastSyncedMs || 0) > 0 &&
        Date.now() - Number(cachedHit.lastSyncedMs) < cooldownMs;
      if (!forceRefresh || !batchEnabled || (!bypassCooldown && withinCooldown)) {
        recordJustOneUsage(db, {
          kind: 'cache_hit',
          endpoint: 'benchmark-global-cache',
          query: rawInput || benchmarkAccount?.nickname || '',
        });
        return formatCachedBenchmark(cachedHit, {
          cooldownSkipped: Boolean(forceRefresh && withinCooldown),
        });
      }
    }
  }
  if (!forceRefresh && cachedHit.hit && cachedHit.isNegativeEmpty) {
    recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'benchmark-neg-cache', query: rawInput });
    return {
      ok: false,
      source: 'xhs_negative_cache',
      syncStatus: 'empty',
      items: [],
      error: cachedHit.negativeReason || '暂无公开笔记',
    };
  }

  if (!batchEnabled) {
    return {
      ok: false,
      pendingT1: true,
      source: 'pending_t1',
      syncStatus: 'pending_t1',
      items: [],
      error: '该对标账号暂无本地数据，已登记，我们将在明天（T+1）为您准备好',
    };
  }

  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  if (!token && !customXhsDataProvider) {
    return { ok: false, source: 'no_token', syncStatus: 'empty', items: [], error: '未配置外部抓取密钥' };
  }
  if (!rawInput) return { ok: false, source: 'none', syncStatus: 'empty', items: [], error: '缺少对标账号信息' };

  const dedupKey = `bm:${normalizeCacheKey(benchmarkAccount?.xhsUserId || rawInput)}:${forceRefresh ? 'r' : 'c'}`;
  return withInFlightDedup(dedupKey, db, async () => {
    try {
      let xhsUserId =
        String(benchmarkAccount?.xhsUserId || '').trim() || extractProfileIdFromText(rawInput);
      if (!xhsUserId) {
        const shortUrl = extractFirstUrl(rawInput, /https?:\/\/xhslink\.com\/[^\s]+/i);
        if (shortUrl) {
          let redirectUrl = await resolveShortUrlFree(shortUrl, db);
          if (!redirectUrl) {
            const transferred = await callJustOneGet(
              baseUrl,
              token,
              '/api/xiaohongshu/share-url-transfer/v1',
              { shareUrl: shortUrl },
              20_000,
              db
            ).catch(() => null);
            redirectUrl = String(transferred?.redirect_url || transferred?.url || '').trim();
          }
          xhsUserId = extractProfileIdFromText(redirectUrl);
        }
      }
      if (!xhsUserId) {
        const kw = rawInput.replace(/^@/, '').trim();
        const searchData = await callJustOneGet(
          baseUrl,
          token,
          '/api/xiaohongshu/search-user/v2',
          { keyword: kw, page: 1 },
          20_000,
          db
        ).catch(() => null);
        const users = Array.isArray(searchData?.users)
          ? searchData.users
          : Array.isArray(searchData?.items)
            ? searchData.items
            : [];
        const hit =
          users.find((u) => String(u?.red_id || '').toLowerCase() === kw.toLowerCase()) ||
          users.find((u) => String(u?.name || '').trim() === kw) ||
          users[0] ||
          null;
        xhsUserId = String(hit?.id || hit?.userid || hit?.user_id || '').trim();
      }
      if (!xhsUserId) {
        if (db) {
          saveCachedXhsAccount(db, {
            rawInput,
            allowEmptyNegative: true,
            negativeReason: `未检索到对标博主「${benchmarkAccount?.nickname || rawInput}」`,
          });
        }
        return {
          ok: false,
          source: 'not_found',
          syncStatus: 'failed',
          items: [],
          error: `未检索到对标博主「${benchmarkAccount?.nickname || rawInput}」`,
        };
      }

      const safeMaxPages = Math.max(1, Math.min(2, Number(maxPages) || 2));
      const rawNotes = [];
      let cursor = '';
      for (let pageIdx = 0; pageIdx < safeMaxPages; pageIdx += 1) {
        const params = { userId: xhsUserId, ...(cursor ? { lastCursor: cursor } : {}) };
        let notesData = null;
        try {
          notesData = await callJustOneGet(
            baseUrl,
            token,
            '/api/xiaohongshu/get-user-note-list/v4',
            params,
            20_000,
            db
          );
        } catch (err) {
          if (shouldFallbackEndpointError(err)) {
            notesData = await callJustOneGet(
              baseUrl,
              token,
              '/api/xiaohongshu/get-user-note-list/v2',
              params,
              20_000,
              db
            );
          } else {
            throw err;
          }
        }
        const pageNotes = Array.isArray(notesData?.notes)
          ? notesData.notes
          : Array.isArray(notesData?.data?.notes)
            ? notesData.data.notes
            : [];
        if (pageNotes.length === 0) break;
        rawNotes.push(...pageNotes);
        const nextCursor = String(notesData?.cursor || notesData?.lastCursor || notesData?.data?.cursor || '').trim();
        const hasMore = notesData?.has_more !== false && notesData?.data?.has_more !== false;
        const pageTimes = pageNotes
          .map((n) => normalizeNoteItem(n)?.createTime || 0)
          .filter((t) => t > 0);
        const oldestOnPage = pageTimes.length > 0 ? Math.min(...pageTimes) : 0;
        if (!hasMore || !nextCursor || (oldestOnPage > 0 && oldestOnPage < cutoffSec)) {
          break;
        }
        cursor = nextCursor;
      }

      const rawAllItems = rawNotes
        .map((n) =>
          normalizeSearchViralItem(
            n,
            'benchmark_account',
            benchmarkAccount?.nickname || rawInput
          )
        )
        .filter(Boolean)
        .map((it) => ({
          ...it,
          authorNickname: it.authorNickname || benchmarkAccount?.nickname || '',
          inRecent30Days: Boolean(Number(it.createTime || 0) >= cutoffSec),
        }))
        .sort((a, b) => {
          const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
          if (dt !== 0) return dt;
          return b.metrics.likes + b.metrics.collected - (a.metrics.likes + a.metrics.collected);
        });
      const recent30Items = rawAllItems.filter((it) => it.inRecent30Days);
      const items =
        recent30Items.length >= Math.min(maxItems, 3)
          ? recent30Items.slice(0, maxItems)
          : [...recent30Items, ...rawAllItems.filter((it) => !it.inRecent30Days)].slice(0, maxItems);

      if (items.length > 0) {
        await mirrorNotesCovers(items);
      }
      const nowLabel = getBeijingNow().label;
      if (db) {
        if (items.length > 0) {
          saveCachedXhsAccount(db, {
            rawInput,
            xhsUserId,
            profileSnapshot: { nickname: String(benchmarkAccount?.nickname || items[0]?.authorNickname || '').trim() },
            recentNotesSample: items.map((it) => ({
              noteId: it.xhsNoteId,
              title: it.title,
              type: it.noteType,
              likes: it.metrics.likes,
              collected: it.metrics.collected,
              comments: it.metrics.comments,
              coverUrl: it.coverUrl,
              ...(it.localCoverUrl ? { localCoverUrl: it.localCoverUrl } : {}),
              ...(it.originCoverUrl ? { originCoverUrl: it.originCoverUrl } : {}),
              descSnippet: it.descSnippet,
              createTime: Number(it.createTime || 0),
              timeDesc: it.timeDesc || '',
            })),
            source: 'justoneapi',
            fetchedAt: nowLabel,
          });
        } else {
          saveCachedXhsAccount(db, {
            rawInput,
            xhsUserId,
            allowEmptyNegative: true,
            negativeReason: '对标账号暂未读取到公开笔记',
            fetchedAt: nowLabel,
          });
        }
      }
      return { ok: true, source: 'justoneapi', fromGlobalCache: false, syncStatus: 'ready', lastSyncedAt: nowLabel, xhsUserId, items };
    } catch (err) {
      return {
        ok: false,
        source: 'error',
        syncStatus: 'failed',
        items: [],
        error: String(err?.message || '拉取对标博主爆款失败'),
      };
    }
  });
}

/**
 * v3.1.0 解析并抓取单条爆款链接详情（支持无 Token 时返回基础结构供手动补全）
 */
export async function fetchSingleNoteByUrl({ noteUrl, integrationConfig, db = null } = {}) {
  const cleaned = cleanUserInput(noteUrl);
  if (!cleaned) return { ok: false, source: 'none', item: null, error: '请输入爆款笔记链接' };
  const directNoteId = extractNoteIdFromText(cleaned);
  if (directNoteId) {
    const cachedNote = findCachedNoteAcrossStores(db, directNoteId);
    if (cachedNote) {
      recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'note-local', query: directNoteId });
      const cover = String(cachedNote.localCoverUrl || cachedNote.coverUrl || '').trim();
      const noteType = cachedNote.type === 'video' ? 'video' : 'normal';
      return {
        ok: true,
        source: cachedNote._cacheSource || 'local_knowledge_corpus',
        item: {
          sourceKind: 'manual_url',
          sourceQuery: cleaned,
          xhsNoteId: directNoteId,
          noteUrl: cachedNote.noteUrl || `https://www.xiaohongshu.com/explore/${directNoteId}`,
          authorNickname: String(cachedNote.authorNickname || '').trim(),
          title: String(cachedNote.title || '').slice(0, 80),
          descSnippet: String(cachedNote.descSnippet || cachedNote.fullDesc || '').slice(0, 220),
          ...(cachedNote.fullDesc ? { fullDesc: String(cachedNote.fullDesc) } : {}),
          coverUrl: cover,
          ...(cachedNote.localCoverUrl ? { localCoverUrl: cachedNote.localCoverUrl } : {}),
          ...(Array.isArray(cachedNote.images) ? { images: cachedNote.images } : {}),
          noteType,
          metrics: {
            likes: Number(cachedNote.likes || 0),
            collected: Number(cachedNote.collected || 0),
            comments: Number(cachedNote.comments || 0),
          },
        },
      };
    }
  }
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  if (!token && !customXhsDataProvider) {
    return {
      ok: false,
      source: 'no_token',
      item: null,
      error: '未配置 JustOneAPI Token，请同时填写标题/摘要手动入池',
    };
  }
  try {
    let noteId = extractNoteIdFromText(cleaned);
    if (!noteId) {
      const shortUrl = extractFirstUrl(cleaned, /https?:\/\/xhslink\.com\/[^\s]+/i);
      if (shortUrl) {
        let redirectUrl = await resolveShortUrlFree(shortUrl, db);
        if (!redirectUrl) {
          const transferData = await callJustOneGet(
            baseUrl,
            token,
            '/api/xiaohongshu/share-url-transfer/v1',
            { shareUrl: shortUrl },
            20_000,
            db
          );
          redirectUrl = String(transferData?.redirect_url || transferData?.url || '').trim();
        }
        noteId = extractNoteIdFromText(redirectUrl);
      }
    }
    if (!noteId) {
      return { ok: false, source: 'not_found', item: null, error: '未能从链接中解析出笔记 ID' };
    }
    const detail = await fetchJustOneNoteDetailPayload({
      baseUrl,
      token,
      noteId,
      timeoutMs: 20_000,
      db,
    });
    const noteObj =
      unwrapRawNoteDetail(detail) ||
      detail?.note_list?.[0] ||
      detail?.items?.[0]?.note_card ||
      detail?.note ||
      detail;
    const item = normalizeSearchViralItem(
      { ...noteObj, id: noteObj?.id || noteId },
      'manual_url',
      cleaned
    );
    if (!item) {
      return { ok: false, source: 'empty', item: null, error: '未获取到该笔记正文内容' };
    }
    await mirrorNotesCovers([item]);
    return { ok: true, source: 'justoneapi', item };
  } catch (err) {
    return {
      ok: false,
      source: 'error',
      item: null,
      error: String(err?.message || '抓取单条爆款链接失败'),
    };
  }
}

function formatBeijingDateFromUnixSec(sec) {
  const num = Number(sec || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  const bj = new Date(num * 1000 + 8 * 3600 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * v3.3.0 获取博主近 N 天每日笔记与已爬取的精选评论（零外部接口消耗，仅走知识库与缓存）
 */
export function getCreatorRecent30DayNotesWithComments({ creator, db = null, days = 30 } = {}) {
  const safeDays = Math.max(1, Math.min(90, Number(days) || 30));
  const cutoffSec = Math.floor(Date.now() / 1000) - safeDays * 86400;
  let rawNotes = [];
  let source = 'none';

  // Tier 0: Isolated external T+1 disk cache (freshest notes, fullDesc, permanent local images)
  const extHit = findExternalCachedAccount({
    rawInput: creator?.xhsAccountId,
    xhsUserId: creator?.xhsDiagnosis?.xhsUserId,
    creator,
  });
  if (extHit.hit && Array.isArray(extHit.archivedNotes) && extHit.archivedNotes.length > 0) {
    rawNotes = extHit.archivedNotes.map((n) => normalizeNoteItem(n)).filter(Boolean);
    source = 'external_xhs_cache';
  } else {
    const localRes = getLocalCreatorRecentNotesWithComments(creator, { days: safeDays });
    if (localRes && Array.isArray(localRes.notes) && localRes.notes.length > 0) {
      rawNotes = localRes.notes;
      source = 'local_knowledge_corpus';
    } else {
      const cachedHit = findCachedXhsAccount({
        rawInput: creator?.xhsAccountId,
        xhsUserId: creator?.xhsDiagnosis?.xhsUserId,
        creator,
        db,
        includeDynamicCache: true,
      });
      if (
        cachedHit.hit &&
        Array.isArray(cachedHit.archivedNotes || cachedHit.recentNotesSample) &&
        (cachedHit.archivedNotes || cachedHit.recentNotesSample).length > 0
      ) {
        const pool = cachedHit.archivedNotes || cachedHit.recentNotesSample;
        rawNotes = pool.map((n) => normalizeNoteItem(n)).filter(Boolean);
        source =
          cachedHit.source === 'local_knowledge_corpus'
            ? 'local_knowledge_corpus'
            : cachedHit.source === 'external_xhs_cache'
              ? 'external_xhs_cache'
              : 'xhs_notes_cache';
      } else if (
        Array.isArray(creator?.xhsDiagnosis?.recentNotesSample) &&
        creator.xhsDiagnosis.recentNotesSample.length > 0
      ) {
        rawNotes = creator.xhsDiagnosis.recentNotesSample
          .map((n) => normalizeNoteItem(n))
          .filter(Boolean);
        source = 'diagnosis_cache';
      }
    }
  }

  const enriched = rawNotes
    .map((n) => {
      const createTime = Number(n.createTime || 0);
      const publishDateStr = createTime > 0 ? formatBeijingDateFromUnixSec(createTime) : '';
      const topComments = Array.isArray(n.topComments) ? n.topComments.slice(0, 15) : [];
      const noteIdStr = String(n.noteId || '');
      const coverStr = String(n.coverUrl || '');
      return {
        noteId: noteIdStr,
        title: String(n.title || '（无标题笔记）'),
        type: n.type === 'video' ? 'video' : 'normal',
        likes: Number(n.likes || 0),
        collected: Number(n.collected || 0),
        comments: Number(n.comments || 0),
        coverUrl: coverStr,
        images: Array.isArray(n.images) && n.images.length > 0 ? n.images : coverStr ? [coverStr] : [],
        descSnippet: String(n.descSnippet || ''),
        fullDesc: String(n.fullDesc || n.descSnippet || ''),
        tags: Array.isArray(n.tags) ? n.tags : [],
        noteUrl: String(n.noteUrl || (noteIdStr ? `https://www.xiaohongshu.com/explore/${noteIdStr}` : '')),
        ipLocation: String(n.ipLocation || ''),
        createTime,
        timeDesc: String(n.timeDesc || ''),
        publishDateStr,
        inLast30Days: createTime > 0 ? createTime >= cutoffSec : true,
        topComments,
      };
    })
    .sort((a, b) => {
      const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
      if (dt !== 0) return dt;
      return b.likes + b.collected - (a.likes + a.collected);
    });

  // Group by publishDateStr descending (notes without exact timestamp go under 'recent')
  const groupMap = new Map();
  for (const note of enriched) {
    const key = note.publishDateStr || 'recent';
    const label = note.publishDateStr
      ? `${note.publishDateStr}${note.inLast30Days ? '' : '（30 天前）'}`
      : '近期记录（暂无精确发布日期）';
    if (!groupMap.has(key)) groupMap.set(key, { dateStr: key, label, notes: [] });
    groupMap.get(key).notes.push(note);
  }
  const groupedByDate = Array.from(groupMap.values());
  const notesWithCommentsCount = enriched.filter((n) => n.topComments.length > 0).length;

  return {
    ok: true,
    source,
    days: safeDays,
    totalNotes: enriched.length,
    notesWithCommentsCount,
    groupedByDate,
    notes: enriched,
  };
}

/**
 * v3.9.0 博主历史近 30 天笔记同步（缓存优先；未命中最多翻 2 页 + 仅对 Top 3 高互动笔记补抓并持久化评论）
 */
export async function fetchCreatorHistory30Days({
  creator,
  db = null,
  integrationConfig = null,
  llmConfig = null,
  forceRefresh = false,
  fetchTopCommentsCount = 3,
  maxPages = 2,
  cooldownMs = FORCE_REFRESH_COOLDOWN_MS,
  bypassCooldown = false,
  skipProfileIfCached = true,
} = {}) {
  if (!creator) return { ok: false, error: '缺少博主档案', noteCount: 0, cacheHit: false };
  const rawInput = cleanUserInput(creator.xhsAccountId || creator.xhsDiagnosis?.rawInput || '');
  const nowLabel = getBeijingNow().label;
  if (!rawInput && !creator.xhsDiagnosis?.xhsUserId) {
    creator.notesSyncState = {
      status: 'failed',
      lastSyncedAt: nowLabel,
      lastSyncedMs: Date.now(),
      noteCount: 0,
      source: 'none',
      error: '尚未填写小红书号或主页链接',
    };
    return { ok: false, error: '尚未填写小红书号或主页链接', noteCount: 0, cacheHit: false };
  }

  // 1) Cache-first check (or cooldown protection on forceRefresh)
  const effectiveCfg = integrationConfig || db?.integrationConfig;
  const batchEnabled = isJustOneBatchEnabled(effectiveCfg);
  if (forceRefresh && !batchEnabled) {
    reloadExternalXhsCache();
  }
  const cachedHit = findCachedXhsAccount({
    rawInput,
    xhsUserId: creator.xhsDiagnosis?.xhsUserId || '',
    creator,
    db,
    includeDynamicCache: true,
  });
  const withinCooldown =
    cachedHit.hit &&
    Number(cachedHit.lastSyncedMs || 0) > 0 &&
    Date.now() - Number(cachedHit.lastSyncedMs) < cooldownMs;
  if (
    cachedHit.hit &&
    !cachedHit.isNegativeEmpty &&
    (cachedHit.isZeroNotesSynced ||
      (Array.isArray(cachedHit.recentNotesSample) && cachedHit.recentNotesSample.length > 0)) &&
    (!forceRefresh || !batchEnabled || (!bypassCooldown && withinCooldown))
  ) {
    recordJustOneUsage(db, { kind: 'cache_hit', endpoint: 'creator-history-cache', query: rawInput });
    const diag = buildDiagnosisFromCachedAccount({
      cached: cachedHit,
      rawInput,
      creator,
    });
    creator.xhsDiagnosis = diag;
    if (diag.profileSnapshot?.nickname) creator.xhsHandle = `@${diag.profileSnapshot.nickname}`;
    if (diag.profileSnapshot?.redId) creator.xhsAccountId = diag.profileSnapshot.redId;
    const commentNotesCount = diag.recentNotesSample.filter(
      (n) => Array.isArray(n?.topComments) && n.topComments.length > 0
    ).length;
    creator.notesSyncState = {
      status: 'synced',
      lastSyncedAt: cachedHit.cachedAt || nowLabel,
      lastSyncedMs: Number(cachedHit.lastSyncedMs || Date.now()),
      noteCount: diag.recentNotesSample.length,
      commentNotesCount,
      source: cachedHit.source,
    };
    return {
      ok: true,
      cacheHit: true,
      cooldownSkipped: Boolean(forceRefresh && withinCooldown),
      source: cachedHit.source,
      noteCount: diag.recentNotesSample.length,
      commentNotesCount,
      diagnosis: diag,
    };
  }

  if (!batchEnabled) {
    creator.notesSyncState = {
      status: 'pending_t1',
      lastSyncedAt: nowLabel,
      lastSyncedMs: Date.now(),
      noteCount: 0,
      commentNotesCount: 0,
      source: 'pending_t1',
      error: '',
    };
    return {
      ok: true,
      pendingT1: true,
      cacheHit: false,
      source: 'pending_t1',
      noteCount: 0,
      commentNotesCount: 0,
      message: '今日刚加进来的博主暂未入库，预计明天（T+1）准备好数据',
    };
  }

  // 2) Live fetch (up to maxPages=2, free 302, smart fallback, cover mirror, permanent merge)
  creator.notesSyncState = {
    ...(creator.notesSyncState || {}),
    status: 'syncing',
    startedAt: nowLabel,
  };
  const diagnosis = await fetchAndDiagnoseXhsAccount({
    rawInput,
    creator,
    db,
    integrationConfig: effectiveCfg,
    llmConfig,
    forceRefresh: Boolean(forceRefresh),
    skipProfileIfCached: Boolean(skipProfileIfCached),
    maxPages,
  });

  if (diagnosis?.status !== 'completed') {
    creator.xhsDiagnosis = diagnosis;
    creator.notesSyncState = {
      status: diagnosis?.status === 'not_found' ? 'synced' : 'failed',
      lastSyncedAt: nowLabel,
      lastSyncedMs: Date.now(),
      noteCount: 0,
      commentNotesCount: 0,
      source: diagnosis?.source || diagnosis?.status || 'failed',
      error: diagnosis?.error || (diagnosis?.status === 'not_found' ? '公开主页暂无历史笔记' : '抓取暂未成功'),
    };
    return {
      ok: diagnosis?.status === 'not_found',
      cacheHit: false,
      source: diagnosis?.source || diagnosis?.status,
      noteCount: 0,
      commentNotesCount: 0,
      error: diagnosis?.error || '',
      diagnosis,
    };
  }

  // 3) Persist Top K high-engagement notes' comments back to cache & diagnosis
  const maxTopComments = Math.max(0, Math.min(5, Number(fetchTopCommentsCount) || 0));
  const notes = Array.isArray(diagnosis.recentNotesSample) ? diagnosis.recentNotesSample : [];
  if (maxTopComments > 0 && notes.length > 0) {
    const ranked = [...notes]
      .filter((n) => n?.noteId && !String(n.noteId).startsWith('manual-'))
      .sort(
        (a, b) =>
          Number(b.likes || 0) +
          Number(b.comments || 0) * 3 +
          Number(b.collected || 0) * 1.5 -
          (Number(a.likes || 0) + Number(a.comments || 0) * 3 + Number(a.collected || 0) * 1.5)
      )
      .slice(0, maxTopComments);

    const cacheKey =
      normalizeCacheKey(diagnosis.xhsUserId) ||
      normalizeCacheKey(diagnosis.profileSnapshot?.redId) ||
      normalizeCacheKey(rawInput);
    const cacheEntry = db?.xhsAccountCache?.[cacheKey] || null;
    for (const targetNote of ranked) {
      if (Array.isArray(targetNote.topComments) && targetNote.topComments.length > 0) continue;
      const cmtRes = await fetchNoteComments({
        noteId: targetNote.noteId,
        integrationConfig: effectiveCfg,
        limit: 20,
        db,
      });
      if (cmtRes.ok && Array.isArray(cmtRes.items) && cmtRes.items.length > 0) {
        const topCmts = cmtRes.items.slice(0, 20);
        targetNote.topComments = topCmts;
        if (cacheEntry) {
          for (const pool of [cacheEntry.recentNotesSample, cacheEntry.archivedNotes]) {
            if (!Array.isArray(pool)) continue;
            const cn = pool.find((x) => String(x?.noteId || '') === String(targetNote.noteId));
            if (cn) cn.topComments = topCmts;
          }
        }
      }
    }
  }

  creator.xhsDiagnosis = diagnosis;
  if (diagnosis?.profileSnapshot?.nickname) creator.xhsHandle = `@${diagnosis.profileSnapshot.nickname}`;
  if (diagnosis?.profileSnapshot?.redId) creator.xhsAccountId = diagnosis.profileSnapshot.redId;
  if (diagnosis?.profileSnapshot?.followersText) {
    const num = Number(String(diagnosis.profileSnapshot.followersText).replace(/[^\d]/g, ''));
    if (Number.isFinite(num) && num > 0) creator.xhsFollowers = num;
  }
  const commentNotesCount = notes.filter(
    (n) => Array.isArray(n?.topComments) && n.topComments.length > 0
  ).length;
  creator.notesSyncState = {
    status: 'synced',
    lastSyncedAt: diagnosis.fetchedAt || nowLabel,
    lastSyncedMs: Date.now(),
    noteCount: notes.length,
    commentNotesCount,
    source: diagnosis.source || 'justoneapi',
  };
  return {
    ok: true,
    cacheHit: false,
    source: diagnosis.source || 'justoneapi',
    noteCount: notes.length,
    commentNotesCount,
    diagnosis,
  };
}

export function releaseStaleFetchingStates(db, maxAgeMs = 5 * 60 * 1000) {
  if (!db || typeof db !== 'object') return 0;
  let released = 0;
  const nowMs = Date.now();
  const parseTsMs = (label, fallbackMs = 0) => {
    if (Number(fallbackMs) > 0) return Number(fallbackMs);
    if (!label) return 0;
    const normalized = String(label).trim().replace(' ', 'T');
    const ts = Date.parse(normalized.includes('+') || normalized.endsWith('Z') ? normalized : `${normalized}+08:00`);
    return Number.isFinite(ts) ? ts : 0;
  };
  const isStale = (label, fallbackMs = 0) => {
    if (maxAgeMs <= 0) return true;
    const ts = parseTsMs(label, fallbackMs);
    return ts <= 0 || nowMs - ts >= maxAgeMs;
  };

  if (db.xhsKeywordCache && typeof db.xhsKeywordCache === 'object') {
    for (const entry of Object.values(db.xhsKeywordCache)) {
      if (entry && entry.status === 'fetching' && isStale(entry.startedAt || entry.lastSyncedAt, entry.startedAtMs)) {
        const hasPrev = Array.isArray(entry.items) && entry.items.length > 0;
        entry.status = hasPrev ? 'ready' : 'failed';
        if (!hasPrev) entry.error = entry.error || '上次抓取超时或中断，请点击重试';
        released += 1;
      }
    }
  }

  for (const c of Array.isArray(db.creators) ? db.creators : []) {
    if (!c) continue;
    if (
      c.notesSyncState?.status === 'syncing' &&
      isStale(c.notesSyncState.startedAt || c.notesSyncState.lastSyncedAt, c.notesSyncState.startedAtMs)
    ) {
      const hasNotes = Array.isArray(c.xhsDiagnosis?.recentNotesSample) && c.xhsDiagnosis.recentNotesSample.length > 0;
      c.notesSyncState.status = hasNotes ? 'synced' : 'failed';
      if (!hasNotes) c.notesSyncState.error = '上次抓取超时或服务重启中断，可点击重新抓取';
      released += 1;
    }
    if (
      c.xhsDiagnosis?.status === 'fetching' &&
      isStale(c.xhsDiagnosis.fetchedAt)
    ) {
      c.xhsDiagnosis.status = 'failed';
      c.xhsDiagnosis.error = c.xhsDiagnosis.error || '上次抓取超时或中断，请重新抓取';
      released += 1;
    }
    for (const bm of Array.isArray(c.benchmarkAccounts) ? c.benchmarkAccounts : []) {
      if (bm && bm.syncStatus === 'fetching' && isStale(bm.syncStartedAt, bm.syncStartedMs)) {
        bm.syncStatus = bm.lastSyncedAt ? 'ready' : 'failed';
        if (!bm.lastSyncedAt) bm.syncError = '上次抓取超时或中断，请重试';
        released += 1;
      }
    }
  }
  return released;
}

/**
 * v3.9.0 每日 1 次全局去重增量拉新（仅拉第 1 页并永久追加归档，绝不重复抓取老内容）
 */
export async function runDailyIncrementalXhsSync(db, saveDb = null, { force = false } = {}) {
  if (!db) return { skipped: true, reason: 'no_db' };
  const todayStr = getTodayDateStr();
  db.xhsDailySyncMeta =
    db.xhsDailySyncMeta && typeof db.xhsDailySyncMeta === 'object'
      ? db.xhsDailySyncMeta
      : { lastRunDateStr: '', lastRunAt: '', lastSummary: null };
  if (!force && db.xhsDailySyncMeta.lastRunDateStr === todayStr) {
    return { skipped: true, reason: 'already_ran_today', dateStr: todayStr };
  }
  if (!isJustOneBatchEnabled(db.integrationConfig)) {
    reloadExternalXhsCache();
    let refreshedCreators = 0;
    const startedAt = getBeijingNow().label;
    for (const c of db.creators || []) {
      if (
        !c ||
        c.accountType === 'platform_ai' ||
        c.orgAdmissionStatus === 'pending_approval' ||
        c.orgAdmissionStatus === 'removed' ||
        c.onboardingStatus === 'org_removed_decision'
      ) {
        continue;
      }
      if (!(c.xhsAccountId || c.xhsDiagnosis?.xhsUserId)) continue;
      const hit = findExternalCachedAccount({
        rawInput: c.xhsAccountId || '',
        xhsUserId: c.xhsDiagnosis?.xhsUserId || '',
        creator: c,
      });
      if (hit.hit) {
        c.notesSyncState = {
          status: 'synced',
          lastSyncedAt: hit.cachedAt || startedAt,
          lastSyncedMs: Number(hit.lastSyncedMs || Date.now()),
          noteCount: hit.archivedNotes.length,
          commentNotesCount: hit.archivedNotes.filter(
            (n) => Array.isArray(n?.topComments) && n.topComments.length > 0
          ).length,
          source: 'external_xhs_cache',
        };
        refreshedCreators += 1;
      }
    }
    const summary = {
      dateStr: todayStr,
      startedAt,
      finishedAt: getBeijingNow().label,
      mode: 'external_xhs_cache',
      creatorsSynced: refreshedCreators,
      benchmarksSynced: 0,
      keywordsSynced: 0,
    };
    db.xhsDailySyncMeta.lastRunDateStr = todayStr;
    db.xhsDailySyncMeta.lastRunAt = summary.finishedAt;
    db.xhsDailySyncMeta.lastSummary = summary;
    if (typeof saveDb === 'function') saveDb();
    return { skipped: false, ...summary };
  }
  const { token } = getJustOneCredentials(db.integrationConfig);
  if (!token && !customXhsDataProvider) {
    return { skipped: true, reason: 'no_token' };
  }

  releaseStaleFetchingStates(db);
  const startedAt = getBeijingNow().label;
  let creatorsSynced = 0;
  let benchmarksSynced = 0;
  let keywordsSynced = 0;
  const seenAccountKeys = new Set();
  const seenKeywords = new Set();
  const canonicalAccountKey = (rawInput, xhsUserId = '') => {
    const uid = String(xhsUserId || '').trim() || extractProfileIdFromText(rawInput || '');
    const hit = findCachedXhsAccount({ rawInput, xhsUserId: uid, db, includeDynamicCache: true });
    return normalizeCacheKey(hit?.xhsUserId || uid || hit?.redId || rawInput);
  };
  const isEligibleCreator = (c) =>
    Boolean(
      c &&
        c.accountType !== 'platform_ai' &&
        c.orgAdmissionStatus !== 'pending_approval' &&
        c.orgAdmissionStatus !== 'removed' &&
        c.onboardingStatus !== 'org_removed_decision'
    );
  const persist = () => {
    if (typeof saveDb === 'function') saveDb();
  };

  // 1) Active approved creators (deduplicated by canonical account key)
  const activeCreators = (db.creators || []).filter(
    (c) => isEligibleCreator(c) && (c.xhsAccountId || c.xhsDiagnosis?.xhsUserId)
  );
  for (const c of activeCreators) {
    const key = canonicalAccountKey(c.xhsAccountId, c.xhsDiagnosis?.xhsUserId);
    if (!key || seenAccountKeys.has(key)) continue;
    seenAccountKeys.add(key);
    try {
      await fetchCreatorHistory30Days({
        creator: c,
        db,
        integrationConfig: db.integrationConfig,
        forceRefresh: true,
        bypassCooldown: true,
        skipProfileIfCached: true,
        maxPages: 1,
        fetchTopCommentsCount: 0,
      });
      creatorsSynced += 1;
      persist();
    } catch {
      // keep daily sync resilient
    }
  }

  // 2) Unique benchmark accounts across active eligible creators only
  for (const c of (db.creators || []).filter(isEligibleCreator)) {
    for (const bm of Array.isArray(c?.benchmarkAccounts) ? c.benchmarkAccounts : []) {
      const bmKey = canonicalAccountKey(bm?.rawInput || bm?.nickname, bm?.xhsUserId);
      if (!bmKey || seenAccountKeys.has(bmKey)) continue;
      seenAccountKeys.add(bmKey);
      try {
        await fetchBenchmarkAccountTopNotes({
          benchmarkAccount: bm,
          db,
          integrationConfig: db.integrationConfig,
          forceRefresh: true,
          bypassCooldown: true,
          maxPages: 1,
          limit: 20,
        });
        benchmarksSynced += 1;
        persist();
      } catch {
        // ignore single failure
      }
    }
  }

  // 3) Unique active monitorKeywords across active eligible creators only
  for (const c of (db.creators || []).filter(isEligibleCreator)) {
    for (const rawKw of Array.isArray(c?.monitorKeywords) ? c.monitorKeywords : []) {
      const kwKey = normalizeKeywordCacheKey(rawKw);
      if (!kwKey || seenKeywords.has(kwKey)) continue;
      seenKeywords.add(kwKey);
      try {
        await searchAndCacheKeywordTop20({
          keyword: rawKw,
          db,
          integrationConfig: db.integrationConfig,
          forceRefresh: true,
          bypassCooldown: true,
          maxPages: 1,
          targetCount: 20,
        });
        keywordsSynced += 1;
        persist();
      } catch {
        // ignore single failure
      }
    }
  }

  const summary = {
    dateStr: todayStr,
    startedAt,
    finishedAt: getBeijingNow().label,
    creatorsSynced,
    benchmarksSynced,
    keywordsSynced,
  };
  db.xhsDailySyncMeta.lastRunDateStr = todayStr;
  db.xhsDailySyncMeta.lastRunAt = summary.finishedAt;
  db.xhsDailySyncMeta.lastSummary = summary;
  persist();
  return { skipped: false, ...summary };
}

export function startXhsDailySyncScheduler(getDb, saveDb) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    if (isTestRuntime()) return;
    const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
    if (bjNow.getUTCHours() < 8) return;
    running = true;
    try {
      const db = getDb();
      const res = await runDailyIncrementalXhsSync(db, saveDb);
      if (!res.skipped) {
        console.log(
          `[XHS Daily Sync] Completed: creators=${res.creatorsSynced}, benchmarks=${res.benchmarksSynced}, keywords=${res.keywordsSynced}`
        );
      }
    } catch (err) {
      console.error('[XHS Daily Sync Error]', err?.message);
    } finally {
      running = false;
    }
  }, 60 * 60 * 1000); // check hourly; runs once/day after 08:00 Beijing time
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}

export function findCachedNoteAcrossStores(db, noteId, { requireFullContent = false } = {}) {
  const cleanId = String(noteId || '').trim();
  if (!cleanId) return null;
  const stubCandidates = [];
  const acceptOrHold = (candidate) => {
    if (!candidate) return null;
    if (hasRichNoteContent(candidate)) return candidate;
    if (!requireFullContent) stubCandidates.push(candidate);
    return null;
  };

  const refHit =
    db?.xhsReferenceNoteCache && db.xhsReferenceNoteCache[cleanId]
      ? db.xhsReferenceNoteCache[cleanId]
      : null;
  const extNote = findExternalCachedNoteById(cleanId);
  if (refHit && extNote) {
    const merged = mergeRichestNoteFields(extNote, refHit);
    if (merged && (merged.title || merged.fullDesc || merged.videoTranscript)) {
      const ok = acceptOrHold({
        ...merged,
        _cacheSource: refHit.fullDesc ? 'xhs_reference_cache' : 'external_xhs_cache',
      });
      if (ok) return ok;
    }
  } else {
    if (refHit && (refHit.title || refHit.fullDesc || refHit.videoTranscript)) {
      const ok = acceptOrHold({ ...refHit, _cacheSource: 'xhs_reference_cache' });
      if (ok) return ok;
    }
    if (extNote && (extNote.title || extNote.fullDesc || extNote.videoTranscript)) {
      const ok = acceptOrHold({ ...extNote, _cacheSource: 'external_xhs_cache' });
      if (ok) return ok;
    }
  }
  const localHit = findLocalNoteById(cleanId);
  if (localHit?.item || localHit) {
    const src = localHit.item || localHit;
    if (src && (src.title || src.fullDesc || src.descSnippet || src.videoTranscript)) {
      const ok = acceptOrHold({
        ...src,
        noteId: cleanId,
        type: src.type || src.noteType || 'normal',
        likes: Number(src.likes ?? src.metrics?.likes ?? 0),
        collected: Number(src.collected ?? src.metrics?.collected ?? 0),
        comments: Number(src.comments ?? src.metrics?.comments ?? 0),
        _cacheSource: 'local_knowledge_corpus',
      });
      if (ok) return ok;
    }
  }
  for (const acc of Object.values(db?.xhsAccountCache || {})) {
    const pools = [
      Array.isArray(acc?.archivedNotes) ? acc.archivedNotes : [],
      Array.isArray(acc?.recentNotesSample) ? acc.recentNotesSample : [],
      Array.isArray(acc?.recentNotes) ? acc.recentNotes : [],
      Array.isArray(acc?.allArchivedNotes) ? acc.allArchivedNotes : [],
      Array.isArray(acc?.notes) ? acc.notes : [],
    ];
    for (const pool of pools) {
      const found = pool.find((n) => String(n?.noteId || '') === cleanId);
      if (found && (found.title || String(found.fullDesc || '').trim() || String(found.videoTranscript || '').trim())) {
        const ok = acceptOrHold({
          ...found,
          authorNickname: found.authorNickname || acc?.nickname || acc?.profileSnapshot?.nickname || '',
          authorUserId: found.authorUserId || acc?.xhsUserId || '',
          _cacheSource: 'xhs_notes_cache',
        });
        if (ok) return ok;
      }
    }
  }
  for (const kwEntry of Object.values(db?.xhsKeywordCache || {})) {
    const items = Array.isArray(kwEntry?.items) ? kwEntry.items : [];
    const found = items.find((n) => String(n?.noteId || n?.xhsNoteId || '') === cleanId);
    if (found && (found.title || String(found.fullDesc || '').trim() || String(found.videoTranscript || '').trim())) {
      const ok = acceptOrHold({ ...found, _cacheSource: 'global_keyword_cache' });
      if (ok) return ok;
    }
  }
  return requireFullContent ? null : stubCandidates[0] || null;
}

function unwrapRawNoteDetail(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const root = Array.isArray(payload) ? payload[0] : payload;
  if (!root || typeof root !== 'object') return null;
  const dataRoot = Array.isArray(root.data) ? root.data[0] : root.data;
  const candidate =
    root?.note_list?.[0] ||
    dataRoot?.note_list?.[0] ||
    root?.note ||
    dataRoot?.note ||
    root?.note_card ||
    dataRoot?.note_card ||
    root?.items?.[0]?.note_card ||
    root?.items?.[0] ||
    dataRoot?.items?.[0]?.note_card ||
    dataRoot ||
    root;
  if (!candidate || typeof candidate !== 'object') return null;
  const hasCore = Boolean(
    candidate.title ||
      candidate.display_title ||
      candidate.desc ||
      candidate.content ||
      candidate.note_id ||
      candidate.id
  );
  if (!hasCore) return null;
  const enriched = { ...candidate };
  if (!enriched.user && (root?.user || dataRoot?.user)) {
    enriched.user = root.user || dataRoot.user;
  }
  if (!Array.isArray(enriched.comment_list) && Array.isArray(root?.comment_list || dataRoot?.comment_list)) {
    enriched.comment_list = root?.comment_list || dataRoot?.comment_list;
  }
  return enriched;
}

export async function fetchSingleXhsNoteDetail({
  inputUrl = '',
  noteId: explicitNoteId = '',
  db = null,
  integrationConfig = {},
  llmConfig = null,
  forceRefresh = false,
  allowStubFallback = false,
} = {}) {
  const rawShareText = String(inputUrl || '').trim();
  const shareTitleHint = extractShareTitleHint(rawShareText);
  let cleaned = cleanUserInput(rawShareText);
  const token = String(
    integrationConfig?.justOneApiToken || process.env.JUSTONEAPI_TOKEN || ''
  ).trim();
  const baseUrl = String(
    integrationConfig?.justOneApiBaseUrl ||
      process.env.JUSTONEAPI_BASE_URL ||
      'https://api.justoneapi.com'
  ).replace(/\/+$/, '');

  let resolvedUrl = cleaned;
  let noteId = String(explicitNoteId || '').trim() || extractNoteIdFromText(cleaned);

  // 1) Resolve xhslink.com short share URLs (free multi-hop HTTP 302 first, paid fallback only if needed)
  if (!noteId && cleaned) {
    const shortUrl = extractFirstUrl(cleaned, /https?:\/\/xhslink\.com\/[^\s]+/i);
    if (shortUrl) {
      let redirectUrl = await resolveShortUrlFree(shortUrl, db);
      if (!redirectUrl && (token || customXhsDataProvider)) {
        try {
          const transferData = await callJustOneGet(
            baseUrl,
            token,
            '/api/xiaohongshu/share-url-transfer/v1',
            { shareUrl: shortUrl },
            20_000,
            db
          );
          redirectUrl = String(transferData?.redirect_url || transferData?.url || '').trim();
        } catch {
          // ignore fallback error, will return manual fallback prompt
        }
      }
      if (redirectUrl) {
        resolvedUrl = redirectUrl;
        noteId = extractNoteIdFromText(redirectUrl);
      }
    }
  }

  // 2) Bare 24-hex noteId support
  if (!noteId && /^[a-f0-9]{24}$/i.test(cleaned)) {
    noteId = cleaned.toLowerCase();
  }

  // 3) LLM fault-tolerant repair for mangled copy-pasted Xiaohongshu share text (only if deterministic failed)
  let effectiveTitleHint = shareTitleHint;
  if (!noteId && rawShareText.length >= 6 && !isTestRuntime()) {
    const repaired = await extractXhsUrlWithLlmFallback(rawShareText, llmConfig || db?.llmConfig);
    if (repaired) {
      if (!effectiveTitleHint && repaired.titleHint) {
        effectiveTitleHint = repaired.titleHint;
      }
      if (repaired.noteId) {
        noteId = repaired.noteId;
      } else if (repaired.url) {
        cleaned = cleanUserInput(repaired.url);
        resolvedUrl = cleaned;
        noteId = extractNoteIdFromText(cleaned);
        if (!noteId) {
          const repairedShort = extractFirstUrl(cleaned, /https?:\/\/xhslink\.com\/[^\s]+/i);
          if (repairedShort) {
            const loc = await resolveShortUrlFree(repairedShort, db);
            if (loc) {
              resolvedUrl = loc;
              noteId = extractNoteIdFromText(loc);
            }
          }
        }
      }
    }
  }

  if (!noteId) {
    return {
      ok: false,
      needManualFallback: true,
      parsedNoteId: '',
      ...(effectiveTitleHint ? { shareTitleHint: effectiveTitleHint } : {}),
      error: '未识别到有效的小红书笔记链接或 ID，可直接粘贴原笔记标题与正文继续对标',
    };
  }

  // 3) Global cache check (must have rich content so title-only stubs never block detail fetch or poison reference cache)
  if (!forceRefresh && db) {
    const cached = findCachedNoteAcrossStores(db, noteId, { requireFullContent: true });
    if (cached) {
      recordJustOneUsage(db, {
        kind: 'cache_hit',
        endpoint: '/api/xiaohongshu/get-note-detail/v4',
        query: noteId,
        detail: 'single-reference-note-cache',
      });
      if (!db.xhsReferenceNoteCache || typeof db.xhsReferenceNoteCache !== 'object') {
        db.xhsReferenceNoteCache = {};
      }
      if (!db.xhsReferenceNoteCache[noteId] || !hasRichNoteContent(db.xhsReferenceNoteCache[noteId])) {
        db.xhsReferenceNoteCache[noteId] = {
          ...cached,
          noteId,
          detailSynced: true,
          contentCompleteness: getContentCompleteness(cached),
          sourceUrl: cached.sourceUrl || cached.noteUrl || resolvedUrl || `https://www.xiaohongshu.com/explore/${noteId}`,
        };
      }
      return {
        ok: true,
        fromCache: true,
        note: db.xhsReferenceNoteCache[noteId],
      };
    }
  }

  if (!token && !customXhsDataProvider) {
    if (allowStubFallback && db) {
      const stub = findCachedNoteAcrossStores(db, noteId, { requireFullContent: false });
      if (stub) {
        return {
          ok: true,
          fromCache: true,
          isStub: true,
          note: {
            ...stub,
            noteId,
            contentCompleteness: getContentCompleteness(stub),
            sourceUrl: stub.sourceUrl || stub.noteUrl || resolvedUrl || `https://www.xiaohongshu.com/explore/${noteId}`,
          },
        };
      }
    }
    return {
      ok: false,
      needManualFallback: true,
      parsedNoteId: noteId,
      error: '未配置外部抓取密钥，请直接粘贴原笔记标题与正文继续对标',
    };
  }

  return withInFlightDedup(`ref-note:${noteId}`, db, async () => {
    try {
      const detailPayload = await fetchJustOneNoteDetailPayload({
        baseUrl,
        token,
        noteId,
        timeoutMs: 20_000,
        db,
      });
      const rawNote = unwrapRawNoteDetail(detailPayload);
      if (!rawNote) {
        return {
          ok: false,
          needManualFallback: true,
          parsedNoteId: noteId,
          error: '未能自动拉取该笔记详情，可直接粘贴原笔记标题与正文继续对标',
        };
      }
      const norm = normalizeNoteItem({
        ...rawNote,
        id: rawNote.id || rawNote.note_id || noteId,
      });
      const title = String(norm.title || rawNote.title || rawNote.display_title || '').trim();
      const fullDesc = String(norm.fullDesc || rawNote.desc || rawNote.content || '').trim();
      if (!title && !fullDesc) {
        return {
          ok: false,
          needManualFallback: true,
          parsedNoteId: noteId,
          error: '该笔记内容为空或受隐私限制，可直接粘贴原笔记标题与正文继续对标',
        };
      }

      const authorObj = rawNote.user || detailPayload?.user || {};
      const authorNickname = String(
        norm.authorNickname || authorObj.nickname || authorObj.nick_name || authorObj.name || ''
      ).trim();
      const authorUserId = String(
        authorObj.user_id || authorObj.userid || authorObj.id || ''
      ).trim();

      // Best-effort top comments (up to 5)
      let topComments = Array.isArray(norm.topComments) ? norm.topComments : [];
      if (topComments.length === 0) {
        const cmRes = await fetchNoteComments({
          noteId,
          integrationConfig,
          limit: 5,
          db,
        }).catch(() => null);
        if (cmRes?.ok && Array.isArray(cmRes.items)) {
          topComments = cmRes.items.slice(0, 5);
        }
      }

      const existingExt = findExternalCachedNoteById(noteId);
      const videoTranscript = String(
        norm.videoTranscript || rawNote.transcript || rawNote.asrText || existingExt?.videoTranscript || ''
      ).trim();
      const mergedImages =
        Array.isArray(existingExt?.images) && existingExt.images.some((u) => String(u).startsWith('/xhs-cache-media/'))
          ? existingExt.images
          : Array.isArray(norm.images) && norm.images.length > 0
            ? norm.images
            : existingExt?.images || [];
      const mergedCover = existingExt?.localCoverUrl || norm.localCoverUrl || norm.coverUrl || existingExt?.coverUrl || '';
      const mergedComments =
        topComments.length > 0
          ? topComments
          : Array.isArray(existingExt?.topComments)
            ? existingExt.topComments
            : [];
      const mergedTags = extractTagsFromText(
        `${fullDesc}\n${videoTranscript}`,
        [...(Array.isArray(norm.tags) ? norm.tags : []), ...(Array.isArray(existingExt?.tags) ? existingExt.tags : [])]
      );

      const saved = {
        ...norm,
        noteId,
        title: title || sliceChars(fullDesc, 0, 24),
        fullDesc,
        ...(videoTranscript ? { videoTranscript } : {}),
        ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
        descSnippet: norm.descSnippet || sliceChars(fullDesc, 0, 90),
        type: norm.type === 'video' ? 'video' : rawNote.type === 'video' ? 'video' : 'normal',
        authorNickname,
        authorUserId,
        coverUrl: mergedCover,
        ...(existingExt?.localCoverUrl ? { localCoverUrl: existingExt.localCoverUrl } : {}),
        ...(mergedImages.length > 0 ? { images: mergedImages } : {}),
        sourceUrl:
          (resolvedUrl && /^https?:\/\//i.test(resolvedUrl) ? resolvedUrl : '') ||
          norm.noteUrl ||
          existingExt?.noteUrl ||
          `https://www.xiaohongshu.com/explore/${noteId}`,
        noteUrl: norm.noteUrl || existingExt?.noteUrl || `https://www.xiaohongshu.com/explore/${noteId}`,
        topComments: mergedComments,
        detailSynced: true,
        contentCompleteness: getContentCompleteness({
          fullDesc,
          videoTranscript,
          topComments: mergedComments,
          detailSynced: true,
        }),
        fetchedAt: getBeijingNow().label,
      };

      if (db) {
        if (!db.xhsReferenceNoteCache || typeof db.xhsReferenceNoteCache !== 'object') {
          db.xhsReferenceNoteCache = {};
        }
        db.xhsReferenceNoteCache[noteId] = saved;
      }
      if (hasRichNoteContent(saved)) {
        publishShowMeDeltaNote(saved, { source: 'showme_justone_single' });
      }

      return { ok: true, fromCache: false, note: saved };
    } catch {
      if (allowStubFallback && db) {
        const stub = findCachedNoteAcrossStores(db, noteId, { requireFullContent: false });
        if (stub) {
          return {
            ok: true,
            fromCache: true,
            isStub: true,
            note: {
              ...stub,
              noteId,
              contentCompleteness: getContentCompleteness(stub),
              sourceUrl: stub.sourceUrl || stub.noteUrl || resolvedUrl || `https://www.xiaohongshu.com/explore/${noteId}`,
            },
          };
        }
      }
      return {
        ok: false,
        needManualFallback: true,
        parsedNoteId: noteId,
        ...(effectiveTitleHint ? { shareTitleHint: effectiveTitleHint } : {}),
        error: '自动拉取笔记详情失败，可直接粘贴原笔记标题与正文继续对标',
      };
    }
  });
}
