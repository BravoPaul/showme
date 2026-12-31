import fs from 'node:fs';
import path from 'node:path';

function readEnvValueFromFile(filePath, key) {
  try {
    if (!fs.existsSync(filePath)) return '';
    const envContent = fs.readFileSync(filePath, 'utf8');
    const re = new RegExp(`^${key}=(.*)$`, 'm');
    const match = envContent.match(re);
    if (!match || !match[1]) return '';
    return match[1].trim().replace(/^["']|["']$/g, '');
  } catch {
    return '';
  }
}

function getKimiConfigFromHermesEnv() {
  const candidates = [
    '/root/apps/hermes/.env',
    path.resolve(process.cwd(), '..', 'hermes', '.env'),
  ];
  for (const envPath of candidates) {
    const apiKey = readEnvValueFromFile(envPath, 'HERMES_LLM_FALLBACK_API_KEY');
    if (apiKey) {
      const baseUrl =
        readEnvValueFromFile(envPath, 'HERMES_LLM_FALLBACK_BASE_URL') ||
        'https://api.moonshot.cn/v1';
      const model =
        readEnvValueFromFile(envPath, 'HERMES_LLM_FALLBACK_MODEL') ||
        'kimi-k3.2-flash';
      return { apiKey, baseUrl, model };
    }
  }
  return { apiKey: '', baseUrl: '', model: '' };
}

function extractJsonObject(rawText) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('Kimi returned empty content');
  try {
    return JSON.parse(text);
  } catch {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(text.slice(start, end + 1));
    }
    throw new Error(`Invalid JSON from Kimi: ${text.slice(0, 200)}`);
  }
}

/**
 * 调用线上 Kimi Flash 接口，根据运营自然语言意见对真实 NoteIR (Layout-IR) 输出最小合法 RFC-6902 JSON Patch。
 * 使用 Node 内置 fetch；优先读取 ShowMe 环境变量（KIMI_API_KEY / KIMI_ENDPOINT / KIMI_MODEL），
 * 本地或未设置时回退读取 Hermes .env 中的 HERMES_LLM_FALLBACK_* 配置。
 */
export async function callKimiFlashForRegen(noteId, layoutIr, feedback, scope = 'full_note') {
  const hermesCfg = getKimiConfigFromHermesEnv();
  const apiKey =
    String(process.env.KIMI_API_KEY || '').trim() ||
    String(process.env.HERMES_LLM_FALLBACK_API_KEY || '').trim() ||
    hermesCfg.apiKey;
  const baseUrl = (
    String(process.env.KIMI_ENDPOINT || '').trim() ||
    String(process.env.HERMES_LLM_FALLBACK_BASE_URL || '').trim() ||
    hermesCfg.baseUrl ||
    'https://api.moonshot.cn/v1'
  ).replace(/\/+$/, '');
  const model =
    String(process.env.KIMI_MODEL || '').trim() ||
    String(process.env.HERMES_LLM_FALLBACK_MODEL || '').trim() ||
    hermesCfg.model ||
    'kimi-k3.2-flash';

  if (!apiKey) {
    throw new Error(
      '未找到 Kimi API Key（请配置 KIMI_API_KEY 或确保 Hermes .env 中存在 HERMES_LLM_FALLBACK_API_KEY）'
    );
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;
  const isKimiK3 = /kimi-k3/i.test(model);
  const timeoutMs = Number(process.env.KIMI_TIMEOUT_MS || 150_000);

  const scopeInstructionMap = {
    title: '只允许修改 /title（及必要的 /metadata/altTitles）。',
    body_text: '只允许修改 /bodyCopy 下的文案与话题（不要动 slides）。',
    slide_elements: '只允许修改 /slides/*/blueprintSlide 中的文案、高亮或布局参数（不要动 bodyCopy）。',
    full_note:
      '必须同时检查并修改所有受影响的字段：包括 /title、全部 /slides/<i>/blueprintSlide/... 配图文字（headlineLines、introParagraphs、coverBottomParagraphs、sections、bullets、table、rows、captions 等），以及 /bodyCopy（hook、paragraphs、closing、hashtags）和 /commentKit。',
  };

  const systemPrompt = [
    '你是一个小红书笔记 Layout-IR 定向修改引擎（NoteRevisionEngine）。',
    '你必须严格输出合法 JSON 对象，格式如下：',
    '{"summary":"一句话说明实际改了什么","ops":[{"op":"replace","path":"/JSONPointer路径","value":"新值"}],"unsupported":["无法通过当前模板修改的具体要求说明"]}',
    '当前模板严格支持的排版/样式字段白名单（切勿自造未列出的字段名！所有样式字段必须带 /blueprintSlide，不可省略！）：',
    '- /slides/<i>/blueprintSlide/bannerPosition: "top" | "middle"（top=横幅在顶部、产品图自动居中；middle=产品图在上、横幅在中间）',
    '- /slides/<i>/blueprintSlide/headlineFontSizePx: 32~88 的整数（封面横幅或内页大标题字号；设值后该页标题所有行字号完全统一）',
    '- /slides/<i>/blueprintSlide/headlineFontWeight: 600 | 700 | 900（标题字重）',
    '- /slides/<i>/blueprintSlide/sectionHeadingFontSizePx: 24~52 的整数（该页所有分节小标题统一字号）',
    '- /slides/<i>/blueprintSlide/sections/<j>/headingFontSizePx: 24~52 的整数（指定单个分节小标题字号）',
    '- /slides/<i>/blueprintSlide/coverBottleScale: 0.75~1.45（封面产品图缩放比例）',
    '路径示例（正确）：{"op":"replace","path":"/slides/0/blueprintSlide/bannerPosition","value":"top"}、{"op":"add","path":"/slides/1/blueprintSlide/sectionHeadingFontSizePx","value":38}',
    '- 以及全部真实存在的文案字段（/title、/slides/<i>/blueprintSlide/headlineLines、introParagraphs、sections/*/heading、sections/*/paragraphs 等、/bodyCopy、/commentKit）',
    '硬性约束：',
    '1. 只输出需要改动的最小 RFC-6902 JSON Patch（支持 op: replace | add | remove），严禁重写整个 JSON。',
    '2. 绝对不要自造白名单之外的字段名（如 productPosition、headlineFontSize、headingFontSize、color 等都不存在！）。如果用户提的要求当前白名单确实改不了，请不要生成假 op，而是用简洁中文写进 "unsupported" 数组里如实告知用户！',
    '3. 绝对不要修改 noteId、visualTemplate、subVariant、benchmarkLock、theme、skuIds 或任何未在反馈中涉及的字段。',
    '4. 保持原有对象结构、hl/bold 字段类型、数组层级和自然通顺的中文语境（删词后要顺滑衔接句子）。',
    '5. 若反馈要求去掉/替换某个词，必须逐字扫描整个 JSON，每一处出现的路径都生成 replace op。',
    `6. 当前修改范围（${scope}）：${scopeInstructionMap[scope] || scopeInstructionMap.full_note}`,
  ].join('\n');

  const userPrompt = [
    `note_id: ${noteId}`,
    `revision_scope: ${scope}`,
    `operator_feedback: ${feedback}`,
    '当前 Layout-IR JSON 快照：',
    JSON.stringify(layoutIr),
  ].join('\n\n');

  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    response_format: { type: 'json_object' },
    // Kimi K3.x requires max_tokens >= 32768 and rejects temperature != 1
    max_tokens: isKimiK3 ? 32768 : 4096,
  };
  if (!isKimiK3) {
    body.temperature = 0.2;
  }

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Kimi API Error (${response.status}): ${text.slice(0, 320)}`);
  }
  const data = JSON.parse(text);
  const content = data?.choices?.[0]?.message?.content;
  const parsed = extractJsonObject(content);
  if (!parsed || !Array.isArray(parsed.ops)) {
    throw new Error(`Kimi 返回的 Patch 缺少 ops 数组：${JSON.stringify(parsed).slice(0, 200)}`);
  }
  return {
    summary: String(parsed.summary || '').trim(),
    ops: parsed.ops,
    unsupported: Array.isArray(parsed.unsupported)
      ? parsed.unsupported.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 12)
      : [],
    model,
  };
}
