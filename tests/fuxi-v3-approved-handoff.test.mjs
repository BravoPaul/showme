import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

const FORBIDDEN_LEGACY_KEYS = new Set([
  'recommended_skin_id',
  'recommended_cover_mode',
  'recommended_template',
  'asset_completeness',
  'cover_ctr_hook',
  'hero_visual_subject',
  'cover_hook_directions',
]);

function findForbiddenKeys(node, trail = '') {
  const hits = [];
  if (Array.isArray(node)) {
    node.forEach((x, i) => hits.push(...findForbiddenKeys(x, `${trail}[${i}]`)));
    return hits;
  }
  if (!node || typeof node !== 'object') return hits;
  for (const [k, v] of Object.entries(node)) {
    const next = trail ? `${trail}.${k}` : k;
    if (FORBIDDEN_LEGACY_KEYS.has(k)) hits.push(next);
    hits.push(...findForbiddenKeys(v, next));
  }
  return hits;
}

const REAL_V3_BRIEF_CLEAN = {
  schema_version: '3.0',
  topic_id: 'FX-20261227-V3-01',
  production: {
    date: '2026-12-27',
    blogger_id: 'c-1',
    blogger_name: '林小满',
    track_id: 'oily_acne',
    priority: 'P1',
    slot_role: 'wild_viral_breakout',
    vertical: 'skincare',
    format: 'image_text',
    commercial_mode: 'organic_only',
    effective_keywords: ['油痘肌护肤'],
    dynamic_keywords_used: ['隔年防晒', '奥克立林'],
  },
  topic_and_hook: {
    content_archetype: 'myth_bust_correction',
    interaction_goal: 'comment_debate',
    mix_bucket: '情绪冲突爆击',
    viral_mechanism: '恐慌辟谣+自检清单',
    search_core_query: '防晒放一年奥克立林',
    core_angle: '防晒放一年还能不能涂？3步自检',
    angle_stance: '客观拆解降解条件，不贩卖焦虑',
    core_thesis: '开封一年防晒是否能用看保存条件、气味与水油分离情况。',
    persona_fit_reason: '贴合油痘肌理性科普',
    title_directions: ['防晒放一年还能涂吗？3步自检', '隔年小金瓶去留标准'],
    ctr_hook: {
      trigger_type: 'fear_myth_bust',
      core_hook: '防晒放一年真不能涂？',
      sub_hook: '3步排查奥克立林变质',
      must_show_entities: ['安热沙小金瓶防晒乳'],
      no_face_adapted: true,
      source_hook_pattern: '辟谣提问钩子',
    },
  },
  product_and_ammo: {
    primary_sku: {
      sku_id: 'anessa_gold_milk',
      name: '安热沙 小金瓶防晒乳 SPF50+ PA++++',
      brand: '安热沙',
      category: '防晒',
      price_tier: '中端150-400',
    },
    secondary_skus: [],
    ammo_pack: {
      verified_pain_points: ['油膜感', '泛白糊眼'],
      version_controversy: [],
      real_reader_questions: ['开封放了一年还能涂脖子吗？'],
      benchmark_refs: [
        {
          ev_id: 'EV-01',
          title: '防晒放一年致癌物翻倍',
          note_url: 'https://www.xiaohongshu.com/explore/ev01',
          likes: 3806,
          slr: 1.017,
          why_ref: '高评论讨论',
        },
      ],
    },
  },
  boundaries: {
    compliance_notes: '禁写医疗根治',
    shooting_boundaries: {
      no_face: true,
      home_only: true,
      allow_hands_or_desk_realshot: true,
      avoid_acid: false,
      hard_rules: ['不露脸出镜'],
    },
    boundary_check_note: 'ok',
  },
  audit_meta: {
    vbs_v3: { total: 95, E: 24, H: 19, S: 19, I: 14, P: 10, M: 9 },
    ad_risk: { level: 'clean', score: 0, reasons: [], requires_manual_review: false },
    query_evidence: {
      source: 'viral_clone_7d',
      search_note_count_30d: null,
      supply_band: 'unmeasured',
      top1_likes: 3806,
      top1_slr: 1.017,
      top5_median_slr: 1.017,
      paid_rate_top5: 0,
      lowfan_hit_500: true,
    },
    history_dedup_check: {
      checked_history_count: 10,
      max_title_similarity: 0,
      last_same_sku_days_ago: null,
      conclusion: '无撞车',
    },
    target_gates: {
      likes_target: '>=1200',
      wcm_gate: '>=2.2x',
      slr_or_comment_gate: 'SLR>=0.45',
    },
    evidence_refs: ['EV-01'],
  },
};

const REAL_V3_BRIEF_GRAY_WITH_NULL_SKU = {
  ...JSON.parse(JSON.stringify(REAL_V3_BRIEF_CLEAN)),
  topic_id: 'FX-20261227-V3-02',
  production: {
    ...REAL_V3_BRIEF_CLEAN.production,
    priority: 'P0',
    slot_role: 'positioning_anchor',
  },
  topic_and_hook: {
    ...REAL_V3_BRIEF_CLEAN.topic_and_hook,
    content_archetype: 'version_upgrade_audit',
    search_core_query: '林清轩山茶花油',
    title_directions: ['林清轩山茶花油新旧版别买反'],
  },
  product_and_ammo: {
    ...REAL_V3_BRIEF_CLEAN.product_and_ammo,
    primary_sku: {
      sku_id: 'linqingxuan_camellia_oil',
      name: '林清轩 山茶花修护精华油',
      brand: '林清轩',
      category: '面部精华',
      price_tier: '贵妇>400',
    },
    secondary_skus: [
      { sku_id: null, name: '林清轩 山茶花修护精华油（升级前旧版）', role: 'version_variant' },
      { sku_id: null, name: '林清轩 第六代山茶花抗皱精华油', role: 'direct_competitor' },
    ],
  },
  audit_meta: {
    ...REAL_V3_BRIEF_CLEAN.audit_meta,
    vbs_v3: { total: 88, E: 20, H: 18, S: 17, I: 14, P: 10, M: 9 },
    ad_risk: {
      level: 'gray_zone',
      score: 42,
      reasons: [{ rule_id: 'R_PAID_HIGH', dimension: 'paid_rate', detail: '搜索前5投流占比较高' }],
      requires_manual_review: true,
    },
  },
};

const REAL_V3_BRIEF_GRAY_TO_EXCLUDE = {
  ...JSON.parse(JSON.stringify(REAL_V3_BRIEF_GRAY_WITH_NULL_SKU)),
  topic_id: 'FX-20261227-V3-03',
  topic_and_hook: {
    ...REAL_V3_BRIEF_GRAY_WITH_NULL_SKU.topic_and_hook,
    title_directions: ['疑似投流灰区待剔除选题'],
  },
};

const REAL_V3_BRIEF_UNRATED = {
  ...JSON.parse(JSON.stringify(REAL_V3_BRIEF_CLEAN)),
  topic_id: 'FX-20261227-V3-04',
  topic_and_hook: {
    ...REAL_V3_BRIEF_CLEAN.topic_and_hook,
    title_directions: ['未评分不应导出'],
  },
};

const REAL_V3_BRIEF_FAILED = {
  ...JSON.parse(JSON.stringify(REAL_V3_BRIEF_CLEAN)),
  topic_id: 'FX-20261227-V3-05',
  topic_and_hook: {
    ...REAL_V3_BRIEF_CLEAN.topic_and_hook,
    title_directions: ['不及格不应导出'],
  },
};

test('Fuxi v3.0 + legacy v2 dual sync, one-click approve, gray-zone exclusion, and pure v3.0 approved-outbox export', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-fuxi-v3-handoff-'));
  const fuxiDir = path.join(root, 'fuxi-outbox');
  const hermesDir = path.join(root, 'hermes-outbox');
  const dbPath = path.join(root, 'db.json');

  // Legacy v2 outbox (2026-12-26)
  writeJson(path.join(fuxiDir, '2026-12-26', 'topics-briefs.json'), {
    generatedAt: '2026-12-26T08:00:00.000Z',
    date: '2026-12-26',
    qaPassed: true,
    briefs: [
      {
        topic_id: 'FX-20261226-LEGACY-01',
        date: '2026-12-26',
        blogger_id: 'c-1',
        blogger_name: '林小满',
        mix_bucket: '常青搜索',
        search_core_query: '旧版平铺选题',
        primary_sku_id: 'lrp_b5_plus',
        primary_sku_name: '理肤泉 B5+',
        secondary_skus: ['薇诺娜特护霜'],
        angle_stance: '旧版 flat v2 兼容验证',
        title_directions: ['旧版v2兼容标题'],
        ammo_pack: { benchmark_refs: [] },
      },
    ],
  });

  // Strict v3.0 outbox (2026-12-27)
  writeJson(path.join(fuxiDir, '2026-12-27', 'topics-briefs.json'), {
    schema_version: '3.0',
    generatedAt: '2026-12-27T16:14:09.000Z',
    date: '2026-12-27',
    engineVersion: 'fuxi-v3.0 / VBS-v3.0',
    vertical: 'skincare',
    format: 'image_text',
    commercialMode: 'organic_only',
    qaPassed: true,
    passedGates: '12/12',
    totalBriefs: 5,
    briefs: [
      REAL_V3_BRIEF_CLEAN,
      REAL_V3_BRIEF_GRAY_WITH_NULL_SKU,
      REAL_V3_BRIEF_GRAY_TO_EXCLUDE,
      REAL_V3_BRIEF_UNRATED,
      REAL_V3_BRIEF_FAILED,
    ],
  });

  const prevFuxi = process.env.FUXI_OUTBOX_DIR;
  const prevHermes = process.env.HERMES_OUTBOX_DIR;
  process.env.FUXI_OUTBOX_DIR = fuxiDir;
  process.env.HERMES_OUTBOX_DIR = hermesDir;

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

    const apiJson = async (method, p, body) => {
      const resp = await fetch(`${baseUrl}${p}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = await resp.json().catch(() => null);
      return { status: resp.status, headers: resp.headers, data };
    };

    // 1. Sync imports BOTH legacy v2 (1) and v3.0 (5) cleanly
    const syncRes = await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.data.syncMeta.fuxi.topicsImported, 6);
    assert.equal(syncRes.data.syncMeta.fuxi.unmatchedBloggers.length, 0);

    const legacyTopic = syncRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-20261226-LEGACY-01');
    assert.equal(legacyTopic.fuxiData.schemaVersion, '2.0');
    assert.equal(legacyTopic.fuxiData.primarySkuId, 'lrp_b5_plus');
    assert.equal(legacyTopic.fuxiData.rawBriefV3, undefined);

    const v3Topic1 = syncRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-20261227-V3-01');
    assert.equal(v3Topic1.fuxiData.schemaVersion, '3.0');
    assert.equal(v3Topic1.fuxiData.bloggerId, 'c-1');
    assert.equal(v3Topic1.fuxiData.primarySkuId, 'anessa_gold_milk');
    assert.equal(v3Topic1.fuxiData.contentArchetype, 'myth_bust_correction');
    assert.equal(v3Topic1.fuxiData.ctrHook.coreHook, '防晒放一年真不能涂？');
    assert.equal(v3Topic1.fuxiData.vbsTotal, 95);
    assert.equal(v3Topic1.fuxiData.benchmarkRefs.length, 1);
    assert.ok(v3Topic1.fuxiData.rawBriefV3);

    const v3Topic2 = syncRes.data.contentTopics.find((t) => t.id === 'fuxi-FX-20261227-V3-02');
    assert.equal(v3Topic2.adRiskLevel, 'gray_zone');
    assert.equal(v3Topic2.adReviewStatus, 'pending');
    assert.equal(v3Topic2.fuxiData.requiresManualReview, true);
    assert.equal(v3Topic2.fuxiData.secondarySkuItems.length, 2);
    assert.equal(v3Topic2.fuxiData.secondarySkuItems[0].skuId, null);
    assert.equal(v3Topic2.fuxiData.secondarySkuItems[0].role, 'version_variant');

    // 2. Approve legacy v2 topic -> exported count must stay 0 & skippedLegacy header=1
    const appLegacy = await apiJson('POST', '/api/admin/topics/fuxi-FX-20261226-LEGACY-01/approve', {
      priority: 'P0',
    });
    assert.equal(appLegacy.status, 200);
    const expLegacy = await apiJson('GET', '/api/admin/topics/approved-outbox?date=2026-12-26');
    assert.equal(expLegacy.status, 200);
    assert.equal(expLegacy.data.totalBriefs, 0);
    assert.equal(expLegacy.headers.get('x-showme-skipped-legacy-count'), '1');

    // 3. Approve V3-01 as P0 (was P1) and V3-02 as P1 (was P0 gray_zone -> overrides pending to kept!)
    const app1 = await apiJson('POST', '/api/admin/topics/fuxi-FX-20261227-V3-01/approve', {
      priority: 'P0',
      note: '爆点强优先做',
    });
    assert.equal(app1.status, 200);
    assert.equal(app1.data.topic.status, 'selected');
    assert.equal(app1.data.topic.humanRating.priorityCode, 'P0');
    assert.ok(app1.data.topic.approvedAt);

    const app2 = await apiJson('POST', '/api/admin/topics/fuxi-FX-20261227-V3-02/rate', {
      grade: 'pass',
      note: '人工核验非软广保留',
    });
    assert.equal(app2.status, 200);
    assert.equal(app2.data.topic.status, 'selected');
    assert.equal(app2.data.topic.adReviewStatus, 'kept');
    assert.equal(app2.data.topic.humanRating.priorityCode, 'P1');

    // 4. Rate V3-05 fail & batch exclude remaining gray_zone (V3-03 only; V3-02 already kept!)
    const failRes = await apiJson('POST', '/api/admin/topics/fuxi-FX-20261227-V3-05/rate', {
      grade: 'fail',
      note: '不合适',
    });
    assert.equal(failRes.status, 200);
    assert.equal(failRes.data.topic.status, 'archived');

    const exclRes = await apiJson('POST', '/api/admin/topics/ad-review/batch-exclude-gray', {
      date: '2026-12-27',
    });
    assert.equal(exclRes.status, 200);
    assert.equal(exclRes.data.excludedCount, 1);
    assert.deepEqual(exclRes.data.excludedIds, ['fuxi-FX-20261227-V3-03']);

    // 5. Re-sync preserves approvals, ratings, and adReviewStatus
    const resync = await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(resync.status, 200);
    const reV1 = resync.data.contentTopics.find((t) => t.id === 'fuxi-FX-20261227-V3-01');
    assert.equal(reV1.humanRating.priorityCode, 'P0');
    assert.ok(reV1.approvedAt);
    const reV2 = resync.data.contentTopics.find((t) => t.id === 'fuxi-FX-20261227-V3-02');
    assert.equal(reV2.adReviewStatus, 'kept');

    // 6. Export pure v3.0 approved-outbox for 2026-12-27
    const exp = await apiJson('GET', '/api/admin/topics/approved-outbox?date=2026-12-27');
    assert.equal(exp.status, 200);
    assert.equal(exp.headers.get('x-showme-approved-count'), '2');
    assert.equal(exp.headers.get('x-showme-skipped-legacy-count'), '0');
    assert.deepEqual(Object.keys(exp.data).sort(), [
      'briefs',
      'commercialMode',
      'date',
      'engineVersion',
      'format',
      'generatedAt',
      'passedGates',
      'qaPassed',
      'schema_version',
      'totalBriefs',
      'vertical',
    ]);
    assert.equal(exp.data.schema_version, '3.0');
    assert.equal(exp.data.qaPassed, true);
    assert.equal(exp.data.totalBriefs, 2);
    assert.deepEqual(
      exp.data.briefs.map((b) => b.topic_id),
      ['FX-20261227-V3-01', 'FX-20261227-V3-02']
    );
    assert.equal(exp.data.briefs[0].production.priority, 'P0');
    assert.equal(exp.data.briefs[1].production.priority, 'P1');
    assert.equal(exp.data.briefs[1].product_and_ammo.secondary_skus[0].sku_id, null);
    assert.deepEqual(findForbiddenKeys(exp.data), []);
  } finally {
    await app.close();
    if (prevFuxi === undefined) delete process.env.FUXI_OUTBOX_DIR;
    else process.env.FUXI_OUTBOX_DIR = prevFuxi;
    if (prevHermes === undefined) delete process.env.HERMES_OUTBOX_DIR;
    else process.env.HERMES_OUTBOX_DIR = prevHermes;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
