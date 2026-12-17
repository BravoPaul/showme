import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDefaultIntegrationConfig,
  createDefaultWecomAppConfig,
  createDefaultWecomConfig,
  createSeedDb,
} from './seedData.mjs';
import {
  compileTasksForCreator,
  extractViralInsights,
  runRedTeamCheck,
} from './compiler.mjs';
import { exchangeWechatCode, signMpToken, verifyMpToken } from './mpAuth.mjs';
import {
  handleMultipartUpload,
  resolveLocalUploadPath,
  saveBase64Upload,
  saveNormalizedJpgUpload,
  serveUploadedFile,
} from './mediaUpload.mjs';
import { transcribeAudioFile } from './asrAndVision.mjs';
import { runFourStageQaPipeline } from './qaPipeline.mjs';
import { parseAndValidateXhsReceipt } from './xhsReceipt.mjs';
import {
  buildEveningReportMarkdown,
  buildMorningPushMarkdown,
  buildPublishCelebrateMarkdown,
  sendWecomMarkdown,
  startWecomScheduler,
} from './wecom.mjs';
import {
  decryptWecomPayload,
  generateWecomCredentials,
  parseWecomXml,
  verifyWecomSignature,
} from './wecomCrypto.mjs';
import {
  sendWecomAppImage,
  sendWecomAppText,
  testWecomAppConnection,
} from './wecomAppClient.mjs';
import { renderServerPoster } from './posterRender.mjs';
import {
  adminReviewMicroTask,
  buildAiMicroTaskSuggestion,
  clampXhsTitle,
  createOrUpdateXhsPost,
  ensureCreatorDailyData,
  evaluateMicroTaskSubmission,
  generateAiDraftXhsPostFromApproved,
  getBeijingNow,
  getCreatorMicroTaskBundle,
  getDateStrWithOffset,
  getTodayDateStr,
  isCreatorProfileCompleted,
  sanitizeMicroTaskForCreator,
  spawnOrAdvanceNextMicroTask,
  submitMicroTaskInstantAndAdvance,
} from './microTaskEngine.mjs';
import {
  ensureAccountsAndManualDefaults,
  hashPassword,
  sanitizeAdminUser,
  signAdminToken,
  verifyAdminToken,
  verifyPassword,
} from './adminAuth.mjs';
import {
  ensureCreatorBindPin,
  handleWecom1v1Incoming,
  notifyCreatorNoteReadyWecom,
  notifyCreatorNudgeWecom,
  notifyCreatorTaskRejectedWecom,
  push1v1DailyTaskToCreator,
  startWecom1v1DailyScheduler,
} from './wecomBotEngine.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.API_PORT || 3001);

function loadDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    const seed = createSeedDb();
    seed.schemaVersion = 11;
    ensureAccountsAndManualDefaults(seed, getBeijingNow().label);
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8'));
    if (
      parsed.schemaVersion === 5 ||
      parsed.schemaVersion === 6 ||
      parsed.schemaVersion === 7 ||
      parsed.schemaVersion === 8 ||
      parsed.schemaVersion === 9 ||
      parsed.schemaVersion === 10 ||
      parsed.schemaVersion === 11
    ) {
      const upgraded = parsed.schemaVersion !== 11;
      parsed.schemaVersion = 11;
      parsed.microTasks = Array.isArray(parsed.microTasks) ? parsed.microTasks : [];
      parsed.xhsPosts = Array.isArray(parsed.xhsPosts) ? parsed.xhsPosts : [];
      parsed.integrationConfig = {
        ...createDefaultIntegrationConfig(),
        ...(parsed.integrationConfig || {}),
      };
      parsed.wecomAppConfig = {
        ...createDefaultWecomAppConfig(),
        ...(parsed.wecomAppConfig || {}),
      };
      if (!parsed.wecomAppConfig.token || !parsed.wecomAppConfig.encodingAESKey) {
        const creds = generateWecomCredentials();
        parsed.wecomAppConfig.token = parsed.wecomAppConfig.token || creds.token;
        parsed.wecomAppConfig.encodingAESKey =
          parsed.wecomAppConfig.encodingAESKey || creds.encodingAESKey;
      }
      parsed.mpBindings = parsed.mpBindings || {
        'mp-demo-xiaoman': 'c-1',
        'mp-demo-aye': 'c-2',
      };
      parsed.wecomBindings = parsed.wecomBindings || {};
      for (const org of parsed.organizations || []) {
        org.wecomConfig = {
          ...createDefaultWecomConfig(),
          ...(org.wecomConfig || {}),
        };
      }
      for (const c of parsed.creators || []) {
        ensureCreatorBindPin(c, parsed.creators);
        if (c.id === 'c-1' && !c.wecomUserId) {
          c.wecomUserId = 'linxiaoman';
        }
        if (c.wecomUserId && !parsed.wecomBindings[c.wecomUserId]) {
          parsed.wecomBindings[c.wecomUserId] = c.id;
        }
      }
      const accountsMutated = ensureAccountsAndManualDefaults(parsed, getBeijingNow().label);
      if (upgraded || accountsMutated) {
        const tmpPath = `${DB_PATH}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify(parsed, null, 2), 'utf-8');
        fs.renameSync(tmpPath, DB_PATH);
      }
      return parsed;
    }
    const seed = createSeedDb();
    seed.schemaVersion = 9;
    const creds = generateWecomCredentials();
    seed.wecomAppConfig.token = creds.token;
    seed.wecomAppConfig.encodingAESKey = creds.encodingAESKey;
    for (const c of seed.creators) ensureCreatorBindPin(c, seed.creators);
    ensureAccountsAndManualDefaults(seed, getBeijingNow().label);
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  } catch {
    const seed = createSeedDb();
    seed.schemaVersion = 9;
    const creds = generateWecomCredentials();
    seed.wecomAppConfig.token = creds.token;
    seed.wecomAppConfig.encodingAESKey = creds.encodingAESKey;
    for (const c of seed.creators) ensureCreatorBindPin(c, seed.creators);
    ensureAccountsAndManualDefaults(seed, getBeijingNow().label);
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
}

let db = loadDb();

function saveDb() {
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpPath, DB_PATH);
}

function maskIntegrationConfig(cfg) {
  const merged = { ...createDefaultIntegrationConfig(), ...(cfg || {}) };
  return {
    ...merged,
    wxAppSecret: merged.wxAppSecret ? '********' : '',
    hasWxAppSecret: Boolean(merged.wxAppSecret),
    asrApiKey: merged.asrApiKey ? '********' : '',
    hasAsrApiKey: Boolean(merged.asrApiKey),
    vlmApiKey: merged.vlmApiKey ? '********' : '',
    hasVlmApiKey: Boolean(merged.vlmApiKey),
  };
}

function maskWecomAppConfig(cfg) {
  const merged = { ...createDefaultWecomAppConfig(), ...(cfg || {}) };
  return {
    ...merged,
    secret: merged.secret ? '********' : '',
    hasSecret: Boolean(merged.secret),
    callbackUrl: 'https://showme.datapartage.com/api/wecom/callback',
  };
}

function readRawText(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > 5 * 1024 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function nowLabel() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function todayDateStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function bumpVersion(ver = 'v2.1') {
  const m = /^v(\d+)\.(\d+)$/.exec(ver);
  if (!m) return 'v2.2';
  return `v${m[1]}.${Number(m[2]) + 1}`;
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  });
  res.end(JSON.stringify(data));
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体超过大小限制'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (total === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function consumeTokens(creator, amount, reason) {
  if (!creator || amount <= 0) return { ok: true };

  if (creator.accountType === 'platform_ai') {
    creator.tokenLedger = creator.tokenLedger || [];
    creator.tokenLedger.unshift({
      id: `tl-${Date.now()}`,
      time: '刚刚',
      delta: -amount,
      reason: `${reason}（平台示范配额）`,
      pool: 'platform',
    });
    return { ok: true };
  }

  if (creator.accountType === 'org_member') {
    const org = db.organizations.find((o) => o.id === creator.orgId);
    if (!org) return { ok: false, error: '未找到所属机构账户' };
    const quotaRemaining = (creator.orgTokenQuota || 0) - (creator.orgTokenUsed || 0);
    if (quotaRemaining < amount) {
      return {
        ok: false,
        error: `你的机构分配能量点不够了（还剩 ${quotaRemaining} 点，本次需要 ${amount} 点），可联系负责人调高配额`,
      };
    }
    if (org.contract.remainingTokenPool < amount) {
      return {
        ok: false,
        error: `机构「${org.orgName}」能量池不足（还剩 ${org.contract.remainingTokenPool} 点），请联系管理员补充加油包`,
      };
    }
    org.contract.remainingTokenPool -= amount;
    creator.orgTokenUsed = (creator.orgTokenUsed || 0) + amount;
    creator.tokenLedger = creator.tokenLedger || [];
    creator.tokenLedger.unshift({
      id: `tl-${Date.now()}`,
      time: '刚刚',
      delta: -amount,
      reason: `${reason}（扣机构配额）`,
      pool: 'org',
    });
    return { ok: true, org };
  }

  if ((creator.tokenBalance || 0) < amount) {
    return {
      ok: false,
      error: `能量点不够啦（还剩 ${creator.tokenBalance || 0} 点，本次需要 ${amount} 点）。可以领今日 50 免费点、完成灵感投喂(+25)或分享邀请码(+150)补充`,
    };
  }
  creator.tokenBalance -= amount;
  creator.tokenLedger = creator.tokenLedger || [];
  creator.tokenLedger.unshift({
    id: `tl-${Date.now()}`,
    time: '刚刚',
    delta: -amount,
    reason,
    pool: 'personal',
  });
  return { ok: true };
}

function addWorkLog(creator, type, summary, impact) {
  creator.weeklyWorkLogs = creator.weeklyWorkLogs || [];
  creator.weeklyWorkLogs.unshift({
    id: `wl-${Date.now()}`,
    time: '刚刚',
    type,
    summary,
    impact,
  });
  if (creator.weeklyWorkLogs.length > 15) {
    creator.weeklyWorkLogs = creator.weeklyWorkLogs.slice(0, 15);
  }
}

function rebalanceOrgQuotasEvenly(orgId) {
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) return;
  const members = db.creators.filter(
    (c) => c.accountType === 'org_member' && c.orgId === orgId
  );
  if (members.length === 0) return;
  const avg = Math.floor(org.contract.monthlyTokenPool / members.length);
  members.forEach((m) => {
    m.orgTokenQuota = avg;
  });
}

async function maybeEnhanceWithLlm(creator, task, userInputText) {
  const cfg = db.llmConfig;
  if (!cfg?.enabled || !cfg?.apiKey || !cfg?.baseUrl) return null;
  try {
    const systemPrompt = `你是 ShowMe 个人智能助理，请按大白话口语风格写小红书笔记：
1. 短句换行，像朋友微信聊天；
2. 避免使用生硬宣传词：${db.methodology.bannedWords.join('、')}；
3. 敢说真实使用边界或小缺点，不写官方套话；
4. 直接输出正文（150~280字）。`;
    const userPrompt = `博主身份：${creator.name}（${creator.roleTitle}）
记忆档案：${creator.memories.map((m) => m.content).join('；')}
选题模板：${task.methodologyTag}
刚投喂的素材：${userInputText || '按已有记忆自由发挥'}`;
    const resp = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model || 'deepseek-chat',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.8,
      }),
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

async function maybeRewriteWithLlm(promptText) {
  const cfg = db.llmConfig;
  if (!cfg?.enabled || !cfg?.apiKey || !cfg?.baseUrl) return null;
  try {
    const resp = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model || 'deepseek-chat',
        messages: [
          {
            role: 'system',
            content:
              '你是 ShowMe 个人智能助理，擅长把小红书笔记写得像真人口语聊天：短句换行、不端着、敢说小缺点、不用任何广告套话。直接输出正文。',
          },
          { role: 'user', content: promptText },
        ],
        temperature: 0.85,
      }),
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

function getRealBoundOpenIdForCreator(creatorId) {
  const bindings = db.mpBindings || {};
  for (const [openid, cid] of Object.entries(bindings)) {
    if (cid === creatorId && !String(openid).startsWith('mp-demo-')) {
      return openid;
    }
  }
  return '';
}

function enrichCreatorForAdmin(creator) {
  if (!creator) return creator;
  const openid = getRealBoundOpenIdForCreator(creator.id);
  const masked = openid
    ? openid.length > 10
      ? `${openid.slice(0, 4)}...${openid.slice(-4)}`
      : openid
    : '';
  const { loginPasswordHash: _omitHash, ...safeCreator } = creator;
  return {
    ...safeCreator,
    mpBound: Boolean(openid),
    mpOpenIdMasked: masked,
  };
}

function getAuthedAdmin(req) {
  const payload = verifyAdminToken(req.headers.authorization || '');
  if (!payload) return null;
  const found = (db.adminUsers || []).find((u) => u.id === payload.id);
  return found || null;
}

function getAuthedMpCreator(req) {
  const session = verifyMpToken(req.headers.authorization || '');
  if (!session) return { errorStatus: 401, error: '登录态失效，请重新打开小程序登录' };
  const creatorId = db.mpBindings?.[session.openid];
  const creator = creatorId ? db.creators.find((c) => c.id === creatorId) : null;
  return { openid: session.openid, creator };
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = parsedUrl.pathname;

  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/uploads/')) {
      if (serveUploadedFile(req, res, pathname)) return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        apiVersion: 'v11',
        schemaVersion: db.schemaVersion,
        creators: (db.creators || []).length,
        microTasks: (db.microTasks || []).length,
        xhsPosts: (db.xhsPosts || []).length,
        reviewLearningSamples: (db.reviewLearningSamples || []).length,
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/admin-login') {
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!username || !password) {
        return sendJson(res, 400, { error: '请输入运营账号和密码' });
      }
      const user = (db.adminUsers || []).find(
        (u) => String(u.username || '').toLowerCase() === username.toLowerCase()
      );
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return sendJson(res, 401, { error: '账号或密码错误，请核对后重试' });
      }
      const token = signAdminToken(user);
      return sendJson(res, 200, {
        token,
        adminUser: sanitizeAdminUser(user),
      });
    }

    const requiresAdminAuth =
      pathname === '/api/bootstrap' ||
      pathname === '/api/auth/admin-me' ||
      pathname.startsWith('/api/admin/') ||
      pathname.startsWith('/api/settings/');
    let currentAdmin = null;
    if (requiresAdminAuth) {
      currentAdmin = getAuthedAdmin(req);
      if (!currentAdmin) {
        return sendJson(res, 401, { error: '登录已过期或未登录，请先登录运营后台' });
      }
    }

    if (req.method === 'GET' && pathname === '/api/auth/admin-me') {
      return sendJson(res, 200, {
        adminUser: sanitizeAdminUser(currentAdmin),
      });
    }

    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      return sendJson(res, 200, {
        schemaVersion: db.schemaVersion,
        todayDateStr: getTodayDateStr(),
        tomorrowDateStr: getDateStrWithOffset(1),
        currentAdmin: sanitizeAdminUser(currentAdmin),
        adminUsers: (db.adminUsers || []).map(sanitizeAdminUser),
        reviewLearningSampleCount: (db.reviewLearningSamples || []).length,
        organizations: db.organizations,
        methodology: db.methodology,
        creators: (db.creators || []).map(enrichCreatorForAdmin),
        tasks: db.tasks,
        microTasks: db.microTasks || [],
        xhsPosts: db.xhsPosts || [],
        tokenRules: db.tokenRules,
        llmConfig: {
          ...db.llmConfig,
          apiKey: db.llmConfig?.apiKey ? '********' : '',
          hasApiKey: Boolean(db.llmConfig?.apiKey),
        },
        integrationConfig: maskIntegrationConfig(db.integrationConfig),
        wecomAppConfig: maskWecomAppConfig(db.wecomAppConfig),
      });
    }

    if (req.method === 'POST' && pathname === '/api/public/agent-chat') {
      const body = await readBody(req);
      const { targetType, targetId, intent, customQuestion } = body;

      if (targetType === 'org') {
        const org = db.organizations.find((o) => o.id === targetId);
        if (!org) return sendJson(res, 404, { error: '机构不存在' });
        const orgMembers = db.creators.filter((c) => c.orgId === org.id);
        let reply = '';
        if (intent === 'income') {
          reply = `我们「${org.orgName}」目前有 ${orgMembers.length} 位员工配了个人智能助理，本月参考带动品牌转化约 ¥${org.contract.monthlyGmvEstimate.toLocaleString()}（视实际运营投入而定）。`;
        } else if (intent === 'capabilities') {
          reply = `平台帮我们统一管住团队关键词（${org.seoKeywords.join('、')}）、自动挑出评论区问价的顾客、看每位同事的更新进度，还统一分配能量点配额。`;
        } else if (intent === 'effort') {
          reply = `同事们不用自己苦想文案，每天顺手花 2~5 分钟拍张图或点下确认，其余交给各自的个人智能助理。`;
        } else if (intent === 'invite') {
          reply = `个人可以先免费领养助理试试看；如果是我们团队同事，用组织口令【${org.inviteToken}】注册即可直接加入。`;
        } else {
          reply = `你好！我是「${org.orgName}」的官方品牌助理，点下面问题就能了解我们团队怎么用 ShowMe。`;
        }
        return sendJson(res, 200, { reply, inviteCode: org.inviteToken, isOrgInvite: true });
      }

      const creator = db.creators.find((c) => c.id === targetId);
      if (!creator) return sendJson(res, 404, { error: '助理不存在' });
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

      return sendJson(res, 200, {
        reply,
        inviteCode: creator.inviteCode,
        isOrgInvite: false,
      });
    }

    if (req.method === 'POST' && pathname === '/api/creators/register') {
      const body = await readBody(req);
      const name = (body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: '请填写你的昵称' });
      const niche = (body.niche || '油痘肌护肤 / 成分避坑').trim();
      const xhsHandle = (body.xhsHandle || `@${name}的护肤日记`).trim();
      const customAssistantName = (body.agentName || '').trim();
      const codeInput = (body.inviteCode || body.inviteToken || '').trim();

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
          return sendJson(res, 400, {
            error: `「${matchedOrg.orgName}」当前席位已满（${currentMembers.length}/${matchedOrg.contract.seatLimit}），请联系平台扩容`,
          });
        }
      }

      const id = `c-${Date.now()}`;
      const newInviteCode = `${name.slice(0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`;
      const isOrgMember = Boolean(matchedOrg);

      const newCreator = {
        id,
        name,
        avatarText: name.slice(0, 1),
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
        xhsFollowers: Number(body.followers || 0),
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
                id: `tl-${Date.now()}`,
                time: '刚刚',
                delta: db.tokenRules.registerBonus,
                reason: '新博主见面礼',
                pool: 'personal',
              },
            ],
        revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
        taskExecution: { weeklyAssigned: 3, weeklyCompleted: 0, lastActive: '刚刚' },
        weeklyWorkLogs: [
          {
            id: `wl-${Date.now()}`,
            time: '刚刚',
            type: 'generate',
            summary: `已按起号心法排好未来 3 天的首发笔记`,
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
            id: `m-${Date.now()}`,
            category: '人设标签',
            content: `${isOrgMember ? `加入「${matchedOrg.orgName}」` : '独立个人博主'}，主攻方向：${niche}`,
            source: '初始建档',
            learnedAt: '刚刚',
          },
        ],
      };

      ensureCreatorBindPin(newCreator, db.creators);
      db.creators.push(newCreator);
      if (isOrgMember) rebalanceOrgQuotasEvenly(matchedOrg.id);

      let rewardMessage = '';
      if (referrerCreator) {
        referrerCreator.invitedCount = (referrerCreator.invitedCount || 0) + 1;
        if (referrerCreator.accountType === 'individual') {
          referrerCreator.tokenBalance =
            (referrerCreator.tokenBalance || 0) + db.tokenRules.inviteReward;
          referrerCreator.tokenLedger = referrerCreator.tokenLedger || [];
          referrerCreator.tokenLedger.unshift({
            id: `tl-ref-${Date.now()}`,
            time: '刚刚',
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
      return sendJson(res, 200, {
        creator: newCreator,
        tasks: compiled,
        organizations: db.organizations,
        creators: db.creators,
        rewardMessage,
      });
    }

    const claimMatch = /^\/api\/creators\/([^/]+)\/claim-daily-token$/.exec(pathname);
    if (req.method === 'POST' && claimMatch) {
      const creator = db.creators.find((c) => c.id === claimMatch[1]);
      if (!creator) return sendJson(res, 404, { error: '账号不存在' });
      if (creator.accountType !== 'individual') {
        return sendJson(res, 400, { error: '机构成员直接用机构配额，无需领取个人免费能量点' });
      }
      const today = todayDateStr();
      if (creator.dailyFreeClaimedDate === today) {
        return sendJson(res, 400, { error: '今天的 50 免费能量点已经领过啦，明天再来或做灵感投喂补充' });
      }
      creator.dailyFreeClaimedDate = today;
      creator.tokenBalance = (creator.tokenBalance || 0) + db.tokenRules.dailyFree;
      creator.tokenLedger = creator.tokenLedger || [];
      creator.tokenLedger.unshift({
        id: `tl-${Date.now()}`,
        time: '刚刚',
        delta: db.tokenRules.dailyFree,
        reason: '领取今日免费能量点',
        pool: 'personal',
      });
      saveDb();
      return sendJson(res, 200, { creator });
    }

    const creatorPatchMatch = /^\/api\/creators\/([^/]+)$/.exec(pathname);
    if (req.method === 'PATCH' && creatorPatchMatch) {
      const idx = db.creators.findIndex((c) => c.id === creatorPatchMatch[1]);
      if (idx === -1) return sendJson(res, 404, { error: 'Creator not found' });
      const patch = await readBody(req);
      const prevWecom = db.creators[idx].wecomUserId;
      db.creators[idx] = { ...db.creators[idx], ...patch };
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
      return sendJson(res, 200, { creator: db.creators[idx], creators: db.creators });
    }

    const compileMatch = /^\/api\/creators\/([^/]+)\/compile-plan$/.exec(pathname);
    if (req.method === 'POST' && compileMatch) {
      const creator = db.creators.find((c) => c.id === compileMatch[1]);
      if (!creator) return sendJson(res, 404, { error: 'Creator not found' });

      const spend = consumeTokens(creator, db.tokenRules.compilePlan, '排好未来 3 天笔记');
      if (!spend.ok) return sendJson(res, 402, { error: spend.error });

      const org = db.organizations.find((o) => o.id === creator.orgId);
      const body = await readBody(req);
      const newTasks = compileTasksForCreator(creator, org, db.methodology, Number(body.count || 3));
      db.tasks = [...newTasks, ...db.tasks];
      addWorkLog(creator, 'generate', `按最新起号心法排好了未来 3 天笔记`, `消耗 ${db.tokenRules.compilePlan} 能量点`);
      saveDb();
      return sendJson(res, 200, {
        tasks: newTasks,
        creator,
        organizations: db.organizations,
      });
    }

    const taskPatchMatch = /^\/api\/tasks\/([^/]+)$/.exec(pathname);
    if (req.method === 'PATCH' && taskPatchMatch) {
      const idx = db.tasks.findIndex((t) => t.id === taskPatchMatch[1]);
      if (idx === -1) return sendJson(res, 404, { error: 'Task not found' });
      const body = await readBody(req);
      const existing = db.tasks[idx];
      const creator = db.creators.find((c) => c.id === existing.creatorId);
      const org = db.organizations.find((o) => o.id === creator?.orgId);

      if (body.triggerAgentCompile && creator) {
        const spend = consumeTokens(creator, db.tokenRules.generate, '助理写稿与活人滤镜润色');
        if (!spend.ok) return sendJson(res, 402, { error: spend.error });
      }
      if (body.triggerPublish && creator) {
        const spend = consumeTokens(creator, db.tokenRules.publish, '发布笔记到小红书');
        if (!spend.ok) return sendJson(res, 402, { error: spend.error });
      }

      let updatedTask = { ...existing, ...body };
      delete updatedTask.triggerAgentCompile;
      delete updatedTask.triggerPublish;
      if (body.draft) {
        updatedTask.draft = { ...existing.draft, ...body.draft };
      }

      if (body.triggerAgentCompile && creator) {
        const userText = (body.userInputText || existing.sampleUserInput || '').trim();
        let nextBody = existing.draft.body;
        const llmBody = await maybeEnhanceWithLlm(creator, existing, userText);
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
          creator.taskExecution = creator.taskExecution || { weeklyAssigned: 4, weeklyCompleted: 0, lastActive: '刚刚' };
          creator.taskExecution.weeklyCompleted += 1;
          creator.taskExecution.lastActive = '刚刚';
          if (creator.accountType === 'individual') {
            creator.tokenBalance += db.tokenRules.materialReward;
            creator.tokenLedger.unshift({
              id: `tl-rew-${Date.now()}`,
              time: '刚刚',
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
              id: `mem-${Date.now()}`,
              category: '真实经历',
              content: existing.memoryGain,
              source: '灵感投喂',
              learnedAt: '刚刚',
            });
          }
        }

        addWorkLog(creator, 'generate', `写好了《${updatedTask.draft.title}》并过了一遍活人滤镜`, `活人感 ${filterRes.humanScore} 分`);
      }

      if (body.triggerPublish && creator) {
        updatedTask.status = 'published';
        addWorkLog(creator, 'publish', `已把《${updatedTask.draft.title}》发到小红书`, `状态：已发布`);
      }

      db.tasks[idx] = updatedTask;
      saveDb();
      return sendJson(res, 200, {
        task: updatedTask,
        creator,
        organizations: db.organizations,
      });
    }

    const replyMatch = /^\/api\/tasks\/([^/]+)\/reply-comment$/.exec(pathname);
    if (req.method === 'POST' && replyMatch) {
      const task = db.tasks.find((t) => t.id === replyMatch[1]);
      if (!task) return sendJson(res, 404, { error: '任务不存在' });
      const creator = db.creators.find((c) => c.id === task.creatorId);
      const body = await readBody(req);

      const spend = consumeTokens(creator, db.tokenRules.replyComment, `评论区问诊回复`);
      if (!spend.ok) return sendJson(res, 402, { error: spend.error });

      addWorkLog(
        creator,
        'comment',
        `回复评论「${(body.question || '').slice(0, 16)}」→「${body.reply || ''}」`,
        `消耗 ${db.tokenRules.replyComment} 能量点`
      );
      saveDb();
      return sendJson(res, 200, { creator, organizations: db.organizations });
    }

    const metricsMatch = /^\/api\/tasks\/([^/]+)\/metrics$/.exec(pathname);
    if (req.method === 'POST' && metricsMatch) {
      const idx = db.tasks.findIndex((t) => t.id === metricsMatch[1]);
      if (idx === -1) return sendJson(res, 404, { error: 'Task not found' });
      const body = await readBody(req);
      const views = Number(body.views || 0);
      const likes = Number(body.likes || 0);
      const saves = Number(body.saves || 0);
      const comments = Number(body.comments || 0);

      db.tasks[idx].metrics = { views, likes, saves, comments };
      db.tasks[idx].status = 'published';

      const engRate = views > 0 ? Number((((likes + saves + comments * 2) / views) * 100).toFixed(1)) : 0;
      const arch = db.methodology.archetypes.find((a) => a.id === db.tasks[idx].archetypeId);
      let evolutionNote = '';
      if (arch) {
        arch.usageCount += 1;
        arch.avgEngagementRate = Number((arch.avgEngagementRate * 0.7 + engRate * 0.3).toFixed(1));
        const delta = engRate >= 8 ? 2 : engRate <= 3 ? -2 : 0;
        arch.weightScore = Math.max(60, Math.min(99, arch.weightScore + delta));
        if (delta !== 0) {
          db.methodology.version = bumpVersion(db.methodology.version);
          db.methodology.updatedAt = nowLabel();
          evolutionNote = `数据已收进心法库：这篇互动率 ${engRate}%，「${arch.name}」推荐权重自动 ${delta > 0 ? '+' : ''}${delta}`;
          db.methodology.evolutionLogs.unshift({
            id: `evo-${Date.now()}`,
            version: db.methodology.version,
            date: db.methodology.updatedAt,
            source: '数据回流调权',
            summary: evolutionNote,
          });
        }
      }
      saveDb();
      return sendJson(res, 200, { task: db.tasks[idx], methodology: db.methodology, evolutionNote });
    }

    const orgInviteMatch = /^\/api\/org\/([^/]+)\/invite$/.exec(pathname);
    if (req.method === 'POST' && orgInviteMatch) {
      const org = db.organizations.find((o) => o.id === orgInviteMatch[1]);
      if (!org) return sendJson(res, 404, { error: '机构不存在' });
      const currentMembers = db.creators.filter(
        (c) => c.accountType === 'org_member' && c.orgId === org.id
      );
      if (currentMembers.length >= org.contract.seatLimit) {
        return sendJson(res, 400, {
          error: `当前机构席位已满（${currentMembers.length}/${org.contract.seatLimit}），请联系平台升级套餐`,
        });
      }
      const body = await readBody(req);
      const name = (body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: '请填写员工姓名' });
      const roleTitle = (body.roleTitle || '品牌员工博主').trim();
      const xhsHandle = (body.xhsHandle || `@${name}的护肤日常`).trim();
      const ownershipType = body.ownershipType || org.contract.defaultOwnership;
      const wecomUserId = String(body.wecomUserId || '').trim() || undefined;

      const id = `c-${Date.now()}`;
      const newCreator = {
        id,
        name,
        wecomUserId,
        avatarText: name.slice(0, 1),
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
        inviteCode: `${name.slice(0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`,
        invitedCount: 0,
        tokenBalance: 0,
        orgTokenQuota: 0,
        orgTokenUsed: 0,
        tokenLedger: [],
        revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
        taskExecution: { weeklyAssigned: 3, weeklyCompleted: 0, lastActive: '刚刚' },
        weeklyWorkLogs: [
          { id: `wl-${Date.now()}`, time: '刚刚', type: 'generate', summary: '加入机构并自动分配均分能量点配额', impact: '首周排期已就绪' },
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
            id: `m-${Date.now()}`,
            category: '人设标签',
            content: `加入「${org.orgName}」，角色：${roleTitle}`,
            source: '组织建档',
            learnedAt: '刚刚',
          },
        ],
      };

      ensureCreatorBindPin(newCreator, db.creators);
      db.creators.push(newCreator);
      if (wecomUserId) {
        db.wecomBindings = db.wecomBindings || {};
        db.wecomBindings[wecomUserId] = newCreator.id;
      }
      rebalanceOrgQuotasEvenly(org.id);
      const compiled = compileTasksForCreator(newCreator, org, db.methodology, 2);
      db.tasks = [...compiled, ...db.tasks];
      saveDb();
      return sendJson(res, 200, {
        creator: newCreator,
        tasks: compiled,
        creators: db.creators,
      });
    }

    const orgPatchMatch = /^\/api\/org\/([^/]+)\/strategy$/.exec(pathname);
    if (req.method === 'PATCH' && orgPatchMatch) {
      const idx = db.organizations.findIndex((o) => o.id === orgPatchMatch[1]);
      if (idx === -1) return sendJson(res, 404, { error: '机构不存在' });
      const patch = await readBody(req);
      db.organizations[idx] = { ...db.organizations[idx], ...patch };
      saveDb();
      return sendJson(res, 200, { organizations: db.organizations });
    }

    const quotaMatch = /^\/api\/org\/([^/]+)\/allocate-quotas$/.exec(pathname);
    if (req.method === 'POST' && quotaMatch) {
      const orgId = quotaMatch[1];
      const body = await readBody(req);
      if (body.mode === 'even') {
        rebalanceOrgQuotasEvenly(orgId);
      } else if (body.quotas && typeof body.quotas === 'object') {
        for (const [cid, quota] of Object.entries(body.quotas)) {
          const c = db.creators.find((x) => x.id === cid && x.orgId === orgId);
          if (c) c.orgTokenQuota = Math.max(0, Number(quota) || 0);
        }
      }
      saveDb();
      return sendJson(res, 200, { creators: db.creators });
    }

    const detachMatch = /^\/api\/org\/([^/]+)\/detach-member\/([^/]+)$/.exec(pathname);
    if (req.method === 'POST' && detachMatch) {
      const [, orgId, creatorId] = detachMatch;
      const c = db.creators.find((x) => x.id === creatorId && x.orgId === orgId);
      if (!c) return sendJson(res, 404, { error: '未找到该成员' });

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
        id: `tl-det-${Date.now()}`,
        time: '刚刚',
        delta: db.tokenRules.dailyFree,
        reason: '移出组织转为独立个人博主，赠送 50 能量点',
        pool: 'personal',
      });
      rebalanceOrgQuotasEvenly(orgId);
      saveDb();
      return sendJson(res, 200, {
        creators: db.creators,
        message: wasPersonal
          ? `「${c.name}」为员工私有号，已和平转为独立个人博主，助理与记忆完整保留`
          : `「${c.name}」已移出机构并释放席位`,
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/organizations') {
      const body = await readBody(req);
      const orgName = (body.orgName || '').trim();
      if (!orgName) return sendJson(res, 400, { error: '机构名称不能为空' });

      const tiers = {
        seed: { tierName: '种子尝鲜版（3 席位）', seatLimit: 3, monthlyFee: 999, monthlyTokenPool: 3000 },
        standard: { tierName: '标准机构版（6 席位）', seatLimit: 6, monthlyFee: 1980, monthlyTokenPool: 7200 },
        flagship: { tierName: '旗舰矩阵版（12 席位）', seatLimit: 12, monthlyFee: 3680, monthlyTokenPool: 16000 },
      };
      const tier = tiers[body.tierKey] || tiers.seed;
      const defaultOwnership = body.defaultOwnership || 'employee_personal';
      const revShare =
        defaultOwnership === 'company_asset'
          ? { creator: 40, org: 40, platform: 20 }
          : { creator: 65, org: 15, platform: 20 };

      const newOrg = {
        id: `org-${Date.now()}`,
        orgName,
        inviteToken: `${orgName.slice(0, 2)}-${String(Date.now()).slice(-4)}`,
        industry: (body.industry || '新消费护肤').trim(),
        coreSellingPoints: ['真实体验种草', '精简护肤科普'],
        seoKeywords: ['油痘肌精简护肤', '成分党避坑'],
        forbiddenWords: ['根治', '100%有效', '全网第一'],
        competitorWords: [],
        contentRatio: { personaDaily: 30, knowledgeGain: 40, softSeeding: 30 },
        contract: {
          contractNo: `SM-2026-${String(db.organizations.length + 1).padStart(3, '0')}`,
          ...tier,
          billingModel: body.billingModel || 'subscription_plus_revshare',
          remainingTokenPool: tier.monthlyTokenPool,
          defaultOwnership,
          revShare,
          startDate: todayDateStr(),
          endDate: '2027-12-08',
          status: 'active',
          monthlyGmvEstimate: 0,
          platformSettleAmount: tier.monthlyFee,
          settlementStatus: 'pending',
        },
        commentInsights: [],
        wecomConfig: createDefaultWecomConfig(),
      };
      db.organizations.unshift(newOrg);
      saveDb();
      return sendJson(res, 200, { organizations: db.organizations, org: newOrg });
    }

    const orgDeleteMatch = /^\/api\/admin\/organizations\/([^/]+)$/.exec(pathname);
    if (req.method === 'DELETE' && orgDeleteMatch) {
      const orgId = orgDeleteMatch[1];
      db.organizations = db.organizations.filter((o) => o.id !== orgId);
      db.creators.forEach((c) => {
        if (c.orgId === orgId) {
          c.accountType = 'individual';
          c.ownershipType = 'individual_owned';
          c.orgId = undefined;
          c.orgName = undefined;
          c.tokenBalance = db.tokenRules.dailyFree;
        }
      });
      saveDb();
      return sendJson(res, 200, { organizations: db.organizations, creators: db.creators });
    }

    const contractMatch = /^\/api\/admin\/organizations\/([^/]+)\/contract$/.exec(pathname);
    if (req.method === 'PATCH' && contractMatch) {
      const org = db.organizations.find((o) => o.id === contractMatch[1]);
      if (!org) return sendJson(res, 404, { error: '机构不存在' });
      const patch = await readBody(req);
      org.contract = { ...org.contract, ...patch };
      if (patch.revShare) org.contract.revShare = { ...org.contract.revShare, ...patch.revShare };
      saveDb();
      return sendJson(res, 200, { organizations: db.organizations });
    }

    if (req.method === 'POST' && pathname === '/api/admin/platform-ai-accounts') {
      const body = await readBody(req);
      const name = (body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: '示范号名称不能为空' });
      const niche = (body.niche || '油痘肌成分避坑').trim();

      const id = `c-demo-${Date.now()}`;
      const demoCreator = {
        id,
        name,
        avatarText: '示',
        avatarBg: 'from-slate-900 to-indigo-600',
        roleTitle: '平台自营示范号 · 智能辅助',
        accountType: 'platform_ai',
        ownershipType: 'platform_owned',
        agentName: `${name} · 官方示范助理`,
        agentSlogan: `平台编辑部与智能助理共创的「${niche}」垂类示范号`,
        understandingScore: 95,
        xhsHandle: `@${name}`,
        xhsFollowers: 0,
        xhsBoundQr: true,
        publishStrategy: 'auto_full',
        inviteCode: `SM${String(Date.now()).slice(-5)}`,
        invitedCount: 0,
        tokenBalance: 9999,
        orgTokenQuota: 0,
        orgTokenUsed: 0,
        tokenLedger: [],
        revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
        taskExecution: { weeklyAssigned: 7, weeklyCompleted: 7, lastActive: '稳定更新中' },
        weeklyWorkLogs: [
          { id: `wl-${Date.now()}`, time: '刚刚', type: 'generate', summary: `新建自营示范号并生成首期智能辅助排期`, impact: '待编辑部审核' },
        ],
        publicPitch: {
          monthlyIncomeText: '新开通平台示范号（仅供能力展示参考）',
          whatAgentDoes: `展示「${niche}」赛道的起号心法与内容编排效果。`,
          whatHumanDoes: '由平台编辑部轻审核把关。',
          dailyMinutes: '编辑部审核约 2 分钟/天',
          ownerBio: `ShowMe 官方内容示范账号，专注 ${niche}。`,
        },
        memories: [
          {
            id: `m-${Date.now()}`,
            category: '人设标签',
            content: `平台自营示范号，赛道：${niche}，严格遵循大白话词典`,
            source: '平台官方建档',
            learnedAt: '刚刚',
          },
        ],
      };

      db.creators.unshift(demoCreator);
      const compiled = compileTasksForCreator(demoCreator, null, db.methodology, 2);
      db.tasks = [...compiled, ...db.tasks];
      saveDb();
      return sendJson(res, 200, { creator: demoCreator, tasks: compiled, creators: db.creators });
    }

    if (req.method === 'POST' && pathname === '/api/methodology/archetypes') {
      const body = await readBody(req);
      const arch = {
        id: `arch-${Date.now()}`,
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
      db.methodology.updatedAt = nowLabel();
      db.methodology.evolutionLogs.unshift({
        id: `evo-${Date.now()}`,
        version: db.methodology.version,
        date: db.methodology.updatedAt,
        source: '运营沉淀',
        summary: `新增起号心法模板「${arch.name}」（权重 ${arch.weightScore}）`,
      });
      saveDb();
      return sendJson(res, 200, { methodology: db.methodology });
    }

    const archPatchMatch = /^\/api\/methodology\/archetypes\/([^/]+)$/.exec(pathname);
    if (req.method === 'PATCH' && archPatchMatch) {
      const idx = db.methodology.archetypes.findIndex((a) => a.id === archPatchMatch[1]);
      if (idx === -1) return sendJson(res, 404, { error: 'Archetype not found' });
      const body = await readBody(req);
      db.methodology.archetypes[idx] = { ...db.methodology.archetypes[idx], ...body };
      db.methodology.updatedAt = nowLabel();
      saveDb();
      return sendJson(res, 200, { methodology: db.methodology });
    }

    if (req.method === 'POST' && pathname === '/api/methodology/lexicon') {
      const body = await readBody(req);
      if (!body.badPrWord || !body.humanReplacement) {
        return sendJson(res, 400, { error: '请填写书面词和替换大白话' });
      }
      db.methodology.lexicon.unshift({
        id: `lex-${Date.now()}`,
        category: body.category || '皮肤号大白话',
        badPrWord: body.badPrWord.trim(),
        humanReplacements: body.humanReplacement
          .split(/[\/,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
      });
      db.methodology.version = bumpVersion(db.methodology.version);
      db.methodology.updatedAt = nowLabel();
      db.methodology.evolutionLogs.unshift({
        id: `evo-${Date.now()}`,
        version: db.methodology.version,
        date: db.methodology.updatedAt,
        source: '词典更新',
        summary: `新增大白话替换：「${body.badPrWord.trim()}」→「${body.humanReplacement.trim()}」`,
      });
      saveDb();
      return sendJson(res, 200, { methodology: db.methodology });
    }

    if (req.method === 'POST' && pathname === '/api/methodology/banned-words') {
      const body = await readBody(req);
      const word = (body.word || '').trim();
      if (word && !db.methodology.bannedWords.includes(word)) {
        db.methodology.bannedWords.unshift(word);
        db.methodology.version = bumpVersion(db.methodology.version);
        db.methodology.updatedAt = nowLabel();
        db.methodology.evolutionLogs.unshift({
          id: `evo-${Date.now()}`,
          version: db.methodology.version,
          date: db.methodology.updatedAt,
          source: '活人滤镜扩充',
          summary: `活人滤镜新增拦截词「${word}」`,
        });
        saveDb();
      }
      return sendJson(res, 200, { methodology: db.methodology });
    }

    if (req.method === 'POST' && pathname === '/api/methodology/redteam-check') {
      const body = await readBody(req);
      const result = runRedTeamCheck(body.text || '', db.methodology, []);
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/methodology/extract-viral') {
      const body = await readBody(req);
      const insight = extractViralInsights(body.title || '', body.content || '', db.methodology);
      const arch = db.methodology.archetypes.find((a) => a.id === insight.matchedArchetypeId);
      if (arch) arch.weightScore = Math.min(99, arch.weightScore + insight.suggestedWeightBoost);
      db.methodology.version = bumpVersion(db.methodology.version);
      db.methodology.updatedAt = nowLabel();
      db.methodology.evolutionLogs.unshift({
        id: `evo-${Date.now()}`,
        version: db.methodology.version,
        date: db.methodology.updatedAt,
        source: '爆文结构拆解',
        summary: insight.summary,
      });
      saveDb();
      return sendJson(res, 200, { insight, methodology: db.methodology });
    }

    if (req.method === 'POST' && pathname === '/api/settings/llm') {
      const body = await readBody(req);
      db.llmConfig = {
        enabled: Boolean(body.enabled),
        baseUrl: body.baseUrl || db.llmConfig.baseUrl,
        model: body.model || db.llmConfig.model,
        apiKey:
          body.apiKey && body.apiKey !== '********'
            ? body.apiKey.trim()
            : db.llmConfig.apiKey,
      };
      saveDb();
      return sendJson(res, 200, {
        llmConfig: {
          ...db.llmConfig,
          apiKey: db.llmConfig.apiKey ? '********' : '',
          hasApiKey: Boolean(db.llmConfig.apiKey),
        },
      });
    }

    if (req.method === 'POST' && pathname === '/api/settings/integrations') {
      const body = await readBody(req);
      const prev = { ...createDefaultIntegrationConfig(), ...(db.integrationConfig || {}) };
      db.integrationConfig = {
        wxAppId: typeof body.wxAppId === 'string' ? body.wxAppId.trim() : prev.wxAppId,
        wxAppSecret:
          body.wxAppSecret && body.wxAppSecret !== '********'
            ? body.wxAppSecret.trim()
            : prev.wxAppSecret,
        asrEnabled:
          typeof body.asrEnabled === 'boolean' ? body.asrEnabled : prev.asrEnabled,
        asrBaseUrl:
          typeof body.asrBaseUrl === 'string' && body.asrBaseUrl.trim()
            ? body.asrBaseUrl.trim()
            : prev.asrBaseUrl,
        asrModel:
          typeof body.asrModel === 'string' && body.asrModel.trim()
            ? body.asrModel.trim()
            : prev.asrModel,
        asrApiKey:
          body.asrApiKey && body.asrApiKey !== '********'
            ? body.asrApiKey.trim()
            : prev.asrApiKey,
        vlmEnabled:
          typeof body.vlmEnabled === 'boolean' ? body.vlmEnabled : prev.vlmEnabled,
        vlmBaseUrl:
          typeof body.vlmBaseUrl === 'string' && body.vlmBaseUrl.trim()
            ? body.vlmBaseUrl.trim()
            : prev.vlmBaseUrl,
        vlmModel:
          typeof body.vlmModel === 'string' && body.vlmModel.trim()
            ? body.vlmModel.trim()
            : prev.vlmModel,
        vlmApiKey:
          body.vlmApiKey && body.vlmApiKey !== '********'
            ? body.vlmApiKey.trim()
            : prev.vlmApiKey,
      };
      saveDb();
      return sendJson(res, 200, {
        integrationConfig: maskIntegrationConfig(db.integrationConfig),
      });
    }

    // ============ WeCom Webhook APIs ============
    const orgWecomPatchMatch = /^\/api\/org\/([^/]+)\/wecom$/.exec(pathname);
    if (req.method === 'PATCH' && orgWecomPatchMatch) {
      const org = db.organizations.find((o) => o.id === orgWecomPatchMatch[1]);
      if (!org) return sendJson(res, 404, { error: '机构不存在' });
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
      return sendJson(res, 200, { organizations: db.organizations, wecomConfig: org.wecomConfig });
    }

    const orgWecomTestMatch = /^\/api\/org\/([^/]+)\/wecom\/test-push$/.exec(pathname);
    if (req.method === 'POST' && orgWecomTestMatch) {
      const org = db.organizations.find((o) => o.id === orgWecomTestMatch[1]);
      if (!org) return sendJson(res, 404, { error: '机构不存在' });
      const body = await readBody(req);
      const pushType = body.type === 'evening' ? 'evening' : 'morning';
      const members = db.creators.filter(
        (c) => c.accountType === 'org_member' && c.orgId === org.id
      );
      const todayStr = todayDateStr();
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
        lastPushAt: nowLabel(),
        lastPushPreview: result.markdown,
      };
      saveDb();
      return sendJson(res, 200, {
        ...result,
        pushType,
        organizations: db.organizations,
      });
    }

    // ============ WeChat Mini-Program APIs ============
    if (req.method === 'POST' && pathname === '/api/mp/auth/login') {
      const body = await readBody(req);
      const { openid, authMode } = await exchangeWechatCode(
        body.code,
        body.devOpenId,
        db.integrationConfig
      );
      const mpToken = signMpToken(openid);
      const boundCreatorId = db.mpBindings?.[openid];
      const creator = boundCreatorId
        ? db.creators.find((c) => c.id === boundCreatorId) || null
        : null;
      const org = creator?.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;

      const demoCreators = db.creators
        .filter((c) => {
          if (c.accountType === 'platform_ai') return false;
          const existingOpenId = getRealBoundOpenIdForCreator(c.id);
          return !existingOpenId || existingOpenId === openid;
        })
        .slice(0, 6)
        .map((c) => ({
          id: c.id,
          name: c.name,
          roleTitle: c.roleTitle,
          orgName: c.orgName || '独立个人博主',
          xhsFollowers: c.xhsFollowers,
        }));

      return sendJson(res, 200, {
        mpToken,
        openid,
        authMode,
        bound: Boolean(creator),
        creator,
        org,
        demoCreators,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mp/auth/unbind') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (db.mpBindings && db.mpBindings[auth.openid]) {
        delete db.mpBindings[auth.openid];
        saveDb();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && pathname === '/api/mp/auth/bind') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      const body = await readBody(req);
      const mode = body.mode || 'org';

      if (mode === 'demo') {
        const target =
          db.creators.find((c) => c.id === body.demoCreatorId) ||
          db.creators.find((c) => c.accountType === 'org_member') ||
          db.creators[0];
        if (!target) return sendJson(res, 404, { error: '未找到示范测试账号' });
        const existingOwner = getRealBoundOpenIdForCreator(target.id);
        if (existingOwner && existingOwner !== auth.openid) {
          return sendJson(res, 409, {
            error: '该博主账号已被其他微信绑定，请使用你自己的 6 位专属绑定码登录',
          });
        }
        db.mpBindings = db.mpBindings || {};
        for (const [k, cid] of Object.entries(db.mpBindings)) {
          if (cid === target.id && String(k).startsWith('mp-demo-')) {
            delete db.mpBindings[k];
          }
        }
        db.mpBindings[auth.openid] = target.id;
        saveDb();
        const org = target.orgId
          ? db.organizations.find((o) => o.id === target.orgId) || null
          : null;
        return sendJson(res, 200, {
          creator: target,
          org,
          tasks: db.tasks.filter((t) => t.creatorId === target.id),
        });
      }

      const name = (body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: '请填写你的姓名或昵称' });

      const inviteCode = (body.inviteCode || '').trim();
      let matchedOrg = null;
      if (mode === 'org') {
        if (!inviteCode) return sendJson(res, 400, { error: '请输入企业团队口令（如 shanye-2026）' });
        matchedOrg = db.organizations.find(
          (o) => o.inviteToken.toLowerCase() === inviteCode.toLowerCase()
        );
        if (!matchedOrg) {
          return sendJson(res, 404, { error: `未找到团队口令「${inviteCode}」，请向企业管理员核对` });
        }
        const currentMembers = db.creators.filter(
          (c) => c.accountType === 'org_member' && c.orgId === matchedOrg.id
        );
        if (currentMembers.length >= matchedOrg.contract.seatLimit) {
          return sendJson(res, 400, {
            error: `「${matchedOrg.orgName}」席位已满（${currentMembers.length}/${matchedOrg.contract.seatLimit}），请联系管理员扩容`,
          });
        }
      }

      const niche = (body.niche || matchedOrg?.industry || '护肤测评 / 成分避坑').trim();
      const xhsHandle = (body.xhsHandle || `@${name}的真实记录`).trim();
      const id = `c-mp-${Date.now()}`;
      const isOrgMember = Boolean(matchedOrg);

      const newCreator = {
        id,
        name,
        avatarText: name.slice(0, 1),
        avatarBg: isOrgMember ? 'from-rose-500 to-orange-400' : 'from-amber-500 to-rose-500',
        roleTitle: isOrgMember ? `${niche} · 员工号` : `${niche} · 个人博主`,
        accountType: isOrgMember ? 'org_member' : 'individual',
        ownershipType: isOrgMember ? matchedOrg.contract.defaultOwnership : 'individual_owned',
        orgId: isOrgMember ? matchedOrg.id : undefined,
        orgName: isOrgMember ? matchedOrg.orgName : undefined,
        agentName: `${name}的个人智能助理`,
        agentSlogan: `每天 3 分钟拍图说大实话，稳步冲刺千粉解锁外单收益`,
        understandingScore: 36,
        xhsHandle,
        xhsFollowers: Math.max(0, Number(body.followers || 0)),
        xhsBoundQr: false,
        publishStrategy: 'mvp_assist',
        inviteCode: `${name.slice(0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`,
        invitedCount: 0,
        tokenBalance: isOrgMember ? 0 : db.tokenRules.registerBonus,
        dailyFreeClaimedDate: '',
        orgTokenQuota: 0,
        orgTokenUsed: 0,
        tokenLedger: [],
        revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
        taskExecution: { weeklyAssigned: 5, weeklyCompleted: 0, lastActive: '刚刚' },
        weeklyWorkLogs: [
          {
            id: `wl-${Date.now()}`,
            time: '刚刚',
            type: 'generate',
            summary: '通过微信小程序入驻并生成首张每日 3 分钟原子任务卡',
            impact: '助理已就位',
          },
        ],
        publicPitch: {
          monthlyIncomeText: '冲刺千粉商业化门槛中',
          whatAgentDoes: `每天推送傻瓜式拍图与语音指令，3 分钟成稿过 4 道质检。`,
          whatHumanDoes: '每天拍 1 张原图 + 说 1 句大实话。',
          dailyMinutes: '每天约 3 分钟',
          ownerBio: `${isOrgMember ? matchedOrg.orgName : '独立博主'} · ${niche}`,
        },
        memories: [
          {
            id: `m-${Date.now()}`,
            category: '人设标签',
            content: `${isOrgMember ? `加入「${matchedOrg.orgName}」` : '独立/平移博主'}，主攻方向：${niche}`,
            source: '小程序建档',
            learnedAt: '刚刚',
          },
        ],
      };

      ensureCreatorBindPin(newCreator, db.creators);
      db.creators.push(newCreator);
      if (isOrgMember) rebalanceOrgQuotasEvenly(matchedOrg.id);

      const compiled = compileTasksForCreator(newCreator, matchedOrg, db.methodology, 2);
      db.tasks = [...compiled, ...db.tasks];
      db.mpBindings = db.mpBindings || {};
      db.mpBindings[auth.openid] = newCreator.id;
      saveDb();

      return sendJson(res, 200, {
        creator: newCreator,
        org: matchedOrg,
        tasks: compiled,
      });
    }

    if (req.method === 'GET' && pathname === '/api/mp/today') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 200, { bound: false });

      const creator = auth.creator;
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const todayStr = todayDateStr();

      let creatorTasks = db.tasks.filter((t) => t.creatorId === creator.id);
      let todayTask =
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

      if (!todayTask) {
        const compiled = compileTasksForCreator(creator, org, db.methodology, 1);
        db.tasks = [...compiled, ...db.tasks];
        saveDb();
        todayTask = compiled[0];
        creatorTasks = db.tasks.filter((t) => t.creatorId === creator.id);
      }

      const historyTasks = creatorTasks
        .filter((t) => t.status === 'published')
        .slice(0, 10);

      const commentInsights = org
        ? (org.commentInsights || []).filter(
            (ci) => ci.creatorName === creator.name || org.commentInsights.length <= 5
          )
        : [
            {
              id: 'ci-ind-1',
              creatorName: creator.name,
              noteTitle: todayTask?.draft?.title || '日常笔记',
              commenter: '成分党小周',
              content: '混油敏感皮能直接用吗？会不会搓泥呀',
              intent: '选型咨询',
              sentiment: 'neutral',
              time: '刚刚',
              replied: false,
            },
          ];

      const targetFollowers = 1000;
      const followers = creator.xhsFollowers || 0;
      const revShare = org?.contract?.revShare || { creator: 50, org: 30, platform: 20 };
      ensureCreatorBindPin(creator, db.creators);
      const microBundle = await getCreatorMicroTaskBundle(creator, org, db);
      saveDb();

      return sendJson(res, 200, {
        bound: true,
        todayStr,
        creator: {
          ...creator,
          profileCompleted: isCreatorProfileCompleted(creator),
        },
        org,
        todayTask,
        historyTasks,
        commentInsights,
        microSummary: {
          tokenBalance: microBundle.tokenBalance,
          approvedTodayCount: microBundle.approvedTodayCount,
          reviewingTodayCount: microBundle.reviewingTodayCount,
          mandatorySubmittedToday: microBundle.mandatorySubmittedToday,
          totalApprovedAllTime: microBundle.totalApprovedAllTime,
          earnedTokensToday: microBundle.earnedTokensToday,
          counts: microBundle.counts,
        },
        quickReplies: (db.methodology.commentPlaybook || []).flatMap((item) =>
          (item.examples || []).slice(0, 2).map((text) => ({
            intent: item.intent,
            text,
          }))
        ),
        wecomSync: {
          bound: Boolean(creator.wecomUserId),
          wecomUserId: creator.wecomUserId || '',
          bindPin: creator.bindPin,
          pluginQrUrl: db.wecomAppConfig?.pluginQrUrl || '',
          appEnabled: Boolean(db.wecomAppConfig?.enabled && db.wecomAppConfig?.corpId),
        },
        progress: {
          followers,
          targetFollowers,
          remainingFollowers: Math.max(0, targetFollowers - followers),
          followerPct: Math.min(100, Math.round((followers / targetFollowers) * 100)),
          unlockedExternalAds: followers >= targetFollowers,
          weeklyCompleted: creator.taskExecution?.weeklyCompleted || 0,
          weeklyAssigned: creator.taskExecution?.weeklyAssigned || 5,
          todayPublished:
            todayTask?.status === 'published' &&
            (todayTask.publishedDate === todayStr ||
              String(todayTask.publishedAt || '').startsWith(todayStr)),
        },
        revShare,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mp/tasks/new-daily') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });

      const creator = auth.creator;
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const compiled = compileTasksForCreator(creator, org, db.methodology, 1);
      if (compiled[0]) {
        compiled[0].dayShort = '加更任务';
        compiled[0].dateLabel = '今日推荐时段发布';
        compiled[0].generationMode = 'material_task';
        compiled[0].status = 'pending_input';
        compiled[0].promptForUser =
          compiled[0].promptForUser ||
          '随手拍 1 张真实工作或产品实拍图，用语音说 1 句你最想吐槽或分享的大实话。';
      }
      db.tasks = [...compiled, ...db.tasks];
      saveDb();
      return sendJson(res, 200, { task: compiled[0] });
    }

    if (req.method === 'POST' && pathname === '/api/mp/upload/base64') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      const body = await readBody(req, 22 * 1024 * 1024);
      const category = body.category === 'audio' ? 'audio' : 'images';
      const uploaded = saveBase64Upload({
        base64Data: body.base64Data || body.data || '',
        filename: body.filename || (category === 'audio' ? 'voice.mp3' : 'photo.jpg'),
        mimeType: body.mimeType || (category === 'audio' ? 'audio/mpeg' : 'image/jpeg'),
        category,
      });

      if (category === 'audio') {
        let asr = { transcript: '', asrConfigured: false, hint: '' };
        try {
          asr = await transcribeAudioFile(
            uploaded.filePath,
            uploaded.mimeType,
            db.integrationConfig
          );
        } catch (err) {
          console.warn('[upload/base64 audio asr skipped]', err?.message);
        }
        return sendJson(res, 200, {
          ok: true,
          url: uploaded.url,
          filename: uploaded.filename,
          size: uploaded.size,
          mimeType: uploaded.mimeType,
          durationSec: Math.max(1, Math.round(Number(body.durationSec || 1))),
          transcript: asr.transcript || '',
          asrConfigured: Boolean(asr.asrConfigured),
          hint: asr.hint || '',
        });
      }

      return sendJson(res, 200, {
        ok: true,
        url: uploaded.url,
        filename: uploaded.filename,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mp/upload/image') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      const uploaded = await handleMultipartUpload(req, 'images');
      return sendJson(res, 200, {
        url: uploaded.url,
        filename: uploaded.filename,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mp/upload/audio') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      const uploaded = await handleMultipartUpload(req, 'audio');
      const asr = await transcribeAudioFile(
        uploaded.filePath,
        uploaded.mimeType,
        db.integrationConfig
      );
      return sendJson(res, 200, {
        url: uploaded.url,
        filename: uploaded.filename,
        size: uploaded.size,
        transcript: asr.transcript,
        asrConfigured: asr.asrConfigured,
        hint: asr.hint,
      });
    }

    const mpSubmitMatch = /^\/api\/mp\/tasks\/([^/]+)\/submit-material$/.exec(pathname);
    if (req.method === 'POST' && mpSubmitMatch) {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });

      const taskIdx = db.tasks.findIndex(
        (t) => t.id === mpSubmitMatch[1] && t.creatorId === auth.creator.id
      );
      if (taskIdx === -1) return sendJson(res, 404, { error: '未找到该任务' });

      const body = await readBody(req);
      const task = db.tasks[taskIdx];
      const creator = auth.creator;
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;

      const userInputText = String(body.userInputText || task.userInputText || '').trim();
      const userImageUrls = Array.isArray(body.userImageUrls)
        ? body.userImageUrls.map(String).filter(Boolean).slice(0, 3)
        : task.userImageUrls || [];

      const rawOverrideBody = typeof body.rawDraftBody === 'string' ? body.rawDraftBody.trim() : '';
      let initialBody = rawOverrideBody;
      let dynamicTitle = task.draft.title;
      let dynamicAltTitles = task.draft.alternativeTitles || [];
      let dynamicCoverHeadline = task.draft.coverHeadline;

      if (!initialBody) {
        const llmBody = await maybeEnhanceWithLlm(creator, task, userInputText);
        if (llmBody) {
          initialBody = llmBody;
        } else if (userInputText) {
          const roleShort = (creator.roleTitle || '一线顾问').split('·')[0].trim();
          const primaryKw = (org?.seoKeywords?.[0] || task.draft?.tags?.[0] || '真实体验').replace(/^#/, '');
          const sellPoint = org?.coreSellingPoints?.[0] || '成分老实不玩虚的';
          const shortQuote = userInputText.replace(/\s+/g, ' ').slice(0, 18);
          initialBody = [
            `无广开麦！作为${roleShort}，刚顺手实测完说几句大实话`,
            `${userInputText}`,
            ``,
            `顺手帮大家划个重点（少交点智商税）：`,
            `1）真实肤感比吹上天的宣传词靠谱多了，这款主打「${sellPoint}」`,
            `2）如果你是冲着 #${primaryKw} 来的，别乱叠一堆猛药，先精简 2~3 步把状态稳住`,
            `3）丑话说在前头：挑肤质、对香精或质地有执念的，还是先局部试清楚再决定`,
            ``,
            `👇 评论区直接报你现在的肤质和困扰，我抽空挨个回`,
          ].join('\n');
          dynamicTitle = `无广实测｜${shortQuote}（${roleShort}说句大实话）`;
          dynamicAltTitles = [
            dynamicTitle,
            `顶锅盖聊聊 ${primaryKw}：${shortQuote}`,
            task.draft.title,
          ];
          dynamicCoverHeadline = `${primaryKw.slice(0, 6)} / ${shortQuote.slice(0, 9)} / 实拍大实话`;
        } else {
          initialBody = task.draft.body;
        }
      }

      const imageFiles = userImageUrls.map((url) => ({
        url,
        filePath: resolveLocalUploadPath(url),
      }));

      const sameOrgCreatorIds = new Set(
        org
          ? db.creators
              .filter((c) => c.orgId === org.id)
              .map((c) => c.id)
          : [creator.id]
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

      let serverPosterUrl = task.posterUrl || '';
      try {
        const poster = await renderServerPoster({
          taskId: task.id,
          photoFilePath: imageFiles[0]?.filePath || null,
          headline: dynamicCoverHeadline,
          subline: task.draft?.coverSubline || task.methodologyTag || '真实实测',
          authorHandle: creator.xhsHandle,
          humanScore: qaReport.humanScore,
          theme: task.draft?.coverTheme || 'rose',
        });
        serverPosterUrl = poster.url;
      } catch (err) {
        console.warn('[mp submit-material] poster render skipped:', err?.message);
      }

      const updatedTask = {
        ...task,
        status: qaReport.passed ? 'draft_ready' : 'pending_input',
        userInputText,
        userImageUrls,
        userImageUrl: userImageUrls[0] || task.userImageUrl,
        posterUrl: serverPosterUrl || task.posterUrl,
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
          title: dynamicTitle,
          alternativeTitles: dynamicAltTitles,
          coverHeadline: dynamicCoverHeadline,
          body: qaReport.finalBody,
          humanScore: qaReport.humanScore,
        },
      };

      if (userInputText) {
        const memSnippet = `小程序投喂实感：${userInputText.slice(0, 40)}`;
        if (!creator.memories.some((m) => m.content === memSnippet)) {
          creator.understandingScore = Math.min(99, (creator.understandingScore || 40) + 2);
          creator.memories.unshift({
            id: `mem-mp-${Date.now()}`,
            category: '真实经历',
            content: memSnippet,
            source: '小程序3分钟打卡',
            learnedAt: nowLabel(),
          });
        }
      }

      addWorkLog(
        creator,
        'generate',
        `小程序完成《${updatedTask.draft.title}》4 道质检`,
        `活人感 ${qaReport.humanScore} 分 · 查重 ${qaReport.similarityPct}%`
      );

      db.tasks[taskIdx] = updatedTask;
      saveDb();

      return sendJson(res, 200, {
        task: updatedTask,
        qaReport: updatedTask.qaReport,
        creator,
      });
    }

    const mpConfirmMatch = /^\/api\/mp\/tasks\/([^/]+)\/confirm-publish$/.exec(pathname);
    if (req.method === 'POST' && mpConfirmMatch) {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });

      const taskIdx = db.tasks.findIndex(
        (t) => t.id === mpConfirmMatch[1] && t.creatorId === auth.creator.id
      );
      if (taskIdx === -1) return sendJson(res, 404, { error: '未找到该任务' });

      const body = await readBody(req);
      const task = db.tasks[taskIdx];
      const creator = auth.creator;
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;

      const receipt = parseAndValidateXhsReceipt(body.shareText, task.id, db.tasks);
      if (!receipt.ok) {
        return sendJson(res, 400, { error: receipt.error });
      }

      const wasPublished = task.status === 'published';
      const updatedTask = {
        ...task,
        status: 'published',
        publishedNoteUrl: receipt.extractedUrl,
        publishedAt: receipt.publishedAt,
        publishedDate: todayDateStr(),
        draft: {
          ...task.draft,
          ...(body.finalTitle ? { title: String(body.finalTitle).trim() } : {}),
          ...(body.finalBody ? { body: String(body.finalBody).trim() } : {}),
        },
      };

      if (!wasPublished) {
        creator.taskExecution = creator.taskExecution || {
          weeklyAssigned: 5,
          weeklyCompleted: 0,
          lastActive: '刚刚',
        };
        creator.taskExecution.weeklyCompleted += 1;
        creator.taskExecution.lastActive = '刚刚（小程序已打卡）';
      }

      addWorkLog(
        creator,
        'publish',
        `小程序回传小红书链接完成打卡《${updatedTask.draft.title}》`,
        `回执：${receipt.extractedUrl}`
      );

      db.tasks[taskIdx] = updatedTask;

      let wecomResult = null;
      if (org?.wecomConfig?.enabled && org.wecomConfig.notifyOnPublish) {
        const md = buildPublishCelebrateMarkdown(org, creator, updatedTask, receipt.extractedUrl);
        wecomResult = await sendWecomMarkdown(org.wecomConfig.webhookUrl, md);
        org.wecomConfig.lastPushAt = nowLabel();
        org.wecomConfig.lastPushPreview = wecomResult.markdown;
      }

      saveDb();
      return sendJson(res, 200, {
        task: updatedTask,
        extractedUrl: receipt.extractedUrl,
        publishedAt: receipt.publishedAt,
        wecomNotified: Boolean(wecomResult && !wecomResult.dryRun && wecomResult.ok),
        wecomPreview: wecomResult?.markdown || '',
        creator,
      });
    }

    const mpCommentReplyMatch = /^\/api\/mp\/comments\/([^/]+)\/reply$/.exec(pathname);
    if (req.method === 'POST' && mpCommentReplyMatch) {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });
      const body = await readBody(req);
      const creator = auth.creator;
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      if (org) {
        const targetCi = (org.commentInsights || []).find((c) => c.id === mpCommentReplyMatch[1]);
        if (targetCi) targetCi.replied = true;
      }
      addWorkLog(
        creator,
        'comment',
        `小程序一键复制问诊回复「${String(body.replyText || '').slice(0, 20)}」`,
        '评论区高意向跟进'
      );
      saveDb();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && pathname === '/api/mp/auth/account-login') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      const body = await readBody(req);
      const account = String(body.account || '').trim();
      const password = String(body.password || '');
      if (!account || !password) {
        return sendJson(res, 400, { error: '请输入运营分配的登录账号和密码' });
      }
      const lowerAccount = account.toLowerCase();
      const target = (db.creators || []).find(
        (c) =>
          c.accountType !== 'platform_ai' &&
          (String(c.loginAccount || '').trim().toLowerCase() === lowerAccount ||
            String(c.contactInfo || '').trim().toLowerCase() === lowerAccount)
      );
      if (!target) {
        return sendJson(res, 401, { error: '未找到该博主账号，请核对或联系运营' });
      }
      const passwordOk = target.loginPasswordHash
        ? verifyPassword(password, target.loginPasswordHash)
        : Boolean(target.loginPassword && target.loginPassword === password);
      if (!passwordOk) {
        return sendJson(res, 401, { error: '登录密码不正确，请联系运营核对或重置' });
      }
      const existingOwner = getRealBoundOpenIdForCreator(target.id);
      if (existingOwner && existingOwner !== auth.openid) {
        return sendJson(res, 409, {
          error: '该博主账号已绑定其他微信设备，如需更换手机请联系运营在后台解绑',
        });
      }
      db.mpBindings = db.mpBindings || {};
      for (const [k, cid] of Object.entries(db.mpBindings)) {
        if (cid === target.id && String(k).startsWith('mp-demo-')) {
          delete db.mpBindings[k];
        }
      }
      db.mpBindings[auth.openid] = target.id;
      const org = target.orgId
        ? db.organizations.find((o) => o.id === target.orgId) || null
        : null;
      await ensureCreatorDailyData(target, org, db);
      saveDb();
      return sendJson(res, 200, { creator: target, org });
    }

    if (req.method === 'POST' && pathname === '/api/mp/auth/bind-pin') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      const body = await readBody(req);
      const pin = String(body.pin || '').trim();
      if (!/^\d{6}$/.test(pin)) {
        return sendJson(res, 400, { error: '请输入 6 位数字专属绑定码' });
      }
      const target = db.creators.find((c) => c.bindPin === pin);
      if (!target) {
        return sendJson(res, 404, { error: `未找到绑定码「${pin}」对应的创作者档案` });
      }
      // Enforce strict 1-to-1 isolation: refuse binding if already bound to another real openid
      const existingOwner = getRealBoundOpenIdForCreator(target.id);
      if (existingOwner && existingOwner !== auth.openid) {
        return sendJson(res, 409, {
          error: '该专属绑定码已被其他微信绑定，如需更换设备请联系运营后台解绑',
        });
      }
      db.mpBindings = db.mpBindings || {};
      for (const [k, cid] of Object.entries(db.mpBindings)) {
        if (cid === target.id && String(k).startsWith('mp-demo-')) {
          delete db.mpBindings[k];
        }
      }
      db.mpBindings[auth.openid] = target.id;
      const org = target.orgId
        ? db.organizations.find((o) => o.id === target.orgId) || null
        : null;
      await ensureCreatorDailyData(target, org, db);
      saveDb();
      return sendJson(res, 200, { creator: target, org });
    }

    // ============ Dual-Track Micro-Tasks & Daily XHS Posts (Mini-Program) ============
    if (req.method === 'GET' && pathname === '/api/mp/micro-tasks/today') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 200, { bound: false });

      const creator = auth.creator;
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      ensureCreatorBindPin(creator, db.creators);
      const preferredTaskId = parsedUrl.searchParams.get('taskId') || '';
      const bundle = await getCreatorMicroTaskBundle(creator, org, db, preferredTaskId);
      saveDb();

      return sendJson(res, 200, {
        bound: true,
        creator,
        org,
        bundle,
        wecomSync: {
          bound: Boolean(creator.wecomUserId),
          wecomUserId: creator.wecomUserId || '',
          bindPin: creator.bindPin,
          pluginQrUrl: db.wecomAppConfig?.pluginQrUrl || '',
          appEnabled: Boolean(db.wecomAppConfig?.enabled && db.wecomAppConfig?.corpId),
        },
      });
    }

    if (req.method === 'PATCH' && pathname === '/api/mp/profile') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });

      const body = await readBody(req);
      const name = String(body.name || '').trim();
      const rawHandle = String(body.xhsHandle || '').trim();
      const xhsAccountId = String(body.xhsAccountId || '').trim();
      const contactInfo = String(body.contactInfo || '').trim();

      if (!name) return sendJson(res, 400, { error: '请填写你的用户名或称呼' });
      if (!rawHandle) return sendJson(res, 400, { error: '请填写你的小红书昵称' });
      if (!xhsAccountId) return sendJson(res, 400, { error: '请填写你的小红书号，以便后台确认每日发布' });
      if (!contactInfo) return sendJson(res, 400, { error: '请填写手机号或微信号，用于结算收益' });

      const creator = auth.creator;
      creator.name = name;
      creator.avatarText = name.slice(0, 1);
      creator.xhsHandle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
      creator.xhsAccountId = xhsAccountId;
      creator.contactInfo = contactInfo;
      creator.profileCompleted = true;
      saveDb();

      return sendJson(res, 200, {
        creator: {
          ...creator,
          profileCompleted: true,
        },
      });
    }

    const mpMicroSubmitMatch = /^\/api\/mp\/micro-tasks\/([^/]+)\/submit$/.exec(pathname);
    if (req.method === 'POST' && mpMicroSubmitMatch) {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });

      const creator = auth.creator;
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const task = (db.microTasks || []).find(
        (t) => t.id === mpMicroSubmitMatch[1] && t.creatorId === creator.id
      );
      if (!task) return sendJson(res, 404, { error: '未找到该任务' });

      // Enforce strict sequential order for pending tasks (re-submitting rejected tasks is allowed)
      if (task.status === 'pending') {
        const earlierPending = (db.microTasks || []).find(
          (t) =>
            t.creatorId === creator.id &&
            t.dateStr === task.dateStr &&
            t.status === 'pending' &&
            Number(t.seqNo || 0) < Number(task.seqNo || 0)
        );
        if (earlierPending) {
          return sendJson(res, 400, {
            error: `请先完成第 ${earlierPending.seqNo} 题，再按顺序提交后续任务`,
          });
        }
      }

      const body = await readBody(req);
      const isSync = parsedUrl.searchParams.get('sync') === '1' || Boolean(body.sync);
      const result = await submitMicroTaskInstantAndAdvance({
        task,
        creator,
        org,
        db,
        saveDb,
        imageUrls: body.imageUrls,
        inputText: body.inputText,
        audioUrl: body.audioUrl,
        audioDurationSec: body.audioDurationSec,
        asrTranscript: body.asrTranscript,
        llmConfig: db.llmConfig,
        asyncDelayMs: isSync ? 0 : 3500,
      });

      if (!result.accepted) {
        return sendJson(res, 400, { error: result.error || '请按任务要求填写完整后再提交' });
      }

      return sendJson(res, 200, {
        accepted: true,
        task: result.submittedTask,
        nextTask: result.nextTask,
        bundle: result.bundle,
        creator: result.creator,
      });
    }

    if (req.method === 'POST' && pathname === '/api/mp/micro-tasks/next') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });
      return sendJson(res, 400, {
        error: '今日任务已按最优顺序排布，请完成当前任务后自动解锁下一题',
      });
    }

    if (req.method === 'GET' && pathname === '/api/mp/xhs-posts/today') {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 200, { bound: false });

      const creator = auth.creator;
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const { dateStr } = await ensureCreatorDailyData(creator, org, db);
      saveDb();

      const allTodayPosts = (db.xhsPosts || []).filter(
        (p) => p.creatorId === creator.id && p.dateStr === dateStr
      );
      const visiblePosts = allTodayPosts.filter(
        (p) =>
          p.publishStatus !== 'pending_confirm' &&
          Boolean(
            p.confirmedAt || p.claimedAt || p.monitoredPublishedAt || creator.autoReleaseXhsPost
          )
      );
      const hasPendingConfirm = allTodayPosts.some(
        (p) =>
          p.publishStatus === 'pending_confirm' ||
          (!p.confirmedAt && !p.claimedAt && !p.monitoredPublishedAt && !creator.autoReleaseXhsPost)
      );
      return sendJson(res, 200, {
        bound: true,
        dateStr,
        creator,
        posts: visiblePosts,
        hasPendingConfirm,
      });
    }

    const mpXhsTitleMatch = /^\/api\/mp\/xhs-posts\/([^/]+)\/select-title$/.exec(pathname);
    if (req.method === 'POST' && mpXhsTitleMatch) {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });

      const post = (db.xhsPosts || []).find(
        (p) => p.id === mpXhsTitleMatch[1] && p.creatorId === auth.creator.id
      );
      if (!post) return sendJson(res, 404, { error: '未找到今日小红书内容' });
      const body = await readBody(req);
      const nextTitle = String(body.title || '').trim();
      if (nextTitle) {
        post.title = nextTitle;
        post.coverHeadline = `${nextTitle.slice(0, 9)} / ${nextTitle.slice(9, 18) || '真实体验记录'}`;
        const rawPhoto = (post.imageUrls || []).find((u) => u && u !== post.coverUrl);
        try {
          const poster = await renderServerPoster({
            taskId: post.id,
            photoFilePath: rawPhoto ? resolveLocalUploadPath(rawPhoto) : null,
            headline: post.coverHeadline,
            subline: (post.tags?.[0] || '真实实测').replace(/^#/, ''),
            authorHandle: auth.creator.xhsHandle,
            theme: 'rose',
          });
          const oldCover = post.coverUrl;
          post.coverUrl = poster.url;
          post.imageUrls = [
            poster.url,
            ...(post.imageUrls || []).filter((u) => u && u !== oldCover && u !== poster.url),
          ];
        } catch (err) {
          console.warn('[mp xhs select-title] poster render skipped:', err?.message);
        }
        post.updatedAt = getBeijingNow().label;
        saveDb();
      }
      return sendJson(res, 200, { post });
    }

    const mpXhsClaimMatch = /^\/api\/mp\/xhs-posts\/([^/]+)\/claim-publish$/.exec(pathname);
    if (req.method === 'POST' && mpXhsClaimMatch) {
      const auth = getAuthedMpCreator(req);
      if (auth.errorStatus) return sendJson(res, auth.errorStatus, { error: auth.error });
      if (!auth.creator) return sendJson(res, 403, { error: '请先绑定账号' });

      const post = (db.xhsPosts || []).find(
        (p) => p.id === mpXhsClaimMatch[1] && p.creatorId === auth.creator.id
      );
      if (!post) return sendJson(res, 404, { error: '未找到今日小红书内容' });

      const now = getBeijingNow().label;
      if (post.publishStatus === 'ready') {
        post.publishStatus = 'claimed';
      }
      post.claimedAt = now;
      post.updatedAt = now;

      auth.creator.taskExecution = auth.creator.taskExecution || {
        weeklyAssigned: 5,
        weeklyCompleted: 0,
        lastActive: '刚刚',
      };
      auth.creator.taskExecution.lastActive = '刚刚（已领取今日小红书内容）';
      addWorkLog(
        auth.creator,
        'publish',
        `一键保存图文并领取发布《${post.title}》`,
        '后台自动监控发布状态'
      );
      saveDb();
      return sendJson(res, 200, { post, creator: auth.creator });
    }

    // ============ Web Admin Users (Operator Accounts) ============
    if (req.method === 'POST' && pathname === '/api/admin/users') {
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const displayName = String(body.displayName || username).trim();
      const role = body.role === 'super_admin' ? 'super_admin' : 'operator';

      if (!username || username.length < 2) {
        return sendJson(res, 400, { error: '请输入至少 2 位运营登录账号' });
      }
      if (!password || password.length < 6) {
        return sendJson(res, 400, { error: '运营密码至少 6 位' });
      }
      db.adminUsers = Array.isArray(db.adminUsers) ? db.adminUsers : [];
      const dup = db.adminUsers.some(
        (u) => String(u.username || '').toLowerCase() === username.toLowerCase()
      );
      if (dup) {
        return sendJson(res, 400, { error: `账号「${username}」已存在，请换一个账号名` });
      }
      const newUser = {
        id: `adm-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        username,
        displayName,
        role,
        passwordHash: hashPassword(password),
        createdAt: getBeijingNow().label,
      };
      db.adminUsers.push(newUser);
      saveDb();
      return sendJson(res, 200, {
        adminUser: sanitizeAdminUser(newUser),
        adminUsers: db.adminUsers.map(sanitizeAdminUser),
      });
    }

    const adminUserPatchMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(pathname);
    if (req.method === 'PATCH' && adminUserPatchMatch) {
      const targetUser = (db.adminUsers || []).find((u) => u.id === adminUserPatchMatch[1]);
      if (!targetUser) return sendJson(res, 404, { error: '未找到该运营账号' });
      const body = await readBody(req);
      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        targetUser.displayName = body.displayName.trim();
      }
      if (typeof body.password === 'string' && body.password.trim()) {
        if (body.password.trim().length < 6) {
          return sendJson(res, 400, { error: '新密码长度不能少于 6 位' });
        }
        targetUser.passwordHash = hashPassword(body.password.trim());
      }
      saveDb();
      return sendJson(res, 200, {
        adminUser: sanitizeAdminUser(targetUser),
        adminUsers: (db.adminUsers || []).map(sanitizeAdminUser),
      });
    }

    // ============ Web Admin Beta Creators, Upload & 3-Gate Ops APIs ============
    if (req.method === 'POST' && pathname === '/api/admin/creators') {
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: '请填写内测博主姓名或昵称' });

      const niche = String(body.niche || '日常护肤 / 真实实测').trim();
      const personaNotes = String(body.personaNotes || '').trim();
      const rawHandle = String(body.xhsHandle || '').trim();
      const xhsHandle = rawHandle
        ? rawHandle.startsWith('@')
          ? rawHandle
          : `@${rawHandle}`
        : `@${name}的日常记录`;
      const xhsAccountId = String(body.xhsAccountId || '').trim();
      const contactInfo = String(body.contactInfo || '').trim();
      const wecomUserId = String(body.wecomUserId || '').trim() || undefined;
      const org = body.orgId ? db.organizations.find((o) => o.id === body.orgId) || null : null;
      const isOrgMember = Boolean(org);
      const defaultReviewMode = body.defaultReviewMode === 'ai_auto' ? 'ai_auto' : 'manual';
      const autoReleaseXhsPost = Boolean(body.autoReleaseXhsPost);

      let loginAccount = String(body.loginAccount || '').trim().toLowerCase();
      if (!loginAccount) {
        const cleanContact = contactInfo.replace(/\s+/g, '').toLowerCase();
        loginAccount = cleanContact || `blogger${String(Date.now()).slice(-4)}`;
      }
      const dupAccount = (db.creators || []).some(
        (c) => String(c.loginAccount || '').trim().toLowerCase() === loginAccount
      );
      if (dupAccount) {
        return sendJson(res, 400, { error: `登录账号「${loginAccount}」已被占用，请更换` });
      }
      const loginPassword = String(body.loginPassword || '').trim() || '123456';
      if (loginPassword.length < 4) {
        return sendJson(res, 400, { error: '博主登录密码至少 4 位' });
      }

      const newCreator = {
        id: `c-beta-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name,
        avatarText: name.slice(0, 1),
        avatarBg: isOrgMember ? 'from-rose-500 to-orange-400' : 'from-amber-500 to-rose-500',
        roleTitle: `${niche} · ${isOrgMember ? '机构内测博主' : '独立内测博主'}`,
        accountType: isOrgMember ? 'org_member' : 'individual',
        ownershipType: isOrgMember ? org.contract.defaultOwnership : 'individual_owned',
        orgId: isOrgMember ? org.id : undefined,
        orgName: isOrgMember ? org.orgName : undefined,
        agentName: `${name}的个人智能助理`,
        agentSlogan: `围绕「${niche}」每日 3 分钟素材收集与一键发布`,
        understandingScore: 45,
        xhsHandle,
        xhsAccountId,
        contactInfo,
        wecomUserId,
        loginAccount,
        loginPassword,
        loginPasswordHash: hashPassword(loginPassword),
        niche,
        personaNotes,
        defaultReviewMode,
        _manualColdStartV9: true,
        autoReleaseXhsPost,
        opsFeedbackNotes: [],
        profileCompleted: Boolean(xhsAccountId && contactInfo),
        xhsFollowers: Math.max(0, Number(body.xhsFollowers || 0)),
        xhsBoundQr: false,
        publishStrategy: 'mvp_assist',
        inviteCode: `${name.slice(0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`,
        invitedCount: 0,
        tokenBalance: 0,
        dailyFreeClaimedDate: '',
        orgTokenQuota: 0,
        orgTokenUsed: 0,
        tokenLedger: [],
        revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
        taskExecution: { weeklyAssigned: 5, weeklyCompleted: 0, lastActive: '待微信扫码绑定' },
        weeklyWorkLogs: [
          {
            id: `wl-${Date.now()}`,
            time: '刚刚',
            type: 'generate',
            summary: `运营后台建档内测博主（赛道：${niche}）`,
            impact: '待绑定微信开启内测',
          },
        ],
        publicPitch: {
          monthlyIncomeText: '内测成长中',
          whatAgentDoes: `围绕「${niche}」每日派发任务与成稿。`,
          whatHumanDoes: '每天 3 分钟随手拍图与口语分享。',
          dailyMinutes: '每天约 3 分钟',
          ownerBio: personaNotes || `专注 ${niche} 的真实日常分享者`,
        },
        memories: [
          {
            id: `mem-${Date.now()}`,
            category: '人设标签',
            content: `赛道：${niche}${personaNotes ? `；人设备注：${personaNotes}` : ''}`,
            source: '运营建档',
            learnedAt: getBeijingNow().label,
          },
        ],
      };

      ensureCreatorBindPin(newCreator, db.creators);
      db.creators.push(newCreator);
      if (wecomUserId) {
        db.wecomBindings = db.wecomBindings || {};
        db.wecomBindings[wecomUserId] = newCreator.id;
      }
      await ensureCreatorDailyData(newCreator, org, db);
      saveDb();

      return sendJson(res, 200, {
        creator: enrichCreatorForAdmin(newCreator),
        creators: db.creators.map(enrichCreatorForAdmin),
        microTasks: db.microTasks,
        xhsPosts: db.xhsPosts,
      });
    }

    const adminCreatorPatchMatch = /^\/api\/admin\/creators\/([^/]+)$/.exec(pathname);
    if (req.method === 'PATCH' && adminCreatorPatchMatch) {
      const creator = db.creators.find((c) => c.id === adminCreatorPatchMatch[1]);
      if (!creator) return sendJson(res, 404, { error: '未找到该博主档案' });
      const body = await readBody(req);

      if (typeof body.name === 'string' && body.name.trim()) {
        creator.name = body.name.trim();
        creator.avatarText = creator.name.slice(0, 1);
      }
      if (typeof body.xhsHandle === 'string' && body.xhsHandle.trim()) {
        const h = body.xhsHandle.trim();
        creator.xhsHandle = h.startsWith('@') ? h : `@${h}`;
      }
      if (typeof body.xhsAccountId === 'string') creator.xhsAccountId = body.xhsAccountId.trim();
      if (typeof body.contactInfo === 'string') creator.contactInfo = body.contactInfo.trim();
      if (typeof body.wecomUserId === 'string') {
        const prevWecom = creator.wecomUserId;
        const nextWecom = body.wecomUserId.trim();
        db.wecomBindings = db.wecomBindings || {};
        if (prevWecom && db.wecomBindings[prevWecom] === creator.id) {
          delete db.wecomBindings[prevWecom];
        }
        creator.wecomUserId = nextWecom || undefined;
        if (nextWecom) {
          db.wecomBindings[nextWecom] = creator.id;
        }
      }
      if (typeof body.loginAccount === 'string' && body.loginAccount.trim()) {
        const nextAcc = body.loginAccount.trim().toLowerCase();
        const taken = (db.creators || []).some(
          (c) => c.id !== creator.id && String(c.loginAccount || '').trim().toLowerCase() === nextAcc
        );
        if (taken) {
          return sendJson(res, 400, { error: `登录账号「${nextAcc}」已被其他博主使用` });
        }
        creator.loginAccount = nextAcc;
      }
      if (typeof body.loginPassword === 'string' && body.loginPassword.trim()) {
        const nextPwd = body.loginPassword.trim();
        if (nextPwd.length < 4) {
          return sendJson(res, 400, { error: '博主登录密码至少 4 位' });
        }
        creator.loginPassword = nextPwd;
        creator.loginPasswordHash = hashPassword(nextPwd);
      }
      if (typeof body.niche === 'string' && body.niche.trim()) {
        creator.niche = body.niche.trim();
        creator.roleTitle = `${creator.niche} · ${creator.orgId ? '机构内测博主' : '独立内测博主'}`;
      }
      if (typeof body.personaNotes === 'string') creator.personaNotes = body.personaNotes.trim();
      if (typeof body.autoReleaseXhsPost === 'boolean') {
        creator.autoReleaseXhsPost = body.autoReleaseXhsPost;
      }
      if (body.defaultReviewMode === 'ai_auto' || body.defaultReviewMode === 'manual') {
        creator.defaultReviewMode = body.defaultReviewMode;
        // Apply immediately to pending micro-tasks of this creator
        for (const mt of db.microTasks || []) {
          if (mt.creatorId === creator.id && mt.status === 'pending') {
            mt.reviewRule = mt.reviewRule || {
              mode: body.defaultReviewMode,
              criteriaPrompt: '内容真实自然即可通过。',
              mustContainAny: [],
            };
            mt.reviewRule.mode = body.defaultReviewMode;
          }
        }
      }
      if (typeof body.orgId === 'string') {
        if (!body.orgId) {
          creator.orgId = undefined;
          creator.orgName = undefined;
          creator.accountType = 'individual';
        } else {
          const org = db.organizations.find((o) => o.id === body.orgId);
          if (org) {
            creator.orgId = org.id;
            creator.orgName = org.orgName;
            creator.accountType = 'org_member';
          }
        }
      }
      ensureCreatorBindPin(creator, db.creators);
      saveDb();
      return sendJson(res, 200, {
        creator: enrichCreatorForAdmin(creator),
        creators: db.creators.map(enrichCreatorForAdmin),
        microTasks: db.microTasks,
      });
    }

    const adminCreatorUnbindMatch = /^\/api\/admin\/creators\/([^/]+)\/unbind-mp$/.exec(pathname);
    if (req.method === 'POST' && adminCreatorUnbindMatch) {
      const targetId = adminCreatorUnbindMatch[1];
      const creator = db.creators.find((c) => c.id === targetId);
      if (!creator) return sendJson(res, 404, { error: '未找到该博主档案' });
      db.mpBindings = db.mpBindings || {};
      let removed = 0;
      for (const [openid, cid] of Object.entries(db.mpBindings)) {
        if (cid === targetId) {
          delete db.mpBindings[openid];
          removed += 1;
        }
      }
      saveDb();
      return sendJson(res, 200, {
        ok: true,
        removed,
        creators: db.creators.map(enrichCreatorForAdmin),
      });
    }

    const adminCreatorNudgeMatch = /^\/api\/admin\/creators\/([^/]+)\/nudge-wecom$/.exec(pathname);
    if (req.method === 'POST' && adminCreatorNudgeMatch) {
      const targetId = adminCreatorNudgeMatch[1];
      const creator = db.creators.find((c) => c.id === targetId);
      if (!creator) return sendJson(res, 404, { error: '未找到该博主档案' });
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const body = await readBody(req);
      const wecomNotify = await notifyCreatorNudgeWecom({
        creator,
        org,
        pendingReason: body.pendingReason,
        db,
      });
      return sendJson(res, 200, {
        ok: true,
        wecomNotify,
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/upload/image') {
      const body = await readBody(req, 22 * 1024 * 1024);
      const uploaded = await saveNormalizedJpgUpload({
        base64Data: body.base64Data || body.data || '',
        filename: body.filename || 'slide.jpg',
      });
      return sendJson(res, 200, {
        ok: true,
        url: uploaded.url,
        filename: uploaded.filename,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/upload/audio') {
      const body = await readBody(req, 22 * 1024 * 1024);
      const uploaded = saveBase64Upload({
        base64Data: body.base64Data || body.data || '',
        filename: body.filename || 'review-voice.webm',
        mimeType: body.mimeType || 'audio/webm',
        category: 'audio',
      });
      const asr = await transcribeAudioFile(
        uploaded.filePath,
        uploaded.mimeType,
        db.integrationConfig
      );
      return sendJson(res, 200, {
        ok: true,
        url: uploaded.url,
        filename: uploaded.filename,
        size: uploaded.size,
        mimeType: uploaded.mimeType,
        transcript: asr.transcript || '',
        asrConfigured: Boolean(asr.asrConfigured),
        hint: asr.hint || '',
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/micro-tasks/bulk-review-mode') {
      const body = await readBody(req);
      const mode = body.mode === 'manual' ? 'manual' : 'ai_auto';
      const targetCreatorId = String(body.creatorId || '').trim();
      const targets = (db.creators || []).filter((c) => {
        if (c.accountType === 'platform_ai') return false;
        return targetCreatorId ? c.id === targetCreatorId : true;
      });
      const targetIds = new Set(targets.map((c) => c.id));
      for (const c of targets) {
        c.defaultReviewMode = mode;
      }
      let updatedTasks = 0;
      for (const mt of db.microTasks || []) {
        if (targetIds.has(mt.creatorId) && mt.status === 'pending') {
          mt.reviewRule = mt.reviewRule || {
            mode,
            criteriaPrompt: '内容真实自然即可通过。',
            mustContainAny: [],
          };
          mt.reviewRule.mode = mode;
          updatedTasks += 1;
        }
      }
      saveDb();
      return sendJson(res, 200, {
        ok: true,
        mode,
        updatedCreators: targets.length,
        updatedTasks,
        creators: db.creators.map(enrichCreatorForAdmin),
        microTasks: db.microTasks,
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/micro-tasks/ai-draft') {
      const body = await readBody(req);
      const creator = db.creators.find((c) => c.id === body.creatorId) || db.creators[0];
      const org = creator?.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : db.organizations.find((o) => o.id === body.orgId) || null;
      const draft = buildAiMicroTaskSuggestion({
        creator,
        org,
        topicHint: body.topicHint || '',
        dateStr: body.dateStr || getTodayDateStr(),
      });
      return sendJson(res, 200, { draft });
    }

    if (req.method === 'POST' && pathname === '/api/admin/micro-tasks') {
      const body = await readBody(req);
      const title = String(body.title || '').trim();
      const instruction = String(body.instruction || '').trim();
      if (!title || !instruction) {
        return sendJson(res, 400, { error: '请填写任务标题与具体动作说明' });
      }

      const dateStr = String(body.dateStr || getTodayDateStr()).trim();
      const targetCreators =
        body.targetScope === 'org' && body.orgId
          ? db.creators.filter((c) => c.accountType !== 'platform_ai' && c.orgId === body.orgId)
          : db.creators.filter((c) => c.id === body.creatorId);

      if (targetCreators.length === 0) {
        return sendJson(res, 400, { error: '未找到目标派发博主' });
      }

      db.microTasks = db.microTasks || [];
      const created = [];
      const now = getBeijingNow().label;
      const requirements = {
        requireImage: Boolean(body.requirements?.requireImage ?? true),
        minImages: Number(body.requirements?.minImages ?? (body.requirements?.requireImage === false ? 0 : 1)),
        maxImages: Number(body.requirements?.maxImages ?? 3),
        requireTextOrVoice: Boolean(body.requirements?.requireTextOrVoice ?? true),
        minChars: Number(body.requirements?.minChars ?? (body.requirements?.requireTextOrVoice === false ? 0 : 6)),
      };
      const mustKeywords = Array.isArray(body.reviewRule?.mustContainAny)
        ? body.reviewRule.mustContainAny
        : String(body.reviewRule?.mustContainAnyText || '')
            .split(/[,，、\s]+/)
            .map((s) => s.trim())
            .filter(Boolean);
      const reviewRule = {
        mode: body.reviewRule?.mode === 'ai_auto' ? 'ai_auto' : 'manual',
        criteriaPrompt:
          String(body.reviewRule?.criteriaPrompt || '').trim() ||
          '人工核验实拍图清晰真实、口语/文字包含具体体验细节后通过。',
        mustContainAny: mustKeywords,
      };
      const rewardTokens = Math.max(5, Math.min(500, Number(body.rewardTokens || 35)));

      for (const target of targetCreators) {
        const targetOrg = target.orgId
          ? db.organizations.find((o) => o.id === target.orgId) || null
          : null;
        await ensureCreatorDailyData(target, targetOrg, db, dateStr);
        const existingForCreator = db.microTasks.filter(
          (t) => t.creatorId === target.id && t.dateStr === dateStr
        );
        const maxSeq = existingForCreator.reduce((m, t) => Math.max(m, Number(t.seqNo || 0)), 0);
        const item = {
          id: `mt-ops-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          creatorId: target.id,
          dateStr,
          seqNo: body.prioritizeFirst ? 1 : maxSeq + 1,
          title,
          instruction,
          requirements: { ...requirements },
          rewardTokens,
          reviewRule: { ...reviewRule, mustContainAny: [...reviewRule.mustContainAny] },
          status: 'pending',
          rewardGranted: false,
          createdBy: 'expert',
          createdAt: now,
        };
        if (body.prioritizeFirst) {
          const minPendingSeq = existingForCreator
            .filter((t) => t.status === 'pending')
            .reduce((m, t) => Math.min(m, Number(t.seqNo || 1)), Infinity);
          const targetSeq = Number.isFinite(minPendingSeq) ? minPendingSeq : maxSeq + 1;
          existingForCreator.forEach((t) => {
            if (t.status === 'pending' && Number(t.seqNo || 0) >= targetSeq) {
              t.seqNo = Number(t.seqNo || 1) + 1;
            }
          });
          item.seqNo = targetSeq;
          db.microTasks.unshift(item);
        } else {
          db.microTasks.push(item);
        }
        created.push(item);
      }

      saveDb();
      return sendJson(res, 200, {
        createdCount: created.length,
        created,
        microTasks: db.microTasks,
      });
    }

    const adminMicroPatchMatch = /^\/api\/admin\/micro-tasks\/([^/]+)$/.exec(pathname);
    if (req.method === 'PATCH' && adminMicroPatchMatch) {
      const task = (db.microTasks || []).find((t) => t.id === adminMicroPatchMatch[1]);
      if (!task) return sendJson(res, 404, { error: '未找到该微任务' });
      const body = await readBody(req);

      if (typeof body.title === 'string' && body.title.trim()) task.title = body.title.trim();
      if (typeof body.instruction === 'string' && body.instruction.trim()) {
        task.instruction = body.instruction.trim();
      }
      if (body.rewardTokens !== undefined) {
        task.rewardTokens = Math.max(5, Math.min(500, Number(body.rewardTokens || task.rewardTokens)));
      }
      if (body.requirements && typeof body.requirements === 'object') {
        task.requirements = {
          requireImage: Boolean(body.requirements.requireImage ?? task.requirements?.requireImage),
          minImages: Number(body.requirements.minImages ?? task.requirements?.minImages ?? 0),
          maxImages: Number(body.requirements.maxImages ?? task.requirements?.maxImages ?? 3),
          requireTextOrVoice: Boolean(
            body.requirements.requireTextOrVoice ?? task.requirements?.requireTextOrVoice
          ),
          minChars: Number(body.requirements.minChars ?? task.requirements?.minChars ?? 0),
        };
      }
      if (body.reviewRule && typeof body.reviewRule === 'object') {
        task.reviewRule = {
          mode: body.reviewRule.mode === 'manual' ? 'manual' : 'ai_auto',
          criteriaPrompt:
            typeof body.reviewRule.criteriaPrompt === 'string'
              ? body.reviewRule.criteriaPrompt.trim()
              : task.reviewRule?.criteriaPrompt || '',
          mustContainAny: Array.isArray(body.reviewRule.mustContainAny)
            ? body.reviewRule.mustContainAny
            : task.reviewRule?.mustContainAny || [],
        };
      }
      if (body.prioritizeFirst && task.status === 'pending') {
        const siblings = (db.microTasks || []).filter(
          (t) =>
            t.creatorId === task.creatorId &&
            t.dateStr === task.dateStr &&
            t.status === 'pending' &&
            t.id !== task.id
        );
        const minSeq = siblings.reduce((m, t) => Math.min(m, Number(t.seqNo || 1)), Number(task.seqNo || 1));
        siblings.forEach((t) => {
          if (Number(t.seqNo || 0) >= minSeq && Number(t.seqNo || 0) < Number(task.seqNo || 0)) {
            t.seqNo = Number(t.seqNo || 1) + 1;
          }
        });
        task.seqNo = minSeq;
      }
      task.createdBy = 'expert';
      saveDb();
      return sendJson(res, 200, { task, microTasks: db.microTasks });
    }

    const adminMicroReviewMatch = /^\/api\/admin\/micro-tasks\/([^/]+)\/review$/.exec(pathname);
    if (req.method === 'POST' && adminMicroReviewMatch) {
      const task = (db.microTasks || []).find((t) => t.id === adminMicroReviewMatch[1]);
      if (!task) return sendJson(res, 404, { error: '未找到该微任务' });
      const creator = db.creators.find((c) => c.id === task.creatorId);
      if (!creator) return sendJson(res, 404, { error: '未找到对应博主' });

      const body = await readBody(req);
      const decision = body.decision === 'reject' ? 'reject' : 'approve';
      const rawFeedback = String(body.publicFeedback || '').trim();
      if (decision === 'reject' && !rawFeedback) {
        return sendJson(res, 400, { error: '请填写未通过的理由后再打回' });
      }
      await adminReviewMicroTask({
        task,
        creator,
        db,
        decision,
        publicFeedback: rawFeedback,
        internalNote: body.internalNote,
        feedbackAudioUrl: body.feedbackAudioUrl,
        reviewerName: currentAdmin?.displayName || currentAdmin?.username || '运营审核员',
      });
      let wecomNotify = null;
      if (decision === 'reject') {
        const org = creator.orgId
          ? db.organizations.find((o) => o.id === creator.orgId) || null
          : null;
        wecomNotify = await notifyCreatorTaskRejectedWecom({
          creator,
          org,
          task,
          reason: task.reviewResult?.statusText || rawFeedback,
          db,
        });
        if (task.reviewResult) {
          task.reviewResult.wecomNotify = wecomNotify;
        }
      }
      saveDb();
      return sendJson(res, 200, {
        task,
        wecomNotify,
        microTasks: db.microTasks,
        creators: db.creators.map(enrichCreatorForAdmin),
        xhsPosts: db.xhsPosts,
        reviewLearningSampleCount: (db.reviewLearningSamples || []).length,
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/xhs-posts/ai-generate') {
      const body = await readBody(req);
      const creator = db.creators.find((c) => c.id === body.creatorId);
      if (!creator) return sendJson(res, 400, { error: '请选择目标博主' });
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const post = await generateAiDraftXhsPostFromApproved({
        creator,
        org,
        db,
        dateStr: String(body.dateStr || getTodayDateStr()).trim(),
        forceRegenerate: true,
        llmRewriteFn: db.llmConfig?.enabled ? maybeRewriteWithLlm : null,
      });
      saveDb();
      return sendJson(res, 200, { post, xhsPosts: db.xhsPosts });
    }

    if (req.method === 'POST' && pathname === '/api/admin/xhs-posts') {
      const body = await readBody(req);
      const creator = db.creators.find((c) => c.id === body.creatorId);
      if (!creator) return sendJson(res, 400, { error: '请选择目标博主' });
      const targetStatus = body.publishStatus || 'ready';
      const incomingTitle = String(body.title || '').trim();
      if (targetStatus === 'ready' && [...incomingTitle].length > 20) {
        return sendJson(res, 400, {
          error: `小红书标题上限为 20 字（当前 ${[...incomingTitle].length} 字），请精简后再确认下发`,
        });
      }
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const post = await createOrUpdateXhsPost({
        db,
        creator,
        org,
        payload: {
          ...body,
          title: incomingTitle || clampXhsTitle(`今日真实分享｜${creator.name}的日常`, 20),
        },
      });
      let wecomNotify = null;
      if (post.publishStatus === 'ready') {
        wecomNotify = await notifyCreatorNoteReadyWecom({ creator, org, post, db });
        post.wecomNotify = wecomNotify;
      }
      saveDb();
      return sendJson(res, 200, { post, wecomNotify, xhsPosts: db.xhsPosts });
    }

    const adminXhsPatchMatch = /^\/api\/admin\/xhs-posts\/([^/]+)$/.exec(pathname);
    if (req.method === 'PATCH' && adminXhsPatchMatch) {
      const post = (db.xhsPosts || []).find((p) => p.id === adminXhsPatchMatch[1]);
      if (!post) return sendJson(res, 404, { error: '未找到该小红书内容' });
      const creator = db.creators.find((c) => c.id === post.creatorId) || null;
      const org = creator?.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const body = await readBody(req);
      const now = getBeijingNow().label;

      const candidateTitle =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim()
          : String(post.title || '').trim();
      const targetStatus = body.publishStatus || post.publishStatus;
      if (targetStatus === 'ready' && [...candidateTitle].length > 20) {
        return sendJson(res, 400, {
          error: `小红书标题上限为 20 字（当前 ${[...candidateTitle].length} 字），请精简后再确认下发`,
        });
      }

      const prevStatus = post.publishStatus;
      if (typeof body.title === 'string' && body.title.trim()) post.title = body.title.trim();
      if (typeof body.body === 'string') post.body = body.body.trim();
      if (typeof body.postMode === 'string') {
        post.postMode = body.postMode === 'guided_write' ? 'guided_write' : 'ready_post';
      }
      if (typeof body.writingGuide === 'string') post.writingGuide = body.writingGuide.trim();
      if (typeof body.headlineNotice === 'string' && body.headlineNotice.trim()) {
        post.headlineNotice = body.headlineNotice.trim();
      }
      if (Array.isArray(body.tags)) {
        post.tags = body.tags.map((t) => (String(t).startsWith('#') ? String(t) : `#${t}`)).filter(Boolean);
      } else if (typeof body.tagsText === 'string') {
        const parsedTags = body.tagsText
          .split(/[\s,，]+/)
          .filter(Boolean)
          .map((t) => (t.startsWith('#') ? t : `#${t}`));
        if (parsedTags.length > 0) post.tags = parsedTags;
      }
      if (Array.isArray(body.imageUrls)) {
        const cleaned = body.imageUrls.map(String).filter(Boolean).slice(0, 6);
        post.imageUrls = cleaned;
        post.coverUrl = cleaned[0] || post.coverUrl || '';
      }
      if (body.rerenderCover && creator) {
        const firstLocal = post.imageUrls?.[0] ? resolveLocalUploadPath(post.imageUrls[0]) : null;
        const headline =
          String(body.coverHeadline || post.coverHeadline || '').trim() ||
          `${post.title.slice(0, 9)} / ${post.title.slice(9, 18) || '真实体验记录'}`;
        try {
          const poster = await renderServerPoster({
            taskId: post.id,
            photoFilePath: firstLocal,
            headline,
            subline: (post.tags?.[0] || creator.niche || '真实实测').replace(/^#/, ''),
            authorHandle: creator.xhsHandle,
            theme: 'rose',
          });
          post.coverUrl = poster.url;
          post.imageUrls = [poster.url, ...(post.imageUrls || []).slice(1)].slice(0, 6);
        } catch (err) {
          console.warn('[PATCH admin xhs-post rerenderCover skipped]', err?.message);
        }
      }
      let wecomNotify = null;
      if (body.publishStatus) {
        post.publishStatus = body.publishStatus;
        if (body.publishStatus === 'ready') {
          post.confirmedAt = now;
          if (creator && (prevStatus !== 'ready' || body.notifyWecom !== false)) {
            wecomNotify = await notifyCreatorNoteReadyWecom({ creator, org, post, db });
            post.wecomNotify = wecomNotify;
          }
        }
        if (body.publishStatus === 'monitored_published') {
          post.monitoredPublishedAt = now;
        }
      }
      if (typeof body.reviewNote === 'string' && body.reviewNote.trim()) {
        const noteText = body.reviewNote.trim();
        post.reviewNote = noteText;
        post.reviewedAt = now;
        if (creator) {
          creator.opsFeedbackNotes = Array.isArray(creator.opsFeedbackNotes)
            ? creator.opsFeedbackNotes
            : [];
          creator.opsFeedbackNotes.unshift({
            id: `fn-${Date.now()}`,
            dateStr: post.dateStr || getTodayDateStr(),
            postId: post.id,
            note: noteText,
            createdAt: now,
          });
          creator.opsFeedbackNotes = creator.opsFeedbackNotes.slice(0, 20);
        }
      }
      post.updatedAt = now;
      saveDb();
      return sendJson(res, 200, {
        post,
        wecomNotify,
        xhsPosts: db.xhsPosts,
        creators: db.creators.map(enrichCreatorForAdmin),
      });
    }

    // ============ WeCom Self-Built App + WeChat Plugin 1v1 APIs ============
    if (req.method === 'GET' && pathname === '/api/wecom/callback') {
      const msgSig = parsedUrl.searchParams.get('msg_signature') || '';
      const timestamp = parsedUrl.searchParams.get('timestamp') || '';
      const nonce = parsedUrl.searchParams.get('nonce') || '';
      const echostr = parsedUrl.searchParams.get('echostr') || '';
      const cfg = db.wecomAppConfig || createDefaultWecomAppConfig();

      if (!cfg.token || !cfg.encodingAESKey) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('WeCom callback token/encodingAESKey not configured');
        return;
      }

      if (!verifyWecomSignature(cfg.token, timestamp, nonce, echostr, msgSig)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Invalid msg_signature');
        return;
      }

      try {
        const { msg } = decryptWecomPayload(cfg.encodingAESKey, echostr, cfg.corpId || '');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(msg);
        return;
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Decrypt failed: ${err?.message}`);
        return;
      }
    }

    if (req.method === 'POST' && pathname === '/api/wecom/callback') {
      const msgSig = parsedUrl.searchParams.get('msg_signature') || '';
      const timestamp = parsedUrl.searchParams.get('timestamp') || '';
      const nonce = parsedUrl.searchParams.get('nonce') || '';
      const cfg = db.wecomAppConfig || createDefaultWecomAppConfig();
      const rawXml = await readRawText(req);
      const outer = parseWecomXml(rawXml);

      if (!outer.Encrypt || !verifyWecomSignature(cfg.token, timestamp, nonce, outer.Encrypt, msgSig)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Invalid signature');
        return;
      }

      let innerMsg;
      try {
        const { msg } = decryptWecomPayload(cfg.encodingAESKey, outer.Encrypt, cfg.corpId || '');
        innerMsg = parseWecomXml(msg);
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Decrypt error: ${err?.message}`);
        return;
      }

      // Respond immediately within 200ms to prevent WeCom 5s retry storms
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('success');

      setImmediate(async () => {
        try {
          const transport = {
            sendText: async (toUser, text) => {
              const r = await sendWecomAppText(db.wecomAppConfig, toUser, text);
              if (!r.ok) console.warn('[WeCom 1v1 sendText failed]', r.error);
            },
            sendImage: async (toUser, filePath) => {
              const r = await sendWecomAppImage(db.wecomAppConfig, toUser, filePath);
              if (!r.ok) console.warn('[WeCom 1v1 sendImage failed]', r.error);
            },
          };
          await handleWecom1v1Incoming({
            msg: innerMsg,
            db,
            saveDb,
            transport,
            maybeEnhanceWithLlm,
            maybeRewriteWithLlm,
          });
        } catch (err) {
          console.error('[WeCom 1v1 async handler error]', err);
        }
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/settings/wecom-app') {
      const body = await readBody(req);
      const prev = { ...createDefaultWecomAppConfig(), ...(db.wecomAppConfig || {}) };
      db.wecomAppConfig = {
        ...prev,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled,
        corpId: typeof body.corpId === 'string' ? body.corpId.trim() : prev.corpId,
        agentId:
          body.agentId !== undefined ? String(body.agentId).trim() : prev.agentId,
        secret:
          body.secret && body.secret !== '********' ? String(body.secret).trim() : prev.secret,
        token: typeof body.token === 'string' ? body.token.trim() : prev.token,
        encodingAESKey:
          typeof body.encodingAESKey === 'string'
            ? body.encodingAESKey.trim()
            : prev.encodingAESKey,
        dailyPushTime:
          typeof body.dailyPushTime === 'string' && body.dailyPushTime.trim()
            ? body.dailyPushTime.trim()
            : prev.dailyPushTime,
        pluginQrUrl:
          typeof body.pluginQrUrl === 'string' ? body.pluginQrUrl.trim() : prev.pluginQrUrl,
      };
      saveDb();
      return sendJson(res, 200, { wecomAppConfig: maskWecomAppConfig(db.wecomAppConfig) });
    }

    if (req.method === 'POST' && pathname === '/api/wecom/app/generate-keys') {
      const creds = generateWecomCredentials();
      db.wecomAppConfig = {
        ...createDefaultWecomAppConfig(),
        ...(db.wecomAppConfig || {}),
        token: creds.token,
        encodingAESKey: creds.encodingAESKey,
      };
      saveDb();
      return sendJson(res, 200, { wecomAppConfig: maskWecomAppConfig(db.wecomAppConfig) });
    }

    if (req.method === 'POST' && pathname === '/api/wecom/app/upload-qr') {
      const uploaded = await handleMultipartUpload(req, 'qrcodes');
      db.wecomAppConfig = {
        ...createDefaultWecomAppConfig(),
        ...(db.wecomAppConfig || {}),
        pluginQrUrl: uploaded.url,
      };
      saveDb();
      return sendJson(res, 200, {
        url: uploaded.url,
        wecomAppConfig: maskWecomAppConfig(db.wecomAppConfig),
      });
    }

    if (req.method === 'POST' && pathname === '/api/wecom/app/test-connection') {
      const result = await testWecomAppConnection(db.wecomAppConfig);
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/wecom/app/simulate') {
      const body = await readBody(req);
      let wecomUserId = String(body.wecomUserId || '').trim();
      if (!wecomUserId && body.creatorId) {
        const c = db.creators.find((x) => x.id === body.creatorId);
        if (c) {
          if (!c.wecomUserId) {
            c.wecomUserId = `sim_${c.id}`;
            db.wecomBindings = db.wecomBindings || {};
            db.wecomBindings[c.wecomUserId] = c.id;
            saveDb();
          }
          wecomUserId = c.wecomUserId;
        }
      }
      if (!wecomUserId) wecomUserId = 'linxiaoman';

      const replies = [];
      const alsoSendReal = Boolean(
        body.alsoSendRealWecom && db.wecomAppConfig?.corpId && db.wecomAppConfig?.secret
      );
      const transport = {
        sendText: async (toUser, text) => {
          replies.push({ type: 'text', content: text, time: nowLabel() });
          if (alsoSendReal) {
            await sendWecomAppText(db.wecomAppConfig, toUser, text);
          }
        },
        sendImage: async (toUser, filePath, publicUrl) => {
          replies.push({ type: 'image', imageUrl: publicUrl, time: nowLabel() });
          if (alsoSendReal && filePath) {
            await sendWecomAppImage(db.wecomAppConfig, toUser, filePath);
          }
        },
      };

      const simMsg = {
        FromUserName: wecomUserId,
        MsgType: body.msgType || 'text',
        Content: body.content || '',
        simulatedImageUrl: body.imageUrl || '',
        MsgId: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };

      const outcome = await handleWecom1v1Incoming({
        msg: simMsg,
        db,
        saveDb,
        transport,
        maybeEnhanceWithLlm,
        maybeRewriteWithLlm,
      });

      return sendJson(res, 200, {
        ok: true,
        wecomUserId,
        replies,
        creator: outcome.creator || null,
        task: outcome.task || null,
        creators: db.creators,
        tasks: db.tasks,
        organizations: db.organizations,
      });
    }

    const pushMemberMatch = /^\/api\/wecom\/app\/push-member\/([^/]+)$/.exec(pathname);
    if (req.method === 'POST' && pushMemberMatch) {
      const creator = db.creators.find((c) => c.id === pushMemberMatch[1]);
      if (!creator) return sendJson(res, 404, { error: '未找到该成员' });
      const result = await push1v1DailyTaskToCreator(creator, db, saveDb);
      return sendJson(res, 200, result);
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'Not found' });
    }

    // Serve built frontend static assets from ../dist
    if (req.method === 'GET' || req.method === 'HEAD') {
      const distDir = path.resolve(__dirname, '..', 'dist');
      const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.ico': 'image/x-icon',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
      };
      const safeRelPath = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = path.join(distDir, safeRelPath === '/' ? 'index.html' : safeRelPath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filePath).toLowerCase();
        const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);
        res.writeHead(200, {
          'Content-Type': mimeTypes[ext] || 'application/octet-stream',
          'Cache-Control': isAsset ? 'public, max-age=2592000, immutable' : 'no-cache',
        });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          fs.createReadStream(filePath).pipe(res);
        }
        return;
      }
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('[API Error]', err);
    return sendJson(res, 500, { error: err?.message || 'Internal Server Error' });
  }
});

const HOST = process.env.HOST || '127.0.0.1';
startWecomScheduler(() => db, saveDb);
startWecom1v1DailyScheduler(() => db, saveDb);

async function bootstrapDailyDualTrackData() {
  let anyMutated = false;
  for (const c of db.creators || []) {
    if (c.accountType === 'platform_ai') continue;
    const org = c.orgId ? db.organizations.find((o) => o.id === c.orgId) || null : null;
    const res = await ensureCreatorDailyData(c, org, db);
    if (res.mutated) anyMutated = true;
  }
  if (anyMutated) saveDb();
}

server.listen(PORT, HOST, () => {
  console.log(`[ShowMe API v8] running at http://${HOST}:${PORT} (DB: ${DB_PATH})`);
  bootstrapDailyDualTrackData().catch((err) =>
    console.warn('[bootstrapDailyDualTrackData] warning:', err?.message)
  );
});
