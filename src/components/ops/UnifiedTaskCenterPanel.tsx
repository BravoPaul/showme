import React, { useMemo, useState } from 'react';
import { CheckCircle2, Plus, RefreshCw, Trash2, X, ZoomIn } from 'lucide-react';
import { CreatorProfile, MicroTask } from '../../types';
import { api } from '../../api';

interface UnifiedTaskCenterPanelProps {
  humanCreators: CreatorProfile[];
  creatorMap: Record<string, CreatorProfile>;
  microTasks: MicroTask[];
  todayStr: string;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onRefresh?: () => void;
  lastSyncedAt?: string;
  onZoomImage: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  reviewing: { label: '待审核', cls: 'bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3]' },
  pending: { label: '待提交', cls: 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]' },
  rejected: { label: '已打回', cls: 'bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]' },
  approved: { label: '已通过', cls: 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]' },
  skipped: { label: '已跳过', cls: 'bg-[#F1F5F9] text-[#64748B] border border-[#CBD5E1]' },
};

export const UnifiedTaskCenterPanel: React.FC<UnifiedTaskCenterPanelProps> = ({
  humanCreators,
  creatorMap,
  microTasks,
  todayStr,
  onMicroTasksChange,
  onCreatorsChange,
  onRefresh,
  lastSyncedAt,
  onZoomImage,
  onNotify,
}) => {
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [creatorFilter, setCreatorFilter] = useState<string>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newCreatorId, setNewCreatorId] = useState(humanCreators[0]?.id || '');
  const [newTitle, setNewTitle] = useState('');
  const [newInstruction, setNewInstruction] = useState('');
  const [newReward, setNewReward] = useState(35);
  const [rejectDrafts, setRejectDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const visibleTasks = useMemo(() => {
    return microTasks
      .filter((t) => t.taskKind !== 'persona_discovery')
      .filter((t) => (statusFilter === 'all' ? true : t.status === statusFilter))
      .filter((t) => (creatorFilter === 'all' ? true : t.creatorId === creatorFilter))
      .sort((a, b) => String(b.dateStr || '').localeCompare(String(a.dateStr || '')));
  }, [microTasks, statusFilter, creatorFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cid = newCreatorId || humanCreators[0]?.id;
    if (!cid || !newTitle.trim() || !newInstruction.trim()) {
      onNotify('请选择博主并填写任务标题和说明');
      return;
    }
    setCreating(true);
    try {
      const res = await api.adminCreateMicroTask({
        targetScope: 'creator',
        creatorId: cid,
        dateStr: todayStr,
        title: newTitle.trim(),
        instruction: newInstruction.trim(),
        rewardTokens: Number(newReward || 35),
        requirements: {
          requireImage: false,
          minImages: 0,
          maxImages: 6,
          requireTextOrVoice: true,
          minChars: 1,
        },
        reviewRule: { mode: 'manual', criteriaPrompt: '人工审核通过', mustContainAnyText: '' },
      });
      onMicroTasksChange(res.microTasks);
      setNewTitle('');
      setNewInstruction('');
      setShowCreate(false);
      onNotify('已新建手动任务');
    } catch (err: any) {
      onNotify(err?.message || '新建任务失败');
    } finally {
      setCreating(false);
    }
  };

  const handleReview = async (task: MicroTask, decision: 'approve' | 'reject') => {
    const reason = (rejectDrafts[task.id] || '').trim();
    if (decision === 'reject' && !reason) {
      onNotify('打回时请填写理由');
      return;
    }
    setBusyId(task.id);
    try {
      const res = await api.adminReviewMicroTask(task.id, {
        decision,
        publicFeedback: decision === 'reject' ? reason : undefined,
      });
      onMicroTasksChange(res.microTasks);
      if (res.creators) onCreatorsChange(res.creators);
      onNotify(decision === 'approve' ? '已审核通过' : '已打回该任务');
    } catch (err: any) {
      onNotify(err?.message || '审核失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (task: MicroTask) => {
    if (!window.confirm(`确认删除任务「${task.title}」？`)) return;
    setBusyId(task.id);
    try {
      const res = await api.adminDeleteMicroTask(task.id);
      onMicroTasksChange(res.microTasks);
      onNotify('已删除任务');
    } catch (err: any) {
      onNotify(err?.message || '删除失败');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-bold text-[#0F172A]">任务中心（独立手动区）</h1>
          <span className="px-2 py-0.5 rounded-[4px] bg-[#F1F5F9] text-[#64748B] text-[11.5px]">
            已与选题、笔记完全解耦
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="ts-btn-accent px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            新建手动任务
          </button>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="ts-btn-secondary px-2.5 py-1.5 text-[12px] font-num inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              刷新{lastSyncedAt ? ` (${lastSyncedAt})` : ''}
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 p-3 space-y-3">
        <section className="ts-card px-4 py-3 flex flex-wrap items-center gap-2">
          <select
            value={creatorFilter}
            onChange={(e) => setCreatorFilter(e.target.value)}
            className="ts-input px-2.5 py-1.5 text-[12px] bg-[#F3F5F8]"
          >
            <option value="all">全部博主</option>
            {humanCreators.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="ts-input px-2.5 py-1.5 text-[12px] bg-[#F3F5F8]"
          >
            <option value="all">全部状态</option>
            <option value="reviewing">待审核</option>
            <option value="pending">待提交</option>
            <option value="rejected">已打回</option>
            <option value="approved">已通过</option>
          </select>
          <span className="text-[12px] text-[#64748B] font-num ml-auto">
            共 {visibleTasks.length} 条任务
          </span>
        </section>

        {visibleTasks.length === 0 ? (
          <section className="ts-card p-10 text-center text-[13px] text-[#64748B]">
            暂无手动任务。当前主流程无需创建任务，博主直接看「今日笔记」即可。
          </section>
        ) : (
          <div className="space-y-2.5">
            {visibleTasks.map((task) => {
              const badge = STATUS_BADGE[task.status] || STATUS_BADGE.pending;
              const creatorName = creatorMap[task.creatorId]?.name || task.creatorId;
              const imgs = task.submission?.imageUrls || [];
              return (
                <article key={task.id} className="ts-card p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="text-[13px] font-bold text-[#0F172A]">{task.title}</span>
                      <span className="text-[11.5px] text-[#64748B] font-num">
                        {creatorName} · {task.dateStr} · +{task.rewardTokens} 积分
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() => handleDelete(task)}
                      className="text-[11.5px] text-[#991B1B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      删除
                    </button>
                  </div>
                  <div className="text-[12.5px] text-[#334155]">{task.instruction}</div>

                  {task.submission && (
                    <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-2">
                      <div className="text-[11px] text-[#64748B]">
                        提交时间：{task.submission.submittedAt || '—'}
                      </div>
                      {task.submission.inputText && (
                        <div className="text-[12.5px] text-[#0F172A]">{task.submission.inputText}</div>
                      )}
                      {imgs.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {imgs.map((u, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => onZoomImage(imgs, idx)}
                              className="relative w-16 h-16 rounded overflow-hidden border border-[#E2E8F0] cursor-pointer"
                            >
                              <img src={u} alt="" className="w-full h-full object-cover" />
                              <ZoomIn className="w-3.5 h-3.5 text-white absolute bottom-1 right-1 drop-shadow" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {task.status === 'reviewing' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => handleReview(task, 'approve')}
                        className="px-3 py-1 rounded-[5px] bg-[#ECFDF5] border border-[#10B981] text-[#065F46] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        通过
                      </button>
                      <input
                        value={rejectDrafts[task.id] || ''}
                        onChange={(e) =>
                          setRejectDrafts((prev) => ({ ...prev, [task.id]: e.target.value }))
                        }
                        placeholder="打回理由（打回时必填）"
                        className="ts-input flex-1 min-w-[180px] px-2.5 py-1 text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => handleReview(task, 'reject')}
                        className="px-3 py-1 rounded-[5px] bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[12px] font-semibold cursor-pointer"
                      >
                        打回
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      {showCreate && (
        <div
          onClick={() => setShowCreate(false)}
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreate}
            className="bg-white rounded-[10px] border border-[#E2E8F0] shadow-xl max-w-md w-full p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-bold text-[#0F172A]">新建手动任务</h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">指派博主</label>
              <select
                value={newCreatorId || humanCreators[0]?.id || ''}
                onChange={(e) => setNewCreatorId(e.target.value)}
                className="ts-input w-full px-3 py-1.5 text-[12.5px]"
              >
                {humanCreators.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">任务标题</label>
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                required
                className="ts-input w-full px-3 py-1.5 text-[12.5px]"
                placeholder="例如：本周补交一次桌面素材"
              />
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">任务说明</label>
              <textarea
                value={newInstruction}
                onChange={(e) => setNewInstruction(e.target.value)}
                required
                rows={3}
                className="ts-input w-full px-3 py-1.5 text-[12.5px]"
                placeholder="具体动作要求..."
              />
            </div>
            <div>
              <label className="block text-[11.5px] text-[#475569] mb-1">奖励积分</label>
              <input
                type="number"
                min={5}
                max={500}
                value={newReward}
                onChange={(e) => setNewReward(Number(e.target.value || 35))}
                className="ts-input w-full px-3 py-1.5 text-[12.5px]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="ts-btn-secondary px-3.5 py-1.5 text-[12px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={creating}
                className="ts-btn-accent px-4 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
              >
                {creating ? '创建中...' : '确认创建'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
