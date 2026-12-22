import crypto from 'node:crypto';
import { callChatCompletionWithMeta, extractJsonObject } from './llmService.mjs';
import { fetchSingleXhsNoteDetail } from './justOneXhsService.mjs';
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
  return {
    noteId: String(note.noteId || '').trim(),
    title: String(note.title || '').trim(),
    authorNickname: String(note.authorNickname || '').trim(),
    type: note.type === 'video' ? 'video' : 'normal',
    likes: Number(note.likes || 0),
    collected: Number(note.collected || 0),
    comments: Number(note.comments || 0),
    coverUrl: String(note.localCoverUrl || note.coverUrl || '').trim(),
    sourceUrl: String(note.sourceUrl || note.noteUrl || '').trim(),
    descSnippet: sliceChars(String(note.fullDesc || note.descSnippet || '').trim(), 0, 120),
    styleBreakdown: note.styleBreakdown || buildDeterministicStyleBreakdown(note),
    fetchedAt: note.fetchedAt || '',
    isManual: Boolean(note.isManual),
  };
}

export async function analyzeReferenceNoteStyle(note, { llmConfig = null } = {}) {
  const base = buildDeterministicStyleBreakdown(note);
  if (!canUseLlmConfig(llmConfig)) return base;

  const title = String(note?.title || '').trim();
  const body = sliceChars(String(note?.fullDesc || note?.descSnippet || '').trim(), 0, 1200);
  const topComments = Array.isArray(note?.topComments)
    ? note.topComments
        .slice(0, 5)
        .map((c) => String(c?.content || c?.text || '').trim())
        .filter(Boolean)
    : [];

  try {
    const meta = await callChatCompletionWithMeta(llmConfig, {
      systemPrompt:
        '你是资深小红书爆款拆解师。请用纯中文拆解这篇爆款笔记的 6 个结构维度（严禁照搬原句超过10字）。只输出合法 JSON：{"coreTopicAngle":"原篇核心选题切口(18-45字)","titleFormula":"标题公式(14-35字)","openingHook":"开头钩子写法(14-35字)","paragraphRhythm":"段落节奏/结构(14-35字)","toneAndEmoji":"口吻与Emoji习惯(14-35字)","endingCta":"结尾互动方式(14-35字)"}',
      userPrompt: `体裁：${note?.type === 'video' ? '视频笔记' : '图文笔记'}\n原题：${title}\n正文：${body || '（无正文）'}\n高赞评论：${topComments.join('｜') || '无'}`,
      temperature: 0.3,
      timeoutMs: 18_000,
      primaryTimeoutMs: 10_000,
      fastFallbackTimeoutMs: 8_000,
      reasoningEffort: 'low',
      responseFormatJson: true,
    });
    const parsed = meta?.content ? extractJsonObject(meta.content) : null;
    if (parsed && typeof parsed === 'object') {
      return {
        coreTopicAngle: sliceChars(String(parsed.coreTopicAngle || base.coreTopicAngle).trim(), 0, 80),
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

function buildFallbackTopicsFromRef({ referenceNote, creator, count, isAd, adBrief }) {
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

  const templates = [
    {
      title: clampTitle(`${adPrefix}${cleanCore}`, 24),
      summary: `紧贴原链接爆款命题，结合「${creator?.name || '本账号'}」的${niche}人设与真实拍摄场景做同题适配。`,
      whyThisWorks: `原篇已验证具备高互动命题与情绪钩子，保留同题切口并换成博主本人实拍视角，落地最稳。`,
      angleType: '原篇同题适配',
      suggestedTitleHook: clampTitle(refTitle, 20),
    },
    {
      title: clampTitle(`${adPrefix}${sliceChars(cleanCore, 0, 10)}最容易踩的坑`, 24),
      summary: `从原笔记的反面误区切入，点出新手在${niche}场景里常犯的错误做法与更省心替代。`,
      whyThisWorks: '反差避坑型视角容易引发收藏与“我也这样”共鸣评论，适合作为原篇姐妹篇。',
      angleType: '反差避坑延展',
      suggestedTitleHook: clampTitle(`${sliceChars(cleanCore, 0, 12)}怎么避坑`, 20),
    },
    {
      title: clampTitle(`${adPrefix}新手${sliceChars(cleanCore, 0, 9)}精简版步骤`, 24),
      summary: `拆解成 3 步懒人能直接照抄的实操流程，突出省钱/省时/不折腾。`,
      whyThisWorks: '清单步骤结构收藏率高，承接原篇流量后能进一步稳住账号实用标签。',
      angleType: '场景细分延伸',
      suggestedTitleHook: clampTitle(`3步搞定${sliceChars(cleanCore, 0, 9)}`, 20),
    },
    {
      title: clampTitle(`${adPrefix}${sliceChars(cleanCore, 0, 10)}真实对比复盘`, 24),
      summary: `结合博主手头在用的 2 种常见方案做直观对比，给出明确适用人群建议。`,
      whyThisWorks: '对比实测增强真实可信度，能显著拉高评论区“适合我吗”的互动追问。',
      angleType: '实测对比延伸',
      suggestedTitleHook: clampTitle(`${sliceChars(cleanCore, 0, 8)}到底怎么选`, 20),
    },
    {
      title: clampTitle(`${adPrefix}关于${sliceChars(cleanCore, 0, 9)}高频答疑`, 24),
      summary: `汇总同类读者最纠结的 2~3 个细节问题，用朋友聊天语气一次说透。`,
      whyThisWorks: '评论区痛点追问最易触发长停留与回访互动，适合连续排期打透垂直词。',
      angleType: '评论痛点追问',
      suggestedTitleHook: clampTitle(`被问爆的${sliceChars(cleanCore, 0, 9)}答疑`, 20),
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
  isAd = false,
  adBrief = null,
  startDate = '',
  durationDays = 1,
  createdBy = '运营',
}) {
  const targetCount = Math.max(3, Math.min(5, Number(count || 4)));
  const todayStr = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : getTodayDateStr();
  const safeDays = Math.max(1, Math.min(30, Number(durationDays || 1)));
  const expiresAt = getDateStrWithOffset(Math.max(7, safeDays));
  const nowLabel = getBeijingNow().label;
  const orgId = creator.orgId || org?.id || 'org-individual';
  const skincare = isSkincareContext(creator, org);
  const snapshot = buildReferenceNoteSnapshot(referenceNote);
  const breakdown = snapshot.styleBreakdown;
  const fallbackList = buildFallbackTopicsFromRef({
    referenceNote,
    creator,
    count: targetCount,
    isAd,
    adBrief,
  });

  let candidates = fallbackList;
  if (canUseLlmConfig(db?.llmConfig)) {
    try {
      const { entry: ctxEntry } = await getOrBuildCreatorContextCache({ creator, org, db });
      const topComments = Array.isArray(referenceNote?.topComments)
        ? referenceNote.topComments
            .slice(0, 5)
            .map((c) => String(c?.content || c?.text || '').trim())
            .filter(Boolean)
        : [];
      const sysPrompt =
        `你是资深小红书内容策划专家。运营提供了一篇爆款单篇笔记，请据此裂变生成正好 ${targetCount} 条适配当前博主的候选选题。\n` +
        `硬性要求：\n` +
        `1) 第 1 条（数组 index 0）必须就是原链接笔记本身的同题适配版（angleType 固定为「原篇同题适配」，紧扣原篇核心命题与钩子，结合当前博主人设重写，严禁跑题）；\n` +
        `2) 第 2~${targetCount} 条基于原篇爆款结构做差异化裂变延展（如反差避坑延展、场景细分延伸、实测对比延伸、评论痛点追问）；\n` +
        `3) 纯中文输出，严禁照抄原句超过10字；非护肤赛道严禁出现护肤词。\n` +
        `只输出合法 JSON：{"topics":[{"title":"选题标题(10-24字)","summary":"一句话切口说明(18-45字)","whyThisWorks":"为什么值得拍(25-55字)","angleType":"角度标签","suggestedTitleHook":"建议标题钩子(<=20字)"}]}`;

      const userPrompt = [
        `【参考爆款原篇】标题：${referenceNote.title}｜作者：${referenceNote.authorNickname || '小红书博主'}｜体裁：${referenceNote.type === 'video' ? '视频' : '图文'}｜赞 ${referenceNote.likes || 0} / 藏 ${referenceNote.collected || 0} / 评 ${referenceNote.comments || 0}`,
        `【原篇正文】${sliceChars(String(referenceNote.fullDesc || referenceNote.descSnippet || '').trim(), 0, 1000)}`,
        `【6维风格拆解】切口：${breakdown.coreTopicAngle}｜标题公式：${breakdown.titleFormula}｜钩子：${breakdown.openingHook}`,
        `【高赞评论痛点】${topComments.join('｜') || '无'}`,
        `【当前博主】${creator.name}｜赛道：${creator.niche || creator.onboardingProfile?.occupationDetail || '日常分享'}｜护肤垂类=${skincare ? '是' : '否'}`,
        `【商单约束】${isAd && adBrief ? JSON.stringify(adBrief) : '非商单'}`,
      ].join('\n');

      const meta = await callChatCompletionWithMeta(db.llmConfig, {
        systemPrompt: sysPrompt,
        stableContextBlock: ctxEntry?.stableContextBlock || '',
        userPrompt,
        temperature: 0.55,
        timeoutMs: 24_000,
        primaryTimeoutMs: 12_000,
        fastFallbackTimeoutMs: 10_000,
        reasoningEffort: 'low',
        responseFormatJson: true,
      });
      const parsed = meta?.content ? extractJsonObject(meta.content) : null;
      const rawArr = Array.isArray(parsed?.topics) ? parsed.topics : [];
      if (rawArr.length >= 1) {
        const cleaned = rawArr
          .slice(0, targetCount)
          .map((it, idx) => ({
            title: clampTitle(String(it?.title || fallbackList[idx]?.title || ''), 24),
            summary: sliceChars(String(it?.summary || fallbackList[idx]?.summary || '').trim(), 0, 90),
            whyThisWorks: sliceChars(
              String(it?.whyThisWorks || fallbackList[idx]?.whyThisWorks || '').trim(),
              0,
              140
            ),
            angleType:
              idx === 0
                ? '原篇同题适配'
                : sliceChars(String(it?.angleType || fallbackList[idx]?.angleType || '裂变延展').trim(), 0, 10),
            suggestedTitleHook: clampTitle(
              String(it?.suggestedTitleHook || it?.title || fallbackList[idx]?.suggestedTitleHook || ''),
              20
            ),
          }))
          .filter((it) => it.title);
        while (cleaned.length < targetCount) {
          cleaned.push(fallbackList[cleaned.length]);
        }
        candidates = cleaned.slice(0, targetCount);
      }
    } catch {
      candidates = fallbackList;
    }
  }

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
  const confirmedForCreator = db.contentTopics.filter(
    (t) => t.creatorId === creator.id && ['selected', 'dispatched', 'in_progress', 'completed'].includes(t.status)
  );

  // Insert in reverse order when unshifting so index 0 stays at the very top of the candidate list
  const created = candidates.map((c, idx) => {
    const topic = {
      id: makeId('tp'),
      orgId,
      creatorId: creator.id,
      sourceType: isAd ? 'ad_task' : 'ai_comprehensive',
      status: 'candidate',
      title: c.title,
      summary: c.summary,
      whyThisWorks: c.whyThisWorks,
      angleType: idx === 0 ? '原篇同题适配' : c.angleType,
      suggestedTitleHook: c.suggestedTitleHook,
      priority: isAd ? 'urgent' : idx === 0 ? 'high' : 'normal',
      isAd: Boolean(isAd),
      topicDateStr: todayStr,
      expiresAt,
      inspirationSources: ['单篇爆款对标'],
      referenceNoteId: snapshot.noteId,
      referenceNoteSnapshot: snapshot,
      isPrimaryReferenceTopic: idx === 0,
      ...(isAd && adBrief ? { adBrief } : {}),
      viralRef: {
        sourceNoteId: snapshot.noteId,
        originTitle: snapshot.title,
        viralFormula: {
          emotionHook: breakdown.openingHook,
          titleTemplate: breakdown.titleFormula,
          structureSteps: [breakdown.openingHook, breakdown.paragraphRhythm, breakdown.endingCta],
          saveCommentTrigger: breakdown.endingCta,
        },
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
  return { referenceNote: snapshot, created, quota };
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

  let draft = buildFallbackReferenceDraft({
    referenceNote,
    creator,
    contentFormat: effectiveFormat,
    submissionText,
    extraNotes,
    isAd,
    adBrief,
  });

  const canLlm = canUseLlmConfig(db?.llmConfig);
  const originalBodyForSim = String(referenceNote?.fullDesc || referenceNote?.descSnippet || '').trim();

  if (canLlm) {
    const { entry: ctxEntry } = await getOrBuildCreatorContextCache({ creator, org, db });
    const runLlmPass = async (antiDupWarning = '') => {
      const sysPrompt =
        effectiveFormat === 'video_script'
          ? '你是小红书资深编导。请严格复刻参考爆款的「标题公式、开头钩子、段落节奏、口吻与Emoji习惯、结尾互动」，结合当前博主人设和真实素材彻底重写 1 份原创口播脚本。严禁照抄原句（连续 8 字以上不得雷同）。标题<=20字。只输出合法 JSON：{"title":"<=20字","coverHeadline":"封面大字","body":"配文(60-130字)","tags":["#标签1","#标签2"],"videoScript":{"hook3s":"黄金3秒开场","segments":[{"durationSec":12,"spokenText":"口语逐字词","visualTip":"镜头建议"}],"endingCta":"结尾互动"}}'
          : '你是小红书资深仿写主笔。请严格复刻参考爆款的「标题公式、开头钩子、段落节奏、口吻与Emoji习惯、结尾互动」，结合当前博主人设和真实素材彻底重写 1 篇原创图文笔记。严禁照抄原句（连续 8 字以上不得雷同）。标题<=20字，正文180-320字短句换行。只输出合法 JSON：{"title":"<=20字","coverHeadline":"封面大字(用/分行)","body":"原创正文","tags":["#标签1","#标签2","#标签3"]}';

      const userPrompt = [
        antiDupWarning,
        `【参考爆款原篇】标题：${referenceNote.title}\n正文：${sliceChars(originalBodyForSim, 0, 1100)}`,
        `【6维风格拆解】\n- 核心切口：${breakdown.coreTopicAngle}\n- 标题公式：${breakdown.titleFormula}\n- 开头钩子：${breakdown.openingHook}\n- 段落节奏：${breakdown.paragraphRhythm}\n- 口吻与Emoji：${breakdown.toneAndEmoji}\n- 结尾互动：${breakdown.endingCta}`,
        `【当前博主】${creator.name}｜赛道：${creator.niche || creator.onboardingProfile?.occupationDetail || '日常分享'}`,
        `【关联草稿标题/选题】${post?.title || '无（独立直出）'}`,
        `【博主真实素材口述】${submissionText || '（无任务口述，结合博主人设与补充要点写）'}`,
        `【运营补充要点】${extraNotes || '无'}`,
        `【商单要求】${isAd && adBrief ? `品牌=${adBrief.brandName}｜产品=${adBrief.productName}｜卖点=${(adBrief.sellingPoints || []).join('、')}｜必带词=${(adBrief.mustIncludeKeywords || []).join('、')}｜禁词=${(adBrief.forbiddenWords || []).join('、')}` : '非商单'}`,
      ]
        .filter(Boolean)
        .join('\n');

      const meta = await callChatCompletionWithMeta(db.llmConfig, {
        systemPrompt: sysPrompt,
        stableContextBlock: ctxEntry?.stableContextBlock || '',
        userPrompt,
        temperature: antiDupWarning ? 0.78 : 0.62,
        timeoutMs: 28_000,
        primaryTimeoutMs: 14_000,
        fastFallbackTimeoutMs: 12_000,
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

  // Final anti-plagiarism score check (even on fallback)
  let finalSim = originalBodyForSim ? computeTextSimilarity(draft.body, originalBodyForSim) : 0;
  if (finalSim > 0.48) {
    // Deterministic de-dup reframing when similarity stays high
    draft.body = `${draft.body}\n\n（按本人真实使用感受重新整理，只保留自己用着顺手的部分。）`;
    finalSim = computeTextSimilarity(draft.body, originalBodyForSim);
  }
  const originalityScore = Math.max(0, Math.min(100, Math.round((1 - finalSim) * 100)));

  // Automatic graded forbidden-word replacement (skips #tags and ad mustIncludeKeywords)
  const complianceRes = applyForbiddenWordReplacementsToPost(draft, {
    db,
    org,
    adBrief,
  });
  draft = complianceRes.post;

  // When appending a reference-style candidate without real submission photos, render a fresh cover matching the new candidate headline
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
        subline: `单篇仿写 · ${sliceChars(creator.name || '博主', 0, 10)}`,
        authorHandle: creator.xhsHandle || `@${creator.name}`,
        theme: 'indigo',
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

  const candidate = {
    id: makeId('cand-ref'),
    styleId: `ref:${snapshot.noteId}`,
    kind: 'reference_note_style',
    styleLabel: `单篇仿写 · ${sliceChars(snapshot.title || '参考爆款', 0, 12)}`,
    knowledgeHit: false,
    sourceLabel: snapshot.isManual ? '单篇爆款（手动粘贴）' : '单篇爆款链接仿写',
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
      if (complianceRes.replacements.length > 0) {
        post.complianceReplacements = complianceRes.replacements;
      }
    }
    post.updatedAt = now;
    return { referenceNote: snapshot, candidate, post };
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
    complianceReplacements: complianceRes.replacements || [],
    publishStatus: 'pending_confirm',
    createdBy,
    aiGeneratedAt: now,
    updatedAt: now,
  };
  db.xhsPosts = Array.isArray(db.xhsPosts) ? db.xhsPosts : [];
  db.xhsPosts.unshift(newPost);
  return { referenceNote: snapshot, candidate, post: newPost };
}
