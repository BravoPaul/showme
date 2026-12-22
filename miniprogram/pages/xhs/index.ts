import {
  apiRequest,
  downloadMediaToTemp,
  ensureMpLogin,
  removeLocalTempFile,
  resolveMediaUrl,
} from '../../utils/request';

interface OrderedImageItem {
  url: string;
  orderNo: number;
  label: string;
}

Page({
  data: {
    loading: true,
    loadError: '',
    multiAccountCount: 0,
    creator: null as any,
    authorDisplayName: '我的小红书',
    authorInitial: '我',
    activePost: null as any,
    allVisiblePosts: [] as any[],
    activePostIndex: 0,
    hasPendingConfirm: false,
    pendingConfirmCount: 0,
    wecomBound: false,
    materialPoolCount: 0,
    orderedImages: [] as OrderedImageItem[],
    displayImages: [] as string[],
    currentSlide: 0,
    tagsList: [] as string[],
    tagsText: '',
    bodyDisplay: '',
    commentFlywheel: null as null | { pinnedComment: string; quickReplies: Array<{ question: string; reply: string }> },
    claiming: false,
    imagesSaved: false,
    step2Copied: false,
    shareTextInput: '',
    confirmingPublished: false,
    scriptCopied: false,
  },

  async onShow() {
    await this.loadPosts();
  },

  async onPullDownRefresh() {
    await this.loadPosts();
    wx.stopPullDownRefresh();
  },

  applyPost(post: any, creator?: any) {
    const rawImgs: string[] = [];
    if (post?.coverUrl) rawImgs.push(post.coverUrl);
    for (const u of post?.imageUrls || []) {
      if (u && !rawImgs.includes(u)) rawImgs.push(u);
    }
    const displayImages = rawImgs.map((u) => resolveMediaUrl(u)).filter(Boolean);
    const orderedImages: OrderedImageItem[] = displayImages.map((url, idx) => ({
      url,
      orderNo: idx + 1,
      label: idx === 0 ? '图 1（首图）' : `图 ${idx + 1}`,
    }));
    const tagsList = Array.isArray(post?.tags) ? post.tags.filter(Boolean) : [];
    const tagsText = tagsList.join(' ');
    const isGuided = post?.postMode === 'guided_write';
    const bodyDisplay = isGuided ? post?.writingGuide || post?.body || '' : post?.body || '';
    const rawFw = post?.commentFlywheel;
    const commentFlywheel =
      rawFw && (rawFw.pinnedComment || (Array.isArray(rawFw.quickReplies) && rawFw.quickReplies.length > 0))
        ? {
            pinnedComment: String(rawFw.pinnedComment || '').trim(),
            quickReplies: Array.isArray(rawFw.quickReplies)
              ? rawFw.quickReplies
                  .map((q: any) =>
                    q && typeof q === 'object'
                      ? { question: String(q.question || '').trim(), reply: String(q.reply || '').trim() }
                      : { question: '', reply: String(q || '').trim() }
                  )
                  .filter((q: any) => Boolean(q.reply))
                  .slice(0, 3)
              : [],
          }
        : null;

    const activeCreator = creator || this.data.creator;
    const rawHandle = String(activeCreator?.xhsHandle || activeCreator?.name || '我的小红书').replace(/^@/, '');
    const authorInitial = rawHandle.slice(0, 1) || '我';
    const prevPostId = this.data.activePost?.id || '';
    const nextPostId = post?.id || '';
    const postChanged = Boolean(nextPostId && nextPostId !== prevPostId) || (!nextPostId && Boolean(prevPostId));

    const patch: Record<string, any> = {
      loading: false,
      activePost: post || null,
      authorDisplayName: rawHandle,
      authorInitial,
      orderedImages,
      displayImages,
      currentSlide: 0,
      tagsList,
      tagsText,
      bodyDisplay,
      commentFlywheel,
    };
    if (postChanged) {
      patch.imagesSaved = false;
      patch.step2Copied = false;
      patch.scriptCopied = false;
      patch.shareTextInput = '';
    }

    this.setData(patch);
  },

  async loadPosts() {
    const app = getApp() as any;
    const expectedCid = String(app?.globalData?.activeCreatorId || '');
    const multiAccountCount = Array.isArray(app?.globalData?.boundAccounts)
      ? app.globalData.boundAccounts.length
      : 0;
    const switchingEarly = Boolean(
      this.data.creator?.id && expectedCid && this.data.creator.id !== expectedCid
    );
    this.setData({
      loading: true,
      loadError: '',
      multiAccountCount,
      ...(switchingEarly
        ? {
            creator: null,
            activePost: null,
            allVisiblePosts: [],
            activePostIndex: 0,
            orderedImages: [],
            displayImages: [],
            tagsList: [],
            tagsText: '',
            bodyDisplay: '',
            commentFlywheel: null,
            hasPendingConfirm: false,
            pendingConfirmCount: 0,
            materialPoolCount: 0,
            wecomBound: false,
            shareTextInput: '',
            imagesSaved: false,
            step2Copied: false,
            scriptCopied: false,
          }
        : {}),
    });
    try {
      await ensureMpLogin(false);
      const data = await apiRequest('/api/mp/xhs-posts/today', 'GET');
      if (!data.bound) {
        wx.reLaunch({ url: '/pages/onboarding/index' });
        return;
      }
      const creator = data.creator || null;
      const allVisiblePosts = Array.isArray(data.posts) ? data.posts : [];
      const creatorChanged = Boolean(
        this.data.creator?.id && creator?.id && this.data.creator.id !== creator.id
      );
      const prevId = creatorChanged ? '' : this.data.activePost?.id || '';
      const keptIdx = prevId ? allVisiblePosts.findIndex((p: any) => p.id === prevId) : -1;
      const activePostIndex = creatorChanged ? 0 : keptIdx >= 0 ? keptIdx : 0;
      const selectedPost = allVisiblePosts[activePostIndex] || null;
      this.setData({
        creator,
        allVisiblePosts,
        activePostIndex,
        loadError: '',
        ...(creatorChanged ? { shareTextInput: '' } : {}),
        hasPendingConfirm: Boolean(data.hasPendingConfirm),
        pendingConfirmCount: Number(data.pendingConfirmCount || 0),
        wecomBound: Boolean(data.wecomBound),
        materialPoolCount: Number(data.materialPoolCount ?? creator?.materialPoolCount ?? 0),
      });
      this.applyPost(selectedPost, creator);
    } catch (err: any) {
      this.setData({
        loading: false,
        loadError: err?.message || '加载失败，请下拉重试',
      });
      wx.showToast({ title: err?.message || '加载失败，请下拉重试', icon: 'none' });
    }
  },

  onPrevPost() {
    const list = this.data.allVisiblePosts;
    const idx = this.data.activePostIndex;
    if (!Array.isArray(list) || idx <= 0) return;
    const nextIdx = idx - 1;
    this.setData({ activePostIndex: nextIdx, shareTextInput: '' });
    this.applyPost(list[nextIdx]);
  },

  onNextPost() {
    const list = this.data.allVisiblePosts;
    const idx = this.data.activePostIndex;
    if (!Array.isArray(list) || idx >= list.length - 1) return;
    const nextIdx = idx + 1;
    this.setData({ activePostIndex: nextIdx, shareTextInput: '' });
    this.applyPost(list[nextIdx]);
  },

  onSwiperChange(e: WechatMiniprogram.CustomEvent<{ current: number }>) {
    this.setData({ currentSlide: Number(e.detail?.current || 0) });
  },

  onOpenFullScreenPreview() {
    const post = this.data.activePost;
    if (!post) return;
    const payload = {
      title: String(post.title || ''),
      bodyDisplay: String(this.data.bodyDisplay || ''),
      tagsList: Array.isArray(this.data.tagsList) ? this.data.tagsList : [],
      orderedImages: Array.isArray(this.data.orderedImages) ? this.data.orderedImages : [],
      authorDisplayName: String(this.data.authorDisplayName || '我的小红书'),
      authorInitial: String(this.data.authorInitial || '我'),
      niche: String(this.data.creator?.niche || ''),
      dateLabel: '编辑于今天 · 真实日常记录',
      pinnedComment: String(this.data.commentFlywheel?.pinnedComment || ''),
    };
    try {
      wx.setStorageSync('__showme_xhs_preview__', payload);
    } catch {
      // ignore storage write fallback
    }
    wx.navigateTo({
      url: '/pages/xhs-preview/index',
    });
  },

  onInputShareText(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    this.setData({ shareTextInput: e.detail.value });
  },

  async onConfirmPublished() {
    const post = this.data.activePost;
    if (!post || this.data.confirmingPublished) return;
    this.setData({ confirmingPublished: true });
    try {
      const res = await apiRequest(`/api/mp/xhs-posts/${post.id}/confirm-published`, 'POST', {
        shareText: this.data.shareTextInput.trim(),
      });
      this.setData({
        shareTextInput: '',
        materialPoolCount: Number(res.materialPoolCount || 0),
        pendingConfirmCount: Number(res.pendingConfirmCount ?? this.data.pendingConfirmCount),
      });
      const bonusPart = Number(res.bonusGranted || 0) > 0 ? `（回传链接 +${res.bonusGranted} 积分）` : '';
      const queuePart = res.nextPostQueued ? '，已为你自动生成下一篇草稿送运营排稿确认' : '';
      wx.showToast({
        title: `已核销发布${bonusPart}${queuePart}`,
        icon: 'none',
        duration: 2400,
      });
      await this.loadPosts();
    } catch (err: any) {
      wx.showToast({ title: err?.message || '确认发布失败，请重试', icon: 'none' });
    } finally {
      this.setData({ confirmingPublished: false });
    }
  },

  onPreviewGallery(e: WechatMiniprogram.CustomEvent) {
    const current = (e.currentTarget.dataset.url as string) || this.data.displayImages[0];
    const urls = this.data.displayImages;
    if (!urls.length) return;
    wx.previewImage({
      current: current || urls[0],
      urls,
    });
  },

  onCopyTitle() {
    const post = this.data.activePost;
    const title = post?.title || '';
    if (!title) return;
    wx.setClipboardData({
      data: title,
      success: async () => {
        wx.showToast({ title: '已复制标题', icon: 'success' });
        if (post?.publishStatus === 'ready' && this.data.orderedImages.length === 0) {
          try {
            const res = await apiRequest(`/api/mp/xhs-posts/${post.id}/claim-publish`, 'POST', {});
            if (res?.post) this.applyPost(res.post);
          } catch {
            // non-blocking claim sync
          }
        }
      },
    });
  },

  onCopyBody() {
    const post = this.data.activePost;
    const isZeroBody = !this.data.bodyDisplay.trim();
    const combined = `${this.data.bodyDisplay}\n\n${this.data.tagsText}`.trim();
    if (!combined) {
      wx.showToast({ title: '当前没有可复制的正文或标签', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: combined,
      success: async () => {
        this.setData({ step2Copied: true });
        wx.showToast({
          title: isZeroBody ? '已复制话题标签，粘贴到正文区即可' : '已复制正文与话题，去小红书粘贴即可',
          icon: 'none',
          duration: 2000,
        });
        if (post?.publishStatus === 'ready' && this.data.orderedImages.length === 0) {
          try {
            const res = await apiRequest(`/api/mp/xhs-posts/${post.id}/claim-publish`, 'POST', {});
            if (res?.post) this.applyPost(res.post);
          } catch {
            // non-blocking claim sync
          }
        }
      },
    });
  },

  onCopyPinnedComment() {
    const text = String(this.data.commentFlywheel?.pinnedComment || '').trim();
    if (!text) return;
    wx.setClipboardData({
      data: text,
      success: () => {
        wx.showToast({ title: '已复制置顶首评', icon: 'success' });
      },
    });
  },

  onCopyQuickReply(e: WechatMiniprogram.CustomEvent) {
    const reply = String(e.currentTarget.dataset.reply || '').trim();
    const idx = Number(e.currentTarget.dataset.idx || 0);
    if (!reply) return;
    wx.setClipboardData({
      data: reply,
      success: () => {
        wx.showToast({ title: `已复制第 ${idx + 1} 条回复`, icon: 'success' });
      },
    });
  },

  async onCopyVideoScript() {
    const post = this.data.activePost;
    const vs = post?.videoScript;
    if (!vs) return;
    const lines: string[] = [];
    if (vs.hook3s) {
      lines.push(`【黄金 3 秒开场】\n${vs.hook3s}`);
    }
    const segs = Array.isArray(vs.segments) ? vs.segments : [];
    segs.forEach((seg: any, idx: number) => {
      const dur = seg?.durationSec ? `（约 ${seg.durationSec} 秒）` : '';
      const tip = seg?.visualTip ? `\n画面提示：${seg.visualTip}` : '';
      lines.push(`【第 ${idx + 1} 段${dur}】\n${seg?.spokenText || ''}${tip}`);
    });
    if (vs.endingCta) {
      lines.push(`【结尾互动】\n${vs.endingCta}`);
    }
    const scriptText = lines.join('\n\n').trim();
    if (!scriptText) return;
    wx.setClipboardData({
      data: scriptText,
      success: async () => {
        this.setData({ scriptCopied: true });
        wx.showToast({ title: '已复制完整口播脚本，可直接贴进提词器', icon: 'none', duration: 2200 });
        if (post.publishStatus === 'ready') {
          try {
            const res = await apiRequest(`/api/mp/xhs-posts/${post.id}/claim-publish`, 'POST', {});
            if (res?.post) this.applyPost(res.post);
          } catch {
            // non-blocking claim sync
          }
        }
      },
    });
  },

  onCopyTitleAndBody() {
    const title = String(this.data.activePost?.title || '').trim();
    const body = String(this.data.bodyDisplay || '').trim();
    const tags = String(this.data.tagsText || '').trim();
    const combined = [title, body, tags].filter(Boolean).join('\n\n');
    if (!combined) return;
    wx.setClipboardData({
      data: combined,
      success: () => {
        this.setData({ step2Copied: true });
        wx.showToast({ title: '已复制标题、配文与话题', icon: 'none', duration: 2000 });
      },
    });
  },

  async onSaveCoverOnly() {
    const urls = this.data.displayImages;
    if (!urls.length || this.data.claiming) {
      wx.showToast({ title: '当前脚本暂未上传封面图', icon: 'none' });
      return;
    }
    this.setData({ claiming: true });
    wx.showLoading({ title: '正在保存封面图...' });
    let localPath = '';
    try {
      const allowed = await this.ensureAlbumPermission();
      if (!allowed) {
        wx.hideLoading();
        wx.showModal({
          title: '需开启相册权限',
          content: '请在设置中允许保存到相册，再点一次保存封面图。',
          confirmText: '去开启',
          confirmColor: '#C44125',
          success: (r) => {
            if (r.confirm) wx.openSetting();
          },
        });
        return;
      }
      localPath = await downloadMediaToTemp(urls[0], 1);
      const ok = localPath ? await this.saveSinglePhoto(localPath) : false;
      wx.hideLoading();
      wx.showToast({ title: ok ? '封面图已存至相册' : '保存失败，请长按图片保存', icon: 'none' });
    } catch (err: any) {
      wx.hideLoading();
      wx.showToast({ title: err?.message || '保存封面图失败', icon: 'none' });
    } finally {
      if (localPath) removeLocalTempFile(localPath);
      this.setData({ claiming: false });
    }
  },

  ensureAlbumPermission(): Promise<boolean> {
    return new Promise((resolve) => {
      wx.getSetting({
        success: (res) => {
          const auth = res.authSetting?.['scope.writePhotosAlbum'];
          if (auth === true) {
            resolve(true);
            return;
          }
          if (auth === false) {
            resolve(false);
            return;
          }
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

  async onSaveAllImages() {
    const post = this.data.activePost;
    const urls = this.data.displayImages;
    if (!post || !urls.length || this.data.claiming) return;

    this.setData({ claiming: true });
    wx.showLoading({ title: `正在保存第 1/${urls.length} 张...` });
    try {
      let savedCount = 0;
      let failedCount = 0;
      const albumAllowed = await this.ensureAlbumPermission();
      if (albumAllowed) {
        for (let idx = 0; idx < urls.length; idx += 1) {
          wx.showLoading({ title: `正在保存第 ${idx + 1}/${urls.length} 张...` });
          let localPath = '';
          try {
            localPath = await downloadMediaToTemp(urls[idx], idx + 1);
            if (localPath) {
              const ok = await this.saveSinglePhoto(localPath);
              if (ok) savedCount += 1;
              else failedCount += 1;
            } else {
              failedCount += 1;
            }
          } catch (err) {
            failedCount += 1;
            console.warn(`[xhs] save slide ${idx + 1} failed:`, err);
          } finally {
            if (localPath) {
              removeLocalTempFile(localPath);
            }
          }
        }
      }

      if (albumAllowed && savedCount > 0 && post.publishStatus === 'ready') {
        try {
          const res = await apiRequest(`/api/mp/xhs-posts/${post.id}/claim-publish`, 'POST', {});
          if (res?.post) this.applyPost(res.post);
        } catch {
          // non-blocking claim sync
        }
      }
      wx.hideLoading();

      if (!albumAllowed) {
        wx.showModal({
          title: '需开启相册权限',
          content: `请在设置中开启「保存到相册」权限后再点一次，即可按图 1~${urls.length} 顺序存图。`,
          confirmText: '去开启',
          confirmColor: '#C44125',
          success: (r) => {
            if (r.confirm) wx.openSetting();
          },
        });
        return;
      }

      if (savedCount === 0) {
        wx.showToast({
          title: '配图下载失败，请检查网络或点开单图长按保存',
          icon: 'none',
          duration: 2800,
        });
        return;
      }

      this.setData({ imagesSaved: true });
      wx.showToast({
        title:
          failedCount > 0
            ? `已保存 ${savedCount} 张，${failedCount} 张失败可点开单图补存`
            : `已按序保存 ${savedCount} 张配图，接下来复制标题和内容即可`,
        icon: 'none',
        duration: 2600,
      });
    } catch (err: any) {
      wx.hideLoading();
      wx.showToast({ title: err?.message || '保存配图失败，请重试', icon: 'none' });
    } finally {
      this.setData({ claiming: false });
    }
  },
});
