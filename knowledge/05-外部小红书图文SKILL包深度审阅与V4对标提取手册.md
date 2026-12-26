# 05 - 外部《小红书图文笔记 SKILL 包》深度审阅与 ShowMe V4 对标提取手册

> **审阅时间**：2026-12-23  
> **被审样本**：夸克网盘分享包 `[SKILL]小红书图文笔记SKILL包.zip`（`22.1 MB`，含 **8 个环节目录、41 个 MIT 开源仓库、共 78 条技能**）  
> **对标基线**：ShowMe 知识库 [02-选题后工业化笔记生产方法论与最小真实锚点总纲.md](./02-选题后工业化笔记生产方法论与最小真实锚点总纲.md)、[03-16账号工业化工作流全量拆解与最小锚点映射手册.md](./03-16账号工业化工作流全量拆解与最小锚点映射手册.md)，以及 ShowMe 现网源码 `server/posterRender.mjs`、`server/compiler.mjs`、`server/qaPipeline.mjs`  
> **精选提纯目录**：已从 78 条技能中脱水提取 **5 大工程组件包（共 38 个核心脚本/HTML母版/SVG组件/风控文件，保留 MIT 许可）** 归档至 [`./external_skill_extracts/`](./external_skill_extracts/)

## 一、全包 78 条技能脱水体检结论（去水存菁）

该压缩包并非单一团队原研的闭环工业流水线，而是把 GitHub 上 41 个 MIT 开源 Agent Skill 仓库按小红书创作 8 个环节拼装成的“技能大合集”。逐条拆读源码与 `SKILL.md` 后，78 条技能真实含金量呈显著的 **「10% 真金工程资产 + 24% 局部可借鉴顾问规则 + 66% 跨平台水土不服噪音」** 三层分布：

| 质量分层 | 数量（占比） | 典型条目 | 核心诊断与取舍结论 |
| :--- | :--- | :--- | :--- |
| **A 级 · 硬核工程与原生组件（立即吸收）** | 8 条（10.3%） | `ian-xhs-carousel`、`huatu-skill`、`md-to-xhs-cards`、`Humanizer-zh`、`humanizer-zh-next`、`structural-humanizer`、`xhs-topic-strategist`（风控表）、`xhs-notes-skill`（封面编辑器/复盘脚本） | 带确定性代码渲染管线、浏览器内 DOM 越界质检（`LINT_JS`）、矢量结构图 SVG、Markdown 定量掩码保护器与跨赛道风控表，**恰好补齐 ShowMe 现有 `server/` 的三大工程缺口**。 |
| **B 级 · 顾问式单点 Prompt（局部择优）** | 19 条（24.4%） | 王梦珂《小红书运营手册·AI工作台》7 件套（标题/评论回复/主页/杂志选题等）、`rednote-director-skill`、`great-writer`、`autoclaw-cc` 发布/搜索 | 标题造场景、反客服腔评论回复与视觉审查清单写得扎实；但主流程依赖**多轮顾问式拷问创作者**，违背 ShowMe 惜力博主 `0.5~5 分钟` 极简输入原则，仅提取子规则，不照搬交互流。 |
| **C 级 · 跨平台英文搬运/冲突项（坚决剔除）** | 51 条（65.3%） | `instagram-skills`（7 条）、`social-media-skills`（7 条）、`kostja94/marketing-skills`（8 条）、`mimeng-writing`、纯英文正则 `unslop / ZeroSlop / avoid-ai-writing / ste80`、西语 `humanizalo` | 直接搬运 IG/LinkedIn/X 英文规则或公众号咪蒙煽情风，多处与小红书实证规律**正面冲突**（如鼓吹“只挂 3~5 个标签”、套用长文煽情金句或纯英文词根扫描），混入系统会导致严重风格退化。 |

## 二、核心维度逐项对标：外部 SKILL 包 vs. ShowMe V4 方法论 & 现网代码

| 对标维度 | 外部 78-Skill 包的做法 | ShowMe V4 方法论（`02/03/04`）与现网代码现状 | 胜负判定与融合策略 |
| :--- | :--- | :--- | :--- |
| **1. 生产起点与真人负担** | 默认“顾问式多轮追问”（先问博主 5~8 个受众/卖点/故事问题），无静态/动态资产分离，无伪锚点拦截。 | **一次性 15min 静态建档 + 单篇 `L0–L3`（`0.5~5min`）最小不可伪造动态锚点**，五类伪锚点物理一票否决。 | **ShowMe V4 完胜**。严禁引入外部包的多轮追问流程，保持小程序 `≤80 字` 一屏派单。 |
| **2. 账号颗粒度与防漂移** | 单一审美通吃全网（如 `ian` 锁死锌灰+单点橙软件风，`huatu` 锁死暖纸墨蓝知识卡风，`atian` 锁死米色手帐风）。 | **全局六阶引擎 × 16 账号训练组基因强锁**（`P-A`~`P-E` 五原型路由，实拍轨物理锁死 `0 字 0 贴纸`，备忘录/口播号锁死 `0 字正文`）。 | **ShowMe V4 完胜**。只借外部包的底层渲染壳与 DOM 质检器，绝不套它的单一配色皮肤。 |
| **3. 3:4 图卡渲染与视觉防崩** | `ian-xhs-carousel` 提供 `1080×1440` 20 母版 HTML/CSS + `@2x` 超采样 + **浏览器内 `LINT_JS` 自动查文字越界/贴底/截断/未替占位符** + 自动拼 `总览.png`；`huatu` 提供 JSON 声明式块与 6 套矢量 SVG 图。 | ShowMe 现网 `server/posterRender.mjs` 目前仅用 `sharp` 拼 3 行简单 SVG 大字叠在照片上，**尚无多母版 HTML/CSS 卡片渲染器与 DOM 越界自动检测**（正对应小黄内测第 4、5 优先级痛点）。 | **外部包工程组件大胜**。直接用提取包 `01` + `02` + `03` 升级 ShowMe 的 `posterRender.mjs`，接管 V4 `P-A / P-B` 代码卡片轨！ |
| **4. 去 AI 味与定量参数保真** | `Humanizer-zh`（31 类中文句法空话：假对比“不是X而是Y”、起跑铺垫、伪深度格言）+ `commercial-editing`（区分品牌声称与已验证事实）+ `check_structure.py`（掩码保护数字/代码不被润色误改）；但反对拆碎短行。 | ShowMe V4 独创**手机拇指 `4~20 字` 碎行律 + 原生标点毛边 + 顺嘴半句话替代法务免责腔 + 公关动词熔断**（盲测攻克沈墨 `+1.44`）；但现网 `server/compiler.mjs` 仅做词表替换，`qaPipeline.mjs` 查重兜底仍硬编码 `1）2）3）👇` 模板句。 | **双向互补**。用 V4 碎行律统治小红书语感，同时把外部包的「假对比句式清洗 + 商业卖点归因保真 + 定量参数掩码保护」并入 `compiler.mjs` 并重写 `qaPipeline.mjs` 兜底函数。 |
| **5. 跨赛道合规与评论飞轮** | `RISK_RULES.md` + `risk_checklist.md` 覆盖**医美轻医美、护肤功效、母婴、财商及 AI 生图平台标注提醒**；王梦珂 `xiaohongshu-title`（场景化未完成钩子）与 `comment-reply`（反客服腔 + 置顶 ABC 三模板）结构清晰。 | V4 Stage 3 已建立极强的**护肤定量与敏皮皮肤学防火墙**（禁热敷、禁封包叠猛药、防晒补涂红线），正准备拓展**医美潜在客户**与品牌 KOS 矩阵。 | **局部补强 V4**。将医美专项风控词与 AI 辅助生图标注规则并入 `xhsForbiddenWordsService.mjs`，将置顶评论 ABC 模型并入 Stage 6。 |

## 三、已提取落库的 5 大高价值模板与脚本清单（`external_skill_extracts/`）

所有高价值代码、HTML/CSS/SVG 母版与规则表均已从原包提纯至 `/Users/kun/antigravity/showme/knowledge/external_skill_extracts/`，可直接供 ShowMe 后端改造调用：

1. **[01-3x4卡片HTML渲染与DOM防崩质检/](./external_skill_extracts/01-3x4卡片HTML渲染与DOM防崩质检/)**（源自 `helloianneo/ian-xhs-carousel`，MIT）
   - 核心文件：`render_and_lint.py`、`xhs.css`、`templates_20_layouts.html`、`figure-kit.js`、`layouts_guide.md`。
   - **对 ShowMe 的直接价值**：`render_and_lint.py` 内置 Playwright `@2x` 超采样渲染 `1080×1440` 图卡、自动合成 `总览.png` 供 `ops-review` 工作台一眼审全套图，且内置 `LINT_JS` 在浏览器渲染态直接算出每个文本节点的 `getBoundingClientRect()` 与 `scrollWidth > clientWidth`，**零漏检拦截文字出框、贴底 `<40px`、文字截断、字体缺失与残留占位符**。把其中的 CSS 变量替换成我们 `03` 手册里 `06/07/08/09/12/14/15` 各账号专属配色与字体表，即可一步建成 V4 Stage 4 代码卡片轨生产引擎。
2. **[02-JSON声明式图卡与矢量关系图SVG母版/](./external_skill_extracts/02-JSON声明式图卡与矢量关系图SVG母版/)**（源自 `ythx-101/huatu-skill`，MIT）
   - 核心文件：`render_carousel.py`、`check_delivery.py`、`carousel-template.html`、`diagrams/*.svg`（`split-compare.svg` 双栏对比、`steps-flow.svg` 步骤流、`quadrant.svg` 四象限、`timeline.svg` 时间线、`flowchart.svg`、`architecture-layer.svg`）。
   - **对 ShowMe 的直接价值**：用严格 JSON Block Schema（`heading / metrics / compare / steps / callout / chips / image`）约束大模型输出，杜绝大模型自由写 HTML 把版式写崩；6 个参数化矢量 SVG 可直接用于合集对比帖与机理拆解帖，`check_delivery.py` 提供 PNG 扫描线级防损坏校验。
3. **[03-轻量无浏览器MD转小红书备忘录图卡/](./external_skill_extracts/03-轻量无浏览器MD转小红书备忘录图卡/)**（源自 `erafat/md-to-xhs-cards`，MIT）
   - 核心文件：`md_to_xhs_cards.py`、`render-spec.md`。
   - **对 ShowMe 的直接价值**：纯 Pillow 实现、不启动无头 Chromium 即可把结构化文本按像素高度确定性自动分页切出 3:4 图卡，适合备忘录长文流账号（如 `07 忧郁懒大王`、`08 炸毛贵妃`、`12 阿宁`）做毫秒级低成本批量出图。
4. **[04-中文句法去AI清单与定量结构保护校验/](./external_skill_extracts/04-中文句法去AI清单与定量结构保护校验/)**（源自 `op7418/Humanizer-zh`、`Hyacehila/humanizer-zh-next`、`JensHeitmann/structural-humanizer`，MIT）
   - 核心文件：`Humanizer-zh-31patterns.md`、`commercial-editing-fidelity.md`、`check_protected_structure.py`、`structural_uniformity_scan.py`。
   - **对 ShowMe 的直接价值**：`check_protected_structure.py` 提供了极严谨的**掩码保护算法**——在跑去 AI 润色前后校验编号、定量数字、特定标识是否被大模型偷改（正好守护 V4 Stage 3 的无损定量锁！）；`commercial-editing-fidelity.md` 规范了品牌商单“保留卖点归因、不把品牌自称静默写成既定事实”的边界；`structural_uniformity_scan.py` 的段落长度均匀度（Uniformity）统计可直接改成中文行长方差检测器，用来量化监控 V4 Stage 5 的「非对称呼吸感与拇指碎行律」。
5. **[05-医美护肤合规风控与标题评论复盘组件/](./external_skill_extracts/05-医美护肤合规风控与标题评论复盘组件/)**（源自 `coinluu/xhs-topic-strategist`、`azlll/xhs-notes-skill`、`mengke-wang/xiaohongshu-ai-workbench`，MIT）
   - 核心文件：`RISK_RULES_multi_niche.md`、`xhs_risk_checklist.md`、`xiaohongshu_title_surgeon.md`、`xiaohongshu_comment_flywheel.md`、`cover_editor.py`、`generate_review_report.py`。
   - **对 ShowMe 的直接价值**：直接补齐 ShowMe 拓展**医美轻医美赛道**的强制人工复核触发规则（`human_review_required`）与 AI 辅助生图标注提示；`cover_editor.py` 是一个零依赖本地 HTTP `1080×1440` 封面微调服务原型，思路可复用到 Web `ops-review` 审稿台的封面文字热修；`generate_review_report.py` 可作为发布后 T+7 数据归因复盘模板。

## 四、严禁引入的 4 个反向毒丸（避坑红线）

1. **严禁使用包内 `ig-hashtag-strategist` 的“3~5 个标签最优论”**：Instagram 算法与小红书搜索长尾截流逻辑完全不同；除 `01/13` 等极少数极简号外，小红书商单与合集帖必须按 ShowMe V4 Stage 5 挂满 `8~10` 个「官方活动大池 + 全 SKU 子品名长尾词」。
2. **严禁照搬 `Humanizer-zh` 中“不要把连贯文章拆成短行”的散文规则到小红书纪实号**：该规则针对博客和公文设计；小红书原生纪实号（`02/03/04/16`）一旦合并成 4~6 行平滑自然段，会立刻触发“洁癖校对员范文感”（我们在 R2/R3 已用 160 人次盲评踩过此坑）。
3. **严禁启用 `xhs-notes-skill` / `self-media-content-brief` 的多轮顾问式拷问**：签约博主极度惜力，任何超过一屏 80 字的追问都会导致拖稿率飙升。
4. **严禁直接运行 `autoclaw-cc / md-to-xhs-cards` 里的 `publish_xhs.py` 自动发帖脚本操作主力号**：你在主号上已收到过平台风控警告，发布环节必须坚持 ShowMe 现行的「Web 审核定稿 → 小程序端博主本人真机一键跳转发布」安全闭环。
