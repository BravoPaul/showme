import { getApiBaseUrl, resolveMediaUrl } from './request';
import type { ShowMeGlobalData } from '../app';

const ADMIN_TOKEN_STORAGE_KEY = 'showme_ops_admin_token';
const ADMIN_USER_STORAGE_KEY = 'showme_ops_admin_user';

export interface OpsAdminUser {
  id: string;
  username: string;
  displayName: string;
  role: 'super_admin' | 'operator' | 'org_manager';
  allowedOrgIds?: string[];
}

function getAppInstance(): {
  globalData: ShowMeGlobalData;
  switchToFallbackBase(): boolean;
} {
  return getApp();
}

function isDomainListError(errMsg?: string): boolean {
  const msg = String(errMsg || '').toLowerCase();
  return (
    msg.includes('domain list') ||
    msg.includes('不在以下 request 合法域名') ||
    msg.includes('合法域名')
  );
}

export function getStoredOpsAdminToken(): string {
  const val = wx.getStorageSync(ADMIN_TOKEN_STORAGE_KEY);
  return typeof val === 'string' ? val : '';
}

export function getStoredOpsAdminUser(): OpsAdminUser | null {
  const val = wx.getStorageSync(ADMIN_USER_STORAGE_KEY);
  return val && typeof val === 'object' ? (val as OpsAdminUser) : null;
}

export function saveOpsAdminSession(token: string, adminUser: OpsAdminUser): void {
  wx.setStorageSync(ADMIN_TOKEN_STORAGE_KEY, token);
  wx.setStorageSync(ADMIN_USER_STORAGE_KEY, adminUser);
}

export function clearOpsAdminSession(): void {
  wx.removeStorageSync(ADMIN_TOKEN_STORAGE_KEY);
  wx.removeStorageSync(ADMIN_USER_STORAGE_KEY);
}

export function opsAdminLogin(
  username: string,
  password: string,
  retry = true
): Promise<{ token: string; adminUser: OpsAdminUser }> {
  const app = getAppInstance();
  return new Promise((resolve, reject) => {
    wx.request<{ token: string; adminUser: OpsAdminUser; error?: string }>({
      url: `${getApiBaseUrl()}/api/auth/admin-login`,
      method: 'POST',
      header: { 'Content-Type': 'application/json' },
      data: { username, password },
      timeout: 15000,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && res.data?.token) {
          saveOpsAdminSession(res.data.token, res.data.adminUser);
          resolve({ token: res.data.token, adminUser: res.data.adminUser });
        } else {
          reject(new Error(res.data?.error || `登录失败 (${res.statusCode})`));
        }
      },
      fail: async (err) => {
        if (retry && isDomainListError(err.errMsg) && app.switchToFallbackBase()) {
          try {
            const retried = await opsAdminLogin(username, password, false);
            resolve(retried);
          } catch (e) {
            reject(e);
          }
          return;
        }
        reject(new Error(err.errMsg || '网络连接异常，请稍后重试'));
      },
    });
  });
}

export function opsApiRequest<T = any>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET',
  data?: any,
  retry = true
): Promise<T> {
  const app = getAppInstance();
  const token = getStoredOpsAdminToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return new Promise((resolve, reject) => {
    wx.request<T>({
      url: `${getApiBaseUrl()}${path}`,
      method,
      header: headers,
      data,
      timeout: 30000,
      success: (res) => {
        if (res.statusCode === 401) {
          clearOpsAdminSession();
          const authErr: any = new Error('运营登录已过期，请重新登录');
          authErr.isUnauthorized = true;
          reject(authErr);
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
            const retried = await opsApiRequest<T>(path, method, data, false);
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

function readLocalAudioBase64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath,
      encoding: 'base64',
      success: (res) => {
        if (typeof res.data === 'string' && res.data.length > 0) {
          resolve(res.data);
        } else {
          reject(new Error('录音文件为空，请重录'));
        }
      },
      fail: (err) => reject(new Error(err.errMsg || '读取录音文件失败')),
    });
  });
}

function inferAudioMeta(filePath: string): { filename: string; mimeType: string } {
  const clean = String(filePath || '').split('?')[0];
  const segments = clean.split('/');
  const rawName = segments[segments.length - 1] || '';
  const lower = rawName.toLowerCase();
  if (lower.endsWith('.aac')) return { filename: rawName || 'ops-voice.aac', mimeType: 'audio/aac' };
  if (lower.endsWith('.m4a')) return { filename: rawName || 'ops-voice.m4a', mimeType: 'audio/mp4' };
  if (lower.endsWith('.wav')) return { filename: rawName || 'ops-voice.wav', mimeType: 'audio/wav' };
  return { filename: rawName || 'ops-voice.mp3', mimeType: 'audio/mpeg' };
}

export async function uploadOpsReviewVoice(
  filePath: string,
  durationSec: number
): Promise<{
  ok: boolean;
  url: string;
  displayUrl: string;
  durationSec: number;
  transcript: string;
  asrConfigured: boolean;
  hint: string;
}> {
  const base64Data = await readLocalAudioBase64(filePath);
  const meta = inferAudioMeta(filePath);
  const res = await opsApiRequest<{
    ok: boolean;
    url: string;
    durationSec: number;
    transcript: string;
    asrConfigured: boolean;
    hint: string;
  }>('/api/admin/ops-review/voice', 'POST', {
    base64Data,
    filename: meta.filename,
    mimeType: meta.mimeType,
    durationSec,
  });

  return {
    ...res,
    displayUrl: resolveMediaUrl(res.url),
  };
}

export { resolveMediaUrl };
