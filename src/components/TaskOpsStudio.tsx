import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BellRing,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Edit3,
  FileText,
  History,
  ImagePlus,
  KeyRound,
  Mic,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Unlink,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { AdminUser, CreatorProfile, DailyXhsPost, MicroTask, Organization } from '../types';
import { api } from '../api';
import { XhsOneToOnePreview } from './XhsOneToOnePreview';

interface Props {
  organizations: Organization[];
  creators: CreatorProfile[];
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  adminUsers?: AdminUser[];
  currentAdmin?: AdminUser | null;
  reviewLearningSampleCount?: number;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onAdminUsersChange?: (users: AdminUser[]) => void;
  onLearningSampleCountChange?: (count: number) => void;
  onRefresh?: () => void;
  lastSyncedAt?: string;
  onNotify: (msg: string) => void;
}

function getBeijingDateStr(daysOffset = 0): string {
  const now = new Date();
  const bj = new Date(now.getTime() + 8 * 3600 * 1000 + daysOffset * 86400 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地图片失败'));
    reader.readAsDataURL(file);
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取录音数据失败'));
    reader.readAsDataURL(blob);
  });
}

const XHS_RISK_WORDS = [
  '第一名',
  '国家级',
  '顶级',
  '根治',
  '包治',
  '特效',
  '100%有效',
  '永久',
  '医美级',
  '加V',
  '加微',
  '私信领',
];

function cleanChineseSpeech(input: string): string {
  let s = String(input || '').trim();
  if (!s) return '';
  for (let i = 0; i < 3; i += 1) {
    s = s.replace(
      /([\u4e00-\u9fa5，。！？、；：（）「」])\s+([\u4e00-\u9fa5，。！？、；：（）「」])/g,
      '$1$2'
    );
  }
  return s.replace(/\s{2,}/g, ' ').trim();
}

export const TaskOpsStudio: React.FC<Props> = ({
  organizations,
  creators,
  microTasks,
  xhsPosts,
  adminUsers = [],
  currentAdmin = null,
  reviewLearningSampleCount = 0,
  onMicroTasksChange,
  onXhsPostsChange,
  onCreatorsChange,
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

  const todayStr = useMemo(() => getBeijingDateStr(0), []);
  const tomorrowStr = useMemo(() => getBeijingDateStr(1), []);

  const [subTab, setSubTab] = useState<'creators' | 'dispatch' | 'review' | 'xhs' | 'followup'>(
    'review'
  );
  const [recentApprovedBanner, setRecentApprovedBanner] = useState<{
    creatorId: string;
    creatorName: string;
    dateStr: string;
    postId?: string;
  } | null>(null);
  const [expandedHistoryMap, setExpandedHistoryMap] = useState<Record<string, boolean>>({});
  const [nudgingCreatorId, setNudgingCreatorId] = useState<string | null>(null);

  // 0) Beta Creator Onboarding & Identity Isolation + Operator Accounts
  const [editingCreatorId, setEditingCreatorId] = useState<string>('');
  const [cName, setCName] = useState('');
  const [cHandle, setCHandle] = useState('');
  const [cXhsId, setCXhsId] = useState('');
  const [cContact, setCContact] = useState('');
  const [cWecomUserId, setCWecomUserId] = useState('');
  const [cLoginAccount, setCLoginAccount] = useState('');
  const [cLoginPassword, setCLoginPassword] = useState('123456');
  const [cNiche, setCNiche] = useState('油痘肌精简护肤 / 成分避坑');
  const [cPersona, setCPersona] = useState('说话直接接地气、不端着、敢说小缺点、自然光原相机实拍');
  const [cOrgId, setCOrgId] = useState<string>(organizations[0]?.id || '');
  const [cDefaultReviewMode, setCDefaultReviewMode] = useState<'ai_auto' | 'manual'>('manual');
  const [cAutoRelease, setCAutoRelease] = useState(false);
  const [savingCreator, setSavingCreator] = useState(false);

  // Operator account management
  const [opUsername, setOpUsername] = useState('');
  const [opDisplayName, setOpDisplayName] = useState('');
  const [opPassword, setOpPassword] = useState('');
  const [savingOp, setSavingOp] = useState(false);
  const [resetPwdMap, setResetPwdMap] = useState<Record<string, string>>({});
  const [updatingOpId, setUpdatingOpId] = useState<string | null>(null);

  // 1) Gate 1: Dispatch (Today / Tomorrow + Inline Edit)
  const [dispatchDateMode, setDispatchDateMode] = useState<'today' | 'tomorrow'>('today');
  const dispatchDateStr = dispatchDateMode === 'tomorrow' ? tomorrowStr : todayStr;
  const [targetScope, setTargetScope] = useState<'creator' | 'org'>('creator');
  const [selectedCreatorId, setSelectedCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [selectedOrgId, setSelectedOrgId] = useState<string>(organizations[0]?.id || '');
  const [editingTaskId, setEditingTaskId] = useState<string>('');
  const [topicHint, setTopicHint] = useState('油痘肌日常洁面实拍');
  const [aiContextHint, setAiContextHint] = useState('');
  const [title, setTitle] = useState('拍 1 张洁面手心搓泡原图，说 1 句洗完感受');
  const [instruction, setInstruction] = useState(
    '洗脸时顺手把泡沫拍 1 张自然光近景图，再发语音或打字说 1 句洗完紧不紧绷、好不好冲洗。'
  );
  const [rewardTokens, setRewardTokens] = useState(35);
  const [requireImage, setRequireImage] = useState(true);
  const [minImages, setMinImages] = useState(1);
  const [requireTextOrVoice, setRequireTextOrVoice] = useState(true);
  const [minChars, setMinChars] = useState(8);
  const [reviewMode, setReviewMode] = useState<'ai_auto' | 'manual'>('manual');
  const [criteriaPrompt, setCriteriaPrompt] = useState(
    '人工核验需上传至少 1 张自然光实拍图（排除二维码/截图），且语音原声或文字描述洗后真实肤感后通过。'
  );
  const [mustContainAnyText, setMustContainAnyText] = useState('');
  const [prioritizeFirst, setPrioritizeFirst] = useState(true);
  const [aiDrafting, setAiDrafting] = useState(false);
  const [dispatching, setDispatching] = useState(false);

  // 2) Gate 2: Clean 2-Pool Manual Approval Center (Pending Review Default | Reviewed Archive)
  const [reviewPool, setReviewPool] = useState<'pending_review' | 'reviewed'>('pending_review');
  const [reviewedSubFilter, setReviewedSubFilter] = useState<'all' | 'approved' | 'rejected'>('all');
  const [reviewCreatorFilter, setReviewCreatorFilter] = useState<string>('all');
  const [rejectTips, setRejectTips] = useState<Record<string, string>>({});
  const [reviewAudioUrls, setReviewAudioUrls] = useState<Record<string, string>>({});
  const [overrideOpenMap, setOverrideOpenMap] = useState<Record<string, boolean>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  const [recordingTaskId, setRecordingTaskId] = useState<string | null>(null);
  const [interimSpeechText, setInterimSpeechText] = useState('');
  const [uploadingVoiceTaskId, setUploadingVoiceTaskId] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechCapturedRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // 3) Gate 3: Draft Confirm + Image 1-4 Ordering + Publish Verification & Review Note
  const [xhsCreatorId, setXhsCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [editingPostId, setEditingPostId] = useState<string>('');
  const [xhsPostMode, setXhsPostMode] = useState<'ready_post' | 'guided_write'>('ready_post');
  const [xhsNotice, setXhsNotice] = useState('今天为你准备好的小红书笔记');
  const [xhsTitle, setXhsTitle] = useState('');
  const [xhsCoverHeadline, setXhsCoverHeadline] = useState('');
  const [xhsWritingGuide, setXhsWritingGuide] = useState('');
  const [xhsBody, setXhsBody] = useState('');
  const [xhsTagsText, setXhsTagsText] = useState('#精简护肤 #真实实测 #日常记录');
  const [orderedImageUrls, setOrderedImageUrls] = useState<string[]>([]);
  const [rerenderCover, setRerenderCover] = useState(false);
  const [uploadingSlide, setUploadingSlide] = useState(false);
  const [generatingXhs, setGeneratingXhs] = useState(false);
  const [savingXhs, setSavingXhs] = useState(false);
  const [xhsStatusFilter, setXhsStatusFilter] = useState<
    'today_pending' | 'today_all' | 'all' | 'pending_confirm' | 'ready' | 'claimed' | 'monitored_published'
  >('today_pending');
  const [verifyNotes, setVerifyNotes] = useState<Record<string, string>>({});
  const [previewSlideIndex, setPreviewSlideIndex] = useState(0);
  const [activeReviewTaskId, setActiveReviewTaskId] = useState<string>('');
  const [reviewPreviewSource, setReviewPreviewSource] = useState<'post' | 'task'>('task');

  const creatorMap = useMemo(() => {
    const map: Record<string, CreatorProfile> = {};
    creators.forEach((c) => {
      map[c.id] = c;
    });
    return map;
  }, [creators]);

  const activeCreatorId = selectedCreatorId || humanCreators[0]?.id || '';
  const activeXhsCreatorId = xhsCreatorId || humanCreators[0]?.id || '';

  // Auto-load the active creator's latest post into the Tab 2 editor & 1:1 preview when entering Tab 2
  useEffect(() => {
    if (subTab !== 'xhs') return;
    if (editingPostId || xhsTitle.trim()) return;
    const targetCid = activeXhsCreatorId || humanCreators[0]?.id || '';
    if (!targetCid) return;
    const found =
      xhsPosts.find((p) => p.creatorId === targetCid && p.dateStr === todayStr) ||
      xhsPosts.find((p) => p.creatorId === targetCid) ||
      xhsPosts[0];
    if (found) {
      setEditingPostId(found.id);
      setXhsCreatorId(found.creatorId);
      setXhsPostMode(found.postMode === 'guided_write' ? 'guided_write' : 'ready_post');
      setXhsNotice(found.headlineNotice || '今天为你准备好的小红书笔记');
      setXhsTitle(found.title || '');
      setXhsCoverHeadline(found.coverHeadline || '');
      setXhsBody(found.body || '');
      setXhsWritingGuide(found.writingGuide || '');
      setXhsTagsText((found.tags || []).join(' '));
      setOrderedImageUrls(Array.isArray(found.imageUrls) ? [...found.imageUrls] : []);
      setPreviewSlideIndex(0);
      setRerenderCover(false);
    }
  }, [subTab, editingPostId, xhsTitle, activeXhsCreatorId, humanCreators, xhsPosts, todayStr]);

  const pendingManualCount = useMemo(
    () => microTasks.filter((t) => t.status === 'reviewing').length,
    [microTasks]
  );
  const reviewedTasksAll = useMemo(
    () => microTasks.filter((t) => t.status === 'approved' || t.status === 'rejected'),
    [microTasks]
  );
  const approvedCount = useMemo(
    () => reviewedTasksAll.filter((t) => t.status === 'approved').length,
    [reviewedTasksAll]
  );
  const rejectedCount = useMemo(
    () => reviewedTasksAll.filter((t) => t.status === 'rejected').length,
    [reviewedTasksAll]
  );
  const pendingConfirmCount = xhsPosts.filter((p) => p.publishStatus === 'pending_confirm').length;
  const todayPendingConfirmCount = xhsPosts.filter(
    (p) => p.dateStr === todayStr && p.publishStatus === 'pending_confirm'
  ).length;
  const todayAllPostsCount = xhsPosts.filter((p) => p.dateStr === todayStr).length;

  const xhsTitleCharCount = useMemo(() => [...xhsTitle.trim()].length, [xhsTitle]);
  const isXhsTitleTooLong = xhsTitleCharCount > 20;

  const detectedXhsRiskWords = useMemo(() => {
    const combined = `${xhsTitle}\n${xhsPostMode === 'guided_write' ? xhsWritingGuide : xhsBody}`;
    if (!combined.trim()) return [];
    const lower = combined.toLowerCase();
    return XHS_RISK_WORDS.filter((w) => lower.includes(w.toLowerCase()));
  }, [xhsTitle, xhsBody, xhsWritingGuide, xhsPostMode]);

  const dispatchCreatorQueue = useMemo(() => {
    return microTasks
      .filter((t) => t.creatorId === activeCreatorId && t.dateStr === dispatchDateStr)
      .sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0))
      .slice(0, 12);
  }, [microTasks, activeCreatorId, dispatchDateStr]);

  const visibleReviewTasks = useMemo(() => {
    const byCreator =
      reviewCreatorFilter === 'all'
        ? microTasks
        : microTasks.filter((t) => t.creatorId === reviewCreatorFilter);
    if (reviewPool === 'pending_review') {
      // FIFO ordering (先交先审): oldest submissions stay at top; newly arriving submissions append at bottom
      return byCreator
        .filter((t) => t.status === 'reviewing')
        .sort((a, b) => {
          const timeA = String(a.submission?.submittedAt || a.createdAt || '');
          const timeB = String(b.submission?.submittedAt || b.createdAt || '');
          return timeA.localeCompare(timeB);
        });
    }
    const sortedReviewed = [...byCreator].sort((a, b) => {
      const timeB = String(b.reviewResult?.reviewedAt || b.submission?.submittedAt || b.createdAt);
      const timeA = String(a.reviewResult?.reviewedAt || a.submission?.submittedAt || a.createdAt);
      return timeB.localeCompare(timeA);
    });
    if (reviewedSubFilter === 'approved') return sortedReviewed.filter((t) => t.status === 'approved');
    if (reviewedSubFilter === 'rejected') return sortedReviewed.filter((t) => t.status === 'rejected');
    return sortedReviewed.filter((t) => t.status === 'approved' || t.status === 'rejected');
  }, [microTasks, reviewPool, reviewedSubFilter, reviewCreatorFilter]);

  // Focus lock: never let 5s background polling jump the reviewer away from their active task
  useEffect(() => {
    if (visibleReviewTasks.length === 0) {
      if (activeReviewTaskId) setActiveReviewTaskId('');
      return;
    }
    if (!activeReviewTaskId || !visibleReviewTasks.some((t) => t.id === activeReviewTaskId)) {
      setActiveReviewTaskId(visibleReviewTasks[0].id);
    }
  }, [visibleReviewTasks, activeReviewTaskId]);

  const approvedAssetsForXhsCreator = useMemo(() => {
    const urls: string[] = [];
    for (const mt of microTasks) {
      if (mt.creatorId === activeXhsCreatorId && mt.status === 'approved') {
        for (const u of mt.submission?.imageUrls || []) {
          if (u && !urls.includes(u)) urls.push(u);
        }
      }
    }
    const postForCreator = xhsPosts.find((p) => p.creatorId === activeXhsCreatorId);
    for (const u of postForCreator?.candidateAssets || []) {
      if (u && !urls.includes(u)) urls.push(u);
    }
    return urls;
  }, [microTasks, xhsPosts, activeXhsCreatorId]);

  const filteredXhsPosts = useMemo(() => {
    if (xhsStatusFilter === 'today_pending') {
      return xhsPosts.filter(
        (p) => p.dateStr === todayStr && p.publishStatus === 'pending_confirm'
      );
    }
    if (xhsStatusFilter === 'today_all') {
      return xhsPosts.filter((p) => p.dateStr === todayStr);
    }
    if (xhsStatusFilter === 'all') return xhsPosts;
    return xhsPosts.filter((p) => p.publishStatus === xhsStatusFilter);
  }, [xhsPosts, xhsStatusFilter, todayStr]);

  // Daily Follow-Up Board rows (single-screen overview of all human bloggers today)
  const dailyFollowUpRows = useMemo(() => {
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

  const activeReviewTask = useMemo(() => {
    if (visibleReviewTasks.length === 0) return null;
    const found = visibleReviewTasks.find((t) => t.id === activeReviewTaskId);
    return found || visibleReviewTasks[0];
  }, [visibleReviewTasks, activeReviewTaskId]);

  const activeReviewCreator = activeReviewTask ? creatorMap[activeReviewTask.creatorId] : undefined;

  const activeReviewMatchedPost = useMemo(() => {
    if (!activeReviewTask) return null;
    return (
      xhsPosts.find(
        (p) => p.creatorId === activeReviewTask.creatorId && p.dateStr === activeReviewTask.dateStr
      ) ||
      xhsPosts.find((p) => p.creatorId === activeReviewTask.creatorId) ||
      null
    );
  }, [activeReviewTask, xhsPosts]);

  // ---------- Handlers: 0. Beta Creators & Operator Accounts ----------
  const resetCreatorForm = () => {
    setEditingCreatorId('');
    setCName('');
    setCHandle('');
    setCXhsId('');
    setCContact('');
    setCWecomUserId('');
    setCLoginAccount('');
    setCLoginPassword('123456');
    setCNiche('油痘肌精简护肤 / 成分避坑');
    setCPersona('说话直接接地气、不端着、敢说小缺点、自然光原相机实拍');
    setCOrgId(organizations[0]?.id || '');
    setCDefaultReviewMode('manual');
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
    setCLoginPassword(c.loginPassword || '123456');
    setCNiche(c.niche || c.roleTitle.split('·')[0].trim());
    setCPersona(c.personaNotes || '');
    setCOrgId(c.orgId || '');
    setCDefaultReviewMode(c.defaultReviewMode === 'ai_auto' ? 'ai_auto' : 'manual');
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
          orgId: cOrgId || undefined,
          defaultReviewMode: 'manual',
          autoReleaseXhsPost: cAutoRelease,
        });
        onCreatorsChange(res.creators);
        onMicroTasksChange(res.microTasks);
        onXhsPostsChange(res.xhsPosts);
        onNotify(
          `已建档博主「${res.creator.name}」：登录账号 ${res.creator.loginAccount} / 密码 ${res.creator.loginPassword || '123456'}`
        );
        resetCreatorForm();
      }
    } catch (err: any) {
      onNotify(err?.message || '保存博主档案失败');
    } finally {
      setSavingCreator(false);
    }
  };

  const handleCopyBindInvite = (c: CreatorProfile) => {
    const text = `你好 ${c.name}，请用微信打开「ShowMe」小程序登录：\n账号：${c.loginAccount || '-'}\n密码：${c.loginPassword || '123456'}\n（备用 6 位绑定码：${c.bindPin || '-'}）\n首次登录后自动记住微信，后续打开免密进入今日任务。`;
    navigator.clipboard?.writeText(text).catch(() => {});
    onNotify(`已复制「${c.name}」的登录账号与密码话术`);
  };

  const handleCreateOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!opUsername.trim() || !opPassword.trim()) {
      onNotify('请填写运营登录账号和初始密码（至少 6 位）');
      return;
    }
    setSavingOp(true);
    try {
      const res = await api.adminCreateUser({
        username: opUsername.trim(),
        displayName: opDisplayName.trim() || opUsername.trim(),
        password: opPassword.trim(),
        role: 'operator',
      });
      onAdminUsersChange?.(res.adminUsers);
      setOpUsername('');
      setOpDisplayName('');
      setOpPassword('');
      onNotify(`已新增运营审核员账号「${res.adminUser.displayName} (${res.adminUser.username})」`);
    } catch (err: any) {
      onNotify(err?.message || '新增运营账号失败');
    } finally {
      setSavingOp(false);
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
      onNotify(`已重置账号「${username}」的登录密码`);
    } catch (err: any) {
      onNotify(err?.message || '修改密码失败');
    } finally {
      setUpdatingOpId(null);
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

  // ---------- Handlers: 1. Dispatch Gate ----------
  const handleAiDraft = async () => {
    setAiDrafting(true);
    try {
      const res = await api.adminAiDraftMicroTask({
        creatorId: targetScope === 'creator' ? activeCreatorId : undefined,
        orgId: targetScope === 'org' ? selectedOrgId : undefined,
        topicHint,
        dateStr: dispatchDateStr,
      });
      const d = res.draft;
      setEditingTaskId('');
      setTitle(d.title);
      setInstruction(d.instruction);
      setRewardTokens(d.rewardTokens);
      setRequireImage(d.requirements.requireImage);
      setMinImages(d.requirements.minImages);
      setRequireTextOrVoice(d.requirements.requireTextOrVoice);
      setMinChars(d.requirements.minChars);
      setReviewMode(d.reviewRule.mode);
      setCriteriaPrompt(d.reviewRule.criteriaPrompt);
      const ctx = d.contextUsed;
      setAiContextHint(
        ctx
          ? `已自动注入：赛道「${ctx.niche || '默认'}」${ctx.personaNotes ? ` · 人设「${ctx.personaNotes.slice(0, 18)}」` : ''}${ctx.lastReviewNote ? ` · 昨日复盘「${ctx.lastReviewNote}」` : ''}`
          : ''
      );
      onNotify('AI 已结合博主赛道、人设与复盘备注生成任务草稿，可直接修改或下发');
    } catch (err: any) {
      onNotify(err?.message || 'AI 拟定失败');
    } finally {
      setAiDrafting(false);
    }
  };

  const loadTaskForEdit = (mt: MicroTask) => {
    setEditingTaskId(mt.id);
    setTargetScope('creator');
    setSelectedCreatorId(mt.creatorId);
    setTitle(mt.title);
    setInstruction(mt.instruction);
    setRewardTokens(mt.rewardTokens);
    setRequireImage(Boolean(mt.requirements?.requireImage));
    setMinImages(Number(mt.requirements?.minImages || 1));
    setRequireTextOrVoice(Boolean(mt.requirements?.requireTextOrVoice));
    setMinChars(Number(mt.requirements?.minChars || 8));
    setReviewMode(mt.reviewRule?.mode === 'ai_auto' ? 'ai_auto' : 'manual');
    setCriteriaPrompt(mt.reviewRule?.criteriaPrompt || '');
    setMustContainAnyText((mt.reviewRule?.mustContainAny || []).join(','));
    setPrioritizeFirst(false);
  };

  const handleDispatchMicroTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !instruction.trim()) return;
    setDispatching(true);
    try {
      if (editingTaskId) {
        const res = await api.adminUpdateMicroTask(editingTaskId, {
          title: title.trim(),
          instruction: instruction.trim(),
          rewardTokens,
          prioritizeFirst,
          requirements: {
            requireImage,
            minImages: requireImage ? Math.max(1, minImages) : 0,
            maxImages: 3,
            requireTextOrVoice,
            minChars: requireTextOrVoice ? Math.max(4, minChars) : 0,
          },
          reviewRule: {
            mode: reviewMode,
            criteriaPrompt: criteriaPrompt.trim(),
            mustContainAny: mustContainAnyText
              .split(/[,，、\s]+/)
              .map((s) => s.trim())
              .filter(Boolean),
          },
        });
        onMicroTasksChange(res.microTasks);
        setEditingTaskId('');
        onNotify(`已保存任务 #${res.task.seqNo} 的人工修改（实时生效）`);
      } else {
        const res = await api.adminCreateMicroTask({
          targetScope,
          creatorId: targetScope === 'creator' ? activeCreatorId : undefined,
          orgId: targetScope === 'org' ? selectedOrgId : undefined,
          dateStr: dispatchDateStr,
          title: title.trim(),
          instruction: instruction.trim(),
          rewardTokens,
          prioritizeFirst,
          requirements: {
            requireImage,
            minImages: requireImage ? Math.max(1, minImages) : 0,
            maxImages: 3,
            requireTextOrVoice,
            minChars: requireTextOrVoice ? Math.max(4, minChars) : 0,
          },
          reviewRule: {
            mode: reviewMode,
            criteriaPrompt: criteriaPrompt.trim(),
            mustContainAnyText,
          },
        });
        onMicroTasksChange(res.microTasks);
        onNotify(
          `已排入 ${dispatchDateMode === 'tomorrow' ? '次日' : '今日'} 任务（${res.createdCount} 位博主 · ${reviewMode === 'ai_auto' ? 'AI 秒审' : '人工审'}）`
        );
      }
    } catch (err: any) {
      onNotify(err?.message || '派发/保存失败');
    } finally {
      setDispatching(false);
    }
  };

  const handleQuickTaskAction = async (
    mt: MicroTask,
    action: 'pin' | 'toggle_mode'
  ) => {
    try {
      if (action === 'pin') {
        const res = await api.adminUpdateMicroTask(mt.id, { prioritizeFirst: true });
        onMicroTasksChange(res.microTasks);
        onNotify(`已将「${mt.title.slice(0, 14)}…」置顶为该日第 1 题`);
      } else {
        const nextMode = mt.reviewRule?.mode === 'manual' ? 'ai_auto' : 'manual';
        const res = await api.adminUpdateMicroTask(mt.id, {
          reviewRule: {
            mode: nextMode,
            criteriaPrompt: mt.reviewRule?.criteriaPrompt || '内容真实自然即可通过。',
          },
        });
        onMicroTasksChange(res.microTasks);
        onNotify(`任务 #${mt.seqNo} 已切为${nextMode === 'manual' ? '人工审' : 'AI 自动审'}`);
      }
    } catch (err: any) {
      onNotify(err?.message || '操作失败');
    }
  };

  // ---------- Handlers: 2. Review Gate ----------
  const stopVoiceFeedback = () => {
    try {
      recognitionRef.current?.stop?.();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    setRecordingTaskId(null);
    setInterimSpeechText('');
  };

  const startVoiceFeedback = async (taskId: string) => {
    if (recordingTaskId === taskId) {
      stopVoiceFeedback();
      return;
    }
    if (recordingTaskId) {
      stopVoiceFeedback();
    }

    speechCapturedRef.current = false;
    setInterimSpeechText('');
    let startedAny = false;

    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'zh-CN';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (event: any) => {
          let finalChunk = '';
          let interimChunk = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const piece = String(event.results[i]?.[0]?.transcript || '');
            if (event.results[i].isFinal) {
              finalChunk += piece;
            } else {
              interimChunk += piece;
            }
          }
          if (finalChunk.trim()) {
            speechCapturedRef.current = true;
            const cleanedChunk = cleanChineseSpeech(finalChunk);
            setRejectTips((prev) => {
              const oldText = cleanChineseSpeech(prev[taskId] || '');
              const merged = cleanChineseSpeech(oldText ? `${oldText}${cleanedChunk}` : cleanedChunk);
              return { ...prev, [taskId]: merged };
            });
          }
          setInterimSpeechText(cleanChineseSpeech(interimChunk));
        };
        rec.onerror = (ev: any) => {
          if (ev?.error === 'not-allowed') {
            onNotify('未获取浏览器麦克风权限，请在地址栏允许麦克风或直接打字输入审核意见');
          }
        };
        rec.start();
        recognitionRef.current = rec;
        startedAny = true;
      } catch {
        // fallback to MediaRecorder
      }
    }

    if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const mimeCandidates = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
          'audio/ogg',
        ];
        const chosenMime =
          mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
        const recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime })
          : new MediaRecorder(stream);
        audioChunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            audioChunksRef.current.push(e.data);
          }
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
          mediaRecorderRef.current = null;
          const chunks = audioChunksRef.current;
          audioChunksRef.current = [];
          if (!chunks.length) return;
          const mime = recorder.mimeType || chosenMime || 'audio/webm';
          const ext = mime.includes('mp4')
            ? '.m4a'
            : mime.includes('ogg')
              ? '.ogg'
              : '.webm';
          const blob = new Blob(chunks, { type: mime });
          setUploadingVoiceTaskId(taskId);
          try {
            const base64Data = await blobToBase64(blob);
            const up = await api.adminUploadAudio({
              base64Data,
              filename: `review-${taskId}${ext}`,
              mimeType: mime.split(';')[0],
            });
            setReviewAudioUrls((prev) => ({ ...prev, [taskId]: up.url }));
            if (up.transcript && !speechCapturedRef.current) {
              const cleaned = cleanChineseSpeech(up.transcript);
              setRejectTips((prev) => {
                const oldText = cleanChineseSpeech(prev[taskId] || '');
                const merged = cleanChineseSpeech(oldText ? `${oldText}${cleaned}` : cleaned);
                return { ...prev, [taskId]: merged };
              });
              onNotify('审核语音已保存并自动转为文字');
            } else if (speechCapturedRef.current) {
              onNotify('语音已自动转成文字并留存审核原声（将沉淀至 AI 学习样本）');
            } else if (!up.asrConfigured) {
              onNotify('已保存审核录音原声；如需自动转写建议使用 Chrome/Edge 或配置 Whisper Key');
            }
          } catch (err: any) {
            onNotify(err?.message || '上传审核录音失败');
          } finally {
            setUploadingVoiceTaskId((prev) => (prev === taskId ? null : prev));
          }
        };
        recorder.start();
        mediaRecorderRef.current = recorder;
        startedAny = true;
      } catch {
        if (!startedAny) {
          onNotify('无法打开麦克风，请检查浏览器麦克风权限或直接输入文字审核意见');
          return;
        }
      }
    }

    if (!startedAny) {
      onNotify('当前浏览器不支持语音录入，请直接输入文字审核意见');
      return;
    }
    setRecordingTaskId(taskId);
    onNotify('正在聆听你的审核意见，说完点「停止录音」即可自动转文字');
  };

  const handleAdminReview = async (taskId: string, decision: 'approve' | 'reject') => {
    if (recordingTaskId === taskId) {
      stopVoiceFeedback();
    }
    const feedbackText = cleanChineseSpeech(rejectTips[taskId] || '');
    const feedbackAudioUrl = reviewAudioUrls[taskId] || undefined;
    if (decision === 'reject' && !feedbackText) {
      onNotify('打回时请先输入或语音说出「未通过的理由」');
      return;
    }
    setReviewingId(taskId);
    try {
      const res = await api.adminReviewMicroTask(taskId, {
        decision,
        publicFeedback: feedbackText || undefined,
        feedbackAudioUrl,
      });
      onMicroTasksChange(res.microTasks);
      onCreatorsChange(res.creators);
      onXhsPostsChange(res.xhsPosts);
      if (typeof res.reviewLearningSampleCount === 'number') {
        onLearningSampleCountChange?.(res.reviewLearningSampleCount);
      }
      setRejectTips((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
      setReviewAudioUrls((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
      setOverrideOpenMap((prev) => ({ ...prev, [taskId]: false }));
      if (decision === 'approve') {
        const approvedCreator = creatorMap[res.task.creatorId];
        const matchedPost = (res.xhsPosts || []).find(
          (p) => p.creatorId === res.task.creatorId && p.dateStr === res.task.dateStr
        );
        if (!matchedPost || matchedPost.publishStatus === 'pending_confirm') {
          setRecentApprovedBanner({
            creatorId: res.task.creatorId,
            creatorName: approvedCreator?.name || res.task.creatorId,
            dateStr: res.task.dateStr,
            postId: matchedPost?.id,
          });
        }
        onNotify('已审核通过：积分已发放，任务已移入「已审核」池');
      } else {
        const wcNote = res.wecomNotify?.note ? `（${res.wecomNotify.note}）` : '';
        onNotify(`审核未通过：已打回重做并移入「已审核」池${wcNote}`);
      }
    } catch (err: any) {
      onNotify(err?.message || '审核操作失败');
    } finally {
      setReviewingId(null);
    }
  };

  const handleNudgeCreatorWecom = async (creator: CreatorProfile, reason?: string) => {
    setNudgingCreatorId(creator.id);
    try {
      const res = await api.adminNudgeCreatorWecom(creator.id, reason);
      onNotify(res.wecomNotify?.note || `已向「${creator.name}」发送企微提醒`);
    } catch (err: any) {
      onNotify(err?.message || '发送企微催交稿失败');
    } finally {
      setNudgingCreatorId(null);
    }
  };

  // ---------- Handlers: 3. Draft Gate & Publish Verification ----------
  const loadPostIntoEditor = (post: DailyXhsPost) => {
    setEditingPostId(post.id);
    setXhsCreatorId(post.creatorId);
    setXhsPostMode(post.postMode === 'guided_write' ? 'guided_write' : 'ready_post');
    setXhsNotice(post.headlineNotice || '今天为你准备好的小红书笔记');
    setXhsTitle(post.title || '');
    setXhsCoverHeadline(post.coverHeadline || '');
    setXhsBody(post.body || '');
    setXhsWritingGuide(post.writingGuide || '');
    setXhsTagsText((post.tags || []).join(' '));
    setOrderedImageUrls(Array.isArray(post.imageUrls) ? [...post.imageUrls] : []);
    setPreviewSlideIndex(0);
    setRerenderCover(false);
  };

  const handleAiGenerateXhsDraft = async () => {
    if (!activeXhsCreatorId) return;
    setGeneratingXhs(true);
    try {
      const res = await api.adminAiGenerateXhsPost({
        creatorId: activeXhsCreatorId,
        dateStr: todayStr,
      });
      onXhsPostsChange(res.xhsPosts);
      loadPostIntoEditor(res.post);
      onNotify(
        `AI 已基于「${creatorMap[activeXhsCreatorId]?.name || '博主'}」过审素材生成待确认草稿，请改稿/调图后确认下发`
      );
    } catch (err: any) {
      onNotify(err?.message || 'AI 生成草稿失败');
    } finally {
      setGeneratingXhs(false);
    }
  };

  const handleUploadLocalSlides = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploadingSlide(true);
    try {
      const newUrls: string[] = [];
      for (const f of files.slice(0, 6)) {
        const b64 = await fileToBase64(f);
        const up = await api.adminUploadImage({ base64Data: b64, filename: f.name });
        newUrls.push(up.url);
      }
      setOrderedImageUrls((prev) => [...prev, ...newUrls].slice(0, 6));
      onNotify(`已上传 ${newUrls.length} 张配图并自动转标准 JPG（可在下方调整图 1–4 顺序）`);
    } catch (err: any) {
      onNotify(err?.message || '上传本地图片失败');
    } finally {
      setUploadingSlide(false);
      e.target.value = '';
    }
  };

  const handleToggleApprovedAsset = (url: string) => {
    setOrderedImageUrls((prev) =>
      prev.includes(url) ? prev.filter((x) => x !== url) : [...prev, url].slice(0, 6)
    );
  };

  const moveImage = (idx: number, dir: -1 | 1 | 'first' | 'remove') => {
    setOrderedImageUrls((prev) => {
      const arr = [...prev];
      if (dir === 'remove') {
        arr.splice(idx, 1);
        return arr;
      }
      if (dir === 'first') {
        if (idx <= 0 || idx >= arr.length) return arr;
        const [item] = arr.splice(idx, 1);
        return [item, ...arr];
      }
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= arr.length) return arr;
      const tmp = arr[idx];
      arr[idx] = arr[nextIdx];
      arr[nextIdx] = tmp;
      return arr;
    });
  };

  const handleSaveXhsPost = async (targetStatus: 'pending_confirm' | 'ready') => {
    if (!activeXhsCreatorId || !xhsTitle.trim()) {
      onNotify('请先填写笔记标题');
      return;
    }
    if (targetStatus === 'ready' && [...xhsTitle.trim()].length > 20) {
      onNotify(`小红书标题上限 20 字（当前 ${[...xhsTitle.trim()].length} 字），请精简后再确认下发`);
      return;
    }
    if (xhsPostMode === 'ready_post' && !xhsBody.trim()) {
      onNotify('请先填写笔记正文');
      return;
    }
    setSavingXhs(true);
    try {
      const res = await api.adminUpsertXhsPost({
        id: editingPostId || undefined,
        creatorId: activeXhsCreatorId,
        dateStr: todayStr,
        postMode: xhsPostMode,
        writingGuide: xhsPostMode === 'guided_write' ? xhsWritingGuide.trim() : '',
        headlineNotice: xhsNotice.trim() || '今天为你准备好的小红书笔记',
        title: xhsTitle.trim(),
        coverHeadline: rerenderCover && xhsCoverHeadline.trim() ? xhsCoverHeadline.trim() : undefined,
        body: xhsPostMode === 'guided_write' ? xhsWritingGuide.trim() : xhsBody.trim(),
        tagsText: xhsTagsText,
        imageUrls: orderedImageUrls,
        rerenderCover,
        publishStatus: targetStatus,
      });
      onXhsPostsChange(res.xhsPosts);
      loadPostIntoEditor(res.post);
      if (targetStatus === 'ready') {
        const wcNote = res.wecomNotify?.note ? `（${res.wecomNotify.note}）` : '';
        onNotify(
          `已确认下发至「${creatorMap[activeXhsCreatorId]?.name || '博主'}」小程序「今日笔记」${wcNote}`
        );
      } else {
        onNotify('已保存为后台待确认草稿（对博主端保持隐藏）');
      }
    } catch (err: any) {
      onNotify(err?.message || '保存/下发失败');
    } finally {
      setSavingXhs(false);
    }
  };

  const handleConfirmQuickPush = async (post: DailyXhsPost) => {
    if ([...String(post.title || '').trim()].length > 20) {
      loadPostIntoEditor(post);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      onNotify(
        `该篇标题共 ${[...post.title.trim()].length} 字，超出小红书 20 字上限，已载入上方编辑器请精简后下发`
      );
      return;
    }
    try {
      const res = await api.adminUpdateXhsPost(post.id, { publishStatus: 'ready' });
      onXhsPostsChange(res.xhsPosts);
      const wcNote = res.wecomNotify?.note ? `（${res.wecomNotify.note}）` : '';
      onNotify(`已确认下发《${post.title.slice(0, 16)}》至博主小程序${wcNote}`);
    } catch (err: any) {
      onNotify(err?.message || '下发失败');
    }
  };

  const handleVerifyPublishedWithNote = async (post: DailyXhsPost) => {
    const note = (verifyNotes[post.id] || '').trim();
    try {
      const res = await api.adminUpdateXhsPost(post.id, {
        publishStatus: 'monitored_published',
        reviewNote: note || undefined,
      });
      onXhsPostsChange(res.xhsPosts);
      if (res.creators) onCreatorsChange(res.creators);
      setVerifyNotes((prev) => ({ ...prev, [post.id]: '' }));
      onNotify(
        note
          ? `已核销发布并沉淀复盘备注（明天 AI 派单将自动引用）`
          : `已标记「${creatorMap[post.creatorId]?.name || '博主'}」该篇小红书已发布`
      );
    } catch (err: any) {
      onNotify(err?.message || '核销失败');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top 4-Gate Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setSubTab('review')}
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
            onClick={() => setSubTab('xhs')}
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
            onClick={() => setSubTab('followup')}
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
            onClick={() => setSubTab('dispatch')}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer transition-colors ${
              subTab === 'dispatch'
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            4. 任务派发管理
          </button>
          <button
            onClick={() => setSubTab('creators')}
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

      {/* Panel 0: Blogger & Operator Account Management */}
      {subTab === 'creators' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleSaveCreator} className="lg:col-span-5 ts-card p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
              <h2 className="text-[16px] font-semibold text-[#111315] inline-flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-[#E62E2D]" />
                {editingCreatorId ? '编辑博主档案与登录密码' : '新增博主并分配小程序账号'}
              </h2>
              {editingCreatorId && (
                <button
                  type="button"
                  onClick={resetCreatorForm}
                  className="text-[12px] text-[#616773] hover:text-[#111315] cursor-pointer"
                >
                  取消编辑
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">博主姓名 / 称呼 *</label>
                <input
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  placeholder="如：林小满"
                  className="ts-input w-full px-3 py-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">小红书昵称</label>
                <input
                  value={cHandle}
                  onChange={(e) => setCHandle(e.target.value)}
                  placeholder="如：小满的护肤日历"
                  className="ts-input w-full px-3 py-2 text-[13px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-[#FFF8F6] border border-[#FDE2DC]">
              <div>
                <label className="block text-[12px] font-medium text-[#111315] mb-1">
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
                <label className="block text-[12px] font-medium text-[#111315] mb-1">
                  小程序登录密码
                </label>
                <input
                  value={cLoginPassword}
                  onChange={(e) => setCLoginPassword(e.target.value)}
                  placeholder="默认 123456"
                  className="ts-input w-full px-3 py-2 text-[13px] bg-white font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">小红书号（用于发帖核销）</label>
                <input
                  value={cXhsId}
                  onChange={(e) => setCXhsId(e.target.value)}
                  placeholder="如：26298171083"
                  className="ts-input w-full px-3 py-2 text-[13px] font-num"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">微信 / 手机号</label>
                <input
                  value={cContact}
                  onChange={(e) => setCContact(e.target.value)}
                  placeholder="用于联系与结算"
                  className="ts-input w-full px-3 py-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[#111315] font-medium mb-1">
                  企微成员账号 (UserID)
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
                <label className="block text-[12px] text-[#616773] mb-1">主攻赛道 *</label>
                <input
                  required
                  value={cNiche}
                  onChange={(e) => setCNiche(e.target.value)}
                  placeholder="如：油痘肌护肤 / 职场通勤穿搭"
                  className="ts-input w-full px-3 py-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">归属机构</label>
                <select
                  value={cOrgId}
                  onChange={(e) => setCOrgId(e.target.value)}
                  className="ts-input w-full px-3 py-2 text-[13px]"
                >
                  <option value="">独立内测博主</option>
                  {organizations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orgName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[12px] text-[#616773] mb-1">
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

            <div className="ts-surface p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <span className="font-medium text-[#111315]">默认审单闸门</span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCDefaultReviewMode('ai_auto')}
                    className={`px-2.5 py-1 rounded text-[12px] cursor-pointer ${
                      cDefaultReviewMode === 'ai_auto'
                        ? 'bg-[#111315] text-white'
                        : 'bg-white text-[#616773] border border-[var(--line)]'
                    }`}
                  >
                    AI 自动审
                  </button>
                  <button
                    type="button"
                    onClick={() => setCDefaultReviewMode('manual')}
                    className={`px-2.5 py-1 rounded text-[12px] cursor-pointer ${
                      cDefaultReviewMode === 'manual'
                        ? 'bg-[#E62E2D] text-white'
                        : 'bg-white text-[#616773] border border-[var(--line)]'
                    }`}
                  >
                    人工把关
                  </button>
                </div>
              </div>
              <label className="flex items-center gap-2 text-[12px] text-[#616773] cursor-pointer">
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
            <div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
              <h3 className="text-[15px] font-semibold text-[#111315]">
                内测博主名册与微信 1v1 身份隔离（{humanCreators.length} 人）
              </h3>
              <span className="text-[12px] text-[#616773]">
                1 微信 openid ↔ 1 博主档案，防串号独占锁
              </span>
            </div>

            <div className="space-y-3 max-h-[680px] overflow-y-auto pr-1">
              {humanCreators.map((c) => {
                const latestNote = c.opsFeedbackNotes?.[0];
                return (
                  <div key={c.id} className="ts-surface p-4 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[15px] font-semibold text-[#111315]">{c.name}</span>
                          <span className="text-[12px] text-[#616773]">{c.xhsHandle}</span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-white text-[#3A3F47] border border-[var(--line)] font-num">
                            {c.tokenBalance} 积分
                          </span>
                        </div>
                        <div className="text-[12px] text-[#616773] mt-0.5">
                          赛道：{c.niche || c.roleTitle}
                          {c.xhsAccountId ? ` · 小红书号 ${c.xhsAccountId}` : ''}
                          {c.contactInfo ? ` · 联系 ${c.contactInfo}` : ''}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                            c.wecomUserId
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'bg-[#F5F6F8] text-[#616773]'
                          }`}
                        >
                          {c.wecomUserId ? `企微通知：${c.wecomUserId}` : '未绑企微'}
                        </span>
                        <span
                          className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                            c.mpBound
                              ? 'bg-[#ECFDF3] text-[#15803D]'
                              : 'bg-[#FFFBEB] text-[#B45309]'
                          }`}
                        >
                          {c.mpBound ? `已绑微信 (${c.mpOpenIdMasked})` : '待扫码绑定'}
                        </span>
                      </div>
                    </div>

                    {c.personaNotes && (
                      <div className="text-[12px] text-[#3A3F47] bg-white px-3 py-1.5 rounded border border-[var(--line)]">
                        人设备注：{c.personaNotes}
                      </div>
                    )}

                    {latestNote && (
                      <div className="text-[12px] text-[#B45309] bg-[#FFFBEB] px-3 py-1.5 rounded">
                        最新复盘反哺（{latestNote.dateStr}）：{latestNote.note}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12px] px-2.5 py-1 rounded bg-[#111315] text-white font-mono">
                          账号：{c.loginAccount || '-'} / 密码：{c.loginPassword || '123456'}
                        </span>
                        <span className="text-[11px] px-2 py-1 rounded bg-white border border-[var(--line)] text-[#616773] font-num">
                          备用码：{c.bindPin || '------'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyBindInvite(c)}
                          className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          复制登录话术
                        </button>
                        {c.mpBound && (
                          <button
                            type="button"
                            onClick={() => handleUnbindMp(c)}
                            className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#DC2626] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Unlink className="w-3 h-3" />
                            解绑微信
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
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
                          onClick={() => {
                            setSelectedCreatorId(c.id);
                            setSubTab('dispatch');
                          }}
                          className="ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer"
                        >
                          去派单
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setXhsCreatorId(c.id);
                            const existingPost = xhsPosts.find(
                              (p) => p.creatorId === c.id && p.dateStr === todayStr
                            );
                            if (existingPost) loadPostIntoEditor(existingPost);
                            setSubTab('xhs');
                          }}
                          className="ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer"
                        >
                          看成稿
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          </div>

          {/* Operator Accounts Management */}
          <div className="ts-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
              <h3 className="text-[15px] font-semibold text-[#111315] inline-flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-[#E62E2D]" />
                运营后台审核员账号（{adminUsers.length} 个）
              </h3>
              <span className="text-[12px] text-[#616773]">
                每位运营审核员独立登录，审单记录自动留痕审核人姓名
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={handleCreateOperator}
                className="lg:col-span-5 ts-surface p-4 space-y-3"
              >
                <div className="text-[13px] font-semibold text-[#111315]">新增运营审核员</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-[#616773] mb-1">登录账号 *</label>
                    <input
                      required
                      value={opUsername}
                      onChange={(e) => setOpUsername(e.target.value)}
                      placeholder="如：ops_li"
                      className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#616773] mb-1">审核员称呼</label>
                    <input
                      value={opDisplayName}
                      onChange={(e) => setOpDisplayName(e.target.value)}
                      placeholder="如：李运营"
                      className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[#616773] mb-1">初始密码（至少 6 位） *</label>
                  <input
                    required
                    type="password"
                    value={opPassword}
                    onChange={(e) => setOpPassword(e.target.value)}
                    placeholder="请设置登录密码"
                    className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingOp}
                  className="ts-btn-primary w-full py-2 text-[13px] cursor-pointer"
                >
                  {savingOp ? '创建中...' : '创建运营审核员账号'}
                </button>
              </form>

              <div className="lg:col-span-7 space-y-2.5">
                {adminUsers.map((u) => (
                  <div
                    key={u.id}
                    className="ts-surface p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold text-[#111315]">
                          {u.displayName}
                        </span>
                        <span className="text-[12px] font-mono text-[#616773]">@{u.username}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-white border border-[var(--line)] text-[#4B5563]">
                          {u.role === 'super_admin' ? '主管理员' : '运营审核员'}
                        </span>
                        {currentAdmin?.id === u.id && (
                          <span className="text-[11px] px-2 py-0.5 rounded bg-[#ECFDF3] text-[#15803D]">
                            当前登录
                          </span>
                        )}
                      </div>
                      {u.createdAt && (
                        <div className="text-[11px] text-[#9CA3AF] mt-0.5 font-num">
                          创建于 {u.createdAt}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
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
                        {updatingOpId === u.id ? '更新中...' : '改密码'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Panel 1: Gate 1 — Dispatch Micro-Task (Today / Tomorrow + Inline Edit) */}
      {subTab === 'dispatch' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleDispatchMicroTask} className="lg:col-span-7 ts-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
              <div className="flex items-center gap-2">
                <h2 className="text-[16px] font-semibold text-[#111315]">
                  {editingTaskId ? '行内修改已有任务' : '派单闸门（AI 拟定 + 人工指定）'}
                </h2>
                <div className="flex gap-1 bg-[#F5F6F8] p-0.5 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setDispatchDateMode('today');
                      setEditingTaskId('');
                    }}
                    className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${
                      dispatchDateMode === 'today' ? 'bg-[#111315] text-white' : 'text-[#616773]'
                    }`}
                  >
                    今日 ({todayStr.slice(5)})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDispatchDateMode('tomorrow');
                      setEditingTaskId('');
                    }}
                    className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${
                      dispatchDateMode === 'tomorrow'
                        ? 'bg-[#E62E2D] text-white'
                        : 'text-[#616773]'
                    }`}
                  >
                    次日 ({tomorrowStr.slice(5)})
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {editingTaskId && (
                  <button
                    type="button"
                    onClick={() => setEditingTaskId('')}
                    className="text-[12px] text-[#616773] hover:text-[#111315] cursor-pointer"
                  >
                    取消编辑
                  </button>
                )}
                <button
                  type="button"
                  disabled={aiDrafting}
                  onClick={handleAiDraft}
                  className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#E62E2D]" />
                  {aiDrafting ? 'AI 拟定中...' : 'AI 结合人设与复盘拟定'}
                </button>
              </div>
            </div>

            {aiContextHint && (
              <div className="text-[12px] bg-[#FFFBEB] text-[#B45309] px-3 py-2 rounded-lg">
                {aiContextHint}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">派发范围</label>
                <select
                  disabled={Boolean(editingTaskId)}
                  value={targetScope}
                  onChange={(e) => setTargetScope(e.target.value as 'creator' | 'org')}
                  className="ts-input w-full px-3 py-2 text-[13px]"
                >
                  <option value="creator">指定单个博主</option>
                  <option value="org">机构全员批量派发</option>
                </select>
              </div>
              {targetScope === 'creator' ? (
                <div>
                  <label className="block text-[12px] text-[#616773] mb-1">目标博主</label>
                  <select
                    disabled={Boolean(editingTaskId)}
                    value={activeCreatorId}
                    onChange={(e) => setSelectedCreatorId(e.target.value)}
                    className="ts-input w-full px-3 py-2 text-[13px]"
                  >
                    {humanCreators.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}（{c.niche || c.orgName || '独立'}）
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-[12px] text-[#616773] mb-1">目标机构</label>
                  <select
                    value={selectedOrgId}
                    onChange={(e) => setSelectedOrgId(e.target.value)}
                    className="ts-input w-full px-3 py-2 text-[13px]"
                  >
                    {organizations.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.orgName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">AI 灵感方向词</label>
                <input
                  value={topicHint}
                  onChange={(e) => setTopicHint(e.target.value)}
                  className="ts-input w-full px-3 py-2 text-[13px]"
                  placeholder="留空默认读博主赛道"
                />
              </div>
            </div>

            <div>
              <label className="block text-[12px] text-[#616773] mb-1">
                任务标题（博主可见 · 直白具体）
              </label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[14px]"
              />
            </div>

            <div>
              <label className="block text-[12px] text-[#616773] mb-1">
                具体要干什么（博主可见 · 纯动作指引）
              </label>
              <textarea
                required
                rows={3}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>

            <div className="ts-surface p-4 space-y-3">
              <div className="text-[13px] font-semibold text-[#111315]">提交要求、排序与积分奖励</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireImage}
                    onChange={(e) => setRequireImage(e.target.checked)}
                  />
                  <span>需上传照片</span>
                </label>
                <div>
                  <span className="text-[12px] text-[#616773]">最少张数</span>
                  <input
                    type="number"
                    min={0}
                    max={3}
                    disabled={!requireImage}
                    value={minImages}
                    onChange={(e) => setMinImages(Number(e.target.value))}
                    className="ts-input w-full px-2.5 py-1.5 mt-1 font-num"
                  />
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireTextOrVoice}
                    onChange={(e) => setRequireTextOrVoice(e.target.checked)}
                  />
                  <span>需语音/文字</span>
                </label>
                <div>
                  <span className="text-[12px] text-[#616773]">奖励积分</span>
                  <input
                    type="number"
                    min={5}
                    max={500}
                    value={rewardTokens}
                    onChange={(e) => setRewardTokens(Number(e.target.value))}
                    className="ts-input w-full px-2.5 py-1.5 mt-1 font-num"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-[12px] text-[#616773]">
                {requireTextOrVoice && (
                  <span className="inline-flex items-center gap-2">
                    最少字数（纯语音原声免字数）：
                    <input
                      type="number"
                      min={4}
                      max={100}
                      value={minChars}
                      onChange={(e) => setMinChars(Number(e.target.value))}
                      className="ts-input w-20 px-2 py-1 font-num text-[#111315]"
                    />
                  </span>
                )}
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#111315]">
                  <input
                    type="checkbox"
                    checked={prioritizeFirst}
                    onChange={(e) => setPrioritizeFirst(e.target.checked)}
                  />
                  <span>置顶为该日第 1 题（今日必做）</span>
                </label>
              </div>
            </div>

            <div className="ts-surface p-4 space-y-3 border border-[var(--line)]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#111315] inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#E62E2D]" />
                  专属审单模式（仅后台可见，对博主黑盒）
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setReviewMode('ai_auto')}
                    className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${
                      reviewMode === 'ai_auto'
                        ? 'bg-[#111315] text-white'
                        : 'bg-white text-[#616773] border border-[var(--line)]'
                    }`}
                  >
                    AI 按规则秒审
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewMode('manual')}
                    className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${
                      reviewMode === 'manual'
                        ? 'bg-[#E62E2D] text-white'
                        : 'bg-white text-[#616773] border border-[var(--line)]'
                    }`}
                  >
                    运营后台人工审
                  </button>
                </div>
              </div>
              <textarea
                rows={2}
                value={criteriaPrompt}
                onChange={(e) => setCriteriaPrompt(e.target.value)}
                placeholder="填写该任务的专属审核标准"
                className="ts-input w-full px-3 py-2 text-[13px] bg-white"
              />
            </div>

            <button
              type="submit"
              disabled={dispatching}
              className="ts-btn-accent w-full py-2.5 text-[14px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {dispatching
                ? '保存中...'
                : editingTaskId
                  ? '保存任务修改（实时更新博主队列）'
                  : `下发至${dispatchDateMode === 'tomorrow' ? '次日' : '今日'}任务队列`}
            </button>
          </form>

          <div className="lg:col-span-5 ts-card p-6 space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
              <h3 className="text-[15px] font-semibold text-[#111315]">
                {creatorMap[activeCreatorId]?.name || '博主'} · {dispatchDateMode === 'tomorrow' ? '次日' : '今日'}排期前 12 题
              </h3>
              <span className="text-[12px] text-[#616773] font-num">{dispatchDateStr}</span>
            </div>

            {dispatchCreatorQueue.length === 0 ? (
              <div className="ts-surface p-6 text-center text-[13px] text-[#616773]">
                {dispatchDateMode === 'tomorrow'
                  ? '次日尚未自定义任务，可直接点左侧「AI 结合人设与复盘拟定」并下发次日第 1 题'
                  : '暂无任务'}
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
                {dispatchCreatorQueue.map((mt) => (
                  <div
                    key={mt.id}
                    className={`ts-surface p-3.5 space-y-2 ${
                      editingTaskId === mt.id ? 'ring-2 ring-[#E62E2D]' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#111315]">
                        第 {mt.seqNo} 题 · {mt.title}
                      </span>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 font-medium ${
                          mt.status === 'approved'
                            ? 'bg-[#ECFDF3] text-[#15803D]'
                            : mt.status === 'reviewing'
                              ? 'bg-[#FFFBEB] text-[#B45309]'
                              : mt.status === 'rejected'
                                ? 'bg-[#FEF2F2] text-[#DC2626]'
                                : 'bg-white text-[#616773]'
                        }`}
                      >
                        {mt.status === 'approved'
                          ? '已过审'
                          : mt.status === 'reviewing'
                            ? '待审'
                            : mt.status === 'rejected'
                              ? '退回'
                              : '待做'}
                      </span>
                    </div>
                    <div className="text-[12px] text-[#616773]">
                      +{mt.rewardTokens} 积分 · {mt.reviewRule?.mode === 'manual' ? '人工审' : 'AI 秒审'}
                      {mt.createdBy === 'expert' ? ' · 运营指定' : ' · AI 生成'}
                    </div>
                    {mt.status === 'pending' && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => loadTaskForEdit(mt)}
                          className="ts-btn-secondary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          编辑任务
                        </button>
                        {mt.seqNo > 1 && (
                          <button
                            type="button"
                            onClick={() => handleQuickTaskAction(mt, 'pin')}
                            className="ts-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
                          >
                            置顶第 1 题
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleQuickTaskAction(mt, 'toggle_mode')}
                          className="ts-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
                        >
                          切为{mt.reviewRule?.mode === 'manual' ? 'AI审' : '人工审'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Panel 2: Focused 2-Pool Manual Approval Center (Pending Review Default | Reviewed Pool) */}
      {subTab === 'review' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 ts-card p-5 space-y-4">
            {/* Clean 2-Pool Header: 待审核（默认） | 已审核 */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setReviewPool('pending_review');
                    setReviewPreviewSource('task');
                  }}
                  className={`px-4 py-2 rounded-lg text-[13px] font-semibold cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                    reviewPool === 'pending_review'
                      ? 'bg-[#111315] text-white'
                      : 'bg-[#F5F6F8] text-[#4B5563] hover:bg-[#ECEEF2]'
                  }`}
                >
                  <span>待审核</span>
                  <span
                    className={`px-1.5 py-0.5 text-[11px] rounded-full font-num ${
                      pendingManualCount > 0
                        ? 'bg-[#E62E2D] text-white'
                        : reviewPool === 'pending_review'
                          ? 'bg-white/20 text-white'
                          : 'bg-white text-[#616773]'
                    }`}
                  >
                    {pendingManualCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setReviewPool('reviewed')}
                  className={`px-4 py-2 rounded-lg text-[13px] font-semibold cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                    reviewPool === 'reviewed'
                      ? 'bg-[#111315] text-white'
                      : 'bg-[#F5F6F8] text-[#4B5563] hover:bg-[#ECEEF2]'
                  }`}
                >
                  <span>已审核</span>
                  <span
                    className={`px-1.5 py-0.5 text-[11px] rounded-full font-num ${
                      reviewPool === 'reviewed'
                        ? 'bg-white/20 text-white'
                        : 'bg-white text-[#616773]'
                    }`}
                  >
                    {reviewedTasksAll.length}
                  </span>
                </button>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F5F6F8] text-[#616773] font-num">
                  已沉淀 {reviewLearningSampleCount} 条审核样本
                </span>
              </div>

              <select
                value={reviewCreatorFilter}
                onChange={(e) => setReviewCreatorFilter(e.target.value)}
                className="ts-input px-2.5 py-1.5 text-[12px]"
              >
                <option value="all">全部博主</option>
                {humanCreators.map((c) => (
                  <option key={c.id} value={c.id}>
                    仅看：{c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Post-approval 1-click jump banner directly to Tab 2 */}
            {recentApprovedBanner && (
              <div className="rounded-xl bg-[#ECFDF3] border border-[#86EFAC] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[13px] text-[#15803D] font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    「{recentApprovedBanner.creatorName}」素材已审核通过，AI 已生成/更新今日笔记草稿
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const targetPost =
                        (recentApprovedBanner.postId
                          ? xhsPosts.find((p) => p.id === recentApprovedBanner.postId)
                          : null) ||
                        xhsPosts.find(
                          (p) =>
                            p.creatorId === recentApprovedBanner.creatorId &&
                            p.dateStr === recentApprovedBanner.dateStr
                        ) ||
                        xhsPosts.find((p) => p.creatorId === recentApprovedBanner.creatorId);
                      setXhsCreatorId(recentApprovedBanner.creatorId);
                      if (targetPost) loadPostIntoEditor(targetPost);
                      setRecentApprovedBanner(null);
                      setSubTab('xhs');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="ts-btn-primary px-3 py-1.5 text-[12px] cursor-pointer"
                  >
                    去确认并下发她的今日笔记 →
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecentApprovedBanner(null)}
                    className="p-1 text-[#15803D]/70 hover:text-[#15803D] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* FIFO queue notice inside pending_review */}
            {reviewPool === 'pending_review' && visibleReviewTasks.length > 1 && (
              <div className="text-[11px] text-[#616773] flex items-center justify-between px-1">
                <span>按「先交先审」顺序排列，新提交自动追加在队列底部，不会打断你当前审批</span>
                <span className="font-num">当前共 {visibleReviewTasks.length} 条待审</span>
              </div>
            )}

            {/* Sub-filter ONLY inside 「已审核」 pool */}
            {reviewPool === 'reviewed' && (
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { k: 'all', label: `全部已审核 (${reviewedTasksAll.length})` },
                  { k: 'approved', label: `已审核通过 (${approvedCount})` },
                  { k: 'rejected', label: `审核未通过 (${rejectedCount})` },
                ].map((f) => (
                  <button
                    key={f.k}
                    type="button"
                    onClick={() => setReviewedSubFilter(f.k as typeof reviewedSubFilter)}
                    className={`px-2.5 py-1 rounded-lg text-[12px] font-medium cursor-pointer ${
                      reviewedSubFilter === f.k
                        ? 'bg-[#111315] text-white'
                        : 'bg-[#F5F6F8] text-[#616773]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}

            {visibleReviewTasks.length === 0 ? (
              <div className="ts-surface p-10 text-center space-y-3">
                <div className="text-[14px] font-medium text-[#111315]">
                  {reviewPool === 'pending_review'
                    ? '当前没有待审核任务'
                    : '暂无已审核记录'}
                </div>
                <div className="text-[12px] text-[#616773]">
                  {reviewPool === 'pending_review'
                    ? '所有任务均已处理完毕；审完的任务会自动进入「已审核」池。'
                    : '在「待审核」池完成审批后，记录会自动归档到这里。'}
                </div>
                {reviewPool === 'pending_review' && reviewedTasksAll.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setReviewPool('reviewed')}
                    className="ts-btn-secondary px-4 py-2 text-[12px] cursor-pointer"
                  >
                    查看已审核记录（{reviewedTasksAll.length}）
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {visibleReviewTasks.map((mt) => {
                  const c = creatorMap[mt.creatorId];
                  const sub = mt.submission;
                  const rr = mt.reviewResult;
                  const imgCount = sub?.imageUrls?.length || 0;
                  const textLen = (sub?.inputText || '').trim().length;
                  const isSelectedForPreview = activeReviewTask?.id === mt.id;
                  const isPendingReview = mt.status === 'reviewing';
                  const showActionEditor = isPendingReview || Boolean(overrideOpenMap[mt.id]);
                  const quickRejectReasons = [
                    '照片光线偏暗或不清晰，请在自然光下重拍',
                    '文字感受太简略，请补充具体使用细节',
                    '画面与题目要求不符，请按任务重拍',
                  ];

                  return (
                    <div
                      key={mt.id}
                      onClick={() => setActiveReviewTaskId(mt.id)}
                      className={`rounded-xl border p-4 space-y-3.5 transition-all cursor-pointer ${
                        isPendingReview
                          ? 'bg-[#FFFDF5] border-[#FCD34D]'
                          : 'bg-[#F8F9FB] border-[var(--line)]'
                      } ${isSelectedForPreview ? 'ring-2 ring-[#E62E2D]/85 shadow-sm' : 'hover:border-[#111315]/30'}`}
                    >
                      {/* Section 1: Header & Task Requirements */}
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#111315] text-white text-[11px] font-bold">
                              {(c?.name || '博').slice(0, 1)}
                            </span>
                            <span className="text-[15px] font-semibold text-[#111315]">
                              {c?.name || mt.creatorId}
                            </span>
                            <span className="text-[12px] text-[#616773]">{c?.xhsHandle || ''}</span>
                            <span className="text-[11px] px-2 py-0.5 rounded bg-white border border-[var(--line)] text-[#3A3F47] font-num">
                              {mt.dateStr} · 第 {mt.seqNo} 题
                            </span>
                            <span className="text-[11px] px-2 py-0.5 rounded bg-[#FFF1F0] text-[#E62E2D] font-semibold font-num">
                              +{mt.rewardTokens} 积分
                            </span>
                            {(mt.resubmitCount || mt.revisionHistory?.length || 0) > 0 && (
                              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] border border-[#FCD34D] font-semibold inline-flex items-center gap-1">
                                <History className="w-3 h-3" />
                                第 {(mt.resubmitCount || mt.revisionHistory?.length || 1) + 1} 次重交
                              </span>
                            )}
                            {isSelectedForPreview && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#111315] text-white font-medium">
                                右侧 1:1 预览中
                              </span>
                            )}
                          </div>
                          <div className="text-[14px] font-semibold text-[#111315]">
                            题目：{mt.title}
                          </div>
                          <div className="text-[12px] text-[#4B5563]">{mt.instruction}</div>
                        </div>

                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span
                            className={`text-[12px] px-3 py-1 rounded-full font-semibold ${
                              mt.status === 'approved'
                                ? 'bg-[#ECFDF3] text-[#15803D]'
                                : mt.status === 'reviewing'
                                  ? 'bg-[#FEF3C7] text-[#B45309]'
                                  : 'bg-[#FEF2F2] text-[#DC2626]'
                            }`}
                          >
                            {mt.status === 'approved'
                              ? '已审核通过'
                              : mt.status === 'reviewing'
                                ? '待审核'
                                : '审核未通过'}
                          </span>
                          {sub?.submittedAt && (
                            <span className="text-[11px] text-[#616773] font-num">
                              提交于 {sub.submittedAt}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Prominent Rejection Reason Banner inside 「已审核」 */}
                      {mt.status === 'rejected' && rr?.statusText && (
                        <div className="rounded-lg bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 space-y-1">
                          <div className="text-[13px] text-[#B91C1C] font-semibold">
                            未通过的理由：{rr.statusText}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#616773]">
                            <span>
                              审核人：{rr.reviewerName || '运营审核员'}（{rr.reviewedAt}）
                            </span>
                            {rr.wecomNotify && (
                              <span
                                className={
                                  rr.wecomNotify.sent ? 'text-[#15803D] font-medium' : 'text-[#B45309]'
                                }
                              >
                                {rr.wecomNotify.note}
                              </span>
                            )}
                          </div>
                          {rr.feedbackAudioUrl && (
                            <audio
                              controls
                              preload="metadata"
                              src={rr.feedbackAudioUrl}
                              className="h-8 max-w-full pt-1"
                            />
                          )}
                        </div>
                      )}

                      {/* Concise Approved Summary inside 「已审核」 */}
                      {mt.status === 'approved' && (
                        <div className="rounded-lg bg-[#ECFDF3] border border-[#BBF7D0] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#15803D]">
                          <span>
                            已审核通过 · 已发放 +{rr?.rewardedTokens || mt.rewardTokens} 积分
                            {rr?.reviewerName ? ` · 审核人：${rr.reviewerName}` : ''}
                            {rr?.reviewedAt ? `（${rr.reviewedAt}）` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setXhsCreatorId(mt.creatorId);
                              const p = xhsPosts.find(
                                (x) => x.creatorId === mt.creatorId && x.dateStr === mt.dateStr
                              );
                              if (p) loadPostIntoEditor(p);
                              setSubTab('xhs');
                            }}
                            className="underline font-medium cursor-pointer"
                          >
                            去今日笔记确认下发 →
                          </button>
                        </div>
                      )}

                      {/* Previous rejection comparison box for re-submitted tasks */}
                      {mt.revisionHistory && mt.revisionHistory.length > 0 && (() => {
                        const lastRev = mt.revisionHistory[mt.revisionHistory.length - 1];
                        const isExpanded = Boolean(expandedHistoryMap[mt.id]);
                        return (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="rounded-lg bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2.5 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-[12px] text-[#92400E] font-semibold">
                                上次打回理由（第 {lastRev.round} 轮 · {lastRev.reviewerName || '审核员'}）：
                                {lastRev.rejectedReason}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedHistoryMap((prev) => ({
                                    ...prev,
                                    [mt.id]: !prev[mt.id],
                                  }))
                                }
                                className="text-[11px] text-[#B45309] underline font-medium cursor-pointer shrink-0"
                              >
                                {isExpanded
                                  ? '收起上次素材对比'
                                  : `展开对比上次提交的素材（${lastRev.previousSubmission?.imageUrls?.length || 0} 图）`}
                              </button>
                            </div>
                            {isExpanded && lastRev.previousSubmission && (
                              <div className="bg-white/90 rounded-lg p-3 border border-[#FDE68A] space-y-2">
                                <div className="text-[11px] text-[#616773] font-num">
                                  上次提交时间：{lastRev.previousSubmission.submittedAt || '-'}
                                </div>
                                {lastRev.previousSubmission.imageUrls?.length > 0 && (
                                  <div className="flex flex-wrap gap-2">
                                    {lastRev.previousSubmission.imageUrls.map((url, idx) => (
                                      <button
                                        key={`${url}-${idx}`}
                                        type="button"
                                        onClick={() => setLightboxImage(url)}
                                        className="relative rounded overflow-hidden border border-[var(--line)] cursor-pointer"
                                      >
                                        <img
                                          src={url}
                                          alt={`旧图 ${idx + 1}`}
                                          className="w-20 h-20 object-cover opacity-85"
                                        />
                                        <span className="absolute bottom-0 inset-x-0 bg-black/65 text-white text-[9px] text-center">
                                          旧图 {idx + 1}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                                <div className="text-[12px] text-[#4B5563]">
                                  <span className="text-[#9CA3AF]">上次文字：</span>
                                  {lastRev.previousSubmission.inputText || '（未填文字）'}
                                </div>
                                {lastRev.previousSubmission.audioUrl && (
                                  <audio
                                    controls
                                    preload="metadata"
                                    src={lastRev.previousSubmission.audioUrl}
                                    className="h-8 max-w-full"
                                  />
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Section 2: Submitted Material Proof */}
                      {sub && (
                        <div className="bg-white p-3.5 rounded-lg border border-[var(--line)] space-y-3">
                          <div className="text-[12px] font-semibold text-[#111315] flex items-center justify-between">
                            <span>博主提交素材</span>
                            <span className="text-[11px] font-normal text-[#616773] font-num">
                              照片 {imgCount} 张 · 文字 {textLen} 字 · 语音{' '}
                              {sub.audioUrl ? `${sub.audioDurationSec || 1}s` : '无'}
                            </span>
                          </div>

                          {sub.imageUrls && sub.imageUrls.length > 0 ? (
                            <div className="flex flex-wrap gap-2.5">
                              {sub.imageUrls.map((url, idx) => (
                                <button
                                  key={url}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setLightboxImage(url);
                                  }}
                                  className="relative block rounded-lg overflow-hidden border border-[var(--line)] hover:ring-2 hover:ring-[#E62E2D] cursor-pointer"
                                >
                                  <img
                                    src={url}
                                    alt={`实拍图 ${idx + 1}`}
                                    className="w-28 h-28 object-cover"
                                  />
                                  <span className="absolute bottom-1 right-1 bg-black/70 text-white text-[10px] px-1.5 py-0.5 rounded">
                                    放大图 {idx + 1}
                                  </span>
                                </button>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[12px] text-[#9CA3AF]">未上传照片</div>
                          )}

                          <div className="space-y-1.5 pt-1 border-t border-[var(--line)]">
                            <div className="text-[13px] text-[#111315]">
                              <span className="text-[#616773] text-[12px]">文字感受：</span>
                              {sub.inputText ? (
                                <span className="font-medium">「{sub.inputText}」</span>
                              ) : (
                                <span className="text-[#9CA3AF]">（未填文字）</span>
                              )}
                            </div>
                            {sub.asrTranscript && sub.asrTranscript !== sub.inputText && (
                              <div className="text-[12px] text-[#3A3F47]">
                                <span className="text-[#616773]">语音转写：</span>
                                {sub.asrTranscript}
                              </div>
                            )}
                            {sub.audioUrl && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <span className="text-[12px] font-medium text-[#111315]">
                                  原声语音（{sub.audioDurationSec || 1}s）：
                                </span>
                                <audio
                                  controls
                                  preload="metadata"
                                  src={sub.audioUrl}
                                  className="h-9 max-w-full"
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Discreet override toggle for already-reviewed tasks */}
                      {!isPendingReview && !showActionEditor && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOverrideOpenMap((prev) => ({ ...prev, [mt.id]: true }));
                            }}
                            className="text-[12px] text-[#616773] hover:text-[#111315] underline cursor-pointer"
                          >
                            重新改判
                          </button>
                        </div>
                      )}

                      {/* Section 3: Active Review Decision & Voice Feedback Controls */}
                      {sub && showActionEditor && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="space-y-2.5 pt-2 border-t border-[var(--line)]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] text-[#616773]">常用打回理由：</span>
                              {quickRejectReasons.map((reason) => (
                                <button
                                  key={reason}
                                  type="button"
                                  onClick={() =>
                                    setRejectTips((prev) => ({ ...prev, [mt.id]: reason }))
                                  }
                                  className="px-2 py-0.5 rounded bg-white border border-[var(--line)] text-[11px] text-[#4B5563] hover:border-[#E62E2D] hover:text-[#E62E2D] cursor-pointer"
                                >
                                  {reason}
                                </button>
                              ))}
                            </div>

                            <button
                              type="button"
                              onClick={() => startVoiceFeedback(mt.id)}
                              className={`px-3 py-1.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                                recordingTaskId === mt.id
                                  ? 'bg-[#E62E2D] text-white animate-pulse'
                                  : 'bg-[#FFF1F0] text-[#E62E2D] border border-[#FCA5A5] hover:bg-[#FFE4E2]'
                              }`}
                            >
                              {recordingTaskId === mt.id ? (
                                <>
                                  <Square className="w-3.5 h-3.5 fill-current" />
                                  停止录音并转文字
                                </>
                              ) : (
                                <>
                                  <Mic className="w-3.5 h-3.5" />
                                  语音输入未通过理由（自动转文字）
                                </>
                              )}
                            </button>
                          </div>

                          {recordingTaskId === mt.id && (
                            <div className="text-[12px] bg-[#FEF2F2] text-[#B91C1C] px-3 py-2 rounded-lg border border-[#FECACA]">
                              正在录音识别中，请直接说出未通过的理由...
                              {interimSpeechText ? (
                                <span className="ml-1.5 font-medium text-[#111315]">
                                  「{interimSpeechText}」
                                </span>
                              ) : null}
                            </div>
                          )}

                          {uploadingVoiceTaskId === mt.id && (
                            <div className="text-[12px] text-[#616773]">正在保存审核语音...</div>
                          )}

                          {reviewAudioUrls[mt.id] && (
                            <div className="flex flex-wrap items-center gap-2 bg-white px-3 py-2 rounded-lg border border-[var(--line)]">
                              <span className="text-[12px] text-[#3A3F47] font-medium">
                                审核语音留档：
                              </span>
                              <audio
                                controls
                                preload="metadata"
                                src={reviewAudioUrls[mt.id]}
                                className="h-8 max-w-full"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setReviewAudioUrls((prev) => {
                                    const next = { ...prev };
                                    delete next[mt.id];
                                    return next;
                                  })
                                }
                                className="text-[11px] text-[#616773] hover:text-[#DC2626] cursor-pointer"
                              >
                                移除
                              </button>
                            </div>
                          )}

                          <textarea
                            rows={2}
                            value={rejectTips[mt.id] || ''}
                            onChange={(e) =>
                              setRejectTips((prev) => ({ ...prev, [mt.id]: e.target.value }))
                            }
                            placeholder="未通过的理由（打回必填，将通过企微和小程序顶部直接展示给博主）"
                            className="ts-input w-full px-3 py-2 text-[13px] bg-white"
                          />

                          <div className="flex flex-wrap items-center gap-2">
                            {mt.status !== 'approved' && (
                              <button
                                disabled={reviewingId === mt.id}
                                onClick={() => handleAdminReview(mt.id, 'approve')}
                                className="ts-btn-primary px-4 py-2 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                审核通过（发放 +{mt.rewardTokens} 积分）
                              </button>
                            )}
                            <button
                              disabled={reviewingId === mt.id}
                              onClick={() => handleAdminReview(mt.id, 'reject')}
                              className="ts-btn-secondary px-3.5 py-2 text-[12px] inline-flex items-center gap-1 cursor-pointer text-[#DC2626]"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              {mt.status === 'approved'
                                ? `撤销通过并打回重做（扣回 ${mt.rewardTokens} 积分）`
                                : '审核未通过（打回并通知企微）'}
                            </button>
                            {!isPendingReview && (
                              <button
                                type="button"
                                onClick={() =>
                                  setOverrideOpenMap((prev) => ({ ...prev, [mt.id]: false }))
                                }
                                className="text-[12px] text-[#616773] hover:text-[#111315] px-2 cursor-pointer"
                              >
                                收起
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Sticky 4 Cols: Always-On 1:1 Xiaohongshu Live Preview (Zero Extra Click) */}
          <div className="lg:col-span-4 lg:sticky lg:top-20 ts-card p-5 space-y-3">
              {activeReviewTask ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--line)]">
                    <div className="text-[13px] font-semibold text-[#111315] truncate">
                      {activeReviewCreator?.name || activeReviewTask.creatorId} · 第 {activeReviewTask.seqNo} 题
                    </div>
                    {activeReviewMatchedPost && activeReviewTask.submission && (
                      <div className="inline-flex rounded-lg bg-[#ECEEF2] p-0.5 text-[11px] font-medium">
                        <button
                          type="button"
                          onClick={() => setReviewPreviewSource('post')}
                          className={`px-2 py-1 rounded-md cursor-pointer ${
                            reviewPreviewSource === 'post'
                              ? 'bg-white text-[#111315] shadow-xs'
                              : 'text-[#616773]'
                          }`}
                        >
                          今日成稿
                        </button>
                        <button
                          type="button"
                          onClick={() => setReviewPreviewSource('task')}
                          className={`px-2 py-1 rounded-md cursor-pointer ${
                            reviewPreviewSource === 'task'
                              ? 'bg-white text-[#111315] shadow-xs'
                              : 'text-[#616773]'
                          }`}
                        >
                          交稿素材
                        </button>
                      </div>
                    )}
                  </div>

                  {reviewPreviewSource === 'post' && activeReviewMatchedPost ? (
                    <XhsOneToOnePreview
                      authorName={activeReviewCreator?.name || '博主'}
                      authorHandle={activeReviewCreator?.xhsHandle}
                      avatarText={activeReviewCreator?.avatarText}
                      title={activeReviewMatchedPost.title}
                      body={
                        activeReviewMatchedPost.postMode === 'guided_write'
                          ? activeReviewMatchedPost.writingGuide || activeReviewMatchedPost.body
                          : activeReviewMatchedPost.body
                      }
                      tags={activeReviewMatchedPost.tags || []}
                      imageUrls={
                        activeReviewMatchedPost.imageUrls?.length
                          ? activeReviewMatchedPost.imageUrls
                          : activeReviewMatchedPost.coverUrl
                            ? [activeReviewMatchedPost.coverUrl]
                            : []
                      }
                      onZoomImage={(url) => setLightboxImage(url)}
                      statusBadge={
                        activeReviewMatchedPost.publishStatus === 'pending_confirm'
                          ? '待确认成稿'
                          : activeReviewMatchedPost.publishStatus === 'ready'
                            ? '已下发博主'
                            : activeReviewMatchedPost.publishStatus === 'claimed'
                              ? '博主已领取'
                              : '已核销发布'
                      }
                    />
                  ) : (
                    <XhsOneToOnePreview
                      authorName={activeReviewCreator?.name || '博主'}
                      authorHandle={activeReviewCreator?.xhsHandle}
                      avatarText={activeReviewCreator?.avatarText}
                      title={activeReviewTask.title}
                      body={
                        activeReviewTask.submission?.inputText ||
                        activeReviewTask.submission?.asrTranscript ||
                        '（该条任务尚未上传文字或正在等待提交）'
                      }
                      tags={
                        activeReviewCreator?.niche
                          ? activeReviewCreator.niche
                              .split(/[/、，,\s]+/)
                              .filter(Boolean)
                              .slice(0, 3)
                          : ['#真实实测', '#日常记录']
                      }
                      imageUrls={activeReviewTask.submission?.imageUrls || []}
                      onZoomImage={(url) => setLightboxImage(url)}
                      statusBadge="本次交稿直出"
                    />
                  )}

                  {activeReviewMatchedPost && (
                    <button
                      type="button"
                      onClick={() => {
                        loadPostIntoEditor(activeReviewMatchedPost);
                        setSubTab('xhs');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="ts-btn-secondary w-full py-2 text-[12px] font-medium cursor-pointer"
                    >
                      进入「今日笔记」改文案 / 换图并确认下发 →
                    </button>
                  )}
                </>
              ) : (
                <div className="py-12 text-center text-[13px] text-[#616773]">
                  {reviewPool === 'pending_review'
                    ? '当前没有待审核任务，博主提交后将自动在此展示 iPhone 17 1:1 效果'
                    : '暂无可预览的已审核记录'}
                </div>
              )}
            </div>
          </div>
      )}

      {/* Panel 3: Gate 3 — Draft Confirmation + Live 1:1 XHS Preview + Publish Verification */}
      {subTab === 'xhs' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 ts-card p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
              <h2 className="text-[16px] font-semibold text-[#111315] inline-flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[#E62E2D]" />
                成稿闸门：改文案 · 换图 · 调图 1–4 顺序 · 确认下发
              </h2>
              <button
                type="button"
                disabled={generatingXhs}
                onClick={handleAiGenerateXhsDraft}
                className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#E62E2D]" />
                {generatingXhs ? 'AI 成稿中...' : 'AI 基于过审素材生成草稿'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">目标博主</label>
                <select
                  value={activeXhsCreatorId}
                  onChange={(e) => {
                    const nextCid = e.target.value;
                    setXhsCreatorId(nextCid);
                    const found = xhsPosts.find((p) => p.creatorId === nextCid && p.dateStr === todayStr);
                    if (found) {
                      loadPostIntoEditor(found);
                    } else {
                      setEditingPostId('');
                      setOrderedImageUrls([]);
                    }
                  }}
                  className="ts-input w-full px-3 py-2 text-[13px]"
                >
                  {humanCreators.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}（{c.xhsHandle}）
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">发布形态</label>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setXhsPostMode('ready_post')}
                    className={`flex-1 py-2 rounded-lg text-[12px] font-medium cursor-pointer ${
                      xhsPostMode === 'ready_post'
                        ? 'bg-[#111315] text-white'
                        : 'bg-[#F5F6F8] text-[#616773]'
                    }`}
                  >
                    成品直发
                  </button>
                  <button
                    type="button"
                    onClick={() => setXhsPostMode('guided_write')}
                    className={`flex-1 py-2 rounded-lg text-[12px] font-medium cursor-pointer ${
                      xhsPostMode === 'guided_write'
                        ? 'bg-[#111315] text-white'
                        : 'bg-[#F5F6F8] text-[#616773]'
                    }`}
                  >
                    写法指引
                  </button>
                </div>
              </div>
            </div>

            {/* Image 1-4 Visual Ordering & Uploader */}
            <div className="ts-surface p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#111315]">
                  配图 1–4 排布（小程序按此顺序展示与存相册）
                </span>
                <label className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-[#E62E2D]" />
                  {uploadingSlide ? '上传转码中...' : '本地上传配图'}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={uploadingSlide}
                    onChange={handleUploadLocalSlides}
                    className="hidden"
                  />
                </label>
              </div>

              {orderedImageUrls.length === 0 ? (
                <div className="text-[12px] text-[#616773] bg-white p-4 rounded border border-dashed border-[var(--line)] text-center">
                  当前暂无配图：可点击上方「AI 基于过审素材生成草稿」或从下方选用/上传配图
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {orderedImageUrls.map((url, idx) => (
                    <div
                      key={`${url}-${idx}`}
                      className="bg-white rounded-lg border border-[var(--line)] overflow-hidden flex flex-col"
                    >
                      <div
                        onClick={() => setPreviewSlideIndex(idx)}
                        title="点击在右侧小红书 1:1 预览中查看此图"
                        className={`relative aspect-[3/4] bg-[#F5F6F8] cursor-pointer ${
                          previewSlideIndex === idx ? 'ring-2 ring-inset ring-[#E62E2D]' : ''
                        }`}
                      >
                        <img src={url} alt={`图 ${idx + 1}`} className="w-full h-full object-cover" />
                        <span
                          className={`absolute top-1.5 left-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                            idx === 0 ? 'bg-[#E62E2D] text-white' : 'bg-[#111315]/80 text-white'
                          }`}
                        >
                          {idx === 0 ? '图 1 首图' : `图 ${idx + 1}`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between px-1.5 py-1 bg-white border-t border-[var(--line)]">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveImage(idx, -1)}
                          title="前移"
                          className="p-1 text-[#3A3F47] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => moveImage(idx, 'first')}
                            className="text-[10px] text-[#E62E2D] font-medium cursor-pointer"
                          >
                            设首图
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={idx === orderedImageUrls.length - 1}
                          onClick={() => moveImage(idx, 1)}
                          title="后移"
                          className="p-1 text-[#3A3F47] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveImage(idx, 'remove')}
                          title="删除"
                          className="p-1 text-[#DC2626] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {approvedAssetsForXhsCreator.length > 0 && (
                <div className="pt-1 space-y-1.5">
                  <div className="text-[11px] text-[#616773]">
                    点击选用该博主过审实拍图加入排布：
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {approvedAssetsForXhsCreator.map((url) => {
                      const inUse = orderedImageUrls.includes(url);
                      return (
                        <button
                          type="button"
                          key={url}
                          onClick={() => handleToggleApprovedAsset(url)}
                          className={`relative rounded overflow-hidden border-2 cursor-pointer ${
                            inUse ? 'border-[#E62E2D]' : 'border-transparent'
                          }`}
                        >
                          <img src={url} alt="过审素材" className="w-14 h-14 object-cover" />
                          {inUse && (
                            <span className="absolute bottom-0 inset-x-0 bg-[#E62E2D]/90 text-white text-[9px] text-center">
                              已排入
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-[12px] text-[#616773] cursor-pointer">
                <input
                  type="checkbox"
                  checked={rerenderCover}
                  onChange={(e) => setRerenderCover(e.target.checked)}
                />
                <span>保存时用当前图 1 自动合成小红书大字封面（不勾选则 100% 保留你排好的原图顺序）</span>
              </label>

              {rerenderCover && (
                <div>
                  <label className="block text-[11px] text-[#616773] mb-1">
                    封面大字文案（用 / 分行，留空则按标题自动分行）
                  </label>
                  <input
                    value={xhsCoverHeadline}
                    onChange={(e) => setXhsCoverHeadline(e.target.value)}
                    placeholder="如：油痘肌实测 / 精简 2 步稳状态 / 真实自用"
                    className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                  />
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[12px] text-[#616773]">
                  小红书标题（小红书官方硬上限 20 字）
                </label>
                <span
                  className={`text-[12px] font-num font-semibold ${
                    isXhsTitleTooLong
                      ? 'text-[#DC2626]'
                      : xhsTitleCharCount >= 18
                        ? 'text-[#B45309]'
                        : 'text-[#616773]'
                  }`}
                >
                  {xhsTitleCharCount} / 20 字
                </span>
              </div>
              <input
                value={xhsTitle}
                onChange={(e) => setXhsTitle(e.target.value)}
                placeholder="点上方 AI 生成草稿，或直接输入 20 字以内确定标题"
                className={`ts-input w-full px-3 py-2 text-[14px] ${
                  isXhsTitleTooLong ? 'border-[#DC2626] bg-[#FEF2F2]' : ''
                }`}
              />
              {isXhsTitleTooLong && (
                <div className="text-[11px] text-[#DC2626] mt-1 font-medium">
                  已超出小红书 20 字标题上限 {xhsTitleCharCount - 20} 字，请精简后再确认下发（以免博主粘贴被截断）
                </div>
              )}
            </div>

            {detectedXhsRiskWords.length > 0 && (
              <div className="rounded-lg bg-[#FFFBEB] border border-[#FCD34D] px-3.5 py-2.5 flex items-start gap-2 text-[12px] text-[#92400E]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                <div>
                  <span className="font-semibold">小红书高频限流/违规词提醒：</span>
                  正文或标题命中「{detectedXhsRiskWords.join('、')}」，建议替换为口语化真实体验词（此提示不阻断下发）。
                </div>
              </div>
            )}

            <div>
              <label className="block text-[12px] text-[#616773] mb-1">
                {xhsPostMode === 'guided_write' ? '写法指引' : '小红书正文'}
              </label>
              <textarea
                rows={6}
                value={xhsPostMode === 'guided_write' ? xhsWritingGuide : xhsBody}
                onChange={(e) =>
                  xhsPostMode === 'guided_write'
                    ? setXhsWritingGuide(e.target.value)
                    : setXhsBody(e.target.value)
                }
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>

            <div>
              <label className="block text-[12px] text-[#616773] mb-1">话题标签（空格分隔）</label>
              <input
                value={xhsTagsText}
                onChange={(e) => setXhsTagsText(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={savingXhs}
                onClick={() => handleSaveXhsPost('pending_confirm')}
                className="ts-btn-secondary py-2.5 text-[13px] cursor-pointer"
              >
                暂存待确认草稿（不发博主）
              </button>
              <button
                type="button"
                disabled={savingXhs || isXhsTitleTooLong}
                onClick={() => handleSaveXhsPost('ready')}
                className="ts-btn-accent py-2.5 text-[13px] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {savingXhs
                  ? '正在保存下发...'
                  : isXhsTitleTooLong
                    ? '标题超 20 字 · 请先精简'
                    : '确认并一键下发至博主端（同步企微通知）'}
              </button>
            </div>
          </div>

          {/* Right Sticky 5 Cols: Real-time 1:1 Xiaohongshu Mobile Preview */}
          <div className="lg:col-span-5 lg:sticky lg:top-20 ts-card p-5 space-y-4">
            <XhsOneToOnePreview
              authorName={creatorMap[activeXhsCreatorId]?.name || '博主'}
              authorHandle={creatorMap[activeXhsCreatorId]?.xhsHandle}
              avatarText={creatorMap[activeXhsCreatorId]?.avatarText}
              title={xhsTitle}
              body={xhsPostMode === 'guided_write' ? xhsWritingGuide : xhsBody}
              tags={xhsTagsText.split(/[\s,，]+/).filter(Boolean)}
              imageUrls={orderedImageUrls}
              activeSlideIndex={previewSlideIndex}
              onSlideChange={setPreviewSlideIndex}
              onZoomImage={(url) => setLightboxImage(url)}
              statusBadge="实时联动"
            />
            <div className="text-[11px] text-[#616773] text-center">
              左侧任意修改标题、正文、话题或调整图 1–4 顺序，上方小红书手机预览实时同步
            </div>
          </div>
          </div>

          {/* Bottom Full Width: Post Lifecycle & Publish Verification + Review Note */}
          <div className="ts-card p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
              <h3 className="text-[15px] font-semibold text-[#111315]">
                今日笔记流转与核销复盘（{filteredXhsPosts.length}）
              </h3>
              <div className="flex flex-wrap gap-1">
                {[
                  { k: 'today_pending', label: `今日待确认(${todayPendingConfirmCount})` },
                  { k: 'today_all', label: `今日全部(${todayAllPostsCount})` },
                  { k: 'pending_confirm', label: `全部待确认(${pendingConfirmCount})` },
                  { k: 'ready', label: '已下发' },
                  { k: 'claimed', label: '已领取' },
                  { k: 'monitored_published', label: '已核销' },
                  { k: 'all', label: `历史全部(${xhsPosts.length})` },
                ].map((f) => (
                  <button
                    key={f.k}
                    type="button"
                    onClick={() => setXhsStatusFilter(f.k as typeof xhsStatusFilter)}
                    className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      xhsStatusFilter === f.k
                        ? 'bg-[#111315] text-white'
                        : 'bg-[#F5F6F8] text-[#616773]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 max-h-[680px] overflow-y-auto pr-1">
              {filteredXhsPosts.map((post) => {
                const c = creatorMap[post.creatorId];
                const isPending = post.publishStatus === 'pending_confirm';
                const isClaimed = post.publishStatus === 'claimed';
                const isPublished = post.publishStatus === 'monitored_published';
                return (
                  <div
                    key={post.id}
                    className={`ts-surface p-4 space-y-2.5 ${
                      editingPostId === post.id ? 'ring-2 ring-[#E62E2D]' : ''
                    }`}
                  >
                    <div className="flex gap-3">
                      {post.coverUrl && (
                        <img
                          src={post.coverUrl}
                          alt="首图"
                          className="w-16 h-[86px] object-cover rounded border border-[var(--line)] shrink-0"
                        />
                      )}
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-[14px] font-semibold text-[#111315] leading-snug">
                            {post.title}
                          </div>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 font-medium ${
                              isPublished
                                ? 'bg-[#ECFDF3] text-[#15803D]'
                                : isClaimed
                                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                  : isPending
                                    ? 'bg-[#FEF2F2] text-[#DC2626]'
                                    : 'bg-[#FFFBEB] text-[#B45309]'
                            }`}
                          >
                            {isPublished
                              ? '已核销发布'
                              : isClaimed
                                ? '博主已领取'
                                : isPending
                                  ? 'AI待确认(博主不可见)'
                                  : '已下发 · 待领取'}
                          </span>
                        </div>

                        <div className="text-[12px] text-[#616773]">
                          博主：{c?.name || post.creatorId}（{c?.xhsHandle || ''}
                          {c?.xhsAccountId ? ` · 号:${c.xhsAccountId}` : ''}）· {post.imageUrls?.length || 0} 图
                        </div>

                        <div className="text-[11px] text-[#616773] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {post.claimedAt
                            ? `领取于 ${post.claimedAt}`
                            : post.confirmedAt
                              ? `确认下发于 ${post.confirmedAt}`
                              : `AI 生成于 ${post.aiGeneratedAt || post.updatedAt}`}
                        </div>
                      </div>
                    </div>

                    {post.reviewNote && (
                      <div className="text-[12px] bg-[#ECFDF3] text-[#15803D] px-3 py-1.5 rounded">
                        发帖复盘备注（已反哺次日 AI 派单）：{post.reviewNote}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          loadPostIntoEditor(post);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        载入改稿与右侧 1:1 预览
                      </button>
                      {isPending && (
                        <button
                          type="button"
                          onClick={() => handleConfirmQuickPush(post)}
                          className="ts-btn-primary px-3 py-1.5 text-[12px] cursor-pointer"
                        >
                          直接确认下发
                        </button>
                      )}
                    </div>

                    {!isPending && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--line)]">
                        <input
                          value={verifyNotes[post.id] || ''}
                          onChange={(e) =>
                            setVerifyNotes((prev) => ({ ...prev, [post.id]: e.target.value }))
                          }
                          placeholder="写 1 句复盘备注（如：洗漱台实拍点击高，明天继续拍手背质地）"
                          className="ts-input flex-1 min-w-[200px] px-2.5 py-1.5 text-[12px] bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => handleVerifyPublishedWithNote(post)}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#15803D] font-medium cursor-pointer"
                        >
                          {isPublished ? '更新复盘备注' : '核销已发布 + 记复盘'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Panel 4: Lightweight Single-Screen Daily Follow-Up Table (今日跟进表) */}
      {subTab === 'followup' && (
        <div className="ts-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
            <div>
              <h2 className="text-[16px] font-semibold text-[#111315] inline-flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-[#E62E2D]" />
                今日全员闭环跟进表（{todayStr}）
              </h2>
              <p className="text-[12px] text-[#616773] mt-0.5">
                一屏扫清谁没交素材、谁在待审、谁的笔记待确认、谁已领未发，每行只保留 1 个当前最该点的动作
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="px-2.5 py-1 rounded-full bg-[#F5F6F8] text-[#3A3F47] font-num">
                共 {dailyFollowUpRows.length} 位博主
              </span>
              <span className="px-2.5 py-1 rounded-full bg-[#ECFDF3] text-[#15803D] font-num font-medium">
                已闭环 {dailyFollowUpRows.length - followUpOpenCount}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[#DC2626] font-num font-medium">
                待跟进 {followUpOpenCount}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-[var(--line)] text-[12px] text-[#616773] bg-[#F8F9FB]">
                  <th className="py-2.5 px-3 font-medium">博主</th>
                  <th className="py-2.5 px-3 font-medium">① 今日必做素材</th>
                  <th className="py-2.5 px-3 font-medium">② 今日笔记下发</th>
                  <th className="py-2.5 px-3 font-medium">③ 博主发帖状态</th>
                  <th className="py-2.5 px-3 font-medium text-right">当前唯一动作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {dailyFollowUpRows.map((row) => {
                  const { creator, taskStage, reviewingCount, rejectedCount, approvedCount: rowApproved, todayPost, closedLoop } = row;
                  const noteStatus = todayPost?.publishStatus || 'none';
                  return (
                    <tr key={creator.id} className="hover:bg-[#FAFAFC]">
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-[#111315] text-white text-[11px] font-bold shrink-0">
                            {(creator.name || '博').slice(0, 1)}
                          </span>
                          <div>
                            <div className="font-semibold text-[#111315] flex items-center gap-1.5">
                              <span>{creator.name}</span>
                              {creator.wecomUserId ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-normal">
                                  企微已绑
                                </span>
                              ) : (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F5F6F8] text-[#9CA3AF] font-normal">
                                  未绑企微
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#616773]">{creator.xhsHandle}</div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        {taskStage === 'approved' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#ECFDF3] text-[#15803D]">
                            已过审（{rowApproved} 题）
                          </span>
                        )}
                        {taskStage === 'reviewing' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FEF3C7] text-[#B45309]">
                            待审核（{reviewingCount} 条）
                          </span>
                        )}
                        {taskStage === 'rejected' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FEF2F2] text-[#DC2626]">
                            已打回待重交（{rejectedCount} 条）
                          </span>
                        )}
                        {taskStage === 'not_submitted' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#F5F6F8] text-[#616773]">
                            今日未交稿
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        {noteStatus === 'none' && (
                          <span className="text-[12px] text-[#9CA3AF]">待过审生成</span>
                        )}
                        {noteStatus === 'pending_confirm' && (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FEF2F2] text-[#DC2626]">
                            AI 待确认下发
                          </span>
                        )}
                        {(noteStatus === 'ready' ||
                          noteStatus === 'claimed' ||
                          noteStatus === 'monitored_published') && (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#ECFDF3] text-[#15803D]">
                            已下发（{todayPost?.imageUrls?.length || 0} 图）
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        {noteStatus === 'monitored_published' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#ECFDF3] text-[#15803D]">
                            已核销发布
                          </span>
                        ) : noteStatus === 'claimed' ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#EFF6FF] text-[#1D4ED8]">
                            已领取 · 待核销
                          </span>
                        ) : noteStatus === 'ready' ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FFFBEB] text-[#B45309]">
                            待博主领取发帖
                          </span>
                        ) : (
                          <span className="text-[12px] text-[#9CA3AF]">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right">
                        {closedLoop ? (
                          <span className="text-[12px] font-semibold text-[#15803D]">
                            今日已闭环
                          </span>
                        ) : taskStage === 'reviewing' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReviewCreatorFilter(creator.id);
                              setReviewPool('pending_review');
                              setReviewPreviewSource('task');
                              setSubTab('review');
                            }}
                            className="ts-btn-primary px-3 py-1.5 text-[12px] cursor-pointer"
                          >
                            去审单 →
                          </button>
                        ) : taskStage === 'not_submitted' || taskStage === 'rejected' ? (
                          <button
                            type="button"
                            disabled={nudgingCreatorId === creator.id}
                            onClick={() =>
                              handleNudgeCreatorWecom(
                                creator,
                                taskStage === 'rejected'
                                  ? '刚才打回的素材还等你改一下重交哦，小程序已保留上次内容，点下方链接直接改就行。'
                                  : '今天的必做素材还没提交哦，花 3 分钟拍 1 张原图、说 1 句真实感受就能完成。'
                              )
                            }
                            className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <BellRing className="w-3.5 h-3.5 text-[#E62E2D]" />
                            {nudgingCreatorId === creator.id ? '发送中...' : '企微催交稿'}
                          </button>
                        ) : noteStatus === 'none' || noteStatus === 'pending_confirm' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setXhsCreatorId(creator.id);
                              if (todayPost) loadPostIntoEditor(todayPost);
                              setSubTab('xhs');
                            }}
                            className="ts-btn-accent px-3 py-1.5 text-[12px] cursor-pointer"
                          >
                            去下发笔记 →
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => todayPost && handleVerifyPublishedWithNote(todayPost)}
                            className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#15803D] font-medium cursor-pointer"
                          >
                            核销已发
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Global HD Image Lightbox Modal */}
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
