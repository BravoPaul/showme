import { canAdminAccessOrg, canOperateWorkspace } from '../adminAuth.mjs';
import { findCuratedHermesTemplate } from '../services/assetLibraryService.mjs';
import { resolveTopicTop1Meta } from '../services/externalResultsSyncService.mjs';
import { readBody, sendJson } from '../utils/http.mjs';
import { getBeijingNow } from '../utils/time.mjs';

const GRADE_TO_PRIORITY = {
  good: 'P0',
  pass: 'P1',
  fail: 'SKIP',
};

function scopeTopicsForAdmin(db, currentAdmin) {
  const isSuper = currentAdmin?.role === 'super_admin';
  const creatorOrgMap = new Map(
    (db.creators || []).map((c) => [c.id, c.orgId || 'org-individual'])
  );
  return (db.contentTopics || []).filter((t) => {
    if (!t) return false;
    if (isSuper) return true;
    const orgId = creatorOrgMap.get(t.creatorId) || t.orgId || 'org-individual';
    return canAdminAccessOrg(currentAdmin, orgId);
  });
}

function applyTopicRating(topic, { grade, note = '', currentAdmin }) {
  const nowLabel = getBeijingNow().label;
  const reviewer = currentAdmin?.displayName || currentAdmin?.username || '运营';
  topic.humanRating = {
    grade,
    priorityCode: GRADE_TO_PRIORITY[grade],
    note,
    ratedBy: reviewer,
    ratedById: currentAdmin?.id || '',
    ratedAt: nowLabel,
  };
  if (grade === 'good' || grade === 'pass') {
    topic.status = 'selected';
    topic.approvedAt = nowLabel;
    topic.opsSkipped = false;
    delete topic.opsSkippedAt;
    delete topic.opsSkippedBy;
    if (topic.adReviewStatus === 'pending' || topic.adReviewStatus === 'excluded') {
      topic.adReviewStatus = 'kept';
      topic.adReviewedBy = reviewer;
      topic.adReviewedAt = nowLabel;
    }
  } else if (grade === 'fail') {
    topic.status = 'archived';
    delete topic.approvedAt;
  }
  topic.updatedAt = nowLabel;
  return topic;
}

export async function handleTopicRoutes({ req, res, pathname, parsedUrl, store, currentAdmin }) {
  const db = store.getDb();
  const saveDb = () => store.save();

  if (req.method === 'GET' && pathname === '/api/admin/topics') {
    const urlObj = parsedUrl || new URL(req.url || '/', 'http://127.0.0.1');
    const sourceFilter = String(urlObj.searchParams.get('source') || '').trim();
    const list = scopeTopicsForAdmin(db, currentAdmin).filter(
      (t) => !sourceFilter || t.sourceType === sourceFilter
    );
    sendJson(res, 200, { ok: true, contentTopics: list });
    return true;
  }

  const rateMatch = /^\/api\/admin\/topics\/([^/]+)\/rate$/.exec(pathname);
  if (req.method === 'POST' && rateMatch) {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权对选题进行评分' });
      return true;
    }
    let targetId = rateMatch[1];
    try {
      targetId = decodeURIComponent(targetId);
    } catch {
      sendJson(res, 400, { error: '非法选题 ID' });
      return true;
    }
    const topic = (db.contentTopics || []).find((t) => t && t.id === targetId);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    const resolvedOrgId = creator?.orgId || topic.orgId || 'org-individual';
    if (currentAdmin.role !== 'super_admin' && !canAdminAccessOrg(currentAdmin, resolvedOrgId)) {
      sendJson(res, 403, { error: '当前账号无权评分该机构博主选题' });
      return true;
    }

    const body = await readBody(req);
    const grade = String(body.grade || '').trim();
    if (!Object.prototype.hasOwnProperty.call(GRADE_TO_PRIORITY, grade)) {
      sendJson(res, 400, { error: '评分等级仅支持 good / pass / fail（选题好 / 选题及格 / 选题不及格）' });
      return true;
    }
    const note = String(body.note || '').trim().slice(0, 300);
    applyTopicRating(topic, { grade, note, currentAdmin });
    saveDb();
    const selectionMeta =
      grade === 'good' || grade === 'pass' ? resolveTopicTop1Meta(db, topic) : null;

    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scopeTopicsForAdmin(db, currentAdmin),
      ...(selectionMeta ? { selectionMeta } : {}),
    });
    return true;
  }

  const approveMatch = /^\/api\/admin\/topics\/([^/]+)\/approve$/.exec(pathname);
  if (req.method === 'POST' && approveMatch) {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权通过选题' });
      return true;
    }
    let targetId = approveMatch[1];
    try {
      targetId = decodeURIComponent(targetId);
    } catch {
      sendJson(res, 400, { error: '非法选题 ID' });
      return true;
    }
    const topic = (db.contentTopics || []).find((t) => t && t.id === targetId);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    const resolvedOrgId = creator?.orgId || topic.orgId || 'org-individual';
    if (currentAdmin.role !== 'super_admin' && !canAdminAccessOrg(currentAdmin, resolvedOrgId)) {
      sendJson(res, 403, { error: '当前账号无权通过该机构博主选题' });
      return true;
    }

    const body = await readBody(req);
    const rawPriority = String(body.priority || '').trim().toUpperCase();
    const rawGrade = String(body.grade || '').trim();
    const grade =
      rawGrade === 'good' || rawGrade === 'pass'
        ? rawGrade
        : rawPriority === 'P1'
          ? 'pass'
          : 'good';
    const note = String(body.note || '人工确认通过').trim().slice(0, 300);

    if (Object.prototype.hasOwnProperty.call(body, 'preferredStyleId')) {
      const styleIdRaw = body.preferredStyleId ? String(body.preferredStyleId).trim() : '';
      if (!styleIdRaw) {
        topic.preferredStyle = null;
      } else {
        const tpl = findCuratedHermesTemplate(styleIdRaw);
        if (!tpl) {
          sendJson(res, 400, { error: `不支持或非精学模板: ${styleIdRaw}` });
          return true;
        }
        topic.preferredStyle = {
          styleId: tpl.styleId,
          styleName: tpl.name,
          shortLabel: tpl.shortLabel,
          benchmarkXhsUserId: tpl.benchmarkXhsUserId,
          benchmarkNickname: tpl.benchmarkNickname,
          requiresSku: Boolean(tpl.requiresSku),
          coverPreviewUrl: tpl.coverPreviewUrl,
          selectedBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
          selectedAt: getBeijingNow().label,
        };
      }
    }

    applyTopicRating(topic, { grade, note, currentAdmin });
    saveDb();
    const selectionMeta = resolveTopicTop1Meta(db, topic);

    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scopeTopicsForAdmin(db, currentAdmin),
      selectionMeta,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/topics/restore-skipped') {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权恢复已跳过选题' });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const creatorId = String(body.creatorId || '').trim();
    const dateFilter = String(body.date || '').trim();
    if (!creatorId) {
      sendJson(res, 400, { error: '缺少 creatorId 参数' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === creatorId);
    const resolvedOrgId = creator?.orgId || 'org-individual';
    if (currentAdmin.role !== 'super_admin' && !canAdminAccessOrg(currentAdmin, resolvedOrgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主选题' });
      return true;
    }
    const nowLabel = getBeijingNow().label;
    let restoredCount = 0;
    for (const topic of scopeTopicsForAdmin(db, currentAdmin)) {
      if (topic.creatorId !== creatorId) continue;
      if (dateFilter && String(topic.fuxiData?.date || topic.topicDateStr || '') !== dateFilter) continue;
      if (!topic.opsSkipped) continue;
      topic.opsSkipped = false;
      delete topic.opsSkippedAt;
      delete topic.opsSkippedBy;
      topic.updatedAt = nowLabel;
      restoredCount += 1;
    }
    if (restoredCount > 0) saveDb();
    sendJson(res, 200, {
      ok: true,
      restoredCount,
      contentTopics: scopeTopicsForAdmin(db, currentAdmin),
    });
    return true;
  }

  const skipMatch = /^\/api\/admin\/topics\/([^/]+)\/skip$/.exec(pathname);
  if (req.method === 'POST' && skipMatch) {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权跳过选题' });
      return true;
    }
    let targetId = skipMatch[1];
    try {
      targetId = decodeURIComponent(targetId);
    } catch {
      sendJson(res, 400, { error: '非法选题 ID' });
      return true;
    }
    const topic = (db.contentTopics || []).find((t) => t && t.id === targetId);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    const resolvedOrgId = creator?.orgId || topic.orgId || 'org-individual';
    if (currentAdmin.role !== 'super_admin' && !canAdminAccessOrg(currentAdmin, resolvedOrgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主选题' });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const skipped = body?.skipped === undefined ? true : Boolean(body.skipped);
    if (skipped && topic.status === 'selected') {
      sendJson(res, 400, { error: '该选题已通过，请先撤销通过后再跳过' });
      return true;
    }
    const nowLabel = getBeijingNow().label;
    const reviewer = currentAdmin?.displayName || currentAdmin?.username || '运营';
    topic.opsSkipped = skipped;
    if (skipped) {
      topic.opsSkippedAt = nowLabel;
      topic.opsSkippedBy = reviewer;
    } else {
      delete topic.opsSkippedAt;
      delete topic.opsSkippedBy;
    }
    topic.updatedAt = nowLabel;
    saveDb();
    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scopeTopicsForAdmin(db, currentAdmin),
    });
    return true;
  }

  const unapproveMatch = /^\/api\/admin\/topics\/([^/]+)\/unapprove$/.exec(pathname);
  if (req.method === 'POST' && unapproveMatch) {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权撤销通过选题' });
      return true;
    }
    let targetId = unapproveMatch[1];
    try {
      targetId = decodeURIComponent(targetId);
    } catch {
      sendJson(res, 400, { error: '非法选题 ID' });
      return true;
    }
    const topic = (db.contentTopics || []).find((t) => t && t.id === targetId);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    const resolvedOrgId = creator?.orgId || topic.orgId || 'org-individual';
    if (currentAdmin.role !== 'super_admin' && !canAdminAccessOrg(currentAdmin, resolvedOrgId)) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主选题' });
      return true;
    }
    const nowLabel = getBeijingNow().label;
    topic.status = 'candidate';
    delete topic.approvedAt;
    if (topic.humanRating?.grade === 'good' || topic.humanRating?.grade === 'pass') {
      topic.humanRating = null;
    }
    topic.opsSkipped = false;
    delete topic.opsSkippedAt;
    delete topic.opsSkippedBy;
    topic.updatedAt = nowLabel;
    saveDb();
    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scopeTopicsForAdmin(db, currentAdmin),
    });
    return true;
  }

  const preferredStyleMatch = /^\/api\/admin\/topics\/([^/]+)\/preferred-style$/.exec(pathname);
  if (req.method === 'PATCH' && preferredStyleMatch) {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权设置选题模板' });
      return true;
    }
    let targetId = preferredStyleMatch[1];
    try {
      targetId = decodeURIComponent(targetId);
    } catch {
      sendJson(res, 400, { error: '非法选题 ID' });
      return true;
    }
    const topic = (db.contentTopics || []).find((t) => t && t.id === targetId);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    const resolvedOrgId = creator?.orgId || topic.orgId || 'org-individual';
    if (currentAdmin.role !== 'super_admin' && !canAdminAccessOrg(currentAdmin, resolvedOrgId)) {
      sendJson(res, 403, { error: '当前账号无权修改该机构博主选题模板' });
      return true;
    }

    const body = await readBody(req).catch(() => ({}));
    const rawStyleId = body?.styleId ? String(body.styleId).trim() : '';
    const nowLabel = getBeijingNow().label;
    if (!rawStyleId) {
      topic.preferredStyle = null;
      topic.updatedAt = nowLabel;
      saveDb();
      sendJson(res, 200, {
        ok: true,
        topic,
        contentTopics: scopeTopicsForAdmin(db, currentAdmin),
      });
      return true;
    }

    const tpl = findCuratedHermesTemplate(rawStyleId);
    if (!tpl) {
      sendJson(res, 400, { error: `不支持或非精学模板: ${rawStyleId}（仅允许 27 套精学对标模板）` });
      return true;
    }

    topic.preferredStyle = {
      styleId: tpl.styleId,
      styleName: tpl.name,
      shortLabel: tpl.shortLabel,
      benchmarkXhsUserId: tpl.benchmarkXhsUserId,
      benchmarkNickname: tpl.benchmarkNickname,
      requiresSku: Boolean(tpl.requiresSku),
      coverPreviewUrl: tpl.coverPreviewUrl,
      selectedBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
      selectedAt: nowLabel,
    };
    topic.updatedAt = nowLabel;
    saveDb();

    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scopeTopicsForAdmin(db, currentAdmin),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/topics/ad-review/batch-exclude-gray') {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权批量剔除灰区广告选题' });
      return true;
    }
    const body = await readBody(req);
    const topicIds = Array.isArray(body.topicIds)
      ? new Set(body.topicIds.map((x) => String(x || '').trim()).filter(Boolean))
      : null;
    const dateFilter = String(body.date || '').trim();
    const bloggerFilter = String(body.bloggerId || '').trim();
    const trackFilter = String(body.trackId || '').trim();
    const customReason = String(body.reason || '').trim().slice(0, 300);
    const nowLabel = getBeijingNow().label;
    const reviewer = currentAdmin?.displayName || currentAdmin?.username || '运营';

    const scoped = scopeTopicsForAdmin(db, currentAdmin);
    const excludedIds = [];
    for (const topic of scoped) {
      if (topicIds && topicIds.size > 0 && !topicIds.has(topic.id)) continue;
      if (dateFilter && String(topic.fuxiData?.date || topic.topicDateStr || '') !== dateFilter) continue;
      if (bloggerFilter && topic.creatorId !== bloggerFilter) continue;
      if (trackFilter && String(topic.trackId || topic.fuxiData?.trackId || '') !== trackFilter) continue;

      const risk = String(topic.adRiskLevel || topic.fuxiData?.adRiskLevel || '').toLowerCase();
      if (risk !== 'gray_zone') continue;
      if (topic.adReviewStatus === 'excluded' || topic.adReviewStatus === 'kept') continue;

      const reason =
        customReason ||
        String(topic.grayZoneReason || topic.fuxiData?.grayZoneReason || '').trim() ||
        '灰区广告/刷量一键剔除';
      topic.adReviewStatus = 'excluded';
      topic.adReviewReason = reason;
      topic.adReviewedBy = reviewer;
      topic.adReviewedAt = nowLabel;
      topic.status = 'archived';
      topic.humanRating = {
        grade: 'fail',
        priorityCode: 'SKIP',
        note: reason,
        fromAdReview: true,
        ratedBy: reviewer,
        ratedById: currentAdmin?.id || '',
        ratedAt: nowLabel,
      };
      topic.updatedAt = nowLabel;
      excludedIds.push(topic.id);
    }

    if (excludedIds.length > 0) {
      saveDb();
    }
    sendJson(res, 200, {
      ok: true,
      excludedCount: excludedIds.length,
      excludedIds,
      contentTopics: scopeTopicsForAdmin(db, currentAdmin),
    });
    return true;
  }

  const adReviewMatch = /^\/api\/admin\/topics\/([^/]+)\/ad-review$/.exec(pathname);
  if (req.method === 'POST' && adReviewMatch) {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权处置灰区广告选题' });
      return true;
    }
    let targetId = adReviewMatch[1];
    try {
      targetId = decodeURIComponent(targetId);
    } catch {
      sendJson(res, 400, { error: '非法选题 ID' });
      return true;
    }
    const topic = (db.contentTopics || []).find((t) => t && t.id === targetId);
    if (!topic) {
      sendJson(res, 404, { error: '未找到该选题' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === topic.creatorId);
    const resolvedOrgId = creator?.orgId || topic.orgId || 'org-individual';
    if (currentAdmin.role !== 'super_admin' && !canAdminAccessOrg(currentAdmin, resolvedOrgId)) {
      sendJson(res, 403, { error: '当前账号无权处置该机构博主选题' });
      return true;
    }

    const body = await readBody(req);
    const decision = String(body.decision || '').trim();
    if (decision !== 'exclude' && decision !== 'keep') {
      sendJson(res, 400, { error: '灰区广告处置仅支持 exclude（剔除）或 keep（保留）' });
      return true;
    }
    const reason = String(body.reason ?? body.note ?? '').trim().slice(0, 300);
    const nowLabel = getBeijingNow().label;
    const reviewer = currentAdmin?.displayName || currentAdmin?.username || '运营';

    topic.adReviewStatus = decision === 'exclude' ? 'excluded' : 'kept';
    topic.adReviewReason = reason;
    topic.adReviewedBy = reviewer;
    topic.adReviewedAt = nowLabel;
    if (decision === 'exclude') {
      topic.status = 'archived';
      topic.humanRating = {
        grade: 'fail',
        priorityCode: 'SKIP',
        note: reason || String(topic.grayZoneReason || topic.fuxiData?.grayZoneReason || '灰区广告/刷量剔除'),
        fromAdReview: true,
        ratedBy: reviewer,
        ratedById: currentAdmin?.id || '',
        ratedAt: nowLabel,
      };
    } else {
      if (topic.status === 'archived') {
        topic.status = 'candidate';
      }
      if (topic.humanRating?.fromAdReview) {
        topic.humanRating = null;
      }
    }
    topic.updatedAt = nowLabel;
    saveDb();

    sendJson(res, 200, {
      ok: true,
      topic,
      contentTopics: scopeTopicsForAdmin(db, currentAdmin),
    });
    return true;
  }

  return false;
}
