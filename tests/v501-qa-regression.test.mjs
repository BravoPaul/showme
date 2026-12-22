import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { resolveLocalUploadPath, UPLOADS_ROOT } from '../server/mediaUpload.mjs';
import { sanitizeXhsPostForMp } from '../server/sanitizers.mjs';
import { validateBasicSubmission } from '../server/microTaskEngine.mjs';
import { detectPseudoAnchors, sanitizePseudoAnchors } from '../server/services/productionRouterService.mjs';
import { extractCounterIntuitiveTips, extractQuantitativeParams, matchSkuAssetsForTopic } from '../server/services/factPackService.mjs';
import { createAdCampaignAndTopics } from '../server/services/topicEngine.mjs';
import { runFourStageQaPipeline } from '../server/qaPipeline.mjs';
import { applyForbiddenWordReplacementsToPost } from '../server/services/xhsForbiddenWordsService.mjs';

test('v5.0.1 QA regressions: uploads whitelist, sanitizers, L2 6-image, factPack, pseudo-anchors, qaPipeline', async () => {
  // 1. /uploads/ai-images & /uploads/xhs-covers are allowed by resolveLocalUploadPath
  const aiDir = path.join(UPLOADS_ROOT, 'ai-images');
  const covDir = path.join(UPLOADS_ROOT, 'xhs-covers');
  fs.mkdirSync(aiDir, { recursive: true });
  fs.mkdirSync(covDir, { recursive: true });
  const tmpAi = path.join(aiDir, '__v501_test__.jpg');
  const tmpCov = path.join(covDir, '__v501_test__.jpg');
  fs.writeFileSync(tmpAi, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  fs.writeFileSync(tmpCov, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  try {
    assert.ok(resolveLocalUploadPath('/uploads/ai-images/__v501_test__.jpg'));
    assert.ok(resolveLocalUploadPath('/uploads/xhs-covers/__v501_test__.jpg'));
  } finally {
    fs.rmSync(tmpAi, { force: true });
    fs.rmSync(tmpCov, { force: true });
  }

  // 2. sanitizeXhsPostForMp strips internal fields and preserves commentFlywheel { question, reply } objects
  const sanitized = sanitizeXhsPostForMp({
    id: 'p1',
    title: '测试',
    body: '',
    tags: ['#护肤'],
    isAd: true,
    productionSpec: { bodyMode: 'zero_body', prototype: 'P-A' },
    harnessReport: { overall: 'pass', checks: [] },
    factPack: { quantitativeParams: ['5%'] },
    styleCandidates: [{ id: 'c1' }],
    complianceReplacements: [{ word: '药', replacement: '💊' }],
    contentPlan: { targetStyleBlogger: 'secret-bm' },
    adBriefSnapshot: { brandName: 'B', productName: 'P', forbiddenWords: ['绝对'], publishDeadline: '2026-12-30' },
    visualItems: [{ url: '/uploads/posters/a.jpg', isAiGenerated: true, aiNote: '内部提示' }],
    commentFlywheel: {
      pinnedComment: '置顶首评',
      quickReplies: [{ question: '适合我吗？', reply: '先局部试试' }],
    },
  });
  assert.equal(sanitized.bodyMode, 'zero_body');
  assert.equal(sanitized.harnessReport, undefined);
  assert.equal(sanitized.factPack, undefined);
  assert.equal(sanitized.styleCandidates, undefined);
  assert.equal(sanitized.complianceReplacements, undefined);
  assert.equal(sanitized.contentPlan, undefined);
  assert.equal(sanitized.adBriefSnapshot, undefined);
  assert.equal(sanitized.visualItems[0].aiNote, undefined);
  assert.equal(sanitized.visualItems[0].isAiGenerated, undefined);
  assert.equal(sanitized.adSummary.publishDeadline, '2026-12-30');
  assert.equal(sanitized.commentFlywheel.pinnedComment, '置顶首评');
  assert.deepEqual(sanitized.commentFlywheel.quickReplies[0], { question: '适合我吗？', reply: '先局部试试' });

  // 3. validateBasicSubmission accepts L2 6 images and minImages=4 without truncating to 3, and forces [] for L0
  const l2Res = validateBasicSubmission({
    task: { requirements: { requireImage: true, minImages: 4, maxImages: 6, requireTextOrVoice: true, minChars: 6 } },
    imageUrls: ['/u/1.jpg', '/u/2.jpg', '/u/3.jpg', '/u/4.jpg', '/u/5.jpg', '/u/6.jpg'],
    inputText: '用了六天感觉挺稳的记录一下',
  });
  assert.equal(l2Res.ok, true);
  assert.equal(l2Res.cleanUrls.length, 6);
  const l0Clean = validateBasicSubmission({
    task: { requirements: { requireImage: false, minImages: 0, maxImages: 0, requireTextOrVoice: true, minChars: 6 } },
    imageUrls: ['/u/rogue.jpg'],
    inputText: '今天用下来挺温和的吐槽一句',
  });
  assert.equal(l0Clean.ok, true);
  assert.deepEqual(l0Clean.cleanUrls, []);

  // 4. Pseudo-anchor negation does not self-trigger; L0 catches 膏体微距 / 空瓶对比
  assert.equal(detectPseudoAnchors('背景不用收拾！原相机 0 字拍 1~2 张上手图').length, 0);
  assert.equal(detectPseudoAnchors('免收拾背景直接随手拍').length, 0);
  assert.ok(detectPseudoAnchors('必须拍到膏体微距和空瓶对比').length >= 1);
  assert.ok(!sanitizePseudoAnchors('免收拾背景直接随手拍').text.includes('免不用'));

  // 5. FactPack extraction keeps ingredient names, omits filingCode duplication, extracts tips, isolates empty orgId
  const rawSku = '含 3%神经酰胺NP、2%泛醇B5、30ml，敏感期勿热敷，建议隔晚点涂。备案号：沪G妆网备字2025009911';
  const quants = extractQuantitativeParams(rawSku);
  assert.ok(quants.some((q) => q.includes('神经酰胺')));
  assert.ok(quants.some((q) => q.includes('泛醇B5')));
  assert.ok(!quants.some((q) => q.includes('妆网备字')));
  const tips = extractCounterIntuitiveTips(rawSku);
  assert.ok(tips.some((t) => t.includes('勿热敷')));
  const emptyOrgMatches = matchSkuAssetsForTopic({
    db: { skuAssets: [{ orgId: 'org-secret', productName: 'B5修护精华液' }] },
    orgId: '',
    text: 'B5修护精华液',
  });
  assert.equal(emptyOrgMatches.length, 0);

  // 6. forbidden words replacement cleans commentFlywheel { question, reply } objects & respects preserveLongTitle
  const postDraft = {
    title: '换季脸红刺痛别乱刷酸！3步温和修护屏障',
    body: '猛药不是药，泛红小心 #泛红修护',
    commentFlywheel: {
      pinnedComment: '如果泛红先停猛药',
      quickReplies: [{ question: '能刷酸吗？', reply: '泛红期别用猛药' }],
    },
  };
  const rep = applyForbiddenWordReplacementsToPost(postDraft, { preserveLongTitle: true });
  assert.equal(rep.titleExceededLimit, true);
  assert.ok(rep.post.title.length > 20);
  assert.ok(rep.post.body.includes('高浓度猛料'));
  assert.ok(rep.post.body.includes('💊'));
  assert.ok(rep.post.body.includes('#泛红修护'));
  assert.ok(rep.post.commentFlywheel.quickReplies[0].reply.includes('高浓度猛料'));

  // 7. createAdCampaignAndTopics preserves productImageUrls, quantitativeParams, counterIntuitiveTips
  const tmpDb = { adCampaigns: [], contentTopics: [], llmConfig: { enabled: false } };
  const adOut = await createAdCampaignAndTopics({
    org: { id: 'org-1', industry: '护肤' },
    creators: [{ id: 'c-1', name: '林小满', niche: '护肤' }],
    adBrief: {
      brandName: '示美',
      productName: 'B5精华',
      sellingPoints: ['修护'],
      productImageUrls: ['/uploads/images/official.jpg'],
      quantitativeParams: ['泛醇 5%', '30ml'],
      counterIntuitiveTips: ['敏感期勿热敷'],
    },
    db: tmpDb,
  });
  assert.deepEqual(adOut.topics[0].adBrief.productImageUrls, ['/uploads/images/official.jpg']);
  assert.deepEqual(adOut.topics[0].adBrief.quantitativeParams, ['泛醇 5%', '30ml']);
  assert.deepEqual(adOut.topics[0].adBrief.counterIntuitiveTips, ['敏感期勿热敷']);

  // 8. qaPipeline respects db custom forbidden words
  const qa = await runFourStageQaPipeline({
    creator: { id: 'c-1', name: '林小满', roleTitle: '博主' },
    org: { id: 'org-1', forbiddenWords: [] },
    methodology: {},
    task: { id: 't1', draft: { tags: ['#护肤'] } },
    rawBody: '这个产品含自定义秘词真好用',
    userInputText: '真实体验',
    imageFiles: [],
    allTasks: [],
    integrationConfig: {},
    db: {
      forbiddenWordSettings: {
        customRules: [{ id: 'cr1', category: 'extreme_ad_law', word: '自定义秘词', replacement: '温和配方', enabled: true }],
        overrides: {},
      },
    },
  });
  assert.ok(qa.finalBody.includes('温和配方'));
  assert.ok(!qa.finalBody.includes('自定义秘词'));
});

test('v5.0.1 API security: SKU org isolation, forbidden-words RBAC, and select-candidate full sync', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v501-'));
  const dbPath = path.join(dir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const login = async (username, password) => {
      const r = await fetch(`${base}/api/auth/admin-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const j = await r.json();
      assert.equal(r.status, 200);
      return j.token;
    };
    const superToken = await login('admin', 'showme2026');
    const db = app.store.getDb();
    const { hashPassword } = await import('../server/adminAuth.mjs');
    db.adminUsers.push({
      id: 'adm-org1',
      username: 'org1mgr',
      displayName: 'Org1主管',
      role: 'org_manager',
      allowedOrgIds: ['org-1'],
      canOperateWorkspace: true,
      passwordHash: hashPassword('pass123456'),
    });
    db.skuAssets = [
      { id: 'sku-secret-org2', orgId: 'org-2', brandName: '隐秘品牌', productName: '隐秘面霜', imageUrls: [] },
    ];
    db.xhsPosts.unshift({
      id: 'post-sel-1',
      creatorId: 'c-1',
      dateStr: '2026-12-22',
      title: '旧标题',
      body: '旧正文',
      tags: ['#旧'],
      imageUrls: ['/uploads/posters/old.jpg'],
      coverUrl: '/uploads/posters/old.jpg',
      publishStatus: 'pending_confirm',
      styleCandidates: [
        {
          id: 'cand-1',
          styleId: 's1',
          kind: 'self_style',
          styleLabel: '像本人',
          title: '旧标题',
          body: '旧正文',
          tags: ['#旧'],
          imageUrls: ['/uploads/posters/old.jpg'],
          visualItems: [{ url: '/uploads/posters/old.jpg', isAiGenerated: false }],
        },
        {
          id: 'cand-2',
          styleId: 's2',
          kind: 'benchmark_style',
          styleLabel: '主力对标',
          title: '新候选标题',
          body: '',
          bodyMode: 'zero_body',
          tags: ['#新'],
          imageUrls: ['/uploads/posters/new.jpg'],
          coverUrl: '/uploads/posters/new.jpg',
          visualItems: [{ url: '/uploads/posters/new.jpg', isAiGenerated: true, aiNote: 'AI核对' }],
          harnessReport: { overall: 'pass', summary: '已过 6 阶质检', autoRepairCount: 0, repairedBy: 'none', prototype: 'P-A', anchorLevel: 'L0', geneCardName: '炸毛贵妃', checks: [] },
          commentFlywheel: { pinnedComment: '新置顶首评', quickReplies: [{ question: 'Q', reply: 'A' }] },
        },
      ],
    });
    app.store.save();

    const org1Token = await login('org1mgr', 'pass123456');

    // Non-MCN org_manager cannot access SKU assets or modify global forbidden words
    db.skuAssets.push({ id: 'sku-public-org1', orgId: 'org-1', brandName: '品牌1', productName: 'Org1精华', imageUrls: [] });
    app.store.save();
    const mgrSkuRes = await fetch(`${base}/api/sku-assets`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${org1Token}` },
    });
    assert.equal(mgrSkuRes.status, 403);

    // MCN org_manager can operate workspace SKUs scoped to own org, but still CANNOT modify global forbidden words
    db.organizations.push({ id: 'org-mcn-1', orgName: '测试MCN', industry: '护肤', orgType: 'mcn' });
    db.adminUsers.push({
      id: 'adm-mcn-mgr',
      username: 'mcnmgr',
      displayName: 'MCN主管',
      role: 'org_manager',
      allowedOrgIds: ['org-mcn-1'],
      canOperateWorkspace: true,
      passwordHash: hashPassword('pass123456'),
    });
    db.skuAssets.push({ id: 'sku-mcn-1', orgId: 'org-mcn-1', brandName: 'MCN牌', productName: 'MCN精华', imageUrls: [] });
    app.store.save();
    const mcnToken = await login('mcnmgr', 'pass123456');
    const mcnSkuRes = await fetch(`${base}/api/sku-assets`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${mcnToken}` },
    });
    const mcnSkuJson = await mcnSkuRes.json();
    assert.equal(mcnSkuRes.status, 200);
    assert.ok(!mcnSkuJson.skuAssets.some((s) => s.id === 'sku-secret-org2'));
    const mcnFwRes = await fetch(`${base}/api/settings/forbidden-words`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mcnToken}` },
      body: JSON.stringify({ customRules: [] }),
    });
    assert.equal(mcnFwRes.status, 403);

    // org_manager cannot delete org-2 SKU
    const delRes = await fetch(`${base}/api/sku-assets/sku-secret-org2`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${org1Token}` },
    });
    assert.equal(delRes.status, 403);

    // Dual-role operator with limited org scope cannot leak org-2 SKU on POST/PATCH/DELETE
    db.adminUsers.push({
      id: 'adm-op-org1',
      username: 'op1limited',
      displayName: '受限运营',
      role: 'operator',
      allowedOrgIds: ['org-1'],
      canOperateWorkspace: true,
      passwordHash: hashPassword('pass123456'),
    });
    app.store.save();
    const op1Token = await login('op1limited', 'pass123456');
    const postSkuRes = await fetch(`${base}/api/sku-assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op1Token}` },
      body: JSON.stringify({ orgId: 'org-1', productName: 'Op1测试精华', imageUrls: ['/uploads/images/ok.jpg'] }),
    });
    const postSkuJson = await postSkuRes.json();
    assert.equal(postSkuRes.status, 200);
    assert.ok(!postSkuJson.skuAssets.some((s) => s.id === 'sku-secret-org2'));
    const createdSkuId = postSkuJson.skuAsset.id;
    const patchSkuRes = await fetch(`${base}/api/sku-assets/${createdSkuId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${op1Token}` },
      body: JSON.stringify({ brandName: '新品牌' }),
    });
    const patchSkuJson = await patchSkuRes.json();
    assert.equal(patchSkuRes.status, 200);
    assert.ok(!patchSkuJson.skuAssets.some((s) => s.id === 'sku-secret-org2'));
    const delSkuRes = await fetch(`${base}/api/sku-assets/${createdSkuId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${op1Token}` },
    });
    const delSkuJson = await delSkuRes.json();
    assert.equal(delSkuRes.status, 200);
    assert.ok(!delSkuJson.skuAssets.some((s) => s.id === 'sku-secret-org2'));

    // org_manager cannot modify global forbidden words
    const fwRes = await fetch(`${base}/api/settings/forbidden-words`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${org1Token}` },
      body: JSON.stringify({ customRules: [] }),
    });
    assert.equal(fwRes.status, 403);

    // select-candidate syncs imageUrls, visualItems, harnessReport, commentFlywheel, bodyMode
    const selRes = await fetch(`${base}/api/admin/xhs-posts/post-sel-1/select-candidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({ candidateId: 'cand-2' }),
    });
    const selJson = await selRes.json();
    assert.equal(selRes.status, 200);
    assert.deepEqual(selJson.post.imageUrls, ['/uploads/posters/new.jpg']);
    assert.equal(selJson.post.visualItems[0].isAiGenerated, true);
    assert.equal(selJson.post.harnessReport.summary, '已过 6 阶质检');
    assert.equal(selJson.post.commentFlywheel.pinnedComment, '新置顶首评');
    assert.equal(selJson.post.bodyMode, 'zero_body');

    // POST /api/admin/xhs-posts MUST reject hijacking another creator's/org's post via body.id
    const hijackRes = await fetch(`${base}/api/admin/xhs-posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({
        id: 'post-sel-1',
        creatorId: 'c-2',
        title: '劫持标题',
        body: '劫持正文',
        publishStatus: 'pending_confirm',
      }),
    });
    assert.equal(hijackRes.status, 403);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
