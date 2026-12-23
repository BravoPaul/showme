import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileText,
  Inbox,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCw,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AccountGeneCard,
  AdCampaign,
  AdminUser,
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  ExternalViralItem,
  ForbiddenWordRule,
  MicroTask,
  OperatorKnowledgeBase,
  Organization,
  SkuAsset,
} from '../types';
import { api } from '../api';
import { getBeijingDateStr } from './ops/utils';
import { ReviewCenterPanel } from './ops/ReviewCenterPanel';
import { XhsDraftPanel } from './ops/XhsDraftPanel';
import { DailyFollowUpPanel, DailyFollowUpRow } from './ops/DailyFollowUpPanel';
import { TaskDispatchPanel } from './ops/TaskDispatchPanel';
import { AccountManagementPanel } from './ops/AccountManagementPanel';
import { TopicCenterPanel } from './ops/TopicCenterPanel';

interface Props {
  organizations: Organization[];
  creators: CreatorProfile[];
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  contentTopics?: ContentTopic[];
  adCampaigns?: AdCampaign[];
  externalViralPool?: ExternalViralItem[];
  adminUsers?: AdminUser[];
  currentAdmin?: AdminUser | null;
  reviewLearningSampleCount?: number;
  todayDateStr?: string;
  tomorrowDateStr?: string;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onContentTopicsChange?: (topics: ContentTopic[]) => void;
  onAdCampaignsChange?: (campaigns: AdCampaign[]) => void;
  onExternalViralPoolChange?: (items: ExternalViralItem[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onOrganizationsChange?: (orgs: Organization[]) => void;
  knowledgeBase?: OperatorKnowledgeBase;
  onKnowledgeBaseChange?: (kb: OperatorKnowledgeBase) => void;
  onAdminUsersChange?: (users: AdminUser[]) => void;
  onLearningSampleCountChange?: (count: number) => void;
  forbiddenWordRules?: ForbiddenWordRule[];
  onForbiddenWordRulesChange?: (rules: ForbiddenWordRule[]) => void;
  geneCards?: AccountGeneCard[];
  skuAssets?: SkuAsset[];
  onSkuAssetsChange?: (items: SkuAsset[]) => void;
  onRefresh?: () => void;
  lastSyncedAt?: string;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onOpenSuperAdmin?: () => void;
  onBackToOrgPortal?: () => void;
  onLogout?: () => void;
  onNotify: (msg: string) => void;
}

export const TaskOpsStudio: React.FC<Props> = ({
  organizations,
  creators,
  microTasks,
  xhsPosts,
  contentTopics = [],
  adCampaigns = [],
  externalViralPool = [],
  currentAdmin = null,
  reviewLearningSampleCount = 0,
  todayDateStr,
  tomorrowDateStr,
  onMicroTasksChange,
  onXhsPostsChange,
  onContentTopicsChange,
  onAdCampaignsChange,
  onExternalViralPoolChange,
  onCreatorsChange,
  onOrganizationsChange,
  knowledgeBase,
  onKnowledgeBaseChange,
  onLearningSampleCountChange,
  forbiddenWordRules = [],
  onForbiddenWordRulesChange,
  geneCards = [],
  skuAssets = [],
  onSkuAssetsChange,
  onRefresh,
  lastSyncedAt,
  soundEnabled = true,
  onToggleSound,
  onOpenSuperAdmin,
  onBackToOrgPortal,
  onLogout,
  onNotify,
}) => {
  const humanCreators = useMemo(
    () => creators.filter((c) => c.accountType !== 'platform_ai'),
    [creators]
  );

  const todayStr = todayDateStr || getBeijingDateStr(0);
  const tomorrowStr = tomorrowDateStr || getBeijingDateStr(1);

  const [railExpanded, setRailExpanded] = useState(false);
  const [mainTab, setMainTab] = useState<
    'topics' | 'tasks' | 'notes' | 'followup' | 'accounts'
  >('tasks');
  const [focusDrawerSignal, setFocusDrawerSignal] = useState<{
    creatorId: string;
    tab: 'profile' | 'plan' | 'preferences' | 'account';
    nonce: number;
  } | null>(null);
  const [showSelfPwdModal, setShowSelfPwdModal] = useState(false);
  const [selfPwdDraft, setSelfPwdDraft] = useState('');
  const [selfPwdConfirm, setSelfPwdConfirm] = useState('');
  const [savingSelfPwd, setSavingSelfPwd] = useState(false);
  const [taskSubTab, setTaskSubTab] = useState<'review' | 'dispatch'>('review');
  const [selectedCreatorId, setSelectedCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [dispatchInitialOrgId, setDispatchInitialOrgId] = useState<string>('');
  const [dispatchInitialTopicId, setDispatchInitialTopicId] = useState<string>('');
  const [xhsCreatorId, setXhsCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [selectedPostSignal, setSelectedPostSignal] = useState<{
    post: DailyXhsPost | null;
    creatorId?: string;
    standalone?: boolean;
    nonce: number;
  } | null>(null);
  const [focusedTaskSignal, setFocusedTaskSignal] = useState<{
    taskId: string;
    nonce: number;
  } | null>(null);

  const [reviewPool, setReviewPool] = useState<'pending_review' | 'reviewed'>('pending_review');
  const [reviewCreatorFilter, setReviewCreatorFilter] = useState<string>('all');
  const [reviewPreviewSource, setReviewPreviewSource] = useState<'post' | 'task'>('task');
  const [lightbox, setLightbox] = useState<{
    urls: string[];
    index: number;
    zoom: number;
    rotate: number;
  } | null>(null);

  const openLightbox = (urlOrUrls: string | string[], index = 0) => {
    const urls = (Array.isArray(urlOrUrls) ? urlOrUrls : [urlOrUrls]).filter(Boolean);
    if (urls.length === 0) return;
    const safeIndex = Math.min(Math.max(0, index), urls.length - 1);
    setLightbox({ urls, index: safeIndex, zoom: 1, rotate: 0 });
  };

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightbox(null);
      } else if (e.key === 'ArrowLeft') {
        setLightbox((prev) =>
          prev && prev.index > 0 ? { ...prev, index: prev.index - 1, zoom: 1, rotate: 0 } : prev
        );
      } else if (e.key === 'ArrowRight') {
        setLightbox((prev) =>
          prev && prev.index < prev.urls.length - 1
            ? { ...prev, index: prev.index + 1, zoom: 1, rotate: 0 }
            : prev
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox]);

  const creatorMap = useMemo(() => {
    const map: Record<string, CreatorProfile> = {};
    creators.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [creators]);

  const activeXhsCreatorId = xhsCreatorId || humanCreators[0]?.id || '';

  const pendingApprovalCount = useMemo(
    () => humanCreators.filter((c) => c.orgAdmissionStatus === 'pending_approval').length,
    [humanCreators]
  );

  const pendingPlanCount = useMemo(
    () =>
      humanCreators.filter(
        (c) =>
          c.orgAdmissionStatus !== 'pending_approval' &&
          (c.onboardingStatus === 'pending_plan' || c.onboardingStatus === 'revision_requested')
      ).length,
    [humanCreators]
  );

  const pendingManualCount = useMemo(
    () =>
      microTasks.filter(
        (t) => t.status === 'reviewing' && t.taskKind !== 'persona_discovery'
      ).length,
    [microTasks]
  );
  const activeTopicCount = useMemo(
    () =>
      contentTopics.filter((t) => t.status === 'candidate' || t.status === 'selected').length,
    [contentTopics]
  );
  const todayPendingConfirmCount = useMemo(
    () => xhsPosts.filter((p) => p.publishStatus === 'pending_confirm').length,
    [xhsPosts]
  );

  const dailyFollowUpRows = useMemo<DailyFollowUpRow[]>(() => {
    return humanCreators
      .filter(
        (c) =>
          c.orgAdmissionStatus !== 'pending_approval' &&
          (!c.onboardingStatus || c.onboardingStatus === 'active')
      )
      .map((c) => {
        const todayTasks = microTasks
          .filter((t) => t.creatorId === c.id && t.dateStr === todayStr)
          .sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0));
        const reviewingTasks = todayTasks.filter((t) => t.status === 'reviewing');
        const rejectedTasks = todayTasks.filter((t) => t.status === 'rejected');
        const approvedTasks = todayTasks.filter((t) => t.status === 'approved');
        const creatorPosts = xhsPosts.filter((p) => p.creatorId === c.id);
        const todayPost =
          creatorPosts.find((p) => p.dateStr === todayStr && p.publishStatus !== 'monitored_published') ||
          creatorPosts.find(
            (p) =>
              p.publishStatus === 'pending_confirm' ||
              p.publishStatus === 'ready' ||
              p.publishStatus === 'claimed'
          ) ||
          creatorPosts.find((p) => p.dateStr === todayStr) ||
          null;

        let taskStage: 'not_submitted' | 'rejected' | 'reviewing' | 'approved' = 'not_submitted';
        if (reviewingTasks.length > 0) taskStage = 'reviewing';
        else if (rejectedTasks.length > 0) taskStage = 'rejected';
        else if (approvedTasks.length > 0) taskStage = 'approved';

        const closedLoop = todayPost?.publishStatus === 'monitored_published';
        return {
          creator: c,
          taskStage,
          reviewingCount: reviewingTasks.length,
          rejectedCount: rejectedTasks.length,
          approvedCount: approvedTasks.length,
          todayPost,
          closedLoop,
        };
      });
  }, [humanCreators, microTasks, xhsPosts, todayStr]);

  const followUpOpenCount = useMemo(
    () => dailyFollowUpRows.filter((r) => !r.closedLoop).length,
    [dailyFollowUpRows]
  );

  const switchMainTab = (next: typeof mainTab) => {
    if (next !== 'notes') {
      setSelectedPostSignal(null);
    }
    if (next !== 'tasks') {
      setFocusedTaskSignal(null);
    }
    setMainTab(next);
  };

  const openDispatchForTarget = (creatorId?: string, orgId?: string) => {
    if (creatorId) setSelectedCreatorId(creatorId);
    setDispatchInitialOrgId(orgId || '');
    setFocusedTaskSignal(null);
    setTaskSubTab('dispatch');
    setMainTab('tasks');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openXhsForCreator = (
    creatorId: string,
    post?: DailyXhsPost | null,
    options?: { standalone?: boolean }
  ) => {
    setXhsCreatorId(creatorId);
    setSelectedPostSignal({
      post: post ?? null,
      creatorId,
      standalone: Boolean(options?.standalone),
      nonce: Date.now(),
    });
    setMainTab('notes');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openTaskInCenter = (task: MicroTask) => {
    const sig = { taskId: task.id, nonce: Date.now() };
    setFocusedTaskSignal(sig);
    setSelectedPostSignal(null);
    if (task.status === 'reviewing') {
      setReviewCreatorFilter(task.creatorId);
      setReviewPool('pending_review');
      setReviewPreviewSource('task');
      setTaskSubTab('review');
    } else if (task.status === 'approved' || task.status === 'rejected') {
      setReviewCreatorFilter(task.creatorId);
      setReviewPool('reviewed');
      setReviewPreviewSource('task');
      setTaskSubTab('review');
    } else {
      setSelectedCreatorId(task.creatorId);
      setDispatchInitialOrgId('');
      setTaskSubTab('dispatch');
    }
    setMainTab('tasks');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navItems = [
    {
      key: 'topics' as const,
      label: '选题中心',
      hint: `选题中心 (${activeTopicCount} 待规划)`,
      icon: Compass,
      count: activeTopicCount,
      badgeTone: 'neutral' as const,
      group: 'daily',
    },
    {
      key: 'tasks' as const,
      label: '任务中心',
      hint: `任务中心 (${pendingManualCount} 待审)`,
      icon: Inbox,
      count: pendingManualCount,
      badgeTone: pendingManualCount > 0 ? 'brand' : 'neutral',
      group: 'daily',
    },
    {
      key: 'notes' as const,
      label: '笔记中心',
      hint: `笔记中心 (${todayPendingConfirmCount} 待确认)`,
      icon: FileText,
      count: todayPendingConfirmCount,
      badgeTone: todayPendingConfirmCount > 0 ? 'brand' : 'neutral',
      group: 'daily',
    },
    {
      key: 'followup' as const,
      label: '今日跟进',
      hint: `今日跟进 (${followUpOpenCount} 未闭环)`,
      icon: Zap,
      count: followUpOpenCount,
      badgeTone: followUpOpenCount > 0 ? 'warn' : 'neutral',
      group: 'daily',
    },
    {
      key: 'accounts' as const,
      label: '博主管理',
      hint: `博主管理 (${humanCreators.length} 位博主${pendingPlanCount + pendingApprovalCount > 0 ? ` · ${pendingPlanCount + pendingApprovalCount} 待处理` : ''})`,
      icon: Users,
      count: pendingPlanCount + pendingApprovalCount,
      badgeTone: pendingPlanCount + pendingApprovalCount > 0 ? 'brand' : 'neutral',
      group: 'setup',
    },
  ] as const;

  const badgeClass = (tone: 'brand' | 'warn' | 'neutral') =>
    tone === 'brand'
      ? 'bg-[#E11D48] text-white'
      : tone === 'warn'
        ? 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]'
        : 'bg-[#DDE3EC] text-[#0F172A]';

  const adminInitial = (currentAdmin?.displayName || '运').slice(0, 1);

  return (
    <div className="min-h-screen w-full flex flex-col md:flex-row bg-[#F3F5F8] text-[#0F172A]">
      {/* Desktop: 60px crisp icon rail (expandable to 208px) */}
      <aside
        className={`hidden md:flex shrink-0 sticky top-0 h-screen border-r border-[#E2E8F0] bg-white flex-col justify-between py-3 z-40 transition-[width] duration-150 ${
          railExpanded ? 'w-[208px] px-2.5' : 'w-[60px] items-center'
        }`}
        aria-label="主导航侧栏"
      >
        <div className={`flex flex-col gap-4 w-full ${railExpanded ? '' : 'items-center'}`}>
          {/* Brand S mark */}
          <button
            type="button"
            onClick={() => switchMainTab('tasks')}
            title="ShowMe 运营工作台"
            className={`flex items-center gap-2.5 cursor-pointer ${
              railExpanded ? 'px-1.5' : 'justify-center'
            }`}
          >
            <span className="w-9 h-9 rounded-[6px] bg-[#E11D48] text-white flex items-center justify-center text-[15px] font-bold shrink-0">
              S
            </span>
            {railExpanded && (
              <div className="text-left min-w-0">
                <div className="text-[14px] font-bold text-[#0F172A] leading-none truncate">
                  ShowMe
                </div>
                <div className="text-[11px] text-[#64748B] mt-1 truncate">运营工作台 v3.0</div>
              </div>
            )}
          </button>

          <div className={`${railExpanded ? 'w-full' : 'w-7'} h-px bg-[#E2E8F0]`} />

          {/* 6 domain tabs */}
          <nav className={`flex flex-col gap-1.5 w-full ${railExpanded ? '' : 'items-center px-1.5'}`}>
            {navItems.map((item, idx) => {
              const Icon = item.icon;
              const active = mainTab === item.key;
              const showDivider = idx === 4;
              return (
                <React.Fragment key={item.key}>
                  {showDivider && (
                    <div
                      className={`${railExpanded ? 'w-full' : 'w-7'} h-px bg-[#E2E8F0] my-1`}
                      aria-hidden="true"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (item.key === 'notes') setSelectedPostSignal(null);
                      switchMainTab(item.key);
                    }}
                    title={item.hint}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    className={`relative cursor-pointer transition-colors duration-80 flex items-center rounded-[6px] ${
                      railExpanded ? 'w-full h-10 px-2.5 justify-between' : 'w-11 h-11 justify-center'
                    } ${
                      active
                        ? 'bg-[#FFF1F2] text-[#BE123C]'
                        : 'text-[#475569] hover:bg-[#F3F5F8] hover:text-[#0F172A]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-[19px] h-[19px] shrink-0" strokeWidth={active ? 2.2 : 1.9} />
                      {railExpanded && (
                        <span className={`text-[13px] truncate ${active ? 'font-semibold' : 'font-medium'}`}>
                          {item.label}
                        </span>
                      )}
                    </span>
                    {item.count > 0 &&
                      (railExpanded ? (
                        <span
                          className={`min-w-5 h-5 px-1.5 rounded-full font-num text-[11px] font-semibold flex items-center justify-center ${badgeClass(item.badgeTone)}`}
                        >
                          {item.count}
                        </span>
                      ) : (
                        <span
                          className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full font-num text-[10.5px] font-semibold flex items-center justify-center shadow-xs ${badgeClass(item.badgeTone)}`}
                        >
                          {item.count > 99 ? '99+' : item.count}
                        </span>
                      ))}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        </div>

        {/* Bottom utility icons */}
        <div className={`flex flex-col gap-2 w-full ${railExpanded ? '' : 'items-center'}`}>
          <button
            type="button"
            onClick={() => setRailExpanded((v) => !v)}
            title={railExpanded ? '收起为极窄图标轨' : '展开侧栏文字'}
            className={`h-9 rounded-[6px] text-[#475569] hover:bg-[#F3F5F8] hover:text-[#0F172A] flex items-center cursor-pointer ${
              railExpanded ? 'w-full px-2.5 gap-2.5 text-[12px]' : 'w-9 justify-center'
            }`}
          >
            {railExpanded ? (
              <>
                <PanelLeftClose className="w-[18px] h-[18px] shrink-0" />
                <span>收起导航</span>
              </>
            ) : (
              <PanelLeftOpen className="w-[18px] h-[18px]" />
            )}
          </button>

          {onToggleSound && (
            <button
              type="button"
              onClick={onToggleSound}
              title={soundEnabled ? '新待审提示音：已开启（点击静音）' : '新待审提示音：已静音（点击开启）'}
              className={`h-9 rounded-[6px] flex items-center cursor-pointer ${
                railExpanded ? 'w-full px-2.5 gap-2.5 text-[12px]' : 'w-9 justify-center'
              } ${
                soundEnabled
                  ? 'bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]'
                  : 'text-[#64748B] hover:bg-[#F3F5F8]'
              }`}
            >
              {soundEnabled ? (
                <Volume2 className="w-[18px] h-[18px] shrink-0" />
              ) : (
                <VolumeX className="w-[18px] h-[18px] shrink-0" />
              )}
              {railExpanded && <span>{soundEnabled ? '提示音已开' : '已静音'}</span>}
            </button>
          )}

          {onBackToOrgPortal && (
              <button
                type="button"
                onClick={onBackToOrgPortal}
                title="切换到机构主理人看板 (/org)"
                className={`h-9 rounded-[6px] bg-[#FFF1F2] text-[#BE123C] hover:bg-[#FFE4E6] flex items-center cursor-pointer font-medium ${
                  railExpanded ? 'w-full px-2.5 gap-2 text-[12px]' : 'w-9 justify-center'
                }`}
              >
                <ArrowLeft className="w-[17px] h-[17px] shrink-0" />
                {railExpanded && <span>主理人看板</span>}
              </button>
          )}

          {onOpenSuperAdmin && (
            <button
              type="button"
              onClick={onOpenSuperAdmin}
              title="前往超级管理员后台 (/admin)"
              className={`h-9 rounded-[6px] text-[#475569] hover:bg-[#F3F5F8] hover:text-[#0F172A] flex items-center cursor-pointer ${
                railExpanded ? 'w-full px-2.5 gap-2.5 text-[12px]' : 'w-9 justify-center'
              }`}
            >
              <ShieldCheck className="w-[18px] h-[18px] shrink-0" />
              {railExpanded && <span>超管后台</span>}
            </button>
          )}

          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title="退出登录"
              className={`h-9 rounded-[6px] text-[#475569] hover:bg-[#FFF1F2] hover:text-[#BE123C] flex items-center cursor-pointer ${
                railExpanded ? 'w-full px-2.5 gap-2.5 text-[12px]' : 'w-9 justify-center'
              }`}
            >
              <LogOut className="w-[17px] h-[17px] shrink-0" />
              {railExpanded && <span>退出登录</span>}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSelfPwdDraft('');
              setSelfPwdConfirm('');
              setShowSelfPwdModal(true);
            }}
            title={`点击修改本人密码（${currentAdmin?.displayName || ''}）`}
            className={`flex items-center gap-2 pt-1.5 border-t border-[#E2E8F0] w-full cursor-pointer hover:opacity-85 ${
              railExpanded ? 'px-1.5 text-left' : 'justify-center'
            }`}
          >
            <span className="w-8 h-8 rounded-[5px] bg-[#1E293B] text-white flex items-center justify-center text-[12px] font-semibold shrink-0">
              {adminInitial}
            </span>
            {railExpanded && (
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-[#0F172A] truncate">
                  {currentAdmin?.displayName || '运营'}
                </div>
                <div className="text-[10.5px] text-[#64748B] truncate">
                  点击修改本人密码
                </div>
              </div>
            )}
          </button>
        </div>
      </aside>

      {/* Mobile compact top navigation */}
      <div className="md:hidden sticky top-0 z-40 bg-white border-b border-[#E2E8F0] px-3 py-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-[5px] bg-[#E11D48] text-white flex items-center justify-center text-[13px] font-bold">
              S
            </span>
            <span className="text-[14px] font-bold text-[#0F172A]">ShowMe 工作台</span>
          </div>
          <div className="flex items-center gap-1.5">
            {onBackToOrgPortal && (
              <button
                type="button"
                onClick={onBackToOrgPortal}
                className="px-2 py-1 rounded-[5px] bg-[#FFF1F2] text-[#BE123C] text-[11.5px] font-medium inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                老板看板
              </button>
            )}
            {onOpenSuperAdmin && (
              <button
                type="button"
                onClick={onOpenSuperAdmin}
                aria-label="超管后台"
                className="p-1.5 rounded-[5px] border border-[#E2E8F0] text-[#475569]"
              >
                <ShieldCheck className="w-4 h-4" />
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                aria-label="退出登录"
                className="p-1.5 rounded-[5px] border border-[#E2E8F0] text-[#475569]"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto thin-scroll pb-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = mainTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => switchMainTab(item.key)}
                className={`px-2.5 py-1.5 rounded-[5px] text-[12px] font-medium whitespace-nowrap inline-flex items-center gap-1 shrink-0 ${
                  active ? 'bg-[#FFF1F2] text-[#BE123C] font-semibold' : 'bg-[#F3F5F8] text-[#475569]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
                {item.count > 0 && (
                  <span className="font-num text-[10.5px]">({item.count})</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {mainTab === 'topics' && (
          <TopicCenterPanel
            organizations={organizations}
            humanCreators={humanCreators}
            creatorMap={creatorMap}
            contentTopics={contentTopics}
            adCampaigns={adCampaigns}
            externalViralPool={externalViralPool}
            onContentTopicsChange={(topics) => onContentTopicsChange?.(topics)}
            onAdCampaignsChange={(campaigns) => onAdCampaignsChange?.(campaigns)}
            onExternalViralPoolChange={(items) => onExternalViralPoolChange?.(items)}
            onCreatorsChange={onCreatorsChange}
            skuAssets={skuAssets}
            onSkuAssetsChange={onSkuAssetsChange}
            onGoPlanTopic={(topic) => {
              setDispatchInitialTopicId(topic.id);
              setSelectedCreatorId(topic.creatorId);
              setTaskSubTab('dispatch');
              switchMainTab('tasks');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onGoAccounts={() => switchMainTab('accounts')}
            onOpenCreatorPreferences={(creatorId) => {
              setFocusDrawerSignal({ creatorId, tab: 'preferences', nonce: Date.now() });
              switchMainTab('accounts');
            }}
            onNotify={onNotify}
          />
        )}

        {mainTab === 'tasks' && taskSubTab === 'review' && (
          <ReviewCenterPanel
            humanCreators={humanCreators}
            creatorMap={creatorMap}
            microTasks={microTasks}
            xhsPosts={xhsPosts}
            reviewLearningSampleCount={reviewLearningSampleCount}
            reviewCreatorFilter={reviewCreatorFilter}
            onReviewCreatorFilterChange={setReviewCreatorFilter}
            reviewPool={reviewPool}
            onReviewPoolChange={setReviewPool}
            reviewPreviewSource={reviewPreviewSource}
            onReviewPreviewSourceChange={setReviewPreviewSource}
            onMicroTasksChange={onMicroTasksChange}
            onCreatorsChange={onCreatorsChange}
            onXhsPostsChange={onXhsPostsChange}
            onLearningSampleCountChange={onLearningSampleCountChange}
            onOpenXhsPost={openXhsForCreator}
            onSwitchSubTab={setTaskSubTab}
            focusedTaskSignal={focusedTaskSignal}
            onRefresh={onRefresh}
            lastSyncedAt={lastSyncedAt}
            sidebarWidthPx={railExpanded ? 208 : 60}
            lightboxOpen={Boolean(lightbox)}
            onZoomImage={openLightbox}
            onNotify={onNotify}
          />
        )}

        {mainTab === 'tasks' && taskSubTab === 'dispatch' && (
          <TaskDispatchPanel
            organizations={organizations}
            humanCreators={humanCreators}
            creatorMap={creatorMap}
            microTasks={microTasks}
            contentTopics={contentTopics}
            initialTopicId={dispatchInitialTopicId}
            onClearInitialTopic={() => setDispatchInitialTopicId('')}
            onContentTopicsChange={onContentTopicsChange}
            onXhsPostsChange={onXhsPostsChange}
            todayStr={todayStr}
            tomorrowStr={tomorrowStr}
            selectedCreatorId={selectedCreatorId}
            initialOrgId={dispatchInitialOrgId}
            pendingReviewCount={pendingManualCount}
            onSwitchSubTab={setTaskSubTab}
            onSelectedCreatorIdChange={setSelectedCreatorId}
            onMicroTasksChange={onMicroTasksChange}
            onCreatorsChange={onCreatorsChange}
            xhsPosts={xhsPosts}
            onOpenXhsPost={openXhsForCreator}
            focusedTaskSignal={focusedTaskSignal}
            geneCards={geneCards}
            onZoomImage={openLightbox}
            onNotify={onNotify}
          />
        )}

        {mainTab === 'notes' && (
          <XhsDraftPanel
            organizations={organizations}
            humanCreators={humanCreators}
            creatorMap={creatorMap}
            microTasks={microTasks}
            xhsPosts={xhsPosts}
            contentTopics={contentTopics}
            todayStr={todayStr}
            activeXhsCreatorId={activeXhsCreatorId}
            onActiveXhsCreatorIdChange={setXhsCreatorId}
            selectedPostSignal={selectedPostSignal}
            onXhsPostsChange={onXhsPostsChange}
            onMicroTasksChange={onMicroTasksChange}
            onContentTopicsChange={onContentTopicsChange}
            onCreatorsChange={onCreatorsChange}
            onOpenTaskInCenter={openTaskInCenter}
            forbiddenWordRules={forbiddenWordRules}
            onForbiddenWordRulesChange={onForbiddenWordRulesChange}
            skuAssets={skuAssets}
            onSkuAssetsChange={onSkuAssetsChange}
            canManageForbiddenWords={
              currentAdmin?.role === 'super_admin' || currentAdmin?.role === 'operator'
            }
            onZoomImage={openLightbox}
            onNotify={onNotify}
          />
        )}

        {mainTab === 'followup' && (
          <DailyFollowUpPanel
            organizations={organizations}
            todayStr={todayStr}
            rows={dailyFollowUpRows}
            openCount={followUpOpenCount}
            lastSyncedAt={lastSyncedAt}
            onRefresh={onRefresh}
            onGoToReviewCreator={(creatorId) => {
              setReviewCreatorFilter(creatorId);
              setReviewPool('pending_review');
              setReviewPreviewSource('task');
              setTaskSubTab('review');
              switchMainTab('tasks');
            }}
            onGoToXhsCreator={openXhsForCreator}
            onXhsPostsChange={onXhsPostsChange}
            onCreatorsChange={onCreatorsChange}
            onNotify={onNotify}
          />
        )}

        {mainTab === 'accounts' && (
          <AccountManagementPanel
            organizations={organizations}
            humanCreators={humanCreators}
            xhsPosts={xhsPosts}
            todayStr={todayStr}
            currentAdmin={currentAdmin}
            geneCards={geneCards}
            knowledgeBase={knowledgeBase}
            focusDrawerSignal={focusDrawerSignal}
            onOrganizationsChange={onOrganizationsChange}
            onCreatorsChange={onCreatorsChange}
            onMicroTasksChange={onMicroTasksChange}
            onXhsPostsChange={onXhsPostsChange}
            onKnowledgeBaseChange={onKnowledgeBaseChange}
            onGoToDispatch={(creatorId) => openDispatchForTarget(creatorId)}
            onGoToXhs={openXhsForCreator}
            onNotify={onNotify}
          />
        )}
      </div>

      {/* Lightbox for full-res evidence inspection */}
      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-[60] bg-[#0F172A]/85 modal-backdrop-contain flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full bg-white rounded-[10px] border border-[#E2E8F0] overflow-hidden shadow-2xl modal-panel-contain"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#E2E8F0]">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-[#0F172A]">实拍原图核验</span>
                {lightbox.urls.length > 1 && (
                  <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] text-[#0F172A] font-num font-semibold">
                    {lightbox.index + 1} / {lightbox.urls.length}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={lightbox.zoom <= 0.5}
                  onClick={() =>
                    setLightbox((prev) =>
                      prev ? { ...prev, zoom: Math.max(0.5, Number((prev.zoom - 0.25).toFixed(2))) } : prev
                    )
                  }
                  className="ts-btn-secondary px-2 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                  缩小
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setLightbox((prev) => (prev ? { ...prev, zoom: 1, rotate: 0 } : prev))
                  }
                  className="ts-btn-secondary px-2 py-1 text-[12px] font-num cursor-pointer"
                  title="点击还原 100% 与角度"
                >
                  {Math.round(lightbox.zoom * 100)}%
                </button>
                <button
                  type="button"
                  disabled={lightbox.zoom >= 2.5}
                  onClick={() =>
                    setLightbox((prev) =>
                      prev ? { ...prev, zoom: Math.min(2.5, Number((prev.zoom + 0.25).toFixed(2))) } : prev
                    )
                  }
                  className="ts-btn-secondary px-2 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                  放大
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setLightbox((prev) =>
                      prev ? { ...prev, rotate: (prev.rotate + 90) % 360 } : prev
                    )
                  }
                  className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  旋转 90°
                </button>
                <a
                  href={lightbox.urls[lightbox.index]}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[12px] text-[#E11D48] hover:underline px-1.5 font-medium"
                >
                  新窗口打开原图
                </a>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  aria-label="关闭灯箱"
                  className="p-1 text-[#475569] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="relative bg-[#0F172A] flex items-center justify-center min-h-[380px] max-h-[78vh] overflow-auto p-8">
              <img
                src={lightbox.urls[lightbox.index]}
                alt={`实拍原图 ${lightbox.index + 1}`}
                style={{
                  transform: `scale(${lightbox.zoom}) rotate(${lightbox.rotate}deg)`,
                  transformOrigin: 'center center',
                  transition: 'transform 160ms ease',
                }}
                className={
                  lightbox.rotate % 180 !== 0
                    ? 'max-h-[60vh] max-w-[60vh] w-auto object-contain'
                    : 'max-h-[68vh] max-w-[82vw] w-auto object-contain'
                }
              />
              {lightbox.urls.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={lightbox.index <= 0}
                    onClick={() =>
                      setLightbox((prev) =>
                        prev && prev.index > 0
                          ? { ...prev, index: prev.index - 1, zoom: 1, rotate: 0 }
                          : prev
                      )
                    }
                    aria-label="上一张"
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/30 disabled:opacity-20 text-white flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    disabled={lightbox.index >= lightbox.urls.length - 1}
                    onClick={() =>
                      setLightbox((prev) =>
                        prev && prev.index < prev.urls.length - 1
                          ? { ...prev, index: prev.index + 1, zoom: 1, rotate: 0 }
                          : prev
                      )
                    }
                    aria-label="下一张"
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/30 disabled:opacity-20 text-white flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Self Password Change Modal (available to all roles) */}
      {showSelfPwdModal && currentAdmin && (
        <div
          onClick={() => setShowSelfPwdModal(false)}
          className="fixed inset-0 z-[70] bg-[#0F172A]/45 flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (selfPwdDraft.trim().length < 6) {
                onNotify('新密码至少需要 6 位');
                return;
              }
              if (selfPwdDraft.trim() !== selfPwdConfirm.trim()) {
                onNotify('两次输入的新密码不一致');
                return;
              }
              setSavingSelfPwd(true);
              try {
                await api.adminUpdateUser(currentAdmin.id, { password: selfPwdDraft.trim() });
                setShowSelfPwdModal(false);
                setSelfPwdDraft('');
                setSelfPwdConfirm('');
                onNotify('本人登录密码已更新');
              } catch (err: any) {
                onNotify(err?.message || '修改密码失败');
              } finally {
                setSavingSelfPwd(false);
              }
            }}
            className="bg-white rounded-[10px] border border-[#E2E8F0] shadow-xl max-w-sm w-full p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-bold text-[#0F172A]">修改本人登录密码</h3>
              <button
                type="button"
                onClick={() => setShowSelfPwdModal(false)}
                className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                aria-label="关闭改密弹窗"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-[12px] text-[#64748B]">
              当前账号：<span className="font-mono text-[#0F172A]">@{currentAdmin.username}</span>（{currentAdmin.displayName}）
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">新密码（至少 6 位）</label>
              <input
                type="password"
                required
                value={selfPwdDraft}
                onChange={(e) => setSelfPwdDraft(e.target.value)}
                placeholder="请输入新密码"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">确认新密码</label>
              <input
                type="password"
                required
                value={selfPwdConfirm}
                onChange={(e) => setSelfPwdConfirm(e.target.value)}
                placeholder="请再次输入新密码"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowSelfPwdModal(false)}
                className="ts-btn-secondary px-3.5 py-1.5 text-[12px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={savingSelfPwd}
                className="ts-btn-accent px-4 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
              >
                {savingSelfPwd ? '保存中...' : '确认修改'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
