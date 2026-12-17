import crypto from 'node:crypto';

const MP_TOKEN_SECRET = process.env.MP_JWT_SECRET || 'showme-mp-secret-2026';

function base64UrlEncode(input) {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input) {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signMpToken(openid) {
  const payload = base64UrlEncode(JSON.stringify({ openid, iat: Date.now() }));
  const sig = crypto
    .createHmac('sha256', MP_TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyMpToken(authHeader) {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  const token = trimmed.startsWith('Bearer ') ? trimmed.slice(7).trim() : trimmed;
  if (!token || !token.includes('.')) return null;

  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;

  const expected = crypto
    .createHmac('sha256', MP_TOKEN_SECRET)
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
    return { openid: String(parsed.openid), iat: Number(parsed.iat || 0) };
  } catch {
    return null;
  }
}

export async function exchangeWechatCode(code, devOpenId, integrationConfig) {
  const cleanCode = (code || '').trim();
  const cleanDev = (devOpenId || '').trim();
  const wxAppId = (integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = (integrationConfig?.wxAppSecret || '').trim();

  if (wxAppId && wxAppSecret && cleanCode && !cleanCode.startsWith('dev_')) {
    try {
      const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(wxAppId)}&secret=${encodeURIComponent(wxAppSecret)}&js_code=${encodeURIComponent(cleanCode)}&grant_type=authorization_code`;
      const resp = await fetch(url);
      const data = await resp.json();
      if (data?.openid) {
        return {
          openid: String(data.openid),
          authMode: 'wechat_official',
        };
      }
      console.warn('[mpAuth] jscode2session error:', data?.errcode, data?.errmsg);
    } catch (err) {
      console.warn('[mpAuth] jscode2session fetch failed, falling back to dev openid:', err?.message);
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

const mpUrlLinkCache = new Map();

export async function getWechatMpAccessToken(integrationConfig) {
  const wxAppId = String(integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = String(integrationConfig?.wxAppSecret || '').trim();
  if (!wxAppId || !wxAppSecret) return '';

  const now = Date.now();
  if (wxTokenCache.appId === wxAppId && wxTokenCache.token && wxTokenCache.expiresAt > now + 60_000) {
    return wxTokenCache.token;
  }

  try {
    const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(wxAppId)}&secret=${encodeURIComponent(wxAppSecret)}`;
    const resp = await fetch(url);
    const data = await resp.json();
    if (data?.access_token) {
      wxTokenCache.appId = wxAppId;
      wxTokenCache.token = String(data.access_token);
      // Cache for up to 110 minutes (or expires_in - 600s)
      const ttlMs = Math.max(60_000, Math.min(110 * 60_000, (Number(data.expires_in || 7200) - 600) * 1000));
      wxTokenCache.expiresAt = now + ttlMs;
      return wxTokenCache.token;
    }
    console.warn('[mpAuth] getAccessToken error:', data?.errcode, data?.errmsg);
  } catch (err) {
    console.warn('[mpAuth] getAccessToken failed:', err?.message);
  }
  return '';
}

/**
 * 调用微信官方 wxa/generate_urllink 生成 1 键直达小程序短链 (https://wxmpurl.cn/...)
 * 实测 path="" + query="goto=today|xhs" 在 trial / release 环境均稳定返回 errcode=0，
 * 小程序入口页 pages/onboarding/index 根据 options.goto 秒切到对应 Tab 页。
 */
export async function generateMpUrlLink(integrationConfig, targetTab = 'today') {
  const cleanTab = targetTab === 'xhs' ? 'xhs' : 'today';
  const wxAppId = String(integrationConfig?.wxAppId || '').trim();
  const wxAppSecret = String(integrationConfig?.wxAppSecret || '').trim();
  if (!wxAppId || !wxAppSecret) return '';

  const cacheKey = `${wxAppId}:${cleanTab}`;
  const cached = mpUrlLinkCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.urlLink;
  }

  const accessToken = await getWechatMpAccessToken(integrationConfig);
  if (!accessToken) return '';

  const endpoint = `https://api.weixin.qq.com/wxa/generate_urllink?access_token=${encodeURIComponent(accessToken)}`;
  for (const envVersion of ['trial', 'release']) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: '',
          query: `goto=${cleanTab}`,
          expire_type: 1,
          expire_interval: 7,
          env_version: envVersion,
        }),
      });
      const data = await resp.json();
      if (data?.errcode === 0 && data?.url_link) {
        const urlLink = String(data.url_link).trim();
        mpUrlLinkCache.set(cacheKey, { urlLink, expiresAt: Date.now() + 10 * 60_000 });
        return urlLink;
      }
      console.warn(`[mpAuth] generate_urllink (${envVersion}) warning:`, data?.errcode, data?.errmsg);
    } catch (err) {
      console.warn(`[mpAuth] generate_urllink (${envVersion}) failed:`, err?.message);
    }
  }
  return '';
}
