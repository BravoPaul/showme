import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Download, ExternalLink, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { ContentTopic, CreatorProfile, DailyXhsPost, ExternalSyncMeta, TrackGroup } from '../../types';
import { api } from '../../api';

interface TopicCenterPanelProps {
  creatorMap: Record<string, CreatorProfile>;
  contentTopics: ContentTopic[];
  trackGroups?: TrackGroup[];
  syncMeta?: ExternalSyncMeta | null;
  onContentTopicsChange: (topics: ContentTopic[]) => void;
  onXhsPostsChange?: (posts: DailyXhsPost[]) => void;
  onSyncMetaChange?: (meta: ExternalSyncMeta | null) => void;
  onNotify: (msg: string) => void;
}

type GradeFilter = 'all' | 'unrated' | 'good' | 'pass' | 'fail' | 'gray_zone' | 'excluded';

const GRADE_OPTIONS: Array<{
  key: 'good' | 'pass' | 'fail';
  label: string;
  priority: string;
  activeCls: string;
  badgeCls: string;
}> = [
  {
    key: 'good',
    label: '选题好',
    priority: 'P0',
    activeCls: 'bg-[#ECFDF5] border-[#10B981] text-[#065F46]',
    badgeCls: 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]',
  },
  {
    key: 'pass',
    label: '选题及格',
    priority: 'P1',
    activeCls: 'bg-[#FFFBEB] border-[#F59E0B] text-[#92400E]',
    badgeCls: 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]',
  },
  {
    key: 'fail',
    label: '选题不及格',
    priority: 'SKIP',
    activeCls: 'bg-[#FEF2F2] border-[#EF4444] text-[#991B1B]',
    badgeCls: 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]',
  },
];

const GRADE_MAP = Object.fromEntries(GRADE_OPTIONS.map((o) => [o.key, o]));

export const TopicCenterPanel: React.FC<TopicCenterPanelProps> = ({
  creatorMap,
  contentTopics,
  trackGroups = [],
  syncMeta,
  onContentTopicsChange,
  onXhsPostsChange,
  onSyncMetaChange,
  onNotify,
}) => {
  const trackNameMap = useMemo(
    () => new Map(trackGroups.map((t) => [t.trackId, t.name])),
    [trackGroups]
  );
  const fuxiTopics = useMemo(
    () => contentTopics.filter((t) => t.sourceType === 'fuxi_outbox'),
    [contentTopics]
  );

  const dates = useMemo(() => {
    const set = new Set<string>();
    fuxiTopics.forEach((t) => {
      const d = t.fuxiData?.date || t.topicDateStr || '';
      if (d) set.add(d);
    });
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [fuxiTopics]);

  const bloggers = useMemo(() => {
    const map = new Map<string, string>();
    fuxiTopics.forEach((t) => {
      const id = t.creatorId || t.fuxiData?.bloggerId || '';
      const name = t.fuxiData?.bloggerName || t.bloggerName || creatorMap[id]?.name || id;
      if (id) map.set(id, name);
    });
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [fuxiTopics, creatorMap]);

  const [dateFilter, setDateFilter] = useState<string>('all');
  const [bloggerFilter, setBloggerFilter] = useState<string>('all');
  const [gradeFilter, setGradeFilter] = useState<GradeFilter>('all');
  const [syncing, setSyncing] = useState(false);
  const [batchExcluding, setBatchExcluding] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<
    Record<string, { grade?: 'good' | 'pass' | 'fail'; note?: string }>
  >({});

  const stats = useMemo(() => {
    const base = fuxiTopics.filter((t) => {
      const d = t.fuxiData?.date || t.topicDateStr || '';
      if (dateFilter !== 'all' && d !== dateFilter) return false;
      if (bloggerFilter !== 'all' && t.creatorId !== bloggerFilter) return false;
      return true;
    });
    let good = 0;
    let pass = 0;
    let fail = 0;
    let unrated = 0;
    let grayPending = 0;
    let grayTotal = 0;
    let excluded = 0;
    for (const t of base) {
      const g = t.humanRating?.grade;
      if (g === 'good') good += 1;
      else if (g === 'pass') pass += 1;
      else if (g === 'fail') fail += 1;
      else unrated += 1;
      const risk = t.adRiskLevel || t.fuxiData?.adRiskLevel || 'clean';
      if (risk === 'gray_zone') {
        grayTotal += 1;
        if (t.adReviewStatus !== 'excluded' && t.adReviewStatus !== 'kept') {
          grayPending += 1;
        }
      }
      if (t.adReviewStatus === 'excluded') excluded += 1;
    }
    return {
      total: base.length,
      rated: good + pass + fail,
      good,
      pass,
      fail,
      unrated,
      grayPending,
      grayTotal,
      excluded,
    };
  }, [fuxiTopics, dateFilter, bloggerFilter]);

  const filteredTopics = useMemo(() => {
    return fuxiTopics
      .filter((t) => {
        const d = t.fuxiData?.date || t.topicDateStr || '';
        if (dateFilter !== 'all' && d !== dateFilter) return false;
        if (bloggerFilter !== 'all' && t.creatorId !== bloggerFilter) return false;
        const g = t.humanRating?.grade;
        const risk = t.adRiskLevel || t.fuxiData?.adRiskLevel || 'clean';
        if (gradeFilter === 'gray_zone') return risk === 'gray_zone';
        if (gradeFilter === 'excluded') return t.adReviewStatus === 'excluded';
        if (gradeFilter === 'unrated') return !g;
        if (gradeFilter !== 'all') return g === gradeFilter;
        return true;
      })
      .sort((a, b) => {
        const da = a.fuxiData?.date || a.topicDateStr || '';
        const db = b.fuxiData?.date || b.topicDateStr || '';
        if (da !== db) return db.localeCompare(da);
        return String(a.externalTopicId || a.id).localeCompare(String(b.externalTopicId || b.id));
      });
  }, [fuxiTopics, dateFilter, bloggerFilter, gradeFilter]);

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await api.runExternalSync();
      onContentTopicsChange(res.contentTopics);
      onXhsPostsChange?.(res.xhsPosts);
      onSyncMetaChange?.(res.syncMeta);
      const fc = res.syncMeta.fuxi;
      const hc = res.syncMeta.hermes;
      onNotify(
        `同步完成：伏羲新导 ${fc.topicsImported} / 更新 ${fc.topicsUpdated}，Hermes 新导 ${hc.notesImported} / 更新 ${hc.notesUpdated}`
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
        type: 'topics',
        format,
        date: dateFilter === 'all' ? undefined : dateFilter,
      });
      onNotify(`已导出选题评分 ${format.toUpperCase()}`);
    } catch (err: any) {
      onNotify(`导出失败：${err?.message || '请稍后重试'}`);
    }
  };

  const handleSubmitRating = async (topic: ContentTopic) => {
    const draft = drafts[topic.id];
    const grade = draft?.grade ?? topic.humanRating?.grade;
    const note = (draft?.note !== undefined ? draft.note : topic.humanRating?.note || '').trim();
    if (!grade) {
      onNotify('请先选择评分等级（选题好 / 选题及格 / 选题不及格）');
      return;
    }
    setSavingId(topic.id);
    try {
      const res = await api.rateTopic(topic.id, { grade, note });
      onContentTopicsChange(res.contentTopics);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[topic.id];
        return next;
      });
      const opt = GRADE_MAP[grade];
      onNotify(`已提交评分：${opt?.label || grade}（${opt?.priority || ''}）`);
    } catch (err: any) {
      onNotify(`评分提交失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSavingId(null);
    }
  };

  const handleAdReview = async (topic: ContentTopic, decision: 'exclude' | 'keep') => {
    setSavingId(topic.id);
    try {
      const reason =
        decision === 'exclude'
          ? topic.grayZoneReason || topic.fuxiData?.grayZoneReason || '灰区广告/刷量人工剔除'
          : '人工复核保留为可用自然选题';
      const res = await api.adReviewTopic(topic.id, { decision, reason });
      onContentTopicsChange(res.contentTopics);
      onNotify(
        decision === 'exclude'
          ? `已剔除灰区广告选题（同步标记不及格 SKIP）`
          : `已保留该选题为正常可用`
      );
    } catch (err: any) {
      onNotify(`操作失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSavingId(null);
    }
  };

  const handleBatchExcludeGray = async () => {
    if (stats.grayPending === 0) return;
    setBatchExcluding(true);
    try {
      const res = await api.batchExcludeGrayTopics({
        date: dateFilter === 'all' ? undefined : dateFilter,
        bloggerId: bloggerFilter === 'all' ? undefined : bloggerFilter,
      });
      onContentTopicsChange(res.contentTopics);
      onNotify(`已一键剔除 ${res.excludedCount} 条灰区广告/刷量选题（同步标记 SKIP）`);
    } catch (err: any) {
      onNotify(`批量剔除失败：${err?.message || '请稍后重试'}`);
    } finally {
      setBatchExcluding(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-bold text-[#0F172A]">选题中心（伏羲）</h1>
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-num">
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#0F172A]">
              共 {stats.total} 条
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569]">
              已评 {stats.rated} / 未评 {stats.unrated}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] text-[#065F46] font-semibold">
              好 {stats.good}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] text-[#92400E] font-semibold">
              及格 {stats.pass}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#FEF2F2] text-[#991B1B] font-semibold">
              不及格 {stats.fail}
            </span>
            {stats.grayTotal > 0 && (
              <span className="px-2 py-0.5 rounded-[4px] bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] font-semibold">
                AI标黄灰区 {stats.grayTotal}（待处理 {stats.grayPending}）
              </span>
            )}
          </div>
          {syncMeta?.lastSyncAt && (
            <span className="text-[11px] text-[#64748B] font-num">
              上次同步：{syncMeta.lastSyncAt}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {stats.grayPending > 0 && (
            <button
              type="button"
              disabled={batchExcluding}
              onClick={handleBatchExcludeGray}
              className="px-3 py-1.5 rounded-[5px] border border-[#F59E0B] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#92400E] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5 text-[#D97706]" />
              {batchExcluding ? '剔除中...' : `一键剔除灰区广告 (${stats.grayPending})`}
            </button>
          )}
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
            导出 JSON
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            导出 CSV
          </button>
        </div>
      </header>

      <main className="flex-1 p-3 space-y-3">
        {/* Filter bar */}
        <section className="ts-card px-4 py-3 flex flex-wrap items-center gap-2.5">
          <select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="ts-input px-2.5 py-1.5 text-[12px] bg-[#F3F5F8]"
          >
            <option value="all">全部日期 ({dates.length})</option>
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={bloggerFilter}
            onChange={(e) => setBloggerFilter(e.target.value)}
            className="ts-input px-2.5 py-1.5 text-[12px] bg-[#F3F5F8]"
          >
            <option value="all">全部博主 ({bloggers.length})</option>
            {bloggers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'all', label: '全部状态' },
                { key: 'unrated', label: `未评分 (${stats.unrated})` },
                { key: 'good', label: `选题好 (${stats.good})` },
                { key: 'pass', label: `选题及格 (${stats.pass})` },
                { key: 'fail', label: `选题不及格 (${stats.fail})` },
                { key: 'gray_zone', label: `AI标黄灰区 (${stats.grayTotal})` },
                { key: 'excluded', label: `已剔除 (${stats.excluded})` },
              ] as Array<{ key: GradeFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setGradeFilter(opt.key)}
                className={`px-2.5 py-1 rounded-[5px] text-[12px] font-medium cursor-pointer border transition-colors ${
                  gradeFilter === opt.key
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F3F5F8]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* Minimal topic cards: strictly 5 business fields + rating */}
        {filteredTopics.length === 0 ? (
          <section className="ts-card p-10 text-center space-y-2">
            <div className="text-[14px] font-semibold text-[#0F172A]">暂无符合条件的伏羲选题</div>
            <div className="text-[12px] text-[#64748B]">
              点击右上角「立即同步」扫描伏羲结果目录，或调整上方筛选条件。
            </div>
          </section>
        ) : (
          <div className="space-y-2.5">
            {filteredTopics.map((topic) => {
              const fd = topic.fuxiData;
              const bloggerName =
                fd?.bloggerName || topic.bloggerName || creatorMap[topic.creatorId]?.name || topic.creatorId;
              const dateLabel = fd?.date || topic.topicDateStr || '';
              const topicCode = fd?.topicId || topic.externalTopicId || topic.id;
              const draft = drafts[topic.id];
              const selectedGrade = draft?.grade ?? topic.humanRating?.grade;
              const draftNote =
                draft?.note !== undefined ? draft.note : topic.humanRating?.note || '';
              const savedGradeMeta = topic.humanRating?.grade
                ? GRADE_MAP[topic.humanRating.grade]
                : null;
              const isSaving = savingId === topic.id;
              const riskLevel = topic.adRiskLevel || fd?.adRiskLevel || 'clean';
              const riskScore = Number(topic.adRiskScore ?? fd?.adRiskScore ?? 0);
              const isGrayZone = riskLevel === 'gray_zone';
              const isHardAd = riskLevel === 'hard_ad_rejected';
              const adSignals = topic.adSignals || fd?.adSignals || [];
              const grayReason = topic.grayZoneReason || fd?.grayZoneReason || '';
              const trackId = topic.trackId || fd?.trackId || '';
              const trackLabel = trackId ? trackNameMap.get(trackId) || trackId : '';
              const priorityLabel = fd?.priority || (topic.priority !== 'normal' ? topic.priority : '');
              const effKeywords = topic.effectiveKeywords || fd?.effectiveKeywords || [];

              return (
                <article
                  key={topic.id}
                  className={`ts-card p-4 space-y-3 ${
                    topic.adReviewStatus === 'excluded'
                      ? 'border-[#FCA5A5] bg-[#FEF2F2]/40 opacity-80'
                      : isGrayZone
                        ? 'border-[#F59E0B] bg-[#FFFBEB]/65 ring-1 ring-[#FDE68A]'
                        : isHardAd
                          ? 'border-[#EF4444] bg-[#FEF2F2]/60'
                          : ''
                  }`}
                >
                  {/* Minimal Header: Blogger / Date / Topic ID / Gray-zone & Rating badge */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-bold text-[#0F172A]">{bloggerName}</span>
                      {trackLabel && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#EEF2FF] border border-[#C7D2FE] text-[11px] font-medium text-[#3730A3]">
                          {trackLabel}
                        </span>
                      )}
                      {priorityLabel && (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#0F172A] text-white text-[10.5px] font-num font-semibold">
                          {priorityLabel}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] text-[11px] font-num text-[#475569]">
                        {dateLabel}
                      </span>
                      <code className="px-2 py-0.5 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-mono text-[#475569]">
                        {topicCode}
                      </code>
                      {isGrayZone && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-[11px] font-semibold inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 text-[#D97706]" />
                          AI标黄 · 疑似灰区广告/刷量{riskScore > 0 ? ` (${riskScore}分)` : ''}
                        </span>
                      )}
                      {isHardAd && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#FEE2E2] border border-[#EF4444] text-[#991B1B] text-[11px] font-semibold inline-flex items-center gap-1">
                          <ShieldAlert className="w-3 h-3" />
                          硬广拦截
                        </span>
                      )}
                      {topic.adReviewStatus === 'excluded' && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[11px] font-semibold">
                          已剔除灰区
                        </span>
                      )}
                      {topic.adReviewStatus === 'kept' && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[11px] font-semibold">
                          人工复核保留
                        </span>
                      )}
                    </div>
                    {savedGradeMeta ? (
                      <span
                        className={`px-2 py-0.5 rounded-[4px] text-[11.5px] font-semibold ${savedGradeMeta.badgeCls}`}
                      >
                        {savedGradeMeta.label} · {savedGradeMeta.priority}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] text-[#64748B] text-[11.5px]">
                        未评分
                      </span>
                    )}
                  </div>

                  {/* Gray-zone Warning & One-Click Exclude / Keep Bar */}
                  {(isGrayZone || isHardAd) && (
                    <div className="rounded-[8px] border border-[#FCD34D] bg-[#FFFBEB] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <div className="space-y-0.5 text-[#92400E] min-w-0 flex-1">
                        <div className="font-semibold flex flex-wrap items-center gap-1.5">
                          <span>反广预标原因：{grayReason || '命中疑似投流或刷量信号'}</span>
                          {adSignals.map((sig, sIdx) => (
                            <span
                              key={sIdx}
                              className="px-1.5 py-0.2 rounded bg-white border border-[#FDE68A] text-[10.5px] text-[#B45309]"
                            >
                              {sig}
                            </span>
                          ))}
                        </div>
                        {effKeywords.length > 0 && (
                          <div className="text-[11px] text-[#78350F]">
                            生效卡位词：{effKeywords.join('、')}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isSaving || topic.adReviewStatus === 'excluded'}
                          onClick={() => handleAdReview(topic, 'exclude')}
                          className="px-2.5 py-1 rounded-[5px] border border-[#EF4444] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#991B1B] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                        >
                          <Trash2 className="w-3 h-3" />
                          {topic.adReviewStatus === 'excluded' ? '已剔除' : '剔除灰区广告'}
                        </button>
                        <button
                          type="button"
                          disabled={isSaving || topic.adReviewStatus === 'kept'}
                          onClick={() => handleAdReview(topic, 'keep')}
                          className="px-2.5 py-1 rounded-[5px] border border-[#10B981] bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#065F46] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                        >
                          <Check className="w-3 h-3" />
                          {topic.adReviewStatus === 'kept' ? '已保留' : '保留'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Strictly 5 fields */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-[12.5px]">
                    <div className="lg:col-span-5 space-y-2">
                      <div>
                        <div className="text-[11px] font-semibold text-[#64748B] mb-1">标题方向</div>
                        <ul className="space-y-1">
                          {(fd?.titleDirections?.length ? fd.titleDirections : [topic.title]).map(
                            (t, idx) => (
                              <li key={idx} className="text-[#0F172A] leading-snug">
                                {idx + 1}. {t}
                              </li>
                            )
                          )}
                        </ul>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-[#64748B] mb-1">切口方向</div>
                        <div className="text-[#334155] leading-relaxed">
                          {fd?.angleStance || fd?.coreAngle || topic.summary || '—'}
                        </div>
                      </div>
                    </div>

                    <div className="lg:col-span-3 space-y-2">
                      <div>
                        <div className="text-[11px] font-semibold text-[#64748B] mb-1">核心搜词</div>
                        <span className="inline-block px-2 py-0.5 rounded-[4px] bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] font-medium">
                          {fd?.searchCoreQuery || '—'}
                        </span>
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-[#64748B] mb-1">主副 SKU</div>
                        <div className="space-y-1">
                          <div className="font-semibold text-[#0F172A]">
                            主：{fd?.primarySkuName || fd?.primarySkuId || '—'}
                          </div>
                          {(fd?.secondarySkus || []).length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {fd!.secondarySkus.map((sku, idx) => (
                                <span
                                  key={idx}
                                  className="px-1.5 py-0.5 rounded bg-[#F3F5F8] text-[#475569] text-[11px]"
                                >
                                  副：{sku}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="lg:col-span-4">
                      <div className="text-[11px] font-semibold text-[#64748B] mb-1">对标链接</div>
                      {(fd?.benchmarkRefs || []).length === 0 ? (
                        <div className="text-[#94A3B8] text-[12px]">无</div>
                      ) : (
                        <ul className="space-y-1.5">
                          {fd!.benchmarkRefs.map((ref, idx) => (
                            <li
                              key={idx}
                              className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1.5 text-[12px]"
                            >
                              {ref.noteUrl ? (
                                <a
                                  href={ref.noteUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[#E11D48] hover:underline font-medium inline-flex items-start gap-1 break-all"
                                >
                                  <span>{ref.title || ref.noteUrl}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0 mt-0.5" />
                                </a>
                              ) : (
                                <div className="text-[#0F172A] font-medium">{ref.title || '—'}</div>
                              )}
                              <div className="text-[11px] text-[#64748B] font-num mt-0.5">
                                赞 {ref.likes}
                                {ref.slr !== null && ref.slr !== undefined ? ` · SLR ${ref.slr}` : ''}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Rating bar */}
                  <div className="pt-2.5 border-t border-[#E2E8F0] flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {GRADE_OPTIONS.map((opt) => {
                        const active = selectedGrade === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() =>
                              setDrafts((prev) => ({
                                ...prev,
                                [topic.id]: { ...prev[topic.id], grade: opt.key },
                              }))
                            }
                            className={`px-3 py-1 rounded-[5px] text-[12px] font-semibold border cursor-pointer transition-colors ${
                              active
                                ? opt.activeCls
                                : 'bg-white border-[#CBD5E1] text-[#475569] hover:bg-[#F8FAFC]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={draftNote}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [topic.id]: {
                            ...prev[topic.id],
                            grade: prev[topic.id]?.grade ?? topic.humanRating?.grade,
                            note: e.target.value,
                          },
                        }))
                      }
                      placeholder="可选备注（一句简短理由）"
                      className="ts-input flex-1 min-w-[180px] px-2.5 py-1 text-[12px] bg-white"
                      maxLength={300}
                    />
                    <button
                      type="button"
                      disabled={isSaving || !selectedGrade}
                      onClick={() => handleSubmitRating(topic)}
                      className="ts-btn-accent px-3.5 py-1 text-[12px] cursor-pointer disabled:opacity-45"
                    >
                      {isSaving
                        ? '提交中...'
                        : topic.humanRating
                          ? '更新评分'
                          : '提交评分'}
                    </button>
                    {topic.humanRating?.ratedAt && (
                      <span className="text-[11px] text-[#64748B] font-num">
                        {topic.humanRating.ratedBy} · {topic.humanRating.ratedAt}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
