import { apiRequest, ensureMpLogin } from '../../utils/request';

const OCCUPATION_CATEGORIES = [
  '美业/护肤/健康',
  '餐饮/烘焙/生活服务',
  '穿搭/零售/线下门店',
  '母婴/教育/知识博主',
  '职场/创业/专业顾问',
  '家居/宠物/兴趣生活',
];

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
    honorTitle: '',
    personaQuotaLeft: 1,
    monthlyRevenue: 0,
    microSummary: {
      tokenBalance: 0,
      materialPoolCount: 0,
      approvedTodayCount: 0,
      reviewingTodayCount: 0,
      totalApprovedAllTime: 0,
      earnedTokensToday: 0,
    },
    tokenLedger: [] as TokenLedgerItem[],
    showPrefsEditor: false,
    savingPrefs: false,
    occupationCategories: OCCUPATION_CATEGORIES,
    editOccupationCategory: '',
    editOccupationDetail: '',
    editName: '',
    editXhsAccountId: '',
    editContactPhone: '',
    editCanShowFace: true,
    editCanRecordVoice: true,
    editCanShootWorkplace: true,
    boundarySummary: '可露脸 · 可录语音 · 可拍工作现场',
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

      const bounds = creator.onboardingProfile?.boundaries || {};
      const canShowFace = bounds.canShowFace !== false;
      const canRecordVoice = bounds.canRecordVoice !== false;
      const canShootWorkplace = bounds.canShootWorkplace !== false;
      const boundarySummary = [
        canShowFace ? '可露脸' : '不露脸',
        canRecordVoice ? '可录语音' : '仅打字',
        canShootWorkplace ? '可拍现场' : '仅拍居家',
      ].join(' · ');

      const now = new Date();
      const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const personaQuotaLeft = creator.monthlyPersonaOptimizeMonth === ym ? 0 : 1;
      const honorTitle =
        creator.entryType === 'org'
          ? creator.accountPlan?.orgBrandCard?.honorTitle ||
            `${creator.orgName || '品牌'} · 领航种草官`
          : '';

      this.setData({
        loading: false,
        creator,
        avatarInitial: String(creator.avatarText || creator.name || '我').slice(0, 1),
        honorTitle,
        personaQuotaLeft,
        monthlyRevenue: Number(creator.revenueBreakdown?.totalMonthly || 0),
        microSummary: {
          tokenBalance: Number(ms.tokenBalance ?? creator.tokenBalance ?? 0),
          materialPoolCount: Number(ms.materialPoolCount ?? creator.materialPoolCount ?? 0),
          approvedTodayCount: Number(ms.approvedTodayCount || 0),
          reviewingTodayCount: Number(ms.reviewingTodayCount || 0),
          totalApprovedAllTime: Number(ms.totalApprovedAllTime ?? ms.approvedTodayCount ?? 0),
          earnedTokensToday: Number(ms.earnedTokensToday || 0),
        },
        tokenLedger,
        editOccupationCategory: creator.onboardingProfile?.occupationCategory || '',
        editOccupationDetail: creator.onboardingProfile?.occupationDetail || '',
        editName: creator.name || '',
        editXhsAccountId: creator.xhsAccountId || '',
        editContactPhone: creator.contactInfo || creator.wecomMobile || '',
        editCanShowFace: canShowFace,
        editCanRecordVoice: canRecordVoice,
        editCanShootWorkplace: canShootWorkplace,
        boundarySummary,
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

  onTogglePrefsEditor() {
    this.setData({ showPrefsEditor: !this.data.showPrefsEditor });
  },

  onInputPrefField(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field as string;
    if (!field) return;
    this.setData({ [field]: e.detail.value } as any);
  },

  onSelectPrefCategory(e: WechatMiniprogram.CustomEvent) {
    const cat = String(e.currentTarget.dataset.cat || '');
    if (!cat) return;
    this.setData({ editOccupationCategory: cat });
  },

  onTogglePrefBoundary(e: WechatMiniprogram.CustomEvent) {
    const field = e.currentTarget.dataset.field as string;
    const val = String(e.currentTarget.dataset.val) === '1';
    if (
      field === 'editCanShowFace' ||
      field === 'editCanRecordVoice' ||
      field === 'editCanShootWorkplace'
    ) {
      this.setData({ [field]: val } as any);
    }
  },

  async onSavePreferences() {
    if (this.data.savingPrefs) return;
    const name = this.data.editName.trim();
    if (!name) {
      wx.showToast({ title: '称呼不能为空', icon: 'none' });
      return;
    }
    this.setData({ savingPrefs: true });
    try {
      const res = await apiRequest('/api/mp/profile/preferences', 'PATCH', {
        name,
        xhsAccountId: this.data.editXhsAccountId.trim(),
        contactPhone: this.data.editContactPhone.trim(),
        occupationCategory: this.data.editOccupationCategory || undefined,
        occupationDetail: this.data.editOccupationDetail.trim() || undefined,
        boundaries: {
          canShowFace: this.data.editCanShowFace,
          canRecordVoice: this.data.editCanRecordVoice,
          canShootWorkplace: this.data.editCanShootWorkplace,
        },
      });
      const nextCreator = res.creator || this.data.creator;
      const boundarySummary = [
        this.data.editCanShowFace ? '可露脸' : '不露脸',
        this.data.editCanRecordVoice ? '可录语音' : '仅打字',
        this.data.editCanShootWorkplace ? '可拍现场' : '仅拍居家',
      ].join(' · ');
      this.setData({
        creator: nextCreator,
        avatarInitial: String(nextCreator.avatarText || nextCreator.name || '我').slice(0, 1),
        boundarySummary,
        showPrefsEditor: false,
      });
      wx.showToast({
        title:
          res.refreshedPendingCount > 0
            ? '已保存，今日未做任务已按新偏好刷新'
            : '资料与拍摄偏好已更新',
        icon: 'none',
        duration: 2000,
      });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '保存失败，请重试', icon: 'none' });
    } finally {
      this.setData({ savingPrefs: false });
    }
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
