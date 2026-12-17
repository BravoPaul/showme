import { apiRequest, ensureMpLogin, getApiBaseUrl } from '../../utils/request';

Page({
  data: {
    entryTab: 'account' as 'account' | 'pin',
    targetTab: 'today' as 'today' | 'xhs',
    loginAccount: '',
    loginPassword: '',
    pinCode: '',
    apiBaseUrl: '',
    showServerConfig: false,
    submitting: false,
    loadingAuth: true,
    connectionFailed: false,
    errorTip: '',
  },

  async onLoad(options?: Record<string, string>) {
    const gotoRaw = String(options?.goto || '').trim().toLowerCase();
    const targetTab: 'today' | 'xhs' = gotoRaw === 'xhs' ? 'xhs' : 'today';
    this.setData({ apiBaseUrl: getApiBaseUrl(), targetTab });
    await this.initSession();
  },

  navigateToTargetTab() {
    const url =
      this.data.targetTab === 'xhs' ? '/pages/xhs/index' : '/pages/today/index';
    wx.switchTab({ url });
  },

  async initSession() {
    this.setData({ loadingAuth: true, connectionFailed: false, errorTip: '' });
    try {
      const loginRes = await ensureMpLogin(true);
      this.setData({
        loadingAuth: false,
        connectionFailed: false,
      });
      if (loginRes.bound && loginRes.creator) {
        this.navigateToTargetTab();
      }
    } catch (err: any) {
      this.setData({
        loadingAuth: false,
        connectionFailed: true,
        errorTip: `连接后端失败（${err?.message || '请检查网络连接'}）`,
      });
    }
  },

  onSwitchEntryTab(e: WechatMiniprogram.CustomEvent) {
    const next = e.currentTarget.dataset.tab as 'account' | 'pin';
    if (!next || next === this.data.entryTab) return;
    this.setData({ entryTab: next, errorTip: '' });
  },

  onToggleServerConfig() {
    this.setData({ showServerConfig: !this.data.showServerConfig });
  },

  onInputField(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field as string;
    if (!field) return;
    this.setData({ [field]: e.detail.value } as any);
  },

  async onSaveServerUrl() {
    const app = getApp();
    const ok = app.setApiBaseUrl(this.data.apiBaseUrl);
    if (!ok) {
      wx.showToast({
        title: '请输入合法的 http:// 或 https:// 服务器地址',
        icon: 'none',
      });
      return;
    }
    wx.showToast({ title: '服务器地址已更新', icon: 'success' });
    this.setData({ showServerConfig: false });
    await this.initSession();
  },

  async onSubmitAccountLogin() {
    if (this.data.submitting) return;
    const account = this.data.loginAccount.trim();
    const password = this.data.loginPassword;
    if (!account) {
      wx.showToast({ title: '请输入运营分配的登录账号', icon: 'none' });
      return;
    }
    if (!password) {
      wx.showToast({ title: '请输入登录密码', icon: 'none' });
      return;
    }

    this.setData({ submitting: true, errorTip: '' });
    try {
      await ensureMpLogin(false);
      const res = await apiRequest('/api/mp/auth/account-login', 'POST', {
        account,
        password,
      });
      const app = getApp();
      app.globalData.bound = true;
      app.globalData.creator = res.creator;
      app.globalData.org = res.org || null;
      wx.showToast({ title: `欢迎你，${res.creator.name}`, icon: 'success' });
      setTimeout(() => {
        this.navigateToTargetTab();
      }, 300);
    } catch (err: any) {
      this.setData({ errorTip: err?.message || '登录失败，请核对账号与密码' });
      wx.showToast({ title: err?.message || '登录失败', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  async onSubmitBindPin() {
    if (this.data.submitting) return;
    const pin = this.data.pinCode.trim();
    if (!/^\d{6}$/.test(pin)) {
      wx.showToast({ title: '请输入运营提供的 6 位数字绑定码', icon: 'none' });
      return;
    }

    this.setData({ submitting: true, errorTip: '' });
    try {
      await ensureMpLogin(false);
      const res = await apiRequest('/api/mp/auth/bind-pin', 'POST', { pin });
      const app = getApp();
      app.globalData.bound = true;
      app.globalData.creator = res.creator;
      app.globalData.org = res.org || null;
      wx.showToast({ title: `欢迎你，${res.creator.name}`, icon: 'success' });
      setTimeout(() => {
        this.navigateToTargetTab();
      }, 300);
    } catch (err: any) {
      this.setData({ errorTip: err?.message || '绑定失败，请核对 6 位绑定码' });
      wx.showToast({ title: err?.message || '绑定失败', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
