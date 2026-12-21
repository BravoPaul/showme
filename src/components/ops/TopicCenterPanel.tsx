import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  ExternalLink,
  Flame,
  History,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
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
  CreatorRecentNoteItem,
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

type MainTab = 'normal' | 'ad' | 'history' | 'recent';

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
  candidate: '待采纳候选',
  selected: '已采纳',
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

function serializeBenchmarks(list: BenchmarkAccountItem[]): string {
  return JSON.stringify(
    (list || []).map((b) => ({
      n: String(b.nickname || '').trim(),
      r: String(b.rawInput || '').trim(),
    }))
  );
}

function serializeKeywords(list: string[]): string {
  return JSON.stringify((list || []).map((k) => String(k || '').trim()));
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
  const [showInspirationConfig, setShowInspirationConfig] = useState<boolean>(false);
  const [showSyncedItems, setShowSyncedItems] = useState<boolean>(false);

  // Inspiration Draft state (zero crawl until user explicitly clicks「确定并开始抓取」!)
  const [draftBenchmarks, setDraftBenchmarks] = useState<BenchmarkAccountItem[]>([]);
  const [draftKeywords, setDraftKeywords] = useState<string[]>([]);
  const [newBmInput, setNewBmInput] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [keywordTypeFilter, setKeywordTypeFilter] = useState<'all' | 'video'>('all');
  const [confirmingInspirations, setConfirmingInspirations] = useState(false);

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

  // Tab 4: Flat 30-day visual notes wall + openable detail modal
  const [recentNotesData, setRecentNotesData] = useState<CreatorRecentNotesResponse | null>(null);
  const [loadingRecentNotes, setLoadingRecentNotes] = useState(false);
  const [recentFilter, setRecentFilter] = useState<'all' | '30d' | 'commented'>('all');
  const [recentSearch, setRecentSearch] = useState('');
  const [failedCoverMap, setFailedCoverMap] = useState<Record<string, boolean>>({});
  const [viewingNote, setViewingNote] = useState<CreatorRecentNoteItem | null>(null);
  const [viewingSlideIdx, setViewingSlideIdx] = useState<number>(0);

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

  const savedBenchmarks: BenchmarkAccountItem[] = useMemo(
    () => (Array.isArray(activeCreator?.benchmarkAccounts) ? activeCreator.benchmarkAccounts : []),
    [activeCreator?.benchmarkAccounts]
  );

  const savedKeywords: string[] = useMemo(
    () => (Array.isArray(activeCreator?.monitorKeywords) ? activeCreator.monitorKeywords : []),
    [activeCreator?.monitorKeywords]
  );

  const hasPendingInspirationDraft = useMemo(
    () =>
      serializeBenchmarks(draftBenchmarks) !== serializeBenchmarks(savedBenchmarks) ||
      serializeKeywords(draftKeywords) !== serializeKeywords(savedKeywords),
    [draftBenchmarks, savedBenchmarks, draftKeywords, savedKeywords]
  );

  const isAdTab = mainTab === 'ad';
  const chatKey = `${activeCreator?.id || 'none'}:${isAdTab ? 'ad' : 'normal'}`;
  const currentChatMessages = chatMessagesMap[chatKey] || [];

  // Sync draft inspiration lists ONLY when switching creator (never wipe unsaved edits on background poll!)
  useEffect(() => {
    setDraftBenchmarks(
      Array.isArray(activeCreator?.benchmarkAccounts)
        ? activeCreator.benchmarkAccounts.map((b) => ({ ...b }))
        : []
    );
    setDraftKeywords(
      Array.isArray(activeCreator?.monitorKeywords) ? [...activeCreator.monitorKeywords] : []
    );
    setNewBmInput('');
    setNewKeyword('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCreator?.id]);

  const loadRecentNotes = async (creatorId: string) => {
    setLoadingRecentNotes(true);
    try {
      const res = await api.adminGetCreatorRecentNotes(creatorId, 30);
      setRecentNotesData(res);
    } catch {
      setRecentNotesData(null);
    } finally {
      setLoadingRecentNotes(false);
    }
  };

  useEffect(() => {
    if (!activeCreator?.id) {
      setRecentNotesData(null);
      return;
    }
    setViewingNote(null);
    setFailedCoverMap({});
    void loadRecentNotes(activeCreator.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCreator?.id]);

  // Keyboard Escape to close note detail modal
  useEffect(() => {
    if (!viewingNote) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewingNote(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingNote]);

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

  const filteredRecentNotes = useMemo(() => {
    const all = recentNotesData?.notes || [];
    const kw = recentSearch.trim().toLowerCase();
    return all.filter((n) => {
      if (recentFilter === '30d' && !n.inLast30Days) return false;
      if (recentFilter === 'commented' && (!n.topComments || n.topComments.length === 0)) return false;
      if (kw) {
        const hay = `${n.title} ${n.fullDesc || n.descSnippet || ''} ${(n.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [recentNotesData, recentFilter, recentSearch]);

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

  // Draft-only benchmark & keyword edits (NO crawl happens until user clicks「确定并开始抓取」!)
  const handleStageAddBenchmark = () => {
    if (draftBenchmarks.length >= MAX_BENCHMARKS) {
      onNotify(`每个账号最多只能对标 ${MAX_BENCHMARKS} 个博主`);
      return;
    }
    const rawInput = newBmInput.trim();
    if (!rawInput) {
      onNotify('请粘贴对标博主小红书主页链接或小红书 ID');
      return;
    }
    const urlMatch = rawInput.match(/user\/profile\/([a-zA-Z0-9]+)/i);
    const derivedLabel = urlMatch
      ? `小红书ID:${urlMatch[1].slice(0, 12)}`
      : /^https?:\/\//i.test(rawInput)
        ? '待解析主页昵称'
        : rawInput.slice(0, 20);
    setDraftBenchmarks((prev) => [
      ...prev,
      {
        id: `bm-${Date.now().toString(36)}`,
        nickname: derivedLabel,
        rawInput,
      },
    ]);
    setNewBmInput('');
  };

  const handleStageRemoveBenchmark = (id: string) => {
    const target = draftBenchmarks.find((b) => b.id === id);
    if (target?.lockedUntil && new Date(target.lockedUntil).getTime() > Date.now()) {
      onNotify(
        `对标博主「${target.nickname}」已锁定至 ${String(target.lockedUntil).slice(0, 10)}，30 天锁定期内不可删除或更换`
      );
      return;
    }
    setDraftBenchmarks((prev) => prev.filter((b) => b.id !== id));
  };

  const handleStageAddKeyword = () => {
    const kw = newKeyword.replace(/^#/, '').trim();
    if (!kw) return;
    if (draftKeywords.includes(kw)) {
      onNotify('该关键词已在待确认列表中');
      return;
    }
    if (draftKeywords.length >= 10) {
      onNotify('最多配置 10 个监控关键词');
      return;
    }
    setDraftKeywords((prev) => [...prev, kw]);
    setNewKeyword('');
  };

  const handleStageRemoveKeyword = (kw: string) => {
    setDraftKeywords((prev) => prev.filter((x) => x !== kw));
  };

  const handleRevertDraftInspirations = () => {
    setDraftBenchmarks(savedBenchmarks.map((b) => ({ ...b })));
    setDraftKeywords([...savedKeywords]);
    setNewBmInput('');
    setNewKeyword('');
  };

  const handleConfirmAndCrawlInspirations = async () => {
    if (!activeCreator) return;
    setConfirmingInspirations(true);
    try {
      const warnings: string[] = [];
      const monRes = await api.adminUpdateCreatorMonitoring(activeCreator.id, {
        benchmarkAccounts: draftBenchmarks,
        monitorKeywords: draftKeywords,
        autoSyncBenchmarks: draftBenchmarks.length > 0,
      });
      onCreatorsChange?.(monRes.creators);
      setDraftBenchmarks(
        Array.isArray(monRes.creator?.benchmarkAccounts)
          ? monRes.creator.benchmarkAccounts.map((b) => ({ ...b }))
          : []
      );
      setDraftKeywords(
        Array.isArray(monRes.creator?.monitorKeywords) ? [...monRes.creator.monitorKeywords] : []
      );
      if (Array.isArray(monRes.externalViralPool)) {
        onExternalViralPoolChange(monRes.externalViralPool);
      }
      if (Array.isArray(monRes.syncWarnings)) {
        warnings.push(...monRes.syncWarnings);
      }
      let kwAdded = 0;
      if (draftKeywords.length > 0) {
        const kwRes = await api.adminSyncTopicInspirations({
          creatorId: activeCreator.id,
          scope: 'keywords',
          noteTypeFilter: keywordTypeFilter,
          forceRefresh: true,
        });
        kwAdded = Number(kwRes.addedCount || 0);
        if (Array.isArray(kwRes.externalViralPool)) {
          onExternalViralPoolChange(kwRes.externalViralPool);
        }
        if (Array.isArray(kwRes.warnings)) {
          warnings.push(...kwRes.warnings);
        }
      }
      const warnSuffix = warnings.length > 0 ? `（提示：${warnings[0]}）` : '';
      onNotify(
        `已确认保存对标博主（${draftBenchmarks.length} 个）与关键词（${draftKeywords.length} 个），并完成抓取${
          kwAdded > 0 ? `，新增热门 ${kwAdded} 条` : ''
        }${warnSuffix}`
      );
    } catch (err: any) {
      onNotify(err?.message || '确认保存并抓取失败');
    } finally {
      setConfirmingInspirations(false);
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
      const tip = `已追加生成 ${res.created.length} 个候选选题（今日累计 ${res.quota.used} / ${res.quota.limit}，融合近 30 天笔记 ${s.ownNotesCount} 篇、评论 ${s.ownCommentsCount} 条、对标 ${s.benchmarkNotesCount} 条、关键词热门 ${s.keywordNotesCount} 条）`;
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
    if (
      !draft &&
      currentChatMessages.length === 0 &&
      !(isAdTab && (rawAdText.trim() || adBrief.productName))
    ) {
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
          ? `已润色并采纳 ${res.created.length} 张主题卡（持续 ${chatDurationDays} 天），现在可点「生成任务」`
          : `已润色并存入 ${res.created.length} 张候选主题卡（默认保存 7 天）`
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
          ? `已采纳主题并同步给 ${res.created.length} 位博主（持续 ${adoptDurationDays} 天），现可点「生成任务」`
          : `已采纳主题（持续 ${adoptDurationDays} 天），现可点击「生成任务」`
      );
    } catch (err: any) {
      onNotify(err?.message || '采纳主题失败');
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
          ? '已删除候选主题，已释放今日 1 个名额'
          : '已删除该主题'
      );
    } catch (err: any) {
      onNotify(err?.message || '删除主题失败');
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

  const openNoteModal = (note: CreatorRecentNoteItem) => {
    setViewingNote(note);
    setViewingSlideIdx(0);
  };

  const renderTopicCard = (topic: ContentTopic, opts: { isHistory?: boolean } = {}) => {
    const isCandidate = topic.status === 'candidate';
    const remDays = getRemainingDays(topic);
    const isEvidenceOpen = Boolean(expandedEvidenceIds[topic.id]);
    const isAdoptingThis = adoptingTopicId === topic.id;
    const dupWarn = topic.duplicateWarning?.isDuplicate ? topic.duplicateWarning : null;
    const whyText = String(topic.whyThisWorks || '').trim() || String(topic.summary || '').trim();
    const hasDistinctSummary =
      Boolean(topic.summary) && topic.summary.trim() !== whyText;
    const hasRef =
      (topic.sourceEvidence?.quotes && topic.sourceEvidence.quotes.length > 0) ||
      Boolean(topic.viralRef?.originTitle) ||
      (Array.isArray(topic.inspirationSources) && topic.inspirationSources.length > 0);
    const creator = creatorMap[topic.creatorId];

    return (
      <div
        key={topic.id}
        className={`ts-card p-4 space-y-2.5 border ${
          dupWarn
            ? 'border-[#F59E0B] bg-[#FFFBEB]/35'
            : topic.isAd
              ? 'border-[#FECDD3] bg-[#FFF1F2]/15'
              : 'border-[#E2E8F0] bg-white'
        }`}
      >
        {/* Yellow Flag: Duplicate Warning */}
        {dupWarn && (
          <div className="rounded-[6px] border border-[#F59E0B] bg-[#FEF3C7] px-2.5 py-1.5 text-[12px] text-[#92400E] flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
            <div className="min-w-0 leading-snug">
              <span className="font-bold mr-1.5">黄标 · 主题重复提醒</span>
              <span>{dupWarn.reason}</span>
              {dupWarn.matchedDate && (
                <span className="text-[#B45309] ml-1 font-num">（{dupWarn.matchedDate}）</span>
              )}
            </div>
          </div>
        )}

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
                ? `待采纳 · 剩 ${remDays} 天过期`
                : STATUS_CN[topic.status] || '已采纳'}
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

        {/* Core Theme + Why This Theme + Hook + Summary */}
        <div className="space-y-2">
          <div>
            <div className="text-[10.5px] font-medium text-[#64748B] mb-0.5">核心主题</div>
            <div className="text-[15px] font-bold text-[#0F172A] leading-snug">
              {topic.title}
            </div>
          </div>

          <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2">
            <div className="text-[10.5px] font-semibold text-[#475569] mb-0.5">
              为什么选这个主题
            </div>
            <p className="text-[12.5px] text-[#1E293B] leading-relaxed">
              {whyText || '贴合博主近期粉丝关注重点与账号定位。'}
            </p>
          </div>

          {topic.suggestedTitleHook && (
            <div className="text-[12px] font-medium text-[#BE123C] bg-[#FFF1F2] border border-[#FECDD3] px-2.5 py-1.5 rounded-[6px]">
              建议标题钩子：{topic.suggestedTitleHook}
            </div>
          )}

          {hasDistinctSummary && (
            <p className="text-[12px] text-[#64748B] leading-relaxed">
              一句话简介：{topic.summary}
            </p>
          )}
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
                {adoptingBusy ? '采纳中...' : '确认采纳'}
              </button>
            </div>
          </div>
        )}

        {/* Strict Action Row: Candidate -> ONLY 采纳主题 + 删除; Confirmed -> 生成任务 + 删除 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => handleDeleteTopic(topic)}
            className="px-2.5 py-1 rounded-[5px] border border-[#E2E8F0] text-[#BE123C] hover:bg-[#FFF1F2] text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
            title="删除主题"
          >
            <Trash2 className="w-3 h-3" />
            删除
          </button>

          {isCandidate ? (
            !isAdoptingThis ? (
              <button
                type="button"
                onClick={() => handleOpenAdopt(topic)}
                className="ts-btn-primary px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                采纳主题
              </button>
            ) : (
              <span className="text-[11px] text-[#64748B]">请确认上方周期后点击「确认采纳」</span>
            )
          ) : (
            <button
              type="button"
              onClick={() => onGoPlanTopic(topic)}
              className="ts-btn-accent px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
            >
              生成任务
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const modalImages = viewingNote
    ? Array.isArray(viewingNote.images) && viewingNote.images.length > 0
      ? viewingNote.images
      : viewingNote.coverUrl
        ? [viewingNote.coverUrl]
        : []
    : [];
  const activeModalImage = modalImages[viewingSlideIdx] || '';
  const activeModalImageFailed = viewingNote
    ? Boolean(failedCoverMap[`modal:${viewingNote.noteId}:${viewingSlideIdx}`])
    : false;

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 48px Pure Chinese Bar: 4 Tabs (NO fixed right sidebar) */}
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
                {c.name}{c.niche ? `（${c.niche}）` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1 bg-[#F3F5F8] p-0.5 rounded-[6px] border border-[#E2E8F0]">
          {(
            [
              { k: 'normal', label: '日常选题' },
              { k: 'ad', label: '商单选题' },
              { k: 'history', label: '历史选题' },
              { k: 'recent', label: '近 30 天笔记' },
            ] as Array<{ k: MainTab; label: string }>
          ).map((item) => (
            <button
              key={item.k}
              type="button"
              onClick={() => {
                setMainTab(item.k);
                setLastAiTip('');
              }}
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
      </header>

      <div className="p-3 lg:p-4 flex-1">
        {mainTab === 'recent' ? (
          /* Tab 4: Flat Visual Xiaohongshu Notes Grid */
          <div className="space-y-3">
            <div className="ts-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13.5px] font-bold text-[#0F172A]">
                  {activeCreator?.name || '博主'} · 近期笔记墙
                </span>
                <span className="text-[11.5px] text-[#64748B] font-num">
                  {recentNotesData
                    ? `共 ${recentNotesData.totalNotes} 篇笔记 · ${recentNotesData.notesWithCommentsCount} 篇含精选评论`
                    : '点击任意笔记卡片可查看全文、多图与精选评论'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={recentSearch}
                    onChange={(e) => setRecentSearch(e.target.value)}
                    placeholder="搜索标题或正文..."
                    className="ts-input pl-8 pr-2.5 py-1 text-[12px] w-44 bg-[#F8FAFC]"
                  />
                </div>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ['all', '全部笔记'],
                      ['30d', '近 30 天内'],
                      ['commented', '仅看带评论'],
                    ] as Array<['all' | '30d' | 'commented', string]>
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setRecentFilter(k)}
                      className={`px-2.5 py-1 rounded-[4px] border text-[11.5px] cursor-pointer ${
                        recentFilter === k
                          ? 'bg-[#0F172A] text-white border-[#0F172A] font-medium'
                          : 'bg-white text-[#475569] border-[#E2E8F0]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={loadingRecentNotes || !activeCreator}
                  onClick={() => activeCreator && void loadRecentNotes(activeCreator.id)}
                  className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingRecentNotes ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </div>
            </div>

            {loadingRecentNotes ? (
              <div className="ts-card p-12 text-center text-[13px] text-[#64748B]">
                正在加载博主近期笔记与评论...
              </div>
            ) : filteredRecentNotes.length === 0 ? (
              <div className="ts-card p-12 text-center space-y-1.5">
                <div className="text-[14px] font-semibold text-[#0F172A]">
                  当前筛选下暂无可展示的笔记
                </div>
                <p className="text-[12px] text-[#64748B]">
                  {recentNotesData?.totalNotes
                    ? '可切换「全部笔记」或清空搜索词查看全部内容。'
                    : '在「规划与矩阵」完成该博主的小红书账号抓取后，这里会平铺展示全部近期笔记与精选评论。'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
                {filteredRecentNotes.map((note) => {
                  const coverSrc = note.coverUrl || note.images?.[0] || '';
                  const coverFailed = Boolean(failedCoverMap[note.noteId]) || !coverSrc;
                  const commentCount = Array.isArray(note.topComments) ? note.topComments.length : 0;
                  return (
                    <button
                      key={note.noteId}
                      type="button"
                      onClick={() => openNoteModal(note)}
                      className="group text-left bg-white rounded-[12px] border border-[#E2E8F0] hover:border-[#94A3B8] hover:shadow-md transition-all overflow-hidden flex flex-col cursor-pointer"
                    >
                      {/* 3:4 Cover Visual */}
                      <div className="relative w-full aspect-[3/4] bg-[#F1F5F9] overflow-hidden">
                        {!coverFailed ? (
                          <img
                            src={coverSrc}
                            alt={note.title}
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            onError={() =>
                              setFailedCoverMap((prev) => ({ ...prev, [note.noteId]: true }))
                            }
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-[#FFF1F2] via-[#F8FAFC] to-[#E2E8F0] p-4 flex flex-col justify-between">
                            <span className="text-[10px] font-semibold text-[#BE123C]/80 tracking-wide">
                              图文笔记封面
                            </span>
                            <div className="text-[14px] font-bold text-[#0F172A] leading-snug line-clamp-4">
                              {note.title}
                            </div>
                            <div className="text-[11px] text-[#64748B] line-clamp-2">
                              {note.descSnippet || '点击打开查看详情与评论'}
                            </div>
                          </div>
                        )}

                        <span
                          className={`absolute top-2 left-2 px-2 py-0.5 rounded-[4px] text-[10.5px] font-semibold ${
                            note.type === 'video'
                              ? 'bg-[#E11D48] text-white'
                              : 'bg-black/60 text-white'
                          }`}
                        >
                          {note.type === 'video' ? '视频' : '图文'}
                        </span>

                        {(note.publishDateStr || note.timeDesc) && (
                          <span className="absolute top-2 right-2 px-2 py-0.5 rounded-[4px] bg-black/55 text-white text-[10.5px] font-num">
                            {note.publishDateStr ? formatShortDate(note.publishDateStr) : note.timeDesc}
                          </span>
                        )}

                        {commentCount > 0 && (
                          <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-[4px] bg-white/95 text-[#BE123C] text-[10.5px] font-semibold shadow-sm">
                            精选评论 {commentCount} 条
                          </span>
                        )}
                      </div>

                      {/* Card Footer */}
                      <div className="p-3 space-y-1.5 flex-1 flex flex-col justify-between">
                        <div className="space-y-1">
                          <div className="text-[13px] font-semibold text-[#0F172A] leading-snug line-clamp-2">
                            {note.title}
                          </div>
                          {note.descSnippet && (
                            <p className="text-[11.5px] text-[#64748B] line-clamp-1">
                              {note.descSnippet}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#64748B] font-num pt-1">
                          <span>赞 {note.likes}</span>
                          <span>藏 {note.collected}</span>
                          <span>评 {note.comments}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : mainTab === 'history' ? (
          /* Tab 3: History (Strictly Confirmed Topics Only) */
          <div className="space-y-3">
            <div className="ts-card p-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#0F172A]">
                  <History className="w-4 h-4 text-[#E11D48]" />
                  历史已采纳主题
                </span>
                <input
                  type="date"
                  aria-label="选择历史日期"
                  max={getBeijingDateStr(-1)}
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
                仅展示昨日及之前已采纳的历史主题；今天采纳的主题保留在「已采纳 / 执行中」，明天自动归入历史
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
                正在加载历史已采纳主题...
              </div>
            ) : historyItems.length === 0 ? (
              <div className="ts-card p-10 text-center space-y-1.5">
                <div className="text-[14px] font-semibold text-[#0F172A]">
                  暂无符合条件的历史已采纳主题
                </div>
                <p className="text-[12px] text-[#64748B]">
                  今天采纳的主题会留在「日常选题 / 商单选题」的「已采纳 / 执行中」，过完今天（明天起）自动归入历史选题。
                </p>
              </div>
            ) : (
              <div
                className={
                  historyItems.length === 1
                    ? 'grid grid-cols-1 gap-3'
                    : 'grid grid-cols-1 xl:grid-cols-2 gap-3'
                }
              >
                {historyItems.map((t) => renderTopicCard(t, { isHistory: true }))}
              </div>
            )}
          </div>
        ) : (
          /* Tabs 1 & 2: Full-Width Daily / Ad Topic Workspace (No fixed right sidebar) */
          <div className="space-y-3">
            {/* Block A: Inspiration Controls (Draft Edit + Explicit「确定并开始抓取」Gate) */}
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
                    对标博主 {draftBenchmarks.length} / {MAX_BENCHMARKS}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#334155] font-num">
                    关键词 {draftKeywords.length} 个（每词最多抓 10 条）
                  </span>
                  {hasPendingInspirationDraft && (
                    <span className="px-2 py-0.5 rounded bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-[11px] font-semibold">
                      待点「确定」生效
                    </span>
                  )}
                </div>
                <span className="text-[11.5px] text-[#64748B] inline-flex items-center gap-1">
                  {showInspirationConfig ? '收起设置' : '设置对标 / 关键词'}
                  {showInspirationConfig ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>

              {showInspirationConfig && (
                <div className="p-4 border-t border-[#E2E8F0] space-y-3.5 text-[12px]">
                  {/* Benchmarks <= 3 (Draft Only) */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F172A]">
                        对标博主（最多 3 个；确认后锁定 30 天，未满 3 个可继续新增）
                      </span>
                      <span className="text-[11px] text-[#64748B] font-num">
                        已缓存对标内容 {benchmarkViralItems.length} 条
                      </span>
                    </div>
                    {draftBenchmarks.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {draftBenchmarks.map((bm) => {
                          const isLocked = Boolean(
                            bm.lockedUntil && new Date(bm.lockedUntil).getTime() > Date.now()
                          );
                          return (
                            <span
                              key={bm.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A]"
                            >
                              <span className="font-medium">{bm.nickname}</span>
                              {isLocked ? (
                                <span
                                  className="text-[10.5px] px-1.5 py-0.2 rounded bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] font-num"
                                  title="确认添加的对标博主在 30 天锁定期内不可删除或更换"
                                >
                                  已锁定至 {String(bm.lockedUntil).slice(0, 10)}
                                </span>
                              ) : bm.lastSyncedAt ? (
                                <span className="text-[10.5px] text-[#065F46]">已抓取</span>
                              ) : (
                                <span className="text-[10.5px] text-[#B45309]">待确定</span>
                              )}
                              {!isLocked && (
                                <button
                                  type="button"
                                  onClick={() => handleStageRemoveBenchmark(bm.id)}
                                  className="text-[#94A3B8] hover:text-[#BE123C] cursor-pointer"
                                  title="移除对标博主"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        value={newBmInput}
                        onChange={(e) => setNewBmInput(e.target.value)}
                        disabled={draftBenchmarks.length >= MAX_BENCHMARKS}
                        placeholder="粘贴对标博主小红书主页链接或小红书 ID（抓取后自动识别昵称）"
                        className="ts-input sm:col-span-9 px-2.5 py-1.5 text-[12px] disabled:bg-[#F1F5F9]"
                      />
                      <button
                        type="button"
                        disabled={draftBenchmarks.length >= MAX_BENCHMARKS}
                        onClick={handleStageAddBenchmark}
                        className="ts-btn-secondary sm:col-span-3 px-3 py-1.5 text-[12px] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {draftBenchmarks.length >= MAX_BENCHMARKS ? '已达 3 个上限' : '加入待确定列表'}
                      </button>
                    </div>
                  </div>

                  {/* Keywords <= 10 (Draft Only) */}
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
                      </div>
                    </div>
                    {draftKeywords.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {draftKeywords.map((kw) => {
                          const isNew = !savedKeywords.includes(kw);
                          return (
                            <span
                              key={kw}
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[5px] border ${
                                isNew
                                  ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#92400E]'
                                  : 'bg-[#FFF1F2] border-[#FECDD3] text-[#BE123C]'
                              }`}
                            >
                              {kw}
                              {isNew && <span className="text-[10px]">（待确定）</span>}
                              <button
                                type="button"
                                onClick={() => handleStageRemoveKeyword(kw)}
                                className="hover:text-[#0F172A] cursor-pointer"
                                title="移除关键词"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <div className="flex gap-2">
                      <input
                        value={newKeyword}
                        onChange={(e) => setNewKeyword(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleStageAddKeyword();
                          }
                        }}
                        placeholder="输入关键词，例如：油痘肌、夏日防晒"
                        className="ts-input flex-1 px-2.5 py-1.5 text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={!newKeyword.trim()}
                        onClick={handleStageAddKeyword}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
                      >
                        加入关键词
                      </button>
                    </div>
                  </div>

                  {/* Explicit Confirm Gate Row */}
                  <div className="pt-3 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11.5px] text-[#64748B]">
                      {hasPendingInspirationDraft
                        ? '你有未确认的对标博主或关键词修改，确认无误后点击「确定并开始抓取」才会触发后台抓取。'
                        : '修改对标博主或关键词后需点击「确定并开始抓取」生效，避免输错触发无效抓取。'}
                    </span>
                    <div className="flex items-center gap-2">
                      {hasPendingInspirationDraft && (
                        <button
                          type="button"
                          disabled={confirmingInspirations}
                          onClick={handleRevertDraftInspirations}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                        >
                          取消还原
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={confirmingInspirations || !activeCreator}
                        onClick={handleConfirmAndCrawlInspirations}
                        className="ts-btn-accent px-4 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${confirmingInspirations ? 'animate-spin' : ''}`}
                        />
                        {confirmingInspirations ? '保存并抓取中...' : '确定并开始抓取'}
                      </button>
                    </div>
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
                    'AI 综合博主近期笔记与评论、对标近 30 天内容及关键词热门给出主题与推荐理由（候选默认保存 7 天，采纳后可生成任务）'}
                </p>
              </div>
              <button
                type="button"
                disabled={generatingAi || !activeCreator}
                onClick={handleGenerateAiTopics}
                className={`px-4 py-2 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer shrink-0 rounded-[6px] font-semibold transition-colors ${
                  quotaInfo.remaining === 0
                    ? 'bg-[#F1F5F9] text-[#64748B] border border-[#CBD5E1] hover:bg-[#E2E8F0]'
                    : 'ts-btn-accent disabled:opacity-45 disabled:cursor-not-allowed'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generatingAi
                  ? 'AI 追加出题中...'
                  : quotaInfo.remaining === 0
                    ? '今日已达 10 个上限'
                    : quotaInfo.used === 0
                      ? 'AI 生成选题（最多 10 个）'
                      : `AI 追加选题（还可追加 ${quotaInfo.remaining} 个）`}
              </button>
            </div>

            {/* Block C: Confirmed / Active Topics (with「生成任务」) */}
            {confirmedActiveTopics.length > 0 && (
              <div className="space-y-2">
                <div className="text-[12.5px] font-semibold text-[#0F172A] px-0.5">
                  已采纳 / 执行中（{confirmedActiveTopics.length}）
                </div>
                <div
                  className={
                    confirmedActiveTopics.length === 1
                      ? 'grid grid-cols-1 gap-3'
                      : 'grid grid-cols-1 xl:grid-cols-2 gap-3'
                  }
                >
                  {confirmedActiveTopics.map((t) => renderTopicCard(t))}
                </div>
              </div>
            )}

            {/* Candidate Topics (7-day retention, ONLY 采纳主题 + 删除) */}
            <div className="space-y-2">
              <div className="text-[12.5px] font-semibold text-[#0F172A] px-0.5">
                待采纳候选池（{candidateTopics.length} · 默认保存 7 天，采纳后才可生成任务）
              </div>
              {candidateTopics.length === 0 ? (
                <div className="ts-card p-6 text-center text-[12.5px] text-[#64748B]">
                  当前暂无待采纳{isAdTab ? '商单' : '日常'}主题，点击上方「AI 追加选题」，或在下方 AI 对话框里聊出想要的主题。
                </div>
              ) : (
                <div
                  className={
                    candidateTopics.length === 1
                      ? 'grid grid-cols-1 gap-3'
                      : 'grid grid-cols-1 xl:grid-cols-2 gap-3'
                  }
                >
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
                    上面的主题不满意？直接把想法或商单要求告诉 AI，聊完点击「AI 润色优化」整理成标准主题卡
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
        )}
      </div>

      {/* Note & Comments Detail Modal */}
      {viewingNote && (
        <div
          className="fixed inset-0 z-50 bg-black/60 p-4 flex items-center justify-center"
          onClick={() => setViewingNote(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="笔记详情与评论"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[14px] shadow-2xl max-w-5xl w-full max-h-[88vh] overflow-hidden grid grid-cols-1 md:grid-cols-12"
          >
            {/* Left: Multi-Image Gallery */}
            <div className="md:col-span-6 bg-[#0F172A] flex flex-col justify-between min-h-[280px] max-h-[45vh] md:max-h-[88vh]">
              <div className="relative flex-1 flex items-center justify-center overflow-hidden">
                {activeModalImage && !activeModalImageFailed ? (
                  <img
                    src={activeModalImage}
                    alt={viewingNote.title}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedCoverMap((prev) => ({
                        ...prev,
                        [`modal:${viewingNote.noteId}:${viewingSlideIdx}`]: true,
                      }))
                    }
                    className="max-w-full max-h-[76vh] object-contain"
                  />
                ) : (
                  <div className="p-8 text-center text-white/85 space-y-2 max-w-sm">
                    <div className="text-[12px] text-white/50">暂无可预览图片</div>
                    <div className="text-[16px] font-bold leading-snug">{viewingNote.title}</div>
                  </div>
                )}

                {modalImages.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label="上一张图片"
                      onClick={() =>
                        setViewingSlideIdx((i) => (i - 1 + modalImages.length) % modalImages.length)
                      }
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      aria-label="下一张图片"
                      onClick={() =>
                        setViewingSlideIdx((i) => (i + 1) % modalImages.length)
                      }
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                    <span className="absolute bottom-3 right-3 px-2.5 py-0.5 rounded-full bg-black/60 text-white text-[11px] font-num">
                      {viewingSlideIdx + 1} / {modalImages.length}
                    </span>
                  </>
                )}
              </div>

              {modalImages.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto px-3 py-2 bg-black/35">
                  {modalImages.map((imgUrl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setViewingSlideIdx(idx)}
                      className={`w-11 h-14 rounded overflow-hidden border-2 shrink-0 cursor-pointer ${
                        idx === viewingSlideIdx ? 'border-[#E11D48]' : 'border-transparent opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={imgUrl}
                        alt={`图 ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Right: Full Text, Tags, Metrics & Comments */}
            <div className="md:col-span-6 flex flex-col max-h-[43vh] md:max-h-[88vh] bg-white">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-bold text-[#0F172A] truncate">
                    {activeCreator?.name || '博主'}
                  </div>
                  <div className="text-[11px] text-[#64748B] font-num">
                    {viewingNote.publishDateStr || viewingNote.timeDesc || '近期'}
                    {viewingNote.ipLocation ? ` · ${viewingNote.ipLocation}` : ''}
                    {viewingNote.type === 'video' ? ' · 视频' : ' · 图文'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {viewingNote.noteUrl && (
                    <a
                      href={viewingNote.noteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-[5px] border border-[#E2E8F0] text-[11.5px] text-[#334155] hover:bg-[#F8FAFC] inline-flex items-center gap-1"
                    >
                      打开小红书原帖
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    aria-label="关闭详情弹窗"
                    onClick={() => setViewingNote(null)}
                    className="w-8 h-8 rounded-full hover:bg-[#F1F5F9] flex items-center justify-center text-[#475569] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                <div className="space-y-2.5">
                  <h2 className="text-[16px] font-bold text-[#0F172A] leading-snug">
                    {viewingNote.title}
                  </h2>
                  <p className="text-[13px] text-[#334155] leading-relaxed whitespace-pre-line break-words">
                    {viewingNote.fullDesc || viewingNote.descSnippet || '（暂无正文内容）'}
                  </p>
                  {Array.isArray(viewingNote.tags) && viewingNote.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {viewingNote.tags.map((tag) => (
                        <span
                          key={tag}
                          className="text-[11.5px] text-[#1D4ED8] bg-[#EFF6FF] px-2 py-0.5 rounded-[4px]"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-4 text-[12px] text-[#64748B] font-num pt-1">
                    <span>赞 {viewingNote.likes}</span>
                    <span>收藏 {viewingNote.collected}</span>
                    <span>评论 {viewingNote.comments}</span>
                  </div>
                </div>

                {/* Full Crawled Comments List */}
                <div className="pt-3 border-t border-[#E2E8F0] space-y-2.5">
                  <div className="text-[13px] font-bold text-[#0F172A]">
                    精选评论（{viewingNote.topComments?.length || 0} 条已抓取）
                  </div>
                  {Array.isArray(viewingNote.topComments) && viewingNote.topComments.length > 0 ? (
                    <div className="space-y-2">
                      {viewingNote.topComments.map((cmt, idx) => (
                        <div
                          key={idx}
                          className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                            <span className="font-medium text-[#334155]">
                              {cmt.authorNickname || '小红书网友'}
                            </span>
                            <span className="font-num">赞 {cmt.likes}</span>
                          </div>
                          <div className="text-[12.5px] text-[#0F172A] leading-relaxed whitespace-pre-line break-words">
                            {cmt.content}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-4 text-center text-[12px] text-[#64748B]">
                      该篇笔记暂无已抓取的精选评论。
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
