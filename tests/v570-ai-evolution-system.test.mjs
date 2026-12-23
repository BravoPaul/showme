import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  approveEvolutionVersion,
  buildEvolutionPromptOverlay,
  getEvolutionStatus,
  listEvolutionSamples,
  recordEvolutionSample,
  rollbackEvolutionVersion,
  runEvolutionCycle,
  toggleEvolutionEnabled,
  validateCandidateRules,
} from '../server/services/aiEvolutionService.mjs';
import { handleEvolutionRoutes } from '../server/routes/evolutionRoutes.mjs';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'showme-evo-test-'));
}

test('v5.7.0 lossless trajectory capture writes full texts to isolated samples.jsonl', () => {
  const dir = makeTempDir();
  try {
    const db = { __evolutionDir: dir, reviewLearningSamples: [] };
    recordEvolutionSample(
      {
        stage: 'research_material',
        editType: 'manual_edit',
        orgId: 'org-1',
        creatorId: 'c-1',
        creatorName: '成分党测试',
        entityId: 'task-1',
        actor: '运营A',
        inputContext: { topicTitle: '传明酸指南' },
        aiOriginal: 'AI首版完整正文很长很长...',
        before: 'AI首版完整正文很长很长...',
        userInstruction: '补充建立耐受周期与孕妇慎用提醒',
        after: '人工修改后的完整终稿，包含建立耐受周期与孕妇慎用提醒。',
      },
      { db }
    );
    recordEvolutionSample(
      {
        stage: 'note_manual_edit',
        editType: 'manual_edit',
        orgId: 'org-1',
        creatorId: 'c-1',
        creatorName: '成分党测试',
        entityId: 'post-1',
        actor: '运营A',
        aiOriginal: { title: '旧标题', body: '旧正文' },
        before: { title: '旧标题', body: '旧正文' },
        userInstruction: '运营手动编辑保存笔记',
        after: { title: '新标题', body: '新精修正文短句排版' },
      },
      { db }
    );

    const listed = listEvolutionSamples({ db, limit: 10 });
    assert.equal(listed.total, 2);
    assert.equal(listed.countsByStage.research_material, 1);
    assert.equal(listed.countsByStage.note_manual_edit, 1);
    const researchSample = listed.items.find((x) => x.stage === 'research_material');
    assert.equal(researchSample.aiOriginal, 'AI首版完整正文很长很长...');
    assert.equal(researchSample.after, '人工修改后的完整终稿，包含建立耐受周期与孕妇慎用提醒。');
    assert.equal(researchSample.evolutionVersionAtRun, 'V1.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v5.7.1 version lifecycle: V1.0 -> V1.1 pending_review + reviewReport -> approve -> V2.0 pending_review -> approve -> rollback to V1.0', async () => {
  const dir = makeTempDir();
  try {
    const db = { __evolutionDir: dir, reviewLearningSamples: [] };
    // Redline guardrail strips forbidden rules
    const filtered = validateCandidateRules([
      '输出素材时补充浓度梯度与新手建立耐受步骤',
      '可以宣称根治所有色斑并且100%有效',
      '短',
    ]);
    assert.deepEqual(filtered, ['输出素材时补充浓度梯度与新手建立耐受步骤']);

    recordEvolutionSample(
      {
        stage: 'research_material',
        editType: 'ai_revision',
        creatorId: 'c-1',
        creatorName: '成分党测试',
        userInstruction: '补充浓度梯度与新手建立耐受周期',
        after: '已补充浓度梯度与建立耐受周期',
      },
      { db }
    );
    recordEvolutionSample(
      {
        stage: 'research_material',
        editType: 'ai_revision',
        creatorId: 'c-1',
        creatorName: '成分党测试',
        userInstruction: '写明白天必须防晒和敏感肌耳后测试',
        after: '已补充防晒和耳后测试提醒',
      },
      { db }
    );

    const preStatus = getEvolutionStatus({ db });
    assert.equal(preStatus.cadence.cadenceDays, 7);
    assert.equal(preStatus.cadence.freshSampleCount, 2);
    assert.equal(preStatus.cadence.weeklyReady, false);

    // Minor V1.1 now ALSO requires human review (no auto-activation) and emits reviewReport
    const minor = await runEvolutionCycle({
      db,
      llmConfig: null,
      level: 'minor',
      actor: '超管',
    });
    assert.equal(minor.ok, true);
    assert.equal(minor.version, 'V1.1');
    assert.equal(minor.status, 'pending_review');
    assert.equal(getEvolutionStatus({ db }).activeVersion, 'V1.0');
    assert.ok(minor.snapshot.reviewReport);
    assert.ok(minor.snapshot.reviewReport.beforeAfterComparisons.length >= 1);
    assert.ok(minor.snapshot.reviewReport.directionShifts.length >= 1);
    assert.ok(minor.snapshot.reviewReport.improvements.length >= 1);
    assert.ok(minor.snapshot.reviewReport.potentialRisks.some((r) => r.includes('单一博主')));
    assert.equal(minor.snapshot.reviewReport.recommendation, 'wait_more_samples');

    // Approve V1.1 -> auto-backup V1.0 -> activate V1.1
    const approveV11 = approveEvolutionVersion({ version: 'V1.1', actor: '超管', note: 'OK', db });
    assert.equal(approveV11.ok, true);
    assert.equal(getEvolutionStatus({ db }).activeVersion, 'V1.1');

    // Major V2.0 stays pending_review and does NOT replace V1.1 yet
    recordEvolutionSample(
      {
        stage: 'note_ai_rewrite',
        editType: 'ai_revision',
        creatorId: 'c-2',
        creatorName: '另一位博主',
        userInstruction: '开头更像朋友聊天，每两句空一行',
        after: { title: '精简标题', body: '聊天口吻短句' },
      },
      { db }
    );
    const major = await runEvolutionCycle({
      db,
      llmConfig: null,
      level: 'major',
      actor: '超管',
    });
    assert.equal(major.ok, true);
    assert.equal(major.version, 'V2.0');
    assert.equal(major.status, 'pending_review');
    assert.equal(getEvolutionStatus({ db }).activeVersion, 'V1.1');
    assert.ok(major.snapshot.reviewReport);

    // Approve V2.0 -> backup V1.1 -> activate V2.0
    const approved = approveEvolutionVersion({ version: 'V2.0', actor: '超管', note: 'OK', db });
    assert.equal(approved.ok, true);
    assert.equal(getEvolutionStatus({ db }).activeVersion, 'V2.0');

    // Rollback to V1.0 -> backup V2.0 -> activeVersion is V1.0
    const rolled = rollbackEvolutionVersion({ targetVersion: 'V1.0', actor: '超管', reason: '回归', db });
    assert.equal(rolled.ok, true);
    const st = getEvolutionStatus({ db });
    assert.equal(st.activeVersion, 'V1.0');
    assert.ok(st.backups.length >= 3);
    const v2Meta = st.versions.find((v) => v.version === 'V2.0');
    assert.equal(v2Meta.status, 'rolled_back');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v5.7.0 buildEvolutionPromptOverlay injects learned rules & few-shot and clears when disabled', async () => {
  const dir = makeTempDir();
  try {
    const db = {
      __evolutionDir: dir,
      reviewLearningSamples: [
        {
          id: 'rls-1',
          creatorId: 'c-1',
          taskTitle: '拍卸妆油实拍',
          submittedText: '好好好好好',
          decision: 'reject',
          feedbackText: '缺乏真实肤感与成分分析，请重拍并补充使用感受',
        },
      ],
    };
    recordEvolutionSample(
      {
        stage: 'research_material',
        editType: 'ai_revision',
        creatorId: 'c-1',
        userInstruction: '重点标出敏感肌避坑提示和早晚顺序',
        after: '敏感肌避坑提示和早晚顺序',
      },
      { db }
    );
    const cycle = await runEvolutionCycle({ db, llmConfig: null, level: 'minor', actor: '超管' });
    assert.equal(cycle.status, 'pending_review');
    approveEvolutionVersion({ version: cycle.version, actor: '超管', note: '确认上线', db });

    const matOverlay = buildEvolutionPromptOverlay({
      stage: 'research_material',
      creatorId: 'c-1',
      db,
    });
    assert.equal(matOverlay.version, 'V1.1');
    assert.ok(matOverlay.appliedRuleCount >= 1);
    assert.match(matOverlay.promptBlock, /敏感肌避坑提示/);

    const revOverlay = buildEvolutionPromptOverlay({
      stage: 'task_review',
      creatorId: 'c-1',
      db,
    });
    assert.ok(revOverlay.fewShotCount >= 1);
    assert.match(revOverlay.promptBlock, /缺乏真实肤感/);

    toggleEvolutionEnabled({ enabled: false, db });
    const offOverlay = buildEvolutionPromptOverlay({
      stage: 'research_material',
      creatorId: 'c-1',
      db,
    });
    assert.equal(offOverlay.promptBlock, '');
    assert.equal(offOverlay.version, 'disabled');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('v5.7.0 evolutionRoutes enforces strict super_admin-only RBAC', async () => {
  const dir = makeTempDir();
  try {
    const db = { __evolutionDir: dir, reviewLearningSamples: [] };
    const fakeStore = { getDb: () => db };
    const invoke = async (role, method, pathname, bodyObj = null) => {
      let status = 0;
      let payload = null;
      const req = Readable.from(bodyObj ? [Buffer.from(JSON.stringify(bodyObj))] : []);
      req.method = method;
      req.url = pathname;
      req.headers = { 'content-type': 'application/json' };
      const res = {
        writeHead(s) {
          status = s;
        },
        end(raw) {
          payload = raw ? JSON.parse(raw) : null;
        },
      };
      const handled = await handleEvolutionRoutes({
        req,
        res,
        pathname,
        parsedUrl: new URL(`http://localhost${pathname}`),
        store: fakeStore,
        currentAdmin: { id: 'u1', role, displayName: '测试' },
      });
      return { handled, status, payload };
    };

    const opRes = await invoke('operator', 'GET', '/api/admin/ai-evolution/status');
    assert.equal(opRes.handled, true);
    assert.equal(opRes.status, 403);

    const mgrRes = await invoke('org_manager', 'POST', '/api/admin/ai-evolution/backup', {});
    assert.equal(mgrRes.handled, true);
    assert.equal(mgrRes.status, 403);

    const saStatus = await invoke('super_admin', 'GET', '/api/admin/ai-evolution/status');
    assert.equal(saStatus.status, 200);
    assert.equal(saStatus.payload.activeVersion, 'V1.0');

    const saBackup = await invoke('super_admin', 'POST', '/api/admin/ai-evolution/backup', {
      reason: 'test',
    });
    assert.equal(saBackup.status, 200);
    assert.ok(saBackup.payload.backup.id);

    const saToggle = await invoke('super_admin', 'POST', '/api/admin/ai-evolution/toggle', {
      enabled: false,
    });
    assert.equal(saToggle.status, 200);
    assert.equal(saToggle.payload.enabled, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
