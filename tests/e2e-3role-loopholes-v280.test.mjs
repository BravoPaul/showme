import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { signMpToken } from '../server/mpAuth.mjs';
import { getTodayDateStr } from '../server/microTaskEngine.mjs';

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v280-'));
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

test('v2.8.0: P0-1 RBAC lockdown, org scope isolation & zero cross-org response leakage', async () => {
  const ctx = await startTestServer();
  try {
    const orgARes = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: { orgName: '机构A-V280', industry: '护肤', tierKey: 'seed' },
    });
    const orgBRes = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: { orgName: '机构B-V280', industry: '餐饮', tierKey: 'seed' },
    });
    assert.equal(orgARes.status, 200);
    assert.equal(orgBRes.status, 200);
    const orgA = orgARes.data.org;
    const orgB = orgBRes.data.org;

    const cARes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '博主A', orgId: orgA.id, niche: '油痘肌护肤', xhsHandle: '@博主A' },
    });
    const cBRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '博主B', orgId: orgB.id, niche: '家常菜', xhsHandle: '@博主B' },
    });
    assert.equal(cARes.status, 200);
    assert.equal(cBRes.status, 200);
    const cA = cARes.data.creator;
    const cB = cBRes.data.creator;

    const mgrUser = {
      id: 'adm-mgr-v280',
      username: 'mgrv280',
      displayName: '机构A主理人',
      role: 'org_manager',
      allowedOrgIds: [orgA.id],
    };
    const opAUser = {
      id: 'adm-op-a-v280',
      username: 'opav280',
      displayName: '仅机构A运营',
      role: 'operator',
      allowedOrgIds: [orgA.id],
    };
    ctx.db.adminUsers.push(mgrUser, opAUser);
    const mgrToken = signAdminToken(mgrUser);
    const opAToken = signAdminToken(opAUser);

    // 1. org_manager must receive 403 on all platform-ops write endpoints
    const mgrBlockedCalls = [
      [`/api/admin/organizations/${orgA.id}/generate-matrix-plans`, 'POST', {}],
      [`/api/admin/creators/${cA.id}/diagnose-xhs`, 'POST', {}],
      [`/api/admin/creators/${cA.id}`, 'PATCH', { name: '篡改名' }],
      [`/api/admin/creators/${cA.id}/unbind-mp`, 'POST', {}],
      [`/api/admin/creators/${cA.id}/nudge-wecom`, 'POST', {}],
      ['/api/admin/micro-tasks/bulk-review-mode', 'POST', { reviewMode: 'manual' }],
      ['/api/admin/micro-tasks/ai-draft', 'POST', { creatorId: cA.id }],
      ['/api/admin/micro-tasks', 'POST', { targetScope: 'creator', creatorId: cA.id, title: '越权派单', instruction: '测试' }],
    ];
    for (const [urlPath, method, body] of mgrBlockedCalls) {
      const r = await reqJson(ctx, urlPath, { method, body, token: mgrToken });
      assert.equal(r.status, 403, `org_manager should be 403 on ${method} ${urlPath}`);
    }

    // 2. Scoped operator (orgA only) must receive 403 on orgB resources
    const opBBlocked = [
      [`/api/admin/creators/${cB.id}`, 'PATCH', { name: '跨机构改名' }],
      [`/api/admin/creators/${cB.id}/unbind-mp`, 'POST', {}],
      [`/api/admin/creators/${cB.id}/nudge-wecom`, 'POST', {}],
      ['/api/admin/micro-tasks/ai-draft', 'POST', { creatorId: cB.id }],
      ['/api/admin/micro-tasks', 'POST', { targetScope: 'creator', creatorId: cB.id, title: '跨机构', instruction: '测试' }],
      [`/api/admin/creators/${cA.id}`, 'PATCH', { orgId: orgB.id }],
    ];
    for (const [urlPath, method, body] of opBBlocked) {
      const r = await reqJson(ctx, urlPath, { method, body, token: opAToken });
      assert.equal(r.status, 403, `scoped operator should be 403 on ${method} ${urlPath}`);
    }

    // 3. Responses for scoped operator must NOT leak orgB creators/tasks/posts
    const patchARes = await reqJson(ctx, `/api/admin/creators/${cA.id}`, {
      method: 'PATCH',
      token: opAToken,
      body: { bio: '机构A简介更新' },
    });
    assert.equal(patchARes.status, 200);
    assert.ok(patchARes.data.creators.every((c) => c.orgId === orgA.id));
    assert.ok(!patchARes.data.creators.some((c) => c.id === cB.id));
    if (Array.isArray(patchARes.data.microTasks)) {
      assert.ok(patchARes.data.microTasks.every((t) => t.creatorId !== cB.id));
    }

    // 4. Detaching creator from org updates entryType & ownershipType back to individual
    const detachRes = await reqJson(ctx, `/api/admin/creators/${cB.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { orgId: '' },
    });
    assert.equal(detachRes.status, 200);
    assert.equal(detachRes.data.creator.entryType, 'individual');
    assert.equal(detachRes.data.creator.ownershipType, 'individual_owned');
  } finally {
    await ctx.cleanup();
  }
});

test('v2.8.0: P0-2 ops-review undo guards released posts, cleans orphan drafts & P1-5 exposes examples', async () => {
  const ctx = await startTestServer();
  try {
    const cRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '审核撤回测', niche: '油痘肌护肤', xhsHandle: '@审核撤回测' },
    });
    const creator = cRes.data.creator;
    const mpToken = signMpToken({ openid: 'oid-v280-undo', creatorId: creator.id });
    ctx.db.mpBindings['oid-v280-undo'] = creator.id;
    creator.mpBoundOpenId = 'oid-v280-undo';

    // Create task with text + 4 images (1 unsafe javascript: URL) -> capped at 3 safe URLs
    const tRes = await reqJson(ctx, '/api/admin/micro-tasks', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        targetScope: 'creator',
        creatorId: creator.id,
        title: '拍面霜质地',
        instruction: '手背近景自然光拍 1 张',
        examples: {
          text: '参考自然光侧拍角度',
          imageUrls: [
            '/uploads/ex1.jpg',
            'javascript:alert(1)',
            '/uploads/ex2.jpg',
            '/uploads/ex3.jpg',
            '/uploads/ex4.jpg',
          ],
        },
      },
    });
    assert.equal(tRes.status, 200);
    const taskId = tRes.data.created[0].id;
    const taskObj = ctx.db.microTasks.find((t) => t.id === taskId);
    taskObj.seqNo = 1;
    taskObj.status = 'reviewing';
    taskObj.submission = {
      inputText: '刚洗完脸拍了手背面霜质地',
      imageUrls: ['/uploads/sub1.jpg'],
      submittedAt: '10:00',
    };

    // P1-5: ops-review queue exposes sanitized examples (<= 3 safe URLs)
    const queueRes = await reqJson(ctx, '/api/admin/ops-review/queue', {
      token: ctx.adminToken,
    });
    assert.equal(queueRes.status, 200);
    const queued = queueRes.data.pendingTasks.find((t) => t.id === taskId);
    assert.ok(queued);
    assert.equal(queued.examples.text, '参考自然光侧拍角度');
    assert.deepEqual(queued.examples.imageUrls, ['/uploads/ex1.jpg', '/uploads/ex2.jpg', '/uploads/ex3.jpg']);

    // Approve task -> creates pending_confirm linked post
    const approveRes = await reqJson(ctx, `/api/admin/ops-review/tasks/${taskId}/decide`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { decision: 'approve', rawTranscript: '不错，可以用' },
    });
    assert.equal(approveRes.status, 200);

    const orphanPostId = 'xhs-orphan-v280';
    ctx.db.xhsPosts.push({
      id: orphanPostId,
      creatorId: creator.id,
      dateStr: getTodayDateStr(),
      title: '待确认草稿',
      body: '测试正文',
      tags: ['#护肤'],
      coverUrl: '/uploads/sub1.jpg',
      imageUrls: ['/uploads/sub1.jpg'],
      sourceTaskIds: [taskId],
      publishStatus: 'pending_confirm',
    });

    // Undo while linked post is pending_confirm -> deletes orphan post
    const undoRes = await reqJson(ctx, `/api/admin/ops-review/tasks/${taskId}/decide`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { decision: 'reset_pending' },
    });
    assert.equal(undoRes.status, 200);
    assert.ok(undoRes.data.removedOrphanPostIds.includes(orphanPostId));
    assert.ok(!ctx.db.xhsPosts.some((p) => p.id === orphanPostId));

    // Re-approve, attach a released (ready) post -> canUndo must be false & undo returns 409
    const reApprove = await reqJson(ctx, `/api/admin/ops-review/tasks/${taskId}/decide`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { decision: 'approve' },
    });
    assert.equal(reApprove.status, 200);
    const releasedPost = {
      id: 'xhs-released-v280',
      creatorId: creator.id,
      dateStr: getTodayDateStr(),
      title: '已下发成稿',
      body: '正式下发正文',
      tags: ['#护肤'],
      coverUrl: '/uploads/sub1.jpg',
      imageUrls: ['/uploads/sub1.jpg'],
      sourceTaskIds: [taskId],
      publishStatus: 'ready',
    };
    ctx.db.xhsPosts.push(releasedPost);

    const queueAfterRelease = await reqJson(ctx, '/api/admin/ops-review/queue', {
      token: ctx.adminToken,
    });
    const reviewedItem = queueAfterRelease.data.reviewedItems.find((r) => r.id === taskId);
    assert.ok(reviewedItem);
    assert.equal(reviewedItem.canUndo, false);

    const blockedUndo = await reqJson(ctx, `/api/admin/ops-review/tasks/${taskId}/decide`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { decision: 'reset_pending' },
    });
    assert.equal(blockedUndo.status, 409);

    // Ensure MP token isn't broken after check
    assert.ok(mpToken);
  } finally {
    await ctx.cleanup();
  }
});

test('v2.8.0: P0-3 org deletion/removal purges unpublished posts & pending tasks, preserves published & tokens', async () => {
  const ctx = await startTestServer();
  try {
    const orgRes = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: { orgName: '解散机构V280', industry: '美妆', tierKey: 'seed' },
    });
    const org = orgRes.data.org;
    const cRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '留存员工', orgId: org.id, niche: '美妆', xhsHandle: '@留存员工' },
    });
    const creator = cRes.data.creator;
    ctx.db.creators.find((c) => c.id === creator.id).tokenBalance = 320;
    const today = getTodayDateStr();
    ctx.db.xhsPosts.push(
      {
        id: 'p-unpub-v280',
        creatorId: creator.id,
        dateStr: today,
        title: '未发机构稿',
        body: '待清理',
        publishStatus: 'ready',
      },
      {
        id: 'p-pub-v280',
        creatorId: creator.id,
        dateStr: today,
        title: '已发历史稿',
        body: '需保留',
        publishStatus: 'monitored_published',
      }
    );
    ctx.db.microTasks.push({
      id: 't-pend-v280',
      creatorId: creator.id,
      dateStr: today,
      seqNo: 1,
      title: '机构待做任务',
      status: 'pending',
    });

    const delRes = await reqJson(ctx, `/api/admin/organizations/${org.id}`, {
      method: 'DELETE',
      token: ctx.adminToken,
    });
    assert.equal(delRes.status, 200);

    const updated = ctx.db.creators.find((c) => c.id === creator.id);
    assert.equal(updated.entryType, 'individual');
    assert.equal(updated.orgAdmissionStatus, 'removed');
    assert.equal(updated.onboardingStatus, 'org_removed_decision');
    assert.equal(updated.tokenBalance, 320);
    assert.ok(updated.orgRemovedNotice);
    assert.ok(!ctx.db.xhsPosts.some((p) => p.id === 'p-unpub-v280'));
    assert.ok(ctx.db.xhsPosts.some((p) => p.id === 'p-pub-v280'));
    assert.ok(!ctx.db.microTasks.some((t) => t.id === 't-pend-v280'));
  } finally {
    await ctx.cleanup();
  }
});

test('v2.8.0: P1-1 whitelist pre-add Option A, P1-2 bulk skip unactivated, P1-3 & P0-5 multi standalone notes', async () => {
  const ctx = await startTestServer();
  try {
    const orgRes = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: { orgName: '白名单机构V280', industry: '口腔医疗', tierKey: 'seed' },
    });
    const org = orgRes.data.org;
    const mgrUser = {
      id: 'adm-mgr-wl-v280',
      username: 'mgrwlv280',
      displayName: '口腔主理人',
      role: 'org_manager',
      allowedOrgIds: [org.id],
    };
    ctx.db.adminUsers.push(mgrUser);
    const mgrToken = signAdminToken(mgrUser);

    // P1-1: org manager pre-adds whitelist employee -> approved admission, pending_plan, 0 tasks
    const preAddRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: mgrToken,
      body: { name: '林医生', contactInfo: '13800138099', orgId: org.id },
    });
    assert.equal(preAddRes.status, 200);
    const wlCreator = preAddRes.data.creator;
    assert.equal(wlCreator.orgAdmissionStatus, 'approved');
    assert.equal(wlCreator.onboardingStatus, 'pending_plan');
    assert.equal(
      ctx.db.microTasks.filter((t) => t.creatorId === wlCreator.id).length,
      0,
      'whitelist pending_plan creator must start with 0 pre-generated tasks'
    );

    // Employee scans QR & submits Step-0 icebreaker -> reuses whitelist record, no duplicate, pendingOrgApproval: false
    const empMpToken = signMpToken({ openid: 'oid-emp-wl-v280' });
    const obRes = await reqJson(ctx, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: empMpToken,
      body: {
        entryType: 'org',
        orgCode: org.inviteToken,
        name: '林医生',
        contactPhone: '13800138099',
        occupationCategory: '医生/医疗',
        occupationDetail: '正畸主治医生',
        strengths: ['案例扎实'],
        hasXhsAccount: false,
      },
    });
    assert.equal(obRes.status, 200);
    assert.equal(obRes.data.creator.id, wlCreator.id);
    assert.equal(obRes.data.pendingOrgApproval, false);
    assert.equal(obRes.data.creator.orgAdmissionStatus, 'approved');
    assert.equal(obRes.data.creator.onboardingStatus, 'pending_plan');
    assert.equal(
      ctx.db.creators.filter((c) => c.orgId === org.id && c.name === '林医生').length,
      1
    );

    // P1-2: bulk org dispatch must skip pending_plan creators and only hit active approved creators
    const activeRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '陈护士长', orgId: org.id, niche: '口腔科普', xhsHandle: '@陈护士长' },
    });
    assert.equal(activeRes.status, 200);
    const activeCreator = activeRes.data.creator;

    const bulkRes = await reqJson(ctx, '/api/admin/micro-tasks', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        targetScope: 'org',
        orgId: org.id,
        title: '拍诊室光影',
        instruction: '空镜拍 1 张前台光线',
      },
    });
    assert.equal(bulkRes.status, 200);
    assert.ok(bulkRes.data.created.some((t) => t.creatorId === activeCreator.id));
    assert.ok(!bulkRes.data.created.some((t) => t.creatorId === wlCreator.id));

    // P1-3 Option A + P0-5: dispatch two standalone ready notes with forceCreateNew to pending_plan creator
    const today = getTodayDateStr();
    const note1 = await reqJson(ctx, '/api/admin/xhs-posts', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        creatorId: wlCreator.id,
        dateStr: today,
        title: '独立笔记一',
        body: '第一篇正文',
        tags: ['#口腔'],
        publishStatus: 'ready',
      },
    });
    const note2 = await reqJson(ctx, '/api/admin/xhs-posts', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        creatorId: wlCreator.id,
        dateStr: today,
        title: '独立笔记二',
        body: '第二篇正文',
        tags: ['#正畸'],
        publishStatus: 'ready',
        forceCreateNew: true,
      },
    });
    assert.equal(note1.status, 200);
    assert.equal(note2.status, 200);
    assert.notEqual(note1.data.post.id, note2.data.post.id);

    const mpPostsRes = await reqJson(ctx, '/api/mp/xhs-posts/today', {
      token: empMpToken,
    });
    assert.equal(mpPostsRes.status, 200);
    assert.equal(mpPostsRes.data.posts.length, 2);
    const titles = mpPostsRes.data.posts.map((p) => p.title);
    assert.ok(titles.includes('独立笔记一'));
    assert.ok(titles.includes('独立笔记二'));
  } finally {
    await ctx.cleanup();
  }
});
