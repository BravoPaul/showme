import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Flame,
  History,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AdBrief,
  AdCampaign,
  BenchmarkAccountItem,
  ContentTopic,
  CreatorProfile,
  CreatorRecentNotesResponse,
  ExternalViralItem,
  Organization,
  TopicChatMessage,
} from '../../types';
import { api } from '../../api';
import { getBeijingDateStr } from './utils';

interface TopicCenterPanelProps {
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  creatorMap: Record<string, CreatorProfile>;
  contentTopics: ContentTopic[];
  adCampaigns: AdCampaign[];
  externalViralPool: ExternalViralItem[];
  onContentTopicsChange: (topics: ContentTopic[]) => void;
  onAdCampaignsChange: (campaigns: AdCampaign[]) => void;
  onExternalViralPoolChange: (items: ExternalViralItem[]) => void;
  onCreatorsChange?: (creators: CreatorProfile[]) => void;
  onGoPlanTopic: (topic: ContentTopic) => void;
  onGoAccounts?: () => void;
  onNotify: (msg: string) => void;
}

type MainTab = 'normal' | 'ad' | 'history';

const DAILY_LIMIT = 10;
const MAX_BENCHMARKS = 3;
const DURATION_PRESETS = [1, 3, 7, 15, 30];

const EMPTY_AD_BRIEF: AdBrief = {
  brandName: '',
  productName: '',
  sellingPoints: [],
  mustIncludeKeywords: [],
  forbiddenWords: [],
  adTone: '真实体验分享',
  draftDeadline: '',
  publishDeadline: '',
};

const STATUS_CN: Record<ContentTopic['status'], string> = {
  candidate: '待确认候选',
  selected: '已确认',
  in_progress: '执行中',
  completed: '已完成',
  archived: '已归档',
};

function getTopicDateStr(t: ContentTopic): string {
  if (t.topicDateStr && /^\d{4}-\d{2}-\d{2}$/.test(t.topicDateStr)) return t.topicDateStr;
  const p = String(t.createdAt || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(p) ? p : getBeijingDateStr();
}

function getRemainingDays(topic: ContentTopic): number | null {
  if (topic.status !== 'candidate' || !topic.expiresAt) return null;
  const ms = new Date(topic.expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.ceil(ms / (86400 * 1000)));
}

function isTopicExpired(topic: ContentTopic): boolean {
  if (topic.status !== 'candidate' || !topic.expiresAt) return false;
  const ms = new Date(topic.expiresAt).getTime();
  return Number.isFinite(ms) && ms <= Date.now();
}

function formatShortDate(dateStr?: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr || '';
  return dateStr.slice(5);
}

function isTopicActiveToday(topic: ContentTopic, todayStr: string): boolean {
  if (topic.status === 'candidate' || topic.status === 'archived') return false;
  if (topic.endDate && /^\d{4}-\d{2}-\d{2}$/.test(topic.endDate)) {
    return topic.endDate >= todayStr;
  }
  return true;
}

export const TopicCenterPanel: React.FC<TopicCenterPanelProps> = ({
  organizations,
  humanCreators,
  creatorMap,
  contentTopics,
  externalViralPool,
  onContentTopicsChange,
  onAdCampaignsChange,
  onExternalViralPoolChange,
  onCreatorsChange,
  onGoPlanTopic,
  onNotify,
}) => {
  const todayStr = getBeijingDateStr();
  const [mainTab, setMainTab] = useState<MainTab>('normal');
  const [filterOrgId, setFilterOrgId] = useState<string>(
    organizations.length === 1 ? organizations[0].id : ''
  );
  const [selectedCreatorId, setSelectedCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [showRecentSidebar, setShowRecentSidebar] = useState<boolean>(true);
  const [showInspirationConfig, setShowInspirationConfig] = useState<boolean>(false);
  const [showSyncedItems, setShowSyncedItems] = useState<boolean>(false);

  // Inspiration controls (inline benchmark <=3 & keywords <=10)
  const [newBmNickname, setNewBmNickname] = useState('');
  const [newBmInput, setNewBmInput] = useState('');
  const [savingBenchmark, setSavingBenchmark] = useState(false);
  const [newKeyword, setNewKeyword] = useState('');
  const [keywordTypeFilter, setKeywordTypeFilter] = useState<'all' | 'video'>('all');
  const [syncingInspirations, setSyncingInspirations] = useState(false);

  // Ad requirement inputs (pure Chinese)
  const [showAdForm, setShowAdForm] = useState(true);
  const [rawAdText, setRawAdText] = useState('');
  const [adBrief, setAdBrief] = useState<AdBrief>(EMPTY_AD_BRIEF);
  const [sellingPointsInput, setSellingPointsInput] = useState('');
  const [mustKeywordsInput, setMustKeywordsInput] = useState('');
  const [forbiddenWordsInput, setForbiddenWordsInput] = useState('');
  const [parsingAd, setParsingAd] = useState(false);

  // Comprehensive AI ideation
  const [generatingAi, setGeneratingAi] = useState(false);
  const [lastAiTip, setLastAiTip] = useState('');
  const [expandedEvidenceIds, setExpandedEvidenceIds] = useState<Record<string, boolean>>({});

  // Inline Adopt panel on candidate card
  const [adoptingTopicId, setAdoptingTopicId] = useState<string | null>(null);
  const [adoptDurationDays, setAdoptDurationDays] = useState<number>(1);
  const [adoptStartDate, setAdoptStartDate] = useState<string>(todayStr);
  const [adoptExtraCreatorIds, setAdoptExtraCreatorIds] = useState<string[]>([]);
  const [adoptDifferentiate, setAdoptDifferentiate] = useState<boolean>(true);
  const [adoptingBusy, setAdoptingBusy] = useState(false);

  // Compact AI planning chat + one-click polish
  const [chatMessagesMap, setChatMessagesMap] = useState<Record<string, TopicChatMessage[]>>({});
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [polishingChat, setPolishingChat] = useState(false);
  const [chatDurationDays, setChatDurationDays] = useState<number>(1);
  const [chatStartDate, setChatStartDate] = useState<string>(todayStr);
  const [chatTargetCreatorIds, setChatTargetCreatorIds] = useState<string[]>([]);
  const [chatDifferentiate, setChatDifferentiate] = useState<boolean>(true);

  // Right sidebar: recent 30 days creator notes & comments
  const [recentNotesData, setRecentNotesData] = useState<CreatorRecentNotesResponse | null>(null);
  const [loadingRecentNotes, setLoadingRecentNotes] = useState(false);
  const [expandedNoteComments, setExpandedNoteComments] = useState<Record<string, boolean>>({});

  // History tab (strictly confirmed topics)
  const [historyDate, setHistoryDate] = useState('');
  const [historyType, setHistoryType] = useState<'all' | 'normal' | 'ad'>('all');
  const [historyItems, setHistoryItems] = useState<ContentTopic[]>([]);
  const [historyDates, setHistoryDates] = useState<string[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const visibleCreators = useMemo(
    () =>
      filterOrgId
        ? humanCreators.filter((c) => (c.orgId || 'org-individual') === filterOrgId)
        : humanCreators,
    [humanCreators, filterOrgId]
  );

  const activeCreator = useMemo(
    () =>
      creatorMap[selectedCreatorId] ||
      visibleCreators[0] ||
      humanCreators[0] ||
      null,
    [creatorMap, selectedCreatorId, visibleCreators, humanCreators]
  );

  const sameOrgCreators = useMemo(() => {
    if (!activeCreator) return [];
    const targetOrg = activeCreator.orgId || 'org-individual';
    return humanCreators.filter((c) => (c.orgId || 'org-individual') === targetOrg);
  }, [humanCreators, activeCreator]);

  const isAdTab = mainTab === 'ad';
  const chatKey = `${activeCreator?.id || 'none'}:${isAdTab ? 'ad' : 'normal'}`;
  const currentChatMessages = chatMessagesMap[chatKey] || [];

  // Load creator's recent 30d notes + crawled comments
  useEffect(() => {
    if (!activeCreator?.id) {
      setRecentNotesData(null);
      return;
    }
    let cancelled = false;
    setLoadingRecentNotes(true);
    setExpandedNoteComments({});
    api
      .adminGetCreatorRecentNotes(activeCreator.id, 30)
      .then((res) => {
        if (!cancelled) setRecentNotesData(res);
      })
      .catch(() => {
        if (!cancelled) setRecentNotesData(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingRecentNotes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeCreator?.id]);

  // Reset per-creator draft controls when switching creator
  useEffect(() => {
    setAdoptingTopicId(null);
    setAdoptExtraCreatorIds([]);
    setChatTargetCreatorIds(activeCreator ? [activeCreator.id] : []);
    setLastAiTip('');
  }, [activeCreator?.id]);

  // Load history strictly from confirmed topics API
  const fetchHistory = async (opts?: { dateStr?: string; type?: 'all' | 'normal' | 'ad' }) => {
    if (!activeCreator) return;
    setLoadingHistory(true);
    try {
      const res = await api.adminGetTopicHistory({
        creatorId: activeCreator.id,
        dateStr: opts?.dateStr !== undefined ? opts.dateStr : historyDate,
        type: opts?.type || historyType,
      });
      setHistoryItems(res.items || []);
      setHistoryDates(res.availableDates || []);
    } catch (err: any) {
      onNotify(err?.message || '读取历史选题失败');
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (mainTab !== 'history' || !activeCreator?.id) return;
    void fetchHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainTab, activeCreator?.id, historyDate, historyType]);

  // Daily quota computation (per-creator independent, today non-archived & non-expired)
  const quotaInfo = useMemo(() => {
    if (!activeCreator) return { used: 0, limit: DAILY_LIMIT, remaining: DAILY_LIMIT };
    const used = contentTopics.filter((t) => {
      if (t.creatorId !== activeCreator.id) return false;
      if (Boolean(t.isAd) !== isAdTab) return false;
      if (t.status === 'archived') return false;
      if (isTopicExpired(t)) return false;
      return getTopicDateStr(t) === todayStr;
    }).length;
    return {
      used,
      limit: DAILY_LIMIT,
      remaining: Math.max(0, DAILY_LIMIT - used),
    };
  }, [contentTopics, activeCreator, isAdTab, todayStr]);

  const tabTopics = useMemo(() => {
    if (!activeCreator) return [];
    return contentTopics.filter(
      (t) =>
        t.creatorId === activeCreator.id &&
        Boolean(t.isAd) === isAdTab &&
        t.status !== 'archived' &&
        !isTopicExpired(t)
    );
  }, [contentTopics, activeCreator, isAdTab]);

  const candidateTopics = useMemo(
    () => tabTopics.filter((t) => t.status === 'candidate'),
    [tabTopics]
  );

  const confirmedActiveTopics = useMemo(
    () => tabTopics.filter((t) => isTopicActiveToday(t, todayStr)),
    [tabTopics, todayStr]
  );

  const creatorViralItems = useMemo(() => {
    if (!activeCreator) return [];
    return externalViralPool.filter((v) => v.creatorId === activeCreator.id);
  }, [externalViralPool, activeCreator]);

  const benchmarkViralItems = useMemo(
    () => creatorViralItems.filter((v) => v.sourceKind === 'benchmark_account'),
    [creatorViralItems]
  );

  const keywordViralItems = useMemo(
    () =>
      creatorViralItems.filter(
        (v) =>
          v.sourceKind === 'keyword' &&
          (keywordTypeFilter !== 'video' || v.noteType === 'video')
      ),
    [creatorViralItems, keywordTypeFilter]
  );

  const benchmarks: BenchmarkAccountItem[] = useMemo(
    () => (Array.isArray(activeCreator?.benchmarkAccounts) ? activeCreator.benchmarkAccounts : []),
    [activeCreator?.benchmarkAccounts]
  );

  const keywords: string[] = useMemo(
    () => (Array.isArray(activeCreator?.monitorKeywords) ? activeCreator.monitorKeywords : []),
    [activeCreator?.monitorKeywords]
  );

  const buildCleanAdPayload = (): Partial<AdBrief> => {
    const splitList = (raw: string) => [
      ...new Set(
        raw
          .split(/[,，、\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      ),
    ];
    return {
      ...adBrief,
      sellingPoints: splitList(sellingPointsInput),
      mustIncludeKeywords: splitList(mustKeywordsInput),
      forbiddenWords: splitList(forbiddenWordsInput),
    };
  };

  // Inline benchmark & keyword handlers
  const handleAddBenchmark = async () => {
    if (!activeCreator) return;
    if (benchmarks.length >= MAX_BENCHMARKS) {
      onNotify(`每个账号最多只能对标 ${MAX_BENCHMARKS} 个博主`);
      return;
    }
    const nickname = newBmNickname.trim();
    const rawInput = newBmInput.trim() || nickname;
    if (!rawInput) {
      onNotify('请输入对标博主昵称、小红书号或主页链接');
      return;
    }
    const nextList: BenchmarkAccountItem[] = [
      ...benchmarks,
      {
        id: `bm-${Date.now().toString(36)}`,
        nickname: nickname || rawInput.slice(0, 20),
        rawInput,
      },
    ];
    setSavingBenchmark(true);
    try {
      const res = await api.adminUpdateCreatorMonitoring(activeCreator.id, {
        benchmarkAccounts: nextList,
        autoSyncBenchmarks: true,
      });
      onCreatorsChange?.(res.creators);
      if (Array.isArray(res.externalViralPool)) {
        onExternalViralPoolChange(res.externalViralPool);
      }
      setNewBmNickname('');
      setNewBmInput('');
      const warnText = res.syncWarnings?.length ? `（${res.syncWarnings[0]}）` : '';
      onNotify(
        `已添加对标博主，并自动触发近 30 天内容获取${warnText}`
      );
    } catch (err: any) {
      onNotify(err?.message || '添加对标博主失败');
    } finally {
      setSavingBenchmark(false);
    }
  };

  const handleRemoveBenchmark = async (id: string) => {
    if (!activeCreator) return;
    setSavingBenchmark(true);
    try {
      const res = await api.adminUpdateCreatorMonitoring(activeCreator.id, {
        benchmarkAccounts: benchmarks.filter((b) => b.id !== id),
        autoSyncBenchmarks: false,
      });
      onCreatorsChange?.(res.creators);
      onNotify('已移除该对标博主');
    } catch (err: any) {
      onNotify(err?.message || '移除失败');
    } finally {
      setSavingBenchmark(false);
    }
  };

  const handleAddKeyword = async () => {
    if (!activeCreator) return;
    const kw = newKeyword.replace(/^#/, '').trim();
    if (!kw) return;
    if (keywords.includes(kw)) {
      onNotify('该关键词已在列表中');
      return;
    }
    const nextKws = [...keywords, kw].slice(0, 10);
    setSyncingInspirations(true);
    try {
      const monRes = await api.adminUpdateCreatorMonitoring(activeCreator.id, {
        monitorKeywords: nextKws,
        autoSyncBenchmarks: false,
      });
      onCreatorsChange?.(monRes.creators);
      setNewKeyword('');
      const syncRes = await api.adminSyncTopicInspirations({
        creatorId: activeCreator.id,
        scope: 'keywords',
        noteTypeFilter: keywordTypeFilter,
      });
      onExternalViralPoolChange(syncRes.externalViralPool);
      onNotify(
        syncRes.warnings?.length
          ? `已添加关键词「${kw}」（${syncRes.warnings[0]}）`
          : `已添加关键词「${kw}」，并抓取热门灵感（每词最多 10 条）`
      );
    } catch (err: any) {
      onNotify(err?.message || '添加关键词失败');
    } finally {
      setSyncingInspirations(false);
    }
  };

  const handleRemoveKeyword = async (kw: string) => {
    if (!activeCreator) return;
    try {
      const res = await api.adminUpdateCreatorMonitoring(activeCreator.id, {
        monitorKeywords: keywords.filter((x) => x !== kw),
        autoSyncBenchmarks: false,
      });
      onCreatorsChange?.(res.creators);
      onNotify(`已移除关键词「${kw}」`);
    } catch (err: any) {
      onNotify(err?.message || '移除关键词失败');
    }
  };

  const handleSyncInspirations = async (scope: 'all' | 'benchmarks' | 'keywords' = 'all') => {
    if (!activeCreator) return;
    setSyncingInspirations(true);
    try {
      const res = await api.adminSyncTopicInspirations({
        creatorId: activeCreator.id,
        scope,
        noteTypeFilter: keywordTypeFilter,
        forceRefresh: true,
      });
      onExternalViralPoolChange(res.externalViralPool);
      const tip = res.warnings?.length ? `（${res.warnings[0]}）` : '';
      onNotify(`灵感内容已更新，本次新增 ${res.addedCount} 条${tip}`);
    } catch (err: any) {
      onNotify(err?.message || '同步灵感内容失败');
    } finally {
      setSyncingInspirations(false);
    }
  };

  const handleParseAdText = async () => {
    if (!rawAdText.trim()) {
      onNotify('请先粘贴品牌商单需求原文');
      return;
    }
    setParsingAd(true);
    try {
      const res = await api.adminParseAdBrief(rawAdText.trim());
      setAdBrief({ ...EMPTY_AD_BRIEF, ...res.adBrief });
      setSellingPointsInput((res.adBrief.sellingPoints || []).join('、'));
      setMustKeywordsInput((res.adBrief.mustIncludeKeywords || []).join('、'));
      setForbiddenWordsInput((res.adBrief.forbiddenWords || []).join('、'));
      onNotify('已智能提取商单要素，请核对下方字段');
    } catch (err: any) {
      onNotify(err?.message || '提取商单要素失败');
    } finally {
      setParsingAd(false);
    }
  };

  const handleGenerateAiTopics = async () => {
    if (!activeCreator) return;
    if (quotaInfo.remaining <= 0) {
      onNotify(`今日${isAdTab ? '商单' : '日常'}选题已达 10 个上限，请先删除不满意的候选后再试`);
      return;
    }
    setGeneratingAi(true);
    try {
      const res = await api.adminGenerateComprehensiveTopics({
        creatorId: activeCreator.id,
        isAd: isAdTab,
        count: Math.min(4, quotaInfo.remaining),
        noteTypeFilter: keywordTypeFilter,
        ...(isAdTab ? { adBrief: buildCleanAdPayload(), rawBriefText: rawAdText.trim() } : {}),
      });
      onContentTopicsChange(res.contentTopics);
      if (Array.isArray(res.externalViralPool)) {
        onExternalViralPoolChange(res.externalViralPool);
      }
      const s = res.inspirationSummary;
      const tip = `已生成 ${res.created.length} 个候选选题（融合：近 30 天笔记 ${s.ownNotesCount} 篇、评论 ${s.ownCommentsCount} 条、对标 ${s.benchmarkNotesCount} 条、关键词热门 ${s.keywordNotesCount} 条）`;
      setLastAiTip(tip);
      onNotify(tip);
    } catch (err: any) {
      onNotify(err?.message || '生成选题失败');
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleSendChat = async () => {
    if (!activeCreator) return;
    const text = chatInput.trim();
    if (!text) return;
    const nextMsgs: TopicChatMessage[] = [...currentChatMessages, { role: 'user', content: text }];
    setChatMessagesMap((prev) => ({ ...prev, [chatKey]: nextMsgs }));
    setChatInput('');
    setChatBusy(true);
    try {
      const res = await api.adminTopicChat({
        creatorId: activeCreator.id,
        isAd: isAdTab,
        messages: nextMsgs,
        ...(isAdTab ? { adBrief: buildCleanAdPayload() } : {}),
      });
      setChatMessagesMap((prev) => ({
        ...prev,
        [chatKey]: [...nextMsgs, { role: 'assistant', content: res.reply }],
      }));
    } catch (err: any) {
      onNotify(err?.message || '对话响应失败');
    } finally {
      setChatBusy(false);
    }
  };

  const handlePolishChat = async (saveAs: 'candidate' | 'selected') => {
    if (!activeCreator) return;
    const draft = chatInput.trim();
    if (!draft && currentChatMessages.length === 0 && !(isAdTab && (rawAdText.trim() || adBrief.productName))) {
      onNotify('请先在对话框中输入你的想法或商单要求');
      return;
    }
    if (chatDurationDays < 1 || chatDurationDays > 30) {
      onNotify('选题持续时间需在 1 天到 30 天之间');
      return;
    }
    const targets =
      chatTargetCreatorIds.length > 0 ? chatTargetCreatorIds : [activeCreator.id];
    setPolishingChat(true);
    try {
      const res = await api.adminPolishTopicFromChat({
        creatorId: activeCreator.id,
        creatorIds: targets,
        isAd: isAdTab,
        messages: currentChatMessages,
        draftText: draft,
        startDate: chatStartDate,
        durationDays: chatDurationDays,
        differentiateAngles: chatDifferentiate,
        saveAs,
        ...(isAdTab ? { adBrief: buildCleanAdPayload(), rawBriefText: rawAdText.trim() } : {}),
      });
      onContentTopicsChange(res.contentTopics);
      if (res.adCampaigns) onAdCampaignsChange(res.adCampaigns);
      setChatInput('');
      setChatMessagesMap((prev) => ({ ...prev, [chatKey]: [] }));
      onNotify(
        saveAs === 'selected'
          ? `已润色并采纳 ${res.created.length} 张选题卡（持续 ${chatDurationDays} 天）`
          : `已润色并存入 ${res.created.length} 张候选选题卡（默认保存 7 天）`
      );
    } catch (err: any) {
      onNotify(err?.message || '润色生成选题失败');
    } finally {
      setPolishingChat(false);
    }
  };

  const handleOpenAdopt = (topic: ContentTopic) => {
    setAdoptingTopicId(topic.id);
    setAdoptDurationDays(topic.durationDays || 1);
    setAdoptStartDate(topic.startDate || todayStr);
    setAdoptExtraCreatorIds([]);
    setAdoptDifferentiate(true);
  };

  const handleConfirmAdopt = async (topic: ContentTopic) => {
    if (adoptDurationDays < 1 || adoptDurationDays > 30) {
      onNotify('选题持续时间需在 1 天到 30 天之间');
      return;
    }
    setAdoptingBusy(true);
    try {
      const res = await api.adminAdoptTopic(topic.id, {
        startDate: adoptStartDate,
        durationDays: adoptDurationDays,
        creatorIds: adoptExtraCreatorIds,
        differentiateAngles: adoptDifferentiate,
      });
      onContentTopicsChange(res.contentTopics);
      setAdoptingTopicId(null);
      setAdoptExtraCreatorIds([]);
      onNotify(
        adoptExtraCreatorIds.length > 0
          ? `已采纳并同步派发给 ${res.created.length} 位博主（持续 ${adoptDurationDays} 天）`
          : `已采纳确认（持续 ${adoptDurationDays} 天），可在「历史选题」随时查看`
      );
    } catch (err: any) {
      onNotify(err?.message || '采纳选题失败');
    } finally {
      setAdoptingBusy(false);
    }
  };

  const handleDeleteTopic = async (topic: ContentTopic) => {
    try {
      const res = await api.adminDeleteTopic(topic.id);
      onContentTopicsChange(res.contentTopics);
      if (mainTab === 'history') {
        setHistoryItems((prev) => prev.filter((x) => x.id !== topic.id));
      }
      onNotify(
        topic.status === 'candidate'
          ? '已删除候选选题，已释放今日 1 个名额'
          : '已删除该选题'
      );
    } catch (err: any) {
      onNotify(err?.message || '删除选题失败');
    }
  };

  const toggleChatCreator = (id: string) => {
    setChatTargetCreatorIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 1 ? prev.filter((x) => x !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const toggleAdoptExtraCreator = (id: string) => {
    setAdoptExtraCreatorIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const renderTopicCard = (topic: ContentTopic, opts: { isHistory?: boolean } = {}) => {
    const isCandidate = topic.status === 'candidate';
    const remDays = getRemainingDays(topic);
    const isEvidenceOpen = Boolean(expandedEvidenceIds[topic.id]);
    const isAdoptingThis = adoptingTopicId === topic.id;
    const hasRef =
      (topic.sourceEvidence?.quotes && topic.sourceEvidence.quotes.length > 0) ||
      Boolean(topic.viralRef?.originTitle) ||
      (Array.isArray(topic.inspirationSources) && topic.inspirationSources.length > 0);
    const creator = creatorMap[topic.creatorId];

    return (
      <div
        key={topic.id}
        className={`ts-card p-4 space-y-2.5 border ${
          topic.isAd ? 'border-[#FECDD3] bg-[#FFF1F2]/15' : 'border-[#E2E8F0] bg-white'
        }`}
      >
        {/* Top Meta Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`text-[11px] px-2 py-0.5 rounded-[4px] font-semibold ${
                topic.isAd
                  ? 'bg-[#E11D48] text-white'
                  : 'bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1]'
              }`}
            >
              {topic.isAd ? '商单' : '日常'}
            </span>
            <span
              className={`text-[11px] px-2 py-0.5 rounded-[4px] font-medium ${
                isCandidate
                  ? 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]'
                  : 'bg-[#ECFDF5] text-[#065F46] border border-[#BBF7D0]'
              }`}
            >
              {isCandidate && remDays !== null
                ? `待确认 · 剩 ${remDays} 天过期`
                : STATUS_CN[topic.status] || '已确认'}
            </span>
            {topic.durationDays && topic.startDate && (
              <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] font-num inline-flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                持续 {topic.durationDays} 天（{formatShortDate(topic.startDate)}
                {topic.endDate && topic.endDate !== topic.startDate
                  ? ` 至 ${formatShortDate(topic.endDate)}`
                  : ''}
                ）
              </span>
            )}
            {opts.isHistory && creator && (
              <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]">
                {creator.name}
              </span>
            )}
          </div>
          <span className="text-[11px] text-[#94A3B8] font-num">
            {opts.isHistory ? topic.confirmedDateStr || topic.startDate : getTopicDateStr(topic)}
          </span>
        </div>

        {/* 3 Core Elements */}
        <div className="space-y-1.5">
          <div className="text-[14.5px] font-bold text-[#0F172A] leading-snug">
            {topic.title}
          </div>
          {topic.suggestedTitleHook && (
            <div className="text-[12.5px] font-medium text-[#BE123C] bg-[#FFF1F2] border border-[#FECDD3] px-2.5 py-1.5 rounded-[6px]">
              建议标题钩子：{topic.suggestedTitleHook}
            </div>
          )}
          <p className="text-[12.5px] text-[#475569] leading-relaxed">
            {topic.summary || '（暂无一句话简介）'}
          </p>
        </div>

        {/* Collapsible inspiration evidence */}
        {hasRef && (
          <div>
            <button
              type="button"
              onClick={() =>
                setExpandedEvidenceIds((prev) => ({ ...prev, [topic.id]: !prev[topic.id] }))
              }
              className="text-[11px] text-[#64748B] hover:text-[#0F172A] inline-flex items-center gap-1 cursor-pointer"
            >
              {isEvidenceOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
              查看参考依据
              {Array.isArray(topic.inspirationSources) && topic.inspirationSources.length > 0
                ? `（${topic.inspirationSources.join('、')}）`
                : ''}
            </button>
            {isEvidenceOpen && (
              <div className="mt-1.5 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-2.5 space-y-1 text-[11.5px] text-[#334155]">
                {topic.sourceEvidence?.quotes?.slice(0, 2).map((q, idx) => (
                  <div key={idx}>评论原话：「{q}」</div>
                ))}
                {topic.viralRef?.originTitle && (
                  <div>参考热门：{topic.viralRef.originTitle}</div>
                )}
                {topic.adBrief?.brandName && (
                  <div>
                    商单：{topic.adBrief.brandName} · {topic.adBrief.productName}
                    {topic.adBrief.publishDeadline
                      ? ` · 发布截止 ${topic.adBrief.publishDeadline}`
                      : ''}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Inline Adopt Configuration */}
        {isCandidate && isAdoptingThis && (
          <div className="rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 space-y-2.5 text-[12px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#0F172A]">开始日期：</span>
              <input
                type="date"
                value={adoptStartDate}
                onChange={(e) => setAdoptStartDate(e.target.value)}
                className="ts-input px-2 py-1 text-[12px] bg-white font-num"
              />
              <span className="font-semibold text-[#0F172A] ml-1">持续：</span>
              {DURATION_PRESETS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setAdoptDurationDays(d)}
                  className={`px-2 py-0.5 rounded border text-[11.5px] cursor-pointer font-num ${
                    adoptDurationDays === d
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-white text-[#334155] border-[#CBD5E1]'
                  }`}
                >
                  {d}天
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={30}
                value={adoptDurationDays}
                onChange={(e) => setAdoptDurationDays(Number(e.target.value) || 1)}
                className="ts-input w-14 px-2 py-0.5 text-[12px] bg-white font-num"
              />
              <span className="text-[11px] text-[#64748B]">天（最长 30 天）</span>
            </div>

            {sameOrgCreators.length > 1 && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-[#334155] inline-flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" />
                    同时发给其他博主/门店（可选）
                  </span>
                  {adoptExtraCreatorIds.length > 0 && (
                    <label className="inline-flex items-center gap-1 text-[11px] text-[#334155] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={adoptDifferentiate}
                        onChange={(e) => setAdoptDifferentiate(e.target.checked)}
                      />
                      AI 自动微调标题防撞稿（取消则原样统一发）
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {sameOrgCreators
                    .filter((c) => c.id !== topic.creatorId)
                    .map((c) => {
                      const active = adoptExtraCreatorIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleAdoptExtraCreator(c.id)}
                          className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                            active
                              ? 'bg-[#E11D48] text-white border-[#E11D48]'
                              : 'bg-white text-[#475569] border-[#CBD5E1]'
                          }`}
                        >
                          {c.name}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdoptingTopicId(null)}
                className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={adoptingBusy}
                onClick={() => handleConfirmAdopt(topic)}
                className="ts-btn-accent px-3 py-1 text-[11.5px] cursor-pointer"
              >
                {adoptingBusy ? '确认中...' : '确认采纳'}
              </button>
            </div>
          </div>
        )}

        {/* Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0]">
          <div className="flex items-center gap-1.5">
            {isCandidate && !isAdoptingThis && (
              <button
                type="button"
                onClick={() => handleOpenAdopt(topic)}
                className="ts-btn-primary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3 h-3" />
                采纳确认
              </button>
            )}
            <button
              type="button"
              onClick={() => handleDeleteTopic(topic)}
              className="px-2 py-1 rounded-[5px] border border-[#E2E8F0] text-[#BE123C] hover:bg-[#FFF1F2] text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
              title="删除选题"
            >
              <Trash2 className="w-3 h-3" />
              删除
            </button>
          </div>
          <button
            type="button"
            onClick={() => onGoPlanTopic(topic)}
            className="ts-btn-accent px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
          >
            去规划内容
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 48px Pure Chinese Bar */}
      <header className="sticky top-0 z-20 min-h-[48px] px-3 lg:px-4 py-1.5 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-[13.5px] font-bold text-[#0F172A]">
            <Compass className="w-4 h-4 text-[#E11D48]" />
            选题中心
          </div>
          {organizations.length > 1 ? (
            <select
              aria-label="筛选机构"
              value={filterOrgId}
              onChange={(e) => {
                setFilterOrgId(e.target.value);
                const nextCreators = e.target.value
                  ? humanCreators.filter((c) => (c.orgId || 'org-individual') === e.target.value)
                  : humanCreators;
                if (nextCreators[0]) setSelectedCreatorId(nextCreators[0].id);
              }}
              className="ts-input px-2.5 py-1 text-[12px] bg-[#F3F5F8]"
            >
              <option value="">全部机构（{organizations.length}）</option>
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orgName}
                </option>
              ))}
            </select>
          ) : organizations[0] ? (
            <span className="px-2.5 py-1 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[12px] font-medium text-[#334155]">
              {organizations[0].orgName}
            </span>
          ) : null}
          <select
            aria-label="选择目标博主"
            value={activeCreator?.id || ''}
            onChange={(e) => setSelectedCreatorId(e.target.value)}
            className="ts-input px-2.5 py-1 text-[12px] font-semibold bg-[#F3F5F8] max-w-[220px]"
          >
            {visibleCreators.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}（{c.niche}）
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-[#F3F5F8] p-0.5 rounded-[6px] border border-[#E2E8F0]">
            {(
              [
                { k: 'normal', label: '日常选题' },
                { k: 'ad', label: '商单选题' },
                { k: 'history', label: '历史选题' },
              ] as Array<{ k: MainTab; label: string }>
            ).map((item) => (
              <button
                key={item.k}
                type="button"
                onClick={() => setMainTab(item.k)}
                className={`px-3 py-1 rounded-[4px] text-[12px] font-semibold cursor-pointer transition-colors ${
                  mainTab === item.k
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {mainTab !== 'history' && (
            <button
              type="button"
              onClick={() => setShowRecentSidebar((v) => !v)}
              className="px-2.5 py-1 rounded-[5px] border border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC] text-[12px] inline-flex items-center gap-1 cursor-pointer"
            >
              {showRecentSidebar ? (
                <PanelRightClose className="w-3.5 h-3.5" />
              ) : (
                <PanelRightOpen className="w-3.5 h-3.5" />
              )}
              近 30 天笔记
            </button>
          )}
        </div>
      </header>

      <div className="p-3 flex-1">
        {mainTab === 'history' ? (
          <div className="space-y-3">
            <div className="ts-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#0F172A]">
                  <History className="w-4 h-4 text-[#E11D48]" />
                  历史已确认选题
                </span>
                <input
                  type="date"
                  aria-label="选择历史日期"
                  value={historyDate}
                  onChange={(e) => setHistoryDate(e.target.value)}
                  className="ts-input px-2.5 py-1 text-[12px] font-num bg-[#F8FAFC]"
                />
                {historyDate && (
                  <button
                    type="button"
                    onClick={() => setHistoryDate('')}
                    className="text-[11.5px] text-[#64748B] hover:text-[#0F172A] cursor-pointer underline"
                  >
                    查看全部日期
                  </button>
                )}
                <div className="flex items-center gap-1 ml-1">
                  {(
                    [
                      ['all', '全部'],
                      ['normal', '日常选题'],
                      ['ad', '商单选题'],
                    ] as Array<['all' | 'normal' | 'ad', string]>
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setHistoryType(k)}
                      className={`px-2.5 py-1 rounded-[4px] border text-[11.5px] cursor-pointer ${
                        historyType === k
                          ? 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3] font-semibold'
                          : 'bg-white text-[#475569] border-[#E2E8F0]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              <span className="text-[11.5px] text-[#64748B]">
                仅展示已确认采纳的历史选题，未采纳的候选选题不进入历史记录
              </span>
            </div>

            {historyDates.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                <span className="text-[#64748B]">快捷日期：</span>
                {historyDates.slice(0, 10).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setHistoryDate(historyDate === d ? '' : d)}
                    className={`px-2 py-0.5 rounded border font-num cursor-pointer ${
                      historyDate === d
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-[#334155] border-[#E2E8F0]'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            )}

            {loadingHistory ? (
              <div className="ts-card p-10 text-center text-[13px] text-[#64748B]">
                正在加载历史已确认选题...
              </div>
            ) : historyItems.length === 0 ? (
              <div className="ts-card p-10 text-center space-y-1.5">
                <div className="text-[14px] font-semibold text-[#0F172A]">
                  暂无符合条件的历史已确认选题
                </div>
                <p className="text-[12px] text-[#64748B]">
                  在「日常选题」或「商单选题」中点击「采纳确认」后，选题会永久归入历史记录。
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {historyItems.map((t) => renderTopicCard(t, { isHistory: true }))}
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            {/* Main Workspace */}
            <div className={`${showRecentSidebar ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-3`}>
              {/* Block A: Inline Inspiration Controls */}
              <div className="ts-card overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowInspirationConfig((v) => !v)}
                  className="w-full px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC] hover:bg-[#F1F5F9] cursor-pointer text-left"
                >
                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="font-semibold text-[#0F172A] inline-flex items-center gap-1">
                      <Flame className="w-3.5 h-3.5 text-[#E11D48]" />
                      灵感原料设置
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#334155] font-num">
                      对标博主 {benchmarks.length} / {MAX_BENCHMARKS}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#334155] font-num">
                      关键词 {keywords.length} 个（每词最多抓 10 条）
                    </span>
                  </div>
                  <span className="text-[11.5px] text-[#64748B] inline-flex items-center gap-1">
                    {showInspirationConfig ? '收起设置' : '添加对标 / 关键词'}
                    {showInspirationConfig ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </span>
                </button>

                {showInspirationConfig && (
                  <div className="p-4 border-t border-[#E2E8F0] space-y-3.5 text-[12px]">
                    {/* Benchmarks <=3 */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F172A]">
                          对标博主（最多 3 个，填入后自动获取近 30 天内容）
                        </span>
                        <span className="text-[11px] text-[#64748B] font-num">
                          已缓存对标内容 {benchmarkViralItems.length} 条
                        </span>
                      </div>
                      {benchmarks.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {benchmarks.map((bm) => (
                            <span
                              key={bm.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]"
                            >
                              <span className="font-medium">{bm.nickname}</span>
                              {bm.lastSyncedAt && (
                                <span className="text-[10.5px] text-[#64748B]">已同步</span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRemoveBenchmark(bm.id)}
                                className="text-[#94A3B8] hover:text-[#BE123C] cursor-pointer"
                                title="移除对标博主"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          value={newBmNickname}
                          onChange={(e) => setNewBmNickname(e.target.value)}
                          disabled={benchmarks.length >= MAX_BENCHMARKS}
                          placeholder="对标昵称（如：猫聪明）"
                          className="ts-input sm:col-span-4 px-2.5 py-1.5 text-[12px] disabled:bg-[#F1F5F9]"
                        />
                        <input
                          value={newBmInput}
                          onChange={(e) => setNewBmInput(e.target.value)}
                          disabled={benchmarks.length >= MAX_BENCHMARKS}
                          placeholder="小红书号或主页链接"
                          className="ts-input sm:col-span-5 px-2.5 py-1.5 text-[12px] disabled:bg-[#F1F5F9]"
                        />
                        <button
                          type="button"
                          disabled={savingBenchmark || benchmarks.length >= MAX_BENCHMARKS}
                          onClick={handleAddBenchmark}
                          className="ts-btn-primary sm:col-span-3 px-3 py-1.5 text-[12px] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {benchmarks.length >= MAX_BENCHMARKS
                            ? '已达 3 个上限'
                            : savingBenchmark
                              ? '抓取中...'
                              : '添加并抓取'}
                        </button>
                      </div>
                    </div>

                    {/* Keywords <=10 */}
                    <div className="space-y-2 pt-3 border-t border-[#E2E8F0]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F172A]">
                          热门关键词（每词最多抓 10 条灵感）
                        </span>
                        <div className="flex items-center gap-1.5">
                          {(
                            [
                              ['all', '全部热门'],
                              ['video', '仅看视频'],
                            ] as Array<['all' | 'video', string]>
                          ).map(([k, lbl]) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setKeywordTypeFilter(k)}
                              className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                                keywordTypeFilter === k
                                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                  : 'bg-white text-[#475569] border-[#CBD5E1]'
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                          <button
                            type="button"
                            disabled={syncingInspirations}
                            onClick={() => handleSyncInspirations('all')}
                            className="ts-btn-secondary px-2 py-0.5 text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${syncingInspirations ? 'animate-spin' : ''}`}
                            />
                            刷新灵感
                          </button>
                        </div>
                      </div>
                      {keywords.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {keywords.map((kw) => (
                            <span
                              key={kw}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[5px] bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C]"
                            >
                              {kw}
                              <button
                                type="button"
                                onClick={() => handleRemoveKeyword(kw)}
                                className="hover:text-[#0F172A] cursor-pointer"
                                title="移除关键词"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <input
                          value={newKeyword}
                          onChange={(e) => setNewKeyword(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleAddKeyword();
                            }
                          }}
                          placeholder="输入关键词，例如：油痘肌、夏日防晒"
                          className="ts-input flex-1 px-2.5 py-1.5 text-[12px]"
                        />
                        <button
                          type="button"
                          disabled={syncingInspirations || !newKeyword.trim()}
                          onClick={handleAddKeyword}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
                        >
                          添加关键词
                        </button>
                      </div>

                      {/* Expandable synced inspiration list */}
                      {(benchmarkViralItems.length > 0 || keywordViralItems.length > 0) && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => setShowSyncedItems((v) => !v)}
                            className="text-[11.5px] text-[#475569] hover:text-[#0F172A] underline cursor-pointer"
                          >
                            {showSyncedItems
                              ? '收起已抓取灵感列表'
                              : `查看已抓取灵感（对标 ${benchmarkViralItems.length} 条 · 关键词 ${keywordViralItems.length} 条）`}
                          </button>
                          {showSyncedItems && (
                            <div className="mt-2 max-h-52 overflow-y-auto space-y-1.5 pr-1">
                              {[...benchmarkViralItems, ...keywordViralItems]
                                .slice(0, 20)
                                .map((it) => (
                                  <div
                                    key={it.id}
                                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[11.5px]"
                                  >
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 font-medium ${
                                          it.noteType === 'video'
                                            ? 'bg-[#FFF1F2] text-[#BE123C]'
                                            : 'bg-[#E2E8F0] text-[#334155]'
                                        }`}
                                      >
                                        {it.noteType === 'video' ? '视频' : '图文'}
                                      </span>
                                      <span className="truncate text-[#0F172A]">{it.title}</span>
                                    </div>
                                    <span className="text-[#64748B] font-num shrink-0">
                                      {it.sourceKind === 'benchmark_account'
                                        ? `对标:${it.authorNickname || it.sourceQuery}`
                                        : `词:${it.sourceQuery}`}{' '}
                                      · 赞{it.metrics?.likes || 0}
                                    </span>
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Ad-only Requirement Card (Pure Chinese) */}
              {isAdTab && (
                <div className="ts-card overflow-hidden border-[#FECDD3]">
                  <button
                    type="button"
                    onClick={() => setShowAdForm((v) => !v)}
                    className="w-full px-4 py-2.5 flex items-center justify-between bg-[#FFF1F2]/60 cursor-pointer text-left"
                  >
                    <span className="text-[12.5px] font-semibold text-[#BE123C]">
                      商单需求要求（可选填原文，点击一键提取）
                    </span>
                    {showAdForm ? (
                      <ChevronUp className="w-4 h-4 text-[#BE123C]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#BE123C]" />
                    )}
                  </button>
                  {showAdForm && (
                    <div className="p-3.5 space-y-2.5 text-[12px]">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <textarea
                          rows={2}
                          value={rawAdText}
                          onChange={(e) => setRawAdText(e.target.value)}
                          placeholder="直接粘贴品牌方发的商单需求（品牌名、产品、核心卖点、必带词、禁词、发布截止日期）..."
                          className="ts-input flex-1 px-2.5 py-1.5 text-[12px]"
                        />
                        <button
                          type="button"
                          disabled={parsingAd}
                          onClick={handleParseAdText}
                          className="ts-btn-primary px-3 py-1.5 text-[12px] shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {parsingAd ? '提取中...' : 'AI 提取商单要素'}
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <input
                          value={adBrief.brandName}
                          onChange={(e) => setAdBrief((p) => ({ ...p, brandName: e.target.value }))}
                          placeholder="品牌名称"
                          className="ts-input px-2.5 py-1.5 text-[12px]"
                        />
                        <input
                          value={adBrief.productName}
                          onChange={(e) => setAdBrief((p) => ({ ...p, productName: e.target.value }))}
                          placeholder="推广产品"
                          className="ts-input px-2.5 py-1.5 text-[12px]"
                        />
                        <input
                          type="date"
                          aria-label="发布截止日期"
                          value={adBrief.publishDeadline || ''}
                          onChange={(e) =>
                            setAdBrief((p) => ({ ...p, publishDeadline: e.target.value }))
                          }
                          className="ts-input px-2.5 py-1.5 text-[12px] font-num"
                        />
                        <input
                          value={adBrief.adTone}
                          onChange={(e) => setAdBrief((p) => ({ ...p, adTone: e.target.value }))}
                          placeholder="期望调性"
                          className="ts-input px-2.5 py-1.5 text-[12px]"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          value={sellingPointsInput}
                          onChange={(e) => setSellingPointsInput(e.target.value)}
                          placeholder="核心卖点（顿号分隔）"
                          className="ts-input px-2.5 py-1.5 text-[12px]"
                        />
                        <input
                          value={mustKeywordsInput}
                          onChange={(e) => setMustKeywordsInput(e.target.value)}
                          placeholder="必带关键词"
                          className="ts-input px-2.5 py-1.5 text-[12px]"
                        />
                        <input
                          value={forbiddenWordsInput}
                          onChange={(e) => setForbiddenWordsInput(e.target.value)}
                          placeholder="绝对禁词"
                          className="ts-input px-2.5 py-1.5 text-[12px] border-[#FECACA]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Block B: AI Comprehensive Generation Bar + Daily Quota */}
              <div className="ts-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-bold text-[#0F172A]">
                      {isAdTab ? '商单选题工作台' : '日常选题工作台'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-[4px] text-[11px] font-semibold font-num border ${
                        quotaInfo.remaining === 0
                          ? 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]'
                          : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0]'
                      }`}
                    >
                      今日{isAdTab ? '商单' : '日常'}选题 {quotaInfo.used} / {quotaInfo.limit}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-[#64748B]">
                    {lastAiTip ||
                      'AI 自动综合博主近 30 天笔记与评论、对标博主近 30 天内容及关键词热门生成候选选题（默认保存 7 天）'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={generatingAi || !activeCreator || quotaInfo.remaining === 0}
                  onClick={handleGenerateAiTopics}
                  className="ts-btn-accent px-4 py-2 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {generatingAi
                    ? 'AI 综合出题中...'
                    : quotaInfo.remaining === 0
                      ? '今日已满 10 个'
                      : '一键 AI 综合出题'}
                </button>
              </div>

              {/* Block C: Confirmed / Active Topics */}
              {confirmedActiveTopics.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[12.5px] font-semibold text-[#0F172A] px-0.5">
                    已确认 / 执行中（{confirmedActiveTopics.length}）
                  </div>
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                    {confirmedActiveTopics.map((t) => renderTopicCard(t))}
                  </div>
                </div>
              )}

              {/* Candidate Topics (7-day retention) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[12.5px] font-semibold text-[#0F172A]">
                    当前候选池（{candidateTopics.length} · 默认保存 7 天）
                  </span>
                </div>
                {candidateTopics.length === 0 ? (
                  <div className="ts-card p-6 text-center text-[12.5px] text-[#64748B]">
                    当前暂无候选{isAdTab ? '商单' : '日常'}选题，点击上方「一键 AI 综合出题」，或直接在下方 AI 对话框里聊出你想要的选题。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                    {candidateTopics.map((t) => renderTopicCard(t))}
                  </div>
                )}
              </div>

              {/* Block D: Always-on Compact AI Co-Creation Chat */}
              <div className="ts-card p-4 space-y-3 border-[#CBD5E1]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[13.5px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                      <MessageSquare className="w-4 h-4 text-[#E11D48]" />
                      AI 策划对话框
                    </div>
                    <p className="text-[11.5px] text-[#64748B] mt-0.5">
                      上面的候选不满意？直接把你的想法或商单要求告诉 AI，聊完点击「AI 润色优化」自动梳理成标准选题卡
                    </p>
                  </div>
                  {currentChatMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setChatMessagesMap((prev) => ({ ...prev, [chatKey]: [] }))
                      }
                      className="text-[11px] text-[#64748B] hover:text-[#0F172A] cursor-pointer underline"
                    >
                      清空对话
                    </button>
                  )}
                </div>

                {currentChatMessages.length > 0 && (
                  <div className="max-h-48 overflow-y-auto space-y-2 rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3">
                    {currentChatMessages.map((msg, idx) => (
                      <div
                        key={idx}
                        className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[85%] px-3 py-2 rounded-[8px] text-[12px] leading-relaxed whitespace-pre-line ${
                            msg.role === 'user'
                              ? 'bg-[#0F172A] text-white'
                              : 'bg-white border border-[#E2E8F0] text-[#1E293B]'
                          }`}
                        >
                          {msg.content}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <textarea
                    rows={2}
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder={
                      isAdTab
                        ? '输入你的商单思路，或粘贴品牌方补充要求...'
                        : '输入你想发的内容方向，例如：想做一期油痘肌夏天不闷痘的精简护肤...'
                    }
                    className="ts-input flex-1 px-3 py-2 text-[12.5px]"
                  />
                  <button
                    type="button"
                    disabled={chatBusy || !chatInput.trim()}
                    onClick={handleSendChat}
                    className="ts-btn-secondary px-3.5 py-2 text-[12px] inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 disabled:opacity-45"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {chatBusy ? '思考中...' : '发送给 AI'}
                  </button>
                </div>

                {/* Duration & Multi-creator Settings */}
                <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-[#334155]">持续时间：</span>
                    <input
                      type="date"
                      value={chatStartDate}
                      onChange={(e) => setChatStartDate(e.target.value)}
                      className="ts-input px-2 py-1 text-[11.5px] bg-white font-num"
                    />
                    {DURATION_PRESETS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setChatDurationDays(d)}
                        className={`px-2 py-0.5 rounded border text-[11.5px] cursor-pointer font-num ${
                          chatDurationDays === d
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#334155] border-[#CBD5E1]'
                        }`}
                      >
                        {d}天
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={chatDurationDays}
                      onChange={(e) => setChatDurationDays(Number(e.target.value) || 1)}
                      className="ts-input w-14 px-2 py-0.5 text-[11.5px] bg-white font-num"
                    />
                    <span className="text-[11px] text-[#64748B]">天（1 至 30 天）</span>
                  </div>

                  {sameOrgCreators.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[#334155] inline-flex items-center gap-1 mr-1">
                        <Users className="w-3.5 h-3.5" />
                        适用博主/门店：
                      </span>
                      {sameOrgCreators.map((c) => {
                        const checked =
                          chatTargetCreatorIds.length === 0
                            ? c.id === activeCreator?.id
                            : chatTargetCreatorIds.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => toggleChatCreator(c.id)}
                            className={`px-2 py-0.5 rounded border text-[11px] cursor-pointer ${
                              checked
                                ? 'bg-[#E11D48] text-white border-[#E11D48]'
                                : 'bg-white text-[#475569] border-[#CBD5E1]'
                            }`}
                          >
                            {c.name}
                          </button>
                        );
                      })}
                      {chatTargetCreatorIds.length > 1 && (
                        <label className="inline-flex items-center gap-1 text-[11px] text-[#334155] ml-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={chatDifferentiate}
                            onChange={(e) => setChatDifferentiate(e.target.checked)}
                          />
                          AI 微调标题防撞稿
                        </label>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={polishingChat}
                    onClick={() => handlePolishChat('candidate')}
                    className="ts-btn-secondary px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#E11D48]" />
                    AI 润色优化并存入候选
                  </button>
                  <button
                    type="button"
                    disabled={polishingChat}
                    onClick={() => handlePolishChat('selected')}
                    className="ts-btn-accent px-4 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {polishingChat ? '润色生成中...' : 'AI 润色优化并直接采纳'}
                  </button>
                </div>
              </div>
            </div>

            {/* Right Collapsible Sidebar: Recent 30 Days Notes & Crawled Comments */}
            {showRecentSidebar && (
              <aside className="lg:col-span-4 ts-card p-3.5 space-y-3 lg:sticky lg:top-[60px] max-h-[calc(100vh-76px)] overflow-y-auto">
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
                  <div>
                    <h3 className="text-[13.5px] font-bold text-[#0F172A]">
                      博主近 30 天笔记与热评
                    </h3>
                    <p className="text-[11px] text-[#64748B] mt-0.5 font-num">
                      {recentNotesData
                        ? `共 ${recentNotesData.totalNotes} 篇笔记 · ${recentNotesData.notesWithCommentsCount} 篇含精选评论`
                        : '按发布日期倒序展示，对照历史做选题'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRecentSidebar(false)}
                    className="text-[#94A3B8] hover:text-[#0F172A] cursor-pointer p-0.5"
                    title="收起参考栏"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {loadingRecentNotes ? (
                  <div className="py-8 text-center text-[12px] text-[#64748B]">
                    正在读取近期笔记与评论...
                  </div>
                ) : !recentNotesData || recentNotesData.groupedByDate.length === 0 ? (
                  <div className="py-8 text-center text-[12px] text-[#64748B] leading-relaxed">
                    暂无该博主的历史笔记缓存。
                    <br />
                    在「账号规划」完成小红书账号抓取后，这里会自动按日展示近 30 天笔记与精选评论。
                  </div>
                ) : (
                  <div className="space-y-3">
                    {recentNotesData.groupedByDate.map((grp) => (
                      <div key={grp.dateStr} className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-[#64748B] font-num">
                          {grp.label}
                        </div>
                        {grp.notes.map((note) => {
                          const hasComments =
                            Array.isArray(note.topComments) && note.topComments.length > 0;
                          const cmtOpen = Boolean(expandedNoteComments[note.noteId]);
                          return (
                            <div
                              key={note.noteId}
                              className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 space-y-1.5 text-[12px]"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-medium text-[#0F172A] leading-snug">
                                  {note.title}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] shrink-0 font-medium ${
                                    note.type === 'video'
                                      ? 'bg-[#FFF1F2] text-[#BE123C]'
                                      : 'bg-white border border-[#E2E8F0] text-[#475569]'
                                  }`}
                                >
                                  {note.type === 'video' ? '视频' : '图文'}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#64748B] font-num">
                                <span>
                                  赞 {note.likes} · 藏 {note.collected} · 评 {note.comments}
                                </span>
                                {hasComments && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedNoteComments((prev) => ({
                                        ...prev,
                                        [note.noteId]: !prev[note.noteId],
                                      }))
                                    }
                                    className="text-[#BE123C] font-medium cursor-pointer underline"
                                  >
                                    {cmtOpen
                                      ? '收起评论'
                                      : `看精选评论 (${note.topComments.length})`}
                                  </button>
                                )}
                              </div>
                              {hasComments && cmtOpen && (
                                <div className="pt-1.5 border-t border-[#E2E8F0] space-y-1">
                                  {note.topComments.slice(0, 8).map((c, ci) => (
                                    <div
                                      key={ci}
                                      className="rounded bg-white border border-[#E2E8F0] px-2 py-1 text-[11px] text-[#334155] leading-relaxed"
                                    >
                                      <div>{c.content}</div>
                                      <div className="text-[10px] text-[#94A3B8] font-num mt-0.5">
                                        {c.authorNickname ? `${c.authorNickname} · ` : ''}赞 {c.likes}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </aside>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
