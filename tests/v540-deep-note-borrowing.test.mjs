import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  resetExternalXhsCacheDir,
  setExternalXhsCacheDir,
  findExternalCachedNoteById,
} from '../server/services/externalXhsCacheService.mjs';
import {
  buildNoteIdeationPacket,
  computeEngagementSignal,
  extractCommentSignals,
  extractTagsFromText,
  getContentCompleteness,
  hasRichNoteContent,
} from '../server/services/noteDigestService.mjs';
import {
  fetchSingleXhsNoteDetail,
  findCachedNoteAcrossStores,
  resetXhsDataProvider,
  setXhsDataProvider,
} from '../server/services/justOneXhsService.mjs';
import {
  generateStyleCandidatesForPost,
  planPostFromTopic,
} from '../server/microTaskEngine.mjs';
import { sanitizeXhsPostForMp } from '../server/sanitizers.mjs';
import { applyForbiddenWordReplacements } from '../server/services/xhsForbiddenWordsService.mjs';
import { checkDomainSafetyViolations, extractQuantitativeParams } from '../server/services/factPackService.mjs';
import { deduplicateBodyText, isImageDependentWeakText } from '../server/services/noteDigestService.mjs';
import { runStage6CircuitBreaker } from '../server/services/noteProductionHarness.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v540-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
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
    baseUrl,
    store: app.store,
    db,
    superAdmin,
    superToken,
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
    const reply = handler(body, captured.length - 1);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: typeof reply === 'string' ? reply : JSON.stringify(reply),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
      })
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/v1`,
    captured,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('v5.4.0 noteDigestService: noise filtering, bucket classification, engagement ratios, single/batch packets', () => {
  assert.equal(hasRichNoteContent({ title: '只有标题' }), false);
  assert.equal(getContentCompleteness({ title: '只有标题' }), 'title_only');
  assert.equal(
    hasRichNoteContent({ title: '完整图文', fullDesc: '这是一段超过二十个字的真实护肤成分拆解正文内容，讲清楚油痘肌怎么用。' }),
    true
  );
  assert.equal(
    hasRichNoteContent({ title: '完整视频', videoTranscript: '今天聊一下为什么敏肌刷酸总泛红，核心就是频率和打底搞错了。' }),
    true
  );

  const tags = extractTagsFromText('正文讲了 #油痘肌护肤[话题] 和 #精简护肤 以及 #抗老面霜', ['油痘肌护肤', '#早C晚A']);
  assert.deepEqual(tags, ['油痘肌护肤', '早C晚A', '精简护肤', '抗老面霜']);

  const eng = computeEngagementSignal({ likes: 734, collected: 448, comments: 80 });
  assert.equal(eng.collectToLikeRatio, 0.61);
  assert.ok(eng.signalLabel.includes('高收藏干货型'));

  const signals = extractCommentSignals([
    { content: '蹲', likes: 99 },
    { content: '蹲一个', likes: 80 },
    { content: '互粉', likes: 70 },
    { content: '哈哈哈', likes: 60 },
    { content: '油皮夏天用会不会闷痘？', likes: 35 },
    { content: '但是我上脸有点搓泥，而且味道太重', likes: 22 },
    { content: '用了好几瓶小样了真的很稳', likes: 15 },
  ]);
  assert.equal(signals.validCount, 3);
  assert.equal(signals.questions.length, 1);
  assert.equal(signals.objections.length, 1);
  assert.equal(signals.resonances.length, 1);
  assert.ok(signals.topValidQuotes.some((q) => q.includes('油皮夏天')));

  const single = buildNoteIdeationPacket(
    {
      noteId: 'n1',
      title: '毒舌锐评珀莱雅能量面霜',
      fullDesc: '先说结论：干皮熟龄肌秋冬真香，油皮夏天慎冲。核心靠玻色因和胜肽复配，但香精味偏明显。 #抗老面霜[话题]',
      likes: 734,
      collected: 448,
      comments: 80,
      topComments: [
        { content: '蹲', likes: 50 },
        { content: '混油皮晚上开空调能用吗？', likes: 25 },
      ],
    },
    { mode: 'single' }
  );
  assert.equal(single.completeness, 'full');
  assert.ok(single.promptText.includes('[内容完整度: 完整正文]'));
  assert.ok(single.promptText.includes('藏赞比 0.61'));
  assert.ok(single.promptText.includes('混油皮晚上开空调能用吗'));
  assert.ok(!single.promptText.includes('蹲'));

  const batch = buildNoteIdeationPacket(
    {
      noteId: 'n2',
      title: '早C晚A翻车自救',
      fullDesc: '很多新手一上来就猛叠加结果泛红刺痛。其实只要把频率改成隔晚，先用保湿霜打底就行。',
      likes: 300,
      collected: 180,
      comments: 40,
      topComments: [{ content: '刺痛脱皮期间能继续用维C吗？', likes: 18 }],
    },
    { mode: 'batch' }
  );
  assert.ok(batch.promptText.includes('核心内容：'));
  assert.ok(batch.promptText.includes('刺痛脱皮期间'));
});

test('v5.4.0 externalXhsCacheService & justOneXhsService: videoTranscript/tags/completeness & hollow stub guard', async () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v540-cache-'));
  try {
    fs.writeFileSync(
      path.join(cacheDir, 'xhs_account_cache.json'),
      JSON.stringify({
        'uid-rich': {
          profileSnapshot: { nickname: '成分测评师', xhsUserId: 'uid-rich' },
          archivedNotes: [
            {
              noteId: '6a1111111111111111111111',
              title: '敏感肌视频笔记',
              type: 'video',
              videoTranscript: '这一支视频把敏感肌换季泛红最容易踩的 3 个坑一次讲明白，不要热敷不要乱叠酸。',
              likes: 400,
              collected: 250,
              comments: 55,
              topComments: [{ content: '泛红期间能用烟酰胺吗？', likes: 12 }],
            },
          ],
        },
      })
    );
    fs.writeFileSync(
      path.join(cacheDir, 'xhs_keyword_cache.json'),
      JSON.stringify({
        油痘肌: {
          keyword: '油痘肌',
          items: [
            {
              noteId: '6a2222222222222222222222',
              title: '只有封面标题的空壳笔记',
              likes: 1200,
              collected: 0,
              comments: 0,
              tags: ['#油痘肌'],
            },
          ],
        },
      })
    );
    setExternalXhsCacheDir(cacheDir);

    const richExt = findExternalCachedNoteById('6a1111111111111111111111');
    assert.ok(richExt);
    assert.equal(richExt.contentCompleteness, 'full');
    assert.equal(richExt.detailSynced, true);
    assert.ok(richExt.videoTranscript.includes('不要热敷'));

    const stubExt = findExternalCachedNoteById('6a2222222222222222222222');
    assert.ok(stubExt);
    assert.equal(stubExt.contentCompleteness, 'title_only');
    assert.deepEqual(stubExt.tags, ['油痘肌']);

    const memDb = { xhsReferenceNoteCache: {}, integrationConfig: { justOneApiToken: 'fake-tok' } };
    assert.equal(
      findCachedNoteAcrossStores(memDb, '6a2222222222222222222222', { requireFullContent: true }),
      null
    );
    assert.ok(
      findCachedNoteAcrossStores(memDb, '6a2222222222222222222222', { requireFullContent: false })
    );

    let apiDetailCalls = 0;
    setXhsDataProvider(async ({ apiPath }) => {
      if (String(apiPath || '').includes('get-note-detail')) {
        apiDetailCalls += 1;
        return {
          note: {
            note_id: '6a2222222222222222222222',
            title: '补抓后的完整油痘肌笔记',
            desc: '补抓出来的完整正文内容超过二十个字符，讲清楚控油和温和疏通毛孔怎么搭配。',
            type: 'normal',
            interact_info: { liked_count: 1200, collected_count: 680, comment_count: 90 },
          },
        };
      }
      if (String(apiPath || '').includes('get-note-comments')) {
        return { comments: [{ content: '油痘肌晚上能用B5厚敷吗？', like_count: 18 }] };
      }
      return null;
    });

    // Stub must NOT block on-demand detail fetch
    const fetchedStub = await fetchSingleXhsNoteDetail({
      noteId: '6a2222222222222222222222',
      db: memDb,
      integrationConfig: memDb.integrationConfig,
    });
    assert.equal(fetchedStub.ok, true);
    assert.equal(fetchedStub.fromCache, false);
    assert.equal(apiDetailCalls, 1);
    assert.equal(memDb.xhsReferenceNoteCache['6a2222222222222222222222'].contentCompleteness, 'full');

    // Rich cached note MUST hit cache with 0 API calls
    const fetchedRich = await fetchSingleXhsNoteDetail({
      noteId: '6a1111111111111111111111',
      db: memDb,
      integrationConfig: memDb.integrationConfig,
    });
    assert.equal(fetchedRich.ok, true);
    assert.equal(fetchedRich.fromCache, true);
    assert.equal(apiDetailCalls, 1);
  } finally {
    resetXhsDataProvider();
    resetExternalXhsCacheDir();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('v5.4.0 borrow-note (default count=1, 0-cost full cache, stub fetch, 403 RBAC), ai-comprehensive rich feed & full-note continuity', async () => {
  const srv = await startTempServer();
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v540-route-cache-'));
  const mockLlm = await startMockLlmServer((body) => {
    const sys = body.messages?.[0]?.content || '';
    const usr = body.messages?.slice(1).map((m) => m.content).join('\n') || '';
    if (sys.includes('爆款拆解师')) {
      return {
        coreTopicAngle: '用毒舌拆解珀莱雅能量面霜成分与质地分流，打破盲目跟风',
        titleFormula: '情绪反差词+具体单品锐评',
        openingHook: '开头直给结论区分适合与劝退肤质',
        paragraphRhythm: '总分结构，短句列优点槽点',
        toneAndEmoji: '直爽克制大白话',
        endingCta: '引导报肤质评论区帮选',
      };
    }
    if (sys.includes('正好 2 条分工鲜明的双轨选题')) {
      return {
        topics: [
          {
            borrowRole: 'aligned',
            title: '毒舌拆解珀莱雅能量面霜肤质适配',
            summary: '延续原篇核心切口，讲清丰润油霜与紧塑霜的质地和适用肤质差异。',
            whyThisWorks: '原篇藏赞比0.61已验证高收藏需求，稳接同款流量池。',
            angleType: '原篇同题版',
            suggestedTitleHook: '珀莱雅能量面霜到底适合谁',
            borrowedEvidence: {
              originCorePoint: '能量面霜偏润修护抗老，丰润版高油脂仅适合极干皮',
              borrowedStructure: '先抛疑问再拆原料与肤感结论',
              commentPainPoint: '混油皮担心夏天上脸闷闭口',
              adaptationDiff: '不露脸桌面实拍手背质地，去洗稿重写',
            },
          },
          {
            borrowRole: 'ai_optimized',
            title: '混油微敏用能量面霜会闷吗？看小样试错清单',
            summary: '结合评论区混油疑问与博主过往《混油秋冬精简面霜避坑实录》逻辑，升级为小样试错自查表。',
            whyThisWorks: '叠加评论痛点与账号高互动清单基因，综合收藏预期优于同题复刻。',
            angleType: 'AI 综合最优',
            suggestedTitleHook: '混油买能量面霜前先查这3点',
            borrowedEvidence: {
              originCorePoint: '能量面霜偏润修护抗老，丰润版高油脂仅适合极干皮',
              borrowedStructure: '痛点直击+可截图小样试错清单',
              commentPainPoint: '评论区高频追问混油皮夏天开空调会不会闷痘',
              adaptationDiff: '结合混油微敏人设与历史爆款结构重组，更易转化收藏',
              aiUpgradeNote: '相比第1条原篇同题版，重点吸收了评论区混油闷痘追问并复用账号高收藏清单打法。',
              ownHistoryNotesUsed: ['混油秋冬精简面霜避坑实录', '根本不存在的假历史标题'],
            },
          },
        ],
      };
    }
    if (sys.includes('正好 1 条 AI 综合最优升级版') || sys.includes('正好 1 条最精准')) {
      return {
        topics: [
          {
            borrowRole: 'ai_optimized',
            title: '油敏肌能用珀莱雅能量面霜吗？看质地分流',
            summary: '拆解核心胜肽玻色因质地与香精槽点，正面回答混油与敏肌怎么选小样先试。',
            whyThisWorks: '原篇藏赞比0.61属高收藏干货，且评论区高频追问油皮和小样体验，精准切分肤质最容易拿收藏。',
            angleType: 'AI 综合最优',
            suggestedTitleHook: '能量面霜劝退油皮？先看这3点',
            borrowedEvidence: {
              originCorePoint: '能量面霜主打偏润修护抗老质地，干皮秋冬香但存在香精与厚重感争议',
              borrowedStructure: '先给反差结论再拆优点与小槽点，最后按肤质分流',
              commentPainPoint: '评论区反复追问混油皮会不会闷以及小样试错成本',
              adaptationDiff: '不露脸桌面质地实拍，从成分党视角把混油/干皮/敏肌用法直接拆透',
              aiUpgradeNote: '配额仅剩1条时优先保留融合评论痛点与账号优势的最优升级版。',
              ownHistoryNotesUsed: ['混油秋冬精简面霜避坑实录'],
            },
          },
        ],
      };
    }
    if (sys.includes('笔记目标卡')) {
      return {
        noteGoal: '围绕混油与敏肌到底能不能用珀莱雅能量面霜给出明确分流结论',
        titleDraft: '能量面霜劝退油皮？先看这3点',
        angle: '回应评论区混油闷痘疑虑与小样试错建议',
        outlinePoints: ['拆解偏润质地和香精争议点', '回答混油皮夏天/空调房能不能用', '给出小样试错3天判断标准'],
        coverDirection: '手背乳化对比实拍图+极简大字',
      };
    }
    if (sys.includes('小红书工业化笔记主笔')) {
      return {
        title: '混油皮入能量面霜前先看',
        coverHeadline: '混油皮能用吗 / 先看这3点',
        body: `昨天翻评论区好多人问混油皮到底能不能冲能量面霜。\n我拿小样连试了 7 天，直接说大实话。\n质地偏绵密滋润，干皮秋冬确实舒服，但带点香味。\n混油皮别全脸厚涂，晚上空调房只薄压两颊就够，T区带过就行。\n担心踩雷的姐妹建议先拿小样试 3 天。\n你们是混油还是干皮？报肤质我帮你看`,
        tags: ['#抗老面霜', '#混油皮护肤', '#成分党', '#真实测评', '#避坑指南', '#护肤功课'],
      };
    }
    // ai-comprehensive
    return {
      topics: [
        {
          title: '混油皮抗老面霜避坑实测',
          whyThisWorks: usr.includes('藏赞比') ? '基于完整正文与高藏赞比评论痛点改编' : '常规选题',
          suggestedTitleHook: '混油皮别盲冲厚重面霜',
          summary: '聚焦混油皮用抗老面霜怕闷痘的核心顾虑给出精简方案。',
          angleType: '避坑测评',
          inspirationSources: ['对标爆款改编'],
          refTitle: '毒舌锐评珀莱雅能量面霜',
          refNoteId: '6a924504000000002a033ea8',
          borrowedEvidence: {
            originCorePoint: '偏润质地适合干皮但混油需减量',
            borrowedStructure: '先结论后肤质分流',
            commentPainPoint: '混油皮担心闷痘和香味重',
            adaptationDiff: '聚焦小样试错和分区薄涂',
          },
        },
      ],
    };
  });

  try {
    const richNoteId = '6a924504000000002a033ea8';
    const stubNoteId = '6a9999999999999999999999';
    fs.writeFileSync(
      path.join(cacheDir, 'xhs_account_cache.json'),
      JSON.stringify({
        'bm-uid-1': {
          profileSnapshot: { nickname: '钟国仁', xhsUserId: 'bm-uid-1' },
          archivedNotes: [
            {
              noteId: richNoteId,
              title: '毒舌锐评珀莱雅能量面霜',
              type: 'normal',
              fullDesc:
                '先说大实话：这款面霜质地偏润，玻色因和胜肽复配确实适合干皮熟龄肌秋冬用，但油皮夏天全脸涂大概率闷，而且香味稍微偏明显，敏肌建议先上小样试三天。 #抗老面霜[话题]',
              likes: 734,
              collected: 448,
              comments: 80,
              topComments: [
                { content: '蹲一个', likes: 40 },
                { content: '混油皮夏天开空调能用吗会不会闷痘？', likes: 28 },
                { content: '小样用了三瓶了觉得挺香的', likes: 12 },
              ],
            },
          ],
        },
      })
    );
    fs.writeFileSync(
      path.join(cacheDir, 'xhs_keyword_cache.json'),
      JSON.stringify({
        抗老面霜: {
          keyword: '抗老面霜',
          items: [
            {
              noteId: stubNoteId,
              title: '空壳抗老面霜排行榜',
              likes: 500,
              collected: 0,
              comments: 0,
            },
          ],
        },
      })
    );
    setExternalXhsCacheDir(cacheDir);

    srv.db.llmConfig = {
      enabled: true,
      baseUrl: mockLlm.url,
      apiKey: 'mock-key',
      model: 'mock-model',
    };
    srv.db.integrationConfig = {
      ...(srv.db.integrationConfig || {}),
      justOneApiToken: 'fake-tok',
      justOneBatchEnabled: false,
    };

    const creator = srv.db.creators.find((c) => !c.isSystem) || srv.db.creators[0];
    creator.niche = '护肤/成分党';
    creator.benchmarkAccounts = [
      { id: 'bm1', nickname: '钟国仁', rawInput: 'bm-uid-1', xhsUserId: 'bm-uid-1' },
    ];
    creator.monitorKeywords = ['抗老面霜'];
    srv.db.xhsAccountCache = {
      ...(srv.db.xhsAccountCache || {}),
      [creator.id]: {
        creatorId: creator.id,
        archivedNotes: [
          {
            noteId: 'own-hist-1',
            title: '混油秋冬精简面霜避坑实录',
            fullDesc: '混油皮秋冬只留一瓶清爽面霜就够，重点先看封闭性和香精位置。',
            likes: 860,
            collected: 540,
            comments: 42,
            topComments: [{ content: '终于有人把混油秋冬讲明白了', likes: 16 }],
          },
        ],
      },
    };
    srv.db.externalViralPool.push({
      id: 'vp-rich-1',
      orgId: creator.orgId || 'org-individual',
      creatorId: creator.id,
      sourceKind: 'benchmark_account',
      sourceQuery: '钟国仁',
      xhsNoteId: richNoteId,
      title: '毒舌锐评珀莱雅能量面霜',
      metrics: { likes: 734, collected: 448, comments: 80 },
      fetchedAt: '2026-12-23 10:00',
    });

    // Cross-org RBAC 403 check
    const otherAdmin = {
      id: 'adm-other-org',
      username: 'other_org_op',
      displayName: '异机构运营',
      role: 'operator',
      allowedOrgIds: ['org-totally-different'],
      canOperateWorkspace: true,
      passwordHash: srv.superAdmin.passwordHash,
      createdAt: '2026-12-23 10:00',
    };
    srv.db.adminUsers.push(otherAdmin);
    const otherToken = signAdminToken(otherAdmin);
    const rbacRes = await srv.req(
      '/api/admin/topics/borrow-note',
      {
        method: 'POST',
        body: JSON.stringify({ creatorId: creator.id, noteId: richNoteId }),
      },
      otherToken
    );
    assert.equal(rbacRes.status, 403);

    // 1) Rich cached note -> 0 JustOne calls, default count = 1, rich borrowedEvidence
    let justOneCalls = 0;
    setXhsDataProvider(async ({ apiPath }) => {
      if (String(apiPath || '').includes('get-note-detail')) {
        justOneCalls += 1;
        return {
          note: {
            note_id: stubNoteId,
            title: '空壳抗老面霜排行榜',
            desc: '这是单篇按需补抓回来的完整正文内容，对比了三款面霜的质地和肤质适配建议。',
            type: 'normal',
            interact_info: { liked_count: 500, collected_count: 240, comment_count: 35 },
          },
        };
      }
      return { comments: [{ content: '干皮秋冬选哪一款最保湿？', like_count: 14 }] };
    });

    const borrowRich = await srv.req('/api/admin/topics/borrow-note', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, noteId: richNoteId }),
    });
    assert.equal(borrowRich.status, 200);
    assert.equal(borrowRich.json.ok, true);
    assert.equal(borrowRich.json.borrowMode, 'dual_borrow');
    assert.equal(borrowRich.json.quotaDegradedToOne, false);
    assert.equal(borrowRich.json.contentCompleteness, 'full');
    assert.equal(borrowRich.json.fromCache, true);
    assert.equal(borrowRich.json.fetchedViaJustOne, false);
    assert.equal(justOneCalls, 0);
    assert.equal(borrowRich.json.created.length, 2);

    const [alignedTopic, optTopic] = borrowRich.json.created;
    assert.ok(borrowRich.json.borrowPairId);
    assert.equal(alignedTopic.borrowPairId, optTopic.borrowPairId);
    assert.equal(alignedTopic.borrowRole, 'aligned');
    assert.equal(alignedTopic.angleType, '原篇同题版');
    assert.equal(optTopic.borrowRole, 'ai_optimized');
    assert.equal(optTopic.angleType, 'AI 综合最优');
    assert.ok(optTopic.borrowedEvidence?.aiUpgradeNote?.includes('混油'));
    assert.deepEqual(optTopic.borrowedEvidence?.ownHistoryNotesUsed, ['混油秋冬精简面霜避坑实录']);
    const dualPromptCall = mockLlm.captured.find((c) =>
      String(c.messages?.[0]?.content || '').includes('正好 2 条分工鲜明的双轨选题')
    );
    assert.ok(dualPromptCall, 'must call LLM with dual-track system prompt');
    const dualUserText = dualPromptCall.messages.slice(1).map((m) => m.content).join('\n');
    assert.ok(dualUserText.includes('混油秋冬精简面霜避坑实录'), 'must feed high-engagement creator history note');
    assert.ok(dualUserText.includes('赞860/藏540'), 'must include history note metrics');

    const createdTopic = optTopic;
    assert.ok(createdTopic.borrowedEvidence?.originCorePoint);
    assert.ok(createdTopic.borrowedEvidence?.commentPainPoint.includes('混油'));
    assert.ok(createdTopic.sourceEvidence?.quotes?.some((q) => q.includes('混油皮')));
    assert.ok(!createdTopic.sourceEvidence?.quotes?.some((q) => q === '蹲一个'));
    assert.equal(createdTopic.referenceNoteSnapshot?.contentCompleteness, 'full');
    assert.equal(createdTopic.referenceLinks?.length, 1);

    // 2) Title-only stub -> triggers single on-demand JustOneAPI detail fetch
    const borrowStub = await srv.req('/api/admin/topics/borrow-note', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, noteId: stubNoteId }),
    });
    assert.equal(borrowStub.status, 200);
    assert.equal(borrowStub.json.fetchedViaJustOne, true);
    assert.equal(borrowStub.json.contentCompleteness, 'full');
    assert.equal(borrowStub.json.created.length, 2);
    assert.equal(justOneCalls, 1);

    // 2b) Quota degraded to 1 -> generates only ai_optimized
    const todayIso = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const existingCountForCreator = srv.db.contentTopics.filter(
      (t) => t.creatorId === creator.id && !t.isAd && t.topicDateStr === todayIso
    ).length;
    for (let k = existingCountForCreator; k < 9; k += 1) {
      srv.db.contentTopics.push({
        id: `tp-quota-fill-${k}`,
        orgId: creator.orgId || 'org-individual',
        creatorId: creator.id,
        status: 'candidate',
        isAd: false,
        title: `配额占位${k}`,
        topicDateStr: todayIso,
      });
    }
    const borrowDegraded = await srv.req('/api/admin/topics/borrow-note', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, noteId: richNoteId }),
    });
    assert.equal(borrowDegraded.status, 200);
    assert.equal(borrowDegraded.json.quotaDegradedToOne, true);
    assert.equal(borrowDegraded.json.created.length, 1);
    assert.equal(borrowDegraded.json.created[0].borrowRole, 'ai_optimized');
    // Remove quota fillers before step 3 (ai-comprehensive)
    srv.db.contentTopics = srv.db.contentTopics.filter((t) => !String(t.id).startsWith('tp-quota-fill-'));

    // 3) ai-comprehensive feeds fullDesc digest & denoised comments (NOT title-only!)
    const compRes = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, count: 1 }),
    });
    assert.equal(compRes.status, 200);
    const compCall = mockLlm.captured.find((c) =>
      (c.messages?.[1]?.content || '').includes('对标博主近30天深度素材') ||
      (c.messages?.[2]?.content || '').includes('对标博主近30天深度素材')
    );
    assert.ok(compCall, 'ai-comprehensive must invoke LLM');
    const compUserText = compCall.messages.slice(1).map((m) => m.content).join('\n');
    assert.ok(compUserText.includes('玻色因和胜肽'), 'must feed fullDesc body digest');
    assert.ok(compUserText.includes('混油皮夏天开空调能用吗'), 'must feed denoised comment');
    assert.ok(compUserText.includes('藏赞比0.61'), 'must feed collect-to-like signal');

    // 4) Full continuity: adopt (Stage 1 Goal Card) -> planPostFromTopic -> generateStyleCandidatesForPost
    const adoptRes = await srv.req(`/api/admin/topics/${createdTopic.id}/adopt`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post' }),
    });
    assert.equal(adoptRes.status, 200);
    const adoptedTopic = srv.db.contentTopics.find((t) => t.id === createdTopic.id);
    assert.ok(adoptedTopic?.noteGoalCard?.outlinePoints?.length >= 2);

    const planned = await planPostFromTopic({
      db: srv.db,
      topic: adoptedTopic,
      creator,
      org: srv.db.organizations[0],
      payload: {
        needTask: true,
        contentFormat: 'image_post',
        contentPlan: {
          angle: adoptedTopic.noteGoalCard.angle,
          outlinePoints: adoptedTopic.noteGoalCard.outlinePoints,
        },
        taskInstruction: '拍 1 张手背乳化质感图，说一下混油皮涂完闷不闷。',
      },
    });
    assert.ok(planned.post.borrowedEvidence?.commentPainPoint);
    const mpSafePost = sanitizeXhsPostForMp(planned.post);
    assert.equal('borrowedEvidence' in mpSafePost, false);

    mockLlm.captured.length = 0;
    const cands = await generateStyleCandidatesForPost({
      post: planned.post,
      topic: adoptedTopic,
      task: planned.task,
      creator,
      org: srv.db.organizations[0],
      db: srv.db,
      llmConfig: srv.db.llmConfig,
      useLlm: true,
    });
    assert.ok(cands.length >= 1);
    const harnessCall = mockLlm.captured.find((c) =>
      (c.messages?.[0]?.content || '').includes('小红书工业化笔记主笔')
    );
    assert.ok(harnessCall, 'industrial candidate harness must call LLM');
    const harnessUserText = harnessCall.messages.slice(1).map((m) => m.content).join('\n');
    assert.ok(harnessUserText.includes('【核心要覆盖的事实要点】'), 'must inject goal card outlinePoints');
    assert.ok(harnessUserText.includes('【深度借题依据'), 'must inject borrowedEvidence');
    assert.ok(harnessUserText.includes('混油皮夏天开空调能用吗'), 'must inject reader pain quotes');
  } finally {
    resetXhsDataProvider();
    resetExternalXhsCacheDir();
    await mockLlm.close();
    await srv.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('v5.4.0 Round 2 P0 guards: compound forbidden words, safety negation & SLS/top5 rules, quant dedup, body dedup, spam tag drop, 4-slot plan & title_only wipe', async () => {
  // 1) Compound forbidden words dedup & natural expressions
  const fwRes = applyForbiddenWordReplacements('敏感泛红期禁用高浓度猛药，不然越用越烂脸，别变成泛红和烂脸。敏感肌过敏风险排查，偶尔泛红起皮怎么选？');
  assert.ok(fwRes.text.includes('敏感易红期'), fwRes.text);
  assert.ok(fwRes.text.includes('高浓度猛料'), fwRes.text);
  assert.ok(!fwRes.text.includes('高浓度高浓度'), fwRes.text);
  assert.ok(!fwRes.text.includes('敏感红红敏敏期'), fwRes.text);
  assert.ok(!fwRes.text.includes('敏敏肌敏敏'), fwRes.text);
  assert.ok(fwRes.text.includes('越用越翻车'), fwRes.text);
  assert.ok(fwRes.text.includes('易敏皮不耐受风险'), fwRes.text);
  assert.ok(fwRes.text.includes('偶尔发红起皮'), fwRes.text);
  assert.ok(fwRes.text.includes('红红敏敏'), 'keeps standalone 泛红→红红敏敏');
  assert.ok(fwRes.text.includes('皮肤翻车'), 'replaces standalone 烂脸→皮肤翻车');
  assert.ok(!fwRes.text.includes('炸脸'), 'never emits awkward 炸脸');
  const fwStim = applyForbiddenWordReplacements('容易刺激泛红脱屑');
  assert.equal(fwStim.text, '容易刺激发红脱屑');
  assert.ok(!fwStim.text.includes('红红敏敏'));

  // 2) Negation exemption & skincare science rules
  assert.equal(checkDomainSafetyViolations('敏感期不要拿热毛巾热敷脸，封包底下也别叠高浓度酸', { domain: 'skincare' }).length, 0);
  assert.ok(checkDomainSafetyViolations('敏感泛红先用热毛巾热敷打开毛孔', { domain: 'skincare' }).length >= 1);
  const slsHits = checkDomainSafetyViolations('脂皮粉底液避开月桂醇硫酸酯钠（SLS），先看成分表前五位有没有香精', { domain: 'skincare' });
  assert.ok(slsHits.some((v) => v.ruleId === 'skin_no_sls_in_leaveon'), 'must flag SLS in foundation');
  assert.ok(slsHits.some((v) => v.ruleId === 'skin_no_fragrance_top5'), 'must flag top-5 fragrance myth');
  assert.equal(
    checkDomainSafetyViolations('这款洁面含月桂醇硫酸酯钠清洁力强', { domain: 'skincare' }).some((v) => v.ruleId === 'skin_no_sls_in_leaveon'),
    false
  );

  // 3) Quantitative param stopword trimming & dedup
  const qp = extractQuantitativeParams('丰润霜含约35%油脂只适合极干皮，湿敷3分钟');
  assert.ok(!qp.some((x) => x.includes('只适合')), `must trim stopword: ${JSON.stringify(qp)}`);
  assert.equal(qp.filter((x) => x.includes('35%')).length, 1, `must deduplicate 35%: ${JSON.stringify(qp)}`);

  // 4) Duplicate body paste dedup, image-dependent weak text & spam tag drop
  const dupBody = '第一次给大家分享脂皮避雷粉底液，避开刺激成分。\n\n第一次给大家分享脂皮避雷粉底液，避开刺激成分。';
  assert.equal(deduplicateBodyText(dupBody).split('\n').length, 1);
  assert.equal(
    isImageDependentWeakText({
      fullDesc: '避雷这几款粉底液，脂皮注意。',
      topComments: [{ content: '上图都是不建议买的吗老师', likes: 5 }],
    }),
    true
  );
  const cleanTags = extractTagsFromText('#脂溢性皮炎面部第一次给大家分享脂皮避雷的粉底液， #脂溢性皮炎 #粉底液避雷');
  assert.deepEqual(cleanTags, ['脂溢性皮炎', '粉底液避雷']);

  // 5) Clause boundary comment truncation & allergy priority over praise
  const sig = extractCommentSignals([
    { content: '珀莱雅我最喜欢这款 已经用了好多瓶小样了', likes: 10 },
    { content: '每次一用能量面霜没几天脸就会有点过敏，所以下一瓶还得换', likes: 0 },
    { content: '修丽可和珀莱雅30岁更推荐哪个呀？', likes: 1 },
  ]);
  assert.ok(sig.topValidQuotes[0].includes('过敏'), `allergy objection must rank first: ${JSON.stringify(sig.topValidQuotes)}`);
  assert.ok(sig.topValidQuotes.some((q) => q.includes('修丽可')), 'comparison question must be preserved');

  // 6) Circuit breaker semantic quant match (35% satisfied even without exact phrase)
  const cb = runStage6CircuitBreaker({
    draft: { title: '面霜选购', body: '丰润版油脂占比大概 35%，只建议极干皮冬天考虑。', tags: ['#面霜', '#干皮', '#护肤', '#避坑'] },
    geneCard: { hashtagCount: 4, bannedPhrases: [] },
    factPack: { domain: 'skincare', quantitativeParams: ['35%油脂'] },
    productionSpec: { bodyMode: 'full', hashtagCount: 4, domain: 'skincare' },
  });
  assert.equal(cb.missingParams.length, 0);

  // 7) 4-slot candidate plan preserved for borrowed topic & title_only wiped in ai-comprehensive
  const srv = await startTempServer();
  const mockLlm = await startMockLlmServer((body) => {
    const sys = body.messages?.[0]?.content || '';
    if (sys.includes('必须严格按照给定的来源参考权重')) {
      return {
        topics: [
          {
            title: '油痘肌极简护肤法则',
            whyThisWorks: '关键词热度高',
            suggestedTitleHook: '极简护肤怎么精简',
            summary: '方向参考',
            angleType: '趋势参考',
            inspirationSources: ['关键词热点'],
            refTitle: '1032法则空壳笔记',
            refNoteId: '6a8888888888888888888888',
            borrowedEvidence: {
              originCorePoint: '瞎猜的数字',
              borrowedStructure: '瞎猜的结构',
              commentPainPoint: '瞎猜的评论痛点',
              adaptationDiff: '待补正文后细化',
            },
          },
        ],
      };
    }
    return { topics: [] };
  });
  try {
    const creator = srv.db.creators.find((c) => !c.isSystem) || srv.db.creators[0];
    const org = srv.db.organizations[0];
    const borrowedTopic = {
      id: 'tp-borrow-4slot',
      orgId: org.id,
      creatorId: creator.id,
      status: 'selected',
      title: '测试4槽位借题',
      summary: '摘要',
      referenceNoteId: 'ref-4slot',
      referenceNoteSnapshot: {
        noteId: 'ref-4slot',
        title: '原篇标题',
        type: 'normal',
        styleBreakdown: { titleFormula: '反差钩子' },
      },
      borrowedEvidence: {
        originCorePoint: '核心观点',
        borrowedStructure: '结构',
        commentPainPoint: '评论痛点',
        adaptationDiff: '差异',
      },
    };
    srv.db.contentTopics.push(borrowedTopic);
    const planned4 = await planPostFromTopic({
      db: srv.db,
      topic: borrowedTopic,
      creator,
      org,
      payload: {
        needTask: true,
        contentFormat: 'image_post',
        contentPlan: { angle: '切口', outlinePoints: ['要点1'] },
        taskInstruction: '拍1张手背图',
      },
    });
    const kinds = (planned4.post.contentPlan.styleCandidatesPlan || []).map((p) => p.kind);
    assert.ok(kinds.includes('ai_fusion'), `expected ai_fusion slot in ${JSON.stringify(kinds)}`);
    assert.ok(kinds.includes('reference_note_style'), `expected reference_note_style slot in ${JSON.stringify(kinds)}`);

    // title_only wipe in ai-comprehensive
    srv.db.llmConfig = { enabled: true, baseUrl: mockLlm.url, apiKey: 'mock-key', model: 'mock-model' };
    creator.monitorKeywords = ['油痘肌'];
    srv.db.xhsKeywordCache = {
      油痘肌: {
        keyword: '油痘肌',
        items: [{ xhsNoteId: '6a8888888888888888888888', noteId: '6a8888888888888888888888', title: '1032法则空壳笔记', metrics: { likes: 2000, collected: 0, comments: 0 } }],
      },
    };
    const compRes = await srv.req('/api/admin/topics/ai-comprehensive', {
      method: 'POST',
      body: JSON.stringify({ creatorId: creator.id, count: 1 }),
    });
    assert.equal(compRes.status, 200);
    const createdTitleOnly = compRes.json.created[0];
    assert.equal(createdTitleOnly.borrowedEvidence.commentPainPoint, '');
    assert.equal(createdTitleOnly.borrowedEvidence.borrowedStructure, '仅基于标题方向参考（待补抓正文）');
    assert.equal(createdTitleOnly.borrowedEvidence.contentCompleteness, 'title_only');
  } finally {
    await mockLlm.close();
    await srv.close();
  }
});
