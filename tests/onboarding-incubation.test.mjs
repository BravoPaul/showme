import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createAppServer } from '../server/index.mjs';
import { handleWecom1v1Incoming } from '../server/wecomBotEngine.mjs';
import { ensureWecomGuidedQrPoster } from '../server/posterRender.mjs';
import { resolveLocalUploadPath, UPLOADS_ROOT } from '../server/mediaUpload.mjs';
import { callChatCompletionWithMeta } from '../server/services/llmService.mjs';

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-onboard-'));
  const dbPath = path.join(dir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    app,
    async cleanup() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function jsonReq(baseUrl, pathname, { method = 'GET', token = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

test('v2.1.0 onboarding incubation: 老阿姨 diagnosis, KB CRUD, dual-track unlock, instant AI revision, non-blocking home & boundary-aware tasks', async () => {
  const env = await startTestServer();
  try {
    // 0) Admin login & Knowledge Base CRUD
    const adminLogin = await jsonReq(env.baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    const kbPatch = await jsonReq(env.baseUrl, '/api/admin/knowledge-base', {
      method: 'PATCH',
      token: adminToken,
      body: {
        operatorSopText: '测试操盘老阿姨心法：前7篇禁硬广，标题卡20字内。',
        viralTemplates: [
          {
            id: 'vt-test-1',
            name: '内行避坑大实话',
            applicableIndustries: '全行业',
            hookFormula: '别花冤枉钱买XX',
            structureGuide: '实拍+3点大实话',
            enabled: true,
          },
        ],
      },
    });
    assert.equal(kbPatch.status, 200);
    assert.equal(kbPatch.data.knowledgeBase.viralTemplates.length, 1);

    // 1) Individual blogger login
    const mpIndLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_coffee', devOpenId: 'mp-dev-coffee-1' },
    });
    assert.equal(mpIndLogin.status, 200);
    const indToken = mpIndLogin.data.mpToken;

    // 2) Verify org code (valid vs invalid)
    const badOrg = await jsonReq(env.baseUrl, '/api/mp/onboarding/verify-org', {
      method: 'POST',
      token: indToken,
      body: { orgCode: 'non-existent-999' },
    });
    assert.equal(badOrg.status, 404);

    const goodOrg = await jsonReq(env.baseUrl, '/api/mp/onboarding/verify-org', {
      method: 'POST',
      token: indToken,
      body: { orgCode: 'shanye-2026' },
    });
    assert.equal(goodOrg.status, 200);
    assert.equal(goodOrg.data.org.orgName, '山野肌研所');

    // 3) Individual 0-start blogger submits Step 0 icebreaker with strict boundaries -> immediate 老阿姨 0-start report
    const submitRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: indToken,
      body: {
        entryType: 'individual',
        name: '阿豆',
        hasXhsAccount: false,
        contactPhone: '13800138000',
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '独立咖啡师',
        strengths: ['本职工作有专业干货经验', '很会挑东西 / 爱研究避坑省钱'],
        boundaries: {
          canShowFace: false,
          canRecordVoice: false,
          canShootWorkplace: false,
        },
      },
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.data.onboardingStatus, 'pending_plan');
    assert.equal(submitRes.data.creator.orgId, 'org-individual');
    assert.ok(submitRes.data.creator.xhsDiagnosis.overallScore >= 60);
    assert.ok(submitRes.data.creator.xhsDiagnosis.headlineVerdict.includes('全新起步'));
    const indCreatorId = submitRes.data.creator.id;

    // 4) Non-blocking home endpoint (allowPending=1) vs legacy gated default
    const gatedTasks = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', {
      token: indToken,
    });
    assert.equal(gatedTasks.data.bound, false);
    assert.equal(gatedTasks.data.onboardingIncomplete, true);

    const nonBlockingHome = await jsonReq(
      env.baseUrl,
      '/api/mp/micro-tasks/today?allowPending=1',
      { token: indToken }
    );
    assert.equal(nonBlockingHome.status, 200);
    assert.equal(nonBlockingHome.data.bound, true);
    assert.equal(nonBlockingHome.data.planningPending, true);

    // 5) Zero-PIN phone binding + WeCom subscribe mobile auto-match
    const phoneBind = await jsonReq(env.baseUrl, '/api/mp/onboarding/bind-wecom-phone', {
      method: 'POST',
      token: indToken,
      body: { phoneCode: 'mock_phone_13800138000' },
    });
    assert.equal(phoneBind.status, 200);
    assert.equal(phoneBind.data.mobile, '13800138000');

    const sentReplies = [];
    const sentCards = [];
    const mockTransport = {
      sendText: async (_to, text) => {
        sentReplies.push(text);
      },
      sendSmartCard: async (_to, opts) => {
        sentCards.push(opts);
        return { ok: true, mode: 'miniprogram_notice' };
      },
    };
    const db = env.app.store.getDb();
    const beforeCreatorCount = db.creators.length;

    await handleWecom1v1Incoming({
      msg: {
        FromUserName: 'wc_ghost_try',
        MsgType: 'text',
        Content: '入驻 shanye-2026 幽灵',
        MsgId: 'msg-ghost-1',
      },
      db,
      saveDb: () => env.app.store.save(),
      transport: mockTransport,
    });
    assert.equal(db.creators.length, beforeCreatorCount);

    const subRes = await handleWecom1v1Incoming({
      msg: {
        FromUserName: 'wc_adou_01',
        MsgType: 'event',
        Event: 'subscribe',
        CreateTime: String(Date.now()),
        _mockMemberInfo: { userid: 'wc_adou_01', name: '阿豆', mobile: '13800138000' },
      },
      db,
      saveDb: () => env.app.store.save(),
      transport: mockTransport,
    });
    assert.equal(subRes.autoMatchedByMobile, true);
    assert.equal(subRes.autoUnlockedBlueprint, true);
    assert.equal(db.wecomBindings.wc_adou_01, indCreatorId);
    const adouAfterSub = db.creators.find((c) => c.id === indCreatorId);
    assert.equal(adouAfterSub.onboardingStatus, 'plan_sent');
    assert.ok(sentCards.some((card) => card.title === '阿豆的专属内容官'));

    // 6) Individual unlocks hope blueprint (idempotent / refresh) -> instant AI+KB plan_sent with growth & monthly income hope + 3-min pact
    const unlockRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/unlock-blueprint', {
      method: 'POST',
      token: indToken,
      body: {},
    });
    assert.equal(unlockRes.status, 200);
    assert.equal(unlockRes.data.mode, 'instant_ai');
    assert.equal(unlockRes.data.onboardingStatus, 'plan_sent');
    const plan = unlockRes.data.creator.accountPlan;
    assert.ok(plan.growthAndIncomeHope.monthlyIncomeRange.includes('¥'));
    assert.ok(plan.growthAndIncomeHope.day30Target.length > 5);
    assert.ok(plan.collaborationPact.whatYouDoDaily.length >= 2);
    assert.ok(plan.collaborationPact.whatShowMeDoesForYou.length >= 3);

    // 6b) Individual 1-sentence revision -> instant AI re-generation (stays plan_sent!)
    const revRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/respond-plan', {
      method: 'POST',
      token: indToken,
      body: { action: 'request_revision', feedback: '希望多加一点平价挂耳咖啡避坑选题' },
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data.mode, 'instant_ai_revised');
    assert.equal(revRes.data.onboardingStatus, 'plan_sent');

    // 6c) Confirm plan -> unlocks boundary-enforced non-skincare daily micro-tasks
    const confirmRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/respond-plan', {
      method: 'POST',
      token: indToken,
      body: { action: 'confirm' },
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.data.onboardingStatus, 'active');

    const unlockedTasks = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today?allowPending=1', {
      token: indToken,
    });
    assert.equal(unlockedTasks.status, 200);
    assert.equal(unlockedTasks.data.bound, true);
    assert.equal(unlockedTasks.data.planningPending, false);
    const firstTask = unlockedTasks.data.bundle.currentTask;
    assert.ok(firstTask);
    const combinedText = `${firstTask.title} ${firstTask.instruction}`;
    assert.ok(!combinedText.includes('洗面奶'));
    assert.ok(!combinedText.includes('语音'));
    assert.ok(combinedText.includes('不露脸'));
    assert.ok(!combinedText.includes('门店'));

    // 7) Backfill newly registered Xiaohongshu ID
    const backfillRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/backfill-xhs', {
      method: 'POST',
      token: indToken,
      body: { xhsAccountId: 'coffee_adou_99', xhsHandle: '阿豆的家庭咖啡角' },
    });
    assert.equal(backfillRes.status, 200);
    assert.equal(backfillRes.data.creator.xhsAccountId, 'coffee_adou_99');

    // 8) Org Employee dual-track unlock -> enters human operator queue (org_human_review) + matrix differentiation
    const emp1Login = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_emp1', devOpenId: 'mp-dev-emp-1' },
    });
    const emp2Login = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_emp2', devOpenId: 'mp-dev-emp-2' },
    });
    const emp1Sub = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: emp1Login.data.mpToken,
      body: {
        entryType: 'org',
        orgCode: 'shanye-2026',
        name: '店长小周',
        hasXhsAccount: true,
        xhsAccountInput: '26298171083',
        occupationCategory: '美业/护肤/健康',
        occupationDetail: '资深皮肤管理师',
        strengths: ['本职工作有专业干货经验'],
        boundaries: { canShowFace: true, canRecordVoice: true, canShootWorkplace: true },
      },
    });
    const emp2Sub = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: emp2Login.data.mpToken,
      body: {
        entryType: 'org',
        orgCode: 'shanye-2026',
        name: '买手阿梨',
        hasXhsAccount: false,
        occupationCategory: '美业/护肤/健康',
        occupationDetail: '成分选品买手',
        strengths: ['很会挑东西 / 爱研究避坑省钱'],
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
      },
    });
    const orgUnlock = await jsonReq(env.baseUrl, '/api/mp/onboarding/unlock-blueprint', {
      method: 'POST',
      token: emp1Login.data.mpToken,
      body: {},
    });
    assert.equal(orgUnlock.status, 200);
    assert.equal(orgUnlock.data.mode, 'org_human_review');
    assert.equal(orgUnlock.data.onboardingStatus, 'pending_org_approval');

    const matrixRes = await jsonReq(
      env.baseUrl,
      '/api/admin/organizations/org-1/generate-matrix-plans',
      { method: 'POST', token: adminToken, body: {} }
    );
    assert.equal(matrixRes.status, 200);
    const cEmp1 = matrixRes.data.creators.find((c) => c.id === emp1Sub.data.creator.id);
    const cEmp2 = matrixRes.data.creators.find((c) => c.id === emp2Sub.data.creator.id);
    assert.notEqual(cEmp1.accountPlan.matrixRole, cEmp2.accountPlan.matrixRole);

    // Org employee direct activation (v2.2.0 default for org dispatchToCreator: true) -> active immediately with daily tasks!
    const emp1Activate = await jsonReq(env.baseUrl, `/api/admin/creators/${emp1Sub.data.creator.id}/account-plan`, {
      method: 'PATCH',
      token: adminToken,
      body: { dispatchToCreator: true },
    });
    assert.equal(emp1Activate.status, 200);
    assert.equal(emp1Activate.data.activatedDirectly, true);
    assert.equal(emp1Activate.data.creator.onboardingStatus, 'active');

    const emp1Today = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today?allowPending=1', {
      token: emp1Login.data.mpToken,
    });
    assert.equal(emp1Today.status, 200);
    assert.equal(emp1Today.data.planningPending, false);
    assert.ok(emp1Today.data.bundle.currentTask);

    // Org employee sent-for-review (activateDirectly: false) -> revision goes back to human operator ('revision_requested')
    await jsonReq(env.baseUrl, `/api/admin/creators/${emp2Sub.data.creator.id}/account-plan`, {
      method: 'PATCH',
      token: adminToken,
      body: { dispatchToCreator: true, activateDirectly: false },
    });
    const orgRev = await jsonReq(env.baseUrl, '/api/mp/onboarding/respond-plan', {
      method: 'POST',
      token: emp2Login.data.mpToken,
      body: { action: 'request_revision', feedback: '希望突出线下门店真实体验' },
    });
    assert.equal(orgRev.status, 200);
    assert.equal(orgRev.data.mode, 'org_human_review');
    assert.equal(orgRev.data.onboardingStatus, 'revision_requested');

    // 9) Pre-planned active org creator shortcut: employee submits org onboarding matching pre-created phone -> immediate active tasks!
    const preCreated = await jsonReq(env.baseUrl, '/api/admin/creators', {
      method: 'POST',
      token: adminToken,
      body: {
        name: '预规划员工小陈',
        orgId: 'org-1',
        contactInfo: '13900139001',
        niche: '门店实拍护肤答疑',
      },
    });
    assert.equal(preCreated.status, 200);
    const emp3Login = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_emp3', devOpenId: 'mp-dev-emp-3' },
    });
    const emp3Sub = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: emp3Login.data.mpToken,
      body: {
        entryType: 'org',
        orgCode: 'shanye-2026',
        name: '小陈',
        hasXhsAccount: false,
        contactPhone: '13900139001',
        occupationCategory: '美业/护肤/健康',
        occupationDetail: '门店顾问',
        strengths: ['本职工作有专业干货经验'],
        boundaries: { canShowFace: true, canRecordVoice: true, canShootWorkplace: true },
      },
    });
    assert.equal(emp3Sub.status, 200);
    assert.equal(emp3Sub.data.matchedPrePlannedOrgCreator, true);
    assert.equal(emp3Sub.data.onboardingStatus, 'active');
    assert.equal(emp3Sub.data.creator.id, preCreated.data.creator.id);
  } finally {
    await env.cleanup();
  }
});

test('v2.1.0 sharp guided long-press QR poster and Gemini -> DeepSeek dual-provider failover', async () => {
  // 1) Sharp guided QR poster test
  const qrDir = path.join(UPLOADS_ROOT, 'qrcodes');
  await fs.promises.mkdir(qrDir, { recursive: true });
  const testQrName = `test-qr-${Date.now()}.png`;
  const testQrPath = path.join(qrDir, testQrName);
  let posterPath = null;
  try {
    await sharp({
      create: { width: 300, height: 300, channels: 4, background: { r: 20, g: 20, b: 20, alpha: 1 } },
    })
      .png()
      .toFile(testQrPath);

    const posterUrl = await ensureWecomGuidedQrPoster(`/uploads/qrcodes/${testQrName}`);
    assert.ok(posterUrl.startsWith('/uploads/posters/wecom-longpress-'));
    posterPath = resolveLocalUploadPath(posterUrl);
    assert.ok(posterPath && fs.existsSync(posterPath));
    const meta = await sharp(posterPath).metadata();
    assert.equal(meta.width, 900);
    assert.equal(meta.height, 1320);
  } finally {
    if (fs.existsSync(testQrPath)) fs.unlinkSync(testQrPath);
    if (posterPath && fs.existsSync(posterPath)) fs.unlinkSync(posterPath);
  }

  // 2) Dual-provider failover test: Primary returns 503 -> automatic failover to Secondary returns 200
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/primary')) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'blocked' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: 'FALLBACK_OK' } }],
      })
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await callChatCompletionWithMeta(
      {
        enabled: true,
        primaryProvider: 'gemini',
        geminiBaseUrl: `http://127.0.0.1:${port}/primary`,
        geminiModel: 'gemini-2.5-flash',
        geminiApiKey: 'test-gemini-key',
        fallbackEnabled: true,
        baseUrl: `http://127.0.0.1:${port}/fallback`,
        model: 'deepseek-chat',
        apiKey: 'test-deepseek-key',
      },
      { userPrompt: 'ping', timeoutMs: 3000 }
    );
    assert.equal(res.content, 'FALLBACK_OK');
    assert.equal(res.provider, 'deepseek_fallback');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
