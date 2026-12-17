import React, { useState } from 'react';
import { Plus, Trash2, CheckCircle2, Clock } from 'lucide-react';
import {
  ContentTask,
  CreatorProfile,
  DailyXhsPost,
  IntegrationConfig,
  LlmConfig,
  MethodologyState,
  MicroTask,
  Organization,
  WecomAppConfig,
} from '../types';
import { api } from '../api';
import { InfoTip } from './InfoTip';
import { MethodologyStudio } from './MethodologyStudio';
import { TaskOpsStudio } from './TaskOpsStudio';

interface Props {
  organizations: Organization[];
  creators: CreatorProfile[];
  tasks: ContentTask[];
  microTasks: MicroTask[];
  xhsPosts: DailyXhsPost[];
  methodology: MethodologyState;
  llmConfig: LlmConfig;
  integrationConfig: IntegrationConfig;
  wecomAppConfig: WecomAppConfig;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onTasksChange: (tasks: ContentTask[]) => void;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onTasksPrepended: (tasks: ContentTask[]) => void;
  onMethodologyChange: (m: MethodologyState) => void;
  onLlmConfigChange: (c: LlmConfig) => void;
  onIntegrationConfigChange: (c: IntegrationConfig) => void;
  onWecomAppConfigChange: (c: WecomAppConfig) => void;
  onRefresh?: () => void;
  lastSyncedAt?: string;
  onNotify: (msg: string) => void;
}

export const AdminDashboard: React.FC<Props> = ({
  organizations,
  creators,
  tasks,
  microTasks,
  xhsPosts,
  methodology,
  llmConfig,
  integrationConfig,
  wecomAppConfig,
  onOrganizationsChange,
  onCreatorsChange,
  onTasksChange,
  onMicroTasksChange,
  onXhsPostsChange,
  onTasksPrepended,
  onMethodologyChange,
  onLlmConfigChange,
  onIntegrationConfigChange,
  onWecomAppConfigChange,
  onRefresh,
  lastSyncedAt,
  onNotify,
}) => {
  const [tab, setTab] = useState<'task_ops' | 'overview' | 'contracts' | 'demo_accounts' | 'methodology'>('task_ops');

  const [showAddOrg, setShowAddOrg] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [orgIndustry, setOrgIndustry] = useState('新消费护肤');
  const [tierKey, setTierKey] = useState<'seed' | 'standard' | 'flagship'>('seed');
  const [billingModel, setBillingModel] = useState<'subscription_only' | 'subscription_plus_revshare'>(
    'subscription_plus_revshare'
  );
  const [defaultOwnership, setDefaultOwnership] = useState<'employee_personal' | 'company_asset'>(
    'employee_personal'
  );

  const [demoName, setDemoName] = useState('');
  const [demoNiche, setDemoNiche] = useState('油痘肌成分避坑 / 省流选型');

  const demoAccounts = creators.filter((c) => c.accountType === 'platform_ai');
  const employeeAccounts = creators.filter((c) => c.accountType === 'org_member');
  const individualAccounts = creators.filter((c) => c.accountType === 'individual');

  const totalPlatformMonthlyRevenue =
    organizations.reduce((sum, o) => sum + (o.contract.platformSettleAmount || 0), 0) +
    demoAccounts.reduce((sum, a) => sum + (a.revenueBreakdown.totalMonthly || 0), 0);

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgName.trim()) return;
    const res = await api.adminCreateOrg({
      orgName: orgName.trim(),
      industry: orgIndustry.trim(),
      tierKey,
      billingModel,
      defaultOwnership,
    });
    onOrganizationsChange(res.organizations);
    setOrgName('');
    setShowAddOrg(false);
    onNotify(`已签约新机构「${res.org.orgName}」（合同号 ${res.org.contract.contractNo}）`);
  };

  const handleDeleteOrg = async (orgId: string, name: string) => {
    const res = await api.adminDeleteOrg(orgId);
    onOrganizationsChange(res.organizations);
    onCreatorsChange(res.creators);
    onNotify(`已移除机构「${name}」，原成员已转为独立博主`);
  };

  const handleToggleSettlement = async (org: Organization) => {
    const next = org.contract.settlementStatus === 'settled' ? 'pending' : 'settled';
    const res = await api.adminUpdateContract(org.id, { settlementStatus: next });
    onOrganizationsChange(res.organizations);
    onNotify(`合同 ${org.contract.contractNo} 结算状态已更新`);
  };

  const handleTopUpOrgPool = async (org: Organization) => {
    const res = await api.adminUpdateContract(org.id, {
      remainingTokenPool: org.contract.remainingTokenPool + 3000,
      monthlyTokenPool: org.contract.monthlyTokenPool + 3000,
    });
    onOrganizationsChange(res.organizations);
    onNotify(`已为「${org.orgName}」充入 +3,000 能量点`);
  };

  const handleCreateDemoAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!demoName.trim()) return;
    const res = await api.adminSpawnPlatformAi({ name: demoName.trim(), niche: demoNiche.trim() });
    onCreatorsChange(res.creators);
    onTasksPrepended(res.tasks);
    setDemoName('');
    onNotify(`已新建自营示范号「${res.creator.agentName}」并生成首期排期`);
  };

  return (
    <div data-enter className="space-y-8">
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-[var(--line)]">
        <h1 className="ts-h2">
          平台运营中心。
          <span className="ts-muted">管机构、结分账、沉淀起号心法。</span>
        </h1>

        <div className="flex flex-wrap gap-1.5">
          {[
            {
              id: 'task_ops',
              label: `任务派发与审核台${microTasks.filter((t) => t.status === 'reviewing').length > 0 ? ` (${microTasks.filter((t) => t.status === 'reviewing').length})` : ''}`,
            },
            { id: 'overview', label: '机构与大盘' },
            { id: 'contracts', label: '合同与分账' },
            { id: 'demo_accounts', label: `自营示范号 (${demoAccounts.length})` },
            { id: 'methodology', label: `起号心法库 (${methodology.version})` },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id as typeof tab)}
              className={`px-3.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                tab === item.id
                  ? 'bg-[#111315] text-white'
                  : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>

      {tab === 'task_ops' && (
        <TaskOpsStudio
          organizations={organizations}
          creators={creators}
          microTasks={microTasks}
          xhsPosts={xhsPosts}
          onMicroTasksChange={onMicroTasksChange}
          onXhsPostsChange={onXhsPostsChange}
          onCreatorsChange={onCreatorsChange}
          onRefresh={onRefresh}
          lastSyncedAt={lastSyncedAt}
          onNotify={onNotify}
        />
      )}

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="ts-card grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--line)]">
            <div className="p-5">
              <div className="text-[13px] text-[#616773]">合作机构</div>
              <div className="font-num text-[26px] font-bold text-[#111315] mt-1">
                {organizations.length} <span className="text-[14px] font-normal text-[#616773]">家</span>
              </div>
              <div className="text-[13px] text-[#616773] mt-1">
                签约总席位 <span className="font-num">{organizations.reduce((s, o) => s + o.contract.seatLimit, 0)}</span>
              </div>
            </div>
            <div className="p-5">
              <div className="text-[13px] text-[#616773]">全平台账号</div>
              <div className="font-num text-[26px] font-bold text-[#111315] mt-1">
                {creators.length} <span className="text-[14px] font-normal text-[#616773]">个</span>
              </div>
              <div className="text-[13px] text-[#616773] mt-1">
                员工 {employeeAccounts.length} · 个人 {individualAccounts.length} · 示范 {demoAccounts.length}
              </div>
            </div>
            <div className="p-5">
              <div className="text-[13px] text-[#616773]">本月平台预估收入</div>
              <div className="font-num text-[26px] font-bold text-[#157F4B] mt-1">
                ¥{totalPlatformMonthlyRevenue.toLocaleString()}
              </div>
              <div className="text-[13px] text-[#616773] mt-1">订阅 + 20% 分账 + 示范号</div>
            </div>
            <div className="p-5">
              <div className="text-[13px] text-[#616773]">累计排期笔记</div>
              <div className="font-num text-[26px] font-bold text-[#111315] mt-1">
                {tasks.length} <span className="text-[14px] font-normal text-[#616773]">篇</span>
              </div>
              <div className="text-[13px] text-[#616773] mt-1">心法库 {methodology.version}</div>
            </div>
          </div>

          <div className="ts-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-5 border-b border-[var(--line)]">
              <div className="flex items-center gap-1.5">
                <h2 className="text-[16px] font-semibold text-[#111315]">合作机构管理</h2>
                <InfoTip
                  title="机构版本说明"
                  lines={[
                    '种子版 3 席位 ¥999/月',
                    '标准版 6 席位 ¥1,980/月 ｜ 旗舰版 12 席位 ¥3,680/月',
                  ]}
                />
              </div>
              <button
                onClick={() => setShowAddOrg((v) => !v)}
                className="ts-btn-accent inline-flex items-center gap-1.5 px-4 py-2 text-[13px] cursor-pointer"
              >
                <Plus className="w-4 h-4" /> 新增机构
              </button>
            </div>

            {showAddOrg && (
              <form onSubmit={handleCreateOrg} className="ts-surface p-4 mb-5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="机构名称（如：植萃实验室）" className="ts-input px-3 py-2 text-[14px]" />
                  <input value={orgIndustry} onChange={(e) => setOrgIndustry(e.target.value)} placeholder="所属行业" className="ts-input px-3 py-2 text-[14px]" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px]">
                  <select value={tierKey} onChange={(e) => setTierKey(e.target.value as typeof tierKey)} className="ts-input px-3 py-2">
                    <option value="seed">种子尝鲜版（3 席位 · ¥999/月）</option>
                    <option value="standard">标准机构版（6 席位 · ¥1,980/月）</option>
                    <option value="flagship">旗舰矩阵版（12 席位 · ¥3,680/月）</option>
                  </select>
                  <select value={billingModel} onChange={(e) => setBillingModel(e.target.value as typeof billingModel)} className="ts-input px-3 py-2">
                    <option value="subscription_plus_revshare">订阅 + 20% 平台分账</option>
                    <option value="subscription_only">纯订阅 + 能量点加油包</option>
                  </select>
                  <select value={defaultOwnership} onChange={(e) => setDefaultOwnership(e.target.value as typeof defaultOwnership)} className="ts-input px-3 py-2">
                    <option value="employee_personal">默认员工私有号（65%/15%/20%）</option>
                    <option value="company_asset">默认公司资产号（40%/40%/20%）</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowAddOrg(false)} className="ts-btn-secondary px-3.5 py-2 text-[13px] cursor-pointer">取消</button>
                  <button type="submit" className="ts-btn-primary px-4 py-2 text-[13px] cursor-pointer">确认签约</button>
                </div>
              </form>
            )}

            <div className="space-y-3">
              {organizations.map((org) => {
                const members = creators.filter((c) => c.orgId === org.id);
                return (
                  <div
                    key={org.id}
                    className="ts-surface p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold text-[#111315]">{org.orgName}</span>
                        <span className="text-[12px] px-2 py-0.5 rounded bg-white border border-[var(--line)] text-[#3A3F47]">
                          {org.contract.tierName}
                        </span>
                        <span className="font-num text-[12px] text-[#616773]">{org.contract.contractNo}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-5 text-[13px] text-[#3A3F47]">
                        <span>席位 <strong className="font-num text-[#111315]">{members.length}/{org.contract.seatLimit}</strong></span>
                        <span>能量池 <strong className="font-num text-[#111315]">{org.contract.remainingTokenPool}/{org.contract.monthlyTokenPool}</strong></span>
                        <span>
                          分账 员{org.contract.revShare.creator}% / 机{org.contract.revShare.org}% /{' '}
                          <strong className="font-num text-[#E62E2D]">平{org.contract.revShare.platform}%</strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleTopUpOrgPool(org)}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                      >
                        +3,000 能量点
                      </button>
                      <button
                        aria-label={`删除机构 ${org.orgName}`}
                        onClick={() => handleDeleteOrg(org.id, org.orgName)}
                        className="p-2 rounded-lg border border-[var(--line)] hover:border-[#E62E2D] hover:text-[#E62E2D] text-[#616773] bg-white cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'contracts' && (
        <div className="ts-card p-6 overflow-x-auto">
          <div className="flex items-center gap-1.5 mb-5">
            <h2 className="text-[16px] font-semibold text-[#111315]">机构合同与 20% 分账结算</h2>
            <InfoTip
              title="结算说明"
              lines={['包含机构固定月费与外部合作 20% 平台分账', '点击状态按钮可切换本月核销状态']}
            />
          </div>

          <table className="w-full text-left text-[13px] border-collapse">
            <thead>
              <tr className="border-b border-[var(--line)] text-[#616773]">
                <th className="py-3 pr-3 font-medium">合同编号 / 机构</th>
                <th className="py-3 pr-3 font-medium">套餐与能量池</th>
                <th className="py-3 pr-3 font-medium">默认归属</th>
                <th className="py-3 pr-3 font-medium">外单分账（员/机/平）</th>
                <th className="py-3 pr-3 font-medium">月费 / 本月应结</th>
                <th className="py-3 font-medium">结算状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {organizations.map((org) => (
                <tr key={org.id} className="hover:bg-[#F5F6F8]/60">
                  <td className="py-4 pr-3">
                    <div className="font-semibold text-[#111315]">{org.orgName}</div>
                    <div className="font-num text-[12px] text-[#616773]">
                      {org.contract.contractNo} · {org.contract.startDate} ~ {org.contract.endDate}
                    </div>
                  </td>
                  <td className="py-4 pr-3">
                    <div className="font-medium text-[#111315]">{org.contract.tierName}</div>
                    <div className="font-num text-[12px] text-[#616773]">
                      {org.contract.remainingTokenPool} / {org.contract.monthlyTokenPool} 点
                    </div>
                  </td>
                  <td className="py-4 pr-3 text-[#3A3F47]">
                    {org.contract.defaultOwnership === 'employee_personal' ? '员工私有号' : '公司资产号'}
                  </td>
                  <td className="py-4 pr-3 font-num font-semibold text-[#111315]">
                    {org.contract.revShare.creator}% / {org.contract.revShare.org}% /{' '}
                    <span className="text-[#E62E2D]">{org.contract.revShare.platform}%</span>
                  </td>
                  <td className="py-4 pr-3 font-num">
                    <div className="text-[#616773]">¥{org.contract.monthlyFee}/月</div>
                    <div className="font-semibold text-[#157F4B]">
                      应结 ¥{org.contract.platformSettleAmount.toLocaleString()}
                    </div>
                  </td>
                  <td className="py-4">
                    <button
                      onClick={() => handleToggleSettlement(org)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-semibold cursor-pointer ${
                        org.contract.settlementStatus === 'settled'
                          ? 'bg-[#E9F7EF] text-[#157F4B]'
                          : 'bg-[#FFF8EB] text-[#B26B00]'
                      }`}
                    >
                      {org.contract.settlementStatus === 'settled' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" /> 已结清
                        </>
                      ) : (
                        <>
                          <Clock className="w-3.5 h-3.5" /> 待结算
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'demo_accounts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 ts-card p-6">
            <div className="flex items-center gap-1.5 mb-4">
              <h2 className="text-[16px] font-semibold text-[#111315]">新建自营示范号</h2>
              <InfoTip
                title="自营示范号"
                lines={[
                  '由平台编辑部与智能助理共创的垂类示范账号，用于展示内容效果',
                ]}
              />
            </div>
            <form onSubmit={handleCreateDemoAccount} className="space-y-3.5">
              <input required value={demoName} onChange={(e) => setDemoName(e.target.value)} placeholder="示范号名称（如：油皮选品编辑部）" className="ts-input w-full px-3.5 py-2.5 text-[14px]" />
              <input value={demoNiche} onChange={(e) => setDemoNiche(e.target.value)} className="ts-input w-full px-3.5 py-2.5 text-[14px]" />
              <button type="submit" className="ts-btn-primary w-full py-2.5 text-[14px] cursor-pointer">
                创建示范号并排期
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 ts-card p-6 space-y-3.5">
            <h2 className="text-[16px] font-semibold text-[#111315] pb-3 border-b border-[var(--line)]">
              平台自营示范矩阵（{demoAccounts.length} 个）
            </h2>
            {demoAccounts.map((acc) => (
              <div key={acc.id} className="ts-surface p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[15px] font-semibold text-[#111315]">{acc.agentName}</span>
                  <span className="text-[12px] font-medium px-2.5 py-0.5 rounded-md bg-[#111315] text-white">
                    平台自营 · 智能辅助
                  </span>
                </div>
                <div className="text-[13px] text-[#3A3F47] mt-1.5">
                  {acc.xhsHandle} · <span className="font-num">{acc.xhsFollowers.toLocaleString()}</span> 粉 · 参考月变现{' '}
                  <strong className="font-num text-[#157F4B]">¥{acc.revenueBreakdown.totalMonthly.toLocaleString()}</strong>
                </div>
                <div className="text-[13px] text-[#616773] mt-1">{acc.agentSlogan}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'methodology' && (
        <MethodologyStudio
          methodology={methodology}
          creators={creators}
          llmConfig={llmConfig}
          integrationConfig={integrationConfig}
          wecomAppConfig={wecomAppConfig}
          onMethodologyChange={onMethodologyChange}
          onLlmConfigChange={onLlmConfigChange}
          onIntegrationConfigChange={onIntegrationConfigChange}
          onWecomAppConfigChange={onWecomAppConfigChange}
          onCreatorsChange={onCreatorsChange}
          onTasksChange={onTasksChange}
          onOrganizationsChange={onOrganizationsChange}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
