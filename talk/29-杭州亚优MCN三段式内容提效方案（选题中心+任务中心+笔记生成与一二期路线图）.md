# ShowMe × 杭州亚优文化：MCN 三段式内容提效方案（选题中心 + 任务中心 + 笔记生成与一二期路线图）

> **方案状态**：已定稿（待排期开发 · 本文档为方案评审与一期工程落地的唯一基准文档，本次不改动业务代码）  
> **合作对象**：杭州亚优文化传播有限公司（饶旭）  
> **代码基线**：ShowMe `v3.0.1`（`SCHEMA_VERSION = 14`）  
> **承接文档**：[22-五大商业逻辑与产品机制升级方案](./22-五大商业逻辑与产品机制升级方案（领航种草官、机构主理人看板、2屏视觉蓝图、素材弹药库解耦与双通道发帖核销）.md)、[25-工作台业务架构解耦与三层任务派发方案](./25-工作台业务架构解耦、三层任务派发（对标风格联动+口语AI润色+图文示例）与大盘推荐预留方案.md)、[28-三轮挑刺26项全量核查与v2.9.0体验打磨方案](./28-三轮挑刺26项全量核查与v2.9.0体验打磨方案.md)

---

## 一、合作背景、现状缺口与 12 项核心决策总览

### 1.1 合作背景

杭州亚优文化传播有限公司（对接人：饶旭）计划将旗下签约博主陆续接入 ShowMe 平台，核心诉求是**系统性提升博主的小红书笔记更新效率**——让机构侧能够稳定、高质量地规划选题与内容，让博主端以极低心理负担完成素材采集与发帖，同时兼顾日常更新与客户商单交付。

### 1.2 基于 ShowMe `v3.0.1` 的现状缺口分析

当前代码基线虽已跑通「派单 → 小程序交素材 → 人工审核 → 合成草稿 → 小红书核销」与 JustOneAPI 主页诊断基础链路，但面对 MCN 签约博主的真实内容生产，存在 5 处结构性缺口：

1. **「选题」尚未成为独立一级实体**：目前 `briefLayers.topic` 仅作为派单表单里的文本字段，缺乏统一的选题池管理，也无法承接「历史笔记+评论内生挖掘 / 外部爆款灵感库 / 客户任务式广告」三大来源。
2. **缺少「选题 → 内容方案 → 0~1 个素材任务」的结构化绑定**：现有体系偏「按日派单 + 32 题随机兜底库」，无法围绕单个确定选题灵活规划 1~N 篇笔记，也不支持「免任务直出」与「单篇最多对应 1 个打包素材任务」的硬约束。
3. **JustOneAPI 能力尚未延伸至评论与外部爆款**：`server/services/justOneXhsService.mjs` 目前仅抓取主页资料与近期笔记列表，尚未支持高互动笔记精选评论抓取、按关键词搜索爆款及多对标博主近期高赞拉取。
4. **旧版素人机制阻塞 MCN 提效**：`DAILY_MICRO_TASK_FLOOR = 32` 的内容凑数兜底题对成熟博主形成干扰；`maybeGenerateNextPostFromMaterialPool` 中「前一篇笔记未核销发布前不生成新草稿」的单篇阻塞锁，会卡死多稿并行与商单加急交付。
5. **缺少商单履约闭环与 MCN 双视角协同**：无广告 Brief 自动拆解、必带词/卖点/禁词自动体检及免登只读客户审稿预览；且当前 `org_manager` 仅能看只读老板看板，尚不支持 MCN 机构的「老板总览 ↔ 本机构运营工作台」协同操盘与一键切换。

### 1.3 12 项核心决策速查表（`/grill-me` 终版对齐）

| 编号 | 决策维度 | 已确认终版决策 |
| :---: | :--- | :--- |
| **1** | **角色分工** | **平台与机构协同操盘**：前期 ShowMe 运营协助跑通，同时按 `orgId` 隔离权限，将「选题 → 任务 → 笔记」工作台开放给亚优运营/媒介；博主小程序端保持极简，仅负责交素材与领稿发帖。 |
| **2** | **内容形态与赛道** | **图文笔记为主 + 轻兼容口播/视频脚本**：默认产出小红书图文成品；选题/内容方案可标记 `video_script`，此时任务收口语/场景素材，笔记中心产出「分镜口播脚本 + 封面字 + 标题正文」（不做视频剪辑）。全链路跨垂类通用，不写死单一赛道。 |
| **3** | **选题①·从内向外** | **一键同步 + 精选高互动笔记抓评论 + AI 产出带证据选题卡**：支持运营按博主点击同步（二期支持每周自动跑），仅对 Top 高互动笔记抓精选评论以控制 API 额度，结合 ShowMe 已发记录产出引用原笔记与粉丝原评论的选题卡，并保留手动粘贴评论兜底。 |
| **4** | **选题②·从外部寻找** | **按博主配置「监控关键词 + 多个对标博主账号」**：拉取对应关键词下爆款与对标博主高赞内容 → AI 分析整理提炼**爆点公式** → 结合该博主人设做防抄袭**二创改写**生成多个专属新选题（同时保留手动粘贴单条爆款链接的快捷入口）。 |
| **5** | **选题③·任务式广告** | **粘贴客户原始 Brief → AI 自动拆解 + 单/多博主分发**：自动提取品牌/卖点/必带词/禁词/交稿与发布 DDL；既可指派给 1 位博主，也可一单派给多名博主由 AI 分别生成不撞车的差异化广告切口，全流程标记「商单置顶 + DDL 提醒」。 |
| **6** | **核心模型与拆解铁律** | **`1 选题 → 1~N 篇笔记`，`1 篇笔记 → 0~1 个任务`**：允许一个选题衍生多篇笔记（系列篇或多博主差异化分发）；**严禁将单篇笔记拆分成多个碎片任务**。简单内容选「免任务直出」，常规内容配「1 个完整打包素材任务」；博主每做完 1 个生产任务并过审，当天必然至少可发 1 篇笔记。 |
| **7** | **博主小程序端体验** | **关闭旧 32 题内容凑数库 + 新建「人设了解型任务」+ `?` 折叠背景**：彻底关闭原有随机内容凑数题；重建以「加深对博主了解、沉淀记忆库」为目标的随机兜底题（不要求每题出笔记）；生产任务卡保持默认极简，仅通过低调的 `?` / 折叠按钮隐藏「本期选题与内容方向」，博主主动点击才展开。 |
| **8** | **素材到成稿衔接** | **生产任务过审即刻定向生稿（解除单篇阻塞）**：每条选题生产任务一过审，立即融合「选题 + 内容方案 + 商单约束 + 人设记忆 + 本次素材」生成对应的 1 篇笔记草稿，直接落入笔记中心「待确认」，多篇并行不互相卡死；免任务内容支持一键直生草稿，运营可微调或让 AI 局部重写。 |
| **9** | **商单质检与客户审稿** | **自动红绿灯体检 + 轻量「待客户审稿」状态 + 免登只读预览外链**：编辑页自动亮红/绿灯核对必带卖点/关键词/禁词；商单稿增加「待客户审稿」状态，一键生成只读 1:1 小红书预览短链发微信给品牌方确认，确认后一键下发博主。 |
| **10** | **人机审核分流策略** | **生产任务人工把关 + 人设了解题 AI 自动入库**：选题生产任务默认进入人工审核队列（确认素材过关后秒触发定向生稿，后期保留按博主放开 AI 审的开关）；人设了解型任务默认由 AI 自动质检并提炼写入「博主人设记忆库」，不占人工待审队列，运营可在博主档案中随时查看/编辑/删除记忆。 |
| **11** | **机构类型与权限架构** | **区分 `orgType: 'mcn' \| 'enterprise_kos'` + 饶旭双视角一键切换**：杭州亚优文化设为 `mcn`（启用新三段式流水线并关闭老 32 题兜底），兼容老企业 KOS 不破坏；保留「机构主理人总览看板」与「机构运营/媒介工作台（按 `orgId` 严格隔离）」双视角，支持饶旭一键切换。 |
| **12** | **落地节奏** | **分两期稳步交付**：一期打通杭州亚优可上真实博主跑单的完整 MVP 闭环（含 JustOneAPI 抓取、三段式全流程、商单与审稿外链、小程序新体验、双视角隔离）；二期补齐定时自动化雷达、发后数据自动回流与饶旭 MCN 提效经营大盘。 |

---

## 二、全局领域模型、硬约束与状态机

### 2.1 三段式主干 + 人设辅线 + 二期回流架构图

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                      【模块一：选题中心 Topic Center】                       │
│  ① 从内向外：历史笔记 + Top 互动精选评论（含手动粘贴兜底）── 证据溯源选题卡     │
│  ② 从外部找：博主监控关键词 + 多对标博主高赞 ── 爆点公式拆解 ── 人设二创选题   │
│  ③ 任务式广告：粘贴客户原始 Brief ── AI 结构化拆解 ── 单/多博主差异化商单选题  │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ 采纳进入统一选题池（1 个选题可规划 1~N 篇）
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                       【模块二：任务中心 Task Center】                       │
│  内容规划（Content Plan）：定形态（图文 / 口播脚本）、定大纲、定对标风格与关键词 │
│     ├── 路径 A：免任务直出（0 个任务）────────────────────────┐              │
│     └── 路径 B：配 1 个打包素材任务（严禁 1 篇拆多任务）        │              │
│           ↓ 企微推送 + 小程序极简卡片（`?` 折叠查看方向）       │              │
│        博主提交图文/语音素材 → 运营人工审核通过                 │              │
└────────────────────────────────────┬─────────────────────────┼─────────────┘
                                     │ 过审即刻定向生稿          │ 一键直生
                                     │（解除旧版单篇发布阻塞）    │
                                     ▼                         ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                      【模块三：笔记中心 Notes Center】                       │
│  全上下文定向生稿（选题 + 大纲 + 爆点公式 + 商单约束 + 人设记忆 + 本次素材）    │
│    • 图文成品（image_post）：20 字标题 / 封面与配图 / 正文 / 话题 / 1:1 预览  │
│    • 口播脚本（video_script）：黄金 3 秒 / 分镜口播 / 画面提示 / 配文与话题    │
│    • 商单红绿灯体检（卖点/必带词/禁词/DDL）→ 待客户审稿（只读 shareToken 外链） │
│    • 确认下发 → 小程序一键发帖 → 双通道核销发布                               │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │（二期）T+1 / T+3 / T+7 赞藏评自动回流
                                     ▼
                        反哺「从内向外」选题权重与爆款公式库

┌────────────────────────────────────────────────────────────────────────────┐
│                     【辅线：人设了解型任务 persona_discovery】               │
│  生产任务完成或空闲时温和露出 · 不要求每题出笔记 · 1 句语音/文字轻松作答         │
│       ↓ AI 自动质检（免占人工待审池）                                        │
│  提炼结构化记忆（人设标签/表达习惯/真实经历/商业偏好）→ 博主人设记忆库 memories │
│       └────────── 持续反哺选题二创、内容方案与最终笔记口吻 ──────────────────┘
└────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 实体基数硬约束

| 实体关系 | 严格基数 | 系统级保障逻辑 |
| :--- | :---: | :--- |
| `ContentTopic` → `DailyXhsPost`（选题 → 笔记/内容规划） | **`1 : N`** | 单个选题可衍生 1 篇或多篇笔记（如系列内容拆分、同个商单 Brief 派给多名博主或同博主多角度分发）。 |
| `DailyXhsPost` → `MicroTask`（单篇笔记 → 生产任务） | **`1 : 0..1`** | 后端硬断言拦截：同一 `plannedPostId` 最多只能绑定 **1 个**未作废的 `topic_production` 任务，绝不允许把 1 篇笔记拆成多个碎片任务。 |
| `MicroTask(persona_discovery)` → `CreatorProfile.memories`（人设了解题 → 记忆库） | **`N : M`** | 不绑定选题也不生成笔记；每次通过 AI 自动质检后可提炼 0~2 条结构化记忆写入博主档案。 |
| `AdCampaign`（商单批次）→ `ContentTopic`（商单选题） | **`1 : N`** | 一份客户原始 Brief 拆解后，可同时生成 1 条或多条面向不同博主的差异化商单选题，共享同一份 `adBrief` 约束与 DDL。 |

### 2.3 核心实体状态机

#### A. 选题状态机（`ContentTopic.status`）

```text
candidate（AI 候选待选）
   ├── [运营丢弃] ──▶ archived（已归档）
   └── [运营采纳 / 手动创建 / 商单创建] ──▶ selected（已选定 · 待规划）
                                                 │ [新增至少 1 篇内容规划/任务]
                                                 ▼
                                            in_progress（制作中）
                                                 │ [名下规划笔记全部 published 或归档]
                                                 ▼
                                            completed（已完成）
```

> 说明：被归档（`archived`）的选题支持重新恢复至 `selected`；商单选题创建后直接进入 `selected` 并默认标记 `isAd = true` 置顶展示。

#### B. 任务状态机（`MicroTask.status`，按 `taskKind` 分流）

- **`topic_production`（选题生产型任务，默认 `reviewRule.mode = 'manual'`）**：
  - `pending`（待博主提交） → `reviewing`（已交待人工审，未审前允许博主撤回回退至 `pending`）
  - `reviewing` → `approved`（审核通过，**同步触发绑定 `plannedPostId` 的定向生稿，将该笔记推进至 `pending_confirm`**）
  - `reviewing` → `rejected`（审核未通过，企微通知理由，博主修改重提回 `reviewing`）
  - `pending` → `skipped`（仅在运营取消/改为免任务直出时允许作废）
- **`persona_discovery`（人设了解型任务，默认 `reviewRule.mode = 'ai_auto'`）**：
  - `pending`（待回答） → `reviewing`（瞬时 AI 质检中，**不进入人工待审队列**）
  - `reviewing` → `approved`（质检有效，AI 提炼 1~2 条记忆写入 `creator.memories` 并发放轻积分）
  - `reviewing` → `rejected`（如纯乱打字/空白无意义回答，温和提示补充后再答）
  - `pending` → `skipped`（博主可随时跳过换一题，不扣分）

#### C. 笔记状态机（`DailyXhsPost.publishStatus`，兼容普通稿与商单稿）

- **普通选题笔记（`isAd = false`）**：
  - `planned`（已立项规划，等待关联任务过审或免任务直生；**不对博主小程序展示**）
  - → `pending_confirm`（草稿已生成，待运营审核确认/编辑/重写）
  - → `ready`（运营确认下发，博主小程序可见）
  - → `claimed`（博主已领取/复制素材）
  - → `monitored_published`（已通过 JustOneAPI 自动巡检或博主确认核销发布）
- **任务式广告商单笔记（`isAd = true`）**：
  - `planned` → `pending_confirm`
  - → **`client_reviewing`**（待客户审稿：已生成免登只读 `shareToken` 预览外链发品牌方确认）
  - → **`client_approved`**（客户已确认过稿；如客户提出修改，可退回 `pending_confirm` 局部重写后重新提审）
  - → `ready`（下发给博主发布）
  - → `claimed`
  - → `monitored_published`

> 兼容说明：`pending_confirm` 仍支持「撤回下发重改」（`ready` / `claimed` → `pending_confirm`），且旧版 `xhsPosts` 无 `publishStatus === 'planned'` 的存量数据 100% 平滑兼容。

---

## 三、三大核心业务模块详细设计

### 3.1 模块一：选题中心（Topic Center）

作为 Web 工作台全新的一级主 Tab（置于顶层导航第一位），顶部提供**「机构 / 博主」**筛选器。内部拆分为 **4 个视图**：**统一选题池** + **三大选题来源 Tab**。

#### 来源①：从内向外（回顾历史笔记 + 评论区找灵感）

- **采集链路（扩展 `server/services/justOneXhsService.mjs`）**：
  - 运营选择目标博主后点击**「一键同步内生灵感」**（二期升级为每周自动巡检）。
  - 第一步拉取博主近期公开笔记列表（复用并缓存已有笔记抓取能力，提取标题、类型、赞/藏/评、正文摘要）。
  - 第二步**成本控额策略**：按互动分（如 `likes + comments * 3 + collected * 1.5`）自动排序，**仅挑选 Top 3–5 篇高互动笔记调用评论接口抓取精选评论**（每篇取前 20–30 条高赞/有实质提问的评论），严防浪费 JustOneAPI 额度。
  - 第三步融合 ShowMe 平台内该博主的历史已发布笔记（避免重复挖出已写过的题目）与运营复盘备注 `opsFeedbackNotes`。
- **手动兜底入口**：提供「粘贴历史笔记 / 评论区文本」快捷框——当目标账号为隐私号、新号无数据或第三方接口限流时，运营粘贴截图 OCR/复制的评论即可无缝跑完 AI 挖题。
- **AI 候选选题卡产出规范**：
  - 每次生成 **3–5 张**候选选题卡（`sourceType: 'internal_review'`），每张强制携带**证据溯源**：
    - `sourceEvidence.originNoteTitle`（来源原笔记标题）与互动数据快照；
    - `sourceEvidence.quotes[]`（1–3 条真实粉丝评论原话引用，严禁 AI 编造评论）；
    - `angleType`（高赞续集 / 评论区高频追问 / 争议观点回应 / 痛点深挖）；
    - `suggestedTitleHook`（参考标题方向）、`whyThisWorks`（选题逻辑说明）。
  - 运营动作：**「采纳进选题池」** / **「采纳并立即规划内容」** / **「忽略归档」**。

#### 来源②：从外部寻找（关键词 + 多对标博主 → 爆点公式 → 人设二创）

- **博主级监控配置**（升级 `CreatorProfile`）：
  - 在账号管理与选题中心内嵌配置面板，支持为每位博主维护：
    - `monitorKeywords: string[]`（3–8 个赛道/痛点监控关键词，如不限定护肤，跨行业通用）；
    - `benchmarkAccounts: BenchmarkAccountItem[]`（支持添加**多个**小红书对标博主：昵称、小红书号/主页链接、`xhsUserId`、风格备注；兼容旧版单个 `defaultBenchmarkBlogger` 自动迁移）。
  - 另保留**「临时粘贴 1 条爆款链接」**快捷入口，随时将运营刷到的单篇爆款拉入外部爆款灵感池。
- **分析与二创三步流水线**：
  1. **拉取与缓存入池**：调用 JustOneAPI 拉取 `monitorKeywords` 下的近期高赞笔记 + `benchmarkAccounts` 近期高互动笔记，过滤低互动水帖，按 `(creatorId, sourceNoteId)` 去重并写入 `externalViralPool`（设置默认缓存 TTL，避免短期重复点击重复计费）。
  2. **AI 爆点公式拆解**：对筛选出的爆款进行聚类分析，提炼结构化**爆点公式（`viralFormula`）**：
     - 情绪钩子（反差/避雷/共情/揭秘/对比等）；
     - 标题句式模板；
     - 内容推进结构（开头 3 行 → 主体信息密度 → 结尾互动口子）；
     - 引发高收藏/高评论的核心触发点。
  3. **结合人设防抄袭二创**：结合该博主的**职业/赛道、人设记忆库 `memories`、拍摄底线（露脸/出声/工作场景）**，将爆点公式迁移改写为 **3–5 个贴合她本人的专属新选题**（`sourceType: 'external_viral'`），禁止照搬原句或原案例；每张卡附带「原爆款参考信息 + 提炼的爆点公式 + 本次二创差异点说明」。

#### 来源③：任务式广告（客户商单 Brief 拆解 & 多博主分发）

- **原始 Brief 智能拆解**：
  - 运营/媒介新建商单批次（`AdCampaign`），直接粘贴客户在微信发来的整段需求文字（也支持语音口述转写），AI 自动拆解为结构化 `adBrief`：
    - `brandName`（品牌/客户名）、`productName`（推广产品/服务）；
    - `sellingPoints: string[]`（核心卖点，最多 5 条）；
    - `mustIncludeKeywords: string[]`（必带词/话题标签）；
    - `forbiddenWords: string[]`（客户禁词、竞品名及敏感表述）；
    - `adTone`（软广种草 / 真实测评 / 科普植入 / 硬广直推）；
    - `draftDeadline`（交稿 DDL）、`publishDeadline`（发布 DDL）。
  - 拆解后允许运营在表单里人工核对与补全修正。
- **单博主 & 一单派多博主（防撞车差异化）**：
  - **单博主模式**：勾选 1 位博主，直接生成 1 条置顶加急商单选题（`sourceType: 'ad_task'`，`isAd: true`）。
  - **批量多博主模式**：勾选多位博主（同一 `orgId` 下），AI 自动依据每位博主的赛道定位、历史语气与 `memories`，**分别为每人生成互不撞车的差异化商单切口**（例如博主 A 走避坑实测对比、博主 B 走日常场景植入、博主 C 走清单盘点），共用同一 `adCampaignId` 与 `adBrief`，创建后全部置顶并按 DDL 紧急度排序。

#### 统一选题池视图
- 支持按**状态**（全部 / 待选 / 已选定 / 制作中 / 已完成 / 已归档）、**来源**（内生 / 外部爆款 / 广告商单）、**优先级**（商单置顶、DDL 倒计时标签）、**博主**筛选；
- 每张选题卡展示：来源标签、标题、证据/爆点公式/商单 DDL 摘要、已规划笔记数（如 `已规划 2 篇 · 1 篇待发布`），以及主操作 **`去规划内容 →`**。

---

### 3.2 模块二：任务中心（Task Center）

在原 [TaskOpsStudio.tsx](file:///Users/kun/antigravity/showme/src/components/TaskOpsStudio.tsx) 的双子页基础上升级为：**`内容规划与派发`** | **`素材审核 (N 待审)`**。

#### 1. 内容规划与任务派发（围绕选题，严格 `1 选题 → 1~N 篇笔记`、`1 篇笔记 → 0~1 任务`）

- 运营在选题中心点击 **`去规划内容`**，或在任务中心选择某条 `selected` / `in_progress` 选题，进入规划抽屉/面板，可连续添加 **1 篇或多篇内容规划**：
  - AI 依据「选题 + 爆点公式/粉丝原话证据 + 商单 Brief 约束 + 博主人设记忆」一键起草内容方案：
    - **内容形态**：`image_post`（图文成品，默认）或 `video_script`（口播/视频脚本）；
    - **切入角度与内容大纲**：标题方向、核心要点（3–4 条）或口播结构骨架、封面大字方向；
    - **对标风格与目标关键词**：继承博主默认对标与关键词（商单自动并入 `mustIncludeKeywords`）。
  - **关键二选一：是否需要博主做素材任务**
    - **路径 A · 免任务直出（`0 任务`）**：适合纯观点总结、清单盘点或复用历史素材。确认后系统直接创建 `DailyXhsPost` 并跳过任务阶段，可选「立即调用 AI 生成草稿并跳转到笔记中心」。
    - **路径 B · 生成 1 个打包素材任务（`1 任务`）**：AI 自动生成**单条完整打包的采集任务**（写清一次需拍几张什么场景图 + 语音/文字要回答哪 1–2 个问题；如为 `video_script` 则重点收集口语观点与 1–2 个真实场景图），**硬约束严格遵循博主拍摄底线**（`canShowFace` / `canRecordVoice` / `canShootWorkplace`）。支持沿用原有能力补充最多 3 张参考示例图与示例文案，以及口语语音润色（`ai-polish-brief`）。
- **硬防呆校验**：若某篇 `plannedPost` 已关联 1 个未作废的 `topic_production` 任务，界面禁用「继续拆分子任务」并提示「每篇笔记最多对应 1 个素材任务；如需调整要求请编辑原任务」，后端接口同步返回 `409 Conflict`。
- **兼容保留**：保留「临时口述快速派单」快捷入口，内部自动补建一条轻量 `sourceType: 'manual'` 选题并绑定 1 篇笔记规划与 1 个任务，保证数据模型完全一致且不破坏既有操作习惯。

#### 2. 审核分流与过审秒生稿联动

- **生产任务（`topic_production`）**：
  - 全部进入 Web 与小程序审核台的**「待审核」队列**（商单任务置顶并显示 DDL 倒计时标签，按 `商单加急 > FIFO 先交先审` 排序）。
  - 审核卡片可折叠查看「选题与内容方案上下文」及「派发示例」，右侧核验博主提交的原图与语音/文字。
  - **点击「审核通过」瞬间**：服务端将该任务置为 `approved`，同时**立即解除单篇阻塞锁**，定向调用 AI 生成该任务所绑定 `plannedPostId` 的完整笔记草稿（状态从 `planned` → `pending_confirm`），并向运营端返回直达笔记草稿的跳板条（`已生成草稿，去笔记中心确认 →`）。
  - 审核开关预留：保留单博主/单任务的 `reviewRule.mode` 字段，后期成熟后可按博主放开 AI 自动初审。
- **人设了解任务（`persona_discovery`）**：
  - **绝不进入人工待审队列**，避免稀释运营精力。
  - 博主提交后，服务端异步/即时调用 AI 质检：
    - 若有效：提炼 1–2 条简洁、可复用的结构化记忆（分类复用 `AgentMemoryItem.category`：`'人设标签' | '表达习惯' | '真实经历' | '商业偏好'`），标注 `source: 'persona_discovery'` 追加写入 `creator.memories`，自动标记任务 `approved` 并发放轻积分（如 `+15`）。
    - 若明显敷衍（如乱敲字母、纯表情、少于 6 字无效句）：标记 `rejected` 并给出一句友好提示引导补充。
  - 运营可在「账号管理 → 博主档案 → 人设记忆库」随时审阅、编辑、删除或手动新增记忆；所有后续选题二创、任务生成与笔记成稿都会自动注入这些最新记忆。

---

### 3.3 模块三：笔记中心（Notes Center）

在现有 [XhsDraftPanel.tsx](file:///Users/kun/antigravity/showme/src/components/ops/XhsDraftPanel.tsx) 基础上全面升级，承接**定向生稿 → 双形态编辑 → 商单质检 → 客户审稿 → 下发核销**全闭环。

#### 1. 全上下文定向生稿 Prompt 组装
生成单篇笔记时，上下文严格按以下 7 层注入：
1. **博主人设与记忆库**：身份定位、语气偏好、近期从人设了解题沉淀的 `memories`（仅取高质量有效记忆）；
2. **选题与灵感证据**：`topic.title`、内生粉丝评论原话 / 外部爆点公式（仅学结构，禁抄原句）；
3. **内容方案**：形态（`image_post` / `video_script`）、大纲要点、对标风格参考；
4. **商单硬约束（如 `isAd = true`）**：品牌名、核心卖点、必带词/话题、客户禁词与推广语气；
5. **本次任务回传素材**：博主实拍原图列表（保留原图优先，避免过度模板化）+ 语音转写/文字原话；
6. **目标关键词与平台红线**：`targetKeywords`、20 字标题限制、小红书高危导流/违禁词清单；
7. **跨赛道隔离防护**：严格校验 `isSkincareContext`，非护肤赛道绝不注入护肤话术、标签或模板。

#### 2. 双形态产物规范
- **图文笔记（`image_post`）**：
  - 标题（硬卡控 ≤ 20 字 + 备选标题）、封面大字、1–4 张配图排版（支持排序、增删、原图优先与封面卡重绘）、正文、标签、1:1 小红书手机仿真预览。
- **口播/视频脚本（`video_script`）**：
  - 标题（≤ 20 字）、封面大字、**结构化分镜口播脚本**：
    - `hook3s`（黄金 3 秒开场钩子 + 画面/动作提示）；
    - `segments[]`（主体 2–4 段：预计时长 / 逐字口语词 / 推荐镜头与字幕花字提示）；
    - `endingCta`（结尾互动引导）；
  - 视频发布配文与话题标签；
  - 1:1 预览区域支持切换「脚本提词器视图 / 小红书发布封面与配文视图」。
- **AI 局部重写**：运营在编辑页输入 1 句修改意见（如「开头再直接点、删掉推销腔、把卖点 2 融进第 2 段」），可只重写标题/正文/脚本对应模块，保留已选配图与其它已定稿内容。

#### 3. 商单专属红绿灯自动体检
凡关联 `adBrief` 的笔记，编辑页顶部常驻实时校验面板（前端即时预检 + 提交/提审前后端复核）：

| 体检维度 | 绿灯条件 | 红灯/黄灯提示 |
| :--- | :--- | :--- |
| **必带关键词 / 话题** | 标题/正文/标签全部命中 `mustIncludeKeywords` | 逐词标红缺失项，支持一键补入标签或让 AI 重写融入 |
| **核心卖点覆盖** | AI/规则检测核心卖点 `sellingPoints` 已自然体现 | 列出疑似遗漏卖点，方便人工确认或局部重写 |
| **客户禁词 & 平台违禁词** | 0 命中 `adBrief.forbiddenWords` 与小红书高危词库 | 高亮定位到具体词句，**存在高危客户禁词时拦截「提审客户 / 下发博主」** |
| **标题字数与 DDL** | 标题 ≤ 20 字，且距交稿/发布 DDL 充裕 | 超 20 字硬拦；临近 DDL（≤ 24h）橙标警告，超期红标置顶 |

#### 4. 轻量「客户审稿」与免登只读预览外链
- 商单稿在编辑确认后，主按钮为 **`生成客户审稿链接并标记待审`**（将状态置为 `client_reviewing`）。
- 服务端签发高熵随机 `clientShareToken`（如 24 字节 base64url），生成只读外链 URL（支持一键复制文案直接贴微信发品牌方/饶旭，也支持设置过期时间及一键**「作废旧链并重签」**）。
- 品牌方打开外链（无需登录）：看到极简干净的 **1:1 小红书成稿效果预览 / 口播脚本提词视图**，**严格脱敏**——不展示任务记录、博主内部备注、审核意见、API 信息及任何后台按钮。
- 品牌方在微信口头/文字确认后，运营点击 **`客户已确认过稿`**（进入 `client_approved`）或直接 **`客户已确认并下发给博主`**（进入 `ready`，同步企微提醒博主发布）；若客户要求修改，点击 **`退回修改`** 回到 `pending_confirm` 留存客户反馈后重写。

---

## 四、微信小程序端 MCN 专项体验升级

> **生效范围**：当博主所属机构 `orgType === 'mcn'`（如杭州亚优文化）时自动启用以下专项体验；老 `enterprise_kos` 机构保持既有体验平滑兼容。

### 4.1 「今日任务」页面（`miniprogram/pages/today/`）

1. **彻底关闭旧版 32 题内容凑数库**：后端 `ensureDailyMicroTasks` 对 `mcn` 机构博主不再生成 `MICRO_TASK_BLUEPRINTS` 随机内容凑数题。
2. **任务队列排序优先级**：
   `被审核打回待修改 (rejected)` ＞ `商单生产任务 (isAd, 按 DDL 升序)` ＞ `普通选题生产任务` ＞ `人设了解型任务 (persona_discovery)`。
3. **默认极简卡片 + `?` 渐进式披露（核心体验）**：
   - 卡片默认只呈现最清爽的内容：**任务动作指令**（如「拍 2 张产品自然光图，语音说 1 句真实肤感」）、轻量标签（如有「商单 · 明天 18:00 交」）、可选折叠的参考示例图/文案、以及极简上传与提交区。
   - **绝不默认铺开大段选题分析或策划文字**，避免压迫感与信息噪音。
   - 卡片右上角设置低调的 **`?`（创作方向）图标按钮（外层触控热区 ≥ `88rpx`）**，默认收起；**仅当博主感兴趣主动点击时**，才原地展开半透明/浅灰底槽说明卡，展示 `briefContextForCreator`（「本期选题主题 + 想表达的内容方向 +（如商单：1 句必带核心要点）」）。
   - **安全隔离不变**：后台审核标准 `reviewRule`、内部备注 `internalNote`、爆款来源链接与完整客户原始 Brief 仍由 `sanitizeMicroTaskForCreator` 彻底剔除。
4. **「人设了解型任务」温和露出与题库设计**：
   - 当日所有生产任务已提交（或当日暂无派单）时，页面下方温和出现**「帮专属 AI 更懂你（可选 · 不强制发帖）」**轻卡片，并明确告知博主「随便聊聊就行，不用发小红书，AI 越懂你以后写的稿越像你」。
   - **新建人设了解题库（24+ 题，按未回答维度轮询不重复）**，覆盖 6 大维度：
     - **真实经历与转折**（如入行契机、踩过最大的一次坑、最成就的一件事）；
     - **态度与雷区**（如最讨厌的营销话术、绝对不接/不推的产品类型、常被误解的观点）；
     - **表达习惯与口头禅**（如平时安利朋友怎么开口、喜欢毒舌还是温和路线）；
     - **日常高频场景与物件**（如每天包里必带什么、最常待的环境角落）；
     - **粉丝画像与高频私信**（如大家平时找你问得最多的 2 个问题）；
     - **商业偏好与合作底线**（如更想深耕哪类内容方向、个人品牌想给人的第一印象）。
   - 作答方式以**极简 1 句语音/打字**为主（遵循 `canRecordVoice` 底线），无须强绑图片。

### 4.2 「今日笔记」页面（`miniprogram/pages/xhs/`）

- 复用现有多篇切换条，支持博主同时查看多篇已下发（`ready`/`claimed`）笔记，**商单笔记置顶并显示商单角标与发布 DDL**。
- 新增 `video_script` 口播脚本卡片：清晰展示「黄金 3 秒 + 分段口播词 + 画面提示 + 发布配文与话题」，提供 **`一键存封面图`**、**`一键复制完整口播脚本`**、**`一键复制标题与配文话题`** 极简动作。
- 保留双通道发布核销闭环（一键标记已发 + 贴小红书链接加积分 / 后台主页自动巡检核销）。

### 4.3 小程序 UI/UX 强制工程红线

后续进入代码实施阶段时，必须严格遵守既有微信小程序规范：
- 严格遵循 `miniprogram/DESIGN.md` 与 `miniprogram/styles/tokens.wxss`（`#F7F8FA` 基底、`#FFFFFF` 无边框卡片、`#F2F4F7` 内嵌底槽、唯一品牌强调色、`24 / 32 / 48 rpx` 间距阶梯与 `8 / 16 rpx` 微距）；
- 自定义导航栏与微信胶囊严格垂直居中对齐并预留右侧避让宽度；
- 滚动容器底部及吸底操作栏预留 `constant(safe-area-inset-bottom)` / `env(safe-area-inset-bottom)`；
- 所有按钮与 `?` 折叠图标外层热区 **`>= 88rpx`**；
- 按单页隔离顺序依次重构 `today` 与 `xhs`，每页完成必须运行 `audit-miniprogram.mjs` 至 **`0 errors`**。

---

## 五、机构分层兼容、RBAC 权限隔离与 Web 工作台重构

### 5.1 机构类型分层兼容（`orgType`）

在 `Organization` 实体新增 `orgType: 'mcn' | 'enterprise_kos'` 与轻量功能开关 `mcnFeatures`：

| 维度 | `enterprise_kos`（存量企业 KOS 机构） | `mcn`（杭州亚优文化等 MCN 机构） |
| :--- | :--- | :--- |
| **存量默认迁移** | 所有历史机构自动归为 `enterprise_kos`，零破坏 | 新建「杭州亚优文化传播有限公司」设为 `mcn` |
| **32 题内容兜底库** | 保持原有规则 | **彻底关闭**，改用「人设了解型任务库」 |
| **过审生稿阻塞** | 保持素材弹药库“不发不新造”策略（可选后续升级） | **解除单篇阻塞**，过审即刻定向生稿 |
| **小程序 `?` 方向披露** | 按需开关 | **默认开启** |
| **商单客户审稿流** | 按需开关 | **默认开启** |
| **`org_manager` 双视角** | 默认只读主理人看板 | **支持开启「主理人总览 ↔ 运营工作台」双视角切换** |

### 5.2 Web 主导航重构（`TaskOpsStudio.tsx`）

按真实内容生产流排列（保持无编号清爽视觉，用竖线分隔高频生产区与配置区）：

- **高频生产区**：**`选题中心`** → **`任务中心`**（`内容规划与派发` | `素材审核 (N)`）→ **`笔记中心`** → **`今日跟进`**
- **配置与管理区**（`|` 分隔）：**`规划与矩阵`** | **`账号管理`**（新增：监控关键词、多对标博主、AI 人设记忆库查看/编辑）

> 若用户当前浏览的是纯 `enterprise_kos` 机构且未开启新流程，亦可在顶部优雅隐藏或折叠商单相关筛选项，避免干扰传统客户。

### 5.3 杭州亚优双视角协同与 RBAC 安全红线

| 角色 / 账号类型 | 可见入口与操作权限 | 严格禁止访问 |
| :--- | :--- | :--- |
| **`super_admin`（ShowMe 超管）** | 全平台所有机构、系统设置、LLM/JustOneAPI/企微密钥、全局 SOP | — |
| **ShowMe `operator`（平台运营）** | 按 `allowedOrgIds` 协同操盘亚优「选题 → 任务 → 笔记 → 跟进 → 账号」 | 系统密钥、其他未授权机构、全局超管设置 |
| **亚优 `org_manager`（饶旭 · 启用 `canOperateWorkspace: true`）** | 顶部一键切换 **「老板总览看板」↔「亚优运营工作台」**；仅限杭州亚优 `orgId` 范围内全部选题、任务、笔记、商单、博主及记忆库操作 | 其他任何机构数据、平台全局 LLM/JustOneAPI/企微密钥、平台底层 SOP 知识库、超管账号管理 |
| **亚优媒介/执行运营（`operator` + `allowedOrgIds: [yayouOrgId]`）** | 直达「亚优运营工作台」，完整使用选题中心、任务中心、笔记中心、今日跟进及亚优博主管理 | 同上，且不可删除机构或修改机构合同结算配置 |

---

## 六、基于 `v3.0.1` 代码基线的技术架构与数据模型增量设计

### 6.1 存储升级与数据结构增量（`SCHEMA_VERSION 14 → 15`）

在 `server/store.mjs` 中将 `SCHEMA_VERSION` 从 `14` 升级为 `15`，所有旧字段保持兼容读取、启动自动无损迁移。核心增量如下：

#### 新增集合（3 个）

1. **`db.contentTopics: ContentTopic[]`**
   - `id`, `orgId`, `creatorId`, `sourceType` (`'internal_review' | 'external_viral' | 'ad_task' | 'manual'`), `status` (`'candidate' | 'selected' | 'in_progress' | 'completed' | 'archived'`)
   - `title`, `summary`, `angleType`, `priority` (`'normal' | 'urgent'`), `isAd`, `adCampaignId?`, `adBrief?`
   - `sourceEvidence?`（内生原笔记 ID/标题/互动快照/真实评论原话数组）
   - `viralRef?`（外部爆款来源 noteId/链接/标题/点赞/提取的 `viralFormula` / 二创差异点说明）
   - `createdBy`, `createdAt`, `updatedAt`

2. **`db.adCampaigns: AdCampaign[]`**（商单批次，支撑一单派多博主）
   - `id`, `orgId`, `brandName`, `productName`, `rawBriefText`
   - `adBrief`: `{ sellingPoints: string[], mustIncludeKeywords: string[], forbiddenWords: string[], adTone: string, draftDeadline?: string, publishDeadline?: string }`
   - `assignedCreatorIds: string[]`, `topicIds: string[]`, `status`, `createdBy`, `createdAt`, `updatedAt`

3. **`db.externalViralPool: ExternalViralItem[]`**（外部爆款抓取缓存池，去重省额度）
   - `id`, `orgId`, `creatorId`, `sourceKind` (`'keyword' | 'benchmark_account' | 'manual_url'`), `sourceQuery`（关键词或对标账号 ID）
   - `xhsNoteId`, `noteUrl`, `authorNickname`, `title`, `descSnippet`, `coverUrl`, `noteType` (`'normal' | 'video'`), `metrics` (`likes`, `collected`, `comments`)
   - `viralFormula?`（AI 拆解结果缓存）, `fetchedAt`, `expiresAt`

#### 存量集合增量字段

- **`Organization`**（`server/store.mjs` & `src/types.ts`）：
  - `orgType?: 'mcn' | 'enterprise_kos'`（默认 `'enterprise_kos'`）
  - `mcnFeatures?: { disableLegacyFiller: boolean; allowDualRolePortal: boolean; instantDraftOnApprove: boolean; enableClientReview: boolean; showBriefHintToggle: boolean }`
- **`CreatorProfile`**：
  - `monitorKeywords?: string[]`（监控关键词列表，3–8 个）
  - `benchmarkAccounts?: Array<{ id: string; nickname: string; rawInput: string; xhsUserId?: string; styleNote?: string; lastSyncedAt?: string }>`（多对标博主配置；迁移时如存在 `defaultBenchmarkBlogger` 自动保留兼容）
  - `memories` 沿用既有 `AgentMemoryItem[]`，扩展可选 `originTaskId?: string` 便于溯源。
- **`MicroTask`**：
  - `taskKind?: 'topic_production' | 'persona_discovery'`（存量默认视为 `'topic_production'`）
  - `topicId?: string | null`
  - `plannedPostId?: string | null`（**后端强校验同一 `plannedPostId` 最多绑定 1 个未作废 `topic_production` 任务**）
  - `isAd?: boolean`, `deadlineAt?: string`
  - `briefContextForCreator?: { topicTitle: string; contentDirection: string; keyReminder?: string }`（**仅透传给小程序 `?` 折叠面板，绝不包含 `reviewRule` 与完整客户 Brief**）
  - `personaDimension?: string`（仅 `persona_discovery` 使用，防重复抽题）
- **`DailyXhsPost`**：
  - `topicId?: string | null`, `sourceTaskId?: string | null`（保留兼容 `sourceTaskIds`）
  - `contentFormat?: 'image_post' | 'video_script'`（默认 `'image_post'`）
  - `contentPlan?: { angle: string; outlinePoints: string[]; coverDirection?: string; targetStyleBlogger?: string; targetKeywords?: string[] }`
  - `videoScript?: { hook3s: string; segments: Array<{ durationSec?: number; spokenText: string; visualTip: string }>; endingCta: string }`
  - `isAd?: boolean`, `adCampaignId?: string`, `adBriefSnapshot?: AdBrief`
  - `adComplianceCheck?: { passed: boolean; checkedAt: string; missingKeywords: string[]; missingSellingPoints: string[]; hitForbiddenWords: string[]; hitPlatformRiskWords: string[] }`
  - `publishStatus` 扩展支持 `'planned' | 'client_reviewing' | 'client_approved'`
  - `clientReview?: { shareToken: string; tokenCreatedAt: string; expiresAt?: string; status: 'pending' | 'approved' | 'revision_requested'; note?: string; confirmedAt?: string; confirmedBy?: string }`

### 6.2 后端新增与改造服务清单

| 模块文件 | 动作 | 核心职责 |
| :--- | :---: | :--- |
| `server/services/justOneXhsService.mjs` | 扩展 | 新增 `fetchNoteComments`（Top 高互动笔记精选评论）、`searchHotNotesByKeyword`（关键词搜爆款）、`fetchBenchmarkAccountTopNotes`（多对标高赞拉取）与 `fetchSingleNoteByUrl`（单条爆款链接抓取），内置内存/DB TTL 缓存、超时与优雅降级。 |
| `server/services/topicEngine.mjs` | **新增** | 承接三大选题引擎：① 内生笔记+评论证据挖题（含手动粘贴兜底）；② 外部爆款聚类拆解爆点公式 + 结合人设记忆防抄袭二创；③ 客户原始 Brief 拆解与单/多博主差异化切口生成；含跨垂类防护肤污染校验。 |
| `server/services/personaDiscoveryService.mjs` | **新增** | 维护 24+ 道不重复「人设了解型任务」题库；承接 `persona_discovery` 提交后的 AI 自动质检与结构化记忆提炼写入 `creator.memories`。 |
| `server/microTaskEngine.mjs` | 改造 | 对 `orgType === 'mcn'` 关闭 `DAILY_MICRO_TASK_FLOOR = 32` 填充；强化 `1 plannedPostId ≤ 1 topic_production task` 硬断言；审核通过即刻定向生稿（解除单篇阻塞锁，加 `withKeyLock` 幂等保护）；支持 `video_script` 生成与 AI 局部重写；`sanitizeMicroTaskForCreator` 仅放行脱敏的 `briefContextForCreator`；补充商单红绿灯校验函数。 |
| `server/routes/adminRoutes.mjs` | 扩展 | 新增选题中心 CRUD 与三大来源生成 API、内容规划与免任务直生 API、商单客户审稿链接签发/重签/状态流转 API、博主 `monitorKeywords` / `benchmarkAccounts` / `memories` 编辑 API；扩展 RBAC 校验允许启用 `canOperateWorkspace` 的 `mcn` `org_manager` 访问本机构工作台 API。 |
| `server/routes/mpRoutes.mjs` | 扩展 | 调整任务列表排序（打回 > 商单 DDL > 普通 > 人设了解）；分流 `persona_discovery` 自动 AI 质检；屏蔽 `planned` 状态笔记；支持返回 `video_script` 与商单 DDL 角标。 |
| `server/routes/publicRoutes.mjs`（或挂载于 `server/index.mjs`） | **新增** | `GET /api/public/post-preview/:shareToken`：免登只读客户审稿预览接口，校验 token 有效性/过期时间，仅返回脱敏后的 1:1 小红书成稿/脚本展示数据。 |

### 6.3 前端改造文件映射

- **Web 运营端（`src/`）**：
  - **新增** `src/components/ops/TopicCenterPanel.tsx`（统一选题池 + 内生/外部/广告三来源工作区）；
  - **新增** `src/components/ClientPostPreviewPage.tsx`（免登只读 1:1 小红书/口播脚本客户审稿预览页）；
  - **改造** `src/components/TaskOpsStudio.tsx`（新导航 `选题中心 → 任务中心 → 笔记中心 → 今日跟进 | 规划与矩阵 · 账号管理`，支持从 `org_manager` 双视角切入）；
  - **改造** `src/components/OrgManagerPortal.tsx`（杭州亚优 `mcn` 机构主理人增加「切换至运营工作台」按钮与待交付商单汇总卡片）；
  - **改造** `src/components/ops/TaskDispatchPanel.tsx`（升级为「内容规划与派发」：按选题规划 1~N 篇、图文/口播切换、0 任务直出或 1 个打包任务、保留临时口述快速派单）；
  - **改造** `src/components/ops/ReviewCenterPanel.tsx`（商单置顶与 DDL 标、折叠查看选题方向、过审后一键直达已生成的绑定笔记草稿、彻底隔离人设了解题）；
  - **改造** `src/components/ops/XhsDraftPanel.tsx`（`video_script` 分镜编辑与预览、AI 局部重写、商单红绿灯体检栏、客户审稿链接签发与状态流转）；
  - **改造** `src/components/ops/AccountManagementPanel.tsx`（配置监控关键词、多对标博主列表，以及查看/编辑/删除 AI 沉淀的博主人设记忆库）。
- **微信小程序端（`miniprogram/`）**：
  - **改造** `miniprogram/pages/today/`（极简卡片 + `?` 折叠方向、商单 DDL 标、人设了解题轻卡片与跳过/语音作答）；
  - **改造** `miniprogram/pages/xhs/`（商单置顶与 DDL 标、`video_script` 脚本展示与一键复制）。

### 6.4 关键工程风控与防坑清单

1. **JustOneAPI 额度与故障降级**：精选评论仅抓 Top 3–5 篇高互动笔记；外部爆款按 `externalViralPool` 缓存（默认 12–24 小时）；所有外部抓取均提供手动粘贴文本/链接兜底，接口超时或限额绝不阻塞主流程。
2. **「1 笔记 ≤ 1 任务」后端硬断言**：在创建/绑定生产任务时加 `withKeyLock(plannedPostId)` 事务锁，发现已存在 `status !== 'skipped'` 的绑定任务直接返回 `409`。
3. **解除单篇锁后的并发幂等**：过审即刻定向生稿使用 `withKeyLock(taskId)` + 状态检查，防止连点「审核通过」重复调用 LLM 生成两篇草稿。
4. **跨垂类防护肤串台**：`topicEngine.mjs`、`personaDiscoveryService.mjs` 与生稿 Prompt 必须复用并严格执行 `isSkincareContext(creator, org)` 判断，非护肤博主绝不出现护肤话术、肤质模板或行业错配词。
5. **免登外链安全与脱敏**：`clientShareToken` 使用 `crypto.randomBytes(18).toString('base64url')` 随机生成，支持随时作废重签与过期控制，接口仅返回标题/封面/配图/正文/脚本/标签/昵称占位，严禁泄露 `creatorId`、手机号、任务素材过程、内部审核记录与 `adBrief` 原始微信截图文字。
6. **权限越界防回归**：`org_manager`（含开启 `canOperateWorkspace` 的亚优账号）及限定 `allowedOrgIds` 的运营账号，在**所有新增 API** 上均须严格校验资源所属 `orgId`，跨机构访问一律返回 `403`。

---

## 七、一、二期详细落地路线图与验收标准

### 7.1 第一期（MVP 完整闭环 — 杭州亚优真实博主上线跑单）

目标是让饶旭及亚优运营/媒介团队能够带着真实签约博主完整跑通「找选题 → 规划内容/派任务 → 博主极简交素材 → 审核秒生稿 → 商单质检与客户审稿 → 下发发帖核销」。

| 里程碑 | 核心交付内容 | 可量化验收标准 |
| :---: | :--- | :--- |
| **M1 · 数据层与机构隔离底座** | `SCHEMA_VERSION 14 → 15` 迁移；新增 `contentTopics`、`adCampaigns`、`externalViralPool`；扩展 `Organization.orgType`、`CreatorProfile` 监控字段与 RBAC（`canOperateWorkspace`）。 | 存量 `db.json` 启动自动无损升级；新建「杭州亚优文化（`mcn`）」后，跨机构越权测试 100% 返回 `403`；老企业 KOS 机构既有回归测试全绿。 |
| **M2 · 选题中心全链路（后端 + Web）** | 扩展 `justOneXhsService`（精选评论/关键词/多对标/单链）+ 缓存；新建 `topicEngine.mjs`；交付 `TopicCenterPanel.tsx`（统一选题池 + 三大来源 Tab + 手动兜底 + 一单多博主差异化拆解）。 | 三大来源均可在无 Token/接口超时情况下优雅降级走手动兜底；内生选题必带真实原评论引用；同一广告 Brief 派给 3 名博主能生成 3 个不同切口的置顶商单选题且 DDL 准确。 |
| **M3 · 任务中心重构与人设了解辅线** | `TaskDispatchPanel.tsx` 升级为内容规划与派发（1 选题多篇、0/1 任务强校验）；`personaDiscoveryService.mjs` 24+ 题库与 AI 自动提炼记忆入库；`ReviewCenterPanel.tsx` 审核分流与过审秒生稿联动。 | 向同一 `plannedPostId` 二次创建生产任务被后端 `409` 拦截；`persona_discovery` 提交后不进人工待审池并成功写入 `creator.memories`；生产任务过审 1 次即生成 1 篇绑定笔记草稿（并发连点不重造）。 |
| **M4 · 笔记中心升级与客户审稿外链** | `XhsDraftPanel.tsx` 支持 `video_script` 分镜编辑、AI 局部重写、商单红绿灯自动体检；新增免登只读 `ClientPostPreviewPage.tsx` 与 `/api/public/post-preview/:token`（含作废重签）。 | 含客户禁词的商单稿无法进入客户提审/下发；免登外链打开即展示 1:1 预览且响应体不含任何后台敏感字段；作废重签后旧链接立刻返回 `404/410`。 |
| **M5 · 微信小程序专项体验升级** | 按单页隔离改造 `today`（关 32 题、商单置顶、`?` 折叠方向、人设了解题轻卡片）与 `xhs`（多稿并发、商单 DDL、口播脚本一键复制）。 | `mcn` 博主当天无生产任务时不再出现旧 32 题内容凑数题；默认视图隐藏选题方向、点击 `?` 平滑展开且不透传 `reviewRule`；两页通过 `audit-miniprogram.mjs` 至 **`0 errors`**。 |
| **M6 · 亚优双视角联调与上线验收** | 饶旭 `OrgManagerPortal` ↔ `TaskOpsStudio` 一键切换；`AccountManagementPanel` 监控关键词/多对标/记忆库管理；编写全链路端到端测试（`tests/mcn-pipeline-v310.test.mjs`）。 | 完成「亚优内部跑单演练」全链路 0 阻断 Bug：内生/外部/商单 3 条路径各跑通至少 1 篇图文与 1 篇口播脚本；全套既有 + 新增 `node --test` 回归测试全绿。 |

---

### 7.2 第二期（自动化巡检与提效经营闭环）

在一期真实博主稳定跑单、沉淀真实发布样本后启动，重点把“人工点按钮提效”升级为“系统自动运转 + 量化证明提效价值”。

#### 1. 每周定时自动化雷达
- **内生选题定时同步**：每周固定时间（支持按机构配置，如周一早 08:00）自动为活跃 `mcn` 博主拉取新增公开笔记与 Top 高互动精选评论，自动生成「本周内生推荐选题」推送到选题池待审并企微提醒运营。
- **外部爆款定期刷新**：按博主配置的 `monitorKeywords` 与 `benchmarkAccounts` 定期抓取近 7 天新爆款，自动去重、提取新爆点公式并结合最新 `memories` 产出「本周可跟爆款二创选题」，控制每人每周 API 调用预算上限。

#### 2. 发帖后数据自动回流与权重反哺
- **分阶回拉机制**：笔记核销进入 `monitored_published` 后，系统在 **`T+1`、`T+3`、`T+7`** 三个时间节点自动通过 JustOneAPI 回拉该篇笔记的真实点赞、收藏、评论数（并记录快照趋势）。
- **反向闭环进化**：
  - 将高赞/高藏笔记自动打标为「本博主高表现范本」，反哺「从内向外」选题推荐权重与爆款公式库；
  - 将某类二创公式或内容形态（图文 vs 口播脚本）在真实数据上的平均互动表现沉淀为博主级偏好，辅助后续内容规划阶段 AI 给出更准的建议；
  - 对发后出现异常高评论的新笔记，自动优先纳入下一轮内生评论挖题队列。

#### 3. 饶旭 MCN 老板提效经营大盘
升级 `OrgManagerPortal.tsx` 的总览视图，面向饶旭直观回答一个核心问题——**「把博主放到 ShowMe 上之后，更新效率到底提升了多少？」**

| 核心指标模块 | 指标定义与展示方式 | 业务价值 |
| :--- | :--- | :--- |
| **更新频次提效对比** | 接入前历史基线周均发帖数（来自首次老号抓取） vs 接入后周/月均更新数（分博主 + 机构汇总曲线） | 用客观对比数据直接验证平台核心承诺 |
| **流水线交付耗时** | 从「选题选定 → 任务派发 → 素材过审 → 草稿确认 → 正式发布」各环节平均耗时与卡点分布 | 帮饶旭定位提效瓶颈（是运营规划慢、博主交素材慢，还是客户审稿慢） |
| **商单按期履约率** | 本月商单总数、按 DDL 准时交稿/发布率、逾期预警名单、客户一次过稿率 | 直接守护 MCN 机构商单现金流与品牌方口碑 |
| **内容效果与爆文率** | 已发笔记均赞/均藏/均评趋势、Top 表现笔记榜单、高互动爆文占比、图文 vs 口播表现对比 | 帮机构看清哪类选题来源（内生/外部/商单）产出最好 |
| **人效汇总报告** | 支持按月一键生成「亚优月度提效简报」导出/转发 | 方便内部复盘与后续 MCN 续约/扩席位决策 |

#### 二期验收标准
- 定时雷达连续 2 周无人值守稳定触发，单博主每周 JustOneAPI 调用严格落在配置预算上限内；
- 发布后笔记 `T+1` / `T+3` / `T+7` 数据回写成功率 ≥ 95%，且异常/隐私笔记可静默跳过不报错；
- 老板大盘所有指标均为真实聚合计算（零 mock 假数据），与底层明细列表 100% 一致。

---

## 八、待排期前确认的 3 个轻量运营参数（不阻塞方案评审）

1. **杭州亚优首批接入博主规模与代表垂类**：用于初始化 `benchmarkAccounts` 预设与估算 JustOneAPI 月度调用预算。
2. **饶旭及亚优媒介初始账号名单**：用于确定首批 `org_manager` 与机构 `operator` 账号数量。
3. **默认缓存与 DDL 预警阈值**：建议先按「外部爆款缓存 24h、单次内生同步最多抓 Top 3 篇评论、商单 ≤ 24h 橙标预警」落地，后续可在后台按需微调。
