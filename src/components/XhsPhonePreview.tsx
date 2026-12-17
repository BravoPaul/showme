import React from 'react';
import { Heart, Star, MessageCircle, Share2, Check } from 'lucide-react';
import { XhsNoteDraft } from '../types';

interface Props {
  draft: XhsNoteDraft;
  authorHandle: string;
  avatarText: string;
  avatarBg: string;
  customImageUrl?: string;
}

const COVER_STYLES: Record<
  XhsNoteDraft['coverTheme'],
  { bg: string; accent: string; text: string; sub: string }
> = {
  rose: {
    bg: 'bg-[#FFFFFF]',
    accent: 'text-[#E62E2D]',
    text: 'text-[#111315]',
    sub: 'bg-[#111315] text-white',
  },
  indigo: {
    bg: 'bg-[#F5F6F8]',
    accent: 'text-[#157F4B]',
    text: 'text-[#111315]',
    sub: 'bg-[#157F4B] text-white',
  },
  emerald: {
    bg: 'bg-[#F5F6F8]',
    accent: 'text-[#B26B00]',
    text: 'text-[#111315]',
    sub: 'bg-[#111315] text-white',
  },
  amber: {
    bg: 'bg-[#111315]',
    accent: 'text-[#E62E2D]',
    text: 'text-white',
    sub: 'bg-[#E62E2D] text-white',
  },
};

export const XhsPhonePreview: React.FC<Props> = ({
  draft,
  authorHandle,
  avatarText,
  customImageUrl,
}) => {
  const theme = COVER_STYLES[draft.coverTheme] || COVER_STYLES.rose;

  return (
    <div className="mx-auto w-full max-w-[308px] rounded-[34px] border-[6px] border-[#111315] bg-white shadow-lg overflow-hidden">
      <div className="flex items-center justify-between px-5 pt-2.5 pb-2 text-[11px] font-num font-semibold text-[#111315] bg-white">
        <span>18:30</span>
        <div className="h-3.5 w-16 rounded-full bg-[#111315]" />
        <span className="text-[#616773]">5G</span>
      </div>

      <div className="flex items-center justify-between px-3.5 py-2 border-b border-[var(--line)]">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-full bg-[#111315] text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
            {avatarText}
          </div>
          <span className="text-[12px] font-medium text-[#111315] truncate">{authorHandle}</span>
        </div>
        <span className="px-2.5 py-0.5 rounded-full border border-[#E62E2D] text-[#E62E2D] text-[11px] font-medium">
          关注
        </span>
      </div>

      <div className="relative aspect-[4/4.2] w-full overflow-hidden border-b border-[var(--line)]">
        {customImageUrl ? (
          <div className="relative w-full h-full">
            <img src={customImageUrl} alt="实拍封面" className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#111315]/80 via-transparent to-transparent flex flex-col justify-end p-4 text-white">
              <div className="text-xl font-bold leading-snug tracking-tight">
                {draft.coverHeadline}
              </div>
              <div className="text-[12px] text-white/90 mt-1">{draft.coverSubline}</div>
            </div>
          </div>
        ) : (
          <div className={`w-full h-full ${theme.bg} p-5 flex flex-col justify-between`}>
            <div className="flex items-center justify-between text-[11px] font-num">
              <span className={`${theme.accent} font-semibold`}>小红书封面</span>
              <span className="text-[#616773]">1 / 4</span>
            </div>

            <div className="my-auto py-3 border-y border-current/10">
              <div className={`text-[22px] font-bold leading-snug tracking-tight ${theme.text}`}>
                {draft.coverHeadline}
              </div>
              <div className={`mt-3 inline-block px-2.5 py-1 rounded-md text-[11px] font-medium ${theme.sub}`}>
                {draft.coverSubline}
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-[#616773]">
              <span>{authorHandle}</span>
              <span className="font-num">自然度 {draft.humanScore}</span>
            </div>
          </div>
        )}
      </div>

      <div className="p-4 max-h-[225px] overflow-y-auto bg-white">
        <h4 className="text-[14px] font-semibold text-[#111315] leading-snug">{draft.title}</h4>
        <p className="mt-2 text-[13px] leading-relaxed text-[#3A3F47] whitespace-pre-line">
          {draft.body}
        </p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {draft.tags.map((tag) => (
            <span key={tag} className="text-[12px] font-medium text-[#111315]">
              {tag}
            </span>
          ))}
        </div>

        <div className="mt-3 pt-2.5 border-t border-[var(--line)] flex items-center justify-between text-[11px] font-num">
          <span className="inline-flex items-center gap-1 text-[#157F4B] font-semibold">
            <Check className="w-3.5 h-3.5" /> 口语自然度 {draft.humanScore}
          </span>
          <span className="text-[#616773]">热词命中 {draft.seoScore}%</span>
        </div>
      </div>

      <div className="flex items-center justify-between px-4 py-2.5 border-t border-[var(--line)] bg-[#F5F6F8] text-[#616773]">
        <div className="px-3 py-1 rounded-full bg-white border border-[var(--line)] text-[11px] text-[#616773] flex-1 mr-3">
          说点什么...
        </div>
        <div className="flex items-center gap-3">
          <Heart className="w-4 h-4" />
          <Star className="w-4 h-4" />
          <MessageCircle className="w-4 h-4" />
          <Share2 className="w-4 h-4" />
        </div>
      </div>
    </div>
  );
};
