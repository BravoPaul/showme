import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MessageSquarePlus,
  Send,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { ContentTopic, CreatorTopicPitch } from '../../types';
import { api } from '../../api';

interface BloggerPitchQueueProps {
  creatorId: string;
  creatorName: string;
  isAdTab: boolean;
  onTopicsUpdated: (topics: ContentTopic[]) => void;
  onInjectIntoChat: (text: string) => void;
  onNotify: (msg: string) => void;
}

export const BloggerPitchQueue: React.FC<BloggerPitchQueueProps> = ({
  creatorId,
  creatorName,
  isAdTab,
  onTopicsUpdated,
  onInjectIntoChat,
  onNotify,
}) => {
  const [pitches, setPitches] = useState<CreatorTopicPitch[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [replyingId, setReplyingId] = useState('');
  const [replyText, setReplyText] = useState('');
  const [failedImgs, setFailedImgs] = useState<Record<string, boolean>>({});
  const reqSeqRef = useRef(0);

  const loadPitches = async (targetCid = creatorId) => {
    const seq = ++reqSeqRef.current;
    if (!targetCid) {
      setPitches([]);
      return;
    }
    try {
      const res = await api.adminGetTopicPitches({ creatorId: targetCid, status: 'pending' });
      if (seq !== reqSeqRef.current) return;
      const list = Array.isArray(res.pitches) ? res.pitches : [];
      setPitches(list);
      if (list.length === 0) setExpanded(false);
    } catch (err: any) {
      if (seq !== reqSeqRef.current) return;
      setPitches([]);
      onNotify(err?.message || '读取博主提报队列失败');
    }
  };

  useEffect(() => {
    setPitches([]);
    setExpanded(false);
    setReplyingId('');
    setReplyText('');
    setFailedImgs({});
    void loadPitches(creatorId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creatorId]);

  const handlePolish = async (pitch: CreatorTopicPitch, saveAs: 'candidate' | 'selected') => {
    if (busyId) return;
    setBusyId(`${pitch.id}:${saveAs}`);
    try {
      const res = await api.adminPolishTopicPitch(pitch.id, {
        saveAs,
        isAd: isAdTab,
      });
      onTopicsUpdated(res.contentTopics);
      setPitches((prev) => prev.filter((p) => p.id !== pitch.id));
      onNotify(
        saveAs === 'selected'
          ? `已将「${creatorName}」的提报润色并直接采纳，已发铃铛通知博主`
          : `已将「${creatorName}」的提报润色转入待采纳候选池，已发铃铛通知博主`
      );
    } catch (err: any) {
      onNotify(err?.message || '润色博主提报失败');
    } finally {
      setBusyId('');
    }
  };

  const handleIgnoreSubmit = async (pitch: CreatorTopicPitch) => {
    if (busyId) return;
    setBusyId(`${pitch.id}:ignore`);
    try {
      await api.adminUpdateTopicPitch(pitch.id, {
        status: 'ignored',
        opsReply: replyText.trim() || '收到你的想法，本期排期已满，暂缓安排～',
      });
      setPitches((prev) => prev.filter((p) => p.id !== pitch.id));
      setReplyingId('');
      setReplyText('');
      onNotify('已忽略该提报并同步回复给博主');
    } catch (err: any) {
      onNotify(err?.message || '忽略提报失败');
    } finally {
      setBusyId('');
    }
  };

  if (pitches.length === 0) return null;

  const first = pitches[0];
  const firstPreview = [first.text, first.audioTranscript].filter(Boolean).join(' · ') || '（语音想法）';

  return (
    <div className="rounded-[8px] border border-[#FECDD3] bg-[#FFF1F2]/70 overflow-hidden">
      <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex flex-wrap items-center gap-2 min-w-0 text-left cursor-pointer"
        >
          <span className="px-2 py-0.5 rounded-[4px] bg-[#E11D48] text-white text-[11px] font-bold shrink-0 font-num">
            博主提报待处理（{pitches.length}）
          </span>
          {!expanded && (
            <>
              <span className="text-[12.5px] text-[#0F172A] truncate max-w-[520px]">
                <strong className="font-semibold mr-1">{creatorName}：</strong>
                {firstPreview}
              </span>
              <span className="text-[11px] text-[#9F1239] shrink-0 font-num">{first.createdAt}</span>
            </>
          )}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {!expanded && (
            <button
              type="button"
              disabled={Boolean(busyId)}
              onClick={() => handlePolish(first, 'candidate')}
              className="ts-btn-accent px-3 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-3 h-3" />
              {busyId === `${first.id}:candidate` ? '润色中...' : '一键 AI 润色进候选'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer bg-white"
          >
            {expanded ? '收起' : `查看全部（${pitches.length}）`}
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-[#FECDD3] bg-white p-3.5 space-y-2.5">
          {(pitches.length > 1 ? pitches : pitches).map((p, idx) => {
            const pitchText = [p.text, p.audioTranscript].filter(Boolean).join('\n');
            const isReplying = replyingId === p.id;
            return (
              <div
                key={p.id}
                className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 text-[12px]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-[#64748B]">
                      提报 #{idx + 1}
                    </div>
                    <div className="text-[#0F172A] leading-relaxed whitespace-pre-line break-words font-medium">
                      {pitchText || '（博主上传了一段语音，暂无文字转写）'}
                    </div>
                    {p.audioUrl && (
                      <audio controls preload="metadata" src={p.audioUrl} className="h-8 max-w-full" />
                    )}
                    {Array.isArray(p.images) && p.images.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {p.images.map((img, i) => {
                          const imgKey = `${p.id}-${i}`;
                          return failedImgs[imgKey] ? (
                            <span
                              key={i}
                              className="w-14 h-14 rounded border border-[#CBD5E1] bg-[#F1F5F9] text-[10px] text-[#64748B] flex items-center justify-center shrink-0"
                            >
                              图已失效
                            </span>
                          ) : (
                            <a
                              key={i}
                              href={img}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-14 h-14 rounded overflow-hidden border border-[#CBD5E1] block shrink-0"
                            >
                              <img
                                src={img}
                                alt="参考图"
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setFailedImgs((prev) => ({ ...prev, [imgKey]: true }))
                                }
                                className="w-full h-full object-cover"
                              />
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] text-[#64748B] font-num shrink-0">{p.createdAt}</span>
                </div>

                {isReplying && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="输入给博主的简短回复（可选）..."
                      className="ts-input flex-1 min-w-[200px] px-2.5 py-1 text-[12px] bg-white"
                    />
                    <button
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => handleIgnoreSubmit(p)}
                      className="ts-btn-primary px-3 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      确认忽略并发送
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyingId('');
                        setReplyText('');
                      }}
                      className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1.5 border-t border-[#E2E8F0]">
                  <button
                    type="button"
                    disabled={Boolean(busyId)}
                    onClick={() => {
                      onInjectIntoChat(`博主提报想法：${pitchText || '（见语音）'}`);
                      onNotify('已将博主提报灌入底部 AI 策划对话框，可继续微调润色');
                    }}
                    className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer bg-white"
                  >
                    <MessageSquarePlus className="w-3 h-3" />
                    灌入 AI 对话继续聊
                  </button>
                  {!isReplying && (
                    <button
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => {
                        setReplyingId(p.id);
                        setReplyText('');
                      }}
                      className="ts-btn-secondary px-2.5 py-1 text-[11.5px] text-[#64748B] inline-flex items-center gap-1 cursor-pointer bg-white"
                    >
                      <XCircle className="w-3 h-3" />
                      忽略并回复
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={Boolean(busyId)}
                    onClick={() => handlePolish(p, 'candidate')}
                    className="ts-btn-secondary px-2.5 py-1 text-[11.5px] text-[#BE123C] border-[#FECDD3] inline-flex items-center gap-1 cursor-pointer bg-white"
                  >
                    <Sparkles className="w-3 h-3" />
                    {busyId === `${p.id}:candidate` ? '处理中...' : '一键 AI 润色进候选'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyId)}
                    onClick={() => handlePolish(p, 'selected')}
                    className="ts-btn-accent px-3 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    {busyId === `${p.id}:selected` ? '处理中...' : '润色并直接采纳'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
