import { apiRequest, ensureMpLogin } from '../../utils/request';

interface InboxItem {
  id: string;
  type: 'persona_update' | 'account_plan_update' | 'profile_drift' | 'ops_notice';
  title: string;
  content: string;
  actionTarget: 'plan' | 'profile' | 'none';
  actionLabel?: string;
  read: boolean;
  createdBy?: string;
  createdAt: string;
}

Page({
  data: {
    loading: true,
    items: [] as InboxItem[],
    unreadCount: 0,
    markingAll: false,
  },

  async onShow() {
    await this.loadInbox();
  },

  async onPullDownRefresh() {
    await this.loadInbox();
    wx.stopPullDownRefresh();
  },

  async loadInbox() {
    this.setData({ loading: true });
    try {
      await ensureMpLogin(false);
      const res = await apiRequest('/api/mp/inbox', 'GET');
      this.setData({
        loading: false,
        items: Array.isArray(res.items) ? res.items : [],
        unreadCount: Number(res.unreadCount || 0),
      });
    } catch (err: any) {
      this.setData({ loading: false });
      wx.showToast({ title: err?.message || '加载失败，请下拉重试', icon: 'none' });
    }
  },

  async onMarkAllRead() {
    if (this.data.markingAll || this.data.unreadCount <= 0) return;
    this.setData({ markingAll: true });
    try {
      const res = await apiRequest('/api/mp/inbox/read-all', 'POST', {});
      this.setData({
        items: Array.isArray(res.items) ? res.items : [],
        unreadCount: Number(res.unreadCount || 0),
      });
      wx.showToast({ title: '已全部标为已读', icon: 'success' });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '操作失败，请重试', icon: 'none' });
    } finally {
      this.setData({ markingAll: false });
    }
  },

  async onMarkSingleRead(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    if (!id) return;
    try {
      const res = await apiRequest(`/api/mp/inbox/${encodeURIComponent(id)}/ack`, 'POST', {
        action: 'mark_read',
      });
      this.setData({
        items: Array.isArray(res.items) ? res.items : [],
        unreadCount: Number(res.unreadCount || 0),
      });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '操作失败', icon: 'none' });
    }
  },

  async onTapNoticeAction(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    const target = String(e.currentTarget.dataset.target || 'none');
    if (id) {
      try {
        const res = await apiRequest(`/api/mp/inbox/${encodeURIComponent(id)}/ack`, 'POST', {
          action: 'mark_read',
        });
        this.setData({
          items: Array.isArray(res.items) ? res.items : [],
          unreadCount: Number(res.unreadCount || 0),
        });
      } catch {
        // continue navigation even if ack fails
      }
    }
    if (target === 'today') {
      wx.switchTab({ url: '/pages/today/index' });
      return;
    }
    if (target === 'xhs') {
      wx.switchTab({ url: '/pages/xhs/index' });
      return;
    }
    if (target === 'plan' || target === 'profile') {
      try {
        wx.setStorageSync('__showme_me_open_section__', target === 'profile' ? 'prefs' : 'plan');
      } catch {
        // ignore storage error
      }
      wx.switchTab({ url: '/pages/me/index' });
    }
  },

  onGoEditMyProfile() {
    try {
      wx.setStorageSync('__showme_me_open_section__', 'prefs');
    } catch {
      // ignore storage error
    }
    wx.switchTab({ url: '/pages/me/index' });
  },
});
