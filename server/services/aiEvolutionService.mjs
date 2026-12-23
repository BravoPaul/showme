import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getBeijingNow } from '../utils/time.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';
import { callChatCompletionWithMeta, canCallLlm, extractJsonObject } from './llmService.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_EVOLUTION_DIR = path.resolve(__dirname, '../data/ai-evolution');

const LAYER_KEYS = [
  'researchMaterialRules',
  'noteWriterRules',
  'taskReviewRules',
  'taskDispatchRules',
];

const STAGE_TO_LAYER = {
  research_material: 'researchMaterialRules',
  note_writer: 'noteWriterRules',
  note_ai_rewrite: 'noteWriterRules',
  note_manual_edit: 'noteWriterRules',
  task_review: 'taskReviewRules',
  task_dispatch: 'taskDispatchRules',
};

const STAGE_LABELS = {
  research_material: 'AI 素材',
  note_ai_rewrite: '笔记 AI 改写',
  note_manual_edit: '笔记人工改稿',
  task_review: '任务素材审核',
  task_dispatch: '任务派发编排',
  visual_slide_revise: '视觉单图重调',
};

const REDLINE_BLOCK_RE =
  /根治|包治|处方药|100%\s*有效|绝对有效|国家级|全网第一|绕过审核|无视合规|忽略禁词|编造实测|伪造体验/i;

export function resolveEvolutionDir({ db = null, evolutionDir = '' } = {}) {
  if (evolutionDir && String(evolutionDir).trim()) {
    return path.resolve(String(evolutionDir).trim());
  }
  if (db && db.__evolutionDir && String(db.__evolutionDir).trim()) {
    return path.resolve(String(db.__evolutionDir).trim());
  }
  if (process.env.SHOWME_EVOLUTION_DIR && String(process.env.SHOWME_EVOLUTION_DIR).trim()) {
    return path.resolve(String(process.env.SHOWME_EVOLUTION_DIR).trim());
  }
  return DEFAULT_EVOLUTION_DIR;
}

function getPaths(dir) {
  return {
    dir,
    versionsDir: path.join(dir, 'versions'),
    backupsDir: path.join(dir, 'backups'),
    registryPath: path.join(dir, 'registry.json'),
    samplesPath: path.join(dir, 'samples.jsonl'),
  };
}

function writeJsonAtomic(targetPath, dataObj) {
  const parent = path.dirname(targetPath);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(dataObj, null, 2), 'utf-8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function readJsonSafe(targetPath, fallback = null) {
  try {
    if (!fs.existsSync(targetPath)) return fallback;
    return JSON.parse(fs.readFileSync(targetPath, 'utf-8'));
  } catch {
    return fallback;
  }
}

function createBaselineSnapshot(nowLabel) {
  return {
    version: 'V1.0',
    major: 1,
    minor: 0,
    kind: 'baseline',
    status: 'active',
    parentVersion: null,
    createdAt: nowLabel,
    createdBy: 'system',
    summary: '初始基线版本（V1.0），保持系统默认提示词行为，无额外进化规则覆盖',
    changelog: [],
    layers: {
      researchMaterialRules: [],
      noteWriterRules: [],
      taskReviewRules: [],
      taskDispatchRules: [],
      fewShotSelectors: {
        enableReviewFewShot: true,
        enableResearchFewShot: true,
        enableNoteFewShot: true,
        maxExamplesPerPrompt: 2,
      },
    },
    orgScopedRules: {},
    creatorScopedRules: {},
    sampleIdsUsed: [],
    metrics: { samplesAnalyzed: 0 },
  };
}

function toVersionMeta(snapshot) {
  return {
    version: snapshot.version,
    major: snapshot.major,
    minor: snapshot.minor,
    kind: snapshot.kind,
    status: snapshot.status,
    parentVersion: snapshot.parentVersion || null,
    createdAt: snapshot.createdAt,
    createdBy: snapshot.createdBy || 'system',
    summary: snapshot.summary || '',
    changelog: Array.isArray(snapshot.changelog) ? snapshot.changelog : [],
    metrics: snapshot.metrics || { samplesAnalyzed: 0 },
    ...(snapshot.approvedBy ? { approvedBy: snapshot.approvedBy } : {}),
    ...(snapshot.approvedAt ? { approvedAt: snapshot.approvedAt } : {}),
    ...(snapshot.approvalNote ? { approvalNote: snapshot.approvalNote } : {}),
    ...(snapshot.rejectedBy ? { rejectedBy: snapshot.rejectedBy } : {}),
    ...(snapshot.rejectedAt ? { rejectedAt: snapshot.rejectedAt } : {}),
    ...(snapshot.rejectReason ? { rejectReason: snapshot.rejectReason } : {}),
    ...(snapshot.rollbackReason ? { rollbackReason: snapshot.rollbackReason } : {}),
    ...(snapshot.rolledBackAt ? { rolledBackAt: snapshot.rolledBackAt } : {}),
  };
}

function sanitizeVersionName(version) {
  const v = String(version || '').trim();
  if (!/^V\d+\.\d+$/.test(v)) return '';
  return v;
}

export function ensureEvolutionInitialized({ db = null, evolutionDir = '' } = {}) {
  const dir = resolveEvolutionDir({ db, evolutionDir });
  const paths = getPaths(dir);
  if (!fs.existsSync(paths.dir)) fs.mkdirSync(paths.dir, { recursive: true });
  if (!fs.existsSync(paths.versionsDir)) fs.mkdirSync(paths.versionsDir, { recursive: true });
  if (!fs.existsSync(paths.backupsDir)) fs.mkdirSync(paths.backupsDir, { recursive: true });

  const now = getBeijingNow().label;
  const v1Path = path.join(paths.versionsDir, 'V1.0.json');
  let baseline = readJsonSafe(v1Path);
  if (!baseline) {
    baseline = createBaselineSnapshot(now);
    writeJsonAtomic(v1Path, baseline);
  }

  let registry = readJsonSafe(paths.registryPath);
  if (!registry || !registry.activeVersion || !Array.isArray(registry.versions)) {
    registry = {
      enabled: true,
      activeVersion: 'V1.0',
      versions: [toVersionMeta(baseline)],
      backups: [],
      updatedAt: now,
    };
    writeJsonAtomic(paths.registryPath, registry);
  }
  if (!Array.isArray(registry.backups)) registry.backups = [];
  if (typeof registry.enabled !== 'boolean') registry.enabled = true;
  return { paths, registry };
}

export function getActiveEvolutionSnapshot({ db = null, evolutionDir = '' } = {}) {
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  const safeVer = sanitizeVersionName(registry.activeVersion) || 'V1.0';
  const snap =
    readJsonSafe(path.join(paths.versionsDir, `${safeVer}.json`)) ||
    readJsonSafe(path.join(paths.versionsDir, 'V1.0.json')) ||
    createBaselineSnapshot(getBeijingNow().label);
  return {
    enabled: Boolean(registry.enabled),
    activeVersion: snap.version || 'V1.0',
    snapshot: snap,
    registry,
  };
}

function readAllSamples(samplesPath) {
  try {
    if (!fs.existsSync(samplesPath)) return [];
    const text = fs.readFileSync(samplesPath, 'utf-8');
    if (!text.trim()) return [];
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        out.push(JSON.parse(trimmed));
      } catch {
        // skip corrupted line
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function recordEvolutionSample(sample = {}, { db = null, evolutionDir = '' } = {}) {
  try {
    const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
    const now = getBeijingNow().label;
    const entry = {
      id: sample.id || makeId('evsamp'),
      at: sample.at || now,
      stage: String(sample.stage || 'unknown').trim(),
      editType: String(sample.editType || 'manual_edit').trim(),
      orgId: String(sample.orgId || '').trim(),
      creatorId: String(sample.creatorId || '').trim(),
      creatorName: String(sample.creatorName || '').trim(),
      entityId: String(sample.entityId || '').trim(),
      actor: String(sample.actor || '系统').trim(),
      evolutionVersionAtRun: String(
        sample.evolutionVersionAtRun || registry.activeVersion || 'V1.0'
      ).trim(),
      inputContext: sample.inputContext ?? null,
      aiOriginal: sample.aiOriginal ?? null,
      before: sample.before ?? null,
      userInstruction: String(sample.userInstruction || '').trim(),
      after: sample.after ?? null,
    };
    fs.appendFileSync(paths.samplesPath, `${JSON.stringify(entry)}\n`, 'utf-8');
    return entry;
  } catch (err) {
    console.warn('[aiEvolutionService] recordEvolutionSample skipped:', err?.message || err);
    return null;
  }
}

export function listEvolutionSamples({
  db = null,
  evolutionDir = '',
  stage = '',
  orgId = '',
  creatorId = '',
  limit = 50,
} = {}) {
  const { paths } = ensureEvolutionInitialized({ db, evolutionDir });
  const all = readAllSamples(paths.samplesPath);
  const countsByStage = {};
  for (const s of all) {
    const k = String(s?.stage || 'unknown');
    countsByStage[k] = (countsByStage[k] || 0) + 1;
  }
  const cleanStage = String(stage || '').trim();
  const cleanOrg = String(orgId || '').trim();
  const cleanCreator = String(creatorId || '').trim();
  const filtered = all.filter((s) => {
    if (cleanStage && cleanStage !== 'all' && s.stage !== cleanStage) return false;
    if (cleanOrg && s.orgId !== cleanOrg) return false;
    if (cleanCreator && s.creatorId !== cleanCreator) return false;
    return true;
  });
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  return {
    total: all.length,
    filteredTotal: filtered.length,
    countsByStage,
    items: filtered.slice(-safeLimit).reverse(),
  };
}

function summarizeVal(v, maxLen = 140) {
  if (v == null) return '';
  if (typeof v === 'string') return sliceChars(v.replace(/\s+/g, ' ').trim(), 0, maxLen);
  if (typeof v === 'object') {
    if (v.title || v.body) {
      const parts = [];
      if (v.title) parts.push(`标题「${sliceChars(String(v.title).trim(), 0, 24)}」`);
      if (v.body) parts.push(`正文：${sliceChars(String(v.body).replace(/\s+/g, ' ').trim(), 0, maxLen)}`);
      return parts.join('｜');
    }
    if (v.decision || v.feedbackText) {
      return `判定=${v.decision === 'reject' ? '打回' : '通过'}${v.feedbackText ? `｜理由：${sliceChars(String(v.feedbackText).trim(), 0, 80)}` : ''}`;
    }
    return sliceChars(JSON.stringify(v), 0, maxLen);
  }
  return sliceChars(String(v), 0, maxLen);
}

export function buildEvolutionPromptOverlay({
  stage = '',
  orgId = '',
  creatorId = '',
  db = null,
  evolutionDir = '',
  topicTitle = '',
} = {}) {
  try {
    const { enabled, activeVersion, snapshot, registry: _reg } = getActiveEvolutionSnapshot({
      db,
      evolutionDir,
    });
    if (!enabled) {
      return { version: 'disabled', promptBlock: '', appliedRuleCount: 0, fewShotCount: 0 };
    }
    const layerKey = STAGE_TO_LAYER[stage];
    if (!layerKey) {
      return { version: activeVersion, promptBlock: '', appliedRuleCount: 0, fewShotCount: 0 };
    }

    const globalRules = Array.isArray(snapshot?.layers?.[layerKey])
      ? snapshot.layers[layerKey]
      : [];
    const orgRules =
      orgId && Array.isArray(snapshot?.orgScopedRules?.[orgId]?.[layerKey])
        ? snapshot.orgScopedRules[orgId][layerKey]
        : [];
    const creatorRules =
      creatorId && Array.isArray(snapshot?.creatorScopedRules?.[creatorId]?.[layerKey])
        ? snapshot.creatorScopedRules[creatorId][layerKey]
        : [];
    const mergedRules = [...new Set([...globalRules, ...orgRules, ...creatorRules])]
      .map((r) => String(r || '').trim())
      .filter(Boolean)
      .slice(0, 8);

    const selectors = snapshot?.layers?.fewShotSelectors || {};
    const maxExamples = Math.max(0, Math.min(4, Number(selectors.maxExamplesPerPrompt ?? 2)));
    const examples = [];

    if (maxExamples > 0) {
      const { paths } = ensureEvolutionInitialized({ db, evolutionDir });
      if (stage === 'task_review' && selectors.enableReviewFewShot !== false) {
        const pool = Array.isArray(db?.reviewLearningSamples) ? db.reviewLearningSamples : [];
        const withFeedback = pool.filter(
          (x) => x && (x.decision === 'approve' || x.decision === 'reject') && String(x.feedbackText || '').trim()
        );
        const prioritized = [
          ...withFeedback.filter((x) => creatorId && x.creatorId === creatorId),
          ...withFeedback.filter((x) => !creatorId || x.creatorId !== creatorId),
        ].slice(0, maxExamples);
        for (const x of prioritized) {
          examples.push(
            `- 历史案例「${sliceChars(String(x.taskTitle || ''), 0, 24)}」｜博主提交：${sliceChars(
              String(x.submittedText || '仅图/语音').replace(/\s+/g, ' '),
              0,
              60
            )} -> 人工${x.decision === 'reject' ? '打回' : '通过'}：${sliceChars(
              String(x.feedbackText || '').trim(),
              0,
              70
            )}`
          );
        }
      } else if (stage === 'research_material' && selectors.enableResearchFewShot !== false) {
        const all = readAllSamples(paths.samplesPath).filter(
          (s) => s.stage === 'research_material' && String(s.userInstruction || '').trim()
        );
        const prioritized = [
          ...all.filter((s) => creatorId && s.creatorId === creatorId).reverse(),
          ...all.filter((s) => !creatorId || s.creatorId !== creatorId).reverse(),
        ].slice(0, maxExamples);
        for (const s of prioritized) {
          examples.push(
            `- 历史修订偏好（${sliceChars(String(s.inputContext?.topicTitle || topicTitle || '同类题材'), 0, 20)}）：用户要求「${sliceChars(
              s.userInstruction,
              0,
              50
            )}」 -> 修订后要点：${summarizeVal(s.after, 90)}`
          );
        }
      } else if (
        (stage === 'note_writer' || stage === 'note_ai_rewrite' || stage === 'note_manual_edit') &&
        selectors.enableNoteFewShot !== false
      ) {
        const all = readAllSamples(paths.samplesPath).filter(
          (s) => s.stage === 'note_ai_rewrite' || s.stage === 'note_manual_edit'
        );
        const prioritized = [
          ...all.filter((s) => creatorId && s.creatorId === creatorId).reverse(),
          ...all.filter((s) => !creatorId || s.creatorId !== creatorId).reverse(),
        ].slice(0, maxExamples);
        for (const s of prioritized) {
          examples.push(
            `- 历史定稿偏好（${s.editType === 'manual_edit' ? '人工精修' : sliceChars(s.userInstruction, 0, 32)}）：${summarizeVal(s.after, 100)}`
          );
        }
      }
    }

    if (mergedRules.length === 0 && examples.length === 0) {
      return { version: activeVersion, promptBlock: '', appliedRuleCount: 0, fewShotCount: 0 };
    }

    const lines = [
      `【AI 自进化策略覆盖 · 当前版本 ${activeVersion}（严格服从上方系统硬性红线，不可削弱合规与反编造要求）】`,
    ];
    if (mergedRules.length > 0) {
      lines.push('已沉淀偏好规则：');
      mergedRules.forEach((r, idx) => lines.push(`${idx + 1}. ${r}`));
    }
    if (examples.length > 0) {
      lines.push('近期人工复核/修改参照（仅供对齐偏好，严禁抄写原句）：');
      examples.forEach((e) => lines.push(e));
    }

    return {
      version: activeVersion,
      promptBlock: lines.join('\n'),
      appliedRuleCount: mergedRules.length,
      fewShotCount: examples.length,
    };
  } catch (err) {
    console.warn('[aiEvolutionService] buildEvolutionPromptOverlay skipped:', err?.message || err);
    return { version: 'error', promptBlock: '', appliedRuleCount: 0, fewShotCount: 0 };
  }
}

export function validateCandidateRules(rules) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(rules) ? rules : []) {
    const clean = String(raw || '')
      .replace(/^[-*+•\d.、)）\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    const len = [...clean].length;
    if (len < 6 || len > 100) continue;
    if (REDLINE_BLOCK_RE.test(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

export function computeVersionDiff(baseSnap = {}, nextSnap = {}) {
  const perLayer = {};
  let totalAdded = 0;
  let totalRemoved = 0;
  for (const key of LAYER_KEYS) {
    const baseArr = Array.isArray(baseSnap?.layers?.[key]) ? baseSnap.layers[key] : [];
    const nextArr = Array.isArray(nextSnap?.layers?.[key]) ? nextSnap.layers[key] : [];
    const baseSet = new Set(baseArr);
    const nextSet = new Set(nextArr);
    const added = nextArr.filter((r) => !baseSet.has(r));
    const removed = baseArr.filter((r) => !nextSet.has(r));
    perLayer[key] = { added, removed };
    totalAdded += added.length;
    totalRemoved += removed.length;
  }
  return {
    perLayer,
    totalAdded,
    totalRemoved,
    totalChanges: totalAdded + totalRemoved,
  };
}

export function createEvolutionBackup({
  reason = 'manual',
  version = '',
  actor = '超级管理员',
  db = null,
  evolutionDir = '',
} = {}) {
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  const targetVer = sanitizeVersionName(version || registry.activeVersion) || registry.activeVersion;
  const snap =
    readJsonSafe(path.join(paths.versionsDir, `${targetVer}.json`)) ||
    createBaselineSnapshot(getBeijingNow().label);
  const now = getBeijingNow().label;
  const stamp = Date.now();
  const safeReason =
    String(reason || 'manual')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 32) || 'manual';
  const fileName = `${stamp}_${safeReason}_${targetVer}.json`;
  const backupPath = path.join(paths.backupsDir, fileName);
  const payload = {
    id: makeId('evbak'),
    fileName,
    reason: String(reason || 'manual').trim(),
    version: targetVer,
    actor: String(actor || '超级管理员').trim(),
    createdAt: now,
    registryActiveVersion: registry.activeVersion,
    enabled: registry.enabled,
    snapshot: snap,
  };
  writeJsonAtomic(backupPath, payload);

  const meta = {
    id: payload.id,
    fileName,
    reason: payload.reason,
    version: targetVer,
    actor: payload.actor,
    createdAt: now,
  };
  registry.backups = [meta, ...(Array.isArray(registry.backups) ? registry.backups : [])].slice(0, 50);
  registry.updatedAt = now;
  writeJsonAtomic(paths.registryPath, registry);
  return meta;
}

function deterministicDistillRules(samples, baseLayers) {
  const next = {
    researchMaterialRules: [...(baseLayers.researchMaterialRules || [])],
    noteWriterRules: [...(baseLayers.noteWriterRules || [])],
    taskReviewRules: [...(baseLayers.taskReviewRules || [])],
    taskDispatchRules: [...(baseLayers.taskDispatchRules || [])],
  };
  const addedNotes = [];

  for (const s of samples) {
    const layerKey = STAGE_TO_LAYER[s.stage];
    if (!layerKey) continue;
    const rawInstr = String(s.userInstruction || '').trim();
    if (!rawInstr) continue;
    let candidate = '';
    if (rawInstr === '运营手动编辑AI素材') {
      candidate = '输出素材需条理精炼、避免冗长重复，保留可直接落地的定量与步骤';
    } else if (rawInstr === '运营手动编辑保存笔记') {
      candidate = '生成成稿时贴近运营手动精修的短句口吻与核心信息密度';
    } else if (rawInstr === '运营修改AI拟定派单') {
      candidate = '拟定采集任务时保持表述具体清晰，减少无关背景要求';
    } else if (/^[a-z_]+$/i.test(rawInstr)) {
      continue;
    } else {
      const cleaned = rawInstr.replace(/^(请|帮我|麻烦|希望|需要)\s*/, '').trim();
      if ([...cleaned].length >= 6) {
        candidate = sliceChars(
          `遵循高频运营反馈：${cleaned}`,
          0,
          96
        );
      }
    }
    if (candidate && !REDLINE_BLOCK_RE.test(candidate)) {
      const merged = validateCandidateRules([...next[layerKey], candidate]);
      if (merged.length > next[layerKey].length) {
        next[layerKey] = merged;
        addedNotes.push(`[${STAGE_LABELS[s.stage] || s.stage}] 新增偏好规则：${candidate}`);
      }
    }
  }

  return {
    layers: next,
    summary:
      addedNotes.length > 0
        ? `基于 ${samples.length} 条真实修改/审核样本，提炼出 ${addedNotes.length} 条偏好优化规则`
        : `已扫描 ${samples.length} 条样本，未发现需新增的规则`,
    changelog: addedNotes.slice(0, 12),
    usedLlm: false,
  };
}

function nextVersionString(registry, activeSnap, isMajor) {
  const versions = Array.isArray(registry?.versions) ? registry.versions : [];
  if (isMajor) {
    let maxMajor = Number(activeSnap?.major || 1);
    for (const v of versions) {
      const m = Number(v?.major || 0);
      if (m > maxMajor) maxMajor = m;
    }
    return { version: `V${maxMajor + 1}.0`, major: maxMajor + 1, minor: 0 };
  }
  const major = Number(activeSnap?.major || 1);
  let maxMinor = Number(activeSnap?.minor || 0);
  for (const v of versions) {
    if (Number(v?.major) === major && Number(v?.minor || 0) > maxMinor) {
      maxMinor = Number(v.minor);
    }
  }
  return { version: `V${major}.${maxMinor + 1}`, major, minor: maxMinor + 1 };
}

export async function runEvolutionCycle({
  db = null,
  llmConfig = null,
  evolutionDir = '',
  level = 'auto',
  actor = '超级管理员',
  autoActivateMinor = true,
  dryRun = false,
} = {}) {
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  const activeVer = sanitizeVersionName(registry.activeVersion) || 'V1.0';
  const activeSnap =
    readJsonSafe(path.join(paths.versionsDir, `${activeVer}.json`)) ||
    createBaselineSnapshot(getBeijingNow().label);

  const fileSamples = readAllSamples(paths.samplesPath);
  const reviewSamplesMapped = (Array.isArray(db?.reviewLearningSamples) ? db.reviewLearningSamples : [])
    .slice(0, 30)
    .map((r) => ({
      id: `rls:${r.id}`,
      at: r.createdAt || '',
      stage: 'task_review',
      editType: 'review_feedback',
      orgId: '',
      creatorId: r.creatorId || '',
      creatorName: r.creatorName || '',
      userInstruction: String(r.feedbackText || '').trim(),
      after: { decision: r.decision, feedbackText: r.feedbackText || '' },
    }))
    .filter((r) => r.userInstruction);

  const combined = [...fileSamples, ...reviewSamplesMapped];
  const usedSet = new Set(Array.isArray(activeSnap.sampleIdsUsed) ? activeSnap.sampleIdsUsed : []);
  const freshSamples = combined.filter((s) => s?.id && !usedSet.has(s.id));
  const usableSamples = freshSamples.length > 0 ? freshSamples.slice(-40) : combined.slice(-30);

  if (usableSamples.length === 0) {
    return {
      ok: false,
      error: '暂无可用于进化的修改或审核样本，请先在工作台积累运营修改/审核记录',
    };
  }

  const baseLayers = activeSnap.layers || createBaselineSnapshot(getBeijingNow().label).layers;
  let distilled = null;

  if (canCallLlm(llmConfig)) {
    try {
      const sampleBrief = usableSamples
        .slice(-20)
        .map(
          (s, i) =>
            `${i + 1}. [${s.stage}] 指令/反馈：「${sliceChars(String(s.userInstruction || ''), 0, 80)}」｜改后摘要：${summarizeVal(s.after, 90)}`
        )
        .join('\n');
      const sysPrompt = [
        '你是独立「AI 自进化策略蒸馏器」。',
        '任务：根据运营在真实工作台中的修改指令、手动编辑和审核打回理由，提炼出简短、可执行、不冲突的偏好规则，用于未来减少反复修改。',
        '硬性红线：严禁生成任何削弱合规、允许医学根治宣称、允许编造实测体验、绕过审核或绝对化夸大的规则！每条规则长度 6~80 字，每层最多 8 条。',
        '只返回合法 JSON：{"researchMaterialRules":[],"noteWriterRules":[],"taskReviewRules":[],"taskDispatchRules":[],"summary":"一句总结本次进化改动","changelog":["具体变更1","具体变更2"]}',
      ].join('\n');
      const userPrompt = [
        `【当前激活版本】${activeSnap.version}`,
        `【当前各层已有规则（若仍合理请保留，仅在样本明确需要优化时新增或调整）】\n${JSON.stringify(
          {
            researchMaterialRules: baseLayers.researchMaterialRules || [],
            noteWriterRules: baseLayers.noteWriterRules || [],
            taskReviewRules: baseLayers.taskReviewRules || [],
            taskDispatchRules: baseLayers.taskDispatchRules || [],
          },
          null,
          2
        )}`,
        `【近期真实人工修改/审核样本（共 ${usableSamples.length} 条）】\n${sampleBrief}`,
      ].join('\n\n');
      const meta = await callChatCompletionWithMeta(llmConfig, {
        systemPrompt: sysPrompt,
        userPrompt,
        temperature: 0.25,
        timeoutMs: 85_000,
        primaryTimeoutMs: 55_000,
        fallbackTimeoutMs: 30_000,
        fastFallbackTimeoutMs: 25_000,
        reasoningEffort: 'low',
        responseFormatJson: true,
      });
      const parsed = meta?.content ? extractJsonObject(meta.content) : null;
      if (parsed && typeof parsed === 'object') {
        distilled = {
          layers: {
            researchMaterialRules: validateCandidateRules(parsed.researchMaterialRules),
            noteWriterRules: validateCandidateRules(parsed.noteWriterRules),
            taskReviewRules: validateCandidateRules(parsed.taskReviewRules),
            taskDispatchRules: validateCandidateRules(parsed.taskDispatchRules),
          },
          summary: sliceChars(String(parsed.summary || '').trim(), 0, 120),
          changelog: Array.isArray(parsed.changelog)
            ? parsed.changelog.map((x) => sliceChars(String(x || '').trim(), 0, 100)).filter(Boolean).slice(0, 12)
            : [],
          usedLlm: true,
          llmProvider: meta.provider || 'llm',
        };
      }
    } catch (err) {
      console.warn('[aiEvolutionService] LLM distill fallback:', err?.message || err);
    }
  }

  if (!distilled) {
    distilled = deterministicDistillRules(usableSamples, baseLayers);
  }

  let candidateLayers = {
    ...baseLayers,
    researchMaterialRules: validateCandidateRules(distilled.layers.researchMaterialRules),
    noteWriterRules: validateCandidateRules(distilled.layers.noteWriterRules),
    taskReviewRules: validateCandidateRules(distilled.layers.taskReviewRules),
    taskDispatchRules: validateCandidateRules(distilled.layers.taskDispatchRules),
    fewShotSelectors: baseLayers.fewShotSelectors || {
      enableReviewFewShot: true,
      enableResearchFewShot: true,
      enableNoteFewShot: true,
      maxExamplesPerPrompt: 2,
    },
  };

  let diff = computeVersionDiff(activeSnap, { layers: candidateLayers });
  if (diff.totalChanges === 0 && distilled.usedLlm) {
    const detFallback = deterministicDistillRules(usableSamples, baseLayers);
    const detDiff = computeVersionDiff(activeSnap, { layers: detFallback.layers });
    if (detDiff.totalChanges > 0) {
      distilled = detFallback;
      candidateLayers = { ...candidateLayers, ...detFallback.layers };
      diff = detDiff;
    }
  }

  if (diff.totalChanges === 0) {
    return {
      ok: false,
      error: '当前样本中未提炼出新的有效偏好变化，无需生成新版本',
    };
  }

  const isMajor =
    level === 'major' ||
    (level === 'auto' && (diff.totalChanges >= 4 || diff.totalRemoved > 0));
  const nextVerObj = nextVersionString(registry, activeSnap, isMajor);
  const now = getBeijingNow().label;
  const shouldActivate = !isMajor && Boolean(autoActivateMinor);
  const status = shouldActivate ? 'active' : 'pending_review';
  const kind = isMajor ? 'major_pending_review' : 'minor_auto';

  const candidateSnapshot = {
    version: nextVerObj.version,
    major: nextVerObj.major,
    minor: nextVerObj.minor,
    kind,
    status,
    parentVersion: activeSnap.version,
    createdAt: now,
    createdBy: String(actor || '超级管理员').trim(),
    summary:
      distilled.summary ||
      `基于 ${usableSamples.length} 条样本生成 ${nextVerObj.version}（+${diff.totalAdded} / -${diff.totalRemoved}）`,
    changelog:
      distilled.changelog.length > 0
        ? distilled.changelog
        : [`规则新增 ${diff.totalAdded} 条，精简 ${diff.totalRemoved} 条`],
    layers: candidateLayers,
    orgScopedRules: activeSnap.orgScopedRules || {},
    creatorScopedRules: activeSnap.creatorScopedRules || {},
    sampleIdsUsed: [
      ...new Set([
        ...(Array.isArray(activeSnap.sampleIdsUsed) ? activeSnap.sampleIdsUsed : []),
        ...usableSamples.map((s) => s.id).filter(Boolean),
      ]),
    ].slice(-500),
    metrics: {
      samplesAnalyzed: usableSamples.length,
      usedLlm: Boolean(distilled.usedLlm),
      ...(distilled.llmProvider ? { llmProvider: distilled.llmProvider } : {}),
      rulesAdded: diff.totalAdded,
      rulesRemoved: diff.totalRemoved,
    },
  };

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      proposedVersion: nextVerObj.version,
      isMajor,
      diff,
      candidateSnapshot,
    };
  }

  let backup = null;
  if (shouldActivate) {
    backup = createEvolutionBackup({
      reason: 'pre_minor_activate',
      version: registry.activeVersion,
      actor,
      db,
      evolutionDir,
    });
    const refreshed = ensureEvolutionInitialized({ db, evolutionDir }).registry;
    registry.backups = refreshed.backups;
  }

  writeJsonAtomic(path.join(paths.versionsDir, `${nextVerObj.version}.json`), candidateSnapshot);

  if (shouldActivate) {
    const prevEntry = registry.versions.find((v) => v.version === activeSnap.version);
    if (prevEntry) prevEntry.status = 'archived';
    const prevPath = path.join(paths.versionsDir, `${activeSnap.version}.json`);
    const prevSnap = readJsonSafe(prevPath);
    if (prevSnap) {
      prevSnap.status = 'archived';
      writeJsonAtomic(prevPath, prevSnap);
    }
    registry.activeVersion = nextVerObj.version;
  }

  registry.versions = [toVersionMeta(candidateSnapshot), ...registry.versions];
  registry.updatedAt = now;
  writeJsonAtomic(paths.registryPath, registry);

  return {
    ok: true,
    version: nextVerObj.version,
    isMajor,
    status,
    diff,
    snapshot: candidateSnapshot,
    backup,
    registry,
  };
}

export function approveEvolutionVersion({
  version = '',
  actor = '超级管理员',
  note = '',
  db = null,
  evolutionDir = '',
} = {}) {
  const safeVer = sanitizeVersionName(version);
  if (!safeVer) return { ok: false, error: '版本号格式无效' };
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  const targetMeta = registry.versions.find((v) => v.version === safeVer);
  if (!targetMeta) return { ok: false, error: `未找到版本 ${safeVer}` };
  if (targetMeta.status !== 'pending_review') {
    return { ok: false, error: `版本 ${safeVer} 当前状态为 ${targetMeta.status}，无法复核上线` };
  }
  const targetPath = path.join(paths.versionsDir, `${safeVer}.json`);
  const targetSnap = readJsonSafe(targetPath);
  if (!targetSnap) return { ok: false, error: `版本快照 ${safeVer}.json 不存在` };

  const backup = createEvolutionBackup({
    reason: 'pre_major_approve',
    version: registry.activeVersion,
    actor,
    db,
    evolutionDir,
  });
  const updatedRegistry = ensureEvolutionInitialized({ db, evolutionDir }).registry;

  const now = getBeijingNow().label;
  const oldVer = sanitizeVersionName(updatedRegistry.activeVersion);
  if (oldVer && oldVer !== safeVer) {
    const oldMeta = updatedRegistry.versions.find((v) => v.version === oldVer);
    if (oldMeta) oldMeta.status = 'archived';
    const oldPath = path.join(paths.versionsDir, `${oldVer}.json`);
    const oldSnap = readJsonSafe(oldPath);
    if (oldSnap) {
      oldSnap.status = 'archived';
      writeJsonAtomic(oldPath, oldSnap);
    }
  }

  targetSnap.status = 'active';
  targetSnap.kind = 'major_approved';
  targetSnap.approvedBy = String(actor || '超级管理员').trim();
  targetSnap.approvedAt = now;
  targetSnap.approvalNote = String(note || '').trim();
  writeJsonAtomic(targetPath, targetSnap);

  const metaInReg = updatedRegistry.versions.find((v) => v.version === safeVer);
  if (metaInReg) Object.assign(metaInReg, toVersionMeta(targetSnap));
  updatedRegistry.activeVersion = safeVer;
  updatedRegistry.updatedAt = now;
  writeJsonAtomic(paths.registryPath, updatedRegistry);

  return { ok: true, version: safeVer, snapshot: targetSnap, backup, registry: updatedRegistry };
}

export function rejectEvolutionVersion({
  version = '',
  actor = '超级管理员',
  reason = '',
  db = null,
  evolutionDir = '',
} = {}) {
  const safeVer = sanitizeVersionName(version);
  if (!safeVer) return { ok: false, error: '版本号格式无效' };
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  const targetMeta = registry.versions.find((v) => v.version === safeVer);
  if (!targetMeta) return { ok: false, error: `未找到版本 ${safeVer}` };
  if (targetMeta.status !== 'pending_review') {
    return { ok: false, error: `版本 ${safeVer} 当前状态为 ${targetMeta.status}，无法驳回` };
  }
  const now = getBeijingNow().label;
  const targetPath = path.join(paths.versionsDir, `${safeVer}.json`);
  const targetSnap = readJsonSafe(targetPath);
  if (targetSnap) {
    targetSnap.status = 'rejected';
    targetSnap.rejectedBy = String(actor || '超级管理员').trim();
    targetSnap.rejectedAt = now;
    targetSnap.rejectReason = String(reason || '').trim();
    writeJsonAtomic(targetPath, targetSnap);
    Object.assign(targetMeta, toVersionMeta(targetSnap));
  } else {
    targetMeta.status = 'rejected';
    targetMeta.rejectedBy = String(actor || '超级管理员').trim();
    targetMeta.rejectedAt = now;
    targetMeta.rejectReason = String(reason || '').trim();
  }
  registry.updatedAt = now;
  writeJsonAtomic(paths.registryPath, registry);
  return { ok: true, version: safeVer, registry };
}

export function rollbackEvolutionVersion({
  targetVersion = '',
  actor = '超级管理员',
  reason = '',
  db = null,
  evolutionDir = '',
} = {}) {
  const safeTarget = sanitizeVersionName(targetVersion);
  if (!safeTarget) return { ok: false, error: '目标版本号格式无效' };
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  if (safeTarget === registry.activeVersion) {
    return { ok: false, error: `当前已处于版本 ${safeTarget}` };
  }
  const targetPath = path.join(paths.versionsDir, `${safeTarget}.json`);
  const targetSnap = readJsonSafe(targetPath);
  if (!targetSnap) {
    return { ok: false, error: `未找到目标版本快照 ${safeTarget}` };
  }

  const backup = createEvolutionBackup({
    reason: 'pre_rollback',
    version: registry.activeVersion,
    actor,
    db,
    evolutionDir,
  });
  const updatedRegistry = ensureEvolutionInitialized({ db, evolutionDir }).registry;
  const now = getBeijingNow().label;
  const oldVer = sanitizeVersionName(updatedRegistry.activeVersion);
  if (oldVer) {
    const oldMeta = updatedRegistry.versions.find((v) => v.version === oldVer);
    if (oldMeta) {
      oldMeta.status = 'rolled_back';
      oldMeta.rollbackReason = String(reason || `回退至 ${safeTarget}`).trim();
      oldMeta.rolledBackAt = now;
    }
    const oldPath = path.join(paths.versionsDir, `${oldVer}.json`);
    const oldSnap = readJsonSafe(oldPath);
    if (oldSnap) {
      oldSnap.status = 'rolled_back';
      oldSnap.rollbackReason = String(reason || `回退至 ${safeTarget}`).trim();
      oldSnap.rolledBackAt = now;
      writeJsonAtomic(oldPath, oldSnap);
    }
  }

  targetSnap.status = 'active';
  writeJsonAtomic(targetPath, targetSnap);
  const targetMeta = updatedRegistry.versions.find((v) => v.version === safeTarget);
  if (targetMeta) targetMeta.status = 'active';
  updatedRegistry.activeVersion = safeTarget;
  updatedRegistry.updatedAt = now;
  writeJsonAtomic(paths.registryPath, updatedRegistry);

  return {
    ok: true,
    activeVersion: safeTarget,
    previousVersion: oldVer,
    backup,
    snapshot: targetSnap,
    registry: updatedRegistry,
  };
}

export function toggleEvolutionEnabled({
  enabled,
  actor = '超级管理员',
  db = null,
  evolutionDir = '',
} = {}) {
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  registry.enabled = Boolean(enabled);
  registry.updatedAt = getBeijingNow().label;
  registry.lastToggledBy = String(actor || '超级管理员').trim();
  writeJsonAtomic(paths.registryPath, registry);
  return { ok: true, enabled: registry.enabled, registry };
}

export function getEvolutionVersionDetail({ version = '', db = null, evolutionDir = '' } = {}) {
  const safeVer = sanitizeVersionName(version);
  if (!safeVer) return null;
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  const snap = readJsonSafe(path.join(paths.versionsDir, `${safeVer}.json`));
  if (!snap) return null;
  const activeVer = sanitizeVersionName(registry.activeVersion) || 'V1.0';
  const activeSnap = readJsonSafe(path.join(paths.versionsDir, `${activeVer}.json`)) || snap;
  return {
    snapshot: snap,
    diffAgainstActive: safeVer === activeVer ? null : computeVersionDiff(activeSnap, snap),
    activeVersion: activeVer,
  };
}

export function getEvolutionStatus({ db = null, evolutionDir = '' } = {}) {
  const { paths, registry } = ensureEvolutionInitialized({ db, evolutionDir });
  const activeVer = sanitizeVersionName(registry.activeVersion) || 'V1.0';
  const activeSnapshot =
    readJsonSafe(path.join(paths.versionsDir, `${activeVer}.json`)) ||
    createBaselineSnapshot(getBeijingNow().label);
  const allSamples = readAllSamples(paths.samplesPath);
  const countsByStage = {};
  for (const s of allSamples) {
    const k = String(s?.stage || 'unknown');
    countsByStage[k] = (countsByStage[k] || 0) + 1;
  }
  const pendingReviewCount = registry.versions.filter((v) => v.status === 'pending_review').length;
  return {
    enabled: Boolean(registry.enabled),
    activeVersion: activeVer,
    activeSnapshot,
    versions: registry.versions,
    backups: registry.backups || [],
    sampleCount: allSamples.length,
    reviewLearningSampleCount: Array.isArray(db?.reviewLearningSamples)
      ? db.reviewLearningSamples.length
      : 0,
    countsByStage,
    pendingReviewCount,
    updatedAt: registry.updatedAt || '',
  };
}
