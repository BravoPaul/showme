function isValidHttpBaseUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildCompletionsUrl(baseUrl) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  return `${clean}/chat/completions`;
}

async function callSingleProvider({ baseUrl, apiKey, model, messages, temperature, timeoutMs }) {
  const endpoint = buildCompletionsUrl(baseUrl);
  const resp = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature,
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 120)}`);
  }
  const json = await resp.json();
  const content = json?.choices?.[0]?.message?.content?.trim() || '';
  if (!content) {
    throw new Error('Empty completion content');
  }
  return content;
}

/**
 * Dual-provider LLM invocation with automatic failover:
 * 1) Primary: Google Gemini API (OpenAI-compatible endpoint or custom gateway, fast 3.8s timeout when fallback exists)
 * 2) Automatic Fallback: DeepSeek / Volcengine Doubao (OpenAI-compatible endpoint)
 * 3) Returns null if both unavailable so callers fall back cleanly to the deterministic knowledge-base engine.
 */
export async function callChatCompletionWithMeta(
  llmConfig,
  { systemPrompt, userPrompt, temperature = 0.6, timeoutMs = 25_000 } = {}
) {
  const cfg = llmConfig;
  if (!cfg?.enabled) return { content: null, provider: 'disabled' };

  const messages = [
    ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
    { role: 'user', content: String(userPrompt || '') },
  ];

  const hasGemini = Boolean(
    String(cfg.geminiApiKey || '').trim() && isValidHttpBaseUrl(cfg.geminiBaseUrl)
  );
  const hasFallback = Boolean(
    cfg.fallbackEnabled !== false &&
      String(cfg.apiKey || '').trim() &&
      isValidHttpBaseUrl(cfg.baseUrl)
  );

  // 1) Try Primary (Gemini)
  if (hasGemini && cfg.primaryProvider !== 'deepseek') {
    const primaryTimeout = hasFallback ? Math.min(timeoutMs, 3800) : timeoutMs;
    try {
      const content = await callSingleProvider({
        baseUrl: cfg.geminiBaseUrl,
        apiKey: String(cfg.geminiApiKey).trim(),
        model: String(cfg.geminiModel || 'gemini-2.5-flash').trim(),
        messages,
        temperature,
        timeoutMs: primaryTimeout,
      });
      return { content, provider: 'gemini' };
    } catch (err) {
      console.warn(
        `[llmService] Primary Gemini failed (${err?.message || 'timeout'}), ${
          hasFallback ? 'failing over to fallback provider' : 'no fallback configured'
        }`
      );
    }
  }

  // 2) Fallback (DeepSeek / Doubao)
  if (hasFallback) {
    try {
      const content = await callSingleProvider({
        baseUrl: cfg.baseUrl,
        apiKey: String(cfg.apiKey).trim(),
        model: String(cfg.model || 'deepseek-chat').trim(),
        messages,
        temperature,
        timeoutMs,
      });
      return { content, provider: hasGemini ? 'deepseek_fallback' : 'deepseek' };
    } catch (err) {
      console.warn(`[llmService] Fallback LLM failed (${err?.message || 'error'})`);
    }
  }

  return { content: null, provider: 'none' };
}

export async function callChatCompletion(llmConfig, options = {}) {
  const res = await callChatCompletionWithMeta(llmConfig, options);
  return res.content;
}

export function extractJsonObject(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function maybeEnhanceWithLlm(db, creator, task, userInputText) {
  const cfg = db?.llmConfig;
  if (!cfg?.enabled) return null;
  const systemPrompt = `你是 ShowMe 个人智能助理，请按大白话口语风格写小红书笔记：
1. 短句换行，像朋友微信聊天；
2. 避免使用生硬宣传词：${(db.methodology?.bannedWords || []).join('、')}；
3. 敢说真实使用边界或小缺点，不写官方套话；
4. 直接输出正文（150~280字）。`;
  const userPrompt = `博主身份：${creator.name}（${creator.roleTitle}）
记忆档案：${(creator.memories || []).map((m) => m.content).join('；')}
选题模板：${task.methodologyTag}
刚投喂的素材：${userInputText || '按已有记忆自由发挥'}`;
  return callChatCompletion(cfg, { systemPrompt, userPrompt, temperature: 0.8 });
}

export async function maybeRewriteWithLlm(db, promptText) {
  const cfg = db?.llmConfig;
  if (!cfg?.enabled) return null;
  return callChatCompletion(cfg, {
    systemPrompt:
      '你是 ShowMe 个人智能助理，擅长把小红书笔记写得像真人口语聊天：短句换行、不端着、敢说小缺点、不用任何广告套话。直接输出正文。',
    userPrompt: promptText,
    temperature: 0.85,
  });
}
