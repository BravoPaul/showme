import crypto from 'node:crypto';
import { HttpError } from '../utils/http.mjs';
import { getBeijingNow } from '../utils/time.mjs';

export const DEFAULT_MAX_ACCOUNTS_PER_OPENID = 10;

function computeSubjectCode(openid) {
  const hash = crypto
    .createHash('sha256')
    .update(String(openid || '').trim())
    .digest('hex')
    .toUpperCase();
  return `#W${hash.slice(0, 4)}`;
}

function maskOpenId(openid) {
  const s = String(openid || '').trim();
  if (!s) return '';
  if (s.length <= 10) return s;
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

function isDemoOpenId(openid) {
  return String(openid || '').startsWith('mp-demo-');
}

function ensureMpUsersMap(db) {
  if (!db.mpUsers || typeof db.mpUsers !== 'object') {
    db.mpUsers = {};
  }
  return db.mpUsers;
}

function ensureMpBindingsMap(db) {
  if (!db.mpBindings || typeof db.mpBindings !== 'object') {
    db.mpBindings = {};
  }
  return db.mpBindings;
}

export function ensureMpUser(db, openid) {
  const cleanOpenId = String(openid || '').trim();
  if (!cleanOpenId) return null;
  const mpUsers = ensureMpUsersMap(db);
  if (!mpUsers[cleanOpenId] || typeof mpUsers[cleanOpenId] !== 'object') {
    mpUsers[cleanOpenId] = {
      openid: cleanOpenId,
      subjectCode: computeSubjectCode(cleanOpenId),
      creatorIds: [],
      activeCreatorId: '',
      wechatFriendAdded: false,
      wechatFriendAddedAt: '',
      wecomUserId: '',
      wecomExternalUserId: '',
      wecomMobile: '',
      updatedAt: getBeijingNow().label,
    };
  }
  const u = mpUsers[cleanOpenId];
  u.openid = cleanOpenId;
  if (!u.subjectCode) u.subjectCode = computeSubjectCode(cleanOpenId);
  if (!Array.isArray(u.creatorIds)) u.creatorIds = [];
  u.creatorIds = [...new Set(u.creatorIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (typeof u.activeCreatorId !== 'string') u.activeCreatorId = '';
  return u;
}

export function getMpUser(db, openid) {
  const cleanOpenId = String(openid || '').trim();
  if (!cleanOpenId) return null;
  const entry = db?.mpUsers?.[cleanOpenId];
  return entry && typeof entry === 'object' ? entry : null;
}

function syncWechatFieldsFromCreatorToUser(mpUser, creator) {
  if (!mpUser || !creator) return false;
  let changed = false;
  if (creator.wechatFriendAdded === true && mpUser.wechatFriendAdded !== true) {
    mpUser.wechatFriendAdded = true;
    mpUser.wechatFriendAddedAt = creator.wechatFriendAddedAt || getBeijingNow().label;
    changed = true;
  }
  if (String(creator.wecomUserId || '').trim() && !String(mpUser.wecomUserId || '').trim()) {
    mpUser.wecomUserId = String(creator.wecomUserId).trim();
    changed = true;
  }
  if (
    String(creator.wecomExternalUserId || '').trim() &&
    !String(mpUser.wecomExternalUserId || '').trim()
  ) {
    mpUser.wecomExternalUserId = String(creator.wecomExternalUserId).trim();
    changed = true;
  }
  if (String(creator.wecomMobile || '').trim() && !String(mpUser.wecomMobile || '').trim()) {
    mpUser.wecomMobile = String(creator.wecomMobile).trim();
    changed = true;
  }
  return changed;
}

function syncWechatFieldsFromUserToCreator(mpUser, creator) {
  if (!mpUser || !creator) return false;
  let changed = false;
  if (mpUser.wechatFriendAdded === true && creator.wechatFriendAdded !== true) {
    creator.wechatFriendAdded = true;
    creator.wechatFriendAddedAt = mpUser.wechatFriendAddedAt || getBeijingNow().label;
    changed = true;
  }
  if (String(mpUser.wecomUserId || '').trim() && !String(creator.wecomUserId || '').trim()) {
    creator.wecomUserId = String(mpUser.wecomUserId).trim();
    changed = true;
  }
  if (
    String(mpUser.wecomExternalUserId || '').trim() &&
    !String(creator.wecomExternalUserId || '').trim()
  ) {
    creator.wecomExternalUserId = String(mpUser.wecomExternalUserId).trim();
    changed = true;
  }
  if (String(mpUser.wecomMobile || '').trim() && !String(creator.wecomMobile || '').trim()) {
    creator.wecomMobile = String(mpUser.wecomMobile).trim();
    changed = true;
  }
  return changed;
}

/**
 * Idempotent migration from legacy 1:1 `db.mpBindings` into 1:N `db.mpUsers`.
 * Mirrors `activeCreatorId` back into `db.mpBindings[openid]` for full backward compatibility.
 */
export function migrateMpBindingsToMpUsers(db) {
  if (!db || typeof db !== 'object') return false;
  const hadMpUsers = Boolean(db.mpUsers && typeof db.mpUsers === 'object');
  const mpUsers = ensureMpUsersMap(db);
  const mpBindings = ensureMpBindingsMap(db);
  const creators = Array.isArray(db.creators) ? db.creators : [];
  const creatorById = new Map(creators.filter(Boolean).map((c) => [c.id, c]));
  let mutated = !hadMpUsers;

  for (const [openid, creatorId] of Object.entries(mpBindings)) {
    const cid = String(creatorId || '').trim();
    if (!openid || !cid) continue;
    const creator = creatorById.get(cid);
    const existed = Boolean(mpUsers[openid]);
    const u = ensureMpUser(db, openid);
    if (!existed) mutated = true;
    if (!u.creatorIds.includes(cid)) {
      u.creatorIds.push(cid);
      mutated = true;
    }
    if (!u.activeCreatorId) {
      u.activeCreatorId = cid;
      mutated = true;
    }
    if (creator && syncWechatFieldsFromCreatorToUser(u, creator)) {
      mutated = true;
    }
  }

  for (const [openid, u] of Object.entries(mpUsers)) {
    if (!u || typeof u !== 'object') continue;
    if (!u.subjectCode) {
      u.subjectCode = computeSubjectCode(openid);
      mutated = true;
    }
    if (!Array.isArray(u.creatorIds)) {
      u.creatorIds = [];
      mutated = true;
    }
    const validIds = u.creatorIds.filter((cid) => creatorById.has(cid));
    if (validIds.length !== u.creatorIds.length) {
      u.creatorIds = validIds;
      mutated = true;
    }
    for (const cid of u.creatorIds) {
      const c = creatorById.get(cid);
      if (c && syncWechatFieldsFromCreatorToUser(u, c)) {
        mutated = true;
      }
    }
    for (const cid of u.creatorIds) {
      const c = creatorById.get(cid);
      if (c && syncWechatFieldsFromUserToCreator(u, c)) {
        mutated = true;
      }
    }
    if (u.activeCreatorId && !validIds.includes(u.activeCreatorId)) {
      u.activeCreatorId = validIds[0] || '';
      mutated = true;
    } else if (!u.activeCreatorId && validIds.length > 0) {
      u.activeCreatorId = validIds[0];
      mutated = true;
    }
    if (u.activeCreatorId && mpBindings[openid] !== u.activeCreatorId) {
      mpBindings[openid] = u.activeCreatorId;
      mutated = true;
    }
  }

  return mutated;
}

export function getRealBoundOpenIdForCreator(db, creatorId) {
  const cid = String(creatorId || '').trim();
  if (!cid) return '';
  const mpUsers = db?.mpUsers;
  if (mpUsers && typeof mpUsers === 'object') {
    for (const [openid, u] of Object.entries(mpUsers)) {
      if (isDemoOpenId(openid)) continue;
      if (Array.isArray(u?.creatorIds) && u.creatorIds.includes(cid)) {
        return openid;
      }
    }
  }
  const bindings = db?.mpBindings || {};
  for (const [openid, boundCid] of Object.entries(bindings)) {
    if (boundCid === cid && !isDemoOpenId(openid)) {
      return openid;
    }
  }
  return '';
}

export function getOpenIdForCreatorIncludingDemo(db, creatorId) {
  const real = getRealBoundOpenIdForCreator(db, creatorId);
  if (real) return real;
  const cid = String(creatorId || '').trim();
  if (!cid) return '';
  const mpUsers = db?.mpUsers;
  if (mpUsers && typeof mpUsers === 'object') {
    for (const [openid, u] of Object.entries(mpUsers)) {
      if (Array.isArray(u?.creatorIds) && u.creatorIds.includes(cid)) {
        return openid;
      }
    }
  }
  const bindings = db?.mpBindings || {};
  for (const [openid, boundCid] of Object.entries(bindings)) {
    if (boundCid === cid) return openid;
  }
  return '';
}

export function listBoundCreatorsForOpenId(db, openid) {
  const cleanOpenId = String(openid || '').trim();
  if (!cleanOpenId) return [];
  const creators = Array.isArray(db?.creators) ? db.creators : [];
  const creatorById = new Map(creators.filter(Boolean).map((c) => [c.id, c]));
  const ids = new Set();

  const u = getMpUser(db, cleanOpenId);
  if (u && Array.isArray(u.creatorIds)) {
    const cleaned = u.creatorIds.filter((cid) => creatorById.has(cid));
    if (cleaned.length !== u.creatorIds.length) {
      u.creatorIds = cleaned;
    }
    for (const cid of cleaned) ids.add(cid);
  }
  const legacyCid = db?.mpBindings?.[cleanOpenId];
  if (legacyCid && creatorById.has(legacyCid)) {
    ids.add(legacyCid);
  }
  return [...ids].map((cid) => creatorById.get(cid)).filter(Boolean);
}

export function getActiveCreatorForOpenId(db, openid) {
  const cleanOpenId = String(openid || '').trim();
  if (!cleanOpenId) return null;
  const boundCreators = listBoundCreatorsForOpenId(db, cleanOpenId);
  if (boundCreators.length === 0) return null;

  const u = getMpUser(db, cleanOpenId);
  const activeId = u?.activeCreatorId || db?.mpBindings?.[cleanOpenId] || '';
  const active = activeId ? boundCreators.find((c) => c.id === activeId) : null;
  if (active) return active;

  // Fallback to first valid bound creator and repair pointer lazily
  const first = boundCreators[0];
  if (u) u.activeCreatorId = first.id;
  if (db.mpBindings && typeof db.mpBindings === 'object') {
    db.mpBindings[cleanOpenId] = first.id;
  }
  return first;
}

export function formatBoundAccountsSummary(db, openid) {
  const cleanOpenId = String(openid || '').trim();
  if (!cleanOpenId) return [];
  const creators = listBoundCreatorsForOpenId(db, cleanOpenId);
  const active = getActiveCreatorForOpenId(db, cleanOpenId);
  const activeId = active?.id || '';
  return creators.map((c) => {
    const org =
      c.orgId && Array.isArray(db?.organizations)
        ? db.organizations.find((o) => o.id === c.orgId) || null
        : null;
    const entryType =
      c.entryType === 'individual' || c.entryType === 'org'
        ? c.entryType
        : c.accountType === 'org_member' || (c.orgId && c.orgId !== 'org-individual')
          ? 'org'
          : 'individual';
    return {
      id: c.id,
      name: c.name,
      avatarText: c.avatarText || String(c.name || '我').slice(0, 1),
      xhsHandle: c.xhsHandle || '',
      xhsAccountId: c.xhsAccountId || '',
      orgId: c.orgId || '',
      orgName: org?.orgName || c.orgName || (entryType === 'individual' ? '独立个人博主' : '合作机构'),
      entryType,
      onboardingStatus: c.onboardingStatus || 'active',
      orgAdmissionStatus: c.orgAdmissionStatus || 'approved',
      tokenBalance: Number(c.tokenBalance || 0),
      isActive: c.id === activeId,
    };
  });
}

export function bindCreatorToOpenId(
  db,
  openid,
  creatorId,
  { setActive = true, maxAccounts = DEFAULT_MAX_ACCOUNTS_PER_OPENID } = {}
) {
  const cleanOpenId = String(openid || '').trim();
  const cid = String(creatorId || '').trim();
  if (!cleanOpenId || !cid) {
    throw new HttpError(400, '缺少微信登录标识或博主账号信息');
  }
  const creator = (db.creators || []).find((c) => c.id === cid);
  if (!creator) {
    throw new HttpError(404, '未找到目标博主账号');
  }

  const u = ensureMpUser(db, cleanOpenId);
  const mpBindings = ensureMpBindingsMap(db);

  // Sync any legacy entry pointing at this openid first
  const legacyCid = mpBindings[cleanOpenId];
  if (legacyCid && !u.creatorIds.includes(legacyCid) && (db.creators || []).some((c) => c.id === legacyCid)) {
    u.creatorIds.push(legacyCid);
  }

  // Clear demo placeholders pointing to this creator when a real OpenID binds it
  if (!isDemoOpenId(cleanOpenId)) {
    for (const [k, boundCid] of Object.entries(mpBindings)) {
      if (boundCid === cid && isDemoOpenId(k)) {
        delete mpBindings[k];
      }
    }
    const mpUsers = ensureMpUsersMap(db);
    for (const [k, mu] of Object.entries(mpUsers)) {
      if (!isDemoOpenId(k) || !mu) continue;
      if (Array.isArray(mu.creatorIds) && mu.creatorIds.includes(cid)) {
        mu.creatorIds = mu.creatorIds.filter((id) => id !== cid);
        if (mu.activeCreatorId === cid) mu.activeCreatorId = mu.creatorIds[0] || '';
      }
    }
  }

  const alreadyBound = u.creatorIds.includes(cid);
  if (!alreadyBound) {
    if (u.creatorIds.length >= maxAccounts) {
      throw new HttpError(400, `单个微信最多绑定 ${maxAccounts} 个小红书账号，请先解绑不再使用的账号`);
    }
    u.creatorIds.push(cid);
  }

  if (setActive || !u.activeCreatorId) {
    u.activeCreatorId = cid;
    mpBindings[cleanOpenId] = cid;
  } else if (u.activeCreatorId) {
    mpBindings[cleanOpenId] = u.activeCreatorId;
  }

  if (!creator.allowMultiDeviceReview) {
    creator.mpBoundOpenId = cleanOpenId;
    // Two-way sync of OpenID-level WeCom / advisor-friend status across all sibling accounts
    syncWechatFieldsFromCreatorToUser(u, creator);
    syncWechatFieldsFromUserToCreator(u, creator);
    for (const sibId of u.creatorIds) {
      const sib = (db.creators || []).find((c) => c.id === sibId);
      if (sib && !sib.allowMultiDeviceReview) syncWechatFieldsFromUserToCreator(u, sib);
    }
  }
  u.updatedAt = getBeijingNow().label;

  return { mpUser: u, creator, alreadyBound };
}

export function switchActiveCreatorForOpenId(db, openid, creatorId) {
  const cleanOpenId = String(openid || '').trim();
  const cid = String(creatorId || '').trim();
  if (!cleanOpenId || !cid) {
    throw new HttpError(400, '缺少要切换的账号参数');
  }
  const boundCreators = listBoundCreatorsForOpenId(db, cleanOpenId);
  const target = boundCreators.find((c) => c.id === cid);
  if (!target) {
    throw new HttpError(403, '该小红书账号尚未绑定到当前微信');
  }
  const u = ensureMpUser(db, cleanOpenId);
  u.creatorIds = boundCreators.map((c) => c.id);
  u.activeCreatorId = cid;
  u.updatedAt = getBeijingNow().label;
  const mpBindings = ensureMpBindingsMap(db);
  mpBindings[cleanOpenId] = cid;
  if (!target.allowMultiDeviceReview) {
    syncWechatFieldsFromCreatorToUser(u, target);
    syncWechatFieldsFromUserToCreator(u, target);
  }
  return { mpUser: u, creator: target };
}

export function unbindCreatorFromOpenId(db, openid, creatorId = '', { unbindAll = false } = {}) {
  const cleanOpenId = String(openid || '').trim();
  if (!cleanOpenId) return { removedIds: [], activeCreatorId: '' };
  const u = ensureMpUser(db, cleanOpenId);
  const mpBindings = ensureMpBindingsMap(db);
  const removedIds = [];

  if (unbindAll) {
    const allIds = new Set(u.creatorIds);
    if (mpBindings[cleanOpenId]) allIds.add(mpBindings[cleanOpenId]);
    removedIds.push(...allIds);
    u.creatorIds = [];
    u.activeCreatorId = '';
    delete mpBindings[cleanOpenId];
  } else {
    const targetId = String(creatorId || u.activeCreatorId || mpBindings[cleanOpenId] || '').trim();
    if (targetId && (u.creatorIds.includes(targetId) || mpBindings[cleanOpenId] === targetId)) {
      u.creatorIds = u.creatorIds.filter((id) => id !== targetId);
      removedIds.push(targetId);
      if (u.activeCreatorId === targetId) {
        u.activeCreatorId = u.creatorIds[0] || '';
      }
      if (u.activeCreatorId) {
        mpBindings[cleanOpenId] = u.activeCreatorId;
      } else if (mpBindings[cleanOpenId] === targetId) {
        delete mpBindings[cleanOpenId];
      }
    }
  }

  for (const rid of removedIds) {
    const c = (db.creators || []).find((x) => x.id === rid);
    if (c && c.mpBoundOpenId === cleanOpenId) {
      delete c.mpBoundOpenId;
    }
  }
  u.updatedAt = getBeijingNow().label;
  return { removedIds, activeCreatorId: u.activeCreatorId };
}

export function removeCreatorFromAllMpBindings(db, creatorId) {
  const cid = String(creatorId || '').trim();
  if (!cid) return 0;
  let removed = 0;

  const mpUsers = db?.mpUsers;
  if (mpUsers && typeof mpUsers === 'object') {
    for (const [openid, u] of Object.entries(mpUsers)) {
      if (!u || !Array.isArray(u.creatorIds)) continue;
      if (u.creatorIds.includes(cid)) {
        u.creatorIds = u.creatorIds.filter((id) => id !== cid);
        removed += 1;
        if (u.activeCreatorId === cid) {
          u.activeCreatorId = u.creatorIds[0] || '';
        }
        if (db.mpBindings && typeof db.mpBindings === 'object') {
          if (u.activeCreatorId) {
            db.mpBindings[openid] = u.activeCreatorId;
          } else if (db.mpBindings[openid] === cid) {
            delete db.mpBindings[openid];
          }
        }
      }
    }
  }

  if (db?.mpBindings && typeof db.mpBindings === 'object') {
    for (const [openid, boundCid] of Object.entries(db.mpBindings)) {
      if (boundCid === cid) {
        delete db.mpBindings[openid];
        if (removed === 0) removed += 1;
      }
    }
  }

  const creator = (db?.creators || []).find((c) => c.id === cid);
  if (creator && creator.mpBoundOpenId) {
    delete creator.mpBoundOpenId;
  }

  return removed;
}

export function syncOpenIdWechatBinding(db, openid, patch = {}) {
  const cleanOpenId = String(openid || '').trim();
  if (!cleanOpenId) return null;
  const u = ensureMpUser(db, cleanOpenId);
  if (patch.wechatFriendAdded === true) {
    u.wechatFriendAdded = true;
    u.wechatFriendAddedAt = patch.wechatFriendAddedAt || u.wechatFriendAddedAt || getBeijingNow().label;
  } else if (patch.wechatFriendAdded === false) {
    u.wechatFriendAdded = false;
    u.wechatFriendAddedAt = '';
  }
  if (typeof patch.wecomUserId === 'string' && patch.wecomUserId.trim()) {
    u.wecomUserId = patch.wecomUserId.trim();
  }
  if (typeof patch.wecomExternalUserId === 'string' && patch.wecomExternalUserId.trim()) {
    u.wecomExternalUserId = patch.wecomExternalUserId.trim();
  }
  if (typeof patch.wecomMobile === 'string' && patch.wecomMobile.trim()) {
    u.wecomMobile = patch.wecomMobile.trim();
  }
  u.updatedAt = getBeijingNow().label;

  const creators = listBoundCreatorsForOpenId(db, cleanOpenId);
  for (const c of creators) {
    if (patch.wechatFriendAdded === true) {
      c.wechatFriendAdded = true;
      c.wechatFriendAddedAt = u.wechatFriendAddedAt;
    } else if (patch.wechatFriendAdded === false) {
      c.wechatFriendAdded = false;
      delete c.wechatFriendAddedAt;
    }
    if (u.wecomUserId) c.wecomUserId = u.wecomUserId;
    if (u.wecomExternalUserId) c.wecomExternalUserId = u.wecomExternalUserId;
    if (u.wecomMobile) c.wecomMobile = u.wecomMobile;
  }
  return u;
}

export function isOpenIdOrCreatorWechatBound(db, creator) {
  if (!creator) return false;
  if (
    String(creator.wecomUserId || '').trim() ||
    String(creator.wecomExternalUserId || '').trim() ||
    creator.wechatFriendAdded === true
  ) {
    return true;
  }
  if (!db) return false;
  const openid = getOpenIdForCreatorIncludingDemo(db, creator.id);
  const u = openid ? getMpUser(db, openid) : null;
  if (!u) return false;
  return Boolean(
    u.wechatFriendAdded === true ||
      String(u.wecomUserId || '').trim() ||
      String(u.wecomExternalUserId || '').trim()
  );
}

export function getWechatSubjectInfoForCreator(db, creatorId) {
  const openid = getRealBoundOpenIdForCreator(db, creatorId);
  if (!openid) {
    return {
      openid: '',
      maskedOpenId: '',
      subjectCode: '',
      accountCount: 0,
      siblingCreatorIds: [],
      siblingNames: [],
    };
  }
  const boundCreators = listBoundCreatorsForOpenId(db, openid);
  const u = getMpUser(db, openid);
  return {
    openid,
    maskedOpenId: maskOpenId(openid),
    subjectCode: u?.subjectCode || computeSubjectCode(openid),
    accountCount: boundCreators.length,
    siblingCreatorIds: boundCreators.map((c) => c.id),
    siblingNames: boundCreators.map((c) => c.name),
  };
}
