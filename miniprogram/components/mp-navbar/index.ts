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
      wx.navigateBack({
        delta: 1,
        fail: () => {
          wx.switchTab({ url: '/pages/today/index' });
        },
      });
    },
  },
});
