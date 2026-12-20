import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { generateMpUrlLinkWithMeta } from '../server/mpAuth.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v320-'));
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
    adminToken,
    req,
    close: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('v3.2.0 generateMpUrlLinkWithMeta prioritizes release env_version before trial', async () => {
  const origFetch = globalThis.fetch;
  const seenEnvs = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('cgi-bin/token')) {
      return new Response(JSON.stringify({ access_token: 'tok-test', expires_in: 7200 }), {
        headers: { 'content-type': 'application/json' },
      });
    }
    if (u.includes('generate_urllink')) {
      const body = JSON.parse(opts.body);
      seenEnvs.push(body.env_version);
      if (body.env_version === 'release') {
        return new Response(JSON.stringify({ errcode: 0, url_link: 'https://wxaurl.cn/RELEASE123' }), {
          headers: { 'content-type': 'application/json' },
        });
      }
    }
    return new Response(JSON.stringify({ errcode: 40001, errmsg: 'unexpected' }), {
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const res = await generateMpUrlLinkWithMeta(
      { wxAppId: 'wxtest320', wxAppSecret: 'sectest320' },
      {
        path: 'pages/onboarding/index',
        query: 'entry=org&orgCode=yayou-2026',
        expireInterval: 30,
        forceRefresh: true,
      }
    );
    assert.equal(res.ok, true);
    assert.equal(res.envVersion, 'release');
    assert.equal(res.urlLink, 'https://wxaurl.cn/RELEASE123');
    assert.equal(seenEnvs[0], 'release');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v3.2.0 Module 0 + AI Agent end-to-end: invite lookup, transfer, MCN instant approve, org_manager RBAC, positioning push, tiered note edits, creator pitch, task submit', async () => {
  const app = await startTempServer();
  try {
    const db = app.db;
    const adminHeaders = { Authorization: `Bearer ${app.adminToken}` };

    // Create MCN org (yayou) and dual-role org_manager
    db.organizations.push({
      id: 'org-yayou-test',
      orgName: '杭州亚优文化',
      inviteToken: 'yayou-2026',
      industry: 'MCN 红人孵化',
      orgType: 'mcn',
      mcnFeatures: {
        disableLegacyFiller: true,
        allowDualRolePortal: true,
        instantDraftOnApprove: true,
        enableClientReview: true,
        showBriefHintToggle: true,
      },
      coreSellingPoints: ['真实感'],
      seoKeywords: ['护肤'],
      forbiddenWords: ['根治', '神药'],
      competitorWords: [],
      contentRatio: { personaDaily: 30, knowledgeGain: 40, softSeeding: 30 },
      contract: {
        contractNo: 'YAYOU-T1',
        tierName: 'MCN版',
        seatLimit: 50,
        monthlyFee: 0,
        monthlyTokenPool: 0,
        remainingTokenPool: 0,
        billingModel: 'subscription_plus_revshare',
        defaultOwnership: 'employee_personal',
        revShare: { creator: 70, org: 20, platform: 10 },
        startDate: '2026-12-01',
        endDate: '2027-12-01',
        status: 'active',
        monthlyGmvEstimate: 0,
        platformSettleAmount: 0,
        settlementStatus: 'settled',
      },
      commentInsights: [],
    });
    const yayouMgr = {
      id: 'admin-yayou-test',
      username: 'yayou_test',
      displayName: '亚优测试负责人',
      role: 'org_manager',
      canOperateWorkspace: true,
      allowedOrgIds: ['org-yayou-test'],
    };
    db.adminUsers.push(yayouMgr);
    app.store.save();
    const yayouHeaders = { Authorization: `Bearer ${signAdminToken(yayouMgr)}` };
    const legacyOrg = db.organizations.find((o) => o.orgType !== 'mcn' && o.id !== 'org-individual');
    assert.ok(legacyOrg);

    // 1) Single-org org_manager can get invite assets for own org, 403 on other org
    const inviteRes = await app.req('/api/admin/organizations/org-yayou-test/invite-assets', {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(inviteRes.status, 200);
    assert.equal(inviteRes.json.inviteToken, 'yayou-2026');
    assert.ok(inviteRes.json.inviteCopyText.includes('杭州亚优文化'));

    const crossInvite = await app.req(`/api/admin/organizations/${legacyOrg.id}/invite-assets`, {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(crossInvite.status, 403);

    // 2) Public org-by-code lookup (both orgCode and scene=o=...)
    const lookup1 = await app.req('/api/mp/onboarding/org-by-code?orgCode=yayou-2026');
    assert.equal(lookup1.status, 200);
    assert.equal(lookup1.json.org.id, 'org-yayou-test');
    const lookup2 = await app.req('/api/mp/onboarding/org-by-code?scene=o%3Dyayou-2026');
    assert.equal(lookup2.status, 200);
    assert.equal(lookup2.json.org.orgName, '杭州亚优文化');

    // 3) Existing individual creator clicks org invite -> apply-org-transfer keeps single record
    const mpLogin = await app.req('/api/mp/auth/login', {
      method: 'POST',
      body: JSON.stringify({ devOpenId: 'mp-test-transfer-01' }),
    });
    assert.equal(mpLogin.status, 200);
    const mpHeaders = { Authorization: `Bearer ${mpLogin.json.mpToken}` };

    const submitInd = await app.req('/api/mp/onboarding/submit', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({
        entryType: 'individual',
        name: '小满测试',
        hasXhsAccount: false,
        contactPhone: '13800138001',
        occupationCategory: '美业/护肤/健康',
        occupationDetail: '护肤分享',
        strengths: ['嘴皮子溜 / 声音好听能唠'],
        boundaries: { canShowFace: false, canRecordVoice: true, canShootWorkplace: false },
      }),
    });
    assert.equal(submitInd.status, 200);
    const creatorId = submitInd.json.creator.id;
    const creatorCountBefore = db.creators.length;

    const transferRes = await app.req('/api/mp/onboarding/apply-org-transfer', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({ orgCode: 'yayou-2026' }),
    });
    assert.equal(transferRes.status, 200);
    assert.equal(transferRes.json.pendingApproval, true);
    assert.equal(db.creators.length, creatorCountBefore);
    assert.equal(transferRes.json.creator.orgAdmissionStatus, 'pending_approval');

    const transferAgain = await app.req('/api/mp/onboarding/apply-org-transfer', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({ orgCode: 'yayou-2026' }),
    });
    assert.equal(transferAgain.json.alreadyPending, true);

    // 4) MCN approve by yayou org_manager -> instant active! (no pending_plan block)
    const approveRes = await app.req(
      `/api/admin/organizations/org-yayou-test/members/${creatorId}/approve`,
      { method: 'POST', headers: yayouHeaders, body: JSON.stringify({}) }
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.json.creator.orgAdmissionStatus, 'approved');
    assert.equal(approveRes.json.creator.onboardingStatus, 'active');

    // Legacy enterprise_kos approve stays pending_plan
    db.creators.push({
      id: 'c-legacy-test-1',
      name: '老企业测试员工',
      avatarText: '老',
      orgId: legacyOrg.id,
      orgName: legacyOrg.orgName,
      entryType: 'org',
      accountType: 'org_member',
      orgAdmissionStatus: 'pending_approval',
      onboardingStatus: 'pending_org_approval',
      niche: '企业员工',
      tokenBalance: 0,
      memories: [],
      tokenLedger: [],
    });
    app.store.save();
    const legAppRes = await app.req(
      `/api/admin/organizations/${legacyOrg.id}/members/c-legacy-test-1/approve`,
      { method: 'POST', headers: adminHeaders, body: JSON.stringify({}) }
    );
    assert.equal(legAppRes.status, 200);
    assert.equal(legAppRes.json.creator.onboardingStatus, 'pending_plan');

    // Cross-org positioning update -> 403 for yayou org_manager
    const crossPosRes = await app.req('/api/admin/creators/c-legacy-test-1/positioning-update', {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({ positioningTitle: '越权测试' }),
    });
    assert.equal(crossPosRes.status, 403);

    // 5) Non-blocking positioning update notification by yayou org_manager + MP read
    const posRes = await app.req(`/api/admin/creators/${creatorId}/positioning-update`, {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({
        positioningTitle: '敏感肌早八精简护肤日记',
        niche: '敏感肌精简护肤',
        coreDirection: '主打真实早八流程与成分避坑',
        styleNote: '像闺蜜发微信语音一样直接',
      }),
    });
    assert.equal(posRes.status, 200);
    const notifId = posRes.json.notification.id;
    assert.ok(notifId);

    const notifList = await app.req('/api/mp/notifications', { headers: mpHeaders });
    assert.equal(notifList.status, 200);
    assert.ok(notifList.json.unreadCount >= 1);
    const readRes = await app.req(`/api/mp/notifications/${notifId}/read`, {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(readRes.status, 200);
    assert.equal(readRes.json.notifications.find((n) => n.id === notifId).read, true);

    // 6) AI Agent Home + Organic Note Oral Edit (instant apply + memory saved)
    const todayStr = new Date().toISOString().slice(0, 10);
    const organicPost = {
      id: 'post-org-test-1',
      creatorId,
      dateStr: todayStr,
      headlineNotice: '今日笔记',
      title: '换季脸颊泛红自救清单',
      alternativeTitles: [],
      body: '这瓶修护霜我用了两周，泛红稳了很多。',
      tags: ['敏感肌修护'],
      coverUrl: '',
      imageUrls: [],
      contentFormat: 'image_post',
      isAd: false,
      publishStatus: 'ready',
      confirmedAt: '2026-12-20 20:00',
      updatedAt: '2026-12-20 20:00',
    };
    const adPost = {
      id: 'post-ad-test-1',
      creatorId,
      dateStr: todayStr,
      headlineNotice: '商单笔记',
      title: '修护精华真实打卡记录',
      alternativeTitles: [],
      body: '核心卖点是温和修护屏障和清爽不闷痘，每天早晚坚持用肤感很舒服。',
      tags: ['修护精华'],
      coverUrl: '',
      imageUrls: [],
      contentFormat: 'image_post',
      isAd: true,
      adBriefSnapshot: {
        brandName: '测试牌',
        productName: '修护精华',
        sellingPoints: ['温和修护屏障', '清爽不闷痘'],
        mustIncludeKeywords: ['修护精华'],
        forbiddenWords: ['根治', '神药'],
        adTone: '软广种草',
      },
      publishStatus: 'ready',
      confirmedAt: '2026-12-20 20:05',
      updatedAt: '2026-12-20 20:05',
    };
    const agentTask = {
      id: 'mt-agent-test-1',
      creatorId,
      dateStr: todayStr,
      seqNo: 1,
      taskKind: 'topic_production',
      title: '早八护肤桌面实拍',
      instruction: '随手说一句你早上护肤最离不开的一步',
      requirements: { requireImage: false, minImages: 0, maxImages: 3, requireTextOrVoice: true, minChars: 2 },
      rewardTokens: 10,
      status: 'pending',
      createdAt: '2026-12-20 20:00',
    };
    db.xhsPosts.push(organicPost, adPost);
    db.microTasks.push(agentTask);
    app.store.save();

    const homeRes = await app.req('/api/mp/agent/home', { headers: mpHeaders });
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.json.isMcnMode, true);
    assert.ok(homeRes.json.pendingDrawer.readyPosts.length >= 2);
    assert.ok(homeRes.json.messages.some((m) => m.kind === 'positioning_card'));

    const editOrgRes = await app.req('/api/mp/agent/chat', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({
        contextType: 'post',
        contextId: 'post-org-test-1',
        text: '口吻改得更接地气更短一点，像跟朋友唠嗑',
      }),
    });
    assert.equal(editOrgRes.status, 200);
    assert.equal(editOrgRes.json.intent, 'note_edit');
    assert.ok([...editOrgRes.json.updatedPost.title].length <= 20);
    const liveCreator = db.creators.find((c) => c.id === creatorId);
    assert.ok(liveCreator.memories.some((m) => m.source === 'AI 经纪人口头改稿'));

    // 7) Ad Guardrail A: green-light soft polish succeeds & records agentRevisionHistory
    const greenAdRes = await app.req('/api/mp/agent/chat', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({
        contextType: 'post',
        contextId: 'post-ad-test-1',
        text: '口吻再自然一点，保留修护精华和两个核心卖点',
      }),
    });
    assert.equal(greenAdRes.status, 200);
    assert.equal(greenAdRes.json.replyMessage.kind, 'note_card');
    const adAfterGreen = db.xhsPosts.find((p) => p.id === 'post-ad-test-1');
    assert.ok(Array.isArray(adAfterGreen.agentRevisionHistory) && adAfterGreen.agentRevisionHistory.length >= 1);

    // 8) Ad Guardrail B: forbidden word / delete core selling point NEVER overwrites ad draft
    const origAdBody = adAfterGreen.body;
    const blockAdRes = await app.req('/api/mp/agent/chat', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({
        contextType: 'post',
        contextId: 'post-ad-test-1',
        text: '删掉温和修护屏障这个卖点，换成能根治神药',
      }),
    });
    assert.equal(blockAdRes.status, 200);
    assert.equal(blockAdRes.json.replyMessage.kind, 'ad_escalation');
    const storedAd = db.xhsPosts.find((p) => p.id === 'post-ad-test-1');
    assert.equal(storedAd.body, origAdBody);
    assert.ok(storedAd.adRevisionRequests.some((r) => r.status === 'pending'));

    // Resolve ad revision request from admin side
    const reqId = storedAd.adRevisionRequests[0].id;
    const resolveRes = await app.req(
      `/api/admin/xhs-posts/post-ad-test-1/ad-revision-requests/${reqId}/resolve`,
      { method: 'POST', headers: yayouHeaders, body: JSON.stringify({}) }
    );
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.json.request.status, 'resolved');

    // 9) Task material submission inside Agent enters reviewing
    const taskSubRes = await app.req('/api/mp/agent/chat', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({
        contextType: 'task',
        contextId: 'mt-agent-test-1',
        submitAsTask: true,
        text: '早上洗完脸必涂保湿霜，不然妆面卡粉很严重',
      }),
    });
    assert.equal(taskSubRes.status, 200);
    assert.equal(taskSubRes.json.intent, 'task_submit');
    assert.equal(db.microTasks.find((t) => t.id === 'mt-agent-test-1').status, 'reviewing');

    // 10) Creator self-pitched topic -> Topic Center
    const pitchRes = await app.req('/api/mp/agent/chat', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({
        text: '我想拍这个选题 https://www.xiaohongshu.com/explore/abc123 早八五分钟出门清单',
      }),
    });
    assert.equal(pitchRes.status, 200);
    assert.equal(pitchRes.json.intent, 'creator_pitch');
    assert.equal(pitchRes.json.createdTopic.sourceType, 'creator_pitch');
    assert.ok(db.contentTopics.some((t) => t.id === pitchRes.json.createdTopic.id));

    // 11) Batch approve test (by yayou org_manager) + cross-org 403
    db.creators.push({
      id: 'c-batch-test-1',
      name: '批量审批测试',
      avatarText: '批',
      orgId: 'org-yayou-test',
      orgName: '杭州亚优文化',
      entryType: 'org',
      accountType: 'org_member',
      orgAdmissionStatus: 'pending_approval',
      onboardingStatus: 'pending_org_approval',
      niche: '穿搭分享',
      tokenBalance: 0,
      memories: [],
      tokenLedger: [],
    });
    app.store.save();
    const batchRes = await app.req('/api/admin/organizations/org-yayou-test/members/batch-approve', {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({ creatorIds: ['c-batch-test-1'] }),
    });
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.json.approvedCount, 1);
    assert.equal(db.creators.find((c) => c.id === 'c-batch-test-1').onboardingStatus, 'active');

    const crossBatch = await app.req(`/api/admin/organizations/${legacyOrg.id}/members/batch-approve`, {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({ creatorIds: [] }),
    });
    assert.equal(crossBatch.status, 403);
  } finally {
    await app.close();
  }
});
