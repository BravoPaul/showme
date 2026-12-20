import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { generateMpUrlLinkWithMeta } from '../server/mpAuth.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v322-'));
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

test('v3.2.2 generateMpUrlLinkWithMeta prioritizes release by default and supports trial override', async () => {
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
      return new Response(
        JSON.stringify({ errcode: 0, url_link: `https://wxaurl.cn/${body.env_version.toUpperCase()}` }),
        { headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ errcode: 40001, errmsg: 'unexpected' }), {
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const rel = await generateMpUrlLinkWithMeta(
      { wxAppId: 'wxtest322', wxAppSecret: 'sectest322' },
      { path: 'pages/onboarding/index', query: 'entry=org&orgCode=yayou-2026', expireInterval: 30, forceRefresh: true }
    );
    assert.equal(rel.ok, true);
    assert.equal(rel.envVersion, 'release');
    assert.equal(seenEnvs[0], 'release');

    const tr = await generateMpUrlLinkWithMeta(
      { wxAppId: 'wxtest322', wxAppSecret: 'sectest322' },
      {
        path: 'pages/onboarding/index',
        query: 'entry=org&orgCode=yayou-2026',
        envVersion: 'trial',
        expireInterval: 30,
        forceRefresh: true,
      }
    );
    assert.equal(tr.ok, true);
    assert.equal(tr.envVersion, 'trial');
    assert.equal(seenEnvs[1], 'trial');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v3.2.2 org invite, lookup, transfer, MCN instant approve & batch approve (AI agent & notifications removed)', async () => {
  const app = await startTempServer();
  try {
    const db = app.db;
    const adminHeaders = { Authorization: `Bearer ${app.adminToken}` };

    assert.equal(db.schemaVersion, 16);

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
      forbiddenWords: ['根治'],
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

    // 1) Invite assets allowed for own org, 403 cross-org
    const inviteRes = await app.req('/api/admin/organizations/org-yayou-test/invite-assets', {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(inviteRes.status, 200);
    assert.equal(inviteRes.json.inviteToken, 'yayou-2026');
    assert.ok(inviteRes.json.inviteCopyText.includes('杭州亚优文化'));
    assert.ok(inviteRes.json.inviteCopyText.includes('今日任务与每日笔记'));

    const crossInvite = await app.req(`/api/admin/organizations/${legacyOrg.id}/invite-assets`, {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(crossInvite.status, 403);

    // 2) Public org-by-code lookup (orgCode & scene=o=...)
    const lookup1 = await app.req('/api/mp/onboarding/org-by-code?orgCode=yayou-2026');
    assert.equal(lookup1.status, 200);
    assert.equal(lookup1.json.org.id, 'org-yayou-test');
    const lookup2 = await app.req('/api/mp/onboarding/org-by-code?scene=o%3Dyayou-2026');
    assert.equal(lookup2.status, 200);
    assert.equal(lookup2.json.org.orgName, '杭州亚优文化');

    // 3) Existing individual creator clicks org invite -> transfer keeps single record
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

    // 4) MCN approve -> instant active!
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

    // 5) Batch approve + cross-org 403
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

    // 6) Confirm removed endpoints are no longer registered (404 or default-deny 401)
    const agentGone = await app.req('/api/mp/agent/home', { headers: mpHeaders });
    assert.ok(agentGone.status === 404 || agentGone.status === 401);
    const notifGone = await app.req('/api/mp/notifications', { headers: mpHeaders });
    assert.ok(notifGone.status === 404 || notifGone.status === 401);
    const posGone = await app.req(`/api/admin/creators/${creatorId}/positioning-update`, {
      method: 'POST',
      headers: yayouHeaders,
      body: JSON.stringify({ positioningTitle: 'x' }),
    });
    assert.equal(posGone.status, 404);
  } finally {
    await app.close();
  }
});

test('v3.2.3 personalized mcn_blogger_goals onboarding & waiting status vs standard validation', async () => {
  const app = await startTempServer();
  try {
    const db = app.db;
    db.organizations.push({
      id: 'org-yayou-goals',
      orgName: '杭州亚优文化',
      inviteToken: 'yayou-2026',
      industry: 'MCN 红人孵化',
      orgType: 'mcn',
      onboardingConfig: {
        mode: 'mcn_blogger_goals',
        defaultNiche: '护肤/内容创作者',
      },
      coreSellingPoints: ['真实感'],
      seoKeywords: ['护肤'],
      forbiddenWords: ['根治'],
      competitorWords: [],
      contentRatio: { personaDaily: 30, knowledgeGain: 40, softSeeding: 30 },
      contract: {
        contractNo: 'YAYOU-G1',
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
    app.store.save();

    const legacyOrg = db.organizations.find((o) => o.orgType !== 'mcn' && o.id !== 'org-individual');
    assert.ok(legacyOrg);

    // 1) org-by-code returns onboardingMode
    const yayouLookup = await app.req('/api/mp/onboarding/org-by-code?orgCode=yayou-2026');
    assert.equal(yayouLookup.status, 200);
    assert.equal(yayouLookup.json.org.onboardingMode, 'mcn_blogger_goals');

    const legacyLookup = await app.req(
      `/api/mp/onboarding/org-by-code?orgCode=${encodeURIComponent(legacyOrg.inviteToken)}`
    );
    assert.equal(legacyLookup.status, 200);
    assert.equal(legacyLookup.json.org.onboardingMode, 'standard');

    // Login as fresh MCN applicant
    const mpLogin = await app.req('/api/mp/auth/login', {
      method: 'POST',
      body: JSON.stringify({ devOpenId: 'mp-test-yayou-goals-01' }),
    });
    assert.equal(mpLogin.status, 200);
    const mpHeaders = { Authorization: `Bearer ${mpLogin.json.mpToken}` };

    // 2) Missing bloggerGoals on MCN org -> 400
    const missingGoals = await app.req('/api/mp/onboarding/submit', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({
        entryType: 'org',
        orgCode: 'yayou-2026',
        name: '亚优测试达人',
        hasXhsAccount: true,
        xhsAccountInput: 'yayou_xhs_888',
        boundaries: { canShowFace: false },
      }),
    });
    assert.equal(missingGoals.status, 400);

    // 3) Valid MCN bloggerGoals submit without occupationDetail/strengths -> 200 pending_org_approval
    const okSubmit = await app.req('/api/mp/onboarding/submit', {
      method: 'POST',
      headers: mpHeaders,
      body: JSON.stringify({
        entryType: 'org',
        orgCode: 'yayou-2026',
        name: '亚优测试达人',
        hasXhsAccount: true,
        xhsAccountInput: 'yayou_xhs_888',
        boundaries: { canShowFace: false },
        bloggerGoals: {
          targetFollowers: '10 万粉',
          targetMonthlyAdIncome: '3万–5万 / 月',
          liveStreamPlan: '非常希望，想纳入后续规划',
        },
      }),
    });
    assert.equal(okSubmit.status, 200);
    assert.equal(okSubmit.json.onboardingStatus, 'pending_org_approval');
    assert.equal(okSubmit.json.creator.orgAdmissionStatus, 'pending_approval');
    assert.equal(okSubmit.json.creator.onboardingProfile.mode, 'mcn_blogger_goals');
    assert.equal(okSubmit.json.creator.onboardingProfile.boundaries.canShowFace, false);
    assert.deepEqual(okSubmit.json.creator.onboardingProfile.bloggerGoals, {
      targetFollowers: '10 万粉',
      targetMonthlyAdIncome: '3万–5万 / 月',
      liveStreamPlan: '非常希望，想纳入后续规划',
    });
    const savedCreator = db.creators.find((c) => c.id === okSubmit.json.creator.id);
    assert.ok(savedCreator);
    const goalMemory = (savedCreator.memories || []).find((m) => m.source === '入驻目标破冰');
    assert.ok(goalMemory);
    assert.ok(goalMemory.content.includes('10 万粉'));
    assert.ok(goalMemory.content.includes('3万–5万 / 月'));
    assert.ok(goalMemory.content.includes('不露脸'));

    // 4) Standard individual & enterprise_kos still require occupationDetail & strengths
    const indLogin = await app.req('/api/mp/auth/login', {
      method: 'POST',
      body: JSON.stringify({ devOpenId: 'mp-test-std-01' }),
    });
    const indHeaders = { Authorization: `Bearer ${indLogin.json.mpToken}` };
    const indFail = await app.req('/api/mp/onboarding/submit', {
      method: 'POST',
      headers: indHeaders,
      body: JSON.stringify({
        entryType: 'individual',
        name: '普通测试',
        hasXhsAccount: false,
        bloggerGoals: {
          targetFollowers: '5 万粉',
          targetMonthlyAdIncome: '1万–3万 / 月',
          liveStreamPlan: '暂不考虑，专注图文与接广',
        },
      }),
    });
    assert.equal(indFail.status, 400);

    const legFail = await app.req('/api/mp/onboarding/submit', {
      method: 'POST',
      headers: indHeaders,
      body: JSON.stringify({
        entryType: 'org',
        orgCode: legacyOrg.inviteToken,
        name: '老企业测试',
        hasXhsAccount: false,
        bloggerGoals: {
          targetFollowers: '5 万粉',
          targetMonthlyAdIncome: '1万–3万 / 月',
          liveStreamPlan: '暂不考虑，专注图文与接广',
        },
      }),
    });
    assert.equal(legFail.status, 400);
  } finally {
    await app.close();
  }
});
