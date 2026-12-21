import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.mjs';
import { signAdminToken } from '../server/adminAuth.mjs';
import { signMpToken } from '../server/mpAuth.mjs';
import sharp from 'sharp';
import { ensureWecomGuidedQrPoster } from '../server/posterRender.mjs';
import { UPLOADS_ROOT } from '../server/mediaUpload.mjs';

async function startTempServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-v370-'));
  const dbPath = path.join(tmpDir, 'db.json');

  const app = createAppServer({ dbPath, startSchedulers: false });
  await app.bootstrapDailyDualTrackData();
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const db = app.store.getDb();
  const superAdmin = db.adminUsers.find((u) => u.role === 'super_admin') || db.adminUsers[0];
  const adminToken = signAdminToken(superAdmin);

  const req = async (urlPath, opts = {}, token = adminToken) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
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

test('v3.7.0 backend-driven WeCom friend bind hide, silent vs popup account plan update, and bell inbox lifecycle', async () => {
  const srv = await startTempServer();
  try {
    const orgId = srv.db.organizations[0]?.id || 'org-individual';
    const creator = {
      id: 'cr-v370',
      orgId,
      orgName: srv.db.organizations[0]?.orgName || '测试机构',
      name: '周测试',
      xhsHandle: '@周测试',
      niche: '油痘肌修护',
      onboardingStatus: 'active',
      wecomUserId: '',
      wechatFriendAdded: false,
      accountPlan: {
        planVersion: 1,
        mode: 'existing_account',
        status: 'confirmed',
        positioningTitle: '旧定位标题',
        whatWeBuild: '旧人设描述',
        generatedAt: '2026-12-21 10:00:00',
      },
      tokenBalance: 0,
      tokenLedger: [],
    };
    srv.db.creators.push(creator);
    const mpOpenId = 'mp-openid-v370';
    srv.db.mpBindings = srv.db.mpBindings || {};
    srv.db.mpBindings[mpOpenId] = creator.id;
    srv.db.wecomAppConfig = {
      ...(srv.db.wecomAppConfig || {}),
      contactQrUrl: '/uploads/qrcodes/demo-friend.jpg',
      showMpBindCard: true,
    };
    srv.store.save();
    const mpToken = signMpToken(mpOpenId);

    // 1) Initial state: unbound, showBindCard=true, unreadCount=0, pendingPopupItem=null
    const t1 = await srv.req('/api/mp/micro-tasks/today', { method: 'GET' }, mpToken);
    assert.equal(t1.status, 200);
    assert.equal(t1.json.wecomSync.bound, false);
    assert.equal(t1.json.wecomSync.showBindCard, true);
    assert.equal(t1.json.inboxSummary.unreadCount, 0);
    assert.equal(t1.json.inboxSummary.pendingPopupItem, null);

    // 2) Admin kill switch hides bind card via API (no Mini-Program rebuild needed)
    const cfgOff = await srv.req('/api/settings/wecom-app', {
      method: 'POST',
      body: JSON.stringify({ showMpBindCard: false }),
    });
    assert.equal(cfgOff.status, 200);
    const tOff = await srv.req('/api/mp/micro-tasks/today', { method: 'GET' }, mpToken);
    assert.equal(tOff.json.wecomSync.showBindCard, false);

    // Re-enable switch & test blogger confirm-wechat-friend flips bound=true permanently
    await srv.req('/api/settings/wecom-app', {
      method: 'POST',
      body: JSON.stringify({ showMpBindCard: true }),
    });
    const confirmRes = await srv.req(
      '/api/mp/onboarding/confirm-wechat-friend',
      { method: 'POST', body: JSON.stringify({}) },
      mpToken
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.json.wecomSync.bound, true);

    // Admin can toggle wechatFriendAdded off and back on
    const toggleOff = await srv.req(`/api/admin/creators/${creator.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ wechatFriendAdded: false }),
    });
    assert.equal(toggleOff.status, 200);
    assert.equal(toggleOff.json.creator.wechatFriendAdded, false);

    const toggleOn = await srv.req(`/api/admin/creators/${creator.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ wechatFriendAdded: true }),
    });
    assert.equal(toggleOn.status, 200);
    assert.equal(toggleOn.json.creator.wechatFriendAdded, true);

    // 3) Silent account-plan PATCH creates ZERO notifications / popups
    const silentRes = await srv.req(`/api/admin/creators/${creator.id}/account-plan`, {
      method: 'PATCH',
      body: JSON.stringify({ positioningTitle: '静默微调定位' }),
    });
    assert.equal(silentRes.status, 200);
    assert.equal(silentRes.json.inboxNotification, null);
    const tSilent = await srv.req('/api/mp/micro-tasks/today', { method: 'GET' }, mpToken);
    assert.equal(tSilent.json.inboxSummary.unreadCount, 0);
    assert.equal(tSilent.json.inboxSummary.pendingPopupItem, null);

    // 4) Explicit notifyCreatorPopup=true creates auto-popup unread notification
    const popRes = await srv.req(`/api/admin/creators/${creator.id}/account-plan`, {
      method: 'PATCH',
      body: JSON.stringify({
        positioningTitle: '新版正式定位',
        notifyCreatorPopup: true,
        notifyTitle: '请更新主页定位简介',
      }),
    });
    assert.equal(popRes.status, 200);
    assert.ok(popRes.json.inboxNotification?.id);
    const msgId = popRes.json.inboxNotification.id;

    const tPop = await srv.req('/api/mp/micro-tasks/today', { method: 'GET' }, mpToken);
    assert.equal(tPop.json.inboxSummary.unreadCount, 1);
    assert.equal(tPop.json.inboxSummary.pendingPopupItem.id, msgId);

    // 5) dismiss_popup hides popup BUT keeps bell unreadCount === 1
    const dismissRes = await srv.req(
      `/api/mp/inbox/${msgId}/ack`,
      { method: 'POST', body: JSON.stringify({ action: 'dismiss_popup' }) },
      mpToken
    );
    assert.equal(dismissRes.status, 200);
    assert.equal(dismissRes.json.pendingPopupItem, null);
    assert.equal(dismissRes.json.unreadCount, 1);

    // 6) mark_read clears unreadCount to 0
    const readRes = await srv.req(
      `/api/mp/inbox/${msgId}/ack`,
      { method: 'POST', body: JSON.stringify({ action: 'mark_read' }) },
      mpToken
    );
    assert.equal(readRes.status, 200);
    assert.equal(readRes.json.unreadCount, 0);

    // 7) Custom ops notification endpoint + read-all
    const customRes = await srv.req(`/api/admin/creators/${creator.id}/notifications`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'persona_update',
        title: '简介第 2 行需补关键词',
        content: '建议改为：8年混油痘肌实测党',
        actionTarget: 'profile',
        autoPopup: true,
      }),
    });
    assert.equal(customRes.status, 200);
    const inboxCheck = await srv.req('/api/mp/inbox', { method: 'GET' }, mpToken);
    assert.equal(inboxCheck.json.unreadCount, 1);
    assert.equal(inboxCheck.json.pendingPopupItem.actionTarget, 'profile');

    const readAllRes = await srv.req(
      '/api/mp/inbox/read-all',
      { method: 'POST', body: JSON.stringify({}) },
      mpToken
    );
    assert.equal(readAllRes.status, 200);
    assert.equal(readAllRes.json.unreadCount, 0);
    assert.equal(readAllRes.json.pendingPopupItem, null);
  } finally {
    await srv.close();
  }
});

test('v3.7.1 ensureWecomGuidedQrPoster renders v4 posters for both square QR and tall card', async () => {
  const qrDir = path.join(UPLOADS_ROOT, 'qrcodes');
  fs.mkdirSync(qrDir, { recursive: true });
  const sqName = `test-sq-${Date.now()}.png`;
  const tallName = `test-tall-${Date.now()}.png`;
  const sqPath = path.join(qrDir, sqName);
  const tallPath = path.join(qrDir, tallName);
  const created = [sqPath, tallPath];

  try {
    await sharp({
      create: { width: 400, height: 400, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
    })
      .png()
      .toFile(sqPath);
    await sharp({
      create: { width: 600, height: 900, channels: 4, background: { r: 245, g: 245, b: 245, alpha: 1 } },
    })
      .png()
      .toFile(tallPath);

    const sqPosterUrl = await ensureWecomGuidedQrPoster(`/uploads/qrcodes/${sqName}`);
    const tallPosterUrl = await ensureWecomGuidedQrPoster(`/uploads/qrcodes/${tallName}`);
    assert.match(sqPosterUrl, /^\/uploads\/posters\/wecom-longpress-[0-9a-f]{12}\.jpg$/);
    assert.match(tallPosterUrl, /^\/uploads\/posters\/wecom-longpress-[0-9a-f]{12}\.jpg$/);
    assert.notEqual(sqPosterUrl, tallPosterUrl);

    const sqPosterFile = path.join(UPLOADS_ROOT, sqPosterUrl.replace(/^\/uploads\//, ''));
    const tallPosterFile = path.join(UPLOADS_ROOT, tallPosterUrl.replace(/^\/uploads\//, ''));
    created.push(sqPosterFile, tallPosterFile);

    assert.ok(fs.existsSync(sqPosterFile));
    assert.ok(fs.existsSync(tallPosterFile));

    const sqMeta = await sharp(sqPosterFile).metadata();
    const tallMeta = await sharp(tallPosterFile).metadata();
    assert.equal(sqMeta.width, 900);
    assert.equal(sqMeta.height, 1320);
    assert.equal(tallMeta.width, 900);
    assert.ok(tallMeta.height > 1320, `expected tall poster height > 1320, got ${tallMeta.height}`);
  } finally {
    for (const f of created) {
      if (fs.existsSync(f)) fs.rmSync(f, { force: true });
    }
  }
});
