import {
  approveEvolutionVersion,
  createEvolutionBackup,
  getEvolutionStatus,
  getEvolutionVersionDetail,
  listEvolutionSamples,
  rejectEvolutionVersion,
  rollbackEvolutionVersion,
  runEvolutionCycle,
  toggleEvolutionEnabled,
} from '../services/aiEvolutionService.mjs';
import { readBody, sendJson } from '../utils/http.mjs';

function requireSuperAdmin(currentAdmin, res) {
  if (!currentAdmin || currentAdmin.role !== 'super_admin') {
    sendJson(res, 403, { error: '仅超级管理员可访问 AI 进化中心' });
    return false;
  }
  return true;
}

export async function handleEvolutionRoutes({ req, res, pathname, parsedUrl, store, currentAdmin }) {
  if (!pathname.startsWith('/api/admin/ai-evolution')) {
    return false;
  }
  if (!requireSuperAdmin(currentAdmin, res)) return true;

  const db = store.getDb();
  const actor = currentAdmin?.displayName || currentAdmin?.username || '超级管理员';

  if (req.method === 'GET' && pathname === '/api/admin/ai-evolution/status') {
    sendJson(res, 200, { ok: true, ...getEvolutionStatus({ db }) });
    return true;
  }

  const verDetailMatch = /^\/api\/admin\/ai-evolution\/versions\/([^/]+)$/.exec(pathname);
  if (req.method === 'GET' && verDetailMatch) {
    const detail = getEvolutionVersionDetail({
      version: decodeURIComponent(verDetailMatch[1]),
      db,
    });
    if (!detail) {
      sendJson(res, 404, { error: '未找到指定版本快照' });
      return true;
    }
    sendJson(res, 200, { ok: true, ...detail });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/ai-evolution/samples') {
    const stage = parsedUrl?.searchParams?.get('stage') || '';
    const limit = Number(parsedUrl?.searchParams?.get('limit') || 50);
    const data = listEvolutionSamples({ db, stage, limit });
    sendJson(res, 200, { ok: true, ...data });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/ai-evolution/evolve') {
    const body = await readBody(req);
    const level =
      body?.level === 'minor' || body?.level === 'major' || body?.level === 'auto'
        ? body.level
        : 'auto';
    const result = await runEvolutionCycle({
      db,
      llmConfig: db.llmConfig,
      level,
      actor,
      autoActivateMinor: body?.autoActivateMinor !== false,
      dryRun: Boolean(body?.dryRun),
    });
    if (!result.ok) {
      sendJson(res, 400, result);
      return true;
    }
    sendJson(res, 200, {
      ...result,
      statusSnapshot: getEvolutionStatus({ db }),
    });
    return true;
  }

  const approveMatch = /^\/api\/admin\/ai-evolution\/versions\/([^/]+)\/approve$/.exec(pathname);
  if (req.method === 'POST' && approveMatch) {
    const body = await readBody(req);
    const result = approveEvolutionVersion({
      version: decodeURIComponent(approveMatch[1]),
      actor,
      note: String(body?.note || '').trim(),
      db,
    });
    if (!result.ok) {
      sendJson(res, 400, result);
      return true;
    }
    sendJson(res, 200, {
      ...result,
      statusSnapshot: getEvolutionStatus({ db }),
    });
    return true;
  }

  const rejectMatch = /^\/api\/admin\/ai-evolution\/versions\/([^/]+)\/reject$/.exec(pathname);
  if (req.method === 'POST' && rejectMatch) {
    const body = await readBody(req);
    const result = rejectEvolutionVersion({
      version: decodeURIComponent(rejectMatch[1]),
      actor,
      reason: String(body?.reason || '').trim(),
      db,
    });
    if (!result.ok) {
      sendJson(res, 400, result);
      return true;
    }
    sendJson(res, 200, {
      ...result,
      statusSnapshot: getEvolutionStatus({ db }),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/ai-evolution/rollback') {
    const body = await readBody(req);
    const result = rollbackEvolutionVersion({
      targetVersion: String(body?.targetVersion || '').trim(),
      actor,
      reason: String(body?.reason || '').trim(),
      db,
    });
    if (!result.ok) {
      sendJson(res, 400, result);
      return true;
    }
    sendJson(res, 200, {
      ...result,
      statusSnapshot: getEvolutionStatus({ db }),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/ai-evolution/backup') {
    const body = await readBody(req);
    const backup = createEvolutionBackup({
      reason: String(body?.reason || 'manual').trim(),
      actor,
      db,
    });
    sendJson(res, 200, {
      ok: true,
      backup,
      statusSnapshot: getEvolutionStatus({ db }),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/ai-evolution/toggle') {
    const body = await readBody(req);
    const result = toggleEvolutionEnabled({
      enabled: Boolean(body?.enabled),
      actor,
      db,
    });
    sendJson(res, 200, {
      ...result,
      statusSnapshot: getEvolutionStatus({ db }),
    });
    return true;
  }

  return false;
}
