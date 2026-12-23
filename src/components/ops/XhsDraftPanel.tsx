import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  Film,
  ImagePlus,
  Link2,
  Loader2,
  Package,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlink,
  Wand2,
} from 'lucide-react';
import {
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  ForbiddenWordReplacementHit,
  ForbiddenWordRule,
  MicroTask,
  Organization,
  ReferenceNoteSummary,
  SkuAsset,
  VideoScriptData,
} from '../../types';
import { api } from '../../api';
import { XhsOneToOnePreview } from '../XhsOneToOnePreview';
import { ForbiddenWordsManager } from './ForbiddenWordsManager';
import { SkuAssetsManager } from './SkuAssetsManager';
import {
  detectXhsForbiddenWordDetails,
  detectXhsForbiddenWords,
  fileToBase64,
} from './utils';
import {
  findBestPostForCreator,
  getPostLinkedTaskIds,
  resolveLinkedTasksForPost,
} from './xhsPostHelpers';

interface SelectedPostSignal {
  post: DailyXhsPost | null;
  creatorId?: string;
  standalone?: boolean;
  nonce: number;
}

interface XhsDraftPanelProps {
  organizations?: Organization[];
  humanCreators: CreatorProfile[];
  creatorMap: Record<string, CreatorProfile>;
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  contentTopics?: ContentTopic[];
  todayStr: string;
  activeXhsCreatorId: string;
  onActiveXhsCreatorIdChange: (creatorId: string) => void;
  selectedPostSignal?: SelectedPostSignal | null;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onMicroTasksChange?: (tasks: MicroTask[]) => void;
  onContentTopicsChange?: (topics: ContentTopic[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onOpenTaskInCenter?: (task: MicroTask) => void;
  forbiddenWordRules?: ForbiddenWordRule[];
  onForbiddenWordRulesChange?: (rules: ForbiddenWordRule[]) => void;
  skuAssets?: SkuAsset[];
  onSkuAssetsChange?: (items: SkuAsset[]) => void;
  canManageForbiddenWords?: boolean;
  onZoomImage: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

const TASK_STATUS_ORDER: Record<MicroTask['status'], number> = {
  approved: 0,
  reviewing: 1,
  rejected: 2,
  pending: 3,
  skipped: 4,
};

function taskStatusLabel(status: MicroTask['status']): string {
  if (status === 'approved') return '已过审';
  if (status === 'reviewing') return '待审核';
  if (status === 'rejected') return '已打回';
  if (status === 'skipped') return '已跳过';
  return '待完成';
}

function taskStatusBadgeClass(status: MicroTask['status']): string {
  if (status === 'approved') return 'bg-[#ECFDF5] text-[#065F46]';
  if (status === 'reviewing') return 'bg-[#FFFBEB] text-[#92400E]';
  if (status === 'rejected') return 'bg-[#FFF1F2] text-[#BE123C]';
  return 'bg-[#F3F5F8] text-[#475569]';
}

function postShortStatus(post: DailyXhsPost): string {
  if (post.publishStatus === 'monitored_published') return '已核销';
  if (post.publishStatus === 'claimed') return '已领取';
  if (post.publishStatus === 'ready') return '已下发';
  if (post.publishStatus === 'client_approved') return '客户已过稿';
  if (post.publishStatus === 'client_reviewing') return '待客户审稿';
  if (post.publishStatus === 'planned') return '已立项待素材';
  if (post.opsReview?.decision === 'needs_revision') return '需修改';
  return '待确认';
}

const DEFAULT_VIDEO_SCRIPT: VideoScriptData = {
  hook3s: '',
  segments: [
    { durationSec: 12, spokenText: '', visualTip: '自然光近景口播，手拿实物入镜' },
    { durationSec: 15, spokenText: '', visualTip: '切换质地/使用前后细节特写' },
  ],
  endingCta: '',
};

export const XhsDraftPanel: React.FC<XhsDraftPanelProps> = ({
  organizations = [],
  humanCreators,
  creatorMap,
  microTasks,
  xhsPosts,
  contentTopics = [],
  todayStr,
  activeXhsCreatorId,
  onActiveXhsCreatorIdChange,
  selectedPostSignal,
  onXhsPostsChange,
  onMicroTasksChange,
  onContentTopicsChange,
  onCreatorsChange,
  onOpenTaskInCenter,
  forbiddenWordRules = [],
  onForbiddenWordRulesChange,
  skuAssets = [],
  onSkuAssetsChange,
  canManageForbiddenWords = false,
  onZoomImage,
  onNotify,
}) => {
  const [editingPostId, setEditingPostId] = useState<string>('');
  const [isStandaloneDraft, setIsStandaloneDraft] = useState(false);
  const [selectedSourceTaskId, setSelectedSourceTaskId] = useState<string>('');
  const [savingLinkage, setSavingLinkage] = useState(false);
  const [xhsNotice, setXhsNotice] = useState('今天为你准备好的小红书笔记');
  const [xhsTitle, setXhsTitle] = useState('');
  const [xhsCoverHeadline, setXhsCoverHeadline] = useState('');
  const [xhsBody, setXhsBody] = useState('');
  const [xhsTagsText, setXhsTagsText] = useState('#真实实测 #日常记录');
  const [contentFormat, setContentFormat] = useState<'image_post' | 'video_script'>('image_post');
  const [videoScript, setVideoScript] = useState<VideoScriptData>(DEFAULT_VIDEO_SCRIPT);
  const [orderedImageUrls, setOrderedImageUrls] = useState<string[]>([]);
  const [rerenderCover, setRerenderCover] = useState(false);
  const [coverTemplateId, setCoverTemplateId] = useState('apple_notes_rich');
  const [uploadingSlide, setUploadingSlide] = useState(false);
  const [generatingXhs, setGeneratingXhs] = useState(false);
  const [savingXhs, setSavingXhs] = useState(false);
  const [rewriteSection, setRewriteSection] = useState<'body' | 'title' | 'video_script' | 'all'>('body');
  const [rewriteInstruction, setRewriteInstruction] = useState('');
  const [rewritingAi, setRewritingAi] = useState(false);
  const [selectedSlideForTune, setSelectedSlideForTune] = useState<number | null>(null);
  const [slideTuneInstruction, setSlideTuneInstruction] = useState('');
  const [revisingSlide, setRevisingSlide] = useState(false);
  const [showRevisionHistory, setShowRevisionHistory] = useState(false);
  const [showResearchMaterial, setShowResearchMaterial] = useState(false);
  const [clientActionBusy, setClientActionBusy] = useState(false);
  const [clientRevisionNote, setClientRevisionNote] = useState('');
  const [xhsStatusFilter, setXhsStatusFilter] = useState<
    | 'today_pending'
    | 'today_all'
    | 'all'
    | 'planned'
    | 'pending_confirm'
    | 'client_reviewing'
    | 'client_approved'
    | 'needs_revision'
    | 'ready'
    | 'claimed'
    | 'monitored_published'
  >(() => {
    if (xhsPosts.some((p) => p.dateStr === todayStr && p.publishStatus === 'pending_confirm')) {
      return 'today_pending';
    }
    if (xhsPosts.some((p) => p.publishStatus === 'pending_confirm')) {
      return 'pending_confirm';
    }
    return 'all';
  });
  const [filterByActiveCreator, setFilterByActiveCreator] = useState(false);
  const [verifyNotes, setVerifyNotes] = useState<Record<string, string>>({});
  const [previewSlideIndex, setPreviewSlideIndex] = useState(0);
  const [duplicateDialog, setDuplicateDialog] = useState<{
    targetStatus: 'pending_confirm' | 'ready';
    existingTitle: string;
  } | null>(null);
  const [previewingCandidateId, setPreviewingCandidateId] = useState('');
  const [selectingCandidateId, setSelectingCandidateId] = useState<string | null>(null);

  // v4.0 Forbidden words safe replace & dictionary modal
  const [replacingForbidden, setReplacingForbidden] = useState(false);
  const [showForbiddenDictModal, setShowForbiddenDictModal] = useState(false);
  const [latestManualReplacements, setLatestManualReplacements] = useState<
    ForbiddenWordReplacementHit[] | null
  >(null);
  const [dismissedComplianceBanner, setDismissedComplianceBanner] = useState(false);

  // v4.0 Single reference note style imitation state
  const [showRefImitatePanel, setShowRefImitatePanel] = useState(false);
  const [refNoteUrl, setRefNoteUrl] = useState('');
  const [refNoteParsing, setRefNoteParsing] = useState(false);
  const [refNoteGenerating, setRefNoteGenerating] = useState<
    'idle' | 'append_candidate' | 'standalone'
  >('idle');
  const [refNoteNeedManual, setRefNoteNeedManual] = useState(false);
  const [refNoteError, setRefNoteError] = useState('');
  const [refNoteFromCache, setRefNoteFromCache] = useState(false);
  const [refManualTitle, setRefManualTitle] = useState('');
  const [refManualBody, setRefManualBody] = useState('');
  const [refManualType, setRefManualType] = useState<'normal' | 'video'>('normal');
  const [parsedRefNote, setParsedRefNote] = useState<
    (ReferenceNoteSummary & { fullDesc?: string }) | null
  >(null);
  const [refExtraNotes, setRefExtraNotes] = useState('');
  const [refStandaloneFormat, setRefStandaloneFormat] = useState<'image_post' | 'video_script'>(
    'image_post'
  );
  const [expandedCandidateBreakdownIds, setExpandedCandidateBreakdownIds] = useState<
    Record<string, boolean>
  >({});
  const [expandedHarnessIds, setExpandedHarnessIds] = useState<Record<string, boolean>>({});
  const [showSkuModal, setShowSkuModal] = useState(false);
  const [justReleasedInfo, setJustReleasedInfo] = useState<{
    postId: string;
    title: string;
    creatorName: string;
    wecomNote?: string;
    allDone: boolean;
    releasedAt?: string;
  } | null>(null);
  const lastAppliedSignalNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!duplicateDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDuplicateDialog(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [duplicateDialog]);

  const resetToStandaloneEditor = (targetCid?: string) => {
    if (targetCid) onActiveXhsCreatorIdChange(targetCid);
    setIsStandaloneDraft(true);
    setEditingPostId('');
    setSelectedSourceTaskId('');
    setXhsNotice('今天为你准备好的小红书笔记');
    setXhsTitle('');
    setXhsCoverHeadline('');
    setXhsBody('');
    setXhsTagsText('#真实实测 #日常记录');
    setContentFormat('image_post');
    setVideoScript(DEFAULT_VIDEO_SCRIPT);
    setOrderedImageUrls([]);
    setPreviewSlideIndex(0);
    setRerenderCover(false);
    setClientRevisionNote('');
    setPreviewingCandidateId('');
    setLatestManualReplacements(null);
  };

  const loadPostIntoEditor = (post: DailyXhsPost) => {
    setIsStandaloneDraft(false);
    setEditingPostId(post.id);
    onActiveXhsCreatorIdChange(post.creatorId);
    const linkedIds = getPostLinkedTaskIds(post, microTasks);
    setSelectedSourceTaskId(linkedIds[0] || '');
    setXhsNotice(post.headlineNotice || '今天为你准备好的小红书笔记');
    setXhsTitle(post.title || '');
    setXhsCoverHeadline(post.coverHeadline || '');
    setXhsBody(post.body || post.writingGuide || '');
    setXhsTagsText((post.tags || []).join(' '));
    setContentFormat(post.contentFormat === 'video_script' ? 'video_script' : 'image_post');
    setVideoScript(
      post.videoScript
        ? {
            hook3s: post.videoScript.hook3s || '',
            segments:
              Array.isArray(post.videoScript.segments) && post.videoScript.segments.length > 0
                ? post.videoScript.segments.map((s) => ({
                    durationSec: Number(s.durationSec || 12),
                    spokenText: s.spokenText || '',
                    visualTip: s.visualTip || '',
                  }))
                : DEFAULT_VIDEO_SCRIPT.segments,
            endingCta: post.videoScript.endingCta || '',
          }
        : DEFAULT_VIDEO_SCRIPT
    );
    setOrderedImageUrls(Array.isArray(post.imageUrls) ? [...post.imageUrls] : []);
    setPreviewSlideIndex(0);
    setRerenderCover(false);
    setClientRevisionNote(post.clientReview?.note || '');
    setPreviewingCandidateId(post.selectedCandidateId || post.styleCandidates?.[0]?.id || '');
    setLatestManualReplacements(null);
  };

  const handleSelectCreator = (nextCid: string) => {
    onActiveXhsCreatorIdChange(nextCid);
    const found = findBestPostForCreator(xhsPosts, nextCid, todayStr);
    if (found) {
      loadPostIntoEditor(found);
    } else {
      resetToStandaloneEditor(nextCid);
    }
  };

  useEffect(() => {
    if (!selectedPostSignal) return;
    if (lastAppliedSignalNonceRef.current === selectedPostSignal.nonce) return;
    lastAppliedSignalNonceRef.current = selectedPostSignal.nonce;
    if (selectedPostSignal.standalone) {
      resetToStandaloneEditor(selectedPostSignal.creatorId || activeXhsCreatorId);
    } else if (selectedPostSignal.post) {
      loadPostIntoEditor(selectedPostSignal.post);
    } else if (selectedPostSignal.creatorId) {
      handleSelectCreator(selectedPostSignal.creatorId);
    }
  }, [selectedPostSignal]);

  // Unified auto-load using exact same deterministic selector as switching creator
  useEffect(() => {
    if (isStandaloneDraft || editingPostId || xhsTitle.trim()) return;
    const targetCid = activeXhsCreatorId || humanCreators[0]?.id || '';
    if (!targetCid) return;
    const found =
      findBestPostForCreator(xhsPosts, targetCid, todayStr) ||
      (!activeXhsCreatorId ? xhsPosts[0] : null);
    if (found) {
      loadPostIntoEditor(found);
    }
  }, [isStandaloneDraft, editingPostId, xhsTitle, activeXhsCreatorId, humanCreators, xhsPosts, todayStr]);

  const pendingConfirmCount = xhsPosts.filter((p) => p.publishStatus === 'pending_confirm').length;
  const plannedCount = xhsPosts.filter((p) => p.publishStatus === 'planned').length;
  const clientReviewingCount = xhsPosts.filter((p) => p.publishStatus === 'client_reviewing').length;
  const clientApprovedCount = xhsPosts.filter((p) => p.publishStatus === 'client_approved').length;
  const needsRevisionCount = xhsPosts.filter(
    (p) => p.publishStatus === 'pending_confirm' && p.opsReview?.decision === 'needs_revision'
  ).length;
  const todayPendingConfirmCount = xhsPosts.filter(
    (p) => p.dateStr === todayStr && p.publishStatus === 'pending_confirm'
  ).length;
  const todayAllPostsCount = xhsPosts.filter((p) => p.dateStr === todayStr).length;

  const xhsTitleCharCount = useMemo(() => [...xhsTitle.trim()].length, [xhsTitle]);
  const isXhsTitleTooLong = xhsTitleCharCount > 20;

  const editingPost = useMemo(
    () => (editingPostId ? xhsPosts.find((p) => p.id === editingPostId) || null : null),
    [editingPostId, xhsPosts]
  );

  // Auto-poll while DeepSeek V4 Pro is generating style candidates in background
  useEffect(() => {
    if (!editingPost || editingPost.candidateGenerationStatus !== 'generating') return;
    let alive = true;
    let attempts = 0;
    const timer = window.setInterval(async () => {
      attempts += 1;
      if (!alive || attempts > 24) {
        window.clearInterval(timer);
        return;
      }
      try {
        const res = await api.adminGetXhsPost(editingPost.id);
        if (!alive || !res?.post) return;
        const nextPost = res.post;
        if (nextPost.candidateGenerationStatus !== 'generating') {
          window.clearInterval(timer);
          onXhsPostsChange(xhsPosts.map((p) => (p.id === nextPost.id ? nextPost : p)));
          const chosen =
            nextPost.styleCandidates?.find((c) => c.id === nextPost.selectedCandidateId) ||
            nextPost.styleCandidates?.[0];
          if (chosen) {
            setPreviewingCandidateId(chosen.id);
            setXhsTitle(chosen.title || '');
            setXhsCoverHeadline(chosen.coverHeadline || '');
            setXhsBody(chosen.body || '');
            setXhsTagsText((chosen.tags || []).join(' '));
            if (chosen.videoScript) setVideoScript(chosen.videoScript);
          }
        }
      } catch {
        // ignore transient poll error
      }
    }, 2500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [editingPost?.id, editingPost?.candidateGenerationStatus, onXhsPostsChange, xhsPosts]);

  const handlePreviewStyleCandidate = (candId: string) => {
    if (!editingPost) return;
    const chosen = (editingPost.styleCandidates || []).find((c) => c.id === candId);
    if (!chosen) return;
    setPreviewingCandidateId(chosen.id);
    setXhsTitle(chosen.title || '');
    setXhsCoverHeadline(chosen.coverHeadline || '');
    setXhsBody(chosen.body || '');
    setXhsTagsText((chosen.tags || []).join(' '));
    if (Array.isArray(chosen.imageUrls) && chosen.imageUrls.length > 0) {
      setOrderedImageUrls([...chosen.imageUrls]);
    }
    if (chosen.videoScript) setVideoScript(chosen.videoScript);
    setPreviewSlideIndex(0);
    setLatestManualReplacements(null);
    setDismissedComplianceBanner(false);
  };

  const handleSelectStyleCandidate = async (candId: string) => {
    if (!editingPost) return;
    setSelectingCandidateId(candId);
    try {
      const res = await api.adminSelectPostStyleCandidate(editingPost.id, candId);
      onXhsPostsChange(res.xhsPosts);
      const chosen = (res.post.styleCandidates || []).find((c) => c.id === candId);
      if (chosen) {
        setPreviewingCandidateId(chosen.id);
        setXhsTitle(chosen.title || '');
        setXhsCoverHeadline(chosen.coverHeadline || '');
        setXhsBody(chosen.body || '');
        setXhsTagsText((chosen.tags || []).join(' '));
        if (Array.isArray(chosen.imageUrls) && chosen.imageUrls.length > 0) {
          setOrderedImageUrls([...chosen.imageUrls]);
        }
        if (chosen.videoScript) setVideoScript(chosen.videoScript);
        setPreviewSlideIndex(0);
        setLatestManualReplacements(null);
        onNotify(`已选用「${chosen.styleLabel}」作为当前笔记定稿`);
      }
    } catch (err: any) {
      onNotify(err?.message || '选用候选失败');
    } finally {
      setSelectingCandidateId(null);
    }
  };


  const creatorPosts = useMemo(() => {
    if (!activeXhsCreatorId) return [];
    return [...xhsPosts]
      .filter((p) => p.creatorId === activeXhsCreatorId)
      .sort((a, b) => {
        const dc = String(b.dateStr || '').localeCompare(String(a.dateStr || ''));
        if (dc !== 0) return dc;
        return String(b.updatedAt || b.aiGeneratedAt || '').localeCompare(
          String(a.updatedAt || a.aiGeneratedAt || '')
        );
      });
  }, [xhsPosts, activeXhsCreatorId]);

  const creatorTasksForLink = useMemo(() => {
    if (!activeXhsCreatorId) return [];
    return [...microTasks]
      .filter((t) => t.creatorId === activeXhsCreatorId)
      .sort((a, b) => {
        const sDiff = TASK_STATUS_ORDER[a.status] - TASK_STATUS_ORDER[b.status];
        if (sDiff !== 0) return sDiff;
        const dc = String(b.dateStr || '').localeCompare(String(a.dateStr || ''));
        if (dc !== 0) return dc;
        return Number(a.seqNo || 0) - Number(b.seqNo || 0);
      });
  }, [microTasks, activeXhsCreatorId]);

  const { tasks: resolvedLinkedTasks, missingTaskIds } = useMemo(() => {
    if (editingPost) {
      return resolveLinkedTasksForPost(editingPost, microTasks);
    }
    if (selectedSourceTaskId) {
      const found = microTasks.find((t) => t.id === selectedSourceTaskId);
      return found
        ? { tasks: [found], missingTaskIds: [] }
        : { tasks: [], missingTaskIds: [selectedSourceTaskId] };
    }
    return { tasks: [], missingTaskIds: [] };
  }, [editingPost, selectedSourceTaskId, microTasks]);

  const primaryLinkedTask = resolvedLinkedTasks[0] || null;

  const selectedCreatorOrg = useMemo(() => {
    const creator = creatorMap[activeXhsCreatorId];
    if (!creator?.orgId) return null;
    return organizations.find((o) => o.id === creator.orgId) || null;
  }, [creatorMap, activeXhsCreatorId, organizations]);

  const adExemptWords = useMemo(() => {
    const brief = editingPost?.adBriefSnapshot;
    if (!brief) return [];
    return [
      ...(brief.mustIncludeKeywords || []).map((k) => String(k || '').replace(/^#/, '').trim()),
      String(brief.brandName || '').trim(),
      String(brief.productName || '').trim(),
    ].filter(Boolean);
  }, [editingPost?.adBriefSnapshot]);

  const detectedXhsRiskDetails = useMemo(() => {
    const scriptText =
      contentFormat === 'video_script'
        ? `${videoScript.hook3s} ${(videoScript.segments || []).map((s) => s.spokenText).join(' ')} ${videoScript.endingCta}`
        : '';
    const combined = `${xhsTitle}\n${xhsBody}\n${scriptText}`;
    if (!combined.trim()) return [];
    return detectXhsForbiddenWordDetails(combined, {
      rules: forbiddenWordRules,
      extraWords: selectedCreatorOrg?.forbiddenWords || [],
      exemptWords: adExemptWords,
    });
  }, [xhsTitle, xhsBody, contentFormat, videoScript, selectedCreatorOrg, forbiddenWordRules, adExemptWords]);

  const detectedXhsRiskWords = useMemo(
    () => detectedXhsRiskDetails.map((d) => d.word),
    [detectedXhsRiskDetails]
  );

  const activeComplianceReplacements = useMemo(() => {
    if (dismissedComplianceBanner) return [];
    if (latestManualReplacements && latestManualReplacements.length > 0) {
      return latestManualReplacements;
    }
    const previewCand = (editingPost?.styleCandidates || []).find(
      (c) => c.id === previewingCandidateId
    );
    if (previewCand?.complianceReplacements && previewCand.complianceReplacements.length > 0) {
      return previewCand.complianceReplacements;
    }
    return editingPost?.complianceReplacements || [];
  }, [dismissedComplianceBanner, latestManualReplacements, editingPost, previewingCandidateId]);

  const linkedTopic = useMemo(() => {
    if (!editingPost?.topicId) return null;
    return contentTopics.find((t) => t.id === editingPost.topicId) || null;
  }, [editingPost?.topicId, contentTopics]);

  const liveAdCompliance = useMemo(() => {
    const brief = editingPost?.adBriefSnapshot;
    if (!editingPost?.isAd && !brief) return null;
    const scriptText =
      contentFormat === 'video_script'
        ? `${videoScript.hook3s} ${(videoScript.segments || []).map((s) => `${s.spokenText} ${s.visualTip}`).join(' ')} ${videoScript.endingCta}`
        : '';
    const haystack = `${xhsTitle} ${xhsBody} ${xhsTagsText} ${scriptText}`.toLowerCase();
    const mustKeywords = brief?.mustIncludeKeywords || [];
    const sellingPoints = brief?.sellingPoints || [];
    const forbidden = [...new Set([...(brief?.forbiddenWords || []), ...(selectedCreatorOrg?.forbiddenWords || [])])].filter(Boolean);
    const exemptLower = new Set(adExemptWords.map((w) => String(w || '').toLowerCase()).filter(Boolean));
    const haystackNoTags = haystack.replace(/#[^\s#]+/g, ' ');
    const missingKeywords = mustKeywords.filter(
      (kw) => kw && !haystack.includes(String(kw).replace(/^#/, '').toLowerCase())
    );
    const missingSellingPoints = sellingPoints.filter((sp) => {
      const token = String(sp || '').trim();
      if (!token) return false;
      const probe = token.length > 4 ? token.slice(0, 4) : token;
      return !haystack.includes(probe.toLowerCase());
    });
    const hitForbiddenWords = forbidden.filter((w) => {
      const lw = String(w || '').toLowerCase();
      return lw && !exemptLower.has(lw) && haystackNoTags.includes(lw);
    });
    const platformRiskWords = detectXhsForbiddenWords(`${xhsTitle}\n${xhsBody}\n${scriptText}`, [], {
      rules: forbiddenWordRules,
      exemptWords: adExemptWords,
    }).filter((w) => !hitForbiddenWords.includes(w));
    const titleTooLong = xhsTitleCharCount > 20;
    return {
      missingKeywords,
      missingSellingPoints,
      hitForbiddenWords,
      platformRiskWords,
      titleTooLong,
      blocked: hitForbiddenWords.length > 0 || titleTooLong,
    };
  }, [
    editingPost?.isAd,
    editingPost?.adBriefSnapshot,
    xhsTitle,
    xhsBody,
    xhsTagsText,
    contentFormat,
    videoScript,
    selectedCreatorOrg,
    xhsTitleCharCount,
    forbiddenWordRules,
    adExemptWords,
  ]);

  const approvedAssetsForXhsCreator = useMemo(() => {
    const urls: string[] = [];
    for (const mt of microTasks) {
      if (mt.creatorId === activeXhsCreatorId && mt.status === 'approved') {
        for (const u of mt.submission?.imageUrls || []) {
          if (u && !urls.includes(u)) urls.push(u);
        }
      }
    }
    const postForCreator = editingPost || findBestPostForCreator(xhsPosts, activeXhsCreatorId, todayStr);
    for (const u of postForCreator?.candidateAssets || []) {
      if (u && !urls.includes(u)) urls.push(u);
    }
    return urls;
  }, [microTasks, xhsPosts, editingPost, activeXhsCreatorId, todayStr]);

  const filteredXhsPosts = useMemo(() => {
    let base = xhsPosts;
    if (xhsStatusFilter === 'today_pending') {
      base = xhsPosts.filter(
        (p) => p.dateStr === todayStr && p.publishStatus === 'pending_confirm'
      );
    } else if (xhsStatusFilter === 'today_all') {
      base = xhsPosts.filter((p) => p.dateStr === todayStr);
    } else if (xhsStatusFilter === 'needs_revision') {
      base = xhsPosts.filter(
        (p) => p.publishStatus === 'pending_confirm' && p.opsReview?.decision === 'needs_revision'
      );
    } else if (xhsStatusFilter !== 'all') {
      base = xhsPosts.filter((p) => p.publishStatus === xhsStatusFilter);
    }
    if (filterByActiveCreator && activeXhsCreatorId) {
      base = base.filter((p) => p.creatorId === activeXhsCreatorId);
    }
    return base;
  }, [xhsPosts, xhsStatusFilter, todayStr, filterByActiveCreator, activeXhsCreatorId]);

  const handleChangeSourceTask = async (nextTaskId: string) => {
    const prevTaskId = selectedSourceTaskId;
    setSelectedSourceTaskId(nextTaskId);
    if (!editingPost) {
      if (nextTaskId) {
        const picked = microTasks.find((t) => t.id === nextTaskId);
        onNotify(
          picked
            ? `新建笔记将关联：第 ${picked.seqNo} 题《${picked.title.slice(0, 16)}》`
            : '已选择关联任务'
        );
      } else {
        onNotify('已取消关联，保存后将为独立笔记');
      }
      return;
    }

    setSavingLinkage(true);
    try {
      const res = await api.adminUpdateXhsPost(editingPost.id, {
        sourceTaskIds: nextTaskId ? [nextTaskId] : [],
      });
      onXhsPostsChange(res.xhsPosts);
      if (res.microTasks && onMicroTasksChange) {
        onMicroTasksChange(res.microTasks);
      }
      const nextTask = nextTaskId ? microTasks.find((t) => t.id === nextTaskId) : null;
      onNotify(
        nextTask
          ? `已关联来源任务：第 ${nextTask.seqNo} 题（${taskStatusLabel(nextTask.status)}）`
          : '已解除任务关联，当前为独立笔记'
      );
    } catch (err: any) {
      setSelectedSourceTaskId(prevTaskId);
      onNotify(err?.message || '更新关联任务失败');
    } finally {
      setSavingLinkage(false);
    }
  };

  const handleResetPostToPendingQueue = async (post: DailyXhsPost) => {
    try {
      const res = await api.opsReviewDecidePost(post.id, {
        decision: 'reset_pending',
      });
      onXhsPostsChange(res.xhsPosts);
      if (editingPostId === post.id) {
        loadPostIntoEditor(res.post);
      }
      onNotify(`已将《${post.title.slice(0, 14)}》重新放回双端待审队列`);
    } catch (err: any) {
      onNotify(err?.message || '重置待审状态失败');
    }
  };

  const handleAiGenerateXhsDraft = async () => {
    if (!activeXhsCreatorId) return;
    setGeneratingXhs(true);
    try {
      const res = await api.adminAiGenerateXhsPost({
        creatorId: activeXhsCreatorId,
        dateStr: todayStr,
        sourceTaskId: selectedSourceTaskId || undefined,
        plannedPostId: editingPost?.publishStatus === 'planned' ? editingPost.id : undefined,
      });
      onXhsPostsChange(res.xhsPosts);
      if (res.microTasks && onMicroTasksChange) {
        onMicroTasksChange(res.microTasks);
      }
      if (res.contentTopics && onContentTopicsChange) {
        onContentTopicsChange(res.contentTopics);
      }
      loadPostIntoEditor(res.post);
      onNotify(
        editingPost?.publishStatus === 'planned'
          ? '已基于立项内容方案与当前素材生成草稿，请核对后提交客户审稿或下发博主'
          : `AI 已基于「${creatorMap[activeXhsCreatorId]?.name || '博主'}」${selectedSourceTaskId ? '当前关联任务' : '过审素材'}生成待确认草稿，请改稿/调图后确认下发`
      );
    } catch (err: any) {
      onNotify(err?.message || 'AI 生成草稿失败');
    } finally {
      setGeneratingXhs(false);
    }
  };

  const handleAiRewriteSection = async () => {
    if (!editingPost) {
      onNotify('请先保存草稿后再使用 AI 局部重写');
      return;
    }
    const instruction = rewriteInstruction.trim();
    if (!instruction) {
      onNotify('请输入一句修改指令，如：语气更接地气一点，不要像广告');
      return;
    }
    setRewritingAi(true);
    try {
      const res = await api.adminAiRewriteXhsPost(editingPost.id, {
        instruction,
        targetSection: rewriteSection,
      });
      onXhsPostsChange(res.xhsPosts);
      loadPostIntoEditor(res.post);
      setRewriteInstruction('');
      onNotify(`已完成 AI 局部改写（${res.provider || '智能引擎'}），请确认右侧预览效果`);
    } catch (err: any) {
      onNotify(err?.message || 'AI 局部改写失败');
    } finally {
      setRewritingAi(false);
    }
  };

  const VISUAL_SKIN_LABEL: Record<string, string> = {
    apple_notes_rich: '苹果备忘录',
    ios_memo_grey: '极简灰卡',
    three_col_formula: '三栏公式',
    red_black_ingredient: '红黑成分',
    equal_quad_grid: '四宫格',
    provocation_poster: '大字报',
    collage_2: '双图拼图',
    raw_only: '纯实拍原图',
    none: '实拍原图',
  };

  const handleReviseVisualSlide = async (
    slideIndex: number,
    opts: { templateId?: string; instruction?: string } = {}
  ) => {
    if (!editingPost) {
      onNotify('请先保存草稿后再调用 AI 视觉导演调图');
      return;
    }
    const inst = (opts.instruction ?? slideTuneInstruction).trim();
    if (!opts.templateId && !inst) {
      onNotify('请点选一个模板皮肤，或输入一句调整指令');
      return;
    }
    setRevisingSlide(true);
    try {
      const res = await api.adminRevisePostVisualSlide(editingPost.id, slideIndex, {
        instruction: inst,
        templateId: opts.templateId || '',
      });
      onXhsPostsChange(res.xhsPosts);
      loadPostIntoEditor(res.post);
      setPreviewSlideIndex(slideIndex);
      setSlideTuneInstruction('');
      onNotify(
        `AI 视觉导演已重调图 ${slideIndex + 1}（${
          VISUAL_SKIN_LABEL[res.slide?.templateId || ''] || res.slide?.templateId || '已更新'
        }），正文保持不变`
      );
    } catch (err: any) {
      onNotify(err?.message || '单图重调失败');
    } finally {
      setRevisingSlide(false);
    }
  };

  const handleIssueClientShare = async (reissue = false) => {
    if (!editingPost) return;
    if (liveAdCompliance?.blocked) {
      onNotify('请先清除禁词并将标题控制在 20 字以内，再提交客户审稿');
      return;
    }
    setClientActionBusy(true);
    try {
      const res = await api.adminIssueClientReviewShare(editingPost.id, {
        expiresInHours: 168,
        reissue,
      });
      onXhsPostsChange(res.xhsPosts);
      loadPostIntoEditor(res.post);
      const fullUrl = `${window.location.origin}${res.sharePath}`;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl).catch(() => {});
      }
      onNotify(reissue ? `已作废旧链并重签审稿链接（已尝试复制）：${fullUrl}` : `客户审稿链接已生成并复制：${fullUrl}`);
    } catch (err: any) {
      onNotify(err?.message || '签发客户审稿链接失败');
    } finally {
      setClientActionBusy(false);
    }
  };

  const handleClientDecision = async (
    action: 'approve' | 'approve_and_release' | 'request_revision' | 'revoke_link'
  ) => {
    if (!editingPost) return;
    if (action === 'approve_and_release' && liveAdCompliance?.blocked) {
      onNotify('当前商单稿命中禁词或标题超 20 字，无法直接下发博主');
      return;
    }
    setClientActionBusy(true);
    try {
      const res = await api.adminClientReviewDecision(editingPost.id, {
        action,
        note: clientRevisionNote.trim() || undefined,
      });
      onXhsPostsChange(res.xhsPosts);
      loadPostIntoEditor(res.post);
      if (action === 'approve_and_release') {
        onNotify(`已标记客户过稿并下发博主${res.wecomNotify?.note ? ` · ${res.wecomNotify.note}` : ''}`);
      } else if (action === 'approve') {
        onNotify('已标记客户确认过稿，可随时一键下发给博主');
      } else if (action === 'request_revision') {
        onNotify('已记录客户退回意见并退回待确认草稿');
      } else {
        onNotify('已作废客户审稿外链');
      }
    } catch (err: any) {
      onNotify(err?.message || '更新客户审稿状态失败');
    } finally {
      setClientActionBusy(false);
    }
  };

  const handleAppendMissingKeyword = (kw: string) => {
    const clean = kw.replace(/^#/, '').trim();
    if (!clean) return;
    const tag = `#${clean}`;
    if (!xhsTagsText.includes(tag)) {
      setXhsTagsText((prev) => `${prev.trim()} ${tag}`.trim());
      onNotify(`已将必带词「${tag}」加入话题标签`);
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

  const executeSaveXhsPost = async (
    targetStatus: 'pending_confirm' | 'ready',
    forceCreateNew: boolean
  ) => {
    setDuplicateDialog(null);
    setSavingXhs(true);
    try {
      const res = await api.adminUpsertXhsPost({
        id: editingPostId || undefined,
        forceCreateNew,
        creatorId: activeXhsCreatorId,
        dateStr: editingPost?.dateStr || todayStr,
        postMode: 'ready_post',
        writingGuide: '',
        headlineNotice: xhsNotice.trim() || '今天为你准备好的小红书笔记',
        title: xhsTitle.trim(),
        coverHeadline: rerenderCover && xhsCoverHeadline.trim() ? xhsCoverHeadline.trim() : undefined,
        body: xhsBody.trim(),
        tagsText: xhsTagsText,
        imageUrls: orderedImageUrls,
        sourceTaskIds: selectedSourceTaskId ? [selectedSourceTaskId] : [],
        contentFormat,
        videoScript: contentFormat === 'video_script' ? videoScript : null,
        rerenderCover,
        coverTemplateId: rerenderCover ? coverTemplateId : undefined,
        publishStatus: targetStatus,
      });
      onXhsPostsChange(res.xhsPosts);
      if (res.microTasks && onMicroTasksChange) {
        onMicroTasksChange(res.microTasks);
      }
      if (targetStatus === 'ready') {
        const wcNote = res.wecomNotify?.note ? ` · ${res.wecomNotify.note}` : '';
        const releasedCreatorName = creatorMap[res.post.creatorId]?.name || '博主';
        const remainingPending = (res.xhsPosts || []).filter(
          (p) => p.id !== res.post.id && p.publishStatus === 'pending_confirm'
        );
        const nextPending =
          remainingPending.find((p) => p.creatorId === res.post.creatorId) ||
          remainingPending[0] ||
          null;
        if (nextPending) {
          loadPostIntoEditor(nextPending);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          setJustReleasedInfo({
            postId: res.post.id,
            title: res.post.title,
            creatorName: releasedCreatorName,
            wecomNote: res.wecomNotify?.note,
            allDone: false,
            releasedAt: res.post.confirmedAt || res.post.updatedAt,
          });
          onNotify(
            `已下发《${res.post.title.slice(0, 14)}》至「${releasedCreatorName}」，已自动切到下一篇待确认笔记${wcNote}`
          );
        } else {
          loadPostIntoEditor(res.post);
          setJustReleasedInfo({
            postId: res.post.id,
            title: res.post.title,
            creatorName: releasedCreatorName,
            wecomNote: res.wecomNotify?.note,
            allDone: true,
            releasedAt: res.post.confirmedAt || res.post.updatedAt,
          });
          onNotify(
            `今日待确认笔记已全部下发完毕！《${res.post.title.slice(0, 14)}》已同步至「${releasedCreatorName}」${wcNote}`
          );
        }
      } else {
        setJustReleasedInfo(null);
        loadPostIntoEditor(res.post);
        onNotify('已保存为后台待确认草稿（对博主端保持隐藏）');
      }
    } catch (err: any) {
      onNotify(err?.message || '保存/下发失败');
    } finally {
      setSavingXhs(false);
    }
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
    const isZeroBodyPost =
      editingPost?.bodyMode === 'zero_body' ||
      editingPost?.productionSpec?.bodyMode === 'zero_body' ||
      (!xhsBody.trim() && xhsTagsText.trim().length > 0);
    if (!xhsBody.trim() && !isZeroBodyPost) {
      onNotify('请先填写笔记正文（纯图零正文笔记请至少保留 #话题 标签）');
      return;
    }
    if (targetStatus === 'ready' && liveAdCompliance?.hitForbiddenWords.length) {
      onNotify(`商单稿命中禁词：「${liveAdCompliance.hitForbiddenWords.join('、')}」，请删除后再下发`);
      return;
    }
    if (targetStatus === 'ready' && detectedXhsRiskWords.length > 0) {
      const ok = window.confirm(
        `当前稿件命中敏感/限流词：「${detectedXhsRiskWords.join('、')}」。确定仍要直接下发给博主吗？`
      );
      if (!ok) return;
    }
    if (!editingPostId) {
      const existingToday = xhsPosts.find(
        (p) =>
          p.creatorId === activeXhsCreatorId &&
          p.dateStr === todayStr &&
          p.publishStatus !== 'monitored_published'
      );
      if (existingToday) {
        setDuplicateDialog({
          targetStatus,
          existingTitle: existingToday.title || '今日已有未发布草稿',
        });
        return;
      }
    }
    await executeSaveXhsPost(targetStatus, false);
  };

  const handleReplaceForbiddenWords = async () => {
    if (!xhsTitle.trim() && !xhsBody.trim() && contentFormat !== 'video_script') {
      onNotify('当前正文为空，无需替换');
      return;
    }
    setReplacingForbidden(true);
    try {
      const res = await api.replaceForbiddenWordsInPost({
        postId: editingPost?.id,
        creatorId: activeXhsCreatorId,
        title: xhsTitle,
        coverHeadline: xhsCoverHeadline,
        body: xhsBody,
        videoScript: contentFormat === 'video_script' ? videoScript : null,
        tags: xhsTagsText
          .split(/\s+/)
          .map((t) => t.trim())
          .filter(Boolean),
        adBrief: editingPost?.adBriefSnapshot || null,
      });
      setXhsTitle(res.title);
      setXhsCoverHeadline(res.coverHeadline);
      setXhsBody(res.body);
      if (res.videoScript) setVideoScript(res.videoScript);
      if (res.replacedCount > 0) {
        setDismissedComplianceBanner(false);
        setLatestManualReplacements(res.replacements || []);
        const preview = (res.replacements || [])
          .slice(0, 4)
          .map((r) => `${r.word}→${r.replacement || '删除'}`)
          .join('、');
        if (res.titleExceededLimit) {
          onNotify(
            `已安全替换 ${res.replacedCount} 处（${preview}${(res.replacements?.length || 0) > 4 ? '…' : ''}）；注意标题替换后为 ${res.titleLength} 字，超过 20 字上限，请手动精简后再下发`
          );
        } else {
          onNotify(`已安全替换 ${res.replacedCount} 处（${preview}${(res.replacements?.length || 0) > 4 ? '…' : ''}）`);
        }
      } else {
        onNotify('未发现可替换的违禁词（#标签与商单必带词已豁免）');
      }
    } catch (err: any) {
      onNotify(err?.message || '一键安全替换失败');
    } finally {
      setReplacingForbidden(false);
    }
  };

  const handleLoadLinkedTopicRefNote = () => {
    const snap = linkedTopic?.referenceNoteSnapshot;
    if (!snap) return;
    setShowRefImitatePanel(true);
    setRefNoteUrl(snap.sourceUrl || '');
    setParsedRefNote(snap);
    setRefNoteFromCache(true);
    setRefNoteNeedManual(false);
    setRefNoteError('');
    setRefStandaloneFormat(snap.type === 'video' ? 'video_script' : 'image_post');
    onNotify(`已带入本选题关联爆款：《${(snap.title || snap.noteId).slice(0, 14)}》`);
  };

  const handleParseRefNoteInDraft = async () => {
    const cleanUrl = refNoteUrl.trim();
    const cleanTitle = refManualTitle.trim();
    const cleanBody = refManualBody.trim();
    if (!cleanUrl && !cleanTitle && !cleanBody) {
      onNotify('请先粘贴小红书单篇笔记链接，或展开手动填写原笔记标题与正文');
      return;
    }
    setRefNoteParsing(true);
    setRefNoteError('');
    try {
      const res = await api.parseReferenceNote({
        inputUrl: cleanUrl,
        manualTitle: cleanTitle,
        manualBody: cleanBody,
        manualType: refManualType,
      });
      if (res.ok && res.note) {
        setParsedRefNote(res.note);
        setRefNoteFromCache(Boolean(res.fromCache));
        setRefNoteNeedManual(false);
        setRefStandaloneFormat(res.note.type === 'video' ? 'video_script' : 'image_post');
        onNotify(
          res.fromCache
            ? `已命中全局缓存：《${res.note.title.slice(0, 14)}》（0 消耗）`
            : `已解析爆款笔记：《${res.note.title.slice(0, 14)}》`
        );
      } else {
        setParsedRefNote(null);
        if (res.needManualFallback) setRefNoteNeedManual(true);
        setRefNoteError(res.error || '未能自动抓取该链接，请手动粘贴原笔记标题与正文');
      }
    } catch (err: any) {
      setParsedRefNote(null);
      setRefNoteNeedManual(true);
      setRefNoteError(err?.message || '解析笔记失败，可改用手动粘贴标题与正文');
    } finally {
      setRefNoteParsing(false);
    }
  };

  const handleGenerateFromRefNote = async (mode: 'append_candidate' | 'standalone') => {
    if (!activeXhsCreatorId) {
      onNotify('请先选择目标博主');
      return;
    }
    if (mode === 'append_candidate' && !editingPost) {
      onNotify('请先选中一篇已有草稿，或点击「无任务直出独立草稿」');
      return;
    }
    const cleanUrl = refNoteUrl.trim();
    const cleanTitle = refManualTitle.trim();
    const cleanBody = refManualBody.trim();
    if (!parsedRefNote && !cleanUrl && !cleanTitle && !cleanBody) {
      onNotify('请先粘贴并解析单篇爆款笔记链接（或手动填写标题正文）');
      return;
    }
    setRefNoteGenerating(mode);
    setRefNoteError('');
    try {
      const res = await api.generatePostFromReferenceNote({
        creatorId: activeXhsCreatorId,
        postId: mode === 'append_candidate' ? editingPost?.id : undefined,
        mode,
        contentFormat: mode === 'standalone' ? refStandaloneFormat : undefined,
        extraNotes: refExtraNotes.trim(),
        inputUrl: cleanUrl,
        noteId: parsedRefNote?.noteId,
        manualTitle: cleanTitle,
        manualBody: cleanBody,
        manualType: refManualType,
      });
      if (!res.ok) {
        if (res.needManualFallback) setRefNoteNeedManual(true);
        setRefNoteError(res.error || '仿写生成失败，请检查链接或改用手动粘贴正文');
        return;
      }
      if (Array.isArray(res.xhsPosts)) onXhsPostsChange(res.xhsPosts);
      if (res.referenceNote) {
        setParsedRefNote(res.referenceNote);
        setRefNoteFromCache(Boolean(res.fromCache));
      }
      if (mode === 'append_candidate' && res.candidate) {
        setPreviewingCandidateId(res.candidate.id);
        setXhsTitle(res.candidate.title || '');
        setXhsCoverHeadline(res.candidate.coverHeadline || '');
        setXhsBody(res.candidate.body || '');
        setXhsTagsText((res.candidate.tags || []).join(' '));
        if (Array.isArray(res.candidate.imageUrls) && res.candidate.imageUrls.length > 0) {
          setOrderedImageUrls([...res.candidate.imageUrls]);
          setPreviewSlideIndex(0);
        }
        if (res.candidate.videoScript) setVideoScript(res.candidate.videoScript);
        setDismissedComplianceBanner(false);
        setLatestManualReplacements(res.candidate.complianceReplacements || null);
        const origTxt =
          typeof res.candidate.originalityScore === 'number'
            ? ` · 原创度 ${res.candidate.originalityScore}%`
            : '';
        onNotify(`已追加单篇仿写候选并切换预览${origTxt}`);
      } else if (res.post) {
        loadPostIntoEditor(res.post);
        onNotify(
          `已直出独立仿写草稿《${(res.post.title || '').slice(0, 14)}》（待确认）`
        );
      }
    } catch (err: any) {
      onNotify(err?.message || '按单篇爆款仿写失败');
    } finally {
      setRefNoteGenerating('idle');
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
    const creator = creatorMap[post.creatorId];
    const creatorOrg = creator?.orgId ? organizations.find((o) => o.id === creator.orgId) : null;
    const postExemptWords = post.adBriefSnapshot
      ? [
          ...(post.adBriefSnapshot.mustIncludeKeywords || []).map((k) =>
            String(k || '').replace(/^#/, '').trim()
          ),
          String(post.adBriefSnapshot.brandName || '').trim(),
          String(post.adBriefSnapshot.productName || '').trim(),
        ].filter(Boolean)
      : [];
    const postScriptText =
      post.contentFormat === 'video_script' && post.videoScript
        ? `${post.videoScript.hook3s || ''} ${(post.videoScript.segments || []).map((s) => s.spokenText || '').join(' ')} ${post.videoScript.endingCta || ''}`
        : '';
    const postRiskWords = detectXhsForbiddenWords(
      `${post.title || ''} ${post.body || ''} ${post.writingGuide || ''} ${postScriptText}`,
      creatorOrg?.forbiddenWords || [],
      { rules: forbiddenWordRules, exemptWords: postExemptWords }
    );
    if (postRiskWords.length > 0) {
      const highRisk = postRiskWords.some((w) => /微信|加v|加微|私聊|私信/i.test(w));
      const ok = window.confirm(
        highRisk
          ? `【高危导流拦截】《${post.title.slice(0, 14)}》命中导流敏感词：「${postRiskWords.join('、')}」，极易导致小红书限流或封号！确认仍要强行下发吗？`
          : `《${post.title.slice(0, 14)}》命中敏感/限流词：「${postRiskWords.join('、')}」。确定仍要直接下发给博主吗？`
      );
      if (!ok) return;
    }
    try {
      const res = await api.adminUpdateXhsPost(post.id, { publishStatus: 'ready' });
      onXhsPostsChange(res.xhsPosts);
      if (res.microTasks && onMicroTasksChange) {
        onMicroTasksChange(res.microTasks);
      }
      const wcNote = res.wecomNotify?.note ? ` · ${res.wecomNotify.note}` : '';
      const remainingPending = (res.xhsPosts || []).filter(
        (p) => p.id !== res.post.id && p.publishStatus === 'pending_confirm'
      );
      const nextPending =
        remainingPending.find((p) => p.creatorId === res.post.creatorId) ||
        remainingPending[0] ||
        null;
      if (nextPending) {
        loadPostIntoEditor(nextPending);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setJustReleasedInfo({
          postId: res.post.id,
          title: res.post.title,
          creatorName: creator?.name || '博主',
          wecomNote: res.wecomNotify?.note,
          allDone: false,
          releasedAt: res.post.confirmedAt || res.post.updatedAt,
        });
        onNotify(`已下发《${post.title.slice(0, 14)}》，已自动切至下一篇待确认笔记${wcNote}`);
      } else {
        if (editingPostId === post.id) loadPostIntoEditor(res.post);
        setJustReleasedInfo({
          postId: res.post.id,
          title: res.post.title,
          creatorName: creator?.name || '博主',
          wecomNote: res.wecomNotify?.note,
          allDone: true,
          releasedAt: res.post.confirmedAt || res.post.updatedAt,
        });
        onNotify(`今日待确认笔记已全部下发完毕！《${post.title.slice(0, 14)}》已同步${wcNote}`);
      }
    } catch (err: any) {
      onNotify(err?.message || '下发失败');
    }
  };

  const handleRecallPost = async (post: DailyXhsPost) => {
    try {
      const res = await api.recallXhsPost(post.id);
      onXhsPostsChange(res.xhsPosts);
      setJustReleasedInfo(null);
      if (editingPostId === post.id) {
        loadPostIntoEditor(res.post);
      }
      onNotify(`已将《${post.title.slice(0, 16)}》撤回后台待确认草稿（博主小程序已隐藏）`);
    } catch (err: any) {
      onNotify(err?.message || '撤回下发失败');
    }
  };

  const handleRestoreRawCover = async () => {
    if (!editingPost?.rawCoverImageUrl) return;
    setSavingXhs(true);
    try {
      const res = await api.adminUpdateXhsPost(editingPost.id, { restoreRawCover: true });
      onXhsPostsChange(res.xhsPosts);
      loadPostIntoEditor(res.post);
      onNotify('已恢复图 1 为干净无字实拍原图');
    } catch (err: any) {
      onNotify(err?.message || '恢复原图首图失败');
    } finally {
      setSavingXhs(false);
    }
  };

  const handleVerifyPublishedWithNote = async (post: DailyXhsPost) => {
    const note = (verifyNotes[post.id] || '').trim();
    const linkMatch = note.match(/https?:\/\/[^\s"'<>，,。)）】\]]+/i);
    const hasImages = Array.isArray(post.imageUrls) && post.imageUrls.length > 0;
    if (!hasImages && !note && !post.publishedNoteUrl) {
      onNotify('该篇尚无配图，请先在左侧输入框填入小红书发布链接或核销备注后再确认核销');
      return;
    }
    try {
      const res = await api.adminUpdateXhsPost(post.id, {
        publishStatus: 'monitored_published',
        reviewNote: note || undefined,
        publishedNoteUrl: linkMatch ? linkMatch[0] : undefined,
      });
      onXhsPostsChange(res.xhsPosts);
      if (res.microTasks && onMicroTasksChange) {
        onMicroTasksChange(res.microTasks);
      }
      if (res.creators) onCreatorsChange(res.creators);
      setVerifyNotes((prev) => ({ ...prev, [post.id]: '' }));
      const queueTip = res.nextPostQueued ? '，并已从素材弹药库自动排入下一篇待确认草稿' : '';
      onNotify(
        note
          ? `已核销发布并沉淀复盘备注${queueTip}`
          : `已标记「${creatorMap[post.creatorId]?.name || '博主'}」该篇小红书已发布${queueTip}`
      );
    } catch (err: any) {
      onNotify(err?.message || '核销失败');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 48px control bar (Direction C) */}
      <header className="sticky top-0 z-20 min-h-[48px] px-3 lg:px-4 py-1.5 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeXhsCreatorId}
            aria-label="选择目标博主"
            onChange={(e) => handleSelectCreator(e.target.value)}
            className="ts-input px-2.5 py-1 text-[12.5px] font-semibold bg-[#F3F5F8] max-w-[260px]"
          >
            {humanCreators.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}（{c.xhsHandle}）{c.onboardingStatus && c.onboardingStatus !== 'active' ? ' · 待规划' : ''}
              </option>
            ))}
          </select>
          <span className="font-num text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#475569]">
            素材库余量 {creatorMap[activeXhsCreatorId]?.materialPoolCount ?? 0} 篇
          </span>
          {editingPost ? (
            <>
              <span
                className={`font-num text-[11px] px-2 py-0.5 rounded-[4px] font-semibold ${
                  editingPost.publishStatus === 'monitored_published' || editingPost.publishStatus === 'client_approved'
                    ? 'bg-[#ECFDF5] text-[#065F46]'
                    : editingPost.publishStatus === 'pending_confirm' || editingPost.publishStatus === 'client_reviewing'
                      ? 'bg-[#FFFBEB] text-[#92400E]'
                      : editingPost.publishStatus === 'planned'
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'bg-[#FFF1F2] text-[#BE123C]'
                }`}
              >
                {editingPost.publishStatus === 'monitored_published'
                  ? '已核销发布'
                  : editingPost.publishStatus === 'claimed'
                    ? '博主已领取'
                    : editingPost.publishStatus === 'ready'
                      ? '已下发待领'
                      : editingPost.publishStatus === 'client_approved'
                        ? '客户已过稿'
                        : editingPost.publishStatus === 'client_reviewing'
                          ? '待客户审稿'
                          : editingPost.publishStatus === 'planned'
                            ? '已立项待素材'
                            : editingPost.opsReview?.decision === 'needs_revision'
                              ? '需修改'
                              : '待确认下发'}
              </span>
              {editingPost.isAd && (
                <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#E11D48] text-white font-semibold">
                  商单{editingPost.adBriefSnapshot?.publishDeadline ? ` · DDL ${editingPost.adBriefSnapshot.publishDeadline}` : ''}
                </span>
              )}
              {linkedTopic && (
                <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#334155]">
                  选题：{linkedTopic.title.slice(0, 14)}{linkedTopic.title.length > 14 ? '…' : ''}
                </span>
              )}
              <span className="font-num text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] text-[#475569]">
                日期 {editingPost.dateStr}
              </span>
            </>
          ) : (
            <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#EFF6FF] text-[#1D4ED8] font-medium">
              独立新建
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowSkuModal(true)}
            className="ts-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] cursor-pointer"
          >
            <Package className="w-3.5 h-3.5 text-[#E11D48]" />
            SKU 官图库 ({skuAssets.length})
          </button>
          <button
            type="button"
            onClick={() => {
              resetToStandaloneEditor(activeXhsCreatorId);
              onNotify('已切换为新建独立笔记模式（免任务直发），填写标题正文并上传配图即可下发');
            }}
            className="ts-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] cursor-pointer"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[#0F172A]" />
            新建独立笔记（免任务直发）
          </button>
          {(!editingPost ||
            editingPost.publishStatus === 'planned' ||
            (!editingPost.body?.trim() && (editingPost.styleCandidates?.length || 0) === 0)) && (
            <button
              type="button"
              disabled={generatingXhs}
              onClick={handleAiGenerateXhsDraft}
              className="ts-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-[12px] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#FDA4AF]" />
              {generatingXhs ? 'AI 成稿中...' : 'AI 基于过审素材生成草稿'}
            </button>
          )}
        </div>
      </header>

      <div className="space-y-4 p-3">
        {justReleasedInfo && (
          <div className="rounded-[8px] border border-[#10B981] bg-[#ECFDF5] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[#065F46]">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#059669]" />
              <span className="font-bold">
                {justReleasedInfo.allDone
                  ? '今日待确认笔记已全部下发完毕 ✓'
                  : `已下发《${justReleasedInfo.title.slice(0, 16)}》至「${justReleasedInfo.creatorName}」，已自动切到下一篇待确认笔记`}
              </span>
              {justReleasedInfo.releasedAt && (
                <span className="text-[11.5px] text-[#047857] font-num">
                  {justReleasedInfo.releasedAt}
                </span>
              )}
              {justReleasedInfo.wecomNote && (
                <span className="text-[11.5px] text-[#047857]">
                  · {justReleasedInfo.wecomNote}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setJustReleasedInfo(null)}
              className="text-[11.5px] text-[#047857] hover:text-[#065F46] cursor-pointer"
            >
              知道了
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
          <div className="lg:col-span-7 ts-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
              <div>
                <h2 className="text-[15px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-[#E11D48]" />
                  笔记改稿与按序排图
                </h2>
                <p className="text-[11.5px] text-[#64748B] mt-0.5">
                  笔记与任务解耦可选关联：0 任务博主可直接独立建稿下发，任务生成稿可随时溯源原任务
                </p>
              </div>
            </div>

            {creatorPosts.length >= 2 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[#64748B]">
                  该博主名下共 {creatorPosts.length} 篇笔记（点选切换）：
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {creatorPosts.map((cp) => {
                    const active = editingPostId === cp.id;
                    return (
                      <button
                        key={cp.id}
                        type="button"
                        onClick={() => loadPostIntoEditor(cp)}
                        className={`px-2.5 py-1 rounded-[6px] text-[11px] font-medium border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-[#F3F5F8] text-[#334155] border-[#E2E8F0] hover:bg-white'
                        }`}
                      >
                        <span className="font-num">{String(cp.dateStr || '').slice(5)}</span>
                        {' · '}
                        {postShortStatus(cp)}
                        {' · '}
                        {String(cp.title || '未命名笔记').slice(0, 12)}
                        {String(cp.title || '').length > 12 ? '…' : ''}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isStandaloneDraft && !editingPostId && (
              <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-[12px] text-[#1E40AF]">
                {creatorPosts.length === 0
                  ? `「${creatorMap[activeXhsCreatorId]?.name || '当前博主'}」名下暂无笔记，已自动切至独立新建模式，可直接填写并下发今日笔记。`
                  : `当前为独立新建模式（保存后将为「${creatorMap[activeXhsCreatorId]?.name || '当前博主'}」新建今日笔记）。`}
              </div>
            )}

            {editingPost &&
              (editingPost.publishStatus === 'ready' || editingPost.publishStatus === 'claimed') && (
                <div className="rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#92400E]">
                  <span>
                    当前笔记已下发给博主（{editingPost.publishStatus === 'claimed' ? '博主已领取' : '待领取'}），保存后将实时同步更新博主端内容。
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRecallPost(editingPost)}
                    className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#92400E] cursor-pointer"
                  >
                    撤回下发重改
                  </button>
                </div>
              )}

            {/* 关联来源任务（可选） */}
            <section className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[#E11D48]" />
                    关联来源任务（可选）
                  </span>
                  {primaryLinkedTask ? (
                    <span className="font-num text-[11px] px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] text-[#BE123C] font-semibold">
                      已关联 · 第 {primaryLinkedTask.seqNo} 题
                    </span>
                  ) : (
                    <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-white border border-[#E2E8F0] text-[#64748B]">
                      独立笔记 · 未关联任务
                    </span>
                  )}
                </div>
                {(selectedSourceTaskId || resolvedLinkedTasks.length > 0) && (
                  <button
                    type="button"
                    disabled={savingLinkage}
                    onClick={() => handleChangeSourceTask('')}
                    className="ts-btn-secondary px-2 py-1 text-[11px] text-[#475569] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Unlink className="w-3 h-3" />
                    解除关联
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="关联来源任务"
                  disabled={savingLinkage}
                  value={selectedSourceTaskId}
                  onChange={(e) => handleChangeSourceTask(e.target.value)}
                  className="ts-input flex-1 min-w-[220px] px-3 py-1.5 text-[12.5px] bg-white"
                >
                  <option value="">不关联任务（独立笔记）</option>
                  {creatorTasksForLink.map((mt) => (
                    <option key={mt.id} value={mt.id}>
                      [{mt.dateStr}] 第 {mt.seqNo} 题 · {taskStatusLabel(mt.status)} · {mt.title.slice(0, 28)}
                      {mt.title.length > 28 ? '…' : ''}
                    </option>
                  ))}
                </select>
                {savingLinkage && (
                  <span className="text-[11px] text-[#64748B]">保存关联中...</span>
                )}
              </div>

              {resolvedLinkedTasks.length > 0 ? (
                <div className="space-y-2.5">
                  {resolvedLinkedTasks.map((task) => {
                    const sub = task.submission;
                    const subImages = sub?.imageUrls || [];
                    const subText = String(sub?.inputText || sub?.asrTranscript || '').trim();
                    return (
                      <div
                        key={task.id}
                        className="rounded-[6px] border border-[#E2E8F0] bg-white p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-num text-[11px] px-1.5 py-0.5 rounded-[4px] bg-[#0F172A] text-white font-semibold">
                                第 {task.seqNo} 题
                              </span>
                              <span className="font-num text-[11px] text-[#64748B]">
                                {task.dateStr}
                              </span>
                              <span
                                className={`text-[11px] px-2 py-0.5 rounded-[4px] font-medium ${taskStatusBadgeClass(
                                  task.status
                                )}`}
                              >
                                {taskStatusLabel(task.status)}
                              </span>
                            </div>
                            <div className="text-[13px] font-semibold text-[#0F172A] leading-snug">
                              {task.title}
                            </div>
                          </div>
                          {onOpenTaskInCenter && (
                            <button
                              type="button"
                              onClick={() => onOpenTaskInCenter(task)}
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] text-[#0F172A] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              在任务中心查看
                              <ExternalLink className="w-3 h-3 text-[#E11D48]" />
                            </button>
                          )}
                        </div>

                        {task.instruction && (
                          <div className="text-[12px] text-[#475569] leading-relaxed">
                            任务要求：{task.instruction}
                          </div>
                        )}

                        {(task.briefLayers?.topic ||
                          task.briefLayers?.targetStyleBlogger ||
                          (task.briefLayers?.targetKeywords?.length || 0) > 0) && (
                          <div className="flex flex-wrap gap-1.5">
                            {task.briefLayers?.topic && (
                              <span className="text-[11px] px-2 py-0.5 rounded bg-[#F3F5F8] text-[#334155] border border-[#E2E8F0]">
                                选题：{task.briefLayers.topic}
                              </span>
                            )}
                            {task.briefLayers?.targetStyleBlogger && (
                              <span className="text-[11px] px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8]">
                                对标：{task.briefLayers.targetStyleBlogger}
                              </span>
                            )}
                            {(task.briefLayers?.targetKeywords || []).map((kw) => (
                              <span
                                key={kw}
                                className="text-[11px] px-2 py-0.5 rounded bg-white text-[#475569] border border-[#E2E8F0]"
                              >
                                #{kw.replace(/^#/, '')}
                              </span>
                            ))}
                          </div>
                        )}

                        {(subText || subImages.length > 0 || sub?.audioUrl) && (
                          <div className="rounded-[6px] bg-[#F3F5F8] p-2.5 space-y-2">
                            <div className="text-[11px] font-semibold text-[#475569]">
                              博主交稿素材
                              {sub?.submittedAt ? `（${sub.submittedAt}）` : ''}
                            </div>
                            {subText && (
                              <div className="text-[12px] text-[#0F172A] whitespace-pre-wrap leading-relaxed">
                                {subText}
                              </div>
                            )}
                            {subImages.length > 0 && (
                              <div className="flex flex-wrap gap-2">
                                {subImages.map((u, idx) => (
                                  <button
                                    key={`${u}-${idx}`}
                                    type="button"
                                    onClick={() => onZoomImage(subImages, idx)}
                                    className="w-14 aspect-[3/4] rounded overflow-hidden border border-[#E2E8F0] cursor-pointer hover:opacity-90"
                                    title="点击查看大图"
                                  >
                                    <img
                                      src={u}
                                      alt={`交稿图 ${idx + 1}`}
                                      className="w-full h-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                            {sub?.audioUrl && (
                              <audio
                                controls
                                preload="none"
                                src={sub.audioUrl}
                                className="h-8 max-w-full"
                              />
                            )}
                          </div>
                        )}

                        {task.reviewResult && (
                          <div className="text-[11.5px] text-[#475569] flex flex-wrap items-center gap-2">
                            <span>
                              审核结果：{taskStatusLabel(task.status)}
                              {task.reviewResult.reviewerName
                                ? ` · ${task.reviewResult.reviewerName}`
                                : ''}
                              {task.reviewResult.reviewedAt
                                ? `（${task.reviewResult.reviewedAt}）`
                                : ''}
                            </span>
                            {(task.reviewResult.internalNote || task.reviewResult.statusText) && (
                              <span className="text-[#0F172A]">
                                备注：{task.reviewResult.internalNote || task.reviewResult.statusText}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : missingTaskIds.length === 0 ? (
                <p className="text-[11.5px] text-[#64748B] leading-relaxed">
                  当前笔记未绑定来源任务。任务与笔记相互独立，需要溯源时可在上方下拉框选定该博主的任意任务。
                </p>
              ) : null}

              {missingTaskIds.length > 0 && (
                <div className="text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-[4px] px-2.5 py-1.5 font-num">
                  历史关联任务 ID：{missingTaskIds.join('、')}（已归档或不在当前任务列表中）
                </div>
              )}
            </section>

            {editingPost?.opsReview && (
              <div
                className={`rounded-xl border px-4 py-3 space-y-2 text-[12px] ${
                  editingPost.opsReview.decision === 'needs_revision'
                    ? 'bg-[#FFF1F2] border-[#FECACA] text-[#991B1B]'
                    : 'bg-[#ECFDF5] border-[#BBF7D0] text-[#166534]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {editingPost.opsReview.decision === 'needs_revision'
                      ? '需修改 · 审稿语音与 AI 整理清单'
                      : '已通过 · 审稿备注'}{' '}
                    （{editingPost.opsReview.reviewerName || '运营'} ·{' '}
                    {editingPost.opsReview.source === 'miniprogram' ? '小程序端' : '网页端'} ·{' '}
                    {editingPost.opsReview.reviewedAt}）
                  </span>
                  {editingPost.opsReview.decision === 'needs_revision' && (
                    <button
                      type="button"
                      onClick={() => handleResetPostToPendingQueue(editingPost)}
                      className="ts-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
                    >
                      重新放回待审队列
                    </button>
                  )}
                </div>
                {editingPost.opsReview.aiStructured?.headline && (
                  <div className="font-semibold text-[#0F172A]">
                    核心结论：{editingPost.opsReview.aiStructured.headline}
                  </div>
                )}
                {(editingPost.opsReview.aiStructured?.aiTracePoints?.length || 0) > 0 && (
                  <div className="space-y-0.5 text-[#991B1B]">
                    <div className="font-medium">疑似 AI 痕迹 / 人设偏离：</div>
                    {editingPost.opsReview.aiStructured?.aiTracePoints.map((pt, i) => (
                      <div key={`ai-${i}`}>· {pt}</div>
                    ))}
                  </div>
                )}
                {(editingPost.opsReview.aiStructured?.actionItems?.length || 0) > 0 && (
                  <div className="space-y-0.5 text-[#0F172A]">
                    <div className="font-medium">AI 整理修改动作：</div>
                    {editingPost.opsReview.aiStructured?.actionItems.map((act, i) => (
                      <div key={`act-${i}`}>· {act}</div>
                    ))}
                  </div>
                )}
                {editingPost.opsReview.rawTranscript && (
                  <div className="text-[11px] text-[#4B5563]">
                    随口语音原话：「{editingPost.opsReview.rawTranscript}」
                  </div>
                )}
                {editingPost.opsReview.feedbackAudioUrl && (
                  <audio
                    controls
                    preload="none"
                    src={editingPost.opsReview.feedbackAudioUrl}
                    className="h-8 max-w-full"
                  />
                )}
              </div>
            )}

            {editingPost?.publishStatus === 'planned' && (
              <div className="rounded-[8px] border border-[#BFDBFE] bg-[#EFF6FF] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[13px] font-semibold text-[#1E3A8A]">
                    已立项待素材 · 围绕选题规划的内容方案
                  </div>
                  <button
                    type="button"
                    disabled={generatingXhs}
                    onClick={handleAiGenerateXhsDraft}
                    className="ts-btn-primary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#FDA4AF]" />
                    {generatingXhs ? 'AI 生成中...' : '立即 AI 生成草稿'}
                  </button>
                </div>
                {editingPost.contentPlan && (
                  <div className="text-[12px] text-[#1E40AF] space-y-1">
                    <div>
                      <span className="font-semibold">核心切口：</span>
                      {editingPost.contentPlan.angle}
                    </div>
                    {(editingPost.contentPlan.outlinePoints || []).length > 0 && (
                      <div>
                        <span className="font-semibold">内容要点：</span>
                        {editingPost.contentPlan.outlinePoints.join(' / ')}
                      </div>
                    )}
                    {editingPost.contentPlan.coverDirection && (
                      <div>
                        <span className="font-semibold">封面/镜头建议：</span>
                        {editingPost.contentPlan.coverDirection}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 内容形态切换：图文笔记 / 口播视频脚本 */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
              <span className="text-[12px] font-semibold text-[#0F172A]">内容形态</span>
              <div className="inline-flex rounded-[6px] border border-[#E2E8F0] bg-white p-0.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => setContentFormat('image_post')}
                  className={`px-3 py-1 rounded-[4px] font-medium cursor-pointer transition-colors ${
                    contentFormat === 'image_post'
                      ? 'bg-[#0F172A] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  图文笔记
                </button>
                <button
                  type="button"
                  onClick={() => setContentFormat('video_script')}
                  className={`px-3 py-1 rounded-[4px] font-medium cursor-pointer inline-flex items-center gap-1 transition-colors ${
                    contentFormat === 'video_script'
                      ? 'bg-[#E11D48] text-white'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <Film className="w-3.5 h-3.5" />
                  口播视频脚本
                </button>
              </div>
            </div>

            {contentFormat === 'video_script' && (
              <section className="rounded-[8px] border border-[#FECACA] bg-[#FFF1F2]/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[13px] font-semibold text-[#9F1239] inline-flex items-center gap-1.5">
                    <Film className="w-4 h-4 text-[#E11D48]" />
                    口播 / 分镜脚本编辑（右侧自动切提词器预览）
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setVideoScript((prev) => ({
                        ...prev,
                        segments: [
                          ...prev.segments,
                          { durationSec: 12, spokenText: '', visualTip: '' },
                        ].slice(0, 6),
                      }))
                    }
                    disabled={videoScript.segments.length >= 6}
                    className="ts-btn-secondary px-2 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <Plus className="w-3 h-3" />
                    加一段分镜
                  </button>
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-[#475569] mb-1">
                    黄金 3 秒开场（先抓停用户）
                  </label>
                  <textarea
                    rows={2}
                    value={videoScript.hook3s}
                    onChange={(e) => setVideoScript((prev) => ({ ...prev, hook3s: e.target.value }))}
                    placeholder="如：别再乱涂厚重面霜了！混油皮夏天早晚其实只要做好这一步…"
                    className="ts-input w-full px-3 py-1.5 text-[12.5px] bg-white"
                  />
                </div>

                <div className="space-y-2">
                  {videoScript.segments.map((seg, idx) => (
                    <div
                      key={`edit-seg-${idx}`}
                      className="rounded-[6px] border border-[#E2E8F0] bg-white p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-semibold text-[#0F172A]">
                          第 {idx + 1} 段分镜
                        </span>
                        <div className="flex items-center gap-2">
                          <label className="text-[11px] text-[#64748B] inline-flex items-center gap-1">
                            时长(秒)
                            <input
                              type="number"
                              min={3}
                              max={60}
                              value={seg.durationSec || 12}
                              onChange={(e) => {
                                const val = Math.max(3, Math.min(60, Number(e.target.value) || 12));
                                setVideoScript((prev) => ({
                                  ...prev,
                                  segments: prev.segments.map((item, i) =>
                                    i === idx ? { ...item, durationSec: val } : item
                                  ),
                                }));
                              }}
                              className="ts-input w-14 px-1.5 py-0.5 text-[11px] font-num text-center"
                            />
                          </label>
                          {videoScript.segments.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setVideoScript((prev) => ({
                                  ...prev,
                                  segments: prev.segments.filter((_, i) => i !== idx),
                                }))
                              }
                              className="text-[11px] text-[#BE123C] cursor-pointer"
                            >
                              删除
                            </button>
                          )}
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        value={seg.spokenText}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVideoScript((prev) => ({
                            ...prev,
                            segments: prev.segments.map((item, i) =>
                              i === idx ? { ...item, spokenText: val } : item
                            ),
                          }));
                        }}
                        placeholder="本段口播台词（大白话，念起来顺口）"
                        className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                      />
                      <input
                        value={seg.visualTip}
                        onChange={(e) => {
                          const val = e.target.value;
                          setVideoScript((prev) => ({
                            ...prev,
                            segments: prev.segments.map((item, i) =>
                              i === idx ? { ...item, visualTip: val } : item
                            ),
                          }));
                        }}
                        placeholder="画面/镜头提示（如：推近景展示质地，手背抹开）"
                        className="ts-input w-full px-2.5 py-1 text-[11.5px] bg-[#F8FAFC]"
                      />
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-[#475569] mb-1">
                    结尾互动引导 CTA
                  </label>
                  <input
                    value={videoScript.endingCta}
                    onChange={(e) => setVideoScript((prev) => ({ ...prev, endingCta: e.target.value }))}
                    placeholder="如：你们平时最容易踩雷哪个环节？评论区说说我帮你们避坑"
                    className="ts-input w-full px-3 py-1.5 text-[12.5px] bg-white"
                  />
                </div>
              </section>
            )}

            {/* 商单红绿灯自动体检面板 */}
            {liveAdCompliance && (
              <section className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                    <ShieldCheck
                      className={`w-4 h-4 ${
                        liveAdCompliance.blocked
                          ? 'text-[#BE123C]'
                          : liveAdCompliance.missingKeywords.length > 0 ||
                              liveAdCompliance.platformRiskWords.length > 0
                            ? 'text-[#D97706]'
                            : 'text-[#059669]'
                      }`}
                    />
                    商单红绿灯自动体检
                  </div>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-[4px] ${
                      liveAdCompliance.blocked
                        ? 'bg-[#FFF1F2] text-[#BE123C]'
                        : liveAdCompliance.missingKeywords.length > 0 ||
                            liveAdCompliance.platformRiskWords.length > 0
                          ? 'bg-[#FFFBEB] text-[#92400E]'
                          : 'bg-[#ECFDF5] text-[#065F46]'
                    }`}
                  >
                    {liveAdCompliance.blocked
                      ? '红灯阻断 · 需改稿'
                      : liveAdCompliance.missingKeywords.length > 0 ||
                          liveAdCompliance.platformRiskWords.length > 0
                        ? '黄灯提醒'
                        : '绿灯合规'}
                  </span>
                </div>

                {editingPost?.adBriefSnapshot && (
                  <div className="text-[11.5px] text-[#475569] flex flex-wrap gap-x-3 gap-y-1">
                    <span>品牌：{editingPost.adBriefSnapshot.brandName || '-'}</span>
                    <span>产品：{editingPost.adBriefSnapshot.productName || '-'}</span>
                    {editingPost.adBriefSnapshot.publishDeadline && (
                      <span className="font-num font-semibold text-[#BE123C]">
                        发布 DDL：{editingPost.adBriefSnapshot.publishDeadline}
                      </span>
                    )}
                  </div>
                )}

                {liveAdCompliance.hitForbiddenWords.length > 0 && (
                  <div className="rounded-[6px] bg-[#FFF1F2] border border-[#FECACA] px-2.5 py-1.5 text-[11.5px] text-[#9F1239]">
                    红灯禁词命中（阻断提审与下发）：
                    <strong>{liveAdCompliance.hitForbiddenWords.join('、')}</strong>
                  </div>
                )}

                {liveAdCompliance.missingKeywords.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#92400E]">
                    <span>缺失必带词：</span>
                    {liveAdCompliance.missingKeywords.map((kw) => (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => handleAppendMissingKeyword(kw)}
                        className="px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
                      >
                        + 补 #{kw.replace(/^#/, '')}
                      </button>
                    ))}
                  </div>
                )}

                {liveAdCompliance.missingSellingPoints.length > 0 && (
                  <div className="text-[11.5px] text-[#64748B]">
                    建议补充卖点：{liveAdCompliance.missingSellingPoints.join('；')}
                  </div>
                )}

                {liveAdCompliance.platformRiskWords.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#92400E]">
                    <span>黄灯限流词：{liveAdCompliance.platformRiskWords.join('、')}</span>
                    <button
                      type="button"
                      disabled={replacingForbidden}
                      onClick={() => void handleReplaceForbiddenWords()}
                      className="px-2 py-0.5 rounded-[4px] bg-[#0F172A] text-white text-[11px] font-medium cursor-pointer disabled:opacity-50"
                    >
                      {replacingForbidden ? '替换中…' : '一键安全替换'}
                    </button>
                  </div>
                )}
              </section>
            )}

            {/* 客户审稿外链流转卡（免登录只读预览链接） */}
            {editingPost && (editingPost.isAd || editingPost.clientReview?.shareToken) && (
              <section className="rounded-[8px] border border-[#E2E8F0] bg-white p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                    <Send className="w-3.5 h-3.5 text-[#E11D48]" />
                    客户审稿外链流转
                  </div>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-[4px] ${
                      editingPost.clientReview?.status === 'approved'
                        ? 'bg-[#ECFDF5] text-[#065F46]'
                        : editingPost.clientReview?.status === 'revision_requested'
                          ? 'bg-[#FFF1F2] text-[#BE123C]'
                          : editingPost.clientReview?.shareToken
                            ? 'bg-[#FFFBEB] text-[#92400E]'
                            : 'bg-[#F3F5F8] text-[#475569]'
                    }`}
                  >
                    {editingPost.clientReview?.status === 'approved'
                      ? '客户已确认过稿'
                      : editingPost.clientReview?.status === 'revision_requested'
                        ? '客户退回修改'
                        : editingPost.clientReview?.shareToken
                          ? '待客户审稿'
                          : '未签发外链'}
                  </span>
                </div>

                {editingPost.clientReview?.shareToken ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="flex-1 min-w-[200px] text-[11.5px] bg-[#F3F5F8] border border-[#E2E8F0] rounded-[4px] px-2.5 py-1.5 text-[#334155] truncate font-num">
                        {`${window.location.origin}/preview/${editingPost.clientReview.shareToken}`}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          const url = `${window.location.origin}/preview/${editingPost.clientReview!.shareToken}`;
                          await navigator.clipboard?.writeText(url).catch(() => {});
                          onNotify(`已复制审稿链接：${url}`);
                        }}
                        className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        复制链接
                      </button>
                      <a
                        href={`/preview/${editingPost.clientReview.shareToken}`}
                        target="_blank"
                        rel="noreferrer"
                        className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" />
                        新窗口预览
                      </a>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={clientActionBusy || Boolean(liveAdCompliance?.blocked)}
                        onClick={() => handleIssueClientShare(true)}
                        className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer disabled:opacity-50"
                      >
                        作废旧链并重签
                      </button>
                      <button
                        type="button"
                        disabled={clientActionBusy}
                        onClick={() => handleClientDecision('revoke_link')}
                        className="ts-btn-secondary px-2.5 py-1 text-[11.5px] text-[#BE123C] cursor-pointer disabled:opacity-50"
                      >
                        作废外链
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={clientActionBusy || Boolean(liveAdCompliance?.blocked)}
                    onClick={() => handleIssueClientShare(false)}
                    className="ts-btn-primary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    生成免登录客户审稿链接（7 天有效）
                  </button>
                )}

                <div className="pt-1 border-t border-[#E2E8F0] space-y-2">
                  <input
                    value={clientRevisionNote}
                    onChange={(e) => setClientRevisionNote(e.target.value)}
                    placeholder="填写客户反馈/退回修改备注（可选）"
                    className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={clientActionBusy}
                      onClick={() => handleClientDecision('approve')}
                      className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] text-[#065F46] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      标记客户已过稿
                    </button>
                    <button
                      type="button"
                      disabled={clientActionBusy || Boolean(liveAdCompliance?.blocked)}
                      onClick={() => handleClientDecision('approve_and_release')}
                      className="ts-btn-accent px-3 py-1.5 text-[11.5px] cursor-pointer disabled:opacity-50"
                    >
                      客户已过稿并下发博主
                    </button>
                    <button
                      type="button"
                      disabled={clientActionBusy}
                      onClick={() => handleClientDecision('request_revision')}
                      className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] text-[#BE123C] cursor-pointer disabled:opacity-50"
                    >
                      客户退回修改
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* v4.0 Single Reference Note Style Imitation Panel (Dual Mode) */}
            <section className="rounded-[8px] border border-[#E2E8F0] bg-white overflow-hidden">
              <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowRefImitatePanel((prev) => !prev)}
                  className="flex flex-wrap items-center gap-2 text-left cursor-pointer min-w-0 flex-1"
                >
                  <Link2 className="w-4 h-4 text-[#E11D48] shrink-0" />
                  <span className="text-[12.5px] font-bold text-[#0F172A]">
                    按单篇爆款链接仿写同风格
                  </span>
                  <span className="text-[11px] text-[#64748B]">
                    拆解 6 维风格，支持追加为候选或无任务直出独立草稿（自动过防搬运与违禁词替换）
                  </span>
                </button>
                <div className="flex items-center gap-2 shrink-0">
                  {linkedTopic?.referenceNoteSnapshot && (
                    <button
                      type="button"
                      onClick={handleLoadLinkedTopicRefNote}
                      className="px-2 py-1 rounded-[5px] bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] text-[11px] font-semibold hover:bg-[#FFE4E6] cursor-pointer max-w-[230px] truncate"
                    >
                      一键带入本选题关联爆款：《{linkedTopic.referenceNoteSnapshot.title || linkedTopic.referenceNoteSnapshot.noteId}》
                    </button>
                  )}
                  {Array.isArray(linkedTopic?.referenceLinks) &&
                    linkedTopic.referenceLinks.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {linkedTopic.referenceLinks.slice(0, 3).map((rl, idx) => (
                          <button
                            key={`${rl.noteId || rl.title}-${idx}`}
                            type="button"
                            onClick={() => {
                              if (rl.noteUrl) setRefNoteUrl(rl.noteUrl);
                              setShowRefImitatePanel(true);
                            }}
                            className="px-2 py-0.5 rounded-[5px] bg-white border border-[#E2E8F0] hover:border-[#E11D48] text-[#334155] text-[11px] max-w-[160px] truncate cursor-pointer"
                            title={`点击带入链接：${rl.title}`}
                          >
                            参考：{rl.title}
                          </button>
                        ))}
                      </div>
                    )}
                  <button
                    type="button"
                    onClick={() => setShowRefImitatePanel((prev) => !prev)}
                    className="text-[11.5px] font-medium text-[#475569] hover:text-[#0F172A] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {showRefImitatePanel ? '收起' : '展开'}
                    {showRefImitatePanel ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {showRefImitatePanel && (
                <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC]/70 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={refNoteUrl}
                      onChange={(e) => setRefNoteUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleParseRefNoteInDraft();
                        }
                      }}
                      placeholder="粘贴小红书分享口令、短链（xhslink.com）或笔记链接"
                      className="ts-input flex-1 min-w-[220px] px-3 py-1.5 text-[12px] bg-white"
                    />
                    <button
                      type="button"
                      disabled={refNoteParsing}
                      onClick={() => void handleParseRefNoteInDraft()}
                      className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {refNoteParsing ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          解析中…
                        </>
                      ) : (
                        '解析笔记'
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRefNoteNeedManual((prev) => !prev)}
                      className="text-[11.5px] text-[#475569] hover:text-[#0F172A] cursor-pointer px-1.5 py-1"
                    >
                      {refNoteNeedManual ? '隐藏手动粘贴' : '手动粘贴正文'}
                    </button>
                  </div>

                  {refNoteError && (
                    <div className="rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11.5px] text-[#92400E]">
                      {refNoteError}
                    </div>
                  )}

                  {refNoteNeedManual && (
                    <div className="rounded-[8px] border border-[#E2E8F0] bg-white p-3 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <input
                          value={refManualTitle}
                          onChange={(e) => setRefManualTitle(e.target.value)}
                          placeholder="原笔记标题"
                          className="ts-input sm:col-span-3 px-2.5 py-1.5 text-[12px]"
                        />
                        <select
                          aria-label="原笔记类型"
                          value={refManualType}
                          onChange={(e) => {
                            const nextType = e.target.value === 'video' ? 'video' : 'normal';
                            setRefManualType(nextType);
                            setRefStandaloneFormat(
                              nextType === 'video' ? 'video_script' : 'image_post'
                            );
                          }}
                          className="ts-input px-2 py-1.5 text-[12px] bg-white"
                        >
                          <option value="normal">图文笔记</option>
                          <option value="video">视频笔记</option>
                        </select>
                      </div>
                      <textarea
                        rows={3}
                        value={refManualBody}
                        onChange={(e) => setRefManualBody(e.target.value)}
                        placeholder="粘贴对标笔记正文后，点击下方按钮仿写同风格"
                        className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                      />
                    </div>
                  )}

                  {parsedRefNote && (
                    <div className="rounded-[8px] border border-[#E2E8F0] bg-white p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="text-[12px] font-bold text-[#0F172A] truncate max-w-[340px]">
                            《{parsedRefNote.title}》
                          </span>
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#F3F5F8] text-[#475569]">
                            {parsedRefNote.type === 'video' ? '视频' : '图文'}
                          </span>
                          {refNoteFromCache ? (
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] font-medium">
                              缓存命中 · 0 消耗
                            </span>
                          ) : (
                            <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-medium">
                              {parsedRefNote.isManual ? '手动解析' : '已入全局缓存'}
                            </span>
                          )}
                        </div>
                      </div>
                      {parsedRefNote.styleBreakdown && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[#334155]">
                          <div className="rounded bg-[#F8FAFC] px-2 py-1">
                            <span className="font-semibold text-[#0F172A]">核心切口：</span>
                            {parsedRefNote.styleBreakdown.coreTopicAngle}
                          </div>
                          <div className="rounded bg-[#F8FAFC] px-2 py-1">
                            <span className="font-semibold text-[#0F172A]">标题公式：</span>
                            {parsedRefNote.styleBreakdown.titleFormula}
                          </div>
                          <div className="rounded bg-[#F8FAFC] px-2 py-1">
                            <span className="font-semibold text-[#0F172A]">开头钩子：</span>
                            {parsedRefNote.styleBreakdown.openingHook}
                          </div>
                          <div className="rounded bg-[#F8FAFC] px-2 py-1">
                            <span className="font-semibold text-[#0F172A]">段落节奏：</span>
                            {parsedRefNote.styleBreakdown.paragraphRhythm}
                          </div>
                          <div className="rounded bg-[#F8FAFC] px-2 py-1">
                            <span className="font-semibold text-[#0F172A]">语气表情：</span>
                            {parsedRefNote.styleBreakdown.toneAndEmoji}
                          </div>
                          <div className="rounded bg-[#F8FAFC] px-2 py-1">
                            <span className="font-semibold text-[#0F172A]">结尾互动：</span>
                            {parsedRefNote.styleBreakdown.endingCta}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <input
                    value={refExtraNotes}
                    onChange={(e) => setRefExtraNotes(e.target.value)}
                    placeholder="补充要点（可选，如：突出早八通勤省时、偏干敏肌实测角度）"
                    className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#475569]">
                      <span>独立稿体裁：</span>
                      <button
                        type="button"
                        onClick={() => setRefStandaloneFormat('image_post')}
                        className={`px-2 py-0.5 rounded border cursor-pointer ${
                          refStandaloneFormat === 'image_post'
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#334155] border-[#CBD5E1]'
                        }`}
                      >
                        图文
                      </button>
                      <button
                        type="button"
                        onClick={() => setRefStandaloneFormat('video_script')}
                        className={`px-2 py-0.5 rounded border cursor-pointer ${
                          refStandaloneFormat === 'video_script'
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#334155] border-[#CBD5E1]'
                        }`}
                      >
                        口播脚本
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {editingPost && (
                        <button
                          type="button"
                          disabled={refNoteGenerating !== 'idle'}
                          onClick={() => void handleGenerateFromRefNote('append_candidate')}
                          className="ts-btn-primary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          {refNoteGenerating === 'append_candidate' ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              生成候选中…
                            </>
                          ) : (
                            '追加为当前稿风格候选'
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={refNoteGenerating !== 'idle'}
                        onClick={() => void handleGenerateFromRefNote('standalone')}
                        className="ts-btn-accent px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {refNoteGenerating === 'standalone' ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            直出草稿中…
                          </>
                        ) : (
                          '无任务直出独立草稿'
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Multi-Style Candidate Switcher (Live-linked to right-hand 1:1 Xiaohongshu preview) */}
            {editingPost &&
              (editingPost.candidateGenerationStatus === 'generating' ||
                (editingPost.styleCandidates?.length || 0) >= 1) && (
                <section className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#E11D48]" />
                        风格候选筛选（{(editingPost.styleCandidates || []).length} 个 · 点击秒切右侧 1:1 效果）
                      </span>
                      {editingPost.candidateGenerationStatus === 'generating' && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] animate-pulse">
                          DeepSeek V4 Pro 正在基于风格知识库并发生成…
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-[#64748B]">已生成并锁定，不支持重新生成</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(editingPost.styleCandidates || []).map((cand, idx) => {
                      const isPreviewing = previewingCandidateId === cand.id;
                      const isSelected = editingPost.selectedCandidateId === cand.id;
                      return (
                        <div
                          key={cand.id}
                          onClick={() => handlePreviewStyleCandidate(cand.id)}
                          className={`rounded-[7px] border p-2.5 cursor-pointer transition-colors space-y-1.5 ${
                            isPreviewing
                              ? 'bg-white border-[#E11D48] ring-1 ring-[#E11D48]/30'
                              : 'bg-white border-[#E2E8F0] hover:border-[#94A3B8]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-[12px] font-bold text-[#0F172A]">
                              候选 {idx + 1} · {cand.styleLabel}
                            </span>
                            <div className="flex flex-wrap items-center gap-1">
                              {cand.kind === 'ai_fusion' && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#FFFBEB] text-[#92400E] font-semibold">
                                  AI 综合融合
                                </span>
                              )}
                              {cand.kind === 'reference_note_style' && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#EFF6FF] text-[#1D4ED8] font-semibold">
                                  单篇仿写
                                </span>
                              )}
                              {typeof cand.originalityScore === 'number' && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#F3F5F8] text-[#334155] font-num">
                                  原创度 {cand.originalityScore}%
                                </span>
                              )}
                              {(cand.complianceReplacements?.length || 0) > 0 && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#ECFDF5] text-[#065F46]">
                                  自动替换 {cand.complianceReplacements!.length} 处
                                </span>
                              )}
                              {cand.knowledgeHit && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#ECFDF5] text-[#065F46]">
                                  知识库
                                </span>
                              )}
                              {isSelected && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#FFF1F2] text-[#BE123C] font-semibold">
                                  当前选用
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-[12px] font-semibold text-[#334155] truncate">
                            {cand.title}
                          </div>
                          <div className="text-[11px] text-[#64748B] line-clamp-2 leading-snug">
                            {cand.body}
                          </div>
                          {cand.styleBreakdown && (
                            <div className="pt-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedCandidateBreakdownIds((prev) => ({
                                    ...prev,
                                    [cand.id]: !prev[cand.id],
                                  }));
                                }}
                                className="text-[10.5px] text-[#475569] hover:text-[#0F172A] inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                {expandedCandidateBreakdownIds[cand.id] ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                                6维风格拆解
                              </button>
                              {expandedCandidateBreakdownIds[cand.id] && (
                                <div className="mt-1 rounded bg-[#F8FAFC] border border-[#E2E8F0] p-2 space-y-0.5 text-[10.5px] text-[#334155]">
                                  <div>切口：{cand.styleBreakdown.coreTopicAngle}</div>
                                  <div>标题：{cand.styleBreakdown.titleFormula}</div>
                                  <div>钩子：{cand.styleBreakdown.openingHook}</div>
                                  <div>节奏：{cand.styleBreakdown.paragraphRhythm}</div>
                                  <div>语气：{cand.styleBreakdown.toneAndEmoji}</div>
                                  <div>结尾：{cand.styleBreakdown.endingCta}</div>
                                </div>
                              )}
                            </div>
                          )}
                          {cand.harnessReport && (
                            <div className="pt-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedHarnessIds((prev) => ({
                                    ...prev,
                                    [cand.id]: !prev[cand.id],
                                  }));
                                }}
                                className={`text-[10.5px] font-semibold px-2 py-0.5 rounded inline-flex items-center gap-1 cursor-pointer ${
                                  cand.harnessReport.overall === 'warn'
                                    ? 'bg-[#FFFBEB] text-[#92400E] border border-[#FCD34D]'
                                    : 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                                }`}
                              >
                                {cand.harnessReport.summary}
                                {expandedHarnessIds[cand.id] ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                              </button>
                              {expandedHarnessIds[cand.id] && (
                                <div className="mt-1 rounded bg-[#F8FAFC] border border-[#E2E8F0] p-2 space-y-0.5 text-[10.5px] text-[#334155]">
                                  {cand.harnessReport.checks.map((ck) => (
                                    <div key={ck.id} className="flex items-start justify-between gap-2">
                                      <span className="font-semibold shrink-0">
                                        {ck.status === 'warn' ? '⚠' : ck.status === 'repaired' ? '↻' : '✓'} {ck.label}
                                      </span>
                                      <span className="text-right text-[#64748B]">{ck.detail}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                          {cand.visualItems?.some((v) => v.isAiGenerated) && (
                            <div className="text-[10.5px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded px-1.5 py-0.5">
                              含 AI 生成图 · 请一眼核对无畸变（图面无水印）
                            </div>
                          )}
                          <div className="flex items-center justify-between pt-1">
                            <span className="text-[10.5px] text-[#94A3B8]">
                              {cand.generatedBy === 'llm' ? '大模型生成' : '规则兜底草稿'}
                            </span>
                            {!isSelected && (
                              <button
                                type="button"
                                disabled={selectingCandidateId === cand.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectStyleCandidate(cand.id);
                                }}
                                className="px-2 py-0.5 rounded bg-[#0F172A] text-white text-[11px] font-medium cursor-pointer hover:bg-[#1E293B] disabled:opacity-50"
                              >
                                {selectingCandidateId === cand.id ? '选用中…' : '选用此候选'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

            {/* v5.0 Comment Flywheel Quick Copy */}
            {(() => {
              const previewCand = (editingPost?.styleCandidates || []).find(
                (c) => c.id === previewingCandidateId
              );
              const fw = previewCand?.commentFlywheel || editingPost?.commentFlywheel;
              if (!fw?.pinnedComment) return null;
              return (
                <section className="rounded-[8px] border border-[#E2E8F0] bg-white p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold text-[#0F172A]">
                      评论区飞轮资产（1 楼置顶首评 + 3 条秒回预案）
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(fw.pinnedComment);
                        onNotify('已复制 1 楼置顶首评');
                      }}
                      className="text-[11px] font-semibold text-[#E11D48] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      复制首评
                    </button>
                  </div>
                  <div className="rounded bg-[#F8FAFC] px-2.5 py-1.5 text-[11.5px] text-[#334155]">
                    {fw.pinnedComment}
                  </div>
                  {fw.quickReplies?.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                      {fw.quickReplies.slice(0, 3).map((qr, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(qr.reply);
                            onNotify(`已复制第 ${idx + 1} 条秒回预案`);
                          }}
                          className="text-left rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] px-2 py-1.5 text-[11px] cursor-pointer space-y-0.5"
                        >
                          <div className="text-[#64748B] truncate">问：{qr.question}</div>
                          <div className="text-[#0F172A] line-clamp-2">答：{qr.reply}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            })()}

            {/* AI 局部重写指令栏 */}
            {editingPost && (
              <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 flex flex-wrap items-center gap-2">
                <span className="text-[11.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1 shrink-0">
                  <Wand2 className="w-3.5 h-3.5 text-[#E11D48]" />
                  AI 局部改写
                </span>
                <select
                  aria-label="选择改写范围"
                  value={rewriteSection}
                  onChange={(e) => setRewriteSection(e.target.value as typeof rewriteSection)}
                  className="ts-input px-2 py-1 text-[11.5px] bg-white"
                >
                  <option value="body">仅正文</option>
                  <option value="title">仅标题</option>
                  {contentFormat === 'video_script' && (
                    <option value="video_script">仅口播脚本</option>
                  )}
                  <option value="all">整篇润色</option>
                </select>
                <input
                  value={rewriteInstruction}
                  onChange={(e) => setRewriteInstruction(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAiRewriteSection();
                    }
                  }}
                  placeholder="一句指令，如：更像朋友聊天、少点广告感、开头更有反差"
                  className="ts-input flex-1 min-w-[180px] px-2.5 py-1 text-[12px] bg-white"
                />
                <button
                  type="button"
                  disabled={rewritingAi}
                  onClick={handleAiRewriteSection}
                  className="ts-btn-primary px-3 py-1 text-[11.5px] cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {rewritingAi ? '改写中...' : '执行改写'}
                </button>
              </div>
            )}

            {/* v5.5.0 Instruction Revision History & AI Content Researcher Draft Toggles */}
            {editingPost &&
              ((editingPost.aiRevisionHistory?.length || 0) > 0 ||
                Boolean(editingPost.aiContentMaterial?.fullResearchText) ||
                Boolean(editingPost.visualStoryboard?.directorRationale)) && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {(editingPost.aiRevisionHistory?.length || 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowRevisionHistory((v) => !v)}
                        className="px-2.5 py-1 rounded-full bg-white border border-[#CBD5E1] text-[#334155] font-medium cursor-pointer hover:bg-[#F1F5F9]"
                      >
                        {showRevisionHistory ? '收起' : '查看'}已记录 {editingPost.aiRevisionHistory!.length} 次指令留痕
                      </button>
                    )}
                    {editingPost.aiContentMaterial?.fullResearchText && (
                      <button
                        type="button"
                        onClick={() => setShowResearchMaterial((v) => !v)}
                        className="px-2.5 py-1 rounded-full bg-[#EEF2FF] border border-[#C7D2FE] text-[#3730A3] font-medium cursor-pointer hover:bg-[#E0E7FF]"
                      >
                        {showResearchMaterial ? '收起' : '查看'} AI 内容研究员底稿（v{editingPost.aiContentMaterial.version} · {[...editingPost.aiContentMaterial.fullResearchText].length}字）
                      </button>
                    )}
                    {editingPost.visualStoryboard?.directorRationale && (
                      <span className="text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1 rounded-full">
                        导演分镜：{editingPost.visualStoryboard.directorRationale}
                      </span>
                    )}
                  </div>
                  {showRevisionHistory && (editingPost.aiRevisionHistory?.length || 0) > 0 && (
                    <div className="rounded-[8px] border border-[#E2E8F0] bg-white p-3 space-y-1.5 max-h-48 overflow-y-auto">
                      {editingPost.aiRevisionHistory!
                        .slice()
                        .reverse()
                        .map((entry) => (
                          <div
                            key={entry.id}
                            className="text-[11px] text-[#334155] border-b border-[#F1F5F9] last:border-b-0 pb-1.5 last:pb-0 flex flex-wrap items-center gap-1.5"
                          >
                            <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] text-[#0F172A] font-semibold">
                              {entry.agentName || 'AI 笔记主笔'}
                            </span>
                            <span className="font-num text-[#64748B]">{entry.at}</span>
                            <span className="text-[#475569]">{entry.actor}</span>
                            <span className="text-[#0F172A] font-medium">「{entry.instruction}」</span>
                            <span className="text-[#94A3B8]">
                              ({entry.rewrittenBy}
                              {entry.nextBodyLen ? ` · ${entry.prevBodyLen || 0}→${entry.nextBodyLen}字` : ''})
                            </span>
                          </div>
                        ))}
                    </div>
                  )}
                  {showResearchMaterial && editingPost.aiContentMaterial?.fullResearchText && (
                    <div className="rounded-[8px] border border-[#C7D2FE] bg-[#EEF2FF]/50 p-3 space-y-2 max-h-60 overflow-y-auto text-[11.5px] text-[#1E293B] leading-relaxed">
                      <div className="font-semibold text-[#312E81]">
                        核心结论：{editingPost.aiContentMaterial.summary}
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-[#334155]">
                        {editingPost.aiContentMaterial.fullResearchText}
                      </pre>
                    </div>
                  )}
                </div>
              )}

            <div className="ts-surface p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#0F172A]">
                  配图 1–4 排布（小程序按此顺序展示与存相册）
                </span>
                <label className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-[#E11D48]" />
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
                <div className="text-[12px] text-[#475569] bg-white p-4 rounded border border-dashed border-[var(--line)] text-center">
                  当前暂无配图：可点击上方「本地上传配图」，或从下方过审素材中点选
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {orderedImageUrls.map((url, idx) => {
                    const previewCand = (editingPost?.styleCandidates || []).find(
                      (c) => c.id === previewingCandidateId
                    );
                    const visList =
                      previewCand?.visualItems && previewCand.visualItems.length > 0
                        ? previewCand.visualItems
                        : editingPost?.visualItems || [];
                    const visMeta = visList.find((v) => v.url === url);
                    return (
                    <div
                      key={`${url}-${idx}`}
                      className="bg-white rounded-lg border border-[var(--line)] overflow-hidden flex flex-col"
                    >
                      <div
                        onClick={() => setPreviewSlideIndex(idx)}
                        title="点击在右侧小红书 1:1 预览中查看此图"
                        className={`relative aspect-[3/4] bg-[#F3F5F8] cursor-pointer ${
                          previewSlideIndex === idx ? 'ring-2 ring-inset ring-[#E11D48]' : ''
                        }`}
                      >
                        <img src={url} alt={`图 ${idx + 1}`} className="w-full h-full object-cover" />
                        <span
                          className={`absolute top-1.5 left-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                            idx === 0 ? 'bg-[#E11D48] text-white' : 'bg-[#0F172A]/80 text-white'
                          }`}
                        >
                          {idx === 0 ? '图 1 首图' : `图 ${idx + 1}`}
                        </span>
                        {visMeta?.templateId && (
                          <span className="absolute bottom-1.5 left-1.5 text-[9.5px] font-medium px-1.5 py-0.5 rounded bg-black/65 text-white">
                            {VISUAL_SKIN_LABEL[visMeta.templateId] || visMeta.templateId}
                          </span>
                        )}
                        {editingPost && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewSlideIndex(idx);
                              setSelectedSlideForTune(selectedSlideForTune === idx ? null : idx);
                            }}
                            className="absolute top-1.5 right-1.5 text-[9.5px] font-semibold px-1.5 py-0.5 rounded bg-white/95 text-[#1E1B4B] border border-[#C7D2FE] shadow-sm cursor-pointer hover:bg-[#EEF2FF]"
                          >
                            调这张图
                          </button>
                        )}
                      </div>
                      {visMeta?.isAiGenerated && (
                        <div className="bg-[#FFFBEB] border-t border-[#FDE68A] px-2 py-1 text-[10px] font-semibold text-[#92400E] text-center">
                          AI 生成图 · 请一眼核对
                        </div>
                      )}
                      <div className="flex items-center justify-between px-1.5 py-1 bg-white border-t border-[var(--line)]">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveImage(idx, -1)}
                          title="前移"
                          className="p-1 text-[#334155] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => moveImage(idx, 'first')}
                            className="text-[10px] text-[#E11D48] font-medium cursor-pointer"
                          >
                            设首图
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={idx === orderedImageUrls.length - 1}
                          onClick={() => moveImage(idx, 1)}
                          title="后移"
                          className="p-1 text-[#334155] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveImage(idx, 'remove')}
                          title="删除"
                          className="p-1 text-[#BE123C] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}

              {editingPost && selectedSlideForTune !== null && orderedImageUrls[selectedSlideForTune] && (() => {
                const targetVis = (editingPost.visualItems || [])[selectedSlideForTune] || null;
                return (
                  <div className="rounded-[8px] border border-[#FBCFE8] bg-[#FFF1F2]/45 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[#9F1239]">
                          AI 视觉导演 · 单图微调（图 {selectedSlideForTune + 1}）
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white border border-[#FECDD3] text-[#881337] text-[10.5px]">
                          当前皮肤：{VISUAL_SKIN_LABEL[targetVis?.templateId || 'none'] || targetVis?.templateId || '实拍原图'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedSlideForTune(null)}
                        className="text-[11px] text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                      >
                        关闭
                      </button>
                    </div>
                    {targetVis?.directorReason && (
                      <div className="text-[11px] text-[#475569]">
                        导演思路：{targetVis.directorReason}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { id: 'apple_notes_rich', label: '苹果备忘录' },
                        { id: 'three_col_formula', label: '三栏公式' },
                        { id: 'red_black_ingredient', label: '红黑成分' },
                        { id: 'equal_quad_grid', label: '四宫格' },
                        { id: 'provocation_poster', label: '大字报' },
                        { id: 'raw_only', label: '纯实拍原图' },
                      ].map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          disabled={revisingSlide}
                          onClick={() =>
                            handleReviseVisualSlide(selectedSlideForTune, { templateId: chip.id })
                          }
                          className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer disabled:opacity-50 ${
                            targetVis?.templateId === chip.id ||
                            (chip.id === 'raw_only' && targetVis?.source === 'raw_photo')
                              ? 'bg-[#E11D48] text-white border-[#E11D48]'
                              : 'bg-white text-[#334155] border-[#E2E8F0] hover:border-[#F43F5E]'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={slideTuneInstruction}
                        onChange={(e) => setSlideTuneInstruction(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && slideTuneInstruction.trim()) {
                            e.preventDefault();
                            handleReviseVisualSlide(selectedSlideForTune);
                          }
                        }}
                        placeholder="告诉 AI 视觉导演怎么改这张图，如：改成苹果备忘录格式并嵌进实拍图、把三种酸标黄..."
                        className="ts-input flex-1 min-w-[200px] px-2.5 py-1.5 text-[11.5px] bg-white"
                      />
                      <button
                        type="button"
                        disabled={revisingSlide || !slideTuneInstruction.trim()}
                        onClick={() => handleReviseVisualSlide(selectedSlideForTune)}
                        className="ts-btn-primary px-3 py-1.5 text-[11.5px] cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {revisingSlide ? '重调中…' : '重调这张图'}
                      </button>
                    </div>
                    {Array.isArray(targetVis?.revisionHistory) && targetVis!.revisionHistory!.length > 0 && (
                      <div className="text-[10.5px] text-[#64748B] space-y-0.5 pt-1 border-t border-[#FECDD3]/60">
                        {targetVis!.revisionHistory!.slice(-3).reverse().map((r) => (
                          <div key={r.id}>
                            {r.at} · {r.actor}：{r.instruction}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {approvedAssetsForXhsCreator.length > 0 && (
                <div className="pt-1 space-y-1.5">
                  <div className="text-[11px] text-[#475569]">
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
                            inUse ? 'border-[#E11D48]' : 'border-transparent'
                          }`}
                        >
                          <img src={url} alt="过审素材" className="w-14 h-14 object-cover" />
                          {inUse && (
                            <span className="absolute bottom-0 inset-x-0 bg-[#E11D48]/90 text-white text-[9px] text-center">
                              已排入
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-[12px] text-[#475569] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rerenderCover}
                    onChange={(e) => setRerenderCover(e.target.checked)}
                  />
                  <span>保存时用当前图 1 自动合成小红书大字封面（不勾选则 100% 保留干净实拍原图）</span>
                </label>
                {editingPost?.rawCoverImageUrl &&
                  orderedImageUrls[0] !== editingPost.rawCoverImageUrl && (
                    <button
                      type="button"
                      disabled={savingXhs}
                      onClick={handleRestoreRawCover}
                      className="ts-btn-secondary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      恢复原图首图
                    </button>
                  )}
              </div>

              {rerenderCover && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#475569] mb-1">
                      首图视觉皮肤
                    </label>
                    <select
                      value={coverTemplateId}
                      onChange={(e) => setCoverTemplateId(e.target.value)}
                      className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                    >
                      <option value="apple_notes_rich">苹果备忘录 · 图文混排</option>
                      <option value="ios_memo_grey">无顶栏备忘录灰卡</option>
                      <option value="three_col_formula">三栏公式卡</option>
                      <option value="red_black_ingredient">红黑成分封面</option>
                      <option value="equal_quad_grid">等大四宫格</option>
                      <option value="provocation_poster">挑事大字报</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[#475569] mb-1">
                      封面大字文案（用 / 分行，留空则按标题自动分行）
                    </label>
                    <input
                      value={xhsCoverHeadline}
                      onChange={(e) => setXhsCoverHeadline(e.target.value)}
                      placeholder="如：油痘肌实测 / 精简 2 步稳状态 / 真实自用"
                      className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[12px] text-[#475569]">
                  小红书标题（小红书官方硬上限 20 字）
                </label>
                <span
                  className={`text-[12px] font-num font-semibold ${
                    isXhsTitleTooLong
                      ? 'text-[#BE123C]'
                      : xhsTitleCharCount >= 18
                        ? 'text-[#92400E]'
                        : 'text-[#475569]'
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
                  isXhsTitleTooLong ? 'border-[#BE123C] bg-[#FFF1F2]' : ''
                }`}
              />
              {isXhsTitleTooLong && (
                <div className="text-[11px] text-[#BE123C] mt-1 font-medium">
                  已超出小红书 20 字标题上限 {xhsTitleCharCount - 20} 字，请精简后再确认下发（以免博主粘贴被截断）
                </div>
              )}
            </div>

            {activeComplianceReplacements.length > 0 && (
              <div className="rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#065F46]">
                <span className="leading-snug">
                  <strong>
                    已自动安全替换{' '}
                    {activeComplianceReplacements.reduce((s, r) => s + Number(r.count || 1), 0)} 处
                  </strong>
                  （
                  {activeComplianceReplacements
                    .slice(0, 5)
                    .map((r) => `${r.word}→${r.replacement || '删除'}`)
                    .join('、')}
                  {activeComplianceReplacements.length > 5 ? '…' : ''}）
                </span>
                {canManageForbiddenWords && (
                  <button
                    type="button"
                    onClick={() => setShowForbiddenDictModal(true)}
                    className="text-[11px] font-semibold text-[#065F46] underline cursor-pointer shrink-0"
                  >
                    管理替换词表
                  </button>
                )}
              </div>
            )}

            {detectedXhsRiskWords.length > 0 ? (
              <div className="rounded-[6px] bg-[#FFFBEB] border border-[#FCD34D] px-3 py-2.5 flex flex-wrap items-start justify-between gap-2 text-[12px] text-[#92400E]">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                  <div className="space-y-0.5">
                    <div>
                      <span className="font-semibold">小红书高频限流/违规词提醒：</span>
                      正文或标题命中「{detectedXhsRiskWords.join('、')}」（#标签与商单必带词已豁免）。
                    </div>
                    {detectedXhsRiskDetails.some((d) => d.replacement) && (
                      <div className="text-[11px] text-[#B45309]">
                        建议替换：
                        {detectedXhsRiskDetails
                          .slice(0, 6)
                          .map((d) => `${d.word}→${d.replacement || '删除'}`)
                          .join('、')}
                        {detectedXhsRiskDetails.length > 6 ? '…' : ''}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={replacingForbidden}
                    onClick={() => void handleReplaceForbiddenWords()}
                    className="px-2.5 py-1 rounded-[5px] bg-[#0F172A] text-white text-[11.5px] font-semibold hover:bg-[#1E293B] cursor-pointer disabled:opacity-50"
                  >
                    {replacingForbidden ? '替换中…' : '一键安全替换'}
                  </button>
                  {canManageForbiddenWords && (
                    <button
                      type="button"
                      onClick={() => setShowForbiddenDictModal(true)}
                      className="px-2 py-1 rounded-[5px] bg-white border border-[#FCD34D] text-[#92400E] text-[11.5px] font-medium hover:bg-[#FEF3C7] cursor-pointer"
                    >
                      管理替换词表
                    </button>
                  )}
                </div>
              </div>
            ) : xhsTitle.trim() || xhsBody.trim() ? (
              <div className="rounded-[6px] bg-[#ECFDF5] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#065F46]">
                <span className="font-medium">违规词自检通过，未命中常见医疗/绝对化限流词</span>
                <div className="flex items-center gap-2">
                  {canManageForbiddenWords && (
                    <button
                      type="button"
                      onClick={() => setShowForbiddenDictModal(true)}
                      className="text-[11px] font-medium text-[#065F46] underline cursor-pointer"
                    >
                      管理替换词表
                    </button>
                  )}
                  <span className="font-num text-[11px]">实时扫描</span>
                </div>
              </div>
            ) : null}

            <div>
              <label className="block text-[12px] text-[#475569] mb-1">小红书正文</label>
              <textarea
                rows={6}
                value={xhsBody}
                onChange={(e) => {
                  const val = e.target.value;
                  setXhsBody(val);
                  if (!val.trim()) {
                    setLatestManualReplacements(null);
                    setDismissedComplianceBanner(true);
                  } else {
                    setDismissedComplianceBanner(false);
                  }
                }}
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>

            <div>
              <label className="block text-[12px] text-[#475569] mb-1">话题标签（空格分隔）</label>
              <input
                value={xhsTagsText}
                onChange={(e) => setXhsTagsText(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>

            {(() => {
              const isReleased =
                Boolean(editingPost) &&
                (editingPost!.publishStatus === 'ready' ||
                  editingPost!.publishStatus === 'claimed' ||
                  editingPost!.publishStatus === 'monitored_published');
              const isPostDirty =
                Boolean(editingPost) &&
                (xhsTitle.trim() !== String(editingPost!.title || '').trim() ||
                  xhsBody.trim() !== String(editingPost!.body || editingPost!.writingGuide || '').trim() ||
                  xhsTagsText.trim() !== (editingPost!.tags || []).join(' ').trim() ||
                  JSON.stringify(orderedImageUrls) !==
                    JSON.stringify(Array.isArray(editingPost!.imageUrls) ? editingPost!.imageUrls : []) ||
                  contentFormat !== (editingPost!.contentFormat === 'video_script' ? 'video_script' : 'image_post'));
              if (isReleased && editingPost) {
                return (
                  <div className="space-y-2 pt-1">
                    <div className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-[12px] text-[#065F46] flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        {editingPost.publishStatus === 'monitored_published'
                          ? '该篇笔记博主已核销发布 ✓'
                          : editingPost.publishStatus === 'claimed'
                            ? '该篇笔记已下发且博主已领取 ✓'
                            : '该篇笔记已确认并下发至博主端 ✓'}
                      </span>
                      <span className="text-[11px] text-[#047857] font-num">
                        {editingPost.confirmedAt || editingPost.updatedAt}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {editingPost.publishStatus === 'ready' ? (
                        <button
                          type="button"
                          disabled={savingXhs}
                          onClick={() => handleRecallPost(editingPost)}
                          className="ts-btn-secondary py-2.5 text-[13px] cursor-pointer"
                        >
                          撤回为待确认草稿
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="ts-btn-secondary py-2.5 text-[13px] opacity-60 cursor-default"
                        >
                          {editingPost.publishStatus === 'monitored_published'
                            ? '已核销发布 · 不可撤回'
                            : '博主已领取 · 不可撤回'}
                        </button>
                      )}
                      {isPostDirty ? (
                        <button
                          type="button"
                          disabled={savingXhs || isXhsTitleTooLong || Boolean(liveAdCompliance?.hitForbiddenWords.length)}
                          onClick={() => handleSaveXhsPost('ready')}
                          className="ts-btn-accent py-2.5 text-[13px] cursor-pointer disabled:opacity-50"
                        >
                          {savingXhs ? '正在同步更新...' : '保存修改并同步至博主端'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="py-2.5 px-3 rounded-[6px] bg-[#059669] text-white text-[13px] font-semibold cursor-default opacity-90"
                        >
                          {editingPost.publishStatus === 'monitored_published'
                            ? '博主已核销发布 ✓'
                            : editingPost.publishStatus === 'claimed'
                              ? '博主已领取待发布 ✓'
                              : '已下发至博主端 ✓'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              }
              return (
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
                    disabled={savingXhs || isXhsTitleTooLong || Boolean(liveAdCompliance?.hitForbiddenWords.length)}
                    onClick={() => handleSaveXhsPost('ready')}
                    className="ts-btn-accent py-2.5 text-[13px] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {savingXhs
                      ? '正在保存下发...'
                      : liveAdCompliance?.hitForbiddenWords.length
                        ? '商单命中禁词 · 请先修改'
                        : isXhsTitleTooLong
                          ? '标题超 20 字 · 请先精简'
                          : '确认并一键下发至博主端（同步企微通知）'}
                  </button>
                </div>
              );
            })()}
          </div>

          <div className="lg:col-span-5 lg:sticky lg:top-[60px] rounded-[8px] border border-[#E2E8F0] bg-[#E9EDF2] p-3.5 flex flex-col items-center gap-2.5">
            <XhsOneToOnePreview
              theme="saas"
              authorName={creatorMap[activeXhsCreatorId]?.name || '博主'}
              authorHandle={creatorMap[activeXhsCreatorId]?.xhsHandle}
              avatarText={creatorMap[activeXhsCreatorId]?.avatarText}
              niche={creatorMap[activeXhsCreatorId]?.niche}
              title={xhsTitle}
              body={xhsBody}
              tags={xhsTagsText.split(/[\s,，]+/).filter(Boolean)}
              imageUrls={orderedImageUrls}
              contentFormat={contentFormat}
              videoScript={contentFormat === 'video_script' ? videoScript : null}
              activeSlideIndex={previewSlideIndex}
              onSlideChange={setPreviewSlideIndex}
              onZoomImage={onZoomImage}
              coverHeadlineOverlay={rerenderCover ? xhsCoverHeadline : ''}
              statusBadge="实时联动"
              footerNote={
                <div className="text-[11px] text-[#475569] text-center">
                  左侧任意修改标题、正文、封面大字或调序，右侧手机预览实时同步
                </div>
              }
            />
          </div>
        </div>

        <div className="ts-card p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <h3 className="text-[15px] font-semibold text-[#0F172A]">
              笔记流转与核销复盘（{filteredXhsPosts.length}）
            </h3>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setFilterByActiveCreator((v) => !v)}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                  filterByActiveCreator
                    ? 'bg-[#FFF1F2] text-[#BE123C] border-[#FECACA]'
                    : 'bg-white text-[#475569] border-[#E2E8F0]'
                }`}
              >
                仅看当前博主({creatorPosts.length})
              </button>
              {[
                { k: 'today_pending', label: `今日待确认(${todayPendingConfirmCount})` },
                { k: 'planned', label: `已立项(${plannedCount})` },
                { k: 'client_reviewing', label: `待客户审稿(${clientReviewingCount})` },
                { k: 'client_approved', label: `客户过稿(${clientApprovedCount})` },
                { k: 'needs_revision', label: `需修改(${needsRevisionCount})` },
                { k: 'pending_confirm', label: `全部待确认(${pendingConfirmCount})` },
                { k: 'today_all', label: `今日全部(${todayAllPostsCount})` },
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
                      ? 'bg-[#0F172A] text-white'
                      : 'bg-[#F3F5F8] text-[#475569]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {filteredXhsPosts.length === 0 ? (
            <div className="text-[12.5px] text-[#64748B] bg-[#F3F5F8] border border-dashed border-[#E2E8F0] rounded-[6px] p-6 text-center">
              当前筛选条件下暂无笔记，可切换上方筛选条件或取消「仅看当前博主」。
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 max-h-[680px] overflow-y-auto thin-scroll pr-1">
              {filteredXhsPosts.map((post) => {
                const c = creatorMap[post.creatorId];
                const isPending = post.publishStatus === 'pending_confirm';
                const isPlanned = post.publishStatus === 'planned';
                const isClientReviewing = post.publishStatus === 'client_reviewing';
                const isClientApproved = post.publishStatus === 'client_approved';
                const isClaimed = post.publishStatus === 'claimed';
                const isPublished = post.publishStatus === 'monitored_published';
                const { tasks: postLinkedTasks, missingTaskIds: postMissingIds } =
                  resolveLinkedTasksForPost(post, microTasks);
                const firstTask = postLinkedTasks[0] || null;
                return (
                  <div
                    key={post.id}
                    className={`ts-surface p-4 space-y-2.5 ${
                      editingPostId === post.id ? 'ring-2 ring-[#E11D48]' : ''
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
                          <div className="text-[14px] font-semibold text-[#0F172A] leading-snug">
                            {post.isAd && (
                              <span className="inline-block mr-1.5 text-[10px] px-1.5 py-0.5 rounded bg-[#E11D48] text-white font-semibold align-middle">
                                商单
                              </span>
                            )}
                            {post.contentFormat === 'video_script' && (
                              <span className="inline-block mr-1.5 text-[10px] px-1.5 py-0.5 rounded bg-[#0F172A] text-white font-semibold align-middle">
                                口播
                              </span>
                            )}
                            {post.title}
                          </div>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 font-medium ${
                              isPublished || isClientApproved
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : isClaimed || isPlanned
                                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                  : isPending
                                    ? 'bg-[#FFF1F2] text-[#BE123C]'
                                    : isClientReviewing
                                      ? 'bg-[#FEF3C7] text-[#92400E]'
                                      : 'bg-[#FFFBEB] text-[#92400E]'
                            }`}
                          >
                            {isPublished
                              ? '已核销发布'
                              : isClaimed
                                ? '博主已领取'
                                : isPlanned
                                  ? '已立项待素材'
                                  : isClientReviewing
                                    ? '待客户审稿'
                                    : isClientApproved
                                      ? '客户已过稿'
                                      : isPending
                                        ? post.opsReview?.decision === 'needs_revision'
                                          ? '需修改(已留语音/意见)'
                                          : 'AI待确认(博主不可见)'
                                        : '已下发 · 待领取'}
                          </span>
                        </div>

                        <div className="text-[12px] text-[#475569]">
                          博主：{c?.name || post.creatorId}（{c?.xhsHandle || ''}
                          {c?.xhsAccountId ? ` · 号:${c.xhsAccountId}` : ''}）·{' '}
                          <span className="font-num">{post.dateStr}</span> ·{' '}
                          {post.imageUrls?.length || 0} 图
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {firstTask ? (
                            <button
                              type="button"
                              onClick={() => onOpenTaskInCenter?.(firstTask)}
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] text-[#BE123C] border border-[#FECACA] font-medium cursor-pointer hover:bg-[#FFE4E6]"
                            >
                              <Link2 className="w-3 h-3" />
                              关联任务：第 {firstTask.seqNo} 题 ·{' '}
                              {firstTask.title.slice(0, 14)}
                              {firstTask.title.length > 14 ? '…' : ''}
                              {postLinkedTasks.length > 1
                                ? ` 等${postLinkedTasks.length}题`
                                : ''}
                            </button>
                          ) : postMissingIds.length > 0 ? (
                            <span className="font-num text-[11px] px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] text-[#92400E]">
                              关联任务已归档（{postMissingIds.length}）
                            </span>
                          ) : (
                            <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] text-[#64748B]">
                              独立笔记 · 未关联任务
                            </span>
                          )}
                        </div>

                        <div className="text-[11px] text-[#475569] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {post.claimedAt
                            ? `领取于 ${post.claimedAt}`
                            : post.confirmedAt
                              ? `确认下发于 ${post.confirmedAt}`
                              : `AI 生成于 ${post.aiGeneratedAt || post.updatedAt}`}
                        </div>
                      </div>
                    </div>

                    {post.opsReview && (
                      <div
                        className={`text-[12px] px-3 py-2 rounded space-y-1.5 ${
                          post.opsReview.decision === 'needs_revision'
                            ? 'bg-[#FFF1F2] text-[#991B1B] border border-[#FECACA]'
                            : 'bg-[#ECFDF5] text-[#065F46]'
                        }`}
                      >
                        <div className="font-semibold">
                          {post.opsReview.source === 'miniprogram' ? '小程序审稿' : '审稿意见'}（
                          {post.opsReview.reviewerName || '运营'}）：
                          {post.opsReview.aiStructured?.headline ||
                            post.reviewNote ||
                            '已附原声语音'}
                        </div>
                        {(post.opsReview.aiStructured?.aiTracePoints?.length || 0) > 0 && (
                          <div className="text-[11px]">
                            AI 痕迹：{post.opsReview.aiStructured?.aiTracePoints.join('；')}
                          </div>
                        )}
                        {(post.opsReview.aiStructured?.actionItems?.length || 0) > 0 && (
                          <div className="text-[11px] text-[#0F172A]">
                            修改建议：{post.opsReview.aiStructured?.actionItems.join('；')}
                          </div>
                        )}
                        {post.opsReview.rawTranscript && (
                          <div className="text-[11px] text-[#475569]">
                            语音原话：「{post.opsReview.rawTranscript}」
                          </div>
                        )}
                        {post.opsReview.feedbackAudioUrl && (
                          <audio
                            controls
                            preload="none"
                            src={post.opsReview.feedbackAudioUrl}
                            className="h-8 max-w-full"
                          />
                        )}
                      </div>
                    )}
                    {!post.opsReview && post.reviewNote && (
                      <div className="text-[12px] bg-[#ECFDF5] text-[#065F46] px-3 py-1.5 rounded">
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
                      {post.publishStatus === 'ready' && (
                        <button
                          type="button"
                          onClick={() => handleRecallPost(post)}
                          className="ts-btn-secondary px-2.5 py-1.5 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          撤回下发
                        </button>
                      )}
                    </div>

                    {!isPending && !isPlanned && !isClientReviewing && (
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
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#065F46] font-medium cursor-pointer"
                        >
                          {isPublished ? '更新复盘备注' : '核销已发布 + 记复盘'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {duplicateDialog && (
          <div
            className="fixed inset-0 z-50 bg-[#0F172A]/45 modal-backdrop-contain flex items-center justify-center p-4"
            onClick={() => setDuplicateDialog(null)}
          >
            <div
              className="bg-white rounded-[10px] border border-[#E2E8F0] shadow-2xl w-full max-w-md p-5 space-y-4 modal-panel-contain"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="space-y-1.5">
                <h3 className="text-[16px] font-semibold text-[#0F172A]">
                  该博主今日已有 1 篇未发布笔记
                </h3>
                <p className="text-[13px] text-[#475569] leading-relaxed">
                  已有稿件：<strong className="text-[#0F172A]">《{duplicateDialog.existingTitle}》</strong>
                  <br />
                  请选择处理方式（按 Esc 或点「取消」不会改动任何数据）：
                </p>
              </div>
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => executeSaveXhsPost(duplicateDialog.targetStatus, true)}
                  className="ts-btn-accent w-full py-2.5 text-[13px] cursor-pointer"
                >
                  另起一篇全新独立笔记（保留原稿）
                </button>
                <button
                  type="button"
                  onClick={() => executeSaveXhsPost(duplicateDialog.targetStatus, false)}
                  className="ts-btn-secondary w-full py-2.5 text-[13px] text-[#BE123C] cursor-pointer"
                >
                  直接覆盖今日已有草稿
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicateDialog(null)}
                  className="ts-btn-secondary w-full py-2.5 text-[13px] text-[#475569] cursor-pointer"
                >
                  取消，返回继续编辑
                </button>
              </div>
            </div>
          </div>
        )}

        {showForbiddenDictModal && canManageForbiddenWords && (
          <div
            className="fixed inset-0 z-50 bg-[#0F172A]/45 modal-backdrop-contain flex items-center justify-center p-4"
            onClick={() => setShowForbiddenDictModal(false)}
          >
            <div
              className="bg-white rounded-[10px] border border-[#E2E8F0] shadow-2xl w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden modal-panel-contain"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E8F0] shrink-0">
                <div>
                  <h3 className="text-[15px] font-bold text-[#0F172A]">管理违禁词替换词表</h3>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    修改后全局即时生效，影响 AI 生成自动替换与稿件「一键安全替换」
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowForbiddenDictModal(false)}
                  className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                >
                  关闭
                </button>
              </div>
              <div className="flex-1 overflow-y-auto thin-scroll p-5">
                <ForbiddenWordsManager
                  initialRules={forbiddenWordRules}
                  canEdit={canManageForbiddenWords}
                  onRulesChange={onForbiddenWordRulesChange}
                  onNotify={onNotify}
                />
              </div>
            </div>
          </div>
        )}

        {showSkuModal && (
          <div
            className="fixed inset-0 z-50 bg-[#0F172A]/45 modal-backdrop-contain flex items-center justify-center p-4"
            onClick={() => setShowSkuModal(false)}
          >
            <div
              className="bg-white rounded-[10px] border border-[#E2E8F0] shadow-2xl w-full max-w-3xl max-h-[86vh] overflow-y-auto thin-scroll p-5"
              onClick={(e) => e.stopPropagation()}
            >
              <SkuAssetsManager
                organizations={organizations}
                skuAssets={skuAssets}
                onSkuAssetsChange={(items) => onSkuAssetsChange?.(items)}
                onNotify={onNotify}
                onClose={() => setShowSkuModal(false)}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
