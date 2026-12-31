import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { parseBenchmarkBloggerLink } from '../server/services/sharedProfileService.mjs';
import {
  setShortUrlResolverForMonitor,
  resetShortUrlResolverForMonitor,
} from '../server/services/huitunClientService.mjs';
import {
  rankTopicsForPicker,
  resolveGroupTop1TopicId,
} from '../src/components/ops/topicRanking.ts';
import {
  parseBenchmarkBloggerLink as parseBenchmarkBloggerLinkFe,
} from '../src/components/ops/utils.ts';
import {
  compareBatchIdsDesc,
  getTopicHistoryVersions,
  selectLatestPostsPerTopic,
} from '../src/components/ops/xhsPostHelpers.ts';
import { applyJsonPatchSafe, detectDroppedPatchPaths } from '../server/services/noteRegenService.mjs';
import { NoteIRSchema } from '../server/renderer/hermes-core.mjs';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

test('benchmark link validator rejects names, bare IDs, and note URLs; accepts profile URLs & share links', () => {
  for (const fn of [parseBenchmarkBloggerLink, parseBenchmarkBloggerLinkFe]) {
    // Reject bare name / handle / numeric redId / empty / note link
    assert.equal(fn('').ok, false);
    assert.equal(fn('在野的护肤日历').ok, false);
    assert.equal(fn('@在野的护肤日历').ok, false);
    assert.equal(fn('26298171083').ok, false);
    assert.equal(fn('https://www.xiaohongshu.com/explore/67890abcdef1234567890abc').ok, false);
    assert.equal(fn('https://www.xiaohongshu.com/discovery/item/67890abcdef1234567890abc').ok, false);
    assert.equal(
      fn('https://www.xiaohongshu.com/user/profile/637a5010000000001f01afad/67890abcdef1234567890abc').ok,
      false
    );
    assert.equal(fn('https://example.com/user/123').ok, false);

    // Accept profile URL (including share text wrapper)
    const p1 = fn(
      '快来看这个博主 https://www.xiaohongshu.com/user/profile/637a5010000000001f01afad?xsec_token=abc 复制打开小红书'
    );
    assert.equal(p1.ok, true);
    assert.equal(p1.xhsUserId, '637a5010000000001f01afad');
    assert.equal(p1.isShortLink, false);
    assert.match(p1.profileUrl, /^https:\/\/www\.xiaohongshu\.com\/user\/profile\/637a5010000000001f01afad/);

    // Accept bare domain profile URL
    const p2 = fn('www.xiaohongshu.com/user/profile/637a5010000000001f01afad');
    assert.equal(p2.ok, true);
    assert.equal(p2.profileUrl, 'https://www.xiaohongshu.com/user/profile/637a5010000000001f01afad');

    // Accept xhslink short link
    const p3 = fn('分享主页 http://xhslink.com/m/AbCdEf123 快来看看');
    assert.equal(p3.ok, true);
    assert.equal(p3.isShortLink, true);
    assert.equal(p3.profileUrl, 'http://xhslink.com/m/AbCdEf123');
  }
});

test('topicRanking resolveGroupTop1TopicId and rankTopicsForPicker surface pre-generated *-01 first', () => {
  const topics = [
    {
      id: 'fuxi-FX-20261231-B01-03',
      externalTopicId: 'FX-20261231-B01-03',
      creatorId: 'c-1',
      topicDateStr: '2026-12-31',
      status: 'candidate',
      adRiskLevel: 'clean',
      priority: 'P0',
      fuxiData: { date: '2026-12-31', priority: 'P0', adRiskLevel: 'clean', vbsTotal: 95 },
    },
    {
      id: 'fuxi-FX-20261231-B01-02',
      externalTopicId: 'FX-20261231-B01-02',
      creatorId: 'c-1',
      topicDateStr: '2026-12-31',
      status: 'candidate',
      adRiskLevel: 'clean',
      priority: 'P0',
      fuxiData: { date: '2026-12-31', priority: 'P0', adRiskLevel: 'clean', vbsTotal: 90 },
    },
    {
      id: 'fuxi-FX-20261231-B01-01',
      externalTopicId: 'FX-20261231-B01-01',
      creatorId: 'c-1',
      topicDateStr: '2026-12-31',
      status: 'candidate',
      adRiskLevel: 'clean',
      priority: 'P0',
      fuxiData: { date: '2026-12-31', priority: 'P0', adRiskLevel: 'clean', vbsTotal: 91 },
    },
  ];

  const preSet = new Set(['fuxi-FX-20261231-B01-01']);
  assert.equal(resolveGroupTop1TopicId(topics, preSet), 'fuxi-FX-20261231-B01-01');
  assert.equal(
    rankTopicsForPicker(topics, preSet).map((t) => t.id)[0],
    'fuxi-FX-20261231-B01-01'
  );
  // Even after skipping *-01 and approving *-03, intrinsic top1 remains *-01
  const mutated = topics.map((t) =>
    t.id === 'fuxi-FX-20261231-B01-01'
      ? { ...t, opsSkipped: true }
      : t.id === 'fuxi-FX-20261231-B01-03'
        ? { ...t, status: 'selected', humanRating: { grade: 'good' } }
        : t
  );
  assert.equal(resolveGroupTop1TopicId(mutated, preSet), 'fuxi-FX-20261231-B01-01');
});

test('selectLatestPostsPerTopic keeps incremental superseded blogger batches and compares batch versions numerically', () => {
  assert.ok(compareBatchIdsDesc('2026-12-31/v10', '2026-12-31/v8') < 0);
  const posts = [
    { id: 'p-b01-v3', sourceType: 'hermes_outbox', creatorId: 'c1', externalTopicId: 'FX-20261231-B01-01', hermesMeta: { batchId: '2026-12-31/v3', batchStatus: 'superseded' } },
    { id: 'p-b05-v6', sourceType: 'hermes_outbox', creatorId: 'c5', externalTopicId: 'FX-20261231-B05-01', hermesMeta: { batchId: '2026-12-31/v6', batchStatus: 'superseded' } },
    { id: 'p-b05-v8', sourceType: 'hermes_outbox', creatorId: 'c5', externalTopicId: 'FX-20261231-B05-01', hermesMeta: { batchId: '2026-12-31/v8', batchStatus: 'active' } },
    { id: 'p-b05-v10', sourceType: 'hermes_outbox', creatorId: 'c5', externalTopicId: 'FX-20261231-B05-01', hermesMeta: { batchId: '2026-12-31/v10', batchStatus: 'active' } },
    { id: 'p-revoked', sourceType: 'hermes_outbox', creatorId: 'c2', externalTopicId: 'FX-20261231-B02-01', hermesMeta: { batchId: '2026-12-31/v4', batchStatus: 'revoked' } },
  ];
  const latest = selectLatestPostsPerTopic(posts).map((p) => p.id).sort();
  assert.deepEqual(latest, ['p-b01-v3', 'p-b05-v10']);

  const vers = getTopicHistoryVersions(posts, posts[3]);
  assert.deepEqual(
    vers.map((v) => ({ label: v.label, batchId: v.batchId, isOriginal: v.isOriginal, isLatest: v.isLatest })),
    [
      { label: 'V1', batchId: '2026-12-31/v6', isOriginal: true, isLatest: false },
      { label: 'V2', batchId: '2026-12-31/v8', isOriginal: false, isLatest: false },
      { label: 'V3', batchId: '2026-12-31/v10', isOriginal: false, isLatest: true },
    ]
  );
});

test('applyJsonPatchSafe enforces immutability and prototype-pollution safety; NoteIRSchema rejects bad types', () => {
  const sample = { noteId: 'N1', title: '原标题', slides: [{ id: 's1', text: '把疑似去掉' }], nested: { a: 1 } };
  const patched = applyJsonPatchSafe(sample, [
    { op: 'replace', path: '/slides/0/text', value: '去掉之后' },
    { op: 'replace', path: '/nested/a', value: 2 },
  ]);
  assert.equal(patched.appliedCount, 2);
  assert.equal(patched.doc.slides[0].text, '去掉之后');
  assert.equal(sample.slides[0].text, '把疑似去掉'); // original immutable
  assert.throws(() => applyJsonPatchSafe(sample, [{ op: 'replace', path: '/noteId', value: 'N2' }]));
  assert.throws(() => applyJsonPatchSafe(sample, [{ op: 'add', path: '/__proto__/polluted', value: true }]));
  assert.equal(NoteIRSchema.safeParse({ title: 'missing required fields' }).success, false);
  assert.deepEqual(
    detectDroppedPatchPaths(
      [
        { op: 'replace', path: '/slides/0/text', value: 'ok' },
        { op: 'add', path: '/slides/0/unknownFontSize', value: 64 },
      ],
      patched.doc
    ),
    ['/slides/0/unknownFontSize']
  );
});

test('end-to-end: benchmark URL enforcement, non-top1 wait notice, and regen queue auto-complete on sync', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-bm-regen-'));
  const dbPath = path.join(root, 'db.json');
  const fuxiDir = path.join(root, 'fuxi-outbox');
  const hermesDir = path.join(root, 'hermes-outbox');
  fs.mkdirSync(fuxiDir, { recursive: true });
  fs.mkdirSync(hermesDir, { recursive: true });

  const prevFuxi = process.env.FUXI_OUTBOX_DIR;
  const prevHermes = process.env.HERMES_OUTBOX_DIR;
  process.env.FUXI_OUTBOX_DIR = fuxiDir;
  process.env.HERMES_OUTBOX_DIR = hermesDir;

  const imgBuf = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
  ]);
  const imgSha = sha256(imgBuf);

  function writeHermesBatch(versionTag, status, noteId, title, extraBody = '') {
    const batchId = `2026-12-31/${versionTag}`;
    const batchDir = path.join(hermesDir, '2026-12-31', versionTag);
    const noteDir = path.join(batchDir, 'notes', noteId);
    const slidePath = path.join(noteDir, 'slides', '01.jpg');
    fs.mkdirSync(path.dirname(slidePath), { recursive: true });
    fs.writeFileSync(slidePath, imgBuf);
    const noteRaw = Buffer.from(
      JSON.stringify(
        {
          schemaVersion: '1.0.0',
          batchId,
          publishDate: '2026-12-31',
          generatedDate: '2026-12-31',
          versionTag,
          runTag: `top1-${versionTag}`,
          noteId,
          topicId: 'FX-20261231-B01-01',
          blogger: { id: 'c-1', code: 'B01', name: '林小满' },
          publish: {
            title,
            altTitles: [],
            bodyText: `正文内容${extraBody}\n\n#护肤[话题]#`,
            hashtags: ['护肤'],
            suggestedSlot: '18:30',
            aiSkuCount: 0,
          },
          slides: [{ index: 1, path: 'slides/01.jpg', width: 1080, height: 1440, bytes: imgBuf.length, sha256: imgSha }],
          tracking: { variantRole: 'A', subVariant: 'zhenhuan_memo_review' },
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
        noteId,
        topicId: 'FX-20261231-B01-01',
        bloggerId: 'c-1',
        bloggerCode: 'B01',
        bloggerName: '林小满',
        title,
        noteJsonPath: `notes/${noteId}/note.json`,
        noteJsonSha256: sha256(noteRaw),
        slides: [
          {
            index: 1,
            path: `notes/${noteId}/slides/01.jpg`,
            width: 1080,
            height: 1440,
            bytes: imgBuf.length,
            sha256: imgSha,
          },
        ],
      },
    ];
    const contentSha256 = sha256(Buffer.from(JSON.stringify(manifestNotes)));
    writeJson(path.join(batchDir, 'manifest.json'), {
      schemaVersion: '1.0.0',
      batchId,
      publishDate: '2026-12-31',
      generatedDate: '2026-12-31',
      versionTag,
      runTag: `top1-${versionTag}`,
      contentSha256,
      notes: manifestNotes,
    });
    return {
      batchId,
      publishDate: '2026-12-31',
      generatedDate: '2026-12-31',
      versionTag,
      runTag: `top1-${versionTag}`,
      status,
      contentSha256,
      manifestPath: path.posix.join('2026-12-31', versionTag, 'manifest.json'),
    };
  }

  writeJson(path.join(fuxiDir, '2026-12-31', 'topics-briefs.json'), {
    schema_version: '3.0',
    generatedAt: '2026-12-31T08:00:00.000Z',
    date: '2026-12-31',
    qaPassed: true,
    briefs: [
      {
        schema_version: '3.0',
        topic_id: 'FX-20261231-B01-01',
        production: {
          date: '2026-12-31',
          blogger_id: 'c-1',
          blogger_name: '林小满',
          track_id: 'oily_acne',
          priority: 'P0',
          slot_role: 'positioning_anchor',
          vertical: 'skincare',
          format: 'image_text',
          commercial_mode: 'organic_only',
          effective_keywords: [],
          dynamic_keywords_used: [],
        },
        topic_and_hook: {
          content_archetype: 'myth_bust_correction',
          interaction_goal: 'comment_debate',
          mix_bucket: '常青搜索',
          viral_mechanism: '辟谣',
          search_core_query: 'Top1选题词',
          core_angle: 'Top1切口',
          angle_stance: '克制',
          core_thesis: '核心观点1',
          persona_fit_reason: '匹配',
          title_directions: ['Top1 选题标题'],
          ctr_hook: {
            trigger_type: 'fear_myth_bust',
            core_hook: '钩子1',
            sub_hook: '副钩子',
            must_show_entities: ['单品A'],
            no_face_adapted: true,
            source_hook_pattern: 'pattern',
          },
        },
        product_and_ammo: {
          primary_sku: { sku_id: 'sku_a', name: '单品A', brand: 'A', category: '洁面', price_tier: 'mid' },
          secondary_skus: [],
          ammo_pack: { verified_pain_points: [], version_controversy: [], real_reader_questions: [], benchmark_refs: [] },
        },
        boundaries: {
          compliance_notes: '',
          shooting_boundaries: { no_face: true, home_only: true, allow_hands_or_desk_realshot: true, avoid_acid: false, hard_rules: [] },
          boundary_check_note: 'ok',
        },
        audit_meta: {
          vbs_v3: { total: 90, E: 20, H: 18, S: 18, I: 14, P: 10, M: 10 },
          ad_risk: { level: 'clean', score: 0, reasons: [], requires_manual_review: false },
          query_evidence: { source: 'viral', search_note_count_30d: null, supply_band: 'u', top1_likes: 100, top1_slr: 0.5, top5_median_slr: 0.5, paid_rate_top5: 0, lowfan_hit_500: false },
          history_dedup_check: { checked_history_count: 1, max_title_similarity: 0, last_same_sku_days_ago: null, conclusion: 'ok' },
          target_gates: { likes_target: '>=500', wcm_gate: '>=2x', slr_or_comment_gate: 'ok' },
          evidence_refs: [],
        },
      },
      {
        schema_version: '3.0',
        topic_id: 'FX-20261231-B01-02',
        production: {
          date: '2026-12-31',
          blogger_id: 'c-1',
          blogger_name: '林小满',
          track_id: 'oily_acne',
          priority: 'P0',
          slot_role: 'wild_viral_breakout',
          vertical: 'skincare',
          format: 'image_text',
          commercial_mode: 'organic_only',
          effective_keywords: [],
          dynamic_keywords_used: [],
        },
        topic_and_hook: {
          content_archetype: 'myth_bust_correction',
          interaction_goal: 'comment_debate',
          mix_bucket: '爆款',
          viral_mechanism: '辟谣',
          search_core_query: '非Top1选题词',
          core_angle: '非Top1切口',
          angle_stance: '克制',
          core_thesis: '核心观点2',
          persona_fit_reason: '匹配',
          title_directions: ['非 Top1 选题标题'],
          ctr_hook: {
            trigger_type: 'fear_myth_bust',
            core_hook: '钩子2',
            sub_hook: '副钩子',
            must_show_entities: ['单品B'],
            no_face_adapted: true,
            source_hook_pattern: 'pattern',
          },
        },
        product_and_ammo: {
          primary_sku: { sku_id: 'sku_b', name: '单品B', brand: 'B', category: '精华', price_tier: 'mid' },
          secondary_skus: [],
          ammo_pack: { verified_pain_points: [], version_controversy: [], real_reader_questions: [], benchmark_refs: [] },
        },
        boundaries: {
          compliance_notes: '',
          shooting_boundaries: { no_face: true, home_only: true, allow_hands_or_desk_realshot: true, avoid_acid: false, hard_rules: [] },
          boundary_check_note: 'ok',
        },
        audit_meta: {
          vbs_v3: { total: 96, E: 22, H: 19, S: 19, I: 16, P: 10, M: 10 },
          ad_risk: { level: 'clean', score: 0, reasons: [], requires_manual_review: false },
          query_evidence: { source: 'viral', search_note_count_30d: null, supply_band: 'u', top1_likes: 100, top1_slr: 0.5, top5_median_slr: 0.5, paid_rate_top5: 0, lowfan_hit_500: false },
          history_dedup_check: { checked_history_count: 1, max_title_similarity: 0, last_same_sku_days_ago: null, conclusion: 'ok' },
          target_gates: { likes_target: '>=500', wcm_gate: '>=2x', slr_or_comment_gate: 'ok' },
          evidence_refs: [],
        },
      },
    ],
  });

  const b1 = writeHermesBatch('v1', 'active', 'HM-B01-01A-V1', '预生成Top1初版');
  writeJson(path.join(hermesDir, 'index.json'), { schemaVersion: '1.0.0', batches: [b1] });

  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  try {
    const db = app.store.getDb();
    const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin');
    const token = signAdminToken(superAdmin);
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const apiJson = async (method, urlPath, body) => {
      const r = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, data: await r.json().catch(() => null) };
    };

    // 1. Benchmark validation: bare name / note link rejected; short link pointing to note rejected; profile URL accepted
    assert.equal(
      (await apiJson('PATCH', '/api/admin/creators/c-1/monitoring', {
        benchmarkAccounts: [{ id: 'bm1', nickname: '在野', rawInput: '在野' }],
      })).status,
      400
    );
    assert.equal(
      (await apiJson('PATCH', '/api/admin/creators/c-1', {
        benchmarkAccounts: [{ id: 'bm1', nickname: '在野', rawInput: 'https://www.xiaohongshu.com/explore/67890abcdef1234567890abc' }],
      })).status,
      400
    );
    setShortUrlResolverForMonitor(async (u) => {
      if (u.includes('note123')) {
        return { finalUrl: 'https://www.xiaohongshu.com/explore/67890abcdef1234567890abc', xhsNoteId: '67890abcdef1234567890abc', xhsUserId: '' };
      }
      return { finalUrl: 'https://www.xiaohongshu.com/user/profile/637a5010000000001f01afad', xhsUserId: '637a5010000000001f01afad', xhsNoteId: '' };
    });
    assert.equal(
      (await apiJson('PATCH', '/api/admin/creators/c-1/monitoring', {
        benchmarkAccounts: [{ id: 'bm_note', nickname: '误贴笔记', rawInput: 'https://xhslink.com/m/note123' }],
        asyncCrawl: true,
      })).status,
      400
    );
    const shortOk = await apiJson('PATCH', '/api/admin/creators/c-1/monitoring', {
      benchmarkAccounts: [{ id: 'bm_ok', nickname: '', rawInput: 'https://xhslink.com/m/profile999' }],
      asyncCrawl: true,
    });
    assert.equal(shortOk.status, 200);
    assert.equal(shortOk.data.creator.benchmarkAccounts[0].xhsUserId, '637a5010000000001f01afad');
    assert.equal(
      shortOk.data.creator.benchmarkAccounts[0].profileUrl,
      'https://www.xiaohongshu.com/user/profile/637a5010000000001f01afad'
    );
    const snap = await apiJson('GET', '/api/admin/shared-profiles');
    assert.equal(snap.status, 200);
    const c1Snap = snap.data.snapshot.account_profiles.find((a) => a.account_id === 'c-1');
    assert.equal(
      c1Snap.benchmark_accounts[0].profile_url,
      'https://www.xiaohongshu.com/user/profile/637a5010000000001f01afad'
    );

    // 2. Sync Fuxi topics & pre-generated Hermes Top 1 note
    const sync1 = await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(sync1.status, 200);
    assert.equal(sync1.data.syncMeta.fuxi.topicsImported, 2);
    assert.equal(sync1.data.syncMeta.hermes.notesImported, 1);

    // 3. Approving non-Top 1 topic returns waitNotice; approving Top 1 returns hasPreGeneratedNote=true
    const appNonTop1 = await apiJson('POST', '/api/admin/topics/fuxi-FX-20261231-B01-02/approve', {
      priority: 'P0',
    });
    assert.equal(appNonTop1.status, 200);
    assert.equal(appNonTop1.data.selectionMeta.isTop1, false);
    assert.equal(appNonTop1.data.selectionMeta.hasPreGeneratedNote, false);
    assert.match(appNonTop1.data.selectionMeta.waitNotice, /非 Top 1/);

    const appTop1 = await apiJson('POST', '/api/admin/topics/fuxi-FX-20261231-B01-01/approve', {
      priority: 'P0',
    });
    assert.equal(appTop1.status, 200);
    assert.equal(appTop1.data.selectionMeta.isTop1, true);
    assert.equal(appTop1.data.selectionMeta.hasPreGeneratedNote, true);
    assert.equal(appTop1.data.selectionMeta.waitNotice, '');

    // 4. Regeneration request validation + queue + cancel + re-request + auto-complete on new Hermes batch sync
    const postIdV1 = 'hermes-2026-12-31-v1-HM-B01-01A-V1';
    assert.equal(
      (await apiJson('POST', `/api/admin/xhs-posts/${postIdV1}/request-regenerate`, { feedback: '   ' })).status,
      400
    );
    const req1 = await apiJson('POST', `/api/admin/xhs-posts/${postIdV1}/request-regenerate`, {
      feedback: '标题太像硬广，改成闺蜜避雷口气',
    });
    assert.equal(req1.status, 200);
    assert.equal(req1.data.request.status, 'pending');
    assert.equal(req1.data.request.stage, 'queued');
    assert.equal(req1.data.request.progress, 15);
    assert.equal(req1.data.post.regenerationRequest.feedback, '标题太像硬广，改成闺蜜避雷口气');
    assert.equal(req1.data.post.humanRating.grade, 'fail');
    assert.equal(req1.data.post.humanRating.reason, '标题太像硬广，改成闺蜜避雷口气');
    assert.equal(req1.data.post.humanRating.source, 'regeneration_request');

    // Progress endpoint transitions pending -> running (with real progress %) and persists on post
    const progRes = await apiJson(
      'POST',
      `/api/admin/regeneration-queue/${req1.data.request.requestId}/progress`,
      { status: 'running', stage: 'rendering', progress: 72, progressMessage: '正在重新渲染第 2 张配图' }
    );
    assert.equal(progRes.status, 200);
    assert.equal(progRes.data.item.status, 'running');
    assert.equal(progRes.data.item.stage, 'rendering');
    assert.equal(progRes.data.item.progress, 72);
    assert.ok(progRes.data.item.startedAt);

    const exportedFail = await apiJson('GET', '/api/admin/ratings/export?type=notes');
    assert.equal(exportedFail.status, 200);
    const expRow = exportedFail.data.notes.find((r) => r.note_id === 'HM-B01-01A-V1');
    assert.equal(expRow?.grade, 'fail');
    assert.equal(expRow?.reason, '标题太像硬广，改成闺蜜避雷口气');

    const qRunning = await apiJson('GET', '/api/admin/regeneration-queue?status=running');
    assert.equal(qRunning.status, 200);
    assert.equal(qRunning.data.items.length, 1);

    // Re-syncing the SAME unchanged note must NOT complete the running request
    await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(
      (await apiJson('GET', '/api/admin/regeneration-queue?status=running')).data.items.length,
      1
    );

    // Background Hermes writes v2 for the same topic -> ShowMe sync auto-completes running regen request to 100%
    const b2 = writeHermesBatch('v2', 'active', 'HM-B01-01A-V2', '改版后更口语标题', '，补充了真实使用体感');
    writeJson(path.join(hermesDir, 'index.json'), {
      schemaVersion: '1.0.0',
      batches: [b2, { ...b1, status: 'superseded' }],
    });
    const sync2 = await apiJson('POST', '/api/admin/external-sync/run');
    assert.equal(sync2.status, 200);
    assert.equal(sync2.data.syncMeta.hermes.notesImported, 1);

    const qDone = await apiJson('GET', '/api/admin/regeneration-queue?status=completed');
    assert.equal(qDone.status, 200);
    assert.equal(qDone.data.items.length, 1);
    assert.equal(qDone.data.items[0].progress, 100);
    assert.equal(qDone.data.items[0].stage, 'completed');
    assert.equal(qDone.data.items[0].completedByNoteId, 'HM-B01-01A-V2');
    assert.equal(qDone.data.items[0].completedByBatchId, '2026-12-31/v2');

    // Dispatched note cannot request regenerate until recalled
    const postIdV2 = 'hermes-2026-12-31-v2-HM-B01-01A-V2';
    await apiJson('POST', `/api/admin/xhs-posts/${postIdV2}/dispatch`, { notifyWecom: false });
    assert.equal(
      (await apiJson('POST', `/api/admin/xhs-posts/${postIdV2}/request-regenerate`, { feedback: '再改一版' })).status,
      400
    );
    await apiJson('POST', `/api/admin/xhs-posts/${postIdV2}/recall`, {});
    const req2 = await apiJson('POST', `/api/admin/xhs-posts/${postIdV2}/request-regenerate`, {
      feedback: '配图文字再精简一点',
    });
    assert.equal(req2.status, 200);
    assert.equal(req2.data.post.humanRating.grade, 'fail');
    const cancel2 = await apiJson('POST', `/api/admin/xhs-posts/${postIdV2}/cancel-regenerate`, {});
    assert.equal(cancel2.status, 200);
    assert.equal(cancel2.data.post.regenerationRequest.status, 'cancelled');
    assert.equal(cancel2.data.post.humanRating, null);
    assert.equal(
      (await apiJson('GET', '/api/admin/regeneration-queue?status=pending')).data.items.length,
      0
    );
  } finally {
    resetShortUrlResolverForMonitor();
    await app.close();
    if (prevFuxi === undefined) delete process.env.FUXI_OUTBOX_DIR;
    else process.env.FUXI_OUTBOX_DIR = prevFuxi;
    if (prevHermes === undefined) delete process.env.HERMES_OUTBOX_DIR;
    else process.env.HERMES_OUTBOX_DIR = prevHermes;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
