# ShowMe 微信小程序 UI/UX 全局设计规范（DESIGN.md）

> **状态**：Frozen（冻结版 · UI/UX Pro Max 标准 · v1.0.0）  
> **业务定位**：企业 KOS 矩阵与创作者「每日 3 分钟」小红书 AI 实拍口语助理——高频、低阻力、无心理负担的移动端内容种草与打卡生产力工具。  
> **技术栈与底座组件库**：微信原生小程序（WXML / WXSS + TypeScript，基库 `3.4.0`）+ **TDesign Miniprogram (`tdesign-miniprogram`)**  
> **核心铁律**：本文件为本小程序唯一视觉真相源（Single Source of Truth）。**底层组件库仅提供交互骨架，所有颜色、字号、圆角、按钮高度与间距变量必须严格服从本 `DESIGN.md`**，严禁出现未定义色值或随机像素值。

---

## 一、色彩系统（色彩克制：92% 浅色基底 + 1 个品牌色 + 4 级中性灰）

> **模块分层铁律**：纯白卡片 `#FFFFFF` 搭配极浅冷灰页面底色 `#F7F8FA`，依靠微弱明度差区分模块；主卡片 `.card` 默认**无边框（`border: none`）**，仅辅以极轻弥散环境光（`0 4rpx 24rpx rgba(17, 24, 39, 0.03)`），禁止使用粗边框或重阴影堆砌层次。业务页面样式文件中禁止出现裸 `#HEX` / `rgb()` / `rgba()`，必须全部引用 `var(--mp-*)`。

### 1. 背景与层级面（Surface）

| Token | 色值 | 用途 |
| :--- | :--- | :--- |
| `--mp-bg-page` | `#F7F8FA` | 全局页面极浅冷灰基底（同步配置到 `app.json`） |
| `--mp-bg-card` | `#FFFFFF` | 纯白主模块卡片 `.card`、自定义导航栏背景 |
| `--mp-bg-subtle` | `#F2F4F7` | 卡片内嵌次级区块 `.surface`、输入框弱底槽、次级未选中态 |

### 2. 唯一主品牌强调色（Single Brand Accent，单屏面积 `<= 8%`）

| Token | 色值 | 用途 |
| :--- | :--- | :--- |
| `--mp-brand` | `#E62E2D` | ShowMe / 内容种草创作红：每屏主 CTA 按钮、千粉解锁进度激活填充、Tab 选中高亮、关键操作链 |
| `--mp-brand-soft` | `#FFF1F0` | 品牌状态徽标浅底、轻提示背景 |

### 3. 4 级中性灰阶（严禁引入第 5 级灰色）

| Token | 色值 | 用途 |
| :--- | :--- | :--- |
| `--mp-gray-1` | `#111827` | **一级主文字**：主标题、核心正文、关键数值、次级深色主按钮 `.btn-primary` 底色 |
| `--mp-gray-2` | `#4B5563` | **二级次文字**：表单标签、小节副题、次要正文、默认选项文字 |
| `--mp-gray-3` | `#9CA3AF` | **三级辅助灰**：辅助说明、时间戳、输入框 Placeholder、TabBar 未选中文字与图标 |
| `--mp-gray-4` | `#E5E7EB` | **四级极浅灰**：`1rpx` 极弱分割线、次按钮描边、进度条底槽、骨架屏呼吸亮帧 |

### 4. 功能语义色（仅限 4 道质检与状态胶囊、表单校验，禁止作装饰背景）

| 语义 | 前景色 | 浅底色 | 适用场景 |
| :--- | :--- | :--- | :--- |
| Success | `--mp-success: #15803D` | `--mp-success-soft: #ECFDF3` | 质检绿灯、今日打卡已完成、微信同步已连接 |
| Warning | `--mp-warning: #B45309` | `--mp-warning-soft: #FFFBEB` | 质检黄灯提醒、待连接、冲刺千粉状态 |
| Danger | `--mp-danger: #DC2626` | `--mp-danger-soft: #FEF2F2` | 质检红灯拦截、表单与接口错误提示 |

---

## 二、字号、字重与行高阶梯（严禁随机像素值）

> **铁律**：全局仅允许使用以下 6 档偶数 `rpx` 字号（`48 / 36 / 32 / 28 / 24 / 22 rpx`），严禁出现随机字号与 `< 22rpx` 极小字。

| Token | 字号 | 字重 | 行高 | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| `--mp-font-display` | `48rpx` | `700` | `1.25` | 收益金额/核心大指标、入驻页主视觉标题（配合 `tabular-nums`） |
| `--mp-font-h1` | `36rpx` | `700` | `1.35` | 页面级主标题、打卡完成大标题 |
| `--mp-font-h2` | `32rpx` | `600` | `1.4` | 纯白卡片模块标题、自定义导航栏标题 |
| `--mp-font-body` | `28rpx` | `400` / `600` | `1.6` | 标准正文、表单输入内容、主/次按钮文案、核心指令正文 |
| `--mp-font-sub` | `24rpx` | `400` / `500` | `1.55` | 辅助说明、表单字段标签、质检详情、列表元数据 |
| `--mp-font-caption` | `22rpx` | `500` | `1.4` | 状态胶囊 `.pill`、最小角标（全局最小合法字号，严禁 `< 22rpx`） |

- **双反差原则**：标题统一 `600/700` + `--mp-gray-1`（`#111827`），辅助信息统一 `400` + `--mp-gray-3`（`#9CA3AF`），严禁标题与说明文字灰度接近。
- **数字等宽**：收益金额、打卡进度（`3/5`）、千粉进度（`420 / 1000`）、倒计时与分成比例统一启用 `font-variant-numeric: tabular-nums`。

---

## 三、留白与圆角阶梯（锁死 `24 / 32 / 48 rpx` 三档容器间距）

> **铁律**：容器间距固定 **`24 / 32 / 48 rpx`** 三档，组件内部微间距仅允许 **`8 / 16 rpx`** 两档偶数微距，严禁出现任何随机像素值。

| 类别 | Token | 数值 | 使用范围 |
| :--- | :--- | :--- | :--- |
| 容器紧凑间距 | `--mp-space-sm` | `24rpx` | 页面左右边距、卡片与卡片垂直间距、内嵌 `.surface` 内边距 |
| 容器标准间距 | `--mp-space-md` | `32rpx` | 主卡片 `.card` 内边距、卡片内跨分组垂直间距 |
| 容器大留白 | `--mp-space-lg` | `48rpx` | 跨章节呼吸留白、空状态上下留白、页面底部基础留白 |
| 原子极小微距 | `--mp-gap-xs` | `8rpx` | 主副标题垂直间距、图标与文字水平微距 |
| 原子标准微距 | `--mp-gap-sm` | `16rpx` | 同组控件列表间距、九宫格间隙、按钮与上文间距 |
| 圆角阶梯 | `--mp-radius-lg` / `md` / `pill` | `24rpx` / `16rpx` / `999rpx` | 主卡片 / 按钮与输入框与次级块 / 胶囊与进度条 |
| 环境光阴影 | `--mp-shadow-card` | `0 4rpx 24rpx rgba(17, 24, 39, 0.03)` | 极轻环境光（不可加深） |
| 最小触控热区 | `--mp-hit-min` | `88rpx` | 按钮、文字动作链、图标/关闭热区最小点击尺寸 |

---

## 四、底层组件库与小程序三大强制红线

1. **无感组件库声明**：选定微信原生 **TDesign Miniprogram (`tdesign-miniprogram`)**（声明于 `miniprogram/package.json`）。**底层组件库仅提供交互骨架，所有颜色、字号、圆角、按钮高度与间距变量必须严格服从本 `DESIGN.md`**（全量覆盖于 `miniprogram/styles/tdesign-theme.wxss`）。在微信开发者工具尚未执行「工具 -> 构建 npm」生成 `miniprogram_npm/` 前，禁止将 `tdesign-miniprogram/...` 路径直接写入 `app.json` 或页面 `.json`；导航栏、骨架屏、空态直接复用零依赖原生底座组件 `components/mp-navbar`、`components/mp-skeleton`、`components/mp-empty`。
2. **自定义导航栏胶囊垂直居中**：通过 `utils/nav.ts` 读取 `wx.getWindowInfo()`（降级 `wx.getSystemInfoSync()`）与 `wx.getMenuButtonBoundingClientRect()` 计算 `navBarHeight = (capsule.top - statusBarHeight) * 2 + capsule.height`，标题区与右侧官方胶囊中心线精确对齐，右侧预留胶囊避让安全宽度；组件采用 `position: sticky; top: 0;` 兼容页面原生下拉刷新。
3. **底部安全区适配**：页面滚动区 `.page-wrap` 与吸底操作栏 `.bottom-action-bar` 强制同时预留 `constant(safe-area-inset-bottom)` 与 `env(safe-area-inset-bottom)`。
4. **触控热区红线**：所有可点击元素（主次按钮、备选标题芯片、语音录音条、文字动作链 `.tap-target`/`.btn-link`、图标/返回/关闭按钮外层热区、可点选项卡片）最小点击尺寸 **`>= 88rpx`**。

---

## 五、交互完备态与反噪音准则（Impeccable）

- **零多余装饰**：剔除结构标题、按钮、标签中的装饰性 Emoji（如 `🎉`、`🔥`、`✨`、`📸`、`🎙`、`💬`）与多余小图标。
- **三态完备**：每个业务页面必须具备 **骨架屏加载态（`<mp-skeleton />`）**、**极简线性插画空数据占位（`<mp-empty />`）**、**按压态反馈**（`:active` + `hover-class="is-pressed"`：`opacity: 0.86; transform: scale(0.985)`）。
- **单页分批重构与静态审计**：每次仅重构 **1 个核心页面**，视觉重构阶段严禁改动该页面的 `.ts` 业务逻辑、状态字段与后端接口请求；完成后必须双通过以下验收命令：
  1. `node /Users/kun/.gemini/config/plugins/wechat-miniprogram-ui-ux/skills/impeccable-mp-audit/scripts/audit-miniprogram.mjs miniprogram/pages/<page>`（要求 `0 errors`）
  2. `node ./node_modules/typescript/bin/tsc --noEmit -p miniprogram/tsconfig.json`（要求退出码 `0`）
