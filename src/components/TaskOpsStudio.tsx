import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Compass,
  FileText,
  RefreshCw,
  RotateCw,
  Send,
  ShieldCheck,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AdminUser,
  CreatorProfile,
  DailyXhsPost,
  MicroTask,
  OperatorKnowledgeBase,
  Organization,
} from '../types';
import { getBeijingDateStr } from './ops/utils';
import { OnboardingPlanPanel } from './ops/OnboardingPlanPanel';
import { ReviewCenterPanel } from './ops/ReviewCenterPanel';
import { XhsDraftPanel } from './ops/XhsDraftPanel';
import { DailyFollowUpPanel, DailyFollowUpRow } from './ops/DailyFollowUpPanel';
import { TaskDispatchPanel } from './ops/TaskDispatchPanel';
import { AccountManagementPanel } from './ops/AccountManagementPanel';

interface Props {
  organizations: Organization[];
  creators: CreatorProfile[];
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  adminUsers?: AdminUser[];
  currentAdmin?: AdminUser | null;
  reviewLearningSampleCount?: number;
  todayDateStr?: string;
  tomorrowDateStr?: string;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onOrganizationsChange?: (orgs: Organization[]) => void;
  knowledgeBase?: OperatorKnowledgeBase;
  onKnowledgeBaseChange?: (kb: OperatorKnowledgeBase) => void;
  onAdminUsersChange?: (users: AdminUser[]) => void;
  onLearningSampleCountChange?: (count: number) => void;
  onRefresh?: () => void;
  lastSyncedAt?: string;
  onNotify: (msg: string) => void;
}

export const TaskOpsStudio: React.FC<Props> = ({
  organizations,
  creators,
  microTasks,
  xhsPosts,
  adminUsers = [],
  currentAdmin = null,
  reviewLearningSampleCount = 0,
  todayDateStr,
  tomorrowDateStr,
  onMicroTasksChange,
  onXhsPostsChange,
  onCreatorsChange,
  onOrganizationsChange,
  knowledgeBase,
  onKnowledgeBaseChange,
  onAdminUsersChange,
  onLearningSampleCountChange,
  onRefresh,
  lastSyncedAt,
  onNotify,
}) => {
  const humanCreators = useMemo(
    () => creators.filter((c) => c.accountType !== 'platform_ai'),
    [creators]
  );

  const todayStr = todayDateStr || getBeijingDateStr(0);
  const tomorrowStr = tomorrowDateStr || getBeijingDateStr(1);

  const [mainTab, setMainTab] = useState<
    'tasks' | 'notes' | 'followup' | 'planning' | 'accounts'
  >('tasks');
  const [taskSubTab, setTaskSubTab] = useState<'review' | 'dispatch'>('review');
  const [selectedCreatorId, setSelectedCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [dispatchInitialOrgId, setDispatchInitialOrgId] = useState<string>('');
  const [xhsCreatorId, setXhsCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [selectedPostSignal, setSelectedPostSignal] = useState<{
    post: DailyXhsPost;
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
    () => microTasks.filter((t) => t.status === 'reviewing').length,
    [microTasks]
  );
  const todayPendingConfirmCount = useMemo(
    () => xhsPosts.filter((p) => p.dateStr === todayStr && p.publishStatus === 'pending_confirm').length,
    [xhsPosts, todayStr]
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
        creatorPosts.find((p) => p.publishStatus === 'pending_confirm' || p.publishStatus === 'ready' || p.publishStatus === 'claimed') ||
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
    setMainTab(next);
  };

  const openDispatchForTarget = (creatorId?: string, orgId?: string) => {
    if (creatorId) setSelectedCreatorId(creatorId);
    setDispatchInitialOrgId(orgId || '');
    setTaskSubTab('dispatch');
    setMainTab('tasks');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openXhsForCreator = (creatorId: string, post?: DailyXhsPost | null) => {
    setXhsCreatorId(creatorId);
    setSelectedPostSignal(post ? { post, nonce: Date.now() } : null);
    setMainTab('notes');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* 日常运营域 */}
          <button
            type="button"
            onClick={() => switchMainTab('tasks')}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              mainTab === 'tasks'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            任务中心
            <span
              className={`px-1.5 py-0.5 text-[11px] rounded-full font-num ${
                pendingManualCount > 0
                  ? 'bg-[#E62E2D] text-white'
                  : mainTab === 'tasks'
                    ? 'bg-white/15 text-white/85'
                    : 'bg-black/[0.06] text-[#616773]'
              }`}
            >
              {pendingManualCount} 待审核
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedPostSignal(null);
              switchMainTab('notes');
            }}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              mainTab === 'notes'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            笔记中心
            <span
              className={`px-1.5 py-0.5 text-[11px] rounded-full font-num ${
                todayPendingConfirmCount > 0
                  ? 'bg-[#E62E2D] text-white'
                  : mainTab === 'notes'
                    ? 'bg-white/15 text-white/85'
                    : 'bg-black/[0.06] text-[#616773]'
              }`}
            >
              {todayPendingConfirmCount} 待确认
            </span>
          </button>
          <button
            type="button"
            onClick={() => switchMainTab('followup')}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              mainTab === 'followup'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            今日跟进
            <span
              className={`px-1.5 py-0.5 text-[11px] rounded-full font-num ${
                mainTab === 'followup'
                  ? 'bg-white/15 text-white/90'
                  : followUpOpenCount > 0
                    ? 'bg-[#111315]/10 text-[#111315]'
                    : 'bg-black/[0.06] text-[#616773]'
              }`}
            >
              {followUpOpenCount} 未闭环
            </span>
          </button>

          <span className="hidden sm:inline-block h-5 w-px bg-[var(--line)] mx-1" aria-hidden="true" />

          {/* 前期规划与账号域 */}
          <button
            type="button"
            onClick={() => switchMainTab('planning')}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              mainTab === 'planning'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            规划与矩阵
            <span
              className={`px-1.5 py-0.5 text-[11px] rounded-full font-num ${
                pendingPlanCount + pendingApprovalCount > 0
                  ? 'bg-[#E62E2D] text-white'
                  : mainTab === 'planning'
                    ? 'bg-white/15 text-white/85'
                    : 'bg-black/[0.06] text-[#616773]'
              }`}
            >
              {pendingApprovalCount > 0
                ? `${pendingApprovalCount} 待准入 · ${pendingPlanCount} 待规划`
                : `${pendingPlanCount} 待规划`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => switchMainTab('accounts')}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              mainTab === 'accounts'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            账号管理
            <span
              className={`px-1.5 py-0.5 text-[11px] rounded-full font-num ${
                mainTab === 'accounts'
                  ? 'bg-white/15 text-white/90'
                  : 'bg-black/[0.06] text-[#616773]'
              }`}
            >
              {humanCreators.length} 博主
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-[12px] text-[#616773]">
          {lastSyncedAt && <span className="font-num">实时同步 {lastSyncedAt}</span>}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              立即刷新
            </button>
          )}
        </div>
      </div>

      {mainTab === 'tasks' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-[var(--line)]">
            <div className="inline-flex items-center gap-1 bg-[#F5F6F8] p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setTaskSubTab('review')}
                className={`px-3 py-1.5 rounded-md text-[12px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                  taskSubTab === 'review'
                    ? 'bg-white text-[#111315] shadow-sm'
                    : 'text-[#616773] hover:text-[#111315]'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                任务审核
                <span
                  className={`px-1.5 py-0.5 text-[11px] rounded-full font-num ${
                    pendingManualCount > 0
                      ? 'bg-[#E62E2D] text-white'
                      : 'bg-black/[0.06] text-[#616773]'
                  }`}
                >
                  {pendingManualCount} 待审
                </span>
              </button>
              <button
                type="button"
                onClick={() => setTaskSubTab('dispatch')}
                className={`px-3 py-1.5 rounded-md text-[12px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                  taskSubTab === 'dispatch'
                    ? 'bg-white text-[#111315] shadow-sm'
                    : 'text-[#616773] hover:text-[#111315]'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                任务派发
              </button>
            </div>
            <span className="text-[12px] text-[#616773]">
              任务审核与任务派发独立运作；笔记中心可不依赖任务直接新建下发
            </span>
          </div>

          {taskSubTab === 'review' ? (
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
              onZoomImage={openLightbox}
              onNotify={onNotify}
            />
          ) : (
            <TaskDispatchPanel
              organizations={organizations}
              humanCreators={humanCreators}
              creatorMap={creatorMap}
              microTasks={microTasks}
              todayStr={todayStr}
              tomorrowStr={tomorrowStr}
              selectedCreatorId={selectedCreatorId}
              initialOrgId={dispatchInitialOrgId}
              onSelectedCreatorIdChange={setSelectedCreatorId}
              onMicroTasksChange={onMicroTasksChange}
              onCreatorsChange={onCreatorsChange}
              onZoomImage={openLightbox}
              onNotify={onNotify}
            />
          )}
        </div>
      )}

      {mainTab === 'notes' && (
        <XhsDraftPanel
          organizations={organizations}
          humanCreators={humanCreators}
          creatorMap={creatorMap}
          microTasks={microTasks}
          xhsPosts={xhsPosts}
          todayStr={todayStr}
          activeXhsCreatorId={activeXhsCreatorId}
          onActiveXhsCreatorIdChange={setXhsCreatorId}
          selectedPostSignal={selectedPostSignal}
          onXhsPostsChange={onXhsPostsChange}
          onCreatorsChange={onCreatorsChange}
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

      {mainTab === 'planning' && (
        <OnboardingPlanPanel
          organizations={organizations}
          humanCreators={humanCreators}
          currentAdmin={currentAdmin}
          knowledgeBase={knowledgeBase}
          onCreatorsChange={onCreatorsChange}
          onOrganizationsChange={(orgs) => onOrganizationsChange?.(orgs)}
          onKnowledgeBaseChange={(kb) => onKnowledgeBaseChange?.(kb)}
          onGoDispatchTask={openDispatchForTarget}
          onNotify={onNotify}
        />
      )}

      {mainTab === 'accounts' && (
        <AccountManagementPanel
          organizations={organizations}
          humanCreators={humanCreators}
          xhsPosts={xhsPosts}
          todayStr={todayStr}
          adminUsers={adminUsers}
          currentAdmin={currentAdmin}
          onCreatorsChange={onCreatorsChange}
          onMicroTasksChange={onMicroTasksChange}
          onXhsPostsChange={onXhsPostsChange}
          onAdminUsersChange={onAdminUsersChange}
          onGoToDispatch={(creatorId) => openDispatchForTarget(creatorId)}
          onGoToXhs={openXhsForCreator}
          onNotify={onNotify}
        />
      )}

      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full bg-white rounded-xl overflow-hidden shadow-2xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--line)]">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-[#111315]">实拍原图核验</span>
                {lightbox.urls.length > 1 && (
                  <span className="text-[12px] px-2 py-0.5 rounded-full bg-[#F5F6F8] text-[#3A3F47] font-num">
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
                  className="text-[12px] text-[#E62E2D] hover:underline px-1.5"
                >
                  新窗口打开原图
                </a>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  className="p-1 text-[#616773] hover:text-[#111315] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="relative bg-[#111315] flex items-center justify-center min-h-[380px] max-h-[78vh] overflow-auto p-8">
              <img
                src={lightbox.urls[lightbox.index]}
                alt={`实拍原图 ${lightbox.index + 1}`}
                style={{
                  transform: `scale(${lightbox.zoom}) rotate(${lightbox.rotate}deg)`,
                  transformOrigin: 'center center',
                  transition: 'transform 180ms ease',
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
    </div>
  );
};
