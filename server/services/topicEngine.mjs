import { callChatCompletion, extractJsonObject } from './llmService.mjs';
import {
  fetchBenchmarkAccountTopNotes,
  fetchCreatorNotesWithTopComments,
  fetchSingleNoteByUrl,
  searchHotNotesByKeyword,
} from './justOneXhsService.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import { HttpError } from '../utils/http.mjs';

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
} = {}) {
  db.externalViralPool = Array.isArray(db.externalViralPool) ? db.externalViralPool : [];
  const orgId = creator?.orgId || org?.id || 'org-individual';
  const nowMs = Date.now();
  const nowLabel = getBeijingNow().label;
  const expiresAt = new Date(nowMs + Math.max(1, Number(cacheHours) || 24) * 3600 * 1000).toISOString();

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
        authorNickname: '外部参考爆款',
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

    for (const kw of keywords.slice(0, 5)) {
      const cached =
        !forceRefresh &&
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
        limit: 8,
      });
      if (res.ok) {
        if (res.source === 'local_knowledge_corpus') localCorpusHits += 1;
        for (const it of res.items) upsertPoolItem(it);
      } else if (res.error) {
        warnings.push(`关键词「${kw}」：${res.error}`);
      }
    }

    for (const bm of benchmarks.slice(0, 4)) {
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
        limit: 6,
        forceRefresh,
      });
      if (res.ok) {
        if (res.source === 'local_knowledge_corpus') localCorpusHits += 1;
        if (res.xhsUserId) bm.xhsUserId = res.xhsUserId;
        bm.lastSyncedAt = nowLabel;
        for (const it of res.items) upsertPoolItem(it);
      } else if (res.error) {
        warnings.push(`对标「${bmQuery}」：${res.error}`);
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
  createdBy = '运营',
  db,
} = {}) {
  if (!org) throw new HttpError(400, '未找到对应机构');
  if (!Array.isArray(creators) || creators.length === 0) {
    throw new HttpError(400, '请至少勾选 1 位执行博主');
  }
  db.adCampaigns = Array.isArray(db.adCampaigns) ? db.adCampaigns : [];
  db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];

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
  if (creators.length > 1 && canCallLlm(db.llmConfig)) {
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

  const topics = creators.map((creator, idx) => {
    const preset = anglePresets[idx % anglePresets.length];
    const aiAngle = customAngles.find((a) => Number(a.index) === idx + 1) || null;
    const angleType = String(aiAngle?.angleType || preset.label).trim();
    const title =
      sliceChars(
        String(
          aiAngle?.title ||
            `[商单] ${normalizedBrief.productName} · ${angleType}切口`
        ).trim(),
        0,
        36
      );
    const summary = String(
      aiAngle?.summary ||
        `面向「${creator.name}」的差异化切口：${preset.desc}（${normalizedBrief.adTone}）。`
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

/**
 * 任务中心：AI 为选定选题起草单篇内容规划 + 建议是否派 1 个打包素材任务（严格遵循拍摄底线）
 */
export async function suggestContentPlanForTopic({
  topic,
  creator,
  org,
  db,
  contentFormat = 'image_post',
} = {}) {
  const digest = getCreatorPersonaDigest(creator, org);
  const b = creator?.onboardingProfile?.boundaries || {};
  const canRecordVoice = b.canRecordVoice !== false;
  const canShowFace = b.canShowFace === true;
  const format = contentFormat === 'video_script' ? 'video_script' : 'image_post';
  const adKeywords = Array.isArray(topic?.adBrief?.mustIncludeKeywords)
    ? topic.adBrief.mustIncludeKeywords
    : [];
  const defaultKeywords = Array.isArray(creator?.defaultKeywords) ? creator.defaultKeywords : [];
  const targetKeywords = [...new Set([...adKeywords, ...defaultKeywords])].slice(0, 6);

  const fallbackPlan = {
    contentFormat: format,
    angle: topic?.summary || `从「${creator.name}」视角把「${topic?.title}」讲成真实大白话`,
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
    targetKeywords: targetKeywords.length > 0 ? targetKeywords : [digest.niche.split(/[|/、，,\s]+/)[0] || '真实实测'],
    needTask: true,
    taskTitle:
      format === 'video_script'
        ? `提供「${sliceChars(topic?.title || '选题', 0, 12)}」1 段口语感受与 1 张场景图`
        : `拍 2 张「${sliceChars(topic?.title || '选题', 0, 12)}」自然光实拍 + 说 1 句真实感受`,
    taskInstruction:
      `${canShowFace ? '可自然出镜或拍场景细节，' : '不露脸，拍手部/桌面/物件第一视角即可，'}${
        canRecordVoice
          ? '拍完顺手录 15 秒语音（或打字）说 1 句真实体验。'
          : '拍完打字写 1~2 句真实体验即可（无需录音）。'
      }${topic?.isAd ? `重点围绕「${topic?.adBrief?.productName || '合作产品'}」讲真实场景。` : ''}`,
    requireImage: format === 'image_post',
    minImages: format === 'image_post' ? 1 : 0,
    requireTextOrVoice: true,
  };

  if (!canCallLlm(db?.llmConfig)) {
    return fallbackPlan;
  }

  try {
    const raw = await callChatCompletion(db.llmConfig, {
      systemPrompt:
        '你是 MCN 内容规划专家。请基于选题起草 1 篇内容方案，并给出 1 个打包素材任务建议（严禁拆成多个任务！必须严格遵守博主拍摄底线）。只输出合法 JSON：{"angle":"切入角度","outlinePoints":["要点1","要点2","要点3"],"coverDirection":"封面建议","taskTitle":"直白任务动作(<=28字)","taskInstruction":"1-2句具体动作说明","requireImage":true,"minImages":1,"requireTextOrVoice":true}',
      userPrompt: `选题：${topic.title}\n说明：${topic.summary || ''}\n形态：${
        format === 'video_script' ? '口播视频脚本' : '图文笔记'
      }\n博主：${creator.name}｜赛道：${digest.niche}｜底线：${digest.boundarySummary}\n商单信息：${
        topic.isAd ? JSON.stringify(topic.adBrief) : '非商单'
      }`,
      temperature: 0.4,
      timeoutMs: 18_000,
    });
    const parsed = extractJsonObject(raw);
    if (!parsed || typeof parsed !== 'object') return fallbackPlan;
    return {
      ...fallbackPlan,
      angle: String(parsed.angle || fallbackPlan.angle).trim(),
      outlinePoints:
        Array.isArray(parsed.outlinePoints) && parsed.outlinePoints.length > 0
          ? parsed.outlinePoints.map(String).filter(Boolean).slice(0, 4)
          : fallbackPlan.outlinePoints,
      coverDirection: String(parsed.coverDirection || fallbackPlan.coverDirection).trim(),
      taskTitle: sliceChars(String(parsed.taskTitle || fallbackPlan.taskTitle).trim(), 0, 32),
      taskInstruction: String(parsed.taskInstruction || fallbackPlan.taskInstruction).trim(),
      requireImage:
        typeof parsed.requireImage === 'boolean' ? parsed.requireImage : fallbackPlan.requireImage,
      minImages:
        typeof parsed.minImages === 'number'
          ? Math.max(0, Math.min(3, parsed.minImages))
          : fallbackPlan.minImages,
      requireTextOrVoice:
        typeof parsed.requireTextOrVoice === 'boolean'
          ? parsed.requireTextOrVoice
          : fallbackPlan.requireTextOrVoice,
    };
  } catch {
    return fallbackPlan;
  }
}
