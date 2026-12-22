import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  computeTopicOrchestrationFingerprint,
  getOrBuildCreatorContextCache,
} from '../server/services/creatorContextCacheService.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v520-'));
  const dbPath = path.join(tmpDir, 'db.json');

  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const adminToken = signAdminToken(superAdmin);

  const req = async (urlPath, opts = {}, token = adminToken) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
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

function makeCreator(org) {
  return {
    id: 'c-v520-skincare',
    name: '糖糖护肤笔记',
    avatarText: '糖',
    avatarBg: '#E11D48',
    roleTitle: '护肤博主',
    accountType: 'org_member',
    ownershipType: 'employee_personal',
    entryType: 'org',
    orgId: org.id,
    orgName: org.orgName,
    niche: '油痘肌护肤/精简修护',
    xhsAccountId: 'zero_note_fixture_v520',
    xhsHandle: '@糖糖护肤笔记',
    hasXhsAccount: true,
    onboardingStatus: 'active',
    personaNotes: '说话实在像闺蜜聊天，不夸张',
    onboardingProfile: {
      boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
    },
  };
}

function makeCandidateTopic(org, creator, id = 'tp-v520-cand-1') {
  return {
    id,
    orgId: org.id,
    creatorId: creator.id,
    isAd: false,
    status: 'candidate',
    title: '冬天泛红起皮怎么精简修护',
    whyThisWorks: '最近评论区都在问换季起皮叠加护肤品搓泥',
    suggestedTitleHook: '换季起皮别乱叠了',
    summary: '讲清楚冬天晚间减法修护顺序和真实体感',
    createdAt: '2026-12-22 10:00',
    updatedAt: '2026-12-22 10:00',
  };
}

test('v5.2.0 Stage 1 adopt -> edit goal card -> Stage 2 task plan -> cache invalidation & regenerate (fallback mode)', async () => {
  const srv = await startTempServer();
  try {
    srv.db.llmConfig = {
      ...(srv.db.llmConfig || {}),
      enabled: false,
      geminiApiKey: '',
      apiKey: '',
    };
    const org = srv.db.organizations[0];
    const creator = makeCreator(org);
    srv.db.creators.push(creator);

    const cand = makeCandidateTopic(org, creator, 'tp-v520-1');
    const legacy = {
      ...makeCandidateTopic(org, creator, 'tp-v520-legacy'),
      status: 'selected',
      title: '老选题没有目标卡兜底',
      suggestedTitleHook: '老选题标题测试',
    };
    srv.db.contentTopics.unshift(cand, legacy);
    srv.store.save();

    const beforeTaskCount = (srv.db.microTasks || []).length;
    const fpBeforeAdopt = computeTopicOrchestrationFingerprint(cand);

    // 1) Stage 1: adopt generates independent noteGoalCard without creating any microTask
    const adoptRes = await srv.req(`/api/admin/topics/${cand.id}/adopt`, {
      method: 'POST',
      body: JSON.stringify({ durationDays: 1, contentFormat: 'image_post' }),
    });
    assert.equal(adoptRes.status, 200);
    assert.equal((srv.db.microTasks || []).length, beforeTaskCount);

    const adoptedCard = adoptRes.json.topic?.noteGoalCard;
    assert.ok(adoptedCard, 'adopt should generate topic.noteGoalCard');
    assert.equal(adoptedCard.contentFormat, 'image_post');
    assert.ok(adoptedCard.noteGoal.length > 0);
    assert.ok(adoptedCard.titleDraft.length > 0);
    assert.ok(adoptedCard.angle.length > 0);
    assert.ok(Array.isArray(adoptedCard.outlinePoints) && adoptedCard.outlinePoints.length >= 3);
    assert.ok(adoptedCard.coverDirection.length > 0);
    const goalText = JSON.stringify(adoptedCard);
    for (const banned of ['P-A', 'P-B', 'P-C', 'P-D', 'P-E', 'L0', 'L1', 'L2', 'L3', '基因卡']) {
      assert.equal(goalText.includes(banned), false, `noteGoalCard should not contain jargon ${banned}`);
    }

    const fpAfterAdopt = computeTopicOrchestrationFingerprint(adoptRes.json.topic);
    assert.notEqual(fpAfterAdopt, fpBeforeAdopt, 'fingerprint should incorporate noteGoalCard');

    // 2) Edit goal card via PATCH -> persists all fields & changes fingerprint
    const editPayload = {
      contentFormat: 'video_script',
      titleDraft: '起皮别乱叠3步稳住',
      noteGoal: '用1分钟口播讲清楚换季起皮时的3步精简修护法。',
      angle: '先点破叠加越厚越搓泥的误区，再给极简晚间顺序',
      outlinePoints: ['开头说清起皮搓泥痛点', '展示3步精简搭配', '结尾问大家冬天最头疼哪一步'],
      coverDirection: '素颜光影半身口播+白底黄字痛点大字',
    };
    const patchRes = await srv.req(`/api/admin/topics/${cand.id}/goal-card`, {
      method: 'PATCH',
      body: JSON.stringify(editPayload),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.ok, true);
    const editedTopic = patchRes.json.topic;
    assert.equal(editedTopic.noteGoalCard.contentFormat, 'video_script');
    assert.equal(editedTopic.noteGoalCard.titleDraft, editPayload.titleDraft);
    assert.equal(editedTopic.noteGoalCard.noteGoal, editPayload.noteGoal);
    assert.equal(editedTopic.noteGoalCard.angle, editPayload.angle);
    assert.deepEqual(editedTopic.noteGoalCard.outlinePoints, editPayload.outlinePoints);
    assert.equal(editedTopic.noteGoalCard.coverDirection, editPayload.coverDirection);
    assert.ok(editedTopic.noteGoalCard.editedAt);

    const fpAfterEdit1 = computeTopicOrchestrationFingerprint(editedTopic);
    assert.notEqual(fpAfterEdit1, fpAfterAdopt, 'editing goal card must change fingerprint');

    // 3) Stage 2: ai-suggest-plan uses edited noteGoalCard as authoritative goal & silently builds spec/criteria
    const sug1 = await srv.req(`/api/admin/topics/${cand.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(sug1.status, 200);
    assert.equal(sug1.json.suggestion.cacheMeta.resultCacheHit, false);
    assert.equal(sug1.json.suggestion.contentFormat, 'video_script');
    assert.equal(sug1.json.suggestion.titleDraft, editPayload.titleDraft);
    assert.equal(sug1.json.suggestion.noteGoal, editPayload.noteGoal);
    assert.equal(sug1.json.suggestion.angle, editPayload.angle);
    assert.deepEqual(sug1.json.suggestion.outlinePoints, editPayload.outlinePoints);
    assert.equal(sug1.json.suggestion.coverDirection, editPayload.coverDirection);
    assert.ok(sug1.json.suggestion.taskTitle);
    assert.ok(sug1.json.suggestion.taskInstruction);
    assert.ok(sug1.json.suggestion.productionSpec, 'backend productionSpec must remain populated');
    assert.ok(
      Array.isArray(sug1.json.suggestion.acceptanceCriteria) &&
        sug1.json.suggestion.acceptanceCriteria.length > 0,
      'backend acceptanceCriteria must remain populated'
    );

    // 4) Repeating Stage 2 with unchanged goal card hits Layer-2 cache
    const sug2 = await srv.req(`/api/admin/topics/${cand.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(sug2.status, 200);
    assert.equal(sug2.json.suggestion.cacheMeta.resultCacheHit, true);

    // 5) Editing goal card again invalidates cache so Stage 2 regenerates cleanly
    const patchRes2 = await srv.req(`/api/admin/topics/${cand.id}/goal-card`, {
      method: 'PATCH',
      body: JSON.stringify({
        titleDraft: '干皮早八救场2步法',
        noteGoal: '改成讲早八出门前快速稳住起皮的2步急救思路。',
      }),
    });
    assert.equal(patchRes2.status, 200);
    assert.notEqual(computeTopicOrchestrationFingerprint(patchRes2.json.topic), fpAfterEdit1);

    const sug3 = await srv.req(`/api/admin/topics/${cand.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(sug3.status, 200);
    assert.equal(sug3.json.suggestion.cacheMeta.resultCacheHit, false);
    assert.equal(sug3.json.suggestion.titleDraft, '干皮早八救场2步法');
    assert.equal(sug3.json.suggestion.noteGoal, '改成讲早八出门前快速稳住起皮的2步急救思路。');
    assert.equal(sug3.json.suggestion.contentFormat, 'video_script');

    // 6) Regenerate goal card for requested contentFormat
    const regenRes = await srv.req(`/api/admin/topics/${cand.id}/goal-card/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(regenRes.status, 200);
    assert.equal(regenRes.json.ok, true);
    assert.equal(regenRes.json.topic.noteGoalCard.contentFormat, 'image_post');
    assert.ok(regenRes.json.topic.noteGoalCard.noteGoal.includes('图文笔记'));

    // 7) Legacy topic without noteGoalCard backfills it on Stage 2 call
    const legacySug = await srv.req(`/api/admin/topics/${legacy.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(legacySug.status, 200);
    assert.ok(legacySug.json.topic?.noteGoalCard, 'legacy topic should backfill noteGoalCard');
    assert.equal(legacySug.json.topic.noteGoalCard.contentFormat, 'image_post');
    assert.equal(legacySug.json.topic.noteGoalCard.titleDraft, legacySug.json.suggestion.titleDraft);

    // 8) Cross-org isolation returns 403 on goal-card endpoints
    const otherAdmin = {
      id: 'admin-v520-other',
      username: 'v520_other',
      displayName: '其他机构运营',
      role: 'org_admin',
      orgScopeIds: ['org-nonexistent-v520'],
      enabled: true,
    };
    srv.db.adminUsers.push(otherAdmin);
    srv.store.save();
    const otherToken = signAdminToken(otherAdmin);
    assert.equal(
      (
        await srv.req(
          `/api/admin/topics/${cand.id}/goal-card`,
          { method: 'PATCH', body: JSON.stringify({ titleDraft: '越权修改' }) },
          otherToken
        )
      ).status,
      403
    );
    assert.equal(
      (
        await srv.req(
          `/api/admin/topics/${cand.id}/goal-card/regenerate`,
          { method: 'POST', body: JSON.stringify({ contentFormat: 'image_post' }) },
          otherToken
        )
      ).status,
      403
    );
  } finally {
    await srv.close();
  }
});

test('v5.2.0 Stage 1 & Stage 2 LLM contract: edited goal card stays authoritative and legacy backfill takes 1 call', async () => {
  const requests = [];
  const mockLlm = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      requests.push(parsed);
      const allText = JSON.stringify(parsed.messages || []);
      let content = '';
      if (allText.includes('不要设计拍摄任务或分配给博主的动作')) {
        const isVideo = allText.includes('口播视频脚本');
        content = JSON.stringify({
          noteGoal: isVideo ? 'LLM目标：拍1条冬天起皮急救口播' : 'LLM目标：写1篇冬天起皮急救图文',
          titleDraft: isVideo ? '口播别再乱叠了' : '图文别再乱叠了',
          angle: 'LLM切入：从踩坑经验说清减法逻辑',
          outlinePoints: ['LLM要点1', 'LLM要点2', 'LLM要点3'],
          coverDirection: 'LLM封面：干净窗边自然光',
        });
      } else {
        // Intentionally try to overwrite noteGoal/titleDraft/angle/outlinePoints/coverDirection
        content = JSON.stringify({
          contextSummary: '油痘肌精简修护博主。',
          noteGoal: 'SHOULD_NOT_OVERRIDE_GOAL',
          gapAnalysis: '缺1张实拍图和15秒口述感受。',
          titleDraft: 'SHOULD_NOT_OVERRIDE',
          angle: 'SHOULD_NOT_OVERRIDE_ANGLE',
          outlinePoints: ['WRONG1', 'WRONG2'],
          coverDirection: 'SHOULD_NOT_OVERRIDE_COVER',
          taskTitle: '拍2张桌面图并说15秒感受',
          taskInstruction: '不用化妆，原相机拍桌上正在用的2瓶面霜，录15秒语音讲清哪个更润。',
          requireImage: true,
          minImages: 1,
          requireTextOrVoice: true,
          rewardTokens: 35,
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content } }],
          usage: { prompt_tokens: 100, completion_tokens: 50 },
        })
      );
    });
  });

  await new Promise((resolve) => mockLlm.listen(0, '127.0.0.1', resolve));
  const { port } = mockLlm.address();
  const srv = await startTempServer();
  try {
    srv.db.llmConfig = {
      enabled: true,
      primaryProvider: 'deepseek',
      fallbackEnabled: true,
      baseUrl: `http://127.0.0.1:${port}/v1`,
      apiKey: 'mock-key',
      model: 'deepseek-v4-pro',
    };
    const org = srv.db.organizations[0];
    const creator = makeCreator(org);
    srv.db.creators.push(creator);
    const cand = makeCandidateTopic(org, creator, 'tp-v520-llm-1');
    const legacy = {
      ...makeCandidateTopic(org, creator, 'tp-v520-llm-legacy'),
      status: 'selected',
      title: '老选题一次调用回填目标卡',
    };
    srv.db.contentTopics.unshift(cand, legacy);
    srv.store.save();

    // Warm Layer-1 context cache (no LLM call because creator has 0 notes / empty digest fallback)
    await getOrBuildCreatorContextCache({ creator, org, db: srv.db });
    requests.length = 0;

    // 1) Adopt calls Stage 1 LLM once
    const adoptRes = await srv.req(`/api/admin/topics/${cand.id}/adopt`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(adoptRes.status, 200);
    assert.equal(requests.length, 1);
    assert.equal(adoptRes.json.topic.noteGoalCard.titleDraft, '图文别再乱叠了');
    assert.equal(adoptRes.json.topic.noteGoalCard.usedLlm, true);

    // 2) Operator edits the goal card
    const patchRes = await srv.req(`/api/admin/topics/${cand.id}/goal-card`, {
      method: 'PATCH',
      body: JSON.stringify({
        contentFormat: 'image_post',
        titleDraft: '运营亲手改的标题',
        noteGoal: '运营确认的最终笔记目标：对比两款修护霜肤感。',
        angle: '运营确认角度：油敏肌真实不踩雷',
        outlinePoints: ['确认要点A', '确认要点B', '确认要点C'],
        coverDirection: '确认封面：左右质地实拍',
      }),
    });
    assert.equal(patchRes.status, 200);

    // 3) Stage 2 receives edited goal card in prompt AND preserves it over LLM overrides
    requests.length = 0;
    const sugRes = await srv.req(`/api/admin/topics/${cand.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(sugRes.status, 200);
    assert.equal(requests.length, 1);
    const stage2PromptText = JSON.stringify(requests[0].messages || []);
    assert.ok(stage2PromptText.includes('运营亲手改的标题'));
    assert.ok(stage2PromptText.includes('运营确认的最终笔记目标：对比两款修护霜肤感。'));
    assert.equal(sugRes.json.suggestion.titleDraft, '运营亲手改的标题');
    assert.equal(sugRes.json.suggestion.noteGoal, '运营确认的最终笔记目标：对比两款修护霜肤感。');
    assert.equal(sugRes.json.suggestion.angle, '运营确认角度：油敏肌真实不踩雷');
    assert.deepEqual(sugRes.json.suggestion.outlinePoints, ['确认要点A', '确认要点B', '确认要点C']);
    assert.equal(sugRes.json.suggestion.coverDirection, '确认封面：左右质地实拍');
    assert.equal(sugRes.json.suggestion.taskTitle, '拍2张桌面图并说15秒感受');

    // 4) Regenerate with video_script calls Stage 1 LLM once
    requests.length = 0;
    const regenRes = await srv.req(`/api/admin/topics/${cand.id}/goal-card/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'video_script' }),
    });
    assert.equal(regenRes.status, 200);
    assert.equal(requests.length, 1);
    assert.equal(regenRes.json.topic.noteGoalCard.contentFormat, 'video_script');
    assert.equal(regenRes.json.topic.noteGoalCard.titleDraft, '口播别再乱叠了');

    // 5) Legacy topic without noteGoalCard backfills in strictly 1 LLM call
    requests.length = 0;
    const legacyRes = await srv.req(`/api/admin/topics/${legacy.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(legacyRes.status, 200);
    assert.equal(requests.length, 1, 'legacy backfill must stay at 1 LLM call total');
    assert.ok(legacyRes.json.topic?.noteGoalCard);
    assert.equal(legacyRes.json.topic.noteGoalCard.usedLlm, true);
    assert.equal(legacyRes.json.topic.noteGoalCard.titleDraft, 'SHOULD_NOT_OVERRIDE');
  } finally {
    await srv.close();
    await new Promise((resolve) => mockLlm.close(resolve));
  }
});
