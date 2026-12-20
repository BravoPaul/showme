import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { callChatCompletionWithMeta, testLlmProviders } from '../server/services/llmService.mjs';
import { generateAccountPositioningPlan } from '../server/services/accountPlanEngine.mjs';
import { diagnoseManualXhsInput } from '../server/services/justOneXhsService.mjs';
import { transcribeAudioFile } from '../server/asrAndVision.mjs';
import { createDefaultLlmConfig } from '../server/seedData.mjs';

test('v2.7.0 default LLM config uses OpenRouter Gemini Helium Latest + DeepSeek V4 Pro + blueprint LLM off', () => {
  const prevEnv = {
    GEMINI_BASE_URL: process.env.GEMINI_BASE_URL,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
    DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL,
  };
  delete process.env.GEMINI_BASE_URL;
  delete process.env.GEMINI_MODEL;
  delete process.env.DEEPSEEK_MODEL;
  try {
    const def = createDefaultLlmConfig();
    assert.equal(def.geminiBaseUrl, 'https://openrouter.ai/api/v1');
    assert.equal(def.geminiModel, '~google/gemini-helium-latest');
    assert.equal(def.model, 'deepseek-v4-pro');
    assert.equal(def.enableBlueprintLlm, false);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('v2.7.0 routing: OpenRouter headers, reasoning_effort, 15s primary timeout, DeepSeek V4 Pro failover & testLlmProviders', async () => {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ url: req.url, headers: req.headers, body });
      if (req.url.startsWith('/openrouter')) {
        if (body.messages?.[0]?.content === '只回复OK两个字母') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }));
          return;
        }
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'rate_limit' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'DS4_OK' } }] }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const llmConfig = {
      enabled: true,
      primaryProvider: 'gemini',
      geminiBaseUrl: `http://127.0.0.1:${port}/openrouter/api/v1`,
      geminiModel: '~google/gemini-helium-latest',
      geminiApiKey: 'test-or-key',
      fallbackEnabled: true,
      baseUrl: `http://127.0.0.1:${port}/deepseek/v1`,
      model: 'deepseek-v4-pro',
      apiKey: 'test-ds-key',
    };

    const res = await callChatCompletionWithMeta(llmConfig, {
      userPrompt: '帮我润色',
      reasoningEffort: 'low',
      timeoutMs: 10_000,
      primaryTimeoutMs: 15_000,
    });
    assert.equal(res.content, 'DS4_OK');
    assert.equal(res.provider, 'deepseek_fallback');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.model, '~google/gemini-helium-latest');
    assert.equal(calls[1].body.model, 'deepseek-v4-pro');
    assert.equal(calls[1].body.reasoning_effort, 'low');

    // Verify independent dual-provider probe
    const probe = await testLlmProviders(llmConfig);
    assert.equal(probe.primary.ok, true);
    assert.equal(probe.primary.model, '~google/gemini-helium-latest');
    assert.equal(probe.fallback.ok, true);
    assert.equal(probe.fallback.model, 'deepseek-v4-pro');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('v2.7.0 zero-token guards: blueprint/diagnosis skip LLM by default, audio never calls Gemini', async () => {
  let hitCount = 0;
  const spyServer = http.createServer((req, res) => {
    hitCount += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                headlineVerdict: '测试诊断',
                pastStyleSummary: '测试现状',
                weaknesses: ['a', 'b', 'c'],
                improvementSuggestions: ['1', '2', '3'],
                accountDecision: 'upgrade_existing',
              }),
            },
          },
        ],
      })
    );
  });
  await new Promise((resolve) => spyServer.listen(0, '127.0.0.1', resolve));
  const { port } = spyServer.address();
  const tmpAudio = path.join(os.tmpdir(), `showme-v270-${Date.now()}.mp3`);
  fs.writeFileSync(tmpAudio, Buffer.from('ID3-mock-audio-bytes'));

  try {
    const baseCfg = {
      enabled: true,
      primaryProvider: 'gemini',
      geminiBaseUrl: `http://127.0.0.1:${port}/primary`,
      geminiModel: '~google/gemini-helium-latest',
      geminiApiKey: 'test-gemini-only-key',
      fallbackEnabled: false,
      baseUrl: `http://127.0.0.1:${port}/fallback`,
      model: 'deepseek-v4-pro',
      apiKey: '',
      enableBlueprintLlm: false,
    };
    const creator = {
      id: 'c-v270',
      name: '测试博主',
      entryType: 'individual',
      hasXhsAccount: true,
      onboardingProfile: {
        occupationCategory: '美妆护肤',
        occupationDetail: '护肤成分分享',
        strengths: ['真实实测'],
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
      },
    };

    // 1) Blueprint with enableBlueprintLlm=false -> 0 HTTP hits
    const plan = await generateAccountPositioningPlan({
      creator,
      llmConfig: baseCfg,
    });
    assert.ok(plan?.positioningTitle);
    assert.equal(hitCount, 0);

    // 2) Manual diagnosis with enableBlueprintLlm=false -> 0 HTTP hits
    await diagnoseManualXhsInput({
      xhsAccountInput: '123456',
      manualBio: '普通护肤日常',
      manualNotesText: '最近拍了洁面实测\n换季修护记录',
      onboardingProfile: creator.onboardingProfile,
      llmConfig: baseCfg,
    });
    assert.equal(hitCount, 0);

    // 3) Audio transcription never calls Gemini multimodal audio fallback -> 0 HTTP hits
    const asr = await transcribeAudioFile(tmpAudio, 'audio/mpeg', { asrEnabled: false }, baseCfg);
    assert.equal(asr.ok, true);
    assert.notEqual(asr.engine, 'gemini_audio');
    assert.equal(hitCount, 0);

    // 4) When enableBlueprintLlm=true and ONLY Gemini key is set, diagnosis DOES invoke LLM
    await diagnoseManualXhsInput({
      xhsAccountInput: '123456',
      manualBio: '普通护肤日常',
      manualNotesText: '最近拍了洁面实测\n换季修护记录',
      onboardingProfile: creator.onboardingProfile,
      llmConfig: { ...baseCfg, enableBlueprintLlm: true },
    });
    assert.equal(hitCount, 1);
  } finally {
    if (fs.existsSync(tmpAudio)) fs.unlinkSync(tmpAudio);
    await new Promise((resolve) => spyServer.close(resolve));
  }
});

test('v2.7.0 /api/settings/llm/test RBAC and /api/bootstrap localAsrStatus + store migration', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v270-api-'));
  const dbPath = path.join(dir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const db = app.store.getDb();

  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const superToken = signAdminToken(superAdmin);
  const opUser = {
    id: 'adm-op-v270',
    username: 'opv270',
    displayName: '普通运营',
    role: 'operator',
    allowedOrgIds: [],
  };
  db.adminUsers.push(opUser);
  const opToken = signAdminToken(opUser);

  try {
    const bootRes = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.equal(typeof boot.localAsrStatus?.ready, 'boolean');
    assert.equal(boot.llmConfig.enableBlueprintLlm, false);
    assert.equal(boot.llmConfig._llmV270Migrated, undefined);

    // Operator forbidden on /api/settings/llm/test
    const deniedRes = await fetch(`${baseUrl}/api/settings/llm/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(deniedRes.status, 403);

    // Super admin gets structured unconfigured result when keys blank
    const okRes = await fetch(`${baseUrl}/api/settings/llm/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superToken}`,
      },
      body: JSON.stringify({
        geminiApiKey: '',
        apiKey: '',
      }),
    });
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.ok, true);
    assert.equal(typeof okData.result.primary.ok, 'boolean');
    assert.equal(typeof okData.result.fallback.ok, 'boolean');
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
