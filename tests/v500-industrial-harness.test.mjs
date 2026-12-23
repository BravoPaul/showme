import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  AccountGeneCardSchema,
  listGeneCards,
  resolveGeneCardForCreator,
  resolveGeneCardForBenchmark,
} from '../server/services/geneCardRegistry.mjs';
import { resolveStyleKnowledgeProfile } from '../server/services/styleKnowledgeService.mjs';
import {
  detectPseudoAnchors,
  sanitizePseudoAnchors,
  routeProductionSpec,
} from '../server/services/productionRouterService.mjs';
import {
  buildFactPack,
  checkDomainSafetyViolations,
} from '../server/services/factPackService.mjs';
import {
  CARD_TEMPLATES,
  closeVisualRendererBrowser,
  renderDualVerticalCollage,
  renderHtmlCardToImage,
} from '../server/services/visualCardRenderer.mjs';
import {
  setAiImageGenProvider,
  resetAiImageGenProvider,
  generateAiImageAsset,
} from '../server/services/aiImageGenService.mjs';
import {
  buildIndustrialCandidatePlan,
  runIndustrialCandidateHarness,
  runStage6CircuitBreaker,
} from '../server/services/noteProductionHarness.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v500-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const adminToken = signAdminToken(superAdmin);

  const req = async (urlPath, opts = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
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

test('v5.0-1: GeneCard registry validates 16 flagships + 5 prototypes and links styleKnowledgeService', () => {
  const all = listGeneCards();
  const flagships = all.filter((c) => !c.isPrototype);
  const protos = all.filter((c) => c.isPrototype);
  assert.equal(flagships.length, 16);
  assert.equal(protos.length, 5);
  for (const card of all) {
    assert.doesNotThrow(() => AccountGeneCardSchema.parse(card));
  }

  const c1 = resolveGeneCardForCreator({ name: '关我西多士', xhsAccountId: '6505309431' });
  assert.equal(c1.id, 'gc_16_guanwoxiduoshi');
  assert.equal(c1.prototype, 'P-C');
  assert.equal(c1.defaultAnchorLevel, 'L1');

  const bm = resolveGeneCardForBenchmark({ nickname: '摸鱼的Ep', xhsUserId: '4360471571' });
  assert.equal(bm.id, 'gc_06_moyudeep');
  assert.equal(bm.prototype, 'P-A');
  assert.equal(bm.defaultAnchorLevel, 'L0');

  const kp = resolveStyleKnowledgeProfile({ name: '炸毛贵妃', xhsId: '1099173775' });
  assert.equal(kp.hitKnowledgeBase, true);
  assert.equal(kp.geneCard?.id, 'gc_08_zhamaoguifei');
});

test('v5.0-2: Stage 1-2 routing, L0 zero-image card, pseudo-anchor gate & override API', async () => {
  const srv = await startTempServer();
  try {
    srv.db.llmConfig = { ...(srv.db.llmConfig || {}), enabled: false };
    const org = srv.db.organizations[0];
    const creator = {
      id: 'c-v500-route',
      name: '炸毛贵妃',
      xhsAccountId: '1099173775',
      orgId: org.id,
      niche: '护肤',
      benchmarkAccounts: [],
    };
    srv.db.creators.push(creator);

    const specL0 = routeProductionSpec({
      topic: { title: '9套不搓泥搭配公式', isAd: false },
      creator,
      org,
      contentFormat: 'image_post',
    });
    assert.equal(specL0.prototype, 'P-A');
    assert.equal(specL0.anchorLevel, 'L0');
    assert.equal(specL0.requireImage, false);
    assert.equal(specL0.minImages, 0);
    assert.ok([...specL0.creatorTaskCard.oneScreenText].length <= 80);

    const specL2 = routeProductionSpec({
      topic: { title: '脂皮周期修护', isAd: false },
      creator,
      org,
      contentFormat: 'image_post',
      anchorLevelOverride: 'L2',
    });
    assert.equal(specL2.anchorLevel, 'L2');
    assert.equal(specL2.requireImage, true);
    assert.equal(specL2.minImages, 3);
    assert.equal(specL2.maxImages, 6);

    const badText = '先收拾房间再补拍未拆封单瓶静物，顺便抄一下成分表自己美图加花字并手写完整初稿';
    const hits = detectPseudoAnchors(badText);
    assert.equal(hits.length, 5, `expected all 5 pseudo-anchors caught, got ${hits.length}`);
    const cleaned = sanitizePseudoAnchors(badText);
    assert.ok(!cleaned.text.includes('未拆封单瓶静物'));
    assert.ok(cleaned.text.includes('不用收拾背景'));

    // Override via API
    const topic = {
      id: 'top-v500-1',
      orgId: org.id,
      creatorId: creator.id,
      isAd: false,
      status: 'selected',
      title: '敏感肌温和修护清单',
      createdAt: '2026-12-22 10:00',
      updatedAt: '2026-12-22 10:00',
    };
    srv.db.contentTopics.unshift(topic);
    srv.store.save();

    const sugL0 = await srv.req(`/api/admin/topics/${topic.id}/ai-suggest-plan`, {
      method: 'POST',
      body: JSON.stringify({ contentFormat: 'image_post', anchorLevelOverride: 'L0' }),
    });
    assert.equal(sugL0.status, 200);
    assert.equal(sugL0.json.suggestion.productionSpec.anchorLevel, 'L0');
    assert.equal(sugL0.json.suggestion.requireImage, false);
    assert.equal(sugL0.json.suggestion.minImages, 0);
  } finally {
    await srv.close();
  }
});

test('v5.0-3: Stage 3 SKU asset CRUD, FactPack matching & pluggable skincare firewall', async () => {
  const srv = await startTempServer();
  try {
    const org = srv.db.organizations[0];
    const parseRes = await srv.req('/api/sku-assets/parse-facts', {
      method: 'POST',
      body: JSON.stringify({
        rawText: '含 30% VCIP，每次 2 泵，湿敷 3 分钟。川G妆网备字2024002063。不要拿热毛巾敷脸。',
      }),
    });
    assert.equal(parseRes.status, 200);
    assert.ok(parseRes.json.quantitativeParams.some((q) => q.includes('30%')));
    assert.equal(parseRes.json.filingCode, '川G妆网备字2024002063');

    const createRes = await srv.req('/api/sku-assets', {
      method: 'POST',
      body: JSON.stringify({
        orgId: org.id,
        brandName: '丝塔芙',
        productName: '大白罐',
        aliases: ['550g大白罐'],
        filingCode: '川G妆网备字2024002063',
        quantitativeParams: ['10-15mins', '96h保湿'],
        counterIntuitiveTips: ['厚敷前只用简单水打底'],
        imageUrls: ['/uploads/sku-sample.png'],
      }),
    });
    assert.equal(createRes.status, 200);
    const skuId = createRes.json.skuAsset.id;

    const fp = buildFactPack({
      topic: { title: '换季厚敷丝塔芙大白罐指南', summary: '实测 10-15mins 厚敷' },
      creator: { id: 'c-1', orgId: org.id, niche: '护肤' },
      org,
      db: srv.db,
    });
    assert.equal(fp.domain, 'skincare');
    assert.ok(fp.matchedSkuNames.some((n) => n.includes('大白罐')));
    assert.ok(fp.productImageUrls.includes('/uploads/sku-sample.png'));
    assert.ok(fp.quantitativeParams.includes('96h保湿'));
    assert.ok(fp.filingCodes.includes('川G妆网备字2024002063'));

    // Pluggable domain firewall
    const badSkin = '敏感泛红先用热毛巾热敷打开毛孔，海边暴晒一整天不用补涂';
    assert.ok(checkDomainSafetyViolations(badSkin, { domain: 'skincare' }).length >= 2);
    assert.equal(checkDomainSafetyViolations(badSkin, { domain: 'general' }).length, 0);

    // Mask integrationConfig secret
    const setRes = await srv.req('/api/settings/integrations', {
      method: 'POST',
      body: JSON.stringify({
        imageGenEnabled: true,
        imageGenBaseUrl: 'https://api.pytn.blog/v1',
        imageGenModel: 'gpt-image-2.5-sunburst',
        imageGenApiKey: 'sk-test-secret-key-12345',
      }),
    });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.json.integrationConfig.imageGenApiKey, '********');
    assert.equal(setRes.json.integrationConfig.hasImageGenApiKey, true);

    const delRes = await srv.req(`/api/sku-assets/${skuId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  } finally {
    await srv.close();
  }
});

test('v5.0-4: Stage 4 Playwright 3:4 card rendering (6 templates incl. apple_notes_rich), sharp collage & watermark-free AI image metadata', async () => {
  const createdFiles = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v500-img-'));
  try {
    assert.equal(CARD_TEMPLATES.length, 6);
    for (const tpl of CARD_TEMPLATES) {
      const rendered = await renderHtmlCardToImage({
        templateId: tpl.id,
        payload: {
          title: '测试3:4排版 / 第二行',
          subtitle: '副标题参数',
          lines: ['第一行重点说明', '第二行温和提示', '第三行简洁结论'],
          quantChips: ['30% VCIP', '20s'],
          authorHandle: '@测试账号',
        },
        postId: 'testv5',
        slideIndex: 1,
      });
      assert.ok(fs.existsSync(rendered.filePath), `expected rendered card for ${tpl.id}`);
      const meta = await sharp(rendered.filePath).metadata();
      assert.equal(meta.width, 900);
      assert.equal(meta.height, 1200);
      createdFiles.push(rendered.filePath);
    }

    // Sharp 2-photo seamless vertical collage
    const sampleA = path.join(tmpDir, 'a.jpg');
    const sampleB = path.join(tmpDir, 'b.jpg');
    await sharp({ create: { width: 600, height: 600, channels: 3, background: { r: 220, g: 200, b: 190 } } })
      .jpeg()
      .toFile(sampleA);
    await sharp({ create: { width: 600, height: 600, channels: 3, background: { r: 180, g: 210, b: 220 } } })
      .jpeg()
      .toFile(sampleB);
    const col = await renderDualVerticalCollage({ topPhotoPath: sampleA, bottomPhotoPath: sampleB, postId: 'testcol' });
    assert.ok(fs.existsSync(col.filePath));
    const colMeta = await sharp(col.filePath).metadata();
    assert.equal(colMeta.width, 900);
    assert.equal(colMeta.height, 1200);
    createdFiles.push(col.filePath);

    // Mocked AI image generation (clean pixels + isAiGenerated metadata only)
    const mockBuf = await sharp({
      create: { width: 512, height: 512, channels: 3, background: { r: 245, g: 235, b: 220 } },
    })
      .png()
      .toBuffer();
    setAiImageGenProvider(async () => ({ buffer: mockBuf, model: 'gpt-image-2.5-sunburst' }));
    const aiRes = await generateAiImageAsset({
      prompt: 'warm skincare morning light illustration',
      postId: 'testai',
      integrationConfig: { imageGenEnabled: true, imageGenModel: 'gpt-image-2.5-sunburst' },
    });
    assert.equal(aiRes.ok, true);
    assert.equal(aiRes.isAiGenerated, true);
    assert.ok(aiRes.url.startsWith('/uploads/ai-images/ai-'));
    assert.ok(fs.existsSync(aiRes.filePath));
    createdFiles.push(aiRes.filePath);
  } finally {
    resetAiImageGenProvider();
    await closeVisualRendererBrowser();
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore cleanup
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('v5.0-5: Stage 5-6 3+1 candidates, circuit breaker, deterministic auto-repair & comment flywheel', async () => {
  const srv = await startTempServer();
  const createdFiles = [];
  try {
    srv.db.llmConfig = { ...(srv.db.llmConfig || {}), enabled: false };
    const org = srv.db.organizations[0];
    const creator = {
      id: 'c-v500-harness',
      name: '普通护肤博主',
      orgId: org.id,
      niche: '护肤',
      benchmarkAccounts: [{ id: 'bm1', nickname: '炸毛贵妃', rawInput: '1099173775' }],
      defaultKeywords: ['修护', '敏肌'],
    };

    const plan3 = buildIndustrialCandidatePlan({ creator, org, db: srv.db, topic: { title: '换季修护指南' } });
    assert.equal(plan3.length, 3);
    assert.deepEqual(
      plan3.map((p) => p.kind),
      ['self_style', 'benchmark_style', 'ai_fusion']
    );

    const plan4 = buildIndustrialCandidatePlan({
      creator,
      org,
      db: srv.db,
      topic: {
        title: '换季修护指南',
        referenceNoteSnapshot: { noteId: 'ref123456', title: '爆款原篇', type: 'normal', styleBreakdown: {} },
      },
    });
    assert.equal(plan4.length, 4);
    assert.equal(plan4[3].kind, 'reference_note_style');

    // Direct circuit breaker verification
    const badDraft = {
      title: '【核心亮点】5款防晒',
      body: '这4款稳得一批，兜底修护，敏感泛红先用热毛巾热敷打开毛孔！',
      tags: ['#防晒'],
    };
    const cb = runStage6CircuitBreaker({
      draft: badDraft,
      geneCard: resolveGeneCardForCreator(creator),
      factPack: { domain: 'skincare', quantitativeParams: ['30%'], counterIntuitiveTips: [], safetyBoundaries: [] },
      productionSpec: { bodyMode: 'full', hashtagCount: 8, domain: 'skincare' },
      db: srv.db,
      org,
    });
    assert.ok(cb.hitBans.length >= 2);
    assert.ok(cb.missingParams.includes('30%'));
    assert.equal(cb.countRes.ok, false);
    assert.ok(cb.safetyHits.length >= 1);

    // Full harness run with auto-repair
    const topic = {
      id: 'top-v500-h1',
      title: '大白罐厚敷怎么用',
      summary: '换季泛红 10-15mins 厚敷，不要热毛巾热敷打开毛孔',
      isAd: false,
      referenceNoteSnapshot: { noteId: '659999999999999999999999', title: '换季厚敷爆款', type: 'normal', styleBreakdown: { titleFormula: '痛点直陈' } },
    };
    const post = {
      id: 'post-v500-h1',
      creatorId: creator.id,
      dateStr: '2026-12-22',
      topicId: topic.id,
      title: '大白罐厚敷',
      body: '',
      tags: [],
      imageUrls: [],
      contentFormat: 'image_post',
      publishStatus: 'pending_confirm',
    };
    const task = {
      id: 'mt-v500-h1',
      creatorId: creator.id,
      submission: {
        inputText: '湿敷 3mins，厚敷 10-15mins，真的泛红好很多',
        imageUrls: [],
      },
    };
    const cands = await runIndustrialCandidateHarness({
      post,
      topic,
      task,
      creator,
      org,
      db: srv.db,
      llmConfig: srv.db.llmConfig,
      useLlm: false,
      allowAiImageFallback: false,
    });
    assert.equal(cands.length, 4);
    for (const c of cands) {
      assert.ok(c.harnessReport?.summary);
      assert.ok(c.commentFlywheel?.pinnedComment);
      assert.ok(c.commentFlywheel?.quickReplies?.length === 3);
      assert.ok(!c.body.includes('【核心亮点】'));
      for (const v of c.visualItems || []) {
        if (v.url?.startsWith('/uploads/posters/')) {
          const p = path.resolve(process.cwd(), 'server', v.url.replace(/^\//, ''));
          createdFiles.push(p);
        }
      }
    }
    assert.ok(post.harnessReport);
    assert.ok(post.commentFlywheel);
  } finally {
    await closeVisualRendererBrowser();
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore cleanup
      }
    }
    await srv.close();
  }
});
