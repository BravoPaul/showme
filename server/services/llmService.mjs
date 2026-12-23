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

function isOpenRouterUrl(baseUrl) {
  return /openrouter\.ai/i.test(String(baseUrl || ''));
}

function isReasoningModel(model) {
  return /deepseek-v4|deepseek-reasoner|(^|\/)(o1|o3|o4)|thinking/i.test(String(model || ''));
}

function supportsReasoningEffort(baseUrl, model) {
  return isOpenRouterUrl(baseUrl) || /deepseek-v4/i.test(String(model || ''));
}

function isNativeGeminiBaseUrl(baseUrl) {
  const s = String(baseUrl || '').trim();
  return (
    /\/v1beta(?:\/|$)/i.test(s) ||
    /:generateContent/i.test(s) ||
    /generativelanguage\.googleapis\.com/i.test(s)
  );
}

function buildGeminiGenerateContentUrl(baseUrl, model, apiKey) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  const hasKey = /[?&]key=/.test(clean);
  if (/:generateContent/i.test(clean)) {
    return hasKey
      ? clean
      : `${clean}${clean.includes('?') ? '&' : '?'}key=${encodeURIComponent(apiKey)}`;
  }
  const root = clean.replace(/\/models(?:\/.*)?$/i, '');
  const safeModel = String(model || 'gemini-4-neon').trim().replace(/^models\//i, '');
  return `${root}/models/${encodeURIComponent(safeModel)}:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;
}

async function callNativeGeminiProvider({
  baseUrl,
  apiKey,
  model,
  messages,
  temperature,
  timeoutMs,
  maxTokens,
  responseFormatJson = false,
}) {
  const endpoint = buildGeminiGenerateContentUrl(baseUrl, model, apiKey);
  const sysTexts = [];
  const contents = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m) continue;
    const text = String(m.content || '').trim();
    if (!text) continue;
    if (m.role === 'system') {
      sysTexts.push(text);
    } else {
      contents.push({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text }],
      });
    }
  }
  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: '请开始' }] });
  }
  const generationConfig = {
    ...(typeof temperature === 'number' ? { temperature } : {}),
    ...(Number(maxTokens) > 0 ? { maxOutputTokens: Math.max(Number(maxTokens), 1536) } : {}),
    ...(responseFormatJson ? { responseMimeType: 'application/json' } : {}),
  };
  const payload = {
    ...(sysTexts.length > 0 ? { systemInstruction: { parts: [{ text: sysTexts.join('\n\n') }] } } : {}),
    contents,
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
  };
  const resp = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 160)}`);
  }
  const json = await resp.json();
  const parts = Array.isArray(json?.candidates?.[0]?.content?.parts)
    ? json.candidates[0].content.parts
    : [];
  const visibleParts = parts.filter((p) => p && !p.thought && typeof p.text === 'string');
  const chosenParts =
    visibleParts.length > 0
      ? visibleParts
      : parts.filter((p) => p && typeof p.text === 'string');
  const content = chosenParts.map((p) => p.text).join('').trim();
  if (!content) {
    throw new Error('Empty completion content');
  }
  const meta = json?.usageMetadata || {};
  const usage = {
    promptTokens: Number(meta.promptTokenCount || 0),
    completionTokens: Number(meta.candidatesTokenCount || 0),
    cachedTokens: Number(meta.cachedContentTokenCount || 0),
  };
  return { content, usage };
}

async function callSingleProvider({
  baseUrl,
  apiKey,
  model,
  messages,
  temperature,
  timeoutMs,
  maxTokens,
  reasoningEffort,
  responseFormatJson = false,
}) {
  if (isNativeGeminiBaseUrl(baseUrl)) {
    return callNativeGeminiProvider({
      baseUrl,
      apiKey,
      model,
      messages,
      temperature,
      timeoutMs,
      maxTokens,
      responseFormatJson,
    });
  }
  const endpoint = buildCompletionsUrl(baseUrl);
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
    ...(isOpenRouterUrl(baseUrl)
      ? {
          'HTTP-Referer': 'https://showme.datapartage.com',
          'X-Title': 'ShowMe',
        }
      : {}),
  };
  const effectiveMaxTokens =
    Number(maxTokens) > 0
      ? isReasoningModel(model)
        ? Math.max(Number(maxTokens), 1536)
        : Number(maxTokens)
      : 0;
  const payload = {
    model,
    messages,
    temperature,
    ...(effectiveMaxTokens > 0 ? { max_tokens: effectiveMaxTokens } : {}),
    ...(responseFormatJson ? { response_format: { type: 'json_object' } } : {}),
    ...(reasoningEffort && supportsReasoningEffort(baseUrl, model)
      ? { reasoning_effort: reasoningEffort }
      : {}),
  };
  const resp = await fetch(endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers,
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 160)}`);
  }
  const json = await resp.json();
  const content = json?.choices?.[0]?.message?.content?.trim() || '';
  if (!content) {
    throw new Error('Empty completion content');
  }
  const rawUsage = json?.usage || {};
  const usage = {
    promptTokens: Number(rawUsage.prompt_tokens || 0),
    completionTokens: Number(rawUsage.completion_tokens || 0),
    cachedTokens: Number(
      rawUsage.prompt_tokens_details?.cached_tokens ??
        rawUsage.prompt_cache_hit_tokens ??
        0
    ),
  };
  return { content, usage };
}

export function canCallLlm(llmConfig) {
  return Boolean(
    llmConfig?.enabled &&
      (String(llmConfig?.geminiApiKey || '').trim() || String(llmConfig?.apiKey || '').trim())
  );
}

/**
 * Three-tier LLM invocation with automatic failover:
 * 1) Primary: Native Gemini relay (`gemini-4-neon`) or OpenRouter Gemini
 * 2) Fallback #1: DeepSeek V4 Pro (`deepseek-v4-pro`)
 * 3) Fallback #2: DeepSeek Flash (`deepseek-chat`, non-reasoning direct fast mode on `api.deepseek.com/v1`)
 * 4) Returns `{ content: null, provider: 'none', usage: null }` only if all tiers fail.
 */
export async function callChatCompletionWithMeta(
  llmConfig,
  {
    systemPrompt,
    stableContextBlock,
    userPrompt,
    temperature = 0.6,
    timeoutMs = 25_000,
    primaryTimeoutMs = 30_000,
    fallbackTimeoutMs,
    fastFallbackTimeoutMs = 12_000,
    maxTokens,
    reasoningEffort,
    responseFormatJson = false,
    allowFastModelFallback = true,
  } = {}
) {
  const cfg = llmConfig;
  if (!cfg?.enabled) return { content: null, provider: 'disabled', usage: null };

  const cleanStableBlock = String(stableContextBlock || '').trim();
  const messages = [
    ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
    ...(cleanStableBlock ? [{ role: 'system', content: cleanStableBlock }] : []),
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

  // 1) Try Primary (Native Gemini relay e.g. api.pytn.blog/v1beta OR OpenRouter Gemini)
  let primaryTimedOut = false;
  if (hasGemini && cfg.primaryProvider !== 'deepseek') {
    const primaryTimeout = hasFallback ? Math.min(timeoutMs, primaryTimeoutMs || 30_000) : timeoutMs;
    try {
      const { content, usage } = await callSingleProvider({
        baseUrl: cfg.geminiBaseUrl,
        apiKey: String(cfg.geminiApiKey).trim(),
        model: String(cfg.geminiModel || '~google/gemini-helium-latest').trim(),
        messages,
        temperature,
        timeoutMs: primaryTimeout,
        maxTokens,
        reasoningEffort,
        responseFormatJson,
      });
      return { content, provider: 'gemini', usage };
    } catch (err) {
      primaryTimedOut = /timeout|abort/i.test(String(err?.message || err?.name || ''));
      console.warn(
        `[llmService] Primary Gemini failed (${err?.message || 'timeout'}), ${
          hasFallback ? 'failing over to fallback provider' : 'no fallback configured'
        }`
      );
    }
  }

  // 2) Fallback #1 (DeepSeek V4 Pro) -> Fallback #2 (DeepSeek Flash via `deepseek-chat` direct fast mode)
  if (hasFallback) {
    const fallbackModel = String(cfg.model || 'deepseek-v4-pro').trim();
    const fastFallbackModel = String(cfg.fastFallbackModel || 'deepseek-chat').trim();
    const canUseFastFallback =
      allowFastModelFallback === true &&
      isReasoningModel(fallbackModel) &&
      fallbackModel.toLowerCase() !== fastFallbackModel.toLowerCase() &&
      (/deepseek\.com/i.test(String(cfg.baseUrl || '')) || /^deepseek-/i.test(fallbackModel));

    const effectiveFallbackTimeout =
      Number(fallbackTimeoutMs) > 0
        ? Number(fallbackTimeoutMs)
        : isReasoningModel(fallbackModel)
          ? canUseFastFallback
            ? hasGemini && primaryTimedOut
              ? Math.min(Math.max(timeoutMs, 30_000), 45_000)
              : Math.min(Math.max(timeoutMs, 35_000), 75_000)
            : Math.max(timeoutMs, 65_000)
          : timeoutMs;
    try {
      const { content, usage } = await callSingleProvider({
        baseUrl: cfg.baseUrl,
        apiKey: String(cfg.apiKey).trim(),
        model: fallbackModel,
        messages,
        temperature,
        timeoutMs: effectiveFallbackTimeout,
        maxTokens,
        reasoningEffort,
        responseFormatJson,
      });
      return { content, provider: hasGemini ? 'deepseek_fallback' : 'deepseek', usage };
    } catch (err) {
      console.warn(`[llmService] Fallback LLM failed (${err?.message || 'error'})`);
      if (canUseFastFallback) {
        try {
          const { content, usage } = await callSingleProvider({
            baseUrl: cfg.baseUrl,
            apiKey: String(cfg.apiKey).trim(),
            model: fastFallbackModel,
            messages,
            temperature,
            timeoutMs: fastFallbackTimeoutMs,
            maxTokens,
            responseFormatJson,
          });
          return { content, provider: 'deepseek_fast_fallback', usage };
        } catch (fastErr) {
          console.warn(`[llmService] DeepSeek fast fallback failed (${fastErr?.message || 'error'})`);
        }
      }
    }
  }

  return { content: null, provider: 'none', usage: null };
}

export async function testLlmProviders(llmConfig) {
  const cfg = llmConfig || {};
  const probe = async ({ apiKey, baseUrl, model }) => {
    const cleanKey = String(apiKey || '').trim();
    const cleanUrl = String(baseUrl || '').trim();
    const cleanModel = String(model || '').trim();
    if (!cleanKey || !isValidHttpBaseUrl(cleanUrl)) {
      return {
        configured: false,
        ok: false,
        baseUrl: cleanUrl,
        model: cleanModel,
        latencyMs: 0,
        error: '未配置有效 API Key 或 Base URL',
      };
    }
    const startedAt = Date.now();
    try {
      const { content: preview } = await callSingleProvider({
        baseUrl: cleanUrl,
        apiKey: cleanKey,
        model: cleanModel,
        messages: [{ role: 'user', content: '只回复OK两个字母' }],
        temperature: 0,
        maxTokens: 256,
        reasoningEffort: 'low',
        timeoutMs: 15_000,
      });
      return {
        configured: true,
        ok: true,
        baseUrl: cleanUrl,
        model: cleanModel,
        latencyMs: Date.now() - startedAt,
        preview: preview.slice(0, 32),
      };
    } catch (err) {
      return {
        configured: true,
        ok: false,
        baseUrl: cleanUrl,
        model: cleanModel,
        latencyMs: Date.now() - startedAt,
        error: String(err?.message || '连接失败').slice(0, 200),
      };
    }
  };

  const [primary, fallback] = await Promise.all([
    probe({
      apiKey: cfg.geminiApiKey,
      baseUrl: cfg.geminiBaseUrl || 'https://openrouter.ai/api/v1',
      model: cfg.geminiModel || '~google/gemini-helium-latest',
    }),
    probe({
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl || 'https://api.deepseek.com/v1',
      model: cfg.model || 'deepseek-v4-pro',
    }),
  ]);
  return { primary, fallback };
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
  return callChatCompletion(cfg, {
    systemPrompt,
    userPrompt,
    temperature: 0.8,
    timeoutMs: 22_000,
    primaryTimeoutMs: 15_000,
    reasoningEffort: 'low',
  });
}

export async function maybeRewriteWithLlm(db, promptText) {
  const cfg = db?.llmConfig;
  if (!cfg?.enabled) return null;
  return callChatCompletion(cfg, {
    systemPrompt:
      '你是 ShowMe 个人智能助理，擅长把小红书笔记写得像真人口语聊天：短句换行、不端着、敢说小缺点、不用任何广告套话。直接输出正文。',
    userPrompt: promptText,
    temperature: 0.85,
    timeoutMs: 22_000,
    primaryTimeoutMs: 15_000,
    reasoningEffort: 'low',
  });
}
