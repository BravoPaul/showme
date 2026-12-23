import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Building2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  MessageSquare,
  Mic,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import {
  AdminUser,
  CreatorProfile,
  ForbiddenWordRule,
  IntegrationConfig,
  LlmConfig,
  LlmProviderTestResult,
  LocalAsrStatus,
  OperatorKnowledgeBase,
  Organization,
  WecomAppConfig,
} from '../types';
import { api } from '../api';
import { OnboardingPlanPanel } from './ops/OnboardingPlanPanel';
import { ForbiddenWordsManager } from './ops/ForbiddenWordsManager';
import { AiEvolutionPanel } from './ops/AiEvolutionPanel';

type AdminTab =
  | 'users'
  | 'orgs'
  | 'kb'
  | 'llm'
  | 'xhs_asr'
  | 'wecom'
  | 'forbidden_words'
  | 'ai_evolution';

interface SuperAdminConsoleProps {
  currentAdmin: AdminUser;
  adminUsers: AdminUser[];
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  knowledgeBase?: OperatorKnowledgeBase;
  forbiddenWordRules: ForbiddenWordRule[];
  llmConfig: LlmConfig;
  integrationConfig: IntegrationConfig;
  wecomAppConfig: WecomAppConfig;
  localAsrStatus: LocalAsrStatus | null;
  onAdminUsersChange: (users: AdminUser[]) => void;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onKnowledgeBaseChange: (kb: OperatorKnowledgeBase) => void;
  onForbiddenWordRulesChange: (rules: ForbiddenWordRule[]) => void;
  onLlmConfigChange: (cfg: LlmConfig) => void;
  onIntegrationConfigChange: (cfg: IntegrationConfig) => void;
  onWecomAppConfigChange: (cfg: WecomAppConfig) => void;
  onEnterOpsWorkspace: () => void;
  onLogout: () => void;
  onNotify: (msg: string) => void;
}

export const SuperAdminConsole: React.FC<SuperAdminConsoleProps> = ({
  currentAdmin,
  adminUsers,
  organizations,
  humanCreators,
  knowledgeBase,
  forbiddenWordRules,
  llmConfig,
  integrationConfig,
  wecomAppConfig,
  localAsrStatus,
  onAdminUsersChange,
  onOrganizationsChange,
  onCreatorsChange,
  onKnowledgeBaseChange,
  onForbiddenWordRulesChange,
  onLlmConfigChange,
  onIntegrationConfigChange,
  onWecomAppConfigChange,
  onEnterOpsWorkspace,
  onLogout,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('users');

  // Admin users CRUD state
  const [opUsername, setOpUsername] = useState('');
  const [opDisplayName, setOpDisplayName] = useState('');
  const [opPassword, setOpPassword] = useState('');
  const [opRole, setOpRole] = useState<'operator' | 'org_manager' | 'super_admin'>('operator');
  const [opAllowedOrgs, setOpAllowedOrgs] = useState<string[]>([]);
  const [opCanOperate, setOpCanOperate] = useState(true);
  const [savingOp, setSavingOp] = useState(false);
  const [updatingOpId, setUpdatingOpId] = useState<string | null>(null);

  // System settings state
  const [llmDraft, setLlmDraft] = useState<LlmConfig>(llmConfig);
  const [intDraft, setIntDraft] = useState<IntegrationConfig>(integrationConfig);
  const [wecomDraft, setWecomDraft] = useState<WecomAppConfig>(wecomAppConfig);
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, boolean>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<{
    primary: LlmProviderTestResult;
    fallback: LlmProviderTestResult;
  } | null>(null);
  const [testingImageGen, setTestingImageGen] = useState(false);
  const [imageGenTestResult, setImageGenTestResult] = useState('');
  const llmTestResultRef = useRef<HTMLDivElement | null>(null);

  const partnerOrgs = organizations.filter((o) => o.id !== 'org-individual');
  const orgNameMap: Record<string, string> = {};
  organizations.forEach((o) => {
    orgNameMap[o.id] = o.orgName;
  });

  const handleToggleAllowedOrg = (orgId: string) => {
    setOpAllowedOrgs((prev) =>
      prev.includes(orgId) ? prev.filter((id) => id !== orgId) : [...prev, orgId]
    );
  };

  const handleCreateAdminUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!opUsername.trim() || opPassword.trim().length < 6) {
      onNotify('请填写登录账号和至少 6 位初始密码');
      return;
    }
    if (opRole === 'org_manager' && opAllowedOrgs.length === 0) {
      onNotify('机构主理人账号必须绑定至少 1 个归属机构');
      return;
    }
    setSavingOp(true);
    try {
      const res = await api.adminCreateUser({
        username: opUsername.trim(),
        displayName: opDisplayName.trim() || opUsername.trim(),
        password: opPassword.trim(),
        role: opRole,
        allowedOrgIds: opRole === 'super_admin' ? [] : opAllowedOrgs,
        canOperateWorkspace: opRole === 'org_manager' ? opCanOperate : true,
      });
      onAdminUsersChange(res.adminUsers);
      setOpUsername('');
      setOpDisplayName('');
      setOpPassword('');
      setOpAllowedOrgs([]);
      onNotify(
        `已创建${
          opRole === 'super_admin'
            ? '平台超管'
            : opRole === 'org_manager'
              ? '机构主理人'
              : '运营审核员'
        }账号「${res.adminUser.displayName}」`
      );
    } catch (err: any) {
      onNotify(err?.message || '创建管理账号失败');
    } finally {
      setSavingOp(false);
    }
  };

  const handleResetPassword = async (u: AdminUser) => {
    const nextPwd = window.prompt(`请为「${u.displayName} (@${u.username})」输入新密码（至少 6 位）：`);
    if (!nextPwd) return;
    if (nextPwd.trim().length < 6) {
      onNotify('新密码长度不能少于 6 位');
      return;
    }
    setUpdatingOpId(u.id);
    try {
      const res = await api.adminUpdateUser(u.id, { password: nextPwd.trim() });
      onAdminUsersChange(res.adminUsers);
      onNotify(`已重置「${u.displayName}」登录密码`);
    } catch (err: any) {
      onNotify(err?.message || '重置密码失败');
    } finally {
      setUpdatingOpId(null);
    }
  };

  const handleToggleWorkspace = async (u: AdminUser) => {
    setUpdatingOpId(u.id);
    try {
      const res = await api.adminUpdateUser(u.id, {
        canOperateWorkspace: !u.canOperateWorkspace,
      });
      onAdminUsersChange(res.adminUsers);
      onNotify(
        !u.canOperateWorkspace
          ? `已允许「${u.displayName}」同时进入运营工作台`
          : `已收回「${u.displayName}」进入运营工作台权限`
      );
    } catch (err: any) {
      onNotify(err?.message || '更新权限失败');
    } finally {
      setUpdatingOpId(null);
    }
  };

  const handleDeleteAdminUser = async (u: AdminUser) => {
    if (!window.confirm(`确定永久删除管理账号「${u.displayName} (@${u.username})」吗？`)) return;
    setUpdatingOpId(u.id);
    try {
      const res = await api.adminDeleteUser(u.id);
      onAdminUsersChange(res.adminUsers);
      onNotify(`已删除账号「${u.displayName}」`);
    } catch (err: any) {
      onNotify(err?.message || '删除账号失败');
    } finally {
      setUpdatingOpId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const [llmRes, intRes, wecomRes] = await Promise.all([
        api.saveLlmConfig(llmDraft),
        api.saveIntegrationConfig(intDraft),
        api.saveWecomAppConfig(wecomDraft),
      ]);
      setLlmDraft(llmRes.llmConfig);
      setIntDraft(intRes.integrationConfig);
      setWecomDraft(wecomRes.wecomAppConfig);
      onLlmConfigChange(llmRes.llmConfig);
      onIntegrationConfigChange(intRes.integrationConfig);
      onWecomAppConfigChange(wecomRes.wecomAppConfig);
      onNotify('系统配置（AI 大模型 / 小红书与语音 / 企微通道）已保存');
    } catch (err: any) {
      onNotify(err?.message || '保存配置失败');
    } finally {
      setSavingSettings(false);
    }
  };

  const navGroups: Array<{
    title: string;
    items: Array<{ key: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }>;
  }> = [
    {
      title: '平台治理',
      items: [
        { key: 'users', label: '管理账号', icon: Users },
        { key: 'orgs', label: '机构与模式管理', icon: Building2 },
        { key: 'kb', label: '起号心法知识库', icon: BookOpen },
      ],
    },
    {
      title: '系统配置',
      items: [
        { key: 'llm', label: 'AI 大模型', icon: Cpu },
        { key: 'xhs_asr', label: '小红书与语音', icon: Mic },
        { key: 'wecom', label: '企微通道', icon: MessageSquare },
        { key: 'forbidden_words', label: '违禁词词表', icon: ShieldAlert },
        { key: 'ai_evolution', label: 'AI 进化中心', icon: Sparkles },
      ],
    },
  ];

  const isSystemConfigTab =
    activeTab === 'llm' || activeTab === 'xhs_asr' || activeTab === 'wecom';

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#F3F5F8] text-[#0F172A]">
      {/* Standalone /admin top header */}
      <header className="sticky top-0 z-30 h-[56px] px-4 sm:px-5 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-[6px] bg-[#E11D48] text-white flex items-center justify-center text-[14px] font-bold shrink-0">
            S
          </span>
          <span className="text-[15px] font-bold text-[#0F172A] truncate">ShowMe</span>
          <span className="px-2 py-0.5 rounded-[4px] bg-[#0F172A] text-white text-[11px] font-semibold shrink-0">
            超级管理员后台
          </span>
          <code className="hidden sm:inline px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] text-[11px] font-mono text-[#475569]">
            /admin
          </code>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onEnterOpsWorkspace}
            className="ts-btn-secondary px-3 py-1.5 text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer bg-white"
          >
            <span>进入运营工作台 (/ops)</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[5px] bg-[#F3F5F8] text-[12px] text-[#334155]">
            <KeyRound className="w-3.5 h-3.5 text-[#E11D48]" />
            {currentAdmin.displayName}
          </span>
          <button
            type="button"
            onClick={onLogout}
            className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 text-[#475569] hover:text-[#BE123C] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">退出登录</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        {/* Left grouped secondary nav */}
        <aside className="md:w-[220px] shrink-0 bg-white border-b md:border-b-0 md:border-r border-[#E2E8F0] p-3 flex md:flex-col gap-4 overflow-x-auto md:overflow-visible">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1 shrink-0 md:shrink">
              <div className="px-2.5 py-1 text-[11px] font-semibold text-[#64748B]">
                {group.title}
              </div>
              <div className="flex md:flex-col gap-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setActiveTab(item.key)}
                      className={`px-2.5 py-2 rounded-[6px] text-[12.5px] font-medium flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#0F172A] text-white'
                          : 'text-[#475569] hover:bg-[#F3F5F8] hover:text-[#0F172A]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        {/* Main content area */}
        <main className="flex-1 p-4 sm:p-5 overflow-y-auto">
          <div className="max-w-[1160px] mx-auto space-y-4">
            {activeTab === 'users' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-[18px] font-bold text-[#0F172A]">后台管理账号</h1>
                    <span className="px-2 py-0.5 rounded-[4px] bg-white border border-[#E2E8F0] text-[11.5px] text-[#475569] font-num">
                      共 {adminUsers.length} 个账号
                    </span>
                  </div>
                  <div className="rounded-[8px] border border-[#FECDD3] bg-[#FFF1F2]/70 px-3.5 py-2 text-[12px] text-[#9F1239]">
                    仅超级管理员可新增、重置密码或删除后台管理账号；普通运营与机构主理人仅可在工作台左下角点击头像修改本人密码。
                  </div>
                </div>

                {/* Create admin user card */}
                <form
                  onSubmit={handleCreateAdminUser}
                  className="bg-white rounded-[10px] border border-[#E2E8F0] p-4 sm:p-5 space-y-3.5"
                >
                  <div className="text-[14px] font-semibold text-[#0F172A]">新增后台管理账号</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11.5px] text-[#475569] mb-1">登录账号 *</label>
                      <input
                        required
                        value={opUsername}
                        onChange={(e) => setOpUsername(e.target.value)}
                        placeholder={opRole === 'org_manager' ? '如：boss_yayou' : '如：ops_li'}
                        className="ts-input w-full px-3 py-1.5 text-[13px] font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] text-[#475569] mb-1">显示称呼</label>
                      <input
                        value={opDisplayName}
                        onChange={(e) => setOpDisplayName(e.target.value)}
                        placeholder={
                          opRole === 'super_admin'
                            ? '如：总控管理员'
                            : opRole === 'org_manager'
                              ? '如：林总（亚优）'
                              : '如：李运营'
                        }
                        className="ts-input w-full px-3 py-1.5 text-[13px] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] text-[#475569] mb-1">
                        初始密码（至少 6 位）*
                      </label>
                      <input
                        required
                        type="password"
                        value={opPassword}
                        onChange={(e) => setOpPassword(e.target.value)}
                        placeholder="请设置登录密码"
                        className="ts-input w-full px-3 py-1.5 text-[13px] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] text-[#475569] mb-1">账号角色</label>
                      <select
                        value={opRole}
                        onChange={(e) => {
                          const next = e.target.value as 'operator' | 'org_manager' | 'super_admin';
                          setOpRole(next);
                          if (next === 'super_admin') setOpAllowedOrgs([]);
                        }}
                        className="ts-input w-full px-3 py-1.5 text-[13px] bg-white"
                      >
                        <option value="operator">运营审核员</option>
                        <option value="org_manager">机构主理人</option>
                        <option value="super_admin">平台超管</option>
                      </select>
                    </div>
                  </div>

                  {opRole !== 'super_admin' && partnerOrgs.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="text-[11.5px] text-[#475569]">
                        归属机构范围{opRole === 'org_manager' ? '（必选至少 1 个）' : '（不选则默认可看全部机构）'}：
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {partnerOrgs.map((org) => {
                          const checked = opAllowedOrgs.includes(org.id);
                          return (
                            <label
                              key={org.id}
                              className={`px-2.5 py-1 rounded-[5px] border text-[12px] inline-flex items-center gap-1.5 cursor-pointer ${
                                checked
                                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                  : 'bg-[#F8FAFC] text-[#334155] border-[#E2E8F0]'
                              }`}
                            >
                              <input
                                type="checkbox"
                                className="hidden"
                                checked={checked}
                                onChange={() => handleToggleAllowedOrg(org.id)}
                              />
                              <span>{org.orgName}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {opRole === 'org_manager' ? (
                      <label className="inline-flex items-center gap-2 text-[12px] text-[#334155] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={opCanOperate}
                          onChange={(e) => setOpCanOperate(e.target.checked)}
                        />
                        允许同时进入运营工作台（机构与运营双角色）
                      </label>
                    ) : (
                      <span />
                    )}
                    <button
                      type="submit"
                      disabled={savingOp}
                      className="ts-btn-accent px-4 py-2 text-[12.5px] cursor-pointer disabled:opacity-50"
                    >
                      {savingOp ? '创建中...' : '创建管理账号'}
                    </button>
                  </div>
                </form>

                {/* Admin users table */}
                <div className="bg-white rounded-[10px] border border-[#E2E8F0] overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
                    <h2 className="text-[14px] font-semibold text-[#0F172A]">
                      现有管理账号列表（{adminUsers.length} 个）
                    </h2>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px] border-collapse">
                      <thead>
                        <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                          <th className="py-2.5 px-4 font-medium">账号与称呼</th>
                          <th className="py-2.5 px-3 font-medium">角色</th>
                          <th className="py-2.5 px-3 font-medium">管辖机构</th>
                          <th className="py-2.5 px-3 font-medium">创建时间</th>
                          <th className="py-2.5 px-4 font-medium text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {adminUsers.map((u) => {
                          const isSelf = u.id === currentAdmin.id;
                          const orgLabels =
                            u.role === 'super_admin'
                              ? '全部机构'
                              : Array.isArray(u.allowedOrgIds) && u.allowedOrgIds.length > 0
                                ? u.allowedOrgIds.map((id) => orgNameMap[id] || id).join('、')
                                : '全部机构';
                          return (
                            <tr key={u.id} className="hover:bg-[#F8FAFC]">
                              <td className="py-3 px-4">
                                <div className="font-semibold text-[#0F172A]">{u.displayName}</div>
                                <div className="text-[11.5px] font-mono text-[#64748B]">
                                  @{u.username}
                                  {isSelf ? '（当前登录）' : ''}
                                </div>
                              </td>
                              <td className="py-3 px-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-[4px] text-[11px] font-semibold ${
                                      u.role === 'super_admin'
                                        ? 'bg-[#0F172A] text-white'
                                        : u.role === 'org_manager'
                                          ? 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]'
                                          : 'bg-[#F3F5F8] text-[#334155] border border-[#E2E8F0]'
                                    }`}
                                  >
                                    {u.role === 'super_admin'
                                      ? '平台超管'
                                      : u.role === 'org_manager'
                                        ? '机构主理人'
                                        : '运营审核员'}
                                  </span>
                                  {u.role === 'org_manager' && u.canOperateWorkspace && (
                                    <span className="px-1.5 py-0.5 rounded-[4px] bg-[#ECFDF5] text-[#065F46] text-[10.5px] font-medium">
                                      可进运营台
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-3 text-[#334155]">{orgLabels}</td>
                              <td className="py-3 px-3 text-[#64748B] font-num">
                                {u.createdAt || '-'}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  {u.role === 'org_manager' && (
                                    <button
                                      type="button"
                                      disabled={updatingOpId === u.id}
                                      onClick={() => handleToggleWorkspace(u)}
                                      className="ts-btn-secondary px-2 py-1 text-[11.5px] cursor-pointer"
                                    >
                                      {u.canOperateWorkspace ? '关运营权限' : '开运营权限'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={updatingOpId === u.id}
                                    onClick={() => handleResetPassword(u)}
                                    className="ts-btn-secondary px-2 py-1 text-[11.5px] cursor-pointer"
                                  >
                                    重置密码
                                  </button>
                                  {!isSelf && (
                                    <button
                                      type="button"
                                      disabled={updatingOpId === u.id}
                                      onClick={() => handleDeleteAdminUser(u)}
                                      className="ts-btn-secondary px-2 py-1 text-[11.5px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      删除
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'orgs' && (
              <div className="space-y-3">
                <div>
                  <h1 className="text-[18px] font-bold text-[#0F172A]">机构与模式管理</h1>
                  <p className="text-[12.5px] text-[#475569] mt-0.5">
                    管理合作机构、专属入驻机构码，以及 MCN 三段式与企业门店 KOS 模式切换。
                  </p>
                </div>
                <OnboardingPlanPanel
                  embeddedMode="matrix"
                  organizations={organizations}
                  humanCreators={humanCreators}
                  currentAdmin={currentAdmin}
                  knowledgeBase={knowledgeBase}
                  onCreatorsChange={onCreatorsChange}
                  onOrganizationsChange={onOrganizationsChange}
                  onKnowledgeBaseChange={onKnowledgeBaseChange}
                  onNotify={onNotify}
                />
              </div>
            )}

            {activeTab === 'kb' && (
              <div className="space-y-3">
                <div>
                  <h1 className="text-[18px] font-bold text-[#0F172A]">起号心法知识库</h1>
                  <p className="text-[12.5px] text-[#475569] mt-0.5">
                    维护运营起号方法论与可复用爆款题型模板。
                  </p>
                </div>
                <OnboardingPlanPanel
                  embeddedMode="kb"
                  organizations={organizations}
                  humanCreators={humanCreators}
                  currentAdmin={currentAdmin}
                  knowledgeBase={knowledgeBase}
                  onCreatorsChange={onCreatorsChange}
                  onOrganizationsChange={onOrganizationsChange}
                  onKnowledgeBaseChange={onKnowledgeBaseChange}
                  onNotify={onNotify}
                />
              </div>
            )}

            {isSystemConfigTab && (
              <form onSubmit={handleSaveSettings} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h1 className="text-[18px] font-bold text-[#0F172A]">
                      {activeTab === 'llm'
                        ? 'AI 大模型配置'
                        : activeTab === 'xhs_asr'
                          ? '小红书抓取与语音转写'
                          : '企业微信通道配置'}
                    </h1>
                    <p className="text-[12.5px] text-[#475569] mt-0.5">
                      修改后点击「保存配置」立即生效，涉及密钥字段留空或保持星号不会覆盖原值。
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="ts-btn-accent px-5 py-2 text-[13px] cursor-pointer disabled:opacity-50"
                  >
                    {savingSettings ? '保存中...' : '保存配置'}
                  </button>
                </div>

                {activeTab === 'llm' && (
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#111315]">
                        双模型自动容灾（OpenRouter / Gemini 主 → DeepSeek V4 Pro 兜底）
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={llmDraft.enabled}
                          onChange={(e) => setLlmDraft((p) => ({ ...p, enabled: e.target.checked }))}
                        />
                        启用日常 AI（派单 / 审稿 / 改写）
                      </label>
                    </div>

                    <label className="flex items-center gap-2 rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-[12px] text-[#3A3F47] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(llmDraft.enableBlueprintLlm)}
                        onChange={(e) =>
                          setLlmDraft((p) => ({ ...p, enableBlueprintLlm: e.target.checked }))
                        }
                      />
                      <span>新号蓝图 / 老号诊断启用 AI 润色（默认关闭，仅走本地规则与人工编辑省 Token）</span>
                    </label>

                    <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-semibold text-[#111315]">
                          主模型：OpenRouter BYOK（Gemini Helium Latest）
                        </span>
                        <span className="text-[#616773]">
                          {llmDraft.hasGeminiApiKey
                            ? '已配置密钥（15s 超时自动降级）'
                            : '未配置（暂直走 DeepSeek 兜底）'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-[#616773] mb-1">
                            OpenRouter / Gemini Base URL
                          </label>
                          <input
                            value={llmDraft.geminiBaseUrl || 'https://openrouter.ai/api/v1'}
                            onChange={(e) =>
                              setLlmDraft((p) => ({ ...p, geminiBaseUrl: e.target.value }))
                            }
                            placeholder="https://openrouter.ai/api/v1"
                            className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#616773] mb-1">主模型 ID</label>
                          <input
                            value={llmDraft.geminiModel || '~google/gemini-helium-latest'}
                            onChange={(e) =>
                              setLlmDraft((p) => ({ ...p, geminiModel: e.target.value }))
                            }
                            placeholder="~google/gemini-helium-latest"
                            className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">
                          OpenRouter / Gemini API Key
                        </label>
                        <div className="relative">
                          <input
                            type={visibleSecrets.gemini ? 'text' : 'password'}
                            value={llmDraft.geminiApiKey || ''}
                            onChange={(e) =>
                              setLlmDraft((p) => ({ ...p, geminiApiKey: e.target.value }))
                            }
                            placeholder={
                              llmDraft.hasGeminiApiKey
                                ? '已配置（保持星号或留空不覆盖）'
                                : '填入 OpenRouter Key (sk-or-v1-...)'
                            }
                            className="ts-input w-full pl-3 pr-9 py-1.5 text-[12px] bg-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleSecrets((p) => ({ ...p, gemini: !p.gemini }))
                            }
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#3A3F47] cursor-pointer"
                          >
                            {visibleSecrets.gemini ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-semibold text-[#111315]">
                          自动降级兜底模型：DeepSeek V4 Pro（官网国内直连）
                        </span>
                        <span
                          className={
                            llmDraft.hasApiKey ? 'text-[#15803D] font-medium' : 'text-[#616773]'
                          }
                        >
                          {llmDraft.hasApiKey ? '已配置（国内直连兜底）' : '未配置'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-[#616773] mb-1">
                            兜底 API Base URL
                          </label>
                          <input
                            value={llmDraft.baseUrl}
                            onChange={(e) => setLlmDraft((p) => ({ ...p, baseUrl: e.target.value }))}
                            placeholder="https://api.deepseek.com/v1"
                            className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#616773] mb-1">兜底模型名</label>
                          <input
                            value={llmDraft.model}
                            onChange={(e) => setLlmDraft((p) => ({ ...p, model: e.target.value }))}
                            placeholder="deepseek-v4-pro"
                            className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">
                          DeepSeek API Key
                        </label>
                        <div className="relative">
                          <input
                            type={visibleSecrets.deepseek ? 'text' : 'password'}
                            value={llmDraft.apiKey}
                            onChange={(e) => setLlmDraft((p) => ({ ...p, apiKey: e.target.value }))}
                            placeholder={
                              llmDraft.hasApiKey
                                ? '已配置（保持星号或留空不覆盖）'
                                : 'DeepSeek API Key'
                            }
                            className="ts-input w-full pl-3 pr-9 py-1.5 text-[12px] bg-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleSecrets((p) => ({ ...p, deepseek: !p.deepseek }))
                            }
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#3A3F47] cursor-pointer"
                          >
                            {visibleSecrets.deepseek ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-[var(--line)] bg-white p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-[#111315]">
                          连通性自检（使用当前表单参数，不自动保存）
                        </span>
                        <button
                          type="button"
                          disabled={testingLlm}
                          onClick={async () => {
                            setTestingLlm(true);
                            setLlmTestResult(null);
                            try {
                              const res = await api.testLlmConfig(llmDraft);
                              setLlmTestResult(res.result);
                            } catch (err: any) {
                              onNotify(err?.message || '连通性测试失败');
                            } finally {
                              setTestingLlm(false);
                            }
                          }}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                        >
                          {testingLlm ? '测试中...' : '测试主/备模型连通性'}
                        </button>
                      </div>
                      {llmTestResult && (
                        <div
                          ref={llmTestResultRef}
                          className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]"
                        >
                          <div
                            className={`rounded-lg px-2.5 py-2 ${
                              llmTestResult.primary.ok
                                ? 'bg-[#ECFDF3] text-[#15803D]'
                                : llmTestResult.primary.configured
                                  ? 'bg-[#FEF2F2] text-[#DC2626]'
                                  : 'bg-[#F3F5F8] text-[#475569]'
                            }`}
                          >
                            <div className="font-semibold">
                              主模型：
                              {llmTestResult.primary.ok
                                ? `已连通 (${llmTestResult.primary.latencyMs}ms)`
                                : llmTestResult.primary.configured
                                  ? '连接失败'
                                  : '未配置'}
                            </div>
                            <div className="mt-0.5 break-all">
                              {llmTestResult.primary.ok
                                ? `${llmTestResult.primary.model} → ${llmTestResult.primary.preview || 'OK'}`
                                : llmTestResult.primary.error}
                            </div>
                          </div>
                          <div
                            className={`rounded-lg px-2.5 py-2 ${
                              llmTestResult.fallback.ok
                                ? 'bg-[#ECFDF3] text-[#15803D]'
                                : llmTestResult.fallback.configured
                                  ? 'bg-[#FEF2F2] text-[#DC2626]'
                                  : 'bg-[#F3F5F8] text-[#475569]'
                            }`}
                          >
                            <div className="font-semibold">
                              兜底：
                              {llmTestResult.fallback.ok
                                ? `已连通 (${llmTestResult.fallback.latencyMs}ms)`
                                : llmTestResult.fallback.configured
                                  ? '连接失败'
                                  : '未配置'}
                            </div>
                            <div className="mt-0.5 break-all">
                              {llmTestResult.fallback.ok
                                ? `${llmTestResult.fallback.model} → ${llmTestResult.fallback.preview || 'OK'}`
                                : llmTestResult.fallback.error}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeTab === 'xhs_asr' && (
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-4">
                    <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#111315]">
                          小红书老号抓取诊断（JustOneAPI）
                        </span>
                        <div className="flex items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#3A3F47] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(intDraft.justOneBatchEnabled)}
                              onChange={(e) =>
                                setIntDraft((p) => ({
                                  ...p,
                                  justOneBatchEnabled: e.target.checked,
                                }))
                              }
                            />
                            启用批量/定时抓取
                          </label>
                          <span className="text-[11px] text-[#616773]">
                            {intDraft.hasJustOneApiToken ? '已配置密钥' : '未配置'}
                          </span>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#616773] leading-relaxed">
                        默认关闭（长期账号/对标/关键词读 T+1 本地缓存，零额度消耗）；选题中心的临时贴链接与临时搜关键词走单次按需 JustOneAPI，不受此开关影响。
                      </p>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">
                          服务地址 Base URL
                        </label>
                        <input
                          value={intDraft.justOneApiBaseUrl || 'https://api.justoneapi.com'}
                          onChange={(e) =>
                            setIntDraft((p) => ({ ...p, justOneApiBaseUrl: e.target.value }))
                          }
                          placeholder="https://api.justoneapi.com"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">
                          JustOneAPI Token
                        </label>
                        <div className="relative">
                          <input
                            type={visibleSecrets.justone ? 'text' : 'password'}
                            value={intDraft.justOneApiToken || ''}
                            onChange={(e) =>
                              setIntDraft((p) => ({ ...p, justOneApiToken: e.target.value }))
                            }
                            placeholder={
                              intDraft.hasJustOneApiToken
                                ? '已配置（保持星号不覆盖）'
                                : 'JustOneAPI Token'
                            }
                            className="ts-input w-full pl-3 pr-9 py-1.5 text-[12px] bg-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleSecrets((p) => ({ ...p, justone: !p.justone }))
                            }
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#3A3F47] cursor-pointer"
                          >
                            {visibleSecrets.justone ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-[#111315]">
                          后端语音转写 ASR（优先外部 Whisper，默认走本机离线 SenseVoice）
                        </span>
                        <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={intDraft.asrEnabled}
                            onChange={(e) =>
                              setIntDraft((p) => ({ ...p, asrEnabled: e.target.checked }))
                            }
                          />
                          启用
                        </label>
                      </div>
                      <div
                        className={`rounded-lg px-3 py-2 text-[11px] ${
                          localAsrStatus?.ready
                            ? 'bg-[#ECFDF3] text-[#15803D]'
                            : 'bg-[#FFFBEB] text-[#B45309]'
                        }`}
                      >
                        {localAsrStatus?.ready
                          ? '本机离线语音模型已就绪，无需配置云端 Key 即可自动转写。'
                          : '本机离线语音转写模型尚未就绪（可联系运维启用离线转写，或在此配置外部 Whisper 接口）。'}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-[#616773] mb-1">
                            ASR API Base URL
                          </label>
                          <input
                            value={intDraft.asrBaseUrl}
                            onChange={(e) =>
                              setIntDraft((p) => ({ ...p, asrBaseUrl: e.target.value }))
                            }
                            placeholder="https://api.openai.com/v1"
                            className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#616773] mb-1">ASR 模型名</label>
                          <input
                            value={intDraft.asrModel}
                            onChange={(e) =>
                              setIntDraft((p) => ({ ...p, asrModel: e.target.value }))
                            }
                            placeholder="whisper-1"
                            className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">ASR API Key</label>
                        <div className="relative">
                          <input
                            type={visibleSecrets.asr ? 'text' : 'password'}
                            value={intDraft.asrApiKey}
                            onChange={(e) =>
                              setIntDraft((p) => ({ ...p, asrApiKey: e.target.value }))
                            }
                            placeholder={
                              intDraft.hasAsrApiKey
                                ? '已配置（留空或保持星号不覆盖）'
                                : 'ASR API Key'
                            }
                            className="ts-input w-full pl-3 pr-9 py-1.5 text-[12px] bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => setVisibleSecrets((p) => ({ ...p, asr: !p.asr }))}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#3A3F47] cursor-pointer"
                          >
                            {visibleSecrets.asr ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-semibold text-[#111315]">
                          AI 生图兜底通道（OpenAI 兼容 Images API）
                        </span>
                        <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(intDraft.imageGenEnabled)}
                            onChange={(e) =>
                              setIntDraft((p) => ({
                                ...p,
                                imageGenEnabled: e.target.checked,
                              }))
                            }
                          />
                          启用
                        </label>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-[#616773] mb-1">Base URL</label>
                          <input
                            value={intDraft.imageGenBaseUrl || 'https://api.pytn.blog/v1'}
                            onChange={(e) =>
                              setIntDraft((p) => ({ ...p, imageGenBaseUrl: e.target.value }))
                            }
                            placeholder="https://api.pytn.blog/v1"
                            className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#616773] mb-1">模型名</label>
                          <input
                            value={intDraft.imageGenModel || 'gpt-image-2.5-sunburst'}
                            onChange={(e) =>
                              setIntDraft((p) => ({ ...p, imageGenModel: e.target.value }))
                            }
                            placeholder="gpt-image-2.5-sunburst"
                            className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="relative flex-1 min-w-[200px]">
                          <label className="block text-[11px] text-[#616773] mb-1">API Key</label>
                          <input
                            type={visibleSecrets.imgGen ? 'text' : 'password'}
                            value={intDraft.imageGenApiKey || ''}
                            onChange={(e) =>
                              setIntDraft((p) => ({ ...p, imageGenApiKey: e.target.value }))
                            }
                            placeholder={
                              intDraft.hasImageGenApiKey
                                ? '已配置（保持星号不覆盖）'
                                : '粘贴 AI 生图 API Key'
                            }
                            className="ts-input w-full pl-3 pr-9 py-1.5 text-[12px] bg-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleSecrets((p) => ({ ...p, imgGen: !p.imgGen }))
                            }
                            className="absolute right-2.5 bottom-2 text-[#9CA3AF] hover:text-[#3A3F47] cursor-pointer"
                          >
                            {visibleSecrets.imgGen ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={testingImageGen}
                          onClick={async () => {
                            setTestingImageGen(true);
                            setImageGenTestResult('');
                            try {
                              const r = await api.testImageGenConfig({
                                imageGenBaseUrl: intDraft.imageGenBaseUrl,
                                imageGenModel: intDraft.imageGenModel,
                                imageGenApiKey: intDraft.imageGenApiKey,
                              });
                              setImageGenTestResult(
                                r.ok
                                  ? `连通成功（${r.model} · ${r.latencyMs}ms）`
                                  : `失败：${r.error || '未知错误'}`
                              );
                            } catch (err: any) {
                              setImageGenTestResult(`失败：${err?.message || '请求异常'}`);
                            } finally {
                              setTestingImageGen(false);
                            }
                          }}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
                        >
                          {testingImageGen ? '测试中…' : '测试生图连接'}
                        </button>
                      </div>
                      {imageGenTestResult && (
                        <div className="text-[11px] text-[#334155]">{imageGenTestResult}</div>
                      )}
                    </div>
                  </div>
                )}

                {activeTab === 'wecom' && (
                  <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-[#111315]">
                        专属顾问好友码 + 企微通知配置
                      </span>
                      <span className="text-[11px] text-[#616773]">
                        {wecomDraft.hasContactsSecret ? '已配通讯录密钥' : '可选配'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-[#616773] mb-1">
                          通讯录同步 Secret
                        </label>
                        <div className="relative">
                          <input
                            type={visibleSecrets.wecom ? 'text' : 'password'}
                            value={wecomDraft.contactsSecret || ''}
                            onChange={(e) =>
                              setWecomDraft((p) => ({ ...p, contactsSecret: e.target.value }))
                            }
                            placeholder={
                              wecomDraft.hasContactsSecret
                                ? '已配置（保持星号不覆盖）'
                                : '通讯录同步 Secret'
                            }
                            className="ts-input w-full pl-3 pr-9 py-1.5 text-[12px] bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => setVisibleSecrets((p) => ({ ...p, wecom: !p.wecom }))}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#3A3F47] cursor-pointer"
                          >
                            {visibleSecrets.wecom ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">博主部门 ID</label>
                        <input
                          type="number"
                          min={1}
                          value={wecomDraft.creatorDeptId || 1}
                          onChange={(e) =>
                            setWecomDraft((p) => ({
                              ...p,
                              creatorDeptId: Math.max(1, Number(e.target.value) || 1),
                            }))
                          }
                          placeholder="默认 1"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                    </div>
                    <div className="space-y-2.5 pt-2 border-t border-[var(--line)]">
                      <label className="flex items-center gap-2 text-[12px] font-medium text-[#0F172A] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wecomDraft.showMpBindCard !== false}
                          onChange={(e) =>
                            setWecomDraft((p) => ({ ...p, showMpBindCard: e.target.checked }))
                          }
                        />
                        在小程序端展示「添加专属顾问微信」卡片
                      </label>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-[11px] text-[#616773]">
                            专属顾问企业微信好友码
                          </label>
                          <div className="flex items-center gap-3">
                            {(wecomDraft.contactQrUrl || wecomDraft.pluginQrUrl) && (
                              <button
                                type="button"
                                className="text-[11px] text-[#616773] hover:text-[#BE123C] cursor-pointer"
                                onClick={() =>
                                  setWecomDraft((p) => ({
                                    ...p,
                                    contactQrUrl: '',
                                    pluginQrUrl: '',
                                  }))
                                }
                              >
                                清空
                              </button>
                            )}
                            <label className="text-[11px] text-[#BE123C] font-medium cursor-pointer hover:underline">
                              上传二维码图片
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (!file) return;
                                  try {
                                    const res = await api.uploadWecomPluginQr(file);
                                    setWecomDraft(res.wecomAppConfig);
                                    onWecomAppConfigChange(res.wecomAppConfig);
                                    onNotify('已上传并更新企业微信好友二维码');
                                  } catch (err: any) {
                                    onNotify(err?.message || '上传二维码失败');
                                  }
                                }}
                              />
                            </label>
                          </div>
                        </div>
                        <input
                          value={wecomDraft.contactQrUrl || wecomDraft.pluginQrUrl || ''}
                          onChange={(e) =>
                            setWecomDraft((p) => ({
                              ...p,
                              contactQrUrl: e.target.value,
                              pluginQrUrl: e.target.value,
                            }))
                          }
                          placeholder="https://... 或点击右上角上传企业微信好友码"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                        {(wecomDraft.contactQrUrl || wecomDraft.pluginQrUrl) && (
                          <div className="mt-2 flex items-center gap-3">
                            <img
                              src={wecomDraft.contactQrUrl || wecomDraft.pluginQrUrl}
                              alt="当前企业微信二维码"
                              className="w-24 h-24 object-contain rounded border border-[var(--line)] bg-white p-1"
                            />
                            <div className="text-[11px] text-[#616773]">
                              当前生效二维码预览（上传后自动套用 v4 引导海报）
                            </div>
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">
                          小程序绑定卡片标题
                        </label>
                        <input
                          value={wecomDraft.mpBindTitle || ''}
                          onChange={(e) =>
                            setWecomDraft((p) => ({ ...p, mpBindTitle: e.target.value }))
                          }
                          placeholder="添加专属内容官，进度随时同步"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </form>
            )}

            {activeTab === 'forbidden_words' && (
              <div className="space-y-3">
                <div>
                  <h1 className="text-[18px] font-bold text-[#0F172A]">违禁词词表</h1>
                  <p className="text-[12.5px] text-[#475569] mt-0.5">
                    管理小红书违禁词自动替换规则，保存后对笔记生成与审稿全局生效。
                  </p>
                </div>
                <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-4">
                  <ForbiddenWordsManager
                    initialRules={forbiddenWordRules}
                    canEdit={true}
                    onRulesChange={onForbiddenWordRulesChange}
                    onNotify={onNotify}
                  />
                </div>
              </div>
            )}

            {activeTab === 'ai_evolution' && (
              <AiEvolutionPanel onNotify={onNotify} />
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
