import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, RefreshCw } from 'lucide-react';
import { NoteRegenerationRequest } from '../../types';

const STEPS = [
  { key: 'queued', label: '已提交意见' },
  { key: 'waiting', label: '等待后台领取' },
  { key: 'running', label: 'AI 改稿与重渲' },
  { key: 'completed', label: '新版本已同步' },
] as const;

function parseRequestedAtMs(req: NoteRegenerationRequest): number | null {
  if (req.requestedAtIso) {
    const t = Date.parse(req.requestedAtIso);
    if (Number.isFinite(t)) return t;
  }
  const raw = String(req.requestedAt || '').trim();
  if (!raw) return null;
  // Format from server: "YYYY-MM-DD HH:mm" in Asia/Shanghai (+08:00)
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?$/.exec(raw);
  if (m) {
    const t = Date.parse(`${m[1]}T${m[2]}:${m[3] || '00'}+08:00`);
    if (Number.isFinite(t)) return t;
  }
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : null;
}

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return remSec > 0 ? `${min} 分 ${remSec} 秒` : `${min} 分钟`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr} 小时 ${remMin} 分` : `${hr} 小时`;
}

function computeProgressView(req: NoteRegenerationRequest) {
  if (req.status === 'completed') {
    return {
      pct: 100,
      stepIdx: 3,
      tone: 'emerald' as const,
      headline: '已按你的反馈重新生成新版本',
      subline: req.progressMessage || '新版本已同步到笔记中心，可直接查看并下发。',
    };
  }
  if (req.status === 'failed') {
    return {
      pct: Math.min(95, Math.max(15, Number(req.progress ?? 50))),
      stepIdx: 2,
      tone: 'red' as const,
      headline: '重新生成失败',
      subline: req.error || req.progressMessage || '后台执行出错，请修改意见或点击重试。',
    };
  }
  if (req.status === 'running') {
    const stagePctMap: Record<string, number> = {
      fetching_ir: 35,
      patching: 55,
      rendering: 75,
      uploading: 90,
    };
    const stageLabelMap: Record<string, string> = {
      fetching_ir: '正在读取 Layout-IR 布局快照...',
      patching: '正在调用 AI 计算定向修改 Patch...',
      rendering: '正在重新渲染受影响的笔记图片...',
      uploading: '正在回传新版本到线上...',
    };
    const rawPct =
      typeof req.progress === 'number' && Number.isFinite(req.progress)
        ? req.progress
        : stagePctMap[req.stage || ''] || 45;
    const pct = Math.min(95, Math.max(25, Math.round(rawPct)));
    return {
      pct,
      stepIdx: 2,
      tone: 'blue' as const,
      headline: 'ShowMe 正在重新生成中',
      subline: req.progressMessage || stageLabelMap[req.stage || ''] || '内置引擎正在改稿并重渲配图...',
    };
  }
  // pending (only happens for legacy notes without layout-ir.json)
  return {
    pct: Math.min(25, Math.max(10, Number(req.progress ?? 15))),
    stepIdx: 1,
    tone: 'amber' as const,
    headline: '暂未启动（缺少可编辑 Layout-IR）',
    subline:
      req.progressMessage ||
      '该篇 V1 笔记尚未携带 layout-ir.json，暂无法由 ShowMe 直接重渲；补齐后即可脱离 Hermes 独立生成。',
  };
}

interface RegenerationStatusBadgeProps {
  request?: NoteRegenerationRequest | null;
  suffixFail?: boolean;
}

export const RegenerationStatusBadge: React.FC<RegenerationStatusBadgeProps> = ({
  request,
  suffixFail = false,
}) => {
  if (!request) return null;
  if (request.status === 'running') {
    const pct = Math.min(95, Math.max(25, Math.round(Number(request.progress ?? 45))));
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#EFF6FF] border border-[#60A5FA] text-[#1D4ED8] inline-flex items-center gap-1 font-num">
        <RefreshCw className="w-2.5 h-2.5 animate-spin" />
        生成中 {pct}%
      </span>
    );
  }
  if (request.status === 'pending') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#FFFBEB] border border-[#F59E0B] text-[#92400E] inline-flex items-center gap-1">
        <Clock className="w-2.5 h-2.5" />
        {suffixFail ? '待处理 · 不及格' : '待处理'}
      </span>
    );
  }
  if (request.status === 'failed') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#FEF2F2] border border-[#F87171] text-[#991B1B] inline-flex items-center gap-1">
        <AlertCircle className="w-2.5 h-2.5" />
        重生成失败
      </span>
    );
  }
  return null;
};

interface RegenerationProgressBarProps {
  request: NoteRegenerationRequest;
  compact?: boolean;
  actions?: React.ReactNode;
}

export const RegenerationProgressBar: React.FC<RegenerationProgressBarProps> = ({
  request,
  compact = false,
  actions,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isActive = request.status === 'pending' || request.status === 'running';

  useEffect(() => {
    if (!isActive) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isActive]);

  if (request.status === 'cancelled') return null;

  const view = computeProgressView(request);
  const startMs =
    request.status === 'running' && request.startedAt
      ? Date.parse(request.startedAt) || parseRequestedAtMs(request)
      : parseRequestedAtMs(request);
  const elapsedText = isActive && startMs ? formatElapsed(nowMs - startMs) : '';

  const boxCls =
    view.tone === 'emerald'
      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
      : view.tone === 'blue'
        ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1E40AF]'
        : view.tone === 'red'
          ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
          : 'border-[#F59E0B] bg-[#FFFBEB] text-[#92400E]';

  const trackCls =
    view.tone === 'emerald'
      ? 'bg-[#D1FAE5]'
      : view.tone === 'blue'
        ? 'bg-[#DBEAFE]'
        : view.tone === 'red'
          ? 'bg-[#FEE2E2]'
          : 'bg-[#FDE68A]/70';

  const fillCls =
    view.tone === 'emerald'
      ? 'bg-[#10B981]'
      : view.tone === 'blue'
        ? 'bg-[#2563EB] regen-bar-striped'
        : view.tone === 'red'
          ? 'bg-[#EF4444]'
          : 'bg-[#D97706]';

  const Icon =
    view.tone === 'emerald'
      ? CheckCircle2
      : view.tone === 'blue'
        ? RefreshCw
        : view.tone === 'red'
          ? AlertCircle
          : Clock;

  return (
    <div className={`rounded-[7px] border px-3 py-2.5 space-y-2 text-[12px] ${boxCls}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="font-semibold flex flex-wrap items-center gap-1.5">
            <Icon
              className={`w-3.5 h-3.5 shrink-0 ${
                request.status === 'running' ? 'animate-spin' : ''
              }`}
            />
            <span>{view.headline}</span>
            <span className="px-1.5 py-0.2 rounded bg-white/80 border border-current/20 text-[10.5px] font-num font-bold">
              {view.pct}%
            </span>
            {elapsedText && (
              <span className="text-[11px] font-normal font-num opacity-85">
                · {request.status === 'running' ? '已运行' : '已等待'} {elapsedText}
              </span>
            )}
          </div>
          <div className="text-[11.5px] opacity-90 leading-snug">{view.subline}</div>
          {request.feedback && (
            <div className="text-[11.5px] break-words opacity-95">
              修改意见：{request.feedback}
            </div>
          )}
          <div className="text-[11px] font-num opacity-75">
            {request.requestedBy} · 提交 {request.requestedAt}
            {request.status === 'completed' && request.completedAt
              ? ` · 完成 ${request.completedAt}${request.completedByBatchId ? `（${request.completedByBatchId}）` : ''}`
              : ''}
            {request.updatedAt && request.status === 'running'
              ? ` · 最近心跳 ${request.updatedAt}`
              : ''}
          </div>
        </div>
        {actions && <div className="flex items-center gap-1.5 shrink-0">{actions}</div>}
      </div>

      {/* Linear Progress Bar */}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={view.pct}
        aria-label={view.headline}
        className={`w-full h-2 rounded-full overflow-hidden ${trackCls}`}
      >
        <div
          className={`h-full rounded-full transition-all duration-500 ease-out ${fillCls}`}
          style={{ width: `${view.pct}%` }}
        />
      </div>

      {/* 4-step honest stepper */}
      {!compact && (
        <div className="grid grid-cols-4 gap-1.5 text-[10.5px]">
          {STEPS.map((st, idx) => {
            const done = idx < view.stepIdx || (request.status === 'completed' && idx === 3);
            const active = !done && idx === view.stepIdx && request.status !== 'completed';
            return (
              <div
                key={st.key}
                className={`flex items-center gap-1 min-w-0 ${
                  done
                    ? 'font-semibold opacity-100'
                    : active
                      ? 'font-bold opacity-100'
                      : 'opacity-45'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    done
                      ? 'bg-[#059669]'
                      : active
                        ? view.tone === 'red'
                          ? 'bg-[#EF4444]'
                          : view.tone === 'blue'
                            ? 'bg-[#2563EB] animate-pulse'
                            : 'bg-[#D97706]'
                        : 'bg-current/35'
                  }`}
                />
                <span className="truncate">{st.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
