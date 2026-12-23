import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-mp-review-v392-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const jsonReq = async (urlPath, { method = 'GET', token = '', body } = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    return { status: res.status, data, text };
  };

  return {
    baseUrl,
    db: app.store.getDb(),
    jsonReq,
    async cleanup() {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('v3.9.2: demo-preview and review account support multi-device login while normal creators keep 409 lock', async () => {
  const srv = await startTempServer();
  try {
    // 1. One-tap demo preview works concurrently on 2 distinct OpenIDs
    const d1Login = await srv.jsonReq('/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_demo_1', devOpenId: 'mp-dev-demo-1' },
    });
    const d2Login = await srv.jsonReq('/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_demo_2', devOpenId: 'mp-dev-demo-2' },
    });
    assert.equal(d1Login.status, 200);
    assert.equal(d2Login.status, 200);

    const demo1 = await srv.jsonReq('/api/mp/auth/demo-preview', {
      method: 'POST',
      token: d1Login.data.mpToken,
      body: {},
    });
    const demo2 = await srv.jsonReq('/api/mp/auth/demo-preview', {
      method: 'POST',
      token: d2Login.data.mpToken,
      body: {},
    });
    assert.equal(demo1.status, 200);
    assert.equal(demo1.data.demoMode, true);
    assert.equal(demo1.data.creator.id, 'c-3');
    assert.equal(demo2.status, 200);
    assert.equal(demo2.data.demoMode, true);
    assert.equal(demo2.data.creator.id, 'c-3');

    const today1 = await srv.jsonReq('/api/mp/micro-tasks/today', {
      token: d1Login.data.mpToken,
    });
    assert.equal(today1.status, 200);
    assert.equal(today1.data.bound, true);
    assert.ok(today1.data.bundle?.currentTask, 'demo preview should expose an active task');

    const posts1 = await srv.jsonReq('/api/mp/xhs-posts/today', {
      token: d1Login.data.mpToken,
    });
    assert.equal(posts1.status, 200);
    assert.equal(posts1.data.bound, true);

    // 2. Password login for review account suhe works across 2 distinct OpenIDs without mutating mpBoundOpenId
    const r1Login = await srv.jsonReq('/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_rev_1', devOpenId: 'mp-dev-rev-1' },
    });
    const r2Login = await srv.jsonReq('/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_rev_2', devOpenId: 'mp-dev-rev-2' },
    });
    const r1Bind = await srv.jsonReq('/api/mp/auth/account-login', {
      method: 'POST',
      token: r1Login.data.mpToken,
      body: { account: 'suhe', password: '123456' },
    });
    const r2Bind = await srv.jsonReq('/api/mp/auth/account-login', {
      method: 'POST',
      token: r2Login.data.mpToken,
      body: { account: 'suhe', password: '123456' },
    });
    assert.equal(r1Bind.status, 200);
    assert.equal(r2Bind.status, 200);
    assert.equal(r1Bind.data.creator.id, 'c-3');
    assert.equal(r2Bind.data.creator.id, 'c-3');

    const suheRaw = srv.db.creators.find((c) => c.id === 'c-3');
    assert.equal(suheRaw.allowMultiDeviceReview, true);
    assert.equal(suheRaw.mpBoundOpenId, undefined);

    // 3. Normal creator (xiaoman) still enforces strict 1-OpenID 409 device lock
    const n1Login = await srv.jsonReq('/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_lock_1', devOpenId: 'mp-dev-lock-1' },
    });
    const n2Login = await srv.jsonReq('/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_lock_2', devOpenId: 'mp-dev-lock-2' },
    });
    const n1Bind = await srv.jsonReq('/api/mp/auth/account-login', {
      method: 'POST',
      token: n1Login.data.mpToken,
      body: { account: 'xiaoman', password: '123456' },
    });
    const n2Bind = await srv.jsonReq('/api/mp/auth/account-login', {
      method: 'POST',
      token: n2Login.data.mpToken,
      body: { account: 'xiaoman', password: '123456' },
    });
    assert.equal(n1Bind.status, 200);
    assert.equal(n2Bind.status, 409);
  } finally {
    await srv.cleanup();
  }
});

test('v3.9.2: onboarding submit allows individual creator without XHS account and empty phone', async () => {
  const srv = await startTempServer();
  try {
    const login = await srv.jsonReq('/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_no_xhs_1', devOpenId: 'mp-dev-no-xhs-1' },
    });
    assert.equal(login.status, 200);

    const submit = await srv.jsonReq('/api/mp/onboarding/submit', {
      method: 'POST',
      token: login.data.mpToken,
      body: {
        entryType: 'individual',
        name: '测试新手博主',
        hasXhsAccount: false,
        xhsAccountInput: '',
        contactPhone: '',
        occupationCategory: '美业/护肤/健康',
        occupationDetail: '护肤新手',
        strengths: ['很会挑东西 / 爱研究避坑省钱'],
        boundaries: {
          canShowFace: false,
          canRecordVoice: true,
          canShootWorkplace: false,
        },
      },
    });
    assert.equal(submit.status, 200);
    assert.equal(submit.data.creator.name, '测试新手博主');
    assert.equal(submit.data.creator.hasXhsAccount, false);
  } finally {
    await srv.cleanup();
  }
});
