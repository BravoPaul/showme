import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  BenchmarkAccountItem,
  CrawlBenchmarkStatus,
  CrawlKeywordStatus,
  InspirationWallItem,
  InspirationWallResponse,
} from '../../types';
import { api } from '../../api';

interface InspirationWallDrawerProps {
  open: boolean;
  creatorId: string;
  creatorName: string;
  kind: 'keyword' | 'benchmark';
  query: string;
  keywords: string[];
  benchmarks: BenchmarkAccountItem[];
  keywordStatuses: Record<string, CrawlKeywordStatus>;
  benchmarkStatuses: Record<string, CrawlBenchmarkStatus>;
  detailOpen?: boolean;
  borrowingNoteId?: string | null;
  onSwitchTarget: (kind: 'keyword' | 'benchmark', query: string) => void;
  onBorrowTopic: (item: InspirationWallItem) => void;
  onOpenDetail: (item: InspirationWallItem) => void;
  onRefreshTriggered?: () => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

function formatShortDate(dateStr?: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr || '';
  return dateStr.slice(5);
}

function isUnrenderableExternalCover(url?: string): boolean {
  if (!url) return true;
  if (
    url.startsWith('/uploads/') ||
    url.startsWith('/xhs-cache-media/') ||
    url.startsWith('data:')
  )
    return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.includes('rednotecdn.com') || host.includes('xhscdn.com');
  } catch {
    return !url.startsWith('/');
  }
}

export const InspirationWallDrawer: React.FC<InspirationWallDrawerProps> = ({
  open,
  creatorId,
  creatorName,
  kind,
  query,
  keywords,
  benchmarks,
  keywordStatuses,
  benchmarkStatuses,
  detailOpen = false,
  borrowingNoteId = null,
  onSwitchTarget,
  onBorrowTopic,
  onOpenDetail,
  onRefreshTriggered,
  onClose,
  onNotify,
}) => {
  const [data, setData] = useState<InspirationWallResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [noteTypeFilter, setNoteTypeFilter] = useState<'all' | 'video' | 'normal'>('all');
  const [searchText, setSearchText] = useState('');
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});
  const reqSeqRef = useRef(0);

  const liveStatus = useMemo(() => {
    if (kind === 'keyword') {
      const clean = query.replace(/^#/, '').trim();
      return keywordStatuses[clean.toLowerCase()] || null;
    }
    const matchedBm = benchmarks.find(
      (b) => b.id === query || b.nickname === query || b.rawInput === query
    );
    return (
      (matchedBm ? benchmarkStatuses[matchedBm.id] : null) ||
      benchmarkStatuses[query] ||
      Object.values(benchmarkStatuses).find((b) => b.nickname === query || b.rawInput === query) ||
      null
    );
  }, [kind, query, benchmarks, keywordStatuses, benchmarkStatuses]);

  const fetchWall = async () => {
    if (!open || !creatorId || !query) return;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await api.adminGetInspirationWall({
        creatorId,
        kind,
        query,
        noteType: noteTypeFilter,
      });
      if (seq !== reqSeqRef.current) return;
      setData(res);
    } catch (err: any) {
      if (seq !== reqSeqRef.current) return;
      onNotify(err?.message || '读取灵感素材墙失败');
      setData(null);
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setFailedCovers({});
    setData(null);
    setSearchText('');
    void fetchWall();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, creatorId, kind, query, noteTypeFilter]);

  // Reload automatically when background crawl transitions from fetching -> ready/failed
  useEffect(() => {
    if (!open) return;
    if ((liveStatus?.status === 'ready' || liveStatus?.status === 'failed') && data?.syncStatus === 'fetching') {
      void fetchWall();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveStatus?.status, liveStatus?.count]);

  useEffect(() => {
    if (!open || detailOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, detailOpen, onClose]);

  const handleForceRefresh = async () => {
    if (!creatorId || !query || refreshing) return;
    setRefreshing(true);
    try {
      const res = await api.adminSyncTopicInspirations({
        creatorId,
        scope: kind === 'keyword' ? 'keywords' : 'benchmarks',
        targetQuery: query,
        forceRefresh: true,
      });
      if (res.warnings?.length) {
        onNotify(res.warnings[0]);
      } else {
        onNotify(
          data?.justOneBatchEnabled === false
            ? `已刷新「${query}」本地缓存`
            : `已刷新「${query}」爆款笔记`
        );
      }
      onRefreshTriggered?.();
      await fetchWall();
    } catch (err: any) {
      onNotify(err?.message || '刷新失败');
    } finally {
      setRefreshing(false);
    }
  };

  const filteredItems = useMemo(() => {
    const items = data?.items || [];
    const kw = searchText.trim().toLowerCase();
    if (!kw) return items;
    return items.filter((it) => {
      const hay = `${it.title} ${it.descSnippet || ''} ${it.authorNickname || ''}`.toLowerCase();
      return hay.includes(kw);
    });
  }, [data, searchText]);

  const isFetching = data?.syncStatus === 'fetching' || liveStatus?.status === 'fetching';
  const isPendingT1 =
    !isFetching && (data?.syncStatus === 'pending_t1' || liveStatus?.status === 'pending_t1');
  const isFailed =
    !isFetching &&
    !isPendingT1 &&
    (data?.syncStatus === 'failed' || liveStatus?.status === 'failed');
  const failError = data?.error || (liveStatus as any)?.error || '';

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-[#0F172A]/40 modal-backdrop-contain"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="灵感笔记墙抽屉"
        onClick={(e) => e.stopPropagation()}
        className="w-full lg:w-[76vw] max-w-[1140px] h-full bg-white shadow-2xl border-l border-[#E2E8F0] flex flex-col modal-panel-contain"
      >
        {/* Top Drawer Header */}
        <header className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15.5px] font-bold text-[#0F172A] truncate">
                {kind === 'keyword' ? `关键词爆款前 20 · #${query}` : `对标账号近 30 天 · ${query}`}
              </h2>
              {isFetching ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[11px] font-semibold">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  爆款抓取中…
                </span>
              ) : data?.fromGlobalCache ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[11px] font-semibold">
                  <CheckCircle2 className="w-3 h-3" />
                  命中全局共享缓存 · 零额度消耗
                </span>
              ) : null}
            </div>
            <div className="text-[11.5px] text-[#64748B] font-num">
              博主：{creatorName}
              {data?.lastSyncedAt ? ` · 更新于 ${data.lastSyncedAt}` : ''}
              {` · 共 ${filteredItems.length} 篇`}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={refreshing || isFetching}
              onClick={handleForceRefresh}
              className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing
                ? '刷新中...'
                : data?.justOneBatchEnabled === false
                  ? '刷新缓存'
                  : '强制刷新'}
            </button>
            <button
              type="button"
              aria-label="关闭灵感抽屉"
              onClick={onClose}
              className="w-8 h-8 rounded-[6px] border border-[#E2E8F0] hover:bg-[#F1F5F9] flex items-center justify-center text-[#475569] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Instant In-Drawer Switcher (All Benchmarks + All Keywords) */}
        <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {benchmarks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-[#64748B] inline-flex items-center gap-1 mr-0.5">
                  <Users className="w-3 h-3" />
                  对标账号
                </span>
                {benchmarks.map((bm) => {
                  const key = bm.nickname || bm.rawInput;
                  const active = kind === 'benchmark' && (query === bm.nickname || query === bm.id || query === bm.rawInput);
                  const st = benchmarkStatuses[bm.id] || null;
                  return (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={() => onSwitchTarget('benchmark', bm.nickname || bm.rawInput)}
                      className={`px-2.5 py-1 rounded-[5px] text-[12px] border cursor-pointer transition-colors inline-flex items-center gap-1 ${
                        active
                          ? 'bg-[#0F172A] text-white border-[#0F172A] font-semibold'
                          : 'bg-white text-[#334155] border-[#CBD5E1] hover:border-[#0F172A]'
                      }`}
                    >
                      <span>{key}</span>
                      {st?.status === 'fetching' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : st?.status === 'pending_t1' ? (
                        <span className={`text-[10.5px] ${active ? 'text-white/80' : 'text-[#64748B]'}`}>
                          明日
                        </span>
                      ) : st?.count ? (
                        <span className={`text-[10.5px] font-num ${active ? 'text-white/80' : 'text-[#64748B]'}`}>
                          {st.count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}

            {keywords.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-[#64748B] mr-0.5">赛道关键词</span>
                {keywords.map((kw) => {
                  const active = kind === 'keyword' && query.replace(/^#/, '').trim() === kw.replace(/^#/, '').trim();
                  const st = keywordStatuses[kw.replace(/^#/, '').trim().toLowerCase()] || null;
                  return (
                    <button
                      key={kw}
                      type="button"
                      onClick={() => onSwitchTarget('keyword', kw)}
                      className={`px-2.5 py-1 rounded-[5px] text-[12px] border cursor-pointer transition-colors inline-flex items-center gap-1 ${
                        active
                          ? 'bg-[#E11D48] text-white border-[#E11D48] font-semibold'
                          : 'bg-white text-[#334155] border-[#CBD5E1] hover:border-[#E11D48]'
                      }`}
                    >
                      <span>#{kw}</span>
                      {st?.status === 'fetching' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : st?.status === 'pending_t1' ? (
                        <span className={`text-[10.5px] ${active ? 'text-white/85' : 'text-[#64748B]'}`}>
                          明日
                        </span>
                      ) : st?.count ? (
                        <span className={`text-[10.5px] font-num ${active ? 'text-white/85' : 'text-[#64748B]'}`}>
                          {st.count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(
                [
                  ['all', '全部'],
                  ['video', '仅看视频'],
                  ['normal', '仅看图文'],
                ] as Array<['all' | 'video' | 'normal', string]>
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setNoteTypeFilter(k)}
                  className={`px-2.5 py-1 rounded-[4px] border text-[11.5px] cursor-pointer ${
                    noteTypeFilter === k
                      ? 'bg-[#0F172A] text-white border-[#0F172A] font-medium'
                      : 'bg-white text-[#475569] border-[#E2E8F0]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="筛选标题、正文或博主..."
                className="ts-input w-full pl-8 pr-2.5 py-1 text-[12px] bg-white"
              />
            </div>
          </div>
        </div>

        {/* Live Crawling Progress Banner */}
        {isFetching && (
          <div className="mx-5 mt-3 rounded-[6px] bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2.5 flex items-center gap-2 text-[12px] text-[#92400E] shrink-0">
            <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#D97706]" />
            <span>
              当前{kind === 'keyword' ? `关键词「#${query}」的前 20 爆款` : `对标账号「${query}」近 30 天笔记`}正在抓取中，完成后将自动展示并全团队共享缓存（其他博主再用同词零重复抓取）。
            </span>
          </div>
        )}

        {/* 4-Column Flat 3:4 Cover Grid */}
        <div className="flex-1 overflow-y-auto thin-scroll p-5">
          {loading ? (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-[10px] border border-[#E2E8F0] overflow-hidden animate-pulse bg-white"
                >
                  <div className="aspect-[3/4] bg-[#E9EDF2]" />
                  <div className="p-3 space-y-2">
                    <div className="h-3.5 bg-[#E9EDF2] rounded w-4/5" />
                    <div className="h-3 bg-[#E9EDF2] rounded w-2/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="ts-card p-12 text-center space-y-3">
              <div className="text-[14px] font-semibold text-[#0F172A]">
                {isFetching
                  ? '爆款数据正在抓取中，请稍候几秒...'
                  : isPendingT1
                    ? `「${query}」暂未入库，预计明天（T+1）准备好数据`
                    : isFailed
                      ? `抓取失败：${failError || '暂未获取到公开内容'}`
                      : kind === 'keyword'
                        ? `暂无「#${query}」的爆款缓存`
                        : `暂无对标账号「${query}」的近 30 天笔记`}
              </div>
              <p className="text-[12px] text-[#64748B]">
                {isFetching
                  ? '抓取完成后列表将自动刷新，无需重复点击。'
                  : isPendingT1
                    ? '今日新加的博主 / 对标 / 关键词数据会在明天准备好；若刚同步落盘，可点击下方按钮刷新本地缓存。'
                    : isFailed
                      ? '请检查密钥配置或账号公开状态后，点击下方按钮重试。'
                      : '可点击右上角刷新按钮查看最新数据，完成后全团队所有博主共享缓存。'}
              </p>
              {!isFetching && (
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={handleForceRefresh}
                  className="ts-btn-secondary px-4 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  {refreshing
                    ? '刷新中...'
                    : isPendingT1 || data?.justOneBatchEnabled === false
                      ? '刷新本地缓存'
                      : '立即重试抓取'}
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {filteredItems.map((item, idx) => {
                const coverKey = `${kind}:${query}:${item.noteId}`;
                const coverFailed =
                  Boolean(failedCovers[coverKey]) ||
                  !item.coverUrl ||
                  isUnrenderableExternalCover(item.coverUrl);
                const isRich =
                  item.contentCompleteness === 'full' ||
                  String(item.fullDesc || '').trim().length >= 20 ||
                  String(item.videoTranscript || '').trim().length >= 20;
                const cmtCount = Number(item.topCommentsCount ?? item.topComments?.length ?? 0);
                const isBorrowingThis = borrowingNoteId === item.noteId;
                return (
                  <div
                    key={`${item.noteId}-${idx}`}
                    className="group bg-white rounded-[10px] border border-[#E2E8F0] hover:border-[#94A3B8] hover:shadow-md transition-all overflow-hidden flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenDetail(item)}
                      className="text-left flex-1 flex flex-col cursor-pointer"
                    >
                      <div className="relative w-full aspect-[3/4] bg-[#F1F5F9] overflow-hidden">
                        {!coverFailed ? (
                          <img
                            src={item.coverUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            onError={() =>
                              setFailedCovers((prev) => ({ ...prev, [coverKey]: true }))
                            }
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-[#FFF1F2] via-[#F8FAFC] to-[#E2E8F0] pt-10 px-3.5 pb-3.5 flex flex-col justify-between gap-2">
                            <span className="text-[10.5px] font-semibold text-[#BE123C]/80">
                              {item.type === 'video' ? '视频笔记' : '图文笔记'}
                            </span>
                            <div className="text-[13.5px] font-bold text-[#0F172A] leading-snug line-clamp-4">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-[#64748B] line-clamp-2">
                              {item.descSnippet || '点击查看详情'}
                            </div>
                          </div>
                        )}
                        <span
                          className={`absolute top-2 left-2 px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-semibold ${
                            item.type === 'video'
                              ? 'bg-[#E11D48] text-white'
                              : 'bg-[#0F172A]/70 text-white'
                          }`}
                        >
                          {item.type === 'video' ? '视频' : '图文'}
                        </span>
                        <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-[4px] bg-[#0F172A]/65 text-white text-[10.5px] font-num">
                          {kind === 'keyword'
                            ? `第${item.rank || idx + 1}名`
                            : item.publishDateStr
                              ? formatShortDate(item.publishDateStr)
                              : item.timeDesc || `第${idx + 1}篇`}
                        </span>
                      </div>
                      <div className="p-2.5 space-y-1 flex-1">
                        <div className="text-[12.5px] font-semibold text-[#0F172A] leading-snug line-clamp-2">
                          {item.title}
                        </div>
                        {item.authorNickname && (
                          <div className="text-[11px] text-[#64748B] truncate">
                            {item.authorNickname}
                          </div>
                        )}
                        <div className="flex items-center justify-between text-[11px] text-[#64748B] font-num pt-0.5">
                          <span>赞 {item.likes}</span>
                          <span>藏 {item.collected}</span>
                          <span>评 {item.comments}</span>
                        </div>
                        <div className="pt-0.5">
                          {isRich ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[10px] font-medium">
                              含正文{cmtCount > 0 ? ` · ${cmtCount}评` : ''}
                            </span>
                          ) : (
                            <span
                              title="点击借这篇出题时将优先单篇补抓正文"
                              className="inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[10px] font-medium"
                            >
                              仅封面标题
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="px-2.5 pb-2.5 pt-1 flex items-center gap-1.5 border-t border-[#F1F5F9]">
                      <button
                        type="button"
                        disabled={Boolean(borrowingNoteId)}
                        title="生成 2 条双轨选题：① 原篇同题版 + ② AI 综合最优版"
                        onClick={() => onBorrowTopic(item)}
                        className="flex-1 ts-btn-secondary py-1 text-[11.5px] font-medium text-[#BE123C] border-[#FECDD3] hover:bg-[#FFF1F2] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                      >
                        {isBorrowingThis ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        {isBorrowingThis ? '正在深读出题…' : '借这篇出题'}
                      </button>
                      {item.noteUrl && (
                        <a
                          href={item.noteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="打开小红书原帖"
                          className="p-1.5 rounded-[5px] border border-[#E2E8F0] text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
