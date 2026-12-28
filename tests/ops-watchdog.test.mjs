import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  checkSharedFuxiAuthAlert,
  isInFuxiHarvestYieldWindow,
} from '../server/services/noteMonitorService.mjs';
import {
  dispatchWatchdogAlerts,
  evaluateAlertTransitions,
  formatAlertPayload,
  runAllHealthChecks,
} from '../server/services/opsWatchdogService.mjs';

function makeTmpFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-watchdog-test-'));
  const fuxiRoot = path.join(dir, 'fuxi');
  const showmeRoot = path.join(dir, 'showme');
  const outboxDir = path.join(dir, 'external-fuxi-outbox');
  fs.mkdirSync(path.join(fuxiRoot, '.secrets'), { recursive: true });
  fs.mkdirSync(path.join(fuxiRoot, 'data', 'harvester'), { recursive: true });
  fs.mkdirSync(path.join(fuxiRoot, 'data', 'catalog'), { recursive: true });
  fs.mkdirSync(path.join(showmeRoot, 'server', 'data'), { recursive: true });
  fs.mkdirSync(path.join(outboxDir, '2026-12-28'), { recursive: true });

  const statePath = path.join(fuxiRoot, '.secrets', 'huitun-storage-state.json');
  fs.writeFileSync(
    statePath,
    JSON.stringify({ cookies: [{ domain: '.huitun.com', name: 'sid', value: 'ok' }] }),
    'utf8'
  );
  const nowIso = '2026-12-28T07:20:00.000Z'; // 15:20 Asia/Shanghai
  const nowMs = Date.parse(nowIso);

  fs.writeFileSync(
    path.join(fuxiRoot, 'data', 'harvester', 'last-run.json'),
    JSON.stringify({ ok: true, status: 'OK', date: '2026-12-28', message: 'ok' }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(fuxiRoot, 'data', 'catalog', 'scout-state.json'),
    JSON.stringify({ mode: 'running', updatedAt: nowIso, requestsToday: 100 }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(outboxDir, '2026-12-28', 'topics-briefs.json'),
    JSON.stringify({ briefs: [{ topic_id: 'FX-1' }] }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(showmeRoot, 'server', 'data', 'note-monitor-store.json'),
    JSON.stringify({ huitunHealth: { status: 'ok', lastPollAt: nowIso } }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(showmeRoot, 'server', 'data', 'db.json'),
    JSON.stringify({ externalSyncMeta: { lastSyncedAt: '2026-12-28 15:00', lastError: '' } }),
    'utf8'
  );

  const config = {
    fuxiRoot,
    showmeRoot,
    externalFuxiOutboxDir: outboxDir,
    showmeLocalHealthUrl: 'http://127.0.0.1:5201/api/health',
    showmePublicHealthUrl: 'https://showme.datapartage.com/api/health',
    diskWarnPct: 85,
    diskCritPct: 92,
    pm2Bin: '',
    wecomWebhookUrl: '',
    emailProvider: 'auto',
    alertEmailTo: [],
    alertEmailFrom: '',
    resendApiKey: '',
    sendgridApiKey: '',
    smtpHost: '',
    smtpPort: 465,
    smtpSecure: true,
    smtpUser: '',
    smtpPass: '',
  };

  return {
    dir,
    fuxiRoot,
    showmeRoot,
    outboxDir,
    statePath,
    config,
    nowMs,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function healthyPm2(scoutRestarts = 0, showmeRestarts = 0) {
  return [
    { name: 'fuxi-sku-scout', pm2_env: { status: 'online', restart_time: scoutRestarts } },
    { name: 'showme', pm2_env: { status: 'online', restart_time: showmeRestarts } },
  ];
}

function healthyFetch() {
  return async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
}

test('yield window and shared Fuxi auth-alert guard behave accurately', () => {
  assert.equal(isInFuxiHarvestYieldWindow(new Date('2026-12-28T00:30:00+08:00')), true);
  assert.equal(isInFuxiHarvestYieldWindow(new Date('2026-12-28T07:20:00+08:00')), true);
  assert.equal(isInFuxiHarvestYieldWindow(new Date('2026-12-28T10:00:00+08:00')), false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showme-alert-guard-'));
  try {
    const stateFile = path.join(dir, 'huitun-storage-state.json');
    const alertFile = path.join(dir, 'auth-alert.json');
    fs.writeFileSync(stateFile, '{}');
    fs.writeFileSync(alertFile, JSON.stringify({ message: 'expired' }));
    const oldTime = new Date(Date.now() - 60_000);
    const newTime = new Date(Date.now() + 60_000);
    fs.utimesSync(stateFile, oldTime, oldTime);
    fs.utimesSync(alertFile, newTime, newTime);
    assert.equal(checkSharedFuxiAuthAlert(stateFile, alertFile).blocked, true);

    // Cookie refreshed newer than alert -> unblocked!
    const newerTime = new Date(Date.now() + 120_000);
    fs.utimesSync(stateFile, newerTime, newerTime);
    assert.equal(checkSharedFuxiAuthAlert(stateFile, alertFile).blocked, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('all 7 health checks pass in healthy state and detect every failure condition', async () => {
  const fx = makeTmpFixture();
  try {
    const okChecks = await runAllHealthChecks({
      config: fx.config,
      prevState: { checks: {}, pm2Restarts: {} },
      execPm2: () => healthyPm2(),
      execDf: () => 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/vda1 100 40 60 40% /\n',
      fetchFn: healthyFetch(),
      nowMs: fx.nowMs,
      skipRetryDelay: true,
    });
    assert.equal(okChecks.length, 7);
    assert.equal(okChecks.every((c) => c.ok), true);

    // Yield window exempts stale scout heartbeat
    fs.writeFileSync(
      path.join(fx.fuxiRoot, 'data', 'catalog', 'scout-state.json'),
      JSON.stringify({ mode: 'running', updatedAt: '2026-12-27T22:00:00.000Z', requestsToday: 10 })
    );
    const yieldChecks = await runAllHealthChecks({
      config: fx.config,
      prevState: { checks: {}, pm2Restarts: {} },
      execPm2: () => healthyPm2(),
      execDf: () => 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/vda1 100 40 60 40% /\n',
      fetchFn: healthyFetch(),
      nowMs: Date.parse('2026-12-28T07:20:00+08:00'),
      skipRetryDelay: true,
    });
    assert.equal(yieldChecks.find((c) => c.id === 'fuxi_scout').ok, true);

    // Trigger failures across ALL 7 checks outside yield window
    const alertFile = path.join(fx.fuxiRoot, 'data', 'harvester', 'auth-alert.json');
    fs.writeFileSync(alertFile, JSON.stringify({ message: '401 登录过期' }));
    const oldState = new Date(Date.now() - 60_000);
    const futureAlert = new Date(Date.now() + 60_000);
    fs.utimesSync(fx.statePath, oldState, oldState);
    fs.utimesSync(alertFile, futureAlert, futureAlert);

    fs.writeFileSync(
      path.join(fx.fuxiRoot, 'data', 'harvester', 'last-run.json'),
      JSON.stringify({ ok: false, status: 'AUTH_EXPIRED', date: '2026-12-27', message: 'failed' })
    );
    fs.rmSync(path.join(fx.outboxDir, '2026-12-28', 'topics-briefs.json'));
    fs.writeFileSync(
      path.join(fx.showmeRoot, 'server', 'data', 'note-monitor-store.json'),
      JSON.stringify({ huitunHealth: { status: 'error', lastPollAt: '2026-12-27T00:00:00.000Z', lastError: 'timeout' } })
    );
    fs.writeFileSync(
      path.join(fx.showmeRoot, 'server', 'data', 'db.json'),
      JSON.stringify({ externalSyncMeta: { lastError: 'sha mismatch' } })
    );

    const prevState = {
      checks: {},
      pm2Restarts: { showme: [{ at: fx.nowMs - 60_000, count: 1 }] },
    };
    const failChecks = await runAllHealthChecks({
      config: fx.config,
      prevState,
      execPm2: () => [
        { name: 'fuxi-sku-scout', pm2_env: { status: 'stopped', restart_time: 0 } },
        { name: 'showme', pm2_env: { status: 'online', restart_time: 5 } },
      ],
      execDf: () => 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/vda1 100 88 12 88% /\n',
      fetchFn: async () => new Response('bad gateway', { status: 502 }),
      nowMs: fx.nowMs,
      skipRetryDelay: true,
    });
    for (const c of failChecks) {
      assert.equal(c.ok, false, `Expected ${c.id} to fail`);
    }
  } finally {
    fx.cleanup();
  }
});

test('alert state machine enforces cooldown and emits recovery notifications', () => {
  const t0 = 1_700_000_000_000;
  const cd = 4 * 3600 * 1000;
  const failCheck = [{ id: 'showme_service', name: 'ShowMe', ok: false, severity: 'critical', summary: 'down' }];
  const okCheck = [{ id: 'showme_service', name: 'ShowMe', ok: true, severity: 'critical', summary: 'ok' }];

  const r1 = evaluateAlertTransitions(failCheck, { checks: {} }, { nowMs: t0, cooldownMs: cd });
  assert.equal(r1.shouldNotify, true);
  assert.equal(r1.newlyFailed.length, 1);

  // Within cooldown -> suppressed
  const r2 = evaluateAlertTransitions(failCheck, r1.nextState, { nowMs: t0 + 30 * 60_000, cooldownMs: cd });
  assert.equal(r2.shouldNotify, false);

  // After cooldown -> reminder sent
  const r3 = evaluateAlertTransitions(failCheck, r2.nextState, { nowMs: t0 + cd + 1000, cooldownMs: cd });
  assert.equal(r3.shouldNotify, true);
  assert.equal(r3.remindedFailed.length, 1);

  // Recovered -> immediate recovery notification
  const r4 = evaluateAlertTransitions(okCheck, r3.nextState, { nowMs: t0 + cd + 60_000, cooldownMs: cd });
  assert.equal(r4.shouldNotify, true);
  assert.equal(r4.recovered.length, 1);

  // Subsequent OK -> silent
  const r5 = evaluateAlertTransitions(okCheck, r4.nextState, { nowMs: t0 + cd + 120_000, cooldownMs: cd });
  assert.equal(r5.shouldNotify, false);
});

test('dual-channel dispatch sends valid WeCom Webhook + Resend + SendGrid payloads', async () => {
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ errcode: 0, id: 'msg_1' }), { status: 200 });
  };
  const payload = formatAlertPayload({ isTest: true, nowMs: Date.parse('2026-12-28T07:30:00Z') });

  const rResend = await dispatchWatchdogAlerts(
    {
      wecomWebhookUrl: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=TEST_ONLY',
      emailProvider: 'resend',
      resendApiKey: 're_test_only',
      alertEmailFrom: 'alerts@example.com',
      alertEmailTo: ['ops@example.com'],
    },
    payload,
    mockFetch
  );
  assert.equal(rResend.wecom.ok, true);
  assert.equal(rResend.email.ok, true);
  assert.equal(rResend.email.provider, 'resend');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.msgtype, 'markdown');
  assert.deepEqual(calls[1].body.to, ['ops@example.com']);

  const rSg = await dispatchWatchdogAlerts(
    {
      wecomWebhookUrl: '',
      emailProvider: 'sendgrid',
      sendgridApiKey: 'sg_test_only',
      alertEmailFrom: 'alerts@example.com',
      alertEmailTo: ['ops@example.com'],
    },
    payload,
    mockFetch
  );
  assert.equal(rSg.wecom.skipped, true);
  assert.equal(rSg.email.ok, true);
  assert.equal(rSg.email.provider, 'sendgrid');

  // WeCom self-built app DM reads db.json wecomAppConfig and targets paul
  const fx = makeTmpFixture();
  try {
    fs.writeFileSync(
      path.join(fx.showmeRoot, 'server', 'data', 'db.json'),
      JSON.stringify({
        wecomAppConfig: {
          enabled: true,
          corpId: 'ww_test_corp',
          agentId: '1000002',
          secret: 'sec_test_only',
        },
      }),
      'utf8'
    );
    const dmCalls = [];
    const rApp = await dispatchWatchdogAlerts(
      {
        showmeRoot: fx.showmeRoot,
        wecomAppToUser: 'paul',
        wecomWebhookUrl: '',
        emailProvider: 'auto',
        alertEmailTo: [],
      },
      payload,
      mockFetch,
      {
        sendTextFn: async (cfg, toUser, content) => {
          dmCalls.push({ cfg, toUser, content });
          return { ok: true, msgid: 'msg_dm_1' };
        },
      }
    );
    assert.equal(dmCalls.length, 1);
    assert.equal(dmCalls[0].toUser, 'paul');
    assert.equal(dmCalls[0].cfg.agentId, '1000002');
    assert.equal(rApp.wecomApp.ok, true);
    assert.equal(rApp.wecomApp.msgid, 'msg_dm_1');
    assert.equal(rApp.wecom.ok, true);
    assert.equal(rApp.email.skipped, true);
  } finally {
    fx.cleanup();
  }
});
