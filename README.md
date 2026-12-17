# ShowMe

ShowMe 企业 KOS 矩阵运营与创作者微任务闭环系统，包含 Web 运营审核后台、Node.js 后端服务（微任务引擎与企微 1v1 集成）、微信小程序创作者端以及产品架构迭代文档。

## 目录结构

```text
showme/
├── src/                  # React + Vite + Tailwind Web 运营后台、审核台与创作者工作台
├── server/               # Node.js 后端 API、微任务引擎、企微 1v1 引擎、海报渲染与鉴权
├── miniprogram/          # 微信小程序创作者端（今日任务、小红书预览、个人页与 UI Tokens）
├── talk/                 # 产品商业模式、系统架构与迭代方案文档（00–17）
├── DESIGN.md             # 设计规范
├── showme-kos-deck.html  # KOS 方案展示页
├── .env.example          # 环境变量配置模板
└── CHANGELOG.md          # 版本变更记录
```

## 本地启动

### 1. 安装依赖与环境变量

```bash
npm install
cp .env.example .env
# 按需编辑 .env 填入小程序 / 企微等配置
```

### 2. 启动后端 API 与前端开发服务

```bash
# 终端 1：启动后端 API（默认 http://127.0.0.1:3001）
npm run api

# 终端 2：启动 Web 前端开发服务器
npm run dev
```

首次启动后端时会自动在本地生成运行时数据文件 `server/data/db.json`（已被 `.gitignore` 忽略）。

### 3. 构建生产包

```bash
npm run build
```

### 4. 微信小程序端

使用 **微信开发者工具** 打开 `miniprogram/` 目录进行预览与调试。

---

## 版本管理规范 (Git Workflow)

### 1. 分支策略

- `main`：主分支，保持随时可运行、可发布状态，不直接提交未验证的半成品代码。
- `feat/<topic>`：新功能开发分支（如 `feat/manual-review-voice`）。
- `fix/<topic>`：缺陷修复分支（如 `fix/wecom-callback-retry`）。
- `docs/<topic>`：纯文档更新分支（如 `docs/iteration-18`）。

日常开发流程：

```bash
git checkout main && git pull --rebase
git checkout -b feat/<topic>
# 开发、自测并按规范提交
git push -u origin feat/<topic>
```

### 2. 提交信息规范 (Conventional Commits)

格式：`<type>(<scope>): <subject>`

- `feat`: 新增功能（如 `feat(server): add voice review feedback API`）
- `fix`: 修复问题（如 `fix(miniprogram): fix audio upload retry`）
- `docs`: 文档更新（如 `docs(talk): add iteration 18 spec`）
- `refactor`: 代码重构（不改变外部行为）
- `chore`: 工程配置、依赖与构建相关变更

### 3. 版本号与发布标签 (Semantic Versioning)

版本号遵循 `vMAJOR.MINOR.PATCH`，与根目录 `package.json` 中的 `version` 字段保持一致，并在 `CHANGELOG.md` 同步记录变更。

打标签并推送远端示例：

```bash
git tag -a v0.1.0 -m "Release v0.1.0: ShowMe MVP baseline"
git push origin main --tags
```

### 4. 安全与忽略基线

以下敏感或运行时文件已通过 `.gitignore` 强制排除，**严禁**强制加入版本库（`git add -f`）：

- 密钥与凭证：`id_rsa*`、`*.pem`、`*.key`、`.env` / `.env.*`
- 运行时状态与用户上传：`server/data/`（含 `db.json`）、`server/uploads/`
- 本地商业/运维敏感文件：根目录 `*.pdf`、服务器登录说明文档
- 微信小程序本地私有配置：`miniprogram/project.private.config.json`、`miniprogram/miniprogram_npm/`
