import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  compactAbsorbedShowMeDeltas,
  findExternalCachedAccount,
  findExternalCachedNoteById,
  getExternalCacheCatalog,
  getShowMeDeltaSummary,
  publishShowMeDeltaKeyword,
  publishShowMeDeltaNote,
  reloadExternalXhsCache,
  resetExternalXhsCacheDir,
  setExternalXhsCacheDir,
} from '../server/services/externalXhsCacheService.mjs';
import { runIncrementalExternalCacheDiffSync } from '../server/services/xhsIncrementalSyncService.mjs';
import { generateComprehensiveAiTopics } from '../server/services/topicEngine.mjs';
import {
  fetchSingleXhsNoteDetail,
  findCachedNoteAcrossStores,
  resetXhsDataProvider,
  setXhsDataProvider,
} from '../server/services/justOneXhsService.mjs';

function writeJsonWithBump(filePath, data, bumpMs = 0) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  if (bumpMs > 0) {
    const t = new Date(Date.now() + bumpMs);
    fs.utimesSync(filePath, t, t);
  }
}

function makeTempCacheFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v542-cache-'));
  const accounts = {
    '6878ecba000000000d03f692': {
      xhsUserId: '6878ecba000000000d03f692',
      redId: '49678904856',
      profileSnapshot: { nickname: '林林测试号', redId: '49678904856' },
      archivedNotes: [
        {
          noteId: 'own-note-1',
          title: '油敏肌换季精简护肤实测',
          type: 'normal',
          likes: 120,
          collected: 80,
          comments: 15,
          descSnippet: '精简护肤三步法',
          fullDesc: '油敏肌换季先停掉高浓度猛料，保留温和氨基酸洁面、积雪草修护精华和清爽乳液三步，连续 14 天泛红明显稳定。',
          topComments: [{ content: '晚上可以直接叠加B5吗？', likes: 9 }],
          localCoverPath: 'media/covers/own-note-1.jpg',
        },
      ],
      cachedAt: '2026-12-23 11:00:00',
      lastSyncedMs: Date.now() - 60_000,
      rawInputs: ['49678904856'],
    },
    '64d4c1e7000000000102aaaa': {
      xhsUserId: '64d4c1e7000000000102aaaa',
      redId: 'bm_test_001',
      profileSnapshot: { nickname: '成分党对标甲', redId: 'bm_test_001' },
      archivedNotes: [
        {
          noteId: 'bm-note-1',
          title: '早C晚A翻车原因拆解：浓度不是唯一答案',
          type: 'normal',
          likes: 640,
          collected: 520,
          comments: 42,
          fullDesc:
            '很多人早C晚A翻车并不是耐受差，而是忽略了 pH 缓冲和保湿打底。新手前两周建议隔天晚间使用 0.1% 视黄醇搭配神经酰胺乳液，实测脱皮和刺痛率大幅下降。',
          topComments: [
            { content: '混油皮夏天白天涂维C会不会暗沉搓泥？', likes: 28 },
            { content: '干敏皮也能直接按这个频率上吗？', likes: 16 },
          ],
          localCoverPath: 'media/covers/bm-note-1.jpg',
        },
      ],
      cachedAt: '2026-12-23 11:00:00',
      lastSyncedMs: Date.now() - 60_000,
      rawInputs: ['bm_test_001'],
    },
  };
  const discovered = {
    '69a29b590000000021020774': {
      xhsUserId: '69a29b590000000021020774',
      redId: '27777260370',
      profileSnapshot: { nickname: '发现池达人D', redId: '27777260370' },
      archivedNotes: [
        {
          noteId: 'disc-note-1',
          title: '发现池独有测评笔记',
          type: 'normal',
          likes: 310,
          collected: 200,
          comments: 11,
          fullDesc: '发现池里的这篇笔记也应该可以被按需检索和 diff 追踪，但不污染主目录账号数量。',
        },
      ],
      cachedAt: '2026-12-23 11:00:00',
      lastSyncedMs: Date.now() - 60_000,
      rawInputs: ['27777260370'],
    },
  };
  const keywords = {
    '护肤 刷酸教程': {
      keyword: '护肤 刷酸教程',
      status: 'ready',
      items: [
        {
          xhsNoteId: 'kw-stub-1',
          title: '水杨酸棉片闭口湿敷踩雷复盘',
          authorNickname: '护肤小A',
          metrics: { likes: 980, collected: 710, comments: 55 },
          localCoverPath: 'media/covers/kw-stub-1.jpg',
        },
        {
          xhsNoteId: 'kw-rich-1',
          title: '果酸与水杨酸怎么选？油痘肌分阶指南',
          authorNickname: '成分小B',
          metrics: { likes: 850, collected: 690, comments: 33 },
          fullDesc:
            '油痘肌先分清黑头闭口还是红肿痘：脂溶性水杨酸 2% 适合疏通毛孔，甘醇酸更侧重表层平滑。新手每周控制在 2 次以内，刷酸后务必精简保湿并做好硬防晒。',
          topComments: [{ content: '玫瑰痤疮能碰水杨酸吗？', likes: 41 }],
          localCoverPath: 'media/covers/kw-rich-1.jpg',
        },
      ],
      lastSyncedAt: '2026-12-23 11:00:00',
      lastSyncedMs: Date.now() - 60_000,
    },
  };
  const redidToUid = {};
  const syncState = { lastRunAt: '2026-12-23 11:00:00' };

  writeJsonWithBump(path.join(dir, 'xhs_account_cache.json'), accounts);
  writeJsonWithBump(path.join(dir, 'xhs_discovered_cache.json'), discovered);
  writeJsonWithBump(path.join(dir, 'xhs_keyword_cache.json'), keywords);
  writeJsonWithBump(path.join(dir, 'redid_to_uid.json'), redidToUid);
  writeJsonWithBump(path.join(dir, 'sync_state.json'), syncState);

  return { dir, accounts, discovered, keywords };
}

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v542-srv-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const superToken = signAdminToken(superAdmin);

  const req = async (urlPath, opts = {}, token = superToken) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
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
    tmpDir,
    store: app.store,
    db,
    req,
    close: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function startMockLlmServer(handler) {
  const captured = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    captured.push(body);
    const out = await handler(body, captured.length);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: typeof out === 'string' ? out : JSON.stringify(out) } }],
      })
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/v1`,
    captured,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test('v5.4.2 externalXhsCacheService: discovered merge, mtime+size reload, incremental diff engine', () => {
  const fixture = makeTempCacheFixture();
  setExternalXhsCacheDir(fixture.dir);
  try {
    // Discovered account is findable, but excluded from catalog.accounts for compatibility
    const discHit = findExternalCachedAccount({ rawInput: '27777260370' });
    assert.equal(discHit.hit, true);
    assert.equal(discHit.xhsUserId, '69a29b590000000021020774');
    const catalog = getExternalCacheCatalog();
    assert.equal(catalog.accounts.length, 2);

    const db = {
      creators: [
        {
          id: 'c-linlin',
          name: '林林',
          xhsAccountId: '49678904856',
          orgAdmissionStatus: 'approved',
          notesSyncState: { status: 'pending_t1', noteCount: 0 },
          benchmarkAccounts: [
            { id: 'bm-1', rawInput: 'bm_test_001', nickname: 'bm_test_001', syncStatus: 'pending_t1' },
          ],
        },
        {
          id: 'c-other',
          name: '无关博主',
          xhsAccountId: 'unrelated_999',
          orgAdmissionStatus: 'approved',
          notesSyncState: { status: 'pending_t1', noteCount: 0 },
        },
      ],
      externalViralPool: [
        {
          id: 'vir-1',
          creatorId: 'c-linlin',
          sourceKind: 'keyword',
          xhsNoteId: 'kw-stub-1',
          title: '旧标题',
          descSnippet: '',
          metrics: { likes: 100, collected: 10, comments: 0 },
          contentCompleteness: 'title_only',
        },
      ],
      xhsReferenceNoteCache: {},
      creatorContextCaches: {
        'c-linlin': { updatedAt: 'old' },
        'c-other': { updatedAt: 'keep-me' },
      },
    };

    let saveCalls = 0;
    const saveDb = () => {
      saveCalls += 1;
    };

    // 1) Bootstrap sync promotes pending_t1 -> synced/ready & refreshes lightweight pool metadata WITHOUT fullDesc copy
    const boot = runIncrementalExternalCacheDiffSync(db, saveDb);
    assert.equal(boot.skipped, false);
    assert.equal(boot.summary.isBootstrap, true);
    assert.equal(boot.summary.creatorsUpdated, 1);
    assert.equal(boot.summary.benchmarksUpdated, 1);
    assert.equal(boot.summary.poolItemsUpdated, 1);
    assert.equal(db.creators[0].notesSyncState.status, 'synced');
    assert.equal(db.creators[0].notesSyncState.noteCount, 1);
    assert.equal(db.creators[0].benchmarkAccounts[0].syncStatus, 'ready');
    assert.equal(db.creators[0].benchmarkAccounts[0].nickname, '成分党对标甲');
    assert.equal(db.externalViralPool[0].title, '水杨酸棉片闭口湿敷踩雷复盘');
    assert.equal(db.externalViralPool[0].metrics.likes, 980);
    assert.equal('fullDesc' in db.externalViralPool[0], false);
    assert.equal('topComments' in db.externalViralPool[0], false);
    assert.equal(saveCalls, 1);

    // Seed context cache again to verify ONLY affected creator is invalidated on next diff
    db.creatorContextCaches['c-linlin'] = { updatedAt: 'warm' };
    db.creatorContextCaches['c-other'] = { updatedAt: 'warm-other' };

    // 2) Unchanged tick -> O(1) stat no-op, 0 writes
    const noop = runIncrementalExternalCacheDiffSync(db, saveDb);
    assert.equal(noop.skipped, true);
    assert.equal(noop.reason, 'unchanged');
    assert.equal(saveCalls, 1);

    // 3) Upgrade kw-stub-1 (title_only -> full with comment) + add bm-note-2 on bm account (NOT linlin own notes)
    fixture.keywords['护肤 刷酸教程'].items[0] = {
      ...fixture.keywords['护肤 刷酸教程'].items[0],
      fullDesc:
        '补全后的完整正文：水杨酸棉片不建议全脸湿敷超过 3 分钟，尤其两颊薄皮容易刺痛脱皮，局部点敷 T 区更稳妥。',
      topComments: [{ content: '湿敷完要洗掉吗？', likes: 30 }],
    };
    writeJsonWithBump(path.join(fixture.dir, 'xhs_keyword_cache.json'), fixture.keywords, 3000);

    fixture.accounts['6878ecba000000000d03f692'].archivedNotes.push({
      noteId: 'own-note-2',
      title: '敏感肌秋冬面霜对比',
      type: 'normal',
      likes: 220,
      collected: 140,
      comments: 19,
      fullDesc: '新增的完整正文笔记，对比三款神经酰胺修护面霜的封闭性与肤感差异。',
      topComments: [],
    });
    writeJsonWithBump(path.join(fixture.dir, 'xhs_account_cache.json'), fixture.accounts, 3000);

    const diffTick = runIncrementalExternalCacheDiffSync(db, saveDb);
    assert.equal(diffTick.skipped, false);
    assert.equal(diffTick.summary.isBootstrap, false);
    assert.equal(diffTick.summary.addedNotes, 1);
    assert.equal(diffTick.summary.upgradedToFull, 1);
    assert.equal(diffTick.summary.commentsEnriched, 1);
    assert.equal(diffTick.summary.creatorsUpdated, 1);
    assert.equal(diffTick.summary.poolItemsUpdated, 1);
    assert.equal(db.creators[0].notesSyncState.noteCount, 2);
    assert.equal(db.externalViralPool[0].contentCompleteness, 'full');
    assert.equal(db.externalViralPool[0].topCommentsCount, 1);
    assert.equal('fullDesc' in db.externalViralPool[0], false);
    assert.equal(db.creatorContextCaches['c-linlin'], undefined);
    assert.equal(db.creatorContextCaches['c-other']?.updatedAt, 'warm-other');
    assert.equal(saveCalls, 2);
  } finally {
    resetExternalXhsCacheDir();
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('v5.4.2 ShowMe atomic delta sidecar: monotonic revision, non-destructive, immediate overlay & compaction', async () => {
  const fixture = makeTempCacheFixture();
  setExternalXhsCacheDir(fixture.dir);
  const accPath = path.join(fixture.dir, 'xhs_account_cache.json');
  const kwPath = path.join(fixture.dir, 'xhs_keyword_cache.json');
  const accStatBefore = fs.statSync(accPath);
  const kwStatBefore = fs.statSync(kwPath);
  try {
    // 1) Publish rich detail for crawler's kw-stub-1
    const pub1 = publishShowMeDeltaNote(
      {
        noteId: 'kw-stub-1',
        title: '水杨酸棉片闭口湿敷踩雷复盘',
        fullDesc:
          'ShowMe 单篇拉取的完整正文：湿敷前务必做耳后测试，连续用超过一周可能破坏屏障，干皮切忌照搬油皮方案。',
        topComments: [{ content: '干敏肌能局部点涂吗？', likes: 18 }],
        likes: 990,
        collected: 720,
        comments: 60,
      },
      { source: 'showme_justone_single' }
    );
    assert.equal(pub1.written, true);
    assert.equal(pub1.revision, 1);

    // 2) Duplicate / weaker write does NOT bump revision
    const dup = publishShowMeDeltaNote(
      {
        noteId: 'kw-stub-1',
        title: '水杨酸棉片闭口湿敷踩雷复盘',
        fullDesc: '短一点',
        likes: 500,
      },
      { source: 'showme_justone_single' }
    );
    assert.equal(dup.written, false);
    assert.equal(getShowMeDeltaSummary().revision, 1);

    // 3) Crawler files MUST be untouched!
    assert.equal(fs.statSync(accPath).mtimeMs, accStatBefore.mtimeMs);
    assert.equal(fs.statSync(kwPath).mtimeMs, kwStatBefore.mtimeMs);

    // 4) Unified reader immediately sees the richer delta over crawler stub
    const liveNote = findExternalCachedNoteById('kw-stub-1');
    assert.equal(liveNote.contentCompleteness, 'full');
    assert.match(liveNote.fullDesc, /ShowMe 单篇拉取的完整正文/);
    assert.equal(liveNote.localCoverUrl, '/xhs-cache-media/covers/kw-stub-1.jpg');
    assert.equal(liveNote.topComments.length, 1);

    // 5) Temp keyword delta publish works & bumps revision
    const kwPub = publishShowMeDeltaKeyword('敏感肌修护', [
      {
        xhsNoteId: 'temp-kw-901',
        title: '换季修护精华横评',
        metrics: { likes: 450, collected: 320, comments: 22 },
        fullDesc: '来自 ShowMe 临时搜词的高赞精华横评完整正文内容，覆盖 B5 与积雪草路线差异。',
      },
    ]);
    assert.equal(kwPub.written, true);
    assert.equal(kwPub.revision, 2);
    assert.equal(getShowMeDeltaSummary().keywordCount, 1);

    // 6) Once crawler catches up with equal/richer content, compactAbsorbedShowMeDeltas marks absorbed
    fixture.keywords['护肤 刷酸教程'].items[0] = {
      ...fixture.keywords['护肤 刷酸教程'].items[0],
      fullDesc:
        '爬虫已追平且更完整的正文：湿敷前务必做耳后测试，连续用超过一周可能破坏屏障，干皮切忌照搬油皮方案，并附带完整护理周期与防晒要点。',
      topComments: [
        { content: '干敏肌能局部点涂吗？', likes: 18 },
        { content: '建议配合温和洁面一起用', likes: 22 },
      ],
      metrics: { likes: 1100, collected: 800, comments: 70 },
    };
    writeJsonWithBump(kwPath, fixture.keywords, 4000);
    reloadExternalXhsCache();
    const compact = compactAbsorbedShowMeDeltas();
    assert.equal(compact.absorbedCount, 1);
    const summaryAfter = getShowMeDeltaSummary();
    assert.equal(summaryAfter.absorbedNotes, 1);
    assert.equal(summaryAfter.pendingNotes, 1); // temp-kw-901 still pending

    // Verify fetchSingleXhsNoteDetail automatically publishes to delta sidecar
    setXhsDataProvider(async ({ apiPath, params }) => {
      if (apiPath.includes('get-note-detail')) {
        return {
          note_list: [
            {
              id: params.noteId,
              title: 'JustOne 单篇新爆款',
              desc: '这是通过 JustOne 单篇抓取并返回的完整正文内容，包含详细步骤与避坑建议。',
              interact_info: { liked_count: 666, collected_count: 444, comment_count: 33 },
            },
          ],
        };
      }
      throw new Error(`unexpected ${apiPath}`);
    });
    const db = {
      integrationConfig: { justOneApiToken: 'mock-tok' },
      xhsReferenceNoteCache: {},
      justOneApiUsage: { daily: {}, recentLogs: [] },
    };
    const fetched = await fetchSingleXhsNoteDetail({
      noteId: 'single-live-777',
      db,
      integrationConfig: db.integrationConfig,
    });
    assert.equal(fetched.ok, true);
    assert.equal(findExternalCachedNoteById('single-live-777')?.contentCompleteness, 'full');
    assert.ok(findCachedNoteAcrossStores(db, 'single-live-777', { requireFullContent: true }));
  } finally {
    resetXhsDataProvider();
    resetExternalXhsCacheDir();
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('v5.4.2 generateComprehensiveAiTopics directly reads external cache when externalViralPool & xhsKeywordCache are empty', async () => {
  const fixture = makeTempCacheFixture();
  setExternalXhsCacheDir(fixture.dir);
  const mockLlm = await startMockLlmServer(async () => ({
    topics: [
      {
        title: '早C晚A翻车别怪皮肤差，先看缓冲与频率',
        whyThisWorks: '对标爆款高收藏验证，评论区混油皮担心暗沉搓泥',
        suggestedTitleHook: '早C晚A翻车先别怪皮肤',
        summary: '结合 0.1% 视黄醇打底法与油痘肌防暗沉方案做差异化拆解。',
        angleType: '误区反转',
        inspirationSources: ['对标爆款'],
        commentQuote: '混油皮夏天白天涂维C会不会暗沉搓泥？',
        refTitle: '早C晚A翻车原因拆解：浓度不是唯一答案',
        refNoteId: 'bm-note-1',
      },
    ],
  }));
  try {
    const db = {
      llmConfig: {
        enabled: true,
        baseUrl: mockLlm.url,
        apiKey: 'mock-key',
        model: 'mock-model',
      },
      integrationConfig: {},
      creators: [
        {
          id: 'c-linlin',
          orgId: 'org-individual',
          name: '林林',
          xhsAccountId: '49678904856',
          niche: '油痘肌护肤',
          personaNotes: '26岁混油敏感肌，喜欢讲实话拆解成分',
          benchmarkAccounts: [{ id: 'bm-1', rawInput: 'bm_test_001', nickname: '成分党对标甲' }],
          monitorKeywords: ['刷酸教程'],
        },
      ],
      externalViralPool: [],
      xhsKeywordCache: {},
      xhsAccountCache: {},
      xhsReferenceNoteCache: {},
      contentTopics: [],
    };
    const res = await generateComprehensiveAiTopics({
      creator: db.creators[0],
      org: null,
      db,
      count: 1,
    });
    assert.ok(res.created.length >= 1);
    assert.ok(mockLlm.captured.length >= 1);
    const allMsgsText = JSON.stringify(mockLlm.captured[0].messages || []);
    // Verify benchmark FULL BODY + comments came straight from external disk cache
    assert.match(allMsgsText, /0\.1% 视黄醇搭配神经酰胺乳液/);
    assert.match(allMsgsText, /混油皮夏天白天涂维C会不会暗沉搓泥/);
    // Verify keyword FULL BODY + comments came straight from external disk cache
    assert.match(allMsgsText, /脂溶性水杨酸 2% 适合疏通毛孔/);
    assert.match(allMsgsText, /玫瑰痤疮能碰水杨酸吗/);
  } finally {
    await mockLlm.close();
    resetExternalXhsCacheDir();
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test('v5.4.2 inspiration-wall real-time overlay upgrades keyword stub once xhsReferenceNoteCache has full content & sync-diff endpoint works', async () => {
  const fixture = makeTempCacheFixture();
  setExternalXhsCacheDir(fixture.dir);
  const srv = await startTempServer();
  try {
    const creator = srv.db.creators[0];
    creator.monitorKeywords = ['刷酸教程'];
    srv.db.xhsReferenceNoteCache = {
      'kw-stub-1': {
        noteId: 'kw-stub-1',
        title: '水杨酸棉片闭口湿敷踩雷复盘',
        fullDesc:
          '实时单篇拉取后的完整正文内容：闭口爆发期先控制刷酸频率，搭配温和修护洁面并观察 48 小时皮肤耐受度。',
        topComments: [{ content: '可以每天晚上湿敷吗？', likes: 25 }],
        detailSynced: true,
        contentCompleteness: 'full',
      },
    };
    srv.store.save();

    const wall = await srv.req(
      `/api/admin/topics/inspiration-wall?creatorId=${encodeURIComponent(creator.id)}&kind=keyword&query=${encodeURIComponent('刷酸教程')}`
    );
    assert.equal(wall.status, 200);
    const stubCard = wall.json.items.find((it) => it.noteId === 'kw-stub-1');
    assert.ok(stubCard);
    assert.equal(stubCard.contentCompleteness, 'full');
    assert.match(stubCard.fullDesc, /实时单篇拉取后的完整正文内容/);
    assert.equal(stubCard.topCommentsCount, 1);
    assert.equal(stubCard.coverUrl, '/xhs-cache-media/covers/kw-stub-1.jpg');

    const syncRes = await srv.req('/api/admin/xhs-cache/sync-diff', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.ok, true);
    assert.ok(syncRes.json.incrementalSyncMeta);
    assert.ok(syncRes.json.showmeDelta);

    const catalogRes = await srv.req('/api/admin/xhs-cache/catalog');
    assert.equal(catalogRes.status, 200);
    assert.ok('incrementalSyncMeta' in catalogRes.json);
    assert.ok('showmeDelta' in catalogRes.json);
    assert.equal(JSON.stringify(catalogRes.json).includes('report.html'), false);
  } finally {
    await srv.close();
    resetExternalXhsCacheDir();
    fs.rmSync(fixture.dir, { recursive: true, force: true });
  }
});
