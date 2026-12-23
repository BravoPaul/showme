import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  FileText,
  ImagePlus,
  Mic,
  MicOff,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  MicroTask,
  ProductionSpec,
  ReviewConsistencyStats,
  StyleBlueprintCandidate,
  TaskAcceptanceCriterion,
  TaskOrchestrationPlan,
} from '../../types';
import { api } from '../../api';
import { blobToBase64, cleanChineseSpeech, detectXhsForbiddenWords, fileToBase64 } from './utils';
import { AiEtaTag, AiGeneratingBanner } from './AiWaitHint';

function formatAudioClock(sec?: number): string {
  const total = Math.max(0, Math.round(Number(sec || 0)));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
import { findLinkedPostsForTask } from './xhsPostHelpers';
import { XhsOneToOnePreview } from '../XhsOneToOnePreview';

type UiTaskStatus =
  | 'reviewing'
  | 'pending_dispatch'
  | 'pending'
  | 'rejected'
  | 'approved';

type StatusFilter = 'all' | UiTaskStatus;

interface UnifiedItem {
  key: string;
  kind: 'pending_dispatch' | 'micro_task';
  uiStatus: UiTaskStatus;
  priority: number;
  creatorId: string;
  dateStr: string;
  title: string;
  topicTitle: string;
  topic?: ContentTopic | null;
  task?: MicroTask | null;
}

interface UnifiedTaskCenterPanelProps {
  humanCreators: CreatorProfile[];
  creatorMap: Record<string, CreatorProfile>;
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  contentTopics: ContentTopic[];
  todayStr: string;
  tomorrowStr: string;
  initialTopicId?: string;
  onClearInitialTopic?: () => void;
  focusedTaskSignal?: { taskId: string; nonce: number } | null;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onContentTopicsChange?: (topics: ContentTopic[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onLearningSampleCountChange?: (count: number) => void;
  onOpenXhsPost: (creatorId: string, post?: DailyXhsPost | null) => void;
  onRefresh?: () => void;
  lastSyncedAt?: string;
  lightboxOpen?: boolean;
  onZoomImage: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

const STATUS_META: Record<
  UiTaskStatus,
  { label: string; badgeClass: string; dotClass: string; priority: number }
> = {
  reviewing: {
    label: '待审核',
    badgeClass: 'bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3]',
    dotClass: 'bg-[#E11D48]',
    priority: 1,
  },
  pending_dispatch: {
    label: '待派发',
    badgeClass: 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]',
    dotClass: 'bg-[#2563EB]',
    priority: 2,
  },
  pending: {
    label: '待提交',
    badgeClass: 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]',
    dotClass: 'bg-[#D97706]',
    priority: 3,
  },
  rejected: {
    label: '已打回',
    badgeClass: 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]',
    dotClass: 'bg-[#DC2626]',
    priority: 4,
  },
  approved: {
    label: '已过审',
    badgeClass: 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]',
    dotClass: 'bg-[#059669]',
    priority: 5,
  },
};

function isEditableFocused() {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

export const UnifiedTaskCenterPanel: React.FC<UnifiedTaskCenterPanelProps> = ({
  humanCreators,
  creatorMap,
  microTasks,
  xhsPosts,
  contentTopics,
  todayStr,
  tomorrowStr,
  initialTopicId = '',
  onClearInitialTopic,
  focusedTaskSignal,
  onMicroTasksChange,
  onXhsPostsChange,
  onContentTopicsChange,
  onCreatorsChange,
  onLearningSampleCountChange,
  onOpenXhsPost,
  onRefresh,
  lastSyncedAt,
  lightboxOpen = false,
  onZoomImage,
  onNotify,
}) => {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [creatorFilter, setCreatorFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeKey, setActiveKey] = useState<string>('');
  const [showPhonePreview, setShowPhonePreview] = useState(false);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [consistencyStats, setConsistencyStats] = useState<ReviewConsistencyStats | null>(null);

  // AI Material module state (default expanded, cache-first, editable + conversational AI revision)
  const [collapsedResearchMap, setCollapsedResearchMap] = useState<Record<string, boolean>>({});
  const [researchFeedbackMap, setResearchFeedbackMap] = useState<Record<string, string>>({});
  const [runningResearchTaskId, setRunningResearchTaskId] = useState<string | null>(null);
  const [editingResearchTaskId, setEditingResearchTaskId] = useState<string | null>(null);
  const [editingResearchDraft, setEditingResearchDraft] = useState('');
  const [savingResearchEdit, setSavingResearchEdit] = useState(false);
  const [researchErrorMap, setResearchErrorMap] = useState<Record<string, string>>({});
  const autoResearchTriggeredRef = useRef<Set<string>>(new Set());

  // Review state (100% parity with original ReviewCenterPanel)
  const [reviewVerdictMap, setReviewVerdictMap] = useState<Record<string, 'approve' | 'reject'>>({});
  const [rejectTips, setRejectTips] = useState<Record<string, string>>({});
  const [reviewAudioUrls, setReviewAudioUrls] = useState<Record<string, string>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [runningPreReviewId, setRunningPreReviewId] = useState<string | null>(null);
  const [recordingTaskId, setRecordingTaskId] = useState<string | null>(null);
  const [uploadingVoiceTaskId, setUploadingVoiceTaskId] = useState<string | null>(null);
  const aiPrefilledRef = useRef<Set<string>>(new Set());
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechCapturedRef = useRef(false);
  const activeVoiceSessionRef = useRef(0);
  const recordingTaskIdRef = useRef<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  recordingTaskIdRef.current = recordingTaskId;

  // Dispatch state (for pending_dispatch adopted topics)
  const [dispatchDateMode, setDispatchDateMode] = useState<'today' | 'tomorrow'>('today');
  const [planFormat, setPlanFormat] = useState<'image_post' | 'video_script'>('image_post');
  const [orchestrationPlan, setOrchestrationPlan] = useState<TaskOrchestrationPlan | null>(null);
  const [aiOriginalSnapshot, setAiOriginalSnapshot] = useState<Record<string, any> | null>(null);
  const [suggestingPlan, setSuggestingPlan] = useState(false);
  const [suggestError, setSuggestError] = useState('');
  const [submittingPlan, setSubmittingPlan] = useState(false);
  const [skippingTaskGenerating, setSkippingTaskGenerating] = useState(false);
  const [isEditingDispatch, setIsEditingDispatch] = useState(false);
  const [showGoalDetail, setShowGoalDetail] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftAngle, setDraftAngle] = useState('');
  const [draftCoverDir, setDraftCoverDir] = useState('');
  const [draftOutlineText, setDraftOutlineText] = useState('');
  const [draftCriteria, setDraftCriteria] = useState<TaskAcceptanceCriterion[]>([]);
  const [draftTaskTitle, setDraftTaskTitle] = useState('');
  const [draftTaskInstruction, setDraftTaskInstruction] = useState('');
  const [draftRequireImage, setDraftRequireImage] = useState(true);
  const [draftMinImages, setDraftMinImages] = useState(1);
  const [draftRequireTextOrVoice, setDraftRequireTextOrVoice] = useState(true);
  const [draftRewardTokens, setDraftRewardTokens] = useState(35);
  const [draftProductionSpec, setDraftProductionSpec] = useState<ProductionSpec | null>(null);
  const [draftStyleCandidates, setDraftStyleCandidates] = useState<StyleBlueprintCandidate[]>([]);
  const [draftExampleText, setDraftExampleText] = useState('');
  const [draftExampleImageUrls, setDraftExampleImageUrls] = useState<string[]>([]);
  const [uploadingExampleImg, setUploadingExampleImg] = useState(false);
  const suggestSeqRef = useRef(0);
  const autoTriggeredTopicRef = useRef('');

  // Pending task edit state
  const [editingPendingTaskId, setEditingPendingTaskId] = useState<string | null>(null);
  const [editPendingTitle, setEditPendingTitle] = useState('');
  const [editPendingInstruction, setEditPendingInstruction] = useState('');
  const [editPendingReward, setEditPendingReward] = useState(35);
  const [savingPendingEdit, setSavingPendingEdit] = useState(false);
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);

  const topicMap = useMemo(() => {
    const map: Record<string, ContentTopic> = {};
    for (const t of contentTopics) map[t.id] = t;
    return map;
  }, [contentTopics]);

  const loadConsistencyStats = useCallback(() => {
    api
      .adminGetReviewConsistencyStats()
      .then((res) => {
        if (res?.stats) setConsistencyStats(res.stats);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadConsistencyStats();
  }, [loadConsistencyStats]);

  // Unified list: pending_dispatch adopted topics + all non-persona MicroTasks
  const allUnifiedItems = useMemo<UnifiedItem[]>(() => {
    const items: UnifiedItem[] = [];
    const activeTaskTopicIds = new Set<string>();
    for (const mt of microTasks) {
      if (mt.taskKind === 'persona_discovery') continue;
      if (mt.topicId && mt.status !== 'rejected' && mt.status !== 'skipped') {
        activeTaskTopicIds.add(mt.topicId);
      }
      let uiStatus: UiTaskStatus = 'pending';
      if (mt.status === 'reviewing') uiStatus = 'reviewing';
      else if (mt.status === 'pending') uiStatus = 'pending';
      else if (mt.status === 'rejected') uiStatus = 'rejected';
      else if (mt.status === 'approved') uiStatus = 'approved';
      else continue; // skip 'skipped'
      const linkedTopic = mt.topicId ? topicMap[mt.topicId] || null : null;
      items.push({
        key: `task:${mt.id}`,
        kind: 'micro_task',
        uiStatus,
        priority: STATUS_META[uiStatus].priority,
        creatorId: mt.creatorId,
        dateStr: mt.dateStr || '',
        title: mt.title,
        topicTitle: linkedTopic?.title || mt.briefContextForCreator?.topicTitle || '',
        topic: linkedTopic,
        task: mt,
      });
    }

    for (const tp of contentTopics) {
      if (tp.status !== 'selected' && tp.status !== 'in_progress') continue;
      if (activeTaskTopicIds.has(tp.id)) continue;
      items.push({
        key: `topic:${tp.id}`,
        kind: 'pending_dispatch',
        uiStatus: 'pending_dispatch',
        priority: STATUS_META.pending_dispatch.priority,
        creatorId: tp.creatorId,
        dateStr: todayStr,
        title: tp.suggestedTitleHook || tp.title,
        topicTitle: tp.title,
        topic: tp,
        task: null,
      });
    }

    items.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const dc = String(b.dateStr || '').localeCompare(String(a.dateStr || ''));
      if (dc !== 0) return dc;
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN');
    });
    return items;
  }, [microTasks, contentTopics, topicMap, todayStr]);

  const counts = useMemo(() => {
    const base =
      creatorFilter === 'all'
        ? allUnifiedItems
        : allUnifiedItems.filter((it) => it.creatorId === creatorFilter);
    return {
      all: base.length,
      reviewing: base.filter((it) => it.uiStatus === 'reviewing').length,
      pending_dispatch: base.filter((it) => it.uiStatus === 'pending_dispatch').length,
      pending: base.filter((it) => it.uiStatus === 'pending').length,
      rejected: base.filter((it) => it.uiStatus === 'rejected').length,
      approved: base.filter((it) => it.uiStatus === 'approved').length,
    };
  }, [allUnifiedItems, creatorFilter]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allUnifiedItems.filter((it) => {
      if (creatorFilter !== 'all' && it.creatorId !== creatorFilter) return false;
      if (statusFilter !== 'all' && it.uiStatus !== statusFilter) return false;
      if (q) {
        const cname = (creatorMap[it.creatorId]?.name || '').toLowerCase();
        if (
          !it.title.toLowerCase().includes(q) &&
          !it.topicTitle.toLowerCase().includes(q) &&
          !cname.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [allUnifiedItems, creatorFilter, statusFilter, searchQuery, creatorMap]);

  // Honor external jumps: initialTopicId (from TopicCenter) or focusedTaskSignal (from NoteCenter)
  useEffect(() => {
    if (!initialTopicId) return;
    const targetKey = `topic:${initialTopicId}`;
    const exists = allUnifiedItems.find((it) => it.key === targetKey);
    if (exists) {
      setStatusFilter('all');
      setCreatorFilter('all');
      setActiveKey(targetKey);
      onClearInitialTopic?.();
    }
  }, [initialTopicId, allUnifiedItems, onClearInitialTopic]);

  const lastFocusedNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!focusedTaskSignal || lastFocusedNonceRef.current === focusedTaskSignal.nonce) return;
    lastFocusedNonceRef.current = focusedTaskSignal.nonce;
    const targetKey = `task:${focusedTaskSignal.taskId}`;
    const exists = allUnifiedItems.find((it) => it.key === targetKey);
    if (exists) {
      setStatusFilter('all');
      setCreatorFilter('all');
      setActiveKey(targetKey);
    }
  }, [focusedTaskSignal, allUnifiedItems]);

  // Keep active selection valid
  useEffect(() => {
    if (visibleItems.length === 0) {
      if (activeKey) setActiveKey('');
      return;
    }
    if (!visibleItems.some((it) => it.key === activeKey)) {
      setActiveKey(visibleItems[0].key);
    }
  }, [visibleItems, activeKey]);

  const activeIndex = visibleItems.findIndex((it) => it.key === activeKey);
  const activeItem = activeIndex >= 0 ? visibleItems[activeIndex] : null;
  const activeTask = activeItem?.task || null;
  const activeTopic = activeItem?.topic || null;
  const activeCreator = activeItem ? creatorMap[activeItem.creatorId] || null : null;

  useEffect(() => {
    setActiveSlideIndex(0);
    setEditingPendingTaskId(null);
    if (audioPlayerRef.current) {
      audioPlayerRef.current.playbackRate = playbackRate;
    }
  }, [activeKey, playbackRate]);

  // Auto-prefill AI pre-review verdict & reject reason once per submission round
  useEffect(() => {
    if (!activeTask || activeTask.status !== 'reviewing') return;
    const pr = activeTask.aiPreReview;
    if (!pr || pr.status !== 'ready') return;
    const key = `${activeTask.id}::${activeTask.submission?.submittedAt || ''}::${pr.generatedAt || ''}`;
    if (aiPrefilledRef.current.has(key)) return;
    aiPrefilledRef.current.add(key);
    setReviewVerdictMap((prev) => ({
      ...prev,
      [activeTask.id]: pr.suggestedDecision === 'reject' ? 'reject' : 'approve',
    }));
    if (pr.suggestedDecision === 'reject' && pr.opinion) {
      setRejectTips((prev) => {
        if (String(prev[activeTask.id] || '').trim()) return prev;
        return { ...prev, [activeTask.id]: pr.opinion };
      });
    }
  }, [
    activeTask?.id,
    activeTask?.status,
    activeTask?.submission?.submittedAt,
    activeTask?.aiPreReview?.status,
    activeTask?.aiPreReview?.suggestedDecision,
    activeTask?.aiPreReview?.opinion,
    activeTask?.aiPreReview?.generatedAt,
  ]);

  // Auto-orchestrate dispatch draft when selecting a pending_dispatch topic
  const runSuggestDispatch = useCallback(
    async (topic: ContentTopic, fmt: 'image_post' | 'video_script', forceRefresh = false) => {
      const seq = ++suggestSeqRef.current;
      setSuggestingPlan(true);
      setSuggestError('');
      try {
        const res = await api.adminSuggestTopicContentPlan(topic.id, {
          contentFormat: fmt,
          forceRefresh,
        });
        if (seq !== suggestSeqRef.current) return;
        const plan = res.suggestion;
        setOrchestrationPlan(plan);
        setAiOriginalSnapshot({
          titleDraft: plan.titleDraft,
          angle: plan.angle,
          outlinePoints: plan.outlinePoints,
          coverDirection: plan.coverDirection,
          taskTitle: plan.taskTitle,
          taskInstruction: plan.taskInstruction,
          acceptanceCriteria: plan.acceptanceCriteria,
          orchestratedSteps: plan.orchestratedSteps,
        });
        setDraftTitle(plan.titleDraft || topic.suggestedTitleHook || topic.title.slice(0, 20));
        setDraftAngle(plan.angle || topic.summary || '');
        setDraftCoverDir(plan.coverDirection || '');
        setDraftOutlineText((plan.outlinePoints || []).join('\n'));
        setDraftCriteria(Array.isArray(plan.acceptanceCriteria) ? plan.acceptanceCriteria : []);
        setDraftTaskTitle(plan.taskTitle || `围绕「${topic.title.slice(0, 14)}」采集素材`);
        setDraftTaskInstruction(plan.taskInstruction || '');
        setDraftRequireImage(Boolean(plan.requireImage));
        setDraftMinImages(Math.max(1, Number(plan.minImages || 1)));
        setDraftRequireTextOrVoice(Boolean(plan.requireTextOrVoice));
        setDraftRewardTokens(Number(plan.rewardTokens || (topic.isAd ? 50 : 35)));
        setDraftProductionSpec(plan.productionSpec || null);
        setDraftStyleCandidates(Array.isArray(plan.styleCandidatesPlan) ? plan.styleCandidatesPlan : []);
      } catch (err: any) {
        if (seq !== suggestSeqRef.current) return;
        setSuggestError(err?.message || '自动生成任务建议失败，可手动点击重试');
      } finally {
        if (seq === suggestSeqRef.current) setSuggestingPlan(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeItem?.kind !== 'pending_dispatch' || !activeTopic) return;
    const key = `${activeTopic.id}:${planFormat}`;
    if (autoTriggeredTopicRef.current === key) return;
    autoTriggeredTopicRef.current = key;
    setIsEditingDispatch(false);
    setShowGoalDetail(false);
    setDraftExampleText('');
    setDraftExampleImageUrls([]);
    void runSuggestDispatch(activeTopic, planFormat, false);
  }, [activeItem?.kind, activeTopic, planFormat, runSuggestDispatch]);

  const stopVoiceFeedback = (discard = false) => {
    activeVoiceSessionRef.current += 1;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        if (discard) audioChunksRef.current = [];
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setRecordingTaskId(null);
  };

  const toggleVoiceFeedback = async (taskId: string) => {
    if (recordingTaskIdRef.current === taskId) {
      stopVoiceFeedback(false);
      return;
    }
    stopVoiceFeedback(true);
    const sessionId = activeVoiceSessionRef.current;
    speechCapturedRef.current = false;
    let startedAny = false;

    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'zh-CN';
        rec.continuous = true;
        rec.interimResults = false;
        rec.onresult = (ev: any) => {
          if (sessionId !== activeVoiceSessionRef.current) return;
          let added = '';
          for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
            if (ev.results[i].isFinal) added += ev.results[i][0]?.transcript || '';
          }
          const clean = cleanChineseSpeech(added);
          if (clean) {
            speechCapturedRef.current = true;
            setRejectTips((prev) => {
              const old = cleanChineseSpeech(prev[taskId] || '');
              return { ...prev, [taskId]: cleanChineseSpeech(old ? `${old}${clean}` : clean) };
            });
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
        if (sessionId !== activeVoiceSessionRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;
        const recorder = new MediaRecorder(stream);
        audioChunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
          mediaRecorderRef.current = null;
          const chunks = audioChunksRef.current;
          audioChunksRef.current = [];
          if (sessionId !== activeVoiceSessionRef.current || !chunks.length) return;
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          setUploadingVoiceTaskId(taskId);
          try {
            const base64Data = await blobToBase64(blob);
            const up = await api.adminUploadAudio({
              base64Data,
              filename: `review-${taskId}.webm`,
              mimeType: 'audio/webm',
            });
            if (sessionId !== activeVoiceSessionRef.current) return;
            setReviewAudioUrls((prev) => ({ ...prev, [taskId]: up.url }));
            if (up.transcript && !speechCapturedRef.current) {
              const clean = cleanChineseSpeech(up.transcript);
              setRejectTips((prev) => {
                const old = cleanChineseSpeech(prev[taskId] || '');
                return { ...prev, [taskId]: cleanChineseSpeech(old ? `${old}${clean}` : clean) };
              });
            }
            onNotify('审核语音已保存并留档');
          } catch (err: any) {
            onNotify(err?.message || '审核语音上传失败');
          } finally {
            setUploadingVoiceTaskId((prev) => (prev === taskId ? null : prev));
          }
        };
        recorder.start();
        mediaRecorderRef.current = recorder;
        startedAny = true;
      } catch {
        // ignore mic permission error if speech already started
      }
    }

    if (!startedAny) {
      onNotify('当前浏览器不支持语音录入，请直接打字输入理由');
      return;
    }
    setRecordingTaskId(taskId);
    onNotify('正在录音，说完点击「停止录音」');
  };

  const handleAutoGenerateResearchIfMissing = useCallback(
    async (taskId: string, forceRetry = false) => {
      if (forceRetry) {
        autoResearchTriggeredRef.current.add(taskId);
      }
      setResearchErrorMap((prev) => {
        if (!prev[taskId]) return prev;
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
      setRunningResearchTaskId(taskId);
      try {
        const res = await api.adminRegenerateTaskResearchMaterial(taskId, {
          ifMissingOnly: true,
        });
        if (Array.isArray(res.microTasks)) onMicroTasksChange(res.microTasks);
      } catch (err: any) {
        setResearchErrorMap((prev) => ({
          ...prev,
          [taskId]: err?.message || '自动生成 AI 素材失败，可点击重试',
        }));
      } finally {
        setRunningResearchTaskId((prev) => (prev === taskId ? null : prev));
      }
    },
    [onMicroTasksChange]
  );

  // Clear manual edit draft when switching tasks
  useEffect(() => {
    setEditingResearchTaskId(null);
    setEditingResearchDraft('');
  }, [activeTask?.id]);

  // Cache-first auto-generation: only run once if stored aiContentMaterial is missing
  useEffect(() => {
    if (!activeTask) return;
    if (String(activeTask.aiContentMaterial?.fullResearchText || '').trim()) return;
    if (activeTask.aiContentMaterial?.status === 'generating') return;
    if (autoResearchTriggeredRef.current.has(activeTask.id)) return;
    autoResearchTriggeredRef.current.add(activeTask.id);
    void handleAutoGenerateResearchIfMissing(activeTask.id);
  }, [
    activeTask?.id,
    activeTask?.aiContentMaterial?.fullResearchText,
    activeTask?.aiContentMaterial?.status,
    handleAutoGenerateResearchIfMissing,
  ]);

  const handleRegenerateResearch = async (taskId: string) => {
    const instruction = (researchFeedbackMap[taskId] || '').trim();
    if (!instruction) return;
    setResearchErrorMap((prev) => {
      if (!prev[taskId]) return prev;
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
    setRunningResearchTaskId(taskId);
    try {
      const res = await api.adminRegenerateTaskResearchMaterial(taskId, { instruction });
      if (Array.isArray(res.microTasks)) onMicroTasksChange(res.microTasks);
      setResearchFeedbackMap((prev) => ({ ...prev, [taskId]: '' }));
      setCollapsedResearchMap((prev) => ({ ...prev, [taskId]: false }));
      onNotify(`已按你的要求更新 AI 素材（v${res.aiContentMaterial.version}）`);
    } catch (err: any) {
      onNotify(err?.message || 'AI 素材修改失败');
    } finally {
      setRunningResearchTaskId((prev) => (prev === taskId ? null : prev));
    }
  };

  const handleSaveManualResearchEdit = async (taskId: string) => {
    const text = editingResearchDraft.trim();
    if (!text) {
      onNotify('素材内容不能为空');
      return;
    }
    setSavingResearchEdit(true);
    try {
      const res = await api.adminUpdateTaskResearchMaterial(taskId, {
        fullResearchText: text,
      });
      if (Array.isArray(res.microTasks)) onMicroTasksChange(res.microTasks);
      setEditingResearchTaskId(null);
      setEditingResearchDraft('');
      onNotify(`已保存修订后的 AI 素材（v${res.aiContentMaterial.version}）`);
    } catch (err: any) {
      onNotify(err?.message || '保存 AI 素材失败');
    } finally {
      setSavingResearchEdit(false);
    }
  };

  const handleRunManualPreReview = async (taskId: string) => {
    setRunningPreReviewId(taskId);
    try {
      const res = await api.adminRunTaskAiPreReview(taskId);
      onMicroTasksChange(res.microTasks);
      const pr = res.task?.aiPreReview;
      if (pr) {
        setReviewVerdictMap((prev) => ({
          ...prev,
          [taskId]: pr.suggestedDecision === 'reject' ? 'reject' : 'approve',
        }));
        if (pr.suggestedDecision === 'reject' && pr.opinion) {
          setRejectTips((prev) => ({ ...prev, [taskId]: pr.opinion }));
        }
      }
      onNotify(
        pr?.suggestedDecision === 'approve'
          ? 'AI 预审完成：建议通过（已预选，请一眼复核画面）'
          : 'AI 预审完成：建议不通过（理由已自动填入批注框）'
      );
    } catch (err: any) {
      onNotify(err?.message || '触发 AI 预审失败');
    } finally {
      setRunningPreReviewId(null);
    }
  };

  const handleDecideTask = useCallback(
    async (taskId: string, decision: 'approve' | 'reject') => {
      if (recordingTaskIdRef.current === taskId) stopVoiceFeedback(true);
      const feedbackText = cleanChineseSpeech(rejectTips[taskId] || '');
      const feedbackAudioUrl = reviewAudioUrls[taskId] || undefined;
      if (decision === 'reject' && !feedbackText) {
        onNotify('打回时请先输入或语音说出「未通过的理由」');
        document.getElementById(`unified-reject-${taskId}`)?.focus();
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
        if (res.consistencyStats) setConsistencyStats(res.consistencyStats);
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
        onNotify(
          decision === 'approve'
            ? res.generatedPost
              ? '验收通过！已进入「笔记中心」并启动 AI 笔记主笔与视觉导演生成成稿'
              : '验收通过，积分已发放'
            : '已打回重做，修改意见已同步给博主'
        );
      } catch (err: any) {
        onNotify(err?.message || '审核提交失败');
      } finally {
        setReviewingId(null);
      }
    },
    [
      rejectTips,
      reviewAudioUrls,
      onMicroTasksChange,
      onCreatorsChange,
      onXhsPostsChange,
      onLearningSampleCountChange,
      onNotify,
    ]
  );

  const handleResetTaskToPending = async (taskId: string) => {
    try {
      const res = await api.opsReviewDecideTask(taskId, { decision: 'reset_pending', source: 'web' });
      if (res.microTasks) onMicroTasksChange(res.microTasks);
      if (res.xhsPosts) onXhsPostsChange(res.xhsPosts);
      if (res.creators) onCreatorsChange(res.creators);
      onNotify('已撤回至「待审核」');
    } catch (err: any) {
      onNotify(err?.message || '撤回失败');
    }
  };

  const handleUploadExampleImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploadingExampleImg(true);
    try {
      const uploaded: string[] = [];
      for (const f of files.slice(0, Math.max(0, 3 - draftExampleImageUrls.length))) {
        const b64 = await fileToBase64(f);
        const res = await api.adminUploadImage({ base64Data: b64, filename: f.name });
        uploaded.push(res.url);
      }
      setDraftExampleImageUrls((prev) => [...prev, ...uploaded].slice(0, 3));
      onNotify(`已上传 ${uploaded.length} 张参考示例图`);
    } catch (err: any) {
      onNotify(err?.message || '上传示例图失败');
    } finally {
      setUploadingExampleImg(false);
      e.target.value = '';
    }
  };

  const handleConfirmDispatch = async () => {
    if (!activeTopic || !orchestrationPlan) return;
    if (!draftTaskTitle.trim() || !draftTaskInstruction.trim()) {
      onNotify('任务标题和执行指引不能为空');
      return;
    }
    setSubmittingPlan(true);
    try {
      const outlinePoints = draftOutlineText
        .split('\n')
        .map((s) => s.replace(/^[-·•\d.、\s]+/, '').trim())
        .filter(Boolean);
      const res = await api.adminPlanPostFromTopic(activeTopic.id, {
        dateStr: dispatchDateMode === 'tomorrow' ? tomorrowStr : todayStr,
        contentFormat: planFormat,
        title: draftTitle.trim() || activeTopic.suggestedTitleHook || activeTopic.title.slice(0, 20),
        contentPlan: {
          angle: draftAngle.trim() || activeTopic.summary || activeTopic.title,
          outlinePoints: outlinePoints.length > 0 ? outlinePoints : [activeTopic.title],
          coverDirection: draftCoverDir.trim() || undefined,
          targetStyleBlogger: orchestrationPlan.targetStyleBlogger,
          targetKeywords: orchestrationPlan.targetKeywords,
          ...(draftStyleCandidates.length > 0 ? { styleCandidatesPlan: draftStyleCandidates } : {}),
        },
        needTask: true,
        enforceOneToOne: true,
        taskTitle: draftTaskTitle.trim(),
        taskInstruction: draftTaskInstruction.trim(),
        requireImage: draftRequireImage,
        minImages: draftRequireImage ? Math.max(1, draftMinImages) : 0,
        requireTextOrVoice: draftRequireTextOrVoice,
        rewardTokens: draftRewardTokens,
        ...(draftProductionSpec ? { productionSpec: draftProductionSpec, anchorLevelOverride: draftProductionSpec.anchorLevel } : {}),
        examples:
          draftExampleText.trim() || draftExampleImageUrls.length > 0
            ? { text: draftExampleText.trim(), imageUrls: draftExampleImageUrls.slice(0, 3) }
            : undefined,
        orchestration: {
          contextSummary: orchestrationPlan.contextSummary,
          pastNotesUsed: orchestrationPlan.pastNotesUsed,
          boundariesApplied: orchestrationPlan.boundariesApplied,
          noteGoal: orchestrationPlan.noteGoal,
          gapAnalysis: orchestrationPlan.gapAnalysis,
          complexity: 'simple',
          complexityReason: '',
          acceptanceCriteria: draftCriteria.slice(0, 5),
          orchestratedSteps: [],
          usedLlm: orchestrationPlan.usedLlm,
          llmProvider: orchestrationPlan.llmProvider,
          ...(draftStyleCandidates.length > 0 ? { styleCandidatesPlan: draftStyleCandidates } : {}),
        },
        aiOriginalSnapshot: aiOriginalSnapshot || undefined,
      });
      if (res.contentTopics && onContentTopicsChange) onContentTopicsChange(res.contentTopics);
      if (res.xhsPosts && onXhsPostsChange) onXhsPostsChange(res.xhsPosts);
      if (res.microTasks) onMicroTasksChange(res.microTasks);
      setIsEditingDispatch(false);
      if (res.task?.id) setActiveKey(`task:${res.task.id}`);
      onNotify(`已派发任务给「${creatorMap[activeTopic.creatorId]?.name || '博主'}」，并同步启动 AI 内容研究员生成深度底稿`);
    } catch (err: any) {
      onNotify(err?.message || '确认派发失败');
    } finally {
      setSubmittingPlan(false);
    }
  };

  const handleSkipTaskGeneratePost = async () => {
    if (!activeTopic) return;
    setSkippingTaskGenerating(true);
    try {
      const outlinePoints = draftOutlineText
        .split('\n')
        .map((s) => s.replace(/^[-·•\d.、\s]+/, '').trim())
        .filter(Boolean);
      const res = await api.adminPlanPostFromTopic(activeTopic.id, {
        dateStr: dispatchDateMode === 'tomorrow' ? tomorrowStr : todayStr,
        contentFormat: planFormat,
        title: draftTitle.trim() || activeTopic.suggestedTitleHook || activeTopic.title.slice(0, 20),
        contentPlan: {
          angle: draftAngle.trim() || activeTopic.summary || activeTopic.title,
          outlinePoints: outlinePoints.length > 0 ? outlinePoints : [activeTopic.title],
          coverDirection: draftCoverDir.trim() || undefined,
          targetStyleBlogger: orchestrationPlan?.targetStyleBlogger,
          targetKeywords: orchestrationPlan?.targetKeywords,
          ...(draftStyleCandidates.length > 0 ? { styleCandidatesPlan: draftStyleCandidates } : {}),
        },
        needTask: false,
        enforceOneToOne: false,
        generateDraftNow: true,
      });
      if (res.contentTopics && onContentTopicsChange) onContentTopicsChange(res.contentTopics);
      if (res.xhsPosts && onXhsPostsChange) onXhsPostsChange(res.xhsPosts);
      if (res.microTasks) onMicroTasksChange(res.microTasks);
      setIsEditingDispatch(false);
      onNotify('已跳过任务直接生成笔记草稿，正在跳转到笔记中心…');
      onOpenXhsPost(activeTopic.creatorId, res.post);
    } catch (err: any) {
      onNotify(err?.message || '免任务直接生成笔记失败');
    } finally {
      setSkippingTaskGenerating(false);
    }
  };

  const handleSavePendingEdit = async (mt: MicroTask) => {
    setSavingPendingEdit(true);
    try {
      const res = await api.adminUpdateMicroTask(mt.id, {
        title: editPendingTitle.trim(),
        instruction: editPendingInstruction.trim(),
        rewardTokens: editPendingReward,
      });
      onMicroTasksChange(res.microTasks);
      setEditingPendingTaskId(null);
      onNotify('已更新待提交任务');
    } catch (err: any) {
      onNotify(err?.message || '更新任务失败');
    } finally {
      setSavingPendingEdit(false);
    }
  };

  const handleDeletePendingTask = async (mt: MicroTask) => {
    setDeletingTaskId(mt.id);
    try {
      const res = await api.adminDeleteMicroTask(mt.id);
      onMicroTasksChange(res.microTasks);
      if (res.xhsPosts) onXhsPostsChange(res.xhsPosts);
      if (res.contentTopics && onContentTopicsChange) onContentTopicsChange(res.contentTopics);
      onNotify('已删除该待做任务，关联选题已恢复「待派发」');
    } catch (err: any) {
      onNotify(err?.message || '删除任务失败');
    } finally {
      setDeletingTaskId(null);
    }
  };

  // Keyboard navigation (J/K switch, R focus reject reason, Enter approve when safe)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (lightboxOpen || e.metaKey || e.ctrlKey || e.altKey || isEditableFocused()) return;
      const k = e.key.toLowerCase();
      if (k === 'j' && activeIndex >= 0 && activeIndex < visibleItems.length - 1) {
        e.preventDefault();
        setActiveKey(visibleItems[activeIndex + 1].key);
      } else if (k === 'k' && activeIndex > 0) {
        e.preventDefault();
        setActiveKey(visibleItems[activeIndex - 1].key);
      } else if (k === 'r' && activeTask?.status === 'reviewing') {
        e.preventDefault();
        document.getElementById(`unified-reject-${activeTask.id}`)?.focus();
      } else if (
        e.key === 'Enter' &&
        activeTask?.status === 'reviewing' &&
        !reviewingId &&
        (reviewVerdictMap[activeTask.id] || 'approve') === 'approve' &&
        !(rejectTips[activeTask.id] || '').trim()
      ) {
        e.preventDefault();
        void handleDecideTask(activeTask.id, 'approve');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen, activeIndex, visibleItems, activeTask, reviewingId, reviewVerdictMap, rejectTips, handleDecideTask]);

  const riskWords = useMemo(() => {
    const sub = activeTask?.submission;
    if (!sub) return [];
    const txt = `${sub.inputText || ''} ${sub.asrTranscript || ''}`.trim();
    return txt ? detectXhsForbiddenWords(txt, []) : [];
  }, [activeTask?.submission]);

  const linkedPostsForActive = useMemo(
    () => (activeTask ? findLinkedPostsForTask(activeTask, xhsPosts).filter((p) => p.publishStatus !== 'planned') : []),
    [activeTask, xhsPosts]
  );

  // Module 1 (Top): Full-width AI Material card (default expanded, collapsible, cache-first, editable + AI revision)
  const renderResearchTopCard = (mt: MicroTask) => {
    const mat = mt.aiContentMaterial;
    const isCollapsed = Boolean(collapsedResearchMap[mt.id]);
    const hasText = Boolean(String(mat?.fullResearchText || '').trim());
    const charCount = hasText ? [...(mat?.fullResearchText || '')].length : 0;
    const isGenerating = runningResearchTaskId === mt.id || mat?.status === 'generating';
    const isEditing = editingResearchTaskId === mt.id;
    const errMsg = researchErrorMap[mt.id] || '';
    const feedbackText = researchFeedbackMap[mt.id] || '';
    return (
      <section className="w-full rounded-[10px] border border-[#E2E8F0] bg-white p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[#4F46E5] shrink-0" />
            <span className="text-[14px] font-bold text-[#0F172A]">AI 素材</span>
            {hasText ? (
              <>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#EEF2FF] border border-[#C7D2FE] text-[#3730A3] text-[11px] font-semibold font-num">
                  v{mat?.version || 1} · {charCount} 字
                </span>
                <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] text-[#475569] text-[10.5px] font-medium">
                  {mat?.generatedBy === 'manual' ? '已手动编辑' : '已缓存'}
                </span>
              </>
            ) : isGenerating ? (
              <span className="px-2 py-0.5 rounded-[4px] bg-[#EEF2FF] text-[#4338CA] text-[11px] font-medium">
                自动生成中…
              </span>
            ) : errMsg ? (
              <span className="px-2 py-0.5 rounded-[4px] bg-[#FEF2F2] text-[#991B1B] text-[11px] font-medium">
                生成失败
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hasText && !isEditing && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => {
                  setEditingResearchTaskId(mt.id);
                  setEditingResearchDraft(mat?.fullResearchText || '');
                  setCollapsedResearchMap((prev) => ({ ...prev, [mt.id]: false }));
                }}
                className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Edit3 className="w-3.5 h-3.5" />
                编辑素材
              </button>
            )}
            {hasText && (
              <button
                type="button"
                onClick={() =>
                  setCollapsedResearchMap((prev) => ({ ...prev, [mt.id]: !isCollapsed }))
                }
                className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
              >
                {isCollapsed ? (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    展开
                  </>
                ) : (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    折叠
                  </>
                )}
              </button>
            )}
            {errMsg && !hasText && !isGenerating && (
              <button
                type="button"
                onClick={() => void handleAutoGenerateResearchIfMissing(mt.id, true)}
                className="ts-btn-primary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                重试生成
              </button>
            )}
          </div>
        </div>

        {isCollapsed && hasText ? (
          <p className="text-[12.5px] text-[#475569] line-clamp-1">
            {mat?.summary || mat?.fullResearchText}
          </p>
        ) : (
          <div className="space-y-3">
            {isGenerating && (
              <AiGeneratingBanner
                active
                title={hasText ? '正在按你的要求修改 AI 素材' : '正在自动生成本篇 AI 素材'}
                estimateText="预计约 40–70 秒"
                estimateSec={55}
                tone="indigo"
              />
            )}

            {errMsg && !hasText && !isGenerating && (
              <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#991B1B]">
                <span>{errMsg}</span>
                <button
                  type="button"
                  onClick={() => void handleAutoGenerateResearchIfMissing(mt.id, true)}
                  className="px-2.5 py-1 rounded-[5px] bg-white border border-[#FCA5A5] text-[#991B1B] text-[11.5px] font-medium cursor-pointer hover:bg-[#FEE2E2]"
                >
                  重试生成
                </button>
              </div>
            )}

            {isEditing ? (
              <div className="space-y-2.5">
                <textarea
                  rows={14}
                  value={editingResearchDraft}
                  onChange={(e) => setEditingResearchDraft(e.target.value)}
                  className="ts-input w-full p-3 text-[13px] leading-relaxed bg-white font-sans"
                  placeholder="可直接修改、删减或补充素材正文…"
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={savingResearchEdit}
                    onClick={() => {
                      setEditingResearchTaskId(null);
                      setEditingResearchDraft('');
                    }}
                    className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={savingResearchEdit || !editingResearchDraft.trim()}
                    onClick={() => void handleSaveManualResearchEdit(mt.id)}
                    className="ts-btn-accent px-4 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
                  >
                    {savingResearchEdit ? '保存中…' : '保存修改'}
                  </button>
                </div>
              </div>
            ) : hasText ? (
              <>
                {mat?.summary && (
                  <div className="rounded-[8px] border border-[#E0E7FF] bg-[#F5F7FF] px-3.5 py-2.5 text-[12.5px] text-[#1E1B4B] leading-relaxed">
                    {mat.summary}
                  </div>
                )}

                <div className="rounded-[8px] border border-[#E2E8F0] bg-[#FAFBFD] p-4 max-h-[420px] overflow-y-auto thin-scroll space-y-3 text-[13px] leading-relaxed text-[#1E293B]">
                  {Array.isArray(mat?.sections) && mat.sections.length > 0 ? (
                    mat.sections.map((sec, i) => (
                      <div key={`${sec.heading}-${i}`} className="space-y-1">
                        <div className="font-bold text-[#0F172A]">{sec.heading}</div>
                        <ul className="list-disc pl-5 space-y-1 text-[#334155]">
                          {sec.points.map((pt, j) => (
                            <li key={j}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                    ))
                  ) : (
                    <pre className="whitespace-pre-wrap font-sans text-[12.5px] text-[#334155]">
                      {mat?.fullResearchText}
                    </pre>
                  )}
                </div>

                {Array.isArray(mat?.revisionHistory) && mat.revisionHistory.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#64748B]">
                    <span className="font-medium text-[#475569]">最近记录：</span>
                    {mat.revisionHistory
                      .slice(-2)
                      .reverse()
                      .map((r) => (
                        <span key={r.id}>
                          v{r.version} · {r.at} · {r.actor}：{r.instruction}
                        </span>
                      ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F1F5F9]">
                  <input
                    value={feedbackText}
                    onChange={(e) =>
                      setResearchFeedbackMap((prev) => ({ ...prev, [mt.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && feedbackText.trim() && !isGenerating) {
                        e.preventDefault();
                        void handleRegenerateResearch(mt.id);
                      }
                    }}
                    placeholder="对这份素材有补充或调整需求？写清楚告诉 AI，例如：补充敏感肌建立耐受周期、删掉过长原理…"
                    className="ts-input flex-1 min-w-[220px] px-3 py-1.5 text-[12.5px] bg-white"
                  />
                  <AiEtaTag text="约 40–70 秒" />
                  <button
                    type="button"
                    disabled={isGenerating || !feedbackText.trim()}
                    onClick={() => void handleRegenerateResearch(mt.id)}
                    className="px-3.5 py-1.5 rounded-[6px] bg-[#4F46E5] text-white text-[12px] font-semibold cursor-pointer hover:bg-[#4338CA] disabled:opacity-45 shrink-0"
                  >
                    {isGenerating ? '修改中…' : '让 AI 继续改'}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen bg-[#F3F5F8]">
      {/* Unified Top Control Bar */}
      <header className="sticky top-0 z-20 px-4 py-2.5 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[15px] font-bold text-[#0F172A] mr-1">任务中心</h1>
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { k: 'all', label: `全部 (${counts.all})` },
                { k: 'reviewing', label: `待审核 (${counts.reviewing})` },
                { k: 'pending_dispatch', label: `待派发 (${counts.pending_dispatch})` },
                { k: 'pending', label: `待提交 (${counts.pending})` },
                { k: 'rejected', label: `已打回 (${counts.rejected})` },
                { k: 'approved', label: `已过审 (${counts.approved})` },
              ] as Array<{ k: StatusFilter; label: string }>
            ).map((pill) => (
              <button
                key={pill.k}
                type="button"
                onClick={() => setStatusFilter(pill.k)}
                className={`px-2.5 py-1 rounded-[6px] text-[12px] font-medium font-num cursor-pointer transition-colors ${
                  statusFilter === pill.k
                    ? 'bg-[#0F172A] text-white'
                    : 'bg-[#F3F5F8] text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {consistencyStats && consistencyStats.total > 0 && (
            <span className="hidden xl:inline-flex items-center px-2.5 py-1 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] text-[11.5px] text-[#334155] font-num">
              AI 预审一致率 {consistencyStats.agreementRate}%
            </span>
          )}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜任务/选题/博主…"
              className="ts-input pl-8 pr-2.5 py-1 text-[12px] bg-white w-[160px]"
            />
          </div>
          <select
            aria-label="筛选博主"
            value={creatorFilter}
            onChange={(e) => setCreatorFilter(e.target.value)}
            className="ts-input px-2 py-1 text-[12px] bg-white max-w-[140px]"
          >
            <option value="all">全部博主</option>
            {humanCreators.map((hc) => (
              <option key={hc.id} value={hc.id}>
                {hc.name}
              </option>
            ))}
          </select>
          {activeTask?.submission && (
            <button
              type="button"
              onClick={() => setShowPhonePreview((v) => !v)}
              className={`px-2.5 py-1 rounded-[5px] border text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                showPhonePreview
                  ? 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]'
                  : 'bg-white text-[#475569] border-[#E2E8F0] hover:text-[#0F172A]'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              手机预览
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              title={lastSyncedAt ? `上次同步：${lastSyncedAt}` : '刷新'}
              className="p-1.5 rounded-[5px] border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Main Split: Left Unified Task List + Right Single-Column Workbench */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Left Unified Task List */}
        <aside className="w-full lg:w-[310px] xl:w-[340px] shrink-0 border-b lg:border-b-0 lg:border-r border-[#E2E8F0] bg-white flex flex-col max-h-[260px] lg:max-h-[calc(100vh-53px)] overflow-y-auto thin-scroll">
          {visibleItems.length === 0 ? (
            <div className="p-6 text-center text-[12.5px] text-[#64748B]">
              当前筛选下暂无任务。可前往「选题中心」采纳新选题，或切换上方状态筛选。
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {visibleItems.map((it) => {
                const selected = it.key === activeKey;
                const meta = STATUS_META[it.uiStatus];
                const cr = creatorMap[it.creatorId];
                const hasResearch = Boolean(it.task?.aiContentMaterial?.fullResearchText);
                const rStatus = it.task?.aiContentMaterial?.status;
                return (
                  <button
                    key={it.key}
                    type="button"
                    onClick={() => setActiveKey(it.key)}
                    className={`w-full text-left px-3.5 py-3 transition-colors cursor-pointer space-y-1.5 ${
                      selected
                        ? 'bg-[#FFF1F2]/75 border-l-3 border-l-[#E11D48]'
                        : 'hover:bg-[#F8FAFC] border-l-3 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded-[4px] ${meta.badgeClass}`}>
                        {meta.label}
                      </span>
                      <span className="text-[11px] font-num text-[#64748B]">
                        {it.dateStr.slice(5)}
                      </span>
                    </div>
                    <div className="text-[13px] font-semibold text-[#0F172A] leading-snug line-clamp-2">
                      {it.title}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#64748B]">
                      <span className="truncate font-medium text-[#475569]">
                        {cr?.name || '未知博主'}
                        {it.task?.seqNo ? ` · 第 ${it.task.seqNo} 题` : ''}
                      </span>
                      {it.kind === 'micro_task' && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            hasResearch
                              ? 'bg-[#EEF2FF] text-[#4338CA]'
                              : rStatus === 'generating'
                                ? 'bg-[#F1F5F9] text-[#475569]'
                                : 'bg-[#F8FAFC] text-[#94A3B8]'
                          }`}
                        >
                          {hasResearch
                            ? `AI底稿 v${it.task?.aiContentMaterial?.version || 1}`
                            : rStatus === 'generating'
                              ? 'AI研究中…'
                              : '待研究'}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right Single-Column Top-to-Bottom Workbench */}
        <main className="flex-1 min-w-0 flex flex-col xl:flex-row">
          <div className="flex-1 min-w-0 p-4 lg:p-5 space-y-4 overflow-y-auto lg:max-h-[calc(100vh-53px)] thin-scroll">
            {!activeItem ? (
              <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-12 text-center text-[13px] text-[#64748B]">
                请在左侧选择一条任务查看详情或处理。
              </div>
            ) : activeItem.kind === 'pending_dispatch' && activeTopic ? (
              /* ======= DISPATCH WORKBENCH (待派发) ======= */
              <div className="w-full space-y-4">
                <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-[4px] ${STATUS_META.pending_dispatch.badgeClass}`}>
                        待派发
                      </span>
                      <span className="text-[12.5px] font-semibold text-[#334155]">
                        {activeCreator?.name || '博主'}
                      </span>
                      <span className="text-[11.5px] text-[#64748B]">· 严格 1 选题 = 1 任务 = 1 篇笔记</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex bg-[#F3F5F8] rounded-[5px] p-0.5 text-[11.5px]">
                        <button
                          type="button"
                          onClick={() => setDispatchDateMode('today')}
                          className={`px-2 py-0.5 rounded cursor-pointer ${dispatchDateMode === 'today' ? 'bg-white text-[#0F172A] font-semibold shadow-xs' : 'text-[#475569]'}`}
                        >
                          今日 ({todayStr.slice(5)})
                        </button>
                        <button
                          type="button"
                          onClick={() => setDispatchDateMode('tomorrow')}
                          className={`px-2 py-0.5 rounded cursor-pointer ${dispatchDateMode === 'tomorrow' ? 'bg-white text-[#0F172A] font-semibold shadow-xs' : 'text-[#475569]'}`}
                        >
                          次日 ({tomorrowStr.slice(5)})
                        </button>
                      </div>
                      <div className="inline-flex bg-[#F3F5F8] rounded-[5px] p-0.5 text-[11.5px]">
                        <button
                          type="button"
                          onClick={() => setPlanFormat('image_post')}
                          className={`px-2 py-0.5 rounded cursor-pointer ${planFormat === 'image_post' ? 'bg-white text-[#0F172A] font-semibold shadow-xs' : 'text-[#475569]'}`}
                        >
                          图文
                        </button>
                        <button
                          type="button"
                          onClick={() => setPlanFormat('video_script')}
                          className={`px-2 py-0.5 rounded cursor-pointer ${planFormat === 'video_script' ? 'bg-white text-[#0F172A] font-semibold shadow-xs' : 'text-[#475569]'}`}
                        >
                          口播
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold text-[#64748B] mb-0.5">所属已采纳选题</div>
                    <div className="text-[16px] font-bold text-[#0F172A]">{activeTopic.title}</div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowGoalDetail((v) => !v)}
                    className="text-[12px] text-[#4338CA] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    {showGoalDetail ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    {showGoalDetail ? '收起本篇笔记目标' : '查看本篇笔记目标'}
                  </button>
                  {showGoalDetail && (
                    <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[12px] text-[#334155] space-y-1">
                      <div><strong>角度：</strong>{draftAngle || activeTopic.summary || '待补充'}</div>
                      {draftOutlineText && (
                        <div><strong>要点：</strong>{draftOutlineText.split('\n').filter(Boolean).join('；')}</div>
                      )}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-bold text-[#0F172A]">给博主的任务</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FFF1F2] text-[#BE123C] font-semibold font-num">
                        +{draftRewardTokens} 积分 · {draftRequireImage ? `需实拍图 ≥ ${draftMinImages} 张` : '免传图'} · {draftRequireTextOrVoice ? '需语音或文字' : '可选文字'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={suggestingPlan}
                        onClick={() => void runSuggestDispatch(activeTopic, planFormat, true)}
                        className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${suggestingPlan ? 'animate-spin' : ''}`} />
                        重新拟定
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingDispatch((v) => !v)}
                        className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        {isEditingDispatch ? '完成编辑' : '修改'}
                      </button>
                    </div>
                  </div>

                  {suggestingPlan ? (
                    <AiGeneratingBanner
                      active={suggestingPlan}
                      title="AI 正在结合博主档案与本篇目标拟定采集任务"
                      estimateText="预计约 20–45 秒"
                      estimateSec={30}
                      tone="rose"
                    />
                  ) : suggestError ? (
                    <div className="p-3 rounded-[6px] bg-[#FEF2F2] border border-[#FECACA] text-[12px] text-[#991B1B]">
                      {suggestError}
                    </div>
                  ) : isEditingDispatch ? (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">任务标题</label>
                        <input
                          value={draftTaskTitle}
                          onChange={(e) => setDraftTaskTitle(e.target.value)}
                          className="ts-input w-full px-3 py-1.5 text-[13px] bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#475569] mb-1">给博主的执行说明</label>
                        <textarea
                          rows={4}
                          value={draftTaskInstruction}
                          onChange={(e) => setDraftTaskInstruction(e.target.value)}
                          className="ts-input w-full px-3 py-2 text-[13px] bg-white"
                        />
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[12px]">
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" checked={draftRequireImage} onChange={(e) => setDraftRequireImage(e.target.checked)} />
                          需要实拍图
                        </label>
                        <label className="flex items-center gap-1.5">
                          <span>积分</span>
                          <input
                            type="number"
                            min={5}
                            max={500}
                            value={draftRewardTokens}
                            onChange={(e) => setDraftRewardTokens(Number(e.target.value) || 35)}
                            className="ts-input w-20 px-2 py-1 text-[12px]"
                          />
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" checked={draftRequireTextOrVoice} onChange={(e) => setDraftRequireTextOrVoice(e.target.checked)} />
                          需语音或文字
                        </label>
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11.5px] text-[#475569]">
                          <span>参考示例图（最多 3 张）</span>
                          <label className="text-[#E11D48] font-medium cursor-pointer inline-flex items-center gap-1">
                            <ImagePlus className="w-3.5 h-3.5" />
                            {uploadingExampleImg ? '上传中…' : '上传示例图'}
                            <input type="file" accept="image/*" multiple className="hidden" onChange={handleUploadExampleImages} />
                          </label>
                        </div>
                        {draftExampleImageUrls.length > 0 && (
                          <div className="flex gap-2">
                            {draftExampleImageUrls.map((u, i) => (
                              <div key={u} className="relative">
                                <img src={u} alt={`示例 ${i + 1}`} className="w-16 h-16 object-cover rounded border border-[#E2E8F0]" />
                                <button
                                  type="button"
                                  onClick={() => setDraftExampleImageUrls((prev) => prev.filter((_, idx) => idx !== i))}
                                  className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#0F172A] text-white flex items-center justify-center cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-1.5">
                      <div className="text-[14.5px] font-bold text-[#0F172A]">{draftTaskTitle || '（正在拟定…）'}</div>
                      <p className="text-[13px] text-[#334155] leading-relaxed whitespace-pre-wrap">
                        {draftTaskInstruction}
                      </p>
                    </div>
                  )}

                  <div className="space-y-2.5 pt-2 border-t border-[#E2E8F0]">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[12px] text-[#4338CA] inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" />
                        派发后将同步启动「AI 内容研究员」生成深度底稿
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={submittingPlan || skippingTaskGenerating}
                          onClick={() => void handleSkipTaskGeneratePost()}
                          className="ts-btn-secondary px-4 py-2 text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {skippingTaskGenerating ? '生成中…' : '无需任务，直接生成笔记'}
                        </button>
                        <button
                          type="button"
                          disabled={submittingPlan || skippingTaskGenerating || suggestingPlan || !orchestrationPlan}
                          onClick={() => void handleConfirmDispatch()}
                          className="ts-btn-accent px-5 py-2 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {submittingPlan ? '派发中…' : '确认并派发给博主'}
                        </button>
                      </div>
                    </div>
                    <AiGeneratingBanner
                      compact
                      active={skippingTaskGenerating}
                      title="正在跳过任务直接生成笔记草稿"
                      estimateText="预计约 40–80 秒"
                      estimateSec={55}
                      tone="indigo"
                    />
                  </div>
                </div>
              </div>
            ) : activeTask && activeItem.uiStatus === 'pending' ? (
              /* ======= PENDING SUBMISSION WORKBENCH (待提交) ======= */
              <div className="w-full space-y-4">
                {renderResearchTopCard(activeTask)}
                <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-[4px] ${STATUS_META.pending.badgeClass}`}>
                        待博主提交
                      </span>
                      <span className="text-[12.5px] font-semibold text-[#334155]">
                        {activeCreator?.name || '博主'} · 第 {activeTask.seqNo} 题
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPendingTaskId(activeTask.id);
                          setEditPendingTitle(activeTask.title);
                          setEditPendingInstruction(activeTask.instruction);
                          setEditPendingReward(Number(activeTask.rewardTokens || 35));
                        }}
                        className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        修改任务
                      </button>
                      <button
                        type="button"
                        disabled={deletingTaskId === activeTask.id}
                        onClick={() => void handleDeletePendingTask(activeTask)}
                        className="px-2.5 py-1 rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                        {deletingTaskId === activeTask.id ? '撤销中…' : '撤销删除'}
                      </button>
                    </div>
                  </div>
                  {editingPendingTaskId === activeTask.id ? (
                    <div className="space-y-3">
                      <input
                        value={editPendingTitle}
                        onChange={(e) => setEditPendingTitle(e.target.value)}
                        className="ts-input w-full px-3 py-1.5 text-[13px]"
                      />
                      <textarea
                        rows={4}
                        value={editPendingInstruction}
                        onChange={(e) => setEditPendingInstruction(e.target.value)}
                        className="ts-input w-full px-3 py-2 text-[13px]"
                      />
                      <div className="flex items-center gap-2">
                        <span className="text-[12px] text-[#475569]">积分</span>
                        <input
                          type="number"
                          value={editPendingReward}
                          onChange={(e) => setEditPendingReward(Number(e.target.value) || 35)}
                          className="ts-input w-20 px-2 py-1 text-[12px]"
                        />
                        <button
                          type="button"
                          disabled={savingPendingEdit}
                          onClick={() => void handleSavePendingEdit(activeTask)}
                          className="ts-btn-accent px-4 py-1.5 text-[12px] cursor-pointer"
                        >
                          {savingPendingEdit ? '保存中…' : '保存'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPendingTaskId(null)}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <h2 className="text-[16px] font-bold text-[#0F172A]">{activeTask.title}</h2>
                      <p className="text-[13px] text-[#334155] leading-relaxed whitespace-pre-wrap">
                        {activeTask.instruction}
                      </p>
                      <div className="text-[11.5px] text-[#64748B] pt-2 border-t border-[#F1F5F9]">
                        已下发至博主小程序「今日任务」· 奖励 {activeTask.rewardTokens} 积分 · 等待博主回传素材后自动进入「待审核」
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : activeTask ? (
              /* ======= REVIEW / REJECTED / APPROVED WORKBENCH (单列上下结构) ======= */
              <div className="w-full space-y-4">
                {/* TOP: Compact AI Content Researcher Card */}
                {renderResearchTopCard(activeTask)}

                {/* BOTTOM: Full Human Review Workbench */}
                <section className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#F1F5F9]">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-[4px] ${STATUS_META[activeItem.uiStatus].badgeClass}`}>
                          {STATUS_META[activeItem.uiStatus].label}
                        </span>
                        <span className="text-[12.5px] font-semibold text-[#334155]">
                          {activeCreator?.name || '博主'} · 第 {activeTask.seqNo} 题
                        </span>
                        <span className="text-[11.5px] font-num text-[#64748B]">{activeTask.dateStr}</span>
                      </div>
                      <h2 className="text-[16px] font-bold text-[#0F172A]">{activeTask.title}</h2>
                      <p className="text-[12px] text-[#64748B] leading-relaxed">
                        派发要求：{activeTask.instruction}
                      </p>
                    </div>
                    {activeTask.status === 'approved' && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {linkedPostsForActive[0] && (
                          <button
                            type="button"
                            onClick={() => onOpenXhsPost(activeTask.creatorId, linkedPostsForActive[0])}
                            className="ts-btn-accent px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            前往笔记中心
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleResetTaskToPending(activeTask.id)}
                          className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          撤回待审
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Creator Submitted Photos + Voice */}
                  {activeTask.submission ? (
                    <div className="space-y-3">
                      {activeTask.submission.imageUrls?.length > 0 ? (
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                          {activeTask.submission.imageUrls.map((url, idx) => (
                            <div
                              key={`${url}-${idx}`}
                              onClick={() => {
                                setActiveSlideIndex(idx);
                                setShowPhonePreview(true);
                              }}
                              className={`relative aspect-[3/4] rounded-[6px] overflow-hidden border bg-[#F3F5F8] cursor-pointer ${
                                activeSlideIndex === idx ? 'border-2 border-[#E11D48]' : 'border-[#E2E8F0]'
                              }`}
                            >
                              <img src={url} alt={`实拍 ${idx + 1}`} className="w-full h-full object-cover" />
                              <span className="absolute top-1.5 left-1.5 bg-[#0F172A]/80 text-white text-[10px] font-num px-1.5 py-0.5 rounded">
                                图 {idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onZoomImage(activeTask.submission!.imageUrls, idx);
                                }}
                                className="absolute top-1.5 right-1.5 w-6 h-6 rounded bg-white/95 flex items-center justify-center cursor-pointer"
                              >
                                <ZoomIn className="w-3.5 h-3.5 text-[#0F172A]" />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="py-4 rounded-[6px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] text-center text-[12px] text-[#64748B]">
                          博主未上传实拍图片
                        </div>
                      )}

                      <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#0F172A] font-num">
                              {activeTask.submission.audioUrl
                                ? `原声语音 ${formatAudioClock(activeTask.submission.audioDurationSec)}`
                                : '文字提交'}
                            </span>
                            {activeTask.submission.audioUrl && (
                              <div className="inline-flex bg-white border border-[#E2E8F0] rounded p-0.5">
                                {([1, 1.5, 2] as const).map((r) => (
                                  <button
                                    key={r}
                                    type="button"
                                    onClick={() => setPlaybackRate(r)}
                                    className={`px-1.5 py-0.5 rounded text-[10.5px] font-num cursor-pointer ${
                                      playbackRate === r ? 'bg-[#0F172A] text-white' : 'text-[#475569]'
                                    }`}
                                  >
                                    {r.toFixed(1)}x
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded font-medium ${
                              riskWords.length === 0
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : 'bg-[#FFFBEB] text-[#92400E]'
                            }`}
                          >
                            {riskWords.length === 0 ? '未命中违禁词' : `风险词：${riskWords.slice(0, 3).join('、')}`}
                          </span>
                        </div>
                        {activeTask.submission.audioUrl && (
                          <audio
                            ref={audioPlayerRef}
                            controls
                            preload="metadata"
                            src={activeTask.submission.audioUrl}
                            onPlay={(e) => {
                              e.currentTarget.playbackRate = playbackRate;
                            }}
                            className="h-8 w-full"
                          />
                        )}
                        <p className="text-[13px] text-[#0F172A] leading-relaxed">
                          {activeTask.submission.inputText || activeTask.submission.asrTranscript || '（未填文字说明）'}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="py-4 text-[12.5px] text-[#64748B]">暂无提交内容</div>
                  )}

                  {/* AI 素材质检官 · 自动预审建议卡 */}
                  <div
                    className={`rounded-[8px] border p-3.5 space-y-2 ${
                      activeTask.aiPreReview?.status === 'ready'
                        ? activeTask.aiPreReview.suggestedDecision === 'approve'
                          ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                          : 'bg-[#FFFBEB] border-[#F59E0B]'
                        : 'bg-[#F8FAFC] border-[#E2E8F0]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="font-bold text-[#0F172A]">AI 素材质检官 · 自动预审建议</span>
                        {activeTask.aiPreReview?.status === 'ready' ? (
                          <>
                            <span
                              className={`px-2 py-0.5 rounded text-white text-[11px] font-semibold ${
                                activeTask.aiPreReview.suggestedDecision === 'approve'
                                  ? 'bg-[#059669]'
                                  : 'bg-[#D97706]'
                              }`}
                            >
                              {activeTask.aiPreReview.suggestedDecision === 'approve' ? '建议通过' : '建议不通过'}
                            </span>
                            <span className="font-num text-[11.5px] text-[#334155]">
                              {activeTask.aiPreReview.score} 分
                            </span>
                            {activeTask.status === 'reviewing' && (
                              <span className="px-2 py-0.5 rounded bg-white/90 border border-[#CBD5E1] text-[10.5px] font-medium text-[#334155]">
                                已自动填入下方审核结果与理由
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-[#64748B]">
                            {activeTask.aiPreReview?.status === 'pending' ? '正在后台预审…' : '尚未执行 AI 预审'}
                          </span>
                        )}
                      </div>
                      {activeTask.status === 'reviewing' && (
                        <button
                          type="button"
                          disabled={runningPreReviewId === activeTask.id}
                          onClick={() => void handleRunManualPreReview(activeTask.id)}
                          className="px-2.5 py-1 rounded bg-white border border-[#CBD5E1] text-[11px] font-medium text-[#0F172A] cursor-pointer disabled:opacity-50"
                        >
                          {runningPreReviewId === activeTask.id ? '预审中…' : activeTask.aiPreReview?.status === 'ready' ? '重新预审' : '触发 AI 预审'}
                        </button>
                      )}
                    </div>
                    {activeTask.aiPreReview?.opinion && (
                      <p className="text-[12.5px] text-[#1E293B] leading-relaxed">
                        {activeTask.aiPreReview.opinion}
                      </p>
                    )}
                    <AiGeneratingBanner
                      compact
                      active={runningPreReviewId === activeTask.id}
                      title="AI 素材质检官正在复核实拍图与口述素材"
                      estimateText="预计约 15–35 秒"
                      estimateSec={25}
                      tone="indigo"
                    />
                  </div>

                  {/* Human Decision Area */}
                  {activeTask.status === 'reviewing' ? (
                    <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 bg-white border border-[#E2E8F0] rounded-[6px] p-0.5">
                          <button
                            type="button"
                            onClick={() => setReviewVerdictMap((prev) => ({ ...prev, [activeTask.id]: 'approve' }))}
                            className={`px-3 py-1 rounded-[5px] text-[12px] font-semibold cursor-pointer ${
                              (reviewVerdictMap[activeTask.id] || 'approve') === 'approve'
                                ? 'bg-[#059669] text-white'
                                : 'text-[#475569]'
                            }`}
                          >
                            通过
                          </button>
                          <button
                            type="button"
                            onClick={() => setReviewVerdictMap((prev) => ({ ...prev, [activeTask.id]: 'reject' }))}
                            className={`px-3 py-1 rounded-[5px] text-[12px] font-semibold cursor-pointer ${
                              reviewVerdictMap[activeTask.id] === 'reject'
                                ? 'bg-[#DC2626] text-white'
                                : 'text-[#475569]'
                            }`}
                          >
                            不通过（打回重做）
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => void toggleVoiceFeedback(activeTask.id)}
                          disabled={uploadingVoiceTaskId === activeTask.id}
                          className={`px-2.5 py-1 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                            recordingTaskId === activeTask.id
                              ? 'bg-[#DC2626] text-white border-[#DC2626]'
                              : 'bg-white text-[#334155] border-[#CBD5E1]'
                          }`}
                        >
                          {recordingTaskId === activeTask.id ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                          {recordingTaskId === activeTask.id
                            ? '停止录音'
                            : uploadingVoiceTaskId === activeTask.id
                              ? '转写中…'
                              : '语音填意见'}
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {['未传指定实拍画面', '缺少真实使用感受', '画面模糊/光线过暗', '与选题方向不符'].map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => {
                              setReviewVerdictMap((prev) => ({ ...prev, [activeTask.id]: 'reject' }));
                              setRejectTips((prev) => ({ ...prev, [activeTask.id]: r }));
                            }}
                            className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[11px] text-[#475569] hover:border-[#FCA5A5] hover:text-[#991B1B] cursor-pointer"
                          >
                            {r}
                          </button>
                        ))}
                      </div>

                      <textarea
                        id={`unified-reject-${activeTask.id}`}
                        rows={3}
                        value={rejectTips[activeTask.id] || ''}
                        onChange={(e) => setRejectTips((prev) => ({ ...prev, [activeTask.id]: e.target.value }))}
                        placeholder="AI 预审为不通过时会自动填入理由，也可手动补充或点击语音输入…"
                        className="ts-input w-full px-3 py-2 text-[13px] bg-white"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-[#64748B] font-num">
                          快捷键：J/K 切换任务 · R 填打回理由 · Enter 快速通过
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={reviewingId === activeTask.id}
                            onClick={() => void handleDecideTask(activeTask.id, 'reject')}
                            className="px-4 py-2 rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] text-[12.5px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            打回重做
                          </button>
                          <button
                            type="button"
                            disabled={reviewingId === activeTask.id}
                            onClick={() => void handleDecideTask(activeTask.id, 'approve')}
                            className="ts-btn-accent px-5 py-2 text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {reviewingId === activeTask.id ? '处理中…' : '验收通过并生成笔记'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    activeTask.reviewResult && (
                      <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-[12.5px] space-y-1">
                        <div className="font-semibold text-[#0F172A]">
                          审核结论：{activeTask.status === 'approved' ? '已验收通过' : '已打回重做'}
                          {activeTask.reviewResult.reviewedAt ? ` · ${activeTask.reviewResult.reviewedAt}` : ''}
                        </div>
                        {activeTask.reviewResult.statusText && (
                          <p className="text-[#475569]">{activeTask.reviewResult.statusText}</p>
                        )}
                      </div>
                    )
                  )}
                </section>
              </div>
            ) : null}
          </div>

          {/* Optional Toggleable Phone Preview */}
          {showPhonePreview && activeTask?.submission && (
            <aside className="hidden xl:flex w-[340px] shrink-0 border-l border-[#E2E8F0] bg-[#F8FAFC] p-4 flex-col items-center overflow-y-auto max-h-[calc(100vh-53px)] thin-scroll">
              <div className="w-full flex items-center justify-between mb-2">
                <span className="text-[12px] font-semibold text-[#334155]">实拍效果预览</span>
                <button
                  type="button"
                  onClick={() => setShowPhonePreview(false)}
                  className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <XhsOneToOnePreview
                authorName={activeCreator?.name || '博主'}
                avatarText={activeCreator?.avatarText || '博'}
                title={activeTask.title}
                body={activeTask.submission.inputText || activeTask.submission.asrTranscript || ''}
                tags={[]}
                imageUrls={activeTask.submission.imageUrls || []}
                activeSlideIndex={activeSlideIndex}
                onSlideChange={setActiveSlideIndex}
                onZoomImage={onZoomImage}
                statusBadge="实拍素材"
              />
            </aside>
          )}
        </main>
      </div>
    </div>
  );
};
