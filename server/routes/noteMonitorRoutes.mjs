import { canAdminAccessOrg, canOperateWorkspace } from '../adminAuth.mjs';
import {
  buildMonitorExport,
  buildMonitorOverview,
  getMonitorNoteDetail,
  linkTrackedNoteToXhsPost,
  runNoteMonitorPoll,
  updateManualMetrics,
} from '../services/noteMonitorService.mjs';
import { SECURITY_HEADERS, readBody, sendJson } from '../utils/http.mjs';

function makeOrgChecker(db, currentAdmin) {
  const isSuper = currentAdmin?.role === 'super_admin';
  const creatorOrgMap = new Map(
    (db.creators || []).map((c) => [c.id, c.orgId || 'org-individual'])
  );
  return (orgId, creatorId) => {
    if (isSuper) return true;
    const resolvedOrg = creatorOrgMap.get(creatorId) || orgId || 'org-individual';
    return canAdminAccessOrg(currentAdmin, resolvedOrg);
  };
}

export async function handleNoteMonitorRoutes({
  req,
  res,
  pathname,
  parsedUrl,
  store,
  currentAdmin,
  monitorStorePath,
}) {
  if (!pathname.startsWith('/api/admin/note-monitor')) return false;

  const db = store.getDb();
  const saveDb = () => store.save();

  if (!canOperateWorkspace(currentAdmin, db)) {
    sendJson(res, 403, { error: '仅运营或超级管理员可访问效果监控' });
    return true;
  }

  const canSeeOrg = makeOrgChecker(db, currentAdmin);
  const urlObj = parsedUrl || new URL(req.url || '/', 'http://127.0.0.1');

  if (req.method === 'GET' && pathname === '/api/admin/note-monitor/overview') {
    const overview = buildMonitorOverview({
      storePath: monitorStorePath,
      db,
      canSeeOrg,
      creatorId: String(urlObj.searchParams.get('creatorId') || '').trim(),
      sourceKind: String(urlObj.searchParams.get('sourceKind') || 'all').trim(),
      trackingStatus: String(urlObj.searchParams.get('trackingStatus') || 'all').trim(),
      search: String(urlObj.searchParams.get('search') || '').trim(),
    });
    sendJson(res, 200, overview);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/note-monitor/poll') {
    const body = await readBody(req).catch(() => ({}));
    const targetCreatorId = String(body?.creatorId || '').trim();
    if (targetCreatorId) {
      const targetCreator = (db.creators || []).find((c) => c && c.id === targetCreatorId);
      if (targetCreator && !canSeeOrg(targetCreator.orgId, targetCreator.id)) {
        sendJson(res, 403, { error: '当前账号无权巡检该机构博主' });
        return true;
      }
    }
    const result = await runNoteMonitorPoll(db, saveDb, {
      storePath: monitorStorePath,
      creatorId: targetCreatorId,
      bootstrapBaseline: Boolean(body?.bootstrapBaseline),
      forceAnchorDetail: Boolean(body?.forceAnchorDetail),
    });
    const overview = buildMonitorOverview({
      storePath: monitorStorePath,
      db,
      canSeeOrg,
    });
    sendJson(res, result.authExpired ? 401 : result.ok || result.skipped ? 200 : 502, {
      ...result,
      overview,
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/note-monitor/export') {
    const format = String(urlObj.searchParams.get('format') || 'csv').trim();
    const milestone = String(urlObj.searchParams.get('milestone') || 'T+7d').trim();
    const sourceKind = String(urlObj.searchParams.get('sourceKind') || '').trim();
    const since = String(urlObj.searchParams.get('since') || '').trim();
    const until = String(urlObj.searchParams.get('until') || '').trim();
    const onlyUnexported = urlObj.searchParams.get('onlyUnexported') === '1';
    const markExported = urlObj.searchParams.get('markExported') === '1';

    const exported = buildMonitorExport({
      storePath: monitorStorePath,
      canSeeOrg,
      format,
      milestone,
      sourceKind,
      since,
      until,
      onlyUnexported,
      markExported,
    });
    const buf = Buffer.from(exported.body, 'utf8');
    res.writeHead(200, {
      'Content-Type': exported.contentType,
      'Content-Disposition': `attachment; filename="${exported.filename}"`,
      'Content-Length': String(buf.length),
      'X-ShowMe-Export-Count': String(exported.count),
      ...SECURITY_HEADERS,
    });
    res.end(buf);
    return true;
  }

  const manualMatch = /^\/api\/admin\/note-monitor\/notes\/([^/]+)\/manual-metrics$/.exec(pathname);
  if (req.method === 'PATCH' && manualMatch) {
    const trackedNoteId = decodeURIComponent(manualMatch[1]);
    const detailCheck = getMonitorNoteDetail({
      storePath: monitorStorePath,
      db,
      canSeeOrg,
      trackedNoteId,
    });
    if (!detailCheck.ok) {
      sendJson(res, detailCheck.status, { error: detailCheck.error });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const updated = updateManualMetrics({
      storePath: monitorStorePath,
      db,
      saveDb,
      trackedNoteId,
      payload: body || {},
    });
    if (!updated.ok) {
      sendJson(res, updated.status || 400, { error: updated.error });
      return true;
    }
    sendJson(res, 200, { ok: true, note: updated.record, dbMutated: updated.dbMutated });
    return true;
  }

  const linkMatch = /^\/api\/admin\/note-monitor\/notes\/([^/]+)\/link-post$/.exec(pathname);
  if (req.method === 'POST' && linkMatch) {
    const trackedNoteId = decodeURIComponent(linkMatch[1]);
    const detailCheck = getMonitorNoteDetail({
      storePath: monitorStorePath,
      db,
      canSeeOrg,
      trackedNoteId,
    });
    if (!detailCheck.ok) {
      sendJson(res, detailCheck.status, { error: detailCheck.error });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const xhsPostId = body?.xhsPostId ? String(body.xhsPostId).trim() : null;
    if (xhsPostId) {
      const targetPost = (db.xhsPosts || []).find((p) => p && p.id === xhsPostId);
      if (targetPost && !canSeeOrg(targetPost.orgId, targetPost.creatorId)) {
        sendJson(res, 403, { error: '无权关联其他机构的笔记' });
        return true;
      }
    }
    const linked = linkTrackedNoteToXhsPost({
      storePath: monitorStorePath,
      db,
      saveDb,
      trackedNoteId,
      xhsPostId,
    });
    if (!linked.ok) {
      sendJson(res, linked.status || 400, { error: linked.error });
      return true;
    }
    sendJson(res, 200, { ok: true, note: linked.record, dbMutated: linked.dbMutated });
    return true;
  }

  const detailMatch = /^\/api\/admin\/note-monitor\/notes\/([^/]+)$/.exec(pathname);
  if (req.method === 'GET' && detailMatch) {
    const trackedNoteId = decodeURIComponent(detailMatch[1]);
    const detail = getMonitorNoteDetail({
      storePath: monitorStorePath,
      db,
      canSeeOrg,
      trackedNoteId,
    });
    if (!detail.ok) {
      sendJson(res, detail.status, { error: detail.error });
      return true;
    }
    sendJson(res, 200, detail);
    return true;
  }

  sendJson(res, 404, { error: 'Note monitor route not found' });
  return true;
}
