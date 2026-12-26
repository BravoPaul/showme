import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  GripVertical,
  Palette,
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
    return { label: '已下发', cls: 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]' };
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
  const [batchFilter, setBatchFilter] = useState<string>('all');
  const [bloggerFilter, setBloggerFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [ratingFilter, setRatingFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string>('');
  const [activeSlideIdx, setActiveSlideIdx] = useState<number>(0);
  const [topicExpanded, setTopicExpanded] = useState(false);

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
  const [ratingGradeDraft, setRatingGradeDraft] = useState<'pass' | 'fail' | ''>('');
  const [ratingReasonDraft, setRatingReasonDraft] = useState('');
  const [editingCopy, setEditingCopy] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [pinnedCommentDraft, setPinnedCommentDraft] = useState('');

  const filteredPosts = useMemo(() => {
    return hermesPosts
      .filter((p) => {
        const d = p.hermesMeta?.publishDate || p.dateStr || '';
        if (dateFilter !== 'all' && d !== dateFilter) return false;
        if (batchFilter !== 'all' && p.hermesMeta?.batchId !== batchFilter) return false;
        if (bloggerFilter !== 'all' && p.creatorId !== bloggerFilter) return false;
        if (statusFilter !== 'all' && p.publishStatus !== statusFilter) return false;
        const g = p.humanRating?.grade;
        if (ratingFilter === 'unrated') return !g;
        if (ratingFilter !== 'all') return g === ratingFilter;
        return true;
      })
      .sort((a, b) => {
        const ba = a.hermesMeta?.batchId || '';
        const bb = b.hermesMeta?.batchId || '';
        if (ba !== bb) return bb.localeCompare(ba);
        return String(a.hermesMeta?.noteId || a.id).localeCompare(String(b.hermesMeta?.noteId || b.id));
      });
  }, [hermesPosts, dateFilter, batchFilter, bloggerFilter, statusFilter, ratingFilter]);

  useEffect(() => {
    if (focusedPostId && hermesPosts.some((p) => p.id === focusedPostId)) {
      setSelectedId(focusedPostId);
      setDateFilter('all');
      setBatchFilter('all');
      setBloggerFilter('all');
      setStatusFilter('all');
      setRatingFilter('all');
      onClearFocusedPost?.();
    }
  }, [focusedPostId, hermesPosts, onClearFocusedPost]);

  const activePost = useMemo(() => {
    return filteredPosts.find((p) => p.id === selectedId) || filteredPosts[0] || null;
  }, [filteredPosts, selectedId]);

  useEffect(() => {
    setActiveSlideIdx(0);
  }, [activePost?.id]);

  useEffect(() => {
    if (!activePost) {
      setRatingGradeDraft('');
      setRatingReasonDraft('');
      setEditingCopy(false);
      return;
    }
    setRatingGradeDraft(activePost.humanRating?.grade || '');
    setRatingReasonDraft(activePost.humanRating?.reason || '');
    setTitleDraft(activePost.title || '');
    setBodyDraft(activePost.body || '');
    setTagsDraft((activePost.tags || []).join(' '));
    setPinnedCommentDraft(activePost.commentFlywheel?.pinnedComment || '');
    setEditingCopy(false);
    setTopicExpanded(false);
  }, [activePost?.id, activePost?.humanRating?.ratedAt]);

  const stats = useMemo(() => {
    let pending = 0;
    let ready = 0;
    let claimed = 0;
    let published = 0;
    for (const p of hermesPosts) {
      if (p.publishStatus === 'monitored_published') published += 1;
      else if (p.publishStatus === 'claimed') claimed += 1;
      else if (p.publishStatus === 'ready') ready += 1;
      else pending += 1;
    }
    return { total: hermesPosts.length, pending, ready, claimed, published };
  }, [hermesPosts]);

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
      const wcNote = res.wecomNotify?.note ? ` · ${res.wecomNotify.note}` : '';
      onNotify(`已下发《${post.title}》至博主「今日笔记」${wcNote}`);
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

  const handleSubmitRating = async (post: DailyXhsPost) => {
    if (!ratingGradeDraft) {
      onNotify('请先选择「及格」或「不及格」');
      return;
    }
    const reason = ratingReasonDraft.trim();
    if (!reason) {
      onNotify('请填写评分原因（及格和不及格均必填）');
      return;
    }
    setBusyAction('rate');
    try {
      const res = await api.rateXhsPost(post.id, { grade: ratingGradeDraft, reason });
      onXhsPostsChange(res.xhsPosts);
      onNotify(`已提交笔记评分：${ratingGradeDraft === 'pass' ? '及格' : '不及格'}`);
    } catch (err: any) {
      onNotify(`评分提交失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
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
      onNotify('已保存轻量文案微调');
    } catch (err: any) {
      onNotify(`保存失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSwitchLockedSkin = async (post: DailyXhsPost, skinId: string) => {
    setBusyAction('skin');
    try {
      const res = await api.adminUpdateXhsPost(post.id, { selectedSkinId: skinId });
      onXhsPostsChange(res.xhsPosts);
      onNotify(`已切换轻皮肤：${res.post.activeSkin?.name || skinId}`);
    } catch (err: any) {
      onNotify(`切换皮肤失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBusyAction(null);
    }
  };

  const activeCreator = activePost ? creatorMap[activePost.creatorId] : undefined;
  const activeCreatorSkins = activeCreator?.lockedSkins || [];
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
          <h1 className="text-[16px] font-bold text-[#0F172A]">笔记中心（Hermes 只读审阅）</h1>
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-num">
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#0F172A]">
              共 {stats.total}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] text-[#475569]">
              待下发 {stats.pending}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] text-[#92400E] font-semibold">
              已下发 {stats.ready}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#EFF6FF] text-[#1D4ED8] font-semibold">
              已领取 {stats.claimed}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] text-[#065F46] font-semibold">
              已发布 {stats.published}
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

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="ts-input px-2.5 py-1 text-[12px] bg-[#F3F5F8]"
        >
          <option value="all">全部下发状态</option>
          <option value="pending_confirm">待下发</option>
          <option value="ready">已下发</option>
          <option value="claimed">已领取</option>
          <option value="monitored_published">已发布</option>
        </select>

        <select
          value={ratingFilter}
          onChange={(e) => setRatingFilter(e.target.value)}
          className="ts-input px-2.5 py-1 text-[12px] bg-[#F3F5F8]"
        >
          <option value="all">全部评分状态</option>
          <option value="unrated">未评分</option>
          <option value="pass">及格</option>
          <option value="fail">不及格</option>
        </select>

        <span className="ml-auto hidden xl:inline text-[11px] text-[#94A3B8]">
          拖动栏间分隔线可调宽，双击还原默认
        </span>
      </section>

      <main className="flex-1 min-h-0 p-2.5 flex flex-col xl:overflow-hidden">
        {filteredPosts.length === 0 ? (
          <section className="ts-card p-10 text-center space-y-2">
            <div className="text-[14px] font-semibold text-[#0F172A]">暂无符合条件的 Hermes 笔记</div>
            <div className="text-[12px] text-[#64748B]">
              点击右上角「立即同步」扫描 Hermes 结果目录，或调整筛选条件。
            </div>
          </section>
        ) : (
          <div
            ref={mainRowRef}
            className="flex-1 min-h-0 flex flex-col xl:flex-row gap-3 xl:gap-0 items-stretch xl:overflow-hidden"
          >
            {/* Col 1: Left note list */}
            <aside
              style={{ '--notes-list-w': `${listWidth}px` } as React.CSSProperties}
              className="w-full xl:w-[var(--notes-list-w)] xl:min-h-0 xl:h-full shrink-0 ts-card overflow-hidden flex flex-col"
            >
              <div className="px-3 py-2 border-b border-[#E2E8F0] bg-[#F8FAFC] text-[12px] font-semibold text-[#475569] font-num shrink-0">
                筛选结果：{filteredPosts.length} 篇
              </div>
              <div className="flex-1 min-h-0 max-h-[360px] xl:max-h-none overflow-y-auto divide-y divide-[#E2E8F0] thin-scroll">
                {filteredPosts.map((post) => {
                  const active = activePost?.id === post.id;
                  const st = publishStatusBadge(post.publishStatus);
                  const hm = post.hermesMeta;
                  const bName = hm?.bloggerName || creatorMap[post.creatorId]?.name || post.creatorId;
                  return (
                    <button
                      key={post.id}
                      type="button"
                      onClick={() => setSelectedId(post.id)}
                      className={`w-full text-left p-3 flex gap-2.5 cursor-pointer transition-colors ${
                        active ? 'bg-[#FFF1F2]' : 'bg-white hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {post.coverUrl ? (
                        <img
                          src={post.coverUrl}
                          alt=""
                          className="w-12 h-16 rounded-[5px] object-cover border border-[#E2E8F0] shrink-0 bg-[#F3F5F8]"
                        />
                      ) : (
                        <div className="w-12 h-16 rounded-[5px] bg-[#F3F5F8] border border-[#E2E8F0] shrink-0" />
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-[12.5px] font-semibold text-[#0F172A] line-clamp-2 leading-snug">
                          {post.title}
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="text-[#475569] font-medium">{bName}</span>
                          <span className="text-[#94A3B8]">·</span>
                          <span className="text-[#64748B] font-num">{hm?.batchId || post.dateStr}</span>
                          {hm?.batchStatus && (
                            <span
                              className={`px-1 rounded text-[10px] ${
                                hm.batchStatus === 'active'
                                  ? 'bg-[#ECFDF5] text-[#065F46]'
                                  : hm.batchStatus === 'revoked'
                                    ? 'bg-[#FEF2F2] text-[#991B1B]'
                                    : 'bg-[#F1F5F9] text-[#64748B]'
                              }`}
                            >
                              {hm.batchStatus === 'active'
                                ? '最新'
                                : hm.batchStatus === 'revoked'
                                  ? '已作废'
                                  : '历史'}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${st.cls}`}>
                            {st.label}
                          </span>
                          {post.humanRating?.grade === 'pass' && (
                            <span className="px-1.5 py-0.5 rounded text-[10.5px] font-semibold bg-[#ECFDF5] text-[#065F46]">
                              及格
                            </span>
                          )}
                          {post.humanRating?.grade === 'fail' && (
                            <span className="px-1.5 py-0.5 rounded text-[10.5px] font-semibold bg-[#FEF2F2] text-[#991B1B]">
                              不及格
                            </span>
                          )}
                          {!post.humanRating && (
                            <span className="px-1.5 py-0.5 rounded text-[10.5px] bg-[#F8FAFC] text-[#94A3B8]">
                              未评
                            </span>
                          )}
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
                  <div className="ts-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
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
                      <span>模板：{activePost.hermesMeta?.visualTemplate || '—'}</span>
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
                      <div className="inline-flex items-center gap-2 text-[12px] text-[#065F46] font-semibold">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>已核销发布</span>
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

                {/* Stage 0: Locked Skin Switcher */}
                <div className="ts-card p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                      <Palette className="w-4 h-4 text-[#E11D48]" />
                      账号锁定轻皮肤切换（Stage 0 四类原生轻皮肤）
                    </div>
                    <span className="text-[11px] text-[#64748B]">
                      当前：{activePost.activeSkin?.name || activePost.selectedNativeSkinType || activePost.hermesMeta?.visualTemplate || '默认'}
                    </span>
                  </div>
                  {activeCreatorSkins.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {activeCreatorSkins.map((skin) => {
                        const isSelected =
                          activePost.selectedSkinId === skin.skinId ||
                          (!activePost.selectedSkinId &&
                            activePost.hermesMeta?.visualTemplate === skin.nativeSkinType);
                        const disabled =
                          busyAction !== null || activePost.publishStatus === 'monitored_published';
                        return (
                          <button
                            key={skin.skinId}
                            type="button"
                            disabled={disabled}
                            onClick={() => handleSwitchLockedSkin(activePost, skin.skinId)}
                            className={`text-left rounded-[8px] border px-3 py-2 transition-colors cursor-pointer disabled:opacity-50 ${
                              isSelected
                                ? 'bg-[#FFF1F2] border-[#E11D48] text-[#9F1239]'
                                : 'bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#94A3B8] text-[#0F172A]'
                            }`}
                          >
                            <div className="text-[12px] font-semibold truncate">{skin.name}</div>
                            <div className="text-[10.5px] text-[#64748B] font-mono truncate">
                              {skin.nativeSkinType} · {skin.learnedFrom}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-[12px] text-[#94A3B8]">
                      当前账号暂未配置锁定轻皮肤，请前往「账号管理 → 对标与偏好」绑定 1–3 套轻皮肤。
                    </div>
                  )}
                </div>

                {/* Note Rating Card (pass / fail + REQUIRED reason) */}
                <div className="ts-card p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-bold text-[#0F172A]">笔记人工评分</div>
                    {activePost.humanRating ? (
                      <span
                        className={`px-2 py-0.5 rounded-[4px] text-[11.5px] font-semibold ${
                          activePost.humanRating.grade === 'pass'
                            ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                            : 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]'
                        }`}
                      >
                        当前：{activePost.humanRating.grade === 'pass' ? '及格' : '不及格'}（
                        {activePost.humanRating.ratedBy} · {activePost.humanRating.ratedAt}）
                      </span>
                    ) : (
                      <span className="text-[11.5px] text-[#64748B]">未评分</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRatingGradeDraft('pass')}
                      className={`px-3.5 py-1.5 rounded-[5px] text-[12px] font-semibold border cursor-pointer ${
                        ratingGradeDraft === 'pass'
                          ? 'bg-[#ECFDF5] border-[#10B981] text-[#065F46]'
                          : 'bg-white border-[#CBD5E1] text-[#475569] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      及格
                    </button>
                    <button
                      type="button"
                      onClick={() => setRatingGradeDraft('fail')}
                      className={`px-3.5 py-1.5 rounded-[5px] text-[12px] font-semibold border cursor-pointer ${
                        ratingGradeDraft === 'fail'
                          ? 'bg-[#FEF2F2] border-[#EF4444] text-[#991B1B]'
                          : 'bg-white border-[#CBD5E1] text-[#475569] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      不及格
                    </button>
                    <input
                      type="text"
                      value={ratingReasonDraft}
                      onChange={(e) => setRatingReasonDraft(e.target.value)}
                      placeholder="必填：请填写及格或不及格的具体原因..."
                      maxLength={500}
                      className="ts-input flex-1 min-w-[220px] px-3 py-1.5 text-[12px] bg-white"
                    />
                    <button
                      type="button"
                      disabled={
                        busyAction !== null || !ratingGradeDraft || !ratingReasonDraft.trim()
                      }
                      onClick={() => handleSubmitRating(activePost)}
                      className="ts-btn-accent px-4 py-1.5 text-[12px] cursor-pointer disabled:opacity-40"
                    >
                      {busyAction === 'rate'
                        ? '提交中...'
                        : activePost.humanRating
                          ? '更新评分'
                          : '提交评分'}
                    </button>
                  </div>
                </div>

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
                      成品内容（{editingCopy ? '轻改编辑中' : '支持轻改文案'}）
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
                          轻改文案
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
                            {busyAction === 'copy' ? '保存中...' : '保存微调'}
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
