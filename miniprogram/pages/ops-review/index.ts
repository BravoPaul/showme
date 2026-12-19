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

type ReviewMode = 'posts' | 'tasks' | 'reviewed';

interface DraftAudioState {
  localPath: string;
  serverUrl: string;
  displayUrl: string;
  durationSec: number;
  transcript: string;
}

interface LastUndoState {
  itemType: 'xhs_post' | 'micro_task';
  id: string;
  authorName: string;
  actionLabel: string;
}

Page({
  data: {
    navTitle: '运营审稿台',
    isAuthed: false,
    adminUser: null as OpsAdminUser | null,
    loginUsername: '',
    loginPassword: '',
    loggingIn: false,

    loading: false,
    hasLoadedOnce: false,

    activeMode: 'posts' as ReviewMode,
    selectedOrgId: '' as string,
    hasManualOrgSelection: false,
    orgOptions: [] as any[],

    allPendingPosts: [] as any[],
    allPendingTasks: [] as any[],
    allReviewedItems: [] as any[],

    filteredPosts: [] as any[],
    filteredTasks: [] as any[],
    activeList: [] as any[],
    reviewedDisplayList: [] as any[],

    currentIndex: 0,
    currentItem: null as any,
    currentSlide: 0,

    emptyTitle: '当前队列已全部审完',
    emptySubtitle: '所有待审内容均已处理完毕，可下拉刷新或查看已审记录',
    emptyActionText: '查看已审记录',
    emptyNextAction: 'reviewed' as 'reviewed' | 'all_orgs' | 'switch_tasks' | 'switch_posts' | 'refresh',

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
    if (options?.mode === 'tasks' || options?.mode === 'posts' || options?.mode === 'reviewed') {
      this.setData({ activeMode: options.mode });
    }
    this.initRecorder();
    this.initAudioPlayer();
    this.checkRecordPermissionSilent();

    const token = getStoredOpsAdminToken();
    const adminUser = getStoredOpsAdminUser();
    if (token) {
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
      title: 'ShowMe 运营极简审稿台 · 小红书预览直审',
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

  decoratePostItem(p: any) {
    const imgs = Array.isArray(p.imageUrls)
      ? p.imageUrls.map((u: string) => resolveMediaUrl(u)).filter(Boolean)
      : [];
    return {
      ...p,
      displayImages: imgs,
      displayBody: p.body || '（暂无正文内容）',
      tags: Array.isArray(p.tags) ? p.tags : [],
      submissionAudioDisplayUrl: '',
      submissionAudioSec: 0,
      creatorNote: '',
    };
  },

  decorateTaskItem(t: any) {
    const sub = t.submission || {};
    const imgs = Array.isArray(sub.imageUrls)
      ? sub.imageUrls.map((u: string) => resolveMediaUrl(u)).filter(Boolean)
      : [];
    return {
      ...t,
      displayImages: imgs,
      displayBody: sub.inputText || sub.asrTranscript || '（博主未填写文字，请试听上方原声或查看实拍图）',
      tags: [],
      submissionAudioDisplayUrl: sub.audioUrl ? resolveMediaUrl(sub.audioUrl) : '',
      submissionAudioSec: Math.max(1, Number(sub.audioDurationSec || 1)),
      creatorNote: sub.creatorNote || '',
    };
  },

  decorateReviewedItem(item: any) {
    const isPost = item.itemType === 'xhs_post';
    const ops = item.opsReview || item.reviewResult?.opsReview || null;
    const st = ops?.aiStructured || null;
    const aiBullets: string[] = [];
    if (Array.isArray(st?.aiTracePoints)) {
      for (const pt of st.aiTracePoints) {
        if (pt) aiBullets.push(`AI 痕迹：${pt}`);
      }
    }
    if (Array.isArray(st?.actionItems)) {
      for (const act of st.actionItems) {
        if (act) aiBullets.push(`修改建议：${act}`);
      }
    }

    let badgeText = '已审核';
    let badgeClass = 'pill-neutral';
    if (isPost) {
      if (ops?.decision === 'needs_revision') {
        badgeText = '需修改（未发博主）';
        badgeClass = 'pill-red';
      } else if (item.publishStatus === 'monitored_published') {
        badgeText = '已核销发布';
        badgeClass = 'pill-green';
      } else {
        badgeText = '已通过下发';
        badgeClass = 'pill-green';
      }
    } else if (item.status === 'approved') {
      badgeText = '素材已过审';
      badgeClass = 'pill-green';
    } else {
      badgeText = '已打回重做';
      badgeClass = 'pill-red';
    }

    const rawAudioUrl = ops?.feedbackAudioUrl || item.reviewResult?.feedbackAudioUrl || '';

    return {
      ...item,
      uid: `${item.itemType}-${item.id}`,
      typeLabel: isPost ? '小红书成稿' : `第 ${item.seqNo || 1} 题素材`,
      badgeText,
      badgeClass,
      headlineSummary: st?.headline || item.reviewNote || item.reviewResult?.statusText || '',
      aiBullets,
      rawTranscript: ops?.rawTranscript || '',
      audioDisplayUrl: rawAudioUrl ? resolveMediaUrl(rawAudioUrl) : '',
    };
  },

  applyQueueSnapshot(snapshot: any, preserveCurrentId = '') {
    const allPendingPosts = (snapshot.pendingPosts || []).map((p: any) => this.decoratePostItem(p));
    const allPendingTasks = (snapshot.pendingTasks || []).map((t: any) => this.decorateTaskItem(t));
    const reviewedDisplayList = (snapshot.reviewedItems || []).map((r: any) =>
      this.decorateReviewedItem(r)
    );
    const orgOptions = Array.isArray(snapshot.orgOptions) ? snapshot.orgOptions : [];

    let selectedOrgId = this.data.selectedOrgId;
    if (!this.data.hasManualOrgSelection || !orgOptions.some((o: any) => o.id === selectedOrgId)) {
      selectedOrgId = snapshot.recommendedOrgId || 'all';
    }

    let activeMode = this.data.activeMode;
    if (
      !this.data.hasLoadedOnce &&
      activeMode === 'posts' &&
      allPendingPosts.length === 0 &&
      allPendingTasks.length > 0
    ) {
      activeMode = 'tasks';
    }

    this.recomputeFilteredView({
      allPendingPosts,
      allPendingTasks,
      allReviewedItems: snapshot.reviewedItems || [],
      reviewedDisplayList,
      orgOptions,
      selectedOrgId,
      activeMode,
      preserveCurrentId,
      adminUser: snapshot.currentAdmin || this.data.adminUser,
    });
  },

  recomputeFilteredView(params: {
    allPendingPosts: any[];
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
      allPendingPosts,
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

    const filteredPosts = filterByOrg(allPendingPosts);
    const filteredTasks = filterByOrg(allPendingTasks);
    const activeList = activeMode === 'tasks' ? filteredTasks : filteredPosts;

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

    // Compute smart empty state copy & next action
    let emptyTitle = activeMode === 'posts' ? '当前成稿已全部审完' : '当前没有待审素材';
    let emptySubtitle = '所有待审内容均已处理完毕，网页端与小程序状态已实时同步';
    let emptyActionText = '查看已审记录';
    let emptyNextAction: 'reviewed' | 'all_orgs' | 'switch_tasks' | 'switch_posts' | 'refresh' =
      'reviewed';

    if (!currentItem) {
      const totalOtherOrgPosts = allPendingPosts.length - filteredPosts.length;
      const totalOtherOrgTasks = allPendingTasks.length - filteredTasks.length;
      if (activeMode === 'posts' && totalOtherOrgPosts > 0 && selectedOrgId !== 'all') {
        emptyTitle = '当前分组盲测稿已全部审完';
        emptySubtitle = `其他机构还有 ${totalOtherOrgPosts} 篇待审成稿可继续审核`;
        emptyActionText = `切换查看全部机构 (${allPendingPosts.length})`;
        emptyNextAction = 'all_orgs';
      } else if (activeMode === 'posts' && filteredTasks.length > 0) {
        emptySubtitle = `还有 ${filteredTasks.length} 条博主交稿素材等待审核`;
        emptyActionText = `去审交稿素材 (${filteredTasks.length})`;
        emptyNextAction = 'switch_tasks';
      } else if (activeMode === 'tasks' && totalOtherOrgTasks > 0 && selectedOrgId !== 'all') {
        emptySubtitle = `其他机构还有 ${totalOtherOrgTasks} 条待审交稿素材`;
        emptyActionText = `切换查看全部机构 (${allPendingTasks.length})`;
        emptyNextAction = 'all_orgs';
      } else if (activeMode === 'tasks' && filteredPosts.length > 0) {
        emptySubtitle = `还有 ${filteredPosts.length} 篇小红书成稿等待确认`;
        emptyActionText = `去审小红书成稿 (${filteredPosts.length})`;
        emptyNextAction = 'switch_posts';
      } else if (reviewedDisplayList.length === 0) {
        emptyActionText = '刷新同步队列';
        emptyNextAction = 'refresh';
      }
    }

    const activeOrgObj = orgOptions.find((o: any) => o.id === selectedOrgId);
    const navTitle =
      activeMode === 'reviewed'
        ? '已审记录'
        : activeOrgObj && selectedOrgId !== 'all'
          ? activeOrgObj.orgName
          : '运营审稿台';

    const patch: Record<string, any> = {
      loading: false,
      hasLoadedOnce: true,
      adminUser,
      navTitle,
      allPendingPosts,
      allPendingTasks,
      allReviewedItems,
      reviewedDisplayList,
      orgOptions,
      selectedOrgId,
      activeMode,
      filteredPosts,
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
    this.setData({ showTextBox: !this.data.showTextBox });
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

  async submitDecision(decision: 'approve' | 'needs_revision' | 'reject') {
    const item = this.data.currentItem;
    if (!item || this.data.deciding || this.data.uploadingVoice) return;

    if (this.data.isRecording) {
      wx.showToast({ title: '请先点录音按钮结束当前语音', icon: 'none' });
      return;
    }

    const rawText = this.data.draftText.trim();
    const audioUrl = this.data.draftAudio?.serverUrl || '';
    const audioSec = this.data.draftAudio?.durationSec || 0;

    if ((decision === 'needs_revision' || decision === 'reject') && !rawText && !audioUrl) {
      wx.showToast({
        title: '请先点中间随口说一句修改意见，或点「文字」写几个字',
        icon: 'none',
        duration: 2400,
      });
      return;
    }

    this.setData({ deciding: true });
    try {
      const endpoint =
        item.itemType === 'xhs_post'
          ? `/api/admin/ops-review/posts/${item.id}/decide`
          : `/api/admin/ops-review/tasks/${item.id}/decide`;

      const res = await opsApiRequest(endpoint, 'POST', {
        decision,
        source: 'miniprogram',
        rawTranscript: rawText,
        feedbackAudioUrl: audioUrl || undefined,
        audioDurationSec: audioSec || undefined,
      });

      const actionLabel =
        decision === 'approve'
          ? '已通过'
          : item.itemType === 'xhs_post'
            ? '已标记需修改（附意见）'
            : '已打回重做';

      this.setData({
        deciding: false,
        currentSlide: 0,
        draftAudio: null,
        draftText: '',
        voiceStatusHint: '',
        showTextBox: false,
        lastUndoItem: {
          itemType: item.itemType,
          id: item.id,
          authorName: item.author?.creatorName || '博主',
          actionLabel,
        },
      });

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
    const mode = this.data.activeMode;
    this.submitDecision(mode === 'tasks' ? 'reject' : 'needs_revision');
  },

  async performUndo(itemType: 'xhs_post' | 'micro_task', id: string, authorName: string) {
    if (this.data.deciding) return;
    this.setData({ deciding: true });
    try {
      const endpoint =
        itemType === 'xhs_post'
          ? `/api/admin/ops-review/posts/${id}/decide`
          : `/api/admin/ops-review/tasks/${id}/decide`;
      const res = await opsApiRequest(endpoint, 'POST', {
        decision: 'reset_pending',
        source: 'miniprogram',
      });
      const targetMode: ReviewMode = itemType === 'micro_task' ? 'tasks' : 'posts';
      this.setData({
        deciding: false,
        activeMode: targetMode,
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
    this.performUndo(last.itemType, last.id, last.authorName);
  },

  onUndoReviewedItem(e: WechatMiniprogram.CustomEvent) {
    const itemType = String(e.currentTarget.dataset.type || 'xhs_post') as 'xhs_post' | 'micro_task';
    const id = String(e.currentTarget.dataset.id || '');
    const author = String(e.currentTarget.dataset.author || '博主');
    if (!id) return;
    this.performUndo(itemType, id, author);
  },

  onOpenQueueSheet() {
    this.setData({ showQueueSheet: true });
  },

  onCloseQueueSheet() {
    this.setData({ showQueueSheet: false });
  },

  onNoop() {},

  onSwitchMode(e: WechatMiniprogram.CustomEvent) {
    const mode = String(e.currentTarget.dataset.mode || 'posts') as ReviewMode;
    if (mode !== 'posts' && mode !== 'tasks' && mode !== 'reviewed') return;
    this.setData({
      showQueueSheet: false,
      currentIndex: 0,
    });
    this.recomputeFilteredView({
      allPendingPosts: this.data.allPendingPosts,
      allPendingTasks: this.data.allPendingTasks,
      allReviewedItems: this.data.allReviewedItems,
      reviewedDisplayList: this.data.reviewedDisplayList,
      orgOptions: this.data.orgOptions,
      selectedOrgId: this.data.selectedOrgId,
      activeMode: mode,
    });
  },

  onBackToPendingStream() {
    const nextMode: ReviewMode =
      this.data.filteredPosts.length > 0 || this.data.filteredTasks.length === 0
        ? 'posts'
        : 'tasks';
    this.recomputeFilteredView({
      allPendingPosts: this.data.allPendingPosts,
      allPendingTasks: this.data.allPendingTasks,
      allReviewedItems: this.data.allReviewedItems,
      reviewedDisplayList: this.data.reviewedDisplayList,
      orgOptions: this.data.orgOptions,
      selectedOrgId: this.data.selectedOrgId,
      activeMode: nextMode,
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
      allPendingPosts: this.data.allPendingPosts,
      allPendingTasks: this.data.allPendingTasks,
      allReviewedItems: this.data.allReviewedItems,
      reviewedDisplayList: this.data.reviewedDisplayList,
      orgOptions: this.data.orgOptions,
      selectedOrgId: orgId,
      activeMode: this.data.activeMode === 'reviewed' ? 'posts' : this.data.activeMode,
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
      showQueueSheet: false,
    });
    (wx as any).pageScrollTo?.({ scrollTop: 0, duration: 100 });
  },

  onEmptyAction() {
    const action = this.data.emptyNextAction;
    if (action === 'all_orgs') {
      this.setData({ hasManualOrgSelection: true, currentIndex: 0 });
      this.recomputeFilteredView({
        allPendingPosts: this.data.allPendingPosts,
        allPendingTasks: this.data.allPendingTasks,
        allReviewedItems: this.data.allReviewedItems,
        reviewedDisplayList: this.data.reviewedDisplayList,
        orgOptions: this.data.orgOptions,
        selectedOrgId: 'all',
        activeMode: this.data.activeMode,
      });
      return;
    }
    if (action === 'switch_tasks' || action === 'switch_posts') {
      const targetMode: ReviewMode = action === 'switch_tasks' ? 'tasks' : 'posts';
      this.setData({ currentIndex: 0 });
      this.recomputeFilteredView({
        allPendingPosts: this.data.allPendingPosts,
        allPendingTasks: this.data.allPendingTasks,
        allReviewedItems: this.data.allReviewedItems,
        reviewedDisplayList: this.data.reviewedDisplayList,
        orgOptions: this.data.orgOptions,
        selectedOrgId: this.data.selectedOrgId,
        activeMode: targetMode,
      });
      return;
    }
    if (action === 'reviewed') {
      this.recomputeFilteredView({
        allPendingPosts: this.data.allPendingPosts,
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
