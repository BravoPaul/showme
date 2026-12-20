import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Clock,
  Edit3,
  ExternalLink,
  FileText,
  ImagePlus,
  Link2,
  RotateCcw,
  Sparkles,
  Trash2,
  Unlink,
} from 'lucide-react';
import { CreatorProfile, DailyXhsPost, MicroTask, Organization } from '../../types';
import { api } from '../../api';
import { XhsOneToOnePreview } from '../XhsOneToOnePreview';
import { detectXhsForbiddenWords, fileToBase64 } from './utils';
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
  todayStr: string;
  activeXhsCreatorId: string;
  onActiveXhsCreatorIdChange: (creatorId: string) => void;
  selectedPostSignal?: SelectedPostSignal | null;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onMicroTasksChange?: (tasks: MicroTask[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onOpenTaskInCenter?: (task: MicroTask) => void;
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
  if (post.opsReview?.decision === 'needs_revision') return '需修改';
  return '待确认';
}

export const XhsDraftPanel: React.FC<XhsDraftPanelProps> = ({
  organizations = [],
  humanCreators,
  creatorMap,
  microTasks,
  xhsPosts,
  todayStr,
  activeXhsCreatorId,
  onActiveXhsCreatorIdChange,
  selectedPostSignal,
  onXhsPostsChange,
  onMicroTasksChange,
  onCreatorsChange,
  onOpenTaskInCenter,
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
  const [orderedImageUrls, setOrderedImageUrls] = useState<string[]>([]);
  const [rerenderCover, setRerenderCover] = useState(false);
  const [uploadingSlide, setUploadingSlide] = useState(false);
  const [generatingXhs, setGeneratingXhs] = useState(false);
  const [savingXhs, setSavingXhs] = useState(false);
  const [xhsStatusFilter, setXhsStatusFilter] = useState<
    | 'today_pending'
    | 'today_all'
    | 'all'
    | 'pending_confirm'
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
    setOrderedImageUrls([]);
    setPreviewSlideIndex(0);
    setRerenderCover(false);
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
    setOrderedImageUrls(Array.isArray(post.imageUrls) ? [...post.imageUrls] : []);
    setPreviewSlideIndex(0);
    setRerenderCover(false);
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

  const detectedXhsRiskWords = useMemo(() => {
    const combined = `${xhsTitle}\n${xhsBody}`;
    if (!combined.trim()) return [];
    return detectXhsForbiddenWords(combined, selectedCreatorOrg?.forbiddenWords || []);
  }, [xhsTitle, xhsBody, selectedCreatorOrg]);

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
      });
      onXhsPostsChange(res.xhsPosts);
      if (res.microTasks && onMicroTasksChange) {
        onMicroTasksChange(res.microTasks);
      }
      loadPostIntoEditor(res.post);
      onNotify(
        `AI 已基于「${creatorMap[activeXhsCreatorId]?.name || '博主'}」${selectedSourceTaskId ? '当前关联任务' : '过审素材'}生成待确认草稿，请改稿/调图后确认下发`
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
        rerenderCover,
        publishStatus: targetStatus,
      });
      onXhsPostsChange(res.xhsPosts);
      if (res.microTasks && onMicroTasksChange) {
        onMicroTasksChange(res.microTasks);
      }
      loadPostIntoEditor(res.post);
      if (targetStatus === 'ready') {
        const wcNote = res.wecomNotify?.note ? ` · ${res.wecomNotify.note}` : '';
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

  const handleSaveXhsPost = async (targetStatus: 'pending_confirm' | 'ready') => {
    if (!activeXhsCreatorId || !xhsTitle.trim()) {
      onNotify('请先填写笔记标题');
      return;
    }
    if (targetStatus === 'ready' && [...xhsTitle.trim()].length > 20) {
      onNotify(`小红书标题上限 20 字（当前 ${[...xhsTitle.trim()].length} 字），请精简后再确认下发`);
      return;
    }
    if (!xhsBody.trim()) {
      onNotify('请先填写笔记正文');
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
    const postRiskWords = detectXhsForbiddenWords(
      `${post.title || ''} ${post.body || ''} ${post.writingGuide || ''}`,
      creatorOrg?.forbiddenWords || []
    );
    if (postRiskWords.length > 0) {
      const ok = window.confirm(
        `《${post.title.slice(0, 14)}》命中敏感/限流词：「${postRiskWords.join('、')}」。确定仍要直接下发给博主吗？`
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
      onNotify(`已确认下发《${post.title.slice(0, 16)}》至博主小程序${wcNote}`);
    } catch (err: any) {
      onNotify(err?.message || '下发失败');
    }
  };

  const handleRecallPost = async (post: DailyXhsPost) => {
    try {
      const res = await api.recallXhsPost(post.id);
      onXhsPostsChange(res.xhsPosts);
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
                  editingPost.publishStatus === 'monitored_published'
                    ? 'bg-[#ECFDF5] text-[#065F46]'
                    : editingPost.publishStatus === 'pending_confirm'
                      ? 'bg-[#FFFBEB] text-[#92400E]'
                      : 'bg-[#FFF1F2] text-[#BE123C]'
                }`}
              >
                {editingPost.publishStatus === 'monitored_published'
                  ? '已核销发布'
                  : editingPost.publishStatus === 'claimed'
                    ? '博主已领取'
                    : editingPost.publishStatus === 'ready'
                      ? '已下发待领'
                      : editingPost.opsReview?.decision === 'needs_revision'
                        ? '需修改'
                        : '待确认下发'}
              </span>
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
            onClick={() => {
              resetToStandaloneEditor(activeXhsCreatorId);
              onNotify('已切换为新建独立笔记模式（免任务直发），填写标题正文并上传配图即可下发');
            }}
            className="ts-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] cursor-pointer"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[#0F172A]" />
            新建独立笔记（免任务直发）
          </button>
          <button
            type="button"
            disabled={generatingXhs}
            onClick={handleAiGenerateXhsDraft}
            className="ts-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-[12px] cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#FDA4AF]" />
            {generatingXhs ? 'AI 成稿中...' : 'AI 基于过审素材生成草稿'}
          </button>
        </div>
      </header>

      <div className="space-y-4 p-3">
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
                  当前暂无配图：可点击上方「AI 基于过审素材生成草稿」/「本地上传配图」，或从下方过审素材中点选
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
                      </div>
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
                  ))}
                </div>
              )}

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
                <div>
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

            {detectedXhsRiskWords.length > 0 ? (
              <div className="rounded-[6px] bg-[#FFFBEB] border border-[#FCD34D] px-3 py-2 flex items-start gap-2 text-[12px] text-[#92400E]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                <div>
                  <span className="font-semibold">小红书高频限流/违规词提醒：</span>
                  正文或标题命中「{detectedXhsRiskWords.join('、')}」，建议替换为口语化真实体验词（此提示不阻断下发）。
                </div>
              </div>
            ) : xhsTitle.trim() || xhsBody.trim() ? (
              <div className="rounded-[6px] bg-[#ECFDF5] px-3 py-2 flex items-center justify-between text-[12px] text-[#065F46]">
                <span className="font-medium">违规词自检通过，未命中常见医疗/绝对化限流词</span>
                <span className="font-num text-[11px]">实时扫描</span>
              </div>
            ) : null}

            <div>
              <label className="block text-[12px] text-[#475569] mb-1">小红书正文</label>
              <textarea
                rows={6}
                value={xhsBody}
                onChange={(e) => setXhsBody(e.target.value)}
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
                            {post.title}
                          </div>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 font-medium ${
                              isPublished
                                ? 'bg-[#ECFDF5] text-[#065F46]'
                                : isClaimed
                                  ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                  : isPending
                                    ? 'bg-[#FFF1F2] text-[#BE123C]'
                                    : 'bg-[#FFFBEB] text-[#92400E]'
                            }`}
                          >
                            {isPublished
                              ? '已核销发布'
                              : isClaimed
                                ? '博主已领取'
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
      </div>
    </div>
  );
};
