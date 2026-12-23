import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  createDefaultIntegrationConfig,
  createDefaultKnowledgeBase,
  createDefaultLlmConfig,
  createDefaultWecomAppConfig,
  createDefaultWecomConfig,
  createSeedDb,
} from './seedData.mjs';
import { ensureAccountsAndManualDefaults } from './adminAuth.mjs';
import { generateWecomCredentials } from './wecomCrypto.mjs';
import { ensureCreatorBindPin } from './wecomBotEngine.mjs';
import { migrateMpBindingsToMpUsers } from './services/mpBindingService.mjs';
import { getBeijingNow, getDateStrWithOffset } from './utils/time.mjs';

export const SCHEMA_VERSION = 17;

export function createStore(dbPath) {
  const dataDir = path.dirname(dbPath);
  const locks = new Map();
  let dbState = null;

  function writeAtomic(targetPath, dataObj) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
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

  function createInitializedSeed() {
    const seed = createSeedDb();
    seed.schemaVersion = SCHEMA_VERSION;
    const creds = generateWecomCredentials();
    seed.wecomAppConfig.token = seed.wecomAppConfig.token || creds.token;
    seed.wecomAppConfig.encodingAESKey =
      seed.wecomAppConfig.encodingAESKey || creds.encodingAESKey;
    seed.microTasks = Array.isArray(seed.microTasks) ? seed.microTasks : [];
    seed.xhsPosts = Array.isArray(seed.xhsPosts) ? seed.xhsPosts : [];
    seed.contentTopics = Array.isArray(seed.contentTopics) ? seed.contentTopics : [];
    seed.adCampaigns = Array.isArray(seed.adCampaigns) ? seed.adCampaigns : [];
    seed.externalViralPool = Array.isArray(seed.externalViralPool) ? seed.externalViralPool : [];
    seed.planRevisionLogs = Array.isArray(seed.planRevisionLogs) ? seed.planRevisionLogs : [];
    seed.xhsKeywordCache =
      seed.xhsKeywordCache && typeof seed.xhsKeywordCache === 'object' ? seed.xhsKeywordCache : {};
    seed.xhsAccountCache =
      seed.xhsAccountCache && typeof seed.xhsAccountCache === 'object' ? seed.xhsAccountCache : {};
    seed.xhsReferenceNoteCache =
      seed.xhsReferenceNoteCache && typeof seed.xhsReferenceNoteCache === 'object'
        ? seed.xhsReferenceNoteCache
        : {};
    seed.forbiddenWordSettings =
      seed.forbiddenWordSettings && typeof seed.forbiddenWordSettings === 'object'
        ? seed.forbiddenWordSettings
        : { customRules: [], overrides: {}, disabledIds: [] };
    seed.skuAssets = Array.isArray(seed.skuAssets) ? seed.skuAssets : [];
    seed.justOneApiUsage =
      seed.justOneApiUsage && typeof seed.justOneApiUsage === 'object'
        ? seed.justOneApiUsage
        : { daily: {}, recentLogs: [] };
    seed.xhsDailySyncMeta =
      seed.xhsDailySyncMeta && typeof seed.xhsDailySyncMeta === 'object'
        ? seed.xhsDailySyncMeta
        : { lastRunDateStr: '', lastRunAt: '', lastSummary: null };
    seed.xhsIncrementalSyncMeta =
      seed.xhsIncrementalSyncMeta && typeof seed.xhsIncrementalSyncMeta === 'object'
        ? seed.xhsIncrementalSyncMeta
        : { lastCheckedAt: '', lastDiffAt: '', sourceSignature: '', lastSummary: null };
    seed.creatorTopicPitches = Array.isArray(seed.creatorTopicPitches)
      ? seed.creatorTopicPitches
      : [];
    migrateMpBindingsToMpUsers(seed);
    for (const org of seed.organizations || []) {
      const isMcn = org.orgType === 'mcn';
      org.orgType = isMcn ? 'mcn' : 'enterprise_kos';
      org.mcnFeatures = {
        disableLegacyFiller: isMcn,
        allowDualRolePortal: isMcn,
        instantDraftOnApprove: isMcn,
        enableClientReview: isMcn,
        showBriefHintToggle: isMcn,
        ...(org.mcnFeatures || {}),
      };
    }
    for (const c of seed.creators || []) {
      ensureCreatorBindPin(c, seed.creators);
      c.monitorKeywords = Array.isArray(c.monitorKeywords) ? c.monitorKeywords : [];
      c.benchmarkAccounts = Array.isArray(c.benchmarkAccounts) ? c.benchmarkAccounts : [];
    }
    for (const mt of seed.microTasks) {
      mt.taskKind = mt.taskKind === 'persona_discovery' ? 'persona_discovery' : 'topic_production';
    }
    for (const post of seed.xhsPosts) {
      post.contentFormat = post.contentFormat === 'video_script' ? 'video_script' : 'image_post';
    }
    ensureAccountsAndManualDefaults(seed, getBeijingNow().label);
    return seed;
  }

  function pruneExpiredPendingMicroTasks(db) {
    if (!Array.isArray(db.microTasks) || db.microTasks.length === 0) return 0;
    const cutoffDateStr = getDateStrWithOffset(-7);
    const before = db.microTasks.length;
    db.microTasks = db.microTasks.filter((t) => {
      if (!t) return false;
      if (t.status !== 'pending') return true;
      if (t.submission) return true;
      if (!t.dateStr) return true;
      return String(t.dateStr) >= cutoffDateStr;
    });
    return before - db.microTasks.length;
  }

  function attachEvolutionMeta(dbObj) {
    if (dbObj && typeof dbObj === 'object') {
      Object.defineProperty(dbObj, '__evolutionDir', {
        value: path.join(dataDir, 'ai-evolution'),
        enumerable: false,
        configurable: true,
      });
    }
    return dbObj;
  }

  function load() {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    if (!fs.existsSync(dbPath)) {
      const seed = createInitializedSeed();
      writeAtomic(dbPath, seed);
      dbState = attachEvolutionMeta(seed);
      return dbState;
    }

    let parsed = null;
    try {
      const raw = fs.readFileSync(dbPath, 'utf-8');
      parsed = JSON.parse(raw);
    } catch (err) {
      const corruptPath = `${dbPath}.corrupt.${Date.now()}`;
      try {
        fs.copyFileSync(dbPath, corruptPath);
        console.error(
          `[store] db.json parse failed (${err?.message}). Backed up corrupted DB to ${corruptPath} before re-seeding.`
        );
      } catch (copyErr) {
        console.error('[store] db.json parse failed and backup failed:', copyErr?.message);
      }
      const seed = createInitializedSeed();
      writeAtomic(dbPath, seed);
      dbState = seed;
      return dbState;
    }

    const ver = Number(parsed?.schemaVersion || 0);
    if (!parsed || typeof parsed !== 'object' || ver < 5 || ver > SCHEMA_VERSION) {
      const backupPath = `${dbPath}.corrupt.${Date.now()}`;
      try {
        fs.copyFileSync(dbPath, backupPath);
        console.error(
          `[store] Unsupported or invalid schemaVersion (${parsed?.schemaVersion}). Backed up to ${backupPath} before re-seeding.`
        );
      } catch (copyErr) {
        console.error('[store] Backup before re-seed failed:', copyErr?.message);
      }
      const seed = createInitializedSeed();
      writeAtomic(dbPath, seed);
      dbState = seed;
      return dbState;
    }

    let upgraded = ver !== SCHEMA_VERSION;
    if (upgraded) {
      try {
        fs.copyFileSync(dbPath, `${dbPath}.bak`);
      } catch (err) {
        console.warn('[store] Could not write pre-migration backup:', err?.message);
      }
    }

    parsed.schemaVersion = SCHEMA_VERSION;
    parsed.microTasks = Array.isArray(parsed.microTasks) ? parsed.microTasks : [];
    parsed.xhsPosts = Array.isArray(parsed.xhsPosts) ? parsed.xhsPosts : [];
    if (!Array.isArray(parsed.contentTopics)) {
      parsed.contentTopics = [];
      upgraded = true;
    }
    if (!Array.isArray(parsed.adCampaigns)) {
      parsed.adCampaigns = [];
      upgraded = true;
    }
    if (!Array.isArray(parsed.externalViralPool)) {
      parsed.externalViralPool = [];
      upgraded = true;
    }
    if (!Array.isArray(parsed.planRevisionLogs)) {
      parsed.planRevisionLogs = [];
    }
    if (!Array.isArray(parsed.taskRevisionLogs)) {
      parsed.taskRevisionLogs = [];
    }
    if (!parsed.creatorContextCaches || typeof parsed.creatorContextCaches !== 'object') {
      parsed.creatorContextCaches = {};
    }
    if (!parsed.topicOrchestrationCache || typeof parsed.topicOrchestrationCache !== 'object') {
      parsed.topicOrchestrationCache = {};
    }
    if (!parsed.xhsKeywordCache || typeof parsed.xhsKeywordCache !== 'object') {
      parsed.xhsKeywordCache = {};
      upgraded = true;
    }
    if (!parsed.xhsAccountCache || typeof parsed.xhsAccountCache !== 'object') {
      parsed.xhsAccountCache = {};
      upgraded = true;
    }
    if (!parsed.xhsReferenceNoteCache || typeof parsed.xhsReferenceNoteCache !== 'object') {
      parsed.xhsReferenceNoteCache = {};
      upgraded = true;
    }
    if (!parsed.forbiddenWordSettings || typeof parsed.forbiddenWordSettings !== 'object') {
      parsed.forbiddenWordSettings = { customRules: [], overrides: {}, disabledIds: [] };
      upgraded = true;
    }
    if (!Array.isArray(parsed.skuAssets)) {
      parsed.skuAssets = [];
      upgraded = true;
    }
    if (!parsed.justOneApiUsage || typeof parsed.justOneApiUsage !== 'object') {
      parsed.justOneApiUsage = { daily: {}, recentLogs: [] };
      upgraded = true;
    } else {
      if (!parsed.justOneApiUsage.daily || typeof parsed.justOneApiUsage.daily !== 'object') {
        parsed.justOneApiUsage.daily = {};
      }
      if (!Array.isArray(parsed.justOneApiUsage.recentLogs)) {
        parsed.justOneApiUsage.recentLogs = [];
      }
    }
    if (!parsed.xhsDailySyncMeta || typeof parsed.xhsDailySyncMeta !== 'object') {
      parsed.xhsDailySyncMeta = { lastRunDateStr: '', lastRunAt: '', lastSummary: null };
      upgraded = true;
    }
    if (!parsed.xhsIncrementalSyncMeta || typeof parsed.xhsIncrementalSyncMeta !== 'object') {
      parsed.xhsIncrementalSyncMeta = {
        lastCheckedAt: '',
        lastDiffAt: '',
        sourceSignature: '',
        lastSummary: null,
      };
    }
    if (!Array.isArray(parsed.creatorTopicPitches)) {
      parsed.creatorTopicPitches = [];
      upgraded = true;
    }
    if (!Array.isArray(parsed.reviewConsistencyLogs)) {
      parsed.reviewConsistencyLogs = [];
    }
    if (!Array.isArray(parsed.stylePreferenceLogs)) {
      parsed.stylePreferenceLogs = [];
    }
    parsed.llmConfig = {
      ...createDefaultLlmConfig(),
      ...(parsed.llmConfig || {}),
    };
    if (!parsed.llmConfig.geminiApiKey && (process.env.OPENROUTER_API_KEY || process.env.GEMINI_API_KEY)) {
      parsed.llmConfig.geminiApiKey = String(
        process.env.OPENROUTER_API_KEY || process.env.GEMINI_API_KEY
      ).trim();
    }
    if (!parsed.llmConfig.apiKey && process.env.DEEPSEEK_API_KEY) {
      parsed.llmConfig.apiKey = String(process.env.DEEPSEEK_API_KEY).trim();
    }
    if (
      (parsed.llmConfig.geminiApiKey || parsed.llmConfig.apiKey) &&
      !parsed.llmConfig._envAutoEnabledV14
    ) {
      parsed.llmConfig.enabled = true;
      parsed.llmConfig._envAutoEnabledV14 = true;
    }
    if (!parsed.llmConfig._llmV270Migrated) {
      if (
        !parsed.llmConfig.geminiApiKey &&
        (!parsed.llmConfig.geminiBaseUrl ||
          String(parsed.llmConfig.geminiBaseUrl).includes('generativelanguage.googleapis.com'))
      ) {
        parsed.llmConfig.geminiBaseUrl = 'https://openrouter.ai/api/v1';
        parsed.llmConfig.geminiModel = '~google/gemini-helium-latest';
      }
      if (!parsed.llmConfig.model || parsed.llmConfig.model === 'deepseek-chat') {
        parsed.llmConfig.model = 'deepseek-v4-pro';
      }
      if (typeof parsed.llmConfig.enableBlueprintLlm !== 'boolean') {
        parsed.llmConfig.enableBlueprintLlm = false;
      }
      parsed.llmConfig._llmV270Migrated = true;
      upgraded = true;
    }
    if (!parsed.knowledgeBase || typeof parsed.knowledgeBase !== 'object') {
      parsed.knowledgeBase = createDefaultKnowledgeBase();
    } else {
      const defKb = createDefaultKnowledgeBase();
      parsed.knowledgeBase = {
        ...defKb,
        ...parsed.knowledgeBase,
        viralTemplates: Array.isArray(parsed.knowledgeBase.viralTemplates)
          ? parsed.knowledgeBase.viralTemplates
          : defKb.viralTemplates,
      };
    }
    parsed.integrationConfig = {
      ...createDefaultIntegrationConfig(),
      ...(parsed.integrationConfig || {}),
    };
    if (!parsed.integrationConfig.justOneApiToken && process.env.JUSTONEAPI_TOKEN) {
      parsed.integrationConfig.justOneApiToken = String(process.env.JUSTONEAPI_TOKEN).trim();
    }
    const isTestEnv =
      process.env.NODE_ENV === 'test' ||
      process.execArgv.includes('--test') ||
      process.argv.some((a) => String(a).includes('.test.'));
    if (!isTestEnv) {
      if (!parsed.integrationConfig.imageGenApiKey && process.env.IMAGE_GEN_API_KEY) {
        parsed.integrationConfig.imageGenApiKey = String(process.env.IMAGE_GEN_API_KEY).trim();
      }
      if (process.env.IMAGE_GEN_BASE_URL && (!parsed.integrationConfig.imageGenBaseUrl || parsed.integrationConfig.imageGenBaseUrl === 'https://api.pytn.blog/v1')) {
        parsed.integrationConfig.imageGenBaseUrl = String(process.env.IMAGE_GEN_BASE_URL).trim();
      }
      if (process.env.IMAGE_GEN_MODEL && (!parsed.integrationConfig.imageGenModel || parsed.integrationConfig.imageGenModel === 'gpt-image-2.5-sunburst')) {
        parsed.integrationConfig.imageGenModel = String(process.env.IMAGE_GEN_MODEL).trim();
      }
      if (process.env.IMAGE_GEN_ENABLED === 'true' && parsed.integrationConfig.imageGenApiKey) {
        parsed.integrationConfig.imageGenEnabled = true;
      }
    }
    parsed.wecomAppConfig = {
      ...createDefaultWecomAppConfig(),
      ...(parsed.wecomAppConfig || {}),
    };
    if (!parsed.wecomAppConfig.contactsSecret && process.env.WECOM_CONTACTS_SECRET) {
      parsed.wecomAppConfig.contactsSecret = String(process.env.WECOM_CONTACTS_SECRET).trim();
    }
    if (!parsed.wecomAppConfig.token || !parsed.wecomAppConfig.encodingAESKey) {
      const creds = generateWecomCredentials();
      parsed.wecomAppConfig.token = parsed.wecomAppConfig.token || creds.token;
      parsed.wecomAppConfig.encodingAESKey =
        parsed.wecomAppConfig.encodingAESKey || creds.encodingAESKey;
    }
    parsed.mpBindings = parsed.mpBindings || {
      'mp-demo-xiaoman': 'c-1',
      'mp-demo-aye': 'c-2',
    };
    if (migrateMpBindingsToMpUsers(parsed)) {
      upgraded = true;
    }
    parsed.wecomBindings = parsed.wecomBindings || {};
    for (const org of parsed.organizations || []) {
      org.wecomConfig = {
        ...createDefaultWecomConfig(),
        ...(org.wecomConfig || {}),
      };
      const isMcn = org.orgType === 'mcn';
      if (org.orgType !== 'mcn' && org.orgType !== 'enterprise_kos') {
        org.orgType = 'enterprise_kos';
        upgraded = true;
      }
      if (!org.mcnFeatures || typeof org.mcnFeatures !== 'object') {
        org.mcnFeatures = {
          disableLegacyFiller: isMcn,
          allowDualRolePortal: isMcn,
          instantDraftOnApprove: isMcn,
          enableClientReview: isMcn,
          showBriefHintToggle: isMcn,
        };
        upgraded = true;
      }
    }
    for (const c of parsed.creators || []) {
      ensureCreatorBindPin(c, parsed.creators);
      if (!Array.isArray(c.monitorKeywords)) {
        c.monitorKeywords = [];
        upgraded = true;
      }
      if (!Array.isArray(c.benchmarkAccounts)) {
        c.benchmarkAccounts = [];
        upgraded = true;
      }
      if (c.id === 'c-1' && !c.wecomUserId) {
        c.wecomUserId = 'linxiaoman';
      }
      if (c.wecomUserId && !parsed.wecomBindings[c.wecomUserId]) {
        parsed.wecomBindings[c.wecomUserId] = c.id;
      }
    }
    for (const mt of parsed.microTasks || []) {
      if (mt && mt.taskKind !== 'persona_discovery' && mt.taskKind !== 'topic_production') {
        mt.taskKind = 'topic_production';
        upgraded = true;
      }
    }
    for (const post of parsed.xhsPosts || []) {
      if (post && post.contentFormat !== 'video_script' && post.contentFormat !== 'image_post') {
        post.contentFormat = 'image_post';
        upgraded = true;
      }
    }

    const accountsMutated = ensureAccountsAndManualDefaults(parsed, getBeijingNow().label);
    const prunedCount = pruneExpiredPendingMicroTasks(parsed);

    if (upgraded || accountsMutated || prunedCount > 0) {
      writeAtomic(dbPath, parsed);
    }

    dbState = attachEvolutionMeta(parsed);
    return dbState;
  }

  function getDb() {
    if (!dbState) return load();
    return dbState;
  }

  function save() {
    if (!dbState) return;
    writeAtomic(dbPath, dbState);
  }

  function createBackup(tag = 'manual', { maxKeep = 5 } = {}) {
    if (!fs.existsSync(dbPath)) return '';
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const baseName = path.basename(dbPath);
    const safeTag =
      String(tag || 'manual')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 48) || 'manual';
    const stamp = Date.now();
    let backupName = `${baseName}.${safeTag}.${stamp}.bak`;
    let backupPath = path.join(dataDir, backupName);
    let seq = 1;
    while (fs.existsSync(backupPath)) {
      backupName = `${baseName}.${safeTag}.${stamp}-${seq}.bak`;
      backupPath = path.join(dataDir, backupName);
      seq += 1;
    }
    fs.copyFileSync(dbPath, backupPath);

    if (safeTag.startsWith('pre-reset')) {
      try {
        const prefix = `${baseName}.pre-reset-`;
        const candidates = fs
          .readdirSync(dataDir)
          .filter((name) => name.startsWith(prefix) && name.endsWith('.bak'))
          .map((name) => {
            const fullPath = path.join(dataDir, name);
            let mtimeMs = 0;
            try {
              mtimeMs = fs.statSync(fullPath).mtimeMs;
            } catch {
              // ignore stat error
            }
            return { name, fullPath, mtimeMs };
          })
          .sort((a, b) => {
            if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
            return b.name.localeCompare(a.name);
          });
        const keepCount = Math.max(1, Number(maxKeep) || 5);
        for (const item of candidates.slice(keepCount)) {
          try {
            fs.unlinkSync(item.fullPath);
          } catch {
            // ignore pruning error
          }
        }
      } catch {
        // ignore pruning error
      }
    }

    return backupName;
  }

  async function withKeyLock(key, fn) {
    const lockKey = String(key || 'global');
    const prev = locks.get(lockKey) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => current);
    locks.set(lockKey, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(lockKey) === chained) {
        locks.delete(lockKey);
      }
    }
  }

  return {
    dbPath,
    dataDir,
    load,
    getDb,
    save,
    withKeyLock,
    createBackup,
  };
}
