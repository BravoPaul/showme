import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowRight,
  Check,
  Compass,
  Flame,
  Megaphone,
  MessageSquareQuote,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  AdBrief,
  AdCampaign,
  ContentTopic,
  CreatorProfile,
  ExternalViralItem,
  Organization,
} from '../../types';
import { api } from '../../api';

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
  onGoPlanTopic: (topic: ContentTopic) => void;
  onGoAccounts?: () => void;
  onNotify: (msg: string) => void;
}

type SubTab = 'pool' | 'internal' | 'external' | 'ad';

const SOURCE_LABELS: Record<ContentTopic['sourceType'], string> = {
  internal_review: '① 从内向外',
  external_viral: '② 外部爆款',
  ad_task: '③ 商单 Brief',
  manual: '人工策划',
  creator_pitch: '博主自提',
};

const STATUS_LABELS: Record<ContentTopic['status'], string> = {
  candidate: '候选池',
  selected: '已采纳',
  in_progress: '规划/执行中',
  completed: '已完成',
  archived: '已归档',
};

function statusBadgeClass(status: ContentTopic['status']): string {
  if (status === 'selected') return 'bg-[#EFF6FF] text-[#1D4ED8]';
  if (status === 'in_progress') return 'bg-[#FFFBEB] text-[#92400E]';
  if (status === 'completed') return 'bg-[#ECFDF5] text-[#065F46]';
  if (status === 'archived') return 'bg-[#F1F5F9] text-[#64748B]';
  return 'bg-[#F3F5F8] text-[#334155]';
}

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

export const TopicCenterPanel: React.FC<TopicCenterPanelProps> = ({
  organizations,
  humanCreators,
  creatorMap,
  contentTopics,
  adCampaigns,
  externalViralPool,
  onContentTopicsChange,
  onAdCampaignsChange,
  onExternalViralPoolChange,
  onGoPlanTopic,
  onGoAccounts,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('pool');
  const [filterOrgId, setFilterOrgId] = useState<string>(
    organizations.length === 1 ? organizations[0].id : ''
  );
  const [selectedCreatorId, setSelectedCreatorId] = useState<string>(humanCreators[0]?.id || '');
  const [poolSourceFilter, setPoolSourceFilter] = useState<'all' | ContentTopic['sourceType']>('all');
  const [poolStatusFilter, setPoolStatusFilter] = useState<'active' | 'all' | ContentTopic['status']>('active');

  // Manual topic form
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualSummary, setManualSummary] = useState('');
  const [manualHook, setManualHook] = useState('');
  const [manualAngle, setManualAngle] = useState('人工策划');
  const [manualPriority, setManualPriority] = useState<'normal' | 'urgent'>('normal');
  const [creatingManual, setCreatingManual] = useState(false);

  // Source 1: internal review
  const [internalNotesText, setInternalNotesText] = useState('');
  const [internalCommentsText, setInternalCommentsText] = useState('');
  const [showManualInternalFallback, setShowManualInternalFallback] = useState(false);
  const [generatingInternal, setGeneratingInternal] = useState(false);
  const [lastInternalResult, setLastInternalResult] = useState<{
    warning?: string;
    usedFallback?: boolean;
    usedLocalCorpus?: boolean;
    count: number;
  } | null>(null);

  // Source 2: external viral
  const [manualViralUrl, setManualViralUrl] = useState('');
  const [manualViralTitle, setManualViralTitle] = useState('');
  const [manualViralSnippet, setManualViralSnippet] = useState('');
  const [syncingViral, setSyncingViral] = useState(false);
  const [rewritingViral, setRewritingViral] = useState(false);
  const [selectedViralIds, setSelectedViralIds] = useState<string[]>([]);

  // Source 3: ad campaign
  const [adOrgId, setAdOrgId] = useState<string>(
    organizations.find((o) => o.orgType === 'mcn')?.id || organizations[0]?.id || ''
  );
  const [rawBriefText, setRawBriefText] = useState('');
  const [adBrief, setAdBrief] = useState<AdBrief>(EMPTY_AD_BRIEF);
  const [sellingPointsInput, setSellingPointsInput] = useState('');
  const [mustKeywordsInput, setMustKeywordsInput] = useState('');
  const [forbiddenWordsInput, setForbiddenWordsInput] = useState('');
  const [adCreatorIds, setAdCreatorIds] = useState<string[]>([]);
  const [parsingBrief, setParsingBrief] = useState(false);
  const [creatingCampaign, setCreatingCampaign] = useState(false);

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

  const filteredTopics = useMemo(() => {
    return contentTopics.filter((t) => {
      if (filterOrgId && t.orgId !== filterOrgId) return false;
      if (poolSourceFilter !== 'all' && t.sourceType !== poolSourceFilter) return false;
      if (poolStatusFilter === 'active') {
        if (t.status === 'archived') return false;
      } else if (poolStatusFilter !== 'all' && t.status !== poolStatusFilter) {
        return false;
      }
      return true;
    });
  }, [contentTopics, filterOrgId, poolSourceFilter, poolStatusFilter]);

  const creatorViralItems = useMemo(() => {
    if (!activeCreator) return externalViralPool;
    return externalViralPool.filter((v) => v.creatorId === activeCreator.id);
  }, [externalViralPool, activeCreator]);

  const adOrgCreators = useMemo(
    () => humanCreators.filter((c) => (c.orgId || 'org-individual') === adOrgId),
    [humanCreators, adOrgId]
  );

  const handleCreateManualTopic = async () => {
    if (!activeCreator) {
      onNotify('请先选择目标博主');
      return;
    }
    if (!manualTitle.trim()) {
      onNotify('请填写选题标题');
      return;
    }
    setCreatingManual(true);
    try {
      const res = await api.adminCreateTopic({
        creatorId: activeCreator.id,
        title: manualTitle.trim(),
        summary: manualSummary.trim(),
        suggestedTitleHook: manualHook.trim(),
        angleType: manualAngle.trim() || '人工策划',
        priority: manualPriority,
        status: 'selected',
      });
      onContentTopicsChange(res.contentTopics);
      setManualTitle('');
      setManualSummary('');
      setManualHook('');
      setShowManualForm(false);
      onNotify('已新增选题并直接采纳，可点「去规划内容 →」进入任务中心');
    } catch (err: any) {
      onNotify(err?.message || '创建选题失败');
    } finally {
      setCreatingManual(false);
    }
  };

  const handleTopicStatus = async (topic: ContentTopic, status: ContentTopic['status']) => {
    try {
      const res = await api.adminUpdateTopic(topic.id, { status });
      onContentTopicsChange(res.contentTopics);
      onNotify(
        status === 'selected'
          ? `已采纳选题《${topic.title.slice(0, 14)}》`
          : status === 'archived'
            ? '已归档该选题'
            : '已更新选题状态'
      );
    } catch (err: any) {
      onNotify(err?.message || '更新选题状态失败');
    }
  };

  const handleDeleteTopic = async (topic: ContentTopic) => {
    try {
      const res = await api.adminDeleteTopic(topic.id);
      onContentTopicsChange(res.contentTopics);
      onNotify('已删除该选题');
    } catch (err: any) {
      onNotify(err?.message || '删除选题失败');
    }
  };

  const handleGenerateInternal = async () => {
    if (!activeCreator) return;
    setGeneratingInternal(true);
    setLastInternalResult(null);
    try {
      const res = await api.adminGenerateInternalTopics({
        creatorId: activeCreator.id,
        manualNotesText: internalNotesText.trim(),
        manualCommentsText: internalCommentsText.trim(),
        syncFromApi: !internalNotesText.trim() && !internalCommentsText.trim(),
      });
      onContentTopicsChange(res.contentTopics);
      const usedLocalCorpus = res.source === 'local_knowledge_corpus';
      setLastInternalResult({
        warning: res.warning,
        usedFallback: res.source === 'manual_paste',
        usedLocalCorpus,
        count: res.created.length,
      });
      if (res.warning && res.created.length === 0) {
        setShowManualInternalFallback(true);
      }
      onNotify(
        res.created.length > 0
          ? `已为「${activeCreator.name}」沉淀 ${res.created.length} 个复盘选题${usedLocalCorpus ? '（命中本地知识库语料，未消耗 JustOneAPI 额度）' : ''}`
          : res.warning || '未抓到可用评论，请在下方手动粘贴近期笔记/热评'
      );
    } catch (err: any) {
      setShowManualInternalFallback(true);
      onNotify(err?.message || '抓取复盘选题失败，可展开手动粘贴兜底');
    } finally {
      setGeneratingInternal(false);
    }
  };

  const handleSyncViralPool = async (forceRefresh = false) => {
    if (!activeCreator) return;
    setSyncingViral(true);
    try {
      const res = await api.adminSyncExternalViralPool({
        creatorId: activeCreator.id,
        manualNoteUrl: manualViralUrl.trim() || undefined,
        manualTitle: manualViralTitle.trim() || undefined,
        manualSnippet: manualViralSnippet.trim() || undefined,
        forceRefresh,
      });
      onExternalViralPoolChange(res.externalViralPool);
      setManualViralUrl('');
      setManualViralTitle('');
      setManualViralSnippet('');
      const localTip =
        (res.localCorpusHits || 0) > 0
          ? `（命中本地知识库语料 ${res.localCorpusHits} 次，未消耗 JustOneAPI 额度）`
          : '';
      onNotify(
        res.cacheHits > 0 && res.addedCount === 0
          ? `命中 24 小时缓存（${res.pool.length} 条），未重复消耗接口额度`
          : `已同步外部爆款池（新增 ${res.addedCount} / 共 ${res.pool.length} 条）${localTip}${res.warnings?.length ? ` · ${res.warnings[0]}` : ''}`
      );
    } catch (err: any) {
      onNotify(err?.message || '同步外部爆款池失败');
    } finally {
      setSyncingViral(false);
    }
  };

  const handleRewriteViral = async () => {
    if (!activeCreator) return;
    if (selectedViralIds.length === 0) {
      onNotify('请先勾选至少 1 条爆款素材');
      return;
    }
    setRewritingViral(true);
    try {
      const res = await api.adminGenerateExternalTopics({
        creatorId: activeCreator.id,
        viralItemIds: selectedViralIds,
      });
      onContentTopicsChange(res.contentTopics);
      onExternalViralPoolChange(res.externalViralPool);
      setSelectedViralIds([]);
      setSubTab('pool');
      onNotify(`已拆解公式并改写出 ${res.created.length} 个差异化选题，已入统一选题池`);
    } catch (err: any) {
      onNotify(err?.message || '拆解改写失败');
    } finally {
      setRewritingViral(false);
    }
  };

  const handleParseBrief = async () => {
    if (!rawBriefText.trim()) {
      onNotify('请先粘贴品牌商单 Brief 原文');
      return;
    }
    setParsingBrief(true);
    try {
      const res = await api.adminParseAdBrief(rawBriefText.trim());
      setAdBrief({ ...EMPTY_AD_BRIEF, ...res.adBrief });
      setSellingPointsInput((res.adBrief.sellingPoints || []).join('、'));
      setMustKeywordsInput((res.adBrief.mustIncludeKeywords || []).join('、'));
      setForbiddenWordsInput((res.adBrief.forbiddenWords || []).join('、'));
      onNotify('已完成 AI 智能解析，请核对下方字段与禁词清单');
    } catch (err: any) {
      onNotify(err?.message || '解析 Brief 失败');
    } finally {
      setParsingBrief(false);
    }
  };

  const handleCreateCampaign = async () => {
    if (!adOrgId) {
      onNotify('请选择商单所属机构');
      return;
    }
    if (adCreatorIds.length === 0) {
      onNotify('请至少勾选 1 位执行博主');
      return;
    }
    const splitList = (raw: string) =>
      [...new Set(raw.split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean))];
    setCreatingCampaign(true);
    try {
      const res = await api.adminCreateAdCampaign({
        orgId: adOrgId,
        creatorIds: adCreatorIds,
        rawBriefText: rawBriefText.trim(),
        adBrief: {
          ...adBrief,
          sellingPoints: splitList(sellingPointsInput),
          mustIncludeKeywords: splitList(mustKeywordsInput),
          forbiddenWords: splitList(forbiddenWordsInput),
        },
      });
      onContentTopicsChange(res.contentTopics);
      onAdCampaignsChange(res.adCampaigns);
      setAdCreatorIds([]);
      setSubTab('pool');
      setPoolSourceFilter('ad_task');
      onNotify(`已创建商单并为 ${res.topics.length} 位博主生成互不重叠的差异化选题`);
    } catch (err: any) {
      onNotify(err?.message || '创建商单选题失败');
    } finally {
      setCreatingCampaign(false);
    }
  };

  const toggleViralSelection = (id: string) => {
    setSelectedViralIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleAdCreator = (id: string) => {
    setAdCreatorIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 48px bar (Direction C) */}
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
              <option value="">全部机构 ({organizations.length})</option>
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orgName}{o.orgType === 'mcn' ? ' · MCN' : ''}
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

        <div className="flex flex-wrap items-center gap-1 bg-[#F3F5F8] p-0.5 rounded-[6px] border border-[#E2E8F0]">
          {[
            { k: 'pool', label: `统一选题池 (${contentTopics.filter((t) => t.status !== 'archived').length})` },
            { k: 'internal', label: '① 从内向外' },
            { k: 'external', label: '② 外部爆款' },
            { k: 'ad', label: `③ 任务式广告 (${adCampaigns.length})` },
          ].map((item) => (
            <button
              key={item.k}
              type="button"
              onClick={() => setSubTab(item.k as SubTab)}
              className={`px-2.5 py-1 rounded-[4px] text-[12px] font-medium cursor-pointer transition-colors ${
                subTab === item.k
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <div className="p-3 space-y-3">
        {subTab === 'pool' && (
          <div className="space-y-3">
            <div className="ts-card p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { k: 'all', label: '全部来源' },
                  { k: 'internal_review', label: '① 从内向外' },
                  { k: 'external_viral', label: '② 外部爆款' },
                  { k: 'ad_task', label: '③ 商单 Brief' },
                  { k: 'creator_pitch', label: '博主自提' },
                  { k: 'manual', label: '人工策划' },
                ].map((f) => (
                  <button
                    key={f.k}
                    type="button"
                    onClick={() => setPoolSourceFilter(f.k as typeof poolSourceFilter)}
                    className={`px-2.5 py-1 rounded-[4px] text-[11.5px] font-medium cursor-pointer border ${
                      poolSourceFilter === f.k
                        ? 'bg-[#FFF1F2] text-[#BE123C] border-[#FECACA]'
                        : 'bg-white text-[#475569] border-[#E2E8F0]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
                <select
                  aria-label="筛选选题状态"
                  value={poolStatusFilter}
                  onChange={(e) => setPoolStatusFilter(e.target.value as typeof poolStatusFilter)}
                  className="ts-input px-2 py-1 text-[11.5px] bg-[#F3F5F8] ml-1"
                >
                  <option value="active">未归档</option>
                  <option value="candidate">候选池</option>
                  <option value="selected">已采纳</option>
                  <option value="in_progress">规划/执行中</option>
                  <option value="completed">已完成</option>
                  <option value="archived">已归档</option>
                  <option value="all">全部状态</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => setShowManualForm((v) => !v)}
                className="ts-btn-primary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                手动新建选题
              </button>
            </div>

            {showManualForm && (
              <div className="ts-card p-4 space-y-3 border-[#CBD5E1]">
                <div className="text-[13.5px] font-semibold text-[#0F172A]">
                  为「{activeCreator?.name || '博主'}」手动新增选题
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <input
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="选题主题（如：早八通勤底妆 5 分钟不卡粉）"
                    className="ts-input px-3 py-2 text-[13px]"
                  />
                  <input
                    value={manualHook}
                    onChange={(e) => setManualHook(e.target.value)}
                    placeholder="建议标题钩子（<=20字，可选）"
                    className="ts-input px-3 py-2 text-[13px]"
                  />
                </div>
                <textarea
                  rows={2}
                  value={manualSummary}
                  onChange={(e) => setManualSummary(e.target.value)}
                  placeholder="一句话补充切入角度或拍摄背景..."
                  className="ts-input w-full px-3 py-2 text-[12.5px]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      value={manualAngle}
                      onChange={(e) => setManualAngle(e.target.value)}
                      placeholder="角度标签"
                      className="ts-input px-2.5 py-1 text-[12px] w-32"
                    />
                    <select
                      aria-label="优先级"
                      value={manualPriority}
                      onChange={(e) => setManualPriority(e.target.value as 'normal' | 'urgent')}
                      className="ts-input px-2 py-1 text-[12px]"
                    >
                      <option value="normal">常规优先级</option>
                      <option value="urgent">紧急/优先</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowManualForm(false)}
                      className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={creatingManual}
                      onClick={handleCreateManualTopic}
                      className="ts-btn-accent px-3 py-1.5 text-[12px] cursor-pointer"
                    >
                      {creatingManual ? '保存中...' : '保存并采纳选题'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {filteredTopics.length === 0 ? (
              <div className="ts-card p-10 text-center space-y-2">
                <div className="text-[14px] font-semibold text-[#0F172A]">当前筛选下暂无选题</div>
                <p className="text-[12.5px] text-[#64748B]">
                  可切换上方「① 从内向外」「② 外部爆款」「③ 任务式广告」一键批量挖掘，或手动新建选题。
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {filteredTopics.map((topic) => {
                  const creator = creatorMap[topic.creatorId];
                  return (
                    <div key={topic.id} className="ts-card p-4 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#334155] font-medium">
                              {SOURCE_LABELS[topic.sourceType]}
                            </span>
                            {topic.isAd && (
                              <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#E11D48] text-white font-semibold">
                                商单{topic.adBrief?.publishDeadline ? ` · DDL ${topic.adBrief.publishDeadline}` : ''}
                              </span>
                            )}
                            <span
                              className={`text-[11px] px-2 py-0.5 rounded-[4px] font-medium ${statusBadgeClass(topic.status)}`}
                            >
                              {STATUS_LABELS[topic.status]}
                            </span>
                            {topic.angleType && (
                              <span className="text-[11px] text-[#64748B]">{topic.angleType}</span>
                            )}
                          </div>
                          <h3 className="text-[14.5px] font-semibold text-[#0F172A] leading-snug">
                            {topic.title}
                          </h3>
                        </div>
                        <span className="text-[11.5px] px-2 py-0.5 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A] font-medium shrink-0">
                          {creator?.name || topic.creatorId}
                        </span>
                      </div>

                      {topic.suggestedTitleHook && (
                        <div className="text-[12px] text-[#BE123C] bg-[#FFF1F2] px-2.5 py-1 rounded-[4px]">
                          建议标题钩子：{topic.suggestedTitleHook}
                        </div>
                      )}

                      {topic.summary && (
                        <p className="text-[12.5px] text-[#475569] leading-relaxed">{topic.summary}</p>
                      )}

                      {topic.sourceEvidence?.quotes && topic.sourceEvidence.quotes.length > 0 && (
                        <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-2.5 space-y-1">
                          <div className="text-[11px] font-semibold text-[#64748B]">
                            真实评论依据（{topic.sourceEvidence.originNoteTitle}）
                          </div>
                          {topic.sourceEvidence.quotes.slice(0, 2).map((q, i) => (
                            <div key={i} className="text-[11.5px] text-[#334155]">
                              「{q}」
                            </div>
                          ))}
                        </div>
                      )}

                      {topic.viralRef && (
                        <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-2.5 space-y-1 text-[11.5px] text-[#334155]">
                          <div className="font-semibold text-[#64748B]">
                            对标结构公式：{topic.viralRef.originTitle}
                          </div>
                          <div>情绪钩子：{topic.viralRef.viralFormula?.emotionHook || '-'}</div>
                          {topic.viralRef.differentiationNote && (
                            <div className="text-[#065F46]">
                              差异化改编：{topic.viralRef.differentiationNote}
                            </div>
                          )}
                        </div>
                      )}

                      {topic.adBrief && (
                        <div className="rounded-[6px] bg-[#FFF1F2]/50 border border-[#FECACA] p-2.5 text-[11.5px] text-[#334155] flex flex-wrap gap-x-3 gap-y-1">
                          <span>品牌：{topic.adBrief.brandName || '-'}</span>
                          <span>产品：{topic.adBrief.productName || '-'}</span>
                          {topic.adBrief.mustIncludeKeywords?.length > 0 && (
                            <span>必带词：{topic.adBrief.mustIncludeKeywords.join('、')}</span>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {topic.status === 'candidate' && (
                            <button
                              type="button"
                              onClick={() => handleTopicStatus(topic, 'selected')}
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] text-[#1D4ED8] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              采纳
                            </button>
                          )}
                          {topic.status !== 'archived' && (
                            <button
                              type="button"
                              onClick={() => handleTopicStatus(topic, 'archived')}
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] text-[#64748B] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Archive className="w-3 h-3" />
                              归档
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteTopic(topic)}
                            className="ts-btn-secondary px-2 py-1 text-[11.5px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                            title="删除选题"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>

                        {topic.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={() => onGoPlanTopic(topic)}
                            className="ts-btn-accent px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            去规划内容
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {subTab === 'internal' && (
          <div className="ts-card p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                  <MessageSquareQuote className="w-4 h-4 text-[#E11D48]" />
                  ① 从内向外：高赞笔记 + 评论区真实痛点挖掘
                </h2>
                <p className="text-[12px] text-[#64748B] mt-1">
                  只基于「{activeCreator?.name || '当前博主'}」真实笔记与评论原话提取选题（默认最多抓 3 篇高互动笔记节省配额）；无小红书号或接口不可用时请用手动粘贴兜底。
                </p>
              </div>
              <button
                type="button"
                disabled={generatingInternal || !activeCreator}
                onClick={handleGenerateInternal}
                className="ts-btn-accent px-4 py-2 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {generatingInternal ? '抓取挖掘中...' : '一键抓取并生成复盘选题'}
              </button>
            </div>

            {lastInternalResult && (
              <div
                className={`rounded-[6px] px-3 py-2 text-[12px] border ${
                  lastInternalResult.count > 0
                    ? 'bg-[#ECFDF5] border-[#BBF7D0] text-[#065F46]'
                    : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                }`}
              >
                {lastInternalResult.count > 0
                  ? `已沉淀 ${lastInternalResult.count} 个候选选题至「统一选题池」${
                      lastInternalResult.usedLocalCorpus
                        ? '（命中本地知识库语料，未消耗 JustOneAPI 额度）'
                        : lastInternalResult.usedFallback
                          ? '（使用手动粘贴语料）'
                          : ''
                    }。`
                  : lastInternalResult.warning || '未抓到可用评论，请展开下方手动粘贴兜底。'}
              </div>
            )}

            <div className="border border-[#E2E8F0] rounded-[8px] bg-[#F8FAFC] p-3.5 space-y-2.5">
              <button
                type="button"
                onClick={() => setShowManualInternalFallback((v) => !v)}
                className="text-[12.5px] font-semibold text-[#0F172A] cursor-pointer"
              >
                {showManualInternalFallback ? '收起' : '展开'} · 手动粘贴近期笔记 / 高赞评论兜底
              </button>
              {showManualInternalFallback && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11.5px] text-[#475569] mb-1">
                      近期高赞笔记标题/摘要（每行 1 条）
                    </label>
                    <textarea
                      rows={4}
                      value={internalNotesText}
                      onChange={(e) => setInternalNotesText(e.target.value)}
                      placeholder="粘贴 1–5 条近期数据不错的笔记标题或核心内容..."
                      className="ts-input w-full px-3 py-2 text-[12px] bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] text-[#475569] mb-1">
                      评论区高频提问/吐槽原话（每行 1 条）
                    </label>
                    <textarea
                      rows={4}
                      value={internalCommentsText}
                      onChange={(e) => setInternalCommentsText(e.target.value)}
                      placeholder="例如：混油皮夏天用会不会闷？&#10;链接在哪里买比较靠谱？"
                      className="ts-input w-full px-3 py-2 text-[12px] bg-white"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {subTab === 'external' && (
          <div className="space-y-3">
            <div className="ts-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                    <Flame className="w-4 h-4 text-[#E11D48]" />
                    ② 外部爆款监控：拆公式 + 反洗稿差异化改写
                  </h2>
                  <div className="text-[12px] text-[#64748B] mt-1 flex flex-wrap items-center gap-2">
                    <span>
                      监控词：
                      {(activeCreator?.monitorKeywords || []).length > 0
                        ? activeCreator?.monitorKeywords?.join('、')
                        : '未配置'}
                    </span>
                    <span>
                      · 对标博主：
                      {(activeCreator?.benchmarkAccounts || []).length > 0
                        ? activeCreator?.benchmarkAccounts?.map((b) => b.nickname).join('、')
                        : '未配置'}
                    </span>
                    {onGoAccounts && (
                      <button
                        type="button"
                        onClick={onGoAccounts}
                        className="text-[#E11D48] font-medium cursor-pointer underline"
                      >
                        去账号管理配置
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={syncingViral || !activeCreator}
                    onClick={() => handleSyncViralPool(false)}
                    className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingViral ? 'animate-spin' : ''}`} />
                    同步爆款池（24h 缓存）
                  </button>
                  <button
                    type="button"
                    disabled={rewritingViral || selectedViralIds.length === 0}
                    onClick={handleRewriteViral}
                    className="ts-btn-accent px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {rewritingViral
                      ? '拆解改写中...'
                      : `AI 拆解公式并改写为选题 (${selectedViralIds.length})`}
                  </button>
                </div>
              </div>

              <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                <input
                  value={manualViralUrl}
                  onChange={(e) => setManualViralUrl(e.target.value)}
                  placeholder="手动导入爆款链接（可选）"
                  className="ts-input md:col-span-4 px-2.5 py-1.5 text-[12px] bg-white"
                />
                <input
                  value={manualViralTitle}
                  onChange={(e) => setManualViralTitle(e.target.value)}
                  placeholder="爆款标题"
                  className="ts-input md:col-span-3 px-2.5 py-1.5 text-[12px] bg-white"
                />
                <input
                  value={manualViralSnippet}
                  onChange={(e) => setManualViralSnippet(e.target.value)}
                  placeholder="摘要/核心卖点（可选）"
                  className="ts-input md:col-span-3 px-2.5 py-1.5 text-[12px] bg-white"
                />
                <button
                  type="button"
                  disabled={syncingViral || (!manualViralUrl.trim() && !manualViralTitle.trim())}
                  onClick={() => handleSyncViralPool(false)}
                  className="ts-btn-primary md:col-span-2 px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
                >
                  加入爆款池
                </button>
              </div>
            </div>

            {creatorViralItems.length === 0 ? (
              <div className="ts-card p-8 text-center text-[12.5px] text-[#64748B]">
                暂无外部爆款素材，可点击「同步爆款池」或手动粘贴爆款标题/链接导入。
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {creatorViralItems.map((item) => {
                  const checked = selectedViralIds.includes(item.id);
                  return (
                    <div
                      key={item.id}
                      onClick={() => toggleViralSelection(item.id)}
                      className={`ts-card p-3.5 flex gap-3 cursor-pointer transition-colors ${
                        checked ? 'ring-2 ring-[#E11D48] bg-[#FFF1F2]/20' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleViralSelection(item.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="mt-1 shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] text-[#475569]">
                            {item.sourceKind === 'manual_url'
                              ? '手动导入'
                              : item.sourceKind === 'benchmark_account'
                                ? `对标：${item.authorNickname || item.sourceQuery}`
                                : `词：${item.sourceQuery}`}
                          </span>
                          {item.metrics?.likes ? (
                            <span className="font-num text-[11px] text-[#64748B]">
                              赞 {item.metrics.likes}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[13.5px] font-semibold text-[#0F172A] leading-snug">
                          {item.title}
                        </div>
                        {item.descSnippet && (
                          <div className="text-[12px] text-[#475569] line-clamp-2">
                            {item.descSnippet}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {subTab === 'ad' && (
          <div className="ts-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                  <Megaphone className="w-4 h-4 text-[#E11D48]" />
                  ③ 任务式广告 Brief：智能解析 + 一单多博主差异化派题
                </h2>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  粘贴品牌方发来的杂乱 Brief，AI 抽取出卖点/必带词/禁词/DDL；勾选多位博主时自动错位切入角度，绝不撞稿。
                </p>
              </div>
              {organizations.length > 1 ? (
                <select
                  aria-label="商单所属机构"
                  value={adOrgId}
                  onChange={(e) => {
                    setAdOrgId(e.target.value);
                    setAdCreatorIds([]);
                  }}
                  className="ts-input px-2.5 py-1.5 text-[12px] bg-[#F3F5F8]"
                >
                  {organizations.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orgName}
                    </option>
                  ))}
                </select>
              ) : organizations[0] ? (
                <span className="px-2.5 py-1.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[12px] text-[#334155]">
                  {organizations[0].orgName}
                </span>
              ) : null}
            </div>

            <div className="space-y-2">
              <textarea
                rows={4}
                value={rawBriefText}
                onChange={(e) => setRawBriefText(e.target.value)}
                placeholder="直接粘贴品牌商单微信聊天或 Brief 原文（品牌名、产品名、核心卖点、必带话题词、绝对禁词、发布 DDL）..."
                className="ts-input w-full px-3 py-2 text-[12.5px]"
              />
              <button
                type="button"
                disabled={parsingBrief}
                onClick={handleParseBrief}
                className="ts-btn-primary px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#FDA4AF]" />
                {parsingBrief ? 'AI 解析中...' : 'AI 智能解析 Brief'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <div>
                <label className="block text-[11.5px] text-[#475569] mb-1">品牌名称</label>
                <input
                  value={adBrief.brandName}
                  onChange={(e) => setAdBrief((p) => ({ ...p, brandName: e.target.value }))}
                  className="ts-input w-full px-2.5 py-1.5 text-[12.5px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] text-[#475569] mb-1">推广产品</label>
                <input
                  value={adBrief.productName}
                  onChange={(e) => setAdBrief((p) => ({ ...p, productName: e.target.value }))}
                  className="ts-input w-full px-2.5 py-1.5 text-[12.5px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] text-[#475569] mb-1">发布 DDL</label>
                <input
                  type="date"
                  value={adBrief.publishDeadline || ''}
                  onChange={(e) => setAdBrief((p) => ({ ...p, publishDeadline: e.target.value }))}
                  className="ts-input w-full px-2.5 py-1.5 text-[12.5px] font-num"
                />
              </div>
              <div>
                <label className="block text-[11.5px] text-[#475569] mb-1">期望调性</label>
                <input
                  value={adBrief.adTone}
                  onChange={(e) => setAdBrief((p) => ({ ...p, adTone: e.target.value }))}
                  className="ts-input w-full px-2.5 py-1.5 text-[12.5px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11.5px] text-[#475569] mb-1">核心卖点（顿号/逗号分隔）</label>
                <input
                  value={sellingPointsInput}
                  onChange={(e) => setSellingPointsInput(e.target.value)}
                  placeholder="清爽不闷、持妆 8 小时"
                  className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] text-[#475569] mb-1">必带关键词/话题</label>
                <input
                  value={mustKeywordsInput}
                  onChange={(e) => setMustKeywordsInput(e.target.value)}
                  placeholder="夏日定妆、油皮亲妈"
                  className="ts-input w-full px-2.5 py-1.5 text-[12px]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] text-[#BE123C] font-medium mb-1">绝对禁词（红灯阻断）</label>
                <input
                  value={forbiddenWordsInput}
                  onChange={(e) => setForbiddenWordsInput(e.target.value)}
                  placeholder="根治、第一、100%有效"
                  className="ts-input w-full px-2.5 py-1.5 text-[12px] border-[#FECACA]"
                />
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-[#E2E8F0]">
              <div className="text-[12.5px] font-semibold text-[#0F172A]">
                勾选执行博主（支持 1 单派发 N 人，自动错位角度 · 已选 {adCreatorIds.length} 人）
              </div>
              {adOrgCreators.length === 0 ? (
                <div className="text-[12px] text-[#64748B]">该机构下暂无博主。</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {adOrgCreators.map((c) => {
                    const checked = adCreatorIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleAdCreator(c.id)}
                        className={`px-3 py-1.5 rounded-[6px] text-[12px] font-medium border cursor-pointer ${
                          checked
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0] hover:bg-white'
                        }`}
                      >
                        {c.name}（{c.niche}）
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={creatingCampaign || adCreatorIds.length === 0}
              onClick={handleCreateCampaign}
              className="ts-btn-accent px-4 py-2 text-[13px] cursor-pointer disabled:opacity-50"
            >
              {creatingCampaign
                ? '正在拆解差异化选题...'
                : `一键生成 ${adCreatorIds.length || 'N'} 位博主差异化商单选题`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
