import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v330-'));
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

test('v3.3.0 benchmark cap=3 with auto-sync recent 30d, keyword cap=10, and recent notes+comments', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    const c1 = {
      id: 'c-v330-cat',
      name: '猫聪明（护肤版）',
      avatarText: '猫',
      avatarBg: '#E11D48',
      roleTitle: '护肤博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '油痘肌护肤',
      xhsAccountId: '49261844832',
      xhsHandle: '@猫聪明（护肤版）',
      hasXhsAccount: true,
      onboardingStatus: 'active',
      monitorKeywords: ['痘肌'],
      benchmarkAccounts: [],
    };
    srv.db.creators.push(c1);
    srv.store.save();

    // 1. Recent 30d notes + crawled real comments (from local corpus, 0 external calls)
    const notesRes = await srv.req(`/api/admin/creators/${c1.id}/recent-notes?days=30`);
    assert.equal(notesRes.status, 200);
    assert.equal(notesRes.json.source, 'local_knowledge_corpus');
    assert.ok(notesRes.json.totalNotes >= 10);
    assert.ok(notesRes.json.notesWithCommentsCount >= 5);
    assert.ok(Array.isArray(notesRes.json.groupedByDate) && notesRes.json.groupedByDate.length > 0);
    const firstCommented = notesRes.json.notes.find((n) => n.topComments.length > 0);
    assert.ok(firstCommented && firstCommented.topComments[0].content);
    assert.ok(Array.isArray(firstCommented.images) && firstCommented.images.length >= 1);
    assert.ok(typeof firstCommented.fullDesc === 'string' && firstCommented.fullDesc.length > 20);
    assert.ok(typeof firstCommented.noteUrl === 'string' && firstCommented.noteUrl.includes('/explore/'));

    // 2. Reject >3 benchmark accounts
    const fourRes = await srv.req(`/api/admin/creators/${c1.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({
        benchmarkAccounts: [
          { nickname: '炸毛贵妃', rawInput: '1099173775' },
          { nickname: 'kiki不吃鱼', rawInput: '1147181179' },
          { nickname: '在野的护肤日历', rawInput: '26298171083' },
          { nickname: '多余账号', rawInput: 'extra_4' },
        ],
      }),
    });
    assert.equal(fourRes.status, 400);
    assert.match(fourRes.json.error, /3/);

    // 2b. Without explicit autoSyncBenchmarks=true, saving monitoring must NOT trigger crawling
    const noCrawlRes = await srv.req(`/api/admin/creators/${c1.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({
        benchmarkAccounts: [{ nickname: '炸毛贵妃', rawInput: '1099173775' }],
      }),
    });
    assert.equal(noCrawlRes.status, 200);
    assert.equal(noCrawlRes.json.syncedBenchmarkCount, 0);
    assert.equal(
      noCrawlRes.json.externalViralPool.filter(
        (v) => v.creatorId === c1.id && v.sourceKind === 'benchmark_account'
      ).length,
      0
    );

    // 3. Explicit autoSyncBenchmarks=true syncs recent 30d notes into externalViralPool
    const okBmRes = await srv.req(`/api/admin/creators/${c1.id}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify({
        benchmarkAccounts: [{ nickname: '炸毛贵妃', rawInput: '1099173775' }],
        autoSyncBenchmarks: true,
      }),
    });
    assert.equal(okBmRes.status, 200);
    assert.equal(okBmRes.json.creator.benchmarkAccounts.length, 1);
    const bmItems = okBmRes.json.externalViralPool.filter(
      (v) => v.creatorId === c1.id && v.sourceKind === 'benchmark_account'
    );
    assert.ok(bmItems.length >= 1, 'expected auto-synced benchmark notes');

    // 4. Keyword crawl strictly <= 20 items (bumped from 10 in v3.9.0 Top 20) and supports video filter
    const kwSyncRes = await srv.req('/api/admin/topics/sync-inspirations', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        scope: 'keywords',
        noteTypeFilter: 'all',
        forceRefresh: true,
      }),
    });
    assert.equal(kwSyncRes.status, 200);
    const kwItems = kwSyncRes.json.externalViralPool.filter(
      (v) => v.creatorId === c1.id && v.sourceKind === 'keyword' && v.sourceQuery === '痘肌'
    );
    assert.ok(kwItems.length >= 1 && kwItems.length <= 20);
  } finally {
    await srv.close();
  }
});

test('v3.3.0 comprehensive AI topics, chat+polish, 1-30d duration, 10+10 daily quota, 7d expiry & confirmed-only history', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    const c1 = {
      id: 'c-v330-a',
      name: '猫聪明（护肤版）',
      avatarText: '猫',
      avatarBg: '#E11D48',
      roleTitle: '护肤博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '油痘肌护肤',
      xhsAccountId: '49261844832',
      hasXhsAccount: true,
      onboardingStatus: 'active',
      monitorKeywords: ['护肤'],
      benchmarkAccounts: [{ id: 'b1', nickname: '炸毛贵妃', rawInput: '1099173775' }],
    };
    const c2 = {
      id: 'c-v330-b',
      name: '林小安',
      avatarText: '林',
      avatarBg: '#334155',
      roleTitle: '成分博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '敏肌修护',
      hasXhsAccount: false,
      onboardingStatus: 'active',
      monitorKeywords: [],
      benchmarkAccounts: [],
    };
    srv.db.creators.push(c1, c2);
    srv.db.contentTopics = [];
    srv.store.save();

    // 1. Generate comprehensive normal AI topics (candidates with 7d expiry)
    const aiNormalRes = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: c1.id, isAd: false, count: 4 }),
    });
    assert.equal(aiNormalRes.status, 200);
    assert.equal(aiNormalRes.json.created.length, 4);
    assert.equal(aiNormalRes.json.quota.used, 4);
    assert.equal(aiNormalRes.json.quota.limit, 10);
    assert.ok(aiNormalRes.json.created[0].expiresAt);
    assert.ok(aiNormalRes.json.inspirationSummary.ownCommentsCount > 0);
    assert.equal(aiNormalRes.json.created[0].isAd, false);

    // History must NOT return unconfirmed candidates!
    const histEmpty = await srv.req(`/api/admin/topics/history?creatorId=${c1.id}`);
    assert.equal(histEmpty.status, 200);
    assert.equal(histEmpty.json.total, 0);

    // 2. Chat + Polish rejects invalid duration (0 or 31)
    const chatRes = await srv.req('/api/admin/topics/ai-chat', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        isAd: false,
        messages: [{ role: 'user', content: '我想发一期夏天防晒不闷痘的精简教程' }],
      }),
    });
    assert.equal(chatRes.status, 200);
    assert.ok(chatRes.json.reply && chatRes.json.reply.length > 5);

    const badDur = await srv.req('/api/admin/topics/ai-polish', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        isAd: false,
        draftText: '夏天防晒不闷痘',
        durationDays: 31,
      }),
    });
    assert.equal(badDur.status, 400);

    // 3. Polish multi-creator differentiated + 7d duration
    const polishDiff = await srv.req('/api/admin/topics/ai-polish', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        creatorIds: [c1.id, c2.id],
        isAd: false,
        draftText: '夏天防晒不闷痘三步法',
        durationDays: 7,
        differentiateAngles: true,
        saveAs: 'selected',
      }),
    });
    assert.equal(polishDiff.status, 200);
    assert.equal(polishDiff.json.created.length, 2);
    assert.equal(polishDiff.json.created[0].durationDays, 7);
    assert.equal(polishDiff.json.created[0].batchId, polishDiff.json.created[1].batchId);
    assert.notEqual(
      polishDiff.json.created[0].suggestedTitleHook,
      polishDiff.json.created[1].suggestedTitleHook
    );
    assert.equal(polishDiff.json.created[0].expiresAt, undefined);

    // 4. Uniform multi-creator dispatch (differentiateAngles: false) keeps identical title/hook
    const polishSame = await srv.req('/api/admin/topics/ai-polish', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        creatorIds: [c1.id, c2.id],
        isAd: true,
        draftText: '某品牌防晒新品统一宣发',
        durationDays: 3,
        differentiateAngles: false,
        saveAs: 'selected',
      }),
    });
    assert.equal(polishSame.status, 200);
    assert.equal(polishSame.json.created[0].suggestedTitleHook, polishSame.json.created[1].suggestedTitleHook);
    assert.equal(polishSame.json.created[0].isAd, true);

    // 5. Daily quota 10 normal + 10 ad independently per creator
    // c1 currently has 4 candidate + 1 confirmed = 5 normal, 1 confirmed ad.
    const fillNormal = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: c1.id, isAd: false, count: 5 }),
    });
    assert.equal(fillNormal.status, 200);
    assert.equal(fillNormal.json.quota.used, 10);
    assert.equal(fillNormal.json.quota.remaining, 0);

    // 11th normal blocked!
    const overflowNormal = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: c1.id, isAd: false, count: 1 }),
    });
    assert.equal(overflowNormal.status, 400);

    // Deleting 1 candidate frees quota immediately!
    const delRes = await srv.req(`/api/admin/topics/${aiNormalRes.json.created[0].id}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);
    const refillOne = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: c1.id, isAd: false, count: 1 }),
    });
    assert.equal(refillOne.status, 200);
    assert.equal(refillOne.json.quota.used, 10);

    // Ad quota is completely independent (c1 only has 1 ad so far -> can generate more)
    const aiAdRes = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        isAd: true,
        count: 3,
        adBrief: { brandName: '测试品牌', productName: '清透防晒乳', sellingPoints: ['不闷痘'] },
      }),
    });
    assert.equal(aiAdRes.status, 200);
    assert.equal(aiAdRes.json.quota.used, 4);

    // 6. Expired candidate pruning hides old candidate while keeping confirmed forever
    const expiredCand = {
      id: 'tp-expired-cand',
      orgId: org.id,
      creatorId: c1.id,
      sourceType: 'ai_comprehensive',
      status: 'candidate',
      title: '过期候选不应出现',
      summary: '已超过 7 天',
      angleType: '综合',
      priority: 'normal',
      isAd: false,
      expiresAt: new Date(Date.now() - 3600 * 1000).toISOString(),
      createdAt: '2026-12-01 10:00',
      updatedAt: '2026-12-01 10:00',
    };
    srv.db.contentTopics.push(expiredCand);
    srv.store.save();

    const listRes = await srv.req('/api/admin/topics');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.contentTopics.some((t) => t.id === 'tp-expired-cand'), false);

    // 7. Adopt candidate moves it to confirmed & clears expiresAt; History strictly shows confirmed only
    const candToAdopt = aiNormalRes.json.created[1];
    const adoptRes = await srv.req(`/api/admin/topics/${candToAdopt.id}/adopt`, {
      method: 'POST',
      body: JSON.stringify({ durationDays: 5 }),
    });
    assert.equal(adoptRes.status, 200);
    assert.equal(adoptRes.json.topic.status, 'selected');
    assert.equal(adoptRes.json.topic.durationDays, 5);
    assert.equal(adoptRes.json.topic.expiresAt, undefined);

    // Today's adopted topics stay in active tab and MUST NOT enter History until tomorrow
    const histToday = await srv.req(`/api/admin/topics/history?creatorId=${c1.id}`);
    assert.equal(histToday.status, 200);
    assert.equal(histToday.json.items.length, 0);

    // Backdate confirmed topics (1 normal + 1 ad) to yesterday + keep 1 yesterday candidate
    const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
    bjNow.setUTCDate(bjNow.getUTCDate() - 1);
    const yesterdayStr = `${bjNow.getUTCFullYear()}-${String(bjNow.getUTCMonth() + 1).padStart(2, '0')}-${String(bjNow.getUTCDate()).padStart(2, '0')}`;
    const normalConfirmed = srv.db.contentTopics.find((t) => t.id === candToAdopt.id);
    const adConfirmed = srv.db.contentTopics.find((t) => t.creatorId === c1.id && t.isAd && t.status !== 'candidate');
    assert.ok(normalConfirmed && adConfirmed);
    normalConfirmed.confirmedDateStr = yesterdayStr;
    normalConfirmed.startDate = yesterdayStr;
    adConfirmed.confirmedDateStr = yesterdayStr;
    adConfirmed.startDate = yesterdayStr;
    srv.db.contentTopics.push({
      id: 'tp-yesterday-cand',
      orgId: org.id,
      creatorId: c1.id,
      isAd: false,
      status: 'candidate',
      title: '昨日未采纳候选',
      topicDateStr: yesterdayStr,
      createdAt: `${yesterdayStr} 10:00`,
      updatedAt: `${yesterdayStr} 10:00`,
    });
    srv.store.save();

    const histAll = await srv.req(`/api/admin/topics/history?creatorId=${c1.id}`);
    assert.equal(histAll.status, 200);
    assert.equal(histAll.json.items.some((t) => t.status === 'candidate'), false);
    assert.equal(histAll.json.items.some((t) => t.id === candToAdopt.id), true);
    assert.equal(histAll.json.items.length, 2); // 1 yesterday normal + 1 yesterday ad (today's excluded!)

    const histAdOnly = await srv.req(`/api/admin/topics/history?creatorId=${c1.id}&type=ad`);
    assert.equal(histAdOnly.status, 200);
    assert.equal(histAdOnly.json.total, 1);
    assert.equal(histAdOnly.json.items[0].isAd, true);
  } finally {
    await srv.close();
  }
});

test('v3.3.1 whyThisWorks & duplicateWarning yellow flag against history notes and confirmed topics', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    const c1 = {
      id: 'c-v331-cat',
      name: '猫聪明（护肤版）',
      avatarText: '猫',
      avatarBg: '#E11D48',
      roleTitle: '护肤博主',
      accountType: 'org_member',
      ownershipType: 'employee_personal',
      entryType: 'org',
      orgId: org.id,
      orgName: org.orgName,
      niche: '油痘肌护肤',
      xhsAccountId: '49261844832',
      hasXhsAccount: true,
      onboardingStatus: 'active',
      monitorKeywords: [],
      benchmarkAccounts: [],
    };
    srv.db.creators.push(c1);
    srv.db.contentTopics = [];
    srv.store.save();

    // Comprehensive AI topics always populate whyThisWorks
    const genRes = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: c1.id, isAd: false, count: 2 }),
    });
    assert.equal(genRes.status, 200);
    assert.ok(genRes.json.created[0].whyThisWorks && genRes.json.created[0].whyThisWorks.length >= 6);

    // Topic overlapping creator's past note ("画梅15分钟去黑头完整跟练！草莓鼻必看") triggers yellow flag
    const dupNoteRes = await srv.req('/api/admin/topics/ai-polish', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        isAd: false,
        draftText: '去黑头完整跟练教程',
        saveAs: 'candidate',
      }),
    });
    assert.equal(dupNoteRes.status, 200);
    const dupNoteTopic = dupNoteRes.json.created[0];
    assert.ok(dupNoteTopic.whyThisWorks);
    assert.ok(dupNoteTopic.duplicateWarning?.isDuplicate);
    assert.equal(dupNoteTopic.duplicateWarning.matchedSource, '历史笔记');
    assert.match(dupNoteTopic.duplicateWarning.reason, /去黑头/);

    // Completely unrelated fresh topic returns null duplicateWarning
    const freshRes = await srv.req('/api/admin/topics/ai-polish', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        isAd: false,
        draftText: '换季办公室加湿器怎么选最省心',
        saveAs: 'selected',
      }),
    });
    assert.equal(freshRes.status, 200);
    const freshTopic = freshRes.json.created[0];
    assert.equal(freshTopic.duplicateWarning, null);

    // Another candidate matching that confirmed topic triggers yellow flag for 历史已确认选题
    const dupConfRes = await srv.req('/api/admin/topics/ai-polish', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: c1.id,
        isAd: false,
        draftText: '换季办公室加湿器选购攻略',
        saveAs: 'candidate',
      }),
    });
    assert.equal(dupConfRes.status, 200);
    assert.ok(dupConfRes.json.created[0].duplicateWarning?.isDuplicate);
    assert.equal(dupConfRes.json.created[0].duplicateWarning.matchedSource, '历史已确认选题');
  } finally {
    await srv.close();
  }
});
