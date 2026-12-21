import { getNavBarMetrics } from '../../utils/nav';

Component({
  properties: {
    title: {
      type: String,
      value: 'ShowMe',
    },
    back: {
      type: Boolean,
      value: false,
    },
    bgColor: {
      type: String,
      value: '',
    },
    customBack: {
      type: Boolean,
      value: false,
    },
    theme: {
      type: String,
      value: '',
    },
    xhsMode: {
      type: Boolean,
      value: false,
    },
    avatarText: {
      type: String,
      value: '',
    },
    showFollow: {
      type: Boolean,
      value: true,
    },
    showBell: {
      type: Boolean,
      value: false,
    },
    unreadCount: {
      type: Number,
      value: 0,
    },
  },

  data: {
    statusBarHeight: 44,
    navBarHeight: 44,
    rightSafeWidth: 104,
  },

  lifetimes: {
    attached() {
      const metrics = getNavBarMetrics();
      this.setData({
        statusBarHeight: metrics.statusBarHeight,
        navBarHeight: metrics.navBarHeight,
        rightSafeWidth: metrics.rightSafeWidth,
      });
    },
  },

  methods: {
    onBackTap() {
      this.triggerEvent('back');
      if (this.data.customBack) return;
      wx.navigateBack({
        delta: 1,
        fail: () => {
          wx.switchTab({ url: '/pages/today/index' });
        },
      });
    },
    onBellTap() {
      this.triggerEvent('bell');
      wx.navigateTo({
        url: '/pages/inbox/index',
      });
    },
  },
});
