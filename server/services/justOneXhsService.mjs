import { callChatCompletion, extractJsonObject } from './llmService.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import {
  getCreatorMaterialPoolStats,
  maybeGenerateNextPostFromMaterialPool,
} from '../microTaskEngine.mjs';
import {
  findLocalCorpusForCreator,
  findLocalNoteById,
  getLocalBenchmarkTopNotes,
  getLocalCreatorNotesWithTopComments,
  getLocalCreatorRecentNotesWithComments,
  searchLocalCorpusByKeyword,
} from './localCorpusService.mjs';

const ACCOUNT_DECISION_LABELS = {
  upgrade_existing: '保留老号，升级人设与选题聚焦度',
  pivot_existing: '保留老号，清理简介并平稳转向新定位',
  recommend_new: '老号历史标签偏杂，建议同步筹备垂直新号',
};

function isJustOneSuccess(payload) {
  if (!payload || typeof payload !== 'object') return false;
  return payload.code === 0 || payload.code === '0' || payload.code === 200;
}

async function callJustOneGet(baseUrl, token, apiPath, params = {}, timeoutMs = 20_000) {
  const cleanBase = String(baseUrl || 'https://api.justoneapi.com').replace(/\/+$/, '');
  const usp = new URLSearchParams();
  usp.set('token', token);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      usp.set(k, String(v).trim());
    }
  }
  const url = `${cleanBase}${apiPath}?${usp.toString()}`;
  const resp = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/json' },
  });
  const text = await resp.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`JustOneAPI 返回非 JSON 响应 (${resp.status})`);
  }
  if (!isJustOneSuccess(json)) {
    const code = json?.code ?? resp.status;
    const msg = json?.message || json?.msg || '未知业务错误';
    const err = new Error(`JustOneAPI (${code}): ${msg}`);
    err.apiCode = code;
    throw err;
  }
  return json.data;
}

export function cleanXhsAccountInput(raw) {
  const flat = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!flat) return '';

  const xhsShort = flat.match(/https?:\/\/xhslink\.com\/[A-Za-z0-9/_-]+/i);
  if (xhsShort) return xhsShort[0].replace(/[，,。)）】\]>]+$/, '');

  const xhsFull = flat.match(
    /https?:\/\/(?:www\.)?xiaohongshu\.com\/(?:user\/profile|explore|discovery\/item)\/[A-Za-z0-9_-]+(?:\?[^\s"'<>]*)?/i
  );
  if (xhsFull) return xhsFull[0].replace(/[，,。)）】\]>]+$/, '');

  const bareShort = flat.match(/(?:^|\s)(xhslink\.com\/[A-Za-z0-9/_-]+)/i);
  if (bareShort) return `https://${bareShort[1].replace(/[，,。)）】\]>]+$/, '')}`;

  const labeledId = flat.match(/小红书号\s*[:：]?\s*([A-Za-z0-9_.-]{4,32})/i);
  if (labeledId) return labeledId[1].trim();

  return flat
    .replace(/^小红书号\s*[:：]?\s*/i, '')
    .replace(/^[「"'\[]+|[」"'\]，,。]+$/g, '')
    .trim();
}

function cleanUserInput(raw) {
  return cleanXhsAccountInput(raw);
}

function extractFirstUrl(text, pattern) {
  const m = String(text || '').match(pattern);
  return m ? m[0].replace(/[，,。)）】\]>]+$/, '') : '';
}

function extractProfileIdFromText(text) {
  const m = String(text || '').match(/\/user\/profile\/([0-9a-fA-F]{24,29})/);
  if (m) return m[1];
  const bare = String(text || '').trim();
  if (/^[0-9a-fA-F]{24}$/.test(bare)) return bare;
  return '';
}

function extractNoteIdFromText(text) {
  const m = String(text || '').match(/\/(?:discovery\/item|explore)\/([0-9a-fA-F]{24})/);
  return m ? m[1] : '';
}

function normalizeCacheKey(raw) {
  const cleaned = cleanUserInput(raw || '');
  if (!cleaned) return '';
  const profileId = extractProfileIdFromText(cleaned);
  if (profileId) return profileId.toLowerCase();
  return cleaned.replace(/^@+/, '').trim().toLowerCase();
}

function normalizeNickKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[\s_()（）【】[\]·•|｜:：,，/\\-]+/g, '');
}

function isExplicitAccountKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (/https?:\/\//i.test(s) || /xhslink\.com/i.test(s)) return true;
  if (/^[0-9a-fA-F]{24,29}$/.test(s)) return true;
  if (/^[A-Za-z0-9_.-]{4,32}$/.test(s)) return true;
  return false;
}

function extractCandidateKeys({
  rawInput = '',
  xhsUserId = '',
  xhsAccountId = '',
  redId = '',
  xhsHandle = '',
  name = '',
  nickname = '',
  rawInputs = [],
} = {}) {
  const strictKeys = new Set();
  const addStrict = (val) => {
    const s = String(val || '').trim();
    if (!s) return;
    const cleaned = cleanUserInput(s);
    if (cleaned) {
      strictKeys.add(cleaned.replace(/^@+/, '').trim().toLowerCase());
      const pid = extractProfileIdFromText(cleaned);
      if (pid) strictKeys.add(pid.toLowerCase());
    }
    strictKeys.add(s.replace(/^@+/, '').trim().toLowerCase());
  };
  addStrict(rawInput);
  addStrict(xhsUserId);
  addStrict(xhsAccountId);
  addStrict(redId);
  for (const r of Array.isArray(rawInputs) ? rawInputs : []) addStrict(r);

  const nickKeys = new Set();
  const addNick = (val) => {
    const nk = normalizeNickKey(val);
    if (nk && nk.length >= 2) nickKeys.add(nk);
  };
  addNick(xhsHandle);
  addNick(name);
  addNick(nickname);

  const hasExplicitAccountId = Boolean(
    isExplicitAccountKey(rawInput) ||
      isExplicitAccountKey(xhsUserId) ||
      isExplicitAccountKey(xhsAccountId) ||
      isExplicitAccountKey(redId)
  );
  return { strictKeys, nickKeys, hasExplicitAccountId };
}

function hasOverlap(setA, setB) {
  for (const v of setA) {
    if (setB.has(v)) return true;
  }
  return false;
}

function hasConflictingExplicitId(query, entry) {
  const qUid = normalizeCacheKey(query.xhsUserId);
  const eUid = normalizeCacheKey(entry.xhsUserId);
  if (qUid && eUid && qUid !== eUid) return true;
  const qRed = normalizeCacheKey(query.redId || (isExplicitAccountKey(query.xhsAccountId) ? query.xhsAccountId : ''));
  const eRed = normalizeCacheKey(entry.redId || entry.profileSnapshot?.redId || '');
  if (qRed && eRed && qRed !== eRed && !/https?:\/\//i.test(qRed)) return true;
  return false;
}

function buildLocalCorpusCacheHit(localCorpus, fallbackInput = '') {
  const p = localCorpus.profile || {};
  const followersNum = Number(p.fans || 0);
  const likedNum = Number(p.liked || 0);
  const collectedNum = Number(p.collected || 0);
  const profileSnapshot = {
    nickname: String(p.nickname || '').trim(),
    redId: String(p.redId || p.slug || fallbackInput).trim(),
    bio: String(p.bio || '').trim(),
    avatarUrl: String(p.avatarUrl || '').trim(),
    followersText: followersNum > 0 ? String(followersNum) : '',
    likedCount: likedNum,
    collectedCount: collectedNum,
    likedCollectedText: likedNum + collectedNum > 0 ? `${likedNum + collectedNum}` : '',
    ipLocation: String(p.ipLocation || '').trim(),
  };
  const recentNotesSample = [...(localCorpus.notes || [])]
    .sort((a, b) => b.engagementScore - a.engagementScore)
    .slice(0, 15)
    .map((n) => ({
      noteId: n.noteId,
      title: n.title,
      type: n.type,
      likes: n.likes,
      collected: n.collected,
      comments: n.comments,
      coverUrl: n.coverUrl,
      descSnippet: n.descSnippet,
      topComments: Array.isArray(n.topComments) ? n.topComments.slice(0, 20) : [],
    }));
  return {
    hit: true,
    source: 'local_knowledge_corpus',
    xhsUserId: String(p.userId || '').trim(),
    profileSnapshot,
    recentNotesSample,
    cachedAt: getBeijingNow().label,
  };
}

export function saveCachedXhsAccount(
  db,
  {
    rawInput = '',
    xhsUserId = '',
    profileSnapshot = null,
    recentNotesSample = [],
    source = 'justoneapi',
    fetchedAt = '',
  } = {}
) {
  if (!db || !Array.isArray(recentNotesSample) || recentNotesSample.length === 0) return null;
  db.xhsAccountCache = db.xhsAccountCache && typeof db.xhsAccountCache === 'object' ? db.xhsAccountCache : {};
  const cleanedRaw = cleanUserInput(rawInput || '');
  const uid = String(xhsUserId || '').trim();
  const redId = String(profileSnapshot?.redId || '').trim();
  const canonicalKey =
    normalizeCacheKey(uid) || normalizeCacheKey(redId) || normalizeCacheKey(cleanedRaw);
  if (!canonicalKey) return null;

  const existing = db.xhsAccountCache[canonicalKey] || null;
  const rawSet = new Set(Array.isArray(existing?.rawInputs) ? existing.rawInputs : []);
  if (cleanedRaw) rawSet.add(cleanedRaw);
  if (rawInput && String(rawInput).trim()) rawSet.add(String(rawInput).trim());
  if (redId) rawSet.add(redId);
  if (uid) rawSet.add(uid);
  const rawInputs = [...rawSet].filter(Boolean).slice(0, 12);

  // Preserve previously cached topComments per noteId when refreshing
  const prevCommentsByNoteId = new Map();
  for (const prevNote of existing?.recentNotesSample || []) {
    if (prevNote?.noteId && Array.isArray(prevNote.topComments) && prevNote.topComments.length > 0) {
      prevCommentsByNoteId.set(String(prevNote.noteId), prevNote.topComments);
    }
  }
  const mergedNotes = recentNotesSample.slice(0, 15).map((n) => {
    const nid = String(n?.noteId || '').trim();
    const existingCmts =
      Array.isArray(n?.topComments) && n.topComments.length > 0
        ? n.topComments
        : prevCommentsByNoteId.get(nid) || [];
    return {
      ...n,
      ...(existingCmts.length > 0 ? { topComments: existingCmts.slice(0, 20) } : {}),
    };
  });

  const entry = {
    key: canonicalKey,
    source: source || existing?.source || 'justoneapi',
    xhsUserId: uid || existing?.xhsUserId || '',
    redId: redId || existing?.redId || '',
    rawInputs,
    profileSnapshot: profileSnapshot || existing?.profileSnapshot || null,
    recentNotesSample: mergedNotes,
    cachedAt: fetchedAt || getBeijingNow().label,
  };
  db.xhsAccountCache[canonicalKey] = entry;
  return entry;
}

export function findCachedXhsAccount({
  rawInput = '',
  xhsUserId = '',
  creator = null,
  db = null,
  includeDynamicCache = true,
} = {}) {
  const cleaned = cleanUserInput(rawInput || creator?.xhsAccountId || '');
  // Tier 1: Static knowledge corpus (always checked, zero network quota)
  const localCorpus = findLocalCorpusForCreator({
    xhsUserId: xhsUserId || creator?.xhsDiagnosis?.xhsUserId,
    rawInput: cleaned,
    xhsAccountId: creator?.xhsAccountId,
    xhsHandle: creator?.xhsHandle,
    name: creator?.name,
  });
  if (localCorpus && Array.isArray(localCorpus.notes) && localCorpus.notes.length > 0) {
    return buildLocalCorpusCacheHit(localCorpus, cleaned);
  }
  if (!includeDynamicCache) return { hit: false };

  const queryMeta = {
    rawInput: cleaned,
    xhsUserId: String(xhsUserId || '').trim(),
    xhsAccountId: String(creator?.xhsAccountId || '').trim(),
    redId: '',
    xhsHandle: String(creator?.xhsHandle || '').trim(),
    name: String(creator?.name || '').trim(),
  };
  const qKeys = extractCandidateKeys(queryMeta);

  // Tier 2a: Check creator's own completed diagnosis if keys match
  const ownDiag = creator?.xhsDiagnosis;
  if (
    ownDiag &&
    ownDiag.status === 'completed' &&
    Array.isArray(ownDiag.recentNotesSample) &&
    ownDiag.recentNotesSample.length > 0
  ) {
    const ownKeys = extractCandidateKeys({
      rawInput: ownDiag.rawInput,
      xhsUserId: ownDiag.xhsUserId,
      redId: ownDiag.profileSnapshot?.redId,
      nickname: ownDiag.profileSnapshot?.nickname,
    });
    const matchesOwn =
      !cleaned ||
      hasOverlap(qKeys.strictKeys, ownKeys.strictKeys) ||
      (!qKeys.hasExplicitAccountId && hasOverlap(qKeys.nickKeys, ownKeys.nickKeys));
    if (matchesOwn) {
      return {
        hit: true,
        source: ownDiag.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
        xhsUserId: String(ownDiag.xhsUserId || '').trim(),
        profileSnapshot: ownDiag.profileSnapshot || null,
        recentNotesSample: ownDiag.recentNotesSample,
        cachedAt: ownDiag.fetchedAt || getBeijingNow().label,
      };
    }
  }

  // Tier 2b: Check db.xhsAccountCache
  const cacheEntries = Object.values(db?.xhsAccountCache || {}).filter(
    (e) => e && Array.isArray(e.recentNotesSample) && e.recentNotesSample.length > 0
  );
  // First pass: strict ID / URL / redId / rawInputs match
  for (const e of cacheEntries) {
    const eKeys = extractCandidateKeys({
      xhsUserId: e.xhsUserId,
      redId: e.redId || e.profileSnapshot?.redId,
      nickname: e.profileSnapshot?.nickname,
      rawInputs: e.rawInputs,
    });
    if (qKeys.strictKeys.size > 0 && hasOverlap(qKeys.strictKeys, eKeys.strictKeys)) {
      return {
        hit: true,
        source: e.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
        xhsUserId: String(e.xhsUserId || '').trim(),
        profileSnapshot: e.profileSnapshot || null,
        recentNotesSample: e.recentNotesSample,
        cachedAt: e.cachedAt || getBeijingNow().label,
        cacheEntry: e,
      };
    }
  }
  // Second pass: nickname match only when no conflicting explicit account IDs
  if (qKeys.nickKeys.size > 0 && !qKeys.hasExplicitAccountId) {
    for (const e of cacheEntries) {
      if (hasConflictingExplicitId(queryMeta, e)) continue;
      const eKeys = extractCandidateKeys({
        xhsUserId: e.xhsUserId,
        redId: e.redId || e.profileSnapshot?.redId,
        nickname: e.profileSnapshot?.nickname,
        rawInputs: e.rawInputs,
      });
      if (hasOverlap(qKeys.nickKeys, eKeys.nickKeys)) {
        return {
          hit: true,
          source: e.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
          xhsUserId: String(e.xhsUserId || '').trim(),
          profileSnapshot: e.profileSnapshot || null,
          recentNotesSample: e.recentNotesSample,
          cachedAt: e.cachedAt || getBeijingNow().label,
          cacheEntry: e,
        };
      }
    }
  }

  // Tier 2c: Scan existing db.creators for completed diagnoses with notes
  const otherCreators = (db?.creators || []).filter(
    (c) =>
      c &&
      c.xhsDiagnosis?.status === 'completed' &&
      Array.isArray(c.xhsDiagnosis.recentNotesSample) &&
      c.xhsDiagnosis.recentNotesSample.length > 0
  );
  for (const c of otherCreators) {
    const d = c.xhsDiagnosis;
    const cKeys = extractCandidateKeys({
      rawInput: d.rawInput,
      xhsUserId: d.xhsUserId,
      xhsAccountId: c.xhsAccountId,
      redId: d.profileSnapshot?.redId,
      xhsHandle: c.xhsHandle,
      name: c.name,
      nickname: d.profileSnapshot?.nickname,
    });
    if (qKeys.strictKeys.size > 0 && hasOverlap(qKeys.strictKeys, cKeys.strictKeys)) {
      return {
        hit: true,
        source: d.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
        xhsUserId: String(d.xhsUserId || '').trim(),
        profileSnapshot: d.profileSnapshot || null,
        recentNotesSample: d.recentNotesSample,
        cachedAt: d.fetchedAt || getBeijingNow().label,
      };
    }
  }
  if (qKeys.nickKeys.size > 0 && !qKeys.hasExplicitAccountId) {
    for (const c of otherCreators) {
      const d = c.xhsDiagnosis;
      if (hasConflictingExplicitId(queryMeta, { xhsUserId: d.xhsUserId, redId: d.profileSnapshot?.redId, profileSnapshot: d.profileSnapshot })) {
        continue;
      }
      const cKeys = extractCandidateKeys({
        rawInput: d.rawInput,
        xhsUserId: d.xhsUserId,
        xhsAccountId: c.xhsAccountId,
        redId: d.profileSnapshot?.redId,
        xhsHandle: c.xhsHandle,
        name: c.name,
        nickname: d.profileSnapshot?.nickname,
      });
      if (hasOverlap(qKeys.nickKeys, cKeys.nickKeys)) {
        return {
          hit: true,
          source: d.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
          xhsUserId: String(d.xhsUserId || '').trim(),
          profileSnapshot: d.profileSnapshot || null,
          recentNotesSample: d.recentNotesSample,
          cachedAt: d.fetchedAt || getBeijingNow().label,
        };
      }
    }
  }

  return { hit: false };
}

export function buildDiagnosisFromCachedAccount({ cached, rawInput = '', creator = null } = {}) {
  const fetchedAt = getBeijingNow().label;
  const cleaned = cleanUserInput(rawInput || creator?.xhsAccountId || '');
  const profileSnapshot = cached?.profileSnapshot || {
    nickname: String(creator?.name || '').trim(),
    redId: cleaned,
    bio: '',
    avatarUrl: '',
    followersText: '',
    likedCount: 0,
    collectedCount: 0,
    ipLocation: '',
  };
  const recentNotesSample = Array.isArray(cached?.recentNotesSample)
    ? cached.recentNotesSample.slice(0, 15).map((n) => ({
        noteId: String(n.noteId || '').trim(),
        title: String(n.title || '（无标题日常笔记）').trim(),
        type: n.type === 'video' ? 'video' : 'normal',
        likes: Number(n.likes || 0),
        collected: Number(n.collected || 0),
        comments: Number(n.comments || 0),
        coverUrl: String(n.coverUrl || '').trim(),
        descSnippet: String(n.descSnippet || '').trim(),
      }))
    : [];
  const det = buildDeterministicDiagnosis({
    profileSnapshot,
    recentNotesSample,
    onboardingProfile: creator?.onboardingProfile,
  });
  return {
    status: 'completed',
    source: cached?.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
    fetchedAt: cached?.cachedAt || fetchedAt,
    rawInput: cleaned,
    xhsUserId: String(cached?.xhsUserId || '').trim(),
    ...det,
    profileSnapshot,
    recentNotesSample,
  };
}

function normalizeNumber(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const s = String(val || '').trim();
  if (!s) return 0;
  const wan = s.match(/([\d.]+)\s*[万wW]/);
  if (wan) return Math.round(Number(wan[1]) * 10000);
  const num = Number(s.replace(/[^\d.]/g, ''));
  return Number.isFinite(num) ? Math.round(num) : 0;
}

function normalizeNoteItem(n) {
  if (!n || typeof n !== 'object') return null;
  const noteId = String(n.id || n.note_id || n.noteId || n.cursor || '').trim();
  const title = String(
    n.title || n.display_title || n.name || String(n.desc || '').slice(0, 32) || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  const likes = normalizeNumber(
    n.likes ?? n.liked_count ?? n.interact_info?.liked_count ?? n.like_count ?? 0
  );
  const collected = normalizeNumber(
    n.collected_count ?? n.interact_info?.collected_count ?? n.collect_count ?? 0
  );
  const comments = normalizeNumber(
    n.comments_count ?? n.comment_count ?? n.interact_info?.comment_count ?? 0
  );
  const coverUrl = String(
    n.images_list?.[0]?.url ||
      n.images_list?.[0]?.url_size_large ||
      n.cover?.url_default ||
      n.cover?.url ||
      n.image_list?.[0]?.url ||
      ''
  ).trim();
  const type =
    n.type === 'video' || n.is_video || Boolean(n.video_info_v2) ? 'video' : 'normal';
  const rawTime = Number(n.createTime ?? n.create_time ?? n.time ?? 0);
  const createTime =
    Number.isFinite(rawTime) && rawTime > 0
      ? rawTime > 1e12
        ? Math.floor(rawTime / 1000)
        : Math.floor(rawTime)
      : 0;
  const timeDesc = String(n.timeDesc || n.time_desc || '').trim();
  return {
    noteId,
    title: title || '（无标题日常笔记）',
    type,
    likes,
    collected,
    comments,
    coverUrl,
    descSnippet: String(n.desc || n.descSnippet || '').replace(/\s+/g, ' ').trim().slice(0, 140),
    createTime,
    timeDesc,
    ...(Array.isArray(n.topComments) ? { topComments: n.topComments } : {}),
  };
}

function buildDeterministicDiagnosis({ profileSnapshot, recentNotesSample, onboardingProfile }) {
  const notes = Array.isArray(recentNotesSample) ? recentNotesSample : [];
  const count = notes.length;
  const totalLikes = notes.reduce((s, n) => s + Number(n.likes || 0), 0);
  const totalCollected = notes.reduce((s, n) => s + Number(n.collected || 0), 0);
  const totalComments = notes.reduce((s, n) => s + Number(n.comments || 0), 0);
  const avgLikes = count > 0 ? Math.round(totalLikes / count) : 0;
  const avgCollected = count > 0 ? Math.round(totalCollected / count) : 0;
  const avgComments = count > 0 ? Math.round(totalComments / count) : 0;
  const imageCount = notes.filter((n) => n.type !== 'video').length;
  const imageNoteRatio = count > 0 ? Math.round((imageCount / count) * 100) : 100;

  const bio = String(profileSnapshot?.bio || '').trim();
  const nickname = String(profileSnapshot?.nickname || '').trim();
  const job = String(onboardingProfile?.occupationDetail || '').trim();

  const weaknesses = [];
  const improvementSuggestions = [];

  if (!bio || bio.length < 16) {
    weaknesses.push('主页简介过于简略或留白，新访客 3 秒内看不清你是做什么的、关注你能得到什么');
    improvementSuggestions.push(
      `用 4 行高转化简介写清「${job || '本职专业身份'} + 日常分享主题 + 真实人设亮点 + 互动钩子」`
    );
  }
  if (count === 0) {
    weaknesses.push('主页暂未抓取到公开历史笔记，属于近似空白的沉睡老号，尚未建立领域标签');
    improvementSuggestions.push('无需从零换号，直接按定制四件套改好昵称与简介，连续发 7 篇垂直笔记即可快速打标');
  } else {
    const shortTitleCount = notes.filter((n) => [...String(n.title || '')].length < 8).length;
    if (shortTitleCount >= Math.ceil(count * 0.45)) {
      weaknesses.push('过往不少笔记标题偏随性或像朋友圈日记，缺少搜索关键词与痛点钩子，自然流难以点开');
      improvementSuggestions.push('每篇笔记严格控制在 20 字内「人群/痛点 + 反差结果」标题，直接贴合小红书搜索流量');
    }
    if (avgLikes < 30 && avgCollected < 15) {
      weaknesses.push(`近期 ${count} 篇笔记均值赞藏偏低（均赞 ${avgLikes} / 均藏 ${avgCollected}），内容偏记录日常、缺少可收藏的干货或避坑结论`);
      improvementSuggestions.push('把「纯随手记」升级为「原相机实拍 + 1 句大实话避坑/选型结论」，显著拉高收藏率与长尾推荐');
    } else if (avgCollected < avgLikes * 0.35) {
      weaknesses.push('点赞高于收藏较多，说明画面或情绪有共鸣，但信息密度和实用清单感还不够强');
      improvementSuggestions.push('在图 2–图 4 加入极简大字结论卡和适用/劝退人群总结，把路过点赞转化为高意向收藏与私信');
    }
    if (imageNoteRatio < 45) {
      weaknesses.push('历史内容以视频为主，制作成本偏高，容易断更且不易批量保持稳定日更节奏');
      improvementSuggestions.push('切入「每日 3 分钟图文 4 图流」，用原相机实拍 + AI 整理文字即可稳定日更，跑出流量后再叠加爆款视频');
    }
  }

  if (weaknesses.length < 2) {
    weaknesses.push('内容方向和职业专业度尚未完全绑定，容易流于泛生活分享，难以形成高意向咨询与商业变现');
  }
  if (improvementSuggestions.length < 3) {
    improvementSuggestions.push(
      `紧扣「${job || onboardingProfile?.occupationCategory || '核心专长'}」建立 3 大固定栏目，坚持 14 天集中投喂让系统锁定精准人群`
    );
  }
  if (improvementSuggestions.length < 3) {
    improvementSuggestions.push('保留真人实拍的原生信任感，去掉广告套话，每篇只讲透 1 个小切口并引导评论区提问');
  }

  const followersNum = normalizeNumber(profileSnapshot?.followersText || profileSnapshot?.followers);
  let accountDecision = 'upgrade_existing';
  if (count >= 8 && avgLikes < 8 && followersNum < 200) {
    accountDecision = 'pivot_existing';
  }

  const pastStyleSummary =
    count > 0
      ? `老阿姨把你近期 ${count} 篇公开笔记都翻了一遍（图文占比 ${imageNoteRatio}%，均赞 ${avgLikes}、均藏 ${avgCollected}）。说句实在话：${
          avgLikes >= 50
            ? '你这号底子真不错，已经有路人愿意停下来点红心了，亏就亏在内容还不够聚焦变现切口，流量漏掉了大半。'
            : '内容目前还停留在「随手发朋友圈」阶段，小红书算法根本猜不透该把你推给哪拨花钱买单的人。'
        }${bio ? `另外你现在简介写的是「${bio.slice(0, 42)}」，新访客点进来 3 秒内还看不出为什么要关注你。` : '另外简介区几乎空白，白白浪费了主页最值钱的黄金广告位。'}`
      : `老阿姨刚把你主页看了一圈：目前公开笔记还很少，反而是好事——没有被乱七八糟的杂标签拖垮权重，只要前 7 篇按我的路子发，起量速度比老杂号快一倍。`;

  let overallScore = 72;
  if (count === 0) overallScore = 76;
  else {
    overallScore = Math.min(
      88,
      Math.max(
        62,
        66 +
          (avgLikes >= 50 ? 10 : avgLikes >= 15 ? 5 : 0) +
          (avgCollected >= 30 ? 8 : avgCollected >= 10 ? 4 : 0) +
          (bio.length >= 16 ? 4 : 0)
      )
    );
  }

  const headlineVerdict =
    count === 0
      ? `白纸底子最省心！按老阿姨这套「${job || '行家大实话'}」切口起号，少走半年弯路`
      : avgLikes >= 50
        ? `底子很稳的潜力股！只差把「随手分享」拧成「高变现垂类人设」，商单很快就能来`
        : `别灰心，你不是没网感——只是太老实把小红书当朋友圈发了，老阿姨帮你把开关拧开`;

  return {
    auntieTitle: '在小红书摸爬滚打 8 年的操盘老阿姨 · 账号把脉报表',
    overallScore,
    scoreAvailable: true,
    headlineVerdict,
    metrics: {
      sampledNotesCount: count,
      avgLikes,
      avgCollected,
      avgComments,
      imageNoteRatio,
    },
    pastStyleSummary,
    weaknesses: weaknesses.slice(0, 4),
    improvementSuggestions: improvementSuggestions.slice(0, 3),
    accountDecision,
    accountDecisionLabel: ACCOUNT_DECISION_LABELS[accountDecision],
  };
}

export function buildZeroStartPotentialDiagnosis(creator) {
  const fetchedAt = getBeijingNow().label;
  const profile = creator?.onboardingProfile || {};
  const category = profile.occupationCategory || '其他行业';
  const job = String(profile.occupationDetail || creator?.roleTitle || '一线从业者').trim();
  const strengths = Array.isArray(profile.strengths) ? profile.strengths : [];
  const boundaries = profile.boundaries || {};
  const topStrength =
    strengths.find((s) => !s.includes('暂时说不上来')) || '真实一线经验与大白话信任感';

  const boundaryNote = boundaries.canShowFace
    ? '你愿意真人出镜，在小红书天然比纯搬运号信任度高一截'
    : '你不露脸反而省心，老阿姨带过十几个「第一视角手部/桌面特写 + 大字干货」万粉号，照样接商单接到手软';

  return {
    status: 'completed',
    source: 'zero_start_eval',
    fetchedAt,
    rawInput: '',
    xhsUserId: '',
    auntieTitle: '在小红书摸爬滚打 8 年的操盘老阿姨 · 0 起号底牌把脉',
    overallScore: 81,
    scoreAvailable: true,
    headlineVerdict: `没老号反而偷着乐吧！白纸一张切入「${job}」赛道，比老杂号起量快一倍`,
    profileSnapshot: null,
    recentNotesSample: [],
    metrics: null,
    pastStyleSummary: `老阿姨带出过 30+ 从零做到万粉变现的小红书号，刚把你的底牌过了一遍：你本身就是干「${job}」（${category}）的，自带外行抄不走的「${topStrength}」，而且${boundaryNote}。现在千万别急着自己瞎注册乱发，先把定位和四件套按我的路子定死再开号！`,
    weaknesses: [
      '90% 新手最大的坑：一上来没定好定位就随便起网名、乱发生活照，导致系统把你打成「泛日常低价值标签」，后面发啥都没流量',
      '很多专业人士容易犯的错：一写东西就端着讲专业术语，小红书姐妹根本划走不看，必须翻译成「省钱避坑大实话」',
      '单打独斗最容易断更：自己想选题、写文案、做图动辄 2 小时，坚持不到第 5 篇就放弃了',
    ],
    improvementSuggestions: [
      '先解锁下方老阿姨为你量身定制的《未来定位 + 涨粉与月收入蓝图》和开号四件套，照着抄再一次性注册新号',
      '前 7 篇严格走「反常识避坑 + 极简干货清单」路子，14 天内把精准人群标签焊死在账号上',
      '后面每天只需花 3 分钟按你的拍摄底线交随手素材，标题、正文、4 图排版全交给 ShowMe 包圆',
    ],
    accountDecision: 'upgrade_existing',
    accountDecisionLabel: '0 起号黄金白纸期 · 先定定位四件套再开号',
  };
}

export async function diagnoseManualXhsInput({
  rawInput = '',
  manualBio = '',
  manualNotesText = '',
  creator,
  llmConfig,
}) {
  const fetchedAt = getBeijingNow().label;
  const noteLines = String(manualNotesText || '')
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
  const recentNotesSample = noteLines.map((line, idx) => ({
    noteId: `manual-${idx + 1}`,
    title: line.slice(0, 40),
    type: 'normal',
    likes: 0,
    collected: 0,
    comments: 0,
    coverUrl: '',
    descSnippet: line.slice(0, 120),
  }));
  const profileSnapshot = {
    nickname: creator?.xhsHandle?.replace(/^@/, '') || creator?.name || '老号博主',
    redId: cleanUserInput(rawInput || creator?.xhsAccountId || ''),
    bio: String(manualBio || '').trim(),
    avatarUrl: '',
    followersText: String(creator?.xhsFollowers || ''),
    likedCount: 0,
    collectedCount: 0,
    ipLocation: '',
  };
  const base = buildDeterministicDiagnosis({
    profileSnapshot,
    recentNotesSample,
    onboardingProfile: creator?.onboardingProfile,
  });
  const llmEnhanced = await enhanceDiagnosisWithLlm({
    profileSnapshot,
    recentNotesSample,
    onboardingProfile: creator?.onboardingProfile,
    llmConfig,
  });
  const merged = llmEnhanced ? { ...base, ...llmEnhanced } : base;
  return {
    status: 'completed',
    source: 'manual_paste',
    fetchedAt,
    rawInput: cleanUserInput(rawInput || creator?.xhsAccountId || ''),
    xhsUserId: '',
    profileSnapshot,
    recentNotesSample,
    ...merged,
    accountDecisionLabel:
      ACCOUNT_DECISION_LABELS[merged.accountDecision] || ACCOUNT_DECISION_LABELS.upgrade_existing,
  };
}

async function enhanceDiagnosisWithLlm({
  profileSnapshot,
  recentNotesSample,
  onboardingProfile,
  llmConfig,
}) {
  if (
    !llmConfig?.enabled ||
    !llmConfig?.enableBlueprintLlm ||
    !(llmConfig?.geminiApiKey || llmConfig?.apiKey)
  ) {
    return null;
  }
  const notesPreview = (recentNotesSample || [])
    .slice(0, 10)
    .map(
      (n, idx) =>
        `${idx + 1}. [${n.type === 'video' ? '视频' : '图文'}] ${n.title}（赞 ${n.likes} / 藏 ${n.collected} / 评 ${n.comments}）`
    )
    .join('\n');

  const raw = await callChatCompletion(llmConfig, {
    systemPrompt:
      '你是「在小红书摸爬滚打 8 年、带出过 30+ 万粉变现号的操盘老阿姨」。说话要完全符合小红书调性：接地气、有网感、一针见血又暖心、委婉透出自己极其专业懂流量，绝对不要说官话套话。请严格只输出一个 JSON 对象，不要包含 markdown 或多余说明。字段：headlineVerdict (string, 25-42字老阿姨金句点评), pastStyleSummary (string, 70-120字现状大实话分析), weaknesses (string[], 3条具体扎心卡点), improvementSuggestions (string[], 3条实操改善建议), accountDecision ("upgrade_existing"|"pivot_existing"|"recommend_new")。',
    userPrompt: `博主现实职业：${onboardingProfile?.occupationCategory || ''} - ${onboardingProfile?.occupationDetail || ''}
博主自选亮点：${(onboardingProfile?.strengths || []).join('、') || '暂无'}
拍摄底线：露脸=${onboardingProfile?.boundaries?.canShowFace ? '可' : '不可'}，出声=${onboardingProfile?.boundaries?.canRecordVoice ? '可' : '不可'}，拍工作现场=${onboardingProfile?.boundaries?.canShootWorkplace ? '可' : '不可'}
小红书主页资料：昵称=${profileSnapshot.nickname || '未知'}，小红书号=${profileSnapshot.redId || '未知'}，粉丝=${profileSnapshot.followersText || '未知'}，获赞=${profileSnapshot.likedCount || 0}，收藏=${profileSnapshot.collectedCount || 0}，简介=${profileSnapshot.bio || '空'}
近期公开笔记：
${notesPreview || '（暂无公开笔记）'}`,
    temperature: 0.4,
    timeoutMs: 22_000,
  });

  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed !== 'object') return null;
  const decision = ACCOUNT_DECISION_LABELS[parsed.accountDecision]
    ? parsed.accountDecision
    : 'upgrade_existing';
  return {
    ...(typeof parsed.headlineVerdict === 'string' && parsed.headlineVerdict.trim()
      ? { headlineVerdict: parsed.headlineVerdict.trim() }
      : {}),
    ...(typeof parsed.pastStyleSummary === 'string' && parsed.pastStyleSummary.trim()
      ? { pastStyleSummary: parsed.pastStyleSummary.trim() }
      : {}),
    ...(Array.isArray(parsed.weaknesses) && parsed.weaknesses.length > 0
      ? { weaknesses: parsed.weaknesses.map((s) => String(s).trim()).filter(Boolean).slice(0, 4) }
      : {}),
    ...(Array.isArray(parsed.improvementSuggestions) && parsed.improvementSuggestions.length > 0
      ? {
          improvementSuggestions: parsed.improvementSuggestions
            .map((s) => String(s).trim())
            .filter(Boolean)
            .slice(0, 4),
        }
      : {}),
    accountDecision: decision,
    accountDecisionLabel: ACCOUNT_DECISION_LABELS[decision],
  };
}

export async function fetchAndDiagnoseXhsAccount({
  rawInput,
  creator,
  db = null,
  integrationConfig,
  llmConfig,
  forceRefresh = false,
}) {
  const fetchedAt = getBeijingNow().label;
  const cleaned = cleanUserInput(rawInput || creator?.xhsAccountId || '');
  const token = String(
    integrationConfig?.justOneApiToken || process.env.JUSTONEAPI_TOKEN || ''
  ).trim();
  const baseUrl = String(
    integrationConfig?.justOneApiBaseUrl ||
      process.env.JUSTONEAPI_BASE_URL ||
      'https://api.justoneapi.com'
  ).replace(/\/+$/, '');

  const jobLabel = String(
    creator?.onboardingProfile?.occupationDetail || creator?.roleTitle || '本职赛道'
  )
    .split('·')[0]
    .trim();

  if (!cleaned) {
    return {
      status: 'not_found',
      fetchedAt,
      rawInput: '',
      xhsUserId: '',
      overallScore: 0,
      scoreAvailable: false,
      headlineVerdict: `已结合你的「${jobLabel}」专长生成起号诊断`,
      profileSnapshot: null,
      recentNotesSample: [],
      pastStyleSummary: '尚未填写小红书号或主页链接，已先根据你的职业背景与拍摄偏好为你定制起步建议。',
      weaknesses: ['暂未读取到公开主页，新访客难以在 3 秒内看清你的领域标签'],
      improvementSuggestions: ['先按定制四件套打磨昵称与 4 行简介，前 7 篇集中发布垂直实拍即可快速打标'],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }

  // Unified cache lookup: Tier 1 static knowledge corpus always; Tier 2 DB cache when !forceRefresh
  const preHit = findCachedXhsAccount({
    rawInput: cleaned,
    creator,
    db,
    includeDynamicCache: !forceRefresh,
  });
  if (preHit.hit) {
    if (db && preHit.source === 'xhs_notes_cache') {
      saveCachedXhsAccount(db, {
        rawInput: cleaned,
        xhsUserId: preHit.xhsUserId,
        profileSnapshot: preHit.profileSnapshot,
        recentNotesSample: preHit.recentNotesSample,
        source: preHit.source,
        fetchedAt: preHit.cachedAt,
      });
    }
    return buildDiagnosisFromCachedAccount({
      cached: preHit,
      rawInput: cleaned,
      creator,
    });
  }

  if (!token) {
    return {
      status: 'pending_token',
      fetchedAt,
      rawInput: cleaned,
      xhsUserId: '',
      overallScore: 0,
      scoreAvailable: false,
      headlineVerdict: `暂未读取到公开主页笔记，已先按你的「${jobLabel}」底牌生成起步诊断`,
      profileSnapshot: {
        nickname: creator?.xhsHandle?.replace(/^@/, '') || creator?.name || '',
        redId: cleaned,
        bio: '',
        avatarUrl: '',
        followersText: '',
        likedCount: 0,
        collectedCount: 0,
        ipLocation: '',
      },
      recentNotesSample: [],
      pastStyleSummary: `当前链接暂未返回公开历史动态，我们已先结合你的「${jobLabel}」背景与拍摄偏好给出专属起步方向，解锁下方蓝图即可直接按步骤起号。`,
      weaknesses: ['主页暂未读取到公开垂直笔记，新访客难以在 3 秒内识别你的领域定位'],
      improvementSuggestions: ['按定制四件套完善昵称与 4 行简介，连续发布 7 篇垂直实拍建立精准人群标签'],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }

  try {
    let xhsUserId = extractProfileIdFromText(cleaned);
    let searchHit = null;

    // 1. Resolve short share link (xhslink.com)
    const shortUrl = extractFirstUrl(cleaned, /https?:\/\/xhslink\.com\/[^\s]+/i);
    if (!xhsUserId && shortUrl) {
      const transferData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/share-url-transfer/v1', {
        shareUrl: shortUrl,
      });
      const redirectUrl = String(transferData?.redirect_url || transferData?.url || '').trim();
      xhsUserId = extractProfileIdFromText(redirectUrl);
      if (!xhsUserId) {
        const noteId = extractNoteIdFromText(redirectUrl);
        if (noteId) {
          const noteDetail = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-note-detail/v4', {
            noteId,
          }).catch(() => null);
          const author =
            noteDetail?.user ||
            noteDetail?.note_list?.[0]?.user ||
            noteDetail?.items?.[0]?.note_card?.user ||
            null;
          xhsUserId = String(author?.userid || author?.user_id || author?.id || '').trim();
        }
      }
    }

    // 2. If user pasted a direct note URL instead of a profile URL
    if (!xhsUserId) {
      const directNoteId = extractNoteIdFromText(cleaned);
      if (directNoteId) {
        const noteDetail = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-note-detail/v4', {
          noteId: directNoteId,
        }).catch(() => null);
        const author =
          noteDetail?.user ||
          noteDetail?.note_list?.[0]?.user ||
          noteDetail?.items?.[0]?.note_card?.user ||
          null;
        xhsUserId = String(author?.userid || author?.user_id || author?.id || '').trim();
      }
    }

    // 3. Search by Red ID or nickname
    if (!xhsUserId) {
      const keyword = cleaned.replace(/^@/, '').replace(/https?:\/\/\S+/g, '').trim() || cleaned;
      const searchData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-user/v2', {
        keyword,
        page: 1,
      });
      const users = Array.isArray(searchData?.users)
        ? searchData.users
        : Array.isArray(searchData?.items)
          ? searchData.items
          : [];
      const lowerKw = keyword.toLowerCase();
      searchHit =
        users.find((u) => String(u?.red_id || '').trim().toLowerCase() === lowerKw) ||
        users.find((u) => String(u?.desc || '').toLowerCase().includes(lowerKw)) ||
        users.find((u) => String(u?.name || '').trim().toLowerCase() === lowerKw) ||
        users[0] ||
        null;
      xhsUserId = String(searchHit?.id || searchHit?.userid || searchHit?.user_id || '').trim();
    }

    if (!xhsUserId) {
      return {
        status: 'not_found',
        fetchedAt,
        rawInput: cleaned,
        xhsUserId: '',
        overallScore: 0,
        scoreAvailable: false,
        headlineVerdict: `暂未检索到公开主页，已按你的「${jobLabel}」底牌生成起步诊断`,
        profileSnapshot: null,
        recentNotesSample: [],
        pastStyleSummary: `未在公开主页检索到「${cleaned}」（可能为新号或开启了隐私保护），我们已先根据你的「${jobLabel}」专长与拍摄习惯整理好起号建议。`,
        weaknesses: ['暂未读取到公开历史笔记，建议检查主页公开状态并尽快完善 4 行定位简介'],
        improvementSuggestions: ['确认小红书主页未开启隐私隐藏，或直接按下方定制四件套打磨主页并开始日更'],
        accountDecision: 'upgrade_existing',
        accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
      };
    }

    // Re-check Tier 1 & Tier 2 cache right after xhsUserId is resolved from share links
    const resolvedHit = findCachedXhsAccount({
      xhsUserId,
      rawInput: cleaned,
      db,
      includeDynamicCache: !forceRefresh,
    });
    if (resolvedHit.hit) {
      if (db && resolvedHit.source === 'xhs_notes_cache') {
        saveCachedXhsAccount(db, {
          rawInput: cleaned,
          xhsUserId: resolvedHit.xhsUserId || xhsUserId,
          profileSnapshot: resolvedHit.profileSnapshot,
          recentNotesSample: resolvedHit.recentNotesSample,
          source: resolvedHit.source,
          fetchedAt: resolvedHit.cachedAt,
        });
      }
      return buildDiagnosisFromCachedAccount({
        cached: resolvedHit,
        rawInput: cleaned,
        creator,
      });
    }

    // 4. Fetch User Profile (v3 with v4 fallback)
    let userData = null;
    try {
      userData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user/v3', {
        userId: xhsUserId,
      });
    } catch {
      userData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user/v4', {
        userId: xhsUserId,
      }).catch(() => null);
    }

    // 5. Fetch Recent Notes (v4 with v2 fallback)
    let notesData = null;
    try {
      notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v4', {
        userId: xhsUserId,
      });
    } catch {
      notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v2', {
        userId: xhsUserId,
      }).catch(() => null);
    }

    const rawNotes = Array.isArray(notesData?.notes)
      ? notesData.notes
      : Array.isArray(notesData?.data?.notes)
        ? notesData.data.notes
        : [];
    const recentNotesSample = rawNotes
      .slice(0, 15)
      .map(normalizeNoteItem)
      .filter(Boolean);

    const nickname = String(
      userData?.nickname ||
        userData?.name ||
        userData?.share_info?.title ||
        searchHit?.name ||
        creator?.name ||
        ''
    ).trim();
    const redId = String(
      userData?.red_id || searchHit?.red_id || (!/https?:\/\//i.test(cleaned) ? cleaned : '') || ''
    ).trim();
    const bio = String(
      userData?.desc ||
        userData?.user_desc_info?.desc ||
        userData?.share_info?.content ||
        ''
    ).trim();
    const avatarUrl = String(
      userData?.images || userData?.imageb || searchHit?.image || ''
    ).trim();
    const followersRaw =
      userData?.fans ?? userData?.follower_count ?? searchHit?.sub_title ?? '';
    const followersText =
      typeof followersRaw === 'number'
        ? `${followersRaw}`
        : String(followersRaw || '').replace(/^粉丝\s*/, '').trim();

    const profileSnapshot = {
      nickname,
      redId,
      bio,
      avatarUrl,
      followersText,
      likedCount: normalizeNumber(userData?.liked ?? userData?.liked_count ?? 0),
      collectedCount: normalizeNumber(userData?.collected ?? userData?.collected_count ?? 0),
      ipLocation: String(userData?.ip_location || userData?.location || '').trim(),
      officialVerify: String(userData?.red_official_verify_content || '').trim(),
    };

    const base = buildDeterministicDiagnosis({
      profileSnapshot,
      recentNotesSample,
      onboardingProfile: creator?.onboardingProfile,
    });
    const llmEnhanced = await enhanceDiagnosisWithLlm({
      profileSnapshot,
      recentNotesSample,
      onboardingProfile: creator?.onboardingProfile,
      llmConfig,
    });
    const merged = llmEnhanced ? { ...base, ...llmEnhanced } : base;

    if (db && recentNotesSample.length > 0) {
      saveCachedXhsAccount(db, {
        rawInput: cleaned,
        xhsUserId,
        profileSnapshot,
        recentNotesSample,
        source: 'justoneapi',
        fetchedAt,
      });
    }

    return {
      status: 'completed',
      source: 'justoneapi',
      fetchedAt,
      rawInput: cleaned,
      xhsUserId,
      profileSnapshot,
      recentNotesSample: recentNotesSample.slice(0, 10),
      ...merged,
      accountDecisionLabel:
        ACCOUNT_DECISION_LABELS[merged.accountDecision] || ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  } catch (err) {
    return {
      status: 'failed',
      fetchedAt,
      rawInput: cleaned,
      xhsUserId: '',
      overallScore: 0,
      scoreAvailable: false,
      headlineVerdict: `暂未读取到公开主页数据，已先按你的「${jobLabel}」底牌出诊断`,
      error: String(err?.message || '抓取异常'),
      profileSnapshot: null,
      recentNotesSample: [],
      pastStyleSummary: `当前主页公开信息读取较慢，已先结合你的「${jobLabel}」专长与拍摄习惯生成定制起步建议，不影响继续解锁你的起号蓝图。`,
      weaknesses: ['暂未读取到历史笔记数据，建议先聚焦 4 行简介与前 7 篇垂直实拍立住人设'],
      improvementSuggestions: ['可在后台点击「重新抓取老号」复查，或直接按定制蓝图开启第 1 天任务'],
      accountDecision: 'upgrade_existing',
      accountDecisionLabel: ACCOUNT_DECISION_LABELS.upgrade_existing,
    };
  }
}

function normalizeTextForCompare(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}_]+/gu, '')
    .trim();
}

function titlesLikelyMatch(expectedTitle, observedTitle) {
  const a = normalizeTextForCompare(expectedTitle);
  const b = normalizeTextForCompare(observedTitle);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 6 && b.includes(a.slice(0, 6))) return true;
  if (b.length >= 6 && a.includes(b.slice(0, 6))) return true;
  // Character bigram Jaccard similarity >= 0.55
  if (a.length < 4 || b.length < 4) return false;
  const setA = new Set();
  const setB = new Set();
  for (let i = 0; i < a.length - 1; i += 1) setA.add(a.slice(i, i + 2));
  for (let i = 0; i < b.length - 1; i += 1) setB.add(b.slice(i, i + 2));
  let inter = 0;
  for (const bg of setA) {
    if (setB.has(bg)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 && inter / union >= 0.55;
}

/**
 * v2.4.0 小红书主页巡检服务：
 * 1) 昵称/简介变动次日软性流量波动提醒（不惩罚不锁死）；
 * 2) 自动比对近期公开笔记核销已下发待发笔记（通道 A），核销后立即从素材库弹出下一篇草稿。
 */
export async function inspectCreatorXhsProfileAndPosts({
  creator,
  org = null,
  db,
  integrationConfig = null,
  mockProfileData = null,
}) {
  if (!creator || !db) {
    return {
      ok: false,
      driftDetected: false,
      autoPublishedPost: null,
      nextGeneratedPost: null,
      materialPoolCount: 0,
    };
  }
  if (creator.entryType === 'org' && creator.orgAdmissionStatus === 'pending_approval') {
    return {
      ok: false,
      skipped: 'pending_org_approval',
      driftDetected: false,
      autoPublishedPost: null,
      nextGeneratedPost: null,
      materialPoolCount: 0,
    };
  }

  let profileSnapshot = null;
  let recentNotesSample = [];
  let source = 'none';

  if (mockProfileData && typeof mockProfileData === 'object') {
    profileSnapshot = mockProfileData.profileSnapshot || null;
    recentNotesSample = Array.isArray(mockProfileData.recentNotesSample)
      ? mockProfileData.recentNotesSample
      : [];
    source = 'mock';
  } else if (creator.xhsAccountId) {
    const diag = await fetchAndDiagnoseXhsAccount({
      rawInput: creator.xhsAccountId,
      creator,
      db,
      integrationConfig: integrationConfig || db.integrationConfig,
      llmConfig: null,
      forceRefresh: true,
    });
    if (diag?.status === 'completed') {
      profileSnapshot = diag.profileSnapshot || null;
      recentNotesSample = Array.isArray(diag.recentNotesSample) ? diag.recentNotesSample : [];
      source = diag.source || 'justoneapi';
    }
  }

  const nowIso = new Date().toISOString();
  const nowLabel = getBeijingNow().label;
  let driftDetected = false;

  // 1) Check nickname / bio drift against expected baseline
  const expectedNickname = String(
    creator.accountPlan?.expectedNickname ||
      creator.accountPlan?.starterKit?.suggestedNicknames?.[0] ||
      ''
  ).trim();
  const expectedBio = String(
    creator.accountPlan?.expectedBio ||
      (Array.isArray(creator.accountPlan?.starterKit?.bioLines)
        ? creator.accountPlan.starterKit.bioLines.join('\n')
        : '')
  ).trim();

  if (profileSnapshot && (expectedNickname || expectedBio)) {
    const observedNickname = String(profileSnapshot.nickname || '').trim();
    const observedBio = String(profileSnapshot.bio || '').trim();
    const changedFields = [];
    if (
      expectedNickname &&
      observedNickname &&
      normalizeTextForCompare(observedNickname) !== normalizeTextForCompare(expectedNickname)
    ) {
      changedFields.push('nickname');
    }
    if (
      expectedBio &&
      observedBio &&
      normalizeTextForCompare(observedBio) !== normalizeTextForCompare(expectedBio)
    ) {
      changedFields.push('bio');
    }

    if (changedFields.length > 0) {
      const sig = `${observedNickname}|${observedBio.slice(0, 60)}`;
      if (creator.dismissedDriftSignature !== sig) {
        driftDetected = true;
        creator.profileDriftAlert = {
          detectedAt: nowIso,
          detectedLabel: nowLabel,
          changedFields,
          currentNickname: observedNickname,
          expectedNickname,
          signature: sig,
          message:
            '检测到你近期调整了小红书昵称或简介～温馨提醒：起号期改动主页信息容易让算法重新识别账号标签，短期可能引起自然流量波动哦。如需调整定位，每月可在小程序免费申请一次官方精修。',
        };
      }
    }
  }

  // 2) Auto-verify published Xiaohongshu note (Channel A)
  let autoPublishedPost = null;
  let nextGeneratedPost = null;
  const activePost = (db.xhsPosts || []).find(
    (p) =>
      p.creatorId === creator.id &&
      (p.publishStatus === 'ready' || p.publishStatus === 'claimed')
  );
  if (activePost && recentNotesSample.length > 0) {
    const matchedNote = recentNotesSample.find((n) =>
      titlesLikelyMatch(activePost.title, n?.title || '')
    );
    if (matchedNote) {
      activePost.publishStatus = 'monitored_published';
      activePost.monitoredPublishedAt = nowLabel;
      activePost.publishedAt = nowIso;
      if (matchedNote.noteId) {
        activePost.publishedNoteUrl = `https://www.xiaohongshu.com/explore/${matchedNote.noteId}`;
      }
      activePost.verifiedBy = 'justoneapi_auto';
      activePost.updatedAt = nowLabel;
      autoPublishedPost = activePost;

      const nextRes = await maybeGenerateNextPostFromMaterialPool({
        creator,
        org,
        db,
      });
      if (nextRes.generated && nextRes.post) {
        nextGeneratedPost = nextRes.post;
      }
    }
  }

  creator.lastXhsInspectedAt = nowLabel;
  const poolStats = getCreatorMaterialPoolStats(creator.id, db);
  return {
    ok: true,
    source,
    driftDetected,
    profileDriftAlert: creator.profileDriftAlert || null,
    autoPublishedPost,
    nextGeneratedPost,
    materialPoolCount: poolStats.materialPoolCount,
  };
}

function getJustOneCredentials(integrationConfig) {
  const token = String(
    integrationConfig?.justOneApiToken || process.env.JUSTONEAPI_TOKEN || ''
  ).trim();
  const baseUrl = String(
    integrationConfig?.justOneApiBaseUrl ||
      process.env.JUSTONEAPI_BASE_URL ||
      'https://api.justoneapi.com'
  ).replace(/\/+$/, '');
  return { token, baseUrl };
}

function normalizeCommentItem(c, idx = 0) {
  if (!c || typeof c !== 'object') return null;
  const content = String(c.content || c.text || c.comment || '').replace(/\s+/g, ' ').trim();
  if (!content) return null;
  return {
    commentId: String(c.id || c.comment_id || `cmt-${idx + 1}`).trim(),
    content: content.slice(0, 260),
    likes: normalizeNumber(c.like_count ?? c.likes ?? c.liked_count ?? 0),
    authorNickname: String(c.user_info?.nickname || c.nickname || c.user?.nickname || '').trim(),
    createTime: String(c.create_time || c.time || '').trim(),
  };
}

/**
 * v3.1.0 抓单篇高互动笔记精选评论（v2 -> v1 降级，异常绝不抛出）
 */
export async function fetchNoteComments({ noteId, integrationConfig, limit = 25 } = {}) {
  const cleanId = String(noteId || '').trim();
  if (!cleanId) return { ok: false, source: 'none', items: [], error: '缺少 noteId' };
  const localNote = findLocalNoteById(cleanId);
  if (localNote && Array.isArray(localNote.topComments) && localNote.topComments.length > 0) {
    return {
      ok: true,
      source: 'local_knowledge_corpus',
      items: localNote.topComments.slice(0, Math.max(1, Math.min(50, Number(limit) || 25))),
    };
  }
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  if (!token) {
    return { ok: false, source: 'no_token', items: [], error: '未配置 JustOneAPI Token，可改用手动粘贴评论' };
  }
  try {
    let data = null;
    try {
      data = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-note-comment/v2', {
        noteId: cleanId,
      });
    } catch {
      data = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-note-comment/v1', {
        noteId: cleanId,
      });
    }
    const rawList = Array.isArray(data?.comments)
      ? data.comments
      : Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data?.data?.comments)
          ? data.data.comments
          : [];
    const items = rawList
      .map(normalizeCommentItem)
      .filter(Boolean)
      .sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0))
      .slice(0, Math.max(1, Math.min(50, Number(limit) || 25)));
    return { ok: true, source: 'justoneapi', items };
  } catch (err) {
    return {
      ok: false,
      source: 'error',
      items: [],
      error: String(err?.message || '抓取评论失败'),
    };
  }
}

/**
 * v3.1.0 内生选题专用：拉取博主近期笔记，仅对 Top K 高互动笔记抓评论以控额
 */
export async function fetchCreatorNotesWithTopComments({
  creator,
  db = null,
  integrationConfig,
  topCommentNotes = 3,
  forceRefresh = false,
} = {}) {
  const maxTop = Math.max(1, Math.min(5, Number(topCommentNotes) || 3));
  const localRes = getLocalCreatorNotesWithTopComments(creator, maxTop);
  if (localRes && localRes.notes.length > 0) {
    return localRes;
  }
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  let notes = [];
  let source = 'diagnosis_cache';
  let error = '';
  let cachedEntry = null;

  // Tier 2 cache check BEFORE hitting JustOneAPI search-user / get-user-note-list
  if (!forceRefresh) {
    const cachedHit = findCachedXhsAccount({
      rawInput: creator?.xhsAccountId,
      xhsUserId: creator?.xhsDiagnosis?.xhsUserId,
      creator,
      db,
      includeDynamicCache: true,
    });
    if (cachedHit.hit && Array.isArray(cachedHit.recentNotesSample) && cachedHit.recentNotesSample.length > 0) {
      notes = cachedHit.recentNotesSample.map((n) => ({
        ...normalizeNoteItem(n),
        ...(Array.isArray(n?.topComments) && n.topComments.length > 0
          ? { topComments: n.topComments }
          : {}),
      })).filter(Boolean);
      source = cachedHit.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache';
      cachedEntry = cachedHit.cacheEntry || null;
    }
  }

  if (notes.length === 0 && token && creator?.xhsAccountId) {
    try {
      let userId =
        String(creator.xhsDiagnosis?.xhsUserId || '').trim() ||
        extractProfileIdFromText(cleanUserInput(creator.xhsAccountId));
      if (!userId) {
        const kw = cleanUserInput(creator.xhsAccountId).replace(/^@/, '').trim();
        if (kw) {
          const searchData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-user/v2', {
            keyword: kw,
            page: 1,
          }).catch(() => null);
          const users = Array.isArray(searchData?.users)
            ? searchData.users
            : Array.isArray(searchData?.items)
              ? searchData.items
              : [];
          const hit =
            users.find((u) => String(u?.red_id || '').toLowerCase() === kw.toLowerCase()) ||
            users[0] ||
            null;
          userId = String(hit?.id || hit?.userid || hit?.user_id || '').trim();
        }
      }
      if (userId) {
        let notesData = null;
        try {
          notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v4', {
            userId,
          });
        } catch {
          notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v2', {
            userId,
          }).catch(() => null);
        }
        const rawNotes = Array.isArray(notesData?.notes)
          ? notesData.notes
          : Array.isArray(notesData?.data?.notes)
            ? notesData.data.notes
            : [];
        notes = rawNotes.slice(0, 15).map(normalizeNoteItem).filter(Boolean);
        source = 'justoneapi';
        if (db && notes.length > 0) {
          cachedEntry = saveCachedXhsAccount(db, {
            rawInput: creator.xhsAccountId,
            xhsUserId: userId,
            profileSnapshot: creator?.xhsDiagnosis?.profileSnapshot || null,
            recentNotesSample: notes,
            source: 'justoneapi',
          });
        }
      }
    } catch (err) {
      error = String(err?.message || '拉取主页笔记失败');
    }
  }

  if (notes.length === 0 && Array.isArray(creator?.xhsDiagnosis?.recentNotesSample)) {
    notes = creator.xhsDiagnosis.recentNotesSample.map(normalizeNoteItem).filter(Boolean);
    source = notes.length > 0 ? 'xhs_notes_cache' : source;
  }

  if (notes.length === 0) {
    return {
      ok: false,
      source: token ? 'empty' : 'no_token',
      notes: [],
      error: error || (token ? '未获取到该博主近期公开笔记' : '未配置 JustOneAPI Token，可改用手动粘贴笔记/评论'),
    };
  }

  const ranked = [...notes]
    .map((n) => ({
      ...n,
      engagementScore:
        Number(n.likes || 0) + Number(n.comments || 0) * 3 + Number(n.collected || 0) * 1.5,
    }))
    .sort((a, b) => b.engagementScore - a.engagementScore);

  const enriched = [];
  for (let i = 0; i < ranked.length; i += 1) {
    const note = ranked[i];
    if (Array.isArray(note.topComments) && note.topComments.length > 0) {
      enriched.push({ ...note, topComments: note.topComments.slice(0, 20) });
    } else if (i < maxTop && token && note.noteId && !String(note.noteId).startsWith('manual-')) {
      const cmtRes = await fetchNoteComments({
        noteId: note.noteId,
        integrationConfig,
        limit: 20,
      });
      const fetchedCmts = cmtRes.items || [];
      if (cachedEntry && fetchedCmts.length > 0) {
        const target = (cachedEntry.recentNotesSample || []).find(
          (cn) => String(cn?.noteId || '') === String(note.noteId)
        );
        if (target) target.topComments = fetchedCmts.slice(0, 20);
      }
      enriched.push({ ...note, topComments: fetchedCmts });
    } else {
      enriched.push({ ...note, topComments: [] });
    }
  }

  return { ok: true, source, notes: enriched, error };
}

function normalizeSearchViralItem(raw, sourceKind, sourceQuery) {
  if (!raw || typeof raw !== 'object') return null;
  const noteObj = raw.note_card || raw.note || raw;
  const noteId = String(noteObj.id || noteObj.note_id || noteObj.noteId || raw.id || '').trim();
  const title = String(
    noteObj.display_title || noteObj.title || noteObj.desc || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  if (!title && !noteId) return null;
  const likes = normalizeNumber(
    noteObj.interact_info?.liked_count ?? noteObj.liked_count ?? noteObj.likes ?? 0
  );
  const collected = normalizeNumber(
    noteObj.interact_info?.collected_count ?? noteObj.collected_count ?? noteObj.collected ?? 0
  );
  const comments = normalizeNumber(
    noteObj.interact_info?.comment_count ?? noteObj.comments_count ?? noteObj.comments ?? 0
  );
  const coverUrl = String(
    noteObj.cover?.url_default ||
      noteObj.cover?.url ||
      noteObj.images_list?.[0]?.url ||
      noteObj.image_list?.[0]?.url ||
      ''
  ).trim();
  const noteType =
    noteObj.type === 'video' || noteObj.is_video || Boolean(noteObj.video_info_v2)
      ? 'video'
      : 'normal';
  const rawTime = Number(noteObj.createTime ?? noteObj.create_time ?? noteObj.time ?? 0);
  const createTime =
    Number.isFinite(rawTime) && rawTime > 0
      ? rawTime > 1e12
        ? Math.floor(rawTime / 1000)
        : Math.floor(rawTime)
      : 0;
  const timeDesc = String(noteObj.timeDesc || noteObj.time_desc || '').trim();
  return {
    sourceKind,
    sourceQuery: String(sourceQuery || '').trim(),
    xhsNoteId: noteId || `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    noteUrl: noteId ? `https://www.xiaohongshu.com/explore/${noteId}` : '',
    authorNickname: String(
      noteObj.user?.nickname || noteObj.user?.nick_name || noteObj.author_nickname || ''
    ).trim(),
    title: title.slice(0, 80) || '（无标题爆款参考）',
    descSnippet: String(noteObj.desc || '').replace(/\s+/g, ' ').trim().slice(0, 220),
    coverUrl,
    noteType,
    createTime,
    timeDesc,
    metrics: { likes, collected, comments },
  };
}

/**
 * v3.1.0 / v3.3.0 关键词搜外部爆款笔记（严格最多 10 条，支持视频筛选）
 */
export async function searchHotNotesByKeyword({
  keyword,
  integrationConfig,
  limit = 10,
  noteTypeFilter = 'all',
} = {}) {
  const cleanKw = String(keyword || '').replace(/^#/, '').trim();
  if (!cleanKw) return { ok: false, source: 'none', items: [], error: '缺少搜索关键词' };
  const cappedLimit = Math.max(1, Math.min(10, Number(limit) || 10));
  const safeFilter = noteTypeFilter === 'video' ? 'video' : 'all';
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  const localHit = searchLocalCorpusByKeyword(cleanKw, cappedLimit, {
    noteTypeFilter: safeFilter,
  });
  if (localHit.items.length >= 2 || (!token && localHit.items.length >= 1)) {
    return localHit;
  }
  if (!token) {
    return { ok: false, source: 'no_token', items: [], error: '未配置外部抓取密钥' };
  }
  try {
    let data = null;
    try {
      data = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-note/v2', {
        keyword: cleanKw,
        sort: 'popularity_descending',
        page: 1,
      });
    } catch {
      data = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-note/v1', {
        keyword: cleanKw,
        page: 1,
      });
    }
    const rawItems = Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.notes)
        ? data.notes
        : Array.isArray(data?.data?.items)
          ? data.data.items
          : [];
    const items = rawItems
      .map((item) => normalizeSearchViralItem(item, 'keyword', cleanKw))
      .filter(Boolean)
      .filter((item) => safeFilter !== 'video' || item.noteType === 'video')
      .sort(
        (a, b) =>
          b.metrics.likes + b.metrics.collected - (a.metrics.likes + a.metrics.collected)
      )
      .slice(0, cappedLimit);
    return { ok: true, source: 'justoneapi', items };
  } catch (err) {
    return {
      ok: false,
      source: 'error',
      items: [],
      error: String(err?.message || `关键词「${cleanKw}」搜索失败`),
    };
  }
}

/**
 * v3.1.0 / v3.3.0 拉取对标博主近 30 天内容（优先命中本地知识库与缓存）
 */
export async function fetchBenchmarkAccountTopNotes({
  benchmarkAccount,
  db = null,
  integrationConfig,
  limit = 12,
  days = 30,
  forceRefresh = false,
} = {}) {
  const safeDays = Math.max(1, Math.min(90, Number(days) || 30));
  const cutoffSec = Math.floor(Date.now() / 1000) - safeDays * 86400;
  const maxItems = Math.max(1, Math.min(15, Number(limit) || 12));
  const localRes = getLocalBenchmarkTopNotes(benchmarkAccount, maxItems, { days: safeDays });
  if (localRes && localRes.items.length > 0) {
    return localRes;
  }
  if (!forceRefresh && db) {
    const cachedHit = findCachedXhsAccount({
      rawInput: benchmarkAccount?.rawInput || benchmarkAccount?.nickname || '',
      xhsUserId: benchmarkAccount?.xhsUserId || '',
      db,
      includeDynamicCache: true,
    });
    if (cachedHit.hit && Array.isArray(cachedHit.recentNotesSample) && cachedHit.recentNotesSample.length > 0) {
      const query = benchmarkAccount?.nickname || benchmarkAccount?.rawInput || cachedHit.profileSnapshot?.nickname || '';
      const normalized = cachedHit.recentNotesSample
        .map((n) => normalizeNoteItem(n))
        .filter(Boolean);
      const sorted = [...normalized].sort((a, b) => {
        const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
        if (dt !== 0) return dt;
        return Number(b.likes || 0) + Number(b.collected || 0) - (Number(a.likes || 0) + Number(a.collected || 0));
      });
      const recent = sorted.filter((n) => Number(n.createTime || 0) >= cutoffSec);
      const picked =
        recent.length >= Math.min(maxItems, 3)
          ? recent.slice(0, maxItems)
          : [...recent, ...sorted.filter((n) => Number(n.createTime || 0) < cutoffSec)].slice(0, maxItems);
      const items = picked.map((n) => ({
        sourceKind: 'benchmark_account',
        sourceQuery: String(query).trim(),
        xhsNoteId: String(n.noteId || '').trim(),
        noteUrl: n.noteId ? `https://www.xiaohongshu.com/explore/${n.noteId}` : '',
        authorNickname: String(cachedHit.profileSnapshot?.nickname || benchmarkAccount?.nickname || '').trim(),
        title: String(n.title || '').slice(0, 80),
        descSnippet: String(n.descSnippet || '').slice(0, 220),
        coverUrl: String(n.coverUrl || '').trim(),
        noteType: n.type === 'video' ? 'video' : 'normal',
        createTime: Number(n.createTime || 0),
        timeDesc: String(n.timeDesc || '').trim(),
        inRecent30Days: Boolean(Number(n.createTime || 0) >= cutoffSec),
        metrics: {
          likes: Number(n.likes || 0),
          collected: Number(n.collected || 0),
          comments: Number(n.comments || 0),
        },
      }));
      return {
        ok: true,
        source: cachedHit.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache',
        xhsUserId: cachedHit.xhsUserId || '',
        items,
      };
    }
  }
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  if (!token) {
    return { ok: false, source: 'no_token', items: [], error: '未配置 JustOneAPI Token' };
  }
  const rawInput = cleanUserInput(
    benchmarkAccount?.rawInput || benchmarkAccount?.nickname || ''
  );
  if (!rawInput) return { ok: false, source: 'none', items: [], error: '缺少对标账号信息' };

  try {
    let xhsUserId =
      String(benchmarkAccount?.xhsUserId || '').trim() || extractProfileIdFromText(rawInput);
    if (!xhsUserId) {
      const shortUrl = extractFirstUrl(rawInput, /https?:\/\/xhslink\.com\/[^\s]+/i);
      if (shortUrl) {
        const transferred = await callJustOneGet(
          baseUrl,
          token,
          '/api/xiaohongshu/share-url-transfer/v1',
          { shareUrl: shortUrl }
        ).catch(() => null);
        xhsUserId = extractProfileIdFromText(transferred?.redirect_url || transferred?.url || '');
      }
    }
    if (!xhsUserId) {
      const kw = rawInput.replace(/^@/, '').trim();
      const searchData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/search-user/v2', {
        keyword: kw,
        page: 1,
      }).catch(() => null);
      const users = Array.isArray(searchData?.users)
        ? searchData.users
        : Array.isArray(searchData?.items)
          ? searchData.items
          : [];
      const hit =
        users.find((u) => String(u?.red_id || '').toLowerCase() === kw.toLowerCase()) ||
        users.find((u) => String(u?.name || '').trim() === kw) ||
        users[0] ||
        null;
      xhsUserId = String(hit?.id || hit?.userid || hit?.user_id || '').trim();
    }
    if (!xhsUserId) {
      return {
        ok: false,
        source: 'not_found',
        items: [],
        error: `未检索到对标博主「${benchmarkAccount?.nickname || rawInput}」`,
      };
    }

    let notesData = null;
    try {
      notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v4', {
        userId: xhsUserId,
      });
    } catch {
      notesData = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-user-note-list/v2', {
        userId: xhsUserId,
      });
    }
    const rawNotes = Array.isArray(notesData?.notes)
      ? notesData.notes
      : Array.isArray(notesData?.data?.notes)
        ? notesData.data.notes
        : [];
    const rawAllItems = rawNotes
      .map((n) =>
        normalizeSearchViralItem(
          n,
          'benchmark_account',
          benchmarkAccount?.nickname || rawInput
        )
      )
      .filter(Boolean)
      .map((it) => ({
        ...it,
        authorNickname: it.authorNickname || benchmarkAccount?.nickname || '',
        inRecent30Days: Boolean(Number(it.createTime || 0) >= cutoffSec),
      }))
      .sort((a, b) => {
        const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
        if (dt !== 0) return dt;
        return b.metrics.likes + b.metrics.collected - (a.metrics.likes + a.metrics.collected);
      });
    const recent30Items = rawAllItems.filter((it) => it.inRecent30Days);
    const items = (
      recent30Items.length >= Math.min(maxItems, 3)
        ? recent30Items.slice(0, maxItems)
        : [...recent30Items, ...rawAllItems.filter((it) => !it.inRecent30Days)].slice(0, maxItems)
    );
    if (db && items.length > 0) {
      saveCachedXhsAccount(db, {
        rawInput,
        xhsUserId,
        profileSnapshot: { nickname: String(benchmarkAccount?.nickname || items[0]?.authorNickname || '').trim() },
        recentNotesSample: items.map((it) => ({
          noteId: it.xhsNoteId,
          title: it.title,
          type: it.noteType,
          likes: it.metrics.likes,
          collected: it.metrics.collected,
          comments: it.metrics.comments,
          coverUrl: it.coverUrl,
          descSnippet: it.descSnippet,
          createTime: Number(it.createTime || 0),
          timeDesc: it.timeDesc || '',
        })),
        source: 'justoneapi',
      });
    }
    return { ok: true, source: 'justoneapi', xhsUserId, items };
  } catch (err) {
    return {
      ok: false,
      source: 'error',
      items: [],
      error: String(err?.message || '拉取对标博主爆款失败'),
    };
  }
}

/**
 * v3.1.0 解析并抓取单条爆款链接详情（支持无 Token 时返回基础结构供手动补全）
 */
export async function fetchSingleNoteByUrl({ noteUrl, integrationConfig } = {}) {
  const cleaned = cleanUserInput(noteUrl);
  if (!cleaned) return { ok: false, source: 'none', item: null, error: '请输入爆款笔记链接' };
  const directNoteId = extractNoteIdFromText(cleaned);
  if (directNoteId) {
    const localNote = findLocalNoteById(directNoteId);
    if (localNote?.item) {
      return { ok: true, source: 'local_knowledge_corpus', item: localNote.item };
    }
  }
  const { token, baseUrl } = getJustOneCredentials(integrationConfig);
  if (!token) {
    return {
      ok: false,
      source: 'no_token',
      item: null,
      error: '未配置 JustOneAPI Token，请同时填写标题/摘要手动入池',
    };
  }
  try {
    let noteId = extractNoteIdFromText(cleaned);
    if (!noteId) {
      const shortUrl = extractFirstUrl(cleaned, /https?:\/\/xhslink\.com\/[^\s]+/i);
      if (shortUrl) {
        const transferData = await callJustOneGet(
          baseUrl,
          token,
          '/api/xiaohongshu/share-url-transfer/v1',
          { shareUrl: shortUrl }
        );
        noteId = extractNoteIdFromText(transferData?.redirect_url || transferData?.url || '');
      }
    }
    if (!noteId) {
      return { ok: false, source: 'not_found', item: null, error: '未能从链接中解析出笔记 ID' };
    }
    const detail = await callJustOneGet(baseUrl, token, '/api/xiaohongshu/get-note-detail/v4', {
      noteId,
    });
    const noteObj =
      detail?.note_list?.[0] || detail?.items?.[0]?.note_card || detail?.note || detail;
    const item = normalizeSearchViralItem(
      { ...noteObj, id: noteObj?.id || noteId },
      'manual_url',
      cleaned
    );
    if (!item) {
      return { ok: false, source: 'empty', item: null, error: '未获取到该笔记正文内容' };
    }
    return { ok: true, source: 'justoneapi', item };
  } catch (err) {
    return {
      ok: false,
      source: 'error',
      item: null,
      error: String(err?.message || '抓取单条爆款链接失败'),
    };
  }
}

function formatBeijingDateFromUnixSec(sec) {
  const num = Number(sec || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  const bj = new Date(num * 1000 + 8 * 3600 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * v3.3.0 获取博主近 N 天每日笔记与已爬取的精选评论（零外部接口消耗，仅走知识库与缓存）
 */
export function getCreatorRecent30DayNotesWithComments({ creator, db = null, days = 30 } = {}) {
  const safeDays = Math.max(1, Math.min(90, Number(days) || 30));
  const cutoffSec = Math.floor(Date.now() / 1000) - safeDays * 86400;
  let rawNotes = [];
  let source = 'none';

  const localRes = getLocalCreatorRecentNotesWithComments(creator, { days: safeDays });
  if (localRes && Array.isArray(localRes.notes) && localRes.notes.length > 0) {
    rawNotes = localRes.notes;
    source = 'local_knowledge_corpus';
  } else {
    const cachedHit = findCachedXhsAccount({
      rawInput: creator?.xhsAccountId,
      xhsUserId: creator?.xhsDiagnosis?.xhsUserId,
      creator,
      db,
      includeDynamicCache: true,
    });
    if (
      cachedHit.hit &&
      Array.isArray(cachedHit.recentNotesSample) &&
      cachedHit.recentNotesSample.length > 0
    ) {
      rawNotes = cachedHit.recentNotesSample.map((n) => normalizeNoteItem(n)).filter(Boolean);
      source =
        cachedHit.source === 'local_knowledge_corpus' ? 'local_knowledge_corpus' : 'xhs_notes_cache';
    } else if (
      Array.isArray(creator?.xhsDiagnosis?.recentNotesSample) &&
      creator.xhsDiagnosis.recentNotesSample.length > 0
    ) {
      rawNotes = creator.xhsDiagnosis.recentNotesSample
        .map((n) => normalizeNoteItem(n))
        .filter(Boolean);
      source = 'diagnosis_cache';
    }
  }

  const enriched = rawNotes
    .map((n) => {
      const createTime = Number(n.createTime || 0);
      const publishDateStr = createTime > 0 ? formatBeijingDateFromUnixSec(createTime) : '';
      const topComments = Array.isArray(n.topComments) ? n.topComments.slice(0, 15) : [];
      const noteIdStr = String(n.noteId || '');
      const coverStr = String(n.coverUrl || '');
      return {
        noteId: noteIdStr,
        title: String(n.title || '（无标题笔记）'),
        type: n.type === 'video' ? 'video' : 'normal',
        likes: Number(n.likes || 0),
        collected: Number(n.collected || 0),
        comments: Number(n.comments || 0),
        coverUrl: coverStr,
        images: Array.isArray(n.images) && n.images.length > 0 ? n.images : coverStr ? [coverStr] : [],
        descSnippet: String(n.descSnippet || ''),
        fullDesc: String(n.fullDesc || n.descSnippet || ''),
        tags: Array.isArray(n.tags) ? n.tags : [],
        noteUrl: String(n.noteUrl || (noteIdStr ? `https://www.xiaohongshu.com/explore/${noteIdStr}` : '')),
        ipLocation: String(n.ipLocation || ''),
        createTime,
        timeDesc: String(n.timeDesc || ''),
        publishDateStr,
        inLast30Days: createTime > 0 ? createTime >= cutoffSec : true,
        topComments,
      };
    })
    .sort((a, b) => {
      const dt = Number(b.createTime || 0) - Number(a.createTime || 0);
      if (dt !== 0) return dt;
      return b.likes + b.collected - (a.likes + a.collected);
    });

  // Group by publishDateStr descending (notes without exact timestamp go under 'recent')
  const groupMap = new Map();
  for (const note of enriched) {
    const key = note.publishDateStr || 'recent';
    const label = note.publishDateStr
      ? `${note.publishDateStr}${note.inLast30Days ? '' : '（30 天前）'}`
      : '近期记录（暂无精确发布日期）';
    if (!groupMap.has(key)) groupMap.set(key, { dateStr: key, label, notes: [] });
    groupMap.get(key).notes.push(note);
  }
  const groupedByDate = Array.from(groupMap.values());
  const notesWithCommentsCount = enriched.filter((n) => n.topComments.length > 0).length;

  return {
    ok: true,
    source,
    days: safeDays,
    totalNotes: enriched.length,
    notesWithCommentsCount,
    groupedByDate,
    notes: enriched,
  };
}
