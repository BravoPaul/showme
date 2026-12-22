interface PreviewImageItem {
  url: string;
  orderNo: number;
  label: string;
}

interface PreviewPayload {
  title: string;
  bodyDisplay: string;
  tagsList: string[];
  orderedImages: PreviewImageItem[];
  authorDisplayName: string;
  authorInitial: string;
  niche?: string;
  dateLabel?: string;
  pinnedComment?: string;
}

Page({
  data: {
    loading: true,
    hasPost: false,
    title: '',
    bodyDisplay: '',
    tagsList: [] as string[],
    orderedImages: [] as PreviewImageItem[],
    displayImages: [] as string[],
    authorDisplayName: '我的小红书',
    authorInitial: '我',
    dateLabel: '编辑于今天 · 真实日常记录',
    pinnedComment: '',
    currentSlide: 0,
  },

  onLoad() {
    try {
      const cached = wx.getStorageSync('__showme_xhs_preview__') as PreviewPayload | null;
      if (cached && (cached.title || cached.bodyDisplay)) {
        this.applyPayload(cached);
        return;
      }
    } catch {
      // ignore storage error
    }
    this.setData({ loading: false, hasPost: false });
  },

  applyPayload(payload: PreviewPayload) {
    const orderedImages = Array.isArray(payload.orderedImages) ? payload.orderedImages : [];
    const displayImages = orderedImages.map((it) => it.url).filter(Boolean);
    this.setData({
      loading: false,
      hasPost: true,
      title: String(payload.title || ''),
      bodyDisplay: String(payload.bodyDisplay || ''),
      tagsList: Array.isArray(payload.tagsList) ? payload.tagsList.filter(Boolean) : [],
      orderedImages,
      displayImages,
      authorDisplayName: String(payload.authorDisplayName || '我的小红书'),
      authorInitial: String(payload.authorInitial || '我'),
      dateLabel: String(payload.dateLabel || '编辑于今天 · 真实日常记录'),
      pinnedComment: String(payload.pinnedComment || '').trim(),
      currentSlide: 0,
    });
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

  onTapCommentHint() {
    wx.showToast({ title: '发布至小红书后可与粉丝互动', icon: 'none' });
  },

  onGoBack() {
    wx.navigateBack({
      delta: 1,
      fail: () => {
        wx.switchTab({ url: '/pages/xhs/index' });
      },
    });
  },
});
