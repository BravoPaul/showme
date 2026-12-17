import crypto from 'node:crypto';
import { getMpJwtSecret, isMpDevAuthAllowed } from './env.mjs';
import { HttpError } from './utils/http.mjs';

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

export async function generateMpUrlLink(integrationConfig, targetTab = 'today') {
  const cleanTab =
    targetTab === 'xhs' ? 'xhs' : targetTab === 'onboarding' ? 'onboarding' : 'today';
  const wxAppId = String(integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = String(integrationConfig?.wxAppSecret || '').trim();
  if (!wxAppId || !wxAppSecret) return '';

  const cacheKey = `${wxAppId}:${cleanTab}`;
  const cached = mpUrlLinkCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.urlLink;
  }

  let accessToken = await getWechatMpAccessToken(integrationConfig, false);
  if (!accessToken) return '';

  const targetPath = cleanTab === 'onboarding' ? 'pages/onboarding/index' : '';
  const targetQuery = cleanTab === 'onboarding' ? 'from=wecom_plan' : `goto=${cleanTab}`;
  const pathCandidates = targetPath
    ? [
        { path: targetPath, query: targetQuery },
        { path: '', query: `goto=${cleanTab}` },
      ]
    : [{ path: '', query: targetQuery }];

  for (const candidate of pathCandidates) {
    for (const envVersion of ['trial', 'release']) {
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
              expire_interval: 7,
              env_version: envVersion,
            }),
          });
          const data = await resp.json();
          if (data?.errcode === 0 && data?.url_link) {
            const urlLink = String(data.url_link).trim();
            setUrlLinkCache(cacheKey, { urlLink, expiresAt: Date.now() + 10 * 60_000 });
            return urlLink;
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
          console.warn(
            `[mpAuth] generate_urllink (${envVersion}, path="${candidate.path}") warning:`,
            data?.errcode,
            data?.errmsg
          );
          break;
        } catch (err) {
          console.warn(`[mpAuth] generate_urllink (${envVersion}) failed:`, err?.message);
          break;
        }
      }
    }
  }
  return '';
}
