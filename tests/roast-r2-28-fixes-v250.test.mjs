import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import {
  buildCleanCoverHeadline,
  buildCleanXhsTitle,
  extractCompleteClause,
} from '../server/microTaskEngine.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function startTestServer() {
  const dir = makeTempDir('showme-v250-');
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

const VALID_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('v2.5.0 unit checks: clean non-truncated XHS titles, cover headlines & slide 3 snippets', () => {
  const t1 = buildCleanXhsTitle({
    leadQuote: '外行做巴斯克最容易踩的坑就是把奶油奶酪打发过度，烤出来容易开裂',
    kw: '巴斯克蛋糕',
    isSkincare: false,
  });
  assert.ok([...t1].length <= 20);
  assert.ok(!t1.endsWith('就是'), `Must not end with dangling particle: ${t1}`);

  const t2 = buildCleanXhsTitle({
    leadQuote: '补拍了巴斯克切开流心特写！220度烤22分钟，冷藏一晚后中间像半熟芝士一样丝滑',
    kw: '巴斯克蛋糕',
    isSkincare: false,
  });
  assert.ok([...t2].length <= 20);
  assert.ok(!/！2$/.test(t2), `Must not cut off mid-number: ${t2}`);

  const h1 = buildCleanCoverHeadline({
    leadQuote: '补拍了巴斯克切开流心特写！220度烤22分钟',
    kw: '巴斯克蛋糕',
    isSkincare: false,
  });
  assert.ok(!h1.includes('切开流心特') || h1.includes('切开流心特写'), `Must not chop mid-word: ${h1}`);

  const s1 = extractCompleteClause(
    '补拍了巴斯克切开流心特写！220度烤22分钟，冷藏一晚后中间像半熟芝士一样丝滑',
    34
  );
  assert.ok(!s1.endsWith('像半'), `Slide 3 snippet must not die mid-word: ${s1}`);
});

test('v2.5.0 E2E: dailyBaselineMet fix, orgName 409, med-aesthetics defaults, Step1 verify-org 409, admission escape, points redeem, pendingConfirmCount & Range 206', async () => {
  const env = await startTestServer();
  try {
    const loginRes = await jsonReq(env.baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(loginRes.status, 200);
    const superToken = loginRes.data.token;

    // 1. #12 & #13: Medical aesthetics org defaults + duplicate orgName 409
    const org1Res = await jsonReq(env.baseUrl, '/api/admin/organizations', {
      method: 'POST',
      token: superToken,
      body: {
        orgName: '老王医美连锁',
        industry: '医美连锁/轻医美',
        tierKey: 'standard',
      },
    });
    assert.equal(org1Res.status, 200);
    const org1 = org1Res.data.org;
    assert.ok(
      org1.coreSellingPoints.join(' ').includes('正规院线'),
      'Medical aesthetics org should not get generic skincare selling points'
    );
    assert.ok(!org1.coreSellingPoints.join(' ').includes('真实肤感'));

    const orgDupRes = await jsonReq(env.baseUrl, '/api/admin/organizations', {
      method: 'POST',
      token: superToken,
      body: {
        orgName: '老王医美连锁',
        industry: '医美连锁/轻医美',
        tierKey: 'standard',
      },
    });
    assert.equal(orgDupRes.status, 409);

    // 2. #25 & #3: Step 1 verify-org duplicate bound employee 409 + 10-digit phone 400
    const boundEmpLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_real_xiaoman_v25' },
    });
    const boundEmpToken = boundEmpLogin.data.mpToken;
    const bindXiaoman = await jsonReq(env.baseUrl, '/api/mp/auth/account-login', {
      method: 'POST',
      token: boundEmpToken,
      body: { account: 'xiaoman', password: '123456' },
    });
    assert.equal(bindXiaoman.status, 200);

    const impostorLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_impostor_v25' },
    });
    const impostorToken = impostorLogin.data.mpToken;
    const verifyDup = await jsonReq(env.baseUrl, '/api/mp/onboarding/verify-org', {
      method: 'POST',
      token: impostorToken,
      body: { orgCode: 'shanye-2026', name: '林小满' },
    });
    assert.equal(verifyDup.status, 409);

    const badPhoneRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: impostorToken,
      body: {
        entryType: 'individual',
        name: '小白小新',
        hasXhsAccount: false,
        contactPhone: '1380013800',
        occupationCategory: '自由职业/创业/居家',
        occupationDetail: '独立插画师',
        strengths: ['会讲大白话'],
        boundaries: { canShowFace: false, canRecordVoice: false, canShootWorkplace: false },
      },
    });
    assert.equal(badPhoneRes.status, 400);

    // 3. #14, #22, #23, #24: pending_approval stranger NOT locked out of /api/mp/today, skipped by matrix-plans, gets orgRemovedNotice on removal & resolves to individual blueprint
    const strangerLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_stranger_v25' },
    });
    const strangerToken = strangerLogin.data.mpToken;
    const strangerSubmit = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: strangerToken,
      body: {
        entryType: 'org',
        orgCode: org1.inviteToken,
        name: '陌生小赵',
        hasXhsAccount: false,
        contactPhone: '13912345678',
        occupationCategory: '美业/护肤/健康',
        occupationDetail: '咨询顾问',
        strengths: ['本职工作有专业干货经验'],
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
      },
    });
    assert.equal(strangerSubmit.status, 200);
    const strangerId = strangerSubmit.data.creator.id;
    assert.equal(strangerSubmit.data.creator.orgAdmissionStatus, 'pending_approval');

    // /api/mp/today returns bound: true so `pages/me` works instead of trapping user in prison
    const strangerMe = await jsonReq(env.baseUrl, '/api/mp/today', { token: strangerToken });
    assert.equal(strangerMe.status, 200);
    assert.equal(strangerMe.data.bound, true);

    // Matrix plan skips pending_approval stranger
    const matrixRes = await jsonReq(
      env.baseUrl,
      `/api/admin/organizations/${org1.id}/generate-matrix-plans`,
      {
        method: 'POST',
        token: superToken,
        body: { includeActive: false },
      }
    );
    assert.equal(matrixRes.status, 200);
    assert.equal(matrixRes.data.plannedCount, 0);
    assert.equal(matrixRes.data.skippedPendingApprovalCount, 1);

    // Remove stranger from org -> stamps orgRemovedNotice & orgRemovedDecision
    const removeRes = await jsonReq(
      env.baseUrl,
      `/api/admin/organizations/${org1.id}/members/${strangerId}/remove`,
      { method: 'POST', token: superToken, body: {} }
    );
    assert.equal(removeRes.status, 200);

    const afterRemoveToday = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', {
      token: strangerToken,
    });
    assert.equal(afterRemoveToday.status, 200);
    assert.equal(afterRemoveToday.data.orgRemovedDecision, true);
    assert.ok(afterRemoveToday.data.creator.orgRemovedNotice?.orgName === '老王医美连锁');

    // Resolve removal -> switch_individual generates blueprint cleanly
    const resolveInd = await jsonReq(env.baseUrl, '/api/mp/onboarding/resolve-org-removal', {
      method: 'POST',
      token: strangerToken,
      body: { action: 'switch_individual' },
    });
    assert.equal(resolveInd.status, 200);
    assert.equal(resolveInd.data.creator.orgRemovedNotice, null);
    assert.equal(resolveInd.data.creator.onboardingStatus, 'plan_sent');
    assert.ok(resolveInd.data.creator.accountPlan?.positioningTitle);

    // 4. #1, #8, #11, #17: dailyBaselineMet false while reviewing, Range 206, pendingConfirmCount & points redeem
    const azhenLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_azhen_v25' },
    });
    const azhenToken = azhenLogin.data.mpToken;
    const azhenSubmit = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: azhenToken,
      body: {
        entryType: 'individual',
        name: '阿珍烘焙v25',
        hasXhsAccount: false,
        contactPhone: '13800138025',
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '手作巴斯克蛋糕主理人',
        strengths: ['本职工作有专业干货经验'],
        boundaries: { canShowFace: false, canRecordVoice: false, canShootWorkplace: false },
      },
    });
    assert.equal(azhenSubmit.status, 200);
    await jsonReq(env.baseUrl, '/api/mp/onboarding/unlock-blueprint', {
      method: 'POST',
      token: azhenToken,
      body: {},
    });
    await jsonReq(env.baseUrl, '/api/mp/onboarding/respond-plan', {
      method: 'POST',
      token: azhenToken,
      body: { action: 'confirm' },
    });

    const uploadRes = await jsonReq(env.baseUrl, '/api/mp/upload/base64', {
      method: 'POST',
      token: azhenToken,
      body: { kind: 'images', base64Data: VALID_PNG_BASE64, filename: 'range-test.png' },
    });
    assert.equal(uploadRes.status, 200);
    const imgUrl = uploadRes.data.url;

    // #17 HTTP Range 206 Partial Content check
    const rangeResp = await fetch(`${env.baseUrl}${imgUrl}`, {
      headers: { Range: 'bytes=0-15' },
    });
    assert.equal(rangeResp.status, 206);
    assert.ok(String(rangeResp.headers.get('content-range') || '').startsWith('bytes 0-15/'));

    // Submit task 1 -> reviewing=1, approved=0 -> dailyBaselineMet MUST be false!
    const b1 = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', { token: azhenToken });
    const t1 = b1.data.bundle.currentTask;
    const sub1 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${t1.id}/submit`, {
      method: 'POST',
      token: azhenToken,
      body: { imageUrls: [imgUrl], inputText: '220度烤22分钟，巴斯克切开流心超丝滑' },
    });
    assert.equal(sub1.status, 200);
    const bAfterSub1 = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', {
      token: azhenToken,
    });
    assert.equal(bAfterSub1.data.bundle.doneCounts.reviewing, 1);
    assert.equal(bAfterSub1.data.bundle.doneCounts.approved, 0);
    assert.equal(
      bAfterSub1.data.bundle.dailyBaselineMet,
      false,
      'Individual creator with 0 approved tasks MUST NOT have dailyBaselineMet=true'
    );

    // Submit task 2 as well, then approve both -> post1 ready, task2 banked in Material Pool
    const t2 = sub1.data.nextTask;
    await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${t2.id}/submit`, {
      method: 'POST',
      token: azhenToken,
      body: { imageUrls: [imgUrl], inputText: '选纯动物淡奶油烤出来完全不发腻' },
    });
    await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${t1.id}/review`, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' },
    });
    const rev2 = await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${t2.id}/review`, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' },
    });
    const post1 = rev2.data.xhsPosts.find((p) => p.creatorId === azhenSubmit.data.creator.id);
    assert.ok(post1);

    await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${post1.id}`, {
      method: 'PATCH',
      token: superToken,
      body: { title: '巴斯克流心实拍避坑指南', publishStatus: 'ready' },
    });

    // #11 confirm-published consumes banked task2 -> pendingConfirmCount === 1
    const confPub = await jsonReq(env.baseUrl, `/api/mp/xhs-posts/${post1.id}/confirm-published`, {
      method: 'POST',
      token: azhenToken,
      body: { shareText: 'https://xhslink.com/a/v25test' },
    });
    assert.equal(confPub.status, 200);
    assert.equal(confPub.data.pendingConfirmCount, 1);

    const xhsToday = await jsonReq(env.baseUrl, '/api/mp/xhs-posts/today', { token: azhenToken });
    assert.equal(xhsToday.status, 200);
    assert.equal(xhsToday.data.pendingConfirmCount, 1);

    // #8 Points redemption: use 50 pts for extra persona refine + verify 2nd optimize in same month succeeds!
    const opt1 = await jsonReq(env.baseUrl, '/api/mp/onboarding/request-persona-optimize', {
      method: 'POST',
      token: azhenToken,
      body: { note: '第一次免费精修' },
    });
    assert.equal(opt1.status, 200);
    const optBlocked = await jsonReq(env.baseUrl, '/api/mp/onboarding/request-persona-optimize', {
      method: 'POST',
      token: azhenToken,
      body: { note: '第二次应被限额拦截' },
    });
    assert.equal(optBlocked.status, 429);

    // Grant balance enough to test both 50pt + 100pt redemption
    const db = env.app.store.getDb();
    const dbAzhen = db.creators.find((c) => c.id === azhenSubmit.data.creator.id);
    dbAzhen.tokenBalance = 180;

    const redeem50 = await jsonReq(env.baseUrl, '/api/mp/points/redeem', {
      method: 'POST',
      token: azhenToken,
      body: { perkKey: 'extra_persona_refine' },
    });
    assert.equal(redeem50.status, 200);
    assert.equal(redeem50.data.creator.tokenBalance, 130);
    assert.equal(redeem50.data.creator.extraPersonaRefineCredits, 1);

    // 2nd persona optimize now succeeds by consuming extraPersonaRefineCredits!
    const opt2 = await jsonReq(env.baseUrl, '/api/mp/onboarding/request-persona-optimize', {
      method: 'POST',
      token: azhenToken,
      body: { note: '使用积分兑换的额外精修' },
    });
    assert.equal(opt2.status, 200);
    assert.equal(opt2.data.creator.extraPersonaRefineCredits, 0);

    const redeem100 = await jsonReq(env.baseUrl, '/api/mp/points/redeem', {
      method: 'POST',
      token: azhenToken,
      body: { perkKey: 'hot_topic_pack' },
    });
    assert.equal(redeem100.status, 200);
    assert.equal(redeem100.data.creator.tokenBalance, 30);
    assert.equal(redeem100.data.redemption.status, 'pending_fulfill');
  } finally {
    await env.cleanup();
  }
});
