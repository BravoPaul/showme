import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  MessageSquare,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import {
  AdminUser,
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  ExternalSyncMeta,
  IntegrationConfig,
  Organization,
  WecomAppConfig,
} from '../types';
import { api } from '../api';
import { OnboardingPlanPanel } from './ops/OnboardingPlanPanel';

type AdminTab = 'users' | 'orgs' | 'wecom' | 'sync';

interface SuperAdminConsoleProps {
  currentAdmin: AdminUser;
  adminUsers: AdminUser[];
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  externalSyncMeta?: ExternalSyncMeta | null;
  integrationConfig: IntegrationConfig;
  wecomAppConfig: WecomAppConfig;
  onAdminUsersChange: (users: AdminUser[]) => void;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onExternalSyncMetaChange?: (meta: ExternalSyncMeta | null) => void;
  onContentTopicsChange?: (topics: ContentTopic[]) => void;
  onXhsPostsChange?: (posts: DailyXhsPost[]) => void;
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
  externalSyncMeta = null,
  integrationConfig,
  wecomAppConfig,
  onAdminUsersChange,
  onOrganizationsChange,
  onCreatorsChange,
  onExternalSyncMetaChange,
  onContentTopicsChange,
  onXhsPostsChange,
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
  const [intDraft, setIntDraft] = useState<IntegrationConfig>(integrationConfig);
  const [wecomDraft, setWecomDraft] = useState<WecomAppConfig>(wecomAppConfig);
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, boolean>>({});
  const [savingSettings, setSavingSettings] = useState(false);

  // External sync state
  const [syncConfig, setSyncConfig] = useState<{
    fuxiOutboxDir: string;
    hermesOutboxDir: string;
    fuxiDirExists: boolean;
    hermesDirExists: boolean;
    intervalMs: number;
  } | null>(null);
  const [syncMetaLocal, setSyncMetaLocal] = useState<ExternalSyncMeta | null>(externalSyncMeta);
  const [syncingExternal, setSyncingExternal] = useState(false);

  useEffect(() => {
    setSyncMetaLocal(externalSyncMeta);
  }, [externalSyncMeta]);

  useEffect(() => {
    if (activeTab !== 'sync') return;
    api
      .getExternalSyncStatus()
      .then((res) => {
        setSyncConfig(res.config);
        setSyncMetaLocal(res.syncMeta);
        onExternalSyncMetaChange?.(res.syncMeta);
      })
      .catch(() => {});
  }, [activeTab]);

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
      const [intRes, wecomRes] = await Promise.all([
        api.saveIntegrationConfig(intDraft),
        api.saveWecomAppConfig(wecomDraft),
      ]);
      setIntDraft(intRes.integrationConfig);
      setWecomDraft(wecomRes.wecomAppConfig);
      onIntegrationConfigChange(intRes.integrationConfig);
      onWecomAppConfigChange(wecomRes.wecomAppConfig);
      onNotify('系统配置（企微通道 / 小红书同步）已保存');
    } catch (err: any) {
      onNotify(err?.message || '保存配置失败');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRunExternalSync = async () => {
    setSyncingExternal(true);
    try {
      const res = await api.runExternalSync();
      setSyncMetaLocal(res.syncMeta);
      onExternalSyncMetaChange?.(res.syncMeta);
      onContentTopicsChange?.(res.contentTopics);
      onXhsPostsChange?.(res.xhsPosts);
      onNotify(
        `同步完成：伏羲新导 ${res.syncMeta.fuxi.topicsImported} / Hermes 新导 ${res.syncMeta.hermes.notesImported}`
      );
    } catch (err: any) {
      onNotify(`同步失败：${err?.message || '请稍后重试'}`);
    } finally {
      setSyncingExternal(false);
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
      ],
    },
    {
      title: '系统配置',
      items: [
        { key: 'wecom', label: '企微通道', icon: MessageSquare },
        { key: 'sync', label: '数据与同步', icon: Database },
      ],
    },
  ];

  const isSystemConfigTab = activeTab === 'wecom' || activeTab === 'sync';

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
                  onCreatorsChange={onCreatorsChange}
                  onOrganizationsChange={onOrganizationsChange}
                  onNotify={onNotify}
                />
              </div>
            )}

            {isSystemConfigTab && (
              <form onSubmit={handleSaveSettings} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h1 className="text-[18px] font-bold text-[#0F172A]">
                      {activeTab === 'sync' ? '数据与同步配置' : '企业微信通道配置'}
                    </h1>
                    <p className="text-[12.5px] text-[#475569] mt-0.5">
                      {activeTab === 'sync'
                        ? '查看 Fuxi / Hermes 结果目录同步状态，并管理小红书历史同步接口。'
                        : '修改后点击「保存配置」立即生效，涉及密钥字段留空或保持星号不会覆盖原值。'}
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

                {activeTab === 'sync' && (
                  <div className="space-y-4">
                    <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-[14px] font-semibold text-[#0F172A]">
                            Fuxi / Hermes 结果目录定时扫描
                          </div>
                          <div className="text-[11.5px] text-[#64748B] font-num mt-0.5">
                            轮询间隔：{Math.round((syncConfig?.intervalMs || 180000) / 1000)} 秒 · 上次同步：
                            {syncMetaLocal?.lastSyncAt || '尚未同步'}（状态：{syncMetaLocal?.lastSyncStatus || 'idle'}）
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={syncingExternal}
                          onClick={handleRunExternalSync}
                          className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-[#E11D48] ${syncingExternal ? 'animate-spin' : ''}`} />
                          {syncingExternal ? '同步中...' : '立即同步'}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px]">
                        <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#0F172A]">Fuxi Outbox 目录</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                                syncConfig?.fuxiDirExists
                                  ? 'bg-[#ECFDF5] text-[#065F46]'
                                  : 'bg-[#FEF2F2] text-[#991B1B]'
                              }`}
                            >
                              {syncConfig?.fuxiDirExists ? '目录就绪' : '未找到'}
                            </span>
                          </div>
                          <code className="block text-[11px] font-mono text-[#475569] break-all">
                            {syncConfig?.fuxiOutboxDir || syncMetaLocal?.fuxiOutboxDir || '—'}
                          </code>
                          <div className="text-[11.5px] text-[#334155] font-num">
                            扫描日期：{syncMetaLocal?.fuxi?.datesScanned ?? 0} · 新增：
                            {syncMetaLocal?.fuxi?.topicsImported ?? 0} · 更新：
                            {syncMetaLocal?.fuxi?.topicsUpdated ?? 0}
                            {(syncMetaLocal?.fuxi?.topicsPruned ?? 0) > 0
                              ? ` · 清理失效：${syncMetaLocal?.fuxi?.topicsPruned}`
                              : ''}
                            {(syncMetaLocal?.fuxi?.qaSkippedDates?.length ?? 0) > 0
                              ? ` · 跳过未过QA：${syncMetaLocal?.fuxi?.qaSkippedDates?.length}`
                              : ''}
                          </div>
                        </div>

                        <div className="rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#0F172A]">Hermes Outbox 目录</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${
                                syncConfig?.hermesDirExists
                                  ? 'bg-[#ECFDF5] text-[#065F46]'
                                  : 'bg-[#FEF2F2] text-[#991B1B]'
                              }`}
                            >
                              {syncConfig?.hermesDirExists ? '目录就绪' : '未找到'}
                            </span>
                          </div>
                          <code className="block text-[11px] font-mono text-[#475569] break-all">
                            {syncConfig?.hermesOutboxDir || syncMetaLocal?.hermesOutboxDir || '—'}
                          </code>
                          <div className="text-[11.5px] text-[#334155] font-num">
                            扫描批次：{syncMetaLocal?.hermes?.batchesScanned ?? 0} · 新增：
                            {syncMetaLocal?.hermes?.notesImported ?? 0} · 更新：
                            {syncMetaLocal?.hermes?.notesUpdated ?? 0} · 跳过已删：
                            {syncMetaLocal?.hermes?.skippedDeleted ?? 0}
                            {(syncMetaLocal?.hermes?.revokedRemoved ?? 0) > 0
                              ? ` · 作废清理：${syncMetaLocal?.hermes?.revokedRemoved}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      {syncMetaLocal?.lastError && (
                        <div className="rounded-[6px] bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-[12px] text-[#991B1B]">
                          最近异常：{syncMetaLocal.lastError}
                        </div>
                      )}

                      {((syncMetaLocal?.fuxi?.unmatchedBloggers?.length || 0) > 0 ||
                        (syncMetaLocal?.hermes?.unmatchedBloggers?.length || 0) > 0) && (
                        <div className="rounded-[6px] bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-[12px] text-[#92400E] space-y-1">
                          <div className="font-semibold">存在未匹配到 ShowMe 档案的博主（数据已保留）：</div>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              ...(syncMetaLocal?.fuxi?.unmatchedBloggers || []),
                              ...(syncMetaLocal?.hermes?.unmatchedBloggers || []),
                            ]
                              .filter(
                                (v, i, arr) =>
                                  arr.findIndex((x) => x.bloggerId === v.bloggerId) === i
                              )
                              .map((b) => (
                                <span
                                  key={b.bloggerId}
                                  className="px-2 py-0.5 rounded bg-white border border-[#FDE68A] text-[11px]"
                                >
                                  {b.bloggerName || b.bloggerId}
                                </span>
                              ))}
                          </div>
                        </div>
                      )}

                      {(syncMetaLocal?.hermes?.shaErrors?.length || 0) > 0 && (
                        <div className="rounded-[6px] bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-[12px] text-[#991B1B] space-y-1">
                          <div className="font-semibold">
                            SHA-256 校验失败（{syncMetaLocal!.hermes.shaErrors.length} 条）：
                          </div>
                          <ul className="list-disc pl-5 text-[11px] font-mono">
                            {syncMetaLocal!.hermes.shaErrors.slice(0, 10).map((e, i) => (
                              <li key={i}>
                                {e.batchId} / {e.noteId} ({e.file}): {e.reason}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    <div className="bg-white rounded-[10px] border border-[#E2E8F0] p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#111315]">
                          小红书历史笔记同步（JustOneAPI）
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

          </div>
        </main>
      </div>
    </div>
  );
};
