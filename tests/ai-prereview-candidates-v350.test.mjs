import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  buildStyleCandidatesPlanForCreator,
  resolveStyleKnowledgeProfile,
} from '../server/services/styleKnowledgeService.mjs';
import { sanitizeMicroTaskForCreator } from '../server/microTaskEngine.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v350-'));
  const dbPath = path.join(tmpDir, 'db.json');

  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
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

test('v3.5.0 styleKnowledgeService loads real manuals and enforces self-only when 0 benchmarks configured', () => {
  const catProfile = resolveStyleKnowledgeProfile({ name: '猫聪明（护肤版）', xhsId: '49261844832' });
  assert.equal(catProfile.hitKnowledgeBase, true);
  assert.equal(catProfile.sourceLabel, '已命中风格知识库');
  assert.ok(catProfile.stylePromptDigest.length > 50);

  const zaiyeProfile = resolveStyleKnowledgeProfile({ name: '在野的护肤日历', xhsId: '26298171083' });
  assert.equal(zaiyeProfile.hitKnowledgeBase, true);

  // 0 configured benchmarks => strictly ONLY [self_style], NEVER invents a stranger fallback benchmark!
  const selfOnlyPlan = buildStyleCandidatesPlanForCreator({
    creator: { id: 'c0', name: '普通新人', niche: '护肤', benchmarkAccounts: [] },
    db: {},
  });
  assert.equal(selfOnlyPlan.length, 1);
  assert.equal(selfOnlyPlan[0].kind, 'self_style');

  // 2 configured benchmarks => [self_style, bm1, bm2]
  const multiPlan = buildStyleCandidatesPlanForCreator({
    creator: {
      id: 'c1',
      name: '猫聪明（护肤版）',
      xhsAccountId: '49261844832',
      benchmarkAccounts: [
        { id: 'b1', nickname: '在野的护肤日历', rawInput: '26298171083' },
        { id: 'b2', nickname: '炸毛贵妃', rawInput: '1099173775' },
      ],
    },
    db: {},
  });
  assert.equal(multiPlan.length, 3);
  assert.equal(multiPlan[0].kind, 'self_style');
  assert.equal(multiPlan[1].knowledgeHit, true);
  assert.equal(multiPlan[2].knowledgeHit, true);
});

test('v3.5.0 30-day benchmark lock, AI pre-review consistency tracking, and multi-candidate selection', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    srv.db.llmConfig = {
      ...(srv.db.llmConfig || {}),
      enabled: false,
      geminiApiKey: '',
      apiKey: '',
    };

    const creator = {
      id: 'c-v350-cat',
      name: '猫聪明（护肤版）',
      avatarText: '猫',
      avatarBg: '#E11D48',
      roleTitle: '护肤博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '油痘肌护肤',
      xhsAccountId: '49261844832',
      hasXhsAccount: true,
      onboardingStatus: 'active',
      benchmarkAccounts: [],
    };
    srv.db.creators.push(creator);
    srv.store.save();

    // 1) Add 1st benchmark -> sets lockedUntil (+30d)
    const add1 = await srv.req(`/api/admin/creators/${creator.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({
        benchmarkAccounts: [{ id: 'bm-1', nickname: '在野的护肤日历', rawInput: '26298171083' }],
      }),
    });
    assert.equal(add1.status, 200);
    assert.equal(add1.json.creator.benchmarkAccounts.length, 1);
    assert.ok(add1.json.creator.benchmarkAccounts[0].lockedUntil);

    // 2) Can still add 2nd benchmark while slots < 3
    const add2 = await srv.req(`/api/admin/creators/${creator.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({
        benchmarkAccounts: [
          add1.json.creator.benchmarkAccounts[0],
          { id: 'bm-2', nickname: '炸毛贵妃', rawInput: '1099173775' },
        ],
      }),
    });
    assert.equal(add2.status, 200);
    assert.equal(add2.json.creator.benchmarkAccounts.length, 2);

    // 3) Deleting/replacing a locked benchmark within 30 days MUST fail (400)
    const blockedReplace = await srv.req(`/api/admin/creators/${creator.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({
        benchmarkAccounts: [add2.json.creator.benchmarkAccounts[1]],
      }),
    });
    assert.equal(blockedReplace.status, 400);
    assert.match(blockedReplace.json.error, /30 天锁定期/);

    // 4) Backdate lock to yesterday -> replacement allowed
    creator.benchmarkAccounts[0].lockedUntil = new Date(Date.now() - 86400 * 1000).toISOString();
    srv.store.save();
    const okReplace = await srv.req(`/api/admin/creators/${creator.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({
        benchmarkAccounts: [
          { id: 'bm-2', nickname: '炸毛贵妃', rawInput: '1099173775' },
          { id: 'bm-3', nickname: '在野的护肤日历', rawInput: '26298171083' },
        ],
      }),
    });
    assert.equal(okReplace.status, 200);

    // 5) Plan topic -> captures 3 styleCandidatesPlan items (self + 2 benchmarks)
    const topic = {
      id: 'top-v350-1',
      orgId: org.id,
      creatorId: creator.id,
      isAd: false,
      status: 'selected',
      title: '油痘肌晚间精简三步',
      whyThisWorks: '粉丝反复追问',
      suggestedTitleHook: '晚间3步就够了',
      summary: '桌面实拍讲清晚间顺序',
      createdAt: '2026-12-20 12:00',
      updatedAt: '2026-12-20 12:00',
    };
    srv.db.contentTopics.unshift(topic);
    srv.store.save();

    const sugRes = await srv.req(`/api/admin/topics/${topic.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(sugRes.status, 200);
    assert.equal(sugRes.json.suggestion.styleCandidatesPlan.length, 3);

    const planRes = await srv.req(`/api/admin/topics/${topic.id}/plan-post`, {
      method: 'POST',
      body: JSON.stringify({
        enforceOneToOne: true,
        needTask: true,
        contentFormat: 'image_post',
        title: '晚间3步就够了',
        contentPlan: {
          angle: '精简不闷痘',
          outlinePoints: ['洁面', '修护', '观察'],
          styleCandidatesPlan: sugRes.json.suggestion.styleCandidatesPlan,
        },
        taskTitle: '拍1张晚间桌面合照',
        taskInstruction: '居家桌面拍1张并写2句真实体验',
      }),
    });
    assert.equal(planRes.status, 200);
    const taskId = planRes.json.task.id;

    // Seed submission directly & run AI pre-review
    const taskObj = srv.db.microTasks.find((t) => t.id === taskId);
    taskObj.status = 'reviewing';
    taskObj.submission = {
      imageUrls: ['/uploads/demo1.jpg', '/uploads/demo2.jpg'],
      inputText: '晚上只用氨基酸洁面和轻薄修护乳，连续三天早晨醒来不泛油不爆痘，体感非常清爽。',
      submittedAt: '2026-12-21 00:30',
    };
    srv.store.save();

    const preRes = await srv.req(`/api/admin/micro-tasks/${taskId}/ai-pre-review`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(preRes.status, 200);
    assert.equal(preRes.json.task.aiPreReview.status, 'ready');
    assert.equal(preRes.json.task.aiPreReview.suggestedDecision, 'approve');
    assert.equal(preRes.json.task.aiPreReview.visionReserved, true);

    // Creator sanitization hides aiPreReview
    assert.equal(sanitizeMicroTaskForCreator(preRes.json.task).aiPreReview, undefined);

    // v3.6.0: Re-running AI pre-review for the same submission round is locked (409)
    const preRetryLocked = await srv.req(`/api/admin/micro-tasks/${taskId}/ai-pre-review`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(preRetryLocked.status, 409);
    assert.equal(preRetryLocked.json.locked, true);

    // 6) Approve -> consistency 100% (1/1) AND 3 style candidates generated on bound post!
    const rev1 = await srv.req(`/api/admin/micro-tasks/${taskId}/review`, {
      method: 'POST',
      body: JSON.stringify({
        decision: 'approve',
        publicFeedback: preRes.json.task.aiPreReview.opinion,
      }),
    });
    assert.equal(rev1.status, 200);
    assert.equal(rev1.json.consistencyStats.total, 1);
    assert.equal(rev1.json.consistencyStats.agreed, 1);
    assert.equal(rev1.json.consistencyStats.agreementRate, 100);
    assert.equal(rev1.json.candidateCount, 3);

    const postId = rev1.json.generatedPost.id;
    assert.equal(rev1.json.generatedPost.styleCandidates.length, 3);

    // v3.6.0: Regenerating style candidates is locked once generated (409)
    const regenLocked = await srv.req(`/api/admin/xhs-posts/${postId}/regenerate-candidates`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(regenLocked.status, 409);
    assert.equal(regenLocked.json.locked, true);

    // 7) Select candidate 2 -> updates post & logs stylePreferenceLogs
    const cand2 = rev1.json.generatedPost.styleCandidates[1];
    const selRes = await srv.req(`/api/admin/xhs-posts/${postId}/select-candidate`, {
      method: 'POST',
      body: JSON.stringify({ candidateId: cand2.id }),
    });
    assert.equal(selRes.status, 200);
    assert.equal(selRes.json.post.selectedCandidateId, cand2.id);
    assert.equal(selRes.json.post.title, cand2.title);
    assert.equal(srv.db.stylePreferenceLogs.length, 1);
    assert.equal(srv.db.stylePreferenceLogs[0].selectedStyleId, cand2.styleId);

    // 8) Second task where AI suggests approve and human rejects -> consistency drops to 50% (1/2)
    const task2 = {
      id: 'mt-v350-2',
      creatorId: creator.id,
      dateStr: '2026-12-21',
      seqNo: 2,
      title: '第二题测试',
      instruction: '拍2张桌面图并写真实感受',
      requirements: { requireImage: true, minImages: 1, maxImages: 3, requireTextOrVoice: true, minChars: 6 },
      rewardTokens: 30,
      status: 'reviewing',
      submission: {
        imageUrls: ['/uploads/demo3.jpg'],
        inputText: '早晚用了两次感觉肤感挺轻薄，没有厚重粘腻的感觉，第二天起床T区出油少了不少。',
        submittedAt: '2026-12-21 00:32',
      },
      createdAt: '2026-12-21 00:31',
    };
    srv.db.microTasks.push(task2);
    srv.store.save();

    const pre2 = await srv.req(`/api/admin/micro-tasks/${task2.id}/ai-pre-review`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(pre2.json.task.aiPreReview.suggestedDecision, 'approve');

    const rev2 = await srv.req(`/api/admin/micro-tasks/${task2.id}/review`, {
      method: 'POST',
      body: JSON.stringify({
        decision: 'reject',
        publicFeedback: '背景偏暗且缺少产品质地近景，请补拍后再交',
      }),
    });
    assert.equal(rev2.status, 200);
    assert.equal(rev2.json.consistencyStats.total, 2);
    assert.equal(rev2.json.consistencyStats.agreed, 1);
    assert.equal(rev2.json.consistencyStats.agreementRate, 50);
    assert.ok(rev2.json.consistencyStats.opinionEditedCount >= 1);

    const statsRes = await srv.req(`/api/admin/review-consistency-stats?creatorId=${creator.id}`);
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.json.stats.agreementRate, 50);
  } finally {
    await srv.close();
  }
});
