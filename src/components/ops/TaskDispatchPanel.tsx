import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Compass,
  Edit3,
  ImagePlus,
  ListChecks,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  MicroTask,
  Organization,
  ProductionSpec,
  StyleBlueprintCandidate,
  TaskAcceptanceCriterion,
  TaskOrchestrationPlan,
} from '../../types';
import { api } from '../../api';
import { fileToBase64 } from './utils';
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
  geneCards?: import('../../types').AccountGeneCard[];
  onZoomImage?: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

function normalizeCriteriaForCompare(criteria: TaskAcceptanceCriterion[]): string {
  return criteria
    .map((c, idx) => `${idx + 1}|${c.category}|${c.title.trim()}|${c.requirement.trim()}`)
    .join('\n');
}

function getCriterionBadge(cat: TaskAcceptanceCriterion['category']): { label: string; cls: string } {
  if (cat === 'image') {
    return {
      label: '实拍图 · 人工核验画面',
      cls: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
    };
  }
  if (cat === 'compliance') {
    return {
      label: '商单合规',
      cls: 'bg-[#FFF1F2] text-[#BE123C] border-[#FECACA]',
    };
  }
  return {
    label: '真实感受 · 文字或语音均可',
    cls: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
  };
}

function formatProviderLabel(provider?: string): string {
  if (provider === 'gemini') return 'Gemini 主模型';
  if (provider === 'deepseek_fallback') return 'DeepSeek 自动兜底';
  if (provider === 'deepseek_fast_fallback') return 'DeepSeek 极速兜底';
  if (provider === 'deepseek') return 'DeepSeek 大模型';
  return '规则兜底';
}

function isPositiveBoundary(label: string): boolean {
  return label.startsWith('可');
}

export const TaskDispatchPanel: React.FC<TaskDispatchPanelProps> = ({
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
  const dispatchDateStr = dispatchDateMode === 'tomorrow' ? tomorrowStr : todayStr;

  // Strictly adopted / confirmed topics ONLY (never candidate / archived)
  const adoptedTopics = useMemo(
    () =>
      contentTopics.filter(
        (t) =>
          t.status === 'selected' ||
          t.status === 'in_progress' ||
          t.status === 'completed'
      ),
    [contentTopics]
  );

  const [selectedTopicId, setSelectedTopicId] = useState<string>(() => {
    if (initialTopicId) return initialTopicId;
    return '';
  });
  const [planFormat, setPlanFormat] = useState<'image_post' | 'video_script'>('image_post');
  const [orchestrationPlan, setOrchestrationPlan] = useState<TaskOrchestrationPlan | null>(null);
  const [aiOriginalSnapshot, setAiOriginalSnapshot] = useState<Record<string, any> | null>(null);
  const [suggestingPlan, setSuggestingPlan] = useState(false);
  const [suggestError, setSuggestError] = useState('');
  const [refreshingContextCache, setRefreshingContextCache] = useState(false);
  const [submittingPlan, setSubmittingPlan] = useState(false);
  const [isEditingPlan, setIsEditingPlan] = useState(false);

  // Editable draft fields synced from orchestrationPlan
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

  // Pending task edit modal (for already-dispatched pending tasks)
  const [editingTask, setEditingTask] = useState<MicroTask | null>(null);
  const [editTaskTitle, setEditTaskTitle] = useState('');
  const [editTaskInstruction, setEditTaskInstruction] = useState('');
  const [editTaskCriteria, setEditTaskCriteria] = useState<TaskAcceptanceCriterion[]>([]);
  const [editTaskReward, setEditTaskReward] = useState(35);
  const [editTaskReqImg, setEditTaskReqImg] = useState(true);
  const [editTaskMinImg, setEditTaskMinImg] = useState(1);
  const [editTaskReqVoice, setEditTaskReqVoice] = useState(true);
  const [savingTaskEdit, setSavingTaskEdit] = useState(false);
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<string[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [confirmBatchDeleteOpen, setConfirmBatchDeleteOpen] = useState(false);

  const suggestReqSeqRef = useRef(0);
  const autoTriggeredKeyRef = useRef('');
  const lastFocusedDispatchNonceRef = useRef<number | null>(null);

  // Sync focused task date mode
  useEffect(() => {
    if (!focusedTaskSignal) return;
    if (lastFocusedDispatchNonceRef.current === focusedTaskSignal.nonce) return;
    lastFocusedDispatchNonceRef.current = focusedTaskSignal.nonce;
    const found = microTasks.find((t) => t.id === focusedTaskSignal.taskId);
    if (found?.dateStr === tomorrowStr) {
      setDispatchDateMode('tomorrow');
    } else if (found?.dateStr === todayStr) {
      setDispatchDateMode('today');
    }
  }, [focusedTaskSignal, microTasks, todayStr, tomorrowStr]);

  // Accept incoming topic from Topic Center
  useEffect(() => {
    if (!initialTopicId) return;
    setSelectedTopicId(initialTopicId);
    const found = contentTopics.find((t) => t.id === initialTopicId);
    if (found && found.creatorId !== selectedCreatorId) {
      onSelectedCreatorIdChange(found.creatorId);
    }
    autoTriggeredKeyRef.current = '';
    setIsEditingPlan(false);
    setOrchestrationPlan(null);
    setAiOriginalSnapshot(null);
    setSuggestError('');
    onClearInitialTopic?.();
  }, [initialTopicId, contentTopics, onClearInitialTopic, onSelectedCreatorIdChange, selectedCreatorId]);

  // Ensure a valid adopted topic is selected when available
  useEffect(() => {
    if (selectedTopicId && adoptedTopics.some((t) => t.id === selectedTopicId)) {
      return;
    }
    if (adoptedTopics.length === 0) {
      if (selectedTopicId) setSelectedTopicId('');
      return;
    }
    const forCreator =
      adoptedTopics.find((t) => t.creatorId === selectedCreatorId && t.status === 'selected') ||
      adoptedTopics.find((t) => t.creatorId === selectedCreatorId);
    const fallback =
      forCreator || adoptedTopics.find((t) => t.status === 'selected') || adoptedTopics[0];
    if (fallback && fallback.id !== selectedTopicId) {
      setSelectedTopicId(fallback.id);
    }
  }, [adoptedTopics, selectedCreatorId, selectedTopicId]);

  const activeTopic = useMemo(
    () => adoptedTopics.find((t) => t.id === selectedTopicId) || null,
    [adoptedTopics, selectedTopicId]
  );

  const activeCreatorId = activeTopic?.creatorId || selectedCreatorId || humanCreators[0]?.id || '';
  const activeCreator = creatorMap[activeCreatorId];

  // 1:1:1 check: find existing active (non-rejected, non-skipped) task bound to activeTopic
  const existingActiveTaskForTopic = useMemo(() => {
    if (!activeTopic) return null;
    return (
      microTasks.find(
        (t) =>
          t.topicId === activeTopic.id &&
          t.status !== 'rejected' &&
          t.status !== 'skipped'
      ) || null
    );
  }, [microTasks, activeTopic]);

  const existingPostForTopic = useMemo(() => {
    if (!activeTopic) return null;
    if (existingActiveTaskForTopic?.plannedPostId) {
      const exact = xhsPosts.find((p) => p.id === existingActiveTaskForTopic.plannedPostId);
      if (exact) return exact;
    }
    return xhsPosts.find((p) => p.topicId === activeTopic.id) || null;
  }, [activeTopic, existingActiveTaskForTopic, xhsPosts]);

  const dispatchCreatorQueue = useMemo(() => {
    return microTasks
      .filter((t) => t.creatorId === activeCreatorId && t.dateStr === dispatchDateStr)
      .sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0));
  }, [microTasks, activeCreatorId, dispatchDateStr]);

  const applyPlanToDraft = useCallback((plan: TaskOrchestrationPlan) => {
    setOrchestrationPlan(plan);
    const spec = plan.productionSpec || null;
    const isZeroPhotoLevel =
      spec?.anchorLevel === 'L0' || spec?.anchorLevel === 'L3' || !plan.requireImage;
    const effectiveRequireImage = isZeroPhotoLevel ? false : Boolean(plan.requireImage);
    const effectiveMinImages = effectiveRequireImage ? Math.max(1, Number(plan.minImages || 1)) : 0;
    let effectiveTaskTitle = plan.taskTitle || '';
    let effectiveTaskInstruction = plan.taskInstruction || '';
    if (isZeroPhotoLevel && spec?.creatorTaskCard?.oneScreenText) {
      effectiveTaskInstruction = spec.creatorTaskCard.oneScreenText;
      if (/^拍[「“"]/.test(effectiveTaskTitle)) {
        effectiveTaskTitle = effectiveTaskTitle.replace(/^拍/, '语音拍板');
      }
      effectiveTaskTitle = effectiveTaskTitle
        .replace(/实拍并/g, '并')
        .replace(/实拍/g, '观点');
    }
    const rawCriteria: TaskAcceptanceCriterion[] = Array.isArray(plan.acceptanceCriteria) && plan.acceptanceCriteria.length > 0
      ? plan.acceptanceCriteria.map((c, idx) => ({
          id: c.id || `ac-${idx + 1}`,
          category: c.category || 'other',
          title: c.title || `达标标准 ${idx + 1}`,
          requirement: c.requirement || '',
          aiCheckable: typeof c.aiCheckable === 'boolean' ? c.aiCheckable : c.category !== 'image',
        }))
      : [
          ...(effectiveRequireImage
            ? [
                {
                  id: 'ac-img',
                  category: 'image' as const,
                  title: '关键实拍图达标',
                  requirement: `上传至少 ${effectiveMinImages} 张清晰无水印实拍原图（AI 核验张数，画面细节由人工核验）。`,
                  aiCheckable: false,
                },
              ]
            : []),
          ...(plan.requireTextOrVoice
            ? [
                {
                  id: 'ac-feel',
                  category: 'feeling' as const,
                  title: '真实使用感受与核心信息',
                  requirement: '用打字或语音任一方式讲清真实感受与关键差异（文字与语音等价，忽略错别字）。',
                  aiCheckable: true,
                },
              ]
            : []),
        ];
    const criteria = isZeroPhotoLevel
      ? rawCriteria.filter((c) => c.category !== 'image' && !/上传至少\s*\d+\s*张/.test(c.requirement))
      : rawCriteria;
    const finalCriteria =
      criteria.length > 0
        ? criteria
        : [
            {
              id: 'ac-feel',
              category: 'feeling' as const,
              title: '语音/文字拍板达标（免拍图）',
              requirement: '免拍图，发送 15~30 秒真实语音或 2 句大白话讲清你的核心态度即可。',
              aiCheckable: true,
            },
          ];
    const snapshot = {
      titleDraft: plan.titleDraft || '',
      angle: plan.angle || '',
      outlinePoints: [...(plan.outlinePoints || [])],
      coverDirection: plan.coverDirection || '',
      taskTitle: effectiveTaskTitle,
      taskInstruction: effectiveTaskInstruction,
      acceptanceCriteria: finalCriteria.map((c) => ({ ...c })),
    };
    setAiOriginalSnapshot(snapshot);
    setDraftTitle(plan.titleDraft || '');
    setDraftAngle(plan.angle || '');
    setDraftCoverDir(plan.coverDirection || '');
    setDraftOutlineText((plan.outlinePoints || []).join('\n'));
    setDraftCriteria(finalCriteria);
    setDraftTaskTitle(effectiveTaskTitle);
    setDraftTaskInstruction(effectiveTaskInstruction);
    setDraftRequireImage(effectiveRequireImage);
    setDraftMinImages(effectiveMinImages);
    setDraftRequireTextOrVoice(Boolean(plan.requireTextOrVoice));
    setDraftRewardTokens(Number(plan.rewardTokens || 35));
    setDraftProductionSpec(plan.productionSpec || null);
    setDraftStyleCandidates(
      Array.isArray(plan.styleCandidatesPlan)
        ? plan.styleCandidatesPlan.map((s) => ({ ...s }))
        : []
    );
    setDraftExampleText('');
    setDraftExampleImageUrls([]);
    setIsEditingPlan(false);
  }, []);

  const runOrchestration = useCallback(
    async (topic: ContentTopic, format: 'image_post' | 'video_script', isNetworkRetry = false) => {
      const seq = suggestReqSeqRef.current + 1;
      suggestReqSeqRef.current = seq;
      setSuggestingPlan(true);
      setSuggestError('');
      try {
        const res = await api.adminSuggestTopicContentPlan(topic.id, {
          contentFormat: format,
          forceRefresh: false,
        });
        if (seq !== suggestReqSeqRef.current) return;
        applyPlanToDraft(res.suggestion);
        if (isNetworkRetry) {
          onNotify('已加载任务与达标标准方案');
        }
      } catch (err: any) {
        if (seq !== suggestReqSeqRef.current) return;
        setSuggestError(err?.message || '自动生成任务失败，请检查网络后重试');
        if (isNetworkRetry) onNotify(err?.message || '重试失败');
      } finally {
        if (seq === suggestReqSeqRef.current) {
          setSuggestingPlan(false);
        }
      }
    },
    [applyPlanToDraft, onNotify]
  );

  const handleRefreshCreatorContextCache = async () => {
    if (!activeCreatorId) return;
    setRefreshingContextCache(true);
    try {
      const res = await api.adminRefreshCreatorContextCache(activeCreatorId);
      const savedPct = res.entry?.savedPercent ?? 0;
      onNotify(
        `已刷新「${creatorMap[activeCreatorId]?.name || '博主'}」人设与近 30 天笔记缓存${
          savedPct > 0 ? `（压缩 ${savedPct}%）` : ''
        }，将应用于后续新选题`
      );
    } catch (err: any) {
      onNotify(err?.message || '刷新人设与笔记缓存失败');
    } finally {
      setRefreshingContextCache(false);
    }
  };

  // Auto-trigger LLM orchestration immediately whenever an adopted topic without an active task is selected
  useEffect(() => {
    if (!activeTopic || existingActiveTaskForTopic) {
      return;
    }
    const triggerKey = `${activeTopic.id}:${planFormat}`;
    if (autoTriggeredKeyRef.current === triggerKey) return;
    autoTriggeredKeyRef.current = triggerKey;
    void runOrchestration(activeTopic, planFormat, false);
  }, [activeTopic, existingActiveTaskForTopic, planFormat, runOrchestration]);

  // Compute whether operator modified AI draft
  const hasManualModifications = useMemo(() => {
    if (!aiOriginalSnapshot) return false;
    const origOutline = (aiOriginalSnapshot.outlinePoints || [])
      .map((s: string) => String(s || '').trim())
      .filter(Boolean)
      .join('\n');
    const curOutline = draftOutlineText
      .split('\n')
      .map((s) => s.replace(/^[-·•\d.、\s]+/, '').trim())
      .filter(Boolean)
      .join('\n');
    if (draftTitle.trim() !== String(aiOriginalSnapshot.titleDraft || '').trim()) return true;
    if (draftAngle.trim() !== String(aiOriginalSnapshot.angle || '').trim()) return true;
    if (draftCoverDir.trim() !== String(aiOriginalSnapshot.coverDirection || '').trim()) return true;
    if (curOutline !== origOutline) return true;
    if (draftTaskTitle.trim() !== String(aiOriginalSnapshot.taskTitle || '').trim()) return true;
    if (draftTaskInstruction.trim() !== String(aiOriginalSnapshot.taskInstruction || '').trim()) {
      return true;
    }
    const origCriteria = normalizeCriteriaForCompare(aiOriginalSnapshot.acceptanceCriteria || []);
    const curCriteria = normalizeCriteriaForCompare(draftCriteria);
    return curCriteria !== origCriteria;
  }, [
    aiOriginalSnapshot,
    draftTitle,
    draftAngle,
    draftCoverDir,
    draftOutlineText,
    draftTaskTitle,
    draftTaskInstruction,
    draftCriteria,
  ]);

  const handleUploadExampleImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const remaining = Math.max(0, 3 - draftExampleImageUrls.length);
    if (remaining === 0) {
      onNotify('最多上传 3 张参考示例图');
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
      setDraftExampleImageUrls((prev) => [...prev, ...uploaded].slice(0, 3));
      onNotify(`已上传 ${uploaded.length} 张参考示例图`);
    } catch (err: any) {
      onNotify(err?.message || '上传示例图失败');
    } finally {
      setUploadingExampleImg(false);
      e.target.value = '';
    }
  };

  const handleSwitchAnchorLevel = async (level: 'L0' | 'L1' | 'L2' | 'L3') => {
    if (!activeTopic) return;
    setSuggestingPlan(true);
    try {
      const res = await api.adminSuggestTopicContentPlan(activeTopic.id, {
        contentFormat: planFormat,
        anchorLevelOverride: level,
      });
      if (res?.suggestion) applyPlanToDraft(res.suggestion);
      onNotify(`已切换为 ${level} 锚点等级并刷新最小任务卡`);
    } catch (err: any) {
      onNotify(err?.message || '切换锚点等级失败');
    } finally {
      setSuggestingPlan(false);
    }
  };

  const inlinePseudoWarnings = useMemo(() => {
    const raw = `${draftTaskTitle} ${draftTaskInstruction}`;
    const rules = [
      { label: '纯包装/静物摆拍', re: /(?<!不用|无需|免|别|不要|不必)(拍|补拍|拍摄).{0,10}(未拆封|单瓶静物|全家福平铺|包装背面|成分表拍照|外包装|空瓶对比|膏体微距|微距特写|静物平铺|搭景摆拍|摆拍)/ },
      { label: '抄录成分/查备案', re: /(?<!不用|无需|免|别|不要|不必)(抄|整理|截图|查询|核对).{0,8}(全成分|成分表|备案号|药监局|美丽修行)/ },
      { label: '重整房间/搭景', re: /(?<!不用|无需|免|别|不要|不必)(收拾|整理|清理|重整).{0,8}(房间|梳妆台|浴室|桌面|背景|货架)|(?<!不用|无需|免|别|不要|不必)(搭景摆拍|搭景|摆拍|静物平铺|膏体微距|空瓶对比)/ },
      { label: '手工修图拼图加字', re: /(?<!不用|无需|免|别|不要|不必)(美图|修图|加花字|贴花字|贴纸|加滤镜|自己拼图|画箭头|标价格)/ },
      { label: '手写完整初稿', re: /(?<!不用|无需|免|别|不要|不必)(手写|写一篇|写出|背诵).{0,8}(完整初稿|几百字文案|长篇逐字稿|脚本全文)/ },
    ];
    return rules.filter((r) => r.re.test(raw)).map((r) => r.label);
  }, [draftTaskTitle, draftTaskInstruction]);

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
      const cleanCriteria: TaskAcceptanceCriterion[] = draftCriteria
        .map((c, idx) => ({
          id: c.id || `ac-${idx + 1}`,
          category: c.category || 'other',
          title: c.title.trim() || `达标标准 ${idx + 1}`,
          requirement: c.requirement.trim(),
          aiCheckable: c.category !== 'image' && c.aiCheckable !== false,
        }))
        .filter((c) => c.title || c.requirement)
        .slice(0, 5);

      const finalOrchestration: MicroTask['orchestration'] = {
        contextSummary: orchestrationPlan.contextSummary,
        pastNotesUsed: orchestrationPlan.pastNotesUsed,
        boundariesApplied: orchestrationPlan.boundariesApplied,
        noteGoal: orchestrationPlan.noteGoal,
        gapAnalysis: orchestrationPlan.gapAnalysis,
        complexity: 'simple',
        complexityReason: '',
        acceptanceCriteria: cleanCriteria,
        orchestratedSteps: [],
        usedLlm: orchestrationPlan.usedLlm,
        llmProvider: orchestrationPlan.llmProvider,
        ...(orchestrationPlan.llmWarning ? { llmWarning: orchestrationPlan.llmWarning } : {}),
        ...(draftStyleCandidates.length > 0 ? { styleCandidatesPlan: draftStyleCandidates } : {}),
      };

      const res = await api.adminPlanPostFromTopic(activeTopic.id, {
        dateStr: dispatchDateStr,
        contentFormat: planFormat,
        title:
          draftTitle.trim() ||
          activeTopic.suggestedTitleHook ||
          activeTopic.title.slice(0, 20),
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
        orchestration: finalOrchestration,
        aiOriginalSnapshot: aiOriginalSnapshot || undefined,
      });

      if (res.contentTopics && onContentTopicsChange) onContentTopicsChange(res.contentTopics);
      if (res.xhsPosts && onXhsPostsChange) onXhsPostsChange(res.xhsPosts);
      if (res.microTasks) onMicroTasksChange(res.microTasks);
      setIsEditingPlan(false);
      onNotify(
        `已下发 1 个任务并立项 1 篇笔记给「${creatorMap[activeTopic.creatorId]?.name || '博主'}」${
          (res.addedRevisionsCount || 0) > 0
            ? `（已留存 ${res.addedRevisionsCount} 处人工修改对比）`
            : ''
        }`
      );
    } catch (err: any) {
      onNotify(err?.message || '确认下发任务失败');
    } finally {
      setSubmittingPlan(false);
    }
  };

  const openEditPendingTaskModal = (mt: MicroTask) => {
    setEditingTask(mt);
    setEditTaskTitle(mt.title);
    setEditTaskInstruction(mt.instruction);
    setEditTaskCriteria(
      Array.isArray(mt.orchestration?.acceptanceCriteria)
        ? mt.orchestration!.acceptanceCriteria.map((c, idx) => ({
            id: c.id || `ac-${idx + 1}`,
            category: c.category || 'other',
            title: c.title,
            requirement: c.requirement,
            aiCheckable: typeof c.aiCheckable === 'boolean' ? c.aiCheckable : c.category !== 'image',
          }))
        : []
    );
    setEditTaskReward(mt.rewardTokens || 35);
    setEditTaskReqImg(Boolean(mt.requirements?.requireImage));
    setEditTaskMinImg(Math.max(1, Number(mt.requirements?.minImages || 1)));
    setEditTaskReqVoice(Boolean(mt.requirements?.requireTextOrVoice));
  };

  const handleSavePendingTaskEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask) return;
    if (!editTaskTitle.trim() || !editTaskInstruction.trim()) {
      onNotify('任务标题和执行指引不能为空');
      return;
    }
    setSavingTaskEdit(true);
    try {
      const cleanCriteria: TaskAcceptanceCriterion[] = editTaskCriteria
        .map((c, idx) => ({
          id: c.id || `ac-${idx + 1}`,
          category: c.category || 'other',
          title: c.title.trim() || `达标标准 ${idx + 1}`,
          requirement: c.requirement.trim(),
          aiCheckable: c.category !== 'image' && c.aiCheckable !== false,
        }))
        .filter((c) => c.title || c.requirement)
        .slice(0, 5);

      const res = await api.adminUpdateMicroTask(editingTask.id, {
        title: editTaskTitle.trim(),
        instruction: editTaskInstruction.trim(),
        rewardTokens: editTaskReward,
        requirements: {
          requireImage: editTaskReqImg,
          minImages: editTaskReqImg ? Math.max(1, editTaskMinImg) : 0,
          maxImages: 3,
          requireTextOrVoice: editTaskReqVoice,
          minChars: editTaskReqVoice ? 6 : 0,
        },
        ...(cleanCriteria.length > 0 ? { orchestration: { acceptanceCriteria: cleanCriteria } } : {}),
      });
      onMicroTasksChange(res.microTasks);
      if (res.creators && onCreatorsChange) onCreatorsChange(res.creators);
      setEditingTask(null);
      onNotify(`已保存任务「${res.task.title}」的修改`);
    } catch (err: any) {
      onNotify(err?.message || '保存任务修改失败');
    } finally {
      setSavingTaskEdit(false);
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
    if (
      !window.confirm(
        `确定删除第 ${mt.seqNo} 题「${mt.title}」吗？如关联的立项笔记尚为空草稿，也将同步释放，便于重新编排该选题。`
      )
    ) {
      return;
    }
    setDeletingTaskId(mt.id);
    try {
      const res = await api.adminDeleteMicroTask(mt.id);
      onMicroTasksChange(res.microTasks);
      if (res.contentTopics && onContentTopicsChange) onContentTopicsChange(res.contentTopics);
      if (res.xhsPosts && onXhsPostsChange) onXhsPostsChange(res.xhsPosts);
      if (editingTask?.id === mt.id) setEditingTask(null);
      if (mt.topicId && mt.topicId === activeTopic?.id) {
        autoTriggeredKeyRef.current = '';
      }
      onNotify(`已删除第 ${mt.seqNo} 题并自动重排后续待做序号`);
    } catch (err: any) {
      onNotify(err?.message || '删除任务失败');
    } finally {
      setDeletingTaskId(null);
    }
  };

  const handleBatchDeletePendingTasks = async () => {
    if (selectedDeleteIds.length === 0) return;
    setBatchDeleting(true);
    try {
      const res = await api.adminBatchDeleteMicroTasks(selectedDeleteIds);
      onMicroTasksChange(res.microTasks);
      if (res.contentTopics && onContentTopicsChange) onContentTopicsChange(res.contentTopics);
      if (res.xhsPosts && onXhsPostsChange) onXhsPostsChange(res.xhsPosts);
      setSelectedDeleteIds([]);
      setConfirmBatchDeleteOpen(false);
      onNotify(
        `已批量删除 ${res.deletedCount} 条待做任务${res.skippedCount > 0 ? `（跳过 ${res.skippedCount} 条已提交/锁定任务）` : ''}`
      );
    } catch (err: any) {
      onNotify(err?.message || '批量删除任务失败');
    } finally {
      setBatchDeleting(false);
    }
  };

  const activeBoundaries = activeCreator?.onboardingProfile?.boundaries;

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 48px Control Bar (Direction C, pure Chinese) */}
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
              onClick={() => setDispatchDateMode('today')}
              className={`px-2.5 py-1 rounded-[4px] font-num text-[12px] font-semibold cursor-pointer ${
                dispatchDateMode === 'today' ? 'bg-[#FFF1F2] text-[#BE123C]' : 'text-[#475569]'
              }`}
            >
              今日 ({todayStr.slice(5)})
            </button>
            <button
              type="button"
              onClick={() => setDispatchDateMode('tomorrow')}
              className={`px-2.5 py-1 rounded-[4px] font-num text-[12px] font-semibold cursor-pointer ${
                dispatchDateMode === 'tomorrow' ? 'bg-[#E11D48] text-white' : 'text-[#475569]'
              }`}
            >
              次日 ({tomorrowStr.slice(5)})
            </button>
          </div>
          <select
            aria-label="切换目标博主"
            value={activeCreatorId}
            onChange={(e) => {
              const nextCid = e.target.value;
              onSelectedCreatorIdChange(nextCid);
              setSelectedDeleteIds([]);
              const matchTopic = adoptedTopics.find((t) => t.creatorId === nextCid);
              if (matchTopic) setSelectedTopicId(matchTopic.id);
              autoTriggeredKeyRef.current = '';
            }}
            className="ts-input px-2.5 py-1 text-[12px] font-semibold bg-[#F3F5F8] max-w-[200px]"
          >
            {humanCreators.map((hc) => (
              <option key={hc.id} value={hc.id}>
                {hc.name}{hc.niche ? `（${hc.niche}）` : ''}
              </option>
            ))}
          </select>
          <span className="text-[11.5px] px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] font-medium">
            严格 1 选题 = 1 任务 = 1 篇笔记
          </span>
        </div>
        <span className="text-[11.5px] text-[#64748B] hidden md:inline">
          仅从已采纳选题自动编排，确认后即时同步至博主端
        </span>
      </header>

      <div className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Left Main Area: Topic Selector + 3-Stage AI Orchestration Card */}
        <div className="lg:col-span-8 space-y-3">
          {/* Selector Card */}
          <div className="ts-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-[#E11D48]" />
                <h2 className="text-[14.5px] font-bold text-[#0F172A]">
                  选择已采纳选题（{adoptedTopics.length}）
                </h2>
              </div>
              {activeTopic && !existingActiveTaskForTopic && (
                <div className="inline-flex items-center bg-[#F3F5F8] border border-[#E2E8F0] rounded-[5px] p-0.5 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => {
                      if (planFormat !== 'image_post') {
                        setPlanFormat('image_post');
                        autoTriggeredKeyRef.current = '';
                      }
                    }}
                    className={`px-2.5 py-1 rounded-[4px] font-medium cursor-pointer ${
                      planFormat === 'image_post'
                        ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                        : 'text-[#64748B]'
                    }`}
                  >
                    小红书图文笔记
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (planFormat !== 'video_script') {
                        setPlanFormat('video_script');
                        autoTriggeredKeyRef.current = '';
                      }
                    }}
                    className={`px-2.5 py-1 rounded-[4px] font-medium cursor-pointer ${
                      planFormat === 'video_script'
                        ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                        : 'text-[#64748B]'
                    }`}
                  >
                    口播视频脚本
                  </button>
                </div>
              )}
            </div>

            {adoptedTopics.length === 0 ? (
              <div className="rounded-[8px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center space-y-1.5">
                <div className="text-[13.5px] font-semibold text-[#0F172A]">
                  暂无已采纳的选题
                </div>
                <p className="text-[12px] text-[#64748B]">
                  请先前往左侧「选题中心」采纳一个主题，再点击主题卡右下角的「生成任务」进入自动编排。
                </p>
              </div>
            ) : (
              <select
                aria-label="选择已采纳选题"
                value={selectedTopicId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedTopicId(nextId);
                  autoTriggeredKeyRef.current = '';
                  setOrchestrationPlan(null);
                  setAiOriginalSnapshot(null);
                  setSuggestError('');
                  setIsEditingPlan(false);
                  const found = adoptedTopics.find((t) => t.id === nextId);
                  if (found && found.creatorId !== selectedCreatorId) {
                    onSelectedCreatorIdChange(found.creatorId);
                  }
                }}
                className="ts-input w-full px-3 py-2 text-[13px] bg-white"
              >
                {adoptedTopics.map((t) => {
                  const hasTask = microTasks.some(
                    (mt) =>
                      mt.topicId === t.id &&
                      mt.status !== 'rejected' &&
                      mt.status !== 'skipped'
                  );
                  return (
                    <option key={t.id} value={t.id}>
                      [{t.isAd ? '商单' : '日常'}] {creatorMap[t.creatorId]?.name || t.creatorId} ·{' '}
                      {t.title} {hasTask ? '（已下发任务）' : '（待编排任务）'}
                    </option>
                  );
                })}
              </select>
            )}
          </div>

          {/* Existing Active Task Card (1:1:1 Protection) */}
          {activeTopic && existingActiveTaskForTopic && (
            <div className="ts-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#E2E8F0]">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] text-[#065F46] text-[11.5px] font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      已下发任务与立项笔记
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-[4px] text-[11.5px] font-medium ${
                        existingActiveTaskForTopic.status === 'approved'
                          ? 'bg-[#ECFDF5] text-[#065F46]'
                          : existingActiveTaskForTopic.status === 'reviewing'
                            ? 'bg-[#FFFBEB] text-[#92400E]'
                            : 'bg-[#F3F5F8] text-[#334155]'
                      }`}
                    >
                      {existingActiveTaskForTopic.status === 'approved'
                        ? '已审核通过'
                        : existingActiveTaskForTopic.status === 'reviewing'
                          ? '待审核'
                          : '待博主执行'}
                    </span>
                    {(existingActiveTaskForTopic.orchestration?.acceptanceCriteria?.length || 0) > 0 && (
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0] text-[11px] font-medium">
                        {existingActiveTaskForTopic.orchestration!.acceptanceCriteria!.length} 条达标标准
                      </span>
                    )}
                  </div>
                  <h3 className="text-[15px] font-bold text-[#0F172A]">
                    {existingActiveTaskForTopic.title}
                  </h3>
                  <p className="text-[12px] text-[#64748B]">
                    当前阶段严格遵循「1 选题 = 1 任务 = 1 篇笔记」，已阻止重复派单。
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {existingActiveTaskForTopic.status === 'pending' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditPendingTaskModal(existingActiveTaskForTopic)}
                        className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        修改任务
                      </button>
                      <button
                        type="button"
                        disabled={deletingTaskId === existingActiveTaskForTopic.id}
                        onClick={() => handleDeletePendingTask(existingActiveTaskForTopic)}
                        className="ts-btn-secondary px-2.5 py-1.5 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        删除并重排
                      </button>
                    </>
                  )}
                </div>
              </div>

              {existingActiveTaskForTopic.orchestration && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[12px]">
                  <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-[#64748B]">① 原博主上下文</div>
                    <p className="text-[#334155] leading-relaxed">
                      {existingActiveTaskForTopic.orchestration.contextSummary || '—'}
                    </p>
                  </div>
                  <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-[#64748B]">② 本篇笔记目标</div>
                    <p className="text-[#334155] leading-relaxed">
                      {existingActiveTaskForTopic.orchestration.noteGoal || '—'}
                    </p>
                  </div>
                  <div className="rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] p-3 space-y-1">
                    <div className="text-[11px] font-semibold text-[#92400E]">③ 素材缺口</div>
                    <p className="text-[#78350F] leading-relaxed">
                      {existingActiveTaskForTopic.orchestration.gapAnalysis || '—'}
                    </p>
                  </div>
                </div>
              )}

              {Array.isArray(existingActiveTaskForTopic.orchestration?.acceptanceCriteria) &&
                existingActiveTaskForTopic.orchestration!.acceptanceCriteria!.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[12px] font-semibold text-[#0F172A]">
                      任务达标标准清单（AI 预审与人工共用）
                    </div>
                    <div className="space-y-1.5">
                      {existingActiveTaskForTopic.orchestration!.acceptanceCriteria!.map((c, idx) => {
                        const badge = getCriterionBadge(c.category);
                        return (
                          <div
                            key={c.id || idx}
                            className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 py-2 text-[12px] flex items-start gap-2.5"
                          >
                            <span className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#0F172A] text-white text-[11px] font-num font-bold mt-0.5">
                              {idx + 1}
                            </span>
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-[#0F172A]">{c.title}</span>
                                <span className={`px-1.5 py-0.5 rounded-[4px] border text-[10.5px] font-medium ${badge.cls}`}>
                                  {badge.label}
                                </span>
                              </div>
                              <div className="text-[#475569] leading-relaxed">{c.requirement}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1 text-[12.5px]">
                <div className="text-[11px] font-semibold text-[#64748B]">
                  给博主展示的最终指引（+{existingActiveTaskForTopic.rewardTokens} 积分）
                </div>
                <div className="text-[#0F172A] whitespace-pre-line leading-relaxed">
                  {existingActiveTaskForTopic.instruction}
                </div>
              </div>

              {(existingActiveTaskForTopic.taskRevisions?.length || 0) > 0 && (
                <div className="text-[11.5px] text-[#BE123C] bg-[#FFF1F2] border border-[#FECACA] rounded-[6px] px-3 py-1.5">
                  已留存 {existingActiveTaskForTopic.taskRevisions!.length} 条运营人工修改对比记录（AI 原稿 vs 最终稿）
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E2E8F0]">
                {existingPostForTopic && onOpenXhsPost && (
                  <button
                    type="button"
                    onClick={() => onOpenXhsPost(activeTopic.creatorId, existingPostForTopic)}
                    className="ts-btn-primary px-3.5 py-2 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    查看关联笔记：《{existingPostForTopic.title.slice(0, 14)}
                    {existingPostForTopic.title.length > 14 ? '…' : ''}》
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
                {onSwitchSubTab && (
                  <button
                    type="button"
                    onClick={() => onSwitchSubTab('review')}
                    className="ts-btn-secondary px-3.5 py-2 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    去任务审核
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Auto-Loading Skeleton */}
          {activeTopic && !existingActiveTaskForTopic && suggestingPlan && (
            <div className="ts-card p-6 space-y-4">
              <div className="flex items-center gap-2.5 text-[13.5px] font-semibold text-[#0F172A]">
                <Sparkles className="w-4 h-4 text-[#E11D48] animate-pulse" />
                大模型正在基于缓存的博主画像与近 30 天摘要编排任务…
              </div>
              <div className="space-y-2.5 animate-pulse">
                <div className="h-20 rounded-[6px] bg-[#F1F5F9]" />
                <div className="h-24 rounded-[6px] bg-[#F1F5F9]" />
                <div className="h-28 rounded-[6px] bg-[#F1F5F9]" />
              </div>
            </div>
          )}

          {/* Error Retry State */}
          {activeTopic && !existingActiveTaskForTopic && !suggestingPlan && suggestError && (
            <div className="ts-card p-5 border-[#FECACA] bg-[#FFF1F2]/60 space-y-2.5">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#BE123C]">
                <AlertTriangle className="w-4 h-4" />
                自动编排未能完成
              </div>
              <p className="text-[12.5px] text-[#9F1239]">{suggestError}</p>
              <button
                type="button"
                onClick={() => runOrchestration(activeTopic, planFormat, true)}
                className="ts-btn-primary px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                网络异常，点击重试
              </button>
            </div>
          )}

          {/* Read-Only 3-Stage AI Orchestration Card */}
          {activeTopic &&
            !existingActiveTaskForTopic &&
            !suggestingPlan &&
            !suggestError &&
            orchestrationPlan && (
              <div className="ts-card overflow-hidden">
                {/* Model Status Banner (Locked once generated — no regenerate button) */}
                {orchestrationPlan.usedLlm ? (
                  <div className="px-4 py-2.5 bg-[#ECFDF5] border-b border-[#A7F3D0] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#065F46]">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span className="font-semibold">
                        大模型已完成规划（{formatProviderLabel(orchestrationPlan.llmProvider)}）
                      </span>
                      <span className="text-[#047857]">
                        已生成精简指引与明确达标标准（已锁定，不支持重新生成）
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="px-4 py-2.5 bg-[#FFFBEB] border-b border-[#F59E0B] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#92400E]">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-[#D97706]" />
                      <span className="font-bold">当前为规则兜底方案（已锁定）</span>
                      <span className="text-[#B45309]">
                        {orchestrationPlan.llmWarning || '暂未连通大模型服务，可点击右上方「修改」人工微调后下发'}
                      </span>
                    </div>
                  </div>
                )}

                <div className="p-4 sm:p-5 space-y-4">
                  {/* Card Action Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[15px] font-bold text-[#0F172A]">
                        自动任务编排方案
                      </h3>
                      {hasManualModifications && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] border border-[#FECACA] text-[#BE123C] text-[11px] font-semibold">
                          已人工微调（下发时自动留存 AI 原稿对比）
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsEditingPlan((v) => !v)}
                      className={`px-3 py-1.5 rounded-[6px] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer border ${
                        isEditingPlan
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white text-[#0F172A] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      {isEditingPlan ? '完成修改' : '修改'}
                    </button>
                  </div>

                  {/* Stage 1: Creator Context */}
                  <section className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12.5px] font-bold text-[#0F172A]">
                          ① 原博主上下文
                        </span>
                        {orchestrationPlan.cacheMeta && (
                          <span
                            className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium ${
                              orchestrationPlan.cacheMeta.resultCacheHit
                                ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                                : 'bg-white text-[#475569] border border-[#CBD5E1]'
                            }`}
                          >
                            {orchestrationPlan.cacheMeta.resultCacheHit
                              ? '已命中编排缓存（零模型消耗）'
                              : orchestrationPlan.cacheMeta.contextCacheHit
                                ? `已命中上下文缓存（压缩 ${orchestrationPlan.cacheMeta.savedPercent}%）`
                                : `已缓存人设与近 30 天摘要（压缩 ${orchestrationPlan.cacheMeta.savedPercent}%）`}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={refreshingContextCache || suggestingPlan}
                          onClick={handleRefreshCreatorContextCache}
                          className="px-2 py-0.5 rounded-[4px] bg-white border border-[#CBD5E1] text-[#334155] hover:bg-[#F1F5F9] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${refreshingContextCache ? 'animate-spin' : ''}`} />
                          {refreshingContextCache ? '刷新中…' : '刷新人设与笔记缓存'}
                        </button>
                        {(orchestrationPlan.boundariesApplied || []).map((bLabel) => (
                          <span
                            key={bLabel}
                            className={`px-2 py-0.5 rounded-[4px] text-[11px] font-semibold ${
                              isPositiveBoundary(bLabel)
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : 'bg-[#FFF1F2] text-[#BE123C]'
                            }`}
                          >
                            {bLabel}
                          </span>
                        ))}
                      </div>
                    </div>
                    <p className="text-[12.5px] text-[#334155] leading-relaxed">
                      {orchestrationPlan.contextSummary}
                    </p>
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-[#64748B]">
                        引用的近 30 天真实笔记（{orchestrationPlan.pastNotesUsed?.length || 0}）
                      </div>
                      {(orchestrationPlan.pastNotesUsed?.length || 0) > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {orchestrationPlan.pastNotesUsed.map((note, idx) => (
                            <span
                              key={`${note.noteId || note.title}-${idx}`}
                              className="px-2 py-1 rounded-[4px] bg-white border border-[#E2E8F0] text-[11.5px] text-[#334155] max-w-full truncate"
                              title={note.commentSample ? `热门评论：${note.commentSample}` : note.title}
                            >
                              《{note.title.slice(0, 18)}
                              {note.title.length > 18 ? '…' : ''}》
                              {note.likes ? <span className="text-[#64748B] font-num ml-1">赞 {note.likes}</span> : null}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[11.5px] text-[#64748B]">
                          暂无历史笔记，按账号定位与破冰目标推演
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Stage 2: Note Goal */}
                  <section className="rounded-[8px] border border-[#E2E8F0] bg-white p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12.5px] font-bold text-[#0F172A]">
                        ② 本篇笔记目标（{planFormat === 'video_script' ? '口播视频脚本' : '小红书图文笔记'}）
                      </span>
                      {activeTopic.isAd && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] text-[#BE123C] text-[11px] font-semibold">
                          商单任务
                        </span>
                      )}
                    </div>

                    <p className="text-[12.5px] text-[#334155] leading-relaxed">
                      {orchestrationPlan.noteGoal}
                    </p>

                    {!isEditingPlan ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12px]">
                        <div className="rounded-[6px] bg-[#F8FAFC] px-3 py-2 space-y-0.5">
                          <div className="text-[11px] text-[#64748B]">立项标题</div>
                          <div className="font-semibold text-[#0F172A]">{draftTitle || '—'}</div>
                        </div>
                        <div className="rounded-[6px] bg-[#F8FAFC] px-3 py-2 space-y-0.5">
                          <div className="text-[11px] text-[#64748B]">封面与画面建议</div>
                          <div className="text-[#334155]">{draftCoverDir || '—'}</div>
                        </div>
                        <div className="md:col-span-2 rounded-[6px] bg-[#F8FAFC] px-3 py-2 space-y-0.5">
                          <div className="text-[11px] text-[#64748B]">切入角度</div>
                          <div className="text-[#334155] leading-relaxed">{draftAngle || '—'}</div>
                        </div>
                        <div className="md:col-span-2 rounded-[6px] bg-[#F8FAFC] px-3 py-2 space-y-1">
                          <div className="text-[11px] text-[#64748B]">核心要点</div>
                          <ul className="list-disc pl-4 space-y-0.5 text-[#334155]">
                            {draftOutlineText
                              .split('\n')
                              .map((s) => s.trim())
                              .filter(Boolean)
                              .map((line, i) => (
                                <li key={i}>{line}</li>
                              ))}
                          </ul>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11.5px] text-[#475569] mb-1">
                              立项标题（≤ 20 字）
                            </label>
                            <input
                              value={draftTitle}
                              onChange={(e) => setDraftTitle(e.target.value)}
                              className="ts-input w-full px-3 py-1.5 text-[12.5px]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11.5px] text-[#475569] mb-1">
                              封面与画面建议
                            </label>
                            <input
                              value={draftCoverDir}
                              onChange={(e) => setDraftCoverDir(e.target.value)}
                              className="ts-input w-full px-3 py-1.5 text-[12.5px]"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11.5px] text-[#475569] mb-1">
                            内容切入角度
                          </label>
                          <textarea
                            rows={2}
                            value={draftAngle}
                            onChange={(e) => setDraftAngle(e.target.value)}
                            className="ts-input w-full px-3 py-1.5 text-[12.5px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11.5px] text-[#475569] mb-1">
                            核心要点（每行 1 条）
                          </label>
                          <textarea
                            rows={3}
                            value={draftOutlineText}
                            onChange={(e) => setDraftOutlineText(e.target.value)}
                            className="ts-input w-full px-3 py-1.5 text-[12.5px]"
                          />
                        </div>
                      </div>
                    )}

                    {/* Planned Future Note Style Candidates (1..4; 0 benchmarks => self only) */}
                    {draftStyleCandidates.length > 0 && (
                      <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11.5px] font-semibold text-[#0F172A]">
                            未来笔记风格候选蓝图（共 {draftStyleCandidates.filter((c) => c.enabled).length} / 4 个，任务过审后按此生成）
                          </span>
                          <span className="text-[11px] text-[#64748B]">
                            基于已学习的风格知识库生成，点击「修改」可开关对标候选
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {draftStyleCandidates.map((sc) => (
                            <label
                              key={sc.id}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[5px] border text-[11.5px] ${
                                sc.enabled
                                  ? 'bg-white border-[#CBD5E1] text-[#0F172A]'
                                  : 'bg-[#F1F5F9] border-[#E2E8F0] text-[#94A3B8]'
                              } ${isEditingPlan && !sc.lockedRequired ? 'cursor-pointer' : ''}`}
                            >
                              {isEditingPlan && (
                                <input
                                  type="checkbox"
                                  checked={sc.enabled}
                                  disabled={sc.lockedRequired}
                                  onChange={(e) =>
                                    setDraftStyleCandidates((prev) =>
                                      prev.map((item) =>
                                        item.id === sc.id
                                          ? { ...item, enabled: e.target.checked }
                                          : item
                                      )
                                    )
                                  }
                                />
                              )}
                              <span className="font-semibold">{sc.label}</span>
                              {sc.knowledgeHit ? (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#ECFDF5] text-[#065F46]">
                                  已命中风格知识库
                                </span>
                              ) : (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#F1F5F9] text-[#64748B]">
                                  档案摘要
                                </span>
                              )}
                            </label>
                          ))}
                        </div>
                        {draftStyleCandidates.length === 1 && (
                          <div className="text-[11px] text-[#64748B]">
                            当前博主未配置对标博主，过审后将仅按本人风格生成成稿；如需增加对标风格候选，可前往「选题中心」配置（最多 3 个）。
                          </div>
                        )}
                      </div>
                    )}

                    {activeTopic.isAd && activeTopic.adBrief && (
                      <div className="rounded-[6px] border border-[#FECACA] bg-[#FFF1F2]/60 p-3 space-y-1 text-[11.5px] text-[#9F1239]">
                        <div className="font-semibold">
                          商单要求：
                          {activeTopic.adBrief.brandName || '合作客户'}
                          {activeTopic.adBrief.productName ? ` · ${activeTopic.adBrief.productName}` : ''}
                        </div>
                        {activeTopic.adBrief.sellingPoints?.length > 0 && (
                          <div>核心卖点：{activeTopic.adBrief.sellingPoints.join('；')}</div>
                        )}
                        {activeTopic.adBrief.mustIncludeKeywords?.length > 0 && (
                          <div>必带关键词：{activeTopic.adBrief.mustIncludeKeywords.join('、')}</div>
                        )}
                        {activeTopic.adBrief.forbiddenWords?.length > 0 && (
                          <div className="font-medium text-[#BE123C]">
                            禁词：{activeTopic.adBrief.forbiddenWords.join('、')}
                          </div>
                        )}
                        {(activeTopic.adBrief.draftDeadline || activeTopic.adBrief.publishDeadline) && (
                          <div>
                            {activeTopic.adBrief.draftDeadline
                              ? `截稿日期：${activeTopic.adBrief.draftDeadline}`
                              : ''}
                            {activeTopic.adBrief.draftDeadline && activeTopic.adBrief.publishDeadline
                              ? ' · '
                              : ''}
                            {activeTopic.adBrief.publishDeadline
                              ? `发布日期：${activeTopic.adBrief.publishDeadline}`
                              : ''}
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {/* Stage 3: Gap Analysis & Acceptance Criteria (Replaces verbose steps) */}
                  <section className="rounded-[8px] border border-[#E2E8F0] bg-white p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12.5px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                        <ListChecks className="w-4 h-4 text-[#E11D48]" />
                        ③ 素材缺口与任务达标标准
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#F1F5F9] text-[#334155] border border-[#E2E8F0]">
                        共 {draftCriteria.length} 条硬性标准（仅后台与 AI 预审可见）
                      </span>
                    </div>

                    {/* Gap box */}
                    <div className="rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 space-y-1">
                      <div className="text-[11px] font-semibold text-[#92400E]">
                        从上下文到目标还缺什么关键素材
                      </div>
                      <p className="text-[12.5px] text-[#78350F] leading-relaxed">
                        {orchestrationPlan.gapAnalysis}
                      </p>
                    </div>

                    {/* Acceptance Criteria List */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[12px] font-semibold text-[#0F172A]">
                          达标标准清单（AI 预审严格按此打分：忽略错别字，文字与语音完全等价）
                        </div>
                        {isEditingPlan && draftCriteria.length < 5 && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftCriteria((prev) => [
                                ...prev,
                                {
                                  id: `ac-${Date.now().toString(36)}`,
                                  category: 'other',
                                  title: `补充标准 ${prev.length + 1}`,
                                  requirement: '',
                                  aiCheckable: true,
                                },
                              ])
                            }
                            className="text-[11.5px] text-[#BE123C] font-medium inline-flex items-center gap-1 cursor-pointer hover:underline"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            新增标准
                          </button>
                        )}
                      </div>

                      {!isEditingPlan ? (
                        <div className="space-y-1.5">
                          {draftCriteria.map((c, idx) => {
                            const badge = getCriterionBadge(c.category);
                            return (
                              <div
                                key={c.id || idx}
                                className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 flex items-start gap-2.5 text-[12px]"
                              >
                                <span className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#0F172A] text-white text-[11px] font-num font-bold mt-0.5">
                                  {idx + 1}
                                </span>
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-[#0F172A]">{c.title}</span>
                                    <span className={`px-1.5 py-0.5 rounded-[4px] border text-[10.5px] font-medium ${badge.cls}`}>
                                      {badge.label}
                                    </span>
                                  </div>
                                  <div className="text-[#334155] leading-relaxed">{c.requirement}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {draftCriteria.map((c, idx) => (
                            <div
                              key={c.id || idx}
                              className="rounded-[6px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11.5px] font-bold text-[#0F172A]">
                                  标准 {idx + 1}
                                </span>
                                {draftCriteria.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDraftCriteria((prev) => prev.filter((_, i) => i !== idx))
                                    }
                                    className="text-[11px] text-[#BE123C] cursor-pointer hover:underline"
                                  >
                                    移除
                                  </button>
                                )}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                <select
                                  value={c.category}
                                  onChange={(e) => {
                                    const cat = e.target.value as TaskAcceptanceCriterion['category'];
                                    setDraftCriteria((prev) =>
                                      prev.map((item, i) =>
                                        i === idx
                                          ? { ...item, category: cat, aiCheckable: cat !== 'image' }
                                          : item
                                      )
                                    );
                                  }}
                                  className="ts-input sm:col-span-4 px-2 py-1.5 text-[12px] bg-white"
                                >
                                  <option value="image">实拍图（人工复核画面）</option>
                                  <option value="feeling">真实感受（文字/语音）</option>
                                  <option value="compliance">商单合规</option>
                                  <option value="other">其他关键素材</option>
                                </select>
                                <input
                                  value={c.title}
                                  onChange={(e) =>
                                    setDraftCriteria((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, title: e.target.value } : item
                                      )
                                    )
                                  }
                                  placeholder="标准短标题（如：真实上脸/上手实拍图）"
                                  className="ts-input sm:col-span-8 px-2.5 py-1.5 text-[12px] bg-white"
                                />
                              </div>
                              <textarea
                                rows={2}
                                value={c.requirement}
                                onChange={(e) =>
                                  setDraftCriteria((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, requirement: e.target.value } : item
                                    )
                                  )
                                }
                                placeholder="写清什么算达标（只关注关键素材，不要要求原声或纠结错别字）..."
                                className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Creator-facing Delivery Box */}
                    {draftProductionSpec && (
                      <div className="rounded-[6px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-[#0F172A]">工业化生产路由</span>
                            <span className="px-1.5 py-0.5 rounded bg-[#0F172A] text-white font-semibold">
                              {draftProductionSpec.prototype} · {draftProductionSpec.prototypeName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-medium">
                              {draftProductionSpec.geneCardName}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#065F46]">
                              实拍0字原图锁
                            </span>
                          </div>
                          <div className="flex items-center gap-1">
                            {(['L0', 'L1', 'L2', 'L3'] as const).map((lv) => (
                              <button
                                key={lv}
                                type="button"
                                disabled={suggestingPlan}
                                onClick={() => void handleSwitchAnchorLevel(lv)}
                                className={`px-2 py-0.5 rounded border text-[11px] font-semibold cursor-pointer ${
                                  draftProductionSpec.anchorLevel === lv
                                    ? 'bg-[#E11D48] text-white border-[#E11D48]'
                                    : 'bg-white text-[#475569] border-[#CBD5E1] hover:text-[#0F172A]'
                                }`}
                              >
                                {lv}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="text-[11px] text-[#475569]">
                          {draftProductionSpec.anchorLabel} · {draftProductionSpec.creatorTaskCard.oneScreenText}
                        </div>
                      </div>
                    )}

                    {inlinePseudoWarnings.length > 0 && (
                      <div className="rounded-[6px] border border-[#FCD34D] bg-[#FFFBEB] px-3 py-2 text-[11.5px] text-[#92400E]">
                        <AlertTriangle className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
                        检测到伪锚点表述（{inlinePseudoWarnings.join('、')}），下发时后端将自动拦截并改写为最小真实动作。
                      </div>
                    )}

                    <div className="rounded-[6px] border border-[#FECACA] bg-[#FFF1F2]/35 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-bold text-[#9F1239]">
                          给博主看的最终任务
                        </span>
                        <span className="text-[11.5px] text-[#9F1239] font-num font-semibold">
                          +{draftRewardTokens} 积分 · {draftRequireImage ? `需实拍图 ≥ ${draftMinImages} 张` : '不强制传图'} · {draftRequireTextOrVoice ? '需原声或文字' : '选填文字'}
                        </span>
                      </div>

                      {!isEditingPlan ? (
                        <div className="space-y-1.5">
                          <div className="text-[13.5px] font-bold text-[#0F172A]">
                            {draftTaskTitle}
                          </div>
                          <div className="text-[12.5px] text-[#334155] whitespace-pre-line leading-relaxed">
                            {draftTaskInstruction}
                          </div>
                          {(draftExampleText || draftExampleImageUrls.length > 0) && (
                            <div className="pt-1.5 space-y-1">
                              <div className="text-[11px] font-semibold text-[#64748B]">
                                附加参考示例
                              </div>
                              {draftExampleText && (
                                <div className="text-[12px] text-[#475569]">{draftExampleText}</div>
                              )}
                              {draftExampleImageUrls.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {draftExampleImageUrls.map((url, i) => (
                                    <button
                                      key={url}
                                      type="button"
                                      onClick={() => onZoomImage?.(draftExampleImageUrls, i)}
                                      className="w-16 h-16 rounded border border-[#E2E8F0] overflow-hidden cursor-pointer"
                                    >
                                      <img src={url} alt={`示例图 ${i + 1}`} className="w-full h-full object-cover" />
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div>
                            <label className="block text-[11.5px] text-[#475569] mb-1">
                              任务标题（直白具体，博主可见）
                            </label>
                            <input
                              value={draftTaskTitle}
                              onChange={(e) => setDraftTaskTitle(e.target.value)}
                              className="ts-input w-full px-3 py-1.5 text-[12.5px] bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11.5px] text-[#475569] mb-1">
                              任务执行指引（博主可见）
                            </label>
                            <textarea
                              rows={3}
                              value={draftTaskInstruction}
                              onChange={(e) => setDraftTaskInstruction(e.target.value)}
                              className="ts-input w-full px-3 py-1.5 text-[12.5px] bg-white"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#334155]">
                            <label className="inline-flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={draftRequireImage}
                                onChange={(e) => setDraftRequireImage(e.target.checked)}
                              />
                              需实拍图
                            </label>
                            {draftRequireImage && (
                              <label className="inline-flex items-center gap-1 font-num">
                                至少
                                <input
                                  type="number"
                                  min={1}
                                  max={3}
                                  value={draftMinImages}
                                  onChange={(e) =>
                                    setDraftMinImages(
                                      Math.max(1, Math.min(3, Number(e.target.value) || 1))
                                    )
                                  }
                                  className="ts-input w-12 px-1.5 py-0.5 text-[11.5px] bg-white text-center"
                                />
                                张
                              </label>
                            )}
                            <label className="inline-flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={draftRequireTextOrVoice}
                                onChange={(e) => setDraftRequireTextOrVoice(e.target.checked)}
                              />
                              需原声或文字
                            </label>
                            <label className="inline-flex items-center gap-1 font-num">
                              奖励积分
                              <input
                                type="number"
                                min={10}
                                max={500}
                                value={draftRewardTokens}
                                onChange={(e) =>
                                  setDraftRewardTokens(
                                    Math.max(10, Math.min(500, Number(e.target.value) || 35))
                                  )
                                }
                                className="ts-input w-16 px-1.5 py-0.5 text-[11.5px] bg-white text-center"
                              />
                            </label>
                          </div>
                          <div className="space-y-1.5 pt-1">
                            <div className="text-[11.5px] text-[#475569]">
                              可选：上传参考示例（帮助博主一眼看懂怎么拍）
                            </div>
                            <input
                              value={draftExampleText}
                              onChange={(e) => setDraftExampleText(e.target.value)}
                              placeholder="可选示例文字说明..."
                              className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              {draftExampleImageUrls.map((url, idx) => (
                                <div key={url} className="relative w-14 h-14 rounded overflow-hidden border border-[#E2E8F0]">
                                  <img src={url} alt={`示例 ${idx + 1}`} className="w-full h-full object-cover" />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDraftExampleImageUrls((prev) =>
                                        prev.filter((_, i) => i !== idx)
                                      )
                                    }
                                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/65 text-white flex items-center justify-center cursor-pointer"
                                    aria-label="删除示例图"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              ))}
                              {draftExampleImageUrls.length < 3 && (
                                <label className="w-14 h-14 rounded border border-dashed border-[#CBD5E1] bg-white flex flex-col items-center justify-center text-[10px] text-[#64748B] cursor-pointer hover:border-[#E11D48]">
                                  <ImagePlus className="w-4 h-4 mb-0.5" />
                                  {uploadingExampleImg ? '上传中' : '加示例图'}
                                  <input
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    className="hidden"
                                    onChange={handleUploadExampleImages}
                                    disabled={uploadingExampleImg}
                                  />
                                </label>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Single Primary CTA */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0]">
                    <div className="text-[11.5px] text-[#64748B] inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#059669]" />
                      下发后同步在博主小程序「今日任务」展示，提交后全量人工审核。
                    </div>
                    <button
                      type="button"
                      disabled={submittingPlan}
                      onClick={handleConfirmDispatch}
                      className="ts-btn-accent px-5 py-2.5 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                      {submittingPlan
                        ? '正在下发...'
                        : '确认下发任务（1 选题 → 1 任务 → 1 篇笔记）'}
                    </button>
                  </div>
                </div>
              </div>
            )}
        </div>

        {/* Right Sidebar: Creator Schedule Queue + Hard Boundary Guard */}
        <div className="lg:col-span-4 space-y-3">
          <div className="ts-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
              <h3 className="text-[14px] font-bold text-[#0F172A]">
                {creatorMap[activeCreatorId]?.name || '博主'} ·{' '}
                {dispatchDateMode === 'tomorrow' ? '次日' : '今日'}全部排期（共{' '}
                {dispatchCreatorQueue.length} 题）
              </h3>
              <span className="text-[11px] text-[#64748B] font-num">{dispatchDateStr}</span>
            </div>
            {dispatchCreatorQueue.some((t) => t.status === 'pending' && !t.consumedByPostId) && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-[6px] px-2.5 py-1.5 text-[11.5px]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#334155]">
                  <input
                    type="checkbox"
                    checked={
                      dispatchCreatorQueue.filter((t) => t.status === 'pending' && !t.consumedByPostId).length > 0 &&
                      dispatchCreatorQueue
                        .filter((t) => t.status === 'pending' && !t.consumedByPostId)
                        .every((t) => selectedDeleteIds.includes(t.id))
                    }
                    onChange={(e) => {
                      const deletableIds = dispatchCreatorQueue
                        .filter((t) => t.status === 'pending' && !t.consumedByPostId)
                        .map((t) => t.id);
                      setSelectedDeleteIds(e.target.checked ? deletableIds : []);
                    }}
                  />
                  全选待做任务
                </label>
                {selectedDeleteIds.length > 0 && (
                  confirmBatchDeleteOpen ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={batchDeleting}
                        onClick={handleBatchDeletePendingTasks}
                        className="px-2 py-0.5 rounded bg-[#E11D48] text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {batchDeleting ? '删除中...' : `确认删除 ${selectedDeleteIds.length} 题`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmBatchDeleteOpen(false)}
                        className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#475569] cursor-pointer"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmBatchDeleteOpen(true)}
                      className="px-2 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3] font-semibold cursor-pointer"
                    >
                      批量删除已选 ({selectedDeleteIds.length})
                    </button>
                  )
                )}
              </div>
            )}

            {dispatchCreatorQueue.length === 0 ? (
              <div className="ts-surface p-6 text-center text-[12.5px] text-[#64748B]">
                {dispatchDateMode === 'tomorrow'
                  ? '次日暂无已排期任务，请在左侧确认编排方案后下发。'
                  : '今日暂无已排期任务，请在左侧确认编排方案后下发。'}
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[680px] overflow-y-auto thin-scroll pr-1">
                {dispatchCreatorQueue.map((mt) => {
                  const linkedPosts = findLinkedPostsForTask(mt, xhsPosts);
                  const isHighlighted = focusedTaskSignal?.taskId === mt.id;
                  return (
                    <div
                      key={mt.id}
                      className={`ts-surface p-3.5 space-y-2 ${
                        isHighlighted ? 'ring-2 ring-[#E11D48]' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {mt.status === 'pending' && !mt.consumedByPostId && (
                            <input
                              type="checkbox"
                              aria-label={`选择任务 ${mt.title}`}
                              checked={selectedDeleteIds.includes(mt.id)}
                              onChange={(e) =>
                                setSelectedDeleteIds((prev) =>
                                  e.target.checked
                                    ? [...new Set([...prev, mt.id])]
                                    : prev.filter((id) => id !== mt.id)
                                )
                              }
                              className="mt-1 shrink-0"
                            />
                          )}
                          <span className="text-[13px] font-semibold text-[#0F172A]">
                            第 {mt.seqNo} 题 · {mt.title}
                          </span>
                        </div>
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

                      <div className="flex flex-wrap gap-1.5">
                        {mt.orchestration?.complexity === 'orchestrated' && (
                          <span className="text-[10.5px] px-2 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] font-medium">
                            分步 · {mt.orchestration.orchestratedSteps?.length || 2} 步
                          </span>
                        )}
                        {mt.orchestration && !mt.orchestration.usedLlm && (
                          <span className="text-[10.5px] px-2 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] font-medium">
                            规则兜底
                          </span>
                        )}
                        {mt.briefLayers?.topic && (
                          <span className="text-[11px] px-2 py-0.5 rounded bg-white text-[#334155] border border-[#E2E8F0]">
                            选题：{mt.briefLayers.topic.slice(0, 12)}
                            {mt.briefLayers.topic.length > 12 ? '…' : ''}
                          </span>
                        )}
                      </div>

                      <div className="text-[12px] text-[#475569]">
                        +{mt.rewardTokens} 积分 · 默认全量人工把关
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
                              关联笔记：《{lp.title.slice(0, 14)}
                              {lp.title.length > 14 ? '…' : ''}》 →
                            </button>
                          ))}
                        </div>
                      )}

                      {mt.status === 'pending' && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={() => openEditPendingTaskModal(mt)}
                            className="ts-btn-secondary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            修改任务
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
                            className="ts-btn-secondary px-2.5 py-1 text-[11px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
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

          {activeCreator && (
            <div className="ts-card p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-bold text-[#0F172A]">博主拍摄底线硬卡控</h3>
                <span className="font-num text-[11px] text-[#64748B]">
                  {activeBoundaries ? '入驻档案锁定' : '安全默认底线'}
                </span>
              </div>
              {(() => {
                const eff = activeBoundaries || {
                  canShowFace: false,
                  canRecordVoice: true,
                  canShootWorkplace: true,
                };
                return (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2.5 py-1 rounded-[4px] text-[12px] font-semibold ${
                          eff.canShowFace
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#FFF1F2] text-[#BE123C]'
                        }`}
                      >
                        {eff.canShowFace ? '可真人露脸' : '不露脸'}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-[4px] text-[12px] font-semibold ${
                          eff.canRecordVoice
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#FFF1F2] text-[#BE123C]'
                        }`}
                      >
                        {eff.canRecordVoice ? '可录语音' : '仅打字不出声'}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-[4px] text-[12px] font-semibold ${
                          eff.canShootWorkplace
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#FFFBEB] text-[#92400E]'
                        }`}
                      >
                        {eff.canShootWorkplace ? '可拍门店/现场' : '仅拍居家桌面'}
                      </span>
                    </div>
                    <p className="text-[12px] text-[#475569] leading-relaxed">
                      {activeBoundaries
                        ? '自动编排任务时已强制注入上述底线，避免安排博主无法配合的出镜或录音要求。'
                        : '该博主尚未单独填写拍摄底线，当前按默认保守策略（不露脸、可录语音、可拍门店/现场）编排。'}
                    </p>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {/* Inline Modal for Editing Existing Pending Tasks */}
      {editingTask && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setEditingTask(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSavePendingTaskEdit}
            className="bg-white rounded-[10px] border border-[#E2E8F0] shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between pb-2.5 border-b border-[#E2E8F0]">
              <h3 className="text-[15px] font-bold text-[#0F172A]">
                修改待做任务（第 {editingTask.seqNo} 题）
              </h3>
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                aria-label="关闭弹窗"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[12px] text-[#475569] mb-1">任务标题</label>
                <input
                  value={editTaskTitle}
                  onChange={(e) => setEditTaskTitle(e.target.value)}
                  className="ts-input w-full px-3 py-2 text-[13px]"
                />
              </div>

              {editTaskCriteria.length > 0 && (
                <div className="space-y-2">
                  <label className="text-[12px] font-medium text-[#0F172A]">任务达标标准（仅后台与 AI 预审可见）</label>
                  {editTaskCriteria.map((c, idx) => (
                    <div
                      key={c.id || idx}
                      className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 space-y-1.5"
                    >
                      <input
                        value={c.title}
                        onChange={(e) =>
                          setEditTaskCriteria((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, title: e.target.value } : item
                            )
                          )
                        }
                        placeholder={`标准 ${idx + 1} 标题`}
                        className="ts-input w-full px-2.5 py-1 text-[12px] bg-white"
                      />
                      <textarea
                        rows={2}
                        value={c.requirement}
                        onChange={(e) =>
                          setEditTaskCriteria((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, requirement: e.target.value } : item
                            )
                          )
                        }
                        placeholder="具体达标要求"
                        className="ts-input w-full px-2.5 py-1 text-[12px] bg-white"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-[12px] text-[#475569] mb-1">任务执行指引</label>
                <textarea
                  rows={4}
                  value={editTaskInstruction}
                  onChange={(e) => setEditTaskInstruction(e.target.value)}
                  className="ts-input w-full px-3 py-2 text-[12.5px]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#334155]">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={editTaskReqImg}
                    onChange={(e) => setEditTaskReqImg(e.target.checked)}
                  />
                  需实拍图
                </label>
                {editTaskReqImg && (
                  <label className="inline-flex items-center gap-1 font-num">
                    至少
                    <input
                      type="number"
                      min={1}
                      max={3}
                      value={editTaskMinImg}
                      onChange={(e) =>
                        setEditTaskMinImg(Math.max(1, Math.min(3, Number(e.target.value) || 1)))
                      }
                      className="ts-input w-12 px-1.5 py-0.5 text-[11.5px] text-center"
                    />
                    张
                  </label>
                )}
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={editTaskReqVoice}
                    onChange={(e) => setEditTaskReqVoice(e.target.checked)}
                  />
                  需原声或文字
                </label>
                <label className="inline-flex items-center gap-1 font-num">
                  积分
                  <input
                    type="number"
                    min={10}
                    max={500}
                    value={editTaskReward}
                    onChange={(e) =>
                      setEditTaskReward(Math.max(10, Math.min(500, Number(e.target.value) || 35)))
                    }
                    className="ts-input w-16 px-1.5 py-0.5 text-[11.5px] text-center"
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                className="ts-btn-secondary px-3.5 py-1.5 text-[12.5px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={savingTaskEdit}
                className="ts-btn-accent px-4 py-1.5 text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingTaskEdit ? '保存中...' : '保存修改'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
