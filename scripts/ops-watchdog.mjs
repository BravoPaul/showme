#!/usr/bin/env node
import {
  dispatchWatchdogAlerts,
  evaluateAlertTransitions,
  formatAlertPayload,
  formatShanghaiTime,
  loadWatchdogConfig,
  loadWatchdogState,
  runAllHealthChecks,
  saveWatchdogState,
  summarizeConfiguredChannels,
} from '../server/services/opsWatchdogService.mjs';

const args = new Set(process.argv.slice(2));
const isStatus = args.has('--status');
const isDryRun = args.has('--dry-run');
const isTestNotify = args.has('--test-notify');

const config = loadWatchdogConfig();
const nowMs = Date.now();

if (isTestNotify) {
  const payload = formatAlertPayload({ isTest: true, nowMs });
  const results = await dispatchWatchdogAlerts(config, payload);
  console.log(JSON.stringify({ ok: true, channels: summarizeConfiguredChannels(config), results }, null, 2));
  process.exit(results.wecom.ok || results.email.ok ? 0 : 1);
}

const prevState = loadWatchdogState(config.statePath);
const checks = await runAllHealthChecks({ config, prevState, nowMs });

if (isStatus) {
  const failing = checks.filter((c) => !c.ok);
  console.log(
    JSON.stringify(
      {
        checkedAt: formatShanghaiTime(nowMs),
        allOk: failing.length === 0,
        failingCount: failing.length,
        channels: summarizeConfiguredChannels(config),
        checks,
      },
      null,
      2
    )
  );
  process.exit(failing.length === 0 ? 0 : 2);
}

const transition = evaluateAlertTransitions(checks, prevState, {
  nowMs,
  cooldownMs: config.cooldownMs,
});

if (isDryRun) {
  console.log(
    JSON.stringify(
      {
        dryRun: true,
        checkedAt: formatShanghaiTime(nowMs),
        channels: summarizeConfiguredChannels(config),
        shouldNotify: transition.shouldNotify,
        newlyFailed: transition.newlyFailed.map((c) => c.id),
        remindedFailed: transition.remindedFailed.map((c) => c.id),
        recovered: transition.recovered.map((c) => c.id),
        preview: transition.shouldNotify ? formatAlertPayload({ ...transition, nowMs }) : null,
      },
      null,
      2
    )
  );
  process.exit(0);
}

let notifyResult = null;
if (transition.shouldNotify) {
  const payload = formatAlertPayload({
    newlyFailed: transition.newlyFailed,
    remindedFailed: transition.remindedFailed,
    recovered: transition.recovered,
    nowMs,
  });
  notifyResult = await dispatchWatchdogAlerts(config, payload);
}

saveWatchdogState(config.statePath, transition.nextState);

const failingIds = checks.filter((c) => !c.ok).map((c) => c.id);
const notifyStr = notifyResult
  ? `notify(wecom=${notifyResult.wecom.ok ? 'ok' : notifyResult.wecom.skipped ? 'skip' : 'err'}, email=${notifyResult.email.ok ? 'ok' : notifyResult.email.skipped ? 'skip' : 'err'})`
  : 'notify=none';
console.log(
  `[${formatShanghaiTime(nowMs)}] ok=${checks.length - failingIds.length}/${checks.length}${failingIds.length ? ` fail=[${failingIds.join(',')}]` : ''} ${notifyStr}`
);
