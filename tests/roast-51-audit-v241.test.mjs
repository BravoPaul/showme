import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { enrichCreatorForAdmin, resolveCreatorEntryType, sanitizeCreatorForMp } from '../server/sanitizers.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function startTestServer() {
  const dir = makeTempDir('showme-v241-');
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

test('v2.4.1 unit check: resolveCreatorEntryType never stamps legacy individual creators as org', () => {
  const legacyIndividual = {
    id: 'c-3',
    name: '苏禾',
    accountType: 'individual',
    orgId: undefined,
  };
  assert.equal(resolveCreatorEntryType(legacyIndividual), 'individual');
  assert.equal(sanitizeCreatorForMp(legacyIndividual).entryType, 'individual');
  assert.equal(enrichCreatorForAdmin(legacyIndividual, null).entryType, 'individual');

  const legacyOrgMember = {
    id: 'c-1',
    name: '林小满',
    accountType: 'org_member',
    orgId: 'org-1',
  };
  assert.equal(resolveCreatorEntryType(legacyOrgMember), 'org');
  assert.equal(sanitizeCreatorForMp(legacyOrgMember).entryType, 'org');
});

test('v2.4.1 E2E: legacy individual entryType, me occupation edit, unified claimed recall & 0-image manual verify guard + auto-dequeue', async () => {
  const env = await startTestServer();
  try {
    const loginRes = await jsonReq(env.baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(loginRes.status, 200);
    const superToken = loginRes.data.token;

    // 1. Legacy seed individual creator c-3 (苏禾) must resolve entryType='individual' in bootstrap & MP
    const bootRes = await jsonReq(env.baseUrl, '/api/bootstrap', { token: superToken });
    assert.equal(bootRes.status, 200);
    const suheAdmin = bootRes.data.creators.find((c) => c.id === 'c-3');
    assert.ok(suheAdmin);
    assert.equal(suheAdmin.entryType, 'individual');

    const suheMpLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_suhe_v241' },
    });
    assert.equal(suheMpLogin.status, 200);
    const suheToken = suheMpLogin.data.mpToken;
    const suheBind = await jsonReq(env.baseUrl, '/api/mp/auth/account-login', {
      method: 'POST',
      token: suheToken,
      body: { account: 'suhe', password: '123456' },
    });
    assert.equal(suheBind.status, 200);
    assert.equal(suheBind.data.creator.entryType, 'individual');

    const suheToday = await jsonReq(env.baseUrl, '/api/mp/today', { token: suheToken });
    assert.equal(suheToday.status, 200);
    assert.equal(suheToday.data.creator.entryType, 'individual');

    // 2. PATCH /api/mp/profile/preferences updates occupationCategory & occupationDetail
    const prefRes = await jsonReq(env.baseUrl, '/api/mp/profile/preferences', {
      method: 'PATCH',
      token: suheToken,
      body: {
        name: '苏禾',
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '独立精品咖啡与烘焙主理人',
        boundaries: { canShowFace: false, canRecordVoice: false, canShootWorkplace: false },
      },
    });
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.data.creator.onboardingProfile.occupationCategory, '餐饮/烘焙/生活服务');
    assert.equal(
      prefRes.data.creator.onboardingProfile.occupationDetail,
      '独立精品咖啡与烘焙主理人'
    );

    // 3. Bank 2 approved tasks for c-3 (Task 1 creates Post 1; Task 2 stays in Material Pool)
    const uploadRes = await jsonReq(env.baseUrl, '/api/mp/upload/base64', {
      method: 'POST',
      token: suheToken,
      body: { kind: 'images', base64Data: VALID_PNG_BASE64, filename: 'suhe-bake.png' },
    });
    assert.equal(uploadRes.status, 200);
    const imgUrl = uploadRes.data.url;

    const bundle1 = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', { token: suheToken });
    const t1 = bundle1.data.bundle.currentTask;
    assert.ok(t1);
    const sub1 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${t1.id}/submit`, {
      method: 'POST',
      token: suheToken,
      body: { imageUrls: [imgUrl], inputText: '今天现烤的巴斯克拉丝特别细腻，奶香味足' },
    });
    assert.equal(sub1.status, 200);
    const t2 = sub1.data.nextTask;
    assert.ok(t2);
    const sub2 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${t2.id}/submit`, {
      method: 'POST',
      token: suheToken,
      body: { imageUrls: [imgUrl], inputText: '手冲耶加雪菲用92度水温最不容易发涩' },
    });
    assert.equal(sub2.status, 200);

    const rev1 = await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${t1.id}/review`, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' },
    });
    assert.equal(rev1.status, 200);
    const rev2 = await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${t2.id}/review`, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' },
    });
    assert.equal(rev2.status, 200);

    const post1 = rev2.data.xhsPosts.find(
      (p) => p.creatorId === 'c-3' && p.publishStatus !== 'monitored_published'
    );
    assert.ok(post1);

    // 4. Dispatch post1 -> creator claims it -> PATCH publishStatus='pending_confirm' MUST recall claimed post
    const dispatchRes = await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${post1.id}`, {
      method: 'PATCH',
      token: superToken,
      body: { title: '现烤巴斯克口感实拍', publishStatus: 'ready' },
    });
    assert.equal(dispatchRes.status, 200);

    const claimRes = await jsonReq(env.baseUrl, `/api/mp/xhs-posts/${post1.id}/claim-publish`, {
      method: 'POST',
      token: suheToken,
      body: {},
    });
    assert.equal(claimRes.status, 200);
    assert.equal(claimRes.data.post.publishStatus, 'claimed');

    const recallClaimedRes = await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${post1.id}`, {
      method: 'PATCH',
      token: superToken,
      body: { publishStatus: 'pending_confirm' },
    });
    assert.equal(recallClaimedRes.status, 200);
    assert.equal(recallClaimedRes.data.post.publishStatus, 'pending_confirm');
    assert.ok(recallClaimedRes.data.post.recalledAt);

    // 5. 0-image empty draft cannot be blindly marked monitored_published without link or remark (400)
    const emptyPostRes = await jsonReq(env.baseUrl, '/api/admin/xhs-posts', {
      method: 'POST',
      token: superToken,
      body: {
        creatorId: 'c-4',
        title: '空图测试笔记标题',
        body: '测试正文内容',
        imageUrls: [],
        publishStatus: 'ready',
        notifyWecom: false,
      },
    });
    assert.equal(emptyPostRes.status, 200);
    const emptyPostId = emptyPostRes.data.post.id;
    const clearImgsRes = await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${emptyPostId}`, {
      method: 'PATCH',
      token: superToken,
      body: { imageUrls: [] },
    });
    assert.equal(clearImgsRes.status, 200);
    assert.equal(clearImgsRes.data.post.imageUrls.length, 0);

    const blindVerifyFail = await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${emptyPostId}`, {
      method: 'PATCH',
      token: superToken,
      body: { publishStatus: 'monitored_published' },
    });
    assert.equal(blindVerifyFail.status, 400);

    const verifyWithLinkOk = await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${emptyPostId}`, {
      method: 'PATCH',
      token: superToken,
      body: {
        publishStatus: 'monitored_published',
        publishedNoteUrl: '分享笔记 https://xhslink.com/a/verified999',
        reviewNote: '已人工核验主页已发',
      },
    });
    assert.equal(verifyWithLinkOk.status, 200);
    assert.equal(verifyWithLinkOk.data.post.publishedNoteUrl, 'https://xhslink.com/a/verified999');

    // 6. Manual ops verification on post1 (with images) ALSO auto-dequeues task 2 from Material Pool!
    const manualVerifyPost1 = await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${post1.id}`, {
      method: 'PATCH',
      token: superToken,
      body: {
        publishStatus: 'monitored_published',
        reviewNote: '人工巡检主页已发，首图点击高',
      },
    });
    assert.equal(manualVerifyPost1.status, 200);
    assert.equal(manualVerifyPost1.data.post.publishStatus, 'monitored_published');
    assert.equal(manualVerifyPost1.data.nextPostQueued, true);
    assert.ok(manualVerifyPost1.data.nextPost && manualVerifyPost1.data.nextPost.id !== post1.id);
    assert.deepEqual(manualVerifyPost1.data.nextPost.sourceTaskIds, [t2.id]);
  } finally {
    await env.cleanup();
  }
});
