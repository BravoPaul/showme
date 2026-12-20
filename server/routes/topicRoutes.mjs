import { canAdminAccessOrg, canOperateWorkspace } from '../adminAuth.mjs';
import {
  addDaysToDateStr,
  analyzeAndRewriteExternalTopics,
  chatTopicCoCreation,
  createAdCampaignAndTopics,
  enrichTopicsWithDuplicateWarnings,
  generateComprehensiveAiTopics,
  generateInternalReviewTopics,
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
    !pathname.startsWith('/api/admin/ad-campaigns')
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

  // POST /api/admin/topics/sync-inspirations (v3.3.0: benchmarks <=3 recent 30d, keywords <=10)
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
      const result = await syncExternalViralPool({
        creator,
        org,
        db,
        scope: body.scope === 'benchmarks' || body.scope === 'keywords' ? body.scope : 'all',
        noteTypeFilter: body.noteTypeFilter === 'video' ? 'video' : 'all',
        days: 30,
        forceRefresh: Boolean(body.forceRefresh),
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
      saveDb();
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
    const suggestion = await suggestContentPlanForTopic({
      topic,
      creator,
      org,
      db,
      contentFormat: body.contentFormat === 'video_script' ? 'video_script' : 'image_post',
      forceRefresh: Boolean(body.forceRefresh),
    });
    saveDb();
    sendJson(res, 200, { suggestion });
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

  return false;
}
