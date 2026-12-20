import {
  apiRequest,
  downloadMediaToTemp,
  ensureMpLogin,
  removeLocalTempFile,
  resolveMediaUrl,
  uploadMediaFile,
} from '../../utils/request';

interface AgentContext {
  type: '' | 'post' | 'task' | 'persona';
  id: string;
  label: string;
  isAd?: boolean;
}

interface PendingImage {
  localPath: string;
  serverUrl: string;
  displayUrl: string;
}

Page({
  data: {
    loading: true,
    errorTip: '',
    creator: null as any,
    org: null as any,
    avatarInitial: '我',
    messages: [] as any[],
    pendingDrawer: {
      pendingCount: 0,
      pendingTasks: [] as any[],
      readyPosts: [] as any[],
      todayPublishedCount: 0,
      unreadNotifications: [] as any[],
      latestPositioning: null as any,
      personaTask: null as any,
    },
    showDrawer: false,
    showPositioningSheet: false,
    activePositioning: null as any,

    // Context binding pill above input bar (prevents wrong-post / wrong-task edits)
    activeContext: null as AgentContext | null,

    // Bottom WeChat-style voice / text / image input bar
    inputMode: 'text' as 'text' | 'voice',
    inputText: '',
    pendingImages: [] as PendingImage[],
    uploadingMedia: false,
    isRecording: false,
    recordSeconds: 0,
    sending: false,
    publishingPostId: '',
    scrollAnchorId: '',
  },

  recorder: null as WechatMiniprogram.RecorderManager | null,
  recordTimer: 0 as number,
  pickingMedia: false as boolean,
  discardNextRecording: false as boolean,
  focusParam: '' as string,

  onLoad(options?: Record<string, string>) {
    this.focusParam = String(options?.focus || '').trim();
    this.initRecorder();
  },

  async onShow() {
    if (this.pickingMedia) {
      this.pickingMedia = false;
      return;
    }
    await this.loadHome(this.data.messages.length > 0);
  },

  onHide() {
    this.clearRecordTimer();
    if (this.data.isRecording) {
      this.discardNextRecording = true;
      this.recorder?.stop();
    }
  },

  onUnload() {
    this.clearRecordTimer();
    if (this.data.isRecording) {
      this.discardNextRecording = true;
      this.recorder?.stop();
    }
  },

  async onPullDownRefresh() {
    await this.loadHome(true);
    wx.stopPullDownRefresh();
  },

  clearRecordTimer() {
    if (this.recordTimer) {
      clearInterval(this.recordTimer);
      this.recordTimer = 0;
    }
  },

  initRecorder() {
    if (typeof wx.getRecorderManager !== 'function') return;
    const recorder = wx.getRecorderManager();
    recorder.onStart(() => {
      this.discardNextRecording = false;
      this.clearRecordTimer();
      this.setData({ isRecording: true, recordSeconds: 0 });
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
      if (!res.tempFilePath || (res.duration > 0 && res.duration < 500)) {
        wx.showToast({ title: '说话时间太短，请至少录 1 秒', icon: 'none' });
        return;
      }
      await this.uploadAndSendVoice(res.tempFilePath, elapsedSec);
    });
    recorder.onError((err) => {
      this.clearRecordTimer();
      this.setData({ isRecording: false });
      wx.showToast({
        title: err?.errMsg ? '请允许麦克风权限或改用打字' : '录音启动失败',
        icon: 'none',
      });
    });
    this.recorder = recorder;
  },

  formatHydratedMessages(rawList: any[]) {
    return (rawList || []).map((msg) => {
      const next = { ...msg };
      if (Array.isArray(msg.imageUrls)) {
        next.displayImageUrls = msg.imageUrls.map((u: string) => resolveMediaUrl(u));
      }
      if (msg.kind === 'note_card' && msg.cardData) {
        const imgs = Array.isArray(msg.cardData.imageUrls) ? msg.cardData.imageUrls : [];
        next.cardData = {
          ...msg.cardData,
          displayImages: imgs.map((u: string) => resolveMediaUrl(u)),
          coverDisplayUrl: msg.cardData.coverUrl
            ? resolveMediaUrl(msg.cardData.coverUrl)
            : imgs[0]
              ? resolveMediaUrl(imgs[0])
              : '',
          tagsText: Array.isArray(msg.cardData.tags)
            ? msg.cardData.tags.map((t: string) => (t.startsWith('#') ? t : `#${t}`)).join(' ')
            : '',
          bodyShort: String(msg.cardData.body || '').slice(0, 120),
        };
      }
      if (msg.kind === 'task_card' && msg.cardData) {
        const exImgs = Array.isArray(msg.cardData.examples?.imageUrls)
          ? msg.cardData.examples.imageUrls
          : [];
        next.cardData = {
          ...msg.cardData,
          exampleDisplayImages: exImgs.map((u: string) => resolveMediaUrl(u)).slice(0, 3),
        };
      }
      return next;
    });
  },

  scrollToBottom() {
    const msgs = this.data.messages;
    if (msgs.length > 0) {
      const lastId = `msg-${msgs[msgs.length - 1].id}`;
      this.setData({ scrollAnchorId: lastId });
    }
  },

  applyHomePayload(res: any, keepExistingContext = false) {
    const creator = res.creator || this.data.creator;
    const org = res.org || this.data.org;
    const messages = this.formatHydratedMessages(res.messages || []);
    const pendingDrawer = res.pendingDrawer || this.data.pendingDrawer;
    const nextCtx = keepExistingContext
      ? this.data.activeContext
      : res.defaultContext || null;

    this.setData({
      loading: false,
      errorTip: '',
      creator,
      org,
      avatarInitial: String(creator?.avatarText || creator?.name || '我').slice(0, 1),
      messages,
      pendingDrawer,
      activeContext: nextCtx,
    });
    this.scrollToBottom();
  },

  async loadHome(silent = false) {
    if (!silent) this.setData({ loading: true, errorTip: '' });
    try {
      await ensureMpLogin(false);
      const res = await apiRequest('/api/mp/agent/home', 'GET');
      if (!res.bound) {
        wx.reLaunch({ url: '/pages/onboarding/index' });
        return;
      }
      if (res.planningPending) {
        wx.reLaunch({ url: '/pages/onboarding/index' });
        return;
      }
      this.applyHomePayload(res, silent && Boolean(this.data.activeContext));

      if (this.focusParam === 'positioning') {
        this.focusParam = '';
        const n = (res.pendingDrawer?.unreadNotifications || [])[0];
        if (n) {
          this.setData({ showPositioningSheet: true, activePositioning: n });
        }
      } else if (this.focusParam === 'task') {
        this.focusParam = '';
        const t = (res.pendingDrawer?.pendingTasks || [])[0];
        if (t) {
          this.setData({
            activeContext: { type: 'task', id: t.id, label: `交素材：${t.title}` },
          });
        }
      } else if (this.focusParam === 'post') {
        this.focusParam = '';
        const p = (res.pendingDrawer?.readyPosts || [])[0];
        if (p) {
          this.setData({
            activeContext: {
              type: 'post',
              id: p.id,
              label: `改稿：${p.title}`,
              isAd: Boolean(p.isAd),
            },
          });
        }
      }
    } catch (err: any) {
      this.setData({
        loading: false,
        errorTip: err?.message || '连接专属 AI 经纪人失败',
      });
    }
  },

  noop() {},

  onRetryLoad() {
    this.loadHome(false);
  },

  onToggleDrawer() {
    this.setData({ showDrawer: !this.data.showDrawer });
  },

  onCloseDrawer() {
    this.setData({ showDrawer: false });
  },

  onGoToMe() {
    // pages/me is a tabBar page -> MUST use switchTab
    wx.switchTab({ url: '/pages/me/index' });
  },

  onOpenLegacyToday() {
    const app = getApp() as any;
    if (app?.globalData) {
      app.globalData.keepLegacyTodayOnce = true;
    }
    wx.switchTab({ url: '/pages/today/index' });
  },

  onOpenLegacyXhs() {
    wx.switchTab({ url: '/pages/xhs/index' });
  },

  onSelectPostContext(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    const title = String(e.currentTarget.dataset.title || '今日笔记');
    const isAd = Boolean(e.currentTarget.dataset.ad);
    if (!id) return;
    this.setData({
      activeContext: { type: 'post', id, label: `改稿：${title.slice(0, 14)}`, isAd },
      inputMode: 'text',
      showDrawer: false,
    });
  },

  onSelectTaskContext(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    const title = String(e.currentTarget.dataset.title || '今日任务');
    if (!id) return;
    this.setData({
      activeContext: { type: 'task', id, label: `交素材：${title.slice(0, 14)}` },
      showDrawer: false,
    });
  },

  onSelectPersonaContext(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    const title = String(e.currentTarget.dataset.title || '人设轻聊');
    if (!id) return;
    this.setData({
      activeContext: { type: 'persona', id, label: `回答：${title.slice(0, 14)}` },
      inputMode: 'text',
      showDrawer: false,
    });
  },

  onClearContext() {
    this.setData({ activeContext: null });
  },

  onTapQuickChip(e: WechatMiniprogram.CustomEvent) {
    const action = String(e.currentTarget.dataset.action || '');
    const drawer = this.data.pendingDrawer;
    if (action === 'edit_post' && drawer.readyPosts.length > 0) {
      const p = drawer.readyPosts[0];
      this.setData({
        activeContext: {
          type: 'post',
          id: p.id,
          label: `改稿：${String(p.title || '').slice(0, 14)}`,
          isAd: Boolean(p.isAd),
        },
        inputText: '帮我把口吻改得更自然口语一点，像朋友分享真实体验',
      });
      return;
    }
    if (action === 'ask_shoot') {
      const t = drawer.pendingTasks[0];
      this.sendTurn({
        text: t ? `当前任务「${t.title}」怎么拍最自然？` : '今天的任务怎么拍最好看？',
        contextType: t ? 'task' : '',
        contextId: t ? t.id : '',
      });
      return;
    }
    if (action === 'submit_task' && drawer.pendingTasks.length > 0) {
      const t = drawer.pendingTasks[0];
      this.setData({
        activeContext: {
          type: 'task',
          id: t.id,
          label: `交素材：${String(t.title || '').slice(0, 14)}`,
        },
      });
      wx.showToast({ title: '请点左下角传图或按住说话提交', icon: 'none' });
    }
  },

  onToggleInputMode() {
    this.setData({ inputMode: this.data.inputMode === 'text' ? 'voice' : 'text' });
  },

  onInputText(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ inputText: e.detail.value });
  },

  onStartRecord() {
    if (!this.recorder || this.data.sending || this.data.uploadingMedia) return;
    this.recorder.start({
      duration: 60000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'mp3',
    });
  },

  onStopRecord() {
    if (this.recorder && this.data.isRecording) {
      this.recorder.stop();
    }
  },

  async uploadAndSendVoice(tempFilePath: string, durationSec: number) {
    this.setData({ uploadingMedia: true });
    wx.showLoading({ title: '正在转写语音...' });
    try {
      const uploaded = await uploadMediaFile('/api/mp/upload/audio', tempFilePath, { durationSec });
      wx.hideLoading();
      const transcript = String(uploaded?.transcript || '').trim();
      const serverUrl = String(uploaded?.url || '');
      const ctx = this.data.activeContext;
      const submitAsTask = ctx?.type === 'task' && this.data.pendingImages.length > 0;
      await this.sendTurn({
        text: transcript,
        audioUrl: serverUrl,
        audioDurationSec: durationSec,
        imageUrls: this.data.pendingImages.map((i) => i.serverUrl),
        contextType: ctx?.type || '',
        contextId: ctx?.id || '',
        submitAsTask,
      });
    } catch (err: any) {
      wx.hideLoading();
      wx.showToast({ title: err?.message || '语音上传失败，请重试', icon: 'none' });
    } finally {
      this.setData({ uploadingMedia: false });
    }
  },

  onChooseImages() {
    if (this.data.uploadingMedia || this.data.pendingImages.length >= 3) return;
    this.pickingMedia = true;
    const remain = 3 - this.data.pendingImages.length;
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: async (res) => {
        const files = res.tempFiles || [];
        if (files.length === 0) return;
        this.setData({ uploadingMedia: true });
        wx.showLoading({ title: '上传实拍图中...' });
        try {
          const nextList = [...this.data.pendingImages];
          for (const f of files) {
            const up = await uploadMediaFile('/api/mp/upload/image', f.tempFilePath);
            if (up?.url) {
              nextList.push({
                localPath: f.tempFilePath,
                serverUrl: up.url,
                displayUrl: resolveMediaUrl(up.url),
              });
            }
          }
          this.setData({ pendingImages: nextList.slice(0, 3) });
          // Auto-bind pending task context when user uploads photos without context
          if (!this.data.activeContext && this.data.pendingDrawer.pendingTasks.length > 0) {
            const t = this.data.pendingDrawer.pendingTasks[0];
            this.setData({
              activeContext: {
                type: 'task',
                id: t.id,
                label: `交素材：${String(t.title || '').slice(0, 14)}`,
              },
            });
          }
          wx.hideLoading();
        } catch (err: any) {
          wx.hideLoading();
          wx.showToast({ title: err?.message || '图片上传失败', icon: 'none' });
        } finally {
          this.setData({ uploadingMedia: false });
        }
      },
      fail: () => {
        this.pickingMedia = false;
      },
    });
  },

  onRemovePendingImage(e: WechatMiniprogram.CustomEvent) {
    const idx = Number(e.currentTarget.dataset.idx);
    const next = [...this.data.pendingImages];
    next.splice(idx, 1);
    this.setData({ pendingImages: next });
  },

  async onSendTap() {
    if (this.data.sending || this.data.uploadingMedia) return;
    const text = this.data.inputText.trim();
    const images = this.data.pendingImages.map((i) => i.serverUrl);
    if (!text && images.length === 0) {
      wx.showToast({ title: '说点想法或选张实拍图再发送', icon: 'none' });
      return;
    }
    const ctx = this.data.activeContext;
    const submitAsTask = ctx?.type === 'task' && (images.length > 0 || text.length >= 4);
    await this.sendTurn({
      text,
      imageUrls: images,
      contextType: ctx?.type || '',
      contextId: ctx?.id || '',
      submitAsTask,
    });
  },

  async sendTurn(payload: {
    text?: string;
    imageUrls?: string[];
    audioUrl?: string;
    audioDurationSec?: number;
    contextType?: string;
    contextId?: string;
    submitAsTask?: boolean;
    skipPersona?: boolean;
  }) {
    if (this.data.sending) return;
    this.setData({ sending: true });
    try {
      const res = await apiRequest('/api/mp/agent/chat', 'POST', payload);
      this.setData({
        inputText: '',
        pendingImages: [],
      });
      this.applyHomePayload(res, false);
    } catch (err: any) {
      wx.showToast({ title: err?.message || '发送失败，请重试', icon: 'none' });
    } finally {
      this.setData({ sending: false });
    }
  },

  async onSkipPersonaCard(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    if (!id) return;
    await this.sendTurn({
      contextType: 'persona',
      contextId: id,
      skipPersona: true,
    });
  },

  async onAckPositioningCard(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    if (!id) {
      this.setData({ showPositioningSheet: false });
      return;
    }
    try {
      await apiRequest(`/api/mp/notifications/${id}/read`, 'POST', {});
      this.setData({ showPositioningSheet: false });
      await this.loadHome(true);
      wx.showToast({ title: '已确认收到新定位', icon: 'none' });
    } catch {
      this.setData({ showPositioningSheet: false });
    }
  },

  onOpenNotificationFromDrawer(e: WechatMiniprogram.CustomEvent) {
    const id = String(e.currentTarget.dataset.id || '');
    const list = this.data.pendingDrawer.unreadNotifications || [];
    const target = list.find((n: any) => n.id === id) || list[0] || null;
    if (target) {
      this.setData({
        showDrawer: false,
        showPositioningSheet: true,
        activePositioning: target,
      });
    } else if (this.data.pendingDrawer.latestPositioning) {
      this.setData({
        showDrawer: false,
        showPositioningSheet: true,
        activePositioning: {
          id: '',
          title: '当前账号定位档案',
          subtitle: this.data.pendingDrawer.latestPositioning.reason || '',
          details: this.data.pendingDrawer.latestPositioning,
          read: true,
        },
      });
    }
  },

  onClosePositioningSheet() {
    this.setData({ showPositioningSheet: false });
  },

  onPreviewCardImage(e: WechatMiniprogram.CustomEvent) {
    const current = String(e.currentTarget.dataset.url || '');
    const urls = (e.currentTarget.dataset.urls as string[]) || (current ? [current] : []);
    if (!urls.length) return;
    wx.previewImage({ current: current || urls[0], urls });
  },

  ensureAlbumPermission(): Promise<boolean> {
    return new Promise((resolve) => {
      wx.getSetting({
        success: (res) => {
          const auth = res.authSetting?.['scope.writePhotosAlbum'];
          if (auth === true) return resolve(true);
          if (auth === false) return resolve(false);
          wx.authorize({
            scope: 'scope.writePhotosAlbum',
            success: () => resolve(true),
            fail: () => resolve(false),
          });
        },
        fail: () => resolve(true),
      });
    });
  },

  saveSinglePhoto(filePath: string): Promise<boolean> {
    return new Promise((resolve) => {
      wx.saveImageToPhotosAlbum({
        filePath,
        success: () => resolve(true),
        fail: () => resolve(false),
      });
    });
  },

  async onOneClickPublishCard(e: WechatMiniprogram.CustomEvent) {
    const msgId = String(e.currentTarget.dataset.msgid || '');
    const msg = this.data.messages.find((m) => m.id === msgId);
    const card = msg?.cardData;
    if (!card || !card.id || this.data.publishingPostId) return;

    this.setData({ publishingPostId: card.id });
    const fullCopy = [
      String(card.title || '').trim(),
      String(card.body || '').trim(),
      String(card.tagsText || '').trim(),
    ]
      .filter(Boolean)
      .join('\n\n');
    if (fullCopy) {
      wx.setClipboardData({ data: fullCopy });
    }

    wx.showLoading({ title: '存图并复制全文中...' });
    try {
      const urls: string[] = Array.isArray(card.displayImages) ? card.displayImages : [];
      let savedCount = 0;
      let albumAllowed = true;
      if (urls.length > 0) {
        albumAllowed = await this.ensureAlbumPermission();
        if (albumAllowed) {
          for (let i = 0; i < urls.length; i += 1) {
            let localPath = '';
            try {
              localPath = await downloadMediaToTemp(urls[i], i + 1);
              if (localPath && (await this.saveSinglePhoto(localPath))) {
                savedCount += 1;
              }
            } finally {
              if (localPath) removeLocalTempFile(localPath);
            }
          }
        }
      }
      await apiRequest(`/api/mp/xhs-posts/${card.id}/claim-publish`, 'POST', {});
      wx.hideLoading();
      await this.loadHome(true);
      wx.showToast({
        title:
          urls.length > 0 && savedCount > 0
            ? `已按序保存 ${savedCount} 张图并复制全文`
            : '已复制标题正文与话题，可直接去小红书粘贴',
        icon: 'none',
        duration: 2400,
      });
    } catch (err: any) {
      wx.hideLoading();
      wx.showToast({ title: err?.message || '操作失败，请重试', icon: 'none' });
    } finally {
      this.setData({ publishingPostId: '' });
    }
  },
});
