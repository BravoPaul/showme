import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  GripVertical,
  Pencil,
  RefreshCw,
  Save,
  Send,
  Trash2,
  Undo2,
  X,
  ZoomIn,
} from 'lucide-react';
import { ContentTopic, CreatorProfile, DailyXhsPost, ExternalSyncMeta } from '../../types';
import { api } from '../../api';
import { XhsOneToOnePreview } from '../XhsOneToOnePreview';
import { RegenerateNoteInlineComposer, loadRegenDraft } from './RegenerateNoteModal';
import { RegenerationProgressBar, RegenerationStatusBadge } from './RegenerationProgressBar';
import {
  compareBatchIdsDesc,
  getTopicHistoryVersions,
  selectLatestPostsPerTopic,
} from './xhsPostHelpers';

interface XhsDraftPanelProps {
  creatorMap: Record<string, CreatorProfile>;
  xhsPosts: DailyXhsPost[];
  contentTopics: ContentTopic[];
  syncMeta?: ExternalSyncMeta | null;
  focusedPostId?: string;
  onClearFocusedPost?: () => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onContentTopicsChange?: (topics: ContentTopic[]) => void;
  onSyncMetaChange?: (meta: ExternalSyncMeta | null) => void;
  onOpenMonitorForPost?: (postId: string) => void;
  onZoomImage: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

const TOPIC_GRADE_META: Record<string, { label: string; cls: string }> = {
  good: { label: '选题好 · P0', cls: 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]' },
  pass: { label: '选题及格 · P1', cls: 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]' },
  fail: { label: '选题不及格 · SKIP', cls: 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]' },
};

function publishStatusBadge(status: DailyXhsPost['publishStatus']): { label: string; cls: string } {
  if (status === 'monitored_published') {
    return { label: '已发布', cls: 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]' };
  }
  if (status === 'claimed') {
    return { label: '已领取', cls: 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]' };
  }
  if (status === 'ready') {
    return { label: '✓ 已下发', cls: 'bg-[#ECFDF5] text-[#047857] border border-[#34D399]' };
  }
  return { label: '待下发', cls: 'bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1]' };
}

const LIST_WIDTH_KEY = 'showme.notes.listWidth';
const PREVIEW_WIDTH_KEY = 'showme.notes.previewWidth';
const DEFAULT_LIST_WIDTH = 264;
const DEFAULT_PREVIEW_WIDTH = 340;
const MIN_LIST_WIDTH = 200;
const MAX_LIST_WIDTH = 400;
const MIN_PREVIEW_WIDTH = 240;
const MAX_PREVIEW_WIDTH = 480;
const MIN_DETAIL_WIDTH = 380;

function readStoredWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n)) {
      return Math.min(max, Math.max(min, Math.round(n)));
    }
  } catch {
    // ignore storage access error
  }
  return fallback;
}

function writeStoredWidth(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // ignore storage access error
  }
}

export const XhsDraftPanel: React.FC<XhsDraftPanelProps> = ({
  creatorMap,
  xhsPosts,
  contentTopics,
  syncMeta,
  focusedPostId,
  onClearFocusedPost,
  onXhsPostsChange,
  onContentTopicsChange,
  onSyncMetaChange,
  onOpenMonitorForPost,
  onZoomImage,
  onNotify,
}) => {
  const hermesPosts = useMemo(
    () => xhsPosts.filter((p) => p.sourceType === 'hermes_outbox'),
    [xhsPosts]
  );

  const topicLookup = useMemo(() => {
    const byId = new Map<string, ContentTopic>();
    const byExt = new Map<string, ContentTopic>();
    for (const t of contentTopics) {
      byId.set(t.id, t);
      if (t.externalTopicId) byExt.set(t.externalTopicId, t);
      if (t.fuxiData?.topicId) byExt.set(t.fuxiData.topicId, t);
    }
    return { byId, byExt };
  }, [contentTopics]);

  const dates = useMemo(() => {
    const set = new Set<string>();
    hermesPosts.forEach((p) => {
      const d = p.hermesMeta?.publishDate || p.dateStr || '';
      if (d) set.add(d);
    });
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [hermesPosts]);

  const batches = useMemo(() => {
    const map = new Map<string, { batchId: string; runTag: string; batchStatus: string; publishDate: string }>();
    hermesPosts.forEach((p) => {
      const hm = p.hermesMeta;
      if (!hm?.batchId) return;
      if (!map.has(hm.batchId)) {
        map.set(hm.batchId, {
          batchId: hm.batchId,
          runTag: hm.runTag || '',
          batchStatus: hm.batchStatus || 'active',
          publishDate: hm.publishDate || p.dateStr || '',
        });
      }
    });
    return [...map.values()].sort((a, b) => b.batchId.localeCompare(a.batchId));
  }, [hermesPosts]);

  const bloggers = useMemo(() => {
    const map = new Map<string, string>();
    hermesPosts.forEach((p) => {
      const id = p.creatorId || p.hermesMeta?.bloggerId || '';
      const name = p.hermesMeta?.bloggerName || creatorMap[id]?.name || id;
      if (id) map.set(id, name);
    });
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [hermesPosts, creatorMap]);

  const [dateFilter, setDateFilter] = useState<string>('all');
  const [batchFilter, setBatchFilter] = useState<string>('active_only');
  const [bloggerFilter, setBloggerFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('pending_confirm');
  const [selectedId, setSelectedId] = useState<string>('');
  const [selectedGroupKey, setSelectedGroupKey] = useState<string>('');
  const [viewedVersionPostId, setViewedVersionPostId] = useState<string>('');
  const [activeSlideIdx, setActiveSlideIdx] = useState<number>(0);
  const [topicExpanded, setTopicExpanded] = useState(false);
  const [lastDispatchBanner, setLastDispatchBanner] = useState<{
    postId: string;
    title: string;
    bloggerName: string;
    wecomNote: string;
    time: string;
  } | null>(null);

  const [listWidth, setListWidth] = useState<number>(() =>
    readStoredWidth(LIST_WIDTH_KEY, DEFAULT_LIST_WIDTH, MIN_LIST_WIDTH, MAX_LIST_WIDTH)
  );
  const [previewWidth, setPreviewWidth] = useState<number>(() =>
    readStoredWidth(PREVIEW_WIDTH_KEY, DEFAULT_PREVIEW_WIDTH, MIN_PREVIEW_WIDTH, MAX_PREVIEW_WIDTH)
  );
  const [draggingHandle, setDraggingHandle] = useState<'list' | 'preview' | null>(null);
  const [isXlViewport, setIsXlViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1280px)').matches
      : true
  );
  const mainRowRef = useRef<HTMLDivElement | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1280px)');
    const onChange = (ev: MediaQueryListEvent) => setIsXlViewport(ev.matches);
    setIsXlViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
    };
  }, []);

  const startResize = (handle: 'list' | 'preview', e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    cleanupDragRef.current?.();

    const startX = e.clientX;
    const isList = handle === 'list';
    const startW = isList ? listWidth : previewWidth;
    const otherW = isList ? previewWidth : listWidth;
    const minW = isList ? MIN_LIST_WIDTH : MIN_PREVIEW_WIDTH;
    const maxCap = isList ? MAX_LIST_WIDTH : MAX_PREVIEW_WIDTH;
    const rowWidth = mainRowRef.current?.getBoundingClientRect().width || 0;
    const dynamicMax =
      rowWidth > 0
        ? Math.max(minW, Math.min(maxCap, rowWidth - otherW - MIN_DETAIL_WIDTH - 20))
        : maxCap;

    let latestW = startW;
    setDraggingHandle(handle);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev: PointerEvent) => {
      const next = Math.min(dynamicMax, Math.max(minW, Math.round(startW + (ev.clientX - startX))));
      latestW = next;
      if (isList) setListWidth(next);
      else setPreviewWidth(next);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      cleanupDragRef.current = null;
      setDraggingHandle(null);
    };

    const onUp = () => {
      cleanup();
      writeStoredWidth(isList ? LIST_WIDTH_KEY : PREVIEW_WIDTH_KEY, latestW);
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const resetWidth = (handle: 'list' | 'preview') => {
    if (handle === 'list') {
      setListWidth(DEFAULT_LIST_WIDTH);
      writeStoredWidth(LIST_WIDTH_KEY, DEFAULT_LIST_WIDTH);
    } else {
      setPreviewWidth(DEFAULT_PREVIEW_WIDTH);
      writeStoredWidth(PREVIEW_WIDTH_KEY, DEFAULT_PREVIEW_WIDTH);
    }
  };

  const [syncing, setSyncing] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [regenComposerPostId, setRegenComposerPostId] = useState<string>('');
  const [regenHasDraft, setRegenHasDraft] = useState(false);
  const [regenSubmitting, setRegenSubmitting] = useState(false);
  const [editingCopy, setEditingCopy] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [pinnedCommentDraft, setPinnedCommentDraft] = useState('');

  const latestPostsPerTopic = useMemo(
    () => selectLatestPostsPerTopic(hermesPosts),
    [hermesPosts]
  );

  const filteredPosts = useMemo(() => {
    const basePool = batchFilter === 'active_only' ? latestPostsPerTopic : hermesPosts;
    return basePool
      .filter((p) => {
        const d = p.hermesMeta?.publishDate || p.dateStr || '';
        if (dateFilter !== 'all' && d !== dateFilter) return false;
        if (batchFilter !== 'active_only' && batchFilter !== 'all' && p.hermesMeta?.batchId !== batchFilter) {
          return false;
        }
        if (bloggerFilter !== 'all' && p.creatorId !== bloggerFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const ba = a.hermesMeta?.batchId || '';
        const bb = b.hermesMeta?.batchId || '';
        if (ba !== bb) return compareBatchIdsDesc(ba, bb);
        return String(a.hermesMeta?.noteId || a.id).localeCompare(String(b.hermesMeta?.noteId || b.id));
      });
  }, [hermesPosts, latestPostsPerTopic, dateFilter, batchFilter, bloggerFilter]);

  const allTopicGroups = useMemo(() => {
    const useBatchScopedKey = batchFilter === 'all';
    const map = new Map<string, DailyXhsPost[]>();
    for (const p of filteredPosts) {
      const extTopicId = (p.externalTopicId || p.hermesMeta?.topicId || '').trim();
      const creatorKey = p.creatorId || p.hermesMeta?.bloggerId || '';
      const batchKey = p.hermesMeta?.batchId || p.dateStr || '';
      const groupKey = useBatchScopedKey
        ? `${batchKey}::${creatorKey}::${extTopicId || p.id}`
        : `${creatorKey}::${extTopicId || p.id}`;
      const list = map.get(groupKey);
      if (list) list.push(p);
      else map.set(groupKey, [p]);
    }
    const roleOrder = (r: string) => {
      const u = (r || '').toUpperCase();
      if (u === 'A') return 0;
      if (u === 'B') return 1;
      if (u === 'C') return 2;
      return 3;
    };
    const groups = [...map.entries()].map(([groupKey, rawVariants]) => {
      const variants = [...rawVariants].sort((a, b) => {
        const ra = roleOrder(a.hermesMeta?.variantRole || '');
        const rb = roleOrder(b.hermesMeta?.variantRole || '');
        if (ra !== rb) return ra - rb;
        return String(a.hermesMeta?.noteId || a.id).localeCompare(String(b.hermesMeta?.noteId || b.id));
      });
      const primaryPost =
        variants.find((v) => v.publishStatus === 'monitored_published') ||
        variants.find((v) => v.publishStatus === 'claimed') ||
        variants.find((v) => v.publishStatus === 'ready') ||
        variants[0];
      const extTopicId = primaryPost.externalTopicId || primaryPost.hermesMeta?.topicId || '';
      const linked =
        (primaryPost.topicId && topicLookup.byId.get(primaryPost.topicId)) ||
        (extTopicId ? topicLookup.byExt.get(extTopicId) : undefined) ||
        null;
      const displayTitle =
        linked?.fuxiData?.searchCoreQuery ||
        linked?.title ||
        primaryPost.title;
      const bloggerName =
        primaryPost.hermesMeta?.bloggerName ||
        creatorMap[primaryPost.creatorId]?.name ||
        primaryPost.creatorId;
      let pubCount = 0;
      let claimedCount = 0;
      let readyCount = 0;
      let passCount = 0;
      let failCount = 0;
      for (const v of variants) {
        if (v.publishStatus === 'monitored_published') pubCount += 1;
        else if (v.publishStatus === 'claimed') claimedCount += 1;
        else if (v.publishStatus === 'ready') readyCount += 1;
        if (v.humanRating?.grade === 'pass') passCount += 1;
        else if (v.humanRating?.grade === 'fail') failCount += 1;
      }
      const groupStatus: 'pending_confirm' | 'ready' | 'claimed' | 'monitored_published' =
        pubCount > 0
          ? 'monitored_published'
          : claimedCount > 0
            ? 'claimed'
            : readyCount > 0
              ? 'ready'
              : 'pending_confirm';
      return {
        groupKey,
        creatorId: primaryPost.creatorId,
        bloggerName,
        batchId: primaryPost.hermesMeta?.batchId || primaryPost.dateStr || '',
        batchStatus: primaryPost.hermesMeta?.batchStatus || 'active',
        extTopicId,
        linkedTopic: linked,
        displayTitle,
        primaryPost,
        variants,
        groupStatus,
        pubCount,
        claimedCount,
        readyCount,
        passCount,
        failCount,
      };
    });
    return groups.sort((a, b) => {
      if (batchFilter === 'all' && a.batchId !== b.batchId) {
        return compareBatchIdsDesc(a.batchId, b.batchId);
      }
      const dateA = a.primaryPost.hermesMeta?.publishDate || a.primaryPost.dateStr || '';
      const dateB = b.primaryPost.hermesMeta?.publishDate || b.primaryPost.dateStr || '';
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      if (a.bloggerName !== b.bloggerName) return a.bloggerName.localeCompare(b.bloggerName);
      if (a.extTopicId !== b.extTopicId) return a.extTopicId.localeCompare(b.extTopicId);
      return String(a.primaryPost.hermesMeta?.noteId || a.primaryPost.id).localeCompare(
        String(b.primaryPost.hermesMeta?.noteId || b.primaryPost.id)
      );
    });
  }, [filteredPosts, batchFilter, topicLookup, creatorMap]);

  const groupStatusCounts = useMemo(() => {
    const counts = {
      all: allTopicGroups.length,
      pending_confirm: 0,
      ready: 0,
      claimed: 0,
      monitored_published: 0,
    };
    for (const g of allTopicGroups) {
      counts[g.groupStatus] += 1;
    }
    return counts;
  }, [allTopicGroups]);

  const topicGroups = useMemo(() => {
    if (statusFilter === 'all') return allTopicGroups;
    return allTopicGroups.filter((g) => g.groupStatus === statusFilter);
  }, [allTopicGroups, statusFilter]);

  useEffect(() => {
    if (!focusedPostId) return;
    const target = hermesPosts.find((p) => p.id === focusedPostId);
    if (!target) return;
    setSelectedId(focusedPostId);
    const extTopicId = (target.externalTopicId || target.hermesMeta?.topicId || '').trim();
    const creatorKey = target.creatorId || target.hermesMeta?.bloggerId || '';
    const nextBatchFilter =
      (target.hermesMeta?.batchStatus || 'active') === 'active' ? 'active_only' : 'all';
    const batchKey = target.hermesMeta?.batchId || target.dateStr || '';
    setSelectedGroupKey(
      nextBatchFilter === 'all'
        ? `${batchKey}::${creatorKey}::${extTopicId || target.id}`
        : `${creatorKey}::${extTopicId || target.id}`
    );
    setDateFilter('all');
    setBatchFilter(nextBatchFilter);
    setBloggerFilter('all');
    setStatusFilter('all');
    onClearFocusedPost?.();
  }, [focusedPostId, hermesPosts, onClearFocusedPost]);

  const activeGroup = useMemo(() => {
    if (topicGroups.length === 0) return null;
    if (selectedGroupKey) {
      const hitByGroup = topicGroups.find((g) => g.groupKey === selectedGroupKey);
      if (hitByGroup) return hitByGroup;
    }
    if (selectedId) {
      const hit = topicGroups.find((g) => g.variants.some((v) => v.id === selectedId));
      if (hit) return hit;
    }
    return topicGroups[0];
  }, [topicGroups, selectedGroupKey, selectedId]);

  useEffect(() => {
    setViewedVersionPostId('');
  }, [activeGroup?.groupKey]);

  const topicVersions = useMemo(
    () => getTopicHistoryVersions(hermesPosts, activeGroup?.primaryPost || null),
    [hermesPosts, activeGroup?.primaryPost]
  );

  const activeVersion = useMemo(() => {
    if (topicVersions.length === 0) return null;
    if (viewedVersionPostId) {
      const hit = topicVersions.find((ver) => ver.posts.some((p) => p.id === viewedVersionPostId));
      if (hit) return hit;
    }
    return topicVersions[topicVersions.length - 1];
  }, [topicVersions, viewedVersionPostId]);

  const activePost = useMemo(() => {
    if (!activeGroup) return null;
    if (viewedVersionPostId && activeVersion) {
      const found = activeVersion.posts.find((p) => p.id === viewedVersionPostId);
      if (found) return found;
    }
    return activeGroup.variants.find((v) => v.id === selectedId) || activeGroup.primaryPost || null;
  }, [activeGroup, selectedId, viewedVersionPostId, activeVersion]);

  useEffect(() => {
    setActiveSlideIdx(0);
  }, [activePost?.id]);

  useEffect(() => {
    if (!activePost) {
      setEditingCopy(false);
      return;
    }
    setTitleDraft(activePost.title || '');
    setBodyDraft(activePost.body || '');
    setTagsDraft((activePost.tags || []).join(' '));
    setPinnedCommentDraft(activePost.commentFlywheel?.pinnedComment || '');
    setEditingCopy(false);
    setTopicExpanded(false);
    const savedDraft = loadRegenDraft(activePost.id);
    setRegenHasDraft(Boolean(savedDraft.trim()));
  }, [activePost?.id]);

  const activeStats = useMemo(() => {
    const activeOnly = latestPostsPerTopic;
    const topicSet = new Set<string>();
    let pending = 0;
    let ready = 0;
    let claimed = 0;
    let published = 0;
    for (const p of activeOnly) {
      const extTopicId = (p.externalTopicId || p.hermesMeta?.topicId || '').trim();
      topicSet.add(`${p.creatorId}::${extTopicId || p.id}`);
      if (p.publishStatus === 'monitored_published') published += 1;
      else if (p.publishStatus === 'claimed') claimed += 1;
      else if (p.publishStatus === 'ready') ready += 1;
      else pending += 1;
    }
    return {
      topicCount: topicSet.size,
      total: activeOnly.length,
      pending,
      ready,
      claimed,
      published,
    };
  }, [latestPostsPerTopic]);

  const linkedTopic = useMemo(() => {
    if (!activePost) return null;
    if (activePost.topicId && topicLookup.byId.has(activePost.topicId)) {
      return topicLookup.byId.get(activePost.topicId) || null;
    }
    const ext = activePost.externalTopicId || activePost.hermesMeta?.topicId || '';
    if (ext && topicLookup.byExt.has(ext)) {
      return topicLookup.byExt.get(ext) || null;
    }
    return null;
  }, [activePost, topicLookup]);

  const hasRunningRegen = useMemo(
    () => hermesPosts.some((p) => p.regenerationRequest?.status === 'running'),
    [hermesPosts]
  );
  const hasActiveRegen = useMemo(
    () =>
      hermesPosts.some(
        (p) =>
          p.regenerationRequest?.status === 'pending' ||
          p.regenerationRequest?.status === 'running'
      ),
    [hermesPosts]
  );

  useEffect(() => {
    if (!hasActiveRegen) return;
    let cancelled = false;
    let inFlight = false;
    let latestReqSeq = 0;
    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      const mySeq = ++latestReqSeq;
      try {
        const res = await api.bootstrap();
        if (!cancelled && mySeq === latestReqSeq && res && Array.isArray(res.xhsPosts)) {
          onXhsPostsChange(res.xhsPosts);
        }
      } catch {
        // ignore transient poll error
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(poll, hasRunningRegen ? 2500 : 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [hasActiveRegen, hasRunningRegen, onXhsPostsChange]);

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await api.runExternalSync();
      onXhsPostsChange(res.xhsPosts);
      onContentTopicsChange?.(res.contentTopics);
      onSyncMetaChange?.(res.syncMeta);
      const hc = res.syncMeta.hermes;
      onNotify(
        `同步完成：Hermes 新导 ${hc.notesImported} / 更新 ${hc.notesUpdated}${hc.shaErrors.length ? `（${hc.shaErrors.length} 篇校验失败）` : ''}`
      );
    } catch (err: any) {
      onNotify(`同步失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    try {
      await api.downloadRatingsFile({
        type: 'notes',
        format,
        date: dateFilter === 'all' ? undefined : dateFilter,
      });
      onNotify(`已导出笔记评分 ${format.toUpperCase()}`);
    } catch (err: any) {
      onNotify(`导出失败：${err?.message || '请稍后重试'}`);
    }
  };

  const handleDispatch = async (post: DailyXhsPost) => {
    setBusyAction('dispatch');
    try {
      const res = await api.dispatchXhsPost(post.id, { notifyWecom: true });
      onXhsPostsChange(res.xhsPosts);
      const bloggerName =
        post.hermesMeta?.bloggerName || creatorMap[post.creatorId]?.name || post.creatorId;
      const wcNote = res.wecomNotify?.note ? `${res.wecomNotify.note}` : '';
      setLastDispatchBanner({
        postId: post.id,
        title: post.title,
        bloggerName,
        wecomNote: wcNote,
        time: res.post?.confirmedAt || res.post?.updatedAt || '刚刚',
      });
      onNotify(`已下发《${post.title}》至「${bloggerName}」今日笔记${wcNote ? ` · ${wcNote}` : ''}`);
    } catch (err: any) {
      onNotify(`下发失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRecall = async (post: DailyXhsPost) => {
    if (!window.confirm(`确认撤回《${post.title}》？撤回后博主小程序「今日笔记」将不再展示该篇。`)) {
      return;
    }
    setBusyAction('recall');
    try {
      const res = await api.recallXhsPost(post.id);
      onXhsPostsChange(res.xhsPosts);
      setLastDispatchBanner((prev) => (prev?.postId === post.id ? null : prev));
      onNotify(`已撤回《${post.title}》至待下发`);
    } catch (err: any) {
      onNotify(`撤回失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (post: DailyXhsPost) => {
    if (
      !window.confirm(
        `确认删除《${post.title}》？删除后定时扫描不会再次导入该篇笔记。`
      )
    ) {
      return;
    }
    setBusyAction('delete');
    try {
      const res = await api.deleteXhsPost(post.id);
      onXhsPostsChange(res.xhsPosts);
      onNotify(`已删除《${post.title}》`);
    } catch (err: any) {
      onNotify(`删除失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkPublished = async (post: DailyXhsPost) => {
    setBusyAction('publish');
    try {
      const res = await api.adminUpdateXhsPost(post.id, { publishStatus: 'monitored_published' });
      onXhsPostsChange(res.xhsPosts);
      onNotify(`已标记《${post.title}》为已发布`);
    } catch (err: any) {
      onNotify(`操作失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitRegenerate = async (post: DailyXhsPost, feedback: string) => {
    setRegenSubmitting(true);
    try {
      // Pin selection to the stable topic group key so upgrading V1 -> V2 never jumps to topicGroups[0]
      const extTopicId = (post.externalTopicId || post.hermesMeta?.topicId || '').trim();
      const creatorKey = post.creatorId || post.hermesMeta?.bloggerId || '';
      const batchKey = post.hermesMeta?.batchId || post.dateStr || '';
      setSelectedGroupKey(
        batchFilter === 'all'
          ? `${batchKey}::${creatorKey}::${extTopicId || post.id}`
          : `${creatorKey}::${extTopicId || post.id}`
      );
      setSelectedId(post.id);
      const res = await api.requestRegenerateXhsPost(post.id, feedback);
      onXhsPostsChange(res.xhsPosts);
      setRegenComposerPostId('');
      setRegenHasDraft(false);
      onNotify(`已标记不及格并开始重新生成：《${post.title}》，新版本完成后会自动出现 V1 / V2 切换`);
    } catch (err: any) {
      onNotify(`提交重新生成失败：${err?.message || '请稍后重试'}`);
    } finally {
      setRegenSubmitting(false);
    }
  };

  const handleCancelRegenerate = async (post: DailyXhsPost) => {
    if (!window.confirm(`确认取消《${post.title}》的重新生成申请？`)) return;
    setBusyAction('cancel_regen');
    try {
      const res = await api.cancelRegenerateXhsPost(post.id);
      onXhsPostsChange(res.xhsPosts);
      onNotify(`已取消《${post.title}》的重新生成申请`);
    } catch (err: any) {
      onNotify(`取消失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const normalizeTagInput = (raw: string) =>
    [
      ...new Set(
        raw
          .split(/[,，、\s\n]+/)
          .map((t) => t.replace(/^#+/, '').trim())
          .filter(Boolean)
          .map((t) => `#${t}`)
      ),
    ].join(' ');

  const hasUnsavedCopyChanges = useMemo(() => {
    if (!editingCopy || !activePost) return false;
    return (
      titleDraft !== (activePost.title || '') ||
      bodyDraft !== (activePost.body || '') ||
      normalizeTagInput(tagsDraft) !== (activePost.tags || []).join(' ') ||
      pinnedCommentDraft !== (activePost.commentFlywheel?.pinnedComment || '')
    );
  }, [editingCopy, activePost, titleDraft, bodyDraft, tagsDraft, pinnedCommentDraft]);

  const selectPostSafely = (nextId: string, nextGroupKey?: string) => {
    if (!nextId || nextId === activePost?.id) return;
    if (
      hasUnsavedCopyChanges &&
      !window.confirm('当前文案有未保存修改，切换将放弃改动，是否继续？')
    ) {
      return;
    }
    setSelectedId(nextId);
    if (nextGroupKey) {
      setSelectedGroupKey(nextGroupKey);
    } else {
      const target = hermesPosts.find((p) => p.id === nextId);
      if (target) {
        const extTopicId = (target.externalTopicId || target.hermesMeta?.topicId || '').trim();
        const creatorKey = target.creatorId || target.hermesMeta?.bloggerId || '';
        const batchKey = target.hermesMeta?.batchId || target.dateStr || '';
        setSelectedGroupKey(
          batchFilter === 'all'
            ? `${batchKey}::${creatorKey}::${extTopicId || target.id}`
            : `${creatorKey}::${extTopicId || target.id}`
        );
      }
    }
  };

  const handleSaveCopyEdit = async (post: DailyXhsPost) => {
    const nextTitle = titleDraft.trim();
    if (!nextTitle) {
      onNotify('笔记标题不能为空');
      return;
    }
    const nextTags = [
      ...new Set(
        tagsDraft
          .split(/[,，、\s\n]+/)
          .map((t) => t.replace(/^#+/, '').trim())
          .filter(Boolean)
          .map((t) => `#${t}`)
      ),
    ];
    setBusyAction('copy');
    try {
      const res = await api.adminUpdateXhsPost(post.id, {
        title: nextTitle,
        body: bodyDraft,
        tags: nextTags,
        pinnedComment: pinnedCommentDraft,
      });
      onXhsPostsChange(res.xhsPosts);
      setEditingCopy(false);
      onNotify('已保存文案修改');
    } catch (err: any) {
      onNotify(`保存失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const formatStyleTabLabel = (post: DailyXhsPost, idx: number): string => {
    const role = post.hermesMeta?.variantRole
      ? `风格${post.hermesMeta.variantRole}`
      : `风格${idx + 1}`;
    const bmShort = (post.hermesMeta?.benchmarkNickname || '')
      .replace(/[（(].*$/, '')
      .trim();
    const styleName =
      post.hermesMeta?.styleLabel ||
      post.hermesMeta?.subVariant ||
      post.hermesMeta?.hookType ||
      post.hermesMeta?.visualTemplate ||
      '默认风格';
    return bmShort ? `${role} · ${bmShort}·${styleName}` : `${role} · ${styleName}`;
  };

  const previewTitle = editingCopy ? titleDraft : activePost?.title || '';
  const previewBody = editingCopy ? bodyDraft : activePost?.body || '';
  const previewTags = editingCopy
    ? tagsDraft
        .split(/[,，、\s\n]+/)
        .map((t) => t.replace(/^#+/, '').trim())
        .filter(Boolean)
        .map((t) => `#${t}`)
    : activePost?.tags || [];

  const activeBloggerName = activePost
    ? activePost.hermesMeta?.bloggerName ||
      creatorMap[activePost.creatorId]?.name ||
      activePost.creatorId
    : '';

  return (
    <div className="flex-1 xl:flex-none flex flex-col min-h-screen xl:min-h-0 xl:h-screen xl:max-h-screen xl:overflow-hidden">
      <header className="sticky top-0 xl:static z-20 min-h-[48px] px-4 py-1.5 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-bold text-[#0F172A]">笔记中心</h1>
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-num">
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#0F172A] font-semibold">
              选题 {activeStats.topicCount}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#475569]">
              成片 {activeStats.total}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] text-[#475569]">
              待下发 {activeStats.pending}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] text-[#92400E] font-semibold">
              已下发 {activeStats.ready}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#EFF6FF] text-[#1D4ED8] font-semibold">
              已领取 {activeStats.claimed}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] text-[#065F46] font-semibold">
              已发布 {activeStats.published}
            </span>
          </div>
          {syncMeta?.lastSyncAt && (
            <span className="text-[11px] text-[#64748B] font-num">
              上次同步：{syncMeta.lastSyncAt}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncing}
            onClick={handleSyncNow}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#E11D48] ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? '同步中...' : '立即同步'}
          </button>
          <button
            type="button"
            onClick={() => handleExport('json')}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            导出评分 JSON
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            导出评分 CSV
          </button>
        </div>
      </header>

      {/* Filter bar (compact full-width strip) */}
      <section className="px-4 py-1.5 bg-white border-b border-[#E2E8F0] flex flex-wrap items-center gap-2 shrink-0">
        <select
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="ts-input px-2.5 py-1 text-[12px] bg-[#F3F5F8]"
        >
          <option value="all">全部发布日 ({dates.length})</option>
          {dates.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        <select
          value={batchFilter}
          onChange={(e) => setBatchFilter(e.target.value)}
          className="ts-input px-2.5 py-1 text-[12px] bg-[#F3F5F8]"
        >
          <option value="active_only">最新有效（按选题去重）</option>
          <option value="all">全部批次 ({batches.length})</option>
          {batches.map((b) => (
            <option key={b.batchId} value={b.batchId}>
              {b.batchId}
              {b.runTag ? ` (${b.runTag})` : ''} ·{' '}
              {b.batchStatus === 'active'
                ? '最新'
                : b.batchStatus === 'revoked'
                  ? '已作废'
                  : '历史'}
            </option>
          ))}
        </select>

        <select
          value={bloggerFilter}
          onChange={(e) => setBloggerFilter(e.target.value)}
          className="ts-input px-2.5 py-1 text-[12px] bg-[#F3F5F8]"
        >
          <option value="all">全部博主 ({bloggers.length})</option>
          {bloggers.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { key: 'pending_confirm', label: `待下发 (${groupStatusCounts.pending_confirm})` },
              { key: 'ready', label: `已下发 (${groupStatusCounts.ready})` },
              { key: 'claimed', label: `已领取 (${groupStatusCounts.claimed})` },
              { key: 'monitored_published', label: `已发布 (${groupStatusCounts.monitored_published})` },
              { key: 'all', label: `全部 (${groupStatusCounts.all})` },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`px-2.5 py-1 rounded-[5px] text-[12px] font-semibold border cursor-pointer transition-colors ${
                  active
                    ? tab.key === 'ready'
                      ? 'bg-[#059669] text-white border-[#059669]'
                      : 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F3F5F8]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <span className="ml-auto hidden xl:inline text-[11px] text-[#94A3B8]">
          拖动栏间分隔线可调宽，双击还原默认
        </span>
      </section>

      <main className="flex-1 min-h-0 p-2.5 flex flex-col gap-2 xl:overflow-hidden">
        {lastDispatchBanner && (
          <div
            role="status"
            className="shrink-0 rounded-[8px] border border-[#34D399] bg-[#ECFDF5] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[#065F46]"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
              <span className="font-bold">已下发成功！</span>
              <span className="truncate">
                《{lastDispatchBanner.title}》已下发给「{lastDispatchBanner.bloggerName}」今日笔记 ·{' '}
                {lastDispatchBanner.time}
                {lastDispatchBanner.wecomNote ? ` · ${lastDispatchBanner.wecomNote}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ready');
                  const target = hermesPosts.find((p) => p.id === lastDispatchBanner.postId);
                  setSelectedId(lastDispatchBanner.postId);
                  if (target) {
                    const extTopicId = (target.externalTopicId || target.hermesMeta?.topicId || '').trim();
                    const creatorKey = target.creatorId || target.hermesMeta?.bloggerId || '';
                    const batchKey = target.hermesMeta?.batchId || target.dateStr || '';
                    setSelectedGroupKey(
                      batchFilter === 'all'
                        ? `${batchKey}::${creatorKey}::${extTopicId || target.id}`
                        : `${creatorKey}::${extTopicId || target.id}`
                    );
                  }
                }}
                className="px-2.5 py-1 rounded-[5px] bg-[#059669] hover:bg-[#047857] text-white text-[11.5px] font-semibold cursor-pointer"
              >
                去「已下发」查看
              </button>
              <button
                type="button"
                onClick={() => setLastDispatchBanner(null)}
                aria-label="关闭下发提示"
                className="p-1 text-[#065F46]/70 hover:text-[#065F46] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {topicGroups.length === 0 ? (
          <section className="ts-card p-10 text-center space-y-3">
            {statusFilter === 'pending_confirm' && groupStatusCounts.all > 0 ? (
              <>
                <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] mx-auto">
                  <CheckCircle2 className="w-5 h-5 text-[#059669]" />
                </div>
                <div className="text-[14px] font-semibold text-[#0F172A]">
                  当前筛选下的笔记均已处理完毕！
                </div>
                <div className="text-[12px] text-[#64748B]">
                  已下发 {groupStatusCounts.ready} 篇 · 已领取 {groupStatusCounts.claimed} 篇 · 已发布{' '}
                  {groupStatusCounts.monitored_published} 篇
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {groupStatusCounts.ready > 0 && (
                    <button
                      type="button"
                      onClick={() => setStatusFilter('ready')}
                      className="px-3 py-1.5 rounded-[5px] bg-[#059669] hover:bg-[#047857] text-white text-[12px] font-semibold cursor-pointer"
                    >
                      查看已下发 ({groupStatusCounts.ready})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                  >
                    查看全部 ({groupStatusCounts.all})
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="text-[14px] font-semibold text-[#0F172A]">暂无符合条件的选题笔记</div>
                <div className="text-[12px] text-[#64748B]">
                  笔记由后台提前预生成后同步展示；点击右上角「立即同步」可拉取最新结果，或重置筛选条件。
                </div>
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setDateFilter('all');
                      setBatchFilter('active_only');
                      setBloggerFilter('all');
                      setStatusFilter('all');
                    }}
                    className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                  >
                    查看全部 / 重置筛选
                  </button>
                </div>
              </>
            )}
          </section>
        ) : (
          <div
            ref={mainRowRef}
            className="flex-1 min-h-0 flex flex-col xl:flex-row gap-3 xl:gap-0 items-stretch xl:overflow-hidden"
          >
            {/* Col 1: Left topic list (1 row = 1 blogger × 1 topic) */}
            <aside
              style={{ '--notes-list-w': `${listWidth}px` } as React.CSSProperties}
              className="w-full xl:w-[var(--notes-list-w)] xl:min-h-0 xl:h-full shrink-0 ts-card overflow-hidden flex flex-col"
            >
              <div className="px-3 py-2 border-b border-[#E2E8F0] bg-[#F8FAFC] text-[12px] font-semibold text-[#475569] font-num shrink-0">
                选题列表：{topicGroups.length} 个（{filteredPosts.length} 套风格）
              </div>
              <div className="flex-1 min-h-0 max-h-[360px] xl:max-h-none overflow-y-auto divide-y divide-[#E2E8F0] thin-scroll">
                {topicGroups.map((group) => {
                  const isActiveGroup = activeGroup?.groupKey === group.groupKey;
                  const totalVar = group.variants.length;
                  let groupStatusLabel = '待下发';
                  let groupStatusCls = 'bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1]';
                  if (group.pubCount > 0) {
                    groupStatusLabel =
                      totalVar > 1 && group.pubCount < totalVar
                        ? `已发布 ${group.pubCount}/${totalVar}`
                        : '已发布';
                    groupStatusCls = 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]';
                  } else if (group.claimedCount > 0) {
                    groupStatusLabel =
                      totalVar > 1 ? `已领取 ${group.claimedCount}/${totalVar}` : '已领取';
                    groupStatusCls = 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]';
                  } else if (group.readyCount > 0) {
                    groupStatusLabel =
                      totalVar > 1 ? `✓ 已下发 ${group.readyCount}/${totalVar}` : '✓ 已下发';
                    groupStatusCls = 'bg-[#ECFDF5] text-[#047857] border border-[#34D399]';
                  }
                  const thumbUrl = isActiveGroup && activePost?.coverUrl
                    ? activePost.coverUrl
                    : group.primaryPost.coverUrl;
                  return (
                    <button
                      key={group.groupKey}
                      type="button"
                      onClick={() => {
                        if (isActiveGroup) return;
                        selectPostSafely(group.primaryPost.id, group.groupKey);
                      }}
                      className={`w-full text-left p-3 flex gap-2.5 cursor-pointer transition-colors ${
                        group.groupStatus === 'ready' ? 'border-l-4 border-l-[#10B981]' : ''
                      } ${
                        isActiveGroup ? 'bg-[#FFF1F2]' : 'bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt=""
                          className="w-12 h-16 rounded-[5px] object-cover border border-[#E2E8F0] shrink-0 bg-[#F3F5F8]"
                        />
                      ) : (
                        <div className="w-12 h-16 rounded-[5px] bg-[#F3F5F8] border border-[#E2E8F0] shrink-0" />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-[12.5px] font-semibold text-[#0F172A] line-clamp-2 leading-snug">
                          {group.displayTitle}
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="text-[#475569] font-medium">{group.bloggerName}</span>
                          <span className="text-[#94A3B8]">·</span>
                          <span className="px-1.5 py-0.2 rounded bg-[#EFF6FF] text-[#1D4ED8] font-num font-semibold text-[10px]">
                            {totalVar} 套风格
                          </span>
                          {batchFilter === 'all' && group.batchId && (
                            <span className="text-[#64748B] font-num text-[10px]">
                              {group.batchId}
                            </span>
                          )}
                          {group.batchStatus !== 'active' && (
                            <span
                              className={`px-1 rounded text-[10px] ${
                                group.batchStatus === 'revoked'
                                  ? 'bg-[#FEF2F2] text-[#991B1B]'
                                  : 'bg-[#F1F5F9] text-[#64748B]'
                              }`}
                            >
                              {group.batchStatus === 'revoked' ? '已作废' : '历史'}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${groupStatusCls}`}>
                            {groupStatusLabel}
                          </span>
                          {(() => {
                            const activeRegen =
                              group.variants.find((v) => v.regenerationRequest?.status === 'running')
                                ?.regenerationRequest ||
                              group.variants.find((v) => v.regenerationRequest?.status === 'pending')
                                ?.regenerationRequest ||
                              group.variants.find((v) => v.regenerationRequest?.status === 'failed')
                                ?.regenerationRequest;
                            if (activeRegen) {
                              return <RegenerationStatusBadge request={activeRegen} suffixFail />;
                            }
                            if (group.failCount > 0) {
                              return (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#FEF2F2] text-[#991B1B]">
                                  不及格 {group.failCount}
                                </span>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Splitter 1: list | 1:1 preview */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调节左侧列表宽度"
              title="左右拖动调节列表宽度，双击恢复默认"
              onPointerDown={(e) => startResize('list', e)}
              onDoubleClick={() => resetWidth('list')}
              className="hidden xl:flex w-2.5 self-stretch items-center justify-center cursor-col-resize group shrink-0 select-none touch-none"
            >
              <div
                className={`h-14 w-2.5 rounded-full flex items-center justify-center transition-colors ${
                  draggingHandle === 'list'
                    ? 'bg-[#FFE4E6] text-[#E11D48]'
                    : 'bg-transparent text-[#CBD5E1] group-hover:bg-[#FFE4E6] group-hover:text-[#E11D48]'
                }`}
              >
                <GripVertical className="w-3 h-3" />
              </div>
            </div>

            {activePost && (
              <>
                {/* Col 2: Always-visible full-height 1:1 phone preview (zero outer scroll) */}
                <div
                  style={{ '--notes-preview-w': `${previewWidth}px` } as React.CSSProperties}
                  className="w-full xl:w-[var(--notes-preview-w)] xl:min-h-0 xl:h-full shrink-0 ts-card p-2.5 flex flex-col overflow-hidden"
                >
                  <XhsOneToOnePreview
                    authorName={activeBloggerName}
                    authorHandle={creatorMap[activePost.creatorId]?.xhsHandle}
                    title={previewTitle}
                    body={previewBody}
                    tags={previewTags}
                    imageUrls={activePost.imageUrls || []}
                    activeSlideIndex={activeSlideIdx}
                    onSlideChange={setActiveSlideIdx}
                    onZoomImage={onZoomImage}
                    statusBadge={publishStatusBadge(activePost.publishStatus).label}
                    isDraftPreview={activePost.publishStatus !== 'monitored_published'}
                    fitViewport={isXlViewport}
                    compact={!isXlViewport}
                  />
                </div>

                {/* Splitter 2: 1:1 preview | right review & actions */}
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="调节 1:1 预览与详情比例"
                  title="左右拖动调节预览与详情比例，双击恢复默认"
                  onPointerDown={(e) => startResize('preview', e)}
                  onDoubleClick={() => resetWidth('preview')}
                  className="hidden xl:flex w-2.5 self-stretch items-center justify-center cursor-col-resize group shrink-0 select-none touch-none"
                >
                  <div
                    className={`h-14 w-2.5 rounded-full flex items-center justify-center transition-colors ${
                      draggingHandle === 'preview'
                        ? 'bg-[#FFE4E6] text-[#E11D48]'
                        : 'bg-transparent text-[#CBD5E1] group-hover:bg-[#FFE4E6] group-hover:text-[#E11D48]'
                    }`}
                  >
                    <GripVertical className="w-3 h-3" />
                  </div>
                </div>

                {/* Col 3: Right review & action console (independent scroll) */}
                <section className="flex-1 min-w-0 w-full xl:min-h-0 xl:h-full xl:overflow-y-auto thin-scroll space-y-2.5 xl:pr-0.5">
                  {/* Action Header */}
                  <div className="ts-card p-3.5 space-y-2.5">
                    {activePost.publishStatus === 'ready' && (
                      <div className="rounded-[6px] border border-[#34D399] bg-[#ECFDF5] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#065F46]">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
                          已下发给博主「今日笔记」
                        </span>
                        <span className="text-[11.5px] font-num text-[#047857]">
                          下发时间：{activePost.confirmedAt || activePost.updatedAt}
                          {activePost.wecomNotify?.note ? ` · ${activePost.wecomNotify.note}` : ''}
                        </span>
                      </div>
                    )}
                    {activePost.publishStatus === 'claimed' && (
                      <div className="rounded-[6px] border border-[#93C5FD] bg-[#EFF6FF] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#1E40AF]">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <CheckCircle2 className="w-4 h-4 text-[#2563EB] shrink-0" />
                          已下发，博主已领取待发布
                        </span>
                        <span className="text-[11.5px] font-num text-[#1D4ED8]">
                          下发：{activePost.confirmedAt || '—'}
                          {activePost.claimedAt ? ` · 领取：${activePost.claimedAt}` : ''}
                        </span>
                      </div>
                    )}
                    {activePost.regenerationRequest &&
                      (activePost.regenerationRequest.status === 'pending' ||
                        activePost.regenerationRequest.status === 'running' ||
                        activePost.regenerationRequest.status === 'failed') && (
                        <RegenerationProgressBar
                          request={activePost.regenerationRequest}
                          actions={
                            (activePost.regenerationRequest.status === 'pending' ||
                              activePost.regenerationRequest.status === 'running' ||
                              activePost.regenerationRequest.status === 'failed') && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={() => setRegenComposerPostId(activePost.id)}
                                  className="px-2.5 py-1 rounded-[5px] border border-current/30 bg-white hover:bg-white/80 text-[11.5px] font-semibold cursor-pointer disabled:opacity-45"
                                >
                                  {activePost.regenerationRequest.status === 'failed'
                                    ? '重新提交'
                                    : '修改意见'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction !== null}
                                  onClick={() => handleCancelRegenerate(activePost)}
                                  className="px-2.5 py-1 rounded-[5px] border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#475569] text-[11.5px] font-medium cursor-pointer disabled:opacity-45"
                                >
                                  取消重生成
                                </button>
                              </>
                            )
                          }
                        />
                      )}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-[4px] text-[11.5px] font-semibold ${
                          publishStatusBadge(activePost.publishStatus).cls
                        }`}
                      >
                        {publishStatusBadge(activePost.publishStatus).label}
                      </span>
                      <span className="text-[13px] font-bold text-[#0F172A]">{activeBloggerName}</span>
                      <code className="px-2 py-0.5 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-mono text-[#475569]">
                        {activePost.hermesMeta?.noteId || activePost.id}
                      </code>
                    </div>
                    <div className="text-[11.5px] text-[#64748B] font-num flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>批次：{activePost.hermesMeta?.batchId || '—'}</span>
                      {activePost.hermesMeta?.runTag && <span>标签：{activePost.hermesMeta.runTag}</span>}
                      <span>发布日：{activePost.hermesMeta?.publishDate || activePost.dateStr}</span>
                      <span>
                        风格：{activePost.hermesMeta?.styleLabel || activePost.hermesMeta?.subVariant || activePost.hermesMeta?.visualTemplate || '—'}
                      </span>
                      <span>
                        QA：{activePost.hermesMeta?.qaPassed ? 'PASS' : 'WARN'}
                      </span>
                      <span>AI 图数：{activePost.hermesMeta?.aiSkuCount ?? 0}</span>
                    </div>
                  </div>

                  {/* Action buttons strictly governed by publishStatus */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {activePost.publishStatus === 'pending_confirm' && (
                      <>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleDispatch(activePost)}
                          className="ts-btn-accent px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {busyAction === 'dispatch' ? '下发中...' : '下发给博主'}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            setRegenComposerPostId((prev) =>
                              prev === activePost.id ? '' : activePost.id
                            )
                          }
                          className={`px-3 py-1.5 rounded-[5px] border text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                            regenComposerPostId === activePost.id
                              ? 'border-[#E11D48] bg-[#FFF1F2] text-[#BE123C]'
                              : regenHasDraft
                                ? 'border-[#FDA4AF] bg-[#FFF1F2]/60 text-[#BE123C]'
                                : 'border-[#CBD5E1] bg-white hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C] text-[#334155]'
                          }`}
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          {activePost.regenerationRequest?.status === 'pending' ||
                          activePost.regenerationRequest?.status === 'running'
                            ? '修改重生成意见'
                            : regenComposerPostId === activePost.id
                              ? '收起修改框'
                              : regenHasDraft
                                ? '继续填写意见'
                                : '重新生成'}
                          {regenHasDraft && regenComposerPostId !== activePost.id && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#E11D48]" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleDelete(activePost)}
                          className="px-3 py-1.5 rounded-[5px] border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </>
                    )}

                    {(activePost.publishStatus === 'ready' || activePost.publishStatus === 'claimed') && (
                      <>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleRecall(activePost)}
                          className="px-3 py-1.5 rounded-[5px] border border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          {busyAction === 'recall' ? '撤回中...' : '撤回'}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleMarkPublished(activePost)}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                          标记已发布
                        </button>
                      </>
                    )}

                    {activePost.publishStatus === 'monitored_published' && (
                      <div className="inline-flex flex-wrap items-center gap-2 text-[12px] text-[#065F46] font-semibold">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>已核销发布</span>
                        {activePost.monitorSummary && (
                          <button
                            type="button"
                            onClick={() => onOpenMonitorForPost?.(activePost.id)}
                            title="点击跳转到效果监控查看 8 阶梯成长曲线"
                            className="px-2 py-0.5 rounded-full bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] hover:bg-[#FFE4E6] text-[11px] font-num font-semibold cursor-pointer"
                          >
                            赞 {activePost.monitorSummary.likes} · 藏 {activePost.monitorSummary.saves} · 评 {activePost.monitorSummary.comments}
                            {activePost.monitorSummary.wcm !== null ? ` · WCM ${activePost.monitorSummary.wcm.toFixed(2)}x` : ''}
                            {activePost.monitorSummary.manualExposure !== null
                              ? ` · 眼 ${activePost.monitorSummary.manualExposure}`
                              : ''}
                          </button>
                        )}
                        {activePost.publishedNoteUrl && (
                          <a
                            href={activePost.publishedNoteUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[#E11D48] hover:underline inline-flex items-center gap-0.5 font-medium"
                          >
                            查看笔记
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                  </div>

                  {/* Non-blocking inline regeneration composer (side-by-side with live 1:1 preview) */}
                  {activePost.publishStatus === 'pending_confirm' &&
                    regenComposerPostId === activePost.id && (
                      <RegenerateNoteInlineComposer
                        post={activePost}
                        submitting={regenSubmitting}
                        onCollapse={() => setRegenComposerPostId('')}
                        onSubmit={handleSubmitRegenerate}
                        onDraftChange={setRegenHasDraft}
                      />
                    )}
                </div>

                {/* Historical Version Switcher (V1 original -> V2 regenerated -> ...) */}
                {topicVersions.length > 1 && activeVersion && (
                  <div className="ts-card p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[13px] font-bold text-[#0F172A]">笔记版本（V1 原版保留）</div>
                      <span className="text-[11px] text-[#64748B] font-num">
                        共 {topicVersions.length} 个版本，点 V1 可随时回看原笔记
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {topicVersions.map((ver) => {
                        const isCur = activeVersion.batchId === ver.batchId;
                        return (
                          <button
                            key={ver.batchId}
                            type="button"
                            onClick={() => {
                              if (ver.isLatest) {
                                setViewedVersionPostId('');
                              } else {
                                setViewedVersionPostId(ver.primaryPost.id);
                              }
                            }}
                            className={`rounded-[6px] border px-3 py-1.5 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                              isCur
                                ? 'bg-[#0F172A] border-[#0F172A] text-white font-semibold'
                                : 'bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#94A3B8] text-[#0F172A]'
                            }`}
                          >
                            <span className="font-num font-bold">{ver.label}</span>
                            <span className="text-[11px] opacity-80">
                              {ver.isOriginal ? '原版' : ver.isLatest ? '当前最新' : '历史改版'}
                            </span>
                            <code className={`text-[10px] font-mono ${isCur ? 'opacity-80' : 'text-[#64748B]'}`}>
                              {ver.batchId}
                            </code>
                          </button>
                        );
                      })}
                    </div>
                    {(() => {
                      const allReqs = topicVersions.flatMap((v) =>
                        v.posts.flatMap((p) => {
                          const list = [];
                          if (p.regenerationRequest) list.push(p.regenerationRequest);
                          if (Array.isArray(p.regenerationHistory)) {
                            list.push(...p.regenerationHistory);
                          }
                          return list;
                        })
                      );
                      const seen = new Set<string>();
                      const uniqCompleted = allReqs.filter((r) => {
                        if (!r || r.status !== 'completed' || !r.completedByBatchId) return false;
                        if (seen.has(r.requestId)) return false;
                        seen.add(r.requestId);
                        return true;
                      });
                      const incoming = uniqCompleted.find(
                        (r) => r.completedByBatchId === activeVersion.batchId
                      );
                      const outgoing = uniqCompleted.find(
                        (r) => r.previousBatchId === activeVersion.batchId
                      );
                      const shown = incoming || outgoing;
                      if (!shown) return null;
                      const fromVer = topicVersions.find((v) => v.batchId === shown.previousBatchId);
                      const toVer = topicVersions.find((v) => v.batchId === shown.completedByBatchId);
                      const pairLabel =
                        fromVer && toVer
                          ? `${fromVer.label} → ${toVer.label}`
                          : `${shown.previousBatchId || '原版'} → ${shown.completedByBatchId}`;
                      return (
                        <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-[11.5px] text-[#334155] space-y-0.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#0F172A]">
                              {pairLabel} 修改意见
                            </span>
                            <span className="text-[11px] text-[#64748B] font-num">
                              {shown.requestedBy} · {shown.requestedAt}
                            </span>
                          </div>
                          <div className="text-[#1E293B] break-words">{shown.feedback}</div>
                          {shown.progressMessage && (
                            <div className="text-[11px] text-[#64748B] break-words">
                              {shown.progressMessage}
                            </div>
                          )}
                          {Array.isArray(shown.unsupportedNotes) && shown.unsupportedNotes.length > 0 && (
                            <div className="rounded bg-[#FFFBEB] border border-[#FDE68A] px-2 py-1 text-[11px] text-[#92400E] break-words">
                              <strong>未修改（当前模板不支持）：</strong>
                              {shown.unsupportedNotes.join('；')}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Style Variant Switcher (pure-text compact buttons) */}
                {activeGroup && (activeVersion?.posts || activeGroup.variants).length > 1 && (
                  <div className="ts-card p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[13px] font-bold text-[#0F172A]">风格版本</div>
                      <span className="text-[11px] text-[#64748B] font-num">
                        共 {(activeVersion?.posts || activeGroup.variants).length} 套风格（切换后下方操作仅针对当前选中套生效）
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(activeVersion?.posts || activeGroup.variants).map((variant, idx) => {
                        const isSelected = variant.id === activePost.id;
                        const st = publishStatusBadge(variant.publishStatus);
                        const label = formatStyleTabLabel(variant, idx);
                        return (
                          <button
                            key={variant.id}
                            type="button"
                            onClick={() => {
                              if (activeVersion && !activeVersion.isLatest) {
                                setViewedVersionPostId(variant.id);
                              } else {
                                selectPostSafely(variant.id);
                              }
                            }}
                            className={`rounded-[6px] border px-3 py-1.5 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-[#FFF1F2] border-[#E11D48] text-[#9F1239] font-semibold'
                                : 'bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#94A3B8] text-[#0F172A]'
                            }`}
                          >
                            <span>{label}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${st.cls}`}
                            >
                              {st.label}
                            </span>
                            {variant.regenerationRequest &&
                            (variant.regenerationRequest.status === 'running' ||
                              variant.regenerationRequest.status === 'pending' ||
                              variant.regenerationRequest.status === 'failed') ? (
                              <RegenerationStatusBadge request={variant.regenerationRequest} />
                            ) : (
                              variant.humanRating?.grade === 'fail' && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-[#FEF2F2] text-[#991B1B]">
                                  不及格
                                </span>
                              )
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Linked Fuxi Topic Card (unidirectional) */}
                <div className="ts-card p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12.5px] font-bold text-[#0F172A]">关联伏羲选题</span>
                      <code className="px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-mono text-[#475569]">
                        {activePost.externalTopicId || activePost.hermesMeta?.topicId || '未标注'}
                      </code>
                      {linkedTopic?.humanRating?.grade && TOPIC_GRADE_META[linkedTopic.humanRating.grade] && (
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            TOPIC_GRADE_META[linkedTopic.humanRating.grade].cls
                          }`}
                        >
                          {TOPIC_GRADE_META[linkedTopic.humanRating.grade].label}
                        </span>
                      )}
                    </div>
                    {linkedTopic && (
                      <button
                        type="button"
                        onClick={() => setTopicExpanded((v) => !v)}
                        className="text-[12px] text-[#475569] hover:text-[#0F172A] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {topicExpanded ? '收起详情' : '展开标题方向与对标'}
                        {topicExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  {linkedTopic ? (
                    <div className="text-[12px] space-y-1.5 text-[#334155]">
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        <span>
                          <strong className="text-[#64748B]">核心搜词：</strong>
                          {linkedTopic.fuxiData?.searchCoreQuery || '—'}
                        </span>
                        <span>
                          <strong className="text-[#64748B]">主 SKU：</strong>
                          {linkedTopic.fuxiData?.primarySkuName || '—'}
                        </span>
                        {(linkedTopic.fuxiData?.secondarySkus || []).length > 0 && (
                          <span>
                            <strong className="text-[#64748B]">副 SKU：</strong>
                            {linkedTopic.fuxiData!.secondarySkus.join('、')}
                          </span>
                        )}
                      </div>
                      <div className="break-words">
                        <strong className="text-[#64748B]">切口方向：</strong>
                        {linkedTopic.fuxiData?.angleStance ||
                          linkedTopic.fuxiData?.coreAngle ||
                          linkedTopic.summary ||
                          '—'}
                      </div>
                      {topicExpanded && (
                        <div className="pt-2 mt-2 border-t border-[#E2E8F0] grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div>
                            <div className="text-[11px] font-semibold text-[#64748B] mb-1">
                              标题方向
                            </div>
                            <ul className="space-y-1">
                              {(linkedTopic.fuxiData?.titleDirections || []).map((t, idx) => (
                                <li key={idx}>
                                  {idx + 1}. {t}
                                </li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <div className="text-[11px] font-semibold text-[#64748B] mb-1">
                              对标链接
                            </div>
                            <ul className="space-y-1">
                              {(linkedTopic.fuxiData?.benchmarkRefs || []).map((r, idx) => (
                                <li key={idx}>
                                  {r.noteUrl ? (
                                    <a
                                      href={r.noteUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-[#E11D48] hover:underline inline-flex items-center gap-1"
                                    >
                                      {r.title || r.noteUrl}
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  ) : (
                                    r.title
                                  )}
                                  <span className="text-[#64748B] font-num ml-1">
                                    (赞 {r.likes}
                                    {r.slr !== null ? ` · SLR ${r.slr}` : ''})
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-[12px] text-[#94A3B8]">
                      当前未在伏羲选题列表中匹配到对应选题。
                    </div>
                  )}
                </div>

                {/* Readonly Content Details (Slides, Title, Body, Comments) */}
                <div className="ts-card p-3.5 space-y-3.5 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
                    <div className="text-[13px] font-bold text-[#0F172A]">
                      成品内容（{editingCopy ? '编辑中' : '支持编辑文案'}）
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-[#64748B] font-num">
                        共 {(activePost.imageUrls || []).length} 张成图
                      </span>
                      {activePost.publishStatus !== 'monitored_published' && !editingCopy && (
                        <button
                          type="button"
                          onClick={() => {
                            setTitleDraft(activePost.title || '');
                            setBodyDraft(activePost.body || '');
                            setTagsDraft((activePost.tags || []).join(' '));
                            setPinnedCommentDraft(activePost.commentFlywheel?.pinnedComment || '');
                            setEditingCopy(true);
                          }}
                          className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          编辑文案
                        </button>
                      )}
                      {editingCopy && (
                        <>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleSaveCopyEdit(activePost)}
                            className="ts-btn-accent px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Save className="w-3 h-3" />
                            {busyAction === 'copy' ? '保存中...' : '保存修改'}
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => setEditingCopy(false)}
                            className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                            取消
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    {/* Ordered Slides */}
                    <div>
                      <div className="text-[11.5px] font-semibold text-[#64748B] mb-2 font-num">
                        配图（共 {(activePost.imageUrls || []).length} 张）
                      </div>
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(116px,1fr))] gap-2.5">
                          {(activePost.imageUrls || []).map((url, idx) => {
                            const isActiveSlide = idx === activeSlideIdx;
                            return (
                              <div
                                key={`${url}-${idx}`}
                                className={`group relative aspect-[3/4] rounded-[6px] overflow-hidden border bg-[#F3F5F8] transition-all ${
                                  isActiveSlide
                                    ? 'ring-2 ring-[#E11D48] border-[#E11D48]'
                                    : 'border-[#E2E8F0] hover:border-[#94A3B8]'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => setActiveSlideIdx(idx)}
                                  title={`切换到第 ${idx + 1} 张 1:1 预览`}
                                  className="w-full h-full block cursor-pointer"
                                >
                                  <img
                                    src={url}
                                    alt={`图 ${idx + 1}`}
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                                <span
                                  className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-white text-[10.5px] font-num pointer-events-none ${
                                    isActiveSlide ? 'bg-[#E11D48]' : 'bg-black/65'
                                  }`}
                                >
                                  图 {idx + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onZoomImage(activePost.imageUrls || [], idx);
                                  }}
                                  title={`放大查看图 ${idx + 1}`}
                                  aria-label={`放大查看图 ${idx + 1}`}
                                  className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer transition-colors"
                                >
                                  <ZoomIn className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Title & Alt titles */}
                      <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1.5">
                        <div className="text-[11px] font-semibold text-[#64748B] font-num">
                          定稿标题（{[...(editingCopy ? titleDraft : activePost.title)].length} 字）
                        </div>
                        {editingCopy ? (
                          <input
                            type="text"
                            value={titleDraft}
                            onChange={(e) => setTitleDraft(e.target.value)}
                            className="ts-input w-full px-2.5 py-1.5 text-[14px] font-bold bg-white"
                            maxLength={60}
                          />
                        ) : (
                          <div className="text-[15px] font-bold text-[#0F172A] break-words">
                            {activePost.title}
                          </div>
                        )}
                        {(activePost.alternativeTitles || []).length > 0 && (
                          <div className="text-[11.5px] text-[#475569] flex flex-wrap gap-1.5 pt-1">
                            <span className="text-[#64748B]">备选：</span>
                            {activePost.alternativeTitles.map((t, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={() => {
                                  if (editingCopy) setTitleDraft(t);
                                }}
                                className={`px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] ${
                                  editingCopy ? 'hover:border-[#E11D48] cursor-pointer' : ''
                                }`}
                              >
                                {t}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Body & Tags */}
                      <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-2">
                        <div className="text-[11px] font-semibold text-[#64748B]">正文与话题</div>
                        {editingCopy ? (
                          <div className="space-y-2">
                            <textarea
                              rows={8}
                              value={bodyDraft}
                              onChange={(e) => setBodyDraft(e.target.value)}
                              className="ts-input w-full px-2.5 py-2 text-[13px] bg-white leading-relaxed"
                            />
                            <div>
                              <label className="block text-[11px] text-[#64748B] mb-1">
                                话题标签（空格或逗号分隔）
                              </label>
                              <input
                                type="text"
                                value={tagsDraft}
                                onChange={(e) => setTagsDraft(e.target.value)}
                                className="ts-input w-full px-2.5 py-1.5 text-[12px] bg-white"
                              />
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="text-[13px] text-[#0F172A] whitespace-pre-wrap leading-relaxed break-words">
                              {activePost.body || '（无正文纯图笔记）'}
                            </div>
                            {(activePost.tags || []).length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {activePost.tags.map((tag, i) => (
                                  <span key={i} className="text-[12px] text-[#2563EB] font-medium">
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {/* Comment Flywheel */}
                      {(editingCopy ||
                        (activePost.commentFlywheel &&
                          (activePost.commentFlywheel.pinnedComment ||
                            (activePost.commentFlywheel.quickReplies || []).length > 0))) && (
                        <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-2">
                          <div className="text-[11px] font-semibold text-[#64748B]">
                            评论区置顶首评与回复话术
                          </div>
                          {editingCopy ? (
                            <input
                              type="text"
                              value={pinnedCommentDraft}
                              onChange={(e) => setPinnedCommentDraft(e.target.value)}
                              placeholder="置顶首评内容..."
                              className="ts-input w-full px-2.5 py-1.5 text-[12.5px] bg-white"
                            />
                          ) : (
                            activePost.commentFlywheel?.pinnedComment && (
                              <div className="rounded-[6px] bg-white border border-[#E2E8F0] p-2.5 text-[12.5px] text-[#0F172A] break-words">
                                <span className="text-[11px] font-semibold text-[#E11D48] mr-1.5">
                                  置顶首评
                                </span>
                                {activePost.commentFlywheel.pinnedComment}
                              </div>
                            )
                          )}
                          {(activePost.commentFlywheel?.quickReplies || []).length > 0 && (
                            <div className="space-y-1.5">
                              {activePost.commentFlywheel!.quickReplies.map((q, i) => (
                                <div
                                  key={i}
                                  className="rounded-[6px] bg-white border border-[#E2E8F0] p-2.5 text-[12px] break-words"
                                >
                                  {q.question && (
                                    <div className="text-[#64748B] mb-0.5">问：{q.question}</div>
                                  )}
                                  <div className="text-[#0F172A]">答：{q.reply}</div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
