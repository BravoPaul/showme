import {
  createDefaultIntegrationConfig,
  createDefaultLlmConfig,
  createDefaultWecomAppConfig,
} from './seedData.mjs';
import { getWecomCallbackUrl } from './env.mjs';
import { getCreatorMaterialPoolStats, isCreatorProfileCompleted } from './microTaskEngine.mjs';
import {
  getRealBoundOpenIdForCreator as getRealBoundOpenIdFromService,
  getWechatSubjectInfoForCreator,
  isOpenIdOrCreatorWechatBound,
} from './services/mpBindingService.mjs';
import {
  findExternalCachedAccount,
  isJustOneBatchEnabled,
} from './services/externalXhsCacheService.mjs';
import {
  buildDefaultLockedSkinsForTrack,
  computeEffectiveKeywords,
  createDefaultTrackGroups,
  normalizeBenchmarkAccountsForStage0,
  resolveDefaultCreatorTrackConfig,
} from './services/sharedProfileService.mjs';

function resolveDefaultBenchmarkForCreator(creator) {
  return {
    blogger: String(creator?.defaultBenchmarkBlogger || '').trim(),
    style: String(creator?.defaultBenchmarkStyle || '').trim(),
    keywords: Array.isArray(creator?.defaultKeywords) ? creator.defaultKeywords : [],
  };
}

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
  return getRealBoundOpenIdFromService(db, creatorId);
}

function resolveNotesSyncSummary(creator, db) {
  const st = creator?.notesSyncState || null;
  const diag = creator?.xhsDiagnosis || null;
  const diagNotes = Array.isArray(diag?.recentNotesSample) ? diag.recentNotesSample : [];
  if (st?.status === 'syncing' || diag?.status === 'fetching') {
    return {
      notesSyncStatus: 'syncing',
      notesSyncCount: Number(st?.noteCount || diagNotes.length || 0),
      notesSyncSource: String(st?.source || diag?.source || ''),
      notesLastSyncedAt: String(st?.lastSyncedAt || diag?.fetchedAt || ''),
    };
  }
  // Check isolated external T+1 disk cache first (zero db.json copy)
  if (creator?.xhsAccountId || diag?.xhsUserId) {
    const extHit = findExternalCachedAccount({
      rawInput: creator?.xhsAccountId || '',
      xhsUserId: diag?.xhsUserId || '',
      creator,
    });
    if (extHit.hit) {
      return {
        notesSyncStatus: 'synced',
        notesSyncCount: extHit.archivedNotes.length,
        notesSyncSource: 'external_xhs_cache',
        notesLastSyncedAt: String(extHit.cachedAt || ''),
      };
    }
  }
  if (st?.status === 'synced') {
    return {
      notesSyncStatus: 'synced',
      notesSyncCount: Number(st.noteCount ?? diagNotes.length ?? 0),
      notesSyncSource: String(st.source || diag?.source || ''),
      notesLastSyncedAt: String(st.lastSyncedAt || diag?.fetchedAt || ''),
    };
  }
  if (diag?.status === 'completed' && diagNotes.length > 0) {
    return {
      notesSyncStatus: 'synced',
      notesSyncCount: diagNotes.length,
      notesSyncSource: String(diag.source || 'diagnosis_cache'),
      notesLastSyncedAt: String(diag.fetchedAt || ''),
    };
  }
  // Check shared account cache passively
  if (db?.xhsAccountCache && creator?.xhsAccountId) {
    const cleanId = String(creator.xhsAccountId).replace(/^@/, '').trim().toLowerCase();
    const uid = String(diag?.xhsUserId || '').trim().toLowerCase();
    for (const entry of Object.values(db.xhsAccountCache)) {
      if (!entry) continue;
      const eUid = String(entry.xhsUserId || '').trim().toLowerCase();
      const eRed = String(entry.redId || '').trim().toLowerCase();
      const rawInputs = Array.isArray(entry.rawInputs)
        ? entry.rawInputs.map((r) => String(r || '').trim().toLowerCase())
        : [];
      const matched =
        (uid && eUid && uid === eUid) ||
        (cleanId && (cleanId === eRed || cleanId === eUid || rawInputs.includes(cleanId)));
      if (matched) {
        const archived = Array.isArray(entry.archivedNotes) && entry.archivedNotes.length > 0
          ? entry.archivedNotes
          : entry.recentNotesSample || [];
        if (archived.length > 0) {
          return {
            notesSyncStatus: 'synced',
            notesSyncCount: archived.length,
            notesSyncSource: String(entry.source || 'xhs_notes_cache'),
            notesLastSyncedAt: String(entry.cachedAt || ''),
          };
        }
      }
    }
  }
  if (
    (creator?.xhsAccountId || diag?.xhsUserId) &&
    !isJustOneBatchEnabled(db?.integrationConfig)
  ) {
    return {
      notesSyncStatus: 'pending_t1',
      notesSyncCount: 0,
      notesSyncSource: 'pending_t1',
      notesLastSyncedAt: String(st?.lastSyncedAt || diag?.fetchedAt || ''),
    };
  }
  if (st?.status === 'failed' || diag?.status === 'failed') {
    return {
      notesSyncStatus: 'failed',
      notesSyncCount: 0,
      notesSyncSource: String(st?.source || diag?.source || 'failed'),
      notesLastSyncedAt: String(st?.lastSyncedAt || diag?.fetchedAt || ''),
    };
  }
  return {
    notesSyncStatus: 'not_synced',
    notesSyncCount: 0,
    notesSyncSource: '',
    notesLastSyncedAt: '',
  };
}

function normalizeCreatorTopicWeightsForSanitize(raw) {
  const def = { preset: 'benchmark_launch', benchmark: 50, keyword: 35, own: 15 };
  if (!raw || typeof raw !== 'object') return def;
  const b = Math.max(0, Math.min(100, Number(raw.benchmark ?? def.benchmark)));
  const k = Math.max(0, Math.min(100, Number(raw.keyword ?? def.keyword)));
  const o = Math.max(0, Math.min(100, Number(raw.own ?? def.own)));
  const total = b + k + o;
  if (!Number.isFinite(total) || total <= 0) return def;
  const bn = Math.round((b / total) * 100);
  const kn = Math.round((k / total) * 100);
  const on = Math.max(0, 100 - bn - kn);
  return {
    preset: String(raw.preset || 'custom'),
    benchmark: bn,
    keyword: kn,
    own: on,
  };
}

export function enrichCreatorForAdmin(creator, db) {
  if (!creator) return creator;
  const subject = getWechatSubjectInfoForCreator(db, creator.id);
  const openid = subject.openid;
  const masked = subject.maskedOpenId;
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
  const syncInfo = resolveNotesSyncSummary(creator, db);
  const pendingPitchCount = Array.isArray(db?.creatorTopicPitches)
    ? db.creatorTopicPitches.filter((p) => p && p.creatorId === creator.id && p.status === 'pending')
        .length
    : 0;
  const wechatInherited = db ? isOpenIdOrCreatorWechatBound(db, creator) : Boolean(creator.wechatFriendAdded);
  const trackGroups =
    Array.isArray(db?.trackGroups) && db.trackGroups.length > 0
      ? db.trackGroups
      : createDefaultTrackGroups();
  const trackDefaults = resolveDefaultCreatorTrackConfig(safeCreator, trackGroups);
  const trackId =
    safeCreator.trackId && trackGroups.some((t) => t.trackId === safeCreator.trackId)
      ? safeCreator.trackId
      : trackDefaults.trackId;
  const activeTrack = trackGroups.find((t) => t.trackId === trackId) || trackGroups[0];
  const groupPublicKeywords = Array.isArray(activeTrack?.groupPublicKeywords)
    ? activeTrack.groupPublicKeywords
    : [];
  const accountUniqueKeywords =
    Array.isArray(safeCreator.accountUniqueKeywords) && safeCreator.accountUniqueKeywords.length > 0
      ? safeCreator.accountUniqueKeywords
      : trackDefaults.accountUniqueKeywords;
  const effectiveKeywords = computeEffectiveKeywords(groupPublicKeywords, accountUniqueKeywords);
  const normalizedBenchmarks = normalizeBenchmarkAccountsForStage0(
    Array.isArray(safeCreator.benchmarkAccounts) && safeCreator.benchmarkAccounts.length > 0
      ? safeCreator.benchmarkAccounts
      : trackDefaults.benchmarkAccounts,
    safeCreator.benchmarkAccounts || []
  );
  const lockedSkins =
    Array.isArray(safeCreator.lockedSkins) && safeCreator.lockedSkins.length > 0
      ? safeCreator.lockedSkins
      : buildDefaultLockedSkinsForTrack(trackId, normalizedBenchmarks);
  const hardBoundaries = Array.isArray(safeCreator.hardBoundaries)
    ? safeCreator.hardBoundaries
    : trackDefaults.hardBoundaries;

  return {
    ...safeCreator,
    bloggerId: safeCreator.bloggerId || safeCreator.id,
    trackId,
    operatorId: safeCreator.operatorId || trackDefaults.operatorId,
    accountTier:
      safeCreator.accountTier === 'L2_TEST_POOL' ? 'L2_TEST_POOL' : trackDefaults.accountTier,
    groupPublicKeywords,
    accountUniqueKeywords,
    effectiveKeywords,
    lockedSkins,
    hardBoundaries,
    monthlyReviewDue: safeCreator.monthlyReviewDue || '2027-01-26',
    defaultBenchmarkBlogger: resolvedBench.blogger,
    defaultBenchmarkStyle: resolvedBench.style,
    defaultKeywords: resolvedBench.keywords,
    monitorKeywords: Array.isArray(safeCreator.monitorKeywords) ? safeCreator.monitorKeywords : [],
    benchmarkAccounts: normalizedBenchmarks,
    entryType: resolveCreatorEntryType(safeCreator),
    hasLoginPassword: Boolean(creator.loginPasswordHash || creator.loginPassword),
    mpBound: Boolean(openid),
    mpOpenIdMasked: masked,
    mpSubjectCode: subject.subjectCode,
    mpSubjectAccountCount: subject.accountCount,
    mpSubjectSiblingNames: subject.siblingNames,
    wechatFriendAdded: Boolean(safeCreator.wechatFriendAdded || wechatInherited),
    notesSyncStatus: syncInfo.notesSyncStatus,
    notesSyncCount: syncInfo.notesSyncCount,
    notesSyncSource: syncInfo.notesSyncSource,
    notesLastSyncedAt: syncInfo.notesLastSyncedAt,
    topicWeights: normalizeCreatorTopicWeightsForSanitize(safeCreator.topicWeights),
    pendingPitchCount,
    orgAdmissionStatus: creator.orgAdmissionStatus || 'approved',
    orgRemovedNotice: creator.orgRemovedNotice || null,
    extraPersonaRefineCredits: Number(creator.extraPersonaRefineCredits || 0),
    pointRedemptions: Array.isArray(creator.pointRedemptions)
      ? creator.pointRedemptions.slice(0, 20)
      : [],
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
    accountPlan:
      showPlan && safeCreator.accountPlan && typeof safeCreator.accountPlan === 'object'
        ? (() => {
            const {
              aiOriginalSnapshot: _omitOrigSnap,
              planRevisions: _omitRevs,
              ...publicPlan
            } = safeCreator.accountPlan;
            return publicPlan;
          })()
        : null,
    profileCompleted: isCreatorProfileCompleted(creator),
  };
}

export function sanitizeXhsPostForMp(post) {
  if (!post || typeof post !== 'object') return null;
  const {
    harnessReport: _hr,
    factPack: _fp,
    productionSpec: _ps,
    styleCandidates: _sc,
    aiPreReview: _apr,
    complianceReplacements: _cr,
    contentPlan: _cp,
    adBriefSnapshot: _abs,
    opsReview: _or,
    rawOperatorBrief: _rob,
    referenceNoteSnapshot: _rns,
    borrowedEvidence: _be,
    styleBreakdown: _sb,
    humanRating: _hrating,
    hermesMeta: _hm,
    ...safe
  } = post;
  const bodyMode = post.bodyMode || post.productionSpec?.bodyMode || 'full';
  const cleanVisualItems = Array.isArray(post.visualItems)
    ? post.visualItems
        .filter((v) => v && typeof v === 'object' && v.url)
        .map((v) => ({
          url: v.url,
          ...(v.templateId ? { templateId: v.templateId } : {}),
        }))
    : undefined;
  const cleanFlywheel =
    post.commentFlywheel && typeof post.commentFlywheel === 'object'
      ? {
          pinnedComment: String(post.commentFlywheel.pinnedComment || '').trim(),
          quickReplies: Array.isArray(post.commentFlywheel.quickReplies)
            ? post.commentFlywheel.quickReplies
                .map((q) => {
                  if (q && typeof q === 'object') {
                    const reply = String(q.reply || '').trim();
                    const question = String(q.question || '').trim();
                    return reply || question ? { question, reply } : null;
                  }
                  const s = String(q || '').trim();
                  return s ? { question: '', reply: s } : null;
                })
                .filter(Boolean)
                .slice(0, 3)
            : [],
        }
      : undefined;
  const adSummary =
    post.isAd && post.adBriefSnapshot
      ? {
          brandName: String(post.adBriefSnapshot.brandName || '').trim(),
          productName: String(post.adBriefSnapshot.productName || '').trim(),
          publishDeadline: String(post.adBriefSnapshot.publishDeadline || '').trim(),
        }
      : undefined;
  return {
    ...safe,
    bodyMode,
    ...(cleanVisualItems ? { visualItems: cleanVisualItems } : {}),
    ...(cleanFlywheel && (cleanFlywheel.pinnedComment || cleanFlywheel.quickReplies.length > 0)
      ? { commentFlywheel: cleanFlywheel }
      : {}),
    ...(adSummary ? { adSummary } : {}),
  };
}

export function sanitizeOrgForMp(org) {
  if (!org) return null;
  return {
    id: org.id,
    orgName: org.orgName,
    industry: org.industry,
    orgType: org.orgType === 'mcn' ? 'mcn' : 'enterprise_kos',
    onboardingMode:
      org.onboardingConfig?.mode === 'mcn_blogger_goals' ||
      (!org.onboardingConfig?.mode && org.orgType === 'mcn')
        ? 'mcn_blogger_goals'
        : 'standard',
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
    justOneBatchEnabled: Boolean(merged.justOneBatchEnabled),
    imageGenApiKey: merged.imageGenApiKey ? '********' : '',
    hasImageGenApiKey: Boolean(merged.imageGenApiKey),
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
