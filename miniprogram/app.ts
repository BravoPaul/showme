export interface ShowMeGlobalData {
  apiBaseUrl: string;
  fallbackApiBaseUrl: string;
  mpToken: string;
  openid: string;
  bound: boolean;
  creator: any | null;
  org: any | null;
  skipOpsAutoRedirectOnce?: boolean;
  demoCreators: Array<{
    id: string;
    name: string;
    roleTitle: string;
    orgName: string;
    xhsFollowers: number;
  }>;
}

export const PRIMARY_API_BASE = 'https://xcx.datapartage.com/showme-api';
export const FALLBACK_API_BASE = 'https://showme.datapartage.com';

App<{
  globalData: ShowMeGlobalData;
  onLaunch(): void;
  setApiBaseUrl(url: string): boolean;
  switchToFallbackBase(): boolean;
  clearAuth(): void;
}>({
  globalData: {
    apiBaseUrl: PRIMARY_API_BASE,
    fallbackApiBaseUrl: FALLBACK_API_BASE,
    mpToken: '',
    openid: '',
    bound: false,
    creator: null,
    org: null,
    skipOpsAutoRedirectOnce: false,
    demoCreators: [],
  },

  onLaunch() {
    const savedBase = wx.getStorageSync('showme_api_base');
    if (
      savedBase &&
      typeof savedBase === 'string' &&
      /^https:\/\//i.test(savedBase.trim())
    ) {
      this.globalData.apiBaseUrl = savedBase.trim().replace(/\/+$/, '');
    } else if (savedBase && /^http:\/\/127\.0\.0\.1/i.test(String(savedBase))) {
      wx.removeStorageSync('showme_api_base');
    }

    const savedToken = wx.getStorageSync('showme_mp_token');
    if (savedToken && typeof savedToken === 'string') {
      this.globalData.mpToken = savedToken;
    }
    const savedOpenId = wx.getStorageSync('showme_mp_openid');
    if (savedOpenId && typeof savedOpenId === 'string') {
      this.globalData.openid = savedOpenId;
    }
  },

  setApiBaseUrl(url: string) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (!clean) {
      this.globalData.apiBaseUrl = PRIMARY_API_BASE;
      wx.setStorageSync('showme_api_base', PRIMARY_API_BASE);
      return true;
    }
    if (!/^https?:\/\/[^/\s?#]+(?:[/:].*)?$/i.test(clean)) {
      return false;
    }
    this.globalData.apiBaseUrl = clean;
    wx.setStorageSync('showme_api_base', clean);
    return true;
  },

  switchToFallbackBase(): boolean {
    const current = this.globalData.apiBaseUrl;
    const alt =
      current === PRIMARY_API_BASE ? FALLBACK_API_BASE : PRIMARY_API_BASE;
    if (alt === current) return false;
    this.setApiBaseUrl(alt);
    return true;
  },

  clearAuth() {
    this.globalData.mpToken = '';
    this.globalData.openid = '';
    this.globalData.bound = false;
    this.globalData.creator = null;
    this.globalData.org = null;
    wx.removeStorageSync('showme_mp_token');
    wx.removeStorageSync('showme_mp_openid');
  },
});
