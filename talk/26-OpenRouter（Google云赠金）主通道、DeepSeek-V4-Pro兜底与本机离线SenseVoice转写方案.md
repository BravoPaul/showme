# ShowMe 大模型路由升级：OpenRouter（Google 云赠金主通道）+ DeepSeek V4 Pro 兜底 + 本机离线 SenseVoice 转写方案（v2.7.0）

> **发版时间**：2026-12-20  
> **版本**：`v2.7.0`  
> **核心目标**：在不碰 VPN、不违反 Antigravity 个人订阅条款的前提下，让火山云国内服务器秒连 **`~google/gemini-helium-latest`** 消耗 Google Cloud \$300 + \$40/月赠金，以 **`deepseek-v4-pro`** 国内官网直连作为旗舰级兜底，并将语音转写完全本地化、默认关闭新号蓝图/老号诊断 LLM 润色，实现极致低成本与零浪费。

---

## 一、三层架构与路由优先级

1. **主模型（OpenRouter BYOK → Google Vertex AI）**：
   - 地址：`https://openrouter.ai/api/v1`（火山云实测直连 `HTTP 200`，TTFB `0.50s`）
   - 默认模型 ID：`~google/gemini-helium-latest`（可随时切固定版 `google/gemini-helium`）
   - 计费说明：
     - GCP **\$300 新客试用赠金**（90 天有效）必须走 **Google Vertex AI**（Service Account JSON），不可绑定独立 Google AI Studio Key；
     - OpenRouter 对每月 \$25,000 以内 BYOK 推理收 **\$0 平台费**；
     - 在 OpenRouter BYOK 设置中关闭公共余额回退（且余额保持 \$0），限流或赠金耗尽时自动切到 DeepSeek 兜底。
   - 工程优化：[llmService.mjs](file:///Users/kun/antigravity/showme/server/services/llmService.mjs) 放宽主模型超时至 **`15s`**、自动附带 `HTTP-Referer` / `X-Title`、日常短任务统一传 `reasoning_effort: "low"`。

2. **兜底模型（DeepSeek 官方国内直连）**：
   - 地址：`https://api.deepseek.com/v1`
   - 默认模型 ID：**`deepseek-v4-pro`**（由旧版 `deepseek-chat` 升级，独立于 OpenRouter 链路）

3. **零浪费与彻底本地化**：
   - **新号起号蓝图 & 老号诊断**：新增总开关 `enableBlueprintLlm`（默认 `false`），默认 0 Token 消耗，同时修复 [justOneXhsService.mjs](file:///Users/kun/antigravity/showme/server/services/justOneXhsService.mjs) 仅判断 `!llmConfig?.apiKey` 的历史 bug。
   - **AI 预审统一路由**：[microTaskEngine.mjs](file:///Users/kun/antigravity/showme/server/microTaskEngine.mjs) 中 `runOptionalLlmReview` 统一接入 `callChatCompletion`。
   - **语音转写彻底本地化**：移除 [asrAndVision.mjs](file:///Users/kun/antigravity/showme/server/asrAndVision.mjs) 的 Gemini 多模态音频兜底，仅走「外部 Whisper API（可选）→ 本机离线 `/opt/showme-asr` SenseVoice-Small int8（按需调用、0 常驻内存）」。

---

## 二、配置与一键自检

- Web 后台右上角 **「语音 / 模型配置」**（仅 `super_admin` 可见）：
  - 主模型区填入 OpenRouter Key（`sk-or-v1-...`）；
  - 可随时切换「新号蓝图 / 老号诊断启用 AI 润色」；
  - 新增 **`测试主/备模型连通性`** 按钮（`POST /api/settings/llm/test`），不改库即可实测主/备两路响应与延迟；
  - 语音转写 Tab 自动显示本机离线 SenseVoice 引擎就绪状态（`GET /api/bootstrap` 返回 `localAsrStatus`）。
