import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { sendWecomAppText } from '../wecomAppClient.mjs';

const BEIJING_OFFSET_MS = 8 * 3600 * 1000;
const DEFAULT_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const RESTART_WINDOW_MS = 30 * 60 * 1000;
const RESTART_SPIKE_THRESHOLD = 3;
const SCOUT_STALE_MS = 45 * 60 * 1000;
const NOTE_MONITOR_STALE_MS = 4.5 * 60 * 60 * 1000;

export function formatShanghaiTime(ms = Date.now()) {
  const bj = new Date(ms + BEIJING_OFFSET_MS);
  const p = (n) => String(n).padStart(2, '0');
  return `${bj.getUTCFullYear()}-${p(bj.getUTCMonth() + 1)}-${p(bj.getUTCDate())} ${p(bj.getUTCHours())}:${p(bj.getUTCMinutes())}:${p(bj.getUTCSeconds())}`;
}

export function getShanghaiDateAndMinutes(ms = Date.now()) {
  const bj = new Date(ms + BEIJING_OFFSET_MS);
  const p = (n) => String(n).padStart(2, '0');
  return {
    dateStr: `${bj.getUTCFullYear()}-${p(bj.getUTCMonth() + 1)}-${p(bj.getUTCDate())}`,
    mins: bj.getUTCHours() * 60 + bj.getUTCMinutes(),
  };
}

function isScoutYieldWindow(ms = Date.now()) {
  const { mins } = getShanghaiDateAndMinutes(ms);
  // 06:55 (415) <= t <= 07:55 (475)
  return mins >= 415 && mins <= 475;
}

function readJsonSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function parseEnvFile(envPath) {
  const out = {};
  if (!envPath || !fs.existsSync(envPath)) return out;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const line = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trim();
    }
    out[key] = val;
  }
  return out;
}

export function loadWatchdogConfig(envPath = process.env.WATCHDOG_ENV_PATH || '/root/apps/showme/.watchdog.env') {
  const fileVars = parseEnvFile(envPath);
  const pick = (k, def = '') => {
    if (process.env[k] !== undefined && process.env[k] !== '') return String(process.env[k]).trim();
    if (fileVars[k] !== undefined && fileVars[k] !== '') return String(fileVars[k]).trim();
    return def;
  };
  const showmeRoot = pick('SHOWME_ROOT', '/root/apps/showme');
  const fuxiRoot = pick('FUXI_ROOT', '/root/apps/fuxi');
  return {
    envPath,
    showmeRoot,
    fuxiRoot,
    externalFuxiOutboxDir: pick('EXTERNAL_FUXI_OUTBOX_DIR', '/root/apps/external-results/fuxi/outbox'),
    showmeLocalHealthUrl: pick('SHOWME_LOCAL_HEALTH_URL', 'http://127.0.0.1:5201/api/health'),
    showmePublicHealthUrl: pick('SHOWME_PUBLIC_HEALTH_URL', 'https://showme.datapartage.com/api/health'),
    statePath: pick('WATCHDOG_STATE_PATH', path.join(showmeRoot, 'server', 'data', 'ops-watchdog-state.json')),
    cooldownMs: Math.max(60_000, Number(pick('WATCHDOG_COOLDOWN_MS', String(DEFAULT_COOLDOWN_MS))) || DEFAULT_COOLDOWN_MS),
    diskWarnPct: Number(pick('WATCHDOG_DISK_WARN_PCT', '85')) || 85,
    diskCritPct: Number(pick('WATCHDOG_DISK_CRIT_PCT', '92')) || 92,
    pm2Bin: pick('PM2_BIN', ''),
    wecomAppToUser: pick('WECOM_APP_TOUSER', ''),
    wecomWebhookUrl: pick('WECOM_WEBHOOK_URL', ''),
    emailProvider: pick('EMAIL_PROVIDER', 'auto').toLowerCase(),
    alertEmailTo: pick('ALERT_EMAIL_TO', '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    alertEmailFrom: pick('ALERT_EMAIL_FROM', ''),
    resendApiKey: pick('RESEND_API_KEY', ''),
    sendgridApiKey: pick('SENDGRID_API_KEY', ''),
    smtpHost: pick('SMTP_HOST', ''),
    smtpPort: Number(pick('SMTP_PORT', '465')) || 465,
    smtpSecure: pick('SMTP_SECURE', '1') !== '0',
    smtpUser: pick('SMTP_USER', ''),
    smtpPass: pick('SMTP_PASS', ''),
  };
}

export function resolveEmailProvider(config) {
  const hasTo = Array.isArray(config.alertEmailTo) && config.alertEmailTo.length > 0;
  if (!hasTo) return { provider: 'none', reason: 'missing_ALERT_EMAIL_TO' };
  const p = String(config.emailProvider || 'auto').toLowerCase();
  if (p === 'resend' || (p === 'auto' && config.resendApiKey)) {
    if (!config.resendApiKey) return { provider: 'none', reason: 'missing_RESEND_API_KEY' };
    return { provider: 'resend', from: config.alertEmailFrom || 'onboarding@resend.dev' };
  }
  if (p === 'sendgrid' || (p === 'auto' && config.sendgridApiKey)) {
    if (!config.sendgridApiKey) return { provider: 'none', reason: 'missing_SENDGRID_API_KEY' };
    if (!config.alertEmailFrom) return { provider: 'none', reason: 'missing_ALERT_EMAIL_FROM' };
    return { provider: 'sendgrid', from: config.alertEmailFrom };
  }
  if (p === 'smtp' || (p === 'auto' && config.smtpHost && config.smtpUser && config.smtpPass)) {
    if (!config.smtpHost || !config.smtpUser || !config.smtpPass) {
      return { provider: 'none', reason: 'missing_SMTP_credentials' };
    }
    return { provider: 'smtp', from: config.alertEmailFrom || config.smtpUser };
  }
  return { provider: 'none', reason: 'no_email_credentials' };
}

function readShowMeWecomAppConfig(showmeRoot) {
  if (!showmeRoot) return null;
  const db = readJsonSafe(path.join(showmeRoot, 'server', 'data', 'db.json'));
  const cfg = db?.wecomAppConfig;
  if (!cfg || !cfg.corpId || !cfg.agentId || !cfg.secret) return null;
  return cfg;
}

export function summarizeConfiguredChannels(config) {
  const email = resolveEmailProvider(config);
  const hasAppCfg = Boolean(readShowMeWecomAppConfig(config.showmeRoot));
  return {
    wecomAppReady: Boolean(config.wecomAppToUser && hasAppCfg),
    wecomAppToUser: config.wecomAppToUser || '',
    wecomWebhook: Boolean(config.wecomWebhookUrl),
    emailProvider: email.provider,
    emailReady: email.provider !== 'none',
    emailRecipientCount: (config.alertEmailTo || []).length,
    ...(email.reason ? { emailNote: email.reason } : {}),
  };
}

export function loadWatchdogState(statePath) {
  const parsed = readJsonSafe(statePath);
  if (!parsed || typeof parsed !== 'object') {
    return {
      schemaVersion: '1.0',
      updatedAt: null,
      checks: {},
      pm2Restarts: {},
    };
  }
  return {
    schemaVersion: '1.0',
    updatedAt: parsed.updatedAt || null,
    checks: parsed.checks && typeof parsed.checks === 'object' ? parsed.checks : {},
    pm2Restarts: parsed.pm2Restarts && typeof parsed.pm2Restarts === 'object' ? parsed.pm2Restarts : {},
  };
}

function defaultExecPm2(pm2Bin) {
  const candidates = [
    pm2Bin,
    '/usr/local/bin/pm2',
    '/usr/bin/pm2',
    'pm2',
  ].filter(Boolean);
  let lastErr = null;
  for (const bin of candidates) {
    if (bin.startsWith('/') && !fs.existsSync(bin)) continue;
    try {
      const out = execFileSync(bin, ['jlist'], {
        encoding: 'utf8',
        timeout: 12_000,
        env: { ...process.env, PATH: `/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}` },
      });
      return JSON.parse(out);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('pm2 jlist unavailable');
}

function defaultExecDf() {
  return execFileSync('df', ['-P', '/'], { encoding: 'utf8', timeout: 5_000 });
}

function parseDfRootPct(output) {
  const lines = String(output || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(1)) {
    const parts = line.split(/\s+/);
    const pctStr = parts.find((p) => /^\d+%$/.test(p));
    if (pctStr) return Number(pctStr.slice(0, -1));
  }
  return null;
}

function evaluateRestartSpike(name, currentRestarts, prevState, nowMs) {
  const map = prevState.pm2Restarts || {};
  const hist = Array.isArray(map[name]) ? map[name] : [];
  const nextHist = [...hist.filter((h) => nowMs - h.at <= RESTART_WINDOW_MS), { at: nowMs, count: currentRestarts }];
  map[name] = nextHist;
  prevState.pm2Restarts = map;
  const minPrev = Math.min(...nextHist.map((h) => h.count));
  return currentRestarts - minPrev;
}

async function fetchHealthWithRetry(fetchFn, url, timeoutMs, skipRetryDelay = false) {
  let lastErr = '';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const resp = await fetchFn(url, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!resp.ok) {
        lastErr = `HTTP ${resp.status}`;
      } else {
        const json = await resp.json().catch(() => null);
        if (json && json.ok === true) {
          return { ok: true };
        }
        lastErr = '响应缺少 ok:true';
      }
    } catch (err) {
      lastErr = err?.message || 'network_error';
    }
    if (attempt === 0 && !skipRetryDelay) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return { ok: false, error: lastErr || 'health_check_failed' };
}

export async function runAllHealthChecks({
  config,
  prevState = { checks: {}, pm2Restarts: {} },
  execPm2 = () => defaultExecPm2(config.pm2Bin),
  execDf = defaultExecDf,
  fetchFn = fetch,
  nowMs = Date.now(),
  skipRetryDelay = false,
}) {
  const checks = [];
  const { dateStr: todayStr, mins: bjMins } = getShanghaiDateAndMinutes(nowMs);
  const statePath = path.join(config.fuxiRoot, '.secrets', 'huitun-storage-state.json');
  const authAlertPath = path.join(config.fuxiRoot, 'data', 'harvester', 'auth-alert.json');
  const lastRunPath = path.join(config.fuxiRoot, 'data', 'harvester', 'last-run.json');
  const scoutStatePath = path.join(config.fuxiRoot, 'data', 'catalog', 'scout-state.json');
  const monitorStorePath = path.join(config.showmeRoot, 'server', 'data', 'note-monitor-store.json');
  const showmeDbPath = path.join(config.showmeRoot, 'server', 'data', 'db.json');

  const monitorStore = readJsonSafe(monitorStorePath);

  // 1) Huitun shared auth
  let huitunAuthOk = true;
  {
    let stateMtimeMs = 0;
    if (!fs.existsSync(statePath)) {
      huitunAuthOk = false;
      checks.push({
        id: 'huitun_auth',
        name: '灰豚共享登录态',
        ok: false,
        severity: 'critical',
        summary: '缺少 huitun-storage-state.json',
        detail: `未找到文件 ${statePath}`,
        action: '本地 fuxi/ 执行 npm run huitun:auth-export && npm run huitun:auth-push',
      });
    } else {
      const stat = fs.statSync(statePath);
      stateMtimeMs = stat.mtimeMs;
      const raw = readJsonSafe(statePath);
      const huitunCookies = (Array.isArray(raw?.cookies) ? raw.cookies : []).filter((c) =>
        String(c?.domain || '').includes('huitun.com')
      );
      if (huitunCookies.length === 0) {
        huitunAuthOk = false;
        checks.push({
          id: 'huitun_auth',
          name: '灰豚共享登录态',
          ok: false,
          severity: 'critical',
          summary: '登录态文件无灰豚 Cookie',
          detail: statePath,
          action: '本地 fuxi/ 执行 npm run huitun:auth-export && npm run huitun:auth-push',
        });
      } else if (fs.existsSync(authAlertPath) && fs.statSync(authAlertPath).mtimeMs >= stateMtimeMs) {
        const alertObj = readJsonSafe(authAlertPath) || {};
        huitunAuthOk = false;
        checks.push({
          id: 'huitun_auth',
          name: '灰豚共享登录态',
          ok: false,
          severity: 'critical',
          summary: 'Fuxi 已触发灰豚登录失效告警',
          detail: String(alertObj.message || 'auth-alert.json 生效中'),
          action: '本地 fuxi/ 执行 npm run huitun:auth-export && npm run huitun:auth-push',
        });
      } else if (
        monitorStore?.huitunHealth?.status === 'auth_expired' &&
        (Date.parse(monitorStore.huitunHealth.lastPollAt || '') || 0) > stateMtimeMs
      ) {
        huitunAuthOk = false;
        checks.push({
          id: 'huitun_auth',
          name: '灰豚共享登录态',
          ok: false,
          severity: 'critical',
          summary: 'ShowMe 监控检测到灰豚 401 登录失效',
          detail: String(monitorStore.huitunHealth.lastError || 'auth_expired'),
          action: '本地 fuxi/ 执行 npm run huitun:auth-export && npm run huitun:auth-push',
        });
      } else {
        checks.push({
          id: 'huitun_auth',
          name: '灰豚共享登录态',
          ok: true,
          severity: 'critical',
          summary: `正常（${huitunCookies.length} 个灰豚 Cookie）`,
          detail: `文件更新于 ${formatShanghaiTime(stateMtimeMs)}`,
        });
      }
    }
  }

  // Load PM2 jlist once for fuxi-sku-scout and showme checks
  let pm2List = null;
  let pm2Err = '';
  try {
    pm2List = await execPm2();
    if (!Array.isArray(pm2List)) throw new Error('pm2 jlist 非数组');
  } catch (err) {
    pm2Err = err?.message || 'pm2 查询失败';
  }
  const findPm2 = (name) =>
    Array.isArray(pm2List) ? pm2List.find((p) => p && p.name === name) || null : null;

  // 2) fuxi-sku-scout PM2 daemon & heartbeat
  {
    const proc = findPm2('fuxi-sku-scout');
    if (pm2Err) {
      checks.push({
        id: 'fuxi_scout',
        name: 'Fuxi SKU 守护进程 (fuxi-sku-scout)',
        ok: false,
        severity: 'critical',
        summary: '无法读取 PM2 状态',
        detail: pm2Err,
      });
    } else if (!proc || proc.pm2_env?.status !== 'online') {
      checks.push({
        id: 'fuxi_scout',
        name: 'Fuxi SKU 守护进程 (fuxi-sku-scout)',
        ok: false,
        severity: 'critical',
        summary: proc ? `进程状态异常：${proc.pm2_env?.status}` : '未找到 PM2 进程 fuxi-sku-scout',
        detail: '请检查 pm2 logs fuxi-sku-scout',
        action: 'ssh volc-server "pm2 start /root/apps/fuxi/ecosystem.scout.config.cjs"',
      });
    } else {
      const restarts = Number(proc.pm2_env?.restart_time || 0);
      const jump = evaluateRestartSpike('fuxi-sku-scout', restarts, prevState, nowMs);
      const scoutState = readJsonSafe(scoutStatePath);
      const updatedMs = scoutState?.updatedAt ? Date.parse(scoutState.updatedAt) : 0;
      const staleMs = updatedMs ? nowMs - updatedMs : Infinity;
      const inYield = isScoutYieldWindow(nowMs);

      if (jump >= RESTART_SPIKE_THRESHOLD) {
        checks.push({
          id: 'fuxi_scout',
          name: 'Fuxi SKU 守护进程 (fuxi-sku-scout)',
          ok: false,
          severity: 'critical',
          summary: `30 分钟内异常重启 ${jump} 次`,
          detail: `当前累计重启 ${restarts} 次，请排查 logs/scout-err.log`,
        });
      } else if (huitunAuthOk && !inYield && staleMs > SCOUT_STALE_MS) {
        checks.push({
          id: 'fuxi_scout',
          name: 'Fuxi SKU 守护进程 (fuxi-sku-scout)',
          ok: false,
          severity: 'critical',
          summary: '心跳超时（超过 45 分钟未更新）',
          detail: scoutState?.updatedAt
            ? `上次心跳：${formatShanghaiTime(updatedMs)}`
            : `缺少或无法解析 ${scoutStatePath}`,
          action: '检查 pm2 logs fuxi-sku-scout --lines 50',
        });
      } else {
        const note = !huitunAuthOk
          ? '灰豚告警暂停中'
          : inYield
            ? '早间让路窗暂停中'
            : `心跳正常（今日请求 ${scoutState?.requestsToday ?? 0}）`;
        checks.push({
          id: 'fuxi_scout',
          name: 'Fuxi SKU 守护进程 (fuxi-sku-scout)',
          ok: true,
          severity: 'critical',
          summary: `online · ${note}`,
          detail: updatedMs ? `更新于 ${formatShanghaiTime(updatedMs)}` : '',
        });
      }
    }
  }

  // 3) Fuxi daily harvest & outbox
  {
    const lastRun = readJsonSafe(lastRunPath);
    const outboxFile = path.join(config.externalFuxiOutboxDir, todayStr, 'topics-briefs.json');
    const afterDailyDeadline = bjMins >= 8 * 60 + 30; // 08:30 Asia/Shanghai
    const failures = [];
    if (lastRun && lastRun.ok === false) {
      failures.push(`last-run 失败 (${lastRun.status || 'ERROR'}): ${lastRun.message || ''}`);
    }
    if (afterDailyDeadline) {
      if (!lastRun || lastRun.date !== todayStr) {
        failures.push(`今日 (${todayStr}) 尚未完成 fuxi 采集 (last-run=${lastRun?.date || '无'})`);
      }
      if (!fs.existsSync(outboxFile)) {
        failures.push(`今日选题产物缺失: ${outboxFile}`);
      } else {
        const ob = readJsonSafe(outboxFile);
        if (!ob || !Array.isArray(ob.briefs) || ob.briefs.length === 0) {
          failures.push(`今日选题产物为空或损坏: ${outboxFile}`);
        }
      }
    }
    if (failures.length > 0) {
      checks.push({
        id: 'fuxi_daily_ops',
        name: 'Fuxi 每日采集与选题产出',
        ok: false,
        severity: 'critical',
        summary: failures[0],
        detail: failures.join('；'),
        action: '检查 /root/apps/fuxi/logs/cron-morning.log 和 cron-daily.log',
      });
    } else {
      const ob = fs.existsSync(outboxFile) ? readJsonSafe(outboxFile) : null;
      const countLabel = ob && Array.isArray(ob.briefs) ? `今日选题 ${ob.briefs.length} 条` : '等待 08:30 前产出';
      checks.push({
        id: 'fuxi_daily_ops',
        name: 'Fuxi 每日采集与选题产出',
        ok: true,
        severity: 'critical',
        summary: `正常（${countLabel}）`,
        detail: lastRun ? `最近采集 ${lastRun.date || ''} ${lastRun.status || ''}`.trim() : '',
      });
    }
  }

  // 4) ShowMe PM2 + Local + Public HTTPS health
  {
    const proc = findPm2('showme');
    const errs = [];
    if (pm2Err) {
      errs.push(`PM2 状态异常: ${pm2Err}`);
    } else if (!proc || proc.pm2_env?.status !== 'online') {
      errs.push(proc ? `PM2 状态 ${proc.pm2_env?.status}` : '未找到 PM2 进程 showme');
    } else {
      const restarts = Number(proc.pm2_env?.restart_time || 0);
      const jump = evaluateRestartSpike('showme', restarts, prevState, nowMs);
      if (jump >= RESTART_SPIKE_THRESHOLD) {
        errs.push(`30 分钟内异常重启 ${jump} 次`);
      }
    }
    const localRes = await fetchHealthWithRetry(fetchFn, config.showmeLocalHealthUrl, 8_000, skipRetryDelay);
    if (!localRes.ok) errs.push(`本地健康检查失败 (${localRes.error})`);
    if (config.showmePublicHealthUrl) {
      const pubRes = await fetchHealthWithRetry(fetchFn, config.showmePublicHealthUrl, 10_000, skipRetryDelay);
      if (!pubRes.ok) errs.push(`公网 HTTPS 失败 (${pubRes.error})`);
    }
    if (errs.length > 0) {
      checks.push({
        id: 'showme_service',
        name: 'ShowMe 服务进程与公网访问',
        ok: false,
        severity: 'critical',
        summary: errs[0],
        detail: errs.join('；'),
        action: '检查 pm2 logs showme --lines 50 与 Nginx 状态',
      });
    } else {
      checks.push({
        id: 'showme_service',
        name: 'ShowMe 服务进程与公网访问',
        ok: true,
        severity: 'critical',
        summary: 'online · 本地与公网 HTTPS 均 200',
        detail: config.showmePublicHealthUrl || config.showmeLocalHealthUrl,
      });
    }
  }

  // 5) ShowMe Note Monitor (2h Huitun poll)
  {
    const h = monitorStore?.huitunHealth;
    const lastPollMs = h?.lastPollAt ? Date.parse(h.lastPollAt) : 0;
    const staleMs = lastPollMs ? nowMs - lastPollMs : Infinity;
    if (h?.status === 'error') {
      checks.push({
        id: 'showme_note_monitor',
        name: 'ShowMe 效果监控巡检',
        ok: false,
        severity: 'warning',
        summary: '最近巡检返回错误',
        detail: String(h.lastError || 'unknown'),
      });
    } else if (huitunAuthOk && (!monitorStore || staleMs > NOTE_MONITOR_STALE_MS)) {
      checks.push({
        id: 'showme_note_monitor',
        name: 'ShowMe 效果监控巡检',
        ok: false,
        severity: 'warning',
        summary: '效果监控超过 4.5 小时未巡检',
        detail: lastPollMs ? `上次巡检：${formatShanghaiTime(lastPollMs)}` : '尚未生成 note-monitor-store.json',
      });
    } else {
      checks.push({
        id: 'showme_note_monitor',
        name: 'ShowMe 效果监控巡检',
        ok: true,
        severity: 'warning',
        summary: huitunAuthOk ? `正常（${h?.status || 'ok'}）` : '灰豚登录态告警中，已自动暂停',
        detail: lastPollMs ? `上次巡检：${formatShanghaiTime(lastPollMs)}` : '',
      });
    }
  }

  // 6) ShowMe externalSyncMeta
  {
    const db = readJsonSafe(showmeDbPath);
    const syncErr = String(db?.externalSyncMeta?.lastError || '').trim();
    if (syncErr) {
      checks.push({
        id: 'showme_external_sync',
        name: 'ShowMe 外部产物同步',
        ok: false,
        severity: 'warning',
        summary: '外部同步出现异常',
        detail: syncErr.slice(0, 300),
      });
    } else {
      checks.push({
        id: 'showme_external_sync',
        name: 'ShowMe 外部产物同步',
        ok: true,
        severity: 'warning',
        summary: '无同步报错',
        detail: db?.externalSyncMeta?.lastSyncedAt ? `最近同步：${db.externalSyncMeta.lastSyncedAt}` : '',
      });
    }
  }

  // 7) Disk space
  {
    let pct = null;
    try {
      pct = parseDfRootPct(execDf());
    } catch {
      pct = null;
    }
    if (pct === null) {
      checks.push({
        id: 'server_disk',
        name: '服务器磁盘空间 (/)',
        ok: true,
        severity: 'warning',
        summary: '跳过（无法解析 df 输出）',
        detail: '',
      });
    } else if (pct >= config.diskCritPct) {
      checks.push({
        id: 'server_disk',
        name: '服务器磁盘空间 (/)',
        ok: false,
        severity: 'critical',
        summary: `根分区已达 ${pct}%（危急 >= ${config.diskCritPct}%）`,
        detail: '请尽快清理过期日志、备份或媒体缓存',
      });
    } else if (pct >= config.diskWarnPct) {
      checks.push({
        id: 'server_disk',
        name: '服务器磁盘空间 (/)',
        ok: false,
        severity: 'warning',
        summary: `根分区已达 ${pct}%（预警 >= ${config.diskWarnPct}%）`,
        detail: '建议检查日志与 _deploy_backups 目录',
      });
    } else {
      checks.push({
        id: 'server_disk',
        name: '服务器磁盘空间 (/)',
        ok: true,
        severity: 'warning',
        summary: `正常（已用 ${pct}%）`,
        detail: '',
      });
    }
  }

  return checks;
}

export function evaluateAlertTransitions(checks, prevState, { nowMs = Date.now(), cooldownMs = DEFAULT_COOLDOWN_MS } = {}) {
  const prevChecks = prevState?.checks || {};
  const nextChecks = {};
  const newlyFailed = [];
  const remindedFailed = [];
  const recovered = [];

  for (const c of checks) {
    const prev = prevChecks[c.id] || { status: 'ok', lastNotifiedAt: 0, sinceAt: 0 };
    if (!c.ok) {
      const wasFail = prev.status === 'fail';
      const sinceAt = wasFail && prev.sinceAt ? prev.sinceAt : nowMs;
      let lastNotifiedAt = prev.lastNotifiedAt || 0;
      if (!wasFail) {
        newlyFailed.push(c);
        lastNotifiedAt = nowMs;
      } else if (nowMs - lastNotifiedAt >= cooldownMs) {
        remindedFailed.push(c);
        lastNotifiedAt = nowMs;
      }
      nextChecks[c.id] = {
        status: 'fail',
        severity: c.severity,
        summary: c.summary,
        sinceAt,
        lastNotifiedAt,
      };
    } else {
      if (prev.status === 'fail') {
        recovered.push(c);
      }
      nextChecks[c.id] = {
        status: 'ok',
        summary: c.summary,
        sinceAt: 0,
        lastNotifiedAt: 0,
      };
    }
  }

  const nextState = {
    schemaVersion: '1.0',
    updatedAt: new Date(nowMs).toISOString(),
    checks: nextChecks,
    pm2Restarts: prevState?.pm2Restarts || {},
  };

  return {
    newlyFailed,
    remindedFailed,
    recovered,
    shouldNotify: newlyFailed.length > 0 || remindedFailed.length > 0 || recovered.length > 0,
    nextState,
  };
}

export function formatAlertPayload({ newlyFailed = [], remindedFailed = [], recovered = [], nowMs = Date.now(), isTest = false }) {
  const ts = formatShanghaiTime(nowMs);
  if (isTest) {
    return {
      subject: `[ShowMe/Fuxi 监控测试] 双通道告警联调成功 (${ts})`,
      markdown: `### 🧪 ShowMe / Fuxi 运维监控联调测试\n- 时间：${ts} (Asia/Shanghai)\n- 监控范围：灰豚登录态、fuxi-sku-scout、Fuxi 每日采集、ShowMe 进程与公网 HTTPS、效果监控、外部同步、磁盘空间\n- 说明：这是一条测试消息，说明告警通道已连通。`,
      text: `ShowMe/Fuxi 运维监控联调测试\n时间：${ts}\n说明：这是一条测试消息，说明告警通道已连通。`,
    };
  }

  const hasFail = newlyFailed.length > 0 || remindedFailed.length > 0;
  const tag = hasFail ? '异常告警' : '恢复通知';
  const subject = `[ShowMe/Fuxi ${tag}] ${
    hasFail
      ? `发现 ${newlyFailed.length + remindedFailed.length} 项异常`
      : `${recovered.length} 项服务已恢复`
  } (${ts})`;

  const mdLines = [`### ${hasFail ? '🚨' : '✅'} ShowMe / Fuxi 运维${tag}`, `> 检测时间：${ts} (Asia/Shanghai)`];
  const txtLines = [`ShowMe / Fuxi 运维${tag} (${ts})`];

  const appendItems = (title, items) => {
    if (!items.length) return;
    mdLines.push('', `**${title}**`);
    txtLines.push('', title);
    for (const c of items) {
      mdLines.push(`- **${c.name}** [${c.severity}]：${c.summary}`);
      if (c.detail) mdLines.push(`  - 详情：${c.detail}`);
      if (c.action) mdLines.push(`  - 建议处理：\`${c.action}\``);
      txtLines.push(`- ${c.name} [${c.severity}]: ${c.summary}${c.detail ? ` | ${c.detail}` : ''}${c.action ? ` | 建议: ${c.action}` : ''}`);
    }
  };

  appendItems('新增异常', newlyFailed);
  appendItems('持续异常（4小时提醒）', remindedFailed);
  appendItems('已恢复正常', recovered);

  return {
    subject,
    markdown: mdLines.join('\n'),
    text: txtLines.join('\n'),
  };
}

export async function sendWecomWebhookAlert(config, payload, fetchFn = fetch) {
  if (!config.wecomWebhookUrl) {
    return { ok: false, skipped: true, reason: 'not_configured' };
  }
  try {
    const resp = await fetchFn(config.wecomWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgtype: 'markdown',
        markdown: { content: payload.markdown },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || (data && data.errcode !== undefined && data.errcode !== 0)) {
      return {
        ok: false,
        skipped: false,
        error: `HTTP ${resp.status} errcode=${data?.errcode ?? '?'} errmsg=${data?.errmsg || ''}`.trim(),
      };
    }
    return { ok: true, skipped: false };
  } catch (err) {
    return { ok: false, skipped: false, error: err?.message || 'network_error' };
  }
}

function sendViaPythonSmtp({ host, port, secure, user, pass, from, to, subject, text }) {
  const pyScript = `
import json, smtplib, ssl, sys
from email.message import EmailMessage
cfg = json.load(sys.stdin)
msg = EmailMessage()
msg["Subject"] = cfg["subject"]
msg["From"] = cfg["from"]
msg["To"] = ", ".join(cfg["to"])
msg.set_content(cfg["text"])
ctx = ssl.create_default_context()
if cfg.get("secure", True):
    with smtplib.SMTP_SSL(cfg["host"], int(cfg["port"]), context=ctx, timeout=15) as s:
        s.login(cfg["user"], cfg["pass"])
        s.send_message(msg)
else:
    with smtplib.SMTP(cfg["host"], int(cfg["port"]), timeout=15) as s:
        s.starttls(context=ctx)
        s.login(cfg["user"], cfg["pass"])
        s.send_message(msg)
print("OK")
`;
  const res = spawnSync('python3', ['-c', pyScript], {
    input: JSON.stringify({ host, port, secure, user, pass, from, to, subject, text }),
    encoding: 'utf8',
    timeout: 25_000,
  });
  if (res.status === 0) return { ok: true, skipped: false, provider: 'smtp' };
  return {
    ok: false,
    skipped: false,
    provider: 'smtp',
    error: String(res.stderr || res.stdout || `exit ${res.status}`).trim().slice(0, 240),
  };
}

export async function sendEmailAlert(config, payload, fetchFn = fetch) {
  const resolved = resolveEmailProvider(config);
  if (resolved.provider === 'none') {
    return { ok: false, skipped: true, reason: resolved.reason };
  }

  if (resolved.provider === 'resend') {
    try {
      const resp = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: resolved.from,
          to: config.alertEmailTo,
          subject: payload.subject,
          text: payload.text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        return {
          ok: false,
          skipped: false,
          provider: 'resend',
          error: `HTTP ${resp.status} ${errBody.slice(0, 200)}`.trim(),
        };
      }
      return { ok: true, skipped: false, provider: 'resend' };
    } catch (err) {
      return { ok: false, skipped: false, provider: 'resend', error: err?.message || 'network_error' };
    }
  }

  if (resolved.provider === 'sendgrid') {
    try {
      const resp = await fetchFn('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.sendgridApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: config.alertEmailTo.map((email) => ({ email })) }],
          from: { email: resolved.from },
          subject: payload.subject,
          content: [{ type: 'text/plain', value: payload.text }],
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        return {
          ok: false,
          skipped: false,
          provider: 'sendgrid',
          error: `HTTP ${resp.status} ${errBody.slice(0, 200)}`.trim(),
        };
      }
      return { ok: true, skipped: false, provider: 'sendgrid' };
    } catch (err) {
      return { ok: false, skipped: false, provider: 'sendgrid', error: err?.message || 'network_error' };
    }
  }

  return sendViaPythonSmtp({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    user: config.smtpUser,
    pass: config.smtpPass,
    from: resolved.from,
    to: config.alertEmailTo,
    subject: payload.subject,
    text: payload.text,
  });
}

export async function sendWecomAppAlert(config, payload, { sendTextFn = sendWecomAppText } = {}) {
  const toUser = String(config?.wecomAppToUser || '').trim();
  if (!toUser) {
    return { ok: false, skipped: true, reason: 'not_configured' };
  }
  const appCfg = readShowMeWecomAppConfig(config.showmeRoot);
  if (!appCfg) {
    return {
      ok: false,
      skipped: false,
      error: 'ShowMe db.json 缺少有效的 wecomAppConfig（corpId/agentId/secret）',
    };
  }
  try {
    const res = await sendTextFn(appCfg, toUser, payload.text);
    if (!res?.ok) {
      return {
        ok: false,
        skipped: false,
        error: String(res?.error || '企微自建应用推送失败'),
      };
    }
    return {
      ok: true,
      skipped: false,
      ...(res.msgid ? { msgid: res.msgid } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      skipped: false,
      error: err?.message || 'wecom_app_error',
    };
  }
}

export async function dispatchWatchdogAlerts(
  config,
  payload,
  fetchFn = fetch,
  { sendTextFn = sendWecomAppText } = {}
) {
  const [wecomApp, wecomWebhook, email] = await Promise.all([
    sendWecomAppAlert(config, payload, { sendTextFn }),
    sendWecomWebhookAlert(config, payload, fetchFn),
    sendEmailAlert(config, payload, fetchFn),
  ]);
  const wecom = {
    ok: wecomApp.ok || wecomWebhook.ok,
    skipped: wecomApp.skipped && wecomWebhook.skipped,
    ...(wecomApp.ok || wecomWebhook.ok
      ? {}
      : {
          error: [wecomApp.error, wecomWebhook.error].filter(Boolean).join('; ') || undefined,
          reason: wecomApp.reason || wecomWebhook.reason || undefined,
        }),
  };
  return { wecomApp, wecomWebhook, wecom, email };
}

export function saveWatchdogState(statePath, stateData) {
  writeJsonAtomic(statePath, stateData);
}
