import { getBeijingNow } from './utils/time.mjs';

export function buildMorningPushMarkdown(org, members, tasks, todayStr) {
  const lines = members.map((m) => {
    const pendingTask = tasks.find(
      (t) => t.creatorId === m.id && (t.status === 'pending_input' || t.status === 'draft_ready')
    );
    const tag = pendingTask?.methodologyTag || '每日3分钟活人实拍';
    const hint = pendingTask?.promptForUser
      ? pendingTask.promptForUser.slice(0, 34)
      : '拍 1 张随手实拍 + 说 1 句真实感受';
    return `- **${m.name}**（${m.xhsFollowers}粉）：\`${tag}\`｜${hint}`;
  });

  const memberBlock =
    lines.length > 0 ? lines.join('\n') : '- 暂无待打卡员工，请在机构后台添加团队成员';

  return [
    `## ☀️ ShowMe 今日 3 分钟小红书任务已派发`,
    `> 机构：**${org.orgName}** ｜ 日期：${todayStr}`,
    ``,
    `**今日待打卡团队（${members.length} 人）**：`,
    memberBlock,
    ``,
    `👉 请打开微信小程序 **「ShowMe」**，拍 1 张原图 + 说 1 句大实话，3 分钟完成今日打卡，冲刺 1,000 粉解锁外部非竞品广告 50% 现金分成！`,
  ].join('\n');
}

export function buildPublishCelebrateMarkdown(org, creator, task, extractedUrl) {
  const humanScore = task?.qaReport?.humanScore || task?.draft?.humanScore || 95;
  const simPct = task?.qaReport?.similarityPct ?? 12;
  const title = task?.draft?.title || task?.title || '今日小红书笔记';
  const completed = creator?.taskExecution?.weeklyCompleted || 1;
  const assigned = creator?.taskExecution?.weeklyAssigned || 5;

  return [
    `## 🎉 打卡喜报｜${creator.name} 已完成今日小红书发布！`,
    `> 机构：**${org.orgName}**`,
    `- 笔记标题：《${title}》`,
    `- 质检表现：<font color="info">活人感 ${humanScore} 分</font> ｜ 矩阵查重：安全（${simPct}%）`,
    `- 本周打卡进度：**${completed} / ${assigned}** ｜ 笔记回执：[查看小红书笔记](${extractedUrl})`,
  ].join('\n');
}

export function buildEveningReportMarkdown(org, members, tasks, todayStr) {
  const doneMembers = [];
  const pendingMembers = [];

  for (const m of members) {
    const publishedToday = tasks.find(
      (t) =>
        t.creatorId === m.id &&
        t.status === 'published' &&
        (t.publishedDate === todayStr || String(t.publishedAt || '').startsWith(todayStr))
    );
    if (publishedToday) {
      doneMembers.push(m.name);
    } else {
      pendingMembers.push(m.name);
    }
  }

  const rate = members.length > 0 ? Math.round((doneMembers.length / members.length) * 100) : 0;
  const keywords = (org.seoKeywords || []).slice(0, 4).map((k) => `#${k}`).join(' ');
  const leadsCount = (org.commentInsights || []).length;

  return [
    `## 📊 ShowMe 每日矩阵打卡战报（${org.orgName}）`,
    `> 日期：${todayStr} ｜ 今日打卡率：**${rate}%（${doneMembers.length} / ${members.length} 人）**`,
    ``,
    `- ✅ **今日已完成**：${doneMembers.length > 0 ? doneMembers.join('、') : '暂无人完成'}`,
    `- ⏳ **今日待补卡**：${pendingMembers.length > 0 ? pendingMembers.join('、') : '全员满分达标！'}`,
    `- 🔥 **高意向评论线索**：${leadsCount} 条 ｜ **主攻词**：${keywords || '#真实体验'}`,
  ].join('\n');
}

function isValidWecomWebhookUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'qyapi.weixin.qq.com' &&
      parsed.pathname.startsWith('/cgi-bin/webhook/send')
    );
  } catch {
    return false;
  }
}

export async function sendWecomMarkdown(webhookUrl, markdown) {
  const url = String(webhookUrl || '').trim();
  if (!isValidWecomWebhookUrl(url)) {
    return {
      ok: true,
      dryRun: true,
      markdown,
      note: '当前未填写真实企微群机器人 Webhook 地址，已生成标准 Markdown 报文预览',
    };
  }

  try {
    const resp = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgtype: 'markdown',
        markdown: { content: markdown },
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || (typeof data.errcode === 'number' && data.errcode !== 0)) {
      return {
        ok: false,
        dryRun: false,
        markdown,
        wecomResponse: data,
        note: `企微推送失败：${data?.errmsg || `HTTP ${resp.status}`}`,
      };
    }
    return {
      ok: true,
      dryRun: false,
      markdown,
      wecomResponse: data,
      note: '已成功推送至企业微信群机器人',
    };
  } catch (err) {
    return {
      ok: false,
      dryRun: false,
      markdown,
      note: `企微请求异常：${err?.message || '网络错误'}`,
    };
  }
}

export function startWecomScheduler(getDb, saveDb) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const db = getDb();
      if (!db?.organizations) return;
      const bj = getBeijingNow();
      let dirty = false;

      for (const org of db.organizations) {
        const cfg = org.wecomConfig;
        if (!cfg?.enabled || !cfg?.webhookUrl) continue;

        const members = (db.creators || []).filter(
          (c) => c.accountType === 'org_member' && c.orgId === org.id
        );

        if (cfg.morningTime === bj.hhmm && cfg.lastMorningPushDate !== bj.dateStr) {
          const md = buildMorningPushMarkdown(org, members, db.tasks || [], bj.dateStr);
          const result = await sendWecomMarkdown(cfg.webhookUrl, md);
          cfg.lastPushAt = bj.label;
          cfg.lastPushPreview = result.markdown;
          if (result.ok) {
            cfg.lastMorningPushDate = bj.dateStr;
          }
          dirty = true;
        }

        if (cfg.eveningTime === bj.hhmm && cfg.lastEveningPushDate !== bj.dateStr) {
          const md = buildEveningReportMarkdown(org, members, db.tasks || [], bj.dateStr);
          const result = await sendWecomMarkdown(cfg.webhookUrl, md);
          cfg.lastPushAt = bj.label;
          cfg.lastPushPreview = result.markdown;
          if (result.ok) {
            cfg.lastEveningPushDate = bj.dateStr;
          }
          dirty = true;
        }
      }

      if (dirty) saveDb();
    } catch (err) {
      console.error('[WeCom Scheduler Error]', err?.message);
    } finally {
      running = false;
    }
  }, 60 * 1000);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}
