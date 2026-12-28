import fs from 'node:fs';
import path from 'node:path';
import { getHuitunStorageStatePath, getNoteMonitorIntervalMs, isNoteMonitorEnabled } from '../env.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import {
  HuitunAuthError,
  extractXhsHexNoteId,
  extractXhsHexUserId,
  fetchAnchorDetail,
  fetchAnchorNotes,
  fetchNoteCommentInsights,
  fetchNoteDetail,
  getHuitunAuthStatus,
  resolveXhsShortUrlFree,
  searchAnchorExact,
} from './huitunClientService.mjs';

export const MONITOR_MILESTONES = [
  { key: 'T+6h', hours: 6, label: '6小时' },
  { key: 'T+12h', hours: 12, label: '12小时' },
  { key: 'T+24h', hours: 24, label: '24小时' },
  { key: 'T+48h', hours: 48, label: '48小时' },
  { key: 'T+72h', hours: 72, label: '72小时' },
  { key: 'T+7d', hours: 168, label: '7天' },
  { key: 'T+14d', hours: 336, label: '14天' },
  { key: 'T+30d', hours: 720, label: '30天' },
];

const ANCHOR_DETAIL_TTL_MS = 12 * 60 * 60 * 1000;
const ORGANIC_WINDOW_DAYS = 35;
const BOOTSTRAP_WINDOW_DAYS = 90;
const ARCHIVE_AFTER_HOURS = 35 * 24;
const MAX_SNAPSHOTS_PER_NOTE = 60;
const MAX_BASELINE_HISTORY_DAYS = 90;
const MAX_ORGANIC_DETAIL_LOOKUPS_PER_POLL = 10;
const MAX_COMMENT_INSIGHTS_PER_POLL = 8;
const COMMENT_INSIGHT_MILESTONES = new Set(['T+24h', 'T+7d']);
const BEIJING_OFFSET_MS = 8 * 3600 * 1000;
const BOOT_POLL_DELAY_MS = 60_000;

const activePolls = new Map();
const postHexNoteIdMemoryCache = new Map();
const shortUrlUserIdMemoryCache = new Map();

function isTestRuntime() {
  return (
    process.env.NODE_ENV === 'test' ||
    process.execArgv.includes('--test') ||
    process.argv.some((a) => String(a).includes('.test.'))
  );
}

function round(v, d = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return Number(v.toFixed(d));
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function median(xs) {
  const sorted = xs
    .filter((x) => typeof x === 'number' && Number.isFinite(x))
    .sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(xs) {
  const clean = xs.filter((x) => typeof x === 'number' && Number.isFinite(x));
  return clean.length ? clean.reduce((a, b) => a + b, 0) / clean.length : null;
}

export function computeSLR(saves, likes) {
  const l = Number(likes);
  const s = Number(saves);
  if (!Number.isFinite(l) || l <= 0 || !Number.isFinite(s) || s < 0) return null;
  return round(s / l, 3);
}

export function computeWCM(likes, authorMedianLikes) {
  const l = Number(likes);
  const med = Number(authorMedianLikes);
  if (!Number.isFinite(l) || l < 0 || !Number.isFinite(med) || med <= 0) return null;
  return round(l / med, 3);
}

/**
 * Pure Content Quality Index (PCQI, 0..100, 50 = baseline), aligned 1:1 with fuxi/src/lib/stats.mjs.
 * `reads` MUST be manual real exposure or null — never Huitun estimated read and never coerced 0.
 */
export function computePCQI({
  fans = 0,
  likes = 0,
  saves = 0,
  comments = 0,
  shares = 0,
  reads = null,
  authorMedianLikes = null,
  authorNoteCount = 0,
  isLotteryOrOfficial = false,
} = {}) {
  const safeLikes = Math.max(0, Number(likes) || 0);
  const safeSaves = Math.max(0, Number(saves) || 0);
  const safeComments = Math.max(0, Number(comments) || 0);
  const safeShares = Math.max(0, Number(shares) || 0);
  const safeFans = Math.max(0, Number(fans) || 0);

  const adjLogLikes = Math.log10(safeLikes + 1);
  const expLogLikes = -1.6464 + 1.0116 * Math.log10(safeFans + 100);
  const zFan = clamp((adjLogLikes - expLogLikes) / 0.4079, -2.5, 3.0);

  let zPerf = zFan;
  if (authorMedianLikes !== null && Number(authorMedianLikes) > 0 && authorNoteCount >= 5) {
    const zWcm = clamp(
      (adjLogLikes - Math.log10(Number(authorMedianLikes) + 1)) / 0.2555,
      -2.5,
      3.0
    );
    zPerf = 0.45 * zFan + 0.55 * zWcm;
  }

  const slr = safeLikes > 0 ? safeSaves / safeLikes : 0;
  const clr = safeLikes > 0 ? safeComments / safeLikes : 0;
  const shr = safeLikes > 0 ? safeShares / safeLikes : 0;

  const adjSLR = clamp((slr - 0.45) * 26, -14, 16);
  const adjCLR = clamp((clr - 0.05) * 40, -2, 6);
  const adjSHR = clamp((shr - 0.1) * 30, -2, 6);

  let adjRCR = 0;
  if (reads !== null && reads !== undefined && Number(reads) > 0) {
    const rcr = (safeLikes + safeSaves + safeComments + safeShares) / Number(reads);
    adjRCR = clamp((Math.log10(rcr + 0.005) - Math.log10(0.0763 + 0.005)) * 14, -10, 10);
  }

  let penalty = 0;
  if (slr < 0.25 && safeLikes >= 200) penalty += 8;
  if (isLotteryOrOfficial && slr < 0.5) penalty += 12;

  let score = clamp(50 + 16 * zPerf + adjSLR + adjRCR + adjCLR + adjSHR - penalty, 0, 100);
  if (isLotteryOrOfficial && slr < 0.25) {
    score = Math.min(score, 54);
  }
  return round(score, 1);
}

function emptyStore() {
  return {
    schemaVersion: '1.0',
    updatedAt: null,
    huitunHealth: {
      status: 'idle',
      lastPollAt: null,
      lastSuccessAt: null,
      lastError: '',
      lastErrorCode: '',
      lastSummary: null,
    },
    creatorBaselines: {},
    trackedNotes: {},
  };
}

export function loadMonitorStore(storePath) {
  if (!storePath || !fs.existsSync(storePath)) {
    return emptyStore();
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return emptyStore();
    return {
      ...emptyStore(),
      ...parsed,
      huitunHealth: {
        ...emptyStore().huitunHealth,
        ...(parsed.huitunHealth || {}),
      },
      creatorBaselines:
        parsed.creatorBaselines && typeof parsed.creatorBaselines === 'object'
          ? parsed.creatorBaselines
          : {},
      trackedNotes:
        parsed.trackedNotes && typeof parsed.trackedNotes === 'object'
          ? parsed.trackedNotes
          : {},
    };
  } catch {
    return emptyStore();
  }
}

export function saveMonitorStore(storePath, storeData) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  storeData.updatedAt = new Date().toISOString();
  const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(storeData, null, 2), 'utf8');
  fs.renameSync(tmpPath, storePath);
}

function formatBeijingDate(ms) {
  const bj = new Date(ms + BEIJING_OFFSET_MS);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parses Huitun Beijing-local timestamp strings ("YYYY-MM-DD HH:mm:ss") as +08:00 into ISO UTC.
 */
export function parseBeijingTimestampToIso(raw) {
  if (!raw && raw !== 0) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return new Date(ms).toISOString();
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s)) {
    const normalized = s.replace(' ', 'T');
    const withSec = normalized.length === 16 ? `${normalized}:00` : normalized;
    const d = new Date(`${withSec}+08:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00+08:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parsePostDateMs(post) {
  if (post?.publishedAt) {
    const iso = parseBeijingTimestampToIso(post.publishedAt);
    if (iso) return Date.parse(iso);
  }
  if (post?.monitoredPublishedAt) {
    const iso = parseBeijingTimestampToIso(post.monitoredPublishedAt);
    if (iso) return Date.parse(iso);
  }
  if (post?.dateStr) {
    const iso = parseBeijingTimestampToIso(post.dateStr);
    if (iso) return Date.parse(iso);
  }
  return NaN;
}

function normalizeTitleForMatch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function extractBigrams(norm) {
  const set = new Set();
  if (norm.length < 2) {
    if (norm) set.add(norm);
    return set;
  }
  for (let i = 0; i < norm.length - 1; i += 1) {
    set.add(norm.slice(i, i + 2));
  }
  return set;
}

export function titlesLikelyMatch(titleA, titleB) {
  const a = normalizeTitleForMatch(titleA);
  const b = normalizeTitleForMatch(titleB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 8 && (a.includes(b) || b.includes(a))) {
    return true;
  }
  const ba = extractBigrams(a);
  const bb = extractBigrams(b);
  if (ba.size === 0 || bb.size === 0) return false;
  let inter = 0;
  for (const bg of ba) {
    if (bb.has(bg)) inter += 1;
  }
  const union = ba.size + bb.size - inter;
  return union > 0 && inter / union >= 0.6;
}

function toSafeCount(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

function toNullableNonNegNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function isEligibleCreator(c) {
  return Boolean(
    c &&
      c.accountType !== 'platform_ai' &&
      c.orgAdmissionStatus !== 'pending_approval' &&
      c.orgAdmissionStatus !== 'removed' &&
      c.onboardingStatus !== 'org_removed_decision' &&
      (String(c.xhsAccountId || '').trim() || String(c.xhsDiagnosis?.xhsUserId || '').trim())
  );
}

function buildEmptyMilestones() {
  const map = {};
  for (const m of MONITOR_MILESTONES) {
    map[m.key] = null;
  }
  return map;
}

function findLinkedTopic(db, post) {
  if (!post || !Array.isArray(db?.contentTopics)) return null;
  const extTopicId = String(post.externalTopicId || post.hermesMeta?.topicId || '').trim();
  const postTopicId = String(post.topicId || '').trim();
  return (
    db.contentTopics.find(
      (t) =>
        t &&
        ((postTopicId && t.id === postTopicId) ||
          (extTopicId &&
            (t.externalTopicId === extTopicId || t.fuxiData?.topicId === extTopicId)))
    ) || null
  );
}

export function buildAttributionFromPost(db, post, creator = null) {
  const hm = post?.hermesMeta || {};
  const topic = findLinkedTopic(db, post);
  const fd = topic?.fuxiData || {};
  const rawV3 = fd.rawBriefV3 || {};
  const prodV3 = rawV3.production || {};
  const hookV3 = rawV3.topic_and_hook || {};

  return {
    bloggerId: String(hm.bloggerId || post.creatorId || creator?.id || '').trim(),
    bloggerName: String(hm.bloggerName || creator?.name || '').trim(),
    trackId: String(topic?.trackId || fd.trackId || prodV3.track_id || creator?.trackId || '').trim(),
    topicId: String(hm.topicId || post.externalTopicId || fd.topicId || '').trim(),
    fuxiTemplateCode: String(fd.templateCode || prodV3.template_code || hookV3.content_archetype || '').trim(),
    fuxiMixBucket: String(fd.mixBucket || hookV3.mix_bucket || '').trim(),
    fuxiPrimarySku: String(fd.primarySkuName || '').trim(),
    hermesNoteId: String(hm.noteId || '').trim(),
    hermesBatchId: String(hm.batchId || '').trim(),
    visualTemplate: String(hm.visualTemplate || '').trim(),
    subVariant: String(hm.subVariant || '').trim(),
    styleLabel: String(hm.styleLabel || '').trim(),
    benchmarkNickname: String(hm.benchmarkNickname || '').trim(),
    coverVisualType: String(hm.coverVisualType || '').trim(),
    slideBand: String(hm.slideBand || '').trim(),
    hookType: String(hm.hookType || '').trim(),
    postTitle: String(post.title || '').trim(),
    postDateStr: String(post.dateStr || hm.publishDate || '').trim(),
  };
}

function resolveLatestReachedMilestoneKey(trackedNote) {
  let latestKey = '';
  for (const m of MONITOR_MILESTONES) {
    if (trackedNote.milestones?.[m.key]) {
      latestKey = m.key;
    }
  }
  return latestKey;
}

export function buildPostMonitorSummary(trackedNote) {
  const latest = trackedNote.latest || {};
  const manual = trackedNote.manualMetrics || {};
  return {
    trackedNoteId: trackedNote.trackedNoteId,
    huitunNoteId: trackedNote.huitunNoteId,
    trackingStatus: trackedNote.trackingStatus,
    likes: latest.likes ?? 0,
    saves: latest.saves ?? 0,
    comments: latest.comments ?? 0,
    shares: latest.shares ?? 0,
    estimatedReads: latest.estimatedReads ?? null,
    manualExposure: manual.exposure ?? null,
    manualCtr: manual.ctr ?? null,
    slr: latest.slr ?? null,
    wcm: latest.wcm ?? null,
    pcqi: latest.pcqi ?? null,
    latestMilestone: resolveLatestReachedMilestoneKey(trackedNote) || null,
    huitunUpdateTime: latest.huitunUpdateTime || null,
    capturedAt: latest.capturedAt || null,
  };
}

function syncSummaryToXhsPost(db, trackedNote) {
  if (!trackedNote.xhsPostId || !Array.isArray(db?.xhsPosts)) return false;
  const post = db.xhsPosts.find((p) => p && p.id === trackedNote.xhsPostId);
  if (!post) return false;
  const nextSummary = buildPostMonitorSummary(trackedNote);
  const prevJson = JSON.stringify(post.monitorSummary || null);
  const nextJson = JSON.stringify(nextSummary);
  if (prevJson === nextJson) return false;
  post.monitorSummary = nextSummary;
  return true;
}

function clearSummaryFromXhsPost(db, xhsPostId, trackedNoteId) {
  if (!xhsPostId || !Array.isArray(db?.xhsPosts)) return false;
  const post = db.xhsPosts.find((p) => p && p.id === xhsPostId);
  if (!post || !post.monitorSummary) return false;
  if (post.monitorSummary.trackedNoteId !== trackedNoteId) return false;
  delete post.monitorSummary;
  return true;
}

async function resolvePostHexNoteId(post) {
  const url = String(post?.publishedNoteUrl || '').trim();
  if (!url) return '';
  const direct = extractXhsHexNoteId(url);
  if (direct) return direct;
  if (postHexNoteIdMemoryCache.has(url)) {
    return postHexNoteIdMemoryCache.get(url);
  }
  if (/xhslink\.com/i.test(url)) {
    const resolved = await resolveXhsShortUrlFree(url);
    const hex = resolved.xhsNoteId || '';
    postHexNoteIdMemoryCache.set(url, hex);
    return hex;
  }
  return '';
}

async function resolveCreatorAnchor(creator, baseline, { forceAnchorDetail = false, nowMs = Date.now() } = {}) {
  const cachedAnchorId = String(baseline?.huitunAnchorId || '').trim();
  const lastDetailMs = baseline?.lastAnchorDetailAt ? Date.parse(baseline.lastAnchorDetailAt) : 0;
  const needsDetailRefresh = forceAnchorDetail || !lastDetailMs || nowMs - lastDetailMs >= ANCHOR_DETAIL_TTL_MS;

  if (cachedAnchorId) {
    let detail = null;
    if (needsDetailRefresh) {
      detail = await fetchAnchorDetail(cachedAnchorId);
    }
    return {
      anchorId: cachedAnchorId,
      xhsUserId: String(baseline?.xhsUserId || extractXhsHexUserId(cachedAnchorId) || '').trim(),
      detail,
    };
  }

  // 1) Explicit 24-hex UID on xhsDiagnosis
  let uid = extractXhsHexUserId(creator?.xhsDiagnosis?.xhsUserId || '');
  const rawAccount = String(creator?.xhsAccountId || '').trim();

  // 2) Short URL -> free 302 resolve
  if (!uid && /^https?:\/\//i.test(rawAccount)) {
    uid = extractXhsHexUserId(rawAccount);
    if (!uid) {
      if (shortUrlUserIdMemoryCache.has(rawAccount)) {
        uid = shortUrlUserIdMemoryCache.get(rawAccount);
      } else {
        const res = await resolveXhsShortUrlFree(rawAccount);
        uid = res.xhsUserId || '';
        if (uid) shortUrlUserIdMemoryCache.set(rawAccount, uid);
      }
    }
  }

  if (uid) {
    const det = await fetchAnchorDetail(uid);
    if (det && (det.anchorId || det.nick)) {
      return {
        anchorId: String(det.anchorId || uid),
        xhsUserId: uid,
        detail: det,
      };
    }
  }

  // 3) Exact redId search (only if rawAccount is not a URL)
  const redId = rawAccount && !/^https?:\/\//i.test(rawAccount) ? rawAccount : '';
  if (redId) {
    const hit = await searchAnchorExact({ redId, nick: creator.name, xhsUserId: uid });
    if (hit?.anchorId) {
      const det = await fetchAnchorDetail(hit.anchorId);
      return {
        anchorId: String(hit.anchorId),
        xhsUserId: uid || extractXhsHexUserId(hit.anchorId),
        detail: det || hit,
      };
    }
    // Do not fall back to nickname when creator gave an explicit redId that didn't match
    return { anchorId: '', xhsUserId: uid, detail: null, missReason: `redId_not_found:${redId}` };
  }

  // 4) Strict unique exact nickname match (never fuzzy)
  if (!uid && creator?.name) {
    const hit = await searchAnchorExact({ nick: creator.name });
    if (hit?.anchorId) {
      const det = await fetchAnchorDetail(hit.anchorId);
      return {
        anchorId: String(hit.anchorId),
        xhsUserId: extractXhsHexUserId(hit.anchorId),
        detail: det || hit,
      };
    }
  }

  return { anchorId: '', xhsUserId: uid, detail: null, missReason: 'anchor_not_resolved' };
}

function updateCreatorBaselineMetrics({ baseline, detail, notes, nowMs, nowIso }) {
  const todayStr = formatBeijingDate(nowMs);
  if (detail) {
    const nextFans = detail.fansCount ?? detail.fans;
    if (nextFans !== undefined && nextFans !== null) baseline.fans = toSafeCount(nextFans);
    const nextTotalLikes = detail.likeCount ?? detail.like;
    if (nextTotalLikes !== undefined && nextTotalLikes !== null) baseline.totalLikes = toSafeCount(nextTotalLikes);
    if (detail.totalNoteCount !== undefined && detail.totalNoteCount !== null) {
      baseline.totalNoteCount = toSafeCount(detail.totalNoteCount);
    }
    if (detail.nick) baseline.huitunNick = String(detail.nick).trim();
    if (detail.redId) baseline.redId = String(detail.redId).trim();
    baseline.lastAnchorDetailAt = nowIso;
  }

  if (Array.isArray(notes) && notes.length > 0) {
    const cutoff30 = nowMs - 30 * 86400 * 1000;
    const cutoff90 = nowMs - 90 * 86400 * 1000;
    const activeNotes = notes.filter((n) => Number(n?.isDeleted || 0) !== 1);
    const likes30 = [];
    const likes90 = [];
    for (const n of activeNotes) {
      const postIso = parseBeijingTimestampToIso(n.postTime);
      const postMs = postIso ? Date.parse(postIso) : 0;
      const likeCnt = toSafeCount(n.likeCount);
      if (postMs >= cutoff30) likes30.push(likeCnt);
      if (postMs >= cutoff90) likes90.push(likeCnt);
    }
    baseline.notes30dCount = likes30.length;
    baseline.notes90dCount = likes90.length;
    baseline.medianLikes30d = likes30.length > 0 ? round(median(likes30), 1) : baseline.medianLikes30d ?? null;
    baseline.medianLikes90d = likes90.length > 0 ? round(median(likes90), 1) : baseline.medianLikes90d ?? null;
  }

  baseline.lastPolledAt = nowIso;
  baseline.history = Array.isArray(baseline.history) ? baseline.history : [];
  const histEntry = {
    date: todayStr,
    fans: baseline.fans ?? null,
    medianLikes30d: baseline.medianLikes30d ?? null,
    notes30dCount: baseline.notes30dCount ?? 0,
  };
  const existingIdx = baseline.history.findIndex((h) => h.date === todayStr);
  if (existingIdx >= 0) {
    baseline.history[existingIdx] = histEntry;
  } else {
    baseline.history.push(histEntry);
    baseline.history.sort((a, b) => a.date.localeCompare(b.date));
    if (baseline.history.length > MAX_BASELINE_HISTORY_DAYS) {
      baseline.history = baseline.history.slice(-MAX_BASELINE_HISTORY_DAYS);
    }
  }
}

function getEffectiveAuthorMedian(baseline) {
  if (!baseline) return null;
  if (baseline.medianLikes30d !== null && baseline.medianLikes30d !== undefined && baseline.medianLikes30d > 0) {
    return baseline.medianLikes30d;
  }
  if (baseline.medianLikes90d !== null && baseline.medianLikes90d !== undefined && baseline.medianLikes90d > 0) {
    return baseline.medianLikes90d;
  }
  return null;
}

function recomputeTrackedNoteDerived(trackedNote, baseline) {
  const med = getEffectiveAuthorMedian(baseline);
  const authorNoteCount = Number(baseline?.notes90dCount || baseline?.notes30dCount || baseline?.totalNoteCount || 0);
  const fans = Number(baseline?.fans || 0);
  const manualExp = trackedNote.manualMetrics?.exposure ?? null;
  const l = trackedNote.latest || {};
  l.slr = computeSLR(l.saves, l.likes);
  l.wcm = computeWCM(l.likes, med);
  l.pcqi = computePCQI({
    fans,
    likes: l.likes,
    saves: l.saves,
    comments: l.comments,
    shares: l.shares,
    reads: manualExp,
    authorMedianLikes: med,
    authorNoteCount,
  });
  trackedNote.latest = l;
}

function buildSnapshotObj({ likes, saves, comments, shares, estimatedReads, isDeleted, capturedAt, huitunUpdateTime, milestoneKey, freshness }) {
  return {
    capturedAt,
    huitunUpdateTime: huitunUpdateTime || null,
    milestoneKey: milestoneKey || null,
    freshness: freshness || 'fresh',
    likes,
    saves,
    comments,
    shares,
    estimatedReads,
    isDeleted,
  };
}

function metricsDiffer(prev, next) {
  if (!prev) return true;
  return (
    prev.likes !== next.likes ||
    prev.saves !== next.saves ||
    prev.comments !== next.comments ||
    prev.shares !== next.shares ||
    (prev.estimatedReads ?? null) !== (next.estimatedReads ?? null) ||
    Boolean(prev.isDeleted) !== Boolean(next.isDeleted) ||
    (prev.huitunUpdateTime || null) !== (next.huitunUpdateTime || null)
  );
}

/**
 * Picks which creator record owns a Huitun note when multiple ShowMe creator records
 * share the same XHS UID (e.g., duplicate "林林" records sharing 成分党馒馒子 / 静静 UIDs).
 */
async function matchNoteToCreatorAndPost({ note, candidateCreators, db, xhsHexNoteId }) {
  const allowedStatuses = new Set(['monitored_published', 'ready', 'claimed', 'pending_confirm']);
  const notePostIso = parseBeijingTimestampToIso(note.postTime);
  const notePostMs = notePostIso ? Date.parse(notePostIso) : NaN;
  const sevenDaysMs = 7 * 86400 * 1000;

  // Pass 1: exact 24-hex NoteId match across ALL creators sharing this anchor
  if (xhsHexNoteId) {
    for (const creator of candidateCreators) {
      const posts = (db.xhsPosts || []).filter(
        (p) => p && p.creatorId === creator.id && allowedStatuses.has(p.publishStatus)
      );
      for (const p of posts) {
        const pHex = await resolvePostHexNoteId(p);
        if (pHex && pHex === xhsHexNoteId) {
          return { creator, post: p, matchedBy: 'hex_note_id' };
        }
      }
    }
  }

  // Pass 2: high-confidence title match within ±7 days across ALL creators sharing this anchor
  for (const creator of candidateCreators) {
    const posts = (db.xhsPosts || []).filter(
      (p) => p && p.creatorId === creator.id && allowedStatuses.has(p.publishStatus)
    );
    // Prefer already monitored_published or ready/claimed over pending_confirm
    const sorted = [...posts].sort((a, b) => {
      const rank = (st) => (st === 'monitored_published' ? 0 : st === 'ready' || st === 'claimed' ? 1 : 2);
      return rank(a.publishStatus) - rank(b.publishStatus);
    });
    for (const p of sorted) {
      if (!titlesLikelyMatch(p.title, note.title)) continue;
      const pMs = parsePostDateMs(p);
      if (Number.isFinite(notePostMs) && Number.isFinite(pMs) && Math.abs(notePostMs - pMs) > sevenDaysMs) {
        continue;
      }
      return { creator, post: p, matchedBy: 'title_time' };
    }
  }

  // Pass 3: no xhsPost matched — prefer non-duplicate creator (avoid stale "林林" if another record has more posts/newer onboarding)
  const fallback =
    [...candidateCreators].sort((a, b) => {
      const aPosts = (db.xhsPosts || []).filter((p) => p && p.creatorId === a.id).length;
      const bPosts = (db.xhsPosts || []).filter((p) => p && p.creatorId === b.id).length;
      if (bPosts !== aPosts) return bPosts - aPosts;
      return String(b.id).localeCompare(String(a.id));
    })[0] || candidateCreators[0];
  return { creator: fallback, post: null, matchedBy: null };
}

export async function runNoteMonitorPoll(
  db,
  saveDb = null,
  {
    storePath,
    creatorId = '',
    bootstrapBaseline = false,
    forceAnchorDetail = false,
    now = new Date(),
  } = {}
) {
  if (!db || typeof db !== 'object') {
    return { ok: false, skipped: true, reason: 'no_db' };
  }
  if (!storePath) {
    throw new Error('storePath is required for runNoteMonitorPoll');
  }
  if (activePolls.has(storePath)) {
    return { ok: false, skipped: true, reason: 'poll_in_progress' };
  }

  const runPromise = (async () => {
    const store = loadMonitorStore(storePath);
    const nowMs = now instanceof Date ? now.getTime() : Number(now);
    const nowIso = new Date(nowMs).toISOString();
    const nowLabel = getBeijingNow().label;
    const todayDate = formatBeijingDate(nowMs);
    const organicCutoffMs = nowMs - ORGANIC_WINDOW_DAYS * 86400 * 1000;

    let dbMutated = false;
    let anchorsPolled = 0;
    let creatorsResolved = 0;
    let creatorsMissed = 0;
    let notesSeen = 0;
    let newNotesAdded = 0;
    let milestonesFrozen = 0;
    let milestonesUpgraded = 0;
    let autoLinkedPosts = 0;
    let commentsFetched = 0;
    let organicDetailLookups = 0;
    const warnings = [];
    const seenAnchorIds = new Map(); // anchorId -> { creators, notes, detail }

    try {
      const eligible = (db.creators || []).filter(
        (c) => isEligibleCreator(c) && (!creatorId || c.id === creatorId)
      );

      // Step A: Resolve every eligible creator to a Huitun anchor, deduplicating HTTP fetches per anchorId
      for (const creator of eligible) {
        const prevBaseline = store.creatorBaselines[creator.id] || {
          creatorId: creator.id,
          creatorName: creator.name || '',
          huitunAnchorId: '',
          xhsUserId: '',
          redId: '',
          huitunNick: '',
          fans: null,
          totalLikes: null,
          totalNoteCount: null,
          medianLikes30d: null,
          medianLikes90d: null,
          notes30dCount: 0,
          notes90dCount: 0,
          lastAnchorDetailAt: null,
          lastPolledAt: null,
          history: [],
        };
        prevBaseline.creatorName = creator.name || prevBaseline.creatorName;

        let resolved;
        if (
          prevBaseline.huitunAnchorId &&
          seenAnchorIds.has(prevBaseline.huitunAnchorId)
        ) {
          resolved = {
            anchorId: prevBaseline.huitunAnchorId,
            xhsUserId: prevBaseline.xhsUserId,
            detail: seenAnchorIds.get(prevBaseline.huitunAnchorId).detail,
          };
        } else {
          resolved = await resolveCreatorAnchor(creator, prevBaseline, {
            forceAnchorDetail,
            nowMs,
          });
        }

        if (!resolved.anchorId) {
          creatorsMissed += 1;
          warnings.push(`未定位灰豚达人: ${creator.name} (${resolved.missReason || 'unknown'})`);
          store.creatorBaselines[creator.id] = prevBaseline;
          continue;
        }

        creatorsResolved += 1;
        prevBaseline.huitunAnchorId = resolved.anchorId;
        if (resolved.xhsUserId) prevBaseline.xhsUserId = resolved.xhsUserId;

        let bucket = seenAnchorIds.get(resolved.anchorId);
        if (!bucket) {
          const isFirstEver = !prevBaseline.lastPolledAt;
          const useBootstrap = bootstrapBaseline || isFirstEver;
          const daysBack = useBootstrap ? BOOTSTRAP_WINDOW_DAYS : ORGANIC_WINDOW_DAYS;
          const maxPages = useBootstrap ? 2 : 1;
          const dateStart = formatBeijingDate(nowMs - daysBack * 86400 * 1000);
          const dateEnd = todayDate;

          const fetchedNotes = [];
          for (let page = 1; page <= maxPages; page += 1) {
            const pageRes = await fetchAnchorNotes(resolved.anchorId, {
              dateStart,
              dateEnd,
              page,
              pageSize: 20,
              sort: 0,
            });
            const list = Array.isArray(pageRes.list) ? pageRes.list : [];
            fetchedNotes.push(...list);
            if (list.length < 20) break;
          }

          anchorsPolled += 1;
          bucket = {
            anchorId: resolved.anchorId,
            creators: [],
            detail: resolved.detail,
            notes: fetchedNotes,
          };
          seenAnchorIds.set(resolved.anchorId, bucket);
        } else if (!bucket.detail && resolved.detail) {
          bucket.detail = resolved.detail;
        }

        bucket.creators.push(creator);
        updateCreatorBaselineMetrics({
          baseline: prevBaseline,
          detail: bucket.detail,
          notes: bucket.notes,
          nowMs,
          nowIso,
        });
        store.creatorBaselines[creator.id] = prevBaseline;
      }

      // Persist resolved baselines right after Step A so progress is immediately visible
      saveMonitorStore(storePath, store);

      // Step B: Ingest notes per unique anchor, match to owning creator/xhsPost, freeze milestones
      for (const bucket of seenAnchorIds.values()) {
        const hasUrlBoundUnlinkedPost = (db.xhsPosts || []).some(
          (p) =>
            p &&
            bucket.creators.some((c) => c.id === p.creatorId) &&
            Boolean(p.publishedNoteUrl) &&
            ['monitored_published', 'ready', 'claimed', 'pending_confirm'].includes(p.publishStatus)
        );
        for (const rawNote of bucket.notes) {
          const htId = String(rawNote?.noteId || '').trim();
          if (!htId) continue;
          const postIso = parseBeijingTimestampToIso(rawNote.postTime);
          const postMs = postIso ? Date.parse(postIso) : NaN;
          const trackedKey = `ht:${htId}`;
          const existing = store.trackedNotes[trackedKey] || null;

          // Skip old (>35d) unmatched bootstrap notes — they only feed baseline median
          if (!existing && Number.isFinite(postMs) && postMs < organicCutoffMs) {
            continue;
          }
          // Skip archived 30d notes (still kept in store & baseline)
          if (existing && existing.trackingStatus === 'archived_30d') {
            continue;
          }

          notesSeen += 1;

          let xhsHexNoteId = existing?.xhsHexNoteId || '';
          let canonicalNoteUrl = existing?.noteUrl || '';
          let matchedCreator = existing
            ? bucket.creators.find((c) => c.id === existing.creatorId) || bucket.creators[0]
            : bucket.creators[0];
          let matchedPost = existing?.xhsPostId
            ? (db.xhsPosts || []).find((p) => p && p.id === existing.xhsPostId) || null
            : null;
          let matchedBy = existing?.matchedBy || null;

          // First pass: fast local title+time match (zero Huitun HTTP calls!)
          if (!matchedPost && (!existing || existing.sourceKind === 'organic')) {
            const fastMatch = await matchNoteToCreatorAndPost({
              note: rawNote,
              candidateCreators: bucket.creators,
              db,
              xhsHexNoteId,
            });
            matchedCreator = fastMatch.creator;
            matchedPost = fastMatch.post;
            matchedBy = fastMatch.matchedBy;
          }

          // Only call /note/detail when:
          // (a) matched to a pipeline xhsPost needing canonical link/hexId, OR
          // (b) creator has a URL-bound post not yet linked to any trackedNote, OR
          // (c) recent organic note within per-poll cap (avoids N+1 storm on first bootstrap!)
          const linkedPostIdsNow = new Set(
            Object.values(store.trackedNotes)
              .map((tn) => tn?.xhsPostId)
              .filter(Boolean)
          );
          const needsUrlMatchNow =
            hasUrlBoundUnlinkedPost &&
            (db.xhsPosts || []).some(
              (p) =>
                p &&
                bucket.creators.some((c) => c.id === p.creatorId) &&
                Boolean(p.publishedNoteUrl) &&
                !linkedPostIdsNow.has(p.id) &&
                ['monitored_published', 'ready', 'claimed', 'pending_confirm'].includes(p.publishStatus)
            );
          const ageHForDetail = Number.isFinite(postMs) ? (nowMs - postMs) / 3600_000 : Infinity;
          const shouldFetchDetail =
            !xhsHexNoteId &&
            (Boolean(matchedPost) ||
              (needsUrlMatchNow && ageHForDetail <= 35 * 24) ||
              (!bootstrapBaseline &&
                ageHForDetail <= 72 &&
                organicDetailLookups < MAX_ORGANIC_DETAIL_LOOKUPS_PER_POLL));

          if (shouldFetchDetail) {
            if (!matchedPost && !needsUrlMatchNow) {
              organicDetailLookups += 1;
            }
            try {
              const det = await fetchNoteDetail(htId);
              if (det) {
                if (det.xhsHexNoteId) xhsHexNoteId = det.xhsHexNoteId;
                if (det.noteLink) canonicalNoteUrl = det.noteLink;
                else if (xhsHexNoteId) {
                  canonicalNoteUrl = `https://www.xiaohongshu.com/explore/${xhsHexNoteId}`;
                }
              }
            } catch (err) {
              if (err instanceof HuitunAuthError) throw err;
              warnings.push(`笔记详情获取失败 (${htId}): ${err?.message || 'unknown'}`);
            }

            // Re-run match with resolved hex note ID if still unlinked
            if (!matchedPost && xhsHexNoteId) {
              const hexMatch = await matchNoteToCreatorAndPost({
                note: rawNote,
                candidateCreators: bucket.creators,
                db,
                xhsHexNoteId,
              });
              if (hexMatch.post) {
                matchedCreator = hexMatch.creator;
                matchedPost = hexMatch.post;
                matchedBy = hexMatch.matchedBy;
              }
            }
          }

          const baseline = store.creatorBaselines[matchedCreator.id];
          const isNew = !existing;
          const record = existing || {
            trackedNoteId: trackedKey,
            huitunNoteId: htId,
            huitunAnchorId: bucket.anchorId,
            xhsHexNoteId: xhsHexNoteId || '',
            noteUrl: canonicalNoteUrl || '',
            creatorId: matchedCreator.id,
            orgId: matchedCreator.orgId || 'org-individual',
            creatorName: matchedCreator.name || '',
            title: String(rawNote.title || '').trim(),
            coverUrl: String(rawNote.imageUrl || '').trim(),
            noteType: String(rawNote.type || 'normal').trim(),
            isCommercial: Boolean(rawNote.businessNote || rawNote.advert),
            publishedAt: postIso || null,
            publishedDateStr: postIso ? formatBeijingDate(Date.parse(postIso)) : '',
            sourceKind: 'organic',
            xhsPostId: null,
            matchedBy: null,
            attribution: null,
            trackingStatus: 'active',
            milestones: buildEmptyMilestones(),
            latest: {},
            manualMetrics: {
              exposure: null,
              ctr: null,
              fansGained: null,
              note: '',
              updatedAt: null,
            },
            commentInsights: {
              hotWords: [],
              emotion: null,
              milestonesFetched: [],
              updatedAt: null,
            },
            exportHistory: {
              lastExportedFuxiAt: null,
              lastExportedHermesAt: null,
            },
            snapshots: [],
            createdAt: nowIso,
            updatedAt: nowIso,
          };

          if (isNew) newNotesAdded += 1;
          record.title = String(rawNote.title || record.title || '').trim();
          if (rawNote.imageUrl) record.coverUrl = String(rawNote.imageUrl).trim();
          if (xhsHexNoteId) record.xhsHexNoteId = xhsHexNoteId;
          if (canonicalNoteUrl) record.noteUrl = canonicalNoteUrl;
          if (postIso && !record.publishedAt) {
            record.publishedAt = postIso;
            record.publishedDateStr = formatBeijingDate(Date.parse(postIso));
          }

          if (matchedPost) {
            const wasOrganic = record.sourceKind !== 'pipeline' || !record.xhsPostId;
            record.sourceKind = 'pipeline';
            record.creatorId = matchedCreator.id;
            record.orgId = matchedPost.orgId || matchedCreator.orgId || 'org-individual';
            record.creatorName = matchedCreator.name || record.creatorName;
            record.xhsPostId = matchedPost.id;
            record.matchedBy = matchedBy || record.matchedBy || 'auto';
            record.attribution = buildAttributionFromPost(db, matchedPost, matchedCreator);

            // Auto-upgrade forgotten ready/claimed post to monitored_published
            if (matchedPost.publishStatus === 'ready' || matchedPost.publishStatus === 'claimed') {
              matchedPost.publishStatus = 'monitored_published';
              matchedPost.monitoredPublishedAt = matchedPost.monitoredPublishedAt || nowLabel;
              matchedPost.publishedAt = matchedPost.publishedAt || record.publishedAt || nowIso;
              if (!matchedPost.publishedNoteUrl && record.noteUrl) {
                matchedPost.publishedNoteUrl = record.noteUrl;
              }
              matchedPost.verifiedBy = matchedPost.verifiedBy || 'huitun_auto';
              matchedPost.updatedAt = nowLabel;
              dbMutated = true;
              autoLinkedPosts += 1;
            } else if (wasOrganic && !matchedPost.publishedNoteUrl && record.noteUrl) {
              matchedPost.publishedNoteUrl = record.noteUrl;
              dbMutated = true;
            }
          }

          const huitunUpdateIso = parseBeijingTimestampToIso(rawNote.updateTime);
          const huitunUpdateMs = huitunUpdateIso ? Date.parse(huitunUpdateIso) : 0;
          const likes = toSafeCount(rawNote.likeCount);
          const saves = toSafeCount(rawNote.collectedCount);
          const comments = toSafeCount(rawNote.commentsCount);
          const shares = toSafeCount(rawNote.sharedCount);
          const estimatedReads =
            rawNote.read !== undefined && rawNote.read !== null && rawNote.read !== ''
              ? toSafeCount(rawNote.read)
              : null;
          const isDeleted = Number(rawNote.isDeleted || 0) === 1;

          const prevLatest = record.snapshots[record.snapshots.length - 1] || null;
          record.latest = {
            likes,
            saves,
            comments,
            shares,
            estimatedReads,
            isDeleted,
            capturedAt: nowIso,
            huitunUpdateTime: huitunUpdateIso,
            slr: null,
            wcm: null,
            pcqi: null,
          };
          recomputeTrackedNoteDerived(record, baseline);

          // 8-milestone freezing with freshness transparency
          const pubMs = record.publishedAt ? Date.parse(record.publishedAt) : NaN;
          const hoursSincePublish = Number.isFinite(pubMs) ? (nowMs - pubMs) / 3600_000 : NaN;
          let newlyTriggeredMilestone = null;
          let newlyTriggeredFreshness = 'fresh';
          let shouldAppendSnapshot = isNew || metricsDiffer(prevLatest, record.latest);

          if (Number.isFinite(hoursSincePublish) && hoursSincePublish >= 0) {
            for (let i = 0; i < MONITOR_MILESTONES.length; i += 1) {
              const m = MONITOR_MILESTONES[i];
              const nextM = MONITOR_MILESTONES[i + 1] || null;
              if (hoursSincePublish < m.hours) continue;
              const isFresh =
                huitunUpdateMs > 0 && huitunUpdateMs >= pubMs + m.hours * 0.5 * 3600_000;
              const freshness = isFresh ? 'fresh' : 'pending_huitun_refresh';
              const curSlot = record.milestones[m.key];

              if (!curSlot) {
                record.milestones[m.key] = {
                  capturedAt: nowIso,
                  huitunUpdateTime: huitunUpdateIso,
                  freshness,
                  likes,
                  saves,
                  comments,
                  shares,
                  estimatedReads,
                  slr: record.latest.slr,
                  wcm: record.latest.wcm,
                  pcqi: record.latest.pcqi,
                };
                milestonesFrozen += 1;
                newlyTriggeredMilestone = m.key;
                newlyTriggeredFreshness = freshness;
                shouldAppendSnapshot = true;

                if (
                  COMMENT_INSIGHT_MILESTONES.has(m.key) &&
                  record.sourceKind === 'pipeline' &&
                  comments > 0 &&
                  commentsFetched < MAX_COMMENT_INSIGHTS_PER_POLL &&
                  !(record.commentInsights?.milestonesFetched || []).includes(m.key)
                ) {
                  try {
                    const insights = await fetchNoteCommentInsights(htId);
                    record.commentInsights = {
                      hotWords: insights.hotWords,
                      emotion: insights.emotion,
                      milestonesFetched: [
                        ...(record.commentInsights?.milestonesFetched || []),
                        m.key,
                      ],
                      updatedAt: nowIso,
                    };
                    commentsFetched += 1;
                  } catch (err) {
                    if (err instanceof HuitunAuthError) throw err;
                  }
                }
              } else if (
                curSlot.freshness === 'pending_huitun_refresh' &&
                isFresh &&
                (!nextM || hoursSincePublish < nextM.hours)
              ) {
                record.milestones[m.key] = {
                  capturedAt: nowIso,
                  huitunUpdateTime: huitunUpdateIso,
                  freshness: 'fresh',
                  likes,
                  saves,
                  comments,
                  shares,
                  estimatedReads,
                  slr: record.latest.slr,
                  wcm: record.latest.wcm,
                  pcqi: record.latest.pcqi,
                };
                milestonesUpgraded += 1;
                newlyTriggeredMilestone = m.key;
                newlyTriggeredFreshness = 'fresh';
                shouldAppendSnapshot = true;
              }
            }
          }

          if (shouldAppendSnapshot) {
            record.snapshots.push(
              buildSnapshotObj({
                likes,
                saves,
                comments,
                shares,
                estimatedReads,
                isDeleted,
                capturedAt: nowIso,
                huitunUpdateTime: huitunUpdateIso,
                milestoneKey: newlyTriggeredMilestone,
                freshness: newlyTriggeredFreshness,
              })
            );
            if (record.snapshots.length > MAX_SNAPSHOTS_PER_NOTE) {
              record.snapshots = record.snapshots.slice(-MAX_SNAPSHOTS_PER_NOTE);
            }
          }

          // Lifecycle transitions
          if (isDeleted) {
            record.trackingStatus = 'deleted';
          } else if (
            record.milestones['T+30d'] ||
            (Number.isFinite(hoursSincePublish) && hoursSincePublish > ARCHIVE_AFTER_HOURS)
          ) {
            record.trackingStatus = 'archived_30d';
          } else {
            record.trackingStatus = 'active';
          }

          record.updatedAt = nowIso;
          store.trackedNotes[trackedKey] = record;

          if (record.xhsPostId && syncSummaryToXhsPost(db, record)) {
            dbMutated = true;
          }
        }
      }

      if (dbMutated && typeof saveDb === 'function') {
        saveDb();
      }

      const summary = {
        polledAt: nowIso,
        bootstrapBaseline: Boolean(bootstrapBaseline),
        creatorsEligible: eligible.length,
        creatorsResolved,
        creatorsMissed,
        anchorsPolled,
        notesSeen,
        newNotesAdded,
        milestonesFrozen,
        milestonesUpgraded,
        autoLinkedPosts,
        commentsFetched,
        warningsCount: warnings.length,
        warnings: warnings.slice(0, 20),
      };
      store.huitunHealth = {
        status: 'ok',
        lastPollAt: nowIso,
        lastSuccessAt: nowIso,
        lastError: '',
        lastErrorCode: '',
        lastSummary: summary,
      };
      saveMonitorStore(storePath, store);
      return { ok: true, authExpired: false, dbMutated, summary, huitunHealth: store.huitunHealth };
    } catch (err) {
      const isAuth = err instanceof HuitunAuthError;
      if (dbMutated && typeof saveDb === 'function') {
        saveDb();
      }
      store.huitunHealth = {
        ...store.huitunHealth,
        status: isAuth ? 'auth_expired' : 'error',
        lastPollAt: nowIso,
        lastError: String(err?.message || 'poll_failed'),
        lastErrorCode: String(err?.code || (isAuth ? 'AUTH_EXPIRED' : 'POLL_ERROR')),
      };
      saveMonitorStore(storePath, store);
      return {
        ok: false,
        authExpired: isAuth,
        error: store.huitunHealth.lastError,
        code: store.huitunHealth.lastErrorCode,
        huitunHealth: store.huitunHealth,
      };
    }
  })();

  activePolls.set(storePath, runPromise);
  try {
    return await runPromise;
  } finally {
    activePolls.delete(storePath);
  }
}

export function updateManualMetrics({
  storePath,
  db,
  saveDb = null,
  trackedNoteId,
  payload = {},
}) {
  const store = loadMonitorStore(storePath);
  const record = store.trackedNotes[trackedNoteId];
  if (!record) return { ok: false, status: 404, error: '未找到该监控笔记' };

  const cur = record.manualMetrics || {
    exposure: null,
    ctr: null,
    fansGained: null,
    note: '',
    updatedAt: null,
  };

  if (Object.prototype.hasOwnProperty.call(payload, 'exposure')) {
    const exp = toNullableNonNegNumber(payload.exposure);
    cur.exposure = exp === null ? null : Math.round(exp);
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'ctr')) {
    const ctr = toNullableNonNegNumber(payload.ctr);
    cur.ctr = ctr === null ? null : round(Math.min(100, ctr), 2);
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'fansGained')) {
    const fg = toNullableNonNegNumber(payload.fansGained);
    cur.fansGained = fg === null ? null : Math.round(fg);
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'note')) {
    cur.note = String(payload.note ?? '').trim().slice(0, 500);
  }
  cur.updatedAt = new Date().toISOString();
  record.manualMetrics = cur;
  record.updatedAt = cur.updatedAt;

  const baseline = store.creatorBaselines[record.creatorId];
  recomputeTrackedNoteDerived(record, baseline);
  saveMonitorStore(storePath, store);

  let dbMutated = false;
  if (record.xhsPostId && syncSummaryToXhsPost(db, record)) {
    dbMutated = true;
    if (typeof saveDb === 'function') saveDb();
  }
  return { ok: true, record, dbMutated };
}

export function linkTrackedNoteToXhsPost({
  storePath,
  db,
  saveDb = null,
  trackedNoteId,
  xhsPostId,
}) {
  const store = loadMonitorStore(storePath);
  const record = store.trackedNotes[trackedNoteId];
  if (!record) return { ok: false, status: 404, error: '未找到该监控笔记' };

  const prevPostId = record.xhsPostId;
  let dbMutated = false;

  if (!xhsPostId) {
    record.sourceKind = 'organic';
    record.xhsPostId = null;
    record.matchedBy = null;
    record.attribution = null;
    record.updatedAt = new Date().toISOString();
    if (prevPostId && clearSummaryFromXhsPost(db, prevPostId, trackedNoteId)) {
      dbMutated = true;
    }
    saveMonitorStore(storePath, store);
    if (dbMutated && typeof saveDb === 'function') saveDb();
    return { ok: true, record, dbMutated };
  }

  const targetPost = (db.xhsPosts || []).find((p) => p && p.id === xhsPostId);
  if (!targetPost) {
    return { ok: false, status: 404, error: '未找到要关联的 ShowMe 笔记' };
  }
  const creator = (db.creators || []).find((c) => c && c.id === targetPost.creatorId) || null;
  if (prevPostId && prevPostId !== targetPost.id && clearSummaryFromXhsPost(db, prevPostId, trackedNoteId)) {
    dbMutated = true;
  }

  record.sourceKind = 'pipeline';
  record.creatorId = targetPost.creatorId;
  record.orgId = targetPost.orgId || creator?.orgId || record.orgId || 'org-individual';
  if (creator?.name) record.creatorName = creator.name;
  record.xhsPostId = targetPost.id;
  record.matchedBy = 'manual_link';
  record.attribution = buildAttributionFromPost(db, targetPost, creator);
  record.updatedAt = new Date().toISOString();

  const baseline = store.creatorBaselines[record.creatorId];
  recomputeTrackedNoteDerived(record, baseline);
  saveMonitorStore(storePath, store);

  if (!targetPost.publishedNoteUrl && record.noteUrl) {
    targetPost.publishedNoteUrl = record.noteUrl;
    dbMutated = true;
  }
  if (syncSummaryToXhsPost(db, record)) {
    dbMutated = true;
  }
  if (dbMutated && typeof saveDb === 'function') saveDb();

  return { ok: true, record, dbMutated };
}

function summarizeGroup(records) {
  if (!records.length) {
    return { count: 0, avgLikes: null, avgSaves: null, avgComments: null, avgSlr: null, avgWcm: null };
  }
  return {
    count: records.length,
    avgLikes: round(mean(records.map((r) => r.latest?.likes ?? 0)), 1),
    avgSaves: round(mean(records.map((r) => r.latest?.saves ?? 0)), 1),
    avgComments: round(mean(records.map((r) => r.latest?.comments ?? 0)), 1),
    avgSlr: round(mean(records.map((r) => r.latest?.slr).filter((v) => v !== null)), 3),
    avgWcm: round(mean(records.map((r) => r.latest?.wcm).filter((v) => v !== null)), 2),
  };
}

export function buildMonitorOverview({
  storePath,
  db,
  canSeeOrg,
  creatorId = '',
  sourceKind = 'all',
  trackingStatus = 'all',
  search = '',
}) {
  const store = loadMonitorStore(storePath);
  const allRecords = Object.values(store.trackedNotes).filter((r) => r && canSeeOrg(r.orgId, r.creatorId));
  const nowMs = Date.now();
  const q = String(search || '').trim().toLowerCase();

  const filtered = allRecords
    .filter((r) => !creatorId || r.creatorId === creatorId)
    .filter((r) => sourceKind === 'all' || r.sourceKind === sourceKind)
    .filter((r) => trackingStatus === 'all' || r.trackingStatus === trackingStatus)
    .filter((r) => {
      if (!q) return true;
      const hay = [
        r.title,
        r.creatorName,
        r.attribution?.topicId,
        r.attribution?.hermesNoteId,
        r.attribution?.styleLabel,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')))
    .map((r) => {
      const pubMs = r.publishedAt ? Date.parse(r.publishedAt) : NaN;
      const ageHours = Number.isFinite(pubMs) ? round((nowMs - pubMs) / 3600_000, 1) : null;
      return {
        trackedNoteId: r.trackedNoteId,
        huitunNoteId: r.huitunNoteId,
        xhsHexNoteId: r.xhsHexNoteId,
        noteUrl: r.noteUrl,
        creatorId: r.creatorId,
        creatorName: r.creatorName,
        title: r.title,
        coverUrl: r.coverUrl,
        noteType: r.noteType,
        isCommercial: r.isCommercial,
        publishedAt: r.publishedAt,
        publishedDateStr: r.publishedDateStr,
        ageHours,
        sourceKind: r.sourceKind,
        xhsPostId: r.xhsPostId,
        matchedBy: r.matchedBy,
        attribution: r.attribution,
        trackingStatus: r.trackingStatus,
        milestones: r.milestones,
        latest: r.latest,
        manualMetrics: r.manualMetrics,
        exportHistory: r.exportHistory,
        snapshotCount: Array.isArray(r.snapshots) ? r.snapshots.length : 0,
        hasCommentInsights: Boolean((r.commentInsights?.hotWords || []).length > 0),
        updatedAt: r.updatedAt,
      };
    });

  const pipelineRecords = allRecords.filter((r) => r.sourceKind === 'pipeline' && r.trackingStatus !== 'deleted');
  const organicRecords = allRecords.filter((r) => r.sourceKind === 'organic' && r.trackingStatus !== 'deleted');
  const t7dReadyUnexported = pipelineRecords.filter(
    (r) =>
      r.milestones?.['T+7d'] &&
      (!r.exportHistory?.lastExportedFuxiAt || !r.exportHistory?.lastExportedHermesAt)
  ).length;

  const creatorOrgMap = new Map((db.creators || []).map((c) => [c.id, c.orgId || 'org-individual']));
  const baselines = Object.values(store.creatorBaselines)
    .filter((b) => b && canSeeOrg(creatorOrgMap.get(b.creatorId) || 'org-individual', b.creatorId))
    .map((b) => ({
      creatorId: b.creatorId,
      creatorName: b.creatorName,
      huitunAnchorId: b.huitunAnchorId,
      huitunNick: b.huitunNick,
      fans: b.fans,
      medianLikes30d: b.medianLikes30d,
      medianLikes90d: b.medianLikes90d,
      notes30dCount: b.notes30dCount || 0,
      lastPolledAt: b.lastPolledAt,
    }))
    .sort((a, b) => (b.fans ?? -1) - (a.fans ?? -1));

  return {
    ok: true,
    huitunAuth: getHuitunAuthStatus(),
    huitunHealth: store.huitunHealth,
    milestonesMeta: MONITOR_MILESTONES,
    kpi: {
      totalTracked: allRecords.length,
      activeTracked: allRecords.filter((r) => r.trackingStatus === 'active').length,
      archivedTracked: allRecords.filter((r) => r.trackingStatus === 'archived_30d').length,
      deletedTracked: allRecords.filter((r) => r.trackingStatus === 'deleted').length,
      pipelineCount: pipelineRecords.length,
      organicCount: organicRecords.length,
      t7dReadyUnexported,
      baselinesResolved: baselines.filter((b) => Boolean(b.huitunAnchorId)).length,
      baselinesTotal: baselines.length,
      comparison: {
        pipeline: summarizeGroup(pipelineRecords),
        organic: summarizeGroup(organicRecords),
      },
    },
    baselines,
    notes: filtered,
  };
}

export function getMonitorNoteDetail({ storePath, db, canSeeOrg, trackedNoteId }) {
  const store = loadMonitorStore(storePath);
  const record = store.trackedNotes[trackedNoteId];
  if (!record) return { ok: false, status: 404, error: '未找到该监控笔记' };
  if (!canSeeOrg(record.orgId, record.creatorId)) {
    return { ok: false, status: 403, error: '无权查看该机构监控笔记' };
  }
  const baseline = store.creatorBaselines[record.creatorId] || null;
  const candidatePosts = (db.xhsPosts || [])
    .filter((p) => p && canSeeOrg(p.orgId, p.creatorId))
    .filter((p) => p.creatorId === record.creatorId || p.id === record.xhsPostId)
    .sort((a, b) => String(b.dateStr || '').localeCompare(String(a.dateStr || '')))
    .slice(0, 30)
    .map((p) => ({
      id: p.id,
      title: p.title,
      dateStr: p.dateStr,
      publishStatus: p.publishStatus,
      topicId: p.externalTopicId || p.hermesMeta?.topicId || '',
      styleLabel: p.hermesMeta?.styleLabel || '',
    }));

  return {
    ok: true,
    note: record,
    baseline,
    milestonesMeta: MONITOR_MILESTONES,
    candidatePosts,
  };
}

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function pickMetricsForMilestone(record, milestoneParam) {
  if (milestoneParam && milestoneParam !== 'latest' && record.milestones?.[milestoneParam]) {
    const slot = record.milestones[milestoneParam];
    return {
      milestone: milestoneParam,
      likes: slot.likes ?? 0,
      saves: slot.saves ?? 0,
      comments: slot.comments ?? 0,
      shares: slot.shares ?? 0,
      estimatedReads: slot.estimatedReads ?? null,
      slr: slot.slr ?? null,
      wcm: slot.wcm ?? null,
      pcqi: slot.pcqi ?? null,
      huitunUpdateTime: slot.huitunUpdateTime || record.latest?.huitunUpdateTime || null,
      freshness: slot.freshness || 'fresh',
    };
  }
  if (milestoneParam && milestoneParam !== 'latest' && !record.milestones?.[milestoneParam]) {
    return null;
  }
  return {
    milestone: resolveLatestReachedMilestoneKey(record) || 'latest',
    likes: record.latest?.likes ?? 0,
    saves: record.latest?.saves ?? 0,
    comments: record.latest?.comments ?? 0,
    shares: record.latest?.shares ?? 0,
    estimatedReads: record.latest?.estimatedReads ?? null,
    slr: record.latest?.slr ?? null,
    wcm: record.latest?.wcm ?? null,
    pcqi: record.latest?.pcqi ?? null,
    huitunUpdateTime: record.latest?.huitunUpdateTime || null,
    freshness: 'latest',
  };
}

export function buildMonitorExport({
  storePath,
  canSeeOrg,
  format = 'csv',
  milestone = 'T+7d',
  sourceKind = '',
  since = '',
  until = '',
  onlyUnexported = false,
  markExported = false,
}) {
  const store = loadMonitorStore(storePath);
  const resolvedFormat = ['fuxi_jsonl', 'hermes_jsonl', 'csv'].includes(format) ? format : 'csv';
  const resolvedSource = sourceKind || (resolvedFormat === 'csv' ? 'all' : 'pipeline');
  const sinceMs = since ? Date.parse(parseBeijingTimestampToIso(since) || '') : NaN;
  const untilMs = until ? Date.parse(parseBeijingTimestampToIso(until) || '') : NaN;
  const nowIso = new Date().toISOString();

  const records = Object.values(store.trackedNotes)
    .filter((r) => r && canSeeOrg(r.orgId, r.creatorId))
    .filter((r) => resolvedSource === 'all' || r.sourceKind === resolvedSource)
    .filter((r) => {
      const pubMs = r.publishedAt ? Date.parse(r.publishedAt) : NaN;
      if (Number.isFinite(sinceMs) && (!Number.isFinite(pubMs) || pubMs < sinceMs)) return false;
      if (Number.isFinite(untilMs) && (!Number.isFinite(pubMs) || pubMs > untilMs + 86400 * 1000)) return false;
      return true;
    })
    .filter((r) => {
      if (!onlyUnexported) return true;
      if (resolvedFormat === 'fuxi_jsonl') return !r.exportHistory?.lastExportedFuxiAt;
      if (resolvedFormat === 'hermes_jsonl') return !r.exportHistory?.lastExportedHermesAt;
      return true;
    })
    .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));

  if (resolvedFormat === 'fuxi_jsonl') {
    const lines = [];
    const exportedIds = [];
    for (const r of records) {
      const topicId = String(r.attribution?.topicId || '').trim();
      if (!topicId) continue;
      const picked = pickMetricsForMilestone(r, milestone);
      if (!picked) continue;
      const baseline = store.creatorBaselines[r.creatorId] || null;
      const manualExp = r.manualMetrics?.exposure ?? null;
      const entry = {
        recorded_at: nowIso,
        blogger_id: r.attribution?.bloggerId || r.creatorId,
        feedback_type: 'performance_metric',
        source_role: 'showme_monitor',
        topic_id: topicId,
        ...(r.attribution?.fuxiTemplateCode ? { template_code: r.attribution.fuxiTemplateCode } : {}),
        ...(r.attribution?.fuxiMixBucket ? { mix_bucket: r.attribution.fuxiMixBucket } : {}),
        milestone: picked.milestone,
        freshness: picked.freshness,
        summary: `ShowMe 灰豚监控 ${picked.milestone}（赞${picked.likes}/藏${picked.saves}/评${picked.comments}/转${picked.shares}${manualExp !== null ? `/真实曝光${manualExp}` : '/真实曝光未填'}）`,
        metrics: {
          likes_7d: picked.likes,
          saves_7d: picked.saves,
          comments_7d: picked.comments,
          shares_7d: picked.shares,
          reads_7d: manualExp,
          estimated_reads_7d: picked.estimatedReads,
          fans: baseline?.fans ?? 0,
          author_med_likes: getEffectiveAuthorMedian(baseline),
          slr_7d: picked.slr,
          wcm_7d: picked.wcm,
          pcqi_7d: picked.pcqi,
        },
        published_note_url: r.noteUrl || '',
        huitun_note_id: r.huitunNoteId,
        huitun_update_time: picked.huitunUpdateTime,
      };
      lines.push(JSON.stringify(entry));
      exportedIds.push(r.trackedNoteId);
    }
    if (markExported && exportedIds.length > 0) {
      for (const id of exportedIds) {
        const rec = store.trackedNotes[id];
        if (!rec) continue;
        rec.exportHistory = { ...(rec.exportHistory || {}), lastExportedFuxiAt: nowIso };
      }
      saveMonitorStore(storePath, store);
    }
    return {
      format: resolvedFormat,
      count: lines.length,
      contentType: 'application/x-ndjson; charset=utf-8',
      filename: `showme-fuxi-metrics-${milestone}-${formatBeijingDate(Date.now())}.jsonl`,
      body: lines.length ? `${lines.join('\n')}\n` : '',
    };
  }

  if (resolvedFormat === 'hermes_jsonl') {
    const lines = [];
    const exportedIds = [];
    for (const r of records) {
      const noteId = String(r.attribution?.hermesNoteId || '').trim();
      if (!noteId) continue;
      const picked = pickMetricsForMilestone(r, milestone);
      if (!picked) continue;
      const manualExp = r.manualMetrics?.exposure ?? null;
      const entry = {
        ts: nowIso,
        date: r.publishedDateStr || formatBeijingDate(Date.now()),
        bloggerId: r.attribution?.bloggerId || r.creatorId,
        noteId,
        topicId: r.attribution?.topicId || '',
        visualTemplate: r.attribution?.visualTemplate || '',
        subVariant: r.attribution?.subVariant || '',
        styleLabel: r.attribution?.styleLabel || '',
        coverVisualType: r.attribution?.coverVisualType || '',
        slideBand: r.attribution?.slideBand || '',
        hookType: r.attribution?.hookType || '',
        milestone: picked.milestone,
        freshness: picked.freshness,
        exposure: manualExp,
        exposureSource: manualExp !== null ? 'manual' : 'missing',
        estimatedReads: picked.estimatedReads,
        ctr: r.manualMetrics?.ctr ?? null,
        likes: picked.likes,
        saves: picked.saves,
        comments: picked.comments,
        shares: picked.shares,
        slr: picked.slr,
        wcm: picked.wcm,
        publishedAt: r.publishedAt,
        huitunUpdateTime: picked.huitunUpdateTime,
      };
      lines.push(JSON.stringify(entry));
      exportedIds.push(r.trackedNoteId);
    }
    if (markExported && exportedIds.length > 0) {
      for (const id of exportedIds) {
        const rec = store.trackedNotes[id];
        if (!rec) continue;
        rec.exportHistory = { ...(rec.exportHistory || {}), lastExportedHermesAt: nowIso };
      }
      saveMonitorStore(storePath, store);
    }
    return {
      format: resolvedFormat,
      count: lines.length,
      contentType: 'application/x-ndjson; charset=utf-8',
      filename: `showme-hermes-metrics-${milestone}-${formatBeijingDate(Date.now())}.jsonl`,
      body: lines.length ? `${lines.join('\n')}\n` : '',
    };
  }

  // CSV with UTF-8 BOM and all 8 milestones
  const baseHeaders = [
    'tracked_note_id',
    'huitun_note_id',
    'creator_id',
    'creator_name',
    'source_kind',
    'tracking_status',
    'title',
    'note_url',
    'published_at',
    'topic_id',
    'hermes_note_id',
    'visual_template',
    'style_label',
    'latest_likes',
    'latest_saves',
    'latest_comments',
    'latest_shares',
    'estimated_reads',
    'slr',
    'wcm',
    'pcqi',
    'manual_exposure',
    'manual_ctr',
    'manual_fans_gained',
    'manual_note',
    'huitun_update_time',
  ];
  const milestoneHeaders = MONITOR_MILESTONES.flatMap((m) => [
    `${m.key}_likes`,
    `${m.key}_saves`,
    `${m.key}_comments`,
    `${m.key}_freshness`,
  ]);
  const headers = [...baseHeaders, ...milestoneHeaders];
  const rows = [headers.map(csvEscape).join(',')];

  for (const r of records) {
    const base = [
      r.trackedNoteId,
      r.huitunNoteId,
      r.creatorId,
      r.creatorName,
      r.sourceKind,
      r.trackingStatus,
      r.title,
      r.noteUrl || '',
      r.publishedAt || '',
      r.attribution?.topicId || '',
      r.attribution?.hermesNoteId || '',
      r.attribution?.visualTemplate || '',
      r.attribution?.styleLabel || '',
      r.latest?.likes ?? 0,
      r.latest?.saves ?? 0,
      r.latest?.comments ?? 0,
      r.latest?.shares ?? 0,
      r.latest?.estimatedReads ?? '',
      r.latest?.slr ?? '',
      r.latest?.wcm ?? '',
      r.latest?.pcqi ?? '',
      r.manualMetrics?.exposure ?? '',
      r.manualMetrics?.ctr ?? '',
      r.manualMetrics?.fansGained ?? '',
      r.manualMetrics?.note || '',
      r.latest?.huitunUpdateTime || '',
    ];
    const mVals = MONITOR_MILESTONES.flatMap((m) => {
      const slot = r.milestones?.[m.key];
      return slot
        ? [slot.likes ?? 0, slot.saves ?? 0, slot.comments ?? 0, slot.freshness || '']
        : ['', '', '', ''];
    });
    rows.push([...base, ...mVals].map(csvEscape).join(','));
  }

  return {
    format: 'csv',
    count: records.length,
    contentType: 'text/csv; charset=utf-8',
    filename: `showme-note-monitor-${formatBeijingDate(Date.now())}.csv`,
    body: `\uFEFF${rows.join('\r\n')}\r\n`,
  };
}

export function isInFuxiHarvestYieldWindow(now = new Date()) {
  const ms = now instanceof Date ? now.getTime() : Number(now);
  const bj = new Date((Number.isFinite(ms) ? ms : Date.now()) + BEIJING_OFFSET_MS);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  // Yield to Fuxi night harvest (00:30) and morning harvest/run-daily (07:00-07:40)
  return (mins >= 25 && mins <= 70) || (mins >= 415 && mins <= 470);
}

export function checkSharedFuxiAuthAlert(statePath = getHuitunStorageStatePath(), explicitAlertPath = '') {
  const candidates = [];
  if (explicitAlertPath) {
    candidates.push(explicitAlertPath);
  } else if (process.env.FUXI_AUTH_ALERT_PATH) {
    candidates.push(process.env.FUXI_AUTH_ALERT_PATH);
  } else {
    candidates.push('/root/apps/fuxi/data/harvester/auth-alert.json');
    if (statePath) {
      candidates.push(path.resolve(path.dirname(statePath), '..', 'data', 'harvester', 'auth-alert.json'));
    }
  }
  const alertPath = candidates.find((p) => p && fs.existsSync(p));
  if (!alertPath) return { blocked: false, alertPath: '', message: '' };

  try {
    const alertStat = fs.statSync(alertPath);
    if (statePath && fs.existsSync(statePath)) {
      const stateStat = fs.statSync(statePath);
      if (stateStat.mtimeMs > alertStat.mtimeMs) {
        return { blocked: false, alertPath, message: 'cleared_after_state_refresh' };
      }
    }
    let msg = 'Fuxi 灰豚登录态告警生效中';
    try {
      const parsed = JSON.parse(fs.readFileSync(alertPath, 'utf8'));
      if (parsed?.message) msg = String(parsed.message);
    } catch {
      // ignore parse failure, still block
    }
    return { blocked: true, alertPath, message: msg };
  } catch {
    return { blocked: false, alertPath: '', message: '' };
  }
}

export function startNoteMonitorScheduler(getDb, saveDb, { storePath, intervalMs = 0 } = {}) {
  if (!storePath) return { close() {} };
  const safeInterval = Math.max(60_000, Number(intervalMs) || getNoteMonitorIntervalMs());
  const checkCadenceMs = Math.min(15 * 60 * 1000, safeInterval);
  let running = false;

  const runTick = async () => {
    if (running || isTestRuntime() || !isNoteMonitorEnabled()) return;
    const auth = getHuitunAuthStatus();
    if (!auth.configured) return;
    if (isInFuxiHarvestYieldWindow()) {
      return;
    }
    const alertCheck = checkSharedFuxiAuthAlert(auth.statePath);
    if (alertCheck.blocked) {
      console.warn(`[NoteMonitor] Skipped poll due to shared Fuxi auth alert: ${alertCheck.message}`);
      return;
    }
    const storeSnapshot = loadMonitorStore(storePath);
    const lastPollMs = storeSnapshot.huitunHealth?.lastPollAt
      ? Date.parse(storeSnapshot.huitunHealth.lastPollAt)
      : 0;
    if (lastPollMs && Date.now() - lastPollMs < safeInterval) {
      return;
    }
    running = true;
    try {
      const db = getDb();
      const res = await runNoteMonitorPoll(db, saveDb, { storePath });
      if (res.ok && res.summary) {
        const s = res.summary;
        console.log(
          `[NoteMonitor] OK anchors=${s.anchorsPolled} resolved=${s.creatorsResolved}/${s.creatorsEligible} notes=${s.notesSeen} +${s.newNotesAdded} ms=${s.milestonesFrozen} upg=${s.milestonesUpgraded} linked=${s.autoLinkedPosts}`
        );
      } else if (!res.skipped) {
        console.warn(`[NoteMonitor] Poll failed: ${res.error || res.reason}`);
      }
    } catch (err) {
      console.error('[NoteMonitor Error]', err?.message);
    } finally {
      running = false;
    }
  };

  const bootTimer = setTimeout(runTick, BOOT_POLL_DELAY_MS);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();
  const timer = setInterval(runTick, checkCadenceMs);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    close() {
      clearTimeout(bootTimer);
      clearInterval(timer);
    },
  };
}
