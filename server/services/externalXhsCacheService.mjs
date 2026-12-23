import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  deduplicateBodyText,
  extractTagsFromText,
  getContentCompleteness,
  hasRichNoteContent,
} from './noteDigestService.mjs';
import { getBeijingNow } from '../utils/time.mjs';

const DEFAULT_CACHE_DIR = '/root/apps/showme-xhs-cache';
const DELTA_FILENAME = 'showme_delta_notes.json';
const CRAWLER_FILES = [
  'xhs_account_cache.json',
  'xhs_keyword_cache.json',
  'xhs_discovered_cache.json',
  'redid_to_uid.json',
  'sync_state.json',
];
const ABSORBED_PRUNE_MS = 7 * 24 * 3600 * 1000;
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
  fileSigs: {},
  accounts: {},
  keywords: {},
  discovered: {},
  redidToUid: {},
  syncState: null,
  delta: null,
  indexes: null,
  lastNoteFingerprints: new Map(),
  lastNoteFingerprintsInitialized: false,
  lastDiffSourceSignature: '',
};

function resetCacheState(dir = '') {
  cacheState.dir = dir;
  cacheState.checkedAtMs = 0;
  cacheState.fileSigs = {};
  cacheState.accounts = {};
  cacheState.keywords = {};
  cacheState.discovered = {};
  cacheState.redidToUid = {};
  cacheState.syncState = null;
  cacheState.delta = null;
  cacheState.indexes = null;
  cacheState.lastNoteFingerprints = new Map();
  cacheState.lastNoteFingerprintsInitialized = false;
  cacheState.lastDiffSourceSignature = '';
}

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
  resetCacheState(customCacheDir);
}

export function resetExternalXhsCacheDir() {
  customCacheDir = null;
  resetCacheState('');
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

export function noteRichnessScore(note) {
  if (!note) return -1;
  let score = 0;
  const fullDesc = String(note.fullDesc || '').trim();
  const transcript = String(note.videoTranscript || '').trim();
  if (fullDesc.length > 0) score += 1000 + Math.min(500, [...fullDesc].length);
  if (transcript.length > 0) {
    score += 800 + Math.min(400, [...transcript].length);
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

function mergeCommentsUnion(listA = [], listB = [], maxItems = 15) {
  const byKey = new Map();
  for (const raw of [...(Array.isArray(listA) ? listA : []), ...(Array.isArray(listB) ? listB : [])]) {
    if (!raw) continue;
    const content = typeof raw === 'string' ? raw.trim() : String(raw.content || raw.text || '').trim();
    if (!content) continue;
    const key = content.replace(/\s+/g, '').toLowerCase();
    const likes = Math.max(
      0,
      Number(typeof raw === 'object' ? raw.likes ?? raw.like_count ?? 0 : 0) || 0
    );
    const authorNickname = String(typeof raw === 'object' ? raw.authorNickname || '' : '').trim();
    const prev = byKey.get(key);
    if (!prev || likes > prev.likes) {
      byKey.set(key, { content, likes, ...(authorNickname ? { authorNickname } : {}) });
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => b.likes - a.likes)
    .slice(0, maxItems);
}

function isLocalMediaUrl(url) {
  const s = String(url || '').trim();
  return s.startsWith('/xhs-cache-media/') || s.startsWith('/uploads/xhs-covers/');
}

function pickPreferredUrl(...candidates) {
  const valid = candidates.map((u) => String(u || '').trim()).filter(Boolean);
  if (valid.length === 0) return '';
  const xhsLocal = valid.find((u) => u.startsWith('/xhs-cache-media/'));
  if (xhsLocal) return xhsLocal;
  const uploadLocal = valid.find((u) => u.startsWith('/uploads/xhs-covers/'));
  if (uploadLocal) return uploadLocal;
  return valid[0];
}

function pickPreferredImages(listA = [], listB = []) {
  const norm = (list) =>
    Array.isArray(list) ? list.map((u) => String(u || '').trim()).filter(Boolean) : [];
  const a = norm(listA);
  const b = norm(listB);
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const aLocal = a.some(isLocalMediaUrl) ? 1 : 0;
  const bLocal = b.some(isLocalMediaUrl) ? 1 : 0;
  if (bLocal !== aLocal) return bLocal > aLocal ? b : a;
  return b.length > a.length ? b : a;
}

export function mergeRichestNoteFields(base, incoming) {
  if (!base && !incoming) return null;
  if (!base) return { ...incoming };
  if (!incoming) return { ...base };

  const baseFull = String(base.fullDesc || '').trim();
  const incFull = String(incoming.fullDesc || '').trim();
  const baseFullLen = [...deduplicateBodyText(baseFull)].length;
  const incFullLen = [...deduplicateBodyText(incFull)].length;
  const fullDesc = incFullLen > baseFullLen ? incFull : baseFull || incFull;

  const baseTrans = String(base.videoTranscript || base.transcript || base.asrText || '').trim();
  const incTrans = String(incoming.videoTranscript || incoming.transcript || incoming.asrText || '').trim();
  const videoTranscript = [...incTrans].length > [...baseTrans].length ? incTrans : baseTrans || incTrans;

  const tags = extractTagsFromText(`${fullDesc}\n${videoTranscript}`, [
    ...(Array.isArray(base.tags) ? base.tags : []),
    ...(Array.isArray(incoming.tags) ? incoming.tags : []),
  ]);
  const topComments = mergeCommentsUnion(base.topComments, incoming.topComments, 15);

  const localCoverUrl = pickPreferredUrl(base.localCoverUrl, incoming.localCoverUrl);
  const originCoverUrl = String(base.originCoverUrl || incoming.originCoverUrl || '').trim();
  const coverUrl = pickPreferredUrl(localCoverUrl, base.coverUrl, incoming.coverUrl, originCoverUrl);
  const images = pickPreferredImages(base.images, incoming.images);
  const finalImages = images.length > 0 ? images : coverUrl ? [coverUrl] : [];

  const likes = Math.max(
    normalizeNumber(base.metrics?.likes ?? base.likes ?? 0),
    normalizeNumber(incoming.metrics?.likes ?? incoming.likes ?? 0)
  );
  const collected = Math.max(
    normalizeNumber(base.metrics?.collected ?? base.collected ?? 0),
    normalizeNumber(incoming.metrics?.collected ?? incoming.collected ?? 0)
  );
  const comments = Math.max(
    normalizeNumber(base.metrics?.comments ?? base.comments ?? 0),
    normalizeNumber(incoming.metrics?.comments ?? incoming.comments ?? 0)
  );

  const baseTitle = String(base.title || '').trim();
  const incTitle = String(incoming.title || '').trim();
  const isPlaceholder = (t) => !t || t === '（无标题日常笔记）' || t === '参考爆款';
  const title =
    !isPlaceholder(incTitle) && (isPlaceholder(baseTitle) || [...incTitle].length > [...baseTitle].length)
      ? incTitle
      : baseTitle || incTitle;

  const descSnippet = String(base.descSnippet || incoming.descSnippet || fullDesc || videoTranscript)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);

  const detailSynced = Boolean(
    base.detailSynced ||
      incoming.detailSynced ||
      hasRichNoteContent({ fullDesc, videoTranscript, topComments })
  );
  const contentCompleteness = getContentCompleteness({
    fullDesc,
    videoTranscript,
    topComments,
    detailSynced,
  });

  const noteId = String(base.noteId || base.xhsNoteId || incoming.noteId || incoming.xhsNoteId || '').trim();
  const noteType =
    base.type === 'video' ||
    base.noteType === 'video' ||
    incoming.type === 'video' ||
    incoming.noteType === 'video'
      ? 'video'
      : 'normal';
  const createTime = Number(base.createTime || 0) > 0 ? Number(base.createTime) : Number(incoming.createTime || 0);

  return {
    ...base,
    ...incoming,
    ...(noteId ? { noteId, xhsNoteId: noteId } : {}),
    title,
    type: noteType,
    noteType,
    likes,
    collected,
    comments,
    metrics: { likes, collected, comments },
    coverUrl,
    ...(localCoverUrl ? { localCoverUrl } : {}),
    ...(originCoverUrl ? { originCoverUrl } : {}),
    ...(finalImages.length > 0 ? { images: finalImages } : {}),
    descSnippet,
    ...(fullDesc ? { fullDesc } : {}),
    ...(videoTranscript ? { videoTranscript } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    topComments,
    detailSynced,
    contentCompleteness,
    createTime,
    timeDesc: String(base.timeDesc || incoming.timeDesc || '').trim(),
    authorNickname: String(base.authorNickname || incoming.authorNickname || '').trim(),
    authorUserId: String(base.authorUserId || incoming.authorUserId || '').trim(),
    noteUrl: String(
      base.noteUrl || incoming.noteUrl || (noteId ? `https://www.xiaohongshu.com/explore/${noteId}` : '')
    ).trim(),
    sourceUrl: String(
      base.sourceUrl ||
        incoming.sourceUrl ||
        base.noteUrl ||
        incoming.noteUrl ||
        (noteId ? `https://www.xiaohongshu.com/explore/${noteId}` : '')
    ).trim(),
    ...(base.styleBreakdown || incoming.styleBreakdown
      ? { styleBreakdown: incoming.styleBreakdown || base.styleBreakdown }
      : {}),
    ...(base.fetchedAt || incoming.fetchedAt
      ? { fetchedAt: incoming.fetchedAt || base.fetchedAt }
      : {}),
  };
}

function buildIndexes() {
  const byUid = new Map();
  const byRedId = new Map();
  const byRedidMap = new Map();
  const byRawInput = new Map();
  const byNick = new Map();
  const byNoteId = new Map();
  const crawlerByNoteId = new Map();
  const byKwExact = new Map();
  const byKwCompact = new Map();
  const byKwCore = new Map();
  const byKwCoreCompact = new Map();
  const normalizedAccounts = new Map();
  const normalizedKeywords = new Map();

  const recordNote = (note, { crawler = true } = {}) => {
    if (!note || !note.noteId) return;
    if (crawler) {
      const prevC = crawlerByNoteId.get(note.noteId);
      crawlerByNoteId.set(note.noteId, prevC ? mergeRichestNoteFields(prevC, note) : note);
    }
    const prev = byNoteId.get(note.noteId);
    byNoteId.set(note.noteId, prev ? mergeRichestNoteFields(prev, note) : note);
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

  // Pass 4b: Merge discovered accounts (lower precedence than core xhs_account_cache.json; excluded from catalog.accounts)
  for (const [entryKey, raw] of Object.entries(cacheState.discovered || {})) {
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
    for (const n of normalizedNotes) recordNote(n, { crawler: true });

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
    if (uidLower && !byUid.has(uidLower)) byUid.set(uidLower, record);
    if (redIdLower && !byRedId.has(redIdLower)) byRedId.set(redIdLower, record);
    const nickKey = normNick(authorNick);
    if (nickKey && !byNick.has(nickKey)) byNick.set(nickKey, record);
    for (const r of record.rawInputs) {
      const k = normKey(r);
      if (k && !byUid.has(k) && !byRedId.has(k) && !byRawInput.has(k)) {
        byRawInput.set(k, record);
      }
      const rawLower = String(r || '').trim().toLowerCase();
      if (rawLower && !byUid.has(rawLower) && !byRedId.has(rawLower) && !byRawInput.has(rawLower)) {
        byRawInput.set(rawLower, record);
      }
    }
  }

  // Pass 5: Overlay ShowMe-owned delta sidecar (showme_delta_notes.json) WITHOUT polluting crawlerByNoteId
  const deltaNotesRaw =
    cacheState.delta?.notes && typeof cacheState.delta.notes === 'object'
      ? cacheState.delta.notes
      : {};
  const deltaByNoteId = new Map();
  for (const [nidKey, rawDelta] of Object.entries(deltaNotesRaw)) {
    if (!rawDelta || typeof rawDelta !== 'object') continue;
    const normDelta = normalizeAccountNote(
      { ...rawDelta, noteId: rawDelta.noteId || rawDelta.xhsNoteId || nidKey },
      rawDelta.authorNickname || '',
      rawDelta.authorUserId || ''
    );
    if (!normDelta) continue;
    if (rawDelta.sourceUrl) normDelta.sourceUrl = String(rawDelta.sourceUrl).trim();
    if (rawDelta.styleBreakdown) normDelta.styleBreakdown = rawDelta.styleBreakdown;
    if (rawDelta.fetchedAt) normDelta.fetchedAt = String(rawDelta.fetchedAt).trim();
    deltaByNoteId.set(normDelta.noteId, normDelta);
    recordNote(normDelta, { crawler: false });
  }

  if (deltaByNoteId.size > 0) {
    const maybeUpgrade = (item) => {
      const nid = String(item?.noteId || item?.xhsNoteId || '').trim();
      const d = nid ? deltaByNoteId.get(nid) : null;
      if (!d) return item;
      const dScore = noteRichnessScore(d);
      const iScore = noteRichnessScore(item);
      if (
        dScore > iScore ||
        d.likes > Number(item.likes || 0) ||
        d.collected > Number(item.collected || 0) ||
        d.comments > Number(item.comments || 0)
      ) {
        return mergeRichestNoteFields(item, d);
      }
      return item;
    };
    for (const rec of normalizedAccounts.values()) {
      rec.archivedNotes = rec.archivedNotes.map(maybeUpgrade);
      rec.recentNotesSample = rec.archivedNotes.slice(0, MAX_RECENT_SAMPLE_NOTES);
    }
    for (const kwRec of normalizedKeywords.values()) {
      kwRec.items = kwRec.items.map(maybeUpgrade);
    }
  }

  const deltaKwRaw =
    cacheState.delta?.keywords && typeof cacheState.delta.keywords === 'object'
      ? cacheState.delta.keywords
      : {};
  for (const [rawKey, entry] of Object.entries(deltaKwRaw)) {
    if (!entry || typeof entry !== 'object') continue;
    const labelKey = String(entry.keyword || rawKey || '').replace(/^#/, '').trim();
    if (!labelKey) continue;
    const items = (Array.isArray(entry.items) ? entry.items : [])
      .map((it) => normalizeKeywordItem(it, labelKey))
      .filter(Boolean)
      .map((it) => {
        const enriched = byNoteId.get(it.xhsNoteId);
        return enriched ? mergeRichestNoteFields(it, enriched) : it;
      });
    const kNorm = normKw(labelKey);
    const kComp = compactKw(labelKey);
    const existingKw = byKwExact.get(kNorm) || byKwCompact.get(kComp);
    if (existingKw) {
      const seen = new Set(existingKw.items.map((it) => it.xhsNoteId));
      for (const it of items) {
        if (!seen.has(it.xhsNoteId)) {
          seen.add(it.xhsNoteId);
          existingKw.items.push(it);
        }
      }
    } else {
      const kwRec = {
        matchedKey: rawKey,
        keyword: labelKey,
        items,
        lastSyncedAt: String(entry.updatedAt || entry.lastSyncedAt || '').trim(),
        lastSyncedMs: Number(entry.updatedAtMs || entry.lastSyncedMs || 0),
        source: 'showme_delta',
      };
      if (kNorm && !byKwExact.has(kNorm)) byKwExact.set(kNorm, kwRec);
      if (kComp && !byKwCompact.has(kComp)) byKwCompact.set(kComp, kwRec);
    }
  }

  return {
    byUid,
    byRedId,
    byRedidMap,
    byRawInput,
    byNick,
    byNoteId,
    crawlerByNoteId,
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
    if (cacheState.fileSigs[filename] !== 'missing') {
      cacheState.fileSigs[filename] = 'missing';
      cacheState[stateField] = stateField === 'syncState' || stateField === 'delta' ? null : {};
      return true;
    }
    return false;
  }
  if (!stat.isFile()) return false;
  const sig = `${stat.mtimeMs}:${stat.size}`;
  if (cacheState.fileSigs[filename] === sig) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      cacheState[stateField] = parsed;
      cacheState.fileSigs[filename] = sig;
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

  if (cacheState.dir !== dir) {
    resetCacheState(dir);
  }

  const now = Date.now();
  if (!forceCheck && cacheState.indexes && now - cacheState.checkedAtMs < STAT_THROTTLE_MS) {
    return cacheState.indexes;
  }
  cacheState.checkedAtMs = now;

  let changed = false;
  if (readJsonIfChanged(dir, 'xhs_account_cache.json', 'accounts')) changed = true;
  if (readJsonIfChanged(dir, 'xhs_keyword_cache.json', 'keywords')) changed = true;
  if (readJsonIfChanged(dir, 'xhs_discovered_cache.json', 'discovered')) changed = true;
  if (readJsonIfChanged(dir, 'redid_to_uid.json', 'redidToUid')) changed = true;
  if (readJsonIfChanged(dir, 'sync_state.json', 'syncState')) changed = true;
  if (readJsonIfChanged(dir, DELTA_FILENAME, 'delta')) changed = true;

  if (changed || !cacheState.indexes) {
    cacheState.indexes = buildIndexes();
  }
  return cacheState.indexes;
}

export function reloadExternalXhsCache() {
  return ensureLoaded({ forceCheck: true });
}

export function getExternalCacheFilesSignature() {
  const dir = resolveExternalXhsCacheDir();
  if (!dir) {
    return { available: false, dir: '', signature: '', files: {} };
  }
  const files = {};
  const parts = [];
  let hasAny = false;
  for (const filename of CRAWLER_FILES) {
    const fullPath = path.join(dir, filename);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.isFile()) {
        const sig = `${stat.mtimeMs}:${stat.size}`;
        files[filename] = { mtimeMs: stat.mtimeMs, size: stat.size, sig };
        parts.push(`${filename}=${sig}`);
        hasAny = true;
      } else {
        files[filename] = null;
        parts.push(`${filename}=missing`);
      }
    } catch {
      files[filename] = null;
      parts.push(`${filename}=missing`);
    }
  }
  return {
    available: hasAny,
    dir,
    signature: parts.join('|'),
    files,
  };
}

function buildNoteFingerprint(note) {
  const fullDesc = String(note?.fullDesc || '').trim();
  const transcript = String(note?.videoTranscript || '').trim();
  return {
    completeness: String(note?.contentCompleteness || getContentCompleteness(note)),
    fullDescLen: [...fullDesc].length,
    transcriptLen: [...transcript].length,
    commentsCount: Array.isArray(note?.topComments) ? note.topComments.length : 0,
    likes: normalizeNumber(note?.metrics?.likes ?? note?.likes ?? 0),
    collected: normalizeNumber(note?.metrics?.collected ?? note?.collected ?? 0),
    comments: normalizeNumber(note?.metrics?.comments ?? note?.comments ?? 0),
    richness: noteRichnessScore(note),
    authorUserId: String(note?.authorUserId || '').trim(),
  };
}

export function detectExternalCacheNoteDiff({ forceCheck = false } = {}) {
  const sigInfo = getExternalCacheFilesSignature();
  if (!sigInfo.dir || !sigInfo.available) {
    return {
      changed: false,
      skipped: true,
      reason: 'unavailable',
      sourceSignature: '',
      diff: null,
    };
  }
  if (cacheState.dir !== sigInfo.dir) {
    resetCacheState(sigInfo.dir);
  }
  if (
    !forceCheck &&
    cacheState.lastNoteFingerprintsInitialized &&
    sigInfo.signature === cacheState.lastDiffSourceSignature
  ) {
    return {
      changed: false,
      skipped: true,
      reason: 'unchanged',
      sourceSignature: sigInfo.signature,
      diff: null,
    };
  }

  const idx = ensureLoaded({ forceCheck: true });
  if (!idx) {
    return {
      changed: false,
      skipped: true,
      reason: 'unavailable',
      sourceSignature: sigInfo.signature,
      diff: null,
    };
  }

  const prevMap = cacheState.lastNoteFingerprints;
  const isBootstrap = !cacheState.lastNoteFingerprintsInitialized;
  const nextMap = new Map();
  const addedNoteIds = [];
  const upgradedToFullNoteIds = [];
  const bodyExpandedNoteIds = [];
  const commentsEnrichedNoteIds = [];
  const metricsUpdatedNoteIds = [];
  const changedNoteIds = new Set();
  const affectedAccountUids = new Set();
  let unchangedCount = 0;

  for (const [noteId, note] of idx.crawlerByNoteId.entries()) {
    const cur = buildNoteFingerprint(note);
    nextMap.set(noteId, cur);
    const prev = prevMap.get(noteId);
    if (!prev) {
      addedNoteIds.push(noteId);
      changedNoteIds.add(noteId);
      if (cur.authorUserId) affectedAccountUids.add(cur.authorUserId);
      continue;
    }

    let noteChanged = false;
    if (prev.completeness !== 'full' && cur.completeness === 'full') {
      upgradedToFullNoteIds.push(noteId);
      noteChanged = true;
    } else if (
      cur.completeness === 'full' &&
      cur.fullDescLen + cur.transcriptLen - (prev.fullDescLen + prev.transcriptLen) >= 20
    ) {
      bodyExpandedNoteIds.push(noteId);
      noteChanged = true;
    }
    if (cur.commentsCount > prev.commentsCount) {
      commentsEnrichedNoteIds.push(noteId);
      noteChanged = true;
    }
    if (
      cur.likes !== prev.likes ||
      cur.collected !== prev.collected ||
      cur.comments !== prev.comments
    ) {
      metricsUpdatedNoteIds.push(noteId);
      noteChanged = true;
    }
    if (noteChanged) {
      changedNoteIds.add(noteId);
      if (cur.authorUserId) affectedAccountUids.add(cur.authorUserId);
    } else {
      unchangedCount += 1;
    }
  }

  cacheState.lastNoteFingerprints = nextMap;
  cacheState.lastNoteFingerprintsInitialized = true;
  cacheState.lastDiffSourceSignature = sigInfo.signature;

  return {
    changed: true,
    skipped: false,
    isBootstrap,
    sourceSignature: sigInfo.signature,
    totalNotes: idx.crawlerByNoteId.size,
    diff: {
      addedNoteIds,
      upgradedToFullNoteIds,
      bodyExpandedNoteIds,
      commentsEnrichedNoteIds,
      metricsUpdatedNoteIds,
      unchangedCount,
      changedNoteIds,
      affectedAccountUids,
    },
  };
}

function emptyDeltaDoc() {
  return {
    schemaVersion: 1,
    writer: 'showme',
    revision: 0,
    updatedAt: '',
    updatedAtMs: 0,
    notes: {},
    keywords: {},
  };
}

function readCurrentDeltaDoc(dir) {
  const fullPath = path.join(dir, DELTA_FILENAME);
  if (cacheState.delta && typeof cacheState.delta === 'object') {
    return {
      ...emptyDeltaDoc(),
      ...cacheState.delta,
      notes:
        cacheState.delta.notes && typeof cacheState.delta.notes === 'object'
          ? { ...cacheState.delta.notes }
          : {},
      keywords:
        cacheState.delta.keywords && typeof cacheState.delta.keywords === 'object'
          ? { ...cacheState.delta.keywords }
          : {},
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      return {
        ...emptyDeltaDoc(),
        ...parsed,
        notes: parsed.notes && typeof parsed.notes === 'object' ? parsed.notes : {},
        keywords: parsed.keywords && typeof parsed.keywords === 'object' ? parsed.keywords : {},
      };
    }
  } catch {
    // ignore missing or corrupt sidecar; recreate cleanly
  }
  return emptyDeltaDoc();
}

function writeDeltaFileAtomic(dir, payload) {
  const targetPath = path.join(dir, DELTA_FILENAME);
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, targetPath);
    const stat = fs.statSync(targetPath);
    cacheState.delta = payload;
    cacheState.fileSigs[DELTA_FILENAME] = `${stat.mtimeMs}:${stat.size}`;
    cacheState.indexes = buildIndexes();
    return true;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    console.warn(`[externalXhsCacheService] Failed to write ${DELTA_FILENAME}:`, err?.message);
    return false;
  }
}

export function publishShowMeDeltaNote(
  note,
  { source = 'showme_justone', sourceKeyword = '' } = {}
) {
  const dir = resolveExternalXhsCacheDir();
  if (!dir || !fs.existsSync(dir)) return { written: false, reason: 'no_cache_dir' };
  if (!note || typeof note !== 'object' || note.isManual) {
    return { written: false, reason: 'invalid_or_manual' };
  }
  const rawId = String(note.noteId || note.xhsNoteId || '').trim();
  if (!rawId || rawId.startsWith('manual-')) {
    return { written: false, reason: 'invalid_or_manual' };
  }
  const idx = ensureLoaded();
  const candidate = normalizeAccountNote(
    { ...note, noteId: rawId },
    note.authorNickname || '',
    note.authorUserId || ''
  );
  if (!candidate) return { written: false, reason: 'invalid_note' };
  if (note.sourceUrl) candidate.sourceUrl = String(note.sourceUrl).trim();
  if (note.styleBreakdown) candidate.styleBreakdown = note.styleBreakdown;
  if (note.fetchedAt) candidate.fetchedAt = String(note.fetchedAt).trim();

  const candScore = noteRichnessScore(candidate);
  const crawlerNote = idx?.crawlerByNoteId?.get(rawId);
  if (
    crawlerNote &&
    noteRichnessScore(crawlerNote) >= candScore &&
    crawlerNote.likes >= candidate.likes &&
    crawlerNote.collected >= candidate.collected &&
    crawlerNote.comments >= candidate.comments
  ) {
    return { written: false, reason: 'crawler_already_richer' };
  }

  const delta = readCurrentDeltaDoc(dir);
  const prevDelta = delta.notes[rawId];
  if (
    prevDelta &&
    noteRichnessScore(prevDelta) >= candScore &&
    Number(prevDelta.likes || 0) >= candidate.likes &&
    Number(prevDelta.collected || 0) >= candidate.collected &&
    Number(prevDelta.comments || 0) >= candidate.comments
  ) {
    return { written: false, reason: 'unchanged' };
  }

  const nowMs = Date.now();
  const nowLabel = getBeijingNow().label;
  const merged = prevDelta ? mergeRichestNoteFields(prevDelta, candidate) : candidate;
  const nextRev = Number(delta.revision || 0) + 1;
  delta.revision = nextRev;
  delta.updatedAt = nowLabel;
  delta.updatedAtMs = nowMs;
  delta.notes[rawId] = {
    ...merged,
    revision: nextRev,
    updatedAt: nowLabel,
    updatedAtMs: nowMs,
    source: String(source || 'showme_justone'),
    ...(sourceKeyword ? { sourceKeyword: String(sourceKeyword).trim() } : {}),
    absorbedByCrawler: false,
  };

  const ok = writeDeltaFileAtomic(dir, delta);
  return ok
    ? { written: true, noteId: rawId, revision: nextRev }
    : { written: false, reason: 'write_failed' };
}

export function publishShowMeDeltaKeyword(
  keyword,
  items = [],
  { source = 'showme_temp_keyword' } = {}
) {
  const dir = resolveExternalXhsCacheDir();
  if (!dir || !fs.existsSync(dir)) return { written: false, reason: 'no_cache_dir' };
  const cleanKw = String(keyword || '').replace(/^#/, '').trim();
  if (!cleanKw || !Array.isArray(items) || items.length === 0) {
    return { written: false, reason: 'empty' };
  }
  const idx = ensureLoaded();
  const normalizedItems = items
    .map((it) => normalizeKeywordItem(it, cleanKw))
    .filter((it) => it && !it.xhsNoteId.startsWith('manual-'));
  if (normalizedItems.length === 0) return { written: false, reason: 'empty' };

  const delta = readCurrentDeltaDoc(dir);
  const kNorm = normKw(cleanKw);
  const kComp = compactKw(cleanKw);
  const crawlerKw = idx?.byKwExact?.get(kNorm) || idx?.byKwCompact?.get(kComp) || null;
  const existingMap = new Map();
  if (crawlerKw && crawlerKw.source !== 'showme_delta') {
    for (const it of crawlerKw.items || []) {
      if (it?.xhsNoteId) existingMap.set(it.xhsNoteId, it);
    }
  }
  const prevDeltaKw = delta.keywords[cleanKw];
  for (const it of Array.isArray(prevDeltaKw?.items) ? prevDeltaKw.items : []) {
    const nid = String(it?.xhsNoteId || it?.noteId || '').trim();
    if (!nid) continue;
    const prev = existingMap.get(nid);
    existingMap.set(nid, prev ? mergeRichestNoteFields(prev, it) : it);
  }

  let hasImprovement = false;
  const deltaKwMap = new Map();
  for (const it of Array.isArray(prevDeltaKw?.items) ? prevDeltaKw.items : []) {
    const nid = String(it?.xhsNoteId || it?.noteId || '').trim();
    if (nid) deltaKwMap.set(nid, it);
  }

  const richNotesToPromote = [];
  for (const it of normalizedItems) {
    const nid = it.xhsNoteId;
    const existing = existingMap.get(nid);
    if (
      !existing ||
      noteRichnessScore(it) > noteRichnessScore(existing) ||
      it.likes > Number(existing.likes || 0) ||
      it.collected > Number(existing.collected || 0) ||
      it.comments > Number(existing.comments || 0)
    ) {
      hasImprovement = true;
      deltaKwMap.set(nid, existing ? mergeRichestNoteFields(existing, it) : it);
    }
    if (hasRichNoteContent(it)) {
      const crawlerNote = idx?.crawlerByNoteId?.get(nid);
      if (!crawlerNote || noteRichnessScore(it) > noteRichnessScore(crawlerNote)) {
        richNotesToPromote.push(it);
      }
    }
  }

  if (!hasImprovement) {
    return { written: false, reason: 'unchanged' };
  }

  const nowMs = Date.now();
  const nowLabel = getBeijingNow().label;
  const nextRev = Number(delta.revision || 0) + 1;
  delta.revision = nextRev;
  delta.updatedAt = nowLabel;
  delta.updatedAtMs = nowMs;
  delta.keywords[cleanKw] = {
    keyword: cleanKw,
    revision: nextRev,
    updatedAt: nowLabel,
    updatedAtMs: nowMs,
    source: String(source || 'showme_temp_keyword'),
    items: Array.from(deltaKwMap.values()).slice(0, 30),
  };
  for (const rn of richNotesToPromote) {
    const prevNote = delta.notes[rn.xhsNoteId];
    const merged = prevNote ? mergeRichestNoteFields(prevNote, rn) : rn;
    delta.notes[rn.xhsNoteId] = {
      ...merged,
      revision: nextRev,
      updatedAt: nowLabel,
      updatedAtMs: nowMs,
      source: String(source || 'showme_temp_keyword'),
      sourceKeyword: cleanKw,
      absorbedByCrawler: false,
    };
  }

  const ok = writeDeltaFileAtomic(dir, delta);
  return ok
    ? { written: true, keyword: cleanKw, revision: nextRev, itemCount: delta.keywords[cleanKw].items.length }
    : { written: false, reason: 'write_failed' };
}

export function compactAbsorbedShowMeDeltas() {
  const dir = resolveExternalXhsCacheDir();
  if (!dir || !cacheState.delta || typeof cacheState.delta !== 'object') {
    return { absorbedCount: 0, prunedCount: 0 };
  }
  const idx = ensureLoaded();
  if (!idx) return { absorbedCount: 0, prunedCount: 0 };
  const delta = readCurrentDeltaDoc(dir);
  const nowMs = Date.now();
  const nowLabel = getBeijingNow().label;
  let absorbedCount = 0;
  let prunedCount = 0;
  let changed = false;

  for (const [nid, entry] of Object.entries(delta.notes)) {
    if (!entry || typeof entry !== 'object') continue;
    if (!entry.absorbedByCrawler) {
      const crawlerNote = idx.crawlerByNoteId.get(nid);
      if (crawlerNote && noteRichnessScore(crawlerNote) >= noteRichnessScore(entry)) {
        entry.absorbedByCrawler = true;
        entry.absorbedAt = nowLabel;
        entry.absorbedAtMs = nowMs;
        absorbedCount += 1;
        changed = true;
      }
    } else if (entry.absorbedAtMs && nowMs - Number(entry.absorbedAtMs) > ABSORBED_PRUNE_MS) {
      delete delta.notes[nid];
      prunedCount += 1;
      changed = true;
    }
  }

  if (changed) {
    delta.updatedAt = nowLabel;
    delta.updatedAtMs = nowMs;
    writeDeltaFileAtomic(dir, delta);
  }
  return { absorbedCount, prunedCount };
}

export function getShowMeDeltaSummary() {
  const dir = resolveExternalXhsCacheDir();
  if (!dir) {
    return {
      available: false,
      revision: 0,
      updatedAt: '',
      totalNotes: 0,
      pendingNotes: 0,
      absorbedNotes: 0,
      keywordCount: 0,
    };
  }
  ensureLoaded();
  const d = cacheState.delta;
  if (!d || typeof d !== 'object') {
    return {
      available: false,
      revision: 0,
      updatedAt: '',
      totalNotes: 0,
      pendingNotes: 0,
      absorbedNotes: 0,
      keywordCount: 0,
    };
  }
  const notes = Object.values(d.notes && typeof d.notes === 'object' ? d.notes : {}).filter(Boolean);
  const absorbedNotes = notes.filter((n) => n.absorbedByCrawler === true).length;
  const keywordCount = Object.keys(d.keywords && typeof d.keywords === 'object' ? d.keywords : {}).length;
  return {
    available: true,
    revision: Number(d.revision || 0),
    updatedAt: String(d.updatedAt || ''),
    totalNotes: notes.length,
    pendingNotes: Math.max(0, notes.length - absorbedNotes),
    absorbedNotes,
    keywordCount,
  };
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
