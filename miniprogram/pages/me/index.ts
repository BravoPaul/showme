import { apiRequest, ensureMpLogin } from '../../utils/request';

interface TokenLedgerItem {
  id: string;
  time: string;
  delta: number;
  reason: string;
}

Page({
  data: {
    loading: true,
    creator: null as any,
    avatarInitial: '我',
    monthlyRevenue: 0,
    microSummary: {
      tokenBalance: 0,
      approvedTodayCount: 0,
      reviewingTodayCount: 0,
      totalApprovedAllTime: 0,
      earnedTokensToday: 0,
    },
    tokenLedger: [] as TokenLedgerItem[],
  },

  async onShow() {
    await this.loadData();
  },

  async onPullDownRefresh() {
    await this.loadData();
    wx.stopPullDownRefresh();
  },

  async loadData() {
    this.setData({ loading: true });
    try {
      await ensureMpLogin(false);
      const data = await apiRequest('/api/mp/today', 'GET');
      if (!data.bound) {
        wx.reLaunch({ url: '/pages/onboarding/index' });
        return;
      }

      const creator = data.creator || {};
      const ms = data.microSummary || {};
      const rawLedger: any[] = Array.isArray(creator.tokenLedger) ? creator.tokenLedger : [];
      const tokenLedger: TokenLedgerItem[] = rawLedger.slice(0, 20).map((item, idx) => ({
        id: item.id || `tl-${idx}`,
        time: item.time || '刚刚',
        delta: Number(item.delta || 0),
        reason: item.reason || '任务积分入账',
      }));

      this.setData({
        loading: false,
        creator,
        avatarInitial: String(creator.avatarText || creator.name || '我').slice(0, 1),
        monthlyRevenue: Number(creator.revenueBreakdown?.totalMonthly || 0),
        microSummary: {
          tokenBalance: Number(ms.tokenBalance ?? creator.tokenBalance ?? 0),
          approvedTodayCount: Number(ms.approvedTodayCount || 0),
          reviewingTodayCount: Number(ms.reviewingTodayCount || 0),
          totalApprovedAllTime: Number(ms.totalApprovedAllTime ?? ms.approvedTodayCount ?? 0),
          earnedTokensToday: Number(ms.earnedTokensToday || 0),
        },
        tokenLedger,
      });
    } catch (err: any) {
      this.setData({ loading: false });
      wx.showToast({ title: err?.message || '载入失败，请下拉重试', icon: 'none' });
    }
  },

  onViewAccountPlan() {
    wx.navigateTo({
      url: '/pages/onboarding/index?mode=view_plan',
    });
  },

  onSwitchAccount() {
    wx.showModal({
      title: '切换登录账号',
      content: '退出当前账号后，可重新通过微信登录或切换其他创作者身份。',
      confirmColor: '#E62E2D',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await apiRequest('/api/mp/auth/unbind', 'POST', {});
        } catch {
          // ignore
        }
        const app = getApp();
        app.clearAuth();
        wx.reLaunch({ url: '/pages/onboarding/index' });
      },
    });
  },
});
