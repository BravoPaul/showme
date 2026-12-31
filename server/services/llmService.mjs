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
    '{"summary":"一句话说明改了什么","ops":[{"op":"replace","path":"/JSONPointer路径","value":"新值"}]}',
    '硬性约束：',
    '1. 只输出需要改动的最小 RFC-6902 JSON Patch（支持 op: replace | add | remove），严禁重写整个 JSON。',
    '2. 绝对不要修改 noteId、visualTemplate、subVariant、benchmarkLock、theme、skuIds 或任何未在反馈中涉及的字段。',
    '3. 保持原有对象结构、hl/bold 字段类型、数组层级和自然通顺的中文语境（删词后要顺滑衔接句子，不能留下病句或多余标点）。',
    '4. 仔细逐字扫描整个 JSON，若反馈要求去掉/替换某个词（如“疑似”），每一处出现的路径都必须生成一条 replace op，一处不能漏！',
    `5. 当前修改范围（${scope}）：${scopeInstructionMap[scope] || scopeInstructionMap.full_note}`,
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
    model,
  };
}
