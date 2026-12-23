import crypto from 'node:crypto';
import { callChatCompletionWithMeta, extractJsonObject } from './llmService.mjs';
import {
  fetchSingleXhsNoteDetail,
  getCreatorRecent30DayNotesWithComments,
} from './justOneXhsService.mjs';
import { computeTextSimilarity } from '../qaPipeline.mjs';
import {
  applyForbiddenWordReplacementsToPost,
} from './xhsForbiddenWordsService.mjs';
import {
  detectTopicHistoryDuplicate,
  getDailyTopicQuotaState,
  isSkincareContext,
} from './topicEngine.mjs';
import { getOrBuildCreatorContextCache } from './creatorContextCacheService.mjs';
import { buildResearchPromptContext } from './contentResearchAgent.mjs';
import {
  buildNoteIdeationPacket,
  extractCommentSignals,
  extractTagsFromText,
  getContentCompleteness,
  hasRichNoteContent,
  isImageDependentWeakText,
} from './noteDigestService.mjs';
import { renderServerPoster } from '../posterRender.mjs';
import { getBeijingNow, getDateStrWithOffset, getTodayDateStr } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';

function canUseLlmConfig(llmConfig) {
  return Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
}

function clampTitle(str, maxChars = 20) {
  const clean = String(str || '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = [...clean];
  if (chars.length <= maxChars) return clean;
  return chars.slice(0, maxChars).join('').trim();
}

function extractEmojis(text) {
  const matches = String(text || '').match(/\p{Extended_Pictographic}/gu) || [];
  return [...new Set(matches)].slice(0, 6);
}

function stripSentences(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function buildDeterministicStyleBreakdown(note) {
  const title = String(note?.title || '').trim();
  const body = String(note?.fullDesc || note?.descSnippet || '').trim();
  const lines = stripSentences(body);
  const emojis = extractEmojis(`${title} ${body}`);
  const isVideo = note?.type === 'video';

  const hasNumber = /\d/.test(title);
  const hasQuestion = /[？?]/.test(title);
  const hasContrast = /别再|千万|踩坑|避坑|误区|居然|其实|到底|vs|VS/.test(title);
  const titleFormula = hasNumber
    ? `数字清单 + 痛点/结果钩子（参考 ${[...title].length} 字标题长度）`
    : hasQuestion
      ? '提问式反问 + 直接给答案（制造好奇停留）'
      : hasContrast
        ? '反差/避坑提醒式开头 + 核心场景词'
        : '口语化场景直陈 + 真实感受关键词';

  const firstLine = lines[0] || sliceChars(body, 0, 36);
  const openingHook = firstLine
    ? `开篇直入场景/情绪（示例节奏：${sliceChars(firstLine, 0, 26)}${[...firstLine].length > 26 ? '…' : ''}）`
    : '第一句直接抛出用户最纠结的真实痛点';

  const avgLen =
    lines.length > 0
      ? Math.round(lines.reduce((s, l) => s + [...l].length, 0) / lines.length)
      : 22;
  const paragraphRhythm = isVideo
    ? `视频口播节奏：共 ${Math.max(3, Math.min(5, lines.length || 3))} 段短句，黄金 3 秒抛钩子后快速给步骤与结论`
    : `短句分段约 ${lines.length || 4} 段，单段均长 ${Math.min(45, Math.max(10, avgLen))} 字，利落好扫读`;

  const toneStyle = /姐妹|宝子|家人们|冲/.test(body)
    ? '亲切闺蜜聊天口吻'
    : /实测|对比|成分|逻辑|结论/.test(body)
      ? '理性实测/干货拆解口吻'
      : '朋友吐槽式大白话口吻';
  const toneAndEmoji =
    emojis.length > 0
      ? `${toneStyle}，习惯用 ${emojis.slice(0, 4).join(' ')} 等符号做视觉断句`
      : `${toneStyle}，几乎不堆砌表情，靠短句换行留白`;

  const lastLine = lines.length > 1 ? lines[lines.length - 1] : '';
  const endingCta =
    lastLine && /[？?|评论|扣|收藏|点赞|聊聊|你们]/.test(lastLine)
      ? '结尾轻互动提问 + 引导收藏/评论区答疑'
      : '结尾给出一句可抄作业总结，并轻问读者场景触发评论';

  const coreTopicAngle = title
    ? `围绕「${sliceChars(title, 0, 22)}」切入，用具体使用场景和可落地做法承接`
    : `围绕「${sliceChars(body, 0, 22)}」展开痛点拆解与真实经验分享`;

  return {
    coreTopicAngle,
    titleFormula,
    openingHook,
    paragraphRhythm,
    toneAndEmoji,
    endingCta,
  };
}

export function buildReferenceNoteSnapshot(note) {
  if (!note || typeof note !== 'object') return null;
  const fullDesc = String(note.fullDesc || '').trim();
  const videoTranscript = String(
    note.videoTranscript || note.transcript || note.asrText || note.subtitleText || ''
  ).trim();
  const tags = extractTagsFromText(`${fullDesc}\n${videoTranscript}`, note.tags).slice(0, 8);
  const commentSignals = extractCommentSignals(note.topComments);
  const hasRich = hasRichNoteContent(note);
  const imageDependent = hasRich && isImageDependentWeakText(note);
  const completeness = getContentCompleteness(note);
  const coverUrl = String(note.localCoverUrl || note.coverUrl || '').trim();
  const rawImages =
    Array.isArray(note.localImageUrls) && note.localImageUrls.length > 0
      ? note.localImageUrls
      : Array.isArray(note.images) && note.images.length > 0
        ? note.images
        : coverUrl
          ? [coverUrl]
          : [];
  const images = [...new Set(rawImages.map((u) => String(u || '').trim()).filter(Boolean))].slice(0, 9);
  const fullDescMerged = String(fullDesc || videoTranscript || note.descSnippet || '').trim();
  const snapshot = {
    noteId: String(note.noteId || '').trim(),
    title: String(note.title || '').trim(),
    authorNickname: String(note.authorNickname || '').trim(),
    type: note.type === 'video' ? 'video' : 'normal',
    likes: Number(note.likes || 0),
    collected: Number(note.collected || 0),
    comments: Number(note.comments || 0),
    coverUrl,
    images,
    sourceUrl: String(note.sourceUrl || note.noteUrl || '').trim(),
    descSnippet: sliceChars(fullDescMerged, 0, 180),
    fullDesc: sliceChars(fullDescMerged, 0, 2000),
    contentCompleteness: completeness,
    ...(imageDependent ? { imageDependent: true } : {}),
    hasFullDesc: fullDesc.length >= 20 || videoTranscript.length >= 20,
    tags,
    topCommentsTop3: commentSignals.topValidQuotes.slice(0, 3),
    styleBreakdown: note.styleBreakdown || buildDeterministicStyleBreakdown(note),
    fetchedAt: note.fetchedAt || '',
    isManual: Boolean(note.isManual),
  };
  return snapshot;
}

export async function analyzeReferenceNoteStyle(note, { llmConfig = null } = {}) {
  const base = buildDeterministicStyleBreakdown(note);
  if (!canUseLlmConfig(llmConfig)) return base;

  const packet = buildNoteIdeationPacket(note, { mode: 'single' });

  try {
    const meta = await callChatCompletionWithMeta(llmConfig, {
      systemPrompt:
        '你是资深小红书爆款拆解师。请深读原篇完整正文、口播、标签、藏赞比/评赞比信号与去噪后的真实评论，用纯中文拆解 6 个结构维度（严禁照搬原句超过10字；若仅封面标题则严禁脑补未给出的正文细节）。只输出合法 JSON：{"coreTopicAngle":"原篇核心选题切口与干货机制(20-50字)","titleFormula":"标题公式(14-35字)","openingHook":"开头钩子写法(14-35字)","paragraphRhythm":"段落节奏/结构(14-35字)","toneAndEmoji":"口吻与Emoji习惯(14-35字)","endingCta":"结尾互动方式(14-35字)"}',
      userPrompt: packet.promptText,
      temperature: 0.3,
      timeoutMs: 65_000,
      primaryTimeoutMs: 35_000,
      fallbackTimeoutMs: 25_000,
      fastFallbackTimeoutMs: 18_000,
      reasoningEffort: 'low',
      responseFormatJson: true,
    });
    const parsed = meta?.content ? extractJsonObject(meta.content) : null;
    if (parsed && typeof parsed === 'object') {
      return {
        coreTopicAngle: sliceChars(String(parsed.coreTopicAngle || base.coreTopicAngle).trim(), 0, 90),
        titleFormula: sliceChars(String(parsed.titleFormula || base.titleFormula).trim(), 0, 60),
        openingHook: sliceChars(String(parsed.openingHook || base.openingHook).trim(), 0, 60),
        paragraphRhythm: sliceChars(String(parsed.paragraphRhythm || base.paragraphRhythm).trim(), 0, 60),
        toneAndEmoji: sliceChars(String(parsed.toneAndEmoji || base.toneAndEmoji).trim(), 0, 60),
        endingCta: sliceChars(String(parsed.endingCta || base.endingCta).trim(), 0, 60),
      };
    }
  } catch {
    // Fallback cleanly to deterministic breakdown
  }
  return base;
}

export async function resolveAndAnalyzeReferenceNote({
  inputUrl = '',
  noteId = '',
  manualTitle = '',
  manualBody = '',
  manualType = 'normal',
  manualAuthor = '',
  db = null,
  integrationConfig = {},
  llmConfig = null,
  forceRefresh = false,
} = {}) {
  const cleanManualTitle = String(manualTitle || '').trim();
  const cleanManualBody = String(manualBody || '').trim();

  // Manual fallback mode
  if (cleanManualTitle || cleanManualBody) {
    const hash = crypto
      .createHash('sha1')
      .update(`${cleanManualTitle}::${cleanManualBody}`)
      .digest('hex')
      .slice(0, 12);
    const manualId = `manual-ref-${hash}`;
    const existing = db?.xhsReferenceNoteCache?.[manualId];
    if (existing && !forceRefresh) {
      if (!existing.styleBreakdown) {
        existing.styleBreakdown = await analyzeReferenceNoteStyle(existing, { llmConfig });
      }
      return { ok: true, fromCache: true, note: existing };
    }
    const note = {
      noteId: manualId,
      title: cleanManualTitle || sliceChars(cleanManualBody, 0, 24),
      fullDesc: cleanManualBody || cleanManualTitle,
      descSnippet: sliceChars(cleanManualBody || cleanManualTitle, 0, 110),
      type: manualType === 'video' ? 'video' : 'normal',
      authorNickname: String(manualAuthor || '手动粘贴爆款').trim(),
      likes: 0,
      collected: 0,
      comments: 0,
      coverUrl: '',
      sourceUrl: String(inputUrl || '').trim(),
      noteUrl: String(inputUrl || '').trim(),
      tags: [],
      topComments: [],
      isManual: true,
      fetchedAt: getBeijingNow().label,
    };
    note.styleBreakdown = await analyzeReferenceNoteStyle(note, { llmConfig });
    if (db) {
      if (!db.xhsReferenceNoteCache || typeof db.xhsReferenceNoteCache !== 'object') {
        db.xhsReferenceNoteCache = {};
      }
      db.xhsReferenceNoteCache[manualId] = note;
    }
    return { ok: true, fromCache: false, note };
  }

  // Fetch / cache lookup by URL or noteId
  const fetched = await fetchSingleXhsNoteDetail({
    inputUrl,
    noteId,
    db,
    integrationConfig,
    forceRefresh,
  });
  if (!fetched.ok) {
    return fetched;
  }

  const note = fetched.note;
  if (!note.styleBreakdown || forceRefresh) {
    note.styleBreakdown = await analyzeReferenceNoteStyle(note, { llmConfig });
    if (db) {
      if (!db.xhsReferenceNoteCache || typeof db.xhsReferenceNoteCache !== 'object') {
        db.xhsReferenceNoteCache = {};
      }
      db.xhsReferenceNoteCache[note.noteId] = note;
    }
  }
  return { ok: true, fromCache: Boolean(fetched.fromCache), note };
}

function buildFallbackBorrowedEvidence({ referenceNote, packet, breakdown, creator }) {
  const isFull = packet.completeness === 'full';
  const bodyFirstLine = stripSentences(
    String(referenceNote?.fullDesc || referenceNote?.videoTranscript || '')
  )[0];
  const originCorePoint = isFull
    ? sliceChars(
        breakdown?.coreTopicAngle ||
          (bodyFirstLine ? `原篇正文切入：${bodyFirstLine}` : `围绕「${referenceNote?.title || ''}」展开`),
        0,
        75
      )
    : `仅获取封面标题《${sliceChars(referenceNote?.title || '', 0, 22)}》，未获取正文细节`;
  const borrowedStructure = sliceChars(
    [breakdown?.titleFormula, breakdown?.paragraphRhythm].filter(Boolean).join('；') ||
      packet.engagementSignal.signalLabel,
    0,
    65
  );
  const topPain =
    packet.commentSignals.questions[0]?.content ||
    packet.commentSignals.objections[0]?.content ||
    packet.commentSignals.resonances[0]?.content ||
    '';
  const commentPainPoint = topPain
    ? `评论区真实高频点：「${sliceChars(topPain, 0, 48)}」`
    : isFull
      ? `基于互动信号（${packet.engagementSignal.signalLabel}），读者更关心适不适合自己及具体避坑细节`
      : '暂无已抓取评论，建议围绕读者最纠结的肤质/场景适配疑问展开';
  const b = creator?.onboardingProfile?.boundaries || {};
  const boundaryNote = b.canShowFace === false ? '不露脸第一视角实拍' : '本人真实实拍视角';
  const adaptationDiff = `保留原篇验证过的互动结构，但切换到「${creator?.name || '本账号'}」的${boundaryNote}重写，聚焦差异化结论并规避原句复述`;
  return {
    originCorePoint,
    borrowedStructure,
    commentPainPoint,
    adaptationDiff,
    contentCompleteness: packet.completeness,
  };
}

function buildFallbackTopicsFromRef({ referenceNote, creator, count, isAd, adBrief, packet = null, breakdown = null }) {
  const pkt = packet || buildNoteIdeationPacket(referenceNote, { mode: 'single' });
  const bd = breakdown || buildDeterministicStyleBreakdown(referenceNote);
  const refTitle = String(referenceNote?.title || '热门爆款主题').trim();
  const cleanPhrase = (raw) => {
    const segs = String(raw || '')
      .replace(/[!！?？।｜|，,、；;：:\s]+/g, '\n')
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (segs.length === 0) return '实用干货';
    const preferred = segs.find((s) => s.length >= 4 && s.length <= 12) || segs[0];
    return sliceChars(preferred, 0, 12);
  };
  const cleanCore = cleanPhrase(refTitle);
  const niche = String(creator?.niche || creator?.onboardingProfile?.occupationDetail || '日常分享')
    .split(/[\/、，,]/)[0]
    .trim();
  const adPrefix = isAd && adBrief?.productName ? `${adBrief.productName} · ` : '';
  const topPainObj =
    pkt.commentSignals.questions[0] ||
    pkt.commentSignals.objections[0] ||
    pkt.commentSignals.resonances[0] ||
    null;
  const topPainText = topPainObj ? sliceChars(topPainObj.content, 0, 32) : '';
  const baseEvidence = buildFallbackBorrowedEvidence({
    referenceNote,
    packet: pkt,
    breakdown: bd,
    creator,
  });

  const primaryTitle = topPainText
    ? clampTitle(`${adPrefix}${sliceChars(cleanCore, 0, 10)}：${sliceChars(topPainText.replace(/[？?！!]+$/g, ''), 0, 10)}`, 24)
    : clampTitle(`${adPrefix}${cleanCore}｜适合谁别踩坑`, 24);
  const primarySummary = topPainText
    ? `拆解原篇核心观点，并正面回应评论区高频疑问「${topPainText}」，给出明确分流结论。`
    : pkt.bodyDigest
      ? `基于原篇核心逻辑（${sliceChars(pkt.bodyDigest, 0, 38)}），换成「${creator?.name || '本账号'}」实话实说视角重做避坑/分流版。`
      : `紧贴原链接爆款命题，结合「${creator?.name || '本账号'}」的${niche}人设与真实拍摄场景做差异化适配。`;
  const primaryWhy = `原篇藏赞比 ${pkt.engagementSignal.collectToLikeRatio}（${pkt.engagementSignal.signalLabel}）${topPainText ? `，且评论区真实出现「${topPainText}」` : ''}，直接借其结构打差异化痛点更易承接互动。`;

  const templates = [
    {
      title: primaryTitle,
      summary: primarySummary,
      whyThisWorks: primaryWhy,
      angleType: '原篇同题适配',
      suggestedTitleHook: topPainText
        ? clampTitle(`${sliceChars(cleanCore, 0, 8)}到底适合谁`, 20)
        : clampTitle(`${sliceChars(cleanCore, 0, 10)}值不值别瞎冲`, 20),
      borrowedEvidence: baseEvidence,
    },
    {
      title: clampTitle(`${adPrefix}${sliceChars(cleanCore, 0, 10)}最容易踩的坑`, 24),
      summary: `从原笔记的反面误区切入，点出新手在${niche}场景里常犯的错误做法与更省心替代。`,
      whyThisWorks: '反差避坑型视角容易引发收藏与“我也这样”共鸣评论，适合作为原篇姐妹篇。',
      angleType: '反差避坑延展',
      suggestedTitleHook: clampTitle(`${sliceChars(cleanCore, 0, 12)}怎么避坑`, 20),
      borrowedEvidence: {
        ...baseEvidence,
        adaptationDiff: '反切误区与劝退人群，避免和原篇正面测评撞稿',
      },
    },
    {
      title: clampTitle(`${adPrefix}新手${sliceChars(cleanCore, 0, 9)}精简版步骤`, 24),
      summary: `拆解成 3 步懒人能直接照抄的实操流程，突出省钱/省时/不折腾。`,
      whyThisWorks: '清单步骤结构收藏率高，承接原篇流量后能进一步稳住账号实用标签。',
      angleType: '场景细分延伸',
      suggestedTitleHook: clampTitle(`3步搞定${sliceChars(cleanCore, 0, 9)}`, 20),
      borrowedEvidence: {
        ...baseEvidence,
        adaptationDiff: '重构为懒人 3 步清单格式，主打高收藏实操价值',
      },
    },
    {
      title: clampTitle(`${adPrefix}${sliceChars(cleanCore, 0, 10)}真实对比复盘`, 24),
      summary: `结合博主手头在用的 2 种常见方案做直观对比，给出明确适用人群建议。`,
      whyThisWorks: '对比实测增强真实可信度，能显著拉高评论区“适合我吗”的互动追问。',
      angleType: '实测对比延伸',
      suggestedTitleHook: clampTitle(`${sliceChars(cleanCore, 0, 8)}到底怎么选`, 20),
      borrowedEvidence: {
        ...baseEvidence,
        adaptationDiff: '扩展为横向对比复盘，突出不同预算/需求选型结论',
      },
    },
    {
      title: clampTitle(`${adPrefix}关于${sliceChars(cleanCore, 0, 9)}高频答疑`, 24),
      summary: `汇总同类读者最纠结的 2~3 个细节问题，用朋友聊天语气一次说透。`,
      whyThisWorks: '评论区痛点追问最易触发长停留与回访互动，适合连续排期打透垂直词。',
      angleType: '评论痛点追问',
      suggestedTitleHook: clampTitle(`被问爆的${sliceChars(cleanCore, 0, 9)}答疑`, 20),
      borrowedEvidence: {
        ...baseEvidence,
        adaptationDiff: '把评论区疑问独立拆成答疑帖，承接二次搜索流量',
      },
    },
  ];
  return templates.slice(0, count);
}

export async function generateTopicsFromReferenceNote({
  referenceNote,
  creator,
  org = null,
  db,
  count = 4,
  borrowMode = '',
  quotaDegradedToOne = false,
  isAd = false,
  adBrief = null,
  startDate = '',
  durationDays = 1,
  createdBy = '运营',
}) {
  const isDualBorrow = borrowMode === 'dual_borrow';
  const targetCount = isDualBorrow
    ? quotaDegradedToOne
      ? 1
      : Math.max(1, Math.min(2, Number(count || 2)))
    : Math.max(1, Math.min(5, Number(count || 4)));
  const isSingleBorrow = !isDualBorrow && targetCount === 1;
  const todayStr = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : getTodayDateStr();
  const safeDays = Math.max(1, Math.min(30, Number(durationDays || 1)));
  const expiresAt = getDateStrWithOffset(Math.max(7, safeDays));
  const nowLabel = getBeijingNow().label;
  const orgId = creator.orgId || org?.id || 'org-individual';
  const skincare = isSkincareContext(creator, org);
  const snapshot = buildReferenceNoteSnapshot(referenceNote);
  const breakdown = snapshot.styleBreakdown;
  const packet = buildNoteIdeationPacket(referenceNote, { mode: 'single' });

  db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
  const creatorXhsKeys = [
    creator.xhsAccountId,
    creator.xhsDiagnosis?.xhsUserId,
    creator.id,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  const ownCacheEntries = Object.values(db.xhsAccountCache || {}).filter((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const entryKeys = [
      entry.xhsUserId,
      entry.redId,
      entry.userId,
      entry.creatorId,
      ...(Array.isArray(entry.rawInputs) ? entry.rawInputs : []),
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    return creatorXhsKeys.some((k) => entryKeys.includes(k));
  });
  const ownRecent = ownCacheEntries[0] || db.xhsAccountCache?.[creator.id] || {};
  // Gather deduplicated creator history notes from all local/cache sources (0 API cost)
  const own90Res = getCreatorRecent30DayNotesWithComments({ creator, db, days: 90 });
  const rawOwnPool = [
    ...(Array.isArray(own90Res?.notes) ? own90Res.notes : []),
    ...(Array.isArray(ownRecent.archivedNotes) ? ownRecent.archivedNotes : []),
    ...(Array.isArray(ownRecent.recentNotesSample) ? ownRecent.recentNotesSample : []),
    ...(Array.isArray(ownRecent.notes) ? ownRecent.notes : []),
    ...(Array.isArray(ownRecent.recentNotes) ? ownRecent.recentNotes : []),
  ];
  const ownHistoryDedup = [];
  const ownSeenKey = new Set();
  for (const n of rawOwnPool) {
    if (!n || typeof n !== 'object') continue;
    const nt = String(n.title || '').trim();
    const nid = String(n.noteId || '').trim();
    const key = nid || nt.toLowerCase();
    if (!key || !nt || ownSeenKey.has(key)) continue;
    ownSeenKey.add(key);
    ownHistoryDedup.push({
      noteId: nid,
      title: nt,
      likes: Number(n.likes ?? n.metrics?.likes ?? 0),
      collected: Number(n.collected ?? n.metrics?.collected ?? 0),
      comments: Number(n.comments ?? n.metrics?.comments ?? 0),
      summary: sliceChars(String(n.fullDesc || n.descSnippet || '').replace(/\s+/g, ' ').trim(), 0, 70),
      topComment: Array.isArray(n.topComments) && n.topComments[0]?.content
        ? sliceChars(String(n.topComments[0].content).trim(), 0, 45)
        : '',
    });
  }
  const ownTopHistory = [...ownHistoryDedup]
    .sort((a, b) => b.likes + b.collected * 1.5 - (a.likes + a.collected * 1.5))
    .slice(0, 6);
  const validOwnTitles = ownHistoryDedup.map((n) => n.title).filter(Boolean);
  const ownTopHistoryLines = ownTopHistory.map((n, i) => {
    const bits = [`${i + 1}. 《${n.title}》（赞${n.likes}/藏${n.collected}）`];
    if (n.summary) bits.push(`核心:${n.summary}`);
    if (n.topComment) bits.push(`热评:${n.topComment}`);
    return bits.join('｜');
  });
  const recentOwnTitles = validOwnTitles.slice(0, 12);

  const filterRealHistoryTitles = (rawList) => {
    if (!Array.isArray(rawList) || validOwnTitles.length === 0) return [];
    const matched = [];
    const seen = new Set();
    for (const raw of rawList) {
      const clean = String(raw || '').replace(/^[《「『"'\s]+|[》」』"'\s]+$/g, '').trim();
      if (!clean || clean.length < 3) continue;
      const real = validOwnTitles.find(
        (t) => t === clean || t.includes(clean) || clean.includes(t)
      );
      if (real && !seen.has(real)) {
        seen.add(real);
        matched.push(real);
      }
      if (matched.length >= 2) break;
    }
    return matched;
  };

  const baseFallback = buildFallbackTopicsFromRef({
    referenceNote,
    creator,
    count: Math.max(2, targetCount),
    isAd,
    adBrief,
    packet,
    breakdown,
  });
  const fallbackList = isDualBorrow
    ? (() => {
        const refTitle = String(referenceNote?.title || '热门爆款主题').trim();
        const topOwnTitle = ownTopHistory[0]?.title || '';
        const topPainObj =
          packet.commentSignals.objections[0] ||
          packet.commentSignals.questions[0] ||
          packet.commentSignals.resonances[0] ||
          null;
        const painSnippet = topPainObj ? sliceChars(topPainObj.content, 0, 32) : '';
        const alignedItem = {
          ...baseFallback[0],
          title: clampTitle(
            isAd && adBrief?.productName
              ? `${adBrief.productName} · ${sliceChars(refTitle, 0, 14)}`
              : sliceChars(refTitle, 0, 22),
            24
          ),
          angleType: '原篇同题版',
          borrowRole: 'aligned',
          summary: `紧扣原对标笔记《${sliceChars(refTitle, 0, 18)}》核心命题与受众，改成「${creator?.name || '本账号'}」实拍口径稳接同类流量。`,
          borrowedEvidence: {
            ...baseFallback[0].borrowedEvidence,
            adaptationDiff: `保持与原篇同题同受众，切换到「${creator?.name || '本账号'}」拍摄底线去洗稿重写`,
          },
        };
        const optItem = {
          ...baseFallback[0],
          title: painSnippet
            ? clampTitle(`${sliceChars(refTitle, 0, 10)}｜${sliceChars(painSnippet.replace(/[？?！!]+$/g, ''), 0, 11)}`, 24)
            : clampTitle(`${sliceChars(refTitle, 0, 12)}：避坑+适配自查版`, 24),
          angleType: 'AI 综合最优',
          borrowRole: 'ai_optimized',
          summary: painSnippet
            ? `融合精彩评论痛点「${painSnippet}」与博主历史爆款表达${topOwnTitle ? `（参考《${sliceChars(topOwnTitle, 0, 12)}》）` : ''}，升级为更有收藏转化力的切口。`
            : `结合博主人设与历史高互动表达，把原篇结构升级为更易收藏的避坑自查框架。`,
          whyThisWorks: `原篇藏赞比 ${packet.engagementSignal.collectToLikeRatio}，叠加${painSnippet ? `评论区高频痛点「${painSnippet}」` : '博主账号人设优势'}${topOwnTitle ? `及历史高赞笔记《${sliceChars(topOwnTitle, 0, 12)}》基因` : ''}，综合点击与互动预期优于单纯复刻。`,
          borrowedEvidence: {
            ...baseFallback[0].borrowedEvidence,
            aiUpgradeNote: `相比同题保底版，这条重点强化了${painSnippet ? '评论区真实痛点回应' : '高收藏清单结构'}${topOwnTitle ? `并复用《${sliceChars(topOwnTitle, 0, 12)}》的账号高互动切口` : '并更贴合本号人设'}。`,
            ownHistoryNotesUsed: topOwnTitle ? [topOwnTitle] : [],
          },
        };
        return quotaDegradedToOne || targetCount === 1 ? [optItem] : [alignedItem, optItem];
      })()
    : baseFallback.slice(0, targetCount);

  const confirmedForCreator = db.contentTopics.filter(
    (t) => t.creatorId === creator.id && ['selected', 'dispatched', 'in_progress', 'completed'].includes(t.status)
  );

  let candidates = fallbackList;
  let usedLlm = false;
  let llmProvider = 'rule_fallback';
  if (canUseLlmConfig(db?.llmConfig)) {
    try {
      const { entry: ctxEntry } = await getOrBuildCreatorContextCache({ creator, org, db });
      const b = creator?.onboardingProfile?.boundaries || {};
      const boundaryLine = [
        b.canShowFace === false ? '不露脸（仅拍手部/质地/桌面）' : '可出镜',
        b.canRecordVoice === false ? '仅打字不出声' : '可录语音',
        b.canShootWorkplace === false ? '仅居家/桌面' : '可拍门店/工作现场',
      ].join('、');

      const sysPrompt = isDualBorrow
        ? quotaDegradedToOne || targetCount === 1
          ? `你是 10 万+ 粉丝的小红书资深内容策划主编。由于博主今日剩余选题配额仅 1 条，请综合深读参考笔记正文、精彩评论痛点、博主自身人设/肤质/拍摄底线，以及【博主高互动历史笔记】，直接产出【正好 1 条 AI 综合最优升级版】选题（borrowRole 固定为 "ai_optimized"）。\n` +
            `要求：\n1) 默认围绕原篇同产品/同细分赛道做评论痛点与人设升级；仅当原篇肤质/品类与博主明显错位时，才把爆款结构与评论情绪迁移到博主历史最擅长的方向，并在 aiUpgradeNote 中说明原因；\n` +
            `2) ownHistoryNotesUsed 只能填下方【博主高互动历史笔记】中真实存在的完整标题（0~2 篇，无合适可留 []），严禁编造标题；\n` +
            `3) 严禁脑补未出现的具体产品/化学表活（粉底/面霜中严禁出现 SLS/ALS）；版本名须写具体（如丰润版 vs 紧塑版）；不把口嗨约数写成铁律；标题钩子 <= 20 字语义完整，禁用“炸脸”“内行人锐评”。\n` +
            `严格只输出合法 JSON：{"topics":[{"borrowRole":"ai_optimized","title":"升级选题标题(10-24字)","summary":"一句话说明具体讲什么与核心结论(24-60字)","whyThisWorks":"为什么综合效果更好(30-80字)","angleType":"AI 综合最优","suggestedTitleHook":"<=20字钩子标题","borrowedEvidence":{"originCorePoint":"原篇核心观点(20-65字)","borrowedStructure":"借鉴的高互动结构(18-55字)","commentPainPoint":"评论区真实高价值痛点(15-55字)","adaptationDiff":"结合博主人设与历史的差异化改编(20-65字)","aiUpgradeNote":"相比直接照搬原题，这条综合升级了什么、为什么效果更好(30-75字)","ownHistoryNotesUsed":["真实历史笔记标题"]}}]}`
          : `你是 10 万+ 粉丝的小红书资深内容策划主编。运营点中了一篇参考笔记，请你一次产出【正好 2 条分工鲜明的双轨选题】：\n` +
            `【第 1 条 · borrowRole: "aligned" · 原篇同题版】：选题核心命题、目标人群、主流量钩子与原对标笔记【基本一致】，稳稳承接原爆款已验证的流量池。仅做去洗稿化重写（严禁照抄原句超8字或照搬原篇独有词如“省流版”）、版本消歧、并适配博主拍摄底线（不露脸/单品实拍等）。\n` +
            `【第 2 条 · borrowRole: "ai_optimized" · AI 综合最优版】：AI 必须综合【原篇核心观点 + 评论区精彩高价值痛点（过敏/翻车/竞品对比/追问） + 当前博主人设/肤质/拍摄底线 + 下方博主高互动历史笔记的爆款基因】，打磨出一条 AI 认为对本账号【综合效果最好、明显不同于第 1 条】的升级选题！\n` +
            `智能跳脱尺度：默认围绕**同产品/同细分赛道**做评论痛点与人设升级（如竞品横评、致敏排查、避坑自查框架）；仅当原篇肤质/品类与博主明显错位时，才把爆款结构与评论情绪迁移到博主历史最擅长的细分方向，并在 aiUpgradeNote 中讲清原因！\n` +
            `共同红线：\n` +
            `1) 两条选题标题与切口必须拉开明显差距，绝不允许第 2 条只是第 1 条换几个字！\n` +
            `2) ownHistoryNotesUsed 只能填下方【博主高互动历史笔记】里真实存在的标题（0~2 篇，没有就留 []），严禁编造标题！\n` +
            `3) 若原篇提示「看图弱文」或「仅封面标题」，严禁脑补未出现的图片清单或化学表活（粉底/面霜中严禁出现 SLS/ALS）。版本名须具体写清（如丰润版 vs 紧塑版），不把口语估算值写成铁律。\n` +
            `4) 标题钩子 <= 20 字且语义完整，禁用“炸脸”“内行人锐评”；全程纯中文，严禁照抄原句超过 8 字；非护肤赛道严禁出现护肤词。\n` +
            `严格只输出合法 JSON：{"topics":[{"borrowRole":"aligned","title":"第1条同题选题标题(10-24字)","summary":"一句话说明核心内容(24-60字)","whyThisWorks":"为什么稳接原爆款流量(25-70字)","angleType":"原篇同题版","suggestedTitleHook":"<=20字钩子标题","borrowedEvidence":{"originCorePoint":"原篇核心观点(20-65字)","borrowedStructure":"保留的原篇互动结构(18-55字)","commentPainPoint":"原篇关联的核心痛点(15-55字)","adaptationDiff":"去洗稿及适配本号拍摄底线的调整(18-55字)"}},{"borrowRole":"ai_optimized","title":"第2条AI综合最优标题(10-24字)","summary":"一句话说明升级后的切口与结论(24-60字)","whyThisWorks":"为什么综合点击/收藏/转化优于原题(30-80字)","angleType":"AI 综合最优","suggestedTitleHook":"<=20字钩子标题","borrowedEvidence":{"originCorePoint":"原篇核心观点(20-65字)","borrowedStructure":"升级重构后的结构逻辑(18-55字)","commentPainPoint":"重点承接的精彩评论痛点(15-55字)","adaptationDiff":"结合人设与历史爆款的差异化改编(20-65字)","aiUpgradeNote":"相比第1条原篇同题版，这条综合升级了什么、为什么更适合本号(30-75字)","ownHistoryNotesUsed":["真实历史笔记标题"]}}]}`
        : isSingleBorrow
          ? `你是 10 万+ 粉丝的小红书资深内容策划主编（专攻爆款二创与高转化借题）。\n` +
            `运营指定了 1 篇参考笔记，请你深读其完整正文、视频口播、互动比信号（藏赞比/评赞比）与去噪后的真实评论，为当前博主提炼【正好 1 条最精准、能直接拍、差异化鲜明】的选题。\n` +
            `硬性红线：\n` +
            `1) 严禁同义词换壳式假借题，也严禁洗稿照搬原篇独有结构词（例如原篇写了“省流版”就必须换全新表达）！必须挖出评论区里更高价值的细分痛点、过敏/翻车提醒或竞品横评需求，做出明显增量价值。\n` +
            `2) 若原篇提示「正文字短且依赖图片信息（系统未读图）」或「仅封面标题」，严禁脑补未出现的具体产品清单或化学表活（绝对禁止往粉底/面霜里脑补 SLS/ALS 或“前五位查香精”）。\n` +
            `3) 【版本消歧】若原篇同时提到质地版本（如丰润霜 vs 紧塑霜）和迭代代数（如1.0 vs 2.0），标题与摘要必须写清具体版本名，严禁含糊统称“两版”或混为一谈！\n` +
            `4) 【事实克制】不把原篇口嗨估算值（如“大概35%”）或未核实自造译名升级为确定性铁律，须加“按原篇说法/待核实”或客观克制表述。\n` +
            `5) 【肤质与人设对齐】必须贴合当前博主已知肤质/人设/拍摄底线（不露脸等）并避开下方近期已发标题撞题；如博主肤质与原篇人群冲突，自动切换成客观成分拆解视角而非强行假装本人实测。\n` +
            `6) 标题钩子 <= 20 字且语义完整，禁用生造怪词（如“炸脸”）和油腻口号（如“内行人锐评”）；全程纯中文，严禁照抄原句超过 8 字；非护肤赛道严禁出现护肤词。\n` +
            `严格只输出合法 JSON：{"topics":[{"title":"精准选题标题(10-24字，版本/对象明确)","summary":"一句话讲清本篇具体讲什么、给什么明确结论(24-60字)","whyThisWorks":"为什么借这篇能爆：讲清原篇数据信号+评论区痛点+本账号适配点(30-80字)","angleType":"原篇同题适配","suggestedTitleHook":"小红书成稿标题钩子(<=20字，语义完整)","borrowedEvidence":{"originCorePoint":"原篇正文真正讲透的核心观点/干货机制(20-65字)","borrowedStructure":"借用了原篇哪套高互动结构/节奏/反差逻辑(18-55字)","commentPainPoint":"从原篇评论区提炼出的真实提问或质疑痛点(15-55字，无评论则写基于正文的潜在读者疑虑)","adaptationDiff":"针对当前博主人设/受众/底线做了哪些差异化改编，避免洗稿撞稿(20-65字)"}}]}`
          : `你是资深小红书内容策划专家。运营提供了一篇爆款单篇笔记，请深读完整正文、互动比信号与真实评论，据此裂变生成正好 ${targetCount} 条适配当前博主的候选选题。\n` +
            `硬性要求：\n` +
            `1) 第 1 条（数组 index 0）必须是原链接笔记核心机制与评论痛点的精准同题适配版（angleType 固定为「原篇同题适配」，严禁同义词换壳与洗稿照搬独有词）；\n` +
            `2) 第 2~${targetCount} 条基于原篇爆款结构做差异化裂变延展（如反差避坑延展、场景细分延伸、实测对比延伸、评论痛点追问）；\n` +
            `3) 纯中文输出，严禁照抄原句超过10字；非护肤赛道严禁出现护肤词；涉及不同产品版本时明确写出版本名，禁止混称“两版”。\n` +
            `只输出合法 JSON：{"topics":[{"title":"选题标题(10-24字)","summary":"一句话切口说明(18-50字)","whyThisWorks":"为什么值得拍(25-65字)","angleType":"角度标签","suggestedTitleHook":"建议标题钩子(<=20字)","borrowedEvidence":{"originCorePoint":"原篇核心观点(18-55字)","borrowedStructure":"借鉴的高互动结构(16-48字)","commentPainPoint":"评论区真实提问或痛点(14-50字)","adaptationDiff":"针对本账号的差异化改编(16-55字)"}}]}`;

      const userPrompt = [
        packet.promptText,
        `【6维风格拆解】切口：${breakdown.coreTopicAngle}｜标题公式：${breakdown.titleFormula}｜钩子：${breakdown.openingHook}｜节奏：${breakdown.paragraphRhythm}｜口吻：${breakdown.toneAndEmoji}｜互动：${breakdown.endingCta}`,
        `【当前博主】${creator.name}｜赛道：${creator.niche || creator.onboardingProfile?.occupationDetail || '日常分享'}｜人设备注：${creator.personaNotes || '自然真实'}｜拍摄底线：${boundaryLine}｜护肤垂类=${skincare ? '是' : '否'}`,
        ownTopHistoryLines.length > 0
          ? `【博主高互动历史笔记（供第2条AI综合最优版汲取爆款基因与真实表达优势，严禁编造列表外的标题）】\n${ownTopHistoryLines.join('\n')}`
          : '',
        recentOwnTitles.length > 0 ? `【博主近期已发标题（主动避开撞题）】${recentOwnTitles.join('｜')}` : '',
        `【商单约束】${isAd && adBrief ? JSON.stringify(adBrief) : '非商单'}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const meta = await callChatCompletionWithMeta(db.llmConfig, {
        systemPrompt: sysPrompt,
        stableContextBlock: ctxEntry?.stableContextBlock || '',
        userPrompt,
        temperature: isDualBorrow ? 0.5 : isSingleBorrow ? 0.45 : 0.55,
        timeoutMs: isDualBorrow ? 95_000 : isSingleBorrow ? 85_000 : 75_000,
        primaryTimeoutMs: isDualBorrow ? 55_000 : isSingleBorrow ? 45_000 : 40_000,
        fallbackTimeoutMs: 35_000,
        fastFallbackTimeoutMs: 25_000,
        reasoningEffort: 'low',
        responseFormatJson: true,
      });
      const parsed = meta?.content ? extractJsonObject(meta.content) : null;
      const rawArr = Array.isArray(parsed?.topics) ? parsed.topics : [];
      if (rawArr.length >= 1) {
        const cleaned = rawArr
          .slice(0, targetCount)
          .map((it, idx) => {
            const fb = fallbackList[idx] || fallbackList[0];
            const rawBe = it?.borrowedEvidence && typeof it.borrowedEvidence === 'object' ? it.borrowedEvidence : {};
            const resolvedRole = isDualBorrow
              ? quotaDegradedToOne || targetCount === 1
                ? 'ai_optimized'
                : idx === 0
                  ? 'aligned'
                  : 'ai_optimized'
              : undefined;
            const realHistoryUsed =
              resolvedRole === 'ai_optimized'
                ? filterRealHistoryTitles(rawBe.ownHistoryNotesUsed)
                : [];
            const aiUpgradeNote =
              resolvedRole === 'ai_optimized'
                ? sliceChars(
                    String(rawBe.aiUpgradeNote || fb?.borrowedEvidence?.aiUpgradeNote || '').trim(),
                    0,
                    110
                  )
                : '';
            return {
              ...(resolvedRole ? { borrowRole: resolvedRole } : {}),
              title: clampTitle(String(it?.title || fb?.title || ''), 24),
              summary: sliceChars(String(it?.summary || fb?.summary || '').trim(), 0, 110),
              whyThisWorks: sliceChars(String(it?.whyThisWorks || fb?.whyThisWorks || '').trim(), 0, 160),
              angleType: isDualBorrow
                ? resolvedRole === 'aligned'
                  ? '原篇同题版'
                  : 'AI 综合最优'
                : idx === 0
                  ? '原篇同题适配'
                  : sliceChars(String(it?.angleType || fb?.angleType || '裂变延展').trim(), 0, 10),
              suggestedTitleHook: clampTitle(
                String(it?.suggestedTitleHook || it?.title || fb?.suggestedTitleHook || ''),
                20
              ),
              borrowedEvidence: {
                originCorePoint: sliceChars(
                  String(rawBe.originCorePoint || fb?.borrowedEvidence?.originCorePoint || '').trim(),
                  0,
                  90
                ),
                borrowedStructure: sliceChars(
                  String(rawBe.borrowedStructure || fb?.borrowedEvidence?.borrowedStructure || '').trim(),
                  0,
                  80
                ),
                commentPainPoint: sliceChars(
                  String(rawBe.commentPainPoint || fb?.borrowedEvidence?.commentPainPoint || '').trim(),
                  0,
                  80
                ),
                adaptationDiff: sliceChars(
                  String(rawBe.adaptationDiff || fb?.borrowedEvidence?.adaptationDiff || '').trim(),
                  0,
                  90
                ),
                ...(aiUpgradeNote ? { aiUpgradeNote } : {}),
                ...(realHistoryUsed.length > 0 ? { ownHistoryNotesUsed: realHistoryUsed } : {}),
                contentCompleteness: packet.completeness,
              },
            };
          })
          .filter((it) => it.title);
        while (cleaned.length < targetCount) {
          cleaned.push(fallbackList[cleaned.length]);
        }
        candidates = cleaned.slice(0, targetCount);
        usedLlm = true;
        llmProvider = meta.provider || 'deepseek';
      }
    } catch {
      candidates = fallbackList;
    }
  }

  const borrowPairId = isDualBorrow && candidates.length === 2 ? makeId('bp') : '';

  const refUrl = String(snapshot.sourceUrl || '').trim();
  const topValidQuotes = packet.commentSignals.topValidQuotes.slice(0, 3);
  const autoRefLinks =
    snapshot.noteId || refUrl
      ? [
          {
            url: refUrl || `https://www.xiaohongshu.com/explore/${snapshot.noteId}`,
            noteId: snapshot.noteId,
            title: snapshot.title,
            authorNickname: snapshot.authorNickname,
            noteType: snapshot.type,
            likes: snapshot.likes,
            sourceLabel: isSingleBorrow ? '借这篇出题' : '单篇爆款对标',
          },
        ]
      : [];

  // Insert in reverse order when unshifting so index 0 stays at the very top of the candidate list
  const created = candidates.map((c, idx) => {
    const role = isDualBorrow
      ? c.borrowRole || (quotaDegradedToOne || candidates.length === 1 ? 'ai_optimized' : idx === 0 ? 'aligned' : 'ai_optimized')
      : undefined;
    const sources = isDualBorrow
      ? role === 'aligned'
        ? ['单篇爆款·原篇同题']
        : [
            '单篇爆款·AI综合最优',
            ...(Array.isArray(c.borrowedEvidence?.ownHistoryNotesUsed) &&
            c.borrowedEvidence.ownHistoryNotesUsed.length > 0
              ? ['博主历史爆款基因']
              : []),
          ]
      : [isSingleBorrow ? '单篇爆款深度借题' : '单篇爆款对标'];
    const topic = {
      id: makeId('tp'),
      orgId,
      creatorId: creator.id,
      sourceType: isAd ? 'ad_task' : 'ai_comprehensive',
      status: 'candidate',
      title: c.title,
      summary: c.summary,
      whyThisWorks: c.whyThisWorks,
      angleType: isDualBorrow
        ? role === 'aligned'
          ? '原篇同题版'
          : 'AI 综合最优'
        : idx === 0
          ? '原篇同题适配'
          : c.angleType,
      suggestedTitleHook: c.suggestedTitleHook,
      priority: isAd ? 'urgent' : role === 'ai_optimized' || idx === 0 ? 'high' : 'normal',
      isAd: Boolean(isAd),
      topicDateStr: todayStr,
      expiresAt,
      inspirationSources: sources,
      referenceNoteId: snapshot.noteId,
      referenceNoteSnapshot: snapshot,
      ...(autoRefLinks.length > 0 ? { referenceLinks: autoRefLinks } : {}),
      borrowedEvidence: c.borrowedEvidence,
      ...(borrowPairId ? { borrowPairId } : {}),
      ...(role ? { borrowRole: role } : {}),
      ...(topValidQuotes.length > 0
        ? {
            sourceEvidence: {
              originNoteId: snapshot.noteId,
              originNoteTitle: snapshot.title,
              metricsSnapshot: {
                likes: snapshot.likes,
                collected: snapshot.collected,
                comments: snapshot.comments,
              },
              quotes: topValidQuotes,
            },
          }
        : {}),
      isPrimaryReferenceTopic: isDualBorrow ? role === 'aligned' : idx === 0,
      ...(isAd && adBrief ? { adBrief } : {}),
      viralRef: {
        sourceNoteId: snapshot.noteId,
        noteUrl: refUrl,
        originTitle: snapshot.title,
        authorNickname: snapshot.authorNickname,
        likes: snapshot.likes,
        viralFormula: {
          emotionHook: breakdown.openingHook,
          titleTemplate: breakdown.titleFormula,
          structureSteps: [breakdown.openingHook, breakdown.paragraphRhythm, breakdown.endingCta],
          saveCommentTrigger: breakdown.endingCta,
        },
        differentiationNote: c.borrowedEvidence?.adaptationDiff || '',
      },
      createdBy,
      createdAt: nowLabel,
      updatedAt: nowLabel,
    };
    topic.duplicateWarning = detectTopicHistoryDuplicate(topic, {
      recentNotes: ownRecent.archivedNotes || ownRecent.recentNotesSample || ownRecent.notes || ownRecent.recentNotes || [],
      confirmedTopics: confirmedForCreator,
    });
    return topic;
  });

  for (let i = created.length - 1; i >= 0; i -= 1) {
    db.contentTopics.unshift(created[i]);
  }

  const quota = getDailyTopicQuotaState(db, creator.id, isAd, todayStr);
  return {
    referenceNote: snapshot,
    created,
    quota,
    contentCompleteness: packet.completeness,
    ...(borrowPairId ? { borrowPairId } : {}),
    usedLlm,
    llmProvider,
  };
}

function buildFallbackReferenceDraft({
  referenceNote,
  creator,
  contentFormat,
  submissionText,
  extraNotes,
  isAd,
  adBrief,
}) {
  const breakdown = referenceNote?.styleBreakdown || buildDeterministicStyleBreakdown(referenceNote);
  const rawRefTitle = String(referenceNote?.title || '实用好物分享').trim();
  const focus = sliceChars(
    String(extraNotes || submissionText || creator?.niche || '日常真实体验').trim(),
    0,
    18
  );
  const baseTitle = isAd && adBrief?.productName
    ? clampTitle(`${adBrief.productName}实测｜${focus}`, 20)
    : clampTitle(`同款思路｜${focus}`, 20);
  const coverHeadline = `${sliceChars(focus, 0, 10)} / 真实实测体验 / 不绕弯直接说`;

  const bodyParts = [
    `最近被好多人问起「${sliceChars(rawRefTitle, 0, 12)}」这类问题，我干脆把这段时间的真实用法摊开聊聊。`,
    submissionText
      ? `先说我自己的实际体感：${sliceChars(submissionText, 0, 140)}`
      : `核心思路其实很简单：别堆太复杂的步骤，抓住最贴合「${creator?.niche || '日常需求'}」的 1~2 个关键细节就够了。`,
    extraNotes ? `这次特别想补充的一点：${sliceChars(extraNotes, 0, 100)}` : '',
    isAd && adBrief?.sellingPoints?.length
      ? `手头这支最打动我的是：${adBrief.sellingPoints.slice(0, 2).join('，')}。`
      : '用下来最明显的感受是流程顺手多了，踩坑概率小了不少。',
    '你们平时遇到类似情况会怎么处理？评论区聊聊，看到都会回～',
  ].filter(Boolean);

  const tags = [
    `#${String(creator?.niche || '日常分享').split(/[\/、，,]/)[0].replace(/^#/, '').trim() || '日常分享'}`,
    '#真实体验',
    '#干货分享',
  ];

  const videoScript =
    contentFormat === 'video_script'
      ? {
          hook3s: `先说结论：${sliceChars(focus, 0, 14)}真不用搞太复杂。`,
          segments: [
            {
              durationSec: 10,
              spokenText: bodyParts[0],
              visualTip: '自然光近景直入主题',
            },
            {
              durationSec: 15,
              spokenText: bodyParts[1],
              visualTip: '手部展示细节与使用状态',
            },
            {
              durationSec: 8,
              spokenText: bodyParts[bodyParts.length - 1],
              visualTip: '口播总结并引导评论区互动',
            },
          ],
          endingCta: '你们平时怎么选的？评论区说说你的情况。',
        }
      : undefined;

  return {
    title: baseTitle,
    coverHeadline,
    body: bodyParts.join('\n\n'),
    tags,
    ...(videoScript ? { videoScript } : {}),
    styleBreakdown: breakdown,
    generatedBy: 'rule_fallback',
  };
}

function buildFallbackUpgradeReferenceDraft({
  referenceNote,
  creator,
  contentFormat,
  submissionText,
  extraNotes,
  isAd,
  adBrief,
  commentQuotes = [],
  aiMaterialSummary = '',
}) {
  const breakdown = referenceNote?.styleBreakdown || buildDeterministicStyleBreakdown(referenceNote);
  const rawRefTitle = String(referenceNote?.title || '实用干货').trim();
  const focus = sliceChars(
    rawRefTitle.replace(/^[0-9０-９%]+|[!！?？]+$/g, '').trim() || '选品避坑',
    0,
    10
  );
  const baseTitle = isAd && adBrief?.productName
    ? clampTitle(`${adBrief.productName}怎么用｜${focus}`, 20)
    : clampTitle(`别踩坑｜${focus}升级版`, 20);
  const coverHeadline = `${sliceChars(focus, 0, 9)} / 评论区都在问 / 一次讲透避坑`;
  const topPain = commentQuotes[0] ? sliceChars(commentQuotes[0], 0, 42) : '';
  const nicheLead = String(creator?.niche || '日常护理').split(/[\/、，,]/)[0].trim() || '日常护理';

  const bodyParts = [
    topPain
      ? `刷到大家都在纠结「${topPain}」，结合原爆款思路和我的「${nicheLead}」实操经验，直接给更落地的一版结论。`
      : `看完「${sliceChars(rawRefTitle, 0, 12)}」这类高收藏写法，我把容易漏掉的实操细节补齐了，照着做更稳。`,
    aiMaterialSummary
      ? `重点先记这句：${sliceChars(aiMaterialSummary, 0, 120)}`
      : submissionText
        ? `我自己的实测反馈：${sliceChars(submissionText, 0, 130)}`
        : `避坑核心就两条：先判断自己的真实场景和耐受度，再决定精简到几步，别盲目叠猛料。`,
    extraNotes ? `额外加一条实操提醒：${sliceChars(extraNotes, 0, 100)}` : '',
    isAd && adBrief?.sellingPoints?.length
      ? `这次搭配的是 ${adBrief.brandName || ''} ${adBrief.productName || ''}，更适合关注「${adBrief.sellingPoints.slice(0, 2).join('、')}」的朋友。`
      : '建议先收藏备用，用之前按这 2 步核对一遍，少走弯路也更省预算。',
    '你目前卡在哪一步？把你的情况打在评论区，我按你的需求给你避坑建议～',
  ].filter(Boolean);

  const tags = [
    `#${nicheLead.replace(/^#/, '')}`,
    '#避坑指南',
    '#新手抄作业',
  ];

  const videoScript =
    contentFormat === 'video_script'
      ? {
          hook3s: topPain
            ? `很多人都在问「${sliceChars(topPain, 0, 14)}」，今天直接把升级结论讲透。`
            : `别再只抄一半作业了，${sliceChars(focus, 0, 12)}真正容易翻车的是这步。`,
          segments: [
            { durationSec: 10, spokenText: bodyParts[0], visualTip: '贴出评论痛点花字开场' },
            { durationSec: 16, spokenText: bodyParts[1], visualTip: '分条展示对比与实操步骤' },
            { durationSec: 8, spokenText: bodyParts[bodyParts.length - 1], visualTip: '定格要点总结卡并引导提问' },
          ],
          endingCta: '把你的具体情况打评论区，我帮你看适不适合。',
        }
      : undefined;

  return {
    title: baseTitle,
    coverHeadline,
    body: bodyParts.join('\n\n'),
    tags,
    ...(videoScript ? { videoScript } : {}),
    styleBreakdown: breakdown,
    generatedBy: 'rule_fallback',
  };
}

export async function generatePostFromReferenceNote({
  referenceNote,
  creator,
  org = null,
  db,
  post = null,
  mode = 'append_candidate',
  contentFormat = '',
  extraNotes = '',
  createdBy = '运营',
  dualVersions = false,
}) {
  const effectiveMode = mode === 'standalone' || !post ? 'standalone' : 'append_candidate';
  const snapshot = buildReferenceNoteSnapshot(referenceNote);
  const breakdown = snapshot.styleBreakdown;
  const now = getBeijingNow().label;

  const effectiveFormat =
    effectiveMode === 'append_candidate' && post
      ? post.contentFormat === 'video_script'
        ? 'video_script'
        : 'image_post'
      : contentFormat === 'video_script' || contentFormat === 'image_post'
        ? contentFormat
        : referenceNote?.type === 'video'
          ? 'video_script'
          : 'image_post';

  const isAd = Boolean(post?.isAd);
  const adBrief = post?.adBriefSnapshot || null;
  const srcTask =
    post?.sourceTaskId && Array.isArray(db?.microTasks)
      ? db.microTasks.find((t) => t.id === post.sourceTaskId) || null
      : null;
  const submissionText = String(
    srcTask?.submission?.asrTranscript || srcTask?.submission?.audioTranscript || srcTask?.submission?.inputText || ''
  ).trim();
  const submissionImages = Array.isArray(srcTask?.submission?.imageUrls)
    ? srcTask.submission.imageUrls.filter(Boolean)
    : Array.isArray(post?.candidateAssets)
      ? post.candidateAssets.filter(Boolean)
      : [];

  const canLlm = canUseLlmConfig(db?.llmConfig);
  const originalBodyForSim = String(referenceNote?.fullDesc || referenceNote?.descSnippet || '').trim();
  const commentSignals = extractCommentSignals(referenceNote?.topComments);
  const commentQuotes = commentSignals.topValidQuotes.slice(0, 5);
  const aiResearchContext = post?.aiContentMaterial
    ? buildResearchPromptContext(post.aiContentMaterial)
    : '';
  const aiMaterialSummary = String(post?.aiContentMaterial?.summary || '').trim();

  const ctxEntry = canLlm
    ? (await getOrBuildCreatorContextCache({ creator, org, db })).entry
    : null;

  const produceReferenceCandidate = async ({ variant = 'strict' }) => {
    const isUpgrade = variant === 'ai_upgrade';
    let draft = isUpgrade
      ? buildFallbackUpgradeReferenceDraft({
          referenceNote,
          creator,
          contentFormat: effectiveFormat,
          submissionText,
          extraNotes,
          isAd,
          adBrief,
          commentQuotes,
          aiMaterialSummary,
        })
      : buildFallbackReferenceDraft({
          referenceNote,
          creator,
          contentFormat: effectiveFormat,
          submissionText,
          extraNotes,
          isAd,
          adBrief,
        });

    if (canLlm) {
      const runLlmPass = async (antiDupWarning = '') => {
        const sysPrompt = isUpgrade
          ? effectiveFormat === 'video_script'
            ? '你是小红书爆款内容总监与编导。请吸取参考爆款的传播优点，并综合「原篇评论区真实疑问与痛点」「当前博主人设边界与历史风格」「已有素材与深度研究底稿（若有）」，重写 1 份视角更准、信息更扎实、转化更高的升级版口播脚本。必须与“单纯复刻原篇”形成清晰差异化，严禁照抄原句（连续 8 字以上不得雷同）。标题<=20字。只输出合法 JSON：{"title":"<=20字","coverHeadline":"封面大字","body":"配文(60-130字)","tags":["#标签1","#标签2"],"videoScript":{"hook3s":"黄金3秒开场","segments":[{"durationSec":12,"spokenText":"口语逐字词","visualTip":"镜头建议"}],"endingCta":"结尾互动"}}'
            : '你是小红书爆款内容总监与资深主笔。请吸取参考爆款的传播优点，并综合「原篇评论区真实疑问与痛点」「当前博主人设边界与历史风格」「已有素材与深度研究底稿（若有）」，重写 1 篇视角更准、干货更扎实、收藏与互动转化更高的升级版图文笔记。必须与“单纯复刻原篇”形成清晰差异化，严禁照抄原句（连续 8 字以上不得雷同）。标题<=20字，正文190-340字短句换行。只输出合法 JSON：{"title":"<=20字","coverHeadline":"封面大字(用/分行)","body":"原创正文","tags":["#标签1","#标签2","#标签3"]}'
          : effectiveFormat === 'video_script'
            ? '你是小红书资深编导。请严格复刻参考爆款的「标题公式、开头钩子、段落节奏、口吻与Emoji习惯、结尾互动」，结合当前博主人设和真实素材彻底重写 1 份原创口播脚本。严禁照抄原句（连续 8 字以上不得雷同）。标题<=20字。只输出合法 JSON：{"title":"<=20字","coverHeadline":"封面大字","body":"配文(60-130字)","tags":["#标签1","#标签2"],"videoScript":{"hook3s":"黄金3秒开场","segments":[{"durationSec":12,"spokenText":"口语逐字词","visualTip":"镜头建议"}],"endingCta":"结尾互动"}}'
            : '你是小红书资深仿写主笔。请严格复刻参考爆款的「标题公式、开头钩子、段落节奏、口吻与Emoji习惯、结尾互动」，结合当前博主人设和真实素材彻底重写 1 篇原创图文笔记。严禁照抄原句（连续 8 字以上不得雷同）。标题<=20字，正文180-320字短句换行。只输出合法 JSON：{"title":"<=20字","coverHeadline":"封面大字(用/分行)","body":"原创正文","tags":["#标签1","#标签2","#标签3"]}';

        const userPrompt = [
          antiDupWarning,
          `【参考爆款原篇】标题：${referenceNote.title}\n正文：${sliceChars(originalBodyForSim, 0, 1100)}`,
          `【6维风格拆解】\n- 核心切口：${breakdown.coreTopicAngle}\n- 标题公式：${breakdown.titleFormula}\n- 开头钩子：${breakdown.openingHook}\n- 段落节奏：${breakdown.paragraphRhythm}\n- 口吻与Emoji：${breakdown.toneAndEmoji}\n- 结尾互动：${breakdown.endingCta}`,
          isUpgrade
            ? `【原篇评论区高频疑问与痛点】${commentQuotes.length > 0 ? commentQuotes.map((q) => `- ${q}`).join('\n') : '暂无有效评论，请主动预判读者最容易踩坑或纠结的适配问题'}`
            : '',
          `【当前博主】${creator.name}｜赛道：${creator.niche || creator.onboardingProfile?.occupationDetail || '日常分享'}`,
          `【关联草稿标题/选题】${post?.title || '无（独立直出）'}`,
          `【博主真实素材口述】${submissionText || '（无任务口述，结合博主人设与补充要点写）'}`,
          isUpgrade && aiResearchContext
            ? `【已有深度研究底稿（自主决定全用/部分用/不用）】\n${sliceChars(aiResearchContext, 0, 1800)}`
            : '',
          `【运营补充要点】${extraNotes || '无'}`,
          `【商单要求】${isAd && adBrief ? `品牌=${adBrief.brandName}｜产品=${adBrief.productName}｜卖点=${(adBrief.sellingPoints || []).join('、')}｜必带词=${(adBrief.mustIncludeKeywords || []).join('、')}｜禁词=${(adBrief.forbiddenWords || []).join('、')}` : '非商单'}`,
        ]
          .filter(Boolean)
          .join('\n');

        const meta = await callChatCompletionWithMeta(db.llmConfig, {
          systemPrompt: sysPrompt,
          stableContextBlock: ctxEntry?.stableContextBlock || '',
          userPrompt,
          temperature: antiDupWarning ? 0.78 : isUpgrade ? 0.7 : 0.62,
          timeoutMs: 95_000,
          primaryTimeoutMs: 55_000,
          fallbackTimeoutMs: 35_000,
          fastFallbackTimeoutMs: 25_000,
          reasoningEffort: 'low',
          responseFormatJson: true,
        });
        return meta?.content ? extractJsonObject(meta.content) : null;
      };

      try {
        let parsed = await runLlmPass();
        if (parsed && String(parsed.body || '').trim()) {
          const sim1 = originalBodyForSim
            ? computeTextSimilarity(String(parsed.body), originalBodyForSim)
            : 0;
          if (sim1 > 0.48) {
            const retry = await runLlmPass(
              '【防抄袭强提醒】上一版与参考原篇用词过于接近，请彻底换用新的句式、比喻与细节重新表达，只保留结构与情绪节奏！'
            ).catch(() => null);
            if (retry && String(retry.body || '').trim()) {
              const sim2 = computeTextSimilarity(String(retry.body), originalBodyForSim);
              if (sim2 < sim1) parsed = retry;
            }
          }
          const parsedTags = Array.isArray(parsed.tags)
            ? parsed.tags
                .map((t) => {
                  const s = String(t || '').trim();
                  return s ? (s.startsWith('#') ? s : `#${s}`) : '';
                })
                .filter(Boolean)
                .slice(0, 8)
            : draft.tags;
          draft = {
            title: clampTitle(String(parsed.title || draft.title), 20),
            coverHeadline: String(parsed.coverHeadline || draft.coverHeadline).trim(),
            body: String(parsed.body || draft.body).trim(),
            tags: parsedTags.length > 0 ? parsedTags : draft.tags,
            ...(effectiveFormat === 'video_script' && parsed.videoScript
              ? { videoScript: parsed.videoScript }
              : draft.videoScript
                ? { videoScript: draft.videoScript }
                : {}),
            styleBreakdown: breakdown,
            generatedBy: 'llm',
          };
        }
      } catch {
        // Keep fallback draft
      }
    }

    let finalSim = originalBodyForSim ? computeTextSimilarity(draft.body, originalBodyForSim) : 0;
    if (finalSim > 0.48) {
      draft.body = `${draft.body}\n\n（按本人真实使用感受重新整理，只保留自己用着顺手的部分。）`;
      finalSim = computeTextSimilarity(draft.body, originalBodyForSim);
    }
    const originalityScore = Math.max(0, Math.min(100, Math.round((1 - finalSim) * 100)));

    const complianceRes = applyForbiddenWordReplacementsToPost(draft, {
      db,
      org,
      adBrief,
    });
    draft = complianceRes.post;

    let refCandidateImages = submissionImages.slice(0, 6);
    let refCandidateVisualItems = submissionImages.slice(0, 6).map((url) => ({
      url,
      source: 'raw_photo',
      isAiGenerated: false,
      templateId: 'none',
    }));
    if (effectiveMode === 'append_candidate' && refCandidateImages.length === 0 && effectiveFormat === 'image_post') {
      try {
        const refPoster = await renderServerPoster({
          taskId: `ref-${makeId('c')}`,
          photoFilePath: null,
          headline: draft.coverHeadline || draft.title,
          subline: `${isUpgrade ? 'AI 综合优化' : '严格仿写'} · ${sliceChars(creator.name || '博主', 0, 10)}`,
          authorHandle: creator.xhsHandle || `@${creator.name}`,
          theme: isUpgrade ? 'rose' : 'indigo',
          totalSlides: 1,
          slideIndex: 1,
        });
        if (refPoster?.url) {
          refCandidateImages = [refPoster.url];
          refCandidateVisualItems = [
            { url: refPoster.url, source: 'card', isAiGenerated: false, templateId: 'ref_poster' },
          ];
        }
      } catch {
        // fall through cleanly
      }
    }

    return {
      id: makeId(isUpgrade ? 'cand-ref-up' : 'cand-ref'),
      styleId: isUpgrade ? `ref-upgrade:${snapshot.noteId}` : `ref:${snapshot.noteId}`,
      kind: isUpgrade ? 'reference_note_ai_upgrade' : 'reference_note_style',
      styleLabel: isUpgrade
        ? 'AI 综合优化'
        : dualVersions
          ? '严格仿写'
          : `单篇仿写 · ${sliceChars(snapshot.title || '参考爆款', 0, 12)}`,
      knowledgeHit: false,
      sourceLabel: isUpgrade
        ? 'AI 综合优化'
        : snapshot.isManual
          ? '单篇爆款（手动粘贴）'
          : dualVersions
            ? '严格仿写'
            : '单篇爆款链接仿写',
      title: clampTitle(draft.title, 20),
      coverHeadline: draft.coverHeadline,
      body: draft.body,
      tags: draft.tags,
      ...(refCandidateImages.length > 0
        ? {
            imageUrls: refCandidateImages,
            coverUrl: refCandidateImages[0],
            visualItems: refCandidateVisualItems,
          }
        : Array.isArray(post?.imageUrls) && post.imageUrls.length > 0
          ? {
              imageUrls: [...post.imageUrls],
              coverUrl: post.coverUrl || post.imageUrls[0],
              ...(Array.isArray(post?.visualItems) ? { visualItems: [...post.visualItems] } : {}),
            }
          : {}),
      ...(draft.videoScript ? { videoScript: draft.videoScript } : {}),
      referenceNoteId: snapshot.noteId,
      referenceNoteTitle: snapshot.title,
      referenceNoteSnapshot: snapshot,
      styleBreakdown: breakdown,
      originalityScore,
      complianceReplacements: complianceRes.replacements || [],
      generatedBy: draft.generatedBy || 'rule_fallback',
      generatedAt: now,
    };
  };

  if (effectiveMode === 'append_candidate' && post && dualVersions) {
    const existingList = Array.isArray(post.styleCandidates) ? post.styleCandidates : [];
    let baseList = [...existingList];
    if (
      existingList.length === 0 &&
      (String(post.title || '').trim() || String(post.body || '').trim())
    ) {
      baseList = [
        {
          id: makeId('cand-orig'),
          styleId: 'original_draft',
          kind: 'self_style',
          styleLabel: '原稿',
          targetName: creator?.name || '原稿',
          knowledgeHit: false,
          sourceLabel: '原稿版本',
          title: String(post.title || '').trim(),
          coverHeadline: String(post.coverHeadline || '').trim(),
          body: String(post.body || '').trim(),
          tags: Array.isArray(post.tags) ? [...post.tags] : [],
          imageUrls: Array.isArray(post.imageUrls) ? [...post.imageUrls] : [],
          ...(post.coverUrl ? { coverUrl: post.coverUrl } : {}),
          ...(Array.isArray(post.visualItems) ? { visualItems: [...post.visualItems] } : {}),
          ...(post.videoScript ? { videoScript: post.videoScript } : {}),
          generatedBy: 'llm',
          generatedAt: post.aiGeneratedAt || post.updatedAt || now,
        },
      ];
    }

    const [strictCand, upgradeCand] = await Promise.all([
      produceReferenceCandidate({ variant: 'strict' }),
      produceReferenceCandidate({ variant: 'ai_upgrade' }),
    ]);

    post.styleCandidates = [...baseList, strictCand, upgradeCand];
    post.referenceNoteId = snapshot.noteId;
    post.referenceNoteSnapshot = snapshot;
    post.styleBreakdown = breakdown;
    const isZeroBodyPost =
      post.bodyMode === 'zero_body' || post.productionSpec?.bodyMode === 'zero_body';
    const isTrulyEmptyDraft =
      !isZeroBodyPost && !String(post.body || '').trim() && !String(post.title || '').trim();
    if (isTrulyEmptyDraft) {
      post.selectedCandidateId = strictCand.id;
      post.originalityScore = strictCand.originalityScore;
      post.title = strictCand.title;
      post.coverHeadline = strictCand.coverHeadline;
      post.body = strictCand.body;
      post.tags = strictCand.tags;
      if (strictCand.videoScript) post.videoScript = strictCand.videoScript;
      if ((strictCand.complianceReplacements || []).length > 0) {
        post.complianceReplacements = strictCand.complianceReplacements;
      }
    }
    post.updatedAt = now;
    return {
      referenceNote: snapshot,
      candidate: strictCand,
      candidates: [strictCand, upgradeCand],
      post,
    };
  }

  const candidate = await produceReferenceCandidate({ variant: 'strict' });
  const originalityScore = candidate.originalityScore;

  if (effectiveMode === 'append_candidate' && post) {
    const existingList = Array.isArray(post.styleCandidates) ? post.styleCandidates : [];
    post.styleCandidates = [...existingList, candidate];
    const isZeroBodyPost =
      post.bodyMode === 'zero_body' || post.productionSpec?.bodyMode === 'zero_body';
    const isTrulyEmptyDraft =
      !isZeroBodyPost && !String(post.body || '').trim() && !String(post.title || '').trim();
    if (isTrulyEmptyDraft) {
      post.selectedCandidateId = candidate.id;
      post.referenceNoteId = snapshot.noteId;
      post.referenceNoteSnapshot = snapshot;
      post.styleBreakdown = breakdown;
      post.originalityScore = originalityScore;
      post.title = candidate.title;
      post.coverHeadline = candidate.coverHeadline;
      post.body = candidate.body;
      post.tags = candidate.tags;
      if (candidate.videoScript) post.videoScript = candidate.videoScript;
      if ((candidate.complianceReplacements || []).length > 0) {
        post.complianceReplacements = candidate.complianceReplacements;
      }
    }
    post.updatedAt = now;
    return { referenceNote: snapshot, candidate, candidates: [candidate], post };
  }

  // Standalone draft mode (no micro-task required)
  const postId = makeId('xp');
  let coverUrl = submissionImages[0] || '';
  const imageUrls = [...submissionImages];
  if (!coverUrl && effectiveFormat === 'image_post') {
    try {
      const poster = await renderServerPoster({
        taskId: postId,
        photoFilePath: null,
        headline: candidate.coverHeadline,
        subline: `单篇仿写 · ${sliceChars(creator.name || '博主', 0, 10)}`,
        authorHandle: creator.xhsHandle || `@${creator.name}`,
        theme: 'rose',
        totalSlides: 1,
        slideIndex: 1,
      });
      coverUrl = poster.url;
      imageUrls.push(poster.url);
    } catch {
      // ignore cover render failures
    }
  }

  const newPost = {
    id: postId,
    creatorId: creator.id,
    dateStr: getTodayDateStr(),
    topicId: null,
    contentFormat: effectiveFormat,
    postMode: 'ready_post',
    writingGuide: '',
    headlineNotice: '单篇爆款仿写独立草稿',
    title: candidate.title,
    alternativeTitles: [candidate.title],
    coverHeadline: candidate.coverHeadline,
    body: candidate.body,
    ...(candidate.videoScript ? { videoScript: candidate.videoScript } : {}),
    tags: candidate.tags,
    coverUrl,
    imageUrls: imageUrls.slice(0, 6),
    sourceTaskId: null,
    sourceTaskIds: [],
    isAd: false,
    referenceNoteId: snapshot.noteId,
    referenceNoteSnapshot: snapshot,
    styleBreakdown: breakdown,
    originalityScore,
    styleCandidates: [candidate],
    selectedCandidateId: candidate.id,
    complianceReplacements: candidate.complianceReplacements || [],
    publishStatus: 'pending_confirm',
    createdBy,
    aiGeneratedAt: now,
    updatedAt: now,
  };
  db.xhsPosts = Array.isArray(db.xhsPosts) ? db.xhsPosts : [];
  db.xhsPosts.unshift(newPost);
  return { referenceNote: snapshot, candidate, candidates: [candidate], post: newPost };
}
