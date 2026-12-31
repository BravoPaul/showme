import React, { useEffect, useState } from 'react';
import { Minimize2, RefreshCw, Trash2, X } from 'lucide-react';
import { DailyXhsPost } from '../../types';

const DRAFT_KEY_PREFIX = 'showme_regen_draft_v1:';

export function loadRegenDraft(postId: string): string {
  if (!postId || typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(`${DRAFT_KEY_PREFIX}${postId}`) || '';
  } catch {
    return '';
  }
}

export function saveRegenDraft(postId: string, text: string): void {
  if (!postId || typeof window === 'undefined') return;
  try {
    const key = `${DRAFT_KEY_PREFIX}${postId}`;
    if (text) window.localStorage.setItem(key, text.slice(0, 1000));
    else window.localStorage.removeItem(key);
  } catch {
    // ignore quota / private mode errors
  }
}

export function clearRegenDraft(postId: string): void {
  if (!postId || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${DRAFT_KEY_PREFIX}${postId}`);
  } catch {
    // ignore
  }
}

const QUICK_ISSUE_CHIPS = [
  '标题太像广告，不够口语化',
  '正文 AI 味重，缺少真实体感',
  '切口不够有冲突/钩子太弱',
  '配图文字太挤，排版不够好看',
  '信息太浅，缺少具体对比或干货',
  '语气不符合该博主人设',
];

function useRegenDraftState(post: DailyXhsPost | null) {
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!post) {
      setFeedback('');
      return;
    }
    const saved = loadRegenDraft(post.id);
    if (saved) {
      setFeedback(saved);
      return;
    }
    const existingReq =
      post.regenerationRequest &&
      (post.regenerationRequest.status === 'pending' ||
        post.regenerationRequest.status === 'running' ||
        post.regenerationRequest.status === 'failed')
        ? post.regenerationRequest.feedback || ''
        : '';
    setFeedback(existingReq);
  }, [post?.id]);

  const updateFeedback = (nextOrFn: string | ((prev: string) => string)) => {
    setFeedback((prev) => {
      const next = typeof nextOrFn === 'function' ? nextOrFn(prev) : nextOrFn;
      if (post) saveRegenDraft(post.id, next);
      return next;
    });
  };

  const resetDraft = () => {
    setFeedback('');
    if (post) clearRegenDraft(post.id);
  };

  return { feedback, updateFeedback, resetDraft };
}

interface RegenerateNoteInlineComposerProps {
  post: DailyXhsPost;
  submitting?: boolean;
  onCollapse: () => void;
  onSubmit: (post: DailyXhsPost, feedback: string) => Promise<void> | void;
  onDraftChange?: (hasDraft: boolean) => void;
}

/**
 * Non-blocking inline regeneration feedback composer placed beside the live 1:1 note preview.
 * Drafts auto-save to localStorage per postId so operators can flip slides, read copy,
 * switch versions, or navigate away without ever losing what they typed.
 */
export const RegenerateNoteInlineComposer: React.FC<RegenerateNoteInlineComposerProps> = ({
  post,
  submitting = false,
  onCollapse,
  onSubmit,
  onDraftChange,
}) => {
  const { feedback, updateFeedback, resetDraft } = useRegenDraftState(post);
  const trimmed = feedback.trim();
  const isEditingActive =
    post.regenerationRequest?.status === 'pending' ||
    post.regenerationRequest?.status === 'running';

  useEffect(() => {
    onDraftChange?.(Boolean(trimmed));
  }, [trimmed, onDraftChange]);

  const appendChip = (chip: string) => {
    updateFeedback((prev) => {
      const cur = prev.trim();
      if (!cur) return chip;
      if (cur.includes(chip)) return prev;
      const sep = /[，,。；;！!？?]$/.test(cur) ? '' : '；';
      return `${cur}${sep}${chip}`.slice(0, 1000);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || submitting) return;
    await onSubmit(post, trimmed);
    clearRegenDraft(post.id);
    onDraftChange?.(false);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-[8px] border border-[#FECDD3] bg-[#FFF1F2]/35 p-3 space-y-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12.5px] font-bold text-[#0F172A] flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5 text-[#E11D48] shrink-0" />
            {isEditingActive ? '修改重新生成意见' : '边看笔记边提修改意见'}
          </div>
          <div className="text-[11px] text-[#64748B] mt-0.5">
            左侧配图可随时翻页放大、下方正文可正常滚动；意见自动保存草稿，收起或切换不丢失。
          </div>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          disabled={submitting}
          title="收起（已输入草稿会自动保留）"
          className="px-2 py-1 rounded-[5px] border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#475569] text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-45"
        >
          <Minimize2 className="w-3 h-3" />
          收起
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {QUICK_ISSUE_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => appendChip(chip)}
            className="px-2 py-0.5 rounded-[5px] border border-[#E2E8F0] bg-white hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C] text-[11px] text-[#334155] cursor-pointer transition-colors"
          >
            + {chip}
          </button>
        ))}
      </div>

      <div className="space-y-1">
        <textarea
          value={feedback}
          onChange={(e) => updateFeedback(e.target.value)}
          rows={3}
          maxLength={1000}
          placeholder="边翻看左侧图片和正文边写：例如“第2张图‘疑似’去掉；标题改更口语化；正文加上油皮夏天使用感受”"
          className="ts-input w-full px-3 py-2 text-[12.5px] leading-relaxed bg-white"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
          <span>
            {trimmed
              ? '草稿已自动保存，提交后自动标记不及格并保留 V1 原版'
              : '提交后自动标记不及格并由 ShowMe 内置引擎生成 V2（保留 V1）'}
          </span>
          <span className="font-num">{feedback.length} / 1000</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={submitting || !feedback}
          onClick={resetDraft}
          className="px-2 py-1 rounded-[5px] text-[11px] text-[#64748B] hover:text-[#BE123C] hover:bg-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
        >
          <Trash2 className="w-3 h-3" />
          清空草稿
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onCollapse}
            className="ts-btn-secondary px-3 py-1.5 text-[11.5px] bg-white cursor-pointer disabled:opacity-45"
          >
            先收起（保留草稿）
          </button>
          <button
            type="submit"
            disabled={submitting || !trimmed}
            className="ts-btn-accent px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
            {submitting
              ? '提交中...'
              : isEditingActive
                ? '更新并重新生成'
                : '提交重新生成'}
          </button>
        </div>
      </div>
    </form>
  );
};

interface RegenerateNoteModalProps {
  post: DailyXhsPost | null;
  submitting?: boolean;
  onClose: () => void;
  onSubmit: (post: DailyXhsPost, feedback: string) => Promise<void> | void;
}

/**
 * Non-blocking bottom-right floating dock (no dimmed overlay!) so operators in Topic Center
 * can still scroll the topic card, zoom preview slides, and interact with the page while typing.
 * Drafts persist in localStorage per postId across open/close and even page transitions.
 */
export const RegenerateNoteModal: React.FC<RegenerateNoteModalProps> = ({
  post,
  submitting = false,
  onClose,
  onSubmit,
}) => {
  const { feedback, updateFeedback, resetDraft } = useRegenDraftState(post);

  if (!post) return null;

  const isEditingPending =
    post.regenerationRequest?.status === 'pending' ||
    post.regenerationRequest?.status === 'running';
  const trimmed = feedback.trim();

  const appendChip = (chip: string) => {
    updateFeedback((prev) => {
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
    clearRegenDraft(post.id);
  };

  return (
    <form
      onSubmit={handleFormSubmit}
      className="fixed bottom-4 right-4 z-50 w-[min(460px,calc(100vw-2rem))] bg-white rounded-[10px] border border-[#FECDD3] shadow-2xl overflow-hidden flex flex-col"
    >
      <div className="px-4 py-2.5 border-b border-[#E2E8F0] bg-[#FFF1F2]/50 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[13.5px] font-bold text-[#0F172A] flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5 text-[#E11D48] shrink-0" />
            {isEditingPending ? '修改重新生成意见' : '重新生成笔记（不遮挡浏览）'}
          </h2>
          <p className="text-[11px] text-[#64748B] truncate">
            {post.title} · 可继续翻看页面，草稿自动保存
          </p>
        </div>
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          title="收起（草稿已保留）"
          aria-label="收起重新生成面板"
          className="p-1.5 rounded-[5px] text-[#64748B] hover:bg-white cursor-pointer disabled:opacity-40"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3.5 space-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_ISSUE_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => appendChip(chip)}
              className="px-2 py-0.5 rounded-[5px] border border-[#E2E8F0] bg-white hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C] text-[11px] text-[#334155] cursor-pointer transition-colors"
            >
              + {chip}
            </button>
          ))}
        </div>

        <textarea
          value={feedback}
          onChange={(e) => updateFeedback(e.target.value)}
          rows={3}
          maxLength={1000}
          required
          placeholder="边看笔记边写：例如“把‘疑似’去掉；第2张图文字再精简”"
          className="ts-input w-full px-3 py-2 text-[12.5px] leading-relaxed bg-white"
        />

        <div className="flex items-center justify-between text-[11px] text-[#64748B]">
          <span>草稿自动保存，提交后立即生成 V2（保留 V1）</span>
          <span className="font-num">{feedback.length} / 1000</span>
        </div>
      </div>

      <div className="px-3.5 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={submitting || !feedback}
          onClick={resetDraft}
          className="px-2 py-1 rounded text-[11px] text-[#64748B] hover:text-[#BE123C] cursor-pointer disabled:opacity-40"
        >
          清空草稿
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="ts-btn-secondary px-3 py-1.5 text-[11.5px] cursor-pointer disabled:opacity-45"
          >
            收起
          </button>
          <button
            type="submit"
            disabled={submitting || !trimmed}
            className="ts-btn-accent px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
            {submitting ? '提交中...' : '提交重新生成'}
          </button>
        </div>
      </div>
    </form>
  );
};
