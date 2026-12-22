import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { getTodayDateStr, ensureCreatorDailyData } from '../server/microTaskEngine.mjs';
import { signMpToken } from '../server/mpAuth.mjs';

async function startTestServer(seedFn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v310-'));
  const dbPath = path.join(dir, 'db.json');
  if (seedFn) {
    const initial = seedFn();
    fs.writeFileSync(dbPath, JSON.stringify(initial, null, 2));
  }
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
    superAdmin,
    adminToken,
    save: () => app.store.save(),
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
  const data = await resp.json().catch(() => ({}));
  return { status: resp.status, data };
}

test('v3.1.0 schema v15 migration + MCN vs enterprise_kos 32-task filler toggle', async () => {
  const ctx = await startTestServer();
  try {
    assert.ok(ctx.db.schemaVersion >= 15);
    assert.ok(Array.isArray(ctx.db.contentTopics));
    assert.ok(Array.isArray(ctx.db.adCampaigns));
    assert.ok(Array.isArray(ctx.db.externalViralPool));

    // Create MCN org
    const orgRes = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        orgName: '杭州亚优测试MCN',
        industry: '美妆达人孵化',
        tierKey: 'standard',
        billingModel: 'subscription_only',
        defaultOwnership: 'company_asset',
        orgType: 'mcn',
      },
    });
    assert.equal(orgRes.status, 200);
    const mcnOrg = orgRes.data.org;
    assert.equal(mcnOrg.orgType, 'mcn');
    assert.equal(mcnOrg.mcnFeatures.disableLegacyFiller, true);

    // Create MCN creator -> ensureCreatorDailyData must NOT generate 32 filler tasks
    const mcnCreatorRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        name: '亚优测试达人A',
        niche: '职场穿搭与通勤好物',
        orgId: mcnOrg.id,
        pendingPlan: false,
      },
    });
    assert.equal(mcnCreatorRes.status, 200);
    const mcnCreatorId = mcnCreatorRes.data.creator.id;
    const mcnCreator = ctx.db.creators.find((c) => c.id === mcnCreatorId);
    mcnCreator.onboardingStatus = 'active';
    const today = getTodayDateStr();
    await ensureCreatorDailyData(mcnCreator, mcnOrg, ctx.db, today);
    const mcnProdTasks = ctx.db.microTasks.filter(
      (t) => t.creatorId === mcnCreatorId && t.taskKind !== 'persona_discovery'
    );
    assert.equal(mcnProdTasks.length, 0, 'MCN creator should not receive 32-task legacy filler');

    // Existing enterprise_kos creator still gets filler tasks
    const kosOrg = ctx.db.organizations.find((o) => o.id !== mcnOrg.id && o.id !== 'org-individual');
    const kosCreatorRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        name: '传统KOS测试员',
        niche: '油痘肌护肤',
        orgId: kosOrg.id,
        pendingPlan: false,
      },
    });
    assert.equal(kosCreatorRes.status, 200);
    const kosCreator = ctx.db.creators.find((c) => c.id === kosCreatorRes.data.creator.id);
    kosCreator.onboardingStatus = 'active';
    await ensureCreatorDailyData(kosCreator, kosOrg, ctx.db, today);
    const kosTasks = ctx.db.microTasks.filter((t) => t.creatorId === kosCreator.id);
    assert.ok(kosTasks.length >= 1, 'enterprise_kos creator should keep legacy filler tasks');
  } finally {
    await ctx.cleanup();
  }
});

test('v3.1.0 dual-role org_manager RBAC + cross-org 403 + empty knowledgeBase', async () => {
  const ctx = await startTestServer();
  try {
    const mcnOrgRes = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        orgName: '亚优双角色MCN',
        industry: '生活方式达人',
        tierKey: 'seed',
        billingModel: 'subscription_only',
        defaultOwnership: 'company_asset',
        orgType: 'mcn',
      },
    });
    const mcnOrg = mcnOrgRes.data.org;
    const otherOrg = ctx.db.organizations.find(
      (o) => o.id !== mcnOrg.id && o.id !== 'org-individual'
    );

    const dualRes = await reqJson(ctx, '/api/admin/users', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        username: 'mcn_dual_boss',
        password: 'Password123!',
        displayName: '亚优主理人',
        role: 'org_manager',
        allowedOrgIds: [mcnOrg.id],
        canOperateWorkspace: true,
      },
    });
    assert.equal(dualRes.status, 200);
    assert.equal(dualRes.data.adminUser.canOperateWorkspace, true);
    const dualToken = signAdminToken(ctx.db.adminUsers.find((u) => u.id === dualRes.data.adminUser.id));

    const plainRes = await reqJson(ctx, '/api/admin/users', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        username: 'mcn_plain_boss',
        password: 'Password123!',
        displayName: '普通主理人',
        role: 'org_manager',
        allowedOrgIds: [mcnOrg.id],
        canOperateWorkspace: false,
      },
    });
    const plainToken = signAdminToken(ctx.db.adminUsers.find((u) => u.id === plainRes.data.adminUser.id));

    // Knowledge base remains empty for dual-role org_manager
    const bootRes = await reqJson(ctx, '/api/bootstrap', { token: dualToken });
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.data.knowledgeBase.operatorSopText, '');

    // Dual-role can access own org topics
    const dualTopics = await reqJson(ctx, '/api/admin/topics', { token: dualToken });
    assert.equal(dualTopics.status, 200);

    // Non-workspace org_manager gets 403 on topics
    const plainTopics = await reqJson(ctx, '/api/admin/topics', { token: plainToken });
    assert.equal(plainTopics.status, 403);

    // Dual-role gets 403 trying to create an ad campaign for another org
    const otherCreator = ctx.db.creators.find((c) => c.orgId === otherOrg.id && c.accountType !== 'platform_ai');
    if (otherCreator) {
      const crossOrgRes = await reqJson(ctx, '/api/admin/ad-campaigns', {
        method: 'POST',
        token: dualToken,
        body: {
          orgId: otherOrg.id,
          creatorIds: [otherCreator.id],
          adBrief: { brandName: '越权品牌', productName: '测试品' },
        },
      });
      assert.equal(crossOrgRes.status, 403);
    }
  } finally {
    await ctx.cleanup();
  }
});

test('v3.1.0 full pipeline: 3 topic sources, 1-post<=1-task 409, persona discovery, instant draft idempotency, ad blocker, public preview', async () => {
  const ctx = await startTestServer();
  try {
    const today = getTodayDateStr();
    const orgRes = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        orgName: '杭州亚优全链路',
        industry: '穿搭与居家好物',
        tierKey: 'flagship',
        billingModel: 'subscription_only',
        defaultOwnership: 'company_asset',
        orgType: 'mcn',
      },
    });
    const mcnOrg = orgRes.data.org;

    const c1Res = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '小鹿', niche: '梨形穿搭', orgId: mcnOrg.id, pendingPlan: false },
    });
    const c2Res = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '阿南', niche: '出租屋改造', orgId: mcnOrg.id, pendingPlan: false },
    });
    const c1 = ctx.db.creators.find((c) => c.id === c1Res.data.creator.id);
    const c2 = ctx.db.creators.find((c) => c.id === c2Res.data.creator.id);
    c1.onboardingStatus = 'active';
    c2.onboardingStatus = 'active';
    const mpOpenId = 'mp-openid-v310-xiaolu';
    const mpToken = signMpToken(mpOpenId);
    ctx.db.mpBindings = { ...(ctx.db.mpBindings || {}), [mpOpenId]: c1.id };
    c1.mpOpenId = mpOpenId;
    ctx.save();

    // Update monitoring keywords & benchmarks + memories CRUD
    const monRes = await reqJson(ctx, `/api/admin/creators/${c1.id}/monitoring`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: {
        monitorKeywords: ['梨形显瘦', '通勤西装'],
        benchmarkAccounts: [{ nickname: '穿搭小七', rawInput: 'xhs_xiaoqi', styleNote: '实拍对镜' }],
      },
    });
    assert.equal(monRes.status, 200);
    assert.equal(monRes.data.creator.monitorKeywords.length, 2);
    assert.equal(monRes.data.creator.benchmarkAccounts.length, 1);

    const memAdd = await reqJson(ctx, `/api/admin/creators/${c1.id}/memories`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { category: '表达习惯', content: '喜欢用大白话吐槽不合身版型' },
    });
    assert.equal(memAdd.status, 200);
    const memId = memAdd.data.memory.id;
    const memDel = await reqJson(ctx, `/api/admin/creators/${c1.id}/memories/${memId}`, {
      method: 'DELETE',
      token: ctx.adminToken,
    });
    assert.equal(memDel.status, 200);

    // Source 1: Internal review with manual fallback quotes
    const intRes = await reqJson(ctx, '/api/admin/topics/internal-review/generate', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        creatorId: c1.id,
        syncFromApi: false,
        manualNotesText: '160梨形女生选阔腿裤避坑指南',
        manualCommentsText: '小个子穿会不会拖地？\n胯宽选高腰还是中腰？',
      },
    });
    assert.equal(intRes.status, 200);
    assert.ok(intRes.data.created.length >= 1);

    // Source 2: External viral manual import + formula rewrite
    const syncRes = await reqJson(ctx, '/api/admin/topics/external-viral/sync', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        creatorId: c1.id,
        manualTitle: '3套显瘦10斤的早八通勤裤测评',
        manualSnippet: '实测腰围臀围对比，拒绝踩雷',
      },
    });
    assert.equal(syncRes.status, 200);
    assert.ok(syncRes.data.pool.length >= 1);
    const viralId = syncRes.data.pool[0].id;
    const extRes = await reqJson(ctx, '/api/admin/topics/external-viral/generate', {
      method: 'POST',
      token: ctx.adminToken,
      body: { creatorId: c1.id, viralItemIds: [viralId] },
    });
    assert.equal(extRes.status, 200);
    assert.equal(extRes.data.created.length, 1);

    // Source 3: Ad brief parse + multi-creator non-overlapping topics
    const parseRes = await reqJson(ctx, '/api/admin/ad-campaigns/parse-brief', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        rawBriefText: '品牌：轻雾家居 产品：凉感夏被 卖点：可机洗不结团 必带词：夏日好物 禁词：根治失眠 DDL：2026-12-30',
      },
    });
    assert.equal(parseRes.status, 200);

    const campRes = await reqJson(ctx, '/api/admin/ad-campaigns', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        orgId: mcnOrg.id,
        creatorIds: [c1.id, c2.id],
        rawBriefText: '品牌：轻雾家居 产品：凉感夏被',
        adBrief: {
          brandName: '轻雾家居',
          productName: '凉感夏被',
          sellingPoints: ['可机洗不结团'],
          mustIncludeKeywords: ['夏日好物'],
          forbiddenWords: ['根治失眠'],
          adTone: '真实自用',
          publishDeadline: '2026-12-30',
        },
      },
    });
    assert.equal(campRes.status, 200);
    assert.equal(campRes.data.topics.length, 2);
    const c1AdTopic = campRes.data.topics.find((t) => t.creatorId === c1.id);
    const c2AdTopic = campRes.data.topics.find((t) => t.creatorId === c2.id);
    assert.notEqual(c1AdTopic.angleType, c2AdTopic.angleType);

    // Plan Path B: video_script post + 1 bundled task
    const planRes = await reqJson(ctx, `/api/admin/topics/${c1AdTopic.id}/plan-post`, {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        dateStr: today,
        contentFormat: 'video_script',
        title: '夏被机洗实测不结团',
        contentPlan: {
          angle: '居家实测清爽体感',
          outlinePoints: ['展示机洗后平整度'],
        },
        needTask: true,
        taskTitle: '拍 2 张凉感夏被近景图',
        taskInstruction: '窗边自然光拍摄并录 1 句手感感受',
        requireImage: true,
        minImages: 1,
        requireTextOrVoice: true,
        rewardTokens: 40,
      },
    });
    assert.equal(planRes.status, 200);
    const plannedPost = planRes.data.post;
    const bundledTask = planRes.data.task;
    assert.equal(plannedPost.publishStatus, 'planned');
    assert.equal(plannedPost.contentFormat, 'video_script');
    assert.equal(bundledTask.isAd, true);

    // Hard lock: binding a 2nd task to the same planned post returns 409
    const dupTaskRes = await reqJson(ctx, `/api/admin/topics/${c1AdTopic.id}/plan-post`, {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        existingPostId: plannedPost.id,
        dateStr: today,
        contentFormat: 'video_script',
        needTask: true,
        taskTitle: '重复任务应被拒绝',
      },
    });
    assert.equal(dupTaskRes.status, 409);

    // MP today endpoint: sanitized briefContextForCreator, isAd prioritized, optional personaTask
    const mpToday = await reqJson(ctx, '/api/mp/micro-tasks/today', { token: mpToken });
    assert.equal(mpToday.status, 200);
    assert.equal(mpToday.data.bundle.isMcnMode, true);
    assert.equal(mpToday.data.bundle.currentTask.id, bundledTask.id);
    assert.ok(mpToday.data.bundle.currentTask.briefContextForCreator?.topicTitle);
    assert.equal(mpToday.data.bundle.currentTask.adBrief, undefined);
    const personaTask = mpToday.data.bundle.personaTask;
    assert.ok(personaTask && personaTask.taskKind === 'persona_discovery');

    // MP xhs endpoint hides planned posts
    const mpPostsBefore = await reqJson(ctx, '/api/mp/xhs-posts/today', { token: mpToken });
    assert.equal(mpPostsBefore.status, 200);
    assert.equal(
      (mpPostsBefore.data.posts || []).some((p) => p.id === plannedPost.id),
      false,
      'planned post must not be visible in MP'
    );

    // Skip persona discovery -> does NOT consume lastTaskSwapDate
    const prevSwapDate = c1.lastTaskSwapDate || '';
    const skipRes = await reqJson(ctx, `/api/mp/micro-tasks/${personaTask.id}/skip-persona`, {
      method: 'POST',
      token: mpToken,
      body: {},
    });
    assert.equal(skipRes.status, 200);
    assert.equal(c1.lastTaskSwapDate || '', prevSwapDate);
    const nextPersonaTask = skipRes.data.personaTask || skipRes.data.bundle?.personaTask;
    assert.ok(nextPersonaTask);

    // Submit persona discovery -> auto memory +15 tokens, never enters ops review queue
    const prevMemLen = (c1.memories || []).length;
    const prevBal = c1.tokenBalance || 0;
    const pSub = await reqJson(ctx, `/api/mp/micro-tasks/${nextPersonaTask.id}/submit`, {
      method: 'POST',
      token: mpToken,
      body: {
        inputText: '我平时说话比较直接，喜欢帮梨形女生省钱避坑，绝不夸大效果。',
        imageUrls: [],
      },
    });
    assert.equal(pSub.status, 200);
    assert.ok((c1.memories || []).length > prevMemLen);
    assert.equal(c1.tokenBalance, prevBal + (nextPersonaTask.rewardTokens || 15));

    const opsQueue = await reqJson(ctx, '/api/admin/ops-review/queue', { token: ctx.adminToken });
    assert.equal(opsQueue.status, 200);
    const queueIds = [
      ...(opsQueue.data.pendingTasks || []),
      ...(opsQueue.data.reviewedItems || []),
    ].map((t) => t.id);
    assert.equal(queueIds.includes(nextPersonaTask.id), false);

    // Submit bundled task & approve -> instant generatedPost draft + double-approve idempotency
    const tSub = await reqJson(ctx, `/api/mp/micro-tasks/${bundledTask.id}/submit`, {
      method: 'POST',
      token: mpToken,
      body: {
        imageUrls: ['/uploads/images/test-sample.jpg'],
        inputText: '凉感夏被洗完没结团，盖着很透气',
      },
    });
    assert.equal(tSub.status, 200);

    const approve1 = await reqJson(ctx, `/api/admin/micro-tasks/${bundledTask.id}/review`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { decision: 'approve' },
    });
    assert.equal(approve1.status, 200);
    assert.ok(approve1.data.generatedPost);
    assert.equal(approve1.data.generatedPost.id, plannedPost.id);
    assert.equal(approve1.data.generatedPost.publishStatus, 'pending_confirm');
    const postsAfter1 = ctx.db.xhsPosts.filter((p) => p.topicId === c1AdTopic.id).length;

    const approve2 = await reqJson(ctx, `/api/admin/micro-tasks/${bundledTask.id}/review`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { decision: 'approve' },
    });
    assert.equal(approve2.status, 200);
    const postsAfter2 = ctx.db.xhsPosts.filter((p) => p.topicId === c1AdTopic.id).length;
    assert.equal(postsAfter1, postsAfter2, 'double approve must not duplicate planned post');

    // AI partial rewrite
    const rwRes = await reqJson(ctx, `/api/admin/xhs-posts/${plannedPost.id}/ai-rewrite`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { instruction: '更口语化一些，适合夏天睡前看', targetSection: 'body' },
    });
    assert.equal(rwRes.status, 200);

    // Ad forbidden word hard-blocker on share & ready
    await reqJson(ctx, `/api/admin/xhs-posts/${plannedPost.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { body: '这条夏被能根治失眠，真的太厉害了 #夏日好物' },
    });
    const badShare = await reqJson(ctx, `/api/admin/xhs-posts/${plannedPost.id}/client-review/share`, {
      method: 'POST',
      token: ctx.adminToken,
      body: {},
    });
    assert.equal(badShare.status, 400);
    const badReady = await reqJson(ctx, `/api/admin/xhs-posts/${plannedPost.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { publishStatus: 'ready' },
    });
    assert.equal(badReady.status, 400);

    // Remove forbidden word -> issue shareToken -> login-free preview
    await reqJson(ctx, `/api/admin/xhs-posts/${plannedPost.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { body: '这条夏被睡着很清爽，可机洗不结团 #夏日好物' },
    });
    const okShare = await reqJson(ctx, `/api/admin/xhs-posts/${plannedPost.id}/client-review/share`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { expiresInHours: 48 },
    });
    assert.equal(okShare.status, 200);
    const token = okShare.data.shareToken;
    assert.ok(token);

    // Public preview without ANY auth token
    const pubRes = await reqJson(ctx, `/api/public/post-preview/${token}`);
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.data.brandName, '轻雾家居');
    assert.equal(pubRes.data.wecomUserId, undefined);
    assert.equal(pubRes.data.contactInfo, undefined);
    assert.equal(pubRes.data.adComplianceCheck, undefined);

    // SPA /preview/:token + /preview/assets/* fallback resolution
    const htmlRes = await fetch(`${ctx.baseUrl}/preview/${token}`);
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /text\/html|<!doctype html>/i);
    const jsMatch = htmlText.match(/src="\.\/(assets\/[^"]+\.js)"/);
    if (jsMatch) {
      const assetRes = await fetch(`${ctx.baseUrl}/preview/${jsMatch[1]}`);
      assert.equal(assetRes.status, 200);
      const ct = assetRes.headers.get('content-type') || '';
      assert.match(ct, /javascript/i, `expected JS content-type for /preview/${jsMatch[1]}, got ${ct}`);
      await assetRes.body?.cancel();
    }

    // client_reviewing post must still be hidden in MP
    const mpPostsReviewing = await reqJson(ctx, '/api/mp/xhs-posts/today', { token: mpToken });
    assert.equal((mpPostsReviewing.data.posts || []).some((p) => p.id === plannedPost.id), false);

    // Expired link -> 410
    const targetPost = ctx.db.xhsPosts.find((p) => p.id === plannedPost.id);
    targetPost.clientReview.expiresAt = new Date(Date.now() - 3600 * 1000).toISOString();
    ctx.save();
    const expiredRes = await reqJson(ctx, `/api/public/post-preview/${token}`);
    assert.equal(expiredRes.status, 410);

    // Revoke link -> 404
    const revRes = await reqJson(ctx, `/api/admin/xhs-posts/${plannedPost.id}/client-review/decision`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { action: 'revoke_link' },
    });
    assert.equal(revRes.status, 200);
    const afterRevoke = await reqJson(ctx, `/api/public/post-preview/${token}`);
    assert.equal(afterRevoke.status, 404);
  } finally {
    await ctx.cleanup();
  }
});
