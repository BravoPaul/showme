# ShowMe 微信小程序 UI/UX 全局设计规范（DESIGN.md）

> **状态**：Frozen（冻结版 · UI/UX Pro Max 标准 · v2.0.0 双角色主题）  
> **业务定位**：企业 KOS 矩阵与创作者「每日 3 分钟」小红书 AI 实拍口语助理——创作者端温暖治愈零压迫，内部审核端高效精准高吞吐。  
> **双主题角色规则（Google Stitch 定稿）**：
> - **方案 B · 温暖轻活创作者风（默认 `page, :host`）**：面向**博主 / 创作者**（`pages/today`、`pages/xhs`、`pages/me`、`pages/onboarding`），奶油纸底 `#FCF8F2` + 纯白大圆角卡片 `32rpx` + 浅杏底槽 `#F7EFE5` + 深暖珊瑚红 `#C44125` 胶囊按钮 + 森系绿 `#287454` + 深咖炭灰 `#2B211B`。
> - **方案 C · 高效现代工作台（`.ops-theme` 覆写）**：面向**公司内部运营审核员**（`pages/ops-review` 及 `<mp-navbar theme="ops">`），冷灰画布 `#F3F5F8` + 纯白 `2rpx` 细边锐利卡片 `16rpx` + 高亮品牌红 `#E11D48` + 翠绿 `#059669` + 深石板黑 `#0F172A`。
> **技术栈与底座组件库**：微信原生小程序（WXML / WXSS + TypeScript，基库 `3.4.0`）+ **TDesign Miniprogram (`tdesign-miniprogram`)**  
> **核心铁律**：本文件为本小程序唯一视觉真相源（Single Source of Truth）。**底层组件库仅提供交互骨架，所有颜色、字号、圆角、按钮高度与间距变量必须严格服从本 `DESIGN.md`**，严禁出现未定义色值或随机像素值。

---

## 一、色彩系统（双角色克制色盘）

> **模块分层铁律**：业务页面样式文件中禁止出现裸 `#HEX` / `rgb()` / `rgba()`，必须全部引用 `var(--mp-*)`。创作者端默认走方案 B（奶油纸底 + 暖白无边框大圆角卡 + 轻暖环境光），内部运营端 `pages/ops-review` 在根容器与 `<mp-navbar theme="ops">` 挂载 `.ops-theme` 切至方案 C（冷中性灰底 + 纯白 `2rpx` 细边框锐利卡）。

### 1. 方案 B 默认（博主 / 创作者端）

| Token | 色值 | 用途 |
| :--- | :--- | :--- |
| `--mp-bg-page` | `#FCF8F2` | 全局奶油纸感底色（同步配置到 `app.json`） |
| `--mp-bg-card` | `#FFFFFF` | 纯白大圆角主模块卡片 `.card` |
| `--mp-bg-subtle` | `#F7EFE5` | 浅暖杏内嵌次级区块 `.surface`、输入框弱底槽 |
| `--mp-brand` | `#C44125` | 深暖珊瑚红：主 CTA 胶囊按钮、Tab 选中高亮 |
| `--mp-brand-soft` / `--mp-on-brand-soft` | `#FFF0E6` / `#9E3B22` | 浅杏徽标底与文字 |
| `--mp-gray-1` / `2` / `3` / `4` | `#2B211B` / `#7A6A60` / `#A39388` / `#ECE2D6` | 4 级暖中性灰阶 |
| `--mp-success` / `--mp-success-soft` | `#287454` / `#E6F3ED` | 森系绿完成态 / 弹药充足 |
| `--mp-warning` / `--mp-warning-soft` | `#C7781A` / `#FDF2E4` | 暖琥珀提醒态 |
| `--mp-danger` / `--mp-danger-soft` | `#C44125` / `#FFF0E6` | 退回 / 错误提示 |

### 2. 方案 C `.ops-theme` 覆写（公司内部运营审核端 `pages/ops-review`）

| Token | 色值 | 用途 |
| :--- | :--- | :--- |
| `--mp-bg-page` | `#F3F5F8` | 冷中性灰画布 |
| `--mp-bg-card` / `--mp-bg-subtle` | `#FFFFFF` / `#E9EDF2` | 锐利纯白审稿卡与内嵌槽 |
| `--mp-brand` / `--mp-brand-soft` | `#E11D48` / `#FFF1F2` | 高亮品牌红主决策按钮 |
| `--mp-gray-1` / `2` / `3` / `4` | `#0F172A` / `#475569` / `#64748B` / `#E2E8F0` | 4 级冷石板灰阶 |
| `--mp-success` / `--mp-success-soft` | `#059669` / `#ECFDF5` | 撤回提示与过审态 |
| `--mp-warning` / `--mp-warning-soft` | `#D97706` / `#FFFBEB` | 警告态 |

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
