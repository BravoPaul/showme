import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  setXhsDataProvider,
  resetXhsDataProvider,
  setShortUrlResolver,
  resetShortUrlResolver,
} from '../server/services/justOneXhsService.mjs';
import {
  applyForbiddenWordReplacements,
} from '../server/services/xhsForbiddenWordsService.mjs';
import {
  generateStyleCandidatesForPost,
  rewritePostSectionWithAi,
} from '../server/microTaskEngine.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v400-'));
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

test('v4.0 F1-1: graded replacement, compound protection, #tag & ad brief exemptions, dictionary CRUD & replace API', async () => {
  const srv = await startTempServer();
  try {
    const sample =
      '换季泛红太烦了，别乱吃药或用猛药，这家药妆能消炎并根治，100%有效！想了解加微信，推荐片仔癀药业 #泛红敏感肌';
    const res = applyForbiddenWordReplacements(sample, {
      db: srv.db,
      adBrief: {
        brandName: '片仔癀',
        productName: '片仔癀药业',
        mustIncludeKeywords: ['片仔癀药业'],
      },
    });

    assert.ok(res.text.includes('红红敏敏'), `expected 泛红→红红敏敏, got: ${res.text}`);
    assert.ok(res.text.includes('吃💊'), `expected 药→💊, got: ${res.text}`);
    assert.ok(res.text.includes('高浓度猛料'), `expected 猛药→高浓度猛料, got: ${res.text}`);
    assert.ok(!res.text.includes('猛💊'), `must not mangle 猛药 into 猛💊: ${res.text}`);
    assert.ok(res.text.includes('偏精简温和的护肤品'), `expected 药妆 compound replacement: ${res.text}`);
    assert.ok(!res.text.includes('💊妆'), `must not mangle 药妆 into 💊妆: ${res.text}`);
    assert.ok(res.text.includes('灭火🧯'), `expected 消炎→灭火🧯, got: ${res.text}`);
    assert.ok(res.text.includes('慢慢改善'), `expected 根治→慢慢改善, got: ${res.text}`);
    assert.ok(res.text.includes('亲测挺稳'), `expected 100%有效→亲测挺稳, got: ${res.text}`);
    assert.ok(res.text.includes('关注我交流'), `expected 加微信→关注我交流, got: ${res.text}`);
    // Exemptions strictly preserved
    assert.ok(res.text.includes('片仔癀药业'), `ad mustIncludeKeywords must be exempt: ${res.text}`);
    assert.ok(res.text.includes('#泛红敏感肌'), `#hashtag must be exempt: ${res.text}`);
    assert.ok(res.replacedCount >= 8, `expected >= 8 replacements, got ${res.replacedCount}`);

    // Dictionary CRUD API
    const getInit = await srv.req('/api/settings/forbidden-words');
    assert.equal(getInit.status, 200);
    assert.equal(getInit.json.ok, true);
    assert.ok(getInit.json.rules.length >= 85);

    const putRes = await srv.req('/api/settings/forbidden-words', {
      method: 'PUT',
      body: JSON.stringify({
        customRules: [
          {
            id: 'fw_c_test1',
            category: 'skincare_symptom',
            word: '烂皮危机',
            replacement: '小闹脾气',
            enabled: true,
          },
        ],
        overrides: {
          fw_sym_06: { replacement: '脸蛋红扑扑' },
        },
        disabledIds: ['fw_ext_21'],
      }),
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.customCount, 1);
    assert.equal(putRes.json.disabledCount, 1);

    const replaceApi = await srv.req('/api/admin/xhs-posts/replace-forbidden', {
      method: 'POST',
      body: JSON.stringify({
        title: '泛红烂皮危机怎么办',
        body: '真的绝绝子，还要记得加微信 #泛红',
        tags: ['#泛红'],
      }),
    });
    assert.equal(replaceApi.status, 200);
    assert.equal(replaceApi.json.ok, true);
    assert.ok(replaceApi.json.title.includes('脸蛋红扑扑'));
    assert.ok(replaceApi.json.title.includes('小闹脾气'));
    assert.ok(replaceApi.json.body.includes('绝绝子'), 'disabled rule should not replace');
    assert.ok(replaceApi.json.body.includes('关注我交流'));
    assert.ok(replaceApi.json.body.includes('#泛红'));

    const resetRes = await srv.req('/api/settings/forbidden-words/reset', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json.customCount, 0);
    assert.equal(resetRes.json.disabledCount, 0);
  } finally {
    await srv.close();
  }
});

test('v4.0 F1-2: auto-replacement wired into generateStyleCandidatesForPost and rewritePostSectionWithAi', async () => {
  const srv = await startTempServer();
  try {
    const creator = srv.db.creators.find((c) => !c.isSystem) || srv.db.creators[0];
    const org = srv.db.organizations.find((o) => o.id === creator.orgId) || null;
    // Disable LLM so deterministic path runs fast and predictably
    srv.db.llmConfig = { ...(srv.db.llmConfig || {}), enabled: false };

    const post = {
      id: 'post-v400-auto-1',
      creatorId: creator.id,
      dateStr: '2026-12-22',
      title: '换季泛红急救',
      body: '这瓶药能消炎根治，100%有效！加微信领资料 #泛红急救',
      tags: ['#泛红急救'],
      imageUrls: [],
      contentFormat: 'image_post',
      publishStatus: 'pending_confirm',
      updatedAt: '2026-12-22 10:00',
    };
    const task = {
      id: 'task-v400-auto-1',
      creatorId: creator.id,
      status: 'approved',
      submission: {
        inputText: '换季泛红很烦，之前乱用药更糟，想找能消炎还不刺激的办法，绝对100%有效',
        imageUrls: [],
      },
    };
    srv.db.xhsPosts.unshift(post);

    const candidates = await generateStyleCandidatesForPost({
      post,
      task,
      creator,
      org,
      db: srv.db,
      llmConfig: srv.db.llmConfig,
      useLlm: false,
    });
    assert.ok(candidates.length >= 1);
    for (const c of candidates) {
      assert.ok(!c.body.includes('消炎'), `candidate body should replace 消炎: ${c.body}`);
      assert.ok(!c.body.includes('100%有效'), `candidate body should replace 100%有效: ${c.body}`);
    }
    assert.ok(Array.isArray(post.complianceReplacements));
    assert.ok(
      post.complianceReplacements.some((h) => h.word === '消炎' || h.word === '泛红' || h.word === '100%有效'),
      `expected complianceReplacements recorded, got: ${JSON.stringify(post.complianceReplacements)}`
    );

    // Also verify rewritePostSectionWithAi auto-replaces forbidden words in fallback mode
    const rewritePost = {
      id: 'post-v400-rewrite-1',
      creatorId: creator.id,
      dateStr: '2026-12-22',
      title: '秋冬泛红怎么破',
      body: '早晚坚持用就能根治，还能加微信交流 #泛红护肤',
      tags: ['#泛红护肤'],
      imageUrls: [],
      contentFormat: 'image_post',
      publishStatus: 'pending_confirm',
      updatedAt: '2026-12-22 10:00',
    };
    const rewritten = await rewritePostSectionWithAi({
      post: rewritePost,
      creator,
      org,
      db: srv.db,
      instruction: '更像朋友聊天',
      targetSection: 'body',
    });
    assert.ok(!rewritten.post.body.includes('根治'), `rewritten body must replace 根治: ${rewritten.post.body}`);
    assert.ok(!rewritten.post.body.includes('加微信'), `rewritten body must replace 加微信: ${rewritten.post.body}`);
    assert.ok(rewritten.post.body.includes('#泛红护肤'), `hashtag must stay intact: ${rewritten.post.body}`);
    assert.ok(Array.isArray(rewritePost.complianceReplacements) && rewritePost.complianceReplacements.length > 0);
  } finally {
    await srv.close();
  }
});

test('v4.0 F2-1: single reference note parse (free 302 + global cache), 6-dim breakdown, fission index 0 primary & manual fallback', async () => {
  const srv = await startTempServer();
  let detailCalls = 0;
  let shortUrlHits = 0;
  const noteId = '651111111111111111111111';

  try {
    srv.db.llmConfig = { ...(srv.db.llmConfig || {}), enabled: false };
    setShortUrlResolver(async (url) => {
      shortUrlHits += 1;
      if (url.includes('xhslink.com/v400ref')) {
        return `https://www.xiaohongshu.com/explore/${noteId}`;
      }
      return '';
    });
    setXhsDataProvider(async ({ apiPath }) => {
      if (apiPath.includes('get-note-detail/v4')) {
        detailCalls += 1;
        return {
          note: {
            note_id: noteId,
            title: '3步搞定秋冬早八通勤不卡粉！',
            desc: '姐妹们谁懂啊！一到冬天上妆就起皮泛红。\n其实根本不用堆猛药，做好精简打底就稳了。\n你们早八会用什么急救？评论区聊聊！',
            type: 'normal',
            liked_count: 5820,
            collected_count: 2310,
            comments_count: 196,
            user: { user_id: 'u_ref_1', nickname: '测试护肤达人' },
          },
        };
      }
      return { comments: [] };
    });

    // 1st parse: free 302 + get-note-detail/v4
    const p1 = await srv.req('/api/admin/topics/reference-note/parse', {
      method: 'POST',
      body: JSON.stringify({ inputUrl: '快看这篇好物 http://xhslink.com/v400ref 复制打开小红书' }),
    });
    assert.equal(p1.status, 200);
    assert.equal(p1.json.ok, true);
    assert.equal(p1.json.fromCache, false);
    assert.equal(shortUrlHits, 1);
    assert.equal(detailCalls, 1);
    assert.equal(p1.json.note.noteId, noteId);
    const bd = p1.json.note.styleBreakdown;
    assert.ok(bd && bd.coreTopicAngle && bd.titleFormula && bd.openingHook && bd.paragraphRhythm && bd.toneAndEmoji && bd.endingCta);

    // 2nd parse: global cache hit, 0 extra detail calls
    const p2 = await srv.req('/api/admin/topics/reference-note/parse', {
      method: 'POST',
      body: JSON.stringify({ inputUrl: `https://www.xiaohongshu.com/explore/${noteId}` }),
    });
    assert.equal(p2.status, 200);
    assert.equal(p2.json.ok, true);
    assert.equal(p2.json.fromCache, true);
    assert.equal(detailCalls, 1, 'second parse must hit global cache with 0 API calls');

    // Fission 4 topics -> index 0 MUST be primary exact-topic adaptation
    const creator = srv.db.creators.find((c) => !c.isSystem) || srv.db.creators[0];
    const fis = await srv.req('/api/admin/topics/reference-note/fission', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: creator.id,
        noteId,
        count: 4,
        isAd: false,
      }),
    });
    assert.equal(fis.status, 200);
    assert.equal(fis.json.ok, true);
    assert.equal(fis.json.fromCache, true);
    assert.equal(detailCalls, 1);
    assert.equal(fis.json.created.length, 4);
    assert.equal(fis.json.created[0].isPrimaryReferenceTopic, true);
    assert.equal(fis.json.created[0].angleType, '原篇同题适配');
    assert.equal(fis.json.created[0].referenceNoteId, noteId);
    assert.ok(fis.json.created[0].referenceNoteSnapshot?.styleBreakdown?.titleFormula);
    assert.equal(fis.json.created[1].isPrimaryReferenceTopic, false);

    // Manual fallback when link cannot be parsed
    const failRes = await srv.req('/api/admin/topics/reference-note/parse', {
      method: 'POST',
      body: JSON.stringify({ inputUrl: 'https://example.com/not-xhs' }),
    });
    assert.equal(failRes.status, 200);
    assert.equal(failRes.json.ok, false);
    assert.equal(failRes.json.needManualFallback, true);

    const manualRes = await srv.req('/api/admin/topics/reference-note/parse', {
      method: 'POST',
      body: JSON.stringify({
        manualTitle: '油敏皮夏天精简护肤清单',
        manualBody: '只要 3 步就能把出油和泛红稳住，别再乱叠加猛药了。',
        manualType: 'video',
      }),
    });
    assert.equal(manualRes.status, 200);
    assert.equal(manualRes.json.ok, true);
    assert.equal(manualRes.json.note.isManual, true);
    assert.equal(manualRes.json.note.type, 'video');
    assert.ok(manualRes.json.note.styleBreakdown?.paragraphRhythm);
  } finally {
    resetShortUrlResolver();
    resetXhsDataProvider();
    await srv.close();
  }
});

test('v4.0 F2-2: style imitation dual mode (append_candidate preserves draft & format, standalone creates pending_confirm draft)', async () => {
  const srv = await startTempServer();
  const noteId = '652222222222222222222222';

  try {
    srv.db.llmConfig = { ...(srv.db.llmConfig || {}), enabled: false };
    const creator = srv.db.creators.find((c) => !c.isSystem) || srv.db.creators[0];

    // Seed global cache directly so test stays deterministic
    srv.db.xhsReferenceNoteCache[noteId] = {
      noteId,
      title: '干敏肌冬天别乱涂！实测这套精简流程',
      fullDesc: '姐妹们换季脸红别慌，用这一套温和打底就够了。\n省钱省心还不踩雷。\n你们冬天最爱哪一瓶？评论区聊聊',
      descSnippet: '姐妹们换季脸红别慌',
      type: 'normal',
      authorNickname: '原篇博主',
      likes: 4100,
      collected: 1600,
      comments: 120,
      sourceUrl: `https://www.xiaohongshu.com/explore/${noteId}`,
      fetchedAt: '2026-12-22 10:00',
    };

    const existingPost = {
      id: 'post-v400-append-1',
      creatorId: creator.id,
      dateStr: '2026-12-22',
      title: '原口播草稿标题',
      body: '原口播草稿正文内容',
      tags: ['#旧标签'],
      imageUrls: [],
      contentFormat: 'video_script',
      styleCandidates: [
        {
          id: 'cand-existing-1',
          styleId: 'self',
          kind: 'self_style',
          styleLabel: '本人风格',
          targetName: creator.name,
          knowledgeHit: false,
          sourceLabel: '本人',
          title: '已有候选标题',
          coverHeadline: '已有封面',
          body: '已有候选正文',
          tags: ['#旧标签'],
          imageUrls: [],
          generatedBy: 'rule_fallback',
          generatedAt: '2026-12-22 09:00',
        },
      ],
      selectedCandidateId: 'cand-existing-1',
      publishStatus: 'pending_confirm',
      updatedAt: '2026-12-22 09:00',
    };
    srv.db.xhsPosts.unshift(existingPost);

    // Mode 1: append_candidate preserves existing candidates and follows video_script format
    const appendRes = await srv.req('/api/admin/xhs-posts/reference-note/generate', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: creator.id,
        postId: existingPost.id,
        mode: 'append_candidate',
        noteId,
        extraNotes: '重点讲泛红急救别用猛药，绝不加微信',
      }),
    });
    assert.equal(appendRes.status, 200);
    assert.equal(appendRes.json.ok, true);
    assert.equal(appendRes.json.mode, 'append_candidate');
    const cand = appendRes.json.candidate;
    assert.equal(cand.kind, 'reference_note_style');
    assert.ok(cand.videoScript, 'append_candidate must follow existing video_script contentFormat');
    assert.ok(typeof cand.originalityScore === 'number' && cand.originalityScore >= 0 && cand.originalityScore <= 100);
    assert.ok(!cand.body.includes('泛红'), `should auto-replace 泛红: ${cand.body}`);
    assert.ok(!cand.body.includes('猛药'), `should auto-replace 猛药: ${cand.body}`);
    assert.ok(!cand.body.includes('加微信'), `should auto-replace 加微信: ${cand.body}`);
    assert.ok(Array.isArray(cand.complianceReplacements) && cand.complianceReplacements.length >= 2);
    // Original draft title/body & first candidate preserved
    assert.equal(appendRes.json.post.title, '原口播草稿标题');
    assert.equal(appendRes.json.post.styleCandidates.length, 2);
    assert.equal(appendRes.json.post.styleCandidates[0].id, 'cand-existing-1');

    // Mode 2: standalone (default matches normal -> image_post, then explicit override -> video_script)
    const standaloneImg = await srv.req('/api/admin/xhs-posts/reference-note/generate', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: creator.id,
        mode: 'standalone',
        noteId,
        extraNotes: '这支消炎效果绝绝子，100%有效',
      }),
    });
    assert.equal(standaloneImg.status, 200);
    assert.equal(standaloneImg.json.ok, true);
    assert.equal(standaloneImg.json.mode, 'standalone');
    assert.equal(standaloneImg.json.post.publishStatus, 'pending_confirm');
    assert.equal(standaloneImg.json.post.contentFormat, 'image_post');
    assert.ok(!standaloneImg.json.post.body.includes('消炎'));
    assert.ok(!standaloneImg.json.post.body.includes('100%有效'));

    const standaloneVid = await srv.req('/api/admin/xhs-posts/reference-note/generate', {
      method: 'POST',
      body: JSON.stringify({
        creatorId: creator.id,
        mode: 'standalone',
        contentFormat: 'video_script',
        noteId,
        extraNotes: '口播版本测试',
      }),
    });
    assert.equal(standaloneVid.status, 200);
    assert.equal(standaloneVid.json.ok, true);
    assert.equal(standaloneVid.json.post.contentFormat, 'video_script');
    assert.ok(standaloneVid.json.post.videoScript?.hook3s);
  } finally {
    await srv.close();
  }
});
