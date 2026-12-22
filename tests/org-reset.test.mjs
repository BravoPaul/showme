import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createAppServer } from '../server/index.mjs';
import { createStore, SCHEMA_VERSION } from '../server/store.mjs';
import { hashPassword } from '../server/adminAuth.mjs';
import { signMpToken } from '../server/mpAuth.mjs';
import {
  findOrganizationByQuery,
  resetOrganizationData,
} from '../server/services/orgResetService.mjs';

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(process.cwd(), 'scripts', 'reset-org.mjs');

function makeTempDir(prefix = 'showme-org-reset-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function buildSampleDb() {
  return {
    schemaVersion: SCHEMA_VERSION,
    adminUsers: [
      {
        id: 'adm-root',
        username: 'admin',
        displayName: '主管理员',
        role: 'super_admin',
        allowedOrgIds: [],
        passwordHash: hashPassword('showme2026'),
        createdAt: '2026-12-20 10:00',
      },
      {
        id: 'adm-yayou',
        username: 'yayou',
        displayName: '饶旭',
        role: 'org_manager',
        allowedOrgIds: ['org-yayou'],
        canOperateWorkspace: true,
        passwordHash: hashPassword('yayou2026'),
        createdAt: '2026-12-20 10:00',
      },
    ],
    organizations: [
      {
        id: 'org-yayou',
        orgName: '杭州亚优文化传播有限公司',
        inviteToken: 'yayou-2026',
        orgType: 'mcn',
        mcnFeatures: {
          disableLegacyFiller: true,
          allowDualRolePortal: true,
          instantDraftOnApprove: true,
          enableClientReview: true,
          showBriefHintToggle: true,
        },
        industry: 'MCN 红人孵化',
        coreSellingPoints: ['真实感口语'],
        seoKeywords: ['护肤测评'],
        forbiddenWords: ['根治'],
        competitorWords: [],
        contentRatio: { personaDaily: 30, knowledgeGain: 40, softSeeding: 30 },
        contract: {
          contractNo: 'SM-YAYOU-01',
          tierName: 'MCN 合作版',
          seatLimit: 50,
          monthlyFee: 0,
          monthlyTokenPool: 10000,
          remainingTokenPool: 6420,
          defaultOwnership: 'employee_personal',
          revShare: { creator: 70, org: 20, platform: 10 },
          startDate: '2026-12-01',
          endDate: '2027-12-01',
          status: 'active',
          monthlyGmvEstimate: 88000,
          platformSettleAmount: 0,
          settlementStatus: 'pending',
        },
        commentInsights: [
          { id: 'ci-y1', creatorName: '亚优测试1', noteTitle: 't', commenter: 'u', content: '怎么买', intent: '询价', sentiment: 'positive', time: '刚刚', replied: false },
        ],
        wecomConfig: {
          enabled: true,
          webhookUrl: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=keep-me',
          morningTime: '10:00',
          eveningTime: '20:30',
          notifyOnPublish: true,
          lastMorningPushDate: '2026-12-20',
          lastEveningPushDate: '2026-12-19',
          lastPushPreview: 'preview text',
          lastPushAt: '2026-12-20 10:00',
        },
      },
      {
        id: 'org-yayou-sub',
        orgName: '杭州亚优测试分部',
        inviteToken: 'yayou-sub',
        orgType: 'enterprise_kos',
        industry: '护肤',
        coreSellingPoints: [],
        seoKeywords: [],
        forbiddenWords: [],
        competitorWords: [],
        contentRatio: { personaDaily: 30, knowledgeGain: 40, softSeeding: 30 },
        contract: {
          contractNo: 'SM-SUB-01',
          tierName: '种子版',
          seatLimit: 3,
          monthlyFee: 999,
          monthlyTokenPool: 3000,
          remainingTokenPool: 3000,
          defaultOwnership: 'employee_personal',
          revShare: { creator: 65, org: 15, platform: 20 },
          startDate: '2026-12-01',
          endDate: '2027-12-01',
          status: 'active',
          monthlyGmvEstimate: 0,
          platformSettleAmount: 0,
          settlementStatus: 'settled',
        },
        commentInsights: [],
        wecomConfig: {
          enabled: true,
          webhookUrl: '',
          morningTime: '10:00',
          eveningTime: '20:30',
          notifyOnPublish: true,
          lastMorningPushDate: '',
          lastEveningPushDate: '',
          lastPushPreview: '',
          lastPushAt: '',
        },
      },
      {
        id: 'org-shanye',
        orgName: '山野肌研所',
        inviteToken: 'shanye-2026',
        orgType: 'enterprise_kos',
        industry: '新消费护肤',
        coreSellingPoints: ['精简配方'],
        seoKeywords: ['油痘肌'],
        forbiddenWords: ['根治'],
        competitorWords: [],
        contentRatio: { personaDaily: 30, knowledgeGain: 40, softSeeding: 30 },
        contract: {
          contractNo: 'SM-SHANYE-01',
          tierName: '标准版',
          seatLimit: 6,
          monthlyFee: 1980,
          monthlyTokenPool: 7200,
          remainingTokenPool: 5640,
          defaultOwnership: 'employee_personal',
          revShare: { creator: 65, org: 15, platform: 20 },
          startDate: '2026-10-01',
          endDate: '2027-09-30',
          status: 'active',
          monthlyGmvEstimate: 48600,
          platformSettleAmount: 4210,
          settlementStatus: 'pending',
        },
        commentInsights: [{ id: 'ci-s1', creatorName: '林小满', noteTitle: 's', commenter: 'u', content: '求链接', intent: '询价', sentiment: 'positive', time: '12分钟前', replied: true }],
        wecomConfig: {
          enabled: true,
          webhookUrl: '',
          morningTime: '10:00',
          eveningTime: '20:30',
          notifyOnPublish: true,
          lastMorningPushDate: '2026-12-20',
          lastEveningPushDate: '',
          lastPushPreview: 'keep',
          lastPushAt: '2026-12-20 10:00',
        },
      },
    ],
    creators: [
      {
        id: 'c-y1',
        name: '亚优测试一号',
        orgId: 'org-yayou',
        orgName: '杭州亚优文化传播有限公司',
        accountType: 'org_member',
        entryType: 'org',
        onboardingStatus: 'active',
        orgAdmissionStatus: 'approved',
        loginAccount: 'yy1',
        wecomUserId: 'wecom-yy1',
        memories: [],
        tokenLedger: [],
      },
      {
        id: 'c-y2',
        name: '亚优待审二号',
        orgId: 'org-yayou',
        orgName: '杭州亚优文化传播有限公司',
        accountType: 'org_member',
        entryType: 'org',
        onboardingStatus: 'pending_org_approval',
        orgAdmissionStatus: 'pending_approval',
        loginAccount: 'yy2',
        memories: [],
        tokenLedger: [],
      },
      {
        id: 'c-y3-removed',
        name: '亚优曾被拒三号',
        accountType: 'individual',
        entryType: 'individual',
        onboardingStatus: 'org_removed_decision',
        orgAdmissionStatus: 'removed',
        orgRemovedNotice: {
          orgId: 'org-yayou',
          orgName: '杭州亚优文化传播有限公司',
          reasonType: 'application_declined',
          removedAt: '2026-12-20 11:00',
          message: 'declined',
        },
        memories: [],
        tokenLedger: [],
      },
      {
        id: 'c-s1',
        name: '林小满',
        orgId: 'org-shanye',
        orgName: '山野肌研所',
        accountType: 'org_member',
        entryType: 'org',
        onboardingStatus: 'active',
        orgAdmissionStatus: 'approved',
        loginAccount: 'xiaoman',
        wecomUserId: 'linxiaoman',
        memories: [],
        tokenLedger: [],
      },
      {
        id: 'c-ai-1',
        name: '成分避坑编辑部',
        accountType: 'platform_ai',
        memories: [],
        tokenLedger: [],
      },
    ],
    mpBindings: {
      'wx-yy1': 'c-y1',
      'wx-yy2': 'c-y2',
      'wx-yy3-removed': 'c-y3-removed',
      'wx-shanye-1': 'c-s1',
    },
    wecomBindings: {
      'wecom-yy1': 'c-y1',
      linxiaoman: 'c-s1',
    },
    microTasks: [
      { id: 'mt-y1', creatorId: 'c-y1', status: 'reviewing', title: '亚优任务1', dateStr: '2026-12-20' },
      { id: 'mt-y3', creatorId: 'c-y3-removed', status: 'approved', title: '亚优历史任务', dateStr: '2026-12-19' },
      { id: 'mt-s1', creatorId: 'c-s1', status: 'pending', title: '山野任务', dateStr: '2026-12-20' },
    ],
    xhsPosts: [
      { id: 'p-y1', creatorId: 'c-y1', title: '亚优笔记1', publishStatus: 'ready', dateStr: '2026-12-20' },
      { id: 'p-s1', creatorId: 'c-s1', title: '山野笔记1', publishStatus: 'ready', dateStr: '2026-12-20' },
    ],
    tasks: [
      { id: 't-y1', creatorId: 'c-y1', title: '旧版任务y' },
      { id: 't-s1', creatorId: 'c-s1', title: '旧版任务s' },
    ],
    contentTopics: [
      { id: 'tp-y1', orgId: 'org-yayou', creatorId: 'c-y1', title: '亚优选题1' },
      { id: 'tp-y2', orgId: 'org-yayou', creatorId: 'c-orphan', title: '亚优孤儿选题' },
      { id: 'tp-s1', orgId: 'org-shanye', creatorId: 'c-s1', title: '山野选题' },
    ],
    adCampaigns: [
      { id: 'ad-y1', orgId: 'org-yayou', title: '亚优商单1' },
      { id: 'ad-s1', orgId: 'org-shanye', title: '山野商单1' },
    ],
    externalViralPool: [
      { id: 'ev-y1', orgId: 'org-yayou', creatorId: 'c-y1', title: '亚优爆款' },
      { id: 'ev-s1', orgId: 'org-shanye', creatorId: 'c-s1', title: '山野爆款' },
    ],
    reviewLearningSamples: [
      { id: 'rls-y1', creatorId: 'c-y1', decision: 'approve' },
      { id: 'rls-s1', creatorId: 'c-s1', decision: 'approve' },
    ],
    methodology: { version: 'v2.1', archetypes: [], bannedWords: [], lexicon: [], commentPlaybook: [], evolutionLogs: [] },
    tokenRules: { dailyFree: 50, generate: 15, publish: 15, replyComment: 2, compilePlan: 10, materialReward: 25, inviteReward: 150, registerBonus: 50 },
  };
}

test('findOrganizationByQuery handles exact name, id, inviteToken, unique partial, ambiguous, and not found', () => {
  const orgs = buildSampleDb().organizations;

  assert.equal(findOrganizationByQuery(orgs, '杭州亚优文化传播有限公司').org?.id, 'org-yayou');
  assert.equal(findOrganizationByQuery(orgs, 'org-yayou').matchType, 'id');
  assert.equal(findOrganizationByQuery(orgs, 'YAYOU-2026').matchType, 'invite_token');
  assert.equal(findOrganizationByQuery(orgs, '传播有限').matchType, 'partial_name');
  assert.equal(findOrganizationByQuery(orgs, '传播有限').org?.id, 'org-yayou');
  assert.equal(findOrganizationByQuery(orgs, '山野').org?.id, 'org-shanye');
  assert.equal(findOrganizationByQuery(orgs, '亚优').status, 'ambiguous');
  assert.equal(findOrganizationByQuery(orgs, '亚优').matches.length, 2);
  assert.equal(findOrganizationByQuery(orgs, '不存在机构').status, 'not_found');
  assert.equal(findOrganizationByQuery(orgs, '   ').status, 'empty');
});

test('resetOrganizationData dry-run and full reset clear target org completely while preserving org config, adminUsers, platform_ai, and other orgs', () => {
  const db = buildSampleDb();
  const yayouOrg = db.organizations.find((o) => o.id === 'org-yayou');
  const shanyeOrg = db.organizations.find((o) => o.id === 'org-shanye');

  // Dry run makes zero mutations
  const dry = resetOrganizationData(db, yayouOrg, { dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.summary.counts.creators, 3);
  assert.equal(dry.summary.counts.mpBindings, 3);
  assert.equal(dry.summary.counts.wecomBindings, 1);
  assert.equal(dry.summary.counts.microTasks, 2);
  assert.equal(dry.summary.counts.xhsPosts, 1);
  assert.equal(dry.summary.counts.tasks, 1);
  assert.equal(dry.summary.counts.contentTopics, 2);
  assert.equal(dry.summary.counts.adCampaigns, 1);
  assert.equal(dry.summary.counts.externalViralPool, 1);
  assert.equal(dry.summary.counts.reviewLearningSamples, 1);
  assert.equal(dry.summary.counts.commentInsights, 1);
  assert.equal(dry.summary.keptAdminUsers.length, 1);
  assert.equal(dry.summary.keptAdminUsers[0].username, 'yayou');
  assert.equal(db.creators.length, 5);
  assert.equal(Object.keys(db.mpBindings).length, 4);

  // Full reset
  const done = resetOrganizationData(db, yayouOrg, { dryRun: false });
  assert.equal(done.dryRun, false);

  // Target org records cleared
  assert.deepEqual(
    db.creators.map((c) => c.id),
    ['c-s1', 'c-ai-1']
  );
  assert.deepEqual(db.mpBindings, { 'wx-shanye-1': 'c-s1' });
  assert.deepEqual(db.wecomBindings, { linxiaoman: 'c-s1' });
  assert.deepEqual(
    db.microTasks.map((t) => t.id),
    ['mt-s1']
  );
  assert.deepEqual(
    db.xhsPosts.map((p) => p.id),
    ['p-s1']
  );
  assert.deepEqual(
    db.tasks.map((t) => t.id),
    ['t-s1']
  );
  assert.deepEqual(
    db.contentTopics.map((t) => t.id),
    ['tp-s1']
  );
  assert.deepEqual(
    db.adCampaigns.map((c) => c.id),
    ['ad-s1']
  );
  assert.deepEqual(
    db.externalViralPool.map((v) => v.id),
    ['ev-s1']
  );
  assert.deepEqual(
    db.reviewLearningSamples.map((s) => s.id),
    ['rls-s1']
  );
  assert.deepEqual(yayouOrg.commentInsights, []);
  assert.equal(yayouOrg.contract.remainingTokenPool, 10000);
  assert.equal(yayouOrg.contract.monthlyGmvEstimate, 0);
  assert.equal(yayouOrg.wecomConfig.lastMorningPushDate, '');
  assert.equal(yayouOrg.wecomConfig.lastEveningPushDate, '');
  assert.equal(yayouOrg.wecomConfig.lastPushPreview, '');
  assert.equal(yayouOrg.wecomConfig.lastPushAt, '');
  // Config preserved
  assert.equal(yayouOrg.orgName, '杭州亚优文化传播有限公司');
  assert.equal(yayouOrg.inviteToken, 'yayou-2026');
  assert.equal(yayouOrg.wecomConfig.webhookUrl, 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=keep-me');
  assert.equal(yayouOrg.wecomConfig.enabled, true);
  assert.ok(db.adminUsers.some((u) => u.username === 'yayou'));
  // Other org untouched
  assert.equal(shanyeOrg.commentInsights.length, 1);
  assert.equal(shanyeOrg.contract.remainingTokenPool, 5640);
  assert.equal(shanyeOrg.contract.monthlyGmvEstimate, 48600);
});

test('HTTP reset-data API enforces RBAC, creates backup, persists reset, and resets MP tester state to brand new', async () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'db.json');
  fs.writeFileSync(dbPath, JSON.stringify(buildSampleDb(), null, 2), 'utf8');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // Unauthenticated -> 401
    const noAuth = await jsonReq(baseUrl, '/api/admin/organizations/org-yayou/reset-data', {
      method: 'POST',
      body: { dryRun: true },
    });
    assert.equal(noAuth.status, 401);

    // org_manager -> 403
    const yayouLogin = await jsonReq(baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'yayou', password: 'yayou2026' },
    });
    assert.equal(yayouLogin.status, 200);
    const forbidden = await jsonReq(baseUrl, '/api/admin/organizations/org-yayou/reset-data', {
      method: 'POST',
      token: yayouLogin.json.token,
      body: { dryRun: false },
    });
    assert.equal(forbidden.status, 403);

    // super_admin dry run -> 200, no backup, no mutation
    const adminLogin = await jsonReq(baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.json.token;

    const dry = await jsonReq(baseUrl, '/api/admin/organizations/org-yayou/reset-data', {
      method: 'POST',
      token: adminToken,
      body: { dryRun: true },
    });
    assert.equal(dry.status, 200);
    assert.equal(dry.json.dryRun, true);
    assert.equal(dry.json.backupFile, '');
    assert.equal(dry.json.summary.counts.creators, 3);
    assert.equal(app.store.getDb().creators.length, 5);

    // Verify previously bound tester sees bound state before reset
    const testerToken = signMpToken('wx-yy1');
    const mpBefore = await jsonReq(baseUrl, '/api/mp/onboarding/state', { token: testerToken });
    assert.equal(mpBefore.status, 200);
    assert.equal(mpBefore.json.hasDraft, true);

    // super_admin full reset
    const run = await jsonReq(baseUrl, '/api/admin/organizations/org-yayou/reset-data', {
      method: 'POST',
      token: adminToken,
      body: { dryRun: false },
    });
    assert.equal(run.status, 200);
    assert.equal(run.json.ok, true);
    assert.equal(run.json.dryRun, false);
    assert.match(run.json.backupFile, /^db\.json\.pre-reset-org-yayou\.\d+\.bak$/);
    assert.ok(fs.existsSync(path.join(dir, run.json.backupFile)));

    // Verify persisted JSON on disk
    const persisted = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    assert.equal(
      persisted.creators.filter((c) => c.orgId === 'org-yayou').length,
      0
    );
    assert.equal(persisted.mpBindings['wx-yy1'], undefined);
    assert.equal(persisted.mpBindings['wx-yy3-removed'], undefined);
    assert.equal(persisted.mpBindings['wx-shanye-1'], 'c-s1');

    // Verify previously bound MP tester (active AND removed) is now completely unbound
    const mpAfter = await jsonReq(baseUrl, '/api/mp/onboarding/state', { token: testerToken });
    assert.equal(mpAfter.status, 200);
    assert.equal(mpAfter.json.hasDraft, false);
    assert.equal(mpAfter.json.creator, null);
    assert.equal(mpAfter.json.org, null);

    const removedTesterToken = signMpToken('wx-yy3-removed');
    const mpRemovedAfter = await jsonReq(baseUrl, '/api/mp/onboarding/state', {
      token: removedTesterToken,
    });
    assert.equal(mpRemovedAfter.status, 200);
    assert.equal(mpRemovedAfter.json.hasDraft, false);
    assert.equal(mpRemovedAfter.json.creator, null);

    // Verify yayou org_manager account still works and sees empty org
    const yayouBoot = await jsonReq(baseUrl, '/api/bootstrap', { token: yayouLogin.json.token });
    assert.equal(yayouBoot.status, 200);
    assert.equal(yayouBoot.json.organizations.length, 1);
    assert.equal(yayouBoot.json.organizations[0].id, 'org-yayou');
    assert.equal(yayouBoot.json.creators.length, 0);
    assert.equal(yayouBoot.json.microTasks.length, 0);
    assert.equal(yayouBoot.json.xhsPosts.length, 0);
    assert.equal(yayouBoot.json.contentTopics.length, 0);
    assert.equal(yayouBoot.json.adCampaigns.length, 0);

    // Backup pruning keeps at most 5 pre-reset backups
    for (let i = 0; i < 6; i += 1) {
      app.store.createBackup('pre-reset-org-yayou');
    }
    const bakCount = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith('db.json.pre-reset-') && f.endsWith('.bak')).length;
    assert.equal(bakCount, 5);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI reset-org works against HTTP server (--list, --dry-run, partial name reset) and offline --db', async () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'http-db.json');
  const offlineDbPath = path.join(dir, 'offline-db.json');
  const sessionPath = path.join(dir, 'session.json');
  fs.writeFileSync(dbPath, JSON.stringify(buildSampleDb(), null, 2), 'utf8');
  fs.writeFileSync(offlineDbPath, JSON.stringify(buildSampleDb(), null, 2), 'utf8');

  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // 1. --list
    const listRes = await execFileAsync('node', [
      CLI_PATH,
      '--url',
      baseUrl,
      '--user',
      'admin',
      '--pass',
      'showme2026',
      '--session-file',
      sessionPath,
      '--list',
    ]);
    assert.match(listRes.stdout, /杭州亚优文化传播有限公司/);
    assert.match(listRes.stdout, /山野肌研所/);
    assert.ok(fs.existsSync(sessionPath));
    const sessionJson = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
    assert.ok(sessionJson[baseUrl]?.token);
    assert.equal(sessionJson[baseUrl]?.password, undefined);

    // 2. --dry-run using cached session (no password passed)
    const dryRes = await execFileAsync('node', [
      CLI_PATH,
      '传播有限',
      '--url',
      baseUrl,
      '--session-file',
      sessionPath,
      '--dry-run',
    ]);
    assert.match(dryRes.stdout, /预览模式/);
    assert.match(dryRes.stdout, /亚优测试一号/);
    assert.equal(app.store.getDb().creators.length, 5);

    // 3. Actual HTTP reset by unique partial org name with --yes
    const runRes = await execFileAsync('node', [
      CLI_PATH,
      '传播有限',
      '--url',
      baseUrl,
      '--session-file',
      sessionPath,
      '--yes',
    ]);
    assert.match(runRes.stdout, /已清空机构「杭州亚优文化传播有限公司」的全部测试数据/);
    assert.match(runRes.stdout, /pre-reset-org-yayou/);
    assert.equal(
      app.store.getDb().creators.filter((c) => c.orgId === 'org-yayou').length,
      0
    );
    assert.equal(
      app.store.getDb().creators.filter((c) => c.orgId === 'org-shanye').length,
      1
    );

    // 4. Offline --db mode
    const offRes = await execFileAsync('node', [
      CLI_PATH,
      '--db',
      offlineDbPath,
      '山野肌研所',
      '--yes',
    ]);
    assert.match(offRes.stdout, /已清空机构「山野肌研所」的全部测试数据/);
    const offlineAfter = createStore(offlineDbPath).load();
    assert.equal(offlineAfter.creators.filter((c) => c.orgId === 'org-shanye').length, 0);
    assert.equal(offlineAfter.creators.filter((c) => c.orgId === 'org-yayou').length, 2);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI reset-org falls back cleanly on legacy server returning 404 for /reset-data', async () => {
  const deletedCreators = [];
  const deletedTopics = [];
  const sample = buildSampleDb();

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    if (req.method === 'POST' && parsedUrl.pathname === '/api/auth/admin-login') {
      send(200, {
        token: 'legacy-tok',
        adminUser: { id: 'adm-root', username: 'admin', displayName: '主管理员', role: 'super_admin' },
      });
      return;
    }
    if (req.method === 'GET' && parsedUrl.pathname === '/api/auth/admin-me') {
      send(200, {
        adminUser: { id: 'adm-root', username: 'admin', displayName: '主管理员', role: 'super_admin' },
      });
      return;
    }
    if (req.method === 'GET' && parsedUrl.pathname === '/api/bootstrap') {
      send(200, {
        organizations: sample.organizations,
        adminUsers: sample.adminUsers.map(({ passwordHash: _p, ...u }) => u),
        creators: sample.creators.map((c) => ({
          ...c,
          mpBound: Boolean(Object.values(sample.mpBindings).includes(c.id)),
        })),
        microTasks: sample.microTasks,
        xhsPosts: sample.xhsPosts,
        tasks: sample.tasks,
        contentTopics: sample.contentTopics,
        adCampaigns: sample.adCampaigns,
        externalViralPool: sample.externalViralPool,
      });
      return;
    }
    if (req.method === 'POST' && /\/reset-data$/.test(parsedUrl.pathname)) {
      send(404, { error: 'API route not found' });
      return;
    }
    const delCreator = /^\/api\/admin\/creators\/([^/]+)$/.exec(parsedUrl.pathname);
    if (req.method === 'DELETE' && delCreator) {
      deletedCreators.push(decodeURIComponent(delCreator[1]));
      send(200, { ok: true });
      return;
    }
    const delTopic = /^\/api\/admin\/topics\/([^/]+)$/.exec(parsedUrl.pathname);
    if (req.method === 'DELETE' && delTopic) {
      deletedTopics.push(decodeURIComponent(delTopic[1]));
      send(200, { ok: true });
      return;
    }
    send(404, { error: 'not found' });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await execFileAsync('node', [
      CLI_PATH,
      'yayou-2026',
      '--url',
      baseUrl,
      '--user',
      'admin',
      '--pass',
      'any',
      '--no-session',
      '--yes',
    ]);
    assert.match(res.stdout, /兼容模式/);
    assert.match(res.stdout, /删除博主 3\/3 人/);
    assert.match(res.stdout, /删除选题 2\/2 条/);
    assert.match(res.stdout, /商单 1 条/);
    assert.deepEqual(deletedCreators.sort(), ['c-y1', 'c-y2', 'c-y3-removed']);
    assert.deepEqual(deletedTopics.sort(), ['tp-y1', 'tp-y2']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
