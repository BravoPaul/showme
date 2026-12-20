import {
  createDefaultIntegrationConfig,
  createDefaultLlmConfig,
  createDefaultWecomAppConfig,
} from './seedData.mjs';
import { getWecomCallbackUrl } from './env.mjs';
import { getCreatorMaterialPoolStats, isCreatorProfileCompleted } from './microTaskEngine.mjs';
import { resolveDefaultBenchmarkForCreator } from './services/taskBriefService.mjs';

export function resolveCreatorEntryType(creator) {
  if (!creator) return 'individual';
  if (creator.entryType === 'individual' || creator.entryType === 'org') {
    return creator.entryType;
  }
  if (
    creator.accountType === 'org_member' ||
    (creator.orgId && creator.orgId !== 'org-individual')
  ) {
    return 'org';
  }
  return 'individual';
}

export function getRealBoundOpenIdForCreator(db, creatorId) {
  const bindings = db?.mpBindings || {};
  for (const [openid, cid] of Object.entries(bindings)) {
    if (cid === creatorId && !String(openid).startsWith('mp-demo-')) {
      return openid;
    }
  }
  return '';
}

export function enrichCreatorForAdmin(creator, db) {
  if (!creator) return creator;
  const openid = getRealBoundOpenIdForCreator(db, creator.id);
  const masked = openid
    ? openid.length > 10
      ? `${openid.slice(0, 4)}...${openid.slice(-4)}`
      : openid
    : '';
  const {
    loginPassword: _omitPlainPwd,
    loginPasswordHash: _omitHash,
    _manualColdStartV9: _omitFlag,
    ...safeCreator
  } = creator;
  const poolStats = db ? getCreatorMaterialPoolStats(creator.id, db) : null;
  const org =
    creator.orgId && Array.isArray(db?.organizations)
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
  const resolvedBench = resolveDefaultBenchmarkForCreator(creator, org);
  return {
    ...safeCreator,
    defaultBenchmarkBlogger: resolvedBench.blogger,
    defaultBenchmarkStyle: resolvedBench.style,
    defaultKeywords: resolvedBench.keywords,
    monitorKeywords: Array.isArray(safeCreator.monitorKeywords) ? safeCreator.monitorKeywords : [],
    benchmarkAccounts: Array.isArray(safeCreator.benchmarkAccounts)
      ? safeCreator.benchmarkAccounts
      : [],
    entryType: resolveCreatorEntryType(safeCreator),
    hasLoginPassword: Boolean(creator.loginPasswordHash || creator.loginPassword),
    mpBound: Boolean(openid),
    mpOpenIdMasked: masked,
    orgAdmissionStatus: creator.orgAdmissionStatus || 'approved',
    orgRemovedNotice: creator.orgRemovedNotice || null,
    extraPersonaRefineCredits: Number(creator.extraPersonaRefineCredits || 0),
    pointRedemptions: Array.isArray(creator.pointRedemptions)
      ? creator.pointRedemptions.slice(0, 20)
      : [],
    notifications: Array.isArray(creator.notifications) ? creator.notifications.slice(0, 10) : [],
    unreadNotificationCount: Array.isArray(creator.notifications)
      ? creator.notifications.filter((n) => n && !n.read).length
      : 0,
    latestPositioning: creator.latestPositioning || null,
    materialPoolCount: poolStats ? poolStats.materialPoolCount : 0,
  };
}

export function sanitizeCreatorForMp(creator, db = null) {
  if (!creator) return creator;
  const {
    loginPassword: _omitPwd,
    loginPasswordHash: _omitHash,
    _manualColdStartV9: _omitFlag,
    ...safeCreator
  } = creator;
  const status = safeCreator.onboardingStatus || 'active';
  const showPlan = status === 'plan_sent' || status === 'revision_requested' || status === 'active';
  const poolStats = db ? getCreatorMaterialPoolStats(creator.id, db) : null;
  return {
    ...safeCreator,
    onboardingStatus: status,
    entryType: resolveCreatorEntryType(safeCreator),
    orgAdmissionStatus: safeCreator.orgAdmissionStatus || 'approved',
    orgRemovedNotice: safeCreator.orgRemovedNotice || null,
    profileDriftAlert: safeCreator.profileDriftAlert || null,
    monthlyPersonaOptimizeMonth: safeCreator.monthlyPersonaOptimizeMonth || '',
    extraPersonaRefineCredits: Number(safeCreator.extraPersonaRefineCredits || 0),
    pointRedemptions: Array.isArray(safeCreator.pointRedemptions)
      ? safeCreator.pointRedemptions.slice(0, 20)
      : [],
    personaOptimizeRequest: safeCreator.personaOptimizeRequest || null,
    notifications: Array.isArray(safeCreator.notifications)
      ? safeCreator.notifications.slice(0, 20)
      : [],
    unreadNotificationCount: Array.isArray(safeCreator.notifications)
      ? safeCreator.notifications.filter((n) => n && !n.read).length
      : 0,
    latestPositioning: safeCreator.latestPositioning || null,
    ...(poolStats ? { materialPoolCount: poolStats.materialPoolCount } : {}),
    hasXhsAccount:
      typeof safeCreator.hasXhsAccount === 'boolean'
        ? safeCreator.hasXhsAccount
        : Boolean(safeCreator.xhsAccountId),
    onboardingProfile: safeCreator.onboardingProfile || null,
    xhsDiagnosis: safeCreator.xhsDiagnosis
      ? {
          status: safeCreator.xhsDiagnosis.status,
          fetchedAt: safeCreator.xhsDiagnosis.fetchedAt || '',
          auntieTitle: safeCreator.xhsDiagnosis.auntieTitle || '',
          overallScore: Number(safeCreator.xhsDiagnosis.overallScore || 0),
          scoreAvailable:
            typeof safeCreator.xhsDiagnosis.scoreAvailable === 'boolean'
              ? safeCreator.xhsDiagnosis.scoreAvailable
              : Number(safeCreator.xhsDiagnosis.overallScore || 0) > 0 &&
                safeCreator.xhsDiagnosis.status === 'completed',
          headlineVerdict: safeCreator.xhsDiagnosis.headlineVerdict || '',
          profileSnapshot: safeCreator.xhsDiagnosis.profileSnapshot || null,
          metrics: safeCreator.xhsDiagnosis.metrics || null,
          pastStyleSummary: safeCreator.xhsDiagnosis.pastStyleSummary || '',
          weaknesses: Array.isArray(safeCreator.xhsDiagnosis.weaknesses)
            ? safeCreator.xhsDiagnosis.weaknesses
            : [],
          improvementSuggestions: Array.isArray(safeCreator.xhsDiagnosis.improvementSuggestions)
            ? safeCreator.xhsDiagnosis.improvementSuggestions
            : [],
          accountDecision: safeCreator.xhsDiagnosis.accountDecision || 'upgrade_existing',
          accountDecisionLabel: safeCreator.xhsDiagnosis.accountDecisionLabel || '',
        }
      : null,
    blueprintUnlocked: Boolean(safeCreator.blueprintUnlocked),
    accountPlan: showPlan ? safeCreator.accountPlan || null : null,
    profileCompleted: isCreatorProfileCompleted(creator),
  };
}

export function sanitizeOrgForMp(org) {
  if (!org) return null;
  return {
    id: org.id,
    orgName: org.orgName,
    industry: org.industry,
    orgType: org.orgType === 'mcn' ? 'mcn' : 'enterprise_kos',
    mcnFeatures: org.mcnFeatures || null,
    seoKeywords: Array.isArray(org.seoKeywords) ? org.seoKeywords : [],
  };
}

export function sanitizeCreatorForPublic(creator) {
  if (!creator) return creator;
  return {
    id: creator.id,
    name: creator.name,
    avatarText: creator.avatarText,
    avatarBg: creator.avatarBg,
    roleTitle: creator.roleTitle,
    accountType: creator.accountType,
    ownershipType: creator.ownershipType,
    orgId: creator.orgId,
    orgName: creator.orgName,
    agentName: creator.agentName,
    agentSlogan: creator.agentSlogan,
    understandingScore: creator.understandingScore,
    xhsHandle: creator.xhsHandle,
    xhsFollowers: creator.xhsFollowers,
    inviteCode: creator.inviteCode,
    invitedCount: creator.invitedCount,
    publicPitch: creator.publicPitch,
    memories: creator.memories,
  };
}

export function maskIntegrationConfig(cfg) {
  const merged = { ...createDefaultIntegrationConfig(), ...(cfg || {}) };
  return {
    ...merged,
    wxAppSecret: merged.wxAppSecret ? '********' : '',
    hasWxAppSecret: Boolean(merged.wxAppSecret),
    asrApiKey: merged.asrApiKey ? '********' : '',
    hasAsrApiKey: Boolean(merged.asrApiKey),
    vlmApiKey: merged.vlmApiKey ? '********' : '',
    hasVlmApiKey: Boolean(merged.vlmApiKey),
    justOneApiToken: merged.justOneApiToken ? '********' : '',
    hasJustOneApiToken: Boolean(merged.justOneApiToken),
  };
}

export function maskWecomAppConfig(cfg) {
  const merged = { ...createDefaultWecomAppConfig(), ...(cfg || {}) };
  return {
    ...merged,
    secret: merged.secret ? '********' : '',
    hasSecret: Boolean(merged.secret),
    contactsSecret: merged.contactsSecret ? '********' : '',
    hasContactsSecret: Boolean(merged.contactsSecret),
    creatorDeptId: Number(merged.creatorDeptId || 1) || 1,
    callbackUrl: getWecomCallbackUrl(),
  };
}

export function maskLlmConfig(cfg) {
  const base = { ...createDefaultLlmConfig(), ...(cfg || {}) };
  const {
    _envAutoEnabledV14: _omitEnvFlag,
    _llmV270Migrated: _omitV270Flag,
    ...safeBase
  } = base;
  return {
    ...safeBase,
    enableBlueprintLlm: Boolean(safeBase.enableBlueprintLlm),
    geminiApiKey: safeBase.geminiApiKey ? '********' : '',
    hasGeminiApiKey: Boolean(safeBase.geminiApiKey),
    apiKey: safeBase.apiKey ? '********' : '',
    hasApiKey: Boolean(safeBase.apiKey),
  };
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function pickFields(obj, allowedKeys) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const key of allowedKeys) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (Object.hasOwn(obj, key) && obj[key] !== undefined) {
      out[key] = obj[key];
    }
  }
  return out;
}
