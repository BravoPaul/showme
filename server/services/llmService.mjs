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
 * 调用线上 Kimi Flash 接口处理笔记重生成决策。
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

  const systemPrompt = [
    '你是一个小红书笔记定向修改引擎（NoteRevisionEngine）。',
    '请根据运营人员的自然语言修改意见，对给定 JSON 输出最小合法的修改 Patch（仅输出 JSON 对象）。',
    '输出格式：{"summary":"一句话说明改动","ops":[{"op":"replace","path":"/字段路径","value":"新值"}]}。',
    '不要重写未提及的字段，不要编造未提供的参数。',
  ].join('\n');

  const userPrompt = [
    `note_id: ${noteId}`,
    `revision_scope: ${scope}`,
    `feedback: ${feedback}`,
    '当前数据快照：',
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
    body.temperature = 0.3;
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
  return extractJsonObject(content);
}
