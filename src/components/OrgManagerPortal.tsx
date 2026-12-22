import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  LogOut,
  RefreshCw,
  Search,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  AdCampaign,
  AdminUser,
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  MicroTask,
  Organization,
} from '../types';
import { XhsOneToOnePreview } from './XhsOneToOnePreview';

interface Props {
  currentAdmin: AdminUser;
  organizations: Organization[];
  creators: CreatorProfile[];
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  contentTopics?: ContentTopic[];
  adCampaigns?: AdCampaign[];
  todayDateStr?: string;
  lastSyncedAt?: string;
  canEnterOpsWorkspace?: boolean;
  onEnterOpsWorkspace?: () => void;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onRefresh: () => void;
  onLogout?: () => void;
  onNotify: (msg: string) => void;
}

export const OrgManagerPortal: React.FC<Props> = ({
  currentAdmin,
  organizations,
  creators,
  microTasks,
  xhsPosts,
  contentTopics = [],
  adCampaigns = [],
  todayDateStr,
  lastSyncedAt,
  canEnterOpsWorkspace = false,
  onEnterOpsWorkspace,
  onOrganizationsChange,
  onCreatorsChange,
  onRefresh,
  onLogout,
  onNotify,
}) => {
  const [selectedOrgId, setSelectedOrgId] = useState<string>(organizations[0]?.id || '');
  const activeOrg = useMemo(
    () => organizations.find((o) => o.id === selectedOrgId) || organizations[0] || null,
    [organizations, selectedOrgId]
  );

  const [tab, setTab] = useState<'overview' | 'members' | 'brand'>('overview');
  const [busyId, setBusyId] = useState<string>('');
  const [previewCreatorId, setPreviewCreatorId] = useState<string>('');
  const [previewPostId, setPreviewPostId] = useState<string>('');

  // Invite bloggers modal (v3.2.0 Module 0)
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteAssets, setInviteAssets] = useState<import('../types').OrgInviteAssets | null>(null);
  const [inviteEnvVersion, setInviteEnvVersion] = useState<'release' | 'trial'>('release');
  const [removingCreator, setRemovingCreator] = useState<CreatorProfile | null>(null);
  const [subjectFilterCode, setSubjectFilterCode] = useState<string>('');
  const [batchSyncingHistory, setBatchSyncingHistory] = useState(false);

  const openInviteModal = async (forceRefresh = false, envOverride?: 'release' | 'trial') => {
    if (!activeOrg) return;
    const envVersion = envOverride || inviteEnvVersion;
    setShowInviteModal(true);
    setInviteLoading(true);
    try {
      const assets = await api.adminGetOrgInviteAssets(activeOrg.id, { envVersion, forceRefresh });
      setInviteAssets(assets);
      if (forceRefresh) onNotify('已刷新邀请物料');
    } catch (err: any) {
      onNotify(err?.message || '获取邀请物料失败');
    } finally {
      setInviteLoading(false);
    }
  };

  // Pre-add employee whitelist form
  const [empName, setEmpName] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empNiche, setEmpNiche] = useState('');
  const [addingMember, setAddingMember] = useState(false);

  // Brand settings form
  const [sellingPointsText, setSellingPointsText] = useState(
    (activeOrg?.coreSellingPoints || []).join('\n')
  );
  const [seoKeywordsText, setSeoKeywordsText] = useState(
    (activeOrg?.seoKeywords || []).join('\n')
  );
  const [forbiddenWordsText, setForbiddenWordsText] = useState(
    (activeOrg?.forbiddenWords || []).join('\n')
  );
  const [incentiveNote, setIncentiveNote] = useState(
    activeOrg?.incentiveNote ||
      '每完成 1 次日常素材共创即累积团队内容积分，计入机构月度种草激励与标杆评选。'
  );
  const [savingBrand, setSavingBrand] = useState(false);

  // Sync brand configuration form & clear preview ONLY when active org id actually switches (P0-4 & #23)
  useEffect(() => {
    setSellingPointsText((activeOrg?.coreSellingPoints || []).join('\n'));
    setSeoKeywordsText((activeOrg?.seoKeywords || []).join('\n'));
    setForbiddenWordsText((activeOrg?.forbiddenWords || []).join('\n'));
    setIncentiveNote(
      activeOrg?.incentiveNote ||
        '每完成 1 次日常素材共创即累积团队内容积分，计入机构月度种草激励与标杆评选。'
    );
    setPreviewCreatorId('');
    setPreviewPostId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrg?.id]);

  const orgCreators = useMemo(
    () =>
      creators.filter(
        (c) => c.accountType !== 'platform_ai' && activeOrg && c.orgId === activeOrg.id
      ),
    [creators, activeOrg]
  );
  const filteredOrgCreators = useMemo(() => {
    if (!subjectFilterCode) return orgCreators;
    return orgCreators.filter((c) => c.mpSubjectCode === subjectFilterCode);
  }, [orgCreators, subjectFilterCode]);
  const hasSyncingMember = useMemo(
    () => orgCreators.some((c) => c.notesSyncStatus === 'syncing'),
    [orgCreators]
  );
  useEffect(() => {
    if (!hasSyncingMember) return;
    const timer = window.setInterval(() => {
      api
        .bootstrap()
        .then((data) => {
          if (Array.isArray(data?.creators)) onCreatorsChange(data.creators);
        })
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSyncingMember]);
  useEffect(() => {
    if (!removingCreator) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && busyId !== `remove-${removingCreator.id}`) setRemovingCreator(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [removingCreator, busyId]);

  const pendingApprovalMembers = useMemo(
    () => orgCreators.filter((c) => c.orgAdmissionStatus === 'pending_approval'),
    [orgCreators]
  );

  const approvedMembers = useMemo(
    () => orgCreators.filter((c) => c.orgAdmissionStatus !== 'pending_approval'),
    [orgCreators]
  );

  const memberStats = useMemo(() => {
    const today = todayDateStr || new Date().toISOString().slice(0, 10);
    return approvedMembers.map((c) => {
      const myTasksToday = microTasks.filter((t) => t.creatorId === c.id && t.dateStr === today);
      const reviewingToday = myTasksToday.filter((t) => t.status === 'reviewing').length;
      const submittedToday = myTasksToday.filter(
        (t) => t.status === 'reviewing' || t.status === 'approved' || t.status === 'rejected'
      ).length;
      const isWhitelistPendingScan =
        !c.mpBound && c.onboardingStatus === 'pending_plan';
      const isActiveRunning = !c.onboardingStatus || c.onboardingStatus === 'active';
      const myVisiblePosts = xhsPosts
        .filter((p) => p.creatorId === c.id && p.publishStatus !== 'pending_confirm')
        .sort((a, b) => String(b.updatedAt || b.dateStr).localeCompare(String(a.updatedAt || a.dateStr)));
      const publishedTotal = myVisiblePosts.filter(
        (p) => p.publishStatus === 'monitored_published'
      ).length;
      const pendingPublishCount = myVisiblePosts.filter(
        (p) => p.publishStatus === 'ready' || p.publishStatus === 'claimed'
      ).length;
      const readyOrClaimed = myVisiblePosts.find(
        (p) => p.publishStatus === 'ready' || p.publishStatus === 'claimed'
      );
      const honorTitle =
        c.accountPlan?.orgBrandCard?.honorTitle ||
        `${activeOrg?.orgName || '品牌'} · 领航种草官`;
      const rawRoleBadge =
        c.accountPlan?.matrixRole || c.accountPlan?.orgBrandCard?.roleBadge || '';
      const roleBadge =
        rawRoleBadge && !honorTitle.includes(rawRoleBadge.replace(/^品牌/, ''))
          ? rawRoleBadge
          : c.niche || c.roleTitle?.split('·')[0]?.trim() || '';
      return {
        creator: c,
        isWhitelistPendingScan,
        isActiveRunning,
        reviewingToday,
        submittedToday,
        publishedTotal,
        pendingPublishCount,
        visiblePosts: myVisiblePosts,
        readyOrClaimed,
        materialPoolCount: Number(c.materialPoolCount || 0),
        honorTitle,
        roleBadge,
      };
    });
  }, [approvedMembers, microTasks, xhsPosts, todayDateStr, activeOrg]);

  const previewRow = useMemo(
    () => memberStats.find((r) => r.creator.id === previewCreatorId) || null,
    [memberStats, previewCreatorId]
  );
  const activePreviewPost = useMemo(() => {
    if (!previewRow || previewRow.visiblePosts.length === 0) return null;
    return (
      previewRow.visiblePosts.find((p) => p.id === previewPostId) || previewRow.visiblePosts[0]
    );
  }, [previewRow, previewPostId]);

  const whitelistPendingScanCount = memberStats.filter((r) => r.isWhitelistPendingScan).length;
  const activeOrScannedCount = memberStats.length - whitelistPendingScanCount;
  const activeRunningCount = memberStats.filter((r) => r.isActiveRunning).length;
  const totalPublished = memberStats.reduce((s, r) => s + r.publishedTotal, 0);
  const submittedTodayCount = memberStats.filter((r) => r.isActiveRunning && r.submittedToday > 0).length;

  const buildWhitelistInviteText = (c: CreatorProfile) =>
    `你好 ${c.name}，已为你开通「${activeOrg?.orgName || '团队'}」免审白名单：\n1. 微信搜索打开「ShowMe」小程序\n2. 选择「绑定合作机构」→ 输入机构码：${activeOrg?.inviteToken || ''}\n3. 姓名填「${c.name}」，30 秒完成破冰即可加入团队矩阵！`;

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`已复制${label}`);
    } catch {
      onNotify(`复制失败，请手动复制：${text}`);
    }
  };

  const handleApproveMember = async (creatorId: string) => {
    if (!activeOrg) return;
    setBusyId(`approve-${creatorId}`);
    try {
      const res = await api.approveOrgMember(activeOrg.id, creatorId);
      onCreatorsChange(res.creators);
      onNotify(`已批准「${res.creator.name}」正式加入 ${activeOrg.orgName}`);
    } catch (err: any) {
      onNotify(err?.message || '批准失败');
    } finally {
      setBusyId('');
    }
  };

  const handleRemoveMember = (creator: CreatorProfile) => {
    if (!activeOrg) return;
    setRemovingCreator(creator);
  };

  const confirmRemoveMember = async () => {
    if (!activeOrg || !removingCreator) return;
    const creator = removingCreator;
    setBusyId(`remove-${creator.id}`);
    try {
      const res = await api.removeOrgMember(activeOrg.id, creator.id);
      onCreatorsChange(res.creators);
      setRemovingCreator(null);
      onNotify(`已将「${creator.name}」移出本机构（积分与同微信其他账号不受影响）`);
    } catch (err: any) {
      onNotify(err?.message || '移出失败');
    } finally {
      setBusyId('');
    }
  };

  const handleBatchSyncUnsynced = async () => {
    if (!activeOrg || batchSyncingHistory) return;
    const unsynced = orgCreators.filter(
      (c) =>
        (c.xhsAccountId || c.xhsDiagnosis?.xhsUserId) &&
        c.notesSyncStatus !== 'synced' &&
        c.notesSyncStatus !== 'syncing' &&
        c.orgAdmissionStatus !== 'pending_approval'
    );
    if (unsynced.length === 0) {
      onNotify('当前已填写小红书号的成员均已同步历史笔记');
      return;
    }
    setBatchSyncingHistory(true);
    try {
      const res = await api.adminBatchSyncOrgHistoryNotes(
        activeOrg.id,
        unsynced.map((c) => c.id),
        false
      );
      onCreatorsChange(res.creators);
      onNotify(
        `批量刷新完成：已同步 ${res.syncedCount || 0} 个（命中缓存 ${res.cacheHits || 0} 个）${(res.pendingT1Count || 0) > 0 ? `，待次日（T+1）同步 ${res.pendingT1Count} 个` : ''}${(res.failedCount || 0) > 0 ? `，失败 ${res.failedCount} 个` : ''}`
      );
    } catch (err: any) {
      onNotify(err?.message || '批量补抓历史笔记失败');
    } finally {
      setBatchSyncingHistory(false);
    }
  };

  const handleNudgeDepletion = async (creator: CreatorProfile) => {
    setBusyId(`nudge-${creator.id}`);
    try {
      const res = await api.nudgeCreatorDepletion(creator.id);
      if (res.nudge?.preview && !res.nudge.sent) {
        try {
          await navigator.clipboard.writeText(res.nudge.preview);
          const cleanNote = String(res.nudge.note || '企微未配置').replace(/[（(][^）)]*复制[^）)]*[）)]/g, '').trim();
          onNotify(`${cleanNote}，提醒话术已复制到剪贴板，可直接微信发给对方`);
        } catch {
          onNotify(res.nudge.note);
        }
      } else {
        onNotify(res.nudge?.note || '已发送素材求投喂提醒');
      }
    } catch (err: any) {
      onNotify(err?.message || '发送提醒失败');
    } finally {
      setBusyId('');
    }
  };

  const handleSyncXhsMonitor = async (creator: CreatorProfile) => {
    setBusyId(`sync-${creator.id}`);
    try {
      const res = await api.syncCreatorXhsMonitor(creator.id);
      if (res.creators) onCreatorsChange(res.creators);
      onRefresh();
      const autoPub = res.result?.autoPublishedPost;
      onNotify(
        autoPub
          ? `巡检完成：检测到「${creator.name}」已发《${autoPub.title}》并已自动核销`
          : `已完成「${creator.name}」小红书主页巡检同步`
      );
    } catch (err: any) {
      onNotify(err?.message || '主页巡检失败，请确认已绑定小红书号与巡检接口');
    } finally {
      setBusyId('');
    }
  };

  const handlePreAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    if (!empName.trim()) {
      onNotify('请填写员工姓名或花名');
      return;
    }
    const cleanPhone = empPhone.trim();
    if (!/^1[3-9]\d{9}$/.test(cleanPhone)) {
      onNotify('请输入正确的 11 位中国大陆手机号');
      return;
    }
    setAddingMember(true);
    try {
      const res = await api.adminCreateCreator({
        name: empName.trim(),
        contactInfo: cleanPhone,
        niche: empNiche.trim() || `${activeOrg.industry} · 品牌领航种草官`,
        orgId: activeOrg.id,
        pendingPlan: true,
        isWhitelist: true,
      } as any);
      onCreatorsChange(res.creators);
      setEmpName('');
      setEmpPhone('');
      setEmpNiche('');
      onNotify(`已将「${res.creator.name}」加入免审白名单，员工扫码完成 30 秒破冰后自动进入平台「规划与矩阵」定制人设`);
    } catch (err: any) {
      onNotify(err?.message || '预录入失败');
    } finally {
      setAddingMember(false);
    }
  };

  const handleSaveBrandConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setSavingBrand(true);
    try {
      const res = await api.adminUpdateOrgProfile(activeOrg.id, {
        coreSellingPoints: sellingPointsText,
        seoKeywords: seoKeywordsText,
        forbiddenWords: forbiddenWordsText,
        incentiveNote,
      });
      onOrganizationsChange(res.organizations);
      onNotify('本机构品牌核心卖点、搜索关键词、违禁词与激励说明已实时生效');
    } catch (err: any) {
      onNotify(err?.message || '保存失败');
    } finally {
      setSavingBrand(false);
    }
  };

  if (!activeOrg) {
    return (
      <div className="min-h-screen bg-[#FCF8F2] text-[#2B211B] flex flex-col">
        <header className="w-full px-4 lg:px-6 py-3.5 bg-white border-b border-[#ECE2D6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-full bg-[#C44125] text-white flex items-center justify-center font-bold text-[14px]">
              S
            </span>
            <span className="text-[15px] font-semibold text-[#2B211B]">
              ShowMe · 品牌共创工作台
            </span>
          </div>
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 py-1.5 rounded-full border border-[#ECE2D6] text-[12px] text-[#7A6A60] hover:text-[#C44125] inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              退出
            </button>
          )}
        </header>
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="bg-white rounded-[20px] shadow-[0_2px_14px_rgba(43,33,27,0.05)] p-10 text-center text-[#7A6A60] max-w-md">
            当前机构主理人账号暂未绑定机构，请联系 ShowMe 平台主管理员绑定所属机构。
          </div>
        </div>
      </div>
    );
  }

  const submitPct =
    activeRunningCount > 0 ? Math.round((submittedTodayCount / activeRunningCount) * 100) : 0;
  const managerInitial = (currentAdmin?.displayName || '主').slice(0, 1);

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#FCF8F2] text-[#2B211B]">
      {/* Warm Brand Top Navbar (Direction B — single crisp bar on desktop, no cold sidebar!) */}
      <header className="sticky top-0 z-40 w-full px-4 lg:px-8 py-2.5 bg-white border-b border-[#ECE2D6] flex flex-wrap lg:flex-nowrap items-center justify-between gap-3 shrink-0">
        {/* Left: Brand mark */}
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="w-8 h-8 rounded-full bg-[#C44125] text-white flex items-center justify-center text-[14px] font-bold">
            S
          </span>
          <span className="text-[14.5px] font-semibold text-[#2B211B] whitespace-nowrap">
            ShowMe · 品牌共创
          </span>
        </div>

        {/* Center: 3 rounded pill tabs */}
        <nav
          className="flex flex-wrap items-center gap-1 bg-[#F7EFE5] p-1 rounded-full shrink-0"
          aria-label="主理人导航"
        >
          <button
            type="button"
            onClick={() => setTab('overview')}
            className={`px-4 py-1.5 rounded-full text-[12.5px] whitespace-nowrap cursor-pointer transition-all ${
              tab === 'overview'
                ? 'bg-[#C44125] text-white font-semibold shadow-sm'
                : 'text-[#2B211B] hover:bg-white/70 font-medium'
            }`}
          >
            团队进度与素材库
          </button>
          <button
            type="button"
            onClick={() => setTab('members')}
            className={`px-4 py-1.5 rounded-full text-[12.5px] whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition-all ${
              tab === 'members'
                ? 'bg-[#C44125] text-white font-semibold shadow-sm'
                : 'text-[#2B211B] hover:bg-white/70 font-medium'
            }`}
          >
            <span>成员准入与名册</span>
            {pendingApprovalMembers.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full font-num text-[11px] font-semibold ${
                  tab === 'members'
                    ? 'bg-white/25 text-white'
                    : 'bg-[#FFF0E6] text-[#9E3B22]'
                }`}
              >
                {pendingApprovalMembers.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('brand')}
            className={`px-4 py-1.5 rounded-full text-[12.5px] whitespace-nowrap cursor-pointer transition-all ${
              tab === 'brand'
                ? 'bg-[#C44125] text-white font-semibold shadow-sm'
                : 'text-[#2B211B] hover:bg-white/70 font-medium'
            }`}
          >
            品牌卖点与红线词
          </button>
        </nav>

        {/* Right: optional ops workspace switcher, manager avatar & logout */}
        <div className="flex items-center gap-2 shrink-0">
          {canEnterOpsWorkspace && onEnterOpsWorkspace && (
            <button
              type="button"
              onClick={onEnterOpsWorkspace}
              className="px-3.5 py-1.5 rounded-full bg-[#C44125] hover:bg-[#A8351C] text-white text-[12px] font-semibold whitespace-nowrap shadow-sm cursor-pointer transition-colors"
            >
              进入运营工作台
            </button>
          )}
          <div className="flex items-center gap-2 pl-0.5">
            <span className="w-8 h-8 rounded-full bg-[#6E5A4F] text-white flex items-center justify-center text-[12px] font-semibold shrink-0">
              {managerInitial}
            </span>
            <span className="text-[12.5px] font-medium text-[#2B211B] whitespace-nowrap hidden sm:inline">
              {currentAdmin?.displayName || '主理人'}
            </span>
          </div>
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title="退出登录"
              className="px-3 py-1.5 rounded-full border border-[#ECE2D6] bg-white text-[#7A6A60] hover:text-[#C44125] text-[12px] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden md:inline">退出</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Warm Workspace */}
      <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-8 py-6 space-y-5">
        {/* Welcome Heading + Org quick actions */}
        <section className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[22px] font-bold text-[#2B211B] tracking-tight">
                {activeOrg.orgName} · 领航种草官矩阵
              </h1>
              <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full bg-[#FFF0E6] text-[#9E3B22] text-[12px] font-semibold">
                <Award className="w-3.5 h-3.5" />
                {activeOrg.industry}
              </span>
            </div>
            <p className="text-[14px] text-[#7A6A60]">
              实时掌握团队共创节奏、审批新成员入驻、随时更新品牌核心卖点与红线词。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {organizations.length > 1 && (
              <select
                value={activeOrg.id}
                aria-label="切换所属机构"
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="px-3 py-1.5 rounded-full bg-white border border-[#ECE2D6] text-[12px] font-semibold text-[#2B211B] cursor-pointer"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orgName}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => openInviteModal(false)}
              className="px-3.5 py-1.5 rounded-full bg-[#C44125] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:bg-[#A9351C] transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>邀请博主加入</span>
            </button>
            <button
              type="button"
              onClick={() => copyText(activeOrg.inviteToken, `团队入驻口令 ${activeOrg.inviteToken}`)}
              className="px-3.5 py-1.5 rounded-full bg-[#FFF0E6] text-[#9E3B22] font-num text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:bg-[#FFE3D1] transition-colors"
            >
              <span>入驻口令：{activeOrg.inviteToken}</span>
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="px-3.5 py-1.5 rounded-full border border-[#ECE2D6] bg-white text-[#7A6A60] hover:text-[#2B211B] font-num text-[12px] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#C44125]" />
              <span>刷新{lastSyncedAt ? ` (${lastSyncedAt})` : ''}</span>
            </button>
          </div>
        </section>

        {/* 4 Warm Pure-White Rounded KPI Cards */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="团队关键指标">
          <article className="bg-white rounded-[20px] p-5 shadow-[0_2px_14px_rgba(43,33,27,0.045)] flex flex-col gap-2">
            <span className="text-[12px] font-semibold text-[#7A6A60]">在队领航种草官</span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[28px] font-bold text-[#2B211B] font-num leading-tight">
                {activeOrScannedCount}
              </span>
              <span className="text-[13px] text-[#7A6A60] font-num">
                / {activeOrg.contract?.seatLimit || 10} 席
              </span>
            </div>
            {whitelistPendingScanCount > 0 && (
              <span className="text-[11.5px] text-[#7A6A60]">
                另含 {whitelistPendingScanCount} 位白名单待扫码激活
              </span>
            )}
          </article>

          <article className="bg-white rounded-[20px] p-5 shadow-[0_2px_14px_rgba(43,33,27,0.045)] flex flex-col gap-2">
            <span className="text-[12px] font-semibold text-[#7A6A60]">待确认入驻申请</span>
            <span className="text-[28px] font-bold text-[#C44125] font-num leading-tight">
              {pendingApprovalMembers.length} 位
            </span>
          </article>

          <article className="bg-white rounded-[20px] p-5 shadow-[0_2px_14px_rgba(43,33,27,0.045)] flex flex-col gap-2">
            <span className="text-[12px] font-semibold text-[#7A6A60]">今日已交素材</span>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-[28px] font-bold text-[#2B211B] font-num leading-tight">
                {submittedTodayCount} / {activeRunningCount} 人
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-[#E6F3ED] text-[#1E5940] font-num text-[12px] font-semibold">
                {submitPct}%
              </span>
            </div>
            {activeRunningCount < memberStats.length && (
              <span className="text-[11.5px] text-[#7A6A60]">仅统计已激活开跑成员</span>
            )}
          </article>

          <article className="bg-white rounded-[20px] p-5 shadow-[0_2px_14px_rgba(43,33,27,0.045)] flex flex-col gap-2">
            <span className="text-[12px] font-semibold text-[#7A6A60]">团队累计小红书发布</span>
            <span className="text-[28px] font-bold text-[#2B211B] font-num leading-tight">
              {totalPublished} 篇
            </span>
          </article>
        </section>

        {/* Tab 1: Team Overview & Follow-up */}
        {tab === 'overview' && (
          <div className="space-y-4">
            {activeOrg &&
              (activeOrg.orgType === 'mcn' ||
                adCampaigns.some((c) => c.orgId === activeOrg.id) ||
                contentTopics.some((t) => t.orgId === activeOrg.id && t.isAd)) && (() => {
                const orgAdCampaignCount = adCampaigns.filter((c) => c.orgId === activeOrg.id).length;
                const orgCreatorIds = new Set(orgCreators.map((c) => c.id));
                const orgAdPosts = xhsPosts.filter(
                  (p) => p.isAd && orgCreatorIds.has(p.creatorId)
                );
                const reviewingAdCount = orgAdPosts.filter(
                  (p) => p.publishStatus === 'client_reviewing'
                ).length;
                const deliveredAdCount = orgAdPosts.filter(
                  (p) =>
                    p.publishStatus === 'ready' ||
                    p.publishStatus === 'claimed' ||
                    p.publishStatus === 'monitored_published'
                ).length;
                const openAdTopics = contentTopics.filter(
                  (t) => t.orgId === activeOrg.id && t.isAd && t.status !== 'completed' && t.status !== 'archived'
                ).length;
                return (
                  <section className="bg-white rounded-[20px] p-5 shadow-[0_2px_14px_rgba(43,33,27,0.045)] flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-[15px] font-bold text-[#2B211B]">商单交付进展</div>
                      <div className="text-[12.5px] text-[#7A6A60] mt-0.5">
                        实时同步本机构品牌任务单与客户审稿流转节奏
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-3">
                      <div className="rounded-[14px] bg-[#FCF8F2] px-4 py-2 text-center">
                        <div className="font-num text-[20px] font-bold text-[#2B211B]">
                          {orgAdCampaignCount || openAdTopics}
                        </div>
                        <div className="text-[11px] text-[#7A6A60]">进行中商单</div>
                      </div>
                      <div className="rounded-[14px] bg-[#FDF2E4] px-4 py-2 text-center">
                        <div className="font-num text-[20px] font-bold text-[#C7781A]">
                          {reviewingAdCount}
                        </div>
                        <div className="text-[11px] text-[#8F530E]">待客户审稿</div>
                      </div>
                      <div className="rounded-[14px] bg-[#E6F3ED] px-4 py-2 text-center">
                        <div className="font-num text-[20px] font-bold text-[#287454]">
                          {deliveredAdCount}
                        </div>
                        <div className="text-[11px] text-[#1E5940]">已下发 / 已核销</div>
                      </div>
                    </div>
                  </section>
                );
              })()}

            {pendingApprovalMembers.length > 0 && (
              <section className="px-6 py-3.5 rounded-[20px] bg-[#FFF0E6] flex flex-wrap items-center justify-between gap-3">
                <div className="text-[13.5px] text-[#9E3B22] font-semibold">
                  有 {pendingApprovalMembers.length} 位新申请成员正在等待准入确认（批准后即解锁团队任务与品牌词库）
                </div>
                <button
                  type="button"
                  onClick={() => setTab('members')}
                  className="px-5 py-2 rounded-full bg-[#C44125] hover:bg-[#A8351C] text-white text-[13px] font-semibold whitespace-nowrap shadow-sm cursor-pointer transition-colors"
                >
                  去审批准入 →
                </button>
              </section>
            )}

            <section className="bg-white rounded-[20px] shadow-[0_2px_14px_rgba(43,33,27,0.045)] overflow-hidden">
              <div className="px-6 py-4 border-b border-[#ECE2D6] flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[17px] font-semibold text-[#2B211B]">
                  今日共创跟进与素材库余量
                </h2>
                <span className="font-num text-[12px] text-[#7A6A60]">
                  共 {memberStats.length} 位已准入成员 · 点击右侧「查看成稿」预览成果
                </span>
              </div>
              <div
                tabIndex={0}
                role="region"
                aria-label="今日共创跟进与素材库余量"
                className="table-region thin-scroll"
              >
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[#F7EFE5] text-[12px] font-semibold text-[#7A6A60]">
                      <th className="py-3 px-5 border-b border-[#ECE2D6] bg-[#F7EFE5]">种草官 / 荣誉头衔</th>
                      <th className="py-3 px-4 border-b border-[#ECE2D6] bg-[#F7EFE5]">开跑状态</th>
                      <th className="py-3 px-4 border-b border-[#ECE2D6] bg-[#F7EFE5]">今日提交</th>
                      <th className="py-3 px-4 border-b border-[#ECE2D6] bg-[#F7EFE5]">素材库余量</th>
                      <th className="py-3 px-4 border-b border-[#ECE2D6] bg-[#F7EFE5]">发帖状态 / 累计</th>
                      <th className="py-3 px-4 border-b border-[#ECE2D6] bg-[#F7EFE5]">主页巡检</th>
                      <th className="py-3 px-5 border-b border-[#ECE2D6] bg-[#F7EFE5] text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE2D6]">
                {memberStats.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-[#8E7E73]">
                      本机构暂无成员，请将团队口令「{activeOrg.inviteToken}」发给同事，或在「成员准入与名册」中预录入白名单。
                    </td>
                  </tr>
                ) : (
                  memberStats.map((row) => (
                    <tr key={row.creator.id} className="hover:bg-[#FCF8F2]">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#2B211B]">{row.creator.name}</div>
                        <div className="text-[11px] text-[#C44125] mt-0.5">
                          {row.honorTitle}
                          {row.roleBadge ? ` · ${row.roleBadge}` : ''}
                        </div>
                        {row.creator.onboardingProfile?.bloggerGoals && (
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <span
                              className={`text-[10.5px] px-1.5 py-0.5 rounded-full ${
                                row.creator.onboardingProfile.boundaries?.canShowFace
                                  ? 'bg-[#E6F3ED] text-[#1E5940]'
                                  : 'bg-[#F7EFE5] text-[#6E5A4F]'
                              }`}
                            >
                              出镜：{row.creator.onboardingProfile.boundaries?.canShowFace ? '可露脸' : '不露脸'}
                            </span>
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[#FDF2E4] text-[#8F530E]">
                              粉丝 {row.creator.onboardingProfile.bloggerGoals.targetFollowers}
                            </span>
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[#FCF8F2] text-[#7A6A60] border border-[#ECE2D6]">
                              月广 {row.creator.onboardingProfile.bloggerGoals.targetMonthlyAdIncome}
                            </span>
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[#FCF8F2] text-[#7A6A60] border border-[#ECE2D6]">
                              私域直播：{row.creator.onboardingProfile.bloggerGoals.liveStreamPlan}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {row.creator.orgAdmissionStatus === 'pending_approval' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-[#FDF2E4] text-[#8F530E]">
                            待批准入队
                          </span>
                        ) : row.isWhitelistPendingScan ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-[#F7EFE5] text-[#6E5A4F]">
                            待员工扫码激活
                          </span>
                        ) : !row.isActiveRunning ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-[#F7EFE5] text-[#6E5A4F]">
                            {row.creator.onboardingStatus === 'plan_sent' ||
                            row.creator.onboardingStatus === 'revision_requested'
                              ? '规划待员工确认'
                              : '待平台出矩阵规划'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-[#E6F3ED] text-[#1E5940]">
                            已激活开跑
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {row.isWhitelistPendingScan ? (
                          <span className="text-[12px] text-[#8E7E73]">尚未扫码</span>
                        ) : !row.isActiveRunning ? (
                          <span className="text-[12px] text-[#8E7E73]">待规划激活</span>
                        ) : row.submittedToday > 0 ? (
                          <div className="space-y-0.5">
                            <span className="text-[#1E5940] font-medium">已交 {row.submittedToday} 题</span>
                            {row.reviewingToday > 0 && (
                              <div className="text-[11px] text-[#8F530E]">
                                待平台审 {row.reviewingToday} 条
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#8E7E73]">今日未交</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {row.isWhitelistPendingScan ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F7EFE5] text-[#8E7E73]">
                            —
                          </span>
                        ) : !row.isActiveRunning ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F7EFE5] text-[#7A6A60]">
                            待规划激活
                          </span>
                        ) : (
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium ${
                              row.materialPoolCount > 0
                                ? 'bg-[#F7EFE5] text-[#6E5A4F]'
                                : 'bg-[#FFF0E6] text-[#9E3B22]'
                            }`}
                          >
                            {row.materialPoolCount > 0 ? `待排素材 ${row.materialPoolCount} 篇` : '0 篇已断粮'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-[#2B211B]">已发 {row.publishedTotal} 篇</div>
                        {row.pendingPublishCount > 0 && (
                          <div className="text-[11px] text-[#7A6A60]">
                            待发布成稿 {row.pendingPublishCount} 篇
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-[220px]">
                        {row.isWhitelistPendingScan ? (
                          <span className="text-[12px] text-[#8E7E73]">未激活</span>
                        ) : row.creator.profileDriftAlert ? (
                          <div className="inline-flex items-start gap-1 text-[11px] text-[#8F530E] bg-[#FDF2E4] px-2 py-1 rounded-lg">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>近期自行修改过小红书昵称/简介（已温和提醒流量波动）</span>
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#8E7E73]">正常</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={row.visiblePosts.length === 0}
                            onClick={() => {
                              setPreviewCreatorId(row.creator.id);
                              setPreviewPostId(row.visiblePosts[0]?.id || '');
                            }}
                            className={`ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 ${
                              row.visiblePosts.length === 0
                                ? 'opacity-50 cursor-not-allowed'
                                : 'cursor-pointer'
                            }`}
                          >
                            <Eye className="w-3.5 h-3.5 text-[#2B211B]" />
                            {row.visiblePosts.length === 0
                              ? '暂无成稿'
                              : `查看成稿 (${row.visiblePosts.length})`}
                          </button>
                          {row.creator.xhsAccountId && (
                            <button
                              type="button"
                              disabled={busyId === `sync-${row.creator.id}`}
                              onClick={() => handleSyncXhsMonitor(row.creator)}
                              className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Search className="w-3.5 h-3.5 text-[#7A6A60]" />
                              {busyId === `sync-${row.creator.id}` ? '巡检中...' : '巡检主页'}
                            </button>
                          )}
                          {row.isActiveRunning && row.materialPoolCount === 0 && (
                            <button
                              type="button"
                              disabled={busyId === `nudge-${row.creator.id}`}
                              onClick={() => handleNudgeDepletion(row.creator)}
                              className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Bell className="w-3.5 h-3.5 text-[#C44125]" />
                              求投喂
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
            </section>
          </div>
      )}

      {/* Tab 2: Member Roster Admission & Removal */}
      {tab === 'members' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-[20px] shadow-[0_2px_14px_rgba(43,33,27,0.045)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-semibold text-[#2B211B]">成员准入审批与在队管理</h2>
                {subjectFilterCode && (
                  <button
                    type="button"
                    onClick={() => setSubjectFilterCode('')}
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[#2B211B] text-white cursor-pointer"
                  >
                    筛选：{subjectFilterCode}
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={batchSyncingHistory}
                onClick={handleBatchSyncUnsynced}
                className="px-3 py-1.5 rounded-full border border-[#ECE2D6] text-[12px] text-[#2B211B] hover:bg-[#F7EFE5] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${batchSyncingHistory ? 'animate-spin' : ''}`} />
                {batchSyncingHistory ? '补抓中...' : '一键补抓未同步笔记'}
              </button>
            </div>
            {filteredOrgCreators.length === 0 ? (
              <div className="text-[13px] text-[#8E7E73] py-8 text-center">暂无团队成员</div>
            ) : (
              <div className="space-y-3">
                {filteredOrgCreators.map((c) => (
                  <div
                    key={c.id}
                    className="border border-[#ECE2D6] rounded-[16px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#2B211B]">{c.name}</span>
                        {c.orgAdmissionStatus === 'pending_approval' ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FDF2E4] text-[#8F530E]">
                            待批准加入机构
                          </span>
                        ) : !c.mpBound && c.onboardingStatus === 'pending_plan' ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F7EFE5] text-[#6E5A4F]">
                            白名单待扫码
                          </span>
                        ) : (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#E6F3ED] text-[#1E5940]">
                            已激活开跑
                          </span>
                        )}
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
                                ? `点击筛选同微信主体账号：${c.mpSubjectSiblingNames.join('、')}`
                                : '点击筛选同微信主体账号'
                            }
                            className="text-[11px] px-2 py-0.5 rounded-full bg-[#F7EFE5] hover:bg-[#ECE2D6] text-[#6E5A4F] font-num cursor-pointer"
                          >
                            微信主体 {c.mpSubjectCode}
                            {(c.mpSubjectAccountCount || 1) > 1 ? ` · 共管 ${c.mpSubjectAccountCount} 号` : ''}
                          </button>
                        )}
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-full font-num ${
                            c.notesSyncStatus === 'synced'
                              ? 'bg-[#E6F3ED] text-[#1E5940]'
                              : c.notesSyncStatus === 'syncing'
                                ? 'bg-[#FDF2E4] text-[#8F530E]'
                                : c.notesSyncStatus === 'failed'
                                  ? 'bg-[#FFF0E6] text-[#C44125]'
                                  : 'bg-[#F7EFE5] text-[#7A6A60]'
                          }`}
                        >
                          {c.notesSyncStatus === 'synced'
                            ? `历史笔记已同步 ${c.notesSyncCount || 0} 篇`
                            : c.notesSyncStatus === 'syncing'
                              ? '历史笔记抓取中...'
                              : c.notesSyncStatus === 'pending_t1'
                                ? '待次日同步'
                                : c.notesSyncStatus === 'failed'
                                  ? '抓取失败，可重试'
                                  : '未抓取历史笔记'}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#7A6A60] mt-1">
                        岗位/赛道：{c.niche || c.roleTitle} ｜ 手机号：{c.contactInfo || '未留手机号'} ｜ 累计积分：{c.tokenBalance || 0}
                      </div>
                      {c.onboardingProfile?.bloggerGoals && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full ${
                              c.onboardingProfile.boundaries?.canShowFace
                                ? 'bg-[#E6F3ED] text-[#1E5940]'
                                : 'bg-[#F7EFE5] text-[#6E5A4F]'
                            }`}
                          >
                            出镜：{c.onboardingProfile.boundaries?.canShowFace ? '可露脸' : '不露脸'}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FDF2E4] text-[#8F530E]">
                            粉丝目标：{c.onboardingProfile.bloggerGoals.targetFollowers}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FCF8F2] text-[#7A6A60] border border-[#ECE2D6]">
                            月广目标：{c.onboardingProfile.bloggerGoals.targetMonthlyAdIncome}
                          </span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FCF8F2] text-[#7A6A60] border border-[#ECE2D6]">
                            私域直播：{c.onboardingProfile.bloggerGoals.liveStreamPlan}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!c.mpBound && c.onboardingStatus === 'pending_plan' && (
                        <button
                          type="button"
                          onClick={() => copyText(buildWhitelistInviteText(c), `「${c.name}」的入驻指引`)}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 text-[#C44125]" />
                          复制入驻指引
                        </button>
                      )}
                      {c.orgAdmissionStatus === 'pending_approval' && (
                        <button
                          type="button"
                          disabled={busyId === `approve-${c.id}`}
                          onClick={() => handleApproveMember(c.id)}
                          className="ts-btn-primary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          批准入队
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === `sync-${c.id}`}
                        onClick={async () => {
                          if (!(c.xhsAccountId || c.xhsDiagnosis?.xhsUserId)) {
                            onNotify(`「${c.name}」尚未填写小红书号，无法抓取历史笔记`);
                            return;
                          }
                          setBusyId(`sync-${c.id}`);
                          try {
                            const res = await api.adminSyncCreatorHistoryNotes(
                              c.id,
                              c.notesSyncStatus === 'synced'
                            );
                            onCreatorsChange(res.creators);
                            onNotify(
                              res.result?.ok
                                ? res.result.pendingT1
                                  ? res.result.message || `「${c.name}」暂未入库，预计明天（T+1）准备好历史笔记数据`
                                  : `已同步「${c.name}」近 30 天历史笔记 ${res.result.noteCount || 0} 篇`
                                : res.result?.error || '暂未抓取到公开笔记'
                            );
                          } catch (err: any) {
                            onNotify(err?.message || '抓取失败');
                          } finally {
                            setBusyId('');
                          }
                        }}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {busyId === `sync-${c.id}` ? '抓取中...' : '抓取历史笔记'}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `remove-${c.id}`}
                        onClick={() => handleRemoveMember(c)}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#9E3B22] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        移出机构
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handlePreAddMember}
            className="bg-white rounded-[20px] shadow-[0_2px_14px_rgba(43,33,27,0.045)] p-5 space-y-4 h-fit"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#C44125]" />
                <h3 className="text-[15px] font-semibold text-[#2B211B]">预录入白名单员工</h3>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F7EFE5] text-[#6E5A4F] font-medium">
                已占 {memberStats.length} / {activeOrg.contract?.seatLimit || 3} 席
              </span>
            </div>
            <p className="text-[12px] text-[#7A6A60]">
              提前录入员工姓名与手机号后，同事在小程序输入口令「{activeOrg.inviteToken}」即可免审入队，完成 30 秒破冰后自动进入平台「规划与矩阵」定制差异化人设。
            </p>
            <div>
              <label className="block text-[12px] font-medium text-[#6E5A4F] mb-1">员工姓名 / 花名 *</label>
              <input
                type="text"
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                placeholder="如：林小满"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#6E5A4F] mb-1">手机号（用于自动免审匹配）</label>
              <input
                type="text"
                value={empPhone}
                onChange={(e) => setEmpPhone(e.target.value)}
                placeholder="138xxxx0000"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#6E5A4F] mb-1">负责岗位 / 方向</label>
              <input
                type="text"
                value={empNiche}
                onChange={(e) => setEmpNiche(e.target.value)}
                placeholder="如：品牌市场部 / 选品研发 / 门店顾问"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <button
              type="submit"
              disabled={addingMember}
              className="ts-btn-primary w-full py-2.5 text-[13px] cursor-pointer"
            >
              {addingMember ? '录入中...' : '加入白名单'}
            </button>
          </form>
        </div>
      )}

      {/* Tab 3: Brand Config */}
      {tab === 'brand' && (
        <form
          onSubmit={handleSaveBrandConfig}
          className="bg-white rounded-[20px] shadow-[0_2px_14px_rgba(43,33,27,0.045)] p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#2B211B]">品牌核心卖点、SEO 词与红线违禁词</h2>
              <p className="text-[12px] text-[#7A6A60] mt-1">
                保存后将直接同步给 AI 与运营审稿引擎，确保团队发出的每篇小红书笔记不踩品牌红线。
              </p>
            </div>
            <button
              type="submit"
              disabled={savingBrand}
              className="ts-btn-primary px-5 py-2 text-[13px] cursor-pointer"
            >
              {savingBrand ? '保存中...' : '保存品牌配置'}
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div>
              <label className="block text-[13px] font-medium text-[#2B211B] mb-1.5">
                核心卖点（每行 1 条）
              </label>
              <textarea
                rows={5}
                value={sellingPointsText}
                onChange={(e) => setSellingPointsText(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px] leading-relaxed min-h-[124px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[#2B211B] mb-1.5">
                小红书搜索 SEO 关键词（每行 1 条）
              </label>
              <textarea
                rows={5}
                value={seoKeywordsText}
                onChange={(e) => setSeoKeywordsText(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px] leading-relaxed min-h-[124px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[#2B211B] mb-1.5">
                品牌违禁词 / 红线词（每行 1 条，AI 与审单将强制拦截）
              </label>
              <textarea
                rows={5}
                value={forbiddenWordsText}
                onChange={(e) => setForbiddenWordsText(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px] leading-relaxed min-h-[124px]"
              />
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[13px] font-medium text-[#2B211B] mb-1.5">
                  团队内部内容共创积分激励说明（展示在员工的「领航种草官」身份卡中）
                </label>
                <textarea
                  rows={5}
                  value={incentiveNote}
                  onChange={(e) => setIncentiveNote(e.target.value)}
                  placeholder="如：每完成 1 次共创累积机构内容积分，计入季度品牌种草之星评选"
                  className="ts-input w-full px-3 py-2 text-[13px] leading-relaxed min-h-[124px]"
                />
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Read-only 1:1 Xiaohongshu Brand Content Showcase Drawer for Org Boss (Direction B Warm) */}
      {previewRow && (
        <div
          className="fixed inset-0 z-50 bg-[#2B211B]/45 modal-backdrop-contain flex items-center justify-center p-4"
          onClick={() => setPreviewCreatorId('')}
        >
          <div
            className="bg-[#FCF8F2] rounded-[24px] border border-[#ECE2D6] shadow-2xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden modal-panel-contain"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-white border-b border-[#ECE2D6] flex items-center justify-between gap-3">
              <div>
                <div className="text-[16px] font-bold text-[#2B211B]">
                  {previewRow.creator.name} · 团队小红书成稿与发布成果（只读预览）
                </div>
                <div className="text-[12px] text-[#7A6A60] mt-0.5">
                  {previewRow.honorTitle} · {previewRow.roleBadge}（共 {previewRow.visiblePosts.length} 篇已下发/已发布笔记）
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCreatorId('')}
                className="p-2 rounded-full hover:bg-[#F7EFE5] text-[#7A6A60] hover:text-[#2B211B] cursor-pointer"
                aria-label="关闭预览"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {previewRow.visiblePosts.length === 0 ? (
              <div className="p-10 text-center text-[13px] text-[#7A6A60]">
                该成员暂未有已下发或已发布的小红书成稿（运营确认下发后将自动出现在这里）。
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 p-6 overflow-y-auto thin-scroll">
                <div className="lg:col-span-5 space-y-2.5">
                  {previewRow.visiblePosts.map((post) => {
                    const selected = activePreviewPost?.id === post.id;
                    const isPub = post.publishStatus === 'monitored_published';
                    return (
                      <button
                        key={post.id}
                        type="button"
                        onClick={() => setPreviewPostId(post.id)}
                        className={`w-full text-left p-4 rounded-[18px] border transition-all cursor-pointer space-y-1.5 ${
                          selected
                            ? 'bg-[#2B211B] text-[#FCF8F2] border-[#2B211B] shadow-sm'
                            : 'bg-white text-[#2B211B] border-[#ECE2D6] hover:border-[#DCCDBD]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold ${
                              isPub
                                ? selected
                                  ? 'bg-[#287454] text-white'
                                  : 'bg-[#E6F3ED] text-[#1E5940]'
                                : selected
                                  ? 'bg-white/15 text-white'
                                  : 'bg-[#FFF0E6] text-[#9E3B22]'
                            }`}
                          >
                            {isPub ? '已核销发布' : post.publishStatus === 'claimed' ? '员工已领取' : '已下发待发'}
                          </span>
                          <span className={`text-[11px] font-num ${selected ? 'text-white/75' : 'text-[#7A6A60]'}`}>
                            {post.dateStr} · {post.imageUrls?.length || 0} 图
                          </span>
                        </div>
                        <div className="text-[13.5px] font-semibold line-clamp-2">{post.title}</div>
                        {post.publishedNoteUrl && (
                          <a
                            href={post.publishedNoteUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className={`inline-flex items-center gap-1 text-[11px] underline ${
                              selected ? 'text-[#FFE3D1]' : 'text-[#C44125]'
                            }`}
                          >
                            <ExternalLink className="w-3 h-3" />
                            查看小红书已发原帖
                          </a>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="lg:col-span-7 flex justify-center items-start">
                  {activePreviewPost && (
                    <XhsOneToOnePreview
                      theme="warm"
                      compact
                      isDraftPreview={activePreviewPost.publishStatus !== 'monitored_published'}
                      authorName={previewRow.creator.name}
                      authorHandle={previewRow.creator.xhsHandle}
                      avatarText={previewRow.creator.avatarText}
                      niche={previewRow.creator.niche}
                      title={activePreviewPost.title}
                      body={activePreviewPost.body}
                      tags={activePreviewPost.tags || []}
                      imageUrls={activePreviewPost.imageUrls || []}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Invite Bloggers Modal (Direction B Warm Style) */}
      {showInviteModal && activeOrg && (
        <div className="fixed inset-0 z-50 bg-[#2B211B]/45 flex items-center justify-center p-4">
          <div className="w-full max-w-[540px] bg-white rounded-[24px] p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[18px] font-bold text-[#2B211B]">邀请博主加入「{activeOrg.orgName}」</h3>
                <p className="text-[12.5px] text-[#7A6A60] mt-0.5">
                  把群邀请链接或永久小程序码丢进微信群，博主点开免手输机构码直接完成入驻。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                className="p-1.5 rounded-full hover:bg-[#F7EFE5] text-[#7A6A60] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-[16px] bg-[#FCF8F2] p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11.5px] text-[#7A6A60]">本机构唯一机构码</div>
                <div className="font-mono text-[18px] font-bold text-[#2B211B] mt-0.5">{activeOrg.inviteToken}</div>
              </div>
              <button
                type="button"
                onClick={() => copyText(activeOrg.inviteToken, `机构码 ${activeOrg.inviteToken}`)}
                className="px-3.5 py-2 rounded-full bg-white border border-[#ECE2D6] text-[12px] font-semibold text-[#2B211B] inline-flex items-center gap-1.5 cursor-pointer"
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
                className={`px-3 py-1.5 rounded-full text-[12px] font-semibold cursor-pointer ${
                  inviteEnvVersion === 'release'
                    ? 'bg-[#2B211B] text-white'
                    : 'bg-[#FCF8F2] text-[#7A6A60] border border-[#ECE2D6]'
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
                className={`px-3 py-1.5 rounded-full text-[12px] font-semibold cursor-pointer ${
                  inviteEnvVersion === 'trial'
                    ? 'bg-[#C44125] text-white'
                    : 'bg-[#FCF8F2] text-[#7A6A60] border border-[#ECE2D6]'
                }`}
              >
                体验版（审核前自测）
              </button>
            </div>
            <div className="text-[11.5px] text-[#7A6A60]">
              {inviteEnvVersion === 'release'
                ? '正式版链接将拉起微信线上正式版小程序，适合对外发群邀请。'
                : '体验版链接仅限已加入体验成员的账号扫码自测，发布正式版后请切回正式版。'}
            </div>

            {inviteLoading ? (
              <div className="rounded-[16px] bg-[#FCF8F2] p-6 text-center text-[13px] text-[#7A6A60]">
                正在生成正式版微信群直达链接与永久小程序码…
              </div>
            ) : inviteAssets ? (
              <div className="space-y-3">
                <div className="rounded-[16px] bg-[#FCF8F2] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[#2B211B]">
                      微信群邀请话术{inviteAssets.urlLink ? `（含 30 天 ${inviteAssets.urlLinkEnvVersion === 'trial' ? '体验版' : '正式版'}直达链接）` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(inviteAssets.inviteCopyText, '微信群邀请话术')}
                      className="px-3 py-1 rounded-full bg-[#C44125] text-white text-[12px] font-semibold cursor-pointer"
                    >
                      一键复制群话术
                    </button>
                  </div>
                  <pre className="text-[12px] text-[#6E5A4F] whitespace-pre-wrap leading-relaxed font-sans bg-white rounded-[12px] p-3 border border-[#ECE2D6]">
                    {inviteAssets.inviteCopyText}
                  </pre>
                  {inviteAssets.urlLinkWarning && (
                    <div className="text-[11.5px] text-[#8F530E] bg-[#FDF2E4] px-3 py-1.5 rounded-lg">
                      {/(AppID|AppSecret)/i.test(inviteAssets.urlLinkWarning)
                        ? '平台尚未开启直达链接生成，请先直接发送上方机构码指引。'
                        : `直达链接提示：${inviteAssets.urlLinkWarning}（上方机构码话术仍可直接发群）`}
                    </div>
                  )}
                </div>

                <div className="rounded-[16px] bg-[#FCF8F2] p-4 flex items-center gap-4">
                  {inviteAssets.wxaCodeUrl ? (
                    <>
                      <img
                        src={inviteAssets.wxaCodeUrl}
                        alt="永久机构小程序码"
                        className="w-24 h-24 rounded-xl bg-white border border-[#ECE2D6] object-contain shrink-0"
                      />
                      <div className="space-y-2 min-w-0">
                        <div className="text-[13px] font-semibold text-[#2B211B]">永久机构小程序码</div>
                        <div className="text-[12px] text-[#7A6A60]">
                          扫码自动锁定「{activeOrg.orgName}」，可保存贴在群公告或线下门店。
                        </div>
                        <a
                          href={inviteAssets.wxaCodeUrl}
                          download={`showme-${activeOrg.inviteToken}-wxacode.png`}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#2B211B] text-white text-[12px] font-semibold"
                        >
                          下载高清小程序码
                        </a>
                      </div>
                    </>
                  ) : (
                    <div className="text-[12px] text-[#8F530E]">
                      {/(AppID|AppSecret)/i.test(inviteAssets.wxaCodeWarning || '')
                        ? '平台尚未开启小程序码生成，请先直接发送上方机构码指引。'
                        : `永久小程序码提示：${inviteAssets.wxaCodeWarning || '暂未生成'}`}
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => openInviteModal(true)}
                    className="px-3.5 py-2 rounded-full border border-[#ECE2D6] text-[12px] text-[#7A6A60] cursor-pointer"
                  >
                    重新生成物料
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(false)}
                    className="px-4 py-2 rounded-full bg-[#2B211B] text-white text-[12px] font-semibold cursor-pointer"
                  >
                    完成
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
      {removingCreator && (
        <div
          onClick={() => busyId !== `remove-${removingCreator.id}` && setRemovingCreator(null)}
          className="fixed inset-0 z-50 bg-[#2B211B]/45 flex items-center justify-center p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="确认移出机构"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[20px] max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-[16px] font-bold text-[#2B211B]">确认将「{removingCreator.name}」移出机构？</h3>
            <p className="text-[13px] text-[#6E5A4F] leading-relaxed">
              移出后将立即解除该小红书号与「{activeOrg.orgName}」的绑定关系，不再接收机构任务与品牌词库。
            </p>
            <div className="rounded-[12px] bg-[#FCF8F2] border border-[#ECE2D6] px-3 py-2 text-[12px] text-[#2B211B]">
              已赚积分与历史记录完整保留，且<strong>不会影响同一微信主体下绑定的其他小红书账号</strong>。
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busyId === `remove-${removingCreator.id}`}
                onClick={() => setRemovingCreator(null)}
                className="px-4 py-2 rounded-full border border-[#ECE2D6] text-[12.5px] text-[#7A6A60] cursor-pointer disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyId === `remove-${removingCreator.id}`}
                onClick={confirmRemoveMember}
                className="px-4 py-2 rounded-full bg-[#C44125] text-white text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
              >
                {busyId === `remove-${removingCreator.id}` ? '处理中...' : '确认移出机构'}
              </button>
            </div>
          </div>
        </div>
      )}
      </main>
    </div>
  );
};
