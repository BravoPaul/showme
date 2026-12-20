import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Edit3,
  ImagePlus,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  BenchmarkStylePreset,
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  MicroTask,
  Organization,
} from '../../types';
import { api } from '../../api';
import { blobToBase64, cleanChineseSpeech, fileToBase64 } from './utils';
import { findLinkedPostsForTask } from './xhsPostHelpers';

interface TaskDispatchPanelProps {
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  creatorMap: Record<string, CreatorProfile>;
  microTasks: MicroTask[];
  contentTopics?: ContentTopic[];
  initialTopicId?: string;
  onClearInitialTopic?: () => void;
  onContentTopicsChange?: (topics: ContentTopic[]) => void;
  onXhsPostsChange?: (posts: DailyXhsPost[]) => void;
  todayStr: string;
  tomorrowStr: string;
  selectedCreatorId: string;
  initialOrgId?: string;
  pendingReviewCount?: number;
  onSwitchSubTab?: (sub: 'review' | 'dispatch') => void;
  onSelectedCreatorIdChange: (creatorId: string) => void;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onCreatorsChange?: (creators: CreatorProfile[]) => void;
  xhsPosts?: DailyXhsPost[];
  onOpenXhsPost?: (
    creatorId: string,
    post?: DailyXhsPost | null,
    options?: { standalone?: boolean }
  ) => void;
  focusedTaskSignal?: { taskId: string; nonce: number } | null;
  onZoomImage?: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

function parseKeywordsText(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of String(raw || '').split(/[,，、;；\n\s]+/)) {
    const clean = piece.replace(/^#/, '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

export const TaskDispatchPanel: React.FC<TaskDispatchPanelProps> = ({
  organizations,
  humanCreators,
  creatorMap,
  microTasks,
  contentTopics = [],
  initialTopicId = '',
  onClearInitialTopic,
  onContentTopicsChange,
  onXhsPostsChange,
  todayStr,
  tomorrowStr,
  selectedCreatorId,
  initialOrgId = '',
  pendingReviewCount = 0,
  onSwitchSubTab,
  onSelectedCreatorIdChange,
  onMicroTasksChange,
  onCreatorsChange,
  xhsPosts = [],
  onOpenXhsPost,
  focusedTaskSignal,
  onZoomImage,
  onNotify,
}) => {
  const [dispatchDateMode, setDispatchDateMode] = useState<'today' | 'tomorrow'>('today');
  const [dispatchMode, setDispatchMode] = useState<'topic' | 'quick'>(
    initialTopicId ? 'topic' : 'quick'
  );
  const [selectedTopicId, setSelectedTopicId] = useState<string>(initialTopicId || '');
  const [planFormat, setPlanFormat] = useState<'image_post' | 'video_script'>('image_post');
  const [planTitleDraft, setPlanTitleDraft] = useState('');
  const [planAngle, setPlanAngle] = useState('');
  const [planOutlineText, setPlanOutlineText] = useState('');
  const [planCoverDir, setPlanCoverDir] = useState('');
  const [planTaskTitle, setPlanTaskTitle] = useState('');
  const [planTaskInstruction, setPlanTaskInstruction] = useState('');
  const [planRewardTokens, setPlanRewardTokens] = useState(35);
  const [planRequireImage, setPlanRequireImage] = useState(true);
  const [planRequireVoiceOrText, setPlanRequireVoiceOrText] = useState(true);
  const [planExistingPostId, setPlanExistingPostId] = useState('');
  const [suggestingPlan, setSuggestingPlan] = useState(false);
  const [submittingPlan, setSubmittingPlan] = useState(false);

  useEffect(() => {
    if (initialTopicId) {
      setDispatchMode('topic');
      setSelectedTopicId(initialTopicId);
      setPlanExistingPostId('');
      onClearInitialTopic?.();
    }
  }, [initialTopicId, onClearInitialTopic]);

  const plannableTopics = useMemo(
    () =>
      contentTopics.filter(
        (t) => t.status === 'selected' || t.status === 'in_progress' || t.status === 'candidate'
      ),
    [contentTopics]
  );

  const activeTopic = useMemo(
    () =>
      plannableTopics.find((t) => t.id === selectedTopicId) ||
      contentTopics.find((t) => t.id === selectedTopicId) ||
      null,
    [plannableTopics, contentTopics, selectedTopicId]
  );

  const postsForActiveTopic = useMemo(() => {
    if (!activeTopic) return [];
    return xhsPosts.filter((p) => p.topicId === activeTopic.id);
  }, [xhsPosts, activeTopic]);

  const selectedExistingPostBoundTask = useMemo(() => {
    if (!planExistingPostId) return null;
    return (
      microTasks.find(
        (mt) =>
          mt.plannedPostId === planExistingPostId &&
          mt.status !== 'rejected' &&
          mt.status !== 'skipped'
      ) || null
    );
  }, [planExistingPostId, microTasks]);

  const handleAiSuggestPlan = async () => {
    if (!activeTopic) {
      onNotify('请先选择一个选题');
      return;
    }
    setSuggestingPlan(true);
    try {
      const res = await api.adminSuggestTopicContentPlan(activeTopic.id, {
        contentFormat: planFormat,
      });
      const sug = res.suggestion;
      setPlanAngle(sug.angle || '');
      setPlanOutlineText((sug.outlinePoints || []).join('\n'));
      setPlanCoverDir(sug.coverDirection || '');
      setPlanTitleDraft(sug.titleDraft || activeTopic.suggestedTitleHook || activeTopic.title.slice(0, 20));
      if (sug.taskTitle) setPlanTaskTitle(sug.taskTitle);
      if (sug.taskInstruction) setPlanTaskInstruction(sug.taskInstruction);
      onNotify('已 AI 起草内容方案与拍摄任务建议，请微调后选择路径 A / B');
    } catch (err: any) {
      onNotify(err?.message || 'AI 起草内容方案失败');
    } finally {
      setSuggestingPlan(false);
    }
  };

  const handleSubmitTopicPlan = async (needTask: boolean) => {
    if (!activeTopic) {
      onNotify('请先选择一个选题');
      return;
    }
    if (needTask && planExistingPostId && selectedExistingPostBoundTask) {
      onNotify('该立项笔记已绑定 1 个未结束的任务（严格 1 篇 ≤ 1 任务）');
      return;
    }
    setSubmittingPlan(true);
    try {
      const outlinePoints = planOutlineText
        .split('\n')
        .map((s) => s.replace(/^[-·•\d.、\s]+/, '').trim())
        .filter(Boolean);
      const res = await api.adminPlanPostFromTopic(activeTopic.id, {
        existingPostId: planExistingPostId || undefined,
        dateStr: dispatchDateStr,
        contentFormat: planFormat,
        title: planTitleDraft.trim() || activeTopic.suggestedTitleHook || activeTopic.title.slice(0, 20),
        contentPlan: {
          angle: planAngle.trim() || activeTopic.summary || activeTopic.title,
          outlinePoints: outlinePoints.length > 0 ? outlinePoints : [activeTopic.title],
          coverDirection: planCoverDir.trim() || undefined,
        },
        needTask,
        generateDraftNow: !needTask,
        taskTitle: needTask ? planTaskTitle.trim() || `围绕「${activeTopic.title.slice(0, 14)}」补实拍素材` : undefined,
        taskInstruction: needTask
          ? planTaskInstruction.trim() || '请按日常自然光拍 1–2 张真实画面，并补充 1 句真实体验原声。'
          : undefined,
        requireImage: needTask ? planRequireImage : undefined,
        minImages: needTask && planRequireImage ? 1 : 0,
        requireTextOrVoice: needTask ? planRequireVoiceOrText : undefined,
        rewardTokens: needTask ? planRewardTokens : undefined,
      });
      if (res.contentTopics && onContentTopicsChange) onContentTopicsChange(res.contentTopics);
      if (res.xhsPosts && onXhsPostsChange) onXhsPostsChange(res.xhsPosts);
      if (res.microTasks) onMicroTasksChange(res.microTasks);
      onNotify(
        needTask
          ? `已立项笔记并打包派发 1 个素材任务给「${creatorMap[activeTopic.creatorId]?.name || '博主'}」`
          : `已走路径 A 免任务直出成稿草稿，可前往笔记中心改稿/送审`
      );
      if (!needTask && onOpenXhsPost) {
        onOpenXhsPost(activeTopic.creatorId, res.post);
      }
    } catch (err: any) {
      onNotify(err?.message || '提交选题规划失败');
    } finally {
      setSubmittingPlan(false);
    }
  };
  const lastFocusedDispatchNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!focusedTaskSignal) return;
    if (lastFocusedDispatchNonceRef.current === focusedTaskSignal.nonce) return;
    lastFocusedDispatchNonceRef.current = focusedTaskSignal.nonce;
    const found = microTasks.find((t) => t.id === focusedTaskSignal.taskId);
    if (found && found.dateStr === tomorrowStr) {
      setDispatchDateMode('tomorrow');
    } else if (found && found.dateStr === todayStr) {
      setDispatchDateMode('today');
    }
  }, [focusedTaskSignal, microTasks, todayStr, tomorrowStr]);
  const dispatchDateStr = dispatchDateMode === 'tomorrow' ? tomorrowStr : todayStr;
  const [targetScope, setTargetScope] = useState<'creator' | 'org'>(initialOrgId ? 'org' : 'creator');
  const [selectedOrgId, setSelectedOrgId] = useState<string>(initialOrgId || organizations[0]?.id || '');
  const [editingTaskId, setEditingTaskId] = useState<string>('');

  // Benchmark styles catalog loaded from backend
  const [benchmarkStyles, setBenchmarkStyles] = useState<BenchmarkStylePreset[]>([]);

  // Casual speech / voice brief
  const [rawBrief, setRawBrief] = useState('');
  const [polishingBrief, setPolishingBrief] = useState(false);
  const [polishBadge, setPolishBadge] = useState<string>('');
  const [isRecording, setIsRecording] = useState(false);
  const [interimSpeech, setInterimSpeech] = useState('');
  const [uploadingAudio, setUploadingAudio] = useState(false);

  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechCapturedRef = useRef<boolean>(false);
  const voiceSessionRef = useRef<number>(0);

  // 3-layer brief state
  const [topic, setTopic] = useState('');
  const [contentDirection, setContentDirection] = useState('');
  const [targetStyleBlogger, setTargetStyleBlogger] = useState('');
  const [styleNotes, setStyleNotes] = useState('');
  const [targetKeywordsText, setTargetKeywordsText] = useState('');
  const [showSkincareBenchmarks, setShowSkincareBenchmarks] = useState(false);
  const [saveBenchmarkAsDefault, setSaveBenchmarkAsDefault] = useState(false);

  // Execution & example state (visible to blogger)
  const [aiContextHint, setAiContextHint] = useState('');
  const [title, setTitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [exampleText, setExampleText] = useState('');
  const [exampleImageUrls, setExampleImageUrls] = useState<string[]>([]);
  const [uploadingExampleImg, setUploadingExampleImg] = useState(false);

  // Requirements & review rules
  const [rewardTokens, setRewardTokens] = useState(35);
  const [requireImage, setRequireImage] = useState(true);
  const [minImages, setMinImages] = useState(1);
  const [requireTextOrVoice, setRequireTextOrVoice] = useState(true);
  const [minChars, setMinChars] = useState(8);
  const [criteriaPrompt, setCriteriaPrompt] = useState(
    '人工核验需上传至少 1 张自然光实拍图（排除二维码/截图），且语音原声或文字包含真实体验细节后通过。'
  );
  const [mustContainAnyText, setMustContainAnyText] = useState('');
  const [prioritizeFirst, setPrioritizeFirst] = useState(true);

  const [aiDrafting, setAiDrafting] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);
  const [creatorSearch, setCreatorSearch] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .adminGetBenchmarkStyles()
      .then((res) => {
        if (alive && Array.isArray(res.styles)) setBenchmarkStyles(res.styles);
      })
      .catch(() => {
        // non-blocking
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (initialOrgId) {
      setSelectedOrgId(initialOrgId);
      setTargetScope('org');
    }
  }, [initialOrgId]);

  const stopVoiceCapture = (discard = false) => {
    if (discard) {
      voiceSessionRef.current += 1;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    const hasActiveRecorder = Boolean(recorder && recorder.state !== 'inactive');
    if (hasActiveRecorder) {
      try {
        recorder!.stop();
      } catch {
        // ignore
      }
    }
    if ((discard || !hasActiveRecorder) && mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
    setInterimSpeech('');
  };

  useEffect(() => {
    return () => {
      stopVoiceCapture(true);
    };
  }, []);

  const filteredHumanCreators = useMemo(() => {
    const q = creatorSearch.trim().toLowerCase();
    if (!q) return humanCreators;
    return humanCreators.filter((c) => {
      const hay = `${c.name || ''} ${c.orgName || ''} ${c.xhsHandle || ''} ${c.niche || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [humanCreators, creatorSearch]);

  const activeCreatorId = selectedCreatorId || humanCreators[0]?.id || '';
  const activeCreator = creatorMap[activeCreatorId];

  // Auto-link recipient -> default benchmark style & keywords
  useEffect(() => {
    if (editingTaskId) return;
    if (targetScope === 'creator' && activeCreator) {
      setTargetStyleBlogger(activeCreator.defaultBenchmarkBlogger || '');
      setStyleNotes(activeCreator.defaultBenchmarkStyle || '');
      setTargetKeywordsText((activeCreator.defaultKeywords || []).join('，'));
      setSaveBenchmarkAsDefault(false);
    }
    setTopic('');
    setContentDirection('');
    setRawBrief('');
    setPolishBadge('');
    setAiContextHint('');
    setTitle('');
    setInstruction('');
    setExampleText('');
    setExampleImageUrls([]);
    setCriteriaPrompt(
      '人工核验需上传至少 1 张自然光实拍图（排除二维码/截图），且语音原声或文字包含真实体验细节后通过。'
    );
  }, [
    activeCreatorId,
    activeCreator?.defaultBenchmarkBlogger,
    activeCreator?.defaultBenchmarkStyle,
    targetScope,
    editingTaskId,
  ]);

  const parsedKeywords = useMemo(() => parseKeywordsText(targetKeywordsText), [targetKeywordsText]);

  const isSkincareTarget = useMemo(() => {
    const orgObj =
      targetScope === 'org'
        ? organizations.find((o) => o.id === selectedOrgId)
        : activeCreator?.orgId
          ? organizations.find((o) => o.id === activeCreator.orgId)
          : null;
    const hay =
      targetScope === 'org'
        ? `${orgObj?.industry || ''} ${orgObj?.orgName || ''}`
        : `${activeCreator?.niche || ''} ${activeCreator?.personaNotes || ''} ${activeCreator?.roleTitle || ''} ${orgObj?.industry || ''}`;
    return /护肤|美业|皮肤|油痘|敏肌|洁面|面霜|精华|防晒|修护|成分党|医美|脂皮|刷酸/.test(hay);
  }, [targetScope, selectedOrgId, activeCreator, organizations]);

  const skincareBenchmarks = useMemo(
    () => benchmarkStyles.filter((b) => b.nicheGroup === 'skincare'),
    [benchmarkStyles]
  );
  const generalBenchmarks = useMemo(
    () => benchmarkStyles.filter((b) => b.nicheGroup === 'general'),
    [benchmarkStyles]
  );
  const selectedPresetValue = useMemo(() => {
    const hit = benchmarkStyles.find((b) => b.handle === targetStyleBlogger);
    return hit ? hit.handle : '__custom__';
  }, [benchmarkStyles, targetStyleBlogger]);

  const orgMemberCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of humanCreators) {
      if (c.orgId) counts[c.orgId] = (counts[c.orgId] || 0) + 1;
    }
    return counts;
  }, [humanCreators]);

  const dispatchCreatorQueue = useMemo(() => {
    return microTasks
      .filter((t) => t.creatorId === activeCreatorId && t.dateStr === dispatchDateStr)
      .sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0));
  }, [microTasks, activeCreatorId, dispatchDateStr]);

  const handleToggleVoiceBrief = async () => {
    if (isRecording) {
      stopVoiceCapture(false);
      return;
    }
    const sessionId = voiceSessionRef.current + 1;
    voiceSessionRef.current = sessionId;
    speechCapturedRef.current = false;
    setInterimSpeech('');
    let startedAny = false;

    const SpeechCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechCtor) {
      try {
        const rec = new SpeechCtor();
        rec.lang = 'zh-CN';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (event: any) => {
          if (sessionId !== voiceSessionRef.current) return;
          let interim = '';
          let finalChunk = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const txt = event.results[i][0]?.transcript || '';
            if (event.results[i].isFinal) {
              finalChunk += txt;
            } else {
              interim += txt;
            }
          }
          setInterimSpeech(cleanChineseSpeech(interim));
          if (finalChunk.trim()) {
            speechCapturedRef.current = true;
            const cleaned = cleanChineseSpeech(finalChunk);
            setRawBrief((prev) => cleanChineseSpeech(prev ? `${prev} ${cleaned}` : cleaned));
          }
        };
        rec.onerror = () => {
          // fall back silently to MediaRecorder if available
        };
        rec.onend = () => {
          if (sessionId === voiceSessionRef.current) {
            setInterimSpeech('');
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
        if (sessionId !== voiceSessionRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;
        const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
        const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
        const recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime })
          : new MediaRecorder(stream);
        audioChunksRef.current = [];
        recorder.ondataavailable = (e) => {
          if (sessionId !== voiceSessionRef.current) return;
          if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
          mediaRecorderRef.current = null;
          const chunks = audioChunksRef.current;
          audioChunksRef.current = [];
          if (sessionId !== voiceSessionRef.current || !chunks.length) return;
          const mime = recorder.mimeType || chosenMime || 'audio/webm';
          const ext = mime.includes('mp4') ? '.m4a' : mime.includes('ogg') ? '.ogg' : '.webm';
          const blob = new Blob(chunks, { type: mime });
          setUploadingAudio(true);
          try {
            const base64Data = await blobToBase64(blob);
            if (sessionId !== voiceSessionRef.current) return;
            const up = await api.adminUploadAudio({
              base64Data,
              filename: `dispatch-brief-${Date.now()}${ext}`,
              mimeType: mime.split(';')[0],
            });
            if (sessionId !== voiceSessionRef.current) return;
            if (up.transcript && !speechCapturedRef.current) {
              const cleaned = cleanChineseSpeech(up.transcript);
              setRawBrief((prev) => cleanChineseSpeech(prev ? `${prev} ${cleaned}` : cleaned));
              onNotify('口述录音已转文字，可点「AI 大模型梳理并生成任务草稿」');
            } else if (speechCapturedRef.current) {
              onNotify('口述已实时转文字，点下方「AI 大模型梳理」即可生成三层草稿');
            } else if (!up.asrConfigured) {
              onNotify('录音已上传；如需云端转写请配置 ASR Key 或直接使用 Chrome/Edge');
            }
          } catch (err: any) {
            onNotify(err?.message || '上传口述录音失败');
          } finally {
            setUploadingAudio(false);
          }
        };
        recorder.start();
        mediaRecorderRef.current = recorder;
        startedAny = true;
      } catch {
        if (!startedAny) {
          onNotify('无法打开麦克风，请检查权限或直接打字口述');
          return;
        }
      }
    }

    if (!startedAny) {
      onNotify('当前浏览器不支持语音录入，请直接打字输入随口需求');
      return;
    }
    setIsRecording(true);
    onNotify('正在聆听派单需求，说完点「停止录音」即可');
  };

  const handlePolishBrief = async () => {
    if (!rawBrief.trim() && !topic.trim() && !contentDirection.trim()) {
      onNotify('请先口述/输入一段随手需求，或填写选题、内容方向');
      return;
    }
    setPolishingBrief(true);
    try {
      const res = await api.adminPolishMicroTaskBrief({
        creatorId: targetScope === 'creator' ? activeCreatorId : undefined,
        orgId: targetScope === 'org' ? selectedOrgId : undefined,
        rawBrief: rawBrief.trim(),
        topic: topic.trim(),
        contentDirection: contentDirection.trim(),
        targetStyleBlogger: targetStyleBlogger.trim(),
        styleNotes: styleNotes.trim(),
        targetKeywords: parsedKeywords,
      });
      const d = res.draft;
      setTopic(d.topic || '');
      setContentDirection(d.contentDirection || '');
      if (d.targetStyleBlogger) setTargetStyleBlogger(d.targetStyleBlogger);
      if (d.styleNotes) setStyleNotes(d.styleNotes);
      if (Array.isArray(d.targetKeywords) && d.targetKeywords.length > 0) {
        setTargetKeywordsText(d.targetKeywords.join('，'));
      }
      setTitle(d.title || '');
      setInstruction(d.instruction || '');
      if (d.exampleText && !exampleText.trim()) setExampleText(d.exampleText);
      if (d.criteriaPrompt) setCriteriaPrompt(d.criteriaPrompt);
      const sourceLabel =
        d.polishedBy === 'llm'
          ? `已由大模型梳理（${d.provider === 'gemini' ? 'Gemini' : d.provider.includes('deepseek') ? 'DeepSeek' : d.provider}）`
          : '已由本地规则兜底梳理（未启用或暂未连通大模型）';
      setPolishBadge(sourceLabel);
      onNotify(`${sourceLabel}，请核对三层内容与执行单后点击下发`);
    } catch (err: any) {
      onNotify(err?.message || 'AI 梳理润色失败');
    } finally {
      setPolishingBrief(false);
    }
  };

  const handleAiDraft = async () => {
    setAiDrafting(true);
    try {
      const res = await api.adminAiDraftMicroTask({
        creatorId: targetScope === 'creator' ? activeCreatorId : undefined,
        orgId: targetScope === 'org' ? selectedOrgId : undefined,
        topicHint: topic.trim() || parsedKeywords[0] || '',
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
      setCriteriaPrompt(d.reviewRule.criteriaPrompt);
      const ctx = d.contextUsed;
      setAiContextHint(
        ctx
          ? `已自动注入：赛道「${ctx.niche || '默认'}」${ctx.personaNotes ? ` · 人设「${ctx.personaNotes.slice(0, 18)}」` : ''}${ctx.lastReviewNote ? ` · 昨日复盘「${ctx.lastReviewNote}」` : ''}`
          : ''
      );
      onNotify('已按博主赛道、人设与复盘备注快捷填入模板');
    } catch (err: any) {
      onNotify(err?.message || 'AI 拟定失败');
    } finally {
      setAiDrafting(false);
    }
  };

  const handleUploadExampleImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const remaining = Math.max(0, 3 - exampleImageUrls.length);
    if (remaining === 0) {
      onNotify('最多上传 3 张示例图');
      e.target.value = '';
      return;
    }
    setUploadingExampleImg(true);
    try {
      const uploaded: string[] = [];
      for (const f of files.slice(0, remaining)) {
        const b64 = await fileToBase64(f);
        const res = await api.adminUploadImage({ base64Data: b64, filename: f.name });
        uploaded.push(res.url);
      }
      setExampleImageUrls((prev) => [...prev, ...uploaded].slice(0, 3));
      onNotify(`已上传 ${uploaded.length} 张参考示例图`);
    } catch (err: any) {
      onNotify(err?.message || '上传示例图失败');
    } finally {
      setUploadingExampleImg(false);
      e.target.value = '';
    }
  };

  const loadTaskForEdit = (mt: MicroTask) => {
    setEditingTaskId(mt.id);
    setTargetScope('creator');
    onSelectedCreatorIdChange(mt.creatorId);
    setTitle(mt.title);
    setInstruction(mt.instruction);
    setRawBrief(mt.rawOperatorBrief || '');
    setTopic(mt.briefLayers?.topic || '');
    setContentDirection(mt.briefLayers?.contentDirection || '');
    setTargetStyleBlogger(mt.briefLayers?.targetStyleBlogger || '');
    setStyleNotes(mt.briefLayers?.styleNotes || '');
    setTargetKeywordsText((mt.briefLayers?.targetKeywords || []).join('，'));
    setExampleText(mt.examples?.text || '');
    setExampleImageUrls(Array.isArray(mt.examples?.imageUrls) ? [...mt.examples!.imageUrls] : []);
    setRewardTokens(mt.rewardTokens);
    setRequireImage(Boolean(mt.requirements?.requireImage));
    setMinImages(Number(mt.requirements?.minImages || 1));
    setRequireTextOrVoice(Boolean(mt.requirements?.requireTextOrVoice));
    setMinChars(Number(mt.requirements?.minChars || 8));
    setCriteriaPrompt(
      mt.reviewRule?.criteriaPrompt ||
        '人工核验需上传至少 1 张自然光实拍图（排除二维码/截图），且语音原声或文字包含真实体验细节后通过。'
    );
    setMustContainAnyText((mt.reviewRule?.mustContainAny || []).join(','));
    setPrioritizeFirst(false);
    setSaveBenchmarkAsDefault(false);
    setPolishBadge('');
  };

  const handleDispatchMicroTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !instruction.trim()) return;
    setDispatching(true);
    const briefLayers =
      topic.trim() ||
      contentDirection.trim() ||
      targetStyleBlogger.trim() ||
      styleNotes.trim() ||
      parsedKeywords.length > 0
        ? {
            topic: topic.trim(),
            contentDirection: contentDirection.trim(),
            targetStyleBlogger: targetStyleBlogger.trim(),
            styleNotes: styleNotes.trim(),
            targetKeywords: parsedKeywords,
          }
        : undefined;
    const examples =
      exampleText.trim() || exampleImageUrls.length > 0
        ? {
            text: exampleText.trim(),
            imageUrls: exampleImageUrls.slice(0, 3),
          }
        : undefined;

    try {
      if (editingTaskId) {
        const res = await api.adminUpdateMicroTask(editingTaskId, {
          title: title.trim(),
          instruction: instruction.trim(),
          briefLayers: briefLayers || null,
          examples: examples || null,
          rawOperatorBrief: rawBrief.trim() || undefined,
          saveBenchmarkAsDefault: saveBenchmarkAsDefault && targetScope === 'creator',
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
            mode: 'manual',
            criteriaPrompt: criteriaPrompt.trim(),
            mustContainAny: mustContainAnyText
              .split(/[,，、\s]+/)
              .map((s) => s.trim())
              .filter(Boolean),
          },
        });
        onMicroTasksChange(res.microTasks);
        if (res.creators && onCreatorsChange) onCreatorsChange(res.creators);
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
          briefLayers,
          examples,
          rawOperatorBrief: rawBrief.trim() || undefined,
          saveBenchmarkAsDefault: saveBenchmarkAsDefault && targetScope === 'creator',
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
            mode: 'manual',
            criteriaPrompt: criteriaPrompt.trim(),
            mustContainAnyText,
          },
        });
        onMicroTasksChange(res.microTasks);
        if (res.creators && onCreatorsChange) onCreatorsChange(res.creators);
        // Reset form cleanly after creating a new task so previous images/copy are never accidentally re-dispatched (#11)
        setRawBrief('');
        setTopic('');
        setContentDirection('');
        setPolishBadge('');
        setAiContextHint('');
        setTitle('');
        setInstruction('');
        setExampleText('');
        setExampleImageUrls([]);
        setPrioritizeFirst(false);
        setSaveBenchmarkAsDefault(false);
        onNotify(
          `已排入 ${dispatchDateMode === 'tomorrow' ? '次日' : '今日'} 任务（${res.createdCount} 位博主${saveBenchmarkAsDefault && targetScope === 'creator' ? ' · 已更新默认对标' : ''}）`
        );
      }
    } catch (err: any) {
      onNotify(err?.message || '派发/保存失败');
    } finally {
      setDispatching(false);
    }
  };

  const handlePinTaskFirst = async (mt: MicroTask) => {
    try {
      const res = await api.adminUpdateMicroTask(mt.id, { prioritizeFirst: true });
      onMicroTasksChange(res.microTasks);
      onNotify(`已将「${mt.title.slice(0, 14)}…」置顶为该日第 1 题`);
    } catch (err: any) {
      onNotify(err?.message || '操作失败');
    }
  };

  const handleDeletePendingTask = async (mt: MicroTask) => {
    if (!window.confirm(`确定删除第 ${mt.seqNo} 题「${mt.title}」吗？删除后后续待做题号将自动顺延重排。`)) {
      return;
    }
    setDeletingTaskId(mt.id);
    try {
      const res = await api.adminDeleteMicroTask(mt.id);
      onMicroTasksChange(res.microTasks);
      if (editingTaskId === mt.id) setEditingTaskId('');
      onNotify(`已删除第 ${mt.seqNo} 题并自动重排后续待做序号`);
    } catch (err: any) {
      onNotify(err?.message || '删除任务失败');
    } finally {
      setDeletingTaskId(null);
    }
  };

  const activeBoundaries = activeCreator?.onboardingProfile?.boundaries;

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 48px control bar (Direction C, NO fake market-data button!) */}
      <header className="sticky top-0 z-20 min-h-[48px] px-3 lg:px-4 py-1.5 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          {onSwitchSubTab && (
            <>
              <div className="inline-flex items-center bg-[#F3F5F8] border border-[#E2E8F0] rounded-[5px] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onSwitchSubTab('review')}
                  className="px-2.5 py-1 rounded-[4px] text-[#475569] hover:text-[#0F172A] text-[12px] font-num cursor-pointer"
                >
                  任务审核 ({pendingReviewCount})
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchSubTab('dispatch')}
                  className="px-2.5 py-1 rounded-[4px] bg-white text-[#0F172A] text-[12px] font-semibold border border-[#E2E8F0] cursor-pointer"
                >
                  任务派发
                </button>
              </div>
              <div className="hidden sm:block h-4 w-px bg-[#E2E8F0]" aria-hidden="true" />
            </>
          )}
          <div className="inline-flex items-center bg-[#F3F5F8] border border-[#E2E8F0] rounded-[5px] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setDispatchDateMode('today');
                setEditingTaskId('');
              }}
              className={`px-2.5 py-1 rounded-[4px] font-num text-[12px] font-semibold cursor-pointer ${
                dispatchDateMode === 'today' ? 'bg-[#FFF1F2] text-[#BE123C]' : 'text-[#475569]'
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
              className={`px-2.5 py-1 rounded-[4px] font-num text-[12px] font-semibold cursor-pointer ${
                dispatchDateMode === 'tomorrow' ? 'bg-[#E11D48] text-white' : 'text-[#475569]'
              }`}
            >
              次日 ({tomorrowStr.slice(5)})
            </button>
          </div>
          {editingTaskId && (
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[4px] bg-[#FFFBEB] text-[#92400E] text-[11.5px] font-medium">
              <span>正在编辑已有任务</span>
              <button
                type="button"
                onClick={() => setEditingTaskId('')}
                className="underline cursor-pointer"
              >
                取消编辑
              </button>
            </div>
          )}
        </div>
        <span className="text-[11.5px] text-[#64748B] hidden md:inline">
          派发后即时同步至博主微信小程序「今日任务」
        </span>
      </header>

      <div className="px-3 pt-3">
        <div className="inline-flex items-center bg-white border border-[#E2E8F0] rounded-[6px] p-0.5 text-[12px]">
          <button
            type="button"
            onClick={() => setDispatchMode('topic')}
            className={`px-3 py-1.5 rounded-[4px] font-medium cursor-pointer transition-colors ${
              dispatchMode === 'topic'
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            围绕选题规划内容与任务（推荐 · {plannableTopics.length}）
          </button>
          <button
            type="button"
            onClick={() => setDispatchMode('quick')}
            className={`px-3 py-1.5 rounded-[4px] font-medium cursor-pointer transition-colors ${
              dispatchMode === 'quick'
                ? 'bg-[#0F172A] text-white'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            临时口述快速派单
          </button>
        </div>
      </div>

      {dispatchMode === 'topic' && (
        <div className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <div className="lg:col-span-8 ts-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
              <div>
                <h2 className="text-[15px] font-bold text-[#0F172A]">
                  围绕选题规划内容（1 篇立项笔记 ≤ 1 个打包素材任务）
                </h2>
                <p className="text-[11.5px] text-[#64748B] mt-0.5">
                  可走「路径 A：免任务直出成稿」，或「路径 B：打包 1 个素材任务下发博主」
                </p>
              </div>
              <button
                type="button"
                disabled={suggestingPlan || !activeTopic}
                onClick={handleAiSuggestPlan}
                className="ts-btn-primary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#FDA4AF]" />
                {suggestingPlan ? 'AI 起草中...' : 'AI 起草内容方案'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-8">
                <label className="block text-[12px] text-[#475569] mb-1">选择目标选题</label>
                <select
                  value={selectedTopicId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedTopicId(nextId);
                    setPlanExistingPostId('');
                    const found = contentTopics.find((t) => t.id === nextId);
                    if (found) {
                      setPlanTitleDraft(found.suggestedTitleHook || found.title.slice(0, 20));
                      setPlanAngle(found.summary || '');
                    }
                  }}
                  className="ts-input w-full px-3 py-2 text-[12.5px] bg-white"
                >
                  <option value="">请选择一个待规划选题...</option>
                  {plannableTopics.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.isAd ? '商单' : t.sourceType === 'external_viral' ? '爆款' : t.sourceType === 'internal_review' ? '复盘' : '人工'}] {creatorMap[t.creatorId]?.name || t.creatorId} · {t.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-4">
                <label className="block text-[12px] text-[#475569] mb-1">内容形态</label>
                <select
                  value={planFormat}
                  onChange={(e) => setPlanFormat(e.target.value as 'image_post' | 'video_script')}
                  className="ts-input w-full px-3 py-2 text-[12.5px] bg-white"
                >
                  <option value="image_post">小红书图文笔记</option>
                  <option value="video_script">口播 / 视频分镜脚本</option>
                </select>
              </div>
            </div>

            {activeTopic && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-[#475569] mb-1">立项标题方向（≤ 20 字）</label>
                    <input
                      value={planTitleDraft}
                      onChange={(e) => setPlanTitleDraft(e.target.value)}
                      placeholder={activeTopic.suggestedTitleHook || activeTopic.title.slice(0, 20)}
                      className="ts-input w-full px-3 py-2 text-[12.5px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-[#475569] mb-1">封面/镜头建议</label>
                    <input
                      value={planCoverDir}
                      onChange={(e) => setPlanCoverDir(e.target.value)}
                      placeholder="如：自然光半身实拍，突出关键对比"
                      className="ts-input w-full px-3 py-2 text-[12.5px]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] text-[#475569] mb-1">内容切入角度</label>
                  <textarea
                    rows={2}
                    value={planAngle}
                    onChange={(e) => setPlanAngle(e.target.value)}
                    placeholder="这条内容要解决读者的什么疑问/情绪点..."
                    className="ts-input w-full px-3 py-2 text-[12.5px]"
                  />
                </div>

                <div>
                  <label className="block text-[12px] text-[#475569] mb-1">核心要点（每行 1 条，同步为博主 ? 背景折叠提示）</label>
                  <textarea
                    rows={3}
                    value={planOutlineText}
                    onChange={(e) => setPlanOutlineText(e.target.value)}
                    placeholder="1. 先抛痛点场景&#10;2. 给出亲测细节&#10;3. 结尾自然留钩子"
                    className="ts-input w-full px-3 py-2 text-[12.5px]"
                  />
                </div>

                {postsForActiveTopic.length > 0 && (
                  <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2">
                    <div className="text-[12px] font-semibold text-[#0F172A]">
                      该选题下已有 {postsForActiveTopic.length} 篇立项笔记（可选复用挂接任务）：
                    </div>
                    <select
                      value={planExistingPostId}
                      onChange={(e) => setPlanExistingPostId(e.target.value)}
                      className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                    >
                      <option value="">新建一篇独立立项笔记</option>
                      {postsForActiveTopic.map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.publishStatus}] {p.title}
                        </option>
                      ))}
                    </select>
                    {selectedExistingPostBoundTask && (
                      <div className="text-[11.5px] text-[#BE123C] bg-[#FFF1F2] border border-[#FECACA] rounded px-2.5 py-1.5">
                        该笔记已绑定任务「{selectedExistingPostBoundTask.title}」（状态：{selectedExistingPostBoundTask.status}）。1 篇立项笔记最多绑定 1 个打包任务，请新建笔记或走免任务直出。
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2 flex flex-col justify-between">
                    <div className="space-y-1">
                      <div className="text-[13px] font-semibold text-[#0F172A]">
                        路径 A：免任务直出（0 任务）
                      </div>
                      <p className="text-[11.5px] text-[#64748B] leading-relaxed">
                        老素材够用或纯干货/口播脚本，直接生成成稿草稿送进「笔记中心」改稿与审稿。
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={submittingPlan}
                      onClick={() => handleSubmitTopicPlan(false)}
                      className="ts-btn-secondary w-full py-2 text-[12.5px] font-semibold text-[#0F172A] cursor-pointer disabled:opacity-50"
                    >
                      {submittingPlan ? '处理中...' : '路径 A：免任务直出成稿草稿'}
                    </button>
                  </div>

                  <div className="rounded-[8px] border border-[#FECACA] bg-[#FFF1F2]/35 p-3.5 space-y-2">
                    <div className="text-[13px] font-semibold text-[#9F1239]">
                      路径 B：打包 1 个素材任务
                    </div>
                    <input
                      value={planTaskTitle}
                      onChange={(e) => setPlanTaskTitle(e.target.value)}
                      placeholder="给博主看的任务标题（如：拍 2 张产品上手图）"
                      className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                    />
                    <textarea
                      rows={2}
                      value={planTaskInstruction}
                      onChange={(e) => setPlanTaskInstruction(e.target.value)}
                      placeholder="直白动作要求（不要讲内部策略词）..."
                      className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                    />
                    <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#475569]">
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={planRequireImage}
                          onChange={(e) => setPlanRequireImage(e.target.checked)}
                        />
                        要实拍图
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={planRequireVoiceOrText}
                          onChange={(e) => setPlanRequireVoiceOrText(e.target.checked)}
                        />
                        要原声/文字
                      </label>
                      <label className="inline-flex items-center gap-1 font-num">
                        积分
                        <input
                          type="number"
                          min={5}
                          max={500}
                          value={planRewardTokens}
                          onChange={(e) => setPlanRewardTokens(Number(e.target.value) || 35)}
                          className="ts-input w-14 px-1.5 py-0.5 text-[11px] bg-white text-center"
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={submittingPlan || Boolean(planExistingPostId && selectedExistingPostBoundTask)}
                      onClick={() => handleSubmitTopicPlan(true)}
                      className="ts-btn-accent w-full py-2 text-[12.5px] cursor-pointer disabled:opacity-50"
                    >
                      {submittingPlan ? '派发中...' : '路径 B：立项并派发打包任务'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="lg:col-span-4 ts-card p-4 space-y-2.5">
            <div className="text-[13.5px] font-bold text-[#0F172A]">当前选题摘要</div>
            {activeTopic ? (
              <div className="space-y-2 text-[12px] text-[#475569]">
                <div className="font-semibold text-[#0F172A] text-[13.5px] leading-snug">
                  {activeTopic.title}
                </div>
                <div>执行博主：{creatorMap[activeTopic.creatorId]?.name || activeTopic.creatorId}</div>
                {activeTopic.isAd && (
                  <div className="px-2.5 py-1.5 rounded bg-[#FFF1F2] border border-[#FECACA] text-[#9F1239]">
                    商单任务{activeTopic.adBrief?.publishDeadline ? ` · 发布 DDL ${activeTopic.adBrief.publishDeadline}` : ''}
                  </div>
                )}
                {activeTopic.summary && <div className="leading-relaxed">{activeTopic.summary}</div>}
                {activeTopic.adBrief?.forbiddenWords?.length ? (
                  <div className="text-[11.5px] text-[#BE123C]">
                    禁词：{activeTopic.adBrief.forbiddenWords.join('、')}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="text-[12px] text-[#64748B]">
                请在左侧选择选题（或从「选题中心」点击「去规划内容」自动带入）。
              </div>
            )}
          </div>
        </div>
      )}

      {dispatchMode === 'quick' && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 p-3 items-start">
      <form onSubmit={handleDispatchMicroTask} className="lg:col-span-7 ts-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
          <h2 className="text-[15px] font-bold text-[#0F172A]">
            {editingTaskId ? '行内修改已有任务' : '三层任务派发（AI 润色 + 图文示例）'}
          </h2>
          <span className="font-num text-[11px] text-[#475569] bg-[#F3F5F8] px-2 py-0.5 rounded-[4px] border border-[#E2E8F0]">
            {dispatchDateStr}
          </span>
        </div>

        {/* Recipient & Default Benchmark Linkage */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-4">
            <label className="block text-[12px] text-[#475569] mb-1">派发范围</label>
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
            <div className="sm:col-span-8 min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[12px] text-[#0F172A] font-medium shrink-0">
                  派发给谁（执行博主）
                </label>
                {humanCreators.length > 4 && (
                  <input
                    value={creatorSearch}
                    onChange={(e) => setCreatorSearch(e.target.value)}
                    placeholder="按姓名或机构快速筛选..."
                    className="ts-input flex-1 max-w-[200px] px-2.5 py-1 text-[12px]"
                  />
                )}
              </div>
              <select
                disabled={Boolean(editingTaskId)}
                value={activeCreatorId}
                onChange={(e) => onSelectedCreatorIdChange(e.target.value)}
                className="ts-input w-full max-w-full truncate pl-3 pr-8 py-2 text-[13px]"
              >
                {(filteredHumanCreators.length > 0 ? filteredHumanCreators : humanCreators).map(
                  (c) => {
                    const rawTag = String(c.niche || c.orgName || '独立').trim();
                    const shortTag = rawTag.length > 16 ? `${rawTag.slice(0, 16)}…` : rawTag;
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name}（{shortTag}）
                      </option>
                    );
                  }
                )}
              </select>
              {activeCreator?.defaultBenchmarkBlogger && !editingTaskId && (
                <div className="text-[11px] text-[#475569]">
                  已自动联动默认对标博主：
                  <span className="text-[#0F172A] font-medium">
                    {activeCreator.defaultBenchmarkBlogger}
                  </span>
                  {activeCreator.defaultBenchmarkStyle
                    ? `（${activeCreator.defaultBenchmarkStyle}）`
                    : ''}
                </div>
              )}
            </div>
          ) : (
            <div className="sm:col-span-8">
              <label className="block text-[12px] text-[#475569] mb-1">目标机构</label>
              <select
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px]"
              >
                {organizations.map((o) => {
                  const count = orgMemberCounts[o.id] || 0;
                  return (
                    <option key={o.id} value={o.id} disabled={count === 0}>
                      {o.orgName}（{count} 人{count === 0 ? ' · 暂无成员' : ''}）
                    </option>
                  );
                })}
              </select>
            </div>
          )}
        </div>

        {/* Casual Speech / Voice -> LLM Polish */}
        <div className="ts-surface p-4 space-y-2.5 border border-[var(--line)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
              <Wand2 className="w-4 h-4 text-[#E11D48]" />
              随口说 / 随手写 → AI 大模型梳理润色
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={uploadingAudio}
                onClick={handleToggleVoiceBrief}
                className={`px-2.5 py-1 rounded-lg text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  isRecording
                    ? 'bg-[#E11D48] text-white'
                    : 'bg-white border border-[var(--line)] text-[#0F172A] hover:bg-[#F3F5F8]'
                }`}
              >
                {isRecording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {uploadingAudio ? '转写中...' : isRecording ? '停止录音' : '语音口述'}
              </button>
              <button
                type="button"
                disabled={aiDrafting}
                onClick={handleAiDraft}
                className="text-[11px] text-[#475569] hover:text-[#0F172A] underline cursor-pointer"
              >
                {aiDrafting ? '填充中...' : '快捷填充人设模板'}
              </button>
            </div>
          </div>

          <textarea
            rows={2}
            value={rawBrief}
            onChange={(e) => setRawBrief(e.target.value)}
            placeholder="像平时聊天一样随便说：比如“今天让阿野拍个换季修护面霜手背实测，学在野那种大实话挑刺口吻，尽量命中精简护肤、换季泛红这两个词，让他顺嘴吐槽一句什么人不建议买”"
            className="ts-input w-full px-3 py-2 text-[13px] bg-white"
          />
          {interimSpeech && (
            <div className="text-[11px] text-[#E11D48]">实时识别：{interimSpeech}</div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={polishingBrief}
              onClick={handlePolishBrief}
              className="ts-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {polishingBrief ? '大模型梳理润色中...' : 'AI 大模型梳理并生成任务草稿'}
            </button>
            {polishBadge && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-white border border-[var(--line)] text-[#334155]">
                {polishBadge}
              </span>
            )}
          </div>
        </div>

        {aiContextHint && (
          <div className="text-[12px] bg-[#FFFBEB] text-[#92400E] px-3 py-2 rounded-lg">
            {aiContextHint}
          </div>
        )}

        {/* 3-Layer Content Brief Structure */}
        <div className="rounded-xl border border-[var(--line)] bg-white p-4 space-y-3">
          <div className="text-[13px] font-semibold text-[#0F172A]">
            三层任务规划（运营内部结构 · 生成后可随时微调）
          </div>

          <div className="space-y-1">
            <label className="block text-[12px] text-[#0F172A] font-medium">
              第一层 · 选题（要选什么题）
            </label>
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="如：换季泛红期精简护肤砍掉哪 2 步"
              className="ts-input w-full px-3 py-2 text-[13px]"
            />
          </div>

          <div className="space-y-2 pt-1 border-t border-[var(--line)]">
            <label className="block text-[12px] text-[#0F172A] font-medium">
              第二层 · 内容与对标风格（学哪个目标博主的风格）
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={selectedPresetValue}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__custom__') return;
                  const found = benchmarkStyles.find((b) => b.handle === val);
                  setTargetStyleBlogger(val);
                  if (found) {
                    setStyleNotes(found.styleLabel);
                    if (parsedKeywords.length === 0 && found.defaultKeywords.length > 0) {
                      setTargetKeywordsText(found.defaultKeywords.join('，'));
                    }
                  }
                }}
                className="ts-input w-full px-3 py-2 text-[13px]"
              >
                <option value="__custom__">自定义 / 手动输入目标博主</option>
                {generalBenchmarks.length > 0 && (
                  <optgroup label="跨行业通用标杆">
                    {generalBenchmarks.map((b) => (
                      <option key={b.id} value={b.handle}>
                        {b.handle} · {b.styleLabel}
                      </option>
                    ))}
                  </optgroup>
                )}
                {(isSkincareTarget || showSkincareBenchmarks) && skincareBenchmarks.length > 0 && (
                  <optgroup label="护肤美业标杆（knowledge 16 号）">
                    {skincareBenchmarks.map((b) => (
                      <option key={b.id} value={b.handle}>
                        {b.handle} · {b.styleLabel}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <input
                value={targetStyleBlogger}
                onChange={(e) => setTargetStyleBlogger(e.target.value)}
                placeholder="目标对标博主，如 @一线主理人避坑实拍"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            {!isSkincareTarget && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#475569] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showSkincareBenchmarks}
                  onChange={(e) => setShowSkincareBenchmarks(e.target.checked)}
                />
                <span>显示护肤垂类标杆库（{skincareBenchmarks.length}）</span>
              </label>
            )}
            <input
              value={styleNotes}
              onChange={(e) => setStyleNotes(e.target.value)}
              placeholder="风格要点补充（如：白底大字报嘴替 / 0滤镜原相机 / 短句大白话）"
              className="ts-input w-full px-3 py-1.5 text-[12px]"
            />
            <textarea
              rows={2}
              value={contentDirection}
              onChange={(e) => setContentDirection(e.target.value)}
              placeholder="内容切入方向：希望博主针对这个选题具体聊什么观点、对比什么细节..."
              className="ts-input w-full px-3 py-2 text-[13px]"
            />
            {targetScope === 'creator' && activeCreator && (
              <label className="inline-flex items-center gap-1.5 text-[12px] text-[#334155] cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveBenchmarkAsDefault}
                  onChange={(e) => setSaveBenchmarkAsDefault(e.target.checked)}
                />
                <span>保存当前对标风格与关键词为「{activeCreator.name}」的默认项</span>
              </label>
            )}
          </div>

          <div className="space-y-1.5 pt-1 border-t border-[var(--line)]">
            <label className="block text-[12px] text-[#0F172A] font-medium">
              第三层 · 目标命中关键词（逗号/空格分隔）
            </label>
            <input
              value={targetKeywordsText}
              onChange={(e) => setTargetKeywordsText(e.target.value)}
              placeholder="如：精简护肤，换季修护，敏感肌避坑"
              className="ts-input w-full px-3 py-2 text-[13px]"
            />
            {parsedKeywords.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {parsedKeywords.map((kw) => (
                  <span
                    key={kw}
                    className="px-2 py-0.5 rounded-full bg-[#F3F5F8] text-[#0F172A] text-[11px]"
                  >
                    #{kw}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Blogger-facing execution brief */}
        <div className="space-y-3">
          <div>
            <label className="block text-[12px] text-[#475569] mb-1">
              任务标题（博主可见 · 直白具体）
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="点上方「AI 大模型梳理」自动生成，或手动输入具体任务标题"
              className="ts-input w-full px-3 py-2 text-[14px]"
            />
          </div>

          <div>
            <label className="block text-[12px] text-[#475569] mb-1">
              具体要干什么（博主可见 · 纯动作指引）
            </label>
            <textarea
              required
              rows={3}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="写清拍照角度、光线建议与需要补充的体验细节（1~2 句话即可）"
              className="ts-input w-full px-3 py-2 text-[13px]"
            />
          </div>
        </div>

        {/* Reference Examples (Text + Images) */}
        <div className="ts-surface p-4 space-y-3 border border-[var(--line)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[#0F172A]">
              任务参考示例（博主可见 · 文字 + 图片最多 3 张）
            </span>
            <label
              className={`ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer ${
                uploadingExampleImg || exampleImageUrls.length >= 3 ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              <ImagePlus className="w-3.5 h-3.5" />
              {uploadingExampleImg ? '上传中...' : `上传示例图（${exampleImageUrls.length}/3）`}
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleUploadExampleImages}
              />
            </label>
          </div>
          <textarea
            rows={2}
            value={exampleText}
            onChange={(e) => setExampleText(e.target.value)}
            placeholder="示例文案（选填）：给博主一段参考表达或拍摄构图说明，一眼就知道怎么交作业"
            className="ts-input w-full px-3 py-2 text-[13px] bg-white"
          />
          {exampleImageUrls.length > 0 && (
            <div className="flex flex-wrap gap-2.5">
              {exampleImageUrls.map((url, idx) => (
                <div
                  key={`${url}-${idx}`}
                  className="relative group rounded-lg overflow-hidden border border-[var(--line)] bg-white"
                >
                  <button
                    type="button"
                    onClick={() => onZoomImage?.(exampleImageUrls, idx)}
                    className="block cursor-pointer"
                  >
                    <img
                      src={url}
                      alt={`参考示例图 ${idx + 1}`}
                      className="w-24 h-24 object-cover"
                    />
                  </button>
                  <button
                    type="button"
                    aria-label="删除示例图"
                    onClick={() =>
                      setExampleImageUrls((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="ts-surface p-4 space-y-3">
          <div className="text-[13px] font-semibold text-[#0F172A]">提交要求、排序与积分奖励</div>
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
              <span className="text-[12px] text-[#475569]">最少张数</span>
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
              <span className="text-[12px] text-[#475569]">奖励积分</span>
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
          <div className="flex flex-wrap items-center gap-4 text-[12px] text-[#475569]">
            {requireTextOrVoice && (
              <span className="inline-flex items-center gap-2">
                最少字数（纯语音原声免字数）：
                <input
                  type="number"
                  min={4}
                  max={100}
                  value={minChars}
                  onChange={(e) => setMinChars(Number(e.target.value))}
                  className="ts-input w-20 px-2 py-1 font-num text-[#0F172A]"
                />
              </span>
            )}
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#0F172A]">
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#E11D48]" />
              专属审单标准（仅后台可见，对博主黑盒）
            </span>
            <span className="px-2.5 py-1 rounded text-[12px] font-medium bg-[#FFF1F2] text-[#E11D48]">
              默认全量人工把关
            </span>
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

      <div className="lg:col-span-5 space-y-3 lg:sticky lg:top-[60px] lg:self-start">
        {/* Card 1: Queued tasks */}
        <div className="ts-card p-4 space-y-3">
          <div className="flex items-center justify-between pb-2.5 border-b border-[#E2E8F0]">
            <h3 className="text-[14px] font-bold text-[#0F172A]">
              {creatorMap[activeCreatorId]?.name || '博主'} ·{' '}
              {dispatchDateMode === 'tomorrow' ? '次日' : '今日'}全部排期（共 {dispatchCreatorQueue.length} 题）
            </h3>
            <span className="text-[11px] text-[#64748B] font-num">{dispatchDateStr}</span>
          </div>

        {dispatchCreatorQueue.length === 0 ? (
          <div className="ts-surface p-6 text-center text-[13px] text-[#475569]">
            {dispatchDateMode === 'tomorrow'
              ? '次日尚未自定义任务，可直接点左侧「AI 大模型梳理并生成任务草稿」并下发'
              : '暂无任务'}
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[680px] overflow-y-auto thin-scroll pr-1">
            {dispatchCreatorQueue.map((mt) => {
              const linkedPosts = findLinkedPostsForTask(mt, xhsPosts);
              const isHighlighted =
                editingTaskId === mt.id || focusedTaskSignal?.taskId === mt.id;
              return (
              <div
                key={mt.id}
                className={`ts-surface p-3.5 space-y-2 ${
                  isHighlighted ? 'ring-2 ring-[#E11D48]' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#0F172A]">
                    第 {mt.seqNo} 题 · {mt.title}
                  </span>
                  <span
                    className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 font-medium ${
                      mt.status === 'approved'
                        ? 'bg-[#ECFDF5] text-[#065F46]'
                        : mt.status === 'reviewing'
                          ? 'bg-[#FFFBEB] text-[#92400E]'
                          : mt.status === 'rejected'
                            ? 'bg-[#FFF1F2] text-[#BE123C]'
                            : 'bg-white text-[#475569]'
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

                {(mt.briefLayers?.topic ||
                  mt.briefLayers?.targetStyleBlogger ||
                  (mt.briefLayers?.targetKeywords?.length || 0) > 0 ||
                  mt.examples?.text ||
                  (mt.examples?.imageUrls?.length || 0) > 0) && (
                  <div className="flex flex-wrap gap-1.5">
                    {mt.briefLayers?.topic && (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-white text-[#334155] border border-[var(--line)]">
                        选题：{mt.briefLayers.topic.slice(0, 12)}
                        {mt.briefLayers.topic.length > 12 ? '…' : ''}
                      </span>
                    )}
                    {mt.briefLayers?.targetStyleBlogger && (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8]">
                        对标：{mt.briefLayers.targetStyleBlogger}
                      </span>
                    )}
                    {(mt.briefLayers?.targetKeywords?.length || 0) > 0 && (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-white text-[#475569] border border-[var(--line)] font-num">
                        {mt.briefLayers!.targetKeywords.length} 个关键词
                      </span>
                    )}
                    {(mt.examples?.text || (mt.examples?.imageUrls?.length || 0) > 0) && (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46]">
                        含示例
                        {(mt.examples?.imageUrls?.length || 0) > 0
                          ? ` ${mt.examples!.imageUrls.length} 图`
                          : '文案'}
                      </span>
                    )}
                  </div>
                )}

                <div className="text-[12px] text-[#475569]">
                  +{mt.rewardTokens} 积分 · 默认全量人工把关
                  {mt.createdBy === 'expert' ? ' · 运营指定' : ' · AI 生成'}
                </div>
                {linkedPosts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {linkedPosts.map((lp) => (
                      <button
                        key={lp.id}
                        type="button"
                        onClick={() => onOpenXhsPost?.(mt.creatorId, lp)}
                        className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] text-[#BE123C] border border-[#FECACA] font-medium cursor-pointer hover:bg-[#FFE4E6]"
                      >
                        已关联笔记：《{lp.title.slice(0, 14)}
                        {lp.title.length > 14 ? '…' : ''}》 →
                      </button>
                    ))}
                  </div>
                )}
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
                        onClick={() => handlePinTaskFirst(mt)}
                        className="ts-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
                      >
                        置顶第 1 题
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={deletingTaskId === mt.id}
                      onClick={() => handleDeletePendingTask(mt)}
                      className="ts-btn-secondary px-2.5 py-1 text-[11px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      {deletingTaskId === mt.id ? '删除中...' : '删除'}
                    </button>
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}
        </div>

        {/* Card 2: Blogger shooting boundary hard-guard card (Direction C) */}
        {targetScope === 'creator' && activeCreator && (
          <div className="ts-card p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-bold text-[#0F172A]">博主拍摄底线硬卡控</h3>
              <span className="font-num text-[11px] text-[#64748B]">
                {activeBoundaries ? '入驻档案锁定' : '未设底线'}
              </span>
            </div>
            {activeBoundaries ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`px-2.5 py-1 rounded-[4px] text-[12px] font-semibold ${
                      activeBoundaries.canShowFace
                        ? 'bg-[#ECFDF5] text-[#065F46]'
                        : 'bg-[#FFF1F2] text-[#BE123C]'
                    }`}
                  >
                    {activeBoundaries.canShowFace ? '可真人露脸' : '不露脸'}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-[4px] text-[12px] font-semibold ${
                      activeBoundaries.canRecordVoice
                        ? 'bg-[#ECFDF5] text-[#065F46]'
                        : 'bg-[#FFF1F2] text-[#BE123C]'
                    }`}
                  >
                    {activeBoundaries.canRecordVoice ? '可录语音' : '仅打字不出声'}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-[4px] text-[12px] font-semibold ${
                      activeBoundaries.canShootWorkplace
                        ? 'bg-[#ECFDF5] text-[#065F46]'
                        : 'bg-[#FFFBEB] text-[#92400E]'
                    }`}
                  >
                    {activeBoundaries.canShootWorkplace ? '可拍门店/现场' : '仅拍居家桌面'}
                  </span>
                </div>
                <p className="text-[12px] text-[#475569] leading-relaxed">
                  派单时请严格遵守上述拍摄红线，避免安排博主无法配合的出镜或录音要求。
                </p>
              </>
            ) : (
              <p className="text-[12px] text-[#475569] leading-relaxed">
                该博主尚未填写拍摄底线，默认按赛道常规要求派单。
              </p>
            )}
          </div>
        )}
      </div>
      </div>
      )}
    </div>
  );
};
