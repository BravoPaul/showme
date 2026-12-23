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

const LAYER_META = {
  researchMaterialRules: { label: 'AI 素材', defaultDesc: '走默认深度科普/客观结构' },
  noteWriterRules: { label: '笔记主笔', defaultDesc: '按账号基因卡与分镜默认行文' },
  taskReviewRules: { label: '任务素材审核', defaultDesc: '按 5 条务实质检铁律判定' },
  taskDispatchRules: { label: '任务派发编排', defaultDesc: '按标准采集任务模板拟定' },
};

const DEFAULT_CADENCE_DAYS = 7;
const RECOMMENDED_MIN_SAMPLES = 5;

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
    ...(snapshot.reviewReport ? { reviewReport: snapshot.reviewReport } : {}),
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

function parseLabelMs(label) {
  const s = String(label || '').trim();
  if (!s) return 0;
  const isoLike = s.includes('T') ? s : s.replace(' ', 'T') + '+08:00';
  const ms = Date.parse(isoLike);
  return Number.isFinite(ms) ? ms : 0;
}

function computeWeeklyCadence(registry, allSamples = [], db = null, activeSnapshot = null) {
  const reviewSamplesMapped = (Array.isArray(db?.reviewLearningSamples) ? db.reviewLearningSamples : [])
    .slice(0, 50)
    .map((r) => ({
      id: `rls:${r.id}`,
      at: r.createdAt || '',
      userInstruction: String(r.feedbackText || '').trim(),
    }))
    .filter((r) => r.userInstruction);
  const combined = [...allSamples, ...reviewSamplesMapped];
  const usedSet = new Set(Array.isArray(activeSnapshot?.sampleIdsUsed) ? activeSnapshot.sampleIdsUsed : []);
  const freshSampleCount = combined.filter((s) => s?.id && !usedSet.has(s.id)).length;

  const nonBaselineVersions = (Array.isArray(registry?.versions) ? registry.versions : []).filter(
    (v) => v && v.kind !== 'baseline' && v.version !== 'V1.0'
  );
  let lastEvaluatedAt = nonBaselineVersions[0]?.createdAt || '';
  if (!lastEvaluatedAt && combined.length > 0) {
    lastEvaluatedAt = combined[0]?.at || '';
  }
  const refMs = parseLabelMs(lastEvaluatedAt);
  const daysSinceLastWindow =
    refMs > 0 ? Math.max(0, Math.floor((Date.now() - refMs) / 86_400_000)) : 0;
  const daysRemaining = Math.max(0, DEFAULT_CADENCE_DAYS - daysSinceLastWindow);
  const pendingReviewCount = (Array.isArray(registry?.versions) ? registry.versions : []).filter(
    (v) => v?.status === 'pending_review'
  ).length;
  const weeklyReady =
    (freshSampleCount >= RECOMMENDED_MIN_SAMPLES && daysSinceLastWindow >= DEFAULT_CADENCE_DAYS) ||
    freshSampleCount >= 12;
  const weeklyAuditDue = weeklyReady && pendingReviewCount === 0;

  let statusHint = '';
  if (pendingReviewCount > 0) {
    statusHint = `已有 ${pendingReviewCount} 个候选版本待超管复核，请先查看对比报告并决定发布或驳回`;
  } else if (freshSampleCount === 0) {
    statusHint = `本周期尚无新增修改/审核样本，建议继续观察积累满 ${DEFAULT_CADENCE_DAYS} 天`;
  } else if (weeklyReady) {
    statusHint = `已满足建议评估条件（新增 ${freshSampleCount} 条样本 · 窗口 ${daysSinceLastWindow} 天），可发起进化评估并生成对比报告`;
  } else {
    statusHint = `已积累 ${freshSampleCount} 条新样本（周期已过 ${daysSinceLastWindow}/${DEFAULT_CADENCE_DAYS} 天），建议积累满一周后再发起进化评估`;
  }

  return {
    cadenceDays: DEFAULT_CADENCE_DAYS,
    recommendedMinSamples: RECOMMENDED_MIN_SAMPLES,
    lastEvaluatedAt,
    daysSinceLastWindow,
    daysRemaining,
    freshSampleCount,
    weeklyReady,
    weeklyAuditDue,
    statusHint,
  };
}

function buildEvolutionReviewReport({
  activeSnap,
  candidateLayers,
  diff,
  usableSamples,
  llmParsed = null,
  cadence,
}) {
  const beforeAfterComparisons = [];
  if (Array.isArray(llmParsed?.beforeAfterComparisons) && llmParsed.beforeAfterComparisons.length > 0) {
    for (const row of llmParsed.beforeAfterComparisons.slice(0, 6)) {
      if (!row || typeof row !== 'object') continue;
      beforeAfterComparisons.push({
        stageLabel: sliceChars(String(row.stageLabel || '').trim() || '综合', 0, 20),
        beforeBehavior: sliceChars(String(row.beforeBehavior || '').trim() || '当前默认表现', 0, 140),
        afterBehavior: sliceChars(String(row.afterBehavior || '').trim() || '按新规则微调输出', 0, 160),
        sampleBasis: sliceChars(String(row.sampleBasis || '').trim() || `基于 ${usableSamples.length} 条样本`, 0, 80),
      });
    }
  }
  if (beforeAfterComparisons.length === 0) {
    for (const key of LAYER_KEYS) {
      const layerDiff = diff.perLayer?.[key];
      if (!layerDiff || (layerDiff.added.length === 0 && layerDiff.removed.length === 0)) continue;
      const meta = LAYER_META[key] || { label: key, defaultDesc: '当前默认行为' };
      const prevRules = Array.isArray(activeSnap?.layers?.[key]) ? activeSnap.layers[key] : [];
      const nextRules = Array.isArray(candidateLayers?.[key]) ? candidateLayers[key] : [];
      const basisSamples = usableSamples.filter((s) => STAGE_TO_LAYER[s.stage] === key).slice(-2);
      const sampleBasis =
        basisSamples.length > 0
          ? basisSamples
              .map((s) => `「${sliceChars(String(s.userInstruction || '').trim(), 0, 26)}」`)
              .join('、')
          : `基于本窗口 ${usableSamples.length} 条样本`;
      beforeAfterComparisons.push({
        stageLabel: meta.label,
        beforeBehavior:
          prevRules.length > 0
            ? `当前已有 ${prevRules.length} 条规则（如：${sliceChars(prevRules[0], 0, 40)}）`
            : meta.defaultDesc,
        afterBehavior:
          layerDiff.added.length > 0
            ? `新增 ${layerDiff.added.length} 条规则（重点：${sliceChars(layerDiff.added[0], 0, 56)}）${layerDiff.removed.length > 0 ? `，精简 ${layerDiff.removed.length} 条` : ''}`
            : `精简移除 ${layerDiff.removed.length} 条旧规则，共保留 ${nextRules.length} 条`,
        sampleBasis,
      });
    }
  }

  const directionShifts = (
    Array.isArray(llmParsed?.directionShifts) ? llmParsed.directionShifts : []
  )
    .map((s) => sliceChars(String(s || '').trim(), 0, 120))
    .filter(Boolean)
    .slice(0, 6);
  if (directionShifts.length === 0) {
    if ((diff.perLayer?.researchMaterialRules?.added || []).length > 0) {
      directionShifts.push('AI 素材：会更主动补齐样本中反复强调的细节与限定条件，输出结构更贴合团队习惯');
    }
    if ((diff.perLayer?.noteWriterRules?.added || []).length > 0) {
      directionShifts.push('笔记主笔：语气、结构与信息密度会向运营高频精修风格靠拢');
    }
    if ((diff.perLayer?.taskReviewRules?.added || []).length > 0) {
      directionShifts.push('任务审核：预审判定标准会向历史人工打回/放行尺度对齐');
    }
    if ((diff.perLayer?.taskDispatchRules?.added || []).length > 0) {
      directionShifts.push('任务派发：拟定的博主拍摄指令会更聚焦关键动作，减少冗余背景要求');
    }
  }

  const improvements = (Array.isArray(llmParsed?.improvements) ? llmParsed.improvements : [])
    .map((s) => sliceChars(String(s || '').trim(), 0, 120))
    .filter(Boolean)
    .slice(0, 6);
  if (improvements.length === 0) {
    for (const key of LAYER_KEYS) {
      for (const r of diff.perLayer?.[key]?.added || []) {
        improvements.push(`[${LAYER_META[key]?.label || key}] ${sliceChars(r, 0, 90)}`);
        if (improvements.length >= 6) break;
      }
      if (improvements.length >= 6) break;
    }
  }

  const potentialRisks = (Array.isArray(llmParsed?.potentialRisks) ? llmParsed.potentialRisks : [])
    .map((s) => sliceChars(String(s || '').trim(), 0, 130))
    .filter(Boolean)
    .slice(0, 4);

  // Deterministic, non-bypassable risk guardrails
  const riskPush = (msg) => {
    if (!potentialRisks.includes(msg)) potentialRisks.push(msg);
  };
  if (usableSamples.length < RECOMMENDED_MIN_SAMPLES) {
    riskPush(
      `本次仅基于 ${usableSamples.length} 条样本提炼（建议每周至少 ${RECOMMENDED_MIN_SAMPLES} 条），存在对偶然修改过拟合的风险`
    );
  }
  if (cadence && cadence.daysSinceLastWindow < DEFAULT_CADENCE_DAYS) {
    riskPush(
      `距上次进化窗口尚未满 ${DEFAULT_CADENCE_DAYS} 天（当前第 ${cadence.daysSinceLastWindow} 天），样本时间跨度较短，建议谨慎评估`
    );
  }
  const creatorMap = new Map();
  for (const s of usableSamples) {
    if (s?.creatorId) creatorMap.set(s.creatorId, s.creatorName || s.creatorId);
  }
  if (creatorMap.size === 1 && usableSamples.length >= 2) {
    const onlyName = [...creatorMap.values()][0];
    riskPush(`样本全部集中于单一博主（${onlyName}），全局生效后可能导致其他风格博主输出偏移`);
  }
  if (diff.totalChanges >= 4 || diff.totalRemoved > 0) {
    riskPush(
      `本次涉及 ${diff.totalChanges} 处规则增删，影响面较大，发布后建议重点抽检前 3 篇输出，如效果变差请立即一键回退`
    );
  }
  if (potentialRisks.length < 2) {
    if ((diff.perLayer?.researchMaterialRules?.added || []).length > 0) {
      riskPush('素材规则增多后，可能让原本简单的实拍主题也变得篇幅偏长或结构偏死板');
    }
    if ((diff.perLayer?.noteWriterRules?.added || []).length > 0) {
      riskPush('全局写作偏好过强时，可能导致不同博主的口吻逐渐趋同');
    }
    if ((diff.perLayer?.taskReviewRules?.added || []).length > 0) {
      riskPush('审核偏好收紧后，可能误伤部分信息完整但表达偏口语的正常素材');
    }
  }

  let recommendation =
    llmParsed?.recommendation === 'recommend_publish' ||
    llmParsed?.recommendation === 'cautious_review' ||
    llmParsed?.recommendation === 'wait_more_samples'
      ? llmParsed.recommendation
      : 'cautious_review';
  if (usableSamples.length < 3) {
    recommendation = 'wait_more_samples';
  } else if (usableSamples.length < RECOMMENDED_MIN_SAMPLES && recommendation === 'recommend_publish') {
    recommendation = 'cautious_review';
  } else if (
    cadence &&
    cadence.daysSinceLastWindow < DEFAULT_CADENCE_DAYS &&
    recommendation === 'recommend_publish'
  ) {
    recommendation = 'cautious_review';
  }

  const recommendationReason =
    sliceChars(String(llmParsed?.recommendationReason || '').trim(), 0, 140) ||
    (recommendation === 'wait_more_samples'
      ? `当前样本仅 ${usableSamples.length} 条，建议继续积累满一周（≥ ${RECOMMENDED_MIN_SAMPLES} 条）后再决定是否发布`
      : recommendation === 'recommend_publish'
        ? `样本量与跨度较充足，已清晰列出偏移方向与潜在风险，请超管核对后发布`
        : '已生成前后对比与风险提示，请超管重点评估方向偏移与副作用后再决定上线或驳回');

  return {
    beforeAfterComparisons,
    directionShifts,
    improvements,
    potentialRisks: potentialRisks.slice(0, 6),
    recommendation,
    recommendationReason,
  };
}

export async function runEvolutionCycle({
  db = null,
  llmConfig = null,
  evolutionDir = '',
  level = 'auto',
  actor = '超级管理员',
  autoActivateMinor = false,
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
  const cadence = computeWeeklyCadence(registry, fileSamples, db, activeSnap);
  let distilled = null;
  let llmParsedRaw = null;

  if (canCallLlm(llmConfig)) {
    try {
      const sampleBrief = usableSamples
        .slice(-20)
        .map(
          (s, i) =>
            `${i + 1}. [${s.stage}] 博主=${s.creatorName || s.creatorId || '未知'}｜指令/反馈：「${sliceChars(String(s.userInstruction || ''), 0, 80)}」｜改后摘要：${summarizeVal(s.after, 90)}`
        )
        .join('\n');
      const sysPrompt = [
        '你是独立「AI 自进化策略蒸馏与风险评审器」。',
        '任务：根据运营积累的修改指令、手动编辑和审核打回理由，提炼简短、可执行、不冲突的偏好规则，并客观出具给超级管理员审阅的【进化前后对比与风险报告】。',
        '硬性红线：严禁生成任何削弱合规、允许医学根治宣称、允许编造实测体验、绕过审核或绝对化夸大的规则！每条规则长度 6~80 字，每层最多 8 条。',
        '评审要求：必须客观诚实指出「进化后模型大概会往哪个方向偏」以及「可能带来的副作用/风险」（禁止只报喜不报忧！例如篇幅变长、口吻趋同、审核变严、单一博主过拟合等）。',
        '只返回合法 JSON：{"researchMaterialRules":[],"noteWriterRules":[],"taskReviewRules":[],"taskDispatchRules":[],"summary":"一句总结本次进化改动","changelog":["具体变更1"],"beforeAfterComparisons":[{"stageLabel":"AI 素材","beforeBehavior":"...","afterBehavior":"...","sampleBasis":"..."}],"directionShifts":["模型会更偏向..."],"improvements":["具体优化了..."],"potentialRisks":["可能出现的问题/副作用..."],"recommendation":"recommend_publish或cautious_review或wait_more_samples","recommendationReason":"一句理由"}',
      ].join('\n');
      const userPrompt = [
        `【当前激活版本】${activeSnap.version}`,
        `【当前观察周期】${cadence.daysSinceLastWindow}/${cadence.cadenceDays} 天｜本窗口新增样本 ${usableSamples.length} 条`,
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
        llmParsedRaw = parsed;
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
  const kind = isMajor
    ? 'major_pending_review'
    : shouldActivate
      ? 'minor_auto'
      : 'minor_pending_review';
  const reviewReport = buildEvolutionReviewReport({
    activeSnap,
    candidateLayers,
    diff,
    usableSamples,
    llmParsed: llmParsedRaw,
    cadence,
  });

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
    reviewReport,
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
  targetSnap.kind =
    targetSnap.minor === 0 && Number(targetSnap.major || 1) > 1
      ? 'major_approved'
      : 'minor_approved';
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
  const cadence = computeWeeklyCadence(registry, allSamples, db, activeSnapshot);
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
    cadence,
    updatedAt: registry.updatedAt || '',
  };
}
