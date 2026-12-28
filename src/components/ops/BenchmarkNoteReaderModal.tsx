import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  MessageCircle,
  Package,
  Star,
  X,
  ZoomIn,
} from 'lucide-react';
import { HermesTemplateAssetItem } from '../../types';

interface BenchmarkNoteReaderModalProps {
  template: HermesTemplateAssetItem | null;
  initialSlideIndex?: number;
  onClose: () => void;
  onZoomImage?: (urlOrUrls: string | string[], index?: number) => void;
  onSelectTemplate?: (template: HermesTemplateAssetItem) => void;
  isSelected?: boolean;
  selectDisabled?: boolean;
}

export const BenchmarkNoteReaderModal: React.FC<BenchmarkNoteReaderModalProps> = ({
  template,
  initialSlideIndex = 0,
  onClose,
  onZoomImage,
  onSelectTemplate,
  isSelected = false,
  selectDisabled = false,
}) => {
  const ex = template?.exampleNote || null;
  const slideUrls =
    ex && ex.slideUrls.length > 0 ? ex.slideUrls : template?.previewUrls || [];
  const [slideIdx, setSlideIdx] = useState(initialSlideIndex);

  useEffect(() => {
    setSlideIdx(
      Math.min(Math.max(0, initialSlideIndex), Math.max(0, slideUrls.length - 1))
    );
  }, [template?.styleId, initialSlideIndex, slideUrls.length]);

  useEffect(() => {
    if (!template) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft') {
        setSlideIdx((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'ArrowRight') {
        setSlideIdx((prev) => Math.min(Math.max(0, slideUrls.length - 1), prev + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [template, slideUrls.length, onClose]);

  if (!template) return null;

  const activeUrl = slideUrls[slideIdx] || '';

  return (
    <div
      className="fixed inset-0 z-[55] bg-[#0F172A]/60 flex items-center justify-center p-3 lg:p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1040px] max-h-[90vh] bg-white rounded-[12px] shadow-2xl border border-[#E2E8F0] overflow-hidden flex flex-col lg:flex-row"
      >
        {/* Left: Full Multi-Slide Image Carousel */}
        <div className="lg:w-[54%] bg-[#F8FAFC] border-b lg:border-b-0 lg:border-r border-[#E2E8F0] flex flex-col min-h-[340px]">
          <div className="relative flex-1 flex items-center justify-center p-3 overflow-hidden min-h-[280px] max-h-[62vh] lg:max-h-[calc(90vh-92px)]">
            {activeUrl ? (
              <img
                src={activeUrl}
                alt={`${ex?.title || template.shortLabel} 第 ${slideIdx + 1} 页`}
                onClick={() => onZoomImage?.(slideUrls, slideIdx)}
                className="max-w-full max-h-full object-contain rounded-[6px] shadow-sm cursor-zoom-in bg-white"
              />
            ) : (
              <div className="text-[13px] text-[#94A3B8]">暂无原图</div>
            )}

            <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-[#0F172A]/75 text-white text-[11.5px] font-num font-semibold">
              {slideUrls.length > 0 ? `${slideIdx + 1} / ${slideUrls.length}` : '0 / 0'}
            </span>

            {onZoomImage && activeUrl && (
              <button
                type="button"
                onClick={() => onZoomImage(slideUrls, slideIdx)}
                title="全屏放大"
                className="absolute top-3 right-3 p-1.5 rounded-[6px] bg-[#0F172A]/65 text-white hover:bg-[#0F172A]/85 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            )}

            {slideIdx > 0 && (
              <button
                type="button"
                onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
                aria-label="上一页"
                className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 border border-[#CBD5E1] shadow flex items-center justify-center text-[#0F172A] hover:bg-white cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            {slideIdx < slideUrls.length - 1 && (
              <button
                type="button"
                onClick={() => setSlideIdx((i) => Math.min(slideUrls.length - 1, i + 1))}
                aria-label="下一页"
                className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 border border-[#CBD5E1] shadow flex items-center justify-center text-[#0F172A] hover:bg-white cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Complete 1..N Thumbnail Strip */}
          {slideUrls.length > 1 && (
            <div className="px-3 py-2.5 bg-white border-t border-[#E2E8F0] flex items-center gap-2 overflow-x-auto thin-scroll">
              {slideUrls.map((url, idx) => (
                <button
                  key={`${url}-${idx}`}
                  type="button"
                  onClick={() => setSlideIdx(idx)}
                  className={`relative w-12 h-16 rounded-[4px] overflow-hidden shrink-0 border-2 cursor-pointer transition-all ${
                    idx === slideIdx
                      ? 'border-[#E11D48] ring-2 ring-[#FFE4E6]'
                      : 'border-[#E2E8F0] opacity-75 hover:opacity-100'
                  }`}
                >
                  <img src={url} alt={`第 ${idx + 1} 页缩略图`} className="w-full h-full object-cover" />
                  <span className="absolute bottom-0 inset-x-0 bg-[#0F172A]/65 text-white text-[9.5px] font-num text-center leading-tight py-[1px]">
                    {idx + 1}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Complete Original Note Content */}
        <div className="lg:w-[46%] flex flex-col max-h-[50vh] lg:max-h-[90vh]">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-full bg-[#FFF1F2] border border-[#FECDD3] text-[#BE123C] text-[11px] font-semibold">
                  {template.benchmarkNickname}
                </span>
                <span className="text-[12px] font-bold text-[#0F172A]">{template.shortLabel}</span>
              </div>
              <div className="text-[10.5px] font-num text-[#64748B] mt-0.5 truncate">
                {template.styleId} · 真实对标原帖（完整 {slideUrls.length} 页）
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {ex?.noteUrl && (
                <a
                  href={ex.noteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2 py-1 rounded-[5px] border border-[#CBD5E1] text-[11.5px] text-[#0F172A] hover:bg-[#F8FAFC] inline-flex items-center gap-1"
                >
                  原帖 <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-[5px] text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto thin-scroll p-4 space-y-3.5">
            {ex ? (
              <>
                <h2 className="text-[16px] font-bold text-[#0F172A] leading-snug">
                  {ex.title}
                </h2>

                {ex.body ? (
                  <div className="text-[13px] leading-[1.68] text-[#334155] whitespace-pre-wrap break-words">
                    {ex.body}
                  </div>
                ) : (
                  <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2.5 text-[12.5px] text-[#64748B]">
                    原帖为纯图流零正文，核心信息全部在左侧 {ex.slideCount} 页图文内。
                  </div>
                )}

                {ex.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {ex.tags.map((tag, i) => (
                      <span
                        key={`${tag}-${i}`}
                        className="text-[12px] text-[#2563EB] bg-[#EFF6FF] px-2 py-0.5 rounded-full"
                      >
                        #{tag.replace(/^#+/, '')}
                      </span>
                    ))}
                  </div>
                )}

                <div className="pt-3 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#475569] font-num">
                  <div className="flex items-center gap-3.5">
                    <span className="inline-flex items-center gap-1">
                      <Heart className="w-3.5 h-3.5 text-[#E11D48]" />
                      {ex.likes.toLocaleString()}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Star className="w-3.5 h-3.5 text-[#F59E0B]" />
                      {ex.collected.toLocaleString()}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle className="w-3.5 h-3.5 text-[#64748B]" />
                      {ex.comments.toLocaleString()}
                    </span>
                  </div>
                  {ex.createDate && <span className="text-[11px] text-[#94A3B8]">{ex.createDate}</span>}
                </div>
              </>
            ) : (
              <div className="text-[12.5px] text-[#64748B]">暂无代表原帖正文信息</div>
            )}

            <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-2 text-[11.5px]">
              <div className="flex flex-wrap items-center gap-1.5">
                {template.requiresSku ? (
                  <span className="px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] font-semibold inline-flex items-center gap-0.5">
                    <Package className="w-3 h-3" /> 需商品图（缺图暂停派单 Muse）
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] font-medium">
                    无需商品图
                  </span>
                )}
                {template.archetypeLabels.map((lbl) => (
                  <span
                    key={lbl}
                    className="px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#475569]"
                  >
                    {lbl}
                  </span>
                ))}
              </div>
              <div className="text-[#64748B]">
                结构原语：{template.coverLayoutLabel} → {template.innerLayoutLabel}
              </div>
            </div>
          </div>

          {onSelectTemplate && (
            <div className="px-4 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="ts-btn-secondary px-3 py-1.5 text-[12.5px] cursor-pointer"
              >
                返回列表
              </button>
              <button
                type="button"
                disabled={selectDisabled}
                onClick={() => {
                  onSelectTemplate(template);
                  onClose();
                }}
                className="ts-btn-primary px-4 py-1.5 text-[12.5px] cursor-pointer disabled:opacity-50"
              >
                {isSelected ? '保持选用此模板' : '选用此模板'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
