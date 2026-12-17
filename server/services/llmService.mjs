function isValidHttpBaseUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function callChatCompletion(
  llmConfig,
  { systemPrompt, userPrompt, temperature = 0.6, timeoutMs = 25_000 } = {}
) {
  const cfg = llmConfig;
  if (!cfg?.enabled || !cfg?.apiKey || !isValidHttpBaseUrl(cfg?.baseUrl)) return null;
  try {
    const resp = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model || 'deepseek-chat',
        messages: [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          { role: 'user', content: String(userPrompt || '') },
        ],
        temperature,
      }),
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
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
  if (!cfg?.enabled || !cfg?.apiKey || !isValidHttpBaseUrl(cfg?.baseUrl)) return null;
  try {
    const systemPrompt = `你是 ShowMe 个人智能助理，请按大白话口语风格写小红书笔记：
1. 短句换行，像朋友微信聊天；
2. 避免使用生硬宣传词：${(db.methodology?.bannedWords || []).join('、')}；
3. 敢说真实使用边界或小缺点，不写官方套话；
4. 直接输出正文（150~280字）。`;
    const userPrompt = `博主身份：${creator.name}（${creator.roleTitle}）
记忆档案：${(creator.memories || []).map((m) => m.content).join('；')}
选题模板：${task.methodologyTag}
刚投喂的素材：${userInputText || '按已有记忆自由发挥'}`;
    const resp = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(25_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model || 'deepseek-chat',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.8,
      }),
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

export async function maybeRewriteWithLlm(db, promptText) {
  const cfg = db?.llmConfig;
  if (!cfg?.enabled || !cfg?.apiKey || !isValidHttpBaseUrl(cfg?.baseUrl)) return null;
  try {
    const resp = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(25_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model || 'deepseek-chat',
        messages: [
          {
            role: 'system',
            content:
              '你是 ShowMe 个人智能助理，擅长把小红书笔记写得像真人口语聊天：短句换行、不端着、敢说小缺点、不用任何广告套话。直接输出正文。',
          },
          { role: 'user', content: promptText },
        ],
        temperature: 0.85,
      }),
    });
    if (!resp.ok) return null;
    const json = await resp.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}
