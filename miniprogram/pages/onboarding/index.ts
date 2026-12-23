import {
  apiRequest,
  ensureMpLogin,
  getApiBaseUrl,
  resolveMediaUrl,
} from '../../utils/request';
import {
  clearOpsAdminSession,
  getStoredOpsAdminToken,
  getStoredOpsAdminUser,
  opsAdminLogin,
} from '../../utils/opsRequest';

const OCCUPATION_CATEGORIES = [
  '美业/护肤/健康',
  '穿搭/零售/线下门店',
  '白领/金融/互联网',
  '教育/咨询/专业服务',
  '餐饮/烘焙/生活服务',
  '自由职业/创业/居家',
  '其他行业',
];

const STRENGTH_OPTIONS = [
  '长得好看 / 上镜颜值在线',
  '身材好 / 审美在线会穿搭',
  '嘴皮子溜 / 声音好听能唠',
  '本职工作有专业干货经验',
  '很会挑东西 / 爱研究避坑省钱',
  '生活巧手（做饭/收纳/布置审美）',
  '暂时说不上来（交给平台挖掘包装）',
];

const FOLLOWER_GOAL_OPTIONS = ['1 万粉', '5 万粉', '10 万粉', '50 万+', '其他'];
const INCOME_GOAL_OPTIONS = ['5千–1万 / 月', '1万–3万 / 月', '3万–5万 / 月', '5万+ / 月', '其他'];
const LIVE_STREAM_OPTIONS = [
  '非常希望，想纳入后续规划',
  '先做好笔记和商单，后面再看',
  '暂不考虑，专注图文与接广',
];

type OnboardingStage =
  | 'wizard'
  | 'diagnosis_report'
  | 'confirm_plan'
  | 'view_active_plan'
  | 'org_transfer_confirm'
  | 'org_pending_wait';

function extractCleanXhsInput(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const shortLink = s.match(/https?:\/\/(?:www\.)?xhslink\.com\/[^\s，。！？；,;"'<>]+/i);
  if (shortLink) return shortLink[0].replace(/[，。！？、；：)\]】》]+$/, '');
  const fullLink = s.match(/https?:\/\/(?:www\.)?xiaohongshu\.com\/user\/profile\/[a-zA-Z0-9]+[^\s，。！？；,;"'<>]*/i);
  if (fullLink) return fullLink[0].replace(/[，。！？、；：)\]】》]+$/, '');
  const idMatch = s.match(/小红书号\s*[：:]\s*([a-zA-Z0-9_.-]{3,36})/);
  if (idMatch) return idMatch[1];
  return s;
}

Page({
  data: {
    loadingAuth: true,
    connectionFailed: false,
    errorTip: '',
    targetTab: 'today' as 'today' | 'xhs',
    viewPlanMode: false,
    editMode: false,
    reenterOrgMode: false,
    addAccountMode: false,

    stage: 'wizard' as OnboardingStage,
    wizardStep: 1 as 1 | 2 | 3,
    entryPanel: 'register' as 'register' | 'login',
    enteringDemo: false,

    // Step 1: identity fork (default to individual so solo bloggers are not forced to enter orgCode)
    entryType: 'individual' as 'org' | 'individual',
    onboardingMode: 'standard' as 'standard' | 'mcn_blogger_goals',
    orgCode: '',
    verifiedOrgName: '',
    orgLockedByInvite: false,
    inviteOrgInfo: null as any,
    inviteOrgCode: '',
    inviteSceneRaw: '',
    transferringOrg: false,
    creatorName: '',

    // Step 3 (mcn_blogger_goals personalized icebreaker)
    followerGoalOptions: FOLLOWER_GOAL_OPTIONS,
    incomeGoalOptions: INCOME_GOAL_OPTIONS,
    liveStreamOptions: LIVE_STREAM_OPTIONS,
    selectedFollowerOption: '',
    customFollowerGoal: '',
    selectedIncomeOption: '',
    customIncomeGoal: '',
    liveStreamPlan: '',

    // Step 2: existing XHS fork
    hasXhsAccount: true,
    xhsAccountInput: '',
    cleanedXhsPreview: '',
    contactPhone: '',

    // Step 3: preferences & boundaries (require explicit category tap; privacy-safe conservative defaults)
    occupationCategories: OCCUPATION_CATEGORIES,
    occupationCategory: '',
    occupationDetail: '',
    strengthItems: STRENGTH_OPTIONS.map((label) => ({ label, selected: false })),
    canShowFace: false,
    canRecordVoice: true,
    canShootWorkplace: false,

    // Diagnosis report & Zero-PIN WeCom bind
    creator: null as any,
    org: null as any,
    diagnosis: null as any,
    accountPlan: null as any,
    wecomBind: {
      bound: false,
      showBindCard: false,
      wecomUserId: '',
      mobile: '',
      bindTitle: '添加专属内容官，进度随时同步',
      bindDesc: '关联手机号并长按识别专属顾问企业微信二维码，笔记就绪与调整建议随时沟通',
      step2ButtonText: '点开二维码长按 1 秒添加专属顾问',
      pluginQrUrl: '',
      pluginQrDisplayUrl: '',
      pluginQrPosterDisplayUrl: '',
      bindPin: '',
    },
    manualMobile: '',
    showManualPhone: false,
    showFallbackPin: false,
    bindingPhone: false,
    unlockingBlueprint: false,

    // Plan confirmation & revision & monthly optimize (v2.4.0)
    showRevisionBox: false,
    revisionFeedback: '',
    respondingPlan: false,
    activeNicknameIdx: 0,
    currentSuggestedNickname: '',
    personaQuotaLeft: 1,
    showOptimizeBox: false,
    optimizeNote: '',
    requestingOptimize: false,

    // Backfill XHS ID (for 0-start active accounts)
    backfillXhsId: '',
    backfillXhsHandle: '',
    savingBackfill: false,

    // Legacy account/PIN collapsed drawer
    showLegacyLogin: false,
    legacyTab: 'account' as 'account' | 'pin',
    loginAccount: '',
    loginPassword: '',
    pinCode: '',

    // Server config & discreet ops shortcut (3 taps -> ops entry, 5 taps -> server config)
    apiBaseUrl: '',
    showOpsSecretEntry: false,
    showServerConfig: false,
    devTapCount: 0,
    submitting: false,
  },

  pollTimer: 0 as number,
  pageVisible: false as boolean,
  skipOpsAutoRedirect: false as boolean,
  requestedEditStep: 1 as 1 | 2 | 3,

  async onLoad(options?: Record<string, string>) {
    const gotoRaw = String(options?.goto || '').trim().toLowerCase();
    const targetTab: 'today' | 'xhs' = gotoRaw === 'xhs' ? 'xhs' : 'today';
    const viewPlanMode =
      String(options?.mode || '').trim() === 'view_plan' ||
      String(options?.viewPlan || '').trim() === '1';
    const editMode = String(options?.edit || '').trim() === '1';
    const reenterOrgMode = String(options?.reenterOrg || '').trim() === '1';
    const addAccountMode = String(options?.mode || '').trim() === 'add_account';
    const app = getApp() as any;
    const skipFromGlobal = Boolean(app?.globalData?.skipOpsAutoRedirectOnce);
    if (app?.globalData) {
      app.globalData.skipOpsAutoRedirectOnce = false;
    }
    this.skipOpsAutoRedirect =
      skipFromGlobal ||
      String(options?.skipOps || '').trim() === '1' ||
      String(options?.skipOpsAuto || '').trim() === '1' ||
      viewPlanMode ||
      editMode ||
      reenterOrgMode ||
      addAccountMode;
    const stepRaw = Number(options?.step || 0);
    const wizardStep: 1 | 2 | 3 = stepRaw === 2 ? 2 : stepRaw === 3 ? 3 : 1;
    this.requestedEditStep = wizardStep;
    let inviteOrgCode = String(options?.orgCode || '').trim();
    const inviteSceneRaw = String(options?.scene || '').trim();
    if (!inviteOrgCode && inviteSceneRaw) {
      let decodedScene = inviteSceneRaw;
      try {
        decodedScene = decodeURIComponent(inviteSceneRaw);
      } catch {
        decodedScene = inviteSceneRaw;
      }
      if (decodedScene.startsWith('o=')) {
        inviteOrgCode = decodedScene.slice(2).trim();
      } else if (!decodedScene.startsWith('i=')) {
        inviteOrgCode = decodedScene.trim();
      }
    }
    const isOrgInvite =
      Boolean(inviteOrgCode) ||
      Boolean(inviteSceneRaw) ||
      String(options?.entry || '').trim() === 'org';
    if (isOrgInvite) {
      this.skipOpsAutoRedirect = true;
    }
    this.setData({
      apiBaseUrl: getApiBaseUrl(),
      targetTab,
      viewPlanMode,
      editMode,
      reenterOrgMode,
      addAccountMode,
      inviteOrgCode: isOrgInvite ? inviteOrgCode : '',
      inviteSceneRaw: isOrgInvite ? inviteSceneRaw : '',
      ...(editMode ? { wizardStep } : {}),
    });
    await this.initSession();
  },

  onShow() {
    this.pageVisible = true;
    if (this.data.stage === 'diagnosis_report' && !this.data.loadingAuth) {
      this.pollOnboardingState(true);
    }
  },

  onHide() {
    this.pageVisible = false;
    this.clearPollTimer();
  },

  onUnload() {
    this.pageVisible = false;
    this.clearPollTimer();
  },

  clearPollTimer() {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = 0;
    }
  },

  scheduleReportPoll() {
    this.clearPollTimer();
    if (!this.pageVisible || this.data.stage !== 'diagnosis_report') return;
    const isFetchingDiag = this.data.diagnosis?.status === 'fetching';
    const needWecomBind = !this.data.wecomBind.bound;
    const needOrgWait =
      this.data.creator?.entryType === 'org' &&
      this.data.creator?.orgAdmissionStatus === 'pending_approval';
    if (!isFetchingDiag && !needWecomBind && !needOrgWait) return;
    const delayMs = isFetchingDiag ? 3000 : 5000;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = 0;
      if (!this.pageVisible || this.data.stage !== 'diagnosis_report') return;
      this.pollOnboardingState(true);
    }, delayMs);
  },

  navigateToTargetTab() {
    const url =
      this.data.targetTab === 'xhs' ? '/pages/xhs/index' : '/pages/today/index';
    wx.switchTab({ url });
  },

  async resolveInviteOrgIfPresent() {
    const code = this.data.inviteOrgCode;
    const scene = this.data.inviteSceneRaw;
    if (!code && !scene) return null;
    try {
      const qs = code
        ? `orgCode=${encodeURIComponent(code)}`
        : `scene=${encodeURIComponent(scene)}`;
      const res = await apiRequest(`/api/mp/onboarding/org-by-code?${qs}`, 'GET');
      if (res?.ok && res.org?.id) {
        return res.org;
      }
    } catch {
      // ignore invalid org invite gracefully
    }
    return null;
  },

  applyOnboardingState(stateRes: any, fromSubmit = false) {
    const creator = stateRes?.creator || null;
    const org = stateRes?.org || null;
    const status = stateRes?.onboardingStatus || (creator ? 'active' : null);
    const rawQr = stateRes?.wecomBind?.pluginQrUrl || '';
    const rawPoster = stateRes?.wecomBind?.pluginQrPosterUrl || '';
    const wecomBind = {
      bound: Boolean(stateRes?.wecomBind?.bound),
      showBindCard: stateRes?.wecomBind?.showBindCard !== false && Boolean(rawQr),
      wecomUserId: stateRes?.wecomBind?.wecomUserId || '',
      mobile: stateRes?.wecomBind?.mobile || '',
      bindTitle: stateRes?.wecomBind?.bindTitle || '添加专属内容官，进度随时同步',
      bindDesc:
        stateRes?.wecomBind?.bindDesc ||
        '关联手机号并长按识别专属顾问企业微信二维码，笔记就绪与调整建议随时沟通',
      step2ButtonText:
        stateRes?.wecomBind?.step2ButtonText || '点开二维码长按 1 秒添加专属顾问',
      pluginQrUrl: rawQr,
      pluginQrDisplayUrl: rawQr ? resolveMediaUrl(rawQr) : '',
      pluginQrPosterDisplayUrl: rawPoster
        ? resolveMediaUrl(rawPoster)
        : rawQr
          ? resolveMediaUrl(rawQr)
          : '',
      bindPin: stateRes?.wecomBind?.bindPin || '',
    };

    if (this.data.addAccountMode && !fromSubmit) {
      this.clearPollTimer();
      const inviteOrg = this.data.inviteOrgInfo;
      const hasInvite = Boolean(inviteOrg && inviteOrg.id);
      const inviteMode: 'standard' | 'mcn_blogger_goals' =
        hasInvite && (inviteOrg.onboardingMode === 'mcn_blogger_goals' || inviteOrg.orgType === 'mcn')
          ? 'mcn_blogger_goals'
          : 'standard';
      this.setData({
        loadingAuth: false,
        connectionFailed: false,
        stage: 'wizard',
        wizardStep: 1,
        entryPanel: 'register',
        creator: null,
        org: hasInvite ? inviteOrg : null,
        diagnosis: null,
        accountPlan: null,
        wecomBind,
        entryType: hasInvite ? 'org' : 'individual',
        onboardingMode: inviteMode,
        orgCode: hasInvite ? inviteOrg.inviteToken || this.data.inviteOrgCode : '',
        verifiedOrgName: hasInvite ? inviteOrg.orgName || '' : '',
        orgLockedByInvite: hasInvite,
        creatorName: '',
        hasXhsAccount: true,
        xhsAccountInput: '',
        cleanedXhsPreview: '',
        contactPhone: '',
      });
      return;
    }
    if (this.data.addAccountMode && fromSubmit) {
      this.setData({ addAccountMode: false });
    }

    if (this.data.editMode && creator && status !== 'active') {
      this.clearPollTimer();
      const prof = creator.onboardingProfile || {};
      const selectedStrengths = new Set<string>(Array.isArray(prof.strengths) ? prof.strengths : []);
      const orgMode: 'standard' | 'mcn_blogger_goals' =
        prof.mode === 'mcn_blogger_goals' || org?.onboardingMode === 'mcn_blogger_goals' || org?.orgType === 'mcn'
          ? 'mcn_blogger_goals'
          : 'standard';
      const goals = prof.bloggerGoals || null;
      const gf = String(goals?.targetFollowers || '').trim();
      const gi = String(goals?.targetMonthlyAdIncome || '').trim();
      const gl = String(goals?.liveStreamPlan || '').trim();
      const isStdFollower = FOLLOWER_GOAL_OPTIONS.includes(gf) && gf !== '其他';
      const isStdIncome = INCOME_GOAL_OPTIONS.includes(gi) && gi !== '其他';
      const stepParam = this.requestedEditStep || 1;
      this.setData({
        loadingAuth: false,
        connectionFailed: false,
        stage: 'wizard',
        wizardStep: stepParam,
        entryPanel: 'register',
        entryType: this.data.reenterOrgMode || creator.entryType === 'org' ? 'org' : 'individual',
        onboardingMode: this.data.reenterOrgMode ? 'standard' : orgMode,
        orgCode: this.data.reenterOrgMode ? '' : org?.inviteToken || this.data.orgCode,
        verifiedOrgName: this.data.reenterOrgMode ? '' : org?.orgName || '',
        creatorName: creator.name || '',
        hasXhsAccount: orgMode === 'mcn_blogger_goals' ? (creator.hasXhsAccount !== false) : Boolean(creator.hasXhsAccount),
        xhsAccountInput: creator.xhsAccountId || '',
        cleanedXhsPreview: '',
        contactPhone: creator.contactInfo || creator.wecomMobile || '',
        occupationCategory: prof.occupationCategory || '',
        occupationDetail: prof.occupationDetail || '',
        strengthItems: STRENGTH_OPTIONS.map((label) => ({
          label,
          selected: selectedStrengths.has(label),
        })),
        canShowFace: Boolean(prof.boundaries?.canShowFace ?? (orgMode === 'mcn_blogger_goals' ? false : true)),
        canRecordVoice: Boolean(prof.boundaries?.canRecordVoice ?? true),
        canShootWorkplace: Boolean(prof.boundaries?.canShootWorkplace ?? true),
        selectedFollowerOption: gf ? (isStdFollower ? gf : '其他') : '',
        customFollowerGoal: gf && !isStdFollower ? gf : '',
        selectedIncomeOption: gi ? (isStdIncome ? gi : '其他') : '',
        customIncomeGoal: gi && !isStdIncome ? gi : '',
        liveStreamPlan: gl,
        creator,
        org,
        wecomBind,
      });
      return;
    }

    // v3.2.0 Module 0: Handle invite link / QR code entry & 3 edge cases before normal auto-redirects
    const inviteOrg = this.data.inviteOrgInfo;
    if (inviteOrg && inviteOrg.id && !this.data.viewPlanMode) {
      if (creator) {
        // Edge case 3: Already an approved member of the same org -> jump right into workspace / Agent
        if (
          creator.orgId === inviteOrg.id &&
          creator.orgAdmissionStatus === 'approved' &&
          status === 'active'
        ) {
          this.clearPollTimer();
          wx.showToast({ title: `欢迎回到${inviteOrg.orgName}`, icon: 'none' });
          this.navigateToTargetTab();
          return;
        }
        // Edge case 2: Already pending approval for the same org -> show friendly waiting card
        if (
          creator.orgId === inviteOrg.id &&
          creator.orgAdmissionStatus === 'pending_approval'
        ) {
          this.clearPollTimer();
          this.setData({
            loadingAuth: false,
            connectionFailed: false,
            stage: 'org_pending_wait',
            creator,
            org: inviteOrg,
            wecomBind,
          });
          return;
        }
        // Edge case 1: Check ALL bound accounts for this org before prompting transfer!
        const allBound: any[] = Array.isArray(stateRes?.boundAccounts) ? stateRes.boundAccounts : [];
        const existingSameOrg = allBound.find((a) => a && a.orgId === inviteOrg.id);
        if (existingSameOrg && existingSameOrg.id !== creator.id) {
          this.clearPollTimer();
          wx.showToast({
            title: `你已有账号「${existingSameOrg.name}」在该机构，可在「我的」中直接切换`,
            icon: 'none',
            duration: 2800,
          });
          this.navigateToTargetTab();
          return;
        }
        if (creator.orgId !== inviteOrg.id) {
          this.clearPollTimer();
          this.setData({
            loadingAuth: false,
            connectionFailed: false,
            stage: 'org_transfer_confirm',
            creator,
            org,
            verifiedOrgName: inviteOrg.orgName,
            orgCode: inviteOrg.inviteToken || this.data.inviteOrgCode,
            wecomBind,
          });
          return;
        }
      } else {
        // Fresh user clicking invite -> lock org code & show org name without manual typing!
        const inviteMode: 'standard' | 'mcn_blogger_goals' =
          inviteOrg.onboardingMode === 'mcn_blogger_goals' || inviteOrg.orgType === 'mcn'
            ? 'mcn_blogger_goals'
            : 'standard';
        this.setData({
          entryPanel: 'register',
          entryType: 'org',
          onboardingMode: inviteMode,
          hasXhsAccount: inviteMode === 'mcn_blogger_goals' ? true : this.data.hasXhsAccount,
          orgCode: inviteOrg.inviteToken || this.data.inviteOrgCode,
          verifiedOrgName: inviteOrg.orgName || '',
          orgLockedByInvite: true,
        });
      }
    }

    if (creator?.entryType === 'org' && !this.data.viewPlanMode) {
      this.clearPollTimer();
      this.navigateToTargetTab();
      return;
    }

    if ((status === 'org_removed_decision' || creator?.orgRemovedNotice) && !this.data.editMode) {
      this.clearPollTimer();
      this.navigateToTargetTab();
      return;
    }

    const computeBlueprintMeta = (c: any) => {
      const plan = c?.accountPlan || null;
      const nicks: string[] = Array.isArray(plan?.starterKit?.suggestedNicknames)
        ? plan.starterKit.suggestedNicknames
        : [];
      const now = new Date();
      const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const freeLeft = c?.monthlyPersonaOptimizeMonth === ym ? 0 : 1;
      const quotaLeft = freeLeft + Number(c?.extraPersonaRefineCredits || 0);
      return {
        activeNicknameIdx: 0,
        currentSuggestedNickname: nicks[0] || String(c?.xhsHandle || '').replace(/^@/, '') || c?.name || '',
        personaQuotaLeft: quotaLeft,
      };
    };

    if (status === 'active' && creator) {
      if (this.data.viewPlanMode) {
        this.clearPollTimer();
        this.setData({
          loadingAuth: false,
          connectionFailed: false,
          stage: 'view_active_plan',
          creator,
          org,
          diagnosis: creator.xhsDiagnosis || null,
          accountPlan: creator.accountPlan || null,
          wecomBind,
          backfillXhsId: creator.xhsAccountId || '',
          backfillXhsHandle: String(creator.xhsHandle || '').replace(/^@/, ''),
          ...computeBlueprintMeta(creator),
        });
        return;
      }
      this.clearPollTimer();
      this.navigateToTargetTab();
      return;
    }

    if (status === 'plan_sent' && creator?.accountPlan) {
      this.clearPollTimer();
      this.setData({
        loadingAuth: false,
        connectionFailed: false,
        stage: 'confirm_plan',
        creator,
        org,
        diagnosis: creator.xhsDiagnosis || null,
        accountPlan: creator.accountPlan,
        wecomBind,
        ...computeBlueprintMeta(creator),
      });
      return;
    }

    if (status === 'pending_org_approval' && creator) {
      this.clearPollTimer();
      this.setData({
        loadingAuth: false,
        connectionFailed: false,
        stage: 'org_pending_wait',
        creator,
        org,
        wecomBind,
      });
      return;
    }

    if ((status === 'pending_plan' || status === 'revision_requested') && creator) {
      this.setData({
        loadingAuth: false,
        connectionFailed: false,
        stage: 'diagnosis_report',
        creator,
        org,
        diagnosis: creator.xhsDiagnosis || null,
        accountPlan: creator.accountPlan || null,
        wecomBind,
        manualMobile: this.data.manualMobile || wecomBind.mobile || '',
      });
      if (
        status === 'pending_plan' &&
        !fromSubmit &&
        creator.entryType !== 'org' &&
        wecomBind.bound &&
        this.data.diagnosis?.status !== 'fetching' &&
        !this.data.unlockingBlueprint
      ) {
        this.clearPollTimer();
        this.triggerUnlockBlueprint();
        return;
      }
      this.scheduleReportPoll();
      return;
    }

    this.clearPollTimer();
    const opsToken = getStoredOpsAdminToken();
    const opsUser = getStoredOpsAdminUser();
    if (!this.skipOpsAutoRedirect && opsToken && opsUser?.role !== 'org_manager') {
      wx.reLaunch({ url: '/pages/ops-review/index' });
      return;
    }
    this.setData({
      loadingAuth: false,
      connectionFailed: false,
      stage: 'wizard',
      creator: null,
      org: null,
      diagnosis: null,
      accountPlan: null,
      wecomBind,
    });
  },

  async initSession() {
    this.setData({ loadingAuth: true, connectionFailed: false, errorTip: '' });
    try {
      await ensureMpLogin(true);
      const [inviteOrg, stateRes] = await Promise.all([
        this.resolveInviteOrgIfPresent(),
        apiRequest('/api/mp/onboarding/state', 'GET'),
      ]);
      if (inviteOrg) {
        this.setData({ inviteOrgInfo: inviteOrg });
      }
      this.applyOnboardingState(stateRes);
    } catch (err: any) {
      this.setData({
        loadingAuth: false,
        connectionFailed: true,
        errorTip: `连接后端失败（${err?.message || '请检查网络连接'}）`,
      });
    }
  },

  async pollOnboardingState(silent = true) {
    try {
      const stateRes = await apiRequest('/api/mp/onboarding/state', 'GET');
      this.applyOnboardingState(stateRes);
    } catch {
      if (!silent) {
        wx.showToast({ title: '刷新状态失败，请稍后重试', icon: 'none' });
      }
    }
  },

  onRefreshState() {
    this.pollOnboardingState(false);
  },

  onGoHomePending() {
    wx.switchTab({ url: '/pages/today/index' });
  },

  // ============ Wizard Step 1-3 Handlers ============
  onSelectEntryType(e: WechatMiniprogram.CustomEvent) {
    const val = e.currentTarget.dataset.type as 'org' | 'individual';
    if (!val) return;
    this.setData({ entryType: val, onboardingMode: 'standard', errorTip: '', verifiedOrgName: '' });
  },

  onToggleHasXhsLink() {
    this.setData({ hasXhsAccount: !this.data.hasXhsAccount, errorTip: '' });
  },

  onSelectFollowerGoal(e: WechatMiniprogram.CustomEvent) {
    const val = String(e.currentTarget.dataset.val || '');
    if (!val) return;
    this.setData({ selectedFollowerOption: val, errorTip: '' });
  },

  onSelectIncomeGoal(e: WechatMiniprogram.CustomEvent) {
    const val = String(e.currentTarget.dataset.val || '');
    if (!val) return;
    this.setData({ selectedIncomeOption: val, errorTip: '' });
  },

  onSelectLiveStreamPlan(e: WechatMiniprogram.CustomEvent) {
    const val = String(e.currentTarget.dataset.val || '');
    if (!val) return;
    this.setData({ liveStreamPlan: val, errorTip: '' });
  },

  onEditGoalsFromWait() {
    const creator = this.data.creator;
    const prof = creator?.onboardingProfile || {};
    const goals = prof.bloggerGoals || null;
    const gf = String(goals?.targetFollowers || '').trim();
    const gi = String(goals?.targetMonthlyAdIncome || '').trim();
    const gl = String(goals?.liveStreamPlan || '').trim();
    const isStdFollower = FOLLOWER_GOAL_OPTIONS.includes(gf) && gf !== '其他';
    const isStdIncome = INCOME_GOAL_OPTIONS.includes(gi) && gi !== '其他';
    this.setData({
      stage: 'wizard',
      wizardStep: 3,
      entryPanel: 'register',
      editMode: true,
      onboardingMode: prof.mode === 'mcn_blogger_goals' || this.data.org?.orgType === 'mcn' ? 'mcn_blogger_goals' : 'standard',
      entryType: 'org',
      orgCode: this.data.org?.inviteToken || this.data.orgCode,
      verifiedOrgName: this.data.org?.orgName || this.data.verifiedOrgName,
      creatorName: creator?.name || this.data.creatorName,
      hasXhsAccount: creator?.hasXhsAccount !== false,
      xhsAccountInput: creator?.xhsAccountId || this.data.xhsAccountInput,
      canShowFace: Boolean(prof.boundaries?.canShowFace ?? this.data.canShowFace),
      selectedFollowerOption: gf ? (isStdFollower ? gf : '其他') : '',
      customFollowerGoal: gf && !isStdFollower ? gf : '',
      selectedIncomeOption: gi ? (isStdIncome ? gi : '其他') : '',
      customIncomeGoal: gi && !isStdIncome ? gi : '',
      liveStreamPlan: gl,
      errorTip: '',
    });
  },

  onSelectHasXhs(e: WechatMiniprogram.CustomEvent) {
    const has = String(e.currentTarget.dataset.has) === '1';
    this.setData({ hasXhsAccount: has, errorTip: '' });
  },

  onSelectOccupationCategory(e: WechatMiniprogram.CustomEvent) {
    const cat = String(e.currentTarget.dataset.cat || '');
    if (!cat) return;
    this.setData({ occupationCategory: cat, errorTip: '' });
  },

  onToggleStrength(e: WechatMiniprogram.CustomEvent) {
    const idx = Number(e.currentTarget.dataset.index);
    if (Number.isNaN(idx)) return;
    const next = this.data.strengthItems.map((item, i) =>
      i === idx ? { ...item, selected: !item.selected } : item
    );
    this.setData({ strengthItems: next, errorTip: '' });
  },

  onToggleBoundary(e: WechatMiniprogram.CustomEvent) {
    const field = String(e.currentTarget.dataset.field || '');
    const val = String(e.currentTarget.dataset.val) === '1';
    if (field === 'canShowFace' || field === 'canRecordVoice' || field === 'canShootWorkplace') {
      this.setData({ [field]: val } as any);
    }
  },

  onInputField(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = e.currentTarget.dataset.field as string;
    if (!field) return;
    const rawVal = e.detail.value;
    if (field === 'xhsAccountInput') {
      const cleaned = extractCleanXhsInput(rawVal);
      const changed = Boolean(cleaned && cleaned !== rawVal.trim());
      this.setData({
        xhsAccountInput: changed ? cleaned : rawVal,
        cleanedXhsPreview: changed ? cleaned : '',
        errorTip: '',
      });
      return;
    }
    this.setData({ [field]: rawVal, errorTip: '' } as any);
  },

  async onNextFromStep1() {
    if (this.data.submitting) return;
    const name = this.data.creatorName.trim();
    if (!name) {
      wx.showToast({ title: '请先填写你的称呼或姓名', icon: 'none' });
      return;
    }
    if (this.data.entryType === 'org') {
      const code = this.data.orgCode.trim();
      if (!code) {
        wx.showToast({ title: '请输入合作机构发放的机构码', icon: 'none' });
        return;
      }
      this.setData({ submitting: true, errorTip: '' });
      try {
        const res = await apiRequest('/api/mp/onboarding/verify-org', 'POST', {
          orgCode: code,
          name,
        });
        const mode: 'standard' | 'mcn_blogger_goals' =
          res.org?.onboardingMode === 'mcn_blogger_goals' || res.org?.orgType === 'mcn'
            ? 'mcn_blogger_goals'
            : 'standard';
        this.setData({
          verifiedOrgName: res.org?.orgName || '',
          onboardingMode: mode,
          hasXhsAccount: mode === 'mcn_blogger_goals' ? true : this.data.hasXhsAccount,
          wizardStep: 2,
        });
      } catch (err: any) {
        this.setData({ errorTip: err?.message || '机构码无效，请向机构负责人核对' });
        wx.showToast({ title: err?.message || '机构码无效', icon: 'none' });
      } finally {
        this.setData({ submitting: false });
      }
      return;
    }
    this.setData({ wizardStep: 2, errorTip: '' });
  },

  onNextFromStep2() {
    if (this.data.hasXhsAccount && !this.data.xhsAccountInput.trim()) {
      wx.showToast({ title: '请粘贴你的小红书号或主页分享链接', icon: 'none' });
      return;
    }
    const phone = this.data.contactPhone.trim();
    if (phone && !/^1[3-9]\d{9}$/.test(phone)) {
      const msg = '手机号格式不正确，请填写 11 位手机号或留空';
      this.setData({ errorTip: msg });
      wx.showToast({ title: msg, icon: 'none' });
      return;
    }
    this.setData({ wizardStep: 3, errorTip: '' });
  },

  async onAddNewAccountForInviteOrg() {
    const inviteOrg = this.data.inviteOrgInfo;
    if (!inviteOrg || !inviteOrg.id) return;
    const inviteMode: 'standard' | 'mcn_blogger_goals' =
      inviteOrg.onboardingMode === 'mcn_blogger_goals' || inviteOrg.orgType === 'mcn'
        ? 'mcn_blogger_goals'
        : 'standard';
    this.setData({
      addAccountMode: true,
      stage: 'wizard',
      wizardStep: 1,
      entryPanel: 'register',
      entryType: 'org',
      onboardingMode: inviteMode,
      orgCode: inviteOrg.inviteToken || this.data.inviteOrgCode,
      verifiedOrgName: inviteOrg.orgName || '',
      orgLockedByInvite: true,
      org: inviteOrg,
      creator: null,
      creatorName: '',
      hasXhsAccount: true,
      xhsAccountInput: '',
      cleanedXhsPreview: '',
      contactPhone: '',
      errorTip: '',
    });
  },

  async onConfirmOrgTransfer() {
    if (this.data.transferringOrg) return;
    const code = this.data.inviteOrgInfo?.inviteToken || this.data.inviteOrgCode || this.data.orgCode;
    if (!code) return;
    this.setData({ transferringOrg: true });
    try {
      const res = await apiRequest('/api/mp/onboarding/apply-org-transfer', 'POST', {
        orgCode: code,
      });
      const app = getApp() as any;
      if (app?.globalData && Array.isArray(res.boundAccounts)) {
        app.globalData.boundAccounts = res.boundAccounts;
      }
      if (res.alreadyMember) {
        this.navigateToTargetTab();
        return;
      }
      this.setData({
        stage: 'org_pending_wait',
        creator: res.creator || this.data.creator,
        org: res.org || this.data.inviteOrgInfo,
      });
      wx.showToast({ title: '已提交转入申请，等待管理员确认', icon: 'none' });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '提交申请失败', icon: 'none' });
    } finally {
      this.setData({ transferringOrg: false });
    }
  },

  onSkipOrgTransfer() {
    this.navigateToTargetTab();
  },

  onBackWizardStep() {
    const prev = this.data.wizardStep > 1 ? ((this.data.wizardStep - 1) as 1 | 2) : 1;
    this.setData({ wizardStep: prev, errorTip: '' });
  },

  async onSubmitOnboarding() {
    if (this.data.submitting) return;
    const isGoalsMode = this.data.onboardingMode === 'mcn_blogger_goals';

    let occupationCategory = this.data.occupationCategory;
    let occupationDetail = this.data.occupationDetail.trim();
    let strengths = this.data.strengthItems.filter((s) => s.selected).map((s) => s.label);
    let bloggerGoals: any = null;

    if (isGoalsMode) {
      const targetFollowers =
        this.data.selectedFollowerOption === '其他'
          ? this.data.customFollowerGoal.trim()
          : this.data.selectedFollowerOption;
      const targetMonthlyAdIncome =
        this.data.selectedIncomeOption === '其他'
          ? this.data.customIncomeGoal.trim()
          : this.data.selectedIncomeOption;
      const liveStreamPlan = this.data.liveStreamPlan.trim();
      if (!targetFollowers) {
        wx.showToast({ title: '请选择或填写你的粉丝目标', icon: 'none' });
        return;
      }
      if (!targetMonthlyAdIncome) {
        wx.showToast({ title: '请选择或填写你的月广告收入目标', icon: 'none' });
        return;
      }
      if (!liveStreamPlan) {
        wx.showToast({ title: '请选择是否希望做私域直播', icon: 'none' });
        return;
      }
      bloggerGoals = { targetFollowers, targetMonthlyAdIncome, liveStreamPlan };
    } else {
      if (!occupationCategory) {
        wx.showToast({ title: '请先点选你所在的行业分类', icon: 'none' });
        return;
      }
      if (!occupationDetail) {
        wx.showToast({ title: '请填写你的具体职业或岗位', icon: 'none' });
        return;
      }
      if (strengths.length === 0) {
        wx.showToast({ title: '请至少点选 1 项你的亮点或特长', icon: 'none' });
        return;
      }
    }

      const cleanXhs = this.data.hasXhsAccount
        ? extractCleanXhsInput(this.data.xhsAccountInput)
        : '';
      if (this.data.hasXhsAccount) {
        const rawXhs = String(this.data.xhsAccountInput || '').trim();
        const isUrl = /(?:xiaohongshu\.com|xhslink\.com)\//i.test(rawXhs);
        const isId = /^[A-Za-z0-9._-]{4,36}$/.test(cleanXhs.replace(/^@+/, ''));
        if (!isUrl && !isId) {
          wx.showToast({
            title: '请输入有效的小红书主页链接或小红书号（英文/数字/下划线）',
            icon: 'none',
          });
          return;
        }
      }
      const prevEditMode = this.data.editMode;
      this.setData({ submitting: true, errorTip: '' });
      try {
        await ensureMpLogin(false);
      const res = await apiRequest('/api/mp/onboarding/submit', 'POST', {
        addAccount: this.data.addAccountMode,
        entryType: this.data.entryType,
        orgCode: this.data.entryType === 'org' ? this.data.orgCode.trim() : '',
        name: this.data.creatorName.trim(),
        hasXhsAccount: this.data.hasXhsAccount,
        xhsAccountInput: cleanXhs,
        contactPhone: this.data.contactPhone.trim(),
        occupationCategory,
        occupationDetail,
        strengths,
        ...(bloggerGoals ? { bloggerGoals } : {}),
        boundaries: {
          canShowFace: this.data.canShowFace,
          canRecordVoice: this.data.canRecordVoice,
          canShootWorkplace: this.data.canShootWorkplace,
        },
      });
      const app = getApp() as any;
      if (app?.globalData) {
        app.globalData.bound = true;
        app.globalData.creator = res.creator || null;
        app.globalData.org = res.org || null;
        app.globalData.activeCreatorId = res.creator?.id || '';
        if (Array.isArray(res.boundAccounts)) {
          app.globalData.boundAccounts = res.boundAccounts;
        }
      }
      const toastTitle =
        this.data.entryType === 'org'
          ? res.onboardingStatus === 'active'
            ? '已匹配机构规划，直接开干'
            : '目标已记下，等待机构确认'
          : '专属内容官已完成账号分析';
      wx.showToast({ title: toastTitle, icon: 'success' });
      this.setData({ editMode: false });
      this.applyOnboardingState(
        {
          onboardingStatus: res.onboardingStatus,
          creator: res.creator,
          org: res.org,
          wecomBind: res.wecomBind,
        },
        true
      );
    } catch (err: any) {
      this.setData({ editMode: prevEditMode, errorTip: err?.message || '提交失败，请重试' });
      wx.showToast({ title: err?.message || '提交失败', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  // ============ Diagnosis Stage: Zero-Save Long-Press WeCom Binding ============
  async onGetWechatPhone(e: WechatMiniprogram.CustomEvent) {
    const code = e.detail?.code;
    if (!code) {
      this.setData({ showManualPhone: true });
      wx.showToast({ title: '可改为手动输入 11 位手机号开启通知', icon: 'none' });
      return;
    }
    await this.submitPhoneBind({ phoneCode: code });
  },

  onToggleManualPhone() {
    this.setData({ showManualPhone: !this.data.showManualPhone });
  },

  async onSubmitManualPhone() {
    const mobile = this.data.manualMobile.trim();
    if (!/^1\d{10}$/.test(mobile)) {
      wx.showToast({ title: '请输入正确的 11 位手机号', icon: 'none' });
      return;
    }
    await this.submitPhoneBind({ mobile });
  },

  async submitPhoneBind(payload: { phoneCode?: string; mobile?: string }) {
    if (this.data.bindingPhone) return;
    this.setData({ bindingPhone: true, errorTip: '' });
    try {
      const res = await apiRequest('/api/mp/onboarding/bind-wecom-phone', 'POST', payload);
      const rawQr = res.pluginQrUrl || this.data.wecomBind.pluginQrUrl || '';
      const rawPoster = res.pluginQrPosterUrl || '';
      this.setData({
        wecomBind: {
          ...this.data.wecomBind,
          bound: Boolean(res.bound),
          showBindCard: res.showBindCard !== false && Boolean(rawQr),
          wecomUserId: res.wecomUserId || '',
          mobile: res.mobile || '',
          pluginQrUrl: rawQr,
          pluginQrDisplayUrl: rawQr ? resolveMediaUrl(rawQr) : '',
          pluginQrPosterDisplayUrl: rawPoster
            ? resolveMediaUrl(rawPoster)
            : rawQr
              ? resolveMediaUrl(rawQr)
              : '',
          bindPin: res.bindPin || this.data.wecomBind.bindPin || '',
        },
        manualMobile: res.mobile || this.data.manualMobile,
        showManualPhone: false,
      });
      wx.showToast({
        title: res.bound ? '第一步和第二步已全部自动连通' : '第一步完成！点击下方二维码长按添加专属顾问',
        icon: 'none',
      });
    } catch (err: any) {
      this.setData({ showManualPhone: true, errorTip: err?.message || '手机号绑定失败' });
      wx.showToast({ title: err?.message || '请改用手动输入手机号', icon: 'none' });
    } finally {
      this.setData({ bindingPhone: false });
    }
  },

  onPreviewGuidedQr() {
    const posterUrl =
      this.data.wecomBind.pluginQrPosterDisplayUrl || this.data.wecomBind.pluginQrDisplayUrl;
    if (!posterUrl) {
      wx.showToast({ title: '运营暂未上传专属顾问二维码，可先直接解锁蓝图', icon: 'none' });
      return;
    }
    wx.previewImage({
      current: posterUrl,
      urls: [posterUrl],
    });
  },

  async onConfirmWechatFriendAddedOnboarding() {
    try {
      const res = await apiRequest('/api/mp/onboarding/confirm-wechat-friend', 'POST', {});
      this.setData({
        wecomBind: {
          ...this.data.wecomBind,
          bound: Boolean(res.wecomSync?.bound ?? true),
        },
      });
      wx.showToast({ title: '已确认添加，不再重复提示', icon: 'success' });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '确认失败，请重试', icon: 'none' });
    }
  },

  onToggleFallbackPin() {
    this.setData({ showFallbackPin: !this.data.showFallbackPin });
  },

  onCopyFallbackPin() {
    const pin = this.data.wecomBind.bindPin;
    if (!pin) return;
    wx.setClipboardData({
      data: `绑定 ${pin}`,
      success: () => {
        wx.showToast({ title: '已复制备用绑定指令', icon: 'success' });
      },
    });
  },

  // ============ Dual-Track Unlock Blueprint ============
  async onPrimaryUnlockTap() {
    await this.triggerUnlockBlueprint();
  },

  async onDirectUnlockWithoutWecom() {
    await this.triggerUnlockBlueprint();
  },

  async triggerUnlockBlueprint() {
    if (this.data.unlockingBlueprint) return;
    this.setData({ unlockingBlueprint: true, errorTip: '' });
    try {
      const res = await apiRequest('/api/mp/onboarding/unlock-blueprint', 'POST', {});
      if (res.mode === 'instant_ai') {
        wx.showToast({ title: '起号与收入蓝图已出炉', icon: 'success' });
        this.applyOnboardingState({
          onboardingStatus: res.onboardingStatus,
          creator: res.creator,
          org: this.data.org,
          wecomBind: this.data.wecomBind,
        });
        return;
      }
      // Org employee -> non-blocking transition into Home showing planning progress
      wx.showToast({ title: '已提交机构主编精修，先带你进主页', icon: 'none' });
      setTimeout(() => {
        wx.switchTab({ url: '/pages/today/index' });
      }, 400);
    } catch (err: any) {
      this.setData({ errorTip: err?.message || '解锁失败，请稍后重试' });
      wx.showToast({ title: err?.message || '解锁失败', icon: 'none' });
    } finally {
      this.setData({ unlockingBlueprint: false });
    }
  },

  // ============ Plan Confirmation, Visual Card & Monthly Persona Optimize (v2.4.0) ============
  onCycleNickname() {
    const nicks: string[] = Array.isArray(this.data.accountPlan?.starterKit?.suggestedNicknames)
      ? this.data.accountPlan.starterKit.suggestedNicknames
      : [];
    if (nicks.length === 0) return;
    const nextIdx = (this.data.activeNicknameIdx + 1) % nicks.length;
    this.setData({
      activeNicknameIdx: nextIdx,
      currentSuggestedNickname: nicks[nextIdx],
    });
  },

  onCopyCurrentNickname() {
    const nick = String(this.data.currentSuggestedNickname || '').trim();
    if (!nick) return;
    wx.setClipboardData({
      data: nick,
      success: () => {
        wx.showToast({ title: '已复制推荐昵称', icon: 'success' });
      },
    });
  },

  onToggleOptimizeBox() {
    this.setData({ showOptimizeBox: !this.data.showOptimizeBox, errorTip: '' });
  },

  async onSubmitMonthlyOptimize() {
    if (this.data.requestingOptimize) return;
    if (this.data.personaQuotaLeft <= 0) {
      wx.showToast({ title: '本月 1 次免费精修额度已使用，下月 1 日恢复', icon: 'none' });
      return;
    }
    const note = this.data.optimizeNote.trim() || '请帮我优化小红书昵称与简介人设';
    this.setData({ requestingOptimize: true, errorTip: '' });
    try {
      const res = await apiRequest('/api/mp/onboarding/request-persona-optimize', 'POST', {
        note,
      });
      const updatedCreator = res.creator || this.data.creator;
      const nicks: string[] = Array.isArray(updatedCreator?.accountPlan?.starterKit?.suggestedNicknames)
        ? updatedCreator.accountPlan.starterKit.suggestedNicknames
        : [];
      this.setData({
        creator: updatedCreator,
        accountPlan: updatedCreator?.accountPlan || this.data.accountPlan,
        personaQuotaLeft: Number(res.quotaRemaining ?? 0),
        showOptimizeBox: false,
        optimizeNote: '',
        activeNicknameIdx: 0,
        currentSuggestedNickname: nicks[0] || this.data.currentSuggestedNickname,
      });
      wx.showToast({
        title:
          res.mode === 'instant_ai_optimized'
            ? '已完成本月昵称与人设精修'
            : '已提交给运营团队为你专属打磨',
        icon: 'success',
      });
    } catch (err: any) {
      this.setData({ errorTip: err?.message || '申请失败' });
      wx.showToast({ title: err?.message || '申请失败', icon: 'none' });
    } finally {
      this.setData({ requestingOptimize: false });
    }
  },

  onCopyNickname(e: WechatMiniprogram.CustomEvent) {
    const nickname = String(e.currentTarget.dataset.nickname || '').trim();
    if (!nickname) return;
    wx.setClipboardData({
      data: nickname,
      success: () => {
        wx.showToast({ title: '已复制该昵称', icon: 'success' });
      },
    });
  },

  onCopyBioOnly() {
    const bioLines = this.data.accountPlan?.starterKit?.bioLines;
    if (!Array.isArray(bioLines) || bioLines.length === 0) return;
    wx.setClipboardData({
      data: bioLines.join('\n'),
      success: () => {
        wx.showToast({ title: '已复制四行简介', icon: 'success' });
      },
    });
  },

  onCopyStarterKit() {
    const sk = this.data.accountPlan?.starterKit;
    if (!sk) return;
    const text = [
      `推荐小红书昵称：${(sk.suggestedNicknames || []).join(' / ')}`,
      `头像方向：${sk.avatarDirection || ''}`,
      `推荐四行简介：`,
      ...(sk.bioLines || []),
    ].join('\n');
    wx.setClipboardData({
      data: text,
      success: () => {
        wx.showToast({ title: '已复制四件套，去小红书粘贴即可', icon: 'none' });
      },
    });
  },

  onToggleRevisionBox() {
    this.setData({ showRevisionBox: !this.data.showRevisionBox });
  },

  async onConfirmPlan() {
    if (this.data.respondingPlan) return;
    this.setData({ respondingPlan: true, errorTip: '' });
    try {
      const res = await apiRequest('/api/mp/onboarding/respond-plan', 'POST', {
        action: 'confirm',
      });
      const app = getApp();
      app.globalData.bound = true;
      app.globalData.creator = res.creator;
      wx.showToast({ title: '已认同规划，开启第 1 天 3 分钟任务', icon: 'success' });
      setTimeout(() => {
        wx.switchTab({ url: '/pages/today/index' });
      }, 350);
    } catch (err: any) {
      this.setData({ errorTip: err?.message || '确认失败，请稍后重试' });
      wx.showToast({ title: err?.message || '确认失败', icon: 'none' });
    } finally {
      this.setData({ respondingPlan: false });
    }
  },

  async onSubmitRevision() {
    if (this.data.respondingPlan) return;
    const feedback = this.data.revisionFeedback.trim();
    if (!feedback) {
      wx.showToast({ title: '请用 1 句话写下你想调整的方向', icon: 'none' });
      return;
    }
    this.setData({ respondingPlan: true, errorTip: '' });
    try {
      const res = await apiRequest('/api/mp/onboarding/respond-plan', 'POST', {
        action: 'request_revision',
        feedback,
      });
      this.setData({ showRevisionBox: false, revisionFeedback: '' });
      if (res.mode === 'instant_ai_revised') {
        wx.showToast({ title: '已按你的想法重新生成一版', icon: 'success' });
        this.applyOnboardingState({
          onboardingStatus: res.onboardingStatus,
          creator: res.creator,
          org: this.data.org,
          wecomBind: this.data.wecomBind,
        });
        return;
      }
      wx.showToast({ title: '已转机构主编微调，先带你回主页等通知', icon: 'none' });
      setTimeout(() => {
        wx.switchTab({ url: '/pages/today/index' });
      }, 450);
    } catch (err: any) {
      wx.showToast({ title: err?.message || '微调失败', icon: 'none' });
    } finally {
      this.setData({ respondingPlan: false });
    }
  },

  async onSaveBackfillXhs() {
    if (this.data.savingBackfill) return;
    const xhsAccountId = this.data.backfillXhsId.trim();
    if (!xhsAccountId) {
      wx.showToast({ title: '请填写注册好的小红书号', icon: 'none' });
      return;
    }
    this.setData({ savingBackfill: true });
    try {
      const res = await apiRequest('/api/mp/onboarding/backfill-xhs', 'POST', {
        xhsAccountId,
        xhsHandle: this.data.backfillXhsHandle.trim(),
      });
      this.setData({ creator: res.creator });
      wx.showToast({ title: '小红书号已补填绑定', icon: 'success' });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '保存失败', icon: 'none' });
    } finally {
      this.setData({ savingBackfill: false });
    }
  },

  onBackToMe() {
    wx.switchTab({ url: '/pages/me/index' });
  },

  onBackFromAddAccount() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/me/index' }),
    });
  },

  // ============ Top-Level Login / Demo Preview / Legacy Recovery ============
  onSwitchEntryPanel(e: WechatMiniprogram.CustomEvent) {
    const panel = e.currentTarget.dataset.panel as 'register' | 'login';
    if (panel !== 'register' && panel !== 'login') return;
    this.setData({ entryPanel: panel, errorTip: '' });
  },

  async onEnterDemoPreview() {
    if (this.data.enteringDemo || this.data.submitting) return;
    this.setData({ enteringDemo: true, errorTip: '' });
    try {
      await ensureMpLogin(false);
      const res = await apiRequest('/api/mp/auth/demo-preview', 'POST', {});
      const app = getApp() as any;
      if (app?.globalData) {
        app.globalData.bound = true;
        app.globalData.creator = res.creator;
        app.globalData.org = res.org || null;
        app.globalData.activeCreatorId = res.creator?.id || '';
        if (Array.isArray(res.boundAccounts)) {
          app.globalData.boundAccounts = res.boundAccounts;
        }
      }
      wx.showToast({ title: '已进入示例体验模式', icon: 'success' });
      setTimeout(() => {
        this.navigateToTargetTab();
      }, 250);
    } catch (err: any) {
      this.setData({ errorTip: err?.message || '进入示例体验失败，请稍后重试' });
      wx.showToast({ title: err?.message || '进入示例体验失败', icon: 'none' });
    } finally {
      this.setData({ enteringDemo: false });
    }
  },

  onToggleLegacyLogin() {
    this.setData({ showLegacyLogin: !this.data.showLegacyLogin, errorTip: '' });
  },

  onSwitchLegacyTab(e: WechatMiniprogram.CustomEvent) {
    const tab = e.currentTarget.dataset.tab as 'account' | 'pin';
    if (!tab) return;
    this.setData({ legacyTab: tab, errorTip: '' });
  },

  async onSubmitAccountLogin() {
    if (this.data.submitting) return;
    const account = this.data.loginAccount.trim();
    const password = this.data.loginPassword;
    if (!account || !password) {
      wx.showToast({ title: '请输入登录账号和密码', icon: 'none' });
      return;
    }
    this.setData({ submitting: true, errorTip: '' });
    try {
      await ensureMpLogin(false);
      const res = await apiRequest('/api/mp/auth/account-login', 'POST', { account, password });
      const app = getApp();
      app.globalData.bound = true;
      app.globalData.creator = res.creator;
      app.globalData.org = res.org || null;
      app.globalData.activeCreatorId = res.creator?.id || '';
      if (Array.isArray(res.boundAccounts)) {
        app.globalData.boundAccounts = res.boundAccounts;
      }
      wx.showToast({ title: `欢迎回来，${res.creator.name}`, icon: 'success' });
      setTimeout(() => {
        this.navigateToTargetTab();
      }, 300);
    } catch (err: any) {
      try {
        const opsRes = await opsAdminLogin(account, password);
        if (opsRes.adminUser?.role === 'org_manager') {
          clearOpsAdminSession();
          const msg = '机构主理人账号请使用电脑浏览器登录专属数据看板';
          this.setData({ errorTip: msg });
          wx.showToast({ title: msg, icon: 'none' });
          return;
        }
        wx.showToast({ title: '已识别运营账号，直达任务审核台', icon: 'success' });
        setTimeout(() => {
          wx.reLaunch({ url: '/pages/ops-review/index' });
        }, 260);
        return;
      } catch {
        // Fall back to creator login error below
      }
      this.setData({ errorTip: err?.message || '登录失败，请核对账号密码' });
      wx.showToast({ title: err?.message || '登录失败', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  async onSubmitBindPin() {
    if (this.data.submitting) return;
    const pin = this.data.pinCode.trim();
    if (!/^\d{6}$/.test(pin)) {
      wx.showToast({ title: '请输入 6 位数字绑定码', icon: 'none' });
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
      app.globalData.activeCreatorId = res.creator?.id || '';
      if (Array.isArray(res.boundAccounts)) {
        app.globalData.boundAccounts = res.boundAccounts;
      }
      wx.showToast({ title: `欢迎回来，${res.creator.name}`, icon: 'success' });
      setTimeout(() => {
        this.navigateToTargetTab();
      }, 300);
    } catch (err: any) {
      this.setData({ errorTip: err?.message || '绑定码无效' });
      wx.showToast({ title: err?.message || '绑定失败', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  onOpenOpsReview() {
    wx.navigateTo({ url: '/pages/ops-review/index' });
  },

  onTapBrandFooter() {
    const nextCount = this.data.devTapCount + 1;
    if (nextCount >= 5) {
      this.setData({
        showOpsSecretEntry: true,
        showServerConfig: !this.data.showServerConfig,
        devTapCount: 0,
      });
    } else if (nextCount === 3) {
      this.setData({
        showOpsSecretEntry: true,
        devTapCount: nextCount,
      });
    } else {
      this.setData({ devTapCount: nextCount });
    }
  },

  onToggleServerConfig() {
    this.setData({ showServerConfig: !this.data.showServerConfig });
  },

  async onSaveServerUrl() {
    const app = getApp();
    const ok = app.setApiBaseUrl(this.data.apiBaseUrl);
    if (!ok) {
      wx.showToast({ title: '请输入合法的 http:// 或 https:// 地址', icon: 'none' });
      return;
    }
    wx.showToast({ title: '服务器地址已更新', icon: 'success' });
    this.setData({ showServerConfig: false });
    await this.initSession();
  },
});
