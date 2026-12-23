import {
  compactAbsorbedShowMeDeltas,
  detectExternalCacheNoteDiff,
  findExternalCachedAccount,
  findExternalCachedNoteById,
  mergeRichestNoteFields,
  noteRichnessScore,
} from './externalXhsCacheService.mjs';
import { invalidateCreatorContextCache } from './creatorContextCacheService.mjs';
import { getContentCompleteness } from './noteDigestService.mjs';
import { getBeijingNow } from '../utils/time.mjs';

const DEFAULT_DIFF_INTERVAL_MS = 3 * 60 * 1000;
const BOOT_SYNC_DELAY_MS = 5 * 1000;

function isTestRuntime() {
  return (
    process.env.NODE_ENV === 'test' ||
    process.execArgv.includes('--test') ||
    process.argv.some((a) => String(a).includes('.test.'))
  );
}

function isEligibleCreator(c) {
  return Boolean(
    c &&
      c.accountType !== 'platform_ai' &&
      c.orgAdmissionStatus !== 'pending_approval' &&
      c.orgAdmissionStatus !== 'removed' &&
      c.onboardingStatus !== 'org_removed_decision'
  );
}

function isPlaceholderBenchmarkNick(nick, rawInput) {
  const s = String(nick || '').trim();
  if (!s) return true;
  if (s === '外部参考内容' || s === '未知博主') return true;
  if (rawInput && s === String(rawInput).trim()) return true;
  return false;
}

export function runIncrementalExternalCacheDiffSync(db, saveDb = null, { force = false } = {}) {
  if (!db || typeof db !== 'object') {
    return { skipped: true, reason: 'no_db', sourceSignature: '' };
  }

  const diffRes = detectExternalCacheNoteDiff({ forceCheck: force });
  if (diffRes.skipped && !force) {
    return {
      skipped: true,
      reason: diffRes.reason,
      sourceSignature: diffRes.sourceSignature || '',
    };
  }
  if (!diffRes.diff) {
    return {
      skipped: true,
      reason: diffRes.reason || 'unavailable',
      sourceSignature: diffRes.sourceSignature || '',
    };
  }

  const nowLabel = getBeijingNow().label;
  const nowMs = Date.now();
  const { diff, isBootstrap, sourceSignature, totalNotes } = diffRes;
  const scanAll = isBootstrap || force;
  let dbMutated = false;
  let creatorsUpdated = 0;
  let benchmarksUpdated = 0;
  let poolItemsUpdated = 0;
  let refCacheUpdated = 0;

  // 1) Reconcile creators & benchmark accounts (status/count metadata only; zero fullDesc copy into db.json)
  for (const c of db.creators || []) {
    if (!isEligibleCreator(c)) continue;

    if (c.xhsAccountId || c.xhsDiagnosis?.xhsUserId) {
      const hit = findExternalCachedAccount({
        rawInput: c.xhsAccountId || '',
        xhsUserId: c.xhsDiagnosis?.xhsUserId || '',
        creator: c,
      });
      if (hit.hit) {
        const noteCount = hit.archivedNotes.length;
        const commentNotesCount = hit.archivedNotes.filter(
          (n) => Array.isArray(n?.topComments) && n.topComments.length > 0
        ).length;
        const nextSyncedAt = String(hit.cachedAt || nowLabel).trim();
        const nextSyncedMs = Number(hit.lastSyncedMs || nowMs);
        const prev = c.notesSyncState || {};
        const wasSynced = prev.status === 'synced';
        const stateChanged =
          !wasSynced ||
          Number(prev.noteCount ?? -1) !== noteCount ||
          Number(prev.commentNotesCount ?? -1) !== commentNotesCount ||
          String(prev.lastSyncedAt || '') !== nextSyncedAt ||
          prev.source !== 'external_xhs_cache';

        if (stateChanged) {
          c.notesSyncState = {
            ...prev,
            status: 'synced',
            lastSyncedAt: nextSyncedAt,
            lastSyncedMs: nextSyncedMs,
            noteCount,
            commentNotesCount,
            source: 'external_xhs_cache',
          };
          dbMutated = true;
          creatorsUpdated += 1;
        }

        const hasChangedNote = hit.archivedNotes.some(
          (n) => n?.noteId && diff.changedNoteIds.has(String(n.noteId))
        );
        if (!wasSynced || (!isBootstrap && hasChangedNote)) {
          invalidateCreatorContextCache(db, c.id);
        }
      }
    }

    for (const bm of Array.isArray(c.benchmarkAccounts) ? c.benchmarkAccounts : []) {
      if (!bm || (!bm.rawInput && !bm.nickname && !bm.xhsUserId)) continue;
      const bmHit = findExternalCachedAccount({
        rawInput: bm.rawInput || bm.nickname || '',
        xhsUserId: bm.xhsUserId || '',
      });
      if (!bmHit.hit) continue;
      let bmChanged = false;
      if (bm.syncStatus !== 'ready') {
        bm.syncStatus = 'ready';
        bmChanged = true;
      }
      if (bm.syncError) {
        bm.syncError = '';
        bmChanged = true;
      }
      if (bmHit.xhsUserId && !bm.xhsUserId) {
        bm.xhsUserId = bmHit.xhsUserId;
        bmChanged = true;
      }
      if (bmHit.cachedAt && String(bm.lastSyncedAt || '') !== bmHit.cachedAt) {
        bm.lastSyncedAt = bmHit.cachedAt;
        bmChanged = true;
      }
      const resolvedNick = String(bmHit.profileSnapshot?.nickname || '').trim();
      if (resolvedNick && isPlaceholderBenchmarkNick(bm.nickname, bm.rawInput)) {
        bm.nickname = resolvedNick.slice(0, 28);
        bmChanged = true;
      }
      if (bmChanged) {
        dbMutated = true;
        benchmarksUpdated += 1;
      }
    }
  }

  // 2) Incrementally reconcile existing lightweight items in db.externalViralPool (never dump fullDesc/topComments here!)
  for (const v of Array.isArray(db.externalViralPool) ? db.externalViralPool : []) {
    if (!v || typeof v !== 'object') continue;
    const nid = String(v.xhsNoteId || v.noteId || '').trim();
    if (!nid) continue;
    if (!scanAll && !diff.changedNoteIds.has(nid)) continue;
    const ext = findExternalCachedNoteById(nid);
    if (!ext) continue;

    let itemChanged = false;
    const nextLikes = Math.max(Number(v.metrics?.likes ?? v.likes ?? 0), Number(ext.likes || 0));
    const nextCollected = Math.max(
      Number(v.metrics?.collected ?? v.collected ?? 0),
      Number(ext.collected || 0)
    );
    const nextComments = Math.max(
      Number(v.metrics?.comments ?? v.comments ?? 0),
      Number(ext.comments || 0)
    );
    const prevMetrics = v.metrics || {};
    if (
      Number(prevMetrics.likes || 0) !== nextLikes ||
      Number(prevMetrics.collected || 0) !== nextCollected ||
      Number(prevMetrics.comments || 0) !== nextComments
    ) {
      v.metrics = { likes: nextLikes, collected: nextCollected, comments: nextComments };
      itemChanged = true;
    }

    if (ext.title && String(v.title || '').trim() !== ext.title) {
      v.title = ext.title;
      itemChanged = true;
    }
    const nextSnippet = String(ext.descSnippet || '').trim().slice(0, 220);
    if (nextSnippet && nextSnippet.length > String(v.descSnippet || '').trim().length) {
      v.descSnippet = nextSnippet;
      itemChanged = true;
    }
    if (ext.localCoverUrl && v.coverUrl !== ext.localCoverUrl) {
      v.coverUrl = ext.localCoverUrl;
      itemChanged = true;
    } else if (ext.coverUrl && !v.coverUrl) {
      v.coverUrl = ext.coverUrl;
      itemChanged = true;
    }

    const nextCompleteness = String(ext.contentCompleteness || getContentCompleteness(ext));
    if (v.contentCompleteness !== nextCompleteness) {
      v.contentCompleteness = nextCompleteness;
      itemChanged = true;
    }
    const nextDetailSynced = Boolean(ext.detailSynced || nextCompleteness === 'full');
    if (Boolean(v.detailSynced) !== nextDetailSynced) {
      v.detailSynced = nextDetailSynced;
      itemChanged = true;
    }
    const nextCommentCount = Array.isArray(ext.topComments) ? ext.topComments.length : 0;
    if (Number(v.topCommentsCount || 0) !== nextCommentCount) {
      v.topCommentsCount = nextCommentCount;
      itemChanged = true;
    }

    if (itemChanged) {
      dbMutated = true;
      poolItemsUpdated += 1;
    }
  }

  // 3) Richest-wins incremental reconciliation for existing db.xhsReferenceNoteCache entries
  if (db.xhsReferenceNoteCache && typeof db.xhsReferenceNoteCache === 'object') {
    for (const [nid, cached] of Object.entries(db.xhsReferenceNoteCache)) {
      if (!cached || typeof cached !== 'object') continue;
      if (!scanAll && !diff.changedNoteIds.has(nid)) continue;
      const ext = findExternalCachedNoteById(nid);
      if (!ext) continue;
      const merged = mergeRichestNoteFields(cached, ext);
      if (!merged) continue;
      const prevCommentsLen = Array.isArray(cached.topComments) ? cached.topComments.length : 0;
      const nextCommentsLen = Array.isArray(merged.topComments) ? merged.topComments.length : 0;
      const improved =
        noteRichnessScore(merged) > noteRichnessScore(cached) ||
        nextCommentsLen > prevCommentsLen ||
        (Boolean(merged.localCoverUrl) && cached.coverUrl !== merged.localCoverUrl) ||
        Number(merged.likes || 0) > Number(cached.likes || 0) ||
        Number(merged.collected || 0) > Number(cached.collected || 0) ||
        Number(merged.comments || 0) > Number(cached.comments || 0);
      if (improved) {
        db.xhsReferenceNoteCache[nid] = merged;
        dbMutated = true;
        refCacheUpdated += 1;
      }
    }
  }

  // 4) Mark ShowMe deltas absorbed once crawler reaches equal/greater richness
  const compacted = compactAbsorbedShowMeDeltas();

  const summary = {
    isBootstrap,
    totalNotes,
    addedNotes: diff.addedNoteIds.length,
    upgradedToFull: diff.upgradedToFullNoteIds.length,
    bodyExpanded: diff.bodyExpandedNoteIds.length,
    commentsEnriched: diff.commentsEnrichedNoteIds.length,
    metricsUpdated: diff.metricsUpdatedNoteIds.length,
    unchangedCount: diff.unchangedCount,
    creatorsUpdated,
    benchmarksUpdated,
    poolItemsUpdated,
    refCacheUpdated,
    deltasAbsorbed: compacted.absorbedCount,
    deltasPruned: compacted.prunedCount,
  };

  const prevSig = String(db.xhsIncrementalSyncMeta?.sourceSignature || '');
  const hasMeaningfulDiff = !isBootstrap && diff.changedNoteIds.size > 0;
  if (dbMutated || hasMeaningfulDiff || !prevSig) {
    db.xhsIncrementalSyncMeta = {
      lastCheckedAt: nowLabel,
      lastDiffAt: nowLabel,
      sourceSignature,
      lastSummary: summary,
    };
    if (typeof saveDb === 'function') {
      saveDb();
    }
  }

  return {
    skipped: false,
    dbMutated,
    sourceSignature,
    summary,
  };
}

export function startXhsIncrementalDiffSyncScheduler(
  getDb,
  saveDb,
  { intervalMs = 0 } = {}
) {
  const safeInterval = Math.max(
    15_000,
    Number(intervalMs) ||
      Number(process.env.XHS_DIFF_SYNC_INTERVAL_MS) ||
      DEFAULT_DIFF_INTERVAL_MS
  );
  let running = false;

  const runTick = () => {
    if (running || isTestRuntime()) return;
    running = true;
    try {
      const db = getDb();
      const res = runIncrementalExternalCacheDiffSync(db, saveDb);
      if (
        res &&
        !res.skipped &&
        (res.dbMutated ||
          res.summary.addedNotes > 0 ||
          res.summary.upgradedToFull > 0 ||
          res.summary.commentsEnriched > 0 ||
          res.summary.deltasAbsorbed > 0)
      ) {
        const s = res.summary;
        console.log(
          `[XHS Diff Sync] mode=${s.isBootstrap ? 'bootstrap' : 'diff'} total=${s.totalNotes} +${s.addedNotes} full=${s.upgradedToFull} body+=${s.bodyExpanded} cmt+=${s.commentsEnriched} metrics=${s.metricsUpdated} creators=${s.creatorsUpdated} bm=${s.benchmarksUpdated} pool=${s.poolItemsUpdated} ref=${s.refCacheUpdated} absorbed=${s.deltasAbsorbed}`
        );
      }
    } catch (err) {
      console.error('[XHS Diff Sync Error]', err?.message);
    } finally {
      running = false;
    }
  };

  const bootTimer = setTimeout(runTick, BOOT_SYNC_DELAY_MS);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();
  const timer = setInterval(runTick, safeInterval);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    close() {
      clearTimeout(bootTimer);
      clearInterval(timer);
    },
  };
}
