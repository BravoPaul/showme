import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  STAGE0_NATIVE_SKIN_TYPES,
  validateSharedProfilesSnapshot,
} from '../server/services/sharedProfileService.mjs';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

test('Stage 0: 5+1+1 trackGroups, 3+3=6 keyword inheritance, 4 light skins validation & shared snapshot export', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-stage0-'));
  const dbPath = path.join(root, 'db.json');
  const snapshotPath = path.join(root, 'shared', 'account-profiles.json');
  const prevSnapshotEnv = process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH;
  process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH = snapshotPath;

  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const db = app.store.getDb();
    const superUser = db.adminUsers.find((u) => u.role === 'super_admin');
    assert.ok(superUser);
    const adminToken = signAdminToken(superUser);
    const headers = {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    };

    const apiJson = async (method, p, body, hdrs = headers) => {
      const resp = await fetch(`${baseUrl}${p}`, {
        method,
        headers: hdrs,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = await resp.json().catch(() => null);
      return { status: resp.status, data };
    };

    // 1. Bootstrap & GET /api/admin/track-groups returns 5+1+1 (7) track groups
    const bs = await apiJson('GET', '/api/bootstrap');
    assert.equal(bs.status, 200);
    assert.equal(bs.data.trackGroups.length, 7);

    const tgRes = await apiJson('GET', '/api/admin/track-groups');
    assert.equal(tgRes.status, 200);
    const trackIds = tgRes.data.trackGroups.map((t) => t.trackId);
    assert.deepEqual(trackIds, [
      'ingredient_nerd',
      'oily_acne',
      'dry_skin',
      'antiaging',
      'luxury_skincare',
      'fat_loss',
      'wellness_internal',
    ]);
    assert.equal(
      tgRes.data.trackGroups.find((t) => t.trackId === 'wellness_internal').status,
      'reserved'
    );
    assert.deepEqual(
      tgRes.data.trackGroups.find((t) => t.trackId === 'ingredient_nerd').groupPublicKeywords,
      []
    );
    for (const tg of tgRes.data.trackGroups) {
      assert.ok(tg.groupPublicKeywords.length <= 3);
    }

    // 2. Seed creator c-1 has valid 3+3=6 effectiveKeywords and Stage 0 lockedSkins
    const c1Enriched = bs.data.creators.find((c) => c.id === 'c-1');
    assert.ok(c1Enriched);
    assert.equal(c1Enriched.trackId, 'oily_acne');
    assert.equal(c1Enriched.groupPublicKeywords.length, 3);
    assert.equal(c1Enriched.accountUniqueKeywords.length, 3);
    assert.equal(c1Enriched.effectiveKeywords.length, 6);
    assert.ok(c1Enriched.lockedSkins.length >= 1 && c1Enriched.lockedSkins.length <= 3);
    for (const sk of c1Enriched.lockedSkins) {
      assert.ok(STAGE0_NATIVE_SKIN_TYPES.includes(sk.nativeSkinType));
    }

    // 3. Create Yayou seed bloggers "成分党馒馒子" & "静静" and verify ingredient_nerd + empty keywords + real benchmarks
    const createMmz = await apiJson('POST', '/api/admin/creators', {
      name: '成分党馒馒子',
      xhsHandle: '@成分党馒馒子',
      niche: '成分党护肤实测',
      orgId: 'org-1',
    });
    assert.equal(createMmz.status, 200);
    const mmz = createMmz.data.creator;
    assert.equal(mmz.trackId, 'ingredient_nerd');
    assert.equal(mmz.operatorId, 'op_manmanzi');
    assert.equal(mmz.accountTier, 'L1_REAL_OLD_ACCOUNT');
    assert.deepEqual(mmz.groupPublicKeywords, []);
    assert.deepEqual(mmz.accountUniqueKeywords, []);
    assert.deepEqual(mmz.effectiveKeywords, []);
    assert.equal(mmz.benchmarkAccounts.length, 2);
    assert.equal(mmz.lockedSkins.length, 3);

    const createJj = await apiJson('POST', '/api/admin/creators', {
      name: '静静',
      xhsHandle: '@静静',
      niche: '成分分析真实测评',
      orgId: 'org-1',
    });
    assert.equal(createJj.status, 200);
    const jj = createJj.data.creator;
    assert.equal(jj.trackId, 'ingredient_nerd');
    assert.deepEqual(jj.groupPublicKeywords, []);
    assert.deepEqual(jj.accountUniqueKeywords, []);
    assert.deepEqual(jj.effectiveKeywords, []);
    assert.equal(jj.benchmarkAccounts.length, 3);

    // 4. Reject invalid skin enum (e.g. legacy obsidian_alert) and invalid trackId
    const badSkin = await apiJson('PATCH', `/api/admin/creators/${mmz.id}`, {
      lockedSkins: [
        {
          skinId: 'bad_1',
          nativeSkinType: 'obsidian_alert',
          name: '黑底',
          learnedFrom: '@在野',
        },
      ],
    });
    assert.equal(badSkin.status, 400);

    const badTrack = await apiJson('PATCH', `/api/admin/creators/${mmz.id}`, {
      trackId: 'non_existent_track',
    });
    assert.equal(badTrack.status, 400);

    // 5. Update accountUniqueKeywords with optional empty [] then overlapping keywords & verify dedup(group U account)
    const patchMmz = await apiJson('PATCH', `/api/admin/creators/${mmz.id}`, {
      accountUniqueKeywords: ['成分党避坑', '壬二酸点涂', '黑头溶解油'],
      lockedSkins: [
        {
          skinId: 'skin_mmz_1',
          nativeSkinType: 'real_photo_minimal',
          name: '纯实拍0字',
          learnedFrom: '@钮祜禄芝士（护肤成分版',
        },
        {
          skinId: 'skin_mmz_2',
          nativeSkinType: 'single_image_short',
          name: '单图短帖',
          learnedFrom: '@懂成分的甄嬛（活人版）',
        },
      ],
    });
    assert.equal(patchMmz.status, 200);
    assert.deepEqual(patchMmz.data.creator.effectiveKeywords, [
      '成分党避坑',
      '壬二酸点涂',
      '黑头溶解油',
    ]);
    assert.equal(patchMmz.data.creator.lockedSkins.length, 2);

    // 6. PUT /api/admin/track-groups rejects >3 keywords and propagates 0..3 keywords to creators
    const badPutTg = await apiJson('PUT', '/api/admin/track-groups', {
      trackGroups: tgRes.data.trackGroups.map((t) =>
        t.trackId === 'ingredient_nerd' ? { ...t, groupPublicKeywords: ['词1', '词2', '词3', '词4'] } : t
      ),
    });
    assert.equal(badPutTg.status, 400);

    const updatedGroups = tgRes.data.trackGroups.map((t) =>
      t.trackId === 'ingredient_nerd'
        ? { ...t, groupPublicKeywords: ['配方表解读', '成分党避坑', '精简护肤配方'] }
        : t
    );
    const putTg = await apiJson('PUT', '/api/admin/track-groups', { trackGroups: updatedGroups });
    assert.equal(putTg.status, 200);
    const mmzAfterTg = putTg.data.creators.find((c) => c.id === mmz.id);
    // '成分党避坑' overlaps, so dedup produces 5 effective keywords
    assert.deepEqual(mmzAfterTg.effectiveKeywords, [
      '配方表解读',
      '成分党避坑',
      '精简护肤配方',
      '壬二酸点涂',
      '黑头溶解油',
    ]);

    // Reset ingredient_nerd and both accounts back to empty [] before export check
    const clearTg = await apiJson('PUT', '/api/admin/track-groups', {
      trackGroups: updatedGroups.map((t) =>
        t.trackId === 'ingredient_nerd' ? { ...t, groupPublicKeywords: [] } : t
      ),
    });
    assert.equal(clearTg.status, 200);
    const clearMmz = await apiJson('PATCH', `/api/admin/creators/${mmz.id}`, {
      accountUniqueKeywords: [],
    });
    assert.equal(clearMmz.status, 200);
    assert.deepEqual(clearMmz.data.creator.effectiveKeywords, []);

    // 7. Export shared config snapshot & validate SPEC.md Section 2 contract
    const expRes = await apiJson('POST', '/api/admin/shared-profiles/export', {});
    assert.equal(expRes.status, 200);
    assert.equal(expRes.data.snapshotPath, snapshotPath);
    assert.ok(fs.existsSync(snapshotPath), 'account-profiles.json must exist on disk');

    const diskSnapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    const validation = validateSharedProfilesSnapshot(diskSnapshot);
    assert.equal(validation.valid, true, `Snapshot errors: ${validation.errors.join(', ')}`);
    assert.equal(diskSnapshot.schema_version, '1.0.0');
    assert.equal(diskSnapshot.source, 'showme');
    assert.equal(diskSnapshot.track_groups.length, 7);
    assert.ok(diskSnapshot.account_profiles.every((p) => p.account_id !== 'c-ai-1'));

    const mmzSnap = diskSnapshot.account_profiles.find((p) => p.account_id === mmz.id);
    assert.ok(mmzSnap);
    assert.equal(mmzSnap.blogger_id, mmz.id);
    assert.equal(mmzSnap.track_id, 'ingredient_nerd');
    assert.deepEqual(mmzSnap.group_public_keywords, []);
    assert.deepEqual(mmzSnap.account_unique_keywords, []);
    assert.deepEqual(mmzSnap.effective_keywords, []);
    assert.equal(mmzSnap.locked_skins.length, 2);
    assert.ok(mmzSnap.locked_skins.every((s) => STAGE0_NATIVE_SKIN_TYPES.includes(s.native_skin_type)));
    assert.equal(mmzSnap.benchmark_accounts.length, 2);
    assert.match(mmzSnap.monthly_review_due, /^\d{4}-\d{2}-\d{2}$/);

    const jjSnap = diskSnapshot.account_profiles.find((p) => p.account_id === jj.id);
    assert.ok(jjSnap);
    assert.equal(jjSnap.track_id, 'ingredient_nerd');
    assert.deepEqual(jjSnap.effective_keywords, []);
    assert.equal(jjSnap.benchmark_accounts.length, 3);

    // GET /api/admin/shared-profiles also returns live contract payload
    const getShared = await apiJson('GET', '/api/admin/shared-profiles');
    assert.equal(getShared.status, 200);
    assert.equal(getShared.data.snapshot.schema_version, '1.0.0');
    assert.equal(getShared.data.snapshotPath, snapshotPath);
  } finally {
    await app.close();
    if (prevSnapshotEnv === undefined) delete process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH;
    else process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH = prevSnapshotEnv;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Stage 0: Gray-zone ad sync, single & batch exclusion, and XhsDraftPanel light copy & skin switch', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-stage0-ad-'));
  const fuxiDir = path.join(root, 'fuxi-outbox');
  const hermesDir = path.join(root, 'hermes-outbox');
  const dbPath = path.join(root, 'db.json');

  const prevFuxi = process.env.FUXI_OUTBOX_DIR;
  const prevHermes = process.env.HERMES_OUTBOX_DIR;
  process.env.FUXI_OUTBOX_DIR = fuxiDir;
  process.env.HERMES_OUTBOX_DIR = hermesDir;

  // Fuxi topics with clean, gray_zone (2 items), and hard_ad_rejected metadata
  writeJson(path.join(fuxiDir, '2026-12-26', 'topics-briefs.json'), {
    generatedAt: '2026-12-26T09:00:00.000Z',
    date: '2026-12-26',
    qaPassed: true,
    briefs: [
      {
        topic_id: 'FX-CLEAN-01',
        date: '2026-12-26',
        blogger_id: 'c-1',
        blogger_name: '林小满',
        track_id: 'oily_acne',
        priority: 'P0',
        effective_keywords: ['油痘肌护肤', '控油去闭口', '刷酸不翻车', '水杨酸湿敷', '下巴反复长痘', '油敏皮面霜'],
        asset_completeness: { status: 'ready', ratio: 1.0 },
        ad_risk: { level: 'clean', signals: [] },
        search_core_query: '控油去闭口',
        primary_sku_name: '宝拉2%水杨酸',
        secondary_skus: [],
        angle_stance: '真实自然流量',
        title_directions: ['油痘肌下巴反复长闭口怎么破'],
        ammo_pack: { benchmark_refs: [] },
      },
      {
        topic_id: 'FX-GRAY-01',
        date: '2026-12-26',
        blogger_id: 'c-1',
        blogger_name: '林小满',
        track_id: 'oily_acne',
        priority: 'P1',
        effective_keywords: ['油痘肌护肤', '控油去闭口'],
        asset_completeness: { status: 'ready', ratio: 1.0 },
        ad_risk: {
          level: 'gray_zone',
          signals: ['same_week_multi_account_burst', 'high_slr_low_comment'],
          gray_zone_reason: '同周 4 个账号齐推同款新品且评赞比偏低，疑似投放灰区',
        },
        search_core_query: '某新品控油精华',
        primary_sku_name: '某新品控油精华',
        secondary_skus: [],
        angle_stance: '疑似单品集中推流',
        title_directions: ['某新品控油精华真的这么神？'],
        ammo_pack: { benchmark_refs: [] },
      },
      {
        topic_id: 'FX-GRAY-02',
        date: '2026-12-26',
        blogger_id: 'c-1',
        blogger_name: '林小满',
        track_id: 'oily_acne',
        priority: 'P1',
        ad_risk: {
          level: 'gray_zone',
          signals: ['abnormal_slr_spike'],
          gray_zone_reason: '自然搜量低但瞬时赞藏比异常拉高',
        },
        search_core_query: '另一款灰区单品',
        primary_sku_name: '另一款灰区单品',
        secondary_skus: [],
        angle_stance: '灰区待人工确认',
        title_directions: ['灰区选题2'],
        ammo_pack: { benchmark_refs: [] },
      },
      {
        topic_id: 'FX-GRAY-REAL',
        date: '2026-12-26',
        blogger_id: 'c-1',
        blogger_name: '林小满',
        track_id: 'oily_acne',
        priority: 'P1',
        ad_risk_level: 'gray_zone',
        ad_risk_score: 48,
        ad_risk_reasons: [
          {
            rule_id: 'AD-02',
            dimension: 'cross_account_burst',
            severity: 'medium',
            score: 25,
            detail: '同周 4 个账号集中提及同一新品',
          },
          {
            rule_id: 'AD-03',
            dimension: 'slr_anomaly',
            severity: 'medium',
            score: 23,
            detail: 'SLR=0.88 且评赞比偏低',
          },
        ],
        search_core_query: 'fuxi真实格式灰区单品',
        primary_sku_name: 'fuxi真实格式灰区单品',
        secondary_skus: [],
        angle_stance: '真实fuxi格式灰区样例',
        title_directions: ['fuxi真实格式灰区选题'],
        ammo_pack: { benchmark_refs: [] },
      },
    ],
  });

  // Minimal Hermes note fixture
  const imgBuf = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
  ]);
  const imgSha = sha256(imgBuf);
  const batchDir = path.join(hermesDir, '2026-12-26', 'v1');
  const noteDir = path.join(batchDir, 'notes', 'HM-STAGE0-01');
  fs.mkdirSync(path.join(noteDir, 'slides'), { recursive: true });
  fs.writeFileSync(path.join(noteDir, 'slides', '01.jpg'), imgBuf);
  const noteRaw = Buffer.from(
    JSON.stringify(
      {
        schemaVersion: '1.0.0',
        batchId: '2026-12-26/v1',
        publishDate: '2026-12-26',
        generatedDate: '2026-12-26',
        versionTag: 'v1',
        runTag: 'stage0',
        noteId: 'HM-STAGE0-01',
        topicId: 'FX-CLEAN-01',
        blogger: { id: 'c-1', code: 'B01', name: '林小满' },
        publish: {
          title: '原标题：下巴闭口自救',
          altTitles: ['备选标题'],
          bodyText: '原正文内容\n\n#油痘肌护肤[话题]#',
          hashtags: ['油痘肌护肤'],
          pinnedComment: { text: '原置顶首评' },
          faqReplies: [],
        },
        slides: [{ index: 1, path: 'slides/01.jpg', width: 1080, height: 1440, bytes: imgBuf.length, sha256: imgSha }],
        tracking: { visualTemplate: 'real_photo_minimal' },
        qa: { passed: true },
      },
      null,
      2
    ),
    'utf8'
  );
  fs.writeFileSync(path.join(noteDir, 'note.json'), noteRaw);
  const manifestNotes = [
    {
      noteId: 'HM-STAGE0-01',
      topicId: 'FX-CLEAN-01',
      bloggerId: 'c-1',
      bloggerName: '林小满',
      title: '原标题：下巴闭口自救',
      noteJsonPath: 'notes/HM-STAGE0-01/note.json',
      noteJsonSha256: sha256(noteRaw),
      slides: [{ index: 1, path: 'notes/HM-STAGE0-01/slides/01.jpg', width: 1080, height: 1440, bytes: imgBuf.length, sha256: imgSha }],
    },
  ];
  const contentSha256 = sha256(Buffer.from(JSON.stringify(manifestNotes)));
  writeJson(path.join(batchDir, 'manifest.json'), {
    schemaVersion: '1.0.0',
    batchId: '2026-12-26/v1',
    publishDate: '2026-12-26',
    generatedDate: '2026-12-26',
    versionTag: 'v1',
    runTag: 'stage0',
    contentSha256,
    notes: manifestNotes,
  });
  writeJson(path.join(hermesDir, 'index.json'), {
    schemaVersion: '1.0.0',
    batches: [
      {
        batchId: '2026-12-26/v1',
        publishDate: '2026-12-26',
        versionTag: 'v1',
        status: 'active',
        contentSha256,
        manifestPath: '2026-12-26/v1/manifest.json',
      },
    ],
  });

  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const db = app.store.getDb();
    const superUser = db.adminUsers.find((u) => u.role === 'super_admin');
    const adminToken = signAdminToken(superUser);
    const headers = {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    };

    const apiJson = async (method, p, body) => {
      const resp = await fetch(`${baseUrl}${p}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = await resp.json().catch(() => null);
      return { status: resp.status, data };
    };

    // 1. Sync preserves adRiskLevel, adSignals, grayZoneReason, trackId, priority, effectiveKeywords, assetCompleteness
    const syncRes = await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.data.syncMeta.fuxi.topicsImported, 4);

    const cleanTopic = syncRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-CLEAN-01');
    const gray1 = syncRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-GRAY-01');
    const gray2 = syncRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-GRAY-02');
    const grayReal = syncRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-GRAY-REAL');
    assert.equal(cleanTopic.adRiskLevel, 'clean');
    assert.equal(cleanTopic.trackId, 'oily_acne');
    assert.equal(cleanTopic.priority, 'P0');
    assert.equal(cleanTopic.effectiveKeywords.length, 6);
    assert.deepEqual(cleanTopic.assetCompleteness, { status: 'ready', ratio: 1.0 });

    assert.equal(gray1.adRiskLevel, 'gray_zone');
    assert.deepEqual(gray1.adSignals, ['same_week_multi_account_burst', 'high_slr_low_comment']);
    assert.ok(gray1.grayZoneReason.includes('同周'));
    assert.equal(gray1.adReviewStatus, 'pending');

    // Real fuxi output format (ad_risk_level + ad_risk_score + ad_risk_reasons)
    assert.equal(grayReal.adRiskLevel, 'gray_zone');
    assert.equal(grayReal.adRiskScore, 48);
    assert.equal(grayReal.adSignals.length, 2);
    assert.ok(grayReal.adSignals[0].includes('AD-02'));
    assert.ok(grayReal.adSignals[0].includes('cross_account_burst'));
    assert.ok(grayReal.grayZoneReason.includes('同周 4 个账号集中提及同一新品'));
    assert.ok(grayReal.grayZoneReason.includes('SLR=0.88 且评赞比偏低'));
    assert.equal(grayReal.adReviewStatus, 'pending');

    // 2. Single topic keep decision on FX-GRAY-01
    const keepRes = await apiJson('POST', '/api/admin/topics/fuxi-FX-GRAY-01/ad-review', {
      decision: 'keep',
      reason: '人工确认非广子',
    });
    assert.equal(keepRes.status, 200);
    assert.equal(keepRes.data.topic.adReviewStatus, 'kept');
    assert.equal(keepRes.data.topic.humanRating, null);

    // 3. Batch exclude gray excludes unreviewed FX-GRAY-02 & FX-GRAY-REAL (leaves FX-GRAY-01 kept & FX-CLEAN-01 clean)
    const batchRes = await apiJson('POST', '/api/admin/topics/ad-review/batch-exclude-gray', {});
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.data.excludedCount, 2);
    assert.deepEqual(batchRes.data.excludedIds.sort(), ['fuxi-FX-GRAY-02', 'fuxi-FX-GRAY-REAL']);

    const grayRealAfter = batchRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-GRAY-REAL');
    assert.equal(grayRealAfter.adReviewStatus, 'excluded');
    assert.equal(grayRealAfter.humanRating.priorityCode, 'SKIP');

    const gray2After = batchRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-GRAY-02');
    assert.equal(gray2After.adReviewStatus, 'excluded');
    assert.equal(gray2After.humanRating.grade, 'fail');
    assert.equal(gray2After.humanRating.priorityCode, 'SKIP');

    // Re-sync idempotency preserves adReviewStatus and humanRating
    const sync2 = await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(sync2.status, 200);
    const gray2Resynced = sync2.data.contentTopics.find((t) => t.id === 'fuxi-FX-GRAY-02');
    assert.equal(gray2Resynced.adReviewStatus, 'excluded');
    assert.equal(gray2Resynced.humanRating.priorityCode, 'SKIP');

    // Export ratings JSON reflects excluded gray-zone SKIP feedback for fuxi
    const expRatings = await apiJson('GET', '/api/admin/ratings/export?type=topics&format=json');
    assert.equal(expRatings.status, 200);
    const expGray2 = expRatings.data.topics.find((t) => t.topic_id === 'FX-GRAY-02');
    assert.equal(expGray2.priority, 'SKIP');
    assert.equal(expGray2.ad_risk_level, 'gray_zone');
    assert.equal(expGray2.ad_review_status, 'excluded');

    // 4. XhsDraftPanel light copy editing & locked skin switching
    const postId = 'hermes-2026-12-26-v1-HM-STAGE0-01';
    const c1 = db.creators.find((c) => c.id === 'c-1');
    const secondSkin = c1.lockedSkins[1];
    assert.ok(secondSkin);

    const patchPost = await apiJson('PATCH', `/api/admin/xhs-posts/${postId}`, {
      title: '轻改后标题：下巴闭口这样湿敷才对',
      body: '轻改后正文\n换行短句',
      tags: ['#油痘肌护肤', '刷酸不翻车'],
      pinnedComment: '更新后置顶首评',
      selectedSkinId: secondSkin.skinId,
    });
    assert.equal(patchPost.status, 200);
    assert.equal(patchPost.data.post.title, '轻改后标题：下巴闭口这样湿敷才对');
    assert.deepEqual(patchPost.data.post.tags, ['#油痘肌护肤', '#刷酸不翻车']);
    assert.equal(patchPost.data.post.commentFlywheel.pinnedComment, '更新后置顶首评');
    assert.equal(patchPost.data.post.selectedSkinId, secondSkin.skinId);
    assert.equal(patchPost.data.post.selectedNativeSkinType, secondSkin.nativeSkinType);

    const badSkinSwitch = await apiJson('PATCH', `/api/admin/xhs-posts/${postId}`, {
      selectedSkinId: 'invalid_black_bg_skin',
    });
    assert.equal(badSkinSwitch.status, 400);
  } finally {
    await app.close();
    if (prevFuxi === undefined) delete process.env.FUXI_OUTBOX_DIR;
    else process.env.FUXI_OUTBOX_DIR = prevFuxi;
    if (prevHermes === undefined) delete process.env.HERMES_OUTBOX_DIR;
    else process.env.HERMES_OUTBOX_DIR = prevHermes;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Stage 0: validateSharedProfilesSnapshot rejects duplicate account_id/blogger_id and drifted group_public_keywords', () => {
  const baseSnapshot = {
    schema_version: '1.0.0',
    exported_at: '2026-12-26T10:00:00.000Z',
    source: 'showme',
    org_id: 'org-1',
    track_groups: [
      {
        track_id: 'oily_acne',
        name: '油痘肌',
        group_public_keywords: ['油痘肌护肤', '控油去闭口', '刷酸不翻车'],
        compliance_profile: 'skincare_active_acid',
        status: 'active',
      },
    ],
    account_profiles: [
      {
        account_id: 'acc-1',
        blogger_id: 'blg-1',
        name: '博主1',
        xhs_handle: '@博主1',
        org_id: 'org-1',
        operator_id: 'op_manmanzi',
        account_tier: 'L1_REAL_OLD_ACCOUNT',
        track_id: 'oily_acne',
        group_public_keywords: ['油痘肌护肤', '控油去闭口', '刷酸不翻车'],
        account_unique_keywords: ['水杨酸湿敷', '下巴闭口', '油敏面霜'],
        effective_keywords: [
          '油痘肌护肤',
          '控油去闭口',
          '刷酸不翻车',
          '水杨酸湿敷',
          '下巴闭口',
          '油敏面霜',
        ],
        benchmark_accounts: [{ id: 'bm-1', nickname: '在野', handle: '@在野', xhs_user_id: '', weight: 1, style_note: '' }],
        locked_skins: [
          {
            skin_id: 'sk-1',
            native_skin_type: 'real_photo_minimal',
            name: '纯实拍',
            learned_from: '@在野',
            cover_mode: 'real_photo_zero_text',
            font_family: 'none',
            max_cover_elements: 0,
          },
        ],
        hard_boundaries: [],
        monthly_review_due: '2027-01-26',
      },
    ],
  };

  assert.equal(validateSharedProfilesSnapshot(baseSnapshot).valid, true);

  // 1. Duplicate account_id & blogger_id
  const dupSnapshot = structuredClone(baseSnapshot);
  dupSnapshot.account_profiles.push(structuredClone(baseSnapshot.account_profiles[0]));
  const dupCheck = validateSharedProfilesSnapshot(dupSnapshot);
  assert.equal(dupCheck.valid, false);
  assert.ok(dupCheck.errors.some((e) => e.includes('duplicate account_id')));
  assert.ok(dupCheck.errors.some((e) => e.includes('duplicate blogger_id')));

  // 2. Tampered group_public_keywords not matching track_group
  const tamperedSnapshot = structuredClone(baseSnapshot);
  tamperedSnapshot.account_profiles[0].group_public_keywords = ['篡改词1', '控油去闭口', '刷酸不翻车'];
  tamperedSnapshot.account_profiles[0].effective_keywords = [
    '篡改词1',
    '控油去闭口',
    '刷酸不翻车',
    '水杨酸湿敷',
    '下巴闭口',
    '油敏面霜',
  ];
  const driftCheck = validateSharedProfilesSnapshot(tamperedSnapshot);
  assert.equal(driftCheck.valid, false);
  assert.ok(driftCheck.errors.some((e) => e.includes('group_public_keywords mismatch')));
});

test('Shared profile export enriches locked_skins with real learned Hermes benchmark bindings', async () => {
  const { buildSharedProfilesSnapshot, loadHermesBenchmarkProfilesIndex } = await import(
    '../server/services/sharedProfileService.mjs'
  );
  const profilesDir = path.resolve(process.cwd(), '../hermes/config/benchmark-profiles');
  const prevEnv = process.env.HERMES_BENCHMARK_PROFILES_DIR;
  process.env.HERMES_BENCHMARK_PROFILES_DIR = profilesDir;
  try {
    const idx = loadHermesBenchmarkProfilesIndex();
    assert.ok(idx.has('64d4c1e7000000000102cf14'));
    const snapshot = buildSharedProfilesSnapshot({
      organizations: [{ id: 'org-1', name: '测试' }],
      trackGroups: [
        {
          trackId: 'ingredient_nerd',
          name: '成分党',
          groupPublicKeywords: [],
          complianceProfile: 'skincare_ingredient_rational',
          status: 'active',
        },
      ],
      creators: [
        {
          id: 'c-mmz',
          bloggerId: 'c-mmz',
          name: '成分党馒馒子',
          xhsHandle: '@成分党馒馒子',
          orgId: 'org-1',
          trackId: 'ingredient_nerd',
          accountUniqueKeywords: [],
          benchmarkAccounts: [
            {
              id: 'bm1',
              nickname: '钮祜禄芝士（护肤成分版',
              handle: '@zhishijiang188',
              xhsUserId: '64d4c1e7000000000102cf14',
              weight: 0.5,
            },
            {
              id: 'bm2',
              nickname: '懂成分的甄嬛（活人版）',
              handle: '@5485372057',
              xhsUserId: '633e364600000000180289e0',
              weight: 0.5,
            },
          ],
          lockedSkins: [],
          hardBoundaries: [],
        },
      ],
    });
    assert.equal(validateSharedProfilesSnapshot(snapshot).valid, true);
    const skins = snapshot.account_profiles[0].locked_skins;
    assert.equal(skins.length, 2);
    assert.equal(skins[0].benchmark_xhs_user_id, '64d4c1e7000000000102cf14');
    assert.equal(skins[0].hermes_template_id, 'tpl10_banner_hero');
    assert.equal(skins[0].hermes_sub_variant, 'zhishi_black_banner');
    assert.equal(skins[0].template_status, 'ready');
    assert.equal(skins[1].benchmark_xhs_user_id, '633e364600000000180289e0');
    assert.equal(skins[1].hermes_template_id, 'tpl01_ios_notes');
    assert.equal(skins[1].template_status, 'ready');
  } finally {
    if (prevEnv === undefined) delete process.env.HERMES_BENCHMARK_PROFILES_DIR;
    else process.env.HERMES_BENCHMARK_PROFILES_DIR = prevEnv;
  }
});

test('syncExternalResults distinguishes multi-style variants under one topic and enriches Chinese styleLabel & benchmarkNickname', async () => {
  const { syncExternalResults } = await import(
    '../server/services/externalResultsSyncService.mjs'
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-multistyle-'));
  const fuxiDir = path.join(root, 'fuxi-outbox');
  const hermesDir = path.join(root, 'hermes-outbox');
  const batchDir = path.join(hermesDir, '2026-12-27', 'v6');
  try {
    writeJson(path.join(hermesDir, 'style-library', 'index.json'), {
      schemaVersion: '2.0.0',
      styles: [
        {
          styleId: 'zhenhuan_memo_review',
          label: '懂成分的甄嬛 · 备忘录拆解',
          benchmarkNickname: '懂成分的甄嬛（活人版）',
        },
        {
          styleId: 'zhishi_qa_longcard',
          label: '钮祜禄芝士 · Q&A长卡',
          benchmarkNickname: '钮祜禄芝士（护肤成分版',
        },
      ],
    });

    const slideBuf = Buffer.from('fake-jpeg-bytes');
    const slideSha = sha256(slideBuf);
    const makeNote = (noteId, variantRole, subVariant, title) => {
      const noteDir = path.join(batchDir, 'notes', noteId);
      const slideRel = `notes/${noteId}/slides/01.jpg`;
      fs.mkdirSync(path.join(noteDir, 'slides'), { recursive: true });
      fs.writeFileSync(path.join(noteDir, 'slides', '01.jpg'), slideBuf);
      const noteJson = {
        schemaVersion: '1.0.0',
        batchId: '2026-12-27/v6',
        publishDate: '2026-12-27',
        generatedDate: '2026-12-26',
        versionTag: 'v6',
        runTag: 'v6-asset-studio',
        noteId,
        topicId: 'FX-20261226-B01-01',
        blogger: { id: 'c-mmz', code: 'B01', name: '成分党馒馒子' },
        publish: {
          title,
          bodyText: `正文-${variantRole}`,
          hashtags: ['成分党'],
          aiSkuCount: 0,
        },
        slides: [{ index: 1, path: 'slides/01.jpg', width: 1080, height: 1440, bytes: slideBuf.length, sha256: slideSha }],
        tracking: {
          variantRole,
          visualTemplate: 'tpl_blueprint',
          subVariant,
          coverVisualType: 'multi_collage',
          slideBand: 'standard_4_6',
          hookType: subVariant,
        },
        qa: { passed: true },
      };
      const rawNote = JSON.stringify(noteJson, null, 2);
      const noteSha = sha256(Buffer.from(rawNote));
      fs.writeFileSync(path.join(noteDir, 'note.json'), rawNote, 'utf8');
      return {
        noteId,
        topicId: 'FX-20261226-B01-01',
        bloggerId: 'c-mmz',
        bloggerName: '成分党馒馒子',
        bloggerCode: 'B01',
        variantRole,
        title,
        visualTemplate: 'tpl_blueprint',
        subVariant,
        hookType: subVariant,
        qaPassed: true,
        noteJsonPath: `notes/${noteId}/note.json`,
        noteJsonSha256: noteSha,
        slides: [{ index: 1, path: slideRel, width: 1080, height: 1440, bytes: slideBuf.length, sha256: slideSha }],
      };
    };

    const mA = makeNote('HM-V6-01A', 'A', 'zhenhuan_memo_review', '风格A标题');
    const mB = makeNote('HM-V6-01B', 'B', 'zhishi_qa_longcard', '风格B标题');
    writeJson(path.join(batchDir, 'manifest.json'), {
      schemaVersion: '1.0.0',
      batchId: '2026-12-27/v6',
      publishDate: '2026-12-27',
      generatedDate: '2026-12-26',
      versionTag: 'v6',
      runTag: 'v6-asset-studio',
      contentSha256: sha256(Buffer.from('batch-v6')),
      notes: [mA, mB],
    });
    writeJson(path.join(hermesDir, 'index.json'), {
      batches: [{ batchId: '2026-12-27/v6', manifestPath: '2026-12-27/v6/manifest.json', status: 'active', contentSha256: sha256(Buffer.from('batch-v6')) }],
    });

    const db = {
      creators: [{ id: 'c-mmz', name: '成分党馒馒子', orgId: 'org-1', accountType: 'real' }],
      contentTopics: [],
      xhsPosts: [],
    };
    const res1 = syncExternalResults(db, { fuxiOutboxDir: fuxiDir, hermesOutboxDir: hermesDir });
    assert.equal(res1.ok, true);
    assert.equal(res1.syncMeta.hermes.notesImported, 2);
    assert.equal(db.xhsPosts.length, 2);

    const postA = db.xhsPosts.find((p) => p.hermesMeta?.variantRole === 'A');
    const postB = db.xhsPosts.find((p) => p.hermesMeta?.variantRole === 'B');
    assert.ok(postA && postB);
    assert.equal(postA.externalTopicId, 'FX-20261226-B01-01');
    assert.equal(postB.externalTopicId, 'FX-20261226-B01-01');
    assert.equal(postA.hermesMeta.subVariant, 'zhenhuan_memo_review');
    assert.equal(postA.hermesMeta.styleLabel, '备忘录拆解');
    assert.equal(postA.hermesMeta.benchmarkNickname, '懂成分的甄嬛（活人版）');
    assert.equal(postB.hermesMeta.subVariant, 'zhishi_qa_longcard');
    assert.equal(postB.hermesMeta.styleLabel, 'Q&A长卡');
    assert.equal(postB.hermesMeta.benchmarkNickname, '钮祜禄芝士（护肤成分版');

    // Simulate legacy synced post missing styleLabel while user edited title -> fast path must enrich style metadata without overwriting edited title
    postA.title = '运营手动改过的标题';
    delete postA.hermesMeta.subVariant;
    delete postA.hermesMeta.styleLabel;
    delete postA.hermesMeta.benchmarkNickname;
    const res2 = syncExternalResults(db, { fuxiOutboxDir: fuxiDir, hermesOutboxDir: hermesDir });
    assert.equal(res2.ok, true);
    assert.equal(res2.syncMeta.hermes.notesUpdated, 1);
    assert.equal(postA.title, '运营手动改过的标题');
    assert.equal(postA.hermesMeta.subVariant, 'zhenhuan_memo_review');
    assert.equal(postA.hermesMeta.styleLabel, '备忘录拆解');
    assert.equal(postA.hermesMeta.benchmarkNickname, '懂成分的甄嬛（活人版）');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('benchmark accounts can be freely deleted even with future lockedUntil and persist empty [] across shared-profiles', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-bm-del-'));
  const dbPath = path.join(root, 'db.json');
  const snapshotPath = path.join(root, 'shared', 'account-profiles.json');
  const prevSnapshotEnv = process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH;
  process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH = snapshotPath;

  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const db = app.store.getDb();
    const superUser = db.adminUsers.find((u) => u.role === 'super_admin');
    assert.ok(superUser);
    const token = signAdminToken(superUser);
    const apiJson = async (method, urlPath, body) => {
      const r = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, data: await r.json().catch(() => null) };
    };

    const created = await apiJson('POST', '/api/admin/creators', {
      name: '删对标测试号',
      xhsHandle: '@删对标测试号',
      niche: '油痘肌护肤',
      orgId: 'org-1',
    });
    assert.equal(created.status, 200);
    const cid = created.data.creator.id;

    // Reject bare name / bare id without profile link
    const bareName = await apiJson('PATCH', `/api/admin/creators/${cid}/monitoring`, {
      benchmarkAccounts: [{ id: 'bm_bad_1', nickname: '在野的护肤日历', rawInput: '在野的护肤日历' }],
      asyncCrawl: true,
    });
    assert.equal(bareName.status, 400);

    // Save 1 benchmark with valid Xiaohongshu profile URL (previously auto-stamped lockedUntil +30d)
    const addOne = await apiJson('PATCH', `/api/admin/creators/${cid}/monitoring`, {
      benchmarkAccounts: [
        {
          id: 'bm_del_1',
          nickname: '在野的护肤日历',
          rawInput: 'https://www.xiaohongshu.com/user/profile/637a5010000000001f01afad',
        },
      ],
      asyncCrawl: true,
    });
    assert.equal(addOne.status, 200);
    assert.equal(addOne.data.creator.benchmarkAccounts.length, 1);
    assert.equal(addOne.data.creator.benchmarkAccounts[0].lockedUntil, undefined);

    // Simulate legacy future lockedUntil on stored record -> deletion must still succeed
    const storedCreator = db.creators.find((c) => c.id === cid);
    storedCreator.benchmarkAccounts[0].lockedUntil = '2099-12-31T00:00:00.000Z';
    storedCreator.lockedSkins = [
      {
        skinId: 'skin_bm_ref',
        nativeSkinType: 'real_photo_minimal',
        name: '参考皮肤',
        learnedFrom: '@在野的护肤日历',
      },
    ];

    // Reject 4 benchmarks
    const tooMany = await apiJson('PATCH', `/api/admin/creators/${cid}/monitoring`, {
      benchmarkAccounts: [
        { id: 'b1', nickname: 'A' },
        { id: 'b2', nickname: 'B' },
        { id: 'b3', nickname: 'C' },
        { id: 'b4', nickname: 'D' },
      ],
      asyncCrawl: true,
    });
    assert.equal(tooMany.status, 400);

    // Delete down to 0 via /monitoring and verify stale lockedSkins learnedFrom is cleaned
    const delAll = await apiJson('PATCH', `/api/admin/creators/${cid}/monitoring`, {
      benchmarkAccounts: [],
      asyncCrawl: true,
    });
    assert.equal(delAll.status, 200);
    assert.deepEqual(delAll.data.creator.benchmarkAccounts, []);
    assert.equal(
      (delAll.data.creator.lockedSkins || []).some((s) =>
        String(s.learnedFrom || '').includes('在野的护肤日历')
      ),
      false
    );

    // Updating another field must NOT resurrect default benchmark
    const patchOther = await apiJson('PATCH', `/api/admin/creators/${cid}`, {
      accountUniqueKeywords: ['油皮控油'],
    });
    assert.equal(patchOther.status, 200);
    assert.deepEqual(patchOther.data.creator.benchmarkAccounts, []);

    // Shared-profiles snapshot exports benchmark_accounts: []
    const snapRes = await apiJson('GET', '/api/admin/shared-profiles');
    assert.equal(snapRes.status, 200);
    const acc = snapRes.data.snapshot.account_profiles.find((a) => a.account_id === cid);
    assert.ok(acc);
    assert.deepEqual(acc.benchmark_accounts, []);
  } finally {
    if (prevSnapshotEnv === undefined) delete process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH;
    else process.env.ACCOUNT_PROFILES_SNAPSHOT_PATH = prevSnapshotEnv;
    app.server.closeAllConnections?.();
    await new Promise((resolve) => app.server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
