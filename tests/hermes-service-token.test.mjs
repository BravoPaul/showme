import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { isProactiveSchedulersEnabled } from '../server/env.mjs';

function makeTmpEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-svc-token-'));
  const dbPath = path.join(dir, 'db.json');
  const fuxiDir = path.join(dir, 'fuxi-outbox');
  const hermesDir = path.join(dir, 'hermes-outbox');
  fs.mkdirSync(fuxiDir, { recursive: true });
  fs.mkdirSync(hermesDir, { recursive: true });
  return { dir, dbPath, fuxiDir, hermesDir };
}

test('HERMES_SERVICE_TOKEN grants access only to 3 sync endpoints and preserves admin JWT', async () => {
  const { dir, dbPath, fuxiDir, hermesDir } = makeTmpEnv();
  const prevEnv = {
    HERMES_SERVICE_TOKEN: process.env.HERMES_SERVICE_TOKEN,
    FUXI_OUTBOX_DIR: process.env.FUXI_OUTBOX_DIR,
    HERMES_OUTBOX_DIR: process.env.HERMES_OUTBOX_DIR,
  };
  const serviceToken = 'hermes-test-service-token-abcdef0123456789';
  process.env.HERMES_SERVICE_TOKEN = serviceToken;
  process.env.FUXI_OUTBOX_DIR = fuxiDir;
  process.env.HERMES_OUTBOX_DIR = hermesDir;

  const app = createAppServer({ dbPath, startSchedulers: false });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const svcHeaders = { Authorization: `Bearer ${serviceToken}` };

    // 1. Allowlisted routes return 200
    for (const [method, p] of [
      ['GET', '/api/admin/topics/approved-outbox?date=2026-12-28'],
      ['GET', '/api/admin/shared-profiles'],
      ['POST', '/api/admin/external-sync/run'],
    ]) {
      const resp = await fetch(`${baseUrl}${p}`, { method, headers: svcHeaders });
      assert.equal(resp.status, 200, `${method} ${p} should be 200, got ${resp.status}`);
    }

    // 2. Non-allowlisted admin routes return 403
    for (const [method, p, body] of [
      ['GET', '/api/admin/creators', undefined],
      ['PATCH', '/api/admin/topics/t-1/preferred-style', JSON.stringify({ styleId: 'zaiye_quote_card_short' })],
      ['GET', '/api/admin/external-sync/status', undefined],
      ['GET', '/api/admin/asset-library/templates', undefined],
      ['POST', '/api/admin/topics/approved-outbox', undefined],
    ]) {
      const resp = await fetch(`${baseUrl}${p}`, {
        method,
        headers: {
          ...svcHeaders,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body } : {}),
      });
      assert.equal(resp.status, 403, `${method} ${p} should be 403, got ${resp.status}`);
    }

    // 3. Wrong token returns 401
    const badResp = await fetch(`${baseUrl}/api/admin/topics/approved-outbox`, {
      headers: { Authorization: 'Bearer wrong-token-value' },
    });
    assert.equal(badResp.status, 401);

    // 4. Existing admin JWT continues to work normally
    const superAdmin = app.store.getDb().adminUsers.find((u) => u.role === 'super_admin');
    assert.ok(superAdmin, 'seeded super_admin should exist');
    const jwt = signAdminToken(superAdmin);
    const jwtResp = await fetch(`${baseUrl}/api/admin/asset-library/templates`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    assert.equal(jwtResp.status, 200);
  } finally {
    await app.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isProactiveSchedulersEnabled respects SHOWME_DISABLE_PROACTIVE_JOBS and /api/health reports env', async () => {
  const { dir, dbPath } = makeTmpEnv();
  const prevDisable = process.env.SHOWME_DISABLE_PROACTIVE_JOBS;
  const prevEnvName = process.env.SHOWME_ENV;

  try {
    delete process.env.SHOWME_DISABLE_PROACTIVE_JOBS;
    assert.equal(isProactiveSchedulersEnabled(), true);
    process.env.SHOWME_DISABLE_PROACTIVE_JOBS = '0';
    assert.equal(isProactiveSchedulersEnabled(), true);
    process.env.SHOWME_DISABLE_PROACTIVE_JOBS = '1';
    assert.equal(isProactiveSchedulersEnabled(), false);

    delete process.env.SHOWME_ENV;
    const prodApp = createAppServer({ dbPath, startSchedulers: false });
    await new Promise((resolve) => prodApp.server.listen(0, '127.0.0.1', resolve));
    const prodRes = await fetch(`http://127.0.0.1:${prodApp.server.address().port}/api/health`).then((r) => r.json());
    assert.equal(prodRes.env, 'production');
    await prodApp.close();

    process.env.SHOWME_ENV = 'dev';
    const devApp = createAppServer({ dbPath, startSchedulers: false });
    await new Promise((resolve) => devApp.server.listen(0, '127.0.0.1', resolve));
    const devRes = await fetch(`http://127.0.0.1:${devApp.server.address().port}/api/health`).then((r) => r.json());
    assert.equal(devRes.env, 'dev');
    await devApp.close();
  } finally {
    if (prevDisable === undefined) delete process.env.SHOWME_DISABLE_PROACTIVE_JOBS;
    else process.env.SHOWME_DISABLE_PROACTIVE_JOBS = prevDisable;
    if (prevEnvName === undefined) delete process.env.SHOWME_ENV;
    else process.env.SHOWME_ENV = prevEnvName;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
