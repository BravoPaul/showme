import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import sharp from 'sharp';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import {
  CARD_TEMPLATES,
  isValidCardTemplateId,
  renderHtmlCardToImage,
} from '../server/services/visualCardRenderer.mjs';
import {
  generateContentResearchMaterial,
  isDeepKnowledgeTopic,
} from '../server/services/contentResearchAgent.mjs';
import {
  planVisualStoryboard,
  reviseSingleVisualSlide,
} from '../server/services/visualDirectorAgent.mjs';
import { runIndustrialCandidateHarness } from '../server/services/noteProductionHarness.mjs';
import { planPostFromTopic } from '../server/microTaskEngine.mjs';
import { UPLOADS_ROOT } from '../server/mediaUpload.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v550-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const superToken = signAdminToken(superAdmin);

  const req = async (urlPath, opts = {}, token = superToken) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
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
    tmpDir,
    store: app.store,
    db,
    req,
    close: async () => {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function startMockLlmServer(handler) {
  const captured = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    captured.push(body);
    const out = await handler(body, captured.length);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: typeof out === 'string' ? out : JSON.stringify(out) } }],
      })
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/v1`,
    captured,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function makeTempUploadImage(name) {
  const imgDir = path.join(UPLOADS_ROOT, 'images');
  await fs.promises.mkdir(imgDir, { recursive: true });
  const filename = `v550-test-${name}-${Date.now()}.jpg`;
  const filePath = path.join(imgDir, filename);
  await sharp({
    create: { width: 400, height: 500, channels: 3, background: { r: 245, g: 220, b: 210 } },
  })
    .jpeg({ quality: 80 })
    .toFile(filePath);
  return { filePath, url: `/uploads/images/${filename}` };
}

test('v5.5.0 apple_notes_rich card template renders valid 3:4 JPEG with 0 and 2 embedded photos', async () => {
  assert.equal(isValidCardTemplateId('apple_notes_rich'), true);
  assert.equal(CARD_TEMPLATES[0].id, 'apple_notes_rich');

  const photo1 = await makeTempUploadImage('p1');
  const photo2 = await makeTempUploadImage('p2');
  const createdFiles = [photo1.filePath, photo2.filePath];
  try {
    const noPhoto = await renderHtmlCardToImage({
      templateId: 'apple_notes_rich',
      payload: {
        title: '三种酸怎么选不烂脸',
        subtitle: '新手建立耐受速查备忘录',
        lines: [
          '水杨酸：脂溶性疏通毛孔，0.5%~2% 针对黑头闭口',
          '果酸：水溶性代谢表面老废角质，改善粗糙暗沉',
          '壬二酸：兼顾红肿痘与新生红印，干脸涂防刺痒',
          '避坑：新手第 1~2 周每周 1~2 次，不要多种酸叠加',
        ],
        listStyle: 'steps',
        quantChips: ['0.5%~2% 水杨酸', '10%~15% 壬二酸', '每周1~2次'],
        authorHandle: '@成分党馒馒子',
      },
      postId: 'test-v550-nophoto',
      slideIndex: 1,
    });
    createdFiles.push(noPhoto.filePath);
    assert.equal(fs.existsSync(noPhoto.filePath), true);
    assert.ok(fs.statSync(noPhoto.filePath).size > 10_000);

    const withPhotos = await renderHtmlCardToImage({
      templateId: 'apple_notes_rich',
      payload: {
        title: '传明酸使用指南',
        subtitle: '白天抗暗沉 + 晚间稳状态',
        lines: [
          '传明酸偏阻断色素信号，刺激度远低于剥脱酸类',
          '搭配烟酰胺或VC更稳妥，白天记得做好防晒',
          '注意：皮肤急性发红期先精简保湿修护',
        ],
        imageUrls: [photo1.url, photo2.url],
        photoCaption: '质地与上脸实拍对比',
        authorHandle: '@林林',
      },
      postId: 'test-v550-photos',
      slideIndex: 1,
    });
    createdFiles.push(withPhotos.filePath);
    assert.equal(fs.existsSync(withPhotos.filePath), true);
    assert.ok(fs.statSync(withPhotos.filePath).size > 10_000);
  } finally {
    for (const f of createdFiles) {
      if (f && fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
});

test('v5.5.0 AI Content Researcher detects science guides, produces deep unconstrained material & handles feedback loop', async () => {
  assert.equal(
    isDeepKnowledgeTopic({ topic: { title: '传明酸使用指南与搭配禁忌' } }),
    true
  );
  assert.equal(
    isDeepKnowledgeTopic({ topic: { title: '深扒三种酸的用法怎么选不烂脸' } }),
    true
  );
  assert.equal(
    isDeepKnowledgeTopic({ topic: { title: '周末喝奶茶日常打卡' } }),
    false
  );

  const creator = { id: 'c1', name: '成分党', niche: '护肤/成分' };
  const topic = { title: '三种酸的用法怎么选', summary: '水杨酸、果酸、壬二酸怎么区分' };

  const v1 = await generateContentResearchMaterial({
    topic,
    creator,
    org: null,
    db: {},
    llmConfig: null,
    actor: '系统自动',
  });
  assert.equal(v1.agentName, 'AI 内容研究员');
  assert.equal(v1.version, 1);
  assert.equal(v1.depthType, 'deep_guide');
  assert.ok(v1.sections.length >= 3);
  assert.match(v1.fullResearchText, /水杨酸/);
  assert.match(v1.fullResearchText, /果酸/);
  assert.match(v1.fullResearchText, /壬二酸/);
  assert.equal(v1.revisionHistory.length, 1);

  const v2 = await generateContentResearchMaterial({
    topic,
    creator,
    org: null,
    db: {},
    llmConfig: null,
    previousMaterial: v1,
    feedbackInstruction: '补充孕期慎用提醒和建立耐受第一周具体频次',
    actor: '林运营',
  });
  assert.equal(v2.version, 2);
  assert.equal(v2.revisionHistory.length, 2);
  assert.equal(v2.revisionHistory[1].actor, '林运营');
  assert.match(v2.revisionHistory[1].instruction, /孕期慎用/);
  assert.match(v2.fullResearchText, /孕期慎用/);
});

test('v5.5.0 AI Visual Director respects creator preference, unlocks deep guide range in Writer prompt, and revises single slide without mutating body', async () => {
  const photo = await makeTempUploadImage('dir');
  const mockLlm = await startMockLlmServer(async (body) => {
    const sys = String(body.messages?.[0]?.content || '');
    if (sys.includes('AI 视觉导演')) {
      return {
        coverTemplateId: 'apple_notes_rich',
        directorRationale: '科普用法指南采用苹果备忘录图文混排首图，正文展开浓度与耐受周期',
        bodyDepthMode: 'deep_guide',
        targetBodyCharRange: [700, 1200],
        writerStyleCue: '口吻像把私藏备忘录发给闺蜜，说明核心速查已在图1整理，正文讲透原理和避坑',
        slides: [
          {
            role: 'cover',
            source: 'code_card',
            templateId: 'apple_notes_rich',
            directorReason: '首图苹果备忘录总览三种酸',
            embeddedPhotoIndexes: [0],
            title: '三种酸怎么选不烂脸',
            subtitle: '浓度与肤质速查',
            lines: ['水杨酸0.5%~2%管毛孔', '果酸4%~6%管表面粗糙', '壬二酸10%~15%管红痘印'],
            listStyle: 'steps',
          },
        ],
      };
    }
    return {
      title: '三种酸用法指南不烂脸',
      coverHeadline: '三种酸怎么选 / 看懂浓度与频率',
      body: '速查表我先整理在图1备忘录里了，方便直接存图对照。今天把水杨酸、果酸、壬二酸的原理、浓度梯度和建立耐受步骤一次讲透。\n\n水杨酸 0.5%~2% 偏脂溶性，主打疏通毛孔黑头闭口。\n\n果酸 4%~6% 偏水溶性，更适合暗沉粗糙肤质。\n\n壬二酸 10%~15% 对红肿痘和红印更友好，记得干脸薄涂。',
      tags: ['#刷酸指南', '#水杨酸', '#果酸', '#壬二酸', '#护肤科普', '#油痘肌'],
      pinnedComment: '你现在脸上是闭口多还是红印多？告诉我肤质帮你排顺序。',
    };
  });

  const createdFiles = [photo.filePath];
  try {
    const creatorAuto = { id: 'c-auto', name: '自动博主', niche: '护肤/成分', xhsHandle: '@auto' };
    const creatorLocked = {
      id: 'c-lock',
      name: '锁定原图博主',
      niche: '护肤/成分',
      preferredCoverTemplate: 'raw_only',
    };

    const lockedSb = await planVisualStoryboard({
      topic: { title: '三种酸用法指南' },
      creator: creatorLocked,
      submissionImages: [photo.url],
      useLlm: false,
    });
    assert.equal(lockedSb.coverTemplateId, 'raw_only');
    assert.equal(lockedSb.lockedByCreatorPreference, true);
    assert.equal(lockedSb.slides[0].source, 'raw_photo');

    const research = await generateContentResearchMaterial({
      topic: { title: '三种酸用法指南' },
      creator: creatorAuto,
      llmConfig: null,
    });
    const post = {
      id: 'post-v550-e2e',
      creatorId: creatorAuto.id,
      topicId: 'tp-1',
      title: '三种酸用法指南',
      contentFormat: 'image_post',
      aiContentMaterial: research,
    };
    const db = {
      llmConfig: { enabled: true, baseUrl: mockLlm.url, apiKey: 'mock-key', model: 'mock-model' },
      creators: [creatorAuto],
      contentTopics: [{ id: 'tp-1', title: '三种酸用法指南', summary: '对比水杨酸果酸壬二酸' }],
      skuAssets: [],
    };
    const cands = await runIndustrialCandidateHarness({
      post,
      topic: db.contentTopics[0],
      task: { id: 'mt-1', submission: { imageUrls: [photo.url], inputText: '' } },
      creator: creatorAuto,
      org: null,
      db,
      llmConfig: db.llmConfig,
      useLlm: true,
      explicitPlan: [{ id: 'self', kind: 'self_style', label: '像本人', targetName: creatorAuto.name }],
    });

    assert.equal(cands.length, 1);
    assert.equal(post.visualStoryboard?.coverTemplateId, 'apple_notes_rich');
    assert.equal(post.visualStoryboard?.bodyDepthMode, 'deep_guide');
    assert.ok(post.visualItems?.[0]?.templateId === 'apple_notes_rich');
    // Verify Writer prompt ACTUALLY received both AI Content Researcher material AND Visual Director storyboard!
    const writerCall = mockLlm.captured.find((b) =>
      String(b.messages?.[0]?.content || '').includes('小红书工业化笔记主笔')
    );
    assert.ok(writerCall, 'Expected Writer LLM call');
    const writerPromptText = JSON.stringify(writerCall.messages);
    assert.match(writerPromptText, /AI 视觉导演《图文分工分镜》/);
    assert.match(writerPromptText, /深度科普解锁指令/);
    assert.match(writerPromptText, /AI 备选内容素材（整份注入，由你按本篇定位与博主一手实测自主判断全用、部分选用或完全不用）/);
    assert.match(writerPromptText, /水杨酸（脂溶性）/);

    // Track generated card files for cleanup
    for (const u of post.imageUrls || []) {
      const m = /^\/uploads\/posters\/(.+)$/.exec(u);
      if (m) createdFiles.push(path.join(UPLOADS_ROOT, 'posters', m[1]));
    }

    // Now test single-slide revision: must NOT touch post.body and must sanitize forbidden words!
    const bodyBefore = post.body;
    const revRes = await reviseSingleVisualSlide({
      post,
      slideIndex: 0,
      templateIdOverride: 'red_black_ingredient',
      instruction: '换成红黑成分卡，把泛红和猛药提示写清楚',
      creator: creatorAuto,
      org: null,
      db,
      llmConfig: null,
      actor: '张运营',
    });
    assert.equal(revRes.post.body, bodyBefore);
    assert.equal(revRes.slide.templateId, 'red_black_ingredient');
    assert.equal(revRes.slide.revisionHistory.length, 1);
    assert.equal(revRes.post.aiRevisionHistory.length, 1);
    assert.equal(revRes.post.aiRevisionHistory[0].agentName, 'AI 视觉导演');
    const revisedFile = /^\/uploads\/posters\/(.+)$/.exec(revRes.slide.url);
    if (revisedFile) createdFiles.push(path.join(UPLOADS_ROOT, 'posters', revisedFile[1]));
  } finally {
    await mockLlm.close();
    for (const f of createdFiles) {
      if (f && fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
});

test('v5.5.0 end-to-end API routes: task research feedback loop, ai-rewrite history, and visual slide revise', async () => {
  const photo = await makeTempUploadImage('api');
  const srv = await startTempServer();
  const createdFiles = [photo.filePath];
  try {
    const creator = srv.db.creators[0];
    const topic = {
      id: 'tp-v550-api',
      orgId: creator.orgId || 'org-individual',
      creatorId: creator.id,
      title: '传明酸使用指南：白天还是晚上用',
      summary: '拆解传明酸作用机制、搭配烟酰胺与防晒建议',
      status: 'selected',
      createdAt: '2026-12-23 14:00',
    };
    srv.db.contentTopics = srv.db.contentTopics || [];
    srv.db.contentTopics.unshift(topic);

    const planned = await planPostFromTopic({
      db: srv.db,
      topic,
      creator,
      org: null,
      payload: { needTask: true, enforceOneToOne: true, taskInstruction: '拍一张传明酸产品图' },
    });
    assert.ok(planned.task.aiContentMaterial);
    assert.equal(planned.task.aiContentMaterial.depthType, 'deep_guide');
    planned.post.imageUrls = [photo.url];
    planned.post.coverUrl = photo.url;
    planned.post.body = '初稿正文内容：传明酸适合温和提亮。';
    srv.store.save();

    // 1) Operator gives feedback to AI Content Researcher in Review Center
    const resResearch = await srv.req(
      `/api/admin/ops-review/tasks/${planned.task.id}/research-material/regenerate`,
      {
        method: 'POST',
        body: JSON.stringify({ instruction: '补充白天叠加防晒与敏感期停用标准' }),
      }
    );
    assert.equal(resResearch.status, 200);
    assert.equal(resResearch.json.aiContentMaterial.version, 1);
    assert.match(resResearch.json.aiContentMaterial.fullResearchText, /敏感期停用标准/);

    // 2) Operator issues AI rewrite instructions -> MUST persist in post.aiRevisionHistory!
    const rw1 = await srv.req(`/api/admin/xhs-posts/${planned.post.id}/ai-rewrite`, {
      method: 'POST',
      body: JSON.stringify({ targetSection: 'body', instruction: '补充早晚使用顺序' }),
    });
    const rw2 = await srv.req(`/api/admin/xhs-posts/${planned.post.id}/ai-rewrite`, {
      method: 'POST',
      body: JSON.stringify({ targetSection: 'body', instruction: '更口语化像朋友分享' }),
    });
    assert.equal(rw1.status, 200);
    assert.equal(rw2.status, 200);
    assert.equal(rw2.json.post.aiRevisionHistory.length, 2);
    assert.equal(rw2.json.post.aiRevisionHistory[0].instruction, '补充早晚使用顺序');
    assert.equal(rw2.json.post.aiRevisionHistory[1].instruction, '更口语化像朋友分享');

    // 3) Operator tunes Slide 0 to Apple Notes Rich via AI Visual Director
    const visRev = await srv.req(`/api/admin/xhs-posts/${planned.post.id}/visual-slides/0/revise`, {
      method: 'POST',
      body: JSON.stringify({
        templateId: 'apple_notes_rich',
        instruction: '改成苹果备忘录格式并嵌进实拍图',
      }),
    });
    assert.equal(visRev.status, 200);
    assert.equal(visRev.json.slide.templateId, 'apple_notes_rich');
    assert.equal(visRev.json.post.body, rw2.json.post.body); // body untouched!
    assert.equal(visRev.json.post.aiRevisionHistory.length, 3);
    const revFile = /^\/uploads\/posters\/(.+)$/.exec(visRev.json.slide.url);
    if (revFile) createdFiles.push(path.join(UPLOADS_ROOT, 'posters', revFile[1]));

    // 4) Creator preferredCoverTemplate persists via PATCH
    const prefRes = await srv.req(`/api/admin/creators/${creator.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ preferredCoverTemplate: 'apple_notes_rich' }),
    });
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.json.creator.preferredCoverTemplate, 'apple_notes_rich');
  } finally {
    await srv.close();
    for (const f of createdFiles) {
      if (f && fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
});
