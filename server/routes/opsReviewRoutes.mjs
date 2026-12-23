import { canAdminAccessOrg, canOperateWorkspace, sanitizeAdminUser } from '../adminAuth.mjs';
import { enrichCreatorForAdmin } from '../sanitizers.mjs';
import {
  adminReviewMicroTask,
  buildSanitizedCreatorBriefContext,
  clampXhsTitle,
  getBeijingNow,
  getTodayDateStr,
  syncMaterialPoolState,
} from '../microTaskEngine.mjs';
import { saveBase64Upload } from '../mediaUpload.mjs';
import { transcribeAudioFile } from '../asrAndVision.mjs';
import {
  notifyCreatorNoteReadyWecom,
  notifyCreatorTaskRejectedWecom,
} from '../wecomBotEngine.mjs';
import {
  formatStructuredReviewSummary,
  structureCasualVoiceReview,
} from '../services/voiceReviewService.mjs';
import { readBody, sendJson } from '../utils/http.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import { pushCreatorInboxNotification } from '../services/creatorInboxService.mjs';
import {
  buildManualEditedResearchMaterial,
  generateContentResearchMaterial,
} from '../services/contentResearchAgent.mjs';
import { recordEvolutionSample } from '../services/aiEvolutionService.mjs';

const inFlightResearchMap = new Map();

function requireOpsReviewer(currentAdmin, res, db = null) {
  if (!canOperateWorkspace(currentAdmin, db)) {
    sendJson(res, 403, {
      error: '机构主理人账号仅限查看本机构看板，请使用平台运营账号或获授权的 MCN 操盘账号登录审稿台',
    });
    return false;
  }
  return true;
}

function buildAuthorMeta(creator, orgMap) {
  const org = creator?.orgId ? orgMap.get(creator.orgId) : null;
  const rawName = String(creator?.name || '未知博主').trim();
  const handle = String(creator?.xhsHandle || `@${rawName}`).trim();
  return {
    creatorId: creator?.id || '',
    creatorName: rawName,
    avatarText: sliceChars(creator?.avatarText || rawName || '博', 0, 1),
    xhsHandle: handle.startsWith('@') ? handle : `@${handle}`,
    xhsAccountId: creator?.xhsAccountId || '',
    orgId: creator?.orgId || 'org-individual',
    orgName: org?.orgName || creator?.orgName || '独立个人博主',
    niche: creator?.niche || '',
    roleTitle: creator?.roleTitle || '',
  };
}

function isBlindTestOrgName(orgName = '') {
  return String(orgName || '').includes('盲测');
}

function formatPostForOpsQueue(post, author, orderIndex = 0) {
  const images =
    Array.isArray(post.imageUrls) && post.imageUrls.length > 0
      ? post.imageUrls.filter(Boolean)
      : post.coverUrl
        ? [post.coverUrl]
        : [];
  const displayBody =
    post.postMode === 'guided_write'
      ? String(post.writingGuide || post.body || '').trim()
      : String(post.body || '').trim();
  const title = String(post.title || '').trim();
  return {
    itemType: 'xhs_post',
    id: post.id,
    creatorId: post.creatorId,
    dateStr: post.dateStr || '',
    postMode: post.postMode || 'ready_post',
    headlineNotice: post.headlineNotice || '',
    title,
    titleCharCount: [...title].length,
    body: displayBody,
    tags: Array.isArray(post.tags) ? post.tags : [],
    coverUrl: images[0] || post.coverUrl || '',
    imageUrls: images,
    publishStatus: post.publishStatus,
    aiGeneratedAt: post.aiGeneratedAt || post.updatedAt || '',
    confirmedAt: post.confirmedAt || '',
    reviewedAt: post.opsReview?.reviewedAt || post.reviewedAt || post.confirmedAt || post.updatedAt || '',
    reviewNote: post.reviewNote || '',
    opsReview: post.opsReview || null,
    canUndo: post.publishStatus !== 'monitored_published',
    author,
    _orderIndex: orderIndex,
  };
}

function findLinkedPostsForTask(db, task) {
  if (!task) return [];
  return (db.xhsPosts || []).filter(
    (p) =>
      p.id === task.consumedByPostId ||
      (Array.isArray(p.sourceTaskIds) && p.sourceTaskIds.includes(task.id))
  );
}

function formatTaskForOpsQueue(task, author, orderIndex = 0, linkedPosts = []) {
  const sub = task.submission || null;
  const images = Array.isArray(sub?.imageUrls) ? sub.imageUrls.filter(Boolean) : [];
  const lastRev =
    Array.isArray(task.revisionHistory) && task.revisionHistory.length > 0
      ? task.revisionHistory[task.revisionHistory.length - 1]
      : null;
  const hasReleasedPost = linkedPosts.some(
    (p) =>
      p.publishStatus === 'ready' ||
      p.publishStatus === 'claimed' ||
      p.publishStatus === 'monitored_published'
  );
  const exText = String(task.examples?.text || '').trim();
  const exImages = Array.isArray(task.examples?.imageUrls)
    ? task.examples.imageUrls
        .map((u) => String(u || '').trim())
        .filter((u) => u && (u.startsWith('/uploads/') || /^https?:\/\//i.test(u)))
        .slice(0, 3)
    : [];
  const examples = exText || exImages.length > 0 ? { text: exText, imageUrls: exImages } : null;
  return {
    itemType: 'micro_task',
    id: task.id,
    creatorId: task.creatorId,
    dateStr: task.dateStr || '',
    seqNo: Number(task.seqNo || 1),
    title: String(task.title || '').trim(),
    instruction: String(task.instruction || '').trim(),
    examples,
    rewardTokens: Number(task.rewardTokens || 35),
    status: task.status,
    resubmitCount: Number(task.resubmitCount || task.revisionHistory?.length || 0),
    lastRejectedReason: lastRev?.rejectedReason || '',
    submission: sub
      ? {
          imageUrls: images,
          inputText: String(sub.inputText || '').trim(),
          audioUrl: sub.audioUrl || '',
          audioDurationSec: Number(sub.audioDurationSec || 0),
          asrTranscript: String(sub.asrTranscript || '').trim(),
          creatorNote: String(sub.creatorNote || '').trim(),
          submittedAt: sub.submittedAt || '',
        }
      : null,
    reviewResult: task.reviewResult || null,
    opsReview: task.reviewResult?.opsReview || null,
    aiContentMaterial: task.aiContentMaterial || null,
    reviewedAt:
      task.reviewResult?.reviewedAt || sub?.submittedAt || task.createdAt || '',
    canUndo: !hasReleasedPost,
    author,
    _orderIndex: orderIndex,
  };
}

export function buildOpsReviewQueueSnapshot(db, currentAdmin) {
  const isSuper = currentAdmin?.role === 'super_admin';
  const organizations = isSuper
    ? db.organizations || []
    : (db.organizations || []).filter((o) => canAdminAccessOrg(currentAdmin, o.id));
  const orgMap = new Map((db.organizations || []).map((o) => [o.id, o]));

  const scopedCreators = (db.creators || []).filter(
    (c) =>
      c.accountType !== 'platform_ai' &&
      canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual')
  );
  const creatorMap = new Map(scopedCreators.map((c) => [c.id, c]));

  const rawPosts = (db.xhsPosts || []).filter((p) => creatorMap.has(p.creatorId));
  const rawTasks = (db.microTasks || []).filter((t) => creatorMap.has(t.creatorId));

  const pendingPosts = rawPosts
    .map((p, idx) => {
      const creator = creatorMap.get(p.creatorId);
      const author = buildAuthorMeta(creator, orgMap);
      return formatPostForOpsQueue(p, author, idx);
    })
    .filter(
      (p) =>
        p.publishStatus === 'pending_confirm' &&
        p.opsReview?.decision !== 'needs_revision'
    )
    .sort((a, b) => {
      const blindA = isBlindTestOrgName(a.author.orgName) ? 0 : 1;
      const blindB = isBlindTestOrgName(b.author.orgName) ? 0 : 1;
      if (blindA !== blindB) return blindA - blindB;
      const dateCmp = String(b.dateStr || '').localeCompare(String(a.dateStr || ''));
      if (dateCmp !== 0) return dateCmp;
      return b._orderIndex - a._orderIndex;
    })
    .map(({ _orderIndex, ...rest }) => rest);

  const pendingTasks = rawTasks
    .filter((t) => t.taskKind !== 'persona_discovery' && t.status === 'reviewing')
    .map((t, idx) => {
      const creator = creatorMap.get(t.creatorId);
      const author = buildAuthorMeta(creator, orgMap);
      return {
        ...formatTaskForOpsQueue(t, author, idx, findLinkedPostsForTask(db, t)),
        isAd: Boolean(t.isAd),
        deadlineAt: t.deadlineAt || '',
        topicId: t.topicId || null,
        plannedPostId: t.plannedPostId || null,
        briefContextForCreator: buildSanitizedCreatorBriefContext(t, db),
      };
    })
    .sort((a, b) => {
      const adA = a.isAd ? 1 : 0;
      const adB = b.isAd ? 1 : 0;
      if (adA !== adB) return adB - adA;
      if (adA === 1) {
        const dlA = String(a.deadlineAt || '9999-12-31');
        const dlB = String(b.deadlineAt || '9999-12-31');
        if (dlA !== dlB) return dlA.localeCompare(dlB);
      }
      const timeA = String(a.submission?.submittedAt || '');
      const timeB = String(b.submission?.submittedAt || '');
      if (timeA !== timeB) return timeA.localeCompare(timeB);
      return a._orderIndex - b._orderIndex;
    })
    .map(({ _orderIndex, ...rest }) => rest);

  const reviewedPosts = rawPosts
    .filter(
      (p) =>
        Boolean(p.opsReview) ||
        p.publishStatus === 'ready' ||
        p.publishStatus === 'claimed' ||
        p.publishStatus === 'monitored_published'
    )
    .map((p, idx) => {
      const creator = creatorMap.get(p.creatorId);
      const author = buildAuthorMeta(creator, orgMap);
      return formatPostForOpsQueue(p, author, idx);
    })
    .map(({ _orderIndex, ...rest }) => rest);

  const reviewedTasks = rawTasks
    .filter(
      (t) =>
        t.taskKind !== 'persona_discovery' &&
        (t.status === 'approved' || t.status === 'rejected')
    )
    .map((t, idx) => {
      const creator = creatorMap.get(t.creatorId);
      const author = buildAuthorMeta(creator, orgMap);
      return formatTaskForOpsQueue(t, author, idx, findLinkedPostsForTask(db, t));
    })
    .map(({ _orderIndex, ...rest }) => rest);

  const reviewedItems = [...reviewedPosts, ...reviewedTasks]
    .sort((a, b) => String(b.reviewedAt || '').localeCompare(String(a.reviewedAt || '')))
    .slice(0, 60);

  const orgCountMap = new Map();
  for (const org of organizations) {
    orgCountMap.set(org.id, {
      id: org.id,
      orgName: org.orgName,
      pendingPostCount: 0,
      pendingTaskCount: 0,
    });
  }
  if (!orgCountMap.has('org-individual')) {
    orgCountMap.set('org-individual', {
      id: 'org-individual',
      orgName: '独立个人博主',
      pendingPostCount: 0,
      pendingTaskCount: 0,
    });
  }

  for (const p of pendingPosts) {
    const oid = p.author.orgId || 'org-individual';
    if (!orgCountMap.has(oid)) {
      orgCountMap.set(oid, {
        id: oid,
        orgName: p.author.orgName || '其他机构',
        pendingPostCount: 0,
        pendingTaskCount: 0,
      });
    }
    orgCountMap.get(oid).pendingPostCount += 1;
  }
  for (const t of pendingTasks) {
    const oid = t.author.orgId || 'org-individual';
    if (!orgCountMap.has(oid)) {
      orgCountMap.set(oid, {
        id: oid,
        orgName: t.author.orgName || '其他机构',
        pendingPostCount: 0,
        pendingTaskCount: 0,
      });
    }
    orgCountMap.get(oid).pendingTaskCount += 1;
  }

  const perOrgOptions = [...orgCountMap.values()]
    .filter((o) => o.pendingPostCount > 0 || o.pendingTaskCount > 0 || isBlindTestOrgName(o.orgName))
    .sort((a, b) => {
      const blindA = isBlindTestOrgName(a.orgName) ? 0 : 1;
      const blindB = isBlindTestOrgName(b.orgName) ? 0 : 1;
      if (blindA !== blindB) return blindA - blindB;
      return b.pendingPostCount + b.pendingTaskCount - (a.pendingPostCount + a.pendingTaskCount);
    });

  const blindTestOrgWithPending = perOrgOptions.find(
    (o) => isBlindTestOrgName(o.orgName) && o.pendingPostCount > 0
  );

  const orgOptions = [
    {
      id: 'all',
      orgName: '全部机构',
      pendingPostCount: pendingPosts.length,
      pendingTaskCount: pendingTasks.length,
    },
    ...perOrgOptions,
  ];

  return {
    todayDateStr: getTodayDateStr(),
    currentAdmin: sanitizeAdminUser(currentAdmin),
    recommendedOrgId: blindTestOrgWithPending ? blindTestOrgWithPending.id : 'all',
    orgOptions,
    counts: {
      pendingPosts: pendingPosts.length,
      pendingTasks: pendingTasks.length,
      reviewedItems: reviewedItems.length,
    },
    pendingPosts,
    pendingTasks,
    reviewedItems,
  };
}

export async function handleOpsReviewRoutes({ req, res, pathname, store, currentAdmin }) {
  if (!pathname.startsWith('/api/admin/ops-review')) return false;
  const db = store.getDb();
  const saveDb = () => store.save();
  if (!requireOpsReviewer(currentAdmin, res, db)) return true;

  if (req.method === 'GET' && pathname === '/api/admin/ops-review/queue') {
    if (syncMaterialPoolState(db)) {
      saveDb();
    }
    const snapshot = buildOpsReviewQueueSnapshot(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      ...snapshot,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/ops-review/voice') {
    const body = await readBody(req, 22 * 1024 * 1024);
    const uploaded = await saveBase64Upload({
      base64Data: body.base64Data || body.data || '',
      filename: body.filename || 'ops-review-voice.mp3',
      mimeType: body.mimeType || 'audio/mpeg',
      category: 'audio',
    });
    const asr = await transcribeAudioFile(
      uploaded.filePath,
      uploaded.mimeType,
      db.integrationConfig,
      db.llmConfig
    );
    sendJson(res, 200, {
      ok: true,
      url: uploaded.url,
      filename: uploaded.filename,
      size: uploaded.size,
      mimeType: uploaded.mimeType,
      durationSec: Math.max(1, Math.round(Number(body.durationSec || 1))),
      transcript: asr.transcript || '',
      asrConfigured: Boolean(asr.asrConfigured),
      engine: asr.engine || 'none',
      hint: asr.hint || '',
    });
    return true;
  }

  const postDecideMatch = /^\/api\/admin\/ops-review\/posts\/([^/]+)\/decide$/.exec(pathname);
  if (req.method === 'POST' && postDecideMatch) {
    const postId = postDecideMatch[1];
    const postLookup = (db.xhsPosts || []).find((p) => p.id === postId);
    if (!postLookup) {
      sendJson(res, 404, { error: '未找到该待审笔记' });
      return true;
    }
    const creatorLookup = (db.creators || []).find((c) => c.id === postLookup.creatorId);
    if (
      creatorLookup &&
      !canAdminAccessOrg(currentAdmin, creatorLookup.orgId || 'org-individual')
    ) {
      sendJson(res, 403, { error: '当前账号无权审核该机构博主笔记' });
      return true;
    }

    const body = await readBody(req);
    const allowedPostDecisions = new Set(['approve', 'needs_revision', 'reset_pending']);
    if (!allowedPostDecisions.has(body.decision)) {
      sendJson(res, 400, {
        error: '无效的审核指令 decision，仅支持 approve / needs_revision / reset_pending',
      });
      return true;
    }
    const decision = body.decision;

    await store.withKeyLock(`creator:${postLookup.creatorId}`, async () => {
      const post = (db.xhsPosts || []).find((p) => p.id === postId);
      if (!post) {
        sendJson(res, 404, { error: '未找到该待审笔记' });
        return;
      }
      const creator = (db.creators || []).find((c) => c.id === post.creatorId) || null;
      const org = creator?.orgId
        ? (db.organizations || []).find((o) => o.id === creator.orgId) || null
        : null;
      const now = getBeijingNow().label;
      const reviewerName = currentAdmin?.displayName || currentAdmin?.username || '运营审核员';
      const source = body.source === 'web' ? 'web' : 'miniprogram';

      if (decision === 'reset_pending') {
        if (post.publishStatus === 'monitored_published') {
          sendJson(res, 400, { error: '该笔记已核销发布，无法撤回待审队列' });
          return;
        }
        post.publishStatus = 'pending_confirm';
        post.confirmedAt = undefined;
        post.claimedAt = undefined;
        post.recalledAt = now;
        post.opsReview = undefined;
        post.updatedAt = now;
        saveDb();
        const snapshot = buildOpsReviewQueueSnapshot(db, currentAdmin);
        sendJson(res, 200, {
          ok: true,
          decision,
          post,
          ...snapshot,
          xhsPosts: (db.xhsPosts || []).filter((p) =>
            canAdminAccessOrg(
              currentAdmin,
              (db.creators || []).find((c) => c.id === p.creatorId)?.orgId || 'org-individual'
            )
          ),
        });
        return;
      }

      const rawText = String(body.rawTranscript ?? body.noteText ?? '').trim();
      const feedbackAudioUrl = String(body.feedbackAudioUrl || '').trim();
      const audioDurationSec = Math.max(0, Math.round(Number(body.audioDurationSec || 0)));

      if (decision === 'needs_revision' && !rawText && !feedbackAudioUrl) {
        sendJson(res, 400, {
          error: '标记需修改前，请按住说一句语音意见或补充简短文字',
        });
        return;
      }

      let aiStructured = null;
      if (rawText || decision === 'needs_revision') {
        aiStructured = await structureCasualVoiceReview({
          rawTranscript: rawText,
          targetType: 'xhs_post',
          title: post.title,
          body: post.postMode === 'guided_write' ? post.writingGuide || post.body : post.body,
          creatorName: creator?.name || '',
          niche: creator?.niche || '',
          decision,
          llmConfig: db.llmConfig,
        });
      }

      let wecomNotify = null;
      if (decision === 'approve') {
        if (typeof body.title === 'string' && body.title.trim()) {
          post.title = body.title.trim();
        }
        const currentTitle = String(post.title || '').trim();
        if ([...currentTitle].length > 20) {
          if (body.autoClampTitle === true) {
            post.title = clampXhsTitle(currentTitle, 20);
          } else {
            sendJson(res, 400, {
              error: `该篇标题共 ${[...currentTitle].length} 字，超出小红书 20 字上限，请先改短或标记「需修改」`,
            });
            return;
          }
        }
        const prevStatus = post.publishStatus;
        post.publishStatus = 'ready';
        post.confirmedAt = post.confirmedAt || now;
        post.recalledAt = undefined;
        post.reviewedAt = now;
        const shouldNotify =
          body.notifyWecom === true || (prevStatus !== 'ready' && body.notifyWecom !== false);
        if (creator && shouldNotify) {
          wecomNotify = await notifyCreatorNoteReadyWecom({ creator, org, post, db });
          post.wecomNotify = wecomNotify;
        }
      } else {
        post.publishStatus = 'pending_confirm';
        post.confirmedAt = undefined;
        post.claimedAt = undefined;
        post.reviewedAt = now;
      }

      post.opsReview = {
        decision,
        reviewerName,
        reviewedAt: now,
        source,
        ...(feedbackAudioUrl ? { feedbackAudioUrl } : {}),
        ...(audioDurationSec > 0 ? { audioDurationSec } : {}),
        rawTranscript: rawText,
        aiStructured,
      };

      const summaryNote =
        formatStructuredReviewSummary(post.opsReview) ||
        (feedbackAudioUrl ? '已附原声语音审核意见（请点击音频试听）' : '');

      if (summaryNote) {
        post.reviewNote = summaryNote;
        if (creator) {
          creator.opsFeedbackNotes = Array.isArray(creator.opsFeedbackNotes)
            ? creator.opsFeedbackNotes
            : [];
          creator.opsFeedbackNotes.unshift({
            id: makeId('fn'),
            dateStr: post.dateStr || getTodayDateStr(),
            postId: post.id,
            note: summaryNote,
            createdAt: now,
          });
          creator.opsFeedbackNotes = creator.opsFeedbackNotes.slice(0, 20);
        }
        db.reviewLearningSamples = Array.isArray(db.reviewLearningSamples)
          ? db.reviewLearningSamples
          : [];
        db.reviewLearningSamples.unshift({
          id: makeId('rls'),
          targetType: 'xhs_post',
          postId: post.id,
          creatorId: post.creatorId,
          creatorName: creator?.name || '',
          niche: creator?.niche || '',
          decision,
          rawTranscript: rawText,
          aiStructured,
          feedbackAudioUrl: feedbackAudioUrl || undefined,
          reviewerName,
          reviewedAt: now,
        });
        db.reviewLearningSamples = db.reviewLearningSamples.slice(0, 300);
      }

      post.updatedAt = now;
      saveDb();

      const snapshot = buildOpsReviewQueueSnapshot(db, currentAdmin);
      sendJson(res, 200, {
        ok: true,
        decision,
        post,
        wecomNotify,
        ...snapshot,
        xhsPosts: (db.xhsPosts || []).filter((p) =>
          canAdminAccessOrg(
            currentAdmin,
            (db.creators || []).find((c) => c.id === p.creatorId)?.orgId || 'org-individual'
          )
        ),
        creators: (db.creators || [])
          .filter((c) => canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual'))
          .map((c) => enrichCreatorForAdmin(c, db)),
      });
    });
    return true;
  }

  const taskDecideMatch = /^\/api\/admin\/ops-review\/tasks\/([^/]+)\/decide$/.exec(pathname);
  if (req.method === 'POST' && taskDecideMatch) {
    const taskId = taskDecideMatch[1];
    const taskLookup = (db.microTasks || []).find((t) => t.id === taskId);
    if (!taskLookup) {
      sendJson(res, 404, { error: '未找到该待审素材任务' });
      return true;
    }
    const creatorLookup = (db.creators || []).find((c) => c.id === taskLookup.creatorId);
    if (!creatorLookup) {
      sendJson(res, 404, { error: '未找到对应博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creatorLookup.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权审核该机构博主素材' });
      return true;
    }

    const body = await readBody(req);
    const allowedTaskDecisions = new Set(['approve', 'reject', 'reset_pending']);
    if (!allowedTaskDecisions.has(body.decision)) {
      sendJson(res, 400, {
        error: '无效的审核指令 decision，仅支持 approve / reject / reset_pending',
      });
      return true;
    }
    const decision = body.decision;

    await store.withKeyLock(`creator:${creatorLookup.id}`, async () => {
      const task = (db.microTasks || []).find((t) => t.id === taskId);
      const creator = (db.creators || []).find((c) => c.id === task.creatorId);
      const now = getBeijingNow().label;
      const reviewerName = currentAdmin?.displayName || currentAdmin?.username || '运营审核员';
      const source = body.source === 'web' ? 'web' : 'miniprogram';

      if (decision === 'reset_pending') {
        const linkedPosts = findLinkedPostsForTask(db, task);
        const hasReleasedPost = linkedPosts.some(
          (p) =>
            p.publishStatus === 'ready' ||
            p.publishStatus === 'claimed' ||
            p.publishStatus === 'monitored_published'
        );
        if (hasReleasedPost) {
          sendJson(res, 409, {
            error: '该任务素材生成的笔记已下发或已发布，请先在网页端撤回笔记后再撤回重审',
          });
          return true;
        }
        const orphanPostIds = new Set();
        for (const p of linkedPosts) {
          if (p.publishStatus === 'pending_confirm') {
            p.sourceTaskIds = Array.isArray(p.sourceTaskIds)
              ? p.sourceTaskIds.filter((tid) => tid !== task.id)
              : [];
            if (p.sourceTaskIds.length === 0) {
              orphanPostIds.add(p.id);
            }
          }
        }
        if (orphanPostIds.size > 0) {
          db.xhsPosts = (db.xhsPosts || []).filter((p) => !orphanPostIds.has(p.id));
        }

        const wasApproved = task.status === 'approved';
        if (wasApproved && task.rewardGranted) {
          const rollbackAmount = Number(
            task.reviewResult?.rewardedTokens || task.rewardTokens || 35
          );
          task.rewardGranted = false;
          if (rollbackAmount > 0 && creator) {
            creator.tokenBalance = Math.max(0, Number(creator.tokenBalance || 0) - rollbackAmount);
            creator.tokenLedger = creator.tokenLedger || [];
            creator.tokenLedger.unshift({
              id: makeId('tl'),
              time: now,
              delta: -rollbackAmount,
              reason: `撤回重审扣回：${sliceChars(task.title, 0, 14)}`,
              pool: 'personal',
            });
            creator.tokenLedger = creator.tokenLedger.slice(0, 50);
          }
        }
        if (wasApproved && creator?.taskExecution) {
          const hasOtherApprovedToday = (db.microTasks || []).some(
            (t) =>
              t.id !== task.id &&
              t.creatorId === creator.id &&
              t.dateStr === task.dateStr &&
              t.status === 'approved'
          );
          if (!hasOtherApprovedToday) {
            creator.taskExecution.weeklyCompleted = Math.max(
              0,
              Number(creator.taskExecution.weeklyCompleted || 0) - 1
            );
          }
        }
        task.status = 'reviewing';
        task.consumedByPostId = null;
        task.reviewResult = undefined;
        syncMaterialPoolState(db);
        saveDb();
        const snapshot = buildOpsReviewQueueSnapshot(db, currentAdmin);
        sendJson(res, 200, {
          ok: true,
          decision,
          task,
          removedOrphanPostIds: [...orphanPostIds],
          ...snapshot,
          xhsPosts: (db.xhsPosts || []).filter((p) =>
            canAdminAccessOrg(
              currentAdmin,
              (db.creators || []).find((c) => c.id === p.creatorId)?.orgId || 'org-individual'
            )
          ),
          creators: (db.creators || [])
            .filter((c) => canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual'))
            .map((c) => enrichCreatorForAdmin(c, db)),
        });
        return;
      }

      const rawText = String(body.rawTranscript ?? body.publicFeedback ?? body.noteText ?? '').trim();
      const feedbackAudioUrl = String(body.feedbackAudioUrl || '').trim();
      const audioDurationSec = Math.max(0, Math.round(Number(body.audioDurationSec || 0)));

      if (decision === 'reject' && !rawText && !feedbackAudioUrl) {
        sendJson(res, 400, { error: '打回重做前，请按住说一句语音意见或补充未通过理由' });
        return;
      }

      let aiStructured = null;
      if (rawText || decision === 'reject') {
        aiStructured = await structureCasualVoiceReview({
          rawTranscript: rawText,
          targetType: 'micro_task',
          title: task.title,
          body: task.submission?.inputText || task.submission?.asrTranscript || '',
          creatorName: creator?.name || '',
          niche: creator?.niche || '',
          decision: decision === 'reject' ? 'reject' : 'approve',
          llmConfig: db.llmConfig,
        });
      }

      const publicFeedback =
        decision === 'reject'
          ? aiStructured?.gentleBloggerTip ||
            rawText ||
            '运营已录制语音修改建议，请对照题目补充清晰实拍与体验感受后重交'
          : rawText;

      const internalNote = formatStructuredReviewSummary({
        rawTranscript: rawText,
        aiStructured,
      });

      const beforeLinkedPosts = new Set(findLinkedPostsForTask(db, task).map((p) => p.id));
      const beforeConsumedId = task.consumedByPostId || null;

      await adminReviewMicroTask({
        task,
        creator,
        db,
        decision,
        publicFeedback,
        internalNote,
        feedbackAudioUrl: feedbackAudioUrl || undefined,
        reviewerName,
      });

      if (task.reviewResult) {
        const inputMode = feedbackAudioUrl ? 'voice' : rawText ? 'text' : 'quick';
        const aiEnhanced = Boolean(
          aiStructured && (aiStructured.organizedBy === 'llm' || Boolean(feedbackAudioUrl))
        );
        task.reviewResult.opsReview = {
          decision,
          reviewerName,
          reviewedAt: task.reviewResult.reviewedAt || now,
          source,
          inputMode,
          aiEnhanced,
          ...(feedbackAudioUrl ? { feedbackAudioUrl } : {}),
          ...(audioDurationSec > 0 ? { audioDurationSec } : {}),
          rawTranscript: rawText,
          aiStructured,
        };
      }

      const afterLinkedPosts = findLinkedPostsForTask(db, task);
      const newlyLinkedDraft =
        afterLinkedPosts.find((p) => !beforeLinkedPosts.has(p.id) && p.publishStatus === 'pending_confirm') ||
        (task.consumedByPostId && task.consumedByPostId !== beforeConsumedId
          ? (db.xhsPosts || []).find((p) => p.id === task.consumedByPostId)
          : null);
      const poolCountAfter = Number(creator?.materialPoolCount || 0);
      const reviewOutcome =
        decision === 'reject'
          ? { type: 'rejected', materialPoolCount: poolCountAfter }
          : newlyLinkedDraft
            ? {
                type: 'draft_created',
                materialPoolCount: poolCountAfter,
                draftId: newlyLinkedDraft.id,
                draftTitle: newlyLinkedDraft.title || '',
              }
            : { type: 'pooled', materialPoolCount: poolCountAfter };

      let wecomNotify = null;
      if (decision === 'reject') {
        const org = creator.orgId
          ? (db.organizations || []).find((o) => o.id === creator.orgId) || null
          : null;
        wecomNotify = await notifyCreatorTaskRejectedWecom({
          creator,
          org,
          task,
          reason: task.reviewResult?.statusText || publicFeedback,
          db,
        });
        if (task.reviewResult) {
          task.reviewResult.wecomNotify = wecomNotify;
        }
        pushCreatorInboxNotification(creator, {
          type: 'task_rejected',
          title: '任务审核未通过，请按意见重做',
          content: feedbackAudioUrl
            ? `${task.reviewResult?.statusText || publicFeedback}（附审核员语音反馈，进入「今日任务」可直接播放）`
            : task.reviewResult?.statusText || publicFeedback,
          actionTarget: 'today',
          actionLabel: '去修改重交',
          autoPopup: false,
          createdBy: reviewerName,
        });
      }

      saveDb();
      const snapshot = buildOpsReviewQueueSnapshot(db, currentAdmin);
      sendJson(res, 200, {
        ok: true,
        decision,
        task,
        generatedPost: newlyLinkedDraft || null,
        reviewOutcome,
        wecomNotify,
        ...snapshot,
        microTasks: (db.microTasks || []).filter((t) =>
          canAdminAccessOrg(
            currentAdmin,
            (db.creators || []).find((c) => c.id === t.creatorId)?.orgId || 'org-individual'
          )
        ),
        creators: (db.creators || [])
          .filter((c) => canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual'))
          .map((c) => enrichCreatorForAdmin(c, db)),
        xhsPosts: (db.xhsPosts || []).filter((p) =>
          canAdminAccessOrg(
            currentAdmin,
            (db.creators || []).find((c) => c.id === p.creatorId)?.orgId || 'org-individual'
          )
        ),
        reviewLearningSampleCount: (db.reviewLearningSamples || []).length,
      });
    });
    return true;
  }

  // POST /api/admin/ops-review/tasks/:id/research-material/regenerate (v5.5.0: AI 内容研究员 feedback loop)
  const taskResearchRegenMatch =
    /^\/api\/admin\/ops-review\/tasks\/([^/]+)\/research-material\/regenerate$/.exec(pathname);
  if (req.method === 'POST' && taskResearchRegenMatch) {
    if (!requireOpsReviewer(currentAdmin, res, db)) return true;
    const taskId = taskResearchRegenMatch[1];
    const task = (db.microTasks || []).find((t) => t.id === taskId);
    if (!task) {
      sendJson(res, 404, { error: '未找到该任务' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === task.creatorId) || null;
    if (creator && !canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权操作该机构任务' });
      return true;
    }
    const org = creator?.orgId
      ? (db.organizations || []).find((o) => o.id === creator.orgId) || null
      : null;
    const topic = task.topicId
      ? (db.contentTopics || []).find((t) => t.id === task.topicId) || null
      : null;
    const boundPost = task.plannedPostId
      ? (db.xhsPosts || []).find((p) => p.id === task.plannedPostId) || null
      : null;
    const body = await readBody(req);
    const ifMissingOnly = Boolean(body?.ifMissingOnly);
    const instruction = String(body?.instruction || '').trim();
    if (
      ifMissingOnly &&
      !instruction &&
      String(task.aiContentMaterial?.fullResearchText || '').trim()
    ) {
      const snapshot = buildOpsReviewQueueSnapshot(db, currentAdmin);
      sendJson(res, 200, {
        ok: true,
        cached: true,
        task,
        aiContentMaterial: task.aiContentMaterial,
        ...snapshot,
        microTasks: (db.microTasks || []).filter((t) =>
          canAdminAccessOrg(
            currentAdmin,
            (db.creators || []).find((c) => c.id === t.creatorId)?.orgId || 'org-individual'
          )
        ),
      });
      return true;
    }

    const actor = currentAdmin?.displayName || currentAdmin?.username || '运营审核员';
    const prevMat = task.aiContentMaterial ? { ...task.aiContentMaterial } : null;
    let nextMaterial;
    if (ifMissingOnly && inFlightResearchMap.has(taskId)) {
      nextMaterial = await inFlightResearchMap.get(taskId);
    } else {
      const runPromise = generateContentResearchMaterial({
        topic,
        task,
        post: boundPost,
        creator,
        org,
        db,
        llmConfig: db.llmConfig,
        feedbackInstruction: instruction,
        previousMaterial: task.aiContentMaterial || null,
        actor,
      }).finally(() => {
        inFlightResearchMap.delete(taskId);
      });
      inFlightResearchMap.set(taskId, runPromise);
      nextMaterial = await runPromise;
    }
    task.aiContentMaterial = nextMaterial;
    if (boundPost) {
      boundPost.aiContentMaterial = { ...nextMaterial };
    }
    if (prevMat?.fullResearchText && instruction) {
      recordEvolutionSample(
        {
          stage: 'research_material',
          editType: 'ai_revision',
          orgId: creator?.orgId || '',
          creatorId: task.creatorId,
          creatorName: creator?.name || '',
          entityId: task.id,
          actor,
          inputContext: {
            topicTitle: topic?.title || task.title || '',
            track: creator?.track || '',
          },
          aiOriginal: prevMat.aiOriginalText || prevMat.fullResearchText,
          before: prevMat.fullResearchText,
          userInstruction: instruction,
          after: nextMaterial.fullResearchText,
        },
        { db }
      );
    }
    saveDb();
    const snapshot = buildOpsReviewQueueSnapshot(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      task,
      aiContentMaterial: nextMaterial,
      ...snapshot,
      microTasks: (db.microTasks || []).filter((t) =>
        canAdminAccessOrg(
          currentAdmin,
          (db.creators || []).find((c) => c.id === t.creatorId)?.orgId || 'org-individual'
        )
      ),
    });
    return true;
  }

  // PATCH /api/admin/ops-review/tasks/:id/research-material (manual edit & persist AI material)
  const taskResearchPatchMatch =
    /^\/api\/admin\/ops-review\/tasks\/([^/]+)\/research-material$/.exec(pathname);
  if (req.method === 'PATCH' && taskResearchPatchMatch) {
    if (!requireOpsReviewer(currentAdmin, res, db)) return true;
    const taskId = taskResearchPatchMatch[1];
    const task = (db.microTasks || []).find((t) => t.id === taskId);
    if (!task) {
      sendJson(res, 404, { error: '未找到该任务' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === task.creatorId) || null;
    if (creator && !canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权操作该机构任务' });
      return true;
    }
    const topic = task.topicId
      ? (db.contentTopics || []).find((t) => t.id === task.topicId) || null
      : null;
    const boundPost = task.plannedPostId
      ? (db.xhsPosts || []).find((p) => p.id === task.plannedPostId) || null
      : null;
    const body = await readBody(req);
    const fullResearchText = String(body?.fullResearchText || '').trim();
    if (!fullResearchText) {
      sendJson(res, 400, { error: '素材内容不能为空' });
      return true;
    }
    const actor = currentAdmin?.displayName || currentAdmin?.username || '运营审核员';
    const prevMat = task.aiContentMaterial ? { ...task.aiContentMaterial } : null;
    const nextMaterial = buildManualEditedResearchMaterial({
      previousMaterial: task.aiContentMaterial || null,
      fullResearchText,
      fallbackTitle: topic?.title || task.title || '',
      fallbackAngle: topic?.noteGoalCard?.angle || topic?.summary || '',
      actor,
    });
    task.aiContentMaterial = nextMaterial;
    if (boundPost) {
      boundPost.aiContentMaterial = { ...nextMaterial };
    }
    recordEvolutionSample(
      {
        stage: 'research_material',
        editType: 'manual_edit',
        orgId: creator?.orgId || '',
        creatorId: task.creatorId,
        creatorName: creator?.name || '',
        entityId: task.id,
        actor,
        inputContext: {
          topicTitle: topic?.title || task.title || '',
          track: creator?.track || '',
        },
        aiOriginal: prevMat?.aiOriginalText || prevMat?.fullResearchText || '',
        before: prevMat?.fullResearchText || '',
        userInstruction: '运营手动编辑AI素材',
        after: nextMaterial.fullResearchText,
      },
      { db }
    );
    saveDb();
    const snapshot = buildOpsReviewQueueSnapshot(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      task,
      aiContentMaterial: nextMaterial,
      ...snapshot,
      microTasks: (db.microTasks || []).filter((t) =>
        canAdminAccessOrg(
          currentAdmin,
          (db.creators || []).find((c) => c.id === t.creatorId)?.orgId || 'org-individual'
        )
      ),
    });
    return true;
  }

  return false;
}
