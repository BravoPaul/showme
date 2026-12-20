import React, { useMemo, useState } from 'react';
import { BellRing, ClipboardList, Copy, Search } from 'lucide-react';
import { CreatorProfile, DailyXhsPost, Organization } from '../../types';
import { api } from '../../api';

export interface DailyFollowUpRow {
  creator: CreatorProfile;
  taskStage: 'not_submitted' | 'rejected' | 'reviewing' | 'approved';
  reviewingCount: number;
  rejectedCount: number;
  approvedCount: number;
  todayPost: DailyXhsPost | null;
  closedLoop: boolean;
}

interface DailyFollowUpPanelProps {
  organizations?: Organization[];
  todayStr: string;
  rows: DailyFollowUpRow[];
  openCount: number;
  onGoToReviewCreator: (creatorId: string) => void;
  onGoToXhsCreator: (creatorId: string, post: DailyXhsPost | null) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onNotify: (msg: string) => void;
}

export const DailyFollowUpPanel: React.FC<DailyFollowUpPanelProps> = ({
  organizations = [],
  todayStr,
  rows,
  openCount,
  onGoToReviewCreator,
  onGoToXhsCreator,
  onXhsPostsChange,
  onCreatorsChange,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [orgFilter, setOrgFilter] = useState<string>('all');
  const [nudgingCreatorId, setNudgingCreatorId] = useState<string | null>(null);
  const [batchNudging, setBatchNudging] = useState(false);
  const [verifyingPostId, setVerifyingPostId] = useState<string | null>(null);
  const [inspectingCreatorId, setInspectingCreatorId] = useState<string | null>(null);
  const [depletionCreatorId, setDepletionCreatorId] = useState<string | null>(null);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (orgFilter === 'individual') {
        if (row.creator.orgId && row.creator.orgId !== 'org-individual') return false;
      } else if (orgFilter !== 'all') {
        if (row.creator.orgId !== orgFilter) return false;
      }
      if (!q) return true;
      return (
        String(row.creator.name || '').toLowerCase().includes(q) ||
        String(row.creator.xhsHandle || '').toLowerCase().includes(q) ||
        String(row.creator.orgName || '').toLowerCase().includes(q)
      );
    });
  }, [rows, searchQuery, orgFilter]);

  const batchNudgeTargets = useMemo(
    () =>
      filteredRows.filter(
        (r) =>
          (r.taskStage === 'not_submitted' || r.taskStage === 'rejected') &&
          Boolean(r.creator.wecomUserId)
      ),
    [filteredRows]
  );

  const handleNudgeCreatorWecom = async (creator: CreatorProfile, reason?: string) => {
    setNudgingCreatorId(creator.id);
    try {
      const res = await api.adminNudgeCreatorWecom(creator.id, reason);
      onNotify(res.wecomNotify?.note || `已向「${creator.name}」发送企微提醒`);
    } catch (err: any) {
      onNotify(err?.message || '发送企微催交稿失败');
    } finally {
      setNudgingCreatorId(null);
    }
  };

  const handleBatchNudge = async () => {
    if (batchNudgeTargets.length === 0) {
      onNotify('当前筛选下没有已绑企微且未交稿的博主');
      return;
    }
    setBatchNudging(true);
    let sentCount = 0;
    let firstFailNote = '';
    try {
      for (const row of batchNudgeTargets) {
        const reason =
          row.taskStage === 'rejected'
            ? '刚才打回的素材还等你改一下重交哦，小程序已保留上次内容，点下方链接直接改就行。'
            : '今天的必做素材还没提交哦，花 3 分钟拍 1 张原图、说 1 句真实感受就能完成。';
        try {
          const res = await api.adminNudgeCreatorWecom(row.creator.id, reason);
          if (res.wecomNotify?.sent) {
            sentCount += 1;
          } else if (!firstFailNote && res.wecomNotify?.note) {
            firstFailNote = res.wecomNotify.note;
          }
        } catch {
          // continue remaining creators
        }
      }
      if (sentCount === 0) {
        onNotify(
          `企微实际发送 0 / ${batchNudgeTargets.length} 人（${firstFailNote || '企微应用尚未配置或未连通'}），请改用右侧「复制话术」手动提醒`
        );
      } else if (sentCount < batchNudgeTargets.length) {
        onNotify(
          `批量企微催交完成：成功发送 ${sentCount} / ${batchNudgeTargets.length} 位博主（其余未连通企微）`
        );
      } else {
        onNotify(`已完成批量企微催交：成功发送 ${sentCount} / ${batchNudgeTargets.length} 位博主`);
      }
    } finally {
      setBatchNudging(false);
    }
  };

  const handleCopyNudgeCopy = (creator: CreatorProfile, isRejected: boolean) => {
    const msg = isRejected
      ? `${creator.name}你好～刚才打回的今日素材还等你微调重交一下哦，打开 ShowMe 小程序已保留上次内容，改完即可审核发放积分！`
      : `${creator.name}你好～今天的 3 分钟必做素材还没交哦，打开 ShowMe 小程序拍 1 张实拍图+写 1 句真实体验就能搞定！`;
    navigator.clipboard?.writeText(msg).catch(() => {});
    onNotify(`已复制给「${creator.name}」的微信催交话术，去微信粘贴发送即可`);
  };

  const handleQuickVerifyPublished = async (post: DailyXhsPost, creatorName: string) => {
    const hasImages = Array.isArray(post.imageUrls) && post.imageUrls.length > 0;
    let noteInput = '';
    if (!hasImages && !post.publishedNoteUrl) {
      const prompted = window.prompt(
        `「${creatorName}」该篇草稿尚无配图，人工核销请粘贴小红书笔记链接或填写核销备注：`
      );
      if (prompted === null) return;
      noteInput = prompted.trim();
      if (!noteInput) {
        onNotify('未填写发布链接或核销备注，已取消本次空稿核销');
        return;
      }
    }
    const linkMatch = noteInput.match(/https?:\/\/[^\s"'<>，,。)）】\]]+/i);
    setVerifyingPostId(post.id);
    try {
      const res = await api.adminUpdateXhsPost(post.id, {
        publishStatus: 'monitored_published',
        reviewNote: noteInput || undefined,
        publishedNoteUrl: linkMatch ? linkMatch[0] : undefined,
      });
      onXhsPostsChange(res.xhsPosts);
      if (res.creators) onCreatorsChange(res.creators);
      const queueTip = res.nextPostQueued ? '（已自动从素材弹药库排入下一篇）' : '';
      onNotify(`已标记「${creatorName}」该篇小红书已发布${queueTip}`);
    } catch (err: any) {
      onNotify(err?.message || '核销失败');
    } finally {
      setVerifyingPostId(null);
    }
  };

  const handleDepletionNudge = async (creator: CreatorProfile) => {
    setDepletionCreatorId(creator.id);
    try {
      const res = await api.nudgeCreatorDepletion(creator.id);
      if (!res.nudge?.sent && res.nudge?.preview) {
        navigator.clipboard?.writeText(res.nudge.preview).catch(() => {});
        onNotify(`${res.nudge.note}（已复制话术）`);
      } else {
        onNotify(res.nudge?.note || `已向「${creator.name}」发送素材枯竭求投喂提醒`);
      }
    } catch (err: any) {
      onNotify(err?.message || '求投喂提醒失败');
    } finally {
      setDepletionCreatorId(null);
    }
  };

  const handleInspectXhs = async (creator: CreatorProfile) => {
    setInspectingCreatorId(creator.id);
    try {
      const res = await api.syncCreatorXhsMonitor(creator.id);
      onCreatorsChange(res.creators);
      onXhsPostsChange(res.xhsPosts);
      if (res.result?.autoPublishedPost) {
        onNotify(`巡检发现「${creator.name}」已发小红书并自动核销，素材库余量 ${res.result.materialPoolCount} 篇`);
      } else if (res.result?.driftDetected) {
        onNotify(`巡检发现「${creator.name}」修改了小红书昵称/简介，已下发温和提醒`);
      } else {
        onNotify(`已完成「${creator.name}」主页巡检，暂无新发帖或昵称异动`);
      }
    } catch (err: any) {
      onNotify(err?.message || '巡检主页失败');
    } finally {
      setInspectingCreatorId(null);
    }
  };

  return (
    <div className="ts-card p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
        <div>
          <h2 className="text-[16px] font-semibold text-[#111315] inline-flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#E62E2D]" />
            今日全员闭环跟进表（{todayStr}）
          </h2>
          <p className="text-[12px] text-[#616773] mt-0.5">
            一屏扫清谁没交素材、谁在待审、谁的笔记待确认、谁已领未发，每行只保留 1 个当前最该点的动作
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="px-2.5 py-1 rounded-full bg-[#F5F6F8] text-[#3A3F47] font-num">
            共 {rows.length} 位博主
          </span>
          <span className="px-2.5 py-1 rounded-full bg-[#ECFDF3] text-[#15803D] font-num font-medium">
            已闭环 {rows.length - openCount}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[#DC2626] font-num font-medium">
            待跟进 {openCount}
          </span>
        </div>
      </div>

      {/* Filter & Batch Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索博主姓名 / 昵称 / 机构..."
              className="ts-input w-full pl-8 pr-3 py-1.5 text-[12px]"
            />
          </div>
          <select
            value={orgFilter}
            onChange={(e) => setOrgFilter(e.target.value)}
            className="ts-input px-2.5 py-1.5 text-[12px]"
          >
            <option value="all">全部可见博主 ({rows.length})</option>
            {rows.some(
              (r) =>
                r.creator.entryType === 'individual' ||
                !r.creator.orgId ||
                r.creator.orgId === 'org-individual'
            ) && <option value="individual">仅独立个人博主</option>}
            {organizations
              .filter((o) => o.id !== 'org-individual')
              .map((o) => (
                <option key={o.id} value={o.id}>
                  机构：{o.orgName}
                </option>
              ))}
          </select>
        </div>
        <button
          type="button"
          disabled={batchNudging || batchNudgeTargets.length === 0}
          onClick={handleBatchNudge}
          className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <BellRing className="w-3.5 h-3.5 text-[#E62E2D]" />
          {batchNudging
            ? '批量催交中...'
            : `批量企微催交未交博主 (${batchNudgeTargets.length})`}
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-[var(--line)] text-[12px] text-[#616773] bg-[#F8F9FB]">
              <th className="py-2.5 px-3 font-medium">博主</th>
              <th className="py-2.5 px-3 font-medium">素材库余量</th>
              <th className="py-2.5 px-3 font-medium">① 今日必做素材</th>
              <th className="py-2.5 px-3 font-medium">② 今日笔记下发</th>
              <th className="py-2.5 px-3 font-medium">③ 博主发帖状态</th>
              <th className="py-2.5 px-3 font-medium text-right">当前唯一动作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-[12px] text-[#616773]">
                  当前筛选条件下暂无匹配博主
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const {
                  creator,
                  taskStage,
                  reviewingCount,
                  rejectedCount,
                  approvedCount,
                  todayPost,
                  closedLoop,
                } = row;
                const noteStatus = todayPost?.publishStatus || 'none';
                return (
                  <tr key={creator.id} className="hover:bg-[#FAFAFC]">
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-[#111315] text-white text-[11px] font-bold shrink-0">
                          {(creator.name || '博').slice(0, 1)}
                        </span>
                        <div>
                          <div className="font-semibold text-[#111315] flex items-center gap-1.5 whitespace-nowrap">
                            <span>{creator.name}</span>
                            {creator.wecomUserId ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-normal">
                                企微已绑
                              </span>
                            ) : (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F5F6F8] text-[#9CA3AF] font-normal">
                                未绑企微
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#616773]">{creator.xhsHandle}</div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium font-num ${
                            Number(creator.materialPoolCount || 0) > 0
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'bg-[#FEF2F2] text-[#DC2626]'
                          }`}
                        >
                          {Number(creator.materialPoolCount || 0) > 0
                            ? `储备 ${creator.materialPoolCount} 篇`
                            : '0 篇断粮'}
                        </span>
                        {Number(creator.materialPoolCount || 0) === 0 && (
                          <button
                            type="button"
                            disabled={depletionCreatorId === creator.id}
                            onClick={() => handleDepletionNudge(creator)}
                            className="text-[11px] text-[#E62E2D] underline cursor-pointer"
                          >
                            {depletionCreatorId === creator.id ? '发送中' : '求投喂'}
                          </button>
                        )}
                        {creator.xhsAccountId && (
                          <button
                            type="button"
                            disabled={inspectingCreatorId === creator.id}
                            onClick={() => handleInspectXhs(creator)}
                            className="text-[11px] text-[#616773] hover:text-[#111315] underline cursor-pointer"
                          >
                            {inspectingCreatorId === creator.id ? '巡检中' : '巡检主页'}
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {taskStage === 'approved' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#ECFDF3] text-[#15803D]">
                          已过审（{approvedCount} 题）
                        </span>
                      )}
                      {taskStage === 'reviewing' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FEF3C7] text-[#B45309]">
                          待审核（{reviewingCount} 条）
                        </span>
                      )}
                      {taskStage === 'rejected' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FEF2F2] text-[#DC2626]">
                          已打回待重交（{rejectedCount} 条）
                        </span>
                      )}
                      {taskStage === 'not_submitted' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#F5F6F8] text-[#616773]">
                          今日未交稿
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {noteStatus === 'none' && (
                        <span className="text-[12px] text-[#9CA3AF]">待过审生成</span>
                      )}
                      {noteStatus === 'pending_confirm' && (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FEF2F2] text-[#DC2626]">
                          AI 待确认下发
                        </span>
                      )}
                      {(noteStatus === 'ready' ||
                        noteStatus === 'claimed' ||
                        noteStatus === 'monitored_published') && (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#ECFDF3] text-[#15803D]">
                          已下发（{todayPost?.imageUrls?.length || 0} 图）
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {noteStatus === 'monitored_published' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#ECFDF3] text-[#15803D]">
                          已核销发布
                        </span>
                      ) : noteStatus === 'claimed' ? (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#EFF6FF] text-[#1D4ED8]">
                          已领取 · 待核销
                        </span>
                      ) : noteStatus === 'ready' ? (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FFFBEB] text-[#B45309]">
                          待博主领取发帖
                        </span>
                      ) : (
                        <span className="text-[12px] text-[#9CA3AF]">—</span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      {closedLoop ? (
                        <span className="text-[12px] font-semibold text-[#15803D]">今日已闭环</span>
                      ) : taskStage === 'reviewing' ? (
                        <button
                          type="button"
                          onClick={() => onGoToReviewCreator(creator.id)}
                          className="ts-btn-primary px-3 py-1.5 text-[12px] cursor-pointer"
                        >
                          去审单 →
                        </button>
                      ) : noteStatus === 'pending_confirm' ? (
                        <button
                          type="button"
                          onClick={() => onGoToXhsCreator(creator.id, todayPost)}
                          className="ts-btn-accent px-3 py-1.5 text-[12px] cursor-pointer"
                        >
                          去下发笔记 →
                        </button>
                      ) : noteStatus === 'ready' || noteStatus === 'claimed' ? (
                        <button
                          type="button"
                          disabled={!todayPost || verifyingPostId === todayPost?.id}
                          onClick={() =>
                            todayPost && handleQuickVerifyPublished(todayPost, creator.name)
                          }
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#15803D] font-medium cursor-pointer"
                        >
                          {verifyingPostId === todayPost?.id ? '核销中...' : '核销已发'}
                        </button>
                      ) : taskStage === 'not_submitted' || taskStage === 'rejected' ? (
                        <div className="inline-flex items-center gap-2">
                          {creator.wecomUserId ? (
                            <button
                              type="button"
                              disabled={nudgingCreatorId === creator.id}
                              onClick={() =>
                                handleNudgeCreatorWecom(
                                  creator,
                                  taskStage === 'rejected'
                                    ? '刚才打回的素材还等你改一下重交哦，小程序已保留上次内容，点下方链接直接改就行。'
                                    : '今天的必做素材还没提交哦，花 3 分钟拍 1 张原图、说 1 句真实感受就能完成。'
                                )
                              }
                              className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <BellRing className="w-3.5 h-3.5 text-[#E62E2D]" />
                              {nudgingCreatorId === creator.id ? '发送中...' : '企微催交稿'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyNudgeCopy(creator, taskStage === 'rejected')
                              }
                              className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5 text-[#616773]" />
                              复制催交话术
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onGoToXhsCreator(creator.id, null)}
                            className="text-[11px] text-[#1D4ED8] hover:underline cursor-pointer"
                          >
                            直接发独立笔记
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onGoToXhsCreator(creator.id, todayPost)}
                          className="ts-btn-accent px-3 py-1.5 text-[12px] cursor-pointer"
                        >
                          去下发笔记 →
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
