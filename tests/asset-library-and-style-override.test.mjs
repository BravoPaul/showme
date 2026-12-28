import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { syncExternalResults } from '../server/services/externalResultsSyncService.mjs';

function makeTmpWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-asset-lib-'));
  const fuxiOutboxDir = path.join(dir, 'fuxi-outbox');
  const hermesOutboxDir = path.join(dir, 'hermes-outbox');
  const skuPath = path.join(dir, 'sku-master.json');
  const dbPath = path.join(dir, 'db.json');

  // Seed Fuxi SKU catalog
  fs.writeFileSync(
    skuPath,
    JSON.stringify({
      schema_version: '1.0',
      updatedAt: '2026-12-28T06:00:00Z',
      records: [
        {
          sku_id: 'zhiben_cleanser',
          brand: '至本',
          canonical_name: '舒颜修护洁面乳',
          aliases: ['至本洁面'],
          track_id: 'skincare',
          category_l2: '洁面',
          price_tier: '平价<150',
          has_acid: false,
          refresh_tier: 'A',
          status: 'active',
          local_asset_status: 'ready',
          verified_pain_points: ['油皮洗后假滑'],
          real_buying_questions: ['晨间洁面够吗'],
          version_controversy: [],
        },
        {
          sku_id: 'to_azelaic_10',
          brand: 'The Ordinary',
          canonical_name: '10% 壬二酸悬浮液',
          aliases: ['TO壬二酸'],
          track_id: 'skincare',
          category_l2: '面部精华',
          price_tier: '平价<150',
          has_acid: true,
          refresh_tier: 'S',
          status: 'active',
          local_asset_status: 'missing',
          verified_pain_points: ['搓泥严重'],
          real_buying_questions: ['红痘印能厚涂吗'],
          version_controversy: [],
        },
      ],
    }),
    'utf8'
  );

  // Seed Hermes style-library with 2 curated + 1 auto-imported placeholder + 1 single-note
  const libDir = path.join(hermesOutboxDir, 'style-library');
  fs.mkdirSync(libDir, { recursive: true });
  fs.writeFileSync(
    path.join(libDir, 'index.json'),
    JSON.stringify({
      schemaVersion: '2.0.0',
      generatedAt: '2026-12-28T06:00:00Z',
      styles: [
        {
          styleId: 'zhenhuan_memo_review',
          routeId: 'zhenhuan_memo_review',
          name: '甄嬛 · 备忘录测评',
          summary: '精学备忘录',
          sourceKind: 'blogger',
          benchmarkXhsUserId: '633e364600000000180289e0',
          benchmarkNickname: '懂成分的甄嬛（活人版）',
          topicArchetypes: ['general_review'],
          coverLayoutKind: 'memo_headline_hero',
          innerLayoutKind: 'memo_sections',
          requiresSku: false,
          slideCountRange: [2, 6],
          previews: ['styles/zhenhuan_memo_review/01-cover.jpg'],
          contactSheet: 'styles/zhenhuan_memo_review/contact-sheet.jpg',
        },
        {
          styleId: 'forreals_quadrant_matrix',
          routeId: 'forreals_quadrant_matrix',
          name: 'ForReals · 四象限矩阵',
          summary: '精学四象限',
          sourceKind: 'blogger',
          benchmarkXhsUserId: '67e66a63000000000e01df84',
          benchmarkNickname: 'ForReals',
          topicArchetypes: ['brand_tier_rank'],
          coverLayoutKind: 'quadrant_matrix',
          innerLayoutKind: 'packshot_monologue',
          requiresSku: true,
          slideCountRange: [3, 6],
          previews: ['styles/forreals_quadrant_matrix/01-cover.jpg'],
          contactSheet: 'styles/forreals_quadrant_matrix/contact-sheet.jpg',
        },
        {
          styleId: 'showme_laweitang_imported',
          routeId: 'showme_laweitang_imported',
          name: '半糖 · ShowMe 导入风格',
          summary: '占位垃圾模板',
          sourceKind: 'blogger',
          benchmarkXhsUserId: '582341fb6a6a693664580675',
          benchmarkNickname: '半糖',
          topicArchetypes: ['general_review'],
          requiresSku: false,
          previews: [],
        },
        {
          styleId: 'note_00140196f9',
          routeId: 'note_00140196f9',
          name: '单篇拆解',
          summary: '单篇爆帖',
          sourceKind: 'single_note',
          benchmarkXhsUserId: null,
          benchmarkNickname: null,
          topicArchetypes: ['help_seek'],
          requiresSku: false,
          previews: [],
        },
      ],
    }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(libDir, 'curated-manifest.json'),
    JSON.stringify({
      schemaVersion: '1.0',
      generatedAt: '2026-12-28T06:00:00Z',
      totalCuratedBloggers: 2,
      totalCuratedStyles: 2,
      curatedStyleIds: ['zhenhuan_memo_review', 'forreals_quadrant_matrix'],
      exampleNotesByStyleId: {
        forreals_quadrant_matrix: {
          noteId: '6ab4e02d000000001500e206',
          noteUrl: 'https://www.xiaohongshu.com/explore/6ab4e02d000000001500e206',
          authorNickname: 'ForReals',
          title: '一图告诉你优斐斯不同浓度怎么选？',
          body: '真实完整正文内容',
          tags: ['优斐斯', '传明酸'],
          likes: 843,
          collected: 500,
          comments: 30,
          createDate: '2026-11-01',
          slideCount: 4,
          slides: [
            'styles/forreals_quadrant_matrix/example-note/slide-01.jpg',
            'styles/forreals_quadrant_matrix/example-note/slide-02.jpg',
            'styles/forreals_quadrant_matrix/example-note/slide-03.jpg',
            'styles/forreals_quadrant_matrix/example-note/slide-04.jpg',
          ],
        },
      },
    }),
    'utf8'
  );

  // Seed a v3.0 Fuxi outbox brief for re-sync preservation test
  const dateDir = path.join(fuxiOutboxDir, '2026-12-28');
  fs.mkdirSync(dateDir, { recursive: true });
  const sampleBrief = {
    schema_version: '3.0',
    topic_id: 'FX-20261228-B01-01',
    production: {
      date: '2026-12-28',
      blogger_id: 'c-1',
      blogger_name: '测试博主',
      track_id: 'ingredient_nerd',
      priority: 'P1',
      slot_role: 'positioning_anchor',
      vertical: 'skincare',
      format: 'image_text',
      commercial_mode: 'organic_only',
      effective_keywords: ['成分党'],
      dynamic_keywords_used: ['壬二酸'],
    },
    topic_and_hook: {
      content_archetype: 'single_sku_deep_review',
      interaction_goal: 'save_utility',
      mix_bucket: '干货拆解',
      viral_mechanism: '反常识纠偏',
      search_core_query: '壬二酸用法',
      core_angle: '壬二酸搓泥怎么办',
      angle_stance: '理性建议',
      core_thesis: '局部点涂并做好保湿打底可缓解搓泥。',
      persona_fit_reason: '贴合成分党定位',
      title_directions: ['壬二酸总搓泥？3招搞定'],
      ctr_hook: {
        trigger_type: 'single_product_verdict',
        core_hook: '壬二酸别再全脸糊！',
        sub_hook: '3步告别搓泥',
        must_show_entities: ['10% 壬二酸悬浮液'],
        no_face_adapted: true,
        source_hook_pattern: '纠偏',
      },
    },
    product_and_ammo: {
      primary_sku: { sku_id: 'to_azelaic_10', name: '10% 壬二酸悬浮液', brand: 'The Ordinary', category: '面部精华', price_tier: '平价<150' },
      secondary_skus: [],
      ammo_pack: { verified_pain_points: ['搓泥'], version_controversy: [], real_reader_questions: ['能叠涂吗'], benchmark_refs: [] },
    },
    boundaries: {
      compliance_notes: '无广',
      shooting_boundaries: { no_face: true, home_only: true, allow_hands_or_desk_realshot: true, avoid_acid: false, hard_rules: [] },
      boundary_check_note: 'ok',
    },
    audit_meta: {
      vbs_v3: { total: 80, E: 8, H: 8, S: 8, I: 8, P: 8, M: 8 },
      ad_risk: { level: 'clean', score: 0, reasons: [], requires_manual_review: false },
      query_evidence: { source: 'test', search_note_count_30d: 100, supply_band: 'sweet', top1_likes: 500, top1_slr: 0.5, top5_median_slr: 0.4, paid_rate_top5: 0.1, lowfan_hit_500: true },
      history_dedup_check: { checked_history_count: 10, max_title_similarity: 0.1, last_same_sku_days_ago: 30, conclusion: 'pass' },
      target_gates: { likes_target: '>=100', wcm_gate: '>=1.5', slr_or_comment_gate: '>=0.4' },
      evidence_refs: [],
    },
  };
  fs.writeFileSync(
    path.join(dateDir, 'topics-briefs.json'),
    JSON.stringify({
      schema_version: '3.0',
      generatedAt: '2026-12-28T06:00:00Z',
      date: '2026-12-28',
      engineVersion: 'fuxi-v3.0',
      vertical: 'skincare',
      format: 'image_text',
      commercialMode: 'organic_only',
      qaPassed: true,
      passedGates: '12/12',
      totalBriefs: 1,
      briefs: [sampleBrief],
    }),
    'utf8'
  );

  // Seed DB
  fs.writeFileSync(
    dbPath,
    JSON.stringify({
      schemaVersion: 6,
      organizations: [{ id: 'org-a', name: 'Org A' }],
      adminUsers: [{ id: 'admin-super', username: 'super', role: 'super_admin', displayName: 'Super', allowedOrgIds: [] }],
      creators: [
        {
          id: 'c-1',
          name: '测试博主',
          orgId: 'org-a',
          accountType: 'human',
          benchmarkAccounts: [{ xhsUserId: '67e66a63000000000e01df84', nickname: 'ForReals' }],
        },
      ],
      contentTopics: [],
      xhsPosts: [],
    }),
    'utf8'
  );

  return {
    dir,
    dbPath,
    skuPath,
    fuxiOutboxDir,
    hermesOutboxDir,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('asset library API filters junk templates, pins creator benchmarks, filters SKUs, and passes operator_override cleanly', async () => {
  const env = makeTmpWorkspace();
  const prevSkuEnv = process.env.FUXI_SKU_CATALOG_PATH;
  const prevFuxiOutbox = process.env.FUXI_OUTBOX_DIR;
  const prevHermesOutbox = process.env.HERMES_OUTBOX_DIR;
  process.env.FUXI_SKU_CATALOG_PATH = env.skuPath;
  process.env.FUXI_OUTBOX_DIR = env.fuxiOutboxDir;
  process.env.HERMES_OUTBOX_DIR = env.hermesOutboxDir;

  const app = createAppServer({ dbPath: env.dbPath, startSchedulers: false });
  try {
    // Sync the v3.0 topic in
    syncExternalResults(app.store.getDb(), { saveDb: () => app.store.save() });

    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const token = signAdminToken({ id: 'admin-super', username: 'super', role: 'super_admin' });
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    // Unauth -> 401
    assert.equal((await fetch(`${base}/api/admin/asset-library/skus`)).status, 401);

    // SKUs filter
    const allSkus = await (await fetch(`${base}/api/admin/asset-library/skus`, { headers })).json();
    assert.equal(allSkus.totalCount, 2);
    const acidSkus = await (await fetch(`${base}/api/admin/asset-library/skus?hasAcid=true`, { headers })).json();
    assert.equal(acidSkus.filteredCount, 1);
    assert.equal(acidSkus.items[0].skuId, 'to_azelaic_10');

    // Curated templates ONLY (no showme_*_imported, no note_00140196f9) + creator benchmark pinned first!
    const tplRes = await (await fetch(`${base}/api/admin/asset-library/templates?creatorId=c-1`, { headers })).json();
    assert.equal(tplRes.totalCount, 2);
    assert.deepEqual(
      tplRes.items.map((x) => x.styleId),
      ['forreals_quadrant_matrix', 'zhenhuan_memo_review'] // ForReals pinned first for c-1!
    );
    assert.equal(tplRes.items[0].isCreatorBenchmark, true);
    assert.equal(tplRes.items[0].coverPreviewUrl, '/hermes-media/style-library/styles/forreals_quadrant_matrix/example-note/slide-01.jpg');
    assert.equal(tplRes.items[0].exampleNote.slideCount, 4);
    assert.equal(tplRes.items[0].exampleNote.slideUrls.length, 4);
    assert.equal(tplRes.items[0].exampleNote.title, '一图告诉你优斐斯不同浓度怎么选？');
    assert.equal(tplRes.items[0].exampleNote.body, '真实完整正文内容');
    assert.equal(tplRes.items[0].exampleNote.likes, 843);

    const topicId = 'fuxi-FX-20261228-B01-01';

    // Reject auto-imported placeholder template
    const badRes = await fetch(`${base}/api/admin/topics/${topicId}/preferred-style`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ styleId: 'showme_laweitang_imported' }),
    });
    assert.equal(badRes.status, 400);

    // Reject single-note template
    const badSingle = await fetch(`${base}/api/admin/topics/${topicId}/preferred-style`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ styleId: 'note_00140196f9' }),
    });
    assert.equal(badSingle.status, 400);

    // Set valid curated style
    const setRes = await fetch(`${base}/api/admin/topics/${topicId}/preferred-style`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ styleId: 'forreals_quadrant_matrix' }),
    });
    assert.equal(setRes.status, 200);
    const setJson = await setRes.json();
    assert.equal(setJson.topic.preferredStyle.styleId, 'forreals_quadrant_matrix');
    assert.equal(setJson.topic.preferredStyle.requiresSku, true);

    // Re-sync Fuxi outbox -> preferredStyle must be preserved!
    syncExternalResults(app.store.getDb(), { saveDb: () => app.store.save() });
    const afterResync = app.store.getDb().contentTopics.find((t) => t.id === topicId);
    assert.equal(afterResync.preferredStyle.styleId, 'forreals_quadrant_matrix');

    // Approve topic and verify approved-outbox carries operator_override (NO forbidden legacy keys!)
    const appr = await fetch(`${base}/api/admin/topics/${topicId}/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ priority: 'P0' }),
    });
    assert.equal(appr.status, 200);

    const outbox1 = await (await fetch(`${base}/api/admin/topics/approved-outbox?date=2026-12-28`, { headers })).json();
    assert.equal(outbox1.briefs.length, 1);
    assert.equal(outbox1.briefs[0].operator_override.style_id, 'forreals_quadrant_matrix');
    assert.equal('recommended_template' in outbox1.briefs[0], false);

    // Clear preferred style -> operator_override omitted!
    const clr = await fetch(`${base}/api/admin/topics/${topicId}/preferred-style`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ styleId: null }),
    });
    assert.equal(clr.status, 200);
    const outbox2 = await (await fetch(`${base}/api/admin/topics/approved-outbox?date=2026-12-28`, { headers })).json();
    assert.equal(outbox2.briefs[0].operator_override, undefined);
  } finally {
    await app.close();
    if (prevSkuEnv === undefined) delete process.env.FUXI_SKU_CATALOG_PATH;
    else process.env.FUXI_SKU_CATALOG_PATH = prevSkuEnv;
    if (prevFuxiOutbox === undefined) delete process.env.FUXI_OUTBOX_DIR;
    else process.env.FUXI_OUTBOX_DIR = prevFuxiOutbox;
    if (prevHermesOutbox === undefined) delete process.env.HERMES_OUTBOX_DIR;
    else process.env.HERMES_OUTBOX_DIR = prevHermesOutbox;
    env.cleanup();
  }
});
