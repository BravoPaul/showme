import React, { useMemo, useState } from 'react';
import { BellRing, Copy, RefreshCw, Search } from 'lucide-react';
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
  lastSyncedAt?: string;
  onRefresh?: () => void;
  onGoToReviewCreator: (creatorId: string) => void;
  onGoToXhsCreator: (
    creatorId: string,
    post: DailyXhsPost | null,
    options?: { standalone?: boolean }
  ) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onNotify: (msg: string) => void;
}

export const DailyFollowUpPanel: React.FC<DailyFollowUpPanelProps> = ({
  organizations = [],
  todayStr,
  rows,
  openCount,
  lastSyncedAt,
  onRefresh,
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
  const [verifyDialog, setVerifyDialog] = useState<{ post: DailyXhsPost; creatorName: string } | null>(null);
  const [verifyNoteInput, setVerifyNoteInput] = useState('');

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
    let hasForbiddenError = false;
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
        } catch (err: any) {
          const msg = String(err?.message || '');
          if (/无权|403|权限/.test(msg)) hasForbiddenError = true;
          if (!firstFailNote && msg) firstFailNote = msg;
        }
      }
      if (sentCount === 0) {
        onNotify(
          hasForbiddenError
            ? `企微催交失败：${firstFailNote || '当前账号无权提醒所选博主'}`
            : `企微实际发送 0 / ${batchNudgeTargets.length} 人（${firstFailNote || '企微应用尚未配置或未连通'}），可手动微信联系提醒`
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
    if (!hasImages && !post.publishedNoteUrl) {
      setVerifyNoteInput('');
      setVerifyDialog({ post, creatorName });
      return;
    }
    await executeVerifyPublished(post, creatorName, '');
  };

  const executeVerifyPublished = async (post: DailyXhsPost, creatorName: string, noteRaw = '') => {
    const noteInput = noteRaw.trim();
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
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 56px title & summary bar (Direction C) */}
      <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-bold text-[#0F172A] font-num">
            今日全员闭环跟进表（{todayStr}）
          </h1>
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#0F172A] font-num">
              共 {rows.length} 位博主
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] text-[#065F46] font-num font-semibold">
              已闭环 {rows.length - openCount}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] text-[#BE123C] font-num font-semibold">
              待跟进 {openCount}
            </span>
          </div>
        </div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] font-num inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#E11D48]" />
            <span>刷新{lastSyncedAt ? ` (${lastSyncedAt})` : ''}</span>
          </button>
        )}
      </header>

      <main className="flex-1 p-3 space-y-3">
        {/* Filter & Batch Action Bar */}
        <section className="ts-card px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 max-w-xs">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索博主姓名 / 昵称 / 机构..."
                className="ts-input w-full pl-8 pr-3 py-1.5 text-[12px] bg-[#F3F5F8]"
              />
            </div>
            <select
              value={orgFilter}
              onChange={(e) => setOrgFilter(e.target.value)}
              className="ts-input px-2.5 py-1.5 text-[12px] bg-[#F3F5F8]"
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
            className="px-3.5 py-1.5 rounded-[5px] bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] hover:bg-[#FEF3C7] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <BellRing className="w-3.5 h-3.5" />
            {batchNudging
              ? '批量催交中...'
              : `批量企微催交未交博主 (${batchNudgeTargets.length})`}
          </button>
        </section>

        <section className="ts-card overflow-hidden">
          <div
            tabIndex={0}
            role="region"
            aria-label="今日全员闭环跟进表"
            className="table-region thin-scroll"
          >
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[#F3F5F8] text-[11.5px] font-semibold text-[#475569]">
                  <th className="py-2.5 px-4 border-b border-[#E2E8F0] bg-[#F3F5F8]">博主 / 企微状态</th>
                  <th className="py-2.5 px-3 border-b border-[#E2E8F0] bg-[#F3F5F8]">素材库余量</th>
                  <th className="py-2.5 px-3 border-b border-[#E2E8F0] bg-[#F3F5F8]">① 今日必做素材</th>
                  <th className="py-2.5 px-3 border-b border-[#E2E8F0] bg-[#F3F5F8]">② 今日笔记下发</th>
                  <th className="py-2.5 px-3 border-b border-[#E2E8F0] bg-[#F3F5F8]">③ 博主发帖状态</th>
                  <th className="py-2.5 px-4 border-b border-[#E2E8F0] bg-[#F3F5F8] text-right">快捷操作</th>
                </tr>
              </thead>
          <tbody className="divide-y divide-[var(--line)]">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-[12px] text-[#475569]">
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
                  <tr key={creator.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-[#0F172A] text-white text-[11px] font-bold shrink-0">
                          {(creator.name || '博').slice(0, 1)}
                        </span>
                        <div>
                          <div className="font-semibold text-[#0F172A] flex items-center gap-1.5 whitespace-nowrap">
                            <span>{creator.name}</span>
                            {creator.wecomUserId ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-normal">
                                企微已绑
                              </span>
                            ) : (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F3F5F8] text-[#64748B] font-normal">
                                未绑企微
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#475569]">{creator.xhsHandle}</div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium font-num ${
                            Number(creator.materialPoolCount || 0) > 0
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'bg-[#FFF1F2] text-[#BE123C]'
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
                            className="text-[11px] text-[#E11D48] underline cursor-pointer"
                          >
                            {depletionCreatorId === creator.id ? '发送中' : '求投喂'}
                          </button>
                        )}
                        {creator.xhsAccountId && (
                          <button
                            type="button"
                            disabled={inspectingCreatorId === creator.id}
                            onClick={() => handleInspectXhs(creator)}
                            className="text-[11px] text-[#475569] hover:text-[#0F172A] underline cursor-pointer"
                          >
                            {inspectingCreatorId === creator.id ? '巡检中' : '巡检主页'}
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {taskStage === 'approved' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#ECFDF5] text-[#065F46]">
                          已过审（{approvedCount} 题）
                        </span>
                      )}
                      {taskStage === 'reviewing' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FEF3C7] text-[#92400E]">
                          待审核（{reviewingCount} 条）
                        </span>
                      )}
                      {taskStage === 'rejected' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FFF1F2] text-[#BE123C]">
                          已打回待重交（{rejectedCount} 条）
                        </span>
                      )}
                      {taskStage === 'not_submitted' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#F3F5F8] text-[#475569]">
                          今日未交稿
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {noteStatus === 'none' && (
                        <span className="text-[12px] text-[#64748B]">待过审生成</span>
                      )}
                      {noteStatus === 'pending_confirm' && (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FFF1F2] text-[#BE123C]">
                          AI 待确认下发
                        </span>
                      )}
                      {(noteStatus === 'ready' ||
                        noteStatus === 'claimed' ||
                        noteStatus === 'monitored_published') && (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#ECFDF5] text-[#065F46]">
                          已下发（{todayPost?.imageUrls?.length || 0} 图）
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      {noteStatus === 'monitored_published' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#ECFDF5] text-[#065F46]">
                          已核销发布
                        </span>
                      ) : noteStatus === 'claimed' ? (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#EFF6FF] text-[#1D4ED8]">
                          已领取 · 待核销
                        </span>
                      ) : noteStatus === 'ready' ? (
                        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#FFFBEB] text-[#92400E]">
                          待博主领取发帖
                        </span>
                      ) : (
                        <span className="text-[12px] text-[#64748B]">—</span>
                      )}
                    </td>

                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      {closedLoop ? (
                        <span className="text-[12px] font-semibold text-[#065F46]">今日已闭环</span>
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
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#065F46] font-medium cursor-pointer"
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
                              <BellRing className="w-3.5 h-3.5 text-[#E11D48]" />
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
                              <Copy className="w-3.5 h-3.5 text-[#475569]" />
                              复制催交话术
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onGoToXhsCreator(creator.id, null, { standalone: true })}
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
        </section>
        <p className="text-[11.5px] text-[#64748B] px-1">
          仅展示已完成入驻并开跑的活跃博主；待机构审批或待定位规划的成员请在「规划与矩阵」中查看。
        </p>
      </main>

      {verifyDialog && (
        <div
          onClick={() => setVerifyDialog(null)}
          className="fixed inset-0 z-50 bg-[#0F172A]/40 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[10px] border border-[#E2E8F0] shadow-xl max-w-md w-full p-5 space-y-3"
          >
            <h3 className="text-[15px] font-bold text-[#0F172A]">
              人工核销发布 · {verifyDialog.creatorName}
            </h3>
            <p className="text-[12px] text-[#475569]">
              该篇草稿尚无配图，请粘贴小红书笔记链接或填写核销备注后确认。
            </p>
            <textarea
              rows={3}
              value={verifyNoteInput}
              onChange={(e) => setVerifyNoteInput(e.target.value)}
              placeholder="粘贴小红书链接或填写核销说明..."
              className="ts-input w-full px-3 py-2 text-[12.5px]"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVerifyDialog(null)}
                className="ts-btn-secondary px-3.5 py-1.5 text-[12px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={verifyingPostId === verifyDialog.post.id}
                onClick={async () => {
                  const note = verifyNoteInput.trim();
                  if (!note) {
                    onNotify('请填写发布链接或核销备注');
                    return;
                  }
                  const target = verifyDialog;
                  setVerifyDialog(null);
                  await executeVerifyPublished(target.post, target.creatorName, note);
                }}
                className="ts-btn-accent px-4 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
              >
                确认核销已发
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
