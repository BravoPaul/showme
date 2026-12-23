import React, { useEffect, useState } from 'react';
import { Clock, Loader2 } from 'lucide-react';

export function useElapsedSeconds(active: boolean): number {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!active) {
      setElapsed(0);
      return;
    }
    const startedAt = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => {
      setElapsed(Math.max(1, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  return elapsed;
}

export function AiEtaTag({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] text-[#64748B] font-normal whitespace-nowrap ${className}`}
    >
      <Clock className="w-3 h-3 text-[#94A3B8] shrink-0" />
      <span>{text}</span>
    </span>
  );
}

const TONE_STYLES = {
  indigo: {
    box: 'border-[#C7D2FE] bg-[#EEF2FF]/85 text-[#1E1B4B]',
    icon: 'text-[#4F46E5]',
    pill: 'bg-white/90 border-[#C7D2FE] text-[#3730A3]',
    sub: 'text-[#4338CA]',
    track: 'bg-[#E0E7FF]',
    bar: 'bg-[#4F46E5]',
  },
  rose: {
    box: 'border-[#FECDD3] bg-[#FFF1F2]/85 text-[#881337]',
    icon: 'text-[#E11D48]',
    pill: 'bg-white/90 border-[#FECDD3] text-[#BE123C]',
    sub: 'text-[#9F1239]',
    track: 'bg-[#FFE4E6]',
    bar: 'bg-[#E11D48]',
  },
  slate: {
    box: 'border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A]',
    icon: 'text-[#334155]',
    pill: 'bg-white border-[#CBD5E1] text-[#334155]',
    sub: 'text-[#475569]',
    track: 'bg-[#E2E8F0]',
    bar: 'bg-[#334155]',
  },
} as const;

export function AiGeneratingBanner({
  active,
  title,
  estimateText,
  estimateSec = 40,
  detailText,
  tone = 'indigo',
  compact = false,
  className = '',
}: {
  active: boolean;
  title: string;
  estimateText: string;
  estimateSec?: number;
  detailText?: string;
  tone?: 'indigo' | 'rose' | 'slate';
  compact?: boolean;
  className?: string;
}) {
  const elapsed = useElapsedSeconds(active);
  if (!active) return null;

  const s = TONE_STYLES[tone];
  const pct = Math.max(
    8,
    Math.min(
      92,
      Math.round(100 * (1 - Math.exp(-elapsed / Math.max(12, estimateSec * 0.55))))
    )
  );
  const autoDetail =
    elapsed < 12
      ? '正在读取账号上下文与核心素材…'
      : elapsed < estimateSec
        ? '大模型正在深度思考并生成完整内容，耗时略长但质量更稳，期间请勿刷新页面…'
        : '内容较充实，仍在持续输出中（若主通道繁忙将自动切备用模型兜底），完成后自动展示…';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-[8px] border ${s.box} ${
        compact ? 'px-3 py-2 space-y-1.5' : 'px-3.5 py-2.5 space-y-2'
      } ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Loader2 className={`w-3.5 h-3.5 animate-spin shrink-0 ${s.icon}`} />
          <span
            className={`${
              compact ? 'text-[12px]' : 'text-[12.5px]'
            } font-semibold leading-snug`}
          >
            {title}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-medium ${s.pill}`}
          >
            <Clock className="w-3 h-3 shrink-0" />
            {estimateText}
          </span>
          <span
            className={`text-[11px] font-semibold font-num tabular-nums ${s.sub}`}
          >
            已耗时 {elapsed}s
          </span>
        </div>
      </div>
      <div className={`w-full h-1.5 rounded-full overflow-hidden ${s.track}`}>
        <div
          className={`h-full rounded-full transition-all duration-700 ease-out ${s.bar}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className={`${compact ? 'text-[11px]' : 'text-[11.5px]'} leading-relaxed ${s.sub}`}>
        {detailText || autoDetail}
      </div>
    </div>
  );
}
