import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { getTodayDateStr } from '../server/microTaskEngine.mjs';
import {
  findBestPostForCreator,
  findLinkedPostsForTask,
  resolveLinkedTasksForPost,
} from '../src/components/ops/xhsPostHelpers.ts';

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v301-'));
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

test('v3.0.1 unit: findBestPostForCreator deterministic priority & historical fallback', () => {
  const today = '2026-12-20';
  const posts = [
    {
      id: 'p-hist-pub',
      creatorId: 'c-1',
      dateStr: '2026-12-18',
      publishStatus: 'monitored_published',
      updatedAt: '2026-12-18 18:00',
    },
    {
      id: 'p-hist-pending',
      creatorId: 'c-1',
      dateStr: '2026-12-19',
      publishStatus: 'pending_confirm',
      updatedAt: '2026-12-19 10:00',
    },
    {
      id: 'p-hist-ready',
      creatorId: 'c-1',
      dateStr: '2026-12-19',
      publishStatus: 'ready',
      updatedAt: '2026-12-19 12:00',
    },
    {
      id: 'p-today-pub',
      creatorId: 'c-2',
      dateStr: today,
      publishStatus: 'monitored_published',
      updatedAt: '2026-12-20 09:00',
    },
    {
      id: 'p-today-ready',
      creatorId: 'c-2',
      dateStr: today,
      publishStatus: 'ready',
      updatedAt: '2026-12-20 10:00',
    },
    {
      id: 'p-today-pending',
      creatorId: 'c-2',
      dateStr: today,
      publishStatus: 'pending_confirm',
      updatedAt: '2026-12-20 08:00',
    },
    {
      id: 'p-only-pub-today',
      creatorId: 'c-3',
      dateStr: today,
      publishStatus: 'monitored_published',
      updatedAt: '2026-12-20 08:00',
    },
    {
      id: 'p-only-hist-pending-c3',
      creatorId: 'c-3',
      dateStr: '2026-12-19',
      publishStatus: 'pending_confirm',
      updatedAt: '2026-12-19 20:00',
    },
  ];

  // Historical-only creator falls back to latest pending_confirm (not null!)
  assert.equal(findBestPostForCreator(posts, 'c-1', today)?.id, 'p-hist-pending');
  // Today creator prefers today pending_confirm over today ready and today published
  assert.equal(findBestPostForCreator(posts, 'c-2', today)?.id, 'p-today-pending');
  // Today published beats historical pending_confirm per rule 2
  assert.equal(findBestPostForCreator(posts, 'c-3', today)?.id, 'p-only-pub-today');
  // Zero-note creator returns null
  assert.equal(findBestPostForCreator(posts, 'c-none', today), null);
});

test('v3.0.1 unit: resolveLinkedTasksForPost & findLinkedPostsForTask support forward, reverse & missing IDs', () => {
  const tasks = [
    { id: 'mt-1', creatorId: 'c-1', seqNo: 1, title: 'Task 1', status: 'approved' },
    { id: 'mt-2', creatorId: 'c-1', seqNo: 2, title: 'Task 2', status: 'approved', consumedByPostId: 'p-1' },
  ];
  const post = { id: 'p-1', creatorId: 'c-1', title: 'Post 1', sourceTaskIds: ['mt-1', 'mt-archived'] };

  const resolved = resolveLinkedTasksForPost(post, tasks);
  assert.deepEqual(
    resolved.tasks.map((t) => t.id),
    ['mt-1', 'mt-2']
  );
  assert.deepEqual(resolved.missingTaskIds, ['mt-archived']);

  assert.deepEqual(
    findLinkedPostsForTask(tasks[0], [post]).map((p) => p.id),
    ['p-1']
  );
  assert.deepEqual(
    findLinkedPostsForTask(tasks[1], [post]).map((p) => p.id),
    ['p-1']
  );
  assert.deepEqual(findLinkedPostsForTask({ id: 'mt-free' }, [post]), []);
});

test('v3.0.1 API: optional task-note linkage, re-link/unlink release, cross-creator 400 & ai-generate fallback', async () => {
  const ctx = await startTestServer();
  try {
    const today = getTodayDateStr();
    const c1 = ctx.db.creators.find((c) => c.id === 'c-1');
    const c2 = ctx.db.creators.find((c) => c.id === 'c-2');
    assert.ok(c1 && c2);

    // Prepare 2 approved tasks for c1 (one historical 2026-12-19, one today) and 1 task for c2
    const taskHist = {
      id: 'mt-v301-hist',
      creatorId: c1.id,
      dateStr: '2026-12-19',
      seqNo: 901,
      title: '拍一张洗漱台晨间实拍',
      instruction: '自然光原图拍摄',
      status: 'approved',
      rewardTokens: 30,
      submission: { inputText: '晨间洗脸后清爽不拔干', imageUrls: [] },
      consumedByPostId: null,
    };
    const taskToday = {
      id: 'mt-v301-today',
      creatorId: c1.id,
      dateStr: today,
      seqNo: 902,
      title: '拍一张晚间面霜质地',
      instruction: '手背推开对比',
      status: 'approved',
      rewardTokens: 30,
      submission: { inputText: '晚间薄涂不糊脸', imageUrls: [] },
      consumedByPostId: null,
    };
    const taskOther = {
      id: 'mt-v301-other',
      creatorId: c2.id,
      dateStr: today,
      seqNo: 903,
      title: '别的博主的任务',
      instruction: '测试越权拒绝',
      status: 'approved',
      rewardTokens: 30,
      consumedByPostId: null,
    };
    ctx.db.microTasks.push(taskHist, taskToday, taskOther);
    ctx.app.store.save();

    // 1. Standalone note (no sourceTaskIds)
    const standaloneRes = await reqJson(ctx, '/api/admin/xhs-posts', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        creatorId: c1.id,
        dateStr: today,
        forceCreateNew: true,
        title: '独立笔记测试标题',
        body: '这是一篇不依赖任务的独立笔记正文内容。',
        sourceTaskIds: [],
        publishStatus: 'pending_confirm',
      },
    });
    assert.equal(standaloneRes.status, 200);
    assert.deepEqual(standaloneRes.data.post.sourceTaskIds, []);
    assert.ok(Array.isArray(standaloneRes.data.microTasks));

    // 2. Reject cross-creator task linkage on POST (400)
    const badPostRes = await reqJson(ctx, '/api/admin/xhs-posts', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        creatorId: c1.id,
        dateStr: today,
        forceCreateNew: true,
        title: '越权关联测试',
        body: '测试正文',
        sourceTaskIds: [taskOther.id],
        publishStatus: 'pending_confirm',
      },
    });
    assert.equal(badPostRes.status, 400);

    // 3. Reject cross-creator / missing task linkage on PATCH (400)
    const badPatchRes = await reqJson(ctx, `/api/admin/xhs-posts/${standaloneRes.data.post.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { sourceTaskIds: [taskOther.id] },
    });
    assert.equal(badPatchRes.status, 400);

    // 4. Link standalone note -> taskHist via PATCH (sets consumedByPostId)
    const linkRes = await reqJson(ctx, `/api/admin/xhs-posts/${standaloneRes.data.post.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { sourceTaskIds: [taskHist.id] },
    });
    assert.equal(linkRes.status, 200);
    assert.deepEqual(linkRes.data.post.sourceTaskIds, [taskHist.id]);
    assert.equal(
      linkRes.data.microTasks.find((t) => t.id === taskHist.id)?.consumedByPostId,
      standaloneRes.data.post.id
    );

    // 5. Re-link to taskToday -> releases taskHist.consumedByPostId back to null
    const relinkRes = await reqJson(ctx, `/api/admin/xhs-posts/${standaloneRes.data.post.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { sourceTaskIds: [taskToday.id] },
    });
    assert.equal(relinkRes.status, 200);
    assert.deepEqual(relinkRes.data.post.sourceTaskIds, [taskToday.id]);
    assert.equal(
      relinkRes.data.microTasks.find((t) => t.id === taskHist.id)?.consumedByPostId,
      null
    );
    assert.equal(
      relinkRes.data.microTasks.find((t) => t.id === taskToday.id)?.consumedByPostId,
      standaloneRes.data.post.id
    );

    // 6. Unlink -> releases taskToday.consumedByPostId back to null
    const unlinkRes = await reqJson(ctx, `/api/admin/xhs-posts/${standaloneRes.data.post.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { sourceTaskIds: [] },
    });
    assert.equal(unlinkRes.status, 200);
    assert.deepEqual(unlinkRes.data.post.sourceTaskIds, []);
    assert.equal(
      unlinkRes.data.microTasks.find((t) => t.id === taskToday.id)?.consumedByPostId,
      null
    );

    // 7. AI generate with explicit sourceTaskId & reject cross-creator sourceTaskId
    const badAiRes = await reqJson(ctx, '/api/admin/xhs-posts/ai-generate', {
      method: 'POST',
      token: ctx.adminToken,
      body: { creatorId: c1.id, dateStr: today, sourceTaskId: taskOther.id },
    });
    assert.equal(badAiRes.status, 400);

    const aiExplicitRes = await reqJson(ctx, '/api/admin/xhs-posts/ai-generate', {
      method: 'POST',
      token: ctx.adminToken,
      body: { creatorId: c1.id, dateStr: today, sourceTaskId: taskHist.id },
    });
    assert.equal(aiExplicitRes.status, 200);
    assert.deepEqual(aiExplicitRes.data.post.sourceTaskIds, [taskHist.id]);
    assert.equal(
      aiExplicitRes.data.microTasks.find((t) => t.id === taskHist.id)?.consumedByPostId,
      aiExplicitRes.data.post.id
    );

    // 8. Cross-date unconsumed approved fallback when today has zero approved tasks
    const taskYesterdayC2 = {
      id: 'mt-v301-c2-yest',
      creatorId: c2.id,
      dateStr: '2026-12-19',
      seqNo: 904,
      title: '昨日门店见闻记录',
      instruction: '随手拍图',
      status: 'approved',
      rewardTokens: 30,
      submission: { inputText: '昨天门店皮肤测试反馈很实在', imageUrls: [] },
      consumedByPostId: null,
    };
    ctx.db.microTasks.push(taskYesterdayC2);
    // Mark c2's today task as not approved so fallback triggers
    ctx.db.microTasks = ctx.db.microTasks.filter(
      (t) => !(t.creatorId === c2.id && t.dateStr === today && t.status === 'approved')
    );
    ctx.app.store.save();

    const aiFallbackRes = await reqJson(ctx, '/api/admin/xhs-posts/ai-generate', {
      method: 'POST',
      token: ctx.adminToken,
      body: { creatorId: c2.id, dateStr: today },
    });
    assert.equal(aiFallbackRes.status, 200);
    assert.deepEqual(aiFallbackRes.data.post.sourceTaskIds, [taskYesterdayC2.id]);
    assert.equal(
      aiFallbackRes.data.microTasks.find((t) => t.id === taskYesterdayC2.id)?.consumedByPostId,
      aiFallbackRes.data.post.id
    );
  } finally {
    await ctx.cleanup();
  }
});
