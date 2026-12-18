import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { generateAccountPositioningPlan } from '../server/services/accountPlanEngine.mjs';
import { isCreatorMaterialDepleted, sendMaterialDepletionNudgeWecom } from '../server/wecomBotEngine.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function startTestServer() {
  const dir = makeTempDir('showme-v24-');
  const dbPath = path.join(dir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    dbPath,
    dir,
    app,
    async cleanup() {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function jsonReq(baseUrl, pathname, { method = 'GET', token = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

const VALID_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('v2.4.0 Mechanism 1 & 3 unit checks: org brand-ambassador card (no personal ad income) & individual 2-screen visual blueprint', async () => {
  // Org employee plan: MUST award 领航种草官 honorific card and ZERO personal ad-income numbers
  const orgPlan = await generateAccountPositioningPlan({
    creator: {
      id: 'c-org-emp',
      name: '周小禾',
      entryType: 'org',
      accountType: 'org_member',
      orgId: 'org-test',
      hasXhsAccount: false,
      onboardingProfile: {
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '品牌市场部内容专员',
        strengths: ['本职工作有专业干货经验'],
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: true },
      },
    },
    org: {
      id: 'org-test',
      orgName: '山野烘焙',
      incentiveNote: '每月累计机构内容积分前三名发放品牌激励奖金',
    },
    siblingCreators: [],
    llmConfig: { enabled: false },
  });

  assert.equal(orgPlan.growthAndIncomeHope, null);
  assert.ok(orgPlan.orgBrandCard);
  assert.equal(orgPlan.orgBrandCard.honorTitle, '山野烘焙 · 领航种草官');
  assert.ok(orgPlan.orgBrandCard.roleBadge);
  assert.ok(orgPlan.orgBrandCard.incentiveRule.includes('品牌激励奖金'));
  assert.ok(!JSON.stringify(orgPlan).includes('¥4,000'));
  assert.ok(!JSON.stringify(orgPlan).includes('月变现收入'));
  assert.ok(orgPlan.expectedNickname);
  assert.ok(orgPlan.expectedBio);

  // Individual blogger plan: MUST include 2-screen highlightBullets (3) and timelineStages (3)
  const indPlan = await generateAccountPositioningPlan({
    creator: {
      id: 'c-ind-1',
      name: '林小鹿',
      entryType: 'individual',
      accountType: 'individual',
      hasXhsAccount: false,
      onboardingProfile: {
        occupationCategory: '穿搭/零售/线下门店',
        occupationDetail: '小个子通勤穿搭买手',
        strengths: ['身材好 / 审美在线会穿搭'],
        boundaries: { canShowFace: true, canRecordVoice: true, canShootWorkplace: false },
      },
    },
    org: null,
    siblingCreators: [],
    llmConfig: { enabled: false },
  });

  assert.equal(indPlan.orgBrandCard, null);
  assert.ok(Array.isArray(indPlan.highlightBullets) && indPlan.highlightBullets.length === 3);
  assert.ok(Array.isArray(indPlan.timelineStages) && indPlan.timelineStages.length === 3);
  assert.equal(indPlan.timelineStages[0].stageNo, '01');
  assert.equal(indPlan.timelineStages[2].stageNo, '03');
  assert.ok(indPlan.timelineStages[2].badgeText.includes('千粉单篇参考'));
});

test('v2.4.0 E2E: org_manager RBAC + admission gate + drift/monthly optimize + Material Pool decoupling + confirm-published & swap', async () => {
  const env = await startTestServer();
  try {
    // Super admin login
    const loginRes = await jsonReq(env.baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(loginRes.status, 200);
    const superToken = loginRes.data.token;

    // Create two partner orgs: orgA & orgB
    const orgARes = await jsonReq(env.baseUrl, '/api/admin/organizations', {
      method: 'POST',
      token: superToken,
      body: {
        orgName: '青禾烘焙',
        industry: '餐饮/烘焙/生活服务',
        tierKey: 'standard',
        billingModel: 'subscription_only',
        defaultOwnership: 'employee_personal',
      },
    });
    assert.equal(orgARes.status, 200);
    const orgA = orgARes.data.org;

    const orgBRes = await jsonReq(env.baseUrl, '/api/admin/organizations', {
      method: 'POST',
      token: superToken,
      body: {
        orgName: '他家美妆',
        industry: '美业/护肤/健康',
        tierKey: 'seed',
        billingModel: 'subscription_only',
        defaultOwnership: 'employee_personal',
      },
    });
    assert.equal(orgBRes.status, 200);
    const orgB = orgBRes.data.org;

    // ---------- Mechanism 2: org_manager role & RBAC isolation ----------
    // Must reject org_manager without allowedOrgIds
    const badMgr = await jsonReq(env.baseUrl, '/api/admin/users', {
      method: 'POST',
      token: superToken,
      body: {
        username: 'boss_bad',
        password: 'password123',
        displayName: '无机构老板',
        role: 'org_manager',
        allowedOrgIds: [],
      },
    });
    assert.equal(badMgr.status, 400);

    const mgrCreate = await jsonReq(env.baseUrl, '/api/admin/users', {
      method: 'POST',
      token: superToken,
      body: {
        username: 'boss_qinghe',
        password: 'password123',
        displayName: '青禾老板',
        role: 'org_manager',
        allowedOrgIds: [orgA.id],
      },
    });
    assert.equal(mgrCreate.status, 200);
    assert.equal(mgrCreate.data.adminUser.role, 'org_manager');

    const mgrLogin = await jsonReq(env.baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'boss_qinghe', password: 'password123' },
    });
    assert.equal(mgrLogin.status, 200);
    const mgrToken = mgrLogin.data.token;

    // org_manager bootstrap sees ONLY orgA and empty KB
    const mgrBoot = await jsonReq(env.baseUrl, '/api/bootstrap', { token: mgrToken });
    assert.equal(mgrBoot.status, 200);
    assert.equal(mgrBoot.data.organizations.length, 1);
    assert.equal(mgrBoot.data.organizations[0].id, orgA.id);
    assert.equal(mgrBoot.data.knowledgeBase.operatorSopText, '');
    assert.equal(mgrBoot.data.llmConfig, null);

    // org_manager CANNOT edit platform KB, settings, or orgB
    const kbBlock = await jsonReq(env.baseUrl, '/api/admin/knowledge-base', {
      method: 'PATCH',
      token: mgrToken,
      body: { operatorSopText: 'hacked' },
    });
    assert.equal(kbBlock.status, 403);

    const orgBEditBlock = await jsonReq(env.baseUrl, `/api/admin/organizations/${orgB.id}/profile`, {
      method: 'PATCH',
      token: mgrToken,
      body: { forbiddenWords: ['违禁'] },
    });
    assert.equal(orgBEditBlock.status, 403);

    // org_manager CAN update own orgA selling points, forbiddenWords & incentiveNote
    const orgAEditOk = await jsonReq(env.baseUrl, `/api/admin/organizations/${orgA.id}/profile`, {
      method: 'PATCH',
      token: mgrToken,
      body: {
        coreSellingPoints: ['每日现烤零反式脂肪'],
        forbiddenWords: ['绝对最正宗'],
        incentiveNote: '积分兑换门店福利与季度种草奖金',
      },
    });
    assert.equal(orgAEditOk.status, 200);
    assert.equal(orgAEditOk.data.org.incentiveNote, '积分兑换门店福利与季度种草奖金');

    // Stranger enters with orgA inviteToken -> lands in pending_approval!
    const strangerLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_stranger_org_v24' },
    });
    assert.equal(strangerLogin.status, 200);
    const strangerToken = strangerLogin.data.mpToken;

    const strangerSubmit = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: strangerToken,
      body: {
        entryType: 'org',
        orgCode: orgA.inviteToken,
        name: '路人小张',
        hasXhsAccount: false,
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '品牌市场专员',
        strengths: ['本职工作有专业干货经验'],
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: true },
      },
    });
    assert.equal(strangerSubmit.status, 200);
    const strangerCreatorId = strangerSubmit.data.creator.id;
    assert.equal(strangerSubmit.data.creator.orgAdmissionStatus, 'pending_approval');

    const strangerTodayBlocked = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today?allowPending=1', {
      token: strangerToken,
    });
    assert.equal(strangerTodayBlocked.status, 200);
    assert.equal(strangerTodayBlocked.data.pendingOrgApproval, true);
    assert.equal(strangerTodayBlocked.data.bundle.currentTask, null);

    // org_manager approves stranger -> orgAdmissionStatus becomes 'approved'
    const approveRes = await jsonReq(
      env.baseUrl,
      `/api/admin/organizations/${orgA.id}/members/${strangerCreatorId}/approve`,
      { method: 'POST', token: mgrToken, body: {} }
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.data.creator.orgAdmissionStatus, 'approved');

    // org_manager removes departed/rogue member -> detached immediately
    const removeRes = await jsonReq(
      env.baseUrl,
      `/api/admin/organizations/${orgA.id}/members/${strangerCreatorId}/remove`,
      { method: 'POST', token: mgrToken, body: {} }
    );
    assert.equal(removeRes.status, 200);
    assert.equal(removeRes.data.removedCreatorId, strangerCreatorId);
    assert.equal(
      removeRes.data.creators.some((c) => c.id === strangerCreatorId),
      false
    );

    // ---------- Mechanism 1, 3, 4, 5: Individual blogger full loop ----------
    const indLogin = await jsonReq(env.baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_ind_v24_loop' },
    });
    const indToken = indLogin.data.mpToken;

    const indOnboard = await jsonReq(env.baseUrl, '/api/mp/onboarding/submit', {
      method: 'POST',
      token: indToken,
      body: {
        entryType: 'individual',
        name: '阿珍',
        hasXhsAccount: true,
        xhsAccountInput: '26298171083',
        occupationCategory: '餐饮/烘焙/生活服务',
        occupationDetail: '居家手作烘焙博主',
        strengths: ['生活巧手（做饭/收纳/布置审美）'],
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
      },
    });
    assert.equal(indOnboard.status, 200);
    const indCreatorId = indOnboard.data.creator.id;
    // Registration bonus ledger populated
    assert.ok(indOnboard.data.creator.tokenBalance > 0);
    assert.ok(indOnboard.data.creator.tokenLedger.length >= 1);

    // Unlock & confirm blueprint
    const unlockRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/unlock-blueprint', {
      method: 'POST',
      token: indToken,
      body: {},
    });
    assert.equal(unlockRes.status, 200);
    const confirmPlanRes = await jsonReq(env.baseUrl, '/api/mp/onboarding/respond-plan', {
      method: 'POST',
      token: indToken,
      body: { action: 'confirm' },
    });
    assert.equal(confirmPlanRes.status, 200);
    assert.equal(confirmPlanRes.data.onboardingStatus, 'active');

    // Profile drift soft alert via monitor sync + dismiss
    const driftSync = await jsonReq(env.baseUrl, `/api/admin/creators/${indCreatorId}/sync-xhs-monitor`, {
      method: 'POST',
      token: superToken,
      body: {
        mockProfileData: {
          profileSnapshot: {
            nickname: '阿珍改了个全新网名',
            bio: '随便写的新简介',
          },
          recentNotesSample: [],
        },
      },
    });
    assert.equal(driftSync.status, 200);
    assert.equal(driftSync.data.result.driftDetected, true);
    assert.ok(driftSync.data.creator.profileDriftAlert?.message);

    const dismissDrift = await jsonReq(env.baseUrl, '/api/mp/onboarding/dismiss-drift-alert', {
      method: 'POST',
      token: indToken,
      body: {},
    });
    assert.equal(dismissDrift.status, 200);
    assert.equal(dismissDrift.data.creator.profileDriftAlert, null);

    // Monthly 1x official persona optimization: 1st succeeds (200), 2nd in same month returns 429
    const opt1 = await jsonReq(env.baseUrl, '/api/mp/onboarding/request-persona-optimize', {
      method: 'POST',
      token: indToken,
      body: { note: '想换一个更温柔治愈的烘焙昵称' },
    });
    assert.equal(opt1.status, 200);
    assert.equal(opt1.data.quotaRemaining, 0);

    const opt2 = await jsonReq(env.baseUrl, '/api/mp/onboarding/request-persona-optimize', {
      method: 'POST',
      token: indToken,
      body: { note: '再改一次试试' },
    });
    assert.equal(opt2.status, 429);

    // Upload a test photo
    const uploadRes = await jsonReq(env.baseUrl, '/api/mp/upload/base64', {
      method: 'POST',
      token: indToken,
      body: { kind: 'images', base64Data: VALID_PNG_BASE64, filename: 'bake.png' },
    });
    assert.equal(uploadRes.status, 200);
    const imgUrl = uploadRes.data.url;

    // Individual dailyRequiredCount === 0 (free pace!)
    const bundle0 = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', { token: indToken });
    assert.equal(bundle0.status, 200);
    assert.equal(bundle0.data.bundle.dailyRequiredCount, 0);
    assert.equal(bundle0.data.bundle.materialPoolCount, 0);
    const task1 = bundle0.data.bundle.currentTask;

    // Submit task 1 -> withdraw before review -> draft restored -> resubmit!
    const sub1 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task1.id}/submit`, {
      method: 'POST',
      token: indToken,
      body: { imageUrls: [imgUrl], inputText: '第一版不小心写错字的巴斯克烤温体验记录' },
    });
    assert.equal(sub1.status, 200);
    assert.equal(sub1.data.task.status, 'reviewing');

    const withdraw1 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task1.id}/withdraw`, {
      method: 'POST',
      token: indToken,
      body: {},
    });
    assert.equal(withdraw1.status, 200);
    assert.equal(withdraw1.data.restoredSubmission.inputText, '第一版不小心写错字的巴斯克烤温体验记录');
    assert.equal(withdraw1.data.task.status, 'pending');

    // Resubmit task 1 cleanly
    const sub1b = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task1.id}/submit`, {
      method: 'POST',
      token: indToken,
      body: { imageUrls: [imgUrl], inputText: '220度烤22分钟表面焦糖刚刚好，冷藏一夜流心巨绝' },
    });
    assert.equal(sub1b.status, 200);

    // Submit task 2 & task 3 on the SAME day!
    const task2 = sub1b.data.nextTask;
    const sub2 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task2.id}/submit`, {
      method: 'POST',
      token: indToken,
      body: { imageUrls: [imgUrl], inputText: '淡奶油选动物奶油千万别买植脂奶油，口感差十倍' },
    });
    assert.equal(sub2.status, 200);

    const task3 = sub2.data.nextTask;
    const sub3 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task3.id}/submit`, {
      method: 'POST',
      token: indToken,
      body: { imageUrls: [imgUrl], inputText: '新手买烤箱认准上下独立控温，32升家用最省心' },
    });
    assert.equal(sub3.status, 200);

    // org_manager CANNOT review tasks (403)
    const mgrReviewBlock = await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${task1.id}/review`, {
      method: 'POST',
      token: mgrToken,
      body: { decision: 'approve' },
    });
    assert.equal(mgrReviewBlock.status, 403);

    // Super admin approves task 1, task 2, task 3 ->
    // Task 1 generates 1 active post (consumedByPostId set); Task 2 & Task 3 banked in Material Pool (materialPoolCount === 2)!
    const rev1 = await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${task1.id}/review`, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' },
    });
    assert.equal(rev1.status, 200);

    // Cannot withdraw after approval (409)
    const withdrawApproved = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task1.id}/withdraw`, {
      method: 'POST',
      token: indToken,
      body: {},
    });
    assert.equal(withdrawApproved.status, 409);

    const rev2 = await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${task2.id}/review`, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' },
    });
    assert.equal(rev2.status, 200);

    const rev3 = await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${task3.id}/review`, {
      method: 'POST',
      token: superToken,
      body: { decision: 'approve' },
    });
    assert.equal(rev3.status, 200);

    const indPostsAfter3 = rev3.data.xhsPosts.filter((p) => p.creatorId === indCreatorId);
    assert.equal(indPostsAfter3.length, 1, 'Must NOT overwrite or generate multiple unconsumed posts');
    const post1 = indPostsAfter3[0];
    assert.deepEqual(post1.sourceTaskIds, [task1.id]);

    const bundleAfter3 = await jsonReq(env.baseUrl, '/api/mp/micro-tasks/today', { token: indToken });
    assert.equal(bundleAfter3.data.bundle.materialPoolCount, 2, 'Tasks 2 and 3 must stay banked in Material Pool');

    // Operator confirms & dispatches post 1, then recalls it, then dispatches again
    const dispatchPost1 = await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${post1.id}`, {
      method: 'PATCH',
      token: superToken,
      body: { title: '巴斯克220度烤法大实话', publishStatus: 'ready' },
    });
    assert.equal(dispatchPost1.status, 200);
    assert.equal(dispatchPost1.data.post.publishStatus, 'ready');

    const recallPost1 = await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${post1.id}/recall`, {
      method: 'POST',
      token: superToken,
      body: {},
    });
    assert.equal(recallPost1.status, 200);
    assert.equal(recallPost1.data.post.publishStatus, 'pending_confirm');

    // Re-dispatch post 1
    await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${post1.id}`, {
      method: 'PATCH',
      token: superToken,
      body: { title: '巴斯克220度烤法大实话', publishStatus: 'ready' },
    });

    // Creator claims post 1 (step 1 copy) -> still NOT considered used/published, materialPoolCount still 2!
    const claimPost1 = await jsonReq(env.baseUrl, `/api/mp/xhs-posts/${post1.id}/claim-publish`, {
      method: 'POST',
      token: indToken,
      body: {},
    });
    assert.equal(claimPost1.status, 200);
    assert.equal(claimPost1.data.post.publishStatus, 'claimed');

    // Even if post1 had yesterday's dateStr, GET /api/mp/xhs-posts/today MUST still carry it over!
    const db = env.app.store.getDb();
    const dbPost1 = db.xhsPosts.find((p) => p.id === post1.id);
    dbPost1.dateStr = '2026-12-17';
    const xhsCarryOver = await jsonReq(env.baseUrl, '/api/mp/xhs-posts/today', { token: indToken });
    assert.equal(xhsCarryOver.status, 200);
    assert.equal(xhsCarryOver.data.posts.length, 1);
    assert.equal(xhsCarryOver.data.posts[0].id, post1.id);
    assert.equal(xhsCarryOver.data.materialPoolCount, 2);

    // Creator taps 「我已发布到小红书（解锁下一篇）」 with share link -> +10 bonus & auto-dequeues task 2 into post 2!
    const confirmPub1 = await jsonReq(env.baseUrl, `/api/mp/xhs-posts/${post1.id}/confirm-published`, {
      method: 'POST',
      token: indToken,
      body: { shareText: '快来看我的巴斯克笔记 https://xhslink.com/a/bakePost123 好吃绝了' },
    });
    assert.equal(confirmPub1.status, 200);
    assert.equal(confirmPub1.data.post.publishStatus, 'monitored_published');
    assert.equal(confirmPub1.data.post.publishedNoteUrl, 'https://xhslink.com/a/bakePost123');
    assert.equal(confirmPub1.data.bonusGranted, 10);
    assert.equal(confirmPub1.data.nextPostQueued, true);
    assert.equal(confirmPub1.data.materialPoolCount, 1);
    const post2 = confirmPub1.data.nextPost;
    assert.ok(post2 && post2.id !== post1.id);
    assert.deepEqual(post2.sourceTaskIds, [task2.id]);

    // Channel A auto-verify via JustOneAPI monitor sync on post 2 -> auto-marks monitored_published & dequeues task 3!
    await jsonReq(env.baseUrl, `/api/admin/xhs-posts/${post2.id}`, {
      method: 'PATCH',
      token: superToken,
      body: { title: '淡奶油选动物奶油避坑指南', publishStatus: 'ready' },
    });
    const autoVerifyRes = await jsonReq(env.baseUrl, `/api/admin/creators/${indCreatorId}/sync-xhs-monitor`, {
      method: 'POST',
      token: superToken,
      body: {
        mockProfileData: {
          profileSnapshot: { nickname: '阿珍的烘焙笔记', bio: '' },
          recentNotesSample: [
            { noteId: '67890abcdef1234567890abc', title: '淡奶油选动物奶油避坑指南！真实实测' },
          ],
        },
      },
    });
    assert.equal(autoVerifyRes.status, 200);
    assert.equal(autoVerifyRes.data.result.autoPublishedPost?.id, post2.id);
    assert.equal(autoVerifyRes.data.result.nextGeneratedPost?.sourceTaskIds?.[0], task3.id);
    assert.equal(autoVerifyRes.data.result.materialPoolCount, 0);

    // Rejected task: creatorNote to reviewer + 1x/day swap escape hatch
    const task4 = bundleAfter3.data.bundle.currentTask;
    await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task4.id}/submit`, {
      method: 'POST',
      token: indToken,
      body: { imageUrls: [imgUrl], inputText: '第一版提交有点糊请审核看看' },
    });
    await jsonReq(env.baseUrl, `/api/admin/micro-tasks/${task4.id}/review`, {
      method: 'POST',
      token: superToken,
      body: { decision: 'reject', publicFeedback: '画面略糊请重拍' },
    });
    const resubWithNote = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task4.id}/submit`, {
      method: 'POST',
      token: indToken,
      body: {
        imageUrls: [imgUrl],
        inputText: '换了窗边自然光重拍清晰版，纹理一眼看清',
        creatorNote: '今天门店巴斯克卖完了，换拍了同款原料特写可以吗',
      },
    });
    assert.equal(resubWithNote.status, 200);
    assert.equal(
      resubWithNote.data.task.submission.creatorNote,
      '今天门店巴斯克卖完了，换拍了同款原料特写可以吗'
    );

    // Swap current task (1st swap succeeds 200; 2nd swap same day returns 429)
    const task5 = resubWithNote.data.nextTask;
    const swap1 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${task5.id}/swap`, {
      method: 'POST',
      token: indToken,
      body: { reason: '今天不在烘焙间，换一道口述题' },
    });
    assert.equal(swap1.status, 200);
    assert.equal(swap1.data.skippedTask.status, 'skipped');
    assert.notEqual(swap1.data.nextTask.id, task5.id);

    const swap2 = await jsonReq(env.baseUrl, `/api/mp/micro-tasks/${swap1.data.nextTask.id}/swap`, {
      method: 'POST',
      token: indToken,
      body: { reason: '再换一次' },
    });
    assert.equal(swap2.status, 429);

    // Material depletion detector check (0 pool, no active post, >=3 days inactive)
    const dryCreator = {
      id: 'c-dry-1',
      name: '断粮博主',
      onboardingStatus: 'active',
      onboardedAt: '2026-12-01',
    };
    const dryDb = { creators: [dryCreator], microTasks: [], xhsPosts: [] };
    const depCheck = isCreatorMaterialDepleted(dryCreator, dryDb, 3);
    assert.equal(depCheck.depleted, true);
    const nudgeRes = await sendMaterialDepletionNudgeWecom({
      creator: dryCreator,
      org: null,
      db: dryDb,
      force: false,
    });
    assert.equal(nudgeRes.skipped, undefined);
    assert.ok(nudgeRes.preview.includes('素材弹药库已经见底断粮'));
  } finally {
    await env.cleanup();
  }
});
