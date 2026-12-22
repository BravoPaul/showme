import React, { useEffect, useMemo, useState } from 'react';
import { BellRing, Check, Copy, Edit3, KeyRound, RefreshCw, Search, Settings, Trash2, Unlink, UserMinus, UserPlus, X } from 'lucide-react';
import {
  AccountGeneCard,
  AdminUser,
  AgentMemoryItem,
  BenchmarkAccountItem,
  BenchmarkStylePreset,
  CreatorProfile,
  DailyXhsPost,
  MicroTask,
  Organization,
  XhsCacheCatalogResponse,
} from '../../types';
import { api } from '../../api';

interface AccountManagementPanelProps {
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  xhsPosts: DailyXhsPost[];
  todayStr: string;
  adminUsers: AdminUser[];
  currentAdmin: AdminUser | null;
  geneCards?: AccountGeneCard[];
  onOpenSettings?: () => void;
  onOrganizationsChange?: (orgs: Organization[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onAdminUsersChange?: (users: AdminUser[]) => void;
  onGoToDispatch: (creatorId: string) => void;
  onGoToXhs: (creatorId: string, post?: DailyXhsPost | null) => void;
  onNotify: (msg: string) => void;
}

export const AccountManagementPanel: React.FC<AccountManagementPanelProps> = ({
  organizations,
  humanCreators,
  xhsPosts,
  todayStr,
  adminUsers,
  currentAdmin,
  geneCards = [],
  onOpenSettings,
  onOrganizationsChange,
  onCreatorsChange,
  onMicroTasksChange,
  onXhsPostsChange,
  onAdminUsersChange,
  onGoToDispatch,
  onGoToXhs,
  onNotify,
}) => {
  const [editingCreatorId, setEditingCreatorId] = useState<string>('');
  const [cName, setCName] = useState('');
  const [cHandle, setCHandle] = useState('');
  const [cXhsId, setCXhsId] = useState('');
  const [cContact, setCContact] = useState('');
  const [cWecomUserId, setCWecomUserId] = useState('');
  const [cLoginAccount, setCLoginAccount] = useState('');
  const [cLoginPassword, setCLoginPassword] = useState('');
  const [cNiche, setCNiche] = useState('');
  const [cPersona, setCPersona] = useState('');
  const [cBenchmarkBlogger, setCBenchmarkBlogger] = useState('');
  const [cGeneCardId, setCGeneCardId] = useState('');
  const [cDefaultKeywords, setCDefaultKeywords] = useState('');
  const [showSkincareBenchmarks, setShowSkincareBenchmarks] = useState(false);
  const [benchmarkStyles, setBenchmarkStyles] = useState<BenchmarkStylePreset[]>([]);
  const [cOrgId, setCOrgId] = useState<string>(organizations[0]?.id || '');

  const isEditingSkincareCreator = useMemo(() => {
    const selectedOrg = organizations.find((o) => o.id === cOrgId);
    const hay = `${cNiche} ${cPersona} ${selectedOrg?.industry || ''}`;
    return /护肤|美业|皮肤|油痘|敏肌|洁面|面霜|精华|防晒|修护|成分党|医美|脂皮|刷酸/.test(hay);
  }, [cNiche, cPersona, cOrgId, organizations]);

  const visibleBenchmarkStyles = useMemo(() => {
    if (isEditingSkincareCreator || showSkincareBenchmarks) return benchmarkStyles;
    return benchmarkStyles.filter(
      (b) => b.nicheGroup === 'general' || b.handle === cBenchmarkBlogger
    );
  }, [benchmarkStyles, isEditingSkincareCreator, showSkincareBenchmarks, cBenchmarkBlogger]);

  useEffect(() => {
    let alive = true;
    api
      .adminGetBenchmarkStyles()
      .then((res) => {
        if (alive && Array.isArray(res.styles)) setBenchmarkStyles(res.styles);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [cAutoRelease, setCAutoRelease] = useState(false);
  const [savingCreator, setSavingCreator] = useState(false);
  const [creatorSearch, setCreatorSearch] = useState('');
  const [deletingCreatorId, setDeletingCreatorId] = useState<string | null>(null);
  const [syncingHistoryId, setSyncingHistoryId] = useState<string | null>(null);
  const [batchSyncingHistory, setBatchSyncingHistory] = useState(false);
  const [removingFromOrgTarget, setRemovingFromOrgTarget] = useState<CreatorProfile | null>(null);
  const [removingFromOrgBusy, setRemovingFromOrgBusy] = useState(false);
  const [subjectFilterCode, setSubjectFilterCode] = useState<string>('');
  const [usageStats, setUsageStats] = useState<any | null>(null);
  const isPlatformOps = currentAdmin?.role === 'super_admin' || currentAdmin?.role === 'operator';
  useEffect(() => {
    if (!isPlatformOps) return;
    api.adminGetJustOneUsage().then((res) => setUsageStats(res)).catch(() => {});
  }, [isPlatformOps]);
  const [createdCredBanner, setCreatedCredBanner] = useState<{
    name: string;
    account: string;
    password: string;
    bindPin: string;
  } | null>(null);

  const [opUsername, setOpUsername] = useState('');
  const [opDisplayName, setOpDisplayName] = useState('');
  const [opPassword, setOpPassword] = useState('');
  const [opRole, setOpRole] = useState<'operator' | 'super_admin' | 'org_manager'>('operator');
  const [opAllowedOrgIds, setOpAllowedOrgIds] = useState<string[]>([]);
  const [opCanOperateWorkspace, setOpCanOperateWorkspace] = useState(false);
  const [savingOp, setSavingOp] = useState(false);
  const [resetPwdMap, setResetPwdMap] = useState<Record<string, string>>({});
  const [updatingOpId, setUpdatingOpId] = useState<string | null>(null);
  const [deletingOpId, setDeletingOpId] = useState<string | null>(null);

  // v3.1.0 Org type switch, per-creator monitoring & AI persona memories
  const [updatingOrgId, setUpdatingOrgId] = useState<string | null>(null);
  const [expandedCreatorIntelId, setExpandedCreatorIntelId] = useState<string>('');
  const [monitorKeywordsDraft, setMonitorKeywordsDraft] = useState<string>('');
  const [benchmarkDrafts, setBenchmarkDrafts] = useState<BenchmarkAccountItem[]>([]);
  const [savingMonitoring, setSavingMonitoring] = useState(false);
  const [newMemCategory, setNewMemCategory] = useState<AgentMemoryItem['category']>('人设标签');
  const [newMemContent, setNewMemContent] = useState('');
  const [savingMemory, setSavingMemory] = useState(false);
  const [xhsCacheCatalog, setXhsCacheCatalog] = useState<XhsCacheCatalogResponse | null>(null);
  const [t1MissingModal, setT1MissingModal] = useState<{
    benchmarks: string[];
    keywords: string[];
  } | null>(null);

  // v3.2.0 Module 0: Invite modal, inline pending approvals, positioning notification modal
  const partnerOrgs = useMemo(
    () => organizations.filter((o) => o.id !== 'org-individual'),
    [organizations]
  );
  const defaultInviteOrg =
    partnerOrgs[0] || organizations[0] || null;
  const [inviteOrgId, setInviteOrgId] = useState<string>('');
  const activeSingleOrg =
    partnerOrgs.find((o) => o.id === inviteOrgId) ||
    organizations.find((o) => o.id === inviteOrgId) ||
    defaultInviteOrg;
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteAssets, setInviteAssets] = useState<import('../../types').OrgInviteAssets | null>(null);
  const [inviteEnvVersion, setInviteEnvVersion] = useState<'release' | 'trial'>('release');
  const [approvingId, setApprovingId] = useState('');
  const [batchApproving, setBatchApproving] = useState(false);

  const pendingAdmissionCreators = useMemo(
    () => humanCreators.filter((c) => c.orgAdmissionStatus === 'pending_approval' && c.orgId),
    [humanCreators]
  );

  const openInviteModal = async (
    forceRefresh = false,
    envOverride?: 'release' | 'trial',
    orgIdOverride?: string
  ) => {
    const targetOrg =
      (orgIdOverride ? organizations.find((o) => o.id === orgIdOverride) : null) ||
      activeSingleOrg;
    if (!targetOrg) return;
    if (orgIdOverride && orgIdOverride !== inviteOrgId) setInviteOrgId(orgIdOverride);
    const envVersion = envOverride || inviteEnvVersion;
    setShowInviteModal(true);
    setInviteLoading(true);
    try {
      const assets = await api.adminGetOrgInviteAssets(targetOrg.id, { envVersion, forceRefresh });
      setInviteAssets(assets);
      if (forceRefresh) onNotify(`已刷新「${targetOrg.orgName}」邀请物料`);
    } catch (err: any) {
      onNotify(err?.message || '获取邀请物料失败');
    } finally {
      setInviteLoading(false);
    }
  };

  const [noticeTargetCreator, setNoticeTargetCreator] = useState<CreatorProfile | null>(null);
  const [noticeType, setNoticeType] = useState<'persona_update' | 'account_plan_update' | 'ops_notice'>('persona_update');
  const [noticeTitle, setNoticeTitle] = useState('请核对并更新主页人设与简介');
  const [noticeContent, setNoticeContent] = useState('');
  const [noticeJumpTarget, setNoticeJumpTarget] = useState<'plan' | 'profile' | 'none'>('plan');
  const [noticeAutoPopup, setNoticeAutoPopup] = useState(true);
  const [sendingNotice, setSendingNotice] = useState(false);

  const handleToggleWechatFriendAdded = async (c: CreatorProfile) => {
    const nextVal = !Boolean(c.wechatFriendAdded);
    try {
      const res = await api.adminUpdateCreator(c.id, { wechatFriendAdded: nextVal });
      onCreatorsChange(res.creators);
      onNotify(
        nextVal
          ? `已标记「${c.name}」为已添加专属微信好友（小程序将自动隐藏绑定卡片）`
          : `已取消「${c.name}」的已加微信好友标记`
      );
    } catch (err: any) {
      onNotify(err?.message || '更新微信好友状态失败');
    }
  };

  const openNoticeModal = (c: CreatorProfile) => {
    setNoticeTargetCreator(c);
    setNoticeType('persona_update');
    setNoticeTitle('专属运营提醒你修改主页人设/简介');
    setNoticeContent('');
    setNoticeJumpTarget('plan');
    setNoticeAutoPopup(true);
  };

  const handleSubmitCreatorNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noticeTargetCreator) return;
    if (!noticeTitle.trim() || !noticeContent.trim()) {
      onNotify('请填写提醒标题和具体修改说明');
      return;
    }
    setSendingNotice(true);
    try {
      const res = await api.adminSendCreatorNotification(noticeTargetCreator.id, {
        type: noticeType,
        title: noticeTitle.trim(),
        content: noticeContent.trim(),
        actionTarget: noticeJumpTarget,
        autoPopup: noticeAutoPopup,
      });
      onCreatorsChange(res.creators);
      setNoticeTargetCreator(null);
      onNotify(
        noticeAutoPopup
          ? `已发送弹窗提醒给「${noticeTargetCreator.name}」（打开首页自动弹出，右上角铃铛亮红点）`
          : `已发送铃铛提醒给「${noticeTargetCreator.name}」（不打扰弹窗）`
      );
    } catch (err: any) {
      onNotify(err?.message || '发送提醒失败');
    } finally {
      setSendingNotice(false);
    }
  };
  const handleApprovePending = async (c: CreatorProfile) => {
    if (!c.orgId) return;
    setApprovingId(c.id);
    try {
      const res = await api.approveOrgMember(c.orgId, c.id);
      onCreatorsChange(res.creators);
      onNotify(`已确认「${c.name}」加入，博主端已即刻激活`);
    } catch (err: any) {
      onNotify(err?.message || '审批失败');
    } finally {
      setApprovingId('');
    }
  };

  const handleRejectPending = async (c: CreatorProfile) => {
    if (!c.orgId) return;
    setApprovingId(c.id);
    try {
      const res = await api.removeOrgMember(c.orgId, c.id);
      onCreatorsChange(res.creators);
      onNotify(`已婉拒「${c.name}」的入驻申请`);
    } catch (err: any) {
      onNotify(err?.message || '操作失败');
    } finally {
      setApprovingId('');
    }
  };

  const handleBatchApproveAll = async () => {
    const groupedOrgIds = [...new Set(pendingAdmissionCreators.map((c) => c.orgId).filter(Boolean))] as string[];
    if (groupedOrgIds.length === 0) return;
    setBatchApproving(true);
    try {
      let totalApproved = 0;
      let latestCreators = humanCreators;
      for (const oid of groupedOrgIds) {
        const ids = pendingAdmissionCreators.filter((c) => c.orgId === oid).map((c) => c.id);
        const res = await api.adminBatchApproveOrgMembers(oid, ids);
        totalApproved += res.approvedCount;
        latestCreators = res.creators;
      }
      onCreatorsChange(latestCreators);
      onNotify(`已批量确认 ${totalApproved} 位博主加入并即刻激活`);
    } catch (err: any) {
      onNotify(err?.message || '批量审批失败');
    } finally {
      setBatchApproving(false);
    }
  };

  const openCreatorIntel = (c: CreatorProfile) => {
    if (expandedCreatorIntelId === c.id) {
      setExpandedCreatorIntelId('');
      return;
    }
    setExpandedCreatorIntelId(c.id);
    setMonitorKeywordsDraft((c.monitorKeywords || []).join('、'));
    setBenchmarkDrafts(
      Array.isArray(c.benchmarkAccounts) ? c.benchmarkAccounts.map((b) => ({ ...b })) : []
    );
    setNewMemContent('');
    if (!xhsCacheCatalog) {
      api
        .adminGetXhsCacheCatalog(false)
        .then((res) => setXhsCacheCatalog(res))
        .catch(() => {});
    }
  };

  const handleSaveMonitoring = async (creatorId: string) => {
    setSavingMonitoring(true);
    try {
      const monitorKeywords = [
        ...new Set(
          monitorKeywordsDraft
            .split(/[,，、\n\s]+/)
            .map((k) => k.replace(/^#/, '').trim())
            .filter(Boolean)
        ),
      ].slice(0, 10);
      const cleanedBenchmarks = benchmarkDrafts
        .filter((b) => (b.nickname || '').trim() || (b.rawInput || '').trim())
        .slice(0, 3);
      if (benchmarkDrafts.filter((b) => (b.nickname || '').trim() || (b.rawInput || '').trim()).length > 3) {
        onNotify('每个账号最多只能对标 3 个博主');
        setSavingMonitoring(false);
        return;
      }
      const res = await api.adminUpdateCreatorMonitoring(creatorId, {
        monitorKeywords,
        benchmarkAccounts: cleanedBenchmarks,
        asyncCrawl: true,
      });
      onCreatorsChange(res.creators);
      const pendingKw = res.pendingT1Keywords || [];
      const pendingBm = res.pendingT1Benchmarks || [];
      if (pendingKw.length > 0 || pendingBm.length > 0) {
        setT1MissingModal({ benchmarks: pendingBm, keywords: pendingKw });
      } else {
        onNotify('已保存监控关键词与多对标博主配置');
      }
    } catch (err: any) {
      onNotify(err?.message || '保存监控配置失败');
    } finally {
      setSavingMonitoring(false);
    }
  };

  const handleAddMemory = async (creatorId: string) => {
    if (!newMemContent.trim()) {
      onNotify('请输入一条人设记忆内容');
      return;
    }
    setSavingMemory(true);
    try {
      const res = await api.adminAddCreatorMemory(creatorId, {
        category: newMemCategory,
        content: newMemContent.trim(),
        source: '运营手动补充',
      });
      onCreatorsChange(res.creators);
      setNewMemContent('');
      onNotify('已新增 AI 人设记忆');
    } catch (err: any) {
      onNotify(err?.message || '新增记忆失败');
    } finally {
      setSavingMemory(false);
    }
  };

  const handleDeleteMemory = async (creatorId: string, memId: string) => {
    try {
      const res = await api.adminDeleteCreatorMemory(creatorId, memId);
      onCreatorsChange(res.creators);
      onNotify('已删除该条记忆');
    } catch (err: any) {
      onNotify(err?.message || '删除记忆失败');
    }
  };

  const handleToggleOrgType = async (org: Organization) => {
    const nextType: 'mcn' | 'enterprise_kos' = org.orgType === 'mcn' ? 'enterprise_kos' : 'mcn';
    setUpdatingOrgId(org.id);
    try {
      const res = await api.adminUpdateOrganization(org.id, { orgType: nextType });
      onOrganizationsChange?.(res.organizations);
      onNotify(
        nextType === 'mcn'
          ? `已将「${org.orgName}」切换为 MCN 三段式内容提效模式`
          : `已将「${org.orgName}」切换为企业门店 KOS 模式`
      );
    } catch (err: any) {
      onNotify(err?.message || '切换机构模式失败');
    } finally {
      setUpdatingOrgId(null);
    }
  };

  const handleToggleUserWorkspace = async (u: AdminUser) => {
    setUpdatingOpId(u.id);
    try {
      const res = await api.adminUpdateUser(u.id, {
        canOperateWorkspace: !u.canOperateWorkspace,
      });
      onAdminUsersChange?.(res.adminUsers);
      onNotify(
        !u.canOperateWorkspace
          ? `已开启「${u.displayName}」同时进入运营工作台权限`
          : `已关闭「${u.displayName}」进入运营工作台权限`
      );
    } catch (err: any) {
      onNotify(err?.message || '更新账号权限失败');
    } finally {
      setUpdatingOpId(null);
    }
  };

  const isSuperAdmin = currentAdmin?.role === 'super_admin';
  const isMcnWorkspaceManager = Boolean(
    currentAdmin?.role === 'org_manager' &&
      currentAdmin?.canOperateWorkspace &&
      organizations.some((o) => o.orgType === 'mcn')
  );
  const canManageSubOperators = isSuperAdmin || isMcnWorkspaceManager;
  const canAccessIndividual =
    isSuperAdmin ||
    !currentAdmin?.allowedOrgIds?.length ||
    currentAdmin.allowedOrgIds.includes('org-individual');

  // Auto-poll lightly while any creator's 30d history notes are actively syncing
  useEffect(() => {
    const hasSyncing = humanCreators.some((c) => c.notesSyncStatus === 'syncing');
    if (!hasSyncing) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.bootstrap();
        if (res && Array.isArray(res.creators)) {
          onCreatorsChange(res.creators.filter((c: CreatorProfile) => c.accountType !== 'platform_ai'));
        }
      } catch {
        // ignore poll failure
      }
    }, 3500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [humanCreators.map((c) => `${c.id}:${c.notesSyncStatus}`).join(',')]);

  const filteredCreators = useMemo(() => {
    const q = creatorSearch.trim().toLowerCase();
    return humanCreators.filter((c) => {
      if (subjectFilterCode && c.mpSubjectCode !== subjectFilterCode) return false;
      if (!q) return true;
      return (
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.loginAccount || '').toLowerCase().includes(q) ||
        String(c.bindPin || '').toLowerCase().includes(q) ||
        String(c.xhsHandle || '').toLowerCase().includes(q) ||
        String(c.mpSubjectCode || '').toLowerCase().includes(q) ||
        String(c.orgName || '').toLowerCase().includes(q)
      );
    });
  }, [humanCreators, creatorSearch, subjectFilterCode]);

  const orgNameMap = useMemo(() => {
    const m: Record<string, string> = {};
    organizations.forEach((o) => {
      m[o.id] = o.orgName;
    });
    return m;
  }, [organizations]);

  const resetCreatorForm = () => {
    setEditingCreatorId('');
    setCName('');
    setCHandle('');
    setCXhsId('');
    setCContact('');
    setCWecomUserId('');
    setCLoginAccount('');
    setCLoginPassword('');
    setCNiche('');
    setCPersona('');
    setCBenchmarkBlogger('');
    setCGeneCardId('');
    setCDefaultKeywords('');
    setCOrgId(organizations[0]?.id || '');
    setCAutoRelease(false);
  };

  const loadCreatorForEdit = (c: CreatorProfile) => {
    setEditingCreatorId(c.id);
    setCName(c.name || '');
    setCHandle(String(c.xhsHandle || '').replace(/^@/, ''));
    setCXhsId(c.xhsAccountId || '');
    setCContact(c.contactInfo || '');
    setCWecomUserId(c.wecomUserId || '');
    setCLoginAccount(c.loginAccount || '');
    setCLoginPassword('');
    setCNiche(c.niche || c.roleTitle.split('·')[0].trim());
    setCPersona(c.personaNotes || '');
    setCBenchmarkBlogger(c.defaultBenchmarkBlogger || '');
    setCGeneCardId(c.geneCardId || '');
    setCDefaultKeywords((c.defaultKeywords || []).join('，'));
    setCOrgId(c.orgId || '');
    setCAutoRelease(Boolean(c.autoReleaseXhsPost));
  };

  const handleSaveCreator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cName.trim()) return;
    setSavingCreator(true);
    try {
      if (editingCreatorId) {
        const res = await api.adminUpdateCreator(editingCreatorId, {
          name: cName.trim(),
          xhsHandle: cHandle.trim(),
          xhsAccountId: cXhsId.trim(),
          contactInfo: cContact.trim(),
          wecomUserId: cWecomUserId.trim(),
          loginAccount: cLoginAccount.trim() || undefined,
          loginPassword: cLoginPassword.trim() || undefined,
          niche: cNiche.trim(),
          personaNotes: cPersona.trim(),
          defaultBenchmarkBlogger: cBenchmarkBlogger.trim(),
          geneCardId: cGeneCardId,
          defaultKeywords: cDefaultKeywords.trim(),
          orgId: cOrgId,
          defaultReviewMode: 'manual',
          autoReleaseXhsPost: cAutoRelease,
        });
        onCreatorsChange(res.creators);
        onMicroTasksChange(res.microTasks);
        onNotify(
          `已更新博主「${res.creator.name}」档案（账号：${res.creator.loginAccount}${res.creator.wecomUserId ? ` · 企微：${res.creator.wecomUserId}` : ''}）`
        );
        resetCreatorForm();
      } else {
        const res = await api.adminCreateCreator({
          name: cName.trim(),
          xhsHandle: cHandle.trim(),
          xhsAccountId: cXhsId.trim(),
          contactInfo: cContact.trim(),
          wecomUserId: cWecomUserId.trim() || undefined,
          loginAccount: cLoginAccount.trim() || undefined,
          loginPassword: cLoginPassword.trim() || '123456',
          niche: cNiche.trim(),
          personaNotes: cPersona.trim(),
          defaultBenchmarkBlogger: cBenchmarkBlogger.trim() || undefined,
          geneCardId: cGeneCardId || undefined,
          defaultKeywords: cDefaultKeywords.trim() || undefined,
          orgId: cOrgId || undefined,
          defaultReviewMode: 'manual',
          autoReleaseXhsPost: cAutoRelease,
        });
        onCreatorsChange(res.creators);
        onMicroTasksChange(res.microTasks);
        onXhsPostsChange(res.xhsPosts);
        const initPwd = res.initialPassword || cLoginPassword.trim() || '123456';
        setCreatedCredBanner({
          name: res.creator.name,
          account: res.creator.loginAccount || '-',
          password: initPwd,
          bindPin: res.creator.bindPin || '-',
        });
        onNotify(`已建档博主「${res.creator.name}」，初始密码已仅本次展示在上方提示条中`);
        resetCreatorForm();
      }
    } catch (err: any) {
      onNotify(err?.message || '保存博主档案失败');
    } finally {
      setSavingCreator(false);
    }
  };

  const handleCopyBindInvite = (c: CreatorProfile, explicitPwd?: string) => {
    const pwdLine = explicitPwd
      ? `初始密码：${explicitPwd}\n`
      : '密码：请联系运营获取（若忘记可在后台重置）\n';
    const text = `你好 ${c.name}，请用微信打开「ShowMe」小程序登录：\n账号：${c.loginAccount || '-'}\n${pwdLine}（备用 6 位绑定码：${c.bindPin || '-'}）\n首次登录后自动记住微信，后续打开免密进入今日任务。`;
    navigator.clipboard?.writeText(text).catch(() => {});
    onNotify(`已复制「${c.name}」的小程序登录指引`);
  };

  const handleDeleteCreator = async (c: CreatorProfile) => {
    if (
      !window.confirm(
        `确定永久移除博主「${c.name}」吗？该博主关联的微任务、今日笔记与微信绑定也将一并清理。`
      )
    ) {
      return;
    }
    setDeletingCreatorId(c.id);
    try {
      const res = await api.adminDeleteCreator(c.id);
      onCreatorsChange(res.creators);
      onMicroTasksChange(res.microTasks);
      onXhsPostsChange(res.xhsPosts);
      if (editingCreatorId === c.id) resetCreatorForm();
      onNotify(`已移除博主「${c.name}」档案`);
    } catch (err: any) {
      onNotify(err?.message || '移除博主失败');
    } finally {
      setDeletingCreatorId(null);
    }
  };

  const handleUnbindMp = async (c: CreatorProfile) => {
    try {
      const res = await api.adminUnbindCreatorMp(c.id);
      onCreatorsChange(res.creators);
      onNotify(`已解除「${c.name}」的微信绑定，现在可用新微信输入 ${c.bindPin} 重新绑定`);
    } catch (err: any) {
      onNotify(err?.message || '解绑失败');
    }
  };

  const handleSyncHistoryNotes = async (c: CreatorProfile, forceRefresh = false) => {
    if (!c.xhsAccountId && !c.xhsDiagnosis?.xhsUserId) {
      onNotify(`「${c.name}」尚未填写小红书号或主页链接，请先点击「编辑」补充后再抓取`);
      return;
    }
    setSyncingHistoryId(c.id);
    try {
      const res = await api.adminSyncCreatorHistoryNotes(c.id, forceRefresh);
      onCreatorsChange(res.creators);
      const r = res.result;
      if (r?.ok) {
        if (r.pendingT1) {
          onNotify(r.message || `「${c.name}」暂未入库，预计明天（T+1）准备好历史笔记数据`);
        } else {
          onNotify(
            r.cacheHit
              ? `已从本地缓存读取「${c.name}」历史笔记 ${r.noteCount || 0} 篇（0 额度消耗）`
              : `已完成「${c.name}」近 30 天历史笔记同步（${r.noteCount || 0} 篇 · 含 ${r.commentNotesCount || 0} 篇精选评论）`
          );
        }
      } else {
        onNotify(`同步「${c.name}」未完成：${r?.error || '暂未获取到公开笔记，请核对小红书链接'}`);
      }
    } catch (err: any) {
      onNotify(err?.message || '重新抓取历史笔记失败');
    } finally {
      setSyncingHistoryId(null);
    }
  };

  const handleBatchSyncUnsynced = async () => {
    const unsynced = humanCreators.filter(
      (c) =>
        c.orgId &&
        c.orgId !== 'org-individual' &&
        (c.xhsAccountId || c.xhsDiagnosis?.xhsUserId) &&
        c.notesSyncStatus !== 'synced' &&
        c.notesSyncStatus !== 'syncing' &&
        c.orgAdmissionStatus !== 'pending_approval'
    );
    if (unsynced.length === 0) {
      onNotify('当前机构所有已填写小红书号的成员均已同步过历史笔记');
      return;
    }
    setBatchSyncingHistory(true);
    try {
      const groupedOrgIds = [...new Set(unsynced.map((c) => c.orgId as string))];
      let totalSynced = 0;
      let totalHits = 0;
      let totalPendingT1 = 0;
      let totalFailed = 0;
      let latestCreators = humanCreators;
      for (const oid of groupedOrgIds) {
        const ids = unsynced.filter((c) => c.orgId === oid).map((c) => c.id);
        const res = await api.adminBatchSyncOrgHistoryNotes(oid, ids, false);
        totalSynced += Number(res.syncedCount || 0);
        totalHits += Number(res.cacheHits || 0);
        totalPendingT1 += Number(res.pendingT1Count || 0);
        totalFailed += Number(res.failedCount || 0);
        latestCreators = res.creators;
      }
      onCreatorsChange(latestCreators);
      onNotify(
        `批量刷新完成：已同步 ${totalSynced} 个（命中缓存 ${totalHits} 个）${totalPendingT1 > 0 ? `，待次日（T+1）同步 ${totalPendingT1} 个` : ''}${totalFailed > 0 ? `，失败 ${totalFailed} 个` : ''}`
      );
    } catch (err: any) {
      onNotify(err?.message || '批量补抓历史笔记失败');
    } finally {
      setBatchSyncingHistory(false);
    }
  };

  const handleConfirmRemoveFromOrg = async () => {
    const c = removingFromOrgTarget;
    if (!c || !c.orgId) return;
    setRemovingFromOrgBusy(true);
    try {
      const res = await api.removeOrgMember(c.orgId, c.id);
      onCreatorsChange(res.creators);
      setRemovingFromOrgTarget(null);
      onNotify(`已将「${c.name}」移出机构（积分、历史与同微信下其他小红书号不受影响）`);
    } catch (err: any) {
      onNotify(err?.message || '移出机构失败');
    } finally {
      setRemovingFromOrgBusy(false);
    }
  };

  const handleCreateOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!opUsername.trim() || !opPassword.trim()) {
      onNotify('请填写运营登录账号和初始密码（至少 6 位）');
      return;
    }
    const effectiveRole = isSuperAdmin ? opRole : 'operator';
    if (effectiveRole === 'org_manager' && opAllowedOrgIds.length === 0) {
      onNotify('机构主理人账号必须勾选至少 1 个所属机构');
      return;
    }
    const effectiveOrgIds =
      effectiveRole === 'super_admin'
        ? []
        : isSuperAdmin
          ? opAllowedOrgIds
          : currentAdmin?.allowedOrgIds || [];
    setSavingOp(true);
    try {
      const res = await api.adminCreateUser({
        username: opUsername.trim(),
        displayName: opDisplayName.trim() || opUsername.trim(),
        password: opPassword.trim(),
        role: effectiveRole,
        allowedOrgIds: effectiveOrgIds,
        canOperateWorkspace: effectiveRole === 'org_manager' ? opCanOperateWorkspace : undefined,
      });
      onAdminUsersChange?.(res.adminUsers);
      setOpUsername('');
      setOpDisplayName('');
      setOpPassword('');
      const createdRoleLabel =
        opRole === 'super_admin'
          ? '主管理员'
          : opRole === 'org_manager'
            ? '机构主理人'
            : '运营审核员';
      setOpRole('operator');
      setOpAllowedOrgIds([]);
      setOpCanOperateWorkspace(false);
      onNotify(`已新增${createdRoleLabel}账号「${res.adminUser.displayName} (${res.adminUser.username})」`);
    } catch (err: any) {
      onNotify(err?.message || '新增运营账号失败');
    } finally {
      setSavingOp(false);
    }
  };

  const handleDeleteOperator = async (u: AdminUser) => {
    if (!window.confirm(`确定删除运营账号「${u.displayName} (@${u.username})」吗？`)) return;
    setDeletingOpId(u.id);
    try {
      const res = await api.adminDeleteUser(u.id);
      onAdminUsersChange?.(res.adminUsers);
      onNotify(`已删除运营账号「${u.displayName}」`);
    } catch (err: any) {
      onNotify(err?.message || '删除运营账号失败');
    } finally {
      setDeletingOpId(null);
    }
  };

  const handleResetOperatorPassword = async (userId: string, username: string) => {
    const newPwd = String(resetPwdMap[userId] || '').trim();
    if (newPwd.length < 6) {
      onNotify('新密码至少需要 6 位');
      return;
    }
    setUpdatingOpId(userId);
    try {
      const res = await api.adminUpdateUser(userId, { password: newPwd });
      onAdminUsersChange?.(res.adminUsers);
      setResetPwdMap((prev) => ({ ...prev, [userId]: '' }));
      onNotify(`已更新账号「${username}」的登录密码`);
    } catch (err: any) {
      onNotify(err?.message || '修改密码失败');
    } finally {
      setUpdatingOpId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 56px title & stats bar (Direction C) */}
      <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-bold text-[#0F172A]">账号管理与权限中心</h1>
          <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] font-num text-[11.5px] text-[#475569]">
            {humanCreators.length} 位博主 · {adminUsers.length} 个管理账号
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeSingleOrg && (
            <button
              type="button"
              onClick={() => openInviteModal(false)}
              className="ts-btn-accent inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>邀请博主加入</span>
            </button>
          )}
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-[#475569]" />
              <span>语音 / 模型 / 企微高级配置</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 p-3 space-y-4">
      {pendingAdmissionCreators.length > 0 && (
        <section className="ts-card p-4 border border-[#FECACA] bg-[#FFF1F2]/70 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-bold text-[#0F172A]">
                待确认入驻申请（{pendingAdmissionCreators.length} 人）
              </h2>
              <p className="text-[12px] text-[#475569]">
                MCN 机构点击「确认加入」瞬间即刻激活博主端，直接进入今日任务与每日笔记，不卡规划书。
              </p>
            </div>
            <button
              type="button"
              disabled={batchApproving}
              onClick={handleBatchApproveAll}
              className="ts-btn-accent px-3.5 py-1.5 text-[12px] cursor-pointer"
            >
              {batchApproving ? '批准中...' : `全部确认加入 (${pendingAdmissionCreators.length})`}
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {pendingAdmissionCreators.map((pc) => (
              <div
                key={pc.id}
                className="bg-white rounded-[8px] border border-[#E2E8F0] px-3 py-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[#0F172A] truncate">
                    {pc.name} <span className="text-[11px] font-normal text-[#64748B]">· {pc.orgName}</span>
                  </div>
                  <div className="text-[11.5px] text-[#64748B] truncate">
                    {pc.niche || '待补充赛道'} {pc.xhsAccountId ? `· 小红书 ${pc.xhsAccountId}` : ''}
                  </div>
                  {pc.onboardingProfile?.bloggerGoals && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      <span
                        className={`text-[10.5px] px-1.5 py-0.5 rounded font-medium ${
                          pc.onboardingProfile.boundaries?.canShowFace
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#F1F5F9] text-[#334155]'
                        }`}
                      >
                        出镜：{pc.onboardingProfile.boundaries?.canShowFace ? '可露脸' : '不露脸'}
                      </span>
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] font-medium">
                        粉丝目标：{pc.onboardingProfile.bloggerGoals.targetFollowers}
                      </span>
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] font-medium">
                        月广目标：{pc.onboardingProfile.bloggerGoals.targetMonthlyAdIncome}
                      </span>
                      <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-medium">
                        私域直播：{pc.onboardingProfile.bloggerGoals.liveStreamPlan}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={approvingId === pc.id}
                    onClick={() => handleApprovePending(pc)}
                    className="ts-btn-accent px-2.5 py-1 text-[11.5px] cursor-pointer"
                  >
                    确认加入
                  </button>
                  <button
                    type="button"
                    disabled={approvingId === pc.id}
                    onClick={() => handleRejectPending(pc)}
                    className="ts-btn-secondary px-2 py-1 text-[11.5px] text-[#BE123C] cursor-pointer"
                  >
                    拒绝
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        <form onSubmit={handleSaveCreator} className="lg:col-span-5 ts-card p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
            <h2 className="text-[16px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
              <UserPlus className="w-4 h-4 text-[#E11D48]" />
              {editingCreatorId ? '编辑博主档案与登录密码' : '新增博主并分配小程序账号'}
            </h2>
            {editingCreatorId && (
              <button
                type="button"
                onClick={resetCreatorForm}
                className="text-[12px] text-[#475569] hover:text-[#0F172A] cursor-pointer"
              >
                取消编辑
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">博主姓名 / 称呼 *</label>
              <input
                required
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="如：林小满"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">小红书昵称</label>
              <input
                value={cHandle}
                onChange={(e) => setCHandle(e.target.value)}
                placeholder="如：小满的护肤日历"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-[6px] bg-[#FFF1F2] border border-[#E11D48]">
            <div>
              <label className="block text-[12px] font-medium text-[#0F172A] mb-1">
                小程序登录账号
              </label>
              <input
                value={cLoginAccount}
                onChange={(e) => setCLoginAccount(e.target.value)}
                placeholder="如：xiaoman 或手机号（留空自动生成）"
                className="ts-input w-full px-3 py-2 text-[13px] bg-white font-mono"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#0F172A] mb-1">
                {editingCreatorId ? '重置登录密码（选填）' : '初始登录密码'}
              </label>
              <input
                type="password"
                value={cLoginPassword}
                onChange={(e) => setCLoginPassword(e.target.value)}
                placeholder={editingCreatorId ? '留空保持原密码不变' : '留空默认 123456'}
                className="ts-input w-full px-3 py-2 text-[13px] bg-white font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">
                小红书号（用于发帖核销）
              </label>
              <input
                value={cXhsId}
                onChange={(e) => setCXhsId(e.target.value)}
                placeholder="如：26298171083"
                className="ts-input w-full px-3 py-2 text-[13px] font-num"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">微信 / 手机号</label>
              <input
                value={cContact}
                onChange={(e) => setCContact(e.target.value)}
                placeholder="用于联系与结算"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#0F172A] font-medium mb-1">
                企微成员账号
              </label>
              <input
                value={cWecomUserId}
                onChange={(e) => setCWecomUserId(e.target.value)}
                placeholder="如：paul（收打回通知）"
                className="ts-input w-full px-3 py-2 text-[13px] font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">主攻赛道 *</label>
              <input
                required
                value={cNiche}
                onChange={(e) => setCNiche(e.target.value)}
                placeholder="如：油痘肌护肤 / 职场通勤穿搭"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">归属机构</label>
              {organizations.length <= 1 && !canAccessIndividual && organizations[0] ? (
                <div className="ts-input w-full px-3 py-2 text-[13px] bg-[#F3F5F8] text-[#334155]">
                  {organizations[0].orgName}（已锁定单机构）
                </div>
              ) : (
                <select
                  value={cOrgId}
                  onChange={(e) => setCOrgId(e.target.value)}
                  className="ts-input w-full px-3 py-2 text-[13px]"
                >
                  {canAccessIndividual && <option value="">独立内测博主</option>}
                  {organizations
                    .filter((o) => o.id !== 'org-individual')
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.orgName}
                      </option>
                    ))}
                </select>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[12px] text-[#475569] mb-1">
              人设备注与风格禁忌（自动注入 AI 派单与成稿）
            </label>
            <textarea
              rows={3}
              value={cPersona}
              onChange={(e) => setCPersona(e.target.value)}
              placeholder="如：26岁混油敏感肌，口吻像闺蜜聊天，禁用官方宣传词，偏好自然光近景实拍"
              className="ts-input w-full px-3 py-2 text-[13px]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">
                默认对标风格博主（派单自动联动）
              </label>
              <select
                value={
                  benchmarkStyles.some((b) => b.handle === cBenchmarkBlogger)
                    ? cBenchmarkBlogger
                    : '__custom__'
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v !== '__custom__') setCBenchmarkBlogger(v);
                }}
                className="ts-input w-full px-3 py-2 text-[13px] mb-1.5"
              >
                <option value="__custom__">自动按赛道匹配 / 自定义输入</option>
                {visibleBenchmarkStyles.map((b) => (
                  <option key={b.id} value={b.handle}>
                    {b.handle} · {b.styleLabel}
                  </option>
                ))}
              </select>
              {!isEditingSkincareCreator && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#475569] mb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSkincareBenchmarks}
                    onChange={(e) => setShowSkincareBenchmarks(e.target.checked)}
                  />
                  <span>显示护肤垂类标杆库（16）</span>
                </label>
              )}
              <input
                value={cBenchmarkBlogger}
                onChange={(e) => setCBenchmarkBlogger(e.target.value)}
                placeholder="或手动填 @目标博主"
                className="ts-input w-full px-3 py-1.5 text-[12px]"
              />
              {geneCards.length > 0 && (
                <div className="mt-2">
                  <label className="block text-[11.5px] text-[#475569] mb-1">
                    账号基因卡母库（决定原型与默认锚点）
                  </label>
                  <select
                    value={cGeneCardId}
                    onChange={(e) => setCGeneCardId(e.target.value)}
                    className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                  >
                    <option value="">自动匹配（未命中则用通用原型）</option>
                    <optgroup label="5 大通用原型">
                      {geneCards
                        .filter((g) => g.isPrototype)
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            [{g.prototype}/{g.defaultAnchorLevel}] {g.name}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="16 个已验证标杆">
                      {geneCards
                        .filter((g) => !g.isPrototype)
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            [{g.prototype}/{g.defaultAnchorLevel}] {g.name}
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </div>
              )}
            </div>
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">
                默认命中关键词（逗号分隔）
              </label>
              <input
                value={cDefaultKeywords}
                onChange={(e) => setCDefaultKeywords(e.target.value)}
                placeholder="如：精简护肤，换季修护，敏肌避坑"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          <div className="ts-surface p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <span className="font-medium text-[#0F172A]">默认审单闸门</span>
              <span className="px-2.5 py-1 rounded text-[12px] bg-[#FFF1F2] text-[#E11D48] font-medium">
                默认全量人工把关
              </span>
            </div>
            <label className="flex items-center gap-2 text-[12px] text-[#475569] cursor-pointer">
              <input
                type="checkbox"
                checked={cAutoRelease}
                onChange={(e) => setCAutoRelease(e.target.checked)}
              />
              <span>成稿免确认直发（不勾选则默认先落入「成稿闸门」待运营确认下发）</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={savingCreator}
            className="ts-btn-accent w-full py-2.5 text-[14px] cursor-pointer"
          >
            {savingCreator ? '保存中...' : editingCreatorId ? '保存档案与密码修改' : '建档并分配博主登录账号'}
          </button>
        </form>

        <div className="lg:col-span-7 ts-card p-6 space-y-3">
          {isPlatformOps && usageStats && (() => {
            const d = usageStats.usage?.daily?.[usageStats.todayStr] || {};
            const lastSync = usageStats.dailySyncMeta?.lastSummary;
            return (
              <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#334155]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-num">
                  <span className="font-semibold text-[#0F172A]">今日抓取与省流账本</span>
                  <span>外部调用 {d.apiCalls || 0} 次</span>
                  <span className="text-[#059669]">缓存命中 {d.cacheHits || 0} 次</span>
                  <span className="text-[#059669]">并发去重 {d.dedupHits || 0} 次</span>
                  <span className="text-[#059669]">免费跳转 {d.freeRedirects || 0} 次</span>
                  {(d.errors || 0) > 0 && <span className="text-[#BE123C]">异常 {d.errors} 次</span>}
                </div>
                <div className="text-[11px] text-[#64748B] font-num">
                  关键词库 {usageStats.keywordCacheCount || 0} 词 · 账号库 {usageStats.accountCacheCount || 0} 号
                  {lastSync?.finishedAt ? ` · 每日增量同步：${lastSync.finishedAt}` : ''}
                </div>
              </div>
            );
          })()}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-semibold text-[#0F172A]">
                内测博主名册与微信主体管理（{filteredCreators.length} / {humanCreators.length} 人）
              </h3>
              {subjectFilterCode && (
                <button
                  type="button"
                  onClick={() => setSubjectFilterCode('')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#0F172A] text-white text-[11px] cursor-pointer"
                >
                  清除筛选：{subjectFilterCode}
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={batchSyncingHistory}
                onClick={handleBatchSyncUnsynced}
                className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${batchSyncingHistory ? 'animate-spin' : ''}`} />
                {batchSyncingHistory ? '补抓中...' : '一键补抓未同步笔记'}
              </button>
              <div className="relative w-52">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={creatorSearch}
                  onChange={(e) => setCreatorSearch(e.target.value)}
                  placeholder="搜索姓名 / 主体 / 绑定码"
                  className="ts-input w-full pl-8 pr-2.5 py-1 text-[12px]"
                />
              </div>
            </div>
          </div>

          {createdCredBanner && (
            <div className="rounded-xl bg-[#ECFDF5] border border-[#86EFAC] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#065F46]">
              <div>
                <strong>新博主「{createdCredBanner.name}」一次性凭证（关闭后不再明文展示）：</strong>
                <span className="ml-1.5 font-mono">
                  账号 {createdCredBanner.account} / 初始密码 {createdCredBanner.password} / 绑定码 {createdCredBanner.bindPin}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const txt = `你好 ${createdCredBanner.name}，请用微信打开「ShowMe」小程序登录：\n账号：${createdCredBanner.account}\n初始密码：${createdCredBanner.password}\n（备用 6 位绑定码：${createdCredBanner.bindPin}）`;
                    navigator.clipboard?.writeText(txt).catch(() => {});
                    onNotify('已复制新博主一次性登录凭证');
                  }}
                  className="ts-btn-secondary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  复制凭证
                </button>
                <button
                  type="button"
                  onClick={() => setCreatedCredBanner(null)}
                  className="p-1 text-[#065F46]/70 hover:text-[#065F46] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="space-y-3 max-h-[680px] overflow-y-auto thin-scroll pr-1">
            {filteredCreators.map((c) => {
              const latestNote = c.opsFeedbackNotes?.[0];
              return (
                <div key={c.id} className="ts-surface p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-semibold text-[#0F172A]">{c.name}</span>
                        <span className="text-[12px] text-[#475569]">{c.xhsHandle}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-white text-[#334155] border border-[var(--line)] font-num">
                          {c.tokenBalance} 积分
                        </span>
                      </div>
                      <div className="text-[12px] text-[#475569] mt-0.5">
                        赛道：{c.niche || c.roleTitle}
                        {c.xhsAccountId ? ` · 小红书号 ${c.xhsAccountId}` : ''}
                        {c.contactInfo ? ` · 联系 ${c.contactInfo}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                          c.wecomUserId || c.wecomExternalUserId || c.wechatFriendAdded
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#F3F5F8] text-[#475569]'
                        }`}
                      >
                        {c.wecomUserId
                          ? `企微已连通：${c.wecomUserId}`
                          : c.wechatFriendAdded
                            ? '已加专属微信好友'
                            : '未加专属微信'}
                      </span>
                      <span
                        className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                          (c.onboardingStatus || 'active') === 'active'
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : c.onboardingStatus === 'plan_sent'
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'bg-[#FFF1F2] text-[#E11D48]'
                        }`}
                      >
                        {(c.onboardingStatus || 'active') === 'active'
                          ? '已激活开跑'
                          : c.onboardingStatus === 'pending_org_approval'
                            ? '待确认入队'
                            : c.onboardingStatus === 'plan_sent'
                              ? '待博主确认规划'
                              : c.onboardingStatus === 'revision_requested'
                                ? '规划待微调'
                                : '待出规划'}
                      </span>
                      <span
                        className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                          c.mpBound
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#FFFBEB] text-[#92400E]'
                        }`}
                      >
                        {c.mpBound ? '已绑定微信' : '待扫码绑定'}
                      </span>
                      {c.mpSubjectCode && (
                        <button
                          type="button"
                          onClick={() =>
                            setSubjectFilterCode((prev) =>
                              prev === c.mpSubjectCode ? '' : c.mpSubjectCode || ''
                            )
                          }
                          title={
                            c.mpSubjectSiblingNames?.length
                              ? `同一微信主体管理账号：${c.mpSubjectSiblingNames.join('、')}（点击筛选）`
                              : '点击筛选同一微信主体下的全部账号'
                          }
                          className={`text-[11px] px-2.5 py-1 rounded-full font-medium font-num border cursor-pointer ${
                            subjectFilterCode === c.mpSubjectCode
                              ? 'bg-[#0F172A] text-white border-[#0F172A]'
                              : (c.mpSubjectAccountCount || 1) > 1
                                ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                                : 'bg-white text-[#475569] border-[#E2E8F0]'
                          }`}
                        >
                          微信主体 {c.mpSubjectCode}
                          {(c.mpSubjectAccountCount || 1) > 1
                            ? ` · 共管 ${c.mpSubjectAccountCount} 号`
                            : ''}
                        </button>
                      )}
                      <span
                        className={`text-[11px] px-2.5 py-1 rounded-full font-medium font-num inline-flex items-center gap-1 ${
                          c.notesSyncStatus === 'synced'
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : c.notesSyncStatus === 'syncing'
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : c.notesSyncStatus === 'failed'
                                ? 'bg-[#FFF1F2] text-[#BE123C]'
                                : 'bg-[#F3F5F8] text-[#475569]'
                        }`}
                        title={
                          c.notesSyncStatus === 'pending_t1'
                            ? '今日刚加进来的博主明天（T+1）才能看到历史笔记数据'
                            : c.notesLastSyncedAt
                              ? `上次同步：${c.notesLastSyncedAt}`
                              : '尚未同步历史笔记'
                        }
                      >
                        {c.notesSyncStatus === 'syncing' && (
                          <RefreshCw className="w-3 h-3 animate-spin" />
                        )}
                        {c.notesSyncStatus === 'synced'
                          ? `历史笔记已同步 ${c.notesSyncCount || 0} 篇`
                          : c.notesSyncStatus === 'syncing'
                            ? '历史笔记同步中...'
                            : c.notesSyncStatus === 'pending_t1'
                              ? '待次日同步'
                              : c.notesSyncStatus === 'failed'
                                ? '未抓取到公开笔记'
                                : '未抓取历史笔记'}
                      </span>
                      {c.defaultBenchmarkBlogger && (
                        <span className="text-[11px] px-2.5 py-1 rounded-full font-medium bg-[#F3F5F8] text-[#334155]">
                          默认对标：{c.defaultBenchmarkBlogger}
                        </span>
                      )}
                      {c.geneCardId && (() => {
                        const gc = geneCards.find((g) => g.id === c.geneCardId);
                        return gc ? (
                          <span className="text-[11px] px-2.5 py-1 rounded-full font-medium bg-[#EFF6FF] text-[#1D4ED8]">
                            基因卡：{gc.prototype}/{gc.defaultAnchorLevel} · {gc.name.replace(/^通用原型\s+P-[A-E]\s*·\s*/, '')}
                          </span>
                        ) : null;
                      })()}
                    </div>
                  </div>

                  {c.onboardingProfile?.bloggerGoals && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded font-medium border ${
                          c.onboardingProfile.boundaries?.canShowFace
                            ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                            : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0]'
                        }`}
                      >
                        出镜：{c.onboardingProfile.boundaries?.canShowFace ? '可露脸' : '不露脸'}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] border border-[#FECACA] font-medium">
                        粉丝目标：{c.onboardingProfile.bloggerGoals.targetFollowers}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] font-medium">
                        月广目标：{c.onboardingProfile.bloggerGoals.targetMonthlyAdIncome}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] font-medium">
                        私域直播：{c.onboardingProfile.bloggerGoals.liveStreamPlan}
                      </span>
                    </div>
                  )}

                  {c.personaNotes && (
                    <div className="text-[12px] text-[#334155] bg-white px-3 py-1.5 rounded border border-[var(--line)]">
                      人设备注：{c.personaNotes}
                    </div>
                  )}

                  {latestNote && (
                    <div className="text-[12px] text-[#92400E] bg-[#FFFBEB] px-3 py-1.5 rounded">
                      最新复盘反哺（{latestNote.dateStr}）：{latestNote.note}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12px] px-2.5 py-1 rounded bg-[#0F172A] text-white font-mono">
                        账号：{c.loginAccount || '-'} · 密码已加密
                      </span>
                      <span className="text-[11px] px-2 py-1 rounded bg-white border border-[var(--line)] text-[#475569] font-num">
                        备用码：{c.bindPin || '------'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyBindInvite(c)}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        复制登录指引
                      </button>
                      {c.mpBound && (
                        <button
                          type="button"
                          onClick={() => handleUnbindMp(c)}
                          className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Unlink className="w-3 h-3" />
                          解绑微信
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleWechatFriendAdded(c)}
                        className={`ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer ${
                          c.wechatFriendAdded ? 'text-[#065F46] border-[#A7F3D0] bg-[#ECFDF5]' : ''
                        }`}
                      >
                        <Check className="w-3 h-3" />
                        {c.wechatFriendAdded ? '已加好友（点击取消）' : '标记已加好友'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openNoticeModal(c)}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <BellRing className="w-3 h-3" />
                        发人设/资料提醒
                      </button>
                      <button
                        type="button"
                        onClick={() => openCreatorIntel(c)}
                        className={`ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer ${
                          expandedCreatorIntelId === c.id ? 'bg-[#0F172A] text-white border-[#0F172A]' : ''
                        }`}
                      >
                        监控词与记忆 ({(c.memories || []).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => loadCreatorForEdit(c)}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => onGoToDispatch(c.id)}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer"
                      >
                        去派单
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const existingPost = xhsPosts.find(
                            (p) => p.creatorId === c.id && p.dateStr === todayStr
                          );
                          onGoToXhs(c.id, existingPost);
                        }}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer"
                      >
                        看成稿
                      </button>
                      <button
                        type="button"
                        disabled={syncingHistoryId === c.id}
                        onClick={() =>
                          handleSyncHistoryNotes(c, c.notesSyncStatus === 'synced')
                        }
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        title={
                          c.notesSyncStatus === 'synced'
                            ? '增量刷新该账号近 30 天笔记与前 3 篇高互动评论'
                            : '优先查共享缓存，未命中自动抓取近 30 天笔记'
                        }
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${syncingHistoryId === c.id ? 'animate-spin' : ''}`}
                        />
                        {syncingHistoryId === c.id ? '刷新中...' : '刷新历史缓存'}
                      </button>
                      {c.orgId &&
                        c.orgId !== 'org-individual' &&
                        c.orgAdmissionStatus !== 'removed' && (
                          <button
                            type="button"
                            onClick={() => setRemovingFromOrgTarget(c)}
                            className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#9A3412] border-[#FED7AA] hover:bg-[#FFF7ED] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <UserMinus className="w-3 h-3" />
                            移出机构
                          </button>
                        )}
                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={deletingCreatorId === c.id}
                          onClick={() => handleDeleteCreator(c)}
                          className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          {deletingCreatorId === c.id ? '移除中...' : '移除档案'}
                        </button>
                      )}
                    </div>
                  </div>

                  {expandedCreatorIntelId === c.id && (
                    <div className="rounded-[8px] border border-[#CBD5E1] bg-white p-3.5 space-y-3 mt-2">
                      <div className="space-y-2">
                        <div className="text-[12.5px] font-semibold text-[#0F172A]">
                          监控关键词 & 对标博主（最多 3 个，供「选题中心」自动获取灵感）
                        </div>
                        <input
                          value={monitorKeywordsDraft}
                          onChange={(e) => setMonitorKeywordsDraft(e.target.value)}
                          placeholder="监控关键词，顿号或逗号分隔，如：油痘肌、夏日定妆、防晒避坑"
                          className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                        />
                        {(xhsCacheCatalog?.keywords?.length || 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1 text-[11px]">
                            <span className="text-[#64748B]">本地已备好关键词：</span>
                            {xhsCacheCatalog!.keywords.map((kw) => (
                              <button
                                key={kw.keyword}
                                type="button"
                                onClick={() => {
                                  const existing = monitorKeywordsDraft
                                    .split(/[,，、\n\s]+/)
                                    .map((k) => k.replace(/^#/, '').trim())
                                    .filter(Boolean);
                                  if (
                                    existing.some(
                                      (x) => x.toLowerCase() === kw.displayLabel.toLowerCase()
                                    )
                                  ) {
                                    return;
                                  }
                                  setMonitorKeywordsDraft(
                                    [...existing, kw.displayLabel].join('、')
                                  );
                                }}
                                className="px-2 py-0.5 rounded bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] hover:border-[#E11D48] cursor-pointer"
                                title={`已缓存 ${kw.itemCount} 篇`}
                              >
                                +#{kw.displayLabel}
                              </button>
                            ))}
                          </div>
                        )}
                        {(xhsCacheCatalog?.accounts?.length || 0) > 0 && (
                          <div className="flex flex-wrap items-center gap-1 text-[11px] max-h-20 overflow-y-auto thin-scroll">
                            <span className="text-[#64748B]">本地已缓存账号：</span>
                            {xhsCacheCatalog!.accounts.map((acc) => {
                              const picked = benchmarkDrafts.some(
                                (b) =>
                                  (acc.xhsUserId && b.xhsUserId === acc.xhsUserId) ||
                                  (acc.redId && b.rawInput === acc.redId) ||
                                  b.nickname === acc.nickname
                              );
                              return (
                                <button
                                  key={acc.xhsUserId}
                                  type="button"
                                  onClick={() => {
                                    if (picked) return;
                                    if (benchmarkDrafts.length >= 3) {
                                      onNotify('每个账号最多只能对标 3 个博主');
                                      return;
                                    }
                                    setBenchmarkDrafts((prev) => [
                                      ...prev,
                                      {
                                        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                        nickname: acc.nickname,
                                        rawInput: acc.redId || acc.xhsUserId,
                                        xhsUserId: acc.xhsUserId,
                                        styleNote: '',
                                      },
                                    ]);
                                  }}
                                  className={`px-2 py-0.5 rounded border cursor-pointer ${
                                    picked
                                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                      : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#0F172A]'
                                  }`}
                                  title={`已缓存 ${acc.noteCount} 篇`}
                                >
                                  {picked ? acc.nickname : `+${acc.nickname}`}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <div className="space-y-1.5">
                          {benchmarkDrafts.map((bm, idx) => (
                            <div key={bm.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                              <input
                                value={bm.nickname}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setBenchmarkDrafts((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, nickname: val } : item))
                                  );
                                }}
                                placeholder="对标昵称"
                                className="ts-input sm:col-span-3 px-2 py-1 text-[11.5px]"
                              />
                              <input
                                value={bm.rawInput}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setBenchmarkDrafts((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, rawInput: val } : item))
                                  );
                                }}
                                placeholder="小红书号/主页链接"
                                className="ts-input sm:col-span-4 px-2 py-1 text-[11.5px]"
                              />
                              <input
                                value={bm.styleNote || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setBenchmarkDrafts((prev) =>
                                    prev.map((item, i) => (i === idx ? { ...item, styleNote: val } : item))
                                  );
                                }}
                                placeholder="风格备注（可选）"
                                className="ts-input sm:col-span-4 px-2 py-1 text-[11.5px]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setBenchmarkDrafts((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="sm:col-span-1 text-[11px] text-[#BE123C] cursor-pointer"
                              >
                                删
                              </button>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={benchmarkDrafts.length >= 3}
                            onClick={() =>
                              setBenchmarkDrafts((prev) =>
                                prev.length >= 3
                                  ? prev
                                  : [
                                      ...prev,
                                      { id: `bm-${Date.now()}`, nickname: '', rawInput: '', styleNote: '' },
                                    ]
                              )
                            }
                            className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            {benchmarkDrafts.length >= 3 ? '已达 3 个对标上限' : `+ 添加对标博主 (${benchmarkDrafts.length}/3)`}
                          </button>
                          <button
                            type="button"
                            disabled={savingMonitoring}
                            onClick={() => handleSaveMonitoring(c.id)}
                            className="ts-btn-primary px-3 py-1 text-[11.5px] cursor-pointer disabled:opacity-50"
                          >
                            {savingMonitoring ? '保存中...' : '保存监控配置'}
                          </button>
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-[#E2E8F0] space-y-2">
                        <div className="text-[12.5px] font-semibold text-[#0F172A]">
                          AI 人设记忆库（{(c.memories || []).length} 条 · 破冰回答会自动沉淀于此）
                        </div>
                        <div className="flex flex-wrap gap-1.5 items-center">
                          <select
                            aria-label="记忆分类"
                            value={newMemCategory}
                            onChange={(e) => setNewMemCategory(e.target.value as AgentMemoryItem['category'])}
                            className="ts-input px-2 py-1 text-[11.5px]"
                          >
                            <option value="人设标签">人设标签</option>
                            <option value="表达习惯">表达习惯</option>
                            <option value="真实经历">真实经历</option>
                            <option value="商业偏好">商业偏好</option>
                          </select>
                          <input
                            value={newMemContent}
                            onChange={(e) => setNewMemContent(e.target.value)}
                            placeholder="手动补充一条人设事实/偏好，如：油敏皮不接猛药刷酸"
                            className="ts-input flex-1 min-w-[200px] px-2.5 py-1 text-[12px]"
                          />
                          <button
                            type="button"
                            disabled={savingMemory}
                            onClick={() => handleAddMemory(c.id)}
                            className="ts-btn-primary px-3 py-1 text-[11.5px] cursor-pointer disabled:opacity-50"
                          >
                            添加记忆
                          </button>
                        </div>
                        {(c.memories || []).length > 0 && (
                          <div className="space-y-1.5 max-h-[180px] overflow-y-auto thin-scroll">
                            {(c.memories || []).map((mem) => (
                              <div
                                key={mem.id}
                                className="flex items-start justify-between gap-2 rounded bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1.5 text-[11.5px]"
                              >
                                <div className="min-w-0 flex-1">
                                  <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#334155] font-medium">
                                    {mem.category}
                                  </span>
                                  <span className="text-[#0F172A]">{mem.content}</span>
                                  <span className="ml-2 text-[#64748B]">({mem.source})</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMemory(c.id, mem.id)}
                                  className="text-[#BE123C] shrink-0 cursor-pointer"
                                >
                                  删除
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Super Admin Org Mode Switch (MCN vs Enterprise KOS) */}
      {isSuperAdmin && organizations.length > 0 && (
        <div className="ts-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
              机构业务模式配置（MCN 三段式 vs 企业门店 KOS）
            </h3>
            <span className="text-[11.5px] text-[#64748B]">
              MCN 模式自动禁用 32 题兜底、启用审核即生成草稿与双角色切换
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {organizations
              .filter((o) => o.id !== 'org-individual')
              .map((o) => {
                const isMcn = o.orgType === 'mcn';
                return (
                  <div
                    key={o.id}
                    className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 flex items-center gap-3 text-[12px]"
                  >
                    <div>
                      <span className="font-semibold text-[#0F172A]">{o.orgName}</span>
                      <span
                        className={`ml-2 text-[11px] px-2 py-0.5 rounded-[4px] font-medium ${
                          isMcn ? 'bg-[#FFF1F2] text-[#BE123C]' : 'bg-white border border-[#E2E8F0] text-[#475569]'
                        }`}
                      >
                        {isMcn ? 'MCN 三段式' : '企业门店 KOS'}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={updatingOrgId === o.id}
                      onClick={() => handleToggleOrgType(o)}
                      className="ts-btn-secondary px-2 py-1 text-[11px] cursor-pointer disabled:opacity-50"
                    >
                      {updatingOrgId === o.id ? '切换中...' : isMcn ? '切回 KOS' : '设为 MCN'}
                    </button>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Operator Accounts Management with Role-Based Access Control UI */}
      <div className="ts-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
          <h3 className="text-[15px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
            <KeyRound className="w-4 h-4 text-[#E11D48]" />
            后台管理账号（{adminUsers.length} 个 · 运营 / 机构主理人）
          </h3>
          <span className="text-[12px] text-[#475569]">
            {isSuperAdmin
              ? '主管理员可新增运营审核员或机构主理人并重置密码；操作自动留痕'
              : isMcnWorkspaceManager
                ? '机构主理人可在本机构范围内新增、重置或删除运营审核员子账号'
                : '当前为运营审核员权限：仅可修改本人密码，如需增删账号请联系主管理员'}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {canManageSubOperators && (
            <form onSubmit={handleCreateOperator} className="lg:col-span-5 ts-surface p-4 space-y-3">
              <div className="text-[13px] font-semibold text-[#0F172A]">新增后台管理账号</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#475569] mb-1">登录账号 *</label>
                  <input
                    required
                    value={opUsername}
                    onChange={(e) => setOpUsername(e.target.value)}
                    placeholder={opRole === 'org_manager' ? '如：boss_shanye' : '如：ops_li'}
                    className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#475569] mb-1">
                    {opRole === 'org_manager'
                      ? '机构主理人称呼'
                      : opRole === 'super_admin'
                        ? '主管理员称呼'
                        : '审核员称呼'}
                  </label>
                  <input
                    value={opDisplayName}
                    onChange={(e) => setOpDisplayName(e.target.value)}
                    placeholder={
                      opRole === 'org_manager'
                        ? '如：王总（山野肌研所）'
                        : opRole === 'super_admin'
                          ? '如：总控管理员'
                          : '如：李运营'
                    }
                    className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#475569] mb-1">初始密码（至少 6 位） *</label>
                  <input
                    required
                    type="password"
                    value={opPassword}
                    onChange={(e) => setOpPassword(e.target.value)}
                    placeholder="请设置登录密码"
                    className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#475569] mb-1">账号角色</label>
                  {isSuperAdmin ? (
                    <select
                      value={opRole}
                      onChange={(e) => {
                        const nextRole = e.target.value as 'operator' | 'super_admin' | 'org_manager';
                        setOpRole(nextRole);
                        if (nextRole === 'org_manager') {
                          setOpAllowedOrgIds((prev) => {
                            const filtered = prev.filter((id) => id !== 'org-individual');
                            return filtered.length > 0 ? [filtered[0]] : [];
                          });
                        }
                      }}
                      className="ts-input w-full px-2.5 py-2 text-[12.5px] bg-white"
                    >
                      <option value="operator">运营审核员</option>
                      <option value="org_manager">机构主理人</option>
                      <option value="super_admin">平台超管</option>
                    </select>
                  ) : (
                    <div className="ts-input w-full px-2.5 py-2 text-[12.5px] bg-[#F8FAFC] text-[#334155]">
                      本机构运营审核员
                    </div>
                  )}
                </div>
              </div>
              {isSuperAdmin && (opRole === 'operator' || opRole === 'org_manager') && organizations.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#475569]">
                    {opRole === 'org_manager'
                      ? '绑定所属机构（单选必选，主理人仅能看到并管理该机构的团队与品牌词库）'
                      : '可见机构范围（全不选则可管辖全部博主，勾选后仅看所选机构）'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {organizations
                      .filter((o) => opRole !== 'org_manager' || o.id !== 'org-individual')
                      .map((o) => {
                        const checked = opAllowedOrgIds.includes(o.id);
                        return (
                          <label
                            key={o.id}
                            className={`px-2.5 py-1 rounded border text-[11px] inline-flex items-center gap-1.5 cursor-pointer ${
                              checked
                                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                : 'bg-white text-[#334155] border-[var(--line)]'
                            }`}
                          >
                            <input
                              type={opRole === 'org_manager' ? 'radio' : 'checkbox'}
                              name={opRole === 'org_manager' ? 'org-manager-single-org' : undefined}
                              className="sr-only"
                              checked={checked}
                              onChange={() =>
                                setOpAllowedOrgIds((prev) =>
                                  opRole === 'org_manager'
                                    ? [o.id]
                                    : prev.includes(o.id)
                                      ? prev.filter((id) => id !== o.id)
                                      : [...prev, o.id]
                                )
                              }
                            />
                            {o.id === 'org-individual' ? '独立个人博主池' : o.orgName}
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}
              {opRole === 'org_manager' && (
                <label className="flex items-center gap-2 text-[12px] text-[#334155] cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={opCanOperateWorkspace}
                    onChange={(e) => setOpCanOperateWorkspace(e.target.checked)}
                  />
                  <span>允许同时进入运营工作台（机构与运营双角色）</span>
                </label>
              )}
              <button
                type="submit"
                disabled={savingOp}
                className="ts-btn-primary w-full py-2 text-[13px] cursor-pointer"
              >
                {savingOp ? '创建中...' : '创建运营账号'}
              </button>
            </form>
          )}

          <div className={`${canManageSubOperators ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-2.5`}>
            {adminUsers.map((u) => {
              const isSelf = currentAdmin?.id === u.id;
              const canManagePassword =
                isSuperAdmin || isSelf || (isMcnWorkspaceManager && u.role === 'operator');
              const canDeleteUser =
                !isSelf && (isSuperAdmin || (isMcnWorkspaceManager && u.role === 'operator'));
              return (
                <div
                  key={u.id}
                  className="ts-surface p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold text-[#0F172A]">
                        {u.displayName}
                      </span>
                      <span className="text-[12px] font-mono text-[#475569]">@{u.username}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-white border border-[var(--line)] text-[#4B5563]">
                        {u.role === 'super_admin'
                          ? '主管理员'
                          : u.role === 'org_manager'
                            ? '机构主理人'
                            : '运营审核员'}
                      </span>
                      {u.role === 'org_manager' && u.canOperateWorkspace && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] font-medium">
                          双角色 · 可进运营台
                        </span>
                      )}
                      {isSelf && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46]">
                          当前登录
                        </span>
                      )}
                      {(u.role === 'operator' || u.role === 'org_manager') &&
                        Array.isArray(u.allowedOrgIds) &&
                        u.allowedOrgIds.length > 0 && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8]">
                          {u.role === 'org_manager' ? '所属机构：' : '限定机构：'}
                          {u.allowedOrgIds.map((id) => (id === 'org-individual' ? '个人池' : orgNameMap[id] || id)).join(' / ')}
                        </span>
                      )}
                    </div>
                    {u.createdAt && (
                      <div className="text-[11px] text-[#64748B] mt-0.5 font-num">
                        创建于 {u.createdAt}
                      </div>
                    )}
                  </div>

                  {canManagePassword && (
                    <div className="flex flex-wrap items-center gap-2">
                      {isSuperAdmin && u.role === 'org_manager' && (
                        <button
                          type="button"
                          disabled={updatingOpId === u.id}
                          onClick={() => handleToggleUserWorkspace(u)}
                          className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] cursor-pointer disabled:opacity-50"
                        >
                          {u.canOperateWorkspace ? '关闭运营台' : '授权运营台'}
                        </button>
                      )}
                      <input
                        type="password"
                        value={resetPwdMap[u.id] || ''}
                        onChange={(e) =>
                          setResetPwdMap((prev) => ({ ...prev, [u.id]: e.target.value }))
                        }
                        placeholder="输入新密码（≥6位）"
                        className="ts-input w-40 px-2.5 py-1.5 text-[12px] bg-white"
                      />
                      <button
                        type="button"
                        disabled={updatingOpId === u.id}
                        onClick={() => handleResetOperatorPassword(u.id, u.username)}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                      >
                        {updatingOpId === u.id
                          ? '更新中...'
                          : !isSelf && (isSuperAdmin || isMcnWorkspaceManager)
                            ? '重置密码'
                            : '改密码'}
                      </button>
                      {canDeleteUser && (
                        <button
                          type="button"
                          disabled={deletingOpId === u.id}
                          onClick={() => handleDeleteOperator(u)}
                          className="ts-btn-secondary px-2.5 py-1.5 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {deletingOpId === u.id ? '删除中...' : '删除'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      </main>

      {/* Invite Bloggers Modal (Direction C Crisp SaaS) */}
      {showInviteModal && activeSingleOrg && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4">
          <div className="w-full max-w-[540px] bg-white rounded-[12px] border border-[#E2E8F0] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-bold text-[#0F172A]">邀请博主加入「{activeSingleOrg.orgName}」</h3>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  一键复制带直达链接的微信群邀请话术，或下载永久小程序码。
                </p>
                {isSuperAdmin && partnerOrgs.length > 1 && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-[11.5px] text-[#475569] shrink-0">切换机构：</span>
                    <select
                      aria-label="切换邀请机构"
                      value={activeSingleOrg.id}
                      onChange={(e) => void openInviteModal(false, inviteEnvVersion, e.target.value)}
                      className="ts-input px-2.5 py-1 text-[12px] bg-[#F3F5F8]"
                    >
                      {partnerOrgs.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.orgName}（{o.inviteToken}）
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-[#64748B]">唯一机构码</div>
                <div className="font-mono text-[16px] font-bold text-[#0F172A]">{activeSingleOrg.inviteToken}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(activeSingleOrg.inviteToken).catch(() => {});
                  onNotify(`已复制机构码 ${activeSingleOrg.inviteToken}`);
                }}
                className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                复制机构码
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setInviteEnvVersion('release');
                  void openInviteModal(true, 'release');
                }}
                className={`px-3 py-1.5 rounded-[6px] text-[12px] font-semibold cursor-pointer border ${
                  inviteEnvVersion === 'release'
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#475569] border-[#E2E8F0]'
                }`}
              >
                正式版（对外发群）
              </button>
              <button
                type="button"
                onClick={() => {
                  setInviteEnvVersion('trial');
                  void openInviteModal(true, 'trial');
                }}
                className={`px-3 py-1.5 rounded-[6px] text-[12px] font-semibold cursor-pointer border ${
                  inviteEnvVersion === 'trial'
                    ? 'bg-[#E11D48] text-white border-[#E11D48]'
                    : 'bg-white text-[#475569] border-[#E2E8F0]'
                }`}
              >
                体验版（审核前自测）
              </button>
            </div>
            <div className="text-[11.5px] text-[#64748B]">
              正式版链接会拉起微信已发布线上版；若 v3.2.4 尚未审核发布，请先在微信公众平台设为体验版后切至「体验版」自测。
            </div>

            {inviteLoading ? (
              <div className="rounded-[8px] bg-[#F3F5F8] p-6 text-center text-[12.5px] text-[#64748B]">
                正在调用微信接口生成 30 天直达链接与永久小程序码…
              </div>
            ) : inviteAssets ? (
              <div className="space-y-3">
                <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#0F172A]">微信群邀请话术</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(inviteAssets.inviteCopyText).catch(() => {});
                        onNotify('已复制微信群邀请话术');
                      }}
                      className="ts-btn-accent px-3 py-1 text-[12px] cursor-pointer"
                    >
                      一键复制群话术
                    </button>
                  </div>
                  <pre className="text-[12px] text-[#334155] whitespace-pre-wrap leading-relaxed font-sans bg-white border border-[#E2E8F0] rounded-[6px] p-2.5">
                    {inviteAssets.inviteCopyText}
                  </pre>
                  {inviteAssets.urlLinkWarning && (
                    <div className="text-[11.5px] text-[#92400E] bg-[#FFFBEB] px-2.5 py-1.5 rounded">
                      直达链接提示：{inviteAssets.urlLinkWarning}
                    </div>
                  )}
                </div>

                <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 flex items-center gap-4">
                  {inviteAssets.wxaCodeUrl ? (
                    <>
                      <img
                        src={inviteAssets.wxaCodeUrl}
                        alt="永久机构小程序码"
                        className="w-24 h-24 rounded border border-[#E2E8F0] bg-white object-contain shrink-0"
                      />
                      <div className="space-y-1.5">
                        <div className="text-[12.5px] font-semibold text-[#0F172A]">永久机构小程序码</div>
                        <div className="text-[11.5px] text-[#64748B]">
                          扫码免手输自动锁定「{activeSingleOrg.orgName}」
                        </div>
                        <a
                          href={inviteAssets.wxaCodeUrl}
                          download={`showme-${activeSingleOrg.inviteToken}-wxacode.png`}
                          className="ts-btn-primary inline-flex items-center px-3 py-1 text-[11.5px]"
                        >
                          下载 PNG
                        </a>
                      </div>
                    </>
                  ) : (
                    <div className="text-[12px] text-[#92400E]">
                      永久小程序码提示：{inviteAssets.wxaCodeWarning || '暂未生成'}
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => openInviteModal(true)}
                    className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                  >
                    重新生成
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(false)}
                    className="ts-btn-primary px-4 py-1.5 text-[12px] cursor-pointer"
                  >
                    完成
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {noticeTargetCreator && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          onClick={() => setNoticeTargetCreator(null)}
        >
          <form
            onSubmit={handleSubmitCreatorNotice}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[12px] bg-white border border-[#E2E8F0] shadow-xl p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold text-[#0F172A]">
                发送提醒给「{noticeTargetCreator.name}」
              </h3>
              <button
                type="button"
                onClick={() => setNoticeTargetCreator(null)}
                className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                aria-label="关闭弹窗"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11.5px] text-[#475569] mb-1">提醒类型</label>
                <select
                  value={noticeType}
                  onChange={(e) =>
                    setNoticeType(e.target.value as 'persona_update' | 'account_plan_update' | 'ops_notice')
                  }
                  className="ts-input w-full px-2.5 py-1.5 text-[12.5px] bg-white"
                >
                  <option value="persona_update">修改主页人设/简介</option>
                  <option value="account_plan_update">账号定位更新</option>
                  <option value="ops_notice">其他资料问题提醒</option>
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] text-[#475569] mb-1">引导跳转页面</label>
                <select
                  value={noticeJumpTarget}
                  onChange={(e) =>
                    setNoticeJumpTarget(e.target.value as 'plan' | 'profile' | 'none')
                  }
                  className="ts-input w-full px-2.5 py-1.5 text-[12.5px] bg-white"
                >
                  <option value="plan">去查看账号定位与规划</option>
                  <option value="profile">去修改资料与拍摄底线</option>
                  <option value="none">仅阅读提醒</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">提醒标题</label>
              <input
                value={noticeTitle}
                onChange={(e) => setNoticeTitle(e.target.value)}
                placeholder="例如：请核对并更新小红书简介"
                className="ts-input w-full px-3 py-1.5 text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">具体修改说明</label>
              <textarea
                rows={4}
                value={noticeContent}
                onChange={(e) => setNoticeContent(e.target.value)}
                placeholder="写清需要博主调整的人设、昵称、简介或其他资料细节..."
                className="ts-input w-full px-3 py-2 text-[12.5px]"
              />
            </div>
            <label className="flex items-start gap-2 text-[12px] text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={noticeAutoPopup}
                onChange={(e) => setNoticeAutoPopup(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                博主下次打开小程序首页时自动弹窗提醒（关闭弹窗后，右上角铃铛仍保留红点）
              </span>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNoticeTargetCreator(null)}
                className="ts-btn-secondary px-4 py-1.5 text-[12.5px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={sendingNotice}
                className="ts-btn-accent px-4 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
              >
                {sendingNotice ? '发送中...' : '确认发送提醒'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Secondary Confirmation Modal: Remove Member from Org (Safe Detach) */}
      {removingFromOrgTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 p-4 flex items-center justify-center modal-backdrop-contain"
          onClick={() => !removingFromOrgBusy && setRemovingFromOrgTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="确认移出机构"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[12px] border border-[#E2E8F0] shadow-xl max-w-md w-full p-5 space-y-4"
          >
            <div className="space-y-1">
              <h3 className="text-[15.5px] font-bold text-[#0F172A]">
                确认将「{removingFromOrgTarget.name}」移出机构？
              </h3>
              <p className="text-[12.5px] text-[#475569] leading-relaxed">
                移出后将立即解除该小红书号与「{removingFromOrgTarget.orgName || '原机构'}」的绑定关系，并清理该号名下的待办任务与未发布草稿。
              </p>
              <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2 text-[12px] text-[#334155]">
                已赚积分与历史记录完整保留，且<strong>不会影响同一微信主体下绑定的其他小红书账号</strong>。
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={removingFromOrgBusy}
                onClick={() => setRemovingFromOrgTarget(null)}
                className="ts-btn-secondary px-4 py-1.5 text-[12.5px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={removingFromOrgBusy}
                onClick={handleConfirmRemoveFromOrg}
                className="ts-btn-accent px-4 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
              >
                {removingFromOrgBusy ? '处理中...' : '确认移出机构'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* T+1 Missing Benchmarks / Keywords Popup */}
      {t1MissingModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 p-4 flex items-center justify-center"
          onClick={() => setT1MissingModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="待次日准备数据提醒"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[12px] shadow-2xl max-w-md w-full p-5 space-y-4 border border-[#E2E8F0]"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold text-[#0F172A]">
                已保存，以下新增项将于明天准备好数据
              </h3>
              <button
                type="button"
                aria-label="关闭弹窗"
                onClick={() => setT1MissingModal(null)}
                className="w-7 h-7 rounded-full hover:bg-[#F1F5F9] flex items-center justify-center text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-[#475569] leading-relaxed">
              以下新增的对标账号 / 关键词目前本地暂无数据，已为您登记，我们会在明天（T+1）把数据准备好。其余已有数据的项已生效，现在即可查看和使用。
            </p>
            <div className="space-y-2.5 text-[12px]">
              {t1MissingModal.benchmarks.length > 0 && (
                <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1.5">
                  <div className="font-semibold text-[#0F172A]">待准备的对标账号</div>
                  <div className="flex flex-wrap gap-1.5">
                    {t1MissingModal.benchmarks.map((name, i) => (
                      <span
                        key={`${name}-${i}`}
                        className="px-2 py-0.5 rounded bg-white border border-[#CBD5E1] text-[#334155]"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {t1MissingModal.keywords.length > 0 && (
                <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1.5">
                  <div className="font-semibold text-[#0F172A]">待准备的关键词</div>
                  <div className="flex flex-wrap gap-1.5">
                    {t1MissingModal.keywords.map((kw, i) => (
                      <span
                        key={`${kw}-${i}`}
                        className="px-2 py-0.5 rounded bg-white border border-[#FECDD3] text-[#BE123C]"
                      >
                        #{kw}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setT1MissingModal(null)}
                className="ts-btn-accent px-5 py-1.5 text-[12.5px] cursor-pointer"
              >
                知道了
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
