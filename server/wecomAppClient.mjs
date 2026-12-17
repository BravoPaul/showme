import fs from 'node:fs';
import path from 'node:path';
import { getServerPublicIp } from './env.mjs';
import { sliceChars } from './utils/ids.mjs';

const tokenCache = new Map();
const inFlightTokens = new Map();

function formatWecomError(errcode, errmsg) {
  if (Number(errcode) === 60020) {
    return `企业微信拦截：尚未将服务器公网 IP「${getServerPublicIp()}」加入自建应用的「企业可信 IP」白名单（errcode 60020）`;
  }
  if (Number(errcode) === 40013) {
    return 'CorpID 无效，请核对企业微信后台「我的企业 → 企业信息」最底部的企业 ID（errcode 40013）';
  }
  if (Number(errcode) === 40001) {
    return '自建应用 Secret 无效，请重新从应用详情页复制 Secret（errcode 40001）';
  }
  return `企业微信接口错误 (${errcode}): ${errmsg || '未知错误'}`;
}

function isTokenExpiredCode(errcode) {
  const n = Number(errcode);
  return n === 40014 || n === 42001;
}

export async function getWecomAccessToken(cfg, forceRefresh = false) {
  const corpId = String(cfg?.corpId || '').trim();
  const secret = String(cfg?.secret || '').trim();
  const agentId = String(cfg?.agentId || '').trim();

  if (!corpId || !secret) {
    return { ok: false, error: '尚未配置企微 CorpID 或自建应用 Secret' };
  }

  const cacheKey = `${corpId}:${agentId}:${secret.slice(-6)}`;
  const cached = tokenCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() + 300_000) {
    return { ok: true, accessToken: cached.token };
  }

  if (!forceRefresh && inFlightTokens.has(cacheKey)) {
    return inFlightTokens.get(cacheKey);
  }

  const promise = (async () => {
    try {
      const url = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(corpId)}&corpsecret=${encodeURIComponent(secret)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const data = await resp.json();
      if (!resp.ok || data.errcode !== 0 || !data.access_token) {
        return {
          ok: false,
          errcode: data?.errcode,
          error: formatWecomError(data?.errcode, data?.errmsg),
        };
      }

      const ttlMs = (Number(data.expires_in) || 7200) * 1000;
      tokenCache.set(cacheKey, {
        token: data.access_token,
        expiresAt: Date.now() + ttlMs,
      });
      return { ok: true, accessToken: data.access_token };
    } catch (err) {
      return { ok: false, error: `请求企业微信失败：${err?.message || '网络异常'}` };
    } finally {
      inFlightTokens.delete(cacheKey);
    }
  })();

  inFlightTokens.set(cacheKey, promise);
  return promise;
}

export async function testWecomAppConnection(cfg) {
  const tokenRes = await getWecomAccessToken(cfg, true);
  if (!tokenRes.ok) {
    return { ok: false, message: tokenRes.error, errcode: tokenRes.errcode };
  }

  const agentId = String(cfg?.agentId || '').trim();
  if (!agentId) {
    return {
      ok: true,
      message: 'CorpID 与 Secret 校验通过，已成功获取 access_token（建议补填 AgentId 以启用主动推送）',
    };
  }

  try {
    const url = `https://qyapi.weixin.qq.com/cgi-bin/agent/get?access_token=${encodeURIComponent(tokenRes.accessToken)}&agentid=${encodeURIComponent(agentId)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const data = await resp.json();
    if (data.errcode !== 0) {
      return {
        ok: false,
        errcode: data.errcode,
        message: formatWecomError(data.errcode, data.errmsg),
      };
    }
    return {
      ok: true,
      agentName: data.name || '',
      squareLogoUrl: data.square_logo_url || '',
      message: `连接成功！已连通自建应用「${data.name || agentId}」，服务器可信 IP 校验通过`,
    };
  } catch (err) {
    return { ok: false, message: `获取应用详情异常：${err?.message || '网络异常'}` };
  }
}

export async function sendWecomAppText(cfg, toUser, content) {
  const agentId = Number(cfg?.agentId || 0);
  if (!agentId) return { ok: false, error: '尚未配置企微自建应用 AgentId' };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenRes = await getWecomAccessToken(cfg, attempt > 0);
    if (!tokenRes.ok) return { ok: false, error: tokenRes.error };

    try {
      const url = `https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${encodeURIComponent(tokenRes.accessToken)}`;
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          touser: String(toUser),
          msgtype: 'text',
          agentid: agentId,
          text: { content: String(content || '') },
          safe: 0,
          enable_duplicate_check: 0,
        }),
      });
      const data = await resp.json();
      if (data.errcode === 0) {
        return { ok: true, msgid: data.msgid };
      }
      if (attempt === 0 && isTokenExpiredCode(data.errcode)) {
        continue;
      }
      return { ok: false, errcode: data.errcode, error: formatWecomError(data.errcode, data.errmsg) };
    } catch (err) {
      return { ok: false, error: `发送文本失败：${err?.message || '网络错误'}` };
    }
  }
  return { ok: false, error: '发送文本失败：access_token 刷新后仍异常' };
}

export async function uploadWecomAppMedia(cfg, filePath, type = 'image') {
  let buf;
  try {
    buf = await fs.promises.readFile(filePath);
  } catch (err) {
    return { ok: false, error: `读取本地媒体文件失败：${err?.message || '文件不存在'}` };
  }
  const filename = path.basename(filePath);
  const ext = path.extname(filename).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenRes = await getWecomAccessToken(cfg, attempt > 0);
    if (!tokenRes.ok) return { ok: false, error: tokenRes.error };

    try {
      const form = new FormData();
      form.append('media', new Blob([buf], { type: mime }), filename);

      const url = `https://qyapi.weixin.qq.com/cgi-bin/media/upload?access_token=${encodeURIComponent(tokenRes.accessToken)}&type=${encodeURIComponent(type)}`;
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        body: form,
      });
      const data = await resp.json();
      if (data.errcode && data.errcode !== 0) {
        if (attempt === 0 && isTokenExpiredCode(data.errcode)) {
          continue;
        }
        return { ok: false, errcode: data.errcode, error: formatWecomError(data.errcode, data.errmsg) };
      }
      if (!data.media_id) {
        return { ok: false, error: '企微媒体上传未返回 media_id' };
      }
      return { ok: true, mediaId: data.media_id };
    } catch (err) {
      return { ok: false, error: `上传企微临时素材失败：${err?.message || '网络错误'}` };
    }
  }
  return { ok: false, error: '上传企微临时素材失败：access_token 刷新后仍异常' };
}

export async function sendWecomAppImage(cfg, toUser, filePath) {
  const uploadRes = await uploadWecomAppMedia(cfg, filePath, 'image');
  if (!uploadRes.ok) return uploadRes;

  const agentId = Number(cfg?.agentId || 0);
  if (!agentId) return { ok: false, error: '尚未配置企微自建应用 AgentId' };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenRes = await getWecomAccessToken(cfg, attempt > 0);
    if (!tokenRes.ok) return { ok: false, error: tokenRes.error };

    try {
      const url = `https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${encodeURIComponent(tokenRes.accessToken)}`;
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          touser: String(toUser),
          msgtype: 'image',
          agentid: agentId,
          image: { media_id: uploadRes.mediaId },
          safe: 0,
        }),
      });
      const data = await resp.json();
      if (data.errcode === 0) {
        return { ok: true, msgid: data.msgid, mediaId: uploadRes.mediaId };
      }
      if (attempt === 0 && isTokenExpiredCode(data.errcode)) {
        continue;
      }
      return { ok: false, errcode: data.errcode, error: formatWecomError(data.errcode, data.errmsg) };
    } catch (err) {
      return { ok: false, error: `发送图片失败：${err?.message || '网络错误'}` };
    }
  }
  return { ok: false, error: '发送图片失败：access_token 刷新后仍异常' };
}

export async function downloadWecomAppMedia(cfg, mediaId) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenRes = await getWecomAccessToken(cfg, attempt > 0);
    if (!tokenRes.ok) return { ok: false, error: tokenRes.error };

    try {
      const url = `https://qyapi.weixin.qq.com/cgi-bin/media/get?access_token=${encodeURIComponent(tokenRes.accessToken)}&media_id=${encodeURIComponent(mediaId)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json') || contentType.includes('text/plain')) {
        const data = await resp.json().catch(() => ({}));
        if (attempt === 0 && isTokenExpiredCode(data?.errcode)) {
          continue;
        }
        return { ok: false, error: formatWecomError(data?.errcode, data?.errmsg) };
      }
      const arrayBuf = await resp.arrayBuffer();
      return {
        ok: true,
        buffer: Buffer.from(arrayBuf),
        contentType,
      };
    } catch (err) {
      return { ok: false, error: `下载企微素材失败：${err?.message || '网络错误'}` };
    }
  }
  return { ok: false, error: '下载企微素材失败：access_token 刷新后仍异常' };
}

export async function fetchWecomUserInfo(cfg, userId) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenRes = await getWecomAccessToken(cfg, attempt > 0);
    if (!tokenRes.ok) return null;
    try {
      const url = `https://qyapi.weixin.qq.com/cgi-bin/user/get?access_token=${encodeURIComponent(tokenRes.accessToken)}&userid=${encodeURIComponent(userId)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const data = await resp.json();
      if (data?.errcode === 0) {
        return {
          userid: data.userid,
          name: data.name || '',
          mobile: data.mobile || '',
        };
      }
      if (attempt === 0 && isTokenExpiredCode(data?.errcode)) {
        continue;
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function getWecomContactsAccessToken(cfg, forceRefresh = false) {
  const corpId = String(cfg?.corpId || '').trim();
  const contactsSecret = String(cfg?.contactsSecret || '').trim();
  if (!corpId || !contactsSecret) {
    return { ok: false, error: '尚未配置企业微信通讯录同步 Secret' };
  }
  const cacheKey = `contacts:${corpId}:${contactsSecret.slice(-6)}`;
  const cached = tokenCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() + 300_000) {
    return { ok: true, accessToken: cached.token };
  }
  if (!forceRefresh && inFlightTokens.has(cacheKey)) {
    return inFlightTokens.get(cacheKey);
  }
  const promise = (async () => {
    try {
      const url = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(corpId)}&corpsecret=${encodeURIComponent(contactsSecret)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const data = await resp.json();
      if (!resp.ok || data.errcode !== 0 || !data.access_token) {
        return {
          ok: false,
          errcode: data?.errcode,
          error: formatWecomError(data?.errcode, data?.errmsg),
        };
      }
      const ttlMs = (Number(data.expires_in) || 7200) * 1000;
      tokenCache.set(cacheKey, {
        token: data.access_token,
        expiresAt: Date.now() + ttlMs,
      });
      return { ok: true, accessToken: data.access_token };
    } catch (err) {
      return { ok: false, error: `请求企微通讯录 Token 失败：${err?.message || '网络异常'}` };
    } finally {
      inFlightTokens.delete(cacheKey);
    }
  })();
  inFlightTokens.set(cacheKey, promise);
  return promise;
}

export function normalizeCnMobile(raw) {
  const digits = String(raw || '')
    .replace(/^\+?86[-\s]?/, '')
    .replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits;
  return digits;
}

export async function lookupWecomUserIdByMobile(cfg, mobile) {
  const cleanMobile = normalizeCnMobile(mobile);
  if (!cleanMobile) return { ok: false, error: '手机号格式无效' };

  const tokenGetters = [];
  if (String(cfg?.contactsSecret || '').trim()) {
    tokenGetters.push((force) => getWecomContactsAccessToken(cfg, force));
  }
  if (String(cfg?.secret || '').trim()) {
    tokenGetters.push((force) => getWecomAccessToken(cfg, force));
  }
  if (tokenGetters.length === 0) {
    return { ok: false, error: '尚未配置企微凭证' };
  }

  for (const getTok of tokenGetters) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const tokenRes = await getTok(attempt > 0);
      if (!tokenRes.ok) break;
      try {
        const url = `https://qyapi.weixin.qq.com/cgi-bin/user/getuserid?access_token=${encodeURIComponent(tokenRes.accessToken)}`;
        const resp = await fetch(url, {
          method: 'POST',
          signal: AbortSignal.timeout(15_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mobile: cleanMobile }),
        });
        const data = await resp.json();
        if (data?.errcode === 0 && data?.userid) {
          return { ok: true, wecomUserId: String(data.userid) };
        }
        if (attempt === 0 && isTokenExpiredCode(data?.errcode)) {
          continue;
        }
        break;
      } catch {
        break;
      }
    }
  }
  return { ok: false, error: '通讯录中暂未查到该手机号成员' };
}

export async function provisionWecomMemberByMobile(cfg, { creatorId, name, mobile }) {
  const cleanMobile = normalizeCnMobile(mobile);
  if (!cleanMobile || cleanMobile.length !== 11) {
    return { ok: false, fallbackToSubscribeMatch: true, reason: '请输入正确的 11 位手机号' };
  }
  if (!cfg?.corpId) {
    return {
      ok: false,
      fallbackToSubscribeMatch: true,
      reason: '已保存手机号，待后台完成企微配置后自动匹配',
    };
  }

  // 1) Try matching an existing directory member first
  const lookup = await lookupWecomUserIdByMobile(cfg, cleanMobile);
  if (lookup.ok && lookup.wecomUserId) {
    return { ok: true, wecomUserId: lookup.wecomUserId, mode: 'matched_existing' };
  }

  // 2) If contactsSecret is configured, pre-create directory member so 1-scan subscribe matches with 0 PIN
  if (!String(cfg?.contactsSecret || '').trim()) {
    return {
      ok: false,
      fallbackToSubscribeMatch: true,
      reason: '已登记手机号，扫码关注企业插件后将自动匹配身份',
    };
  }

  const safeUserId = `sm_${String(creatorId || Date.now()).replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 40)}`;
  const safeName = String(name || '合作博主').trim().slice(0, 32) || '合作博主';
  const deptId = Number(cfg?.creatorDeptId || 1) || 1;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenRes = await getWecomContactsAccessToken(cfg, attempt > 0);
    if (!tokenRes.ok) {
      return { ok: false, fallbackToSubscribeMatch: true, reason: tokenRes.error };
    }
    try {
      const url = `https://qyapi.weixin.qq.com/cgi-bin/user/create?access_token=${encodeURIComponent(tokenRes.accessToken)}`;
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userid: safeUserId,
          name: safeName,
          mobile: cleanMobile,
          department: [deptId],
        }),
      });
      const data = await resp.json();
      if (data?.errcode === 0) {
        return { ok: true, wecomUserId: safeUserId, mode: 'created_in_directory' };
      }
      if (Number(data?.errcode) === 60104 || Number(data?.errcode) === 60102) {
        const retryLookup = await lookupWecomUserIdByMobile(cfg, cleanMobile);
        if (retryLookup.ok && retryLookup.wecomUserId) {
          return { ok: true, wecomUserId: retryLookup.wecomUserId, mode: 'matched_existing' };
        }
      }
      if (attempt === 0 && isTokenExpiredCode(data?.errcode)) {
        continue;
      }
      return {
        ok: false,
        fallbackToSubscribeMatch: true,
        errcode: data?.errcode,
        reason: formatWecomError(data?.errcode, data?.errmsg),
      };
    } catch (err) {
      return {
        ok: false,
        fallbackToSubscribeMatch: true,
        reason: `预建企微成员失败：${err?.message || '网络异常'}`,
      };
    }
  }
  return { ok: false, fallbackToSubscribeMatch: true, reason: '企微通讯录 Token 刷新失败' };
}

/**
 * Rename or update the WeCom self-built app profile (e.g. from "我的硅基宇宙" -> "专属内容官").
 */
export async function updateWecomAgentProfile(
  cfg,
  { name = '专属内容官', description = '每天为你推送定制小红书笔记与起号规划' } = {}
) {
  const agentId = Number(cfg?.agentId || 0);
  if (!agentId) return { ok: false, error: '尚未配置企微自建应用 AgentId' };
  const cleanName = sliceChars(String(name || '专属内容官').trim(), 0, 32);
  const cleanDesc = sliceChars(String(description || '').trim(), 0, 120);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenRes = await getWecomAccessToken(cfg, attempt > 0);
    if (!tokenRes.ok) return { ok: false, error: tokenRes.error };
    try {
      const url = `https://qyapi.weixin.qq.com/cgi-bin/agent/set?access_token=${encodeURIComponent(tokenRes.accessToken)}`;
      const resp = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentid: agentId,
          name: cleanName,
          ...(cleanDesc ? { description: cleanDesc } : {}),
        }),
      });
      const data = await resp.json();
      if (data?.errcode === 0) {
        return { ok: true, name: cleanName, description: cleanDesc };
      }
      if (attempt === 0 && isTokenExpiredCode(data?.errcode)) {
        continue;
      }
      return {
        ok: false,
        errcode: data?.errcode,
        error: formatWecomError(data?.errcode, data?.errmsg),
      };
    } catch (err) {
      return { ok: false, error: `修改企微应用名称失败：${err?.message || '网络异常'}` };
    }
  }
  return { ok: false, error: '修改企微应用名称失败：access_token 刷新后仍异常' };
}

/**
 * Builds a strictly compliant 4-12 char WeCom miniprogram_notice title: "{nick}的专属内容官".
 */
export function buildContentOfficerCardTitle(rawNick) {
  const cleaned = String(rawNick || '')
    .replace(/^@+/, '')
    .replace(/[\r\n\t\s]+/g, '')
    .trim();
  const shortNick = sliceChars(cleaned || '你', 0, 6) || '你';
  return `${shortNick}的专属内容官`;
}

/**
 * Sends a personalized "{nick}的专属内容官" Mini-Program card:
 * 1) Tries native WeCom `miniprogram_notice` card first (direct Mini-Program card in WeChat);
 * 2) If Mini-Program isn't linked in WeCom Admin yet, falls back to a rich clickable `news` card;
 * 3) Falls back to clean personalized text if no URL is available.
 */
export async function sendWecomAppSmartCard(
  cfg,
  toUser,
  {
    wxAppId = '',
    page = 'pages/today/index',
    nickName = '',
    cardSubtitle = '专属内容推送',
    emphasisItem = null,
    contentItems = [],
    fallbackUrl = '',
    fallbackText = '',
  } = {}
) {
  const agentId = Number(cfg?.agentId || 0);
  if (!agentId) return { ok: false, error: '尚未配置企微自建应用 AgentId' };

  const officerTitle = buildContentOfficerCardTitle(nickName);
  const cleanSub = sliceChars(String(cardSubtitle || '专属内容推送').trim(), 0, 12);
  const safeSub = [...cleanSub].length >= 4 ? cleanSub : `${cleanSub}专属通知`.slice(0, 12);
  const fullNewsTitle = `${officerTitle} · ${String(cardSubtitle || '专属内容推送').trim()}`;

  // 1) Try native miniprogram_notice card
  const cleanAppId = String(wxAppId || '').trim();
  if (cleanAppId) {
    const items = [];
    if (emphasisItem && emphasisItem.key && emphasisItem.value) {
      items.push({
        key: sliceChars(String(emphasisItem.key).trim(), 0, 10),
        value: sliceChars(String(emphasisItem.value).trim(), 0, 30),
      });
    }
    for (const it of Array.isArray(contentItems) ? contentItems : []) {
      if (!it?.key || !it?.value) continue;
      items.push({
        key: sliceChars(String(it.key).trim(), 0, 10),
        value: sliceChars(String(it.value).trim(), 0, 30),
      });
      if (items.length >= 6) break;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const tokenRes = await getWecomAccessToken(cfg, attempt > 0);
      if (!tokenRes.ok) break;
      try {
        const url = `https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${encodeURIComponent(tokenRes.accessToken)}`;
        const resp = await fetch(url, {
          method: 'POST',
          signal: AbortSignal.timeout(15_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            touser: String(toUser),
            msgtype: 'miniprogram_notice',
            miniprogram_notice: {
              appid: cleanAppId,
              page: String(page || 'pages/today/index').replace(/^\/+/, ''),
              title: officerTitle,
              description: safeSub,
              emphasis_first_item: Boolean(emphasisItem && items.length > 0),
              content_item: items,
            },
          }),
        });
        const data = await resp.json();
        if (data?.errcode === 0) {
          return {
            ok: true,
            mode: 'miniprogram_notice',
            title: officerTitle,
            msgid: data.msgid,
          };
        }
        if (attempt === 0 && isTokenExpiredCode(data?.errcode)) {
          continue;
        }
        console.warn(
          `[wecomAppClient] miniprogram_notice fallback (${data?.errcode}: ${data?.errmsg || ''})`
        );
        break;
      } catch (err) {
        console.warn('[wecomAppClient] miniprogram_notice exception:', err?.message);
        break;
      }
    }
  }

  // 2) Fallback to clickable rich news card when URL is available
  if (fallbackUrl) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const tokenRes = await getWecomAccessToken(cfg, attempt > 0);
      if (!tokenRes.ok) break;
      try {
        const url = `https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${encodeURIComponent(tokenRes.accessToken)}`;
        const resp = await fetch(url, {
          method: 'POST',
          signal: AbortSignal.timeout(15_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            touser: String(toUser),
            msgtype: 'news',
            agentid: agentId,
            news: {
              articles: [
                {
                  title: sliceChars(fullNewsTitle, 0, 48),
                  description: sliceChars(
                    String(fallbackText || cardSubtitle || '').replace(/\n+/g, ' '),
                    0,
                    160
                  ),
                  url: fallbackUrl,
                },
              ],
            },
          }),
        });
        const data = await resp.json();
        if (data?.errcode === 0) {
          return {
            ok: true,
            mode: 'news_card',
            title: fullNewsTitle,
            msgid: data.msgid,
          };
        }
        if (attempt === 0 && isTokenExpiredCode(data?.errcode)) {
          continue;
        }
        break;
      } catch {
        break;
      }
    }
  }

  // 3) Final graceful fallback: personalized text
  const textRes = await sendWecomAppText(
    cfg,
    toUser,
    `【${officerTitle}】\n${fallbackText || cardSubtitle}`
  );
  return {
    ...textRes,
    mode: 'text_fallback',
    title: officerTitle,
  };
}
