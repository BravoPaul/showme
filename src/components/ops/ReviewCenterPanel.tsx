import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  History,
  Mic,
  ShieldCheck,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import { CreatorProfile, DailyXhsPost, MicroTask } from '../../types';
import { api } from '../../api';
import { XhsOneToOnePreview } from '../XhsOneToOnePreview';
import { cleanChineseSpeech, blobToBase64 } from './utils';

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
  onOpenXhsPost: (creatorId: string, post?: DailyXhsPost | null) => void;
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
  onZoomImage,
  onNotify,
}) => {
  const [reviewedSubFilter, setReviewedSubFilter] = useState<'all' | 'approved' | 'rejected'>('all');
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
  } | null>(null);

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
  recordingTaskIdRef.current = recordingTaskId;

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

  const visibleReviewTasks = useMemo(() => {
    const byCreator =
      reviewCreatorFilter === 'all'
        ? microTasks
        : microTasks.filter((t) => t.creatorId === reviewCreatorFilter);
    if (reviewPool === 'pending_review') {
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

  useEffect(() => {
    if (visibleReviewTasks.length === 0) {
      if (activeReviewTaskId) setActiveReviewTaskId('');
      return;
    }
    if (!activeReviewTaskId || !visibleReviewTasks.some((t) => t.id === activeReviewTaskId)) {
      setActiveReviewTaskId(visibleReviewTasks[0].id);
    }
  }, [visibleReviewTasks, activeReviewTaskId]);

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

  // If user switches to a different task while actively recording on another task, cancel stale session safely
  useEffect(() => {
    if (
      recordingTaskIdRef.current &&
      activeReviewTaskId &&
      recordingTaskIdRef.current !== activeReviewTaskId
    ) {
      stopVoiceFeedback(true);
    }
  }, [activeReviewTaskId]);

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

  const handleAdminReview = async (taskId: string, decision: 'approve' | 'reject') => {
    if (recordingTaskId === taskId) {
      stopVoiceFeedback(true);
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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-8 ts-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onReviewPoolChange('pending_review');
                onReviewPreviewSourceChange('task');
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
              onClick={() => onReviewPoolChange('reviewed')}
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
            onChange={(e) => onReviewCreatorFilterChange(e.target.value)}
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
                  setRecentApprovedBanner(null);
                  onOpenXhsPost(recentApprovedBanner.creatorId, targetPost);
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

        {reviewPool === 'pending_review' && visibleReviewTasks.length > 1 && (
          <div className="text-[11px] text-[#616773] flex items-center justify-between px-1">
            <span>按「先交先审」顺序排列，新提交自动追加在队列底部，不会打断你当前审批</span>
            <span className="font-num">当前共 {visibleReviewTasks.length} 条待审</span>
          </div>
        )}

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
              {reviewPool === 'pending_review' ? '当前没有待审核任务' : '暂无已审核记录'}
            </div>
            <div className="text-[12px] text-[#616773]">
              {reviewPool === 'pending_review'
                ? '所有任务均已处理完毕；审完的任务会自动进入「已审核」池。'
                : '在「待审核」池完成审批后，记录会自动归档到这里。'}
            </div>
            {reviewPool === 'pending_review' && reviewedTasksAll.length > 0 && (
              <button
                type="button"
                onClick={() => onReviewPoolChange('reviewed')}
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
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-medium font-num">
                          素材库余量 {c?.materialPoolCount ?? 0} 篇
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
                      {(mt.examples?.text || (mt.examples?.imageUrls?.length || 0) > 0) && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedExampleMap((prev) => ({
                                ...prev,
                                [mt.id]: !prev[mt.id],
                              }));
                            }}
                            className="text-[11px] text-[#1D4ED8] hover:underline font-medium cursor-pointer"
                          >
                            {expandedExampleMap[mt.id]
                              ? '收起派发示例'
                              : `查看派发示例（${mt.examples?.text ? '文案' : ''}${mt.examples?.text && (mt.examples?.imageUrls?.length || 0) > 0 ? ' + ' : ''}${(mt.examples?.imageUrls?.length || 0) > 0 ? `${mt.examples?.imageUrls?.length} 张图` : ''}）`}
                          </button>
                          {expandedExampleMap[mt.id] && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="mt-1.5 rounded-lg bg-[#F5F6F8] p-2.5 space-y-2 text-[12px] text-[#3A3F47]"
                            >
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
                                      className="rounded overflow-hidden border border-[var(--line)] cursor-pointer"
                                    >
                                      <img
                                        src={url}
                                        alt={`派发示例图 ${idx + 1}`}
                                        className="w-16 h-16 object-cover"
                                      />
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {isPendingReview && sub && (
                          <>
                            <button
                              type="button"
                              disabled={reviewingId === mt.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleAdminReview(mt.id, 'approve');
                              }}
                              className="ts-btn-primary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              快速通过 (+{mt.rewardTokens})
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const el = document.getElementById(`reject-tip-${mt.id}`);
                                if (el) {
                                  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                  el.focus();
                                }
                              }}
                              className="ts-btn-secondary px-2.5 py-1 text-[11px] text-[#DC2626] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              填写打回意见
                            </button>
                          </>
                        )}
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
                      </div>
                      {sub?.submittedAt && (
                        <span className="text-[11px] text-[#616773] font-num">
                          提交于 {sub.submittedAt}
                        </span>
                      )}
                    </div>
                  </div>

                  {sub?.creatorNote && (
                    <div className="rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] px-3 py-2 text-[12px] text-[#1E3A8A]">
                      <strong>博主捎话：</strong>
                      {sub.creatorNote}
                    </div>
                  )}

                  {mt.status === 'rejected' && rr?.statusText && (
                    <div className="rounded-lg bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 space-y-1.5">
                      <div className="text-[13px] text-[#B91C1C] font-semibold">
                        未通过的理由：{rr.statusText}
                      </div>
                      {(rr.opsReview?.aiStructured?.actionItems?.length || 0) > 0 && (
                        <div className="text-[12px] text-[#111315]">
                          AI 整理要点：{rr.opsReview?.aiStructured?.actionItems.join('；')}
                        </div>
                      )}
                      {rr.opsReview?.rawTranscript &&
                        rr.opsReview.rawTranscript !== rr.statusText && (
                          <div className="text-[11px] text-[#4B5563]">
                            审稿随口原话：「{rr.opsReview.rawTranscript}」
                          </div>
                        )}
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#616773]">
                        <span>
                          审核人：{rr.reviewerName || '运营审核员'}
                          {rr.opsReview?.source === 'miniprogram' ? '（小程序端）' : ''}（{rr.reviewedAt}）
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
                          preload="none"
                          src={rr.feedbackAudioUrl}
                          className="h-8 max-w-full pt-1"
                        />
                      )}
                    </div>
                  )}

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
                          const p = xhsPosts.find(
                            (x) => x.creatorId === mt.creatorId && x.dateStr === mt.dateStr
                          );
                          onOpenXhsPost(mt.creatorId, p);
                        }}
                        className="underline font-medium cursor-pointer"
                      >
                        去今日笔记确认下发 →
                      </button>
                    </div>
                  )}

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
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-white/95 rounded-lg p-3 border border-[#FDE68A]">
                            <div className="space-y-2 md:pr-2 md:border-r md:border-[var(--line)]">
                              <div className="text-[11px] font-semibold text-[#B45309] flex items-center justify-between">
                                <span>上次打回提交（第 {lastRev.round} 轮）</span>
                                <span className="font-num font-normal text-[#616773]">
                                  {lastRev.previousSubmission.submittedAt || '-'}
                                </span>
                              </div>
                              {lastRev.previousSubmission.imageUrls?.length > 0 ? (
                                <div className="flex flex-wrap gap-2">
                                  {lastRev.previousSubmission.imageUrls.map((url, idx) => (
                                    <button
                                      key={`${url}-${idx}`}
                                      type="button"
                                      onClick={() =>
                                        onZoomImage(lastRev.previousSubmission.imageUrls, idx)
                                      }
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
                              ) : (
                                <div className="text-[11px] text-[#9CA3AF]">上次未传图</div>
                              )}
                              <div className="text-[12px] text-[#4B5563]">
                                <span className="text-[#9CA3AF]">上次文字：</span>
                                {lastRev.previousSubmission.inputText || '（未填文字）'}
                              </div>
                              {lastRev.previousSubmission.audioUrl && (
                                <audio
                                  controls
                                  preload="none"
                                  src={lastRev.previousSubmission.audioUrl}
                                  className="h-8 max-w-full"
                                />
                              )}
                            </div>

                            <div className="space-y-2">
                              <div className="text-[11px] font-semibold text-[#15803D] flex flex-wrap items-center justify-between gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>本次重交素材</span>
                                  {(() => {
                                    const prevImgs = lastRev.previousSubmission?.imageUrls || [];
                                    const currImgs = sub?.imageUrls || [];
                                    const imgsChanged =
                                      JSON.stringify(prevImgs) !== JSON.stringify(currImgs);
                                    const prevTxt = String(
                                      lastRev.previousSubmission?.inputText || ''
                                    ).trim();
                                    const currTxt = String(sub?.inputText || '').trim();
                                    const textChanged = prevTxt !== currTxt;
                                    return (
                                      <>
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                            imgsChanged
                                              ? 'bg-[#ECFDF3] text-[#15803D]'
                                              : 'bg-[#FEF3C7] text-[#B45309]'
                                          }`}
                                        >
                                          {imgsChanged ? '图片已换新' : '图片未更换'}
                                        </span>
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                            textChanged
                                              ? 'bg-[#ECFDF3] text-[#15803D]'
                                              : 'bg-[#FEF3C7] text-[#B45309]'
                                          }`}
                                        >
                                          {textChanged ? '口述已修改' : '文字未改动'}
                                        </span>
                                      </>
                                    );
                                  })()}
                                </div>
                                <span className="font-num font-normal text-[#616773]">
                                  {sub?.submittedAt || '-'}
                                </span>
                              </div>
                              {sub?.imageUrls && sub.imageUrls.length > 0 ? (
                                <div className="flex flex-wrap gap-2">
                                  {sub.imageUrls.map((url, idx) => (
                                    <button
                                      key={`curr-${url}-${idx}`}
                                      type="button"
                                      onClick={() => onZoomImage(sub.imageUrls, idx)}
                                      className="relative rounded overflow-hidden border border-[#86EFAC] cursor-pointer"
                                    >
                                      <img
                                        src={url}
                                        alt={`新图 ${idx + 1}`}
                                        className="w-20 h-20 object-cover"
                                      />
                                      <span className="absolute bottom-0 inset-x-0 bg-[#15803D]/85 text-white text-[9px] text-center">
                                        新图 {idx + 1}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-[11px] text-[#9CA3AF]">本次未传图</div>
                              )}
                              <div className="text-[12px] text-[#111315]">
                                <span className="text-[#616773]">本次文字：</span>
                                {sub?.inputText || '（未填文字）'}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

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
                                onZoomImage(sub.imageUrls, idx);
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
                              preload="none"
                              src={sub.audioUrl}
                              className="h-9 max-w-full"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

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
                                setRejectTips((prev) => {
                                  const existing = String(prev[mt.id] || '').trim();
                                  if (existing.includes(reason)) return prev;
                                  return {
                                    ...prev,
                                    [mt.id]: existing ? `${existing}；${reason}` : reason,
                                  };
                                })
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
                            preload="none"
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
                        id={`reject-tip-${mt.id}`}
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
                    onClick={() => onReviewPreviewSourceChange('post')}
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
                    onClick={() => onReviewPreviewSourceChange('task')}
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
                niche={activeReviewCreator?.niche}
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
              />
            ) : (
              <XhsOneToOnePreview
                authorName={activeReviewCreator?.name || '博主'}
                authorHandle={activeReviewCreator?.xhsHandle}
                avatarText={activeReviewCreator?.avatarText}
                niche={activeReviewCreator?.niche}
                title={cleanTaskPreviewTitle(activeReviewTask.title)}
                body={
                  activeReviewTask.submission?.inputText ||
                  activeReviewTask.submission?.asrTranscript ||
                  '（该条任务尚未上传文字或正在等待提交）'
                }
                tags={formatShortPreviewTags(activeReviewCreator?.niche)}
                imageUrls={activeReviewTask.submission?.imageUrls || []}
                onZoomImage={onZoomImage}
                statusBadge="本次交稿直出"
              />
            )}

            {activeReviewMatchedPost && (
              <button
                type="button"
                onClick={() => onOpenXhsPost(activeReviewTask.creatorId, activeReviewMatchedPost)}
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
  );
};
