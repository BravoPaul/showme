import fs from 'node:fs';
import { canAdminAccessOrg, canOperateWorkspace } from '../adminAuth.mjs';
import {
  getExternalSyncIntervalMs,
  getFuxiOutboxDir,
  getHermesOutboxDir,
} from '../env.mjs';
import {
  buildApprovedTopicsFuxiOutboxV3,
  syncExternalResults,
} from '../services/externalResultsSyncService.mjs';
import { SECURITY_HEADERS, sendJson } from '../utils/http.mjs';

const TOPIC_GRADE_LABEL = {
  good: '选题好',
  pass: '选题及格',
  fail: '选题不及格',
};

const NOTE_GRADE_LABEL = {
  pass: '及格',
  fail: '不及格',
};

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function sendCsv(res, filename, csvContent) {
  const buf = Buffer.from(csvContent, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': String(buf.length),
    ...SECURITY_HEADERS,
  });
  res.end(buf);
}

function scopeExternalData(db, currentAdmin) {
  const isSuper = currentAdmin?.role === 'super_admin';
  const creatorOrgMap = new Map(
    (db.creators || []).map((c) => [c.id, c.orgId || 'org-individual'])
  );
  const canSee = (orgId, creatorId) => {
    if (isSuper) return true;
    const resolvedOrg = creatorOrgMap.get(creatorId) || orgId || 'org-individual';
    return canAdminAccessOrg(currentAdmin, resolvedOrg);
  };
  return {
    contentTopics: (db.contentTopics || []).filter((t) =>
      t && canSee(t.orgId, t.creatorId)
    ),
    xhsPosts: (db.xhsPosts || []).filter((p) =>
      p && canSee(p.orgId, p.creatorId)
    ),
  };
}

export async function handleExternalSyncRoutes({ req, res, pathname, parsedUrl, store, currentAdmin }) {
  const db = store.getDb();
  const saveDb = () => store.save();

  if (req.method === 'GET' && pathname === '/api/admin/external-sync/status') {
    const fuxiOutboxDir = getFuxiOutboxDir();
    const hermesOutboxDir = getHermesOutboxDir();
    sendJson(res, 200, {
      ok: true,
      syncMeta: db.externalSyncMeta || null,
      config: {
        fuxiOutboxDir,
        hermesOutboxDir,
        fuxiDirExists: fs.existsSync(fuxiOutboxDir),
        hermesDirExists: fs.existsSync(hermesOutboxDir),
        intervalMs: getExternalSyncIntervalMs(),
      },
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/external-sync/run') {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '仅运营或超级管理员可手动触发目录同步' });
      return true;
    }
    const result = syncExternalResults(db, { saveDb });
    const scoped = scopeExternalData(db, currentAdmin);
    sendJson(res, 200, {
      ok: result.ok,
      mutated: result.mutated,
      error: result.error || undefined,
      syncMeta: result.syncMeta,
      contentTopics: scoped.contentTopics,
      xhsPosts: scoped.xhsPosts,
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/topics/approved-outbox') {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '仅运营或超级管理员可导出已通过选题' });
      return true;
    }
    const urlObj = parsedUrl || new URL(req.url || '/', 'http://127.0.0.1');
    const dateFilter = String(urlObj.searchParams.get('date') || '').trim();
    const bloggerFilter = String(urlObj.searchParams.get('bloggerId') || '').trim();
    const scoped = scopeExternalData(db, currentAdmin);
    const { outbox, approvedCount, skippedLegacyTopicIds } = buildApprovedTopicsFuxiOutboxV3(
      scoped.contentTopics,
      { date: dateFilter, bloggerId: bloggerFilter }
    );
    const payload = Buffer.from(JSON.stringify(outbox, null, 2), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(payload.length),
      'X-ShowMe-Approved-Count': String(approvedCount),
      'X-ShowMe-Skipped-Legacy-Count': String(skippedLegacyTopicIds.length),
      ...SECURITY_HEADERS,
    });
    res.end(payload);
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/ratings/export') {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '仅运营或超级管理员可导出评分数据' });
      return true;
    }
    const urlObj = parsedUrl || new URL(req.url || '/', 'http://127.0.0.1');
    const type = String(urlObj.searchParams.get('type') || 'all').toLowerCase();
    const dateFilter = String(urlObj.searchParams.get('date') || '').trim();
    const format = String(urlObj.searchParams.get('format') || 'json').toLowerCase();
    const scoped = scopeExternalData(db, currentAdmin);

    const creatorMap = new Map((db.creators || []).map((c) => [c.id, c]));

    const topicRows = scoped.contentTopics
      .filter((t) => t.sourceType === 'fuxi_outbox')
      .filter((t) => !dateFilter || String(t.topicDateStr || t.fuxiData?.date || '') === dateFilter)
      .map((t) => {
        const fd = t.fuxiData || {};
        const r = t.humanRating || null;
        const c = creatorMap.get(t.creatorId);
        return {
          topic_id: fd.topicId || t.externalTopicId || t.id,
          date: fd.date || t.topicDateStr || '',
          blogger_id: fd.bloggerId || t.creatorId || '',
          blogger_name: fd.bloggerName || t.bloggerName || c?.name || '',
          grade: r?.grade || '',
          grade_label: r?.grade ? TOPIC_GRADE_LABEL[r.grade] || '' : '',
          priority: r?.priorityCode || '',
          track_id: t.trackId || fd.trackId || '',
          fuxi_priority: fd.priority || t.priority || '',
          ad_risk_level: t.adRiskLevel || fd.adRiskLevel || 'clean',
          ad_review_status: t.adReviewStatus || '',
          note: r?.note || '',
          rated_by: r?.ratedBy || '',
          rated_at: r?.ratedAt || '',
          search_core_query: fd.searchCoreQuery || '',
          primary_sku_name: fd.primarySkuName || '',
          title_directions: Array.isArray(fd.titleDirections) ? fd.titleDirections : [],
        };
      });

    const noteRows = scoped.xhsPosts
      .filter((p) => p.sourceType === 'hermes_outbox')
      .filter((p) => !dateFilter || String(p.dateStr || p.hermesMeta?.publishDate || '') === dateFilter)
      .map((p) => {
        const hm = p.hermesMeta || {};
        const r = p.humanRating || null;
        const c = creatorMap.get(p.creatorId);
        return {
          note_id: hm.noteId || p.id,
          topic_id: hm.topicId || p.externalTopicId || '',
          batch_id: hm.batchId || '',
          publish_date: hm.publishDate || p.dateStr || '',
          run_tag: hm.runTag || '',
          blogger_id: hm.bloggerId || p.creatorId || '',
          blogger_name: hm.bloggerName || c?.name || '',
          title: p.title || '',
          publish_status: p.publishStatus || '',
          grade: r?.grade || '',
          grade_label: r?.grade ? NOTE_GRADE_LABEL[r.grade] || '' : '',
          reason: r?.reason || '',
          rated_by: r?.ratedBy || '',
          rated_at: r?.ratedAt || '',
          published_note_url: p.publishedNoteUrl || '',
        };
      });

    const dateSuffix = dateFilter || 'all';
    if (format === 'csv') {
      if (type === 'notes') {
        const headers = [
          'note_id',
          'topic_id',
          'batch_id',
          'publish_date',
          'run_tag',
          'blogger_id',
          'blogger_name',
          'title',
          'publish_status',
          'grade',
          'grade_label',
          'reason',
          'rated_by',
          'rated_at',
          'published_note_url',
        ];
        const rows = noteRows.map((row) => headers.map((h) => row[h]));
        sendCsv(res, `showme-note-ratings-${dateSuffix}.csv`, buildCsv(headers, rows));
        return true;
      }
      const headers = [
        'topic_id',
        'date',
        'blogger_id',
        'blogger_name',
        'grade',
        'grade_label',
        'priority',
        'note',
        'rated_by',
        'rated_at',
        'search_core_query',
        'primary_sku_name',
        'title_directions',
      ];
      const rows = topicRows.map((row) =>
        headers.map((h) =>
          h === 'title_directions' ? row.title_directions.join(' | ') : row[h]
        )
      );
      sendCsv(res, `showme-topic-ratings-${dateSuffix}.csv`, buildCsv(headers, rows));
      return true;
    }

    const payload = {
      exportedAt: new Date().toISOString(),
      dateFilter: dateFilter || null,
      ...(type === 'notes'
        ? { notes: noteRows }
        : type === 'topics'
          ? { topics: topicRows }
          : { topics: topicRows, notes: noteRows }),
    };
    sendJson(res, 200, payload);
    return true;
  }

  return false;
}
