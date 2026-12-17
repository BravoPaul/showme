import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { compileTasksForCreator } from './compiler.mjs';
import { UPLOADS_ROOT, resolveLocalUploadPath } from './mediaUpload.mjs';
import { transcribeAudioFile } from './asrAndVision.mjs';
import { runFourStageQaPipeline } from './qaPipeline.mjs';
import { parseAndValidateXhsReceipt } from './xhsReceipt.mjs';
import { renderServerPoster } from './posterRender.mjs';
import {
  downloadWecomAppMedia,
  fetchWecomUserInfo,
  sendWecomAppImage,
  sendWecomAppText,
} from './wecomAppClient.mjs';
import { buildPublishCelebrateMarkdown, sendWecomMarkdown } from './wecom.mjs';
import { generateMpUrlLink } from './mpAuth.mjs';
import {
  cleanChineseSpeechSpacing,
  evaluateMicroTaskSubmission,
  getCreatorMicroTaskBundle,
  spawnOrAdvanceNextMicroTask,
  validateBasicSubmission,
} from './microTaskEngine.mjs';

const execFileAsync = promisify(execFile);

const processedMsgIds = new Set();
const MAX_MSG_CACHE = 500;

function markMsgProcessed(msgKey) {
  if (!msgKey) return true;
  if (processedMsgIds.has(msgKey)) return false;
  processedMsgIds.add(msgKey);
  if (processedMsgIds.size > MAX_MSG_CACHE) {
    const oldest = processedMsgIds.values().next().value;
    processedMsgIds.delete(oldest);
  }
  return true;
}

function getBeijingTime() {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const bj = new Date(utcMs + 8 * 3600000);
  const pad = (n) => String(n).padStart(2, '0');
  return {
    dateStr: `${bj.getFullYear()}-${pad(bj.getMonth() + 1)}-${pad(bj.getDate())}`,
    hhmm: `${pad(bj.getHours())}:${pad(bj.getMinutes())}`,
    label: `${bj.getFullYear()}-${pad(bj.getMonth() + 1)}-${pad(bj.getDate())} ${pad(bj.getHours())}:${pad(bj.getMinutes())}`,
  };
}

export function ensureCreatorBindPin(creator, allCreators = []) {
  if (creator.bindPin && /^\d{6}$/.test(String(creator.bindPin))) {
    return creator.bindPin;
  }
  const existing = new Set(allCreators.map((c) => c.bindPin).filter(Boolean));
  let pin = '';
  for (let i = 0; i < 20; i++) {
    const candidate = String(crypto.randomInt(100000, 999999));
    if (!existing.has(candidate)) {
      pin = candidate;
      break;
    }
  }
  creator.bindPin = pin || String(Date.now()).slice(-6);
  return creator.bindPin;
}

async function convertAmrToMp3IfNeeded(inputPath) {
  if (!inputPath || !fs.existsSync(inputPath)) return inputPath;
  const ext = path.extname(inputPath).toLowerCase();
  if (ext !== '.amr' && ext !== '.silk') return inputPath;

  const mp3Path = inputPath.replace(/\.[^.]+$/, '.mp3');
  try {
    await execFileAsync('ffmpeg', ['-y', '-i', inputPath, '-ar', '16000', '-ac', '1', mp3Path], {
      timeout: 15000,
    });
    if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 100) {
      return mp3Path;
    }
  } catch (err) {
    console.warn('[wecomBotEngine] ffmpeg amr->mp3 failed:', err?.message);
  }
  return inputPath;
}

export function getOrEnsureTodayTask(creator, org, db) {
  const todayStr = getBeijingTime().dateStr;
  const creatorTasks = db.tasks.filter((t) => t.creatorId === creator.id);
  let task =
    creatorTasks.find(
      (t) =>
        t.dayShort === '加更任务' &&
        (t.status === 'pending_input' || t.status === 'draft_ready')
    ) ||
    creatorTasks.find(
      (t) =>
        t.status === 'published' &&
        (t.publishedDate === todayStr || String(t.publishedAt || '').startsWith(todayStr))
    ) ||
    creatorTasks.find((t) => t.status === 'pending_input' || t.status === 'draft_ready');

  if (!task) {
    const compiled = compileTasksForCreator(creator, org, db.methodology, 1);
    db.tasks = [...compiled, ...db.tasks];
    task = compiled[0];
  }
  return task;
}

export function spawnExtraTaskForCreator(creator, org, db) {
  const compiled = compileTasksForCreator(creator, org, db.methodology, 1);
  if (compiled[0]) {
    compiled[0].dayShort = '加更任务';
    compiled[0].dateLabel = '今日推荐时段发布';
    compiled[0].generationMode = 'material_task';
    compiled[0].status = 'pending_input';
    compiled[0].promptForUser =
      compiled[0].promptForUser ||
      '原相机自然光随手拍 1 张真实工作或产品上手图（避开二维码），发语音或打字说 1 句真实体验。';
  }
  db.tasks = [...compiled, ...db.tasks];
  return compiled[0];
}

export function build1v1MicroTaskCardText(creator, bundle) {
  const mt = bundle?.currentTask;
  const approved = bundle?.approvedTodayCount || 0;
  const reqCount = bundle?.dailyRequiredCount || 1;
  const baselineText = approved >= reqCount ? `今日必做已达标（已完成 ${approved} 个）` : `今日必做：${approved} / ${reqCount}`;
  const points = Number(creator?.tokenBalance || bundle?.tokenBalance || 0);

  if (!mt) {
    return `你好 ${creator.name}，当前累计 ${points} 积分（${baselineText}）。回复「下一个」领取新任务继续赚积分。`;
  }

  const reqParts = [];
  if (mt.requirements?.requireImage) reqParts.push(`发 ${mt.requirements.minImages || 1} 张日常实拍图`);
  if (mt.requirements?.requireTextOrVoice) reqParts.push(`说 1 句真实感受（语音或打字）`);
  const reqSummary = reqParts.length > 0 ? reqParts.join(' + ') : '按上方说明直接回复即可';

  return [
    `今日任务 #${mt.seqNo}（奖励 +${mt.rewardTokens} 积分）`,
    `当前积分：${points} ｜ ${baselineText}`,
    ``,
    `任务：${mt.title}`,
    `需要你做：${mt.instruction}`,
    ``,
    `直接在这里回复：${reqSummary}`,
    `（提交后后台自动审核并入账积分；要发的小红书成品请直接打开小程序「今日小红书」一键保存发布）`,
  ].join('\n');
}

export function build1v1DailyTaskCardText(creator, org, task) {
  const followers = creator.xhsFollowers || 0;
  const goalTip =
    followers >= 1000
      ? `${followers} 粉 · 已解锁外单 50% 现金分成`
      : `${followers} / 1,000 粉 · 还差 ${1000 - followers} 粉解锁外单分成`;
  const completed = creator.taskExecution?.weeklyCompleted || 0;
  const assigned = creator.taskExecution?.weeklyAssigned || 5;
  const prompt =
    task?.promptForUser ||
    '原相机自然光拍 1 张真实场景/产品上手图（避开二维码），直接在这里发语音或打字说 1 句大实话。';

  if (task?.status === 'published') {
    return [
      `✅ ${creator.name}，你今天的小红书任务已经完成打卡啦！`,
      `• 已发笔记：《${task.draft?.title || task.title}》`,
      `• 本周进度：${completed} / ${assigned} ｜ 账号：${goalTip}`,
      ``,
      `如需今天再加更 1 篇，直接回复「加更」即可～`,
    ].join('\n');
  }

  const imgCount = (task?.userImageUrls || []).length;
  const imgHint = imgCount > 0 ? `（已同步 ${imgCount} 张实拍图）` : '';

  return [
    `☀️ 你好 ${creator.name}！今日 3 分钟小红书任务已就绪`,
    `• 所属：${org ? org.orgName : '个人博主'} ｜ ${goalTip}`,
    `• 选题心法：「${task?.methodologyTag || '活人实拍'}」｜ 本周打卡 ${completed}/${assigned}`,
    ``,
    `📸 拍图与语音指令${imgHint}：`,
    `${prompt}`,
    ``,
    `👉 直接在这个微信对话框里：`,
    `1）先发 1~3 张随手拍原图`,
    `2）再发 1 条语音或打字说 1 句真实感受`,
    `（我会立刻跑 4 道防限流质检，把纯享复制正文 + 3:4 封面大图发回这里，小程序也会实时同步！）`,
  ].join('\n');
}

function formatQaStageEmoji(status) {
  if (status === 'green') return '🟢';
  if (status === 'red') return '🔴';
  return '🟡';
}

function buildDynamicDraft(creator, org, task, userInputText, forceAngleRewrite = false) {
  const roleShort = (creator.roleTitle || '一线顾问').split('·')[0].trim();
  const primaryKw = (org?.seoKeywords?.[0] || task.draft?.tags?.[0] || '真实体验').replace(/^#/, '');
  const sellPoint = org?.coreSellingPoints?.[0] || '成分实在不玩虚的';
  const cleanInput = String(userInputText || '').trim();
  const shortQuote = (cleanInput || `坚持${primaryKw}实测总结`).replace(/\s+/g, ' ').slice(0, 18);

  if (forceAngleRewrite) {
    const body = [
      `顶锅盖换个角度聊聊 ${primaryKw}（${creator.name} 一线大实话）`,
      cleanInput ? `今天自己上手又试了一轮：${cleanInput}` : `平时接待最多人踩坑的地方，今天一次讲透`,
      ``,
      `省流避坑 3 条：`,
      `1）先看自己肤质和耐受度，别看到全网吹就闭眼冲`,
      `2）这款核心就是「${sellPoint}」，胜在稳妥不折腾，但别指望一晚换头`,
      `3）追求浓香或者厚重封闭感的姐妹，可以直接划走省钱`,
      ``,
      `👇 评论区报一下你现在用的搭配，我抽空挨个帮你看`,
    ].join('\n');
    const title = `换个角度说大实话｜${shortQuote}（${primaryKw}避坑）`;
    return {
      body,
      title,
      alternativeTitles: [
        title,
        `无广实测｜${shortQuote}（${roleShort}真实体验）`,
        `到底谁还在乱买 ${primaryKw}？省流总结来了`,
      ],
      coverHeadline: `${primaryKw.slice(0, 6)} / ${shortQuote.slice(0, 9)} / 换视角避坑`,
    };
  }

  if (cleanInput) {
    const body = [
      `无广开麦！作为${roleShort}，刚顺手实测完说几句大实话`,
      `${cleanInput}`,
      ``,
      `顺手帮大家划个重点（少交点智商税）：`,
      `1）真实肤感比吹上天的宣传词靠谱多了，这款主打「${sellPoint}」`,
      `2）如果你是冲着 #${primaryKw} 来的，别乱叠一堆猛药，先精简 2~3 步把状态稳住`,
      `3）丑话说在前头：挑肤质、对香精或质地有执念的，还是先局部试清楚再决定`,
      ``,
      `👇 评论区直接报你现在的肤质和困扰，我抽空挨个回`,
    ].join('\n');
    const title = `无广实测｜${shortQuote}（${roleShort}说句大实话）`;
    return {
      body,
      title,
      alternativeTitles: [
        title,
        `顶锅盖聊聊 ${primaryKw}：${shortQuote}`,
        task.draft.title,
      ],
      coverHeadline: `${primaryKw.slice(0, 6)} / ${shortQuote.slice(0, 9)} / 实拍大实话`,
    };
  }

  return {
    body: task.draft.body,
    title: task.draft.title,
    alternativeTitles: task.draft.alternativeTitles || [task.draft.title],
    coverHeadline: task.draft.coverHeadline || task.draft.title,
  };
}

async function generateAndDeliverDraft({
  creator,
  org,
  task,
  userInputText,
  forceRewrite,
  fromUser,
  db,
  saveDb,
  transport,
  maybeEnhanceWithLlm,
  maybeRewriteWithLlm,
}) {
  let initialBody = '';
  let dynamicMeta = buildDynamicDraft(creator, org, task, userInputText, forceRewrite);

  if (typeof maybeEnhanceWithLlm === 'function') {
    const llmBody = await maybeEnhanceWithLlm(
      creator,
      task,
      forceRewrite ? `请换一个全新切入角度重写：${userInputText || task.draft.title}` : userInputText
    );
    if (llmBody) initialBody = llmBody;
  }
  if (!initialBody) {
    initialBody = dynamicMeta.body;
  }

  const imageUrls = task.userImageUrls || (task.userImageUrl ? [task.userImageUrl] : []);
  const imageFiles = imageUrls.map((url) => ({
    url,
    filePath: resolveLocalUploadPath(url),
  }));

  const sameOrgCreatorIds = new Set(
    org ? db.creators.filter((c) => c.orgId === org.id).map((c) => c.id) : [creator.id]
  );
  const annotatedTasks = db.tasks.map((t) => ({
    ...t,
    _sameOrg: sameOrgCreatorIds.has(t.creatorId),
  }));

  const qaReport = await runFourStageQaPipeline({
    creator,
    org,
    methodology: db.methodology,
    task,
    rawBody: initialBody,
    userInputText,
    imageFiles,
    allTasks: annotatedTasks,
    integrationConfig: db.integrationConfig,
    llmRewriteFn: db.llmConfig?.enabled ? maybeRewriteWithLlm : null,
  });

  const poster = await renderServerPoster({
    taskId: task.id,
    photoFilePath: imageFiles[0]?.filePath || null,
    headline: dynamicMeta.coverHeadline,
    subline: task.draft?.coverSubline || task.methodologyTag || '真实实测',
    authorHandle: creator.xhsHandle,
    humanScore: qaReport.humanScore,
    theme: task.draft?.coverTheme || 'rose',
  });

  const taskIdx = db.tasks.findIndex((t) => t.id === task.id);
  const updatedTask = {
    ...task,
    status: qaReport.passed ? 'draft_ready' : 'pending_input',
    userInputText: userInputText || task.userInputText || '',
    userImageUrls: imageUrls,
    userImageUrl: imageUrls[0] || task.userImageUrl,
    posterUrl: poster.url,
    qaReport: {
      passed: qaReport.passed,
      overallStatus: qaReport.overallStatus,
      humanScore: qaReport.humanScore,
      similarityPct: qaReport.similarityPct,
      replacedCount: qaReport.replacedCount,
      stages: qaReport.stages,
    },
    draft: {
      ...task.draft,
      title: dynamicMeta.title,
      alternativeTitles: dynamicMeta.alternativeTitles,
      coverHeadline: dynamicMeta.coverHeadline,
      body: qaReport.finalBody,
      humanScore: qaReport.humanScore,
    },
  };

  if (taskIdx !== -1) {
    db.tasks[taskIdx] = updatedTask;
  }

  if (userInputText) {
    const memSnippet = `微信聊天投喂：${userInputText.slice(0, 40)}`;
    if (!creator.memories.some((m) => m.content === memSnippet)) {
      creator.understandingScore = Math.min(99, (creator.understandingScore || 40) + 2);
      creator.memories.unshift({
        id: `mem-wc-${Date.now()}`,
        category: '真实经历',
        content: memSnippet,
        source: '个人微信1v1助理',
        learnedAt: getBeijingTime().label,
      });
    }
  }

  creator.taskExecution = creator.taskExecution || {
    weeklyAssigned: 5,
    weeklyCompleted: 0,
    lastActive: '刚刚',
  };
  creator.taskExecution.lastActive = '刚刚（微信生成成稿）';

  creator.weeklyWorkLogs = creator.weeklyWorkLogs || [];
  creator.weeklyWorkLogs.unshift({
    id: `wl-wc-${Date.now()}`,
    time: '刚刚',
    type: 'generate',
    summary: `个人微信 1v1 完成《${updatedTask.draft.title}》4 道质检与封面合成`,
    impact: `活人感 ${qaReport.humanScore} 分 · 查重 ${qaReport.similarityPct}%`,
  });

  saveDb();

  // Message 1: QA Summary + Title Switch Instructions
  const stageLine = qaReport.stages
    .map((s) => `${formatQaStageEmoji(s.status)} ${s.label}：${s.summary}`)
    .join('\n');
  const altList = (updatedTask.draft.alternativeTitles || [])
    .slice(0, 3)
    .map((t, idx) => `${idx + 1}. ${t}`)
    .join('\n');

  const msg1 = [
    qaReport.passed
      ? `✅ 成稿已通过 4 道防限流质检（已实时同步至小程序）`
      : `⚠️ 视觉初审有拦截提示，请先核对图片后再发`,
    stageLine,
    ``,
    `📝 备选标题（直接回复数字 1 / 2 / 3 秒换标题重出封面，回复「重写」换角度）：`,
    altList,
    ``,
    `👇 请长按复制【下一条纯享正文】并保存【下方 3:4 封面大图】去小红书发布；发完把小红书分享链接直接丢回本对话框即完成今日打卡！`,
  ].join('\n');

  // Message 2: Pure One-Press Copy Bubble (ZERO system noise)
  const tagsLine = (updatedTask.draft.tags || []).join(' ');
  const msg2 = `${updatedTask.draft.title}\n\n${updatedTask.draft.body}\n\n${tagsLine}`.trim();

  await transport.sendText(fromUser, msg1);
  await transport.sendText(fromUser, msg2);
  await transport.sendImage(fromUser, poster.filePath, poster.url);

  return updatedTask;
}

export async function handleWecom1v1Incoming({
  msg,
  db,
  saveDb,
  transport,
  maybeEnhanceWithLlm,
  maybeRewriteWithLlm,
}) {
  const fromUser = String(msg.FromUserName || '').trim();
  if (!fromUser) return { ok: false, error: 'missing FromUserName' };

  const dedupKey = msg.MsgId
    ? `id:${msg.MsgId}`
    : msg.Event
      ? `ev:${fromUser}:${msg.CreateTime}:${msg.Event}`
      : '';
  if (dedupKey && !markMsgProcessed(dedupKey)) {
    return { ok: true, deduplicated: true };
  }

  const msgType = String(msg.MsgType || 'text').toLowerCase();
  const content = String(msg.Content || '').trim();

  db.wecomBindings = db.wecomBindings || {};
  for (const c of db.creators) {
    ensureCreatorBindPin(c, db.creators);
  }

  // 1) Explicit 6-digit PIN binding ("绑定 826491" or bare 6-digit PIN when unbound)
  const pinMatch = /^绑定\s*[:：]?\s*(\d{6})$/.exec(content) || (/^\d{6}$/.test(content) ? [content, content] : null);
  if (msgType === 'text' && pinMatch) {
    const pin = pinMatch[1];
    const targetCreator = db.creators.find((c) => c.bindPin === pin);
    if (!targetCreator) {
      await transport.sendText(
        fromUser,
        `⚠️ 未找到绑定码「${pin}」，请打开 ShowMe 微信小程序查看你专属的 6 位绑定口令后再发送。`
      );
      return { ok: true };
    }
    // Remove old binding if any
    for (const [uid, cid] of Object.entries(db.wecomBindings)) {
      if (cid === targetCreator.id && uid !== fromUser) {
        delete db.wecomBindings[uid];
      }
    }
    targetCreator.wecomUserId = fromUser;
    db.wecomBindings[fromUser] = targetCreator.id;
    const org = targetCreator.orgId
      ? db.organizations.find((o) => o.id === targetCreator.orgId) || null
      : null;
    const task = getOrEnsureTodayTask(targetCreator, org, db);
    saveDb();

    await transport.sendText(
      fromUser,
      `🔗 绑定成功！你的个人微信已与 ShowMe 小程序账号「${targetCreator.name}」永久实时打通。\n\n${build1v1DailyTaskCardText(targetCreator, org, task)}`
    );
    return { ok: true, creator: targetCreator, task };
  }

  // 2) Direct chat onboarding ("入驻 shanye-2026 张三" or "入驻 个人 小红")
  const joinMatch = /^入驻\s+(\S+)\s+(.+)$/.exec(content);
  if (msgType === 'text' && joinMatch) {
    const code = joinMatch[1].trim();
    const name = joinMatch[2].trim();
    const isPersonal = code === '个人' || code === '独立';
    const matchedOrg = isPersonal
      ? null
      : db.organizations.find((o) => o.inviteToken.toLowerCase() === code.toLowerCase());

    if (!isPersonal && !matchedOrg) {
      await transport.sendText(
        fromUser,
        `⚠️ 未找到团队口令「${code}」。请核对后重试（如：入驻 shanye-2026 ${name}，或发：入驻 个人 ${name}）。`
      );
      return { ok: true };
    }

    const newCreator = {
      id: `c-wc-${Date.now()}`,
      name,
      avatarText: name.slice(0, 1),
      avatarBg: matchedOrg ? 'from-rose-500 to-orange-400' : 'from-amber-500 to-rose-500',
      roleTitle: matchedOrg ? `${matchedOrg.industry} · 员工号` : '护肤测评 · 个人博主',
      accountType: matchedOrg ? 'org_member' : 'individual',
      ownershipType: matchedOrg ? matchedOrg.contract.defaultOwnership : 'individual_owned',
      orgId: matchedOrg?.id,
      orgName: matchedOrg?.orgName,
      wecomUserId: fromUser,
      agentName: `${name}的个人智能助理`,
      agentSlogan: '在个人微信每天 3 分钟发图说大实话，实时同步小程序',
      understandingScore: 36,
      xhsHandle: `@${name}的真实记录`,
      xhsFollowers: 0,
      xhsBoundQr: false,
      publishStrategy: 'mvp_assist',
      inviteCode: `${name.slice(0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`,
      invitedCount: 0,
      tokenBalance: matchedOrg ? 0 : db.tokenRules.registerBonus,
      dailyFreeClaimedDate: '',
      orgTokenQuota: 1200,
      orgTokenUsed: 0,
      tokenLedger: [],
      revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
      taskExecution: { weeklyAssigned: 5, weeklyCompleted: 0, lastActive: '刚刚（微信入驻）' },
      weeklyWorkLogs: [
        {
          id: `wl-wc-${Date.now()}`,
          time: '刚刚',
          type: 'generate',
          summary: '通过个人微信 1v1 对话入驻并生成首日任务',
          impact: '已与小程序双向同步',
        },
      ],
      publicPitch: {
        monthlyIncomeText: '冲刺千粉商业化门槛中',
        whatAgentDoes: '每天在微信推送 3 分钟任务，自动 4 道质检并合成封面。',
        whatHumanDoes: '拍 1 张原图 + 说 1 句大实话。',
        dailyMinutes: '每天约 3 分钟',
        ownerBio: `${matchedOrg ? matchedOrg.orgName : '独立博主'}`,
      },
      memories: [
        {
          id: `m-wc-${Date.now()}`,
          category: '人设标签',
          content: `${matchedOrg ? `加入「${matchedOrg.orgName}」` : '独立博主'}，通过个人微信激活`,
          source: '个人微信建档',
          learnedAt: getBeijingTime().label,
        },
      ],
    };
    ensureCreatorBindPin(newCreator, db.creators);
    db.creators.push(newCreator);
    db.wecomBindings[fromUser] = newCreator.id;
    const task = getOrEnsureTodayTask(newCreator, matchedOrg, db);
    saveDb();

    await transport.sendText(
      fromUser,
      `🎉 欢迎 ${name}！已为你开通${matchedOrg ? `「${matchedOrg.orgName}」员工号` : '独立博主档案'}。\n你的小程序同步码为：【${newCreator.bindPin}】（在 ShowMe 小程序输入该码即可随时两端同步）。\n\n${build1v1DailyTaskCardText(newCreator, matchedOrg, task)}`
    );
    return { ok: true, creator: newCreator, task };
  }

  // 3) Resolve bound creator
  let creator =
    (db.wecomBindings[fromUser] &&
      db.creators.find((c) => c.id === db.wecomBindings[fromUser])) ||
    db.creators.find((c) => c.wecomUserId && c.wecomUserId === fromUser) ||
    null;

  if (!creator) {
    const memberInfo = db.wecomAppConfig?.corpId
      ? await fetchWecomUserInfo(db.wecomAppConfig, fromUser)
      : null;
    const greetingName = memberInfo?.name ? `${memberInfo.name}，` : '';
    await transport.sendText(
      fromUser,
      [
        `👋 ${greetingName}欢迎连接 ShowMe 每日 3 分钟个人智能助理！`,
        `请任选一种方式完成 1 秒激活（与微信小程序实时同步）：`,
        `1）若你已打开过 ShowMe 小程序：复制小程序里的 6 位连接码发给我，例如：绑定 826491`,
        `2）若你是首次使用：直接回复「入驻 团队口令 你的姓名」，例如：入驻 shanye-2026 小满（独立博主发：入驻 个人 你的昵称）`,
      ].join('\n')
    );
    return { ok: true };
  }

  // Sync reverse mapping
  if (db.wecomBindings[fromUser] !== creator.id) {
    db.wecomBindings[fromUser] = creator.id;
  }

  const org = creator.orgId
    ? db.organizations.find((o) => o.id === creator.orgId) || null
    : null;
  let todayTask = getOrEnsureTodayTask(creator, org, db);

  // 4) Event messages (subscribe / enter_agent)
  if (msgType === 'event') {
    const ev = String(msg.Event || '').toLowerCase();
    if (ev === 'subscribe' || ev === 'enter_agent') {
      const urlLink = await generateMpUrlLink(db?.integrationConfig, 'today');
      await transport.sendText(
        fromUser,
        [
          `你好 ${creator.name}，ShowMe 提醒助手已就绪！`,
          `• 需要重改素材或今日小红书笔记排好时，我会第一时间在这里通知你。`,
          urlLink
            ? `👉 点此直达「ShowMe」微信小程序：${urlLink}`
            : `请打开「ShowMe」微信小程序查看今日任务与笔记。`,
        ].join('\n')
      );
    }
    return { ok: true, creator, task: todayTask };
  }

  // 5) Prevent accidental micro-task submissions via WeCom 1v1 chat replies (e.g., "好的收到", casual images/voice).
  // All actual task submissions happen inside the Mini-Program so photos/audio never get lost or mis-submitted.
  const urlLink = await generateMpUrlLink(db?.integrationConfig, 'today');
  await transport.sendText(
    fromUser,
    [
      `收到啦，${creator.name}！`,
      `为了防止回复消息误交素材，任务传图与录音请直接在「ShowMe」微信小程序完成。`,
      urlLink
        ? `👉 点此一键打开今日任务：${urlLink}`
        : `请打开「ShowMe」微信小程序操作今日任务或查看今日笔记。`,
    ].join('\n')
  );
  return { ok: true, creator, task: todayTask };
}

export async function notifyCreatorTaskRejectedWecom({ creator, org, task, reason, db }) {
  const nowStr = getBeijingTime().label;
  const cleanReason =
    cleanChineseSpeechSpacing(reason || '') ||
    '请按任务要求调整后重新提交';
  const toUser =
    String(creator?.wecomUserId || '').trim() ||
    Object.entries(db?.wecomBindings || {}).find(([, cid]) => cid === creator?.id)?.[0] ||
    '';
  const urlLink = await generateMpUrlLink(db?.integrationConfig, 'today');

  const text = [
    `【审核未通过】请重新完成今日任务`,
    `任务：第 ${task?.seqNo || 1} 题 · ${task?.title || '今日任务'}`,
    `未通过的理由：${cleanReason}`,
    ``,
    `小程序已保留你上次提交的素材，只需替换有问题的一项即可：`,
    urlLink
      ? `👉 一键直达修改：${urlLink}`
      : `请打开「ShowMe」微信小程序，当前已自动定位到该任务。`,
  ].join('\n');

  const cfg = db?.wecomAppConfig;
  if (toUser && cfg?.enabled && cfg?.corpId && cfg?.secret && cfg?.agentId) {
    const res = await sendWecomAppText(cfg, toUser, text);
    if (res.ok) {
      return {
        sent: true,
        channel: 'wecom_app',
        target: toUser,
        sentAt: nowStr,
        urlLink,
        note: `已通过企业微信通知 ${creator?.name || toUser} (${toUser})`,
        preview: text,
      };
    }
    return {
      sent: false,
      channel: 'wecom_app',
      target: toUser,
      sentAt: nowStr,
      urlLink,
      note: `企微推送失败（${res.error || '请检查应用配置'}），小程序端已置顶提醒`,
      preview: text,
    };
  }

  if (org?.wecomConfig?.enabled && org?.wecomConfig?.webhookUrl) {
    const md = [
      `### 【审核未通过】请 ${creator?.name || '博主'} 重新提交任务`,
      `> 任务：第 ${task?.seqNo || 1} 题 · ${task?.title || '今日任务'}`,
      `> **未通过的理由**：${cleanReason}`,
      ``,
      urlLink
        ? `[👉 点此直达 ShowMe 小程序修改](${urlLink})`
        : `请打开「ShowMe」微信小程序修改后重新提交。`,
    ].join('\n');
    const res = await sendWecomMarkdown(org.wecomConfig.webhookUrl, md);
    if (res.ok && !res.dryRun) {
      return {
        sent: true,
        channel: 'wecom_webhook',
        target: org.orgName || '企微群',
        sentAt: nowStr,
        urlLink,
        note: `已通过机构企微群通知 ${creator?.name || '博主'}`,
        preview: text,
      };
    }
  }

  return {
    sent: false,
    channel: 'none',
    target: toUser,
    sentAt: nowStr,
    urlLink,
    note: toUser
      ? '企微自建应用未完整配置，小程序端已置顶展示未通过理由'
      : '该博主暂未绑定企微成员账号（可在账号管理中补填），小程序端已置顶展示未通过理由',
    preview: text,
  };
}

export async function notifyCreatorNoteReadyWecom({ creator, org, post, db }) {
  const nowStr = getBeijingTime().label;
  const toUser =
    String(creator?.wecomUserId || '').trim() ||
    Object.entries(db?.wecomBindings || {}).find(([, cid]) => cid === creator?.id)?.[0] ||
    '';
  const urlLink = await generateMpUrlLink(db?.integrationConfig, 'xhs');
  const imgCount = Array.isArray(post?.imageUrls) ? post.imageUrls.filter(Boolean).length : 0;

  const text = [
    `【今日小红书笔记已排好】可直接一键发布`,
    `标题：${post?.title || '今日笔记'}`,
    `配图：已按序排好 ${imgCount} 张发布图`,
    ``,
    urlLink
      ? `👉 点此直达「今日笔记」一键存图发帖：${urlLink}`
      : `请打开「ShowMe」微信小程序，切到「今日笔记」按两步复制发布即可。`,
  ].join('\n');

  const cfg = db?.wecomAppConfig;
  if (toUser && cfg?.enabled && cfg?.corpId && cfg?.secret && cfg?.agentId) {
    const res = await sendWecomAppText(cfg, toUser, text);
    if (res.ok) {
      return {
        sent: true,
        channel: 'wecom_app',
        target: toUser,
        sentAt: nowStr,
        urlLink,
        note: `已企微通知 ${creator?.name || toUser} (${toUser}) 查收今日笔记`,
        preview: text,
      };
    }
    return {
      sent: false,
      channel: 'wecom_app',
      target: toUser,
      sentAt: nowStr,
      urlLink,
      note: `今日笔记已下发小程序（企微推送失败：${res.error || '请检查配置'}）`,
      preview: text,
    };
  }

  if (org?.wecomConfig?.enabled && org?.wecomConfig?.webhookUrl) {
    const md = [
      `### 【今日笔记已排好】${creator?.name || '博主'} 可直接发小红书`,
      `> 标题：${post?.title || '今日笔记'}（${imgCount} 张配图）`,
      ``,
      urlLink
        ? `[👉 点此直达 ShowMe 今日笔记](${urlLink})`
        : `请打开「ShowMe」微信小程序「今日笔记」一键发布。`,
    ].join('\n');
    const res = await sendWecomMarkdown(org.wecomConfig.webhookUrl, md);
    if (res.ok && !res.dryRun) {
      return {
        sent: true,
        channel: 'wecom_webhook',
        target: org.orgName || '企微群',
        sentAt: nowStr,
        urlLink,
        note: `已通过机构企微群通知 ${creator?.name || '博主'} 查收今日笔记`,
        preview: text,
      };
    }
  }

  return {
    sent: false,
    channel: 'none',
    target: toUser,
    sentAt: nowStr,
    urlLink,
    note: toUser
      ? '今日笔记已下发小程序（企微自建应用未启用）'
      : '今日笔记已下发小程序（该博主未绑定企微账号）',
    preview: text,
  };
}

export async function notifyCreatorNudgeWecom({ creator, org, pendingReason, db }) {
  const nowStr = getBeijingTime().label;
  const toUser =
    String(creator?.wecomUserId || '').trim() ||
    Object.entries(db?.wecomBindings || {}).find(([, cid]) => cid === creator?.id)?.[0] ||
    '';
  const urlLink = await generateMpUrlLink(db?.integrationConfig, 'today');
  const reasonLine =
    String(pendingReason || '').trim() ||
    '今天的必做素材还没提交哦，花 3 分钟拍 1 张原图、说 1 句真实感受就能完成。';

  const text = [
    `【今日 3 分钟任务提醒】`,
    `${creator?.name || '你好'}，${reasonLine}`,
    ``,
    urlLink
      ? `👉 点此直达今日任务：${urlLink}`
      : `请打开「ShowMe」微信小程序提交今日任务。`,
  ].join('\n');

  const cfg = db?.wecomAppConfig;
  if (toUser && cfg?.enabled && cfg?.corpId && cfg?.secret && cfg?.agentId) {
    const res = await sendWecomAppText(cfg, toUser, text);
    if (res.ok) {
      return {
        sent: true,
        channel: 'wecom_app',
        target: toUser,
        sentAt: nowStr,
        urlLink,
        note: `已向 ${creator?.name || toUser} (${toUser}) 发送企微催交稿提醒`,
        preview: text,
      };
    }
    return {
      sent: false,
      channel: 'wecom_app',
      target: toUser,
      sentAt: nowStr,
      urlLink,
      note: `企微催稿发送失败（${res.error || '请检查配置'}）`,
      preview: text,
    };
  }

  if (org?.wecomConfig?.enabled && org?.wecomConfig?.webhookUrl) {
    const md = [
      `### 【今日任务提醒】@${creator?.name || '博主'}`,
      `> ${reasonLine}`,
      ``,
      urlLink
        ? `[👉 点此直达 ShowMe 今日任务](${urlLink})`
        : `请打开「ShowMe」微信小程序提交今日任务。`,
    ].join('\n');
    const res = await sendWecomMarkdown(org.wecomConfig.webhookUrl, md);
    if (res.ok && !res.dryRun) {
      return {
        sent: true,
        channel: 'wecom_webhook',
        target: org.orgName || '企微群',
        sentAt: nowStr,
        urlLink,
        note: `已通过机构企微群提醒 ${creator?.name || '博主'}`,
        preview: text,
      };
    }
  }

  return {
    sent: false,
    channel: 'none',
    target: toUser,
    sentAt: nowStr,
    urlLink,
    note: toUser
      ? '企微自建应用未配置，已生成催稿预览'
      : '该博主暂未绑定企微账号（可在「博主与运营账号管理」中填入企微 UserID）',
    preview: text,
  };
}

export async function push1v1DailyTaskToCreator(creator, db, saveDb) {
  const org = creator.orgId
    ? db.organizations.find((o) => o.id === creator.orgId) || null
    : null;
  const bundle = await getCreatorMicroTaskBundle(creator, org, db);
  saveDb();

  const text = build1v1MicroTaskCardText(creator, bundle);
  const cfg = db.wecomAppConfig;
  const toUser = creator.wecomUserId;

  if (!toUser) {
    return {
      ok: true,
      dryRun: true,
      preview: text,
      note: `「${creator.name}」尚未绑定企微账号（UserID），已生成 1v1 推送报文预览；可在卡片填入企微账号或让其在微信发送「绑定 ${creator.bindPin}」`,
    };
  }

  if (!cfg?.corpId || !cfg?.secret || !cfg?.agentId) {
    return {
      ok: true,
      dryRun: true,
      preview: text,
      note: '尚未在平台后台配置企微自建应用 CorpID/AgentId/Secret，已生成 1v1 推送报文预览',
    };
  }

  const res = await sendWecomAppText(cfg, toUser, text);
  if (!res.ok) {
    return {
      ok: false,
      dryRun: false,
      preview: text,
      note: res.error,
    };
  }
  return {
    ok: true,
    dryRun: false,
    preview: text,
    note: `已向「${creator.name}」(${toUser}) 的个人微信发送今日 1v1 专属任务`,
  };
}

export function startWecom1v1DailyScheduler(getDb, saveDb) {
  const timer = setInterval(async () => {
    try {
      const db = getDb();
      const cfg = db?.wecomAppConfig;
      if (!cfg?.enabled || !cfg?.corpId || !cfg?.secret || !cfg?.agentId) return;

      const bj = getBeijingTime();
      const targetTime = cfg.dailyPushTime || '10:00';
      if (bj.hhmm !== targetTime || cfg.lastDailyPushDate === bj.dateStr) return;

      cfg.lastDailyPushDate = bj.dateStr;
      saveDb();

      const boundCreators = (db.creators || []).filter(
        (c) => c.accountType !== 'platform_ai' && c.wecomUserId
      );
      for (const creator of boundCreators) {
        await push1v1DailyTaskToCreator(creator, db, saveDb);
      }
    } catch (err) {
      console.error('[WeCom 1v1 Scheduler Error]', err?.message);
    }
  }, 60 * 1000);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}
