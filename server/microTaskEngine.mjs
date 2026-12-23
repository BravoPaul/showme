import fs from 'node:fs';
import { resolveLocalUploadPath } from './mediaUpload.mjs';
import { renderNoteSlideCard, renderServerPoster } from './posterRender.mjs';
import { transcribeAudioFile } from './asrAndVision.mjs';
import {
  callChatCompletion,
  callChatCompletionWithMeta,
  extractJsonObject,
} from './services/llmService.mjs';
import { isSkincareContext } from './services/topicEngine.mjs';
import { getOrBuildCreatorContextCache } from './services/creatorContextCacheService.mjs';
import {
  buildStyleCandidatesPlanForCreator,
  resolveStyleKnowledgeProfile,
} from './services/styleKnowledgeService.mjs';
import {
  ensureOrPickPersonaDiscoveryTask,
  evaluatePersonaDiscoverySubmission,
} from './services/personaDiscoveryService.mjs';
import { applyForbiddenWordReplacements, applyForbiddenWordReplacementsToPost } from './services/xhsForbiddenWordsService.mjs';
import {
  detectPseudoAnchors,
  routeProductionSpec,
  sanitizePseudoAnchors,
} from './services/productionRouterService.mjs';
import { buildIndustrialCandidatePlan, runIndustrialCandidateHarness } from './services/noteProductionHarness.mjs';
import {
  isValidCardTemplateId,
  renderHtmlCardToImage,
} from './services/visualCardRenderer.mjs';
import {
  buildResearchPromptContext,
  createPendingAiContentMaterial,
  generateContentResearchMaterial,
} from './services/contentResearchAgent.mjs';
import {
  buildEvolutionPromptOverlay,
  recordEvolutionSample,
} from './services/aiEvolutionService.mjs';
import { getBeijingNow, getDateStrWithOffset, getTodayDateStr } from './utils/time.mjs';
import { makeId, sliceChars } from './utils/ids.mjs';
import { HttpError } from './utils/http.mjs';

export { getBeijingNow, getDateStrWithOffset, getTodayDateStr };

export const DAILY_MICRO_TASK_FLOOR = 32;

const PLATFORM_HIGH_RISK_WORDS = [
  '根治',
  '治愈',
  '治疗',
  '药效',
  '100%有效',
  '全网第一',
  '国家级',
  '包治百病',
  '彻底消除',
  '绝对有效',
  '医学级',
  '医院同款',
  '私信领',
  '加微信',
  'vx',
  'v信',
];

export function isMcnOrg(org) {
  return Boolean(org && (org.orgType === 'mcn' || org.mcnFeatures?.disableLegacyFiller));
}

export function assertSingleTaskPerPlannedPost(db, plannedPostId, excludeTaskId = '') {
  const pid = String(plannedPostId || '').trim();
  if (!pid) return;
  const conflict = (db.microTasks || []).find(
    (t) =>
      t &&
      t.id !== excludeTaskId &&
      t.taskKind !== 'persona_discovery' &&
      t.plannedPostId === pid &&
      t.status !== 'skipped'
  );
  if (conflict) {
    throw new HttpError(
      409,
      '每篇笔记最多对应 1 个素材任务；如需调整要求请编辑原任务'
    );
  }
}

export function evaluateAdCompliance(post, org = null) {
  const brief = post?.adBriefSnapshot || null;
  const scriptText = post?.videoScript
    ? [
        post.videoScript.hook3s || '',
        ...(post.videoScript.segments || []).map((s) => `${s.spokenText || ''} ${s.visualTip || ''}`),
        post.videoScript.endingCta || '',
      ].join('\n')
    : '';
  const tagsText = Array.isArray(post?.tags) ? post.tags.join(' ') : '';
  const fullText = `${post?.title || ''}\n${post?.body || ''}\n${scriptText}\n${tagsText}`.toLowerCase();

  const missingKeywords = [];
  for (const kw of Array.isArray(brief?.mustIncludeKeywords) ? brief.mustIncludeKeywords : []) {
    const clean = String(kw || '').replace(/^#/, '').trim();
    if (clean && !fullText.includes(clean.toLowerCase())) {
      missingKeywords.push(clean);
    }
  }

  const missingSellingPoints = [];
  for (const sp of Array.isArray(brief?.sellingPoints) ? brief.sellingPoints : []) {
    const clean = String(sp || '').trim();
    if (!clean) continue;
    const tokens = clean.split(/[，,、；;\s/]+/).filter((t) => t.length >= 2);
    const matched =
      fullText.includes(clean.toLowerCase()) ||
      (tokens.length > 0 && tokens.some((t) => fullText.includes(t.toLowerCase())));
    if (!matched) missingSellingPoints.push(clean);
  }

  const forbiddenPool = [
    ...(Array.isArray(brief?.forbiddenWords) ? brief.forbiddenWords : []),
    ...(Array.isArray(org?.forbiddenWords) ? org.forbiddenWords : []),
  ];
  const hitForbiddenWords = [
    ...new Set(
      forbiddenPool
        .map((w) => String(w || '').trim())
        .filter((w) => w && fullText.includes(w.toLowerCase()))
    ),
  ];
  const hitPlatformRiskWords = [
    ...new Set(
      PLATFORM_HIGH_RISK_WORDS.filter((w) => fullText.includes(w.toLowerCase()))
    ),
  ];
  const titleTooLong = [...String(post?.title || '').trim()].length > 20;

  return {
    passed:
      missingKeywords.length === 0 &&
      hitForbiddenWords.length === 0 &&
      !titleTooLong,
    checkedAt: getBeijingNow().label,
    missingKeywords,
    missingSellingPoints,
    hitForbiddenWords,
    hitPlatformRiskWords,
    titleTooLong,
  };
}

export function syncTopicCompletionStatus(db, topicId) {
  if (!topicId || !Array.isArray(db.contentTopics)) return false;
  const topic = db.contentTopics.find((t) => t.id === topicId);
  if (!topic || topic.status === 'archived') return false;
  const posts = (db.xhsPosts || []).filter((p) => p.topicId === topicId);
  if (posts.length === 0) return false;
  const allPublished = posts.every((p) => p.publishStatus === 'monitored_published');
  if (allPublished && topic.status !== 'completed') {
    topic.status = 'completed';
    topic.updatedAt = getBeijingNow().label;
    return true;
  }
  return false;
}

export function isCreatorProfileCompleted(creator) {
  if (!creator) return false;
  return Boolean(
    creator.profileCompleted &&
      String(creator.name || '').trim() &&
      String(creator.xhsHandle || '').trim() &&
      String(creator.xhsAccountId || '').trim() &&
      String(creator.contactInfo || '').trim()
  );
}

/**
 * 严格脱敏：向博主端（小程序 / 企微 1v1）返回微任务时，
 * 彻底移除后台审核机制 reviewRule 及内部依据 internalNote。
 */
export function cleanChineseSpeechSpacing(input) {
  let s = String(input || '').trim();
  if (!s) return '';
  // Collapse redundant spaces inserted between adjacent CJK characters / CJK punctuation by speech recognition
  for (let i = 0; i < 3; i += 1) {
    s = s.replace(/([\u4e00-\u9fa5，。！？、；：（）「」])\s+([\u4e00-\u9fa5，。！？、；：（）「」])/g, '$1$2');
  }
  return s.replace(/\s{2,}/g, ' ').trim();
}

export function clampXhsTitle(rawTitle, maxChars = 20) {
  const clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  const chars = [...clean];
  if (chars.length <= maxChars) return clean;
  return sliceChars(clean, 0, maxChars)
    .replace(/[，,、：:｜|\-—\s]+$/, '')
    .trim();
}

export function buildSanitizedCreatorBriefContext(task, db = null) {
  if (!task || typeof task !== 'object') return null;
  const rawCtx =
    task.briefContextForCreator && typeof task.briefContextForCreator === 'object'
      ? task.briefContextForCreator
      : {};
  let topicTitle = String(rawCtx.topicTitle || '').trim();
  let contentDirection = String(rawCtx.contentDirection || '').trim();
  let keyReminder = String(rawCtx.keyReminder || '').trim();
  let fromCreatorPitch = Boolean(rawCtx.fromCreatorPitch);

  if (db && task.topicId) {
    const topic = (db.contentTopics || []).find((t) => t && t.id === task.topicId) || null;
    const plannedPost = task.plannedPostId
      ? (db.xhsPosts || []).find((p) => p && p.id === task.plannedPostId) || null
      : null;
    if (!topicTitle && topic?.title) {
      topicTitle = String(topic.title).trim();
    }
    if (!contentDirection && (plannedPost?.contentPlan?.angle || topic?.summary)) {
      contentDirection = String(plannedPost?.contentPlan?.angle || topic?.summary || '').trim();
    }
    if (!keyReminder && task.isAd && plannedPost?.adBrief?.sellingPoints?.[0]) {
      keyReminder = `核心要点：${String(plannedPost.adBrief.sellingPoints[0]).trim()}`;
    }
    if (
      !fromCreatorPitch &&
      (topic?.fromCreatorPitch ||
        topic?.sourcePitchId ||
        (Array.isArray(topic?.inspirationSources) && topic.inspirationSources.includes('博主提报')) ||
        (db.creatorTopicPitches || []).some((p) => p && p.convertedTopicId === task.topicId))
    ) {
      fromCreatorPitch = true;
    }
  }

  if (task.briefLayers && typeof task.briefLayers === 'object') {
    if (!topicTitle && task.briefLayers.topic) {
      topicTitle = String(task.briefLayers.topic).trim();
    }
    if (!contentDirection && task.briefLayers.contentDirection) {
      contentDirection = String(task.briefLayers.contentDirection).trim();
    }
  }

  topicTitle = topicTitle ? sliceChars(topicTitle, 0, 80) : '';
  contentDirection = contentDirection ? sliceChars(contentDirection, 0, 160) : '';
  keyReminder = keyReminder ? sliceChars(keyReminder, 0, 100) : '';

  if (!topicTitle && !contentDirection && !keyReminder) return null;
  return {
    ...(topicTitle ? { topicTitle } : {}),
    ...(contentDirection ? { contentDirection } : {}),
    ...(keyReminder ? { keyReminder } : {}),
    ...(fromCreatorPitch ? { fromCreatorPitch: true } : {}),
  };
}

export function sanitizeMicroTaskForCreator(task, db = null) {
  if (!task) return null;
  const exText = String(task.examples?.text || '').trim();
  const exImages = Array.isArray(task.examples?.imageUrls)
    ? task.examples.imageUrls
        .map((u) => String(u || '').trim())
        .filter((u) => u && (u.startsWith('/uploads/') || /^https?:\/\//i.test(u)))
        .slice(0, 3)
    : [];
  const hasExamples = Boolean(exText || exImages.length > 0);
  const briefCtx = buildSanitizedCreatorBriefContext(task, db);
  return {
    id: task.id,
    creatorId: task.creatorId,
    dateStr: task.dateStr,
    seqNo: task.seqNo,
    taskKind: task.taskKind === 'persona_discovery' ? 'persona_discovery' : 'topic_production',
    ...(task.personaDimension ? { personaDimension: task.personaDimension } : {}),
    ...(task.topicId ? { topicId: task.topicId } : {}),
    ...(task.plannedPostId ? { plannedPostId: task.plannedPostId } : {}),
    ...(task.isAd ? { isAd: true } : {}),
    ...(task.deadlineAt ? { deadlineAt: task.deadlineAt } : {}),
    ...(briefCtx ? { briefContextForCreator: briefCtx } : {}),
    title: task.title,
    instruction: task.instruction,
    ...(hasExamples ? { examples: { text: exText, imageUrls: exImages } } : {}),
    requirements: {
      requireImage: Boolean(task.requirements?.requireImage),
      minImages: Number(task.requirements?.minImages || 0),
      maxImages: task.requirements?.requireImage
        ? Math.max(1, Number(task.requirements?.maxImages || 3))
        : 0,
      requireTextOrVoice: Boolean(task.requirements?.requireTextOrVoice),
      minChars: Number(task.requirements?.minChars || 0),
    },
    rewardTokens: Number(task.rewardTokens || 30),
    status: task.status,
    consumedByPostId: task.consumedByPostId || null,
    resubmitCount: Number(task.resubmitCount || 0),
    submission: sanitizeSubmissionForCreator(task.submission),
    draftSubmission: sanitizeSubmissionForCreator(task.draftSubmission),
    reviewResult: task.reviewResult
      ? {
          passed: Boolean(task.reviewResult.passed),
          statusText: task.reviewResult.statusText || '',
          reviewedAt: task.reviewResult.reviewedAt || '',
          rewardedTokens: Number(task.reviewResult.rewardedTokens || 0),
          ...(task.reviewResult.feedbackAudioUrl
            ? { feedbackAudioUrl: task.reviewResult.feedbackAudioUrl }
            : {}),
          ...(Number(task.reviewResult.opsReview?.audioDurationSec || 0) > 0
            ? { feedbackAudioDurationSec: Number(task.reviewResult.opsReview.audioDurationSec) }
            : {}),
          ...(task.reviewResult.wecomNotify ? { wecomNotify: task.reviewResult.wecomNotify } : {}),
        }
      : undefined,
    createdAt: task.createdAt,
  };
}

function sanitizeSubmissionForCreator(sub) {
  if (!sub || typeof sub !== 'object') return undefined;
  return {
    imageUrls: Array.isArray(sub.imageUrls) ? [...sub.imageUrls] : [],
    inputText: String(sub.inputText || ''),
    ...(sub.audioUrl ? { audioUrl: sub.audioUrl } : {}),
    ...(Number(sub.audioDurationSec || 0) > 0
      ? { audioDurationSec: Number(sub.audioDurationSec) }
      : {}),
    ...(sub.creatorNote ? { creatorNote: String(sub.creatorNote) } : {}),
    ...(sub.submittedAt ? { submittedAt: String(sub.submittedAt) } : {}),
  };
}

const inflightTaskAsr = new Map();

function inferAudioMimeFromUrl(audioUrl) {
  const lower = String(audioUrl || '').toLowerCase();
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  return 'audio/mpeg';
}

export async function ensureTaskAudioTranscribed({ task, db, saveDb = null }) {
  const targetAudioUrl = String(task?.submission?.audioUrl || '').trim();
  if (!targetAudioUrl) return { transcribed: false, transcript: '' };
  const existing = String(task.submission?.asrTranscript || '').trim();
  if (existing) return { transcribed: false, transcript: existing };

  const filePath = resolveLocalUploadPath(targetAudioUrl);
  if (!filePath || !fs.existsSync(filePath)) {
    return { transcribed: false, transcript: '' };
  }

  const dedupeKey = `${task.id}:${targetAudioUrl}`;
  if (inflightTaskAsr.has(dedupeKey)) {
    return inflightTaskAsr.get(dedupeKey);
  }

  const promise = (async () => {
    try {
      const asr = await transcribeAudioFile(
        filePath,
        inferAudioMimeFromUrl(targetAudioUrl),
        db?.integrationConfig,
        db?.llmConfig
      );
      const text = String(asr?.transcript || '').trim();
      if (task.submission?.audioUrl === targetAudioUrl) {
        if (text) {
          task.submission.asrTranscript = text;
          task.submission.asrStatus = 'done';
          task.submission.asrHint = '';
          task.submission.asrTranscribedAt = getBeijingNow().label;
        } else {
          task.submission.asrStatus = asr?.asrConfigured ? 'empty' : 'unavailable';
          task.submission.asrHint =
            asr?.hint ||
            (asr?.asrConfigured
              ? '未识别到清晰人声，请人工 1.0x 试听原声'
              : '未配置语音转写服务，请人工 1.0x 试听原声');
        }
        if (typeof saveDb === 'function') saveDb();
      }
      if (text) {
        return { transcribed: true, transcript: text };
      }
      return { transcribed: false, transcript: '' };
    } finally {
      inflightTaskAsr.delete(dedupeKey);
    }
  })();

  inflightTaskAsr.set(dedupeKey, promise);
  return promise;
}

function mkBp(title, instruction, { img = true, minImg = 1, text = true, minChars = 6, reward = 30, criteria = '' } = {}) {
  return {
    title,
    instruction,
    requirements: {
      requireImage: img,
      minImages: img ? minImg : 0,
      maxImages: 3,
      requireTextOrVoice: text,
      minChars: text ? minChars : 0,
    },
    rewardTokens: reward,
    reviewRule: {
      mode: 'manual',
      criteriaPrompt:
        criteria ||
        '人工核验实拍图清晰真实、口语/文字包含具体体验细节、无二维码或导流截图后通过。',
      mustContainAny: [],
    },
  };
}

// 36 套不重样日常微任务兜底题库（覆盖随手实拍、局部细节、口语快答、生活场景）
const MICRO_TASK_BLUEPRINTS = [
  mkBp('拍 1 张手边正在用的产品原图，说 1 句真实感受', '把手边正在用的 1 样产品在自然光下随手拍 1 张原图，顺带语音或打字说 1 句你最直观的体验。', { img: true, text: true, minChars: 6, reward: 30 }),
  mkBp('拍 1 张产品涂在手背的质地近景图', '挤一点常用产品在手背或指尖，拍 1 张能看清质地或流动性的近景图上传即可。', { img: true, text: false, reward: 35 }),
  mkBp('说 1 个平时大家最容易踩坑的小细节', '用语音或打字聊 1 个你最常被问到、或者自己踩过坑的小细节，大白话 1~2 句就行。', { img: false, text: true, minChars: 10, reward: 40 }),
  mkBp('拍 1 张今天洗漱台或化妆台一角', '不用刻意收拾，随手拍 1 张你洗漱台或梳妆台的真实日常一角上传。', { img: true, text: false, reward: 30 }),
  mkBp('大实话快答：什么样的人不建议盲买？', '直接说一句劝退大实话：哪类肤质或使用习惯的人不适合跟风买你常用的这款？', { img: false, text: true, minChars: 10, reward: 45 }),
  mkBp('拍 1 张最近高频在用的 2~3 件搭配合照', '把你早晚最常一起用的 2~3 样东西随手放一起拍张合照，附 1 句说明怎么搭配用。', { img: true, text: true, minChars: 6, reward: 40 }),
  mkBp('拍 1 张产品背面成分表或瓶口细节照', '对准瓶身背面或泵头瓶口随手拍 1 张清晰原图上传即可。', { img: true, text: false, reward: 30 }),
  mkBp('一句话聊聊：坚持用了一周最大的细微变化', '不夸大效果，用大白话说 1 个最真实的细微感受（比如出油慢了点、上妆更服帖等）。', { img: false, text: true, minChars: 10, reward: 40 }),
  mkBp('拍 1 张今天工位或书桌的真实氛围照', '拍下你现在工作桌、书桌或随手放着水杯/好物的一角，自然光原图即可。', { img: true, text: false, reward: 30 }),
  mkBp('口语分享：早晨赶时间你会精简到哪 2 步？', '假设早上只有 3 分钟出门，你会只留下哪 2 步护肤或打理步骤？用一句话说出来。', { img: false, text: true, minChars: 10, reward: 40 }),
  mkBp('拍 1 张已经快用完的空瓶或铁皮打卡照', '找一瓶快见底或者用得最狠的东西拍 1 张真实照片，顺便说一句会不会回购。', { img: true, text: true, minChars: 6, reward: 45 }),
  mkBp('拍 1 张手心搓出泡沫或推开瞬间的实拍', '取一点在手心搓开或涂抹开，随手拍 1 张直观展示使用状态的原图。', { img: true, text: false, reward: 35 }),
  mkBp('一句话吐槽：你最在意产品哪一个小缺点？', '哪怕是你很喜欢的常用品，也说说它 1 个让你觉得美中不足的小地方（味道、包装、质地等）。', { img: false, text: true, minChars: 10, reward: 45 }),
  mkBp('拍 1 张随身包包里每天必带的小物件', '把包里每天带着的护手霜、唇膏、防晒或小样随手摆出来拍 1 张原图。', { img: true, text: false, reward: 35 }),
  mkBp('快问快答：换季泛红或出油突然增多怎么办？', '用大白话说 1 个你自己在换季状态不稳时最管用的救急小习惯。', { img: false, text: true, minChars: 10, reward: 40 }),
  mkBp('拍 1 张窗边自然光下的产品单拍图', '把产品拿到靠近窗户自然光的地方随手拍 1 张清晰主体照上传。', { img: true, text: false, reward: 30 }),
  mkBp('说 1 句给纯新手的省钱避雷建议', '如果朋友刚开始学精简护肤，你最想提醒他别把钱花在什么东西上？', { img: false, text: true, minChars: 10, reward: 45 }),
  mkBp('拍 1 张两款同品类产品的对比摆放图', '拿手头 2 瓶同类型的东西并排拍 1 张照，用 1 句话说说你平时怎么区分着使用。', { img: true, text: true, minChars: 8, reward: 50 }),
  mkBp('拍 1 张晚间睡前准备用的东西合照', '把今晚睡前打算涂的东西随手拍 1 张日常照上传即可。', { img: true, text: false, reward: 35 }),
  mkBp('口语回答：叠涂怎么避免搓泥？', '分享 1 个你平时叠涂精华、面霜或防晒时防搓泥的顺手小技巧。', { img: false, text: true, minChars: 10, reward: 40 }),
  mkBp('拍 1 张开箱或拆开新包装的第一眼照片', '如果手边有最近新拆封的日常好物，随手拍 1 张照片并说 1 句第一印象。', { img: true, text: true, minChars: 6, reward: 40 }),
  mkBp('拍 1 张化妆棉、洗脸巾或工具使用细节照', '拍下你平时搭配使用的棉片、洗脸巾、刷子或小工具的真实日常照片。', { img: true, text: false, reward: 30 }),
  mkBp('一句话总结：你挑洁面或水乳最看重哪一点？', '不讲复杂成分表，直接说你买东西时第一眼最看重的 1~2 个点。', { img: false, text: true, minChars: 10, reward: 40 }),
  mkBp('拍 1 张手持产品的第一视角自然照', '单手拿着你正在用的产品，以自己看到的视角随手拍 1 张清晰照片。', { img: true, text: false, reward: 35 }),
  mkBp('口语快答：熬夜第二天怎么快速让气色看起来稳一点？', '用 1~2 句大白话聊聊你熬夜后第二天早上的真实补救流程。', { img: false, text: true, minChars: 10, reward: 45 }),
  mkBp('拍 1 张出差或短途出门会带的精简洗漱包', '挑出出门过夜你必带的 2~3 件核心单品拍 1 张照，附 1 句说明为什么带它们。', { img: true, text: true, minChars: 8, reward: 45 }),
  mkBp('拍 1 张产品滴管、按压泵或膏体特写', '对准膏体颜色或滴管液态随手拍 1 张近景细节图上传即可。', { img: true, text: false, reward: 35 }),
  mkBp('一句话回答：什么情况下你会果断停用一款产品？', '说说你平时判断一款护肤品「不适合自己」的真实信号是什么。', { img: false, text: true, minChars: 10, reward: 40 }),
  mkBp('拍 1 张今天喝水、咖啡或健康饮食的日常随拍', '拍 1 张今天手边饮品或清淡一餐的真实生活照，顺带说 1 句内调小习惯。', { img: true, text: true, minChars: 6, reward: 40 }),
  mkBp('拍 1 张家里囤货角落或收纳盒实拍', '打开你的日常收纳盒或抽屉随手拍 1 张真实图，不需要特意整理。', { img: true, text: false, reward: 35 }),
  mkBp('口语分享：你复购次数最多的一件东西是什么？', '直接报 1 样你反反复复用空好几瓶的东西，并说 1 句离不开它的理由。', { img: false, text: true, minChars: 10, reward: 45 }),
  mkBp('拍 1 张防晒或隔离在手背推开前后的对比图', '在手背点涂一点拍下推开后的自然光泽度或贴合感原图即可。', { img: true, text: false, reward: 40 }),
  mkBp('一句话聊聊：夏天和冬天你的护肤步骤最大区别？', '用 1~2 句接地气的话说说你不同季节是怎么加减单品的。', { img: false, text: true, minChars: 10, reward: 45 }),
  mkBp('拍 1 张今天户外或通勤路上的随手光影照', '在通勤或外出时随手拍 1 张自然光生活照，附 1 句今天的真实心情或状态。', { img: true, text: true, minChars: 6, reward: 40 }),
  mkBp('口语快答：如果预算只有两百块，你会怎么配一套基础护肤？', '给预算有限的同学 1 句实在的搭配建议，大白话讲清楚钱花在哪最值。', { img: false, text: true, minChars: 12, reward: 50 }),
  mkBp('拍 1 张今天最满意的一样日常好物特写', '挑 1 样今天让你用着很顺手的小东西拍 1 张原图并说 1 句夸它的话。', { img: true, text: true, minChars: 6, reward: 45 }),
];

function buildPersonaAwareBlueprints(creator, org) {
  const profile = creator?.onboardingProfile || {};
  const boundaries = {
    canShowFace: Boolean(profile.boundaries?.canShowFace),
    canRecordVoice: Boolean(profile.boundaries?.canRecordVoice ?? true),
    canShootWorkplace: Boolean(profile.boundaries?.canShootWorkplace),
  };
  const job = String(profile.occupationDetail || creator?.roleTitle || '一线从业者')
    .split('·')[0]
    .trim();
  const pillars = Array.isArray(creator?.accountPlan?.contentPillars)
    ? creator.accountPlan.contentPillars
    : [];
  const topic1 =
    String(pillars[0]?.title || creator?.niche || org?.seoKeywords?.[0] || `${job}避坑经验`)
      .replace(/^#/, '')
      .slice(0, 14)
      .trim();
  const topic2 = String(pillars[1]?.title || `${job}实用清单`).slice(0, 14).trim();
  const topic3 = String(pillars[2]?.title || `${job}日常好物`).slice(0, 14).trim();

  const sayVerb = boundaries.canRecordVoice
    ? '用语音或打字写 1~2 句大白话'
    : '直接打字写 1~2 句大白话（无需录音出声）';
  const sayShort = boundaries.canRecordVoice ? '说 1 句' : '打字写 1 句';
  const photoRule = boundaries.canShowFace
    ? '可自然入镜或随手拍实物近景，无需刻意摆拍'
    : '全程不露脸，拍手部动作、物品特写或第一视角桌面即可';
  const sceneNoun = boundaries.canShootWorkplace
    ? '手边工作台或日常桌面'
    : '家里桌面或窗边自然光角落';
  const placeItemNoun = boundaries.canShootWorkplace
    ? '常用专业工具或顺手单品'
    : '家里手边高频在用的小物件';

  const list = [
    mkBp(
      `拍 1 张与「${job}」相关的高频好物原图，${sayShort}真实感受`,
      `在${sceneNoun}挑 1 样与你「${topic1}」相关的常用物拍 1 张自然光原图（${photoRule}），顺带${sayVerb}你最直观的体验。`,
      { img: true, text: true, minChars: 6, reward: 30 }
    ),
    mkBp(
      `${sayShort}：外行在「${topic1}」上最容易踩的 1 个坑`,
      `站在${job}的真实视角，${sayVerb}大家平时在「${topic1}」里最容易花冤枉钱的小细节。`,
      { img: false, text: true, minChars: 10, reward: 40 }
    ),
    mkBp(
      `拍 1 张${sceneNoun}的真实日常一角`,
      `不用特意收拾，在自然光下随手拍 1 张${sceneNoun}的真实照片上传即可（${photoRule}）。`,
      { img: true, text: false, reward: 30 }
    ),
    mkBp(
      `大实话快答：什么样的人不建议盲目跟风买？`,
      `结合你做「${job}」的经验，${sayVerb}劝退大实话：哪类需求或习惯的人别乱跟风下单？`,
      { img: false, text: true, minChars: 10, reward: 45 }
    ),
    mkBp(
      `拍 1 张你最近高频使用的 2~3 件${placeItemNoun}合照`,
      `把手边最常一起用的 2~3 样东西放在${sceneNoun}拍张合照（${photoRule}），并${sayVerb}平时怎么搭配用。`,
      { img: true, text: true, minChars: 6, reward: 40 }
    ),
    mkBp(
      `拍 1 张产品/工具细节特写（标签、材质或顺手部位）`,
      `对准手边常用好物的材质纹理、关键标签或细节部位拍 1 张清晰近景原图（${photoRule}）。`,
      { img: true, text: false, reward: 35 }
    ),
    mkBp(
      `一句话聊聊：坚持某个好习惯一周后最真实的细微变化`,
      `围绕「${topic2}」不夸大效果，${sayVerb}你自己亲测最直观的一点小变化。`,
      { img: false, text: true, minChars: 10, reward: 40 }
    ),
    mkBp(
      `拍 1 张两件同类物件的并排对比实拍`,
      `挑手头 2 件同类或新旧对比的东西在${sceneNoun}并排拍 1 张照（${photoRule}），${sayVerb}你会优先选哪一个。`,
      { img: true, text: true, minChars: 8, reward: 50 }
    ),
    mkBp(
      `快问快答：如果只有 3 分钟时间，你会只保留哪 2 步？`,
      `结合「${topic2}」，假设朋友只想省时省事，${sayVerb}最核心、不能省的那 2 步。`,
      { img: false, text: true, minChars: 10, reward: 40 }
    ),
    mkBp(
      `拍 1 张已经用旧、快见底或复用率最高的老物件`,
      `找 1 样你反反复复用得最狠的东西随手拍 1 张原图（${photoRule}），顺带${sayVerb}会不会继续回购。`,
      { img: true, text: true, minChars: 6, reward: 45 }
    ),
    mkBp(
      `真实吐槽：你最在意某件常用品的哪 1 个小缺点？`,
      `哪怕是你很喜欢的常用好物，也${sayVerb}它 1 个美中不足的小缺点（价格、便携度、细节等）。`,
      { img: false, text: true, minChars: 10, reward: 45 }
    ),
    mkBp(
      `拍 1 张随身包包或口袋里每天必带的小物`,
      `把每天出门都会带在身边的 1~3 件小东西随手摆在${sceneNoun}拍 1 张原图（${photoRule}）。`,
      { img: true, text: false, reward: 35 }
    ),
    mkBp(
      `给纯新手的省钱建议：这笔钱最没必要提前花`,
      `如果身边朋友刚入门了解「${topic1}」，${sayVerb}最实在的一条省钱避雷忠告。`,
      { img: false, text: true, minChars: 10, reward: 45 }
    ),
    mkBp(
      `拍 1 张自然光窗边下的单品主体特写`,
      `把今天想分享的小物拿到靠近窗户的自然光下拍 1 张干净清晰的主体照（${photoRule}）。`,
      { img: true, text: false, reward: 30 }
    ),
    mkBp(
      `第一视角手持实拍：拍 1 张正在使用/操作的瞬间`,
      `以自己眼睛看到的第一视角拍 1 张手拿物件或操作过程的真实照片（${photoRule}）。`,
      { img: true, text: false, reward: 35 }
    ),
    mkBp(
      `一句话总结：你作为「${job}」挑东西第一眼最看重哪一点？`,
      `不讲晦涩专业黑话，${sayVerb}你在挑相关产品或服务时最看重的 1~2 个硬指标。`,
      { img: false, text: true, minChars: 10, reward: 40 }
    ),
    mkBp(
      `拍 1 张今天手边饮品、咖啡或轻松一刻的氛围照`,
      `随手拍 1 张今天在${sceneNoun}喝水、喝咖啡或休息瞬间的自然光照片（${photoRule}），顺带${sayVerb}今天状态。`,
      { img: true, text: true, minChars: 6, reward: 40 }
    ),
    mkBp(
      `拍 1 张最近新拆封或刚入手的日常好物第一眼`,
      `挑 1 样最近新买或刚拆开的小东西拍 1 张原图（${photoRule}），并${sayVerb}拆开后的第一印象。`,
      { img: true, text: true, minChars: 6, reward: 40 }
    ),
    mkBp(
      `快问快答：预算有限（比如两三百块）怎么配最值？`,
      `围绕「${topic3}」给预算不高的同学 1 条接地气的搭配思路，${sayVerb}把钱花在刀刃上。`,
      { img: false, text: true, minChars: 12, reward: 50 }
    ),
    mkBp(
      `拍 1 张收纳盒、抽屉或整理角落的真实日常`,
      `打开你的常用收纳盒或${sceneNoun}一角随手拍 1 张真实图（${photoRule}），无需刻意摆拍。`,
      { img: true, text: false, reward: 35 }
    ),
  ];

  // Expand to >= 34 distinct items using topic variations so DAILY_MICRO_TASK_FLOOR (32) never duplicates
  const extraPrompts = [
    [`${sayShort}：关于「${topic1}」你被问得最多的 1 个问题`, `直接挑 1 个平时大家最常问你的困惑，${sayVerb}最直接的答案。`, false, true, 40],
    [`拍 1 张「${topic2}」相关的清单或手写便签实拍`, `在纸上或手机备忘录记 3 个关键点拍 1 张自然图（${photoRule}），帮粉丝直接抄作业。`, true, false, 35],
    [`${sayShort}：同样功能，平价款和高价款到底差在哪？`, `结合你做「${job}」的真实判断，${sayVerb}值不值得多花钱买贵的那一档。`, false, true, 45],
    [`拍 1 张今天最让你省心的 1 件小工具特写`, `在${sceneNoun}挑 1 件提高效率的小工具拍 1 张原图（${photoRule}），顺带${sayVerb}为什么离不开它。`, true, true, 40],
    [`${sayShort}：什么信号说明该果断换掉手头这件东西？`, `结合「${topic1}」，${sayVerb}普通人一眼能判断的 1~2 个实用信号。`, false, true, 40],
    [`拍 1 张早晨准备出门前的 2~3 件必用组合`, `把早上必用的 2~3 件小物件随手摆在${sceneNoun}拍 1 张合照（${photoRule}）。`, true, false, 35],
    [`${sayShort}：你复购次数最多的一件宝藏好物是什么？`, `直接报 1 样你反反复复买了好几次的东西，${sayVerb}离不开它的真实理由。`, false, true, 45],
    [`拍 1 张夜间睡前放松或整理收尾的真实角落`, `拍下今晚睡前手边放着的东西或柔和灯光下的一角（${photoRule}）。`, true, false, 35],
    [`${sayShort}：不同季节或场景下，你的选品/做法最大区别？`, `围绕「${topic3}」，${sayVerb}你在不同季节或不同预算时怎么灵活调整。`, false, true, 45],
    [`拍 1 张出差或短途出门必带的精简小物包`, `挑出出门过夜你一定会装进包里的 2~3 件核心小物拍 1 张图（${photoRule}），${sayVerb}为什么只带它们。`, true, true, 45],
    [`${sayShort}：如果重新回到刚入行/刚开始，你最想避开什么？`, `站在过来人视角，${sayVerb}一段最真诚的走心复盘。`, false, true, 45],
    [`拍 1 张自然光下质感最清晰的一件日常好物`, `找 1 样你今天越用越顺手的东西拍 1 张干净原图（${photoRule}），并${sayVerb}夸它一句。`, true, true, 45],
    [`${sayShort}：给同行或进阶朋友的 1 条冷门实用小技巧`, `分享 1 个你自己在「${job}」里摸索出来的顺手小招，${sayVerb}讲清楚怎么用。`, false, true, 45],
    [`拍 1 张今天随手遇到的光影或生活小确幸`, `在日常通勤或${sceneNoun}随手拍 1 张有生活感的自然原图（${photoRule}），附${sayVerb}今天的小收获。`, true, true, 40],
  ];

  for (const [title, instruction, img, text, reward] of extraPrompts) {
    list.push(mkBp(title, instruction, { img, text, minChars: text ? 8 : 0, reward }));
  }
  return list;
}

export function buildMicroTaskFromBlueprint({
  creator,
  org,
  dateStr,
  seqNo,
  blueprintIndex,
  customBlueprints = null,
}) {
  const pool =
    Array.isArray(customBlueprints) && customBlueprints.length > 0
      ? customBlueprints
      : MICRO_TASK_BLUEPRINTS;
  const bp = pool[blueprintIndex % pool.length];
  const kw = String(
    creator?.accountPlan?.positioningTitle || creator?.niche || org?.seoKeywords?.[0] || '日常分享'
  )
    .split(/[/、，,｜|]/)[0]
    .replace(/^#/, '')
    .trim();
  const lastFeedback = String(creator?.opsFeedbackNotes?.[0]?.note || '').trim();
  const now = getBeijingNow().label;
  let instruction = bp.instruction;
  if (seqNo === 1) {
    const hints = [];
    if (kw) hints.push(`参考方向：${kw}`);
    if (lastFeedback) hints.push(`昨日复盘重点：${lastFeedback.slice(0, 38)}`);
    if (hints.length > 0) {
      instruction = `${bp.instruction}（${hints.join('；')}）`;
    }
  }
  const reviewMode = creator?.defaultReviewMode === 'ai_auto' ? 'ai_auto' : 'manual';
  return {
    id: makeId('mt'),
    creatorId: creator.id,
    dateStr,
    seqNo,
    title: bp.title,
    instruction,
    requirements: { ...bp.requirements },
    rewardTokens: bp.rewardTokens,
    reviewRule: {
      mode: reviewMode,
      criteriaPrompt: bp.reviewRule.criteriaPrompt,
      mustContainAny: [...(bp.reviewRule.mustContainAny || [])],
    },
    status: 'pending',
    rewardGranted: false,
    createdBy: 'ai',
    createdAt: now,
  };
}

function isSkincareCreator(kw, creator, org) {
  const combined = `${kw || ''} ${creator?.niche || ''} ${creator?.onboardingProfile?.occupationCategory || ''} ${creator?.onboardingProfile?.occupationDetail || ''} ${org?.industry || ''}`;
  return /护肤|美业|皮肤|油痘|敏肌|洁面|面霜|精华|防晒|修护|成分党|医美/.test(combined);
}

export function extractCompleteClause(rawText, maxLen = 34) {
  const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const chars = [...clean];
  if (chars.length <= maxLen) return clean;
  const head = chars.slice(0, maxLen).join('');
  const punctIdx = Math.max(
    head.lastIndexOf('。'),
    head.lastIndexOf('！'),
    head.lastIndexOf('？'),
    head.lastIndexOf('!'),
    head.lastIndexOf('?'),
    head.lastIndexOf('；'),
    head.lastIndexOf(';'),
    head.lastIndexOf('，'),
    head.lastIndexOf(',')
  );
  if (punctIdx >= 10) {
    return head.slice(0, punctIdx + 1).replace(/[，,；;]$/, '。');
  }
  return `${chars.slice(0, Math.max(8, maxLen - 1)).join('')}…`;
}

export function buildCleanXhsTitle({ leadQuote, kw, isSkincare }) {
  const cleanKw = sliceChars(String(kw || '真实日常').replace(/^#/, '').trim(), 0, 8) || '真实日常';
  const raw = String(leadQuote || '').replace(/\s+/g, ' ').trim();
  if (raw) {
    const clauses = raw
      .split(/[。！？!?；;，,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const danglingEndRe = /(就是|因为|所以|但是|而且|如果|或者|以及|还是|关于|对于|的|了|着|在|把|被|给|向|和|与|\d)$/;
    const goodClause = clauses.find((c) => {
      const len = [...c].length;
      return len >= 6 && len <= 15 && !danglingEndRe.test(c);
    });
    if (goodClause) {
      return clampXhsTitle(`实测｜${goodClause}`, 20);
    }
  }
  return clampXhsTitle(
    isSkincare ? `大实话｜${cleanKw}精简2步状态稳太多` : `${cleanKw}实拍｜内行避坑大实话`,
    20
  );
}

export function buildCleanCoverHeadline({ leadQuote, kw, isSkincare }) {
  const cleanKw = sliceChars(String(kw || '真实日常').replace(/^#/, '').trim(), 0, 8) || '真实日常';
  const raw = String(leadQuote || '').replace(/\s+/g, ' ').trim();
  if (raw) {
    const clauses = raw
      .split(/[。！？!?；;，,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const danglingEndRe = /(就是|因为|所以|但是|而且|如果|或者|以及|的|了|着|在|把|被|给|向|和|与|\d)$/;
    const shortClause = clauses.find((c) => {
      const len = [...c].length;
      return len >= 4 && len <= 11 && !danglingEndRe.test(c);
    });
    if (shortClause) {
      return `${cleanKw} / ${shortClause}`;
    }
  }
  return isSkincare ? `${cleanKw} / 精简 2 步稳状态` : `${cleanKw} / 一线实拍大实话`;
}

function extractBodyPointsForSlides(body = '') {
  const lines = String(body || '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 6 && !/^#/.test(l));
  const numbered = [];
  const other = [];
  for (const line of lines) {
    const clean = line.replace(/^[1-9一二三四五][)）、.．:：\s]+/, '').trim();
    if (/^[1-9一二三四五][)）、.．]/.test(line) && clean.length >= 6) {
      numbered.push(clean);
    } else if (clean.length >= 8) {
      other.push(clean);
    }
  }
  return { numbered, other };
}

function buildNicheSlideSpecs({ kw, sellPoint, isSkincare, quotes = [], creator, title = '', body = '', tags = [] }) {
  const cleanKw = String(kw || '真实日常').replace(/^#/, '').trim() || '真实日常';
  const cleanTitle = String(title || '').replace(/[！!？?]+$/, '').trim();
  const cleanQuote = String(quotes[0] || '').trim();
  const job = String(
    creator?.onboardingProfile?.occupationDetail || creator?.roleTitle || '一线主理人'
  )
    .split(/[·|｜]/)[0]
    .trim();

  const { numbered, other } = extractBodyPointsForSlides(body);
  const tagNote = Array.isArray(tags) && tags.length > 0
    ? tags.slice(0, 3).map((t) => String(t).replace(/^#/, '')).join(' · ')
    : cleanKw;

  if (numbered.length >= 2 || (cleanTitle && other.length >= 2)) {
    const pt1 = numbered[0] || other[0] || '';
    const pt2 = numbered[1] || other[1] || '';
    const pt3 = numbered[2] || other[2] || '';
    const topicShort = sliceChars(cleanTitle || cleanKw, 0, 10);
    return [
      {
        stepLabel: '核心要点',
        cardTitle: numbered[0]
          ? sliceChars(numbered[0].split(/[：:，,]/)[0], 0, 10)
          : `${topicShort}重点`,
        bulletLines: [
          extractCompleteClause(pt1, 36),
          cleanQuote
            ? `实拍原话：${extractCompleteClause(cleanQuote, 32)}`
            : sellPoint
              ? `实测侧重：${sliceChars(sellPoint, 0, 30)}`
              : `围绕「${topicShort}」保留原相机真实细节`,
          `关键词提示：${tagNote}`,
        ].filter(Boolean),
      },
      {
        stepLabel: '细节对照',
        cardTitle: pt2
          ? sliceChars(pt2.split(/[：:，,]/)[0], 0, 10)
          : `${sliceChars(cleanKw, 0, 7)}怎么选`,
        bulletLines: [
          pt2 ? extractCompleteClause(pt2, 36) : `对照自己日常场景看重真实体验，别盲目跟风`,
          pt3 ? extractCompleteClause(pt3, 36) : `不夸大功效，把适合和不适合的情况都说清楚`,
          '尽量用自然光近景呈现细节，一眼能看懂',
        ].filter(Boolean),
      },
      {
        stepLabel: '避坑提醒',
        cardTitle: '适合谁与大实话',
        bulletLines: [
          `适合关注「${sliceChars(cleanKw, 0, 9)}」、想少踩雷的实用派`,
          pt3 && pt3 !== pt2
            ? `特别提醒：${extractCompleteClause(pt3, 32)}`
            : '个体差异客观存在，建议结合自身情况小试再入',
          '评论区聊聊你的实际情况，看到都会认真回复',
        ],
      },
    ];
  }

  if (isSkincare) {
    return [
      {
        stepLabel: '步骤 01',
        cardTitle: cleanTitle ? sliceChars(`${cleanTitle}要点`, 0, 10) : '先做减法别乱叠',
        bulletLines: [
          '换季状态不稳时，先把猛药和复杂功效叠加全部停掉',
          '只保留 1 瓶温和清洁 + 1 瓶基础修护打底，先把状态稳住',
          '每天早晚固定 2 步，比盲目跟风买一堆更省钱有效',
        ],
      },
      {
        stepLabel: '步骤 02',
        cardTitle: '真实体验划重点',
        bulletLines: [
          `这次自用重点看中：${sellPoint || '成分温和实在、日常不折腾'}`,
          cleanQuote ? `实拍原话：${extractCompleteClause(cleanQuote, 32)}` : '日常上脸温和不紧绷，后续跟妆也不容易搓泥',
          '建议自然光拍清真实质感细节，大家一眼就能看明白',
        ],
      },
      {
        stepLabel: '避坑提醒',
        cardTitle: '适合谁与劝退实话',
        bulletLines: [
          '适合怕踩雷、追求清爽精简、不想每天折腾的日常党',
          '偏好浓郁香精或极厚重封闭感的同学，建议先局部试再买',
          '评论区说说你的困惑，看到都会挨个回复',
        ],
      },
    ];
  }

  return [
    {
      stepLabel: '核心拆解',
      cardTitle: `${sliceChars(cleanKw, 0, 9)}避坑要点`,
      bulletLines: [
        cleanQuote
          ? `一线实拍大实话：${extractCompleteClause(cleanQuote, 34)}`
          : `作为${job}，先帮你把最容易踩坑的 1 个关键细节说透`,
        `抓准核心重点：${sellPoint && !/护肤|肤感|成分/.test(sellPoint) ? sellPoint : '真实体验不吹不黑，细节一眼看懂'}`,
        '去掉花哨滤镜和套话，只留新手照着做就能避坑的干货',
      ],
    },
    {
      stepLabel: '实操清单',
      cardTitle: '3 步直接抄作业',
      bulletLines: [
        `第 1 步：选材/准备阶段盯紧核心标准，别被低价噱头带偏`,
        `第 2 步：实操过程控制好节奏和细节，成品稳定率翻倍`,
        `第 3 步：保留真实记录与对比，方便复盘微调越做越顺`,
      ],
    },
    {
      stepLabel: '避坑总结',
      cardTitle: '适合谁与大实话',
      bulletLines: [
        `适合想在「${sliceChars(cleanKw, 0, 8)}」少花冤枉钱、看真实经验的朋友`,
        '不同场景需求有差异，建议结合自身情况先小试再决定',
        '评论区聊聊你最常遇到的难题，我看到都会认真回',
      ],
    },
  ];
}

async function generateDefaultSlideSet({
  postId,
  kw,
  sellPoint,
  creator,
  org = null,
  quotes = [],
  coverUrl = '',
  coverHeadline = '',
  title = '',
  body = '',
  tags = [],
  startSlotIndex = 2,
  totalSlides = 4,
}) {
  const isSkincare = isSkincareCreator(kw, creator, org);
  let firstUrl = coverUrl;
  if (!firstUrl) {
    try {
      const poster = await renderServerPoster({
        taskId: postId,
        photoFilePath: null,
        headline:
          coverHeadline ||
          (isSkincare
            ? `${sliceChars(kw, 0, 8)} / 精简 2 步稳状态 / 真实自用记录`
            : `${sliceChars(kw, 0, 8)} / 一线实拍避坑 / 真实经验分享`),
        subline: `${sliceChars(kw, 0, 12)} · 日常实测`,
        authorHandle: creator.xhsHandle,
        theme: 'rose',
        totalSlides,
        slideIndex: 1,
      });
      firstUrl = poster.url;
    } catch (err) {
      console.warn('[microTaskEngine] default xhs poster render skipped:', err?.message);
    }
  }

  const allSpecs = buildNicheSlideSpecs({ kw, sellPoint, isSkincare, quotes, creator, title, body, tags });
  const extraUrls = [];
  const slotsNeeded = Math.max(0, totalSlides - startSlotIndex + 1);
  for (let i = 0; i < slotsNeeded; i += 1) {
    const actualSlideIndex = startSlotIndex + i;
    const spec = allSpecs[Math.min(i, allSpecs.length - 1)];
    try {
      const rendered = await renderNoteSlideCard({
        postId,
        slideIndex: actualSlideIndex,
        totalSlides,
        stepLabel: spec.stepLabel,
        cardTitle: spec.cardTitle,
        bulletLines: spec.bulletLines,
        authorHandle: creator.xhsHandle,
      });
      extraUrls.push(rendered.url);
    } catch (err) {
      console.warn(`[microTaskEngine] slide ${actualSlideIndex} render skipped:`, err?.message);
    }
  }

  const allUrls = [firstUrl, ...extraUrls].filter(Boolean);
  return { coverUrl: firstUrl, imageUrls: allUrls, fillerUrls: extraUrls };
}

export async function createDefaultDailyXhsPost({ creator, org, dateStr }) {
  const kw = String(creator?.niche || org?.seoKeywords?.[0] || '真实日常')
    .split(/[/、，,｜|]/)[0]
    .replace(/^#/, '')
    .trim();
  const isSkincare = isSkincareCreator(kw, creator, org);
  const kw2 = (org?.seoKeywords?.[1] || (isSkincare ? '成分避坑' : '避坑指南')).replace(/^#/, '');
  const sellPoint =
    org?.coreSellingPoints?.[0] ||
    (isSkincare ? '成分温和实在、日常不折腾' : '真实一线经验、省心不踩坑');

  const title = clampXhsTitle(
    isSkincare ? `大实话｜${kw}精简2步状态稳太多` : `大实话｜${kw}避坑3个细节讲透`,
    20
  );
  const body = isSkincare
    ? [
        `最近被问得最多的就是换季期间 ${kw} 到底怎么精简，今天把我自己这周的真实搭配整理成省流版：`,
        ``,
        `1）先做减法别乱叠：状态不稳的时候把功效型产品先停一停，留 1 瓶温和清洁 + 1 瓶修护打底就够了；`,
        `2）看重真实肤感：我手头这套主打「${sellPoint}」，洗完不拔干、后续跟妆也不容易搓泥；`,
        `3）丑话说在前头：如果你偏好很浓的香味或者厚重封闭感，这套可能会觉得过于清淡，建议先局部试再决定。`,
        ``,
        `大家平时换季最头疼的是出油还是泛红？评论区说说你的肤质，我抽空挨个回～`,
      ].join('\n')
    : [
        `最近被问得最多的就是「${kw}」到底怎么选才不踩雷，今天把我自己一线实操的省流版整理出来：`,
        ``,
        `1）先抓核心细节：别被表面噱头带偏，把最关键的 1~2 个步骤稳住，效果直接差一大截；`,
        `2）看重真实体验：我自己一直坚持「${sellPoint}」，日常实测下来省心又稳定；`,
        `3）丑话说在前头：每个人的场景和预算不一样，建议先对照自身情况小试，别盲目跟风。`,
        ``,
        `大家平时在 ${kw} 上最容易踩坑的是哪一步？评论区聊聊，我抽空挨个回～`,
      ].join('\n');
  const tags = isSkincare
    ? [`#${kw}`, `#${kw2}`, '#精简护肤', '#真实实测']
    : [`#${kw}`, `#${kw2}`, '#真实实测', '#避坑清单'];
  const coverHeadline = isSkincare
    ? `${sliceChars(kw, 0, 8)} / 精简 2 步稳状态 / 真实自用记录`
    : `${sliceChars(kw, 0, 8)} / 一线实拍避坑 / 真实经验分享`;
  const postId = makeId('xhs');

  const slides = await generateDefaultSlideSet({
    postId,
    kw,
    sellPoint,
    creator,
    org,
    coverHeadline,
    title,
    body,
    tags,
    startSlotIndex: 2,
    totalSlides: 4,
  });

  return {
    id: postId,
    creatorId: creator.id,
    dateStr,
    postMode: 'ready_post',
    writingGuide: '',
    headlineNotice: '今天为你准备好的小红书笔记',
    title,
    alternativeTitles: [title],
    coverHeadline,
    body,
    tags,
    coverUrl: slides.coverUrl,
    imageUrls: slides.imageUrls,
    _slidesGenerated: true,
    publishStatus: creator?.autoReleaseXhsPost ? 'ready' : 'pending_confirm',
    aiGeneratedAt: getBeijingNow().label,
    updatedAt: getBeijingNow().label,
  };
}

export async function ensureCreatorDailyData(creator, org, db, customDateStr = '') {
  db.microTasks = db.microTasks || [];
  db.xhsPosts = db.xhsPosts || [];
  const dateStr = customDateStr || getTodayDateStr();
  let mutated = false;

  // Do not pre-generate daily tasks before a newly onboarded blogger confirms their account plan
  if (creator?.onboardingStatus && creator.onboardingStatus !== 'active') {
    return { mutated: false, dateStr };
  }

  const usePersonaBlueprints = Boolean(creator?.onboardingProfile || creator?.accountPlan);
  const activeBlueprints = usePersonaBlueprints
    ? buildPersonaAwareBlueprints(creator, org)
    : MICRO_TASK_BLUEPRINTS;

  const existingMicro = db.microTasks.filter(
    (t) =>
      t.creatorId === creator.id &&
      t.dateStr === dateStr &&
      t.taskKind !== 'persona_discovery'
  );
  // MCN orgs disable the legacy 32-task random content filler pool completely
  if (!isMcnOrg(org)) {
    let microCount = existingMicro.length;
    if (microCount < DAILY_MICRO_TASK_FLOOR) {
      let maxSeq = existingMicro.reduce((m, t) => Math.max(m, Number(t.seqNo || 0)), 0);
      const existingTitles = new Set(existingMicro.map((t) => t.title));
      let bpCursor = microCount;
      while (microCount < DAILY_MICRO_TASK_FLOOR) {
        let chosenIdx = bpCursor % activeBlueprints.length;
        for (let probe = 0; probe < activeBlueprints.length; probe += 1) {
          const candidateIdx = (bpCursor + probe) % activeBlueprints.length;
          if (!existingTitles.has(activeBlueprints[candidateIdx].title)) {
            chosenIdx = candidateIdx;
            break;
          }
        }
        maxSeq += 1;
        const item = buildMicroTaskFromBlueprint({
          creator,
          org,
          dateStr,
          seqNo: maxSeq,
          blueprintIndex: chosenIdx,
          customBlueprints: activeBlueprints,
        });
        existingTitles.add(item.title);
        db.microTasks.push(item);
        microCount += 1;
        bpCursor += 1;
      }
      mutated = true;
    }
  }

  // Never auto-create placeholder DailyXhsPost before the creator's material is approved.
  // Only backfill missing fields/slides on posts that already exist.
  const existingPosts = db.xhsPosts.filter(
    (p) => p.creatorId === creator.id && p.dateStr === dateStr
  );
  if (existingPosts.length > 0) {
    const kw = (org?.seoKeywords?.[0] || '精简护肤').replace(/^#/, '');
    const sellPoint = org?.coreSellingPoints?.[0] || '成分温和实在、日常不折腾';
    for (const p of existingPosts) {
      if (!p.postMode) {
        p.postMode = 'ready_post';
        mutated = true;
      }
      const existingImgs = Array.isArray(p.imageUrls) ? p.imageUrls.filter(Boolean) : [];
      if (p.postMode !== 'guided_write' && existingImgs.length < 4 && !p._slidesGenerated) {
        const slides = await generateDefaultSlideSet({
          postId: p.id,
          kw,
          sellPoint,
          creator,
          coverUrl: p.coverUrl || existingImgs[0] || '',
          coverHeadline: p.coverHeadline || p.title,
        });
        const merged = [...existingImgs];
        for (const u of slides.imageUrls) {
          if (u && !merged.includes(u)) merged.push(u);
          if (merged.length >= 4) break;
        }
        p.coverUrl = p.coverUrl || merged[0] || slides.coverUrl;
        p.imageUrls = merged.slice(0, 6);
        p._slidesGenerated = true;
        p.updatedAt = getBeijingNow().label;
        mutated = true;
      }
    }
  }

  return { mutated, dateStr };
}

export function syncPostTaskLinkage({ db, post, creatorId, nextSourceTaskIds }) {
  const seen = new Set();
  const cleanedIds = [];
  for (const raw of Array.isArray(nextSourceTaskIds) ? nextSourceTaskIds : []) {
    const tid = String(raw || '').trim();
    if (!tid || seen.has(tid)) continue;
    seen.add(tid);
    cleanedIds.push(tid);
  }
  const microTasks = db.microTasks || [];
  const taskMap = new Map(microTasks.map((t) => [t.id, t]));
  for (const tid of cleanedIds) {
    const task = taskMap.get(tid);
    if (!task || task.creatorId !== creatorId) {
      throw new HttpError(400, '关联的任务不存在或不属于当前博主');
    }
  }
  const idSet = new Set(cleanedIds);
  for (const mt of microTasks) {
    if (mt.creatorId === creatorId && mt.consumedByPostId === post.id && !idSet.has(mt.id)) {
      mt.consumedByPostId = null;
    }
  }
  post.sourceTaskIds = cleanedIds;
  for (const tid of cleanedIds) {
    const task = taskMap.get(tid);
    if (task && task.status === 'approved' && !task.consumedByPostId) {
      task.consumedByPostId = post.id;
    }
  }
  return cleanedIds;
}

export function syncMaterialPoolState(db) {
  let mutated = false;
  const microTaskMap = new Map((db.microTasks || []).map((t) => [t.id, t]));
  for (const post of db.xhsPosts || []) {
    if (!post || post.publishStatus === 'recalled_archived') continue;
    const srcIds = Array.isArray(post.sourceTaskIds) ? post.sourceTaskIds : [];
    for (const tid of srcIds) {
      const mt = microTaskMap.get(tid);
      if (mt && mt.status === 'approved' && !mt.consumedByPostId) {
        mt.consumedByPostId = post.id;
        mutated = true;
      }
    }
  }
  const nowLabel = getBeijingNow().label;
  for (const c of db.creators || []) {
    if (!c || c.accountType === 'platform_ai') continue;
    const bal = Number(c.tokenBalance || 0);
    if (bal > 0 && (!Array.isArray(c.tokenLedger) || c.tokenLedger.length === 0)) {
      c.tokenLedger = [
        {
          id: makeId('tl'),
          time: c.onboardedAt || nowLabel,
          delta: bal,
          reason: '新创作者入驻启动礼',
          pool: 'personal',
        },
      ];
      mutated = true;
    }
  }
  return mutated;
}

export function getCreatorMaterialPoolStats(creatorId, db) {
  const unconsumedApprovedTasks = (db.microTasks || [])
    .filter((t) => t.creatorId === creatorId && t.status === 'approved' && !t.consumedByPostId)
    .sort((a, b) => {
      const ta = String(a.reviewResult?.reviewedAt || a.submission?.submittedAt || a.createdAt || '');
      const tb = String(b.reviewResult?.reviewedAt || b.submission?.submittedAt || b.createdAt || '');
      if (ta !== tb) return ta.localeCompare(tb);
      return Number(a.seqNo || 0) - Number(b.seqNo || 0);
    });

  const activePosts = (db.xhsPosts || []).filter(
    (p) =>
      p.creatorId === creatorId &&
      (p.publishStatus === 'pending_confirm' ||
        p.publishStatus === 'ready' ||
        p.publishStatus === 'claimed')
  );
  const activeUnconsumedPost =
    activePosts.find((p) => p.publishStatus === 'ready' || p.publishStatus === 'claimed') ||
    activePosts[0] ||
    null;

  return {
    unconsumedApprovedTasks,
    materialPoolCount: unconsumedApprovedTasks.length,
    activeUnconsumedPost,
  };
}

export async function getCreatorMicroTaskBundleWithMeta(creator, org, db, preferredTaskId = '') {
  const poolSynced = syncMaterialPoolState(db);
  const { dateStr, mutated: dailyMutated } = await ensureCreatorDailyData(creator, org, db);
  const mcnMode = isMcnOrg(org);
  let personaMutated = false;
  let personaTask = null;
  if (mcnMode) {
    const pRes = ensureOrPickPersonaDiscoveryTask({ creator, db, dateStr });
    personaTask = pRes.task;
    personaMutated = pRes.created;
  }
  const mutated = poolSynced || dailyMutated || personaMutated;

  const allProdForCreator = (db.microTasks || []).filter(
    (t) => t.creatorId === creator.id && t.taskKind !== 'persona_discovery'
  );
  // MCN keeps uncompleted production tasks across days so urgent ad tasks never vanish at midnight
  const list = mcnMode
    ? allProdForCreator.filter(
        (t) => t.dateStr === dateStr || t.status === 'pending' || t.status === 'rejected' || t.status === 'reviewing'
      )
    : allProdForCreator.filter((t) => t.dateStr === dateStr);

  const sortTasks = (arr) =>
    [...arr].sort((a, b) => {
      const adA = a.isAd ? 1 : 0;
      const adB = b.isAd ? 1 : 0;
      if (adA !== adB) return adB - adA;
      if (adA === 1) {
        const dlA = String(a.deadlineAt || '9999-12-31');
        const dlB = String(b.deadlineAt || '9999-12-31');
        if (dlA !== dlB) return dlA.localeCompare(dlB);
      }
      const dCmp = String(a.dateStr || '').localeCompare(String(b.dateStr || ''));
      if (dCmp !== 0) return dCmp;
      return (a.seqNo || 0) - (b.seqNo || 0);
    });

  const pendingList = sortTasks(list.filter((t) => t.status === 'pending'));
  const reviewingList = sortTasks(list.filter((t) => t.status === 'reviewing'));
  const approvedList = sortTasks(list.filter((t) => t.status === 'approved'));
  const rejectedList = sortTasks(list.filter((t) => t.status === 'rejected'));
  const doneList = list
    .filter((t) => t.status !== 'pending' && t.status !== 'skipped')
    .sort((a, b) => {
      const ta = String(b.submission?.submittedAt || b.createdAt || '');
      const tb = String(a.submission?.submittedAt || a.createdAt || '');
      if (ta !== tb) return ta.localeCompare(tb);
      return (b.seqNo || 0) - (a.seqNo || 0);
    });

  const earnedTokensToday = approvedList
    .filter((t) => t.dateStr === dateStr)
    .reduce((sum, t) => sum + Number(t.reviewResult?.rewardedTokens || t.rewardTokens || 0), 0);

  let currentTask = null;
  if (rejectedList.length > 0) {
    if (preferredTaskId) {
      const requestedRejected = rejectedList.find((t) => t.id === preferredTaskId) || null;
      if (requestedRejected) currentTask = requestedRejected;
    }
    if (!currentTask) {
      currentTask = rejectedList[0];
    }
  } else {
    if (preferredTaskId) {
      const requestedPending = pendingList.find((t) => t.id === preferredTaskId) || null;
      if (requestedPending && (mcnMode || pendingList[0]?.id === preferredTaskId)) {
        currentTask = requestedPending;
      }
    }
    if (!currentTask) {
      currentTask = pendingList[0] || null;
    }
  }

  const sanitizedDoneTasks = doneList.map((t) => sanitizeMicroTaskForCreator(t, db));
  const mandatorySubmittedToday = mcnMode
    ? pendingList.length === 0 && (reviewingList.length > 0 || approvedList.some((t) => t.dateStr === dateStr))
    : Boolean(
        list.some((t) => Number(t.seqNo) === 1 && (t.status === 'reviewing' || t.status === 'approved'))
      );
  const totalApprovedAllTime = (db.microTasks || []).filter(
    (t) => t.creatorId === creator.id && t.status === 'approved'
  ).length;
  const isOrgCreator = creator?.entryType === 'org';
  const dailyRequiredCount = mcnMode ? 0 : isOrgCreator ? 1 : 0;
  const poolStats = getCreatorMaterialPoolStats(creator.id, db);

  return {
    mutated,
    bundle: {
      dateStr,
      isMcnMode: mcnMode,
      dailyRequiredCount,
      approvedTodayCount: approvedList.filter((t) => t.dateStr === dateStr).length,
      reviewingTodayCount: reviewingList.length,
      dailyBaselineMet:
        dailyRequiredCount > 0
          ? approvedList.length >= dailyRequiredCount
          : approvedList.length >= 1,
      mandatorySubmittedToday,
      ...(mcnMode && personaTask ? { personaTask: sanitizeMicroTaskForCreator(personaTask, db) } : {}),
      totalApprovedAllTime,
      materialPoolCount: poolStats.materialPoolCount,
      hasActiveUnpublishedPost: Boolean(poolStats.activeUnconsumedPost),
      activePostStatus: poolStats.activeUnconsumedPost?.publishStatus || null,
      canSwapTaskToday: creator?.lastTaskSwapDate !== dateStr,
      reviewSlaText: '工作日通常 1~2 小时内审完排稿',
      earnedTokensToday,
      tokenBalance: Number(creator.tokenBalance || 0),
      isFirstMandatory: Boolean(isOrgCreator && currentTask && Number(currentTask.seqNo) === 1),
      doneCounts: {
        reviewing: reviewingList.length,
        approved: approvedList.length,
        rejected: rejectedList.length,
        total: doneList.length,
      },
      counts: {
        reviewing: reviewingList.length,
        approved: approvedList.length,
        rejected: rejectedList.length,
        total: doneList.length,
      },
      currentTask: sanitizeMicroTaskForCreator(currentTask, db),
      doneTasks: sanitizedDoneTasks,
    },
  };
}

export async function getCreatorMicroTaskBundle(creator, org, db, preferredTaskId = '') {
  const { bundle } = await getCreatorMicroTaskBundleWithMeta(creator, org, db, preferredTaskId);
  return bundle;
}

export async function spawnOrAdvanceNextMicroTask(creator, org, db, excludeTaskId = '') {
  const { dateStr } = await ensureCreatorDailyData(creator, org, db);
  const list = (db.microTasks || [])
    .filter((t) => t.creatorId === creator.id && t.dateStr === dateStr)
    .sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0));

  // Strictly advance to the earliest pending task by seqNo
  const earliestPending = list.find((t) => t.id !== excludeTaskId && t.status === 'pending');
  if (earliestPending) return earliestPending;

  const anyRejected = list.find((t) => t.id !== excludeTaskId && t.status === 'rejected');
  if (anyRejected) return anyRejected;

  const maxSeq = list.reduce((m, t) => Math.max(m, Number(t.seqNo || 0)), 0);
  const nextTask = buildMicroTaskFromBlueprint({
    creator,
    org,
    dateStr,
    seqNo: maxSeq + 1,
    blueprintIndex: maxSeq,
  });
  db.microTasks.push(nextTask);
  return nextTask;
}

export async function generateAiDraftXhsPostFromApproved({
  creator,
  org,
  db,
  dateStr = getTodayDateStr(),
  forceRegenerate = false,
  justApprovedTask = null,
  sourceTask = null,
  createNewPost = false,
  llmRewriteFn = null,
}) {
  db.xhsPosts = db.xhsPosts || [];
  let approvedTasks = sourceTask
    ? [sourceTask]
    : (db.microTasks || []).filter(
        (t) =>
          t.creatorId === creator.id &&
          t.dateStr === dateStr &&
          (t.status === 'approved' || (justApprovedTask && t.id === justApprovedTask.id))
      );
  if (!sourceTask && approvedTasks.length === 0) {
    const stats = getCreatorMaterialPoolStats(creator.id, db);
    if (stats.unconsumedApprovedTasks.length > 0) {
      approvedTasks = [stats.unconsumedApprovedTasks[stats.unconsumedApprovedTasks.length - 1]];
    }
  }

  const approvedImages = [];
  const quotes = [];
  const briefTopics = [];
  const briefKeywords = [];
  const briefBenchmarks = [];
  for (const t of approvedTasks) {
    for (const u of t.submission?.imageUrls || []) {
      if (u && !approvedImages.includes(u)) approvedImages.push(u);
    }
    const q = String(t.submission?.inputText || t.submission?.asrTranscript || '').trim();
    if (q) quotes.push(q);
    const bl = t.briefLayers;
    if (bl && typeof bl === 'object') {
      if (bl.topic && !briefTopics.includes(String(bl.topic).trim())) {
        briefTopics.push(String(bl.topic).trim());
      }
      if (bl.targetStyleBlogger && !briefBenchmarks.includes(String(bl.targetStyleBlogger).trim())) {
        briefBenchmarks.push(String(bl.targetStyleBlogger).trim());
      }
      if (Array.isArray(bl.targetKeywords)) {
        for (const k of bl.targetKeywords) {
          const clean = String(k || '').replace(/^#/, '').trim();
          if (clean && !briefKeywords.includes(clean)) briefKeywords.push(clean);
        }
      }
    }
  }

  const existing = createNewPost
    ? null
    : db.xhsPosts.find(
        (p) =>
          p.creatorId === creator.id &&
          p.dateStr === dateStr &&
          p.publishStatus !== 'monitored_published'
      ) || null;
  const isConfirmedOrLive =
    existing &&
    (existing.publishStatus === 'claimed' ||
      existing.publishStatus === 'monitored_published' ||
      (existing.publishStatus === 'ready' && Boolean(existing.confirmedAt)));
  if (isConfirmedOrLive && !forceRegenerate) {
    const mergedCandidates = [...(existing.candidateAssets || [])];
    for (const u of approvedImages) {
      if (u && !mergedCandidates.includes(u)) mergedCandidates.push(u);
    }
    existing.candidateAssets = mergedCandidates.slice(0, 12);
    return existing;
  }

  const kw = String(
    briefKeywords[0] ||
      briefTopics[0] ||
      creator?.onboardingProfile?.occupationDetail ||
      creator?.niche ||
      org?.seoKeywords?.[0] ||
      '真实日常'
  )
    .split(/[/、，,｜|·]/)[0]
    .replace(/^#/, '')
    .trim();
  const isSkincare = isSkincareCreator(kw, creator, org);
  const kw2 = String(briefKeywords[1] || org?.seoKeywords?.[1] || '真实实测')
    .replace(/^#/, '')
    .trim();
  const sellPoint =
    org?.coreSellingPoints?.[0] ||
    (isSkincare ? '肤感自然清爽、日常不折腾' : '真实一线经验、省心不踩雷');
  const persona = String(creator?.personaNotes || '').trim();
  const lastFeedback = String(creator?.opsFeedbackNotes?.[0]?.note || '').trim();
  const leadQuote = quotes[0] || '';
  const title = buildCleanXhsTitle({ leadQuote, kw, isSkincare });

  let body = isSkincare
    ? [
        leadQuote
          ? `刚拍完手头这组日常图，趁热说一句最直观的大实话：\n「${leadQuote}」`
          : `最近被问得最多的就是 ${kw} 到底怎么避坑，今天把我自己这周的真实用法整理成省流版：`,
        ``,
        `1）先做减法别乱叠：${persona ? `按我平时「${persona.slice(0, 26)}」的习惯，` : ''}把花里胡哨的步骤停掉，只留最稳的核心 2 步；`,
        `2）看重真实体验：手头这套重点主打「${sellPoint}」，日常用下来省心不踩雷；`,
        lastFeedback
          ? `3）重点细节补充：结合近期粉丝反馈，这次特别留意了「${lastFeedback.slice(0, 32)}」，细节都放在图 2~图 4 里了。`
          : `3）丑话说在前头：如果你偏好很浓的香味或者厚重封闭感，这套可能会偏清淡，建议先局部试试再决定。`,
        ``,
        `大家平时在 ${kw} 上最踩坑的是哪一步？评论区说说，我抽空挨个回～`,
      ].join('\n')
    : [
        leadQuote
          ? `刚拍完这组真实实拍，趁热跟大家说句一线大实话：\n「${leadQuote}」`
          : `最近被问得最多的就是「${kw}」怎么选才不踩坑，今天整理一版省流干货：`,
        ``,
        `1）把核心细节说透：${persona ? `按我平时「${persona.slice(0, 26)}」的习惯，` : ''}不讲虚头巴脑的宣传词，只挑最影响体验的关键点；`,
        `2）真实实测结论：重点看重「${sellPoint && !/护肤|肤感/.test(sellPoint) ? sellPoint : '实用省心、真实不翻车'}」，具体细节都排在后面几张图里了；`,
        lastFeedback
          ? `3）复盘补充重点：结合近期大家常问的问题，这次特别补充了「${lastFeedback.slice(0, 32)}」。`
          : `3）丑话说在前头：每个人的预算和使用场景不同，建议结合自己需求按需参考，别盲目跟风。`,
        ``,
        `大家平时在「${kw}」上最头疼的是哪一步？评论区说说，我抽空挨个回～`,
      ].join('\n');

  if (typeof llmRewriteFn === 'function') {
    try {
      const briefHintLines = [
        briefTopics[0] ? `任务核心选题：${briefTopics[0]}` : '',
        briefBenchmarks[0] ? `参考表达风格对标：${briefBenchmarks[0]}` : '',
        briefKeywords.length > 0 ? `尽量自然命中的关键词：${briefKeywords.slice(0, 6).join('、')}` : '',
      ].filter(Boolean);
      const llmDraft = await llmRewriteFn(
        `博主：${creator.name}（赛道：${kw}${persona ? `；人设备注：${persona}` : ''}）\n${briefHintLines.length ? `${briefHintLines.join('\n')}\n` : ''}今日真实素材口述：${quotes.join('；') || '日常实拍'}\n${lastFeedback ? `运营复盘要求：${lastFeedback}\n` : ''}请改写成一篇 160~260 字小红书活人口语正文，短句换行、无广告腔，结尾带互动提问。`
      );
      if (llmDraft) body = llmDraft;
    } catch {
      // fallback to deterministic draft
    }
  }

  const tagSeeds = [
    ...briefKeywords.slice(0, 4),
    kw,
    kw2,
    '真实实测',
    '日常记录',
  ];
  const tags = [];
  for (const seed of tagSeeds) {
    const clean = sliceChars(String(seed || '').replace(/^#/, '').trim(), 0, 10);
    if (!clean) continue;
    const tag = `#${clean}`;
    if (!tags.includes(tag)) tags.push(tag);
    if (tags.length >= 6) break;
  }
  const coverHeadline = buildCleanCoverHeadline({ leadQuote, kw, isSkincare });
  const postId = existing?.id || makeId('xhs');

  // Keep clean original photos in slot 1 by default (no forced text overlay unless zero photos or operator enables rerenderCover)
  const dedupedImages = [];
  for (const u of approvedImages) {
    if (u && !dedupedImages.includes(u)) dedupedImages.push(u);
  }
  const rawCoverImageUrl = approvedImages[0] || existing?.rawCoverImageUrl || '';

  let coverUrl = dedupedImages[0] || '';
  if (dedupedImages.length === 0) {
    try {
      const poster = await renderServerPoster({
        taskId: postId,
        photoFilePath: null,
        headline: coverHeadline,
        subline: `${sliceChars(kw, 0, 12)} · 实拍记录`,
        authorHandle: creator.xhsHandle,
        theme: 'rose',
        totalSlides: 4,
        slideIndex: 1,
      });
      coverUrl = poster.url;
      dedupedImages.push(poster.url);
    } catch (err) {
      console.warn('[generateAiDraftXhsPostFromApproved] cover render skipped:', err?.message);
    }
  }

  if (dedupedImages.length < 4) {
    const startSlot = dedupedImages.length + 1;
    const slides = await generateDefaultSlideSet({
      postId,
      kw,
      sellPoint,
      creator,
      org,
      quotes,
      coverUrl: dedupedImages[0] || '',
      coverHeadline,
      title,
      body,
      tags,
      startSlotIndex: startSlot,
      totalSlides: 4,
    });
    for (const u of slides.fillerUrls || []) {
      if (u && !dedupedImages.includes(u)) dedupedImages.push(u);
      if (dedupedImages.length >= 4) break;
    }
  }

  const now = getBeijingNow().label;
  // Re-check latest post in db after async poster rendering to avoid duplicate inserts
  const latestExisting = createNewPost
    ? db.xhsPosts.find((p) => p.id === postId) || null
    : db.xhsPosts.find((p) => p.id === postId) ||
      db.xhsPosts.find(
        (p) =>
          p.creatorId === creator.id &&
          p.dateStr === dateStr &&
          p.publishStatus !== 'monitored_published'
      ) ||
      existing;
  const resolvedPostId = latestExisting?.id || postId;
  const nextStatus = creator?.autoReleaseXhsPost ? 'ready' : 'pending_confirm';
  const post = {
    ...(latestExisting || {}),
    id: resolvedPostId,
    creatorId: creator.id,
    dateStr,
    postMode: 'ready_post',
    writingGuide: '',
    headlineNotice: '今天为你准备好的小红书笔记',
    title,
    alternativeTitles: [title],
    coverHeadline,
    body,
    tags,
    coverUrl: dedupedImages[0] || coverUrl,
    rawCoverImageUrl,
    imageUrls: dedupedImages.slice(0, 6),
    candidateAssets: approvedImages,
    sourceTaskIds: approvedTasks.map((t) => t.id),
    _slidesGenerated: true,
    publishStatus: nextStatus,
    aiGeneratedAt: now,
    updatedAt: now,
  };
  applyForbiddenWordReplacementsToPost(post, { db, org, adBrief: post.adBriefSnapshot || null });

  const idx = createNewPost
    ? db.xhsPosts.findIndex((p) => p.id === resolvedPostId)
    : db.xhsPosts.findIndex(
        (p) =>
          p.id === resolvedPostId ||
          (p.creatorId === creator.id &&
            p.dateStr === dateStr &&
            p.publishStatus !== 'monitored_published')
      );
  if (idx >= 0) {
    db.xhsPosts[idx] = post;
  } else {
    db.xhsPosts.unshift(post);
  }
  return post;
}

/**
 * 素材弹药库出队引擎（v2.4.0 核心规则：不发不新造、多做多储备）：
 * 1) 若博主当前已有未发布核销的笔记（pending_confirm / ready / claimed），绝不覆盖旧笔记，也不消耗新素材；
 * 2) 仅当无未用笔记且素材库有余量时，弹出最早 1 份未消耗过审任务生成 1 篇新草稿并打上 consumedByPostId。
 */
export async function maybeGenerateNextPostFromMaterialPool({
  creator,
  org,
  db,
  llmRewriteFn = null,
}) {
  syncMaterialPoolState(db);
  const stats = getCreatorMaterialPoolStats(creator.id, db);
  if (stats.activeUnconsumedPost) {
    return {
      generated: false,
      post: stats.activeUnconsumedPost,
      materialPoolCount: stats.materialPoolCount,
    };
  }
  const nextTask = stats.unconsumedApprovedTasks[0] || null;
  if (!nextTask) {
    return {
      generated: false,
      post: null,
      materialPoolCount: 0,
    };
  }
  const post = await generateAiDraftXhsPostFromApproved({
    creator,
    org,
    db,
    dateStr: getTodayDateStr(),
    forceRegenerate: true,
    sourceTask: nextTask,
    createNewPost: true,
    llmRewriteFn,
  });
  nextTask.consumedByPostId = post.id;
  post.sourceTaskIds = [nextTask.id];
  const updatedStats = getCreatorMaterialPoolStats(creator.id, db);
  return {
    generated: true,
    post,
    consumedTaskId: nextTask.id,
    materialPoolCount: updatedStats.materialPoolCount,
  };
}

function canUseLlmConfig(llmConfig) {
  return Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
}

function sanitizeStyleCandidatesPlan(rawList, { creator, org, db, topic = null, post = null }) {
  const arr = Array.isArray(rawList) ? rawList : [];
  if (arr.length === 0) {
    return buildIndustrialCandidatePlan({ creator, org, db, topic, post });
  }
  const allowedKinds = new Set(['self_style', 'benchmark_style', 'ai_fusion', 'reference_note_style']);
  const clean = arr
    .filter((item) => item && typeof item === 'object' && item.id && item.label)
    .slice(0, 4)
    .map((item) => ({
      id: String(item.id).trim(),
      kind: allowedKinds.has(item.kind) ? item.kind : 'self_style',
      label: sliceChars(String(item.label).trim(), 0, 28),
      targetName: String(item.targetName || creator?.name || '博主').trim(),
      ...(item.targetXhsId ? { targetXhsId: String(item.targetXhsId).trim() } : {}),
      ...(item.geneCardId ? { geneCardId: String(item.geneCardId).trim() } : {}),
      enabled: item.kind === 'self_style' ? true : item.enabled !== false,
      lockedRequired: item.kind === 'self_style' || Boolean(item.lockedRequired),
      knowledgeHit: Boolean(item.knowledgeHit),
      sourceLabel: String(item.sourceLabel || '使用博主档案摘要').trim(),
      styleSummary: sliceChars(String(item.styleSummary || '').trim(), 0, 200),
      ...(item.referenceNoteSnapshot ? { referenceNoteSnapshot: item.referenceNoteSnapshot } : {}),
    }));
  if (!clean.some((c) => c.kind === 'self_style')) {
    const fallbackSelf = buildIndustrialCandidatePlan({ creator, org, db, topic, post })[0];
    if (fallbackSelf) clean.unshift(fallbackSelf);
  }
  return clean.slice(0, 4);
}

function buildRuleStyleCandidateDraft({
  planItem,
  knowledgeProfile,
  post,
  topic,
  task,
  creator,
  contentFormat,
  targetKeywords,
  submissionText,
  imageUrls,
  isAd,
  adBrief,
  now,
}) {
  const isBench = planItem.kind === 'benchmark_style';
  const topicLead = sliceChars(
    String(topic?.title || task?.title || post?.title || '日常实测').trim(),
    0,
    14
  );
  const kwTags = targetKeywords
    .slice(0, 5)
    .map((k) => `#${String(k).replace(/^#/, '').trim()}`)
    .filter((t) => t.length > 1);
  const baseTags =
    kwTags.length > 0
      ? kwTags
      : (Array.isArray(post?.tags) && post.tags.length > 0 ? post.tags : ['#真实分享', '#日常记录']);

  const snippet = submissionText
    ? sliceChars(submissionText.replace(/\s+/g, ' ').trim(), 0, 110)
    : `结合这次「${topicLead}」的真实实拍体验，把最有用的细节整理给大家。`;
  const adLine =
    isAd && adBrief?.productName
      ? `\n\n这次用到的是「${adBrief.productName}」${
          adBrief?.sellingPoints?.[0] ? `，最直观的感受就是：${adBrief.sellingPoints[0]}` : ''
        }。`
      : '';

  const title = clampXhsTitle(
    isBench
      ? `${sliceChars(topicLead, 0, 10)}？看这篇就够了`
      : `${sliceChars(topic?.suggestedTitleHook || topicLead, 0, 18)}`,
    20
  );
  const coverHeadline = isBench
    ? `${sliceChars(planItem.targetName, 0, 6)}风拆解 / ${sliceChars(topicLead, 0, 9)}`
    : `${sliceChars(topicLead, 0, 9)} / 真实体验总结`;
  const body = isBench
    ? `参考「${planItem.targetName}」的直白拆解节奏，先说结论👇\n\n${snippet}${adLine}\n\n1️⃣ 先看核心场景：不要盲目跟风，先对照自己的真实需求\n2️⃣ 实拍重点：细节都在图里，新手照着顺序做最省心\n3️⃣ 避坑提醒：少走弯路就是省钱，有任何疑问评论区告诉我～`
    : `记录一下这次「${topicLead}」的真实感受：\n\n${snippet}${adLine}\n\n整理成可以直接照做的 3 点：\n- 先把基础步骤做顺，再考虑叠加\n- 感受因人而异，图里都是本次真实实拍\n- 姐妹们如果也有同款纠结，欢迎评论区一起聊～`;

  const videoScript =
    contentFormat === 'video_script'
      ? {
          hook3s: isBench
            ? `先说结论！按「${planItem.targetName}」的节奏带你 3 秒看懂「${topicLead}」。`
            : `今天用大白话聊聊我这次做「${topicLead}」的真实体验。`,
          segments: [
            { durationSec: 10, spokenText: snippet, visualTip: '自然光实拍主画面' },
            {
              durationSec: 12,
              spokenText: isAd && adBrief?.sellingPoints?.[0] ? adBrief.sellingPoints[0] : '把最容易踩坑的地方直接避开',
              visualTip: '重点字幕强调',
            },
          ],
          endingCta: '评论区说说你最关心哪一点～',
        }
      : null;

  return {
    id: makeId('cand'),
    styleId: planItem.id,
    kind: planItem.kind,
    styleLabel: planItem.label,
    targetName: planItem.targetName,
    knowledgeHit: Boolean(knowledgeProfile.hitKnowledgeBase),
    sourceLabel: knowledgeProfile.sourceLabel,
    title,
    coverHeadline,
    body,
    tags: baseTags,
    imageUrls: [...imageUrls],
    ...(videoScript ? { videoScript } : {}),
    generatedBy: 'rule_fallback',
    llmProvider: 'rule_fallback',
    generatedAt: now,
  };
}

export async function generateStyleCandidatesForPost({
  post,
  topic = null,
  task = null,
  creator,
  org = null,
  db,
  llmConfig = null,
  useLlm = true,
  allowAiImageFallback = false,
}) {
  if (!post || !creator) return [];
  const explicitPlan =
    post?.contentPlan?.styleCandidatesPlan || task?.orchestration?.styleCandidatesPlan || null;
  return runIndustrialCandidateHarness({
    post,
    topic,
    task,
    creator,
    org,
    db,
    llmConfig,
    useLlm,
    allowAiImageFallback,
    explicitPlan,
  });
}

async function _legacyUnusedGenerateStyleCandidatesForPost({
  post,
  topic = null,
  task = null,
  creator,
  org = null,
  db,
  llmConfig = null,
  useLlm = true,
}) {
  if (!post || !creator) return [];
  const now = getBeijingNow().label;
  const resolvedTopic =
    topic ||
    (post?.topicId ? (db.contentTopics || []).find((t) => t.id === post.topicId) : null) ||
    (task?.topicId ? (db.contentTopics || []).find((t) => t.id === task.topicId) : null) ||
    null;
  const contentFormat =
    (post?.contentFormat || 'image_post') === 'video_script' ? 'video_script' : 'image_post';
  const isAd = Boolean(post?.isAd || resolvedTopic?.isAd || task?.isAd);
  const adBrief = post?.adBriefSnapshot || resolvedTopic?.adBrief || null;
  const submissionText = String(
    task?.submission?.inputText || task?.submission?.asrTranscript || ''
  ).trim();
  const submissionImages = Array.isArray(task?.submission?.imageUrls)
    ? task.submission.imageUrls.filter(Boolean)
    : Array.isArray(post?.imageUrls)
      ? post.imageUrls.filter(Boolean)
      : [];
  const outlinePoints = Array.isArray(post?.contentPlan?.outlinePoints)
    ? post.contentPlan.outlinePoints
    : [];
  const targetKeywords = [
    ...new Set([
      ...(Array.isArray(adBrief?.mustIncludeKeywords) ? adBrief.mustIncludeKeywords : []),
      ...(Array.isArray(post?.contentPlan?.targetKeywords) ? post.contentPlan.targetKeywords : []),
      ...(Array.isArray(creator?.defaultKeywords) ? creator.defaultKeywords : []),
    ]),
  ]
    .map((k) => String(k || '').replace(/^#/, '').trim())
    .filter(Boolean)
    .slice(0, 8);

  const rawPlan = sanitizeStyleCandidatesPlan(
    post?.contentPlan?.styleCandidatesPlan || task?.orchestration?.styleCandidatesPlan,
    { creator, org, db }
  );
  const activePlan = rawPlan.filter((p) => p.enabled !== false).slice(0, 4);
  if (activePlan.length === 0) {
    activePlan.push(rawPlan[0]);
  }

  const effectiveLlm = useLlm && canUseLlmConfig(llmConfig);
  const { entry: ctxEntry } = effectiveLlm
    ? await getOrBuildCreatorContextCache({ creator, org, db })
    : { entry: null };

  const candidates = await Promise.all(
    activePlan.map(async (planItem) => {
      const knowledgeProfile = resolveStyleKnowledgeProfile({
        name: planItem.kind === 'self_style' ? creator.name : planItem.targetName,
        xhsId: planItem.targetXhsId || '',
        fallbackStyleNote: planItem.styleSummary || creator.personaNotes || '',
        creatorContextText:
          planItem.kind === 'self_style'
            ? db?.creatorContextCaches?.[creator.id]?.compactContextText || ''
            : '',
      });
      const fallbackCand = buildRuleStyleCandidateDraft({
        planItem,
        knowledgeProfile,
        post,
        topic: resolvedTopic,
        task,
        creator,
        contentFormat,
        targetKeywords,
        submissionText,
        imageUrls: submissionImages,
        isAd,
        adBrief,
        now,
      });

      if (!effectiveLlm) return fallbackCand;

      try {
        const promptBody = [
          `【目标风格】${planItem.label}（${knowledgeProfile.sourceLabel}）`,
          `【风格知识库铁律摘要】\n${knowledgeProfile.stylePromptDigest}`,
          `【选题与内容蓝图】主题：${resolvedTopic?.title || task?.title || post?.title}｜切口：${
            post?.contentPlan?.angle || resolvedTopic?.summary || ''
          }｜要点：${outlinePoints.join('；') || '按真实经验展开'}`,
          `【博主实拍素材口述】${submissionText || '（按主题与要点自然展开）'}`,
          `【已上传实拍图数】${submissionImages.length} 张`,
          `【商单要求】${
            isAd && adBrief
              ? `品牌=${adBrief.brandName}｜产品=${adBrief.productName}｜卖点=${(
                  adBrief.sellingPoints || []
                ).join('、')}｜必带词=${(adBrief.mustIncludeKeywords || []).join('、')}｜禁词=${(
                  adBrief.forbiddenWords || []
                ).join('、')}`
              : '非商单'
          }`,
          `【目标关键词】${targetKeywords.join('、') || '无'}`,
        ].join('\n');

        const sysPrompt =
          contentFormat === 'video_script'
            ? '你是小红书资深编导。请严格按照「风格知识库铁律摘要」的口吻、标题公式与禁用词规则，生成 1 份可直接拍的口播脚本候选。标题<=20字，严禁出现商单禁词。只输出合法 JSON：{"title":"<=20字","coverHeadline":"封面大字","body":"视频配文(60-120字)","tags":["#标签1","#标签2"],"videoScript":{"hook3s":"黄金3秒开场","segments":[{"durationSec":12,"spokenText":"口语逐字词","visualTip":"镜头建议"}],"endingCta":"结尾互动"}}'
            : '你是小红书资深风格主笔。请严格按照「风格知识库铁律摘要」的口吻、标点节奏、标题公式与禁用营销词规则，生成 1 篇去 AI 味、可直接发布小红书的图文笔记候选。标题<=20字，正文180-320字短句换行，严禁出现商单禁词。只输出合法 JSON：{"title":"<=20字","coverHeadline":"封面大字(用/分行)","body":"小红书正文","tags":["#标签1","#标签2","#标签3"]}';

        const meta = await callChatCompletionWithMeta(llmConfig, {
          systemPrompt: sysPrompt,
          stableContextBlock: ctxEntry?.stableContextBlock || '',
          userPrompt: promptBody,
          temperature: planItem.kind === 'benchmark_style' ? 0.6 : 0.45,
          timeoutMs: 90_000,
          primaryTimeoutMs: 55_000,
          fallbackTimeoutMs: 35_000,
          fastFallbackTimeoutMs: 25_000,
          reasoningEffort: 'low',
          responseFormatJson: true,
        });
        const parsed = meta?.content ? extractJsonObject(meta.content) : null;
        if (!parsed || !String(parsed.body || '').trim()) {
          return fallbackCand;
        }
        const parsedTags = Array.isArray(parsed.tags)
          ? parsed.tags
              .map((t) => {
                const s = String(t || '').trim();
                if (!s) return '';
                return s.startsWith('#') ? s : `#${s}`;
              })
              .filter(Boolean)
              .slice(0, 8)
          : fallbackCand.tags;

        return {
          ...fallbackCand,
          title: clampXhsTitle(String(parsed.title || fallbackCand.title), 20),
          coverHeadline: String(parsed.coverHeadline || fallbackCand.coverHeadline).trim(),
          body: String(parsed.body || fallbackCand.body).trim(),
          tags: parsedTags.length > 0 ? parsedTags : fallbackCand.tags,
          ...(contentFormat === 'video_script' && parsed.videoScript
            ? { videoScript: parsed.videoScript }
            : {}),
          generatedBy: 'llm',
          llmProvider: meta.provider || 'deepseek',
          generatedAt: now,
        };
      } catch {
        return fallbackCand;
      }
    })
  );

  const sanitizedCandidates = candidates.map((cand) => {
    applyForbiddenWordReplacementsToPost(cand, { db, org, adBrief });
    return cand;
  });

  post.styleCandidates = sanitizedCandidates;
  const keepSelected = sanitizedCandidates.find(
    (c) => c.id === post.selectedCandidateId || c.styleId === post.selectedCandidateId
  );
  const winning = keepSelected || sanitizedCandidates[0];
  if (winning) {
    post.selectedCandidateId = winning.id;
    post.title = clampXhsTitle(winning.title, 20);
    post.coverHeadline = winning.coverHeadline;
    post.body = winning.body;
    post.tags = winning.tags;
    if (winning.videoScript) post.videoScript = winning.videoScript;
    if (Array.isArray(winning.complianceReplacements) && winning.complianceReplacements.length > 0) {
      post.complianceReplacements = [...winning.complianceReplacements];
    }
  }
  post.candidateGenerationStatus = 'ready';
  post.candidateGenerationError = '';
  post.updatedAt = now;
  return sanitizedCandidates;
}

export async function runAiPreReviewForTask({
  task,
  creator,
  org = null,
  db,
  saveDb = null,
}) {
  if (!task || !task.submission) return null;
  const now = getBeijingNow().label;
  const sub = task.submission;
  const imgs = Array.isArray(sub.imageUrls) ? sub.imageUrls.filter(Boolean) : [];
  const textVal = String(sub.inputText || '').trim();
  const asrVal = String(sub.asrTranscript || '').trim();
  const combinedText = [textVal, asrVal && asrVal !== textVal ? `语音转写：${asrVal}` : '']
    .filter(Boolean)
    .join('\n');
  const reqImage = Boolean(task.requirements?.requireImage);
  const minImg = reqImage ? Math.max(1, Number(task.requirements?.minImages || 1)) : 0;
  const reqText = Boolean(task.requirements?.requireTextOrVoice);
  const spec = checkTextSpecificity(combinedText);
  const submissionAt = String(sub.submittedAt || now);

  const taskCriteria = Array.isArray(task.orchestration?.acceptanceCriteria)
    ? task.orchestration.acceptanceCriteria.filter((c) => c && (c.title || c.requirement))
    : [];

  const requirePhotoCheck = Boolean(reqImage && minImg > 0);
  const imgPassed = !requirePhotoCheck || imgs.length >= minImg;
  const untranscribedAudioOnly = Boolean(reqText && sub.audioUrl && !asrVal && combinedText.length < 6);
  const textPassed = !reqText || Boolean(sub.audioUrl) || (combinedText.length >= 6 && !spec.lowDetail);

  const topic = task.topicId ? (db.contentTopics || []).find((t) => t.id === task.topicId) : null;
  const forbiddenWords = Array.isArray(topic?.adBrief?.forbiddenWords)
    ? topic.adBrief.forbiddenWords.filter(Boolean)
    : [];
  const hitForbidden = forbiddenWords.filter((w) => combinedText.includes(w));
  const compliancePassed = hitForbidden.length === 0;

  const baseChecklist = [
    ...(requirePhotoCheck
      ? [
          {
            item: '关键实拍图数量',
            passed: imgPassed,
            note: imgPassed
              ? `已传 ${imgs.length} 张（要求 ≥ ${minImg} 张；画面是否达标请人工一眼核验）`
              : `仅传 ${imgs.length} 张，低于要求的 ${minImg} 张`,
          },
        ]
      : [
          {
            item: '配图要求',
            passed: true,
            note: imgs.length > 0 ? `本任务无强制配图要求（博主已附 ${imgs.length} 张）` : '本任务无强制配图要求',
          },
        ]),
    {
      item: '真实体验与核心信息（文字/语音等价）',
      passed: untranscribedAudioOnly ? true : textPassed,
      note: untranscribedAudioOnly
        ? '已附原声语音（暂未获取转写文本），请人工 1.0x 试听原声核验'
        : textPassed
          ? sub.audioUrl
            ? `已附语音${asrVal ? `并转写 ${asrVal.length} 字` : ''}（文字与语音等价）`
            : `已提供文字体验（${combinedText.length} 字；不因未录语音扣分，忽略错别字）`
          : spec.reason || '缺少关键真实体验描述或内容过短',
    },
    {
      item: '商单禁词合规',
      passed: compliancePassed,
      note: compliancePassed
        ? forbiddenWords.length > 0
          ? '未命中商单禁词'
          : '基础合规通过'
        : `命中商单禁词：${hitForbidden.join('、')}`,
    },
  ];

  const rulePassed = imgPassed && textPassed && compliancePassed;
  const rawRuleScore = (imgPassed ? 35 : 10) + (textPassed ? 45 : 12) + (compliancePassed ? 16 : 0);
  const ruleScore = Math.max(
    20,
    Math.min(untranscribedAudioOnly ? 72 : 96, untranscribedAudioOnly ? Math.min(rawRuleScore, 72) : rawRuleScore)
  );
  const ruleOpinion = rulePassed
    ? untranscribedAudioOnly
      ? '博主已提交原声语音但暂无转写文本，请人工 1.0x 试听原声后再决定通过或打回。'
      : requirePhotoCheck
        ? '核心素材齐全，真实感受已给出，请人工一眼复核实拍画面后通过。'
        : '文字/语音核心内容已交齐，请人工核验后通过。'
    : !imgPassed
      ? `还差 ${Math.max(1, minImg - imgs.length)} 张清晰实拍图，补齐后再提交即可。`
      : !compliancePassed
        ? `提交内容命中商单禁词「${hitForbidden.join('、')}」，请删改后重新提交。`
        : '还缺少具体的使用感受或核心对比细节（打字或语音任意一种方式补两句即可）。';

  let preReview = {
    status: 'ready',
    suggestedDecision: rulePassed ? 'approve' : 'reject',
    score: ruleScore,
    summary: rulePassed
      ? untranscribedAudioOnly
        ? '已附原声语音（待人工 1.0x 试听核验）'
        : requirePhotoCheck
          ? 'AI 预审判定关键素材齐全，请人工一眼复核画面'
          : 'AI 预审判定核心内容齐全，请人工核验'
      : 'AI 预审发现缺失关键素材，建议人工核查',
    opinion: ruleOpinion,
    checklist: baseChecklist,
    visionReserved: true,
    usedLlm: false,
    llmProvider: 'rule_fallback',
    submissionAt,
    generatedAt: now,
  };

  if (canUseLlmConfig(db?.llmConfig) && !untranscribedAudioOnly) {
    try {
      const { entry: ctxEntry } = await getOrBuildCreatorContextCache({ creator, org, db });
      const criteriaText = taskCriteria.length > 0
        ? taskCriteria
            .map(
              (c, idx) =>
                `${idx + 1}. [${c.category === 'image' ? '实拍图-人工核验画面' : c.category === 'compliance' ? '合规' : '核心感受-文字或语音等价'}] ${c.title}：${c.requirement}`
            )
            .join('\n')
        : [
            reqImage ? `1. 关键实拍图：上传至少 ${minImg} 张清晰实拍图（仅核验张数，画面交由人工复核）` : '',
            reqText ? `2. 真实使用感受：用文字或语音任意一种方式讲清真实感受与关键信息` : '',
            forbiddenWords.length > 0 ? `3. 商单合规：不能命中禁词「${forbiddenWords.join('、')}」` : '',
          ]
            .filter(Boolean)
            .join('\n');
      const reviewEvoOverlay = buildEvolutionPromptOverlay({
        stage: 'task_review',
        orgId: org?.id || creator?.orgId || '',
        creatorId: creator?.id || '',
        db,
        topicTitle: task?.title || '',
      });
      const sysPrompt = [
        '你是务实、抓重点的小红书内容素材质检预审员。',
        '必须严格遵守以下评审铁律：',
        '1. 只对照「任务达标标准」判断博主有没有把最关键的核心素材交齐；',
        '2. 严禁纠结错别字、语法、标点、语序或口语碎片——后续成稿阶段 AI 会统一润色美化，绝对不能因错别字、表达不工整或没按步骤分段而打回或扣分；',
        '3. 文字和语音完全等价！没有录语音原声绝对不是打回或扣分理由，只要博主用打字或语音任一方式提供了真实感受即算通过；',
        '4. 图片视觉识别尚未接入：对图片类达标标准，只要上传张数 ≥ 要求张数就必须判 passed=true，并在 note 注明「已传 X 张，画面细节请人工一眼核验」，严禁臆测图片不合格；',
        '5. 只有当确实少了必备图片张数、完全没给出关键真实感受/核心信息、或命中商单禁词时，才给 suggestedDecision="reject"，并在 opinion 里直白说明缺哪一项关键素材（<=70字）。',
        '只输出合法 JSON：{"suggestedDecision":"approve或reject","score":0到100整数,"summary":"1句话总结","opinion":"预审意见(<=70字)","checklist":[{"item":"达标标准短名","passed":true,"note":"说明"}]}',
        reviewEvoOverlay.promptBlock || '',
      ]
        .filter(Boolean)
        .join('\n');
      const userPrompt = [
        `任务标题：${task.title}`,
        `任务指引：${task.instruction}`,
        `【任务达标标准（唯一评审依据）】\n${criteriaText || '实拍图齐全且包含真实使用感受'}`,
        `硬性要求：实拍图≥${minImg}张；文字/语音=${reqText ? '二选一必填（等价）' : '选填'}`,
        forbiddenWords.length > 0 ? `商单禁词：${forbiddenWords.join('、')}` : '',
        `博主提交：图片 ${imgs.length} 张；语音=${sub.audioUrl ? '有' : '无（不作为扣分项）'}；文字/转写=「${combinedText || '无'}」`,
      ]
        .filter(Boolean)
        .join('\n');

      const meta = await callChatCompletionWithMeta(db.llmConfig, {
        systemPrompt: sysPrompt,
        stableContextBlock: ctxEntry?.stableContextBlock || '',
        userPrompt,
        temperature: 0.15,
        timeoutMs: 65_000,
        primaryTimeoutMs: 35_000,
        fallbackTimeoutMs: 25_000,
        fastFallbackTimeoutMs: 18_000,
        reasoningEffort: 'low',
        responseFormatJson: true,
      });
      const parsed = meta?.content ? extractJsonObject(meta.content) : null;
      if (parsed && (parsed.suggestedDecision === 'approve' || parsed.suggestedDecision === 'reject')) {
        let llmDecision = !imgPassed || !compliancePassed ? 'reject' : parsed.suggestedDecision;
        let llmOpinion = sliceChars(String(parsed.opinion || preReview.opinion).trim(), 0, 120);
        // Guardrail: never allow rejecting solely for missing voice audio or typos when core materials exist
        if (
          llmDecision === 'reject' &&
          imgPassed &&
          compliancePassed &&
          textPassed &&
          /(?:没有|未|缺(?:少|乏)?)(?:录|上传|提供|附)?(?:原声|录音|语音)|错别字|语句不通|排版|没按步骤|未按步骤/.test(
            llmOpinion
          ) &&
          !/(?:未|没|缺(?:少|乏)?)(?:描述|提及|写|说|对比).{0,10}(?:感受|体验|肤感|质地|效果|差异|成分|场景)/.test(
            llmOpinion
          )
        ) {
          llmDecision = 'approve';
          llmOpinion = '关键实拍图数量与真实体验已交齐，错别字与口语将在成稿阶段润色，建议人工核验画面后通过。';
        }
        const parsedChecklist = Array.isArray(parsed.checklist)
          ? parsed.checklist
              .filter((c) => c && c.item)
              .slice(0, 5)
              .map((c) => ({
                item: String(c.item).trim(),
                passed: Boolean(c.passed),
                note: String(c.note || '').trim(),
              }))
          : baseChecklist;
        preReview = {
          status: 'ready',
          suggestedDecision: llmDecision,
          score: Number.isFinite(Number(parsed.score))
            ? Math.max(0, Math.min(100, Math.round(Number(parsed.score))))
            : llmDecision === 'approve'
              ? Math.max(ruleScore, 78)
              : ruleScore,
          summary: String(parsed.summary || preReview.summary).trim(),
          opinion: llmOpinion,
          checklist: parsedChecklist.length > 0 ? parsedChecklist : baseChecklist,
          visionReserved: true,
          usedLlm: true,
          llmProvider: meta.provider || 'deepseek',
          submissionAt,
          generatedAt: now,
        };
      }
    } catch {
      // keep rule pre-review fallback
    }
  }

  task.aiPreReview = preReview;
  if (typeof saveDb === 'function') {
    saveDb();
  }
  return preReview;
}

export function computeReviewConsistencyStats(
  db,
  { allowedOrgChecker = null, creatorId = '', orgId = '' } = {}
) {
  const logs = Array.isArray(db?.reviewConsistencyLogs) ? db.reviewConsistencyLogs : [];
  const filtered = logs.filter((item) => {
    if (!item) return false;
    const itemOrgId = item.orgId || 'org-individual';
    if (typeof allowedOrgChecker === 'function' && !allowedOrgChecker(itemOrgId)) return false;
    if (creatorId && item.creatorId !== creatorId) return false;
    if (orgId && itemOrgId !== orgId) return false;
    return true;
  });
  const total = filtered.length;
  const agreed = filtered.filter((l) => Boolean(l.decisionAgreed)).length;
  const recent = filtered.slice(-30);
  const recentTotal = recent.length;
  const recentAgreed = recent.filter((l) => Boolean(l.decisionAgreed)).length;
  const opinionEditedCount = filtered.filter((l) => Boolean(l.opinionEdited)).length;
  return {
    total,
    agreed,
    agreementRate: total > 0 ? Math.round((agreed / total) * 100) : 0,
    recentTotal,
    recentAgreed,
    recentAgreementRate: recentTotal > 0 ? Math.round((recentAgreed / recentTotal) * 100) : 0,
    opinionEditedCount,
  };
}

export async function grantMicroTaskReward({ task, creator, db, saveDb = null }) {
  const now = getBeijingNow().label;
  if (task.rewardGranted) {
    return Number(task.rewardTokens || 0);
  }
  const reward = Number(task.rewardTokens || 30);
  task.rewardGranted = true;
  creator.tokenBalance = Number(creator.tokenBalance || 0) + reward;
  creator.tokenLedger = creator.tokenLedger || [];
  creator.tokenLedger.unshift({
    id: makeId('tl'),
    time: now,
    delta: reward,
    reason: `完成任务「${sliceChars(task.title, 0, 20)}」`,
    pool: 'personal',
  });
  creator.tokenLedger = creator.tokenLedger.slice(0, 50);

  creator.taskExecution = creator.taskExecution || {
    weeklyAssigned: 5,
    weeklyCompleted: 0,
    lastActive: now,
  };
  const alreadyApprovedToday = (db.microTasks || []).some(
    (t) =>
      t.id !== task.id &&
      t.creatorId === creator.id &&
      t.dateStr === task.dateStr &&
      t.status === 'approved'
  );
  if (!alreadyApprovedToday) {
    creator.taskExecution.weeklyCompleted += 1;
  }
  creator.taskExecution.lastActive = `${now}（任务审核通过）`;

  creator.weeklyWorkLogs = creator.weeklyWorkLogs || [];
  creator.weeklyWorkLogs.unshift({
    id: makeId('wl'),
    time: now,
    type: 'generate',
    summary: `完成任务《${task.title}》并审核通过`,
    impact: `+${reward} 积分`,
  });
  creator.weeklyWorkLogs = creator.weeklyWorkLogs.slice(0, 30);

  const snippet = String(task.submission?.inputText || task.submission?.asrTranscript || '').trim();
  if (snippet) {
    creator.memories = creator.memories || [];
    const memContent = `任务实感：${sliceChars(snippet, 0, 44)}`;
    if (!creator.memories.some((m) => m.content === memContent)) {
      creator.understandingScore = Math.min(99, Number(creator.understandingScore || 40) + 2);
      creator.memories.unshift({
        id: makeId('mem'),
        category: '真实经历',
        content: memContent,
        source: '每日微任务沉淀',
        learnedAt: now,
      });
      creator.memories = creator.memories.slice(0, 20);
    }
  }

  const org = creator.orgId ? (db.organizations || []).find((o) => o.id === creator.orgId) || null : null;
  if (task.taskKind === 'persona_discovery') {
    return reward;
  }
  if (task.plannedPostId || isMcnOrg(org) || org?.mcnFeatures?.instantDraftOnApprove) {
    const topic = task.topicId
      ? (db.contentTopics || []).find((t) => t.id === task.topicId) || null
      : null;
    let boundPost = task.plannedPostId
      ? (db.xhsPosts || []).find((p) => p.id === task.plannedPostId) || null
      : null;
    // Idempotency guard: if this task already generated this exact non-planned draft, skip duplicate call
    if (
      boundPost &&
      boundPost._draftGeneratedFromTaskId === task.id &&
      boundPost.publishStatus !== 'planned'
    ) {
      return { reward, generatedPost: boundPost };
    }
    const generatedPost = await generateTargetedPostDraft({
      post: boundPost,
      topic,
      task,
      creator,
      org,
      db,
      llmConfig: null, // fast instant draft first (<10ms); multi-candidate DeepSeek V4 Pro runs cleanly below
    });
    if (task.aiContentMaterial) {
      if (task.aiContentMaterial.status === 'ready' && task.aiContentMaterial.fullResearchText) {
        task.aiContentMaterial.status = 'approved';
      }
      generatedPost.aiContentMaterial = { ...task.aiContentMaterial };
    }
    const llmEnabled = canUseLlmConfig(db?.llmConfig);
    // Populate instant fallback style candidates immediately so UI always has 1..4 candidates right away
    await generateStyleCandidatesForPost({
      post: generatedPost,
      topic,
      task,
      creator,
      org,
      db,
      llmConfig: null,
      useLlm: false,
    });
    if (llmEnabled && typeof saveDb === 'function') {
      generatedPost.candidateGenerationStatus = 'generating';
      const bgPromise = (async () => {
        if (
          !generatedPost.aiContentMaterial ||
          !generatedPost.aiContentMaterial.fullResearchText
        ) {
          const researched = await generateContentResearchMaterial({
            topic,
            task,
            post: generatedPost,
            creator,
            org,
            db,
            llmConfig: db.llmConfig,
            actor: 'AI 内容研究员（过审自动补齐）',
          });
          researched.status = 'approved';
          task.aiContentMaterial = researched;
          generatedPost.aiContentMaterial = { ...researched };
          saveDb();
        }
        await generateStyleCandidatesForPost({
          post: generatedPost,
          topic,
          task,
          creator,
          org,
          db,
          llmConfig: db.llmConfig,
          useLlm: true,
        });
      })()
        .then(() => saveDb())
        .catch((err) => {
          generatedPost.candidateGenerationStatus = 'ready';
          generatedPost.candidateGenerationError = String(err?.message || '候选生成失败');
          saveDb();
        });
      void bgPromise;
    }
    return { reward, generatedPost };
  }
  await maybeGenerateNextPostFromMaterialPool({
    creator,
    org,
    db,
  });
  return reward;
}

/**
 * v3.1.0 7 层上下文定向生稿引擎（支持图文成品 image_post 与口播视频脚本 video_script）
 * 彻底解除旧版“前一篇未核销不生新稿”单篇阻塞锁，并带并发幂等标记 _draftGeneratedFromTaskId。
 */
export async function generateTargetedPostDraft({
  post = null,
  topic = null,
  task = null,
  creator,
  org = null,
  db,
  llmConfig = null,
}) {
  db.xhsPosts = Array.isArray(db.xhsPosts) ? db.xhsPosts : [];
  const now = getBeijingNow().label;
  const dateStr = post?.dateStr || task?.dateStr || getTodayDateStr();
  const resolvedTopic =
    topic ||
    (post?.topicId ? (db.contentTopics || []).find((t) => t.id === post.topicId) : null) ||
    (task?.topicId ? (db.contentTopics || []).find((t) => t.id === task.topicId) : null) ||
    null;

  const contentFormat =
    (post?.contentFormat || 'image_post') === 'video_script' ? 'video_script' : 'image_post';
  const isAd = Boolean(post?.isAd || resolvedTopic?.isAd || task?.isAd);
  const adBrief = post?.adBriefSnapshot || resolvedTopic?.adBrief || null;
  const skincare = isSkincareContext(creator, org);

  const memoriesText = Array.isArray(creator?.memories)
    ? creator.memories
        .slice(0, 8)
        .map((m) => `[${m.category}] ${m.content}`)
        .join('；')
    : '';
  const submissionImages = Array.isArray(task?.submission?.imageUrls)
    ? task.submission.imageUrls.filter(Boolean)
    : [];
  const submissionText = String(
    task?.submission?.inputText || task?.submission?.asrTranscript || ''
  ).trim();
  const outlinePoints = Array.isArray(post?.contentPlan?.outlinePoints)
    ? post.contentPlan.outlinePoints
    : [];
  const targetKeywords = [
    ...new Set([
      ...(Array.isArray(adBrief?.mustIncludeKeywords) ? adBrief.mustIncludeKeywords : []),
      ...(Array.isArray(post?.contentPlan?.targetKeywords) ? post.contentPlan.targetKeywords : []),
      ...(Array.isArray(creator?.defaultKeywords) ? creator.defaultKeywords : []),
    ]),
  ]
    .map((k) => String(k || '').replace(/^#/, '').trim())
    .filter(Boolean)
    .slice(0, 8);

  const kwLead = targetKeywords[0] || String(creator?.niche || org?.industry || '真实体验').split(/[|/、，,\s]+/)[0];
  let title = clampXhsTitle(
    resolvedTopic?.suggestedTitleHook ||
      (isAd && adBrief?.productName
        ? `${adBrief.productName}真实体验`
        : resolvedTopic?.title || `${kwLead}大实话分享`),
    20
  );
  let coverHeadline = String(
    post?.coverHeadline ||
      post?.contentPlan?.coverDirection ||
      `${sliceChars(title, 0, 9)} / ${sliceChars(title, 9, 18) || '真实实测记录'}`
  )
    .replace(/^[|｜\s]+/, '')
    .replace(/[（(][^）)]*(?:实拍|大字|排版|镜头|封面|构图|留白)[^）)]*[）)]\s*$/g, '')
    .trim();
  const fwCoverRes = applyForbiddenWordReplacements(coverHeadline, { db, org, adBrief });
  if (fwCoverRes.text.trim()) coverHeadline = fwCoverRes.text.trim();
  let body = '';
  let videoScript = null;

  const canUseLlm = Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );

  if (canUseLlm) {
    try {
      const { entry: ctxEntry } = await getOrBuildCreatorContextCache({ creator, org, db });
      const be = resolvedTopic?.borrowedEvidence || post?.borrowedEvidence || null;
      const borrowedLine = be
        ? `｜深度借题依据：原篇核心=${be.originCorePoint || ''}；借鉴结构=${be.borrowedStructure || ''}；评论痛点=${be.commentPainPoint || ''}；差异化切口=${be.adaptationDiff || ''}`
        : '';
      const ctxLines = [
        `1. 选题与证据：${resolvedTopic?.title || task?.title || '日常分享'}${resolvedTopic?.sourceEvidence?.quotes?.length ? `｜粉丝原话：${resolvedTopic.sourceEvidence.quotes.join('；')}` : ''}${resolvedTopic?.viralRef?.viralFormula ? `｜参考爆点公式：${resolvedTopic.viralRef.viralFormula.emotionHook}` : ''}${borrowedLine}`,
        `2. 内容方案：${post?.contentPlan?.angle || ''}｜要点：${outlinePoints.join('；') || '按真实经验展开'}`,
        `3. 商单约束：${isAd && adBrief ? `品牌=${adBrief.brandName}，产品=${adBrief.productName}，卖点=${(adBrief.sellingPoints || []).join('、')}，必带词=${(adBrief.mustIncludeKeywords || []).join('、')}，禁词=${(adBrief.forbiddenWords || []).join('、')}，语气=${adBrief.adTone}` : '非商单'}`,
        `4. 本次素材口述：${submissionText || '（免任务直出，按选题大纲写）'}`,
        `5. 目标关键词：${targetKeywords.join('、') || '无'}`,
        `6. 行业边界：${skincare ? '护肤垂类可用肤感表达' : '非护肤垂类，严禁出现护肤/肤感/上脸词！'}`,
      ].join('\n');

      if (contentFormat === 'video_script') {
        const raw = await callChatCompletion(llmConfig, {
          systemPrompt:
            '你是小红书口播脚本总监。严格基于已缓存的博主档案摘要与下方 6 层任务信息写一篇真实像本人的分镜口播脚本（严禁套话与广告腔，严禁出现商单禁词，标题必须<=20字）。只返回合法 JSON：{"title":"<=20字","coverHeadline":"封面大字","hook3s":"黄金3秒开场词+画面","segments":[{"durationSec":12,"spokenText":"口语逐字词","visualTip":"推荐镜头/花字"}],"endingCta":"结尾互动","captionBody":"视频发布配文(60-120字)"}',
          stableContextBlock: ctxEntry?.stableContextBlock || '',
          userPrompt: ctxLines,
          temperature: 0.5,
          timeoutMs: 24_000,
          reasoningEffort: 'low',
          responseFormatJson: true,
        });
        const parsed = extractJsonObject(raw);
        if (parsed && parsed.hook3s && Array.isArray(parsed.segments)) {
          if (parsed.title) title = clampXhsTitle(String(parsed.title), 20);
          if (parsed.coverHeadline) coverHeadline = String(parsed.coverHeadline).trim();
          body = String(parsed.captionBody || parsed.hook3s).trim();
          videoScript = {
            hook3s: String(parsed.hook3s).trim(),
            segments: parsed.segments.slice(0, 5).map((s) => ({
              durationSec: Number(s?.durationSec || 12),
              spokenText: String(s?.spokenText || '').trim(),
              visualTip: String(s?.visualTip || '自然光近景 / 大字花字提示').trim(),
            })),
            endingCta: String(parsed.endingCta || '评论区聊聊你的经历，我挨个回～').trim(),
          };
        }
      } else {
        const raw = await callChatCompletion(llmConfig, {
          systemPrompt:
            '你是小红书爆款主笔。严格基于已缓存的博主档案摘要与下方 6 层任务信息写一篇去 AI 味的真实口语图文笔记（标题<=20字，正文180-280字短句换行，必须自然命中全部商单必带词，严禁出现任何商单禁词）。只返回合法 JSON：{"title":"<=20字","coverHeadline":"封面大字(用/分行)","body":"小红书正文"}',
          stableContextBlock: ctxEntry?.stableContextBlock || '',
          userPrompt: ctxLines,
          temperature: 0.5,
          timeoutMs: 24_000,
          reasoningEffort: 'low',
          responseFormatJson: true,
        });
        const parsed = extractJsonObject(raw);
        if (parsed && parsed.body) {
          if (parsed.title) title = clampXhsTitle(String(parsed.title), 20);
          if (parsed.coverHeadline) coverHeadline = String(parsed.coverHeadline).trim();
          body = String(parsed.body).trim();
        }
      }
    } catch {
      // fall through to deterministic generator
    }
  }

  if (contentFormat === 'video_script' && !videoScript) {
    const adPt = isAd && adBrief?.sellingPoints?.[0] ? adBrief.sellingPoints[0] : '';
    const kwJoin = targetKeywords.slice(0, 3).join(' ');
    videoScript = {
      hook3s: `别再绕弯路了！关于「${sliceChars(resolvedTopic?.title || kwLead, 0, 14)}」，今天只说 1 句大实话。`,
      segments: [
        {
          durationSec: 12,
          spokenText:
            submissionText ||
            outlinePoints[0] ||
            `很多人问我平时怎么选 ${kwLead}，我踩过坑后发现核心就看这几点。`,
          visualTip: '近景切入主体场景，左上角配核心大字标题',
        },
        {
          durationSec: 15,
          spokenText:
            isAd && adBrief
              ? `最近一直在用的 ${adBrief.brandName} ${adBrief.productName}，最打动我的是「${adPt || '细节扎实好用'}」。${outlinePoints[1] || ''}`
              : outlinePoints[1] || `真实体验下来最大的感受就是省心不翻车，具体要点我放字幕上了。`,
          visualTip: '切换特写/对比镜头，花字高亮关键结论',
        },
        {
          durationSec: 8,
          spokenText: outlinePoints[2] || `当然每个人的场景和预算不一样，按需抄作业就行。`,
          visualTip: '切回主画面定格省流总结卡',
        },
      ],
      endingCta: `你们在 ${kwLead} 上最踩过什么坑？评论区告诉我～`,
    };
    body = `${title}\n${submissionText || resolvedTopic?.summary || `围绕「${kwLead}」整理的一版省流口播要点，看完直接少踩坑。`}${kwJoin ? `\n相关关键词：${kwJoin}` : ''}`;
  }

  if (!body) {
    const cleanBodyPoints = outlinePoints.filter(
      (pt) => !/(首图清晰交代|正文\s*\d|用口语讲清|排版|花字|封面大字|镜头建议)/.test(String(pt || ''))
    );
    const lines = [
      submissionText
        ? `刚拍完这组素材，趁热说句大实话：\n「${submissionText}」`
        : `今天把「${resolvedTopic?.title || kwLead}」整理成一版省流大实话：`,
      '',
      ...(cleanBodyPoints.length > 0
        ? cleanBodyPoints.map((pt, i) => `${i + 1}）${pt}`)
        : [
            `1）只讲真实感受：不堆虚词，重点把最影响体验的细节说清楚；`,
            isAd && adBrief?.sellingPoints?.[0]
              ? `2）核心亮点实测：${adBrief.brandName} ${adBrief.productName} 主打「${adBrief.sellingPoints.join('、')}」；`
              : `2）省流结论：结合我平时真实习惯，这套方案最省心不翻车；`,
          ]),
      '',
      `大家在「${kwLead}」上还有什么纠结？评论区说说，我抽空挨个回～`,
    ];
    body = lines.join('\n');
  }

  const tags = [
    ...new Set([
      ...targetKeywords.map((k) => `#${k}`),
      `#${sliceChars(kwLead || '真实分享', 0, 10)}`,
      '#真实实测',
    ]),
  ].slice(0, 6);

  const postId = post?.id || makeId('xhs');
  let imageUrls = Array.isArray(post?.imageUrls) ? [...post.imageUrls] : [];
  for (const u of submissionImages) {
    if (u && !imageUrls.includes(u)) imageUrls.push(u);
  }
  let coverUrl = imageUrls[0] || post?.coverUrl || '';
  if (imageUrls.length === 0) {
    try {
      const poster = await renderServerPoster({
        taskId: postId,
        photoFilePath: null,
        headline: coverHeadline,
        subline: isAd && adBrief?.brandName ? `${adBrief.brandName} · ${contentFormat === 'video_script' ? '口播封面' : '实拍笔记'}` : `${sliceChars(kwLead, 0, 12)} · 实拍记录`,
        authorHandle: creator.xhsHandle,
        theme: isAd ? 'indigo' : 'rose',
        totalSlides: 1,
        slideIndex: 1,
      });
      coverUrl = poster.url;
      imageUrls = [poster.url];
    } catch (err) {
      console.warn('[generateTargetedPostDraft] poster render skipped:', err?.message);
    }
  }

  const nextPost = {
    ...(post || {}),
    id: postId,
    creatorId: creator.id,
    dateStr,
    topicId: resolvedTopic?.id || post?.topicId || null,
    contentFormat,
    postMode: 'ready_post',
    writingGuide: '',
    headlineNotice: isAd ? '商单合作笔记预览' : '今天为你准备好的小红书笔记',
    title,
    alternativeTitles: [title],
    coverHeadline,
    body,
    ...(videoScript ? { videoScript } : {}),
    tags,
    coverUrl,
    rawCoverImageUrl: submissionImages[0] || post?.rawCoverImageUrl || '',
    imageUrls: imageUrls.slice(0, 6),
    sourceTaskId: task?.id || post?.sourceTaskId || null,
    sourceTaskIds: task?.id
      ? [task.id]
      : Array.isArray(post?.sourceTaskIds)
        ? [...post.sourceTaskIds]
        : [],
    isAd,
    ...(post?.adCampaignId || resolvedTopic?.adCampaignId
      ? { adCampaignId: post?.adCampaignId || resolvedTopic?.adCampaignId }
      : {}),
    ...(adBrief ? { adBriefSnapshot: adBrief } : {}),
    publishStatus: 'pending_confirm',
    _draftGeneratedFromTaskId: task?.id || undefined,
    aiGeneratedAt: now,
    updatedAt: now,
  };

  applyForbiddenWordReplacementsToPost(nextPost, { db, org, adBrief });
  if (isAd || adBrief) {
    nextPost.adComplianceCheck = evaluateAdCompliance(nextPost, org);
  }

  const existingIdx = db.xhsPosts.findIndex((p) => p.id === postId);
  if (existingIdx >= 0) {
    db.xhsPosts[existingIdx] = nextPost;
  } else {
    db.xhsPosts.unshift(nextPost);
  }
  if (task) {
    task.consumedByPostId = postId;
    if (!task.plannedPostId) task.plannedPostId = postId;
  }
  if (resolvedTopic && resolvedTopic.status === 'selected') {
    resolvedTopic.status = 'in_progress';
    resolvedTopic.updatedAt = now;
  }
  return nextPost;
}

const TASK_REVISION_FIELDS = [
  { key: 'titleDraft', label: '立项标题' },
  { key: 'angle', label: '内容切入角度' },
  { key: 'outlinePoints', label: '核心要点' },
  { key: 'coverDirection', label: '封面与画面建议' },
  { key: 'taskTitle', label: '任务标题' },
  { key: 'taskInstruction', label: '任务执行指引' },
  { key: 'acceptanceCriteria', label: '任务达标标准' },
  { key: 'orchestratedSteps', label: '分步编排清单' },
];

function normalizeTaskRevisionValue(key, value) {
  if (key === 'acceptanceCriteria') {
    const arr = Array.isArray(value) ? value : [];
    return arr
      .map((c, idx) => {
        if (typeof c === 'string') return c.trim();
        if (!c || typeof c !== 'object') return '';
        return `${idx + 1}. ${String(c.title || '').trim()}：${String(c.requirement || '').trim()}`;
      })
      .filter(Boolean)
      .join('\n');
  }
  if (key === 'orchestratedSteps') {
    const arr = Array.isArray(value) ? value : [];
    return arr
      .map((s, idx) => {
        if (typeof s === 'string') return s.trim();
        if (!s || typeof s !== 'object') return '';
        const no = Number(s.stepNo || idx + 1);
        return `步骤${no}｜${String(s.title || '').trim()}：${String(s.action || '').trim()}${
          s.deliverable ? `（交付：${String(s.deliverable).trim()}）` : ''
        }`;
      })
      .filter(Boolean)
      .join('\n');
  }
  if (key === 'outlinePoints') {
    return (Array.isArray(value) ? value : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean)
      .join('\n');
  }
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

export function computeTaskOrchestrationRevisions({
  aiOriginalSnapshot,
  previousValues,
  finalValues,
  editedBy = '运营专家',
  editedAt = getBeijingNow().label,
  stage = 'dispatch_confirm',
}) {
  const aiSnap = aiOriginalSnapshot && typeof aiOriginalSnapshot === 'object' ? aiOriginalSnapshot : {};
  const prev = previousValues && typeof previousValues === 'object' ? previousValues : aiSnap;
  const next = finalValues && typeof finalValues === 'object' ? finalValues : {};
  const out = [];
  for (const field of TASK_REVISION_FIELDS) {
    if (next[field.key] === undefined) continue;
    const prevStr = normalizeTaskRevisionValue(field.key, prev[field.key]);
    const nextStr = normalizeTaskRevisionValue(field.key, next[field.key]);
    if (prevStr === nextStr) continue;
    const aiOrigStr = normalizeTaskRevisionValue(field.key, aiSnap[field.key]);
    out.push({
      id: makeId('trev'),
      fieldKey: field.key,
      fieldLabel: field.label,
      aiOriginalValue: aiOrigStr,
      previousValue: prevStr,
      revisedValue: nextStr,
      editedBy,
      editedAt,
      stage: stage === 'post_dispatch_edit' ? 'post_dispatch_edit' : 'dispatch_confirm',
    });
  }
  return out;
}

function sanitizeOrchestrationPayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const pastNotesUsed = Array.isArray(raw.pastNotesUsed)
    ? raw.pastNotesUsed
        .map((n) => {
          if (!n || typeof n !== 'object') return null;
          const title = String(n.title || '').trim();
          if (!title) return null;
          return {
            ...(n.noteId ? { noteId: String(n.noteId).trim() } : {}),
            title: sliceChars(title, 0, 48),
            ...(Number.isFinite(Number(n.likes)) && Number(n.likes) > 0
              ? { likes: Number(n.likes) }
              : {}),
            ...(n.commentSample ? { commentSample: sliceChars(String(n.commentSample).trim(), 0, 60) } : {}),
          };
        })
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const validCategories = new Set(['image', 'feeling', 'compliance', 'other']);
  const acceptanceCriteria = Array.isArray(raw.acceptanceCriteria)
    ? raw.acceptanceCriteria
        .map((c, idx) => {
          if (!c || typeof c !== 'object') return null;
          const category = validCategories.has(c.category) ? c.category : 'other';
          const title = sliceChars(String(c.title || `达标标准 ${idx + 1}`).trim(), 0, 24);
          const requirement = sliceChars(String(c.requirement || '').trim(), 0, 120);
          if (!title && !requirement) return null;
          return {
            id: String(c.id || `ac-${idx + 1}`).trim(),
            category,
            title: title || `达标标准 ${idx + 1}`,
            requirement: requirement || title,
            aiCheckable:
              typeof c.aiCheckable === 'boolean'
                ? category === 'image'
                  ? false
                  : c.aiCheckable
                : category !== 'image',
          };
        })
        .filter(Boolean)
        .slice(0, 5)
    : [];
  const orchestratedSteps = Array.isArray(raw.orchestratedSteps)
    ? raw.orchestratedSteps
        .map((s, idx) => {
          if (!s || typeof s !== 'object') return null;
          const title = sliceChars(String(s.title || `步骤 ${idx + 1}`).trim(), 0, 24);
          const action = String(s.action || '').trim();
          const deliverable = sliceChars(String(s.deliverable || '').trim(), 0, 60);
          if (!title && !action) return null;
          return {
            stepNo: idx + 1,
            title: title || `步骤 ${idx + 1}`,
            action: action || title,
            deliverable: deliverable || '提交真实画面与感受',
          };
        })
        .filter(Boolean)
        .slice(0, 4)
    : [];
  const complexity =
    raw.complexity === 'orchestrated' || orchestratedSteps.length >= 2
      ? 'orchestrated'
      : 'simple';
  const llmProvider =
    raw.llmProvider === 'gemini' ||
    raw.llmProvider === 'deepseek' ||
    raw.llmProvider === 'deepseek_fallback' ||
    raw.llmProvider === 'deepseek_fast_fallback'
      ? raw.llmProvider
      : 'rule_fallback';
  return {
    contextSummary: String(raw.contextSummary || '').trim(),
    pastNotesUsed,
    boundariesApplied: Array.isArray(raw.boundariesApplied)
      ? raw.boundariesApplied.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6)
      : [],
    noteGoal: String(raw.noteGoal || '').trim(),
    gapAnalysis: String(raw.gapAnalysis || '').trim(),
    complexity,
    complexityReason: String(raw.complexityReason || '').trim(),
    acceptanceCriteria,
    orchestratedSteps,
    usedLlm: Boolean(raw.usedLlm),
    llmProvider,
    ...(raw.llmWarning ? { llmWarning: String(raw.llmWarning).trim() } : {}),
    ...(Array.isArray(raw.styleCandidatesPlan) && raw.styleCandidatesPlan.length > 0
      ? { styleCandidatesPlan: raw.styleCandidatesPlan.slice(0, 4) }
      : {}),
  };
}

function sanitizeInlineTaskExamples(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = sliceChars(String(raw.text || '').trim(), 0, 300);
  const imageUrls = Array.isArray(raw.imageUrls)
    ? raw.imageUrls
        .map((u) => String(u || '').trim())
        .filter((u) => u && (u.startsWith('/uploads/') || /^https?:\/\//i.test(u)))
        .slice(0, 3)
    : [];
  if (!text && imageUrls.length === 0) return null;
  return { text, imageUrls };
}

/**
 * v3.1.0 内容规划 / v3.4.0 严格 1 选题 = 1 任务 = 1 篇笔记（兼容旧调用方）
 */
export async function planPostFromTopic({
  db,
  topic,
  creator,
  org,
  payload = {},
  editedBy = '运营专家',
}) {
  if (!topic) throw new HttpError(404, '未找到对应选题');
  if (!creator) throw new HttpError(404, '未找到对应博主');
  db.xhsPosts = Array.isArray(db.xhsPosts) ? db.xhsPosts : [];
  db.microTasks = Array.isArray(db.microTasks) ? db.microTasks : [];

  const now = getBeijingNow().label;
  const dateStr = String(payload.dateStr || getTodayDateStr()).trim();
  const contentFormat = payload.contentFormat === 'video_script' ? 'video_script' : 'image_post';
  const needTask = Boolean(payload.needTask);
  const enforceOneToOne = Boolean(payload.enforceOneToOne);
  const autoGenerateNow = Boolean(payload.autoGenerateNow ?? payload.generateDraftNow);
  const isAd = Boolean(topic.isAd);
  const adBrief = topic.adBrief || null;

  if (enforceOneToOne) {
    if (topic.status === 'candidate' || topic.status === 'archived') {
      throw new HttpError(400, '仅已采纳的选题可生成任务，请先在选题中心采纳该主题');
    }
    if (!needTask) {
      throw new HttpError(400, '当前阶段严格执行 1 选题 = 1 任务 = 1 篇笔记，请确认下发任务');
    }
    const existingActiveTask = db.microTasks.find(
      (t) =>
        t &&
        t.topicId === topic.id &&
        t.status !== 'rejected' &&
        t.status !== 'skipped'
    );
    if (existingActiveTask) {
      throw new HttpError(
        409,
        '该选题已生成关联任务与立项笔记（当前为 1 选题 = 1 任务 = 1 篇笔记），如需重排请先删除原待做任务'
      );
    }
  }

  const incomingContentPlan =
    payload.contentPlan && typeof payload.contentPlan === 'object' ? payload.contentPlan : {};
  const rawOutline = incomingContentPlan.outlinePoints ?? payload.outlinePoints;
  const rawKeywords = incomingContentPlan.targetKeywords ?? payload.targetKeywords;

  const incomingProductionSpec =
    payload.productionSpec && typeof payload.productionSpec === 'object'
      ? payload.productionSpec
      : routeProductionSpec({
          topic,
          creator,
          org,
          contentFormat,
          anchorLevelOverride: payload.anchorLevelOverride || '',
          geneCardIdOverride: payload.geneCardIdOverride || '',
        });

  const contentPlan = {
    angle: String(incomingContentPlan.angle ?? payload.angle ?? topic.summary ?? '').trim(),
    outlinePoints: Array.isArray(rawOutline)
      ? rawOutline.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 6)
      : [],
    coverDirection: String(
      incomingContentPlan.coverDirection ?? payload.coverDirection ?? ''
    ).trim(),
    targetStyleBlogger: String(
      incomingContentPlan.targetStyleBlogger ??
        payload.targetStyleBlogger ??
        creator.defaultBenchmarkBlogger ??
        ''
    ).trim(),
    targetKeywords: Array.isArray(rawKeywords)
      ? [
          ...new Set(
            rawKeywords.map((k) => String(k || '').replace(/^#/, '').trim()).filter(Boolean)
          ),
        ].slice(0, 8)
      : [],
    styleCandidatesPlan: sanitizeStyleCandidatesPlan(
      incomingContentPlan.styleCandidatesPlan ?? payload.orchestration?.styleCandidatesPlan,
      { creator, org, db, topic, post: null }
    ),
  };

  let post = null;
  if (payload.existingPostId) {
    post = db.xhsPosts.find((p) => p.id === payload.existingPostId && p.creatorId === creator.id) || null;
    if (!post) throw new HttpError(404, '未找到指定的规划笔记');
    if (needTask) {
      assertSingleTaskPerPlannedPost(db, post.id);
    }
    post.contentFormat = contentFormat;
    post.contentPlan = contentPlan;
    post.productionSpec = incomingProductionSpec;
    if (adBrief) post.adBriefSnapshot = adBrief;
    if (topic.referenceNoteId) post.referenceNoteId = topic.referenceNoteId;
    if (topic.referenceNoteSnapshot) post.referenceNoteSnapshot = topic.referenceNoteSnapshot;
    if (topic.borrowedEvidence) post.borrowedEvidence = topic.borrowedEvidence;
    post.updatedAt = now;
  } else {
    const postId = makeId('xhs');
    post = {
      id: postId,
      creatorId: creator.id,
      dateStr,
      topicId: topic.id,
      contentFormat,
      contentPlan,
      productionSpec: incomingProductionSpec,
      postMode: 'ready_post',
      writingGuide: '',
      headlineNotice: isAd ? '商单合作笔记预览' : '今天为你准备好的小红书笔记',
      title: clampXhsTitle(payload.title || topic.suggestedTitleHook || topic.title, 20),
      alternativeTitles: [],
      coverHeadline: contentPlan.coverDirection || sliceChars(topic.title, 0, 14),
      body: '',
      tags: contentPlan.targetKeywords.map((k) => `#${k}`),
      coverUrl: '',
      imageUrls: [],
      sourceTaskIds: [],
      isAd,
      ...(topic.adCampaignId ? { adCampaignId: topic.adCampaignId } : {}),
      ...(adBrief ? { adBriefSnapshot: adBrief } : {}),
      ...(topic.referenceNoteId ? { referenceNoteId: topic.referenceNoteId } : {}),
      ...(topic.referenceNoteSnapshot ? { referenceNoteSnapshot: topic.referenceNoteSnapshot } : {}),
      ...(topic.borrowedEvidence ? { borrowedEvidence: topic.borrowedEvidence } : {}),
      publishStatus: 'planned',
      updatedAt: now,
    };
    db.xhsPosts.unshift(post);
  }

  let createdTask = null;
  let addedRevisions = [];
  if (needTask) {
    assertSingleTaskPerPlannedPost(db, post.id);
    const sameDay = db.microTasks.filter(
      (t) => t.creatorId === creator.id && t.dateStr === dateStr
    );
    const maxSeq = sameDay.reduce((m, t) => Math.max(m, Number(t.seqNo || 0)), 0);
    const reqImage =
      payload.requirements?.requireImage ??
      payload.requireImage ??
      incomingProductionSpec.requireImage;
    const rawMinImages = payload.requirements?.minImages ?? payload.minImages;
    const minImages = reqImage
      ? Math.max(1, Math.min(6, Number(rawMinImages ?? incomingProductionSpec.minImages ?? 1)))
      : 0;
    const maxImages = reqImage
      ? Math.max(minImages, Math.min(6, Number(incomingProductionSpec.maxImages || 3)))
      : 3;
    const reqText =
      payload.requirements?.requireTextOrVoice ?? payload.requireTextOrVoice ?? true;
    const orchestration = sanitizeOrchestrationPayload(payload.orchestration);
    const examples = sanitizeInlineTaskExamples(payload.examples);
    const rawInstr = String(
      payload.taskInstruction ||
        incomingProductionSpec.creatorTaskCard?.oneScreenText ||
        '拍 1~2 张自然光实拍原图，并配 1 句真实体验口述/文字即可。'
    ).trim();
    const cleanedInstr = sanitizePseudoAnchors(rawInstr);
    const pseudoWarnings = detectPseudoAnchors(rawInstr);

    const isFromCreatorPitch = Boolean(
      topic.fromCreatorPitch ||
        topic.sourcePitchId ||
        (Array.isArray(topic.inspirationSources) && topic.inspirationSources.includes('博主提报')) ||
        (db.creatorTopicPitches || []).some((p) => p && p.convertedTopicId === topic.id)
    );
    createdTask = {
      id: makeId('mt'),
      creatorId: creator.id,
      dateStr,
      seqNo: maxSeq + 1,
      taskKind: 'topic_production',
      topicId: topic.id,
      plannedPostId: post.id,
      productionSpec: incomingProductionSpec,
      ...(pseudoWarnings.length > 0 ? { pseudoAnchorWarnings: pseudoWarnings } : {}),
      isAd,
      ...(adBrief?.draftDeadline ? { deadlineAt: adBrief.draftDeadline } : {}),
      briefContextForCreator: {
        topicTitle: topic.title,
        contentDirection: contentPlan.angle || topic.summary || '',
        ...(isAd && adBrief?.sellingPoints?.[0]
          ? { keyReminder: `核心要点：${adBrief.sellingPoints[0]}` }
          : {}),
        ...(isFromCreatorPitch ? { fromCreatorPitch: true } : {}),
      },
      title: String(payload.taskTitle || `围绕「${sliceChars(topic.title, 0, 14)}」采集素材`).trim(),
      instruction: cleanedInstr.text,
      briefLayers: {
        topic: topic.title,
        contentDirection: contentPlan.angle,
        targetStyleBlogger: contentPlan.targetStyleBlogger,
        targetKeywords: contentPlan.targetKeywords,
      },
      ...(examples ? { examples } : {}),
      ...(orchestration ? { orchestration } : {}),
      requirements: {
        requireImage: Boolean(reqImage),
        minImages,
        maxImages,
        requireTextOrVoice: Boolean(reqText),
        minChars: reqText ? 6 : 0,
      },
      rewardTokens: Math.max(
        5,
        Math.min(500, Number(payload.rewardTokens || (isAd ? 50 : 35)))
      ),
      reviewRule: {
        mode: 'manual',
        criteriaPrompt:
          (orchestration?.acceptanceCriteria || []).length > 0
            ? orchestration.acceptanceCriteria
                .map((c, idx) => `${idx + 1}. ${c.title}：${c.requirement}`)
                .join('；')
            : String(payload.criteriaPrompt || '').trim() ||
              '核验关键实拍图数量与真实使用感受（文字与语音等价，忽略错别字）。',
        mustContainAny: [],
      },
      status: 'pending',
      createdBy: 'expert',
      createdAt: now,
      aiContentMaterial: createPendingAiContentMaterial({ topic, task: { title: payload.taskTitle || '', instruction: cleanedInstr.text }, post }),
    };

    if (payload.aiOriginalSnapshot && typeof payload.aiOriginalSnapshot === 'object') {
      createdTask.aiOriginalSnapshot = { ...payload.aiOriginalSnapshot };
      addedRevisions = computeTaskOrchestrationRevisions({
        aiOriginalSnapshot: payload.aiOriginalSnapshot,
        previousValues: payload.aiOriginalSnapshot,
        finalValues: {
          titleDraft: post.title,
          angle: contentPlan.angle,
          outlinePoints: contentPlan.outlinePoints,
          coverDirection: contentPlan.coverDirection,
          taskTitle: createdTask.title,
          taskInstruction: createdTask.instruction,
          acceptanceCriteria: orchestration?.acceptanceCriteria || [],
          orchestratedSteps: orchestration?.orchestratedSteps || [],
        },
        editedBy,
        editedAt: now,
        stage: 'dispatch_confirm',
      });
      if (addedRevisions.length > 0) {
        createdTask.taskRevisions = addedRevisions.slice(-100);
        if (!Array.isArray(db.taskRevisionLogs)) db.taskRevisionLogs = [];
        for (const rev of addedRevisions) {
          db.taskRevisionLogs.push({
            ...rev,
            creatorId: creator.id,
            creatorName: creator.name || creator.id,
            orgId: creator.orgId || org?.id || 'org-individual',
            orgName: org?.orgName || creator.orgName || '',
            topicId: topic.id,
            topicTitle: topic.title,
            taskId: createdTask.id,
            plannedPostId: post.id,
            usedLlm: Boolean(orchestration?.usedLlm),
            llmProvider: orchestration?.llmProvider || 'rule_fallback',
            complexity: orchestration?.complexity || 'simple',
          });
        }
        db.taskRevisionLogs = db.taskRevisionLogs.slice(-2000);
        recordEvolutionSample(
          {
            stage: 'task_dispatch',
            editType: 'manual_edit',
            orgId: creator.orgId || org?.id || 'org-individual',
            creatorId: creator.id,
            creatorName: creator.name || creator.id,
            entityId: createdTask.id,
            actor: editedBy || '运营派单调整',
            inputContext: { topicTitle: topic?.title || '' },
            aiOriginal: payload.aiOriginalSnapshot,
            before: payload.aiOriginalSnapshot,
            userInstruction: '运营修改AI拟定派单',
            after: addedRevisions,
          },
          { db }
        );
      }
    }

    db.microTasks.push(createdTask);
    post.sourceTaskId = createdTask.id;
    post.sourceTaskIds = [createdTask.id];
  } else if (autoGenerateNow) {
    post = await generateTargetedPostDraft({
      post,
      topic,
      task: null,
      creator,
      org,
      db,
      llmConfig: db.llmConfig,
    });
  }

  if (topic.status === 'candidate' || topic.status === 'selected') {
    topic.status = 'in_progress';
    topic.updatedAt = now;
  }

  return {
    topic,
    post,
    task: createdTask,
    addedRevisionsCount: addedRevisions.length,
    addedRevisions,
  };
}

/**
 * v3.1.0 笔记中心：AI 局部重写（保留已选配图与其他定稿模块）
 */
export async function rewritePostSectionWithAi({
  post,
  creator,
  org,
  db,
  instruction,
  targetSection = 'body',
  actor = '运营',
}) {
  const cleanInst = String(instruction || '').trim();
  if (!cleanInst) throw new HttpError(400, '请输入 1 句修改意见');
  const section = ['title', 'body', 'video_script', 'all'].includes(targetSection)
    ? targetSection
    : 'body';
  const now = getBeijingNow().label;
  const skincare = isSkincareContext(creator, org);
  const brief = post.adBriefSnapshot || null;
  const llmConfig = db.llmConfig;
  const prevTitle = String(post.title || '');
  const prevBody = String(post.body || '');
  const prevBodyLen = [...prevBody].length;
  const researchCtx = buildResearchPromptContext(post.aiContentMaterial);
  const storyboard = post.visualStoryboard || null;
  const canUseLlm = Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );

  const finalizeRewrite = (rewrittenBy, llmProvider = '') => {
    applyForbiddenWordReplacementsToPost(post, { db, org, adBrief: brief });
    if (post.isAd || brief) {
      post.adComplianceCheck = evaluateAdCompliance(post, org);
    }
    post.updatedAt = now;
    if (Array.isArray(post.styleCandidates) && post.selectedCandidateId) {
      const sel = post.styleCandidates.find(
        (c) => c.id === post.selectedCandidateId || c.styleId === post.selectedCandidateId
      );
      if (sel) {
        if (section === 'title' || section === 'all') sel.title = post.title;
        if (section === 'body' || section === 'all') sel.body = post.body;
        if (section === 'video_script' && post.videoScript) sel.videoScript = post.videoScript;
      }
    }
    if (!post.aiOriginalSnapshot) {
      post.aiOriginalSnapshot = {
        title: prevTitle,
        body: prevBody,
        coverHeadline: String(post.coverHeadline || ''),
        tags: Array.isArray(post.tags) ? [...post.tags] : [],
        capturedAt: post.aiGeneratedAt || now,
      };
    }
    post.aiRevisionHistory = Array.isArray(post.aiRevisionHistory) ? post.aiRevisionHistory : [];
    post.aiRevisionHistory.push({
      id: makeId('rev'),
      at: now,
      actor: String(actor || '运营').trim(),
      agentName: 'AI 笔记主笔',
      targetSection: section,
      instruction: cleanInst,
      rewrittenBy,
      ...(llmProvider ? { llmProvider } : {}),
      prevTitle,
      nextTitle: String(post.title || ''),
      prevBodyLen,
      nextBodyLen: [...String(post.body || '')].length,
      prevBodyPreview: sliceChars(prevBody, 0, 80),
    });
    post.aiRevisionHistory = post.aiRevisionHistory.slice(-50);
    recordEvolutionSample(
      {
        stage: 'note_ai_rewrite',
        editType: 'ai_revision',
        orgId: org?.id || creator?.orgId || '',
        creatorId: post.creatorId || creator?.id || '',
        creatorName: creator?.name || '',
        entityId: post.id,
        actor: String(actor || '运营').trim(),
        inputContext: {
          targetSection: section,
          contentFormat: post.contentFormat || 'image_post',
        },
        aiOriginal: post.aiOriginalSnapshot,
        before: { title: prevTitle, body: prevBody },
        userInstruction: cleanInst,
        after: { title: String(post.title || ''), body: String(post.body || '') },
      },
      { db }
    );
    return { post, rewrittenBy, ...(llmProvider ? { llmProvider } : {}) };
  };

  if (canUseLlm) {
    try {
      const prompt = [
        `【修改要求（最高优先级）】${cleanInst}`,
        `【重写范围】${section}`,
        `【当前标题】${post.title}`,
        `【当前正文】${post.body}`,
        `【当前口播脚本】${post.videoScript ? JSON.stringify(post.videoScript) : '无'}`,
        researchCtx
          ? `【AI 内容研究员深度内容素材（若要求写详细/补充步骤浓度禁忌，必须充分展开这些硬核细节！）】\n${researchCtx}`
          : '',
        storyboard
          ? `【AI 视觉导演图文分工分镜】封面风格=${storyboard.coverTemplateId}｜深度模式=${storyboard.bodyDepthMode}｜导演行文提示=${storyboard.writerStyleCue || ''}`
          : '',
        `【商单约束】${brief ? JSON.stringify(brief) : '非商单'}`,
        `【垂类约束】${skincare ? '护肤垂类（涉及成分科普/酸类指南时写透机制、浓度梯度、建立耐受周期、搭配禁忌与翻车急救，不要压缩成泛泛概括）' : '非护肤垂类，严禁出现护肤词'}`,
        `请只返回合法 JSON，包含需要修改的字段：${section === 'title' ? '{"title":"<=20字"}' : section === 'video_script' ? '{"videoScript":{"hook3s":"...","segments":[{"durationSec":12,"spokenText":"...","visualTip":"..."}],"endingCta":"..."}}' : section === 'all' ? '{"title":"<=20字","body":"..."}' : '{"body":"..."}'}`,
      ]
        .filter(Boolean)
        .join('\n');
      const writerEvoOverlay = buildEvolutionPromptOverlay({
        stage: 'note_writer',
        orgId: org?.id || creator?.orgId || '',
        creatorId: creator?.id || post.creatorId || '',
        db,
        topicTitle: post.title || '',
      });
      const meta = await callChatCompletionWithMeta(llmConfig, {
        systemPrompt: [
          '你是「AI 笔记主笔」。严格按运营意见局部修改，保持真实活人口吻与手机端呼吸感（每 1~2 句空一行）。若运营要求“详细/使用指南/对比”，务必放开篇幅把浓度、频次、肤质分层、搭配禁忌与避坑急救写扎实，绝不要敷衍缩短。严禁出现商单禁词。只输出合法 JSON。',
          writerEvoOverlay.promptBlock || '',
        ]
          .filter(Boolean)
          .join('\n'),
        userPrompt: prompt,
        temperature: 0.45,
        timeoutMs: 110_000,
        primaryTimeoutMs: 70_000,
        fallbackTimeoutMs: 35_000,
        fastFallbackTimeoutMs: 25_000,
        reasoningEffort: 'low',
        responseFormatJson: true,
      });
      const parsed = meta?.content ? extractJsonObject(meta.content) : null;
      if (parsed && typeof parsed === 'object') {
        if ((section === 'title' || section === 'all') && parsed.title) {
          post.title = clampXhsTitle(String(parsed.title), 20);
        }
        if ((section === 'body' || section === 'all') && parsed.body) {
          post.body = String(parsed.body).trim();
        }
        if (section === 'video_script' && parsed.videoScript?.hook3s) {
          post.videoScript = {
            hook3s: String(parsed.videoScript.hook3s).trim(),
            segments: Array.isArray(parsed.videoScript.segments)
              ? parsed.videoScript.segments.slice(0, 5).map((s) => ({
                  durationSec: Number(s?.durationSec || 12),
                  spokenText: String(s?.spokenText || '').trim(),
                  visualTip: String(s?.visualTip || '自然光近景').trim(),
                }))
              : post.videoScript?.segments || [],
            endingCta: String(parsed.videoScript.endingCta || post.videoScript?.endingCta || '').trim(),
          };
        }
        return finalizeRewrite('llm', meta.provider || 'deepseek');
      }
    } catch {
      // fall through to rule fallback
    }
  }

  // Deterministic clean local rewrite fallback
  if (section === 'title' || section === 'all') {
    post.title = clampXhsTitle(
      cleanInst.length <= 16 ? `${cleanInst}｜${post.title}` : post.title.replace(/^大实话[｜|]/, ''),
      20
    );
  }
  if (section === 'body' || section === 'all') {
    const appendNotes = [];
    if (/卖点/.test(cleanInst) && brief?.sellingPoints?.length) {
      appendNotes.push(`补充核心亮点：${brief.sellingPoints.join('、')}。`);
    }
    if (/去AI|口语|直接|删掉推销/.test(cleanInst)) {
      post.body = String(post.body || '')
        .replace(/非常推荐|强烈安利|闭眼入|绝绝子|宝子们/g, '')
        .trim();
    }
    post.body = `${post.body}\n\n（按要求优化：${appendNotes.join(' ') || cleanInst}）`.trim();
  }
  if (section === 'video_script' && post.videoScript) {
    post.videoScript = {
      ...post.videoScript,
      hook3s: `${post.videoScript.hook3s}（${sliceChars(cleanInst, 0, 14)}）`,
    };
  }
  return finalizeRewrite('rule_fallback');
}

async function runOptionalLlmReview({ task, inputText, imageUrls, audioUrl, audioDurationSec, llmConfig }) {
  if (!llmConfig?.enabled || !(llmConfig?.geminiApiKey || llmConfig?.apiKey)) {
    return null;
  }
  try {
    const raw = await callChatCompletion(llmConfig, {
      systemPrompt:
        '你是后台任务审核裁判。严格按运营配置的审核标准判断博主提交是否达标。如果博主提交了原声语音文件且符合动作要求，也应视为有效语音提交。只输出合法 JSON：{"passed":true或false,"publicTip":"不通过时给博主看的一句温和简短补充建议(不暴露内部审核规则)，通过时写审核通过","internalNote":"内部判定依据"}',
      userPrompt: `任务：${task.title}\n动作说明：${task.instruction}\n后台审核标准：${task.reviewRule?.criteriaPrompt || '内容真实具体即可'}\n博主已传图片数：${imageUrls.length}\n博主已录原声语音：${audioUrl ? `是（${audioDurationSec || 1}秒）` : '否'}\n博主文字/语音转写：${inputText || (audioUrl ? '（已提交原声语音）' : '（无文字）')}`,
      temperature: 0.1,
      timeoutMs: 12_000,
      primaryTimeoutMs: 10_000,
      reasoningEffort: 'low',
    });
    const parsed = extractJsonObject(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.passed !== 'boolean') return null;
    return {
      passed: parsed.passed,
      publicTip: String(parsed.publicTip || '').trim(),
      internalNote: String(parsed.internalNote || '').trim(),
    };
  } catch {
    return null;
  }
}

export function validateBasicSubmission({
  task,
  imageUrls,
  inputText,
  audioUrl,
  audioDurationSec,
  asrTranscript,
}) {
  const reqs = task.requirements || {};
  const minImages = reqs.requireImage ? Math.max(1, Number(reqs.minImages || 1)) : 0;
  const maxImages = reqs.requireImage
    ? Math.max(minImages, Math.min(12, Number(reqs.maxImages || 6)))
    : 0;
  const cleanUrls = reqs.requireImage && Array.isArray(imageUrls)
    ? imageUrls.map(String).filter(Boolean).slice(0, maxImages)
    : [];
  const cleanText = String(inputText || '').trim();
  const cleanAsrTranscript = String(asrTranscript || '').trim();
  const effectiveText = cleanText || cleanAsrTranscript;
  const rawAudioUrl = typeof audioUrl === 'string' ? audioUrl.trim() : '';
  const cleanAudioUrl =
    /^\/uploads\/audio\//.test(rawAudioUrl) || /^https?:\/\//i.test(rawAudioUrl)
      ? rawAudioUrl
      : '';
  const cleanAudioSec = cleanAudioUrl ? Math.max(1, Math.round(Number(audioDurationSec || 1))) : 0;
  const hasVoice = Boolean(cleanAudioUrl);

  const minChars = reqs.requireTextOrVoice ? Math.max(4, Number(reqs.minChars || 6)) : 0;

  if (minImages > 0 && cleanUrls.length < minImages) {
    return {
      ok: false,
      error: `请先上传至少 ${minImages} 张实拍照片`,
      cleanUrls,
      cleanText,
      cleanAsrTranscript,
      cleanAudioUrl,
      cleanAudioSec,
    };
  }
  if (cleanUrls.some((u) => /violation-|qrcode/i.test(u))) {
    return {
      ok: false,
      error: '照片中请勿包含二维码或导流截图，请换一张日常实拍图',
      cleanUrls,
      cleanText,
      cleanAsrTranscript,
      cleanAudioUrl,
      cleanAudioSec,
    };
  }
  if (minChars > 0 && !hasVoice) {
    if (effectiveText.length < minChars) {
      return {
        ok: false,
        error: `请录制语音或输入至少 ${minChars} 个字的真实感受`,
        cleanUrls,
        cleanText,
        cleanAsrTranscript,
        cleanAudioUrl,
        cleanAudioSec,
      };
    }
    const nonSymbolChars = effectiveText.replace(/[\d\s\p{P}\p{S}_]+/gu, '');
    const uniqueChars = new Set([...nonSymbolChars]).size;
    if (nonSymbolChars.length < Math.min(3, minChars) || uniqueChars <= 2) {
      return {
        ok: false,
        error: '请用一句自然大白话或语音描述真实体验后再提交',
        cleanUrls,
        cleanText,
        cleanAsrTranscript,
        cleanAudioUrl,
        cleanAudioSec,
      };
    }
  }
  return { ok: true, cleanUrls, cleanText, cleanAsrTranscript, cleanAudioUrl, cleanAudioSec };
}

function checkTextSpecificity(text) {
  const compact = String(text || '').replace(/[\s\p{P}\p{S}_]+/gu, '');
  if (!compact) return { lowDetail: true, reason: '未填写文字说明' };
  const stripped = compact.replace(
    /(感觉|觉得|用着|整体|真的|特别|非常|超级|太|挺|很|还|不错|可以|还行|喜欢|很好|挺好|好极了|好用|棒|赞|哈|呀|啊|呢|吧|的|了|ok)/gi,
    ''
  );
  if (compact.length < 10) {
    return {
      lowDetail: true,
      reason: `文字仅 ${compact.length} 字且较简略，建议运营人工复核是否具备真实细节`,
    };
  }
  if (compact.length < 14 && stripped.length < 4) {
    return {
      lowDetail: true,
      reason: '文字偏泛泛好评，缺少具体肤感/场景细节，已转人工复核',
    };
  }
  return { lowDetail: false, reason: '' };
}

export async function evaluateMicroTaskSubmission({
  task,
  creator,
  db,
  imageUrls,
  inputText,
  audioUrl,
  audioDurationSec,
  asrTranscript,
  llmConfig,
}) {
  const now = getBeijingNow().label;
  const basic = validateBasicSubmission({
    task,
    imageUrls,
    inputText,
    audioUrl,
    audioDurationSec,
    asrTranscript,
  });
  task.submission = {
    imageUrls: basic.cleanUrls,
    inputText: basic.cleanText,
    ...(basic.cleanAudioUrl
      ? { audioUrl: basic.cleanAudioUrl, audioDurationSec: basic.cleanAudioSec }
      : {}),
    ...(basic.cleanAsrTranscript ? { asrTranscript: basic.cleanAsrTranscript } : {}),
    submittedAt: task.submission?.submittedAt || now,
  };

  if (!basic.ok) {
    task.status = 'rejected';
    task.reviewResult = {
      passed: false,
      statusText: basic.error,
      internalNote: `基础校验拦截：${basic.error}`,
      reviewedBy: 'ai',
      reviewedAt: now,
      rewardedTokens: 0,
    };
    return { task, creator };
  }

  const rule = task.reviewRule || { mode: 'ai_auto', criteriaPrompt: '', mustContainAny: [] };
  if (rule.mode === 'manual') {
    task.status = 'reviewing';
    task.reviewResult = {
      passed: false,
      statusText: '待审核',
      internalNote: `待运营专家人工复核（规则：${rule.criteriaPrompt || '按人工标准确认'}）`,
      reviewedBy: 'expert',
      reviewedAt: now,
      rewardedTokens: 0,
    };
    return { task, creator };
  }

  const mustKeywords = Array.isArray(rule.mustContainAny)
    ? rule.mustContainAny.map((k) => String(k || '').trim()).filter(Boolean)
    : [];
  if (mustKeywords.length > 0 && basic.cleanText) {
    const matched = mustKeywords.some((kw) => basic.cleanText.includes(kw));
    if (!matched) {
      task.status = 'rejected';
      task.reviewResult = {
        passed: false,
        statusText: '请紧扣当前任务重点再补充一句具体感受后提交',
        internalNote: `未命中任务指定要点词（${mustKeywords.join(' / ')}）`,
        reviewedBy: 'ai',
        reviewedAt: now,
        rewardedTokens: 0,
      };
      return { task, creator };
    }
  }

  const llmRes = await runOptionalLlmReview({
    task,
    inputText: basic.cleanText,
    imageUrls: basic.cleanUrls,
    audioUrl: basic.cleanAudioUrl,
    audioDurationSec: basic.cleanAudioSec,
    llmConfig,
  });

  if (llmRes && !llmRes.passed) {
    task.status = 'rejected';
    task.reviewResult = {
      passed: false,
      statusText: llmRes.publicTip || '内容还差一点细节，补充后重新提交即可',
      internalNote: llmRes.internalNote || 'AI 审核判定需补充',
      reviewedBy: 'ai',
      reviewedAt: now,
      rewardedTokens: 0,
    };
    return { task, creator };
  }

  // If no external LLM reviewed the submission and text-only answer is vague/low-detail,
  // auto-handoff to human approval instead of rubber-stamping in 1.8s.
  if (!llmRes && task.requirements?.requireTextOrVoice && !basic.cleanAudioUrl) {
    const spec = checkTextSpecificity(basic.cleanText || basic.cleanAsrTranscript);
    if (spec.lowDetail) {
      task.status = 'reviewing';
      task.reviewResult = {
        passed: false,
        statusText: '待审核',
        internalNote: `【AI 初审存疑 · 已自动转人工审批】图片已传 ${basic.cleanUrls.length} 张；${spec.reason}。请在后台查看原图与原话后决定通过或退回。`,
        reviewedBy: 'expert',
        reviewedAt: now,
        rewardedTokens: 0,
      };
      return { task, creator };
    }
  }

  const minImg = task.requirements?.requireImage ? Math.max(1, Number(task.requirements?.minImages || 1)) : 0;
  const imgSummary = minImg > 0 ? `已传 ${basic.cleanUrls.length}/${minImg} 张实拍图` : `附带 ${basic.cleanUrls.length} 张图`;
  const contentSummary = basic.cleanAudioUrl
    ? `原声语音 ${basic.cleanAudioSec}s${basic.cleanText ? ` + 文字 ${basic.cleanText.length} 字` : ''}`
    : `文字 ${basic.cleanText.length} 字`;

  const rewarded = await grantMicroTaskReward({ task, creator, db });
  task.status = 'approved';
  task.reviewResult = {
    passed: true,
    statusText: '审核通过',
    internalNote:
      llmRes?.internalNote ||
      `【图片核验】${imgSummary}；【内容核验】${contentSummary}；【结论】AI 自动按规则初审通过（运营可随时人工复核或撤销退回）。`,
    reviewedBy: 'ai',
    reviewedAt: now,
    rewardedTokens: rewarded,
  };
  return { task, creator };
}

/**
 * 严格顺序即时提交引擎：
 * 1) 立即校验基础必填项（支持图片 + 文字或原声语音直交），不缺项即刻置为「待审核 (reviewing)」并自动解锁下一题；
 * 2) 若该任务为 ai_auto 模式，后台异步 1.8 秒后自动流转为「审核通过 (+积分)」或「需补充」；
 * 3) 若该任务为 manual 模式，持续保持「待审核」等待运营人工复核，完全不阻塞用户做下一题。
 */
export async function submitMicroTaskInstantAndAdvance({
  task,
  creator,
  org,
  db,
  saveDb,
  imageUrls,
  inputText,
  audioUrl,
  audioDurationSec,
  asrTranscript,
  creatorNote,
  llmConfig,
  asyncDelayMs = 1800,
  awaitBackgroundAsr = false,
}) {
  if (task.status !== 'pending' && task.status !== 'rejected') {
    return {
      accepted: false,
      error:
        task.status === 'approved'
          ? '该任务已审核通过，无需重复提交'
          : '该任务已在审核中，请勿重复提交',
    };
  }

  // v3.1.0 Branch persona_discovery directly to AI auto-eval (never enters manual review queue!)
  if (task.taskKind === 'persona_discovery') {
    const personaResult = await evaluatePersonaDiscoverySubmission({
      task,
      creator,
      db,
      inputText,
      audioUrl,
      audioDurationSec,
      asrTranscript,
      llmConfig,
    });
    const nextPersonaRes = ensureOrPickPersonaDiscoveryTask({
      creator,
      db,
      dateStr: getTodayDateStr(),
    });
    const bundle = await getCreatorMicroTaskBundle(creator, org, db);
    saveDb();
    return {
      accepted: true,
      personaResult,
      submittedTask: sanitizeMicroTaskForCreator(task, db),
      nextTask: sanitizeMicroTaskForCreator(nextPersonaRes.task, db),
      bundle,
      creator,
    };
  }

  const now = getBeijingNow().label;
  const basic = validateBasicSubmission({
    task,
    imageUrls,
    inputText,
    audioUrl,
    audioDurationSec,
    asrTranscript,
  });
  if (!basic.ok) {
    return { accepted: false, error: basic.error };
  }

  // Re-submission guard & revision history snapshot for rejected tasks
  if (task.status === 'rejected' && task.submission) {
    const prevImages = Array.isArray(task.submission.imageUrls)
      ? task.submission.imageUrls.map(String).filter(Boolean)
      : [];
    const prevText = String(task.submission.inputText || '').trim();
    const prevAudio = String(task.submission.audioUrl || '').trim();
    const sameImages =
      prevImages.length === basic.cleanUrls.length &&
      prevImages.every((u, idx) => u === basic.cleanUrls[idx]);
    const sameText = prevText === basic.cleanText;
    const sameAudio = prevAudio === basic.cleanAudioUrl;
    if (sameImages && sameText && sameAudio) {
      return {
        accepted: false,
        error: '请先按未通过理由更换照片或修改内容后再提交',
      };
    }

    task.revisionHistory = Array.isArray(task.revisionHistory) ? task.revisionHistory : [];
    const nextRound = Number(task.resubmitCount || task.revisionHistory.length) + 1;
    task.revisionHistory.push({
      round: nextRound,
      previousSubmission: {
        imageUrls: [...prevImages],
        inputText: prevText,
        ...(prevAudio
          ? {
              audioUrl: prevAudio,
              audioDurationSec: Number(task.submission.audioDurationSec || 1),
            }
          : {}),
        ...(task.submission.asrTranscript ? { asrTranscript: task.submission.asrTranscript } : {}),
        submittedAt: String(task.submission.submittedAt || ''),
      },
      rejectedReason: String(task.reviewResult?.statusText || '').trim(),
      reviewerName: String(task.reviewResult?.reviewerName || '运营审核员').trim(),
      reviewedAt: String(task.reviewResult?.reviewedAt || '').trim(),
      ...(task.reviewResult?.feedbackAudioUrl
        ? { feedbackAudioUrl: task.reviewResult.feedbackAudioUrl }
        : {}),
    });
    task.revisionHistory = task.revisionHistory.slice(-20);
    task.resubmitCount = nextRound;
  }

  const cleanCreatorNote = sliceChars(String(creatorNote || '').trim(), 0, 200);
  task.submission = {
    imageUrls: basic.cleanUrls,
    inputText: basic.cleanText,
    ...(basic.cleanAudioUrl
      ? { audioUrl: basic.cleanAudioUrl, audioDurationSec: basic.cleanAudioSec }
      : {}),
    ...(basic.cleanAsrTranscript ? { asrTranscript: basic.cleanAsrTranscript } : {}),
    ...(cleanCreatorNote ? { creatorNote: cleanCreatorNote } : {}),
    submittedAt: now,
  };
  delete task.draftSubmission;
  // Mandatory 100% human review: every submission enters 'reviewing' and waits for operator decision.
  task.reviewRule = {
    ...(task.reviewRule || {}),
    mode: 'manual',
    criteriaPrompt:
      task.reviewRule?.criteriaPrompt ||
      '人工核验实拍图清晰真实、口语/文字包含具体体验细节后通过。',
    mustContainAny: Array.isArray(task.reviewRule?.mustContainAny)
      ? task.reviewRule.mustContainAny
      : [],
  };
  task.status = 'reviewing';
  task.aiPreReview = {
    status: 'pending',
    suggestedDecision: 'approve',
    score: 0,
    summary: 'AI 正在后台预审素材',
    opinion: '',
    checklist: [],
    visionReserved: true,
    usedLlm: false,
    llmProvider: 'pending',
    submissionAt: task.submission?.submittedAt || now,
    generatedAt: now,
  };
  task.reviewResult = {
    passed: false,
    statusText: '待审核',
    internalNote: '已提交，等待审核员人工审批',
    reviewedBy: 'expert',
    reviewedAt: now,
    rewardedTokens: 0,
  };

  const nextTask = await spawnOrAdvanceNextMicroTask(creator, org, db, task.id);
  const bundle = await getCreatorMicroTaskBundle(creator, org, db, nextTask.id);
  saveDb();

  // Silent background transcription + AI pre-review (never blocks blogger submit)
  const triggerPreReview = () =>
    runAiPreReviewForTask({ task, creator, org, db, saveDb }).catch((err) => {
      console.warn('[microTaskEngine] background AI pre-review skipped:', err?.message);
    });

  if (task.submission?.audioUrl && !String(task.submission.asrTranscript || '').trim()) {
    task.submission.asrStatus = 'pending';
    saveDb();
    const asrPromise = ensureTaskAudioTranscribed({ task, db, saveDb })
      .catch((err) => {
        console.warn('[microTaskEngine] background audio ASR skipped:', err?.message);
      })
      .finally(() => triggerPreReview());
    if (awaitBackgroundAsr) {
      await asrPromise;
    }
  } else {
    const prePromise = triggerPreReview();
    if (awaitBackgroundAsr) {
      await prePromise;
    }
  }

  return {
    accepted: true,
    submittedTask: sanitizeMicroTaskForCreator(task, db),
    nextTask: sanitizeMicroTaskForCreator(nextTask, db),
    bundle,
    creator,
  };
}

/**
 * 审核前撤回修改（v2.4.0）：仅允许处于 reviewing 状态的任务撤回，原图原文字回填到草稿
 */
export function withdrawReviewingMicroTask({ task }) {
  if (!task) {
    throw new HttpError(404, '未找到对应任务');
  }
  if (task.status !== 'reviewing') {
    throw new HttpError(409, '该任务刚刚已审核完毕，无法撤回，请刷新查看最新状态');
  }
  const restoredSubmission = {
    imageUrls: Array.isArray(task.submission?.imageUrls) ? [...task.submission.imageUrls] : [],
    inputText: String(task.submission?.inputText || ''),
    audioUrl: String(task.submission?.audioUrl || ''),
    audioDurationSec: Number(task.submission?.audioDurationSec || 0),
    asrTranscript: String(task.submission?.asrTranscript || ''),
    creatorNote: String(task.submission?.creatorNote || ''),
  };
  task.draftSubmission = restoredSubmission;
  task.status = 'pending';
  delete task.submission;
  delete task.reviewResult;
  return { task, restoredSubmission };
}

/**
 * 每日限 1 次换题权（v2.4.0）：避免被打回或场景受限任务卡死博主
 */
export async function swapMicroTaskOncePerDay({ task, creator, org, db, reason = '' }) {
  if (!task) {
    throw new HttpError(404, '未找到对应任务');
  }
  if (task.status !== 'rejected' && task.status !== 'pending') {
    throw new HttpError(400, '仅待提交或审核未通过的任务支持换题');
  }
  const todayStr = getTodayDateStr();
  if (creator.lastTaskSwapDate === todayStr) {
    throw new HttpError(429, '今日 1 次换题机会已使用，明天 0 点自动恢复');
  }
  const now = getBeijingNow().label;
  task.status = 'skipped';
  task.skippedAt = now;
  task.skippedReason = sliceChars(String(reason || '今日不便拍摄该场景，博主申请换题').trim(), 0, 120);
  creator.lastTaskSwapDate = todayStr;

  const { dateStr } = await ensureCreatorDailyData(creator, org, db);
  const pendingCandidates = (db.microTasks || [])
    .filter((t) => t.creatorId === creator.id && t.dateStr === dateStr && t.id !== task.id && t.status === 'pending')
    .sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0));

  // Prefer a desk/text-friendly alternative task if available
  const preferred =
    pendingCandidates.find((t) => !t.requirements?.requireImage) ||
    pendingCandidates.find((t) => /桌面|手边|口述|回答|打字/.test(`${t.title}${t.instruction}`)) ||
    pendingCandidates[0] ||
    (await spawnOrAdvanceNextMicroTask(creator, org, db, task.id));

  return { skippedTask: task, nextTask: preferred };
}

function revokeMicroTaskRewardIfGranted({ task, creator }) {
  if (!task.rewardGranted) return 0;
  const now = getBeijingNow().label;
  const grantedAmount = Number(task.reviewResult?.rewardedTokens || task.rewardTokens || 0);
  task.rewardGranted = false;
  if (grantedAmount > 0) {
    creator.tokenBalance = Math.max(0, Number(creator.tokenBalance || 0) - grantedAmount);
    creator.tokenLedger = creator.tokenLedger || [];
    creator.tokenLedger.unshift({
      id: makeId('tl'),
      time: now,
      delta: -grantedAmount,
      reason: `任务退回重做扣回「${sliceChars(task.title, 0, 18)}」`,
      pool: 'personal',
    });
    creator.tokenLedger = creator.tokenLedger.slice(0, 50);
  }
  return grantedAmount;
}

export async function adminReviewMicroTask({
  task,
  creator,
  db,
  saveDb = null,
  decision,
  publicFeedback,
  internalNote,
  feedbackAudioUrl,
  reviewerName,
}) {
  const now = getBeijingNow().label;
  const cleanReviewer = String(reviewerName || '运营审核员').trim();
  const rawAudio = String(feedbackAudioUrl || '').trim();
  const cleanFeedbackAudioUrl =
    /^\/uploads\/audio\//.test(rawAudio) || /^https?:\/\//i.test(rawAudio) ? rawAudio : '';

  const recordConsistencyLog = (humanDecision, humanOpinionText) => {
    if (!task.aiPreReview || task.aiPreReview.status !== 'ready') return;
    db.reviewConsistencyLogs = Array.isArray(db.reviewConsistencyLogs)
      ? db.reviewConsistencyLogs
      : [];
    const aiDecision = task.aiPreReview.suggestedDecision === 'reject' ? 'reject' : 'approve';
    const aiOpinion = String(task.aiPreReview.opinion || '').trim();
    const humanOpinion = String(humanOpinionText || '').trim();
    db.reviewConsistencyLogs.push({
      id: makeId('rcl'),
      taskId: task.id,
      creatorId: creator.id,
      creatorName: creator.name,
      orgId: creator.orgId || 'org-individual',
      aiDecision,
      humanDecision,
      decisionAgreed: aiDecision === humanDecision,
      aiOpinion,
      humanOpinion,
      opinionEdited: Boolean(humanOpinion && aiOpinion && humanOpinion !== aiOpinion),
      aiUsedLlm: Boolean(task.aiPreReview.usedLlm),
      reviewerName: cleanReviewer,
      reviewedAt: now,
    });
    db.reviewConsistencyLogs = db.reviewConsistencyLogs.slice(-2000);
  };

  const appendLearningSample = (finalDecision, finalFeedback) => {
    db.reviewLearningSamples = Array.isArray(db.reviewLearningSamples)
      ? db.reviewLearningSamples
      : [];
    db.reviewLearningSamples.unshift({
      id: makeId('rls'),
      taskId: task.id,
      creatorId: creator.id,
      creatorName: creator.name,
      taskTitle: task.title,
      taskInstruction: task.instruction,
      submittedImages: Array.isArray(task.submission?.imageUrls)
        ? [...task.submission.imageUrls]
        : [],
      submittedText: String(
        task.submission?.inputText || task.submission?.asrTranscript || ''
      ).trim(),
      submittedAudioUrl: String(task.submission?.audioUrl || '').trim(),
      decision: finalDecision,
      feedbackText: String(finalFeedback || '').trim(),
      feedbackAudioUrl: cleanFeedbackAudioUrl,
      reviewerName: cleanReviewer,
      createdAt: now,
    });
    db.reviewLearningSamples = db.reviewLearningSamples.slice(0, 1000);
    recordEvolutionSample(
      {
        stage: 'task_review',
        editType:
          task.aiPreReview?.suggestedDecision &&
          task.aiPreReview.suggestedDecision !== finalDecision
            ? 'review_override'
            : 'review_confirm',
        orgId: creator?.orgId || '',
        creatorId: creator.id,
        creatorName: creator.name,
        entityId: task.id,
        actor: cleanReviewer,
        inputContext: {
          taskTitle: task.title,
          taskInstruction: task.instruction,
          submittedText: String(
            task.submission?.inputText || task.submission?.asrTranscript || ''
          ).trim(),
          imageCount: Array.isArray(task.submission?.imageUrls)
            ? task.submission.imageUrls.length
            : 0,
        },
        aiOriginal: task.aiPreReview || null,
        before: task.aiPreReview || null,
        userInstruction: String(finalFeedback || finalDecision).trim(),
        after: {
          decision: finalDecision,
          feedbackText: String(finalFeedback || '').trim(),
        },
      },
      { db }
    );
  };

  if (decision === 'approve') {
    if (!task.submission) {
      throw new HttpError(400, '该任务尚未收到博主提交，无法审核通过');
    }
    if (task.status === 'approved') {
      return { task, creator };
    }
    if (task.submission?.audioUrl && !String(task.submission.asrTranscript || '').trim()) {
      await ensureTaskAudioTranscribed({ task, db });
    }
    const approveNote = cleanChineseSpeechSpacing(publicFeedback || '');
    task.status = 'approved';
    const rewardRes = await grantMicroTaskReward({ task, creator, db, saveDb });
    const rewarded = typeof rewardRes === 'object' ? rewardRes.reward : rewardRes;
    const generatedPost = typeof rewardRes === 'object' ? rewardRes.generatedPost || null : null;
    task.reviewResult = {
      passed: true,
      statusText: '已审核通过',
      internalNote: String(
        internalNote || approveNote || `${cleanReviewer}人工审核通过并确认发放积分`
      ).trim(),
      reviewedBy: 'expert',
      reviewerName: cleanReviewer,
      ...(cleanFeedbackAudioUrl ? { feedbackAudioUrl: cleanFeedbackAudioUrl } : {}),
      reviewedAt: now,
      rewardedTokens: rewarded,
    };
    recordConsistencyLog('approve', approveNote || internalNote || '已审核通过');
    appendLearningSample('approve', approveNote || internalNote || '已审核通过');
    return { task, creator, generatedPost };
  }

  const wasApproved = task.status === 'approved';
  const revoked = revokeMicroTaskRewardIfGranted({ task, creator });
  const rejectFeedback =
    cleanChineseSpeechSpacing(publicFeedback || '') ||
    '请按任务说明补充更清晰的实拍图或真实体验后再重新提交';
  task.status = 'rejected';
  if (wasApproved) {
    const hasOtherApprovedToday = (db.microTasks || []).some(
      (t) =>
        t.id !== task.id &&
        t.creatorId === creator.id &&
        t.dateStr === task.dateStr &&
        t.status === 'approved'
    );
    if (!hasOtherApprovedToday && creator.taskExecution) {
      creator.taskExecution.weeklyCompleted = Math.max(
        0,
        Number(creator.taskExecution.weeklyCompleted || 0) - 1
      );
    }
  }
  task.reviewResult = {
    passed: false,
    statusText: rejectFeedback,
    internalNote: String(
      internalNote ||
        (revoked > 0
          ? `${cleanReviewer}人工复核打回重做（已自动扣回原发放的 ${revoked} 积分）`
          : `${cleanReviewer}人工审核未通过，已打回重做`)
    ).trim(),
    reviewedBy: 'expert',
    reviewerName: cleanReviewer,
    ...(cleanFeedbackAudioUrl ? { feedbackAudioUrl: cleanFeedbackAudioUrl } : {}),
    reviewedAt: now,
    rewardedTokens: 0,
  };
  recordConsistencyLog('reject', rejectFeedback);
  appendLearningSample('reject', rejectFeedback);
  return { task, creator };
}

export function buildAiMicroTaskSuggestion({ creator, org, topicHint, dateStr }) {
  const nicheText = String(creator?.niche || '').trim();
  const personaText = String(creator?.personaNotes || '').trim();
  const lastFeedback = String(creator?.opsFeedbackNotes?.[0]?.note || '').trim();
  const boundaries = creator?.onboardingProfile?.boundaries || null;
  const canShowFace = boundaries ? Boolean(boundaries.canShowFace) : true;
  const canRecordVoice = boundaries ? Boolean(boundaries.canRecordVoice) : true;
  const canShootWorkplace = boundaries ? Boolean(boundaries.canShootWorkplace) : true;

  const kw = String(
    topicHint ||
      creator?.accountPlan?.contentPillars?.[0]?.title ||
      nicheText ||
      org?.seoKeywords?.[0] ||
      '日常分享'
  )
    .split(/[/、，,｜|]/)[0]
    .replace(/^#/, '')
    .trim();
  const roleShort = (
    creator?.onboardingProfile?.occupationDetail ||
    creator?.roleTitle ||
    '日常博主'
  )
    .split('·')[0]
    .trim();
  const defaultMode = creator?.defaultReviewMode === 'ai_auto' ? 'ai_auto' : 'manual';
  const feedbackSuffix = lastFeedback ? `（结合昨日复盘重点：${lastFeedback}）` : '';
  const personaSuffix = personaText ? `；保持你的人设特点：${sliceChars(personaText, 0, 32)}` : '';
  const photoBoundaryNote = canShowFace ? '不用精致摆拍' : '全程不露脸，拍手部/桌面物品近景即可';
  const sceneText = canShootWorkplace ? '产品、工具或日常工作使用场景' : '家里手边日常物品或窗边桌面';
  const voiceAction = canRecordVoice ? '语音或打字说 1 句' : '直接打字写 1 句（无需录音）';
  const voiceTitleWord = canRecordVoice ? '语音说' : '打字写';

  const templates = [
    {
      title: lastFeedback
        ? `按昨日复盘拍 1 张「${kw}」实拍原图，${voiceTitleWord} 1 句真实体验`
        : `拍 1 张「${kw}」随手实拍图，${voiceTitleWord} 1 句最真实的体验`,
      instruction: `${photoBoundaryNote}，直接把手边与「${kw}」相关的${sceneText}拍 1 张原图，顺带${voiceAction}你作为${roleShort}最直观的感受${personaSuffix}${feedbackSuffix}。`,
      rewardTokens: 35,
      requirements: {
        requireImage: true,
        minImages: 1,
        maxImages: 3,
        requireTextOrVoice: true,
        minChars: 8,
      },
      reviewRule: {
        mode: defaultMode,
        criteriaPrompt: `核验需上传至少1张与「${kw}」相关的真实生活实拍图（排除网图、二维码截图），文字/原声需有真实使用体验${lastFeedback ? `，且呼应复盘方向：${lastFeedback}` : ''}。`,
        mustContainAny: [],
      },
      contextUsed: {
        dateStr: dateStr || getTodayDateStr(),
        niche: nicheText || kw,
        personaNotes: personaText,
        lastReviewNote: lastFeedback,
      },
    },
    {
      title: `${canRecordVoice ? '用语音/打字' : '直接打字'}回答 1 个「${kw}」新手最常踩的坑`,
      instruction: `像跟朋友聊天一样，${canRecordVoice ? '用 1~2 句大白话' : '直接打字写 1~2 句大白话（无需录音）'}提醒大家在「${kw}」这件事上最容易花冤枉钱的地方${personaSuffix}${feedbackSuffix}。`,
      rewardTokens: 45,
      requirements: {
        requireImage: false,
        minImages: 0,
        maxImages: 2,
        requireTextOrVoice: true,
        minChars: 12,
      },
      reviewRule: {
        mode: defaultMode,
        criteriaPrompt: `核验需提交自然口语避坑提醒（${canRecordVoice ? '语音原声或至少12字文字' : '至少12字真实文字'}），具备具体细节、无官方套话或违规词${lastFeedback ? `，参考复盘：${lastFeedback}` : ''}。`,
        mustContainAny: [],
      },
      contextUsed: {
        dateStr: dateStr || getTodayDateStr(),
        niche: nicheText || kw,
        personaNotes: personaText,
        lastReviewNote: lastFeedback,
      },
    },
  ];
  return lastFeedback ? templates[0] : templates[Math.floor(Math.random() * templates.length)];
}

export async function createOrUpdateXhsPost({ db, creator, org, payload }) {
  db.xhsPosts = db.xhsPosts || [];
  const dateStr = String(payload.dateStr || getTodayDateStr()).trim();
  const postMode = payload.postMode === 'guided_write' ? 'guided_write' : 'ready_post';
  const title = String(payload.title || '').trim() || `今日真实分享｜${creator.name}的日常记录`;
  const forceCreateNew = Boolean(payload.forceCreateNew) && !payload.id;
  const existing = payload.id
    ? db.xhsPosts.find((p) => p.id === payload.id)
    : forceCreateNew
      ? null
      : db.xhsPosts.find(
          (p) =>
            p.creatorId === creator.id &&
            p.dateStr === dateStr &&
            p.publishStatus !== 'monitored_published'
        );
  if (payload.id && existing && existing.creatorId !== creator.id) {
    throw new HttpError(403, '当前账号无权修改其他博主的笔记');
  }
  const nextStatus = payload.publishStatus || existing?.publishStatus || 'ready';
  if (nextStatus === 'ready' && [...title].length > 20) {
    throw new HttpError(
      400,
      `小红书标题上限为 20 字（当前 ${[...title].length} 字），请精简后再确认下发`
    );
  }
  const hasExplicitSourceTaskIds = Array.isArray(payload.sourceTaskIds);
  if (hasExplicitSourceTaskIds) {
    const taskMap = new Map((db.microTasks || []).map((t) => [t.id, t]));
    for (const raw of payload.sourceTaskIds) {
      const tid = String(raw || '').trim();
      if (!tid) continue;
      const task = taskMap.get(tid);
      if (!task || task.creatorId !== creator.id) {
        throw new HttpError(400, '关联的任务不存在或不属于当前博主');
      }
    }
  }

  const body = String(payload.body || '').trim();
  const writingGuide = String(payload.writingGuide || '').trim();
  const tags = Array.isArray(payload.tags)
    ? payload.tags.map((t) => (String(t).startsWith('#') ? String(t) : `#${t}`)).filter(Boolean)
    : String(payload.tagsText || '')
        .split(/[\s,，]+/)
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`));
  const selectedImages = Array.isArray(payload.imageUrls)
    ? payload.imageUrls.map(String).filter(Boolean).slice(0, 6)
    : [];
  const coverHeadline =
    String(payload.coverHeadline || '').trim() ||
    `${sliceChars(title, 0, 9)} / ${sliceChars(title, 9, 18) || '真实体验记录'}`;
  const subline = (tags[0] || creator?.niche || org?.seoKeywords?.[0] || '真实实测').replace(/^#/, '');

  const postId = existing?.id || payload.id || makeId('xhs');

  let finalImageUrls = [...selectedImages];
  const rawCoverImageUrl =
    existing?.rawCoverImageUrl ||
    (selectedImages[0] && !selectedImages[0].includes('/uploads/posters/poster-')
      ? selectedImages[0]
      : '');
  let coverUrl = selectedImages[0] || payload.coverUrl || existing?.coverUrl || '';

  if (payload.restoreRawCover && rawCoverImageUrl && finalImageUrls.length > 0) {
    finalImageUrls = [rawCoverImageUrl, ...finalImageUrls.slice(1).filter((u) => u !== rawCoverImageUrl)];
    coverUrl = rawCoverImageUrl;
  }

  const shouldRenderCover =
    Boolean(payload.rerenderCover) ||
    (postMode === 'ready_post' && finalImageUrls.length === 0 && !coverUrl);

  let renderedCoverMeta = null;
  if (shouldRenderCover) {
    const basePhoto = rawCoverImageUrl || selectedImages[0] || '';
    const firstLocalPath = basePhoto ? resolveLocalUploadPath(basePhoto) : null;
    const requestedTpl = String(
      payload.coverTemplateId || creator.preferredCoverTemplate || ''
    ).trim();
    try {
      if (isValidCardTemplateId(requestedTpl)) {
        const bodyLines = String(body || existing?.body || '')
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('#'))
          .slice(0, 6);
        const cardPayload = {
          title: sliceChars(title || existing?.title || '重点整理', 0, 24),
          subtitle: coverHeadline.replace(/[/／]/g, ' · '),
          lines: bodyLines.length > 0 ? bodyLines : [sliceChars(title || coverHeadline, 0, 30)],
          listStyle: /酸|步骤|指南|攻略|用法/.test(`${title} ${body}`) ? 'steps' : 'bullets',
          imageUrls: basePhoto && !basePhoto.includes('/posters/') ? [basePhoto] : [],
          quantChips: (existing?.factPack?.quantitativeParams || []).slice(0, 4),
          authorHandle: creator.xhsHandle || '',
        };
        const card = await renderHtmlCardToImage({
          templateId: requestedTpl,
          payload: cardPayload,
          postId,
          slideIndex: 1,
        });
        coverUrl = card.url;
        renderedCoverMeta = {
          slideId: 'slide-1',
          url: card.url,
          source: 'code_card',
          isAiGenerated: false,
          templateId: card.templateId,
          renderer: card.renderer,
          role: 'cover',
          cardPayload,
          rawSourceUrl: basePhoto || '',
          revisionHistory: [],
        };
        if (payload.rerenderCover && finalImageUrls.length > 0) {
          finalImageUrls = [card.url, ...finalImageUrls.slice(1)];
        } else {
          finalImageUrls = [card.url, ...finalImageUrls.filter((u) => u !== card.url)];
        }
      } else {
        const poster = await renderServerPoster({
          taskId: postId,
          photoFilePath: firstLocalPath,
          headline: coverHeadline,
          subline,
          authorHandle: creator.xhsHandle,
          theme: payload.coverTheme || 'rose',
          totalSlides: Math.max(1, finalImageUrls.length || 1),
          slideIndex: 1,
        });
        coverUrl = poster.url;
        if (payload.rerenderCover && finalImageUrls.length > 0) {
          finalImageUrls = [poster.url, ...finalImageUrls.slice(1)];
        } else {
          finalImageUrls = [poster.url, ...finalImageUrls.filter((u) => u !== poster.url)];
        }
      }
    } catch (err) {
      console.warn('[createOrUpdateXhsPost] poster render skipped:', err?.message);
    }
  } else if (finalImageUrls.length === 0 && coverUrl) {
    finalImageUrls = [coverUrl];
  }

  const now = getBeijingNow().label;
  const latestExisting = forceCreateNew
    ? db.xhsPosts.find((p) => p.id === postId) || null
    : db.xhsPosts.find((p) => p.id === postId) ||
      db.xhsPosts.find(
        (p) =>
          p.creatorId === creator.id &&
          p.dateStr === dateStr &&
          p.publishStatus !== 'monitored_published'
      ) ||
      existing;
  const resolvedPostId = latestExisting?.id || postId;

  const nextVisualItems = (() => {
    const incoming = Array.isArray(payload.visualItems)
      ? payload.visualItems
      : Array.isArray(latestExisting?.visualItems)
        ? latestExisting.visualItems
        : null;
    if (!incoming && !renderedCoverMeta) return undefined;
    const byUrl = new Map((incoming || []).filter((v) => v && v.url).map((v) => [v.url, v]));
    return finalImageUrls.slice(0, 6).map((url, idx) => {
      if (idx === 0 && renderedCoverMeta && url === renderedCoverMeta.url) {
        return renderedCoverMeta;
      }
      return (
        byUrl.get(url) || {
          url,
          source: url.includes('/uploads/posters/') ? 'card' : 'raw_photo',
          isAiGenerated: false,
          templateId: 'none',
        }
      );
    });
  })();

  const post = {
    ...(latestExisting || {}),
    id: resolvedPostId,
    creatorId: creator.id,
    dateStr,
    postMode,
    writingGuide,
    headlineNotice:
      String(payload.headlineNotice || '').trim() ||
      (postMode === 'guided_write' ? '今天这样写并发布小红书' : '今天为你准备好的小红书笔记'),
    title,
    alternativeTitles: [title],
    coverHeadline,
    body,
    tags: tags.length > 0 ? tags : ['#真实分享', '#日常记录'],
    coverUrl: finalImageUrls[0] || coverUrl,
    imageUrls: finalImageUrls.slice(0, 6),
    ...(nextVisualItems ? { visualItems: nextVisualItems } : {}),
    ...(payload.contentFormat === 'video_script' || payload.contentFormat === 'image_post'
      ? { contentFormat: payload.contentFormat }
      : {}),
    ...(payload.videoScript !== undefined
      ? { videoScript: payload.videoScript || null }
      : {}),
    ...(payload.bodyMode ? { bodyMode: payload.bodyMode } : {}),
    ...(payload.commentFlywheel !== undefined ? { commentFlywheel: payload.commentFlywheel } : {}),
    ...(payload.harnessReport !== undefined ? { harnessReport: payload.harnessReport } : {}),
    sourceTaskIds: Array.isArray(latestExisting?.sourceTaskIds)
      ? [...latestExisting.sourceTaskIds]
      : [],
    publishStatus: nextStatus,
    confirmedAt:
      nextStatus === 'ready' ? latestExisting?.confirmedAt || now : latestExisting?.confirmedAt,
    claimedAt: payload.claimedAt ?? latestExisting?.claimedAt,
    monitoredPublishedAt: payload.monitoredPublishedAt ?? latestExisting?.monitoredPublishedAt,
    reviewNote: payload.reviewNote ?? latestExisting?.reviewNote,
    updatedAt: now,
  };
  if (hasExplicitSourceTaskIds) {
    syncPostTaskLinkage({
      db,
      post,
      creatorId: creator.id,
      nextSourceTaskIds: payload.sourceTaskIds,
    });
  }

  if (
    latestExisting &&
    latestExisting.publishStatus !== 'planned' &&
    (String(latestExisting.title || '') !== title ||
      String(latestExisting.body || '') !== body)
  ) {
    if (!post.aiOriginalSnapshot) {
      post.aiOriginalSnapshot = {
        title: String(latestExisting.title || ''),
        body: String(latestExisting.body || ''),
        coverHeadline: String(latestExisting.coverHeadline || ''),
        tags: Array.isArray(latestExisting.tags) ? [...latestExisting.tags] : [],
        capturedAt: latestExisting.aiGeneratedAt || latestExisting.updatedAt || now,
      };
    }
    const editActor = String(payload.actor || '运营手动编辑').trim();
    post.aiRevisionHistory = Array.isArray(post.aiRevisionHistory)
      ? post.aiRevisionHistory
      : [];
    post.aiRevisionHistory.push({
      id: makeId('rev'),
      at: now,
      actor: editActor,
      agentName: '运营手动编辑',
      targetSection:
        String(latestExisting.title || '') !== title &&
        String(latestExisting.body || '') !== body
          ? 'all'
          : String(latestExisting.title || '') !== title
            ? 'title'
            : 'body',
      instruction: '运营手动编辑保存笔记',
      rewrittenBy: 'manual_edit',
      prevTitle: String(latestExisting.title || ''),
      nextTitle: title,
      prevBodyLen: [...String(latestExisting.body || '')].length,
      nextBodyLen: [...body].length,
      prevBodyPreview: sliceChars(String(latestExisting.body || ''), 0, 80),
    });
    post.aiRevisionHistory = post.aiRevisionHistory.slice(-50);
    recordEvolutionSample(
      {
        stage: 'note_manual_edit',
        editType: 'manual_edit',
        orgId: org?.id || creator?.orgId || '',
        creatorId: creator.id,
        creatorName: creator.name || '',
        entityId: post.id,
        actor: editActor,
        inputContext: {
          contentFormat: post.contentFormat || 'image_post',
          dateStr,
        },
        aiOriginal: post.aiOriginalSnapshot,
        before: {
          title: String(latestExisting.title || ''),
          body: String(latestExisting.body || ''),
        },
        userInstruction: '运营手动编辑保存笔记',
        after: { title, body },
      },
      { db }
    );
  }

  const idx = forceCreateNew
    ? db.xhsPosts.findIndex((p) => p.id === resolvedPostId)
    : db.xhsPosts.findIndex(
        (p) =>
          p.id === resolvedPostId ||
          (!payload.id &&
            p.creatorId === creator.id &&
            p.dateStr === dateStr &&
            p.publishStatus !== 'monitored_published')
      );
  if (idx >= 0) {
    db.xhsPosts[idx] = post;
  } else {
    db.xhsPosts.unshift(post);
  }
  return post;
}
