import { canAdminAccessOrg, canOperateWorkspace } from '../adminAuth.mjs';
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
    const nowLabel = getBeijingNow().label;

    topic.humanRating = {
      grade,
      priorityCode: GRADE_TO_PRIORITY[grade],
      note,
      ratedBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
      ratedById: currentAdmin?.id || '',
      ratedAt: nowLabel,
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
