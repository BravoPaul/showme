import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Heart,
  Image as ImageIcon,
  MessageCircle,
  Plus,
  Search,
  Share2,
  Smartphone,
  Star,
  ZoomIn,
} from 'lucide-react';
import { VideoScriptData } from '../types';

export interface XhsOneToOnePreviewProps {
  authorName: string;
  authorHandle?: string;
  avatarText?: string;
  niche?: string;
  title: string;
  body: string;
  tags: string[];
  imageUrls: string[];
  contentFormat?: 'image_post' | 'video_script';
  videoScript?: VideoScriptData | null;
  activeSlideIndex?: number;
  onSlideChange?: (idx: number) => void;
  onZoomImage?: (urlOrUrls: string | string[], index?: number) => void;
  statusBadge?: string;
  dateLabel?: string;
  compact?: boolean;
  fluid?: boolean;
  fitViewport?: boolean;
  isDraftPreview?: boolean;
  coverHeadlineOverlay?: string;
  hideOuterHeader?: boolean;
  theme?: 'saas' | 'warm';
  footerNote?: React.ReactNode;
}

function getNicheSampleComment(nicheRaw?: string): { avatar: string; author: string; text: string } {
  const s = String(nicheRaw || '');
  if (/(烘焙|甜品|蛋糕|美食|餐饮|咖啡|茶饮|面包|厨)/.test(s)) {
    return {
      avatar: '糖',
      author: '爱吃甜品的阿糖',
      text: '这个切面看着也太治愈了吧！请问甜度高不高，日常吃会腻吗？',
    };
  }
  if (/(穿搭|服装|女装|买手|时尚|显瘦|饰品)/.test(s)) {
    return {
      avatar: '梨',
      author: '梨形身材小七',
      text: '版型看着好利落呀！请问 160 小个子穿会不会压身高呀？',
    };
  }
  if (/(母婴|育儿|宝妈|辅食|早教|童装)/.test(s)) {
    return {
      avatar: '团',
      author: '团子妈妈',
      text: '太实用了直接收藏！请问平时用起来好不好清洗呀？',
    };
  }
  if (/(家居|软装|收纳|装修|租房)/.test(s)) {
    return {
      avatar: '橘',
      author: '爱折腾小家',
      text: '这个布置细节太戳我了，小户型抄作业完全不踩雷！',
    };
  }
  if (/(护肤|美妆|痘|敏肌|油皮|医美|成分|皮肤)/.test(s)) {
    return {
      avatar: '评',
      author: '预览示意',
      text: '发布至小红书后，此处将展示真实读者的评论与互动反馈。',
    };
  }
  return {
    avatar: '评',
    author: '预览示意',
    text: '发布至小红书后，此处将展示真实读者的评论与互动反馈。',
  };
}

/**
 * 严格按标准 iPhone 17 屏幕比例渲染小红书手机端预览：
 * - iPhone 17 6.3 英寸超视网膜 XDR 显示屏：2622 × 1206 px（逻辑视口 402 × 874 pt，精确比例 402/874 ≈ 9:19.56）
 * - 外壳固定比例，绝不随正文长度拉伸变形；内容在手机屏内上下自然滑动，还原真机首屏露出与滚动手感。
 */
export const XhsOneToOnePreview: React.FC<XhsOneToOnePreviewProps> = ({
  authorName,
  authorHandle,
  avatarText,
  niche,
  title,
  body,
  tags,
  imageUrls,
  contentFormat = 'image_post',
  videoScript = null,
  activeSlideIndex,
  onSlideChange,
  onZoomImage,
  statusBadge,
  dateLabel = '今天 广东',
  compact = false,
  fluid = false,
  fitViewport = false,
  isDraftPreview = true,
  coverHeadlineOverlay,
  hideOuterHeader = false,
  theme = 'saas',
  footerNote,
}) => {
  const hasVideoScript = contentFormat === 'video_script' && Boolean(videoScript);
  const [viewMode, setViewMode] = useState<'detail' | 'feed' | 'script'>(
    hasVideoScript ? 'script' : 'detail'
  );
  const [internalSlide, setInternalSlide] = useState(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [fittedWidth, setFittedWidth] = useState<number>(compact ? 288 : 310);

  useEffect(() => {
    if (!fitViewport) return;
    const el = stageRef.current;
    if (!el) return;
    const compute = () => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      // Account for 7px bezel padding around aspect-[402/874] inner screen:
      // outerHeight = (outerWidth - 14) * (874 / 402) + 14
      const safeH = Math.min(rect.height, window.innerHeight - 96);
      const maxWByHeight = Math.floor(Math.max(0, safeH - 8 - 14) * (402 / 874) + 14);
      const maxWByWidth = Math.floor(Math.max(0, rect.width - 8));
      const nextW = Math.min(430, maxWByWidth, maxWByHeight);
      if (nextW >= 160) {
        setFittedWidth((prev) => (Math.abs(prev - nextW) >= 1 ? nextW : prev));
      }
    };
    compute();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(compute);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', compute);
    return () => window.removeEventListener('resize', compute);
  }, [fitViewport]);

  useEffect(() => {
    if (!hasVideoScript && viewMode === 'script') {
      setViewMode('detail');
    }
  }, [hasVideoScript, viewMode]);

  const safeImages = (imageUrls || []).filter(Boolean);
  const currentSlide =
    typeof activeSlideIndex === 'number'
      ? Math.min(Math.max(0, activeSlideIndex), Math.max(0, safeImages.length - 1))
      : Math.min(internalSlide, Math.max(0, safeImages.length - 1));

  useEffect(() => {
    if (internalSlide >= safeImages.length && safeImages.length > 0) {
      setInternalSlide(0);
    }
  }, [safeImages.length, internalSlide]);

  const setSlide = (next: number) => {
    const clamped = Math.min(Math.max(0, next), Math.max(0, safeImages.length - 1));
    setInternalSlide(clamped);
    onSlideChange?.(clamped);
  };

  const displayHandle = (authorHandle || authorName || '博主').replace(/^@/, '');
  const initial = (avatarText || displayHandle || '博').slice(0, 1);
  const cleanTags = (tags || [])
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t : `#${t}`));
  const activeImg = safeImages[currentSlide] || '';
  const sampleComment = getNicheSampleComment(`${niche || ''} ${title || ''} ${cleanTags.join(' ')}`);
  const isWarm = theme === 'warm';

  return (
    <div
      className={
        fitViewport
          ? 'h-full w-full flex flex-col min-h-0 overflow-hidden gap-2'
          : 'space-y-2.5 w-full flex flex-col items-center'
      }
    >
      {/* Compact Single-Line Control Bar for fitViewport mode */}
      {fitViewport ? (
        <div className="w-full flex items-center justify-between gap-1.5 shrink-0 flex-wrap">
          <div
            className={`inline-flex p-0.5 text-[11px] font-medium shrink-0 ${
              isWarm ? 'rounded-full bg-[#F7EFE5]' : 'rounded-[5px] bg-[#F3F5F8] border border-[#E2E8F0]'
            }`}
          >
            {hasVideoScript && (
              <button
                type="button"
                onClick={() => setViewMode('script')}
                className={`px-2 py-0.5 cursor-pointer transition-colors inline-flex items-center gap-1 ${
                  isWarm ? 'rounded-full' : 'rounded-[4px]'
                } ${
                  viewMode === 'script'
                    ? isWarm
                      ? 'bg-[#C44125] text-white'
                      : 'bg-white text-[#BE123C] font-semibold shadow-2xs'
                    : isWarm
                      ? 'text-[#7A6A60]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Film className="w-3 h-3" />
                口播
              </button>
            )}
            <button
              type="button"
              onClick={() => setViewMode('detail')}
              className={`px-2 py-0.5 cursor-pointer transition-colors ${
                isWarm ? 'rounded-full' : 'rounded-[4px]'
              } ${
                viewMode === 'detail'
                  ? isWarm
                    ? 'bg-[#C44125] text-white'
                    : 'bg-white text-[#BE123C] font-semibold shadow-2xs'
                  : isWarm
                    ? 'text-[#7A6A60]'
                    : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              详情页
            </button>
            <button
              type="button"
              onClick={() => setViewMode('feed')}
              className={`px-2 py-0.5 cursor-pointer transition-colors ${
                isWarm ? 'rounded-full' : 'rounded-[4px]'
              } ${
                viewMode === 'feed'
                  ? isWarm
                    ? 'bg-[#C44125] text-white'
                    : 'bg-white text-[#BE123C] font-semibold shadow-2xs'
                  : isWarm
                    ? 'text-[#7A6A60]'
                    : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              发现页
            </button>
          </div>
          {viewMode === 'detail' && safeImages.length > 1 && (
            <div className="flex items-center gap-1 flex-wrap">
              {safeImages.map((u, idx) => (
                <button
                  key={`fit-jump-${u}-${idx}`}
                  type="button"
                  onClick={() => setSlide(idx)}
                  className={`px-1.5 py-0.5 text-[10.5px] font-medium font-num cursor-pointer transition-colors ${
                    isWarm ? 'rounded-full' : 'rounded-[4px]'
                  } ${
                    idx === currentSlide
                      ? isWarm
                        ? 'bg-[#2B211B] text-white'
                        : 'bg-[#0F172A] text-white'
                      : isWarm
                        ? 'bg-white text-[#7A6A60] border border-[#ECE2D6]'
                        : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-[#F3F5F8]'
                  }`}
                >
                  图{idx + 1}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Header & View Switcher (Outside the Phone Screen) */}
          {!hideOuterHeader && (
            <div className="w-full flex flex-wrap items-center justify-between gap-2">
              <div className={`inline-flex items-center gap-1.5 text-[12.5px] font-semibold ${isWarm ? 'text-[#2B211B]' : 'text-[#0F172A]'}`}>
                <Smartphone className={`w-4 h-4 ${isWarm ? 'text-[#C44125]' : 'text-[#E11D48]'}`} />
                <span>iPhone 17 · 小红书 1:1</span>
                {statusBadge && (
                  <span className={`text-[11px] font-medium px-2 py-0.5 ${isWarm ? 'rounded-full bg-[#FFF0E6] text-[#9E3B22]' : 'rounded-[4px] bg-[#FFF1F2] text-[#BE123C]'}`}>
                    {statusBadge}
                  </span>
                )}
              </div>
              <div className={`inline-flex p-0.5 text-[11px] font-medium ${isWarm ? 'rounded-full bg-[#F7EFE5]' : 'rounded-[5px] bg-white border border-[#E2E8F0]'}`}>
                {hasVideoScript && (
                  <button
                    type="button"
                    onClick={() => setViewMode('script')}
                    className={`px-2 py-1 cursor-pointer transition-colors inline-flex items-center gap-1 ${isWarm ? 'rounded-full' : 'rounded-[4px]'} ${
                      viewMode === 'script'
                        ? isWarm
                          ? 'bg-[#C44125] text-white'
                          : 'bg-[#FFF1F2] text-[#BE123C] font-semibold'
                        : isWarm
                          ? 'text-[#7A6A60]'
                          : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <Film className="w-3 h-3" />
                    口播脚本提词
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewMode('detail')}
                  className={`px-2 py-1 cursor-pointer transition-colors ${isWarm ? 'rounded-full' : 'rounded-[4px]'} ${
                    viewMode === 'detail'
                      ? isWarm
                        ? 'bg-[#C44125] text-white'
                        : 'bg-[#FFF1F2] text-[#BE123C] font-semibold'
                      : isWarm
                        ? 'text-[#7A6A60]'
                        : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  笔记详情页
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('feed')}
                  className={`px-2 py-1 cursor-pointer transition-colors ${isWarm ? 'rounded-full' : 'rounded-[4px]'} ${
                    viewMode === 'feed'
                      ? isWarm
                        ? 'bg-[#C44125] text-white'
                        : 'bg-[#FFF1F2] text-[#BE123C] font-semibold'
                      : isWarm
                        ? 'text-[#7A6A60]'
                        : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  发现页封面
                </button>
              </div>
            </div>
          )}

          {/* External Quick Slide Jump Bar (Keeps Inside of Phone 100% Authentic) */}
          {viewMode === 'detail' && safeImages.length > 1 && (
            <div className="w-full flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 flex-wrap">
                {safeImages.map((u, idx) => (
                  <button
                    key={`jump-${u}-${idx}`}
                    type="button"
                    onClick={() => setSlide(idx)}
                    className={`px-2 py-0.5 text-[11px] font-medium font-num cursor-pointer transition-colors ${isWarm ? 'rounded-full' : 'rounded-[4px]'} ${
                      idx === currentSlide
                        ? isWarm
                          ? 'bg-[#2B211B] text-white'
                          : 'bg-[#0F172A] text-white'
                        : isWarm
                          ? 'bg-white text-[#7A6A60] border border-[#ECE2D6]'
                          : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-[#F3F5F8]'
                    }`}
                  >
                    {idx === 0 ? '图 1 首图' : `图 ${idx + 1}`}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-[#64748B] shrink-0">屏内可上下滑动</span>
            </div>
          )}
        </>
      )}

      {/* Strict Standard iPhone 17 Viewport: 402 × 874 pt (exact 402/874 aspect ratio) */}
      <div
        ref={stageRef}
        className={
          fitViewport
            ? 'flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden'
            : 'w-full flex justify-center'
        }
      >
        <div
          data-testid="xhs-phone-bezel"
          style={fitViewport ? { width: fittedWidth } : undefined}
          className={`rounded-[40px] p-[7px] bg-[#0F172A] shadow-xl ring-1 ring-[#1E293B] shrink-0 ${
            fitViewport
              ? ''
              : `w-full mx-auto ${fluid ? 'max-w-[460px]' : compact ? 'max-w-[288px]' : 'max-w-[328px]'}`
          }`}
        >
        <div className="relative w-full aspect-[402/874] rounded-[35px] bg-white overflow-hidden flex flex-col select-none">
          {/* Fixed Top: iPhone 17 Dynamic Island Status Bar */}
          <div className="h-[34px] px-5 bg-white flex items-center justify-between shrink-0 z-20">
            <span className="text-[11px] font-semibold text-[#111315] font-num tracking-tight">
              16:25
            </span>
            <div className="w-[82px] h-[20px] rounded-full bg-[#111315]" />
            <div className="flex items-center gap-1 text-[10px] font-semibold text-[#111315] font-num">
              <span>5G</span>
              <span className="inline-flex items-center border border-[#111315] rounded-[3px] px-[2px] py-[1px] leading-none text-[8px]">
                88
              </span>
            </div>
          </div>

          {viewMode === 'script' && hasVideoScript && videoScript ? (
            <>
              <div className="h-[40px] px-3 bg-[#0F172A] text-white flex items-center justify-between gap-2 shrink-0 z-20">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Film className="w-4 h-4 text-[#FDA4AF] shrink-0" />
                  <span className="text-[12px] font-semibold truncate">
                    口播提词器 · {videoScript.segments?.length || 0} 段分镜
                  </span>
                </div>
                <span className="font-num text-[10px] px-2 py-0.5 rounded-full bg-white/15 text-white shrink-0">
                  约{' '}
                  {(videoScript.segments || []).reduce(
                    (sum, s) => sum + Number(s.durationSec || 12),
                    3
                  )}
                  s
                </span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain phone-scroll bg-[#111827] text-white p-3.5 space-y-3 select-text">
                {title?.trim() && (
                  <div className="text-[12px] text-white/75 leading-snug border-b border-white/10 pb-2">
                    标题：{title.trim()}
                  </div>
                )}

                <div className="rounded-[12px] bg-[#E11D48]/20 border border-[#FB7185]/45 p-3 space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-[#FDA4AF]">
                    黄金 3 秒开场（先抓人）
                  </div>
                  <div className="text-[14px] font-semibold leading-[1.55] text-white whitespace-pre-line">
                    {videoScript.hook3s || '（尚未填写开场钩子）'}
                  </div>
                </div>

                {(videoScript.segments || []).map((seg, idx) => (
                  <div
                    key={`seg-${idx}`}
                    className="rounded-[12px] bg-white/[0.07] border border-white/12 p-3 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="font-semibold text-[#FDE68A]">
                        第 {idx + 1} 段口播
                      </span>
                      <span className="font-num text-white/60">
                        {seg.durationSec ? `${seg.durationSec} 秒` : '10-15 秒'}
                      </span>
                    </div>
                    <div className="text-[13.5px] leading-[1.6] text-white whitespace-pre-line">
                      {seg.spokenText || '（待补充口播词）'}
                    </div>
                    {seg.visualTip && (
                      <div className="text-[11px] leading-[1.45] text-[#93C5FD] bg-white/[0.05] rounded-[8px] px-2 py-1">
                        镜头提示：{seg.visualTip}
                      </div>
                    )}
                  </div>
                ))}

                <div className="rounded-[12px] bg-[#065F46]/35 border border-[#34D399]/35 p-3 space-y-1">
                  <div className="text-[10px] font-semibold text-[#6EE7B7]">
                    结尾互动引导（拉评论/收藏）
                  </div>
                  <div className="text-[13px] leading-[1.55] text-white whitespace-pre-line">
                    {videoScript.endingCta || '（尚未填写结尾引导）'}
                  </div>
                </div>

                {cleanTags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {cleanTags.map((tag, i) => (
                      <span key={`sc-tag-${tag}-${i}`} className="text-[11px] text-[#93C5FD]">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-[#0F172A] border-t border-white/10 shrink-0 z-20">
                <div className="h-[34px] px-3 flex items-center justify-between text-[10.5px] text-white/70">
                  <span>{displayHandle}</span>
                  <span>屏内滑动提词录制</span>
                </div>
                <div className="h-[14px] flex items-center justify-center">
                  <div className="w-[108px] h-[4px] rounded-full bg-white/75" />
                </div>
              </div>
            </>
          ) : viewMode === 'detail' ? (
            <>
              {/* Fixed Top: Xiaohongshu Detail Author Navigation Bar */}
              <div className="h-[40px] px-3 bg-white flex items-center justify-between gap-2 shrink-0 z-20 border-b border-black/[0.04]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ChevronLeft className="w-5 h-5 text-[#111315] shrink-0 -ml-1" />
                  <div className="w-6 h-6 rounded-full bg-gradient-to-br from-[#FF2442] to-[#FF6B6B] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                    {initial}
                  </div>
                  <span className="text-[13px] font-medium text-[#111315] truncate">
                    {displayHandle}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-2.5 py-[5px] rounded-full border border-[#FF2442] text-[#FF2442] text-[11px] font-semibold leading-none">
                    关注
                  </span>
                  <Share2 className="w-4 h-4 text-[#111315]" />
                </div>
              </div>

              {/* Scrollable Middle Viewport (Authentic iPhone 17 Screen Scroll) */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain phone-scroll bg-white">
                {/* 3:4 Native Xiaohongshu Photo Carousel */}
                <div className="relative aspect-[3/4] w-full bg-[#F5F6F8] overflow-hidden group">
                  {activeImg ? (
                    <>
                      <img
                        src={activeImg}
                        alt={`预览图 ${currentSlide + 1}`}
                        onClick={() => onZoomImage?.(safeImages, currentSlide)}
                        className={`w-full h-full object-cover ${onZoomImage ? 'cursor-zoom-in' : ''}`}
                      />
                      {currentSlide === 0 && coverHeadlineOverlay?.trim() && (
                        <div className="absolute bottom-3 left-3 right-3 pointer-events-none">
                          <span className="inline-block px-2.5 py-1 rounded-[4px] bg-[#0F172A]/88 text-white text-[14px] font-bold leading-snug">
                            {coverHeadlineOverlay.trim()}
                          </span>
                        </div>
                      )}
                      {safeImages.length > 1 && (
                        <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/50 text-white text-[10px] font-num">
                          {currentSlide + 1}/{safeImages.length}
                        </div>
                      )}
                      {onZoomImage && (
                        <button
                          type="button"
                          onClick={() => onZoomImage(safeImages, currentSlide)}
                          className="absolute bottom-2.5 right-2.5 px-2 py-1 rounded-full bg-black/55 text-white text-[10px] inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                        >
                          <ZoomIn className="w-3 h-3" />
                          放大
                        </button>
                      )}
                      {safeImages.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={currentSlide <= 0}
                            onClick={() => setSlide(currentSlide - 1)}
                            aria-label="上一张"
                            className="absolute left-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/40 hover:bg-black/65 disabled:opacity-15 text-white flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={currentSlide >= safeImages.length - 1}
                            onClick={() => setSlide(currentSlide + 1)}
                            aria-label="下一张"
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/40 hover:bg-black/65 disabled:opacity-15 text-white flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </>
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-[#9CA3AF] gap-1.5 px-6 text-center">
                      <ImageIcon className="w-7 h-7 opacity-50" />
                      <span className="text-[11px]">暂未排入配图</span>
                    </div>
                  )}
                </div>

                {/* Native Subtle Dot Indicator */}
                {safeImages.length > 1 && (
                  <div className="h-[18px] flex items-center justify-center gap-1 bg-white">
                    {safeImages.map((u, idx) => (
                      <button
                        key={`dot-${u}-${idx}`}
                        type="button"
                        onClick={() => setSlide(idx)}
                        aria-label={`第 ${idx + 1} 张`}
                        className={`w-1.5 h-1.5 rounded-full transition-colors cursor-pointer ${
                          idx === currentSlide ? 'bg-[#FF2442]' : 'bg-[#D8DCE3]'
                        }`}
                      />
                    ))}
                  </div>
                )}

                {/* Title, Body, Hashtags & Comments Preview (Natural Vertical Flow) */}
                <div className="px-3.5 pt-1.5 pb-6 space-y-2 select-text">
                  <div className="text-[15px] font-semibold text-[#111315] leading-[1.38] break-words">
                    {title?.trim() || '（尚未填写小红书标题）'}
                  </div>

                  <div className="text-[13.5px] text-[#22252A] leading-[1.62] whitespace-pre-line break-words">
                    {body?.trim() || '（尚未填写小红书正文）'}
                  </div>

                  {cleanTags.length > 0 && (
                    <div className="flex flex-wrap gap-x-1.5 gap-y-0.5 pt-0.5">
                      {cleanTags.map((tag, i) => (
                        <span key={`${tag}-${i}`} className="text-[13px] text-[#13386C]">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="text-[11px] text-[#9CA3AF] pt-1 font-num">{dateLabel}</div>

                  {/* Subtle Authentic Comment Divider Below Fold */}
                  {/* Comment Preview */}
                  <div className="pt-3 mt-2 border-t border-black/[0.06] space-y-2">
                    <div className="text-[11px] text-[#616773] font-num">
                      {isDraftPreview ? '评论区预览（发布后产生真实互动）' : '精选评论预览'}
                    </div>
                    <div className="flex items-start gap-2">
                      <div className="w-6 h-6 rounded-full bg-[#ECEEF2] text-[#616773] text-[10px] font-semibold flex items-center justify-center shrink-0">
                        {sampleComment.avatar}
                      </div>
                      <div className="text-[11.5px] leading-[1.45] space-y-0.5">
                        <div className="text-[#8E95A2]">{sampleComment.author}</div>
                        <div className="text-[#22252A]">{sampleComment.text}</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Fixed Bottom: Xiaohongshu Engagement Bar + iOS Home Indicator */}
              <div className="bg-white border-t border-black/[0.06] shrink-0 z-20">
                <div className="h-[42px] px-3 flex items-center justify-between gap-2.5">
                  <div className="flex-1 h-[30px] rounded-full bg-[#F5F6F8] px-3 flex items-center text-[11.5px] text-[#8E95A2]">
                    说点什么...
                  </div>
                  <div className="flex items-center gap-2.5 text-[#111315] text-[11px] font-num shrink-0">
                    <span className="inline-flex items-center gap-0.5">
                      <Heart className="w-4 h-4" />
                      {isDraftPreview ? '赞' : '128'}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Star className="w-4 h-4" />
                      {isDraftPreview ? '藏' : '64'}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <MessageCircle className="w-4 h-4" />
                      {isDraftPreview ? '评' : '19'}
                    </span>
                  </div>
                </div>
                <div className="h-[14px] flex items-center justify-center">
                  <div className="w-[108px] h-[4px] rounded-full bg-[#111315]/85" />
                </div>
              </div>
            </>
          ) : (
            /* Discovery Feed 2-Column Cover View inside Exact Same iPhone 17 402x874 Screen */
            <>
              <div className="h-[38px] px-4 bg-white border-b border-black/[0.05] flex items-center justify-between shrink-0 z-20">
                <span className="w-4" />
                <div className="flex items-center gap-5 text-[13px]">
                  <span className="text-[#8E95A2]">关注</span>
                  <span className="font-semibold text-[#111315] relative py-1">
                    发现
                    <span className="absolute bottom-0 left-1 right-1 h-[2px] rounded-full bg-[#FF2442]" />
                  </span>
                  <span className="text-[#8E95A2]">附近</span>
                </div>
                <Search className="w-4 h-4 text-[#111315]" />
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto phone-scroll bg-[#F6F7F9] p-1.5">
                <div className="grid grid-cols-2 gap-1.5 items-start">
                  {/* Target Note Card */}
                  <div className="bg-white rounded-lg overflow-hidden shadow-2xs ring-2 ring-[#FF2442]/80">
                    <div className="relative aspect-[3/4] bg-[#ECEEF2]">
                      {safeImages[0] ? (
                        <img
                          src={safeImages[0]}
                          alt="首图封面"
                          onClick={() => onZoomImage?.(safeImages, 0)}
                          className="w-full h-full object-cover cursor-zoom-in"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[11px] text-[#9CA3AF]">
                          暂无首图
                        </div>
                      )}
                      {coverHeadlineOverlay?.trim() && (
                        <span className="absolute bottom-1.5 left-1.5 right-1.5 px-1.5 py-0.5 rounded-[3px] bg-[#0F172A]/85 text-white text-[10px] font-bold truncate">
                          {coverHeadlineOverlay.trim()}
                        </span>
                      )}
                      <span className="absolute top-1.5 left-1.5 bg-[#FF2442] text-white text-[9px] font-semibold px-1.5 py-0.5 rounded">
                        本篇首图
                      </span>
                    </div>
                    <div className="p-2 space-y-1.5">
                      <div className="text-[12px] font-medium text-[#111315] leading-[1.35] line-clamp-2 break-words">
                        {title?.trim() || '（尚未填写小红书标题）'}
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-[#616773]">
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="w-3.5 h-3.5 rounded-full bg-[#FF2442] text-white text-[8px] font-bold flex items-center justify-center shrink-0">
                            {initial}
                          </span>
                          <span className="truncate">{displayHandle}</span>
                        </div>
                        <span className="inline-flex items-center gap-0.5 font-num shrink-0">
                          <Heart className="w-3 h-3" /> {isDraftPreview ? '预览' : '128'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Adjacent Feed Cards for Realistic Visual Density */}
                  <div className="space-y-1.5 opacity-60">
                    <div className="bg-white rounded-lg overflow-hidden shadow-2xs">
                      <div className="aspect-[3/4] bg-gradient-to-br from-[#F3F4F6] to-[#E5E7EB] flex flex-col items-center justify-center p-2.5 text-center">
                        <span className="text-[10px] text-[#6B7280] font-medium">发现页相邻笔记</span>
                        <span className="text-[9px] text-[#9CA3AF] mt-1">
                          对比左侧首图大字与两行标题吸睛度
                        </span>
                      </div>
                      <div className="p-2 space-y-1.5">
                        <div className="h-2.5 bg-[#ECEEF2] rounded w-5/6" />
                        <div className="h-2.5 bg-[#ECEEF2] rounded w-2/3" />
                      </div>
                    </div>
                    <div className="bg-white rounded-lg overflow-hidden shadow-2xs">
                      <div className="aspect-[4/3] bg-[#ECEEF2]" />
                      <div className="p-2 space-y-1">
                        <div className="h-2.5 bg-[#ECEEF2] rounded w-4/5" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Authentic Xiaohongshu Bottom Tab Bar + iOS Home Indicator */}
              <div className="bg-white border-t border-black/[0.06] shrink-0 z-20">
                <div className="h-[42px] px-4 flex items-center justify-between text-[12px] font-medium text-[#8E95A2]">
                  <span className="text-[#111315] font-semibold">首页</span>
                  <span>市集</span>
                  <span className="w-9 h-6 rounded-lg bg-[#FF2442] text-white flex items-center justify-center">
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                  </span>
                  <span>消息</span>
                  <span>我</span>
                </div>
                <div className="h-[14px] flex items-center justify-center">
                  <div className="w-[108px] h-[4px] rounded-full bg-[#111315]/85" />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      </div>

      {!fitViewport &&
        (footerNote ? (
          footerNote
        ) : (
          <div className="text-[11px] text-[#64748B] text-center font-num">
            标准 iPhone 17 视口比例（6.3″ · 402×874 pt）· 屏内可上下滑动看全文
          </div>
        ))}
    </div>
  );
};
