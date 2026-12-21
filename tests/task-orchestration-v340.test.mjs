import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  getCleanNichePrefix,
  suggestContentPlanForTopic,
} from '../server/services/topicEngine.mjs';
import { sanitizeMicroTaskForCreator } from '../server/microTaskEngine.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v340-'));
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

test('v3.4.0 getCleanNichePrefix strips trailing slashes and multi-segment noise', () => {
  assert.equal(getCleanNichePrefix('美业/护肤/健康 / 化学博士', 8), '美业');
  assert.equal(getCleanNichePrefix('油痘肌护肤｜修护', 6), '油痘肌护肤');
  assert.equal(getCleanNichePrefix('  /  ', 8), '日常分享');
  assert.equal(getCleanNichePrefix('', 8), '日常分享');
});

test('v3.4.0 deep context task orchestration (fallback warning, steps, boundaries, 1:1:1 guard, revisions)', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    // Disable LLM explicitly to test deterministic fallback transparency
    srv.db.llmConfig = {
      ...(srv.db.llmConfig || {}),
      enabled: false,
      geminiApiKey: '',
      apiKey: '',
    };

    const creator = {
      id: 'c-v340-cat',
      name: '猫聪明（护肤版）',
      avatarText: '猫',
      avatarBg: '#E11D48',
      roleTitle: '护肤博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '美业/护肤/健康 / 化学博士',
      xhsAccountId: '49261844832',
      xhsHandle: '@猫聪明（护肤版）',
      hasXhsAccount: true,
      onboardingStatus: 'active',
      personaNotes: '不夸大疗效，偏成分党和油痘肌实测',
      onboardingProfile: {
        boundaries: {
          canShowFace: false,
          canRecordVoice: false,
          canShootWorkplace: false,
        },
        bloggerGoals: {
          targetFans: '10万',
          targetMonthlyIncome: '3万',
          wantPrivateLive: false,
        },
      },
      accountPlan: {
        positioningTitle: '油痘肌精简修护拆解师',
        whatWeBuild: '用真实桌面实拍帮新手少踩护肤坑',
        contentPillars: ['成分拆解', '避坑对比'],
      },
    };
    srv.db.creators.push(creator);

    const candidateTopic = {
      id: 'top-v340-cand',
      orgId: org.id,
      creatorId: creator.id,
      isAd: false,
      status: 'candidate',
      title: '精简护肤对比实测避坑',
      whyThisWorks: '近30天评论区高频询问如何做减法',
      suggestedTitleHook: '别再乱叠加这3步了',
      summary: '通过真实前后对比与精简清单帮油痘肌新手省钱',
      createdAt: '2026-12-20 10:00',
      updatedAt: '2026-12-20 10:00',
    };
    srv.db.contentTopics.unshift(candidateTopic);
    srv.store.save();

    // 1) Direct unit check on suggestContentPlanForTopic (injects local corpus + boundaries + fallback warning)
    const sugUnit = await suggestContentPlanForTopic({
      topic: candidateTopic,
      creator,
      org,
      db: srv.db,
      contentFormat: 'image_post',
    });
    assert.equal(sugUnit.usedLlm, false);
    assert.equal(sugUnit.llmProvider, 'rule_fallback');
    assert.ok(sugUnit.llmWarning.includes('规则兜底'));
    assert.ok(Array.isArray(sugUnit.pastNotesUsed) && sugUnit.pastNotesUsed.length >= 1);
    assert.ok(sugUnit.boundariesApplied.includes('不露脸'));
    assert.ok(sugUnit.boundariesApplied.includes('仅打字不出声'));
    assert.ok(sugUnit.boundariesApplied.includes('仅居家/桌面'));
    assert.ok(Array.isArray(sugUnit.acceptanceCriteria) && sugUnit.acceptanceCriteria.length >= 2);
    assert.ok(!/录\s*\d*\s*秒语音|必须录音/.test(sugUnit.taskInstruction));
    assert.ok(!/步骤\s*1（/.test(sugUnit.taskInstruction));
    assert.ok(sugUnit.contextSummary.includes('油痘肌精简修护拆解师'));
    assert.ok(sugUnit.gapAnalysis.length >= 10);

    // 2) enforceOneToOne blocks candidate topic (400)
    const blockedCand = await srv.req(`/api/admin/topics/${candidateTopic.id}/plan-post`, {
      method: 'POST',
      body: JSON.stringify({
        enforceOneToOne: true,
        needTask: true,
        contentFormat: 'image_post',
        title: sugUnit.titleDraft,
        taskTitle: sugUnit.taskTitle,
        taskInstruction: sugUnit.taskInstruction,
      }),
    });
    assert.equal(blockedCand.status, 400);

    // 3) Adopt topic and call /ai-suggest-plan API
    const adoptRes = await srv.req(`/api/admin/topics/${candidateTopic.id}/adopt`, {
      method: 'POST',
      body: JSON.stringify({ durationDays: 1 }),
    });
    assert.equal(adoptRes.status, 200);

    const apiSug = await srv.req(`/api/admin/topics/${candidateTopic.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(apiSug.status, 200);
    const plan = apiSug.json.suggestion;
    assert.equal(plan.usedLlm, false);
    assert.ok(plan.pastNotesUsed.length >= 1);

    // 4) Dispatch with manual edit -> verifies contentPlan persisted + taskRevisions logged
    const aiSnapshot = {
      titleDraft: plan.titleDraft,
      angle: plan.angle,
      outlinePoints: plan.outlinePoints,
      coverDirection: plan.coverDirection,
      taskTitle: plan.taskTitle,
      taskInstruction: plan.taskInstruction,
      acceptanceCriteria: plan.acceptanceCriteria,
      orchestratedSteps: plan.orchestratedSteps,
    };

    const planRes = await srv.req(`/api/admin/topics/${candidateTopic.id}/plan-post`, {
      method: 'POST',
      body: JSON.stringify({
        enforceOneToOne: true,
        needTask: true,
        contentFormat: 'image_post',
        title: '精简护肤避坑实测',
        contentPlan: {
          angle: '人工调整后的极简切口',
          outlinePoints: ['第一条要点', '第二条要点'],
          coverDirection: '自然光桌面对比',
          targetKeywords: ['精简护肤'],
        },
        taskTitle: '人工修改后的任务标题',
        taskInstruction: plan.taskInstruction,
        requireImage: true,
        minImages: 2,
        requireTextOrVoice: true,
        rewardTokens: 40,
        orchestration: {
          contextSummary: plan.contextSummary,
          pastNotesUsed: plan.pastNotesUsed,
          boundariesApplied: plan.boundariesApplied,
          noteGoal: plan.noteGoal,
          gapAnalysis: plan.gapAnalysis,
          complexity: plan.complexity,
          complexityReason: plan.complexityReason,
          acceptanceCriteria: plan.acceptanceCriteria,
          orchestratedSteps: plan.orchestratedSteps,
          usedLlm: plan.usedLlm,
          llmProvider: plan.llmProvider,
          llmWarning: plan.llmWarning,
        },
        aiOriginalSnapshot: aiSnapshot,
      }),
    });
    assert.equal(planRes.status, 200);
    assert.equal(planRes.json.post.contentPlan.angle, '人工调整后的极简切口');
    assert.equal(planRes.json.task.requirements.minImages, 2);
    assert.ok(planRes.json.addedRevisionsCount >= 2);
    assert.ok(planRes.json.task.orchestration.gapAnalysis.length >= 10);

    // 5) Creator sanitization hides internal orchestration/snapshot/revisions
    const creatorView = sanitizeMicroTaskForCreator(planRes.json.task);
    assert.equal(creatorView.orchestration, undefined);
    assert.equal(creatorView.aiOriginalSnapshot, undefined);
    assert.equal(creatorView.taskRevisions, undefined);

    // 6) GET /api/admin/task-revisions returns logged diffs
    const revRes = await srv.req(`/api/admin/task-revisions?creatorId=${creator.id}`);
    assert.equal(revRes.status, 200);
    assert.equal(revRes.json.ok, true);
    assert.ok(revRes.json.total >= 2);
    assert.ok(revRes.json.items.some((r) => r.fieldKey === 'taskTitle' && r.revisedValue === '人工修改后的任务标题'));

    // 7) Duplicate dispatch blocked (409)
    const dupRes = await srv.req(`/api/admin/topics/${candidateTopic.id}/plan-post`, {
      method: 'POST',
      body: JSON.stringify({
        enforceOneToOne: true,
        needTask: true,
        contentFormat: 'image_post',
        title: '重复尝试',
        taskTitle: '重复任务',
        taskInstruction: '重复指引',
      }),
    });
    assert.equal(dupRes.status, 409);

    // 8) Post-dispatch PATCH logs post_dispatch_edit revision
    const patchRes = await srv.req(`/api/admin/micro-tasks/${planRes.json.task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: '二次微调后的任务标题',
      }),
    });
    assert.equal(patchRes.status, 200);
    const revRes2 = await srv.req(`/api/admin/task-revisions?topicId=${candidateTopic.id}`);
    assert.equal(revRes2.status, 200);
    assert.ok(
      revRes2.json.items.some(
        (r) => r.stage === 'post_dispatch_edit' && r.revisedValue === '二次微调后的任务标题'
      )
    );

    // 9) DELETE pending task cleans empty planned post and unlocks topic for re-dispatch
    const delRes = await srv.req(`/api/admin/micro-tasks/${planRes.json.task.id}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
    assert.ok(Array.isArray(delRes.json.contentTopics));
    assert.ok(Array.isArray(delRes.json.xhsPosts));
    const unlockedTopic = delRes.json.contentTopics.find((t) => t.id === candidateTopic.id);
    assert.equal(unlockedTopic.status, 'selected');
    const orphanPost = delRes.json.xhsPosts.find((p) => p.id === planRes.json.post.id);
    assert.equal(orphanPost, undefined);

    // Re-dispatch succeeds after cleanup
    const rePlanRes = await srv.req(`/api/admin/topics/${candidateTopic.id}/plan-post`, {
      method: 'POST',
      body: JSON.stringify({
        enforceOneToOne: true,
        needTask: true,
        contentFormat: 'image_post',
        title: '重排后的标题',
        taskTitle: '重排后的任务标题',
        taskInstruction: '步骤 1：重拍桌面图',
      }),
    });
    assert.equal(rePlanRes.status, 200);
  } finally {
    await srv.close();
  }
});
