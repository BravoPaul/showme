import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import { AdminUser, CreatorProfile, DailyXhsPost, MicroTask, Organization } from '../types';
import { XhsOneToOnePreview } from './XhsOneToOnePreview';

interface Props {
  currentAdmin: AdminUser;
  organizations: Organization[];
  creators: CreatorProfile[];
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  todayDateStr?: string;
  lastSyncedAt?: string;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

export const OrgManagerPortal: React.FC<Props> = ({
  organizations,
  creators,
  microTasks,
  xhsPosts,
  todayDateStr,
  lastSyncedAt,
  onOrganizationsChange,
  onCreatorsChange,
  onRefresh,
  onNotify,
}) => {
  const [selectedOrgId, setSelectedOrgId] = useState<string>(organizations[0]?.id || '');
  const activeOrg = useMemo(
    () => organizations.find((o) => o.id === selectedOrgId) || organizations[0] || null,
    [organizations, selectedOrgId]
  );

  const [tab, setTab] = useState<'overview' | 'members' | 'brand'>('overview');
  const [busyId, setBusyId] = useState<string>('');
  const [previewCreatorId, setPreviewCreatorId] = useState<string>('');
  const [previewPostId, setPreviewPostId] = useState<string>('');

  // Pre-add employee whitelist form
  const [empName, setEmpName] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empNiche, setEmpNiche] = useState('');
  const [addingMember, setAddingMember] = useState(false);

  // Brand settings form
  const [sellingPointsText, setSellingPointsText] = useState(
    (activeOrg?.coreSellingPoints || []).join('\n')
  );
  const [seoKeywordsText, setSeoKeywordsText] = useState(
    (activeOrg?.seoKeywords || []).join('\n')
  );
  const [forbiddenWordsText, setForbiddenWordsText] = useState(
    (activeOrg?.forbiddenWords || []).join('\n')
  );
  const [incentiveNote, setIncentiveNote] = useState(
    activeOrg?.incentiveNote ||
      '每完成 1 次日常素材共创即累积团队内容积分，计入机构月度种草激励与标杆评选。'
  );
  const [savingBrand, setSavingBrand] = useState(false);

  // Sync brand configuration form & clear preview ONLY when active org id actually switches (P0-4 & #23)
  useEffect(() => {
    setSellingPointsText((activeOrg?.coreSellingPoints || []).join('\n'));
    setSeoKeywordsText((activeOrg?.seoKeywords || []).join('\n'));
    setForbiddenWordsText((activeOrg?.forbiddenWords || []).join('\n'));
    setIncentiveNote(
      activeOrg?.incentiveNote ||
        '每完成 1 次日常素材共创即累积团队内容积分，计入机构月度种草激励与标杆评选。'
    );
    setPreviewCreatorId('');
    setPreviewPostId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrg?.id]);

  const orgCreators = useMemo(
    () =>
      creators.filter(
        (c) => c.accountType !== 'platform_ai' && activeOrg && c.orgId === activeOrg.id
      ),
    [creators, activeOrg]
  );

  const pendingApprovalMembers = useMemo(
    () => orgCreators.filter((c) => c.orgAdmissionStatus === 'pending_approval'),
    [orgCreators]
  );

  const approvedMembers = useMemo(
    () => orgCreators.filter((c) => c.orgAdmissionStatus !== 'pending_approval'),
    [orgCreators]
  );

  const memberStats = useMemo(() => {
    const today = todayDateStr || new Date().toISOString().slice(0, 10);
    return approvedMembers.map((c) => {
      const myTasksToday = microTasks.filter((t) => t.creatorId === c.id && t.dateStr === today);
      const reviewingToday = myTasksToday.filter((t) => t.status === 'reviewing').length;
      const submittedToday = myTasksToday.filter(
        (t) => t.status === 'reviewing' || t.status === 'approved' || t.status === 'rejected'
      ).length;
      const isWhitelistPendingScan =
        !c.mpBound && c.onboardingStatus === 'pending_plan';
      const isActiveRunning = !c.onboardingStatus || c.onboardingStatus === 'active';
      const myVisiblePosts = xhsPosts
        .filter((p) => p.creatorId === c.id && p.publishStatus !== 'pending_confirm')
        .sort((a, b) => String(b.updatedAt || b.dateStr).localeCompare(String(a.updatedAt || a.dateStr)));
      const publishedTotal = myVisiblePosts.filter(
        (p) => p.publishStatus === 'monitored_published'
      ).length;
      const pendingPublishCount = myVisiblePosts.filter(
        (p) => p.publishStatus === 'ready' || p.publishStatus === 'claimed'
      ).length;
      const readyOrClaimed = myVisiblePosts.find(
        (p) => p.publishStatus === 'ready' || p.publishStatus === 'claimed'
      );
      const honorTitle =
        c.accountPlan?.orgBrandCard?.honorTitle ||
        `${activeOrg?.orgName || '品牌'} · 领航种草官`;
      const rawRoleBadge =
        c.accountPlan?.matrixRole || c.accountPlan?.orgBrandCard?.roleBadge || '';
      const roleBadge =
        rawRoleBadge && !honorTitle.includes(rawRoleBadge.replace(/^品牌/, ''))
          ? rawRoleBadge
          : c.niche || c.roleTitle?.split('·')[0]?.trim() || '';
      return {
        creator: c,
        isWhitelistPendingScan,
        isActiveRunning,
        reviewingToday,
        submittedToday,
        publishedTotal,
        pendingPublishCount,
        visiblePosts: myVisiblePosts,
        readyOrClaimed,
        materialPoolCount: Number(c.materialPoolCount || 0),
        honorTitle,
        roleBadge,
      };
    });
  }, [approvedMembers, microTasks, xhsPosts, todayDateStr, activeOrg]);

  const previewRow = useMemo(
    () => memberStats.find((r) => r.creator.id === previewCreatorId) || null,
    [memberStats, previewCreatorId]
  );
  const activePreviewPost = useMemo(() => {
    if (!previewRow || previewRow.visiblePosts.length === 0) return null;
    return (
      previewRow.visiblePosts.find((p) => p.id === previewPostId) || previewRow.visiblePosts[0]
    );
  }, [previewRow, previewPostId]);

  const whitelistPendingScanCount = memberStats.filter((r) => r.isWhitelistPendingScan).length;
  const activeOrScannedCount = memberStats.length - whitelistPendingScanCount;
  const activeRunningCount = memberStats.filter((r) => r.isActiveRunning).length;
  const totalPublished = memberStats.reduce((s, r) => s + r.publishedTotal, 0);
  const submittedTodayCount = memberStats.filter((r) => r.isActiveRunning && r.submittedToday > 0).length;

  const buildWhitelistInviteText = (c: CreatorProfile) =>
    `你好 ${c.name}，已为你开通「${activeOrg?.orgName || '团队'}」免审白名单：\n1. 微信搜索打开「ShowMe」小程序\n2. 选择「绑定合作机构」→ 输入机构码：${activeOrg?.inviteToken || ''}\n3. 姓名填「${c.name}」，30 秒完成破冰即可加入团队矩阵！`;

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`已复制${label}`);
    } catch {
      onNotify(`复制失败，请手动复制：${text}`);
    }
  };

  const handleApproveMember = async (creatorId: string) => {
    if (!activeOrg) return;
    setBusyId(`approve-${creatorId}`);
    try {
      const res = await api.approveOrgMember(activeOrg.id, creatorId);
      onCreatorsChange(res.creators);
      onNotify(`已批准「${res.creator.name}」正式加入 ${activeOrg.orgName}`);
    } catch (err: any) {
      onNotify(err?.message || '批准失败');
    } finally {
      setBusyId('');
    }
  };

  const handleRemoveMember = async (creator: CreatorProfile) => {
    if (!activeOrg) return;
    if (!window.confirm(`确认将「${creator.name}」移出「${activeOrg.orgName}」矩阵吗？移出后该成员将不再看到机构任务与品牌词库。`)) {
      return;
    }
    setBusyId(`remove-${creator.id}`);
    try {
      const res = await api.removeOrgMember(activeOrg.id, creator.id);
      onCreatorsChange(res.creators);
      onNotify(`已将「${creator.name}」移出本机构`);
    } catch (err: any) {
      onNotify(err?.message || '移出失败');
    } finally {
      setBusyId('');
    }
  };

  const handleNudgeDepletion = async (creator: CreatorProfile) => {
    setBusyId(`nudge-${creator.id}`);
    try {
      const res = await api.nudgeCreatorDepletion(creator.id);
      if (res.nudge?.preview && !res.nudge.sent) {
        try {
          await navigator.clipboard.writeText(res.nudge.preview);
          const cleanNote = String(res.nudge.note || '企微未配置').replace(/[（(][^）)]*复制[^）)]*[）)]/g, '').trim();
          onNotify(`${cleanNote}，提醒话术已复制到剪贴板，可直接微信发给对方`);
        } catch {
          onNotify(res.nudge.note);
        }
      } else {
        onNotify(res.nudge?.note || '已发送素材求投喂提醒');
      }
    } catch (err: any) {
      onNotify(err?.message || '发送提醒失败');
    } finally {
      setBusyId('');
    }
  };

  const handleSyncXhsMonitor = async (creator: CreatorProfile) => {
    setBusyId(`sync-${creator.id}`);
    try {
      const res = await api.syncCreatorXhsMonitor(creator.id);
      if (res.creators) onCreatorsChange(res.creators);
      onRefresh();
      const autoPub = res.result?.autoPublishedPost;
      onNotify(
        autoPub
          ? `巡检完成：检测到「${creator.name}」已发《${autoPub.title}》并已自动核销`
          : `已完成「${creator.name}」小红书主页巡检同步`
      );
    } catch (err: any) {
      onNotify(err?.message || '主页巡检失败，请确认已绑定小红书号与巡检接口');
    } finally {
      setBusyId('');
    }
  };

  const handlePreAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    if (!empName.trim()) {
      onNotify('请填写员工姓名或花名');
      return;
    }
    setAddingMember(true);
    try {
      const res = await api.adminCreateCreator({
        name: empName.trim(),
        contactInfo: empPhone.trim(),
        niche: empNiche.trim() || `${activeOrg.industry} · 品牌领航种草官`,
        orgId: activeOrg.id,
        pendingPlan: true,
      });
      onCreatorsChange(res.creators);
      setEmpName('');
      setEmpPhone('');
      setEmpNiche('');
      onNotify(`已将「${res.creator.name}」加入免审白名单，员工扫码完成 30 秒破冰后自动进入平台「规划与矩阵」定制人设`);
    } catch (err: any) {
      onNotify(err?.message || '预录入失败');
    } finally {
      setAddingMember(false);
    }
  };

  const handleSaveBrandConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    setSavingBrand(true);
    try {
      const res = await api.adminUpdateOrgProfile(activeOrg.id, {
        coreSellingPoints: sellingPointsText,
        seoKeywords: seoKeywordsText,
        forbiddenWords: forbiddenWordsText,
        incentiveNote,
      });
      onOrganizationsChange(res.organizations);
      onNotify('本机构品牌核心卖点、违禁词与激励说明已实时生效');
    } catch (err: any) {
      onNotify(err?.message || '保存失败');
    } finally {
      setSavingBrand(false);
    }
  };

  if (!activeOrg) {
    return (
      <div className="bg-white rounded-2xl border border-[var(--line)] p-8 text-center text-[#616773]">
        当前机构主理人账号暂未绑定机构，请联系 ShowMe 平台主管理员绑定所属机构。
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Hero Banner */}
      <div className="bg-white rounded-2xl border border-[var(--line)] p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[12px] font-medium px-2.5 py-0.5 rounded-full bg-[#FFF1F2] text-[#E62E2D] mb-2">
            <Award className="w-3.5 h-3.5" />
            机构主理人专属看板 · {activeOrg.industry}
          </div>
          <h1 className="text-[20px] font-bold text-[#111315]">{activeOrg.orgName} · 领航种草官矩阵</h1>
          <p className="text-[13px] text-[#616773] mt-1">
            实时掌握团队每日素材共创进度、审核新成员入驻准入、随时调整品牌卖点与红线违禁词。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {organizations.length > 1 && (
            <select
              value={activeOrg.id}
              onChange={(e) => setSelectedOrgId(e.target.value)}
              className="ts-input px-3 py-2 text-[13px]"
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.orgName}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => copyText(activeOrg.inviteToken, `团队入驻口令 ${activeOrg.inviteToken}`)}
            className="ts-btn-secondary px-3 py-2 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-[#E62E2D]" />
            入驻口令：<strong>{activeOrg.inviteToken}</strong>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="ts-btn-secondary px-3 py-2 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            刷新{lastSyncedAt ? ` (${lastSyncedAt})` : ''}
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[var(--line)] p-4">
          <div className="text-[12px] text-[#616773]">在队领航种草官</div>
          <div className="text-[24px] font-bold text-[#111315] mt-1">
            {activeOrScannedCount}
            <span className="text-[13px] font-normal text-[#9CA3AF] ml-1">
              / {activeOrg.contract?.seatLimit || 10} 席
            </span>
          </div>
          {whitelistPendingScanCount > 0 && (
            <div className="text-[11px] text-[#616773] mt-0.5">
              另含 {whitelistPendingScanCount} 位白名单待扫码激活
            </div>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-[var(--line)] p-4">
          <div className="text-[12px] text-[#616773]">待确认入驻申请</div>
          <div className="text-[24px] font-bold text-[#E62E2D] mt-1">{pendingApprovalMembers.length}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[var(--line)] p-4">
          <div className="text-[12px] text-[#616773]">今日已交素材人数</div>
          <div className="text-[24px] font-bold text-[#15803D] mt-1">
            {submittedTodayCount} / {activeRunningCount}
          </div>
          {activeRunningCount < memberStats.length && (
            <div className="text-[11px] text-[#9CA3AF] mt-0.5">仅统计已激活开跑成员</div>
          )}
        </div>
        <div className="bg-white rounded-2xl border border-[var(--line)] p-4">
          <div className="text-[12px] text-[#616773]">团队累计小红书发布</div>
          <div className="text-[24px] font-bold text-[#111315] mt-1">{totalPublished} 篇</div>
        </div>
      </div>

      {/* Sub Navigation Tabs */}
      <div className="flex gap-2 border-b border-[var(--line)] pb-3">
        {[
          { key: 'overview' as const, label: '团队进度与素材库', icon: Users },
          {
            key: 'members' as const,
            label: `成员准入与名册${pendingApprovalMembers.length > 0 ? ` (${pendingApprovalMembers.length} 待审)` : ''}`,
            icon: ShieldCheck,
          },
          { key: 'brand' as const, label: '品牌卖点与红线词', icon: Sparkles },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`px-4 py-2 rounded-xl text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                active
                  ? 'bg-[#111315] text-white'
                  : 'bg-white text-[#3A3F47] border border-[var(--line)] hover:bg-[#F5F6F8]'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Team Overview & Follow-up */}
      {tab === 'overview' && (
        <div className="space-y-4">
          {pendingApprovalMembers.length > 0 && (
            <div className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="text-[13px] text-[#92400E]">
                有 <strong>{pendingApprovalMembers.length}</strong> 位新申请成员正在等待准入确认（未批准前不计入下方团队跟进与断粮统计）。
              </div>
              <button
                type="button"
                onClick={() => setTab('members')}
                className="ts-btn-primary px-3 py-1.5 text-[12px] cursor-pointer"
              >
                去审批准入 →
              </button>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-[var(--line)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-[#111315]">今日共创跟进与素材库余量（仅统计已准入成员）</h2>
            <span className="text-[12px] text-[#616773]">点击右侧「查看成稿」可 1:1 预览团队小红书图文成果</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-[#F9FAFB] text-[#616773] border-b border-[var(--line)]">
                <tr>
                  <th className="px-4 py-3 font-medium">种草官 / 荣誉头衔</th>
                  <th className="px-4 py-3 font-medium">准入 / 开跑状态</th>
                  <th className="px-4 py-3 font-medium">今日提交</th>
                  <th className="px-4 py-3 font-medium">素材库余量</th>
                  <th className="px-4 py-3 font-medium">发帖状态 / 累计</th>
                  <th className="px-4 py-3 font-medium">主页异动提醒</th>
                  <th className="px-4 py-3 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {memberStats.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-[#9CA3AF]">
                      本机构暂无成员，请将团队口令「{activeOrg.inviteToken}」发给同事，或在「成员准入与名册」中预录入白名单。
                    </td>
                  </tr>
                ) : (
                  memberStats.map((row) => (
                    <tr key={row.creator.id} className="hover:bg-[#FAFAFB]">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#111315]">{row.creator.name}</div>
                        <div className="text-[11px] text-[#E62E2D] mt-0.5">
                          {row.honorTitle}
                          {row.roleBadge ? ` · ${row.roleBadge}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {row.creator.orgAdmissionStatus === 'pending_approval' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-[#FEF3C7] text-[#B45309]">
                            待批准入队
                          </span>
                        ) : row.isWhitelistPendingScan ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-[#F5F6F8] text-[#4B5563]">
                            待员工扫码激活
                          </span>
                        ) : !row.isActiveRunning ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-[#EFF6FF] text-[#1D4ED8]">
                            {row.creator.onboardingStatus === 'plan_sent' ||
                            row.creator.onboardingStatus === 'revision_requested'
                              ? '规划待员工确认'
                              : '待平台出矩阵规划'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-[#DCFCE7] text-[#15803D]">
                            已激活开跑
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {row.isWhitelistPendingScan ? (
                          <span className="text-[12px] text-[#9CA3AF]">尚未扫码</span>
                        ) : !row.isActiveRunning ? (
                          <span className="text-[12px] text-[#9CA3AF]">待规划激活</span>
                        ) : row.submittedToday > 0 ? (
                          <div className="space-y-0.5">
                            <span className="text-[#15803D] font-medium">已交 {row.submittedToday} 题</span>
                            {row.reviewingToday > 0 && (
                              <div className="text-[11px] text-[#B45309]">
                                待平台审 {row.reviewingToday} 条
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#9CA3AF]">今日未交</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {row.isWhitelistPendingScan ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F5F6F8] text-[#9CA3AF]">
                            —
                          </span>
                        ) : !row.isActiveRunning ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F5F6F8] text-[#616773]">
                            待规划激活
                          </span>
                        ) : (
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium ${
                              row.materialPoolCount > 0
                                ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                : 'bg-[#FEF2F2] text-[#DC2626]'
                            }`}
                          >
                            {row.materialPoolCount > 0 ? `待排素材 ${row.materialPoolCount} 篇` : '0 篇已断粮'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-[#111315]">已发 {row.publishedTotal} 篇</div>
                        {row.pendingPublishCount > 0 && (
                          <div className="text-[11px] text-[#616773]">
                            待发布成稿 {row.pendingPublishCount} 篇
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 max-w-[220px]">
                        {row.creator.profileDriftAlert ? (
                          <div className="inline-flex items-start gap-1 text-[11px] text-[#B45309] bg-[#FFFBEB] px-2 py-1 rounded-lg">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>近期自行修改过小红书昵称/简介（已温和提醒流量波动）</span>
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#9CA3AF]">正常</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={row.visiblePosts.length === 0}
                            onClick={() => {
                              setPreviewCreatorId(row.creator.id);
                              setPreviewPostId(row.visiblePosts[0]?.id || '');
                            }}
                            className={`ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 ${
                              row.visiblePosts.length === 0
                                ? 'opacity-50 cursor-not-allowed'
                                : 'cursor-pointer'
                            }`}
                          >
                            <Eye className="w-3.5 h-3.5 text-[#111315]" />
                            {row.visiblePosts.length === 0
                              ? '暂无成稿'
                              : `查看成稿 (${row.visiblePosts.length})`}
                          </button>
                          {row.creator.xhsAccountId && (
                            <button
                              type="button"
                              disabled={busyId === `sync-${row.creator.id}`}
                              onClick={() => handleSyncXhsMonitor(row.creator)}
                              className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Search className="w-3.5 h-3.5 text-[#616773]" />
                              {busyId === `sync-${row.creator.id}` ? '巡检中...' : '巡检主页'}
                            </button>
                          )}
                          {row.isActiveRunning && row.materialPoolCount === 0 && (
                            <button
                              type="button"
                              disabled={busyId === `nudge-${row.creator.id}`}
                              onClick={() => handleNudgeDepletion(row.creator)}
                              className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Bell className="w-3.5 h-3.5 text-[#E62E2D]" />
                              求投喂
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      )}

      {/* Tab 2: Member Roster Admission & Removal */}
      {tab === 'members' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-2xl border border-[var(--line)] p-5 space-y-4">
            <h2 className="text-[15px] font-semibold text-[#111315]">成员准入审批与在队管理</h2>
            {orgCreators.length === 0 ? (
              <div className="text-[13px] text-[#9CA3AF] py-8 text-center">暂无团队成员</div>
            ) : (
              <div className="space-y-3">
                {orgCreators.map((c) => (
                  <div
                    key={c.id}
                    className="border border-[var(--line)] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#111315]">{c.name}</span>
                        {c.orgAdmissionStatus === 'pending_approval' ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309]">
                            待批准加入机构
                          </span>
                        ) : !c.mpBound && c.onboardingStatus === 'pending_plan' ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F5F6F8] text-[#4B5563]">
                            白名单待扫码
                          </span>
                        ) : (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D]">
                            已批准在队
                          </span>
                        )}
                      </div>
                      <div className="text-[12px] text-[#616773] mt-1">
                        岗位/赛道：{c.niche || c.roleTitle} ｜ 手机号：{c.contactInfo || '未留手机号'} ｜ 累计积分：{c.tokenBalance || 0}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!c.mpBound && c.onboardingStatus === 'pending_plan' && (
                        <button
                          type="button"
                          onClick={() => copyText(buildWhitelistInviteText(c), `「${c.name}」的入驻指引`)}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 text-[#E62E2D]" />
                          复制入驻指引
                        </button>
                      )}
                      {c.orgAdmissionStatus === 'pending_approval' && (
                        <button
                          type="button"
                          disabled={busyId === `approve-${c.id}`}
                          onClick={() => handleApproveMember(c.id)}
                          className="ts-btn-primary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          批准入队
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === `remove-${c.id}`}
                        onClick={() => handleRemoveMember(c)}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] text-[#DC2626] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        移出机构
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={handlePreAddMember}
            className="bg-white rounded-2xl border border-[var(--line)] p-5 space-y-4 h-fit"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#E62E2D]" />
              <h3 className="text-[15px] font-semibold text-[#111315]">预录入白名单员工</h3>
            </div>
            <p className="text-[12px] text-[#616773]">
              提前录入员工姓名与手机号后，同事在小程序输入口令「{activeOrg.inviteToken}」即可免审入队，完成 30 秒破冰后自动进入平台「规划与矩阵」定制差异化人设。
            </p>
            <div>
              <label className="block text-[12px] font-medium text-[#3A3F47] mb-1">员工姓名 / 花名 *</label>
              <input
                type="text"
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                placeholder="如：林小满"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#3A3F47] mb-1">手机号（用于自动免审匹配）</label>
              <input
                type="text"
                value={empPhone}
                onChange={(e) => setEmpPhone(e.target.value)}
                placeholder="138xxxx0000"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#3A3F47] mb-1">负责岗位 / 方向</label>
              <input
                type="text"
                value={empNiche}
                onChange={(e) => setEmpNiche(e.target.value)}
                placeholder="如：品牌市场部 / 选品研发 / 门店顾问"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <button
              type="submit"
              disabled={addingMember}
              className="ts-btn-primary w-full py-2.5 text-[13px] cursor-pointer"
            >
              {addingMember ? '录入中...' : '加入白名单'}
            </button>
          </form>
        </div>
      )}

      {/* Tab 3: Brand Config */}
      {tab === 'brand' && (
        <form
          onSubmit={handleSaveBrandConfig}
          className="bg-white rounded-2xl border border-[var(--line)] p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#111315]">品牌核心卖点、SEO 词与红线违禁词</h2>
              <p className="text-[12px] text-[#616773] mt-1">
                保存后将直接同步给 AI 与运营审稿引擎，确保团队发出的每篇小红书笔记不踩品牌红线。
              </p>
            </div>
            <button
              type="submit"
              disabled={savingBrand}
              className="ts-btn-primary px-5 py-2 text-[13px] cursor-pointer"
            >
              {savingBrand ? '保存中...' : '保存品牌配置'}
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div>
              <label className="block text-[13px] font-medium text-[#111315] mb-1.5">
                核心卖点（每行 1 条）
              </label>
              <textarea
                rows={5}
                value={sellingPointsText}
                onChange={(e) => setSellingPointsText(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px] leading-relaxed min-h-[124px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[#111315] mb-1.5">
                小红书搜索 SEO 关键词（每行 1 条）
              </label>
              <textarea
                rows={5}
                value={seoKeywordsText}
                onChange={(e) => setSeoKeywordsText(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px] leading-relaxed min-h-[124px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[#111315] mb-1.5">
                品牌违禁词 / 红线词（每行 1 条，AI 与审单将强制拦截）
              </label>
              <textarea
                rows={5}
                value={forbiddenWordsText}
                onChange={(e) => setForbiddenWordsText(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px] leading-relaxed min-h-[124px]"
              />
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[13px] font-medium text-[#111315] mb-1.5">
                  团队内部内容共创积分激励说明（展示在员工的「领航种草官」身份卡中）
                </label>
                <textarea
                  rows={5}
                  value={incentiveNote}
                  onChange={(e) => setIncentiveNote(e.target.value)}
                  placeholder="如：每完成 1 次共创累积机构内容积分，计入季度品牌种草之星评选"
                  className="ts-input w-full px-3 py-2 text-[13px] leading-relaxed min-h-[124px]"
                />
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Read-only 1:1 Xiaohongshu Brand Content Showcase Drawer for Org Boss */}
      {previewRow && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          onClick={() => setPreviewCreatorId('')}
        >
          <div
            className="bg-white rounded-2xl border border-[var(--line)] shadow-2xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[var(--line)] flex items-center justify-between gap-3">
              <div>
                <div className="text-[15px] font-semibold text-[#111315]">
                  {previewRow.creator.name} · 团队小红书成稿与发布成果（只读预览）
                </div>
                <div className="text-[12px] text-[#616773]">
                  {previewRow.honorTitle} · {previewRow.roleBadge}（共 {previewRow.visiblePosts.length} 篇已下发/已发布笔记）
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCreatorId('')}
                className="p-1.5 text-[#616773] hover:text-[#111315] cursor-pointer"
                aria-label="关闭预览"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {previewRow.visiblePosts.length === 0 ? (
              <div className="p-10 text-center text-[13px] text-[#9CA3AF]">
                该成员暂未有已下发或已发布的小红书成稿（运营确认下发后将自动出现在这里）。
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-5 overflow-y-auto">
                <div className="lg:col-span-5 space-y-2.5">
                  {previewRow.visiblePosts.map((post) => {
                    const selected = activePreviewPost?.id === post.id;
                    const isPub = post.publishStatus === 'monitored_published';
                    return (
                      <button
                        key={post.id}
                        type="button"
                        onClick={() => setPreviewPostId(post.id)}
                        className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer space-y-1.5 ${
                          selected
                            ? 'bg-[#111315] text-white border-[#111315]'
                            : 'bg-[#FAFAFB] text-[#111315] border-[var(--line)] hover:border-[#9CA3AF]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                              isPub
                                ? selected
                                  ? 'bg-[#15803D] text-white'
                                  : 'bg-[#ECFDF3] text-[#15803D]'
                                : selected
                                  ? 'bg-white/15 text-white'
                                  : 'bg-[#EFF6FF] text-[#1D4ED8]'
                            }`}
                          >
                            {isPub ? '已核销发布' : post.publishStatus === 'claimed' ? '员工已领取' : '已下发待发'}
                          </span>
                          <span className={`text-[11px] font-num ${selected ? 'text-white/70' : 'text-[#616773]'}`}>
                            {post.dateStr} · {post.imageUrls?.length || 0} 图
                          </span>
                        </div>
                        <div className="text-[13px] font-semibold line-clamp-2">{post.title}</div>
                        {post.publishedNoteUrl && (
                          <a
                            href={post.publishedNoteUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className={`inline-flex items-center gap-1 text-[11px] underline ${
                              selected ? 'text-[#FCA5A5]' : 'text-[#E62E2D]'
                            }`}
                          >
                            <ExternalLink className="w-3 h-3" />
                            查看小红书已发原帖
                          </a>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="lg:col-span-7 flex justify-center items-start">
                  {activePreviewPost && (
                    <XhsOneToOnePreview
                      compact
                      isDraftPreview={activePreviewPost.publishStatus !== 'monitored_published'}
                      authorName={previewRow.creator.name}
                      authorHandle={previewRow.creator.xhsHandle}
                      avatarText={previewRow.creator.avatarText}
                      niche={previewRow.creator.niche}
                      title={activePreviewPost.title}
                      body={activePreviewPost.body}
                      tags={activePreviewPost.tags || []}
                      imageUrls={activePreviewPost.imageUrls || []}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
