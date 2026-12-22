import type { ShowMeGlobalData } from '../app';

function getAppInstance(): {
  globalData: ShowMeGlobalData;
  switchToFallbackBase(): boolean;
  clearAuth(): void;
} {
  return getApp();
}

export function getApiBaseUrl(): string {
  return getAppInstance().globalData.apiBaseUrl.replace(/\/+$/, '');
}

export function resolveMediaUrl(url?: string): string {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/')) return `${getApiBaseUrl()}${url}`;
  return `${getApiBaseUrl()}/${url}`;
}

function getOrCreateDevOpenId(): string {
  let id = wx.getStorageSync('showme_dev_openid');
  if (!id || typeof id !== 'string') {
    id = `mp-dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    wx.setStorageSync('showme_dev_openid', id);
  }
  return id;
}

function isDomainListError(errMsg?: string): boolean {
  const msg = String(errMsg || '').toLowerCase();
  return msg.includes('domain list') || msg.includes('不在以下 request 合法域名') || msg.includes('合法域名');
}

type MpLoginResult = {
  mpToken: string;
  openid: string;
  bound: boolean;
  activeCreatorId?: string;
  boundAccounts?: any[];
  creator: any | null;
  org: any | null;
  demoCreators: any[];
};

let inflightLoginPromise: Promise<MpLoginResult> | null = null;

export function ensureMpLogin(forceRefresh = false): Promise<MpLoginResult> {
  const app = getAppInstance();

  if (!forceRefresh && app.globalData.mpToken) {
    return Promise.resolve({
      mpToken: app.globalData.mpToken,
      openid: app.globalData.openid,
      bound: app.globalData.bound,
      activeCreatorId: app.globalData.activeCreatorId,
      boundAccounts: app.globalData.boundAccounts,
      creator: app.globalData.creator,
      org: app.globalData.org,
      demoCreators: app.globalData.demoCreators,
    });
  }

  if (inflightLoginPromise) {
    return inflightLoginPromise;
  }

  const pending = new Promise<MpLoginResult>((resolve, reject) => {
    const doExchange = (code: string, allowDomainFailover = true) => {
      const devOpenId = getOrCreateDevOpenId();
      wx.request({
        url: `${getApiBaseUrl()}/api/mp/auth/login`,
        method: 'POST',
        header: { 'Content-Type': 'application/json' },
        data: { code, devOpenId },
        timeout: 15000,
        success: (res) => {
          if (res.statusCode >= 200 && res.statusCode < 300 && res.data?.mpToken) {
            app.globalData.mpToken = res.data.mpToken;
            app.globalData.openid = res.data.openid;
            app.globalData.bound = Boolean(res.data.bound);
            app.globalData.activeCreatorId = res.data.activeCreatorId || res.data.creator?.id || '';
            app.globalData.boundAccounts = Array.isArray(res.data.boundAccounts)
              ? res.data.boundAccounts
              : [];
            app.globalData.creator = res.data.creator || null;
            app.globalData.org = res.data.org || null;
            app.globalData.demoCreators = res.data.demoCreators || [];
            wx.setStorageSync('showme_mp_token', res.data.mpToken);
            wx.setStorageSync('showme_mp_openid', res.data.openid);
            resolve(res.data);
          } else {
            reject(new Error(res.data?.error || `登录失败 (${res.statusCode})`));
          }
        },
        fail: (err) => {
          if (allowDomainFailover && isDomainListError(err.errMsg) && app.switchToFallbackBase()) {
            wx.login({
              success: (r2) => doExchange(r2.code || 'dev_local', false),
              fail: () => doExchange('dev_local', false),
            });
            return;
          }
          reject(new Error(err.errMsg || '无法连接 ShowMe 云端服务'));
        },
      });
    };

    wx.login({
      success: (loginRes) => doExchange(loginRes.code || 'dev_local', true),
      fail: () => doExchange('dev_local', true),
    });
  });

  inflightLoginPromise = pending;
  pending.then(
    () => {
      if (inflightLoginPromise === pending) inflightLoginPromise = null;
    },
    () => {
      if (inflightLoginPromise === pending) inflightLoginPromise = null;
    }
  );
  return pending;
}

export function apiRequest<T = any>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET',
  data?: any,
  retry = true
): Promise<T> {
  const app = getAppInstance();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (app.globalData.mpToken) {
    headers.Authorization = `Bearer ${app.globalData.mpToken}`;
  }

  return new Promise((resolve, reject) => {
    wx.request<T>({
      url: `${getApiBaseUrl()}${path}`,
      method,
      header: headers,
      data,
      timeout: 30000,
      success: async (res) => {
        if (res.statusCode === 401 && retry) {
          try {
            await ensureMpLogin(true);
            const retried = await apiRequest<T>(path, method, data, false);
            resolve(retried);
          } catch (e) {
            reject(e);
          }
          return;
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
        } else {
          const msg = (res.data as any)?.error || `请求失败 (${res.statusCode})`;
          reject(new Error(msg));
        }
      },
      fail: async (err) => {
        if (retry && isDomainListError(err.errMsg) && app.switchToFallbackBase()) {
          try {
            const retried = await apiRequest<T>(path, method, data, false);
            resolve(retried);
          } catch (e) {
            reject(e);
          }
          return;
        }
        reject(new Error(err.errMsg || '网络异常，请稍后重试'));
      },
    });
  });
}

function compressImageSafe(filePath: string): Promise<string> {
  return new Promise((resolve) => {
    if (typeof wx.compressImage !== 'function') {
      resolve(filePath);
      return;
    }
    wx.compressImage({
      src: filePath,
      quality: 78,
      success: (res) => resolve(res?.tempFilePath || filePath),
      fail: () => resolve(filePath),
    });
  });
}

function readLocalFileBase64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath,
      encoding: 'base64',
      success: (res) => {
        if (typeof res.data === 'string' && res.data.length > 0) {
          resolve(res.data);
        } else {
          reject(new Error('读取本地文件为空'));
        }
      },
      fail: (err) => reject(new Error(err.errMsg || '读取本地文件失败')),
    });
  });
}

function inferFileMeta(filePath: string, category: 'images' | 'audio') {
  const clean = String(filePath || '').split('?')[0];
  const segments = clean.split('/');
  const rawName = segments[segments.length - 1] || '';
  const lower = rawName.toLowerCase();
  if (category === 'audio') {
    if (lower.endsWith('.aac')) return { filename: rawName || 'voice.aac', mimeType: 'audio/aac' };
    if (lower.endsWith('.m4a')) return { filename: rawName || 'voice.m4a', mimeType: 'audio/mp4' };
    if (lower.endsWith('.wav')) return { filename: rawName || 'voice.wav', mimeType: 'audio/wav' };
    return { filename: rawName || 'voice.mp3', mimeType: 'audio/mpeg' };
  }
  if (lower.endsWith('.png')) return { filename: rawName || 'photo.png', mimeType: 'image/png' };
  if (lower.endsWith('.webp')) return { filename: rawName || 'photo.webp', mimeType: 'image/webp' };
  return { filename: rawName || 'photo.jpg', mimeType: 'image/jpeg' };
}

export async function uploadMediaFile<T = any>(
  pathOrCategory: string,
  filePath: string,
  extra?: { durationSec?: number; filename?: string; mimeType?: string } | boolean
): Promise<T> {
  const category: 'images' | 'audio' =
    pathOrCategory === 'audio' || pathOrCategory.includes('/audio') ? 'audio' : 'images';
  const opts = typeof extra === 'object' && extra ? extra : {};
  const sourcePath = category === 'images' ? await compressImageSafe(filePath) : filePath;
  const base64Data = await readLocalFileBase64(sourcePath);
  const inferred = inferFileMeta(sourcePath, category);

  return apiRequest<T>('/api/mp/upload/base64', 'POST', {
    category,
    base64Data,
    filename: opts.filename || inferred.filename,
    mimeType: opts.mimeType || inferred.mimeType,
    durationSec: opts.durationSec,
  });
}

export function downloadMediaToTemp(url: string, indexHint = 0, retry = true): Promise<string> {
  const app = getAppInstance();
  const fullUrl = resolveMediaUrl(url);
  if (!fullUrl) {
    return Promise.reject(new Error('无效的图片地址'));
  }

  return new Promise((resolve, reject) => {
    wx.request<ArrayBuffer>({
      url: fullUrl,
      method: 'GET',
      responseType: 'arraybuffer',
      timeout: 30000,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data) {
          const baseDir = wx.env?.USER_DATA_PATH || '';
          const extMatch = /\.(png|webp|jpeg|jpg)(?:[?#]|$)/i.exec(fullUrl);
          const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
          const tempPath = `${baseDir}/showme_save_${Date.now()}_${indexHint}.${ext}`;
          const fs = wx.getFileSystemManager();
          fs.writeFile({
            filePath: tempPath,
            data: res.data,
            encoding: 'binary',
            success: () => resolve(tempPath),
            fail: (err) => reject(new Error(err.errMsg || '写入临时图片失败')),
          });
        } else {
          reject(new Error(`图片下载失败 (${res.statusCode})`));
        }
      },
      fail: async (err) => {
        if (retry && isDomainListError(err.errMsg) && app.switchToFallbackBase()) {
          try {
            const retried = await downloadMediaToTemp(url, indexHint, false);
            resolve(retried);
          } catch (e) {
            reject(e);
          }
          return;
        }
        reject(new Error(err.errMsg || '下载图片失败'));
      },
    });
  });
}

export function removeLocalTempFile(filePath: string): void {
  if (!filePath) return;
  try {
    wx.getFileSystemManager().unlink({
      filePath,
      fail: () => {},
    });
  } catch {
    // ignore cleanup error
  }
}
