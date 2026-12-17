# ShowMe 微信小程序目录级强制开发规范（AGENTS.md）

在 `miniprogram/` 目录内进行任何页面开发、组件新增或视觉重构时，必须无条件服从以下规则：

## 1. 唯一视觉真相源
- `miniprogram/DESIGN.md` 与 `miniprogram/styles/tokens.wxss` 是唯一视觉真相源。
- 页面 `.wxss` 中**严禁硬编码 `#HEX` / `rgb()` / `rgba()` 色值**，全部引用 `var(--mp-*)`。
- 浅色明度分层：页面底色 `#F7F8FA`（`--mp-bg-page`），纯白卡片 `#FFFFFF`（`--mp-bg-card`，零边框），次级内嵌块 `#F2F4F7`（`--mp-bg-subtle`）。全局仅 1 个主品牌强调色 `#E62E2D`（`--mp-brand`，单屏面积 `<= 8%`），4 级中性灰（`#111827` / `#4B5563` / `#9CA3AF` / `#E5E7EB`）。
- 字号严格限定 6 档偶数阶梯（`48 / 36 / 32 / 28 / 24 / 22 rpx`），容器间距严格限定 **`24 / 32 / 48 rpx`** 三档，同组原子微间距仅允许 **`8 / 16 rpx`** 两档，严禁随机像素值与静态行内 `style="..."`。

## 2. 底层组件库原则（TDesign Miniprogram）
- 底层交互组件库选定微信原生 **TDesign Miniprogram**（见 `miniprogram/package.json`）。
- **核心声明**：**底层组件库仅提供交互骨架，所有颜色、字号、圆角、按钮高度与间距变量必须严格服从 `DESIGN.md`**（主题映射固化于 `miniprogram/styles/tdesign-theme.wxss`）。
- 禁止在未运行微信开发者工具「工具 -> 构建 npm」生成 `miniprogram_npm/` 前，在 `app.json` 或页面 `index.json` 写入指向 `tdesign-miniprogram/...` 的组件路径。基础导航栏、骨架屏、空状态直接复用零依赖原生组件 `components/mp-navbar`、`components/mp-skeleton`、`components/mp-empty`。

## 3. 小程序三大平台红线
1. **胶囊垂直居中**：开启 `"navigationStyle": "custom"` 的页面必须挂载 `<mp-navbar />`（由 `utils/nav.ts` 基于 `wx.getMenuButtonBoundingClientRect()` 与 `wx.getWindowInfo()` 精确对齐）。
2. **底部安全区**：页面容器 `.page-wrap` 与吸底操作栏 `.bottom-action-bar` 必须同时预留 `constant(safe-area-inset-bottom)` 与 `env(safe-area-inset-bottom)`。
3. **热区不小于 `88rpx`**：所有按钮、文字动作链、图标/删除按钮外层热区、可点击标签芯片，必须满足 `min-height >= 88rpx`（图标/文字链同时满足 `min-width >= 88rpx`）。

## 4. 单页分批重构与 Impeccable 审计闭环
- **单页隔离**：每次只允许重构 **1 个核心页面**；重构 UI 阶段**严禁修改该页面 `.ts` 的业务逻辑、状态字段与后端接口请求**。
- **反噪音与完备态**：剔除结构标题和按钮中的装饰性 Emoji；必须补齐 `<mp-skeleton />` 骨架屏加载态、`<mp-empty />` 空数据插画占位、以及 `:active` + `hover-class="is-pressed"` 按压反馈。
- **强制验收命令**（改完必须双通过）：
  1. `node /Users/kun/.gemini/config/plugins/wechat-miniprogram-ui-ux/skills/impeccable-mp-audit/scripts/audit-miniprogram.mjs miniprogram/pages/<page>`（必须 `0 errors`）
  2. `node ./node_modules/typescript/bin/tsc --noEmit -p miniprogram/tsconfig.json`（必须退出码 `0`）
