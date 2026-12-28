import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Link2,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  Unlink,
  X,
} from 'lucide-react';
import {
  CreatorProfile,
  NoteMonitorDetailResponse,
  NoteMonitorMilestoneKey,
  NoteMonitorMilestoneMeta,
  NoteMonitorOverviewResponse,
  NoteMonitorRecord,
} from '../../types';
import { api } from '../../api';

interface NoteMonitorPanelProps {
  creatorMap: Record<string, CreatorProfile>;
  focusedXhsPostId?: string;
  onClearFocusedXhsPost?: () => void;
  onRefreshParent?: () => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_MILESTONES: NoteMonitorMilestoneMeta[] = [
  { key: 'T+6h', hours: 6, label: '6小时' },
  { key: 'T+12h', hours: 12, label: '12小时' },
  { key: 'T+24h', hours: 24, label: '24小时' },
  { key: 'T+48h', hours: 48, label: '48小时' },
  { key: 'T+72h', hours: 72, label: '72小时' },
  { key: 'T+7d', hours: 168, label: '7天' },
  { key: 'T+14d', hours: 336, label: '14天' },
  { key: 'T+30d', hours: 720, label: '30天' },
];

function fmtBjShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return String(iso);
  const bj = new Date(ms + 8 * 3600 * 1000);
  const mm = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(bj.getUTCDate()).padStart(2, '0');
  const hh = String(bj.getUTCHours()).padStart(2, '0');
  const mi = String(bj.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function fmtAge(ageHours: number | null | undefined): string {
  if (ageHours === null || ageHours === undefined || !Number.isFinite(ageHours)) return '—';
  if (ageHours < 1) return `${Math.max(1, Math.round(ageHours * 60))}m`;
  if (ageHours < 72) return `T+${Math.round(ageHours)}h`;
  return `T+${(ageHours / 24).toFixed(1)}d`;
}

function fmtNum(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return digits > 0 ? v.toFixed(digits) : Math.round(v).toLocaleString();
}

function shortMilestoneLabel(key: NoteMonitorMilestoneKey): string {
  return key.replace('T+', '');
}

const MilestoneTrendChart: React.FC<{
  record: NoteMonitorRecord;
  milestonesMeta: NoteMonitorMilestoneMeta[];
  metric: 'likes' | 'saves' | 'comments' | 'estimatedReads';
}> = ({ record, milestonesMeta, metric }) => {
  const points = useMemo(() => {
    return milestonesMeta
      .map((m, idx) => {
        const slot = record.milestones?.[m.key];
        if (!slot) return null;
        const val =
          metric === 'estimatedReads' ? (slot.estimatedReads ?? 0) : Number(slot[metric] ?? 0);
        return { key: m.key, idx, val, freshness: slot.freshness, slot };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [record, milestonesMeta, metric]);

  if (points.length === 0) {
    return (
      <div className="h-[150px] flex items-center justify-center rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] text-[12px] text-[#64748B]">
        尚未跨越 T+6h 阶梯，等待下次灰豚巡检冻结快照
      </div>
    );
  }

  const width = 540;
  const height = 160;
  const padL = 42;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(4, ...points.map((p) => p.val));
  const xFor = (idx: number) =>
    milestonesMeta.length > 1
      ? padL + (idx / (milestonesMeta.length - 1)) * plotW
      : padL + plotW / 2;
  const yFor = (val: number) => padT + plotH - (val / maxVal) * plotH;

  const polyline = points.map((p) => `${xFor(p.idx)},${yFor(p.val)}`).join(' ');

  return (
    <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[160px] overflow-visible">
        {[0, 0.5, 1].map((ratio) => {
          const y = padT + plotH * (1 - ratio);
          return (
            <g key={ratio}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="#E2E8F0" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="10" fill="#64748B">
                {Math.round(maxVal * ratio)}
              </text>
            </g>
          );
        })}
        {milestonesMeta.map((m, idx) => (
          <text key={m.key} x={xFor(idx)} y={height - 8} textAnchor="middle" fontSize="10" fill="#64748B">
            {shortMilestoneLabel(m.key)}
          </text>
        ))}
        {points.length > 1 && (
          <polyline
            fill="none"
            stroke="#E11D48"
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={polyline}
          />
        )}
        {points.map((p) => (
          <g key={p.key}>
            <circle
              cx={xFor(p.idx)}
              cy={yFor(p.val)}
              r="4.5"
              fill={p.freshness === 'pending_huitun_refresh' ? '#F59E0B' : '#E11D48'}
              stroke="#FFFFFF"
              strokeWidth="1.5"
            />
            <text
              x={xFor(p.idx)}
              y={yFor(p.val) - 9}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="600"
              fill="#0F172A"
            >
              {p.val}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
};

export const NoteMonitorPanel: React.FC<NoteMonitorPanelProps> = ({
  creatorMap,
  focusedXhsPostId,
  onClearFocusedXhsPost,
  onRefreshParent,
  onNotify,
}) => {
  const [overview, setOverview] = useState<NoteMonitorOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Filters
  const [creatorFilter, setCreatorFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'pipeline' | 'organic'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived_30d' | 'deleted'>('all');
  const [searchDraft, setSearchDraft] = useState('');

  // Export options
  const [exportMilestone, setExportMilestone] = useState<'T+7d' | 'latest' | 'T+24h'>('T+7d');
  const [onlyUnexported, setOnlyUnexported] = useState(false);
  const [markExported, setMarkExported] = useState(false);

  // Quick inline exposure edit
  const [inlineEditId, setInlineEditId] = useState('');
  const [inlineExpDraft, setInlineExpDraft] = useState('');
  const [inlineCtrDraft, setInlineCtrDraft] = useState('');
  const [savingInline, setSavingInline] = useState(false);

  // Detail drawer
  const [detail, setDetail] = useState<NoteMonitorDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [chartMetric, setChartMetric] = useState<'likes' | 'saves' | 'comments' | 'estimatedReads'>('likes');
  const [manualExp, setManualExp] = useState('');
  const [manualCtr, setManualCtr] = useState('');
  const [manualFans, setManualFans] = useState('');
  const [manualNote, setManualNote] = useState('');
  const [savingManual, setSavingManual] = useState(false);
  const [bindPostId, setBindPostId] = useState('');
  const [bindingPost, setBindingPost] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.getNoteMonitorOverview({
        creatorId: creatorFilter || undefined,
        sourceKind: sourceFilter,
        trackingStatus: statusFilter,
        search: searchDraft.trim() || undefined,
      });
      setOverview(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载效果监控失败');
    } finally {
      setLoading(false);
    }
  }, [creatorFilter, sourceFilter, statusFilter, searchDraft]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const openDetail = useCallback(
    async (trackedNoteId: string) => {
      setDetailLoading(true);
      try {
        const res = await api.getNoteMonitorDetail(trackedNoteId);
        setDetail(res);
        setManualExp(
          res.note.manualMetrics.exposure !== null && res.note.manualMetrics.exposure !== undefined
            ? String(res.note.manualMetrics.exposure)
            : ''
        );
        setManualCtr(
          res.note.manualMetrics.ctr !== null && res.note.manualMetrics.ctr !== undefined
            ? String(res.note.manualMetrics.ctr)
            : ''
        );
        setManualFans(
          res.note.manualMetrics.fansGained !== null && res.note.manualMetrics.fansGained !== undefined
            ? String(res.note.manualMetrics.fansGained)
            : ''
        );
        setManualNote(res.note.manualMetrics.note || '');
        setBindPostId(res.note.xhsPostId || '');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '加载详情失败');
      } finally {
        setDetailLoading(false);
      }
    },
    [onNotify]
  );

  // Honor external jump from XhsDraftPanel
  useEffect(() => {
    if (!focusedXhsPostId || !overview) return;
    const hit = overview.notes.find((n) => n.xhsPostId === focusedXhsPostId);
    if (hit) {
      openDetail(hit.trackedNoteId);
      onClearFocusedXhsPost?.();
    }
  }, [focusedXhsPostId, overview, openDetail, onClearFocusedXhsPost]);

  const handlePoll = async (bootstrapBaseline = false) => {
    setPolling(true);
    try {
      const res = await api.triggerNoteMonitorPoll({
        creatorId: creatorFilter || undefined,
        bootstrapBaseline,
        forceAnchorDetail: bootstrapBaseline,
      });
      if (res.overview) setOverview(res.overview);
      if (res.ok && res.summary) {
        const s = res.summary;
        onNotify(
          `灰豚巡检完成：命中 ${s.creatorsResolved}/${s.creatorsEligible} 博主，扫 ${s.notesSeen} 篇，新增 ${s.newNotesAdded}，定格 ${s.milestonesFrozen} 阶梯`
        );
        onRefreshParent?.();
      } else if (res.skipped) {
        onNotify('已有巡检任务正在运行，请稍候');
      } else {
        onNotify(res.error || '灰豚巡检失败');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '灰豚巡检失败');
      loadOverview();
    } finally {
      setPolling(false);
    }
  };

  const handleExport = async (format: 'fuxi_jsonl' | 'hermes_jsonl' | 'csv') => {
    setExporting(true);
    try {
      const res = await api.downloadNoteMonitorExport({
        format,
        milestone: exportMilestone,
        sourceKind: format === 'csv' ? sourceFilter : 'pipeline',
        onlyUnexported: format === 'csv' ? false : onlyUnexported,
        markExported: format === 'csv' ? false : markExported,
      });
      if (res.count === 0) {
        onNotify('当前筛选条件下暂无符合条件的笔记（可切换为「最新快照」或取消「仅导未导出」）');
      } else {
        onNotify(`已导出 ${res.count} 条：${res.filename}`);
      }
      if (markExported && format !== 'csv') {
        loadOverview();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const startInlineEdit = (r: NoteMonitorRecord) => {
    setInlineEditId(r.trackedNoteId);
    setInlineExpDraft(
      r.manualMetrics.exposure !== null && r.manualMetrics.exposure !== undefined
        ? String(r.manualMetrics.exposure)
        : ''
    );
    setInlineCtrDraft(
      r.manualMetrics.ctr !== null && r.manualMetrics.ctr !== undefined
        ? String(r.manualMetrics.ctr)
        : ''
    );
  };

  const saveInlineMetrics = async (trackedNoteId: string) => {
    setSavingInline(true);
    try {
      await api.updateNoteMonitorManualMetrics(trackedNoteId, {
        exposure: inlineExpDraft.trim() === '' ? null : inlineExpDraft.trim(),
        ctr: inlineCtrDraft.trim() === '' ? null : inlineCtrDraft.trim(),
      });
      setInlineEditId('');
      onNotify('已保存选填曝光/CTR（留空即存 null）');
      await loadOverview();
      onRefreshParent?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingInline(false);
    }
  };

  const saveDetailManualMetrics = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSavingManual(true);
    try {
      const res = await api.updateNoteMonitorManualMetrics(detail.note.trackedNoteId, {
        exposure: manualExp.trim() === '' ? null : manualExp.trim(),
        ctr: manualCtr.trim() === '' ? null : manualCtr.trim(),
        fansGained: manualFans.trim() === '' ? null : manualFans.trim(),
        note: manualNote,
      });
      setDetail({ ...detail, note: res.note });
      onNotify('已更新选填数据');
      await loadOverview();
      onRefreshParent?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新失败');
    } finally {
      setSavingManual(false);
    }
  };

  const handleLinkPost = async (nextPostId: string | null) => {
    if (!detail) return;
    setBindingPost(true);
    try {
      const res = await api.linkNoteMonitorPost(detail.note.trackedNoteId, nextPostId);
      setDetail({ ...detail, note: res.note });
      setBindPostId(res.note.xhsPostId || '');
      onNotify(nextPostId ? '已手工关联至 ShowMe 笔记并补齐归因' : '已解除关联，恢复为博主自发');
      await loadOverview();
      onRefreshParent?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBindingPost(false);
    }
  };

  const milestonesMeta = overview?.milestonesMeta || DEFAULT_MILESTONES;
  const health = overview?.huitunHealth;
  const auth = overview?.huitunAuth;
  const kpi = overview?.kpi;
  const creators = useMemo(
    () =>
      Object.values(creatorMap)
        .filter((c) => c.accountType !== 'platform_ai' && c.orgAdmissionStatus !== 'removed')
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
    [creatorMap]
  );

  return (
    <div className="p-4 lg:p-6 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[19px] font-bold text-[#0F172A] tracking-tight">效果监控</h1>
            {health?.status === 'ok' && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> 灰豚直连正常
              </span>
            )}
            {health?.status === 'auth_expired' && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA] inline-flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> 灰豚登录态失效
              </span>
            )}
            {health?.status === 'error' && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] inline-flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> 巡检异常
              </span>
            )}
            {(!health || health.status === 'idle') && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1]">
                待首次巡检
              </span>
            )}
          </div>
          <p className="text-[12.5px] text-[#64748B] mt-1">
            零 JustOneAPI 费用 · 100% 复用灰豚登录态追踪 8 阶梯快照（T+6h → T+30d）· 真实曝光选填不卡流程
            {health?.lastSuccessAt ? ` · 上次成功 ${fmtBjShort(health.lastSuccessAt)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={polling}
            onClick={() => handlePoll(false)}
            className="ts-btn-primary px-3 py-1.5 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${polling ? 'animate-spin' : ''}`} />
            {polling ? '巡检中...' : '立即巡检'}
          </button>
          <button
            type="button"
            disabled={polling}
            onClick={() => handlePoll(true)}
            className="ts-btn-secondary px-3 py-1.5 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Sparkles className="w-3.5 h-3.5" />
            补齐90天基线
          </button>
        </div>
      </div>

      {/* Auth expired red alert */}
      {(health?.status === 'auth_expired' || (auth && !auth.configured)) && (
        <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[#991B1B]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <div>
              <div className="font-semibold">
                {health?.status === 'auth_expired'
                  ? '灰豚登录态已失效，本轮巡检已自动熔断'
                  : '未检测到灰豚登录态文件或解密密钥'}
              </div>
              <div className="text-[11.5px] mt-0.5 text-[#7F1D1D]">
                请在本地 `fuxi/` 目录执行 <code className="bg-white/80 px-1.5 py-0.5 rounded border border-[#FECACA]">npm run huitun:auth-push</code> 刷新登录态（热重载生效，无需重启 ShowMe）。
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText('npm run huitun:auth-push').catch(() => {});
              onNotify('已复制命令 npm run huitun:auth-push');
            }}
            className="px-2.5 py-1 rounded-[5px] bg-white border border-[#FECACA] text-[#991B1B] text-[12px] font-medium hover:bg-[#FEE2E2] cursor-pointer"
          >
            复制命令
          </button>
        </div>
      )}

      {/* Weekly Manual Export Bar */}
      <div className="ts-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
          <span className="font-semibold text-[#0F172A]">周度手动投喂包</span>
          <select
            value={exportMilestone}
            onChange={(e) => setExportMilestone(e.target.value as 'T+7d' | 'latest' | 'T+24h')}
            className="ts-input px-2.5 py-1 text-[12px]"
          >
            <option value="T+7d">基准：T+7d 定稿</option>
            <option value="latest">基准：最新快照</option>
            <option value="T+24h">基准：T+24h 快反</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-[12px] text-[#475569] cursor-pointer">
            <input
              type="checkbox"
              checked={onlyUnexported}
              onChange={(e) => setOnlyUnexported(e.target.checked)}
              className="rounded border-[#CBD5E1]"
            />
            仅导未导出
          </label>
          <label className="inline-flex items-center gap-1.5 text-[12px] text-[#475569] cursor-pointer">
            <input
              type="checkbox"
              checked={markExported}
              onChange={(e) => setMarkExported(e.target.checked)}
              className="rounded border-[#CBD5E1]"
            />
            导出并标记已投喂
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting}
            onClick={() => handleExport('fuxi_jsonl')}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#E11D48]" />
            Fuxi 投喂包 (.jsonl)
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => handleExport('hermes_jsonl')}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#2563EB]" />
            Hermes 投喂包 (.jsonl)
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => handleExport('csv')}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-[#0F172A]" />
            复盘全表 (.csv)
          </button>
        </div>
      </div>

      {/* KPI Strip + Pipeline vs Organic Comparison */}
      {kpi && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
          <div className="ts-card p-3.5">
            <div className="text-[11.5px] text-[#64748B]">追踪总篇数</div>
            <div className="text-[22px] font-bold font-num text-[#0F172A] mt-0.5">{kpi.totalTracked}</div>
            <div className="text-[11.5px] text-[#64748B] mt-1 font-num">
              链路 {kpi.pipelineCount} · 自发 {kpi.organicCount} · 已删 {kpi.deletedTracked}
            </div>
          </div>
          <div className="ts-card p-3.5">
            <div className="text-[11.5px] text-[#64748B]">已达 T+7d 待投喂</div>
            <div className="text-[22px] font-bold font-num text-[#E11D48] mt-0.5">
              {kpi.t7dReadyUnexported}
            </div>
            <div className="text-[11.5px] text-[#64748B] mt-1 font-num">
              30天封档 {kpi.archivedTracked} · 追踪中 {kpi.activeTracked}
            </div>
          </div>
          <div className="ts-card p-3.5">
            <div className="text-[11.5px] text-[#64748B]">活跃博主基线覆盖</div>
            <div className="text-[22px] font-bold font-num text-[#0F172A] mt-0.5">
              {kpi.baselinesResolved}/{kpi.baselinesTotal}
            </div>
            <div className="text-[11.5px] text-[#64748B] mt-1">精确匹配（禁模糊昵称）</div>
          </div>
          <div className="ts-card p-3.5 border-l-2 border-l-[#E11D48]">
            <div className="text-[11.5px] font-semibold text-[#BE123C]">链路产出均值 ({kpi.comparison.pipeline.count} 篇)</div>
            <div className="text-[13.5px] font-semibold font-num text-[#0F172A] mt-1.5">
              赞 {fmtNum(kpi.comparison.pipeline.avgLikes, 1)} · 藏 {fmtNum(kpi.comparison.pipeline.avgSaves, 1)} · 评 {fmtNum(kpi.comparison.pipeline.avgComments, 1)}
            </div>
            <div className="text-[11.5px] text-[#64748B] mt-1 font-num">
              SLR {fmtNum(kpi.comparison.pipeline.avgSlr, 3)} · WCM {fmtNum(kpi.comparison.pipeline.avgWcm, 2)}x
            </div>
          </div>
          <div className="ts-card p-3.5 border-l-2 border-l-[#64748B]">
            <div className="text-[11.5px] font-semibold text-[#475569]">博主自发均值 ({kpi.comparison.organic.count} 篇)</div>
            <div className="text-[13.5px] font-semibold font-num text-[#0F172A] mt-1.5">
              赞 {fmtNum(kpi.comparison.organic.avgLikes, 1)} · 藏 {fmtNum(kpi.comparison.organic.avgSaves, 1)} · 评 {fmtNum(kpi.comparison.organic.avgComments, 1)}
            </div>
            <div className="text-[11.5px] text-[#64748B] mt-1 font-num">
              SLR {fmtNum(kpi.comparison.organic.avgSlr, 3)} · WCM {fmtNum(kpi.comparison.organic.avgWcm, 2)}x
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="ts-card p-3 flex flex-wrap items-center gap-2.5">
        <select
          value={creatorFilter}
          onChange={(e) => setCreatorFilter(e.target.value)}
          className="ts-input px-2.5 py-1.5 text-[12.5px] min-w-[150px]"
        >
          <option value="">全部博主</option>
          {creators.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <div className="inline-flex rounded-[6px] border border-[#E2E8F0] p-0.5 bg-[#F8FAFC]">
          {[
            { id: 'all', label: '全部来源' },
            { id: 'pipeline', label: '链路产出' },
            { id: 'organic', label: '博主自发' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSourceFilter(opt.id as 'all' | 'pipeline' | 'organic')}
              className={`px-2.5 py-1 rounded-[5px] text-[12px] cursor-pointer ${
                sourceFilter === opt.id
                  ? 'bg-white text-[#BE123C] font-semibold shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-[6px] border border-[#E2E8F0] p-0.5 bg-[#F8FAFC]">
          {[
            { id: 'all', label: '全部状态' },
            { id: 'active', label: '追踪中' },
            { id: 'archived_30d', label: '30天封档' },
            { id: 'deleted', label: '已删' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() =>
                setStatusFilter(opt.id as 'all' | 'active' | 'archived_30d' | 'deleted')
              }
              className={`px-2.5 py-1 rounded-[5px] text-[12px] cursor-pointer ${
                statusFilter === opt.id
                  ? 'bg-white text-[#0F172A] font-semibold shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="搜标题 / 博主 / 选题ID / 风格名"
            className="ts-input w-full pl-8 pr-3 py-1.5 text-[12.5px]"
          />
        </div>
      </div>

      {/* Main Monitoring Table */}
      <div className="ts-card overflow-hidden">
        {errorMsg && (
          <div className="p-4 text-[13px] text-[#991B1B] bg-[#FEF2F2] border-b border-[#FECACA]">
            {errorMsg}
          </div>
        )}
        <div className="overflow-x-auto thin-scroll">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569] text-[11.5px]">
                <th className="py-2.5 px-3 font-semibold min-w-[260px]">笔记 / 博主 / 归因</th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">发文时间</th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">最新互动 / 指标</th>
                <th className="py-2.5 px-2.5 font-semibold min-w-[330px]">
                  8 阶梯快照（绿=已刷新 / 黄=待灰豚刷新）
                </th>
                <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap min-w-[140px]">
                  真实曝光 (选填)
                </th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {loading && !overview && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#64748B]">
                    加载监控台账中...
                  </td>
                </tr>
              )}
              {!loading && (overview?.notes.length || 0) === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#64748B]">
                    <BarChart3 className="w-6 h-6 mx-auto mb-2 text-[#CBD5E1]" />
                    暂无符合条件的监控笔记，点击右上角「立即巡检」开始采集
                  </td>
                </tr>
              )}
              {(overview?.notes || []).map((r) => {
                const isInline = inlineEditId === r.trackedNoteId;
                return (
                  <tr
                    key={r.trackedNoteId}
                    className="hover:bg-[#F8FAFC] transition-colors align-top"
                  >
                    <td className="py-3 px-3">
                      <div className="flex items-start gap-2.5">
                        {r.coverUrl ? (
                          <img
                            src={r.coverUrl}
                            alt=""
                            className="w-10 h-12 rounded-[4px] object-cover border border-[#E2E8F0] shrink-0 bg-[#F1F5F9]"
                          />
                        ) : (
                          <div className="w-10 h-12 rounded-[4px] border border-[#E2E8F0] bg-[#F1F5F9] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDetail(r.trackedNoteId)}
                              className="text-left font-semibold text-[#0F172A] hover:text-[#E11D48] line-clamp-1 cursor-pointer"
                            >
                              {r.title || `笔记 ${r.huitunNoteId}`}
                            </button>
                            {r.noteUrl && (
                              <a
                                href={r.noteUrl}
                                target="_blank"
                                rel="noreferrer"
                                title="打开小红书原笔记"
                                className="text-[#94A3B8] hover:text-[#E11D48] shrink-0"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="text-[11.5px] text-[#475569] font-medium">
                              {r.creatorName}
                            </span>
                            {r.sourceKind === 'pipeline' ? (
                              <span className="px-1.5 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3] text-[10.5px] font-semibold">
                                链路产出
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1] text-[10.5px]">
                                博主自发
                              </span>
                            )}
                            {r.trackingStatus === 'deleted' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA] text-[10.5px] font-semibold">
                                已删/隐藏
                              </span>
                            )}
                            {r.trackingStatus === 'archived_30d' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#F8FAFC] text-[#64748B] border border-[#CBD5E1] text-[10.5px]">
                                30天封档
                              </span>
                            )}
                            {r.attribution?.topicId && (
                              <span className="text-[10.5px] font-num text-[#64748B]">
                                {r.attribution.topicId}
                              </span>
                            )}
                            {r.attribution?.styleLabel && (
                              <span className="px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] text-[10.5px]">
                                {r.attribution.styleLabel}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <div className="font-num text-[#0F172A]">{fmtBjShort(r.publishedAt)}</div>
                      <div className="text-[11px] text-[#64748B] font-num mt-0.5">
                        {fmtAge(r.ageHours)}
                      </div>
                    </td>

                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <div className="font-num font-semibold text-[#0F172A]">
                        赞 {r.latest.likes} · 藏 {r.latest.saves} · 评 {r.latest.comments} · 转{' '}
                        {r.latest.shares}
                      </div>
                      <div className="text-[11px] text-[#64748B] font-num mt-0.5">
                        SLR {fmtNum(r.latest.slr, 2)} · WCM {fmtNum(r.latest.wcm, 2)}x
                        {r.latest.estimatedReads !== null ? ` · 预估阅读 ${r.latest.estimatedReads}` : ''}
                      </div>
                      <div className="text-[10.5px] text-[#94A3B8] font-num mt-0.5 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" /> 灰豚 {fmtBjShort(r.latest.huitunUpdateTime)}
                      </div>
                    </td>

                    <td className="py-3 px-2.5">
                      <div className="grid grid-cols-8 gap-1">
                        {milestonesMeta.map((m) => {
                          const slot = r.milestones?.[m.key];
                          if (!slot) {
                            return (
                              <div
                                key={m.key}
                                title={`${m.label}：尚未到达`}
                                className="rounded-[4px] border border-dashed border-[#E2E8F0] px-1 py-1 text-center text-[10px] text-[#94A3B8] font-num"
                              >
                                <div>{shortMilestoneLabel(m.key)}</div>
                                <div>—</div>
                              </div>
                            );
                          }
                          const pending = slot.freshness === 'pending_huitun_refresh';
                          return (
                            <div
                              key={m.key}
                              title={`${m.label}｜赞 ${slot.likes} / 藏 ${slot.saves} / 评 ${slot.comments} / 转 ${slot.shares}\n采集：${fmtBjShort(slot.capturedAt)}\n灰豚刷新：${fmtBjShort(slot.huitunUpdateTime)}\n状态：${pending ? '待灰豚刷新' : '已定格'}`}
                              className={`rounded-[4px] border px-1 py-1 text-center text-[10px] font-num cursor-default ${
                                pending
                                  ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                                  : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                              }`}
                            >
                              <div className="opacity-80">{shortMilestoneLabel(m.key)}</div>
                              <div className="font-semibold">{slot.likes}</div>
                            </div>
                          );
                        })}
                      </div>
                    </td>

                    <td className="py-3 px-2.5 whitespace-nowrap">
                      {isInline ? (
                        <div className="space-y-1.5">
                          <input
                            type="number"
                            min={0}
                            value={inlineExpDraft}
                            onChange={(e) => setInlineExpDraft(e.target.value)}
                            placeholder="小眼睛(可空)"
                            className="ts-input w-[112px] px-2 py-1 text-[11.5px] font-num"
                          />
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="0.1"
                            value={inlineCtrDraft}
                            onChange={(e) => setInlineCtrDraft(e.target.value)}
                            placeholder="CTR %(可空)"
                            className="ts-input w-[112px] px-2 py-1 text-[11.5px] font-num"
                          />
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={savingInline}
                              onClick={() => saveInlineMetrics(r.trackedNoteId)}
                              className="px-2 py-0.5 rounded bg-[#E11D48] text-white text-[11px] font-medium cursor-pointer"
                            >
                              存
                            </button>
                            <button
                              type="button"
                              onClick={() => setInlineEditId('')}
                              className="px-2 py-0.5 rounded bg-[#F1F5F9] text-[#475569] text-[11px] cursor-pointer"
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div className="font-num text-[#0F172A]">
                            {r.manualMetrics.exposure !== null
                              ? `${r.manualMetrics.exposure.toLocaleString()} 眼`
                              : '未填 (null)'}
                          </div>
                          {r.manualMetrics.ctr !== null && (
                            <div className="text-[11px] text-[#64748B] font-num">
                              CTR {r.manualMetrics.ctr}%
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => startInlineEdit(r)}
                            className="mt-1 text-[11px] text-[#E11D48] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            {r.manualMetrics.exposure !== null ? '修改' : '补录'}
                          </button>
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openDetail(r.trackedNoteId)}
                        className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer"
                      >
                        曲线/归因
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Single-note Detail Slide-over Drawer */}
      {(detail || detailLoading) && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/40 flex justify-end"
          onClick={() => {
            if (!detailLoading) setDetail(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[640px] bg-white h-full overflow-y-auto thin-scroll shadow-2xl border-l border-[#E2E8F0] p-5 space-y-5"
          >
            {detailLoading && !detail ? (
              <div className="py-20 text-center text-[#64748B] text-[13px]">加载单篇监控详情中...</div>
            ) : (
              detail && (
                <>
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            detail.note.sourceKind === 'pipeline'
                              ? 'bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3]'
                              : 'bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1]'
                          }`}
                        >
                          {detail.note.sourceKind === 'pipeline' ? '链路产出' : '博主自发'}
                        </span>
                        <span className="text-[12px] text-[#64748B]">{detail.note.creatorName}</span>
                        <span className="text-[12px] text-[#94A3B8] font-num">
                          发布 {fmtBjShort(detail.note.publishedAt)}
                        </span>
                      </div>
                      <h2 className="text-[16px] font-bold text-[#0F172A] mt-1.5 leading-snug">
                        {detail.note.title}
                      </h2>
                      {detail.note.noteUrl && (
                        <a
                          href={detail.note.noteUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[12px] text-[#E11D48] hover:underline inline-flex items-center gap-1 mt-1"
                        >
                          打开小红书原笔记 <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDetail(null)}
                      className="p-1.5 rounded-[5px] text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Trend Chart */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="text-[13px] font-bold text-[#0F172A]">8 阶梯成长曲线</div>
                      <div className="inline-flex rounded-[5px] border border-[#E2E8F0] p-0.5 bg-[#F8FAFC] text-[11px]">
                        {[
                          { k: 'likes', l: '点赞' },
                          { k: 'saves', l: '收藏' },
                          { k: 'comments', l: '评论' },
                          { k: 'estimatedReads', l: '预估阅读' },
                        ].map((it) => (
                          <button
                            key={it.k}
                            type="button"
                            onClick={() =>
                              setChartMetric(
                                it.k as 'likes' | 'saves' | 'comments' | 'estimatedReads'
                              )
                            }
                            className={`px-2 py-0.5 rounded-[4px] cursor-pointer ${
                              chartMetric === it.k
                                ? 'bg-white text-[#BE123C] font-semibold'
                                : 'text-[#64748B]'
                            }`}
                          >
                            {it.l}
                          </button>
                        ))}
                      </div>
                    </div>
                    <MilestoneTrendChart
                      record={detail.note}
                      milestonesMeta={detail.milestonesMeta}
                      metric={chartMetric}
                    />
                  </div>

                  {/* Attribution & Manual Binding */}
                  <div className="ts-card p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-bold text-[#0F172A]">归因与 ShowMe 绑定</span>
                      {detail.note.matchedBy && (
                        <span className="text-[11px] text-[#64748B]">
                          匹配方式：{detail.note.matchedBy}
                        </span>
                      )}
                    </div>
                    {detail.note.attribution ? (
                      <div className="grid grid-cols-2 gap-2 text-[12px] bg-[#F8FAFC] rounded-[6px] p-2.5 border border-[#E2E8F0]">
                        <div>
                          <span className="text-[#64748B]">Fuxi 选题：</span>
                          <span className="font-num font-semibold text-[#0F172A]">
                            {detail.note.attribution.topicId || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">Hermes 笔记：</span>
                          <span className="font-num font-semibold text-[#0F172A]">
                            {detail.note.attribution.hermesNoteId || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">视觉模板：</span>
                          <span className="text-[#0F172A]">
                            {detail.note.attribution.visualTemplate || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">风格版本：</span>
                          <span className="text-[#0F172A]">
                            {detail.note.attribution.styleLabel ||
                              detail.note.attribution.subVariant ||
                              '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">封面类型：</span>
                          <span className="text-[#0F172A]">
                            {detail.note.attribution.coverVisualType || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#64748B]">钩子/主 SKU：</span>
                          <span className="text-[#0F172A]">
                            {detail.note.attribution.hookType || '—'} /{' '}
                            {detail.note.attribution.fuxiPrimarySku || '—'}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="text-[12px] text-[#64748B]">
                        当前归类为「博主自发」。若博主发笔记时大改了标题，可在下方手工绑定到对应的 ShowMe 笔记。
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select
                        value={bindPostId}
                        onChange={(e) => setBindPostId(e.target.value)}
                        className="ts-input flex-1 min-w-[200px] px-2.5 py-1.5 text-[12px]"
                      >
                        <option value="">-- 选择要关联的 ShowMe 笔记 --</option>
                        {detail.candidatePosts.map((p) => (
                          <option key={p.id} value={p.id}>
                            [{p.dateStr}] {p.title}
                            {p.styleLabel ? ` · ${p.styleLabel}` : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={bindingPost || !bindPostId}
                        onClick={() => handleLinkPost(bindPostId)}
                        className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Link2 className="w-3.5 h-3.5" /> 绑定
                      </button>
                      {detail.note.xhsPostId && (
                        <button
                          type="button"
                          disabled={bindingPost}
                          onClick={() => handleLinkPost(null)}
                          className="px-2.5 py-1.5 rounded-[5px] border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Unlink className="w-3.5 h-3.5" /> 解绑
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Optional Manual Exposure Form */}
                  <form onSubmit={saveDetailManualMetrics} className="ts-card p-3.5 space-y-2.5">
                    <div className="text-[13px] font-bold text-[#0F172A]">
                      选填真实曝光 / CTR（留空即存 null，不卡流程）
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-[11px] text-[#64748B]">真实曝光 (小眼睛)</label>
                        <input
                          type="number"
                          min={0}
                          value={manualExp}
                          onChange={(e) => setManualExp(e.target.value)}
                          placeholder="留空=null"
                          className="ts-input w-full px-2.5 py-1.5 text-[12px] font-num mt-0.5"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-[#64748B]">封面 CTR (%)</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="0.1"
                          value={manualCtr}
                          onChange={(e) => setManualCtr(e.target.value)}
                          placeholder="例如 12.5"
                          className="ts-input w-full px-2.5 py-1.5 text-[12px] font-num mt-0.5"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-[#64748B]">单篇涨粉</label>
                        <input
                          type="number"
                          min={0}
                          value={manualFans}
                          onChange={(e) => setManualFans(e.target.value)}
                          placeholder="留空=null"
                          className="ts-input w-full px-2.5 py-1.5 text-[12px] font-num mt-0.5"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] text-[#64748B]">复盘备注</label>
                      <input
                        value={manualNote}
                        onChange={(e) => setManualNote(e.target.value)}
                        placeholder="如：主图换白底后 CTR 明显提升"
                        className="ts-input w-full px-2.5 py-1.5 text-[12px] mt-0.5"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingManual}
                        className="ts-btn-primary px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-60"
                      >
                        {savingManual ? '保存中...' : '保存选填数据'}
                      </button>
                    </div>
                  </form>

                  {/* Comment Insights */}
                  {detail.note.commentInsights &&
                    (detail.note.commentInsights.hotWords.length > 0 ||
                      detail.note.commentInsights.emotion) && (
                      <div className="ts-card p-3.5 space-y-2">
                        <div className="text-[13px] font-bold text-[#0F172A]">灰豚评论热词与情绪</div>
                        {detail.note.commentInsights.emotion && (
                          <div className="flex flex-wrap gap-1.5">
                            {Object.entries(detail.note.commentInsights.emotion).map(([k, v]) => (
                              <span
                                key={k}
                                className="px-2 py-0.5 rounded-full text-[11px] bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569] font-num"
                              >
                                {k}: {String(v)}
                              </span>
                            ))}
                          </div>
                        )}
                        {detail.note.commentInsights.hotWords.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {detail.note.commentInsights.hotWords.map((hw) => (
                              <span
                                key={hw.word}
                                className="px-2 py-0.5 rounded bg-[#FFF1F2] text-[#9F1239] text-[11px] font-num"
                              >
                                {hw.word} ({hw.count})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                  {/* Raw Snapshot Audit Table */}
                  <div className="space-y-2">
                    <div className="text-[13px] font-bold text-[#0F172A]">
                      原始快照审计记录（共 {detail.note.snapshots?.length || 0} 条）
                    </div>
                    <div className="overflow-x-auto rounded-[6px] border border-[#E2E8F0]">
                      <table className="w-full text-left text-[11.5px] border-collapse">
                        <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                          <tr>
                            <th className="py-2 px-2.5">采集时间</th>
                            <th className="py-2 px-2.5">灰豚刷新时间</th>
                            <th className="py-2 px-2">阶梯</th>
                            <th className="py-2 px-2 font-num">赞</th>
                            <th className="py-2 px-2 font-num">藏</th>
                            <th className="py-2 px-2 font-num">评</th>
                            <th className="py-2 px-2 font-num">转</th>
                            <th className="py-2 px-2 font-num">预估阅读</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9] font-num">
                          {[...(detail.note.snapshots || [])].reverse().map((s, idx) => (
                            <tr key={`${s.capturedAt}-${idx}`}>
                              <td className="py-1.5 px-2.5">{fmtBjShort(s.capturedAt)}</td>
                              <td className="py-1.5 px-2.5 text-[#64748B]">
                                {fmtBjShort(s.huitunUpdateTime)}
                              </td>
                              <td className="py-1.5 px-2">
                                {s.milestoneKey ? (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                                      s.freshness === 'pending_huitun_refresh'
                                        ? 'bg-[#FFFBEB] text-[#92400E]'
                                        : 'bg-[#ECFDF5] text-[#065F46]'
                                    }`}
                                  >
                                    {s.milestoneKey}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-1.5 px-2">{s.likes}</td>
                              <td className="py-1.5 px-2">{s.saves}</td>
                              <td className="py-1.5 px-2">{s.comments}</td>
                              <td className="py-1.5 px-2">{s.shares}</td>
                              <td className="py-1.5 px-2">{s.estimatedReads ?? '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
};
