import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { cleanXhsAccountInput, fetchAndDiagnoseXhsAccount } from '../server/services/justOneXhsService.mjs';
import { generateAccountPositioningPlan } from '../server/services/accountPlanEngine.mjs';
import { generateAiDraftXhsPostFromApproved } from '../server/microTaskEngine.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function startTestServer() {
  const dir = makeTempDir('showme-v23-');
  const dbPath = path.join(dir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    dbPath,
    dir,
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
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test('v2.3.0 unit checks: cleanXhsAccountInput, unfetched diagnosis, non-truncating plans & niche-clean slides', async () => {
  // 1. Clean pasted XHS share text
  assert.equal(
    cleanXhsAccountInput('【阿珍烘焙屋的个人主页 - 小红书】 https://xhslink.com/m/AbCdEf1234 复制后打开'),
    'https://xhslink.com/m/AbCdEf1234'
  );
  assert.equal(
    cleanXhsAccountInput('我的小红书号：26298171083，快来关注'),
    '26298171083'
  );

  // 2. Unfetched diagnosis must NOT show fake score or leak "JustOneAPI Token"
  // (Use an ID NOT present in local knowledge/datasets/ so it exercises the unfetched path)
  const unfetched = await fetchAndDiagnoseXhsAccount({
    rawInput: '99999999999',
    creator: { name: '阿珍', onboardingProfile: { occupationDetail: '巴斯克蛋糕店主理人' } },
    integrationConfig: { justOneApiToken: '' },
    llmConfig: null,
  });
  assert.equal(unfetched.scoreAvailable, false);
  assert.equal(unfetched.overallScore, 0);
  const unfetchedStr = JSON.stringify(unfetched);
  assert.equal(unfetchedStr.includes('JustOneAPI Token'), false);
  assert.equal(unfetchedStr.includes('JustOneAPI'), false);

  // 3. Non-truncating account plan formatting
  const bakingCreator = {
    id: 'c-bake-1',
    name: '阿珍烘焙屋',
    entryType: 'individual',
    hasXhsAccount: false,
    onboardingProfile: {
      occupationCategory: '餐饮/烘焙/生活服务',
      occupationDetail: '独立巴斯克蛋糕店主理人',
      strengths: ['本职工作有专业干货经验', '生活巧手（做饭/收纳/布置审美）'],
      boundaries: { canShowFace: false, canRecordVoice: false, canShootWorkplace: true },
    },
  };
  const plan = await generateAccountPositioningPlan({
    creator: bakingCreator,
    org: null,
    siblingCreators: [],
    llmConfig: null,
  });
  const planJson = JSON.stringify(plan);
  assert.equal(/阿珍烘(?!焙)/.test(planJson), false, 'Should not mechanically truncate name to 阿珍烘');
  assert.equal(/独立巴斯克蛋(?!糕)/.test(planJson), false, 'Should not truncate job title mid-word');
  assert.equal(/本职工作有专业干(?!货)/.test(planJson), false, 'Should not truncate strength mid-word');
  assert.ok(plan.positioningTitle.includes('巴斯克蛋糕'));

  // 4. Non-skincare AI draft post: preserves clean raw cover & zero skincare slide contamination
  const dbMock = {
    microTasks: [
      {
        id: 'mt-bake-1',
        creatorId: 'c-bake-1',
        dateStr: '2026-12-18',
        seqNo: 1,
        status: 'approved',
        submission: {
          imageUrls: [
            '/uploads/images/raw-cake-1.jpg',
            '/uploads/images/raw-cake-2.jpg',
            '/uploads/images/raw-cake-3.jpg',
          ],
          inputText: '刚出炉的流心巴斯克，切开完全不腻，用的是动物奶油和法国芝士',
        },
      },
    ],
    xhsPosts: [],
  };
  const post = await generateAiDraftXhsPostFromApproved({
    creator: {
      ...bakingCreator,
      xhsHandle: '@阿珍烘焙屋',
      niche: '手作巴斯克蛋糕 / 烘焙实拍',
    },
    org: null,
    db: dbMock,
    dateStr: '2026-12-18',
    forceRegenerate: true,
  });
  assert.equal(post.imageUrls[0], '/uploads/images/raw-cake-1.jpg', 'Slot 1 must preserve clean raw photo');
  assert.equal(post.rawCoverImageUrl, '/uploads/images/raw-cake-1.jpg');
  assert.equal(post.imageUrls.length, 4, 'Should fill 4th slide with niche-clean graphic');
  const postBodyAll = `${post.title} ${post.body} ${(post.tags || []).join(' ')}`;
  assert.equal(/(猛药|肤感|洗完脸|搓泥|混油敏皮|精简护肤)/.test(postBodyAll), false);
});

test('v2.3.0 E2E API: RBAC, org scoping, ASCII invite code, org clone 409, preferences PATCH, DELETE & recall', async () => {
  const srv = await startTestServer();
  try {
    // 1. Login as super_admin
    const superLogin = await jsonReq(srv.baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(superLogin.status, 200);
    const superToken = superLogin.data.token;

    // 2. Verify bootstrap strips loginPassword from creators
    const bootSuper = await jsonReq(srv.baseUrl, '/api/bootstrap', { token: superToken });
    assert.equal(bootSuper.status, 200);
    assert.ok(bootSuper.data.creators.length > 0);
    for (const c of bootSuper.data.creators) {
      assert.equal('loginPassword' in c, false, 'loginPassword must never be exposed in bootstrap');
    }

    // 3. Create a baking org -> pure ASCII inviteToken + non-skincare defaults
    const orgRes = await jsonReq(srv.baseUrl, '/api/admin/organizations', {
      method: 'POST',
      token: superToken,
      body: { orgName: '星辰手作烘焙连锁', industry: '手作烘焙/甜品' },
    });
    assert.equal(orgRes.status, 200);
    const bakeOrg = orgRes.data.org;
    assert.match(bakeOrg.inviteToken, /^[a-z0-9-]+$/, 'inviteToken must be pure ASCII');
    assert.equal(
      JSON.stringify(bakeOrg.seoKeywords).includes('油痘肌'),
      false,
      'Baking org must not get skincare default keywords'
    );

    // 4. PATCH org profile (selling points / keywords / forbidden words)
    const profRes = await jsonReq(srv.baseUrl, `/api/admin/organizations/${bakeOrg.id}/profile`, {
      method: 'PATCH',
      token: superToken,
      body: {
        coreSellingPoints: '法国芝士、每日现烤',
        seoKeywords: '手作巴斯克、探店实拍',
        forbiddenWords: '全网第一、最正宗',
      },
    });
    assert.equal(profRes.status, 200);
    assert.deepEqual(profRes.data.org.forbiddenWords, ['全网第一', '最正宗']);

    // 5. Create org-scoped operator restricted ONLY to bakeOrg
    const opRes = await jsonReq(srv.baseUrl, '/api/admin/users', {
      method: 'POST',
      token: superToken,
      body: {
        username: 'ops_bake',
        displayName: '烘焙审核员',
        password: 'password123',
        role: 'operator',
        allowedOrgIds: [bakeOrg.id],
      },
    });
    assert.equal(opRes.status, 200);
    const opUser = opRes.data.adminUser;
    assert.deepEqual(opUser.allowedOrgIds, [bakeOrg.id]);

    const opLogin = await jsonReq(srv.baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'ops_bake', password: 'password123' },
    });
    assert.equal(opLogin.status, 200);
    const opToken = opLogin.data.token;

    // 6. Operator RBAC checks: 403 on settings / KB / org mutations / wecom keys
    for (const [method, endpoint, body] of [
      ['POST', '/api/settings/llm', { enabled: false }],
      ['POST', '/api/settings/integrations', { asrEnabled: false }],
      ['POST', '/api/settings/wecom-app', { enabled: false }],
      ['POST', '/api/wecom/app/generate-keys', {}],
      ['PATCH', '/api/admin/knowledge-base', { operatorSopText: 'hack' }],
      ['POST', '/api/admin/organizations', { orgName: '越权机构' }],
      ['PATCH', `/api/admin/organizations/${bakeOrg.id}/invite-token`, { regenerate: true }],
      ['PATCH', `/api/admin/organizations/${bakeOrg.id}/profile`, { orgName: 'hack' }],
      ['DELETE', `/api/admin/users/${opUser.id}`, undefined],
    ]) {
      const r = await jsonReq(srv.baseUrl, endpoint, { method, token: opToken, body });
      assert.equal(r.status, 403, `Operator must receive 403 on ${method} ${endpoint}`);
    }

    // 7. Operator bootstrap is scoped to allowedOrgIds and hides secret configs
    const bootOp = await jsonReq(srv.baseUrl, '/api/bootstrap', { token: opToken });
    assert.equal(bootOp.status, 200);
    assert.equal(bootOp.data.llmConfig, null);
    assert.equal(bootOp.data.integrationConfig, null);
    assert.equal(bootOp.data.wecomAppConfig, null);
    assert.equal(bootOp.data.organizations.length, 1);
    assert.equal(bootOp.data.organizations[0].id, bakeOrg.id);
    assert.equal(bootOp.data.creators.length, 0);

    // 8. Two org employees onboard under bakeOrg; third with duplicate name gets 409
    const mp1 = await jsonReq(srv.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { devOpenId: 'mp-real-bake-1' },
    });
    const sub1 = await jsonReq(srv.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: mp1.data.mpToken,
      body: {
        entryType: 'org',
        orgCode: bakeOrg.inviteToken,
        name: '店员小周',
        hasXhsAccount: false,
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '主厨烘焙师',
        strengths: ['本职工作有专业干货经验'],
        boundaries: { canShowFace: false, canRecordVoice: false, canShootWorkplace: true },
      },
    });
    assert.equal(sub1.status, 200);
    const emp1Id = sub1.data.creator.id;

    // Duplicate name from different WeChat under same org -> 409!
    const mpDup = await jsonReq(srv.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { devOpenId: 'mp-real-bake-dup' },
    });
    const subDup = await jsonReq(srv.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: mpDup.data.mpToken,
      body: {
        entryType: 'org',
        orgCode: bakeOrg.inviteToken,
        name: '店员小周',
        hasXhsAccount: false,
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '前台店员',
        strengths: ['长得好看 / 上镜颜值在线'],
        boundaries: { canShowFace: true, canRecordVoice: true, canShootWorkplace: true },
      },
    });
    assert.equal(subDup.status, 409, 'Same-name already-bound org member must return 409');

    // Second distinct employee
    const mp2 = await jsonReq(srv.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { devOpenId: 'mp-real-bake-2' },
    });
    const sub2 = await jsonReq(srv.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: mp2.data.mpToken,
      body: {
        entryType: 'org',
        orgCode: bakeOrg.inviteToken,
        name: '店员小陈',
        hasXhsAccount: false,
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '门店主理人',
        strengths: ['嘴皮子溜 / 声音好听能唠'],
        boundaries: { canShowFace: true, canRecordVoice: true, canShootWorkplace: true },
      },
    });
    assert.equal(sub2.status, 200);
    const emp2Id = sub2.data.creator.id;

    // 9. Batch matrix plan generation -> distinct matrix roles!
    const matRes = await jsonReq(
      srv.baseUrl,
      `/api/admin/organizations/${bakeOrg.id}/generate-matrix-plans`,
      { method: 'POST', token: opToken, body: { includeActive: true } }
    );
    assert.equal(matRes.status, 200);
    const emp1After = matRes.data.creators.find((c) => c.id === emp1Id);
    const emp2After = matRes.data.creators.find((c) => c.id === emp2Id);
    assert.ok(emp1After.accountPlan.matrixRole);
    assert.ok(emp2After.accountPlan.matrixRole);
    assert.notEqual(
      emp1After.accountPlan.matrixRole,
      emp2After.accountPlan.matrixRole,
      'Batch matrix generation must assign distinct roles'
    );

    // 10. Admin directly activates org employee -> sets activatedByAdmin, NOT fake confirmedAt
    const actRes = await jsonReq(srv.baseUrl, `/api/admin/creators/${emp1Id}/account-plan`, {
      method: 'PATCH',
      token: opToken,
      body: { dispatchToCreator: true, activateDirectly: true },
    });
    assert.equal(actRes.status, 200);
    assert.equal(actRes.data.creator.accountPlan.activatedByAdmin, '烘焙审核员');
    assert.equal(Boolean(actRes.data.creator.accountPlan.confirmedAt), false);

    // 11. Individual onboarding -> registerBonus recorded in tokenLedger + wecomBound on xhs-posts/today + PATCH preferences
    const mpInd = await jsonReq(srv.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { devOpenId: 'mp-real-ind-1' },
    });
    const indSub = await jsonReq(srv.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: mpInd.data.mpToken,
      body: {
        entryType: 'individual',
        name: '阿珍',
        hasXhsAccount: false,
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '私房甜品主理人',
        strengths: ['生活巧手（做饭/收纳/布置审美）'],
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
      },
    });
    assert.equal(indSub.status, 200);
    assert.ok(indSub.data.creator.tokenBalance > 0);
    assert.equal(indSub.data.creator.tokenLedger.length, 1);

    await jsonReq(srv.baseUrl, '/api/mp/onboarding/unlock-blueprint', {
      method: 'POST',
      token: mpInd.data.mpToken,
      body: {},
    });
    await jsonReq(srv.baseUrl, '/api/mp/onboarding/respond-plan', {
      method: 'POST',
      token: mpInd.data.mpToken,
      body: { action: 'confirm' },
    });

    const xhsToday = await jsonReq(srv.baseUrl, '/api/mp/xhs-posts/today', {
      token: mpInd.data.mpToken,
    });
    assert.equal(xhsToday.status, 200);
    assert.equal(xhsToday.data.wecomBound, false);

    const prefRes = await jsonReq(srv.baseUrl, '/api/mp/profile/preferences', {
      method: 'PATCH',
      token: mpInd.data.mpToken,
      body: {
        xhsAccountId: '我的小红书号：99887766 快来关注',
        boundaries: { canRecordVoice: false },
      },
    });
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.data.creator.xhsAccountId, '99887766');
    assert.equal(prefRes.data.creator.onboardingProfile.boundaries.canRecordVoice, false);

    // 12. DELETE pending micro-task re-numbers remaining seqNo
    const bootBake = await jsonReq(srv.baseUrl, '/api/bootstrap', { token: opToken });
    const emp1Tasks = bootBake.data.microTasks
      .filter((t) => t.creatorId === emp1Id && t.status === 'pending')
      .sort((a, b) => a.seqNo - b.seqNo);
    assert.ok(emp1Tasks.length >= 2);
    const delTaskRes = await jsonReq(srv.baseUrl, `/api/admin/micro-tasks/${emp1Tasks[0].id}`, {
      method: 'DELETE',
      token: opToken,
    });
    assert.equal(delTaskRes.status, 200);
    const remainingTasks = delTaskRes.data.microTasks
      .filter((t) => t.creatorId === emp1Id && t.dateStr === emp1Tasks[0].dateStr)
      .sort((a, b) => a.seqNo - b.seqNo);
    assert.equal(remainingTasks[0].seqNo, 1);

    // 13. XHS post recall (ready -> pending_confirm)
    const postCreate = await jsonReq(srv.baseUrl, '/api/admin/xhs-posts', {
      method: 'POST',
      token: opToken,
      body: {
        creatorId: emp1Id,
        title: '今日巴斯克现烤出炉',
        body: '纯动物奶油现烤不腻，分享今日制作细节。',
        tagsText: '#巴斯克蛋糕 #手作烘焙',
        publishStatus: 'ready',
      },
    });
    assert.equal(postCreate.status, 200);
    assert.equal(postCreate.data.post.publishStatus, 'ready');
    const recallRes = await jsonReq(srv.baseUrl, `/api/admin/xhs-posts/${postCreate.data.post.id}`, {
      method: 'PATCH',
      token: opToken,
      body: { publishStatus: 'pending_confirm' },
    });
    assert.equal(recallRes.status, 200);
    assert.equal(recallRes.data.post.publishStatus, 'pending_confirm');
    assert.ok(recallRes.data.post.recalledAt);

    // 14. Super admin DELETE creator & DELETE operator user
    const delCreatorForbidden = await jsonReq(srv.baseUrl, `/api/admin/creators/${emp2Id}`, {
      method: 'DELETE',
      token: opToken,
    });
    assert.equal(delCreatorForbidden.status, 403);

    const delCreatorOk = await jsonReq(srv.baseUrl, `/api/admin/creators/${emp2Id}`, {
      method: 'DELETE',
      token: superToken,
    });
    assert.equal(delCreatorOk.status, 200);
    assert.equal(delCreatorOk.data.creators.some((c) => c.id === emp2Id), false);

    const delOpOk = await jsonReq(srv.baseUrl, `/api/admin/users/${opUser.id}`, {
      method: 'DELETE',
      token: superToken,
    });
    assert.equal(delOpOk.status, 200);
    assert.equal(delOpOk.data.adminUsers.some((u) => u.id === opUser.id), false);
  } finally {
    await srv.cleanup();
  }
});
