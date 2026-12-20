import {
  clearOpsAdminSession,
  getStoredOpsAdminToken,
  getStoredOpsAdminUser,
  opsAdminLogin,
  opsApiRequest,
  resolveMediaUrl,
  uploadOpsReviewVoice,
} from '../../utils/opsRequest';
import type { OpsAdminUser } from '../../utils/opsRequest';

declare function getCurrentPages(): any[];

type ReviewMode = 'tasks' | 'reviewed';

interface DraftAudioState {
  localPath: string;
  serverUrl: string;
  displayUrl: string;
  durationSec: number;
  transcript: string;
}

interface LastUndoState {
  itemType: 'micro_task';
  id: string;
  authorName: string;
  actionLabel: string;
}

Page({
  data: {
    navTitle: '任务审核台',
    isAuthed: false,
    adminUser: null as OpsAdminUser | null,
    loginUsername: '',
    loginPassword: '',
    loggingIn: false,

    loading: false,
    hasLoadedOnce: false,

    activeMode: 'tasks' as ReviewMode,
    selectedOrgId: 'all' as string,
    hasManualOrgSelection: false,
    orgOptions: [] as any[],

    allPendingTasks: [] as any[],
    allReviewedItems: [] as any[],

    filteredTasks: [] as any[],
    activeList: [] as any[],
    reviewedDisplayList: [] as any[],

    currentIndex: 0,
    currentItem: null as any,
    currentSlide: 0,

    emptyTitle: '当前待审任务已全部审完',
    emptySubtitle: '所有博主提交的任务均已处理完毕，与网页端状态实时同步',
    emptyActionText: '查看已审任务',
    emptyNextAction: 'reviewed' as 'reviewed' | 'all_orgs' | 'refresh',

    draftAudio: null as DraftAudioState | null,
    draftText: '',
    voiceStatusHint: '',
    showTextBox: false,
    isRecording: false,
    recordSeconds: 0,
    uploadingVoice: false,
    deciding: false,

    playingSource: '' as '' | 'draft' | 'submission' | 'history',
    playingHistoryUid: '',

    lastUndoItem: null as LastUndoState | null,
    showQueueSheet: false,
    showTaskBriefDetail: false,
    showExamples: false,
    quickRejectTags: ['画质模糊重拍', '背景杂乱换角度', '细节太少补感受', '含水印/网图'],
  },

  recorder: null as WechatMiniprogram.RecorderManager | null,
  audioPlayer: null as WechatMiniprogram.InnerAudioContext | null,
  recordTimer: 0 as number,
  touchStartMs: 0 as number,
  stopOnTouchEnd: false as boolean,
  discardNextRecording: false as boolean,
  hasRecordPermission: false as boolean,
  previewingImage: false as boolean,

  onLoad(options?: Record<string, string>) {
    if (options?.orgId) {
      this.setData({
        selectedOrgId: String(options.orgId),
        hasManualOrgSelection: true,
      });
    }
    if (options?.mode === 'tasks' || options?.mode === 'reviewed') {
      this.setData({ activeMode: options.mode });
    }
    this.initRecorder();
    this.initAudioPlayer();
    this.checkRecordPermissionSilent();

    const token = getStoredOpsAdminToken();
    const adminUser = getStoredOpsAdminUser();
    if (token) {
      if (adminUser?.role === 'org_manager') {
        clearOpsAdminSession();
        this.setData({ isAuthed: false, adminUser: null });
        wx.showModal({
          title: '请使用电脑网页端',
          content: '机构主理人账号请使用电脑浏览器登录专属数据看板',
          showCancel: false,
        });
        return;
      }
      this.setData({
        isAuthed: true,
        adminUser,
      });
      this.loadQueue(false);
    }
  },

  onShow() {
    if (this.previewingImage) {
      this.previewingImage = false;
      return;
    }
    if (this.data.isAuthed && this.data.hasLoadedOnce && !this.data.isRecording && !this.data.uploadingVoice) {
      this.loadQueue(true);
    }
  },

  onHide() {
    this.stopAudioPlayback();
    if (this.data.isRecording) {
      this.discardNextRecording = true;
      this.recorder?.stop();
    }
  },

  onUnload() {
    this.clearRecordTimer();
    this.stopAudioPlayback();
    if (this.data.isRecording) {
      this.discardNextRecording = true;
      this.recorder?.stop();
    }
    if (this.audioPlayer) {
      this.audioPlayer.destroy();
      this.audioPlayer = null;
    }
  },

  async onPullDownRefresh() {
    if (this.data.isAuthed) {
      await this.loadQueue(true);
    }
    wx.stopPullDownRefresh();
  },

  onShareAppMessage() {
    return {
      title: 'ShowMe 运营任务审核台',
      path: '/pages/ops-review/index',
    };
  },

  checkRecordPermissionSilent() {
    wx.getSetting({
      success: (res) => {
        if (res.authSetting?.['scope.record'] === true) {
          this.hasRecordPermission = true;
        }
      },
    });
  },

  clearRecordTimer() {
    if (this.recordTimer) {
      clearInterval(this.recordTimer);
      this.recordTimer = 0;
    }
  },

  initAudioPlayer() {
    if (typeof wx.createInnerAudioContext !== 'function') return;
    const player = wx.createInnerAudioContext();
    player.onStop(() => {
      this.setData({ playingSource: '', playingHistoryUid: '' });
    });
    player.onEnded(() => {
      this.setData({ playingSource: '', playingHistoryUid: '' });
    });
    player.onError(() => {
      this.setData({ playingSource: '', playingHistoryUid: '' });
      wx.showToast({ title: '音频播放失败，请重试', icon: 'none' });
    });
    this.audioPlayer = player;
  },

  stopAudioPlayback() {
    if (this.audioPlayer && this.data.playingSource) {
      this.audioPlayer.stop();
    }
    if (this.data.playingSource || this.data.playingHistoryUid) {
      this.setData({ playingSource: '', playingHistoryUid: '' });
    }
  },

  initRecorder() {
    if (typeof wx.getRecorderManager !== 'function') return;
    const recorder = wx.getRecorderManager();
    recorder.onStart(() => {
      this.discardNextRecording = false;
      this.clearRecordTimer();
      this.setData({
        isRecording: true,
        recordSeconds: 0,
        voiceStatusHint: '',
      });
      this.recordTimer = setInterval(() => {
        this.setData({ recordSeconds: this.data.recordSeconds + 1 });
      }, 1000);
    });
    recorder.onStop(async (res) => {
      this.clearRecordTimer();
      const shouldDiscard = this.discardNextRecording;
      this.discardNextRecording = false;
      const elapsedSec = Math.max(
        1,
        Math.round((res.duration || this.data.recordSeconds * 1000) / 1000)
      );
      this.setData({ isRecording: false });
      if (shouldDiscard) return;
      if (!res.tempFilePath || (res.duration > 0 && res.duration < 450)) {
        wx.showToast({ title: '录音太短，轻点一下即可免提开始讲', icon: 'none' });
        return;
      }
      await this.handleVoiceUpload(res.tempFilePath, elapsedSec);
    });
    recorder.onError((err) => {
      this.clearRecordTimer();
      this.setData({
        isRecording: false,
        voiceStatusHint: err?.errMsg || '麦克风未启动，可点击右侧「文字」补充意见',
      });
    });
    this.recorder = recorder;
  },

  onInputLoginField(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const field = String(e.currentTarget.dataset.field || '');
    if (field === 'loginUsername' || field === 'loginPassword') {
      this.setData({ [field]: e.detail.value } as any);
    }
  },

  async onSubmitAdminLogin() {
    if (this.data.loggingIn) return;
    const username = this.data.loginUsername.trim();
    const password = this.data.loginPassword;
    if (!username || !password) {
      wx.showToast({ title: '请输入运营账号和密码', icon: 'none' });
      return;
    }
    this.setData({ loggingIn: true });
    try {
      const res = await opsAdminLogin(username, password);
      if (res.adminUser?.role === 'org_manager') {
        clearOpsAdminSession();
        this.setData({
          loggingIn: false,
          isAuthed: false,
          adminUser: null,
          loginPassword: '',
        });
        wx.showModal({
          title: '请使用电脑网页端',
          content: '机构主理人账号请使用电脑浏览器登录专属数据看板',
          showCancel: false,
        });
        return;
      }
      this.setData({
        loggingIn: false,
        isAuthed: true,
        adminUser: res.adminUser,
        loginPassword: '',
      });
      await this.loadQueue(false);
    } catch (err: any) {
      this.setData({ loggingIn: false });
      wx.showToast({ title: err?.message || '登录失败，请核对账号密码', icon: 'none' });
    }
  },

  onNavbarBack() {
    const app = getApp() as any;
    if (app?.globalData) {
      app.globalData.skipOpsAutoRedirectOnce = true;
    }
    const pages = getCurrentPages();
    if (pages.length > 1) {
      wx.navigateBack({ delta: 1 });
      return;
    }
    if (app?.globalData?.bound) {
      wx.switchTab({ url: '/pages/today/index' });
      return;
    }
    wx.reLaunch({ url: '/pages/onboarding/index?skipOps=1' });
  },

  onLogoutAdmin() {
    this.stopAudioPlayback();
    clearOpsAdminSession();
    this.setData({
      isAuthed: false,
      adminUser: null,
      showQueueSheet: false,
      hasLoadedOnce: false,
      currentItem: null,
      lastUndoItem: null,
      draftAudio: null,
      draftText: '',
    });
  },

  decorateTaskItem(t: any) {
    const sub = t.submission || {};
    const imgs = Array.isArray(sub.imageUrls)
      ? sub.imageUrls.map((u: string) => resolveMediaUrl(u)).filter(Boolean)
      : [];
    const ex = t.examples || {};
    const exampleText = typeof ex.text === 'string' ? ex.text.trim() : '';
    const exampleImages = Array.isArray(ex.imageUrls)
      ? ex.imageUrls.map((u: string) => resolveMediaUrl(u)).filter(Boolean).slice(0, 3)
      : [];
    return {
      ...t,
      displayImages: imgs,
      displayBody: sub.inputText || sub.asrTranscript || '（博主未填写文字，请试听上方原声或查看实拍图）',
      tags: [],
      submissionAudioDisplayUrl: sub.audioUrl ? resolveMediaUrl(sub.audioUrl) : '',
      submissionAudioSec: Math.max(1, Number(sub.audioDurationSec || 1)),
      creatorNote: sub.creatorNote || '',
      exampleText,
      exampleImages,
      hasExamples: Boolean(exampleText || exampleImages.length > 0),
    };
  },

  decorateReviewedItem(item: any) {
    const ops = item.opsReview || item.reviewResult?.opsReview || null;
    const st = ops?.aiStructured || null;
    const isApproved = item.status === 'approved';
    const rawAudioUrl = ops?.feedbackAudioUrl || item.reviewResult?.feedbackAudioUrl || '';
    const hasAudio = Boolean(rawAudioUrl);
    const isAiEnhanced = Boolean(ops?.aiEnhanced || st?.organizedBy === 'llm' || hasAudio);
    const headlineSummary = String(st?.headline || item.reviewResult?.statusText || '').trim();
    const norm = (s: string) => s.replace(/[。！？!?，,；;：\s]+/g, '');
    const headlineNorm = norm(headlineSummary);

    const aiBullets: string[] = [];
    if (Array.isArray(st?.aiTracePoints)) {
      for (const pt of st.aiTracePoints) {
        const cleanPt = String(pt || '').trim();
        if (cleanPt && norm(cleanPt) !== headlineNorm) {
          aiBullets.push(`AI 痕迹：${cleanPt}`);
        }
      }
    }
    if (Array.isArray(st?.actionItems)) {
      for (const act of st.actionItems) {
        const cleanAct = String(act || '').trim();
        if (cleanAct && norm(cleanAct) !== headlineNorm) {
          aiBullets.push(`修改建议：${cleanAct}`);
        }
      }
    }

    const rawTranscript = String(ops?.rawTranscript || '').trim();
    const showRawTranscript = Boolean(rawTranscript && norm(rawTranscript) !== headlineNorm);
    const summaryLabel = isAiEnhanced
      ? 'AI 提炼要点'
      : isApproved
        ? '审核结论'
        : '打回理由';

    const badgeText = isApproved ? '任务已过审' : '已打回重做';
    const badgeClass = isApproved ? 'pill-green' : 'pill-red';

    return {
      ...item,
      uid: `micro_task-${item.id}`,
      typeLabel: `第 ${item.seqNo || 1} 题任务`,
      badgeText,
      badgeClass,
      summaryLabel,
      headlineSummary,
      aiBullets,
      rawTranscript: showRawTranscript ? rawTranscript : '',
      rawNotePrefix: hasAudio ? '语音原话：' : '文字意见：',
      audioDisplayUrl: rawAudioUrl ? resolveMediaUrl(rawAudioUrl) : '',
    };
  },

  applyQueueSnapshot(snapshot: any, preserveCurrentId = '') {
    const allPendingTasks = (snapshot.pendingTasks || []).map((t: any) => this.decorateTaskItem(t));
    const reviewedTasksOnly = (snapshot.reviewedItems || []).filter(
      (r: any) => r.itemType === 'micro_task'
    );
    const reviewedDisplayList = reviewedTasksOnly.map((r: any) => this.decorateReviewedItem(r));
    const orgOptions = (Array.isArray(snapshot.orgOptions) ? snapshot.orgOptions : []).filter(
      (o: any) => o.id === 'all' || Number(o.pendingTaskCount || 0) > 0
    );

    let selectedOrgId = this.data.selectedOrgId;
    if (!this.data.hasManualOrgSelection || !orgOptions.some((o: any) => o.id === selectedOrgId)) {
      selectedOrgId = 'all';
    }

    const activeMode: ReviewMode = this.data.activeMode === 'reviewed' ? 'reviewed' : 'tasks';

    this.recomputeFilteredView({
      allPendingTasks,
      allReviewedItems: reviewedTasksOnly,
      reviewedDisplayList,
      orgOptions,
      selectedOrgId,
      activeMode,
      preserveCurrentId,
      adminUser: snapshot.currentAdmin || this.data.adminUser,
    });
  },

  recomputeFilteredView(params: {
    allPendingTasks: any[];
    allReviewedItems: any[];
    reviewedDisplayList: any[];
    orgOptions: any[];
    selectedOrgId: string;
    activeMode: ReviewMode;
    preserveCurrentId?: string;
    adminUser?: OpsAdminUser | null;
  }) {
    const {
      allPendingTasks,
      allReviewedItems,
      reviewedDisplayList,
      orgOptions,
      selectedOrgId,
      activeMode,
      preserveCurrentId = '',
      adminUser = this.data.adminUser,
    } = params;

    const filterByOrg = (list: any[]) =>
      selectedOrgId === 'all' || !selectedOrgId
        ? list
        : list.filter((item) => item.author?.orgId === selectedOrgId);

    const filteredTasks = filterByOrg(allPendingTasks);
    const activeList = filteredTasks;

    let nextIndex = this.data.currentIndex;
    if (preserveCurrentId) {
      const foundIdx = activeList.findIndex((x) => x.id === preserveCurrentId);
      nextIndex = foundIdx >= 0 ? foundIdx : Math.min(nextIndex, Math.max(0, activeList.length - 1));
    } else {
      nextIndex = Math.min(nextIndex, Math.max(0, activeList.length - 1));
    }

    const currentItem = activeList[nextIndex] || null;
    const prevId = this.data.currentItem?.id || '';
    const itemChanged = (currentItem?.id || '') !== prevId;

    let emptyTitle = '当前待审任务已全部审完';
    let emptySubtitle = '所有博主提交的任务均已处理完毕，与网页端状态实时同步';
    let emptyActionText = '查看已审任务';
    let emptyNextAction: 'reviewed' | 'all_orgs' | 'refresh' = 'reviewed';

    if (!currentItem) {
      const totalOtherOrgTasks = allPendingTasks.length - filteredTasks.length;
      if (totalOtherOrgTasks > 0 && selectedOrgId !== 'all') {
        emptyTitle = '当前机构待审任务已审完';
        emptySubtitle = `其他机构还有 ${totalOtherOrgTasks} 条待审任务`;
        emptyActionText = `切换查看全部机构 (${allPendingTasks.length})`;
        emptyNextAction = 'all_orgs';
      } else if (reviewedDisplayList.length > 0) {
        emptyActionText = '查看已审任务';
        emptyNextAction = 'reviewed';
      } else {
        emptyActionText = '刷新同步队列';
        emptyNextAction = 'refresh';
      }
    }

    const activeOrgObj = orgOptions.find((o: any) => o.id === selectedOrgId);
    const navTitle =
      activeMode === 'reviewed'
        ? '已审任务'
        : activeOrgObj && selectedOrgId !== 'all'
          ? activeOrgObj.orgName
          : '任务审核台';

    const patch: Record<string, any> = {
      loading: false,
      hasLoadedOnce: true,
      adminUser,
      navTitle,
      allPendingTasks,
      allReviewedItems,
      reviewedDisplayList,
      orgOptions,
      selectedOrgId,
      activeMode,
      filteredTasks,
      activeList,
      currentIndex: nextIndex,
      currentItem,
      emptyTitle,
      emptySubtitle,
      emptyActionText,
      emptyNextAction,
    };

    if (itemChanged) {
      this.stopAudioPlayback();
      patch.currentSlide = 0;
      patch.draftAudio = null;
      patch.draftText = '';
      patch.voiceStatusHint = '';
      patch.showTextBox = false;
      patch.showTaskBriefDetail = false;
      patch.showExamples = false;
    }

    this.setData(patch);
  },

  async loadQueue(silent = false) {
    if (!silent) {
      this.setData({ loading: true });
    }
    try {
      const res = await opsApiRequest('/api/admin/ops-review/queue', 'GET');
      this.applyQueueSnapshot(res, this.data.currentItem?.id || '');
    } catch (err: any) {
      this.setData({ loading: false });
      if (err?.isUnauthorized) {
        this.setData({ isAuthed: false, adminUser: null });
      }
      wx.showToast({ title: err?.message || '同步审核队列失败', icon: 'none' });
    }
  },

  onSlideChange(e: WechatMiniprogram.CustomEvent<{ current: number }>) {
    this.setData({ currentSlide: Number(e.detail?.current || 0) });
  },

  onToggleTaskBriefDetail() {
    this.setData({ showTaskBriefDetail: !this.data.showTaskBriefDetail });
  },

  onToggleExamples() {
    this.setData({ showExamples: !this.data.showExamples });
  },

  onPreviewExampleImage(e: WechatMiniprogram.CustomEvent) {
    const current = String(e.currentTarget.dataset.url || '');
    const urls: string[] = this.data.currentItem?.exampleImages || [];
    if (!urls.length) return;
    this.previewingImage = true;
    wx.previewImage({
      current: current || urls[0],
      urls,
    });
  },

  onPreviewSlide(e: WechatMiniprogram.CustomEvent) {
    const current = String(e.currentTarget.dataset.url || '');
    const urls: string[] = this.data.currentItem?.displayImages || [];
    if (!urls.length) return;
    this.previewingImage = true;
    wx.previewImage({
      current: current || urls[0],
      urls,
    });
  },

  onToggleSubmissionAudio() {
    const url = this.data.currentItem?.submissionAudioDisplayUrl || '';
    if (!url || !this.audioPlayer) return;
    if (this.data.playingSource === 'submission') {
      this.audioPlayer.stop();
      return;
    }
    this.audioPlayer.src = url;
    this.setData({ playingSource: 'submission', playingHistoryUid: '' });
    this.audioPlayer.play();
  },

  onTogglePlayDraftAudio() {
    const draft = this.data.draftAudio;
    if (!draft || !this.audioPlayer) return;
    if (this.data.playingSource === 'draft') {
      this.audioPlayer.stop();
      return;
    }
    this.audioPlayer.src = draft.localPath || draft.displayUrl;
    this.setData({ playingSource: 'draft', playingHistoryUid: '' });
    this.audioPlayer.play();
  },

  onPlayHistoryAudio(e: WechatMiniprogram.CustomEvent) {
    const url = String(e.currentTarget.dataset.url || '');
    const uid = String(e.currentTarget.dataset.uid || '');
    if (!url || !this.audioPlayer) return;
    if (this.data.playingSource === 'history' && this.data.playingHistoryUid === uid) {
      this.audioPlayer.stop();
      return;
    }
    this.audioPlayer.src = url;
    this.setData({ playingSource: 'history', playingHistoryUid: uid });
    this.audioPlayer.play();
  },

  onClearDraftVoice() {
    this.stopAudioPlayback();
    this.setData({
      draftAudio: null,
      voiceStatusHint: '',
    });
  },

  onToggleTextBox() {
    const nextOpen = !this.data.showTextBox;
    const patch: Record<string, any> = { showTextBox: nextOpen };
    if (nextOpen) patch.lastUndoItem = null;
    this.setData(patch);
  },

  onTapQuickRejectTag(e: WechatMiniprogram.CustomEvent) {
    const tag = String(e.currentTarget.dataset.tag || '').trim();
    if (!tag) return;
    const prev = this.data.draftText.trim();
    const nextText = prev ? (prev.includes(tag) ? prev : `${prev}；${tag}`) : tag;
    this.setData({
      draftText: nextText,
      showTextBox: true,
      lastUndoItem: null,
    });
  },

  onInputDraftText(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ draftText: e.detail.value });
  },

  promptMicPermission() {
    wx.showModal({
      title: '需要麦克风权限',
      content: '开启后可边看小红书预览边随口讲审核意见，由 AI 自动整理要点。',
      confirmText: '去开启',
      confirmColor: '#E62E2D',
      success: (res) => {
        if (res.confirm) {
          wx.openSetting({
            success: (s) => {
              if (s.authSetting?.['scope.record']) {
                this.hasRecordPermission = true;
              }
            },
          });
        }
      },
    });
  },

  startRecordingNow() {
    if (!this.recorder) return;
    this.stopAudioPlayback();
    this.recorder.start({
      duration: 120000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'mp3',
    });
  },

  onVoiceTouchStart() {
    if (this.data.uploadingVoice || this.data.deciding) return;
    if (this.data.lastUndoItem) {
      this.setData({ lastUndoItem: null });
    }

    // If already recording in hands-free mode, tapping stops recording on touch end
    if (this.data.isRecording) {
      this.stopOnTouchEnd = true;
      return;
    }

    this.stopOnTouchEnd = false;
    this.touchStartMs = Date.now();

    if (this.hasRecordPermission) {
      this.startRecordingNow();
      return;
    }

    wx.getSetting({
      success: (s) => {
        const auth = s.authSetting?.['scope.record'];
        if (auth === true) {
          this.hasRecordPermission = true;
          this.startRecordingNow();
          return;
        }
        if (auth === false) {
          this.promptMicPermission();
          return;
        }
        wx.authorize({
          scope: 'scope.record',
          success: () => {
            this.hasRecordPermission = true;
            wx.showToast({ title: '已授权，轻点或按住即可开始讲', icon: 'none' });
          },
          fail: () => this.promptMicPermission(),
        });
      },
    });
  },

  onVoiceTouchEnd() {
    if (!this.data.isRecording) return;
    if (this.stopOnTouchEnd) {
      this.stopOnTouchEnd = false;
      this.recorder?.stop();
      return;
    }
    const heldMs = Date.now() - this.touchStartMs;
    // Held >= 550ms -> walkie-talkie release stops immediately; < 550ms -> hands-free mode while swiping slides!
    if (heldMs >= 550) {
      this.recorder?.stop();
    }
  },

  onVoiceTouchCancel() {
    if (this.data.isRecording && Date.now() - this.touchStartMs >= 550) {
      this.recorder?.stop();
    }
  },

  async handleVoiceUpload(tempFilePath: string, durationSec: number) {
    this.setData({ uploadingVoice: true });
    try {
      const res = await uploadOpsReviewVoice(tempFilePath, durationSec);
      const cleanTranscript = String(res.transcript || '').trim();
      const prevText = this.data.draftText.trim();
      const mergedText = cleanTranscript
        ? prevText
          ? `${prevText}；${cleanTranscript}`
          : cleanTranscript
        : prevText;

      this.setData({
        uploadingVoice: false,
        draftAudio: {
          localPath: tempFilePath,
          serverUrl: res.url,
          displayUrl: res.displayUrl,
          durationSec: Math.max(1, Number(res.durationSec || durationSec || 1)),
          transcript: cleanTranscript,
        },
        draftText: mergedText,
        voiceStatusHint: cleanTranscript
          ? '语音已转写，点「需修改」或「通过」时 AI 将自动归纳条理'
          : res.hint || '已保存原声语音，可直接点「需修改」或补充关键词',
      });
    } catch (err: any) {
      this.setData({ uploadingVoice: false });
      wx.showToast({ title: err?.message || '语音上传失败，请重试', icon: 'none' });
    }
  },

  async submitDecision(decision: 'approve' | 'reject') {
    const item = this.data.currentItem;
    if (!item || this.data.deciding || this.data.uploadingVoice) return;

    if (this.data.isRecording) {
      wx.showToast({ title: '请先点录音按钮结束当前语音', icon: 'none' });
      return;
    }

    const rawText = this.data.draftText.trim();
    const audioUrl = this.data.draftAudio?.serverUrl || '';
    const audioSec = this.data.draftAudio?.durationSec || 0;

    if (decision === 'reject' && !rawText && !audioUrl) {
      wx.showToast({
        title: '请先点中间随口说一句打回理由，或点「文字」写几个字',
        icon: 'none',
        duration: 2400,
      });
      return;
    }

    this.setData({ deciding: true });
    try {
      const endpoint = `/api/admin/ops-review/tasks/${item.id}/decide`;

      const res = await opsApiRequest(endpoint, 'POST', {
        decision,
        source: 'miniprogram',
        rawTranscript: rawText,
        feedbackAudioUrl: audioUrl || undefined,
        audioDurationSec: audioSec || undefined,
      });

      const outcome = res.reviewOutcome || null;
      let actionLabel = decision === 'approve' ? '已通过' : '已打回重做';
      if (decision === 'approve' && outcome) {
        if (outcome.type === 'draft_created') {
          actionLabel = '已通过 · 已生成草稿（去电脑确认）';
        } else if (outcome.type === 'pooled') {
          actionLabel = `已通过 · 已入素材库（现储备 ${Number(outcome.materialPoolCount || 0)} 篇）`;
        }
      }

      this.setData({
        deciding: false,
        currentSlide: 0,
        draftAudio: null,
        draftText: '',
        voiceStatusHint: '',
        showTextBox: false,
        showTaskBriefDetail: false,
        showExamples: false,
        lastUndoItem: {
          itemType: 'micro_task',
          id: item.id,
          authorName: item.author?.creatorName || '博主',
          actionLabel,
        },
      });
      wx.showToast({ title: actionLabel, icon: 'none', duration: 2200 });

      this.applyQueueSnapshot(res, '');
      (wx as any).pageScrollTo?.({ scrollTop: 0, duration: 120 });
    } catch (err: any) {
      this.setData({ deciding: false });
      wx.showToast({ title: err?.message || '提交审核失败，请重试', icon: 'none', duration: 2500 });
    }
  },

  onTapApprove() {
    this.submitDecision('approve');
  },

  onTapNeedsRevision() {
    this.submitDecision('reject');
  },

  async performUndo(id: string, authorName: string) {
    if (this.data.deciding) return;
    this.setData({ deciding: true });
    try {
      const endpoint = `/api/admin/ops-review/tasks/${id}/decide`;
      const res = await opsApiRequest(endpoint, 'POST', {
        decision: 'reset_pending',
        source: 'miniprogram',
      });
      this.setData({
        deciding: false,
        activeMode: 'tasks',
        lastUndoItem: null,
      });
      this.applyQueueSnapshot(res, id);
      wx.showToast({ title: `已撤回「${authorName}」，可重新审核`, icon: 'none' });
    } catch (err: any) {
      this.setData({ deciding: false });
      wx.showToast({ title: err?.message || '撤回失败', icon: 'none' });
    }
  },

  onUndoLastDecision() {
    const last = this.data.lastUndoItem;
    if (!last) return;
    this.performUndo(last.id, last.authorName);
  },

  onUndoReviewedItem(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    const author = String(e.currentTarget.dataset.author || '博主');
    if (!id) return;
    this.performUndo(id, author);
  },

  onOpenQueueSheet() {
    this.setData({ showQueueSheet: true });
  },

  onCloseQueueSheet() {
    this.setData({ showQueueSheet: false });
  },

  onNoop() {},

  onSwitchMode(e: WechatMiniprogram.CustomEvent) {
    const mode = String(e.currentTarget.dataset.mode || 'tasks') as ReviewMode;
    if (mode !== 'tasks' && mode !== 'reviewed') return;
    this.setData({
      showQueueSheet: false,
      currentIndex: 0,
    });
    this.recomputeFilteredView({
      allPendingTasks: this.data.allPendingTasks,
      allReviewedItems: this.data.allReviewedItems,
      reviewedDisplayList: this.data.reviewedDisplayList,
      orgOptions: this.data.orgOptions,
      selectedOrgId: this.data.selectedOrgId,
      activeMode: mode,
    });
  },

  onBackToPendingStream() {
    this.recomputeFilteredView({
      allPendingTasks: this.data.allPendingTasks,
      allReviewedItems: this.data.allReviewedItems,
      reviewedDisplayList: this.data.reviewedDisplayList,
      orgOptions: this.data.orgOptions,
      selectedOrgId: this.data.selectedOrgId,
      activeMode: 'tasks',
    });
  },

  onSelectOrgFilter(e: WechatMiniprogram.CustomEvent) {
    const orgId = String(e.currentTarget.dataset.orgid || 'all');
    this.setData({
      hasManualOrgSelection: true,
      currentIndex: 0,
      showQueueSheet: false,
    });
    this.recomputeFilteredView({
      allPendingTasks: this.data.allPendingTasks,
      allReviewedItems: this.data.allReviewedItems,
      reviewedDisplayList: this.data.reviewedDisplayList,
      orgOptions: this.data.orgOptions,
      selectedOrgId: orgId,
      activeMode: 'tasks',
    });
  },

  onJumpToQueueIndex(e: WechatMiniprogram.CustomEvent) {
    const idx = Number(e.currentTarget.dataset.index || 0);
    const list = this.data.activeList;
    if (idx < 0 || idx >= list.length) return;
    this.stopAudioPlayback();
    this.setData({
      currentIndex: idx,
      currentItem: list[idx],
      currentSlide: 0,
      draftAudio: null,
      draftText: '',
      voiceStatusHint: '',
      showTextBox: false,
      showTaskBriefDetail: false,
      showExamples: false,
      showQueueSheet: false,
    });
    (wx as any).pageScrollTo?.({ scrollTop: 0, duration: 100 });
  },

  onEmptyAction() {
    const action = this.data.emptyNextAction;
    if (action === 'all_orgs') {
      this.setData({ hasManualOrgSelection: true, currentIndex: 0 });
      this.recomputeFilteredView({
        allPendingTasks: this.data.allPendingTasks,
        allReviewedItems: this.data.allReviewedItems,
        reviewedDisplayList: this.data.reviewedDisplayList,
        orgOptions: this.data.orgOptions,
        selectedOrgId: 'all',
        activeMode: this.data.activeMode,
      });
      return;
    }
    if (action === 'reviewed') {
      this.recomputeFilteredView({
        allPendingTasks: this.data.allPendingTasks,
        allReviewedItems: this.data.allReviewedItems,
        reviewedDisplayList: this.data.reviewedDisplayList,
        orgOptions: this.data.orgOptions,
        selectedOrgId: this.data.selectedOrgId,
        activeMode: 'reviewed',
      });
      return;
    }
    this.loadQueue(false);
  },
});
