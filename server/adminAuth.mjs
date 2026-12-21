import crypto from 'node:crypto';
import { getAdminJwtSecret } from './env.mjs';

const TOKEN_TTL_MS = 7 * 24 * 3600 * 1000; // 7 days

function base64UrlEncode(input) {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input) {
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain || ''), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(plain, stored) {
  if (!plain || !stored || typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(String(plain), salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signAdminToken(adminUser) {
  const now = Date.now();
  const payloadObj = {
    typ: 'admin',
    id: adminUser.id,
    username: adminUser.username,
    displayName: adminUser.displayName,
    role: adminUser.role || 'operator',
    iat: now,
    exp: now + TOKEN_TTL_MS,
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const sig = crypto
    .createHmac('sha256', getAdminJwtSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyAdminToken(authHeader) {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const trimmed = authHeader.trim();
  const token = trimmed.startsWith('Bearer ') ? trimmed.slice(7).trim() : trimmed;
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expected = crypto
    .createHmac('sha256', getAdminJwtSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payload));
    if (!parsed?.id || !parsed?.username) return null;
    if (parsed.typ !== 'admin' || parsed.openid) return null;
    if (!Number.isFinite(Number(parsed.exp)) || Date.now() > Number(parsed.exp)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function sanitizeAdminUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName || u.username,
    role: u.role || 'operator',
    allowedOrgIds: Array.isArray(u.allowedOrgIds) ? u.allowedOrgIds : [],
    canOperateWorkspace: Boolean(u.canOperateWorkspace),
    createdAt: u.createdAt || '',
  };
}

export function isOrgManager(adminUser) {
  return adminUser?.role === 'org_manager';
}

export function isMcnWorkspaceManager(adminUser, db = null) {
  if (!adminUser || adminUser.role !== 'org_manager' || !adminUser.canOperateWorkspace) {
    return false;
  }
  const allowed = Array.isArray(adminUser.allowedOrgIds)
    ? adminUser.allowedOrgIds.filter(Boolean)
    : [];
  if (allowed.length === 0) return false;
  if (!db) return true;
  return (db.organizations || []).some(
    (o) =>
      allowed.includes(o.id) &&
      (o.orgType === 'mcn' || Boolean(o.mcnFeatures?.allowDualRolePortal))
  );
}

export function canOperateWorkspace(adminUser, db = null) {
  if (!adminUser) return false;
  if (adminUser.role === 'super_admin' || adminUser.role === 'operator') return true;
  if (adminUser.role !== 'org_manager') return false;
  if (!adminUser.canOperateWorkspace) return false;
  if (!db) return true;
  const allowed = Array.isArray(adminUser.allowedOrgIds)
    ? adminUser.allowedOrgIds.filter(Boolean)
    : [];
  if (allowed.length === 0) return false;
  return (db.organizations || []).some(
    (o) =>
      allowed.includes(o.id) &&
      (o.orgType === 'mcn' || Boolean(o.mcnFeatures?.allowDualRolePortal))
  );
}

export function canAdminAccessOrg(adminUser, orgId) {
  if (!adminUser || adminUser.role === 'super_admin') return true;
  const allowed = Array.isArray(adminUser.allowedOrgIds)
    ? adminUser.allowedOrgIds.filter(Boolean)
    : [];
  if (adminUser.role === 'org_manager') {
    if (allowed.length === 0) return false;
    return Boolean(orgId) && allowed.includes(orgId);
  }
  if (allowed.length === 0) return true;
  const normalizedOrgId = orgId || 'org-individual';
  return allowed.includes(normalizedOrgId);
}

const DEFAULT_CREATOR_ACCOUNTS = {
  'c-1': 'xiaoman',
  'c-2': 'aye',
  'c-3': 'suhe',
  'c-4': 'xuqing',
};

export function ensureCreatorDefaults(creator, db, usedAccountsSet = null) {
  if (!creator || creator.accountType === 'platform_ai') return false;
  let mutated = false;

  const usedAccounts =
    usedAccountsSet ||
    new Set(
      (db?.creators || [])
        .filter((c) => c && c.id !== creator.id)
        .map((c) => String(c.loginAccount || '').trim().toLowerCase())
        .filter(Boolean)
    );

  if (!creator.loginAccount) {
    let base =
      DEFAULT_CREATOR_ACCOUNTS[creator.id] ||
      String(creator.contactInfo || '').replace(/\s+/g, '') ||
      `user${creator.bindPin || String(Date.now()).slice(-4)}`;
    base = base.toLowerCase();
    let candidate = base;
    let suffix = 1;
    while (usedAccounts.has(candidate)) {
      candidate = `${base}${suffix}`;
      suffix += 1;
    }
    creator.loginAccount = candidate;
    usedAccounts.add(candidate);
    mutated = true;
  } else {
    usedAccounts.add(String(creator.loginAccount).trim().toLowerCase());
  }

  if (!creator.loginPassword) {
    creator.loginPassword = '123456';
    mutated = true;
  }
  if (!creator.loginPasswordHash) {
    creator.loginPasswordHash = hashPassword(creator.loginPassword);
    mutated = true;
  }

  if (!creator._manualColdStartV9) {
    creator.defaultReviewMode = 'manual';
    creator._manualColdStartV9 = true;
    mutated = true;
  }

  if (!creator.onboardingStatus) {
    creator.onboardingStatus = 'active';
    mutated = true;
  }

  if (creator.entryType !== 'individual' && creator.entryType !== 'org') {
    creator.entryType =
      creator.accountType === 'org_member' ||
      (creator.orgId && creator.orgId !== 'org-individual')
        ? 'org'
        : 'individual';
    mutated = true;
  }

  return mutated;
}

export function ensureAccountsAndManualDefaults(db, nowStr) {
  let mutated = false;

  if (!Array.isArray(db.adminUsers) || db.adminUsers.length === 0) {
    db.adminUsers = [
      {
        id: 'adm-root',
        username: 'admin',
        displayName: '主理人管理员',
        role: 'super_admin',
        passwordHash: hashPassword('showme2026'),
        createdAt: nowStr,
      },
    ];
    mutated = true;
  }

  if (!Array.isArray(db.reviewLearningSamples)) {
    db.reviewLearningSamples = [];
    mutated = true;
  }

  const usedAccounts = new Set(
    (db.creators || [])
      .map((c) => String(c.loginAccount || '').trim().toLowerCase())
      .filter(Boolean)
  );

  for (const c of db.creators || []) {
    if (ensureCreatorDefaults(c, db, usedAccounts)) {
      mutated = true;
    }
  }

  const cleanSpeechText = (val) => {
    let s = String(val || '').trim();
    for (let i = 0; i < 3; i += 1) {
      s = s.replace(
        /([\u4e00-\u9fa5，。！？、；：（）「」])\s+([\u4e00-\u9fa5，。！？、；：（）「」])/g,
        '$1$2'
      );
    }
    return s.replace(/\s{2,}/g, ' ').trim();
  };

  for (const mt of db.microTasks || []) {
    // CRITICAL: Never coerce persona_discovery tasks back to manual review on startup
    if (mt.taskKind === 'persona_discovery') {
      continue;
    }
    if (!mt._manualAllV10 || mt.reviewRule?.mode !== 'manual') {
      mt.reviewRule = {
        mode: 'manual',
        criteriaPrompt:
          mt.reviewRule?.criteriaPrompt ||
          '人工核验实拍图清晰真实、口语/文字包含具体体验细节后通过。',
        mustContainAny: Array.isArray(mt.reviewRule?.mustContainAny)
          ? mt.reviewRule.mustContainAny
          : [],
      };
      mt._manualColdStartV9 = true;
      mt._manualAllV10 = true;
      mutated = true;
    }
    if (mt.status === 'rejected' && mt.reviewResult?.statusText) {
      const cleaned = cleanSpeechText(mt.reviewResult.statusText);
      if (cleaned !== mt.reviewResult.statusText) {
        mt.reviewResult.statusText = cleaned;
        mutated = true;
      }
    }
    if (mt.status === 'approved' && mt.reviewResult && mt.reviewResult.statusText === '审核通过') {
      mt.reviewResult.statusText = '已审核通过';
      mutated = true;
    }
  }

  // v11 migration: demote legacy unconfirmed placeholder posts to pending_confirm & clamp unconfirmed titles <= 20 chars
  for (const post of db.xhsPosts || []) {
    if (
      post.publishStatus === 'ready' &&
      !post.confirmedAt &&
      !post.claimedAt &&
      !post.monitoredPublishedAt
    ) {
      post.publishStatus = 'pending_confirm';
      mutated = true;
    }
    if (post.publishStatus === 'pending_confirm' && typeof post.title === 'string') {
      const chars = [...post.title.trim()];
      if (chars.length > 20) {
        post.title = chars
          .slice(0, 20)
          .join('')
          .replace(/[，,、：:｜|\-—\s]+$/, '')
          .trim();
        mutated = true;
      }
    }
  }

  return mutated;
}
