import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createAppServer } from '../server/index.mjs';
import { createStore, SCHEMA_VERSION } from '../server/store.mjs';
import { resolveLocalUploadPath, UPLOADS_ROOT } from '../server/mediaUpload.mjs';
import { parseAndValidateXhsReceipt, normalizeXhsUrl } from '../server/xhsReceipt.mjs';
import { renderServerPoster } from '../server/posterRender.mjs';
import { getDateStrWithOffset, getTodayDateStr } from '../server/utils/time.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function snapshotUploads() {
  const seen = new Set();
  for (const sub of ['images', 'audio', 'posters', 'qrcodes']) {
    const dir = path.join(UPLOADS_ROOT, sub);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      seen.add(path.join(dir, name));
    }
  }
  return seen;
}

function trackAndCleanupUpload(urls, createdFiles) {
  for (const url of urls || []) {
    if (!url || typeof url !== 'string') continue;
    const localPath = resolveLocalUploadPath(url);
    if (localPath) createdFiles.add(localPath);
  }
}

async function startTestServer() {
  const dir = makeTempDir('showme-e2e-');
  const dbPath = path.join(dir, 'db.json');
  const preExistingUploads = snapshotUploads();
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const createdFiles = new Set();

  return {
    baseUrl,
    dbPath,
    dir,
    app,
    createdFiles,
    async cleanup() {
      await app.close();
      for (const filePath of snapshotUploads()) {
        if (!preExistingUploads.has(filePath)) {
          createdFiles.add(filePath);
        }
      }
      for (const filePath of createdFiles) {
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
          // ignore cleanup failure
        }
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function jsonReq(baseUrl, pathname, { method = 'GET', token = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test('full E2E closed loop: creator -> device lock -> upload -> submit -> reject -> resubmit -> concurrent approve -> publish claim', async () => {
  const srv = await startTestServer();
  const { baseUrl, createdFiles } = srv;

  try {
    // 1) Admin login
    const adminLogin = await jsonReq(baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    // 2) Create new beta creator
    const createCreator = await jsonReq(baseUrl, '/api/admin/creators', {
      method: 'POST',
      token: adminToken,
      body: {
        name: '闭环测试博主',
        xhsHandle: '@闭环实测日记',
        xhsAccountId: 'xhs-e2e-001',
        contactInfo: '13800001234',
        niche: '油痘肌精简护肤',
        loginAccount: 'e2e_creator',
        loginPassword: 'e2e_pass_123',
      },
    });
    assert.equal(createCreator.status, 200);
    const creator = createCreator.data.creator;
    assert.equal(creator.loginAccount, 'e2e_creator');

    // 3) MP Device 1 logs in and binds to creator
    const mp1 = await jsonReq(baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_e2e_1', devOpenId: 'mp-dev-e2e-device-1' },
    });
    assert.equal(mp1.status, 200);
    const mp1Token = mp1.data.mpToken;

    const mp1Bind = await jsonReq(baseUrl, '/api/mp/auth/account-login', {
      method: 'POST',
      token: mp1Token,
      body: { account: 'e2e_creator', password: 'e2e_pass_123' },
    });
    assert.equal(mp1Bind.status, 200);
    assert.equal(mp1Bind.data.creator.id, creator.id);

    // 4) MP Device 2 tries same account -> 409 conflict device lock
    const mp2 = await jsonReq(baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_e2e_2', devOpenId: 'mp-dev-e2e-device-2' },
    });
    assert.equal(mp2.status, 200);
    const mp2Bind = await jsonReq(baseUrl, '/api/mp/auth/account-login', {
      method: 'POST',
      token: mp2.data.mpToken,
      body: { account: 'e2e_creator', password: 'e2e_pass_123' },
    });
    assert.equal(mp2Bind.status, 409);

    // 5) Upload valid JPEG & minimal MP3
    const validJpegBuf = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 230, g: 120, b: 90 } },
    })
      .jpeg({ quality: 85 })
      .toBuffer();

    const upImg1 = await jsonReq(baseUrl, '/api/mp/upload/base64', {
      method: 'POST',
      token: mp1Token,
      body: {
        category: 'images',
        filename: 'photo1.jpg',
        mimeType: 'image/jpeg',
        base64Data: validJpegBuf.toString('base64'),
      },
    });
    assert.equal(upImg1.status, 200);
    trackAndCleanupUpload([upImg1.data.url], createdFiles);

    const mp3Buf = Buffer.concat([
      Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00', 'binary'),
      Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x11, 0x22, 0x33, 0x44]),
    ]);
    const upAudio = await jsonReq(baseUrl, '/api/mp/upload/base64', {
      method: 'POST',
      token: mp1Token,
      body: {
        category: 'audio',
        filename: 'voice.mp3',
        mimeType: 'audio/mpeg',
        durationSec: 4,
        base64Data: mp3Buf.toString('base64'),
      },
    });
    assert.equal(upAudio.status, 200);
    trackAndCleanupUpload([upAudio.data.url], createdFiles);

    // 6) Fetch today tasks and submit task #1
    const bundle1 = await jsonReq(baseUrl, '/api/mp/micro-tasks/today', { token: mp1Token });
    assert.equal(bundle1.status, 200);
    const task1 = bundle1.data.bundle.currentTask;
    assert.ok(task1);
    assert.equal(task1.seqNo, 1);

    const submitPayload = {
      imageUrls: [upImg1.data.url],
      inputText: '刚在自然光下拍的泡沫照片，洗完脸完全不紧绷很舒服',
      audioUrl: upAudio.data.url,
      audioDurationSec: 4,
    };
    const sub1 = await jsonReq(baseUrl, `/api/mp/micro-tasks/${task1.id}/submit?sync=1`, {
      method: 'POST',
      token: mp1Token,
      body: submitPayload,
    });
    assert.equal(sub1.status, 200);
    assert.equal(sub1.data.task.status, 'reviewing');

    // 7) Duplicate submit while reviewing must be rejected (400)
    const dupSub = await jsonReq(baseUrl, `/api/mp/micro-tasks/${task1.id}/submit?sync=1`, {
      method: 'POST',
      token: mp1Token,
      body: submitPayload,
    });
    assert.equal(dupSub.status, 400);

    // 8) Admin rejects task #1
    const rej = await jsonReq(baseUrl, `/api/admin/micro-tasks/${task1.id}/review`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'reject', publicFeedback: '请补充手背对比光影和细节描述' },
    });
    assert.equal(rej.status, 200);
    assert.equal(rej.data.task.status, 'rejected');

    // 9) Rejected task takes priority in /api/mp/micro-tasks/today
    const bundleAfterRej = await jsonReq(baseUrl, '/api/mp/micro-tasks/today', { token: mp1Token });
    assert.equal(bundleAfterRej.data.bundle.currentTask.id, task1.id);
    assert.equal(bundleAfterRej.data.bundle.currentTask.status, 'rejected');

    // 10) Unmodified resubmit must be blocked (400)
    const unmodResub = await jsonReq(baseUrl, `/api/mp/micro-tasks/${task1.id}/submit?sync=1`, {
      method: 'POST',
      token: mp1Token,
      body: submitPayload,
    });
    assert.equal(unmodResub.status, 400);

    // 11) Modified resubmit succeeds and appends revisionHistory
    const modResub = await jsonReq(baseUrl, `/api/mp/micro-tasks/${task1.id}/submit?sync=1`, {
      method: 'POST',
      token: mp1Token,
      body: {
        ...submitPayload,
        inputText: '窗边自然光重新实拍了一张细节，手背涂开完全不搓泥也很透气',
      },
    });
    assert.equal(modResub.status, 200);
    assert.equal(modResub.data.task.status, 'reviewing');
    assert.equal(modResub.data.task.resubmitCount, 1);

    const bootstrapAfterResub = await jsonReq(baseUrl, '/api/bootstrap', { token: adminToken });
    const adminTask1 = bootstrapAfterResub.data.microTasks.find((t) => t.id === task1.id);
    assert.equal(adminTask1.revisionHistory.length, 1);

    // 12) Concurrent double approval is idempotent and produces single XHS post + Beijing timestamp
    const [appA, appB] = await Promise.all([
      jsonReq(baseUrl, `/api/admin/micro-tasks/${task1.id}/review`, {
        method: 'POST',
        token: adminToken,
        body: { decision: 'approve' },
      }),
      jsonReq(baseUrl, `/api/admin/micro-tasks/${task1.id}/review`, {
        method: 'POST',
        token: adminToken,
        body: { decision: 'approve' },
      }),
    ]);
    assert.equal(appA.status, 200);
    assert.equal(appB.status, 200);
    assert.equal(appB.data.task.status, 'approved');
    assert.notEqual(appB.data.task.reviewResult.reviewedAt, '刚刚');

    const latestCreator = appB.data.creators.find((c) => c.id === creator.id);
    assert.equal(latestCreator.taskExecution.weeklyCompleted, 1);
    assert.equal(latestCreator.tokenBalance, Number(task1.rewardTokens));

    const creatorTodayPosts = appB.data.xhsPosts.filter(
      (p) => p.creatorId === creator.id && p.dateStr === task1.dateStr
    );
    assert.equal(creatorTodayPosts.length, 1);
    trackAndCleanupUpload([creatorTodayPosts[0].coverUrl, ...(creatorTodayPosts[0].imageUrls || [])], createdFiles);

    // 13) Title > 20 chars blocked when publishing as ready
    const longTitleRes = await jsonReq(baseUrl, '/api/admin/xhs-posts', {
      method: 'POST',
      token: adminToken,
      body: {
        id: creatorTodayPosts[0].id,
        creatorId: creator.id,
        dateStr: task1.dateStr,
        title: '这是一个肯定超过二十个字符长度的小红书违规超长标题测试',
        body: '测试正文内容',
        publishStatus: 'ready',
      },
    });
    assert.equal(longTitleRes.status, 400);

    // 14) Valid title <= 20 chars confirms and readies XHS post
    const readyRes = await jsonReq(baseUrl, '/api/admin/xhs-posts', {
      method: 'POST',
      token: adminToken,
      body: {
        id: creatorTodayPosts[0].id,
        creatorId: creator.id,
        dateStr: task1.dateStr,
        title: '实测一周｜早晚精简护肤真实记录',
        body: '自然光窗边实拍，早晚精简护肤两步稳住状态。',
        tagsText: '#精简护肤 #真实实测',
        imageUrls: [upImg1.data.url],
        publishStatus: 'ready',
      },
    });
    assert.equal(readyRes.status, 200);
    const readyPost = readyRes.data.post;
    assert.equal(readyPost.publishStatus, 'ready');

    // 15) PATCH with notifyWecom: false does not send duplicate WeCom notice
    const patchNoDup = await jsonReq(baseUrl, `/api/admin/xhs-posts/${readyPost.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: {
        title: '实测一周｜早晚精简两步稳住状态',
        publishStatus: 'ready',
        notifyWecom: false,
      },
    });
    assert.equal(patchNoDup.status, 200);
    assert.equal(patchNoDup.data.wecomNotify, null);

    // 16) MP sees ready post and claims publish
    const mpPosts = await jsonReq(baseUrl, '/api/mp/xhs-posts/today', { token: mp1Token });
    assert.equal(mpPosts.status, 200);
    assert.equal(mpPosts.data.posts.length, 1);

    const claimRes = await jsonReq(baseUrl, `/api/mp/xhs-posts/${readyPost.id}/claim-publish`, {
      method: 'POST',
      token: mp1Token,
      body: {},
    });
    assert.equal(claimRes.status, 200);
    assert.equal(claimRes.data.post.publishStatus, 'claimed');
  } finally {
    await srv.cleanup();
  }
});

test('store resilience: corrupt db backup recovery and 7-day stale pending task pruning', () => {
  const dir = makeTempDir('showme-store-');
  const dbPath = path.join(dir, 'db.json');

  try {
    // 1) Corrupt JSON creates .corrupt.<ts> backup and re-seeds cleanly
    fs.writeFileSync(dbPath, '{ broken-json ::: ', 'utf8');
    const store1 = createStore(dbPath);
    const db1 = store1.load();
    assert.equal(db1.schemaVersion, SCHEMA_VERSION);
    const files = fs.readdirSync(dir);
    const corruptBackup = files.find((f) => f.startsWith('db.json.corrupt.'));
    assert.ok(corruptBackup, 'Expected db.json.corrupt.* backup file');
    assert.equal(fs.readFileSync(path.join(dir, corruptBackup), 'utf8'), '{ broken-json ::: ');

    // 2) Stale (>7d) pending task without submission is pruned, while approved historical task is kept
    const staleDate = getDateStrWithOffset(-10);
    const todayDate = getTodayDateStr();
    db1.microTasks = [
      {
        id: 'mt-stale-pending',
        creatorId: 'c-1',
        dateStr: staleDate,
        seqNo: 1,
        status: 'pending',
        title: 'stale pending',
        instruction: 'stale',
      },
      {
        id: 'mt-stale-approved',
        creatorId: 'c-1',
        dateStr: staleDate,
        seqNo: 2,
        status: 'approved',
        title: 'old approved',
        instruction: 'keep',
        submission: { submittedAt: staleDate, imageUrls: ['/uploads/images/x.jpg'] },
      },
      {
        id: 'mt-fresh-pending',
        creatorId: 'c-1',
        dateStr: todayDate,
        seqNo: 1,
        status: 'pending',
        title: 'fresh',
        instruction: 'fresh',
      },
    ];
    store1.save();

    const store2 = createStore(dbPath);
    const db2 = store2.load();
    const ids = db2.microTasks.map((t) => t.id);
    assert.equal(ids.includes('mt-stale-pending'), false);
    assert.equal(ids.includes('mt-stale-approved'), true);
    assert.equal(ids.includes('mt-fresh-pending'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('utilities: XHS URL query-param dedup, posterRender emoji surrogate safety, and Beijing date format', async () => {
  // 1) XHS receipt dedup strips ?xsec_token=... query strings
  const raw1 = 'https://www.xiaohongshu.com/explore/abc123def?xsec_token=tokenA&xsec_source=pc_feed';
  const raw2 = 'https://www.xiaohongshu.com/explore/abc123def?xsec_token=tokenB';
  assert.equal(normalizeXhsUrl(raw1, true), normalizeXhsUrl(raw2, true));

  const dupResult = parseAndValidateXhsReceipt(raw2, 'task-new', [
    { id: 'task-old', publishedNoteUrl: raw1 },
  ]);
  assert.equal(dupResult.ok, false);
  assert.match(dupResult.error, /已被其他任务打卡使用过/);

  // 2) posterRender handles emoji headline safely without splitting UTF-16 surrogate pairs
  let rendered = null;
  try {
    rendered = await renderServerPoster({
      taskId: 'test-emoji',
      headline: '✨油痘肌精简护肤实测💧 / 早晚2步稳住泛红🔥',
      subline: '🌿真实体验记录',
      authorHandle: '@测试达人',
      theme: 'rose',
    });
    assert.ok(rendered.url.startsWith('/uploads/posters/'));
    assert.equal(fs.existsSync(rendered.filePath), true);
    const meta = await sharp(rendered.filePath).metadata();
    assert.equal(meta.width, 900);
    assert.equal(meta.height, 1200);
  } finally {
    if (rendered?.filePath && fs.existsSync(rendered.filePath)) {
      fs.unlinkSync(rendered.filePath);
    }
  }

  // 3) getTodayDateStr matches Beijing UTC+8 calendar date
  const todayStr = getTodayDateStr();
  assert.match(todayStr, /^\d{4}-\d{2}-\d{2}$/);
  const bjExpected = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  assert.equal(todayStr, bjExpected);
});
