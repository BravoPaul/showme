import React, { useEffect, useState } from 'react';
import {
  Building2,
  UserPlus,
  Link2,
  Check,
  ArrowUpRight,
  Scale,
  UserMinus,
  X,
  Bell,
  Send,
  ExternalLink,
} from 'lucide-react';
import { ContentTask, CreatorProfile, Organization, WecomConfig } from '../types';
import { InfoTip } from './InfoTip';
import { api } from '../api';

interface Props {
  organizations: Organization[];
  activeOrgId: string;
  onSelectOrg: (orgId: string) => void;
  creators: CreatorProfile[];
  tasks: ContentTask[];
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onTasksPrepended: (tasks: any[]) => void;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onEnterCreatorView: (creatorId: string) => void;
  onPreviewInviteLanding: (inviteToken: string) => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_WECOM: WecomConfig = {
  enabled: true,
  webhookUrl: '',
  morningTime: '10:00',
  eveningTime: '20:30',
  notifyOnPublish: true,
};

export const OrgDashboard: React.FC<Props> = ({
  organizations,
  activeOrgId,
  onSelectOrg,
  creators,
  tasks,
  onCreatorsChange,
  onTasksPrepended,
  onOrganizationsChange,
  onEnterCreatorView,
  onNotify,
}) => {
  const org = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState('护肤顾问 · 员工号');
  const [inviteHandle, setInviteHandle] = useState('');
  const [inviteWecomId, setInviteWecomId] = useState('');
  const [editingWecomIds, setEditingWecomIds] = useState<Record<string, string>>({});
  const [pushingMemberId, setPushingMemberId] = useState<string | null>(null);
  const [memberPushPreview, setMemberPushPreview] = useState<{
    name: string;
    note: string;
    preview: string;
  } | null>(null);
  const [inviteOwnership, setInviteOwnership] = useState<'employee_personal' | 'company_asset'>(
    org?.contract.defaultOwnership || 'employee_personal'
  );
  const [copiedLink, setCopiedLink] = useState(false);
  const [newKeyword, setNewKeyword] = useState('');
  const [editingQuotas, setEditingQuotas] = useState<Record<string, number>>({});
  const [wecomForm, setWecomForm] = useState<WecomConfig>({
    ...DEFAULT_WECOM,
    ...(org?.wecomConfig || {}),
  });
  const [wecomSaving, setWecomSaving] = useState(false);
  const [wecomTesting, setWecomTesting] = useState<'morning' | 'evening' | null>(null);
  const [wecomPreview, setWecomPreview] = useState<{
    markdown: string;
    note: string;
    dryRun: boolean;
  } | null>(null);

  useEffect(() => {
    if (org) {
      setWecomForm({ ...DEFAULT_WECOM, ...(org.wecomConfig || {}) });
      setWecomPreview(
        org.wecomConfig?.lastPushPreview
          ? {
              markdown: org.wecomConfig.lastPushPreview,
              note: `最近一次推送：${org.wecomConfig.lastPushAt || '刚刚'}`,
              dryRun: !org.wecomConfig.webhookUrl,
            }
          : null
      );
    }
  }, [org?.id]);

  if (!org) return null;

  const orgMembers = creators.filter(
    (c) => c.accountType === 'org_member' && c.orgId === org.id
  );

  const avgExecutionRate =
    orgMembers.length > 0
      ? Math.round(
          (orgMembers.reduce(
            (s, m) =>
              s +
              (m.taskExecution.weeklyAssigned > 0
                ? m.taskExecution.weeklyCompleted / m.taskExecution.weeklyAssigned
                : 1),
            0
          ) /
            orgMembers.length) *
            100
        )
      : 0;

  const inviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?invite=${org.inviteToken}`
      : `http://localhost:5173/?invite=${org.inviteToken}`;

  const handleCopyInvite = () => {
    navigator.clipboard?.writeText(inviteUrl).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
    onNotify(`已复制团队邀请链接`);
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteName.trim()) return;
    try {
      const res = await api.inviteOrgMember(org.id, {
        name: inviteName.trim(),
        roleTitle: inviteRole.trim(),
        xhsHandle: inviteHandle.trim() || `@${inviteName.trim()}聊护肤`,
        ownershipType: inviteOwnership,
        wecomUserId: inviteWecomId.trim() || undefined,
      });
      onCreatorsChange(res.creators);
      onTasksPrepended(res.tasks);
      setInviteName('');
      setInviteHandle('');
      setInviteWecomId('');
      setShowInviteModal(false);
      onNotify(`已为「${res.creator.name}」开通账号并均分能量点配额`);
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  const handleEvenAllocate = async () => {
    const res = await api.allocateOrgQuotas(org.id, { mode: 'even' });
    onCreatorsChange(res.creators);
    setEditingQuotas({});
    onNotify(`已按当前 ${orgMembers.length} 名成员平均分配能量点`);
  };

  const handleSaveCustomQuotas = async () => {
    const res = await api.allocateOrgQuotas(org.id, {
      mode: 'custom',
      quotas: editingQuotas,
    });
    onCreatorsChange(res.creators);
    setEditingQuotas({});
    onNotify('已保存能量点配额调整');
  };

  const handleDetachMember = async (member: CreatorProfile) => {
    const res = await api.detachOrgMember(org.id, member.id);
    onCreatorsChange(res.creators);
    onNotify(res.message);
  };

  const handleSaveMemberWecomId = async (member: CreatorProfile) => {
    const val = (editingWecomIds[member.id] ?? member.wecomUserId ?? '').trim();
    const res = await api.updateCreator(member.id, { wecomUserId: val });
    if (res.creators) {
      onCreatorsChange(res.creators);
    } else {
      onCreatorsChange(creators.map((c) => (c.id === member.id ? res.creator : c)));
    }
    setEditingWecomIds((prev) => {
      const next = { ...prev };
      delete next[member.id];
      return next;
    });
    onNotify(val ? `已绑定「${member.name}」企微账号 ${val}` : `已清除「${member.name}」企微账号`);
  };

  const handlePush1v1Task = async (member: CreatorProfile) => {
    setPushingMemberId(member.id);
    try {
      const res = await api.pushWecom1v1ToMember(member.id);
      setMemberPushPreview({ name: member.name, note: res.note, preview: res.preview });
      onNotify(res.note);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setPushingMemberId(null);
    }
  };

  const handleAddKeyword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyword.trim()) return;
    const res = await api.updateOrgStrategy(org.id, {
      seoKeywords: [...org.seoKeywords, newKeyword.trim()],
    });
    onOrganizationsChange(res.organizations);
    setNewKeyword('');
    onNotify('已新增品牌搜索词并同步全员助理');
  };

  const handleSaveWecom = async (e: React.FormEvent) => {
    e.preventDefault();
    setWecomSaving(true);
    try {
      const res = await api.updateOrgWecom(org.id, wecomForm);
      onOrganizationsChange(res.organizations);
      onNotify('企微群机器人催产与战报配置已保存');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setWecomSaving(false);
    }
  };

  const handleTestWecomPush = async (type: 'morning' | 'evening') => {
    setWecomTesting(type);
    try {
      const res = await api.testOrgWecomPush(org.id, type, wecomForm.webhookUrl);
      onOrganizationsChange(res.organizations);
      setWecomPreview({
        markdown: res.markdown,
        note: res.note,
        dryRun: res.dryRun,
      });
      onNotify(res.note);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setWecomTesting(null);
    }
  };

  return (
    <div data-enter className="space-y-8">
      {/* Header */}
      <section className="ts-card p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-lg bg-[#111315] text-white flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="切换当前机构"
                value={org.id}
                onChange={(e) => onSelectOrg(e.target.value)}
                className="text-[20px] font-semibold text-[#111315] bg-transparent border-b border-[var(--line-strong)] focus:outline-none cursor-pointer"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orgName}
                  </option>
                ))}
              </select>
              <span className="text-[12px] font-medium px-2.5 py-0.5 rounded-md bg-[#F5F6F8] text-[#3A3F47]">
                {org.contract.tierName}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[13px] text-[#616773]">
              <span>行业：{org.industry}</span>
              <span>
                团队口令 <code className="font-num bg-[#F5F6F8] px-1.5 py-0.5 rounded text-[#111315]">{org.inviteToken}</code>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCopyInvite}
            className="ts-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] cursor-pointer"
          >
            {copiedLink ? <Check className="w-4 h-4 text-[#157F4B]" /> : <Link2 className="w-4 h-4" />}
            {copiedLink ? '已复制' : '复制邀请链接'}
          </button>
          <button
            onClick={() => setShowInviteModal(true)}
            className="ts-btn-accent inline-flex items-center gap-1.5 px-4 py-2 text-[13px] cursor-pointer"
          >
            <UserPlus className="w-4 h-4" /> 新增成员
          </button>
        </div>
      </section>

      {/* KPI Strip */}
      <div className="ts-card grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--line)]">
        <div className="p-5">
          <div className="text-[13px] text-[#616773]">席位使用</div>
          <div className="font-num text-[26px] font-bold text-[#111315] mt-1">
            {orgMembers.length} <span className="text-[14px] font-normal text-[#616773]">/ {org.contract.seatLimit}</span>
          </div>
          <div className="text-[13px] text-[#157F4B] mt-1">
            本周执行率 <span className="font-num font-semibold">{avgExecutionRate}%</span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-[13px] text-[#616773]">机构能量池余额</div>
          <div className="font-num text-[26px] font-bold text-[#111315] mt-1">
            {org.contract.remainingTokenPool.toLocaleString()}
          </div>
          <div className="text-[13px] text-[#616773] mt-1">
            月度总额 <span className="font-num">{org.contract.monthlyTokenPool.toLocaleString()}</span> 点
          </div>
        </div>

        <div className="p-5">
          <div className="text-[13px] text-[#616773]">本月参考带动转化</div>
          <div className="font-num text-[26px] font-bold text-[#157F4B] mt-1">
            ¥{org.contract.monthlyGmvEstimate.toLocaleString()}
          </div>
          <div className="text-[13px] text-[#616773] mt-1">团队曝光 14.6w · 较上周 +42%</div>
        </div>

        <div className="p-5">
          <div className="text-[13px] text-[#616773]">评论区高意向客户</div>
          <div className="font-num text-[26px] font-bold text-[#E62E2D] mt-1">
            {org.commentInsights.length} <span className="text-[14px] font-normal text-[#616773]">条</span>
          </div>
          <div className="text-[13px] text-[#616773] mt-1">询价与线下预约线索</div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 ts-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-5 border-b border-[var(--line)]">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[16px] font-semibold text-[#111315]">
                团队执行与能量点配额
              </h2>
              <InfoTip
                title="配额与成员管理"
                lines={[
                  '支持一键均分，或按成员产出单独调高配额',
                  '成员离职移出后，员工私有号将平滑转为独立个人账号',
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleEvenAllocate}
                className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] cursor-pointer"
              >
                <Scale className="w-3.5 h-3.5" /> 一键均分
              </button>
              {Object.keys(editingQuotas).length > 0 && (
                <button
                  onClick={handleSaveCustomQuotas}
                  className="ts-btn-primary px-3.5 py-1.5 text-[13px] cursor-pointer"
                >
                  保存配额
                </button>
              )}
            </div>
          </div>

          <div className="space-y-3.5">
            {orgMembers.map((m) => {
              const quotaVal = editingQuotas[m.id] ?? m.orgTokenQuota;
              const execPct =
                m.taskExecution.weeklyAssigned > 0
                  ? Math.round((m.taskExecution.weeklyCompleted / m.taskExecution.weeklyAssigned) * 100)
                  : 100;
              const latestReceiptTask = tasks.find(
                (t) => t.creatorId === m.id && t.status === 'published' && t.publishedNoteUrl
              );
              return (
                <div key={m.id} className="ts-surface p-4 space-y-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-[#111315] text-white font-semibold flex items-center justify-center shrink-0">
                        {m.avatarText}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] font-semibold text-[#111315]">{m.name}</span>
                          <span className="text-[12px] px-2 py-0.5 rounded bg-white border border-[var(--line)] text-[#616773]">
                            {m.ownershipType === 'employee_personal' ? '员工私有号' : '公司资产号'}
                          </span>
                          {latestReceiptTask?.publishedNoteUrl && (
                            <a
                              href={latestReceiptTask.publishedNoteUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[12px] font-medium px-2 py-0.5 rounded bg-[#E9F7EF] text-[#157F4B] hover:underline"
                            >
                              小程序已回执 <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        <div className="text-[13px] text-[#616773] mt-0.5">
                          {m.xhsHandle} · <span className="font-num">{m.xhsFollowers.toLocaleString()}</span> 粉 · {m.taskExecution.lastActive}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => handlePush1v1Task(m)}
                        disabled={pushingMemberId === m.id}
                        className="ts-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        {pushingMemberId === m.id ? '推送中...' : '推微信任务'}
                      </button>
                      <button
                        onClick={() => onEnterCreatorView(m.id)}
                        className="ts-btn-primary inline-flex items-center gap-1 px-3 py-1.5 text-[12px] cursor-pointer"
                      >
                        进工作台 <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDetachMember(m)}
                        className="ts-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-[12px] cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" /> 移出
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[var(--line)] text-[12px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[#616773]">个人微信 1v1 绑定：</span>
                      <input
                        value={editingWecomIds[m.id] ?? m.wecomUserId ?? ''}
                        onChange={(e) =>
                          setEditingWecomIds((prev) => ({ ...prev, [m.id]: e.target.value }))
                        }
                        placeholder="填企微 UserID（如 linxiaoman）"
                        className="ts-input px-2.5 py-1 text-[12px] w-44"
                      />
                      {editingWecomIds[m.id] !== undefined && (
                        <button
                          onClick={() => handleSaveMemberWecomId(m)}
                          className="ts-btn-primary px-2.5 py-1 text-[12px] cursor-pointer"
                        >
                          保存
                        </button>
                      )}
                    </div>
                    {m.bindPin && (
                      <span className="font-num text-[#616773]">
                        微信绑定码 <code className="bg-white border border-[var(--line)] px-1.5 py-0.5 rounded text-[#111315] font-semibold">绑定 {m.bindPin}</code>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[var(--line)] text-[13px]">
                    <div>
                      <div className="flex justify-between text-[12px] text-[#616773] mb-1.5">
                        <span>本周任务进度</span>
                        <span className="font-num font-semibold text-[#111315]">
                          {m.taskExecution.weeklyCompleted}/{m.taskExecution.weeklyAssigned} ({execPct}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-black/10 overflow-hidden">
                        <div className="h-full bg-[#157F4B] rounded-full" style={{ width: `${execPct}%` }} />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 bg-white border border-[var(--line)] rounded-lg px-3 py-1.5">
                      <span className="text-[12px] text-[#616773]">
                        已用 <span className="font-num font-semibold text-[#111315]">{m.orgTokenUsed}</span> / 配额
                      </span>
                      <input
                        type="number"
                        step={100}
                        value={quotaVal}
                        onChange={(e) =>
                          setEditingQuotas((prev) => ({
                            ...prev,
                            [m.id]: Number(e.target.value),
                          }))
                        }
                        className="ts-input font-num w-24 px-2 py-0.5 text-[13px] font-semibold text-right"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {memberPushPreview && (
            <div className="mt-4 ts-surface p-4 space-y-2 border border-[var(--line)]">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-[#111315]">
                  1v1 个人微信任务推送（{memberPushPreview.name}）
                </span>
                <button
                  onClick={() => setMemberPushPreview(null)}
                  className="text-[#616773] hover:text-[#111315] cursor-pointer"
                >
                  关闭
                </button>
              </div>
              <div className="text-[12px] text-[#157F4B]">{memberPushPreview.note}</div>
              <pre className="text-[12px] leading-relaxed text-[#3A3F47] whitespace-pre-wrap font-sans bg-white border border-[var(--line)] rounded-lg p-3">
                {memberPushPreview.preview}
              </pre>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-6">
          <div className="ts-card p-6">
            <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-[var(--line)]">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#E62E2D]" />
                <h2 className="text-[16px] font-semibold text-[#111315]">
                  企微群机器人 · 催产与老板战报
                </h2>
              </div>
              <span
                className={`text-[12px] font-medium px-2 py-0.5 rounded ${
                  wecomForm.enabled
                    ? 'bg-[#E9F7EF] text-[#157F4B]'
                    : 'bg-[#F5F6F8] text-[#616773]'
                }`}
              >
                {wecomForm.enabled ? '已开启' : '已暂停'}
              </span>
            </div>

            <form onSubmit={handleSaveWecom} className="space-y-3 text-[13px]">
              <div>
                <label className="block text-[12px] text-[#616773] mb-1">
                  企微打卡群 Webhook URL（留空时点击试推可预览报文）
                </label>
                <input
                  value={wecomForm.webhookUrl}
                  onChange={(e) => setWecomForm({ ...wecomForm, webhookUrl: e.target.value })}
                  placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."
                  className="ts-input w-full px-3 py-2 text-[13px]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-[#616773] mb-1">早间催产时间</label>
                  <input
                    type="time"
                    value={wecomForm.morningTime}
                    onChange={(e) => setWecomForm({ ...wecomForm, morningTime: e.target.value })}
                    className="ts-input font-num w-full px-3 py-1.5 text-[13px]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[#616773] mb-1">晚间老板战报</label>
                  <input
                    type="time"
                    value={wecomForm.eveningTime}
                    onChange={(e) => setWecomForm({ ...wecomForm, eveningTime: e.target.value })}
                    className="ts-input font-num w-full px-3 py-1.5 text-[13px]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5 text-[13px] text-[#111315] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wecomForm.enabled}
                    onChange={(e) => setWecomForm({ ...wecomForm, enabled: e.target.checked })}
                  />
                  启用定时推送
                </label>
                <label className="inline-flex items-center gap-1.5 text-[13px] text-[#111315] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wecomForm.notifyOnPublish}
                    onChange={(e) =>
                      setWecomForm({ ...wecomForm, notifyOnPublish: e.target.checked })
                    }
                  />
                  员工打卡实时发群喜报
                </label>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="submit"
                  disabled={wecomSaving}
                  className="ts-btn-primary px-3.5 py-2 text-[13px] cursor-pointer"
                >
                  {wecomSaving ? '保存中...' : '保存企微配置'}
                </button>
                <button
                  type="button"
                  disabled={wecomTesting !== null}
                  onClick={() => handleTestWecomPush('morning')}
                  className="ts-btn-secondary inline-flex items-center gap-1 px-3 py-2 text-[12px] cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {wecomTesting === 'morning' ? '发送中...' : '试推早报'}
                </button>
                <button
                  type="button"
                  disabled={wecomTesting !== null}
                  onClick={() => handleTestWecomPush('evening')}
                  className="ts-btn-secondary inline-flex items-center gap-1 px-3 py-2 text-[12px] cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {wecomTesting === 'evening' ? '发送中...' : '试推晚间战报'}
                </button>
              </div>
            </form>

            {wecomPreview && (
              <div className="mt-4 ts-surface p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-[#111315]">
                    {wecomPreview.dryRun ? '企微 Markdown 报文预览' : '已推送企微报文'}
                  </span>
                  <span className="text-[#616773]">{wecomPreview.note}</span>
                </div>
                <pre className="text-[12px] leading-relaxed text-[#3A3F47] whitespace-pre-wrap font-sans bg-white border border-[var(--line)] rounded-lg p-3 max-h-48 overflow-y-auto">
                  {wecomPreview.markdown}
                </pre>
              </div>
            )}
          </div>

          <div className="ts-card p-6">
            <h2 className="text-[16px] font-semibold text-[#111315] pb-3.5 mb-4 border-b border-[var(--line)]">
              评论区高意向客户
            </h2>
            <div className="space-y-3">
              {org.commentInsights.length === 0 ? (
                <div className="text-[13px] text-[#616773] py-6 text-center">暂无线索</div>
              ) : (
                org.commentInsights.map((ci) => (
                  <div key={ci.id} className="ts-surface p-3.5 text-[13px]">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[12px] font-semibold text-[#E62E2D]">{ci.intent}</span>
                      <span className="text-[12px] text-[#616773]">
                        {ci.creatorName} · {ci.time}
                      </span>
                    </div>
                    <p className="text-[#111315] leading-relaxed">
                      「{ci.commenter}」：{ci.content}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[12px] text-[#616773]">
                      <span className="truncate max-w-[200px]">{ci.noteTitle}</span>
                      <span className={ci.replied ? 'text-[#157F4B] font-medium' : 'text-[#B26B00] font-medium'}>
                        {ci.replied ? '已回复' : '待跟进'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="ts-card p-6">
            <h2 className="text-[16px] font-semibold text-[#111315] pb-3.5 mb-4 border-b border-[var(--line)]">
              品牌核心搜索词
            </h2>
            <div className="flex flex-wrap gap-2 mb-4">
              {org.seoKeywords.map((kw) => (
                <span key={kw} className="px-3 py-1 rounded-md bg-[#F5F6F8] text-[#111315] text-[13px] font-medium">
                  #{kw}
                </span>
              ))}
            </div>
            <form onSubmit={handleAddKeyword} className="flex gap-2">
              <input
                value={newKeyword}
                onChange={(e) => setNewKeyword(e.target.value)}
                placeholder="新增小红书搜索词..."
                className="ts-input flex-1 px-3 py-2 text-[13px]"
              />
              <button type="submit" className="ts-btn-primary px-4 py-2 text-[13px] cursor-pointer">
                添加
              </button>
            </form>
          </div>
        </div>
      </div>

      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-[#111315]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[var(--line)] shadow-2xl">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--line)]">
              <h3 className="text-[16px] font-semibold text-[#111315]">新增团队成员</h3>
              <button aria-label="关闭" onClick={() => setShowInviteModal(false)} className="text-[#616773] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleInviteMember} className="space-y-3.5">
              <input required value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="成员姓名（如：周屿）" className="ts-input w-full px-3.5 py-2 text-[14px]" />
              <input value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} placeholder="角色定位" className="ts-input w-full px-3.5 py-2 text-[14px]" />
              <input value={inviteHandle} onChange={(e) => setInviteHandle(e.target.value)} placeholder="小红书昵称（选填）" className="ts-input w-full px-3.5 py-2 text-[14px]" />
              <input value={inviteWecomId} onChange={(e) => setInviteWecomId(e.target.value)} placeholder="企微成员账号 UserID（选填，用于直推个人微信）" className="ts-input w-full px-3.5 py-2 text-[14px]" />
              <select value={inviteOwnership} onChange={(e) => setInviteOwnership(e.target.value as typeof inviteOwnership)} className="ts-input w-full px-3.5 py-2 text-[14px]">
                <option value="employee_personal">员工私有号（离职可和平转为个人博主）</option>
                <option value="company_asset">公司资产号（归机构所有）</option>
              </select>
              <div className="pt-2 flex gap-2.5">
                <button type="button" onClick={() => setShowInviteModal(false)} className="ts-btn-secondary flex-1 py-2.5 text-[13px] cursor-pointer">
                  取消
                </button>
                <button type="submit" className="ts-btn-accent flex-1 py-2.5 text-[13px] cursor-pointer">
                  开通并均分配额
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
