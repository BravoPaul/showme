import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createAppServer } from '../server/index.mjs';
import {
  getAdminJwtSecret,
  getMpJwtSecret,
  loadDotEnv,
} from '../server/env.mjs';
import { signAdminToken, verifyAdminToken } from '../server/adminAuth.mjs';
import { exchangeWechatCode, signMpToken, verifyMpToken } from '../server/mpAuth.mjs';
import {
  decryptWecomPayload,
  encryptWecomPayload,
  generateWecomCredentials,
} from '../server/wecomCrypto.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function startTestServer() {
  const dir = makeTempDir('showme-sec-');
  const dbPath = path.join(dir, 'db.json');
  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const addr = app.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    dbPath,
    dir,
    app,
    async cleanup() {
      await app.close();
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
  return { status: res.status, data, headers: res.headers };
}

test('env loader and dynamic JWT getters handle secrets safely without clobbering process.env', () => {
  const dir = makeTempDir('showme-env-');
  const envFile = path.join(dir, '.env');
  const prevAdmin = process.env.ADMIN_JWT_SECRET;
  const prevMp = process.env.MP_JWT_SECRET;
  const prevCustom = process.env.SHOWME_TEST_CUSTOM_KEY;

  try {
    process.env.ADMIN_JWT_SECRET = 'pre-existing-admin-secret';
    delete process.env.SHOWME_TEST_CUSTOM_KEY;
    fs.writeFileSync(
      envFile,
      [
        '# comment',
        'ADMIN_JWT_SECRET=should-not-override',
        'SHOWME_TEST_CUSTOM_KEY="loaded-from-dotenv"',
      ].join('\n'),
      'utf8'
    );

    const loaded = loadDotEnv(envFile);
    assert.equal(loaded, true);
    assert.equal(getAdminJwtSecret(), 'pre-existing-admin-secret');
    assert.equal(process.env.SHOWME_TEST_CUSTOM_KEY, 'loaded-from-dotenv');

    process.env.MP_JWT_SECRET = 'dynamic-mp-secret-xyz';
    assert.equal(getMpJwtSecret(), 'dynamic-mp-secret-xyz');
  } finally {
    if (prevAdmin === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = prevAdmin;
    if (prevMp === undefined) delete process.env.MP_JWT_SECRET;
    else process.env.MP_JWT_SECRET = prevMp;
    if (prevCustom === undefined) delete process.env.SHOWME_TEST_CUSTOM_KEY;
    else process.env.SHOWME_TEST_CUSTOM_KEY = prevCustom;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('JWT verification rejects expired, malformed, cross-domain, and tampered tokens', () => {
  const adminToken = signAdminToken({
    id: 'adm-test',
    username: 'tester',
    displayName: 'Test Admin',
    role: 'super_admin',
  });
  const mpToken = signMpToken('wx-openid-001');

  assert.ok(verifyAdminToken(`Bearer ${adminToken}`));
  assert.ok(verifyMpToken(`Bearer ${mpToken}`));

  // Cross-domain rejection
  assert.equal(verifyAdminToken(`Bearer ${mpToken}`), null);
  assert.equal(verifyMpToken(`Bearer ${adminToken}`), null);

  // Malformed token structures
  assert.equal(verifyAdminToken('Bearer a.b.c'), null);
  assert.equal(verifyAdminToken('Bearer not-a-token'), null);
  assert.equal(verifyMpToken('Bearer a.b.c'), null);

  // Tampered payload
  const [payload, sig] = adminToken.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ typ: 'admin', id: 'adm-evil', username: 'evil', exp: Date.now() + 60000 })
  ).toString('base64url');
  assert.equal(verifyAdminToken(`${tamperedPayload}.${sig}`), null);

  // Expired token signed with current secret
  const expiredPayload = Buffer.from(
    JSON.stringify({
      typ: 'admin',
      id: 'adm-exp',
      username: 'expired',
      role: 'super_admin',
      iat: Date.now() - 10000,
      exp: Date.now() - 1000,
    })
  ).toString('base64url');
  const expiredSig = crypto
    .createHmac('sha256', getAdminJwtSecret())
    .update(expiredPayload)
    .digest('base64url');
  assert.equal(verifyAdminToken(`${expiredPayload}.${expiredSig}`), null);

  // Forged admin token with openid field must be rejected
  const forgedWithOpenid = Buffer.from(
    JSON.stringify({
      typ: 'admin',
      id: 'adm-fake',
      username: 'fake',
      openid: 'wx-123',
      exp: Date.now() + 60000,
    })
  ).toString('base64url');
  const forgedSig = crypto
    .createHmac('sha256', getAdminJwtSecret())
    .update(forgedWithOpenid)
    .digest('base64url');
  assert.equal(verifyAdminToken(`${forgedWithOpenid}.${forgedSig}`), null);
});

test('wecomCrypto enforces PKCS#7 padding and expectedCorpId matching', () => {
  const { encodingAESKey } = generateWecomCredentials();
  const cipher = encryptWecomPayload(encodingAESKey, '<xml><Content>hi</Content></xml>', 'ww-corp-1');

  const ok = decryptWecomPayload(encodingAESKey, cipher, 'ww-corp-1');
  assert.equal(ok.msg, '<xml><Content>hi</Content></xml>');
  assert.equal(ok.receiveId, 'ww-corp-1');

  assert.throws(
    () => decryptWecomPayload(encodingAESKey, cipher, 'ww-other-corp'),
    /CorpID 不匹配/
  );

  // Empty receiveId inside payload must fail when expectedCorpId is supplied
  const emptyCorpCipher = encryptWecomPayload(encodingAESKey, '<xml>ping</xml>', '');
  assert.throws(
    () => decryptWecomPayload(encodingAESKey, emptyCorpCipher, 'ww-corp-1'),
    /CorpID 不匹配/
  );

  // Flip a byte in the second-to-last block to corrupt PKCS#7 padding bytes in final block
  const buf = Buffer.from(cipher, 'base64');
  assert.ok(buf.length >= 32);
  buf[buf.length - 17] ^= 0xff;
  assert.throws(
    () => decryptWecomPayload(encodingAESKey, buf.toString('base64'), 'ww-corp-1'),
    /PKCS#7/
  );
});

test('API security: default-deny auth, RBAC, sanitization, official MP bypass guard, rate-limit, and upload checks', async () => {
  const srv = await startTestServer();
  const { baseUrl } = srv;

  try {
    // 1) Default-deny 401 on protected routes
    const protectedEndpoints = [
      ['GET', '/api/bootstrap'],
      ['GET', '/api/auth/admin-me'],
      ['POST', '/api/admin/users', { username: 'x', password: 'password123' }],
      ['POST', '/api/admin/creators', { name: 'x' }],
      ['PATCH', '/api/creators/c-1', { name: 'hacked' }],
      ['POST', '/api/org/org-1/strategy', { orgName: 'hacked' }],
      ['POST', '/api/methodology/banned-words', { word: 'hack' }],
      ['PATCH', '/api/tasks/t-1', { title: 'hack' }],
      ['POST', '/api/wecom/app/test-connection', {}],
      ['POST', '/api/settings/llm', { enabled: true }],
    ];

    for (const [method, endpoint, body] of protectedEndpoints) {
      const resp = await jsonReq(baseUrl, endpoint, { method, body });
      assert.equal(resp.status, 401, `Expected 401 on ${method} ${endpoint}, got ${resp.status}`);
    }

    // MP token cannot access admin endpoints
    const mpUserToken = signMpToken('wx-real-user-1');
    const mpOnAdmin = await jsonReq(baseUrl, '/api/bootstrap', { token: mpUserToken });
    assert.equal(mpOnAdmin.status, 401);

    // 2) Admin login as super_admin + RBAC checks
    const adminLogin = await jsonReq(baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'admin', password: 'showme2026' },
    });
    assert.equal(adminLogin.status, 200);
    const superToken = adminLogin.data.token;
    assert.equal(adminLogin.data.adminUser.role, 'super_admin');

    const createdOp = await jsonReq(baseUrl, '/api/admin/users', {
      method: 'POST',
      token: superToken,
      body: {
        username: 'ops_sec_test',
        displayName: '安全测试运营',
        password: 'ops_password_1',
        role: 'operator',
      },
    });
    assert.equal(createdOp.status, 200);
    const opId = createdOp.data.adminUser.id;

    const opLogin = await jsonReq(baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'ops_sec_test', password: 'ops_password_1' },
    });
    assert.equal(opLogin.status, 200);
    const opToken = opLogin.data.token;
    assert.equal(opLogin.data.adminUser.role, 'operator');

    // Operator cannot create new admin users (403)
    const opCreateForbidden = await jsonReq(baseUrl, '/api/admin/users', {
      method: 'POST',
      token: opToken,
      body: { username: 'ops_unauth', password: 'password123' },
    });
    assert.equal(opCreateForbidden.status, 403);

    // Operator cannot modify another admin's password (403)
    const opPatchOtherForbidden = await jsonReq(baseUrl, '/api/admin/users/adm-root', {
      method: 'PATCH',
      token: opToken,
      body: { password: 'hackedpassword' },
    });
    assert.equal(opPatchOtherForbidden.status, 403);

    // Operator CAN change own password (200)
    const opPatchSelfOk = await jsonReq(baseUrl, `/api/admin/users/${opId}`, {
      method: 'PATCH',
      token: opToken,
      body: { password: 'ops_password_2' },
    });
    assert.equal(opPatchSelfOk.status, 200);

    // 3) Response sanitization across bootstrap, public register, and /api/mp/*
    await jsonReq(baseUrl, '/api/settings/llm', {
      method: 'POST',
      token: superToken,
      body: { enabled: true, apiKey: 'sk-super-secret-llm-12345' },
    });
    await jsonReq(baseUrl, '/api/settings/integrations', {
      method: 'POST',
      token: superToken,
      body: { wxAppId: 'wx-test-id', wxAppSecret: 'wx-super-secret-999' },
    });
    const bootstrapRes = await jsonReq(baseUrl, '/api/bootstrap', { token: superToken });
    assert.equal(bootstrapRes.status, 200);
    assert.equal(bootstrapRes.data.llmConfig.apiKey, '********');
    assert.equal(bootstrapRes.data.llmConfig.hasApiKey, true);
    assert.equal(bootstrapRes.data.integrationConfig.wxAppSecret, '********');
    assert.equal(bootstrapRes.data.integrationConfig.hasWxAppSecret, true);
    for (const c of bootstrapRes.data.creators) {
      assert.equal(c.loginPasswordHash, undefined);
    }

    // Public creator register must not leak other creators or credentials
    const pubReg = await jsonReq(baseUrl, '/api/creators/register', {
      method: 'POST',
      body: { name: '公开注册测试', niche: '极简护肤' },
    });
    assert.equal(pubReg.status, 200);
    assert.equal(pubReg.data.creators, undefined);
    assert.equal(pubReg.data.creator.loginPassword, undefined);
    assert.equal(pubReg.data.creator.loginPasswordHash, undefined);
    assert.equal(pubReg.data.creator.bindPin, undefined);
    assert.equal(pubReg.data.creator.contactInfo, undefined);

    // Official mode blocks MP demo bypass and dev code exchange when MP_ALLOW_DEV_AUTH !== '1'
    const prevAllowDev = process.env.MP_ALLOW_DEV_AUTH;
    delete process.env.MP_ALLOW_DEV_AUTH;
    try {
      await assert.rejects(
        () =>
          exchangeWechatCode('dev_local', 'fake-dev-id', {
            wxAppId: 'wx-official-id',
            wxAppSecret: 'wx-official-secret',
          }),
        (err) => err?.status === 401
      );

      const officialDevLoginBlocked = await jsonReq(baseUrl, '/api/mp/auth/login', {
        method: 'POST',
        body: { code: 'dev_test', devOpenId: 'mp-dev-sec-check-001' },
      });
      assert.equal(officialDevLoginBlocked.status, 401);

      const demoBindRes = await jsonReq(baseUrl, '/api/mp/auth/bind', {
        method: 'POST',
        token: mpUserToken,
        body: { mode: 'demo' },
      });
      assert.equal(demoBindRes.status, 403);
    } finally {
      if (prevAllowDev !== undefined) process.env.MP_ALLOW_DEV_AUTH = prevAllowDev;
    }

    // Switch back to dev mode (clear wxAppId/wxAppSecret) and check /api/mp/* sanitization
    await jsonReq(baseUrl, '/api/settings/integrations', {
      method: 'POST',
      token: superToken,
      body: { wxAppId: '', wxAppSecret: '' },
    });
    const mpDevLogin = await jsonReq(baseUrl, '/api/mp/auth/login', {
      method: 'POST',
      body: { code: 'dev_test', devOpenId: 'mp-dev-sec-check-001' },
    });
    assert.equal(mpDevLogin.status, 200);
    const mpDevToken = mpDevLogin.data.mpToken;
    const mpBindPin = await jsonReq(baseUrl, '/api/mp/auth/account-login', {
      method: 'POST',
      token: mpDevToken,
      body: { account: 'xiaoman', password: '123456' },
    });
    assert.equal(mpBindPin.status, 200);
    assert.equal(mpBindPin.data.creator.loginPassword, undefined);
    assert.equal(mpBindPin.data.creator.loginPasswordHash, undefined);
    assert.equal(mpBindPin.data.org?.contract, undefined);
    assert.equal(mpBindPin.data.org?.wecomConfig, undefined);

    const mpToday = await jsonReq(baseUrl, '/api/mp/micro-tasks/today', { token: mpDevToken });
    assert.equal(mpToday.status, 200);
    assert.equal(mpToday.data.creator.loginPassword, undefined);
    assert.equal(mpToday.data.org?.contract, undefined);
    assert.equal(mpToday.data.org?.wecomConfig, undefined);
    assert.equal(mpToday.data.bundle.currentTask?.reviewRule, undefined);

    // 4) Upload magic byte validation & malformed URL path handling
    const svgAsJpg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8').toString('base64');
    const badUpload = await jsonReq(baseUrl, '/api/mp/upload/base64', {
      method: 'POST',
      token: mpDevToken,
      body: {
        category: 'images',
        filename: 'evil.jpg',
        mimeType: 'image/jpeg',
        base64Data: svgAsJpg,
      },
    });
    assert.equal(badUpload.status, 400);

    const malformedUrlRes = await fetch(`${baseUrl}/uploads/images/%E0%A4%A`);
    assert.equal(malformedUrlRes.status, 400);

    const traversalRes = await fetch(`${baseUrl}/uploads/images/..%2Fdb.json`);
    assert.equal(traversalRes.status, 400);

    // 5) Rate limiter returns 429 on 11th failed admin login attempt
    for (let i = 0; i < 10; i += 1) {
      const attempt = await jsonReq(baseUrl, '/api/auth/admin-login', {
        method: 'POST',
        body: { username: 'probe_ratelimit_user', password: 'wrong' },
      });
      assert.equal(attempt.status, 401);
    }
    const blockedAttempt = await jsonReq(baseUrl, '/api/auth/admin-login', {
      method: 'POST',
      body: { username: 'probe_ratelimit_user', password: 'wrong' },
    });
    assert.equal(blockedAttempt.status, 429);
  } finally {
    await srv.cleanup();
  }
});
