import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BellRing,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Flame,
  Layers,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlink,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  AccountGeneCard,
  AccountTier,
  AdminUser,
  AgentMemoryItem,
  BenchmarkAccountItem,
  BenchmarkStylePreset,
  CrawlBenchmarkStatus,
  CrawlKeywordStatus,
  CreatorProfile,
  DailyXhsPost,
  LockedSkinItem,
  MicroTask,
  NativeSkinType,
  OperatorKnowledgeBase,
  Organization,
  OrgInviteAssets,
  SharedProfileExportMeta,
  TrackGroup,
  XhsCacheCatalogResponse,
} from '../../types';
import { api } from '../../api';
import { OnboardingPlanPanel } from './OnboardingPlanPanel';
import { getBenchmarkProfileUrl, parseBenchmarkBloggerLink } from './utils';

type DrawerTab = 'profile' | 'plan' | 'preferences' | 'account';
type ListFilter = 'all' | 'pending_plan' | 'pending_sync' | 'multi_subject';

interface AccountManagementPanelProps {
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  xhsPosts: DailyXhsPost[];
  todayStr: string;
  currentAdmin: AdminUser | null;
  geneCards?: AccountGeneCard[];
  trackGroups?: TrackGroup[];
  sharedProfileMeta?: SharedProfileExportMeta | null;
  knowledgeBase?: OperatorKnowledgeBase;
  focusDrawerSignal?: {
    creatorId: string;
    tab: DrawerTab;
    nonce: number;
  } | null;
  onOrganizationsChange?: (orgs: Organization[]) => void;
  onTrackGroupsChange?: (groups: TrackGroup[]) => void;
  onSharedProfileMetaChange?: (meta: SharedProfileExportMeta | null) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onKnowledgeBaseChange?: (kb: OperatorKnowledgeBase) => void;
  onGoToDispatch: (creatorId: string) => void;
  onGoToXhs: (creatorId: string, post?: DailyXhsPost | null) => void;
  onNotify: (msg: string) => void;
}

function getCreatorPlanBadge(c: CreatorProfile): { label: string; cls: string } {
  const st = c.onboardingStatus || 'active';
  if (c.orgAdmissionStatus === 'pending_approval' || st === 'pending_org_approval') {
    return { label: '待准入', cls: 'bg-[#FFF7ED] text-[#C2410C] border-[#FDBA74]' };
  }
  if (st === 'active') {
    return { label: '已激活开跑', cls: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]' };
  }
  if (st === 'plan_sent') {
    return { label: '待博主确认', cls: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]' };
  }
  if (st === 'revision_requested') {
    return { label: '规划待微调', cls: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]' };
  }
  return { label: '待出规划', cls: 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]' };
}

function formatSyncBadge(c: CreatorProfile): { label: string; cls: string } {
  if (c.notesSyncStatus === 'synced') {
    return { label: `已同步 ${c.notesSyncCount || 0} 篇`, cls: 'bg-[#ECFDF5] text-[#065F46]' };
  }
  if (c.notesSyncStatus === 'syncing') {
    return { label: '同步中...', cls: 'bg-[#EFF6FF] text-[#1D4ED8]' };
  }
  if (c.notesSyncStatus === 'pending_t1') {
    return { label: '待次日同步', cls: 'bg-[#F8FAFC] text-[#475569]' };
  }
  if (c.notesSyncStatus === 'failed') {
    return { label: '待重试同步', cls: 'bg-[#FFF1F2] text-[#BE123C]' };
  }
  return { label: '未同步笔记', cls: 'bg-[#F3F5F8] text-[#64748B]' };
}

function stripGeneJargon(name?: string): string {
  return String(name || '').replace(/^通用原型\s+P-[A-E]\s*·\s*/, '').trim();
}

const STAGE0_SKIN_OPTIONS: Array<{
  type: NativeSkinType;
  label: string;
  defaultCoverMode: string;
  defaultFontFamily: string;
  defaultMaxCoverElements: number;
}> = [
  {
    type: 'real_photo_minimal',
    label: '纯实拍极简封面 (real_photo_minimal)',
    defaultCoverMode: 'real_photo_zero_text',
    defaultFontFamily: 'none',
    defaultMaxCoverElements: 0,
  },
  {
    type: 'light_bottle_hero',
    label: '浅底大瓶主视觉 (light_bottle_hero)',
    defaultCoverMode: 'light_solid_large_bottles',
    defaultFontFamily: 'PingFang-SC-Semibold',
    defaultMaxCoverElements: 3,
  },
  {
    type: 'minimal_white_table',
    label: '极简白底表格清单 (minimal_white_table)',
    defaultCoverMode: 'minimal_white_table',
    defaultFontFamily: 'NotoSansSC-Medium',
    defaultMaxCoverElements: 3,
  },
  {
    type: 'single_image_short',
    label: '1图短帖轨 (single_image_short)',
    defaultCoverMode: 'single_image_short',
    defaultFontFamily: 'PingFang-SC-Medium',
    defaultMaxCoverElements: 1,
  },
];

function computeLocalEffectiveKeywords(groupKw: string[], uniqueKw: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...groupKw, ...uniqueKw]) {
    const token = String(raw || '').replace(/^#+/, '').trim();
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(token);
  }
  return out;
}

export const AccountManagementPanel: React.FC<AccountManagementPanelProps> = ({
  organizations,
  humanCreators,
  xhsPosts,
  todayStr,
  currentAdmin,
  geneCards = [],
  trackGroups = [],
  sharedProfileMeta = null,
  knowledgeBase,
  focusDrawerSignal = null,
  onOrganizationsChange,
  onTrackGroupsChange,
  onSharedProfileMetaChange,
  onCreatorsChange,
  onMicroTasksChange,
  onXhsPostsChange,
  onKnowledgeBaseChange,
  onGoToDispatch,
  onGoToXhs,
  onNotify,
}) => {
  const isSuperAdmin = currentAdmin?.role === 'super_admin';

  // List filter & search
  const [creatorSearch, setCreatorSearch] = useState('');
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  const [subjectFilterCode, setSubjectFilterCode] = useState('');

  // Drawer state
  const [drawerCreatorId, setDrawerCreatorId] = useState('');
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('profile');

  // Profile edit form inside drawer Tab 1
  const [cName, setCName] = useState('');
  const [cHandle, setCHandle] = useState('');
  const [cXhsId, setCXhsId] = useState('');
  const [cContact, setCContact] = useState('');
  const [cWecomUserId, setCWecomUserId] = useState('');
  const [cNiche, setCNiche] = useState('');
  const [cPersona, setCPersona] = useState('');
  const [cBenchmarkBlogger, setCBenchmarkBlogger] = useState('');
  const [cGeneCardId, setCGeneCardId] = useState('');
  const [cPreferredCoverTemplate, setCPreferredCoverTemplate] = useState('');
  const [cDefaultKeywords, setCDefaultKeywords] = useState('');
  const [cAutoRelease, setCAutoRelease] = useState(false);
  const [cTrackId, setCTrackId] = useState('oily_acne');
  const [cOperatorId, setCOperatorId] = useState('op_manmanzi');
  const [cAccountTier, setCAccountTier] = useState<AccountTier>('L1_REAL_OLD_ACCOUNT');
  const [cUniqueKeywords, setCUniqueKeywords] = useState<[string, string, string]>(['', '', '']);
  const [cHardBoundaries, setCHardBoundaries] = useState('');
  const [cMonthlyReviewDue, setCMonthlyReviewDue] = useState('2027-01-26');
  const [lockedSkinsDraft, setLockedSkinsDraft] = useState<LockedSkinItem[]>([]);
  const [savingStage0Config, setSavingStage0Config] = useState(false);

  // Track Groups modal & Shared Snapshot export
  const [showTrackGroupsModal, setShowTrackGroupsModal] = useState(false);
  const [trackGroupsDraft, setTrackGroupsDraft] = useState<TrackGroup[]>([]);
  const [savingTrackGroups, setSavingTrackGroups] = useState(false);
  const [exportingSnapshot, setExportingSnapshot] = useState(false);
  const [showSkincareBenchmarks, setShowSkincareBenchmarks] = useState(false);
  const [benchmarkStyles, setBenchmarkStyles] = useState<BenchmarkStylePreset[]>([]);
  const [savingCreator, setSavingCreator] = useState(false);

  // Preferences Tab (Tab 3: long-term benchmarks, long-term keywords, T+1 status & AI memories)
  const [monitorKeywordsDraft, setMonitorKeywordsDraft] = useState('');
  const [benchmarkDrafts, setBenchmarkDrafts] = useState<BenchmarkAccountItem[]>([]);
  const [newBmNickname, setNewBmNickname] = useState('');
  const [newBmRawInput, setNewBmRawInput] = useState('');
  const [bmLinkError, setBmLinkError] = useState('');
  const [editingBmLinkId, setEditingBmLinkId] = useState('');
  const [editingBmLinkValue, setEditingBmLinkValue] = useState('');
  const [savingMonitoring, setSavingMonitoring] = useState(false);
  const [newMemCategory, setNewMemCategory] = useState<AgentMemoryItem['category']>('人设标签');
  const [newMemContent, setNewMemContent] = useState('');
  const [savingMemory, setSavingMemory] = useState(false);
  const [xhsCacheCatalog, setXhsCacheCatalog] = useState<XhsCacheCatalogResponse | null>(null);
  const [keywordStatuses, setKeywordStatuses] = useState<Record<string, CrawlKeywordStatus>>({});
  const [benchmarkStatuses, setBenchmarkStatuses] = useState<Record<string, CrawlBenchmarkStatus>>({});
  const [wallOpen, setWallOpen] = useState(false);
  const [wallKind, setWallKind] = useState<'keyword' | 'benchmark'>('keyword');
  const [wallQuery, setWallQuery] = useState('');
  const [t1MissingModal, setT1MissingModal] = useState<{
    benchmarks: string[];
    keywords: string[];
  } | null>(null);

  // Account & actions (Tab 4)
  const [resetMpPwd, setResetMpPwd] = useState('');
  const [savingMpPwd, setSavingMpPwd] = useState(false);
  const [syncingHistoryId, setSyncingHistoryId] = useState<string | null>(null);
  const [batchSyncingHistory, setBatchSyncingHistory] = useState(false);
  const [deletingCreatorId, setDeletingCreatorId] = useState<string | null>(null);
  const [removingFromOrgTarget, setRemovingFromOrgTarget] = useState<CreatorProfile | null>(null);
  const [removingFromOrgBusy, setRemovingFromOrgBusy] = useState(false);

  // Invite modal & pending approvals
  const partnerOrgs = useMemo(
    () => organizations.filter((o) => o.id !== 'org-individual'),
    [organizations]
  );
  const [inviteOrgId, setInviteOrgId] = useState('');
  const activeSingleOrg =
    partnerOrgs.find((o) => o.id === inviteOrgId) ||
    organizations.find((o) => o.id === inviteOrgId) ||
    partnerOrgs[0] ||
    organizations[0] ||
    null;
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteAssets, setInviteAssets] = useState<OrgInviteAssets | null>(null);
  const [inviteEnvVersion, setInviteEnvVersion] = useState<'release' | 'trial'>('release');
  const [approvingId, setApprovingId] = useState('');
  const [batchApproving, setBatchApproving] = useState(false);

  // Creator notification modal
  const [noticeTargetCreator, setNoticeTargetCreator] = useState<CreatorProfile | null>(null);
  const [noticeType, setNoticeType] = useState<'persona_update' | 'account_plan_update' | 'ops_notice'>(
    'persona_update'
  );
  const [noticeTitle, setNoticeTitle] = useState('专属运营提醒你修改主页人设/简介');
  const [noticeContent, setNoticeContent] = useState('');
  const [noticeJumpTarget, setNoticeJumpTarget] = useState<'plan' | 'profile' | 'none'>('plan');
  const [noticeAutoPopup, setNoticeAutoPopup] = useState(true);
  const [sendingNotice, setSendingNotice] = useState(false);

  const drawerCreator = useMemo(
    () => humanCreators.find((c) => c.id === drawerCreatorId) || null,
    [humanCreators, drawerCreatorId]
  );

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

  // Honor external focusDrawerSignal (e.g. from TopicCenterPanel -> 对标与偏好)
  useEffect(() => {
    if (!focusDrawerSignal?.creatorId) return;
    const target = humanCreators.find((c) => c.id === focusDrawerSignal.creatorId);
    if (target) {
      setDrawerCreatorId(target.id);
      setDrawerTab(focusDrawerSignal.tab || 'preferences');
    }
  }, [focusDrawerSignal?.nonce, focusDrawerSignal?.creatorId, focusDrawerSignal?.tab, humanCreators]);

  // Return to list on Escape when no nested drawer/modal is open
  useEffect(() => {
    if (!drawerCreatorId) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !wallOpen &&
        !showInviteModal &&
        !noticeTargetCreator &&
        !removingFromOrgTarget &&
        !t1MissingModal
      ) {
        setDrawerCreatorId('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    drawerCreatorId,
    wallOpen,
    showInviteModal,
    noticeTargetCreator,
    removingFromOrgTarget,
    t1MissingModal,
  ]);

  // Scroll to top when drilling into a creator detail page
  useEffect(() => {
    if (drawerCreatorId) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [drawerCreatorId]);

  // Hydrate drawer drafts when switching creator
  useEffect(() => {
    if (!drawerCreator) return;
    setCName(drawerCreator.name || '');
    setCHandle(String(drawerCreator.xhsHandle || '').replace(/^@/, ''));
    setCXhsId(drawerCreator.xhsAccountId || '');
    setCContact(drawerCreator.contactInfo || '');
    setCWecomUserId(drawerCreator.wecomUserId || '');
    setCNiche(drawerCreator.niche || drawerCreator.roleTitle?.split('·')[0].trim() || '');
    setCPersona(drawerCreator.personaNotes || '');
    setCBenchmarkBlogger(drawerCreator.defaultBenchmarkBlogger || '');
    setCGeneCardId(drawerCreator.geneCardId || '');
    setCPreferredCoverTemplate(drawerCreator.preferredCoverTemplate || '');
    setCDefaultKeywords((drawerCreator.defaultKeywords || []).join('，'));
    setCAutoRelease(Boolean(drawerCreator.autoReleaseXhsPost));
    setCTrackId(drawerCreator.trackId || trackGroups[0]?.trackId || 'oily_acne');
    setCOperatorId(drawerCreator.operatorId || 'op_manmanzi');
    setCAccountTier(
      drawerCreator.accountTier === 'L2_TEST_POOL' ? 'L2_TEST_POOL' : 'L1_REAL_OLD_ACCOUNT'
    );
    const ukw = drawerCreator.accountUniqueKeywords || [];
    setCUniqueKeywords([ukw[0] || '', ukw[1] || '', ukw[2] || '']);
    setCHardBoundaries((drawerCreator.hardBoundaries || []).join('、'));
    setCMonthlyReviewDue(drawerCreator.monthlyReviewDue || '2027-01-26');
    setLockedSkinsDraft(
      Array.isArray(drawerCreator.lockedSkins)
        ? drawerCreator.lockedSkins.map((s) => ({ ...s }))
        : []
    );
    setMonitorKeywordsDraft((drawerCreator.monitorKeywords || []).join('、'));
    setBenchmarkDrafts(
      Array.isArray(drawerCreator.benchmarkAccounts)
        ? drawerCreator.benchmarkAccounts.map((b) => ({ ...b }))
        : []
    );
    setNewBmNickname('');
    setNewBmRawInput('');
    setBmLinkError('');
    setEditingBmLinkId('');
    setEditingBmLinkValue('');
    setNewMemContent('');
    setResetMpPwd('');
  }, [drawerCreator?.id]);

  // Load T+1 catalog and crawl statuses when opening Preferences tab
  useEffect(() => {
    if (!drawerCreator || drawerTab !== 'preferences') return;
    if (!xhsCacheCatalog) {
      api
        .adminGetXhsCacheCatalog(false)
        .then((res) => setXhsCacheCatalog(res))
        .catch(() => {});
    }
    api
      .adminGetTopicCrawlStatus(drawerCreator.id)
      .then((res) => {
        const kwMap: Record<string, CrawlKeywordStatus> = {};
        for (const s of res.keywordStatuses || []) {
          kwMap[String(s.keyword || '').replace(/^#/, '').trim().toLowerCase()] = s;
        }
        const bmMap: Record<string, CrawlBenchmarkStatus> = {};
        for (const s of res.benchmarkStatuses || []) {
          if (s.id) bmMap[s.id] = s;
          if (s.nickname) bmMap[s.nickname] = s;
        }
        setKeywordStatuses(kwMap);
        setBenchmarkStatuses(bmMap);
      })
      .catch(() => {});
  }, [drawerCreator?.id, drawerTab, xhsCacheCatalog]);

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

  const isEditingSkincareCreator = useMemo(() => {
    const selectedOrg = organizations.find((o) => o.id === drawerCreator?.orgId);
    const hay = `${cNiche} ${cPersona} ${selectedOrg?.industry || ''}`;
    return /护肤|美业|皮肤|油痘|敏肌|洁面|面霜|精华|防晒|修护|成分党|医美|脂皮|刷酸/.test(hay);
  }, [cNiche, cPersona, drawerCreator?.orgId, organizations]);

  const visibleBenchmarkStyles = useMemo(() => {
    if (isEditingSkincareCreator || showSkincareBenchmarks) return benchmarkStyles;
    return benchmarkStyles.filter(
      (b) => b.nicheGroup === 'general' || b.handle === cBenchmarkBlogger
    );
  }, [benchmarkStyles, isEditingSkincareCreator, showSkincareBenchmarks, cBenchmarkBlogger]);

  const pendingAdmissionCreators = useMemo(
    () => humanCreators.filter((c) => c.orgAdmissionStatus === 'pending_approval' && c.orgId),
    [humanCreators]
  );

  const filterCounts = useMemo(() => {
    let pendingPlan = 0;
    let pendingSync = 0;
    let multiSubject = 0;
    for (const c of humanCreators) {
      const st = c.onboardingStatus || 'active';
      if (st === 'pending_plan' || st === 'revision_requested') pendingPlan += 1;
      if (c.notesSyncStatus !== 'synced') pendingSync += 1;
      if ((c.mpSubjectAccountCount || 1) > 1) multiSubject += 1;
    }
    return { all: humanCreators.length, pendingPlan, pendingSync, multiSubject };
  }, [humanCreators]);

  const filteredCreators = useMemo(() => {
    const q = creatorSearch.trim().toLowerCase();
    return humanCreators.filter((c) => {
      if (subjectFilterCode && c.mpSubjectCode !== subjectFilterCode) return false;
      if (listFilter === 'pending_plan') {
        const st = c.onboardingStatus || 'active';
        if (st !== 'pending_plan' && st !== 'revision_requested') return false;
      } else if (listFilter === 'pending_sync') {
        if (c.notesSyncStatus === 'synced') return false;
      } else if (listFilter === 'multi_subject') {
        if ((c.mpSubjectAccountCount || 1) <= 1) return false;
      }
      if (!q) return true;
      return (
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.loginAccount || '').toLowerCase().includes(q) ||
        String(c.xhsAccountId || '').toLowerCase().includes(q) ||
        String(c.xhsHandle || '').toLowerCase().includes(q) ||
        String(c.mpSubjectCode || '').toLowerCase().includes(q) ||
        String(c.orgName || '').toLowerCase().includes(q)
      );
    });
  }, [humanCreators, creatorSearch, listFilter, subjectFilterCode]);

  const openCreatorDrawer = (creatorId: string, tab: DrawerTab = 'profile') => {
    setDrawerCreatorId(creatorId);
    setDrawerTab(tab);
  };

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

  const handleSaveCreatorProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawerCreator || !cName.trim()) return;
    setSavingCreator(true);
    try {
      const res = await api.adminUpdateCreator(drawerCreator.id, {
        name: cName.trim(),
        xhsHandle: cHandle.trim(),
        xhsAccountId: cXhsId.trim(),
        contactInfo: cContact.trim(),
        wecomUserId: cWecomUserId.trim(),
        niche: cNiche.trim(),
        personaNotes: cPersona.trim(),
        defaultBenchmarkBlogger: cBenchmarkBlogger.trim(),
        geneCardId: cGeneCardId,
        preferredCoverTemplate: cPreferredCoverTemplate,
        defaultKeywords: cDefaultKeywords.trim(),
        defaultReviewMode: 'manual',
        autoReleaseXhsPost: cAutoRelease,
        trackId: cTrackId,
        operatorId: cOperatorId.trim() || 'op_manmanzi',
        accountTier: cAccountTier,
        hardBoundaries: cHardBoundaries.trim(),
        monthlyReviewDue: cMonthlyReviewDue.trim(),
      });
      onCreatorsChange(res.creators);
      onMicroTasksChange(res.microTasks);
      onNotify(`已保存「${res.creator.name}」档案修改`);
    } catch (err: any) {
      onNotify(err?.message || '保存博主档案失败');
    } finally {
      setSavingCreator(false);
    }
  };

  const trackGroupMap = useMemo(
    () => new Map(trackGroups.map((t) => [t.trackId, t])),
    [trackGroups]
  );

  const selectedTrackGroup = useMemo(
    () => trackGroupMap.get(cTrackId) || trackGroups[0] || null,
    [trackGroupMap, cTrackId, trackGroups]
  );

  const liveEffectiveKeywords = useMemo(
    () =>
      computeLocalEffectiveKeywords(
        selectedTrackGroup?.groupPublicKeywords || [],
        cUniqueKeywords
      ),
    [selectedTrackGroup?.groupPublicKeywords, cUniqueKeywords]
  );

  const handleOpenTrackGroupsModal = async () => {
    setShowTrackGroupsModal(true);
    if (trackGroups.length > 0) {
      setTrackGroupsDraft(trackGroups.map((t) => ({ ...t, groupPublicKeywords: [...t.groupPublicKeywords] })));
    } else {
      try {
        const res = await api.getTrackGroups();
        onTrackGroupsChange?.(res.trackGroups);
        setTrackGroupsDraft(
          res.trackGroups.map((t) => ({ ...t, groupPublicKeywords: [...t.groupPublicKeywords] }))
        );
      } catch (err: any) {
        onNotify(err?.message || '读取赛道分组失败');
      }
    }
  };

  const handleSaveTrackGroups = async () => {
    setSavingTrackGroups(true);
    try {
      const res = await api.updateTrackGroups(trackGroupsDraft);
      onTrackGroupsChange?.(res.trackGroups);
      onCreatorsChange(res.creators);
      setShowTrackGroupsModal(false);
      onNotify('已保存 7 大赛道分组并重新计算全量账号生效关键词');
    } catch (err: any) {
      onNotify(err?.message || '保存赛道分组失败');
    } finally {
      setSavingTrackGroups(false);
    }
  };

  const handleExportSharedSnapshot = async () => {
    setExportingSnapshot(true);
    try {
      const res = await api.exportSharedProfiles();
      onSharedProfileMetaChange?.(res.exportMeta);
      onNotify(
        `已导出共享快照（${res.snapshot.account_profiles.length} 个账号）至 ${res.snapshotPath}`
      );
    } catch (err: any) {
      onNotify(err?.message || '导出共享配置快照失败');
    } finally {
      setExportingSnapshot(false);
    }
  };

  const handleSaveStage0KeywordsAndSkins = async () => {
    if (!drawerCreator) return;
    const savedById = new Map(
      (drawerCreator.benchmarkAccounts || []).map((b) => [String(b.id || ''), b])
    );
    for (const bm of benchmarkDrafts.slice(0, 3)) {
      const prev = savedById.get(String(bm.id || ''));
      const curLink = String(bm.profileUrl || bm.rawInput || '').trim();
      const prevLink = String(prev?.profileUrl || prev?.rawInput || '').trim();
      if (!(prev && curLink === prevLink)) {
        const parsed = parseBenchmarkBloggerLink(curLink);
        if (!parsed.ok) {
          setBmLinkError(parsed.error || '对标博主必须填入小红书主页链接');
          onNotify(parsed.error || '对标博主必须填入小红书主页链接');
          return;
        }
      }
    }
    const uniqueCleaned = cUniqueKeywords.map((k) => k.replace(/^#+/, '').trim()).filter(Boolean);
    if (uniqueCleaned.length > 3) {
      onNotify('每个账号最多配置 3 个专属卡位关键词（可留空）');
      return;
    }
    if (lockedSkinsDraft.length < 1 || lockedSkinsDraft.length > 3) {
      onNotify('请为该账号配置 1–3 套锁定轻皮肤');
      return;
    }
    setSavingStage0Config(true);
    try {
      const res = await api.adminUpdateCreator(drawerCreator.id, {
        trackId: cTrackId,
        operatorId: cOperatorId.trim() || 'op_manmanzi',
        accountTier: cAccountTier,
        accountUniqueKeywords: uniqueCleaned,
        lockedSkins: lockedSkinsDraft,
        benchmarkAccounts: benchmarkDrafts.slice(0, 3),
      });
      onCreatorsChange(res.creators);
      onNotify(
        `已保存 ${res.creator.effectiveKeywords?.length ?? 0} 个生效关键词与 ${
          res.creator.lockedSkins?.length || lockedSkinsDraft.length
        } 套轻皮肤`
      );
    } catch (err: any) {
      onNotify(err?.message || '保存卡位关键词与皮肤失败');
    } finally {
      setSavingStage0Config(false);
    }
  };

  const handleAddBenchmarkDraft = (nickname: string, rawInput = '') => {
    setBmLinkError('');
    const cleanNick = nickname.trim();
    const parsedLink = parseBenchmarkBloggerLink(rawInput);
    if (!parsedLink.ok || !parsedLink.profileUrl) {
      const msg =
        parsedLink.error || '请填入对标博主的小红书主页链接（不能只填名称）';
      setBmLinkError(msg);
      onNotify(msg);
      return;
    }
    const profileUrl = parsedLink.profileUrl;
    const xhsUserId = parsedLink.xhsUserId || '';
    const resolvedNick =
      cleanNick || (xhsUserId ? `小红书博主(${xhsUserId.slice(-6)})` : `待同步对标博主`);
    if (benchmarkDrafts.length >= 3) {
      onNotify('每个博主最多设置 3 个长期对标账号');
      return;
    }
    if (
      benchmarkDrafts.some((b) => {
        const existingUrl = getBenchmarkProfileUrl(b);
        if (existingUrl && existingUrl.toLowerCase() === profileUrl.toLowerCase()) return true;
        if (xhsUserId && b.xhsUserId && b.xhsUserId.toLowerCase() === xhsUserId.toLowerCase()) {
          return true;
        }
        return false;
      })
    ) {
      onNotify(`该对标博主主页链接已在列表中`);
      return;
    }
    setBenchmarkDrafts((prev) => [
      ...prev,
      {
        id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        nickname: resolvedNick,
        rawInput: profileUrl,
        profileUrl,
        ...(xhsUserId ? { xhsUserId } : {}),
      },
    ]);
    setNewBmNickname('');
    setNewBmRawInput('');
    setBmLinkError('');
  };

  const handleSaveInlineBmLink = (bmId: string) => {
    const parsed = parseBenchmarkBloggerLink(editingBmLinkValue);
    if (!parsed.ok || !parsed.profileUrl) {
      onNotify(parsed.error || '请填入有效的小红书博主主页链接');
      return;
    }
    setBenchmarkDrafts((prev) =>
      prev.map((x) =>
        x.id === bmId
          ? {
              ...x,
              rawInput: parsed.profileUrl!,
              profileUrl: parsed.profileUrl!,
              ...(parsed.xhsUserId ? { xhsUserId: parsed.xhsUserId } : {}),
            }
          : x
      )
    );
    setEditingBmLinkId('');
    setEditingBmLinkValue('');
    onNotify('已更新主页链接，请点击「保存对标」生效');
  };

  const serializeBenchmarkDrafts = (list: BenchmarkAccountItem[]) =>
    list
      .map(
        (b) =>
          `${b.id}|${(b.nickname || '').trim()}|${(b.profileUrl || b.rawInput || '').trim()}`
      )
      .join('||');
  const hasBenchmarkChanges = Boolean(
    drawerCreator &&
      serializeBenchmarkDrafts(benchmarkDrafts) !==
        serializeBenchmarkDrafts(drawerCreator.benchmarkAccounts || [])
  );

  const handleSaveMonitoring = async () => {
    if (!drawerCreator) return;
    const savedById = new Map(
      (drawerCreator.benchmarkAccounts || []).map((b) => [String(b.id || ''), b])
    );
    for (const bm of benchmarkDrafts) {
      const prev = savedById.get(String(bm.id || ''));
      const curLink = String(bm.profileUrl || bm.rawInput || '').trim();
      const prevLink = String(prev?.profileUrl || prev?.rawInput || '').trim();
      const isUnchangedLegacy = Boolean(prev && curLink === prevLink);
      if (!isUnchangedLegacy) {
        const parsed = parseBenchmarkBloggerLink(curLink);
        if (!parsed.ok) {
          setBmLinkError(parsed.error || '对标博主必须填入小红书主页链接');
          onNotify(parsed.error || '对标博主必须填入小红书主页链接');
          return;
        }
      }
    }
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
        .filter((b) => (b.profileUrl || b.rawInput || '').trim() || (b.nickname || '').trim())
        .slice(0, 3);
      const res = await api.adminUpdateCreatorMonitoring(drawerCreator.id, {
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
        onNotify('已保存长期对标账号与关注关键词');
      }
      api
        .adminGetTopicCrawlStatus(drawerCreator.id)
        .then((sr) => {
          const kwMap: Record<string, CrawlKeywordStatus> = {};
          for (const s of sr.keywordStatuses || []) {
            kwMap[String(s.keyword || '').replace(/^#/, '').trim().toLowerCase()] = s;
          }
          const bmMap: Record<string, CrawlBenchmarkStatus> = {};
          for (const s of sr.benchmarkStatuses || []) {
            if (s.id) bmMap[s.id] = s;
            if (s.nickname) bmMap[s.nickname] = s;
          }
          setKeywordStatuses(kwMap);
          setBenchmarkStatuses(bmMap);
        })
        .catch(() => {});
    } catch (err: any) {
      onNotify(err?.message || '保存对标与关键词失败');
    } finally {
      setSavingMonitoring(false);
    }
  };

  const handleAddMemory = async () => {
    if (!drawerCreator || !newMemContent.trim()) {
      onNotify('请输入一条偏好或记忆内容');
      return;
    }
    setSavingMemory(true);
    try {
      const res = await api.adminAddCreatorMemory(drawerCreator.id, {
        category: newMemCategory,
        content: newMemContent.trim(),
        source: '运营手动补充',
      });
      onCreatorsChange(res.creators);
      setNewMemContent('');
      onNotify('已新增 AI 表达偏好记忆');
    } catch (err: any) {
      onNotify(err?.message || '新增记忆失败');
    } finally {
      setSavingMemory(false);
    }
  };

  const handleDeleteMemory = async (memId: string) => {
    if (!drawerCreator) return;
    try {
      const res = await api.adminDeleteCreatorMemory(drawerCreator.id, memId);
      onCreatorsChange(res.creators);
      onNotify('已删除该条偏好记忆');
    } catch (err: any) {
      onNotify(err?.message || '删除失败');
    }
  };

  const handleCopyBindInvite = (c: CreatorProfile) => {
    const text = `你好 ${c.name}，请用微信打开「ShowMe」小程序登录：\n账号：${c.loginAccount || '-'}\n密码：请联系运营获取（若忘记可在后台重置）\n（备用 6 位绑定码：${c.bindPin || '-'}）\n首次登录后自动记住微信，后续打开免密进入今日任务。`;
    navigator.clipboard?.writeText(text).catch(() => {});
    onNotify(`已复制「${c.name}」的小程序登录指引`);
  };

  const handleResetMpPassword = async () => {
    if (!drawerCreator) return;
    if (resetMpPwd.trim().length < 6) {
      onNotify('小程序新密码至少 6 位');
      return;
    }
    setSavingMpPwd(true);
    try {
      const res = await api.adminUpdateCreator(drawerCreator.id, {
        loginPassword: resetMpPwd.trim(),
      });
      onCreatorsChange(res.creators);
      setResetMpPwd('');
      onNotify(`已重置「${drawerCreator.name}」的小程序登录密码`);
    } catch (err: any) {
      onNotify(err?.message || '重置密码失败');
    } finally {
      setSavingMpPwd(false);
    }
  };

  const handleToggleWechatFriendAdded = async (c: CreatorProfile) => {
    const nextVal = !Boolean(c.wechatFriendAdded);
    try {
      const res = await api.adminUpdateCreator(c.id, { wechatFriendAdded: nextVal });
      onCreatorsChange(res.creators);
      onNotify(
        nextVal
          ? `已标记「${c.name}」为已添加专属微信好友`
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
      onNotify(`已发送提醒给「${noticeTargetCreator.name}」`);
    } catch (err: any) {
      onNotify(err?.message || '发送提醒失败');
    } finally {
      setSendingNotice(false);
    }
  };

  const handleSyncHistoryNotes = async (c: CreatorProfile, forceRefresh = false) => {
    if (!c.xhsAccountId && !c.xhsDiagnosis?.xhsUserId) {
      onNotify(`「${c.name}」尚未填写小红书号或主页链接，请先在「档案与目标」中补充`);
      return;
    }
    setSyncingHistoryId(c.id);
    try {
      const res = await api.adminSyncCreatorHistoryNotes(c.id, forceRefresh);
      onCreatorsChange(res.creators);
      const r = res.result;
      if (r?.ok) {
        onNotify(
          r.pendingT1
            ? r.message || `「${c.name}」暂未入库，预计明天（T+1）准备好数据`
            : `已完成「${c.name}」历史笔记同步（${r.noteCount || 0} 篇）`
        );
      } else {
        onNotify(`同步「${c.name}」未完成：${r?.error || '暂未获取到公开笔记'}`);
      }
    } catch (err: any) {
      onNotify(err?.message || '同步历史笔记失败');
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
      onNotify('当前已填小红书号的博主均已同步过历史笔记');
      return;
    }
    setBatchSyncingHistory(true);
    try {
      const groupedOrgIds = [...new Set(unsynced.map((c) => c.orgId as string))];
      let totalSynced = 0;
      let totalPendingT1 = 0;
      let latestCreators = humanCreators;
      for (const oid of groupedOrgIds) {
        const ids = unsynced.filter((c) => c.orgId === oid).map((c) => c.id);
        const res = await api.adminBatchSyncOrgHistoryNotes(oid, ids, false);
        totalSynced += Number(res.syncedCount || 0);
        totalPendingT1 += Number(res.pendingT1Count || 0);
        latestCreators = res.creators;
      }
      onCreatorsChange(latestCreators);
      onNotify(
        `刷新完成：已同步 ${totalSynced} 位${totalPendingT1 > 0 ? `，待次日就绪 ${totalPendingT1} 位` : ''}`
      );
    } catch (err: any) {
      onNotify(err?.message || '批量刷新失败');
    } finally {
      setBatchSyncingHistory(false);
    }
  };

  const handleUnbindMp = async (c: CreatorProfile) => {
    try {
      const res = await api.adminUnbindCreatorMp(c.id);
      onCreatorsChange(res.creators);
      onNotify(`已解除「${c.name}」的微信绑定，可用新微信输入 ${c.bindPin} 重新绑定`);
    } catch (err: any) {
      onNotify(err?.message || '解绑失败');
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
      if (drawerCreatorId === c.id) setDrawerCreatorId('');
      onNotify(`已将「${c.name}」移出机构（积分、历史与同微信其他账号不受影响）`);
    } catch (err: any) {
      onNotify(err?.message || '移出机构失败');
    } finally {
      setRemovingFromOrgBusy(false);
    }
  };

  const handleDeleteCreator = async (c: CreatorProfile) => {
    if (
      !window.confirm(
        `确定永久移除博主「${c.name}」吗？该博主关联的任务、笔记与微信绑定也将一并清理。`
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
      if (drawerCreatorId === c.id) setDrawerCreatorId('');
      onNotify(`已移除博主「${c.name}」档案`);
    } catch (err: any) {
      onNotify(err?.message || '移除博主失败');
    } finally {
      setDeletingCreatorId(null);
    }
  };

  const drawerKeywordsList = useMemo(
    () =>
      (drawerCreator?.monitorKeywords || [])
        .map((k) => String(k || '').replace(/^#/, '').trim())
        .filter(Boolean),
    [drawerCreator?.monitorKeywords]
  );

  const openWallForCreator = (kind: 'keyword' | 'benchmark', query: string) => {
    setWallKind(kind);
    setWallQuery(query);
    setWallOpen(true);
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {!drawerCreator ? (
        <>
      {/* Top 56px clean header */}
      <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-bold text-[#0F172A]">博主管理</h1>
          <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] font-num text-[11.5px] text-[#475569]">
            {humanCreators.length} 位博主
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {sharedProfileMeta?.lastExportedAt && (
            <span className="text-[11px] text-[#64748B] font-num">
              快照：{sharedProfileMeta.lastExportedAt.slice(0, 19).replace('T', ' ')}
            </span>
          )}
          <button
            type="button"
            onClick={handleOpenTrackGroupsModal}
            className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>赛道分组 (7)</span>
          </button>
          <button
            type="button"
            disabled={exportingSnapshot}
            onClick={handleExportSharedSnapshot}
            className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#10B981]" />
            <span>{exportingSnapshot ? '导出中...' : '导出共享配置快照'}</span>
          </button>
          <button
            type="button"
            disabled={batchSyncingHistory}
            onClick={handleBatchSyncUnsynced}
            className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${batchSyncingHistory ? 'animate-spin' : ''}`} />
            <span>{batchSyncingHistory ? '刷新中...' : '补抓未同步笔记'}</span>
          </button>
          {activeSingleOrg && (
            <button
              type="button"
              onClick={() => openInviteModal(false)}
              className="ts-btn-accent inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-semibold cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>邀请博主加入</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 p-4 space-y-3.5 max-w-[1440px] w-full mx-auto">
        {/* Compact pending admission strip */}
        {pendingAdmissionCreators.length > 0 && (
          <section className="rounded-[10px] border border-[#FECACA] bg-[#FFF1F2]/75 px-4 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[13.5px] font-bold text-[#0F172A]">
                  待确认入驻申请（{pendingAdmissionCreators.length} 人）
                </h2>
                <span className="text-[11.5px] text-[#64748B]">
                  确认加入后即刻激活小程序，次日自动备好历史笔记数据。
                </span>
              </div>
              {pendingAdmissionCreators.length > 1 && (
                <button
                  type="button"
                  disabled={batchApproving}
                  onClick={handleBatchApproveAll}
                  className="ts-btn-accent px-3 py-1 text-[12px] cursor-pointer"
                >
                  {batchApproving ? '批准中...' : `全部确认 (${pendingAdmissionCreators.length})`}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {pendingAdmissionCreators.map((pc) => (
                <div
                  key={pc.id}
                  className="bg-white rounded-[8px] border border-[#E2E8F0] px-3 py-2 flex items-center justify-between gap-3 flex-1 min-w-[280px]"
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-[#0F172A] truncate">
                      {pc.name}
                      <span className="ml-1.5 text-[11px] font-normal text-[#64748B]">
                        · {pc.orgName}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-[#64748B] truncate">
                      {pc.niche || '待补充赛道'}
                      {pc.onboardingProfile?.boundaries
                        ? ` · ${pc.onboardingProfile.boundaries.canShowFace ? '可露脸' : '不露脸'}`
                        : ''}
                    </div>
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

        {/* Search & quick filter strip */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-[280px]">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={creatorSearch}
                onChange={(e) => setCreatorSearch(e.target.value)}
                placeholder="搜索姓名 / 小红书号 / 微信主体"
                className="ts-input w-full pl-8 pr-3 py-1.5 text-[12.5px] bg-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', `全部 (${filterCounts.all})`],
                  ['pending_plan', `待规划 (${filterCounts.pendingPlan})`],
                  ['pending_sync', `待同步 (${filterCounts.pendingSync})`],
                  ['multi_subject', `同主体多号 (${filterCounts.multiSubject})`],
                ] as Array<[ListFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setListFilter(key)}
                  className={`px-2.5 py-1 rounded-[5px] border text-[12px] font-num cursor-pointer transition-colors ${
                    listFilter === key
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-white text-[#475569] border-[#E2E8F0] hover:border-[#94A3B8]'
                  }`}
                >
                  {label}
                </button>
              ))}
              {subjectFilterCode && (
                <button
                  type="button"
                  onClick={() => setSubjectFilterCode('')}
                  className="px-2.5 py-1 rounded-[5px] bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[12px] inline-flex items-center gap-1 cursor-pointer"
                >
                  主体 {subjectFilterCode}
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <span className="text-[11.5px] text-[#64748B]">
            点击任意博主行进入详情页（含规划书与对标设置）
          </span>
        </div>

        {/* Full-width compact 5-column creator table */}
        <div className="bg-white rounded-[10px] border border-[#E2E8F0] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px] border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                  <th className="py-2.5 px-4 font-medium">博主信息</th>
                  <th className="py-2.5 px-3 font-medium">微信主体与绑定</th>
                  <th className="py-2.5 px-3 font-medium">进度与同步</th>
                  <th className="py-2.5 px-3 font-medium">默认对标与风格</th>
                  <th className="py-2.5 px-4 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredCreators.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-[13px] text-[#64748B]">
                      {humanCreators.length === 0
                        ? '暂无博主，点击右上角「邀请博主加入」分享永久小程序码扫码入驻。'
                        : '当前筛选条件下没有匹配的博主。'}
                    </td>
                  </tr>
                ) : (
                  filteredCreators.map((c) => {
                    const planBadge = getCreatorPlanBadge(c);
                    const syncBadge = formatSyncBadge(c);
                    const gc = c.geneCardId ? geneCards.find((g) => g.id === c.geneCardId) : null;
                    const activeRow = drawerCreatorId === c.id;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => openCreatorDrawer(c.id, 'profile')}
                        className={`cursor-pointer transition-colors ${
                          activeRow ? 'bg-[#FFF1F2]/45' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        {/* 1. Creator info */}
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3 min-w-[200px]">
                            <span
                              className="w-8 h-8 rounded-[6px] text-white text-[12.5px] font-bold flex items-center justify-center shrink-0"
                              style={{ backgroundColor: c.avatarBg || '#0F172A' }}
                            >
                              {(c.avatarText || c.name || '博').slice(0, 1)}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-[#0F172A] truncate">
                                  {c.name}
                                </span>
                                {c.xhsHandle && (
                                  <span className="text-[11.5px] text-[#64748B] truncate max-w-[140px]">
                                    {c.xhsHandle}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11.5px] text-[#64748B] truncate max-w-[260px]">
                                {c.niche || c.roleTitle}
                                {c.xhsAccountId ? ` · ${c.xhsAccountId}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* 2. WeChat subject & bind status */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="space-y-1">
                            {c.mpSubjectCode ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSubjectFilterCode((prev) =>
                                    prev === c.mpSubjectCode ? '' : c.mpSubjectCode || ''
                                  );
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border text-[11px] font-num cursor-pointer ${
                                  (c.mpSubjectAccountCount || 1) > 1
                                    ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
                                    : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0]'
                                }`}
                              >
                                <span>{c.mpSubjectCode}</span>
                                {(c.mpSubjectAccountCount || 1) > 1 && (
                                  <span>· 共管 {c.mpSubjectAccountCount} 号</span>
                                )}
                              </button>
                            ) : (
                              <span className="text-[11.5px] text-[#94A3B8]">待绑定</span>
                            )}
                            <div className="flex items-center gap-1.5 text-[11px]">
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  c.mpBound ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
                                }`}
                              />
                              <span className={c.mpBound ? 'text-[#065F46]' : 'text-[#92400E]'}>
                                {c.mpBound ? '已绑定微信' : '待扫码绑定'}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* 3. Progress & sync */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="space-y-1">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-[4px] border text-[11px] font-medium ${planBadge.cls}`}
                            >
                              {planBadge.label}
                            </span>
                            <div className="flex items-center gap-1.5 text-[11px] font-num">
                              <span className={`px-1.5 py-0.2 rounded ${syncBadge.cls}`}>
                                {syncBadge.label}
                              </span>
                              <span className="text-[#64748B]">
                                {c.onboardingProfile?.boundaries?.canShowFace ? '可露脸' : '不露脸'}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* 4. Track, keywords, locked skins & benchmark */}
                        <td className="py-3 px-3">
                          <div className="space-y-1 max-w-[230px]">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="px-1.5 py-0.2 rounded bg-[#EEF2FF] text-[#3730A3] text-[10.5px] font-medium">
                                {trackGroupMap.get(c.trackId || '')?.name || c.trackId || '未分组'}
                              </span>
                              <span className="px-1.5 py-0.2 rounded bg-[#F1F5F9] text-[#475569] text-[10.5px] font-num">
                                {c.accountTier === 'L2_TEST_POOL' ? 'L2测款' : 'L1老号'}
                              </span>
                              <span className="px-1.5 py-0.2 rounded bg-[#ECFDF5] text-[#065F46] text-[10.5px] font-num">
                                {(c.effectiveKeywords || []).length}词 / {(c.lockedSkins || []).length}皮肤
                              </span>
                            </div>
                            <div className="text-[11.5px] text-[#0F172A] truncate">
                              对标：
                              {c.benchmarkAccounts?.map((b) => b.nickname).join('、') ||
                                c.defaultBenchmarkBlogger ||
                                '待设置'}
                            </div>
                          </div>
                        </td>

                        {/* 5. Minimal actions */}
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onGoToDispatch(c.id);
                              }}
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer"
                            >
                              去派单
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const existingPost = xhsPosts.find(
                                  (p) => p.creatorId === c.id && p.dateStr === todayStr
                                );
                                onGoToXhs(c.id, existingPost);
                              }}
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer"
                            >
                              看成稿
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openCreatorDrawer(c.id, 'profile');
                              }}
                              className="px-2 py-1 text-[12px] font-medium text-[#334155] hover:text-[#E11D48] inline-flex items-center gap-0.5 cursor-pointer"
                            >
                              详情
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>
        </>
      ) : (
        <div className="flex-1 flex flex-col min-h-screen bg-[#F3F5F8]">
          {/* Full-width sticky detail header */}
          <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 bg-white border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setDrawerCreatorId('')}
                className="ts-btn-secondary px-2.5 py-1.5 text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>返回博主列表</span>
              </button>
              <span className="hidden sm:block w-px h-5 bg-[#E2E8F0]" aria-hidden="true" />
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-8 h-8 rounded-[6px] text-white text-[13px] font-bold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: drawerCreator.avatarBg || '#0F172A' }}
                >
                  {(drawerCreator.avatarText || drawerCreator.name || '博').slice(0, 1)}
                </span>
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <h1 className="text-[15.5px] font-bold text-[#0F172A] truncate">
                    {drawerCreator.name}
                  </h1>
                  {drawerCreator.xhsHandle && (
                    <span className="text-[12px] text-[#64748B] truncate max-w-[160px]">
                      {drawerCreator.xhsHandle}
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded-[4px] border text-[11px] font-medium ${
                      getCreatorPlanBadge(drawerCreator).cls
                    }`}
                  >
                    {getCreatorPlanBadge(drawerCreator).label}
                  </span>
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] text-[#334155] text-[11px] font-num">
                    {drawerCreator.tokenBalance} 积分
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {humanCreators.length > 1 && (
                <select
                  aria-label="快捷切换博主"
                  value={drawerCreator.id}
                  onChange={(e) => setDrawerCreatorId(e.target.value)}
                  className="ts-input px-2.5 py-1 text-[12px] bg-[#F8FAFC] max-w-[190px]"
                >
                  {humanCreators.map((c) => (
                    <option key={c.id} value={c.id}>
                      切换：{c.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => onGoToDispatch(drawerCreator.id)}
                className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
              >
                去派单
              </button>
              <button
                type="button"
                onClick={() => {
                  const existingPost = xhsPosts.find(
                    (p) => p.creatorId === drawerCreator.id && p.dateStr === todayStr
                  );
                  onGoToXhs(drawerCreator.id, existingPost);
                }}
                className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
              >
                看成稿
              </button>
            </div>
          </header>

            {/* 4 Clear Tabs */}
            <div className="sticky top-[56px] z-10 px-4 bg-white border-b border-[#E2E8F0] flex items-center gap-1 overflow-x-auto shrink-0">
              {(
                [
                  { key: 'profile', label: '档案与目标' },
                  {
                    key: 'plan',
                    label: '账号规划书',
                    badge:
                      drawerCreator.onboardingStatus === 'active'
                        ? '已确认'
                        : drawerCreator.onboardingStatus === 'plan_sent'
                          ? '待确认'
                          : '待处理',
                  },
                  {
                    key: 'preferences',
                    label: '对标与偏好',
                    badge: String(
                      (drawerCreator.benchmarkAccounts?.length || 0) +
                        (drawerCreator.monitorKeywords?.length || 0) +
                        (drawerCreator.memories?.length || 0)
                    ),
                  },
                  { key: 'account', label: '账号与操作' },
                ] as Array<{ key: DrawerTab; label: string; badge?: string }>
              ).map((t) => {
                const active = drawerTab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setDrawerTab(t.key)}
                    className={`px-3 py-2.5 text-[12.5px] font-semibold border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                      active
                        ? 'border-[#E11D48] text-[#0F172A]'
                        : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    <span>{t.label}</span>
                    {t.badge && (
                      <span
                        className={`px-1.5 py-0.2 rounded-[4px] text-[10.5px] font-num ${
                          active ? 'bg-[#FFF1F2] text-[#BE123C]' : 'bg-[#F3F5F8] text-[#64748B]'
                        }`}
                      >
                        {t.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Tab Body */}
            <div className="flex-1 p-4 sm:p-5 max-w-[1360px] w-full mx-auto">
              {drawerTab === 'profile' && (
                <form
                  id="drawer-profile-form"
                  onSubmit={handleSaveCreatorProfile}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start"
                >
                  <div className="lg:col-span-7 space-y-4">
                  {/* Basic info */}
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-3">
                    <h3 className="text-[13.5px] font-semibold text-[#0F172A]">基础资料</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">博主姓名 / 称呼 *</label>
                        <input
                          required
                          value={cName}
                          onChange={(e) => setCName(e.target.value)}
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">小红书昵称</label>
                        <input
                          value={cHandle}
                          onChange={(e) => setCHandle(e.target.value)}
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">小红书号 / 主页链接</label>
                        <input
                          value={cXhsId}
                          onChange={(e) => setCXhsId(e.target.value)}
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">微信 / 手机号</label>
                        <input
                          value={cContact}
                          onChange={(e) => setCContact(e.target.value)}
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">主攻赛道 *</label>
                        <input
                          required
                          value={cNiche}
                          onChange={(e) => setCNiche(e.target.value)}
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">企微成员账号</label>
                        <input
                          value={cWecomUserId}
                          onChange={(e) => setCWecomUserId(e.target.value)}
                          placeholder="如：paul"
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">所属痛点赛道 *</label>
                        <select
                          value={cTrackId}
                          onChange={(e) => setCTrackId(e.target.value)}
                          className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white"
                        >
                          {trackGroups.map((tg) => (
                            <option key={tg.trackId} value={tg.trackId}>
                              {tg.name} ({tg.trackId}) {tg.status === 'reserved' ? '[预留]' : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">账号层级 (L1 / L2)</label>
                        <select
                          value={cAccountTier}
                          onChange={(e) => setCAccountTier(e.target.value as AccountTier)}
                          className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white"
                        >
                          <option value="L1_REAL_OLD_ACCOUNT">L1 真实老号 (L1_REAL_OLD_ACCOUNT)</option>
                          <option value="L2_TEST_POOL">L2 测款号池 (L2_TEST_POOL)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">操盘员 ID</label>
                        <input
                          value={cOperatorId}
                          onChange={(e) => setCOperatorId(e.target.value)}
                          placeholder="op_manmanzi"
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">月度对标复盘日</label>
                        <input
                          type="date"
                          value={cMonthlyReviewDue}
                          onChange={(e) => setCMonthlyReviewDue(e.target.value)}
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11.5px] text-[#475569] mb-1">
                          硬性禁忌边界（顿号或逗号分隔）
                        </label>
                        <input
                          value={cHardBoundaries}
                          onChange={(e) => setCHardBoundaries(e.target.value)}
                          placeholder="如：不露脸出镜、禁用医疗根治词、禁用黑底红条"
                          className="ts-input w-full px-3 py-1.5 text-[13px]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Persona & Style */}
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-3">
                    <h3 className="text-[13.5px] font-semibold text-[#0F172A]">人设备注与默认风格</h3>
                    <div>
                      <label className="block text-[11.5px] text-[#475569] mb-1">
                        人设备注与风格禁忌（自动注入 AI 派单与成稿）
                      </label>
                      <textarea
                        rows={3}
                        value={cPersona}
                        onChange={(e) => setCPersona(e.target.value)}
                        placeholder="如：26岁混油敏感肌，口吻像闺蜜聊天，禁用官方宣传词，偏好自然光近景实拍"
                        className="ts-input w-full px-3 py-2 text-[12.5px]"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">默认对标风格博主</label>
                        <select
                          value={
                            visibleBenchmarkStyles.some((b) => b.handle === cBenchmarkBlogger)
                              ? cBenchmarkBlogger
                              : ''
                          }
                          onChange={(e) => {
                            if (e.target.value) setCBenchmarkBlogger(e.target.value);
                          }}
                          className="ts-input w-full px-2.5 py-1.5 text-[12.5px] bg-white"
                        >
                          <option value="">自动按赛道匹配 / 自定义</option>
                          {visibleBenchmarkStyles.map((b) => (
                            <option key={b.handle} value={b.handle}>
                              {b.handle}
                            </option>
                          ))}
                        </select>
                        {!isEditingSkincareCreator && (
                          <label className="inline-flex items-center gap-1.5 mt-1 text-[11px] text-[#64748B] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={showSkincareBenchmarks}
                              onChange={(e) => setShowSkincareBenchmarks(e.target.checked)}
                            />
                            显示护肤垂类参考风格
                          </label>
                        )}
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">
                          常用排版风格（可选，留空由 AI 自动匹配）
                        </label>
                        <select
                          value={cGeneCardId}
                          onChange={(e) => setCGeneCardId(e.target.value)}
                          className="ts-input w-full px-2.5 py-1.5 text-[12.5px] bg-white"
                        >
                          <option value="">由 AI 自动匹配</option>
                          {geneCards.map((g) => (
                            <option key={g.id} value={g.id}>
                              {stripGeneJargon(g.name)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11.5px] text-[#475569] mb-1">
                          默认首图视觉偏好（AI 视觉导演）
                        </label>
                        <select
                          value={cPreferredCoverTemplate}
                          onChange={(e) => setCPreferredCoverTemplate(e.target.value)}
                          className="ts-input w-full px-2.5 py-1.5 text-[12.5px] bg-white"
                        >
                          <option value="">由 AI 视觉导演自动判断（推荐）</option>
                          <option value="apple_notes_rich">苹果备忘录 · 图文混排</option>
                          <option value="ios_memo_grey">无顶栏备忘录灰卡</option>
                          <option value="three_col_formula">三栏公式卡</option>
                          <option value="red_black_ingredient">红黑成分封面</option>
                          <option value="equal_quad_grid">等大四宫格</option>
                          <option value="provocation_poster">挑事大字报</option>
                          <option value="raw_only">纯实拍原图（无文字卡片）</option>
                        </select>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-[12px] text-[#334155] cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={cAutoRelease}
                        onChange={(e) => setCAutoRelease(e.target.checked)}
                      />
                      成稿免确认直发（不勾选则默认先落入「笔记中心」待运营确认）
                    </label>
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
                      <button
                        type="button"
                        onClick={() => setDrawerCreatorId('')}
                        className="ts-btn-secondary px-4 py-1.5 text-[12.5px] cursor-pointer"
                      >
                        返回列表
                      </button>
                      <button
                        type="submit"
                        disabled={savingCreator}
                        className="ts-btn-accent px-5 py-1.5 text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {savingCreator ? '保存中...' : '保存档案修改'}
                      </button>
                    </div>
                  </div>
                  </div>

                  {/* Right column: Read-only Onboarding Goals & Latest Feedback */}
                  <div className="lg:col-span-5 space-y-4">
                    <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-2.5">
                      <h3 className="text-[13.5px] font-semibold text-[#0F172A]">入驻目标与拍摄底线</h3>
                      {drawerCreator.onboardingProfile?.bloggerGoals ? (
                        <div className="grid grid-cols-2 gap-2.5 text-[12px]">
                          <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-3">
                            <div className="text-[11px] text-[#64748B]">出镜形式</div>
                            <div className="font-semibold text-[#0F172A] mt-0.5">
                              {drawerCreator.onboardingProfile.boundaries?.canShowFace ? '可露脸' : '不露脸'}
                            </div>
                          </div>
                          <div className="rounded-[6px] bg-[#FFF1F2] border border-[#FECDD3] p-3">
                            <div className="text-[11px] text-[#9F1239]">粉丝目标</div>
                            <div className="font-semibold text-[#BE123C] mt-0.5">
                              {drawerCreator.onboardingProfile.bloggerGoals.targetFollowers}
                            </div>
                          </div>
                          <div className="rounded-[6px] bg-[#FFFBEB] border border-[#FDE68A] p-3">
                            <div className="text-[11px] text-[#92400E]">月广目标</div>
                            <div className="font-semibold text-[#92400E] mt-0.5">
                              {drawerCreator.onboardingProfile.bloggerGoals.targetMonthlyAdIncome}
                            </div>
                          </div>
                          <div className="rounded-[6px] bg-[#EFF6FF] border border-[#BFDBFE] p-3">
                            <div className="text-[11px] text-[#1D4ED8]">私域直播</div>
                            <div className="font-semibold text-[#1D4ED8] mt-0.5 leading-snug">
                              {drawerCreator.onboardingProfile.bloggerGoals.liveStreamPlan}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p className="text-[12px] text-[#64748B]">
                          暂未采集到入驻目标问卷（出镜：
                          {drawerCreator.onboardingProfile?.boundaries?.canShowFace ? '可露脸' : '不露脸'}
                          ）。
                        </p>
                      )}
                    </div>

                    {drawerCreator.opsFeedbackNotes?.[0] && (
                      <div className="rounded-[10px] bg-[#FFFBEB] border border-[#FDE68A] p-4 space-y-1 text-[12px] text-[#92400E]">
                        <div className="font-semibold">
                          最新复盘反哺（{drawerCreator.opsFeedbackNotes[0].dateStr}）
                        </div>
                        <p className="leading-relaxed">{drawerCreator.opsFeedbackNotes[0].note}</p>
                      </div>
                    )}
                  </div>
                </form>
              )}

              {drawerTab === 'plan' && (
                <OnboardingPlanPanel
                  embeddedMode="creator_drawer"
                  embeddedCreatorId={drawerCreator.id}
                  organizations={organizations}
                  humanCreators={humanCreators}
                  currentAdmin={currentAdmin}
                  knowledgeBase={knowledgeBase}
                  onCreatorsChange={onCreatorsChange}
                  onOrganizationsChange={(orgs) => onOrganizationsChange?.(orgs)}
                  onKnowledgeBaseChange={onKnowledgeBaseChange}
                  onGoDispatchTask={(cid) => onGoToDispatch(cid || drawerCreator.id)}
                  onNotify={onNotify}
                />
              )}

              {drawerTab === 'preferences' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-7 space-y-4">
                  <div className="rounded-[8px] bg-[#EFF6FF] border border-[#BFDBFE] px-3.5 py-2.5 text-[12px] text-[#1E40AF]">
                    这里是全系统<strong>唯一维护</strong>该博主「赛道分组 / 卡位关键词（可留空）」「长期对标账号」「锁定轻皮肤」的地方。修改后点击「导出共享配置快照」即可同步给伏羲与 Hermes。
                  </div>

                  {/* Stage 0: 3+3=6 Two-Tier Keyword Inheritance & Locked Skins */}
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[13.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-[#2563EB]" />
                        痛点赛道两级卡位关键词（最多 3+3=6 词，可留空）
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-[4px] text-[11px] font-num font-semibold ${
                          liveEffectiveKeywords.length > 0
                            ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                            : 'bg-[#F8FAFC] text-[#64748B] border border-[#E2E8F0]'
                        }`}
                      >
                        实时生效 {liveEffectiveKeywords.length} 词
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">所属痛点赛道</label>
                        <select
                          value={cTrackId}
                          onChange={(e) => setCTrackId(e.target.value)}
                          className="ts-input w-full px-2.5 py-1.5 text-[12.5px] bg-white"
                        >
                          {trackGroups.map((tg) => (
                            <option key={tg.trackId} value={tg.trackId}>
                              {tg.name} ({tg.trackId})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">账号层级</label>
                        <select
                          value={cAccountTier}
                          onChange={(e) => setCAccountTier(e.target.value as AccountTier)}
                          className="ts-input w-full px-2.5 py-1.5 text-[12.5px] bg-white"
                        >
                          <option value="L1_REAL_OLD_ACCOUNT">L1 真实老号</option>
                          <option value="L2_TEST_POOL">L2 测款号池</option>
                        </select>
                      </div>
                    </div>

                    <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[11.5px] text-[#475569]">
                        <span>赛道组公共词（最多 3 词，可留空，继承自「{selectedTrackGroup?.name || cTrackId}」）</span>
                        <button
                          type="button"
                          onClick={handleOpenTrackGroupsModal}
                          className="text-[#2563EB] hover:underline cursor-pointer"
                        >
                          调整公共词
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {(selectedTrackGroup?.groupPublicKeywords || []).length > 0 ? (
                          (selectedTrackGroup?.groupPublicKeywords || []).map((kw, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded bg-white border border-[#BFDBFE] text-[#1D4ED8] text-[11.5px]"
                            >
                              {kw}
                            </span>
                          ))
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-white border border-dashed border-[#CBD5E1] text-[#64748B] text-[11.5px]">
                            暂未配置（可留空）
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-[11.5px] text-[#475569]">
                        博主专属卡位词（最多 3 词，可留空）
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {[0, 1, 2].map((idx) => (
                          <input
                            key={idx}
                            value={cUniqueKeywords[idx]}
                            onChange={(e) => {
                              const next: [string, string, string] = [...cUniqueKeywords] as [
                                string,
                                string,
                                string,
                              ];
                              next[idx] = e.target.value;
                              setCUniqueKeywords(next);
                            }}
                            placeholder={`专属词 ${idx + 1}`}
                            className="ts-input px-2.5 py-1.5 text-[12px]"
                          />
                        ))}
                      </div>
                    </div>

                    <div className="rounded-[8px] bg-[#ECFDF5]/60 border border-[#A7F3D0] p-3 space-y-1.5">
                      <div className="text-[11.5px] font-semibold text-[#065F46]">
                        实际生效卡位词 dedup(公共 ∪ 专属) = {liveEffectiveKeywords.length} 词
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {liveEffectiveKeywords.length > 0 ? (
                          liveEffectiveKeywords.map((kw, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded bg-white border border-[#6EE7B7] text-[#065F46] text-[11.5px] font-medium"
                            >
                              {kw}
                            </span>
                          ))
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-white border border-dashed border-[#A7F3D0] text-[#065F46]/70 text-[11.5px]">
                            暂未配置（可留空）
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Locked Skins (1-3, strict 4 Stage 0 native types) */}
                    <div className="pt-2 border-t border-[#E2E8F0] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[13px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                          <Palette className="w-4 h-4 text-[#E11D48]" />
                          锁定原生轻皮肤（{lockedSkinsDraft.length} / 3，限 Stage 0 四类枚举）
                        </div>
                        {lockedSkinsDraft.length < 3 && (
                          <button
                            type="button"
                            onClick={() => {
                              const used = new Set(lockedSkinsDraft.map((s) => s.nativeSkinType));
                              const nextOpt =
                                STAGE0_SKIN_OPTIONS.find((o) => !used.has(o.type)) ||
                                STAGE0_SKIN_OPTIONS[0];
                              setLockedSkinsDraft((prev) => [
                                ...prev,
                                {
                                  skinId: `skin_${cTrackId}_${nextOpt.type}_${prev.length + 1}`,
                                  nativeSkinType: nextOpt.type,
                                  name: nextOpt.label.split(' (')[0],
                                  learnedFrom:
                                    benchmarkDrafts[0]?.handle ||
                                    (benchmarkDrafts[0]?.nickname
                                      ? `@${benchmarkDrafts[0].nickname}`
                                      : '@标杆博主'),
                                  coverMode: nextOpt.defaultCoverMode,
                                  fontFamily: nextOpt.defaultFontFamily,
                                  maxCoverElements: nextOpt.defaultMaxCoverElements,
                                },
                              ]);
                            }}
                            className="ts-btn-secondary px-2 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            新增皮肤槽
                          </button>
                        )}
                      </div>

                      <div className="space-y-2">
                        {lockedSkinsDraft.map((skin, sIdx) => (
                          <div
                            key={`${skin.skinId}-${sIdx}`}
                            className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                          >
                            <div className="sm:col-span-5">
                              <label className="block text-[10.5px] text-[#64748B] mb-0.5">
                                原生轻皮肤枚举 (native_skin_type)
                              </label>
                              <select
                                value={skin.nativeSkinType}
                                onChange={(e) => {
                                  const nextType = e.target.value as NativeSkinType;
                                  const preset =
                                    STAGE0_SKIN_OPTIONS.find((o) => o.type === nextType) ||
                                    STAGE0_SKIN_OPTIONS[0];
                                  setLockedSkinsDraft((prev) =>
                                    prev.map((item, idx) =>
                                      idx === sIdx
                                        ? {
                                            ...item,
                                            nativeSkinType: nextType,
                                            name: preset.label.split(' (')[0],
                                            coverMode: preset.defaultCoverMode,
                                            fontFamily: preset.defaultFontFamily,
                                            maxCoverElements: preset.defaultMaxCoverElements,
                                          }
                                        : item
                                    )
                                  );
                                }}
                                className="ts-input w-full px-2 py-1 text-[11.5px] bg-white"
                              >
                                {STAGE0_SKIN_OPTIONS.map((opt) => (
                                  <option key={opt.type} value={opt.type}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[10.5px] text-[#64748B] mb-0.5">
                                展示名称
                              </label>
                              <input
                                value={skin.name}
                                onChange={(e) =>
                                  setLockedSkinsDraft((prev) =>
                                    prev.map((item, idx) =>
                                      idx === sIdx ? { ...item, name: e.target.value } : item
                                    )
                                  )
                                }
                                className="ts-input w-full px-2 py-1 text-[11.5px] bg-white"
                              />
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[10.5px] text-[#64748B] mb-0.5">
                                对标学习源
                              </label>
                              <input
                                value={skin.learnedFrom}
                                onChange={(e) =>
                                  setLockedSkinsDraft((prev) =>
                                    prev.map((item, idx) =>
                                      idx === sIdx ? { ...item, learnedFrom: e.target.value } : item
                                    )
                                  )
                                }
                                className="ts-input w-full px-2 py-1 text-[11.5px] bg-white"
                              />
                            </div>
                            <div className="sm:col-span-1 flex justify-end pt-3">
                              {lockedSkinsDraft.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLockedSkinsDraft((prev) =>
                                      prev.filter((_, idx) => idx !== sIdx)
                                    )
                                  }
                                  className="text-[#94A3B8] hover:text-[#BE123C] cursor-pointer"
                                  aria-label="删除皮肤"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={savingStage0Config}
                        onClick={handleSaveStage0KeywordsAndSkins}
                        className="ts-btn-accent px-4 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
                      >
                        {savingStage0Config ? '保存中...' : '保存关键词与锁定皮肤'}
                      </button>
                    </div>
                  </div>

                  {/* Long-term Benchmark Accounts */}
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[13.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                        <Users className="w-4 h-4 text-[#E11D48]" />
                        长期对标账号（{benchmarkDrafts.length} / 3）
                      </h3>
                      <div className="flex items-center gap-2">
                        {hasBenchmarkChanges ? (
                          <>
                            <span className="text-[11px] text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] px-2 py-0.5 rounded">
                              对标有未保存改动
                            </span>
                            <button
                              type="button"
                              disabled={savingMonitoring}
                              onClick={handleSaveMonitoring}
                              className="ts-btn-accent px-2.5 py-1 text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              {savingMonitoring ? '保存中...' : '保存对标'}
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-[#64748B]">
                            最多 3 个，可随时增删
                          </span>
                        )}
                      </div>
                    </div>

                    {benchmarkDrafts.length === 0 ? (
                      <div className="rounded-[8px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-3 text-[12px] text-[#64748B] text-center">
                        暂未设置对标博主，最多可添加 3 个。
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {benchmarkDrafts.map((bm) => {
                          const st = benchmarkStatuses[bm.id] || benchmarkStatuses[bm.nickname];
                          const savedOnServer = (drawerCreator.benchmarkAccounts || []).some(
                            (x) => x.id === bm.id || x.nickname === bm.nickname
                          );
                          const validUrl = getBenchmarkProfileUrl(bm);
                          const isEditingThisLink = editingBmLinkId === bm.id;
                          return (
                            <div
                              key={bm.id}
                              className={`rounded-[8px] border px-3 py-2 space-y-2 ${
                                validUrl
                                  ? 'border-[#E2E8F0] bg-[#F8FAFC]'
                                  : 'border-[#F59E0B] bg-[#FFFBEB]/60'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-[12.5px] text-[#0F172A]">
                                      {bm.nickname}
                                    </span>
                                    {!validUrl && (
                                      <span className="px-1.5 py-0.2 rounded bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-[10.5px] font-semibold">
                                        缺少主页链接，请补充
                                      </span>
                                    )}
                                    {st?.status === 'pending_t1' ? (
                                      <span className="px-1.5 py-0.2 rounded bg-white border border-[#CBD5E1] text-[#64748B] text-[10.5px]">
                                        待次日同步
                                      </span>
                                    ) : st?.count ? (
                                      <span className="px-1.5 py-0.2 rounded bg-[#ECFDF5] text-[#065F46] text-[10.5px] font-num">
                                        已缓存 {st.count} 篇
                                        {st.lastSyncedAt ? ` · 更新 ${st.lastSyncedAt.slice(5, 16)}` : ''}
                                      </span>
                                    ) : null}
                                  </div>
                                  {validUrl && (
                                    <a
                                      href={validUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 text-[11px] text-[#2563EB] hover:underline break-all"
                                    >
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                      <span className="truncate max-w-[340px]">{validUrl}</span>
                                    </a>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isEditingThisLink) {
                                        setEditingBmLinkId('');
                                        setEditingBmLinkValue('');
                                      } else {
                                        setEditingBmLinkId(bm.id);
                                        setEditingBmLinkValue(validUrl || '');
                                      }
                                    }}
                                    className="ts-btn-secondary px-2 py-1 text-[11px] bg-white cursor-pointer"
                                  >
                                    {validUrl ? '改链接' : '补链接'}
                                  </button>
                                  {savedOnServer && (
                                    <button
                                      type="button"
                                      onClick={() => openWallForCreator('benchmark', bm.nickname)}
                                      className="ts-btn-secondary px-2 py-1 text-[11px] bg-white cursor-pointer"
                                    >
                                      看笔记
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBenchmarkDrafts((prev) => prev.filter((x) => x.id !== bm.id))
                                    }
                                    className="px-2 py-1 rounded text-[11px] text-[#BE123C] hover:bg-[#FFF1F2] border border-transparent hover:border-[#FECDD3] cursor-pointer"
                                  >
                                    删除
                                  </button>
                                </div>
                              </div>
                              {isEditingThisLink && (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <input
                                    value={editingBmLinkValue}
                                    onChange={(e) => setEditingBmLinkValue(e.target.value)}
                                    placeholder="粘贴小红书博主主页链接（/user/profile/... 或 xhslink.com/...）"
                                    className="ts-input flex-1 min-w-[220px] px-2.5 py-1 text-[11.5px] bg-white"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleSaveInlineBmLink(bm.id)}
                                    className="ts-btn-accent px-2.5 py-1 text-[11px] cursor-pointer"
                                  >
                                    确认链接
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {benchmarkDrafts.length < 3 && (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                          <input
                            value={newBmRawInput}
                            onChange={(e) => {
                              setNewBmRawInput(e.target.value);
                              if (bmLinkError) setBmLinkError('');
                            }}
                            placeholder="必填：粘贴对标博主小红书主页链接（https://www.xiaohongshu.com/user/profile/... 或 https://xhslink.com/...）"
                            className={`ts-input sm:col-span-3 px-2.5 py-1.5 text-[12px] ${
                              bmLinkError ? 'border-[#EF4444] bg-[#FEF2F2]/40' : ''
                            }`}
                          />
                          <input
                            value={newBmNickname}
                            onChange={(e) => setNewBmNickname(e.target.value)}
                            placeholder="备注昵称（可选）"
                            className="ts-input sm:col-span-2 px-2.5 py-1.5 text-[12px]"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddBenchmarkDraft(newBmNickname, newBmRawInput)}
                            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            添加
                          </button>
                        </div>
                        {bmLinkError ? (
                          <div className="text-[11.5px] text-[#B91C1C] font-medium">
                            {bmLinkError}
                          </div>
                        ) : (
                          <div className="text-[11px] text-[#64748B]">
                            必须填入小红书博主<strong>主页链接</strong>或主页分享口令（不支持只填名称、小红书号或单篇笔记链接）。
                          </div>
                        )}
                      </div>
                    )}

                    {(xhsCacheCatalog?.accounts?.length || 0) > 0 && benchmarkDrafts.length < 3 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[#64748B]">本地已备好对标（点击自动填入主页链接）：</div>
                        <div className="flex flex-wrap gap-1.5 max-h-[84px] overflow-y-auto thin-scroll">
                          {xhsCacheCatalog!.accounts
                            .filter((acc) => /^[0-9a-f]{24}$/i.test(String(acc.xhsUserId || '').trim()))
                            .slice(0, 16)
                            .map((acc) => {
                              const profileUrl = `https://www.xiaohongshu.com/user/profile/${acc.xhsUserId.trim().toLowerCase()}`;
                              return (
                                <button
                                  key={acc.xhsUserId}
                                  type="button"
                                  onClick={() => handleAddBenchmarkDraft(acc.nickname, profileUrl)}
                                  title={profileUrl}
                                  className="px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#0F172A] text-[11px] text-[#334155] cursor-pointer"
                                >
                                  + {acc.nickname}
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Long-term Monitor Keywords */}
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[13.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                        <Flame className="w-4 h-4 text-[#E11D48]" />
                        长期关注关键词
                      </h3>
                      <span className="text-[11px] text-[#64748B]">顿号或逗号分隔，最多 10 个</span>
                    </div>

                    <input
                      value={monitorKeywordsDraft}
                      onChange={(e) => setMonitorKeywordsDraft(e.target.value)}
                      placeholder="例如：油痘肌、精简护肤、换季修护"
                      className="ts-input w-full px-3 py-1.5 text-[12.5px]"
                    />

                    {drawerKeywordsList.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {drawerKeywordsList.map((kw) => {
                          const st = keywordStatuses[kw.toLowerCase()];
                          return (
                            <button
                              key={kw}
                              type="button"
                              onClick={() => openWallForCreator('keyword', kw)}
                              className="px-2.5 py-1 rounded-[5px] border border-[#FECDD3] bg-[#FFF1F2]/50 text-[#BE123C] text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E11D48]"
                            >
                              <span>#{kw}</span>
                              {st?.status === 'pending_t1' ? (
                                <span className="text-[10.5px] text-[#64748B]">待次日同步</span>
                              ) : st?.count ? (
                                <span className="text-[10.5px] text-[#059669] font-num">
                                  {st.count} 篇
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {(xhsCacheCatalog?.keywords?.length || 0) > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[#64748B]">本地已备好关键词（点击一键加入）：</div>
                        <div className="flex flex-wrap gap-1.5">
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
                                setMonitorKeywordsDraft([...existing, kw.displayLabel].join('、'));
                              }}
                              className="px-2 py-0.5 rounded bg-white border border-[#FECDD3] text-[#BE123C] hover:border-[#E11D48] text-[11px] cursor-pointer"
                            >
                              + {kw.displayLabel}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={savingMonitoring}
                        onClick={handleSaveMonitoring}
                        className="ts-btn-accent px-4 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
                      >
                        {savingMonitoring ? '保存中...' : '保存对标与关键词'}
                      </button>
                    </div>
                  </div>
                  </div>

                  {/* Right column: AI Expression Preferences & Memories */}
                  <div className="lg:col-span-5 bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-3">
                    <h3 className="text-[13.5px] font-semibold text-[#0F172A]">
                      AI 表达偏好与长期记忆（{(drawerCreator.memories || []).length}）
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      <select
                        value={newMemCategory}
                        onChange={(e) =>
                          setNewMemCategory(e.target.value as AgentMemoryItem['category'])
                        }
                        className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
                      >
                        <option value="人设标签">人设标签</option>
                        <option value="表达习惯">表达习惯</option>
                        <option value="禁用表述">禁用表述</option>
                        <option value="运营叮嘱">运营叮嘱</option>
                      </select>
                      <input
                        value={newMemContent}
                        onChange={(e) => setNewMemContent(e.target.value)}
                        placeholder="新增一条偏好，例如：结尾少用夸张感叹号"
                        className="ts-input flex-1 min-w-[200px] px-3 py-1.5 text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={savingMemory}
                        onClick={handleAddMemory}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                      >
                        {savingMemory ? '添加中...' : '添加记忆'}
                      </button>
                    </div>
                    {(drawerCreator.memories || []).length === 0 ? (
                      <div className="text-[12px] text-[#94A3B8]">暂无记忆，可按需添加。</div>
                    ) : (
                      <div className="space-y-1.5">
                        {(drawerCreator.memories || []).map((m) => (
                          <div
                            key={m.id}
                            className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2 flex items-start justify-between gap-2 text-[12px]"
                          >
                            <div>
                              <span className="px-1.5 py-0.2 rounded bg-white border border-[#E2E8F0] text-[#475569] text-[10.5px] mr-1.5">
                                {m.category}
                              </span>
                              <span className="text-[#0F172A]">{m.content}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteMemory(m.id)}
                              className="text-[#94A3B8] hover:text-[#BE123C] cursor-pointer shrink-0"
                              aria-label="删除记忆"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {drawerTab === 'account' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-6 space-y-4">
                  {/* Login & PIN */}
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-3">
                    <h3 className="text-[13.5px] font-semibold text-[#0F172A]">小程序登录与微信绑定</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12px] px-2.5 py-1 rounded bg-[#0F172A] text-white font-mono">
                        账号：{drawerCreator.loginAccount || '-'}
                      </span>
                      <span className="text-[12px] px-2.5 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] font-num">
                        备用 6 位码：{drawerCreator.bindPin || '------'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyBindInvite(drawerCreator)}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        复制登录指引
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="password"
                        value={resetMpPwd}
                        onChange={(e) => setResetMpPwd(e.target.value)}
                        placeholder="重置小程序登录密码（至少 6 位）"
                        className="ts-input flex-1 min-w-[200px] px-3 py-1.5 text-[12.5px]"
                      />
                      <button
                        type="button"
                        disabled={savingMpPwd}
                        onClick={handleResetMpPassword}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
                      >
                        {savingMpPwd ? '保存中...' : '重置密码'}
                      </button>
                    </div>
                  </div>

                  {/* Common ops actions */}
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 space-y-3">
                    <h3 className="text-[13.5px] font-semibold text-[#0F172A]">常用运营操作</h3>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleWechatFriendAdded(drawerCreator)}
                        className={`ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer ${
                          drawerCreator.wechatFriendAdded
                            ? 'text-[#065F46] border-[#A7F3D0] bg-[#ECFDF5]'
                            : ''
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        {drawerCreator.wechatFriendAdded ? '已加好友（点击取消）' : '标记已加专属微信'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openNoticeModal(drawerCreator)}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#BE123C] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <BellRing className="w-3.5 h-3.5" />
                        发人设/资料提醒
                      </button>
                      <button
                        type="button"
                        disabled={syncingHistoryId === drawerCreator.id}
                        onClick={() =>
                          handleSyncHistoryNotes(drawerCreator, drawerCreator.notesSyncStatus === 'synced')
                        }
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            syncingHistoryId === drawerCreator.id ? 'animate-spin' : ''
                          }`}
                        />
                        {syncingHistoryId === drawerCreator.id ? '刷新中...' : '刷新历史缓存'}
                      </button>
                    </div>
                  </div>
                  </div>

                  {/* Danger Zone */}
                  <div className="lg:col-span-6 bg-white rounded-[10px] border border-[#FECACA] p-4 space-y-3">
                    <h3 className="text-[13.5px] font-semibold text-[#9F1239]">解绑与移出</h3>
                    <div className="flex flex-wrap gap-2">
                      {drawerCreator.mpBound && (
                        <button
                          type="button"
                          onClick={() => handleUnbindMp(drawerCreator)}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#BE123C] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Unlink className="w-3.5 h-3.5" />
                          解绑微信
                        </button>
                      )}
                      {drawerCreator.orgId &&
                        drawerCreator.orgId !== 'org-individual' &&
                        drawerCreator.orgAdmissionStatus !== 'removed' && (
                          <button
                            type="button"
                            onClick={() => setRemovingFromOrgTarget(drawerCreator)}
                            className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#9A3412] border-[#FED7AA] hover:bg-[#FFF7ED] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            移出机构
                          </button>
                        )}
                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={deletingCreatorId === drawerCreator.id}
                          onClick={() => handleDeleteCreator(drawerCreator)}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#BE123C] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {deletingCreatorId === drawerCreator.id ? '移除中...' : '永久移除档案'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
        </div>
      )}

      {/* Invite Bloggers Modal */}
      {showInviteModal && activeSingleOrg && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4">
          <div className="w-full max-w-[540px] bg-white rounded-[12px] border border-[#E2E8F0] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-bold text-[#0F172A]">
                  邀请博主加入「{activeSingleOrg.orgName}」
                </h3>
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
                <div className="font-mono text-[16px] font-bold text-[#0F172A]">
                  {activeSingleOrg.inviteToken}
                </div>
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

            {inviteLoading ? (
              <div className="rounded-[8px] bg-[#F3F5F8] p-6 text-center text-[12.5px] text-[#64748B]">
                正在调用微信接口生成直达链接与永久小程序码…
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

      {/* Creator Notification Modal */}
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
                  onChange={(e) => setNoticeJumpTarget(e.target.value as 'plan' | 'profile' | 'none')}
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
                className="ts-input w-full px-3 py-1.5 text-[12.5px]"
              />
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">具体修改说明</label>
              <textarea
                rows={4}
                value={noticeContent}
                onChange={(e) => setNoticeContent(e.target.value)}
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
              <span>博主下次打开小程序首页时自动弹窗提醒</span>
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

      {/* Remove Member from Org Confirmation Modal */}
      {removingFromOrgTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 p-4 flex items-center justify-center"
          onClick={() => !removingFromOrgBusy && setRemovingFromOrgTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[12px] border border-[#E2E8F0] shadow-xl max-w-md w-full p-5 space-y-4"
          >
            <h3 className="text-[15.5px] font-bold text-[#0F172A]">
              确认将「{removingFromOrgTarget.name}」移出机构？
            </h3>
            <p className="text-[12.5px] text-[#475569] leading-relaxed">
              移出后将立即解除该小红书号与「{removingFromOrgTarget.orgName || '原机构'}」的绑定关系。已赚积分与历史记录完整保留，不影响同一微信主体下绑定的其他小红书号。
            </p>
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

      {/* Track Groups (5+1+1) Config Modal */}
      {showTrackGroupsModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 p-4 flex items-center justify-center"
          onClick={() => !savingTrackGroups && setShowTrackGroupsModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[12px] border border-[#E2E8F0] shadow-2xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[15.5px] font-bold text-[#0F172A]">
                  7 大痛点赛道分组与公共卡位关键词
                </h3>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  每组最多配置 3 个公共卡位关键词（可留空），保存后自动与组内账号的专属词合并去重为生效关键词。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTrackGroupsModal(false)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 thin-scroll">
              {trackGroupsDraft.map((tg, idx) => (
                <div
                  key={tg.trackId}
                  className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <input
                        value={tg.name}
                        onChange={(e) =>
                          setTrackGroupsDraft((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, name: e.target.value } : item
                            )
                          )
                        }
                        className="ts-input px-2.5 py-1 text-[12.5px] font-semibold bg-white w-[160px]"
                      />
                      <code className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[11px] text-[#475569]">
                        {tg.trackId}
                      </code>
                    </div>
                    <select
                      value={tg.status}
                      onChange={(e) =>
                        setTrackGroupsDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, status: e.target.value as 'active' | 'reserved' }
                              : item
                          )
                        )
                      }
                      className="ts-input px-2 py-1 text-[11.5px] bg-white"
                    >
                      <option value="active">active（启用）</option>
                      <option value="reserved">reserved（预留）</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[0, 1, 2].map((kIdx) => (
                      <input
                        key={kIdx}
                        value={tg.groupPublicKeywords[kIdx] || ''}
                        onChange={(e) =>
                          setTrackGroupsDraft((prev) =>
                            prev.map((item, i) => {
                              if (i !== idx) return item;
                              const nextKw = [...item.groupPublicKeywords];
                              nextKw[kIdx] = e.target.value;
                              return { ...item, groupPublicKeywords: nextKw };
                            })
                          )
                        }
                        placeholder={`公共词 ${kIdx + 1}`}
                        className="ts-input px-2.5 py-1 text-[12px] bg-white"
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="px-5 py-3 border-t border-[#E2E8F0] flex items-center justify-end gap-2 bg-white">
              <button
                type="button"
                disabled={savingTrackGroups}
                onClick={() => setShowTrackGroupsModal(false)}
                className="ts-btn-secondary px-4 py-1.5 text-[12.5px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingTrackGroups}
                onClick={handleSaveTrackGroups}
                className="ts-btn-accent px-4 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
              >
                {savingTrackGroups ? '保存中...' : '保存赛道分组'}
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
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[12px] shadow-2xl max-w-md w-full p-5 space-y-4 border border-[#E2E8F0]"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold text-[#0F172A]">
                已保存，以下新增项将于明天准备好数据
              </h3>
              <button
                type="button"
                onClick={() => setT1MissingModal(null)}
                className="w-7 h-7 rounded-full hover:bg-[#F1F5F9] flex items-center justify-center text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-[#475569] leading-relaxed">
              以下新增的长期对标账号 / 关键词本地暂无数据，已为您登记，将于明天（T+1）备好数据。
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
