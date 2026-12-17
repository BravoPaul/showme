import {
  apiRequest,
  downloadMediaToTemp,
  ensureMpLogin,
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
    creator: null as any,
    authorDisplayName: '我的小红书',
    authorInitial: '我',
    activePost: null as any,
    hasPendingConfirm: false,
    orderedImages: [] as OrderedImageItem[],
    displayImages: [] as string[],
    currentSlide: 0,
    tagsList: [] as string[],
    tagsText: '',
    bodyDisplay: '',
    claiming: false,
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

    const activeCreator = creator || this.data.creator;
    const rawHandle = String(activeCreator?.xhsHandle || activeCreator?.name || '我的小红书').replace(/^@/, '');
    const authorInitial = rawHandle.slice(0, 1) || '我';

    this.setData({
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
    });
  },

  async loadPosts() {
    this.setData({ loading: true });
    try {
      await ensureMpLogin(false);
      const data = await apiRequest('/api/mp/xhs-posts/today', 'GET');
      if (!data.bound) {
        wx.reLaunch({ url: '/pages/onboarding/index' });
        return;
      }
      const creator = data.creator || null;
      this.setData({
        creator,
        hasPendingConfirm: Boolean(data.hasPendingConfirm),
      });
      const firstPost = Array.isArray(data.posts) && data.posts.length > 0 ? data.posts[0] : null;
      this.applyPost(firstPost, creator);
    } catch (err: any) {
      this.setData({ loading: false });
      wx.showToast({ title: err?.message || '加载失败，请下拉重试', icon: 'none' });
    }
  },

  onSwiperChange(e: WechatMiniprogram.CustomEvent<{ current: number }>) {
    this.setData({ currentSlide: Number(e.detail?.current || 0) });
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
    const title = this.data.activePost?.title || '';
    if (!title) return;
    wx.setClipboardData({
      data: title,
      success: () => wx.showToast({ title: '已复制标题', icon: 'success' }),
    });
  },

  onCopyBody() {
    const combined = `${this.data.bodyDisplay}\n\n${this.data.tagsText}`.trim();
    if (!combined) return;
    wx.setClipboardData({
      data: combined,
      success: () => wx.showToast({ title: '已复制正文与话题', icon: 'success' }),
    });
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

  async onOneClickPublish() {
    const post = this.data.activePost;
    if (!post || this.data.claiming) return;

    const isGuided = post.postMode === 'guided_write';
    const fullCopy = `${post.title || ''}\n\n${this.data.bodyDisplay}\n\n${this.data.tagsText}`.trim();
    wx.setClipboardData({ data: fullCopy });

    this.setData({ claiming: true });
    wx.showLoading({ title: isGuided ? '正在复制笔记指引...' : '正在按序存图并复制...' });
    try {
      const urls = this.data.displayImages;
      let savedCount = 0;
      let albumAllowed = true;

      if (urls.length > 0) {
        albumAllowed = await this.ensureAlbumPermission();
        if (albumAllowed) {
          for (let idx = 0; idx < urls.length; idx += 1) {
            try {
              const localPath = await downloadMediaToTemp(urls[idx], idx + 1);
              if (localPath) {
                const ok = await this.saveSinglePhoto(localPath);
                if (ok) savedCount += 1;
              }
            } catch (err) {
              console.warn(`[xhs] save slide ${idx + 1} failed:`, err);
            }
          }
        }
      }

      const res = await apiRequest(`/api/mp/xhs-posts/${post.id}/claim-publish`, 'POST', {});
      this.applyPost(res.post);
      wx.hideLoading();

      if (urls.length > 0 && (!albumAllowed || savedCount === 0)) {
        wx.showModal({
          title: '文案已复制，需开启相册权限存图',
          content:
            '标题与正文已复制到剪贴板；请在设置中开启「保存到相册」权限后再点一次，即可按图 1~4 顺序一键存图。',
          confirmText: '去开启',
          confirmColor: '#E62E2D',
          success: (r) => {
            if (r.confirm) wx.openSetting();
          },
        });
        return;
      }

      wx.showModal({
        title: savedCount > 0 ? `已按序存入 ${savedCount} 张图并复制文案` : '标题与正文已复制',
        content:
          '现在打开小红书 App 点底部「+」，按相册里的图 1 → 图 2 → 图 3 → 图 4 顺序选图并粘贴文案发布即可。',
        showCancel: false,
        confirmText: '我去发小红书',
        confirmColor: '#E62E2D',
      });
    } catch (err: any) {
      wx.hideLoading();
      wx.showToast({ title: err?.message || '操作失败，请重试', icon: 'none' });
    } finally {
      this.setData({ claiming: false });
    }
  },
});
