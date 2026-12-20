import crypto from 'node:crypto';
import {
  clampXhsTitle,
  evaluateAdCompliance,
  getBeijingNow,
  getTodayDateStr,
  rewritePostSectionWithAi,
  submitMicroTaskInstantAndAdvance,
  getCreatorMicroTaskBundleWithMeta,
} from '../microTaskEngine.mjs';
import { callChatCompletion } from './llmService.mjs';
import {
  evaluatePersonaDiscoverySubmission,
  skipPersonaDiscoveryTask,
} from './personaDiscoveryService.mjs';

const MAX_AGENT_MESSAGES = 80;
const PLATFORM_HIGH_RISK_WORDS = [
  '根治',
  '100%有效',
  '全网第一',
  '第一名',
  '国家级',
  '绝对有效',
  '零风险',
  '永久有效',
  '包治',
  '特效药',
  '秒杀全网',
  '最好用',
];

function makeId(prefix = 'ag') {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

function trimMessages(creator) {
  if (!Array.isArray(creator.agentMessages)) creator.agentMessages = [];
  if (creator.agentMessages.length > MAX_AGENT_MESSAGES) {
    creator.agentMessages = creator.agentMessages.slice(-MAX_AGENT_MESSAGES);
  }
}

export function appendAgentMessage(creator, message) {
  creator.agentMessages = Array.isArray(creator.agentMessages) ? creator.agentMessages : [];
  const item = {
    id: message.id || makeId('msg'),
    role: message.role === 'creator' ? 'creator' : 'agent',
    kind: message.kind || 'text',
    text: String(message.text || '').trim(),
    ...(message.refId ? { refId: String(message.refId) } : {}),
    ...(message.payload && typeof message.payload === 'object' ? { payload: message.payload } : {}),
    ...(Array.isArray(message.imageUrls) && message.imageUrls.length > 0
      ? { imageUrls: message.imageUrls.slice(0, 3) }
      : {}),
    ...(message.audioUrl ? { audioUrl: String(message.audioUrl) } : {}),
    ...(message.audioDurationSec ? { audioDurationSec: Number(message.audioDurationSec) } : {}),
    createdAt: message.createdAt || getBeijingNow().label,
  };
  creator.agentMessages.push(item);
  trimMessages(creator);
  return item;
}

export function getVisibleReadyPosts(creator, db) {
  const dateStr = getTodayDateStr();
  const creatorPosts = (db.xhsPosts || []).filter(
    (p) => p && p.creatorId === creator.id && p.publishStatus !== 'planned'
  );
  const readyPosts = creatorPosts
    .filter(
      (p) =>
        (p.publishStatus === 'ready' || p.publishStatus === 'claimed') &&
        Boolean(p.confirmedAt || p.claimedAt || creator.autoReleaseXhsPost)
    )
    .sort((a, b) => {
      const adA = a.isAd ? 1 : 0;
      const adB = b.isAd ? 1 : 0;
      if (adA !== adB) return adB - adA;
      if (adA === 1) {
        const dlA = String(a.adBriefSnapshot?.publishDeadline || '9999-12-31');
        const dlB = String(b.adBriefSnapshot?.publishDeadline || '9999-12-31');
        if (dlA !== dlB) return dlA.localeCompare(dlB);
      }
      return String(b.confirmedAt || b.updatedAt || '').localeCompare(
        String(a.confirmedAt || a.updatedAt || '')
      );
    });
  const todayPublished = creatorPosts.filter(
    (p) => p.dateStr === dateStr && p.publishStatus === 'monitored_published'
  );
  return { readyPosts, todayPublished, allCreatorPosts: creatorPosts };
}

function hydrateMessage(msg, { db, creator, org, allTasks, allCreatorPosts, notifications }) {
  const base = { ...msg };
  if (msg.kind === 'task_card' && msg.refId) {
    const t = allTasks.find((item) => item.id === msg.refId);
    if (t) {
      base.cardData = {
        id: t.id,
        title: t.title,
        instruction: t.instruction,
        status: t.status,
        isAd: Boolean(t.isAd),
        rewardTokens: Number(t.rewardTokens || 0),
        briefLayers: t.briefLayers || null,
        examples: t.examples || null,
        rejectedReason: t.status === 'rejected' ? t.reviewResult?.statusText || '' : '',
        feedbackAudioUrl: t.status === 'rejected' ? t.reviewResult?.feedbackAudioUrl || '' : '',
        requirements: t.requirements || null,
        briefContextForCreator: t.briefContextForCreator || null,
      };
    }
  } else if (msg.kind === 'note_card' && msg.refId) {
    const p = allCreatorPosts.find((item) => item.id === msg.refId);
    if (p) {
      const compliance = evaluateAdCompliance(p, org);
      base.cardData = {
        id: p.id,
        title: p.title,
        body: p.body,
        tags: Array.isArray(p.tags) ? p.tags : [],
        coverUrl: p.coverUrl || (p.imageUrls || [])[0] || '',
        imageUrls: Array.isArray(p.imageUrls) ? p.imageUrls : [],
        contentFormat: p.contentFormat === 'video_script' ? 'video_script' : 'image_post',
        videoScript: p.videoScript || null,
        isAd: Boolean(p.isAd),
        publishStatus: p.publishStatus,
        adCompliancePassed: compliance.passed && compliance.missingSellingPoints.length === 0,
        adComplianceIssues: [
          ...compliance.missingKeywords.map((k) => `必带词：${k}`),
          ...compliance.missingSellingPoints.map((s) => `核心卖点：${s}`),
          ...compliance.hitForbiddenWords.map((w) => `禁词：${w}`),
        ],
        hasPendingAdRequest: Array.isArray(p.adRevisionRequests)
          ? p.adRevisionRequests.some((r) => r.status === 'pending')
          : false,
        titleCharCount: [...String(p.title || '').trim()].length,
        revisionCount: Array.isArray(p.agentRevisionHistory) ? p.agentRevisionHistory.length : 0,
      };
    }
  } else if (msg.kind === 'positioning_card' && msg.refId) {
    const n = notifications.find((item) => item.id === msg.refId);
    if (n) {
      base.cardData = {
        ...n,
      };
    } else if (msg.payload) {
      base.cardData = { ...msg.payload };
    }
  } else if (msg.kind === 'persona_card' && msg.refId) {
    const pt = allTasks.find((item) => item.id === msg.refId);
    if (pt) {
      base.cardData = {
        id: pt.id,
        title: pt.title,
        instruction: pt.instruction,
        status: pt.status,
        personaDimension: pt.personaDimension || '个人偏好',
        rewardTokens: Number(pt.rewardTokens || 0),
      };
    }
  }
  return base;
}

export async function buildAgentHomePayload(creator, org, db) {
  creator.notifications = Array.isArray(creator.notifications) ? creator.notifications : [];
  creator.agentMessages = Array.isArray(creator.agentMessages) ? creator.agentMessages : [];

  const { bundle, mutated } = await getCreatorMicroTaskBundleWithMeta(creator, org, db);
  const { readyPosts, todayPublished, allCreatorPosts } = getVisibleReadyPosts(creator, db);
  const allTasks = (db.microTasks || []).filter((t) => t && t.creatorId === creator.id);

  // Collect actionable tasks (rejected first, then currentTask)
  const pendingTasks = [];
  if (bundle?.currentTask) {
    pendingTasks.push(bundle.currentTask);
  }
  for (const t of allTasks) {
    if (
      t.taskKind !== 'persona_discovery' &&
      (t.status === 'rejected' || t.status === 'pending') &&
      !pendingTasks.some((x) => x.id === t.id) &&
      pendingTasks.length < 5
    ) {
      // Only include rejected tasks or current queued task to preserve sequential order
      if (t.status === 'rejected') pendingTasks.push(t);
    }
  }

  const unreadNotifications = creator.notifications.filter((n) => n && !n.read);
  const personaTask = bundle?.personaTask || null;

  let timelineMutated = Boolean(mutated);

  // First visit welcome message
  if (creator.agentMessages.length === 0) {
    const orgLabel = org?.orgName || '团队';
    appendAgentMessage(creator, {
      role: 'agent',
      kind: 'text',
      text: `嗨，${creator.name}，我是你在「${orgLabel}」的专属 AI 经纪人。以后任务提醒、待发笔记、账号定位升级都会直接发到这里；觉得哪篇笔记口吻不顺，直接按住说话告诉我想怎么改就行。`,
    });
    timelineMutated = true;
  }

  // Ensure active unread positioning notifications appear in chat stream once
  for (const n of unreadNotifications.slice(0, 2).reverse()) {
    if (!creator.agentMessages.some((m) => m.kind === 'positioning_card' && m.refId === n.id)) {
      appendAgentMessage(creator, {
        role: 'agent',
        kind: 'positioning_card',
        refId: n.id,
        text: n.subtitle || n.summary || '你的账号完成新一轮定位升级，点下方查看详情。',
        payload: { ...n },
      });
      timelineMutated = true;
    }
  }

  // Ensure current pending/rejected task appears as a live card once
  const activeTask = bundle?.currentTask || null;
  if (activeTask) {
    const hasCard = creator.agentMessages.some(
      (m) => m.kind === 'task_card' && m.refId === activeTask.id
    );
    if (!hasCard) {
      appendAgentMessage(creator, {
        role: 'agent',
        kind: 'task_card',
        refId: activeTask.id,
        text:
          activeTask.status === 'rejected'
            ? `这条任务有新的审核修改建议，重新补交后就能马上继续：`
            : `今天的实拍素材任务已准备好，选中卡片就可以直接交图或按住说话：`,
      });
      timelineMutated = true;
    }
  }

  // Ensure ready posts appear as interactive 1:1 cards once
  for (const post of readyPosts.slice(0, 3)) {
    const hasCard = creator.agentMessages.some(
      (m) => m.kind === 'note_card' && m.refId === post.id
    );
    if (!hasCard) {
      appendAgentMessage(creator, {
        role: 'agent',
        kind: 'note_card',
        refId: post.id,
        text: post.isAd
          ? `这篇商单笔记已经准备好了（已挂商单红线锁）。微调口吻全绿可直接生效，满意就一键发小红书：`
          : `今天的专属笔记已经帮你写好了！觉得哪里不够顺口，直接按住说话告诉我想怎么改：`,
      });
      timelineMutated = true;
    }
  }

  // Ensure persona discovery card appears if available and no pending card yet
  if (personaTask && !creator.agentMessages.some((m) => m.kind === 'persona_card' && m.refId === personaTask.id)) {
    appendAgentMessage(creator, {
      role: 'agent',
      kind: 'persona_card',
      refId: personaTask.id,
      text: '顺便想更了解你一点，这样以后帮你写的稿子更像你自己：',
    });
    timelineMutated = true;
  }

  const hydratedMessages = creator.agentMessages.map((m) =>
    hydrateMessage(m, {
      db,
      creator,
      org,
      allTasks,
      allCreatorPosts,
      notifications: creator.notifications,
    })
  );

  // Recommend default context pill cleanly (never force auto-overwrite without showing pill)
  let defaultContext = null;
  if (activeTask?.status === 'rejected') {
    defaultContext = { type: 'task', id: activeTask.id, label: `重交任务：${activeTask.title}` };
  } else if (readyPosts.length > 0) {
    defaultContext = {
      type: 'post',
      id: readyPosts[0].id,
      label: `改稿：${readyPosts[0].title}`,
      isAd: Boolean(readyPosts[0].isAd),
    };
  } else if (activeTask) {
    defaultContext = { type: 'task', id: activeTask.id, label: `交素材：${activeTask.title}` };
  }

  const pendingDrawer = {
    pendingCount:
      pendingTasks.length +
      readyPosts.length +
      unreadNotifications.length +
      (personaTask ? 1 : 0),
    pendingTasks: pendingTasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      isAd: Boolean(t.isAd),
      rewardTokens: Number(t.rewardTokens || 0),
      rejectedReason: t.status === 'rejected' ? t.reviewResult?.statusText || '' : '',
    })),
    readyPosts: readyPosts.map((p) => ({
      id: p.id,
      title: p.title,
      isAd: Boolean(p.isAd),
      publishStatus: p.publishStatus,
      contentFormat: p.contentFormat === 'video_script' ? 'video_script' : 'image_post',
      coverUrl: p.coverUrl || (p.imageUrls || [])[0] || '',
    })),
    todayPublishedCount: todayPublished.length,
    unreadNotifications,
    latestPositioning: creator.latestPositioning || null,
    personaTask: personaTask
      ? {
          id: personaTask.id,
          title: personaTask.title,
          instruction: personaTask.instruction,
          personaDimension: personaTask.personaDimension || '个人偏好',
        }
      : null,
  };

  return {
    mutated: timelineMutated,
    messages: hydratedMessages,
    pendingDrawer,
    defaultContext,
    bundle,
  };
}

function detectRewriteSection(text, post) {
  if (/脚本|口播|开头|前3秒|黄金3秒/.test(text) && post?.contentFormat === 'video_script') {
    return 'video_script';
  }
  if (/标题/.test(text) && !/正文|内容|口吻|全文|整篇/.test(text)) {
    return 'title';
  }
  if (/全部|整篇|标题和正文|重写一遍/.test(text)) {
    return 'all';
  }
  return 'body';
}

function stripPlatformHighRiskWords(text) {
  let out = String(text || '');
  const stripped = [];
  for (const w of PLATFORM_HIGH_RISK_WORDS) {
    if (out.includes(w)) {
      out = out.split(w).join('更稳妥');
      stripped.push(w);
    }
  }
  return { text: out, stripped };
}

function extractTopicPitchTitle(text) {
  const cleaned = String(text || '')
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/复制打开小红书|查看.*?主页/g, '')
    .trim();
  if (!cleaned) return '博主自提小红书灵感选题';
  return cleaned.slice(0, 28);
}

function isCreatorHabitStatement(text) {
  return /(我平时|我喜欢|我不喜欢|我不爱|我一般|我习惯|我讨厌|我从来|以后别|口吻|风格|口头禅|千万别)/.test(
    text
  );
}

function isNoteEditIntent(text) {
  return /(改|重写|润色|口吻|口语|短一点|长一点|太硬|太像广告|删掉|去掉|换成|加上|标题|开头|脚本|结尾|语气|接地气)/.test(
    text
  );
}

function isPitchIntent(text) {
  return /(xhslink\.com|xiaohongshu\.com|我想拍|想发|选题|灵感|热点|爆款|参考这篇|拍这个)/.test(
    text
  );
}

function isTaskOrPositioningQuestion(text) {
  return /(怎么拍|拍什么|光线|角度|怎么写|怎么做|定位|人设|方向|任务|要注意什么|要求|为什么)/.test(
    text
  );
}

export async function handleCreatorAgentTurn({
  creator,
  org,
  db,
  saveDb = () => {},
  text = '',
  imageUrls = [],
  audioUrl = '',
  audioDurationSec = 0,
  contextType = '',
  contextId = '',
  submitAsTask = false,
  skipPersona = false,
}) {
  const cleanText = String(text || '').trim();
  const cleanImages = Array.isArray(imageUrls)
    ? imageUrls.map(String).filter(Boolean).slice(0, 3)
    : [];
  const nowLabel = getBeijingNow().label;

  if (!cleanText && cleanImages.length === 0 && !audioUrl && !skipPersona) {
    return { errorStatus: 400, error: '请输入文字、语音或上传至少 1 张实拍图' };
  }

  // Record user message bubble (except pure skipPersona action)
  if (!skipPersona) {
    appendAgentMessage(creator, {
      role: 'creator',
      kind: 'text',
      text: cleanText || (cleanImages.length > 0 ? `已发送 ${cleanImages.length} 张实拍素材` : '发送了一条语音'),
      imageUrls: cleanImages,
      audioUrl,
      audioDurationSec,
      ...(contextType && contextId ? { refId: contextId } : {}),
    });
  }

  let updatedPost = null;
  let updatedTask = null;
  let createdTopic = null;
  let replyMessage = null;
  let intent = 'chat';

  const { readyPosts } = getVisibleReadyPosts(creator, db);
  const allTasks = (db.microTasks || []).filter((t) => t && t.creatorId === creator.id);

  // Path 0: Persona discovery card answer / skip
  if (contextType === 'persona' && contextId) {
    const pTask = allTasks.find((t) => t.id === contextId && t.taskKind === 'persona_discovery');
    if (pTask) {
      intent = 'persona';
      if (skipPersona) {
        skipPersonaDiscoveryTask({ task: pTask, creator, db });
        replyMessage = appendAgentMessage(creator, {
          role: 'agent',
          kind: 'text',
          text: '好呀，这题先跳过，不影响今天的任务和笔记。',
        });
      } else {
        const res = await evaluatePersonaDiscoverySubmission({
          task: pTask,
          creator,
          db,
          inputText: cleanText,
          audioUrl,
          audioDurationSec,
          llmConfig: db.llmConfig,
        });
        updatedTask = pTask;
        const replyText = res?.passed
          ? `记进你的专属人设档案啦${res?.memoriesAdded?.length ? `（新增 ${res.memoriesAdded.length} 条记忆）` : ''}，以后写稿都会更贴合你的真实语气！`
          : pTask.reviewResult?.statusText || '内容稍微有点短啦，再多说 1 句真实想法就行。';
        replyMessage = appendAgentMessage(creator, {
          role: 'agent',
          kind: 'text',
          text: replyText,
        });
      }
      const home = await buildAgentHomePayload(creator, org, db);
      return { ok: true, intent, replyMessage, updatedTask, ...home };
    }
  }

  // Path 1: Explicit task material submission (photos / voice / text submitted directly inside Agent)
  if (submitAsTask || (contextType === 'task' && cleanImages.length > 0)) {
    let targetTask =
      allTasks.find((t) => t.id === contextId && t.taskKind !== 'persona_discovery') ||
      allTasks.find((t) => t.status === 'rejected' && t.taskKind !== 'persona_discovery') ||
      allTasks.find((t) => t.status === 'pending' && t.taskKind !== 'persona_discovery');
    if (targetTask) {
      intent = 'task_submit';
      const result = await submitMicroTaskInstantAndAdvance({
        task: targetTask,
        creator,
        org,
        db,
        saveDb,
        imageUrls: cleanImages,
        inputText: cleanText,
        audioUrl,
        audioDurationSec,
        asrTranscript: cleanText,
        creatorNote: '',
        llmConfig: db.llmConfig,
        asyncDelayMs: 0,
      });
      if (!result?.accepted) {
        replyMessage = appendAgentMessage(creator, {
          role: 'agent',
          kind: 'text',
          text: result?.error || '提交材料还差一点，请按任务要求补充后再发送。',
        });
        const home = await buildAgentHomePayload(creator, org, db);
        return { ok: false, errorStatus: 400, error: result?.error || '素材不符合要求', intent, replyMessage, ...home };
      }
      updatedTask = result.submittedTask || targetTask;
      replyMessage = appendAgentMessage(creator, {
        role: 'agent',
        kind: 'text',
        text: `收到你的素材啦！任务《${targetTask.title}》已提交后台人工审核，审核结果出来我会第一时间发消息给你。`,
      });
      const home = await buildAgentHomePayload(creator, org, db);
      return { ok: true, intent, replyMessage, updatedTask, ...home };
    }
  }

  // Path 2: Conversational note revision (tiered guardrails: organic vs ad!)
  const explicitPost =
    contextType === 'post' && contextId
      ? (db.xhsPosts || []).find((p) => p.id === contextId && p.creatorId === creator.id)
      : null;
  const inferredPost =
    !explicitPost && !isPitchIntent(cleanText) && isNoteEditIntent(cleanText) && readyPosts.length > 0
      ? readyPosts[0]
      : null;
  const targetPost = explicitPost || inferredPost;

  if (targetPost && cleanText) {
    intent = 'note_edit';
    const section = detectRewriteSection(cleanText, targetPost);
    const beforeTitle = String(targetPost.title || '');
    const beforeBody = String(targetPost.body || '');

    // Work on a cloned candidate so an ad guardrail block NEVER mutates the approved ad draft!
    const candidate = JSON.parse(JSON.stringify(targetPost));
    await rewritePostSectionWithAi({
      post: candidate,
      creator,
      org,
      db,
      instruction: cleanText,
      targetSection: section,
    });

    candidate.title = clampXhsTitle(String(candidate.title || ''), 20);
    // Clean platform risk words on organic posts automatically when safe
    let strippedRisk = [];
    if (!targetPost.isAd) {
      const cleanedTitle = stripPlatformHighRiskWords(candidate.title);
      const cleanedBody = stripPlatformHighRiskWords(candidate.body);
      candidate.title = clampXhsTitle(cleanedTitle.text, 20);
      candidate.body = cleanedBody.text;
      strippedRisk = [...new Set([...cleanedTitle.stripped, ...cleanedBody.stripped])];
    }

    const compliance = evaluateAdCompliance(candidate, org);

    if (targetPost.isAd) {
      const adAllGreen =
        compliance.passed &&
        compliance.missingSellingPoints.length === 0 &&
        compliance.hitPlatformRiskWords.length === 0;
      const wantsDeleteCore =
        /(删掉|去掉|不要提|别提|删了)/.test(cleanText) &&
        /(卖点|品牌|产品|关键词|必带|话题)/.test(cleanText);

      if (!adAllGreen || wantsDeleteCore) {
        const issues = [
          ...compliance.missingKeywords.map((k) => `必带词缺失：${k}`),
          ...compliance.missingSellingPoints.map((s) => `核心卖点缺失：${s}`),
          ...compliance.hitForbiddenWords.map((w) => `命中客户禁词：${w}`),
          ...compliance.hitPlatformRiskWords.map((w) => `命中平台高危词：${w}`),
        ];
        if (compliance.titleTooLong) issues.push('标题超过 20 字');
        if (wantsDeleteCore && issues.length === 0) {
          issues.push('涉及删除商单核心卖点或必带词，需媒介/运营确认');
        }

        targetPost.adRevisionRequests = Array.isArray(targetPost.adRevisionRequests)
          ? targetPost.adRevisionRequests
          : [];
        const reqItem = {
          id: makeId('adreq'),
          creatorId: creator.id,
          creatorName: creator.name,
          instruction: cleanText,
          complianceIssues: issues,
          status: 'pending',
          createdAt: nowLabel,
        };
        targetPost.adRevisionRequests.unshift(reqItem);
        targetPost.updatedAt = nowLabel;
        updatedPost = targetPost;

        replyMessage = appendAgentMessage(creator, {
          role: 'agent',
          kind: 'ad_escalation',
          refId: targetPost.id,
          text: `这篇《${targetPost.title}》是品牌商单，原稿已为你妥善保留。你的修改意见触及了商单红线，我已同步给运营和媒介确认，确认好会第一时间通知你。`,
          payload: {
            postId: targetPost.id,
            postTitle: targetPost.title,
            instruction: cleanText,
            issues,
          },
        });
        const home = await buildAgentHomePayload(creator, org, db);
        return { ok: true, intent, replyMessage, updatedPost, ...home };
      }
    }

    // Apply approved revision (organic instant OR ad green-light polish with audit log)
    targetPost.title = candidate.title;
    targetPost.body = candidate.body;
    if (candidate.videoScript) targetPost.videoScript = candidate.videoScript;
    targetPost.adComplianceCheck = compliance;
    targetPost.updatedAt = nowLabel;
    targetPost.agentRevisionHistory = Array.isArray(targetPost.agentRevisionHistory)
      ? targetPost.agentRevisionHistory
      : [];
    targetPost.agentRevisionHistory.unshift({
      id: makeId('rev'),
      instruction: cleanText,
      beforeTitle,
      afterTitle: targetPost.title,
      beforeBody: beforeBody.slice(0, 600),
      afterBody: String(targetPost.body || '').slice(0, 600),
      compliancePassed: compliance.passed,
      createdAt: nowLabel,
    });
    if (targetPost.agentRevisionHistory.length > 20) {
      targetPost.agentRevisionHistory = targetPost.agentRevisionHistory.slice(0, 20);
    }

    // Learn tone preference into creator.memories
    creator.memories = Array.isArray(creator.memories) ? creator.memories : [];
    const prefText = `改稿偏好：${cleanText.slice(0, 80)}`;
    if (!creator.memories.some((m) => m.content === prefText)) {
      creator.memories.unshift({
        id: makeId('m-pref'),
        category: '表达偏好',
        content: prefText,
        source: 'AI 经纪人口头改稿',
        learnedAt: nowLabel,
      });
    }

    updatedPost = targetPost;
    const prefix = targetPost.isAd
      ? `商单红线全绿，已按你的要求微调《${targetPost.title}》并留痕同步后台！满意就能直接发小红书：`
      : `已经帮你把《${targetPost.title}》改好啦（20 字标题与平台合规词已自检通过，改稿偏好也记进你的档案）：`;
    const riskNote =
      strippedRisk.length > 0 ? `顺手替你换掉了高危词：${strippedRisk.join('、')}。` : '';

    replyMessage = appendAgentMessage(creator, {
      role: 'agent',
      kind: 'note_card',
      refId: targetPost.id,
      text: `${prefix}${riskNote}`,
    });
    const home = await buildAgentHomePayload(creator, org, db);
    return { ok: true, intent, replyMessage, updatedPost, ...home };
  }

  // Path 3: Creator self-pitched topic / viral XHS link -> push to Topic Center
  if (isPitchIntent(cleanText)) {
    intent = 'creator_pitch';
    const urlMatch = cleanText.match(/https?:\/\/[^\s，。！？]+/i);
    const title = extractTopicPitchTitle(cleanText);
    db.contentTopics = Array.isArray(db.contentTopics) ? db.contentTopics : [];
    const topic = {
      id: makeId('tp-pitch'),
      orgId: creator.orgId || org?.id || 'org-individual',
      creatorId: creator.id,
      sourceType: 'creator_pitch',
      status: 'candidate',
      title,
      summary: cleanText.slice(0, 240),
      angleType: '博主自提灵感',
      whyThisWorks: urlMatch
        ? `博主在 AI 经纪人对话中投喂了参考链接：${urlMatch[0]}`
        : '博主在 AI 经纪人对话中主动分享的真实生活灵感',
      priority: 'normal',
      isAd: false,
      ...(urlMatch
        ? {
            sourceEvidence: {
              originNoteTitle: title,
              quotes: [urlMatch[0]],
            },
          }
        : {}),
      createdAt: nowLabel,
      updatedAt: nowLabel,
    };
    db.contentTopics.unshift(topic);
    createdTopic = topic;

    replyMessage = appendAgentMessage(creator, {
      role: 'agent',
      kind: 'pitch_ack',
      refId: topic.id,
      text: `太棒的灵感！已帮你收录进「${org?.orgName || '团队'}」选题中心（标签：博主自提），运营确认排期后会第一时间把拍摄任务和稿子推给你。`,
      payload: {
        topicId: topic.id,
        title: topic.title,
        rawUrl: urlMatch ? urlMatch[0] : '',
      },
    });
    const home = await buildAgentHomePayload(creator, org, db);
    return { ok: true, intent, replyMessage, createdTopic, ...home };
  }

  // Path 4: Habit/preference memory chat
  if (isCreatorHabitStatement(cleanText)) {
    intent = 'memory';
    creator.memories = Array.isArray(creator.memories) ? creator.memories : [];
    creator.memories.unshift({
      id: makeId('m-chat'),
      category: '表达偏好',
      content: cleanText.slice(0, 120),
      source: 'AI 经纪人轻聊',
      learnedAt: nowLabel,
    });
    replyMessage = appendAgentMessage(creator, {
      role: 'agent',
      kind: 'text',
      text: `记住啦！已写入你的专属记忆库：「${cleanText.slice(0, 60)}」。后面帮你出稿和提建议都会避开你不喜欢的表达，更贴你自己的口吻。`,
    });
    const home = await buildAgentHomePayload(creator, org, db);
    return { ok: true, intent, replyMessage, ...home };
  }

  // Path 5: Task coaching / positioning explanation
  if (contextType === 'task' || isTaskOrPositioningQuestion(cleanText)) {
    intent = 'coaching';
    const task =
      allTasks.find((t) => t.id === contextId) ||
      allTasks.find((t) => t.status === 'rejected') ||
      allTasks.find((t) => t.status === 'pending') ||
      null;
    const bounds = creator.onboardingProfile?.boundaries || {};
    const boundHint = [
      bounds.canShowFace === false ? '可不露脸拍手部/桌面/特写' : '自然光线半身或产品同框',
      bounds.canRecordVoice === false ? '不录音直接打字讲 1~2 句大实话' : '直接按住说话聊真实感受',
    ].join('；');

    let coachText = '';
    const llmConfig = db.llmConfig;
    const canUseLlm = Boolean(
      llmConfig?.enabled &&
        (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
    );
    if (canUseLlm) {
      try {
        coachText = await callChatCompletion(llmConfig, {
          systemPrompt:
            '你是温暖靠谱的 MCN 小红书 AI 内容经纪人，用不超过 160 字的大白话回答博主的拍摄/任务/账号定位疑问，给出 2-3 条马上能做的建议，不要用 Emoji。',
          userPrompt: `博主：${creator.name}\n赛道：${creator.niche || '生活分享'}\n人设：${creator.personaNotes || ''}\n最新定位：${JSON.stringify(creator.latestPositioning || {})}\n拍摄底线：${boundHint}\n当前任务：${task ? `${task.title} - ${task.instruction}` : '无'}\n博主提问：${cleanText}`,
          temperature: 0.5,
          timeoutMs: 15_000,
        });
      } catch {
        coachText = '';
      }
    }

    if (!coachText) {
      if (/定位|人设|方向/.test(cleanText)) {
        const pos = creator.latestPositioning;
        coachText = pos?.positioningTitle
          ? `你当前的最新定位是「${pos.positioningTitle}」。主打方向：${pos.coreDirection || creator.niche || '真实经验分享'}；口吻风格：${pos.styleNote || '像跟闺蜜讲真话一样自然'}。后面排稿和任务都会围绕这个新方向走，你只管放心拍真实素材就行。`
          : `你目前的赛道是「${creator.niche || '真实生活分享'}」${creator.personaNotes ? `，人设重点是：${creator.personaNotes}` : ''}。后续运营更新定位时会推送定位升级卡给你。`;
      } else if (task) {
        coachText = `这条《${task.title}》拍起来很简单：\n1. ${task.instruction}\n2. 拍摄方式：${boundHint}\n3. 交素材时直接选中上面任务卡，点左下方传 1~3 张原图再按住说话说一句真实感受就行。`;
      } else {
        coachText = `目前没有卡住的必做任务啦。如果你想自己提选题，直接把小红书链接或想法发给我，我会同步进机构选题中心。`;
      }
    }

    replyMessage = appendAgentMessage(creator, {
      role: 'agent',
      kind: 'text',
      text: String(coachText).trim(),
    });
    const home = await buildAgentHomePayload(creator, org, db);
    return { ok: true, intent, replyMessage, ...home };
  }

  // Fallback: Politely steer back to content agent scope (keeps token spend focused)
  intent = 'redirect';
  replyMessage = appendAgentMessage(creator, {
    role: 'agent',
    kind: 'text',
    text: `我是你的专属小红书内容经纪人，主要帮你搞定这 4 件事：\n1. 选中某篇笔记卡片，直接按住说话让我改标题或口吻；\n2. 问我当前任务怎么拍、或者你的账号新定位是什么；\n3. 随口说说你的表达习惯，我帮你记进人设库；\n4. 看到好灵感或爆款链接直接丢给我，我同步进团队选题中心。`,
  });
  const home = await buildAgentHomePayload(creator, org, db);
  return { ok: true, intent, replyMessage, ...home };
}
