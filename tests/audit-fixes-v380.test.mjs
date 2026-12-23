import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { hashPassword, signAdminToken } from '../server/adminAuth.mjs';
import { signMpToken } from '../server/mpAuth.mjs';
import { runAiPreReviewForTask, sanitizeMicroTaskForCreator } from '../server/microTaskEngine.mjs';
import { generateComprehensiveAiTopics } from '../server/services/topicEngine.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v380-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  db.llmConfig = { ...(db.llmConfig || {}), enabled: false };
  db.integrationConfig = { ...(db.integrationConfig || {}), justOneApiToken: '' };

  const req = async (urlPath, opts = {}, token = '') => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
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

test('v3.8.0 P0/P1 audit fixes: audio feedback, decide 400 guard, RBAC, pre-review, XHS validation, inbox auto-events, whitelist & batch delete', async () => {
  const srv = await startTempServer();
  try {
    const { db, req } = srv;
    const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
    const superToken = signAdminToken(superAdmin);

    // Setup 1 brand org (seatLimit=1 for test) + 1 MCN org + brand boss + MCN boss
    const brandOrg = {
      id: 'org-brand-v380',
      orgName: '测试品牌诊所',
      orgType: 'enterprise_kos',
      industry: '医美',
      inviteToken: 'br-380',
      contract: { seatLimit: 1, tierName: '测试版', status: 'active' },
      coreSellingPoints: [],
      seoKeywords: [],
      forbiddenWords: [],
      incentiveNote: '',
      createdAt: '2026-12-21 10:00:00',
    };
    const mcnOrg = {
      id: 'org-mcn-v380',
      orgName: '测试MCN机构',
      orgType: 'mcn',
      industry: '护肤',
      inviteToken: 'mc-380',
      contract: { seatLimit: 10, tierName: '旗舰版', status: 'active' },
      coreSellingPoints: [],
      seoKeywords: [],
      forbiddenWords: [],
      incentiveNote: '',
      createdAt: '2026-12-21 10:00:00',
    };
    db.organizations.push(brandOrg, mcnOrg);

    const brandBoss = {
      id: 'adm-brand-380',
      username: 'brand_boss_380',
      displayName: '品牌主理人',
      role: 'org_manager',
      allowedOrgIds: [brandOrg.id],
      canOperateWorkspace: false,
      passwordHash: hashPassword('Test1234!'),
    };
    const mcnBoss = {
      id: 'adm-mcn-380',
      username: 'mcn_boss_380',
      displayName: 'MCN主理人',
      role: 'org_manager',
      allowedOrgIds: [mcnOrg.id],
      canOperateWorkspace: true,
      passwordHash: hashPassword('Test1234!'),
    };
    db.adminUsers.push(brandBoss, mcnBoss);
    const brandBossToken = signAdminToken(brandBoss);
    const mcnBossToken = signAdminToken(mcnBoss);

    // 1) Pure brand org_manager blocked (403) from /api/admin/ops-review/queue
    const brandQueue = await req('/api/admin/ops-review/queue', { method: 'GET' }, brandBossToken);
    assert.equal(brandQueue.status, 403);

    // 2) sanitizeMicroTaskForCreator passes feedbackAudioUrl & duration
    const sanitized = sanitizeMicroTaskForCreator({
      id: 't-audio',
      title: '测试',
      instruction: '测试',
      status: 'rejected',
      rewardTokens: 35,
      reviewResult: {
        passed: false,
        statusText: '请参考审核语音',
        feedbackAudioUrl: '/uploads/audio/fb-1.mp3',
        opsReview: { audioDurationSec: 4 },
      },
    });
    assert.equal(sanitized.reviewResult.feedbackAudioUrl, '/uploads/audio/fb-1.mp3');
    assert.equal(sanitized.reviewResult.feedbackAudioDurationSec, 4);

    // 3) runAiPreReviewForTask: 0-image omits photo requirement; untranscribed audio-only caps score <= 75
    const sampleCreator = {
      id: 'cr-380',
      orgId: mcnOrg.id,
      orgName: mcnOrg.orgName,
      name: '林测试',
      niche: '油痘肌',
      onboardingStatus: 'active',
      tokenBalance: 0,
      tokenLedger: [],
    };
    db.creators.push(sampleCreator);
    const audioTask = {
      id: 'mt-380-audio',
      creatorId: sampleCreator.id,
      dateStr: '2026-12-21',
      seqNo: 1,
      title: '纯语音反馈题',
      instruction: '说一段真实体验',
      requirements: { requireImage: false, minImages: 0, maxImages: 3, requireTextOrVoice: true, minChars: 6 },
      rewardTokens: 35,
      status: 'reviewing',
      submission: {
        imageUrls: [],
        inputText: '',
        audioUrl: '/uploads/audio/sample.mp3',
        audioDurationSec: 2,
        submittedAt: '2026-12-21 12:00:00',
      },
      createdAt: '2026-12-21 11:00:00',
    };
    db.microTasks.push(audioTask);
    const pre = await runAiPreReviewForTask({
      task: audioTask,
      creator: sampleCreator,
      org: mcnOrg,
      db,
    });
    assert.ok(pre.score <= 75, `expected score <= 75 for untranscribed audio-only, got ${pre.score}`);
    assert.ok(pre.opinion.includes('1.0x'), `expected 1.0x listen guidance, got ${pre.opinion}`);
    assert.equal(
      pre.checklist.some((c) => c.item === '关键实拍图数量'),
      false,
      'minImg=0 must not show 关键实拍图数量'
    );

    // 4) ops-review/tasks/:id/decide rejects invalid/missing decision with 400 (no accidental approve!)
    const badDecide1 = await req(
      `/api/admin/ops-review/tasks/${audioTask.id}/decide`,
      { method: 'POST', body: JSON.stringify({}) },
      mcnBossToken
    );
    assert.equal(badDecide1.status, 400);
    const badDecide2 = await req(
      `/api/admin/ops-review/tasks/${audioTask.id}/decide`,
      { method: 'POST', body: JSON.stringify({ action: 'reject' }) },
      mcnBossToken
    );
    assert.equal(badDecide2.status, 400);
    assert.equal(audioTask.status, 'reviewing');
    assert.equal(sampleCreator.tokenBalance, 0);

    // Valid reject creates non-popup task_rejected inbox notification
    const rejectRes = await req(
      `/api/admin/ops-review/tasks/${audioTask.id}/decide`,
      { method: 'POST', body: JSON.stringify({ decision: 'reject', rawTranscript: '光线偏暗请重拍' }) },
      mcnBossToken
    );
    assert.equal(rejectRes.status, 200);
    assert.ok(
      (sampleCreator.inboxNotifications || []).some(
        (n) => n.type === 'task_rejected' && n.actionTarget === 'today' && n.autoPopup === false
      )
    );

    // 5) XHS invalid garbage ID returns 400 on onboarding/submit
    const mpOpenId = 'mp-openid-380';
    const mpToken = signMpToken(mpOpenId);
    const badXhs = await req(
      '/api/mp/onboarding/submit',
      {
        method: 'POST',
        body: JSON.stringify({
          entryType: 'individual',
          name: '阿橘测试',
          hasXhsAccount: true,
          xhsAccountInput: '瞎填的乱码不是链接',
          contactPhone: '13800138000',
          occupationCategory: '职场',
          occupationDetail: '行政专员',
          strengths: ['真实一线经验'],
        }),
      },
      mpToken
    );
    assert.equal(badXhs.status, 400);

    // Valid individual submit sets pending_plan (NOT pending_org_approval!)
    const okInd = await req(
      '/api/mp/onboarding/submit',
      {
        method: 'POST',
        body: JSON.stringify({
          entryType: 'individual',
          name: '阿橘测试',
          hasXhsAccount: true,
          xhsAccountInput: 'aju_notes_2026',
          contactPhone: '13800138000',
          occupationCategory: '职场',
          occupationDetail: '行政专员',
          strengths: ['真实一线经验'],
        }),
      },
      mpToken
    );
    assert.equal(okInd.status, 200);
    assert.equal(okInd.json.onboardingStatus, 'pending_plan');

    // Resubmit individual stays pending_plan
    const resubmitInd = await req(
      '/api/mp/onboarding/submit',
      {
        method: 'POST',
        body: JSON.stringify({
          entryType: 'individual',
          name: '阿橘测试2',
          hasXhsAccount: true,
          xhsAccountInput: 'aju_notes_2026',
          contactPhone: '13800138000',
          occupationCategory: '职场',
          occupationDetail: '运营专员',
          strengths: ['真实一线经验'],
        }),
      },
      mpToken
    );
    assert.equal(resubmitInd.status, 200);
    assert.equal(resubmitInd.json.onboardingStatus, 'pending_plan');

    // Standard org non-whitelist submit sets unified pending_org_approval
    const mpOrgToken = signMpToken('mp-openid-org-380');
    const orgSub = await req(
      '/api/mp/onboarding/submit',
      {
        method: 'POST',
        body: JSON.stringify({
          entryType: 'org',
          orgCode: brandOrg.inviteToken,
          name: '周小美测试',
          hasXhsAccount: false,
          contactPhone: '13900139000',
          occupationCategory: '医美',
          occupationDetail: '护士',
          strengths: ['真实一线经验'],
        }),
      },
      mpOrgToken
    );
    assert.equal(orgSub.status, 200);
    assert.equal(orgSub.json.onboardingStatus, 'pending_org_approval');

    // 6) Whitelist phone regex + seatLimit + friendly duplicate error
    const badPhone = await req(
      '/api/admin/creators',
      { method: 'POST', body: JSON.stringify({ name: '非法号', contactInfo: 'abc', orgId: brandOrg.id }) },
      brandBossToken
    );
    assert.equal(badPhone.status, 400);

    // brandOrg already has 周小美测试 (1/1 seatLimit) -> adding 2nd must return 400 seat limit
    const overSeat = await req(
      '/api/admin/creators',
      { method: 'POST', body: JSON.stringify({ name: '超席位', contactInfo: '13700137000', orgId: brandOrg.id }) },
      brandBossToken
    );
    assert.equal(overSeat.status, 400);
    assert.match(overSeat.json.error, /席位上限/);

    // Duplicate phone inside MCN org returns friendly message
    await req(
      '/api/admin/creators',
      { method: 'POST', body: JSON.stringify({ name: '员工A', contactInfo: '13612341234', orgId: mcnOrg.id }) },
      mcnBossToken
    );
    const dupPhone = await req(
      '/api/admin/creators',
      { method: 'POST', body: JSON.stringify({ name: '员工B', contactInfo: '13612341234', orgId: mcnOrg.id }) },
      mcnBossToken
    );
    assert.equal(dupPhone.status, 400);
    assert.match(dupPhone.json.error, /已在.*名册/);

    // 7) v5.3.0 strict RBAC: only super_admin may create/delete operator accounts; org_manager can only update own password
    const createSubOp = await req(
      '/api/admin/users',
      {
        method: 'POST',
        body: JSON.stringify({
          username: 'mcn_op_380',
          displayName: '亚优小审',
          password: 'Password123',
          role: 'operator',
          allowedOrgIds: [mcnOrg.id],
        }),
      },
      mcnBossToken
    );
    assert.equal(createSubOp.status, 403);

    const crossOrgOp = await req(
      '/api/admin/users',
      {
        method: 'POST',
        body: JSON.stringify({
          username: 'cross_op_380',
          password: 'Password123',
          allowedOrgIds: [brandOrg.id],
        }),
      },
      mcnBossToken
    );
    assert.equal(crossOrgOp.status, 403);

    const delAdminAttempt = await req(
      '/api/admin/users/adm-root',
      { method: 'DELETE' },
      mcnBossToken
    );
    assert.equal(delAdminAttempt.status, 403);

    const selfPwdOk = await req(
      `/api/admin/users/${mcnBoss.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ password: 'NewPassword123' }),
      },
      mcnBossToken
    );
    assert.equal(selfPwdOk.status, 200);

    // 8) xhs-posts/today returns hasPendingConfirm accurately
    const pendingPost = {
      id: 'xp-380-pend',
      creatorId: sampleCreator.id,
      dateStr: '2026-12-14',
      title: '测试待确认笔记',
      body: '测试正文',
      tags: ['#测试'],
      imageUrls: [],
      publishStatus: 'pending_confirm',
      updatedAt: '2026-12-21 12:00:00',
    };
    db.xhsPosts.push(pendingPost);
    db.mpBindings = db.mpBindings || {};
    db.mpBindings['mp-cr-380'] = sampleCreator.id;
    srv.store.save();
    const postsRes = await req('/api/mp/xhs-posts/today', { method: 'GET' }, signMpToken('mp-cr-380'));
    assert.equal(postsRes.status, 200);
    assert.equal(postsRes.json.hasPendingConfirm, true);

    // Releasing post pushes non-popup post_ready inbox notification
    const relRes = await req(
      `/api/admin/xhs-posts/${pendingPost.id}`,
      { method: 'PATCH', body: JSON.stringify({ publishStatus: 'ready' }) },
      mcnBossToken
    );
    assert.equal(relRes.status, 200);
    assert.ok(
      (sampleCreator.inboxNotifications || []).some(
        (n) => n.type === 'post_ready' && n.actionTarget === 'xhs' && n.autoPopup === false
      )
    );

    // 9) Rule-fallback topics deduplicated
    const genRes = await generateComprehensiveAiTopics({
      creator: sampleCreator,
      org: mcnOrg,
      db,
      isAd: false,
      count: 4,
    });
    const titles = (genRes.created || []).map((t) => t.title.trim().toLowerCase());
    assert.equal(new Set(titles).size, titles.length, `expected unique topic titles, got ${JSON.stringify(titles)}`);

    // 10) Batch delete pending micro-tasks
    const tDel1 = {
      id: 'mt-del-1',
      creatorId: sampleCreator.id,
      dateStr: '2026-12-21',
      seqNo: 10,
      title: '可删1',
      instruction: '测试',
      requirements: { requireImage: false, minImages: 0, maxImages: 3, requireTextOrVoice: true, minChars: 6 },
      rewardTokens: 20,
      status: 'pending',
    };
    const tDel2 = { ...tDel1, id: 'mt-del-2', seqNo: 11, title: '可删2' };
    db.microTasks.push(tDel1, tDel2);
    srv.store.save();
    const bdRes = await req(
      '/api/admin/micro-tasks/batch-delete',
      { method: 'POST', body: JSON.stringify({ taskIds: ['mt-del-1', 'mt-del-2'] }) },
      mcnBossToken
    );
    assert.equal(bdRes.status, 200);
    assert.equal(bdRes.json.deletedCount, 2);
  } finally {
    await srv.close();
  }
});
