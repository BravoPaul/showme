import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { handleWecom1v1Incoming } from '../server/wecomBotEngine.mjs';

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

test('v2.0.0 onboarding incubation: org code, 0-start individual, zero-PIN WeCom, plan revision/confirm, boundary-aware tasks & XHS backfill', async () => {
  const env = await startTestServer();
  try {
    // 0) Admin login
    const adminLogin = await jsonReq(env.baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    // 1) Individual blogger login
    const mpIndLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_coffee', devOpenId: 'mp-dev-coffee-1' },
    });
    assert.equal(mpIndLogin.status, 200);
    assert.equal(mpIndLogin.data.bound, false);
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

    // 3) Individual 0-start blogger submits Step 0 icebreaker with strict boundaries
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
    assert.equal(submitRes.data.creator.hasXhsAccount, false);
    const indCreatorId = submitRes.data.creator.id;

    // 4) Daily micro-tasks are gated until plan confirmation
    const gatedTasks = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', {
      token: indToken,
    });
    assert.equal(gatedTasks.status, 200);
    assert.equal(gatedTasks.data.bound, false);
    assert.equal(gatedTasks.data.onboardingIncomplete, true);
    assert.equal(gatedTasks.data.onboardingStatus, 'pending_plan');

    // 5) Zero-PIN phone binding + WeCom subscribe mobile auto-match (no PIN needed!)
    const phoneBind = await jsonReq(env.baseUrl, '/api/mp/onboarding/bind-wecom-phone', {
      method: 'POST',
      token: indToken,
      body: { phoneCode: 'mock_phone_13800138000' },
    });
    assert.equal(phoneBind.status, 200);
    assert.equal(phoneBind.data.mobile, '13800138000');

    const sentReplies = [];
    const mockTransport = {
      sendText: async (_to, text) => {
        sentReplies.push(text);
      },
    };
    const db = env.app.store.getDb();
    const beforeCreatorCount = db.creators.length;

    // 5a) Legacy "入驻 shanye-2026 幽灵" should NOT create duplicate ghost creators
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

    // 5b) Subscribe event from new WeCom member matching mobile 13800138000 binds with ZERO PIN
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
    assert.equal(subRes.creator.id, indCreatorId);
    assert.equal(db.wecomBindings.wc_adou_01, indCreatorId);

    // 6) Admin dispatches Account Positioning Plan -> blogger requests revision -> admin re-dispatches -> blogger confirms
    const dispatch1 = await jsonReq(
      env.baseUrl,
      `/api/admin/creators/${indCreatorId}/account-plan`,
      {
        method: 'PATCH',
        token: adminToken,
        body: {
          positioningTitle: '不露脸原相机｜独立咖啡师的家用选豆避坑指南',
          whatWeBuild: '专注家用手冲咖啡选豆与平价器具避坑，不露脸只拍手部冲煮与桌面实拍。',
          dispatchToCreator: true,
        },
      }
    );
    assert.equal(dispatch1.status, 200);
    assert.equal(dispatch1.data.creator.onboardingStatus, 'plan_sent');
    assert.ok(dispatch1.data.creator.accountPlan.starterKit.bioLines.length >= 3);

    const revRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/respond-plan', {
      method: 'POST',
      token: indToken,
      body: { action: 'request_revision', feedback: '希望多加一点平价挂耳咖啡避坑选题' },
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data.onboardingStatus, 'revision_requested');

    const dispatch2 = await jsonReq(
      env.baseUrl,
      `/api/admin/creators/${indCreatorId}/account-plan`,
      {
        method: 'PATCH',
        token: adminToken,
        body: {
          positioningTitle: '不露脸原相机｜咖啡师家用豆与挂耳避坑日记',
          dispatchToCreator: true,
        },
      }
    );
    assert.equal(dispatch2.status, 200);
    assert.equal(dispatch2.data.creator.onboardingStatus, 'plan_sent');

    const confirmRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/respond-plan', {
      method: 'POST',
      token: indToken,
      body: { action: 'confirm' },
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.data.onboardingStatus, 'active');

    // 7) Verify boundary-enforced, non-skincare daily micro-tasks unlocked!
    const unlockedTasks = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', {
      token: indToken,
    });
    assert.equal(unlockedTasks.status, 200);
    assert.equal(unlockedTasks.data.bound, true);
    const firstTask = unlockedTasks.data.bundle.currentTask;
    assert.ok(firstTask);
    const combinedText = `${firstTask.title} ${firstTask.instruction}`;
    assert.ok(!combinedText.includes('洗面奶'), 'Non-skincare creator should not get skincare tasks');
    assert.ok(!combinedText.includes('语音'), 'canRecordVoice=false should not ask for voice');
    assert.ok(combinedText.includes('不露脸'), 'canShowFace=false should explicitly state no-face rule');
    assert.ok(!combinedText.includes('门店'), 'canShootWorkplace=false should not ask for storefront');

    // 8) Backfill newly registered Xiaohongshu ID
    const backfillRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/backfill-xhs', {
      method: 'POST',
      token: indToken,
      body: { xhsAccountId: 'coffee_adou_99', xhsHandle: '阿豆的家庭咖啡角' },
    });
    assert.equal(backfillRes.status, 200);
    assert.equal(backfillRes.data.creator.xhsAccountId, 'coffee_adou_99');
    assert.equal(backfillRes.data.creator.hasXhsAccount, true);

    // 9) Org Matrix Differentiation: two org employees get distinct matrix roles + manual old-account diagnosis works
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
    assert.equal(emp1Sub.status, 200);
    assert.equal(emp2Sub.status, 200);

    const matrixRes = await jsonReq(
      env.baseUrl,
      '/api/admin/organizations/org-1/generate-matrix-plans',
      { method: 'POST', token: adminToken, body: {} }
    );
    assert.equal(matrixRes.status, 200);
    assert.ok(matrixRes.data.updatedCount >= 2);
    const cEmp1 = matrixRes.data.creators.find((c) => c.id === emp1Sub.data.creator.id);
    const cEmp2 = matrixRes.data.creators.find((c) => c.id === emp2Sub.data.creator.id);
    assert.notEqual(
      cEmp1.accountPlan.matrixRole,
      cEmp2.accountPlan.matrixRole,
      'Org matrix employees must receive distinct matrix roles'
    );

    // Manual diagnosis fallback
    const manualDiag = await jsonReq(
      env.baseUrl,
      `/api/admin/creators/${emp1Sub.data.creator.id}/diagnose-xhs`,
      {
        method: 'POST',
        token: adminToken,
        body: {
          xhsAccountInput: '26298171083',
          manualBio: '爱生活爱分享',
          manualNotesText: '今天吃啥\n周末随拍\n日常记录',
        },
      }
    );
    assert.equal(manualDiag.status, 200);
    assert.equal(manualDiag.data.diagnosis.status, 'completed');
    assert.ok(manualDiag.data.diagnosis.weaknesses.length >= 2);
  } finally {
    await env.cleanup();
  }
});
