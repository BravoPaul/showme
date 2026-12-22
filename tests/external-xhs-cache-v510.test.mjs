import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import {
  setExternalXhsCacheDir,
  resetExternalXhsCacheDir,
  findExternalCachedAccount,
  findExternalCachedKeyword,
  findExternalCachedNoteById,
  getExternalCacheCatalog,
  reloadExternalXhsCache,
} from '../server/services/externalXhsCacheService.mjs';
import {
  setXhsDataProvider,
  resetXhsDataProvider,
  fetchAndDiagnoseXhsAccount,
  fetchCreatorHistory30Days,
  fetchBenchmarkAccountTopNotes,
  searchAndCacheKeywordTop20,
  runDailyIncrementalXhsSync,
  fetchSingleXhsNoteDetail,
  fetchSingleNoteByUrl,
} from '../server/services/justOneXhsService.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';

function makeTempCacheDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-xhs-cache-'));
  fs.mkdirSync(path.join(dir, 'media', 'covers'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'media', 'notes', 'note-rich-1'), { recursive: true });

  // Write minimal valid JPEG header bytes
  const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);
  fs.writeFileSync(path.join(dir, 'media', 'covers', 'note-rich-1.jpg'), fakeJpg);
  fs.writeFileSync(path.join(dir, 'media', 'covers', 'kw-note-1.jpg'), fakeJpg);
  fs.writeFileSync(path.join(dir, 'media', 'notes', 'note-rich-1', '01.jpg'), fakeJpg);
  fs.writeFileSync(path.join(dir, 'media', 'notes', 'note-rich-1', '02.jpg'), fakeJpg);
  fs.writeFileSync(path.join(dir, 'report.html'), '<html><body>SECRET REPORT</body></html>');

  const accounts = {
    '637a5010000000001f01afad': {
      key: '637a5010000000001f01afad',
      source: 'local_playwright',
      syncStatus: 'synced',
      xhsUserId: '637a5010000000001f01afad',
      redId: 'yuding520',
      // Deliberate collision reproducing real prod data: stale redId from another account!
      rawInputs: ['637a5010000000001f01afad', 'yuding520', 'zhishijiang188', 'fixture_bm_unique_888'],
      profileSnapshot: {
        nickname: '钟国仁',
        redId: 'yuding520',
        bio: '护肤产品经理',
        followersText: '27325',
      },
      archivedNotes: [
        {
          noteId: 'note-rich-1',
          title: '油痘肌修护实测',
          type: 'normal',
          likes: 734,
          collected: 448,
          comments: 80,
          fullDesc: '完整正文：实测 28 天泛红明显消退，质地清爽不闷痘。',
          coverUrl: 'http://sns-webpic-qc.xhscdn.com/expired.jpg',
          localCoverPath: 'media/covers/note-rich-1.jpg',
          localImagePaths: ['media/notes/note-rich-1/01.jpg', 'media/notes/note-rich-1/02.jpg'],
          createTime: Math.floor(Date.now() / 1000) - 86400,
          topComments: [{ content: '干敏皮可以用吗？', likes: 32, authorNickname: '小鹿' }],
        },
      ],
      cachedAt: '2026-12-22 22:00:00',
      cachedAtMs: Date.now() - 60_000,
    },
    '64d4c1e7000000000102ffff': {
      key: '64d4c1e7000000000102ffff',
      source: 'local_playwright',
      syncStatus: 'synced',
      xhsUserId: '64d4c1e7000000000102ffff',
      redId: 'fixture_bm_unique_888',
      rawInputs: ['64d4c1e7000000000102ffff', 'fixture_bm_unique_888'],
      profileSnapshot: {
        nickname: '合成对标测试号',
        redId: 'fixture_bm_unique_888',
        bio: '成分党博主',
        followersText: '12000',
      },
      archivedNotes: [
        {
          noteId: 'note-zhishi-1',
          title: '芝士的成分拆解',
          type: 'normal',
          likes: 200,
          collected: 120,
          comments: 15,
          coverUrl: '',
          localCoverPath: 'media/covers/note-rich-1.jpg',
          createTime: Math.floor(Date.now() / 1000) - 172800,
        },
      ],
      cachedAt: '2026-12-22 22:01:00',
      cachedAtMs: Date.now() - 50_000,
    },
    '6241c5830000000010005d69': {
      key: '6241c5830000000010005d69',
      source: 'local_playwright',
      syncStatus: 'synced',
      xhsUserId: '6241c5830000000010005d69',
      redId: 'zero_note_fixture_777',
      rawInputs: ['6241c5830000000010005d69', 'zero_note_fixture_777'],
      profileSnapshot: {
        nickname: '零笔记测试账号',
        redId: 'zero_note_fixture_777',
        bio: '新号筹备中',
        followersText: '12',
      },
      archivedNotes: [],
      cachedAt: '2026-12-22 22:02:00',
      cachedAtMs: Date.now() - 40_000,
    },
  };

  const redidToUid = {
    'https://xhslink.com/o/atdkbe6r4cg': '637a5010000000001f01afad',
    'yuding520': '637a5010000000001f01afad',
    'zhishijiang188': '64d4c1e7000000000102ffff',
  };

  const keywords = {
    '护肤 油痘肌': {
      keyword: '护肤 油痘肌',
      status: 'ready',
      source: 'local_playwright',
      items: [
        {
          sourceKind: 'keyword',
          sourceQuery: '护肤 油痘肌',
          xhsNoteId: 'kw-note-1',
          noteUrl: 'https://www.xiaohongshu.com/explore/kw-note-1',
          authorNickname: '肥弯',
          title: '油痘肌秋冬精简护肤清单',
          descSnippet: '精简三步法',
          noteType: 'normal',
          metrics: { likes: 7813, collected: 5200, comments: 410 },
          localCoverPath: 'media/covers/kw-note-1.jpg',
        },
      ],
      lastSyncedAt: '2026-12-22 21:56:32',
      lastSyncedMs: Date.now() - 120_000,
    },
  };

  const syncState = {
    lastRunDateStr: '2026-12-22',
    lastRunAt: '2026-12-22 22:30:15',
  };

  fs.writeFileSync(path.join(dir, 'xhs_account_cache.json'), JSON.stringify(accounts, null, 2));
  fs.writeFileSync(path.join(dir, 'xhs_keyword_cache.json'), JSON.stringify(keywords, null, 2));
  fs.writeFileSync(path.join(dir, 'redid_to_uid.json'), JSON.stringify(redidToUid, null, 2));
  fs.writeFileSync(path.join(dir, 'sync_state.json'), JSON.stringify(syncState, null, 2));

  return { dir, accounts, keywords };
}

test('externalXhsCacheService: collision safety, redid_to_uid, 0-note synced, prefix kw, mtime reload', async () => {
  const { dir, keywords } = makeTempCacheDir();
  setExternalXhsCacheDir(dir);
  try {
    // 1) Collision safety: fixture_bm_unique_888 MUST resolve to 合成对标测试号, NOT 钟国仁!
    const zhishi = findExternalCachedAccount({ rawInput: 'fixture_bm_unique_888' });
    assert.equal(zhishi.hit, true);
    assert.equal(zhishi.xhsUserId, '64d4c1e7000000000102ffff');
    assert.equal(zhishi.profileSnapshot.nickname, '合成对标测试号');

    // 2) Short link lookup via redid_to_uid.json
    const byShortLink = findExternalCachedAccount({ rawInput: 'https://xhslink.com/o/AtdKBe6R4cg' });
    assert.equal(byShortLink.hit, true);
    assert.equal(byShortLink.xhsUserId, '637a5010000000001f01afad');
    assert.equal(byShortLink.archivedNotes[0].coverUrl, '/xhs-cache-media/covers/note-rich-1.jpg');
    assert.deepEqual(byShortLink.archivedNotes[0].images, [
      '/xhs-cache-media/notes/note-rich-1/01.jpg',
      '/xhs-cache-media/notes/note-rich-1/02.jpg',
    ]);

    // 3) 0-note synced account vs completely missing account
    const zeroNotes = findExternalCachedAccount({ rawInput: 'zero_note_fixture_777' });
    assert.equal(zeroNotes.hit, true);
    assert.equal(zeroNotes.isZeroNotesSynced, true);
    assert.equal(zeroNotes.archivedNotes.length, 0);

    const missing = findExternalCachedAccount({ rawInput: 'brand_new_creator_999' });
    assert.equal(missing.hit, false);

    // 4) Prefix-tolerant keyword match
    const kwHit = findExternalCachedKeyword('油痘肌');
    assert.equal(kwHit.hit, true);
    assert.equal(kwHit.matchedKey, '护肤 油痘肌');
    assert.equal(kwHit.items[0].coverUrl, '/xhs-cache-media/covers/kw-note-1.jpg');

    // 5) Single-note lookup across external cache
    const note = findExternalCachedNoteById('note-rich-1');
    assert.ok(note);
    assert.match(note.fullDesc, /实测 28 天/);

    // 6) Catalog excludes report.html
    const catalog = getExternalCacheCatalog();
    assert.equal(catalog.available, true);
    assert.equal(catalog.accounts.length, 3);
    assert.equal(catalog.keywords.length, 1);
    assert.equal(catalog.keywords[0].displayLabel, '油痘肌');
    assert.equal('reportUrl' in catalog, false);
    assert.equal(JSON.stringify(catalog).includes('report.html'), false);

    // 7) mtime hot reload picks up newly written keyword
    keywords['护肤 精简护肤'] = {
      keyword: '护肤 精简护肤',
      status: 'ready',
      items: [
        {
          xhsNoteId: 'kw-note-2',
          title: '精简护肤晚间公式',
          metrics: { likes: 1200, collected: 900, comments: 50 },
        },
      ],
      lastSyncedAt: '2026-12-23 01:00:00',
      lastSyncedMs: Date.now(),
    };
    const kwPath = path.join(dir, 'xhs_keyword_cache.json');
    fs.writeFileSync(kwPath, JSON.stringify(keywords, null, 2));
    const bumpTime = new Date(Date.now() + 5000);
    fs.utimesSync(kwPath, bumpTime, bumpTime);
    reloadExternalXhsCache();
    const newKwHit = findExternalCachedKeyword('精简护肤');
    assert.equal(newKwHit.hit, true);
    assert.equal(newKwHit.items[0].xhsNoteId, 'kw-note-2');
  } finally {
    resetExternalXhsCacheDir();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('batch JustOneAPI paused by default, single-note link JustOneAPI stays enabled', async () => {
  const { dir } = makeTempCacheDir();
  setExternalXhsCacheDir(dir);
  let apiCalls = [];
  setXhsDataProvider(async ({ apiPath, params }) => {
    apiCalls.push({ apiPath, params });
    if (apiPath.includes('get-note-detail')) {
      return {
        note_list: [
          {
            id: params.noteId,
            title: '实时单篇对标爆款',
            desc: '这是来自单篇 JustOneAPI 的实时正文内容',
            interact_info: { liked_count: 999, collected_count: 555, comment_count: 88 },
          },
        ],
      };
    }
    throw new Error(`Unexpected batch JustOneAPI call: ${apiPath}`);
  });

  try {
    const db = {
      integrationConfig: {
        justOneApiToken: 'mock-token-present',
        // justOneBatchEnabled intentionally omitted -> defaults to false
      },
      creators: [
        {
          id: 'c-new',
          name: '今日新博主',
          xhsAccountId: 'new_account_today_123',
          orgAdmissionStatus: 'approved',
        },
        {
          id: 'c-zero',
          name: '零笔记测试账号',
          xhsAccountId: 'zero_note_fixture_777',
          orgAdmissionStatus: 'approved',
        },
      ],
      xhsAccountCache: {},
      xhsKeywordCache: {},
      xhsReferenceNoteCache: {},
    };

    // All batch paths MUST make 0 JustOneAPI calls
    const diagNew = await fetchAndDiagnoseXhsAccount({
      rawInput: 'new_account_today_123',
      creator: db.creators[0],
      db,
      integrationConfig: db.integrationConfig,
      forceRefresh: true,
    });
    assert.equal(diagNew.status, 'pending_t1');
    assert.match(diagNew.headlineVerdict, /T\+1|明天/);

    const histNew = await fetchCreatorHistory30Days({
      creator: db.creators[0],
      db,
      integrationConfig: db.integrationConfig,
      forceRefresh: true,
    });
    assert.equal(histNew.ok, true);
    assert.equal(histNew.pendingT1, true);
    assert.equal(db.creators[0].notesSyncState.status, 'pending_t1');

    const histZero = await fetchCreatorHistory30Days({
      creator: db.creators[1],
      db,
      integrationConfig: db.integrationConfig,
      forceRefresh: true,
    });
    assert.equal(histZero.ok, true);
    assert.equal(histZero.cacheHit, true);
    assert.equal(histZero.noteCount, 0);
    assert.equal(db.creators[1].notesSyncState.status, 'synced');

    const bmMiss = await fetchBenchmarkAccountTopNotes({
      benchmarkAccount: { nickname: '未知对标', rawInput: 'missing_bm_888' },
      db,
      integrationConfig: db.integrationConfig,
      forceRefresh: true,
    });
    assert.equal(bmMiss.ok, false);
    assert.equal(bmMiss.pendingT1, true);

    const kwHit = await searchAndCacheKeywordTop20({
      keyword: '油痘肌',
      db,
      integrationConfig: db.integrationConfig,
      forceRefresh: true,
    });
    assert.equal(kwHit.ok, true);
    assert.equal(kwHit.source, 'external_xhs_cache');
    assert.equal(Object.keys(db.xhsKeywordCache).length, 0);

    const kwMiss = await searchAndCacheKeywordTop20({
      keyword: '不存在的新词XYZ',
      db,
      integrationConfig: db.integrationConfig,
      forceRefresh: true,
    });
    assert.equal(kwMiss.ok, false);
    assert.equal(kwMiss.pendingT1, true);

    const dailyRes = await runDailyIncrementalXhsSync(db, null, { force: true });
    assert.equal(dailyRes.skipped, false);
    assert.equal(dailyRes.mode, 'external_xhs_cache');

    assert.equal(apiCalls.length, 0, 'Batch paths must not call JustOneAPI when paused');

    // Single-note lookup hits external cache first (0 API calls)
    const cachedSingle = await fetchSingleXhsNoteDetail({
      inputUrl: 'https://www.xiaohongshu.com/explore/6a924504000000002a033ea8',
      noteId: 'note-rich-1',
      db,
      integrationConfig: db.integrationConfig,
    });
    assert.equal(cachedSingle.ok, true);
    assert.equal(cachedSingle.fromCache, true);
    assert.equal(apiCalls.length, 0);

    // Single-note cache MISS MUST STILL call JustOneAPI (user-confirmed exception!)
    const uncachedId = '6b9999990000000011223344';
    const liveSingle = await fetchSingleXhsNoteDetail({
      inputUrl: `https://www.xiaohongshu.com/explore/${uncachedId}`,
      db,
      integrationConfig: db.integrationConfig,
    });
    assert.equal(liveSingle.ok, true);
    assert.equal(liveSingle.fromCache, false);
    assert.equal(liveSingle.note.title, '实时单篇对标爆款');
    assert.equal(apiCalls.length, 1);
    assert.equal(apiCalls[0].apiPath, '/api/xiaohongshu/get-note-detail/v4');

    const uncachedId2 = '6b8888880000000011223344';
    const liveTopicUrl = await fetchSingleNoteByUrl({
      noteUrl: `https://www.xiaohongshu.com/explore/${uncachedId2}`,
      db,
      integrationConfig: db.integrationConfig,
    });
    assert.equal(liveTopicUrl.ok, true);
    assert.equal(apiCalls.length, 2);
  } finally {
    resetXhsDataProvider();
    resetExternalXhsCacheDir();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP routes: /xhs-cache-media security, catalog, monitoring pendingT1 lists, inspiration wall images', async () => {
  const { dir } = makeTempCacheDir();
  setExternalXhsCacheDir(dir);
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-test-v510-'));
  const dbPath = path.join(tmpData, 'db.json');
  const app = createAppServer({ dbPath });
  const srv = app.server;
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  db.integrationConfig = {
    ...(db.integrationConfig || {}),
    justOneApiToken: 'tok-not-used-in-batch',
    justOneBatchEnabled: false,
  };
  const creator = db.creators.find((c) => c.accountType !== 'platform_ai');
  creator.xhsAccountId = 'yuding520';
  app.store.save();

  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const token = signAdminToken(superAdmin);
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  let apiCalls = 0;
  setXhsDataProvider(async () => {
    apiCalls += 1;
    throw new Error('Batch endpoint must never invoke JustOneAPI');
  });

  try {
    // 1) Valid static cache media returns 200 image/jpeg
    const coverRes = await fetch(`${baseUrl}/xhs-cache-media/covers/note-rich-1.jpg`);
    assert.equal(coverRes.status, 200);
    assert.equal(coverRes.headers.get('content-type'), 'image/jpeg');
    await coverRes.arrayBuffer();

    const slideRes = await fetch(`${baseUrl}/xhs-cache-media/notes/note-rich-1/02.jpg`);
    assert.equal(slideRes.status, 200);
    await slideRes.arrayBuffer();

    // 2) Traversal / report.html / JSON MUST return 404 (use raw http.request so .. is not client-normalized)
    const rawGetStatus = (reqPath) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          { hostname: '127.0.0.1', port, path: reqPath, method: 'GET' },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
          }
        );
        req.on('error', reject);
        req.end();
      });
    for (const badPath of [
      '/xhs-cache-media/report.html',
      '/xhs-cache-media/xhs_account_cache.json',
      '/xhs-cache-media/../xhs_account_cache.json',
      '/xhs-cache-media/covers/../../db.json',
      '/xhs-cache-media/covers/%2e%2e/report.html',
    ]) {
      const status = await rawGetStatus(badPath);
      assert.equal(status, 404, `Expected 404 for ${badPath}`);
    }

    // 3) Catalog returns all cached accounts & keywords without report.html
    const catRes = await fetch(`${baseUrl}/api/admin/xhs-cache/catalog`, { headers: authHeaders });
    assert.equal(catRes.status, 200);
    const catJson = await catRes.json();
    assert.equal(catJson.ok, true);
    assert.equal(catJson.justOneBatchEnabled, false);
    assert.equal(catJson.accounts.length, 3);
    assert.equal(catJson.keywords.length, 1);
    assert.equal(JSON.stringify(catJson).includes('report.html'), false);

    // 4) Monitoring PUT separates ready vs pendingT1 items with 0 JustOneAPI calls
    const monRes = await fetch(`${baseUrl}/api/admin/creators/${creator.id}/monitoring`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        asyncCrawl: true,
        monitorKeywords: ['油痘肌', '不存在的词A'],
        benchmarkAccounts: [
          { id: 'bm-hit', nickname: '合成对标测试号', rawInput: 'fixture_bm_unique_888' },
          { id: 'bm-miss', nickname: '明天才来的博主', rawInput: 'tomorrow_only_888' },
        ],
      }),
    });
    assert.equal(monRes.status, 200);
    const monJson = await monRes.json();
    assert.equal(monJson.justOneBatchEnabled, false);
    assert.deepEqual(monJson.crawlingKeywords, []);
    assert.deepEqual(monJson.crawlingBenchmarks, []);
    assert.deepEqual(monJson.pendingT1Keywords, ['不存在的词A']);
    assert.deepEqual(monJson.pendingT1Benchmarks, ['明天才来的博主']);
    const hitKwSt = monJson.keywordStatuses.find((s) => s.keyword === '油痘肌');
    assert.equal(hitKwSt.status, 'ready');
    const missKwSt = monJson.keywordStatuses.find((s) => s.keyword === '不存在的词A');
    assert.equal(missKwSt.status, 'pending_t1');
    const hitBmSt = monJson.benchmarkStatuses.find((s) => s.id === 'bm-hit');
    assert.equal(hitBmSt.status, 'ready');
    assert.equal(hitBmSt.count, 1);
    const missBmSt = monJson.benchmarkStatuses.find((s) => s.id === 'bm-miss');
    assert.equal(missBmSt.status, 'pending_t1');
    assert.equal(apiCalls, 0);

    // 5) Inspiration wall returns full local image gallery + fullDesc for own notes & keyword
    const ownWall = await (
      await fetch(
        `${baseUrl}/api/admin/topics/inspiration-wall?creatorId=${creator.id}&kind=own&query=test`,
        { headers: authHeaders }
      )
    ).json();
    assert.equal(ownWall.syncStatus, 'ready');
    assert.equal(ownWall.items[0].coverUrl, '/xhs-cache-media/covers/note-rich-1.jpg');
    assert.deepEqual(ownWall.items[0].images, [
      '/xhs-cache-media/notes/note-rich-1/01.jpg',
      '/xhs-cache-media/notes/note-rich-1/02.jpg',
    ]);
    assert.match(ownWall.items[0].fullDesc, /实测 28 天/);

    const kwWall = await (
      await fetch(
        `${baseUrl}/api/admin/topics/inspiration-wall?creatorId=${creator.id}&kind=keyword&query=${encodeURIComponent('油痘肌')}`,
        { headers: authHeaders }
      )
    ).json();
    assert.equal(kwWall.syncStatus, 'ready');
    assert.equal(kwWall.items[0].coverUrl, '/xhs-cache-media/covers/kw-note-1.jpg');

    const missWall = await (
      await fetch(
        `${baseUrl}/api/admin/topics/inspiration-wall?creatorId=${creator.id}&kind=keyword&query=${encodeURIComponent('不存在的词A')}`,
        { headers: authHeaders }
      )
    ).json();
    assert.equal(missWall.syncStatus, 'pending_t1');
    assert.equal(missWall.justOneBatchEnabled, false);
  } finally {
    resetXhsDataProvider();
    resetExternalXhsCacheDir();
    srv.closeAllConnections?.();
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
});
