import { removeCreatorFromAllMpBindings } from './mpBindingService.mjs';

export function findOrganizationByQuery(organizations = [], query = '') {
  const list = Array.isArray(organizations) ? organizations.filter(Boolean) : [];
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    return { status: 'empty', org: null, matchType: null, matches: [] };
  }
  const qLower = trimmed.toLowerCase();

  const exactName = list.filter((o) => String(o.orgName || '').trim().toLowerCase() === qLower);
  if (exactName.length === 1) {
    return { status: 'matched', org: exactName[0], matchType: 'exact_name', matches: exactName };
  }
  if (exactName.length > 1) {
    return { status: 'ambiguous', org: null, matchType: null, matches: exactName };
  }

  const exactId = list.filter((o) => String(o.id || '').trim().toLowerCase() === qLower);
  if (exactId.length === 1) {
    return { status: 'matched', org: exactId[0], matchType: 'id', matches: exactId };
  }

  const exactInvite = list.filter(
    (o) => String(o.inviteToken || '').trim().toLowerCase() === qLower
  );
  if (exactInvite.length === 1) {
    return { status: 'matched', org: exactInvite[0], matchType: 'invite_token', matches: exactInvite };
  }
  if (exactInvite.length > 1) {
    return { status: 'ambiguous', org: null, matchType: null, matches: exactInvite };
  }

  const partialMatches = list.filter((o) =>
    String(o.orgName || '').trim().toLowerCase().includes(qLower)
  );
  if (partialMatches.length === 1) {
    return {
      status: 'matched',
      org: partialMatches[0],
      matchType: 'partial_name',
      matches: partialMatches,
    };
  }
  if (partialMatches.length > 1) {
    return { status: 'ambiguous', org: null, matchType: null, matches: partialMatches };
  }

  return { status: 'not_found', org: null, matchType: null, matches: [] };
}

export function collectOrgResetPlan(db, org) {
  if (!db || !org || !org.id) {
    throw new Error('缺少有效的数据库或机构对象');
  }
  const orgId = org.id;

  const matchedCreators = (db.creators || []).filter((c) => {
    if (!c || c.accountType === 'platform_ai') return false;
    if (c.orgId === orgId) return true;
    if (c.orgRemovedNotice?.orgId === orgId) return true;
    if (orgId === 'org-individual' && !c.orgId && c.accountType === 'individual') return true;
    return false;
  });

  const creatorIdSet = new Set(matchedCreators.map((c) => c.id));

  const keptAdminUsers = (db.adminUsers || [])
    .filter((u) => Array.isArray(u?.allowedOrgIds) && u.allowedOrgIds.includes(orgId))
    .map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName || u.username,
      role: u.role || 'operator',
    }));

  const mpBindings = db.mpBindings && typeof db.mpBindings === 'object' ? db.mpBindings : {};
  const mpBindingKeys = Object.entries(mpBindings)
    .filter(([, cid]) => creatorIdSet.has(cid))
    .map(([key]) => key);

  const wecomBindings =
    db.wecomBindings && typeof db.wecomBindings === 'object' ? db.wecomBindings : {};
  const wecomBindingKeys = Object.entries(wecomBindings)
    .filter(([, cid]) => creatorIdSet.has(cid))
    .map(([key]) => key);

  const microTasks = (db.microTasks || []).filter(
    (t) => t && (creatorIdSet.has(t.creatorId) || t.orgId === orgId)
  );
  const xhsPosts = (db.xhsPosts || []).filter(
    (p) => p && (creatorIdSet.has(p.creatorId) || p.orgId === orgId)
  );
  const tasks = (db.tasks || []).filter(
    (t) => t && (creatorIdSet.has(t.creatorId) || t.orgId === orgId)
  );
  const contentTopics = (db.contentTopics || []).filter(
    (t) => t && (t.orgId === orgId || creatorIdSet.has(t.creatorId))
  );
  const adCampaigns = (db.adCampaigns || []).filter((c) => c && c.orgId === orgId);
  const externalViralPool = (db.externalViralPool || []).filter(
    (v) => v && (v.orgId === orgId || creatorIdSet.has(v.creatorId))
  );
  const reviewLearningSamples = (db.reviewLearningSamples || []).filter(
    (s) => s && (creatorIdSet.has(s.creatorId) || s.orgId === orgId)
  );

  const commentInsightsCount = Array.isArray(org.commentInsights) ? org.commentInsights.length : 0;
  const hasContract = Boolean(org.contract && typeof org.contract === 'object');
  const hasWecomPushState = Boolean(
    org.wecomConfig &&
      (org.wecomConfig.lastMorningPushDate ||
        org.wecomConfig.lastEveningPushDate ||
        org.wecomConfig.lastPushPreview ||
        org.wecomConfig.lastPushAt)
  );

  const summary = {
    org: {
      id: org.id,
      orgName: org.orgName,
      inviteToken: org.inviteToken || '',
      orgType: org.orgType === 'mcn' ? 'mcn' : 'enterprise_kos',
    },
    keptAdminUsers,
    creators: matchedCreators.map((c) => ({
      id: c.id,
      name: c.name,
      loginAccount: c.loginAccount || '',
      onboardingStatus: c.onboardingStatus || 'active',
      orgAdmissionStatus: c.orgAdmissionStatus || 'approved',
      matchedByRemovedNotice: c.orgId !== orgId && c.orgRemovedNotice?.orgId === orgId,
      mpBound: mpBindingKeys.some((k) => mpBindings[k] === c.id) || Boolean(c.mpBound),
      wecomBound:
        Boolean(c.wecomUserId) || wecomBindingKeys.some((k) => wecomBindings[k] === c.id),
    })),
    counts: {
      creators: matchedCreators.length,
      mpBindings: mpBindingKeys.length,
      wecomBindings: wecomBindingKeys.length,
      microTasks: microTasks.length,
      xhsPosts: xhsPosts.length,
      tasks: tasks.length,
      contentTopics: contentTopics.length,
      adCampaigns: adCampaigns.length,
      externalViralPool: externalViralPool.length,
      reviewLearningSamples: reviewLearningSamples.length,
      commentInsights: commentInsightsCount,
    },
    willResetContractStats: hasContract,
    willResetWecomPushState: hasWecomPushState,
  };

  return {
    orgId,
    creatorIdSet,
    mpBindingKeys,
    wecomBindingKeys,
    topicIds: contentTopics.map((t) => t.id),
    summary,
  };
}

export function resetOrganizationData(db, org, { dryRun = false } = {}) {
  const plan = collectOrgResetPlan(db, org);
  if (dryRun) {
    return { dryRun: true, summary: plan.summary };
  }

  const { orgId, creatorIdSet, mpBindingKeys, wecomBindingKeys } = plan;

  if (Array.isArray(db.creators)) {
    db.creators = db.creators.filter((c) => !c || !creatorIdSet.has(c.id));
  }

  if (!db.mpBindings || typeof db.mpBindings !== 'object') {
    db.mpBindings = {};
  } else {
    for (const key of mpBindingKeys) {
      delete db.mpBindings[key];
    }
  }
  for (const cid of creatorIdSet) {
    removeCreatorFromAllMpBindings(db, cid);
  }
  if (Array.isArray(db.creatorTopicPitches)) {
    db.creatorTopicPitches = db.creatorTopicPitches.filter(
      (p) => !(p && (creatorIdSet.has(p.creatorId) || p.orgId === orgId))
    );
  }

  if (!db.wecomBindings || typeof db.wecomBindings !== 'object') {
    db.wecomBindings = {};
  } else {
    for (const key of wecomBindingKeys) {
      delete db.wecomBindings[key];
    }
  }

  if (Array.isArray(db.microTasks)) {
    db.microTasks = db.microTasks.filter(
      (t) => !(t && (creatorIdSet.has(t.creatorId) || t.orgId === orgId))
    );
  }
  if (Array.isArray(db.xhsPosts)) {
    db.xhsPosts = db.xhsPosts.filter(
      (p) => !(p && (creatorIdSet.has(p.creatorId) || p.orgId === orgId))
    );
  }
  if (Array.isArray(db.tasks)) {
    db.tasks = db.tasks.filter(
      (t) => !(t && (creatorIdSet.has(t.creatorId) || t.orgId === orgId))
    );
  }
  if (Array.isArray(db.contentTopics)) {
    db.contentTopics = db.contentTopics.filter(
      (t) => !(t && (t.orgId === orgId || creatorIdSet.has(t.creatorId)))
    );
  }
  if (Array.isArray(db.adCampaigns)) {
    db.adCampaigns = db.adCampaigns.filter((c) => !(c && c.orgId === orgId));
  }
  if (Array.isArray(db.externalViralPool)) {
    db.externalViralPool = db.externalViralPool.filter(
      (v) => !(v && (v.orgId === orgId || creatorIdSet.has(v.creatorId)))
    );
  }
  if (Array.isArray(db.reviewLearningSamples)) {
    db.reviewLearningSamples = db.reviewLearningSamples.filter(
      (s) => !(s && (creatorIdSet.has(s.creatorId) || s.orgId === orgId))
    );
  }

  org.commentInsights = [];

  if (org.contract && typeof org.contract === 'object') {
    const monthlyPool = Number(org.contract.monthlyTokenPool);
    if (Number.isFinite(monthlyPool)) {
      org.contract.remainingTokenPool = monthlyPool;
    }
    org.contract.monthlyGmvEstimate = 0;
  }

  if (org.wecomConfig && typeof org.wecomConfig === 'object') {
    org.wecomConfig.lastMorningPushDate = '';
    org.wecomConfig.lastEveningPushDate = '';
    org.wecomConfig.lastPushPreview = '';
    org.wecomConfig.lastPushAt = '';
  }

  return { dryRun: false, summary: plan.summary };
}
