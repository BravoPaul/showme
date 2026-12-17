# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-17

### Added & Changed
- **Web 运营审核端（5 项零摩擦升级，`src/`）**：
  - 过审后顶部浮现一键跳板条直达「今日笔记」确认下发，Tab 2 默认聚焦今日待下发队列。
  - 二次重交留存历史素材与打回理由对照，待审池右侧 iPhone 17 1:1 预览默认锁定展示本次交稿素材。
  - 小红书标题 20 字硬卡控（前后端防呆）与高危广告/导流词实时黄牌提醒。
  - 待审池先交先审（FIFO）焦点锁定防轮询跳单、浏览器标签页实时显示 `(N 待审核)` 及可静音新单提示音。
  - 新增「3. 今日跟进表」单屏展示全员今日 4 步进度与一键企微催交/审单/下发/核销动作。
- **微信小程序创作者端（6 项零摩擦升级，`miniprogram/`）**：
  - 引导页支持 `?goto=today|xhs` 短链直达路由，配合企微通知一键唤起目标页。
  - 交完首题展示「今日必做已提交」达成卡，并保留下方自愿加做下一题动线。
  - 未确认下发前屏蔽默认占位模板稿，小红书发帖升级为两步零剪切复制动线（一键存全图+复制标题 / 一键复制正文与话题）。
  - 打回重做保留旧素材并拦截未修改原样误提，冷启动期无分成时隐藏个人页 `¥0` 金额展示。

## [0.1.0] - 2026-12-17

### Added
- **Repository & Version Management**: 初始化 Git 仓库，完善安全 `.gitignore`、`.gitattributes`、`.env.example`、`README.md` 与 `CHANGELOG.md` 版本管理基线。
- **Web Operations & Studio (`src/`)**: React + Vite + Tailwind 前端工程，涵盖管理登录、运营审核工作台、机构看板、创作者工作台、方法论配置台、小红书 1:1 手机预览组件及 KOS 展示页。
- **Backend API & Engines (`server/`)**: Node.js 后端服务，包含管理员与小程序鉴权、微任务调度引擎、人工审核全闭环、企业微信 1v1 机器人与回调加解密、ASR/视觉质检流水线、海报渲染与媒体上传模块。
- **WeChat Mini Program (`miniprogram/`)**: 创作者端小程序（引导页、今日任务流、小红书笔记预览、个人页），配套统一设计 Token 与通用导航/骨架屏/空态组件。
- **Product & Architecture Specs (`talk/`)**: 归档 `00`–`17` 产品商业模式、架构设计、人机闸门与人工审核闭环方案文档。
