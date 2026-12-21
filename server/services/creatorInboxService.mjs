import { makeId, sliceChars } from '../utils/ids.mjs';
import { getBeijingNow } from '../utils/time.mjs';

export function isCreatorWechatBound(creator) {
  if (!creator) return false;
  return Boolean(
    String(creator.wecomUserId || '').trim() ||
      String(creator.wecomExternalUserId || '').trim() ||
      creator.wechatFriendAdded === true
  );
}

export function resolveMpWecomQrUrl(db) {
  const cfg = db?.wecomAppConfig || {};
  return String(cfg.contactQrUrl || cfg.pluginQrUrl || '').trim();
}

export function buildMpWecomSyncPayload(creator, db, { pluginQrPosterUrl = '' } = {}) {
  const cfg = db?.wecomAppConfig || {};
  const rawQr = resolveMpWecomQrUrl(db);
  const showBindCard = cfg.showMpBindCard !== false && Boolean(rawQr);
  return {
    bound: isCreatorWechatBound(creator),
    showBindCard,
    wecomUserId: creator?.wecomUserId || '',
    wecomExternalUserId: creator?.wecomExternalUserId || '',
    wechatFriendAdded: Boolean(creator?.wechatFriendAdded),
    mobile: creator?.wecomMobile || creator?.contactInfo || '',
    bindPin: creator?.bindPin || '',
    pluginQrUrl: rawQr,
    pluginQrPosterUrl: pluginQrPosterUrl || rawQr,
    bindTitle:
      String(cfg.mpBindTitle || '').trim() || '添加专属内容官，进度随时同步',
    bindDesc:
      String(cfg.mpBindDesc || '').trim() ||
      '关联手机号并长按识别专属顾问企业微信二维码，笔记就绪与调整建议随时沟通',
    step2ButtonText:
      String(cfg.mpBindButtonText || '').trim() || '点开二维码长按 1 秒添加专属顾问',
    appEnabled: Boolean(cfg.enabled && cfg.corpId),
  };
}

export function ensureCreatorInboxList(creator) {
  if (!creator) return [];
  if (!Array.isArray(creator.inboxNotifications)) {
    creator.inboxNotifications = [];
  }
  return creator.inboxNotifications;
}

export function pushCreatorInboxNotification(
  creator,
  {
    type = 'ops_notice',
    title = '',
    content = '',
    actionTarget = 'plan',
    actionLabel = '',
    autoPopup = false,
    createdBy = '专属运营',
  } = {}
) {
  const list = ensureCreatorInboxList(creator);
  const validTypes = new Set([
    'persona_update',
    'account_plan_update',
    'profile_drift',
    'ops_notice',
    'task_rejected',
    'post_ready',
    'admission_approved',
  ]);
  const validTargets = new Set(['plan', 'profile', 'today', 'xhs', 'none']);
  const safeType = validTypes.has(type) ? type : 'ops_notice';
  const safeTarget = validTargets.has(actionTarget) ? actionTarget : 'none';
  const safeTitle = sliceChars(String(title || '专属运营提醒').trim(), 0, 48);
  const safeContent = sliceChars(String(content || '请查看并核对你的账号信息。').trim(), 0, 400);
  const defaultActionLabel =
    safeTarget === 'plan'
      ? '去查看并按建议修改'
      : safeTarget === 'profile'
        ? '去修改账号资料'
        : safeTarget === 'today'
          ? '去查看今日任务'
          : safeTarget === 'xhs'
            ? '去查看今日笔记'
            : '我知道了';
  const item = {
    id: makeId('msg'),
    type: safeType,
    title: safeTitle,
    content: safeContent,
    actionTarget: safeTarget,
    actionLabel: sliceChars(String(actionLabel || defaultActionLabel).trim(), 0, 24),
    autoPopup: Boolean(autoPopup),
    popupDismissed: false,
    read: false,
    createdBy: sliceChars(String(createdBy || '专属运营').trim(), 0, 24),
    createdAt: getBeijingNow().label,
  };
  list.unshift(item);
  creator.inboxNotifications = list.slice(0, 50);
  return item;
}

export function buildCreatorInboxSummary(creator) {
  const realItems = Array.isArray(creator?.inboxNotifications)
    ? creator.inboxNotifications.filter(Boolean)
    : [];
  const items = realItems.map((it) => ({ ...it }));
  if (creator?.profileDriftAlert?.message) {
    const sig = String(creator.profileDriftAlert.signature || creator.profileDriftAlert.detectedAt || 'current');
    items.unshift({
      id: `drift:${sig}`,
      type: 'profile_drift',
      title: '主页昵称/简介变动提醒',
      content: String(creator.profileDriftAlert.message).trim(),
      actionTarget: 'plan',
      actionLabel: '去查看账号定位与建议',
      autoPopup: false,
      popupDismissed: true,
      read: false,
      createdBy: '系统巡检',
      createdAt: String(
        creator.profileDriftAlert.detectedLabel || creator.profileDriftAlert.detectedAt || ''
      ),
    });
  }
  const unreadCount = items.filter((it) => !it.read).length;
  const pendingPopupItem =
    items.find((it) => it.autoPopup === true && !it.popupDismissed && !it.read) || null;
  return {
    items,
    unreadCount,
    pendingPopupItem,
  };
}
