import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  groupTopicsByBloggerDate,
  isTopicApproved,
  isTopicSkippedOrRejected,
  rankBloggerTopics,
} from '../src/components/ops/topicRanking.ts';

function makeTmpEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-topic-wf-'));
  const dbPath = path.join(dir, 'db.json');
  const fuxiDir = path.join(dir, 'fuxi-outbox');
  const hermesDir = path.join(dir, 'hermes-outbox');
  fs.mkdirSync(fuxiDir, { recursive: true });
  fs.mkdirSync(hermesDir, { recursive: true });
  return { dir, dbPath, fuxiDir, hermesDir };
}

test('topicRanking sorts approved > active > skipped, clean > gray_zone > hard_ad, P0 > P1 > P2, vbsTotal DESC', () => {
  const topics = [
    {
      id: 't-gray-p0-99',
      externalTopicId: 'FX-20261229-B01-01',
      creatorId: 'c-1',
      topicDateStr: '2026-12-29',
      status: 'candidate',
      adRiskLevel: 'gray_zone',
      priority: 'P0',
      fuxiData: { date: '2026-12-29', priority: 'P0', adRiskLevel: 'gray_zone', vbsTotal: 99 },
    },
    {
      id: 't-clean-p1-95',
      externalTopicId: 'FX-20261229-B01-02',
      creatorId: 'c-1',
      topicDateStr: '2026-12-29',
      status: 'candidate',
      adRiskLevel: 'clean',
      priority: 'P1',
      fuxiData: { date: '2026-12-29', priority: 'P1', adRiskLevel: 'clean', vbsTotal: 95 },
    },
    {
      id: 't-clean-p0-85',
      externalTopicId: 'FX-20261229-B01-03',
      creatorId: 'c-1',
      topicDateStr: '2026-12-29',
      status: 'candidate',
      adRiskLevel: 'clean',
      priority: 'P0',
      fuxiData: { date: '2026-12-29', priority: 'P0', adRiskLevel: 'clean', vbsTotal: 85 },
    },
    {
      id: 't-clean-p0-92',
      externalTopicId: 'FX-20261229-B01-04',
      creatorId: 'c-1',
      topicDateStr: '2026-12-29',
      status: 'candidate',
      adRiskLevel: 'clean',
      priority: 'P0',
      fuxiData: { date: '2026-12-29', priority: 'P0', adRiskLevel: 'clean', vbsTotal: 92 },
    },
    {
      id: 't-skipped-p0-98',
      externalTopicId: 'FX-20261229-B01-05',
      creatorId: 'c-1',
      topicDateStr: '2026-12-29',
      status: 'candidate',
      opsSkipped: true,
      adRiskLevel: 'clean',
      priority: 'P0',
      fuxiData: { date: '2026-12-29', priority: 'P0', adRiskLevel: 'clean', vbsTotal: 98 },
    },
    {
      id: 't-approved-gray-p2-60',
      externalTopicId: 'FX-20261229-B01-06',
      creatorId: 'c-1',
      topicDateStr: '2026-12-29',
      status: 'selected',
      humanRating: { grade: 'good' },
      adRiskLevel: 'gray_zone',
      priority: 'P2',
      fuxiData: { date: '2026-12-29', priority: 'P2', adRiskLevel: 'gray_zone', vbsTotal: 60 },
    },
    {
      id: 't-hard-ad-p0-99',
      externalTopicId: 'FX-20261229-B01-07',
      creatorId: 'c-1',
      topicDateStr: '2026-12-29',
      status: 'candidate',
      adRiskLevel: 'hard_ad_rejected',
      priority: 'P0',
      fuxiData: { date: '2026-12-29', priority: 'P0', adRiskLevel: 'hard_ad_rejected', vbsTotal: 99 },
    },
  ];

  const ranked = rankBloggerTopics(topics);
  assert.deepEqual(
    ranked.map((t) => t.id),
    [
      't-approved-gray-p2-60',
      't-clean-p0-92',
      't-clean-p0-85',
      't-clean-p1-95',
      't-gray-p0-99',
      't-hard-ad-p0-99',
      't-skipped-p0-98',
    ]
  );

  assert.equal(isTopicApproved(topics[5]), true);
  assert.equal(isTopicSkippedOrRejected(topics[4]), true);

  const groups = groupTopicsByBloggerDate(topics);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].approvedTopics.length, 1);
  assert.equal(groups[0].activeCandidates.length, 5);
  assert.equal(groups[0].skippedTopics.length, 1);
});

test('skip, restore-skipped, approve-clears-skip, and unapprove routes work end-to-end', async () => {
  const { dir, dbPath, fuxiDir, hermesDir } = makeTmpEnv();
  const prevEnv = {
    FUXI_OUTBOX_DIR: process.env.FUXI_OUTBOX_DIR,
    HERMES_OUTBOX_DIR: process.env.HERMES_OUTBOX_DIR,
  };
  process.env.FUXI_OUTBOX_DIR = fuxiDir;
  process.env.HERMES_OUTBOX_DIR = hermesDir;

  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;

  try {
    const db = app.store.getDb();
    const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin');
    const creator = db.creators[0];
    const jwt = signAdminToken(superAdmin);
    const headers = {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
    };

    const makeBriefV3 = (topicId, title) => ({
      schema_version: '3.0',
      topic_id: topicId,
      production: {
        date: '2026-12-29',
        blogger_id: creator.id,
        blogger_name: creator.name,
        track_id: 'ingredient_nerd',
        priority: 'P0',
        slot_role: 'wild_viral_breakout',
        effective_keywords: ['敏感肌护肤'],
      },
      topic_and_hook: {
        content_archetype: 'myth_bust_correction',
        interaction_goal: 'comment_debate',
        mix_bucket: '情绪冲突爆击',
        viral_mechanism: '反常识纠错',
        search_core_query: title,
        core_angle: title,
        angle_stance: '立场克制',
        core_thesis: title,
        persona_fit_reason: '匹配',
        title_directions: [title, `${title}2`],
        ctr_hook: {
          trigger_type: 'habit_reversal',
          core_hook: title,
          sub_hook: '副标题',
          must_show_entities: ['测试单品'],
          no_face_adapted: false,
          source_hook_pattern: '测试',
        },
      },
      product_and_ammo: {
        primary_sku: { sku_id: 'sku_test', name: '测试单品', brand: '测试', category: '精华', price_tier: 'mid' },
        secondary_skus: [],
        ammo_pack: {
          benchmark_refs: [],
          verified_pain_points: [],
          version_controversy: [],
          real_reader_questions: [],
        },
      },
      boundaries: {
        shooting_boundaries: { avoid_acid: false, allow_hands_or_desk_realshot: false },
        hard_rules: [],
      },
      audit_meta: {
        ad_risk: { level: 'clean', score: 0, signals: [], requires_manual_review: false },
        vbs_v3: { total: 90 },
      },
    });

    db.contentTopics.push(
      {
        id: 'fuxi-T1',
        externalTopicId: 'T1',
        sourceType: 'fuxi_outbox',
        orgId: creator.orgId || 'org-individual',
        creatorId: creator.id,
        bloggerName: creator.name,
        topicDateStr: '2026-12-29',
        title: '测试选题一',
        status: 'candidate',
        isAd: false,
        fuxiData: { schemaVersion: '3.0', date: '2026-12-29', priority: 'P0', vbsTotal: 90, rawBriefV3: makeBriefV3('T1', '测试选题一') },
      },
      {
        id: 'fuxi-T2',
        externalTopicId: 'T2',
        sourceType: 'fuxi_outbox',
        orgId: creator.orgId || 'org-individual',
        creatorId: creator.id,
        bloggerName: creator.name,
        topicDateStr: '2026-12-29',
        title: '测试选题二',
        status: 'candidate',
        isAd: false,
        fuxiData: { schemaVersion: '3.0', date: '2026-12-29', priority: 'P1', vbsTotal: 88, rawBriefV3: makeBriefV3('T2', '测试选题二') },
      }
    );
    app.store.save();

    // 1. Skip T1
    let resp = await fetch(`${baseUrl}/api/admin/topics/fuxi-T1/skip`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ skipped: true }),
    });
    assert.equal(resp.status, 200);
    let data = await resp.json();
    assert.equal(data.topic.opsSkipped, true);
    assert.ok(data.topic.opsSkippedAt);

    // 2. Skip T2, then restore-skipped for creator + date
    resp = await fetch(`${baseUrl}/api/admin/topics/fuxi-T2/skip`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ skipped: true }),
    });
    assert.equal(resp.status, 200);

    resp = await fetch(`${baseUrl}/api/admin/topics/restore-skipped`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ creatorId: creator.id, date: '2026-12-29' }),
    });
    assert.equal(resp.status, 200);
    data = await resp.json();
    assert.equal(data.restoredCount, 2);
    assert.equal(data.contentTopics.find((t) => t.id === 'fuxi-T1').opsSkipped, false);

    // 3. Skip T1 again, then approve T1 -> clears opsSkipped and enters approved-outbox
    await fetch(`${baseUrl}/api/admin/topics/fuxi-T1/skip`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ skipped: true }),
    });
    resp = await fetch(`${baseUrl}/api/admin/topics/fuxi-T1/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ priority: 'P0' }),
    });
    assert.equal(resp.status, 200);
    data = await resp.json();
    assert.equal(data.topic.status, 'selected');
    assert.equal(data.topic.opsSkipped, false);
    assert.equal(data.topic.opsSkippedAt, undefined);

    // 4. Cannot skip an already-approved topic
    resp = await fetch(`${baseUrl}/api/admin/topics/fuxi-T1/skip`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ skipped: true }),
    });
    assert.equal(resp.status, 400);

    // 5. approved-outbox includes T1
    resp = await fetch(`${baseUrl}/api/admin/topics/approved-outbox?date=2026-12-29`, { headers });
    data = await resp.json();
    assert.equal(data.totalBriefs, 1);

    // 6. unapprove T1 -> reverts to candidate and disappears from approved-outbox
    resp = await fetch(`${baseUrl}/api/admin/topics/fuxi-T1/unapprove`, {
      method: 'POST',
      headers,
    });
    assert.equal(resp.status, 200);
    data = await resp.json();
    assert.equal(data.topic.status, 'candidate');
    assert.equal(data.topic.approvedAt, undefined);
    assert.equal(data.topic.humanRating, null);

    resp = await fetch(`${baseUrl}/api/admin/topics/approved-outbox?date=2026-12-29`, { headers });
    data = await resp.json();
    assert.equal(data.totalBriefs, 0);
  } finally {
    await app.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
