import fs from 'node:fs';
import path from 'node:path';
import {
  extractTagsFromText,
  getContentCompleteness,
  hasRichNoteContent,
} from './noteDigestService.mjs';

const DEFAULT_CACHE_DIR = '/root/apps/showme-xhs-cache';
const STAT_THROTTLE_MS = 2000;
const MAX_RECENT_SAMPLE_NOTES = 60;

const COVER_PATH_RE = /^media\/covers\/([a-zA-Z0-9_-]{4,80}\.(?:jpg|jpeg|png|webp))$/i;
const NOTE_IMG_PATH_RE =
  /^media\/notes\/([a-zA-Z0-9_-]{4,80})\/([a-zA-Z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp))$/i;
const URL_COVER_RE = /^\/xhs-cache-media\/covers\/([a-zA-Z0-9_-]{4,80}\.(?:jpg|jpeg|png|webp))$/i;
const URL_NOTE_IMG_RE =
  /^\/xhs-cache-media\/notes\/([a-zA-Z0-9_-]{4,80})\/([a-zA-Z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp))$/i;

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

let customCacheDir = null;

const cacheState = {
  dir: '',
  checkedAtMs: 0,
  mtimes: {},
  accounts: {},
  keywords: {},
  redidToUid: {},
  syncState: null,
  indexes: null,
};

function isTestRuntime() {
  return (
    process.env.NODE_ENV === 'test' ||
    process.execArgv.includes('--test') ||
    process.argv.some((a) => String(a).includes('.test.'))
  );
}

export function isJustOneBatchEnabled(integrationConfig) {
  if (typeof integrationConfig?.justOneBatchEnabled === 'boolean') {
    return integrationConfig.justOneBatchEnabled;
  }
  return (
    process.env.JUSTONEAPI_BATCH_ENABLED === 'true' ||
    process.env.JUSTONEAPI_BATCH_ENABLED === '1'
  );
}

export function setExternalXhsCacheDir(dir) {
  customCacheDir = dir ? String(dir).trim() : '';
  cacheState.checkedAtMs = 0;
  cacheState.mtimes = {};
  cacheState.accounts = {};
  cacheState.keywords = {};
  cacheState.redidToUid = {};
  cacheState.syncState = null;
  cacheState.indexes = null;
  cacheState.dir = customCacheDir;
}

export function resetExternalXhsCacheDir() {
  customCacheDir = null;
  cacheState.checkedAtMs = 0;
  cacheState.mtimes = {};
  cacheState.accounts = {};
  cacheState.keywords = {};
  cacheState.redidToUid = {};
  cacheState.syncState = null;
  cacheState.indexes = null;
  cacheState.dir = '';
}

export function resolveExternalXhsCacheDir() {
  if (customCacheDir !== null) return customCacheDir;
  if (process.env.XHS_CACHE_DIR && process.env.XHS_CACHE_DIR.trim()) {
    return process.env.XHS_CACHE_DIR.trim();
  }
  if (isTestRuntime()) return '';
  return DEFAULT_CACHE_DIR;
}

export function toCacheMediaUrl(relPath) {
  const clean = String(relPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '');
  if (!clean) return '';
  const coverMatch = COVER_PATH_RE.exec(clean);
  if (coverMatch) return `/xhs-cache-media/covers/${coverMatch[1]}`;
  const noteImgMatch = NOTE_IMG_PATH_RE.exec(clean);
  if (noteImgMatch) return `/xhs-cache-media/notes/${noteImgMatch[1]}/${noteImgMatch[2]}`;
  return '';
}

function normKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
}

function normNick(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[\s_()（）【】[\]·•|｜:：,，/\\-]+/g, '');
}

function normKw(raw) {
  return String(raw || '')
    .replace(/^#/, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function compactKw(raw) {
  return String(raw || '')
    .replace(/^#/, '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

function extractProfileUid(raw) {
  const m = String(raw || '').match(/\/user\/profile\/([0-9a-fA-F]{24,29})/);
  return m ? m[1].toLowerCase() : '';
}

function extractFirstUrl(raw) {
  const m = String(raw || '').match(/https?:\/\/[^\s，,。；;、]+/i);
  return m ? m[0] : '';
}

function isExplicitIdCandidate(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/https?:\/\//i.test(s) || /xiaohongshu\.com|xhslink\.com/i.test(s)) return true;
  if (/^[0-9a-f]{24,29}$/i.test(s)) return true;
  if (/^[a-z0-9_.-]{5,}$/i.test(s) && !/[\u4e00-\u9fa5]/.test(s)) return true;
  return false;
}

function normalizeNumber(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, Math.round(val));
  const s = String(val ?? '').trim();
  if (!s) return 0;
  if (s.includes('万')) {
    const n = Number(s.replace(/[^\d.]/g, ''));
    return Number.isFinite(n) ? Math.round(n * 10000) : 0;
  }
  const n = Number(s.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function normalizeAccountNote(n, fallbackAuthor = '', fallbackUid = '') {
  if (!n || typeof n !== 'object') return null;
  const noteId = String(n.noteId || n.id || n.note_id || '').trim();
  if (!noteId) return null;
  const localCoverUrl = toCacheMediaUrl(n.localCoverPath || '');
  const originCoverUrl = String(n.coverUrl || n.originCoverUrl || '').trim();
  const coverUrl = localCoverUrl || originCoverUrl;
  const localImages = (Array.isArray(n.localImagePaths) ? n.localImagePaths : [])
    .map(toCacheMediaUrl)
    .filter(Boolean);
  const existingImages = Array.isArray(n.images)
    ? n.images.map((u) => String(u || '').trim()).filter(Boolean)
    : [];
  const images =
    localImages.length > 0
      ? localImages
      : existingImages.length > 0
        ? existingImages
        : coverUrl
          ? [coverUrl]
          : [];
  const fullDesc = String(n.fullDesc || n.desc || n.descSnippet || '').trim();
  const videoTranscript = String(
    n.videoTranscript || n.transcript || n.asrText || n.subtitleText || ''
  ).trim();
  const descSnippet = String(n.descSnippet || fullDesc || videoTranscript)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  const rawTime = Number(n.createTime ?? n.create_time ?? 0);
  const createTime =
    Number.isFinite(rawTime) && rawTime > 0
      ? rawTime > 1e12
        ? Math.floor(rawTime / 1000)
        : Math.floor(rawTime)
      : 0;
  const topComments = Array.isArray(n.topComments) ? n.topComments : [];
  const tags = extractTagsFromText(`${fullDesc}\n${videoTranscript}`, n.tags);
  const detailSynced = Boolean(
    n.detailSynced || hasRichNoteContent({ fullDesc, videoTranscript, topComments })
  );
  const contentCompleteness = getContentCompleteness({
    fullDesc,
    videoTranscript,
    topComments,
    detailSynced: n.detailSynced,
  });

  return {
    noteId,
    title: String(n.title || descSnippet.slice(0, 32) || '（无标题日常笔记）').trim(),
    type: n.type === 'video' || n.noteType === 'video' ? 'video' : 'normal',
    likes: normalizeNumber(n.likes ?? n.metrics?.likes ?? 0),
    collected: normalizeNumber(n.collected ?? n.collected_count ?? n.metrics?.collected ?? 0),
    comments: normalizeNumber(n.comments ?? n.comments_count ?? n.metrics?.comments ?? 0),
    coverUrl,
    ...(localCoverUrl ? { localCoverUrl } : {}),
    ...(originCoverUrl ? { originCoverUrl } : {}),
    ...(images.length > 0 ? { images } : {}),
    descSnippet,
    ...(fullDesc ? { fullDesc } : {}),
    ...(videoTranscript ? { videoTranscript } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    detailSynced,
    contentCompleteness,
    noteUrl: String(n.noteUrl || `https://www.xiaohongshu.com/explore/${noteId}`).trim(),
    createTime,
    timeDesc: String(n.timeDesc || n.time_desc || '').trim(),
    authorNickname: String(n.authorNickname || fallbackAuthor || '').trim(),
    ...(fallbackUid ? { authorUserId: fallbackUid } : {}),
    topComments,
  };
}

function normalizeKeywordItem(n, sourceQuery = '') {
  if (!n || typeof n !== 'object') return null;
  const noteId = String(n.xhsNoteId || n.noteId || n.id || '').trim();
  if (!noteId) return null;
  const localCoverUrl = toCacheMediaUrl(n.localCoverPath || '');
  const originCoverUrl = String(n.coverUrl || n.originCoverUrl || '').trim();
  const coverUrl = localCoverUrl || originCoverUrl;
  const localImages = (Array.isArray(n.localImagePaths) ? n.localImagePaths : [])
    .map(toCacheMediaUrl)
    .filter(Boolean);
  const images = localImages.length > 0 ? localImages : coverUrl ? [coverUrl] : [];
  const fullDesc = String(n.fullDesc || n.desc || n.descSnippet || '').trim();
  const videoTranscript = String(
    n.videoTranscript || n.transcript || n.asrText || n.subtitleText || ''
  ).trim();
  const descSnippet = String(n.descSnippet || fullDesc || videoTranscript)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  const likes = normalizeNumber(n.metrics?.likes ?? n.likes ?? 0);
  const collected = normalizeNumber(n.metrics?.collected ?? n.collected ?? 0);
  const comments = normalizeNumber(n.metrics?.comments ?? n.comments ?? 0);
  const rawTime = Number(n.createTime ?? n.create_time ?? 0);
  const createTime =
    Number.isFinite(rawTime) && rawTime > 0
      ? rawTime > 1e12
        ? Math.floor(rawTime / 1000)
        : Math.floor(rawTime)
      : 0;
  const topComments = Array.isArray(n.topComments) ? n.topComments : [];
  const tags = extractTagsFromText(`${fullDesc}\n${videoTranscript}`, n.tags);
  const detailSynced = Boolean(
    n.detailSynced || hasRichNoteContent({ fullDesc, videoTranscript, topComments })
  );
  const contentCompleteness = getContentCompleteness({
    fullDesc,
    videoTranscript,
    topComments,
    detailSynced: n.detailSynced,
  });
  const noteType = n.noteType === 'video' || n.type === 'video' ? 'video' : 'normal';

  return {
    sourceKind: 'keyword',
    sourceQuery: String(n.sourceQuery || sourceQuery || '').trim(),
    xhsNoteId: noteId,
    noteId,
    noteUrl: String(n.noteUrl || `https://www.xiaohongshu.com/explore/${noteId}`).trim(),
    authorNickname: String(n.authorNickname || '').trim(),
    title: String(n.title || descSnippet.slice(0, 32) || '').trim().slice(0, 80),
    descSnippet,
    ...(fullDesc ? { fullDesc } : {}),
    ...(videoTranscript ? { videoTranscript } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    detailSynced,
    contentCompleteness,
    coverUrl,
    ...(localCoverUrl ? { localCoverUrl } : {}),
    ...(originCoverUrl ? { originCoverUrl } : {}),
    ...(images.length > 0 ? { images } : {}),
    noteType,
    type: noteType,
    createTime,
    timeDesc: String(n.timeDesc || '').trim(),
    metrics: { likes, collected, comments },
    likes,
    collected,
    comments,
    topComments,
  };
}

function noteRichnessScore(note) {
  if (!note) return -1;
  let score = 0;
  if (note.fullDesc && note.fullDesc.length > 0) score += 1000 + Math.min(500, note.fullDesc.length);
  if (note.videoTranscript && note.videoTranscript.length > 0) {
    score += 800 + Math.min(400, note.videoTranscript.length);
  }
  if (Array.isArray(note.tags) && note.tags.length > 0) score += 50 + Math.min(20, note.tags.length);
  if (Array.isArray(note.images) && note.images.length > 1) score += 500 + note.images.length;
  else if (Array.isArray(note.images) && note.images.length === 1) score += 10;
  if (note.localCoverUrl) score += 20;
  if (Array.isArray(note.topComments) && note.topComments.length > 0) {
    score += 200 + note.topComments.length;
  }
  return score;
}

function buildIndexes() {
  const byUid = new Map();
  const byRedId = new Map();
  const byRedidMap = new Map();
  const byRawInput = new Map();
  const byNick = new Map();
  const byNoteId = new Map();
  const byKwExact = new Map();
  const byKwCompact = new Map();
  const byKwCore = new Map();
  const byKwCoreCompact = new Map();
  const normalizedAccounts = new Map();
  const normalizedKeywords = new Map();

  const recordNote = (note) => {
    if (!note || !note.noteId) return;
    const prev = byNoteId.get(note.noteId);
    if (!prev || noteRichnessScore(note) > noteRichnessScore(prev)) {
      byNoteId.set(note.noteId, note);
    }
  };

  // Pass 1: Normalize accounts & claim authoritative byUid and byRedId keys first
  const entries = Object.entries(cacheState.accounts || {});
  for (const [entryKey, raw] of entries) {
    if (!raw || typeof raw !== 'object') continue;
    const uid = String(raw.xhsUserId || entryKey || '').trim();
    const uidLower = uid.toLowerCase();
    const redId = String(raw.redId || raw.profileSnapshot?.redId || '').trim();
    const redIdLower = redId.toLowerCase();
    const profileSnapshot = raw.profileSnapshot ? { ...raw.profileSnapshot } : null;
    if (profileSnapshot && redId && !profileSnapshot.redId) {
      profileSnapshot.redId = redId;
    }
    const authorNick = String(profileSnapshot?.nickname || '').trim();
    const rawList =
      Array.isArray(raw.archivedNotes) && raw.archivedNotes.length > 0
        ? raw.archivedNotes
        : Array.isArray(raw.recentNotesSample)
          ? raw.recentNotesSample
          : [];
    const normalizedNotes = rawList
      .map((n) => normalizeAccountNote(n, authorNick, uid))
      .filter(Boolean);
    for (const n of normalizedNotes) recordNote(n);

    const record = {
      key: entryKey,
      xhsUserId: uid,
      redId,
      profileSnapshot,
      archivedNotes: normalizedNotes,
      recentNotesSample: normalizedNotes.slice(0, MAX_RECENT_SAMPLE_NOTES),
      cachedAt: String(raw.cachedAt || raw.lastSyncedAt || '').trim(),
      lastSyncedMs: Number(raw.cachedAtMs || raw.lastSyncedMs || 0),
      rawInputs: Array.isArray(raw.rawInputs) ? raw.rawInputs : [],
      cacheEntry: raw,
    };
    normalizedAccounts.set(entryKey, record);

    if (uidLower) byUid.set(uidLower, record);
    if (redIdLower) byRedId.set(redIdLower, record);
    const nickKey = normNick(authorNick);
    if (nickKey && !byNick.has(nickKey)) byNick.set(nickKey, record);
  }

  // Pass 2: Populate redid_to_uid mapping (excluding keys pointing to invalid UIDs)
  for (const [rawK, targetUid] of Object.entries(cacheState.redidToUid || {})) {
    const uidLower = String(targetUid || '').trim().toLowerCase();
    if (!uidLower || !byUid.has(uidLower)) continue;
    const k1 = String(rawK || '').trim().toLowerCase();
    const k2 = normKey(rawK);
    const k3 = normNick(rawK);
    if (k1) byRedidMap.set(k1, uidLower);
    if (k2) byRedidMap.set(k2, uidLower);
    if (k3 && isExplicitIdCandidate(rawK)) byRedidMap.set(k3, uidLower);
  }

  // Pass 3: Populate byRawInput ONLY for keys NOT already claimed by byUid or byRedId
  // Prevents stale rawInputs collisions (e.g. one account's rawInputs holding another's redId)
  for (const record of normalizedAccounts.values()) {
    for (const r of record.rawInputs) {
      const k = normKey(r);
      if (!k) continue;
      if (byUid.has(k) || byRedId.has(k)) continue;
      if (!byRawInput.has(k)) byRawInput.set(k, record);
      const rawLower = String(r || '').trim().toLowerCase();
      if (rawLower && !byUid.has(rawLower) && !byRedId.has(rawLower) && !byRawInput.has(rawLower)) {
        byRawInput.set(rawLower, record);
      }
    }
  }

  // Pass 4: Normalize keywords & build exact / compact / prefix-tolerant core indexes
  for (const [rawKey, entry] of Object.entries(cacheState.keywords || {})) {
    if (!entry || typeof entry !== 'object') continue;
    const labelKey = String(entry.keyword || rawKey || '').replace(/^#/, '').trim();
    if (!labelKey) continue;
    const rawItems =
      Array.isArray(entry.items) && entry.items.length > 0
        ? entry.items
        : Array.isArray(entry.archivedItems)
          ? entry.archivedItems
          : [];
    const items = rawItems.map((it) => normalizeKeywordItem(it, labelKey)).filter(Boolean);
    for (const it of items) {
      recordNote({
        noteId: it.xhsNoteId,
        title: it.title,
        type: it.noteType,
        likes: it.likes,
        collected: it.collected,
        comments: it.comments,
        coverUrl: it.coverUrl,
        ...(it.localCoverUrl ? { localCoverUrl: it.localCoverUrl } : {}),
        ...(it.originCoverUrl ? { originCoverUrl: it.originCoverUrl } : {}),
        ...(it.images ? { images: it.images } : {}),
        descSnippet: it.descSnippet,
        ...(it.fullDesc ? { fullDesc: it.fullDesc } : {}),
        ...(it.videoTranscript ? { videoTranscript: it.videoTranscript } : {}),
        ...(Array.isArray(it.tags) && it.tags.length > 0 ? { tags: it.tags } : {}),
        detailSynced: Boolean(it.detailSynced),
        contentCompleteness: it.contentCompleteness || 'title_only',
        noteUrl: it.noteUrl,
        createTime: it.createTime,
        timeDesc: it.timeDesc,
        authorNickname: it.authorNickname,
        topComments: it.topComments,
      });
    }
    const kwRec = {
      matchedKey: rawKey,
      keyword: labelKey,
      items,
      lastSyncedAt: String(entry.lastSyncedAt || '').trim(),
      lastSyncedMs: Number(entry.lastSyncedMs || 0),
    };
    normalizedKeywords.set(rawKey, kwRec);

    const kNorm = normKw(rawKey);
    const kComp = compactKw(rawKey);
    if (kNorm && !byKwExact.has(kNorm)) byKwExact.set(kNorm, kwRec);
    if (kComp && !byKwCompact.has(kComp)) byKwCompact.set(kComp, kwRec);
    const labelNorm = normKw(labelKey);
    const labelComp = compactKw(labelKey);
    if (labelNorm && !byKwExact.has(labelNorm)) byKwExact.set(labelNorm, kwRec);
    if (labelComp && !byKwCompact.has(labelComp)) byKwCompact.set(labelComp, kwRec);

    const parts = normKw(labelKey).split(' ').filter(Boolean);
    if (parts.length >= 2) {
      const core = parts.slice(1).join(' ');
      const coreComp = compactKw(core);
      if (core && !byKwCore.has(core)) byKwCore.set(core, kwRec);
      if (coreComp && !byKwCoreCompact.has(coreComp)) byKwCoreCompact.set(coreComp, kwRec);
    }
  }

  return {
    byUid,
    byRedId,
    byRedidMap,
    byRawInput,
    byNick,
    byNoteId,
    byKwExact,
    byKwCompact,
    byKwCore,
    byKwCoreCompact,
    normalizedAccounts,
    normalizedKeywords,
  };
}

function readJsonIfChanged(dir, filename, stateField) {
  const fullPath = path.join(dir, filename);
  let stat;
  try {
    stat = fs.statSync(fullPath);
  } catch {
    if (cacheState.mtimes[filename] !== -1) {
      cacheState.mtimes[filename] = -1;
      cacheState[stateField] = stateField === 'syncState' ? null : {};
      return true;
    }
    return false;
  }
  if (!stat.isFile()) return false;
  if (cacheState.mtimes[filename] === stat.mtimeMs) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      cacheState[stateField] = parsed;
      cacheState.mtimes[filename] = stat.mtimeMs;
      return true;
    }
  } catch (err) {
    console.warn(`[externalXhsCacheService] Failed to parse ${filename}:`, err?.message);
  }
  return false;
}

function ensureLoaded({ forceCheck = false } = {}) {
  const dir = resolveExternalXhsCacheDir();
  if (!dir) return null;

  const dirChanged = cacheState.dir !== dir;
  if (dirChanged) {
    cacheState.dir = dir;
    cacheState.checkedAtMs = 0;
    cacheState.mtimes = {};
    cacheState.accounts = {};
    cacheState.keywords = {};
    cacheState.redidToUid = {};
    cacheState.syncState = null;
    cacheState.indexes = null;
  }

  const now = Date.now();
  if (!forceCheck && cacheState.indexes && now - cacheState.checkedAtMs < STAT_THROTTLE_MS) {
    return cacheState.indexes;
  }
  cacheState.checkedAtMs = now;

  let changed = false;
  if (readJsonIfChanged(dir, 'xhs_account_cache.json', 'accounts')) changed = true;
  if (readJsonIfChanged(dir, 'xhs_keyword_cache.json', 'keywords')) changed = true;
  if (readJsonIfChanged(dir, 'redid_to_uid.json', 'redidToUid')) changed = true;
  if (readJsonIfChanged(dir, 'sync_state.json', 'syncState')) changed = true;

  if (changed || !cacheState.indexes) {
    cacheState.indexes = buildIndexes();
  }
  return cacheState.indexes;
}

export function reloadExternalXhsCache() {
  return ensureLoaded({ forceCheck: true });
}

export function serveExternalXhsCacheMedia(req, res, pathname) {
  if (!pathname || !pathname.startsWith('/xhs-cache-media/')) return false;
  const sendNotFound = () => {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'File not found' }));
    return true;
  };
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return sendNotFound();
  }
  if (decodedPath.includes('..') || decodedPath.includes('\0')) {
    return sendNotFound();
  }

  let subPath = '';
  const coverMatch = URL_COVER_RE.exec(decodedPath);
  const noteImgMatch = URL_NOTE_IMG_RE.exec(decodedPath);
  if (coverMatch) {
    subPath = path.join('covers', coverMatch[1]);
  } else if (noteImgMatch) {
    subPath = path.join('notes', noteImgMatch[1], noteImgMatch[2]);
  } else {
    return sendNotFound();
  }

  const cacheDir = resolveExternalXhsCacheDir();
  if (!cacheDir) return sendNotFound();

  const mediaRoot = path.resolve(cacheDir, 'media');
  const targetPath = path.resolve(mediaRoot, subPath);
  if (!targetPath.startsWith(mediaRoot + path.sep)) return sendNotFound();

  let stat;
  try {
    stat = fs.statSync(targetPath);
  } catch {
    return sendNotFound();
  }
  if (!stat.isFile()) return sendNotFound();

  const ext = path.extname(targetPath).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  const stream = fs.createReadStream(targetPath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'File not found' }));
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
  return true;
}

function formatAccountHit(rec) {
  return {
    hit: true,
    isNegativeEmpty: false,
    isZeroNotesSynced: rec.archivedNotes.length === 0,
    source: 'external_xhs_cache',
    xhsUserId: rec.xhsUserId,
    redId: rec.redId,
    profileSnapshot: rec.profileSnapshot,
    recentNotesSample: rec.recentNotesSample,
    archivedNotes: rec.archivedNotes,
    cachedAt: rec.cachedAt,
    lastSyncedMs: rec.lastSyncedMs,
    cacheEntry: rec.cacheEntry,
  };
}

export function findExternalCachedAccount({
  rawInput = '',
  xhsUserId = '',
  creator = null,
} = {}) {
  const idx = ensureLoaded();
  if (!idx) return { hit: false };

  const candidates = [
    xhsUserId,
    creator?.xhsDiagnosis?.xhsUserId,
    rawInput,
    creator?.xhsAccountId,
    creator?.xhsHandle,
    creator?.name,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  if (candidates.length === 0) return { hit: false };

  const expandedIds = [];
  const rawSet = new Set();
  for (const c of candidates) {
    const uidFromUrl = extractProfileUid(c);
    if (uidFromUrl) expandedIds.push(uidFromUrl);
    const firstUrl = extractFirstUrl(c);
    if (firstUrl) {
      const nu = normKey(firstUrl);
      if (nu && !rawSet.has(nu)) {
        rawSet.add(nu);
        expandedIds.push(firstUrl);
      }
    }
    const cleaned = c.replace(/^@+/, '').trim();
    if (cleaned && !rawSet.has(cleaned.toLowerCase())) {
      rawSet.add(cleaned.toLowerCase());
      expandedIds.push(cleaned);
    }
  }

  // 1) Exact byUid match
  for (const c of expandedIds) {
    const k = normKey(c);
    if (k && idx.byUid.has(k)) return formatAccountHit(idx.byUid.get(k));
  }

  // 2) Exact byRedId match
  for (const c of expandedIds) {
    const k = normKey(c);
    if (k && idx.byRedId.has(k)) return formatAccountHit(idx.byRedId.get(k));
  }

  // 3) redid_to_uid.json lookup -> byUid
  for (const c of expandedIds) {
    const k1 = String(c || '').trim().toLowerCase();
    const k2 = normKey(c);
    const targetUid = idx.byRedidMap.get(k1) || idx.byRedidMap.get(k2);
    if (targetUid && idx.byUid.has(targetUid)) {
      return formatAccountHit(idx.byUid.get(targetUid));
    }
  }

  // 4) Collision-safe byRawInput match (never overrides byUid/byRedId ownership)
  for (const c of expandedIds) {
    const k1 = String(c || '').trim().toLowerCase();
    const k2 = normKey(c);
    if (k1 && idx.byRawInput.has(k1)) return formatAccountHit(idx.byRawInput.get(k1));
    if (k2 && idx.byRawInput.has(k2)) return formatAccountHit(idx.byRawInput.get(k2));
  }

  // 5) Normalized nickname match ONLY when no explicit account ID/URL/redId was supplied
  const explicitIds = [
    xhsUserId,
    creator?.xhsDiagnosis?.xhsUserId,
    rawInput,
    creator?.xhsAccountId,
  ]
    .map((v) => String(v || '').trim())
    .filter(isExplicitIdCandidate);
  if (explicitIds.length === 0) {
    for (const c of candidates) {
      const nk = normNick(c);
      if (nk && idx.byNick.has(nk)) {
        return formatAccountHit(idx.byNick.get(nk));
      }
    }
  }

  return { hit: false };
}

export function findExternalCachedKeyword(keyword) {
  const clean = String(keyword || '').replace(/^#/, '').trim();
  if (!clean) return { hit: false };
  const idx = ensureLoaded();
  if (!idx) return { hit: false };

  const qNorm = normKw(clean);
  const qComp = compactKw(clean);

  // 1) Exact match
  let match = idx.byKwExact.get(qNorm) || null;
  // 2) Space-stripped exact match
  if (!match && qComp) match = idx.byKwCompact.get(qComp) || null;
  // 3) Prefix-tolerant core match (e.g. "油痘肌" -> "护肤 油痘肌")
  if (!match && qNorm) match = idx.byKwCore.get(qNorm) || null;
  if (!match && qComp) match = idx.byKwCoreCompact.get(qComp) || null;
  // 4) Reverse: user typed "护肤 避坑", cached key is "避坑"
  if (!match && qNorm) {
    const parts = qNorm.split(' ').filter(Boolean);
    if (parts.length >= 2) {
      const core = parts.slice(1).join(' ');
      const coreComp = compactKw(core);
      match =
        idx.byKwExact.get(core) ||
        idx.byKwCompact.get(coreComp) ||
        idx.byKwCore.get(core) ||
        idx.byKwCoreCompact.get(coreComp) ||
        null;
    }
  }

  if (!match) return { hit: false };
  return {
    hit: true,
    matchedKey: match.matchedKey,
    keyword: match.keyword,
    status: 'ready',
    source: 'external_xhs_cache',
    items: match.items,
    lastSyncedAt: match.lastSyncedAt,
    lastSyncedMs: match.lastSyncedMs,
  };
}

export function findExternalCachedNoteById(noteId) {
  const cleanId = String(noteId || '').trim();
  if (!cleanId) return null;
  const idx = ensureLoaded();
  if (!idx) return null;
  const found = idx.byNoteId.get(cleanId);
  return found ? { ...found } : null;
}

export function getExternalCacheCatalog() {
  const dir = resolveExternalXhsCacheDir();
  const idx = ensureLoaded();
  if (!dir || !idx) {
    return {
      available: false,
      lastSyncedAt: '',
      accounts: [],
      keywords: [],
    };
  }

  const accounts = Array.from(idx.normalizedAccounts.values())
    .map((rec) => {
      const richNoteCount = rec.archivedNotes.filter(
        (n) => Boolean(n.fullDesc) || (Array.isArray(n.images) && n.images.length > 1)
      ).length;
      return {
        xhsUserId: rec.xhsUserId,
        redId: rec.redId,
        nickname: String(rec.profileSnapshot?.nickname || rec.redId || rec.xhsUserId).trim(),
        bio: String(rec.profileSnapshot?.bio || '').trim(),
        followersText: String(rec.profileSnapshot?.followersText || '').trim(),
        avatarUrl: String(rec.profileSnapshot?.avatarUrl || '').trim(),
        noteCount: rec.archivedNotes.length,
        richNoteCount,
        cachedAt: rec.cachedAt,
      };
    })
    .sort((a, b) => {
      if (b.noteCount !== a.noteCount) return b.noteCount - a.noteCount;
      return a.nickname.localeCompare(b.nickname, 'zh-CN');
    });

  const keywords = Array.from(idx.normalizedKeywords.values())
    .map((kw) => {
      const displayLabel = kw.keyword.replace(/^护肤\s+/, '').trim() || kw.keyword;
      return {
        keyword: kw.keyword,
        displayLabel,
        itemCount: kw.items.length,
        lastSyncedAt: kw.lastSyncedAt,
      };
    })
    .sort((a, b) => {
      if (b.itemCount !== a.itemCount) return b.itemCount - a.itemCount;
      return a.displayLabel.localeCompare(b.displayLabel, 'zh-CN');
    });

  return {
    available: accounts.length > 0 || keywords.length > 0 || Boolean(cacheState.syncState),
    lastSyncedAt: String(
      cacheState.syncState?.lastRunAt ||
        cacheState.syncState?.lastSummary?.finishedAt ||
        accounts.find((a) => a.cachedAt)?.cachedAt ||
        keywords.find((k) => k.lastSyncedAt)?.lastSyncedAt ||
        ''
    ),
    accounts,
    keywords,
  };
}
