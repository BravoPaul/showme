import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function startTestServer() {
  const dir = makeTempDir('showme-ops-review-');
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
    dbPath,
    dir,
    app,
    adminToken,
    async cleanup() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function adminReq(ctx, urlPath, method = 'GET', body = undefined) {
  const resp = await fetch(`${ctx.baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ctx.adminToken}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await resp.json();
  return { status: resp.status, data: json };
}

test('Dual-end Ops Review Workbench: blind-test queue priority, casual voice AI structuring, instant advance & Web bidirectional sync', async () => {
  const ctx = await startTestServer();
  try {
    // 1. Create blind-test org and 2 benchmark creators + 2 pending_confirm posts
    const orgRes = await adminReq(ctx, '/api/admin/organizations', 'POST', {
      orgName: '小红书对标盲测组',
      industry: '护肤成分测评',
      tierKey: 'flagship',
    });
    assert.equal(orgRes.status, 200);
    const blindOrgId = orgRes.data.org.id;

    const c1Res = await adminReq(ctx, '/api/admin/creators', 'POST', {
      name: '摸鱼的Ep',
      xhsHandle: '@摸鱼的Ep',
      niche: '平价修护护肤实测',
      orgId: blindOrgId,
    });
    const c2Res = await adminReq(ctx, '/api/admin/creators', 'POST', {
      name: '忧郁懒大王',
      xhsHandle: '@忧郁懒大王',
      niche: '敏皮修护锐评',
      orgId: blindOrgId,
    });
    assert.equal(c1Res.status, 200);
    assert.equal(c2Res.status, 200);

    const p1Res = await adminReq(ctx, '/api/admin/xhs-posts', 'POST', {
      creatorId: c1Res.data.creator.id,
      dateStr: '2026-12-19',
      title: '冷知识：修护乳真不需要买大几百的！！',
      body: '换季泛红真别乱叠猛药，精简修护就够了。',
      tagsText: '#修护乳 #平价护肤',
      imageUrls: ['/uploads/images/demo-slide-1.jpg', '/uploads/images/demo-slide-2.jpg'],
      publishStatus: 'pending_confirm',
    });
    const p2Res = await adminReq(ctx, '/api/admin/xhs-posts', 'POST', {
      creatorId: c2Res.data.creator.id,
      dateStr: '2026-12-19',
      title: '锐评二代特护霜，值不值得买一篇讲透！',
      body: '干敏皮冬天用还行，大油皮夏天就算了。',
      tagsText: '#特护霜 #敏皮护肤',
      imageUrls: ['/uploads/images/demo-slide-3.jpg'],
      publishStatus: 'pending_confirm',
    });
    assert.equal(p1Res.status, 200);
    assert.equal(p2Res.status, 200);

    // 2. Fetch Mini-Program ops-review queue: blind-test org is recommended & ordered 1 -> 2
    const q1 = await adminReq(ctx, '/api/admin/ops-review/queue', 'GET');
    assert.equal(q1.status, 200);
    assert.equal(q1.data.recommendedOrgId, blindOrgId);
    const blindPending = q1.data.pendingPosts.filter((p) => p.author.orgId === blindOrgId);
    assert.equal(blindPending.length, 2);
    assert.equal(blindPending[0].author.creatorName, '摸鱼的Ep');
    assert.equal(blindPending[1].author.creatorName, '忧郁懒大王');

    // 3. Upload casual voice feedback
    const fakeMp3Base64 = Buffer.from('ID3-mock-voice-review-payload-bytes').toString('base64');
    const voiceRes = await adminReq(ctx, '/api/admin/ops-review/voice', 'POST', {
      base64Data: fakeMp3Base64,
      filename: 'casual-review.mp3',
      mimeType: 'audio/mpeg',
      durationSec: 11,
    });
    assert.equal(voiceRes.status, 200);
    assert.ok(voiceRes.data.url.startsWith('/uploads/audio/'));

    // 4. Mark post 1 as needs_revision with casual spoken feedback -> immediately advances to post 2!
    const decide1 = await adminReq(
      ctx,
      `/api/admin/ops-review/posts/${p1Res.data.post.id}/decide`,
      'POST',
      {
        decision: 'needs_revision',
        source: 'miniprogram',
        feedbackAudioUrl: voiceRes.data.url,
        audioDurationSec: 11,
        rawTranscript:
          '嗯那个第一张封面字排得有点太满了，然后正文第二段AI味有点重，不像摸鱼平时说话的毒舌感，改得更口语一点',
      }
    );
    assert.equal(decide1.status, 200);
    assert.equal(decide1.data.post.publishStatus, 'pending_confirm');
    assert.equal(decide1.data.post.opsReview.decision, 'needs_revision');
    assert.equal(decide1.data.post.opsReview.feedbackAudioUrl, voiceRes.data.url);
    assert.ok(decide1.data.post.opsReview.aiStructured.aiTracePoints.length >= 1);
    assert.ok(decide1.data.post.opsReview.aiStructured.actionItems.length >= 1);

    // Remaining blind-test unreviewed queue now immediately starts at post 2 (忧郁懒大王)!
    const remainingBlind = decide1.data.pendingPosts.filter((p) => p.author.orgId === blindOrgId);
    assert.equal(remainingBlind.length, 1);
    assert.equal(remainingBlind[0].id, p2Res.data.post.id);

    // 5. Approve post 2 -> transitions to ready & leaves pending queue
    const decide2 = await adminReq(
      ctx,
      `/api/admin/ops-review/posts/${p2Res.data.post.id}/decide`,
      'POST',
      {
        decision: 'approve',
        source: 'miniprogram',
      }
    );
    assert.equal(decide2.status, 200);
    assert.equal(decide2.data.post.publishStatus, 'ready');
    const remainingAfter2 = decide2.data.pendingPosts.filter((p) => p.author.orgId === blindOrgId);
    assert.equal(remainingAfter2.length, 0);

    // 6. Web bootstrap sees exact opsReview state & Web recall puts post 2 back into Mini-Program pending queue!
    const boot = await adminReq(ctx, '/api/bootstrap', 'GET');
    assert.equal(boot.status, 200);
    const webP1 = boot.data.xhsPosts.find((p) => p.id === p1Res.data.post.id);
    assert.equal(webP1.opsReview.decision, 'needs_revision');

    const recallRes = await adminReq(
      ctx,
      `/api/admin/xhs-posts/${p2Res.data.post.id}/recall`,
      'POST',
      {}
    );
    assert.equal(recallRes.status, 200);

    const qAfterRecall = await adminReq(ctx, '/api/admin/ops-review/queue', 'GET');
    const blindAfterRecall = qAfterRecall.data.pendingPosts.filter(
      (p) => p.author.orgId === blindOrgId
    );
    assert.equal(blindAfterRecall.length, 1);
    assert.equal(blindAfterRecall[0].id, p2Res.data.post.id);

    // 7. Undo post 1 from Mini-Program -> puts post 1 right back into pending queue too!
    const undoRes = await adminReq(
      ctx,
      `/api/admin/ops-review/posts/${p1Res.data.post.id}/decide`,
      'POST',
      {
        decision: 'reset_pending',
        source: 'miniprogram',
      }
    );
    assert.equal(undoRes.status, 200);
    const blindAfterUndo = undoRes.data.pendingPosts.filter((p) => p.author.orgId === blindOrgId);
    assert.equal(blindAfterUndo.length, 2);
  } finally {
    await ctx.cleanup();
  }
});
