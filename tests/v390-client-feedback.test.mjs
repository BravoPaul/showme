import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { signMpToken } from '../server/mpAuth.mjs';
import {
  setXhsDataProvider,
  resetXhsDataProvider,
  setShortUrlResolver,
  resetShortUrlResolver,
  searchAndCacheKeywordTop20,
  fetchCreatorHistory30Days,
} from '../server/services/justOneXhsService.mjs';
import {
  DEFAULT_TOPIC_WEIGHTS,
  computeEffectiveTopicWeights,
} from '../server/services/topicEngine.mjs';
import { bindCreatorToOpenId } from '../server/services/mpBindingService.mjs';
import { sanitizeMicroTaskForCreator } from '../server/microTaskEngine.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v390-'));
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

function makeMockNote(id, title, likes = 1200, ageDays = 2) {
  const createTime = Math.floor(Date.now() / 1000) - ageDays * 86400;
  return {
    id,
    note_id: id,
    title,
    display_title: title,
    desc: `${title} 的详细分享正文`,
    type: 'normal',
    likes,
    liked_count: likes,
    collected_count: Math.round(likes * 0.4),
    comments_count: Math.round(likes * 0.08),
    create_time: createTime,
    time: createTime,
    user: { user_id: '640000000000000000000390', nickname: 'Mock博主' },
    cover: { url_default: `https://example.com/${id}.jpg` },
  };
}

test('v3.9.0 Req 0: free 302 short-link, smart fallback, global keyword Top 20 cache, permanent archive & usage ledger', async () => {
  const srv = await startTempServer();
  const callCounts = new Map();
  let syncBatch = 1;
  let simulateBusinessError = false;
  let shortUrlHits = 0;

  try {
    setShortUrlResolver(async (url) => {
      shortUrlHits += 1;
      if (url.includes('xhslink.com/v390free')) {
        return 'https://www.xiaohongshu.com/user/profile/640000000000000000000390';
      }
      return '';
    });

    setXhsDataProvider(async ({ apiPath, params }) => {
      callCounts.set(apiPath, (callCounts.get(apiPath) || 0) + 1);
      if (apiPath.includes('search-user/v2')) {
        return {
          users: [
            {
              user_id: '640000000000000000000390',
              red_id: 'mock_red_390',
              nickname: 'Mock博主',
              name: 'Mock博主',
            },
          ],
        };
      }
      if (apiPath.includes('get-user/v3')) {
        if (simulateBusinessError) {
          const err = new Error('用户不存在或已设私密');
          err.apiCode = '301';
          err.httpStatus = 200;
          throw err;
        }
        return {
          nickname: 'Mock博主',
          red_id: 'mock_red_390',
          user_id: params.userId || '640000000000000000000390',
          fans: 8600,
          follows: 120,
          interaction: 24500,
          desc: '油痘肌护肤实测博主',
        };
      }
      if (apiPath.includes('get-user-note-list/v4')) {
        if (syncBatch === 1) {
          return {
            notes: [
              makeMockNote('n_arch_1', '笔记一：早C晚A避坑', 500, 3),
              makeMockNote('n_arch_2', '笔记二：冬季面霜对比', 800, 5),
              makeMockNote('n_arch_3', '笔记三：敏感肌舒缓指南', 1500, 7),
            ],
            has_more: false,
          };
        }
        return {
          notes: [
            makeMockNote('n_arch_4', '笔记四：新增修护精华实测', 960, 1),
          ],
          has_more: false,
        };
      }
      if (apiPath.includes('get-note-comment')) {
        return {
          comments: [
            { content: '干敏皮冬天能不能用？', like_count: 88, user_info: { nickname: '评论甲' } },
          ],
        };
      }
      if (apiPath.includes('search-note/v2')) {
        const items = Array.from({ length: 20 }, (_, i) =>
          makeMockNote(`kw_${params.keyword}_${i + 1}`, `${params.keyword}爆款${i + 1}`, 3000 - i * 80, 4)
        );
        return { items, has_more: false };
      }
      throw new Error(`Unexpected mock API path: ${apiPath}`);
    });

    // 1) Permanent append-only archive + free 302 short-link resolution
    const creator = {
      id: 'cr-v390-archive',
      name: '归档测试号',
      orgId: srv.db.organizations[0]?.id || 'org-individual',
      xhsAccountId: 'https://xhslink.com/v390free',
      xhsDiagnosis: null,
    };
    srv.db.creators.push(creator);

    const firstSync = await fetchCreatorHistory30Days({
      creator,
      db: srv.db,
      integrationConfig: { justOneApiToken: 'test-token', justOneBatchEnabled: true },
      forceRefresh: false,
      fetchTopCommentsCount: 3,
      maxPages: 1,
    });
    assert.equal(firstSync.ok, true);
    assert.equal(firstSync.noteCount, 3);
    assert.ok(shortUrlHits >= 1, 'should use free 302 short-link resolver');
    assert.equal(callCounts.get('/api/xiaohongshu/get-short-url/v1') || 0, 0, 'should not spend API call on short-link');

    // Sync 2 returns only Note 4 (bypass cooldown) -> archive MUST preserve all 4 notes
    syncBatch = 2;
    const secondSync = await fetchCreatorHistory30Days({
      creator,
      db: srv.db,
      integrationConfig: { justOneApiToken: 'test-token', justOneBatchEnabled: true },
      forceRefresh: true,
      bypassCooldown: true,
      fetchTopCommentsCount: 0,
      maxPages: 1,
    });
    assert.equal(secondSync.ok, true);
    assert.ok(secondSync.noteCount >= 4, `expected append-only archive >= 4 notes, got ${secondSync.noteCount}`);
    const ids = new Set((creator.xhsDiagnosis?.recentNotesSample || []).map((n) => n.noteId));
    assert.ok(ids.has('n_arch_1') && ids.has('n_arch_2') && ids.has('n_arch_3') && ids.has('n_arch_4'));

    // 2) Smart fallback: business error on v3 MUST NOT double-call v4
    simulateBusinessError = true;
    const errCreator = {
      id: 'cr-v390-bizerr',
      name: '业务报错测试号',
      orgId: srv.db.organizations[0]?.id || 'org-individual',
      xhsAccountId: 'https://www.xiaohongshu.com/user/profile/640000000000000000000391',
      xhsDiagnosis: null,
    };
    const v3Before = callCounts.get('/api/xiaohongshu/get-user/v3') || 0;
    const v4Before = callCounts.get('/api/xiaohongshu/get-user/v4') || 0;
    await fetchCreatorHistory30Days({
      creator: errCreator,
      db: srv.db,
      integrationConfig: { justOneApiToken: 'test-token', justOneBatchEnabled: true },
      forceRefresh: true,
      bypassCooldown: true,
      fetchTopCommentsCount: 0,
      maxPages: 1,
    });
    assert.equal((callCounts.get('/api/xiaohongshu/get-user/v3') || 0) - v3Before, 1);
    assert.equal((callCounts.get('/api/xiaohongshu/get-user/v4') || 0) - v4Before, 0, 'business error must not trigger v4 fallback');
    simulateBusinessError = false;

    // 3) Global cross-creator keyword Top 20 cache hit (0 API calls on 2nd creator)
    const searchBefore = callCounts.get('/api/xiaohongshu/search-note/v2') || 0;
    const kw1 = await searchAndCacheKeywordTop20({
      keyword: '测试赛道关键词v390',
      db: srv.db,
      integrationConfig: { justOneApiToken: 'test-token', justOneBatchEnabled: true },
      targetCount: 20,
    });
    assert.equal(kw1.ok, true);
    assert.equal(kw1.items.length, 20);
    assert.equal((callCounts.get('/api/xiaohongshu/search-note/v2') || 0) - searchBefore, 1);

    const kw2 = await searchAndCacheKeywordTop20({
      keyword: '测试赛道关键词v390',
      db: srv.db,
      integrationConfig: { justOneApiToken: 'test-token', justOneBatchEnabled: true },
      targetCount: 20,
    });
    assert.equal(kw2.ok, true);
    assert.equal(kw2.fromGlobalCache, true);
    assert.equal(kw2.items.length, 20);
    assert.equal((callCounts.get('/api/xiaohongshu/search-note/v2') || 0) - searchBefore, 1, 'second keyword lookup must cost 0 API calls');

    // 4) Daily usage ledger endpoint
    const usageRes = await srv.req('/api/admin/justone-usage');
    assert.equal(usageRes.status, 200);
    assert.equal(usageRes.json.ok, true);
    const todayEntry = usageRes.json.usage?.daily?.[usageRes.json.todayStr];
    assert.ok(todayEntry && todayEntry.apiCalls >= 4, 'usage ledger should record API calls');
    assert.ok(todayEntry.cacheHits >= 1, 'usage ledger should record cache hits');
    assert.ok(usageRes.json.keywordCacheCount >= 1);
  } finally {
    resetXhsDataProvider();
    resetShortUrlResolver();
    await srv.close();
  }
});

test('v3.9.0 Req 1: 1 OpenID -> N XHS accounts, independent state, shared WeChat bind & single-account unbind', async () => {
  const srv = await startTempServer();
  try {
    const orgA = srv.db.organizations[0];
    const orgB = {
      id: 'org-v390-b',
      orgName: '测试机构 B',
      inviteToken: 'ORG390B',
      industry: '护肤品牌',
      coreSellingPoints: ['温和修护'],
      seoKeywords: ['修护'],
      forbiddenWords: [],
      contract: {
        contractNo: 'SM-390-B',
        tierName: '试点版',
        seatLimit: 20,
        status: 'active',
        revShare: { creator: 70, org: 20, platform: 10 },
      },
      onboardingConfig: { mode: 'standard', defaultNiche: '护肤' },
    };
    srv.db.organizations.push(orgB);

    const c1 = {
      id: 'cr-v390-1',
      orgId: orgA.id,
      orgName: orgA.orgName,
      name: '账号一号',
      entryType: 'org',
      accountType: 'org_member',
      orgAdmissionStatus: 'approved',
      onboardingStatus: 'active',
      xhsHandle: '@一号',
      tokenBalance: 120,
      wechatFriendAdded: false,
      tokenLedger: [],
    };
    const c2 = {
      id: 'cr-v390-2',
      orgId: orgB.id,
      orgName: orgB.orgName,
      name: '账号二号',
      entryType: 'org',
      accountType: 'org_member',
      orgAdmissionStatus: 'approved',
      onboardingStatus: 'active',
      xhsHandle: '@二号',
      tokenBalance: 45,
      wechatFriendAdded: false,
      tokenLedger: [],
    };
    const c3 = {
      id: 'cr-v390-3',
      orgId: 'org-individual',
      orgName: 'ShowMe 个人创作者孵化营',
      name: '账号三号',
      entryType: 'individual',
      accountType: 'individual',
      onboardingStatus: 'active',
      xhsHandle: '@三号',
      tokenBalance: 10,
      wechatFriendAdded: false,
      tokenLedger: [],
    };
    srv.db.creators.push(c1, c2, c3);
    const openid = 'mp-openid-v390-multi';
    bindCreatorToOpenId(srv.db, openid, c1.id, { setActive: true });
    bindCreatorToOpenId(srv.db, openid, c2.id, { setActive: false });
    bindCreatorToOpenId(srv.db, openid, c3.id, { setActive: false });
    srv.store.save();

    const mpToken = signMpToken(openid);

    const listRes = await srv.req('/api/mp/auth/accounts', {}, mpToken);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.boundAccounts.length, 3);
    assert.equal(listRes.json.activeCreatorId, c1.id);

    // Switch to c2 -> independent tokenBalance
    const sw2 = await srv.req(
      '/api/mp/auth/switch-account',
      { method: 'POST', body: JSON.stringify({ creatorId: c2.id }) },
      mpToken
    );
    assert.equal(sw2.status, 200);
    assert.equal(sw2.json.activeCreatorId, c2.id);
    const today2 = await srv.req('/api/mp/today', {}, mpToken);
    assert.equal(today2.json.creator.id, c2.id);
    assert.equal(today2.json.microSummary.tokenBalance, 45);

    // Confirm WeChat friend once on c2 -> propagates across c1, c2, c3
    const cfRes = await srv.req('/api/mp/onboarding/confirm-wechat-friend', { method: 'POST' }, mpToken);
    assert.equal(cfRes.status, 200);
    assert.equal(cfRes.json.wecomSync.bound, true);

    await srv.req(
      '/api/mp/auth/switch-account',
      { method: 'POST', body: JSON.stringify({ creatorId: c1.id }) },
      mpToken
    );
    const mt1 = await srv.req('/api/mp/micro-tasks/today', {}, mpToken);
    assert.equal(mt1.json.creator.id, c1.id);
    assert.equal(mt1.json.wecomSync.bound, true);
    const today1 = await srv.req('/api/mp/today', {}, mpToken);
    assert.equal(today1.json.microSummary.tokenBalance, 120);

    // Add 4th account via onboarding/submit with addAccount: true -> inherits OpenID wechatBound!
    const addRes = await srv.req(
      '/api/mp/onboarding/submit',
      {
        method: 'POST',
        body: JSON.stringify({
          addAccount: true,
          entryType: 'individual',
          name: '账号四号',
          hasXhsAccount: false,
          contactPhone: '13800003904',
          occupationCategory: '美业/护肤/健康',
          occupationDetail: '护肤品测评博主',
          strengths: ['成分党干货'],
          boundaries: { canShowFace: true, canRecordVoice: true, canShootWorkplace: false },
        }),
      },
      mpToken
    );
    assert.equal(addRes.status, 200);
    assert.equal(addRes.json.wecomBind.bound, true, 'newly added 4th account must inherit OpenID WeChat bind');
    const listAfterAdd = await srv.req('/api/mp/auth/accounts', {}, mpToken);
    assert.equal(listAfterAdd.json.boundAccounts.length, 4);

    // Single-account unbind removes only c3, keeping remaining 3 accounts active
    const unbindRes = await srv.req(
      '/api/mp/auth/unbind',
      { method: 'POST', body: JSON.stringify({ creatorId: c3.id }) },
      mpToken
    );
    assert.equal(unbindRes.status, 200);
    assert.deepEqual(unbindRes.json.removedIds, [c3.id]);
    assert.equal(unbindRes.json.boundAccounts.length, 3);
    assert.ok(unbindRes.json.activeCreatorId && unbindRes.json.activeCreatorId !== c3.id);
  } finally {
    await srv.close();
  }
});

test('v3.9.0 Req 2: member approve cache-first auto-crawl, sync-history-notes, subject badges & isolated remove', async () => {
  const srv = await startTempServer();
  let apiCalls = 0;
  try {
    setXhsDataProvider(async ({ apiPath }) => {
      apiCalls += 1;
      if (apiPath.includes('get-user/v3')) {
        return { nickname: '待审新号', red_id: 'red_pending_390', user_id: '640000000000000000000392', fans: 500 };
      }
      if (apiPath.includes('get-user-note-list/v4')) {
        return { notes: [makeMockNote('n_pend_1', '新号历史笔记', 300, 5)], has_more: false };
      }
      if (apiPath.includes('get-note-comment')) {
        return { comments: [{ content: '想看肤质对比', like_count: 10 }] };
      }
      return { notes: [], items: [] };
    });

    const org = srv.db.organizations[0];
    const sibling = {
      id: 'cr-v390-sib',
      orgId: org.id,
      orgName: org.orgName,
      name: '同微信留守号',
      entryType: 'org',
      accountType: 'org_member',
      orgAdmissionStatus: 'approved',
      onboardingStatus: 'active',
      tokenBalance: 88,
      tokenLedger: [],
    };
    const pendingMember = {
      id: 'cr-v390-pend',
      orgId: org.id,
      orgName: org.orgName,
      name: '待准入博主',
      entryType: 'org',
      accountType: 'org_member',
      orgAdmissionStatus: 'pending_approval',
      onboardingStatus: 'pending_plan',
      hasXhsAccount: true,
      xhsAccountId: 'https://www.xiaohongshu.com/user/profile/640000000000000000000392',
      tokenBalance: 66,
      tokenLedger: [],
    };
    srv.db.creators.push(sibling, pendingMember);
    const openid = 'mp-openid-v390-org';
    bindCreatorToOpenId(srv.db, openid, sibling.id, { setActive: true });
    bindCreatorToOpenId(srv.db, openid, pendingMember.id, { setActive: false });
    srv.db.integrationConfig = { ...(srv.db.integrationConfig || {}), justOneApiToken: 'test-token', justOneBatchEnabled: true };
    srv.store.save();

    // Approve member -> auto sync triggers
    const approveRes = await srv.req(
      `/api/admin/organizations/${org.id}/members/${pendingMember.id}/approve`,
      { method: 'POST' }
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.json.creator.orgAdmissionStatus, 'approved');
    assert.ok(approveRes.json.creator.mpSubjectCode.startsWith('#W'));
    assert.equal(approveRes.json.creator.mpSubjectAccountCount, 2);

    // Explicit manual sync-history-notes endpoint
    const syncRes = await srv.req(
      `/api/admin/creators/${pendingMember.id}/sync-history-notes`,
      { method: 'POST', body: JSON.stringify({ forceRefresh: false }) }
    );
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.result.ok, true);
    assert.ok(syncRes.json.result.noteCount >= 1);
    assert.equal(syncRes.json.creator.notesSyncStatus, 'synced');
    assert.ok(apiCalls >= 1);

    // Remove ONLY pendingMember -> preserves points & leaves sibling untouched in org!
    const removeRes = await srv.req(
      `/api/admin/organizations/${org.id}/members/${pendingMember.id}/remove`,
      { method: 'POST' }
    );
    assert.equal(removeRes.status, 200);
    const detached = srv.db.creators.find((c) => c.id === pendingMember.id);
    const intact = srv.db.creators.find((c) => c.id === sibling.id);
    assert.equal(detached.orgAdmissionStatus, 'removed');
    assert.equal(detached.onboardingStatus, 'org_removed_decision');
    assert.equal(detached.tokenBalance, 66);
    assert.equal(intact.orgId, org.id);
    assert.equal(intact.orgAdmissionStatus, 'approved');
    assert.equal(intact.tokenBalance, 88);
  } finally {
    resetXhsDataProvider();
    await srv.close();
  }
});

test('v3.9.0 Req 3 & Req 4: topic weights, crawl-status/inspiration-wall & blogger pitch closed loop', async () => {
  const srv = await startTempServer();
  try {
    setXhsDataProvider(async ({ apiPath, params }) => {
      if (apiPath.includes('search-note/v2')) {
        return {
          items: Array.from({ length: 12 }, (_, i) =>
            makeMockNote(`wall_${i + 1}`, `${params.keyword}笔记${i + 1}`, 2000 - i * 50, 2)
          ),
          has_more: false,
        };
      }
      return { notes: [], items: [] };
    });

    const org = srv.db.organizations[0];
    const creator = {
      id: 'cr-v390-pitch',
      orgId: org.id,
      orgName: org.orgName,
      name: '选题提报测试号',
      entryType: 'org',
      accountType: 'org_member',
      orgAdmissionStatus: 'approved',
      onboardingStatus: 'active',
      niche: '油痘肌护肤',
      tokenBalance: 0,
      tokenLedger: [],
    };
    srv.db.creators.push(creator);
    const openid = 'mp-openid-v390-pitch';
    bindCreatorToOpenId(srv.db, openid, creator.id, { setActive: true });
    srv.db.integrationConfig = { ...(srv.db.integrationConfig || {}), justOneApiToken: 'test-token', justOneBatchEnabled: true };
    srv.store.save();

    // Req 3a: Default weights & redistribution
    assert.deepEqual(DEFAULT_TOPIC_WEIGHTS, {
      preset: 'benchmark_launch',
      benchmark: 50,
      keyword: 35,
      own: 15,
    });
    const redist = computeEffectiveTopicWeights(
      { benchmark: 50, keyword: 35, own: 15 },
      { hasBenchmark: true, hasKeyword: false, hasOwn: true }
    );
    assert.equal(redist.effective.keyword, 0);
    assert.equal(redist.effective.benchmark + redist.effective.own, 100);
    assert.equal(redist.redistributed, true);

    // Req 3b: Persist custom topic weights via API
    const wRes = await srv.req(`/api/admin/creators/${creator.id}/topic-weights`, {
      method: 'PATCH',
      body: JSON.stringify({ preset: 'external_breakout', benchmark: 60, keyword: 40, own: 0 }),
    });
    assert.equal(wRes.status, 200);
    assert.equal(wRes.json.topicWeights.benchmark, 60);
    assert.equal(wRes.json.topicWeights.keyword, 40);
    assert.equal(wRes.json.topicWeights.own, 0);

    // Req 3c: Pre-seed keyword cache & query monitoring + crawl-status + inspiration-wall
    await searchAndCacheKeywordTop20({
      keyword: '冷门测试关键词v390',
      db: srv.db,
      integrationConfig: { justOneApiToken: 'test-token', justOneBatchEnabled: true },
      targetCount: 20,
    });
    const monRes = await srv.req(`/api/admin/creators/${creator.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({ monitorKeywords: ['冷门测试关键词v390'], asyncCrawl: true }),
    });
    assert.equal(monRes.status, 200);
    assert.ok(Array.isArray(monRes.json.keywordStatuses));

    const crawlStatusRes = await srv.req(`/api/admin/topics/crawl-status?creatorId=${creator.id}`);
    assert.equal(crawlStatusRes.status, 200);
    assert.equal(crawlStatusRes.json.keywordStatuses[0].keyword, '冷门测试关键词v390');

    const wallRes = await srv.req(
      `/api/admin/topics/inspiration-wall?creatorId=${creator.id}&kind=keyword&query=${encodeURIComponent('冷门测试关键词v390')}`
    );
    assert.equal(wallRes.status, 200);
    assert.equal(wallRes.json.items.length, 12);
    assert.equal(wallRes.json.fromGlobalCache, true);

    // Req 4: MiniProgram pitch -> Web queue -> AI polish -> inbox notification & ignore reply
    const mpToken = signMpToken(openid);
    const pitch1Res = await srv.req(
      '/api/mp/pitches',
      {
        method: 'POST',
        body: JSON.stringify({
          text: '冬天干皮到底该用什么护肤油',
          images: ['/uploads/images/ref-oil.jpg'],
        }),
      },
      mpToken
    );
    assert.equal(pitch1Res.status, 200);
    const pitch1Id = pitch1Res.json.pitch.id;

    const queueRes = await srv.req(`/api/admin/topic-pitches?creatorId=${creator.id}`);
    assert.equal(queueRes.status, 200);
    assert.equal(queueRes.json.pitches.length, 1);
    assert.equal(queueRes.json.pitches[0].status, 'pending');

    const polishRes = await srv.req(`/api/admin/topic-pitches/${pitch1Id}/polish`, {
      method: 'POST',
      body: JSON.stringify({ saveAs: 'candidate', durationDays: 1 }),
    });
    assert.equal(polishRes.status, 200);
    assert.equal(polishRes.json.pitch.status, 'converted');
    assert.ok(polishRes.json.created.length >= 1);
    assert.ok(polishRes.json.pitch.convertedTopicTitle);
    const inboxItem = (creator.inboxNotifications || []).find((n) =>
      String(n.title || '').includes('你提报的选题想法已进入策划')
    );
    assert.ok(inboxItem, 'converting pitch should push MiniProgram inbox notification');

    // Second pitch -> ignore with opsReply
    const pitch2Res = await srv.req(
      '/api/mp/pitches',
      { method: 'POST', body: JSON.stringify({ text: '夏天防晒喷雾怎么选' }) },
      mpToken
    );
    const pitch2Id = pitch2Res.json.pitch.id;
    const ignoreRes = await srv.req(`/api/admin/topic-pitches/${pitch2Id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'ignored', opsReply: '这周先聚焦油痘肌，下周安排防晒' }),
    });
    assert.equal(ignoreRes.status, 200);
    assert.equal(ignoreRes.json.pitch.status, 'ignored');

    const mpListAfter = await srv.req('/api/mp/pitches', {}, mpToken);
    assert.equal(mpListAfter.status, 200);
    const mpPitch2 = mpListAfter.json.pitches.find((p) => p.id === pitch2Id);
    assert.equal(mpPitch2.opsReply, '这周先聚焦油痘肌，下周安排防晒');
  } finally {
    resetXhsDataProvider();
    await srv.close();
  }
});

test('v3.9.1 creator-facing topic visibility: pitch provenance, ops dispatch redaction & legacy topicId backfill', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    const creator = {
      id: 'cr-v391-topic',
      orgId: org.id,
      orgName: org.orgName,
      name: '选题透出测试博主',
      entryType: 'org',
      accountType: 'org_member',
      orgAdmissionStatus: 'approved',
      onboardingStatus: 'active',
      xhsHandle: '@选题透出',
      niche: '油痘肌护肤',
      wechatFriendAdded: true,
      tokenBalance: 0,
      tokenLedger: [],
    };
    srv.db.creators.push(creator);
    const openid = 'mp-openid-v391-topic';
    bindCreatorToOpenId(srv.db, openid, creator.id, { setActive: true });
    srv.store.save();
    const mpToken = signMpToken(openid);

    // 1) Blogger pitch -> polish -> plan/dispatch task -> visible with fromCreatorPitch: true (and preserved in doneTasks)
    const pitchRes = await srv.req(
      '/api/mp/pitches',
      { method: 'POST', body: JSON.stringify({ text: '冬天油痘肌精简修护三步' }) },
      mpToken
    );
    assert.equal(pitchRes.status, 200);
    const pitchId = pitchRes.json.pitch.id;

    const polishRes = await srv.req(`/api/admin/topic-pitches/${pitchId}/polish`, {
      method: 'POST',
      body: JSON.stringify({ saveAs: 'selected', durationDays: 1 }),
    });
    assert.equal(polishRes.status, 200);
    const topic = polishRes.json.created[0];
    assert.ok(topic?.id);
    const storedTopic = srv.db.contentTopics.find((t) => t.id === topic.id);
    assert.equal(storedTopic.fromCreatorPitch, true);
    assert.equal(storedTopic.sourcePitchId, pitchId);

    const planRes = await srv.req(`/api/admin/topics/${topic.id}/plan-post`, {
      method: 'POST',
      body: JSON.stringify({
        contentFormat: 'image_post',
        needTask: true,
        taskTitle: '拍两张早晚洁面与面霜',
        taskInstruction: '自然光拍质地并口述 1 句真实感受',
      }),
    });
    assert.equal(planRes.status, 200);
    const pitchTaskId = planRes.json.task.id;

    const mpToday1 = await srv.req(`/api/mp/micro-tasks/today?taskId=${pitchTaskId}`, {}, mpToken);
    assert.equal(mpToday1.status, 200);
    assert.equal(mpToday1.json.bundle.currentTask.id, pitchTaskId);
    assert.equal(mpToday1.json.bundle.currentTask.briefContextForCreator?.topicTitle, topic.title);
    assert.equal(mpToday1.json.bundle.currentTask.briefContextForCreator?.fromCreatorPitch, true);
    assert.equal(mpToday1.json.bundle.currentTask.briefLayers, undefined);

    const submitRes = await srv.req(
      `/api/mp/micro-tasks/${pitchTaskId}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({
          imageUrls: ['/uploads/images/test-v391.jpg'],
          inputText: '早晚精简用两步，脸没那么油也没有紧绷感。',
        }),
      },
      mpToken
    );
    assert.equal(submitRes.status, 200);
    const doneMatch = (submitRes.json.bundle.doneTasks || []).find((t) => t.id === pitchTaskId);
    assert.ok(doneMatch, 'submitted task should appear in doneTasks');
    assert.equal(doneMatch.briefContextForCreator?.topicTitle, topic.title);
    assert.equal(doneMatch.briefContextForCreator?.fromCreatorPitch, true);

    // 2) Manual ops task dispatch with briefLayers -> exposes ONLY topicTitle/contentDirection, never leaks internal fields
    const opsCreateRes = await srv.req('/api/admin/micro-tasks', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: creator.id,
        title: '拍一张晚间护肤桌面',
        instruction: '拍清瓶身并用 1 句话说说肤感',
        briefLayers: {
          topic: '熬夜后救命修护清单',
          contentDirection: '对比厚涂闷痘 vs 精简薄涂舒缓',
          targetStyleBlogger: '某保密对标号',
          targetKeywords: ['内部敏感词'],
        },
        rawOperatorBrief: '内部运营备注切勿外泄',
        prioritizeFirst: true,
      }),
    });
    assert.equal(opsCreateRes.status, 200);
    const opsTaskId = opsCreateRes.json.created[0].id;

    const mpToday2 = await srv.req(`/api/mp/micro-tasks/today?taskId=${opsTaskId}`, {}, mpToken);
    assert.equal(mpToday2.status, 200);
    const opsCreatorTask = mpToday2.json.bundle.currentTask;
    assert.equal(opsCreatorTask.id, opsTaskId);
    assert.deepEqual(opsCreatorTask.briefContextForCreator, {
      topicTitle: '熬夜后救命修护清单',
      contentDirection: '对比厚涂闷痘 vs 精简薄涂舒缓',
    });
    assert.equal(opsCreatorTask.briefLayers, undefined);
    assert.equal(opsCreatorTask.rawOperatorBrief, undefined);
    assert.equal(opsCreatorTask.reviewRule, undefined);
    assert.equal(JSON.stringify(opsCreatorTask).includes('某保密对标号'), false);
    assert.equal(JSON.stringify(opsCreatorTask).includes('内部敏感词'), false);

    // 3) PATCH briefLayers updates & clears briefContextForCreator cleanly
    const patchUpdateRes = await srv.req(`/api/admin/micro-tasks/${opsTaskId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        briefLayers: {
          topic: '换季泛红 3 分钟急救',
          contentDirection: '突出上脸不刺痛的真实细节',
          targetStyleBlogger: '另一个保密号',
        },
      }),
    });
    assert.equal(patchUpdateRes.status, 200);
    assert.deepEqual(patchUpdateRes.json.task.briefContextForCreator, {
      topicTitle: '换季泛红 3 分钟急救',
      contentDirection: '突出上脸不刺痛的真实细节',
    });

    const patchClearRes = await srv.req(`/api/admin/micro-tasks/${opsTaskId}`, {
      method: 'PATCH',
      body: JSON.stringify({ briefLayers: null }),
    });
    assert.equal(patchClearRes.status, 200);
    assert.equal(patchClearRes.json.task.briefContextForCreator, undefined);

    // 4) Legacy task with topicId and no stored briefContextForCreator backfills cleanly via sanitizeMicroTaskForCreator(task, db)
    const legacyTask = {
      id: 'mt-legacy-v391',
      creatorId: creator.id,
      dateStr: '2026-12-22',
      seqNo: 9,
      topicId: topic.id,
      title: '老任务拍质地',
      instruction: '自然光拍 1 张',
      requirements: { requireImage: true, minImages: 1, maxImages: 3, requireTextOrVoice: true, minChars: 6 },
      rewardTokens: 30,
      status: 'pending',
    };
    const backfilled = sanitizeMicroTaskForCreator(legacyTask, srv.db);
    assert.equal(backfilled.briefContextForCreator?.topicTitle, topic.title);
    assert.equal(backfilled.briefContextForCreator?.fromCreatorPitch, true);
  } finally {
    await srv.close();
  }
});
