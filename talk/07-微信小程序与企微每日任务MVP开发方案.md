# 微信小程序 + 企微「每日 3 分钟任务」最小 MVP 开发方案

> 本文档定义 ShowMe 第一阶段最小可用产品（MVP）——「微信小程序 + 企微群机器人」每日 3 分钟任务闭环的完整产品范围、交互漏斗、4 道自动质检流水线、企微催产与老板战报机制、服务端接口契约、目录结构及火山云上线发版清单。

---

## 一、MVP 核心目标与严格边界

围绕 [02-竞品调研、核心护城河与冷启动路线图.md](./02-竞品调研、核心护城河与冷启动路线图.md) 与 [03-AI低成本闭环产品与自动派单审任务引擎.md](./03-AI低成本闭环产品与自动派单审任务引擎.md)，第一阶段不摊大饼，只死磕最致命的**每日 3 分钟内容生产与打卡闭环**：

> 让**半糖的 10–20 个存量老博主（普通微信）**与**前 2–3 家种子品牌的一线员工（企微群 + 微信小程序）**，每天只需花 **3 分钟**完成：
> **「企微群收早间提醒 → 打开微信小程序看今日傻瓜指令 → 拍 1 张原图 + 按住说 1 句大实话 → 过 4 道质检生成口语正文与大字封面 → 一键存图复制去本机小红书发布 → 粘贴分享口令回执打卡（同步企微群赛马喜报与晚间老板战报）」**。

### 1. 已锁定的 3 项核心技术选型
1. **微信原生小程序（TypeScript + WXML/WXSS）**：直接复用已注册好的企业主体微信小程序账号，启用微信开发者工具原生 `useCompilerPlugins: ["typescript"]` 编译插件，零外部跨端打包黑盒，调起原相机、按住录音、Canvas 2D 合成封面、存相册与剪贴板最稳。
2. **企微群机器人 Webhook + 微信小程序闭环**：无需申请复杂的企微第三方 ISV 应用上架审核，也不强迫每家种子客户交出 CorpSecret；只需在客户的企微打卡群建 1 个群机器人，把 Webhook URL 填入 ShowMe 机构后台，即可实现每天定时催产、打卡实时赛马喜报和晚间老板红黑榜战报；同时半糖的个人老博主用普通微信即可共用同一个小程序。
3. **按住录音上传后端 ASR + 手机键盘语音/打字兜底**：不依赖微信小程序插件审批；后端接入 OpenAI 兼容语音转写端点（适配火山引擎豆包/Whisper/SenseVoice 等），未配置 Key 时平滑降级提示，并随时支持在输入框直接打字或用手机系统输入法语音输入。

### 2. 本期范围边界（In-Scope vs Out-of-Scope）

| 模块维度 | 本期必做（最小 MVP 闭环） | 本期坚决不做（延后至 V2 / V3） |
| :--- | :--- | :--- |
| **员工 / 博主端** | 微信原生小程序极简 3 页（绑定入驻、今日 3 分钟任务大厅、线索回评与透明收益） | 不做复杂富文本排版编辑器、不做抖音/视频号多平台切换 |
| **企微联动** | 企微群机器人 Webhook（早 10:00 催产卡、打卡实时喜报、晚 20:30 老板红黑榜战报） | 不做企微第三方 ISV 上架应用，不做 `wx.qy.login` 强制绑定 |
| **小红书发布机制** | 「99% 小程序内闭环 + 最后 1 秒一键存图复制去本机小红书 + 分享口令回执校验」 | **严禁**云端模拟登录、异地 IP 批量代发或破解协议（零封号红线） |
| **4 道自动审稿** | 视觉初审 + 违禁词/竞品词静默替换 + 活人滤镜打分重写 + 同企业 14 天矩阵查重（`> 0.75` 自动换视角） | 不自训或微调底层大模型，全部通过热更新配置库 + API 驱动 |
| **收益与分账** | 小程序展示「千粉解锁外单进度条」及 5:3:2 透明分账明细预览（读取后台记账数据） | 不接银行自动分账、灵活用工打款 API 与第三方电子签 API |

---

## 二、微信小程序端架构与「每日 3 分钟」交互拆解（`miniprogram/`）

### 1. 视觉系统与工程目录
- **视觉规范**：100% 沿用项目 [DESIGN.md](../DESIGN.md)（90–95% 中性色 `#FFFFFF` 背景 / `#F5F6F8` 卡片面 / `#111315` 主墨黑 / `#616773` 辅助灰 + 唯一品牌点缀色 `#E62E2D` 小红书红，零紫色）。
- **工程结构**（微信开发者工具直接导入 `miniprogram/` 目录即可预览与上传）：

```text
miniprogram/
├── project.config.json          # 微信开发者工具配置（启用原生 TypeScript 编译插件）
├── tsconfig.json                # 严格 TS 检查配置
├── typings/
│   └── wx.d.ts                  # 轻量零依赖微信小程序 API 类型声明（保障本地 tsc 与微信工具双通过）
├── app.json                     # 页面路由、TabBar（今日任务 / 线索与收益）与相册/录音权限声明
├── app.wxss                     # 全局视觉变量与 DESIGN.md 卡片/按钮原子样式
├── app.ts                       # 全局状态、API BaseURL（本地 3001 / 火山云 HTTPS 一键切换）
├── utils/
│   ├── request.ts               # 带 Bearer mpToken 的 Promise 化请求与 wx.uploadFile 封装
│   └── poster.ts                # Canvas 2D 离线合成「实拍原图 + 小红书大字报封面」工具
└── pages/
    ├── onboarding/              # 页面 1：微信一键登录 & 机构口令 / 个人博主绑定
    │   ├── index.ts
    │   ├── index.wxml
    │   └── index.wxss
    ├── today/                   # 页面 2：【核心单页】每日 3 分钟任务卡全闭环
    │   ├── index.ts
    │   ├── index.wxml
    │   └── index.wxss
    └── me/                      # 页面 3：评论区高意向快捷回评 + 5:3:2 收益账单与人设记忆
        ├── index.ts
        ├── index.wxml
        └── index.wxss
```

### 2. 极简 3 页核心交互设计

#### 页面 1：`pages/onboarding/index`（微信一键登录 & 口令入驻）
- 进入小程序自动调用 `wx.login` 向后端换取 `mpToken`；若当前 `openid` 已绑定创作者档案，自动直达「今日任务大厅」。
- 未绑定时提供**双通道极简入驻**：
  1. **品牌员工入口**：输入企业团队口令（如 `shanye-2026`）+ 姓名/小红书昵称 → 自动归属对应机构、均分机构能量点配额并立刻生成首日原子任务卡；
  2. **独立/平移博主入口**：输入推荐码（选填）+ 赛道方向 → 建档为个人博主，直接适配半糖老 MCN 存量博主零门槛内测；
  3. **开发测试快捷入口**：开发态下支持一键切入已有种子账号（如「林小满」「陈阿野」），方便真机体验完整数据。

#### 页面 2：`pages/today/index`（今日任务大厅 · 90% 停留核心单页）
- **顶部激励条**：展示品牌/博主身份、本周打卡完成进度（如 `3 / 5`），以及**「千粉商业化解锁进度条」**（如 `420 / 1,000 粉 · 还差 580 粉解锁外部非竞品广告 50% 现金分成`）。
- **Step 1 · 傻瓜素材采集（约 90 秒）**：
  - 卡片直接展示今日专属原子任务（例如：`原相机自然光拍 1 张洁面挤在手背的质地特写，别拍到二维码和杂物` + `语音引导：你平时洗完脸最怕紧绷还是假滑？这款上脸是什么感觉？`）；
  - **拍图/选图**：九宫格 `+` 按钮调起 `wx.chooseMedia`（支持相机直拍或相册选 1–3 张），自动上传至服务端；
  - **语音说大实话**：长按「按住说话」按钮调用 `wx.getRecorderManager()` 录音，松手自动上传至 `/api/mp/upload/audio` 转写并追加进文本框；同时保留文本框支持随时手改或用手机输入法语音兜底；
  - 点击主按钮 **「交给个人助理写稿」**，进入 4 道质检生成。
- **Step 2 · 4 道质检结果、成稿微调与封面合成（约 45 秒）**：
  - 顶部一排直观呈现 **4 枚质检状态胶囊**：`视觉初审通过`、`违禁词已替 N 处`、`活人感 95 分`、`矩阵查重 12%（安全）`；若命中视觉红灯（如误拍二维码/过暗）则明确提示重拍；
  - 支持一键点选切换 **3 个备选爆款标题**，正文与话题标签可直接微调；
  - 小程序内置 `<canvas type="2d">` 自动将第一张实拍原图与半糖风格大字报标题合成为 **3:4 小红书高点击首图封面**（客户端本地离线合成，零服务端渲染开销）。
- **Step 3 · 最后 1 秒合规发布 & 回执打卡（约 45 秒）**：
  - 点击 **「① 一键存图 & 复制文案去小红书」**：自动将合成封面图与原图写入手机相册（`wx.saveImageToPhotosAlbum`），并将「标题 + 空行 + 正文 + 话题标签」写入剪贴板（`wx.setClipboardData`），弹窗指引打开小红书选图粘贴发布；
  - 发完小红书后点击「复制链接」切回小程序，点击 **「② 读取剪贴板链接完成打卡」**：调用 `wx.getClipboardData` 自动识别 `xhslink.com` / `xiaohongshu.com` 分享口令并提交后端校验；
  - 校验通过后页面点亮 **「今日打卡已完成」** 勋章，并触发企微群实时打卡喜报。

#### 页面 3：`pages/me/index`（高意向评论回评 & 透明账单页）
- **评论区高意向问诊区**：展示待跟进的询盘评论（如「油敏皮能用吗？求链接」）与助理预置的 2–10 字活人回复话术，支持**一键复制去回评**并标记已回复。
- **人设记忆 & 5:3:2 透明收益卡**：展示个人 AI 助理已记住的说话习惯与真实经历标签，以及外单 5:3:2（员工 50% / 机构 30% / 平台 20%）透明账单预览。

---

## 三、企微群机器人（WeCom Webhook）催产与战报设计

每个合作机构可在 Web 端 [OrgDashboard.tsx](../src/components/OrgDashboard.tsx) 配置一个企微内部打卡群的 Webhook URL（`https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...`），后端通过三类高可读性 Markdown 报文替代传统人工运营催稿：

### 1. 早间全员 3 分钟催产卡（默认每天 10:00）
```markdown
## ☀️ ShowMe 今日 3 分钟小红书任务已派发
> 机构：**山野肌研所**｜日期：2026-12-14

**今日待打卡名单（5 人）**：
- **林小满**：`无广开麦选型`｜拍 1 张质地实拍，聊聊油痘肌最怕踩的雷
- **陈阿野**：`探讨钓鱼帖`｜拍 1 张门店桌面随手拍，抛个反差问题

👉 请打开微信小程序 **「ShowMe」**，3 分钟拍图说话交作业，冲刺 1,000 粉解锁外单 50% 现金分成！
```

### 2. 员工打卡完成实时喜报（提交小红书回执后即时触发）
```markdown
## 🎉 打卡喜报｜林小满已完成今日小红书发布！
- 笔记标题：《无广开麦！油痘肌精简护肤这几款怎么选》
- 活人感评分：<font color="info">96 分</font>｜矩阵查重：安全（9%）
- 本周打卡进度：**3 / 5**｜笔记链接：[点击查看小红书笔记](http://xhslink.com/xxx)
```

### 3. 晚间老板打卡红黑榜战报（默认每天 20:30）
```markdown
## 📊 ShowMe 每日矩阵打卡战报（山野肌研所）
> 今日打卡率：**80%（4 / 5 人已完成）**

- ✅ **已完成**：林小满、陈阿野、周屿、苏禾
- ⏳ **待补卡**：沈知微（还差 3 分钟，睡前可补）
- 🔥 **本周新增高意向评论线索**：12 条｜**覆盖核心搜索词**：#油痘肌精简护肤 #敏肌洗面奶推荐
```

### 4. Web 机构后台联动能力
- 在 [OrgDashboard.tsx](../src/components/OrgDashboard.tsx) 右侧栏新增 **「企微群机器人 · 自动催产与战报」卡片**：支持配置 Webhook URL、早晚推送时间、实时打卡喜报开关，并提供 **「立即试推早报」「立即试推晚间战报」** 按钮；未填真实 Webhook 时也可弹窗实时预览生成的 Markdown 报文，方便给客户老板现场演示。

---

## 四、后端服务升级、4 道质检流水线与 API 契约

在保持现有 [server/index.mjs](../server/index.mjs) 与 Web 端接口 100% 兼容的基础上，将 `db.json` 升级至 `schemaVersion: 6`（自动平滑迁移旧字段并采用临时文件原子写入防损坏），按职责拆出 6 个零重依赖原生 ESM 模块：

### 1. 服务端新增模块清单

| 模块文件 | 核心职责 | 无外部 Key 时的开发降级策略 |
| :--- | :--- | :--- |
| `server/mpAuth.mjs` | 微信小程序 `jscode2session` 登录、HMAC `mpToken` 签发与校验、口令入驻/个人注册绑定 | 未配 `wxAppSecret` 时按 `code`/`devOpenId` 生成稳定开发态 `openid`，零配置即刻联调 |
| `server/mediaUpload.mjs` | 零依赖解析 `wx.uploadFile` 的 `multipart/form-data` 二进制流，落盘 `server/uploads/{images,audio}/` 并暴露 `/uploads/*` 静态访问 | 本地直接落盘读取，单文件限 15MB，自动防路径穿越 |
| `server/asrAndVision.mjs` | 对接 OpenAI 兼容 `/audio/transcriptions` 语音转写，以及多模态 Vision 视觉初审（查模糊/二维码/竞品） | 未配 ASR Key 时提示前端可键盘语音输入并返回结构化状态；未配 VLM 时执行文件格式与大小基础校验放行 |
| `server/qaPipeline.mjs` | 完整实现 **4 道自动审任务流水线**（见下方详述） | 未配 LLM 时使用确定性规则引擎 + 口语词典替换 + 换钩子降重模板保底 |
| `server/xhsReceipt.mjs` | 从小红书分享口令中提取短链/Explore 链接，校验同机构防重复冒用打卡，更新 `publishedNoteUrl` 与打卡统计 | 支持标准 `xhslink.com`、`xiaohongshu.com/explore/` 与 `discovery/item/` 全格式解析 |
| `server/wecom.mjs` | 构建早报/喜报/晚报 Markdown、调用企微 Webhook API、内置每 60 秒防重复定时调度器 | 未填真实 Webhook 时返回 `dryRun: true` 与完整报文内容供前端预览 |

### 2. 4 道自动审任务流水线（`server/qaPipeline.mjs`）

| 关卡 | 检查内容 | 技术实现 | 灯号与自动处理 |
| :--- | :--- | :--- | :--- |
| **关卡 1 · 视觉素材初审** | 图片清晰度、是否含微信二维码/手机号引流、是否误拍竞品 Logo | 体积/格式校验 + 可选 VLM 多模态看图接口 | 合规亮**绿灯**；检出违禁引流图亮**红灯**打回重拍 |
| **关卡 2 · 合规与品牌红线审** | 小红书极限词/医疗宣称词 + 企业 `forbiddenWords` + `competitorWords` | 词库精准匹配 + 大白话映射表静默替换 | 命中亮**黄灯**自动替换为口语大白话并记录替换明细 |
| **关卡 3 · 活人感质检（Anti-Slop）** | 工业糖精套话、长段落呼吸感、Emoji 密度（≤ 4 个） | 复用 [compiler.mjs](../server/compiler.mjs) `runRedTeamCheck`；低于 85 分触发二次口语重写 | `≥ 85` 亮**绿灯**；`< 85` 亮**黄灯**自动润色至达标 |
| **关卡 4 · 同品牌矩阵 14 天查重** | 防止同公司 5–30 名员工发得太像触发平台矩阵关联限流 | 计算当前正文与同 `orgId` 近 14 天所有其他成员笔记的**字符 Bi-gram 余弦相似度** | 相似度 `≤ 0.75` 亮**绿灯**；`> 0.75` 亮**黄灯**自动换钩子与视角重写 |

### 3. 核心新增 HTTP API 契约

| 接口路径 | 方法 | 鉴权 | 核心请求参数 | 核心返回字段 |
| :--- | :--- | :--- | :--- | :--- |
| `/api/mp/auth/login` | `POST` | 公开 | `{ code, devOpenId? }` | `{ mpToken, openid, bound, creator?, org? }` |
| `/api/mp/auth/bind` | `POST` | Bearer | `{ mode: 'org'\|'individual'\|'demo', inviteCode?, name?, niche?, xhsHandle?, demoCreatorId? }` | `{ creator, org?, tasks }` |
| `/api/mp/today` | `GET` | Bearer | — | `{ creator, org?, todayTask, historyTasks, progress: { followers, targetFollowers: 1000, weeklyCompleted, weeklyAssigned } }` |
| `/api/mp/upload/image` | `POST` | Bearer | `multipart/form-data` (`file`) | `{ url, filename, size, mimeType }` |
| `/api/mp/upload/audio` | `POST` | Bearer | `multipart/form-data` (`file`) | `{ url, transcript, asrConfigured, hint? }` |
| `/api/mp/tasks/:taskId/submit-material` | `POST` | Bearer | `{ userInputText, userImageUrls: string[] }` | `{ task, qaReport: { passed, overallStatus, stages: [...] }, creator }` |
| `/api/mp/tasks/:taskId/confirm-publish` | `POST` | Bearer | `{ shareText }` | `{ task, extractedUrl, wecomNotified, creator }` |
| `/api/org/:orgId/wecom/test-push` | `POST` | Web | `{ type: 'morning'\|'evening' }` | `{ ok, dryRun, markdown, wecomResponse? }` |
| `/api/settings/integrations` | `POST` | Web | `{ wxAppId, wxAppSecret, asrEnabled, asrBaseUrl, asrApiKey, asrModel, vlmEnabled, vlmModel }` | `{ integrationConfig }`（密钥脱敏返回） |

### 4. Web 端联动增量（`src/`）
- [src/types.ts](../src/types.ts) & [src/api.ts](../src/api.ts)：补充 `WecomConfig`、`QaReport`、`IntegrationConfig` 类型与调用方法；
- [src/components/OrgDashboard.tsx](../src/components/OrgDashboard.tsx)：新增「企微群机器人配置与早晚战报试推」卡片，并在成员列表展示今日小程序打卡状态与小红书笔记回执链接；
- [src/components/MethodologyStudio.tsx](../src/components/MethodologyStudio.tsx)：在接口配置子页签补充微信小程序 `AppID/AppSecret`、语音 `ASR` 与视觉 `VLM` 的在线热配置表单。

---

## 五、分阶段开发实施路线与火山云上线清单

### Phase 1：服务端 MVP 核心引擎（后端优先）
1. 编写 `server/mpAuth.mjs`、`server/mediaUpload.mjs`、`server/asrAndVision.mjs`、`server/qaPipeline.mjs`、`server/xhsReceipt.mjs`、`server/wecom.mjs`；
2. 更新 `server/seedData.mjs` 与 `server/index.mjs` 挂载全部 `/api/mp/*`、`/uploads/*`、企微测试推送与定时调度器；
3. 运行全链路 API 自动化冒烟测试（验证登录入驻、图片/音频上传、违禁词与 14 天矩阵查重拦截、小红书口令防重打卡、企微早晚报生成）。

### Phase 2：Web 机构后台 & 平台配置打通
1. 升级 `src/types.ts`、`src/api.ts`、`src/components/OrgDashboard.tsx`、`src/components/MethodologyStudio.tsx`；
2. 运行 `npm run build` 确认 TypeScript 与 Vite 构建零报错。

### Phase 3：微信原生小程序端（`miniprogram/`）
1. 搭建 `miniprogram/` 工程配置、零依赖 `typings/wx.d.ts`、`DESIGN.md` 样式与 `utils/request.ts`、`utils/poster.ts`（Canvas 2D 大字封面合成）；
2. 实现 `onboarding`、`today`、`me` 三个完整页面；
3. 运行 `npx tsc --noEmit -p miniprogram/tsconfig.json` 校验零类型错误，并用微信开发者工具真机预览走通 3 分钟闭环。

### Phase 4：火山云 HTTPS 部署与微信提审发体验版
1. **域名与 HTTPS 反代**：将已备案域名解析到火山云服务器（`115.190.215.189`），配置 Nginx SSL 证书反代至本机 `127.0.0.1:3001`（注意 `client_max_body_size 20M;` 以放行高清实拍图与语音上传）；
2. **微信小程序后台配置**：登录微信公众平台 → 开发管理 → 开发设置 → 服务器域名，将你的 HTTPS 域名同时加入 `request`、`uploadFile`、`downloadFile` 合法域名；
3. **填入密钥与发版**：在 Web 超管后台填入你的小程序 `AppID / AppSecret`、大模型与语音 API Key；修改 `miniprogram/app.ts` 中的生产域名 → 微信开发者工具点击「上传」→ 在微信公众平台设为**体验版**，即可先拉半糖的 10–20 个存量博主与前 2 家种子品牌员工真机开测。
