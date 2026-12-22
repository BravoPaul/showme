import {
  apiRequest,
  ensureMpLogin,
  resolveMediaUrl,
  uploadMediaFile,
} from '../../utils/request';
import {
  getStoredOpsAdminToken,
  getStoredOpsAdminUser,
} from '../../utils/opsRequest';

interface UploadedImageItem {
  localPath: string;
  serverUrl: string;
  displayUrl: string;
}

interface UploadedAudioItem {
  localPath: string;
  serverUrl: string;
  displayUrl: string;
  durationSec: number;
}

type DoneStatusFilter = 'all' | 'reviewing' | 'approved' | 'rejected';

Page({
  data: {
    loading: true,
    viewTab: 'do' as 'do' | 'done' | 'pitch',
    statusFilter: 'all' as DoneStatusFilter,
    mandatorySubmittedToday: false,
    dailyBaselineMet: false,
    continueBonusMode: false,
    doneCounts: {
      reviewing: 0,
      approved: 0,
      rejected: 0,
      total: 0,
    },
    currentTask: null as any,
    exampleText: '',
    exampleImages: [] as string[],
    doneTasks: [] as any[],
    filteredDoneTasks: [] as any[],

    uploadedImages: [] as UploadedImageItem[],
    uploadedAudio: null as UploadedAudioItem | null,
    userInputText: '',
    creatorNote: '',
    isRecording: false,
    recordSeconds: 0,
    isPlayingAudio: false,
    isPlayingFeedbackAudio: false,
    uploadingMedia: false,
    asrHint: '',

    submitting: false,
    withdrawingTaskId: '',
    swappingTask: false,

    // v2.4.0 Material Pool, Org Admission & Drift Alert
    materialPoolCount: 0,
    dailyRequiredCount: 1,
    canSwapTaskToday: true,
    pendingOrgApproval: false,
    latestReviewingTaskId: '',

    // Non-blocking planning state & inline 2-step WeCom bind
    planningPending: false,
    onboardingStatus: 'active',
    canRecordVoice: true,
    creatorInfo: null as any,
    orgInfo: null as any,
    wecomSync: {
      bound: true,
      showBindCard: false,
      mobile: '',
      bindTitle: '添加专属内容官，进度随时同步',
      bindDesc: '关联手机号并长按识别专属顾问企业微信二维码，笔记就绪与调整建议随时沟通',
      step2ButtonText: '点开二维码长按 1 秒添加专属顾问',
      pluginQrPosterDisplayUrl: '',
      pluginQrDisplayUrl: '',
    },
    showInlineWecomBind: false,
    bindingWecomPhone: false,
    qrPreviewOpened: false,
    confirmingWechatFriend: false,
    inboxUnreadCount: 0,
    activePopupNotice: null as any,
    orgRemovedDecision: false,
    resolvingOrgAction: false,
    readyStandalonePostsCount: 0,

    // v3.1.0 MCN 3-Stage Pipeline: brief hint ? toggle + persona discovery
    isMcnMode: false,
    personaTask: null as any,
    showBriefHint: false,
    personaInputText: '',
    submittingPersona: false,
    skippingPersona: false,
    personaSuccessMsg: '',

    // v3.9.0 我想拍 / 提报选题想法
    loadError: '',
    multiAccountCount: 0,
    pitches: [] as any[],
    loadingPitches: false,
    pitchLoadError: '',
    pitchText: '',
    pitchImages: [] as UploadedImageItem[],
    pitchAudio: null as UploadedAudioItem | null,
    pitchAudioTranscript: '',
    pitchAsrHint: '',
    isRecordingPitch: false,
    pitchRecordSeconds: 0,
    isPlayingPitchAudio: false,
    submittingPitch: false,
  },

  recorder: null as WechatMiniprogram.RecorderManager | null,
  audioPlayer: null as WechatMiniprogram.InnerAudioContext | null,
  feedbackAudioPlayer: null as WechatMiniprogram.InnerAudioContext | null,
  refreshTimer: 0 as number,
  recordTimer: 0 as number,
  pickingMedia: false as boolean,
  pendingGoto: '' as string,
  pageVisible: false as boolean,
  discardNextRecording: false as boolean,
  lastLoadedCreatorId: '' as string,
  recordTarget: 'task' as 'task' | 'pitch',
  playTarget: 'task' as 'task' | 'pitch',

  onLoad(options?: Record<string, string>) {
    // Fallback QR scene forwarding (if getwxacodeunlimit fell back to home page carrying scene)
    const rawScene = String(options?.scene || '').trim();
    const rawEntry = String(options?.entry || '').trim();
    const rawOrgCode = String(options?.orgCode || '').trim();
    if (rawScene || (rawEntry === 'org' && rawOrgCode)) {
      const qp: string[] = ['entry=org'];
      if (rawOrgCode) qp.push(`orgCode=${encodeURIComponent(rawOrgCode)}`);
      if (rawScene) qp.push(`scene=${encodeURIComponent(rawScene)}`);
      wx.reLaunch({ url: `/pages/onboarding/index?${qp.join('&')}` });
      return;
    }
    this.pendingGoto = options?.goto ? String(options.goto) : '';
    this.initRecorder();
    this.initAudioPlayer();
  },

  async onShow() {
    this.pageVisible = true;
    if (this.pickingMedia) {
      this.pickingMedia = false;
      return;
    }
    const app = getApp() as any;
    const expectedCid = String(app?.globalData?.activeCreatorId || '');
    const accountSwitched = Boolean(
      this.lastLoadedCreatorId && expectedCid && this.lastLoadedCreatorId !== expectedCid
    );
    if (accountSwitched) {
      this.saveLocalDraft(this.lastLoadedCreatorId);
      this.lastLoadedCreatorId = expectedCid;
      this.setData({
        loading: true,
        loadError: '',
        viewTab: 'do',
        currentTask: null,
        doneTasks: [],
        filteredDoneTasks: [],
        pitches: [],
        pitchLoadError: '',
        inboxUnreadCount: 0,
        activePopupNotice: null,
        planningPending: false,
        mandatorySubmittedToday: false,
        continueBonusMode: false,
        statusFilter: 'all',
        showBriefHint: false,
        personaInputText: '',
        personaSuccessMsg: '',
        showInlineWecomBind: false,
        qrPreviewOpened: false,
        personaTask: null,
        creatorInfo: null,
        orgInfo: null,
        doneCounts: { total: 0, reviewing: 0, approved: 0, rejected: 0 },
        userInputText: '',
        creatorNote: '',
        uploadedImages: [],
        uploadedAudio: null,
        pitchText: '',
        pitchImages: [],
        pitchAudio: null,
        pitchAudioTranscript: '',
        asrHint: '',
        pitchAsrHint: '',
        uploadingMedia: false,
        submittingPitch: false,
      });
    }
    const hasLoadedTask = !accountSwitched && Boolean(this.data.currentTask);
    // Always fetch server-prioritized task (rejected tasks automatically take priority over pending tasks)
    await this.loadTasks('', hasLoadedTask, accountSwitched);
    if (this.data.viewTab === 'pitch' && !this.data.planningPending) {
      await this.loadPitches(true);
    }
  },

  onHide() {
    this.pageVisible = false;
    this.saveLocalDraft();
    this.clearRefreshTimer();
    this.stopAudioPlayback();
    if (this.data.isRecording || this.data.isRecordingPitch) {
      this.discardNextRecording = true;
      this.recorder?.stop();
    }
  },

  onUnload() {
    this.pageVisible = false;
    this.saveLocalDraft();
    this.clearRefreshTimer();
    this.clearRecordTimer();
    this.stopAudioPlayback();
    if (this.data.isRecording || this.data.isRecordingPitch) {
      this.discardNextRecording = true;
      this.recorder?.stop();
    }
    if (this.audioPlayer) {
      this.audioPlayer.destroy();
      this.audioPlayer = null;
    }
    if (this.feedbackAudioPlayer) {
      this.feedbackAudioPlayer.destroy();
      this.feedbackAudioPlayer = null;
    }
  },

  async onPullDownRefresh() {
    await this.loadTasks('', true);
    if (this.data.viewTab === 'pitch' && !this.data.planningPending) {
      await this.loadPitches(true);
    }
    wx.stopPullDownRefresh();
  },

  clearRefreshTimer() {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = 0;
    }
  },

  clearRecordTimer() {
    if (this.recordTimer) {
      clearInterval(this.recordTimer);
      this.recordTimer = 0;
    }
  },

  scheduleDoneAutoRefreshIfReviewing(reviewingCount: number) {
    this.clearRefreshTimer();
    if (!this.pageVisible || reviewingCount <= 0) return;
    if (this.data.viewTab === 'done') {
      this.refreshTimer = setTimeout(() => {
        this.refreshTimer = 0;
        if (!this.pageVisible) return;
        this.loadTasks('', true);
      }, 4000);
      return;
    }
    // Also quietly poll on the do tab if blogger is not currently recording/uploading/typing a new draft
    const isEditingDraft =
      this.data.isRecording ||
      this.data.isRecordingPitch ||
      this.data.uploadingMedia ||
      this.pickingMedia ||
      this.data.uploadedImages.length > 0 ||
      Boolean(this.data.uploadedAudio) ||
      Boolean(this.data.userInputText.trim()) ||
      this.data.viewTab === 'pitch';
    if (!isEditingDraft) {
      this.refreshTimer = setTimeout(() => {
        this.refreshTimer = 0;
        if (!this.pageVisible) return;
        if (
          this.data.isRecording ||
          this.data.isRecordingPitch ||
          this.data.uploadingMedia ||
          this.pickingMedia ||
          this.data.uploadedImages.length > 0 ||
          Boolean(this.data.uploadedAudio) ||
          Boolean(this.data.userInputText.trim()) ||
          this.data.viewTab === 'pitch'
        ) {
          return;
        }
        this.loadTasks('', true);
      }, 5000);
    }
  },

  getDraftStorageKey(creatorId: string) {
    return `showme_today_draft_${creatorId}`;
  },

  saveLocalDraft(creatorIdOverride = '') {
    const cid = String(creatorIdOverride || this.lastLoadedCreatorId || this.data.creatorInfo?.id || '').trim();
    if (!cid) return;
    try {
      wx.setStorageSync(this.getDraftStorageKey(cid), {
        taskId: this.data.currentTask?.id || '',
        userInputText: this.data.userInputText || '',
        creatorNote: this.data.creatorNote || '',
        uploadedImages: Array.isArray(this.data.uploadedImages) ? this.data.uploadedImages : [],
        uploadedAudio: this.data.uploadedAudio || null,
        pitchText: this.data.pitchText || '',
        pitchImages: Array.isArray(this.data.pitchImages) ? this.data.pitchImages : [],
        pitchAudio: this.data.pitchAudio || null,
        pitchAudioTranscript: this.data.pitchAudioTranscript || '',
      });
    } catch {
      // ignore storage write failure
    }
  },

  loadLocalDraft(creatorId: string): Record<string, any> | null {
    const cid = String(creatorId || '').trim();
    if (!cid) return null;
    try {
      const raw = wx.getStorageSync(this.getDraftStorageKey(cid));
      return raw && typeof raw === 'object' ? raw : null;
    } catch {
      return null;
    }
  },

  clearTaskLocalDraft() {
    const cid = String(this.lastLoadedCreatorId || this.data.creatorInfo?.id || '').trim();
    if (!cid) return;
    const prev = this.loadLocalDraft(cid) || {};
    try {
      wx.setStorageSync(this.getDraftStorageKey(cid), {
        ...prev,
        taskId: '',
        userInputText: '',
        creatorNote: '',
        uploadedImages: [],
        uploadedAudio: null,
      });
    } catch {
      // ignore storage write failure
    }
  },

  clearPitchLocalDraft() {
    const cid = String(this.lastLoadedCreatorId || this.data.creatorInfo?.id || '').trim();
    if (!cid) return;
    const prev = this.loadLocalDraft(cid) || {};
    try {
      wx.setStorageSync(this.getDraftStorageKey(cid), {
        ...prev,
        pitchText: '',
        pitchImages: [],
        pitchAudio: null,
        pitchAudioTranscript: '',
      });
    } catch {
      // ignore storage write failure
    }
  },

  initAudioPlayer() {
    if (typeof wx.createInnerAudioContext !== 'function') return;
    const player = wx.createInnerAudioContext();
    player.onPlay(() => {
      if (this.playTarget === 'pitch') {
        this.setData({ isPlayingPitchAudio: true, isPlayingAudio: false });
      } else {
        this.setData({ isPlayingAudio: true, isPlayingPitchAudio: false });
      }
    });
    player.onStop(() => {
      this.setData({ isPlayingAudio: false, isPlayingPitchAudio: false });
    });
    player.onEnded(() => {
      this.setData({ isPlayingAudio: false, isPlayingPitchAudio: false });
    });
    player.onError(() => {
      this.setData({ isPlayingAudio: false, isPlayingPitchAudio: false });
      wx.showToast({ title: '语音播放失败，可重录或直接提交', icon: 'none' });
    });
    this.audioPlayer = player;
  },

  stopAudioPlayback() {
    if (this.audioPlayer && (this.data.isPlayingAudio || this.data.isPlayingPitchAudio)) {
      this.audioPlayer.stop();
    }
    if (this.data.isPlayingAudio || this.data.isPlayingPitchAudio) {
      this.setData({ isPlayingAudio: false, isPlayingPitchAudio: false });
    }
    if (this.feedbackAudioPlayer && this.data.isPlayingFeedbackAudio) {
      this.feedbackAudioPlayer.stop();
    }
    if (this.data.isPlayingFeedbackAudio) {
      this.setData({ isPlayingFeedbackAudio: false });
    }
  },

  onTogglePlayFeedbackAudio() {
    const rawUrl = this.data.currentTask?.reviewResult?.feedbackAudioUrl;
    if (!rawUrl || typeof wx.createInnerAudioContext !== 'function') {
      wx.showToast({ title: '暂无可播放的审核语音', icon: 'none' });
      return;
    }
    if (!this.feedbackAudioPlayer) {
      const fp = wx.createInnerAudioContext();
      fp.onPlay(() => this.setData({ isPlayingFeedbackAudio: true }));
      fp.onStop(() => this.setData({ isPlayingFeedbackAudio: false }));
      fp.onEnded(() => this.setData({ isPlayingFeedbackAudio: false }));
      fp.onError(() => {
        this.setData({ isPlayingFeedbackAudio: false });
        wx.showToast({ title: '审核语音播放失败，请稍后重试', icon: 'none' });
      });
      this.feedbackAudioPlayer = fp;
    }
    if (this.data.isPlayingFeedbackAudio) {
      this.feedbackAudioPlayer.stop();
      return;
    }
    this.feedbackAudioPlayer.src = resolveMediaUrl(rawUrl);
    this.feedbackAudioPlayer.play();
  },

  initRecorder() {
    const recorder = wx.getRecorderManager();
    recorder.onStart(() => {
      if (this.discardNextRecording) {
        this.discardNextRecording = false;
        this.recorder?.stop();
        return;
      }
      this.clearRecordTimer();
      const target = this.recordTarget;
      if (target === 'pitch') {
        this.setData({
          isRecordingPitch: true,
          isRecording: false,
          pitchRecordSeconds: 0,
          pitchAsrHint: '正在录音，说完后再次点击上方按钮结束',
        });
        this.recordTimer = setInterval(() => {
          this.setData({ pitchRecordSeconds: this.data.pitchRecordSeconds + 1 });
        }, 1000);
      } else {
        this.setData({
          isRecording: true,
          isRecordingPitch: false,
          recordSeconds: 0,
          asrHint: '正在录音，说完后再次点击上方按钮结束',
        });
        this.recordTimer = setInterval(() => {
          this.setData({ recordSeconds: this.data.recordSeconds + 1 });
        }, 1000);
      }
    });
    recorder.onStop(async (res) => {
      this.clearRecordTimer();
      const target = this.recordTarget;
      const shouldDiscard = this.discardNextRecording;
      this.discardNextRecording = false;
      const fallbackSec = target === 'pitch' ? this.data.pitchRecordSeconds : this.data.recordSeconds;
      const elapsedSec = Math.max(
        1,
        Math.round((res.duration || fallbackSec * 1000) / 1000)
      );
      this.setData({ isRecording: false, isRecordingPitch: false });
      if (shouldDiscard) {
        return;
      }
      if (!res.tempFilePath || (res.duration > 0 && res.duration < 500)) {
        if (target === 'pitch') {
          this.setData({ pitchAsrHint: '说话时间太短，请至少录制 1 秒以上' });
        } else {
          this.setData({ asrHint: '说话时间太短，请至少录制 1 秒以上' });
        }
        return;
      }
      if (target === 'pitch') {
        await this.handlePitchAudioUpload(res.tempFilePath, elapsedSec);
      } else {
        await this.handleAudioUpload(res.tempFilePath, elapsedSec);
      }
    });
    recorder.onError((err) => {
      this.clearRecordTimer();
      const target = this.recordTarget;
      const msg = `录音未启动（${err?.errMsg || '请检查麦克风权限，也可直接打字输入'}）`;
      this.setData({
        isRecording: false,
        isRecordingPitch: false,
        ...(target === 'pitch' ? { pitchAsrHint: msg } : { asrHint: msg }),
      });
    });
    this.recorder = recorder;
  },

  formatDoneTasks(rawList: any[]) {
    return (rawList || [])
      .filter((t) => t && t.status !== 'pending')
      .map((t) => ({
        ...t,
        previewImages: (t.submission?.imageUrls || []).map((u: string) => resolveMediaUrl(u)),
      }));
  },

  computeFilteredDoneTasks(doneTasks: any[], filter: DoneStatusFilter) {
    if (filter === 'all') return [...doneTasks];
    return doneTasks.filter((t) => t.status === filter);
  },

  hydrateDraftForTask(task: any): Record<string, any> {
    const src =
      task && task.status === 'rejected'
        ? task.submission
        : task && task.draftSubmission
          ? task.draftSubmission
          : null;
    if (!src) {
      return {
        uploadedImages: [],
        uploadedAudio: null,
        userInputText: '',
        creatorNote: '',
        asrHint: '',
      };
    }
    const subImgs: string[] = src.imageUrls || [];
    const audioUrl: string = src.audioUrl || '';
    return {
      uploadedImages: subImgs.map((u: string) => ({
        localPath: '',
        serverUrl: u,
        displayUrl: resolveMediaUrl(u),
      })),
      uploadedAudio: audioUrl
        ? {
            localPath: '',
            serverUrl: audioUrl,
            displayUrl: resolveMediaUrl(audioUrl),
            durationSec: Number(src.audioDurationSec || 1),
          }
        : null,
      userInputText: src.inputText || '',
      creatorNote: src.creatorNote || '',
      asrHint: '',
    };
  },

  applyBundleState(bundle: any, forceResetInputs = false) {
    const doneTasks = this.formatDoneTasks(bundle?.doneTasks || []);
    const doneCounts = bundle?.doneCounts || {
      reviewing: doneTasks.filter((t) => t.status === 'reviewing').length,
      approved: doneTasks.filter((t) => t.status === 'approved').length,
      rejected: doneTasks.filter((t) => t.status === 'rejected').length,
      total: doneTasks.length,
    };
    const nextTask = bundle?.currentTask || null;
    const prevTaskId = this.data.currentTask?.id || '';
    const isTaskChanged = Boolean(nextTask?.id !== prevTaskId);
    const filteredDoneTasks = this.computeFilteredDoneTasks(doneTasks, this.data.statusFilter);

    const latestReviewing = doneTasks.find((t) => t.status === 'reviewing');
    const exampleText = String(nextTask?.examples?.text || '').trim();
    const exampleImages = Array.isArray(nextTask?.examples?.imageUrls)
      ? nextTask.examples.imageUrls
          .map((u: string) => resolveMediaUrl(u))
          .filter(Boolean)
          .slice(0, 3)
      : [];
    const patch: Record<string, any> = {
      loading: false,
      doneCounts,
      mandatorySubmittedToday: Boolean(bundle?.mandatorySubmittedToday),
      dailyBaselineMet: Boolean(bundle?.dailyBaselineMet),
      materialPoolCount: Number(bundle?.materialPoolCount || 0),
      dailyRequiredCount:
        typeof bundle?.dailyRequiredCount === 'number' ? bundle.dailyRequiredCount : 1,
      canSwapTaskToday: bundle?.canSwapTaskToday !== false,
      latestReviewingTaskId: latestReviewing ? latestReviewing.id : '',
      currentTask: nextTask,
      isMcnMode: Boolean(bundle?.isMcnMode),
      personaTask: bundle?.personaTask || null,
      exampleText,
      exampleImages,
      doneTasks,
      filteredDoneTasks,
    };

    if (nextTask?.status === 'rejected') {
      patch.continueBonusMode = false;
    }

    if (forceResetInputs || isTaskChanged) {
      this.stopAudioPlayback();
      patch.showBriefHint = false;
      Object.assign(patch, this.hydrateDraftForTask(nextTask));
    }

    this.setData(patch);
    this.scheduleDoneAutoRefreshIfReviewing(doneCounts.reviewing);
  },

  async loadTasks(preferredTaskId = '', silent = false, forceAccountSwitched = false) {
    if (!silent) this.setData({ loading: true });
    try {
      await ensureMpLogin(false);
      const query = preferredTaskId
        ? `?allowPending=1&taskId=${encodeURIComponent(preferredTaskId)}`
        : '?allowPending=1';
      const data = await apiRequest(`/api/mp/micro-tasks/today${query}`, 'GET');
      if (!data.bound) {
        const app = getApp() as any;
        const skipOpsAuto = Boolean(app?.globalData?.skipOpsAutoRedirectOnce);
        if (app?.globalData) {
          app.globalData.skipOpsAutoRedirectOnce = false;
        }
        const opsToken = getStoredOpsAdminToken();
        const opsUser = getStoredOpsAdminUser();
        if (!skipOpsAuto && !this.pendingGoto && opsToken && opsUser?.role !== 'org_manager') {
          wx.reLaunch({ url: '/pages/ops-review/index' });
          return;
        }
        const goto = this.pendingGoto;
        this.pendingGoto = '';
        const params: string[] = [];
        if (goto) params.push(`goto=${encodeURIComponent(goto)}`);
        if (skipOpsAuto) params.push('skipOps=1');
        const targetUrl =
          params.length > 0
            ? `/pages/onboarding/index?${params.join('&')}`
            : '/pages/onboarding/index';
        wx.reLaunch({ url: targetUrl });
        return;
      }
      if (this.pendingGoto === 'xhs') {
        this.pendingGoto = '';
        this.setData({ loading: false });
        wx.switchTab({ url: '/pages/xhs/index' });
        return;
      }
      if (this.pendingGoto === 'onboarding') {
        this.pendingGoto = '';
        this.setData({ loading: false });
        wx.navigateTo({ url: '/pages/onboarding/index' });
        return;
      }
      this.pendingGoto = '';

      const rawQr = data.wecomSync?.pluginQrUrl || '';
      const rawPoster = data.wecomSync?.pluginQrPosterUrl || '';
      const wecomSync = {
        bound: Boolean(data.wecomSync?.bound),
        showBindCard: data.wecomSync?.showBindCard !== false && Boolean(rawQr),
        mobile: data.wecomSync?.mobile || '',
        bindTitle: data.wecomSync?.bindTitle || '添加专属内容官，进度随时同步',
        bindDesc:
          data.wecomSync?.bindDesc ||
          '关联手机号并长按识别专属顾问企业微信二维码，笔记就绪与调整建议随时沟通',
        step2ButtonText:
          data.wecomSync?.step2ButtonText || '点开二维码长按 1 秒添加专属顾问',
        pluginQrDisplayUrl: rawQr ? resolveMediaUrl(rawQr) : '',
        pluginQrPosterDisplayUrl: rawPoster
          ? resolveMediaUrl(rawPoster)
          : rawQr
            ? resolveMediaUrl(rawQr)
            : '',
      };
      const inboxUnreadCount = Number(data.inboxSummary?.unreadCount || 0);
      const activePopupNotice = data.inboxSummary?.pendingPopupItem || null;

      const canRecordVoice =
        data.creator?.onboardingProfile?.boundaries?.canRecordVoice !== false;

      const nextCreatorId = String(data.creator?.id || '');
      const app = getApp() as any;
      if (Array.isArray(data.boundAccounts) && app?.globalData) {
        app.globalData.boundAccounts = data.boundAccounts;
      }
      const multiAccountCount = Array.isArray(app?.globalData?.boundAccounts)
        ? app.globalData.boundAccounts.length
        : 0;
      if (app?.globalData) {
        app.globalData.bound = true;
        app.globalData.creator = data.creator || null;
        app.globalData.org = data.org || null;
        app.globalData.activeCreatorId = nextCreatorId;
      }
      const prevCreatorId = this.lastLoadedCreatorId;
      const creatorSwitched = Boolean(
        forceAccountSwitched || (prevCreatorId && nextCreatorId && prevCreatorId !== nextCreatorId)
      );
      if (creatorSwitched) {
        this.stopAudioPlayback();
        if (this.data.isRecording || this.data.isRecordingPitch) {
          this.discardNextRecording = true;
          this.recorder?.stop();
        }
      }
      this.lastLoadedCreatorId = nextCreatorId;
      const pitchHydratePatch: Record<string, any> = { loadError: '', multiAccountCount };
      if (creatorSwitched || !prevCreatorId) {
        const savedDraft = this.loadLocalDraft(nextCreatorId);
        pitchHydratePatch.pitchText = String(savedDraft?.pitchText || '');
        pitchHydratePatch.pitchImages = Array.isArray(savedDraft?.pitchImages)
          ? savedDraft.pitchImages
          : [];
        pitchHydratePatch.pitchAudio = savedDraft?.pitchAudio || null;
        pitchHydratePatch.pitchAudioTranscript = String(savedDraft?.pitchAudioTranscript || '');
        pitchHydratePatch.pitchAsrHint = '';
        if (creatorSwitched) {
          pitchHydratePatch.pitches = [];
          pitchHydratePatch.pitchLoadError = '';
          pitchHydratePatch.continueBonusMode = false;
          pitchHydratePatch.statusFilter = 'all';
          pitchHydratePatch.showBriefHint = false;
          pitchHydratePatch.personaInputText = '';
          pitchHydratePatch.personaSuccessMsg = '';
          pitchHydratePatch.showInlineWecomBind = false;
          pitchHydratePatch.qrPreviewOpened = false;
          pitchHydratePatch.uploadingMedia = false;
          pitchHydratePatch.submittingPitch = false;
        }
      }

      if (data.planningPending) {
        this.setData({
          loading: false,
          planningPending: true,
          pendingOrgApproval: Boolean(
            data.pendingOrgApproval ||
              (data.creator?.entryType === 'org' &&
                data.creator?.orgAdmissionStatus === 'pending_approval')
          ),
          orgRemovedDecision: Boolean(
            data.orgRemovedDecision || data.creator?.orgRemovedNotice
          ),
          onboardingStatus: data.onboardingStatus || 'pending_plan',
          readyStandalonePostsCount: Number(data.readyStandalonePostsCount || 0),
          canRecordVoice,
          creatorInfo: data.creator || null,
          orgInfo: data.org || null,
          wecomSync,
          inboxUnreadCount,
          activePopupNotice,
          ...(creatorSwitched
            ? {
                viewTab: 'do' as 'do' | 'done' | 'pitch',
                currentTask: null,
                doneTasks: [],
                filteredDoneTasks: [],
                doneCounts: { reviewing: 0, approved: 0, rejected: 0, total: 0 },
                mandatorySubmittedToday: false,
                userInputText: '',
                creatorNote: '',
                uploadedImages: [],
                uploadedAudio: null,
                asrHint: '',
                personaTask: null,
              }
            : {}),
          ...pitchHydratePatch,
        });
        return;
      }

      this.setData({
        planningPending: false,
        pendingOrgApproval: false,
        orgRemovedDecision: false,
        onboardingStatus: 'active',
        readyStandalonePostsCount: Number(data.readyStandalonePostsCount || 0),
        canRecordVoice,
        creatorInfo: data.creator || null,
        orgInfo: data.org || null,
        wecomSync,
        inboxUnreadCount,
        activePopupNotice,
        ...pitchHydratePatch,
      });
      this.applyBundleState(data.bundle, creatorSwitched);
      if ((creatorSwitched || !prevCreatorId) && data.bundle?.currentTask) {
        const nextTask = data.bundle.currentTask;
        const src =
          nextTask.status === 'rejected'
            ? nextTask.submission
            : nextTask.draftSubmission || null;
        const hasServerDraft = Boolean(
          src &&
            (String(src.inputText || '').trim() ||
              (Array.isArray(src.imageUrls) && src.imageUrls.length > 0) ||
              String(src.audioUrl || '').trim())
        );
        if (!hasServerDraft) {
          const savedDraft = this.loadLocalDraft(nextCreatorId);
          if (savedDraft && savedDraft.taskId === nextTask.id) {
            this.setData({
              userInputText: String(savedDraft.userInputText || ''),
              creatorNote: String(savedDraft.creatorNote || ''),
              uploadedImages: Array.isArray(savedDraft.uploadedImages)
                ? savedDraft.uploadedImages
                : [],
              uploadedAudio: savedDraft.uploadedAudio || null,
            });
          }
        }
      }
      if (creatorSwitched && this.data.viewTab === 'pitch') {
        this.loadPitches(false);
      }
    } catch (err: any) {
      if (!silent) {
        this.setData({
          loading: false,
          loadError: err?.message || '加载失败，请下拉重试',
        });
        wx.showToast({ title: err?.message || '加载失败，请下拉重试', icon: 'none' });
      }
    }
  },

  onOpenOnboardingBlueprint() {
    wx.navigateTo({ url: '/pages/onboarding/index' });
  },

  onEditOrgOnboarding() {
    wx.navigateTo({ url: '/pages/onboarding/index?edit=1' });
  },

  onEditGoalsOnboarding() {
    wx.navigateTo({ url: '/pages/onboarding/index?edit=1&step=3' });
  },

  async handleOrgTransitionAction(
    endpoint: string,
    action: 'reenter_org' | 'switch_individual'
  ) {
    if (this.data.resolvingOrgAction) return;
    this.setData({ resolvingOrgAction: true });
    try {
      const res = await apiRequest(endpoint, 'POST', { action });
      const nextRoute =
        res.nextRoute ||
        (action === 'reenter_org'
          ? '/pages/onboarding/index?edit=1&step=1'
          : '/pages/onboarding/index');
      wx.reLaunch({ url: nextRoute });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '操作失败，请重试', icon: 'none' });
    } finally {
      this.setData({ resolvingOrgAction: false });
    }
  },

  onWithdrawOrgToReenter() {
    this.handleOrgTransitionAction('/api/mp/onboarding/cancel-org-application', 'reenter_org');
  },

  onWithdrawOrgToIndividual() {
    this.handleOrgTransitionAction(
      '/api/mp/onboarding/cancel-org-application',
      'switch_individual'
    );
  },

  onResolveOrgRemovalToIndividual() {
    this.handleOrgTransitionAction('/api/mp/onboarding/resolve-org-removal', 'switch_individual');
  },

  onResolveOrgRemovalReenterOrg() {
    this.handleOrgTransitionAction('/api/mp/onboarding/resolve-org-removal', 'reenter_org');
  },

  onToggleInlineWecomBind() {
    this.setData({ showInlineWecomBind: !this.data.showInlineWecomBind });
  },

  async onInlineGetWechatPhone(e: WechatMiniprogram.CustomEvent) {
    const code = e.detail?.code;
    if (!code || this.data.bindingWecomPhone) {
      if (!code) {
        wx.showToast({ title: '请点确定授权手机号，或点开二维码直接添加专属顾问', icon: 'none' });
      }
      return;
    }
    this.setData({ bindingWecomPhone: true });
    try {
      const res = await apiRequest('/api/mp/onboarding/bind-wecom-phone', 'POST', {
        phoneCode: code,
      });
      const nextSync = res.wecomSync || res;
      const rawQr = nextSync.pluginQrUrl || '';
      const rawPoster = nextSync.pluginQrPosterUrl || '';
      this.setData({
        wecomSync: {
          ...this.data.wecomSync,
          bound: Boolean(nextSync.bound),
          showBindCard: nextSync.showBindCard !== false && Boolean(rawQr || this.data.wecomSync.pluginQrDisplayUrl),
          mobile: nextSync.mobile || res.mobile || '',
          pluginQrDisplayUrl: rawQr ? resolveMediaUrl(rawQr) : this.data.wecomSync.pluginQrDisplayUrl,
          pluginQrPosterDisplayUrl: rawPoster
            ? resolveMediaUrl(rawPoster)
            : this.data.wecomSync.pluginQrPosterDisplayUrl,
        },
      });
      wx.showToast({
        title: nextSync.bound ? '微信已连通，不再提示！' : '第 1 步完成，点击下方二维码长按添加',
        icon: 'none',
      });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '授权失败，请重试', icon: 'none' });
    } finally {
      this.setData({ bindingWecomPhone: false });
    }
  },

  onInlinePreviewGuidedQr() {
    const url =
      this.data.wecomSync.pluginQrPosterDisplayUrl || this.data.wecomSync.pluginQrDisplayUrl;
    if (!url) {
      wx.showToast({ title: '请联系运营上传企业微信好友码', icon: 'none' });
      return;
    }
    this.setData({ qrPreviewOpened: true });
    wx.previewImage({ current: url, urls: [url] });
  },

  async onConfirmWechatFriendAdded() {
    if (this.data.confirmingWechatFriend) return;
    this.setData({ confirmingWechatFriend: true });
    try {
      const res = await apiRequest('/api/mp/onboarding/confirm-wechat-friend', 'POST', {});
      this.setData({
        wecomSync: {
          ...this.data.wecomSync,
          bound: Boolean(res.wecomSync?.bound ?? true),
        },
        showInlineWecomBind: false,
      });
      wx.showToast({ title: '已确认添加，不再重复提示', icon: 'success' });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '确认失败，请重试', icon: 'none' });
    } finally {
      this.setData({ confirmingWechatFriend: false });
    }
  },

  async onAcceptPopupNotice() {
    const item = this.data.activePopupNotice;
    if (!item) return;
    try {
      const res = await apiRequest(`/api/mp/inbox/${encodeURIComponent(item.id)}/ack`, 'POST', {
        action: 'mark_read',
      });
      this.setData({
        activePopupNotice: res.pendingPopupItem || null,
        inboxUnreadCount: Number(res.unreadCount || 0),
      });
    } catch {
      this.setData({ activePopupNotice: null });
    }
    if (item.actionTarget === 'today') {
      this.setData({ viewTab: 'do' });
      return;
    }
    if (item.actionTarget === 'xhs') {
      wx.switchTab({ url: '/pages/xhs/index' });
      return;
    }
    if (item.actionTarget === 'plan' || item.actionTarget === 'profile') {
      try {
        wx.setStorageSync('__showme_me_open_section__', item.actionTarget === 'profile' ? 'prefs' : 'plan');
      } catch {
        // ignore storage error
      }
      wx.switchTab({ url: '/pages/me/index' });
    }
  },

  async onDismissPopupNoticeLater() {
    const item = this.data.activePopupNotice;
    if (!item) return;
    try {
      const res = await apiRequest(`/api/mp/inbox/${encodeURIComponent(item.id)}/ack`, 'POST', {
        action: 'dismiss_popup',
      });
      this.setData({
        activePopupNotice: res.pendingPopupItem || null,
        inboxUnreadCount: Number(res.unreadCount ?? this.data.inboxUnreadCount),
      });
    } catch {
      this.setData({ activePopupNotice: null });
    }
  },

  onRetryLoad() {
    this.loadTasks(this.data.currentTask?.id || '', false);
  },

  onGoDoTask() {
    this.clearRefreshTimer();
    this.setData({ viewTab: 'do' });
  },

  onContinueBonusTasks() {
    this.setData({ continueBonusMode: true });
  },

  onOpenDoneProgress() {
    this.setData({ viewTab: 'done' });
    this.loadTasks(this.data.currentTask?.id || '', true);
  },

  onSwitchViewTab(e: WechatMiniprogram.CustomEvent) {
    const nextTab = e.currentTarget.dataset.tab as 'do' | 'done' | 'pitch';
    if (!nextTab || nextTab === this.data.viewTab) return;
    if (this.data.isRecording || this.data.isRecordingPitch) {
      this.discardNextRecording = true;
      this.recorder?.stop();
    }
    this.stopAudioPlayback();
    this.setData({ viewTab: nextTab });
    if (nextTab === 'done') {
      this.loadTasks(this.data.currentTask?.id || '', true);
    } else if (nextTab === 'pitch') {
      this.clearRefreshTimer();
      this.loadPitches(this.data.pitches.length > 0);
    } else {
      this.clearRefreshTimer();
    }
  },

  onSelectFilter(e: WechatMiniprogram.CustomEvent) {
    const filter = e.currentTarget.dataset.filter as DoneStatusFilter;
    if (!filter || filter === this.data.statusFilter) return;
    const filteredDoneTasks = this.computeFilteredDoneTasks(this.data.doneTasks, filter);
    this.setData({ statusFilter: filter, filteredDoneTasks });
  },

  onTapDoneTask(e: WechatMiniprogram.CustomEvent) {
    const taskId = e.currentTarget.dataset.id as string;
    const target = this.data.doneTasks.find((t) => t.id === taskId);
    if (!target) return;

    if (target.status === 'rejected') {
      this.clearRefreshTimer();
      this.stopAudioPlayback();
      const exText = String(target?.examples?.text || '').trim();
      const exImgs = Array.isArray(target?.examples?.imageUrls)
        ? target.examples.imageUrls
            .map((u: string) => resolveMediaUrl(u))
            .filter(Boolean)
            .slice(0, 3)
        : [];
      this.setData({
        viewTab: 'do',
        currentTask: target,
        exampleText: exText,
        exampleImages: exImgs,
        ...this.hydrateDraftForTask(target),
      });
      return;
    }

    if (target.status === 'reviewing') {
      wx.showToast({ title: '等待人工审核中，请稍候查看', icon: 'none' });
      return;
    }

    if (target.status === 'approved') {
      wx.showToast({
        title: `已审核通过，已入账 +${target.reviewResult?.rewardedTokens || target.rewardTokens} 积分`,
        icon: 'none',
      });
    }
  },

  onChooseImages() {
    const reqs = this.data.currentTask?.requirements || {};
    const maxImages = reqs.requireImage ? Math.max(1, Number(reqs.maxImages || 3)) : 0;
    const remaining = maxImages - this.data.uploadedImages.length;
    if (remaining <= 0) {
      wx.showToast({ title: maxImages > 0 ? `最多上传 ${maxImages} 张照片` : '本题免拍图', icon: 'none' });
      return;
    }

    this.pickingMedia = true;
    wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed'],
      success: async (res) => {
        if (!res.tempFiles || res.tempFiles.length === 0) {
          this.pickingMedia = false;
          return;
        }
        const startCid = this.lastLoadedCreatorId;
        this.setData({ uploadingMedia: true });
        wx.showLoading({ title: '正在上传照片...' });
        const added: Array<{ localPath: string; serverUrl: string; displayUrl: string }> = [];
        try {
          for (let i = 0; i < res.tempFiles.length; i += 1) {
            const tf = res.tempFiles[i];
            if (startCid && this.lastLoadedCreatorId !== startCid) return;
            wx.showLoading({ title: `正在上传 ${i + 1}/${res.tempFiles.length} 张...` });
            const uploaded = await uploadMediaFile('images', tf.tempFilePath);
            if (startCid && this.lastLoadedCreatorId !== startCid) return;
            added.push({
              localPath: tf.tempFilePath,
              serverUrl: uploaded.url,
              displayUrl: resolveMediaUrl(uploaded.url),
            });
          }
          if (startCid && this.lastLoadedCreatorId !== startCid) return;
          this.setData({ uploadedImages: [...this.data.uploadedImages, ...added] });
          this.saveLocalDraft();
          wx.showToast({ title: `已上传 ${added.length} 张照片`, icon: 'success' });
        } catch (err: any) {
          if (!startCid || this.lastLoadedCreatorId === startCid) {
            wx.showToast({ title: err?.message || '照片上传失败，请重试', icon: 'none' });
          }
        } finally {
          this.pickingMedia = false;
          wx.hideLoading();
          this.setData({ uploadingMedia: false });
        }
      },
      fail: () => {
        this.pickingMedia = false;
      },
    });
  },

  onRemoveImage(e: WechatMiniprogram.CustomEvent) {
    const idx = Number(e.currentTarget.dataset.idx);
    const list = [...this.data.uploadedImages];
    list.splice(idx, 1);
    this.setData({ uploadedImages: list });
    this.saveLocalDraft();
  },

  onPreviewImage(e: WechatMiniprogram.CustomEvent) {
    const current = e.currentTarget.dataset.url as string;
    const urls = this.data.uploadedImages.map((i) => i.localPath || i.displayUrl).filter(Boolean);
    if (!urls.length) return;
    this.pickingMedia = true;
    wx.previewImage({ current: current || urls[0], urls });
  },

  onPreviewExampleImage(e: WechatMiniprogram.CustomEvent) {
    const current = String(e.currentTarget.dataset.url || '');
    const urls = (this.data.exampleImages || []).filter(Boolean);
    if (!urls.length) return;
    this.pickingMedia = true;
    wx.previewImage({ current: current || urls[0], urls });
  },

  promptRecordSetting() {
    wx.showModal({
      title: '需要开启麦克风权限',
      content: '开启后可点击录制语音快速完成任务，或直接用下方输入框打字。',
      confirmText: '去设置',
      confirmColor: '#E62E2D',
      success: (r) => {
        if (r.confirm) {
          wx.openSetting();
        }
      },
    });
  },

  startActualRecording() {
    if (!this.recorder) return;
    this.stopAudioPlayback();
    this.recorder.start({
      duration: 60000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'mp3',
    });
  },

  authorizeAndStartRecord() {
    wx.getSetting({
      success: (settingRes) => {
        const recordAuth = settingRes.authSetting?.['scope.record'];
        if (recordAuth === true) {
          this.startActualRecording();
          return;
        }
        if (recordAuth === false) {
          this.promptRecordSetting();
          return;
        }
        wx.authorize({
          scope: 'scope.record',
          success: () => this.startActualRecording(),
          fail: () => this.promptRecordSetting(),
        });
      },
      fail: () => {
        wx.authorize({
          scope: 'scope.record',
          success: () => this.startActualRecording(),
          fail: () => this.promptRecordSetting(),
        });
      },
    });
  },

  onToggleRecord() {
    if (this.data.uploadingMedia) return;
    if (this.data.isRecording || this.data.isRecordingPitch) {
      this.recorder?.stop();
      return;
    }
    this.recordTarget = 'task';
    this.authorizeAndStartRecord();
  },

  onTogglePitchRecord() {
    if (this.data.uploadingMedia) return;
    if (this.data.isRecording || this.data.isRecordingPitch) {
      this.recorder?.stop();
      return;
    }
    this.recordTarget = 'pitch';
    this.authorizeAndStartRecord();
  },

  async handleAudioUpload(tempFilePath: string, durationSec: number) {
    const startCid = this.lastLoadedCreatorId;
    this.setData({ uploadingMedia: true });
    wx.showLoading({ title: '正在保存语音...' });
    try {
      const res = await uploadMediaFile('audio', tempFilePath, { durationSec });
      if (startCid && this.lastLoadedCreatorId !== startCid) return;
      const finalSec = Number(res.durationSec || durationSec || 1);
      this.setData({
        uploadedAudio: {
          localPath: tempFilePath,
          serverUrl: res.url,
          displayUrl: resolveMediaUrl(res.url),
          durationSec: finalSec,
        },
        asrHint:
          res.hint || `已录制 ${finalSec} 秒语音，可直接试听或点下方提交（无需再打字）`,
      });
      this.saveLocalDraft();
      wx.showToast({ title: '语音已保存', icon: 'success' });
    } catch (err: any) {
      if (!startCid || this.lastLoadedCreatorId === startCid) {
        this.setData({ asrHint: err?.message || '语音上传失败，请重试或直接打字输入' });
        wx.showToast({ title: err?.message || '语音上传失败', icon: 'none' });
      }
    } finally {
      wx.hideLoading();
      this.setData({ uploadingMedia: false });
    }
  },

  onTogglePlayAudio() {
    const audio = this.data.uploadedAudio;
    if (!audio || !this.audioPlayer) return;
    if (this.data.isPlayingAudio) {
      this.audioPlayer.stop();
      return;
    }
    this.playTarget = 'task';
    this.audioPlayer.src = audio.localPath || audio.displayUrl;
    this.audioPlayer.play();
  },

  onRemoveAudio() {
    this.stopAudioPlayback();
    this.setData({ uploadedAudio: null, asrHint: '' });
    this.saveLocalDraft();
  },

  onInputUserText(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ userInputText: e.detail.value });
    this.saveLocalDraft();
  },

  onInputCreatorNote(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ creatorNote: e.detail.value });
    this.saveLocalDraft();
  },

  // ============ 我想拍 / 提报选题想法（v3.9.0） ============
  formatPitches(rawList: any[]) {
    return (Array.isArray(rawList) ? rawList : []).map((item) => ({
      ...item,
      previewImages: (Array.isArray(item?.images) ? item.images : [])
        .map((u: string) => resolveMediaUrl(u))
        .filter(Boolean),
    }));
  },

  async loadPitches(silent = false) {
    const reqCid = this.lastLoadedCreatorId;
    if (!silent) this.setData({ loadingPitches: true, pitchLoadError: '' });
    try {
      const res = await apiRequest('/api/mp/pitches', 'GET');
      if (reqCid && this.lastLoadedCreatorId !== reqCid) return;
      this.setData({
        pitches: this.formatPitches(res?.pitches || []),
        loadingPitches: false,
        pitchLoadError: '',
      });
    } catch (err: any) {
      if (reqCid && this.lastLoadedCreatorId !== reqCid) return;
      this.setData({
        loadingPitches: false,
        pitchLoadError: err?.message || '加载失败，请点击重试',
      });
    }
  },

  onRetryLoadPitches() {
    this.loadPitches(false);
  },

  onPreviewListImage(e: WechatMiniprogram.CustomEvent) {
    const current = String(e.currentTarget.dataset.url || '');
    const urls = Array.isArray(e.currentTarget.dataset.urls)
      ? e.currentTarget.dataset.urls.filter(Boolean)
      : current
        ? [current]
        : [];
    if (!urls.length) return;
    this.pickingMedia = true;
    wx.previewImage({ current: current || urls[0], urls });
  },

  onInputPitchText(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ pitchText: e.detail.value });
    this.saveLocalDraft();
  },

  onChoosePitchImages() {
    const maxImages = 3;
    const remaining = maxImages - this.data.pitchImages.length;
    if (remaining <= 0) {
      wx.showToast({ title: '最多上传 3 张参考图', icon: 'none' });
      return;
    }
    this.pickingMedia = true;
    wx.chooseMedia({
      count: remaining,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed'],
      success: async (res) => {
        if (!res.tempFiles || res.tempFiles.length === 0) {
          this.pickingMedia = false;
          return;
        }
        this.setData({ uploadingMedia: true });
        wx.showLoading({ title: '正在上传参考图...' });
        const startCid = this.lastLoadedCreatorId;
        const added: UploadedImageItem[] = [];
        try {
          for (const tf of res.tempFiles) {
            const uploaded = await uploadMediaFile('images', tf.tempFilePath);
            if (startCid && this.lastLoadedCreatorId !== startCid) return;
            added.push({
              localPath: tf.tempFilePath,
              serverUrl: uploaded.url,
              displayUrl: resolveMediaUrl(uploaded.url),
            });
          }
          if (startCid && this.lastLoadedCreatorId !== startCid) return;
          this.setData({ pitchImages: [...this.data.pitchImages, ...added].slice(0, 3) });
          this.saveLocalDraft();
          wx.showToast({ title: `已上传 ${added.length} 张参考图`, icon: 'success' });
        } catch (err: any) {
          wx.showToast({ title: err?.message || '上传失败，请重试', icon: 'none' });
        } finally {
          this.pickingMedia = false;
          wx.hideLoading();
          this.setData({ uploadingMedia: false });
        }
      },
      fail: () => {
        this.pickingMedia = false;
      },
    });
  },

  onRemovePitchImage(e: WechatMiniprogram.CustomEvent) {
    const idx = Number(e.currentTarget.dataset.idx);
    const list = [...this.data.pitchImages];
    list.splice(idx, 1);
    this.setData({ pitchImages: list });
    this.saveLocalDraft();
  },

  onPreviewPitchImage(e: WechatMiniprogram.CustomEvent) {
    const current = String(e.currentTarget.dataset.url || '');
    const urls = this.data.pitchImages.map((i) => i.localPath || i.displayUrl).filter(Boolean);
    if (!urls.length) return;
    this.pickingMedia = true;
    wx.previewImage({ current: current || urls[0], urls });
  },

  async handlePitchAudioUpload(tempFilePath: string, durationSec: number) {
    const startCid = this.lastLoadedCreatorId;
    this.setData({ uploadingMedia: true });
    wx.showLoading({ title: '正在保存语音...' });
    try {
      const res = await uploadMediaFile('audio', tempFilePath, { durationSec });
      if (startCid && this.lastLoadedCreatorId !== startCid) return;
      const finalSec = Number(res.durationSec || durationSec || 1);
      const transcript = String(res.transcript || '').trim();
      const patch: Record<string, any> = {
        pitchAudio: {
          localPath: tempFilePath,
          serverUrl: res.url,
          displayUrl: resolveMediaUrl(res.url),
          durationSec: finalSec,
        },
        pitchAudioTranscript: transcript,
        pitchAsrHint: transcript
          ? `已转写语音文字，可继续补充或直接提报`
          : res.hint || `已录制 ${finalSec} 秒语音，可直接提报给运营策划`,
      };
      if (transcript && !this.data.pitchText.trim()) {
        patch.pitchText = transcript;
      }
      this.setData(patch);
      this.saveLocalDraft();
      wx.showToast({ title: '语音已保存', icon: 'success' });
    } catch (err: any) {
      this.setData({ pitchAsrHint: err?.message || '语音上传失败，请重试或直接打字' });
      wx.showToast({ title: err?.message || '语音上传失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ uploadingMedia: false });
    }
  },

  onTogglePlayPitchAudio() {
    const audio = this.data.pitchAudio;
    if (!audio || !this.audioPlayer) return;
    if (this.data.isPlayingPitchAudio) {
      this.audioPlayer.stop();
      return;
    }
    this.playTarget = 'pitch';
    this.audioPlayer.src = audio.localPath || audio.displayUrl;
    this.audioPlayer.play();
  },

  onRemovePitchAudio() {
    this.stopAudioPlayback();
    this.setData({ pitchAudio: null, pitchAudioTranscript: '', pitchAsrHint: '' });
    this.saveLocalDraft();
  },

  async onSubmitPitch() {
    if (this.data.submittingPitch || this.data.uploadingMedia) return;
    if (this.data.isRecording || this.data.isRecordingPitch) {
      wx.showToast({ title: '请先结束录音后再提报', icon: 'none' });
      return;
    }
    const textVal = String(this.data.pitchText || '').trim();
    const audio = this.data.canRecordVoice ? this.data.pitchAudio : null;
    if (!textVal && !audio) {
      wx.showToast({
        title: this.data.canRecordVoice ? '请先打字或录制一段想拍的想法' : '请先打字写下想拍的想法',
        icon: 'none',
      });
      return;
    }
    const startCid = this.lastLoadedCreatorId;
    this.setData({ submittingPitch: true });
    try {
      const res = await apiRequest('/api/mp/pitches', 'POST', {
        text: textVal,
        audioUrl: audio?.serverUrl || '',
        audioDurationSec: audio?.durationSec || 0,
        audioTranscript: String(this.data.pitchAudioTranscript || '').trim(),
        images: this.data.pitchImages.map((i) => i.serverUrl).filter(Boolean),
      });
      if (startCid && this.lastLoadedCreatorId !== startCid) return;
      this.stopAudioPlayback();
      this.clearPitchLocalDraft();
      this.setData({
        pitchText: '',
        pitchImages: [],
        pitchAudio: null,
        pitchAudioTranscript: '',
        pitchAsrHint: '',
        pitches: this.formatPitches(res?.pitches || []),
      });
      wx.showToast({
        title: '已提报给运营，润色成选题后会通知你',
        icon: 'none',
        duration: 2400,
      });
    } catch (err: any) {
      if (!startCid || this.lastLoadedCreatorId === startCid) {
        wx.showToast({ title: err?.message || '提报失败，请重试', icon: 'none' });
      }
    } finally {
      this.setData({ submittingPitch: false });
    }
  },

  onToggleBriefHint() {
    const ctx = this.data.currentTask?.briefContextForCreator;
    const hasExpandable = Boolean(
      ctx &&
        ((ctx.topicTitle && (ctx.contentDirection || ctx.keyReminder)) ||
          (!ctx.topicTitle && ctx.contentDirection && ctx.keyReminder))
    );
    if (!hasExpandable) return;
    this.setData({ showBriefHint: !this.data.showBriefHint });
  },

  onInputPersonaText(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ personaInputText: e.detail.value });
  },

  async onSubmitPersonaTask() {
    const pTask = this.data.personaTask;
    if (!pTask || this.data.submittingPersona) return;
    const textVal = String(this.data.personaInputText || '').trim();
    if (textVal.length < 4) {
      wx.showToast({ title: '随口写 1 句（至少 4 个字）就可以啦', icon: 'none' });
      return;
    }
    this.setData({ submittingPersona: true, personaSuccessMsg: '' });
    try {
      const res = await apiRequest(`/api/mp/micro-tasks/${pTask.id}/submit`, 'POST', {
        inputText: textVal,
        imageUrls: [],
      });
      const rewarded = Number(res?.rewardedTokens || pTask.rewardTokens || 15);
      const nextMsg =
        res?.message || `已记住，下次写稿更像你 +${rewarded} 积分`;
      this.setData({
        personaInputText: '',
        personaSuccessMsg: nextMsg,
      });
      if (res?.bundle) {
        this.applyBundleState(res.bundle, false);
      } else {
        await this.loadTasks('', true);
      }
      wx.showToast({ title: nextMsg, icon: 'none', duration: 2200 });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '提交失败，请重试', icon: 'none' });
    } finally {
      this.setData({ submittingPersona: false });
    }
  },

  async onSkipPersonaTask() {
    const pTask = this.data.personaTask;
    if (!pTask || this.data.skippingPersona) return;
    this.setData({ skippingPersona: true, personaSuccessMsg: '' });
    try {
      const res = await apiRequest(`/api/mp/micro-tasks/${pTask.id}/skip-persona`, 'POST', {});
      this.setData({ personaInputText: '' });
      if (res?.bundle) {
        this.applyBundleState(res.bundle, false);
      } else if (res?.personaTask) {
        this.setData({ personaTask: res.personaTask });
      }
      wx.showToast({ title: '已为你换一道更轻松的问题', icon: 'none' });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '换题失败，请重试', icon: 'none' });
    } finally {
      this.setData({ skippingPersona: false });
    }
  },

  onGoToXhsTab() {
    wx.switchTab({ url: '/pages/xhs/index' });
  },

  onGoBackfillXhsId() {
    wx.navigateTo({
      url: '/pages/onboarding/index?mode=view_plan',
    });
  },

  async onDismissDriftAlert() {
    try {
      const res = await apiRequest('/api/mp/onboarding/dismiss-drift-alert', 'POST', {});
      this.setData({ creatorInfo: res.creator || { ...(this.data.creatorInfo || {}), profileDriftAlert: null } });
    } catch {
      this.setData({
        creatorInfo: { ...(this.data.creatorInfo || {}), profileDriftAlert: null },
      });
    }
  },

  async onWithdrawTask(e: WechatMiniprogram.CustomEvent) {
    const taskId = String(e.currentTarget.dataset.id || this.data.latestReviewingTaskId || '');
    if (!taskId || this.data.withdrawingTaskId) return;
    this.setData({ withdrawingTaskId: taskId });
    try {
      const res = await apiRequest(`/api/mp/micro-tasks/${taskId}/withdraw`, 'POST', {});
      this.clearRefreshTimer();
      this.clearTaskLocalDraft();
      this.setData({ viewTab: 'do', continueBonusMode: true });
      this.applyBundleState(res.bundle, true);
      wx.showToast({ title: '已撤回，原素材已自动回填', icon: 'none' });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '撤回失败，可能已审核完毕', icon: 'none' });
      this.loadTasks('', true);
    } finally {
      this.setData({ withdrawingTaskId: '' });
    }
  },

  async onSwapCurrentTask() {
    const task = this.data.currentTask;
    if (!task || this.data.swappingTask) return;
    if (!this.data.canSwapTaskToday) {
      wx.showToast({ title: '今日 1 次换题机会已用完，明天自动恢复', icon: 'none' });
      return;
    }
    this.setData({ swappingTask: true });
    try {
      const res = await apiRequest(`/api/mp/micro-tasks/${task.id}/swap`, 'POST', {
        reason: this.data.creatorNote.trim() || '今日不便拍摄该场景，申请换题',
      });
      this.clearTaskLocalDraft();
      this.applyBundleState(res.bundle, true);
      wx.showToast({ title: '已为你换一道轻松的新题', icon: 'success' });
    } catch (err: any) {
      wx.showToast({ title: err?.message || '换题失败', icon: 'none' });
    } finally {
      this.setData({ swappingTask: false });
    }
  },

  async onSubmitTask() {
    const task = this.data.currentTask;
    if (!task || this.data.submitting || this.data.uploadingMedia) return;
    if (this.data.isRecording || this.data.isRecordingPitch) {
      wx.showToast({ title: '请先点击结束录音后再提交', icon: 'none' });
      return;
    }

    const reqs = task.requirements || {};
    const imgCount = this.data.uploadedImages.length;
    const textVal = this.data.userInputText.trim();
    const audio = this.data.canRecordVoice ? this.data.uploadedAudio : null;

    if (reqs.requireImage && imgCount < (reqs.minImages || 1)) {
      wx.showToast({ title: `请先上传至少 ${reqs.minImages || 1} 张照片`, icon: 'none' });
      return;
    }
    if (reqs.requireTextOrVoice && !textVal && !audio) {
      wx.showToast({
        title: this.data.canRecordVoice ? '请先录制一段语音或输入文字感受' : '请先输入文字感受',
        icon: 'none',
      });
      return;
    }

    const wasRejected = task.status === 'rejected';
    const wasFirstMandatory = Number(task.seqNo) === 1;
    const nextImageUrls = reqs.requireImage
      ? this.data.uploadedImages.map((i) => i.serverUrl)
      : [];
    const nextAudioUrl = audio?.serverUrl || '';

    // Prevent accidental identical re-submission of a rejected task
    if (wasRejected && task.submission) {
      const prevImages: string[] = Array.isArray(task.submission.imageUrls)
        ? task.submission.imageUrls.map(String).filter(Boolean)
        : [];
      const prevText = String(task.submission.inputText || '').trim();
      const prevAudio = String(task.submission.audioUrl || '').trim();
      const sameImages =
        prevImages.length === nextImageUrls.length &&
        prevImages.every((u, idx) => u === nextImageUrls[idx]);
      if (sameImages && prevText === textVal && prevAudio === nextAudioUrl) {
        wx.showToast({
          title: '请先按未通过理由更换照片或修改内容后再提交',
          icon: 'none',
          duration: 2400,
        });
        return;
      }
    }

    this.setData({ submitting: true });
    try {
      const res = await apiRequest(`/api/mp/micro-tasks/${task.id}/submit`, 'POST', {
        imageUrls: nextImageUrls,
        inputText: textVal,
        audioUrl: nextAudioUrl,
        audioDurationSec: audio?.durationSec || 0,
        creatorNote: this.data.creatorNote.trim(),
      });

      if (wasFirstMandatory) {
        this.setData({ continueBonusMode: false });
      }
      this.clearTaskLocalDraft();
      this.applyBundleState(res.bundle, true);
      wx.showToast({
        title: wasRejected ? '已重新提交，等待人工审核' : '已提交，等待人工审核',
        icon: 'none',
        duration: 1800,
      });
    } catch (err: any) {
      wx.showToast({
        title: err?.message || '提交失败，请检查后重试',
        icon: 'none',
        duration: 2400,
      });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
