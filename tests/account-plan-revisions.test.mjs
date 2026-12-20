import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { sanitizeCreatorForMp } from '../server/sanitizers.mjs';
import { generateAccountPositioningPlan } from '../server/services/accountPlanEngine.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-plan-rev-'));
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
    superAdmin,
    adminToken,
    req,
    close: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('v3.2.5 account plan captures AI baseline snapshot and persists exact revision diffs', async () => {
  const srv = await startTempServer();
  try {
    const authHeader = { Authorization: `Bearer ${srv.adminToken}` };
    const target = srv.db.creators.find((c) => c.accountType !== 'platform_ai');
    assert.ok(target, 'expected at least one human creator');

    // 1. Direct engine call attaches aiOriginalSnapshot & empty planRevisions
    const generatedDirect = await generateAccountPositioningPlan({
      creator: target,
      org: srv.db.organizations.find((o) => o.id === target.orgId) || null,
      siblingCreators: [],
      llmConfig: { enabled: false },
    });
    assert.ok(generatedDirect.aiOriginalSnapshot && typeof generatedDirect.aiOriginalSnapshot === 'object');
    assert.equal(generatedDirect.aiOriginalSnapshot.positioningTitle, generatedDirect.positioningTitle);
    assert.deepEqual(generatedDirect.planRevisions, []);

    // 2. Generate plan via admin API
    const genRes = await srv.req(`/api/admin/creators/${target.id}/generate-plan`, {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({}),
    });
    assert.equal(genRes.status, 200);
    const aiPlan = genRes.json.creator.accountPlan;
    assert.ok(aiPlan?.aiOriginalSnapshot?.positioningTitle);
    assert.deepEqual(aiPlan.planRevisions, []);
    const origTitle = aiPlan.positioningTitle;
    const origPillars = aiPlan.contentPillars;

    // 3. First human edit (positioningTitle + contentPillars)
    const editedTitle1 = '真人出镜｜油痘肌成分拆解实测博主';
    const editedPillars = [
      { ratio: '60%', title: '油痘避坑实测', example: '水杨酸棉片踩雷记录' },
      { ratio: '25%', title: '平价护肤清单', example: '学生党百元精简三步' },
      { ratio: '15%', title: '评论区答疑', example: '换季爆痘怎么急救' },
    ];
    const patch1 = await srv.req(`/api/admin/creators/${target.id}/account-plan`, {
      method: 'PATCH',
      headers: authHeader,
      body: JSON.stringify({
        positioningTitle: editedTitle1,
        contentPillars: editedPillars,
      }),
    });
    assert.equal(patch1.status, 200);
    assert.equal(patch1.json.addedRevisionsCount, 2);
    const revsAfter1 = patch1.json.creator.accountPlan.planRevisions;
    assert.equal(revsAfter1.length, 2);
    const titleRev1 = revsAfter1.find((r) => r.fieldKey === 'positioningTitle');
    const pillarsRev1 = revsAfter1.find((r) => r.fieldKey === 'contentPillars');
    assert.ok(titleRev1 && pillarsRev1);
    assert.equal(titleRev1.fieldLabel, '账号一句话定位');
    assert.equal(titleRev1.aiOriginalValue, origTitle);
    assert.equal(titleRev1.previousValue, origTitle);
    assert.equal(titleRev1.revisedValue, editedTitle1);
    assert.equal(titleRev1.source, 'human_edit');
    assert.ok(titleRev1.editedBy);
    assert.ok(titleRev1.editedAt);
    assert.deepEqual(pillarsRev1.aiOriginalValue, origPillars);
    assert.deepEqual(pillarsRev1.revisedValue, editedPillars);

    // 4. Second edit to positioningTitle keeps AI original baseline and logs previous = edit1
    const editedTitle2 = '不露脸桌面实拍｜敏感油痘极简护肤';
    const patch2 = await srv.req(`/api/admin/creators/${target.id}/account-plan`, {
      method: 'PATCH',
      headers: authHeader,
      body: JSON.stringify({ positioningTitle: editedTitle2 }),
    });
    assert.equal(patch2.status, 200);
    assert.equal(patch2.json.addedRevisionsCount, 1);
    const titleRev2 = patch2.json.addedRevisions[0];
    assert.equal(titleRev2.aiOriginalValue, origTitle);
    assert.equal(titleRev2.previousValue, editedTitle1);
    assert.equal(titleRev2.revisedValue, editedTitle2);

    // 5. Unchanged payload & dispatch-only payload produce 0 noisy revisions
    const patchNoop = await srv.req(`/api/admin/creators/${target.id}/account-plan`, {
      method: 'PATCH',
      headers: authHeader,
      body: JSON.stringify({ positioningTitle: editedTitle2 }),
    });
    assert.equal(patchNoop.status, 200);
    assert.equal(patchNoop.json.addedRevisionsCount, 0);

    const patchDispatch = await srv.req(`/api/admin/creators/${target.id}/account-plan`, {
      method: 'PATCH',
      headers: authHeader,
      body: JSON.stringify({ dispatchToCreator: true, activateDirectly: true }),
    });
    assert.equal(patchDispatch.status, 200);
    assert.equal(patchDispatch.json.addedRevisionsCount, 0);
    assert.equal(patchDispatch.json.creator.accountPlan.planRevisions.length, 3);

    // 6. GET /api/admin/plan-revisions returns global log newest-first
    const logsRes = await srv.req(`/api/admin/plan-revisions?creatorId=${encodeURIComponent(target.id)}`, {
      headers: authHeader,
    });
    assert.equal(logsRes.status, 200);
    assert.equal(logsRes.json.ok, true);
    assert.equal(logsRes.json.total, 3);
    assert.equal(logsRes.json.items[0].revisedValue, editedTitle2);
    assert.equal(logsRes.json.items[0].aiOriginalValue, origTitle);
    assert.equal(logsRes.json.items[0].creatorId, target.id);

    // 7. Starter kit edit syncs expectedNickname & expectedBio cleanly
    const patchKit = await srv.req(`/api/admin/creators/${target.id}/account-plan`, {
      method: 'PATCH',
      headers: authHeader,
      body: JSON.stringify({
        starterKit: {
          suggestedNicknames: ['新昵称A', '新昵称B'],
          avatarDirection: '纯白背景产品平拍',
          bioLines: ['第一行定位', '第二行背书'],
        },
      }),
    });
    assert.equal(patchKit.status, 200);
    assert.equal(patchKit.json.creator.accountPlan.expectedNickname, '新昵称A');
    assert.equal(patchKit.json.creator.accountPlan.expectedBio, '第一行定位\n第二行背书');

    // 8. Mini-program sanitizer strips internal aiOriginalSnapshot & planRevisions
    const storedCreator = srv.db.creators.find((c) => c.id === target.id);
    const mpSafe = sanitizeCreatorForMp(storedCreator, srv.db);
    assert.ok(mpSafe.accountPlan);
    assert.equal('aiOriginalSnapshot' in mpSafe.accountPlan, false);
    assert.equal('planRevisions' in mpSafe.accountPlan, false);
  } finally {
    await srv.close();
  }
});
