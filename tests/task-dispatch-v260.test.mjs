import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  generateAiDraftXhsPostFromApproved,
  sanitizeMicroTaskForCreator,
} from '../server/microTaskEngine.mjs';

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v260-'));
  const dbPath = path.join(dir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const db = app.store.getDb();
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const adminToken = signAdminToken(superAdmin);

  return {
    baseUrl,
    db,
    app,
    adminToken,
    async cleanup() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function reqJson(ctx, urlPath, { method = 'GET', body, token } = {}) {
  const resp = await fetch(`${ctx.baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await resp.json();
  return { status: resp.status, data };
}

test('v2.6.0: benchmark styles, niche-safe defaults, reserved XHS market stub, casual LLM brief polish, 3-layer dispatch & examples isolation', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Curated benchmark styles include real skincare accounts + cross-industry general presets
    const stylesRes = await reqJson(ctx, '/api/admin/benchmark-styles', {
      token: ctx.adminToken,
    });
    assert.equal(stylesRes.status, 200);
    assert.ok(stylesRes.data.styles.some((s) => s.handle === '@在野的护肤日历'));
    assert.ok(stylesRes.data.styles.some((s) => s.handle === '@摸鱼的Ep'));
    assert.ok(stylesRes.data.styles.some((s) => s.nicheGroup === 'general'));

    // 2. Create skincare & non-skincare creators and assert niche-safe default benchmark resolution
    const skinRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '小敏测', niche: '油痘肌护肤', xhsHandle: '@小敏测' },
    });
    const bakeRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '阿糕烘', niche: '手作巴斯克烘焙', xhsHandle: '@阿糕烘' },
    });
    assert.equal(skinRes.status, 200);
    assert.equal(bakeRes.status, 200);
    assert.equal(skinRes.data.creator.defaultBenchmarkBlogger, '@阿宁_护肤版');
    assert.equal(bakeRes.data.creator.defaultBenchmarkBlogger, '@门店真实选品体验官');
    assert.doesNotMatch(bakeRes.data.creator.defaultBenchmarkBlogger, /护肤|在野|阿宁|芝士/);

    // 3. Explicit PATCH default benchmark & keywords on creator
    const patchCreatorRes = await reqJson(ctx, `/api/admin/creators/${skinRes.data.creator.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: {
        defaultBenchmarkBlogger: '@在野的护肤日历',
        defaultBenchmarkStyle: '白底大字报嘴替风',
        defaultKeywords: ['换季修护', '精简护肤'],
      },
    });
    assert.equal(patchCreatorRes.status, 200);
    assert.equal(patchCreatorRes.data.creator.defaultBenchmarkBlogger, '@在野的护肤日历');
    assert.deepEqual(patchCreatorRes.data.creator.defaultKeywords, ['换季修护', '精简护肤']);

    // 4. Org manager RBAC guard + reserved XHS market recommendation stub
    const orgRes = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: { orgName: '测试机构V260', industry: '护肤', tierKey: 'seed' },
    });
    const mgrUser = {
      id: 'adm-mgr-v260',
      username: 'mgrv260',
      displayName: '机构经理',
      role: 'org_manager',
      allowedOrgIds: [orgRes.data.org.id],
    };
    ctx.db.adminUsers.push(mgrUser);
    const orgMgrToken = signAdminToken(mgrUser);
    const blockedMarket = await reqJson(ctx, '/api/admin/recommendations/xhs-market', {
      method: 'POST',
      token: orgMgrToken,
      body: { creatorId: skinRes.data.creator.id },
    });
    assert.equal(blockedMarket.status, 403);

    const marketRes = await reqJson(ctx, '/api/admin/recommendations/xhs-market', {
      method: 'POST',
      token: ctx.adminToken,
      body: { creatorId: skinRes.data.creator.id },
    });
    assert.equal(marketRes.status, 200);
    assert.equal(marketRes.data.status, 'reserved_stub');
    assert.equal(marketRes.data.dataSource, 'xhs_market_index_pending');
    assert.ok(marketRes.data.todoRef.includes('#P0-2'));
    assert.ok(Array.isArray(marketRes.data.suggestions.topics));
    assert.ok(marketRes.data.suggestions.topics.length >= 2);

    // 5. Casual speech / rambling brief -> deterministic structured fallback when LLM disabled
    ctx.db.llmConfig = { ...(ctx.db.llmConfig || {}), enabled: false };
    const blockedPolish = await reqJson(ctx, '/api/admin/micro-tasks/ai-polish-brief', {
      method: 'POST',
      token: orgMgrToken,
      body: { rawBrief: '随便说一句测试权限' },
    });
    assert.equal(blockedPolish.status, 403);

    const polishRes = await reqJson(ctx, '/api/admin/micro-tasks/ai-polish-brief', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        creatorId: skinRes.data.creator.id,
        rawBrief: '嗯那个今天让他拍一下洗完脸涂面霜的手背质地，学在野大实话口吻，关键词命中换季泛红、修护面霜。',
      },
    });
    assert.equal(polishRes.status, 200);
    assert.equal(polishRes.data.draft.polishedBy, 'rule_fallback');
    assert.equal(polishRes.data.draft.targetStyleBlogger, '@在野的护肤日历');
    assert.ok(polishRes.data.draft.title.length > 0);
    assert.ok(polishRes.data.draft.instruction.length > 0);
    assert.ok(polishRes.data.draft.targetKeywords.includes('换季泛红'));
    assert.ok(polishRes.data.draft.targetKeywords.includes('修护面霜'));

    // 6. Create task with 3-layer brief + examples (filtering unsafe URLs + capping 3) + saveBenchmarkAsDefault
    const createRes = await reqJson(ctx, '/api/admin/micro-tasks', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        targetScope: 'creator',
        creatorId: skinRes.data.creator.id,
        title: polishRes.data.draft.title,
        instruction: polishRes.data.draft.instruction,
        prioritizeFirst: true,
        saveBenchmarkAsDefault: true,
        briefLayers: {
          topic: '换季泛红精简修护',
          contentDirection: '对比厚重面霜和清爽乳液上脸差异',
          targetStyleBlogger: '@星期八约会_脂敏皮实测',
          styleNotes: '0滤镜原相机实测风',
          targetKeywords: ['换季泛红', '修护面霜', '敏肌避坑'],
        },
        examples: {
          text: '参考话术：我换季脸颊发烫时只涂这一步就够了。',
          imageUrls: [
            '/uploads/images/ex-1.jpg',
            'javascript:alert(1)',
            'https://example.com/ex-2.jpg',
            '/uploads/images/ex-3.jpg',
            '/uploads/images/ex-4.jpg',
          ],
        },
        rawOperatorBrief: '内部口语原话不要泄露给博主',
        rewardTokens: 40,
        requirements: {
          requireImage: true,
          minImages: 1,
          maxImages: 3,
          requireTextOrVoice: true,
          minChars: 8,
        },
        reviewRule: {
          mode: 'manual',
          criteriaPrompt: '内部核验标准不要泄露给博主',
        },
      },
    });
    assert.equal(createRes.status, 200);
    const createdTask = createRes.data.created[0];
    assert.equal(createdTask.briefLayers.targetStyleBlogger, '@星期八约会_脂敏皮实测');
    assert.deepEqual(createdTask.examples.imageUrls, [
      '/uploads/images/ex-1.jpg',
      'https://example.com/ex-2.jpg',
      '/uploads/images/ex-3.jpg',
    ]);
    const updatedCreator = createRes.data.creators.find((c) => c.id === skinRes.data.creator.id);
    assert.equal(updatedCreator.defaultBenchmarkBlogger, '@星期八约会_脂敏皮实测');

    // 7. PATCH task updates briefLayers & examples cleanly
    const patchTaskRes = await reqJson(ctx, `/api/admin/micro-tasks/${createdTask.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: {
        examples: {
          text: '更新后的示例文案',
          imageUrls: ['/uploads/images/ex-new.jpg'],
        },
      },
    });
    assert.equal(patchTaskRes.status, 200);
    assert.equal(patchTaskRes.data.task.examples.text, '更新后的示例文案');
    assert.deepEqual(patchTaskRes.data.task.examples.imageUrls, ['/uploads/images/ex-new.jpg']);

    // 8. Creator-facing sanitization exposes examples cleanly and NEVER leaks reviewRule/briefLayers/rawOperatorBrief
    const sanitized = sanitizeMicroTaskForCreator(patchTaskRes.data.task);
    assert.deepEqual(sanitized.examples, {
      text: '更新后的示例文案',
      imageUrls: ['/uploads/images/ex-new.jpg'],
    });
    assert.equal(sanitized.reviewRule, undefined);
    assert.equal(sanitized.briefLayers, undefined);
    assert.equal(sanitized.rawOperatorBrief, undefined);

    // 9. generateAiDraftXhsPostFromApproved uses briefLayers.targetKeywords in generated post tags
    const creatorObj = ctx.db.creators.find((c) => c.id === skinRes.data.creator.id);
    const taskObj = ctx.db.microTasks.find((t) => t.id === createdTask.id);
    taskObj.status = 'approved';
    taskObj.submission = {
      imageUrls: [],
      inputText: '换季泛红的时候停掉猛药只擦修护面霜状态稳很多。',
      submittedAt: '2026-12-20 12:00',
    };
    const post = await generateAiDraftXhsPostFromApproved({
      creator: creatorObj,
      org: null,
      db: ctx.db,
      sourceTask: taskObj,
      createNewPost: true,
    });
    assert.ok(post.tags.includes('#换季泛红'));
    assert.ok(post.tags.includes('#修护面霜'));
  } finally {
    await ctx.cleanup();
  }
});
