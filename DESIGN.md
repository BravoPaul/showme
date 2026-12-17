# ShowMe — Design System

> **多端设计规范索引**
> - **微信小程序端（`miniprogram/`）**：请严格遵循冻结版全局设计规范 [miniprogram/DESIGN.md](./miniprogram/DESIGN.md)（浅色冷灰 `#F7F8FA` 基底 + 纯白 `#FFFFFF` 无边框明度分层卡片 + 唯一品牌色 `#E62E2D` + 4 级中性灰 + `24/32/48rpx` 三档容器间距 + TDesign 主题覆盖与小程序三大红线）。
> - **Web 机构后台与展示页（`src/`）**：沿用下方 Software 端视觉规范。

---

## Web 端规范（`Leonxlnx/taste-skill` 2.5.1 · Software）

- **Kind**: `software` (`page-type="software"`, `site-kind="software"`, bar: `figma.com` & `x.ai`)
- **Palette (90–95% Neutral + Single Brand Accent, Zero Violet/Lavender)**:
  - `--bg`: `#FFFFFF`
  - `--surface`: `#F5F6F8`
  - `--ink`: `#111315`
  - `--muted`: `#616773`
  - `--line`: `rgba(17, 19, 21, 0.11)`
  - `--accent`: `#E62E2D` (single Xiaohongshu brand accent — primary CTA & live pulses only)
- **System Rules**:
  - One button pair (`ts-btn-primary` / `ts-btn-accent` + `ts-btn-secondary`), one card family (`ts-card`), one soft radius scale (`10px` / `8px`).
  - Equal left and right edges (`.ts-wrap`, 1280px max width).
  - Heading with muted second sentence (`<h2>主句。<span class="ts-muted">副句。</span></h2>`), no tracked uppercase caps, readable body text (`14px+`).
  - Hover micro-interactions: interactive cards lift `-2px`, buttons step `-1px` and press `0.985`, hero enters once on load (`data-enter`), and software pulsing pipeline diagram (`ts-pulse-line`, 2.8s loop).
