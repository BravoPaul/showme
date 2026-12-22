#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { loadDotEnv } from '../server/env.mjs';
import { createStore } from '../server/store.mjs';
import {
  collectOrgResetPlan,
  findOrganizationByQuery,
  resetOrganizationData,
} from '../server/services/orgResetService.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_REMOTE_URL = 'https://showme.datapartage.com';
const DEFAULT_DB_PATH = path.join(ROOT_DIR, 'server', 'data', 'db.json');

loadDotEnv(path.join(ROOT_DIR, '.env'));
loadDotEnv(path.join(ROOT_DIR, '.env.local'));

const DEFAULT_SESSION_PATH =
  process.env.SHOWME_CLI_SESSION_PATH || path.join(ROOT_DIR, '.showme-cli-session.json');

function printHelp() {
  console.log(`ShowMe 机构测试数据一键清空工具

用法:
  npm run reset-org -- [机构名称|机构码|机构ID] [选项]
  node scripts/reset-org.mjs [机构名称|机构码|机构ID] [选项]

说明:
  默认连接线上服务（${process.env.SHOWME_API_URL || DEFAULT_REMOTE_URL}），无需手动 SSH。
  执行时保留机构本身及其 Web 管理账号（org_manager），彻底清空该机构下全部博主账号、
  微信/企微绑定、任务、笔记、选题、商单、外部爆款池、审稿样本与评论洞察，
  并重置合约剩余积分池与企微推送状态。

选项:
  --url <baseUrl>       指定目标后端地址（也可设置 SHOWME_API_URL）
  --local               操作本地环境（优先连本机 API，未启动则直接操作本地 db.json）
  --db <path>           离线直接操作指定的 db.json 文件
  --list                列出全部机构与当前数据量后退出
  --dry-run             仅预览将被清空的数据，不做任何修改
  -y, --yes             跳过二次确认直接执行
  --user <username>     指定管理员账号（也可设置 SHOWME_ADMIN_USER）
  --pass <password>     指定管理员密码（也可设置 SHOWME_ADMIN_PASS）
  --session-file <path> 指定登录会话缓存文件（默认 .showme-cli-session.json）
  --no-session          不读取也不保存登录会话缓存
  --logout              清除已保存的管理员登录会话缓存后退出
  -h, --help            显示本帮助信息

示例:
  npm run reset-org                           # 交互式列出线上机构并选择清空
  npm run reset-org -- 亚优                    # 按简称匹配清空杭州亚优测试数据
  npm run reset-org -- yayou-2026 --dry-run   # 仅预览清空清单
  npm run reset-org -- --list                 # 查看线上全部机构数据概况
  npm run reset-org -- --local 山野肌研所 -y   # 清空本地测试数据并跳过确认
  npm run reset-org -- --logout               # 退出并清除本机登录态缓存
`);
}

function normalizeBaseUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function parseArgs(argv) {
  const opts = {
    url: '',
    local: false,
    db: '',
    list: false,
    dryRun: false,
    yes: false,
    user: '',
    pass: '',
    sessionFile: '',
    noSession: false,
    logout: false,
    help: false,
    positionals: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-y' || arg === '--yes') {
      opts.yes = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--list') {
      opts.list = true;
    } else if (arg === '--local') {
      opts.local = true;
    } else if (arg === '--no-session') {
      opts.noSession = true;
    } else if (arg === '--logout') {
      opts.logout = true;
    } else if (arg === '--url' || arg.startsWith('--url=')) {
      opts.url = arg === '--url' ? argv[++i] ?? '' : arg.slice(6);
      if (!opts.url) throw new Error('--url 缺少参数值');
    } else if (arg === '--db' || arg.startsWith('--db=')) {
      opts.db = arg === '--db' ? argv[++i] ?? '' : arg.slice(5);
      if (!opts.db) throw new Error('--db 缺少参数值');
    } else if (arg === '--user' || arg.startsWith('--user=')) {
      opts.user = arg === '--user' ? argv[++i] ?? '' : arg.slice(7);
      if (!opts.user) throw new Error('--user 缺少参数值');
    } else if (arg === '--pass' || arg.startsWith('--pass=')) {
      opts.pass = arg === '--pass' ? argv[++i] ?? '' : arg.slice(7);
      if (opts.pass === undefined) throw new Error('--pass 缺少参数值');
    } else if (arg === '--session-file' || arg.startsWith('--session-file=')) {
      opts.sessionFile = arg === '--session-file' ? argv[++i] ?? '' : arg.slice(15);
      if (!opts.sessionFile) throw new Error('--session-file 缺少参数值');
    } else if (arg.startsWith('-')) {
      throw new Error(`未知选项：${arg}（运行 --help 查看可用参数）`);
    } else {
      opts.positionals.push(arg);
    }
  }

  if (opts.db && opts.url) {
    throw new Error('--db 与 --url 不能同时使用');
  }
  if (opts.db && opts.local) {
    throw new Error('--db 与 --local 不能同时使用');
  }
  opts.orgQuery = opts.positionals.join(' ').trim();
  return opts;
}

class PromptReader {
  constructor() {
    this.isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY);
    this.lineBuffer = [];
    this.waiters = [];
    this.closed = false;
    this.rl = null;
  }

  ensurePipeReader() {
    if (this.rl) return;
    this.rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    this.rl.on('line', (line) => {
      if (this.waiters.length > 0) {
        const resolve = this.waiters.shift();
        resolve(line);
      } else {
        this.lineBuffer.push(line);
      }
    });
    this.rl.on('close', () => {
      this.closed = true;
      while (this.waiters.length > 0) {
        const resolve = this.waiters.shift();
        resolve('');
      }
    });
  }

  async ask(question) {
    if (this.isTTY) {
      return new Promise((resolve) => {
        const rl = readline.createInterface({
          input: process.stdin,
          output: process.stdout,
        });
        rl.question(question, (answer) => {
          rl.close();
          resolve(String(answer || '').trim());
        });
      });
    }
    this.ensurePipeReader();
    process.stdout.write(question);
    if (this.lineBuffer.length > 0) {
      return String(this.lineBuffer.shift() || '').trim();
    }
    if (this.closed) return '';
    return new Promise((resolve) => {
      this.waiters.push((line) => resolve(String(line || '').trim()));
    });
  }

  async askPassword(question) {
    if (!this.isTTY) {
      return this.ask(question);
    }
    return new Promise((resolve, reject) => {
      const stdin = process.stdin;
      const stdout = process.stdout;
      let buf = '';
      stdout.write(question);
      const prevRaw = stdin.isRaw;
      stdin.setRawMode(true);
      stdin.resume();

      const cleanup = () => {
        stdin.removeListener('data', onData);
        try {
          stdin.setRawMode(Boolean(prevRaw));
        } catch {
          // ignore
        }
        stdin.pause();
      };

      const onData = (chunk) => {
        const str = chunk.toString('utf8');
        for (const ch of str) {
          if (ch === '\r' || ch === '\n') {
            stdout.write('\n');
            cleanup();
            resolve(buf);
            return;
          }
          if (ch === '\u0003') {
            stdout.write('\n');
            cleanup();
            reject(new Error('已取消输入'));
            return;
          }
          if (ch === '\u007f' || ch === '\b') {
            if (buf.length > 0) {
              buf = buf.slice(0, -1);
              stdout.write('\b \b');
            }
          } else if (ch >= ' ' || ch === '\t') {
            buf += ch;
            stdout.write('*');
          }
        }
      };

      stdin.on('data', onData);
    });
  }

  close() {
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
  }
}

function readSessions(sessionPath) {
  try {
    if (!fs.existsSync(sessionPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeSessions(sessionPath, sessions) {
  const dir = path.dirname(sessionPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${sessionPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(sessions, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, sessionPath);
  try {
    fs.chmodSync(sessionPath, 0o600);
  } catch {
    // ignore chmod error on non-posix fs
  }
}

function clearSession(sessionPath, baseUrl = '') {
  if (!fs.existsSync(sessionPath)) {
    console.log('当前没有已保存的登录会话缓存。');
    return;
  }
  if (!baseUrl) {
    fs.unlinkSync(sessionPath);
    console.log(`已清除登录会话缓存：${sessionPath}`);
    return;
  }
  const sessions = readSessions(sessionPath);
  if (sessions[baseUrl]) {
    delete sessions[baseUrl];
    if (Object.keys(sessions).length === 0) {
      fs.unlinkSync(sessionPath);
    } else {
      writeSessions(sessionPath, sessions);
    }
    console.log(`已清除 ${baseUrl} 的登录会话缓存。`);
  } else {
    console.log(`未找到 ${baseUrl} 的登录会话缓存。`);
  }
}

async function apiFetch(baseUrl, urlPath, { method = 'GET', token = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let resp;
  try {
    resp = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new Error(`无法连接服务 ${baseUrl}${urlPath}：${err?.message || '网络异常'}`);
  }
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: resp.status, ok: resp.ok, json, text };
}

async function probeLocalHealth(port) {
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const resp = await fetch(`${baseUrl}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!resp.ok) return null;
    const json = await resp.json().catch(() => null);
    if (json?.ok) return baseUrl;
  } catch {
    return null;
  }
  return null;
}

async function ensureSuperAdminToken({ baseUrl, opts, sessionPath, prompter }) {
  const explicitUser = opts.user || process.env.SHOWME_ADMIN_USER || '';
  const explicitPass = opts.pass || process.env.SHOWME_ADMIN_PASS || '';
  const canUseSession = !opts.noSession;
  const sessions = canUseSession ? readSessions(sessionPath) : {};
  const cached = canUseSession ? sessions[baseUrl] : null;

  const shouldTryCached =
    Boolean(cached?.token) &&
    !explicitPass &&
    (!explicitUser ||
      String(cached.username || '').toLowerCase() === explicitUser.trim().toLowerCase());

  if (shouldTryCached) {
    const check = await apiFetch(baseUrl, '/api/auth/admin-me', { token: cached.token });
    if (check.ok && check.json?.adminUser) {
      if (check.json.adminUser.role !== 'super_admin') {
        throw new Error(
          `当前缓存账号「${check.json.adminUser.username}」角色为 ${check.json.adminUser.role}，需要主管理员（super_admin）权限`
        );
      }
      return { token: cached.token, adminUser: check.json.adminUser };
    }
    delete sessions[baseUrl];
  }

  let username = explicitUser.trim();
  if (!username) {
    const input = await prompter.ask('管理员账号 [admin]: ');
    username = input || 'admin';
  }
  let password = explicitPass;
  if (!password) {
    password = await prompter.askPassword(`管理员密码 (${username}): `);
  }
  if (!password) {
    throw new Error('密码不能为空');
  }

  const loginRes = await apiFetch(baseUrl, '/api/auth/admin-login', {
    method: 'POST',
    body: { username, password },
  });
  if (!loginRes.ok || !loginRes.json?.token) {
    throw new Error(loginRes.json?.error || `管理员登录失败 (HTTP ${loginRes.status})`);
  }
  const adminUser = loginRes.json.adminUser;
  if (adminUser?.role !== 'super_admin') {
    throw new Error(
      `账号「${adminUser?.username || username}」角色为 ${adminUser?.role || 'unknown'}，仅主管理员（super_admin）可清空机构测试数据`
    );
  }

  if (canUseSession) {
    sessions[baseUrl] = {
      token: loginRes.json.token,
      username: adminUser.username,
      displayName: adminUser.displayName || adminUser.username,
      savedAt: new Date().toISOString(),
    };
    writeSessions(sessionPath, sessions);
  }

  return { token: loginRes.json.token, adminUser };
}

function formatOrgList(dbLike, envLabel) {
  const orgs = Array.isArray(dbLike.organizations) ? dbLike.organizations : [];
  console.log(`\n当前环境：${envLabel}`);
  if (orgs.length === 0) {
    console.log('（暂无任何机构）');
    return orgs;
  }
  console.log(`共 ${orgs.length} 个机构：\n`);
  orgs.forEach((org, idx) => {
    const counts = collectOrgResetPlan(dbLike, org).summary.counts;
    const typeTag = org.orgType === 'mcn' ? '[MCN]' : '[KOS]';
    const invite = org.inviteToken ? `机构码: ${org.inviteToken}` : '无机构码';
    console.log(
      `  ${idx + 1}. ${org.orgName} ${typeTag}  ${invite}  (博主 ${counts.creators} · 微任务 ${counts.microTasks} · 笔记 ${counts.xhsPosts} · 选题 ${counts.contentTopics} · 商单 ${counts.adCampaigns})`
    );
  });
  console.log('');
  return orgs;
}

function formatOnboardingStatus(status) {
  const map = {
    active: '已激活',
    pending_plan: '待出规划',
    plan_sent: '待确认规划',
    revision_requested: '待修改规划',
    pending_org_approval: '待审批',
    org_removed_decision: '已移出待选',
  };
  return map[status] || status || '已激活';
}

function formatAdmissionStatus(status) {
  if (status === 'pending_approval') return '待准入';
  if (status === 'removed') return '已移出';
  return '已准入';
}

function printSummary(summary, envLabel, execMode) {
  const { org, keptAdminUsers, creators, counts } = summary;
  console.log('\n========================================');
  console.log(`目标环境：${envLabel}`);
  console.log(
    `目标机构：${org.orgName}（ID: ${org.id}${org.inviteToken ? ` · 机构码: ${org.inviteToken}` : ''} · ${org.orgType === 'mcn' ? 'MCN' : 'KOS'}）`
  );
  if (execMode === 'legacy_fallback') {
    console.log(
      '执行模式：兼容模式（线上尚未部署 /reset-data 接口，将逐条调用删除博主与选题接口）'
    );
  } else if (execMode === 'offline_db') {
    console.log('执行模式：本地离线 db.json 直清（自动先做 .bak 备份）');
  } else {
    console.log('执行模式：服务端 /reset-data 原子清空（自动先做 .bak 备份）');
  }

  console.log('\n[保留不动]');
  console.log(`  - 机构本身与品牌/合规/模式配置（${org.orgName}）`);
  if (keptAdminUsers.length > 0) {
    const adminText = keptAdminUsers
      .map((u) => `${u.username}（${u.displayName}）`)
      .join('、');
    console.log(`  - 该机构 Web 管理账号：${adminText}`);
  } else {
    console.log('  - 该机构 Web 管理账号：无专属绑定账号');
  }

  console.log('\n[将被清空]');
  if (creators.length > 0) {
    console.log(`  - 博主账号（${creators.length} 人）：`);
    for (const c of creators) {
      const flags = [];
      flags.push(formatOnboardingStatus(c.onboardingStatus));
      if (c.orgAdmissionStatus !== 'approved') {
        flags.push(formatAdmissionStatus(c.orgAdmissionStatus));
      }
      if (c.mpBound) flags.push('已绑微信');
      if (c.wecomBound) flags.push('已绑企微');
      if (c.matchedByRemovedNotice) flags.push('曾被移出待清');
      console.log(`      • ${c.name}${c.loginAccount ? ` (@${c.loginAccount})` : ''} [${flags.join(' · ')}]`);
    }
  } else {
    console.log('  - 博主账号：0 人');
  }
  if (execMode === 'legacy_fallback') {
    const mpBoundCreators = creators.filter((c) => c.mpBound).length;
    const wecomBoundCreators = creators.filter((c) => c.wecomBound).length;
    console.log(
      `  - 绑定记录：随博主删除由服务端同步解绑（已绑微信 ${mpBoundCreators} 人 · 已绑企微 ${wecomBoundCreators} 人）`
    );
  } else {
    console.log(
      `  - 绑定记录：微信小程序 ${counts.mpBindings} 条 · 企业微信 ${counts.wecomBindings} 条`
    );
  }
  console.log(
    `  - 业务数据：微任务 ${counts.microTasks} · 笔记 ${counts.xhsPosts} · 旧版任务 ${counts.tasks} · 选题 ${counts.contentTopics}`
  );
  console.log(
    `  - 运营记录：商单 ${counts.adCampaigns} · 外部爆款池 ${counts.externalViralPool} · 审稿样本 ${counts.reviewLearningSamples} · 评论洞察 ${counts.commentInsights}`
  );
  if (summary.willResetContractStats) {
    console.log('  - 合约统计：remainingTokenPool 恢复为 monthlyTokenPool，monthlyGmvEstimate 清零');
  }
  if (summary.willResetWecomPushState) {
    console.log('  - 企微推送记录：清空最近推送日期与预览文本（保留 Webhook 与开关配置）');
  }
  console.log('========================================\n');
}

function resolveOrgFromInput(organizations, input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return { status: 'empty', org: null, matches: [] };
  if (/^\d+$/.test(trimmed)) {
    const idx = Number(trimmed);
    if (idx >= 1 && idx <= organizations.length) {
      return { status: 'matched', org: organizations[idx - 1], matches: [organizations[idx - 1]] };
    }
  }
  return findOrganizationByQuery(organizations, trimmed);
}

async function selectOrganization(organizations, initialQuery, prompter) {
  if (initialQuery) {
    const res = findOrganizationByQuery(organizations, initialQuery);
    if (res.status === 'matched') return res.org;
    if (res.status === 'ambiguous') {
      const names = res.matches.map((o) => `  - ${o.orgName} (ID: ${o.id})`).join('\n');
      throw new Error(`关键词「${initialQuery}」匹配到多个机构，请输入更精确的名称：\n${names}`);
    }
    const available = organizations.map((o) => o.orgName).join('、') || '无';
    throw new Error(`未找到机构「${initialQuery}」。当前可用机构：${available}`);
  }

  while (true) {
    const input = await prompter.ask('请输入要清空的机构名称（或序号 / 机构码，直接回车取消）: ');
    if (!input) return null;
    const res = resolveOrgFromInput(organizations, input);
    if (res.status === 'matched') return res.org;
    if (!prompter.isTTY) {
      if (res.status === 'ambiguous') {
        const names = res.matches.map((o) => o.orgName).join('、');
        throw new Error(`关键词「${input}」匹配到多个机构：${names}`);
      }
      throw new Error(`未找到机构「${input}」`);
    }
    if (res.status === 'ambiguous') {
      console.log(`匹配到多个机构，请输得更精确：${res.matches.map((o) => o.orgName).join('、')}`);
    } else {
      console.log(`未找到机构「${input}」，请重新输入。`);
    }
  }
}

function isConfirmed(answer, orgName) {
  const clean = String(answer || '').trim();
  if (!clean) return false;
  return ['y', 'yes'].includes(clean.toLowerCase()) || clean === orgName;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const sessionPath = opts.sessionFile ? path.resolve(opts.sessionFile) : DEFAULT_SESSION_PATH;

  if (opts.logout) {
    let targetUrl = '';
    if (opts.url) {
      targetUrl = normalizeBaseUrl(opts.url);
    } else if (opts.local) {
      const port = Number(process.env.API_PORT || process.env.PORT || 3001);
      targetUrl = `http://127.0.0.1:${port}`;
    }
    clearSession(sessionPath, targetUrl);
    return;
  }

  const prompter = new PromptReader();
  try {
    let mode = 'http';
    let baseUrl = '';
    let dbPath = '';

    if (opts.db) {
      mode = 'offline_db';
      dbPath = path.resolve(opts.db);
    } else if (opts.local) {
      const port = Number(process.env.API_PORT || process.env.PORT || 3001);
      const localUrl = await probeLocalHealth(port);
      if (localUrl) {
        mode = 'http';
        baseUrl = localUrl;
      } else {
        mode = 'offline_db';
        dbPath = DEFAULT_DB_PATH;
      }
    } else {
      mode = 'http';
      baseUrl = normalizeBaseUrl(opts.url || process.env.SHOWME_API_URL || DEFAULT_REMOTE_URL);
    }

    if (mode === 'offline_db') {
      if (!fs.existsSync(dbPath)) {
        throw new Error(`未找到数据库文件：${dbPath}`);
      }
      const store = createStore(dbPath);
      const db = store.load();
      const envLabel = `本地文件 ${dbPath}`;
      const orgs = formatOrgList(db, envLabel);
      if (opts.list) return;
      if (orgs.length === 0) return;

      const selectedOrg = await selectOrganization(orgs, opts.orgQuery, prompter);
      if (!selectedOrg) {
        console.log('已取消，未做任何修改。');
        return;
      }

      const preview = resetOrganizationData(db, selectedOrg, { dryRun: true });
      printSummary(preview.summary, envLabel, 'offline_db');

      if (opts.dryRun) {
        console.log('（预览模式 --dry-run，未做任何修改）');
        return;
      }

      if (!opts.yes) {
        const answer = await prompter.ask(
          `确认永久清空「${selectedOrg.orgName}」下的全部测试数据？[y/N]: `
        );
        if (!isConfirmed(answer, selectedOrg.orgName)) {
          console.log('已取消，未做任何修改。');
          return;
        }
      }

      const backupFile = store.createBackup(`pre-reset-${selectedOrg.id}`);
      const done = resetOrganizationData(db, selectedOrg, { dryRun: false });
      store.save();

      console.log(`已清空机构「${selectedOrg.orgName}」的全部测试数据。`);
      if (backupFile) console.log(`备份文件：${backupFile}`);
      console.log(
        `共删除：博主 ${done.summary.counts.creators} · 微信绑定 ${done.summary.counts.mpBindings} · 企微绑定 ${done.summary.counts.wecomBindings} · 微任务 ${done.summary.counts.microTasks} · 笔记 ${done.summary.counts.xhsPosts} · 选题 ${done.summary.counts.contentTopics} · 商单 ${done.summary.counts.adCampaigns} · 爆款池 ${done.summary.counts.externalViralPool} · 审稿样本 ${done.summary.counts.reviewLearningSamples} · 评论洞察 ${done.summary.counts.commentInsights}`
      );
      console.log('博主手机端重新打开小程序即回到全新未绑定状态。');
      return;
    }

    // HTTP mode
    const envLabel = baseUrl;
    const { token } = await ensureSuperAdminToken({ baseUrl, opts, sessionPath, prompter });
    const bootRes = await apiFetch(baseUrl, '/api/bootstrap', { token });
    if (!bootRes.ok || !bootRes.json) {
      throw new Error(bootRes.json?.error || `获取机构列表失败 (HTTP ${bootRes.status})`);
    }
    const bootstrapData = bootRes.json;
    const orgs = formatOrgList(bootstrapData, envLabel);
    if (opts.list) return;
    if (orgs.length === 0) return;

    const selectedOrg = await selectOrganization(orgs, opts.orgQuery, prompter);
    if (!selectedOrg) {
      console.log('已取消，未做任何修改。');
      return;
    }

    const dryRes = await apiFetch(
      baseUrl,
      `/api/admin/organizations/${encodeURIComponent(selectedOrg.id)}/reset-data`,
      {
        method: 'POST',
        token,
        body: { dryRun: true },
      }
    );

    let execMode = 'server_api';
    let summary = null;
    let legacyPlan = null;

    if (dryRes.ok && dryRes.json?.summary) {
      summary = dryRes.json.summary;
    } else if (dryRes.status === 404) {
      execMode = 'legacy_fallback';
      legacyPlan = collectOrgResetPlan(bootstrapData, selectedOrg);
      summary = legacyPlan.summary;
    } else {
      throw new Error(dryRes.json?.error || `预览清空失败 (HTTP ${dryRes.status})`);
    }

    printSummary(summary, envLabel, execMode);

    if (opts.dryRun) {
      console.log('（预览模式 --dry-run，未做任何修改）');
      return;
    }

    if (!opts.yes) {
      const answer = await prompter.ask(
        `确认永久清空「${selectedOrg.orgName}」下的全部测试数据？[y/N]: `
      );
      if (!isConfirmed(answer, selectedOrg.orgName)) {
        console.log('已取消，未做任何修改。');
        return;
      }
    }

    if (execMode === 'server_api') {
      const runRes = await apiFetch(
        baseUrl,
        `/api/admin/organizations/${encodeURIComponent(selectedOrg.id)}/reset-data`,
        {
          method: 'POST',
          token,
          body: { dryRun: false },
        }
      );
      if (!runRes.ok || !runRes.json?.ok) {
        throw new Error(runRes.json?.error || `执行清空失败 (HTTP ${runRes.status})`);
      }
      const c = runRes.json.summary?.counts || summary.counts;
      console.log(`已清空机构「${selectedOrg.orgName}」的全部测试数据。`);
      if (runRes.json.backupFile) console.log(`服务端备份文件：${runRes.json.backupFile}`);
      console.log(
        `共删除：博主 ${c.creators} · 微信绑定 ${c.mpBindings} · 企微绑定 ${c.wecomBindings} · 微任务 ${c.microTasks} · 笔记 ${c.xhsPosts} · 旧版任务 ${c.tasks} · 选题 ${c.contentTopics} · 商单 ${c.adCampaigns} · 爆款池 ${c.externalViralPool} · 审稿样本 ${c.reviewLearningSamples} · 评论洞察 ${c.commentInsights}`
      );
      console.log('博主手机端重新打开小程序即回到全新未绑定状态。');
      return;
    }

    // legacy_fallback
    let deletedCreators = 0;
    let deletedTopics = 0;
    const errors = [];

    for (const creator of summary.creators) {
      const delRes = await apiFetch(
        baseUrl,
        `/api/admin/creators/${encodeURIComponent(creator.id)}`,
        { method: 'DELETE', token }
      );
      if (delRes.ok) {
        deletedCreators += 1;
      } else {
        errors.push(`删除博主「${creator.name}」(${creator.id}) 失败：${delRes.json?.error || `HTTP ${delRes.status}`}`);
      }
    }

    for (const topicId of legacyPlan.topicIds) {
      const delRes = await apiFetch(
        baseUrl,
        `/api/admin/topics/${encodeURIComponent(topicId)}`,
        { method: 'DELETE', token }
      );
      if (delRes.ok) {
        deletedTopics += 1;
      } else {
        errors.push(`删除选题 (${topicId}) 失败：${delRes.json?.error || `HTTP ${delRes.status}`}`);
      }
    }

    console.log(
      `[兼容模式] 已清空机构「${selectedOrg.orgName}」：删除博主 ${deletedCreators}/${summary.creators.length} 人（含其微信/企微绑定、微任务、笔记与旧任务），删除选题 ${deletedTopics}/${legacyPlan.topicIds.length} 条。`
    );

    const remainingExtras = [];
    if (summary.counts.adCampaigns > 0) remainingExtras.push(`商单 ${summary.counts.adCampaigns} 条`);
    if (summary.counts.externalViralPool > 0) {
      remainingExtras.push(`外部爆款池 ${summary.counts.externalViralPool} 条`);
    }
    if (summary.counts.commentInsights > 0) {
      remainingExtras.push(`评论洞察 ${summary.counts.commentInsights} 条`);
    }
    if (summary.counts.reviewLearningSamples > 0) {
      remainingExtras.push(`审稿样本 ${summary.counts.reviewLearningSamples} 条`);
    }
    if (remainingExtras.length > 0) {
      console.log(
        `提示：以下记录需部署最新版后端接口（/reset-data）后方可一并清理：${remainingExtras.join('、')}。`
      );
    }

    if (errors.length > 0) {
      console.error('\n部分条目删除失败：');
      for (const e of errors) console.error(`  - ${e}`);
      process.exitCode = 1;
      return;
    }

    console.log('博主手机端重新打开小程序即回到全新未绑定状态。');
  } finally {
    prompter.close();
  }
}

main().catch((err) => {
  console.error(`\n[reset-org] ${err?.message || err}`);
  process.exit(1);
});
