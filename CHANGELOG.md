# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-17

### Added
- **Repository & Version Management**: 初始化 Git 仓库，完善安全 `.gitignore`、`.gitattributes`、`.env.example`、`README.md` 与 `CHANGELOG.md` 版本管理基线。
- **Web Operations & Studio (`src/`)**: React + Vite + Tailwind 前端工程，涵盖管理登录、运营审核工作台、机构看板、创作者工作台、方法论配置台、小红书 1:1 手机预览组件及 KOS 展示页。
- **Backend API & Engines (`server/`)**: Node.js 后端服务，包含管理员与小程序鉴权、微任务调度引擎、人工审核全闭环、企业微信 1v1 机器人与回调加解密、ASR/视觉质检流水线、海报渲染与媒体上传模块。
- **WeChat Mini Program (`miniprogram/`)**: 创作者端小程序（引导页、今日任务流、小红书笔记预览、个人页），配套统一设计 Token 与通用导航/骨架屏/空态组件。
- **Product & Architecture Specs (`talk/`)**: 归档 `00`–`17` 产品商业模式、架构设计、人机闸门与人工审核闭环方案文档。
