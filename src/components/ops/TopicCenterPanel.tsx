import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  ImagePlus,
  Link2,
  Loader2,
  MessageSquare,
  Package,
  Plus,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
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
  CrawlBenchmarkStatus,
  CrawlKeywordStatus,
  CreatorProfile,
  CreatorRecentNoteItem,
  CreatorRecentNotesResponse,
  ExternalViralItem,
  InspirationWallItem,
  Organization,
  ReferenceNoteSummary,
  SkuAsset,
  TopicChatMessage,
  TopicReferenceLink,
  XhsCacheCatalogAccount,
  XhsCacheCatalogResponse,
  TopicWeightPreset,
  TopicWeightsConfig,
} from '../../types';
import { api } from '../../api';
import { AiEtaTag, AiGeneratingBanner } from './AiWaitHint';
import { getBeijingDateStr } from './utils';
import { InspirationWallDrawer } from './InspirationWallDrawer';
import { BloggerPitchQueue } from './BloggerPitchQueue';
import { SkuAssetsManager } from './SkuAssetsManager';

const WEIGHT_PRESETS: Array<{ key: TopicWeightPreset; label: string; benchmark: number; keyword: number; own: number }> = [
  { key: 'benchmark_launch', label: '强对标起号', benchmark: 50, keyword: 35, own: 15 },
  { key: 'balanced_growth', label: '均衡成长', benchmark: 35, keyword: 35, own: 30 },
  { key: 'mature_deepen', label: '成熟号深耕', benchmark: 20, keyword: 20, own: 60 },
  { key: 'external_breakout', label: '纯外部破圈', benchmark: 60, keyword: 40, own: 0 },
];

const DEFAULT_WEIGHTS: TopicWeightsConfig = {
  preset: 'benchmark_launch',
  benchmark: 50,
  keyword: 35,
  own: 15,
};

function getWeightPresetLabel(w: TopicWeightsConfig): string {
  const matched = WEIGHT_PRESETS.find((p) => p.benchmark === w.benchmark && p.keyword === w.keyword && p.own === w.own);
  return matched ? matched.label : '自定义配比';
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
  skuAssets?: SkuAsset[];
  onSkuAssetsChange?: (items: SkuAsset[]) => void;
  onGoPlanTopic: (topic: ContentTopic) => void;
  onGoAccounts?: () => void;
  onOpenCreatorPreferences?: (creatorId: string) => void;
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
  skuAssets = [],
  onSkuAssetsChange,
  onGoPlanTopic,
  onOpenCreatorPreferences,
  onNotify,
}) => {
  const todayStr = getBeijingDateStr();
  const [mainTab, setMainTab] = useState<MainTab>('normal');
  const [filterOrgId, setFilterOrgId] = useState<string>(
    organizations.length === 1 ? organizations[0].id : ''
  );
  const [selectedCreatorId, setSelectedCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [showInspirationConfig, setShowInspirationConfig] = useState<boolean>(false);
  const [showWeightSliders, setShowWeightSliders] = useState<boolean>(false);
  const [weights, setWeights] = useState<TopicWeightsConfig>(DEFAULT_WEIGHTS);
  const weightsRef = useRef<TopicWeightsConfig>(DEFAULT_WEIGHTS);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const libraryReqSeqRef = useRef(0);
  const [savingWeights, setSavingWeights] = useState<boolean>(false);
  const [keywordStatuses, setKeywordStatuses] = useState<Record<string, CrawlKeywordStatus>>({});
  const [benchmarkStatuses, setBenchmarkStatuses] = useState<Record<string, CrawlBenchmarkStatus>>({});
  const [anyCrawling, setAnyCrawling] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerKind, setDrawerKind] = useState<'keyword' | 'benchmark'>('keyword');
  const [drawerQuery, setDrawerQuery] = useState<string>('');
  const [librarySegment, setLibrarySegment] = useState<'own' | 'benchmark' | 'keyword'>('own');
  const [libraryTargetQuery, setLibraryTargetQuery] = useState<string>('');
  const [libraryItems, setLibraryItems] = useState<InspirationWallItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState<boolean>(false);
  const [libraryTypeFilter, setLibraryTypeFilter] = useState<'all' | 'video' | 'normal'>('all');

  // Inspiration Draft state (zero crawl until user explicitly clicks「确定并开始抓取」!)
  const [draftBenchmarks, setDraftBenchmarks] = useState<BenchmarkAccountItem[]>([]);
  const [draftKeywords, setDraftKeywords] = useState<string[]>([]);
  const [newBmInput, setNewBmInput] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [keywordTypeFilter, setKeywordTypeFilter] = useState<'all' | 'video'>('all');
  const [confirmingInspirations, setConfirmingInspirations] = useState(false);
  const [xhsCacheCatalog, setXhsCacheCatalog] = useState<XhsCacheCatalogResponse | null>(null);
  const [loadingCacheCatalog, setLoadingCacheCatalog] = useState(false);
  const [catalogAccountFilter, setCatalogAccountFilter] = useState('');
  const [t1MissingModal, setT1MissingModal] = useState<{
    benchmarks: string[];
    keywords: string[];
  } | null>(null);

  // v4.0 Single reference note link fission state
  const [showRefFissionPanel, setShowRefFissionPanel] = useState(false);
  const [refNoteUrl, setRefNoteUrl] = useState('');
  const [refParsing, setRefParsing] = useState(false);
  const [refFissioning, setRefFissioning] = useState(false);
  const [refNeedManual, setRefNeedManual] = useState(false);
  const [refManualTitle, setRefManualTitle] = useState('');
  const [refManualBody, setRefManualBody] = useState('');
  const [refManualType, setRefManualType] = useState<'normal' | 'video'>('normal');
  const [refError, setRefError] = useState('');
  const [refFromCache, setRefFromCache] = useState(false);
  const [parsedRefNote, setParsedRefNote] = useState<
    (ReferenceNoteSummary & { fullDesc?: string }) | null
  >(null);
  const [refFissionCount, setRefFissionCount] = useState<3 | 4 | 5>(4);

  // v5.3.0 Temporary on-demand inspiration (single link or single JustOneAPI keyword search)
  const [tempInspTab, setTempInspTab] = useState<'link' | 'keyword'>('link');
  const [tempKwQuery, setTempKwQuery] = useState('');
  const [tempKwType, setTempKwType] = useState<'all' | 'video' | 'normal'>('all');
  const [tempKwSearching, setTempKwSearching] = useState(false);
  const [tempKwResults, setTempKwResults] = useState<TopicReferenceLink[]>([]);
  const [tempKwMeta, setTempKwMeta] = useState('');
  const [tempKwError, setTempKwError] = useState('');
  const [selectedTempRefs, setSelectedTempRefs] = useState<TopicReferenceLink[]>([]);
  const [attachTargetTopicId, setAttachTargetTopicId] = useState('');
  const [attachingRefs, setAttachingRefs] = useState(false);

  // Ad requirement inputs (pure Chinese)
  const [showAdForm, setShowAdForm] = useState(true);
  const [rawAdText, setRawAdText] = useState('');
  const [adBrief, setAdBrief] = useState<AdBrief>(EMPTY_AD_BRIEF);
  const [sellingPointsInput, setSellingPointsInput] = useState('');
  const [mustKeywordsInput, setMustKeywordsInput] = useState('');
  const [forbiddenWordsInput, setForbiddenWordsInput] = useState('');
  const [adQuantInput, setAdQuantInput] = useState('');
  const [adImgUrls, setAdImgUrls] = useState<string[]>([]);
  const [uploadingAdImg, setUploadingAdImg] = useState(false);
  const [showSkuModal, setShowSkuModal] = useState(false);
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

  // Stage 1: Editable Note Goal Card state on adopted topics
  const [editingGoalTopicId, setEditingGoalTopicId] = useState<string | null>(null);
  const [goalDraftFormat, setGoalDraftFormat] = useState<'image_post' | 'video_script'>('image_post');
  const [goalDraftTitle, setGoalDraftTitle] = useState('');
  const [goalDraftNoteGoal, setGoalDraftNoteGoal] = useState('');
  const [goalDraftAngle, setGoalDraftAngle] = useState('');
  const [goalDraftOutline, setGoalDraftOutline] = useState('');
  const [goalDraftCoverDir, setGoalDraftCoverDir] = useState('');
  const [savingGoalTopicId, setSavingGoalTopicId] = useState<string | null>(null);
  const [regenGoalTopicId, setRegenGoalTopicId] = useState<string | null>(null);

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
  const [borrowingNoteId, setBorrowingNoteId] = useState<string | null>(null);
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

  // Sync draft inspiration lists & weights ONLY when switching creator (never wipe unsaved edits on background poll!)
  useEffect(() => {
    setDraftBenchmarks(
      Array.isArray(activeCreator?.benchmarkAccounts)
        ? activeCreator.benchmarkAccounts.map((b) => ({ ...b }))
        : []
    );
    setDraftKeywords(
      Array.isArray(activeCreator?.monitorKeywords) ? [...activeCreator.monitorKeywords] : []
    );
    const nextInitWeights = activeCreator?.topicWeights
      ? { ...activeCreator.topicWeights }
      : { ...DEFAULT_WEIGHTS };
    setWeights(nextInitWeights);
    weightsRef.current = nextInitWeights;
    setNewBmInput('');
    setNewKeyword('');
    setRefNoteUrl('');
    setParsedRefNote(null);
    setRefNeedManual(false);
    setRefManualTitle('');
    setRefManualBody('');
    setRefError('');
    setAdQuantInput('');
    setAdImgUrls([]);
    setDrawerOpen(false);
    setLibraryTargetQuery('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCreator?.id]);

  useEffect(() => {
    setRefNoteUrl('');
    setParsedRefNote(null);
    setRefNeedManual(false);
    setRefError('');
  }, [mainTab]);

  // Poll crawl status (for live "爆款抓取中…" indicators on chips and drawer)
  const refreshCrawlStatus = async (creatorId: string) => {
    if (!creatorId) return;
    try {
      const res = await api.adminGetTopicCrawlStatus(creatorId);
      const kwMap: Record<string, CrawlKeywordStatus> = {};
      for (const s of res.keywordStatuses || []) {
        kwMap[String(s.keyword || '').replace(/^#/, '').trim().toLowerCase()] = s;
      }
      const bmMap: Record<string, CrawlBenchmarkStatus> = {};
      for (const s of res.benchmarkStatuses || []) {
        bmMap[s.id] = s;
      }
      setKeywordStatuses(kwMap);
      setBenchmarkStatuses(bmMap);
      setAnyCrawling(Boolean(res.anyFetching));
    } catch {
      // ignore silent status poll failure
    }
  };

  useEffect(() => {
    if (!activeCreator?.id) return;
    void refreshCrawlStatus(activeCreator.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCreator?.id, savedKeywords.join('|'), savedBenchmarks.map((b) => b.id).join('|')]);

  useEffect(() => {
    if (!activeCreator?.id || !anyCrawling) return;
    const timer = window.setInterval(() => {
      void refreshCrawlStatus(activeCreator.id);
    }, 2500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCreator?.id, anyCrawling]);

  const loadXhsCacheCatalog = async (refresh = false) => {
    setLoadingCacheCatalog(true);
    try {
      const res = await api.adminGetXhsCacheCatalog(refresh);
      setXhsCacheCatalog(res);
    } catch {
      // ignore catalog load failure
    } finally {
      setLoadingCacheCatalog(false);
    }
  };

  useEffect(() => {
    if (showInspirationConfig && !xhsCacheCatalog && !loadingCacheCatalog) {
      void loadXhsCacheCatalog(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showInspirationConfig]);

  useEffect(() => {
    if (!t1MissingModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setT1MissingModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [t1MissingModal]);

  const filteredCatalogAccounts = useMemo(() => {
    const list = xhsCacheCatalog?.accounts || [];
    const q = catalogAccountFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter((a) =>
      `${a.nickname} ${a.redId} ${a.xhsUserId}`.toLowerCase().includes(q)
    );
  }, [xhsCacheCatalog, catalogAccountFilter]);

  const handleToggleCatalogBenchmark = (acc: XhsCacheCatalogAccount) => {
    const isAlready = draftBenchmarks.some(
      (b) =>
        (acc.xhsUserId && b.xhsUserId === acc.xhsUserId) ||
        (acc.redId && b.rawInput === acc.redId) ||
        b.nickname === acc.nickname
    );
    if (isAlready) {
      onNotify(`「${acc.nickname}」已在待确定对标列表中`);
      return;
    }
    if (draftBenchmarks.length >= MAX_BENCHMARKS) {
      onNotify(`每个账号最多只能设置 ${MAX_BENCHMARKS} 个对标博主`);
      return;
    }
    setDraftBenchmarks((prev) => [
      ...prev,
      {
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        nickname: acc.nickname,
        rawInput: acc.redId || acc.xhsUserId,
        xhsUserId: acc.xhsUserId,
        styleNote: '',
      },
    ]);
  };

  const handleAddCatalogKeyword = (label: string) => {
    const clean = String(label || '').replace(/^#/, '').trim();
    if (!clean) return;
    const exists = draftKeywords.some(
      (k) => k.replace(/^#/, '').trim().toLowerCase() === clean.toLowerCase()
    );
    if (exists) {
      onNotify(`关键词「${clean}」已在列表中`);
      return;
    }
    if (draftKeywords.length >= 10) {
      onNotify('最多设置 10 个关键词');
      return;
    }
    setDraftKeywords((prev) => [...prev, clean]);
  };

  const loadLibraryItems = async () => {
    if (!activeCreator?.id || librarySegment === 'own') return;
    const fallbackTarget =
      librarySegment === 'benchmark'
        ? savedBenchmarks[0]?.nickname || savedBenchmarks[0]?.rawInput || ''
        : savedKeywords[0] || '';
    const effectiveQuery = libraryTargetQuery || fallbackTarget;
    if (!effectiveQuery) {
      setLibraryItems([]);
      return;
    }
    if (!libraryTargetQuery && effectiveQuery) {
      setLibraryTargetQuery(effectiveQuery);
    }
    const seq = ++libraryReqSeqRef.current;
    setLoadingLibrary(true);
    try {
      const res = await api.adminGetInspirationWall({
        creatorId: activeCreator.id,
        kind: librarySegment,
        query: effectiveQuery,
        noteType: libraryTypeFilter,
      });
      if (seq !== libraryReqSeqRef.current) return;
      setLibraryItems(Array.isArray(res.items) ? res.items : []);
    } catch {
      if (seq !== libraryReqSeqRef.current) return;
      setLibraryItems([]);
    } finally {
      if (seq === libraryReqSeqRef.current) setLoadingLibrary(false);
    }
  };

  useEffect(() => {
    if (mainTab !== 'recent' || librarySegment === 'own') return;
    void loadLibraryItems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainTab, activeCreator?.id, librarySegment, libraryTargetQuery, libraryTypeFilter]);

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
      quantitativeParams: splitList(adQuantInput),
      productImageUrls: adImgUrls,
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
      onNotify('请粘贴对标博主小红书主页链接或小红书号');
      return;
    }
    const urlMatch = rawInput.match(/user\/profile\/([a-zA-Z0-9]+)/i);
    const derivedLabel = urlMatch
      ? `小红书号:${urlMatch[1].slice(0, 12)}`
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

  const persistWeights = async (next: TopicWeightsConfig) => {
    if (!activeCreator) return;
    weightsRef.current = next;
    setWeights(next);
    setSavingWeights(true);
    try {
      const res = await api.adminUpdateCreatorTopicWeights(activeCreator.id, next);
      onCreatorsChange?.(res.creators);
    } catch (err: any) {
      onNotify(err?.message || '保存参考权重失败');
    } finally {
      setSavingWeights(false);
    }
  };

  const handleAdjustWeight = (field: 'benchmark' | 'keyword' | 'own', rawVal: number) => {
    const cur = weightsRef.current;
    const val = Math.max(0, Math.min(100, Math.round(rawVal)));
    const remaining = 100 - val;
    const others = (['benchmark', 'keyword', 'own'] as const).filter((f) => f !== field);
    const otherSum = cur[others[0]] + cur[others[1]];
    const next: TopicWeightsConfig = { ...cur, preset: 'custom', [field]: val };
    if (otherSum <= 0) {
      next[others[0]] = Math.floor(remaining / 2);
      next[others[1]] = remaining - next[others[0]];
    } else {
      const first = Math.round((cur[others[0]] / otherSum) * remaining);
      next[others[0]] = first;
      next[others[1]] = Math.max(0, remaining - first);
    }
    weightsRef.current = next;
    setWeights(next);
  };

  const focusChatInputWithText = (txt: string, append = false) => {
    setChatInput((prev) => (append && prev.trim() ? `${prev.trim()}\n${txt}` : txt));
    window.setTimeout(() => {
      chatInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      chatInputRef.current?.focus();
    }, 60);
  };

  const openInspirationDrawer = (kind: 'keyword' | 'benchmark', query: string) => {
    setDrawerKind(kind);
    setDrawerQuery(query);
    setDrawerOpen(true);
  };

  const handleBorrowFromNote = async (
    item: InspirationWallItem | CreatorRecentNoteItem,
    explicitSourceKind?: 'keyword' | 'benchmark' | 'own'
  ) => {
    if (!activeCreator || borrowingNoteId) return;
    const sourceKind =
      explicitSourceKind || (drawerOpen ? drawerKind : mainTab === 'recent' ? 'own' : 'benchmark');
    const sourceQuery =
      sourceKind === 'own'
        ? activeCreator.name
        : ('sourceQuery' in item && item.sourceQuery) || drawerQuery || '';
    const isAdTarget = mainTab === 'ad';
    setBorrowingNoteId(item.noteId || 'pending');
    try {
      const res = await api.adminBorrowNoteToTopics({
        creatorId: activeCreator.id,
        noteId: item.noteId,
        noteUrl: item.noteUrl,
        sourceKind,
        sourceQuery,
        noteSnapshot: item,
        count: 2,
        isAd: isAdTarget,
      });
      if (Array.isArray(res.contentTopics)) {
        onContentTopicsChange(res.contentTopics);
      }
      setDrawerOpen(false);
      setViewingNote(null);
      if (mainTab !== 'normal' && mainTab !== 'ad') {
        setMainTab('normal');
      }
      if (res.quotaDegradedToOne) {
        onNotify('今日选题剩余配额仅 1 条，已优先为您生成「② AI 综合最优版」');
      } else if (res.contentCompleteness === 'full' && !res.fetchedViaJustOne) {
        onNotify('已深读正文、评论与博主历史笔记（0 额度消耗），生成 2 条双轨候选：① 原篇同题版 + ② AI 综合最优版');
      } else if (res.fetchedViaJustOne) {
        onNotify('已即时补抓该篇完整正文，生成 2 条双轨候选：① 原篇同题版 + ② AI 综合最优版');
      } else {
        onNotify('该篇暂无完整正文，已基于标题与博主档案生成 2 条双轨候选（建议补充正文后重试）');
      }
    } catch (err: any) {
      onNotify(err?.message || '借题失败，请稍后重试');
    } finally {
      setBorrowingNoteId(null);
    }
  };

  const handleBringNoteToChat = (item: InspirationWallItem | CreatorRecentNoteItem) => {
    const author = 'authorNickname' in item && item.authorNickname ? `（作者：${item.authorNickname}）` : '';
    const bodyText = String(item.fullDesc || item.descSnippet || '').trim();
    const bodyDigest = bodyText ? `\n正文摘录：${bodyText.slice(0, 300)}${bodyText.length > 300 ? '…' : ''}` : '';
    const topCmts = Array.isArray(item.topComments)
      ? item.topComments
          .slice(0, 2)
          .map((c) => String(c?.content || '').trim())
          .filter(Boolean)
      : [];
    const cmtLine = topCmts.length > 0 ? `\n高赞评论：${topCmts.join(' ｜ ')}` : '';
    const prompt = `参考爆款《${item.title}》${author}，赞 ${item.likes} / 藏 ${item.collected} / 评 ${item.comments}${bodyDigest}${cmtLine}\n请结合当前博主定位和真实评论痛点，帮我再聊一条不撞稿、有反差钩子的新选题。`;
    setDrawerOpen(false);
    setViewingNote(null);
    if (mainTab !== 'normal' && mainTab !== 'ad') {
      setMainTab('normal');
    }
    focusChatInputWithText(prompt, false);
    onNotify('已将正文摘录与精选评论带入底部 AI 策划对话框');
  };

  const handleConfirmAndCrawlInspirations = async () => {
    if (!activeCreator) return;
    setConfirmingInspirations(true);
    try {
      const monRes = await api.adminUpdateCreatorMonitoring(activeCreator.id, {
        benchmarkAccounts: draftBenchmarks,
        monitorKeywords: draftKeywords,
        asyncCrawl: true,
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
      if (Array.isArray(monRes.keywordStatuses)) {
        const kwMap: Record<string, CrawlKeywordStatus> = {};
        for (const s of monRes.keywordStatuses) {
          kwMap[String(s.keyword || '').replace(/^#/, '').trim().toLowerCase()] = s;
        }
        setKeywordStatuses(kwMap);
      }
      if (Array.isArray(monRes.benchmarkStatuses)) {
        const bmMap: Record<string, CrawlBenchmarkStatus> = {};
        for (const s of monRes.benchmarkStatuses) bmMap[s.id] = s;
        setBenchmarkStatuses(bmMap);
      }
      const crawlKw = monRes.crawlingKeywords || [];
      const crawlBm = monRes.crawlingBenchmarks || [];
      const pendingKw = monRes.pendingT1Keywords || [];
      const pendingBm = monRes.pendingT1Benchmarks || [];
      setAnyCrawling(crawlKw.length > 0 || crawlBm.length > 0);
      if (pendingKw.length > 0 || pendingBm.length > 0) {
        setT1MissingModal({ benchmarks: pendingBm, keywords: pendingKw });
      } else if (crawlKw.length > 0 || crawlBm.length > 0) {
        const parts = [
          crawlKw.length > 0 ? `关键词「${crawlKw.join('、')}」前 20 爆款` : '',
          crawlBm.length > 0 ? `对标账号「${crawlBm.join('、')}」近 30 天笔记` : '',
        ].filter(Boolean);
        onNotify(`已保存，${parts.join(' 与 ')}正在后台抓取中（已缓存词直接复用，0 额度消耗）`);
      } else {
        onNotify('已保存配置，所有对标账号与关键词均已命中本地缓存，可直接点击查看');
      }
      setShowInspirationConfig(false);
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
      if (Array.isArray(res.adBrief.quantitativeParams) && res.adBrief.quantitativeParams.length > 0) {
        setAdQuantInput(res.adBrief.quantitativeParams.join('、'));
      }
      if (Array.isArray(res.adBrief.productImageUrls) && res.adBrief.productImageUrls.length > 0) {
        setAdImgUrls(res.adBrief.productImageUrls);
      }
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
        weights,
        ...(selectedTempRefs.length > 0 ? { tempReferences: selectedTempRefs } : {}),
        ...(isAdTab ? { adBrief: buildCleanAdPayload(), rawBriefText: rawAdText.trim() } : {}),
      });
      onContentTopicsChange(res.contentTopics);
      if (Array.isArray(res.externalViralPool)) {
        onExternalViralPoolChange(res.externalViralPool);
      }
      const s = res.inspirationSummary;
      const aw = res.appliedWeights;
      const weightText = aw
        ? `（按对标 ${aw.effective.benchmark}% / 关键词 ${aw.effective.keyword}% / 本人 ${aw.effective.own}% 配比）`
        : '';
      const redistText = aw?.redistributedNote ? ` ${aw.redistributedNote}` : '';
      const tempText =
        selectedTempRefs.length > 0 ? `｜已挂载 ${selectedTempRefs.length} 篇临时参考爆款` : '';
      const tip = `已追加生成 ${res.created.length} 个候选选题${weightText}${tempText}｜融合对标 ${s.benchmarkNotesCount} 条、关键词 ${s.keywordNotesCount} 条、本人笔记 ${s.ownNotesCount} 篇${redistText}`;
      setLastAiTip(tip);
      onNotify(tip);
    } catch (err: any) {
      onNotify(err?.message || '生成选题失败');
    } finally {
      setGeneratingAi(false);
    }
  };

  const toggleTempRefSelection = (item: TopicReferenceLink) => {
    const key = String(item.noteId || item.noteUrl || item.title).trim().toLowerCase();
    if (!key) return;
    setSelectedTempRefs((prev) => {
      const exists = prev.some(
        (x) => String(x.noteId || x.noteUrl || x.title).trim().toLowerCase() === key
      );
      if (exists) {
        return prev.filter(
          (x) => String(x.noteId || x.noteUrl || x.title).trim().toLowerCase() !== key
        );
      }
      if (prev.length >= 6) {
        onNotify('单次最多选择 6 篇临时参考爆款');
        return prev;
      }
      return [...prev, item];
    });
  };

  const handleTempKeywordSearch = async () => {
    const cleanKw = tempKwQuery.replace(/^#/, '').trim();
    if (!cleanKw) {
      onNotify('请输入要临时搜索的关键词');
      return;
    }
    setTempKwSearching(true);
    setTempKwError('');
    setTempKwMeta('');
    try {
      const res = await api.adminTempSearchKeywordTopics({
        creatorId: activeCreator?.id,
        keyword: cleanKw,
        noteTypeFilter: tempKwType,
        maxItems: 15,
      });
      if (res.ok && Array.isArray(res.items) && res.items.length > 0) {
        setTempKwResults(res.items);
        setTempKwMeta(
          res.fromCache
            ? `命中缓存 · 0 额外消耗（共 ${res.items.length} 篇）`
            : `单次按需抓取成功（共 ${res.items.length} 篇，未改动长期关注词）`
        );
      } else {
        setTempKwResults([]);
        setTempKwError(res.error || '暂时未搜到相关爆款笔记，请换个关键词试试');
      }
    } catch (err: any) {
      setTempKwResults([]);
      setTempKwError(err?.message || '临时搜索关键词失败');
    } finally {
      setTempKwSearching(false);
    }
  };

  const handleAttachTempRefsToTopic = async () => {
    if (selectedTempRefs.length === 0) {
      onNotify('请先选择至少 1 篇临时参考爆款');
      return;
    }
    if (!attachTargetTopicId) {
      onNotify('请先选择要挂载的目标选题');
      return;
    }
    setAttachingRefs(true);
    try {
      const res = await api.adminAttachTopicReferences(attachTargetTopicId, selectedTempRefs);
      onContentTopicsChange(res.contentTopics);
      onNotify(`已将 ${selectedTempRefs.length} 篇参考爆款挂入选题「${res.topic.title}」`);
    } catch (err: any) {
      onNotify(err?.message || '挂载参考链接失败');
    } finally {
      setAttachingRefs(false);
    }
  };

  const handleParseRefNote = async () => {
    const cleanUrl = refNoteUrl.trim();
    const cleanTitle = refManualTitle.trim();
    const cleanBody = refManualBody.trim();
    if (!cleanUrl && !cleanTitle && !cleanBody) {
      onNotify('请先粘贴小红书单篇笔记链接，或展开手动填写原笔记标题与正文');
      return;
    }
    setRefParsing(true);
    setRefError('');
    try {
      const res = await api.parseReferenceNote({
        inputUrl: cleanUrl,
        manualTitle: cleanTitle,
        manualBody: cleanBody,
        manualType: refManualType,
      });
      if (res.ok && res.note) {
        setParsedRefNote(res.note);
        setRefFromCache(Boolean(res.fromCache));
        setRefNeedManual(false);
        setRefError('');
        onNotify(
          res.fromCache
            ? `已命中全局缓存：《${res.note.title.slice(0, 14)}》（0 消耗）`
            : `已解析单篇爆款：《${res.note.title.slice(0, 14)}》并拆解 6 维风格`
        );
      } else {
        setParsedRefNote(null);
        if (res.needManualFallback) setRefNeedManual(true);
        setRefError(res.error || '暂未能自动抓取该链接，请手动粘贴原笔记标题与正文继续裂变');
      }
    } catch (err: any) {
      setParsedRefNote(null);
      setRefNeedManual(true);
      setRefError(err?.message || '解析笔记链接失败，可改用手动粘贴标题与正文');
    } finally {
      setRefParsing(false);
    }
  };

  const handleFissionFromRefNote = async () => {
    if (!activeCreator) {
      onNotify('请先选择左侧目标博主');
      return;
    }
    if (quotaInfo.remaining <= 0) {
      onNotify(`今日${isAdTab ? '商单' : '日常'}选题已达 10 个上限，请先删除不满意的候选后再试`);
      return;
    }
    const cleanUrl = refNoteUrl.trim();
    const cleanTitle = refManualTitle.trim();
    const cleanBody = refManualBody.trim();
    if (!parsedRefNote && !cleanUrl && !cleanTitle && !cleanBody) {
      onNotify('请先粘贴并解析单篇爆款笔记链接（或手动填写标题正文）');
      return;
    }
    setRefFissioning(true);
    setRefError('');
    try {
      const targetCount = Math.min(refFissionCount, quotaInfo.remaining);
      const res = await api.fissionTopicsFromReferenceNote({
        creatorId: activeCreator.id,
        inputUrl: cleanUrl,
        noteId: parsedRefNote?.noteId,
        manualTitle: cleanTitle,
        manualBody: cleanBody,
        manualType: refManualType,
        count: targetCount,
        isAd: isAdTab,
        adBrief: isAdTab ? (buildCleanAdPayload() as AdBrief) : null,
      });
      if (!res.ok) {
        if (res.needManualFallback) setRefNeedManual(true);
        setRefError(res.error || '单篇对标裂变失败，请尝试手动填写原笔记标题与正文');
        return;
      }
      if (Array.isArray(res.contentTopics)) onContentTopicsChange(res.contentTopics);
      if (res.referenceNote) {
        setParsedRefNote(res.referenceNote);
        setRefFromCache(Boolean(res.fromCache));
      }
      const createdLen = res.created?.length || 0;
      const tip = `已基于单篇爆款裂变 ${createdLen} 个候选选题（第 1 条首推原篇同题适配）`;
      setLastAiTip(tip);
      onNotify(tip);
    } catch (err: any) {
      onNotify(err?.message || '单篇爆款裂变选题失败');
    } finally {
      setRefFissioning(false);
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
          ? `已采纳选题并同步给 ${res.created.length} 位博主，已生成「本篇笔记目标卡」，核对后可点「派发任务」`
          : '已采纳选题并生成「本篇笔记目标卡」，核对后可点击「派发任务」'
      );
    } catch (err: any) {
      onNotify(err?.message || '采纳主题失败');
    } finally {
      setAdoptingBusy(false);
    }
  };

  const handleOpenEditGoalCard = (topic: ContentTopic) => {
    const gc = topic.noteGoalCard;
    setEditingGoalTopicId(topic.id);
    setGoalDraftFormat(gc?.contentFormat === 'video_script' ? 'video_script' : 'image_post');
    setGoalDraftTitle(gc?.titleDraft || topic.suggestedTitleHook || topic.title || '');
    setGoalDraftNoteGoal(gc?.noteGoal || '');
    setGoalDraftAngle(gc?.angle || topic.summary || '');
    setGoalDraftOutline(Array.isArray(gc?.outlinePoints) ? gc!.outlinePoints.join('\n') : '');
    setGoalDraftCoverDir(gc?.coverDirection || '');
  };

  const handleSaveGoalCard = async (topic: ContentTopic) => {
    if (!goalDraftTitle.trim()) {
      onNotify('请填写拟定标题');
      return;
    }
    setSavingGoalTopicId(topic.id);
    try {
      const outlinePoints = goalDraftOutline
        .split('\n')
        .map((s) => s.replace(/^[-·•\d.、\s]+/, '').trim())
        .filter(Boolean);
      const res = await api.adminUpdateTopicGoalCard(topic.id, {
        contentFormat: goalDraftFormat,
        titleDraft: goalDraftTitle.trim(),
        noteGoal: goalDraftNoteGoal.trim(),
        angle: goalDraftAngle.trim(),
        outlinePoints,
        coverDirection: goalDraftCoverDir.trim(),
      });
      onContentTopicsChange(res.contentTopics);
      setEditingGoalTopicId(null);
      onNotify('已保存本篇笔记目标卡，点击「派发任务」将按最新目标生成博主任务');
    } catch (err: any) {
      onNotify(err?.message || '保存目标卡失败');
    } finally {
      setSavingGoalTopicId(null);
    }
  };

  const handleRegenGoalCard = async (
    topic: ContentTopic,
    format?: 'image_post' | 'video_script'
  ) => {
    setRegenGoalTopicId(topic.id);
    try {
      const res = await api.adminRegenerateTopicGoalCard(
        topic.id,
        format || topic.noteGoalCard?.contentFormat || 'image_post'
      );
      onContentTopicsChange(res.contentTopics);
      onNotify('已生成本篇笔记目标卡');
    } catch (err: any) {
      onNotify(err?.message || '生成目标卡失败');
    } finally {
      setRegenGoalTopicId(null);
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
      Boolean(topic.referenceNoteSnapshot) ||
      Boolean(topic.borrowedEvidence) ||
      (Array.isArray(topic.inspirationSources) && topic.inspirationSources.length > 0);
    const creator = creatorMap[topic.creatorId];

    return (
      <div
        key={topic.id}
        className={`ts-card p-4 space-y-2.5 border ${
          dupWarn
            ? 'border-[#F59E0B] bg-[#FFFBEB]/35'
            : topic.borrowRole === 'ai_optimized'
              ? 'border-[#FDA4AF] bg-[#FFF1F2]/25'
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
            {topic.borrowRole === 'aligned' ? (
              <span className="text-[11px] px-2 py-0.5 rounded-[4px] font-semibold bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1]">
                ① 原篇同题版
              </span>
            ) : topic.borrowRole === 'ai_optimized' ? (
              <span className="text-[11px] px-2 py-0.5 rounded-[4px] font-semibold bg-[#E11D48] text-white border border-[#E11D48]">
                ② AI 综合最优版 · 推荐
              </span>
            ) : topic.isPrimaryReferenceTopic ? (
              <span className="text-[11px] px-2 py-0.5 rounded-[4px] font-semibold bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3]">
                原篇同题首推
              </span>
            ) : null}
            {topic.referenceNoteSnapshot && (
              <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F8FAFC] border border-[#CBD5E1] text-[#334155] max-w-[200px] truncate">
                参考单篇：《{topic.referenceNoteSnapshot.title || topic.referenceNoteSnapshot.noteId}》
              </span>
            )}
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

          {topic.borrowedEvidence && (
            <div className="rounded-[6px] bg-[#ECFDF5]/60 border border-[#A7F3D0] px-3 py-2 space-y-1 text-[11.5px] text-[#065F46]">
              <div className="font-semibold flex items-center gap-1.5">
                <span>借鉴依据</span>
                {topic.borrowedEvidence.contentCompleteness === 'full' ? (
                  <span className="px-1.5 py-0.2 rounded bg-[#D1FAE5] text-[#047857] text-[10px]">
                    含正文
                  </span>
                ) : topic.borrowedEvidence.contentCompleteness === 'title_only' ? (
                  <span className="px-1.5 py-0.2 rounded bg-[#FEF3C7] text-[#92400E] text-[10px]">
                    仅标题
                  </span>
                ) : null}
              </div>
              {topic.borrowedEvidence.originCorePoint && (
                <div className="text-[#1E293B]">
                  <span className="text-[#475569]">原篇核心：</span>
                  {topic.borrowedEvidence.originCorePoint}
                </div>
              )}
              {topic.borrowedEvidence.commentPainPoint && (
                <div className="text-[#1E293B]">
                  <span className="text-[#475569]">评论痛点：</span>
                  {topic.borrowedEvidence.commentPainPoint}
                </div>
              )}
              {topic.borrowedEvidence.adaptationDiff && (
                <div className="text-[#1E293B]">
                  <span className="text-[#475569]">差异改编：</span>
                  {topic.borrowedEvidence.adaptationDiff}
                </div>
              )}
              {topic.borrowedEvidence.aiUpgradeNote && (
                <div className="rounded-[5px] bg-[#FFF1F2] border border-[#FECDD3] px-2 py-1 text-[#9F1239] mt-1">
                  <span className="font-semibold">AI 升级点：</span>
                  {topic.borrowedEvidence.aiUpgradeNote}
                </div>
              )}
              {Array.isArray(topic.borrowedEvidence.ownHistoryNotesUsed) &&
                topic.borrowedEvidence.ownHistoryNotesUsed.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <span className="text-[#475569]">参考历史笔记：</span>
                    {topic.borrowedEvidence.ownHistoryNotesUsed.map((hTitle, idx) => (
                      <span
                        key={`${hTitle}-${idx}`}
                        className="px-1.5 py-0.5 rounded bg-white border border-[#A7F3D0] text-[#047857] text-[10.5px]"
                      >
                        《{hTitle}》
                      </span>
                    ))}
                  </div>
                )}
            </div>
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
                {topic.borrowedEvidence?.borrowedStructure && (
                  <div>借鉴结构：{topic.borrowedEvidence.borrowedStructure}</div>
                )}
                {topic.sourceEvidence?.quotes?.slice(0, 2).map((q, idx) => (
                  <div key={idx}>评论原话：「{q}」</div>
                ))}
                {topic.viralRef?.originTitle && (
                  <div>参考热门：{topic.viralRef.originTitle}</div>
                )}
                {topic.referenceNoteSnapshot && (
                  <div className="space-y-0.5">
                    <div>
                      参考单篇：《{topic.referenceNoteSnapshot.title || topic.referenceNoteSnapshot.noteId}》
                      {topic.referenceNoteSnapshot.authorNickname
                        ? ` · 作者：${topic.referenceNoteSnapshot.authorNickname}`
                        : ''}
                    </div>
                    {topic.referenceNoteSnapshot.styleBreakdown?.titleFormula && (
                      <div className="text-[#64748B]">
                        标题公式：{topic.referenceNoteSnapshot.styleBreakdown.titleFormula}
                      </div>
                    )}
                    {topic.referenceNoteSnapshot.styleBreakdown?.openingHook && (
                      <div className="text-[#64748B]">
                        开头钩子：{topic.referenceNoteSnapshot.styleBreakdown.openingHook}
                      </div>
                    )}
                  </div>
                )}
                {topic.adBrief?.brandName && (
                  <div className="space-y-1">
                    <div>
                      商单：{topic.adBrief.brandName} · {topic.adBrief.productName}
                      {topic.adBrief.publishDeadline
                        ? ` · 发布截止 ${topic.adBrief.publishDeadline}`
                        : ''}
                    </div>
                    {Array.isArray(topic.adBrief.quantitativeParams) && topic.adBrief.quantitativeParams.length > 0 && (
                      <div className="text-[#0369A1]">
                        定量参数：{topic.adBrief.quantitativeParams.join(' / ')}
                      </div>
                    )}
                    {Array.isArray(topic.adBrief.productImageUrls) && topic.adBrief.productImageUrls.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {topic.adBrief.productImageUrls.map((u, idx) => (
                          <img
                            key={`${u}-${idx}`}
                            src={u}
                            alt={`商单官图${idx + 1}`}
                            className="w-10 h-10 rounded border border-[#E2E8F0] object-contain bg-white"
                          />
                        ))}
                      </div>
                    )}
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

        {/* v5.3.0 Attached Temporary Reference Links */}
        {Array.isArray(topic.referenceLinks) && topic.referenceLinks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] font-medium text-[#64748B] inline-flex items-center gap-1">
              <Link2 className="w-3 h-3 text-[#E11D48]" />
              参考爆款：
            </span>
            {topic.referenceLinks.map((rl, rIdx) =>
              rl.noteUrl ? (
                <a
                  key={`${rl.noteId || rl.title}-${rIdx}`}
                  href={rl.noteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2 py-0.5 rounded-[5px] bg-[#FFF1F2]/70 border border-[#FECDD3] text-[#BE123C] hover:border-[#E11D48] text-[11px] inline-flex items-center gap-1 max-w-[260px]"
                  title={`${rl.title}${rl.sourceLabel ? `（${rl.sourceLabel}）` : ''}`}
                >
                  <span className="truncate">{rl.title}</span>
                  <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                </a>
              ) : (
                <span
                  key={`${rl.noteId || rl.title}-${rIdx}`}
                  className="px-2 py-0.5 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#334155] text-[11px] max-w-[260px] truncate"
                >
                  {rl.title}
                </span>
              )
            )}
          </div>
        )}

        {/* Stage 1: Adopted Note Goal Card (View + Inline Edit before dispatching task) */}
        {!isCandidate && !opts.isHistory && (
          <div className="rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-bold text-[#0F172A]">本篇笔记目标卡</span>
                {topic.noteGoalCard && (
                  <span className="px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-[10.5px] font-medium text-[#334155]">
                    {topic.noteGoalCard.contentFormat === 'video_script' ? '口播视频' : '图文笔记'}
                  </span>
                )}
              </div>
              {topic.noteGoalCard ? (
                <div className="flex items-center gap-2 text-[11px]">
                  {editingGoalTopicId !== topic.id && (
                    <button
                      type="button"
                      onClick={() => handleOpenEditGoalCard(topic)}
                      className="text-[#0F172A] hover:text-[#BE123C] font-medium cursor-pointer"
                    >
                      编辑目标
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={regenGoalTopicId === topic.id}
                    onClick={() => void handleRegenGoalCard(topic)}
                    className="text-[#64748B] hover:text-[#0F172A] cursor-pointer disabled:opacity-50"
                  >
                    {regenGoalTopicId === topic.id ? '生成中（约 15–35 秒）...' : '重新生成'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={regenGoalTopicId === topic.id}
                  onClick={() => void handleRegenGoalCard(topic)}
                  className="ts-btn-secondary px-2.5 py-0.5 text-[11px] cursor-pointer disabled:opacity-50"
                >
                  {regenGoalTopicId === topic.id ? '生成中（约 15–35 秒）...' : '生成目标卡'}
                </button>
              )}
            </div>

            {editingGoalTopicId === topic.id ? (
              <div className="space-y-2 text-[12px]">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setGoalDraftFormat('image_post')}
                    className={`px-2.5 py-0.5 rounded border text-[11px] cursor-pointer ${
                      goalDraftFormat === 'image_post'
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-[#475569] border-[#CBD5E1]'
                    }`}
                  >
                    图文笔记
                  </button>
                  <button
                    type="button"
                    onClick={() => setGoalDraftFormat('video_script')}
                    className={`px-2.5 py-0.5 rounded border text-[11px] cursor-pointer ${
                      goalDraftFormat === 'video_script'
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-white text-[#475569] border-[#CBD5E1]'
                    }`}
                  >
                    口播视频
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#64748B] mb-0.5">拟定标题（≤20字）</label>
                    <input
                      value={goalDraftTitle}
                      onChange={(e) => setGoalDraftTitle(e.target.value)}
                      className="ts-input w-full px-2.5 py-1 text-[12px] bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#64748B] mb-0.5">封面与画面方向</label>
                    <input
                      value={goalDraftCoverDir}
                      onChange={(e) => setGoalDraftCoverDir(e.target.value)}
                      className="ts-input w-full px-2.5 py-1 text-[12px] bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] mb-0.5">一句话目标</label>
                  <input
                    value={goalDraftNoteGoal}
                    onChange={(e) => setGoalDraftNoteGoal(e.target.value)}
                    className="ts-input w-full px-2.5 py-1 text-[12px] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] mb-0.5">切入角度</label>
                  <input
                    value={goalDraftAngle}
                    onChange={(e) => setGoalDraftAngle(e.target.value)}
                    className="ts-input w-full px-2.5 py-1 text-[12px] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#64748B] mb-0.5">核心输出要点（每行 1 条）</label>
                  <textarea
                    rows={3}
                    value={goalDraftOutline}
                    onChange={(e) => setGoalDraftOutline(e.target.value)}
                    className="ts-input w-full px-2.5 py-1 text-[12px] bg-white"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingGoalTopicId(null)}
                    className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={savingGoalTopicId === topic.id}
                    onClick={() => void handleSaveGoalCard(topic)}
                    className="ts-btn-primary px-3 py-1 text-[11.5px] cursor-pointer disabled:opacity-50"
                  >
                    {savingGoalTopicId === topic.id ? '保存中...' : '保存目标'}
                  </button>
                </div>
              </div>
            ) : topic.noteGoalCard ? (
              <div className="space-y-1.5 text-[12px] text-[#334155]">
                <p className="leading-relaxed text-[#0F172A]">{topic.noteGoalCard.noteGoal}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11.5px]">
                  <div className="rounded bg-white border border-[#E2E8F0] px-2.5 py-1.5">
                    <span className="text-[#64748B] mr-1">拟定标题：</span>
                    <span className="font-semibold text-[#0F172A]">{topic.noteGoalCard.titleDraft}</span>
                  </div>
                  <div className="rounded bg-white border border-[#E2E8F0] px-2.5 py-1.5">
                    <span className="text-[#64748B] mr-1">画面方向：</span>
                    <span>{topic.noteGoalCard.coverDirection}</span>
                  </div>
                </div>
                {topic.noteGoalCard.angle && (
                  <div className="text-[11.5px] text-[#475569]">
                    <span className="text-[#64748B] mr-1">切入角度：</span>
                    {topic.noteGoalCard.angle}
                  </div>
                )}
                {Array.isArray(topic.noteGoalCard.outlinePoints) &&
                  topic.noteGoalCard.outlinePoints.length > 0 && (
                    <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] text-[#334155]">
                      {topic.noteGoalCard.outlinePoints.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  )}
              </div>
            ) : (
              <div className="text-[11.5px] text-[#64748B]">
                尚未生成本篇笔记目标卡，可点右上角「生成目标卡」或直接点「派发任务」。
              </div>
            )}
          </div>
        )}

        {/* Strict Action Row: Candidate -> ONLY 采纳主题 + 删除; Confirmed -> 派发任务 + 删除 */}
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
              派发任务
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
    ? Boolean(failedCoverMap[`modal:${viewingNote.noteId}:${viewingSlideIdx}`]) ||
      isUnrenderableExternalCover(activeModalImage)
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
                {c.name}{c.pendingPitchCount ? `（${c.pendingPitchCount} 条提报）` : ''}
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
              { k: 'recent', label: '灵感素材库' },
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
          /* Tab 4: Unified Inspiration Library (Own 30d | Benchmarks 30d | Keywords Top 20) */
          <div className="space-y-3">
            <div className="ts-card p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1 bg-[#F3F5F8] p-0.5 rounded-[6px] border border-[#E2E8F0]">
                  {(
                    [
                      ['own', `本人近 30 天笔记（${recentNotesData?.totalNotes || 0}）`],
                      ['benchmark', `对标账号近 30 天（${savedBenchmarks.length} 个号）`],
                      ['keyword', `关键词爆款前 20（${savedKeywords.length} 个词）`],
                    ] as Array<['own' | 'benchmark' | 'keyword', string]>
                  ).map(([seg, lbl]) => (
                    <button
                      key={seg}
                      type="button"
                      onClick={() => {
                        setLibrarySegment(seg);
                        setLibraryTargetQuery(
                          seg === 'benchmark'
                            ? savedBenchmarks[0]?.nickname || savedBenchmarks[0]?.rawInput || ''
                            : seg === 'keyword'
                              ? savedKeywords[0] || ''
                              : ''
                        );
                      }}
                      className={`px-3 py-1 rounded-[4px] text-[12px] font-semibold cursor-pointer font-num transition-colors ${
                        librarySegment === seg
                          ? 'bg-[#0F172A] text-white'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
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
                  {librarySegment === 'own' ? (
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
                  ) : (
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
                          onClick={() => setLibraryTypeFilter(k)}
                          className={`px-2.5 py-1 rounded-[4px] border text-[11.5px] cursor-pointer ${
                            libraryTypeFilter === k
                              ? 'bg-[#0F172A] text-white border-[#0F172A] font-medium'
                              : 'bg-white text-[#475569] border-[#E2E8F0]'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={loadingRecentNotes || loadingLibrary || !activeCreator}
                    onClick={() => {
                      if (!activeCreator) return;
                      if (librarySegment === 'own') {
                        void loadRecentNotes(activeCreator.id);
                      } else {
                        void loadLibraryItems();
                      }
                    }}
                    className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${loadingRecentNotes || loadingLibrary ? 'animate-spin' : ''}`}
                    />
                    刷新
                  </button>
                </div>
              </div>

              {librarySegment === 'benchmark' && savedBenchmarks.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#E2E8F0]">
                  {savedBenchmarks.map((bm) => {
                    const key = bm.nickname || bm.rawInput;
                    const active = libraryTargetQuery === key || (!libraryTargetQuery && savedBenchmarks[0]?.id === bm.id);
                    const st = benchmarkStatuses[bm.id];
                    return (
                      <button
                        key={bm.id}
                        type="button"
                        onClick={() => setLibraryTargetQuery(key)}
                        className={`px-2.5 py-1 rounded-[5px] border text-[12px] cursor-pointer inline-flex items-center gap-1 ${
                          active
                            ? 'bg-[#0F172A] text-white border-[#0F172A] font-semibold'
                            : 'bg-white text-[#334155] border-[#CBD5E1]'
                        }`}
                      >
                        <span>{key}</span>
                        {st?.count ? (
                          <span className={`text-[10.5px] font-num ${active ? 'text-white/80' : 'text-[#64748B]'}`}>
                            {st.count}篇
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}

              {librarySegment === 'keyword' && savedKeywords.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#E2E8F0]">
                  {savedKeywords.map((kw) => {
                    const active = libraryTargetQuery === kw || (!libraryTargetQuery && savedKeywords[0] === kw);
                    const st = keywordStatuses[kw.replace(/^#/, '').trim().toLowerCase()];
                    return (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => setLibraryTargetQuery(kw)}
                        className={`px-2.5 py-1 rounded-[5px] border text-[12px] cursor-pointer inline-flex items-center gap-1 ${
                          active
                            ? 'bg-[#E11D48] text-white border-[#E11D48] font-semibold'
                            : 'bg-white text-[#334155] border-[#CBD5E1]'
                        }`}
                      >
                        <span>#{kw}</span>
                        {st?.status === 'fetching' ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : st?.count ? (
                          <span className={`text-[10.5px] font-num ${active ? 'text-white/85' : 'text-[#64748B]'}`}>
                            前{st.count}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {librarySegment !== 'own' ? (
              loadingLibrary ? (
                <div className="ts-card p-12 text-center text-[13px] text-[#64748B]">
                  正在加载{librarySegment === 'keyword' ? '关键词爆款前 20' : '对标账号近 30 天'}笔记...
                </div>
              ) : libraryItems.filter((it) => {
                  const kw = recentSearch.trim().toLowerCase();
                  return !kw || `${it.title} ${it.descSnippet || ''}`.toLowerCase().includes(kw);
                }).length === 0 ? (
                <div className="ts-card p-12 text-center space-y-1.5">
                  <div className="text-[14px] font-semibold text-[#0F172A]">
                    暂无可展示的{librarySegment === 'keyword' ? '关键词爆款' : '对标账号笔记'}
                  </div>
                  <p className="text-[12px] text-[#64748B]">
                    请先前往「博主管理」→ 该博主详情页的「对标与偏好」中维护长期对标账号与关注关键词。
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
                  {libraryItems
                    .filter((it) => {
                      const kw = recentSearch.trim().toLowerCase();
                      return !kw || `${it.title} ${it.descSnippet || ''}`.toLowerCase().includes(kw);
                    })
                    .map((item, idx) => {
                      const coverKey = `lib:${item.noteId}`;
                      const coverFailed =
                        Boolean(failedCoverMap[coverKey]) ||
                        !item.coverUrl ||
                        isUnrenderableExternalCover(item.coverUrl);
                      return (
                        <div
                          key={`${item.noteId}-${idx}`}
                          className="group bg-white rounded-[12px] border border-[#E2E8F0] hover:border-[#94A3B8] hover:shadow-md transition-all overflow-hidden flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => openNoteModal(item as unknown as CreatorRecentNoteItem)}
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
                                    setFailedCoverMap((prev) => ({ ...prev, [coverKey]: true }))
                                  }
                                  className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                                />
                              ) : (
                                <div className="w-full h-full bg-gradient-to-br from-[#FFF1F2] via-[#F8FAFC] to-[#E2E8F0] pt-10 px-4 pb-10 flex flex-col justify-between gap-2">
                                  <span className="text-[10px] font-semibold text-[#BE123C]/80">
                                    {item.type === 'video' ? '视频笔记' : '图文笔记'}
                                  </span>
                                  <div className="text-[14px] font-bold text-[#0F172A] leading-snug line-clamp-4">
                                    {item.title}
                                  </div>
                                  <div className="text-[11px] text-[#64748B] line-clamp-2">
                                    {item.descSnippet || '点击打开查看详情'}
                                  </div>
                                </div>
                              )}
                              <span
                                className={`absolute top-2 left-2 px-2 py-0.5 rounded-[4px] text-[10.5px] font-semibold ${
                                  item.type === 'video'
                                    ? 'bg-[#E11D48] text-white'
                                    : 'bg-black/60 text-white'
                                }`}
                              >
                                {item.type === 'video' ? '视频' : '图文'}
                              </span>
                              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-[4px] bg-black/55 text-white text-[10.5px] font-num">
                                {librarySegment === 'keyword'
                                  ? `第${item.rank || idx + 1}名`
                                  : item.publishDateStr
                                    ? formatShortDate(item.publishDateStr)
                                    : item.timeDesc || ''}
                              </span>
                            </div>
                            <div className="p-3 space-y-1.5 flex-1 flex flex-col justify-between">
                              <div className="space-y-1">
                                <div className="text-[13px] font-semibold text-[#0F172A] leading-snug line-clamp-2">
                                  {item.title}
                                </div>
                                {item.authorNickname && (
                                  <div className="text-[11px] text-[#64748B] truncate">
                                    {item.authorNickname}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-[#64748B] font-num pt-1">
                                <span>赞 {item.likes}</span>
                                <span>藏 {item.collected}</span>
                                <span>评 {item.comments}</span>
                              </div>
                              <div className="pt-0.5">
                                {item.contentCompleteness === 'full' ||
                                String(item.fullDesc || '').trim().length >= 20 ||
                                String(item.videoTranscript || '').trim().length >= 20 ? (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[10px] font-medium">
                                    含正文{Number(item.topCommentsCount ?? item.topComments?.length ?? 0) > 0 ? ` · ${Number(item.topCommentsCount ?? item.topComments?.length ?? 0)}评` : ''}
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
                          <div className="px-3 pb-2.5 pt-1 border-t border-[#F1F5F9]">
                            <button
                              type="button"
                              disabled={Boolean(borrowingNoteId)}
                              onClick={() => void handleBorrowFromNote(item, librarySegment === 'keyword' ? 'keyword' : 'benchmark')}
                              className="w-full ts-btn-secondary py-1 text-[11.5px] text-[#BE123C] border-[#FECDD3] hover:bg-[#FFF1F2] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                            >
                              {borrowingNoteId === item.noteId ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              {borrowingNoteId === item.noteId ? '正在深读出题…' : '借这篇出题'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )
            ) : loadingRecentNotes ? (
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
                  const coverFailed =
                    Boolean(failedCoverMap[note.noteId]) ||
                    !coverSrc ||
                    isUnrenderableExternalCover(coverSrc);
                  const commentCount = Array.isArray(note.topComments) ? note.topComments.length : 0;
                  return (
                    <div
                      key={note.noteId}
                      className="group bg-white rounded-[12px] border border-[#E2E8F0] hover:border-[#94A3B8] hover:shadow-md transition-all overflow-hidden flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => openNoteModal(note)}
                        className="text-left flex-1 flex flex-col cursor-pointer"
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
                            <div className="w-full h-full bg-gradient-to-br from-[#FFF1F2] via-[#F8FAFC] to-[#E2E8F0] pt-10 px-4 pb-10 flex flex-col justify-between gap-2">
                              <span className="text-[10px] font-semibold text-[#BE123C]/80 tracking-wide">
                                {note.type === 'video' ? '视频笔记封面' : '图文笔记封面'}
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
                            <span>评 {Math.max(note.comments || 0, commentCount)}</span>
                          </div>
                        </div>
                      </button>
                      <div className="px-3 pb-2.5 pt-1 border-t border-[#F1F5F9]">
                        <button
                          type="button"
                          disabled={Boolean(borrowingNoteId)}
                          onClick={() => void handleBorrowFromNote(note, 'own')}
                          className="w-full ts-btn-secondary py-1 text-[11.5px] text-[#BE123C] border-[#FECDD3] hover:bg-[#FFF1F2] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          {borrowingNoteId === note.noteId ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          {borrowingNoteId === note.noteId ? '正在深读出题…' : '借这篇出题'}
                        </button>
                      </div>
                    </div>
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
            {/* Block A (Stitch Option 1): Compact 2-Row Reference Weights + Clickable Inspiration Chips */}
            <div className="ts-card overflow-hidden">
              {/* Row 1: Reference Weights Bar */}
              <div className="px-4 py-2.5 bg-white flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0]">
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <span className="font-semibold text-[#0F172A] inline-flex items-center gap-1">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#E11D48]" />
                    出题参考权重
                  </span>
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] font-semibold font-num text-[11.5px]">
                    {getWeightPresetLabel(weights)} · 对标 {weights.benchmark}% / 关键词 {weights.keyword}% / 本人 {weights.own}%
                  </span>
                  {savingWeights && (
                    <span className="text-[11px] text-[#64748B]">保存中...</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {WEIGHT_PRESETS.map((p) => {
                    const active =
                      weights.benchmark === p.benchmark &&
                      weights.keyword === p.keyword &&
                      weights.own === p.own;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() =>
                          void persistWeights({
                            preset: p.key,
                            benchmark: p.benchmark,
                            keyword: p.keyword,
                            own: p.own,
                          })
                        }
                        className={`px-2 py-0.5 rounded-[4px] text-[11px] border cursor-pointer font-num transition-colors ${
                          active
                            ? 'bg-[#0F172A] text-white border-[#0F172A] font-semibold'
                            : 'bg-white text-[#475569] border-[#E2E8F0] hover:border-[#94A3B8]'
                        }`}
                      >
                        {p.label} {p.benchmark}/{p.keyword}/{p.own}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setShowWeightSliders((v) => !v)}
                    className="px-2 py-0.5 rounded-[4px] text-[11px] border border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    {showWeightSliders ? '收起滑块' : '微调'}
                  </button>
                </div>
              </div>

              {showWeightSliders && (
                <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-1 md:grid-cols-3 gap-4 text-[12px]">
                  {(
                    [
                      ['benchmark', '对标账号爆款', '#E11D48'],
                      ['keyword', '赛道关键词近期爆款', '#0F172A'],
                      ['own', '本人历史笔记与评论', '#475569'],
                    ] as Array<['benchmark' | 'keyword' | 'own', string, string]>
                  ).map(([field, label, color]) => (
                    <div key={field} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[#334155]">{label}</span>
                        <span className="font-bold font-num" style={{ color }}>
                          {weights[field]}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={weights[field]}
                        onChange={(e) => handleAdjustWeight(field, Number(e.target.value))}
                        onMouseUp={() => void persistWeights(weightsRef.current)}
                        onTouchEnd={() => void persistWeights(weightsRef.current)}
                        onKeyUp={() => void persistWeights(weightsRef.current)}
                        className="w-full accent-[#E11D48] cursor-pointer"
                      />
                    </div>
                  ))}
                  <div className="md:col-span-3 flex items-center justify-between text-[11px] text-[#64748B]">
                    <span>三项比例联动自动凑满 100%；若某项暂未抓到内容，生成选题时会自动按比例分配给其余有数据的来源。</span>
                    <button
                      type="button"
                      onClick={() => void persistWeights(weights)}
                      className="ts-btn-secondary px-2.5 py-0.5 text-[11px] cursor-pointer"
                    >
                      保存当前配比
                    </button>
                  </div>
                </div>
              )}

              {/* Row 2: Clickable Benchmark & Keyword Chips (Click ANY chip -> Wide Slide-Over Drawer!) */}
              <div className="px-4 py-2.5 bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <div className="flex flex-wrap items-center gap-3 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-[#64748B] inline-flex items-center gap-1">
                      <Users className="w-3 h-3" />
                      对标（{savedBenchmarks.length}/{MAX_BENCHMARKS}）
                    </span>
                    {savedBenchmarks.length === 0 ? (
                      <span className="text-[11px] text-[#94A3B8]">暂未添加</span>
                    ) : (
                      savedBenchmarks.map((bm) => {
                        const st = benchmarkStatuses[bm.id];
                        const isFetching = st?.status === 'fetching';
                        const isPendingT1 = !isFetching && st?.status === 'pending_t1';
                        const isFailed = !isFetching && !isPendingT1 && st?.status === 'failed';
                        return (
                          <button
                            key={bm.id}
                            type="button"
                            onClick={() =>
                              openInspirationDrawer('benchmark', bm.nickname || bm.rawInput)
                            }
                            className={`px-2.5 py-0.5 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                              isFailed
                                ? 'bg-[#FFF1F2] border-[#FECDD3] text-[#BE123C]'
                                : isPendingT1
                                  ? 'bg-[#F8FAFC] border-[#CBD5E1] text-[#475569] hover:border-[#0F172A]'
                                  : 'bg-white border-[#CBD5E1] hover:border-[#0F172A] text-[#0F172A]'
                            }`}
                            title={
                              isFailed
                                ? `抓取失败：${(st as any)?.error || '请点击进入抽屉重试'}`
                                : isPendingT1
                                  ? '该对标账号暂未入库，预计明天（T+1）准备好数据'
                                  : '点击滑出该对标账号近 30 天平铺笔记墙'
                            }
                          >
                            <span>{bm.nickname}</span>
                            {isFetching ? (
                              <span className="inline-flex items-center gap-0.5 text-[10.5px] text-[#D97706]">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                抓取中…
                              </span>
                            ) : isPendingT1 ? (
                              <span className="text-[10.5px] text-[#64748B]">明日就绪</span>
                            ) : isFailed ? (
                              <span className="text-[10.5px] text-[#BE123C]">失败</span>
                            ) : st?.count ? (
                              <span className="text-[10.5px] text-[#059669] font-num">
                                {st.count}篇
                              </span>
                            ) : null}
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-[#64748B] inline-flex items-center gap-1">
                      <Flame className="w-3 h-3 text-[#E11D48]" />
                      关键词（{savedKeywords.length}）
                    </span>
                    {savedKeywords.length === 0 ? (
                      <span className="text-[11px] text-[#94A3B8]">暂未添加</span>
                    ) : (
                      savedKeywords.map((kw) => {
                        const st = keywordStatuses[kw.replace(/^#/, '').trim().toLowerCase()];
                        const isFetching = st?.status === 'fetching';
                        const isPendingT1 = !isFetching && st?.status === 'pending_t1';
                        const isFailed = !isFetching && !isPendingT1 && st?.status === 'failed';
                        return (
                          <button
                            key={kw}
                            type="button"
                            onClick={() => openInspirationDrawer('keyword', kw)}
                            className={`px-2.5 py-0.5 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                              isFetching
                                ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                                : isFailed
                                  ? 'bg-[#FFF1F2] border-[#E11D48] text-[#9F1239]'
                                  : isPendingT1
                                    ? 'bg-[#F8FAFC] border-[#CBD5E1] text-[#475569] hover:border-[#0F172A]'
                                    : 'bg-white border-[#FECDD3] hover:border-[#E11D48] text-[#BE123C]'
                            }`}
                            title={
                              isFailed
                                ? `抓取失败：${st?.error || '请点击进入抽屉重试'}`
                                : isPendingT1
                                  ? '该关键词暂未入库，预计明天（T+1）准备好数据'
                                  : '点击滑出该关键词前 20 爆款平铺墙（全团队共享缓存）'
                            }
                          >
                            <span>#{kw}</span>
                            {isFetching ? (
                              <span className="inline-flex items-center gap-0.5 text-[10.5px]">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                爆款抓取中…
                              </span>
                            ) : isPendingT1 ? (
                              <span className="text-[10.5px] text-[#64748B]">明日就绪</span>
                            ) : isFailed ? (
                              <span className="text-[10.5px]">抓取失败</span>
                            ) : st?.count ? (
                              <span className="text-[10.5px] text-[#059669] font-num">
                                前{st.count}
                              </span>
                            ) : null}
                          </button>
                        );
                      })
                    )}
                  </div>

                  {hasPendingInspirationDraft && (
                    <span className="px-2 py-0.5 rounded bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-[11px] font-semibold">
                      待点「确定」生效
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="hidden xl:inline text-[11px] text-[#94A3B8]">
                    点击任意对标或关键词查看已缓存爆款
                  </span>
                  {activeCreator && onOpenCreatorPreferences && (
                    <button
                      type="button"
                      onClick={() => onOpenCreatorPreferences(activeCreator.id)}
                      className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer bg-white"
                    >
                      <span>去博主档案设置</span>
                      <ChevronRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {anyCrawling && (
                <div className="px-4 py-2 bg-[#FFFBEB] border-t border-[#FDE68A] text-[11.5px] text-[#92400E] flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D97706] shrink-0" />
                  <span>
                    当前有关键词爆款 / 对标笔记正在后台同步中，完成后胶囊数字将自动更新。
                  </span>
                </div>
              )}
            </div>
            {/* Blogger Pitch Queue (Req 4: MiniProgram「我想拍」-> Web Ops Queue) */}
            {activeCreator && (
              <BloggerPitchQueue
                creatorId={activeCreator.id}
                creatorName={activeCreator.name}
                isAdTab={isAdTab}
                onTopicsUpdated={onContentTopicsChange}
                onInjectIntoChat={(txt) => focusChatInputWithText(txt, true)}
                onNotify={onNotify}
              />
            )}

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
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        value={adQuantInput}
                        onChange={(e) => setAdQuantInput(e.target.value)}
                        placeholder="定量参数/备案号（顿号分隔，生成时强锁不丢失）"
                        className="ts-input flex-1 min-w-[200px] px-2.5 py-1.5 text-[12px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const pasted = window.prompt('粘贴品牌官图 HTTPS URL（或 /uploads/... 地址）：');
                          const clean = String(pasted || '').trim();
                          if (!clean) return;
                          if (!/^(\/uploads\/|https?:\/\/)/i.test(clean)) {
                            onNotify('仅支持 http(s):// 或 /uploads/ 开头的图片地址');
                            return;
                          }
                          setAdImgUrls((p) => (p.includes(clean) ? p : [...p, clean]).slice(0, 6));
                        }}
                        className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] cursor-pointer shrink-0"
                      >
                        粘贴官图URL
                      </button>
                      <label className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 cursor-pointer shrink-0">
                        <ImagePlus className="w-3.5 h-3.5" />
                        {uploadingAdImg ? '上传中…' : `品牌官图 (${adImgUrls.length})`}
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          onChange={async (e) => {
                            const files = Array.from(e.target.files || []);
                            e.target.value = '';
                            if (!files.length) return;
                            setUploadingAdImg(true);
                            try {
                              const urls: string[] = [];
                              for (const f of files.slice(0, 4)) {
                                const b64 = await new Promise<string>((resolve, reject) => {
                                  const reader = new FileReader();
                                  reader.onload = () => resolve(String(reader.result || ''));
                                  reader.onerror = () => reject(new Error('读取失败'));
                                  reader.readAsDataURL(f);
                                });
                                const r = await api.adminUploadImage({ base64Data: b64, filename: f.name });
                                if (r.url) urls.push(r.url);
                              }
                              setAdImgUrls((p) => [...p, ...urls].slice(0, 6));
                              onNotify(`已上传 ${urls.length} 张商单官图，渲染卡片时自动嵌入`);
                            } catch (err: any) {
                              onNotify(err?.message || '上传官图失败');
                            } finally {
                              setUploadingAdImg(false);
                            }
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowSkuModal(true)}
                        className="ts-btn-secondary px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Package className="w-3.5 h-3.5 text-[#E11D48]" />
                        SKU 官图与事实库 ({skuAssets.length})
                      </button>
                    </div>
                    {adImgUrls.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {adImgUrls.map((u, idx) => (
                          <div
                            key={`${u}-${idx}`}
                            className="relative w-11 h-11 rounded border border-[#E2E8F0] bg-white overflow-hidden"
                          >
                            <img src={u} alt={`商单官图${idx + 1}`} className="w-full h-full object-contain" />
                            <button
                              type="button"
                              onClick={() => setAdImgUrls((p) => p.filter((_, i) => i !== idx))}
                              className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#0F172A] text-white text-[10px] leading-none cursor-pointer"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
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
                <p className="text-[11.5px] text-[#64748B] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>
                    {lastAiTip ||
                      'AI 综合博主近期笔记与评论、对标近 30 天内容及关键词热门给出主题与推荐理由（候选默认保存 7 天，采纳后可生成任务）'}
                  </span>
                  <AiEtaTag text="约 25–55 秒" />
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
                      ? `AI 生成选题（按 ${weights.benchmark}/${weights.keyword}/${weights.own} 配比）`
                      : `AI 追加选题（按 ${weights.benchmark}/${weights.keyword}/${weights.own} · 剩 ${quotaInfo.remaining} 个）`}
              </button>
            </div>

            <AiGeneratingBanner
              active={generatingAi}
              title="AI 正在综合对标爆款、关键词热榜与博主记忆策划选题"
              estimateText="预计约 25–55 秒"
              estimateSec={40}
              tone="rose"
            />
            <AiGeneratingBanner
              active={Boolean(borrowingNoteId)}
              title="AI 正在深读原篇正文与评论痛点，生成精准对标 + 升级版选题"
              estimateText="预计约 25–55 秒"
              estimateSec={40}
              tone="indigo"
            />

            {/* v5.3.0 Temporary On-Demand Inspiration Card (Link or Single Keyword JustOneAPI Search) */}
            <div className="ts-card border border-[#E2E8F0] bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setShowRefFissionPanel((prev) => !prev)}
                className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-[#F8FAFC] cursor-pointer"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <Link2 className="w-4 h-4 text-[#E11D48] shrink-0" />
                  <span className="text-[13px] font-bold text-[#0F172A]">
                    本次临时找灵感（即时抓取，不改动长期配置）
                  </span>
                  <span className="text-[11px] text-[#64748B]">
                    临时贴笔记链接或临时搜 1 个关键词爆款，直接挂入选题参考（单次按需拉取，不做批量爬取）
                  </span>
                  {selectedTempRefs.length > 0 && (
                    <span className="px-2 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] text-[11px] font-semibold font-num">
                      已选 {selectedTempRefs.length} 篇
                    </span>
                  )}
                </div>
                <span className="text-[11.5px] font-medium text-[#475569] inline-flex items-center gap-1 shrink-0">
                  {showRefFissionPanel ? '收起' : '展开使用'}
                  {showRefFissionPanel ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>

              {showRefFissionPanel && (
                <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#E2E8F0] space-y-3 bg-[#F8FAFC]/60">
                  {/* Mode switcher: link vs keyword */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTempInspTab('link')}
                      className={`px-3 py-1 rounded-[5px] text-[12px] font-semibold cursor-pointer border ${
                        tempInspTab === 'link'
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white text-[#475569] border-[#CBD5E1]'
                      }`}
                    >
                      临时贴笔记链接
                    </button>
                    <button
                      type="button"
                      onClick={() => setTempInspTab('keyword')}
                      className={`px-3 py-1 rounded-[5px] text-[12px] font-semibold cursor-pointer border ${
                        tempInspTab === 'keyword'
                          ? 'bg-[#0F172A] text-white border-[#0F172A]'
                          : 'bg-white text-[#475569] border-[#CBD5E1]'
                      }`}
                    >
                      临时搜关键词爆款
                    </button>
                  </div>

                  {tempInspTab === 'link' ? (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={refNoteUrl}
                          onChange={(e) => setRefNoteUrl(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleParseRefNote();
                            }
                          }}
                          placeholder="粘贴小红书分享口令、短链（xhslink.com）或笔记链接"
                          className="ts-input flex-1 min-w-[220px] px-3 py-1.5 text-[12px] bg-white"
                        />
                        <button
                          type="button"
                          disabled={refParsing}
                          onClick={() => void handleParseRefNote()}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {refParsing ? (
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
                          onClick={() => setRefNeedManual((prev) => !prev)}
                          className="text-[11.5px] text-[#475569] hover:text-[#0F172A] cursor-pointer px-1.5 py-1"
                        >
                          {refNeedManual ? '隐藏手动粘贴' : '手动粘贴正文'}
                        </button>
                      </div>

                      {refError && (
                        <div className="rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11.5px] text-[#92400E]">
                          {refError}
                        </div>
                      )}

                      {refNeedManual && (
                        <div className="rounded-[8px] border border-[#E2E8F0] bg-white p-3 space-y-2">
                          <div className="text-[11.5px] font-semibold text-[#0F172A]">
                            手动兜底：粘贴原笔记标题与正文
                          </div>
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
                              onChange={(e) =>
                                setRefManualType(e.target.value === 'video' ? 'video' : 'normal')
                              }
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
                            placeholder="粘贴原笔记正文..."
                            className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                          />
                        </div>
                      )}

                      {parsedRefNote && (
                        <div className="rounded-[8px] border border-[#CBD5E1] bg-white p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="text-[12.5px] font-bold text-[#0F172A] truncate">
                                {parsedRefNote.title || '已解析参考笔记'}
                              </span>
                              {parsedRefNote.authorNickname && (
                                <span className="text-[11px] text-[#64748B]">
                                  @{parsedRefNote.authorNickname}
                                </span>
                              )}
                              <span
                                className={`text-[10.5px] px-1.5 py-0.5 rounded font-medium ${
                                  refFromCache
                                    ? 'bg-[#ECFDF5] text-[#065F46]'
                                    : 'bg-[#EFF6FF] text-[#1D4ED8]'
                                }`}
                              >
                                {refFromCache ? '缓存命中 · 0 消耗' : '单次按需抓取'}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                toggleTempRefSelection({
                                  noteId: parsedRefNote.noteId,
                                  title: parsedRefNote.title || '参考爆款',
                                  noteUrl: parsedRefNote.sourceUrl || refNoteUrl.trim(),
                                  authorNickname: parsedRefNote.authorNickname,
                                  sourceLabel: '临时链接',
                                  noteType: parsedRefNote.type === 'video' ? 'video' : 'normal',
                                  likes: Number(parsedRefNote.likes || 0),
                                  summary: (parsedRefNote.fullDesc || parsedRefNote.descSnippet || '').slice(0, 120),
                                })
                              }
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              加入本次参考列表
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-1.5 text-[12px] text-[#475569]">
                          <span>裂变数量：</span>
                          {([3, 4, 5] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setRefFissionCount(cnt)}
                              className={`px-2 py-0.5 rounded border text-[11.5px] font-num cursor-pointer ${
                                refFissionCount === cnt
                                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                  : 'bg-white text-[#334155] border-[#CBD5E1]'
                              }`}
                            >
                              {cnt} 个
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          disabled={refFissioning || !activeCreator || quotaInfo.remaining === 0}
                          onClick={() => void handleFissionFromRefNote()}
                          className="ts-btn-accent px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          {refFissioning ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              裂变生成中…
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3.5 h-3.5" />
                              直接裂变候选选题
                            </>
                          )}
                        </button>
                      </div>
                      <AiGeneratingBanner
                        compact
                        active={refFissioning}
                        title="AI 正在拆解原篇并裂变候选选题"
                        estimateText="预计约 25–55 秒"
                        estimateSec={40}
                        tone="rose"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            value={tempKwQuery}
                            onChange={(e) => setTempKwQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleTempKeywordSearch();
                              }
                            }}
                            placeholder="输入 1 个临时关键词，如：秋冬修护面霜、早八底妆"
                            className="ts-input w-full pl-8 pr-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                        <select
                          aria-label="笔记类型筛选"
                          value={tempKwType}
                          onChange={(e) =>
                            setTempKwType(
                              e.target.value === 'video'
                                ? 'video'
                                : e.target.value === 'normal'
                                  ? 'normal'
                                  : 'all'
                            )
                          }
                          className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
                        >
                          <option value="all">全部类型</option>
                          <option value="normal">仅图文</option>
                          <option value="video">仅视频</option>
                        </select>
                        <button
                          type="button"
                          disabled={tempKwSearching}
                          onClick={() => void handleTempKeywordSearch()}
                          className="ts-btn-primary px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {tempKwSearching ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              搜索中…
                            </>
                          ) : (
                            <>
                              <Search className="w-3.5 h-3.5" />
                              临时搜爆款
                            </>
                          )}
                        </button>
                      </div>

                      {tempKwMeta && (
                        <div className="text-[11.5px] text-[#065F46] bg-[#ECFDF5] px-2.5 py-1.5 rounded-[6px]">
                          {tempKwMeta}
                        </div>
                      )}
                      {tempKwError && (
                        <div className="text-[11.5px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] px-2.5 py-1.5 rounded-[6px]">
                          {tempKwError}
                        </div>
                      )}

                      {tempKwResults.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[260px] overflow-y-auto thin-scroll pr-1">
                          {tempKwResults.map((item, idx) => {
                            const key = String(item.noteId || item.noteUrl || item.title)
                              .trim()
                              .toLowerCase();
                            const checked = selectedTempRefs.some(
                              (x) =>
                                String(x.noteId || x.noteUrl || x.title).trim().toLowerCase() ===
                                key
                            );
                            return (
                              <button
                                key={`${key}-${idx}`}
                                type="button"
                                onClick={() => toggleTempRefSelection(item)}
                                className={`text-left rounded-[8px] border p-2.5 space-y-1 cursor-pointer transition-colors ${
                                  checked
                                    ? 'bg-[#FFF1F2]/70 border-[#E11D48]'
                                    : 'bg-white border-[#E2E8F0] hover:border-[#94A3B8]'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-1.5">
                                  <span className="text-[12px] font-semibold text-[#0F172A] line-clamp-2 leading-snug">
                                    {item.title}
                                  </span>
                                  <span
                                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 mt-0.5 ${
                                      checked
                                        ? 'bg-[#E11D48] border-[#E11D48] text-white'
                                        : 'border-[#CBD5E1] bg-white'
                                    }`}
                                  >
                                    {checked && <Check className="w-3 h-3" />}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                                  <span className="truncate">
                                    {item.authorNickname ? `@${item.authorNickname}` : item.noteType === 'video' ? '视频笔记' : '图文笔记'}
                                  </span>
                                  <span className="font-num shrink-0">赞 {item.likes || 0}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Selected Temp References Bar */}
                  {selectedTempRefs.length > 0 && (
                    <div className="rounded-[8px] border border-[#FECDD3] bg-white p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-bold text-[#0F172A]">
                          已选本次参考（{selectedTempRefs.length} 篇）
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedTempRefs([])}
                          className="text-[11px] text-[#64748B] hover:text-[#BE123C] cursor-pointer"
                        >
                          清空
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedTempRefs.map((ref, idx) => (
                          <span
                            key={`${ref.noteId || ref.title}-${idx}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] text-[11px] max-w-[240px]"
                          >
                            <span className="truncate">{ref.title}</span>
                            <button
                              type="button"
                              onClick={() => toggleTempRefSelection(ref)}
                              className="hover:text-[#0F172A] cursor-pointer shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0]">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="选择要挂载的目标选题"
                            value={attachTargetTopicId}
                            onChange={(e) => setAttachTargetTopicId(e.target.value)}
                            className="ts-input px-2.5 py-1 text-[11.5px] bg-white max-w-[240px]"
                          >
                            <option value="">挂到已有选题（先选选题）</option>
                            {[...confirmedActiveTopics, ...candidateTopics].map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.title}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={attachingRefs || !attachTargetTopicId}
                            onClick={() => void handleAttachTempRefsToTopic()}
                            className="ts-btn-secondary px-3 py-1 text-[11.5px] cursor-pointer disabled:opacity-45"
                          >
                            {attachingRefs ? '挂载中...' : '挂到该选题'}
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={generatingAi || !activeCreator || quotaInfo.remaining === 0}
                          onClick={() => void handleGenerateAiTopics()}
                          className="ts-btn-accent px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          带上已选参考 AI 生成选题
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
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
                  当前暂无待采纳{isAdTab ? '商单' : '日常'}主题，点击上方「AI 生成选题 / 追加选题」，或在下方 AI 对话框里聊出想要的主题。
                </div>
              ) : (
                (() => {
                  const pairCounts = new Map<string, number>();
                  for (const t of candidateTopics) {
                    if (t.borrowPairId) {
                      pairCounts.set(t.borrowPairId, (pairCounts.get(t.borrowPairId) || 0) + 1);
                    }
                  }
                  const emittedPairs = new Set<string>();
                  const blocks: Array<
                    | { kind: 'pair'; pairId: string; refTitle: string; items: ContentTopic[] }
                    | { kind: 'single'; item: ContentTopic }
                  > = [];
                  for (const t of candidateTopics) {
                    if (t.borrowPairId && pairCounts.get(t.borrowPairId) === 2) {
                      if (emittedPairs.has(t.borrowPairId)) continue;
                      emittedPairs.add(t.borrowPairId);
                      const items = candidateTopics
                        .filter((x) => x.borrowPairId === t.borrowPairId)
                        .sort((a, b) => (a.borrowRole === 'aligned' ? -1 : b.borrowRole === 'aligned' ? 1 : 0));
                      blocks.push({
                        kind: 'pair',
                        pairId: t.borrowPairId,
                        refTitle:
                          items[0]?.referenceNoteSnapshot?.title ||
                          items[0]?.viralRef?.originTitle ||
                          '参考笔记',
                        items,
                      });
                    } else {
                      blocks.push({ kind: 'single', item: t });
                    }
                  }
                  return (
                    <div className="space-y-3">
                      {blocks.map((blk) =>
                        blk.kind === 'pair' ? (
                          <div
                            key={blk.pairId}
                            className="rounded-[12px] border border-[#FECDD3] bg-[#FFF1F2]/30 p-3 space-y-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11.5px]">
                              <div className="font-semibold text-[#9F1239] inline-flex items-center gap-1.5 min-w-0">
                                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">
                                  双轨借题对比 · 参考《{blk.refTitle}》
                                </span>
                              </div>
                              <span className="text-[#64748B] shrink-0">
                                可二选一，也可两条全采错峰连发
                              </span>
                            </div>
                            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                              {blk.items.map((item) => renderTopicCard(item))}
                            </div>
                          </div>
                        ) : null
                      )}
                      {(() => {
                        const singles = blocks.filter(
                          (b): b is { kind: 'single'; item: ContentTopic } => b.kind === 'single'
                        );
                        if (singles.length === 0) return null;
                        return (
                          <div
                            className={
                              singles.length === 1
                                ? 'grid grid-cols-1 gap-3'
                                : 'grid grid-cols-1 xl:grid-cols-2 gap-3'
                            }
                          >
                            {singles.map((s) => renderTopicCard(s.item))}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })()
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
                  ref={chatInputRef}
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
                      适用博主：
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
              <AiGeneratingBanner
                compact
                active={polishingChat}
                title="AI 正在润色整理标准选题卡"
                estimateText="预计约 20–45 秒"
                estimateSec={30}
                tone="rose"
              />
            </div>
          </div>
        )}
      </div>

      {/* Right-Side Wide Slide-Over Inspiration Wall Drawer (Stitch Option 1) */}
      {activeCreator && (
        <InspirationWallDrawer
          open={drawerOpen}
          creatorId={activeCreator.id}
          creatorName={activeCreator.name}
          kind={drawerKind}
          query={drawerQuery}
          keywords={savedKeywords}
          benchmarks={savedBenchmarks}
          keywordStatuses={keywordStatuses}
          benchmarkStatuses={benchmarkStatuses}
          detailOpen={Boolean(viewingNote)}
          borrowingNoteId={borrowingNoteId}
          onSwitchTarget={(nextKind, nextQuery) => {
            setDrawerKind(nextKind);
            setDrawerQuery(nextQuery);
          }}
          onBorrowTopic={(item) => void handleBorrowFromNote(item)}
          onOpenDetail={(item) => openNoteModal(item as unknown as CreatorRecentNoteItem)}
          onRefreshTriggered={() => void refreshCrawlStatus(activeCreator.id)}
          onClose={() => setDrawerOpen(false)}
          onNotify={onNotify}
        />
      )}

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
                  {modalImages.map((imgUrl, idx) => {
                    const thumbKey = `thumb:${viewingNote.noteId}:${idx}`;
                    const thumbFailed =
                      Boolean(failedCoverMap[thumbKey]) || isUnrenderableExternalCover(imgUrl);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setViewingSlideIdx(idx)}
                        className={`w-11 h-14 rounded overflow-hidden border-2 shrink-0 cursor-pointer flex items-center justify-center bg-[#1E293B] ${
                          idx === viewingSlideIdx ? 'border-[#E11D48]' : 'border-transparent opacity-70 hover:opacity-100'
                        }`}
                      >
                        {!thumbFailed ? (
                          <img
                            src={imgUrl}
                            alt={`图 ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedCoverMap((prev) => ({ ...prev, [thumbKey]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-[10px] text-white/70 font-num">{idx + 1}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Full Text, Tags, Metrics & Comments */}
            <div className="md:col-span-6 flex flex-col max-h-[43vh] md:max-h-[88vh] bg-white">
              <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-bold text-[#0F172A] truncate">
                    {(viewingNote as any).authorNickname || activeCreator?.name || '博主'}
                  </div>
                  <div className="text-[11px] text-[#64748B] font-num">
                    {viewingNote.publishDateStr || viewingNote.timeDesc || '近期'}
                    {viewingNote.ipLocation ? ` · ${viewingNote.ipLocation}` : ''}
                    {viewingNote.type === 'video' ? ' · 视频' : ' · 图文'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                  <button
                    type="button"
                    disabled={Boolean(borrowingNoteId)}
                    onClick={() => void handleBorrowFromNote(viewingNote)}
                    className="ts-btn-accent px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    {borrowingNoteId === viewingNote.noteId ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    {borrowingNoteId === viewingNote.noteId ? '正在深读出题…' : '借这篇出题'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBringNoteToChat(viewingNote)}
                    className="px-2.5 py-1 rounded-[5px] border border-[#E2E8F0] text-[11.5px] text-[#334155] hover:bg-[#F8FAFC] inline-flex items-center gap-1 cursor-pointer"
                  >
                    带入 AI 对话继续聊
                  </button>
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
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-bold text-[#0F172A] leading-snug">
                      {viewingNote.title}
                    </h2>
                    {viewingNote.contentCompleteness === 'full' ||
                    String(viewingNote.fullDesc || '').trim().length >= 20 ||
                    String(viewingNote.videoTranscript || '').trim().length >= 20 ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[10.5px] font-medium">
                        含完整正文
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[10.5px] font-medium">
                        仅封面标题
                      </span>
                    )}
                  </div>
                  <p className="text-[13px] text-[#334155] leading-relaxed whitespace-pre-line break-words">
                    {viewingNote.fullDesc || viewingNote.descSnippet || '（暂无正文内容）'}
                  </p>
                  {viewingNote.videoTranscript && (
                    <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1">
                      <div className="text-[11.5px] font-semibold text-[#334155]">视频口播文案</div>
                      <p className="text-[12.5px] text-[#475569] leading-relaxed whitespace-pre-line break-words">
                        {viewingNote.videoTranscript}
                      </p>
                    </div>
                  )}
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

      {/* T+1 Missing Benchmarks / Keywords Popup */}
      {t1MissingModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 p-4 flex items-center justify-center"
          onClick={() => setT1MissingModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="待次日准备数据提醒"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[12px] shadow-2xl max-w-md w-full p-5 space-y-4 border border-[#E2E8F0]"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold text-[#0F172A]">
                已保存，以下新增项将于明天准备好数据
              </h3>
              <button
                type="button"
                aria-label="关闭弹窗"
                onClick={() => setT1MissingModal(null)}
                className="w-7 h-7 rounded-full hover:bg-[#F1F5F9] flex items-center justify-center text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12.5px] text-[#475569] leading-relaxed">
              以下新增的对标账号 / 关键词目前本地暂无数据，已为您登记，我们会在明天（T+1）把数据准备好。其余已有数据的项已生效，现在即可查看和使用。
            </p>
            <div className="space-y-2.5 text-[12px]">
              {t1MissingModal.benchmarks.length > 0 && (
                <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1.5">
                  <div className="font-semibold text-[#0F172A]">待准备的对标账号</div>
                  <div className="flex flex-wrap gap-1.5">
                    {t1MissingModal.benchmarks.map((name, i) => (
                      <span
                        key={`${name}-${i}`}
                        className="px-2 py-0.5 rounded bg-white border border-[#CBD5E1] text-[#334155]"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {t1MissingModal.keywords.length > 0 && (
                <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1.5">
                  <div className="font-semibold text-[#0F172A]">待准备的关键词</div>
                  <div className="flex flex-wrap gap-1.5">
                    {t1MissingModal.keywords.map((kw, i) => (
                      <span
                        key={`${kw}-${i}`}
                        className="px-2 py-0.5 rounded bg-white border border-[#FECDD3] text-[#BE123C]"
                      >
                        #{kw}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setT1MissingModal(null)}
                className="ts-btn-accent px-5 py-1.5 text-[12.5px] cursor-pointer"
              >
                知道了
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
