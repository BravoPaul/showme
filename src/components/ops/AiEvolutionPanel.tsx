import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  History,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import {
  AiEvolutionSampleItem,
  AiEvolutionStatus,
  AiEvolutionVersionMeta,
  AiEvolutionSnapshot,
} from '../../types';
import { api } from '../../api';
import { AiEtaTag, AiGeneratingBanner } from './AiWaitHint';

interface AiEvolutionPanelProps {
  onNotify: (msg: string) => void;
}

const STAGE_TABS = [
  { key: 'all', label: '全部样本' },
  { key: 'research_material', label: 'AI 素材' },
  { key: 'note_ai_rewrite', label: '笔记 AI 改写' },
  { key: 'note_manual_edit', label: '笔记人工改稿' },
  { key: 'task_review', label: '任务审核' },
  { key: 'task_dispatch', label: '任务派发' },
  { key: 'visual_slide_revise', label: '视觉重调' },
] as const;

const LAYER_LABELS: Record<
  'researchMaterialRules' | 'noteWriterRules' | 'taskReviewRules' | 'taskDispatchRules',
  string
> = {
  researchMaterialRules: 'AI 素材偏好规则',
  noteWriterRules: '笔记主笔偏好规则',
  taskReviewRules: '素材质检偏好规则',
  taskDispatchRules: '任务派发偏好规则',
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: '当前生效', cls: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]' },
  pending_review: { label: '待人工复核', cls: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]' },
  archived: { label: '历史归档', cls: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]' },
  rolled_back: { label: '已回退', cls: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]' },
  rejected: { label: '已驳回', cls: 'bg-[#F8FAFC] text-[#64748B] border-[#CBD5E1]' },
};

function formatAnyValue(val: unknown): string {
  if (val == null) return '（无）';
  if (typeof val === 'string') return val || '（空）';
  try {
    return JSON.stringify(val, null, 2);
  } catch {
    return String(val);
  }
}

export const AiEvolutionPanel: React.FC<AiEvolutionPanelProps> = ({ onNotify }) => {
  const [status, setStatus] = useState<AiEvolutionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [evolvingLevel, setEvolvingLevel] = useState<'none' | 'minor' | 'major'>('none');
  const [actionBusyKey, setActionBusyKey] = useState<string>('');
  const [showBackups, setShowBackups] = useState(false);

  // Version detail viewer
  const [expandedVersion, setExpandedVersion] = useState<string | null>(null);
  const [versionDetailMap, setVersionDetailMap] = useState<
    Record<
      string,
      {
        snapshot: AiEvolutionSnapshot;
        diffAgainstActive: {
          perLayer: Record<string, { added: string[]; removed: string[] }>;
          totalAdded: number;
          totalRemoved: number;
          totalChanges: number;
        } | null;
      }
    >
  >({});

  // Samples viewer
  const [sampleStage, setSampleStage] = useState<string>('all');
  const [samples, setSamples] = useState<AiEvolutionSampleItem[]>([]);
  const [samplesTotal, setSamplesTotal] = useState(0);
  const [expandedSampleId, setExpandedSampleId] = useState<string | null>(null);
  const [loadingSamples, setLoadingSamples] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.adminGetAiEvolutionStatus();
      setStatus(res);
    } catch (err: any) {
      onNotify(err?.message || '加载 AI 进化状态失败');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  const loadSamples = useCallback(
    async (stageKey: string) => {
      setLoadingSamples(true);
      try {
        const res = await api.adminListAiEvolutionSamples({ stage: stageKey, limit: 40 });
        setSamples(res.items || []);
        setSamplesTotal(res.filteredTotal || 0);
      } catch (err: any) {
        onNotify(err?.message || '加载修改样本失败');
      } finally {
        setLoadingSamples(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    void loadSamples(sampleStage);
  }, [sampleStage, loadSamples]);

  const handleToggleEnabled = async () => {
    if (!status) return;
    setActionBusyKey('toggle');
    try {
      const res = await api.adminToggleAiEvolution(!status.enabled);
      if (res.statusSnapshot) setStatus(res.statusSnapshot);
      onNotify(res.enabled ? '已开启 AI 自进化注入' : '已暂停 AI 自进化注入（即时退回基线行为）');
    } catch (err: any) {
      onNotify(err?.message || '切换开关失败');
    } finally {
      setActionBusyKey('');
    }
  };

  const handleManualBackup = async () => {
    setActionBusyKey('backup');
    try {
      const res = await api.adminBackupAiEvolution('manual_snapshot');
      if (res.statusSnapshot) setStatus(res.statusSnapshot);
      setShowBackups(true);
      onNotify(`已创建备份快照：${res.backup.version}（${res.backup.fileName}）`);
    } catch (err: any) {
      onNotify(err?.message || '创建备份失败');
    } finally {
      setActionBusyKey('');
    }
  };

  const handleRunEvolve = async (level: 'minor' | 'major') => {
    const cadence = status?.cadence;
    if (cadence && !cadence.weeklyReady) {
      const ok = window.confirm(
        `当前尚未满 ${cadence.cadenceDays} 天建议观察期（已积累 ${cadence.daysSinceLastWindow} 天 / 新增 ${cadence.freshSampleCount} 条样本），提前评估可能样本代表性不足。是否仍要生成候选报告供超管复核？（不会自动影响线上）`
      );
      if (!ok) return;
    }
    setEvolvingLevel(level);
    try {
      const res = await api.adminRunAiEvolution({
        level,
        autoActivateMinor: false,
      });
      if (res.statusSnapshot) setStatus(res.statusSnapshot);
      setExpandedVersion(res.version);
      onNotify(
        `已生成候选版本 ${res.version} 与前后对比/风险报告（待超管复核后才会发布上线，当前线上版本未受影响）`
      );
      void loadSamples(sampleStage);
    } catch (err: any) {
      onNotify(err?.message || '生成进化候选报告失败');
    } finally {
      setEvolvingLevel('none');
    }
  };

  const handleExpandVersion = async (ver: string) => {
    if (expandedVersion === ver) {
      setExpandedVersion(null);
      return;
    }
    setExpandedVersion(ver);
    if (!versionDetailMap[ver]) {
      try {
        const res = await api.adminGetAiEvolutionVersion(ver);
        setVersionDetailMap((prev) => ({
          ...prev,
          [ver]: { snapshot: res.snapshot, diffAgainstActive: res.diffAgainstActive },
        }));
      } catch (err: any) {
        onNotify(err?.message || '读取版本详情失败');
      }
    }
  };

  const handleApprove = async (ver: string) => {
    if (!window.confirm(`确认人工复核通过并将 ${ver} 上线为当前生效版本？（系统将先自动备份当前版本）`)) {
      return;
    }
    setActionBusyKey(`approve:${ver}`);
    try {
      const res = await api.adminApproveAiEvolutionVersion(ver, '超级管理员人工复核上线');
      if (res.statusSnapshot) setStatus(res.statusSnapshot);
      onNotify(`已上线版本 ${ver}，上一版本已自动备份`);
    } catch (err: any) {
      onNotify(err?.message || '复核上线失败');
    } finally {
      setActionBusyKey('');
    }
  };

  const handleReject = async (ver: string) => {
    const reason = window.prompt(`填写驳回 ${ver} 的原因（可选）：`, '') ?? null;
    if (reason === null) return;
    setActionBusyKey(`reject:${ver}`);
    try {
      const res = await api.adminRejectAiEvolutionVersion(ver, reason);
      if (res.statusSnapshot) setStatus(res.statusSnapshot);
      onNotify(`已驳回候选版本 ${ver}`);
    } catch (err: any) {
      onNotify(err?.message || '驳回失败');
    } finally {
      setActionBusyKey('');
    }
  };

  const handleRollback = async (ver: string) => {
    if (
      !window.confirm(
        `确认立即回退到版本 ${ver}？（系统会先自动备份当前版本，不会丢失任何历史记录）`
      )
    ) {
      return;
    }
    setActionBusyKey(`rollback:${ver}`);
    try {
      const res = await api.adminRollbackAiEvolution(ver, `管理员一键回退至 ${ver}`);
      if (res.statusSnapshot) setStatus(res.statusSnapshot);
      onNotify(`已回退至 ${ver}，原版本已自动备份并标记为已回退`);
    } catch (err: any) {
      onNotify(err?.message || '回退失败');
    } finally {
      setActionBusyKey('');
    }
  };

  if (loading && !status) {
    return (
      <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-8 text-center text-[13px] text-[#64748B]">
        正在加载 AI 进化中心…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Isolation Explanation */}
      <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#4F46E5]" />
              <h1 className="text-[18px] font-bold text-[#0F172A]">AI 进化中心（独立版本控制）</h1>
              {status && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#0F172A] text-white text-[11.5px] font-semibold font-num">
                  当前生效：{status.activeVersion}
                </span>
              )}
              {status && !status.enabled && (
                <span className="px-2.5 py-0.5 rounded-full bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-[11px] font-semibold">
                  已暂停注入
                </span>
              )}
            </div>
            <p className="text-[12.5px] text-[#64748B] leading-relaxed">
              与主业务数据库完全隔离存储（独立目录 `server/data/ai-evolution/`）。每次切换、复核上线或回退均会先自动创建不可变备份，防止“越进化越差”。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={actionBusyKey === 'backup'}
              onClick={() => void handleManualBackup()}
              className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Archive className="w-3.5 h-3.5" />
              {actionBusyKey === 'backup' ? '备份中…' : '立即备份'}
            </button>
            <button
              type="button"
              disabled={actionBusyKey === 'toggle' || !status}
              onClick={() => void handleToggleEnabled()}
              className={`px-3 py-1.5 rounded-[6px] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer border disabled:opacity-50 ${
                status?.enabled
                  ? 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-[#F8FAFC]'
                  : 'bg-[#059669] border-[#059669] text-white hover:bg-[#047857]'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {status?.enabled ? '暂停进化注入' : '恢复进化注入'}
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] text-[#64748B]">无损修改轨迹样本</div>
            <div className="text-[20px] font-bold text-[#0F172A] font-num mt-0.5">
              {status?.sampleCount ?? 0}
            </div>
            <div className="text-[11px] text-[#64748B] mt-0.5">
              含 AI 原稿 · 指令 · 改后全文
            </div>
          </div>
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] text-[#64748B]">历史审核样本</div>
            <div className="text-[20px] font-bold text-[#0F172A] font-num mt-0.5">
              {status?.reviewLearningSampleCount ?? 0}
            </div>
            <div className="text-[11px] text-[#64748B] mt-0.5">用于预审对齐参考</div>
          </div>
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] text-[#64748B]">已存不可变版本</div>
            <div className="text-[20px] font-bold text-[#0F172A] font-num mt-0.5">
              {status?.versions.length ?? 0}
            </div>
            <div className="text-[11px] text-[#64748B] mt-0.5">
              {status && status.pendingReviewCount > 0
                ? `${status.pendingReviewCount} 个大版本待复核`
                : '支持随时一键回退'}
            </div>
          </div>
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] text-[#64748B]">安全备份快照</div>
            <div className="text-[20px] font-bold text-[#0F172A] font-num mt-0.5">
              {status?.backups.length ?? 0}
            </div>
            <div className="text-[11px] text-[#64748B] mt-0.5">每次变更前自动留存</div>
          </div>
        </div>

        {/* Weekly Accumulation Cadence Banner */}
        {status?.cadence && (
          <div
            className={`rounded-[8px] border px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-[12px] ${
              status.cadence.weeklyReady
                ? 'border-[#A7F3D0] bg-[#ECFDF5]/70 text-[#065F46]'
                : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#334155]'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Clock className="w-4 h-4 shrink-0" />
              <span className="font-bold">
                建议节奏：每周评估一次（每 {status.cadence.cadenceDays} 天）
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white border border-current/20 text-[11px] font-semibold font-num">
                本周期 {status.cadence.daysSinceLastWindow}/{status.cadence.cadenceDays} 天 · 新增 {status.cadence.freshSampleCount} 条样本
              </span>
            </div>
            <span className="text-[11.5px] font-medium">{status.cadence.statusHint}</span>
          </div>
        )}

        {/* Trigger Evolution Controls */}
        <div className="rounded-[8px] border border-[#E0E7FF] bg-[#EEF2FF]/60 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-[240px]">
            <div className="text-[13px] font-bold text-[#1E1B4B]">发起进化评估（生成对比与风险报告）</div>
            <div className="text-[11.5px] text-[#4338CA]">
              无论小版本（V1.x）还是大版本（V2.0），均仅生成「待复核候选 + 前后对比/风险报告」，不会自动影响线上，必须由超管判断后手动发布。
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AiEtaTag text="约 20–50 秒" />
            <button
              type="button"
              disabled={evolvingLevel !== 'none'}
              onClick={() => void handleRunEvolve('minor')}
              className="px-3.5 py-1.5 rounded-[6px] bg-[#4F46E5] text-white text-[12px] font-semibold cursor-pointer hover:bg-[#4338CA] disabled:opacity-50"
            >
              {evolvingLevel === 'minor' ? '生成报告中…' : '生成小版本候选报告 (V1.x)'}
            </button>
            <button
              type="button"
              disabled={evolvingLevel !== 'none'}
              onClick={() => void handleRunEvolve('major')}
              className="px-3.5 py-1.5 rounded-[6px] bg-[#0F172A] text-white text-[12px] font-semibold cursor-pointer hover:bg-[#1E293B] disabled:opacity-50"
            >
              {evolvingLevel === 'major' ? '生成报告中…' : '生成大版本候选报告 (V2.0)'}
            </button>
          </div>
        </div>

        <AiGeneratingBanner
          compact
          active={evolvingLevel !== 'none'}
          title={
            evolvingLevel === 'major'
              ? '正在分析样本并生成大版本对比与风险报告（待超管复核）'
              : '正在分析样本并生成小版本对比与风险报告（待超管复核）'
          }
          estimateText="预计约 20–50 秒"
          estimateSec={35}
          tone="indigo"
        />
      </div>

      {/* Immutable Version Timeline */}
      <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#0F172A]" />
            <h2 className="text-[14.5px] font-bold text-[#0F172A]">版本历史与一键回退</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowBackups((v) => !v)}
            className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" />
            {showBackups ? '收起备份清单' : `查看备份清单 (${status?.backups.length ?? 0})`}
          </button>
        </div>

        {showBackups && (
          <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1.5 max-h-[220px] overflow-y-auto thin-scroll">
            {(status?.backups || []).length === 0 ? (
              <div className="text-[12px] text-[#64748B]">暂无备份文件，点击「立即备份」或在进化/回退时自动创建。</div>
            ) : (
              (status?.backups || []).map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] px-2 py-1.5 rounded bg-white border border-[#E2E8F0]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold font-num text-[#0F172A]">{b.version}</span>
                    <span className="text-[#475569]">{b.reason}</span>
                    <code className="text-[10.5px] text-[#64748B] font-mono">{b.fileName}</code>
                  </div>
                  <span className="text-[#64748B] font-num">
                    {b.createdAt} · {b.actor}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        <div className="space-y-2.5">
          {(status?.versions || []).map((ver: AiEvolutionVersionMeta) => {
            const badge = STATUS_BADGE[ver.status] || STATUS_BADGE.archived;
            const isExpanded = expandedVersion === ver.version;
            const detail = versionDetailMap[ver.version];
            const isActive = status?.activeVersion === ver.version;
            return (
              <div
                key={ver.version}
                className={`rounded-[8px] border p-3.5 space-y-2.5 ${
                  isActive
                    ? 'border-[#10B981] bg-[#ECFDF5]/40'
                    : ver.status === 'pending_review'
                      ? 'border-[#F59E0B] bg-[#FFFBEB]/40'
                      : 'border-[#E2E8F0] bg-white'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="text-[14px] font-bold font-num text-[#0F172A]">
                      {ver.version}
                    </span>
                    <span className={`px-2 py-0.5 rounded-[4px] border text-[10.5px] font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {ver.parentVersion && (
                      <span className="text-[11px] text-[#64748B] font-num">
                        基于 {ver.parentVersion}
                      </span>
                    )}
                    <span className="text-[11px] text-[#64748B] font-num">
                      {ver.createdAt} · {ver.createdBy}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleExpandVersion(ver.version)}
                      className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      {isExpanded ? '收起规则' : '查看规则 / 差异'}
                    </button>
                    {ver.status === 'pending_review' && (
                      <>
                        <button
                          type="button"
                          disabled={actionBusyKey === `approve:${ver.version}`}
                          onClick={() => void handleApprove(ver.version)}
                          className="px-2.5 py-1 rounded-[5px] bg-[#059669] text-white text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          人工复核并上线
                        </button>
                        <button
                          type="button"
                          disabled={actionBusyKey === `reject:${ver.version}`}
                          onClick={() => void handleReject(ver.version)}
                          className="px-2.5 py-1 rounded-[5px] bg-white border border-[#FECACA] text-[#991B1B] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          驳回
                        </button>
                      </>
                    )}
                    {!isActive && ver.status !== 'pending_review' && ver.status !== 'rejected' && (
                      <button
                        type="button"
                        disabled={actionBusyKey === `rollback:${ver.version}`}
                        onClick={() => void handleRollback(ver.version)}
                        className="px-2.5 py-1 rounded-[5px] bg-white border border-[#CBD5E1] text-[#0F172A] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-[#F1F5F9] disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        一键回退到此版本
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-[12.5px] text-[#334155] leading-relaxed">{ver.summary}</p>

                {/* Before/After Comparison & Risk Assessment Report */}
                {ver.reviewReport && (ver.status === 'pending_review' || isExpanded) && (
                  <div className="rounded-[8px] border border-[#E2E8F0] bg-white p-3.5 space-y-3 text-[12px]">
                    <div
                      className={`rounded-[6px] border px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
                        ver.reviewReport.recommendation === 'recommend_publish'
                          ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                          : ver.reviewReport.recommendation === 'wait_more_samples'
                            ? 'border-[#CBD5E1] bg-[#F8FAFC] text-[#334155]'
                            : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                      }`}
                    >
                      <span className="font-bold">
                        {ver.reviewReport.recommendation === 'recommend_publish'
                          ? '评估建议：样本较充分，可复核后发布'
                          : ver.reviewReport.recommendation === 'wait_more_samples'
                            ? '评估建议：样本偏少，建议继续积累满一周再发布'
                            : '评估建议：存在一定偏移/过拟合风险，请超管谨慎复核'}
                      </span>
                      <span className="text-[11.5px]">{ver.reviewReport.recommendationReason}</span>
                    </div>

                    {ver.reviewReport.beforeAfterComparisons.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[12px] font-bold text-[#0F172A]">进化前后对比</div>
                        <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px]">
                          <table className="w-full text-left text-[11.5px] border-collapse">
                            <thead className="bg-[#F8FAFC] text-[#475569]">
                              <tr>
                                <th className="py-2 px-3 font-semibold w-[110px]">环节</th>
                                <th className="py-2 px-3 font-semibold">当前版本表现</th>
                                <th className="py-2 px-3 font-semibold">候选版本变化与依据</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {ver.reviewReport.beforeAfterComparisons.map((row, rIdx) => (
                                <tr key={rIdx} className="align-top">
                                  <td className="py-2 px-3 font-semibold text-[#0F172A]">{row.stageLabel}</td>
                                  <td className="py-2 px-3 text-[#475569]">{row.beforeBehavior}</td>
                                  <td className="py-2 px-3 text-[#0F172A] space-y-0.5">
                                    <div>{row.afterBehavior}</div>
                                    <div className="text-[10.5px] text-[#64748B]">依据：{row.sampleBasis}</div>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
                      <div className="rounded-[6px] border border-[#C7D2FE] bg-[#EEF2FF]/60 p-3 space-y-1">
                        <div className="font-bold text-[#3730A3] inline-flex items-center gap-1">
                          <TrendingUp className="w-3.5 h-3.5" />
                          模型会往哪偏
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] text-[#1E1B4B]">
                          {(ver.reviewReport.directionShifts || []).map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3 space-y-1">
                        <div className="font-bold text-[#065F46] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          优化了什么
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] text-[#064E3B]">
                          {(ver.reviewReport.improvements || []).map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2]/70 p-3 space-y-1">
                        <div className="font-bold text-[#991B1B] inline-flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          可能会有什么问题
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] text-[#7F1D1D]">
                          {(ver.reviewReport.potentialRisks || []).map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}

                {ver.changelog && ver.changelog.length > 0 && (
                  <ul className="list-disc pl-5 text-[11.5px] text-[#475569] space-y-0.5">
                    {ver.changelog.slice(0, 6).map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                )}

                {isExpanded && detail && (
                  <div className="rounded-[6px] border border-[#E2E8F0] bg-[#FAFBFD] p-3.5 space-y-3 text-[12px]">
                    {Object.entries(LAYER_LABELS).map(([k, label]) => {
                      const layerKey = k as keyof typeof LAYER_LABELS;
                      const rules = detail.snapshot.layers?.[layerKey];
                      const diff = detail.diffAgainstActive?.perLayer?.[k];
                      return (
                        <div key={k} className="space-y-1">
                          <div className="font-semibold text-[#0F172A] flex items-center gap-2">
                            <span>{label}</span>
                            <span className="text-[10.5px] text-[#64748B] font-num">
                              {rules?.length || 0} 条
                            </span>
                            {diff && (diff.added.length > 0 || diff.removed.length > 0) && (
                              <span className="text-[10.5px] text-[#4F46E5] font-num">
                                相对 {status?.activeVersion}：+{diff.added.length} / -{diff.removed.length}
                              </span>
                            )}
                          </div>
                          {rules && rules.length > 0 ? (
                            <ul className="list-disc pl-5 space-y-0.5 text-[#334155]">
                              {rules.map((r, i) => (
                                <li key={i}>{r}</li>
                              ))}
                            </ul>
                          ) : (
                            <div className="text-[#94A3B8] text-[11.5px]">（无额外覆盖规则，走默认提示词）</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Lossless Sample Trajectory Browser */}
      <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#059669]" />
            <h2 className="text-[14.5px] font-bold text-[#0F172A]">无损修改轨迹档案</h2>
            <span className="text-[11.5px] text-[#64748B] font-num">共 {samplesTotal} 条</span>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadStatus();
              void loadSamples(sampleStage);
            }}
            className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            刷新
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {STAGE_TABS.map((t) => {
            const cnt =
              t.key === 'all' ? status?.sampleCount ?? 0 : status?.countsByStage?.[t.key] ?? 0;
            const active = sampleStage === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setSampleStage(t.key)}
                className={`px-2.5 py-1 rounded-[5px] text-[11.5px] font-medium cursor-pointer border ${
                  active
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                {t.label} ({cnt})
              </button>
            );
          })}
        </div>

        {loadingSamples ? (
          <div className="py-6 text-center text-[12px] text-[#64748B]">加载样本中…</div>
        ) : samples.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-[#64748B] rounded-[8px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC]">
            当前分类暂无修改记录。当运营在工作台修改 AI 素材、改写/手动保存笔记、复核任务或调整派单时，原稿 + 用户输入 + 改后全文会自动无损归档到这里。
          </div>
        ) : (
          <div className="space-y-2">
            {samples.map((s) => {
              const open = expandedSampleId === s.id;
              return (
                <div
                  key={s.id}
                  className="rounded-[8px] border border-[#E2E8F0] bg-[#FAFBFD] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedSampleId(open ? null : s.id)}
                    className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-[#F1F5F9] cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded bg-white border border-[#CBD5E1] text-[10.5px] font-semibold text-[#334155]">
                        {STAGE_TABS.find((t) => t.key === s.stage)?.label || s.stage}
                      </span>
                      <span className="text-[12px] font-medium text-[#0F172A] truncate max-w-[380px]">
                        {s.userInstruction || '（无指令）'}
                      </span>
                      {s.creatorName && (
                        <span className="text-[11px] text-[#64748B]">· {s.creatorName}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#64748B] font-num shrink-0">
                      <span>{s.evolutionVersionAtRun}</span>
                      <span>{s.at}</span>
                      <span>{s.actor}</span>
                      {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </div>
                  </button>
                  {open && (
                    <div className="p-3.5 border-t border-[#E2E8F0] bg-white grid grid-cols-1 lg:grid-cols-2 gap-3 text-[12px]">
                      <div className="space-y-1">
                        <div className="font-semibold text-[#475569]">修改前 / AI 原稿</div>
                        <pre className="p-2.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] max-h-[260px] overflow-y-auto whitespace-pre-wrap font-sans text-[11.5px] text-[#334155]">
                          {formatAnyValue(s.before ?? s.aiOriginal)}
                        </pre>
                      </div>
                      <div className="space-y-1">
                        <div className="font-semibold text-[#059669]">修改后终稿 / 人工判定</div>
                        <pre className="p-2.5 rounded bg-[#ECFDF5]/40 border border-[#A7F3D0] max-h-[260px] overflow-y-auto whitespace-pre-wrap font-sans text-[11.5px] text-[#064E3B]">
                          {formatAnyValue(s.after)}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
