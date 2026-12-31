import React, { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { DailyXhsPost } from '../../types';

interface RegenerateNoteModalProps {
  post: DailyXhsPost | null;
  submitting?: boolean;
  onClose: () => void;
  onSubmit: (post: DailyXhsPost, feedback: string) => Promise<void> | void;
}

const QUICK_ISSUE_CHIPS = [
  '标题太像广告，不够口语化',
  '正文 AI 味重，缺少真实体感',
  '切口不够有冲突/钩子太弱',
  '配图文字太挤，排版不够好看',
  '信息太浅，缺少具体对比或干货',
  '语气不符合该博主人设',
];

export const RegenerateNoteModal: React.FC<RegenerateNoteModalProps> = ({
  post,
  submitting = false,
  onClose,
  onSubmit,
}) => {
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!post) {
      setFeedback('');
      return;
    }
    setFeedback(
      post.regenerationRequest &&
        (post.regenerationRequest.status === 'pending' ||
          post.regenerationRequest.status === 'running' ||
          post.regenerationRequest.status === 'failed')
        ? post.regenerationRequest.feedback || ''
        : ''
    );
  }, [post?.id, post?.regenerationRequest?.status, post?.regenerationRequest?.feedback]);

  if (!post) return null;

  const isEditingPending =
    post.regenerationRequest?.status === 'pending' ||
    post.regenerationRequest?.status === 'running';
  const trimmed = feedback.trim();

  const appendChip = (chip: string) => {
    setFeedback((prev) => {
      const cur = prev.trim();
      if (!cur) return chip;
      if (cur.includes(chip)) return prev;
      const sep = /[，,。；;！!？?]$/.test(cur) ? '' : '；';
      return `${cur}${sep}${chip}`.slice(0, 1000);
    });
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || submitting) return;
    await onSubmit(post, trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <form
        onSubmit={handleFormSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[560px] bg-white rounded-[10px] border border-[#E2E8F0] shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold text-[#0F172A] flex items-center gap-1.5">
              <RefreshCw className="w-4 h-4 text-[#E11D48]" />
              {isEditingPending ? '修改重新生成意见' : '重新生成笔记'}
            </h2>
            <p className="text-[11.5px] text-[#64748B] mt-0.5 truncate">
              请用自然语言告诉 AI 这篇笔记有什么问题，后台 AI 将按你的意见重新生成
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="关闭重新生成弹窗"
            className="p-1.5 rounded-[5px] text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          {/* Target post preview */}
          <div className="flex items-center gap-3 rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
            {post.coverUrl ? (
              <img
                src={post.coverUrl}
                alt=""
                className="w-12 h-16 rounded-[4px] object-cover border border-[#E2E8F0] shrink-0 bg-white"
              />
            ) : (
              <div className="w-12 h-16 rounded-[4px] border border-[#E2E8F0] bg-white shrink-0" />
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-[13px] font-semibold text-[#0F172A] line-clamp-2">
                {post.title}
              </div>
              <div className="text-[11px] text-[#64748B] font-num">
                {post.hermesMeta?.bloggerName || post.creatorId}
                {post.hermesMeta?.styleLabel ? ` · ${post.hermesMeta.styleLabel}` : ''}
                {post.hermesMeta?.noteId ? ` · ${post.hermesMeta.noteId}` : ''}
              </div>
            </div>
          </div>

          {/* Quick feedback chips */}
          <div className="space-y-1.5">
            <div className="text-[11.5px] font-semibold text-[#475569]">常见问题快捷填入：</div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_ISSUE_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => appendChip(chip)}
                  className="px-2 py-1 rounded-[5px] border border-[#E2E8F0] bg-white hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C] text-[11.5px] text-[#334155] cursor-pointer transition-colors"
                >
                  + {chip}
                </button>
              ))}
            </div>
          </div>

          {/* Natural language feedback */}
          <div className="space-y-1">
            <label className="block text-[12px] font-semibold text-[#0F172A]">
              笔记问题与修改要求 <span className="text-[#E11D48]">*</span>
            </label>
            <textarea
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              rows={4}
              maxLength={1000}
              required
              autoFocus
              placeholder="例如：标题太像卖货硬广，改成闺蜜避雷口气；第2张图文字太多，精简成3条短句；正文加上油皮夏天实际使用感受。"
              className="ts-input w-full px-3 py-2 text-[12.5px] leading-relaxed bg-white"
            />
            <div className="flex items-center justify-between text-[11px] text-[#64748B]">
              <span>请尽量说清楚哪有问题、希望改成什么样</span>
              <span className="font-num">{feedback.length} / 1000</span>
            </div>
          </div>

          <div className="rounded-[6px] border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-[11.5px] text-[#1E40AF] leading-relaxed">
            提交后会自动将该篇笔记标记为<strong>不及格</strong>，并由 <strong>ShowMe 内置引擎</strong>（Kimi Flash + Layout-IR 渲染器，不依赖 Hermes）立即生成新版本（V2）；原版（V1）会完整保留，随时可点击 <strong>V1</strong> 回看。
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="ts-btn-secondary px-3.5 py-1.5 text-[12px] cursor-pointer disabled:opacity-45"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting || !trimmed}
            className="ts-btn-accent px-4 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
            {submitting
              ? '提交中...'
              : isEditingPending
                ? '更新意见并重新生成'
                : '提交重新生成'}
          </button>
        </div>
      </form>
    </div>
  );
};
