import crypto from 'node:crypto';
import {
  canAdminAccessOrg,
  canOperateWorkspace,
  hashPassword,
  isMcnWorkspaceManager,
  isOrgManager,
  sanitizeAdminUser,
  signAdminToken,
  verifyPassword,
} from '../adminAuth.mjs';
import {
  createDefaultIntegrationConfig,
  createDefaultWecomAppConfig,
  createDefaultWecomConfig,
} from '../seedData.mjs';
import {
  enrichCreatorForAdmin,
  maskIntegrationConfig,
  maskWecomAppConfig,
  pickFields,
} from '../sanitizers.mjs';
import { callKimiFlashForRegen } from '../services/llmService.mjs';
import { getNoteLayoutIr } from '../services/noteRegenService.mjs';
import {
  adminReviewMicroTask,
  buildSanitizedCreatorBriefContext,
  getBeijingNow,
  getDateStrWithOffset,
  getTodayDateStr,
} from '../microTaskEngine.mjs';
import { saveBase64Upload, saveNormalizedJpgUpload } from '../mediaUpload.mjs';
import {
  ensureCreatorBindPin,
  notifyCreatorNoteReadyWecom,
  notifyCreatorNudgeWecom,
  notifyCreatorPlanReadyWecom,
  notifyCreatorTaskRejectedWecom,
  sendMaterialDepletionNudgeWecom,
} from '../wecomBotEngine.mjs';
import {
  generateMpUrlLinkWithMeta,
  generateMpWxaCodeUnlimited,
} from '../mpAuth.mjs';
import { updateWecomAgentProfile } from '../wecomAppClient.mjs';
import { pushCreatorInboxNotification } from '../services/creatorInboxService.mjs';
import {
  buildDiagnosisFromCachedAccount,
  cleanXhsAccountInput,
  diagnoseManualXhsInput,
  fetchAndDiagnoseXhsAccount,
  fetchBenchmarkAccountTopNotes,
  fetchCreatorHistory30Days,
  findCachedXhsAccount,
  getCreatorRecent30DayNotesWithComments,
  getKeywordCacheStatus,
  inspectCreatorXhsProfileAndPosts,
  isJustOneBatchEnabled,
  normalizeKeywordCacheKey,
  releaseStaleFetchingStates,
  searchAndCacheKeywordTop20,
} from '../services/justOneXhsService.mjs';
import {
  findExternalCachedKeyword,
  getExternalCacheCatalog,
  getShowMeDeltaSummary,
  reloadExternalXhsCache,
} from '../services/externalXhsCacheService.mjs';
import { runIncrementalExternalCacheDiffSync } from '../services/xhsIncrementalSyncService.mjs';
import {
  getRealBoundOpenIdForCreator,
  removeCreatorFromAllMpBindings,
  syncOpenIdWechatBinding,
} from '../services/mpBindingService.mjs';
import {
  getAccountProfilesSnapshotPath,
} from '../env.mjs';
import {
  ACCOUNT_TIER_TYPES,
  STAGE0_NATIVE_SKIN_SET,
  buildDefaultLockedSkinsForTrack,
  buildSharedProfilesSnapshot,
  cleanKeywordToken,
  ensureTrackGroupsInDb,
  exportSharedProfilesSnapshot,
  normalizeBenchmarkAccountsForStage0,
  normalizeCreatorStage0Fields,
  normalizeKeywordsExactList,
  normalizeLockedSkinsList,
  parseBenchmarkBloggerLink,
  recomputeCreatorsEffectiveKeywords,
} from '../services/sharedProfileService.mjs';
import { resolveXhsShortUrlFree } from '../services/huitunClientService.mjs';
import { resetOrganizationData } from '../services/orgResetService.mjs';
import { getClientIp, readBody, sendJson } from '../utils/http.mjs';
import { makeId, sliceChars } from '../utils/ids.mjs';

const MAX_BENCHMARK_ACCOUNTS = 3;

function cleanupRemovedBenchmarkLockedSkins(creator, prevList = [], nextList = []) {
  if (!creator || !Array.isArray(creator.lockedSkins)) return;
  const norm = (s) => String(s || '').trim().replace(/^@/, '').toLowerCase();
  const nextIds = new Set(nextList.map((b) => String(b?.id || '').trim()).filter(Boolean));
  const nextUids = new Set(nextList.map((b) => String(b?.xhsUserId || '').trim()).filter(Boolean));
  const nextNames = new Set(
    nextList.flatMap((b) => [norm(b?.nickname), norm(b?.handle)]).filter(Boolean)
  );
  const removed = (Array.isArray(prevList) ? prevList : []).filter((oldBm) => {
    const id = String(oldBm?.id || '').trim();
    const uid = String(oldBm?.xhsUserId || '').trim();
    const nick = norm(oldBm?.nickname);
    const handle = norm(oldBm?.handle);
    if (id && nextIds.has(id)) return false;
    if (uid && nextUids.has(uid)) return false;
    if ((nick && nextNames.has(nick)) || (handle && nextNames.has(handle))) return false;
    return true;
  });
  if (removed.length === 0) return;
  const removedUids = new Set(removed.map((b) => String(b?.xhsUserId || '').trim()).filter(Boolean));
  const removedNames = new Set(
    removed.flatMap((b) => [norm(b?.nickname), norm(b?.handle), norm(b?.rawInput)]).filter(Boolean)
  );
  const referencesRemoved = creator.lockedSkins.some((s) => {
    if (!s || typeof s !== 'object') return false;
    const sUid = String(s.benchmarkXhsUserId || '').trim();
    const sNick = norm(s.benchmarkNickname);
    const sFrom = norm(s.learnedFrom);
    return (
      (sUid && removedUids.has(sUid)) ||
      (sNick && removedNames.has(sNick)) ||
      (sFrom && removedNames.has(sFrom))
    );
  });
  if (referencesRemoved) {
    creator.lockedSkins = buildDefaultLockedSkinsForTrack(creator.trackId, nextList);
  }
}

function normalizeKeywordsList(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 20);
}

function normalizeTopicWeights(raw = {}) {
  const clamp = (v, def) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : def;
  };
  return {
    internalReview: clamp(raw.internalReview, 40),
    externalViral: clamp(raw.externalViral, 40),
    adTask: clamp(raw.adTask, 20),
  };
}

function invalidateCreatorContextCache() {}
function ensureCreatorDailyData() { return Promise.resolve({ mutated: false }); }
function syncPostTaskLinkage() {}
function syncTopicCompletionStatus() { return false; }
function assertSingleTaskPerPlannedPost() {}
function sanitizeTaskExamples(ex) {
  if (!ex || typeof ex !== 'object') return null;
  const text = String(ex.text || '').trim().slice(0, 500);
  const imageUrls = Array.isArray(ex.imageUrls)
    ? ex.imageUrls
        .map((u) => String(u || '').trim())
        .filter((u) => u && (u.startsWith('/uploads/') || /^https?:\/\//i.test(u)))
        .slice(0, 3)
    : [];
  return text || imageUrls.length > 0 ? { ...(text ? { text } : {}), ...(imageUrls.length ? { imageUrls } : {}) } : null;
}
function sanitizeTaskBriefLayers(bl) {
  if (!bl || typeof bl !== 'object') return null;
  return {
    topic: String(bl.topic || '').trim().slice(0, 120),
    contentDirection: String(bl.contentDirection || '').trim().slice(0, 300),
    targetStyleBlogger: String(bl.targetStyleBlogger || '').trim().slice(0, 60),
    styleNotes: String(bl.styleNotes || '').trim().slice(0, 200),
    targetKeywords: normalizeKeywordsList(bl.targetKeywords),
  };
}
function resolveDefaultBenchmarkForCreator(creator) {
  return { blogger: String(creator?.defaultBenchmarkBlogger || '').trim() };
}
function computeAccountPlanRevisions() { return []; }
function extractAccountPlanSnapshot(p) { return p && typeof p === 'object' ? { ...p } : {}; }
function computeTaskOrchestrationRevisions() { return []; }
function computeReviewConsistencyStats() { return { total: 0, agreed: 0, agreementRate: 0, recentTotal: 0, recentAgreed: 0, recentAgreementRate: 0, opinionEditedCount: 0 }; }
function getGeneCardById() { return null; }
function isValidCardTemplateId() { return false; }


const CONTRACT_PATCH_FIELDS = [
  'tierName',
  'billingModel',
  'seatLimit',
  'monthlyFee',
  'monthlyTokenPool',
  'remainingTokenPool',
  'defaultOwnership',
  'revShare',
  'startDate',
  'endDate',
  'status',
  'monthlyGmvEstimate',
  'platformSettleAmount',
  'settlementStatus',
];

function requireSuperAdmin(currentAdmin, res, message = '仅主管理员可执行此操作') {
  if (currentAdmin?.role !== 'super_admin') {
    sendJson(res, 403, { error: message });
    return false;
  }
  return true;
}

function requirePlatformOps(
  currentAdmin,
  res,
  db = null,
  message = '机构主理人账号仅限使用本机构专属看板，无权操作平台代运营后台'
) {
  if (!canOperateWorkspace(currentAdmin, db)) {
    sendJson(res, 403, { error: message });
    return false;
  }
  return true;
}

function generateAsciiInviteToken(orgName, organizations = []) {
  const existing = new Set(
    (organizations || []).map((o) => String(o.inviteToken || '').trim().toLowerCase())
  );
  const asciiPrefix = String(orgName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 4);
  const prefix = asciiPrefix.length >= 2 ? asciiPrefix : 'org';
  for (let i = 0; i < 30; i += 1) {
    const code = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    if (!existing.has(code)) return code;
  }
  return `${prefix}-${String(Date.now()).slice(-6)}`;
}

function buildIndustryDefaults(industryRaw) {
  const industry = String(industryRaw || '').trim();
  if (/(烘焙|甜品|蛋糕|美食|餐饮|咖啡|茶饮|面包|火锅|烧烤)/.test(industry)) {
    return {
      coreSellingPoints: ['真材实料当日现做', '出品过程透明实拍'],
      seoKeywords: ['手作甜品实拍', '本地探店避坑'],
    };
  }
  if (/(穿搭|服装|女装|男装|时尚|买手|饰品|鞋包)/.test(industry)) {
    return {
      coreSellingPoints: ['真实上身版型对比', '日常通勤高性价比穿搭'],
      seoKeywords: ['日常穿搭实拍', '显瘦版型参考'],
    };
  }
  if (/(母婴|育儿|辅食|宝妈|早教|童装)/.test(industry)) {
    return {
      coreSellingPoints: ['真实带娃省心实测', '安全成分放心选购'],
      seoKeywords: ['育儿好物避坑', '宝妈真实分享'],
    };
  }
  if (/(家居|软装|收纳|装修|家装|租房)/.test(industry)) {
    return {
      coreSellingPoints: ['真实居住动线优化', '低预算提升空间质感'],
      seoKeywords: ['家居改造实拍', '实用收纳清单'],
    };
  }
  if (/(医美|轻医美|皮肤科|光电|注射|整形|抗衰诊所|齿科|口腔|医疗)/.test(industry)) {
    return {
      coreSellingPoints: ['正规院线真实项目体验记录', '合规科普面诊逻辑不夸大疗效'],
      seoKeywords: ['轻医美避坑指南', '院线真实体验'],
    };
  }
  if (/(护肤|美妆|个护|美容|抗老|彩妆)/.test(industry)) {
    return {
      coreSellingPoints: ['真实肤感体验不吹虚效', '按肤质精简科学选品'],
      seoKeywords: ['肤质适配实测', '成分党避坑'],
    };
  }
  return {
    coreSellingPoints: ['一线真实体验大实话', '高信任场景化内容种草'],
    seoKeywords: [`${industry || '垂直赛道'}避坑`, '真实实测分享'],
  };
}

function filterScopedDataForAdmin(db, currentAdmin) {
  const isSuper = currentAdmin?.role === 'super_admin';
  const organizations = isSuper
    ? db.organizations || []
    : (db.organizations || []).filter((o) => canAdminAccessOrg(currentAdmin, o.id));
  const orgIdSet = new Set(organizations.map((o) => o.id));
  const creators = (db.creators || []).filter((c) =>
    canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual')
  );
  const creatorIdSet = new Set(creators.map((c) => c.id));
  const microTasks = (db.microTasks || []).filter((t) => creatorIdSet.has(t.creatorId));
  const xhsPosts = isSuper
    ? db.xhsPosts || []
    : (db.xhsPosts || []).filter((p) => creatorIdSet.has(p.creatorId));
  const contentTopics = isSuper
    ? db.contentTopics || []
    : (db.contentTopics || []).filter(
        (t) => orgIdSet.has(t.orgId) || creatorIdSet.has(t.creatorId)
      );
  const adCampaigns = (db.adCampaigns || []).filter((c) => orgIdSet.has(c.orgId));
  const externalViralPool = (db.externalViralPool || []).filter(
    (v) => orgIdSet.has(v.orgId) || creatorIdSet.has(v.creatorId)
  );
  const creatorTopicPitches = (db.creatorTopicPitches || []).filter(
    (p) => p && (orgIdSet.has(p.orgId) || creatorIdSet.has(p.creatorId))
  );
  return {
    isSuper,
    organizations,
    creators,
    microTasks,
    xhsPosts,
    contentTopics,
    adCampaigns,
    externalViralPool,
    creatorTopicPitches,
  };
}

export async function handleAdminLoginRoute({ req, res, pathname, loginLimiter }) {
  if (req.method !== 'POST' || pathname !== '/api/auth/admin-login') return false;

  const body = await readBody(req);
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!username || !password) {
    sendJson(res, 400, { error: '请输入运营账号和密码' });
    return true;
  }

  const limitKey = `admin:${getClientIp(req)}:${username.toLowerCase()}`;
  const rate = loginLimiter.check(limitKey);
  if (!rate.allowed) {
    sendJson(res, 429, {
      error: `登录尝试过于频繁，请 ${rate.retryAfterSec} 秒后再试`,
    });
    return true;
  }

  return { username, password, limitKey };
}

export async function completeAdminLogin({ res, db, credentials, loginLimiter }) {
  const { username, password, limitKey } = credentials;
  const user = (db.adminUsers || []).find(
    (u) => String(u.username || '').toLowerCase() === username.toLowerCase()
  );
  if (!user || !verifyPassword(password, user.passwordHash)) {
    loginLimiter.recordFailure(limitKey);
    sendJson(res, 401, { error: '账号或密码错误，请核对后重试' });
    return true;
  }
  loginLimiter.reset(limitKey);
  const token = signAdminToken(user);
  sendJson(res, 200, {
    token,
    adminUser: sanitizeAdminUser(user),
  });
  return true;
}

export async function handleAdminRoutes({ req, res, pathname, store, currentAdmin }) {
  const db = store.getDb();
  const saveDb = () => store.save();

  if (req.method === 'GET' && pathname === '/api/auth/admin-me') {
    sendJson(res, 200, {
      adminUser: sanitizeAdminUser(currentAdmin),
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/bootstrap') {
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    const isManager = isOrgManager(currentAdmin);
    const visibleAdminUsers = scoped.isSuper
      ? (db.adminUsers || []).map(sanitizeAdminUser)
      : [sanitizeAdminUser(currentAdmin)];
    sendJson(res, 200, {
      schemaVersion: db.schemaVersion,
      todayDateStr: getTodayDateStr(),
      tomorrowDateStr: getDateStrWithOffset(1),
      currentAdmin: sanitizeAdminUser(currentAdmin),
      adminUsers: visibleAdminUsers,
      reviewLearningSampleCount: isManager ? 0 : (db.reviewLearningSamples || []).length,
      organizations: scoped.organizations,
      methodology: isManager ? null : db.methodology,
      knowledgeBase: { viralTemplates: [], operatorSopText: '', updatedAt: '' },
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      tasks: isManager ? [] : db.tasks,
      microTasks: scoped.microTasks,
      xhsPosts: scoped.xhsPosts,
      contentTopics: scoped.contentTopics,
      adCampaigns: scoped.adCampaigns,
      externalViralPool: scoped.externalViralPool,
      creatorTopicPitches: scoped.creatorTopicPitches,
      keywordCacheMeta: Object.fromEntries(
        Object.entries(db.xhsKeywordCache || {}).map(([k, v]) => [
          k,
          {
            keyword: v?.keyword || k,
            status: v?.status || 'empty',
            count: Array.isArray(v?.items) ? v.items.length : 0,
            lastSyncedAt: v?.lastSyncedAt || '',
            hitCount: Number(v?.hitCount || 0),
          },
        ])
      ),
      tokenRules: db.tokenRules,
      forbiddenWordRules: [],
      geneCards: [],
      skuAssets: [],
      trackGroups: db.trackGroups || [],
      sharedProfileMeta: db.sharedProfileExportMeta || null,
      externalSyncMeta: db.externalSyncMeta || null,
      llmConfig: null,
      localAsrStatus: null,
      integrationConfig: scoped.isSuper ? maskIntegrationConfig(db.integrationConfig) : null,
      wecomAppConfig: scoped.isSuper ? maskWecomAppConfig(db.wecomAppConfig) : null,
    });
    return true;
  }

  // ============ Stage 0: Track Groups (5+1+1) & Shared Profile Snapshot ============
  if (req.method === 'GET' && pathname === '/api/admin/track-groups') {
    if (ensureTrackGroupsInDb(db)) {
      recomputeCreatorsEffectiveKeywords(db);
      saveDb();
    }
    sendJson(res, 200, {
      ok: true,
      trackGroups: db.trackGroups || [],
    });
    return true;
  }

  if (req.method === 'PUT' && pathname === '/api/admin/track-groups') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const body = await readBody(req);
    const incoming = Array.isArray(body.trackGroups)
      ? body.trackGroups
      : Array.isArray(body.track_groups)
        ? body.track_groups
        : null;
    if (!incoming || incoming.length === 0) {
      sendJson(res, 400, { error: '请提供有效的 trackGroups 数组' });
      return true;
    }

    const nextGroups = [];
    const seenIds = new Set();
    for (const item of incoming) {
      if (!item || typeof item !== 'object') {
        sendJson(res, 400, { error: '赛道分组项格式无效' });
        return true;
      }
      const trackId = String(item.trackId || item.track_id || '').trim();
      const name = String(item.name || '').trim();
      if (!trackId || !name) {
        sendJson(res, 400, { error: '每个赛道分组必须包含 trackId 与 name' });
        return true;
      }
      if (seenIds.has(trackId)) {
        sendJson(res, 400, { error: `赛道分组 ID 重复：${trackId}` });
        return true;
      }
      seenIds.add(trackId);

      const rawKw = item.groupPublicKeywords ?? item.group_public_keywords ?? [];
      const kwList = normalizeKeywordsExactList(rawKw, 10);
      if (kwList.length > 3) {
        sendJson(res, 400, {
          error: `赛道「${name}」的公共卡位关键词最多配置 3 个（当前 ${kwList.length} 个，可留空）`,
        });
        return true;
      }
      const status = item.status === 'reserved' ? 'reserved' : 'active';
      const complianceProfile = String(
        item.complianceProfile || item.compliance_profile || 'skincare_general'
      ).trim();

      nextGroups.push({
        trackId,
        name,
        groupPublicKeywords: kwList,
        complianceProfile,
        status,
      });
    }

    db.trackGroups = nextGroups;
    recomputeCreatorsEffectiveKeywords(db);
    saveDb();

    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      trackGroups: db.trackGroups,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/shared-profiles') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const orgIdFilter = String(urlObj.searchParams.get('orgId') || '').trim();
    const isSuper = currentAdmin?.role === 'super_admin';
    if (orgIdFilter && !isSuper && !canAdminAccessOrg(currentAdmin, orgIdFilter)) {
      sendJson(res, 403, { error: '当前账号无权查看目标机构共享配置' });
      return true;
    }
    const snapshot = buildSharedProfilesSnapshot(db, {
      orgId: orgIdFilter,
      creatorFilter: isSuper
        ? null
        : (c) => canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual'),
    });
    const snapshotPath = getAccountProfilesSnapshotPath();
    sendJson(res, 200, {
      ok: true,
      snapshotPath,
      fileExists: Boolean(db.sharedProfileExportMeta?.lastExportedAt),
      exportMeta: db.sharedProfileExportMeta || null,
      snapshot,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/shared-profiles/export') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const body = await readBody(req);
    const orgIdFilter = String(body.orgId || '').trim();
    const isSuper = currentAdmin?.role === 'super_admin';
    if (orgIdFilter && !isSuper && !canAdminAccessOrg(currentAdmin, orgIdFilter)) {
      sendJson(res, 403, { error: '当前账号无权导出目标机构共享配置' });
      return true;
    }
    const result = exportSharedProfilesSnapshot(db, {
      orgId: orgIdFilter,
      creatorFilter: isSuper
        ? null
        : (c) => canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual'),
    });
    saveDb();
    sendJson(res, 200, {
      ok: true,
      snapshotPath: result.snapshotPath,
      exportedAt: result.exportedAt,
      exportMeta: db.sharedProfileExportMeta,
      snapshot: result.snapshot,
    });
    return true;
  }

  // ============ Web Admin Users (Operator & Org Manager Accounts, RBAC protected) ============
  const getScopedAdminUsersList = () => {
    if (currentAdmin.role === 'super_admin') {
      return (db.adminUsers || []).map(sanitizeAdminUser);
    }
    return [sanitizeAdminUser(currentAdmin)];
  };

  if (req.method === 'POST' && pathname === '/api/admin/users') {
    if (currentAdmin.role !== 'super_admin') {
      sendJson(res, 403, { error: '仅超级管理员可新增后台管理账号' });
      return true;
    }
    const body = await readBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const displayName = String(body.displayName || username).trim();
    const role =
      body.role === 'super_admin'
        ? 'super_admin'
        : body.role === 'org_manager'
          ? 'org_manager'
          : 'operator';
    const allowedOrgIds =
      role === 'super_admin'
        ? []
        : Array.isArray(body.allowedOrgIds)
          ? [...new Set(body.allowedOrgIds.map((id) => String(id || '').trim()).filter(Boolean))]
          : [];
    if (role === 'org_manager' && allowedOrgIds.length === 0) {
      sendJson(res, 400, { error: '机构主理人账号必须绑定至少 1 个所属机构' });
      return true;
    }

    if (!username || username.length < 2) {
      sendJson(res, 400, { error: '请输入至少 2 位运营登录账号' });
      return true;
    }
    if (!password || password.length < 6) {
      sendJson(res, 400, { error: '运营密码至少 6 位' });
      return true;
    }
    db.adminUsers = Array.isArray(db.adminUsers) ? db.adminUsers : [];
    const dup = db.adminUsers.some(
      (u) => String(u.username || '').toLowerCase() === username.toLowerCase()
    );
    if (dup) {
      sendJson(res, 400, { error: `账号「${username}」已存在，请换一个账号名` });
      return true;
    }
    const newUser = {
      id: makeId('adm'),
      username,
      displayName,
      role,
      allowedOrgIds,
      canOperateWorkspace: role === 'org_manager' ? Boolean(body.canOperateWorkspace) : true,
      passwordHash: hashPassword(password),
      createdAt: getBeijingNow().label,
    };
    db.adminUsers.push(newUser);
    saveDb();
    sendJson(res, 200, {
      adminUser: sanitizeAdminUser(newUser),
      adminUsers: getScopedAdminUsersList(),
    });
    return true;
  }

  const adminUserPatchMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(pathname);
  if (req.method === 'PATCH' && adminUserPatchMatch) {
    const targetUser = (db.adminUsers || []).find((u) => u.id === adminUserPatchMatch[1]);
    if (!targetUser) {
      sendJson(res, 404, { error: '未找到该运营账号' });
      return true;
    }
    const isSuper = currentAdmin.role === 'super_admin';
    if (!isSuper && targetUser.id !== currentAdmin.id) {
      sendJson(res, 403, { error: '仅超级管理员可修改他人账号，普通账号仅可修改本人密码' });
      return true;
    }
    const body = await readBody(req);
    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      targetUser.displayName = body.displayName.trim();
    }
    if (typeof body.password === 'string' && body.password.trim()) {
      if (body.password.trim().length < 6) {
        sendJson(res, 400, { error: '新密码长度不能少于 6 位' });
        return true;
      }
      targetUser.passwordHash = hashPassword(body.password.trim());
    }
    if (isSuper) {
      if (body.role === 'super_admin' || body.role === 'operator' || body.role === 'org_manager') {
        const superCount = (db.adminUsers || []).filter((u) => u.role === 'super_admin').length;
        if (targetUser.role === 'super_admin' && body.role !== 'super_admin' && superCount <= 1) {
          sendJson(res, 400, { error: '系统至少保留 1 位主管理员，无法降级最后一位主管理员' });
          return true;
        }
        targetUser.role = body.role;
      }
      if (Array.isArray(body.allowedOrgIds)) {
        targetUser.allowedOrgIds =
          targetUser.role === 'super_admin'
            ? []
            : [...new Set(body.allowedOrgIds.map((id) => String(id || '').trim()).filter(Boolean))];
      }
      if (targetUser.role === 'org_manager' && (!targetUser.allowedOrgIds || targetUser.allowedOrgIds.length === 0)) {
        sendJson(res, 400, { error: '机构主理人账号必须绑定至少 1 个所属机构' });
        return true;
      }
      if (typeof body.canOperateWorkspace === 'boolean') {
        targetUser.canOperateWorkspace = body.canOperateWorkspace;
      }
    }
    saveDb();
    sendJson(res, 200, {
      adminUser: sanitizeAdminUser(targetUser),
      adminUsers: getScopedAdminUsersList(),
    });
    return true;
  }

  if (req.method === 'DELETE' && adminUserPatchMatch) {
    if (currentAdmin.role !== 'super_admin') {
      sendJson(res, 403, { error: '仅超级管理员可删除后台管理账号' });
      return true;
    }
    const targetId = adminUserPatchMatch[1];
    const targetUser = (db.adminUsers || []).find((u) => u.id === targetId);
    if (!targetUser) {
      sendJson(res, 404, { error: '未找到该运营账号' });
      return true;
    }
    if (targetUser.id === currentAdmin.id) {
      sendJson(res, 400, { error: '不能删除当前正在登录的管理员账号' });
      return true;
    }
    const superCount = (db.adminUsers || []).filter((u) => u.role === 'super_admin').length;
    if (targetUser.role === 'super_admin' && superCount <= 1) {
      sendJson(res, 400, { error: '系统至少需要保留 1 位主管理员' });
      return true;
    }
    db.adminUsers = (db.adminUsers || []).filter((u) => u.id !== targetId);
    saveDb();
    sendJson(res, 200, {
      ok: true,
      deletedId: targetId,
      adminUsers: getScopedAdminUsersList(),
    });
    return true;
  }

  // ============ Organizations & Platform AI Accounts ============
  if (req.method === 'POST' && pathname === '/api/admin/organizations') {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可新增合作机构')) return true;
    const body = await readBody(req);
    const orgName = String(body.orgName || body.name || body.brandName || '').trim();
    if (!orgName) {
      sendJson(res, 400, { error: '机构名称不能为空' });
      return true;
    }
    const dupOrgName = (db.organizations || []).some(
      (o) => String(o.orgName || '').trim().toLowerCase() === orgName.toLowerCase()
    );
    if (dupOrgName) {
      sendJson(res, 409, { error: `已存在同名合作机构「${orgName}」，请勿重复创建` });
      return true;
    }

    const tiers = {
      seed: { tierName: '种子尝鲜版（3 席位）', seatLimit: 3, monthlyFee: 999, monthlyTokenPool: 3000 },
      standard: { tierName: '标准机构版（6 席位）', seatLimit: 6, monthlyFee: 1980, monthlyTokenPool: 7200 },
      flagship: { tierName: '旗舰矩阵版（12 席位）', seatLimit: 12, monthlyFee: 3680, monthlyTokenPool: 16000 },
    };
    const tier = tiers[body.tierKey] || tiers.seed;
    const defaultOwnership =
      body.defaultOwnership === 'company_asset' ? 'company_asset' : 'employee_personal';
    const revShare =
      defaultOwnership === 'company_asset'
        ? { creator: 40, org: 40, platform: 20 }
        : { creator: 65, org: 15, platform: 20 };

    const industry = String(body.industry || '新消费生活').trim();
    const defaults = buildIndustryDefaults(industry);
    const customInvite = String(body.inviteToken || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '');
    const inviteToken =
      customInvite &&
      !(db.organizations || []).some(
        (o) => String(o.inviteToken || '').toLowerCase() === customInvite
      )
        ? customInvite
        : generateAsciiInviteToken(orgName, db.organizations);

    const orgType = body.orgType === 'mcn' ? 'mcn' : 'enterprise_kos';
    const isMcn = orgType === 'mcn';
    const mcnFeatures = {
      disableLegacyFiller: isMcn,
      allowDualRolePortal: isMcn,
      instantDraftOnApprove: isMcn,
      enableClientReview: isMcn,
      showBriefHintToggle: isMcn,
      ...(body.mcnFeatures && typeof body.mcnFeatures === 'object' ? body.mcnFeatures : {}),
    };
    const newOrg = {
      id: makeId('org'),
      orgName,
      inviteToken,
      industry,
      orgType,
      mcnFeatures,
      coreSellingPoints:
        Array.isArray(body.coreSellingPoints) && body.coreSellingPoints.length > 0
          ? body.coreSellingPoints.map((s) => String(s || '').trim()).filter(Boolean)
          : defaults.coreSellingPoints,
      seoKeywords:
        Array.isArray(body.seoKeywords) && body.seoKeywords.length > 0
          ? body.seoKeywords.map((s) => String(s || '').trim()).filter(Boolean)
          : defaults.seoKeywords,
      forbiddenWords:
        Array.isArray(body.forbiddenWords) && body.forbiddenWords.length > 0
          ? body.forbiddenWords.map((s) => String(s || '').trim()).filter(Boolean)
          : ['根治', '100%有效', '全网第一'],
      competitorWords: [],
      contentRatio: { personaDaily: 30, knowledgeGain: 40, softSeeding: 30 },
      contract: {
        contractNo: `SM-2026-${String(db.organizations.length + 1).padStart(3, '0')}`,
        ...tier,
        billingModel:
          body.billingModel === 'subscription_only'
            ? 'subscription_only'
            : 'subscription_plus_revshare',
        remainingTokenPool: tier.monthlyTokenPool,
        defaultOwnership,
        revShare,
        startDate: getTodayDateStr(),
        endDate: '2027-12-08',
        status: 'active',
        monthlyGmvEstimate: 0,
        platformSettleAmount: tier.monthlyFee,
        settlementStatus: 'pending',
      },
      commentInsights: [],
      wecomConfig: createDefaultWecomConfig(),
    };
    db.organizations.unshift(newOrg);
    saveDb();
    sendJson(res, 200, { organizations: db.organizations, org: newOrg });
    return true;
  }

  const orgPatchMatch = /^\/api\/admin\/organizations\/([^/]+)$/.exec(pathname);
  if (req.method === 'PATCH' && orgPatchMatch) {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可修改合作机构配置')) return true;
    const org = (db.organizations || []).find((o) => o.id === orgPatchMatch[1]);
    if (!org) {
      sendJson(res, 404, { error: '未找到该合作机构' });
      return true;
    }
    const body = await readBody(req);
    if (typeof body.orgName === 'string' && body.orgName.trim()) {
      org.orgName = body.orgName.trim();
    }
    if (typeof body.industry === 'string' && body.industry.trim()) {
      org.industry = body.industry.trim();
    }
    if (body.orgType === 'mcn' || body.orgType === 'enterprise_kos') {
      org.orgType = body.orgType;
      const isMcn = body.orgType === 'mcn';
      org.mcnFeatures = {
        disableLegacyFiller: isMcn,
        allowDualRolePortal: isMcn,
        instantDraftOnApprove: isMcn,
        enableClientReview: isMcn,
        showBriefHintToggle: isMcn,
        ...(body.mcnFeatures && typeof body.mcnFeatures === 'object' ? body.mcnFeatures : {}),
      };
    } else if (body.mcnFeatures && typeof body.mcnFeatures === 'object') {
      org.mcnFeatures = {
        ...(org.mcnFeatures || {}),
        ...body.mcnFeatures,
      };
    }
    saveDb();
    sendJson(res, 200, { org, organizations: db.organizations });
    return true;
  }

  const orgDeleteMatch = /^\/api\/admin\/organizations\/([^/]+)$/.exec(pathname);
  if (req.method === 'DELETE' && orgDeleteMatch) {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可删除合作机构')) return true;
    const orgId = orgDeleteMatch[1];
    const deletedOrg = db.organizations.find((o) => o.id === orgId) || null;
    if (!deletedOrg) {
      sendJson(res, 404, { error: '未找到该合作机构' });
      return true;
    }
    const deletedOrgName = deletedOrg.orgName || '原合作机构';
    const nowLabel = getBeijingNow().label;
    db.organizations = db.organizations.filter((o) => o.id !== orgId);
    const affectedCreatorIds = new Set();
    db.creators.forEach((c) => {
      if (c.orgId === orgId) {
        affectedCreatorIds.add(c.id);
        c.accountType = 'individual';
        c.entryType = 'individual';
        c.ownershipType = 'individual_owned';
        c.orgId = undefined;
        c.orgName = undefined;
        c.orgAdmissionStatus = 'removed';
        c.onboardingStatus = 'org_removed_decision';
        c.orgRemovedNotice = {
          orgId,
          orgName: deletedOrgName,
          reasonType: 'org_dissolved',
          removedAt: nowLabel,
          message: `原合作机构「${deletedOrgName}」已解散。你可以重新绑定其他合作机构码，或一键切换为独立个人博主继续创作（已赚 ${Number(c.tokenBalance || 0)} 积分完整保留）。`,
        };
      }
    });
    if (affectedCreatorIds.size > 0) {
      db.xhsPosts = (db.xhsPosts || []).filter(
        (p) => !(affectedCreatorIds.has(p.creatorId) && p.publishStatus !== 'monitored_published')
      );
      db.microTasks = (db.microTasks || []).filter(
        (t) => !(affectedCreatorIds.has(t.creatorId) && t.status === 'pending')
      );
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      organizations: scoped.organizations,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const orgResetMatch = /^\/api\/admin\/organizations\/([^/]+)\/reset-data$/.exec(pathname);
  if (req.method === 'POST' && orgResetMatch) {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可清空机构测试数据')) return true;
    let orgId;
    try {
      orgId = decodeURIComponent(orgResetMatch[1]);
    } catch {
      sendJson(res, 400, { error: '非法的机构 ID 编码' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId);
    if (!org) {
      sendJson(res, 404, { error: '未找到该合作机构' });
      return true;
    }
    const body = await readBody(req);
    const dryRun = Boolean(body.dryRun);
    await store.withKeyLock(`org-reset:${org.id}`, async () => {
      const liveDb = store.getDb();
      const liveOrg = (liveDb.organizations || []).find((o) => o.id === org.id);
      if (!liveOrg) {
        sendJson(res, 404, { error: '未找到该合作机构' });
        return;
      }
      const backupFile = dryRun ? '' : store.createBackup?.(`pre-reset-${liveOrg.id}`) || '';
      const result = resetOrganizationData(liveDb, liveOrg, { dryRun });
      if (!dryRun) {
        saveDb();
      }
      const scoped = filterScopedDataForAdmin(liveDb, currentAdmin);
      sendJson(res, 200, {
        ok: true,
        dryRun,
        backupFile,
        summary: result.summary,
        organizations: scoped.organizations,
        creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, liveDb)),
        microTasks: scoped.microTasks,
        xhsPosts: scoped.xhsPosts,
        contentTopics: scoped.contentTopics,
        adCampaigns: scoped.adCampaigns,
        externalViralPool: scoped.externalViralPool,
      });
    });
    return true;
  }

  const orgProfileMatch = /^\/api\/admin\/organizations\/([^/]+)\/profile$/.exec(pathname);
  if (req.method === 'PATCH' && orgProfileMatch) {
    const org = (db.organizations || []).find((o) => o.id === orgProfileMatch[1]);
    if (!org) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    const allowedToEditOrg =
      currentAdmin?.role === 'super_admin' ||
      (isOrgManager(currentAdmin) && canAdminAccessOrg(currentAdmin, org.id));
    if (!allowedToEditOrg) {
      sendJson(res, 403, { error: '仅主管理员或本机构主理人可编辑机构品牌卖点与违禁词' });
      return true;
    }
    const body = await readBody(req);
    const parseList = (val) => {
      if (Array.isArray(val)) return val.map((s) => String(s || '').trim()).filter(Boolean);
      if (typeof val === 'string') {
        return val
          .split(/[\n,，、；;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
      }
      return null;
    };
    if (currentAdmin?.role === 'super_admin') {
      if (typeof body.orgName === 'string' && body.orgName.trim()) {
        org.orgName = body.orgName.trim();
        (db.creators || []).forEach((c) => {
          if (c.orgId === org.id) c.orgName = org.orgName;
        });
      }
      if (typeof body.industry === 'string' && body.industry.trim()) {
        org.industry = body.industry.trim();
      }
    }
    const sp = parseList(body.coreSellingPoints);
    if (sp) org.coreSellingPoints = sp;
    const kw = parseList(body.seoKeywords);
    if (kw) org.seoKeywords = kw;
    const fw = parseList(body.forbiddenWords);
    if (fw) org.forbiddenWords = fw;
    if (typeof body.incentiveNote === 'string') {
      org.incentiveNote = body.incentiveNote.trim().slice(0, 200);
    }
    if (typeof body.brandTone === 'string') {
      org.brandTone = body.brandTone.trim().slice(0, 120);
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      org,
      organizations: scoped.organizations,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  // ============ Org Invite Assets (v3.2.0 Module 0: URL Link + Permanent WxaCode) ============
  const orgInviteAssetsMatch = /^\/api\/admin\/organizations\/([^/]+)\/invite-assets$/.exec(pathname);
  if (req.method === 'POST' && orgInviteAssetsMatch) {
    const orgId = orgInviteAssetsMatch[1];
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权获取该机构邀请物料' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId);
    if (!org) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    if (!org.inviteToken || !String(org.inviteToken).trim()) {
      org.inviteToken = `${String(org.id || 'org').slice(-6)}-${crypto.randomBytes(3).toString('hex')}`;
      saveDb();
    }
    const body = await readBody(req);
    const inviteToken = String(org.inviteToken).trim();
    const envVersion =
      body.envVersion === 'trial' || body.envVersion === 'develop' ? body.envVersion : 'release';
    const forceRefresh = Boolean(body.forceRefresh);
    const includeUrlLink = body.includeUrlLink !== false;
    const includeWxaCode = body.includeWxaCode !== false;

    let urlLink = '';
    let urlLinkEnvVersion = '';
    let urlLinkWarning = '';
    if (includeUrlLink) {
      const linkRes = await generateMpUrlLinkWithMeta(db.integrationConfig, {
        path: 'pages/onboarding/index',
        query: `entry=org&orgCode=${encodeURIComponent(inviteToken)}`,
        envVersion,
        expireInterval: 30,
        cacheKey: `org-invite:${org.id}:${inviteToken}:${envVersion}`,
        forceRefresh,
      });
      if (linkRes.ok) {
        urlLink = linkRes.urlLink;
        urlLinkEnvVersion = linkRes.envVersion;
      } else {
        urlLinkWarning = linkRes.error || '暂未生成小程序直达链接，请检查微信 AppID/AppSecret 或正式版发布状态';
      }
    }

    let wxaCodeUrl = '';
    let wxaCodeWarning = '';
    const rawScene = `o=${inviteToken}`;
    const scene = rawScene.length <= 32 ? rawScene : `i=${String(org.id).slice(-28)}`;
    if (includeWxaCode) {
      const codeRes = await generateMpWxaCodeUnlimited(db.integrationConfig, {
        scene,
        page: 'pages/onboarding/index',
        envVersion,
        width: 430,
        forceRefresh,
      });
      if (codeRes.ok) {
        wxaCodeUrl = codeRes.url;
      } else {
        wxaCodeWarning = codeRes.error || '暂未生成永久小程序码，请检查微信凭证或正式版发布状态';
      }
    }

    const inviteLines = [
      `欢迎加入「${org.orgName}」ShowMe 创作者工作台！`,
      urlLink
        ? `点下方链接免输机构码，30 秒完成入驻：\n${urlLink}`
        : `微信搜索打开「ShowMe」小程序 → 选择「绑定合作机构」→ 输入机构码：${inviteToken}`,
      `备用机构码：${inviteToken}`,
      `提交后管理员点确认即可开启今日任务与每日笔记。`,
    ];
    sendJson(res, 200, {
      ok: true,
      orgId: org.id,
      orgName: org.orgName,
      inviteToken,
      inviteCopyText: inviteLines.join('\n\n'),
      urlLink,
      urlLinkEnvVersion,
      expiresInDays: 30,
      urlLinkWarning,
      wxaCodeUrl,
      wxaCodeScene: scene,
      wxaCodeWarning,
    });
    return true;
  }

  // Shared helper to hydrate creator profile fields from a diagnosis result
  const applyDiagnosisToCreator = (targetCreator, diagnosis) => {
    if (!targetCreator || !diagnosis) return;
    targetCreator.xhsDiagnosis = diagnosis;
    if (diagnosis?.profileSnapshot?.nickname) {
      targetCreator.xhsHandle = `@${diagnosis.profileSnapshot.nickname}`;
    }
    if (diagnosis?.profileSnapshot?.redId) {
      targetCreator.xhsAccountId = diagnosis.profileSnapshot.redId;
    }
    if (diagnosis?.profileSnapshot?.followersText) {
      const parsedNum = Number(
        String(diagnosis.profileSnapshot.followersText).replace(/[^\d]/g, '')
      );
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        targetCreator.xhsFollowers = parsedNum;
      }
    }
  };

  // Shared helper to reuse cached XHS notes synchronously or kick off background 30d scrape AFTER org approval
  const triggerXhsFetchAfterOrgApprove = (creator, nowLabel) => {
    if (!creator?.xhsAccountId) return;
    const hasCompletedNotes =
      creator.xhsDiagnosis?.status === 'completed' &&
      Array.isArray(creator.xhsDiagnosis?.recentNotesSample) &&
      creator.xhsDiagnosis.recentNotesSample.length > 0;
    if (hasCompletedNotes) {
      if (!creator.notesSyncState || creator.notesSyncState.status !== 'synced') {
        creator.notesSyncState = {
          status: 'synced',
          lastSyncedAt: creator.xhsDiagnosis.fetchedAt || nowLabel,
          lastSyncedMs: Date.now(),
          noteCount: creator.xhsDiagnosis.recentNotesSample.length,
          source: creator.xhsDiagnosis.source || 'diagnosis_cache',
        };
      }
      return;
    }

    // 1) Synchronous Tier 1 (local knowledge corpus) & Tier 2 (DB cache / existing creators) lookup
    const cached = findCachedXhsAccount({
      rawInput: creator.xhsAccountId,
      creator,
      db,
      includeDynamicCache: true,
    });
    if (
      cached.hit &&
      !cached.isNegativeEmpty &&
      (cached.isZeroNotesSynced ||
        (Array.isArray(cached.recentNotesSample) && cached.recentNotesSample.length > 0))
    ) {
      const diag = buildDiagnosisFromCachedAccount({
        cached,
        rawInput: creator.xhsAccountId,
        creator,
      });
      applyDiagnosisToCreator(creator, diag);
      creator.notesSyncState = {
        status: 'synced',
        lastSyncedAt: cached.cachedAt || nowLabel,
        lastSyncedMs: Number(cached.lastSyncedMs || Date.now()),
        noteCount: diag.recentNotesSample.length,
        source: cached.source,
      };
      return;
    }

    // 2) Cache miss -> when batch JustOneAPI is paused, gently mark pending_t1 (no background crawl)
    if (!isJustOneBatchEnabled(db.integrationConfig)) {
      creator.notesSyncState = {
        status: 'pending_t1',
        lastSyncedAt: nowLabel,
        lastSyncedMs: Date.now(),
        noteCount: 0,
        source: 'pending_t1',
        error: '',
      };
      if (!creator.xhsDiagnosis || creator.xhsDiagnosis.status !== 'completed') {
        creator.xhsDiagnosis = {
          status: 'pending_t1',
          source: 'pending_t1',
          fetchedAt: nowLabel,
          rawInput: creator.xhsAccountId,
          auntieTitle: '账号历史内容分析',
          overallScore: 0,
          scoreAvailable: false,
          headlineVerdict: '今日刚加入的新账号，主页与历史笔记数据将在明天（T+1）准备好',
          pastStyleSummary:
            '今日刚加进来的博主第二天（T+1）才能看到同步好的主页与历史笔记数据，今天可以先参考已缓存的对标账号与赛道爆款正常推进。',
          weaknesses: [],
          improvementSuggestions: [],
          accountDecision: 'upgrade_existing',
          profileSnapshot: null,
          recentNotesSample: [],
        };
      }
      return;
    }

    // 3) Batch enabled -> avoid duplicate concurrent fetches, then trigger background 30-day scrape (+ Top 3 comments)
    if (creator.xhsDiagnosis?.status === 'fetching' || creator.notesSyncState?.status === 'syncing') return;
    const isTestEnv =
      process.env.NODE_ENV === 'test' ||
      process.execArgv.includes('--test') ||
      process.argv.some((a) => String(a).includes('.test.'));
    const hasToken = Boolean(
      db.integrationConfig?.justOneApiToken || (!isTestEnv && process.env.JUSTONEAPI_TOKEN)
    );
    if (isTestEnv && !hasToken) return;

    creator.notesSyncState = {
      status: 'syncing',
      startedAt: nowLabel,
      noteCount: 0,
      source: 'justoneapi',
    };
    creator.xhsDiagnosis = {
      status: 'fetching',
      fetchedAt: nowLabel,
      rawInput: creator.xhsAccountId,
      auntieTitle: '账号历史内容分析',
      overallScore: 0,
      scoreAvailable: false,
      headlineVerdict: '机构已确认入队，正在后台解析你的近 30 天小红书历史笔记…',
      pastStyleSummary: '正在读取你的小红书主页与近 30 天笔记，请稍候…',
      weaknesses: [],
      improvementSuggestions: [],
      accountDecision: 'upgrade_existing',
      profileSnapshot: null,
      recentNotesSample: [],
    };
    const targetCid = creator.id;
    fetchCreatorHistory30Days({
      creator,
      db,
      integrationConfig: db.integrationConfig,
      llmConfig: db.llmConfig,
      forceRefresh: false,
      fetchTopCommentsCount: 3,
      maxPages: 2,
    })
      .then((resData) => {
        const liveDb = store.getDb();
        const liveCreator = (liveDb.creators || []).find((c) => c.id === targetCid);
        if (!liveCreator) return;
        if (resData?.diagnosis) {
          applyDiagnosisToCreator(liveCreator, resData.diagnosis);
        }
        liveCreator.notesSyncState = creator.notesSyncState;
        invalidateCreatorContextCache(liveDb, liveCreator.id);
        store.save();
      })
      .catch((err) => {
        const liveDb = store.getDb();
        const liveCreator = (liveDb.creators || []).find((c) => c.id === targetCid);
        if (liveCreator) {
          liveCreator.notesSyncState = {
            status: 'failed',
            lastSyncedAt: getBeijingNow().label,
            lastSyncedMs: Date.now(),
            noteCount: 0,
            error: String(err?.message || '抓取异常'),
          };
          store.save();
        }
        console.warn('[org approve] silent XHS fetch warning:', err?.message);
      });
  };

  // Shared helper for single & batch MCN member approve (Module 0 Step 0.4)
  const applyApproveOrgMember = async (org, creator, nowLabel) => {
    const approverName = currentAdmin?.displayName || currentAdmin?.username || '机构负责人';
    creator.orgAdmissionStatus = 'approved';
    creator.orgApprovedAt = nowLabel;
    creator.orgApprovedBy = approverName;
    if (org.orgType === 'mcn') {
      creator.onboardingStatus = 'active';
      creator.blueprintUnlocked = true;
      await ensureCreatorDailyData(creator, org, db);
    } else {
      // Preserve enterprise_kos legacy flow 100% unchanged
      if (creator.accountPlan?.status === 'confirmed') {
        creator.onboardingStatus = 'active';
        await ensureCreatorDailyData(creator, org, db);
      } else if (!creator.onboardingStatus || creator.onboardingStatus === 'pending_org_approval') {
        creator.onboardingStatus = 'pending_plan';
      }
    }
    triggerXhsFetchAfterOrgApprove(creator, nowLabel);
    pushCreatorInboxNotification(creator, {
      type: 'admission_approved',
      title: `已通过「${org.orgName || '机构'}」入驻确认`,
      content: '你的专属定位与每日任务已开启，前往「今日任务」即可开始。',
      actionTarget: 'today',
      actionLabel: '去做今日任务',
      autoPopup: false,
      createdBy: approverName,
    });
  };

  // Batch approve pending org members (v3.2.0 Module 0)
  const orgBatchApproveMatch = /^\/api\/admin\/organizations\/([^/]+)\/members\/batch-approve$/.exec(
    pathname
  );
  if (req.method === 'POST' && orgBatchApproveMatch) {
    const orgId = orgBatchApproveMatch[1];
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权管理该机构成员' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId);
    if (!org) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    const body = await readBody(req);
    const ids = Array.isArray(body.creatorIds) ? body.creatorIds.map(String).filter(Boolean) : [];
    const targetCreators = (db.creators || []).filter(
      (c) =>
        c.orgId === orgId &&
        c.accountType !== 'platform_ai' &&
        (ids.length > 0 ? ids.includes(c.id) : c.orgAdmissionStatus === 'pending_approval')
    );
    const nowLabel = getBeijingNow().label;
    for (const c of targetCreators) {
      await applyApproveOrgMember(org, c, nowLabel);
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      approvedCount: targetCreators.length,
      approvedIds: targetCreators.map((c) => c.id),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  // ============ Org Member Admission Approve & Remove (v2.4.0 / v3.2.0 MCN Instant Active) ============
  const orgMemberActionMatch =
    /^\/api\/admin\/organizations\/([^/]+)\/members\/([^/]+)\/(approve|remove)$/.exec(pathname);
  if (req.method === 'POST' && orgMemberActionMatch) {
    const [, orgId, creatorId, action] = orgMemberActionMatch;
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权管理该机构成员' });
      return true;
    }
    const org = (db.organizations || []).find((o) => o.id === orgId);
    if (!org) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === creatorId && c.orgId === orgId);
    if (!creator) {
      sendJson(res, 404, { error: '该成员不属于本机构或不存在' });
      return true;
    }
    const nowLabel = getBeijingNow().label;
    if (action === 'approve') {
      await applyApproveOrgMember(org, creator, nowLabel);
      saveDb();
      const scoped = filterScopedDataForAdmin(db, currentAdmin);
      sendJson(res, 200, {
        ok: true,
        action: 'approve',
        creator: enrichCreatorForAdmin(creator, db),
        creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      });
      return true;
    }

    // action === 'remove': detach member from org immediately & leave explicit notice
    const prevOrgName = org.orgName || creator.orgName || '合作机构';
    const wasPending = creator.orgAdmissionStatus === 'pending_approval';
    creator.orgId = undefined;
    creator.orgName = undefined;
    creator.accountType = 'individual';
    creator.entryType = 'individual';
    creator.ownershipType = 'individual_owned';
    creator.orgAdmissionStatus = 'removed';
    creator.onboardingStatus = 'org_removed_decision';
    creator.removedFromOrgAt = nowLabel;
    creator.removedBy = currentAdmin?.displayName || currentAdmin?.username || '机构负责人';
    creator.orgRemovedNotice = {
      orgId,
      orgName: prevOrgName,
      reasonType: wasPending ? 'application_declined' : 'removed_from_org',
      removedAt: nowLabel,
      message: wasPending
        ? `你申请加入「${prevOrgName}」未获准入通过。你可以重新输入其他合作机构码，或一键切换为独立个人博主免费生成起号蓝图。`
        : `你已被移出「${prevOrgName}」团队矩阵。你可以重新绑定其他合作机构码，或一键切换为独立个人博主继续创作。`,
    };
    db.xhsPosts = (db.xhsPosts || []).filter(
      (p) => !(p.creatorId === creator.id && p.publishStatus !== 'monitored_published')
    );
    db.microTasks = (db.microTasks || []).filter(
      (t) => !(t.creatorId === creator.id && t.status === 'pending')
    );
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      action: 'remove',
      removedCreatorId: creator.id,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  // ============ History Notes Re-Crawl & Batch Sync + Usage Ledger (v3.9.0) ============
  const syncHistoryNotesMatch = /^\/api\/admin\/creators\/([^/]+)\/sync-history-notes$/.exec(pathname);
  if (req.method === 'POST' && syncHistoryNotesMatch) {
    const creator = (db.creators || []).find((c) => c.id === syncHistoryNotesMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权同步该机构博主历史笔记' });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const result = await fetchCreatorHistory30Days({
      creator,
      db,
      integrationConfig: db.integrationConfig,
      llmConfig: null,
      forceRefresh: Boolean(body?.forceRefresh),
      fetchTopCommentsCount: 3,
      maxPages: 2,
    });
    invalidateCreatorContextCache(db, creator.id);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      result,
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const orgBatchSyncHistoryMatch =
    /^\/api\/admin\/organizations\/([^/]+)\/members\/batch-sync-history$/.exec(pathname);
  if (req.method === 'POST' && orgBatchSyncHistoryMatch) {
    const orgId = orgBatchSyncHistoryMatch[1];
    if (!canAdminAccessOrg(currentAdmin, orgId)) {
      sendJson(res, 403, { error: '当前账号无权批量同步该机构成员历史笔记' });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const explicitIds = Array.isArray(body?.creatorIds)
      ? body.creatorIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const targetCreators = (db.creators || []).filter((c) => {
      if (!c || c.accountType === 'platform_ai') return false;
      if ((c.orgId || 'org-individual') !== orgId) return false;
      if (!(c.xhsAccountId || c.xhsDiagnosis?.xhsUserId)) return false;
      if (explicitIds.length > 0) return explicitIds.includes(c.id);
      if (c.orgAdmissionStatus === 'pending_approval' || c.orgAdmissionStatus === 'removed') return false;
      const st = c.notesSyncState?.status;
      if (st === 'syncing') return false;
      return st !== 'synced';
    });
    let syncedCount = 0;
    let cacheHits = 0;
    let pendingT1Count = 0;
    let failedCount = 0;
    const batchConcurrency = 2;
    for (let i = 0; i < targetCreators.length; i += batchConcurrency) {
      const slice = targetCreators.slice(i, i + batchConcurrency);
      const results = await Promise.all(
        slice.map(async (c) => {
          try {
            return await fetchCreatorHistory30Days({
              creator: c,
              db,
              integrationConfig: db.integrationConfig,
              llmConfig: null,
              forceRefresh: Boolean(body?.forceRefresh),
              fetchTopCommentsCount: 3,
              maxPages: 2,
            });
          } catch (err) {
            return { ok: false, error: err?.message || '同步失败' };
          }
        })
      );
      results.forEach((r, idx) => {
        if (r?.ok) {
          if (r.pendingT1) {
            pendingT1Count += 1;
          } else {
            syncedCount += 1;
            if (r.cacheHit) cacheHits += 1;
            invalidateCreatorContextCache(db, slice[idx].id);
          }
        } else {
          failedCount += 1;
        }
      });
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      syncedCount,
      cacheHits,
      pendingT1Count,
      failedCount,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const creatorTopicWeightsMatch = /^\/api\/admin\/creators\/([^/]+)\/topic-weights$/.exec(pathname);
  if (req.method === 'PATCH' && creatorTopicWeightsMatch) {
    if (!canOperateWorkspace(currentAdmin, db)) {
      sendJson(res, 403, { error: '当前账号无权调整选题参考权重' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === creatorTopicWeightsMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主' });
      return true;
    }
    const body = await readBody(req);
    creator.topicWeights = normalizeTopicWeights(body);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      topicWeights: creator.topicWeights,
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/xhs-cache/catalog') {
    if (!currentAdmin) {
      sendJson(res, 401, { error: '请先登录' });
      return true;
    }
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.searchParams.get('refresh') === '1') {
      reloadExternalXhsCache();
    }
    const catalog = getExternalCacheCatalog();
    sendJson(res, 200, {
      ok: true,
      justOneBatchEnabled: isJustOneBatchEnabled(db.integrationConfig),
      incrementalSyncMeta: db.xhsIncrementalSyncMeta || null,
      showmeDelta: getShowMeDeltaSummary(),
      ...catalog,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/xhs-cache/sync-diff') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const body = await readBody(req);
    const result = runIncrementalExternalCacheDiffSync(db, saveDb, {
      force: Boolean(body?.force),
    });
    sendJson(res, 200, {
      ok: true,
      ...result,
      incrementalSyncMeta: db.xhsIncrementalSyncMeta || null,
      showmeDelta: getShowMeDeltaSummary(),
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/justone-usage') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const extCatalog = getExternalCacheCatalog();
    sendJson(res, 200, {
      ok: true,
      todayStr: getTodayDateStr(),
      justOneBatchEnabled: isJustOneBatchEnabled(db.integrationConfig),
      externalCacheAccountCount: extCatalog.accounts.length,
      externalCacheKeywordCount: extCatalog.keywords.length,
      externalCacheLastSyncedAt: extCatalog.lastSyncedAt,
      incrementalSyncMeta: db.xhsIncrementalSyncMeta || null,
      showmeDelta: getShowMeDeltaSummary(),
      usage: db.justOneApiUsage || { daily: {}, recentLogs: [] },
      dailySyncMeta: db.xhsDailySyncMeta || { lastRunDateStr: '', lastRunAt: '', lastSummary: null },
      keywordCacheCount: Object.keys(db.xhsKeywordCache || {}).length,
      accountCacheCount: Object.keys(db.xhsAccountCache || {}).length,
    });
    return true;
  }

  // ============ Creator XHS Monitor Sync & Material Depletion Nudge (v2.4.0) ============
  const creatorSyncMonitorMatch = /^\/api\/admin\/creators\/([^/]+)\/sync-xhs-monitor$/.exec(pathname);
  if (req.method === 'POST' && creatorSyncMonitorMatch) {
    const creator = (db.creators || []).find((c) => c.id === creatorSyncMonitorMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权巡检该机构博主' });
      return true;
    }
    const body = await readBody(req);
    const allowMock =
      process.env.NODE_ENV === 'test' ||
      process.execArgv.includes('--test') ||
      process.argv.some((a) => String(a).includes('.test.'));
    const org = creator.orgId
      ? (db.organizations || []).find((o) => o.id === creator.orgId) || null
      : null;
    const result = await inspectCreatorXhsProfileAndPosts({
      creator,
      org,
      db,
      mockProfileData: allowMock ? body?.mockProfileData || null : null,
    });
    invalidateCreatorContextCache(db, creator.id);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      result,
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      xhsPosts: scoped.xhsPosts,
    });
    return true;
  }

  const creatorDepletionNudgeMatch = /^\/api\/admin\/creators\/([^/]+)\/nudge-depletion$/.exec(pathname);
  if (req.method === 'POST' && creatorDepletionNudgeMatch) {
    const creator = (db.creators || []).find((c) => c.id === creatorDepletionNudgeMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权提醒该机构博主' });
      return true;
    }
    const body = await readBody(req);
    const org = creator.orgId
      ? (db.organizations || []).find((o) => o.id === creator.orgId) || null
      : null;
    const nudge = await sendMaterialDepletionNudgeWecom({
      creator,
      org,
      db,
      force: body?.force !== false,
    });
    saveDb();
    sendJson(res, 200, {
      ok: true,
      nudge,
      creator: enrichCreatorForAdmin(creator, db),
    });
    return true;
  }

  const contractMatch = /^\/api\/admin\/organizations\/([^/]+)\/contract$/.exec(pathname);
  if (req.method === 'PATCH' && contractMatch) {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可修改机构合约配置')) return true;
    const org = db.organizations.find((o) => o.id === contractMatch[1]);
    if (!org) {
      sendJson(res, 404, { error: '机构不存在' });
      return true;
    }
    const body = await readBody(req);
    const patch = pickFields(body, CONTRACT_PATCH_FIELDS);
    const prevRevShare = org.contract.revShare;
    org.contract = { ...org.contract, ...patch };
    if (patch.revShare && typeof patch.revShare === 'object') {
      org.contract.revShare = {
        ...prevRevShare,
        ...pickFields(patch.revShare, ['creator', 'org', 'platform']),
      };
    }
    saveDb();
    sendJson(res, 200, { organizations: db.organizations });
    return true;
  }


  if (req.method === 'POST' && pathname === '/api/settings/integrations') {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可修改微信、小红书与语音识别配置')) return true;
    const body = await readBody(req);
    const prev = { ...createDefaultIntegrationConfig(), ...(db.integrationConfig || {}) };
    db.integrationConfig = {
      wxAppId: typeof body.wxAppId === 'string' ? body.wxAppId.trim() : prev.wxAppId,
      wxAppSecret:
        body.wxAppSecret && body.wxAppSecret !== '********'
          ? String(body.wxAppSecret).trim()
          : prev.wxAppSecret,
      asrEnabled: typeof body.asrEnabled === 'boolean' ? body.asrEnabled : prev.asrEnabled,
      asrBaseUrl:
        typeof body.asrBaseUrl === 'string' && body.asrBaseUrl.trim()
          ? body.asrBaseUrl.trim()
          : prev.asrBaseUrl,
      asrModel:
        typeof body.asrModel === 'string' && body.asrModel.trim()
          ? body.asrModel.trim()
          : prev.asrModel,
      asrApiKey:
        body.asrApiKey && body.asrApiKey !== '********'
          ? String(body.asrApiKey).trim()
          : prev.asrApiKey,
      vlmEnabled: typeof body.vlmEnabled === 'boolean' ? body.vlmEnabled : prev.vlmEnabled,
      vlmBaseUrl:
        typeof body.vlmBaseUrl === 'string' && body.vlmBaseUrl.trim()
          ? body.vlmBaseUrl.trim()
          : prev.vlmBaseUrl,
      vlmModel:
        typeof body.vlmModel === 'string' && body.vlmModel.trim()
          ? body.vlmModel.trim()
          : prev.vlmModel,
      vlmApiKey:
        body.vlmApiKey && body.vlmApiKey !== '********'
          ? String(body.vlmApiKey).trim()
          : prev.vlmApiKey,
      justOneApiBaseUrl:
        typeof body.justOneApiBaseUrl === 'string' && body.justOneApiBaseUrl.trim()
          ? body.justOneApiBaseUrl.trim()
          : prev.justOneApiBaseUrl,
      justOneApiToken:
        body.justOneApiToken && body.justOneApiToken !== '********'
          ? String(body.justOneApiToken).trim()
          : prev.justOneApiToken,
      justOneBatchEnabled:
        typeof body.justOneBatchEnabled === 'boolean'
          ? body.justOneBatchEnabled
          : Boolean(prev.justOneBatchEnabled),
      imageGenEnabled:
        typeof body.imageGenEnabled === 'boolean' ? body.imageGenEnabled : prev.imageGenEnabled,
      imageGenBaseUrl:
        typeof body.imageGenBaseUrl === 'string' && body.imageGenBaseUrl.trim()
          ? body.imageGenBaseUrl.trim()
          : prev.imageGenBaseUrl,
      imageGenModel:
        typeof body.imageGenModel === 'string' && body.imageGenModel.trim()
          ? body.imageGenModel.trim()
          : prev.imageGenModel,
      imageGenApiKey:
        body.imageGenApiKey && body.imageGenApiKey !== '********'
          ? String(body.imageGenApiKey).trim()
          : prev.imageGenApiKey,
    };
    saveDb();
    sendJson(res, 200, {
      integrationConfig: maskIntegrationConfig(db.integrationConfig),
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/settings/wecom-app') {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可修改企业微信通道与 Secret 配置')) return true;
    const body = await readBody(req);
    const prev = { ...createDefaultWecomAppConfig(), ...(db.wecomAppConfig || {}) };
    db.wecomAppConfig = {
      ...prev,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled,
      corpId: typeof body.corpId === 'string' ? body.corpId.trim() : prev.corpId,
      agentId: body.agentId !== undefined ? String(body.agentId).trim() : prev.agentId,
      secret:
        body.secret && body.secret !== '********' ? String(body.secret).trim() : prev.secret,
      contactsSecret:
        body.contactsSecret && body.contactsSecret !== '********'
          ? String(body.contactsSecret).trim()
          : prev.contactsSecret,
      creatorDeptId:
        body.creatorDeptId !== undefined && Number(body.creatorDeptId) > 0
          ? Number(body.creatorDeptId)
          : prev.creatorDeptId || 1,
      token: typeof body.token === 'string' ? body.token.trim() : prev.token,
      encodingAESKey:
        typeof body.encodingAESKey === 'string'
          ? body.encodingAESKey.trim()
          : prev.encodingAESKey,
      dailyPushTime:
        typeof body.dailyPushTime === 'string' && body.dailyPushTime.trim()
          ? body.dailyPushTime.trim()
          : prev.dailyPushTime,
      pluginQrUrl: typeof body.pluginQrUrl === 'string' ? body.pluginQrUrl.trim() : prev.pluginQrUrl,
      contactQrUrl:
        typeof body.contactQrUrl === 'string' ? body.contactQrUrl.trim() : prev.contactQrUrl,
      showMpBindCard:
        typeof body.showMpBindCard === 'boolean' ? body.showMpBindCard : prev.showMpBindCard !== false,
      mpBindTitle: typeof body.mpBindTitle === 'string' ? body.mpBindTitle.trim() : prev.mpBindTitle,
      mpBindDesc: typeof body.mpBindDesc === 'string' ? body.mpBindDesc.trim() : prev.mpBindDesc,
      mpBindButtonText:
        typeof body.mpBindButtonText === 'string'
          ? body.mpBindButtonText.trim()
          : prev.mpBindButtonText,
    };
    saveDb();
    sendJson(res, 200, { wecomAppConfig: maskWecomAppConfig(db.wecomAppConfig) });
    return true;
  }

  // ============ Onboarding Diagnosis, Reverse Account Plan & Org Matrix APIs (v2.0.0) ============
  const orgInviteTokenMatch = /^\/api\/admin\/organizations\/([^/]+)\/invite-token$/.exec(pathname);
  if (req.method === 'PATCH' && orgInviteTokenMatch) {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可修改或重置机构码')) return true;
    const org = (db.organizations || []).find((o) => o.id === orgInviteTokenMatch[1]);
    if (!org) {
      sendJson(res, 404, { error: '未找到该合作机构' });
      return true;
    }
    const body = await readBody(req);
    let nextToken = String(body.inviteToken || '').trim();
    if (!nextToken || body.regenerate) {
      nextToken = generateAsciiInviteToken(org.orgName, db.organizations);
    }
    const dup = (db.organizations || []).some(
      (o) => o.id !== org.id && String(o.inviteToken || '').toLowerCase() === nextToken.toLowerCase()
    );
    if (dup) {
      sendJson(res, 409, { error: `机构码「${nextToken}」已被其他机构占用，请换一个` });
      return true;
    }
    org.inviteToken = nextToken;
    saveDb();
    sendJson(res, 200, { ok: true, org, organizations: db.organizations });
    return true;
  }


  const diagnoseXhsMatch = /^\/api\/admin\/creators\/([^/]+)\/diagnose-xhs$/.exec(pathname);
  if (req.method === 'POST' && diagnoseXhsMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = (db.creators || []).find((c) => c.id === diagnoseXhsMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权诊断该机构博主' });
      return true;
    }
    const body = await readBody(req);
    const rawInput = cleanXhsAccountInput(body.xhsAccountInput || creator.xhsAccountId || '');
    if (rawInput) {
      creator.xhsAccountId = rawInput;
      creator.hasXhsAccount = true;
    }
    let diagnosis;
    if (body.manualBio || body.manualNotesText) {
      diagnosis = await diagnoseManualXhsInput({
        rawInput,
        manualBio: body.manualBio || '',
        manualNotesText: body.manualNotesText || '',
        creator,
        llmConfig: db.llmConfig,
      });
    } else {
      diagnosis = await fetchAndDiagnoseXhsAccount({
        rawInput,
        creator,
        db,
        integrationConfig: db.integrationConfig,
        llmConfig: db.llmConfig,
        forceRefresh: Boolean(body.forceRefresh),
      });
    }
    creator.xhsDiagnosis = diagnosis;
    if (diagnosis?.profileSnapshot?.nickname) {
      creator.xhsHandle = `@${diagnosis.profileSnapshot.nickname}`;
    }
    if (diagnosis?.profileSnapshot?.redId) {
      creator.xhsAccountId = diagnosis.profileSnapshot.redId;
    }
    if (diagnosis?.profileSnapshot?.followersText) {
      const parsedNum = Number(
        String(diagnosis.profileSnapshot.followersText).replace(/[^\d]/g, '')
      );
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        creator.xhsFollowers = parsedNum;
      }
    }
    if (creator.onboardingStatus !== 'active') {
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      const siblings = (db.creators || []).filter(
        (c) => c.id !== creator.id && c.orgId === creator.orgId && c.accountType !== 'platform_ai'
      );
      // Pure engineering mode: skip AI account plan regeneration
    }
    invalidateCreatorContextCache(db, creator.id);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    const isPendingT1 = diagnosis?.status === 'pending_t1';
    const fallbackMode = Boolean(
      isPendingT1 ||
        diagnosis?.status === 'pending_token' ||
        diagnosis?.usedLlm === false ||
        (!isJustOneBatchEnabled(db.integrationConfig) && diagnosis?.status !== 'completed')
    );
    const fallbackReason = isPendingT1
      ? '今日刚加进来的博主将在明天（T+1）同步主页与历史笔记数据'
      : fallbackMode
        ? !String(db.integrationConfig?.justOneApiToken || '').trim()
          ? '尚未配置外部小红书抓取凭证（JustOneAPI Token），当前仅展示基础占位信息'
          : '当前未启用外部大模型，诊断结果由规则模板兜底生成'
        : '';
    sendJson(res, 200, {
      ok: true,
      diagnosis,
      fallbackMode,
      fallbackReason,
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }


  const patchPlanMatch = /^\/api\/admin\/creators\/([^/]+)\/account-plan$/.exec(pathname);
  if (req.method === 'PATCH' && patchPlanMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = (db.creators || []).find((c) => c.id === patchPlanMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主' });
      return true;
    }
    const body = await readBody(req);
    const nowLabel = getBeijingNow().label;
    const prev = creator.accountPlan || {
      planVersion: 1,
      mode: creator.hasXhsAccount ? 'existing_account' : 'new_account',
      status: 'draft',
      generatedAt: nowLabel,
    };
    const baselineSnapshot =
      prev.aiOriginalSnapshot && typeof prev.aiOriginalSnapshot === 'object'
        ? prev.aiOriginalSnapshot
        : extractAccountPlanSnapshot(prev);
    const mergedStarterKit =
      body.starterKit && typeof body.starterKit === 'object'
        ? {
            ...(prev.starterKit || {}),
            ...(Array.isArray(body.starterKit.suggestedNicknames)
              ? {
                  suggestedNicknames: body.starterKit.suggestedNicknames
                    .map((s) => String(s ?? '').trim())
                    .filter(Boolean)
                    .slice(0, 3),
                }
              : {}),
            ...(typeof body.starterKit.avatarDirection === 'string'
              ? { avatarDirection: body.starterKit.avatarDirection.trim() }
              : {}),
            ...(Array.isArray(body.starterKit.bioLines)
              ? {
                  bioLines: body.starterKit.bioLines
                    .map((s) => String(s ?? '').trim())
                    .filter(Boolean)
                    .slice(0, 4),
                }
              : {}),
          }
        : undefined;
    const nextPlan = {
      ...prev,
      ...(typeof body.currentDiagnosisSummary === 'string'
        ? { currentDiagnosisSummary: body.currentDiagnosisSummary.trim() }
        : {}),
      ...(typeof body.positioningTitle === 'string'
        ? { positioningTitle: body.positioningTitle.trim() }
        : {}),
      ...(typeof body.matrixRole === 'string' ? { matrixRole: body.matrixRole.trim() } : {}),
      ...(typeof body.whatWeBuild === 'string' ? { whatWeBuild: body.whatWeBuild.trim() } : {}),
      ...(typeof body.visualFormat === 'string' ? { visualFormat: body.visualFormat.trim() } : {}),
      ...(typeof body.whyThisDirection === 'string'
        ? { whyThisDirection: body.whyThisDirection.trim() }
        : {}),
      ...(Array.isArray(body.contentPillars) ? { contentPillars: body.contentPillars } : {}),
      ...(body.growthAndIncomeHope && typeof body.growthAndIncomeHope === 'object'
        ? {
            growthAndIncomeHope: {
              ...(prev.growthAndIncomeHope || {}),
              ...(typeof body.growthAndIncomeHope.day30Target === 'string'
                ? { day30Target: body.growthAndIncomeHope.day30Target.trim() }
                : {}),
              ...(typeof body.growthAndIncomeHope.day90Target === 'string'
                ? { day90Target: body.growthAndIncomeHope.day90Target.trim() }
                : {}),
              ...(typeof body.growthAndIncomeHope.monthlyIncomeRange === 'string'
                ? { monthlyIncomeRange: body.growthAndIncomeHope.monthlyIncomeRange.trim() }
                : {}),
              ...(typeof body.growthAndIncomeHope.incomeBreakdown === 'string'
                ? { incomeBreakdown: body.growthAndIncomeHope.incomeBreakdown.trim() }
                : {}),
            },
          }
        : {}),
      ...(body.orgBrandCard && typeof body.orgBrandCard === 'object'
        ? {
            orgBrandCard: {
              ...(prev.orgBrandCard || {}),
              ...(typeof body.orgBrandCard.honorTitle === 'string'
                ? { honorTitle: body.orgBrandCard.honorTitle.trim() }
                : {}),
              ...(typeof body.orgBrandCard.roleBadge === 'string'
                ? { roleBadge: body.orgBrandCard.roleBadge.trim() }
                : {}),
              ...(typeof body.orgBrandCard.incentiveRule === 'string'
                ? { incentiveRule: body.orgBrandCard.incentiveRule.trim() }
                : {}),
            },
          }
        : {}),
      ...(body.collaborationPact && typeof body.collaborationPact === 'object'
        ? { collaborationPact: body.collaborationPact }
        : {}),
      ...(body.oldAccountSection !== undefined ? { oldAccountSection: body.oldAccountSection } : {}),
      ...(mergedStarterKit
        ? {
            starterKit: mergedStarterKit,
            ...(Array.isArray(mergedStarterKit.suggestedNicknames) &&
            mergedStarterKit.suggestedNicknames.length > 0
              ? { expectedNickname: mergedStarterKit.suggestedNicknames[0] }
              : {}),
            ...(Array.isArray(mergedStarterKit.bioLines)
              ? { expectedBio: mergedStarterKit.bioLines.join('\n') }
              : {}),
          }
        : {}),
      ...(Array.isArray(body.dailyCollaborationGuide)
        ? { dailyCollaborationGuide: body.dailyCollaborationGuide }
        : {}),
      updatedBy: currentAdmin?.displayName || currentAdmin?.username || '运营专家',
      updatedAt: nowLabel,
    };
    const editorName = currentAdmin?.displayName || currentAdmin?.username || '运营专家';
    const newRevisions = computeAccountPlanRevisions({
      prevPlan: prev,
      nextPlan,
      aiOriginalSnapshot: baselineSnapshot,
      editedBy: editorName,
      editedAt: nowLabel,
      planVersion: Number(nextPlan.planVersion || 1),
    });
    nextPlan.aiOriginalSnapshot = baselineSnapshot;
    nextPlan.planRevisions = [
      ...(Array.isArray(prev.planRevisions) ? prev.planRevisions : []),
      ...newRevisions,
    ].slice(-100);
    if (newRevisions.length > 0) {
      if (!Array.isArray(db.planRevisionLogs)) db.planRevisionLogs = [];
      const onboardingMode =
        creator.onboardingProfile?.mode ||
        (creator.onboardingProfile?.bloggerGoals ? 'mcn_blogger_goals' : 'standard');
      for (const rev of newRevisions) {
        db.planRevisionLogs.push({
          ...rev,
          creatorId: creator.id,
          creatorName: creator.name,
          orgId: creator.orgId || 'org-individual',
          orgName: creator.orgName || '',
          onboardingMode,
        });
      }
      db.planRevisionLogs = db.planRevisionLogs.slice(-2000);
    }

    let wecomNotify = null;
    const activateDirectly =
      body.activateDirectly === true ||
      (body.dispatchToCreator === true && creator.entryType === 'org' && body.activateDirectly !== false);
    if (body.dispatchToCreator === true || activateDirectly) {
      if (creator.orgAdmissionStatus === 'pending_approval') {
        creator.orgAdmissionStatus = 'approved';
        pushCreatorInboxNotification(creator, {
          type: 'admission_approved',
          title: `已通过「${creator.orgName || '机构'}」入驻确认`,
          content: '你的专属账号定位与每日任务已开启，前往「今日任务」即可开始。',
          actionTarget: 'today',
          actionLabel: '去做今日任务',
          autoPopup: false,
          createdBy: editorName,
        });
      }
      const org = creator.orgId
        ? db.organizations.find((o) => o.id === creator.orgId) || null
        : null;
      if (activateDirectly) {
        nextPlan.status = 'confirmed';
        nextPlan.sentAt = nextPlan.sentAt || nowLabel;
        nextPlan.activatedByAdmin = editorName;
        nextPlan.activatedAt = nowLabel;
        creator.accountPlan = nextPlan;
        creator.onboardingStatus = 'active';
        creator.blueprintUnlocked = true;
        if (nextPlan.positioningTitle) {
          creator.niche = nextPlan.positioningTitle;
        }
        if (nextPlan.whatWeBuild) {
          creator.personaNotes = nextPlan.whatWeBuild;
        }
        await ensureCreatorDailyData(creator, org, db);
      } else {
        nextPlan.status = 'sent';
        nextPlan.sentAt = nowLabel;
        creator.accountPlan = nextPlan;
        if (creator.onboardingStatus !== 'active') {
          creator.onboardingStatus = 'plan_sent';
        }
      }
      wecomNotify = await notifyCreatorPlanReadyWecom({ creator, org, db });
      nextPlan.wecomNotify = wecomNotify;
    } else {
      creator.accountPlan = nextPlan;
    }
    let inboxNotification = null;
    if (body.notifyCreatorPopup === true) {
      const changedLabels = newRevisions.map((r) => r.fieldLabel).filter(Boolean).slice(0, 4);
      const defaultMsg =
        changedLabels.length > 0
          ? `专属运营已更新你的「${changedLabels.join('、')}」，请打开账号规划核对并按最新建议调整主页人设或简介。`
          : '专属运营已为你更新账号定位与人设建议，请前往「我的 → 账号规划」查看并按建议调整。';
      inboxNotification = pushCreatorInboxNotification(creator, {
        type: 'account_plan_update',
        title: String(body.notifyTitle || '专属运营为你更新了人设与定位建议').trim(),
        content: String(body.notifyMessage || defaultMsg).trim(),
        actionTarget: 'plan',
        actionLabel: '去查看并按建议修改',
        autoPopup: true,
        createdBy: editorName,
      });
    }
    invalidateCreatorContextCache(db, creator.id);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      activatedDirectly: Boolean(activateDirectly),
      wecomNotify,
      inboxNotification,
      addedRevisionsCount: newRevisions.length,
      addedRevisions: newRevisions,
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/plan-revisions') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const creatorId = String(reqUrl.searchParams.get('creatorId') || '').trim();
    const orgId = String(reqUrl.searchParams.get('orgId') || '').trim();
    const rawLimit = Number(reqUrl.searchParams.get('limit') || 100);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 500) : 100;
    const logs = Array.isArray(db.planRevisionLogs) ? db.planRevisionLogs : [];
    const filtered = logs.filter((item) => {
      if (!item) return false;
      const itemOrgId = item.orgId || 'org-individual';
      if (!canAdminAccessOrg(currentAdmin, itemOrgId)) return false;
      if (creatorId && item.creatorId !== creatorId) return false;
      if (orgId && itemOrgId !== orgId) return false;
      return true;
    });
    const ordered = filtered.slice().reverse().slice(0, limit);
    sendJson(res, 200, {
      ok: true,
      total: filtered.length,
      items: ordered,
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/task-revisions') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const creatorId = String(reqUrl.searchParams.get('creatorId') || '').trim();
    const orgId = String(reqUrl.searchParams.get('orgId') || '').trim();
    const topicId = String(reqUrl.searchParams.get('topicId') || '').trim();
    const rawLimit = Number(reqUrl.searchParams.get('limit') || 100);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 1), 500) : 100;
    const logs = Array.isArray(db.taskRevisionLogs) ? db.taskRevisionLogs : [];
    const filtered = logs.filter((item) => {
      if (!item) return false;
      const itemOrgId = item.orgId || 'org-individual';
      if (!canAdminAccessOrg(currentAdmin, itemOrgId)) return false;
      if (creatorId && item.creatorId !== creatorId) return false;
      if (orgId && itemOrgId !== orgId) return false;
      if (topicId && item.topicId !== topicId) return false;
      return true;
    });
    const ordered = filtered.slice().reverse().slice(0, limit);
    sendJson(res, 200, {
      ok: true,
      total: filtered.length,
      items: ordered,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/wecom-app/rename-agent') {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可修改企微应用展示名称')) return true;
    const body = await readBody(req);
    const result = await updateWecomAgentProfile(db.wecomAppConfig, {
      name: String(body.name || '专属内容官').trim(),
      description: String(body.description || '每天为你推送定制小红书笔记与起号规划').trim(),
    });
    sendJson(res, result.ok ? 200 : 400, result);
    return true;
  }

  // ============ Beta Creators, Upload & 3-Gate Ops APIs ============
  if (req.method === 'POST' && pathname === '/api/admin/creators') {
    const body = await readBody(req);
    const name = String(body.name || '').trim();
    if (!name) {
      sendJson(res, 400, { error: '请填写内测博主姓名或昵称' });
      return true;
    }

    const niche = String(body.niche || '日常护肤 / 真实实测').trim();
    const personaNotes = String(body.personaNotes || '').trim();
    const rawHandle = String(body.xhsHandle || '').trim();
    const xhsHandle = rawHandle
      ? rawHandle.startsWith('@')
        ? rawHandle
        : `@${rawHandle}`
      : `@${name}的日常记录`;
    const xhsAccountId = cleanXhsAccountInput(body.xhsAccountId || '');
    const contactInfo = String(body.contactInfo || '').trim();
    const wecomUserId = String(body.wecomUserId || '').trim() || undefined;
    const org = body.orgId ? db.organizations.find((o) => o.id === body.orgId) || null : null;
    const isOrgMember = Boolean(org);
    if (!canAdminAccessOrg(currentAdmin, org?.id || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权在该机构下建档博主' });
      return true;
    }
    if (isOrgManager(currentAdmin) || body.isWhitelist === true) {
      if (!/^1[3-9]\d{9}$/.test(contactInfo)) {
        sendJson(res, 400, { error: '请输入正确的 11 位中国大陆手机号' });
        return true;
      }
    }
    if (org && Number(org.contract?.seatLimit || 0) > 0) {
      const seatLimit = Number(org.contract.seatLimit);
      const activeSeatCount = (db.creators || []).filter(
        (c) =>
          c.orgId === org.id &&
          c.accountType !== 'platform_ai' &&
          c.orgAdmissionStatus !== 'rejected'
      ).length;
      if (activeSeatCount >= seatLimit) {
        sendJson(res, 400, {
          error: `已达到当前套餐 ${seatLimit} 个席位上限，请联系平台升级席位`,
        });
        return true;
      }
    }
    if (contactInfo && org) {
      const dupPhone = (db.creators || []).some(
        (c) =>
          c.orgId === org.id &&
          c.accountType !== 'platform_ai' &&
          c.orgAdmissionStatus !== 'rejected' &&
          String(c.contactInfo || '').trim() === contactInfo
      );
      if (dupPhone) {
        sendJson(res, 400, { error: `该手机号「${contactInfo}」已在机构名册中，无需重复录入` });
        return true;
      }
    }
    const defaultReviewMode = body.defaultReviewMode === 'ai_auto' ? 'ai_auto' : 'manual';
    const autoReleaseXhsPost = Boolean(body.autoReleaseXhsPost);

    let loginAccount = String(body.loginAccount || '').trim().toLowerCase();
    if (!loginAccount) {
      const cleanContact = contactInfo.replace(/\s+/g, '').toLowerCase();
      loginAccount = cleanContact || `blogger${String(Date.now()).slice(-4)}`;
    }
    const dupAccount = (db.creators || []).some(
      (c) => String(c.loginAccount || '').trim().toLowerCase() === loginAccount
    );
    if (dupAccount) {
      sendJson(res, 400, {
        error: isOrgManager(currentAdmin) || body.isWhitelist === true
          ? `该手机号/成员「${contactInfo || loginAccount}」已在名册中，无需重复录入`
          : `登录账号「${loginAccount}」已被占用，请更换`,
      });
      return true;
    }
    const loginPassword = String(body.loginPassword || '').trim() || '123456';
    if (loginPassword.length < 4) {
      sendJson(res, 400, { error: '博主登录密码至少 4 位' });
      return true;
    }

    const nowLabel = getBeijingNow().label;
    const isPendingWhitelist =
      isOrgManager(currentAdmin) ||
      body.pendingPlan === true ||
      body.onboardingStatus === 'pending_plan';
    const initBenchmarkBlogger =
      typeof body.defaultBenchmarkBlogger === 'string' && body.defaultBenchmarkBlogger.trim()
        ? sliceChars(body.defaultBenchmarkBlogger.trim(), 0, 40)
        : undefined;
    const initBenchmarkStyle =
      typeof body.defaultBenchmarkStyle === 'string' && body.defaultBenchmarkStyle.trim()
        ? sliceChars(body.defaultBenchmarkStyle.trim(), 0, 160)
        : undefined;
    const initKeywords =
      body.defaultKeywords !== undefined ? normalizeKeywordsList(body.defaultKeywords) : undefined;
    const initGeneCardId =
      typeof body.geneCardId === 'string' && getGeneCardById(body.geneCardId.trim())
        ? body.geneCardId.trim()
        : undefined;
    const rawPrefTpl =
      typeof body.preferredCoverTemplate === 'string' ? body.preferredCoverTemplate.trim() : '';
    const initPreferredCoverTemplate =
      rawPrefTpl === 'raw_only' || isValidCardTemplateId(rawPrefTpl) ? rawPrefTpl : '';
    ensureTrackGroupsInDb(db);
    let initTrackId = typeof body.trackId === 'string' ? body.trackId.trim() : '';
    if (initTrackId && !(db.trackGroups || []).some((t) => t.trackId === initTrackId)) {
      sendJson(res, 400, { error: `未知赛道分组 trackId: ${initTrackId}` });
      return true;
    }
    let initAccountTier =
      typeof body.accountTier === 'string' ? body.accountTier.trim() : 'L1_REAL_OLD_ACCOUNT';
    if (!ACCOUNT_TIER_TYPES.includes(initAccountTier)) {
      sendJson(res, 400, { error: 'accountTier 仅支持 L1_REAL_OLD_ACCOUNT 或 L2_TEST_POOL' });
      return true;
    }
    let initUniqueKeywords;
    if (body.accountUniqueKeywords !== undefined) {
      initUniqueKeywords = normalizeKeywordsExactList(body.accountUniqueKeywords, 10);
      if (initUniqueKeywords.length > 3) {
        sendJson(res, 400, { error: '博主专属卡位关键词最多 3 个' });
        return true;
      }
    }
    let initLockedSkins;
    if (body.lockedSkins !== undefined) {
      const skinRes = normalizeLockedSkinsList(body.lockedSkins);
      if (skinRes.error) {
        sendJson(res, 400, { error: skinRes.error });
        return true;
      }
      initLockedSkins = skinRes.skins;
    }

    const newCreator = {
      id: makeId('c-beta'),
      name,
      avatarText: sliceChars(name, 0, 1),
      avatarBg: isOrgMember ? 'from-rose-500 to-orange-400' : 'from-amber-500 to-rose-500',
      roleTitle: `${niche} · ${isOrgMember ? '机构内测博主' : '独立内测博主'}`,
      accountType: isOrgMember ? 'org_member' : 'individual',
      entryType: isOrgMember ? 'org' : 'individual',
      orgAdmissionStatus: 'approved',
      onboardingStatus: isPendingWhitelist ? 'pending_plan' : 'active',
      ...(initTrackId ? { trackId: initTrackId } : {}),
      ...(typeof body.operatorId === 'string' && body.operatorId.trim()
        ? { operatorId: body.operatorId.trim() }
        : {}),
      accountTier: initAccountTier,
      ...(initUniqueKeywords ? { accountUniqueKeywords: initUniqueKeywords } : {}),
      ...(initLockedSkins ? { lockedSkins: initLockedSkins } : {}),
      ...(Array.isArray(body.hardBoundaries)
        ? {
            hardBoundaries: body.hardBoundaries
              .map((x) => String(x || '').trim())
              .filter(Boolean),
          }
        : {}),
      ...(typeof body.monthlyReviewDue === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.monthlyReviewDue.trim())
        ? { monthlyReviewDue: body.monthlyReviewDue.trim() }
        : {}),
      ...(isPendingWhitelist ? { blueprintUnlocked: isOrgMember } : {}),
      ...(initBenchmarkBlogger ? { defaultBenchmarkBlogger: initBenchmarkBlogger } : {}),
      ...(initBenchmarkStyle ? { defaultBenchmarkStyle: initBenchmarkStyle } : {}),
      ...(initKeywords && initKeywords.length > 0 ? { defaultKeywords: initKeywords } : {}),
      ...(initGeneCardId ? { geneCardId: initGeneCardId } : {}),
      ...(initPreferredCoverTemplate ? { preferredCoverTemplate: initPreferredCoverTemplate } : {}),
      ownershipType: isOrgMember ? org.contract.defaultOwnership : 'individual_owned',
      orgId: isOrgMember ? org.id : undefined,
      orgName: isOrgMember ? org.orgName : undefined,
      agentName: `${name}的个人智能助理`,
      agentSlogan: `围绕「${niche}」每日 3 分钟素材收集与一键发布`,
      understandingScore: 45,
      xhsHandle,
      xhsAccountId,
      contactInfo,
      wecomUserId,
      loginAccount,
      loginPassword,
      loginPasswordHash: hashPassword(loginPassword),
      niche,
      personaNotes,
      defaultReviewMode,
      _manualColdStartV9: true,
      autoReleaseXhsPost,
      opsFeedbackNotes: [],
      profileCompleted: Boolean(xhsAccountId && contactInfo),
      xhsFollowers: Math.max(0, Number(body.xhsFollowers || 0)),
      xhsBoundQr: false,
      publishStrategy: 'mvp_assist',
      inviteCode: `${sliceChars(name, 0, 2).toUpperCase()}${String(Date.now()).slice(-4)}`,
      invitedCount: 0,
      tokenBalance: 0,
      dailyFreeClaimedDate: '',
      orgTokenQuota: 0,
      orgTokenUsed: 0,
      tokenLedger: [],
      revenueBreakdown: { orgCommission: 0, externalAdsNet: 0, totalMonthly: 0 },
      taskExecution: { weeklyAssigned: 5, weeklyCompleted: 0, lastActive: '待微信扫码绑定' },
      weeklyWorkLogs: [
        {
          id: makeId('wl'),
          time: nowLabel,
          type: 'generate',
          summary: `运营后台建档内测博主（赛道：${niche}）`,
          impact: '待绑定微信开启内测',
        },
      ],
      publicPitch: {
        monthlyIncomeText: '内测成长中',
        whatAgentDoes: `围绕「${niche}」每日派发任务与成稿。`,
        whatHumanDoes: '每天 3 分钟随手拍图与口语分享。',
        dailyMinutes: '每天约 3 分钟',
        ownerBio: personaNotes || `专注 ${niche} 的真实日常分享者`,
      },
      memories: [
        {
          id: makeId('mem'),
          category: '人设标签',
          content: `赛道：${niche}${personaNotes ? `；人设备注：${personaNotes}` : ''}`,
          source: '运营建档',
          learnedAt: nowLabel,
        },
      ],
    };

    ensureCreatorBindPin(newCreator, db.creators);
    normalizeCreatorStage0Fields(newCreator, db.trackGroups);
    db.creators.push(newCreator);
    if (wecomUserId) {
      db.wecomBindings = db.wecomBindings || {};
      db.wecomBindings[wecomUserId] = newCreator.id;
    }
    if (!isPendingWhitelist) {
      await ensureCreatorDailyData(newCreator, org, db);
    }
    saveDb();

    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      creator: enrichCreatorForAdmin(newCreator, db),
      initialPassword: loginPassword,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      microTasks: scoped.microTasks,
      xhsPosts: scoped.xhsPosts,
    });
    return true;
  }

  const adminCreatorPatchMatch = /^\/api\/admin\/creators\/([^/]+)$/.exec(pathname);
  if (req.method === 'DELETE' && adminCreatorPatchMatch) {
    if (!requireSuperAdmin(currentAdmin, res, '仅主管理员可移除博主档案')) return true;
    const targetId = adminCreatorPatchMatch[1];
    const targetCreator = (db.creators || []).find((c) => c.id === targetId);
    if (!targetCreator) {
      sendJson(res, 404, { error: '未找到该博主档案' });
      return true;
    }
    db.creators = (db.creators || []).filter((c) => c.id !== targetId);
    db.microTasks = (db.microTasks || []).filter((t) => t.creatorId !== targetId);
    db.xhsPosts = (db.xhsPosts || []).filter((p) => p.creatorId !== targetId);
    db.tasks = (db.tasks || []).filter((t) => t.creatorId !== targetId);
    db.creatorTopicPitches = (db.creatorTopicPitches || []).filter((p) => p.creatorId !== targetId);
    removeCreatorFromAllMpBindings(db, targetId);
    if (db.wecomBindings) {
      for (const [k, cid] of Object.entries(db.wecomBindings)) {
        if (cid === targetId) delete db.wecomBindings[k];
      }
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      deletedId: targetId,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      microTasks: scoped.microTasks,
      xhsPosts: scoped.xhsPosts,
    });
    return true;
  }

  if (req.method === 'PATCH' && adminCreatorPatchMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = db.creators.find((c) => c.id === adminCreatorPatchMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主档案' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权修改该机构博主档案' });
      return true;
    }
    const body = await readBody(req);

    if (typeof body.name === 'string' && body.name.trim()) {
      creator.name = body.name.trim();
      creator.avatarText = sliceChars(creator.name, 0, 1);
    }
    if (typeof body.xhsHandle === 'string' && body.xhsHandle.trim()) {
      const h = body.xhsHandle.trim();
      creator.xhsHandle = h.startsWith('@') ? h : `@${h}`;
    }
    if (typeof body.xhsAccountId === 'string') {
      creator.xhsAccountId = cleanXhsAccountInput(body.xhsAccountId);
    }
    if (typeof body.contactInfo === 'string') creator.contactInfo = body.contactInfo.trim();
    if (typeof body.wecomUserId === 'string') {
      const prevWecom = creator.wecomUserId;
      const nextWecom = body.wecomUserId.trim();
      db.wecomBindings = db.wecomBindings || {};
      if (prevWecom && db.wecomBindings[prevWecom] === creator.id) {
        delete db.wecomBindings[prevWecom];
      }
      creator.wecomUserId = nextWecom || undefined;
      if (nextWecom) {
        db.wecomBindings[nextWecom] = creator.id;
      }
    }
    if (typeof body.wechatFriendAdded === 'boolean') {
      creator.wechatFriendAdded = body.wechatFriendAdded;
      creator.wechatFriendAddedAt = body.wechatFriendAdded ? getBeijingNow().label : '';
      const boundOpenId = getRealBoundOpenIdForCreator(db, creator.id);
      if (boundOpenId) {
        syncOpenIdWechatBinding(db, boundOpenId, {
          wechatFriendAdded: body.wechatFriendAdded,
          wechatFriendAddedAt: creator.wechatFriendAddedAt,
        });
      }
    }
    if (typeof body.loginAccount === 'string' && body.loginAccount.trim()) {
      const nextAcc = body.loginAccount.trim().toLowerCase();
      const taken = (db.creators || []).some(
        (c) => c.id !== creator.id && String(c.loginAccount || '').trim().toLowerCase() === nextAcc
      );
      if (taken) {
        sendJson(res, 400, { error: `登录账号「${nextAcc}」已被其他博主使用` });
        return true;
      }
      creator.loginAccount = nextAcc;
    }
    if (typeof body.loginPassword === 'string' && body.loginPassword.trim()) {
      const nextPwd = body.loginPassword.trim();
      if (nextPwd.length < 4) {
        sendJson(res, 400, { error: '博主登录密码至少 4 位' });
        return true;
      }
      creator.loginPassword = nextPwd;
      creator.loginPasswordHash = hashPassword(nextPwd);
    }
    if (typeof body.niche === 'string' && body.niche.trim()) {
      const nextNiche = body.niche.trim();
      const orgMembershipChanging =
        typeof body.orgId === 'string' && Boolean(body.orgId) !== Boolean(creator.orgId);
      const existingSuffixMatch = String(creator.roleTitle || '').split('·');
      const existingSuffix =
        existingSuffixMatch.length > 1
          ? existingSuffixMatch.slice(1).join('·').trim()
          : '';
      creator.niche = nextNiche;
      const keepSuffix = !orgMembershipChanging && existingSuffix;
      creator.roleTitle = `${nextNiche} · ${
        keepSuffix ? existingSuffix : creator.orgId ? '机构内测博主' : '独立内测博主'
      }`;
    }
    if (typeof body.personaNotes === 'string') creator.personaNotes = body.personaNotes.trim();
    if (typeof body.defaultBenchmarkBlogger === 'string') {
      creator.defaultBenchmarkBlogger = sliceChars(body.defaultBenchmarkBlogger.trim(), 0, 40) || undefined;
    }
    if (typeof body.defaultBenchmarkStyle === 'string') {
      creator.defaultBenchmarkStyle = sliceChars(body.defaultBenchmarkStyle.trim(), 0, 160) || undefined;
    }
    if (body.defaultKeywords !== undefined) {
      creator.defaultKeywords = normalizeKeywordsList(body.defaultKeywords);
    }
    if (typeof body.geneCardId === 'string') {
      const gid = body.geneCardId.trim();
      creator.geneCardId = gid && getGeneCardById(gid) ? gid : undefined;
    }
    if (typeof body.preferredCoverTemplate === 'string') {
      const tplPref = body.preferredCoverTemplate.trim();
      creator.preferredCoverTemplate =
        tplPref === 'raw_only' || isValidCardTemplateId(tplPref) ? tplPref : undefined;
    }
    if (typeof body.autoReleaseXhsPost === 'boolean') {
      creator.autoReleaseXhsPost = body.autoReleaseXhsPost;
    }
    ensureTrackGroupsInDb(db);
    if (typeof body.trackId === 'string' && body.trackId.trim()) {
      const nextTrackId = body.trackId.trim();
      if (!(db.trackGroups || []).some((t) => t.trackId === nextTrackId)) {
        sendJson(res, 400, { error: `未知赛道分组 trackId: ${nextTrackId}` });
        return true;
      }
      creator.trackId = nextTrackId;
    }
    if (typeof body.operatorId === 'string') {
      creator.operatorId = body.operatorId.trim() || 'op_manmanzi';
    }
    if (body.accountTier !== undefined) {
      const tier = String(body.accountTier || '').trim();
      if (!ACCOUNT_TIER_TYPES.includes(tier)) {
        sendJson(res, 400, { error: 'accountTier 仅支持 L1_REAL_OLD_ACCOUNT 或 L2_TEST_POOL' });
        return true;
      }
      creator.accountTier = tier;
    }
    if (body.accountUniqueKeywords !== undefined) {
      const rawUnique = Array.isArray(body.accountUniqueKeywords)
        ? body.accountUniqueKeywords
        : String(body.accountUniqueKeywords || '').split(/[,，、\n]+/);
      const uniqueList = normalizeKeywordsExactList(rawUnique, 10);
      if (uniqueList.length > 3) {
        sendJson(res, 400, {
          error: `博主专属卡位关键词最多配置 3 个（当前 ${uniqueList.length} 个，可留空）`,
        });
        return true;
      }
      creator.accountUniqueKeywords = uniqueList;
    }
    if (body.lockedSkins !== undefined) {
      const skinRes = normalizeLockedSkinsList(body.lockedSkins);
      if (skinRes.error) {
        sendJson(res, 400, { error: skinRes.error });
        return true;
      }
      creator.lockedSkins = skinRes.skins;
    }
    if (body.hardBoundaries !== undefined) {
      const rawBounds = Array.isArray(body.hardBoundaries)
        ? body.hardBoundaries
        : String(body.hardBoundaries || '').split(/[,，、\n]+/);
      creator.hardBoundaries = [
        ...new Set(rawBounds.map((x) => String(x || '').trim()).filter(Boolean)),
      ].slice(0, 20);
    }
    if (typeof body.monthlyReviewDue === 'string' && body.monthlyReviewDue.trim()) {
      const mrd = body.monthlyReviewDue.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(mrd)) {
        sendJson(res, 400, { error: 'monthlyReviewDue 格式须为 YYYY-MM-DD' });
        return true;
      }
      creator.monthlyReviewDue = mrd;
    }
    if (Array.isArray(body.benchmarkAccounts)) {
      if (body.benchmarkAccounts.length > MAX_BENCHMARK_ACCOUNTS) {
        sendJson(res, 400, { error: `每个账号最多只能对标 ${MAX_BENCHMARK_ACCOUNTS} 个博主` });
        return true;
      }
      const prevBenchmarks = Array.isArray(creator.benchmarkAccounts) ? creator.benchmarkAccounts : [];
      const prevById = new Map(prevBenchmarks.map((b) => [String(b?.id || ''), b]));
      const validatedInputs = [];
      for (let i = 0; i < body.benchmarkAccounts.length; i += 1) {
        const item = body.benchmarkAccounts[i];
        if (!item || typeof item !== 'object') continue;
        const id = String(item.id || '').trim();
        const prev = id ? prevById.get(id) : null;
        const candidateLink = String(item.profileUrl || item.profile_url || item.rawInput || '').trim();
        const prevLink = String(prev?.profileUrl || prev?.rawInput || '').trim();
        const isUnchangedLegacy = Boolean(prev && candidateLink === prevLink);
        if (!isUnchangedLegacy) {
          const parsedLink = parseBenchmarkBloggerLink(candidateLink);
          if (!parsedLink.ok) {
            sendJson(res, 400, { error: parsedLink.error });
            return true;
          }
          validatedInputs.push({
            ...item,
            rawInput: parsedLink.profileUrl,
            profileUrl: parsedLink.profileUrl,
            ...(parsedLink.xhsUserId ? { xhsUserId: parsedLink.xhsUserId } : {}),
          });
        } else {
          validatedInputs.push(item);
        }
      }
      creator.benchmarkAccounts = normalizeBenchmarkAccountsForStage0(
        validatedInputs,
        prevBenchmarks
      );
      cleanupRemovedBenchmarkLockedSkins(creator, prevBenchmarks, creator.benchmarkAccounts);
    }
    if (body.defaultReviewMode === 'ai_auto' || body.defaultReviewMode === 'manual') {
      creator.defaultReviewMode = body.defaultReviewMode;
      for (const mt of db.microTasks || []) {
        if (mt.creatorId === creator.id && mt.status === 'pending') {
          mt.reviewRule = mt.reviewRule || {
            mode: body.defaultReviewMode,
            criteriaPrompt: '内容真实自然即可通过。',
            mustContainAny: [],
          };
          mt.reviewRule.mode = body.defaultReviewMode;
        }
      }
    }
    if (typeof body.orgId === 'string') {
      const targetOrgKey = body.orgId ? body.orgId : 'org-individual';
      if (!canAdminAccessOrg(currentAdmin, targetOrgKey)) {
        sendJson(res, 403, { error: '当前账号无权将博主转移至目标机构' });
        return true;
      }
      if (!body.orgId) {
        creator.orgId = undefined;
        creator.orgName = undefined;
        creator.accountType = 'individual';
        creator.entryType = 'individual';
        creator.ownershipType = 'individual_owned';
      } else {
        const org = db.organizations.find((o) => o.id === body.orgId);
        if (org) {
          creator.orgId = org.id;
          creator.orgName = org.orgName;
          creator.accountType = 'org_member';
          creator.entryType = 'org';
        }
      }
    }
    ensureCreatorBindPin(creator, db.creators);
    normalizeCreatorStage0Fields(creator, db.trackGroups);
    invalidateCreatorContextCache(db, creator.id);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      microTasks: scoped.microTasks,
    });
    return true;
  }

  const adminCreatorRecentNotesMatch = /^\/api\/admin\/creators\/([^/]+)\/recent-notes$/.exec(pathname);
  if (req.method === 'GET' && adminCreatorRecentNotesMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = (db.creators || []).find((c) => c.id === adminCreatorRecentNotesMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权查看该博主历史笔记' });
      return true;
    }
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const days = Number(reqUrl.searchParams.get('days') || 30);
    const result = getCreatorRecent30DayNotesWithComments({ creator, db, days });
    sendJson(res, 200, result);
    return true;
  }

  const adminCreatorCtxCacheMatch = /^\/api\/admin\/creators\/([^/]+)\/context-cache$/.exec(pathname);
  if (req.method === 'GET' && adminCreatorCtxCacheMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = (db.creators || []).find((c) => c.id === adminCreatorCtxCacheMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权查看该博主上下文缓存' });
      return true;
    }
    sendJson(res, 200, { ok: true, cached: false, entry: null });
    return true;
  }


  const adminCreatorMonitoringMatch = /^\/api\/admin\/creators\/([^/]+)\/monitoring$/.exec(pathname);
  if (req.method === 'PATCH' && adminCreatorMonitoringMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = (db.creators || []).find((c) => c.id === adminCreatorMonitoringMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权修改该机构博主监控配置' });
      return true;
    }
    const body = await readBody(req);
    const prevBenchKeys = new Set(
      (creator.benchmarkAccounts || []).map((b) =>
        String(b?.rawInput || b?.nickname || '').trim().toLowerCase()
      )
    );
    if (Array.isArray(body.monitorKeywords)) {
      creator.monitorKeywords = [
        ...new Set(
          body.monitorKeywords
            .map((k) => String(k || '').replace(/^#/, '').trim())
            .filter(Boolean)
        ),
      ].slice(0, 10);
    }
    let hasNewOrUnsyncedBenchmark = false;
    if (Array.isArray(body.benchmarkAccounts)) {
      const bmKeyOf = (b) =>
        String(b?.xhsUserId || b?.rawInput || b?.nickname || '').trim().toLowerCase();
      const existingList = Array.isArray(creator.benchmarkAccounts) ? creator.benchmarkAccounts : [];
      const existingById = new Map(existingList.map((b) => [String(b?.id || ''), b]));
      const existingByKey = new Map(existingList.map((b) => [bmKeyOf(b), b]));
      const nowLabel = getBeijingNow().label;

      if (body.benchmarkAccounts.length > MAX_BENCHMARK_ACCOUNTS) {
        sendJson(res, 400, { error: `每个账号最多只能对标 ${MAX_BENCHMARK_ACCOUNTS} 个博主` });
        return true;
      }
      const cleanedBenchmarks = [];
      for (let idx = 0; idx < body.benchmarkAccounts.length; idx += 1) {
        const item = body.benchmarkAccounts[idx];
        if (!item || typeof item !== 'object') continue;
        const nicknameInput = String(item.nickname || '').trim();
        const candidateRaw = String(item.profileUrl || item.profile_url || item.rawInput || '').trim();
        const id = String(item.id || makeId(`bm${idx}`)).trim();
        const prevByIdMatch = existingById.get(id) || null;
        const prevLink = String(prevByIdMatch?.profileUrl || prevByIdMatch?.rawInput || '').trim();
        const isUnchangedLegacy = Boolean(prevByIdMatch && candidateRaw === prevLink);

        let rawInput = '';
        let profileUrl = '';
        let xhsUserId = item.xhsUserId ? String(item.xhsUserId).trim() : '';

        if (isUnchangedLegacy) {
          rawInput = prevByIdMatch.rawInput || prevLink || nicknameInput;
          profileUrl = prevByIdMatch.profileUrl || '';
          if (!xhsUserId && prevByIdMatch.xhsUserId) xhsUserId = prevByIdMatch.xhsUserId;
        } else {
          const parsedLink = parseBenchmarkBloggerLink(candidateRaw);
          if (!parsedLink.ok) {
            sendJson(res, 400, { error: parsedLink.error });
            return true;
          }
          profileUrl = parsedLink.profileUrl;
          rawInput = parsedLink.profileUrl;
          if (parsedLink.xhsUserId) {
            xhsUserId = parsedLink.xhsUserId;
          } else if (parsedLink.isShortLink) {
            try {
              const resolvedShort = await resolveXhsShortUrlFree(parsedLink.profileUrl);
              if (resolvedShort?.xhsNoteId && !resolvedShort?.xhsUserId) {
                sendJson(res, 400, {
                  error: '该分享链接指向单篇笔记，请粘贴对标博主的主页链接',
                });
                return true;
              }
              if (resolvedShort?.xhsUserId) {
                xhsUserId = resolvedShort.xhsUserId;
                profileUrl = resolvedShort.finalUrl || parsedLink.profileUrl;
                rawInput = profileUrl;
              }
            } catch {
              // Keep validated xhslink short URL if short-link expansion fails offline
            }
          }
        }

        const cachedHit =
          xhsUserId || rawInput
            ? findCachedXhsAccount({ rawInput, xhsUserId, db, includeDynamicCache: true })
            : null;
        if (cachedHit?.hit && cachedHit.xhsUserId && !xhsUserId) {
          xhsUserId = cachedHit.xhsUserId;
        }
        const resolvedNickname =
          nicknameInput ||
          (cachedHit?.hit && cachedHit.profileSnapshot?.nickname
            ? sliceChars(cachedHit.profileSnapshot.nickname, 0, 28)
            : '') ||
          prevByIdMatch?.nickname ||
          (xhsUserId ? `小红书博主(${xhsUserId.slice(-6)})` : `对标博主${idx + 1}`);

        const matchPrev =
          prevByIdMatch ||
          existingByKey.get(bmKeyOf({ xhsUserId, rawInput, nickname: resolvedNickname })) ||
          null;
        cleanedBenchmarks.push({
          id: matchPrev?.id || id,
          nickname: resolvedNickname,
          handle: (() => {
            const h = String(item.handle || matchPrev?.handle || `@${resolvedNickname.replace(/^@/, '')}`).trim();
            return h.startsWith('@') ? h : `@${h}`;
          })(),
          rawInput,
          ...(profileUrl ? { profileUrl } : {}),
          ...(xhsUserId || matchPrev?.xhsUserId
            ? { xhsUserId: xhsUserId || matchPrev?.xhsUserId }
            : {}),
          ...(Number.isFinite(Number(item.weight)) && Number(item.weight) > 0
            ? { weight: Number(Number(item.weight).toFixed(2)) }
            : matchPrev?.weight
              ? { weight: matchPrev.weight }
              : {}),
          ...(item.styleNote ? { styleNote: String(item.styleNote).trim().slice(0, 120) } : {}),
          ...(item.lastSyncedAt || matchPrev?.lastSyncedAt
            ? { lastSyncedAt: String(item.lastSyncedAt || matchPrev?.lastSyncedAt) }
            : {}),
          addedAt: matchPrev?.addedAt || nowLabel,
        });
      }
      if (cleanedBenchmarks.length > MAX_BENCHMARK_ACCOUNTS) {
        sendJson(res, 400, { error: `每个账号最多只能对标 ${MAX_BENCHMARK_ACCOUNTS} 个博主` });
        return true;
      }

      creator.benchmarkAccounts = normalizeBenchmarkAccountsForStage0(
        cleanedBenchmarks,
        existingList
      );
      cleanupRemovedBenchmarkLockedSkins(creator, existingList, creator.benchmarkAccounts);
      invalidateCreatorContextCache(db, creator.id);
      hasNewOrUnsyncedBenchmark = cleanedBenchmarks.some(
        (b) =>
          !b.lastSyncedAt ||
          !prevBenchKeys.has(String(b.rawInput || b.nickname || '').trim().toLowerCase())
      );
    }

    let syncWarnings = [];
    let syncedBenchmarkCount = 0;
    const crawlingKeywords = [];
    const crawlingBenchmarks = [];
    const pendingT1Keywords = [];
    const pendingT1Benchmarks = [];
    const batchEnabled = isJustOneBatchEnabled(db.integrationConfig);
    if (!batchEnabled) {
      reloadExternalXhsCache();
    }
    const isAsyncCrawl = body.asyncCrawl === true;
    const upsertPoolFromList = (items = []) => {
      db.externalViralPool = Array.isArray(db.externalViralPool) ? db.externalViralPool : [];
      const nowIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      const nowLbl = getBeijingNow().label;
      for (const rawItem of items) {
        if (!rawItem?.xhsNoteId) continue;
        const existing = db.externalViralPool.find(
          (x) => x.creatorId === creator.id && x.xhsNoteId === rawItem.xhsNoteId
        );
        if (existing) {
          existing.metrics = rawItem.metrics || existing.metrics;
          existing.title = rawItem.title || existing.title;
          existing.coverUrl = rawItem.coverUrl || existing.coverUrl;
          existing.fetchedAt = nowLbl;
          existing.expiresAt = nowIso;
        } else {
          db.externalViralPool.unshift({
            id: makeId('vir'),
            orgId: creator.orgId || 'org-individual',
            creatorId: creator.id,
            ...rawItem,
            fetchedAt: nowLbl,
            expiresAt: nowIso,
          });
        }
      }
      db.externalViralPool = db.externalViralPool.slice(0, 1200);
    };

    if (isAsyncCrawl) {
      // Cache-first projection for ALL configured keywords (0 API cost for already-cached terms!)
      db.xhsKeywordCache = db.xhsKeywordCache && typeof db.xhsKeywordCache === 'object' ? db.xhsKeywordCache : {};
      for (const kw of creator.monitorKeywords || []) {
        const extKw = findExternalCachedKeyword(kw);
        if (extKw.hit && extKw.items.length > 0) {
          upsertPoolFromList(extKw.items.slice(0, 20));
          continue;
        }
        const kwKey = normalizeKeywordCacheKey(kw);
        const cachedKw = db.xhsKeywordCache[kwKey];
        if (cachedKw && Array.isArray(cachedKw.items) && cachedKw.items.length > 0) {
          upsertPoolFromList(cachedKw.items.slice(0, 20));
          cachedKw.hitCount = Number(cachedKw.hitCount || 0) + 1;
        } else if (!batchEnabled) {
          pendingT1Keywords.push(kw);
        } else if (cachedKw?.status === 'fetching') {
          crawlingKeywords.push(kw);
        } else {
          crawlingKeywords.push(kw);
          db.xhsKeywordCache[kwKey] = {
            keyword: kw,
            status: 'fetching',
            startedAt: getBeijingNow().label,
            startedAtMs: Date.now(),
            items: [],
            archivedItems: [],
            lastSyncedAt: '',
            lastSyncedMs: 0,
            hitCount: 0,
            error: '',
          };
          const targetCid = creator.id;
          searchAndCacheKeywordTop20({
            keyword: kw,
            db,
            integrationConfig: db.integrationConfig,
            forceRefresh: false,
            targetCount: 20,
          })
            .then((kwRes) => {
              const liveDb = store.getDb();
              const liveCreator = (liveDb.creators || []).find((c) => c.id === targetCid);
              if (kwRes.ok && Array.isArray(kwRes.items) && liveCreator) {
                const nowIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
                const nowLbl = getBeijingNow().label;
                liveDb.externalViralPool = Array.isArray(liveDb.externalViralPool) ? liveDb.externalViralPool : [];
                for (const rawItem of kwRes.items.slice(0, 20)) {
                  const ex = liveDb.externalViralPool.find(
                    (x) => x.creatorId === liveCreator.id && x.xhsNoteId === rawItem.xhsNoteId
                  );
                  if (!ex) {
                    liveDb.externalViralPool.unshift({
                      id: makeId('vir'),
                      orgId: liveCreator.orgId || 'org-individual',
                      creatorId: liveCreator.id,
                      ...rawItem,
                      fetchedAt: nowLbl,
                      expiresAt: nowIso,
                    });
                  }
                }
                liveDb.externalViralPool = liveDb.externalViralPool.slice(0, 1200);
              } else if (!kwRes?.ok) {
                liveDb.xhsKeywordCache = liveDb.xhsKeywordCache || {};
                const prevEntry = liveDb.xhsKeywordCache[kwKey] || {};
                const hasPrev = Array.isArray(prevEntry.items) && prevEntry.items.length > 0;
                liveDb.xhsKeywordCache[kwKey] = {
                  ...prevEntry,
                  keyword: kw,
                  status: hasPrev ? 'ready' : 'failed',
                  error: String(kwRes?.error || `关键词「${kw}」抓取失败，请重试`),
                };
              }
              store.save();
            })
            .catch((err) => {
              const liveDb = store.getDb();
              liveDb.xhsKeywordCache = liveDb.xhsKeywordCache || {};
              const prevEntry = liveDb.xhsKeywordCache[kwKey] || {};
              const hasPrev = Array.isArray(prevEntry.items) && prevEntry.items.length > 0;
              liveDb.xhsKeywordCache[kwKey] = {
                ...prevEntry,
                keyword: kw,
                status: hasPrev ? 'ready' : 'failed',
                error: String(err?.message || `关键词「${kw}」抓取异常`),
              };
              store.save();
            });
        }
      }

      // Cache-first check for benchmarks, background crawl only uncached ones when batchEnabled
      for (const bm of creator.benchmarkAccounts || []) {
        const hit = findCachedXhsAccount({
          rawInput: bm.rawInput || bm.nickname,
          xhsUserId: bm.xhsUserId || '',
          db,
          includeDynamicCache: true,
        });
        if (
          hit.hit &&
          !hit.isNegativeEmpty &&
          (hit.isZeroNotesSynced ||
            (Array.isArray(hit.recentNotesSample) && hit.recentNotesSample.length > 0))
        ) {
          bm.lastSyncedAt = hit.cachedAt || getBeijingNow().label;
          bm.syncStatus = 'ready';
          bm.syncError = '';
          if (hit.xhsUserId) bm.xhsUserId = hit.xhsUserId;
          if (
            hit.profileSnapshot?.nickname &&
            (!bm.nickname || bm.nickname.startsWith('小红书ID:') || bm.nickname === '待解析主页昵称')
          ) {
            bm.nickname = sliceChars(hit.profileSnapshot.nickname, 0, 28);
          }
          const notesArr = Array.isArray(hit.recentNotesSample) ? hit.recentNotesSample : [];
          if (notesArr.length > 0) {
            upsertPoolFromList(
              notesArr.slice(0, 20).map((n) => ({
                sourceKind: 'benchmark_account',
                sourceQuery: bm.nickname || bm.rawInput,
                xhsNoteId: String(n.noteId || '').trim(),
                noteUrl: n.noteUrl || (n.noteId ? `https://www.xiaohongshu.com/explore/${n.noteId}` : ''),
                authorNickname: String(hit.profileSnapshot?.nickname || bm.nickname || '').trim(),
                title: String(n.title || '').slice(0, 80),
                descSnippet: String(n.descSnippet || '').slice(0, 220),
                coverUrl: String(n.localCoverUrl || n.coverUrl || '').trim(),
                noteType: n.type === 'video' ? 'video' : 'normal',
                createTime: Number(n.createTime || 0),
                timeDesc: String(n.timeDesc || '').trim(),
                metrics: {
                  likes: Number(n.likes || 0),
                  collected: Number(n.collected || 0),
                  comments: Number(n.comments || 0),
                },
              }))
            );
          }
          syncedBenchmarkCount += notesArr.length;
        } else if (!batchEnabled) {
          bm.syncStatus = 'pending_t1';
          bm.syncError = '';
          pendingT1Benchmarks.push(bm.nickname || bm.rawInput);
        } else if (bm.syncStatus === 'fetching') {
          crawlingBenchmarks.push(bm.nickname || bm.rawInput);
        } else {
          crawlingBenchmarks.push(bm.nickname || bm.rawInput);
          bm.syncStatus = 'fetching';
          bm.syncError = '';
          bm.syncStartedAt = getBeijingNow().label;
          bm.syncStartedMs = Date.now();
          const targetCid = creator.id;
          const targetBmId = bm.id;
          fetchBenchmarkAccountTopNotes({
            benchmarkAccount: bm,
            db,
            integrationConfig: db.integrationConfig,
            limit: 20,
            days: 30,
            forceRefresh: false,
          })
            .then((bmRes) => {
              const liveDb = store.getDb();
              const liveCreator = (liveDb.creators || []).find((c) => c.id === targetCid);
              const liveBm = (liveCreator?.benchmarkAccounts || []).find((x) => x.id === targetBmId);
              if (liveBm) {
                if (bmRes?.ok) {
                  if (bmRes.xhsUserId) liveBm.xhsUserId = bmRes.xhsUserId;
                  if (bmRes.nickname && (!liveBm.nickname || liveBm.nickname.startsWith('小红书ID:') || liveBm.nickname === '待解析主页昵称')) {
                    liveBm.nickname = sliceChars(bmRes.nickname, 0, 28);
                  }
                  liveBm.lastSyncedAt = getBeijingNow().label;
                  liveBm.syncStatus = 'ready';
                  liveBm.syncError = '';
                } else {
                  liveBm.syncStatus = liveBm.lastSyncedAt ? 'ready' : 'failed';
                  liveBm.syncError = String(bmRes?.error || '对标账号抓取未成功，请重试');
                }
              }
              store.save();
            })
            .catch((err) => {
              const liveDb = store.getDb();
              const liveCreator = (liveDb.creators || []).find((c) => c.id === targetCid);
              const liveBm = (liveCreator?.benchmarkAccounts || []).find((x) => x.id === targetBmId);
              if (liveBm) {
                liveBm.syncStatus = liveBm.lastSyncedAt ? 'ready' : 'failed';
                liveBm.syncError = String(err?.message || '对标账号抓取异常，请重试');
              }
              store.save();
            });
        }
      }
    } else if (
      body.autoSyncBenchmarks === true &&
      Array.isArray(body.benchmarkAccounts) &&
      hasNewOrUnsyncedBenchmark
    ) {
      const org = creator.orgId
        ? (db.organizations || []).find((o) => o.id === creator.orgId) || null
        : null;
      try {
        syncWarnings = [];
        syncedBenchmarkCount = 0;
      } catch (err) {
        syncWarnings = [String(err?.message || '自动获取对标近 30 天内容暂未成功')];
      }
    }

    const keywordStatuses = (creator.monitorKeywords || []).map((kw) =>
      getKeywordCacheStatus(db, kw)
    );
    const benchmarkStatuses = (creator.benchmarkAccounts || []).map((bm) => {
      const hit = findCachedXhsAccount({
        rawInput: bm.rawInput || bm.nickname,
        xhsUserId: bm.xhsUserId || '',
        db,
        includeDynamicCache: true,
      });
      const isCrawling = crawlingBenchmarks.includes(bm.nickname || bm.rawInput);
      const isReadyHit =
        hit.hit &&
        !hit.isNegativeEmpty &&
        (hit.isZeroNotesSynced || (Array.isArray(hit.recentNotesSample) && hit.recentNotesSample.length > 0));
      return {
        id: bm.id,
        nickname: bm.nickname,
        rawInput: bm.rawInput,
        status: isCrawling
          ? 'fetching'
          : isReadyHit
            ? 'ready'
            : bm.lastSyncedAt
              ? 'ready'
              : !batchEnabled
                ? 'pending_t1'
                : 'empty',
        count: hit.hit && Array.isArray(hit.recentNotesSample) ? hit.recentNotesSample.length : 0,
        lastSyncedAt: bm.lastSyncedAt || hit.cachedAt || '',
      };
    });

    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      externalViralPool: scoped.externalViralPool,
      syncWarnings,
      syncedBenchmarkCount,
      crawlingKeywords,
      crawlingBenchmarks,
      pendingT1Keywords,
      pendingT1Benchmarks,
      justOneBatchEnabled: batchEnabled,
      keywordStatuses,
      benchmarkStatuses,
    });
    return true;
  }

  const adminCreatorNotificationsMatch = /^\/api\/admin\/creators\/([^/]+)\/notifications$/.exec(
    pathname
  );
  if (req.method === 'POST' && adminCreatorNotificationsMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = (db.creators || []).find((c) => c.id === adminCreatorNotificationsMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权向该机构博主发送提醒' });
      return true;
    }
    const body = await readBody(req);
    const title = String(body.title || '').trim();
    const content = String(body.content || '').trim();
    if (!title || !content) {
      sendJson(res, 400, { error: '请填写提醒标题和具体内容' });
      return true;
    }
    const notification = pushCreatorInboxNotification(creator, {
      type: body.type || 'persona_update',
      title,
      content,
      actionTarget: body.actionTarget || 'plan',
      actionLabel: body.actionLabel || '',
      autoPopup: body.autoPopup !== false,
      createdBy: currentAdmin?.displayName || currentAdmin?.username || '专属运营',
    });
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      notification,
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const adminCreatorMemoriesMatch = /^\/api\/admin\/creators\/([^/]+)\/memories$/.exec(pathname);
  if (req.method === 'POST' && adminCreatorMemoriesMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = (db.creators || []).find((c) => c.id === adminCreatorMemoriesMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权编辑该机构博主记忆库' });
      return true;
    }
    const body = await readBody(req);
    const content = String(body.content || '').trim();
    if (!content) {
      sendJson(res, 400, { error: '记忆内容不能为空' });
      return true;
    }
    const validCategories = ['人设标签', '表达习惯', '真实经历', '商业偏好'];
    const category = validCategories.includes(body.category) ? body.category : '人设标签';
    creator.memories = Array.isArray(creator.memories) ? creator.memories : [];
    const newMem = {
      id: makeId('mem'),
      category,
      content: content.slice(0, 160),
      source: String(body.source || '运营手动补充').trim().slice(0, 40),
      learnedAt: getBeijingNow().label,
    };
    creator.memories.unshift(newMem);
    creator.memories = creator.memories.slice(0, 40);
    invalidateCreatorContextCache(db, creator.id);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      memory: newMem,
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const adminCreatorMemoryItemMatch = /^\/api\/admin\/creators\/([^/]+)\/memories\/([^/]+)$/.exec(
    pathname
  );
  if (
    (req.method === 'PATCH' || req.method === 'DELETE') &&
    adminCreatorMemoryItemMatch
  ) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const creator = (db.creators || []).find((c) => c.id === adminCreatorMemoryItemMatch[1]);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权编辑该机构博主记忆库' });
      return true;
    }
    const memId = adminCreatorMemoryItemMatch[2];
    creator.memories = Array.isArray(creator.memories) ? creator.memories : [];
    const idx = creator.memories.findIndex((m) => m.id === memId);
    if (idx < 0) {
      sendJson(res, 404, { error: '未找到该条记忆' });
      return true;
    }
    if (req.method === 'DELETE') {
      creator.memories.splice(idx, 1);
    } else {
      const body = await readBody(req);
      const validCategories = ['人设标签', '表达习惯', '真实经历', '商业偏好'];
      if (typeof body.content === 'string' && body.content.trim()) {
        creator.memories[idx].content = body.content.trim().slice(0, 160);
      }
      if (validCategories.includes(body.category)) {
        creator.memories[idx].category = body.category;
      }
      creator.memories[idx].learnedAt = getBeijingNow().label;
    }
    invalidateCreatorContextCache(db, creator.id);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      creator: enrichCreatorForAdmin(creator, db),
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const adminCreatorUnbindMatch = /^\/api\/admin\/creators\/([^/]+)\/unbind-mp$/.exec(pathname);
  if (req.method === 'POST' && adminCreatorUnbindMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const targetId = adminCreatorUnbindMatch[1];
    const creator = db.creators.find((c) => c.id === targetId);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主档案' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权解绑该机构博主微信' });
      return true;
    }
    const removed = removeCreatorFromAllMpBindings(db, targetId);
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      removed,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  const adminCreatorNudgeMatch = /^\/api\/admin\/creators\/([^/]+)\/nudge-wecom$/.exec(pathname);
  if (req.method === 'POST' && adminCreatorNudgeMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const targetId = adminCreatorNudgeMatch[1];
    const creator = db.creators.find((c) => c.id === targetId);
    if (!creator) {
      sendJson(res, 404, { error: '未找到该博主档案' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权提醒该机构博主' });
      return true;
    }
    const org = creator.orgId
      ? db.organizations.find((o) => o.id === creator.orgId) || null
      : null;
    const body = await readBody(req);
    const wecomNotify = await notifyCreatorNudgeWecom({
      creator,
      org,
      pendingReason: body.pendingReason,
      db,
    });
    sendJson(res, 200, {
      ok: true,
      wecomNotify,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/upload/image') {
    const body = await readBody(req, 22 * 1024 * 1024);
    const uploaded = await saveNormalizedJpgUpload({
      base64Data: body.base64Data || body.data || '',
      filename: body.filename || 'slide.jpg',
    });
    sendJson(res, 200, {
      ok: true,
      url: uploaded.url,
      filename: uploaded.filename,
      size: uploaded.size,
      mimeType: uploaded.mimeType,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/upload/audio') {
    const body = await readBody(req, 22 * 1024 * 1024);
    const uploaded = await saveBase64Upload({
      base64Data: body.base64Data || body.data || '',
      filename: body.filename || 'review-voice.webm',
      mimeType: body.mimeType || 'audio/webm',
      category: 'audio',
    });
    const asr = { transcript: '', asrConfigured: false, hint: '' };
    sendJson(res, 200, {
      ok: true,
      url: uploaded.url,
      filename: uploaded.filename,
      size: uploaded.size,
      mimeType: uploaded.mimeType,
      transcript: asr.transcript || '',
      asrConfigured: Boolean(asr.asrConfigured),
      hint: asr.hint || '',
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/micro-tasks/bulk-review-mode') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const body = await readBody(req);
    const mode = body.mode === 'manual' ? 'manual' : 'ai_auto';
    const targetCreatorId = String(body.creatorId || '').trim();
    const targets = (db.creators || []).filter((c) => {
      if (c.accountType === 'platform_ai') return false;
      if (!canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual')) return false;
      return targetCreatorId ? c.id === targetCreatorId : true;
    });
    const targetIds = new Set(targets.map((c) => c.id));
    for (const c of targets) {
      c.defaultReviewMode = mode;
    }
    let updatedTasks = 0;
    for (const mt of db.microTasks || []) {
      if (targetIds.has(mt.creatorId) && mt.status === 'pending') {
        mt.reviewRule = mt.reviewRule || {
          mode,
          criteriaPrompt: '内容真实自然即可通过。',
          mustContainAny: [],
        };
        mt.reviewRule.mode = mode;
        updatedTasks += 1;
      }
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      mode,
      updatedCreators: targets.length,
      updatedTasks,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      microTasks: scoped.microTasks,
    });
    return true;
  }


  if (req.method === 'POST' && pathname === '/api/admin/micro-tasks') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const body = await readBody(req);
    const title = String(body.title || '').trim();
    const instruction = String(body.instruction || '').trim();
    if (!title || !instruction) {
      sendJson(res, 400, { error: '请填写任务标题与具体动作说明' });
      return true;
    }

    const dateStr = String(body.dateStr || getTodayDateStr()).trim();
    if (body.targetScope === 'org' && body.orgId) {
      if (!canAdminAccessOrg(currentAdmin, body.orgId)) {
        sendJson(res, 403, { error: '当前账号无权向该机构批量派发任务' });
        return true;
      }
    }
    const targetCreators =
      body.targetScope === 'org' && body.orgId
        ? db.creators.filter(
            (c) =>
              c.accountType !== 'platform_ai' &&
              c.orgId === body.orgId &&
              c.orgAdmissionStatus !== 'pending_approval' &&
              (!c.onboardingStatus || c.onboardingStatus === 'active')
          )
        : db.creators.filter((c) => c.id === body.creatorId);

    if (targetCreators.length === 0) {
      sendJson(res, 400, {
        error:
          body.targetScope === 'org'
            ? '该机构暂无已准入且已激活开跑的目标博主'
            : '未找到目标派发博主',
      });
      return true;
    }
    for (const tc of targetCreators) {
      if (!canAdminAccessOrg(currentAdmin, tc.orgId || 'org-individual')) {
        sendJson(res, 403, { error: '当前账号无权向该机构博主派发任务' });
        return true;
      }
    }

    if (body.plannedPostId) {
      if (targetCreators.length > 1) {
        sendJson(res, 400, { error: '绑定单篇笔记的任务只能派发给 1 位博主' });
        return true;
      }
      assertSingleTaskPerPlannedPost(db, body.plannedPostId);
    }

    db.microTasks = db.microTasks || [];
    const created = [];
    const now = getBeijingNow().label;
    const requirements = {
      requireImage: Boolean(body.requirements?.requireImage ?? true),
      minImages: Number(body.requirements?.minImages ?? (body.requirements?.requireImage === false ? 0 : 1)),
      maxImages: Number(body.requirements?.maxImages ?? 3),
      requireTextOrVoice: Boolean(body.requirements?.requireTextOrVoice ?? true),
      minChars: Number(body.requirements?.minChars ?? (body.requirements?.requireTextOrVoice === false ? 0 : 6)),
    };
    const mustKeywords = Array.isArray(body.reviewRule?.mustContainAny)
      ? body.reviewRule.mustContainAny
      : String(body.reviewRule?.mustContainAnyText || '')
          .split(/[,，、\s]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    const reviewRule = {
      mode: body.reviewRule?.mode === 'ai_auto' ? 'ai_auto' : 'manual',
      criteriaPrompt:
        String(body.reviewRule?.criteriaPrompt || '').trim() ||
        '人工核验实拍图清晰真实、口语/文字包含具体体验细节后通过。',
      mustContainAny: mustKeywords,
    };
    const rewardTokens = Math.max(5, Math.min(500, Number(body.rewardTokens || 35)));
    const examples = sanitizeTaskExamples(body.examples);
    const rawBriefForAudit = sliceChars(String(body.rawOperatorBrief || '').trim(), 0, 500);
    const shouldSaveDefaultBench =
      Boolean(body.saveBenchmarkAsDefault) &&
      body.targetScope !== 'org' &&
      targetCreators.length === 1;

    for (const target of targetCreators) {
      const targetOrg = target.orgId
        ? db.organizations.find((o) => o.id === target.orgId) || null
        : null;
      await ensureCreatorDailyData(target, targetOrg, db, dateStr);
      const defaultBench = resolveDefaultBenchmarkForCreator(target, targetOrg);
      const briefLayers = sanitizeTaskBriefLayers(body.briefLayers, defaultBench.blogger);
      if (shouldSaveDefaultBench && briefLayers) {
        if (briefLayers.targetStyleBlogger) {
          target.defaultBenchmarkBlogger = briefLayers.targetStyleBlogger;
        }
        if (briefLayers.styleNotes) {
          target.defaultBenchmarkStyle = briefLayers.styleNotes;
        }
        if (briefLayers.targetKeywords.length > 0) {
          target.defaultKeywords = [...briefLayers.targetKeywords];
        }
      }
      const existingForCreator = db.microTasks.filter(
        (t) => t.creatorId === target.id && t.dateStr === dateStr
      );
      const maxSeq = existingForCreator.reduce((m, t) => Math.max(m, Number(t.seqNo || 0)), 0);
      const briefContextForCreator = buildSanitizedCreatorBriefContext(
        { briefLayers, topicId: body.topicId || null, isAd: Boolean(body.isAd) },
        db
      );
      const item = {
        id: makeId('mt-ops'),
        creatorId: target.id,
        dateStr,
        seqNo: body.prioritizeFirst ? 1 : maxSeq + 1,
        title,
        instruction,
        ...(briefLayers ? { briefLayers } : {}),
        ...(briefContextForCreator ? { briefContextForCreator } : {}),
        ...(examples ? { examples: { text: examples.text, imageUrls: [...examples.imageUrls] } } : {}),
        ...(rawBriefForAudit ? { rawOperatorBrief: rawBriefForAudit } : {}),
        requirements: { ...requirements },
        rewardTokens,
        reviewRule: { ...reviewRule, mustContainAny: [...reviewRule.mustContainAny] },
        status: 'pending',
        rewardGranted: false,
        createdBy: 'expert',
        createdAt: now,
      };
      if (body.prioritizeFirst) {
        const minPendingSeq = existingForCreator
          .filter((t) => t.status === 'pending')
          .reduce((m, t) => Math.min(m, Number(t.seqNo || 1)), Infinity);
        const targetSeq = Number.isFinite(minPendingSeq) ? minPendingSeq : maxSeq + 1;
        existingForCreator.forEach((t) => {
          if (t.status === 'pending' && Number(t.seqNo || 0) >= targetSeq) {
            t.seqNo = Number(t.seqNo || 1) + 1;
          }
        });
        item.seqNo = targetSeq;
        db.microTasks.unshift(item);
      } else {
        db.microTasks.push(item);
      }
      created.push(item);
    }

    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      createdCount: created.length,
      created,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      microTasks: scoped.microTasks,
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/admin/micro-tasks/batch-delete') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const body = await readBody(req);
    const ids = Array.isArray(body.taskIds)
      ? [...new Set(body.taskIds.map((id) => String(id || '').trim()).filter(Boolean))]
      : [];
    if (ids.length === 0) {
      sendJson(res, 400, { error: '请选择至少 1 条待删除任务' });
      return true;
    }
    const deletableIds = new Set();
    const skippedIds = [];
    for (const tid of ids) {
      const t = (db.microTasks || []).find((item) => item.id === tid);
      if (!t) {
        skippedIds.push(tid);
        continue;
      }
      const c = (db.creators || []).find((cr) => cr.id === t.creatorId);
      if (c && !canAdminAccessOrg(currentAdmin, c.orgId || 'org-individual')) {
        sendJson(res, 403, { error: '包含无权删除的其他机构任务，操作已取消' });
        return true;
      }
      if (t.status !== 'pending' || t.consumedByPostId) {
        skippedIds.push(tid);
        continue;
      }
      deletableIds.add(tid);
    }
    const touchedTopics = new Set();
    const deletedPlannedPostIds = new Set();
    for (const t of db.microTasks || []) {
      if (deletableIds.has(t.id)) {
        if (t.topicId) touchedTopics.add(t.topicId);
        if (t.plannedPostId) deletedPlannedPostIds.add(t.plannedPostId);
      }
    }
    db.microTasks = (db.microTasks || []).filter((t) => !deletableIds.has(t.id));
    for (const pid of deletedPlannedPostIds) {
      const lp = (db.xhsPosts || []).find((p) => p && p.id === pid);
      if (lp && lp.publishStatus === 'planned') {
        db.xhsPosts = (db.xhsPosts || []).filter((p) => p.id !== pid);
      }
    }
    for (const topicId of touchedTopics) {
      const topic = (db.contentTopics || []).find((tp) => tp && tp.id === topicId);
      if (topic) syncTopicCompletionStatus(topic, db);
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      deletedCount: deletableIds.size,
      skippedCount: skippedIds.length,
      microTasks: scoped.microTasks,
      xhsPosts: scoped.xhsPosts,
      contentTopics: scoped.contentTopics,
    });
    return true;
  }

  const adminMicroPatchMatch = /^\/api\/admin\/micro-tasks\/([^/]+)$/.exec(pathname);
  if (req.method === 'DELETE' && adminMicroPatchMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const task = (db.microTasks || []).find((t) => t.id === adminMicroPatchMatch[1]);
    if (!task) {
      sendJson(res, 404, { error: '未找到该微任务' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === task.creatorId);
    if (creator && !canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权删除该机构任务' });
      return true;
    }
    if (task.status !== 'pending') {
      sendJson(res, 400, { error: '仅可删除待提交状态的任务，已提交或已审核记录不可删除' });
      return true;
    }
    const { creatorId, dateStr, topicId: deletedTopicId, plannedPostId: deletedPlannedPostId } = task;
    db.microTasks = (db.microTasks || []).filter((t) => t.id !== task.id);
    if (deletedPlannedPostId) {
      const linkedPost = (db.xhsPosts || []).find((p) => p && p.id === deletedPlannedPostId);
      const isEmptyPlannedPost =
        linkedPost &&
        linkedPost.publishStatus === 'planned' &&
        !String(linkedPost.body || '').trim() &&
        (!Array.isArray(linkedPost.imageUrls) || linkedPost.imageUrls.length === 0);
      if (isEmptyPlannedPost) {
        db.xhsPosts = (db.xhsPosts || []).filter((p) => p.id !== deletedPlannedPostId);
      } else if (linkedPost) {
        if (linkedPost.sourceTaskId === task.id) delete linkedPost.sourceTaskId;
        if (Array.isArray(linkedPost.sourceTaskIds)) {
          linkedPost.sourceTaskIds = linkedPost.sourceTaskIds.filter((id) => id !== task.id);
        }
      }
    }
    if (deletedTopicId) {
      const linkedTopic = (db.contentTopics || []).find((t) => t && t.id === deletedTopicId);
      const hasOtherActiveTask = (db.microTasks || []).some(
        (t) =>
          t &&
          t.topicId === deletedTopicId &&
          t.status !== 'rejected' &&
          t.status !== 'skipped'
      );
      if (linkedTopic && linkedTopic.status === 'in_progress' && !hasOtherActiveTask) {
        linkedTopic.status = 'selected';
        linkedTopic.updatedAt = getBeijingNow().label;
      }
    }
    const sameDayTasks = db.microTasks
      .filter((t) => t.creatorId === creatorId && t.dateStr === dateStr)
      .sort((a, b) => Number(a.seqNo || 0) - Number(b.seqNo || 0));
    const maxNonPendingSeq = sameDayTasks
      .filter((t) => t.status !== 'pending')
      .reduce((m, t) => Math.max(m, Number(t.seqNo || 0)), 0);
    let nextSeq = maxNonPendingSeq + 1;
    for (const pendingItem of sameDayTasks.filter((t) => t.status === 'pending')) {
      pendingItem.seqNo = nextSeq;
      nextSeq += 1;
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      deletedId: task.id,
      microTasks: scoped.microTasks,
      contentTopics: scoped.contentTopics,
      xhsPosts: scoped.xhsPosts,
    });
    return true;
  }

  if (req.method === 'PATCH' && adminMicroPatchMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const task = (db.microTasks || []).find((t) => t.id === adminMicroPatchMatch[1]);
    if (!task) {
      sendJson(res, 404, { error: '未找到该微任务' });
      return true;
    }
    const taskCreator = (db.creators || []).find((c) => c.id === task.creatorId);
    if (taskCreator && !canAdminAccessOrg(currentAdmin, taskCreator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权修改该机构任务' });
      return true;
    }
    const body = await readBody(req);
    const prevTaskSnapshot = {
      taskTitle: task.title,
      taskInstruction: task.instruction,
      orchestratedSteps: Array.isArray(task.orchestration?.orchestratedSteps)
        ? task.orchestration.orchestratedSteps.map((s) => ({ ...s }))
        : [],
    };

    if (typeof body.title === 'string' && body.title.trim()) task.title = body.title.trim();
    if (typeof body.instruction === 'string' && body.instruction.trim()) {
      task.instruction = body.instruction.trim();
    }
    if (body.orchestration?.orchestratedSteps && Array.isArray(body.orchestration.orchestratedSteps)) {
      const nextSteps = body.orchestration.orchestratedSteps
        .map((s, idx) => {
          if (!s || typeof s !== 'object') return null;
          const title = sliceChars(String(s.title || `步骤 ${idx + 1}`).trim(), 0, 24);
          const action = String(s.action || '').trim();
          const deliverable = sliceChars(String(s.deliverable || '').trim(), 0, 60);
          if (!title && !action) return null;
          return {
            stepNo: idx + 1,
            title: title || `步骤 ${idx + 1}`,
            action: action || title,
            deliverable: deliverable || '提交真实画面与感受',
          };
        })
        .filter(Boolean)
        .slice(0, 4);
      if (nextSteps.length > 0) {
        task.orchestration = {
          ...(task.orchestration || {}),
          complexity: nextSteps.length >= 2 ? 'orchestrated' : 'simple',
          orchestratedSteps: nextSteps,
        };
      }
    }
    if (body.rewardTokens !== undefined) {
      task.rewardTokens = Math.max(5, Math.min(500, Number(body.rewardTokens || task.rewardTokens)));
    }
    if (body.briefLayers !== undefined) {
      const nextBrief = sanitizeTaskBriefLayers(body.briefLayers);
      if (nextBrief) {
        task.briefLayers = nextBrief;
        const refreshed = buildSanitizedCreatorBriefContext(
          {
            ...task,
            briefLayers: nextBrief,
            briefContextForCreator: {
              ...(task.briefContextForCreator || {}),
              topicTitle: nextBrief.topic || '',
              contentDirection: nextBrief.contentDirection || '',
            },
          },
          db
        );
        if (refreshed) {
          task.briefContextForCreator = refreshed;
        } else {
          delete task.briefContextForCreator;
        }
      } else {
        delete task.briefLayers;
        const refreshed = buildSanitizedCreatorBriefContext(
          { ...task, briefContextForCreator: null, briefLayers: null },
          db
        );
        if (refreshed) {
          task.briefContextForCreator = refreshed;
        } else {
          delete task.briefContextForCreator;
        }
      }
      if (body.saveBenchmarkAsDefault && nextBrief) {
        const creator = (db.creators || []).find((c) => c.id === task.creatorId);
        if (creator) {
          if (nextBrief.targetStyleBlogger) creator.defaultBenchmarkBlogger = nextBrief.targetStyleBlogger;
          if (nextBrief.styleNotes) creator.defaultBenchmarkStyle = nextBrief.styleNotes;
          if (nextBrief.targetKeywords.length > 0) creator.defaultKeywords = [...nextBrief.targetKeywords];
        }
      }
    }
    if (body.examples !== undefined) {
      const nextExamples = sanitizeTaskExamples(body.examples);
      if (nextExamples) {
        task.examples = nextExamples;
      } else {
        delete task.examples;
      }
    }
    if (typeof body.rawOperatorBrief === 'string') {
      const cleanRaw = sliceChars(body.rawOperatorBrief.trim(), 0, 500);
      if (cleanRaw) task.rawOperatorBrief = cleanRaw;
    }
    if (body.requirements && typeof body.requirements === 'object') {
      task.requirements = {
        requireImage: Boolean(body.requirements.requireImage ?? task.requirements?.requireImage),
        minImages: Number(body.requirements.minImages ?? task.requirements?.minImages ?? 0),
        maxImages: Number(body.requirements.maxImages ?? task.requirements?.maxImages ?? 3),
        requireTextOrVoice: Boolean(
          body.requirements.requireTextOrVoice ?? task.requirements?.requireTextOrVoice
        ),
        minChars: Number(body.requirements.minChars ?? task.requirements?.minChars ?? 0),
      };
    }
    if (body.reviewRule && typeof body.reviewRule === 'object') {
      task.reviewRule = {
        mode: body.reviewRule.mode === 'manual' ? 'manual' : 'ai_auto',
        criteriaPrompt:
          typeof body.reviewRule.criteriaPrompt === 'string'
            ? body.reviewRule.criteriaPrompt.trim()
            : task.reviewRule?.criteriaPrompt || '',
        mustContainAny: Array.isArray(body.reviewRule.mustContainAny)
          ? body.reviewRule.mustContainAny
          : task.reviewRule?.mustContainAny || [],
      };
    }
    if (body.prioritizeFirst && task.status === 'pending') {
      const siblings = (db.microTasks || []).filter(
        (t) =>
          t.creatorId === task.creatorId &&
          t.dateStr === task.dateStr &&
          t.status === 'pending' &&
          t.id !== task.id
      );
      const minSeq = siblings.reduce(
        (m, t) => Math.min(m, Number(t.seqNo || 1)),
        Number(task.seqNo || 1)
      );
      siblings.forEach((t) => {
        if (Number(t.seqNo || 0) >= minSeq && Number(t.seqNo || 0) < Number(task.seqNo || 0)) {
          t.seqNo = Number(t.seqNo || 1) + 1;
        }
      });
      task.seqNo = minSeq;
    }
    task.createdBy = 'expert';
    if (task.aiOriginalSnapshot && typeof task.aiOriginalSnapshot === 'object') {
      const editRevisions = computeTaskOrchestrationRevisions({
        aiOriginalSnapshot: task.aiOriginalSnapshot,
        previousValues: prevTaskSnapshot,
        finalValues: {
          taskTitle: task.title,
          taskInstruction: task.instruction,
          ...(body.orchestration?.orchestratedSteps
            ? { orchestratedSteps: task.orchestration?.orchestratedSteps || [] }
            : {}),
        },
        editedBy: currentAdmin?.displayName || currentAdmin?.username || '运营专家',
        editedAt: getBeijingNow().label,
        stage: 'post_dispatch_edit',
      });
      if (editRevisions.length > 0) {
        task.taskRevisions = [
          ...(Array.isArray(task.taskRevisions) ? task.taskRevisions : []),
          ...editRevisions,
        ].slice(-100);
        if (!Array.isArray(db.taskRevisionLogs)) db.taskRevisionLogs = [];
        const topicObj = task.topicId
          ? (db.contentTopics || []).find((t) => t.id === task.topicId) || null
          : null;
        for (const rev of editRevisions) {
          db.taskRevisionLogs.push({
            ...rev,
            creatorId: task.creatorId,
            creatorName: taskCreator?.name || task.creatorId,
            orgId: taskCreator?.orgId || 'org-individual',
            orgName: taskCreator?.orgName || '',
            topicId: task.topicId || '',
            topicTitle: topicObj?.title || '',
            taskId: task.id,
            plannedPostId: task.plannedPostId || '',
            usedLlm: Boolean(task.orchestration?.usedLlm),
            llmProvider: task.orchestration?.llmProvider || 'rule_fallback',
            complexity: task.orchestration?.complexity || 'simple',
          });
        }
        db.taskRevisionLogs = db.taskRevisionLogs.slice(-2000);
      }
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      task,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
      microTasks: scoped.microTasks,
    });
    return true;
  }

  const adminMicroReviewMatch = /^\/api\/admin\/micro-tasks\/([^/]+)\/review$/.exec(pathname);
  if (req.method === 'POST' && adminMicroReviewMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const taskLookup = (db.microTasks || []).find((t) => t.id === adminMicroReviewMatch[1]);
    if (!taskLookup) {
      sendJson(res, 404, { error: '未找到该微任务' });
      return true;
    }
    const creatorLookup = db.creators.find((c) => c.id === taskLookup.creatorId);
    if (!creatorLookup) {
      sendJson(res, 404, { error: '未找到对应博主' });
      return true;
    }
    if (!canAdminAccessOrg(currentAdmin, creatorLookup.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权审核该机构博主任务' });
      return true;
    }

    const body = await readBody(req);
    const decision = body.decision === 'reject' ? 'reject' : 'approve';
    const rawFeedback = String(body.publicFeedback || '').trim();
    if (decision === 'reject' && !rawFeedback) {
      sendJson(res, 400, { error: '请填写未通过的理由后再打回' });
      return true;
    }

    await store.withKeyLock(`creator:${creatorLookup.id}`, async () => {
      const task = (db.microTasks || []).find((t) => t.id === adminMicroReviewMatch[1]);
      const creator = db.creators.find((c) => c.id === task.creatorId);
      const reviewRes = await adminReviewMicroTask({
        task,
        creator,
        db,
        saveDb,
        decision,
        publicFeedback: rawFeedback,
        internalNote: body.internalNote,
        feedbackAudioUrl: body.feedbackAudioUrl,
        reviewerName: currentAdmin?.displayName || currentAdmin?.username || '运营审核员',
      });
      const generatedPost = reviewRes?.generatedPost || null;
      let wecomNotify = null;
      if (decision === 'reject') {
        const org = creator.orgId
          ? db.organizations.find((o) => o.id === creator.orgId) || null
          : null;
        wecomNotify = await notifyCreatorTaskRejectedWecom({
          creator,
          org,
          task,
          reason: task.reviewResult?.statusText || rawFeedback,
          db,
        });
        if (task.reviewResult) {
          task.reviewResult.wecomNotify = wecomNotify;
        }
      }
      saveDb();
      const scoped = filterScopedDataForAdmin(db, currentAdmin);
      const consistencyStats = computeReviewConsistencyStats(db, {
        allowedOrgChecker: (orgId) => canAdminAccessOrg(currentAdmin, orgId),
      });
      sendJson(res, 200, {
        task,
        generatedPost,
        wecomNotify,
        microTasks: scoped.microTasks,
        creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
        xhsPosts: scoped.xhsPosts,
        reviewLearningSampleCount: (db.reviewLearningSamples || []).length,
        consistencyStats,
        candidateCount: Array.isArray(generatedPost?.styleCandidates)
          ? generatedPost.styleCandidates.length
          : 0,
      });
    });
    return true;
  }


  const adminGetPostMatch = /^\/api\/admin\/xhs-posts\/([^/]+)$/.exec(pathname);
  if (req.method === 'GET' && adminGetPostMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const post = (db.xhsPosts || []).find((p) => p.id === adminGetPostMatch[1]);
    if (!post) {
      sendJson(res, 404, { error: '未找到该笔记' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === post.creatorId);
    if (
      currentAdmin.role !== 'super_admin' &&
      (!creator || !canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual'))
    ) {
      sendJson(res, 403, { error: '当前账号无权查看该机构笔记' });
      return true;
    }
    sendJson(res, 200, { ok: true, post });
    return true;
  }


  const adminXhsDispatchMatch = /^\/api\/admin\/xhs-posts\/([^/]+)\/dispatch$/.exec(pathname);

  const VALID_REGEN_SCOPES = new Set(['title', 'body_text', 'slide_elements', 'full_note']);
  const adminRegenMatch = /^\/api\/v1\/note\/regenerate$/.exec(pathname);
  if (req.method === 'POST' && adminRegenMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const body = await readBody(req);
    const noteId = String(body.note_id || '').trim();
    const feedback = String(body.feedback || '').trim().slice(0, 1000);
    const revisionScope = String(body.revision_scope || 'full_note').trim();
    const strictMode = body.strict_mode !== false;

    if (!noteId) {
      sendJson(res, 400, { error: '缺少必填参数 note_id' });
      return true;
    }
    if (!feedback) {
      sendJson(res, 400, { error: '缺少必填参数 feedback' });
      return true;
    }
    if (!VALID_REGEN_SCOPES.has(revisionScope)) {
      sendJson(res, 400, {
        error: `无效的 revision_scope，仅支持：${[...VALID_REGEN_SCOPES].join(' | ')}`,
      });
      return true;
    }

    try {
      const snapshot = await getNoteLayoutIr(db, noteId);
      const patch = await callKimiFlashForRegen(noteId, snapshot.data, feedback, revisionScope);

      if (!Array.isArray(db.regenAuditLogs)) db.regenAuditLogs = [];
      db.regenAuditLogs.unshift({
        note_id: noteId,
        timestamp: new Date().toISOString(),
        feedback_text: feedback,
        revision_scope: revisionScope,
        strict_mode: strictMode,
        snapshot_source: snapshot.sourceKind,
        patch_applied: patch,
        status: 'success',
      });
      db.regenAuditLogs = db.regenAuditLogs.slice(0, 500);
      saveDb();

      sendJson(res, 200, {
        ok: true,
        snapshot_source: snapshot.sourceKind,
        patch,
        rendered: false,
      });
    } catch (err) {
      if (!Array.isArray(db.regenAuditLogs)) db.regenAuditLogs = [];
      db.regenAuditLogs.unshift({
        note_id: noteId,
        timestamp: new Date().toISOString(),
        feedback_text: feedback,
        revision_scope: revisionScope,
        strict_mode: strictMode,
        patch_applied: null,
        status: 'failed',
        error: err?.message || String(err),
      });
      db.regenAuditLogs = db.regenAuditLogs.slice(0, 500);
      saveDb();
      sendJson(res, 500, { error: err?.message || '重新生成 Patch 计算失败' });
    }
    return true;
  }

  if (req.method === 'POST' && adminXhsDispatchMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const postId = decodeURIComponent(adminXhsDispatchMatch[1]);
    const post = (db.xhsPosts || []).find((p) => p.id === postId);
    if (!post) {
      sendJson(res, 404, { error: '未找到该小红书笔记' });
      return true;
    }
    const postCreator = (db.creators || []).find((c) => c.id === post.creatorId);
    if (postCreator && !canAdminAccessOrg(currentAdmin, postCreator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权下发该机构博主笔记' });
      return true;
    }
    if (post.publishStatus === 'monitored_published') {
      sendJson(res, 400, { error: '该笔记已核销发布，无需重复下发' });
      return true;
    }
    const body = await readBody(req);
    const now = getBeijingNow().label;
    const prevStatus = post.publishStatus;
    post.publishStatus = 'ready';
    post.confirmedAt = post.confirmedAt || now;
    post.recalledAt = undefined;
    post.updatedAt = now;

    let wecomNotify = null;
    const org = postCreator?.orgId
      ? (db.organizations || []).find((o) => o.id === postCreator.orgId) || null
      : null;
    const shouldNotify =
      body.notifyWecom === true || (prevStatus !== 'ready' && body.notifyWecom !== false);
    if (postCreator && shouldNotify) {
      try {
        wecomNotify = await notifyCreatorNoteReadyWecom({ creator: postCreator, org, post, db });
        post.wecomNotify = wecomNotify;
      } catch (err) {
        wecomNotify = { sent: false, channel: 'none', note: err?.message || '企微通知发送失败' };
      }
      pushCreatorInboxNotification(postCreator, {
        type: 'post_ready',
        title: '今日小红书笔记已排好',
        content: `《${post.title}》已就绪，前往「今日笔记」一键存图复制发布。`,
        actionTarget: 'xhs',
        actionLabel: '去查看今日笔记',
        autoPopup: false,
        createdBy: currentAdmin?.displayName || currentAdmin?.username || '专属运营',
      });
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, { ok: true, post, wecomNotify, xhsPosts: scoped.xhsPosts });
    return true;
  }

  const adminXhsRateMatch = /^\/api\/admin\/xhs-posts\/([^/]+)\/rate$/.exec(pathname);
  if (req.method === 'POST' && adminXhsRateMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const postId = decodeURIComponent(adminXhsRateMatch[1]);
    const post = (db.xhsPosts || []).find((p) => p.id === postId);
    if (!post) {
      sendJson(res, 404, { error: '未找到该小红书笔记' });
      return true;
    }
    const postCreator = (db.creators || []).find((c) => c.id === post.creatorId);
    if (postCreator && !canAdminAccessOrg(currentAdmin, postCreator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权评分该机构博主笔记' });
      return true;
    }
    const body = await readBody(req);
    const grade = String(body.grade || '').trim();
    if (grade !== 'pass' && grade !== 'fail') {
      sendJson(res, 400, { error: '笔记评分等级仅支持 pass（及格）或 fail（不及格）' });
      return true;
    }
    const reason = String(body.reason || '').trim().slice(0, 500);
    if (!reason) {
      sendJson(res, 400, { error: '请填写评分原因' });
      return true;
    }
    const now = getBeijingNow().label;
    post.humanRating = {
      grade,
      reason,
      ratedBy: currentAdmin?.displayName || currentAdmin?.username || '运营',
      ratedById: currentAdmin?.id || '',
      ratedAt: now,
    };
    post.updatedAt = now;
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, { ok: true, post, xhsPosts: scoped.xhsPosts });
    return true;
  }

  // ============ Note Regeneration Request Queue (no online Hermes call) ============
  const adminXhsReqRegenMatch = /^\/api\/admin\/xhs-posts\/([^/]+)\/request-regenerate$/.exec(pathname);
  if (req.method === 'POST' && adminXhsReqRegenMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const postId = decodeURIComponent(adminXhsReqRegenMatch[1]);
    const post = (db.xhsPosts || []).find((p) => p.id === postId);
    if (!post) {
      sendJson(res, 404, { error: '未找到该小红书笔记' });
      return true;
    }
    const postCreator = (db.creators || []).find((c) => c.id === post.creatorId);
    if (postCreator && !canAdminAccessOrg(currentAdmin, postCreator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主笔记' });
      return true;
    }
    if (post.publishStatus === 'monitored_published') {
      sendJson(res, 400, { error: '已核销发布的笔记不能申请重新生成' });
      return true;
    }
    if (post.publishStatus !== 'pending_confirm') {
      sendJson(res, 400, { error: '已下发的笔记请先撤回至待下发后再申请重新生成' });
      return true;
    }
    const body = await readBody(req);
    const feedback = String(body.feedback || '').trim().slice(0, 1000);
    if (!feedback) {
      sendJson(res, 400, { error: '请先以自然语言描述这篇笔记有什么问题' });
      return true;
    }
    const now = getBeijingNow().label;
    const reviewer = currentAdmin?.displayName || currentAdmin?.username || '运营';
    if (!Array.isArray(db.regenerationQueue)) db.regenerationQueue = [];

    // Cancel prior pending request for this same post so queue stays clean
    for (const prevItem of db.regenerationQueue) {
      if (prevItem && prevItem.postId === post.id && prevItem.status === 'pending') {
        prevItem.status = 'cancelled';
        prevItem.cancelledAt = now;
        prevItem.cancelledBy = reviewer;
      }
    }

    const requestRecord = {
      requestId: makeId('regen'),
      postId: post.id,
      topicId: post.topicId || null,
      externalTopicId: String(post.externalTopicId || post.hermesMeta?.topicId || '').trim(),
      creatorId: post.creatorId,
      bloggerName: String(post.hermesMeta?.bloggerName || postCreator?.name || post.creatorId).trim(),
      previousBatchId: String(post.hermesMeta?.batchId || '').trim(),
      previousNoteId: String(post.hermesMeta?.noteId || '').trim(),
      previousNoteJsonSha256: String(post.hermesMeta?.noteJsonSha256 || '').trim(),
      feedback,
      status: 'pending',
      stage: 'queued',
      progress: 15,
      progressMessage: '已提交（非前面任务排队）；当前无常驻自动执行进程，等待后台 Hermes 领取后才会开始改稿重渲',
      requestedBy: reviewer,
      requestedById: currentAdmin?.id || '',
      requestedAt: now,
      requestedAtIso: new Date().toISOString(),
      updatedAt: now,
    };

    db.regenerationQueue.unshift(requestRecord);
    db.regenerationQueue = db.regenerationQueue.slice(0, 500);
    post.regenerationRequest = { ...requestRecord };
    post.regenerationHistory = [
      { ...requestRecord },
      ...(Array.isArray(post.regenerationHistory)
        ? post.regenerationHistory
            .filter((h) => h && h.requestId !== requestRecord.requestId)
            .map((h) =>
              h.status === 'pending'
                ? { ...h, status: 'cancelled', cancelledAt: now, cancelledBy: reviewer }
                : h
            )
        : []),
    ].slice(0, 20);
    // Requesting regeneration implicitly marks the note as failed with the operator's feedback
    post.humanRating = {
      grade: 'fail',
      reason: feedback,
      ratedBy: reviewer,
      ratedById: currentAdmin?.id || '',
      ratedAt: now,
      source: 'regeneration_request',
    };
    post.updatedAt = now;
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, { ok: true, request: requestRecord, post, xhsPosts: scoped.xhsPosts });
    return true;
  }

  const adminXhsCancelRegenMatch = /^\/api\/admin\/xhs-posts\/([^/]+)\/cancel-regenerate$/.exec(pathname);
  if (req.method === 'POST' && adminXhsCancelRegenMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const postId = decodeURIComponent(adminXhsCancelRegenMatch[1]);
    const post = (db.xhsPosts || []).find((p) => p.id === postId);
    if (!post) {
      sendJson(res, 404, { error: '未找到该小红书笔记' });
      return true;
    }
    const postCreator = (db.creators || []).find((c) => c.id === post.creatorId);
    if (postCreator && !canAdminAccessOrg(currentAdmin, postCreator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主笔记' });
      return true;
    }
    const now = getBeijingNow().label;
    const reviewer = currentAdmin?.displayName || currentAdmin?.username || '运营';
    if (Array.isArray(db.regenerationQueue)) {
      for (const item of db.regenerationQueue) {
        if (
          item &&
          item.postId === post.id &&
          (item.status === 'pending' || item.status === 'running' || item.status === 'failed')
        ) {
          item.status = 'cancelled';
          item.cancelledAt = now;
          item.cancelledBy = reviewer;
          item.updatedAt = now;
        }
      }
    }
    const cancelledReqAt =
      post.regenerationRequest?.status === 'pending' ||
      post.regenerationRequest?.status === 'running' ||
      post.regenerationRequest?.status === 'failed'
        ? post.regenerationRequest.requestedAt
        : '';
    if (
      post.regenerationRequest?.status === 'pending' ||
      post.regenerationRequest?.status === 'running' ||
      post.regenerationRequest?.status === 'failed'
    ) {
      post.regenerationRequest = {
        ...post.regenerationRequest,
        status: 'cancelled',
        cancelledAt: now,
        cancelledBy: reviewer,
        updatedAt: now,
      };
    }
    if (
      cancelledReqAt &&
      post.humanRating?.source === 'regeneration_request' &&
      post.humanRating?.ratedAt === cancelledReqAt
    ) {
      post.humanRating = null;
    }
    if (Array.isArray(post.regenerationHistory)) {
      post.regenerationHistory = post.regenerationHistory.map((h) =>
        h && h.status === 'pending'
          ? { ...h, status: 'cancelled', cancelledAt: now, cancelledBy: reviewer }
          : h
      );
    }
    post.updatedAt = now;
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, { ok: true, post, xhsPosts: scoped.xhsPosts });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/regeneration-queue') {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const statusFilter = String(urlObj.searchParams.get('status') || 'pending').trim();
    const bloggerFilter = String(urlObj.searchParams.get('bloggerId') || '').trim();
    const topicFilter = String(urlObj.searchParams.get('topicId') || '').trim();
    const creatorOrgMap = new Map((db.creators || []).map((c) => [c.id, c.orgId || 'org-individual']));
    const items = (Array.isArray(db.regenerationQueue) ? db.regenerationQueue : []).filter((item) => {
      if (!item) return false;
      const orgId = creatorOrgMap.get(item.creatorId) || 'org-individual';
      if (currentAdmin.role !== 'super_admin' && !canAdminAccessOrg(currentAdmin, orgId)) return false;
      if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (bloggerFilter && item.creatorId !== bloggerFilter) return false;
      if (topicFilter && item.topicId !== topicFilter && item.externalTopicId !== topicFilter) return false;
      return true;
    });
    sendJson(res, 200, { ok: true, items });
    return true;
  }

  const adminRegenProgressMatch = /^\/api\/admin\/regeneration-queue\/([^/]+)\/progress$/.exec(pathname);
  if (req.method === 'POST' && adminRegenProgressMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const reqId = decodeURIComponent(adminRegenProgressMatch[1]);
    const item = (Array.isArray(db.regenerationQueue) ? db.regenerationQueue : []).find(
      (x) => x && x.requestId === reqId
    );
    if (!item) {
      sendJson(res, 404, { error: '未找到该重新生成请求' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === item.creatorId);
    if (
      currentAdmin.role !== 'super_admin' &&
      creator &&
      !canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')
    ) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主请求' });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const now = getBeijingNow().label;
    const allowedStatuses = new Set(['pending', 'running', 'failed']);
    const nextStatus = String(body.status || 'running').trim();
    if (!allowedStatuses.has(nextStatus)) {
      sendJson(res, 400, { error: 'status 仅支持 pending | running | failed' });
      return true;
    }
    item.status = nextStatus;
    if (nextStatus === 'running' && !item.startedAt) {
      item.startedAt = new Date().toISOString();
    }
    if (body.stage) item.stage = String(body.stage).trim();
    if (typeof body.progress === 'number' && Number.isFinite(body.progress)) {
      item.progress = Math.max(0, Math.min(100, Math.round(body.progress)));
    }
    if (body.progressMessage !== undefined) {
      item.progressMessage = String(body.progressMessage || '').trim().slice(0, 300);
    }
    if (nextStatus === 'failed') {
      item.stage = 'failed';
      item.error = String(body.error || body.progressMessage || '后台重生成失败').trim().slice(0, 500);
    } else if (body.error === '') {
      delete item.error;
    }
    item.updatedAt = now;

    const oldPost = (db.xhsPosts || []).find((p) => p && p.id === item.postId);
    if (oldPost) {
      if (oldPost.regenerationRequest?.requestId === item.requestId) {
        oldPost.regenerationRequest = { ...item };
      }
      if (Array.isArray(oldPost.regenerationHistory)) {
        const hIdx = oldPost.regenerationHistory.findIndex((h) => h && h.requestId === item.requestId);
        if (hIdx >= 0) oldPost.regenerationHistory[hIdx] = { ...item };
      }
      oldPost.updatedAt = now;
    }
    saveDb();
    sendJson(res, 200, { ok: true, item });
    return true;
  }

  const adminRegenCompleteMatch = /^\/api\/admin\/regeneration-queue\/([^/]+)\/complete$/.exec(pathname);
  if (req.method === 'POST' && adminRegenCompleteMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const reqId = decodeURIComponent(adminRegenCompleteMatch[1]);
    const item = (Array.isArray(db.regenerationQueue) ? db.regenerationQueue : []).find(
      (x) => x && x.requestId === reqId
    );
    if (!item) {
      sendJson(res, 404, { error: '未找到该重新生成请求' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === item.creatorId);
    if (
      currentAdmin.role !== 'super_admin' &&
      creator &&
      !canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')
    ) {
      sendJson(res, 403, { error: '当前账号无权操作该机构博主请求' });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const now = getBeijingNow().label;
    item.status = 'completed';
    item.stage = 'completed';
    item.progress = 100;
    item.progressMessage = '新版本已生成并同步完成';
    item.completedAt = now;
    item.updatedAt = now;
    if (body.newNoteId) item.completedByNoteId = String(body.newNoteId).trim();
    if (body.newBatchId) item.completedByBatchId = String(body.newBatchId).trim();
    if (body.newPostId) item.completedByPostId = String(body.newPostId).trim();

    const oldPost = (db.xhsPosts || []).find((p) => p && p.id === item.postId);
    if (oldPost) {
      if (oldPost.regenerationRequest?.requestId === item.requestId) {
        oldPost.regenerationRequest = { ...item };
      }
      if (Array.isArray(oldPost.regenerationHistory)) {
        const hIdx = oldPost.regenerationHistory.findIndex((h) => h && h.requestId === item.requestId);
        if (hIdx >= 0) oldPost.regenerationHistory[hIdx] = { ...item };
      }
      oldPost.updatedAt = now;
    }
    saveDb();
    sendJson(res, 200, { ok: true, item });
    return true;
  }

  const adminXhsRecallMatch = /^\/api\/admin\/xhs-posts\/([^/]+)\/recall$/.exec(pathname);
  if (req.method === 'POST' && adminXhsRecallMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const postId = decodeURIComponent(adminXhsRecallMatch[1]);
    const post = (db.xhsPosts || []).find((p) => p.id === postId);
    if (!post) {
      sendJson(res, 404, { error: '未找到该小红书笔记' });
      return true;
    }
    const postCreator = (db.creators || []).find((c) => c.id === post.creatorId);
    if (postCreator && !canAdminAccessOrg(currentAdmin, postCreator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权撤回该机构博主笔记' });
      return true;
    }
    if (post.publishStatus === 'monitored_published') {
      sendJson(res, 400, { error: '该笔记已核销发布，无法撤回草稿箱' });
      return true;
    }
    if (post.publishStatus !== 'ready' && post.publishStatus !== 'claimed') {
      sendJson(res, 400, { error: '当前笔记尚未下发，无需撤回' });
      return true;
    }
    const now = getBeijingNow().label;
    post.publishStatus = 'pending_confirm';
    post.confirmedAt = undefined;
    post.claimedAt = undefined;
    post.recalledAt = now;
    post.opsReview = undefined;
    post.updatedAt = now;
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, { ok: true, post, xhsPosts: scoped.xhsPosts });
    return true;
  }

  const adminXhsDeleteMatch = /^\/api\/admin\/xhs-posts\/([^/]+)$/.exec(pathname);
  if (req.method === 'DELETE' && adminXhsDeleteMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const postId = decodeURIComponent(adminXhsDeleteMatch[1]);
    const idx = (db.xhsPosts || []).findIndex((p) => p.id === postId);
    if (idx === -1) {
      sendJson(res, 404, { error: '未找到该小红书笔记' });
      return true;
    }
    const post = db.xhsPosts[idx];
    const postCreator = (db.creators || []).find((c) => c.id === post.creatorId);
    if (postCreator && !canAdminAccessOrg(currentAdmin, postCreator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权删除该机构博主笔记' });
      return true;
    }
    if (post.publishStatus === 'monitored_published') {
      sendJson(res, 400, { error: '已发布的笔记不能删除' });
      return true;
    }
    if (post.publishStatus !== 'pending_confirm') {
      sendJson(res, 400, { error: '已下发的笔记请先撤回至待下发后再删除' });
      return true;
    }
    db.xhsPosts.splice(idx, 1);
    if (Array.isArray(db.regenerationQueue)) {
      const nowDel = getBeijingNow().label;
      for (const item of db.regenerationQueue) {
        if (item && item.postId === postId && item.status === 'pending') {
          item.status = 'cancelled';
          item.cancelledAt = nowDel;
          item.cancelledBy = currentAdmin?.displayName || currentAdmin?.username || '运营';
        }
      }
    }
    if (post.sourceType === 'hermes_outbox') {
      db.deletedHermesNoteIds = Array.isArray(db.deletedHermesNoteIds)
        ? db.deletedHermesNoteIds
        : [];
      const extKey = String(post.hermesMeta?.externalNoteKey || '').trim();
      const extNoteId = String(post.hermesMeta?.noteId || '').trim();
      if (extKey && !db.deletedHermesNoteIds.includes(extKey)) {
        db.deletedHermesNoteIds.push(extKey);
      } else if (extNoteId && !db.deletedHermesNoteIds.includes(extNoteId)) {
        db.deletedHermesNoteIds.push(extNoteId);
      }
    }
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, { ok: true, deletedId: postId, xhsPosts: scoped.xhsPosts });
    return true;
  }

  const adminXhsPatchMatch = /^\/api\/admin\/xhs-posts\/([^/]+)$/.exec(pathname);
  if (req.method === 'PATCH' && adminXhsPatchMatch) {
    if (!requirePlatformOps(currentAdmin, res, db)) return true;
    const postId = decodeURIComponent(adminXhsPatchMatch[1]);
    const post = (db.xhsPosts || []).find((p) => p.id === postId);
    if (!post) {
      sendJson(res, 404, { error: '未找到该小红书内容' });
      return true;
    }
    const creator = (db.creators || []).find((c) => c.id === post.creatorId) || null;
    if (creator && !canAdminAccessOrg(currentAdmin, creator.orgId || 'org-individual')) {
      sendJson(res, 403, { error: '当前账号无权修改该机构博主笔记' });
      return true;
    }
    const org = creator?.orgId
      ? (db.organizations || []).find((o) => o.id === creator.orgId) || null
      : null;
    const body = await readBody(req);
    const now = getBeijingNow().label;
    const prevStatus = post.publishStatus;
    let wecomNotify = null;

    if (typeof body.publishedNoteUrl === 'string') {
      const rawLink = body.publishedNoteUrl.trim();
      const linkMatch = rawLink.match(/https?:\/\/[^\s"'<>，,。)）】\]]+/i);
      if (linkMatch) {
        post.publishedNoteUrl = linkMatch[0];
      } else if (rawLink === '') {
        post.publishedNoteUrl = undefined;
      }
    }
    if (typeof body.reviewNote === 'string') {
      post.reviewNote = body.reviewNote.trim();
    }
    if (
      body.title !== undefined ||
      body.body !== undefined ||
      body.tags !== undefined ||
      body.pinnedComment !== undefined ||
      body.selectedSkinId !== undefined
    ) {
      if (post.publishStatus === 'monitored_published') {
        sendJson(res, 400, { error: '已核销发布的笔记不可修改文案或皮肤' });
        return true;
      }
      if (typeof body.title === 'string') {
        const nextTitle = body.title.trim();
        if (!nextTitle) {
          sendJson(res, 400, { error: '笔记标题不能为空' });
          return true;
        }
        post.title = nextTitle;
      }
      if (typeof body.body === 'string') {
        post.body = body.body.trim();
        post.bodyMode = post.body ? 'full' : 'zero_body';
      }
      if (body.tags !== undefined) {
        const rawTags = Array.isArray(body.tags)
          ? body.tags
          : String(body.tags || '').split(/[,，、\s\n]+/);
        post.tags = [
          ...new Set(
            rawTags
              .map((t) => cleanKeywordToken(t))
              .filter(Boolean)
              .map((t) => `#${t}`)
          ),
        ].slice(0, 15);
      }
      if (typeof body.pinnedComment === 'string') {
        post.commentFlywheel = {
          ...(post.commentFlywheel || { quickReplies: [] }),
          pinnedComment: body.pinnedComment.trim(),
        };
      }
      if (typeof body.selectedSkinId === 'string' && body.selectedSkinId.trim()) {
        const requestedSkinId = body.selectedSkinId.trim();
        const creatorSkins = Array.isArray(creator?.lockedSkins) ? creator.lockedSkins : [];
        const matchedSkin = creatorSkins.find((s) => s.skinId === requestedSkinId) || null;
        const fallbackPreset = STAGE0_NATIVE_SKIN_SET.has(requestedSkinId)
          ? { skinId: requestedSkinId, nativeSkinType: requestedSkinId, name: requestedSkinId }
          : null;
        const resolvedSkin = matchedSkin || fallbackPreset;
        if (!resolvedSkin) {
          sendJson(res, 400, { error: `该皮肤 ${requestedSkinId} 不在账号已锁定的轻皮肤列表中` });
          return true;
        }
        post.selectedSkinId = resolvedSkin.skinId;
        post.selectedNativeSkinType = resolvedSkin.nativeSkinType;
        post.activeSkin = resolvedSkin;
        if (post.hermesMeta && typeof post.hermesMeta === 'object') {
          post.hermesMeta.visualTemplate = resolvedSkin.nativeSkinType;
        }
      }
    }
    if (body.publishStatus) {
      if (body.publishStatus === 'pending_confirm') {
        if (post.publishStatus === 'monitored_published') {
          sendJson(res, 400, { error: '该笔记已核销发布，无法撤回草稿箱' });
          return true;
        }
        post.publishStatus = 'pending_confirm';
        post.confirmedAt = undefined;
        post.claimedAt = undefined;
        post.recalledAt = now;
        post.opsReview = undefined;
      } else if (body.publishStatus === 'monitored_published') {
        post.publishStatus = 'monitored_published';
        post.monitoredPublishedAt = now;
        post.publishedAt = post.publishedAt || new Date().toISOString();
        post.verifiedBy = post.publishedNoteUrl ? 'ops_manual_link' : 'ops_manual';
      } else if (body.publishStatus === 'ready') {
        post.publishStatus = 'ready';
        post.confirmedAt = post.confirmedAt || now;
        post.recalledAt = undefined;
        const shouldNotify =
          body.notifyWecom === true || (prevStatus !== 'ready' && body.notifyWecom !== false);
        if (creator && shouldNotify) {
          try {
            wecomNotify = await notifyCreatorNoteReadyWecom({ creator, org, post, db });
            post.wecomNotify = wecomNotify;
          } catch (err) {
            wecomNotify = { sent: false, channel: 'none', note: err?.message || '企微通知发送失败' };
          }
          pushCreatorInboxNotification(creator, {
            type: 'post_ready',
            title: '今日小红书笔记已排好',
            content: `《${post.title}》已就绪，前往「今日笔记」一键存图复制发布。`,
            actionTarget: 'xhs',
            actionLabel: '去查看今日笔记',
            autoPopup: false,
            createdBy: currentAdmin?.displayName || currentAdmin?.username || '专属运营',
          });
        }
      } else {
        post.publishStatus = body.publishStatus;
      }
    }

    post.updatedAt = now;
    saveDb();
    const scoped = filterScopedDataForAdmin(db, currentAdmin);
    sendJson(res, 200, {
      ok: true,
      post,
      wecomNotify,
      nextPostQueued: false,
      nextPost: null,
      xhsPosts: scoped.xhsPosts,
      creators: scoped.creators.map((c) => enrichCreatorForAdmin(c, db)),
    });
    return true;
  }

  return false;
}
