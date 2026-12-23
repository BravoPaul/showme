import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  callChatCompletionWithMeta,
  testLlmProviders,
} from '../server/services/llmService.mjs';

async function startMockServer(handler) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    calls.push({ method: req.method, url: req.url, headers: req.headers, body });
    const out = await handler({ req, body, calls });
    res.writeHead(out.status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out.json));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test('v5.6.0 llmService: native Gemini REST :generateContent URL, systemInstruction, thought filtering, usageMetadata & testLlmProviders', async () => {
  const srv = await startMockServer(async ({ req }) => {
    if (req.url.includes(':generateContent')) {
      return {
        status: 200,
        json: {
          candidates: [
            {
              content: {
                parts: [
                  { text: 'internal reasoning step', thought: true },
                  { text: '{"ingredient":"传明酸","range":"2%-5%"}' },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 42,
            candidatesTokenCount: 18,
            cachedContentTokenCount: 10,
          },
        },
      };
    }
    return {
      status: 200,
      json: {
        choices: [{ message: { content: 'OK' } }],
      },
    };
  });

  try {
    const cfg = {
      enabled: true,
      primaryProvider: 'gemini',
      geminiBaseUrl: `${srv.baseUrl}/v1beta`,
      geminiModel: 'gemini-4-neon',
      geminiApiKey: 'mock-gemini-key',
      fallbackEnabled: true,
      baseUrl: `${srv.baseUrl}/v1`,
      model: 'deepseek-v4-pro',
      apiKey: 'mock-ds-key',
    };

    const res = await callChatCompletionWithMeta(cfg, {
      systemPrompt: '你是资深护肤成分研究员',
      userPrompt: '返回传明酸浓度JSON',
      temperature: 0.3,
      responseFormatJson: true,
      maxTokens: 1024,
    });

    assert.equal(res.provider, 'gemini');
    assert.equal(res.content, '{"ingredient":"传明酸","range":"2%-5%"}');
    assert.deepEqual(res.usage, {
      promptTokens: 42,
      completionTokens: 18,
      cachedTokens: 10,
    });

    const gemCall = srv.calls[0];
    assert.match(gemCall.url, /^\/v1beta\/models\/gemini-4-neon:generateContent\?key=mock-gemini-key$/);
    assert.equal(gemCall.body.systemInstruction.parts[0].text, '你是资深护肤成分研究员');
    assert.equal(gemCall.body.contents[0].role, 'user');
    assert.equal(gemCall.body.generationConfig.responseMimeType, 'application/json');
    assert.equal(gemCall.body.generationConfig.maxOutputTokens, 1536);

    const probe = await testLlmProviders(cfg);
    assert.equal(probe.primary.ok, true);
    assert.equal(probe.fallback.ok, true);
  } finally {
    await srv.close();
  }
});

test('v5.6.0 llmService: never silently downgrades deepseek-v4-pro to deepseek-chat/deepseek-flash by default', async () => {
  const modelsHit = [];
  const srv = await startMockServer(async ({ req, body }) => {
    if (req.url.includes(':generateContent')) {
      return { status: 500, json: { error: { message: 'relay down' } } };
    }
    modelsHit.push(body.model);
    return { status: 504, json: { error: { message: 'timeout' } } };
  });

  try {
    const cfg = {
      enabled: true,
      primaryProvider: 'gemini',
      geminiBaseUrl: `${srv.baseUrl}/v1beta`,
      geminiModel: 'gemini-4-neon',
      geminiApiKey: 'mock-gemini-key',
      fallbackEnabled: true,
      baseUrl: 'http://127.0.0.1:1/v1', // unreachable port to simulate error quickly? Better hit mock!
      model: 'deepseek-v4-pro',
      apiKey: 'mock-ds-key',
    };
    cfg.baseUrl = `${srv.baseUrl}/deepseek/v1`;
    const res = await callChatCompletionWithMeta(cfg, {
      userPrompt: '测试禁止静默降级',
      timeoutMs: 5000,
    });
    assert.equal(res.provider, 'none');
    assert.deepEqual(modelsHit, ['deepseek-v4-pro']);
  } finally {
    await srv.close();
  }
});
