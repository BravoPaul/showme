import React, { useMemo, useState } from 'react';
import {
  ClipboardList,
  Compass,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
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

  const [subTab, setSubTab] = useState<
    'onboarding' | 'creators' | 'dispatch' | 'review' | 'xhs' | 'followup'
  >('review');
  const [selectedCreatorId, setSelectedCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [xhsCreatorId, setXhsCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [selectedPostSignal, setSelectedPostSignal] = useState<{
    post: DailyXhsPost;
    nonce: number;
  } | null>(null);

  const [reviewPool, setReviewPool] = useState<'pending_review' | 'reviewed'>('pending_review');
  const [reviewCreatorFilter, setReviewCreatorFilter] = useState<string>('all');
  const [reviewPreviewSource, setReviewPreviewSource] = useState<'post' | 'task'>('task');
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  const creatorMap = useMemo(() => {
    const map: Record<string, CreatorProfile> = {};
    creators.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [creators]);

  const activeXhsCreatorId = xhsCreatorId || humanCreators[0]?.id || '';

  const pendingPlanCount = useMemo(
    () =>
      humanCreators.filter(
        (c) => c.onboardingStatus === 'pending_plan' || c.onboardingStatus === 'revision_requested'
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
    return humanCreators.map((c) => {
      const todayTasks = microTasks
        .filter((t) => t.creatorId === c.id && t.dateStr === todayStr)
        .sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0));
      const reviewingTasks = todayTasks.filter((t) => t.status === 'reviewing');
      const rejectedTasks = todayTasks.filter((t) => t.status === 'rejected');
      const approvedTasks = todayTasks.filter((t) => t.status === 'approved');
      const todayPost =
        xhsPosts.find((p) => p.creatorId === c.id && p.dateStr === todayStr) || null;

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

  const switchMainTab = (next: typeof subTab) => {
    if (next !== 'xhs') {
      setSelectedPostSignal(null);
    }
    setSubTab(next);
  };

  const openXhsForCreator = (creatorId: string, post?: DailyXhsPost | null) => {
    setXhsCreatorId(creatorId);
    setSelectedPostSignal(post ? { post, nonce: Date.now() } : null);
    setSubTab('xhs');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => switchMainTab('onboarding')}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'onboarding'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            0. 新博主规划与矩阵
            {pendingPlanCount > 0 && (
              <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-[#E62E2D] text-white font-num">
                {pendingPlanCount} 待规划
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => switchMainTab('review')}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'review'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            1. 任务审批台
            {pendingManualCount > 0 && (
              <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-[#E62E2D] text-white font-num">
                {pendingManualCount} 待审核
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedPostSignal(null);
              switchMainTab('xhs');
            }}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'xhs'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            2. 今日笔记确认与下发
            {todayPendingConfirmCount > 0 && (
              <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-[#E62E2D] text-white font-num">
                {todayPendingConfirmCount} 待确认
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => switchMainTab('followup')}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'followup'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            3. 今日跟进表
            {followUpOpenCount > 0 && (
              <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-[#111315]/10 text-[#111315] font-num">
                {followUpOpenCount} 未闭环
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => switchMainTab('dispatch')}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer transition-colors ${
              subTab === 'dispatch'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            4. 任务派发管理
          </button>
          <button
            type="button"
            onClick={() => switchMainTab('creators')}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
              subTab === 'creators'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            5. 博主与运营账号管理 ({humanCreators.length})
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

      {subTab === 'onboarding' && (
        <OnboardingPlanPanel
          organizations={organizations}
          humanCreators={humanCreators}
          knowledgeBase={knowledgeBase}
          onCreatorsChange={onCreatorsChange}
          onOrganizationsChange={(orgs) => onOrganizationsChange?.(orgs)}
          onKnowledgeBaseChange={(kb) => onKnowledgeBaseChange?.(kb)}
          onNotify={onNotify}
        />
      )}

      {subTab === 'review' && (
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
          onZoomImage={setLightboxImage}
          onNotify={onNotify}
        />
      )}

      {subTab === 'xhs' && (
        <XhsDraftPanel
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
          onZoomImage={setLightboxImage}
          onNotify={onNotify}
        />
      )}

      {subTab === 'followup' && (
        <DailyFollowUpPanel
          todayStr={todayStr}
          rows={dailyFollowUpRows}
          openCount={followUpOpenCount}
          onGoToReviewCreator={(creatorId) => {
            setReviewCreatorFilter(creatorId);
            setReviewPool('pending_review');
            setReviewPreviewSource('task');
            switchMainTab('review');
          }}
          onGoToXhsCreator={openXhsForCreator}
          onXhsPostsChange={onXhsPostsChange}
          onCreatorsChange={onCreatorsChange}
          onNotify={onNotify}
        />
      )}

      {subTab === 'dispatch' && (
        <TaskDispatchPanel
          organizations={organizations}
          humanCreators={humanCreators}
          creatorMap={creatorMap}
          microTasks={microTasks}
          todayStr={todayStr}
          tomorrowStr={tomorrowStr}
          selectedCreatorId={selectedCreatorId}
          onSelectedCreatorIdChange={setSelectedCreatorId}
          onMicroTasksChange={onMicroTasksChange}
          onNotify={onNotify}
        />
      )}

      {subTab === 'creators' && (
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
          onGoToDispatch={(creatorId) => {
            setSelectedCreatorId(creatorId);
            switchMainTab('dispatch');
          }}
          onGoToXhs={openXhsForCreator}
          onNotify={onNotify}
        />
      )}

      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-white rounded-xl overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--line)]">
              <span className="text-[13px] font-semibold text-[#111315]">实拍原图核验</span>
              <div className="flex items-center gap-3">
                <a
                  href={lightboxImage}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[12px] text-[#E62E2D] hover:underline"
                >
                  新窗口打开原图
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="p-1 text-[#616773] hover:text-[#111315] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="bg-[#111315] flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={lightboxImage}
                alt="实拍原图大图"
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
