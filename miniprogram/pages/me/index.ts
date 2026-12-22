import { apiRequest, ensureMpLogin } from '../../utils/request';

const OCCUPATION_CATEGORIES = [
  '美业/护肤/健康',
  '穿搭/零售/线下门店',
  '白领/金融/互联网',
  '教育/咨询/专业服务',
  '餐饮/烘焙/生活服务',
  '自由职业/创业/居家',
  '其他行业',
];

const POINT_PERKS = [
  { key: 'extra_persona_refine', title: '额外昵称与人设精修 1 次', cost: 50, tag: '即时到账' },
  { key: 'hot_topic_pack', title: '热点爆款加更排稿包 1 篇', cost: 100, tag: '运营排单' },
  { key: 'deep_1v1_audit', title: '1v1 主页深度诊断复盘', cost: 200, tag: '运营排单' },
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
    boundAccounts: [] as any[],
    switchingCreatorId: '',
    unbindingAccount: false,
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
    showPerksDrawer: false,
    redeemingKey: '',
    pointPerks: POINT_PERKS,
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
      let boundAccounts = Array.isArray(data.boundAccounts) ? data.boundAccounts : [];
      if (boundAccounts.length === 0) {
        try {
          const accRes = await apiRequest('/api/mp/auth/accounts', 'GET');
          if (Array.isArray(accRes?.boundAccounts)) {
            boundAccounts = accRes.boundAccounts;
          }
        } catch {
          // ignore fallback account list error
        }
      }
      const app = getApp() as any;
      if (app?.globalData) {
        app.globalData.bound = true;
        app.globalData.creator = creator;
        app.globalData.org = data.org || null;
        app.globalData.activeCreatorId = data.activeCreatorId || creator.id || '';
        app.globalData.boundAccounts = boundAccounts;
      }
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
      const freeLeft = creator.monthlyPersonaOptimizeMonth === ym ? 0 : 1;
      const personaQuotaLeft = freeLeft + Number(creator.extraPersonaRefineCredits || 0);
      const honorTitle =
        creator.entryType === 'org' &&
        creator.orgAdmissionStatus !== 'pending_approval' &&
        creator.onboardingStatus !== 'org_removed_decision'
          ? creator.accountPlan?.orgBrandCard?.honorTitle ||
            `${creator.orgName || '品牌'} · 领航种草官`
          : '';

      this.setData({
        loading: false,
        creator,
        boundAccounts,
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
      try {
        const intent = wx.getStorageSync('__showme_me_open_section__');
        if (intent) {
          wx.removeStorageSync('__showme_me_open_section__');
          if (intent === 'prefs') {
            this.setData({ showPrefsEditor: true });
          } else if (intent === 'plan') {
            if (creator.accountPlan || creator.onboardingStatus === 'active') {
              this.onViewAccountPlan();
            } else {
              this.setData({ showPrefsEditor: true });
            }
          }
        }
      } catch {
        // ignore storage error
      }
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

  onTogglePerksDrawer() {
    this.setData({ showPerksDrawer: !this.data.showPerksDrawer });
  },

  onRedeemPerk(e: WechatMiniprogram.CustomEvent) {
    if (this.data.redeemingKey) return;
    const key = String(e.currentTarget.dataset.key || '');
    const perk = POINT_PERKS.find((p) => p.key === key);
    if (!perk) return;
    const balance = Number(this.data.microSummary.tokenBalance || 0);
    if (balance < perk.cost) {
      wx.showToast({
        title: `还差 ${perk.cost - balance} 积分即可兑换`,
        icon: 'none',
      });
      return;
    }
    wx.showModal({
      title: '确认积分兑换',
      content: `将扣除 ${perk.cost} 积分兑换「${perk.title}」？`,
      confirmColor: '#E62E2D',
      success: async (res) => {
        if (!res.confirm) return;
        this.setData({ redeemingKey: perk.key });
        try {
          await apiRequest('/api/mp/points/redeem', 'POST', { perkKey: perk.key });
          wx.showToast({
            title: perk.key === 'extra_persona_refine' ? '兑换成功，精修额度 +1' : '兑换成功，已通知运营为你安排',
            icon: 'none',
            duration: 2400,
          });
          await this.loadData();
        } catch (err: any) {
          wx.showToast({ title: err?.message || '兑换失败，请重试', icon: 'none' });
        } finally {
          this.setData({ redeemingKey: '' });
        }
      },
    });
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
        boundAccounts: (this.data.boundAccounts || []).map((a: any) =>
          a.id === nextCreator.id
            ? {
                ...a,
                name: nextCreator.name || a.name,
                avatarText: String(nextCreator.avatarText || nextCreator.name || a.avatarText || '我').slice(0, 1),
                xhsHandle: nextCreator.xhsHandle || a.xhsHandle,
                xhsAccountId: nextCreator.xhsAccountId || a.xhsAccountId,
              }
            : a
        ),
        avatarInitial: String(nextCreator.avatarText || nextCreator.name || '我').slice(0, 1),
        boundarySummary,
        showPrefsEditor: false,
      });
      const app = getApp() as any;
      if (app?.globalData) {
        app.globalData.creator = nextCreator;
        if (Array.isArray(app.globalData.boundAccounts)) {
          app.globalData.boundAccounts = this.data.boundAccounts;
        }
      }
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

  async onSelectBoundAccount(e: WechatMiniprogram.CustomEvent) {
    const targetId = String(e.currentTarget.dataset.id || '').trim();
    if (!targetId || this.data.switchingCreatorId || targetId === this.data.creator?.id) {
      return;
    }
    this.setData({ switchingCreatorId: targetId });
    try {
      const res = await apiRequest('/api/mp/auth/switch-account', 'POST', {
        creatorId: targetId,
      });
      const nextCreator = res.creator || null;
      const nextBound = Array.isArray(res.boundAccounts)
        ? res.boundAccounts
        : this.data.boundAccounts;
      const app = getApp() as any;
      if (app?.globalData) {
        app.globalData.bound = true;
        app.globalData.creator = nextCreator;
        app.globalData.org = res.org || null;
        app.globalData.activeCreatorId = res.activeCreatorId || targetId;
        app.globalData.boundAccounts = nextBound;
      }
      try {
        wx.removeStorageSync('__showme_xhs_preview__');
      } catch {
        // ignore storage cleanup error
      }
      this.setData({
        showPrefsEditor: false,
        showPerksDrawer: false,
        redeemingKey: '',
        creator: nextCreator,
        boundAccounts: nextBound,
        avatarInitial: String(nextCreator?.avatarText || nextCreator?.name || '我').slice(0, 1),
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
        tokenLedger: [],
        editOccupationCategory: '',
        editOccupationDetail: '',
        editName: nextCreator?.name || '',
        editXhsAccountId: nextCreator?.xhsAccountId || '',
        editContactPhone: nextCreator?.contactInfo || nextCreator?.wecomMobile || '',
        editCanShowFace: true,
        editCanRecordVoice: true,
        editCanShootWorkplace: true,
        boundarySummary: '',
      });
      wx.showToast({
        title: `已切换至「${nextCreator?.name || '目标账号'}」`,
        icon: 'none',
      });
      await this.loadData();
    } catch (err: any) {
      wx.showToast({ title: err?.message || '切换账号失败，请重试', icon: 'none' });
    } finally {
      this.setData({ switchingCreatorId: '' });
    }
  },

  onAddNewXhsAccount() {
    wx.navigateTo({
      url: '/pages/onboarding/index?mode=add_account',
    });
  },

  onSwitchAccount() {
    if (this.data.unbindingAccount) return;
    const hasOthers = Array.isArray(this.data.boundAccounts) && this.data.boundAccounts.length > 1;
    const currentName = this.data.creator?.name || '';
    wx.showModal({
      title: '解绑当前小红书账号',
      content: hasOthers
        ? `仅解绑当前小红书账号「${currentName}」，不影响你绑定的其他小红书账号。`
        : '解绑后将退出当前小红书账号，可重新绑定或添加其他账号。',
      confirmColor: '#C44125',
      success: async (res) => {
        if (!res.confirm) return;
        this.setData({ unbindingAccount: true });
        try {
          const unbindRes = await apiRequest('/api/mp/auth/unbind', 'POST', {
            creatorId: this.data.creator?.id || '',
          });
          const removedIds: string[] = Array.isArray(unbindRes?.removedIds)
            ? unbindRes.removedIds
            : [];
          for (const rid of removedIds) {
            try {
              wx.removeStorageSync(`showme_today_draft_${rid}`);
            } catch {
              // ignore cleanup failure
            }
          }
          const app = getApp() as any;
          if (unbindRes?.activeCreatorId) {
            const nextBound = Array.isArray(unbindRes.boundAccounts)
              ? unbindRes.boundAccounts
              : [];
            if (app?.globalData) {
              app.globalData.activeCreatorId = unbindRes.activeCreatorId;
              app.globalData.boundAccounts = nextBound;
              app.globalData.creator = null;
            }
            try {
              wx.removeStorageSync('__showme_xhs_preview__');
            } catch {
              // ignore storage cleanup error
            }
            this.setData({
              showPrefsEditor: false,
              showPerksDrawer: false,
              redeemingKey: '',
              creator: null,
              boundAccounts: nextBound,
            });
            wx.showToast({ title: '已解绑并切换至其他账号', icon: 'none' });
            await this.loadData();
            return;
          }
          app.clearAuth();
          wx.reLaunch({ url: '/pages/onboarding/index' });
        } catch (err: any) {
          wx.showToast({ title: err?.message || '解绑失败，请重试', icon: 'none' });
        } finally {
          this.setData({ unbindingAccount: false });
        }
      },
    });
  },

  onOpenOpsReview() {
    wx.navigateTo({ url: '/pages/ops-review/index' });
  },
});
