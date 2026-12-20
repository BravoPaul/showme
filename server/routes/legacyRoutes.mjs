import { compileTasksForCreator, extractViralInsights, runRedTeamCheck } from '../compiler.mjs';
import { createDefaultWecomConfig } from '../seedData.mjs';
import { buildEveningReportMarkdown, buildMorningPushMarkdown, sendWecomMarkdown } from '../wecom.mjs';
import { ensureCreatorBindPin } from '../wecomBotEngine.mjs';
import { ensureCreatorDefaults } from '../adminAuth.mjs';
import { enrichCreatorForAdmin, pickFields, sanitizeCreatorForPublic } from '../sanitizers.mjs';
import { maybeEnhanceWithLlm } from '../services/llmService.mjs';
import { addWorkLog, consumeTokens, rebalanceOrgQuotasEvenly } from '../services/tokenService.mjs';
import { getBeijingNow, getTodayDateStr } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import { readBody, sendJson } from '../utils/http.mjs';

const CREATOR_MUTABLE_FIELDS = [
  'name',
  'agentName',
  'agentSlogan',
  'xhsHandle',
  'xhsAccountId',
  'contactInfo',
  'niche',
  'personaNotes',
  'wecomUserId',
  'publishStrategy',
  'xhsBoundQr',
  'autoReleaseXhsPost',
];

const ORG_STRATEGY_MUTABLE_FIELDS = [
  'orgName',
  'industry',
  'coreSellingPoints',
  'seoKeywords',
  'forbiddenWords',
  'competitorWords',
  'contentRatio',
];

function bumpVersion(ver = 'v2.1') {
  const m = /^v(\d+)\.(\d+)$/.exec(ver);
  if (!m) return 'v2.2';
  return `v${m[1]}.${Number(m[2]) + 1}`;
}

export async function handlePublicRoutes({ req, res, pathname, store }) {
  const db = store.getDb();
  const saveDb = () => store.save();

  if (req.method === 'POST' && pathname === '/api/public/agent-chat') {
    const body = await readBody(req);
    const { targetType, targetId, intent, customQuestion } = body;

    if (targetType === 'org') {
      const org = db.organizations.find((o) => o.id === targetId);
      if (!org) {
        sendJson(res, 404, { error: '机构不存在' });
        return true;
      }
      const orgMembers = db.creators.filter((c) => c.orgId === org.id);
      let reply = '';
      if (intent === 'income') {
        reply = `我们「${org.orgName}」目前有 ${orgMembers.length} 位员工配了个人智能助理，本月参考带动品牌转化约 ¥${org.contract.monthlyGmvEstimate.toLocaleString()}（视实际运营投入而定）。`;
      } else if (intent === 'capabilities') {
        reply = `平台帮我们统一管住团队关键词（${org.seoKeywords.join('、')}）、自动挑出评论区问价的顾客、看每位同事的更新进度，还统一分配能量点配额。`;
      } else if (intent === 'effort') {
        reply = '同事们不用自己苦想文案，每天顺手花 2~5 分钟拍张图或点下确认，其余交给各自的个人智能助理。';
      } else if (intent === 'invite') {
        reply = `个人可以先免费领养助理试试看；如果是我们团队同事，用组织口令【${org.inviteToken}】注册即可直接加入。`;
      } else {
        reply = `你好！我是「${org.orgName}」的官方品牌助理，点下面问题就能了解我们团队怎么用 ShowMe。`;
      }
      sendJson(res, 200, { reply, inviteCode: org.inviteToken, isOrgInvite: true });
      return true;
    }

    const creator = db.creators.find((c) => c.id === targetId);
    if (!creator) {
      sendJson(res, 404, { error: '助理不存在' });
      return true;
    }
    const p = creator.publicPitch || {};
    let reply = '';

    if (intent === 'income' || /钱|收益|赚/.test(customQuestion || '')) {
      reply = `${p.monthlyIncomeText || '账号持续成长变现中'}。平时不用自己熬夜写稿，注册领养后就能直接上手。`;
    } else if (intent === 'capabilities' || /做什么|能力|功能/.test(customQuestion || '')) {
      reply = `${p.whatAgentDoes}`;
    } else if (intent === 'effort' || /时间|多久|人做/.test(customQuestion || '')) {
      reply = `${p.whatHumanDoes}\n平时大概耗时：${p.dailyMinutes}。`;
    } else if (intent === 'bio' || /是谁|介绍|干什么/.test(customQuestion || '')) {
      reply = `我的主人是「${creator.name}」：${p.ownerBio}（小红书 ${creator.xhsHandle}，目前 ${creator.xhsFollowers.toLocaleString()} 粉）。`;
    } else if (intent === 'invite' || /邀请码|注册/.test(customQuestion || '')) {
      reply = `这是我的专属邀请码：【${creator.inviteCode}】。\n点下方「带码注册」就能立刻领养你自己的个人智能助理。`;
    } else {
      reply = `你好，我是「${creator.agentName}」。想知道我怎么帮主人省时间、涨粉接合作，点下面问题就行。`;
    }

    sendJson(res, 200, {
      reply,
      inviteCode: creator.inviteCode,
      isOrgInvite: false,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/creators/register') {
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    if (!name) {
      sendJson(res, 400, { error: '请填写你的昵称' });
      return true;
    }
    const niche = String(body.niche || '油痘肌护肤 / 成分避坑').trim();
    const xhsHandle = String(body.xhsHandle || `@${name}的护肤日记`).trim();
    const customAssistantName = String(body.agentName || '').trim();
    const codeInput = String(body.inviteCode || body.inviteToken || '').trim();

    const matchedOrg = codeInput
      ? db.organizations.find((o) => o.inviteToken.toLowerCase() === codeInput.toLowerCase())
      : null;

    let referrerCreator = null;
    if (!matchedOrg && codeInput) {
      referrerCreator = db.creators.find(
        (c) => c.inviteCode && c.inviteCode.toLowerCase() === codeInput.toLowerCase()
      );
    }

    if (matchedOrg) {
      const currentMembers = db.creators.filter(
        (c) => c.accountType === 'org_member' && c.orgId === matchedOrg.id
      );
      if (currentMembers.length >= matchedOrg.contract.seatLimit) {
        sendJson(res, 400, {
          error: `「${matchedOrg.orgName}」当前席位已满（${currentMembers.length}/${matchedOrg.contract.seatLimit}），请联系平台扩容`,
        });
        return true;
      }
    }

    const nowLabel = getBeijingNow().label;
    const newInviteCode = `${sliceChars(name, 0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`;
    const isOrgMember = Boolean(matchedOrg);

    const newCreator = {
      id: makeId('c'),
      name,
      avatarText: sliceChars(name, 0, 1),
      avatarBg: isOrgMember ? 'from-violet-500 to-rose-500' : 'from-amber-500 to-rose-500',
      roleTitle: isOrgMember ? `${niche} · 员工号` : `${niche} · 个人博主`,
      accountType: isOrgMember ? 'org_member' : 'individual',
      ownershipType: isOrgMember ? matchedOrg.contract.defaultOwnership : 'individual_owned',
      orgId: isOrgMember ? matchedOrg.id : undefined,
      orgName: isOrgMember ? matchedOrg.orgName : undefined,
      agentName: customAssistantName || `${name}的个人智能助理`,
      agentSlogan: `记住你的真实经历和口吻，每天帮你打理「${niche}」小红书内容`,
      understandingScore: 32,
      xhsHandle,
      xhsFollowers: Math.max(0, Number(body.followers || 0)),
      xhsBoundQr: false,
      publishStrategy: 'mvp_assist',
      inviteCode: newInviteCode,
      invitedCount: 0,
      tokenBalance: isOrgMember ? 0 : db.tokenRules.registerBonus,
      dailyFreeClaimedDate: '',
      orgTokenQuota: 0,
      orgTokenUsed: 0,
      tokenLedger: isOrgMember
        ? []
        : [
            {
              id: makeId('tl'),
              time: nowLabel,
              delta: db.tokenRules.registerBonus,
              reason: '新博主见面礼',
              pool: 'personal',
            },
          ],
      revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
      taskExecution: { weeklyAssigned: 3, weeklyCompleted: 0, lastActive: nowLabel },
      weeklyWorkLogs: [
        {
          id: makeId('wl'),
          time: nowLabel,
          type: 'generate',
          summary: '已按起号心法排好未来 3 天的首发笔记',
          impact: '个人智能助理已就位',
        },
      ],
      publicPitch: {
        monthlyIncomeText: '新号成长期（持续更新积累中）',
        whatAgentDoes: `每天帮我排「${niche}」选题、写成大白话笔记、按点发小红书并回复评论。`,
        whatHumanDoes: '偶尔拍张随手拍、说 1 句真实感受。',
        dailyMinutes: '每天约 3 分钟',
        ownerBio: `新晋 ${niche} 创作者，正在用个人智能助理持续输出。`,
      },
      memories: [
        {
          id: makeId('m'),
          category: '人设标签',
          content: `${isOrgMember ? `加入「${matchedOrg.orgName}」` : '独立个人博主'}，主攻方向：${niche}`,
          source: '初始建档',
          learnedAt: nowLabel,
        },
      ],
    };

    ensureCreatorBindPin(newCreator, db.creators);
    ensureCreatorDefaults(newCreator, db);
    db.creators.push(newCreator);
    if (isOrgMember) rebalanceOrgQuotasEvenly(db, matchedOrg.id);

    let rewardMessage = '';
    if (referrerCreator) {
      referrerCreator.invitedCount = (referrerCreator.invitedCount || 0) + 1;
      if (referrerCreator.accountType === 'individual') {
        referrerCreator.tokenBalance =
          (referrerCreator.tokenBalance || 0) + db.tokenRules.inviteReward;
        referrerCreator.tokenLedger = referrerCreator.tokenLedger || [];
        referrerCreator.tokenLedger.unshift({
          id: makeId('tl-ref'),
          time: nowLabel,
          delta: db.tokenRules.inviteReward,
          reason: `邀请「${name}」注册成功奖励`,
          pool: 'personal',
        });
        rewardMessage = `注册成功！已送给推荐你的「${referrerCreator.name}」+${db.tokenRules.inviteReward} 能量点`;
      } else if (referrerCreator.accountType === 'org_member') {
        const refOrg = db.organizations.find((o) => o.id === referrerCreator.orgId);
        if (refOrg) {
          refOrg.contract.remainingTokenPool += db.tokenRules.inviteReward;
          referrerCreator.orgTokenQuota += db.tokenRules.inviteReward;
          rewardMessage = `注册成功！已为「${referrerCreator.name}」补充 +${db.tokenRules.inviteReward} 机构能量点配额`;
        }
      }
    }

    const compiled = compileTasksForCreator(newCreator, matchedOrg, db.methodology, 3);
    db.tasks = [...compiled, ...db.tasks];
    saveDb();
    sendJson(res, 200, {
      creator: sanitizeCreatorForPublic(newCreator),
      tasks: compiled,
      rewardMessage,
    });
    return true;
  }

  // v3.1.0 Login-free strictly sanitized client review preview link
  const publicPreviewMatch = /^\/api\/public\/post-preview\/([A-Za-z0-9_-]{8,120})$/.exec(pathname);
  if (req.method === 'GET' && publicPreviewMatch) {
    const shareToken = publicPreviewMatch[1];
    const post = (db.xhsPosts || []).find((p) => p?.clientReview?.shareToken === shareToken);
    if (!post) {
      sendJson(res, 404, { error: '该审稿链接已失效或已被作废，请联系运营重新发送' });
      return true;
    }
    const expiresAt = post.clientReview?.expiresAt || '';
    if (expiresAt && Date.now() > new Date(expiresAt).getTime()) {
      sendJson(res, 410, { error: '该审稿链接已过期，请联系运营重新签发预览链接' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === post.creatorId) || null;
    const rawHandle = String(creator?.xhsHandle || creator?.name || '合作博主').replace(/^@/, '');
    sendJson(res, 200, {
      title: String(post.title || '').trim(),
      contentFormat: post.contentFormat === 'video_script' ? 'video_script' : 'image_post',
      coverHeadline: String(post.coverHeadline || '').trim(),
      body: String(post.body || '').trim(),
      tags: Array.isArray(post.tags) ? post.tags : [],
      coverUrl: String(post.coverUrl || '').trim(),
      imageUrls: Array.isArray(post.imageUrls) ? post.imageUrls : [],
      videoScript: post.videoScript || null,
      authorDisplayName: rawHandle,
      authorAvatarText: sliceChars(creator?.avatarText || rawHandle || '博', 0, 1),
      brandName: String(post.adBriefSnapshot?.brandName || '').trim(),
      productName: String(post.adBriefSnapshot?.productName || '').trim(),
      publishDeadline: String(post.adBriefSnapshot?.publishDeadline || '').trim(),
      reviewStatus: String(post.clientReview?.status || 'pending'),
      tokenCreatedAt: String(post.clientReview?.tokenCreatedAt || ''),
      expiresAt,
    });
    return true;
  }

  return false;
}

export async function handleLegacyAdminRoutes({ req, res, pathname, store }) {
  const db = store.getDb();
  const saveDb = () => store.save();

  const claimMatch = /^\/api\/creators\/([^/]+)\/claim-daily-token$/.exec(pathname);
  if (req.method === 'POST' && claimMatch) {
    const creator = db.creators.find((c) => c.id === claimMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '账号不存在' });
      return true;
    }
    if (creator.accountType !== 'individual') {
      sendJson(res, 400, { error: '机构成员直接用机构配额，无需领取个人免费能量点' });
      return true;
    }
    const today = getTodayDateStr();
    if (creator.dailyFreeClaimedDate === today) {
      sendJson(res, 400, { error: '今天的 50 免费能量点已经领过啦，明天再来或做灵感投喂补充' });
      return true;
    }
    creator.dailyFreeClaimedDate = today;
    creator.tokenBalance = (creator.tokenBalance || 0) + db.tokenRules.dailyFree;
    creator.tokenLedger = creator.tokenLedger || [];
    creator.tokenLedger.unshift({
      id: makeId('tl'),
      time: getBeijingNow().label,
      delta: db.tokenRules.dailyFree,
      reason: '领取今日免费能量点',
      pool: 'personal',
    });
    saveDb();
    sendJson(res, 200, { creator: enrichCreatorForAdmin(creator, db) });
    return true;
  }

  const creatorPatchMatch = /^\/api\/creators\/([^/]+)$/.exec(pathname);
  if (req.method === 'PATCH' && creatorPatchMatch) {
    const idx = db.creators.findIndex((c) => c.id === creatorPatchMatch[1]);
    if (idx === -1) {
      sendJson(res, 404, { error: 'Creator not found' });
      return true;
    }
    const body = await readBody(req);
    const patch = pickFields(body, CREATOR_MUTABLE_FIELDS);
    const prevWecom = db.creators[idx].wecomUserId;
    db.creators[idx] = { ...db.creators[idx], ...patch };
    if (patch.name && String(patch.name).trim()) {
      db.creators[idx].name = String(patch.name).trim();
      db.creators[idx].avatarText = sliceChars(db.creators[idx].name, 0, 1);
    }
    ensureCreatorBindPin(db.creators[idx], db.creators);
    if (typeof patch.wecomUserId === 'string') {
      db.wecomBindings = db.wecomBindings || {};
      if (prevWecom && db.wecomBindings[prevWecom] === db.creators[idx].id) {
        delete db.wecomBindings[prevWecom];
      }
      const nextWecom = patch.wecomUserId.trim();
      db.creators[idx].wecomUserId = nextWecom || undefined;
      if (nextWecom) {
        db.wecomBindings[nextWecom] = db.creators[idx].id;
      }
    }
    saveDb();
    sendJson(res, 200, {
      creator: enrichCreatorForAdmin(db.creators[idx], db),
      creators: db.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const compileMatch = /^\/api\/creators\/([^/]+)\/compile-plan$/.exec(pathname);
  if (req.method === 'POST' && compileMatch) {
    const creator = db.creators.find((c) => c.id === compileMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: 'Creator not found' });
      return true;
    }

    const spend = consumeTokens(db, creator, db.tokenRules.compilePlan, '排好未来 3 天笔记');
    if (!spend.ok) {
      sendJson(res, 402, { error: spend.error });
      return true;
    }

    const org = db.organizations.find((o) => o.id === creator.orgId);
    const body = await readBody(req);
    const newTasks = compileTasksForCreator(creator, org, db.methodology, Number(body.count || 3));
    db.tasks = [...newTasks, ...db.tasks];
    addWorkLog(
      creator,
      'generate',
      '按最新起号心法排好了未来 3 天笔记',
      `消耗 ${db.tokenRules.compilePlan} 能量点`
    );
    saveDb();
    sendJson(res, 200, {
      tasks: newTasks,
      creator: enrichCreatorForAdmin(creator, db),
      organizations: db.organizations,
    });
    return true;
  }

  const taskPatchMatch = /^\/api\/tasks\/([^/]+)$/.exec(pathname);
  if (req.method === 'PATCH' && taskPatchMatch) {
    const idx = db.tasks.findIndex((t) => t.id === taskPatchMatch[1]);
    if (idx === -1) {
      sendJson(res, 404, { error: 'Task not found' });
      return true;
    }
    const body = await readBody(req);
    const existing = db.tasks[idx];
    const creator = db.creators.find((c) => c.id === existing.creatorId);
    const org = db.organizations.find((o) => o.id === creator?.orgId);

    if (body.triggerAgentCompile && creator) {
      const spend = consumeTokens(db, creator, db.tokenRules.generate, '助理写稿与活人滤镜润色');
      if (!spend.ok) {
        sendJson(res, 402, { error: spend.error });
        return true;
      }
    }
    if (body.triggerPublish && creator) {
      const spend = consumeTokens(db, creator, db.tokenRules.publish, '发布笔记到小红书');
      if (!spend.ok) {
        sendJson(res, 402, { error: spend.error });
        return true;
      }
    }

    let updatedTask = { ...existing, ...pickFields(body, ['title', 'dateLabel', 'status', 'userInputText', 'userImageUrl', 'userImageUrls', 'draft']) };
    if (body.draft && typeof body.draft === 'object') {
      updatedTask.draft = { ...existing.draft, ...body.draft };
    }

    const nowLabel = getBeijingNow().label;
    if (body.triggerAgentCompile && creator) {
      const userText = String(body.userInputText || existing.sampleUserInput || '').trim();
      let nextBody = existing.draft.body;
      const llmBody = await maybeEnhanceWithLlm(db, creator, existing, userText);
      if (llmBody) {
        nextBody = llmBody;
      } else if (userText) {
        nextBody = `说句大实话 刚实测完忍不住来聊两句\n${userText}\n\n${existing.draft.body}`;
      }

      const filterRes = runRedTeamCheck(nextBody, db.methodology, org?.forbiddenWords || []);
      updatedTask = {
        ...updatedTask,
        status: 'draft_ready',
        userInputText: userText,
        draft: {
          ...updatedTask.draft,
          body: filterRes.autoFixedText,
          humanScore: filterRes.humanScore,
        },
      };

      if (existing.generationMode === 'material_task' && existing.status === 'pending_input') {
        creator.taskExecution = creator.taskExecution || {
          weeklyAssigned: 4,
          weeklyCompleted: 0,
          lastActive: nowLabel,
        };
        creator.taskExecution.weeklyCompleted += 1;
        creator.taskExecution.lastActive = nowLabel;
        if (creator.accountType === 'individual') {
          creator.tokenBalance += db.tokenRules.materialReward;
          creator.tokenLedger.unshift({
            id: makeId('tl-rew'),
            time: nowLabel,
            delta: db.tokenRules.materialReward,
            reason: '完成灵感投喂奖励',
            pool: 'personal',
          });
        }
      }

      if (existing.memoryGain) {
        const hasMem = creator.memories.some((m) => m.content === existing.memoryGain);
        if (!hasMem) {
          creator.understandingScore = Math.min(99, creator.understandingScore + 4);
          creator.memories.unshift({
            id: makeId('mem'),
            category: '真实经历',
            content: existing.memoryGain,
            source: '灵感投喂',
            learnedAt: nowLabel,
          });
        }
      }

      addWorkLog(
        creator,
        'generate',
        `写好了《${updatedTask.draft.title}》并过了一遍活人滤镜`,
        `活人感 ${filterRes.humanScore} 分`
      );
    }

    if (body.triggerPublish && creator) {
      updatedTask.status = 'published';
      addWorkLog(creator, 'publish', `已把《${updatedTask.draft.title}》发到小红书`, '状态：已发布');
    }

    db.tasks[idx] = updatedTask;
    saveDb();
    sendJson(res, 200, {
      task: updatedTask,
      creator: creator ? enrichCreatorForAdmin(creator, db) : undefined,
      organizations: db.organizations,
    });
    return true;
  }

  const replyMatch = /^\/api\/tasks\/([^/]+)\/reply-comment$/.exec(pathname);
  if (req.method === 'POST' && replyMatch) {
    const task = db.tasks.find((t) => t.id === replyMatch[1]);
    if (!task) {
      sendJson(res, 404, { error: '任务不存在' });
      return true;
    }
    const creator = db.creators.find((c) => c.id === task.creatorId);
    const body = await readBody(req);

    const spend = consumeTokens(db, creator, db.tokenRules.replyComment, '评论区问诊回复');
    if (!spend.ok) {
      sendJson(res, 402, { error: spend.error });
      return true;
    }

    addWorkLog(
      creator,
      'comment',
      `回复评论「${sliceChars(String(body.question || ''), 0, 16)}」→「${body.reply || ''}」`,
      `消耗 ${db.tokenRules.replyComment} 能量点`
    );
    saveDb();
    sendJson(res, 200, {
      creator: creator ? enrichCreatorForAdmin(creator, db) : undefined,
      organizations: db.organizations,
    });
    return true;
  }

  const metricsMatch = /^\/api\/tasks\/([^/]+)\/metrics$/.exec(pathname);
  if (req.method === 'POST' && metricsMatch) {
    const idx = db.tasks.findIndex((t) => t.id === metricsMatch[1]);
    if (idx === -1) {
      sendJson(res, 404, { error: 'Task not found' });
      return true;
    }
    const body = await readBody(req);
    const views = Number(body.views || 0);
    const likes = Number(body.likes || 0);
    const saves = Number(body.saves || 0);
    const comments = Number(body.comments || 0);

    db.tasks[idx].metrics = { views, likes, saves, comments };
    db.tasks[idx].status = 'published';

    const engRate =
      views > 0 ? Number((((likes + saves + comments * 2) / views) * 100).toFixed(1)) : 0;
    const arch = db.methodology.archetypes.find((a) => a.id === db.tasks[idx].archetypeId);
    let evolutionNote = '';
    if (arch) {
      arch.usageCount += 1;
      arch.avgEngagementRate = Number((arch.avgEngagementRate * 0.7 + engRate * 0.3).toFixed(1));
      const delta = engRate >= 8 ? 2 : engRate <= 3 ? -2 : 0;
      arch.weightScore = Math.max(60, Math.min(99, arch.weightScore + delta));
      if (delta !== 0) {
        db.methodology.version = bumpVersion(db.methodology.version);
        db.methodology.updatedAt = getBeijingNow().label;
        evolutionNote = `数据已收进心法库：这篇互动率 ${engRate}%，「${arch.name}」推荐权重自动 ${delta > 0 ? '+' : ''}${delta}`;
        db.methodology.evolutionLogs.unshift({
          id: makeId('evo'),
          version: db.methodology.version,
          date: db.methodology.updatedAt,
          source: '数据回流调权',
          summary: evolutionNote,
        });
      }
    }
    saveDb();
    sendJson(res, 200, { task: db.tasks[idx], methodology: db.methodology, evolutionNote });
    return true;
  }

  const orgInviteMatch = /^\/api\/org\/([^/]+)\/invite$/.exec(pathname);
  if (req.method === 'POST' && orgInviteMatch) {
    const org = db.organizations.find((o) => o.id === orgInviteMatch[1]);
    if (!org) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    const currentMembers = db.creators.filter(
      (c) => c.accountType === 'org_member' && c.orgId === org.id
    );
    if (currentMembers.length >= org.contract.seatLimit) {
      sendJson(res, 400, {
        error: `当前机构席位已满（${currentMembers.length}/${org.contract.seatLimit}），请联系平台升级套餐`,
      });
      return true;
    }
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    if (!name) {
      sendJson(res, 400, { error: '请填写员工姓名' });
      return true;
    }
    const roleTitle = String(body.roleTitle || '品牌员工博主').trim();
    const xhsHandle = String(body.xhsHandle || `@${name}的护肤日常`).trim();
    const ownershipType = body.ownershipType || org.contract.defaultOwnership;
    const wecomUserId = String(body.wecomUserId || '').trim() || undefined;
    const nowLabel = getBeijingNow().label;

    const newCreator = {
      id: makeId('c'),
      name,
      wecomUserId,
      avatarText: sliceChars(name, 0, 1),
      avatarBg: 'from-violet-500 to-fuchsia-500',
      roleTitle,
      accountType: 'org_member',
      ownershipType,
      orgId: org.id,
      orgName: org.orgName,
      agentName: `${name}的个人智能助理`,
      agentSlogan: `归属「${org.orgName}」，已自动同步品牌关键词与起号心法`,
      understandingScore: 35,
      xhsHandle,
      xhsFollowers: 0,
      xhsBoundQr: false,
      publishStrategy: 'mvp_assist',
      inviteCode: `${sliceChars(name, 0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`,
      invitedCount: 0,
      tokenBalance: 0,
      orgTokenQuota: 0,
      orgTokenUsed: 0,
      tokenLedger: [],
      revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
      taskExecution: { weeklyAssigned: 3, weeklyCompleted: 0, lastActive: nowLabel },
      weeklyWorkLogs: [
        {
          id: makeId('wl'),
          time: nowLabel,
          type: 'generate',
          summary: '加入机构并自动分配均分能量点配额',
          impact: '首周排期已就绪',
        },
      ],
      publicPitch: {
        monthlyIncomeText: '新入驻员工号成长期',
        whatAgentDoes: `归属「${org.orgName}」，每天帮我写好并发布小红书内容。`,
        whatHumanDoes: '每周随手拍 1~2 张日常照即可。',
        dailyMinutes: '每天约 3 分钟',
        ownerBio: `${org.orgName} ${roleTitle}`,
      },
      memories: [
        {
          id: makeId('m'),
          category: '人设标签',
          content: `加入「${org.orgName}」，角色：${roleTitle}`,
          source: '组织建档',
          learnedAt: nowLabel,
        },
      ],
    };

    ensureCreatorBindPin(newCreator, db.creators);
    ensureCreatorDefaults(newCreator, db);
    db.creators.push(newCreator);
    if (wecomUserId) {
      db.wecomBindings = db.wecomBindings || {};
      db.wecomBindings[wecomUserId] = newCreator.id;
    }
    rebalanceOrgQuotasEvenly(db, org.id);
    const compiled = compileTasksForCreator(newCreator, org, db.methodology, 2);
    db.tasks = [...compiled, ...db.tasks];
    saveDb();
    sendJson(res, 200, {
      creator: enrichCreatorForAdmin(newCreator, db),
      tasks: compiled,
      creators: db.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const orgPatchMatch = /^\/api\/org\/([^/]+)\/strategy$/.exec(pathname);
  if (req.method === 'PATCH' && orgPatchMatch) {
    const idx = db.organizations.findIndex((o) => o.id === orgPatchMatch[1]);
    if (idx === -1) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    const body = await readBody(req);
    const patch = pickFields(body, ORG_STRATEGY_MUTABLE_FIELDS);
    db.organizations[idx] = { ...db.organizations[idx], ...patch };
    saveDb();
    sendJson(res, 200, { organizations: db.organizations });
    return true;
  }

  const quotaMatch = /^\/api\/org\/([^/]+)\/allocate-quotas$/.exec(pathname);
  if (req.method === 'POST' && quotaMatch) {
    const orgId = quotaMatch[1];
    const body = await readBody(req);
    if (body.mode === 'even') {
      rebalanceOrgQuotasEvenly(db, orgId);
    } else if (body.quotas && typeof body.quotas === 'object') {
      for (const [cid, quota] of Object.entries(body.quotas)) {
        const c = db.creators.find((x) => x.id === cid && x.orgId === orgId);
        if (c) c.orgTokenQuota = Math.max(0, Number(quota) || 0);
      }
    }
    saveDb();
    sendJson(res, 200, {
      creators: db.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const detachMatch = /^\/api\/org\/([^/]+)\/detach-member\/([^/]+)$/.exec(pathname);
  if (req.method === 'POST' && detachMatch) {
    const [, orgId, creatorId] = detachMatch;
    const c = db.creators.find((x) => x.id === creatorId && x.orgId === orgId);
    if (!c) {
      sendJson(res, 404, { error: '未找到该成员' });
      return true;
    }

    const wasPersonal = c.ownershipType === 'employee_personal';
    c.accountType = 'individual';
    c.ownershipType = 'individual_owned';
    c.orgId = undefined;
    c.orgName = undefined;
    c.roleTitle = `${c.roleTitle.replace('· 员工号', '').trim()} · 独立博主`;
    c.tokenBalance = db.tokenRules.dailyFree;
    c.orgTokenQuota = 0;
    c.orgTokenUsed = 0;
    c.tokenLedger.unshift({
      id: makeId('tl-det'),
      time: getBeijingNow().label,
      delta: db.tokenRules.dailyFree,
      reason: '移出组织转为独立个人博主，赠送 50 能量点',
      pool: 'personal',
    });
    rebalanceOrgQuotasEvenly(db, orgId);
    saveDb();
    sendJson(res, 200, {
      creators: db.creators.map((item) => enrichCreatorForAdmin(item, db)),
      message: wasPersonal
        ? `「${c.name}」为员工私有号，已和平转为独立个人博主，助理与记忆完整保留`
        : `「${c.name}」已移出机构并释放席位`,
    });
    return true;
  }

  const orgWecomPatchMatch = /^\/api\/org\/([^/]+)\/wecom$/.exec(pathname);
  if (req.method === 'PATCH' && orgWecomPatchMatch) {
    const org = db.organizations.find((o) => o.id === orgWecomPatchMatch[1]);
    if (!org) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    const body = await readBody(req);
    org.wecomConfig = {
      ...createDefaultWecomConfig(),
      ...(org.wecomConfig || {}),
      ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      ...(typeof body.webhookUrl === 'string' ? { webhookUrl: body.webhookUrl.trim() } : {}),
      ...(typeof body.morningTime === 'string' ? { morningTime: body.morningTime.trim() } : {}),
      ...(typeof body.eveningTime === 'string' ? { eveningTime: body.eveningTime.trim() } : {}),
      ...(typeof body.notifyOnPublish === 'boolean'
        ? { notifyOnPublish: body.notifyOnPublish }
        : {}),
    };
    saveDb();
    sendJson(res, 200, { organizations: db.organizations, wecomConfig: org.wecomConfig });
    return true;
  }

  const orgWecomTestMatch = /^\/api\/org\/([^/]+)\/wecom\/test-push$/.exec(pathname);
  if (req.method === 'POST' && orgWecomTestMatch) {
    const org = db.organizations.find((o) => o.id === orgWecomTestMatch[1]);
    if (!org) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    const body = await readBody(req);
    const pushType = body.type === 'evening' ? 'evening' : 'morning';
    const members = db.creators.filter(
      (c) => c.accountType === 'org_member' && c.orgId === org.id
    );
    const todayStr = getTodayDateStr();
    const markdown =
      pushType === 'evening'
        ? buildEveningReportMarkdown(org, members, db.tasks, todayStr)
        : buildMorningPushMarkdown(org, members, db.tasks, todayStr);
    const webhookUrl =
      typeof body.webhookUrl === 'string'
        ? body.webhookUrl.trim()
        : org.wecomConfig?.webhookUrl || '';

    const result = await sendWecomMarkdown(webhookUrl, markdown);
    org.wecomConfig = {
      ...createDefaultWecomConfig(),
      ...(org.wecomConfig || {}),
      lastPushAt: getBeijingNow().label,
      lastPushPreview: result.markdown,
    };
    saveDb();
    sendJson(res, 200, {
      ...result,
      pushType,
      organizations: db.organizations,
    });
    return true;
  }

  // ============ Methodology APIs ============
  if (req.method === 'POST' && pathname === '/api/methodology/archetypes') {
    const body = await readBody(req);
    const nowLabel = getBeijingNow().label;
    const arch = {
      id: makeId('arch'),
      name: body.name || '新护肤模板',
      vertical: body.vertical || '皮肤号通用',
      source: body.source || '平台运营沉淀',
      requiresMaterial: Boolean(body.requiresMaterial),
      materialPromptTemplate: body.materialPromptTemplate || '',
      hookPattern: body.hookPattern || '先抛反差再留评论缺口',
      coverStyle: body.coverStyle || '白底黑字大标题',
      structureSteps: body.structureSteps || ['开头抛观点', '中间讲真实肤感', '结尾留评论钩子'],
      weightScore: Number(body.weightScore || 88),
      usageCount: 0,
      avgEngagementRate: 9.0,
      enabled: true,
    };
    db.methodology.archetypes.unshift(arch);
    db.methodology.version = bumpVersion(db.methodology.version);
    db.methodology.updatedAt = nowLabel;
    db.methodology.evolutionLogs.unshift({
      id: makeId('evo'),
      version: db.methodology.version,
      date: db.methodology.updatedAt,
      source: '运营沉淀',
      summary: `新增起号心法模板「${arch.name}」（权重 ${arch.weightScore}）`,
    });
    saveDb();
    sendJson(res, 200, { methodology: db.methodology });
    return true;
  }

  const archPatchMatch = /^\/api\/methodology\/archetypes\/([^/]+)$/.exec(pathname);
  if (req.method === 'PATCH' && archPatchMatch) {
    const idx = db.methodology.archetypes.findIndex((a) => a.id === archPatchMatch[1]);
    if (idx === -1) {
      sendJson(res, 404, { error: 'Archetype not found' });
      return true;
    }
    const body = await readBody(req);
    const allowedPatch = pickFields(body, [
      'name',
      'vertical',
      'requiresMaterial',
      'materialPromptTemplate',
      'hookPattern',
      'coverStyle',
      'structureSteps',
      'weightScore',
      'enabled',
    ]);
    db.methodology.archetypes[idx] = { ...db.methodology.archetypes[idx], ...allowedPatch };
    db.methodology.updatedAt = getBeijingNow().label;
    saveDb();
    sendJson(res, 200, { methodology: db.methodology });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/methodology/lexicon') {
    const body = await readBody(req);
    if (!body.badPrWord || !body.humanReplacement) {
      sendJson(res, 400, { error: '请填写书面词和替换大白话' });
      return true;
    }
    const nowLabel = getBeijingNow().label;
    db.methodology.lexicon.unshift({
      id: makeId('lex'),
      category: body.category || '皮肤号大白话',
      badPrWord: String(body.badPrWord).trim(),
      humanReplacements: String(body.humanReplacement)
        .split(/[\/,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
    });
    db.methodology.version = bumpVersion(db.methodology.version);
    db.methodology.updatedAt = nowLabel;
    db.methodology.evolutionLogs.unshift({
      id: makeId('evo'),
      version: db.methodology.version,
      date: db.methodology.updatedAt,
      source: '词典更新',
      summary: `新增大白话替换：「${String(body.badPrWord).trim()}」→「${String(body.humanReplacement).trim()}」`,
    });
    saveDb();
    sendJson(res, 200, { methodology: db.methodology });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/methodology/banned-words') {
    const body = await readBody(req);
    const word = String(body.word || '').trim();
    if (word && !db.methodology.bannedWords.includes(word)) {
      db.methodology.bannedWords.unshift(word);
      db.methodology.version = bumpVersion(db.methodology.version);
      db.methodology.updatedAt = getBeijingNow().label;
      db.methodology.evolutionLogs.unshift({
        id: makeId('evo'),
        version: db.methodology.version,
        date: db.methodology.updatedAt,
        source: '活人滤镜扩充',
        summary: `活人滤镜新增拦截词「${word}」`,
      });
      saveDb();
    }
    sendJson(res, 200, { methodology: db.methodology });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/methodology/redteam-check') {
    const body = await readBody(req);
    const result = runRedTeamCheck(body.text || '', db.methodology, []);
    sendJson(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/methodology/extract-viral') {
    const body = await readBody(req);
    const insight = extractViralInsights(body.title || '', body.content || '', db.methodology);
    const arch = db.methodology.archetypes.find((a) => a.id === insight.matchedArchetypeId);
    if (arch) arch.weightScore = Math.min(99, arch.weightScore + insight.suggestedWeightBoost);
    db.methodology.version = bumpVersion(db.methodology.version);
    db.methodology.updatedAt = getBeijingNow().label;
    db.methodology.evolutionLogs.unshift({
      id: makeId('evo'),
      version: db.methodology.version,
      date: db.methodology.updatedAt,
      source: '爆文结构拆解',
      summary: insight.summary,
    });
    saveDb();
    sendJson(res, 200, { insight, methodology: db.methodology });
    return true;
  }

  return false;
}
