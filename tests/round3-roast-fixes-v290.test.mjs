import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { signMpToken } from '../server/mpAuth.mjs';
import { createSeedDb } from '../server/seedData.mjs';
import { polishOperatorTaskBrief } from '../server/services/taskBriefService.mjs';
import { renderServerPoster, splitCoverLines } from '../server/posterRender.mjs';
import { getTodayDateStr } from '../server/microTaskEngine.mjs';

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v290-'));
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

test('v2.9.0: #9 AI polish rule_fallback strips third-person framing, avoids mid-word chop & extracts spoken keywords', async () => {
  const draft = await polishOperatorTaskBrief({
    rawBrief:
      '让她这周拍一下早上洗完脸刚擦完精华那个素颜皮肤光感，别加滤镜，顺便提一句换季别乱刷酸，最好带点温和修护和精简护肤词',
    creator: {
      name: '林小满',
      niche: '油痘肌护肤',
      defaultKeywords: ['油痘肌精简护肤', '早C晚A翻车修复', '敏肌洗面奶推荐'],
    },
    llmConfig: { enabled: false },
  });

  assert.equal(draft.polishedBy, 'rule_fallback');
  assert.doesNotMatch(draft.title, /让她|让他|刚擦完精|聊 1 句真/);
  assert.doesNotMatch(draft.instruction, /让她|让他/);
  assert.doesNotMatch(draft.criteriaPrompt, /擦完精华那/);
  assert.ok(
    draft.targetKeywords.includes('温和修护'),
    `expected 温和修护 in ${JSON.stringify(draft.targetKeywords)}`
  );
  assert.ok(
    draft.targetKeywords.includes('精简护肤'),
    `expected 精简护肤 in ${JSON.stringify(draft.targetKeywords)}`
  );
  assert.doesNotMatch(draft.exampleText, /最常遇到的问题就是……/);
});

test('v2.9.0: #16 #17 #19 seed veteran creators have XHS IDs, draft titles <=20 chars, poster splits cleanly without hardcoded 1/4', async () => {
  const seed = createSeedDb();
  const xiaoman = seed.creators.find((c) => c.name === '林小满');
  assert.ok(xiaoman);
  assert.equal(xiaoman.hasXhsAccount, true);
  assert.ok(xiaoman.xhsAccountId && xiaoman.xhsAccountId.length > 0);

  for (const t of seed.tasks || []) {
    if (t.draft?.title) {
      assert.ok(
        [...t.draft.title].length <= 20,
        `seed draft title > 20 chars: ${t.draft.title} (${[...t.draft.title].length})`
      );
    }
  }

  const lines = splitCoverLines('换季敏皮早C晚A怎么搭不翻车', 11);
  assert.ok(lines.length === 2);
  assert.equal(lines.join(''), '换季敏皮早C晚A怎么搭不翻车');
  assert.ok(!lines[0].endsWith('怎'), `should not chop inside 怎么: ${JSON.stringify(lines)}`);

  const exclamLines = splitCoverLines('别乱买！这3款才是真好用', 11);
  assert.ok(
    exclamLines.some((l) => l.includes('！')),
    `should preserve exclamation mark: ${JSON.stringify(exclamLines)}`
  );

  const poster = await renderServerPoster({
    taskId: 'v290-unit',
    photoFilePath: null,
    headline: '换季敏皮早C晚A怎么搭不翻车',
    subline: '实测避坑 · 原图记录',
    authorHandle: '@配方师小满不踩雷',
    theme: 'rose',
    totalSlides: 1,
    slideIndex: 1,
  });
  assert.ok(poster.url && poster.filePath);
  assert.ok(fs.existsSync(poster.filePath));
  fs.rmSync(poster.filePath, { force: true });
});

test('v2.9.0: #2 #7 #13 #20 #21 #25 #26 org 404/brandName/dissolved, preserve roleTitle suffix, reviewOutcome & readyStandalonePostsCount', async () => {
  const ctx = await startTestServer();
  try {
    // #25: deleting non-existent org returns 404
    const delMissing = await reqJson(ctx, '/api/admin/organizations/undefined', {
      method: 'DELETE',
      token: ctx.adminToken,
    });
    assert.equal(delMissing.status, 404);

    // #26: creating org accepts brandName / name alias
    const brandOrg = await reqJson(ctx, '/api/admin/organizations', {
      method: 'POST',
      token: ctx.adminToken,
      body: { brandName: '别名测试机构V290', industry: '护肤', tierKey: 'seed' },
    });
    assert.equal(brandOrg.status, 200);
    assert.equal(brandOrg.data.org.orgName, '别名测试机构V290');
    const orgId = brandOrg.data.org.id;

    // #13: updating niche/defaultBenchmarkBlogger preserves · 员工号 suffix in roleTitle
    const cSeed = ctx.db.creators.find((c) => c.name === '林小满');
    assert.ok(cSeed && cSeed.roleTitle.includes('员工号'));
    const patchRes = await reqJson(ctx, `/api/admin/creators/${cSeed.id}`, {
      method: 'PATCH',
      token: ctx.adminToken,
      body: { niche: '研发配方师', defaultBenchmarkBlogger: '@钟国仁' },
    });
    assert.equal(patchRes.status, 200);
    assert.ok(
      patchRes.data.creator.roleTitle.includes('员工号'),
      `expected 员工号 preserved, got ${patchRes.data.creator.roleTitle}`
    );

    // #2 & #7: ops-review decide returns inputMode & reviewOutcome
    const tCreate = await reqJson(ctx, '/api/admin/micro-tasks', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        targetScope: 'creator',
        creatorId: cSeed.id,
        title: '拍质地近景图',
        instruction: '自然光拍 1 张',
      },
    });
    const taskId = tCreate.data.created[0].id;
    const taskObj = ctx.db.microTasks.find((t) => t.id === taskId);
    taskObj.status = 'reviewing';
    taskObj.submission = {
      inputText: '刚拍好的质地原图很清透',
      imageUrls: ['/uploads/sub-v290.jpg'],
      submittedAt: '11:00',
    };

    const decRes = await reqJson(ctx, `/api/admin/ops-review/tasks/${taskId}/decide`, {
      method: 'POST',
      token: ctx.adminToken,
      body: { decision: 'approve', source: 'miniprogram', rawTranscript: '光线很自然' },
    });
    assert.equal(decRes.status, 200);
    assert.ok(decRes.data.reviewOutcome);
    assert.ok(['draft_created', 'pooled'].includes(decRes.data.reviewOutcome.type));
    assert.equal(decRes.data.task.reviewResult.opsReview.inputMode, 'text');
    assert.equal(decRes.data.task.reviewResult.opsReview.aiEnhanced, false);

    // #20: pending_plan creator sees readyStandalonePostsCount on GET /api/mp/micro-tasks/today?allowPending=1
    const preCreatorRes = await reqJson(ctx, '/api/admin/creators', {
      method: 'POST',
      token: ctx.adminToken,
      body: { name: '待规划小李', orgId, pendingPlan: true, contactInfo: '13900139001' },
    });
    const preCreator = preCreatorRes.data.creator;
    ctx.db.creators.find((c) => c.id === preCreator.id).tokenBalance = 188;
    const empToken = signMpToken('oid-v290-xc');
    ctx.db.mpBindings['oid-v290-xc'] = preCreator.id;
    ctx.db.creators.find((c) => c.id === preCreator.id).mpBoundOpenId = 'oid-v290-xc';

    await reqJson(ctx, '/api/admin/xhs-posts', {
      method: 'POST',
      token: ctx.adminToken,
      body: {
        creatorId: preCreator.id,
        dateStr: getTodayDateStr(),
        title: '首发独立笔记测试',
        body: '不用等矩阵规划也能发',
        publishStatus: 'ready',
        forceCreateNew: true,
      },
    });

    const todayMp = await reqJson(ctx, '/api/mp/micro-tasks/today?allowPending=1', {
      token: empToken,
    });
    assert.equal(todayMp.status, 200);
    assert.equal(todayMp.data.planningPending, true);
    assert.equal(todayMp.data.readyStandalonePostsCount, 1);

    // #21: dissolving org sets reasonType='org_dissolved' and mentions preserved token count
    const delOrg = await reqJson(ctx, `/api/admin/organizations/${orgId}`, {
      method: 'DELETE',
      token: ctx.adminToken,
    });
    assert.equal(delOrg.status, 200);
    const afterDissolve = ctx.db.creators.find((c) => c.id === preCreator.id);
    assert.equal(afterDissolve.orgRemovedNotice.reasonType, 'org_dissolved');
    assert.ok(afterDissolve.orgRemovedNotice.message.includes('188'));
  } finally {
    await ctx.cleanup();
  }
});
