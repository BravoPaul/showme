import crypto from 'node:crypto';
import { compileTasksForCreator } from './compiler.mjs';
import { fetchWecomUserInfo, normalizeCnMobile, sendWecomAppText } from './wecomAppClient.mjs';
import { sendWecomMarkdown } from './wecom.mjs';
import { generateMpUrlLink } from './mpAuth.mjs';
import { ensureCreatorDefaults } from './adminAuth.mjs';
import { getBeijingNow } from './utils/time.mjs';
import { makeId } from './utils/ids.mjs';
import {
  cleanChineseSpeechSpacing,
  getCreatorMicroTaskBundleWithMeta,
} from './microTaskEngine.mjs';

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

export function getOrEnsureTodayTask(creator, org, db) {
  const todayStr = getBeijingNow().dateStr;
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
  const baselineText =
    approved >= reqCount
      ? `今日必做已达标（已完成 ${approved} 个）`
      : `今日必做：${approved} / ${reqCount}`;
  const points = Number(creator?.tokenBalance || bundle?.tokenBalance || 0);

  if (!mt) {
    return `你好 ${creator.name}，当前累计 ${points} 积分（${baselineText}）。请打开「ShowMe」微信小程序查看今日任务与笔记。`;
  }

  const reqParts = [];
  if (mt.requirements?.requireImage) reqParts.push(`发 ${mt.requirements.minImages || 1} 张日常实拍图`);
  if (mt.requirements?.requireTextOrVoice) reqParts.push(`说 1 句真实感受（语音或打字）`);
  const reqSummary = reqParts.length > 0 ? reqParts.join(' + ') : '按上方说明操作即可';

  return [
    `今日任务 #${mt.seqNo}（奖励 +${mt.rewardTokens} 积分）`,
    `当前积分：${points} ｜ ${baselineText}`,
    ``,
    `任务：${mt.title}`,
    `需要你做：${mt.instruction}`,
    ``,
    `提交方式：${reqSummary}`,
    `（请在「ShowMe」微信小程序内传图录音并提交；排好今日小红书笔记后会在这里第一时间通知你）`,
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
    '原相机自然光拍 1 张真实场景/产品上手图（避开二维码），在 ShowMe 小程序内传图并语音说 1 句大实话。';

  if (task?.status === 'published') {
    return [
      `✅ ${creator.name}，你今天的小红书任务已经完成打卡啦！`,
      `• 已发笔记：《${task.draft?.title || task.title}》`,
      `• 本周进度：${completed} / ${assigned} ｜ 账号：${goalTip}`,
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
    `👉 请打开「ShowMe」微信小程序完成传图与录音提交，后台审核并排好笔记后将第一时间在这里提醒你。`,
  ].join('\n');
}

function resolveBoundCreator(db, fromUser) {
  return (
    (db.wecomBindings?.[fromUser] &&
      db.creators.find((c) => c.id === db.wecomBindings[fromUser])) ||
    db.creators.find((c) => c.wecomUserId && c.wecomUserId === fromUser) ||
    null
  );
}

export async function handleWecom1v1Incoming({ msg, db, saveDb, transport }) {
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

  const existingCreator = resolveBoundCreator(db, fromUser);

  // 1) 6-digit PIN binding: explicit "绑定 826491" always triggers; bare 6-digit ONLY triggers when unbound
  const explicitPinMatch = /^绑定\s*[:：]?\s*(\d{6})$/.exec(content);
  const barePinMatch = !existingCreator && /^\d{6}$/.test(content) ? [content, content] : null;
  const pinMatch = explicitPinMatch || barePinMatch;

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
    if (targetCreator.wecomUserId && targetCreator.wecomUserId !== fromUser) {
      await transport.sendText(
        fromUser,
        `⚠️ 该绑定码对应账号「${targetCreator.name}」已绑定其他企微成员（${targetCreator.wecomUserId}），为防止串号暂不允许抢绑；如需换绑请联系管理员在后台解绑。`
      );
      return { ok: true };
    }

    // Clear previous creator's binding if this fromUser was bound to another creator via explicit "绑定"
    for (const [uid, cid] of Object.entries(db.wecomBindings)) {
      if ((cid === targetCreator.id && uid !== fromUser) || (uid === fromUser && cid !== targetCreator.id)) {
        delete db.wecomBindings[uid];
      }
    }
    if (existingCreator && existingCreator.id !== targetCreator.id && existingCreator.wecomUserId === fromUser) {
      existingCreator.wecomUserId = undefined;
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

  // 2) Legacy "入驻 ..." chat onboarding removed to prevent duplicate ghost accounts
  if (msgType === 'text' && /^入驻(\s+|$)/.test(content)) {
    const urlLink = await generateMpUrlLink(db?.integrationConfig, 'onboarding');
    await transport.sendText(
      fromUser,
      [
        `新博主请统一在「ShowMe」微信小程序完成 30 秒入驻破冰与账号定位规划（不再支持聊天框手动建号，避免产生重复账号）。`,
        urlLink
          ? `👉 点此直达 ShowMe 小程序入驻：${urlLink}`
          : `请在微信搜索打开「ShowMe」小程序完成入驻。`,
      ].join('\n')
    );
    return { ok: true };
  }

  // 3) Resolve bound creator — support ZERO-PIN auto-match via mobile on subscribe/message
  let creator = existingCreator;
  if (!creator) {
    const memberInfo =
      msg._mockMemberInfo ||
      (db.wecomAppConfig?.corpId ? await fetchWecomUserInfo(db.wecomAppConfig, fromUser) : null);
    const memberMobile = normalizeCnMobile(memberInfo?.mobile || '');
    if (memberMobile && memberMobile.length === 11) {
      const mobileMatched = (db.creators || []).find((c) => {
        if (!c || c.accountType === 'platform_ai') return false;
        const cMobile = normalizeCnMobile(c.wecomMobile || c.contactInfo || '');
        return cMobile === memberMobile;
      });
      if (mobileMatched) {
        mobileMatched.wecomUserId = fromUser;
        mobileMatched.wecomMobile = memberMobile;
        db.wecomBindings[fromUser] = mobileMatched.id;
        saveDb();
        creator = mobileMatched;
        const targetTab =
          creator.onboardingStatus && creator.onboardingStatus !== 'active' ? 'onboarding' : 'today';
        const urlLink = await generateMpUrlLink(db?.integrationConfig, targetTab);
        await transport.sendText(
          fromUser,
          [
            `老阿姨收到啦！已通过手机号自动连通你的 ShowMe 账号「${creator.name}」（免输绑定码）！`,
            creator.onboardingStatus && creator.onboardingStatus !== 'active'
              ? `以后每天写好的专属小红书笔记都会直接发到这里给你，现在回小程序就能免费解锁你的《未来定位与变现蓝图》：`
              : `以后每天排好的小红书笔记和审核进度，老阿姨都会第一时间在这里喊你：`,
            urlLink ? `👉 点此一键回到 ShowMe 小程序：${urlLink}` : `可随时返回 ShowMe 小程序继续操作。`,
          ].join('\n')
        );
        return { ok: true, creator, autoMatchedByMobile: true };
      }
    }

    const greetingName = memberInfo?.name ? `${memberInfo.name}，` : '';
    const urlLink = await generateMpUrlLink(db?.integrationConfig, 'onboarding');
    await transport.sendText(
      fromUser,
      [
        `${greetingName}欢迎连接 ShowMe 实时通知助手！`,
        `1）请先在「ShowMe」微信小程序完成入驻并一键授权手机号，即可免输绑定码自动识别你的身份；`,
        `2）若当前微信绑定手机号与小程序不同，可展开小程序底部的 6 位备用绑定码发给我，例如：绑定 826491`,
        ...(urlLink ? [`👉 打开 ShowMe 小程序：${urlLink}`] : []),
      ].join('\n')
    );
    return { ok: true };
  }

  // Sync reverse mapping cleanly
  let mappingDirty = false;
  if (db.wecomBindings[fromUser] !== creator.id) {
    db.wecomBindings[fromUser] = creator.id;
    mappingDirty = true;
  }

  const org = creator.orgId
    ? db.organizations.find((o) => o.id === creator.orgId) || null
    : null;
  const beforeTaskCount = db.tasks.length;
  const todayTask = getOrEnsureTodayTask(creator, org, db);
  if (mappingDirty || db.tasks.length !== beforeTaskCount) {
    saveDb();
  }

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

  // 5) Prevent accidental micro-task submissions via WeCom 1v1 chat replies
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
  const nowStr = getBeijingNow().label;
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
  const nowStr = getBeijingNow().label;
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

export async function notifyCreatorPlanReadyWecom({ creator, org, db }) {
  const nowStr = getBeijingNow().label;
  const toUser =
    String(creator?.wecomUserId || '').trim() ||
    Object.entries(db?.wecomBindings || {}).find(([, cid]) => cid === creator?.id)?.[0] ||
    '';
  const urlLink = await generateMpUrlLink(db?.integrationConfig, 'onboarding');
  const title = creator?.accountPlan?.positioningTitle || '你的专属小红书起号规划书';

  const text = [
    `【专属账号规划书已出炉】请查收并确认`,
    `为你定制的定位：${title}`,
    `我们已把「做成什么样」「为什么要这样做」和每日 3 分钟配合方式整理好了，确认后即可开启第 1 天任务：`,
    ``,
    urlLink
      ? `👉 点此查看并确认你的账号规划书：${urlLink}`
      : `请打开「ShowMe」微信小程序查看并确认你的《账号定位与起号规划书》。`,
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
        note: `已通过企业微信通知 ${creator?.name || toUser} (${toUser}) 查收账号规划书`,
        preview: text,
      };
    }
    return {
      sent: false,
      channel: 'wecom_app',
      target: toUser,
      sentAt: nowStr,
      urlLink,
      note: `规划书已下发小程序（企微推送失败：${res.error || '请检查配置'}）`,
      preview: text,
    };
  }

  if (org?.wecomConfig?.enabled && org?.wecomConfig?.webhookUrl) {
    const md = [
      `### 【账号规划书已出炉】请 ${creator?.name || '博主'} 确认开启第 1 天任务`,
      `> 定制方向：${title}`,
      ``,
      urlLink
        ? `[👉 点此直达 ShowMe 小程序确认规划](${urlLink})`
        : `请打开「ShowMe」微信小程序确认你的账号定位与起号规划书。`,
    ].join('\n');
    const res = await sendWecomMarkdown(org.wecomConfig.webhookUrl, md);
    if (res.ok && !res.dryRun) {
      return {
        sent: true,
        channel: 'wecom_webhook',
        target: org.orgName || '企微群',
        sentAt: nowStr,
        urlLink,
        note: `已通过机构企微群通知 ${creator?.name || '博主'} 查收规划书`,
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
      ? '规划书已下发至小程序（企微自建应用未启用）'
      : '规划书已下发至小程序（该博主暂未连通企微，打开小程序即可直接查看）',
    preview: text,
  };
}

export async function notifyCreatorNudgeWecom({ creator, org, pendingReason, db }) {
  const nowStr = getBeijingNow().label;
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
  const { bundle, mutated } = await getCreatorMicroTaskBundleWithMeta(creator, org, db);
  if (mutated) saveDb();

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
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const db = getDb();
      const cfg = db?.wecomAppConfig;
      if (!cfg?.enabled || !cfg?.corpId || !cfg?.secret || !cfg?.agentId) return;

      const bj = getBeijingNow();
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
    } finally {
      running = false;
    }
  }, 60 * 1000);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}
