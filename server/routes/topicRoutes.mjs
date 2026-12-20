import { canAdminAccessOrg, canOperateWorkspace } from '../adminAuth.mjs';
import {
  analyzeAndRewriteExternalTopics,
  createAdCampaignAndTopics,
  generateInternalReviewTopics,
  parseAdBriefText,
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
    contentTopics: (db.contentTopics || []).filter(
      (t) => orgIdSet.has(t.orgId) || creatorIdSet.has(t.creatorId)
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
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      contentTopics: scoped.contentTopics,
      adCampaigns: scoped.adCampaigns,
      externalViralPool: scoped.externalViralPool,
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
    const now = getBeijingNow().label;
    db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
    const topic = {
      id: makeId('tp'),
      orgId,
      creatorId: creator.id,
      sourceType: body.sourceType === 'ad_task' ? 'ad_task' : 'manual',
      status: body.status === 'candidate' ? 'candidate' : 'selected',
      title: sliceChars(title, 0, 50),
      summary: String(body.summary || '').trim(),
      angleType: String(body.angleType || '人工策划').trim(),
      suggestedTitleHook: sliceChars(String(body.suggestedTitleHook || '').trim(), 0, 20),
      priority: body.priority === 'urgent' || body.sourceType === 'ad_task' ? 'urgent' : 'normal',
      isAd: Boolean(body.isAd || body.sourceType === 'ad_task'),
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
    });
    sendJson(res, 200, { suggestion });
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
    if (validStatuses.includes(body.status)) {
      topic.status = body.status;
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
    topic.updatedAt = getBeijingNow().label;
    saveDb();
    const scoped = scopeCollectionsForAdmin(db, currentAdmin);
    sendJson(res, 200, { topic, contentTopics: scoped.contentTopics });
    return true;
  }

  return false;
}
