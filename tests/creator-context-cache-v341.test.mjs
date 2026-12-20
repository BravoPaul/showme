import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { callChatCompletionWithMeta } from '../server/services/llmService.mjs';
import {
  getOrBuildCreatorContextCache,
  invalidateCreatorContextCache,
} from '../server/services/creatorContextCacheService.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v341-'));
  const dbPath = path.join(tmpDir, 'db.json');

  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const adminToken = signAdminToken(superAdmin);

  const req = async (urlPath, opts = {}, token = adminToken) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(opts.headers || {}),
      },
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };

  return {
    baseUrl,
    store: app.store,
    db,
    req,
    close: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('v3.4.1 Layer-1 & Layer-2 context cache compresses, persists, hits, invalidates, and respects org scope', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    srv.db.llmConfig = {
      ...(srv.db.llmConfig || {}),
      enabled: false,
      geminiApiKey: '',
      apiKey: '',
    };

    const creator = {
      id: 'c-v341-cat',
      name: '猫聪明（护肤版）',
      avatarText: '猫',
      avatarBg: '#E11D48',
      roleTitle: '护肤博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '油痘肌护肤/成分拆解',
      xhsAccountId: '49261844832',
      xhsHandle: '@猫聪明（护肤版）',
      hasXhsAccount: true,
      onboardingStatus: 'active',
      personaNotes: '说话实在不夸大疗效，偏成分党和油痘肌精简修护实测',
      onboardingProfile: {
        boundaries: { canShowFace: false, canRecordVoice: false, canShootWorkplace: false },
        bloggerGoals: { targetFans: '10万', targetMonthlyIncome: '3万', wantPrivateLive: false },
      },
      accountPlan: {
        positioningTitle: '油痘肌精简修护拆解师',
        whatWeBuild: '用不露脸桌面实拍帮新手做护肤减法',
        contentPillars: ['成分拆解', '避坑对比'],
      },
      memories: [{ id: 'm1', category: '表达习惯', content: '不喜欢夸张标题党' }],
    };
    srv.db.creators.push(creator);

    const topic = {
      id: 'top-v341-1',
      orgId: org.id,
      creatorId: creator.id,
      isAd: false,
      status: 'selected',
      title: '油痘肌精简晚间步骤',
      whyThisWorks: '评论区反复问怎么精简护肤',
      suggestedTitleHook: '晚间精简到3步够了',
      summary: '不露脸桌面实拍演示晚间精简顺序',
      createdAt: '2026-12-20 12:00',
      updatedAt: '2026-12-20 12:00',
    };
    srv.db.contentTopics.unshift(topic);
    srv.store.save();

    // 1) Layer-1 build & compression
    const first = await getOrBuildCreatorContextCache({ creator, org, db: srv.db });
    assert.equal(first.cacheHit, false);
    assert.equal(first.refreshed, true);
    assert.ok(first.entry.rawContextChars > first.entry.cachedContextChars);
    assert.ok(first.entry.savedPercent > 0);
    assert.ok(srv.db.creatorContextCaches[creator.id]);

    // 2) Layer-1 hit on unchanged data
    const second = await getOrBuildCreatorContextCache({ creator, org, db: srv.db });
    assert.equal(second.cacheHit, true);
    assert.equal(second.entry.sourceFingerprint, first.entry.sourceFingerprint);
    assert.equal(second.entry.compactContextText, first.entry.compactContextText);

    // 3) API Layer-2 result cache: first miss -> second hit -> forceRefresh bypasses Layer-2 while hitting Layer-1
    const sug1 = await srv.req(`/api/admin/topics/${topic.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(sug1.status, 200);
    assert.equal(sug1.json.suggestion.cacheMeta.resultCacheHit, false);
    assert.equal(sug1.json.suggestion.cacheMeta.contextCacheHit, true);

    const sug2 = await srv.req(`/api/admin/topics/${topic.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(sug2.status, 200);
    assert.equal(sug2.json.suggestion.cacheMeta.resultCacheHit, true);
    assert.equal(sug2.json.suggestion.cacheMeta.contextCacheHit, true);

    const sug3 = await srv.req(`/api/admin/topics/${topic.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post', forceRefresh: true }),
    });
    assert.equal(sug3.status, 200);
    assert.equal(sug3.json.suggestion.cacheMeta.resultCacheHit, false);
    assert.equal(sug3.json.suggestion.cacheMeta.contextCacheHit, true);

    // 4) GET context-cache endpoint
    const getCacheRes = await srv.req(`/api/admin/creators/${creator.id}/context-cache`);
    assert.equal(getCacheRes.status, 200);
    assert.equal(getCacheRes.json.cached, true);
    assert.equal(getCacheRes.json.entry.sourceFingerprint, first.entry.sourceFingerprint);

    // 5) Mutating creator persona via PATCH invalidates BOTH caches & changes fingerprint on rebuild
    const patchRes = await srv.req(`/api/admin/creators/${creator.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ personaNotes: '新增人设：更强调学生党百元平替视角' }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(srv.db.creatorContextCaches[creator.id], undefined);
    assert.equal(srv.db.topicOrchestrationCache[`${topic.id}:image_post`], undefined);

    const refreshRes = await srv.req(`/api/admin/creators/${creator.id}/context-cache/refresh`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(refreshRes.status, 200);
    assert.equal(refreshRes.json.ok, true);
    assert.notEqual(refreshRes.json.entry.sourceFingerprint, first.entry.sourceFingerprint);

    // 6) invalidateCreatorContextCache clears both layers directly
    invalidateCreatorContextCache(srv.db, creator.id);
    assert.equal(srv.db.creatorContextCaches[creator.id], undefined);

    // 7) Unauthorized org admin gets 403
    const otherAdmin = {
      id: 'admin-other-org',
      username: 'other_org',
      displayName: '其他机构管理员',
      role: 'org_admin',
      orgScopeIds: ['org-non-existent'],
      enabled: true,
    };
    srv.db.adminUsers.push(otherAdmin);
    srv.store.save();
    const otherAdminToken = signAdminToken(otherAdmin);
    const denied = await srv.req(`/api/admin/creators/${creator.id}/context-cache`, {}, otherAdminToken);
    assert.equal(denied.status, 403);
  } finally {
    await srv.close();
  }
});

test('v3.4.1 llmService sends stableContextBlock as leading system message and reads cachedTokens; repeat topic call makes 0 LLM calls', async () => {
  const receivedRequests = [];
  const mockLlm = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      receivedRequests.push(parsed);
      const isCompress = JSON.stringify(parsed.messages || []).includes('压缩专家');
      const content = isCompress
        ? '猫聪明专注油痘肌精简修护，表达实在不夸大；底线不露脸不出声仅居家；近30天发过洁面/修护/防晒；评论高频关注精简顺序与平替。'
        : JSON.stringify({
            contextSummary: '油痘肌精简修护博主，不露脸不出声。',
            noteGoal: '产出1篇晚间精简步骤图文笔记。',
            gapAnalysis: '缺少本次晚间3步桌面实拍图与真实文字体感。',
            complexity: 'simple',
            complexityReason: '单一桌面场景即可完成。',
            orchestratedSteps: [
              {
                stepNo: 1,
                title: '拍桌面3步合照',
                action: '居家桌面拍1张3步合照并打字写2句感受。',
                deliverable: '1张合照+2句文字',
              },
            ],
            titleDraft: '油痘肌晚间3步够了',
            angle: '从做减法讲真实体验',
            outlinePoints: ['步骤1', '步骤2', '步骤3'],
            coverDirection: '干净桌面极简大字',
            taskTitle: '拍1张晚间3步桌面图',
            taskInstruction: '居家桌面拍1张3步合照，打字写2句真实体验。',
            requireImage: true,
            minImages: 1,
            requireTextOrVoice: true,
            rewardTokens: 35,
          });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: {
            prompt_tokens: 180,
            completion_tokens: 60,
            prompt_tokens_details: { cached_tokens: 120 },
          },
        })
      );
    });
  });

  await new Promise((resolve) => mockLlm.listen(0, '127.0.0.1', resolve));
  const { port } = mockLlm.address();
  const srv = await startTempServer();
  try {
    const llmCfg = {
      enabled: true,
      primaryProvider: 'deepseek',
      fallbackEnabled: true,
      baseUrl: `http://127.0.0.1:${port}/v1`,
      apiKey: 'mock-key',
      model: 'deepseek-v4-pro',
    };
    const directMeta = await callChatCompletionWithMeta(llmCfg, {
      systemPrompt: '你是测试助手',
      stableContextBlock: '【已缓存原博主档案与近30天笔记摘要】\n固定测试前缀内容',
      userPrompt: '本篇目标：测试',
      maxTokens: 320,
      reasoningEffort: 'low',
      responseFormatJson: true,
    });
    assert.equal(directMeta.usage.cachedTokens, 120);
    assert.ok(receivedRequests[0].max_tokens >= 1536);
    assert.equal(receivedRequests[0].reasoning_effort, 'low');
    assert.deepEqual(receivedRequests[0].response_format, { type: 'json_object' });
    assert.equal(receivedRequests[0].messages.length, 3);
    assert.equal(receivedRequests[0].messages[0].role, 'system');
    assert.equal(receivedRequests[0].messages[1].role, 'system');
    assert.ok(receivedRequests[0].messages[1].content.includes('固定测试前缀内容'));
    assert.equal(receivedRequests[0].messages[2].role, 'user');

    // Now test end-to-end topic orchestration caching with mock LLM
    receivedRequests.length = 0;
    srv.db.llmConfig = llmCfg;
    const org = srv.db.organizations[0];
    const creator = {
      id: 'c-v341-llm',
      name: '猫聪明（护肤版）',
      avatarText: '猫',
      avatarBg: '#E11D48',
      roleTitle: '护肤博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '油痘肌护肤',
      xhsAccountId: '49261844832',
      hasXhsAccount: true,
      onboardingStatus: 'active',
      personaNotes: '实在不夸大',
    };
    const topic = {
      id: 'top-v341-llm',
      orgId: org.id,
      creatorId: creator.id,
      isAd: false,
      status: 'selected',
      title: '晚间精简三步法',
      whyThisWorks: '评论区常问',
      suggestedTitleHook: '晚间3步够了',
      summary: '做减法',
      createdAt: '2026-12-20 12:00',
      updatedAt: '2026-12-20 12:00',
    };
    srv.db.creators.push(creator);
    srv.db.contentTopics.unshift(topic);
    srv.store.save();

    // First call -> 0 blocking compression LLM call + 1 orchestrate = ONLY 1 LLM call!
    const r1 = await srv.req(`/api/admin/topics/${topic.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(r1.status, 200);
    assert.equal(r1.json.suggestion.usedLlm, true);
    assert.equal(r1.json.suggestion.cacheMeta.providerCachedTokens, 120);
    assert.equal(receivedRequests.length, 1);
    assert.equal(receivedRequests[0].reasoning_effort, 'low');
    assert.deepEqual(receivedRequests[0].response_format, { type: 'json_object' });
    // Orchestration call receives stableContextBlock as messages[1]
    assert.ok(receivedRequests[0].messages[1].content.includes('【已缓存原博主档案与近30天笔记摘要】'));

    // Second call -> Layer-2 result cache hit, 0 additional LLM calls!
    const r2 = await srv.req(`/api/admin/topics/${topic.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.json.suggestion.cacheMeta.resultCacheHit, true);
    assert.equal(receivedRequests.length, 1);
  } finally {
    await srv.close();
    await new Promise((resolve) => mockLlm.close(resolve));
  }
});
