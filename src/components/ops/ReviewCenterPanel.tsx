import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  History,
  Mic,
  PanelLeftOpen,
  RefreshCw,
  Square,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import {
  CreatorProfile,
  DailyXhsPost,
  MicroTask,
  ReviewConsistencyStats,
} from '../../types';
import { api } from '../../api';
import { XhsOneToOnePreview } from '../XhsOneToOnePreview';
import { blobToBase64, cleanChineseSpeech, detectXhsForbiddenWords } from './utils';
import { findLinkedPostsForTask } from './xhsPostHelpers';

interface ReviewCenterPanelProps {
  humanCreators: CreatorProfile[];
  creatorMap: Record<string, CreatorProfile>;
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  reviewLearningSampleCount: number;
  reviewCreatorFilter: string;
  onReviewCreatorFilterChange: (creatorId: string) => void;
  reviewPool: 'pending_review' | 'reviewed';
  onReviewPoolChange: (pool: 'pending_review' | 'reviewed') => void;
  reviewPreviewSource: 'post' | 'task';
  onReviewPreviewSourceChange: (src: 'post' | 'task') => void;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onLearningSampleCountChange?: (count: number) => void;
  onOpenXhsPost: (
    creatorId: string,
    post?: DailyXhsPost | null,
    options?: { standalone?: boolean }
  ) => void;
  onSwitchSubTab?: (sub: 'review' | 'dispatch') => void;
  focusedTaskSignal?: { taskId: string; nonce: number } | null;
  onRefresh?: () => void;
  lastSyncedAt?: string;
  sidebarWidthPx?: number;
  lightboxOpen?: boolean;
  onZoomImage: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

function cleanTaskPreviewTitle(rawTitle: string): string {
  const s = String(rawTitle || '').trim();
  if (!s) return '今日实拍素材预览';
  const cleaned = s
    .replace(/^(?:请)?(?:随手)?(?:拍|拍摄|录制|上传)\s*[1一2二3三]?\s*[张条段]?\s*/, '')
    .trim();
  return cleaned || s;
}

function formatShortPreviewTags(niche?: string): string[] {
  const raw = String(niche || '')
    .split(/[|｜/、，,\s]+/)
    .map((s) => s.trim().replace(/^#/, ''))
    .filter((s) => s.length >= 2 && s.length <= 10)
    .slice(0, 3);
  return raw.length > 0 ? raw.map((t) => `#${t}`) : ['#真实实测', '#日常记录'];
}

function formatAudioClock(sec?: number): string {
  const total = Math.max(0, Math.round(Number(sec || 0)));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isEditableFocused(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return false;
}

export const ReviewCenterPanel: React.FC<ReviewCenterPanelProps> = ({
  humanCreators,
  creatorMap,
  microTasks,
  xhsPosts,
  reviewLearningSampleCount,
  reviewCreatorFilter,
  onReviewCreatorFilterChange,
  reviewPool,
  onReviewPoolChange,
  reviewPreviewSource,
  onReviewPreviewSourceChange,
  onMicroTasksChange,
  onCreatorsChange,
  onXhsPostsChange,
  onLearningSampleCountChange,
  onOpenXhsPost,
  onSwitchSubTab,
  focusedTaskSignal,
  onRefresh,
  lastSyncedAt,
  sidebarWidthPx = 60,
  lightboxOpen = false,
  onZoomImage,
  onNotify,
}) => {
  const [reviewedSubFilter, setReviewedSubFilter] = useState<'all' | 'approved' | 'rejected'>('all');
  const [resubmitOnly, setResubmitOnly] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [rejectTips, setRejectTips] = useState<Record<string, string>>({});
  const [reviewAudioUrls, setReviewAudioUrls] = useState<Record<string, string>>({});
  const [overrideOpenMap, setOverrideOpenMap] = useState<Record<string, boolean>>({});
  const [expandedHistoryMap, setExpandedHistoryMap] = useState<Record<string, boolean>>({});
  const [expandedExampleMap, setExpandedExampleMap] = useState<Record<string, boolean>>({});
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [activeReviewTaskId, setActiveReviewTaskId] = useState<string>('');
  const [recentApprovedBanner, setRecentApprovedBanner] = useState<{
    creatorId: string;
    creatorName: string;
    dateStr: string;
    postId?: string;
    candidateCount?: number;
  } | null>(null);
  const [consistencyStats, setConsistencyStats] = useState<ReviewConsistencyStats | null>(null);
  const [runningPreReviewId, setRunningPreReviewId] = useState<string | null>(null);
  const [researchFeedbackMap, setResearchFeedbackMap] = useState<Record<string, string>>({});
  const [runningResearchTaskId, setRunningResearchTaskId] = useState<string | null>(null);
  const [expandedResearchTaskId, setExpandedResearchTaskId] = useState<string | null>(null);
  const aiPrefilledTaskIdsRef = useRef<Set<string>>(new Set());

  const handleRegenerateResearch = async (taskId: string, useFeedback = true) => {
    const instruction = useFeedback ? (researchFeedbackMap[taskId] || '').trim() : '';
    setRunningResearchTaskId(taskId);
    try {
      const res = await api.adminRegenerateTaskResearchMaterial(taskId, { instruction });
      if (Array.isArray(res.microTasks)) {
        onMicroTasksChange(res.microTasks);
      }
      if (useFeedback) {
        setResearchFeedbackMap((prev) => ({ ...prev, [taskId]: '' }));
      }
      setExpandedResearchTaskId(taskId);
      onNotify(
        `AI 内容研究员已产出 v${res.aiContentMaterial.version} 内容素材（验收通过后将与博主实拍一起交给 AI 笔记主笔）`
      );
    } catch (err: any) {
      onNotify(err?.message || 'AI 内容研究员生成失败');
    } finally {
      setRunningResearchTaskId(null);
    }
  };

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

  const handleRunManualPreReview = async (taskId: string) => {
    setRunningPreReviewId(taskId);
    try {
      const res = await api.adminRunTaskAiPreReview(taskId);
      onMicroTasksChange(res.microTasks);
      if (res.task?.aiPreReview?.opinion && res.task.aiPreReview.suggestedDecision === 'reject') {
        const preKey = `${taskId}::${res.task.submission?.submittedAt || ''}::${res.task.aiPreReview.generatedAt || ''}`;
        aiPrefilledTaskIdsRef.current.add(preKey);
        setRejectTips((prev) => ({ ...prev, [taskId]: res.task.aiPreReview!.opinion }));
      }
      onNotify(
        res.task?.aiPreReview?.suggestedDecision === 'approve'
          ? 'AI 预审完成并锁定：建议通过（请人工一眼复核画面）'
          : 'AI 预审完成并锁定：建议打回修改（意见已自动填入下方批注框）'
      );
    } catch (err: any) {
      onNotify(err?.message || '触发 AI 预审失败');
    } finally {
      setRunningPreReviewId(null);
    }
  };

  const [recordingTaskId, setRecordingTaskId] = useState<string | null>(null);
  const [interimSpeechText, setInterimSpeechText] = useState('');
  const [uploadingVoiceTaskId, setUploadingVoiceTaskId] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechCapturedRef = useRef<boolean>(false);
  const activeVoiceSessionRef = useRef<number>(0);
  const recognitionSessionRef = useRef<number>(0);
  const recordingTaskIdRef = useRef<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  recordingTaskIdRef.current = recordingTaskId;

  useEffect(() => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, activeReviewTaskId]);

  const stopVoiceFeedback = (discardAudio = false) => {
    recognitionSessionRef.current += 1;
    if (discardAudio) {
      activeVoiceSessionRef.current += 1;
    }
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

  useEffect(() => {
    return () => {
      activeVoiceSessionRef.current += 1;
      recognitionSessionRef.current += 1;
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

  const pendingManualCount = useMemo(
    () =>
      microTasks.filter(
        (t) => t.status === 'reviewing' && t.taskKind !== 'persona_discovery'
      ).length,
    [microTasks]
  );
  const reviewedTasksAll = useMemo(
    () =>
      microTasks.filter(
        (t) =>
          (t.status === 'approved' || t.status === 'rejected') &&
          t.taskKind !== 'persona_discovery'
      ),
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

  const visibleReviewTasks = useMemo(() => {
    const byCreator = (
      reviewCreatorFilter === 'all'
        ? microTasks
        : microTasks.filter((t) => t.creatorId === reviewCreatorFilter)
    ).filter((t) => t.taskKind !== 'persona_discovery');
    const applyResubmit = (list: MicroTask[]) =>
      resubmitOnly
        ? list.filter((t) => (t.resubmitCount || t.revisionHistory?.length || 0) > 0)
        : list;

    if (reviewPool === 'pending_review') {
      return applyResubmit(
        byCreator
          .filter((t) => t.status === 'reviewing')
          .sort((a, b) => {
            if (Boolean(a.isAd) !== Boolean(b.isAd)) return a.isAd ? -1 : 1;
            if (a.isAd && b.isAd) {
              const ddlA = String(a.deadlineAt || '9999-12-31');
              const ddlB = String(b.deadlineAt || '9999-12-31');
              if (ddlA !== ddlB) return ddlA.localeCompare(ddlB);
            }
            const timeA = String(a.submission?.submittedAt || a.createdAt || '');
            const timeB = String(b.submission?.submittedAt || b.createdAt || '');
            return timeA.localeCompare(timeB);
          })
      );
    }
    const sortedReviewed = [...byCreator].sort((a, b) => {
      const timeB = String(b.reviewResult?.reviewedAt || b.submission?.submittedAt || b.createdAt);
      const timeA = String(a.reviewResult?.reviewedAt || a.submission?.submittedAt || a.createdAt);
      return timeB.localeCompare(timeA);
    });
    if (reviewedSubFilter === 'approved') {
      return applyResubmit(sortedReviewed.filter((t) => t.status === 'approved'));
    }
    if (reviewedSubFilter === 'rejected') {
      return applyResubmit(sortedReviewed.filter((t) => t.status === 'rejected'));
    }
    return applyResubmit(
      sortedReviewed.filter((t) => t.status === 'approved' || t.status === 'rejected')
    );
  }, [microTasks, reviewPool, reviewedSubFilter, reviewCreatorFilter, resubmitOnly]);

  const lastFocusedTaskNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!focusedTaskSignal) return;
    if (lastFocusedTaskNonceRef.current === focusedTaskSignal.nonce) return;
    lastFocusedTaskNonceRef.current = focusedTaskSignal.nonce;
    setReviewedSubFilter('all');
    setResubmitOnly(false);
    setActiveReviewTaskId(focusedTaskSignal.taskId);
    setActiveSlideIndex(0);
  }, [focusedTaskSignal]);

  useEffect(() => {
    if (visibleReviewTasks.length === 0) {
      if (activeReviewTaskId) setActiveReviewTaskId('');
      return;
    }
    if (!activeReviewTaskId || !visibleReviewTasks.some((t) => t.id === activeReviewTaskId)) {
      setActiveReviewTaskId(visibleReviewTasks[0].id);
      setActiveSlideIndex(0);
    }
  }, [visibleReviewTasks, activeReviewTaskId]);

  const activeIndex = useMemo(() => {
    if (visibleReviewTasks.length === 0) return -1;
    const idx = visibleReviewTasks.findIndex((t) => t.id === activeReviewTaskId);
    return idx >= 0 ? idx : 0;
  }, [visibleReviewTasks, activeReviewTaskId]);

  const activeReviewTask = activeIndex >= 0 ? visibleReviewTasks[activeIndex] : null;
  const activeReviewCreator = activeReviewTask ? creatorMap[activeReviewTask.creatorId] : undefined;

  const activeReviewMatchedPost = useMemo(() => {
    if (!activeReviewTask) return null;
    const linked = findLinkedPostsForTask(activeReviewTask, xhsPosts);
    if (linked.length > 0) return linked[0];
    return (
      xhsPosts.find(
        (p) => p.creatorId === activeReviewTask.creatorId && p.dateStr === activeReviewTask.dateStr
      ) ||
      xhsPosts.find((p) => p.creatorId === activeReviewTask.creatorId) ||
      null
    );
  }, [activeReviewTask, xhsPosts]);

  // Reset slide index when switching tasks
  useEffect(() => {
    setActiveSlideIndex(0);
  }, [activeReviewTask?.id]);

  // Cancel active voice recording safely if switching tasks
  useEffect(() => {
    if (
      recordingTaskIdRef.current &&
      activeReviewTaskId &&
      recordingTaskIdRef.current !== activeReviewTaskId
    ) {
      stopVoiceFeedback(true);
    }
  }, [activeReviewTaskId]);

  const goPrev = useCallback(() => {
    if (activeIndex > 0) {
      setActiveReviewTaskId(visibleReviewTasks[activeIndex - 1].id);
    }
  }, [activeIndex, visibleReviewTasks]);

  const goNext = useCallback(() => {
    if (activeIndex >= 0 && activeIndex < visibleReviewTasks.length - 1) {
      setActiveReviewTaskId(visibleReviewTasks[activeIndex + 1].id);
    }
  }, [activeIndex, visibleReviewTasks]);

  const startVoiceFeedback = async (taskId: string) => {
    if (recordingTaskId === taskId) {
      stopVoiceFeedback(false);
      return;
    }
    if (recordingTaskId) {
      stopVoiceFeedback(true);
    }

    const sessionId = activeVoiceSessionRef.current + 1;
    activeVoiceSessionRef.current = sessionId;
    const recSessionId = recognitionSessionRef.current + 1;
    recognitionSessionRef.current = recSessionId;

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
          if (
            sessionId !== activeVoiceSessionRef.current ||
            recSessionId !== recognitionSessionRef.current
          ) {
            return;
          }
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
        rec.onend = () => {
          if (
            sessionId !== activeVoiceSessionRef.current ||
            recSessionId !== recognitionSessionRef.current
          ) {
            return;
          }
          setInterimSpeechText('');
        };
        rec.onerror = (ev: any) => {
          if (sessionId !== activeVoiceSessionRef.current) return;
          if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
            onNotify('未获取浏览器麦克风权限，请在地址栏允许麦克风或直接打字输入审核意见');
          } else if (ev?.error === 'network') {
            onNotify('浏览器语音识别网络受限，将继续录音留档，你也可直接打字输入理由');
          } else if (ev?.error === 'audio-capture') {
            onNotify('未检测到可用麦克风设备，请检查麦克风连接或直接打字输入');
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
        const mimeCandidates = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
          'audio/ogg',
        ];
        const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
        const recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime })
          : new MediaRecorder(stream);
        audioChunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (sessionId !== activeVoiceSessionRef.current) return;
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
          if (sessionId !== activeVoiceSessionRef.current || !chunks.length) return;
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
            if (sessionId !== activeVoiceSessionRef.current) return;
            const up = await api.adminUploadAudio({
              base64Data,
              filename: `review-${taskId}${ext}`,
              mimeType: mime.split(';')[0],
            });
            if (sessionId !== activeVoiceSessionRef.current) return;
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
            if (sessionId === activeVoiceSessionRef.current) {
              onNotify(err?.message || '上传审核录音失败');
            }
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

    if (sessionId !== activeVoiceSessionRef.current) return;
    if (!startedAny) {
      onNotify('当前浏览器不支持语音录入，请直接输入文字审核意见');
      return;
    }
    setRecordingTaskId(taskId);
    onNotify('正在聆听你的审核意见，说完点「停止录音」即可自动转文字');
  };

  const handleAdminReview = useCallback(
    async (taskId: string, decision: 'approve' | 'reject') => {
      if (recordingTaskIdRef.current === taskId) {
        stopVoiceFeedback(true);
      }
      const feedbackText = cleanChineseSpeech(rejectTips[taskId] || '');
      const feedbackAudioUrl = reviewAudioUrls[taskId] || undefined;
      const targetTaskObj = microTasks.find((t) => t.id === taskId);
      if (
        decision === 'reject' &&
        targetTaskObj?.aiPreReview?.status === 'ready' &&
        targetTaskObj.aiPreReview.suggestedDecision === 'approve' &&
        feedbackText &&
        feedbackText === String(targetTaskObj.aiPreReview.opinion || '').trim()
      ) {
        onNotify('当前输入框仍是 AI 的「建议通过」意见，请先改写为具体的未通过理由再打回');
        const el = document.getElementById(`reject-tip-${taskId}`);
        el?.focus();
        return;
      }
      if (decision === 'reject' && !feedbackText) {
        onNotify('打回时请先输入或语音说出「未通过的理由」');
        const el = document.getElementById(`reject-tip-${taskId}`);
        el?.focus();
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
        if (res.consistencyStats) {
          setConsistencyStats(res.consistencyStats);
        }
        setRejectTips((prev) => {
          const next = { ...prev };
          delete next[taskId];
          return next;
        });
        for (const k of Array.from(aiPrefilledTaskIdsRef.current)) {
          if (k === taskId || k.startsWith(`${taskId}::`)) {
            aiPrefilledTaskIdsRef.current.delete(k);
          }
        }
        setReviewAudioUrls((prev) => {
          const next = { ...prev };
          delete next[taskId];
          return next;
        });
        setOverrideOpenMap((prev) => ({ ...prev, [taskId]: false }));
        if (decision === 'approve') {
          const approvedCreator = creatorMap[res.task.creatorId];
          const matchedPost =
            res.generatedPost ||
            (res.xhsPosts || []).find(
              (p) => p.creatorId === res.task.creatorId && p.dateStr === res.task.dateStr
            );
          if (res.generatedPost || !matchedPost || matchedPost.publishStatus === 'pending_confirm') {
            setRecentApprovedBanner({
              creatorId: res.task.creatorId,
              creatorName: approvedCreator?.name || res.task.creatorId,
              dateStr: res.task.dateStr,
              postId: matchedPost?.id,
              candidateCount:
                res.candidateCount || res.generatedPost?.styleCandidates?.length || 0,
            });
          }
          onNotify(
            res.generatedPost
              ? `已审核通过：正在按风格知识库准备 ${(res.candidateCount || res.generatedPost.styleCandidates?.length || 1)} 个风格候选`
              : '已审核通过：积分已发放，任务已移入「已审核」池'
          );
        } else {
          const wcNote = res.wecomNotify?.note ? `（${res.wecomNotify.note}）` : '';
          onNotify(`审核未通过：已打回重做并移入「已审核」池${wcNote}`);
        }
      } catch (err: any) {
        onNotify(err?.message || '审核操作失败');
      } finally {
        setReviewingId(null);
      }
    },
    [
      rejectTips,
      reviewAudioUrls,
      creatorMap,
      onMicroTasksChange,
      onCreatorsChange,
      onXhsPostsChange,
      onLearningSampleCountChange,
      onNotify,
    ]
  );

  // Full keyboard workflow (strictly guarded against inputs/modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (lightboxOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (drawerOpen) setDrawerOpen(false);
        return;
      }
      if (isEditableFocused()) return;
      const k = e.key.toLowerCase();
      if (k === 'q') {
        e.preventDefault();
        setDrawerOpen((v) => !v);
      } else if (k === 'j') {
        e.preventDefault();
        goNext();
      } else if (k === 'k') {
        e.preventDefault();
        goPrev();
      } else if (k === 'r' && activeReviewTask?.submission) {
        e.preventDefault();
        setOverrideOpenMap((prev) => ({ ...prev, [activeReviewTask.id]: true }));
        window.setTimeout(() => {
          const el = document.getElementById(`reject-tip-${activeReviewTask.id}`);
          el?.focus();
        }, 30);
      } else if (
        e.key === 'Enter' &&
        activeReviewTask &&
        activeReviewTask.status === 'reviewing' &&
        activeReviewTask.submission &&
        !reviewingId &&
        !(rejectTips[activeReviewTask.id] || '').trim() &&
        !drawerOpen
      ) {
        e.preventDefault();
        handleAdminReview(activeReviewTask.id, 'approve');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen, drawerOpen, goNext, goPrev, activeReviewTask, reviewingId, rejectTips, handleAdminReview]);

  const mt = activeReviewTask;

  // Auto-prefill AI reject opinion into the reviewer's editable box once per submission round
  useEffect(() => {
    if (!mt || mt.status !== 'reviewing') return;
    if (mt.aiPreReview?.status !== 'ready' || !mt.aiPreReview.opinion) return;
    if (mt.aiPreReview.suggestedDecision !== 'reject') return;
    const prefillKey = `${mt.id}::${mt.submission?.submittedAt || ''}::${mt.aiPreReview.generatedAt || ''}`;
    if (aiPrefilledTaskIdsRef.current.has(prefillKey)) return;
    aiPrefilledTaskIdsRef.current.add(prefillKey);
    setRejectTips((prev) => {
      if (String(prev[mt.id] || '').trim()) return prev;
      return { ...prev, [mt.id]: mt.aiPreReview!.opinion };
    });
  }, [
    mt?.id,
    mt?.status,
    mt?.submission?.submittedAt,
    mt?.aiPreReview?.status,
    mt?.aiPreReview?.suggestedDecision,
    mt?.aiPreReview?.opinion,
    mt?.aiPreReview?.generatedAt,
  ]);
  const c = activeReviewCreator;
  const sub = mt?.submission;
  const rr = mt?.reviewResult;
  const isPendingReview = mt?.status === 'reviewing';
  const showActionEditor = Boolean(mt && (isPendingReview || overrideOpenMap[mt.id]));
  const riskWords = useMemo(() => {
    if (!sub) return [];
    const txt = `${sub.inputText || ''} ${sub.asrTranscript || ''}`.trim();
    if (!txt) return [];
    return detectXhsForbiddenWords(txt, []);
  }, [sub]);

  const quickRejectReasons = ['未传指定实拍画面', '缺少真实使用感受', '画面模糊/光线过暗', '与选题方向不符'];

  const poolLabel = reviewPool === 'pending_review' ? '待审队列' : '已审队列';

  return (
    <div className="flex-1 flex flex-col min-h-screen relative">
      {/* Top 48px stream control bar (Direction C) */}
      <header className="sticky top-0 z-20 min-h-[48px] px-3 lg:px-4 py-1.5 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
            className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-[5px] border border-[#CBD5E1] bg-[#F3F5F8] hover:bg-[#E9EDF2] text-[#0F172A] text-[12px] font-semibold font-num cursor-pointer shrink-0"
          >
            <PanelLeftOpen className="w-3.5 h-3.5 text-[#E11D48]" />
            <span>
              {poolLabel}{' '}
              {visibleReviewTasks.length > 0 ? `${activeIndex + 1} / ${visibleReviewTasks.length}` : '0 / 0'}
              {c ? ` · ${c.name}` : ''}
            </span>
            <kbd className="ts-kbd">Q</kbd>
          </button>

          <div className="inline-flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={goPrev}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-[5px] border border-[#E2E8F0] bg-white hover:bg-[#F3F5F8] disabled:opacity-40 text-[12px] text-[#0F172A] cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">上一条</span>
              <kbd className="ts-kbd hidden sm:inline-flex">K</kbd>
            </button>
            <button
              type="button"
              disabled={activeIndex < 0 || activeIndex >= visibleReviewTasks.length - 1}
              onClick={goNext}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-[5px] border border-[#E2E8F0] bg-white hover:bg-[#F3F5F8] disabled:opacity-40 text-[12px] text-[#0F172A] cursor-pointer"
            >
              <span className="hidden sm:inline">下一条</span>
              <kbd className="ts-kbd hidden sm:inline-flex">J</kbd>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {onSwitchSubTab && (
            <>
              <div className="hidden sm:block h-4 w-px bg-[#E2E8F0]" aria-hidden="true" />
              <div className="inline-flex items-center bg-[#F3F5F8] border border-[#E2E8F0] rounded-[5px] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onSwitchSubTab('review')}
                  className="px-2.5 py-1 rounded-[4px] bg-white text-[#0F172A] text-[12px] font-semibold border border-[#E2E8F0] cursor-pointer"
                >
                  任务审核
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchSubTab('dispatch')}
                  className="px-2.5 py-1 rounded-[4px] text-[#475569] hover:text-[#0F172A] text-[12px] cursor-pointer"
                >
                  任务派发
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {consistencyStats && (
            <span
              className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A] text-[11.5px] font-medium font-num"
              title="累计对比 AI 预审建议与人工最终裁决的一致率"
            >
              {consistencyStats.total > 0
                ? `AI 预审一致率 ${consistencyStats.agreementRate}%（${consistencyStats.agreed}/${consistencyStats.total}）`
                : 'AI 预审一致率：待积累样本'}
            </span>
          )}
          <span className="hidden xl:inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] text-[11px] font-num">
            快捷键：Q 队列 · J/K 切单 · R 打回 · Enter 通过
          </span>
          <button
            type="button"
            onClick={() => {
              const nextPool = reviewPool === 'pending_review' ? 'reviewed' : 'pending_review';
              onReviewPoolChange(nextPool);
              if (nextPool === 'pending_review') onReviewPreviewSourceChange('task');
            }}
            className={`px-2.5 py-1 rounded-[5px] border font-num text-[11.5px] font-semibold cursor-pointer transition-colors ${
              reviewPool === 'reviewed'
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#475569] border-[#E2E8F0] hover:text-[#0F172A]'
            }`}
          >
            {reviewPool === 'reviewed'
              ? `返回待审 (${pendingManualCount})`
              : `已审记录 (${reviewedTasksAll.length})`}
          </button>

          <select
            value={reviewCreatorFilter}
            onChange={(e) => onReviewCreatorFilterChange(e.target.value)}
            aria-label="筛选博主"
            className="ts-input px-2 py-1 text-[12px] bg-white max-w-[140px]"
          >
            <option value="all">全部博主</option>
            {humanCreators.map((hc) => (
              <option key={hc.id} value={hc.id}>
                仅看：{hc.name}
              </option>
            ))}
          </select>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] border border-[#E2E8F0] bg-white hover:bg-[#F3F5F8] text-[12px] text-[#0F172A] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#E11D48]" />
              <span className="hidden sm:inline">立即刷新</span>
              {lastSyncedAt && <span className="font-num text-[11px] text-[#64748B] hidden lg:inline">{lastSyncedAt}</span>}
            </button>
          )}
        </div>
      </header>

      {/* Slide-out left queue drawer (340px, leaves right iPhone 17 preview visible!) */}
      {drawerOpen && (
        <>
          <div
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 z-30 bg-[#0F172A]/18 modal-backdrop-contain"
            aria-hidden="true"
          />
          <aside
            aria-label="待审队列抽屉"
            style={{ left: `${typeof window !== 'undefined' && window.innerWidth >= 768 ? sidebarWidthPx : 0}px` }}
            className="fixed inset-y-0 w-[340px] max-w-[calc(100vw-40px)] z-30 bg-white border-r border-[#CBD5E1] shadow-xl flex flex-col modal-panel-contain"
          >
            <div className="h-12 px-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[13.5px] font-bold text-[#0F172A]">审核队列</h2>
                <div className="inline-flex items-center bg-[#F3F5F8] border border-[#E2E8F0] rounded-[4px] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      onReviewPoolChange('pending_review');
                      onReviewPreviewSourceChange('task');
                    }}
                    className={`px-2 py-0.5 rounded-[3px] font-num text-[11px] font-semibold cursor-pointer ${
                      reviewPool === 'pending_review'
                        ? 'bg-[#E11D48] text-white'
                        : 'text-[#475569]'
                    }`}
                  >
                    待审 {pendingManualCount}
                  </button>
                  <button
                    type="button"
                    onClick={() => onReviewPoolChange('reviewed')}
                    className={`px-2 py-0.5 rounded-[3px] font-num text-[11px] font-semibold cursor-pointer ${
                      reviewPool === 'reviewed'
                        ? 'bg-[#0F172A] text-white'
                        : 'text-[#475569]'
                    }`}
                  >
                    已审 {reviewedTasksAll.length}
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="关闭抽屉"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-[4px] hover:bg-[#F3F5F8] text-[#475569] font-num text-[11px] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <kbd className="ts-kbd">Esc</kbd>
              </button>
            </div>

            <div className="px-3.5 py-2 border-b border-[#E2E8F0] bg-[#F3F5F8] flex flex-wrap items-center justify-between gap-2 shrink-0">
              <select
                value={reviewCreatorFilter}
                onChange={(e) => onReviewCreatorFilterChange(e.target.value)}
                className="ts-input px-2 py-1 text-[11.5px] bg-white max-w-[175px]"
              >
                <option value="all">全部机构 / 博主</option>
                {humanCreators.map((hc) => (
                  <option key={hc.id} value={hc.id}>
                    {hc.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setResubmitOnly((v) => !v)}
                className={`px-2.5 py-1 rounded-full border text-[11px] font-medium cursor-pointer transition-colors ${
                  resubmitOnly
                    ? 'bg-[#FFFBEB] text-[#92400E] border-[#FCD34D] font-semibold'
                    : 'bg-white text-[#475569] border-[#E2E8F0]'
                }`}
              >
                仅看重交
              </button>
              {reviewPool === 'reviewed' && (
                <div className="w-full flex items-center gap-1 pt-0.5">
                  {[
                    { k: 'all', label: `全部(${reviewedTasksAll.length})` },
                    { k: 'approved', label: `通过(${approvedCount})` },
                    { k: 'rejected', label: `未过(${rejectedCount})` },
                  ].map((f) => (
                    <button
                      key={f.k}
                      type="button"
                      onClick={() => setReviewedSubFilter(f.k as typeof reviewedSubFilter)}
                      className={`px-2 py-0.5 rounded-[4px] text-[11px] cursor-pointer ${
                        reviewedSubFilter === f.k
                          ? 'bg-[#0F172A] text-white font-semibold'
                          : 'bg-white text-[#475569] border border-[#E2E8F0]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto thin-scroll divide-y divide-[#E2E8F0]">
              {visibleReviewTasks.length === 0 ? (
                <div className="p-8 text-center text-[12px] text-[#64748B]">
                  {reviewPool === 'pending_review' ? '当前筛选下没有待审任务' : '暂无已审核记录'}
                </div>
              ) : (
                visibleReviewTasks.map((task) => {
                  const tc = creatorMap[task.creatorId];
                  const tsub = task.submission;
                  const active = mt?.id === task.id;
                  const thumb = tsub?.imageUrls?.[0];
                  const resubmitRounds = task.resubmitCount || task.revisionHistory?.length || 0;
                  return (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => {
                        setActiveReviewTaskId(task.id);
                        setDrawerOpen(false);
                      }}
                      className={`w-full text-left p-3 flex items-center gap-3 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#FFF1F2] border-l-4 border-[#E11D48]'
                          : 'hover:bg-[#F3F5F8] border-l-4 border-transparent'
                      }`}
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={`${tc?.name || ''}提交缩略图`}
                          className="w-12 h-16 rounded-[4px] object-cover border border-[#E2E8F0] shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-16 rounded-[4px] bg-[#E9EDF2] border border-[#E2E8F0] flex items-center justify-center text-[11px] text-[#64748B] shrink-0">
                          无图
                        </div>
                      )}
                      <div className="flex-1 min-w-0 flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                            {tc?.name || task.creatorId}
                          </span>
                          {active ? (
                            <span className="font-num text-[10.5px] bg-[#E11D48] text-white px-1.5 py-0.5 rounded-[3px] shrink-0">
                              审核中
                            </span>
                          ) : resubmitRounds > 0 ? (
                            <span className="font-num text-[10.5px] bg-[#FFFBEB] text-[#92400E] px-1.5 py-0.5 rounded-[3px] shrink-0">
                              第 {resubmitRounds + 1} 次重交
                            </span>
                          ) : task.status === 'approved' ? (
                            <span className="text-[10.5px] bg-[#ECFDF5] text-[#065F46] px-1.5 py-0.5 rounded-[3px] shrink-0">
                              已通过
                            </span>
                          ) : task.status === 'rejected' ? (
                            <span className="text-[10.5px] bg-[#FFF1F2] text-[#BE123C] px-1.5 py-0.5 rounded-[3px] shrink-0">
                              未通过
                            </span>
                          ) : null}
                        </div>
                        <span className="text-[11.5px] text-[#475569] truncate">
                          {tc?.orgName || '个人博主'} · {task.title}
                        </span>
                        <span className="font-num text-[11px] text-[#64748B]">
                          第 {task.seqNo} 题 · {tsub?.imageUrls?.length || 0}P ·{' '}
                          {tsub?.audioUrl ? formatAudioClock(tsub.audioDurationSec) : '文字'}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-3.5 py-2.5 border-t border-[#E2E8F0] bg-[#F3F5F8] font-num text-[11px] text-[#475569] shrink-0">
              J / K 切题 · Enter 通过 · R 打回 · Q 收起抽屉 · 已沉淀 {reviewLearningSampleCount} 样本
            </div>
          </aside>
        </>
      )}

      {/* Main 58:42 Split Stage */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 min-h-0 items-start">
        {/* Left column (7/12 ≈ 58%): focused review & fast decision dock */}
        <section
          aria-label="审稿与决策区"
          className="lg:col-span-7 rounded-[8px] border border-[#E2E8F0] bg-white p-3.5 lg:p-4 flex flex-col justify-between gap-3 lg:max-h-[calc(100vh-76px)] lg:overflow-y-auto thin-scroll"
        >
          {recentApprovedBanner && (
            <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 rounded-[8px] bg-[#065F46] text-white px-4 py-2.5 shadow-lg border border-white/15 flex flex-wrap items-center justify-between gap-3 max-w-[92vw]">
              <div className="flex items-center gap-2 text-[12.5px] text-white font-medium">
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
                    setRecentApprovedBanner(null);
                    onOpenXhsPost(recentApprovedBanner.creatorId, targetPost);
                  }}
                  className="ts-btn-primary px-2.5 py-1 text-[11.5px] cursor-pointer"
                >
                  {(recentApprovedBanner.candidateCount || 0) >= 2
                    ? `去笔记中心 1:1 筛选 ${recentApprovedBanner.candidateCount} 个风格候选 →`
                    : '去确认并下发今日笔记 →'}
                </button>
                <button
                  type="button"
                  onClick={() => setRecentApprovedBanner(null)}
                  className="p-0.5 text-[#065F46]/70 hover:text-[#065F46] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {!mt ? (
            <div className="py-16 text-center space-y-3">
              <div className="text-[14px] font-semibold text-[#0F172A]">
                {reviewPool === 'pending_review' ? '当前没有待审核任务' : '暂无已审核记录'}
              </div>
              <div className="text-[12px] text-[#475569]">
                {reviewPool === 'pending_review'
                  ? '所有任务均已处理完毕；审完的任务会自动归档至「已审记录」池。'
                  : '在「待审队列」完成审批后，记录会自动沉淀到这里。'}
              </div>
              {reviewPool === 'pending_review' && reviewedTasksAll.length > 0 && (
                <button
                  type="button"
                  onClick={() => onReviewPoolChange('reviewed')}
                  className="ts-btn-secondary px-4 py-1.5 text-[12px] cursor-pointer"
                >
                  查看已审记录（{reviewedTasksAll.length}）
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3">
                {/* Single-line creator header */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="w-7 h-7 rounded-[4px] bg-[#1E293B] text-white flex items-center justify-center text-[12px] font-semibold shrink-0">
                      {(c?.name || '博').slice(0, 1)}
                    </span>
                    <h1 className="text-[16px] font-bold text-[#0F172A]">{c?.name || mt.creatorId}</h1>
                    {c?.xhsHandle && (
                      <span className="font-num text-[11.5px] text-[#64748B]">{c.xhsHandle}</span>
                    )}
                    <span className="text-[12px] text-[#475569]">
                      · {c?.orgName || '个人博主'}
                    </span>
                    <span className="font-num text-[11px] font-semibold bg-[#FFF1F2] text-[#BE123C] px-2 py-0.5 rounded-[4px]">
                      {mt.dateStr} · 第 {mt.seqNo} 题
                    </span>
                    {mt.isAd && (
                      <span className="font-num text-[11px] font-semibold bg-[#E11D48] text-white px-2 py-0.5 rounded-[4px]">
                        商单{mt.deadlineAt ? ` · DDL ${mt.deadlineAt}` : ''}
                      </span>
                    )}
                    <span className="font-num text-[11px] font-semibold bg-[#ECFDF5] text-[#065F46] px-2 py-0.5 rounded-[4px]">
                      +{mt.rewardTokens} 积分
                    </span>
                    {(mt.resubmitCount || mt.revisionHistory?.length || 0) > 0 && (
                      <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] font-semibold inline-flex items-center gap-1">
                        <History className="w-3 h-3" />
                        第 {(mt.resubmitCount || mt.revisionHistory?.length || 1) + 1} 次重交
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-num text-[11px] text-[#475569] bg-[#F3F5F8] px-2 py-0.5 rounded-[4px] border border-[#E2E8F0]">
                      素材库余量 {c?.materialPoolCount ?? 0} 篇
                    </span>
                    {sub?.submittedAt && (
                      <span className="font-num text-[11px] text-[#BE123C]">
                        {sub.submittedAt}
                      </span>
                    )}
                  </div>
                </div>

                {/* Compact task requirement strip */}
                <div className="px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#F3F5F8] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-num text-[11px] font-semibold text-[#BE123C] shrink-0">
                        题目
                      </span>
                      <span className="text-[13.5px] font-semibold text-[#0F172A]">{mt.title}</span>
                    </div>
                    {(mt.examples?.text || (mt.examples?.imageUrls?.length || 0) > 0) && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedExampleMap((prev) => ({
                            ...prev,
                            [mt.id]: !prev[mt.id],
                          }))
                        }
                        className="text-[11.5px] text-[#BE123C] hover:underline font-medium shrink-0 cursor-pointer"
                      >
                        {expandedExampleMap[mt.id]
                          ? '收起派发示例'
                          : `查看派发示例 (${mt.examples?.imageUrls?.length || 0} 图)`}
                      </button>
                    )}
                  </div>
                  {mt.instruction && (
                    <p className="text-[12px] text-[#475569] leading-relaxed">{mt.instruction}</p>
                  )}
                  {mt.briefContextForCreator && (
                    <details className="rounded-[5px] bg-white border border-[#E2E8F0] px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                      <summary className="cursor-pointer font-semibold text-[#0F172A]">
                        查看选题与内容方向（来自选题中心）
                      </summary>
                      <div className="pt-1.5 space-y-1 text-[#475569]">
                        {mt.briefContextForCreator.topicTitle && (
                          <div>选题：{mt.briefContextForCreator.topicTitle}</div>
                        )}
                        {mt.briefContextForCreator.contentDirection && (
                          <div>内容方向：{mt.briefContextForCreator.contentDirection}</div>
                        )}
                        {mt.briefContextForCreator.keyReminder && (
                          <div>要点提醒：{mt.briefContextForCreator.keyReminder}</div>
                        )}
                      </div>
                    </details>
                  )}
                  {expandedExampleMap[mt.id] && (
                    <div className="mt-1.5 rounded-[5px] bg-white border border-[#E2E8F0] p-2.5 space-y-2 text-[12px] text-[#334155]">
                      {mt.examples?.text && (
                        <div className="whitespace-pre-wrap leading-relaxed">
                          示例文案：{mt.examples.text}
                        </div>
                      )}
                      {(mt.examples?.imageUrls?.length || 0) > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {mt.examples!.imageUrls.map((url, idx) => (
                            <button
                              key={`${url}-${idx}`}
                              type="button"
                              onClick={() => onZoomImage(mt.examples!.imageUrls, idx)}
                              className="rounded-[4px] overflow-hidden border border-[#E2E8F0] cursor-pointer"
                            >
                              <img
                                src={url}
                                alt={`派发示例图 ${idx + 1}`}
                                className="w-16 h-20 object-cover"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {sub?.creatorNote && (
                  <div className="rounded-[6px] bg-[#EFF6FF] border border-[#BFDBFE] px-3 py-2 text-[12px] text-[#1E3A8A]">
                    <strong>博主捎话：</strong>
                    {sub.creatorNote}
                  </div>
                )}

                {mt.status === 'rejected' && rr?.statusText && (
                  <div className="rounded-[6px] bg-[#FFF1F2] border border-[#FECDD3] px-3.5 py-2.5 space-y-1.5">
                    <div className="text-[12.5px] text-[#BE123C] font-semibold">
                      未通过的理由：{rr.statusText}
                    </div>
                    {(rr.opsReview?.aiStructured?.actionItems?.length || 0) > 0 && (
                      <div className="text-[12px] text-[#0F172A]">
                        整理要点：{rr.opsReview?.aiStructured?.actionItems.join('；')}
                      </div>
                    )}
                    {rr.opsReview?.rawTranscript && rr.opsReview.rawTranscript !== rr.statusText && (
                      <div className="text-[11px] text-[#475569]">
                        审稿随口原话：「{rr.opsReview.rawTranscript}」
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#64748B]">
                      <span>
                        审核人：{rr.reviewerName || '运营审核员'}
                        {rr.opsReview?.source === 'miniprogram' ? '（小程序端）' : ''}（{rr.reviewedAt}）
                      </span>
                      {rr.wecomNotify && (
                        <span className={rr.wecomNotify.sent ? 'text-[#059669] font-medium' : 'text-[#D97706]'}>
                          {rr.wecomNotify.note}
                        </span>
                      )}
                    </div>
                    {rr.feedbackAudioUrl && (
                      <audio controls preload="none" src={rr.feedbackAudioUrl} className="h-8 max-w-full pt-1" />
                    )}
                  </div>
                )}

                {mt.status === 'approved' && (() => {
                  const linkedPosts = findLinkedPostsForTask(mt, xhsPosts);
                  const targetPost =
                    linkedPosts[0] ||
                    xhsPosts.find(
                      (x) => x.creatorId === mt.creatorId && x.dateStr === mt.dateStr
                    ) ||
                    null;
                  return (
                    <div className="rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#065F46]">
                      <span>
                        已审核通过 · 已发放 +{rr?.rewardedTokens || mt.rewardTokens} 积分
                        {rr?.reviewerName ? ` · 审核人：${rr.reviewerName}` : ''}
                        {rr?.reviewedAt ? `（${rr.reviewedAt}）` : ''}
                        {linkedPosts[0] ? ` · 已关联笔记：《${linkedPosts[0].title}》` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenXhsPost(mt.creatorId, targetPost)}
                        className="underline font-semibold cursor-pointer"
                      >
                        {linkedPosts[0]
                          ? (linkedPosts[0].styleCandidates?.length || 0) >= 2
                            ? `去笔记中心 1:1 筛选 ${linkedPosts[0].styleCandidates!.length} 个风格候选 →`
                            : '查看关联笔记 →'
                          : '去笔记中心确认下发 →'}
                      </button>
                    </div>
                  );
                })()}

                {/* Previous rejection comparison diff */}
                {mt.revisionHistory && mt.revisionHistory.length > 0 && (() => {
                  const lastRev = mt.revisionHistory[mt.revisionHistory.length - 1];
                  const isExpanded = Boolean(expandedHistoryMap[mt.id]);
                  return (
                    <div className="rounded-[6px] bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2 space-y-2">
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
                          className="text-[11px] text-[#92400E] underline font-medium cursor-pointer shrink-0"
                        >
                          {isExpanded
                            ? '收起上次素材对比'
                            : `展开对比上次素材（${lastRev.previousSubmission?.imageUrls?.length || 0} 图）`}
                        </button>
                      </div>
                      {isExpanded && lastRev.previousSubmission && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-white rounded-[5px] p-3 border border-[#FDE68A]">
                          <div className="space-y-2 md:pr-2 md:border-r md:border-[#E2E8F0]">
                            <div className="text-[11px] font-semibold text-[#92400E] flex items-center justify-between">
                              <span>上次打回提交（第 {lastRev.round} 轮）</span>
                              <span className="font-num font-normal text-[#64748B]">
                                {lastRev.previousSubmission.submittedAt || '-'}
                              </span>
                            </div>
                            {lastRev.previousSubmission.imageUrls?.length > 0 ? (
                              <div className="flex flex-wrap gap-2">
                                {lastRev.previousSubmission.imageUrls.map((url, idx) => (
                                  <button
                                    key={`${url}-${idx}`}
                                    type="button"
                                    onClick={() => onZoomImage(lastRev.previousSubmission.imageUrls, idx)}
                                    className="relative rounded-[4px] overflow-hidden border border-[#E2E8F0] cursor-pointer"
                                  >
                                    <img
                                      src={url}
                                      alt={`旧图 ${idx + 1}`}
                                      className="w-16 h-20 object-cover opacity-85"
                                    />
                                    <span className="absolute bottom-0 inset-x-0 bg-[#0F172A]/75 text-white text-[9.5px] text-center">
                                      旧图 {idx + 1}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-[#64748B]">上次未传图</div>
                            )}
                            <div className="text-[12px] text-[#475569]">
                              上次文字：{lastRev.previousSubmission.inputText || '（未填文字）'}
                            </div>
                          </div>
                          <div className="space-y-2">
                            <div className="text-[11px] font-semibold text-[#065F46] flex flex-wrap items-center gap-1.5">
                              <span>本次重交素材</span>
                              {(() => {
                                const prevImgs = lastRev.previousSubmission?.imageUrls || [];
                                const currImgs = sub?.imageUrls || [];
                                const imgsChanged = JSON.stringify(prevImgs) !== JSON.stringify(currImgs);
                                const textChanged =
                                  String(lastRev.previousSubmission?.inputText || '').trim() !==
                                  String(sub?.inputText || '').trim();
                                const audioChanged =
                                  String(lastRev.previousSubmission?.audioUrl || '').trim() !==
                                  String(sub?.audioUrl || '').trim();
                                return (
                                  <>
                                    <span className={`px-1.5 py-0.5 rounded-[3px] text-[10px] ${imgsChanged ? 'bg-[#ECFDF5] text-[#065F46]' : 'bg-[#FFFBEB] text-[#92400E]'}`}>
                                      {imgsChanged ? '图片已换新' : '图片未更换'}
                                    </span>
                                    <span className={`px-1.5 py-0.5 rounded-[3px] text-[10px] ${textChanged ? 'bg-[#ECFDF5] text-[#065F46]' : 'bg-[#FFFBEB] text-[#92400E]'}`}>
                                      {textChanged ? '文字已修改' : '文字未改动'}
                                    </span>
                                    {(lastRev.previousSubmission?.audioUrl || sub?.audioUrl) && (
                                      <span className={`px-1.5 py-0.5 rounded-[3px] text-[10px] ${audioChanged ? 'bg-[#ECFDF5] text-[#065F46]' : 'bg-[#FFFBEB] text-[#92400E]'}`}>
                                        {audioChanged ? '原声已重录' : '原声未更换'}
                                      </span>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                            {sub?.imageUrls && sub.imageUrls.length > 0 ? (
                              <div className="flex flex-wrap gap-2">
                                {sub.imageUrls.map((url, idx) => (
                                  <button
                                    key={`curr-${url}-${idx}`}
                                    type="button"
                                    onClick={() => onZoomImage(sub.imageUrls, idx)}
                                    className="relative rounded-[4px] overflow-hidden border border-[#6EE7B7] cursor-pointer"
                                  >
                                    <img
                                      src={url}
                                      alt={`新图 ${idx + 1}`}
                                      className="w-16 h-20 object-cover"
                                    />
                                    <span className="absolute bottom-0 inset-x-0 bg-[#059669]/90 text-white text-[9.5px] text-center">
                                      新图 {idx + 1}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-[#64748B]">本次未传图</div>
                            )}
                            <div className="text-[12px] text-[#0F172A]">
                              本次文字：{sub?.inputText || '（未填文字）'}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 3-column side-by-side 3:4 photo gallery linked to right iPhone 17 preview */}
                {sub && (
                  <>
                    {sub.imageUrls && sub.imageUrls.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {sub.imageUrls.map((url, idx) => {
                          const selected = activeSlideIndex === idx && reviewPreviewSource === 'task';
                          return (
                            <figure key={`${url}-${idx}`} className="flex flex-col gap-1">
                              <div
                                onClick={() => {
                                  setActiveSlideIndex(idx);
                                  onReviewPreviewSourceChange('task');
                                }}
                                title="点击同步右侧 iPhone 17 预览图"
                                className={`relative aspect-[3/4] rounded-[6px] overflow-hidden bg-[#F3F5F8] cursor-pointer transition-colors ${
                                  selected
                                    ? 'border-2 border-[#E11D48]'
                                    : 'border border-[#E2E8F0] hover:border-[#94A3B8]'
                                }`}
                              >
                                <img
                                  src={url}
                                  alt={`实拍图 ${idx + 1}`}
                                  className="w-full h-full object-cover"
                                />
                                <span
                                  className={`absolute top-2 left-2 font-num text-[10.5px] font-semibold px-1.5 py-0.5 rounded-[3px] ${
                                    selected
                                      ? 'bg-[#E11D48] text-white'
                                      : 'bg-[#1E293B]/88 text-white'
                                  }`}
                                >
                                  {selected
                                    ? `预览中 · 图 ${idx + 1}${idx === 0 ? ' 首图' : ''}`
                                    : idx === 0
                                      ? '图 1 首图'
                                      : `图 ${idx + 1}`}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`放大查看图 ${idx + 1}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onZoomImage(sub.imageUrls, idx);
                                  }}
                                  className="absolute top-2 right-2 w-6 h-6 rounded-[4px] bg-white/95 text-[#0F172A] border border-[#E2E8F0] flex items-center justify-center hover:bg-white cursor-pointer"
                                >
                                  <ZoomIn className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <figcaption className="text-[11.5px] text-[#475569] font-medium">
                                实拍素材 {idx + 1}
                              </figcaption>
                            </figure>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="py-6 rounded-[6px] border border-dashed border-[#CBD5E1] bg-[#F3F5F8] text-center text-[12px] text-[#64748B]">
                        博主未上传实拍图片
                      </div>
                    )}

                    {/* Voice & real objective evidence bar */}
                    <div className="p-3 rounded-[6px] border border-[#E2E8F0] bg-[#F3F5F8] flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-num text-[11.5px] font-semibold text-[#0F172A]">
                            {sub.audioUrl
                              ? `原声语音 ${formatAudioClock(sub.audioDurationSec)}`
                              : '文字提交（无原声）'}
                          </span>
                          {sub.audioUrl && (
                            <div className="inline-flex items-center bg-white border border-[#E2E8F0] rounded-[4px] p-0.5">
                              {([1, 1.5, 2] as const).map((rate) => (
                                <button
                                  key={rate}
                                  type="button"
                                  onClick={() => setPlaybackRate(rate)}
                                  className={`px-1.5 py-0.5 rounded-[3px] font-num text-[10.5px] font-semibold cursor-pointer ${
                                    playbackRate === rate
                                      ? 'bg-[#1E293B] text-white'
                                      : 'text-[#475569] hover:text-[#0F172A]'
                                  }`}
                                >
                                  {rate.toFixed(1)}x
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Honest, live-computed signals only */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] bg-[#ECFDF5] text-[#065F46] px-2 py-0.5 rounded-[4px] font-num">
                            已传 {sub.imageUrls?.length || 0} 图
                          </span>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-[4px] font-medium ${
                              riskWords.length === 0
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : 'bg-[#FFFBEB] text-[#92400E]'
                            }`}
                          >
                            {riskWords.length === 0
                              ? '未命中违禁词'
                              : `命中风险词: ${riskWords.slice(0, 2).join('、')}`}
                          </span>
                        </div>
                      </div>

                      {sub.audioUrl && (
                        <audio
                          ref={audioPlayerRef}
                          controls
                          preload="metadata"
                          src={sub.audioUrl}
                          onPlay={(e) => {
                            e.currentTarget.playbackRate = playbackRate;
                          }}
                          className="h-9 w-full"
                        />
                      )}

                      <p className="text-[13px] text-[#0F172A] leading-relaxed">
                        {sub.inputText ? (
                          <>「{sub.inputText}」</>
                        ) : sub.audioUrl ? (
                          <span className="text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] px-2 py-0.5 rounded-[4px] text-[12px]">
                            {(sub as any).asrStatus === 'pending'
                              ? '后台语音转写中，稍后刷新自动回填文字（现在即可 1.0x 试听原声）'
                              : sub.asrTranscript
                                ? '博主仅录了原声语音，请查看下方转写或 1.0x 试听'
                                : (sub as any).asrHint || '未获取语音转写文本，请点击上方 1.0x 试听原声'}
                          </span>
                        ) : (
                          <span className="text-[#64748B]">（博主未填写文字感受）</span>
                        )}
                      </p>
                      {sub.asrTranscript && sub.asrTranscript !== sub.inputText && (
                        <p className="text-[12px] text-[#475569]">
                          <span className="font-semibold">语音转写：</span>
                          {sub.asrTranscript}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Task Acceptance Criteria Reference Strip (same rubric AI uses) */}
              {sub && isPendingReview && (mt.orchestration?.acceptanceCriteria?.length || 0) > 0 && (
                <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                    <span className="font-bold text-[#0F172A]">本任务达标标准（AI 与人工共用）</span>
                    <span className="text-[#64748B]">忽略错别字 · 文字与语音等价 · 实拍画面请一眼复核</span>
                  </div>
                  <div className="space-y-1">
                    {mt.orchestration!.acceptanceCriteria!.map((crit, idx) => (
                      <div key={crit.id || idx} className="text-[12px] text-[#334155] leading-snug">
                        <span className="font-semibold text-[#0F172A]">{idx + 1}. {crit.title}：</span>
                        <span>{crit.requirement}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* AI Content Researcher Side-by-Side Material Card (v5.5.0) */}
              {isPendingReview && (
                <div className="rounded-[8px] border border-[#C7D2FE] bg-[#EEF2FF]/60 px-3.5 py-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      <span className="font-bold text-[#1E1B4B]">AI 内容研究员 · 并行深度内容素材</span>
                      {mt.aiContentMaterial?.status === 'ready' || mt.aiContentMaterial?.status === 'approved' ? (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#4F46E5] text-white text-[10.5px] font-semibold">
                          v{mt.aiContentMaterial.version} · {mt.aiContentMaterial.depthType === 'deep_guide' ? '深度科普指南' : mt.aiContentMaterial.depthType === 'comparison' ? '对比解析' : '内容底稿'}
                        </span>
                      ) : mt.aiContentMaterial?.status === 'generating' ? (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#E0E7FF] text-[#3730A3] text-[10.5px] font-medium">
                          后台生成中…
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-[4px] bg-white border border-[#C7D2FE] text-[#4338CA] text-[10.5px]">
                          待生成
                        </span>
                      )}
                      {mt.aiContentMaterial?.fullResearchText && (
                        <span className="font-num text-[11px] text-[#4338CA]">
                          {[...mt.aiContentMaterial.fullResearchText].length} 字
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {mt.aiContentMaterial?.fullResearchText && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedResearchTaskId(expandedResearchTaskId === mt.id ? null : mt.id)
                          }
                          className="px-2 py-1 rounded-[5px] bg-white border border-[#C7D2FE] text-[#3730A3] text-[11px] font-medium cursor-pointer hover:bg-[#E0E7FF]/60"
                        >
                          {expandedResearchTaskId === mt.id ? '收起底稿' : '展开查看全文'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={runningResearchTaskId === mt.id}
                        onClick={() => handleRegenerateResearch(mt.id, false)}
                        className="px-2.5 py-1 rounded-[5px] bg-white border border-[#C7D2FE] text-[#312E81] text-[11px] font-medium cursor-pointer hover:bg-[#E0E7FF]/70 disabled:opacity-50"
                      >
                        {runningResearchTaskId === mt.id
                          ? '研究中…'
                          : mt.aiContentMaterial?.fullResearchText
                            ? '重新生成'
                            : '立即生成内容素材'}
                      </button>
                    </div>
                  </div>

                  {mt.aiContentMaterial?.summary ? (
                    <div className="text-[12px] text-[#1E293B] bg-white/85 rounded-[6px] border border-[#E0E7FF] px-3 py-2 leading-relaxed">
                      <span className="font-semibold text-[#312E81]">核心结论：</span>
                      {mt.aiContentMaterial.summary}
                    </div>
                  ) : (
                    <div className="text-[11.5px] text-[#4338CA]">
                      AI 内容研究员独立产出无字数/排版枷锁的深度素材，验收通过后将与博主实拍图一起交给「AI 笔记主笔 + AI 视觉导演」。
                    </div>
                  )}

                  {expandedResearchTaskId === mt.id && mt.aiContentMaterial?.fullResearchText && (
                    <div className="bg-white rounded-[6px] border border-[#E0E7FF] p-3 max-h-72 overflow-y-auto space-y-2.5 text-[12px] text-[#1E293B] leading-relaxed">
                      {mt.aiContentMaterial.sections && mt.aiContentMaterial.sections.length > 0 ? (
                        mt.aiContentMaterial.sections.map((sec, sIdx) => (
                          <div key={`${sec.heading}-${sIdx}`} className="space-y-1">
                            <div className="font-bold text-[#312E81]">{sec.heading}</div>
                            <ul className="list-disc pl-4 space-y-0.5 text-[#334155]">
                              {sec.points.map((pt, pIdx) => (
                                <li key={pIdx}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        ))
                      ) : (
                        <pre className="whitespace-pre-wrap font-sans">{mt.aiContentMaterial.fullResearchText}</pre>
                      )}
                      {Array.isArray(mt.aiContentMaterial.revisionHistory) &&
                        mt.aiContentMaterial.revisionHistory.length > 0 && (
                          <div className="pt-2 border-t border-[#E0E7FF] space-y-1">
                            <div className="text-[10.5px] font-semibold text-[#4338CA]">迭代留痕</div>
                            {mt.aiContentMaterial.revisionHistory
                              .slice()
                              .reverse()
                              .map((rev) => (
                                <div key={rev.id} className="text-[10.5px] text-[#475569]">
                                  v{rev.version} · {rev.at} · {rev.actor}：{rev.instruction}
                                  {typeof rev.charCount === 'number' ? `（${rev.charCount}字）` : ''}
                                </div>
                              ))}
                          </div>
                        )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <input
                      value={researchFeedbackMap[mt.id] || ''}
                      onChange={(e) =>
                        setResearchFeedbackMap((prev) => ({ ...prev, [mt.id]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (researchFeedbackMap[mt.id] || '').trim()) {
                          e.preventDefault();
                          handleRegenerateResearch(mt.id, true);
                        }
                      }}
                      placeholder="给 AI 内容研究员提意见，如：补全三种酸浓度梯度、建立耐受周期和翻车急救..."
                      className="ts-input flex-1 min-w-[200px] px-2.5 py-1.5 text-[11.5px] bg-white"
                    />
                    <button
                      type="button"
                      disabled={
                        runningResearchTaskId === mt.id || !(researchFeedbackMap[mt.id] || '').trim()
                      }
                      onClick={() => handleRegenerateResearch(mt.id, true)}
                      className="px-3 py-1.5 rounded-[6px] bg-[#4F46E5] text-white text-[11.5px] font-semibold cursor-pointer hover:bg-[#4338CA] disabled:opacity-45 shrink-0"
                    >
                      {runningResearchTaskId === mt.id ? '生成中…' : '反馈并重出素材'}
                    </button>
                  </div>
                </div>
              )}

              {/* AI Pre-Review Advisory Card (visible to ops ONLY, immutable once ready) */}
              {sub && isPendingReview && (
                <div
                  className={`rounded-[8px] border px-3.5 py-2.5 space-y-2 ${
                    mt.aiPreReview?.status === 'ready'
                      ? mt.aiPreReview.suggestedDecision === 'approve'
                        ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                        : 'bg-[#FFFBEB] border-[#F59E0B]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      <span className="font-bold text-[#0F172A]">AI 预审建议</span>
                      {mt.aiPreReview?.status === 'ready' ? (
                        <>
                          <span
                            className={`px-2 py-0.5 rounded-[4px] font-semibold text-[11px] ${
                              mt.aiPreReview.suggestedDecision === 'approve'
                                ? 'bg-[#059669] text-white'
                                : 'bg-[#D97706] text-white'
                            }`}
                          >
                            {mt.aiPreReview.suggestedDecision === 'approve' ? '建议通过' : '建议打回'}
                          </span>
                          <span className="font-num text-[11.5px] text-[#334155]">
                            评分 {mt.aiPreReview.score}
                          </span>
                          <span className="text-[11px] text-[#64748B]">
                            {mt.aiPreReview.usedLlm ? '大模型预审 · 已锁定' : '规则兜底预审 · 已锁定'}
                          </span>
                        </>
                      ) : mt.aiPreReview?.status === 'pending' ? (
                        <span className="text-[#475569]">正在后台异步预审素材…</span>
                      ) : (
                        <span className="text-[#64748B]">尚未执行 AI 预审</span>
                      )}
                    </div>
                    {!mt.aiPreReview && (
                      <button
                        type="button"
                        disabled={runningPreReviewId === mt.id}
                        onClick={() => handleRunManualPreReview(mt.id)}
                        className="px-2.5 py-1 rounded-[5px] bg-white border border-[#CBD5E1] text-[#0F172A] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[#F1F5F9] disabled:opacity-50"
                      >
                        {runningPreReviewId === mt.id ? '预审中…' : '触发一次 AI 预审'}
                      </button>
                    )}
                    {mt.aiPreReview?.status === 'ready' && mt.aiPreReview.suggestedDecision === 'reject' && (
                      <button
                        type="button"
                        onClick={() =>
                          setRejectTips((prev) => ({ ...prev, [mt.id]: mt.aiPreReview!.opinion }))
                        }
                        className="px-2 py-0.5 rounded-[4px] bg-white border border-[#F59E0B] text-[#92400E] text-[11px] font-medium cursor-pointer hover:bg-[#FEF3C7]"
                      >
                        重填 AI 建议意见
                      </button>
                    )}
                  </div>

                  {mt.aiPreReview?.status === 'ready' && (
                    <>
                      <p className="text-[12px] text-[#334155] leading-relaxed">
                        {mt.aiPreReview.opinion}
                      </p>
                      {Array.isArray(mt.aiPreReview.checklist) && mt.aiPreReview.checklist.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {mt.aiPreReview.checklist.map((ck, idx) => (
                            <span
                              key={idx}
                              title={ck.note}
                              className={`text-[11px] px-2 py-0.5 rounded bg-white border ${
                                ck.passed
                                  ? 'border-[#A7F3D0] text-[#065F46]'
                                  : 'border-[#FCD34D] text-[#92400E]'
                              }`}
                            >
                              {ck.passed ? '✓' : '✗'} {ck.item}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="text-[10.5px] text-[#64748B]">
                        {mt.aiPreReview.suggestedDecision === 'reject'
                          ? '已将 AI 建议打回意见自动填入下方批注框（可直接修改）；预审结果已锁定以保证 AI 一致率对比客观真实。'
                          : '核心素材达标；请一眼复核实拍画面后按 Enter 快速通过，或直接填写打回理由（预审结果已锁定，不支持重审）。'}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Sticky-feeling fast decision dock */}
              {!isPendingReview && !showActionEditor && (
                <div className="pt-2.5 border-t border-[#E2E8F0] flex justify-end">
                  <button
                    type="button"
                    onClick={() => setOverrideOpenMap((prev) => ({ ...prev, [mt.id]: true }))}
                    className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                  >
                    重新改判
                  </button>
                </div>
              )}

              {sub && showActionEditor && (
                <div className="pt-2.5 border-t border-[#E2E8F0] flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11.5px] text-[#475569] mr-0.5">快捷打回：</span>
                    {quickRejectReasons.map((reason) => (
                      <button
                        key={reason}
                        type="button"
                        onClick={() =>
                          setRejectTips((prev) => {
                            const existing = String(prev[mt.id] || '').trim();
                            if (existing.includes(reason)) return prev;
                            return {
                              ...prev,
                              [mt.id]: existing ? `${existing}；${reason}` : reason,
                            };
                          })
                        }
                        className="px-2 py-0.5 rounded-[4px] border border-[#E2E8F0] bg-[#F3F5F8] hover:border-[#E11D48] hover:text-[#BE123C] text-[11.5px] text-[#0F172A] cursor-pointer transition-colors"
                      >
                        {reason}
                      </button>
                    ))}
                  </div>

                  {recordingTaskId === mt.id && (
                    <div className="text-[12px] bg-[#FFF1F2] text-[#BE123C] px-3 py-1.5 rounded-[5px] border border-[#FECDD3]">
                      正在录音识别中，请直接说出未通过的理由...
                      {interimSpeechText ? (
                        <span className="ml-1.5 font-semibold text-[#0F172A]">「{interimSpeechText}」</span>
                      ) : null}
                    </div>
                  )}

                  {uploadingVoiceTaskId === mt.id && (
                    <div className="text-[11.5px] text-[#475569]">正在保存审核语音...</div>
                  )}

                  {reviewAudioUrls[mt.id] && (
                    <div className="flex flex-wrap items-center gap-2 bg-[#F3F5F8] px-3 py-1.5 rounded-[5px] border border-[#E2E8F0]">
                      <span className="text-[11.5px] text-[#0F172A] font-medium">审核语音留档：</span>
                      <audio controls preload="none" src={reviewAudioUrls[mt.id]} className="h-8 max-w-full" />
                      <button
                        type="button"
                        onClick={() =>
                          setReviewAudioUrls((prev) => {
                            const next = { ...prev };
                            delete next[mt.id];
                            return next;
                          })
                        }
                        className="text-[11px] text-[#475569] hover:text-[#BE123C] cursor-pointer"
                      >
                        移除
                      </button>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                    <textarea
                      id={`reject-tip-${mt.id}`}
                      rows={2}
                      value={rejectTips[mt.id] || ''}
                      onChange={(e) =>
                        setRejectTips((prev) => ({ ...prev, [mt.id]: e.target.value }))
                      }
                      placeholder="输入打回/鼓励批注（打回必填），或点击右侧口述意见..."
                      className="ts-input flex-1 min-w-[210px] bg-[#F3F5F8] px-3 py-2 text-[12.5px] leading-relaxed resize-y"
                    />
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => startVoiceFeedback(mt.id)}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-[5px] text-[12px] font-medium cursor-pointer shrink-0 transition-colors ${
                        recordingTaskId === mt.id
                          ? 'bg-[#E11D48] text-white animate-pulse'
                          : 'border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F3F5F8]'
                      }`}
                    >
                      {recordingTaskId === mt.id ? (
                        <>
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>停止录音</span>
                        </>
                      ) : (
                        <>
                          <Mic className="w-3.5 h-3.5 text-[#E11D48]" />
                          <span>语音批注</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={reviewingId === mt.id}
                      onClick={() => handleAdminReview(mt.id, 'reject')}
                      className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>
                        {mt.status === 'approved'
                          ? `撤销通过 (-${mt.rewardTokens})`
                          : '打回修改 [R]'}
                      </span>
                    </button>
                    {mt.status !== 'approved' && (
                      <button
                        type="button"
                        disabled={reviewingId === mt.id}
                        onClick={() => handleAdminReview(mt.id, 'approve')}
                        className="ts-btn-accent px-4 py-1.5 text-[12px] font-num inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>通过并切下一条 (+{mt.rewardTokens} · Enter)</span>
                      </button>
                    )}
                    {!isPendingReview && (
                      <button
                        type="button"
                        onClick={() =>
                          setOverrideOpenMap((prev) => ({ ...prev, [mt.id]: false }))
                        }
                        className="text-[12px] text-[#475569] hover:text-[#0F172A] px-1.5 cursor-pointer"
                      >
                        收起
                      </button>
                    )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* Right column (5/12 ≈ 42%): zero-click persistent iPhone 17 1:1 preview */}
        <section
          aria-label="小红书真机实时预览"
          className="lg:col-span-5 lg:sticky lg:top-[60px] rounded-[8px] border border-[#E2E8F0] bg-[#E9EDF2] p-3.5 flex flex-col items-center gap-2.5"
        >
          {mt ? (
            <>
              <div className="w-full flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#0F172A]">
                  iPhone 17 · 小红书 1:1 实时预览
                </span>
                {activeReviewMatchedPost && mt.submission && (
                  <div className="inline-flex items-center bg-white border border-[#E2E8F0] rounded-[5px] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onReviewPreviewSourceChange('task')}
                      className={`px-2 py-0.5 rounded-[4px] cursor-pointer font-medium ${
                        reviewPreviewSource === 'task'
                          ? 'bg-[#1E293B] text-white'
                          : 'text-[#475569]'
                      }`}
                    >
                      本次交稿直出
                    </button>
                    <button
                      type="button"
                      onClick={() => onReviewPreviewSourceChange('post')}
                      className={`px-2 py-0.5 rounded-[4px] cursor-pointer font-medium ${
                        reviewPreviewSource === 'post'
                          ? 'bg-[#1E293B] text-white'
                          : 'text-[#475569]'
                      }`}
                    >
                      今日成稿
                    </button>
                  </div>
                )}
              </div>

              {reviewPreviewSource === 'post' && activeReviewMatchedPost ? (
                <XhsOneToOnePreview
                  theme="saas"
                  authorName={c?.name || '博主'}
                  authorHandle={c?.xhsHandle}
                  avatarText={c?.avatarText}
                  niche={c?.niche}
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
                  onZoomImage={onZoomImage}
                  statusBadge={
                    activeReviewMatchedPost.publishStatus === 'pending_confirm'
                      ? '待确认成稿'
                      : activeReviewMatchedPost.publishStatus === 'ready'
                        ? '已下发博主'
                        : activeReviewMatchedPost.publishStatus === 'claimed'
                          ? '博主已领取'
                          : '已核销发布'
                  }
                  footerNote={
                    <button
                      type="button"
                      onClick={() => onOpenXhsPost(mt.creatorId, activeReviewMatchedPost)}
                      className="text-[12px] text-[#BE123C] hover:underline font-medium cursor-pointer"
                    >
                      前往「笔记中心」精修文案 / 换首图 →
                    </button>
                  }
                />
              ) : (
                <XhsOneToOnePreview
                  theme="saas"
                  authorName={c?.name || '博主'}
                  authorHandle={c?.xhsHandle}
                  avatarText={c?.avatarText}
                  niche={c?.niche}
                  title={cleanTaskPreviewTitle(mt.title)}
                  body={
                    mt.submission?.inputText ||
                    mt.submission?.asrTranscript ||
                    '（该条任务尚未上传文字或正在等待提交）'
                  }
                  tags={formatShortPreviewTags(c?.niche)}
                  imageUrls={mt.submission?.imageUrls || []}
                  activeSlideIndex={activeSlideIndex}
                  onSlideChange={setActiveSlideIndex}
                  onZoomImage={onZoomImage}
                  statusBadge="本次交稿直出"
                  footerNote={
                    activeReviewMatchedPost ? (
                      <button
                        type="button"
                        onClick={() => onOpenXhsPost(mt.creatorId, activeReviewMatchedPost)}
                        className="text-[12px] text-[#BE123C] hover:underline font-medium cursor-pointer"
                      >
                        前往「笔记中心」精修文案 / 换首图 →
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#64748B]">
                        点击左侧实拍图可联动切换预览图序
                      </span>
                    )
                  }
                />
              )}
            </>
          ) : (
            <div className="py-20 px-6 text-center text-[12.5px] text-[#475569]">
              {reviewPool === 'pending_review'
                ? '当前没有待审核任务，博主提交后将在此零点击展示 iPhone 17 1:1 效果'
                : '暂无可预览的已审核记录'}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
