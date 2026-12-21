import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v360-'));
  const dbPath = path.join(tmpDir, 'db.json');

  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  db.llmConfig = { ...(db.llmConfig || {}), enabled: false };
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const adminToken = signAdminToken(superAdmin);

  const req = async (urlPath, opts = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
        ...(opts.headers || {}),
      },
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };

  return {
    baseUrl,
    store: app.store,
    db,
    req,
    close: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('v3.6.0 refinements: immutable pre-review per round, no-regenerate locks, append-to-10 cap, single benchmark input', async () => {
  const srv = await startTempServer();
  try {
    const creator = {
      id: 'cr-v360',
      orgId: srv.db.organizations[0]?.id || 'org-individual',
      orgName: srv.db.organizations[0]?.orgName || '测试机构',
      name: '林实测',
      xhsHandle: '@林实测',
      niche: '油痘肌护肤实测',
      onboardingStatus: 'active',
      onboardingProfile: {
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
      },
      benchmarkAccounts: [],
      monitorKeywords: [],
      tokenBalance: 0,
      tokenLedger: [],
    };
    srv.db.creators.push(creator);
    srv.store.save();

    // 1) Single-input benchmark creation (no separate nickname)
    const monRes = await srv.req(`/api/admin/creators/${creator.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({
        benchmarkAccounts: [
          {
            id: 'bm-1',
            rawInput: 'https://www.xiaohongshu.com/user/profile/5b2e1234567890abcdef1234',
          },
        ],
        autoSyncBenchmarks: false,
      }),
    });
    assert.equal(monRes.status, 200);
    assert.equal(monRes.json.creator.benchmarkAccounts.length, 1);
    assert.ok(monRes.json.creator.benchmarkAccounts[0].rawInput.includes('5b2e1234567890abcdef1234'));

    // 2) Topic generation appends up to daily 10-topic cap and returns 400 once full
    const g1 = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, isAd: false, count: 4 }),
    });
    assert.equal(g1.status, 200);
    assert.equal(g1.json.quota.used, 4);
    assert.equal(g1.json.quota.remaining, 6);

    const g2 = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, isAd: false, count: 4 }),
    });
    assert.equal(g2.status, 200);
    assert.equal(g2.json.quota.used, 8);
    assert.equal(g2.json.quota.remaining, 2);

    const g3 = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, isAd: false, count: 4 }),
    });
    assert.equal(g3.status, 200);
    assert.equal(g3.json.created.length, 2);
    assert.equal(g3.json.quota.used, 10);
    assert.equal(g3.json.quota.remaining, 0);

    const g4 = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, isAd: false, count: 2 }),
    });
    assert.equal(g4.status, 400);
    assert.ok(g4.json.error.includes('10'));

    // Deleting 1 candidate frees 1 slot
    const delId = g3.json.created[0].id;
    const delRes = await srv.req(`/api/admin/topics/${delId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);

    const g5 = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, isAd: false, count: 4 }),
    });
    assert.equal(g5.status, 200);
    assert.equal(g5.json.created.length, 1);
    assert.equal(g5.json.quota.used, 10);

    // 3) AI pre-review locks per submission round, unlocks on new submission round, accepts text-only without voice
    const task = {
      id: 'mt-v360-1',
      creatorId: creator.id,
      dateStr: '2026-12-21',
      seqNo: 1,
      title: '对比实拍与感受',
      instruction: '拍 2 张产品实拍图并写下真实涂抹感受。',
      requirements: {
        requireImage: true,
        minImages: 2,
        maxImages: 3,
        requireTextOrVoice: true,
        minChars: 6,
      },
      orchestration: {
        acceptanceCriteria: [
          {
            id: 'ac-img',
            category: 'image',
            title: '产品实拍图',
            requirement: '上传至少 2 张清晰实拍图',
            aiCheckable: false,
          },
          {
            id: 'ac-feel',
            category: 'feeling',
            title: '真实上脸感受',
            requirement: '讲清涂抹后的吸收和肤感（打字或语音等价）',
            aiCheckable: true,
          },
        ],
      },
      rewardTokens: 35,
      status: 'reviewing',
      submission: {
        imageUrls: ['/uploads/a.jpg', '/uploads/b.jpg'],
        inputText: '涂上脸几秒钟就吸收了，晚上用完全不粘腻，也没闷出新痘痘，挺舒服的。',
        submittedAt: '2026-12-21 10:00:00',
      },
      createdAt: '2026-12-21 09:00:00',
    };
    srv.db.microTasks.push(task);
    srv.store.save();

    const pre1 = await srv.req(`/api/admin/micro-tasks/${task.id}/ai-pre-review`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(pre1.status, 200);
    assert.equal(pre1.json.task.aiPreReview.suggestedDecision, 'approve');
    assert.equal(pre1.json.task.aiPreReview.submissionAt, '2026-12-21 10:00:00');

    // Re-running on same submission round => 409 locked
    const pre1Lock = await srv.req(`/api/admin/micro-tasks/${task.id}/ai-pre-review`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(pre1Lock.status, 409);

    // Blogger resubmits round 2 (missing 1 photo) => pre-review allowed again & rejects for missing photo
    task.submission = {
      imageUrls: ['/uploads/only-one.jpg'],
      inputText: '这次只拍了一张，涂抹感受还是挺清爽的。',
      submittedAt: '2026-12-21 11:00:00',
    };
    srv.store.save();

    const pre2 = await srv.req(`/api/admin/micro-tasks/${task.id}/ai-pre-review`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(pre2.status, 200);
    assert.equal(pre2.json.task.aiPreReview.suggestedDecision, 'reject');
    assert.equal(pre2.json.task.aiPreReview.submissionAt, '2026-12-21 11:00:00');

    // 4) Already-drafted post blocks /ai-generate overwrite with 409
    const draftedPost = {
      id: 'xp-v360-1',
      creatorId: creator.id,
      dateStr: '2026-12-21',
      title: '已成稿标题',
      body: '已经生成的正文内容',
      tags: ['#护肤'],
      imageUrls: ['/uploads/a.jpg'],
      publishStatus: 'pending_confirm',
      candidateGenerationStatus: 'ready',
      styleCandidates: [
        {
          id: 'cand-1',
          styleId: 'self_style',
          kind: 'self_style',
          styleLabel: '本人风格',
          title: '已成稿标题',
          body: '已经生成的正文内容',
          tags: ['#护肤'],
        },
      ],
      updatedAt: '2026-12-21 11:10:00',
    };
    srv.db.xhsPosts.push(draftedPost);
    srv.store.save();

    const aiGenLock = await srv.req('/api/admin/xhs-posts/ai-generate', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, postId: draftedPost.id }),
    });
    assert.equal(aiGenLock.status, 409);
  } finally {
    await srv.close();
  }
});
