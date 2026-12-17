import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';

interface Props {
  title?: string;
  lines: string[];
  align?: 'left' | 'right';
}

export const InfoTip: React.FC<Props> = ({ title, lines, align = 'left' }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <span ref={ref} className="relative inline-flex items-center align-middle">
      <button
        type="button"
        aria-label={title || '查看说明'}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center justify-center text-[#616773] hover:text-[#111315] transition-colors cursor-pointer p-0.5"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute z-50 top-full mt-2 w-64 rounded-lg bg-white border border-[var(--line-strong)] shadow-xl p-3.5 text-left ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {title && (
            <div className="text-[13px] font-semibold text-[#111315] mb-1.5">{title}</div>
          )}
          <ul className="space-y-1 text-[12px] text-[#3A3F47] leading-relaxed">
            {lines.map((line, i) => (
              <li key={i} className="flex items-start gap-1.5">
                <span className="text-[#E62E2D] mt-0.5">·</span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </span>
  );
};
