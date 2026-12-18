import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Send, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { CreatorProfile, MicroTask, Organization } from '../../types';
import { api } from '../../api';

interface TaskDispatchPanelProps {
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  creatorMap: Record<string, CreatorProfile>;
  microTasks: MicroTask[];
  todayStr: string;
  tomorrowStr: string;
  selectedCreatorId: string;
  onSelectedCreatorIdChange: (creatorId: string) => void;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onNotify: (msg: string) => void;
}

export const TaskDispatchPanel: React.FC<TaskDispatchPanelProps> = ({
  organizations,
  humanCreators,
  creatorMap,
  microTasks,
  todayStr,
  tomorrowStr,
  selectedCreatorId,
  onSelectedCreatorIdChange,
  onMicroTasksChange,
  onNotify,
}) => {
  const [dispatchDateMode, setDispatchDateMode] = useState<'today' | 'tomorrow'>('today');
  const dispatchDateStr = dispatchDateMode === 'tomorrow' ? tomorrowStr : todayStr;
  const [targetScope, setTargetScope] = useState<'creator' | 'org'>('creator');
  const [selectedOrgId, setSelectedOrgId] = useState<string>(organizations[0]?.id || '');
  const [editingTaskId, setEditingTaskId] = useState<string>('');
  const [topicHint, setTopicHint] = useState('');
  const [aiContextHint, setAiContextHint] = useState('');
  const [title, setTitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [rewardTokens, setRewardTokens] = useState(35);
  const [requireImage, setRequireImage] = useState(true);
  const [minImages, setMinImages] = useState(1);
  const [requireTextOrVoice, setRequireTextOrVoice] = useState(true);
  const [minChars, setMinChars] = useState(8);
  const [criteriaPrompt, setCriteriaPrompt] = useState(
    '人工核验需上传至少 1 张自然光实拍图（排除二维码/截图），且语音原声或文字包含真实体验细节后通过。'
  );
  const [mustContainAnyText, setMustContainAnyText] = useState('');
  const [prioritizeFirst, setPrioritizeFirst] = useState(true);
  const [aiDrafting, setAiDrafting] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);
  const [creatorSearch, setCreatorSearch] = useState('');

  const filteredHumanCreators = useMemo(() => {
    const q = creatorSearch.trim().toLowerCase();
    if (!q) return humanCreators;
    return humanCreators.filter((c) => {
      const hay = `${c.name || ''} ${c.orgName || ''} ${c.xhsHandle || ''} ${c.niche || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [humanCreators, creatorSearch]);

  const activeCreatorId = selectedCreatorId || humanCreators[0]?.id || '';
  const activeCreator = creatorMap[activeCreatorId];

  useEffect(() => {
    if (editingTaskId) return;
    const niche = activeCreator?.niche || '';
    setTopicHint(niche ? niche.split(/[/|｜]/)[0].trim() : '');
    setAiContextHint('');
    setTitle('');
    setInstruction('');
    setCriteriaPrompt(
      '人工核验需上传至少 1 张自然光实拍图（排除二维码/截图），且语音原声或文字包含真实体验细节后通过。'
    );
  }, [activeCreatorId, activeCreator?.niche, editingTaskId]);

  const orgMemberCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of humanCreators) {
      if (c.orgId) counts[c.orgId] = (counts[c.orgId] || 0) + 1;
    }
    return counts;
  }, [humanCreators]);

  const dispatchCreatorQueue = useMemo(() => {
    return microTasks
      .filter((t) => t.creatorId === activeCreatorId && t.dateStr === dispatchDateStr)
      .sort((a, b) => (a.seqNo || 0) - (b.seqNo || 0));
  }, [microTasks, activeCreatorId, dispatchDateStr]);

  const handleAiDraft = async () => {
    setAiDrafting(true);
    try {
      const res = await api.adminAiDraftMicroTask({
        creatorId: targetScope === 'creator' ? activeCreatorId : undefined,
        orgId: targetScope === 'org' ? selectedOrgId : undefined,
        topicHint,
        dateStr: dispatchDateStr,
      });
      const d = res.draft;
      setEditingTaskId('');
      setTitle(d.title);
      setInstruction(d.instruction);
      setRewardTokens(d.rewardTokens);
      setRequireImage(d.requirements.requireImage);
      setMinImages(d.requirements.minImages);
      setRequireTextOrVoice(d.requirements.requireTextOrVoice);
      setMinChars(d.requirements.minChars);
      setCriteriaPrompt(d.reviewRule.criteriaPrompt);
      const ctx = d.contextUsed;
      setAiContextHint(
        ctx
          ? `已自动注入：赛道「${ctx.niche || '默认'}」${ctx.personaNotes ? ` · 人设「${ctx.personaNotes.slice(0, 18)}」` : ''}${ctx.lastReviewNote ? ` · 昨日复盘「${ctx.lastReviewNote}」` : ''}`
          : ''
      );
      onNotify('AI 已结合博主赛道、人设与复盘备注生成任务草稿，可直接修改或下发');
    } catch (err: any) {
      onNotify(err?.message || 'AI 拟定失败');
    } finally {
      setAiDrafting(false);
    }
  };

  const loadTaskForEdit = (mt: MicroTask) => {
    setEditingTaskId(mt.id);
    setTargetScope('creator');
    onSelectedCreatorIdChange(mt.creatorId);
    setTitle(mt.title);
    setInstruction(mt.instruction);
    setRewardTokens(mt.rewardTokens);
    setRequireImage(Boolean(mt.requirements?.requireImage));
    setMinImages(Number(mt.requirements?.minImages || 1));
    setRequireTextOrVoice(Boolean(mt.requirements?.requireTextOrVoice));
    setMinChars(Number(mt.requirements?.minChars || 8));
    setCriteriaPrompt(
      mt.reviewRule?.criteriaPrompt ||
        '人工核验需上传至少 1 张自然光实拍图（排除二维码/截图），且语音原声或文字描述洗后真实肤感后通过。'
    );
    setMustContainAnyText((mt.reviewRule?.mustContainAny || []).join(','));
    setPrioritizeFirst(false);
  };

  const handleDispatchMicroTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !instruction.trim()) return;
    setDispatching(true);
    try {
      if (editingTaskId) {
        const res = await api.adminUpdateMicroTask(editingTaskId, {
          title: title.trim(),
          instruction: instruction.trim(),
          rewardTokens,
          prioritizeFirst,
          requirements: {
            requireImage,
            minImages: requireImage ? Math.max(1, minImages) : 0,
            maxImages: 3,
            requireTextOrVoice,
            minChars: requireTextOrVoice ? Math.max(4, minChars) : 0,
          },
          reviewRule: {
            mode: 'manual',
            criteriaPrompt: criteriaPrompt.trim(),
            mustContainAny: mustContainAnyText
              .split(/[,，、\s]+/)
              .map((s) => s.trim())
              .filter(Boolean),
          },
        });
        onMicroTasksChange(res.microTasks);
        setEditingTaskId('');
        onNotify(`已保存任务 #${res.task.seqNo} 的人工修改（实时生效）`);
      } else {
        const res = await api.adminCreateMicroTask({
          targetScope,
          creatorId: targetScope === 'creator' ? activeCreatorId : undefined,
          orgId: targetScope === 'org' ? selectedOrgId : undefined,
          dateStr: dispatchDateStr,
          title: title.trim(),
          instruction: instruction.trim(),
          rewardTokens,
          prioritizeFirst,
          requirements: {
            requireImage,
            minImages: requireImage ? Math.max(1, minImages) : 0,
            maxImages: 3,
            requireTextOrVoice,
            minChars: requireTextOrVoice ? Math.max(4, minChars) : 0,
          },
          reviewRule: {
            mode: 'manual',
            criteriaPrompt: criteriaPrompt.trim(),
            mustContainAnyText,
          },
        });
        onMicroTasksChange(res.microTasks);
        onNotify(
          `已排入 ${dispatchDateMode === 'tomorrow' ? '次日' : '今日'} 任务（${res.createdCount} 位博主 · 默认全量人工把关）`
        );
      }
    } catch (err: any) {
      onNotify(err?.message || '派发/保存失败');
    } finally {
      setDispatching(false);
    }
  };

  const handlePinTaskFirst = async (mt: MicroTask) => {
    try {
      const res = await api.adminUpdateMicroTask(mt.id, { prioritizeFirst: true });
      onMicroTasksChange(res.microTasks);
      onNotify(`已将「${mt.title.slice(0, 14)}…」置顶为该日第 1 题`);
    } catch (err: any) {
      onNotify(err?.message || '操作失败');
    }
  };

  const handleDeletePendingTask = async (mt: MicroTask) => {
    if (!window.confirm(`确定删除第 ${mt.seqNo} 题「${mt.title}」吗？删除后后续待做题号将自动顺延重排。`)) {
      return;
    }
    setDeletingTaskId(mt.id);
    try {
      const res = await api.adminDeleteMicroTask(mt.id);
      onMicroTasksChange(res.microTasks);
      if (editingTaskId === mt.id) setEditingTaskId('');
      onNotify(`已删除第 ${mt.seqNo} 题并自动重排后续待做序号`);
    } catch (err: any) {
      onNotify(err?.message || '删除任务失败');
    } finally {
      setDeletingTaskId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form onSubmit={handleDispatchMicroTask} className="lg:col-span-7 ts-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
          <div className="flex items-center gap-2">
            <h2 className="text-[16px] font-semibold text-[#111315]">
              {editingTaskId ? '行内修改已有任务' : '派单闸门（AI 拟定 + 人工指定）'}
            </h2>
            <div className="flex gap-1 bg-[#F5F6F8] p-0.5 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setDispatchDateMode('today');
                  setEditingTaskId('');
                }}
                className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${
                  dispatchDateMode === 'today' ? 'bg-[#111315] text-white' : 'text-[#616773]'
                }`}
              >
                今日 ({todayStr.slice(5)})
              </button>
              <button
                type="button"
                onClick={() => {
                  setDispatchDateMode('tomorrow');
                  setEditingTaskId('');
                }}
                className={`px-2.5 py-1 rounded text-[12px] font-medium cursor-pointer ${
                  dispatchDateMode === 'tomorrow' ? 'bg-[#E62E2D] text-white' : 'text-[#616773]'
                }`}
              >
                次日 ({tomorrowStr.slice(5)})
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {editingTaskId && (
              <button
                type="button"
                onClick={() => setEditingTaskId('')}
                className="text-[12px] text-[#616773] hover:text-[#111315] cursor-pointer"
              >
                取消编辑
              </button>
            )}
            <button
              type="button"
              disabled={aiDrafting}
              onClick={handleAiDraft}
              className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#E62E2D]" />
              {aiDrafting ? 'AI 拟定中...' : 'AI 结合人设与复盘拟定'}
            </button>
          </div>
        </div>

        {aiContextHint && (
          <div className="text-[12px] bg-[#FFFBEB] text-[#B45309] px-3 py-2 rounded-lg">
            {aiContextHint}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[12px] text-[#616773] mb-1">派发范围</label>
            <select
              disabled={Boolean(editingTaskId)}
              value={targetScope}
              onChange={(e) => setTargetScope(e.target.value as 'creator' | 'org')}
              className="ts-input w-full px-3 py-2 text-[13px]"
            >
              <option value="creator">指定单个博主</option>
              <option value="org">机构全员批量派发</option>
            </select>
          </div>
          {targetScope === 'creator' ? (
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[12px] text-[#616773] shrink-0">目标博主</label>
                {humanCreators.length > 4 && (
                  <input
                    value={creatorSearch}
                    onChange={(e) => setCreatorSearch(e.target.value)}
                    placeholder="按姓名或机构快速筛选..."
                    className="ts-input flex-1 max-w-[180px] px-2.5 py-1 text-[12px]"
                  />
                )}
              </div>
              <select
                disabled={Boolean(editingTaskId)}
                value={activeCreatorId}
                onChange={(e) => onSelectedCreatorIdChange(e.target.value)}
                className="ts-input w-full max-w-full truncate pl-3 pr-8 py-2 text-[13px]"
              >
                {(filteredHumanCreators.length > 0 ? filteredHumanCreators : humanCreators).map(
                  (c) => {
                    const rawTag = String(c.niche || c.orgName || '独立').trim();
                    const shortTag = rawTag.length > 16 ? `${rawTag.slice(0, 16)}…` : rawTag;
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name}（{shortTag}）
                      </option>
                    );
                  }
                )}
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-[12px] text-[#616773] mb-1">目标机构</label>
              <select
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px]"
              >
                {organizations.map((o) => {
                  const count = orgMemberCounts[o.id] || 0;
                  return (
                    <option key={o.id} value={o.id} disabled={count === 0}>
                      {o.orgName}（{count} 人{count === 0 ? ' · 暂无成员' : ''}）
                    </option>
                  );
                })}
              </select>
            </div>
          )}
          <div>
            <label className="block text-[12px] text-[#616773] mb-1">AI 灵感方向词</label>
            <input
              value={topicHint}
              onChange={(e) => setTopicHint(e.target.value)}
              className="ts-input w-full px-3 py-2 text-[13px]"
              placeholder="留空默认读博主赛道"
            />
          </div>
        </div>

        <div>
          <label className="block text-[12px] text-[#616773] mb-1">
            任务标题（博主可见 · 直白具体）
          </label>
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="点上方「AI 结合人设与复盘拟定」自动生成，或手动输入具体任务标题"
            className="ts-input w-full px-3 py-2 text-[14px]"
          />
        </div>

        <div>
          <label className="block text-[12px] text-[#616773] mb-1">
            具体要干什么（博主可见 · 纯动作指引）
          </label>
          <textarea
            required
            rows={3}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="写清拍照角度、光线建议与需要补充的体验细节（1~2 句话即可）"
            className="ts-input w-full px-3 py-2 text-[13px]"
          />
        </div>

        <div className="ts-surface p-4 space-y-3">
          <div className="text-[13px] font-semibold text-[#111315]">提交要求、排序与积分奖励</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requireImage}
                onChange={(e) => setRequireImage(e.target.checked)}
              />
              <span>需上传照片</span>
            </label>
            <div>
              <span className="text-[12px] text-[#616773]">最少张数</span>
              <input
                type="number"
                min={0}
                max={3}
                disabled={!requireImage}
                value={minImages}
                onChange={(e) => setMinImages(Number(e.target.value))}
                className="ts-input w-full px-2.5 py-1.5 mt-1 font-num"
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requireTextOrVoice}
                onChange={(e) => setRequireTextOrVoice(e.target.checked)}
              />
              <span>需语音/文字</span>
            </label>
            <div>
              <span className="text-[12px] text-[#616773]">奖励积分</span>
              <input
                type="number"
                min={5}
                max={500}
                value={rewardTokens}
                onChange={(e) => setRewardTokens(Number(e.target.value))}
                className="ts-input w-full px-2.5 py-1.5 mt-1 font-num"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[12px] text-[#616773]">
            {requireTextOrVoice && (
              <span className="inline-flex items-center gap-2">
                最少字数（纯语音原声免字数）：
                <input
                  type="number"
                  min={4}
                  max={100}
                  value={minChars}
                  onChange={(e) => setMinChars(Number(e.target.value))}
                  className="ts-input w-20 px-2 py-1 font-num text-[#111315]"
                />
              </span>
            )}
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#111315]">
              <input
                type="checkbox"
                checked={prioritizeFirst}
                onChange={(e) => setPrioritizeFirst(e.target.checked)}
              />
              <span>置顶为该日第 1 题（今日必做）</span>
            </label>
          </div>
        </div>

        <div className="ts-surface p-4 space-y-3 border border-[var(--line)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[#111315] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#E62E2D]" />
              专属审单标准（仅后台可见，对博主黑盒）
            </span>
            <span className="px-2.5 py-1 rounded text-[12px] font-medium bg-[#FFF1F0] text-[#E62E2D]">
              默认全量人工把关
            </span>
          </div>
          <textarea
            rows={2}
            value={criteriaPrompt}
            onChange={(e) => setCriteriaPrompt(e.target.value)}
            placeholder="填写该任务的专属审核标准"
            className="ts-input w-full px-3 py-2 text-[13px] bg-white"
          />
        </div>

        <button
          type="submit"
          disabled={dispatching}
          className="ts-btn-accent w-full py-2.5 text-[14px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Send className="w-4 h-4" />
          {dispatching
            ? '保存中...'
            : editingTaskId
              ? '保存任务修改（实时更新博主队列）'
              : `下发至${dispatchDateMode === 'tomorrow' ? '次日' : '今日'}任务队列`}
        </button>
      </form>

      <div className="lg:col-span-5 ts-card p-6 space-y-3">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
          <h3 className="text-[15px] font-semibold text-[#111315]">
            {creatorMap[activeCreatorId]?.name || '博主'} ·{' '}
            {dispatchDateMode === 'tomorrow' ? '次日' : '今日'}全部排期（共 {dispatchCreatorQueue.length} 题）
          </h3>
          <span className="text-[12px] text-[#616773] font-num">{dispatchDateStr}</span>
        </div>

        {dispatchCreatorQueue.length === 0 ? (
          <div className="ts-surface p-6 text-center text-[13px] text-[#616773]">
            {dispatchDateMode === 'tomorrow'
              ? '次日尚未自定义任务，可直接点左侧「AI 结合人设与复盘拟定」并下发次日第 1 题'
              : '暂无任务'}
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
            {dispatchCreatorQueue.map((mt) => (
              <div
                key={mt.id}
                className={`ts-surface p-3.5 space-y-2 ${
                  editingTaskId === mt.id ? 'ring-2 ring-[#E62E2D]' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#111315]">
                    第 {mt.seqNo} 题 · {mt.title}
                  </span>
                  <span
                    className={`text-[11px] px-2 py-0.5 rounded-full shrink-0 font-medium ${
                      mt.status === 'approved'
                        ? 'bg-[#ECFDF3] text-[#15803D]'
                        : mt.status === 'reviewing'
                          ? 'bg-[#FFFBEB] text-[#B45309]'
                          : mt.status === 'rejected'
                            ? 'bg-[#FEF2F2] text-[#DC2626]'
                            : 'bg-white text-[#616773]'
                    }`}
                  >
                    {mt.status === 'approved'
                      ? '已过审'
                      : mt.status === 'reviewing'
                        ? '待审'
                        : mt.status === 'rejected'
                          ? '退回'
                          : '待做'}
                  </span>
                </div>
                <div className="text-[12px] text-[#616773]">
                  +{mt.rewardTokens} 积分 · 默认全量人工把关
                  {mt.createdBy === 'expert' ? ' · 运营指定' : ' · AI 生成'}
                </div>
                {mt.status === 'pending' && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => loadTaskForEdit(mt)}
                      className="ts-btn-secondary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      编辑任务
                    </button>
                    {mt.seqNo > 1 && (
                      <button
                        type="button"
                        onClick={() => handlePinTaskFirst(mt)}
                        className="ts-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
                      >
                        置顶第 1 题
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={deletingTaskId === mt.id}
                      onClick={() => handleDeletePendingTask(mt)}
                      className="ts-btn-secondary px-2.5 py-1 text-[11px] text-[#DC2626] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      {deletingTaskId === mt.id ? '删除中...' : '删除'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
