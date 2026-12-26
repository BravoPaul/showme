import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createAppServer } from '../server/index.mjs';
import {
  parseHermesBodyAndTags,
  syncExternalResults,
} from '../server/services/externalResultsSyncService.mjs';
import { signMpToken } from '../server/mpAuth.mjs';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function createFixtureDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-fx-hm-'));
  const fuxiDir = path.join(root, 'fuxi-outbox');
  const hermesDir = path.join(root, 'hermes-outbox');
  const dbPath = path.join(root, 'db.json');

  // Fuxi 2026-12-25 fixture
  writeJson(path.join(fuxiDir, '2026-12-25', 'topics-briefs.json'), {
    generatedAt: '2026-12-25T08:38:24.834Z',
    date: '2026-12-25',
    qaPassed: true,
    briefs: [
      {
        topic_id: 'FX-TEST-01',
        date: '2026-12-25',
        blogger_id: 'c-1',
        blogger_name: '林小满',
        mix_bucket: '爆款翻拍洗稿',
        search_core_query: '收毛孔去闭口',
        primary_sku_id: 'paulas_bha_2',
        primary_sku_name: '宝拉珍选 2%水杨酸焕采精华液',
        secondary_skus: ['博乐达超分子水杨酸面膜'],
        angle_stance: '湿敷火辣翻车争议切口',
        core_angle: '复刻低粉爆款',
        title_directions: ['标题方向1', '标题方向2'],
        ammo_pack: {
          benchmark_refs: [
            {
              ev_id: 'EV-1',
              title: '对标笔记1',
              note_url: 'https://www.xiaohongshu.com/explore/abc123',
              likes: 13106,
              slr: 0.704,
              why_ref: '低粉万赞',
            },
          ],
        },
      },
      {
        topic_id: 'FX-TEST-02',
        date: '2026-12-25',
        blogger_id: 'c-unmatched-99',
        blogger_name: '外部新博主',
        search_core_query: '修丽可搭配',
        primary_sku_name: '修丽可 CE精华',
        secondary_skus: [],
        angle_stance: '贵价叠涂',
        title_directions: ['修丽可别乱叠'],
        ammo_pack: { benchmark_refs: [] },
      },
    ],
  });

  // Hermes v1 (superseded) + v2 (active) + corrupt note fixture
  const imgBuf = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
  ]);
  const imgSha = sha256(imgBuf);

  function buildNoteBatch(versionTag, status, runTag, noteEntries) {
    const batchId = `2026-12-26/${versionTag}`;
    const batchDir = path.join(hermesDir, '2026-12-26', versionTag);
    const manifestNotes = [];
    for (const ne of noteEntries) {
      const noteDir = path.join(batchDir, 'notes', ne.noteId);
      const slidePath = path.join(noteDir, 'slides', '01.jpg');
      fs.mkdirSync(path.dirname(slidePath), { recursive: true });
      fs.writeFileSync(slidePath, imgBuf);

      const noteJsonObj = {
        schemaVersion: '1.0.0',
        batchId,
        publishDate: '2026-12-26',
        generatedDate: '2026-12-25',
        versionTag,
        runTag,
        noteId: ne.noteId,
        topicId: ne.topicId,
        blogger: { id: ne.bloggerId, code: ne.bloggerCode, name: ne.bloggerName },
        publish: {
          title: ne.title,
          altTitles: ['备选标题A'],
          bodyText: '第一段正文\n\n第二段正文\n\n#收毛孔去闭口[话题]# #闭口求助[话题]#',
          hashtags: ['收毛孔去闭口', '闭口求助'],
          pinnedComment: { archetype: 'cliffhanger', text: '置顶首评：急在线等' },
          faqReplies: [{ question: '敏肌能用吗？', reply: '先局部试敏' }],
          suggestedSlot: '2026-12-26 18:30',
          aiSkuCount: 0,
        },
        slides: [{ index: 1, path: 'slides/01.jpg', width: 1080, height: 1440, bytes: imgBuf.length, sha256: imgSha }],
        tracking: {
          variantRole: 'A',
          visualTemplate: 'tpl08_native_raw',
          coverVisualType: 'product_bottle',
          slideBand: 'micro_1_3',
          hookType: '求助钓鱼',
        },
        qa: { passed: true },
      };
      const noteJsonFull = path.join(noteDir, 'note.json');
      const noteRaw = Buffer.from(JSON.stringify(noteJsonObj, null, 2), 'utf8');
      fs.writeFileSync(noteJsonFull, noteRaw);
      const declaredSha = ne.corruptSha ? '0'.repeat(64) : sha256(noteRaw);

      manifestNotes.push({
        noteId: ne.noteId,
        topicId: ne.topicId,
        bloggerId: ne.bloggerId,
        bloggerCode: ne.bloggerCode,
        bloggerName: ne.bloggerName,
        title: ne.title,
        noteJsonPath: `notes/${ne.noteId}/note.json`,
        noteJsonSha256: declaredSha,
        slides: [
          {
            index: 1,
            path: `notes/${ne.noteId}/slides/01.jpg`,
            width: 1080,
            height: 1440,
            bytes: imgBuf.length,
            sha256: imgSha,
          },
        ],
      });
    }

    const manifestPath = path.posix.join('2026-12-26', versionTag, 'manifest.json');
    const contentSha256 = sha256(Buffer.from(JSON.stringify(manifestNotes)));
    writeJson(path.join(batchDir, 'manifest.json'), {
      schemaVersion: '1.0.0',
      batchId,
      publishDate: '2026-12-26',
      generatedDate: '2026-12-25',
      versionTag,
      runTag,
      contentSha256,
      notes: manifestNotes,
    });
    return {
      batchId,
      publishDate: '2026-12-26',
      generatedDate: '2026-12-25',
      versionTag,
      runTag,
      status,
      contentSha256,
      manifestPath,
    };
  }

  const b1 = buildNoteBatch('v1', 'superseded', 'mvp-v1', [
    {
      noteId: 'HM-V1-01',
      topicId: 'FX-TEST-01',
      bloggerId: 'c-1',
      bloggerCode: 'B01',
      bloggerName: '林小满',
      title: 'V1 历史笔记标题',
    },
  ]);
  const b2 = buildNoteBatch('v2', 'active', 'traffic-v2', [
    {
      noteId: 'HM-V2-01',
      topicId: 'FX-TEST-01',
      bloggerId: 'c-1',
      bloggerCode: 'B01',
      bloggerName: '林小满',
      title: 'V2 最新爆款笔记标题',
    },
    {
      noteId: 'HM-V2-BAD',
      topicId: 'FX-TEST-02',
      bloggerId: 'c-1',
      bloggerCode: 'B01',
      bloggerName: '林小满',
      title: 'SHA损坏应被拦截',
      corruptSha: true,
    },
  ]);

  writeJson(path.join(hermesDir, 'index.json'), {
    schemaVersion: '1.0.0',
    batches: [b2, b1],
  });

  return { root, fuxiDir, hermesDir, dbPath };
}

test('parseHermesBodyAndTags strips trailing hashtag lines without duplication', () => {
  const parsed = parseHermesBodyAndTags(
    '救命，湿敷辣红了\n\n注：白天防晒\n\n#收毛孔去闭口[话题]# #宝拉水杨酸[话题]#',
    ['收毛孔去闭口', '宝拉水杨酸']
  );
  assert.equal(parsed.body, '救命，湿敷辣红了\n\n注：白天防晒');
  assert.deepEqual(parsed.tags, ['#收毛孔去闭口', '#宝拉水杨酸']);
});

test('full Fuxi + Hermes redesign workflow: sync, ratings, dispatch/recall/delete tombstone, export, MP compatibility, Fuxi read-only APIs', async () => {
  const fx = createFixtureDirs();
  const prevFuxi = process.env.FUXI_OUTBOX_DIR;
  const prevHermes = process.env.HERMES_OUTBOX_DIR;
  process.env.FUXI_OUTBOX_DIR = fx.fuxiDir;
  process.env.HERMES_OUTBOX_DIR = fx.hermesDir;

  const app = createAppServer({ dbPath: fx.dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Login as super_admin (seed default admin / admin123 or check store)
    const db = app.store.getDb();
    const superUser = db.adminUsers.find((u) => u.role === 'super_admin');
    assert.ok(superUser, 'seed super_admin exists');

    const { signAdminToken } = await import('../server/adminAuth.mjs');
    const adminToken = signAdminToken(superUser);
    const adminHeaders = {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    };

    const apiJson = async (method, p, body, headers = adminHeaders) => {
      const resp = await fetch(`${baseUrl}${p}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await resp.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      return { status: resp.status, headers: resp.headers, data, text };
    };

    // 2. Run external sync via API (also validates SHA error isolation)
    const sync1 = await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(sync1.status, 200);
    assert.equal(sync1.data.ok, true);
    assert.equal(sync1.data.syncMeta.fuxi.topicsImported, 2);
    assert.equal(sync1.data.syncMeta.hermes.batchesScanned, 2);
    assert.equal(sync1.data.syncMeta.hermes.notesImported, 2); // v1 + v2 valid; corrupt skipped
    assert.equal(sync1.data.syncMeta.hermes.shaErrors.length, 1);
    assert.equal(sync1.data.syncMeta.hermes.shaErrors[0].noteId, 'HM-V2-BAD');

    const topic1Id = 'fuxi-FX-TEST-01';
    const v1PostId = 'hermes-2026-12-26-v1-HM-V1-01';
    const v2PostId = 'hermes-2026-12-26-v2-HM-V2-01';

    // 3. Static /hermes-media/ serving + traversal block
    const mediaOk = await fetch(
      `${baseUrl}/hermes-media/2026-12-26/v2/notes/HM-V2-01/slides/01.jpg`
    );
    assert.equal(mediaOk.status, 200);
    assert.equal(mediaOk.headers.get('content-type'), 'image/jpeg');
    const http = await import('node:http');
    const badStatus = await new Promise((resolve, reject) => {
      const req = http.get(
        { hostname: '127.0.0.1', port, path: '/hermes-media/%2e%2e/%2e%2e/package.json' },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on('error', reject);
    });
    assert.ok(badStatus === 400 || badStatus === 404, `expected 400/404, got ${badStatus}`);

    // 4. Rate topic (good -> P0), update rating (fail -> SKIP)
    const rTopic1 = await apiJson('POST', `/api/admin/topics/${topic1Id}/rate`, {
      grade: 'good',
      note: '切口很强',
    });
    assert.equal(rTopic1.status, 200);
    assert.equal(rTopic1.data.topic.humanRating.priorityCode, 'P0');

    const rTopic2 = await apiJson('POST', `/api/admin/topics/${topic1Id}/rate`, {
      grade: 'pass',
      note: '可备选',
    });
    assert.equal(rTopic2.status, 200);
    assert.equal(rTopic2.data.topic.humanRating.priorityCode, 'P1');

    // 5. Note rating requires reason
    const rNoteEmpty = await apiJson('POST', `/api/admin/xhs-posts/${v2PostId}/rate`, {
      grade: 'fail',
      reason: '   ',
    });
    assert.equal(rNoteEmpty.status, 400);

    const rNoteOk = await apiJson('POST', `/api/admin/xhs-posts/${v2PostId}/rate`, {
      grade: 'pass',
      reason: '钩子自然，配图清晰',
    });
    assert.equal(rNoteOk.status, 200);
    assert.equal(rNoteOk.data.post.humanRating.grade, 'pass');

    // 6. Recall before dispatch rejected
    const badRecall = await apiJson('POST', `/api/admin/xhs-posts/${v2PostId}/recall`, {});
    assert.equal(badRecall.status, 400);

    // 7. Re-sync idempotency preserves ratings
    const sync2 = await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(sync2.status, 200);
    const keptTopic = sync2.data.contentTopics.find((t) => t.id === topic1Id);
    assert.equal(keptTopic.humanRating.priorityCode, 'P1');
    const keptPost = sync2.data.xhsPosts.find((p) => p.id === v2PostId);
    assert.equal(keptPost.humanRating.reason, '钩子自然，配图清晰');

    // 8. Dispatch v2 note & verify MP zero-modification compatibility
    const disp = await apiJson('POST', `/api/admin/xhs-posts/${v2PostId}/dispatch`, {
      notifyWecom: false,
    });
    assert.equal(disp.status, 200);
    assert.equal(disp.data.post.publishStatus, 'ready');

    // Cannot delete dispatched note
    const badDel = await apiJson('DELETE', `/api/admin/xhs-posts/${v2PostId}`);
    assert.equal(badDel.status, 400);

    // Bind MP demo token to creator c-1
    const c1 = db.creators.find((c) => c.id === 'c-1');
    assert.ok(c1, 'seed creator c-1 exists');
    const mpOpenId = 'mp-demo-xiaoman';
    const mpToken = signMpToken(mpOpenId);
    const mpHeaders = {
      Authorization: `Bearer ${mpToken}`,
      'Content-Type': 'application/json',
    };

    const mpToday = await apiJson('GET', '/api/mp/xhs-posts/today', undefined, mpHeaders);
    assert.equal(mpToday.status, 200);
    assert.equal(mpToday.data.bound, true);
    assert.equal(mpToday.data.posts.length, 1);
    const mpPost = mpToday.data.posts[0];
    assert.equal(mpPost.id, v2PostId);
    assert.equal(mpPost.title, 'V2 最新爆款笔记标题');
    assert.ok(!mpPost.body.includes('#收毛孔去闭口'), 'body should not duplicate hashtags');
    assert.deepEqual(mpPost.tags, ['#收毛孔去闭口', '#闭口求助']);
    assert.equal(mpPost.commentFlywheel.pinnedComment, '置顶首评：急在线等');
    assert.equal(mpPost.commentFlywheel.quickReplies.length, 1);
    assert.equal(mpPost.humanRating, undefined, 'MP must not leak internal humanRating');
    assert.equal(mpPost.hermesMeta, undefined, 'MP must not leak internal hermesMeta');

    // Recall hides post immediately from MP
    const recall = await apiJson('POST', `/api/admin/xhs-posts/${v2PostId}/recall`, {});
    assert.equal(recall.status, 200);
    const mpAfterRecall = await apiJson('GET', '/api/mp/xhs-posts/today', undefined, mpHeaders);
    assert.equal(mpAfterRecall.data.posts.length, 0);

    // Re-dispatch & confirm-published does not trigger AI next post
    await apiJson('POST', `/api/admin/xhs-posts/${v2PostId}/dispatch`, { notifyWecom: false });
    const claim = await apiJson('POST', `/api/mp/xhs-posts/${v2PostId}/claim-publish`, {}, mpHeaders);
    assert.equal(claim.status, 200);
    const confirmPub = await apiJson(
      'POST',
      `/api/mp/xhs-posts/${v2PostId}/confirm-published`,
      { shareText: '看我发的新笔记 https://www.xiaohongshu.com/explore/67890abcdef' },
      mpHeaders
    );
    assert.equal(confirmPub.status, 200);
    assert.equal(confirmPub.data.nextPostQueued, false);
    assert.equal(confirmPub.data.nextPost, null);
    assert.equal(confirmPub.data.post.publishStatus, 'monitored_published');

    // Cannot recall or delete published note
    assert.equal((await apiJson('POST', `/api/admin/xhs-posts/${v2PostId}/recall`, {})).status, 400);
    assert.equal((await apiJson('DELETE', `/api/admin/xhs-posts/${v2PostId}`)).status, 400);

    // 9. Delete pending v1 note writes tombstone so re-sync skips it
    const delV1 = await apiJson('DELETE', `/api/admin/xhs-posts/${v1PostId}`);
    assert.equal(delV1.status, 200);
    const sync3 = syncExternalResults(db, {
      saveDb: () => app.store.save(),
      fuxiOutboxDir: fx.fuxiDir,
      hermesOutboxDir: fx.hermesDir,
    });
    assert.equal(sync3.syncMeta.hermes.skippedDeleted, 1);
    assert.ok(!db.xhsPosts.some((p) => p.id === v1PostId));

    // 10. Ratings export JSON + UTF-8 BOM CSV
    const expJson = await apiJson('GET', '/api/admin/ratings/export?type=all&format=json');
    assert.equal(expJson.status, 200);
    assert.equal(expJson.data.topics.length, 2);
    assert.equal(expJson.data.topics.find((t) => t.topic_id === 'FX-TEST-01').priority, 'P1');
    assert.equal(expJson.data.notes.length, 1);
    assert.equal(expJson.data.notes[0].note_id, 'HM-V2-01');

    const csvResp = await fetch(`${baseUrl}/api/admin/ratings/export?type=topics&format=csv`, {
      headers: adminHeaders,
    });
    assert.equal(csvResp.status, 200);
    const csvBytes = Buffer.from(await csvResp.arrayBuffer());
    assert.equal(csvBytes[0], 0xef, 'CSV wire bytes must start with UTF-8 BOM (EF)');
    assert.equal(csvBytes[1], 0xbb, 'CSV wire bytes must start with UTF-8 BOM (BB)');
    assert.equal(csvBytes[2], 0xbf, 'CSV wire bytes must start with UTF-8 BOM (BF)');
    const csvText = csvBytes.slice(3).toString('utf8');
    assert.ok(csvText.includes('FX-TEST-01'));
    assert.ok(csvText.includes('P1'));

    // 11. Fuxi read-only ShowMe pull APIs remain intact
    assert.equal((await apiJson('GET', '/api/auth/admin-me')).status, 200);
    const bs = await apiJson('GET', '/api/bootstrap');
    assert.equal(bs.status, 200);
    assert.ok(bs.data.externalSyncMeta);
    assert.equal((await apiJson('GET', `/api/admin/creators/${c1.id}/recent-notes?days=90`)).status, 200);
    const cc = await apiJson('GET', `/api/admin/creators/${c1.id}/context-cache`);
    assert.equal(cc.status, 200);
    assert.equal(cc.data.cached, false);
  } finally {
    await app.close();
    if (prevFuxi === undefined) delete process.env.FUXI_OUTBOX_DIR;
    else process.env.FUXI_OUTBOX_DIR = prevFuxi;
    if (prevHermes === undefined) delete process.env.HERMES_OUTBOX_DIR;
    else process.env.HERMES_OUTBOX_DIR = prevHermes;
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test('Fuxi QA gate, same-day rerun pruning, Hermes revoked batch & contentSha256 idempotency', () => {
  const fx = createFixtureDirs();
  try {
    // Replace v2 with a clean batch (no corrupt note) + add unsupported schemaVersion v3
    const imgBuf = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
      0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
    ]);
    const imgSha = sha256(imgBuf);

    const buildCleanBatch = (versionTag, status, notesSpec, schemaVersion = '1.0.0') => {
      const batchId = `2026-12-26/${versionTag}`;
      const batchDir = path.join(fx.hermesDir, '2026-12-26', versionTag);
      fs.rmSync(batchDir, { recursive: true, force: true });
      const manifestNotes = [];
      for (const n of notesSpec) {
        const noteDir = path.join(batchDir, 'notes', n.noteId);
        const slidePath = path.join(noteDir, 'slides', '01.jpg');
        fs.mkdirSync(path.dirname(slidePath), { recursive: true });
        fs.writeFileSync(slidePath, imgBuf);
        const noteRaw = Buffer.from(
          JSON.stringify(
            {
              schemaVersion,
              batchId,
              publishDate: '2026-12-26',
              generatedDate: '2026-12-25',
              versionTag,
              runTag: `run-${versionTag}`,
              noteId: n.noteId,
              topicId: n.topicId || 'FX-TEST-01',
              blogger: { id: 'c-1', code: 'B01', name: '林小满' },
              publish: {
                title: n.title,
                altTitles: [],
                bodyText: '正文内容\n\n#测试[话题]#',
                hashtags: ['测试'],
                suggestedSlot: '2026-12-26 18:30',
                aiSkuCount: 0,
              },
              slides: [{ index: 1, path: 'slides/01.jpg', width: 1080, height: 1440, bytes: imgBuf.length, sha256: imgSha }],
              tracking: { variantRole: 'A' },
              qa: { passed: true },
            },
            null,
            2
          ),
          'utf8'
        );
        fs.writeFileSync(path.join(noteDir, 'note.json'), noteRaw);
        manifestNotes.push({
          noteId: n.noteId,
          topicId: n.topicId || 'FX-TEST-01',
          bloggerId: 'c-1',
          bloggerCode: 'B01',
          bloggerName: '林小满',
          title: n.title,
          noteJsonPath: `notes/${n.noteId}/note.json`,
          noteJsonSha256: sha256(noteRaw),
          slides: [
            {
              index: 1,
              path: `notes/${n.noteId}/slides/01.jpg`,
              width: 1080,
              height: 1440,
              bytes: imgBuf.length,
              sha256: imgSha,
            },
          ],
        });
      }
      const contentSha256 = sha256(Buffer.from(JSON.stringify(manifestNotes)));
      const manifestPath = path.posix.join('2026-12-26', versionTag, 'manifest.json');
      writeJson(path.join(batchDir, 'manifest.json'), {
        schemaVersion,
        batchId,
        publishDate: '2026-12-26',
        generatedDate: '2026-12-25',
        versionTag,
        runTag: `run-${versionTag}`,
        contentSha256,
        notes: manifestNotes,
      });
      return {
        batchId,
        publishDate: '2026-12-26',
        generatedDate: '2026-12-25',
        versionTag,
        runTag: `run-${versionTag}`,
        status,
        contentSha256,
        manifestPath,
      };
    };

    // Add QA-failed Fuxi date (2026-12-24)
    writeJson(path.join(fx.fuxiDir, '2026-12-24', 'topics-briefs.json'), {
      generatedAt: '2026-12-24T08:00:00.000Z',
      date: '2026-12-24',
      qaPassed: false,
      briefs: [
        {
          topic_id: 'FX-BAD-QA',
          date: '2026-12-24',
          blogger_id: 'c-1',
          blogger_name: '林小满',
          title_directions: ['不应导入'],
        },
      ],
    });

    const b1 = buildCleanBatch('v1', 'superseded', [
      { noteId: 'HM-REV-PENDING', title: '待作废未下发' },
      { noteId: 'HM-REV-PUBLISHED', title: '待作废已发布' },
    ]);
    const b2 = buildCleanBatch('v2', 'active', [{ noteId: 'HM-V2-CLEAN', title: '干净V2笔记' }]);
    const b3BadSchema = buildCleanBatch(
      'v3',
      'active',
      [{ noteId: 'HM-V3-BAD', title: '不兼容schema' }],
      '2.0.0'
    );

    writeJson(path.join(fx.hermesDir, 'index.json'), {
      schemaVersion: '1.0.0',
      batches: [b3BadSchema, b2, b1],
    });

    const db = {
      creators: [{ id: 'c-1', name: '林小满', orgId: 'org-1', accountType: 'human' }],
      contentTopics: [],
      xhsPosts: [],
      deletedHermesNoteIds: [],
    };

    // Initial sync
    const res1 = syncExternalResults(db, { fuxiOutboxDir: fx.fuxiDir, hermesOutboxDir: fx.hermesDir });
    assert.equal(res1.ok, true);
    assert.equal(res1.mutated, true);
    assert.deepEqual(res1.syncMeta.fuxi.qaSkippedDates, ['2026-12-24']);
    assert.ok(!db.contentTopics.some((t) => t.externalTopicId === 'FX-BAD-QA'));
    assert.equal(db.contentTopics.length, 2);
    assert.equal(
      res1.syncMeta.fuxi.syncedGeneratedAtByDate['2026-12-25'],
      '2026-12-25T08:38:24.834Z'
    );
    assert.equal(res1.syncMeta.hermes.notesImported, 3);
    assert.ok(
      res1.syncMeta.hermes.shaErrors.some((e) => e.reason === 'unsupported_schema_version:2.0.0')
    );

    // Rate surviving Fuxi topic before rerun
    const kept = db.contentTopics.find((t) => t.id === 'fuxi-FX-TEST-01');
    kept.humanRating = {
      grade: 'good',
      priorityCode: 'P0',
      note: '保留人工评分',
      ratedBy: 'ops',
      ratedAt: '2026-12-25 12:00:00',
    };

    // Same-day rerun on 2026-12-25: update FX-TEST-01, remove FX-TEST-02, add FX-TEST-03
    writeJson(path.join(fx.fuxiDir, '2026-12-25', 'topics-briefs.json'), {
      generatedAt: '2026-12-25T12:00:00.000Z',
      date: '2026-12-25',
      qaPassed: true,
      briefs: [
        {
          topic_id: 'FX-TEST-01',
          date: '2026-12-25',
          blogger_id: 'c-1',
          blogger_name: '林小满',
          search_core_query: '收毛孔去闭口',
          primary_sku_name: '宝拉珍选 2%水杨酸焕采精华液',
          secondary_skus: [],
          angle_stance: '更新后的切口',
          title_directions: ['更新后的标题方向1'],
          ammo_pack: { benchmark_refs: [] },
        },
        {
          topic_id: 'FX-TEST-03',
          date: '2026-12-25',
          blogger_id: 'c-1',
          blogger_name: '林小满',
          search_core_query: '熬夜暗沉',
          primary_sku_name: '修丽可发光瓶',
          secondary_skus: [],
          angle_stance: '新选题切口',
          title_directions: ['新选题标题'],
          ammo_pack: { benchmark_refs: [] },
        },
      ],
    });

    // Remove unsupported v3 from index and disk so second clean sync verifies fast-skip idempotency
    fs.rmSync(path.join(fx.hermesDir, '2026-12-26', 'v3'), { recursive: true, force: true });
    writeJson(path.join(fx.hermesDir, 'index.json'), {
      schemaVersion: '1.0.0',
      batches: [b2, b1],
    });

    const res2 = syncExternalResults(db, { fuxiOutboxDir: fx.fuxiDir, hermesOutboxDir: fx.hermesDir });
    assert.equal(res2.ok, true);
    assert.equal(res2.mutated, true);
    assert.equal(res2.syncMeta.fuxi.topicsUpdated, 1);
    assert.equal(res2.syncMeta.fuxi.topicsPruned, 1);
    assert.equal(res2.syncMeta.fuxi.topicsImported, 1);
    assert.equal(
      res2.syncMeta.fuxi.syncedGeneratedAtByDate['2026-12-25'],
      '2026-12-25T12:00:00.000Z'
    );
    assert.ok(!db.contentTopics.some((t) => t.id === 'fuxi-FX-TEST-02'));
    assert.ok(db.contentTopics.some((t) => t.id === 'fuxi-FX-TEST-03'));
    const updatedKept = db.contentTopics.find((t) => t.id === 'fuxi-FX-TEST-01');
    assert.equal(updatedKept.title, '更新后的标题方向1');
    assert.equal(updatedKept.humanRating.priorityCode, 'P0');
    assert.equal(res2.syncMeta.hermes.notesImported, 0);
    assert.equal(res2.syncMeta.hermes.notesUpdated, 0);

    // Immediate re-sync hits fast-skip idempotency (mutated === false)
    const res3 = syncExternalResults(db, { fuxiOutboxDir: fx.fuxiDir, hermesOutboxDir: fx.hermesDir });
    assert.equal(res3.ok, true);
    assert.equal(res3.mutated, false);
    assert.equal(res3.syncMeta.fuxi.topicsImported, 0);
    assert.equal(res3.syncMeta.fuxi.topicsUpdated, 0);
    assert.equal(res3.syncMeta.fuxi.topicsPruned, 0);
    assert.equal(res3.syncMeta.hermes.notesImported, 0);
    assert.equal(res3.syncMeta.hermes.notesUpdated, 0);
    assert.equal(res3.syncMeta.hermes.shaErrors.length, 0);

    // Mark one note in v1 as published, then revoke v1 in index.json
    const pubNote = db.xhsPosts.find((p) => p.id === 'hermes-2026-12-26-v1-HM-REV-PUBLISHED');
    assert.ok(pubNote);
    pubNote.publishStatus = 'monitored_published';

    writeJson(path.join(fx.hermesDir, 'index.json'), {
      schemaVersion: '1.0.0',
      batches: [b2, { ...b1, status: 'revoked' }],
    });

    const res4 = syncExternalResults(db, { fuxiOutboxDir: fx.fuxiDir, hermesOutboxDir: fx.hermesDir });
    assert.equal(res4.ok, true);
    assert.equal(res4.mutated, true);
    assert.equal(res4.syncMeta.hermes.revokedRemoved, 1);
    assert.ok(!db.xhsPosts.some((p) => p.id === 'hermes-2026-12-26-v1-HM-REV-PENDING'));
    const keptPub = db.xhsPosts.find((p) => p.id === 'hermes-2026-12-26-v1-HM-REV-PUBLISHED');
    assert.ok(keptPub);
    assert.equal(keptPub.hermesMeta.batchStatus, 'revoked');
    assert.equal(keptPub.publishStatus, 'monitored_published');
    assert.equal(res4.syncMeta.hermes.syncedBatches['2026-12-26/v1'].status, 'revoked');

    // Subsequent sync does NOT re-import revoked v1 from filesystem scan
    const res5 = syncExternalResults(db, { fuxiOutboxDir: fx.fuxiDir, hermesOutboxDir: fx.hermesDir });
    assert.equal(res5.mutated, false);
    assert.equal(res5.syncMeta.hermes.notesImported, 0);
    assert.ok(!db.xhsPosts.some((p) => p.id === 'hermes-2026-12-26-v1-HM-REV-PENDING'));
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});
