import { getBeijingNow } from '../utils/time.mjs';
import { makeId } from '../utils/ids.mjs';

export function consumeTokens(db, creator, amount, reason) {
  if (!creator || amount <= 0) return { ok: true };
  const now = getBeijingNow().label;

  if (creator.accountType === 'platform_ai') {
    creator.tokenLedger = creator.tokenLedger || [];
    creator.tokenLedger.unshift({
      id: makeId('tl'),
      time: now,
      delta: -amount,
      reason: `${reason}（平台示范配额）`,
      pool: 'platform',
    });
    creator.tokenLedger = creator.tokenLedger.slice(0, 50);
    return { ok: true };
  }

  if (creator.accountType === 'org_member') {
    const org = (db.organizations || []).find((o) => o.id === creator.orgId);
    if (!org) return { ok: false, error: '未找到所属机构账户' };
    const quotaRemaining = (creator.orgTokenQuota || 0) - (creator.orgTokenUsed || 0);
    if (quotaRemaining < amount) {
      return {
        ok: false,
        error: `你的机构分配能量点不够了（还剩 ${quotaRemaining} 点，本次需要 ${amount} 点），可联系负责人调高配额`,
      };
    }
    if (org.contract.remainingTokenPool < amount) {
      return {
        ok: false,
        error: `机构「${org.orgName}」能量池不足（还剩 ${org.contract.remainingTokenPool} 点），请联系管理员补充加油包`,
      };
    }
    org.contract.remainingTokenPool -= amount;
    creator.orgTokenUsed = (creator.orgTokenUsed || 0) + amount;
    creator.tokenLedger = creator.tokenLedger || [];
    creator.tokenLedger.unshift({
      id: makeId('tl'),
      time: now,
      delta: -amount,
      reason: `${reason}（扣机构配额）`,
      pool: 'org',
    });
    creator.tokenLedger = creator.tokenLedger.slice(0, 50);
    return { ok: true, org };
  }

  if ((creator.tokenBalance || 0) < amount) {
    return {
      ok: false,
      error: `能量点不够啦（还剩 ${creator.tokenBalance || 0} 点，本次需要 ${amount} 点）。可以领今日 50 免费点、完成灵感投喂(+25)或分享邀请码(+150)补充`,
    };
  }
  creator.tokenBalance -= amount;
  creator.tokenLedger = creator.tokenLedger || [];
  creator.tokenLedger.unshift({
    id: makeId('tl'),
    time: now,
    delta: -amount,
    reason,
    pool: 'personal',
  });
  creator.tokenLedger = creator.tokenLedger.slice(0, 50);
  return { ok: true };
}

export function addWorkLog(creator, type, summary, impact) {
  creator.weeklyWorkLogs = creator.weeklyWorkLogs || [];
  creator.weeklyWorkLogs.unshift({
    id: makeId('wl'),
    time: getBeijingNow().label,
    type,
    summary,
    impact,
  });
  if (creator.weeklyWorkLogs.length > 30) {
    creator.weeklyWorkLogs = creator.weeklyWorkLogs.slice(0, 30);
  }
}

export function rebalanceOrgQuotasEvenly(db, orgId) {
  const org = (db.organizations || []).find((o) => o.id === orgId);
  if (!org) return;
  const members = (db.creators || []).filter(
    (c) => c.accountType === 'org_member' && c.orgId === orgId
  );
  if (members.length === 0) return;
  const avg = Math.floor(org.contract.monthlyTokenPool / members.length);
  members.forEach((m) => {
    m.orgTokenQuota = avg;
  });
}
