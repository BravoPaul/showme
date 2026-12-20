import {
  callChatCompletion,
  callChatCompletionWithMeta,
  extractJsonObject,
} from './llmService.mjs';
import {
  fetchBenchmarkAccountTopNotes,
  fetchCreatorNotesWithTopComments,
  fetchSingleNoteByUrl,
  getCreatorRecent30DayNotesWithComments,
  searchHotNotesByKeyword,
} from './justOneXhsService.mjs';
import { getBeijingNow, getTodayDateStr } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import { HttpError } from '../utils/http.mjs';

export const DAILY_TOPIC_LIMIT = 10;
export const CANDIDATE_RETENTION_DAYS = 7;
export const MAX_BENCHMARK_ACCOUNTS = 3;
export const MAX_KEYWORD_CRAWL = 10;
export const MIN_DURATION_DAYS = 1;
export const MAX_DURATION_DAYS = 30;

export function addDaysToDateStr(dateStr, offsetDays = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return getTodayDateStr();
  const baseMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const dt = new Date(baseMs + Number(offsetDays || 0) * 86400 * 1000);
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

export function resolveTopicDateStr(topic) {
  if (topic?.topicDateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(topic.topicDateStr))) {
    return String(topic.topicDateStr);
  }
  const createdPrefix = String(topic?.createdAt || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(createdPrefix)) return createdPrefix;
  return getTodayDateStr();
}

export function resolveCandidateExpiryMs(topic) {
  if (topic?.expiresAt) {
    const t = new Date(topic.expiresAt).getTime();
    if (Number.isFinite(t)) return t;
  }
  const createdRaw = String(topic?.createdAt || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(createdRaw);
  if (m) {
    // Interpret Beijing timestamp as UTC+8
    const bjMs = Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] || 0) - 8,
      Number(m[5] || 0)
    );
    return bjMs + CANDIDATE_RETENTION_DAYS * 86400 * 1000;
  }
  return Date.now() + CANDIDATE_RETENTION_DAYS * 86400 * 1000;
}

export function isCandidateTopicExpired(topic, nowMs = Date.now()) {
  if (!topic || topic.status !== 'candidate') return false;
  return resolveCandidateExpiryMs(topic) <= nowMs;
}

export function pruneExpiredCandidateTopics(db, nowMs = Date.now()) {
  if (!Array.isArray(db?.contentTopics)) return 0;
  const before = db.contentTopics.length;
  db.contentTopics = db.contentTopics.filter((t) => !isCandidateTopicExpired(t, nowMs));
  return before - db.contentTopics.length;
}

export function getDailyTopicQuotaState(db, creatorId, isAd, dateStr = getTodayDateStr()) {
  const targetIsAd = Boolean(isAd);
  const nowMs = Date.now();
  const used = (Array.isArray(db?.contentTopics) ? db.contentTopics : []).filter((t) => {
    if (!t || t.creatorId !== creatorId) return false;
    if (Boolean(t.isAd) !== targetIsAd) return false;
    if (t.status === 'archived') return false;
    if (isCandidateTopicExpired(t, nowMs)) return false;
    return resolveTopicDateStr(t) === dateStr;
  }).length;
  return {
    dateStr,
    isAd: targetIsAd,
    limit: DAILY_TOPIC_LIMIT,
    used,
    remaining: Math.max(0, DAILY_TOPIC_LIMIT - used),
  };
}

export function normalizeDurationWindow(startDateInput, durationDaysInput) {
  const startDate =
    typeof startDateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDateInput.trim())
      ? startDateInput.trim()
      : getTodayDateStr();
  const parsedDays =
    durationDaysInput === undefined || durationDaysInput === null || durationDaysInput === ''
      ? 1
      : Number(durationDaysInput);
  if (
    !Number.isFinite(parsedDays) ||
    !Number.isInteger(parsedDays) ||
    parsedDays < MIN_DURATION_DAYS ||
    parsedDays > MAX_DURATION_DAYS
  ) {
    throw new HttpError(400, '选题持续时间需在 1 天到 30 天之间');
  }
  return {
    startDate,
    durationDays: parsedDays,
    endDate: addDaysToDateStr(startDate, parsedDays - 1),
  };
}

export function makeCandidateExpiresAtIso(nowMs = Date.now()) {
  return new Date(nowMs + CANDIDATE_RETENTION_DAYS * 86400 * 1000).toISOString();
}

export function isSkincareContext(creator, org) {
  const hay = `${creator?.niche || ''} ${creator?.roleTitle || ''} ${
    creator?.personaNotes || ''
  } ${creator?.onboardingProfile?.occupationCategory || ''} ${
    creator?.onboardingProfile?.occupationDetail || ''
  } ${org?.industry || ''}`;
  return /护肤|美妆|美业|皮肤|油痘|敏肌|洁面|面霜|精华|防晒|修护|成分党|医美|脂皮|刷酸|底妆/.test(
    hay
  );
}

function getCreatorPersonaDigest(creator, org) {
  const memories = Array.isArray(creator?.memories)
    ? creator.memories
        .slice(0, 8)
        .map((m) => `[${m.category}] ${m.content}`)
        .join('；')
    : '';
  const b = creator?.onboardingProfile?.boundaries || {};
  const boundarySummary = [
    b.canShowFace === false ? '不露脸' : b.canShowFace === true ? '可露脸' : '',
    b.canRecordVoice === false ? '仅打字不出声' : b.canRecordVoice === true ? '可录语音' : '',
    b.canShootWorkplace === false
      ? '仅居家/桌面'
      : b.canShootWorkplace === true
        ? '可拍门店/工作现场'
        : '',
  ]
    .filter(Boolean)
    .join('、');
  return {
    niche: String(creator?.niche || org?.industry || '垂直生活方式').trim(),
    personaNotes: String(creator?.personaNotes || '').trim(),
    memories,
    boundarySummary: boundarySummary || '默认居家桌面实拍 + 文字/语音',
    skincare: isSkincareContext(creator, org),
  };
}

function canCallLlm(llmConfig) {
  return Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
}

function splitManualLines(text, max = 12) {
  return String(text || '')
    .split(/\r?\n+/)
    .map((s) => s.replace(/^[-•\d.、\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, max);
}

/**
 * ① 从内向外：历史笔记 + Top 高互动精选评论（含手动粘贴兜底）产出带真实证据溯源的候选选题卡
 */
export async function generateInternalReviewTopics({
  creator,
  org,
  db,
  manualNotesText = '',
  manualCommentsText = '',
  syncFromApi = true,
  maxCommentNotes = 3,
} = {}) {
  db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
  const now = getBeijingNow().label;
  const orgId = creator?.orgId || org?.id || 'org-individual';
  const digest = getCreatorPersonaDigest(creator, org);

  const manualNotes = splitManualLines(manualNotesText, 8);
  const manualComments = splitManualLines(manualCommentsText, 20);
  let apiNotes = [];
  let fetchSource = manualNotes.length > 0 || manualComments.length > 0 ? 'manual_paste' : 'none';
  let fetchWarning = '';

  if (syncFromApi) {
    const fetched = await fetchCreatorNotesWithTopComments({
      creator,
      db,
      integrationConfig: db.integrationConfig,
      topCommentNotes: maxCommentNotes,
    });
    if (fetched.ok && fetched.notes.length > 0) {
      apiNotes = fetched.notes;
      fetchSource = fetched.source;
    } else if (fetched.error) {
      fetchWarning = fetched.error;
    }
  }

  const publishedTitles = (db.xhsPosts || [])
    .filter((p) => p.creatorId === creator.id && p.publishStatus === 'monitored_published')
    .slice(0, 12)
    .map((p) => p.title);
  const opsFeedbacks = Array.isArray(creator?.opsFeedbackNotes)
    ? creator.opsFeedbackNotes.slice(0, 5).map((f) => f.note)
    : [];

  // Build real quote pool (never fabricate fake comments!)
  const realNoteSources = [];
  for (const n of apiNotes.slice(0, 6)) {
    realNoteSources.push({
      noteId: n.noteId || '',
      title: n.title,
      likes: Number(n.likes || 0),
      collected: Number(n.collected || 0),
      comments: Number(n.comments || 0),
      quotes: (n.topComments || []).map((c) => c.content).filter(Boolean).slice(0, 6),
    });
  }
  if (manualNotes.length > 0 || manualComments.length > 0) {
    realNoteSources.unshift({
      noteId: '',
      title: manualNotes[0] || '运营手动粘贴历史笔记反馈',
      likes: 0,
      collected: 0,
      comments: manualComments.length,
      quotes: manualComments.slice(0, 8),
    });
  }

  const allRealQuotes = [
    ...manualComments,
    ...apiNotes.flatMap((n) => (n.topComments || []).map((c) => c.content).filter(Boolean)),
  ];
  const validQuoteSet = new Set(allRealQuotes.map((q) => q.trim()));

  let candidates = [];
  if (canCallLlm(db.llmConfig) && (realNoteSources.length > 0 || opsFeedbacks.length > 0)) {
    try {
      const notesBlock = realNoteSources
        .map(
          (n, idx) =>
            `${idx + 1}. 标题：${n.title}（赞${n.likes}/藏${n.collected}/评${n.comments}）\n   精选真实评论：${
              n.quotes.length > 0 ? n.quotes.map((q) => `「${q}」`).join(' / ') : '（暂无评论）'
            }`
        )
        .join('\n');
      const raw = await callChatCompletion(db.llmConfig, {
        systemPrompt:
          '你是资深小红书 MCN 内容策划。请基于博主的历史高互动笔记和真实评论原话，产出 3~4 张“从内向外”候选选题卡。铁律：1）quotes 只能原样引用下方出现的真实评论原话，严禁编造不存在的评论；若无评论则传 []；2）严禁与已发笔记标题重复；3）紧扣该博主真实赛道，非护肤博主严禁出现护肤词。只返回合法 JSON：{"topics":[{"title":"选题标题(12-26字)","summary":"一句话切口说明","angleType":"高赞续集|评论区高频追问|争议观点回应|痛点深挖","suggestedTitleHook":"建议小红书标题方向(<=20字)","whyThisWorks":"为什么值得拍","originNoteIndex":1,"quotes":["原样引用"]}]}',
        userPrompt: `博主：${creator.name}｜赛道：${digest.niche}｜人设记忆：${
          digest.memories || '暂无'
        }\n已发笔记（避重）：${publishedTitles.join('；') || '暂无'}\n运营复盘备注：${
          opsFeedbacks.join('；') || '暂无'
        }\n历史笔记与真实评论：\n${notesBlock || '（暂无抓取数据）'}`,
        temperature: 0.4,
        timeoutMs: 22_000,
      });
      const parsed = extractJsonObject(raw);
      if (Array.isArray(parsed?.topics)) {
        candidates = parsed.topics
          .slice(0, 5)
          .map((it) => {
            const origin =
              realNoteSources[Math.max(0, Number(it.originNoteIndex || 1) - 1)] ||
              realNoteSources[0] ||
              null;
            const safeQuotes = (Array.isArray(it.quotes) ? it.quotes : [])
              .map((q) => String(q || '').trim())
              .filter((q) => q && (validQuoteSet.has(q) || allRealQuotes.some((r) => r.includes(q))))
              .slice(0, 3);
            return {
              title: sliceChars(String(it.title || '').trim(), 0, 36),
              summary: String(it.summary || it.whyThisWorks || '').trim(),
              angleType: String(it.angleType || '评论区高频追问').trim(),
              suggestedTitleHook: sliceChars(String(it.suggestedTitleHook || '').trim(), 0, 20),
              whyThisWorks: String(it.whyThisWorks || '').trim(),
              sourceEvidence: origin
                ? {
                    originNoteId: origin.noteId || '',
                    originNoteTitle: origin.title,
                    metricsSnapshot: {
                      likes: origin.likes,
                      collected: origin.collected,
                      comments: origin.comments,
                    },
                    quotes: safeQuotes,
                  }
                : undefined,
            };
          })
          .filter((x) => x.title);
      }
    } catch {
      // fall through to deterministic builder
    }
  }

  if (candidates.length === 0) {
    const baseSources = realNoteSources.slice(0, 4);
    if (baseSources.length > 0) {
      candidates = baseSources.map((src, idx) => {
        const q = src.quotes.slice(0, 2);
        const hasQuote = q.length > 0;
        const kw = digest.niche.split(/[|/、，,\s]+/)[0] || '日常实测';
        const angleType = hasQuote
          ? idx % 2 === 0
            ? '评论区高频追问'
            : '争议观点回应'
          : idx === 0
            ? '高赞续集'
            : '痛点深挖';
        const baseTitle = hasQuote
          ? `回应粉丝提问：${sliceChars(q[0].replace(/[？?！!]/g, ''), 0, 18)}`
          : `高互动续集：把「${sliceChars(src.title, 0, 14)}」讲得更透`;
        return {
          title: baseTitle,
          summary: hasQuote
            ? `源自粉丝真实评论追问，顺着「${sliceChars(src.title, 0, 16)}」继续深化实操细节。`
            : `围绕过往高关注笔记「${sliceChars(src.title, 0, 16)}」拆解可抄作业的后续篇。`,
          angleType,
          suggestedTitleHook: sliceChars(
            hasQuote ? `${kw}实话｜回应评论区最多提问` : `${sliceChars(src.title, 0, 12)}续集来了`,
            0,
            20
          ),
          whyThisWorks: hasQuote
            ? '真实评论提问自带搜索词与高完读率，续写最容易触发回访收藏。'
            : '延续账号已验证的高互动切口，保持垂类标签稳定。',
          sourceEvidence: {
            originNoteId: src.noteId || '',
            originNoteTitle: src.title,
            metricsSnapshot: {
              likes: src.likes,
              collected: src.collected,
              comments: src.comments,
            },
            quotes: q,
          },
        };
      });
    } else if (opsFeedbacks.length > 0) {
      candidates = opsFeedbacks.slice(0, 3).map((fb) => ({
        title: `基于复盘延伸：${sliceChars(fb, 0, 20)}`,
        summary: `参考运营历史复盘结论「${fb}」继续放大有效内容方向。`,
        angleType: '痛点深挖',
        suggestedTitleHook: sliceChars(fb, 0, 20),
        whyThisWorks: '历史已发复盘已验证有效，继续深挖风险最低。',
        sourceEvidence: {
          originNoteId: '',
          originNoteTitle: '平台历史复盘备注',
          metricsSnapshot: { likes: 0, collected: 0, comments: 0 },
          quotes: [],
        },
      }));
    } else {
      throw new HttpError(
        400,
        fetchWarning || '暂无可分析的历史笔记或评论数据，请先粘贴 1~3 条近期笔记标题或粉丝评论'
      );
    }
  }

  const created = candidates.map((c) => {
    const topic = {
      id: makeId('tp'),
      orgId,
      creatorId: creator.id,
      sourceType: 'internal_review',
      status: 'candidate',
      title: c.title,
      summary: c.summary,
      angleType: c.angleType,
      suggestedTitleHook: c.suggestedTitleHook || '',
      whyThisWorks: c.whyThisWorks || '',
      priority: 'normal',
      isAd: false,
      ...(c.sourceEvidence ? { sourceEvidence: c.sourceEvidence } : {}),
      createdBy: 'ai',
      createdAt: now,
      updatedAt: now,
    };
    db.contentTopics.unshift(topic);
    return topic;
  });

  return {
    created,
    source: fetchSource,
    warning: fetchWarning,
    sampledNotesCount: apiNotes.length + manualNotes.length,
  };
}

/**
 * ② 从外部寻找（步骤 1）：按博主监控关键词 + 多对标博主 / 单条爆款链接同步外部爆款池（带 24h TTL 缓存）
 */
export async function syncExternalViralPool({
  creator,
  org,
  db,
  manualNoteUrl = '',
  manualTitle = '',
  manualSnippet = '',
  forceRefresh = false,
  cacheHours = 24,
  scope = 'all',
  noteTypeFilter = 'all',
  days = 30,
} = {}) {
  db.externalViralPool = Array.isArray(db.externalViralPool) ? db.externalViralPool : [];
  const orgId = creator?.orgId || org?.id || 'org-individual';
  const nowMs = Date.now();
  const nowLabel = getBeijingNow().label;
  const expiresAt = new Date(nowMs + Math.max(1, Number(cacheHours) || 24) * 3600 * 1000).toISOString();
  const safeScope = scope === 'benchmarks' || scope === 'keywords' ? scope : 'all';
  const safeNoteFilter = noteTypeFilter === 'video' ? 'video' : 'all';
  const safeDays = Math.max(1, Math.min(90, Number(days) || 30));

  const added = [];
  const warnings = [];
  let cacheHits = 0;
  let localCorpusHits = 0;

  const upsertPoolItem = (rawItem) => {
    const key = rawItem.xhsNoteId;
    const existing = db.externalViralPool.find(
      (x) => x.creatorId === creator.id && x.xhsNoteId === key
    );
    if (existing) {
      existing.metrics = rawItem.metrics || existing.metrics;
      existing.title = rawItem.title || existing.title;
      existing.descSnippet = rawItem.descSnippet || existing.descSnippet;
      existing.coverUrl = rawItem.coverUrl || existing.coverUrl;
      existing.noteType = rawItem.noteType || existing.noteType;
      if (rawItem.createTime !== undefined) existing.createTime = rawItem.createTime;
      if (rawItem.timeDesc !== undefined) existing.timeDesc = rawItem.timeDesc;
      if (rawItem.inRecent30Days !== undefined) existing.inRecent30Days = rawItem.inRecent30Days;
      existing.fetchedAt = nowLabel;
      existing.expiresAt = expiresAt;
      return existing;
    }
    const created = {
      id: makeId('vir'),
      orgId,
      creatorId: creator.id,
      ...rawItem,
      fetchedAt: nowLabel,
      expiresAt,
    };
    db.externalViralPool.unshift(created);
    added.push(created);
    return created;
  };

  // Manual single-link / paste entry
  if (manualNoteUrl || manualTitle || manualSnippet) {
    let fetchedSingle = null;
    if (manualNoteUrl) {
      const res = await fetchSingleNoteByUrl({
        noteUrl: manualNoteUrl,
        integrationConfig: db.integrationConfig,
      });
      if (res.ok && res.item) {
        if (res.source === 'local_knowledge_corpus') localCorpusHits += 1;
        fetchedSingle = res.item;
      } else if (res.error) {
        warnings.push(res.error);
      }
    }
    if (fetchedSingle) {
      upsertPoolItem(fetchedSingle);
    } else if (manualTitle || manualSnippet) {
      upsertPoolItem({
        sourceKind: 'manual_url',
        sourceQuery: manualNoteUrl || '手动录入爆款',
        xhsNoteId: `manual-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        noteUrl: manualNoteUrl || '',
        authorNickname: '外部参考内容',
        title: String(manualTitle || manualSnippet).trim().slice(0, 80),
        descSnippet: String(manualSnippet || manualTitle).trim().slice(0, 260),
        coverUrl: '',
        noteType: 'normal',
        metrics: { likes: 0, collected: 0, comments: 0 },
      });
    }
  } else {
    const keywords = Array.isArray(creator?.monitorKeywords) ? creator.monitorKeywords : [];
    const benchmarks = Array.isArray(creator?.benchmarkAccounts) ? creator.benchmarkAccounts : [];

    if (safeScope === 'all' || safeScope === 'keywords') {
      for (const kw of keywords.slice(0, 5)) {
        const cached =
          !forceRefresh &&
          safeNoteFilter !== 'video' &&
          db.externalViralPool.some(
            (x) =>
              x.creatorId === creator.id &&
              x.sourceKind === 'keyword' &&
              x.sourceQuery === kw &&
              x.expiresAt &&
              new Date(x.expiresAt).getTime() > nowMs
          );
        if (cached) {
          cacheHits += 1;
          continue;
        }
        const res = await searchHotNotesByKeyword({
          keyword: kw,
          integrationConfig: db.integrationConfig,
          limit: MAX_KEYWORD_CRAWL,
          noteTypeFilter: safeNoteFilter,
        });
        if (res.ok) {
          if (res.source === 'local_knowledge_corpus') localCorpusHits += 1;
          for (const it of res.items.slice(0, MAX_KEYWORD_CRAWL)) upsertPoolItem(it);
        } else if (res.error) {
          warnings.push(`关键词「${kw}」：${res.error}`);
        }
      }
    }

    if (safeScope === 'all' || safeScope === 'benchmarks') {
      for (const bm of benchmarks.slice(0, MAX_BENCHMARK_ACCOUNTS)) {
        const bmQuery = bm.nickname || bm.rawInput;
        const cached =
          !forceRefresh &&
          db.externalViralPool.some(
            (x) =>
              x.creatorId === creator.id &&
              x.sourceKind === 'benchmark_account' &&
              x.sourceQuery === bmQuery &&
              x.expiresAt &&
              new Date(x.expiresAt).getTime() > nowMs
          );
        if (cached) {
          cacheHits += 1;
          continue;
        }
        const res = await fetchBenchmarkAccountTopNotes({
          benchmarkAccount: bm,
          db,
          integrationConfig: db.integrationConfig,
          limit: 12,
          days: safeDays,
          forceRefresh,
        });
        if (res.ok) {
          if (res.source === 'local_knowledge_corpus') localCorpusHits += 1;
          if (res.xhsUserId) bm.xhsUserId = res.xhsUserId;
          bm.lastSyncedAt = nowLabel;
          for (const it of res.items) upsertPoolItem(it);
        } else if (res.error) {
          warnings.push(`对标博主「${bmQuery}」：${res.error}`);
        }
      }
    }
  }

  db.externalViralPool = db.externalViralPool.slice(0, 300);
  const creatorPool = db.externalViralPool.filter((x) => x.creatorId === creator.id);
  return {
    addedCount: added.length,
    cacheHits,
    localCorpusHits,
    warnings,
    pool: creatorPool,
  };
}

/**
 * ② 从外部寻找（步骤 2）：AI 提取爆点公式 + 结合博主人设记忆库防抄袭二创生成新选题
 */
export async function analyzeAndRewriteExternalTopics({
  creator,
  org,
  db,
  viralItemIds = [],
} = {}) {
  db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
  db.externalViralPool = Array.isArray(db.externalViralPool) ? db.externalViralPool : [];
  const orgId = creator?.orgId || org?.id || 'org-individual';
  const now = getBeijingNow().label;
  const digest = getCreatorPersonaDigest(creator, org);

  const selectedIds = new Set(Array.isArray(viralItemIds) ? viralItemIds.map(String) : []);
  const poolItems = db.externalViralPool
    .filter((x) => x.creatorId === creator.id && (selectedIds.size === 0 || selectedIds.has(x.id)))
    .slice(0, 6);

  if (poolItems.length === 0) {
    throw new HttpError(400, '外部爆款池暂无可分析的笔记，请先同步监控关键词/对标博主或手动录入爆款');
  }

  let rewritten = [];
  if (canCallLlm(db.llmConfig)) {
    try {
      const refText = poolItems
        .map(
          (v, idx) =>
            `${idx + 1}. [id:${v.id}] ${v.title}（${v.authorNickname || '匿名'} · 赞${
              v.metrics?.likes || 0
            }/藏${v.metrics?.collected || 0}）摘要：${v.descSnippet || '无'}`
        )
        .join('\n');
      const raw = await callChatCompletion(db.llmConfig, {
        systemPrompt:
          '你是小红书爆款拆解专家。请提炼参考爆款的“爆点公式”（只学结构，严禁抄原句原案例），再结合该博主人设记忆与拍摄底线，防抄袭二创 3~4 个专属新选题。非护肤垂类严禁出现护肤词。只返回合法 JSON：{"topics":[{"viralIndex":1,"title":"二创专属新选题(12-26字)","summary":"一句话说明","angleType":"反差避雷|清单盘点|场景共鸣|对比揭秘","suggestedTitleHook":"建议标题(<=20字)","differentiationNote":"与原爆款的二创差异点","viralFormula":{"emotionHook":"情绪钩子","titleTemplate":"句式模板","structureSteps":["开头","主体","结尾"],"saveCommentTrigger":"赞藏评触发点"}}]}',
        userPrompt: `博主：${creator.name}｜赛道：${digest.niche}\n人设记忆：${
          digest.memories || '暂无'
        }\n拍摄底线：${digest.boundarySummary}\n参考外部爆款：\n${refText}`,
        temperature: 0.55,
        timeoutMs: 24_000,
      });
      const parsed = extractJsonObject(raw);
      if (Array.isArray(parsed?.topics)) {
        rewritten = parsed.topics
          .slice(0, 5)
          .map((it) => {
            const src =
              poolItems[Math.max(0, Number(it.viralIndex || 1) - 1)] || poolItems[0];
            const vf = it.viralFormula || {};
            return {
              src,
              title: sliceChars(String(it.title || '').trim(), 0, 36),
              summary: String(it.summary || '').trim(),
              angleType: String(it.angleType || '爆款结构二创').trim(),
              suggestedTitleHook: sliceChars(String(it.suggestedTitleHook || '').trim(), 0, 20),
              differentiationNote: String(it.differentiationNote || '').trim(),
              viralFormula: {
                emotionHook: String(vf.emotionHook || '反差避雷 + 真实大实话').trim(),
                titleTemplate: String(vf.titleTemplate || '人群痛点 + 反常识结论 + 结果').trim(),
                structureSteps:
                  Array.isArray(vf.structureSteps) && vf.structureSteps.length > 0
                    ? vf.structureSteps.map(String).slice(0, 4)
                    : ['前 3 行直接抛反差结论', '中间 3 条实操细节或对比', '结尾给省流判断 + 提问'],
                saveCommentTrigger: String(vf.saveCommentTrigger || '省流清单引收藏，结尾二选一引评论').trim(),
              },
            };
          })
          .filter((x) => x.title);
      }
    } catch {
      // deterministic fallback below
    }
  }

  if (rewritten.length === 0) {
    const kw = digest.niche.split(/[|/、，,\s]+/)[0] || '垂直赛道';
    rewritten = poolItems.slice(0, 4).map((src, idx) => {
      const patterns = ['反差避雷', '清单盘点', '真实对比', '新手省流'];
      const vf = src.viralFormula || {
        emotionHook: '先说一句反常识大实话，制造停刷反差',
        titleTemplate: `${kw}别再踩坑了！这 3 点直接说透`,
        structureSteps: [
          '开头用 1 句真实踩坑场景抓注意力',
          `主体结合「${creator.name}」的${digest.niche}视角拆 3 个细节`,
          '结尾列出不适合人群并引导评论区互动',
        ],
        saveCommentTrigger: '可执行清单拉收藏，低门槛提问拉评论',
      };
      return {
        src,
        title: `二创${patterns[idx % patterns.length]}：${kw}怎么选才不交智商税`,
        summary: `提炼参考爆款「${sliceChars(src.title, 0, 16)}」的情绪结构，按「${creator.name}」${digest.boundarySummary}底线重做原创切口。`,
        angleType: patterns[idx % patterns.length],
        suggestedTitleHook: sliceChars(`${kw}避坑｜${patterns[idx % patterns.length]}版`, 0, 20),
        differentiationNote: `保留原爆款的「${vf.emotionHook}」骨架，完全替换为「${creator.name}」本人真实场景与口吻，避免雷同。`,
        viralFormula: vf,
      };
    });
  }

  const created = rewritten.map((item) => {
    item.src.viralFormula = item.viralFormula;
    const topic = {
      id: makeId('tp'),
      orgId,
      creatorId: creator.id,
      sourceType: 'external_viral',
      status: 'candidate',
      title: item.title,
      summary: item.summary,
      angleType: item.angleType,
      suggestedTitleHook: item.suggestedTitleHook,
      priority: 'normal',
      isAd: false,
      viralRef: {
        sourceNoteId: item.src.xhsNoteId,
        noteUrl: item.src.noteUrl || '',
        originTitle: item.src.title,
        authorNickname: item.src.authorNickname || '',
        likes: Number(item.src.metrics?.likes || 0),
        viralFormula: item.viralFormula,
        differentiationNote: item.differentiationNote,
      },
      createdBy: 'ai',
      createdAt: now,
      updatedAt: now,
    };
    db.contentTopics.unshift(topic);
    return topic;
  });

  return { created, pool: db.externalViralPool.filter((x) => x.creatorId === creator.id) };
}

function deterministicParseAdBrief(rawText) {
  const text = String(rawText || '').trim();
  const extractField = (labelRe) => {
    const m = text.match(labelRe);
    return m ? m[1].replace(/[。；;]+$/, '').trim() : '';
  };
  const splitList = (val) =>
    String(val || '')
      .split(/[,，、;；/|\n]+/)
      .map((s) => s.replace(/^#/, '').trim())
      .filter(Boolean);

  const brandName = extractField(/(?:品牌|客户|甲方)[：:\s]*([^\n，,。；;]+)/);
  const productName = extractField(/(?:产品|项目|单品|服务)[：:\s]*([^\n，,。；;]+)/);
  const sellingRaw = extractField(/(?:卖点|核心利益点|亮点)[：:\s]*([^\n]+)/);
  const kwRaw = extractField(/(?:必带词|关键词|话题|标签|必带)[：:\s]*([^\n]+)/);
  const forbidRaw = extractField(/(?:禁词|违禁词|不要提|避开|禁止)[：:\s]*([^\n]+)/);
  const draftDateMatch = text.match(/(?:交稿|初稿|提交)[^\n\d]{0,8}(\d{4}-\d{2}-\d{2}|\d{1,2}月\d{1,2}[日号])/);
  const pubDateMatch = text.match(/(?:发布|上线|发帖)[^\n\d]{0,8}(\d{4}-\d{2}-\d{2}|\d{1,2}月\d{1,2}[日号])/);

  const hashTags = [...text.matchAll(/#([^\s#,，。；;]+)/g)].map((m) => m[1]).slice(0, 6);
  const normalizeDateToken = (tok) => {
    if (!tok) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(tok)) return tok;
    const cn = tok.match(/(\d{1,2})月(\d{1,2})/);
    if (cn) {
      const y = new Date().getFullYear();
      return `${y}-${String(cn[1]).padStart(2, '0')}-${String(cn[2]).padStart(2, '0')}`;
    }
    return '';
  };

  return {
    brandName: brandName || '客户品牌',
    productName: productName || '主推合作产品',
    sellingPoints: splitList(sellingRaw).slice(0, 5),
    mustIncludeKeywords: [...new Set([...splitList(kwRaw), ...hashTags])].slice(0, 8),
    forbiddenWords: splitList(forbidRaw).slice(0, 12),
    adTone: /科普/.test(text)
      ? '科普植入'
      : /测评|对比/.test(text)
        ? '真实测评'
        : /硬广|直推/.test(text)
          ? '硬广直推'
          : '软广种草',
    draftDeadline: normalizeDateToken(draftDateMatch?.[1] || ''),
    publishDeadline: normalizeDateToken(pubDateMatch?.[1] || ''),
  };
}

/**
 * ③ 任务式广告：粘贴客户原始 Brief -> AI 结构化拆解
 */
export async function parseAdBriefText({ rawBriefText, db } = {}) {
  const raw = String(rawBriefText || '').trim();
  if (!raw) throw new HttpError(400, '请先粘贴客户原始商单 Brief 需求');

  const fallback = deterministicParseAdBrief(raw);
  if (!canCallLlm(db?.llmConfig)) {
    return { ...fallback, parsedBy: 'rule_fallback' };
  }
  try {
    const out = await callChatCompletion(db.llmConfig, {
      systemPrompt:
        '你是 MCN 商单媒介专家。请把客户在微信发来的原始商单 Brief 拆解为结构化 JSON，不要编造原文不存在的日期或禁词。字段：brandName, productName, sellingPoints(最多5条), mustIncludeKeywords(最多8个), forbiddenWords(最多12个), adTone("软广种草"|"真实测评"|"科普植入"|"硬广直推"), draftDeadline(YYYY-MM-DD或""), publishDeadline(YYYY-MM-DD或"")。只输出合法 JSON。',
      userPrompt: raw,
      temperature: 0.1,
      timeoutMs: 18_000,
    });
    const parsed = extractJsonObject(out);
    if (!parsed || typeof parsed !== 'object') {
      return { ...fallback, parsedBy: 'rule_fallback' };
    }
    return {
      brandName: String(parsed.brandName || fallback.brandName).trim(),
      productName: String(parsed.productName || fallback.productName).trim(),
      sellingPoints: Array.isArray(parsed.sellingPoints) && parsed.sellingPoints.length > 0
        ? parsed.sellingPoints.map(String).filter(Boolean).slice(0, 5)
        : fallback.sellingPoints,
      mustIncludeKeywords:
        Array.isArray(parsed.mustIncludeKeywords) && parsed.mustIncludeKeywords.length > 0
          ? [...new Set(parsed.mustIncludeKeywords.map((s) => String(s).replace(/^#/, '').trim()).filter(Boolean))].slice(0, 8)
          : fallback.mustIncludeKeywords,
      forbiddenWords: Array.isArray(parsed.forbiddenWords)
        ? parsed.forbiddenWords.map(String).filter(Boolean).slice(0, 12)
        : fallback.forbiddenWords,
      adTone: String(parsed.adTone || fallback.adTone).trim(),
      draftDeadline: String(parsed.draftDeadline || fallback.draftDeadline || '').trim(),
      publishDeadline: String(parsed.publishDeadline || fallback.publishDeadline || '').trim(),
      parsedBy: 'llm',
    };
  } catch {
    return { ...fallback, parsedBy: 'rule_fallback' };
  }
}

/**
 * ③ 任务式广告：创建商单批次 + 单/多博主差异化防撞车商单选题（创建即 selected + isAd + urgent）
 */
export async function createAdCampaignAndTopics({
  org,
  creators = [],
  rawBriefText = '',
  adBrief,
  startDate,
  durationDays = 1,
  differentiateAngles = true,
  createdBy = '运营',
  db,
} = {}) {
  if (!org) throw new HttpError(400, '未找到对应机构');
  if (!Array.isArray(creators) || creators.length === 0) {
    throw new HttpError(400, '请至少勾选 1 位执行博主');
  }
  db.adCampaigns = Array.isArray(db.adCampaigns) ? db.adCampaigns : [];
  db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
  pruneExpiredCandidateTopics(db);

  const windowInfo = normalizeDurationWindow(startDate, durationDays);
  const todayStr = getTodayDateStr();
  for (const c of creators) {
    const quota = getDailyTopicQuotaState(db, c.id, true, todayStr);
    if (quota.remaining <= 0) {
      throw new HttpError(400, `博主「${c.name}」今日商单选题已达 10 个上限，请先删除不满意的候选后再试`);
    }
  }

  const now = getBeijingNow().label;
  const normalizedBrief = {
    brandName: String(adBrief?.brandName || '客户品牌').trim(),
    productName: String(adBrief?.productName || '主推合作产品').trim(),
    sellingPoints: Array.isArray(adBrief?.sellingPoints)
      ? adBrief.sellingPoints.map((s) => String(s).trim()).filter(Boolean).slice(0, 5)
      : [],
    mustIncludeKeywords: Array.isArray(adBrief?.mustIncludeKeywords)
      ? [...new Set(adBrief.mustIncludeKeywords.map((s) => String(s).replace(/^#/, '').trim()).filter(Boolean))].slice(0, 8)
      : [],
    forbiddenWords: Array.isArray(adBrief?.forbiddenWords)
      ? [...new Set(adBrief.forbiddenWords.map((s) => String(s).trim()).filter(Boolean))].slice(0, 12)
      : [],
    adTone: String(adBrief?.adTone || '软广种草').trim(),
    draftDeadline: String(adBrief?.draftDeadline || '').trim(),
    publishDeadline: String(adBrief?.publishDeadline || '').trim(),
  };

  const campaignId = makeId('adc');
  const anglePresets = [
    { label: '避坑实测对比', desc: '先抛常见痛点误区，再用真实体验自然带出产品差异化卖点' },
    { label: '高频日常场景植入', desc: '放进通勤/居家真实使用时刻，轻量化带出核心利益点' },
    { label: '省流清单盘点', desc: '用实用合集/选型角度切入，将本品作为关键推荐位呈现' },
    { label: '一线从业者大实话', desc: '从本职经验客观聊选品标准，顺理成章切入品牌卖点' },
    { label: '反差体验记录', desc: '先聊顾虑或小挑剔，再交代实际用下来的真香拐点' },
  ];

  let customAngles = [];
  if (creators.length > 1 && differentiateAngles && canCallLlm(db.llmConfig)) {
    try {
      const creatorLines = creators
        .map((c, i) => `${i + 1}. ${c.name}（赛道：${c.niche || org.industry}）`)
        .join('\n');
      const raw = await callChatCompletion(db.llmConfig, {
        systemPrompt:
          '你是 MCN 商单总策划。同一份广告 Brief 派给多名博主，请分别为每位博主生成互不撞车的差异化切口。只输出合法 JSON：{"angles":[{"index":1,"angleType":"4-8字","title":"12-26字商单选题","summary":"一句话切口"}]}',
        userPrompt: `品牌：${normalizedBrief.brandName}｜产品：${normalizedBrief.productName}\n卖点：${normalizedBrief.sellingPoints.join('；')}\n语气：${normalizedBrief.adTone}\n执行博主：\n${creatorLines}`,
        temperature: 0.5,
        timeoutMs: 20_000,
      });
      const parsed = extractJsonObject(raw);
      if (Array.isArray(parsed?.angles)) customAngles = parsed.angles;
    } catch {
      customAngles = [];
    }
  }

  const batchId = makeId('tb');
  const topics = creators.map((creator, idx) => {
    const preset = anglePresets[(differentiateAngles ? idx : 0) % anglePresets.length];
    const aiAngle = differentiateAngles
      ? customAngles.find((a) => Number(a.index) === idx + 1) || null
      : null;
    const angleType = String(aiAngle?.angleType || preset.label).trim();
    const title = sliceChars(
      String(
        aiAngle?.title ||
          `【商单】${normalizedBrief.productName} · ${angleType}`
      ).trim(),
      0,
      36
    );
    const summary = String(
      aiAngle?.summary ||
        (differentiateAngles
          ? `面向「${creator.name}」的差异化切口：${preset.desc}（${normalizedBrief.adTone}）。`
          : `${preset.desc}（${normalizedBrief.adTone}）。`)
    ).trim();
    const topic = {
      id: makeId('tp'),
      orgId: org.id,
      creatorId: creator.id,
      sourceType: 'ad_task',
      status: 'selected',
      title,
      summary,
      angleType,
      suggestedTitleHook: sliceChars(`${normalizedBrief.productName}${angleType.slice(0, 6)}`, 0, 20),
      priority: 'urgent',
      isAd: true,
      topicDateStr: todayStr,
      confirmedDateStr: todayStr,
      confirmedAt: now,
      startDate: windowInfo.startDate,
      endDate: windowInfo.endDate,
      durationDays: windowInfo.durationDays,
      batchId,
      adCampaignId: campaignId,
      adBrief: normalizedBrief,
      createdBy,
      createdAt: now,
      updatedAt: now,
    };
    db.contentTopics.unshift(topic);
    return topic;
  });

  const campaign = {
    id: campaignId,
    orgId: org.id,
    brandName: normalizedBrief.brandName,
    productName: normalizedBrief.productName,
    rawBriefText: String(rawBriefText || '').trim(),
    adBrief: normalizedBrief,
    assignedCreatorIds: creators.map((c) => c.id),
    topicIds: topics.map((t) => t.id),
    status: 'active',
    createdBy,
    createdAt: now,
    updatedAt: now,
  };
  db.adCampaigns.unshift(campaign);
  return { campaign, topics };
}

export function getCleanNichePrefix(rawNiche, maxChars = 8) {
  const seg = String(rawNiche || '')
    .split(/[|/｜、，,\s]+/)
    .map((s) => s.trim())
    .find(Boolean);
  const clean = (seg || '日常分享').replace(/[/｜|、，,：:\s]+$/g, '').trim();
  return sliceChars(clean || '日常分享', 0, maxChars).replace(/[/｜|、，,：:\s]+$/g, '').trim() || '日常分享';
}

function formatOrchestratedStepsToInstruction(steps, fallbackText = '') {
  if (!Array.isArray(steps) || steps.length === 0) return String(fallbackText || '').trim();
  if (steps.length === 1) {
    const s = steps[0];
    const action = String(s.action || fallbackText || '').trim();
    const deliverable = String(s.deliverable || '').trim();
    return deliverable && !action.includes(deliverable)
      ? `${action}（交付：${deliverable}）`
      : action;
  }
  return steps
    .map((s, idx) => {
      const no = Number(s.stepNo || idx + 1);
      const title = String(s.title || `步骤 ${no}`).trim();
      const action = String(s.action || '').trim();
      const deliverable = String(s.deliverable || '').trim();
      return `步骤 ${no}（${title}）：${action}${deliverable ? ` → 交付：${deliverable}` : ''}`;
    })
    .join('\n');
}

function sanitizeBoundaryText(text, { canShowFace, canRecordVoice }) {
  let out = String(text || '').trim();
  if (!canRecordVoice) {
    out = out
      .replace(/录\s*\d*\s*秒?\s*(?:语音|原声|口播)/g, '打字补充真实感受')
      .replace(/语音原声|语音/g, '文字体验')
      .replace(/口述/g, '文字写下');
  }
  if (!canShowFace) {
    out = out.replace(/正面露脸|露脸出镜|真人出镜/g, '不露脸（手部/桌面/物件第一视角）');
  }
  return out;
}

function normalizeOrchestratedSteps(rawSteps, { fallbackSteps, canShowFace, canRecordVoice }) {
  const arr = Array.isArray(rawSteps) ? rawSteps : [];
  const clean = arr
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const title = sanitizeBoundaryText(sliceChars(String(item.title || `步骤 ${idx + 1}`).trim(), 0, 20), {
        canShowFace,
        canRecordVoice,
      });
      const action = sanitizeBoundaryText(String(item.action || '').trim(), {
        canShowFace,
        canRecordVoice,
      });
      const deliverable = sanitizeBoundaryText(sliceChars(String(item.deliverable || '').trim(), 0, 48), {
        canShowFace,
        canRecordVoice,
      });
      if (!action && !title) return null;
      return {
        stepNo: idx + 1,
        title: title || `步骤 ${idx + 1}`,
        action: action || title,
        deliverable: deliverable || '提交真实画面与简要感受',
      };
    })
    .filter(Boolean)
    .slice(0, 4);
  return clean.length > 0 ? clean : fallbackSteps;
}

/**
 * v3.4.0 任务编排：大模型基于「原博主上下文 → 本篇笔记目标 → 缺口分析 → 编排 1 个可执行任务（1 任务 = 1 篇笔记）」
 */
export async function suggestContentPlanForTopic({
  topic,
  creator,
  org,
  db,
  contentFormat = 'image_post',
} = {}) {
  const digest = getCreatorPersonaDigest(creator, org);
  const accountPlan = creator?.accountPlan && typeof creator.accountPlan === 'object' ? creator.accountPlan : {};
  const bloggerGoals = creator?.onboardingProfile?.bloggerGoals || null;
  const b = creator?.onboardingProfile?.boundaries || {};
  const canRecordVoice = b.canRecordVoice !== false;
  const canShowFace = b.canShowFace === true;
  const canShootWorkplace = b.canShootWorkplace !== false;
  const boundariesApplied = [
    canShowFace ? '可真人露脸' : '不露脸',
    canRecordVoice ? '可录语音' : '仅打字不出声',
    canShootWorkplace ? '可拍门店/现场' : '仅居家/桌面',
  ];
  const format = contentFormat === 'video_script' ? 'video_script' : 'image_post';
  const cleanNiche = getCleanNichePrefix(digest.niche, 8);
  const nowLabel = getBeijingNow().label;

  const adKeywords = Array.isArray(topic?.adBrief?.mustIncludeKeywords)
    ? topic.adBrief.mustIncludeKeywords
    : [];
  const defaultKeywords = Array.isArray(creator?.defaultKeywords) ? creator.defaultKeywords : [];
  const targetKeywords = [...new Set([...adKeywords, ...defaultKeywords])].slice(0, 6);

  // Build creator recent real published notes context (corpus + recent platform posts)
  const corpusRes = getCreatorRecent30DayNotesWithComments({ creator, db, days: 30 });
  const recentCorpusNotes = (Array.isArray(corpusRes?.notes) ? corpusRes.notes : []).slice(0, 8);
  const pastNotesContext = recentCorpusNotes.map((n) => ({
    noteId: String(n.noteId || '').trim() || undefined,
    title: sliceChars(String(n.title || '历史笔记').trim(), 0, 36),
    descSnippet: sliceChars(String(n.fullDesc || n.desc || '').replace(/\s+/g, ' ').trim(), 0, 100),
    likes: Number(n.likes || 0),
    commentSample: sliceChars(
      String(n.topComments?.[0]?.content || '').replace(/\s+/g, ' ').trim(),
      0,
      50
    ),
  }));
  if (pastNotesContext.length < 3 && Array.isArray(db?.xhsPosts)) {
    const platformPosts = db.xhsPosts
      .filter(
        (p) =>
          p &&
          p.creatorId === creator?.id &&
          (p.publishStatus === 'monitored_published' ||
            p.publishStatus === 'published' ||
            p.publishStatus === 'ready_to_publish') &&
          String(p.title || '').trim()
      )
      .slice(0, 4);
    for (const p of platformPosts) {
      if (pastNotesContext.length >= 8) break;
      if (pastNotesContext.some((x) => x.title === p.title)) continue;
      pastNotesContext.push({
        title: sliceChars(String(p.title).trim(), 0, 36),
        descSnippet: sliceChars(String(p.body || '').replace(/\s+/g, ' ').trim(), 0, 100),
        likes: Number(p.metrics?.likes || 0),
        commentSample: '',
      });
    }
  }
  const pastNotesUsed = pastNotesContext.slice(0, 6).map((n) => ({
    ...(n.noteId ? { noteId: n.noteId } : {}),
    title: n.title,
    ...(n.likes ? { likes: n.likes } : {}),
    ...(n.commentSample ? { commentSample: n.commentSample } : {}),
  }));

  const positioningText = [
    accountPlan.positioningTitle ? `账号定位：${accountPlan.positioningTitle}` : '',
    accountPlan.whatWeBuild ? `方向：${sliceChars(accountPlan.whatWeBuild, 0, 60)}` : '',
    Array.isArray(accountPlan.contentPillars) && accountPlan.contentPillars.length > 0
      ? `支柱：${accountPlan.contentPillars
          .map((p) => (typeof p === 'string' ? p : p?.title || p?.name || ''))
          .filter(Boolean)
          .slice(0, 3)
          .join('、')}`
      : '',
  ]
    .filter(Boolean)
    .join('；');

  const goalsText = bloggerGoals
    ? [
        bloggerGoals.targetFans ? `目标粉丝 ${bloggerGoals.targetFans}` : '',
        bloggerGoals.targetMonthlyIncome ? `目标月收 ${bloggerGoals.targetMonthlyIncome}` : '',
        typeof bloggerGoals.wantPrivateLive === 'boolean'
          ? bloggerGoals.wantPrivateLive
            ? '希望做私域直播'
            : '暂不做私域直播'
          : '',
      ]
        .filter(Boolean)
        .join('、')
    : '';

  const contextParts = [
    `博主「${creator?.name || '博主'}」深耕「${cleanNiche}」赛道`,
    positioningText || (digest.personaNotes ? `人设：${sliceChars(digest.personaNotes, 0, 60)}` : ''),
    pastNotesContext.length > 0
      ? `近 30 天已参考 ${pastNotesContext.length} 篇过往笔记`
      : '暂无近期笔记记录，按人设档案与入驻目标推演',
    `拍摄底线：${boundariesApplied.join('、')}`,
  ].filter(Boolean);
  const fallbackContextSummary = `${contextParts.join('；')}。`;

  const noteGoalText = `产出 1 篇「${format === 'video_script' ? '口播视频脚本' : '小红书图文笔记'}」，围绕「${sliceChars(
    topic?.title || '本期主题',
    0,
    24
  )}」${topic?.whyThisWorks ? `（${sliceChars(topic.whyThisWorks, 0, 42)}）` : ''}${
    topic?.isAd && topic?.adBrief?.productName
      ? `，自然融入「${topic.adBrief.productName}」核心卖点并规避禁词`
      : ''
  }。`;

  const isComplexTopic = Boolean(
    topic?.isAd ||
      /实测|对比|教程|前后对比|合集|拆解|避坑|测评|步骤|流程|改造|搭配|开箱|种草|清单|复盘/.test(
        `${topic?.title || ''} ${topic?.summary || ''} ${topic?.whyThisWorks || ''}`
      )
  );
  const complexity = isComplexTopic ? 'orchestrated' : 'simple';
  const complexityReason = topic?.isAd
    ? '商单内容需兼顾真实使用画面、卖点自然表达与合规细节，建议拆为有序步骤一次收齐。'
    : isComplexTopic
      ? '该主题涉及多角度佐证或对比细节，分步采集可避免只拍一张图导致成稿空洞。'
      : '目标聚焦单一场景或真实看法，1 步即可收齐所需核心素材并直出成稿。';

  const voiceStepPhrase = canRecordVoice
    ? '录 15~20 秒语音（或打字）说 1~2 句真实体感'
    : '打字写 2 句真实体感与结论（无需录音）';
  const sceneStepPhrase = canShowFace
    ? '可自然出镜或拍手部/产品特写'
    : '不露脸，仅拍手部/桌面/物件第一视角';
  const placePhrase = canShootWorkplace ? '日常桌面或门店现场光线充足处' : '居家自然光桌面';

  const fallbackSteps = isComplexTopic
    ? [
        {
          stepNo: 1,
          title: '拍核心场景与细节',
          action: `在${placePhrase}拍摄 1~2 张「${sliceChars(topic?.title || '主题', 0, 14)}」关键对比或上手画面（${sceneStepPhrase}）。`,
          deliverable: '1~2 张清晰无水印实拍原图',
        },
        {
          stepNo: 2,
          title: topic?.isAd ? '补充卖点真实体验' : '补充踩坑/对比细节',
          action: `${voiceStepPhrase}，说清「以前遇到什么问题 → 实际用下来的真实感受」${
            topic?.isAd && topic?.adBrief?.productName
              ? `，自然带到「${topic.adBrief.productName}」的使用场景`
              : ''
          }。`,
          deliverable: canRecordVoice ? '15 秒语音或 2 句文字' : '2 句真实体验文字',
        },
        ...(topic?.isAd
          ? [
              {
                stepNo: 3,
                title: '补齐合规与细节图',
                action: `补拍 1 张产品包装/质地近景原图，避免出现夸大疗效或禁词表述。`,
                deliverable: '1 张产品细节原图',
              },
            ]
          : []),
      ]
    : [
        {
          stepNo: 1,
          title: '一次收齐画面与真实感受',
          action: `在${placePhrase}拍 ${format === 'video_script' ? '1 张场景图' : '1~2 张实拍图'}（${sceneStepPhrase}），并${voiceStepPhrase}。`,
          deliverable:
            format === 'video_script'
              ? canRecordVoice
                ? '1 张场景图 + 1 段真实口述'
                : '1 张场景图 + 2 句真实文字'
              : canRecordVoice
                ? '1~2 张原图 + 1 句真实感受'
                : '1~2 张原图 + 2 句真实文字',
        },
      ];

  const fallbackGapAnalysis = pastNotesContext.length > 0
    ? `过往笔记已沉淀出你的表达风格与关注点，但要写好「${sliceChars(
        topic?.title || '本篇主题',
        0,
        18
      )}」仍缺少本次主题对应的${
        isComplexTopic ? '新实拍对比画面与第一手体验细节' : '新鲜实拍画面与 1 句真实看法'
      }，需通过下方编排任务一次补齐。`
    : `目前暂无可复用的近期笔记素材，要达成「${sliceChars(
        topic?.title || '本篇主题',
        0,
        18
      )}」的真实感成稿目标，缺少可核验的原图与一手体验表达，需通过下方任务补齐。`;

  const llmConfigured = canCallLlm(db?.llmConfig);
  const fallbackTaskTitle = isComplexTopic
    ? sliceChars(`完成「${sliceChars(topic?.title || '选题', 0, 12)}」分步素材采集`, 0, 28)
    : format === 'video_script'
      ? sliceChars(`拍 1 张场景图并补充「${sliceChars(topic?.title || '选题', 0, 10)}」感受`, 0, 28)
      : sliceChars(`拍 2 张「${sliceChars(topic?.title || '选题', 0, 10)}」实拍并说感受`, 0, 28);

  const fallbackPlan = {
    contentFormat: format,
    contextSummary: fallbackContextSummary,
    pastNotesUsed,
    boundariesApplied,
    noteGoal: noteGoalText,
    gapAnalysis: fallbackGapAnalysis,
    complexity,
    complexityReason,
    orchestratedSteps: fallbackSteps,
    angle: topic?.summary || `从「${creator?.name || '博主'}」视角把「${topic?.title}」讲成真实大白话`,
    outlinePoints:
      format === 'video_script'
        ? [
            '黄金 3 秒抛反差或高频误区，让人停下来',
            '用 2 个亲身细节讲透核心观点与结论',
            topic?.isAd ? '自然植入商单核心卖点并规避禁词' : '给出可直接照做的一句话总结',
            '结尾用二选一低门槛提问承接评论',
          ]
        : [
            `首图清晰交代「${sliceChars(topic?.title || '主题', 0, 14)}」场景与反差感`,
            '正文 1–2 段用口语讲清真实经历或踩坑对比',
            topic?.isAd ? '自然融入品牌核心卖点与必带关键词' : '提炼 3 点省流清单方便收藏',
            '结尾留互动问题，把评论区热度接起来',
          ],
    coverDirection: `${sliceChars(topic?.suggestedTitleHook || topic?.title || '真实实测', 0, 16)}（干净实拍 + 极简大字）`,
    targetStyleBlogger:
      creator?.defaultBenchmarkBlogger ||
      creator?.benchmarkAccounts?.[0]?.nickname ||
      '自然口语真实风',
    targetKeywords: targetKeywords.length > 0 ? targetKeywords : [cleanNiche],
    titleDraft: sliceChars(topic?.suggestedTitleHook || topic?.title || '本期小红书笔记', 0, 20),
    taskTitle: sanitizeBoundaryText(fallbackTaskTitle, { canShowFace, canRecordVoice }),
    taskInstruction: formatOrchestratedStepsToInstruction(fallbackSteps),
    requireImage: format === 'image_post',
    minImages: format === 'image_post' ? (isComplexTopic ? 2 : 1) : 0,
    requireTextOrVoice: true,
    rewardTokens: topic?.isAd ? 50 : 35,
    usedLlm: false,
    llmProvider: 'rule_fallback',
    llmWarning: llmConfigured
      ? '大模型响应超时或格式异常，已临时切换规则兜底（未经过大模型思考），可点击重新思考'
      : '当前未配置或未启用大模型密钥，已用规则兜底编排（未经过大模型思考）',
    generatedAt: nowLabel,
  };

  if (!llmConfigured) {
    return fallbackPlan;
  }

  try {
    const notesPromptLines =
      pastNotesContext.length > 0
        ? pastNotesContext
            .map(
              (n, i) =>
                `${i + 1}. 《${n.title}》（赞 ${n.likes}）${n.descSnippet ? ` 摘要：${n.descSnippet}` : ''}${
                  n.commentSample ? `｜评论样本：「${n.commentSample}」` : ''
                }`
            )
            .join('\n')
        : '暂无近期笔记记录';

    const adPrompt = topic?.isAd
      ? `商单要求：品牌「${topic?.adBrief?.brandName || ''}」｜产品「${topic?.adBrief?.productName || ''}」｜卖点：${(
          topic?.adBrief?.sellingPoints || []
        ).join('；')}｜必带词：${(topic?.adBrief?.mustIncludeKeywords || []).join('、')}｜禁词：${(
          topic?.adBrief?.forbiddenWords || []
        ).join('、')}`
      : '非商单（日常内容）';

    const systemPrompt = [
      '你是资深小红书内容总编与任务编排专家。',
      '请严格按「原博主上下文 → 本篇笔记目标 → 还缺什么（缺口分析）→ 编排 1 个可执行任务（严格 1 任务 = 1 篇笔记）」进行深度思考。',
      '硬性约束：',
      '1. 全程纯中文，严禁夹杂英文缩写（如 Brief/DDL/MCN/Top 等）；给博主看的 taskTitle 和 taskInstruction 必须直白具体，不讲内部策略词。',
      '2. 必须 100% 遵守博主拍摄底线（不露脸绝不要求露脸；仅打字不出声绝不要求录语音；仅居家/桌面绝不要求去门店）。',
      '3. 复杂度自主判断：如果目标简单单一，设 complexity="simple" 且 orchestratedSteps 仅放 1 步；如果涉及对比、多角度佐证、实测流程或商单卖点植入，设 complexity="orchestrated" 且在 orchestratedSteps 中编排 2~4 个有序步骤（仍在同一个任务内一次性交付）。',
      '4. 只输出合法 JSON，结构如下：',
      '{"contextSummary":"2句话总结原博主定位与过往风格","noteGoal":"1句话说明本篇笔记要达成什么","gapAnalysis":"1-2句话说明从已有上下文到目标还缺什么必须由博主补齐的真实素材或体验","complexity":"simple或orchestrated","complexityReason":"1句话说明为何简单/需分步","orchestratedSteps":[{"stepNo":1,"title":"步骤短标题","action":"具体动作","deliverable":"交付物"}],"titleDraft":"<=20字小红书标题","angle":"切入角度","outlinePoints":["要点1","要点2","要点3"],"coverDirection":"封面建议","taskTitle":"给博主看的任务标题(<=26字)","taskInstruction":"给博主看的执行指引(如有步骤请写清步骤1/2/3)","requireImage":true,"minImages":1,"requireTextOrVoice":true,"rewardTokens":35}',
    ].join('\n');

    const userPrompt = [
      `【原博主上下文】`,
      `博主：${creator?.name || '博主'}｜赛道：${digest.niche}`,
      positioningText ? `账号规划：${positioningText}` : '',
      digest.personaNotes ? `人设备注：${sliceChars(digest.personaNotes, 0, 180)}` : '',
      digest.memories ? `历史复盘记忆：${sliceChars(digest.memories, 0, 220)}` : '',
      goalsText ? `博主入驻目标：${goalsText}` : '',
      `拍摄底线（不可违背）：${boundariesApplied.join('、')}`,
      `近 30 天真实已发笔记：\n${notesPromptLines}`,
      '',
      `【本篇笔记目标（已采纳选题）】`,
      `主题：${topic?.title || ''}`,
      topic?.whyThisWorks ? `推荐理由：${topic.whyThisWorks}` : '',
      topic?.suggestedTitleHook ? `建议标题钩子：${topic.suggestedTitleHook}` : '',
      topic?.summary ? `内容概要：${topic.summary}` : '',
      `目标形态：${format === 'video_script' ? '口播视频脚本' : '小红书图文笔记'}`,
      adPrompt,
    ]
      .filter(Boolean)
      .join('\n');

    const res = await callChatCompletionWithMeta(db.llmConfig, {
      systemPrompt,
      userPrompt,
      temperature: 0.35,
      timeoutMs: 25_000,
      primaryTimeoutMs: 16_000,
    });
    const parsed = res?.content ? extractJsonObject(res.content) : null;
    if (!parsed || typeof parsed !== 'object') return fallbackPlan;

    const llmSteps = normalizeOrchestratedSteps(parsed.orchestratedSteps, {
      fallbackSteps: fallbackSteps,
      canShowFace,
      canRecordVoice,
    });
    const llmComplexity =
      parsed.complexity === 'orchestrated' || llmSteps.length >= 2 ? 'orchestrated' : 'simple';
    const rawInstr = sanitizeBoundaryText(String(parsed.taskInstruction || '').trim(), {
      canShowFace,
      canRecordVoice,
    });
    const synthesizedInstr =
      llmComplexity === 'orchestrated' && !/步骤\s*1|1[、.．]/.test(rawInstr)
        ? formatOrchestratedStepsToInstruction(llmSteps, rawInstr)
        : rawInstr || formatOrchestratedStepsToInstruction(llmSteps);

    const parsedProvider =
      res.provider === 'gemini' ||
      res.provider === 'deepseek' ||
      res.provider === 'deepseek_fallback'
        ? res.provider
        : 'deepseek';

    return {
      ...fallbackPlan,
      contextSummary: String(parsed.contextSummary || fallbackPlan.contextSummary).trim(),
      noteGoal: String(parsed.noteGoal || fallbackPlan.noteGoal).trim(),
      gapAnalysis: String(parsed.gapAnalysis || fallbackPlan.gapAnalysis).trim(),
      complexity: llmComplexity,
      complexityReason: String(parsed.complexityReason || fallbackPlan.complexityReason).trim(),
      orchestratedSteps: llmSteps,
      angle: String(parsed.angle || fallbackPlan.angle).trim(),
      outlinePoints:
        Array.isArray(parsed.outlinePoints) && parsed.outlinePoints.length > 0
          ? parsed.outlinePoints.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 5)
          : fallbackPlan.outlinePoints,
      coverDirection: String(parsed.coverDirection || fallbackPlan.coverDirection).trim(),
      titleDraft: sliceChars(
        String(parsed.titleDraft || fallbackPlan.titleDraft).trim(),
        0,
        20
      ),
      taskTitle: sliceChars(
        sanitizeBoundaryText(String(parsed.taskTitle || fallbackPlan.taskTitle).trim(), {
          canShowFace,
          canRecordVoice,
        }),
        0,
        30
      ),
      taskInstruction: synthesizedInstr,
      requireImage:
        typeof parsed.requireImage === 'boolean' ? parsed.requireImage : fallbackPlan.requireImage,
      minImages:
        typeof parsed.minImages === 'number'
          ? Math.max(0, Math.min(3, Math.round(parsed.minImages)))
          : fallbackPlan.minImages,
      requireTextOrVoice:
        typeof parsed.requireTextOrVoice === 'boolean'
          ? parsed.requireTextOrVoice
          : fallbackPlan.requireTextOrVoice,
      rewardTokens:
        typeof parsed.rewardTokens === 'number' && Number.isFinite(parsed.rewardTokens)
          ? Math.max(10, Math.min(200, Math.round(parsed.rewardTokens)))
          : fallbackPlan.rewardTokens,
      usedLlm: true,
      llmProvider: parsedProvider,
      llmWarning: '',
      generatedAt: nowLabel,
    };
  } catch {
    return fallbackPlan;
  }
}

function normalizeCleanAdBrief(adBrief = {}) {
  const cleanArr = (arr, max, stripHash = false) =>
    Array.isArray(arr)
      ? [
          ...new Set(
            arr
              .map((s) => {
                const t = String(s || '').trim();
                return stripHash ? t.replace(/^#/, '').trim() : t;
              })
              .filter(Boolean)
          ),
        ].slice(0, max)
      : [];
  return {
    brandName: String(adBrief?.brandName || '').trim(),
    productName: String(adBrief?.productName || '').trim(),
    sellingPoints: cleanArr(adBrief?.sellingPoints, 6),
    mustIncludeKeywords: cleanArr(adBrief?.mustIncludeKeywords, 8, true),
    forbiddenWords: cleanArr(adBrief?.forbiddenWords, 12),
    adTone: String(adBrief?.adTone || '真实体验分享').trim(),
    draftDeadline: String(adBrief?.draftDeadline || '').trim(),
    publishDeadline: String(adBrief?.publishDeadline || '').trim(),
  };
}

/**
 * v3.3.0 AI 综合出题：融合博主近 30 天笔记与精选评论 + 对标博主近 30 天 + 关键词热门（商单页同步结合商单需求）
 */
function normalizeTopicCoreText(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .replace(
      /(同题改编|趋势借势|答疑|避坑实测|场景种草|省流清单|大实话复盘|问答拆解|最新|完整版|保姆级|必看|商单|的|了|吗|呢|呀|吧|啊)/g,
      ''
    )
    .trim();
}

function buildTopicBigrams(text) {
  const clean = normalizeTopicCoreText(text);
  const set = new Set();
  if (clean.length === 1) {
    set.add(clean);
    return set;
  }
  for (let i = 0; i < clean.length - 1; i += 1) {
    set.add(clean.slice(i, i + 2));
  }
  return set;
}

/**
 * v3.3.1 检测选题是否与该博主历史笔记或历史已确认选题主题重复（用于界面黄标提醒）
 */
export function detectTopicHistoryDuplicate(
  topic,
  { recentNotes = [], confirmedTopics = [] } = {}
) {
  const rawTitle = String(topic?.title || '').trim();
  const coreA = normalizeTopicCoreText(rawTitle);
  if (coreA.length < 3) return null;
  const bigramsA = buildTopicBigrams(rawTitle);
  if (bigramsA.size === 0) return null;

  let bestMatch = null;
  const evaluate = (candidateTitle, matchedSource, matchedDate = '') => {
    const cleanTitle = String(candidateTitle || '').trim();
    if (!cleanTitle) return;
    const coreB = normalizeTopicCoreText(cleanTitle);
    if (coreB.length < 3) return;
    const bigramsB = buildTopicBigrams(cleanTitle);
    const sharedTerms = [];
    for (const bg of bigramsA) {
      if (bigramsB.has(bg)) sharedTerms.push(bg);
    }
    const minSize = Math.min(bigramsA.size, bigramsB.size) || 1;
    const ratio = sharedTerms.length / minSize;
    const containsMatch =
      Math.min(coreA.length, coreB.length) >= 4 &&
      (coreA.includes(coreB) || coreB.includes(coreA));
    const isHit = containsMatch || (sharedTerms.length >= 2 && ratio >= 0.42);
    if (!isHit) return;
    const score = containsMatch ? Math.max(ratio, 0.9) : ratio;
    if (!bestMatch || score > bestMatch.score) {
      bestMatch = {
        score,
        isDuplicate: true,
        matchedTitle: cleanTitle,
        matchedSource,
        matchedDate: String(matchedDate || '').trim(),
        matchedTerms: sharedTerms.slice(0, 4),
        reason: `与${matchedSource}《${sliceChars(cleanTitle, 0, 24)}》主题相近`,
      };
    }
  };

  for (const n of recentNotes) {
    evaluate(n?.title, '历史笔记', n?.publishDateStr || n?.timeDesc || '');
  }
  for (const t of confirmedTopics) {
    if (!t || t.id === topic?.id || t.status === 'candidate') continue;
    evaluate(t.title, '历史已确认选题', t.confirmedDateStr || t.startDate || '');
  }

  if (!bestMatch) return null;
  const { score: _omitScore, ...result } = bestMatch;
  return result;
}

export function enrichTopicsWithDuplicateWarnings(topics = [], db) {
  if (!Array.isArray(topics) || topics.length === 0) return topics;
  const notesCache = new Map();
  const confirmedByCreator = new Map();
  const allTopics = Array.isArray(db?.contentTopics) ? db.contentTopics : [];
  for (const t of allTopics) {
    if (!t || t.status === 'candidate') continue;
    if (!confirmedByCreator.has(t.creatorId)) confirmedByCreator.set(t.creatorId, []);
    confirmedByCreator.get(t.creatorId).push(t);
  }
  const getNotes = (creatorId) => {
    if (notesCache.has(creatorId)) return notesCache.get(creatorId);
    const creator = (db?.creators || []).find((c) => c.id === creatorId);
    const res = creator
      ? getCreatorRecent30DayNotesWithComments({ creator, db, days: 30 }).notes || []
      : [];
    notesCache.set(creatorId, res);
    return res;
  };
  return topics.map((t) => ({
    ...t,
    duplicateWarning: detectTopicHistoryDuplicate(t, {
      recentNotes: getNotes(t.creatorId),
      confirmedTopics: confirmedByCreator.get(t.creatorId) || [],
    }),
  }));
}

export async function generateComprehensiveAiTopics({
  creator,
  org,
  db,
  isAd = false,
  adBrief = null,
  rawBriefText = '',
  count = 4,
  noteTypeFilter = 'all',
  createdBy = 'AI 选题助手',
} = {}) {
  if (!creator) throw new HttpError(400, '请选择目标博主');
  db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
  db.externalViralPool = Array.isArray(db.externalViralPool) ? db.externalViralPool : [];

  pruneExpiredCandidateTopics(db);
  const todayStr = getTodayDateStr();
  const quotaBefore = getDailyTopicQuotaState(db, creator.id, isAd, todayStr);
  if (quotaBefore.remaining <= 0) {
    throw new HttpError(
      400,
      `博主「${creator.name}」今日${isAd ? '商单' : '日常'}选题已达 10 个上限，请先删除不满意的候选后再试`
    );
  }
  const targetCount = Math.min(Math.max(1, Number(count) || 4), quotaBefore.remaining, 5);
  const orgId = creator.orgId || org?.id || 'org-individual';
  const digest = getCreatorPersonaDigest(creator, org);
  const nowLabel = getBeijingNow().label;
  const expiresAt = makeCandidateExpiresAtIso();

  // 1) Own recent 30d notes + crawled real comments (0 API quota cost)
  const ownRecent = getCreatorRecent30DayNotesWithComments({ creator, db, days: 30 });
  const ownNotes = (ownRecent.notes || []).slice(0, 10);
  const ownComments = [];
  for (const n of ownNotes) {
    for (const c of n.topComments || []) {
      if (c?.content) {
        ownComments.push({
          noteTitle: n.title,
          noteId: n.noteId,
          content: c.content,
          likes: Number(c.likes || 0),
        });
      }
    }
  }
  ownComments.sort((a, b) => b.likes - a.likes);
  const topComments = ownComments.slice(0, 8);

  // 2) Benchmark & keyword pool (auto-fill benchmarks/keywords quietly from cache/corpus if empty)
  const hasBmPool = db.externalViralPool.some(
    (v) => v.creatorId === creator.id && v.sourceKind === 'benchmark_account'
  );
  const hasKwPool = db.externalViralPool.some(
    (v) => v.creatorId === creator.id && v.sourceKind === 'keyword'
  );
  const hasConfiguredBm = Array.isArray(creator.benchmarkAccounts) && creator.benchmarkAccounts.length > 0;
  const hasConfiguredKw = Array.isArray(creator.monitorKeywords) && creator.monitorKeywords.length > 0;
  if ((!hasBmPool && hasConfiguredBm) || (!hasKwPool && hasConfiguredKw)) {
    await syncExternalViralPool({
      creator,
      org,
      db,
      scope: !hasBmPool && !hasKwPool ? 'all' : !hasBmPool ? 'benchmarks' : 'keywords',
      noteTypeFilter,
      days: 30,
    }).catch(() => {});
  }

  const bmItems = db.externalViralPool
    .filter((v) => v.creatorId === creator.id && v.sourceKind === 'benchmark_account')
    .slice(0, 10);
  const kwItems = db.externalViralPool
    .filter(
      (v) =>
        v.creatorId === creator.id &&
        v.sourceKind === 'keyword' &&
        (noteTypeFilter !== 'video' || v.noteType === 'video')
    )
    .slice(0, 10);

  let effectiveBrief = adBrief ? normalizeCleanAdBrief(adBrief) : null;
  if (isAd && rawBriefText && (!effectiveBrief?.brandName && !effectiveBrief?.productName)) {
    effectiveBrief = normalizeCleanAdBrief(await parseAdBriefText({ rawBriefText, db }));
  }

  let candidates = [];
  if (canCallLlm(db.llmConfig)) {
    try {
      const ownNotesLines = ownNotes.slice(0, 6).map((n) => `- ${n.title}（赞${n.likes}/评${n.comments}）`).join('\n');
      const commentLines = topComments.slice(0, 6).map((c) => `- 「${c.content}」（来自《${c.noteTitle}》）`).join('\n');
      const bmLines = bmItems.slice(0, 6).map((b) => `- [${b.authorNickname || b.sourceQuery}] ${b.title}（赞${b.metrics?.likes || 0}）`).join('\n');
      const kwLines = kwItems.slice(0, 6).map((k) => `- [词:${k.sourceQuery}/${k.noteType === 'video' ? '视频' : '图文'}] ${k.title}（赞${k.metrics?.likes || 0}）`).join('\n');
      const adCtx = isAd
        ? `\n【商单需求】\n品牌：${effectiveBrief?.brandName || '待确认'}｜产品：${effectiveBrief?.productName || '待确认'}\n卖点：${(effectiveBrief?.sellingPoints || []).join('、') || '暂无'}\n必带词：${(effectiveBrief?.mustIncludeKeywords || []).join('、') || '无'}\n禁词：${(effectiveBrief?.forbiddenWords || []).join('、') || '无'}`
        : '';

      const raw = await callChatCompletion(db.llmConfig, {
        systemPrompt:
          '你是资深小红书内容策划专家。请综合博主过往笔记、真实评论提问、对标博主近30天内容与关键词热门趋势，输出纯中文候选选题。严禁使用任何英文缩写（不要写 Brief/DDL/MCN/Top）。严格只输出 JSON：{"topics":[{"title":"选的主题是什么(10-24字)","whyThisWorks":"为什么选这个主题(25-55字，讲清数据依据/用户痛点/对标热度)","suggestedTitleHook":"建议标题钩子(<=20字)","summary":"一句话大概介绍选题内容(20-45字)","angleType":"切入角度(4-6字)","inspirationSources":["来源标签"],"commentQuote":"如引用真实评论请放原话否则留空","refTitle":"如参考了对标或热门笔记请放标题否则留空"}]}',
        userPrompt: `请为博主「${creator.name}」生成 ${targetCount} 个${isAd ? '商单' : '日常'}候选选题。
博主赛道：${digest.niche}
拍摄底线：${digest.boundarySummary}
近30天笔记：\n${ownNotesLines || '暂无历史笔记'}
真实评论痛点：\n${commentLines || '暂无评论'}
对标博主近30天内容：\n${bmLines || '暂无对标内容'}
关键词热门内容：\n${kwLines || '暂无关键词热门'}${adCtx}`,
        temperature: 0.7,
        timeoutMs: 25_000,
      });
      const parsed = extractJsonObject(raw);
      if (Array.isArray(parsed?.topics)) {
        candidates = parsed.topics
          .filter((t) => t && String(t.title || '').trim())
          .slice(0, targetCount)
          .map((t) => ({
            title: sliceChars(String(t.title).trim(), 0, 40),
            whyThisWorks: sliceChars(String(t.whyThisWorks || t.summary || '').trim(), 0, 120),
            suggestedTitleHook: sliceChars(String(t.suggestedTitleHook || t.title).trim(), 0, 20),
            summary: sliceChars(String(t.summary || '').trim(), 0, 90),
            angleType: String(t.angleType || (isAd ? '商单切口' : '综合灵感')).trim(),
            inspirationSources: Array.isArray(t.inspirationSources)
              ? t.inspirationSources.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 3)
              : ['综合灵感'],
            commentQuote: String(t.commentQuote || '').trim(),
            refTitle: String(t.refTitle || '').trim(),
          }));
      }
    } catch {
      candidates = [];
    }
  }

  // Strong deterministic fallback grounded in real comments, benchmarks, keywords, and ad brief
  if (candidates.length === 0) {
    const built = [];
    if (isAd) {
      const prod = effectiveBrief?.productName || '合作品牌主推品';
      const points = effectiveBrief?.sellingPoints || [];
      const adAngles = [
        { angle: '避坑实测', hook: `${prod}真实踩雷还是真香`, desc: `从消费者真实顾虑出发实测${prod}${points[0] ? `，自然带出「${points[0]}」` : ''}。` },
        { angle: '场景种草', hook: `早八救急就靠这支${prod.slice(0, 8)}`, desc: `切入高频使用场景演示效果，重点讲清${points[1] || points[0] || '省心好上手的亮点'}。` },
        { angle: '对比选购', hook: `同价位怎么选才不花冤枉钱`, desc: `整理同需求选型清单，用通俗标准讲透${prod}的差异化优势。` },
        { angle: '评论答疑', hook: `粉丝最问的${prod.slice(0, 7)}值不值`, desc: `围绕常见疑虑做坦诚体验复盘，克制种草不硬广。` },
      ];
      for (let i = 0; i < targetCount; i += 1) {
        const a = adAngles[i % adAngles.length];
        built.push({
          title: `${prod}·${a.angle}`,
          suggestedTitleHook: sliceChars(a.hook, 0, 20),
          summary: a.desc,
          angleType: a.angle,
          inspirationSources: [
            ...(topComments.length > 0 ? ['历史评论痛点'] : []),
            ...(bmItems.length > 0 ? ['对标近30天'] : []),
            '商单需求',
          ],
          commentQuote: topComments[i]?.content || '',
          refTitle: bmItems[i]?.title || kwItems[i]?.title || '',
        });
      }
    } else {
      if (topComments[0]) {
        const q = topComments[0];
        built.push({
          title: `答疑：${sliceChars(q.content.replace(/[？?！!]+$/g, ''), 0, 18)}`,
          suggestedTitleHook: sliceChars(`被问爆的${getCleanNichePrefix(digest.niche, 6)}大实话`, 0, 20),
          summary: `直接回应《${sliceChars(q.noteTitle, 0, 14)}》评论区真实提问，给出一份普通人照着做的极简方案。`,
          angleType: '评论答疑',
          inspirationSources: ['历史评论痛点'],
          commentQuote: q.content,
          refTitle: q.noteTitle,
        });
      }
      if (bmItems[0]) {
        const bm = bmItems[0];
        built.push({
          title: `同题改编：${sliceChars(bm.title, 0, 20)}`,
          suggestedTitleHook: sliceChars(`${getCleanNichePrefix(digest.niche, 6)}别再盲跟风了`, 0, 20),
          summary: `借鉴对标博主「${bm.authorNickname || bm.sourceQuery}」近30天高关注切口，结合本账号人设重写个人实测版。`,
          angleType: '对标借鉴',
          inspirationSources: ['对标博主近30天'],
          commentQuote: '',
          refTitle: bm.title,
        });
      }
      if (kwItems[0]) {
        const kw = kwItems[0];
        built.push({
          title: `趋势借势：${sliceChars(kw.sourceQuery, 0, 8)}选购避坑`,
          suggestedTitleHook: sliceChars(`${sliceChars(kw.sourceQuery, 0, 8)}3个容易踩的坑`, 0, 20),
          summary: `结合关键词「${kw.sourceQuery}」下热门内容规律，整理 3 条可收藏对照的避坑要点。`,
          angleType: '热门关键词',
          inspirationSources: ['关键词热门'],
          commentQuote: '',
          refTitle: kw.title,
        });
      }
      const fillerPool = [
        {
          title: `${getCleanNichePrefix(digest.niche, 8)}精简入门清单`,
          hook: '新手照抄这3步就够了',
          summary: `围绕「${getCleanNichePrefix(digest.niche, 8)}」新手最容易买多买错的痛点，给出可直接收藏的极简顺序清单。`,
          angle: '实用清单',
        },
        {
          title: `${getCleanNichePrefix(digest.niche, 8)}真实踩雷复盘`,
          hook: '劝退！这几招真的别乱试',
          summary: `用过来人大实话盘点 3 个常见误区，并交代换方案后的真实体感变化。`,
          angle: '避坑复盘',
        },
        {
          title: `近30天高频问题合集答疑`,
          hook: '一次说清大家最纠结的坑',
          summary: `把粉丝近期常问的困惑打包成 1 篇省流合集，提高收藏与评论互动率。`,
          angle: '合集答疑',
        },
      ];
      let fi = 0;
      while (built.length < targetCount) {
        const f = fillerPool[fi % fillerPool.length];
        fi += 1;
        built.push({
          title: f.title,
          suggestedTitleHook: sliceChars(f.hook, 0, 20),
          summary: f.summary,
          angleType: f.angle,
          inspirationSources: [
            ownNotes.length > 0 ? '近30天笔记复盘' : '账号人设定位',
          ],
          commentQuote: '',
          refTitle: ownNotes[0]?.title || '',
        });
      }
    }
    candidates = built.slice(0, targetCount);
  }

  const confirmedForCreator = (db.contentTopics || []).filter(
    (t) => t && t.creatorId === creator.id && t.status !== 'candidate'
  );
  const created = candidates.map((c) => {
    const whyReason =
      c.whyThisWorks ||
      (c.commentQuote
        ? `因为粉丝在《${sliceChars(c.refTitle || '近期笔记', 0, 14)}》评论区真实提问「${sliceChars(c.commentQuote, 0, 24)}」，直接回应高频痛点更容易拿收藏和互动。`
        : c.inspirationSources?.includes('对标博主近30天')
          ? `因为对标博主近 30 天同类主题反馈较好，结合本账号人设差异化重写更容易承接自然流量。`
          : c.inspirationSources?.includes('关键词热门')
            ? `因为该关键词近期搜索与互动活跃，围绕选购避坑切入更贴合读者当下需求。`
            : isAd
              ? `结合商单核心卖点与本账号真实体验调性，采用低广告感切口更易转化。`
              : `贴合「${digest.niche}」新手高频困惑，结构清晰好收藏，适合作为日常稳流量主题。`);
    const topic = {
      id: makeId('tp'),
      orgId,
      creatorId: creator.id,
      sourceType: isAd ? 'ad_task' : 'ai_comprehensive',
      status: 'candidate',
      title: c.title,
      summary: c.summary || '结合近期笔记反馈与外部趋势提炼的候选选题。',
      whyThisWorks: sliceChars(whyReason, 0, 140),
      angleType: c.angleType || (isAd ? '商单切口' : '综合灵感'),
      suggestedTitleHook: c.suggestedTitleHook,
      priority: isAd ? 'urgent' : 'normal',
      isAd: Boolean(isAd),
      topicDateStr: todayStr,
      expiresAt,
      inspirationSources: c.inspirationSources,
      ...(isAd && effectiveBrief ? { adBrief: effectiveBrief } : {}),
      ...(c.commentQuote
        ? {
            sourceEvidence: {
              originNoteTitle: c.refTitle || '博主历史笔记',
              quotes: [c.commentQuote],
            },
          }
        : {}),
      ...(c.refTitle && !c.commentQuote
        ? {
            viralRef: {
              sourceNoteId: '',
              originTitle: c.refTitle,
              viralFormula: {
                emotionHook: c.angleType || '直击痛点',
                titleTemplate: c.suggestedTitleHook || c.title,
                structureSteps: ['抛痛点', '给方法', '促收藏'],
                saveCommentTrigger: '评论区互动答疑',
              },
            },
          }
        : {}),
      createdBy,
      createdAt: nowLabel,
      updatedAt: nowLabel,
    };
    topic.duplicateWarning = detectTopicHistoryDuplicate(topic, {
      recentNotes: ownRecent.notes || [],
      confirmedTopics: confirmedForCreator,
    });
    db.contentTopics.unshift(topic);
    return topic;
  });

  const quota = getDailyTopicQuotaState(db, creator.id, isAd, todayStr);
  return {
    created,
    quota,
    inspirationSummary: {
      ownNotesCount: ownNotes.length,
      ownCommentsCount: topComments.length,
      benchmarkNotesCount: bmItems.length,
      keywordNotesCount: kwItems.length,
    },
  };
}

/**
 * v3.3.0 AI 策划多轮对话
 */
export async function chatTopicCoCreation({
  creator,
  org,
  db,
  isAd = false,
  messages = [],
  adBrief = null,
} = {}) {
  const safeMsgs = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim())
    .slice(-8)
    .map((m) => ({ role: m.role, content: String(m.content).trim().slice(0, 800) }));
  const lastUser = [...safeMsgs].reverse().find((m) => m.role === 'user')?.content || '';
  const digest = getCreatorPersonaDigest(creator, org);

  if (canCallLlm(db.llmConfig) && safeMsgs.length > 0) {
    try {
      const historyText = safeMsgs
        .map((m) => `${m.role === 'user' ? '运营' : 'AI'}：${m.content}`)
        .join('\n');
      const adCtx = isAd && adBrief
        ? `\n商单信息：品牌 ${adBrief.brandName || '未填'}｜产品 ${adBrief.productName || '未填'}｜卖点 ${(adBrief.sellingPoints || []).join('、')}`
        : '';
      const reply = await callChatCompletion(db.llmConfig, {
        systemPrompt:
          '你是小红书资深选题策划搭档。用简洁友好的纯中文（不要写任何英文缩写），帮运营把口语想法梳理成好爆的选题方向。每次回复不超过 120 字，包含：1）建议的切入角度；2）1 个 20 字以内的标题钩子草稿；3）提示可以直接点下方「AI 润色优化」生成正式选题卡。',
        userPrompt: `博主：${creator?.name || '博主'}（赛道：${digest.niche}，底线：${digest.boundarySummary}）\n类型：${isAd ? '商单选题' : '日常选题'}${adCtx}\n对话记录：\n${historyText}`,
        temperature: 0.65,
        timeoutMs: 18_000,
      });
      if (reply && String(reply).trim()) {
        return { reply: String(reply).trim() };
      }
    } catch {
      // fall through to deterministic reply
    }
  }

  const focus = sliceChars(lastUser.replace(/[。！!？?]+$/g, ''), 0, 18) || digest.niche;
  const reply = isAd
    ? `收到！围绕「${focus}」，建议走真实体验切口，避免硬广感。标题钩子可以先试「${sliceChars(`${adBrief?.productName || focus}值不值？说句大实话`, 0, 20)}」。如果还想补卖点或禁词请继续发给我，聊完点下方「AI 润色优化」就能直接整理成标准商单选题卡。`
    : `这个方向挺有网感！围绕「${focus}」，建议切入「误区纠正 / 新手省流」视角，更好拿收藏。标题钩子可以先试「${sliceChars(`关于${sliceChars(focus, 0, 8)}别再这么做了`, 0, 20)}」。还要补充拍摄限制或目标人群吗？满意了直接点「AI 润色优化」生成选题卡。`;
  return { reply };
}

/**
 * v3.3.0 一键「AI 润色优化」：把对话或口语输入整理成标准三要素选题卡（支持 1-30 天与多博主同发）
 */
export async function polishTopicFromConversation({
  creator,
  org,
  db,
  isAd = false,
  messages = [],
  draftText = '',
  adBrief = null,
  rawBriefText = '',
  targetCreators = [],
  startDate,
  durationDays = 1,
  differentiateAngles = true,
  saveAs = 'selected',
  createdBy = '运营',
} = {}) {
  db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
  db.adCampaigns = Array.isArray(db.adCampaigns) ? db.adCampaigns : [];
  pruneExpiredCandidateTopics(db);

  const windowInfo = normalizeDurationWindow(startDate, durationDays);
  const creators = Array.isArray(targetCreators) && targetCreators.length > 0
    ? targetCreators
    : creator
      ? [creator]
      : [];
  if (creators.length === 0) throw new HttpError(400, '请选择至少 1 位目标博主');

  const todayStr = getTodayDateStr();
  for (const c of creators) {
    const quota = getDailyTopicQuotaState(db, c.id, isAd, todayStr);
    if (quota.remaining <= 0) {
      throw new HttpError(
        400,
        `博主「${c.name}」今日${isAd ? '商单' : '日常'}选题已达 10 个上限，请先删除不满意的候选后再试`
      );
    }
  }

  const userLines = (Array.isArray(messages) ? messages : [])
    .filter((m) => m?.role === 'user' && String(m.content || '').trim())
    .map((m) => String(m.content).trim());
  const rawInput = [String(draftText || '').trim(), ...userLines].filter(Boolean).join('\n');
  if (!rawInput && !(isAd && (rawBriefText || adBrief?.productName || adBrief?.brandName))) {
    throw new HttpError(400, '请先在对话框里输入你的选题想法或商单要求');
  }

  let effectiveBrief = adBrief ? normalizeCleanAdBrief(adBrief) : null;
  if (isAd && rawBriefText && (!effectiveBrief?.brandName && !effectiveBrief?.productName)) {
    effectiveBrief = normalizeCleanAdBrief(await parseAdBriefText({ rawBriefText, db }));
  }

  let baseTitle = '';
  let baseHook = '';
  let baseSummary = '';
  let baseWhy = '';
  let baseAngle = isAd ? '商单策划' : '对话策划';

  if (canCallLlm(db.llmConfig)) {
    try {
      const msgText = (Array.isArray(messages) ? messages : [])
        .slice(-10)
        .map((m) => `${m.role === 'user' ? '运营' : 'AI'}：${m.content}`)
        .join('\n');
      const raw = await callChatCompletion(db.llmConfig, {
        systemPrompt:
          '你是小红书资深编辑。请把运营的对话与零散想法润色优化成 1 张极简标准选题卡。纯中文输出，严禁英文缩写。严格只输出 JSON：{"title":"主题(8-22字)","whyThisWorks":"为什么选这个主题(20-50字)","suggestedTitleHook":"建议标题钩子(<=20字)","summary":"一句话简介(18-45字)","angleType":"切入角度(4-6字)"}',
        userPrompt: `类型：${isAd ? '商单' : '日常'}\n草稿输入：${draftText || '无'}\n对话记录：\n${msgText || '无'}${
          isAd && effectiveBrief ? `\n商单：${effectiveBrief.brandName} / ${effectiveBrief.productName} / 卖点：${effectiveBrief.sellingPoints.join('、')}` : ''
        }`,
        temperature: 0.45,
        timeoutMs: 18_000,
      });
      const parsed = extractJsonObject(raw);
      if (parsed && String(parsed.title || '').trim()) {
        baseTitle = sliceChars(String(parsed.title).trim(), 0, 40);
        baseHook = sliceChars(String(parsed.suggestedTitleHook || parsed.title).trim(), 0, 20);
        baseSummary = sliceChars(String(parsed.summary || '').trim(), 0, 90);
        baseWhy = sliceChars(String(parsed.whyThisWorks || '').trim(), 0, 120);
        baseAngle = String(parsed.angleType || baseAngle).trim();
      }
    } catch {
      baseTitle = '';
    }
  }

  if (!baseTitle) {
    const cleaned = rawInput
      .replace(/^(我想发|我想做|帮我写|策划一个|关于|商单|推广)\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const seedText =
      cleaned ||
      `${effectiveBrief?.brandName || ''}${effectiveBrief?.productName || '合作品牌主推品'}`.trim();
    baseTitle = sliceChars(seedText.split(/[。！？\n]/)[0] || seedText, 0, 28);
    baseHook = sliceChars(baseTitle.length <= 20 ? baseTitle : `${sliceChars(baseTitle, 0, 14)}这样做`, 0, 20);
    baseSummary = sliceChars(
      cleaned.length > 18
        ? cleaned
        : isAd
          ? `结合「${effectiveBrief?.productName || baseTitle}」核心卖点，用真实体验角度自然种草。`
          : `围绕「${baseTitle}」整理实用干货与真实感受，突出收藏价值。`,
      0,
      85
    );
  }

  const diffAngles = [
    { tag: '避坑实测', hookPrefix: '别踩坑！' },
    { tag: '场景种草', hookPrefix: '亲测好用：' },
    { tag: '省流清单', hookPrefix: '一篇讲清' },
    { tag: '大实话复盘', hookPrefix: '说句实在话' },
    { tag: '问答拆解', hookPrefix: '被问爆的' },
  ];

  const nowLabel = getBeijingNow().label;
  const batchId = makeId('tb');
  const isConfirmed = saveAs !== 'candidate';
  const expiresAt = isConfirmed ? undefined : makeCandidateExpiresAtIso();
  const campaignId = isAd && isConfirmed && (effectiveBrief?.brandName || effectiveBrief?.productName)
    ? makeId('adc')
    : undefined;

  const created = creators.map((c, idx) => {
    const shouldDiff = creators.length > 1 && differentiateAngles;
    const da = diffAngles[idx % diffAngles.length];
    const topicTitle = shouldDiff ? sliceChars(`${baseTitle}（${da.tag}）`, 0, 40) : baseTitle;
    const topicHook = shouldDiff
      ? sliceChars(`${da.hookPrefix}${sliceChars(baseHook.replace(/^(别踩坑！|亲测好用：|一篇讲清|说句实在话|被问爆的)/, ''), 0, 15)}`, 0, 20)
      : baseHook;
    const topicSummary = shouldDiff
      ? sliceChars(`面向「${c.name}」的「${da.tag}」视角：${baseSummary}`, 0, 100)
      : baseSummary;
    const topic = {
      id: makeId('tp'),
      orgId: c.orgId || org?.id || 'org-individual',
      creatorId: c.id,
      sourceType: isAd ? 'ad_task' : 'ai_chat',
      status: isConfirmed ? 'selected' : 'candidate',
      title: topicTitle,
      summary: topicSummary,
      whyThisWorks:
        baseWhy ||
        (isAd
          ? `由运营结合商单核心卖点与本账号调性策划并经 AI 润色，确保卖点自然植入不硬广。`
          : `由运营结合近期需求定向策划并经 AI 润色，突出实用性与收藏价值。`),
      angleType: shouldDiff ? da.tag : baseAngle,
      suggestedTitleHook: topicHook,
      priority: isAd ? 'urgent' : 'normal',
      isAd: Boolean(isAd),
      topicDateStr: todayStr,
      ...(isConfirmed ? { confirmedDateStr: todayStr, confirmedAt: nowLabel } : { expiresAt }),
      startDate: windowInfo.startDate,
      endDate: windowInfo.endDate,
      durationDays: windowInfo.durationDays,
      batchId,
      inspirationSources: ['对话润色优化'],
      ...(campaignId ? { adCampaignId: campaignId } : {}),
      ...(isAd && effectiveBrief ? { adBrief: effectiveBrief } : {}),
      createdBy,
      createdAt: nowLabel,
      updatedAt: nowLabel,
    };
    const creatorRecentNotes = getCreatorRecent30DayNotesWithComments({
      creator: c,
      db,
      days: 30,
    }).notes || [];
    const creatorConfirmed = (db.contentTopics || []).filter(
      (t) => t && t.creatorId === c.id && t.status !== 'candidate'
    );
    topic.duplicateWarning = detectTopicHistoryDuplicate(topic, {
      recentNotes: creatorRecentNotes,
      confirmedTopics: creatorConfirmed,
    });
    db.contentTopics.unshift(topic);
    return topic;
  });

  if (campaignId) {
    db.adCampaigns.unshift({
      id: campaignId,
      orgId: creators[0].orgId || org?.id || 'org-individual',
      brandName: effectiveBrief?.brandName || '客户品牌',
      productName: effectiveBrief?.productName || baseTitle,
      rawBriefText: String(rawBriefText || rawInput).trim(),
      adBrief: effectiveBrief,
      assignedCreatorIds: creators.map((c) => c.id),
      topicIds: created.map((t) => t.id),
      status: 'active',
      createdBy,
      createdAt: nowLabel,
      updatedAt: nowLabel,
    });
  }

  return {
    created,
    quotas: creators.map((c) => getDailyTopicQuotaState(db, c.id, isAd, todayStr)),
  };
}
