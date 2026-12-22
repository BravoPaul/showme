import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DATASETS_DIR = path.resolve(__dirname, '../../knowledge/datasets');

function normalizeKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[\s_()（）【】[\]·•|｜:：,，/\\-]+/g, '');
}

export function cleanXhsCommentText(raw) {
  const s = String(raw || '')
    .replace(/#([^#[\]]+)\[搜索高亮\]#/g, '$1')
    .replace(/\[[a-zA-Z0-9\u4e00-\u9fa5]{1,8}R\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function mergeCorpusNotes(corpus) {
  const listMap = new Map();
  for (const ln of corpus?.listNotes || []) {
    if (ln?.noteId) listMap.set(String(ln.noteId), ln);
  }
  const seen = new Set();
  const merged = [];

  for (const dn of corpus?.detailedNotes || []) {
    const id = String(dn?.noteId || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const ln = listMap.get(id) || {};
    const coverUrl =
      String(ln.coverUrl || '').trim() ||
      String(dn.images?.[0]?.url || dn.images?.[0] || '').trim();
    const rawComments = Array.isArray(dn.commentsData?.topComments)
      ? dn.commentsData.topComments
      : [];
    const authorNorm = normalizeKey(corpus?.profile?.nickname || '');
    const topComments = rawComments
      .filter((c) => {
        if (!c || c.isAuthor === true) return false;
        const nickNorm = normalizeKey(c.nickname || '');
        if (authorNorm && nickNorm === authorNorm) return false;
        return Boolean(cleanXhsCommentText(c.content));
      })
      .map((c) => ({
        content: cleanXhsCommentText(c.content).slice(0, 260),
        likes: Number(c.likes || 0),
        authorNickname: String(c.nickname || '').trim(),
        createTime: '',
      }))
      .sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0));

    const likes = Number(dn.likes ?? ln.likes ?? 0);
    const collected = Number(dn.collected_count ?? ln.collected_count ?? 0);
    const comments = Number(dn.comments_count ?? ln.comments_count ?? topComments.length ?? 0);
    const rawFullDesc = String(dn.desc || ln.descPreview || '').trim();
    const desc = rawFullDesc.replace(/\s+/g, ' ').trim();
    const images = Array.isArray(dn.images)
      ? dn.images.map((im) => String(im?.url || im || '').trim()).filter(Boolean)
      : [];
    if (images.length === 0 && coverUrl) images.push(coverUrl);
    const tags = Array.isArray(dn.tags)
      ? dn.tags.map((t) => String(t?.name || t || '').replace(/^#/, '').trim()).filter(Boolean)
      : [];
    merged.push({
      noteId: id,
      title: String(dn.title || ln.title || desc.slice(0, 32) || '（无标题日常笔记）').trim(),
      type: dn.type === 'video' || ln.type === 'video' ? 'video' : 'normal',
      likes,
      collected,
      comments,
      coverUrl,
      images,
      descSnippet: desc.slice(0, 220),
      fullDesc: rawFullDesc,
      tags,
      noteUrl: `https://www.xiaohongshu.com/explore/${id}`,
      ipLocation: String(dn.ip_location || '').trim(),
      topComments,
      authorNickname: String(corpus?.profile?.nickname || '').trim(),
      redId: String(corpus?.profile?.redId || '').trim(),
      userId: String(corpus?.profile?.userId || '').trim(),
      engagementScore: likes + comments * 3 + collected * 1.5,
      createTime: Number(dn.create_time || ln.create_time || 0),
      timeDesc: String(dn.time_desc || ln.time_desc || '').trim(),
    });
  }

  for (const ln of corpus?.listNotes || []) {
    const id = String(ln?.noteId || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const likes = Number(ln.likes || 0);
    const collected = Number(ln.collected_count || 0);
    const comments = Number(ln.comments_count || 0);
    const rawFullDesc = String(ln.descPreview || '').trim();
    const desc = rawFullDesc.replace(/\s+/g, ' ').trim();
    const lnCover = String(ln.coverUrl || '').trim();
    merged.push({
      noteId: id,
      title: String(ln.title || desc.slice(0, 32) || '（无标题日常笔记）').trim(),
      type: ln.type === 'video' ? 'video' : 'normal',
      likes,
      collected,
      comments,
      coverUrl: lnCover,
      images: lnCover ? [lnCover] : [],
      descSnippet: desc.slice(0, 220),
      fullDesc: rawFullDesc,
      tags: [],
      noteUrl: `https://www.xiaohongshu.com/explore/${id}`,
      ipLocation: '',
      topComments: [],
      authorNickname: String(corpus?.profile?.nickname || '').trim(),
      redId: String(corpus?.profile?.redId || '').trim(),
      userId: String(corpus?.profile?.userId || '').trim(),
      engagementScore: likes + comments * 3 + collected * 1.5,
      createTime: Number(ln.create_time || 0),
      timeDesc: String(ln.time_desc || '').trim(),
    });
  }

  return merged;
}

let cachedIndex = null;

function loadLocalCorpusIndex(datasetsDir = DEFAULT_DATASETS_DIR) {
  if (cachedIndex && datasetsDir === DEFAULT_DATASETS_DIR) return cachedIndex;
  const records = [];
  const byExactId = new Map();
  const byNormalizedNick = new Map();
  const byNoteId = new Map();

  if (fs.existsSync(datasetsDir)) {
    const files = fs
      .readdirSync(datasetsDir)
      .filter((f) => f.endsWith('_corpus.json'))
      .sort();
    for (const file of files) {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(datasetsDir, file), 'utf8'));
        const profile = raw?.profile || {};
        const notes = mergeCorpusNotes(raw);
        const rec = {
          file,
          profile,
          stats: raw?.stats || {},
          notes,
        };
        records.push(rec);

        const idKeys = [profile.redId, profile.userId, profile.slug];
        for (const k of idKeys) {
          const clean = String(k || '').trim().toLowerCase();
          if (clean) byExactId.set(clean, rec);
        }
        const nickKey = normalizeKey(profile.nickname);
        if (nickKey) byNormalizedNick.set(nickKey, rec);
        const slugNorm = normalizeKey(profile.slug);
        if (slugNorm) byNormalizedNick.set(slugNorm, rec);

        for (const note of notes) {
          if (note.noteId) byNoteId.set(note.noteId, { note, corpus: rec });
        }
      } catch (err) {
        console.warn('[localCorpusService] Failed to parse', file, err?.message);
      }
    }
  }

  const index = { records, byExactId, byNormalizedNick, byNoteId };
  if (datasetsDir === DEFAULT_DATASETS_DIR) {
    cachedIndex = index;
  }
  return index;
}

export function findLocalCorpusForCreator(input = {}) {
  const index = loadLocalCorpusIndex();
  const candidates = [
    input.xhsUserId,
    input.xhsAccountId,
    input.rawInput,
    input.xhsHandle,
    input.name,
    input.nickname,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  for (const raw of candidates) {
    const profileMatch = raw.match(/\/user\/profile\/([0-9a-fA-F]{24,29})/);
    const cleanId = (profileMatch ? profileMatch[1] : raw).replace(/^@+/, '').trim().toLowerCase();
    if (index.byExactId.has(cleanId)) return index.byExactId.get(cleanId);
    const norm = normalizeKey(raw);
    if (norm && index.byNormalizedNick.has(norm)) return index.byNormalizedNick.get(norm);
  }

  // Soft prefix match for truncated nicknames like 星期八约会（脂敏皮实测
  for (const raw of candidates) {
    const norm = normalizeKey(raw);
    if (!norm || norm.length < 3) continue;
    for (const [k, rec] of index.byNormalizedNick.entries()) {
      if (k.length >= 3 && (k.startsWith(norm) || norm.startsWith(k))) {
        return rec;
      }
    }
  }
  return null;
}

export function getLocalCreatorNotesWithTopComments(creator, topCommentNotes = 3) {
  const corpus = findLocalCorpusForCreator({
    xhsUserId: creator?.xhsDiagnosis?.xhsUserId,
    xhsAccountId: creator?.xhsAccountId,
    xhsHandle: creator?.xhsHandle,
    name: creator?.name,
  });
  if (!corpus || corpus.notes.length === 0) return null;
  const maxTop = Math.max(1, Math.min(5, Number(topCommentNotes) || 3));
  const ranked = [...corpus.notes].sort((a, b) => b.engagementScore - a.engagementScore);
  const notes = ranked.slice(0, 15).map((n, idx) => ({
    noteId: n.noteId,
    title: n.title,
    type: n.type,
    likes: n.likes,
    collected: n.collected,
    comments: n.comments,
    coverUrl: n.coverUrl,
    descSnippet: n.descSnippet,
    engagementScore: n.engagementScore,
    topComments: idx < maxTop ? n.topComments.slice(0, 20) : [],
  }));
  return {
    ok: true,
    source: 'local_knowledge_corpus',
    xhsUserId: String(corpus.profile?.userId || ''),
    notes,
    error: '',
  };
}

function toViralItem(note, sourceKind, sourceQuery, extra = {}) {
  return {
    sourceKind,
    sourceQuery: String(sourceQuery || '').trim(),
    xhsNoteId: note.noteId,
    noteUrl: `https://www.xiaohongshu.com/explore/${note.noteId}`,
    authorNickname: note.authorNickname || '',
    title: String(note.title || '').slice(0, 80),
    descSnippet: String(note.descSnippet || '').slice(0, 220),
    coverUrl: note.coverUrl || '',
    noteType: note.type === 'video' ? 'video' : 'normal',
    createTime: Number(note.createTime || 0),
    timeDesc: String(note.timeDesc || '').trim(),
    metrics: {
      likes: Number(note.likes || 0),
      collected: Number(note.collected || 0),
      comments: Number(note.comments || 0),
    },
    ...extra,
  };
}

export function getLocalBenchmarkTopNotes(benchmarkAccount, limit = 12, options = {}) {
  const corpus = findLocalCorpusForCreator({
    xhsUserId: benchmarkAccount?.xhsUserId,
    rawInput: benchmarkAccount?.rawInput,
    nickname: benchmarkAccount?.nickname,
  });
  if (!corpus || corpus.notes.length === 0) return null;
  const maxItems = Math.max(1, Math.min(15, Number(limit) || 12));
  const days = Math.max(1, Math.min(90, Number(options?.days) || 30));
  const cutoffSec = Math.floor(Date.now() / 1000) - days * 86400;
  const query = benchmarkAccount?.nickname || benchmarkAccount?.rawInput || corpus.profile?.nickname;

  const sortedByRecent = [...corpus.notes].sort((a, b) => {
    const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
    if (dt !== 0) return dt;
    return b.likes + b.collected - (a.likes + a.collected);
  });
  const recent30 = sortedByRecent.filter((n) => Number(n.createTime || 0) >= cutoffSec);
  const picked =
    recent30.length >= Math.min(maxItems, 4)
      ? recent30.slice(0, maxItems)
      : [
          ...recent30,
          ...sortedByRecent.filter((n) => Number(n.createTime || 0) < cutoffSec),
        ].slice(0, maxItems);

  const items = picked.map((n) =>
    toViralItem(n, 'benchmark_account', query, {
      inRecent30Days: Boolean(Number(n.createTime || 0) >= cutoffSec),
    })
  );
  return {
    ok: true,
    source: 'local_knowledge_corpus',
    xhsUserId: String(corpus.profile?.userId || ''),
    items,
  };
}

export function searchLocalCorpusByKeyword(keyword, limit = 10, options = {}) {
  const cleanKw = String(keyword || '').replace(/^#/, '').trim();
  if (!cleanKw) return { ok: false, source: 'local_knowledge_corpus', items: [] };
  const lower = cleanKw.toLowerCase();
  const noteTypeFilter = options?.noteTypeFilter === 'video' ? 'video' : 'all';
  const segments =
    cleanKw.length >= 4
      ? [cleanKw.slice(0, 2).toLowerCase(), cleanKw.slice(-2).toLowerCase()]
      : [];

  const index = loadLocalCorpusIndex();
  const scored = [];
  for (const rec of index.records) {
    for (const note of rec.notes) {
      if (noteTypeFilter === 'video' && note.type !== 'video') continue;
      const hay = `${note.title} ${note.fullDesc} ${(note.tags || []).join(' ')} ${note.authorNickname}`.toLowerCase();
      let matchScore = 0;
      if (hay.includes(lower)) {
        matchScore = 10;
      } else if (segments.length > 0) {
        for (const seg of segments) {
          if (seg.length >= 2 && hay.includes(seg)) matchScore += 3;
        }
      }
      if (matchScore > 0) {
        scored.push({ note, matchScore });
      }
    }
  }
  scored.sort((a, b) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    return b.note.likes + b.note.collected - (a.note.likes + a.note.collected);
  });
  const maxItems = Math.max(1, Math.min(20, Number(limit) || 10));
  const exactMatchCount = scored.filter((x) => x.matchScore >= 10).length;
  return {
    ok: true,
    source: 'local_knowledge_corpus',
    exactMatchCount,
    items: scored.slice(0, maxItems).map((x) => toViralItem(x.note, 'keyword', cleanKw)),
  };
}

export function getLocalCreatorRecentNotesWithComments(creator, { days = 30 } = {}) {
  const corpus = findLocalCorpusForCreator({
    xhsUserId: creator?.xhsDiagnosis?.xhsUserId,
    xhsAccountId: creator?.xhsAccountId,
    xhsHandle: creator?.xhsHandle,
    name: creator?.name,
  });
  if (!corpus || corpus.notes.length === 0) return null;
  const safeDays = Math.max(1, Math.min(90, Number(days) || 30));
  const cutoffSec = Math.floor(Date.now() / 1000) - safeDays * 86400;
  const sorted = [...corpus.notes].sort((a, b) => {
    const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
    if (dt !== 0) return dt;
    return b.engagementScore - a.engagementScore;
  });
  const notes = sorted.map((n) => ({
    noteId: n.noteId,
    title: n.title,
    type: n.type === 'video' ? 'video' : 'normal',
    likes: Number(n.likes || 0),
    collected: Number(n.collected || 0),
    comments: Number(n.comments || 0),
    coverUrl: n.coverUrl || '',
    images: Array.isArray(n.images) && n.images.length > 0 ? n.images : n.coverUrl ? [n.coverUrl] : [],
    descSnippet: n.descSnippet || '',
    fullDesc: n.fullDesc || n.descSnippet || '',
    tags: Array.isArray(n.tags) ? n.tags : [],
    noteUrl: n.noteUrl || `https://www.xiaohongshu.com/explore/${n.noteId}`,
    ipLocation: n.ipLocation || '',
    createTime: Number(n.createTime || 0),
    timeDesc: String(n.timeDesc || '').trim(),
    inLast30Days: Boolean(Number(n.createTime || 0) >= cutoffSec),
    topComments: Array.isArray(n.topComments) ? n.topComments.slice(0, 15) : [],
  }));
  return {
    ok: true,
    source: 'local_knowledge_corpus',
    xhsUserId: String(corpus.profile?.userId || ''),
    notes,
  };
}

export function findLocalNoteById(noteId) {
  const cleanId = String(noteId || '').trim();
  if (!cleanId) return null;
  const index = loadLocalCorpusIndex();
  const hit = index.byNoteId.get(cleanId);
  if (!hit) return null;
  return {
    item: toViralItem(hit.note, 'manual_url', hit.note.noteId),
    topComments: hit.note.topComments || [],
    note: hit.note,
    corpus: hit.corpus,
  };
}
