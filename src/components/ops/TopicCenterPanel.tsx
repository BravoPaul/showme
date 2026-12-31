import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  Layers,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SkipForward,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  ExternalSyncMeta,
  HermesTemplateAssetItem,
  TrackGroup,
} from '../../types';
import { api } from '../../api';
import { BenchmarkNoteReaderModal } from './BenchmarkNoteReaderModal';
import { RegenerateNoteModal } from './RegenerateNoteModal';
import { RegenerationProgressBar, RegenerationStatusBadge } from './RegenerationProgressBar';
import {
  BloggerTopicGroup,
  compareTopicsDefault,
  groupTopicsByBloggerDate,
  isTopicApproved,
  isTopicSkippedOrRejected,
  rankTopicsForPicker,
  resolveGroupTop1TopicId,
} from './topicRanking';

interface TopicCenterPanelProps {
  creatorMap: Record<string, CreatorProfile>;
  contentTopics: ContentTopic[];
  xhsPosts?: DailyXhsPost[];
  trackGroups?: TrackGroup[];
  syncMeta?: ExternalSyncMeta | null;
  onContentTopicsChange: (topics: ContentTopic[]) => void;
  onXhsPostsChange?: (posts: DailyXhsPost[]) => void;
  onSyncMetaChange?: (meta: ExternalSyncMeta | null) => void;
  onOpenPost?: (postId: string) => void;
  onZoomImage?: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

type GradeFilter = 'pending' | 'approved' | 'all' | 'gray_zone' | 'excluded' | 'fail';

const SECONDARY_ROLE_LABELS: Record<string, string> = {
  direct_competitor: '直接竞品',
  price_alternative: '平替',
  version_variant: '版本对照',
  routine_partner: '搭配品',
  negative_control: '反面对照',
};

const ARCHETYPE_LABELS: Record<string, string> = {
  myth_bust_correction: '辟谣纠偏',
  dual_sku_pk: '双品PK',
  single_sku_deep_review: '单品深评',
  ingredient_decision_guide: '成分决策',
  routine_step_tutorial: '步骤教程',
  curated_rank_list: '红黑榜单',
  pain_qa_diagnosis: '痛点答疑',
  version_upgrade_audit: '版本核查',
};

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
  xhsPosts = [],
  trackGroups = [],
  syncMeta,
  onContentTopicsChange,
  onXhsPostsChange,
  onSyncMetaChange,
  onOpenPost,
  onZoomImage,
  onNotify,
}) => {
  const [curatedTemplates, setCuratedTemplates] = useState<HermesTemplateAssetItem[]>([]);
  const [pickerTopic, setPickerTopic] = useState<ContentTopic | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');
  const [readerTemplate, setReaderTemplate] = useState<HermesTemplateAssetItem | null>(null);
  const [savingStyleId, setSavingStyleId] = useState<string>('');
  const [regenTargetPost, setRegenTargetPost] = useState<DailyXhsPost | null>(null);
  const [regenSubmitting, setRegenSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getAssetLibraryTemplates()
      .then((res) => {
        if (active && Array.isArray(res.items)) {
          setCuratedTemplates(res.items);
        }
      })
      .catch(() => {
        // graceful fallback if style-library is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectPreferredStyle = async (topic: ContentTopic, styleId: string | null) => {
    setSavingStyleId(topic.id);
    try {
      const res = await api.setTopicPreferredStyle(topic.id, styleId);
      onContentTopicsChange(res.contentTopics);
      setPickerTopic(null);
      setPickerSearch('');
      if (styleId && res.topic.preferredStyle) {
        onNotify(
          `已为 ${topic.externalTopicId || topic.id} 指定模板：${res.topic.preferredStyle.shortLabel}（缺素材将暂停派单 Muse）`
        );
      } else {
        onNotify(`已恢复为 Hermes 默认优选模板`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '设置模板失败');
    } finally {
      setSavingStyleId('');
    }
  };

  const pickerGroups = useMemo(() => {
    if (!pickerTopic) return { recommended: [], others: [] as HermesTemplateAssetItem[] };
    const creator = creatorMap[pickerTopic.creatorId];
    const bmUids = new Set<string>();
    const bmNicks = new Set<string>();
    for (const bm of creator?.benchmarkAccounts || []) {
      const uid = String(bm?.xhsUserId || '').trim();
      const nick = String(bm?.nickname || '').trim().toLowerCase().replace(/\s+/g, '');
      if (uid) bmUids.add(uid);
      if (nick) bmNicks.add(nick);
    }
    const q = pickerSearch.trim().toLowerCase();
    const matchesSearch = (tpl: HermesTemplateAssetItem) => {
      if (!q) return true;
      const hay = [
        tpl.styleId,
        tpl.name,
        tpl.shortLabel,
        tpl.benchmarkNickname,
        ...tpl.archetypeLabels,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    };
    const recommended: HermesTemplateAssetItem[] = [];
    const others: HermesTemplateAssetItem[] = [];
    for (const tpl of curatedTemplates) {
      if (!matchesSearch(tpl)) continue;
      const isBm =
        (tpl.benchmarkXhsUserId && bmUids.has(tpl.benchmarkXhsUserId)) ||
        (tpl.benchmarkNickname &&
          bmNicks.has(tpl.benchmarkNickname.trim().toLowerCase().replace(/\s+/g, '')));
      if (isBm) recommended.push(tpl);
      else others.push(tpl);
    }
    return { recommended, others };
  }, [pickerTopic, curatedTemplates, creatorMap, pickerSearch]);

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
  const [gradeFilter, setGradeFilter] = useState<GradeFilter>('pending');
  const [syncing, setSyncing] = useState(false);
  const [batchExcluding, setBatchExcluding] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [groupActiveIdx, setGroupActiveIdx] = useState<Record<string, number>>({});
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [expandedAuxTopics, setExpandedAuxTopics] = useState<Record<string, boolean>>({});
  const [lastActionBanner, setLastActionBanner] = useState<{
    kind: 'approved' | 'unapproved' | 'skipped' | 'restored';
    topicId?: string;
    bloggerName: string;
    title: string;
    priority?: string;
    time?: string;
    isTop1?: boolean;
    hasPreGeneratedNote?: boolean;
    firstPostId?: string;
    waitNotice?: string;
  } | null>(null);
  const [drafts, setDrafts] = useState<
    Record<string, { grade?: 'good' | 'pass' | 'fail'; note?: string }>
  >({});

  const preGeneratedPostsByTopicId = useMemo(() => {
    const rawMap = new Map<string, DailyXhsPost[]>();
    const add = (key: string, post: DailyXhsPost) => {
      if (!key) return;
      const arr = rawMap.get(key);
      if (arr) {
        if (!arr.some((x) => x.id === post.id)) arr.push(post);
      } else {
        rawMap.set(key, [post]);
      }
    };
    for (const p of xhsPosts) {
      if (!p || p.sourceType !== 'hermes_outbox') continue;
      if (p.hermesMeta?.batchStatus === 'revoked') continue;
      if (p.topicId) add(p.topicId, p);
      if (p.externalTopicId) add(p.externalTopicId, p);
      if (p.hermesMeta?.topicId) add(p.hermesMeta.topicId, p);
    }
    const result = new Map<string, DailyXhsPost[]>();
    for (const t of fuxiTopics) {
      const candidates = new Map<string, DailyXhsPost>();
      for (const key of [t.id, t.externalTopicId || '', t.fuxiData?.topicId || '']) {
        for (const p of rawMap.get(key) || []) candidates.set(p.id, p);
      }
      if (candidates.size === 0) continue;
      const sorted = [...candidates.values()].sort((a, b) => {
        const ba = String(a.hermesMeta?.batchId || '');
        const bb = String(b.hermesMeta?.batchId || '');
        if (ba !== bb) return bb.localeCompare(ba);
        return String(a.hermesMeta?.variantRole || a.hermesMeta?.noteId || a.id).localeCompare(
          String(b.hermesMeta?.variantRole || b.hermesMeta?.noteId || b.id)
        );
      });
      const latestBatchId = String(sorted[0].hermesMeta?.batchId || '');
      const latestPosts = latestBatchId
        ? sorted.filter((p) => String(p.hermesMeta?.batchId || '') === latestBatchId)
        : sorted;
      result.set(t.id, latestPosts);
    }
    return result;
  }, [xhsPosts, fuxiTopics]);

  const preGeneratedTopicIdSet = useMemo(
    () => new Set(preGeneratedPostsByTopicId.keys()),
    [preGeneratedPostsByTopicId]
  );

  const baseTopics = useMemo(() => {
    return fuxiTopics.filter((t) => {
      const d = t.fuxiData?.date || t.topicDateStr || '';
      if (dateFilter !== 'all' && d !== dateFilter) return false;
      if (bloggerFilter !== 'all' && t.creatorId !== bloggerFilter) return false;
      return true;
    });
  }, [fuxiTopics, dateFilter, bloggerFilter]);

  const allBloggerGroups = useMemo(() => {
    const rawGroups = groupTopicsByBloggerDate(
      baseTopics,
      (t) => t.fuxiData?.bloggerName || t.bloggerName || creatorMap[t.creatorId]?.name || t.creatorId
    );
    return rawGroups.map((g) => {
      const ordered = rankTopicsForPicker(g.topics, preGeneratedTopicIdSet);
      return {
        ...g,
        topics: ordered,
        activeCandidates: ordered.filter((t) => !isTopicApproved(t) && !isTopicSkippedOrRejected(t)),
        approvedTopics: ordered.filter((t) => isTopicApproved(t)),
        skippedTopics: ordered.filter((t) => !isTopicApproved(t) && isTopicSkippedOrRejected(t)),
      };
    });
  }, [baseTopics, creatorMap, preGeneratedTopicIdSet]);

  const top1TopicIdByTopicId = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of allBloggerGroups) {
      const top1Id = resolveGroupTop1TopicId(g.topics, preGeneratedTopicIdSet);
      for (const t of g.topics) {
        map.set(t.id, top1Id);
      }
    }
    return map;
  }, [allBloggerGroups, preGeneratedTopicIdSet]);

  const pendingGroups = useMemo(
    () => allBloggerGroups.filter((g) => g.approvedTopics.length === 0),
    [allBloggerGroups]
  );

  const stats = useMemo(() => {
    let good = 0;
    let pass = 0;
    let fail = 0;
    let unrated = 0;
    let approved = 0;
    let grayPending = 0;
    let grayTotal = 0;
    let excluded = 0;
    for (const t of baseTopics) {
      const g = t.humanRating?.grade;
      if (g === 'good') good += 1;
      else if (g === 'pass') pass += 1;
      else if (g === 'fail') fail += 1;
      else unrated += 1;
      if (isTopicApproved(t)) {
        approved += 1;
      }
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
      total: baseTopics.length,
      totalBloggerCount: allBloggerGroups.length,
      pendingBloggerCount: pendingGroups.length,
      approvedBloggerCount: allBloggerGroups.filter((g) => g.approvedTopics.length > 0).length,
      rated: good + pass + fail,
      approved,
      good,
      pass,
      fail,
      unrated,
      grayPending,
      grayTotal,
      excluded,
    };
  }, [baseTopics, allBloggerGroups, pendingGroups]);

  const filteredTopics = useMemo(() => {
    return baseTopics
      .filter((t) => {
        const g = t.humanRating?.grade;
        const risk = t.adRiskLevel || t.fuxiData?.adRiskLevel || 'clean';
        if (gradeFilter === 'approved') return isTopicApproved(t);
        if (gradeFilter === 'gray_zone') return risk === 'gray_zone';
        if (gradeFilter === 'excluded') return t.adReviewStatus === 'excluded';
        if (gradeFilter === 'fail') return g === 'fail';
        return true;
      })
      .sort((a, b) => {
        const da = a.fuxiData?.date || a.topicDateStr || '';
        const db = b.fuxiData?.date || b.topicDateStr || '';
        if (da !== db) return db.localeCompare(da);
        return compareTopicsDefault(a, b);
      });
  }, [baseTopics, gradeFilter]);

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

  const getTopicBloggerName = (topic: ContentTopic) =>
    topic.fuxiData?.bloggerName || topic.bloggerName || creatorMap[topic.creatorId]?.name || topic.creatorId;

  const handleQuickApprove = async (topic: ContentTopic, priority: 'P0' | 'P1') => {
    setSavingId(topic.id);
    try {
      const draftNote = (drafts[topic.id]?.note !== undefined
        ? drafts[topic.id].note
        : topic.humanRating?.note || ''
      )?.trim();
      const res = await api.approveTopic(topic.id, {
        priority,
        note: draftNote || '人工确认通过',
      });
      onContentTopicsChange(res.contentTopics);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[topic.id];
        return next;
      });
      const bloggerName = getTopicBloggerName(topic);
      const linkedPosts = preGeneratedPostsByTopicId.get(topic.id) || [];
      const top1Id = top1TopicIdByTopicId.get(topic.id);
      const isTop1 =
        res.selectionMeta !== undefined && res.selectionMeta !== null
          ? res.selectionMeta.isTop1
          : !top1Id || top1Id === topic.id;
      const hasPreGeneratedNote =
        res.selectionMeta?.hasPreGeneratedNote ?? linkedPosts.length > 0;
      const waitNotice =
        res.selectionMeta?.waitNotice ||
        (!hasPreGeneratedNote && !isTop1
          ? '当前选择的不是 Top 1 选题，非 Top 1 的笔记生成可能需要时间，请耐心等待。'
          : '');
      setLastActionBanner({
        kind: 'approved',
        topicId: topic.id,
        bloggerName,
        title: topic.title,
        priority,
        time: res.topic?.approvedAt || res.topic?.updatedAt || '刚刚',
        isTop1,
        hasPreGeneratedNote,
        firstPostId: linkedPosts[0]?.id,
        waitNotice,
      });
      if (hasPreGeneratedNote) {
        onNotify(`已通过：${bloggerName} · ${topic.title}（已有预生成笔记，可直接前往笔记中心查看/下发）`);
      } else if (!isTop1) {
        onNotify(`已通过（非 Top 1）：${bloggerName} · ${topic.title}。非 Top 1 的笔记生成可能需要时间，请耐心等待。`);
      } else {
        onNotify(`已通过（Top 1）：${bloggerName} · ${topic.title}，等待后台预生成笔记同步展示`);
      }
    } catch (err: any) {
      onNotify(`通过失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSavingId(null);
    }
  };

  const handleUnapprove = async (topicId: string, bloggerName: string, title: string) => {
    setSavingId(topicId);
    try {
      const res = await api.unapproveTopic(topicId);
      onContentTopicsChange(res.contentTopics);
      setLastActionBanner({
        kind: 'unapproved',
        topicId,
        bloggerName,
        title,
      });
      onNotify(`已撤销通过：「${bloggerName}」已回到待选题列表`);
    } catch (err: any) {
      onNotify(`撤销失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSavingId(null);
    }
  };

  const handleSkipTopic = async (
    topic: ContentTopic,
    skipped: boolean,
    groupKey?: string
  ) => {
    setSavingId(topic.id);
    try {
      const res = await api.skipTopic(topic.id, skipped);
      onContentTopicsChange(res.contentTopics);
      const bloggerName = getTopicBloggerName(topic);
      if (groupKey) {
        setGroupActiveIdx((prev) => ({ ...prev, [groupKey]: 0 }));
      }
      setLastActionBanner({
        kind: skipped ? 'skipped' : 'restored',
        topicId: topic.id,
        bloggerName,
        title: topic.title,
      });
      onNotify(
        skipped
          ? `已跳过「${topic.title}」，切换下一条推荐`
          : `已恢复「${topic.title}」为候选选题`
      );
    } catch (err: any) {
      onNotify(`操作失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSavingId(null);
    }
  };

  const handleRestoreSkippedGroup = async (group: BloggerTopicGroup<ContentTopic>) => {
    setSavingId(group.groupKey);
    try {
      const res = await api.restoreSkippedTopics({
        creatorId: group.creatorId,
        date: group.date || undefined,
      });
      onContentTopicsChange(res.contentTopics);
      setGroupActiveIdx((prev) => ({ ...prev, [group.groupKey]: 0 }));
      setLastActionBanner({
        kind: 'restored',
        bloggerName: group.bloggerName,
        title: `已恢复 ${res.restoredCount} 条备选选题`,
      });
      onNotify(`已恢复「${group.bloggerName}」${res.restoredCount} 条备选选题`);
    } catch (err: any) {
      onNotify(`恢复失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSavingId(null);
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
      if ((grade === 'good' || grade === 'pass') && res.selectionMeta?.waitNotice) {
        onNotify(`已提交评分：${opt?.label || grade}。${res.selectionMeta.waitNotice}`);
      } else {
        onNotify(`已提交评分：${opt?.label || grade}（${opt?.priority || ''}）`);
      }
    } catch (err: any) {
      onNotify(`评分提交失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSavingId(null);
    }
  };

  const hasRunningRegen = useMemo(
    () =>
      xhsPosts.some(
        (p) => p.sourceType === 'hermes_outbox' && p.regenerationRequest?.status === 'running'
      ),
    [xhsPosts]
  );
  const hasActiveRegen = useMemo(
    () =>
      xhsPosts.some(
        (p) =>
          p.sourceType === 'hermes_outbox' &&
          (p.regenerationRequest?.status === 'pending' ||
            p.regenerationRequest?.status === 'running')
      ),
    [xhsPosts]
  );

  useEffect(() => {
    if (!hasActiveRegen || !onXhsPostsChange) return;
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

  const handleSubmitRegenerate = async (post: DailyXhsPost, feedback: string) => {
    setRegenSubmitting(true);
    try {
      const res = await api.requestRegenerateXhsPost(post.id, feedback);
      onXhsPostsChange?.(res.xhsPosts);
      setRegenTargetPost(null);
      onNotify(`已标记不及格并提交重新生成意见：《${post.title}》，后台 AI 将按反馈重新生成`);
    } catch (err: any) {
      onNotify(`提交重新生成失败：${err?.message || '请稍后重试'}`);
    } finally {
      setRegenSubmitting(false);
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
            <span className="px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] font-semibold">
              待选题博主 {stats.pendingBloggerCount}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#34D399] text-[#047857] font-semibold">
              已通过 {stats.approved}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#475569]">
              共 {stats.total} 条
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
                { key: 'pending', label: `待选题博主 (${stats.pendingBloggerCount})` },
                { key: 'approved', label: `已通过 (${stats.approved})` },
                { key: 'all', label: `全部 (${stats.total})` },
                { key: 'gray_zone', label: `AI标黄灰区 (${stats.grayTotal})` },
                { key: 'excluded', label: `已剔除 (${stats.excluded})` },
                { key: 'fail', label: `不及格 (${stats.fail})` },
              ] as Array<{ key: GradeFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setGradeFilter(opt.key)}
                className={`px-2.5 py-1 rounded-[5px] text-[12px] font-semibold cursor-pointer border transition-colors ${
                  gradeFilter === opt.key
                    ? opt.key === 'approved'
                      ? 'bg-[#059669] text-white border-[#059669]'
                      : 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F3F5F8]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* Action confirmation banner */}
        {lastActionBanner && (
          <div
            role="status"
            className={`rounded-[8px] border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px] ${
              lastActionBanner.kind === 'approved'
                ? lastActionBanner.isTop1 === false && !lastActionBanner.hasPreGeneratedNote
                  ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#92400E]'
                  : 'border-[#34D399] bg-[#ECFDF5] text-[#065F46]'
                : lastActionBanner.kind === 'unapproved'
                  ? 'border-[#FCD34D] bg-[#FFFBEB] text-[#92400E]'
                  : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#334155]'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {lastActionBanner.kind === 'approved' &&
              lastActionBanner.isTop1 === false &&
              !lastActionBanner.hasPreGeneratedNote ? (
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#D97706]" />
              ) : (
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    lastActionBanner.kind === 'approved'
                      ? 'text-[#059669]'
                      : lastActionBanner.kind === 'unapproved'
                        ? 'text-[#D97706]'
                        : 'text-[#64748B]'
                  }`}
                />
              )}
              {lastActionBanner.kind === 'approved' && (
                <span>
                  <strong>
                    {lastActionBanner.hasPreGeneratedNote
                      ? '已通过（预生成笔记已就绪）！'
                      : lastActionBanner.isTop1 === false
                        ? '已通过（非 Top 1 选题）！'
                        : '已通过（Top 1 选题）！'}
                  </strong>
                  「{lastActionBanner.bloggerName}」· {lastActionBanner.title}（
                  {lastActionBanner.priority} · {lastActionBanner.time}）
                  {lastActionBanner.hasPreGeneratedNote
                    ? ' 后台已提前生成对应笔记，可直接前往「笔记中心」查看或下发。'
                    : lastActionBanner.isTop1 === false
                      ? ' 非 Top 1 的笔记生成可能需要时间，请耐心等待，生成后会自动展示在「笔记中心」。'
                      : ' 等待后台预生成笔记同步展示（生成后会自动显示在「笔记中心」和此处）。'}
                </span>
              )}
              {lastActionBanner.kind === 'unapproved' && (
                <span>
                  <strong>已撤销通过：</strong>「{lastActionBanner.bloggerName}」·{' '}
                  {lastActionBanner.title}，已回到待选题列表
                </span>
              )}
              {lastActionBanner.kind === 'skipped' && (
                <span>
                  <strong>已跳过：</strong>「{lastActionBanner.bloggerName}」·{' '}
                  {lastActionBanner.title}，已自动展示下一条推荐选题
                </span>
              )}
              {lastActionBanner.kind === 'restored' && (
                <span>
                  <strong>已恢复候选：</strong>「{lastActionBanner.bloggerName}」·{' '}
                  {lastActionBanner.title}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {lastActionBanner.kind === 'approved' && (
                <>
                  {lastActionBanner.hasPreGeneratedNote &&
                    lastActionBanner.firstPostId &&
                    onOpenPost && (
                      <button
                        type="button"
                        onClick={() => onOpenPost(lastActionBanner.firstPostId!)}
                        className="px-2.5 py-1 rounded-[5px] bg-[#E11D48] hover:bg-[#BE123C] text-white text-[11.5px] font-semibold cursor-pointer"
                      >
                        去笔记中心查看/下发
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => setGradeFilter('approved')}
                    className="px-2.5 py-1 rounded-[5px] bg-[#059669] hover:bg-[#047857] text-white text-[11.5px] font-semibold cursor-pointer"
                  >
                    去「已通过」查看
                  </button>
                  {lastActionBanner.topicId && (
                    <button
                      type="button"
                      onClick={() =>
                        handleUnapprove(
                          lastActionBanner.topicId!,
                          lastActionBanner.bloggerName,
                          lastActionBanner.title
                        )
                      }
                      className="px-2.5 py-1 rounded-[5px] border border-[#A7F3D0] bg-white hover:bg-[#F0FDF4] text-[#065F46] text-[11.5px] font-semibold cursor-pointer"
                    >
                      撤销
                    </button>
                  )}
                </>
              )}
              {lastActionBanner.kind === 'unapproved' && (
                <button
                  type="button"
                  onClick={() => setGradeFilter('pending')}
                  className="px-2.5 py-1 rounded-[5px] bg-[#0F172A] text-white text-[11.5px] font-semibold cursor-pointer"
                >
                  去「待选题博主」查看
                </button>
              )}
              {lastActionBanner.kind === 'skipped' && lastActionBanner.topicId && (
                <button
                  type="button"
                  onClick={() => {
                    const target = fuxiTopics.find((t) => t.id === lastActionBanner.topicId);
                    if (target) handleSkipTopic(target, false);
                  }}
                  className="px-2.5 py-1 rounded-[5px] border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#334155] text-[11.5px] font-semibold cursor-pointer"
                >
                  撤回跳过
                </button>
              )}
              <button
                type="button"
                onClick={() => setLastActionBanner(null)}
                aria-label="关闭提示"
                className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Topic cards: pending defaults to 1 ranked card per blogger */}
        {(() => {
          const renderTopicCard = (
            topic: ContentTopic,
            groupCtx?: {
              group: BloggerTopicGroup<ContentTopic>;
              isSingleMode: boolean;
              activeCursor: number;
              overallRank: number;
            }
          ) => {
              const fd = topic.fuxiData;
              const bloggerName = getTopicBloggerName(topic);
              const dateLabel = fd?.date || topic.topicDateStr || '';
              const topicCode = fd?.topicId || topic.externalTopicId || topic.id;
              const draft = drafts[topic.id];
              const selectedGrade = draft?.grade ?? topic.humanRating?.grade;
              const draftNote =
                draft?.note !== undefined ? draft.note : topic.humanRating?.note || '';
              const savedGradeMeta = topic.humanRating?.grade
                ? GRADE_MAP[topic.humanRating.grade]
                : null;
              const approved = isTopicApproved(topic);
              const skippedOrRejected = isTopicSkippedOrRejected(topic);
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
              const showAux = Boolean(expandedAuxTopics[topic.id]);
              const linkedPosts = preGeneratedPostsByTopicId.get(topic.id) || [];
              const hasPreGeneratedNote = linkedPosts.length > 0;
              const top1Id = top1TopicIdByTopicId.get(topic.id);
              const isTop1 = !top1Id || top1Id === topic.id;
              const activeRegen =
                linkedPosts.find((p) => p.regenerationRequest?.status === 'running')
                  ?.regenerationRequest ||
                linkedPosts.find((p) => p.regenerationRequest?.status === 'pending')
                  ?.regenerationRequest ||
                linkedPosts.find((p) => p.regenerationRequest?.status === 'failed')
                  ?.regenerationRequest ||
                null;

              return (
                <article
                  key={topic.id}
                  className={`ts-card p-4 space-y-3 ${
                    approved
                      ? 'border-l-4 border-l-[#10B981] border-[#A7F3D0] bg-[#ECFDF5]/35'
                      : topic.adReviewStatus === 'excluded'
                        ? 'border-[#FCA5A5] bg-[#FEF2F2]/40 opacity-80'
                        : topic.opsSkipped
                          ? 'border-[#CBD5E1] bg-[#F8FAFC] opacity-85'
                          : isGrayZone
                            ? 'border-[#F59E0B] bg-[#FFFBEB]/65 ring-1 ring-[#FDE68A]'
                            : isHardAd
                              ? 'border-[#EF4444] bg-[#FEF2F2]/60'
                              : ''
                  }`}
                >
                  {/* Full-width status strip for approved topics */}
                  {approved && (
                    <div
                      className={`-mx-4 -mt-4 mb-1 px-4 py-2 rounded-t-[8px] border-b flex flex-wrap items-center justify-between gap-2 text-[12px] ${
                        !hasPreGeneratedNote && !isTop1
                          ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]'
                          : 'bg-[#ECFDF5] border-[#34D399]/60 text-[#065F46]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        {!hasPreGeneratedNote && !isTop1 ? (
                          <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
                        )}
                        <span>
                          已通过（{topic.humanRating?.priorityCode || 'P0'}）
                        </span>
                        <span
                          className={`font-normal font-num ${
                            !hasPreGeneratedNote && !isTop1
                              ? 'text-[#B45309]'
                              : 'text-[#047857]'
                          }`}
                        >
                          · {topic.approvedAt || topic.humanRating?.ratedAt || '刚刚'}
                          {topic.humanRating?.ratedBy ? ` · ${topic.humanRating.ratedBy}` : ''}
                          {hasPreGeneratedNote
                            ? ` · 已有 ${linkedPosts.length} 套预生成笔记，可直接查看/下发`
                            : !isTop1
                              ? ' · 非 Top 1 选题，笔记生成可能需要时间，请耐心等待'
                              : ' · Top 1 已确认，等待后台预生成笔记同步展示'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {hasPreGeneratedNote && onOpenPost && (
                          <button
                            type="button"
                            onClick={() => onOpenPost(linkedPosts[0].id)}
                            className="px-2.5 py-0.5 rounded-[5px] bg-[#E11D48] hover:bg-[#BE123C] text-white text-[11.5px] font-semibold cursor-pointer"
                          >
                            查看/下发笔记
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleUnapprove(topic.id, bloggerName, topic.title)}
                          className="px-2.5 py-0.5 rounded-[5px] border border-[#34D399] bg-white hover:bg-[#F0FDF4] text-[#047857] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                        >
                          <RotateCcw className="w-3 h-3" />
                          撤销通过
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Per-blogger single-card navigation strip */}
                  {groupCtx && groupCtx.isSingleMode && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] text-[11.5px]">
                      <div className="flex flex-wrap items-center gap-2 text-[#475569]">
                        <span className="px-2 py-0.5 rounded-full bg-[#0F172A] text-white text-[10.5px] font-semibold font-num">
                          推荐排序 第 {groupCtx.overallRank}/{groupCtx.group.topics.length} 条
                        </span>
                        <span className="font-num">
                          剩余 {groupCtx.group.activeCandidates.length} 条未跳过
                          {groupCtx.group.skippedTopics.length > 0
                            ? ` · 已跳过 ${groupCtx.group.skippedTopics.length} 条`
                            : ''}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {groupCtx.activeCursor > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setGroupActiveIdx((prev) => ({
                                ...prev,
                                [groupCtx.group.groupKey]: Math.max(0, groupCtx.activeCursor - 1),
                              }))
                            }
                            className="px-2 py-0.5 rounded border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#334155] font-medium inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <ChevronLeft className="w-3 h-3" />
                            上一条
                          </button>
                        )}
                        {groupCtx.activeCursor < groupCtx.group.topics.length - 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setGroupActiveIdx((prev) => ({
                                ...prev,
                                [groupCtx.group.groupKey]: Math.min(
                                  groupCtx.group.topics.length - 1,
                                  groupCtx.activeCursor + 1
                                ),
                              }))
                            }
                            className="px-2 py-0.5 rounded border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#334155] font-medium inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            下一条
                            <ChevronRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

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
                      {fd?.contentArchetype && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] border border-[#CBD5E1] text-[11px] font-medium text-[#334155]">
                          {ARCHETYPE_LABELS[fd.contentArchetype] || fd.contentArchetype}
                        </span>
                      )}
                      {fd?.vbsTotal !== null && fd?.vbsTotal !== undefined && (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#F0FDF4] border border-[#BBF7D0] text-[10.5px] font-num font-semibold text-[#166534]">
                          VBS {fd.vbsTotal}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] text-[11px] font-num text-[#475569]">
                        {dateLabel}
                      </span>
                      <code className="px-2 py-0.5 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-mono text-[#475569]">
                        {topicCode}
                      </code>
                      {isTop1 ? (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] text-[11px] font-semibold">
                          Top 1 推荐
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#FFFBEB] border border-[#FCD34D] text-[#92400E] text-[11px] font-semibold">
                          非 Top 1
                        </span>
                      )}
                      {hasPreGeneratedNote && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#6EE7B7] text-[#065F46] text-[11px] font-semibold">
                          已预生成笔记（{linkedPosts.length} 套）
                        </span>
                      )}
                      {activeRegen && <RegenerationStatusBadge request={activeRegen} />}
                      {topic.opsSkipped && !approved && (
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#E2E8F0] text-[#475569] text-[11px] font-semibold">
                          已跳过
                        </span>
                      )}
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
                    {approved ? (
                      <span className="px-2.5 py-0.5 rounded-[4px] text-[11.5px] font-semibold bg-[#ECFDF5] text-[#047857] border border-[#34D399]">
                        ✓ 已通过 · {topic.humanRating?.priorityCode || 'P0'}
                      </span>
                    ) : savedGradeMeta ? (
                      <span
                        className={`px-2 py-0.5 rounded-[4px] text-[11.5px] font-semibold ${savedGradeMeta.badgeCls}`}
                      >
                        {savedGradeMeta.label} · {savedGradeMeta.priority}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] text-[#64748B] text-[11.5px]">
                        待审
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
                        {fd?.ctrHook?.coreHook && (
                          <div className="mb-1 inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] text-[11.5px] font-semibold">
                            <span>钩子：{fd.ctrHook.coreHook}</span>
                            {fd.ctrHook.subHook && (
                              <span className="font-normal text-[#9F1239]">· {fd.ctrHook.subHook}</span>
                            )}
                          </div>
                        )}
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
                          {(fd?.secondarySkuItems?.length
                            ? fd.secondarySkuItems
                            : (fd?.secondarySkus || []).map((name) => ({ skuId: null, name, role: '' }))
                          ).length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {(fd?.secondarySkuItems?.length
                                ? fd.secondarySkuItems
                                : (fd?.secondarySkus || []).map((name) => ({ skuId: null, name, role: '' }))
                              ).map((sku, idx) => (
                                <span
                                  key={idx}
                                  className="px-1.5 py-0.5 rounded bg-[#F3F5F8] text-[#475569] text-[11px]"
                                >
                                  副{sku.role ? `(${SECONDARY_ROLE_LABELS[sku.role] || sku.role})` : ''}：{sku.name}
                                  {sku.skuId === null && fd?.schemaVersion === '3.0' ? ' · 待补库外图' : ''}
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

                  {/* Preferred Hermes Template Strip */}
                  <div className="pt-2 border-t border-dashed border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <Layers className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                      {topic.preferredStyle?.styleId ? (
                        <>
                          {topic.preferredStyle.coverPreviewUrl && (
                            <img
                              src={topic.preferredStyle.coverPreviewUrl}
                              alt=""
                              onClick={() =>
                                onZoomImage?.(topic.preferredStyle!.coverPreviewUrl)
                              }
                              className="w-6 h-8 rounded-[3px] object-cover border border-[#FECDD3] cursor-zoom-in shrink-0"
                            />
                          )}
                          <span className="px-2 py-0.5 rounded bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] font-semibold">
                            已指定：{topic.preferredStyle.shortLabel}（{topic.preferredStyle.benchmarkNickname}）
                          </span>
                          {topic.preferredStyle.requiresSku && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[11px] font-medium inline-flex items-center gap-0.5">
                              <Package className="w-3 h-3" /> 需商品图（缺图暂停派单 Muse）
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-[#64748B]">
                          模板：<strong className="font-medium text-[#334155]">Hermes 默认优选</strong>（按博主对标账号自动匹配）
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={savingStyleId === topic.id || curatedTemplates.length === 0}
                        onClick={() => {
                          setPickerTopic(topic);
                          setPickerSearch('');
                        }}
                        className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer disabled:opacity-50"
                      >
                        {topic.preferredStyle?.styleId ? '更换模板' : '指定模板'}
                      </button>
                      {topic.preferredStyle?.styleId && (
                        <button
                          type="button"
                          disabled={savingStyleId === topic.id}
                          onClick={() => handleSelectPreferredStyle(topic, null)}
                          className="px-2 py-1 rounded-[5px] text-[11.5px] text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer disabled:opacity-50"
                        >
                          恢复默认
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Non-Top-1 wait notice (before or after approval when no pre-generated note exists) */}
                  {!isTop1 && !hasPreGeneratedNote && (
                    <div className="rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 flex items-start gap-2 text-[12px] text-[#92400E]">
                      <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                      <div>
                        <strong>非 Top 1 选题提醒：</strong>
                        后台仅提前预生成每个博主 Top 1 选题的笔记；非 Top 1 的笔记生成可能需要时间，选定后请耐心等待。
                      </div>
                    </div>
                  )}

                  {/* Directly display pre-generated note(s) synced from background Hermes */}
                  {hasPreGeneratedNote && (
                    <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5]/45 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-bold text-[#065F46]">
                          <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
                          <span>后台已提前预生成笔记（{linkedPosts.length} 套）</span>
                          {linkedPosts[0].hermesMeta?.batchId && (
                            <code className="px-1.5 py-0.5 rounded bg-white border border-[#A7F3D0] text-[10.5px] font-mono font-normal text-[#047857]">
                              {linkedPosts[0].hermesMeta.batchId}
                            </code>
                          )}
                        </div>
                        <span className="text-[11px] text-[#047857]">
                          无需在线生成，可直接预览、下发或提交修改意见重生成
                        </span>
                      </div>
                      <div className="space-y-2">
                        {linkedPosts.map((post) => {
                          const regenPending = post.regenerationRequest?.status === 'pending';
                          return (
                            <div
                              key={post.id}
                              className="rounded-[7px] bg-white border border-[#D1FAE5] p-2.5 flex flex-wrap gap-3 items-start"
                            >
                              {post.coverUrl ? (
                                <button
                                  type="button"
                                  onClick={() => onZoomImage?.(post.imageUrls || [post.coverUrl], 0)}
                                  className="w-16 h-[85px] rounded-[5px] overflow-hidden border border-[#E2E8F0] shrink-0 cursor-zoom-in bg-[#F8FAFC]"
                                  title="点击放大预览配图"
                                >
                                  <img
                                    src={post.coverUrl}
                                    alt={post.title}
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                              ) : (
                                <div className="w-16 h-[85px] rounded-[5px] border border-[#E2E8F0] bg-[#F8FAFC] shrink-0" />
                              )}
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[13px] font-bold text-[#0F172A]">
                                    {post.title}
                                  </span>
                                  {post.hermesMeta?.styleLabel && (
                                    <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] border border-[#E2E8F0] text-[10.5px] text-[#334155]">
                                      {post.hermesMeta.styleLabel}
                                    </span>
                                  )}
                                  <span className="px-1.5 py-0.5 rounded bg-[#F8FAFC] border border-[#CBD5E1] text-[10.5px] text-[#475569] font-num">
                                    {(post.imageUrls || []).length}P
                                  </span>
                                  {post.publishStatus === 'ready' && (
                                    <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] border border-[#34D399] text-[#047857] text-[10.5px] font-semibold">
                                      已下发
                                    </span>
                                  )}
                                  {post.regenerationRequest &&
                                    (post.regenerationRequest.status === 'pending' ||
                                      post.regenerationRequest.status === 'running' ||
                                      post.regenerationRequest.status === 'failed') && (
                                      <RegenerationStatusBadge request={post.regenerationRequest} />
                                    )}
                                </div>
                                <p className="text-[12px] text-[#475569] line-clamp-2 leading-relaxed">
                                  {post.body || '（纯图笔记）'}
                                </p>
                                {post.regenerationRequest &&
                                  (post.regenerationRequest.status === 'pending' ||
                                    post.regenerationRequest.status === 'running' ||
                                    post.regenerationRequest.status === 'failed') && (
                                    <RegenerationProgressBar
                                      request={post.regenerationRequest}
                                      compact
                                    />
                                  )}
                                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                  {onOpenPost && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenPost(post.id)}
                                      className="px-2.5 py-1 rounded-[5px] bg-[#E11D48] hover:bg-[#BE123C] text-white text-[11.5px] font-semibold cursor-pointer"
                                    >
                                      去笔记中心查看/下发
                                    </button>
                                  )}
                                  {post.publishStatus === 'pending_confirm' && (
                                    <button
                                      type="button"
                                      onClick={() => setRegenTargetPost(post)}
                                      className="px-2.5 py-1 rounded-[5px] border border-[#CBD5E1] bg-white hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C] text-[#334155] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <RefreshCw className="w-3 h-3" />
                                      {regenPending ? '修改重生成意见' : '重新生成'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Primary Action Bar + Collapsible Auxiliary Rating/Notes */}
                  <div className="pt-2.5 border-t border-[#E2E8F0] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {approved ? (
                          <>
                            <span className="px-3 py-1 rounded-[5px] text-[12px] font-semibold border border-[#34D399] bg-[#ECFDF5] text-[#047857] inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#059669]" />
                              已通过（{topic.humanRating?.priorityCode || 'P0'}）
                            </span>
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleUnapprove(topic.id, bloggerName, topic.title)}
                              className="px-3 py-1 rounded-[5px] text-[12px] font-semibold border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#334155] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              撤销通过
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleQuickApprove(topic, 'P0')}
                              className="px-3.5 py-1.5 rounded-[5px] text-[12.5px] font-semibold border border-[#059669] bg-[#059669] text-white hover:bg-[#047857] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                            >
                              <Check className="w-3.5 h-3.5" />
                              {isSaving ? '提交中...' : '通过'}
                            </button>
                            {topic.opsSkipped ? (
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => handleSkipTopic(topic, false, groupCtx?.group.groupKey)}
                                className="px-3 py-1.5 rounded-[5px] text-[12px] font-semibold border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#334155] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                恢复候选
                              </button>
                            ) : (
                              !skippedOrRejected && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => handleSkipTopic(topic, true, groupCtx?.group.groupKey)}
                                  className="px-3 py-1.5 rounded-[5px] text-[12px] font-semibold border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#334155] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                                >
                                  <SkipForward className="w-3.5 h-3.5" />
                                  换下一条
                                </button>
                              )
                            )}
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {topic.humanRating?.ratedAt && (
                          <span className="text-[11px] text-[#64748B] font-num">
                            {topic.humanRating.ratedBy} · {topic.humanRating.ratedAt}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAuxTopics((prev) => ({
                              ...prev,
                              [topic.id]: !prev[topic.id],
                            }))
                          }
                          className="px-2 py-1 rounded-[5px] text-[11.5px] text-[#64748B] hover:bg-[#F1F5F9] inline-flex items-center gap-1 cursor-pointer"
                        >
                          {showAux ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          更多评分/备注
                        </button>
                      </div>
                    </div>

                    {showAux && (
                      <div className="pt-2 border-t border-dashed border-[#E2E8F0] flex flex-wrap items-center gap-2">
                        {!approved && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleQuickApprove(topic, 'P1')}
                            className="px-2.5 py-1 rounded-[5px] text-[12px] font-semibold border border-[#10B981] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                          >
                            通过 (P1)
                          </button>
                        )}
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
                              className={`px-2.5 py-1 rounded-[5px] text-[12px] font-semibold border cursor-pointer transition-colors ${
                                active
                                  ? opt.activeCls
                                  : 'bg-white border-[#CBD5E1] text-[#475569] hover:bg-[#F8FAFC]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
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
                          className="ts-btn-accent px-3 py-1 text-[12px] cursor-pointer disabled:opacity-45"
                        >
                          {isSaving
                            ? '提交中...'
                            : topic.humanRating
                              ? '更新评分'
                              : '提交评分'}
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
          };

          if (gradeFilter === 'pending') {
            if (pendingGroups.length === 0) {
              return (
                <section className="ts-card p-10 text-center space-y-3">
                  <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] mx-auto">
                    <CheckCircle2 className="w-5 h-5 text-[#059669]" />
                  </div>
                  <div className="text-[14px] font-semibold text-[#0F172A]">
                    {stats.approvedBloggerCount > 0
                      ? '当前所有博主的选题都已处理完毕！'
                      : '暂无待选题博主'}
                  </div>
                  <div className="text-[12px] text-[#64748B]">
                    {stats.approvedBloggerCount > 0
                      ? `已通过 ${stats.approved} 条选题（覆盖 ${stats.approvedBloggerCount} 位博主）。`
                      : '点击右上角「立即同步」扫描伏羲结果目录，或切换筛选条件。'}
                  </div>
                  {stats.approved > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setGradeFilter('approved')}
                        className="px-3.5 py-1.5 rounded-[5px] bg-[#059669] hover:bg-[#047857] text-white text-[12px] font-semibold cursor-pointer"
                      >
                        查看已通过 ({stats.approved})
                      </button>
                    </div>
                  )}
                </section>
              );
            }

            return (
              <div className="space-y-3">
                {pendingGroups.map((group) => {
                  const isExpanded = Boolean(expandedGroups[group.groupKey]);
                  if (isExpanded) {
                    return (
                      <div key={group.groupKey} className="space-y-2 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC]/70 p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-1.5">
                          <div className="text-[12.5px] font-bold text-[#0F172A]">
                            {group.bloggerName} · {group.date}（全部 {group.topics.length} 条备选，已按推荐排序）
                          </div>
                          <div className="flex items-center gap-2">
                            {group.skippedTopics.some((t) => t.opsSkipped) && (
                              <button
                                type="button"
                                disabled={savingId === group.groupKey}
                                onClick={() => handleRestoreSkippedGroup(group)}
                                className="px-2.5 py-1 rounded-[5px] border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#334155] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                恢复全部候选
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedGroups((prev) => ({
                                  ...prev,
                                  [group.groupKey]: false,
                                }))
                              }
                              className="px-2.5 py-1 rounded-[5px] border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#334155] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ChevronUp className="w-3 h-3" />
                              收起为单条
                            </button>
                          </div>
                        </div>
                        <div className="space-y-2">
                          {group.topics.map((t) => renderTopicCard(t))}
                        </div>
                      </div>
                    );
                  }

                  if (group.activeCandidates.length === 0) {
                    return (
                      <section
                        key={group.groupKey}
                        className="ts-card p-4 border-dashed border-[#CBD5E1] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <div className="text-[13px] font-bold text-[#0F172A]">
                            {group.bloggerName}{' '}
                            <span className="text-[11.5px] font-normal text-[#64748B] font-num">
                              · {group.date}
                            </span>
                          </div>
                          <div className="text-[12px] text-[#64748B]">
                            今日 {group.topics.length} 条备选已全部跳过或标为不及格/剔除
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={savingId === group.groupKey}
                            onClick={() => handleRestoreSkippedGroup(group)}
                            className="px-3 py-1.5 rounded-[5px] bg-[#0F172A] hover:bg-[#1E293B] text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            恢复全部候选
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedGroups((prev) => ({
                                ...prev,
                                [group.groupKey]: true,
                              }))
                            }
                            className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                          >
                            展开查看全部 {group.topics.length} 条
                          </button>
                        </div>
                      </section>
                    );
                  }

                  const cursor = Math.min(
                    groupActiveIdx[group.groupKey] ?? 0,
                    group.activeCandidates.length - 1
                  );
                  const activeTopic = group.activeCandidates[cursor];
                  const overallRank =
                    group.topics.findIndex((t) => t.id === activeTopic.id) + 1;
                  return renderTopicCard(activeTopic, {
                    group,
                    isSingleMode: true,
                    activeCursor: cursor,
                    overallRank,
                  });
                })}
              </div>
            );
          }

          if (filteredTopics.length === 0) {
            return (
              <section className="ts-card p-10 text-center space-y-2">
                <div className="text-[14px] font-semibold text-[#0F172A]">暂无符合条件的伏羲选题</div>
                <div className="text-[12px] text-[#64748B]">
                  点击右上角「立即同步」扫描伏羲结果目录，或调整上方筛选条件。
                </div>
              </section>
            );
          }

          return (
            <div className="space-y-2.5">
              {filteredTopics.map((topic) => renderTopicCard(topic))}
            </div>
          );
        })()}
      </main>

      {/* Visual Hermes Template Picker Modal */}
      {pickerTopic && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          onClick={() => {
            if (!savingStyleId) setPickerTopic(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[920px] max-h-[88vh] bg-white rounded-[10px] shadow-2xl border border-[#E2E8F0] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[15.5px] font-bold text-[#0F172A] truncate">
                  指定 Hermes 精学模板 · {pickerTopic.externalTopicId || pickerTopic.id}
                </h2>
                <p className="text-[12px] text-[#64748B] mt-0.5 truncate">
                  {creatorMap[pickerTopic.creatorId]?.name || pickerTopic.bloggerName} · {pickerTopic.title}（严格遵守指定，缺素材将暂停派单 Muse）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerTopic(null)}
                className="p-1.5 rounded-[5px] text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={savingStyleId === pickerTopic.id}
                onClick={() => handleSelectPreferredStyle(pickerTopic, null)}
                className={`px-3 py-1.5 rounded-[6px] text-[12px] font-semibold border inline-flex items-center gap-1 cursor-pointer ${
                  !pickerTopic.preferredStyle?.styleId
                    ? 'bg-[#ECFDF5] border-[#10B981] text-[#065F46]'
                    : 'bg-white border-[#CBD5E1] text-[#475569] hover:bg-[#F1F5F9]'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                恢复默认（Hermes 自动优选）
              </button>
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="搜模板名 / 对标博主 / 题型（27 套精学模板）"
                  className="ts-input w-full pl-8 pr-3 py-1.5 text-[12px] bg-white"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto thin-scroll p-5 space-y-5">
              {pickerGroups.recommended.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] text-[11px] font-semibold">
                      置顶推荐
                    </span>
                    <h3 className="text-[13.5px] font-bold text-[#0F172A]">
                      该博主已绑定对标账号的精学模板（{pickerGroups.recommended.length}）
                    </h3>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {pickerGroups.recommended.map((tpl) => {
                      const active = pickerTopic.preferredStyle?.styleId === tpl.styleId;
                      return (
                        <div
                          key={tpl.styleId}
                          className={`rounded-[8px] border overflow-hidden flex flex-col ${
                            active ? 'border-[#E11D48] ring-2 ring-[#FFE4E6]' : 'border-[#E2E8F0] hover:border-[#94A3B8]'
                          }`}
                        >
                          <div className="relative aspect-[3/4] bg-[#F8FAFC] border-b border-[#E2E8F0] group">
                            {tpl.coverPreviewUrl && (
                              <img
                                src={tpl.coverPreviewUrl}
                                alt={tpl.exampleNote?.title || tpl.shortLabel}
                                loading="lazy"
                                onClick={() => setReaderTemplate(tpl)}
                                className="w-full h-full object-cover cursor-pointer"
                              />
                            )}
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-[#0F172A]/75 text-white text-[10px] font-num font-semibold">
                              原帖 {tpl.exampleNote?.slideCount || tpl.previewUrls.length}P
                            </span>
                            {tpl.exampleNote && (
                              <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-[#0F172A]/65 text-white text-[10px] font-num">
                                赞 {tpl.exampleNote.likes.toLocaleString()}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setReaderTemplate(tpl);
                              }}
                              className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#0F172A]/70 text-white text-[10px] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                              title="看完整原帖"
                            >
                              全帖
                            </button>
                          </div>
                          <div className="p-2.5 flex-1 flex flex-col gap-1.5">
                            <div className="text-[12px] font-bold text-[#0F172A] leading-tight">
                              {tpl.shortLabel}
                            </div>
                            <div className="text-[10.5px] text-[#64748B]">{tpl.benchmarkNickname}</div>
                            {tpl.exampleNote?.title && (
                              <button
                                type="button"
                                onClick={() => setReaderTemplate(tpl)}
                                className="text-left text-[10.5px] text-[#334155] hover:text-[#E11D48] line-clamp-2 cursor-pointer"
                              >
                                《{tpl.exampleNote.title}》
                              </button>
                            )}
                            <div className="flex flex-wrap gap-1">
                              {tpl.requiresSku ? (
                                <span className="px-1 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] text-[10px] font-medium">
                                  需商品图
                                </span>
                              ) : (
                                <span className="px-1 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[10px]">
                                  无需商品图
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={savingStyleId === pickerTopic.id}
                              onClick={() => handleSelectPreferredStyle(pickerTopic, tpl.styleId)}
                              className={`mt-auto w-full py-1 rounded-[5px] text-[11.5px] font-semibold cursor-pointer ${
                                active
                                  ? 'bg-[#E11D48] text-white'
                                  : 'bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A] hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C]'
                              }`}
                            >
                              {active ? '已选定' : '选用此模板'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="space-y-2.5">
                <h3 className="text-[13.5px] font-bold text-[#0F172A]">
                  全库其余精学模板（{pickerGroups.others.length}）
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {pickerGroups.others.map((tpl) => {
                    const active = pickerTopic.preferredStyle?.styleId === tpl.styleId;
                    return (
                      <div
                        key={tpl.styleId}
                        className={`rounded-[8px] border overflow-hidden flex flex-col ${
                          active ? 'border-[#E11D48] ring-2 ring-[#FFE4E6]' : 'border-[#E2E8F0] hover:border-[#94A3B8]'
                        }`}
                      >
                        <div className="relative aspect-[3/4] bg-[#F8FAFC] border-b border-[#E2E8F0] group">
                          {tpl.coverPreviewUrl && (
                            <img
                              src={tpl.coverPreviewUrl}
                              alt={tpl.exampleNote?.title || tpl.shortLabel}
                              loading="lazy"
                              onClick={() => setReaderTemplate(tpl)}
                              className="w-full h-full object-cover cursor-pointer"
                            />
                          )}
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-[#0F172A]/75 text-white text-[10px] font-num font-semibold">
                            原帖 {tpl.exampleNote?.slideCount || tpl.previewUrls.length}P
                          </span>
                          {tpl.exampleNote && (
                            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-[#0F172A]/65 text-white text-[10px] font-num">
                              赞 {tpl.exampleNote.likes.toLocaleString()}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReaderTemplate(tpl);
                            }}
                            className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#0F172A]/70 text-white text-[10px] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                            title="看完整原帖"
                          >
                            全帖
                          </button>
                        </div>
                        <div className="p-2.5 flex-1 flex flex-col gap-1.5">
                          <div className="text-[12px] font-bold text-[#0F172A] leading-tight">
                            {tpl.shortLabel}
                          </div>
                          <div className="text-[10.5px] text-[#64748B]">{tpl.benchmarkNickname}</div>
                          {tpl.exampleNote?.title && (
                            <button
                              type="button"
                              onClick={() => setReaderTemplate(tpl)}
                              className="text-left text-[10.5px] text-[#334155] hover:text-[#E11D48] line-clamp-2 cursor-pointer"
                            >
                              《{tpl.exampleNote.title}》
                            </button>
                          )}
                          <div className="flex flex-wrap gap-1">
                            {tpl.requiresSku ? (
                              <span className="px-1 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] text-[10px] font-medium">
                                需商品图
                              </span>
                            ) : (
                              <span className="px-1 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[10px]">
                                无需商品图
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={savingStyleId === pickerTopic.id}
                            onClick={() => handleSelectPreferredStyle(pickerTopic, tpl.styleId)}
                            className={`mt-auto w-full py-1 rounded-[5px] text-[11.5px] font-semibold cursor-pointer ${
                              active
                                ? 'bg-[#E11D48] text-white'
                                : 'bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A] hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C]'
                            }`}
                          >
                            {active ? '已选定' : '选用此模板'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {pickerGroups.recommended.length === 0 && pickerGroups.others.length === 0 && (
                  <div className="py-10 text-center text-[#64748B] text-[12.5px]">
                    未找到匹配的精学模板
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      )}

      <BenchmarkNoteReaderModal
        template={readerTemplate}
        onClose={() => setReaderTemplate(null)}
        onZoomImage={onZoomImage}
        onSelectTemplate={
          pickerTopic
            ? (tpl) => handleSelectPreferredStyle(pickerTopic, tpl.styleId)
            : undefined
        }
        isSelected={
          Boolean(
            pickerTopic &&
              readerTemplate &&
              pickerTopic.preferredStyle?.styleId === readerTemplate.styleId
          )
        }
        selectDisabled={Boolean(pickerTopic && savingStyleId === pickerTopic.id)}
      />

      <RegenerateNoteModal
        post={regenTargetPost}
        submitting={regenSubmitting}
        onClose={() => {
          if (!regenSubmitting) setRegenTargetPost(null);
        }}
        onSubmit={handleSubmitRegenerate}
      />
    </div>
  );
};
