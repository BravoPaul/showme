import { canAdminAccessOrg, canOperateWorkspace } from '../adminAuth.mjs';
import {
  addDaysToDateStr,
  analyzeAndRewriteExternalTopics,
  chatTopicCoCreation,
  createAdCampaignAndTopics,
  enrichTopicsWithDuplicateWarnings,
  generateComprehensiveAiTopics,
  generateInternalReviewTopics,
  generateTopicGoalCard,
  getDailyTopicQuotaState,
  isCandidateTopicExpired,
  makeCandidateExpiresAtIso,
  normalizeDurationWindow,
  parseAdBriefText,
  polishTopicFromConversation,
  pruneExpiredCandidateTopics,
  suggestContentPlanForTopic,
  syncExternalViralPool,
} from '../services/topicEngine.mjs';
import {
  assertSingleTaskPerPlannedPost,
  planPostFromTopic,
  syncMaterialPoolState,
} from '../microTaskEngine.mjs';
import {
  findCachedNoteAcrossStores,
  findCachedXhsAccount,
  fetchSingleXhsNoteDetail,
  getCreatorRecent30DayNotesWithComments,
  getKeywordCacheStatus,
  isJustOneBatchEnabled,
  normalizeKeywordCacheKey,
  releaseStaleFetchingStates,
  searchAndCacheKeywordTop20,
  fetchBenchmarkAccountTopNotes,
} from '../services/justOneXhsService.mjs';
import {
  findExternalCachedKeyword,
  findExternalCachedNoteById,
  mergeRichestNoteFields,
  publishShowMeDeltaKeyword,
  publishShowMeDeltaNote,
  reloadExternalXhsCache,
} from '../services/externalXhsCacheService.mjs';
import {
  extractTagsFromText,
  getContentCompleteness,
  hasRichNoteContent,
} from '../services/noteDigestService.mjs';
import { pushCreatorInboxNotification } from '../services/creatorInboxService.mjs';
import { generateContentResearchMaterial } from '../services/contentResearchAgent.mjs';
import { canCallLlm } from '../services/llmService.mjs';
import {
  analyzeReferenceNoteStyle,
  generateTopicsFromReferenceNote,
  resolveAndAnalyzeReferenceNote,
} from '../services/referenceNoteService.mjs';
import { getBeijingNow, getTodayDateStr } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import { readBody, sendJson } from '../utils/http.mjs';

function scopeCollectionsForAdmin(db, currentAdmin) {
  const isSuper = currentAdmin?.role === 'super_admin';
  const organizations = isSuper
    ? db.organizations || []
    : (db.organizations || []).filter((o) => canAdminAccessOrg(currentAdmin, o.id));
  const orgIdSet = new Set(organizations.map((o) => o.id));
  const creators = (db.creators || []).filter((c) =>
    canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual')
  );
  const creatorIdSet = new Set(creators.map((c) => c.id));
  return {
    contentTopics: enrichTopicsWithDuplicateWarnings(
      (db.contentTopics || []).filter(
        (t) => orgIdSet.has(t.orgId) || creatorIdSet.has(t.creatorId)
      ),
      db
    ),
    adCampaigns: (db.adCampaigns || []).filter((c) => orgIdSet.has(c.orgId)),
    externalViralPool: (db.externalViralPool || []).filter(
      (v) => orgIdSet.has(v.orgId) || creatorIdSet.has(v.creatorId)
    ),
    xhsPosts: (db.xhsPosts || []).filter((p) => creatorIdSet.has(p.creatorId)),
    microTasks: (db.microTasks || []).filter((t) => creatorIdSet.has(t.creatorId)),
  };
}

function requireWorkspaceAccess(currentAdmin, db, res) {
  if (!canOperateWorkspace(currentAdmin, db)) {
    sendJson(res, 403, { error: '当前账号无权操作选题与内容规划工作台' });
    return false;
  }
  return true;
}

export async function handleTopicRoutes({ req, res, pathname, store, currentAdmin }) {
  const db = store.getDb();
  const saveDb = () => store.save();

  if (
    !pathname.startsWith('/api/admin/topics') &&
    !pathname.startsWith('/api/admin/ad-campaigns') &&
    !pathname.startsWith('/api/admin/topic-pitches')
  ) {
    return false;
  }

  if (!requireWorkspaceAccess(currentAdmin, db, res)) return true;

  // GET /api/admin/topics
  if (req.method === 'GET' && pathname === '/api/admin/topics') {
    const pruned = pruneExpiredCandidateTopics(db);
    if (pruned > 0) saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      contentTopics: scoped.contentTopics,
      adCampaigns: scoped.adCampaigns,
      externalViralPool: scoped.externalViralPool,
    });
    return true;
  }

  // GET /api/admin/topics/history (STRICTLY confirmed/adopted topics only — never historical candidates)
  if (req.method === 'GET' && pathname === '/api/admin/topics/history') {
    const pruned = pruneExpiredCandidateTopics(db);
    if (pruned > 0) saveDb();
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const creatorId = String(reqUrl.searchParams.get('creatorId') || '').trim();
    const orgId = String(reqUrl.searchParams.get('orgId') || '').trim();
    const dateStr = String(reqUrl.searchParams.get('dateStr') || '').trim();
    const typeFilter = String(reqUrl.searchParams.get('type') || 'all').trim();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);

    const todayStr = getTodayDateStr();
    const getHistDate = (t) =>
      String(t.confirmedDateStr || t.startDate || t.topicDateStr || String(t.createdAt || '').slice(0, 10)).trim();

    const confirmedAll = scoped.contentTopics.filter((t) => {
      if (!t || t.status === 'candidate') return false;
      if (t.status === 'archived' && !t.confirmedDateStr && !t.confirmedAt) return false;
      const histDate = getHistDate(t);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(histDate) || histDate >= todayStr) return false;
      if (creatorId && t.creatorId !== creatorId) return false;
      if (orgId && t.orgId !== orgId) return false;
      if (typeFilter === 'ad' && !t.isAd) return false;
      if (typeFilter === 'normal' && t.isAd) return false;
      return true;
    });

    const dateSet = new Set();
    for (const t of confirmedAll) {
      dateSet.add(getHistDate(t));
    }
    const availableDates = Array.from(dateSet).sort((a, b) => b.localeCompare(a));

    const items = dateStr
      ? confirmedAll.filter((t) => getHistDate(t) === dateStr)
      : confirmedAll;

    sendJson(res, 200, {
      items,
      availableDates,
      total: items.length,
    });
    return true;
  }

  // POST /api/admin/topics (manual create)
  if (req.method === 'POST' && pathname === '/api/admin/topics') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === body.creatorId);
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权为该机构博主创建选题' });
      return true;
    }
    const title = String(body.title || '').trim();
    if (!title) {
      sendJson(res, 400, { error: '请填写选题标题' });
      return true;
    }
    pruneExpiredCandidateTopics(db);
    const isAd = Boolean(body.isAd || body.sourceType === 'ad_task');
    const todayStr = getTodayDateStr();
    const quota = getDailyTopicQuotaState(db, creator.id, isAd, todayStr);
    if (quota.remaining <= 0) {
      sendJson(res, 400, {
        error: `博主「${creator.name}」今日${isAd ? '商单' : '日常'}选题已达 10 个上限，请先删除不满意的候选后再试`,
      });
      return true;
    }
    const windowInfo = normalizeDurationWindow(body.startDate, body.durationDays ?? 1);
    const now = getBeijingNow().label;
    const isCandidate = body.status === 'candidate';
    db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
    const topic = {
      id: makeId('tp'),
      orgId,
      creatorId: creator.id,
      sourceType:
        body.sourceType === 'ad_task'
          ? 'ad_task'
          : body.sourceType === 'ai_comprehensive' || body.sourceType === 'ai_chat'
            ? body.sourceType
            : 'manual',
      status: isCandidate ? 'candidate' : 'selected',
      title: sliceChars(title, 0, 50),
      summary: String(body.summary || '').trim(),
      whyThisWorks: String(body.whyThisWorks || '').trim(),
      angleType: String(body.angleType || (isAd ? '商单策划' : '综合策划')).trim(),
      suggestedTitleHook: sliceChars(String(body.suggestedTitleHook || '').trim(), 0, 20),
      priority: body.priority === 'urgent' || isAd ? 'urgent' : 'normal',
      isAd,
      topicDateStr: todayStr,
      ...(isCandidate
        ? { expiresAt: makeCandidateExpiresAtIso() }
        : { confirmedDateStr: todayStr, confirmedAt: now }),
      startDate: windowInfo.startDate,
      endDate: windowInfo.endDate,
      durationDays: windowInfo.durationDays,
      ...(body.adBrief && typeof body.adBrief === 'object' ? { adBrief: body.adBrief } : {}),
      createdBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
      createdAt: now,
      updatedAt: now,
    };
    db.contentTopics.unshift(topic);
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, { topic, contentTopics: scoped.contentTopics });
    return true;
  }

  // GET /api/admin/topics/crawl-status?creatorId= (v3.9.0 lightweight live progress poll)
  if (req.method === 'GET' && pathname === '/api/admin/topics/crawl-status') {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const creatorId = String(reqUrl.searchParams.get('creatorId') || '').trim();
    const creator = (db.creators || []).find((c) => c.id === creatorId);
    if (!creator) {
      sendJson(res, 404, { error: '未找到目标博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权访问该机构博主' });
      return true;
    }
    if (releaseStaleFetchingStates(db) > 0) {
      saveDb();
    }
    const batchEnabled = isJustOneBatchEnabled(db.integrationConfig);
    const keywordStatuses = (Array.isArray(creator.monitorKeywords) ? creator.monitorKeywords : []).map(
      (kw) => getKeywordCacheStatus(db, kw)
    );
    const benchmarkStatuses = (Array.isArray(creator.benchmarkAccounts) ? creator.benchmarkAccounts : []).map(
      (bm) => {
        const hit = findCachedXhsAccount({
          rawInput: bm.rawInput || bm.nickname,
          xhsUserId: bm.xhsUserId || '',
          db,
          includeDynamicCache: true,
        });
        const itemsCount =
          hit.hit && !hit.isNegativeEmpty && Array.isArray(hit.recentNotesSample)
            ? hit.recentNotesSample.length
            : 0;
        const status =
          itemsCount > 0 || hit.isZeroNotesSynced
            ? 'ready'
            : bm.syncStatus === 'fetching' && batchEnabled
              ? 'fetching'
              : bm.syncStatus === 'failed' && batchEnabled
                ? 'failed'
                : bm.lastSyncedAt
                  ? 'ready'
                  : !batchEnabled
                    ? 'pending_t1'
                    : 'empty';
        return {
          id: bm.id,
          nickname: bm.nickname,
          rawInput: bm.rawInput,
          status,
          error: batchEnabled ? bm.syncError || '' : '',
          count: itemsCount,
          lastSyncedAt: bm.lastSyncedAt || hit.cachedAt || '',
        };
      }
    );
    const anyFetching =
      keywordStatuses.some((s) => s.status === 'fetching') ||
      benchmarkStatuses.some((s) => s.status === 'fetching');
    sendJson(res, 200, {
      ok: true,
      anyFetching,
      justOneBatchEnabled: batchEnabled,
      keywordStatuses,
      benchmarkStatuses,
    });
    return true;
  }

  // GET /api/admin/topics/inspiration-wall?creatorId=&kind=keyword|benchmark|own&query=&noteType=all|video|normal
  if (req.method === 'GET' && pathname === '/api/admin/topics/inspiration-wall') {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const creatorId = String(reqUrl.searchParams.get('creatorId') || '').trim();
    const kind = String(reqUrl.searchParams.get('kind') || 'keyword').trim();
    const query = String(reqUrl.searchParams.get('query') || '').trim();
    const noteType = String(reqUrl.searchParams.get('noteType') || 'all').trim();
    const creator = (db.creators || []).find((c) => c.id === creatorId);
    if (!creator) {
      sendJson(res, 404, { error: '未找到目标博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权访问该机构博主' });
      return true;
    }

    const filterByType = (list) =>
      (Array.isArray(list) ? list : []).filter((it) => {
        if (noteType === 'video') return it.type === 'video';
        if (noteType === 'normal') return it.type !== 'video';
        return true;
      });
    const overlayRichNote = (raw) => {
      if (!raw || typeof raw !== 'object') return raw;
      const nid = String(raw.noteId || raw.xhsNoteId || '').trim();
      if (!nid) return raw;
      const ext = findExternalCachedNoteById(nid);
      const refCached = db?.xhsReferenceNoteCache?.[nid];
      let merged = raw;
      if (ext) merged = mergeRichestNoteFields(merged, ext);
      if (refCached) merged = mergeRichestNoteFields(merged, refCached);
      return merged;
    };

    const batchEnabled = isJustOneBatchEnabled(db.integrationConfig);

    if (kind === 'own') {
      const ownRes = getCreatorRecent30DayNotesWithComments({ creator, db, days: 30 });
      const mapped = (ownRes.notes || []).map((rawN, idx) => {
        const n = overlayRichNote(rawN);
        const videoTranscript = String(n.videoTranscript || n.transcript || n.asrText || '').trim();
        const fullDesc = String(n.fullDesc || n.descSnippet || '').trim();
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
          noteId: String(n.noteId || `own-${idx}`),
          title: String(n.title || ''),
          type: n.type === 'video' ? 'video' : 'normal',
          likes: Number(n.likes || 0),
          collected: Number(n.collected || 0),
          comments: Number(n.comments || 0),
          coverUrl: String(n.coverUrl || ''),
          images: Array.isArray(n.images) && n.images.length > 0 ? n.images : n.coverUrl ? [n.coverUrl] : [],
          descSnippet: String(n.descSnippet || ''),
          fullDesc,
          ...(videoTranscript ? { videoTranscript } : {}),
          ...(tags.length > 0 ? { tags } : {}),
          detailSynced,
          contentCompleteness,
          topCommentsCount: topComments.length,
          authorNickname: creator.name,
          publishDateStr: String(n.publishDateStr || ''),
          timeDesc: String(n.timeDesc || ''),
          noteUrl: String(n.noteUrl || ''),
          topComments,
          rank: idx + 1,
          sourceQuery: creator.name,
        };
      });
      const items = filterByType(mapped);
      sendJson(res, 200, {
        ok: true,
        kind: 'own',
        query: creator.name,
        syncStatus:
          mapped.length > 0
            ? 'ready'
            : !batchEnabled && creator.xhsAccountId && ownRes.source === 'none'
              ? 'pending_t1'
              : 'empty',
        fromGlobalCache: true,
        justOneBatchEnabled: batchEnabled,
        lastSyncedAt: creator.notesSyncState?.lastSyncedAt || creator.xhsDiagnosis?.fetchedAt || '',
        totalCount: items.length,
        items,
      });
      return true;
    }

    if (kind === 'benchmark') {
      const bms = Array.isArray(creator.benchmarkAccounts) ? creator.benchmarkAccounts : [];
      const targetBm =
        bms.find((b) => b.id === query || b.nickname === query || b.rawInput === query || b.xhsUserId === query) ||
        { nickname: query, rawInput: query };
      const hit = findCachedXhsAccount({
        rawInput: targetBm.rawInput || targetBm.nickname || query,
        xhsUserId: targetBm.xhsUserId || '',
        db,
        includeDynamicCache: true,
      });
      const rawNotes = hit.hit && !hit.isNegativeEmpty ? hit.recentNotesSample || [] : [];
      const mapped = rawNotes
        .slice(0, 30)
        .map((rawN, idx) => {
          const n = overlayRichNote(rawN);
          const cov = String(n.localCoverUrl || n.coverUrl || '');
          const imgs = Array.isArray(n.images) && n.images.length > 0 ? n.images : cov ? [cov] : [];
          const videoTranscript = String(n.videoTranscript || n.transcript || n.asrText || '').trim();
          const fullDesc = String(n.fullDesc || n.descSnippet || '').trim();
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
            noteId: String(n.noteId || `bm-${idx}`),
            title: String(n.title || ''),
            type: n.type === 'video' ? 'video' : 'normal',
            likes: Number(n.likes || 0),
            collected: Number(n.collected || 0),
            comments: Number(n.comments || 0),
            coverUrl: cov,
            images: imgs,
            descSnippet: String(n.descSnippet || ''),
            fullDesc,
            ...(videoTranscript ? { videoTranscript } : {}),
            ...(tags.length > 0 ? { tags } : {}),
            detailSynced,
            contentCompleteness,
            topCommentsCount: topComments.length,
            authorNickname: String(targetBm.nickname || hit.profileSnapshot?.nickname || query),
            publishDateStr:
              Number(n.createTime || 0) > 0
                ? new Date(Number(n.createTime) * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 10)
                : '',
            timeDesc: String(n.timeDesc || ''),
            noteUrl: n.noteId ? `https://www.xiaohongshu.com/explore/${n.noteId}` : '',
            topComments,
            rank: idx + 1,
            sourceQuery: String(targetBm.nickname || query),
          };
        });
      const items = filterByType(mapped);
      sendJson(res, 200, {
        ok: true,
        kind: 'benchmark',
        query: targetBm.nickname || query,
        syncStatus:
          mapped.length > 0 || hit.isZeroNotesSynced
            ? 'ready'
            : targetBm.syncStatus === 'fetching' && batchEnabled
              ? 'fetching'
              : targetBm.syncStatus === 'failed' && batchEnabled
                ? 'failed'
                : !batchEnabled && !hit.hit
                  ? 'pending_t1'
                  : 'empty',
        error: batchEnabled ? targetBm.syncError || '' : '',
        fromGlobalCache: Boolean(hit.hit),
        justOneBatchEnabled: batchEnabled,
        lastSyncedAt: targetBm.lastSyncedAt || hit.cachedAt || '',
        totalCount: items.length,
        items,
      });
      return true;
    }

    // Default: keyword Top 20 global shared cache (external T+1 disk cache ∪ ShowMe JustOneAPI cache, richest-wins)
    const cleanKw = query.replace(/^#/, '').trim();
    const extKw = findExternalCachedKeyword(cleanKw);
    const kKey = normalizeKeywordCacheKey(cleanKw);
    const kwEntry = kKey ? db.xhsKeywordCache?.[kKey] : null;
    const mergedKwMap = new Map();
    const pushKwCandidate = (it) => {
      if (!it || typeof it !== 'object') return;
      const nid = String(it.xhsNoteId || it.noteId || '').trim();
      if (!nid) return;
      const prev = mergedKwMap.get(nid);
      mergedKwMap.set(nid, prev ? mergeRichestNoteFields(prev, it) : it);
    };
    if (extKw.hit && Array.isArray(extKw.items)) {
      for (const it of extKw.items) pushKwCandidate(it);
    }
    if (Array.isArray(kwEntry?.items)) {
      for (const it of kwEntry.items) pushKwCandidate(it);
    }
    const rawItems = Array.from(mergedKwMap.values());
    const mapped = rawItems.slice(0, 20).map((rawIt, idx) => {
      const it = overlayRichNote(rawIt);
      const cov = String(it.localCoverUrl || it.coverUrl || '');
      const imgs = Array.isArray(it.images) && it.images.length > 0 ? it.images : cov ? [cov] : [];
      const videoTranscript = String(it.videoTranscript || it.transcript || it.asrText || '').trim();
      const fullDesc = String(it.fullDesc || it.descSnippet || '').trim();
      const topComments = Array.isArray(it.topComments) ? it.topComments : [];
      const tags = extractTagsFromText(`${fullDesc}\n${videoTranscript}`, it.tags);
      const detailSynced = Boolean(
        it.detailSynced || hasRichNoteContent({ fullDesc, videoTranscript, topComments })
      );
      const contentCompleteness = getContentCompleteness({
        fullDesc,
        videoTranscript,
        topComments,
        detailSynced: it.detailSynced,
      });
      return {
        noteId: String(it.xhsNoteId || it.noteId || `kw-${idx}`),
        title: String(it.title || ''),
        type: it.noteType === 'video' || it.type === 'video' ? 'video' : 'normal',
        likes: Number(it.metrics?.likes ?? it.likes ?? 0),
        collected: Number(it.metrics?.collected ?? it.collected ?? 0),
        comments: Number(it.metrics?.comments ?? it.comments ?? 0),
        coverUrl: cov,
        images: imgs,
        descSnippet: String(it.descSnippet || ''),
        fullDesc,
        ...(videoTranscript ? { videoTranscript } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        detailSynced,
        contentCompleteness,
        topCommentsCount: topComments.length,
        authorNickname: String(it.authorNickname || ''),
        publishDateStr:
          Number(it.createTime || 0) > 0
            ? new Date(Number(it.createTime) * 1000 + 8 * 3600 * 1000).toISOString().slice(0, 10)
            : '',
        timeDesc: String(it.timeDesc || ''),
        noteUrl: String(it.noteUrl || ''),
        topComments,
        rank: idx + 1,
        sourceQuery: cleanKw,
      };
    });
    const items = filterByType(mapped);
    sendJson(res, 200, {
      ok: true,
      kind: 'keyword',
      query: cleanKw,
      syncStatus:
        mapped.length > 0
          ? 'ready'
          : !batchEnabled
            ? 'pending_t1'
            : kwEntry?.status || 'empty',
      fromGlobalCache: Boolean(extKw.hit || (kwEntry && mapped.length > 0)),
      justOneBatchEnabled: batchEnabled,
      lastSyncedAt: extKw.hit ? extKw.lastSyncedAt || '' : kwEntry?.lastSyncedAt || '',
      error: batchEnabled ? kwEntry?.error || '' : '',
      totalCount: items.length,
      items,
    });
    return true;
  }

  // ============ Blogger Topic Pitches Queue (v3.9.0) ============
  const formatScopedPitches = (filterCreatorId = '', filterOrgId = '', filterStatus = '') => {
    const creatorsById = new Map((db.creators || []).map((c) => [c.id, c]));
    const scopedOrgs = new Set(
      (currentAdmin?.role === 'super_admin'
        ? db.organizations || []
        : (db.organizations || []).filter((o) => canAdminAccessOrg(currentAdmin, o.id))
      ).map((o) => o.id)
    );
    return (Array.isArray(db.creatorTopicPitches) ? db.creatorTopicPitches : [])
      .filter((p) => {
        if (!p) return false;
        const c = creatorsById.get(p.creatorId);
        const orgId = p.orgId || c?.orgId || 'org-individual';
        if (!scopedOrgs.has(orgId) && !canAdminAccessOrg(currentAdmin, orgId)) return false;
        if (filterCreatorId && p.creatorId !== filterCreatorId) return false;
        if (filterOrgId && orgId !== filterOrgId) return false;
        if (filterStatus && p.status !== filterStatus) return false;
        return true;
      })
      .map((p) => {
        const c = creatorsById.get(p.creatorId);
        return {
          ...p,
          creatorName: c?.name || '博主',
          creatorXhsHandle: c?.xhsHandle || '',
        };
      });
  };

  if (req.method === 'GET' && pathname === '/api/admin/topic-pitches') {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const creatorId = String(reqUrl.searchParams.get('creatorId') || '').trim();
    const orgId = String(reqUrl.searchParams.get('orgId') || '').trim();
    const status = String(reqUrl.searchParams.get('status') || '').trim();
    sendJson(res, 200, {
      ok: true,
      pitches: formatScopedPitches(creatorId, orgId, status),
    });
    return true;
  }

  const pitchPolishMatch = /^\/api\/admin\/topic-pitches\/([^/]+)\/polish$/.exec(pathname);
  if (req.method === 'POST' && pitchPolishMatch) {
    const pitch = (db.creatorTopicPitches || []).find((p) => p && p.id === pitchPolishMatch[1]);
    if (!pitch) {
      sendJson(res, 404, { error: '未找到该博主提报' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === pitch.creatorId);
    if (!creator) {
      sendJson(res, 404, { error: '未找到关联博主' });
      return true;
    }
    const orgId = creator.orgId || pitch.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权处理该机构博主提报' });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    const combinedText = [pitch.text, pitch.audioTranscript].filter(Boolean).join('\n') || '博主提报选题想法';
    const createdBy = currentAdmin?.displayName || currentAdmin?.username || '运营';
    const result = await polishTopicFromConversation({
      creator,
      org,
      db,
      isAd: Boolean(body.isAd),
      draftText: combinedText,
      startDate: body.startDate,
      durationDays: body.durationDays ?? 1,
      saveAs: body.saveAs === 'selected' ? 'selected' : 'candidate',
      createdBy,
    });
    const firstTopic = result.created[0] || null;
    const nowLabel = getBeijingNow().label;
    pitch.status = 'converted';
    pitch.convertedTopicId = firstTopic?.id || '';
    pitch.convertedTopicTitle = firstTopic?.title || '';
    pitch.handledBy = createdBy;
    pitch.handledAt = nowLabel;
    pitch.updatedAt = nowLabel;
    if (firstTopic) {
      firstTopic.inspirationSources = [...new Set([...(firstTopic.inspirationSources || []), '博主提报'])];
      firstTopic.sourcePitchId = pitch.id;
      firstTopic.fromCreatorPitch = true;
      pushCreatorInboxNotification(creator, {
        type: 'ops_notice',
        title: '你提报的选题想法已进入策划',
        content: `你提报的「${sliceChars(combinedText, 0, 24)}」已润色为选题「${sliceChars(firstTopic.title, 0, 24)}」，请留意后续任务安排。`,
        actionTarget: 'today',
        actionLabel: '查看今日任务',
        autoPopup: false,
        createdBy,
      });
    }
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      pitch,
      created: result.created,
      contentTopics: scoped.contentTopics,
      pitches: formatScopedPitches(),
    });
    return true;
  }

  const pitchPatchMatch = /^\/api\/admin\/topic-pitches\/([^/]+)$/.exec(pathname);
  if (req.method === 'PATCH' && pitchPatchMatch) {
    const pitch = (db.creatorTopicPitches || []).find((p) => p && p.id === pitchPatchMatch[1]);
    if (!pitch) {
      sendJson(res, 404, { error: '未找到该博主提报' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === pitch.creatorId);
    const orgId = creator?.orgId || pitch.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权处理该机构博主提报' });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const handledBy = currentAdmin?.displayName || currentAdmin?.username || '运营';
    const nowLabel = getBeijingNow().label;
    if (body.status === 'ignored' || body.status === 'pending' || body.status === 'converted') {
      pitch.status = body.status;
    }
    if (typeof body.opsReply === 'string') {
      pitch.opsReply = body.opsReply.trim().slice(0, 200);
      if (pitch.opsReply && creator) {
        pushCreatorInboxNotification(creator, {
          type: 'ops_notice',
          title: '运营回复了你的选题提报',
          content: pitch.opsReply,
          actionTarget: 'today',
          actionLabel: '我知道了',
          autoPopup: false,
          createdBy: handledBy,
        });
      }
    }
    pitch.handledBy = handledBy;
    pitch.handledAt = nowLabel;
    pitch.updatedAt = nowLabel;
    saveDb();
    sendJson(res, 200, {
      ok: true,
      pitch,
      pitches: formatScopedPitches(),
    });
    return true;
  }

  // POST /api/admin/topics/sync-inspirations (v3.3.0 / v3.9.0: supports single targetQuery refresh)
  if (req.method === 'POST' && pathname === '/api/admin/topics/sync-inspirations') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === body.creatorId);
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权访问该机构博主' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    await store.withKeyLock(`topic:external:${creator.id}`, async () => {
      const targetQuery = String(body.targetQuery || '').trim();
      const scope = body.scope === 'benchmarks' || body.scope === 'keywords' ? body.scope : 'all';
      if (!isJustOneBatchEnabled(db.integrationConfig)) {
        reloadExternalXhsCache();
      }
      let result;
      if (targetQuery && scope === 'keywords') {
        const kwRes = await searchAndCacheKeywordTop20({
          keyword: targetQuery,
          db,
          integrationConfig: db.integrationConfig,
          forceRefresh: Boolean(body.forceRefresh),
          bypassCooldown: Boolean(body.bypassCooldown),
          targetCount: 20,
          noteTypeFilter: body.noteTypeFilter === 'video' ? 'video' : 'all',
        });
        result = {
          addedCount: (kwRes.items || []).length,
          cacheHits: kwRes.fromGlobalCache ? 1 : 0,
          pendingT1: Boolean(kwRes.pendingT1),
          warnings: kwRes.ok ? [] : [kwRes.error || '抓取失败'],
          pool: (db.externalViralPool || []).filter((x) => x.creatorId === creator.id),
          targetResult: kwRes,
        };
      } else if (targetQuery && scope === 'benchmarks') {
        const bm = (creator.benchmarkAccounts || []).find(
          (b) => b.id === targetQuery || b.nickname === targetQuery || b.rawInput === targetQuery
        ) || { nickname: targetQuery, rawInput: targetQuery };
        const bmRes = await fetchBenchmarkAccountTopNotes({
          benchmarkAccount: bm,
          db,
          integrationConfig: db.integrationConfig,
          limit: 20,
          days: 30,
          forceRefresh: Boolean(body.forceRefresh),
          bypassCooldown: Boolean(body.bypassCooldown),
        });
        if (bmRes.ok && bm.id) bm.lastSyncedAt = getBeijingNow().label;
        result = {
          addedCount: (bmRes.items || []).length,
          cacheHits: bmRes.fromGlobalCache ? 1 : 0,
          pendingT1: Boolean(bmRes.pendingT1),
          warnings: bmRes.ok ? [] : [bmRes.error || '抓取失败'],
          pool: (db.externalViralPool || []).filter((x) => x.creatorId === creator.id),
          targetResult: bmRes,
        };
      } else {
        result = await syncExternalViralPool({
          creator,
          org,
          db,
          scope,
          noteTypeFilter: body.noteTypeFilter === 'video' ? 'video' : 'all',
          days: 30,
          forceRefresh: Boolean(body.forceRefresh),
        });
      }
      saveDb();
      const scoped = scopeCollectionsForAdmin(db, currentAdmin);
      sendJson(res, 200, {
        ...result,
        externalViralPool: scoped.externalViralPool,
      });
    });
    return true;
  }

  // POST /api/admin/topics/ai-comprehensive (v3.3.0 unified AI ideation)
  if (req.method === 'POST' && pathname === '/api/admin/topics/ai-comprehensive') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === body.creatorId);
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    await store.withKeyLock(`topic:ai:${creator.id}`, async () => {
      const result = await generateComprehensiveAiTopics({
        creator,
        org,
        db,
        isAd: Boolean(body.isAd),
        adBrief: body.adBrief || null,
        rawBriefText: String(body.rawBriefText || ''),
        count: Number(body.count || 4),
        noteTypeFilter: body.noteTypeFilter === 'video' ? 'video' : 'all',
        weights: body.weights && typeof body.weights === 'object' ? body.weights : null,
        tempReferences: Array.isArray(body.tempReferences) ? body.tempReferences : [],
        createdBy: currentAdmin?.displayName || currentAdmin?.username || 'AI 选题助手',
      });
      saveDb();
      const scoped = scopeCollectionsForAdmin(db, currentAdmin);
      sendJson(res, 200, {
        ...result,
        contentTopics: scoped.contentTopics,
        externalViralPool: scoped.externalViralPool,
      });
    });
    return true;
  }

  // POST /api/admin/topics/ai-chat (v3.3.0 compact AI planning chat)
  if (req.method === 'POST' && pathname === '/api/admin/topics/ai-chat') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === body.creatorId);
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    const result = await chatTopicCoCreation({
      creator,
      org,
      db,
      isAd: Boolean(body.isAd),
      messages: Array.isArray(body.messages) ? body.messages : [],
      adBrief: body.adBrief || null,
    });
    if (db.creatorContextCaches?.[creator.id]) {
      saveDb();
    }
    sendJson(res, 200, result);
    return true;
  }

  // POST /api/admin/topics/ai-polish (v3.3.0 polish chat/draft into structured 3-element topic cards)
  if (req.method === 'POST' && pathname === '/api/admin/topics/ai-polish') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === body.creatorId);
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主' });
      return true;
    }
    const requestedIds = Array.isArray(body.creatorIds)
      ? [...new Set(body.creatorIds.map((x) => String(x || '').trim()).filter(Boolean))]
      : [];
    const targetCreators =
      requestedIds.length > 0
        ? requestedIds.map((id) => (db.creators || []).find((c) => c.id === id)).filter(Boolean)
        : [creator];
    for (const c of targetCreators) {
      if (!canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual')) {
        sendJson(res, 403, { error: `无权为博主「${c.name}」创建选题` });
        return true;
      }
    }
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    const result = await polishTopicFromConversation({
      creator,
      org,
      db,
      isAd: Boolean(body.isAd),
      messages: Array.isArray(body.messages) ? body.messages : [],
      draftText: String(body.draftText || ''),
      adBrief: body.adBrief || null,
      rawBriefText: String(body.rawBriefText || ''),
      targetCreators,
      startDate: body.startDate,
      durationDays: body.durationDays ?? 1,
      differentiateAngles: body.differentiateAngles !== false,
      saveAs: body.saveAs === 'candidate' ? 'candidate' : 'selected',
      createdBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
    });
    if (body.saveAs !== 'candidate' && Array.isArray(result.created) && result.created.length > 0) {
      const fmt = body.contentFormat === 'video_script' ? 'video_script' : 'image_post';
      await Promise.all(
        result.created.map(async (t) => {
          if (t && !t.noteGoalCard) {
            const c = (db.creators || []).find((x) => x.id === t.creatorId) || creator;
            const o = (db.organizations || []).find((x) => x.id === t.orgId) || org;
            t.noteGoalCard = await generateTopicGoalCard({
              topic: t,
              creator: c,
              org: o,
              db,
              contentFormat: fmt,
            });
          }
        })
      );
    }
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ...result,
      contentTopics: scoped.contentTopics,
      adCampaigns: scoped.adCampaigns,
    });
    return true;
  }

  // POST /api/admin/topics/internal-review/generate
  if (req.method === 'POST' && pathname === '/api/admin/topics/internal-review/generate') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === body.creatorId);
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权访问该机构博主' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    await store.withKeyLock(`topic:internal:${creator.id}`, async () => {
      const result = await generateInternalReviewTopics({
        creator,
        org,
        db,
        manualNotesText: String(body.manualNotesText || ''),
        manualCommentsText: String(body.manualCommentsText || ''),
        syncFromApi: body.syncFromApi !== false,
        maxCommentNotes: Number(body.maxCommentNotes || 3),
      });
      saveDb();
      const scoped = scopeCollectionsForAdmin(db, currentAdmin);
      sendJson(res, 200, {
        ...result,
        contentTopics: scoped.contentTopics,
      });
    });
    return true;
  }

  // POST /api/admin/topics/external-viral/sync
  if (req.method === 'POST' && pathname === '/api/admin/topics/external-viral/sync') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === body.creatorId);
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权访问该机构博主' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    await store.withKeyLock(`topic:external:${creator.id}`, async () => {
      const result = await syncExternalViralPool({
        creator,
        org,
        db,
        manualNoteUrl: String(body.manualNoteUrl || '').trim(),
        manualTitle: String(body.manualTitle || '').trim(),
        manualSnippet: String(body.manualSnippet || '').trim(),
        forceRefresh: Boolean(body.forceRefresh),
        cacheHours: Number(body.cacheHours || 24),
      });
      saveDb();
      const scoped = scopeCollectionsForAdmin(db, currentAdmin);
      sendJson(res, 200, {
        ...result,
        externalViralPool: scoped.externalViralPool,
      });
    });
    return true;
  }

  // POST /api/admin/topics/external-viral/generate
  if (req.method === 'POST' && pathname === '/api/admin/topics/external-viral/generate') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === body.creatorId);
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权访问该机构博主' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    const result = await analyzeAndRewriteExternalTopics({
      creator,
      org,
      db,
      viralItemIds: Array.isArray(body.viralItemIds) ? body.viralItemIds : [],
    });
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      created: result.created,
      contentTopics: scoped.contentTopics,
      externalViralPool: scoped.externalViralPool,
    });
    return true;
  }

  // POST /api/admin/ad-campaigns/parse-brief
  if (req.method === 'POST' && pathname === '/api/admin/ad-campaigns/parse-brief') {
    const body = await readBody(req);
    const parsed = await parseAdBriefText({
      rawBriefText: String(body.rawBriefText || ''),
      db,
    });
    sendJson(res, 200, { adBrief: parsed });
    return true;
  }

  // POST /api/admin/ad-campaigns
  if (req.method === 'POST' && pathname === '/api/admin/ad-campaigns') {
    const body = await readBody(req);
    const orgId = String(body.orgId || '').trim();
    const org = (db.organizations || []).find((o) => o.id === orgId);
    if (!org) {
      sendJson(res, 400, { error: '请选择商单所属机构' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, org.id)) {
      sendJson(res, 403, { error: '当前账号无权在该机构下创建商单' });
      return true;
    }
    const creatorIds = Array.isArray(body.creatorIds)
      ? [...new Set(body.creatorIds.map((x) => String(x || '').trim()).filter(Boolean))]
      : [];
    const targetCreators = creatorIds
      .map((cid) => (db.creators || []).find((c) => c.id === cid))
      .filter(Boolean);
    if (targetCreators.length === 0) {
      sendJson(res, 400, { error: '请至少选择 1 位执行博主' });
      return true;
    }
    for (const c of targetCreators) {
      if ((c.orgId || 'org-individual') !== org.id && !canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual')) {
        sendJson(res, 403, { error: `博主「${c.name}」不属于当前可操作机构` });
        return true;
      }
    }
    const result = await createAdCampaignAndTopics({
      org,
      creators: targetCreators,
      rawBriefText: String(body.rawBriefText || ''),
      adBrief: body.adBrief || {},
      startDate: body.startDate,
      durationDays: body.durationDays ?? 1,
      differentiateAngles: body.differentiateAngles !== false,
      createdBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
      db,
    });
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ...result,
      contentTopics: scoped.contentTopics,
      adCampaigns: scoped.adCampaigns,
    });
    return true;
  }

  // Topic ID routes
  const topicPlanMatch = /^\/api\/admin\/topics\/([^/]+)\/plan-post$/.exec(pathname);
  if (req.method === 'POST' && topicPlanMatch) {
    const topic = (db.contentTopics || []).find((t) => t.id === topicPlanMatch[1]);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, topic.orgId)) {
      sendJson(res, 403, { error: '当前账号无权规划该机构选题' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    if (!creator) {
      sendJson(res, 404, { error: '未找到选题关联的博主' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === topic.orgId) || null;
    const body = await readBody(req);
    const lockKey = body.existingPostId ? `post:${body.existingPostId}` : `topic:${topic.id}`;
    await store.withKeyLock(lockKey, async () => {
      if (body.existingPostId && body.needTask) {
        assertSingleTaskPerPlannedPost(db, body.existingPostId);
      }
      const resData = await planPostFromTopic({
        db,
        topic,
        creator,
        org,
        editedBy: currentAdmin?.displayName || currentAdmin?.username || '运营专家',
        payload: {
          ...body,
          dateStr: String(body.dateStr || getTodayDateStr()).trim(),
        },
      });
      syncMaterialPoolState(db);
      if (resData.task && canCallLlm(db.llmConfig)) {
        resData.task.aiContentMaterial = {
          ...(resData.task.aiContentMaterial || {}),
          agentName: 'AI 内容研究员',
          status: 'generating',
        };
      }
      saveDb();
      if (resData.task && canCallLlm(db.llmConfig)) {
        const bgTask = resData.task;
        const bgPost = resData.post;
        const actorName = currentAdmin?.displayName || currentAdmin?.username || '运营专家';
        void generateContentResearchMaterial({
          topic,
          task: bgTask,
          post: bgPost,
          creator,
          org,
          db,
          llmConfig: db.llmConfig,
          actor: actorName,
        })
          .then((mat) => {
            bgTask.aiContentMaterial = mat;
            if (bgPost) bgPost.aiContentMaterial = { ...mat };
            saveDb();
          })
          .catch((err) => {
            if (bgTask.aiContentMaterial) bgTask.aiContentMaterial.status = 'failed';
            console.warn('[topicRoutes] bg research material failed:', err?.message || err);
            saveDb();
          });
      }
      const scoped = scopeCollectionsForAdmin(db, currentAdmin);
      sendJson(res, 200, {
        ...resData,
        contentTopics: scoped.contentTopics,
        xhsPosts: scoped.xhsPosts,
        microTasks: scoped.microTasks,
      });
    });
    return true;
  }

  const topicSuggestMatch = /^\/api\/admin\/topics\/([^/]+)\/ai-suggest-plan$/.exec(pathname);
  if (req.method === 'POST' && topicSuggestMatch) {
    const topic = (db.contentTopics || []).find((t) => t.id === topicSuggestMatch[1]);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, topic.orgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构选题' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    const org = (db.organizations || []).find((o) => o.id === topic.orgId) || null;
    const body = await readBody(req);
    const effectiveFormat =
      body.contentFormat === 'video_script'
        ? 'video_script'
        : body.contentFormat === 'image_post'
          ? 'image_post'
          : topic.noteGoalCard?.contentFormat === 'video_script'
            ? 'video_script'
            : 'image_post';
    const suggestion = await suggestContentPlanForTopic({
      topic,
      creator,
      org,
      db,
      contentFormat: effectiveFormat,
      anchorLevelOverride: String(body.anchorLevelOverride || '').trim(),
      geneCardIdOverride: String(body.geneCardIdOverride || '').trim(),
      forceRefresh: Boolean(body.forceRefresh),
    });
    saveDb();
    sendJson(res, 200, { suggestion, topic });
    return true;
  }

  const topicGoalCardPatchMatch = /^\/api\/admin\/topics\/([^/]+)\/goal-card$/.exec(pathname);
  if (req.method === 'PATCH' && topicGoalCardPatchMatch) {
    const topic = (db.contentTopics || []).find((t) => t.id === topicGoalCardPatchMatch[1]);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, topic.orgId)) {
      sendJson(res, 403, { error: '当前账号无权修改该机构选题目标卡' });
      return true;
    }
    const body = await readBody(req);
    const nowLabel = getBeijingNow().label;
    const prev = topic.noteGoalCard && typeof topic.noteGoalCard === 'object' ? topic.noteGoalCard : {};
    const outlinePoints = Array.isArray(body.outlinePoints)
      ? body.outlinePoints.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6)
      : Array.isArray(prev.outlinePoints)
        ? prev.outlinePoints
        : [];
    topic.noteGoalCard = {
      ...prev,
      contentFormat:
        body.contentFormat === 'video_script'
          ? 'video_script'
          : body.contentFormat === 'image_post'
            ? 'image_post'
            : prev.contentFormat === 'video_script'
              ? 'video_script'
              : 'image_post',
      noteGoal:
        typeof body.noteGoal === 'string' ? body.noteGoal.trim() : String(prev.noteGoal || ''),
      titleDraft: sliceChars(
        typeof body.titleDraft === 'string' ? body.titleDraft.trim() : String(prev.titleDraft || ''),
        0,
        20
      ),
      angle: typeof body.angle === 'string' ? body.angle.trim() : String(prev.angle || ''),
      outlinePoints,
      coverDirection:
        typeof body.coverDirection === 'string'
          ? body.coverDirection.trim()
          : String(prev.coverDirection || ''),
      editedAt: nowLabel,
      editedBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
    };
    topic.updatedAt = nowLabel;
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scoped.contentTopics,
    });
    return true;
  }

  const topicGoalCardRegenMatch =
    /^\/api\/admin\/topics\/([^/]+)\/goal-card\/regenerate$/.exec(pathname);
  if (req.method === 'POST' && topicGoalCardRegenMatch) {
    const topic = (db.contentTopics || []).find((t) => t.id === topicGoalCardRegenMatch[1]);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, topic.orgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构选题目标卡' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    const org = (db.organizations || []).find((o) => o.id === topic.orgId) || null;
    const body = await readBody(req).catch(() => ({}));
    const fmt =
      body?.contentFormat === 'video_script'
        ? 'video_script'
        : body?.contentFormat === 'image_post'
          ? 'image_post'
          : topic.noteGoalCard?.contentFormat === 'video_script'
            ? 'video_script'
            : 'image_post';
    topic.noteGoalCard = await generateTopicGoalCard({
      topic,
      creator,
      org,
      db,
      contentFormat: fmt,
    });
    topic.updatedAt = getBeijingNow().label;
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scoped.contentTopics,
    });
    return true;
  }

  const topicAdoptMatch = /^\/api\/admin\/topics\/([^/]+)\/adopt$/.exec(pathname);
  if (req.method === 'POST' && topicAdoptMatch) {
    const topic = (db.contentTopics || []).find((t) => t.id === topicAdoptMatch[1]);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, topic.orgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构选题' });
      return true;
    }
    if (isCandidateTopicExpired(topic)) {
      pruneExpiredCandidateTopics(db);
      saveDb();
      sendJson(res, 400, { error: '该候选选题已超过 7 天保存期并已过期' });
      return true;
    }
    const body = await readBody(req);
    const windowInfo = normalizeDurationWindow(body.startDate || topic.startDate, body.durationDays ?? topic.durationDays ?? 1);
    const nowLabel = getBeijingNow().label;
    const todayStr = getTodayDateStr();
    const differentiate = body.differentiateAngles !== false;
    const batchId = topic.batchId || makeId('tb');

    topic.status = 'selected';
    delete topic.expiresAt;
    topic.confirmedDateStr = topic.confirmedDateStr || todayStr;
    topic.confirmedAt = topic.confirmedAt || nowLabel;
    topic.startDate = windowInfo.startDate;
    topic.endDate = windowInfo.endDate;
    topic.durationDays = windowInfo.durationDays;
    topic.batchId = batchId;
    topic.updatedAt = nowLabel;

    const created = [topic];
    const extraCreatorIds = Array.isArray(body.creatorIds)
      ? [...new Set(body.creatorIds.map((x) => String(x || '').trim()).filter((x) => x && x !== topic.creatorId))]
      : [];
    const diffTags = ['避坑实测', '场景种草', '省流清单', '大实话复盘', '问答拆解'];
    for (let i = 0; i < extraCreatorIds.length; i += 1) {
      const target = (db.creators || []).find((c) => c.id === extraCreatorIds[i]);
      if (!target) continue;
      if (!canAdminAccessOrg(currentAdmin, target.orgId || 'org-individual')) {
        sendJson(res, 403, { error: `无权同步派发给博主「${target.name}」` });
        return true;
      }
      const quota = getDailyTopicQuotaState(db, target.id, Boolean(topic.isAd), todayStr);
      if (quota.remaining <= 0) {
        sendJson(res, 400, {
          error: `博主「${target.name}」今日${topic.isAd ? '商单' : '日常'}选题已达 10 个上限`,
        });
        return true;
      }
      const tag = diffTags[i % diffTags.length];
      const companion = {
        ...topic,
        id: makeId('tp'),
        orgId: target.orgId || topic.orgId,
        creatorId: target.id,
        title: differentiate ? sliceChars(`${topic.title}（${tag}）`, 0, 40) : topic.title,
        suggestedTitleHook: differentiate
          ? sliceChars(`${tag.slice(0, 4)}：${String(topic.suggestedTitleHook || topic.title)}`, 0, 20)
          : topic.suggestedTitleHook,
        summary: differentiate
          ? sliceChars(`面向「${target.name}」的「${tag}」视角：${topic.summary}`, 0, 100)
          : topic.summary,
        angleType: differentiate ? tag : topic.angleType,
        topicDateStr: todayStr,
        confirmedDateStr: todayStr,
        confirmedAt: nowLabel,
        createdAt: nowLabel,
        updatedAt: nowLabel,
      };
      db.contentTopics.unshift(companion);
      created.push(companion);
    }

    // Stage 1: Generate independent Note Goal Card upon adoption (decoupled from creator tasks)
    const adoptFormat = body.contentFormat === 'video_script' ? 'video_script' : 'image_post';
    await Promise.all(
      created.map(async (t) => {
        const targetCreator = (db.creators || []).find((c) => c.id === t.creatorId);
        const targetOrg = (db.organizations || []).find((o) => o.id === t.orgId) || null;
        t.noteGoalCard = await generateTopicGoalCard({
          topic: t,
          creator: targetCreator,
          org: targetOrg,
          db,
          contentFormat: adoptFormat,
        });
      })
    );

    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      topic,
      created,
      contentTopics: scoped.contentTopics,
    });
    return true;
  }

  const topicItemMatch = /^\/api\/admin\/topics\/([^/]+)$/.exec(pathname);
  if (topicItemMatch && (req.method === 'PATCH' || req.method === 'DELETE')) {
    const topicIdx = (db.contentTopics || []).findIndex((t) => t.id === topicItemMatch[1]);
    if (topicIdx < 0) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    const topic = db.contentTopics[topicIdx];
    if (!canAdminAccessOrg(currentAdmin, topic.orgId)) {
      sendJson(res, 403, { error: '当前账号无权修改该机构选题' });
      return true;
    }
    if (req.method === 'DELETE') {
      db.contentTopics.splice(topicIdx, 1);
      saveDb();
      const scoped = scopeCollectionsForAdmin(db, currentAdmin);
      sendJson(res, 200, { ok: true, contentTopics: scoped.contentTopics });
      return true;
    }
    const body = await readBody(req);
    const validStatuses = ['candidate', 'selected', 'in_progress', 'completed', 'archived'];
    const nowLabel = getBeijingNow().label;
    const todayStr = getTodayDateStr();
    if (validStatuses.includes(body.status)) {
      const wasCandidate = topic.status === 'candidate';
      topic.status = body.status;
      if (wasCandidate && (body.status === 'selected' || body.status === 'in_progress' || body.status === 'completed')) {
        delete topic.expiresAt;
        topic.confirmedDateStr = topic.confirmedDateStr || todayStr;
        topic.confirmedAt = topic.confirmedAt || nowLabel;
        if (!topic.startDate) topic.startDate = todayStr;
        if (!topic.durationDays) topic.durationDays = 1;
        if (!topic.endDate) topic.endDate = addDaysToDateStr(topic.startDate, topic.durationDays - 1);
      }
    }
    if (body.startDate !== undefined || body.durationDays !== undefined) {
      const w = normalizeDurationWindow(
        body.startDate !== undefined ? body.startDate : topic.startDate,
        body.durationDays !== undefined ? body.durationDays : topic.durationDays ?? 1
      );
      topic.startDate = w.startDate;
      topic.durationDays = w.durationDays;
      topic.endDate = w.endDate;
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      topic.title = sliceChars(body.title.trim(), 0, 50);
    }
    if (typeof body.summary === 'string') topic.summary = body.summary.trim();
    if (typeof body.angleType === 'string' && body.angleType.trim()) {
      topic.angleType = body.angleType.trim();
    }
    if (body.priority === 'urgent' || body.priority === 'normal') {
      topic.priority = body.priority;
    }
    if (typeof body.suggestedTitleHook === 'string') {
      topic.suggestedTitleHook = sliceChars(body.suggestedTitleHook.trim(), 0, 20);
    }
    topic.updatedAt = nowLabel;
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, { topic, contentTopics: scoped.contentTopics });
    return true;
  }

  // POST /api/admin/topics/reference-note/parse
  if (req.method === 'POST' && pathname === '/api/admin/topics/reference-note/parse') {
    const body = await readBody(req);
    const resolved = await resolveAndAnalyzeReferenceNote({
      inputUrl: body?.inputUrl || '',
      noteId: body?.noteId || '',
      manualTitle: body?.manualTitle || '',
      manualBody: body?.manualBody || '',
      manualType: body?.manualType || 'normal',
      manualAuthor: body?.manualAuthor || '',
      db,
      integrationConfig: db.integrationConfig || {},
      llmConfig: db.llmConfig || {},
      forceRefresh: Boolean(body?.forceRefresh),
    });
    if (resolved.ok) saveDb();
    sendJson(res, 200, resolved);
    return true;
  }

  // POST /api/admin/topics/reference-note/fission
  if (req.method === 'POST' && pathname === '/api/admin/topics/reference-note/fission') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === String(body?.creatorId || '').trim());
    if (!creator) {
      sendJson(res, 400, { error: '请选择目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权为该机构博主裂变选题' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    const resolved = await resolveAndAnalyzeReferenceNote({
      inputUrl: body?.inputUrl || '',
      noteId: body?.noteId || '',
      manualTitle: body?.manualTitle || '',
      manualBody: body?.manualBody || '',
      manualType: body?.manualType || 'normal',
      manualAuthor: body?.manualAuthor || '',
      db,
      integrationConfig: db.integrationConfig || {},
      llmConfig: db.llmConfig || {},
      forceRefresh: Boolean(body?.forceRefresh),
    });
    if (!resolved.ok) {
      sendJson(res, 200, resolved);
      return true;
    }
    const resFission = await generateTopicsFromReferenceNote({
      referenceNote: resolved.note,
      creator,
      org,
      db,
      count: body?.count ?? 4,
      isAd: Boolean(body?.isAd),
      adBrief: body?.adBrief || null,
      startDate: body?.startDate || '',
      durationDays: body?.durationDays ?? 1,
      createdBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
    });
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      fromCache: Boolean(resolved.fromCache),
      referenceNote: resFission.referenceNote,
      created: resFission.created,
      quota: resFission.quota,
      contentTopics: scoped.contentTopics,
    });
    return true;
  }

  // POST /api/admin/topics/borrow-note (v5.4.0: 1-click deep note borrowing, defaults to count=1)
  if (req.method === 'POST' && pathname === '/api/admin/topics/borrow-note') {
    const body = await readBody(req);
    const creator = (db.creators || []).find((c) => c.id === String(body?.creatorId || '').trim());
    if (!creator) {
      sendJson(res, 404, { error: '未找到目标博主' });
      return true;
    }
    const orgId = creator.orgId || 'org-individual';
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权为该机构博主借题' });
      return true;
    }
    const isAd = Boolean(body?.isAd);
    const todayStr = body?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate)
      ? body.startDate
      : getTodayDateStr();
    const quotaBefore = getDailyTopicQuotaState(db, creator.id, isAd, todayStr);
    if (quotaBefore.remaining <= 0) {
      sendJson(res, 400, {
        error: `博主「${creator.name}」今日${isAd ? '商单' : '日常'}选题已达 10 个上限，请先删除不满意的候选后再试`,
      });
      return true;
    }

    const snapIn = body?.noteSnapshot && typeof body.noteSnapshot === 'object' ? body.noteSnapshot : {};
    const noteId = String(body?.noteId || snapIn.noteId || '').trim();
    const noteUrl = String(body?.noteUrl || snapIn.noteUrl || snapIn.sourceUrl || '').trim();
    if (!noteId && !noteUrl && !snapIn.title) {
      sendJson(res, 400, { error: '请提供要借鉴的笔记信息或链接' });
      return true;
    }

    // 1) Merge richest locally cached fields across external disk cache, reference cache, account/keyword caches, and request snapshot
    const extNote = noteId ? findExternalCachedNoteById(noteId) : null;
    const refCached = noteId ? db.xhsReferenceNoteCache?.[noteId] : null;
    const richCached = noteId ? findCachedNoteAcrossStores(db, noteId, { requireFullContent: true }) : null;

    const pickLongest = (...vals) =>
      vals
        .map((v) => String(v || '').trim())
        .sort((a, b) => [...b].length - [...a].length)[0] || '';
    const pickBestComments = (...lists) =>
      lists
        .map((l) => (Array.isArray(l) ? l : []))
        .sort((a, b) => b.length - a.length)[0] || [];
    const pickBestImages = (...lists) =>
      lists
        .map((l) => (Array.isArray(l) ? l : []))
        .sort((a, b) => {
          const aLocal = a.some((u) => String(u).startsWith('/xhs-cache-media/')) ? 1 : 0;
          const bLocal = b.some((u) => String(u).startsWith('/xhs-cache-media/')) ? 1 : 0;
          if (bLocal !== aLocal) return bLocal - aLocal;
          return b.length - a.length;
        })[0] || [];

    const fullDescMerged = pickLongest(richCached?.fullDesc, refCached?.fullDesc, extNote?.fullDesc, snapIn.fullDesc);
    const transcriptMerged = pickLongest(
      richCached?.videoTranscript,
      refCached?.videoTranscript,
      extNote?.videoTranscript,
      snapIn.videoTranscript
    );
    const commentsMerged = pickBestComments(
      richCached?.topComments,
      refCached?.topComments,
      extNote?.topComments,
      snapIn.topComments
    );
    const tagsMerged = extractTagsFromText(`${fullDescMerged}\n${transcriptMerged}`, [
      ...(Array.isArray(richCached?.tags) ? richCached.tags : []),
      ...(Array.isArray(refCached?.tags) ? refCached.tags : []),
      ...(Array.isArray(extNote?.tags) ? extNote.tags : []),
      ...(Array.isArray(snapIn.tags) ? snapIn.tags : []),
    ]);

    let mergedNote = {
      noteId,
      title: pickLongest(richCached?.title, refCached?.title, extNote?.title, snapIn.title),
      type:
        richCached?.type === 'video' ||
        refCached?.type === 'video' ||
        extNote?.type === 'video' ||
        snapIn.type === 'video'
          ? 'video'
          : 'normal',
      authorNickname: pickLongest(
        richCached?.authorNickname,
        refCached?.authorNickname,
        extNote?.authorNickname,
        snapIn.authorNickname
      ),
      likes: Math.max(
        Number(richCached?.likes || 0),
        Number(refCached?.likes || 0),
        Number(extNote?.likes || 0),
        Number(snapIn.likes || 0)
      ),
      collected: Math.max(
        Number(richCached?.collected || 0),
        Number(refCached?.collected || 0),
        Number(extNote?.collected || 0),
        Number(snapIn.collected || 0)
      ),
      comments: Math.max(
        Number(richCached?.comments || 0),
        Number(refCached?.comments || 0),
        Number(extNote?.comments || 0),
        Number(snapIn.comments || 0)
      ),
      coverUrl:
        extNote?.localCoverUrl ||
        richCached?.localCoverUrl ||
        refCached?.coverUrl ||
        extNote?.coverUrl ||
        snapIn.coverUrl ||
        '',
      images: pickBestImages(extNote?.images, richCached?.images, refCached?.images, snapIn.images),
      descSnippet: pickLongest(
        richCached?.descSnippet,
        refCached?.descSnippet,
        extNote?.descSnippet,
        snapIn.descSnippet
      ),
      ...(fullDescMerged ? { fullDesc: fullDescMerged } : {}),
      ...(transcriptMerged ? { videoTranscript: transcriptMerged } : {}),
      ...(tagsMerged.length > 0 ? { tags: tagsMerged } : {}),
      topComments: commentsMerged,
      noteUrl: noteUrl || richCached?.noteUrl || refCached?.noteUrl || extNote?.noteUrl || (noteId ? `https://www.xiaohongshu.com/explore/${noteId}` : ''),
      sourceUrl: noteUrl || richCached?.sourceUrl || refCached?.sourceUrl || extNote?.noteUrl || (noteId ? `https://www.xiaohongshu.com/explore/${noteId}` : ''),
      styleBreakdown: refCached?.styleBreakdown || richCached?.styleBreakdown || undefined,
      detailSynced: Boolean(
        richCached?.detailSynced ||
          refCached?.detailSynced ||
          extNote?.detailSynced ||
          hasRichNoteContent({ fullDesc: fullDescMerged, videoTranscript: transcriptMerged, topComments: commentsMerged })
      ),
    };

    let fetchedViaJustOne = false;
    let fromCache = hasRichNoteContent(mergedNote);

    // 2) If still title-only stub, attempt single on-demand JustOneAPI detail fetch (never batch)
    if (!hasRichNoteContent(mergedNote) && (noteId || noteUrl)) {
      const fetched = await fetchSingleXhsNoteDetail({
        noteId,
        inputUrl: mergedNote.noteUrl || noteUrl,
        db,
        integrationConfig: db.integrationConfig || {},
        allowStubFallback: true,
      });
      if (fetched.ok && fetched.note && hasRichNoteContent(fetched.note)) {
        fetchedViaJustOne = !fetched.fromCache;
        fromCache = Boolean(fetched.fromCache);
        const f = fetched.note;
        const nextFull = pickLongest(f.fullDesc, mergedNote.fullDesc);
        const nextTrans = pickLongest(f.videoTranscript, mergedNote.videoTranscript);
        const nextCmts = pickBestComments(f.topComments, mergedNote.topComments);
        mergedNote = {
          ...mergedNote,
          ...f,
          noteId: f.noteId || mergedNote.noteId,
          coverUrl: mergedNote.coverUrl || f.coverUrl || '',
          images: pickBestImages(mergedNote.images, f.images),
          fullDesc: nextFull,
          ...(nextTrans ? { videoTranscript: nextTrans } : {}),
          topComments: nextCmts,
          tags: extractTagsFromText(`${nextFull}\n${nextTrans}`, [...tagsMerged, ...(Array.isArray(f.tags) ? f.tags : [])]),
          detailSynced: true,
          contentCompleteness: getContentCompleteness({
            fullDesc: nextFull,
            videoTranscript: nextTrans,
            topComments: nextCmts,
            detailSynced: true,
          }),
        };
      }
    }

    const contentCompleteness = getContentCompleteness(mergedNote);
    mergedNote.contentCompleteness = contentCompleteness;
    if (!mergedNote.styleBreakdown) {
      mergedNote.styleBreakdown = await analyzeReferenceNoteStyle(mergedNote, {
        llmConfig: db.llmConfig || {},
      });
      if (mergedNote.noteId && contentCompleteness === 'full') {
        if (!db.xhsReferenceNoteCache || typeof db.xhsReferenceNoteCache !== 'object') {
          db.xhsReferenceNoteCache = {};
        }
        db.xhsReferenceNoteCache[mergedNote.noteId] = {
          ...mergedNote,
          fetchedAt: mergedNote.fetchedAt || getBeijingNow().label,
        };
      }
    }
    if (mergedNote.noteId && contentCompleteness === 'full') {
      publishShowMeDeltaNote(
        db.xhsReferenceNoteCache?.[mergedNote.noteId] || mergedNote,
        { source: 'showme_borrow_note' }
      );
    }

    const org = (db.organizations || []).find((o) => o.id === orgId) || null;
    const rawRequested = Number(body?.count ?? 2);
    const requestedCount = Number.isFinite(rawRequested) ? Math.max(1, Math.min(2, rawRequested)) : 2;
    const quotaDegradedToOne = quotaBefore.remaining === 1 && requestedCount >= 2;
    const safeCount = quotaDegradedToOne ? 1 : Math.min(requestedCount, quotaBefore.remaining);
    const resBorrow = await generateTopicsFromReferenceNote({
      referenceNote: mergedNote,
      creator,
      org,
      db,
      count: safeCount,
      borrowMode: 'dual_borrow',
      quotaDegradedToOne,
      isAd,
      adBrief: body?.adBrief || null,
      startDate: todayStr,
      durationDays: body?.durationDays ?? 1,
      createdBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
    });

    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      borrowMode: 'dual_borrow',
      quotaDegradedToOne,
      ...(resBorrow.borrowPairId ? { borrowPairId: resBorrow.borrowPairId } : {}),
      contentCompleteness,
      fetchedViaJustOne,
      fromCache,
      referenceNote: resBorrow.referenceNote,
      created: resBorrow.created,
      quota: resBorrow.quota,
      usedLlm: resBorrow.usedLlm,
      llmProvider: resBorrow.llmProvider,
      contentTopics: scoped.contentTopics,
    });
    return true;
  }

  // POST /api/admin/topics/temp-keyword-search (v5.3.0: on-demand single JustOneAPI keyword search, never mutates monitorKeywords/externalViralPool)
  if (req.method === 'POST' && pathname === '/api/admin/topics/temp-keyword-search') {
    const body = await readBody(req);
    const creatorId = String(body?.creatorId || '').trim();
    if (creatorId) {
      const creator = (db.creators || []).find((c) => c.id === creatorId);
      if (creator && !canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
        sendJson(res, 403, { error: '当前账号无权操作该机构博主' });
        return true;
      }
    }
    const keyword = String(body?.keyword || '').replace(/^#/, '').trim();
    if (!keyword) {
      sendJson(res, 400, { error: '请输入要临时搜索的关键词' });
      return true;
    }
    const noteTypeFilter =
      body?.noteTypeFilter === 'video'
        ? 'video'
        : body?.noteTypeFilter === 'normal'
          ? 'normal'
          : 'all';
    const maxItems = Math.max(1, Math.min(20, Number(body?.maxItems) || 15));
    const kwRes = await searchAndCacheKeywordTop20({
      keyword,
      db,
      integrationConfig: db.integrationConfig,
      forceRefresh: false,
      targetCount: maxItems,
      noteTypeFilter,
      maxPages: 1,
      allowOnDemandJustOne: true,
    });
    if (kwRes.ok && !kwRes.fromGlobalCache) {
      saveDb();
      publishShowMeDeltaKeyword(keyword, kwRes.items || [], {
        source: 'showme_temp_keyword',
      });
    }
    const items = (Array.isArray(kwRes.items) ? kwRes.items : []).map((it) => ({
      noteId: it.xhsNoteId || it.noteId || '',
      title: String(it.title || '').trim(),
      noteUrl: String(it.noteUrl || it.shareUrl || (it.xhsNoteId ? `https://www.xiaohongshu.com/explore/${it.xhsNoteId}` : '')).trim(),
      authorNickname: String(it.authorNickname || '').trim(),
      sourceLabel: `关键词：${keyword}`,
      noteType: it.noteType === 'video' ? 'video' : 'normal',
      likes: Number(it.metrics?.likes ?? it.likes ?? 0),
      summary: sliceChars(String(it.desc || it.summary || it.bodyExcerpt || '').trim(), 0, 120),
      coverUrl: String(it.coverUrl || '').trim(),
    }));
    sendJson(res, 200, {
      ok: Boolean(kwRes.ok),
      keyword,
      source: kwRes.source || 'none',
      fromCache: Boolean(kwRes.fromGlobalCache),
      items,
      error: kwRes.ok ? '' : kwRes.error || '暂时未搜到相关爆款笔记',
    });
    return true;
  }

  // POST /api/admin/topics/:id/attach-references (v5.3.0: attach temp ref links directly onto an existing topic)
  const topicAttachRefMatch = /^\/api\/admin\/topics\/([^/]+)\/attach-references$/.exec(pathname);
  if (req.method === 'POST' && topicAttachRefMatch) {
    const topic = (db.contentTopics || []).find((t) => t.id === topicAttachRefMatch[1]);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, topic.orgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构选题' });
      return true;
    }
    const body = await readBody(req);
    const incoming = Array.isArray(body?.references) ? body.references : [];
    const normalized = incoming
      .filter((r) => r && (String(r.title || '').trim() || String(r.noteUrl || '').trim()))
      .map((r) => ({
        noteId: String(r.noteId || '').trim(),
        title: sliceChars(String(r.title || r.noteUrl || '参考爆款').trim(), 0, 60),
        noteUrl: String(r.noteUrl || '').trim(),
        authorNickname: String(r.authorNickname || '').trim(),
        sourceLabel: String(r.sourceLabel || '临时参考').trim(),
        noteType: r.noteType === 'video' ? 'video' : 'normal',
        likes: Number(r.likes || 0),
        summary: sliceChars(String(r.summary || '').trim(), 0, 140),
      }));
    const prev = Array.isArray(topic.referenceLinks) ? topic.referenceLinks : [];
    const seen = new Set();
    const merged = [];
    for (const r of [...prev, ...normalized]) {
      const key = String(r.noteId || r.noteUrl || r.title).trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(r);
      if (merged.length >= 8) break;
    }
    topic.referenceLinks = merged;
    if (!topic.referenceNoteSnapshot && merged[0]) {
      const first = merged[0];
      topic.referenceNoteSnapshot = {
        noteId: first.noteId || '',
        sourceUrl: first.noteUrl || '',
        title: first.title,
        authorNickname: first.authorNickname || '',
        type: first.noteType === 'video' ? 'video' : 'normal',
        likes: Number(first.likes || 0),
        descSnippet: first.summary || '',
      };
    }
    topic.updatedAt = getBeijingNow().label;
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scoped.contentTopics,
    });
    return true;
  }

  return false;
}
