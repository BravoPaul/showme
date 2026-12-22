import crypto from 'node:crypto';
import { callChatCompletionWithMeta } from './llmService.mjs';
import { getCreatorRecent30DayNotesWithComments } from './justOneXhsService.mjs';
import { getBeijingNow } from '../utils/time.mjs';
import { sliceChars } from '../utils/ids.mjs';

export const CREATOR_CONTEXT_TTL_MS = 24 * 60 * 60 * 1000;
export const TOPIC_ORCHESTRATION_CACHE_MAX = 300;

function canCallLlm(llmConfig) {
  return Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
}

function getCleanNichePrefix(rawNiche, maxChars = 10) {
  const seg = String(rawNiche || '')
    .split(/[|/｜、，,\s]+/)
    .map((s) => s.trim())
    .find(Boolean);
  return sliceChars(seg || '日常分享', 0, maxChars).trim() || '日常分享';
}

function sha256Short(input, len = 24) {
  return crypto
    .createHash('sha256')
    .update(typeof input === 'string' ? input : JSON.stringify(input))
    .digest('hex')
    .slice(0, len);
}

export function computeTopicOrchestrationFingerprint(topic) {
  return sha256Short(
    {
      id: topic?.id || '',
      title: String(topic?.title || '').trim(),
      whyThisWorks: String(topic?.whyThisWorks || '').trim(),
      suggestedTitleHook: String(topic?.suggestedTitleHook || '').trim(),
      summary: String(topic?.summary || '').trim(),
      isAd: Boolean(topic?.isAd),
      adBrief: topic?.adBrief || null,
      noteGoalCard:
        topic?.noteGoalCard && typeof topic.noteGoalCard === 'object'
          ? {
              contentFormat: topic.noteGoalCard.contentFormat || 'image_post',
              noteGoal: String(topic.noteGoalCard.noteGoal || '').trim(),
              titleDraft: String(topic.noteGoalCard.titleDraft || '').trim(),
              angle: String(topic.noteGoalCard.angle || '').trim(),
              outlinePoints: Array.isArray(topic.noteGoalCard.outlinePoints)
                ? topic.noteGoalCard.outlinePoints.map((s) => String(s || '').trim()).filter(Boolean)
                : [],
              coverDirection: String(topic.noteGoalCard.coverDirection || '').trim(),
            }
          : null,
    },
    20
  );
}

export function computeCreatorContextRawBundle({ creator, org = null, db = null } = {}) {
  const b = creator?.onboardingProfile?.boundaries || {};
  const canRecordVoice = b.canRecordVoice !== false;
  const canShowFace = b.canShowFace === true;
  const canShootWorkplace = b.canShootWorkplace !== false;
  const boundariesApplied = [
    canShowFace ? '可真人露脸' : '不露脸',
    canRecordVoice ? '可录语音' : '仅打字不出声',
    canShootWorkplace ? '可拍门店/现场' : '仅居家/桌面',
  ];

  const accountPlan =
    creator?.accountPlan && typeof creator.accountPlan === 'object' ? creator.accountPlan : {};
  const contentPillars = Array.isArray(accountPlan.contentPillars)
    ? accountPlan.contentPillars
        .map((p) => (typeof p === 'string' ? p : p?.title || p?.name || ''))
        .filter(Boolean)
        .slice(0, 4)
    : [];
  const positioningText = [
    accountPlan.positioningTitle ? `账号定位：${String(accountPlan.positioningTitle).trim()}` : '',
    accountPlan.whatWeBuild ? `方向：${sliceChars(String(accountPlan.whatWeBuild).trim(), 0, 80)}` : '',
    accountPlan.whyThisPositioning
      ? `依据：${sliceChars(String(accountPlan.whyThisPositioning).trim(), 0, 60)}`
      : '',
    contentPillars.length > 0 ? `内容支柱：${contentPillars.join('、')}` : '',
  ]
    .filter(Boolean)
    .join('；');

  const bloggerGoals = creator?.onboardingProfile?.bloggerGoals || null;
  const goalsText = bloggerGoals
    ? [
        bloggerGoals.targetFans ? `目标粉丝${bloggerGoals.targetFans}` : '',
        bloggerGoals.targetMonthlyIncome ? `目标月收${bloggerGoals.targetMonthlyIncome}` : '',
        typeof bloggerGoals.wantPrivateLive === 'boolean'
          ? bloggerGoals.wantPrivateLive
            ? '愿做私域直播'
            : '暂不做私域直播'
          : '',
      ]
        .filter(Boolean)
        .join('、')
    : '';

  const memories = Array.isArray(creator?.memories)
    ? creator.memories
        .slice(0, 8)
        .map((m) => ({
          category: String(m?.category || '').trim(),
          content: sliceChars(String(m?.content || '').trim(), 0, 80),
        }))
        .filter((m) => m.content)
    : [];
  const memoriesText = memories
    .map((m) => (m.category ? `[${m.category}]${m.content}` : m.content))
    .join('；');

  const corpusRes = getCreatorRecent30DayNotesWithComments({ creator, db, days: 30 });
  const recentCorpusNotes = Array.isArray(corpusRes?.notes) ? corpusRes.notes : [];
  const fingerprintNotes = recentCorpusNotes.slice(0, 12).map((n) => ({
    id: String(n.noteId || ''),
    t: String(n.title || '').trim(),
    l: Number(n.likes || 0),
    c: Number(n.comments || 0),
    tc: String(n.topComments?.[0]?.content || '').trim(),
  }));

  const rawNotesForPrompt = recentCorpusNotes.slice(0, 8).map((n) => ({
    noteId: String(n.noteId || '').trim() || undefined,
    title: sliceChars(String(n.title || '历史笔记').trim(), 0, 36),
    descSnippet: sliceChars(
      String(n.fullDesc || n.descSnippet || '').replace(/\s+/g, ' ').trim(),
      0,
      100
    ),
    likes: Number(n.likes || 0),
    comments: Number(n.comments || 0),
    commentSample: sliceChars(
      String(n.topComments?.[0]?.content || '').replace(/\s+/g, ' ').trim(),
      0,
      50
    ),
  }));

  const platformPosts = Array.isArray(db?.xhsPosts)
    ? db.xhsPosts
        .filter(
          (p) =>
            p &&
            p.creatorId === creator?.id &&
            (p.publishStatus === 'monitored_published' ||
              p.publishStatus === 'published' ||
              p.publishStatus === 'ready_to_publish') &&
            String(p.title || '').trim()
        )
        .slice(0, 6)
    : [];

  for (const p of platformPosts) {
    if (rawNotesForPrompt.length >= 8) break;
    const t = sliceChars(String(p.title).trim(), 0, 36);
    if (rawNotesForPrompt.some((x) => x.title === t)) continue;
    rawNotesForPrompt.push({
      title: t,
      descSnippet: sliceChars(String(p.body || '').replace(/\s+/g, ' ').trim(), 0, 100),
      likes: Number(p.metrics?.likes || 0),
      comments: Number(p.metrics?.comments || 0),
      commentSample: '',
    });
  }

  const pastNotesUsed = rawNotesForPrompt.slice(0, 6).map((n) => ({
    ...(n.noteId ? { noteId: n.noteId } : {}),
    title: n.title,
    ...(n.likes ? { likes: n.likes } : {}),
    ...(n.commentSample ? { commentSample: n.commentSample } : {}),
  }));

  const topCommentsPool = [];
  for (const n of recentCorpusNotes.slice(0, 10)) {
    for (const c of n.topComments || []) {
      if (c?.content) {
        topCommentsPool.push({
          noteTitle: sliceChars(String(n.title || '').trim(), 0, 20),
          content: sliceChars(String(c.content).replace(/\s+/g, ' ').trim(), 0, 48),
          likes: Number(c.likes || 0),
        });
      }
    }
  }
  topCommentsPool.sort((a, b) => b.likes - a.likes);
  const topCommentsBrief = topCommentsPool.slice(0, 6);

  const coveredThemes = [
    ...new Set(
      [...recentCorpusNotes, ...platformPosts]
        .map((n) => sliceChars(String(n?.title || '').trim(), 0, 14))
        .filter(Boolean)
    ),
  ].slice(0, 10);

  const nicheRaw = String(creator?.niche || org?.industry || '垂直生活方式').trim();
  const personaNotes = String(creator?.personaNotes || '').trim();

  const rawLines = [
    `博主：${creator?.name || '博主'}｜赛道：${nicheRaw}`,
    positioningText ? `账号规划：${positioningText}` : '',
    personaNotes ? `人设备注：${personaNotes}` : '',
    memoriesText ? `历史复盘记忆：${memoriesText}` : '',
    goalsText ? `入驻目标：${goalsText}` : '',
    `拍摄底线：${boundariesApplied.join('、')}`,
    rawNotesForPrompt.length > 0
      ? `近 30 天真实已发笔记：\n${rawNotesForPrompt
          .map(
            (n, idx) =>
              `${idx + 1}. 《${n.title}》（赞${n.likes}/评${n.comments}）${
                n.descSnippet ? ` 摘要：${n.descSnippet}` : ''
              }${n.commentSample ? `｜评论：「${n.commentSample}」` : ''}`
          )
          .join('\n')}`
      : '近 30 天真实已发笔记：暂无记录',
  ].filter(Boolean);
  const rawContextText = rawLines.join('\n');

  const sourceFingerprint = sha256Short(
    {
      niche: nicheRaw,
      personaNotes,
      accountPlan: {
        positioningTitle: accountPlan.positioningTitle || '',
        whatWeBuild: accountPlan.whatWeBuild || '',
        whyThisPositioning: accountPlan.whyThisPositioning || '',
        contentPillars,
        updatedAt: accountPlan.updatedAt || '',
      },
      boundaries: { canShowFace, canRecordVoice, canShootWorkplace },
      bloggerGoals,
      memories,
      notes: fingerprintNotes,
      platformPosts: platformPosts.map((p) => ({
        id: p.id || '',
        title: p.title || '',
        updatedAt: p.updatedAt || '',
      })),
    },
    24
  );

  return {
    sourceFingerprint,
    nicheRaw,
    cleanNiche: getCleanNichePrefix(nicheRaw, 8),
    personaNotes,
    positioningText,
    goalsText,
    memoriesText,
    boundariesApplied,
    pastNotesUsed,
    topCommentsBrief,
    coveredThemes,
    totalNotesScanned: recentCorpusNotes.length + platformPosts.length,
    rawContextText,
    rawContextChars: rawContextText.length,
  };
}

export function buildDeterministicCompactContext(rawBundle, creator) {
  const name = creator?.name || '博主';
  const positioning =
    creator?.accountPlan?.positioningTitle
      ? `定位「${sliceChars(String(creator.accountPlan.positioningTitle).trim(), 0, 20)}」`
      : `深耕「${rawBundle.cleanNiche}」`;
  const styleHint = rawBundle.personaNotes
    ? `风格：${sliceChars(rawBundle.personaNotes.replace(/\s+/g, ' '), 0, 36)}`
    : '';
  const bound = `底线：${rawBundle.boundariesApplied.join('、')}`;
  const themeHint =
    rawBundle.coveredThemes.length > 0
      ? `近30天已发：${rawBundle.coveredThemes.slice(0, 5).map((t) => sliceChars(t, 0, 10)).join('/')}`
      : '暂无近期笔记';
  const commentHint =
    rawBundle.topCommentsBrief.length > 0
      ? `热评关注：${rawBundle.topCommentsBrief
          .slice(0, 2)
          .map((c) => sliceChars(c.content, 0, 18))
          .join('；')}`
      : '';
  const goalHint = rawBundle.goalsText ? `目标：${sliceChars(rawBundle.goalsText, 0, 28)}` : '';
  const text = [`${name}${positioning}`, styleHint, bound, themeHint, commentHint, goalHint]
    .filter(Boolean)
    .join('。');
  return sliceChars(text, 0, 300);
}

/**
 * Layer 1: Get or build a compressed per-creator context cache digest (`db.creatorContextCaches[creatorId]`).
 */
export async function getOrBuildCreatorContextCache({
  creator,
  org = null,
  db,
  forceRefresh = false,
  useLlmCompression = false,
} = {}) {
  if (!creator?.id) {
    return { entry: null, cacheHit: false, refreshed: false };
  }
  if (!db.creatorContextCaches || typeof db.creatorContextCaches !== 'object') {
    db.creatorContextCaches = {};
  }

  const rawBundle = computeCreatorContextRawBundle({ creator, org, db });
  const existing = db.creatorContextCaches[creator.id];
  const llmEnabled = canCallLlm(db?.llmConfig);
  const nowMs = Date.now();
  const isNotExpired =
    existing?.expiresAt && new Date(existing.expiresAt).getTime() > nowMs;

  if (
    !forceRefresh &&
    existing &&
    existing.sourceFingerprint === rawBundle.sourceFingerprint &&
    isNotExpired
  ) {
    return { entry: existing, cacheHit: true, refreshed: false };
  }

  const deterministicText = buildDeterministicCompactContext(rawBundle, creator);
  let compactContextText = deterministicText;
  let compressedBy = 'rule';
  let llmProvider = 'rule_fallback';

  if (useLlmCompression && llmEnabled && rawBundle.rawContextChars > 120) {
    try {
      const res = await callChatCompletionWithMeta(db.llmConfig, {
        systemPrompt:
          '你是小红书博主档案压缩专家。请把下方博主的定位、人设、底线与近30天历史笔记浓缩为一段不超过240字的纯中文高密度画像摘要（严禁英文缩写），必须保留：1) 赛道定位与表达风格；2) 拍摄底线；3) 近30天已覆盖主题词（供防重复）；4) 粉丝评论高频关注点。只输出纯文本摘要，不要标题或Markdown。',
        userPrompt: rawBundle.rawContextText,
        temperature: 0.2,
        maxTokens: 1536,
        timeoutMs: 16_000,
        primaryTimeoutMs: 11_000,
        reasoningEffort: 'low',
      });
      const candidate = String(res?.content || '').replace(/\s+/g, ' ').trim();
      if (candidate && candidate.length >= 20) {
        compactContextText = sliceChars(candidate, 0, 320);
        compressedBy = 'llm';
        llmProvider =
          res.provider === 'gemini' ||
          res.provider === 'deepseek' ||
          res.provider === 'deepseek_fallback' ||
          res.provider === 'deepseek_fast_fallback'
            ? res.provider
            : 'deepseek';
      }
    } catch {
      // keep deterministicText
    }
  }

  const cachedContextChars = compactContextText.length;
  const savedPercent =
    rawBundle.rawContextChars > cachedContextChars && rawBundle.rawContextChars > 0
      ? Math.round((1 - cachedContextChars / rawBundle.rawContextChars) * 100)
      : 0;
  const stableContextBlock = `【已缓存原博主档案与近30天笔记摘要】\n${compactContextText}`;
  const updatedAt = getBeijingNow().label;
  const expiresAt = new Date(nowMs + CREATOR_CONTEXT_TTL_MS).toISOString();

  const entry = {
    creatorId: creator.id,
    sourceFingerprint: rawBundle.sourceFingerprint,
    compactContextText,
    stableContextBlock,
    pastNotesUsed: rawBundle.pastNotesUsed,
    topCommentsBrief: rawBundle.topCommentsBrief,
    boundariesApplied: rawBundle.boundariesApplied,
    coveredThemes: rawBundle.coveredThemes,
    totalNotesScanned: rawBundle.totalNotesScanned,
    compressedBy,
    llmProvider,
    rawContextChars: rawBundle.rawContextChars,
    cachedContextChars,
    savedPercent,
    updatedAt,
    expiresAt,
  };

  db.creatorContextCaches[creator.id] = entry;
  return { entry, cacheHit: false, refreshed: true };
}

export function invalidateCreatorContextCache(db, creatorId) {
  if (!db || !creatorId) return;
  if (db.creatorContextCaches && typeof db.creatorContextCaches === 'object') {
    delete db.creatorContextCaches[creatorId];
  }
  if (db.topicOrchestrationCache && typeof db.topicOrchestrationCache === 'object') {
    for (const key of Object.keys(db.topicOrchestrationCache)) {
      if (db.topicOrchestrationCache[key]?.creatorId === creatorId) {
        delete db.topicOrchestrationCache[key];
      }
    }
  }
}

export function invalidateCreatorTopicOrchestrationCache(db, creatorId) {
  if (!db || !creatorId) return;
  if (db.topicOrchestrationCache && typeof db.topicOrchestrationCache === 'object') {
    for (const key of Object.keys(db.topicOrchestrationCache)) {
      if (db.topicOrchestrationCache[key]?.creatorId === creatorId) {
        delete db.topicOrchestrationCache[key];
      }
    }
  }
}

/**
 * Layer 2: Per-topic orchestration result cache (`db.topicOrchestrationCache["<topicId>:<contentFormat>"]`).
 */
export function getCachedTopicOrchestration(
  db,
  { topic, contentFormat = 'image_post', creatorFingerprint = '', llmEnabled = false } = {}
) {
  if (!db?.topicOrchestrationCache || typeof db.topicOrchestrationCache !== 'object') {
    return null;
  }
  if (!topic?.id || !creatorFingerprint) return null;
  const cacheKey = `${topic.id}:${contentFormat}`;
  const item = db.topicOrchestrationCache[cacheKey];
  if (!item || !item.suggestion) return null;
  const topicFp = computeTopicOrchestrationFingerprint(topic);
  if (item.creatorFingerprint !== creatorFingerprint || item.topicFingerprint !== topicFp) {
    return null;
  }
  if (!item.expiresAt || new Date(item.expiresAt).getTime() <= Date.now()) {
    delete db.topicOrchestrationCache[cacheKey];
    return null;
  }
  if (!item.suggestion.usedLlm && llmEnabled) {
    return null;
  }
  item.lastHitAt = Date.now();
  return item.suggestion;
}

export function setCachedTopicOrchestration(
  db,
  { topic, contentFormat = 'image_post', creatorId, creatorFingerprint, suggestion } = {}
) {
  if (!db || !topic?.id || !creatorFingerprint || !suggestion) return;
  if (!db.topicOrchestrationCache || typeof db.topicOrchestrationCache !== 'object') {
    db.topicOrchestrationCache = {};
  }
  const cacheKey = `${topic.id}:${contentFormat}`;
  const nowMs = Date.now();
  db.topicOrchestrationCache[cacheKey] = {
    cacheKey,
    creatorId: creatorId || topic.creatorId || '',
    creatorFingerprint,
    topicFingerprint: computeTopicOrchestrationFingerprint(topic),
    suggestion,
    savedAt: getBeijingNow().label,
    lastHitAt: nowMs,
    expiresAt: new Date(nowMs + CREATOR_CONTEXT_TTL_MS).toISOString(),
  };

  const keys = Object.keys(db.topicOrchestrationCache);
  if (keys.length > TOPIC_ORCHESTRATION_CACHE_MAX) {
    const sorted = keys.sort(
      (a, b) =>
        Number(db.topicOrchestrationCache[a]?.lastHitAt || 0) -
        Number(db.topicOrchestrationCache[b]?.lastHitAt || 0)
    );
    const toRemove = sorted.slice(0, keys.length - TOPIC_ORCHESTRATION_CACHE_MAX);
    for (const k of toRemove) {
      delete db.topicOrchestrationCache[k];
    }
  }
}
