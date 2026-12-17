export interface NavBarMetrics {
  statusBarHeight: number;
  navBarHeight: number;
  totalHeight: number;
  capsuleHeight: number;
  capsuleTop: number;
  rightSafeWidth: number;
}

/**
 * 计算自定义导航栏与右上角微信官方胶囊按钮严格垂直居中对齐的精确尺寸。
 * 公式：navBarHeight = (capsule.top - statusBarHeight) * 2 + capsule.height
 */
export function getNavBarMetrics(): NavBarMetrics {
  let statusBarHeight = 44;
  let windowWidth = 375;

  try {
    const win =
      typeof wx.getWindowInfo === 'function'
        ? wx.getWindowInfo()
        : wx.getSystemInfoSync();
    if (win && typeof win.statusBarHeight === 'number' && win.statusBarHeight > 0) {
      statusBarHeight = win.statusBarHeight;
    }
    if (win && typeof win.windowWidth === 'number' && win.windowWidth > 0) {
      windowWidth = win.windowWidth;
    }
  } catch {
    // 使用安全默认尺寸兜底
  }

  let capsuleHeight = 32;
  let capsuleTop = statusBarHeight + 6;
  let rightSafeWidth = 104;

  try {
    const rect =
      typeof wx.getMenuButtonBoundingClientRect === 'function'
        ? wx.getMenuButtonBoundingClientRect()
        : null;
    if (rect && rect.height > 0 && rect.top >= statusBarHeight) {
      capsuleHeight = rect.height;
      capsuleTop = rect.top;
      if (rect.left > 0 && windowWidth > rect.left) {
        rightSafeWidth = Math.max(96, Math.round(windowWidth - rect.left + 12));
      }
    }
  } catch {
    // 模拟器异常时保留默认安全值
  }

  const rawNavHeight = (capsuleTop - statusBarHeight) * 2 + capsuleHeight;
  const navBarHeight = Math.min(56, Math.max(40, Math.round(rawNavHeight)));

  return {
    statusBarHeight,
    navBarHeight,
    totalHeight: statusBarHeight + navBarHeight,
    capsuleHeight,
    capsuleTop,
    rightSafeWidth,
  };
}
