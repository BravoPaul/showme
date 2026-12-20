import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanXhsCommentText,
  findLocalCorpusForCreator,
  getLocalBenchmarkTopNotes,
  getLocalCreatorNotesWithTopComments,
  searchLocalCorpusByKeyword,
} from '../server/services/localCorpusService.mjs';
import {
  fetchAndDiagnoseXhsAccount,
  fetchBenchmarkAccountTopNotes,
  fetchCreatorNotesWithTopComments,
  searchHotNotesByKeyword,
} from '../server/services/justOneXhsService.mjs';
import { generateInternalReviewTopics, syncExternalViralPool } from '../server/services/topicEngine.mjs';

test('v3.1.1 localCorpusService resolves 猫聪明（护肤版） & 炸毛贵妃 and cleans XHS markup', () => {
  assert.equal(
    cleanXhsCommentText('老师救命[哭惹R] #脸颊老泛红[搜索高亮]# 额头闭口'),
    '老师救命 脸颊老泛红 额头闭口'
  );

  for (const probe of [
    { name: '猫聪明（护肤版）' },
    { xhsHandle: '@猫聪明_护肤版' },
    { xhsAccountId: '49261844832' },
    { xhsUserId: '6a4d29110000000010001007' },
  ]) {
    const c = findLocalCorpusForCreator(probe);
    assert.ok(c, `expected match for ${JSON.stringify(probe)}`);
    assert.equal(c.profile.redId, '49261844832');
  }

  for (const probe of [
    { name: '炸毛贵妃' },
    { xhsHandle: '@炸毛贵妃' },
    { xhsAccountId: '1099173775' },
    { xhsUserId: '5fb93ec6000000000100b6b2' },
  ]) {
    const c = findLocalCorpusForCreator(probe);
    assert.ok(c, `expected match for ${JSON.stringify(probe)}`);
    assert.equal(c.profile.redId, '1099173775');
  }

  const localBench = getLocalBenchmarkTopNotes({ nickname: '在野的护肤日历', rawInput: '26298171083' }, 5);
  assert.ok(localBench && localBench.items.length === 5);
  assert.equal(localBench.source, 'local_knowledge_corpus');

  const kwHit = searchLocalCorpusByKeyword('闭口', 5);
  assert.ok(kwHit.items.length >= 2);
});

test('v3.1.1 zero JustOneAPI network calls for pre-crawled creators, benchmarks & keywords', async () => {
  const origFetch = globalThis.fetch;
  const externalCalls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('justoneapi')) {
      externalCalls.push(u);
      throw new Error(`Unexpected JustOneAPI call: ${u}`);
    }
    return origFetch(url, opts);
  };

  try {
    const prevEnvToken = process.env.JUSTONEAPI_TOKEN;
    delete process.env.JUSTONEAPI_TOKEN;

    const maoCreator = {
      id: 'c-test-mao',
      orgId: 'org-test-mcn',
      name: '猫聪明（护肤版）',
      xhsHandle: '@猫聪明（护肤版）',
      xhsAccountId: '49261844832',
      niche: '混油痘肌与脂溢性皮炎修护',
      monitorKeywords: ['闭口', '刷酸'],
      benchmarkAccounts: [{ id: 'b1', nickname: '在野的护肤日历', rawInput: '26298171083' }],
    };

    const diagMao = await fetchAndDiagnoseXhsAccount({
      rawInput: '49261844832',
      creator: maoCreator,
      integrationConfig: {},
      llmConfig: { enabled: false },
    });
    assert.equal(diagMao.status, 'completed');
    assert.equal(diagMao.source, 'local_knowledge_corpus');
    assert.equal(diagMao.profileSnapshot.nickname, '猫聪明（护肤版）');
    assert.ok(diagMao.recentNotesSample.length >= 10);

    const zhaNotes = await fetchCreatorNotesWithTopComments({
      creator: { name: '炸毛贵妃', xhsAccountId: '1099173775' },
      integrationConfig: {},
      topCommentNotes: 3,
    });
    assert.equal(zhaNotes.ok, true);
    assert.equal(zhaNotes.source, 'local_knowledge_corpus');
    assert.ok(zhaNotes.notes.slice(0, 3).some((n) => (n.topComments || []).length > 0));

    const db = {
      contentTopics: [],
      externalViralPool: [],
      xhsPosts: [],
      integrationConfig: {},
      llmConfig: { enabled: false },
    };

    const intTopics = await generateInternalReviewTopics({
      creator: maoCreator,
      org: { id: 'org-test-mcn', industry: 'MCN' },
      db,
      syncFromApi: true,
      maxCommentNotes: 3,
    });
    assert.equal(intTopics.source, 'local_knowledge_corpus');
    assert.ok(intTopics.created.length >= 1);
    assert.ok(
      intTopics.created.some((t) => (t.sourceEvidence?.quotes || []).length > 0),
      'expected at least one topic grounded in real local fan quotes'
    );

    const bmRes = await fetchBenchmarkAccountTopNotes({
      benchmarkAccount: { nickname: '在野的护肤日历', rawInput: '26298171083' },
      integrationConfig: {},
      limit: 5,
    });
    assert.equal(bmRes.source, 'local_knowledge_corpus');
    assert.ok(bmRes.items.length === 5);

    const kwRes = await searchHotNotesByKeyword({
      keyword: '刷酸',
      integrationConfig: {},
      limit: 6,
    });
    assert.equal(kwRes.source, 'local_knowledge_corpus');
    assert.ok(kwRes.items.length >= 2);

    const syncRes = await syncExternalViralPool({
      creator: maoCreator,
      org: { id: 'org-test-mcn' },
      db,
      forceRefresh: true,
    });
    assert.ok(syncRes.localCorpusHits >= 3);
    assert.ok(syncRes.addedCount > 0);
    assert.equal(externalCalls.length, 0);

    if (prevEnvToken !== undefined) process.env.JUSTONEAPI_TOKEN = prevEnvToken;
  } finally {
    globalThis.fetch = origFetch;
  }
});
