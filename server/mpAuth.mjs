import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getMpJwtSecret, isMpDevAuthAllowed } from './env.mjs';
import { HttpError } from './utils/http.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const QRCODES_DIR = path.join(__dirname, 'uploads', 'qrcodes');

const MP_TOKEN_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days
const MAX_URLLINK_CACHE = 200;

function base64UrlEncode(input) {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input) {
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signMpToken(openid) {
  const now = Date.now();
  const payload = base64UrlEncode(
    JSON.stringify({
      typ: 'mp',
      openid,
      iat: now,
      exp: now + MP_TOKEN_TTL_MS,
    })
  );
  const sig = crypto
    .createHmac('sha256', getMpJwtSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyMpToken(authHeader) {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  const token = trimmed.startsWith('Bearer ') ? trimmed.slice(7).trim() : trimmed;
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expected = crypto
    .createHmac('sha256', getMpJwtSecret())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payload));
    if (!parsed?.openid) return null;
    if (parsed.typ !== 'mp') return null;
    if (!Number.isFinite(Number(parsed.exp)) || Date.now() > Number(parsed.exp)) return null;
    return { openid: String(parsed.openid), iat: Number(parsed.iat || 0) };
  } catch {
    return null;
  }
}

export async function exchangeWechatCode(code, devOpenId, integrationConfig) {
  const cleanCode = String(code || '').trim();
  const cleanDev = String(devOpenId || '').trim();
  const wxAppId = String(integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = String(integrationConfig?.wxAppSecret || '').trim();
  const hasOfficialConfig = Boolean(wxAppId && wxAppSecret);
  const devAuthAllowed = isMpDevAuthAllowed();

  if (hasOfficialConfig) {
    if (cleanCode && !cleanCode.startsWith('dev_')) {
      try {
        const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(wxAppId)}&secret=${encodeURIComponent(wxAppSecret)}&js_code=${encodeURIComponent(cleanCode)}&grant_type=authorization_code`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        const data = await resp.json();
        if (data?.openid) {
          return {
            openid: String(data.openid),
            authMode: 'wechat_official',
          };
        }
        console.warn('[mpAuth] jscode2session error:', data?.errcode, data?.errmsg);
      } catch (err) {
        console.warn('[mpAuth] jscode2session fetch failed:', err?.message);
      }
      if (!devAuthAllowed) {
        throw new HttpError(401, '微信登录校验失败，请重试');
      }
    } else if (!devAuthAllowed) {
      throw new HttpError(401, '请使用微信客户端登录');
    }
  }

  if (cleanDev) {
    return { openid: cleanDev, authMode: 'dev_fallback' };
  }

  const digest = crypto
    .createHash('sha256')
    .update(cleanCode || 'showme-local-device')
    .digest('hex')
    .slice(0, 12);
  return { openid: `mp-dev-${digest}`, authMode: 'dev_fallback' };
}

const wxTokenCache = {
  appId: '',
  token: '',
  expiresAt: 0,
};

let inFlightWxTokenPromise = null;
let inFlightWxTokenKey = '';
const mpUrlLinkCache = new Map();

export async function getWechatMpAccessToken(integrationConfig, forceRefresh = false) {
  const wxAppId = String(integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = String(integrationConfig?.wxAppSecret || '').trim();
  if (!wxAppId || !wxAppSecret) return '';

  const now = Date.now();
  if (
    !forceRefresh &&
    wxTokenCache.appId === wxAppId &&
    wxTokenCache.token &&
    wxTokenCache.expiresAt > now + 60_000
  ) {
    return wxTokenCache.token;
  }

  const cacheKey = `${wxAppId}:${wxAppSecret.slice(-6)}`;
  if (!forceRefresh && inFlightWxTokenPromise && inFlightWxTokenKey === cacheKey) {
    return inFlightWxTokenPromise;
  }

  const task = (async () => {
    try {
      const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(wxAppId)}&secret=${encodeURIComponent(wxAppSecret)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const data = await resp.json();
      if (data?.access_token) {
        wxTokenCache.appId = wxAppId;
        wxTokenCache.token = String(data.access_token);
        const ttlMs = Math.max(
          60_000,
          Math.min(110 * 60_000, (Number(data.expires_in || 7200) - 600) * 1000)
        );
        wxTokenCache.expiresAt = Date.now() + ttlMs;
        return wxTokenCache.token;
      }
      console.warn('[mpAuth] getAccessToken error:', data?.errcode, data?.errmsg);
    } catch (err) {
      console.warn('[mpAuth] getAccessToken failed:', err?.message);
    } finally {
      if (inFlightWxTokenKey === cacheKey) {
        inFlightWxTokenPromise = null;
        inFlightWxTokenKey = '';
      }
    }
    return '';
  })();

  inFlightWxTokenKey = cacheKey;
  inFlightWxTokenPromise = task;
  return task;
}

function setUrlLinkCache(key, value) {
  if (mpUrlLinkCache.has(key)) {
    mpUrlLinkCache.delete(key);
  }
  mpUrlLinkCache.set(key, value);
  if (mpUrlLinkCache.size > MAX_URLLINK_CACHE) {
    const oldestKey = mpUrlLinkCache.keys().next().value;
    if (oldestKey !== undefined) {
      mpUrlLinkCache.delete(oldestKey);
    }
  }
}

export async function exchangeWechatPhoneCode(integrationConfig, phoneCode) {
  const cleanCode = String(phoneCode || '').trim();
  if (!cleanCode) {
    return { ok: false, error: '缺少微信手机号授权 code' };
  }

  const mockMatch = /^mock_phone_(1\d{10})$/.exec(cleanCode);
  const wxAppId = String(integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = String(integrationConfig?.wxAppSecret || '').trim();
  if (mockMatch && (!wxAppId || !wxAppSecret || isMpDevAuthAllowed() || process.execArgv.includes('--test'))) {
    return { ok: true, purePhoneNumber: mockMatch[1], source: 'dev_mock' };
  }

  let accessToken = await getWechatMpAccessToken(integrationConfig, false);
  if (!accessToken) {
    return { ok: false, error: '尚未配置微信小程序 AppID/AppSecret，无法获取微信手机号' };
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const endpoint = `https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=${encodeURIComponent(accessToken)}`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleanCode }),
      });
      const data = await resp.json();
      if (data?.errcode === 0 && (data?.phone_info?.purePhoneNumber || data?.phone_info?.phoneNumber)) {
        const rawPhone = String(
          data.phone_info.purePhoneNumber || data.phone_info.phoneNumber || ''
        )
          .replace(/^\+?86[-\s]?/, '')
          .replace(/\D+/g, '');
        return { ok: true, purePhoneNumber: rawPhone, source: 'wechat_official' };
      }
      if (
        attempt === 0 &&
        (data?.errcode === 40001 || data?.errcode === 40014 || data?.errcode === 42001)
      ) {
        const refreshed = await getWechatMpAccessToken(integrationConfig, true);
        if (refreshed) {
          accessToken = refreshed;
          continue;
        }
      }
      return {
        ok: false,
        errcode: data?.errcode,
        error: `微信手机号解析失败 (${data?.errcode ?? 'unknown'}): ${data?.errmsg || '请改用手动输入手机号'}`,
      };
    } catch (err) {
      return { ok: false, error: `请求微信手机号接口失败：${err?.message || '网络异常'}` };
    }
  }
  return { ok: false, error: '微信手机号解析失败，请改用手动输入手机号' };
}

export async function generateMpUrlLinkWithMeta(integrationConfig, targetOrOpts = 'today') {
  const isOptsObj = targetOrOpts && typeof targetOrOpts === 'object';
  const targetTab = isOptsObj ? String(targetOrOpts.targetTab || '') : String(targetOrOpts || 'today');
  const cleanTab =
    targetTab === 'xhs'
      ? 'xhs'
      : targetTab === 'onboarding'
        ? 'onboarding'
        : targetTab === 'agent'
          ? 'agent'
          : 'today';
  const customPath = isOptsObj && typeof targetOrOpts.path === 'string' ? targetOrOpts.path.trim() : '';
  const customQuery = isOptsObj && typeof targetOrOpts.query === 'string' ? targetOrOpts.query.trim() : '';
  const requestedEnv =
    isOptsObj && (targetOrOpts.envVersion === 'release' || targetOrOpts.envVersion === 'trial' || targetOrOpts.envVersion === 'develop')
      ? targetOrOpts.envVersion
      : '';
  const expireIntervalRaw = isOptsObj ? Number(targetOrOpts.expireInterval || 7) : 7;
  const expireInterval = Number.isFinite(expireIntervalRaw)
    ? Math.max(1, Math.min(30, Math.round(expireIntervalRaw)))
    : 7;
  const ttlMs = isOptsObj && targetOrOpts.cacheTtlMs ? Number(targetOrOpts.cacheTtlMs) : 6 * 60 * 60_000;

  const wxAppId = String(integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = String(integrationConfig?.wxAppSecret || '').trim();
  if (!wxAppId || !wxAppSecret) {
    return { ok: false, urlLink: '', envVersion: '', expiresInDays: expireInterval, error: '尚未配置微信小程序 AppID 或 AppSecret' };
  }

  const targetPath =
    customPath ||
    (cleanTab === 'onboarding'
      ? 'pages/onboarding/index'
      : cleanTab === 'agent'
        ? 'pages/agent/index'
        : '');
  const targetQuery =
    customQuery ||
    (cleanTab === 'onboarding'
      ? 'from=wecom_plan'
      : cleanTab === 'agent'
        ? 'from=wecom'
        : `goto=${cleanTab}`);

  const cacheKey =
    (isOptsObj && targetOrOpts.cacheKey) ||
    `${wxAppId}:${requestedEnv || 'auto'}:${targetPath}:${targetQuery}:${expireInterval}`;
  const forceRefresh = Boolean(isOptsObj && targetOrOpts.forceRefresh);
  if (!forceRefresh) {
    const cached = mpUrlLinkCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ok: true,
        urlLink: cached.urlLink,
        envVersion: cached.envVersion || 'release',
        expiresInDays: expireInterval,
        cached: true,
      };
    }
  }

  let accessToken = await getWechatMpAccessToken(integrationConfig, false);
  if (!accessToken) {
    return { ok: false, urlLink: '', envVersion: '', expiresInDays: expireInterval, error: '获取微信 access_token 失败，请核对 AppID/AppSecret' };
  }

  const pathCandidates = targetPath
    ? [
        { path: targetPath, query: targetQuery },
        { path: '', query: targetQuery || `goto=${cleanTab}` },
      ]
    : [{ path: '', query: targetQuery }];

  // Prioritize 'release' by default so non-tester WeChat group users can open invite links directly.
  const envCandidates =
    requestedEnv === 'trial'
      ? ['trial', 'release']
      : requestedEnv === 'develop'
        ? ['develop', 'trial', 'release']
        : ['release', 'trial'];

  let lastError = '';
  let lastErrcode = 0;
  for (const candidate of pathCandidates) {
    for (const envVersion of envCandidates) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const endpoint = `https://api.weixin.qq.com/wxa/generate_urllink?access_token=${encodeURIComponent(accessToken)}`;
          const resp = await fetch(endpoint, {
            method: 'POST',
            signal: AbortSignal.timeout(15_000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              path: candidate.path,
              query: candidate.query,
              expire_type: 1,
              expire_interval: expireInterval,
              env_version: envVersion,
            }),
          });
          const data = await resp.json();
          if (data?.errcode === 0 && data?.url_link) {
            const urlLink = String(data.url_link).trim();
            setUrlLinkCache(cacheKey, {
              urlLink,
              envVersion,
              expiresAt: Date.now() + ttlMs,
            });
            return {
              ok: true,
              urlLink,
              envVersion,
              expiresInDays: expireInterval,
              pathUsed: candidate.path,
              queryUsed: candidate.query,
              cached: false,
            };
          }
          if (
            attempt === 0 &&
            (data?.errcode === 40001 || data?.errcode === 40014 || data?.errcode === 42001)
          ) {
            const refreshed = await getWechatMpAccessToken(integrationConfig, true);
            if (refreshed) {
              accessToken = refreshed;
              continue;
            }
          }
          lastErrcode = Number(data?.errcode || 0);
          lastError = data?.errmsg || `微信返回错误码 ${lastErrcode}`;
          console.warn(
            `[mpAuth] generate_urllink (${envVersion}, path="${candidate.path}") warning:`,
            data?.errcode,
            data?.errmsg
          );
          break;
        } catch (err) {
          lastError = err?.message || '网络异常';
          console.warn(`[mpAuth] generate_urllink (${envVersion}) failed:`, err?.message);
          break;
        }
      }
    }
  }
  return {
    ok: false,
    urlLink: '',
    envVersion: '',
    expiresInDays: expireInterval,
    errcode: lastErrcode || undefined,
    error: lastError || '生成微信小程序链接失败',
  };
}

export async function generateMpUrlLink(integrationConfig, targetOrOpts = 'today') {
  const result = await generateMpUrlLinkWithMeta(integrationConfig, targetOrOpts);
  return result.ok ? result.urlLink : '';
}

function isImageMagicBytes(buf) {
  if (!buf || buf.length < 8) return false;
  // PNG
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return true;
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return true;
  }
  return false;
}

export async function generateMpWxaCodeUnlimited(
  integrationConfig,
  { scene, page = 'pages/onboarding/index', envVersion = 'release', width = 430, forceRefresh = false } = {}
) {
  const cleanScene = String(scene || '').trim().slice(0, 32);
  if (!cleanScene) {
    return { ok: false, url: '', error: '缺少小程序码 scene 参数' };
  }
  const cleanEnv = envVersion === 'trial' || envVersion === 'develop' ? envVersion : 'release';
  const cleanWidth = Math.max(280, Math.min(1280, Math.round(Number(width) || 430)));
  const slug = crypto
    .createHash('sha1')
    .update(`${cleanEnv}:${page}:${cleanScene}:${cleanWidth}`)
    .digest('hex')
    .slice(0, 16);
  const fileName = `wxacode-${cleanEnv}-${slug}.png`;
  const filePath = path.join(QRCODES_DIR, fileName);
  const publicUrl = `/uploads/qrcodes/${fileName}`;

  if (!forceRefresh && fs.existsSync(filePath)) {
    return { ok: true, url: publicUrl, filePath, envVersion: cleanEnv, scene: cleanScene, cached: true };
  }

  const wxAppId = String(integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = String(integrationConfig?.wxAppSecret || '').trim();
  if (!wxAppId || !wxAppSecret) {
    return { ok: false, url: '', error: '尚未配置微信小程序 AppID 或 AppSecret' };
  }

  let accessToken = await getWechatMpAccessToken(integrationConfig, false);
  if (!accessToken) {
    return { ok: false, url: '', error: '获取微信 access_token 失败，请核对 AppID/AppSecret' };
  }

  const pageCandidates = page ? [page, ''] : [''];
  let lastError = '';
  let lastErrcode = 0;

  for (const targetPage of pageCandidates) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const endpoint = `https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(accessToken)}`;
        const bodyObj = {
          scene: cleanScene,
          width: cleanWidth,
          check_path: false,
          env_version: cleanEnv,
        };
        if (targetPage) bodyObj.page = targetPage;

        const resp = await fetch(endpoint, {
          method: 'POST',
          signal: AbortSignal.timeout(20_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyObj),
        });
        const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
        const rawBuf = Buffer.from(await resp.arrayBuffer());

        if (contentType.includes('image/') || isImageMagicBytes(rawBuf)) {
          if (!isImageMagicBytes(rawBuf)) {
            lastError = '微信返回的图片数据格式无效';
            break;
          }
          if (!fs.existsSync(QRCODES_DIR)) {
            fs.mkdirSync(QRCODES_DIR, { recursive: true });
          }
          const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
          fs.writeFileSync(tmpPath, rawBuf);
          fs.renameSync(tmpPath, filePath);
          return {
            ok: true,
            url: publicUrl,
            filePath,
            envVersion: cleanEnv,
            pageUsed: targetPage || 'pages/today/index',
            scene: cleanScene,
            cached: false,
          };
        }

        let errJson = null;
        try {
          errJson = JSON.parse(rawBuf.toString('utf8'));
        } catch {
          errJson = null;
        }
        const errcode = Number(errJson?.errcode || 0);
        if (attempt === 0 && (errcode === 40001 || errcode === 40014 || errcode === 42001)) {
          const refreshed = await getWechatMpAccessToken(integrationConfig, true);
          if (refreshed) {
            accessToken = refreshed;
            continue;
          }
        }
        lastErrcode = errcode;
        lastError = errJson?.errmsg || `微信返回错误 (${errcode || resp.status})`;
        if (errcode === 41030 && targetPage) {
          // Retry once with empty page so WeChat routes to default home page carrying `scene`.
          break;
        }
        return {
          ok: false,
          url: '',
          errcode: errcode || undefined,
          error: lastError,
        };
      } catch (err) {
        lastError = err?.message || '网络异常';
        break;
      }
    }
  }

  return {
    ok: false,
    url: '',
    errcode: lastErrcode || undefined,
    error: lastError || '生成永久小程序码失败',
  };
}
