import React, { useMemo, useState } from 'react';
import { BellRing, CheckCircle2, RefreshCw, Search } from 'lucide-react';
import { CreatorProfile, DailyXhsPost, Organization } from '../../types';
import { api } from '../../api';

export interface DailyFollowUpRow {
  creator: CreatorProfile;
  todayPost: DailyXhsPost | null;
  pendingCount: number;
  readyCount: number;
  closedLoop: boolean;
}

interface DailyFollowUpPanelProps {
  organizations?: Organization[];
  todayStr: string;
  rows: DailyFollowUpRow[];
  openCount: number;
  lastSyncedAt?: string;
  onRefresh?: () => void;
  onGoToXhsCreator: (creatorId: string, post?: DailyXhsPost | null) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onNotify: (msg: string) => void;
}

export const DailyFollowUpPanel: React.FC<DailyFollowUpPanelProps> = ({
  organizations = [],
  todayStr,
  rows,
  openCount,
  lastSyncedAt,
  onRefresh,
  onGoToXhsCreator,
  onXhsPostsChange,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [orgFilter, setOrgFilter] = useState<string>('all');
  const [nudgingId, setNudgingId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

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

  const handleNudgeWecom = async (creator: CreatorProfile) => {
    setNudgingId(creator.id);
    try {
      const res = await api.adminNudgeCreatorWecom(
        creator.id,
        '今天的笔记已准备就绪，打开 ShowMe 小程序「今日笔记」即可一键存图复制发布。'
      );
      onNotify(res.wecomNotify?.note || `已向「${creator.name}」发送企微提醒`);
    } catch (err: any) {
      onNotify(err?.message || '发送企微提醒失败');
    } finally {
      setNudgingId(null);
    }
  };

  const handleVerifyPublished = async (post: DailyXhsPost, creatorName: string) => {
    setVerifyingId(post.id);
    try {
      const res = await api.adminUpdateXhsPost(post.id, { publishStatus: 'monitored_published' });
      onXhsPostsChange(res.xhsPosts);
      onNotify(`已标记「${creatorName}」该篇笔记为已发布`);
    } catch (err: any) {
      onNotify(err?.message || '标记失败');
    } finally {
      setVerifyingId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-bold text-[#0F172A] font-num">
            今日笔记跟进表（{todayStr}）
          </h1>
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-num">
            <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[#0F172A]">
              共 {rows.length} 位博主
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] text-[#065F46] font-semibold">
              已发布 {rows.length - openCount}
            </span>
            <span className="px-2 py-0.5 rounded-[4px] bg-[#FFF1F2] text-[#BE123C] font-semibold">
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
        <section className="ts-card px-4 py-3 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 max-w-xs min-w-[200px]">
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
            <option value="all">全部博主 ({rows.length})</option>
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
        </section>

        <section className="ts-card overflow-hidden">
          <div className="table-region thin-scroll">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[#F3F5F8] text-[11.5px] font-semibold text-[#475569]">
                  <th className="py-2.5 px-4 border-b border-[#E2E8F0]">博主 / 企微状态</th>
                  <th className="py-2.5 px-3 border-b border-[#E2E8F0]">当前 Hermes 笔记</th>
                  <th className="py-2.5 px-3 border-b border-[#E2E8F0]">下发状态</th>
                  <th className="py-2.5 px-3 border-b border-[#E2E8F0]">发布闭环</th>
                  <th className="py-2.5 px-4 border-b border-[#E2E8F0] text-right">快捷操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[12px] text-[#64748B]">
                      当前筛选条件下暂无匹配博主
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const post = row.todayPost;
                    const statusLabel = !post
                      ? '暂无笔记'
                      : post.publishStatus === 'monitored_published'
                        ? '已发布'
                        : post.publishStatus === 'claimed'
                          ? '已领取'
                          : post.publishStatus === 'ready'
                            ? '已下发'
                            : '待下发';
                    const statusCls = !post
                      ? 'bg-[#F1F5F9] text-[#64748B]'
                      : post.publishStatus === 'monitored_published'
                        ? 'bg-[#ECFDF5] text-[#065F46]'
                        : post.publishStatus === 'claimed'
                          ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                          : post.publishStatus === 'ready'
                            ? 'bg-[#FFFBEB] text-[#92400E]'
                            : 'bg-[#F1F5F9] text-[#475569]';
                    return (
                      <tr key={row.creator.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0F172A]">{row.creator.name}</div>
                          <div className="text-[11px] text-[#64748B] flex items-center gap-1.5 mt-0.5">
                            <span>{row.creator.xhsHandle || '—'}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded ${
                                row.creator.wecomUserId
                                  ? 'bg-[#ECFDF5] text-[#065F46]'
                                  : 'bg-[#F1F5F9] text-[#64748B]'
                              }`}
                            >
                              {row.creator.wecomUserId ? '已绑企微' : '未绑企微'}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          {post ? (
                            <div className="space-y-0.5">
                              <div className="font-medium text-[#0F172A] line-clamp-1">
                                {post.title}
                              </div>
                              <div className="text-[11px] text-[#64748B] font-num">
                                批次 {post.hermesMeta?.batchId || post.dateStr}
                                {row.pendingCount > 0 ? ` · 待下发 ${row.pendingCount} 篇` : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[12px] text-[#94A3B8]">暂未导入 Hermes 笔记</span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded text-[11.5px] font-semibold ${statusCls}`}>
                            {statusLabel}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          {row.closedLoop ? (
                            <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#065F46]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              已闭环
                            </span>
                          ) : (
                            <span className="text-[12px] text-[#92400E] font-medium">未发布</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onGoToXhsCreator(row.creator.id, post)}
                              className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer"
                            >
                              去笔记中心
                            </button>
                            {post &&
                              (post.publishStatus === 'ready' || post.publishStatus === 'claimed') && (
                                <button
                                  type="button"
                                  disabled={verifyingId === post.id}
                                  onClick={() => handleVerifyPublished(post, row.creator.name)}
                                  className="px-2.5 py-1 rounded-[5px] bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
                                >
                                  {verifyingId === post.id ? '处理中...' : '标记已发布'}
                                </button>
                              )}
                            {row.creator.wecomUserId && !row.closedLoop && (
                              <button
                                type="button"
                                disabled={nudgingId === row.creator.id}
                                onClick={() => handleNudgeWecom(row.creator)}
                                className="px-2.5 py-1 rounded-[5px] bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <BellRing className="w-3 h-3" />
                                提醒
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
};
