import { HttpError } from './utils/http.mjs';
import { getBeijingNow, getDateStrWithOffset, getTodayDateStr } from './utils/time.mjs';
import { makeId, sliceChars } from './utils/ids.mjs';

export { getBeijingNow, getTodayDateStr, getDateStrWithOffset };

export function isMcnOrg(org) {
  return Boolean(org && org.orgType === 'mcn');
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

export function cleanChineseSpeechSpacing(input) {
  let s = String(input || '').trim();
  if (!s) return '';
  for (let i = 0; i < 3; i += 1) {
    s = s.replace(
      /([\u4e00-\u9fa5，。！？、；：（）「」])\s+([\u4e00-\u9fa5，。！？、；：（）「」])/g,
      '$1$2'
    );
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

export function extractCompleteClause(rawText, maxLen = 34) {
  const clean = cleanChineseSpeechSpacing(rawText).replace(/^["'「『]+|["'」』]+$/g, '');
  if (!clean) return '';
  if ([...clean].length <= maxLen) return clean;
  const parts = clean.split(/[，。！？；\n]/).map((x) => x.trim()).filter(Boolean);
  if (parts[0] && [...parts[0]].length <= maxLen) return parts[0];
  return sliceChars(clean, 0, maxLen).trim();
}

export function buildSanitizedCreatorBriefContext(task) {
  if (!task || typeof task !== 'object') return null;
  const rawCtx =
    task.briefContextForCreator && typeof task.briefContextForCreator === 'object'
      ? task.briefContextForCreator
      : {};
  const topicTitle = rawCtx.topicTitle ? sliceChars(String(rawCtx.topicTitle).trim(), 0, 80) : '';
  const contentDirection = rawCtx.contentDirection
    ? sliceChars(String(rawCtx.contentDirection).trim(), 0, 160)
    : '';
  const keyReminder = rawCtx.keyReminder ? sliceChars(String(rawCtx.keyReminder).trim(), 0, 100) : '';
  if (!topicTitle && !contentDirection && !keyReminder) return null;
  return {
    ...(topicTitle ? { topicTitle } : {}),
    ...(contentDirection ? { contentDirection } : {}),
    ...(keyReminder ? { keyReminder } : {}),
  };
}

function sanitizeSubmissionForCreator(sub) {
  if (!sub || typeof sub !== 'object') return null;
  return {
    imageUrls: Array.isArray(sub.imageUrls) ? sub.imageUrls : [],
    inputText: String(sub.inputText || ''),
    ...(sub.audioUrl ? { audioUrl: sub.audioUrl } : {}),
    ...(sub.audioDurationSec ? { audioDurationSec: Number(sub.audioDurationSec) } : {}),
    ...(sub.asrTranscript ? { asrTranscript: String(sub.asrTranscript) } : {}),
    ...(sub.creatorNote ? { creatorNote: String(sub.creatorNote) } : {}),
    submittedAt: String(sub.submittedAt || ''),
  };
}

export function sanitizeMicroTaskForCreator(task) {
  if (!task) return null;
  const exText = String(task.examples?.text || '').trim();
  const exImages = Array.isArray(task.examples?.imageUrls)
    ? task.examples.imageUrls
        .map((u) => String(u || '').trim())
        .filter((u) => u && (u.startsWith('/uploads/') || /^https?:\/\//i.test(u)))
        .slice(0, 3)
    : [];
  const hasExamples = Boolean(exText || exImages.length > 0);
  const briefCtx = buildSanitizedCreatorBriefContext(task);
  return {
    id: task.id,
    creatorId: task.creatorId,
    dateStr: task.dateStr,
    seqNo: task.seqNo,
    taskKind: 'topic_production',
    title: task.title,
    instruction: task.instruction,
    rewardTokens: Number(task.rewardTokens || 30),
    requirements: task.requirements || {
      requireImage: true,
      minImages: 1,
      maxImages: 3,
      requireTextOrVoice: true,
      minChars: 6,
    },
    ...(briefCtx ? { briefContextForCreator: briefCtx } : {}),
    ...(hasExamples ? { examples: { ...(exText ? { text: exText } : {}), imageUrls: exImages } } : {}),
    status: task.status,
    ...(task.submission ? { submission: sanitizeSubmissionForCreator(task.submission) } : {}),
    ...(task.draftSubmission ? { draftSubmission: sanitizeSubmissionForCreator(task.draftSubmission) } : {}),
    ...(task.reviewResult
      ? {
          reviewResult: {
            passed: Boolean(task.reviewResult.passed),
            statusText: String(task.reviewResult.statusText || ''),
            reviewedAt: String(task.reviewResult.reviewedAt || ''),
            rewardedTokens: Number(task.reviewResult.rewardedTokens || 0),
            ...(task.reviewResult.feedbackAudioUrl
              ? { feedbackAudioUrl: task.reviewResult.feedbackAudioUrl }
              : {}),
          },
        }
      : {}),
    createdAt: task.createdAt || '',
  };
}

export function syncMaterialPoolState(db) {
  let mutated = false;
  const nowLabel = getBeijingNow().label;
  for (const c of db?.creators || []) {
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
  const activePosts = (db?.xhsPosts || []).filter(
    (p) =>
      p &&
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
    unconsumedApprovedTasks: [],
    materialPoolCount: 0,
    activeUnconsumedPost,
  };
}

export async function ensureCreatorDailyData(creator, _org, _db, customDateStr = '') {
  return { dateStr: customDateStr || getTodayDateStr(), mutated: false, creator };
}

export async function getCreatorMicroTaskBundleWithMeta(creator, _org, db, preferredTaskId = '') {
  const dateStr = getTodayDateStr();
  const creatorTasks = (db?.microTasks || [])
    .filter((t) => t && t.creatorId === creator.id && t.taskKind !== 'persona_discovery')
    .sort((a, b) => Number(a.seqNo || 0) - Number(b.seqNo || 0));

  const todayTasks = creatorTasks.filter((t) => t.dateStr === dateStr);
  const approvedTodayCount = todayTasks.filter((t) => t.status === 'approved').length;
  const reviewingTodayCount = todayTasks.filter((t) => t.status === 'reviewing').length;
  const totalApprovedAllTime = creatorTasks.filter((t) => t.status === 'approved').length;
  const earnedTokensToday = todayTasks
    .filter((t) => t.status === 'approved')
    .reduce((sum, t) => sum + Number(t.reviewResult?.rewardedTokens || t.rewardTokens || 0), 0);

  const pendingOrRejected = creatorTasks.filter(
    (t) => t.status === 'pending' || t.status === 'rejected'
  );
  const currentTask =
    (preferredTaskId && pendingOrRejected.find((t) => t.id === preferredTaskId)) ||
    pendingOrRejected.find((t) => t.status === 'rejected') ||
    pendingOrRejected[0] ||
    null;

  const doneTasks = creatorTasks
    .filter((t) => t.status === 'reviewing' || t.status === 'approved' || t.status === 'rejected')
    .slice(0, 40)
    .map((t) => sanitizeMicroTaskForCreator(t));

  return {
    mutated: false,
    bundle: {
      dateStr,
      dailyRequiredCount: 0,
      approvedTodayCount,
      reviewingTodayCount,
      totalApprovedAllTime,
      earnedTokensToday,
      tokenBalance: Number(creator.tokenBalance || 0),
      materialPoolCount: 0,
      currentTask: sanitizeMicroTaskForCreator(currentTask),
      personaTask: null,
      doneTasks,
      tasks: creatorTasks.map((t) => sanitizeMicroTaskForCreator(t)),
    },
  };
}

export async function getCreatorMicroTaskBundle(creator, org, db, preferredTaskId = '') {
  const { bundle } = await getCreatorMicroTaskBundleWithMeta(creator, org, db, preferredTaskId);
  return bundle;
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
  const cleanUrls = Array.isArray(imageUrls)
    ? imageUrls.map((u) => String(u || '').trim()).filter(Boolean).slice(0, Number(reqs.maxImages || 6))
    : [];
  const cleanText = cleanChineseSpeechSpacing(inputText || '');
  const cleanAsrTranscript = cleanChineseSpeechSpacing(asrTranscript || '');
  const cleanAudioUrl = String(audioUrl || '').trim();
  const cleanAudioSec = cleanAudioUrl ? Math.max(1, Math.round(Number(audioDurationSec || 1))) : 0;

  const minImages = reqs.requireImage ? Math.max(1, Number(reqs.minImages || 1)) : 0;
  if (minImages > 0 && cleanUrls.length < minImages) {
    return {
      ok: false,
      error: `请至少上传 ${minImages} 张实拍图`,
      cleanUrls,
      cleanText,
      cleanAsrTranscript,
      cleanAudioUrl,
      cleanAudioSec,
    };
  }
  const hasVoice = Boolean(cleanAudioUrl);
  const effectiveText = cleanText || cleanAsrTranscript;
  const minChars = reqs.requireTextOrVoice ? Math.max(1, Number(reqs.minChars || 4)) : 0;
  if (minChars > 0 && !hasVoice && [...effectiveText].length < minChars) {
    return {
      ok: false,
      error: `请填写至少 ${minChars} 字说明或录制语音`,
      cleanUrls,
      cleanText,
      cleanAsrTranscript,
      cleanAudioUrl,
      cleanAudioSec,
    };
  }
  return { ok: true, cleanUrls, cleanText, cleanAsrTranscript, cleanAudioUrl, cleanAudioSec };
}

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
  const now = getBeijingNow().label;
  if (task.status === 'rejected' && task.submission) {
    const prevImages = Array.isArray(task.submission.imageUrls)
      ? task.submission.imageUrls.map(String).filter(Boolean)
      : [];
    const prevText = String(task.submission.inputText || '').trim();
    const prevAudio = String(task.submission.audioUrl || '').trim();
    const sameImages =
      prevImages.length === basic.cleanUrls.length &&
      prevImages.every((u, idx) => u === basic.cleanUrls[idx]);
    if (sameImages && prevText === basic.cleanText && prevAudio === basic.cleanAudioUrl) {
      return {
        accepted: false,
        error: '请先按未通过理由更换照片或修改内容后再提交',
      };
    }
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
  task.status = 'reviewing';
  task.reviewRule = {
    ...(task.reviewRule || {}),
    mode: 'manual',
  };
  task.reviewResult = {
    passed: false,
    statusText: '待审核',
    internalNote: '已提交，等待人工审核',
    reviewedBy: 'expert',
    reviewedAt: now,
    rewardedTokens: 0,
  };
  const bundle = await getCreatorMicroTaskBundle(creator, org, db);
  if (saveDb) saveDb();
  return {
    accepted: true,
    submittedTask: sanitizeMicroTaskForCreator(task),
    nextTask: bundle.currentTask,
    bundle,
    creator,
  };
}

export function withdrawReviewingMicroTask({ task }) {
  if (!task) throw new HttpError(404, '未找到对应任务');
  if (task.status !== 'reviewing') {
    throw new HttpError(409, '该任务已审核完毕，无法撤回');
  }
  task.draftSubmission = {
    imageUrls: Array.isArray(task.submission?.imageUrls) ? [...task.submission.imageUrls] : [],
    inputText: String(task.submission?.inputText || ''),
    audioUrl: String(task.submission?.audioUrl || ''),
    audioDurationSec: Number(task.submission?.audioDurationSec || 0),
    asrTranscript: String(task.submission?.asrTranscript || ''),
    creatorNote: String(task.submission?.creatorNote || ''),
  };
  task.status = 'pending';
  task.reviewResult = undefined;
  return task;
}

export async function swapMicroTaskOncePerDay({ task }) {
  throw new HttpError(400, '当前版本已停用自动换题，请联系运营调整任务');
}

export async function grantMicroTaskReward({ task, creator, db }) {
  const now = getBeijingNow().label;
  if (task.rewardGranted) {
    return Number(task.rewardTokens || 0);
  }
  const reward = Number(task.rewardTokens || 30);
  task.rewardGranted = true;
  creator.tokenBalance = Number(creator.tokenBalance || 0) + reward;
  creator.tokenLedger = Array.isArray(creator.tokenLedger) ? creator.tokenLedger : [];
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
  const alreadyApprovedToday = (db?.microTasks || []).some(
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
  return reward;
}

export async function adminReviewMicroTask({
  task,
  creator,
  db,
  decision,
  publicFeedback = '',
  internalNote = '',
  feedbackAudioUrl,
  reviewerName = '运营审核员',
}) {
  const now = getBeijingNow().label;
  if (decision === 'approve') {
    const reward = await grantMicroTaskReward({ task, creator, db });
    task.status = 'approved';
    task.reviewResult = {
      passed: true,
      statusText: '审核通过',
      internalNote: internalNote || publicFeedback || '人工审核通过',
      ...(feedbackAudioUrl ? { feedbackAudioUrl } : {}),
      reviewedBy: 'expert',
      reviewerName,
      reviewedAt: now,
      rewardedTokens: reward,
    };
    return { task, creator, rewarded: reward, generatedPost: null };
  }

  if (decision === 'reject') {
    const reason = String(publicFeedback || internalNote || '请补充内容后重新提交').trim();
    task.status = 'rejected';
    task.reviewResult = {
      passed: false,
      statusText: reason,
      internalNote: internalNote || reason,
      ...(feedbackAudioUrl ? { feedbackAudioUrl } : {}),
      reviewedBy: 'expert',
      reviewerName,
      reviewedAt: now,
      rewardedTokens: 0,
    };
    return { task, creator, rewarded: 0, generatedPost: null };
  }

  throw new HttpError(400, '不支持的审核决策');
}

export async function maybeGenerateNextPostFromMaterialPool() {
  return { generated: false, post: null, materialPoolCount: 0 };
}

export function syncTopicCompletionStatus() {
  return false;
}
