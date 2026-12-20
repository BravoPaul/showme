import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Edit3, KeyRound, Search, Settings, Trash2, Unlink, UserPlus, X } from 'lucide-react';
import {
  AdminUser,
  BenchmarkStylePreset,
  CreatorProfile,
  DailyXhsPost,
  MicroTask,
  Organization,
} from '../../types';
import { api } from '../../api';

interface AccountManagementPanelProps {
  organizations: Organization[];
  humanCreators: CreatorProfile[];
  xhsPosts: DailyXhsPost[];
  todayStr: string;
  adminUsers: AdminUser[];
  currentAdmin: AdminUser | null;
  onOpenSettings?: () => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onMicroTasksChange: (tasks: MicroTask[]) => void;
  onXhsPostsChange: (posts: DailyXhsPost[]) => void;
  onAdminUsersChange?: (users: AdminUser[]) => void;
  onGoToDispatch: (creatorId: string) => void;
  onGoToXhs: (creatorId: string, post?: DailyXhsPost | null) => void;
  onNotify: (msg: string) => void;
}

export const AccountManagementPanel: React.FC<AccountManagementPanelProps> = ({
  organizations,
  humanCreators,
  xhsPosts,
  todayStr,
  adminUsers,
  currentAdmin,
  onOpenSettings,
  onCreatorsChange,
  onMicroTasksChange,
  onXhsPostsChange,
  onAdminUsersChange,
  onGoToDispatch,
  onGoToXhs,
  onNotify,
}) => {
  const [editingCreatorId, setEditingCreatorId] = useState<string>('');
  const [cName, setCName] = useState('');
  const [cHandle, setCHandle] = useState('');
  const [cXhsId, setCXhsId] = useState('');
  const [cContact, setCContact] = useState('');
  const [cWecomUserId, setCWecomUserId] = useState('');
  const [cLoginAccount, setCLoginAccount] = useState('');
  const [cLoginPassword, setCLoginPassword] = useState('');
  const [cNiche, setCNiche] = useState('');
  const [cPersona, setCPersona] = useState('');
  const [cBenchmarkBlogger, setCBenchmarkBlogger] = useState('');
  const [cDefaultKeywords, setCDefaultKeywords] = useState('');
  const [showSkincareBenchmarks, setShowSkincareBenchmarks] = useState(false);
  const [benchmarkStyles, setBenchmarkStyles] = useState<BenchmarkStylePreset[]>([]);
  const [cOrgId, setCOrgId] = useState<string>(organizations[0]?.id || '');

  const isEditingSkincareCreator = useMemo(() => {
    const selectedOrg = organizations.find((o) => o.id === cOrgId);
    const hay = `${cNiche} ${cPersona} ${selectedOrg?.industry || ''}`;
    return /护肤|美业|皮肤|油痘|敏肌|洁面|面霜|精华|防晒|修护|成分党|医美|脂皮|刷酸/.test(hay);
  }, [cNiche, cPersona, cOrgId, organizations]);

  const visibleBenchmarkStyles = useMemo(() => {
    if (isEditingSkincareCreator || showSkincareBenchmarks) return benchmarkStyles;
    return benchmarkStyles.filter(
      (b) => b.nicheGroup === 'general' || b.handle === cBenchmarkBlogger
    );
  }, [benchmarkStyles, isEditingSkincareCreator, showSkincareBenchmarks, cBenchmarkBlogger]);

  useEffect(() => {
    let alive = true;
    api
      .adminGetBenchmarkStyles()
      .then((res) => {
        if (alive && Array.isArray(res.styles)) setBenchmarkStyles(res.styles);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [cAutoRelease, setCAutoRelease] = useState(false);
  const [savingCreator, setSavingCreator] = useState(false);
  const [creatorSearch, setCreatorSearch] = useState('');
  const [deletingCreatorId, setDeletingCreatorId] = useState<string | null>(null);
  const [createdCredBanner, setCreatedCredBanner] = useState<{
    name: string;
    account: string;
    password: string;
    bindPin: string;
  } | null>(null);

  const [opUsername, setOpUsername] = useState('');
  const [opDisplayName, setOpDisplayName] = useState('');
  const [opPassword, setOpPassword] = useState('');
  const [opRole, setOpRole] = useState<'operator' | 'super_admin' | 'org_manager'>('operator');
  const [opAllowedOrgIds, setOpAllowedOrgIds] = useState<string[]>([]);
  const [savingOp, setSavingOp] = useState(false);
  const [resetPwdMap, setResetPwdMap] = useState<Record<string, string>>({});
  const [updatingOpId, setUpdatingOpId] = useState<string | null>(null);
  const [deletingOpId, setDeletingOpId] = useState<string | null>(null);

  const isSuperAdmin = currentAdmin?.role === 'super_admin';
  const canAccessIndividual =
    isSuperAdmin ||
    !currentAdmin?.allowedOrgIds?.length ||
    currentAdmin.allowedOrgIds.includes('org-individual');

  const filteredCreators = useMemo(() => {
    const q = creatorSearch.trim().toLowerCase();
    if (!q) return humanCreators;
    return humanCreators.filter(
      (c) =>
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.loginAccount || '').toLowerCase().includes(q) ||
        String(c.bindPin || '').toLowerCase().includes(q) ||
        String(c.xhsHandle || '').toLowerCase().includes(q) ||
        String(c.orgName || '').toLowerCase().includes(q)
    );
  }, [humanCreators, creatorSearch]);

  const orgNameMap = useMemo(() => {
    const m: Record<string, string> = {};
    organizations.forEach((o) => {
      m[o.id] = o.orgName;
    });
    return m;
  }, [organizations]);

  const resetCreatorForm = () => {
    setEditingCreatorId('');
    setCName('');
    setCHandle('');
    setCXhsId('');
    setCContact('');
    setCWecomUserId('');
    setCLoginAccount('');
    setCLoginPassword('');
    setCNiche('');
    setCPersona('');
    setCBenchmarkBlogger('');
    setCDefaultKeywords('');
    setCOrgId(organizations[0]?.id || '');
    setCAutoRelease(false);
  };

  const loadCreatorForEdit = (c: CreatorProfile) => {
    setEditingCreatorId(c.id);
    setCName(c.name || '');
    setCHandle(String(c.xhsHandle || '').replace(/^@/, ''));
    setCXhsId(c.xhsAccountId || '');
    setCContact(c.contactInfo || '');
    setCWecomUserId(c.wecomUserId || '');
    setCLoginAccount(c.loginAccount || '');
    setCLoginPassword('');
    setCNiche(c.niche || c.roleTitle.split('·')[0].trim());
    setCPersona(c.personaNotes || '');
    setCBenchmarkBlogger(c.defaultBenchmarkBlogger || '');
    setCDefaultKeywords((c.defaultKeywords || []).join('，'));
    setCOrgId(c.orgId || '');
    setCAutoRelease(Boolean(c.autoReleaseXhsPost));
  };

  const handleSaveCreator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cName.trim()) return;
    setSavingCreator(true);
    try {
      if (editingCreatorId) {
        const res = await api.adminUpdateCreator(editingCreatorId, {
          name: cName.trim(),
          xhsHandle: cHandle.trim(),
          xhsAccountId: cXhsId.trim(),
          contactInfo: cContact.trim(),
          wecomUserId: cWecomUserId.trim(),
          loginAccount: cLoginAccount.trim() || undefined,
          loginPassword: cLoginPassword.trim() || undefined,
          niche: cNiche.trim(),
          personaNotes: cPersona.trim(),
          defaultBenchmarkBlogger: cBenchmarkBlogger.trim(),
          defaultKeywords: cDefaultKeywords.trim(),
          orgId: cOrgId,
          defaultReviewMode: 'manual',
          autoReleaseXhsPost: cAutoRelease,
        });
        onCreatorsChange(res.creators);
        onMicroTasksChange(res.microTasks);
        onNotify(
          `已更新博主「${res.creator.name}」档案（账号：${res.creator.loginAccount}${res.creator.wecomUserId ? ` · 企微：${res.creator.wecomUserId}` : ''}）`
        );
        resetCreatorForm();
      } else {
        const res = await api.adminCreateCreator({
          name: cName.trim(),
          xhsHandle: cHandle.trim(),
          xhsAccountId: cXhsId.trim(),
          contactInfo: cContact.trim(),
          wecomUserId: cWecomUserId.trim() || undefined,
          loginAccount: cLoginAccount.trim() || undefined,
          loginPassword: cLoginPassword.trim() || '123456',
          niche: cNiche.trim(),
          personaNotes: cPersona.trim(),
          defaultBenchmarkBlogger: cBenchmarkBlogger.trim() || undefined,
          defaultKeywords: cDefaultKeywords.trim() || undefined,
          orgId: cOrgId || undefined,
          defaultReviewMode: 'manual',
          autoReleaseXhsPost: cAutoRelease,
        });
        onCreatorsChange(res.creators);
        onMicroTasksChange(res.microTasks);
        onXhsPostsChange(res.xhsPosts);
        const initPwd = res.initialPassword || cLoginPassword.trim() || '123456';
        setCreatedCredBanner({
          name: res.creator.name,
          account: res.creator.loginAccount || '-',
          password: initPwd,
          bindPin: res.creator.bindPin || '-',
        });
        onNotify(`已建档博主「${res.creator.name}」，初始密码已仅本次展示在上方提示条中`);
        resetCreatorForm();
      }
    } catch (err: any) {
      onNotify(err?.message || '保存博主档案失败');
    } finally {
      setSavingCreator(false);
    }
  };

  const handleCopyBindInvite = (c: CreatorProfile, explicitPwd?: string) => {
    const pwdLine = explicitPwd
      ? `初始密码：${explicitPwd}\n`
      : '密码：请联系运营获取（若忘记可在后台重置）\n';
    const text = `你好 ${c.name}，请用微信打开「ShowMe」小程序登录：\n账号：${c.loginAccount || '-'}\n${pwdLine}（备用 6 位绑定码：${c.bindPin || '-'}）\n首次登录后自动记住微信，后续打开免密进入今日任务。`;
    navigator.clipboard?.writeText(text).catch(() => {});
    onNotify(`已复制「${c.name}」的小程序登录指引`);
  };

  const handleDeleteCreator = async (c: CreatorProfile) => {
    if (
      !window.confirm(
        `确定永久移除博主「${c.name}」吗？该博主关联的微任务、今日笔记与微信绑定也将一并清理。`
      )
    ) {
      return;
    }
    setDeletingCreatorId(c.id);
    try {
      const res = await api.adminDeleteCreator(c.id);
      onCreatorsChange(res.creators);
      onMicroTasksChange(res.microTasks);
      onXhsPostsChange(res.xhsPosts);
      if (editingCreatorId === c.id) resetCreatorForm();
      onNotify(`已移除博主「${c.name}」档案`);
    } catch (err: any) {
      onNotify(err?.message || '移除博主失败');
    } finally {
      setDeletingCreatorId(null);
    }
  };

  const handleUnbindMp = async (c: CreatorProfile) => {
    try {
      const res = await api.adminUnbindCreatorMp(c.id);
      onCreatorsChange(res.creators);
      onNotify(`已解除「${c.name}」的微信绑定，现在可用新微信输入 ${c.bindPin} 重新绑定`);
    } catch (err: any) {
      onNotify(err?.message || '解绑失败');
    }
  };

  const handleCreateOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!opUsername.trim() || !opPassword.trim()) {
      onNotify('请填写运营登录账号和初始密码（至少 6 位）');
      return;
    }
    if (opRole === 'org_manager' && opAllowedOrgIds.length === 0) {
      onNotify('机构主理人账号必须勾选至少 1 个所属机构');
      return;
    }
    setSavingOp(true);
    try {
      const res = await api.adminCreateUser({
        username: opUsername.trim(),
        displayName: opDisplayName.trim() || opUsername.trim(),
        password: opPassword.trim(),
        role: opRole,
        allowedOrgIds: opRole === 'super_admin' ? [] : opAllowedOrgIds,
      });
      onAdminUsersChange?.(res.adminUsers);
      setOpUsername('');
      setOpDisplayName('');
      setOpPassword('');
      const createdRoleLabel =
        opRole === 'super_admin'
          ? '主管理员'
          : opRole === 'org_manager'
            ? '机构主理人'
            : '运营审核员';
      setOpRole('operator');
      setOpAllowedOrgIds([]);
      onNotify(`已新增${createdRoleLabel}账号「${res.adminUser.displayName} (${res.adminUser.username})」`);
    } catch (err: any) {
      onNotify(err?.message || '新增运营账号失败');
    } finally {
      setSavingOp(false);
    }
  };

  const handleDeleteOperator = async (u: AdminUser) => {
    if (!window.confirm(`确定删除运营账号「${u.displayName} (@${u.username})」吗？`)) return;
    setDeletingOpId(u.id);
    try {
      const res = await api.adminDeleteUser(u.id);
      onAdminUsersChange?.(res.adminUsers);
      onNotify(`已删除运营账号「${u.displayName}」`);
    } catch (err: any) {
      onNotify(err?.message || '删除运营账号失败');
    } finally {
      setDeletingOpId(null);
    }
  };

  const handleResetOperatorPassword = async (userId: string, username: string) => {
    const newPwd = String(resetPwdMap[userId] || '').trim();
    if (newPwd.length < 6) {
      onNotify('新密码至少需要 6 位');
      return;
    }
    setUpdatingOpId(userId);
    try {
      const res = await api.adminUpdateUser(userId, { password: newPwd });
      onAdminUsersChange?.(res.adminUsers);
      setResetPwdMap((prev) => ({ ...prev, [userId]: '' }));
      onNotify(`已更新账号「${username}」的登录密码`);
    } catch (err: any) {
      onNotify(err?.message || '修改密码失败');
    } finally {
      setUpdatingOpId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {/* Top 56px title & stats bar (Direction C) */}
      <header className="sticky top-0 z-20 min-h-[56px] px-4 py-2 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-bold text-[#0F172A]">账号管理与权限中心</h1>
          <span className="px-2 py-0.5 rounded-[4px] bg-[#F3F5F8] border border-[#E2E8F0] font-num text-[11.5px] text-[#475569]">
            {humanCreators.length} 位博主 · {adminUsers.length} 个管理账号
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-[#475569]" />
              <span>语音 / 模型 / 企微高级配置</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 p-3 space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        <form onSubmit={handleSaveCreator} className="lg:col-span-5 ts-card p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
            <h2 className="text-[16px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
              <UserPlus className="w-4 h-4 text-[#E11D48]" />
              {editingCreatorId ? '编辑博主档案与登录密码' : '新增博主并分配小程序账号'}
            </h2>
            {editingCreatorId && (
              <button
                type="button"
                onClick={resetCreatorForm}
                className="text-[12px] text-[#475569] hover:text-[#0F172A] cursor-pointer"
              >
                取消编辑
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">博主姓名 / 称呼 *</label>
              <input
                required
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="如：林小满"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">小红书昵称</label>
              <input
                value={cHandle}
                onChange={(e) => setCHandle(e.target.value)}
                placeholder="如：小满的护肤日历"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-[6px] bg-[#FFF1F2] border border-[#E11D48]">
            <div>
              <label className="block text-[12px] font-medium text-[#0F172A] mb-1">
                小程序登录账号
              </label>
              <input
                value={cLoginAccount}
                onChange={(e) => setCLoginAccount(e.target.value)}
                placeholder="如：xiaoman 或手机号（留空自动生成）"
                className="ts-input w-full px-3 py-2 text-[13px] bg-white font-mono"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#0F172A] mb-1">
                {editingCreatorId ? '重置登录密码（选填）' : '初始登录密码'}
              </label>
              <input
                type="password"
                value={cLoginPassword}
                onChange={(e) => setCLoginPassword(e.target.value)}
                placeholder={editingCreatorId ? '留空保持原密码不变' : '留空默认 123456'}
                className="ts-input w-full px-3 py-2 text-[13px] bg-white font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">
                小红书号（用于发帖核销）
              </label>
              <input
                value={cXhsId}
                onChange={(e) => setCXhsId(e.target.value)}
                placeholder="如：26298171083"
                className="ts-input w-full px-3 py-2 text-[13px] font-num"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">微信 / 手机号</label>
              <input
                value={cContact}
                onChange={(e) => setCContact(e.target.value)}
                placeholder="用于联系与结算"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#0F172A] font-medium mb-1">
                企微成员账号 (UserID)
              </label>
              <input
                value={cWecomUserId}
                onChange={(e) => setCWecomUserId(e.target.value)}
                placeholder="如：paul（收打回通知）"
                className="ts-input w-full px-3 py-2 text-[13px] font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">主攻赛道 *</label>
              <input
                required
                value={cNiche}
                onChange={(e) => setCNiche(e.target.value)}
                placeholder="如：油痘肌护肤 / 职场通勤穿搭"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">归属机构</label>
              <select
                value={cOrgId}
                onChange={(e) => setCOrgId(e.target.value)}
                className="ts-input w-full px-3 py-2 text-[13px]"
              >
                {canAccessIndividual && <option value="">独立内测博主</option>}
                {organizations
                  .filter((o) => o.id !== 'org-individual')
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orgName}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[12px] text-[#475569] mb-1">
              人设备注与风格禁忌（自动注入 AI 派单与成稿）
            </label>
            <textarea
              rows={3}
              value={cPersona}
              onChange={(e) => setCPersona(e.target.value)}
              placeholder="如：26岁混油敏感肌，口吻像闺蜜聊天，禁用官方宣传词，偏好自然光近景实拍"
              className="ts-input w-full px-3 py-2 text-[13px]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">
                默认对标风格博主（派单自动联动）
              </label>
              <select
                value={
                  benchmarkStyles.some((b) => b.handle === cBenchmarkBlogger)
                    ? cBenchmarkBlogger
                    : '__custom__'
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v !== '__custom__') setCBenchmarkBlogger(v);
                }}
                className="ts-input w-full px-3 py-2 text-[13px] mb-1.5"
              >
                <option value="__custom__">自动按赛道匹配 / 自定义输入</option>
                {visibleBenchmarkStyles.map((b) => (
                  <option key={b.id} value={b.handle}>
                    {b.handle} · {b.styleLabel}
                  </option>
                ))}
              </select>
              {!isEditingSkincareCreator && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#475569] mb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSkincareBenchmarks}
                    onChange={(e) => setShowSkincareBenchmarks(e.target.checked)}
                  />
                  <span>显示护肤垂类标杆库（16）</span>
                </label>
              )}
              <input
                value={cBenchmarkBlogger}
                onChange={(e) => setCBenchmarkBlogger(e.target.value)}
                placeholder="或手动填 @目标博主"
                className="ts-input w-full px-3 py-1.5 text-[12px]"
              />
            </div>
            <div>
              <label className="block text-[12px] text-[#475569] mb-1">
                默认命中关键词（逗号分隔）
              </label>
              <input
                value={cDefaultKeywords}
                onChange={(e) => setCDefaultKeywords(e.target.value)}
                placeholder="如：精简护肤，换季修护，敏肌避坑"
                className="ts-input w-full px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          <div className="ts-surface p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-[13px]">
              <span className="font-medium text-[#0F172A]">默认审单闸门</span>
              <span className="px-2.5 py-1 rounded text-[12px] bg-[#FFF1F2] text-[#E11D48] font-medium">
                默认全量人工把关
              </span>
            </div>
            <label className="flex items-center gap-2 text-[12px] text-[#475569] cursor-pointer">
              <input
                type="checkbox"
                checked={cAutoRelease}
                onChange={(e) => setCAutoRelease(e.target.checked)}
              />
              <span>成稿免确认直发（不勾选则默认先落入「成稿闸门」待运营确认下发）</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={savingCreator}
            className="ts-btn-accent w-full py-2.5 text-[14px] cursor-pointer"
          >
            {savingCreator ? '保存中...' : editingCreatorId ? '保存档案与密码修改' : '建档并分配博主登录账号'}
          </button>
        </form>

        <div className="lg:col-span-7 ts-card p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
            <h3 className="text-[15px] font-semibold text-[#0F172A]">
              内测博主名册与微信 1v1 身份隔离（{filteredCreators.length} / {humanCreators.length} 人）
            </h3>
            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={creatorSearch}
                onChange={(e) => setCreatorSearch(e.target.value)}
                placeholder="搜索姓名 / 账号 / 绑定码 / 机构"
                className="ts-input w-full pl-8 pr-2.5 py-1 text-[12px]"
              />
            </div>
          </div>

          {createdCredBanner && (
            <div className="rounded-xl bg-[#ECFDF5] border border-[#86EFAC] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#065F46]">
              <div>
                <strong>新博主「{createdCredBanner.name}」一次性凭证（关闭后不再明文展示）：</strong>
                <span className="ml-1.5 font-mono">
                  账号 {createdCredBanner.account} / 初始密码 {createdCredBanner.password} / 绑定码 {createdCredBanner.bindPin}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const txt = `你好 ${createdCredBanner.name}，请用微信打开「ShowMe」小程序登录：\n账号：${createdCredBanner.account}\n初始密码：${createdCredBanner.password}\n（备用 6 位绑定码：${createdCredBanner.bindPin}）`;
                    navigator.clipboard?.writeText(txt).catch(() => {});
                    onNotify('已复制新博主一次性登录凭证');
                  }}
                  className="ts-btn-secondary px-2.5 py-1 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  复制凭证
                </button>
                <button
                  type="button"
                  onClick={() => setCreatedCredBanner(null)}
                  className="p-1 text-[#065F46]/70 hover:text-[#065F46] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="space-y-3 max-h-[680px] overflow-y-auto thin-scroll pr-1">
            {filteredCreators.map((c) => {
              const latestNote = c.opsFeedbackNotes?.[0];
              return (
                <div key={c.id} className="ts-surface p-4 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-semibold text-[#0F172A]">{c.name}</span>
                        <span className="text-[12px] text-[#475569]">{c.xhsHandle}</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-white text-[#334155] border border-[var(--line)] font-num">
                          {c.tokenBalance} 积分
                        </span>
                      </div>
                      <div className="text-[12px] text-[#475569] mt-0.5">
                        赛道：{c.niche || c.roleTitle}
                        {c.xhsAccountId ? ` · 小红书号 ${c.xhsAccountId}` : ''}
                        {c.contactInfo ? ` · 联系 ${c.contactInfo}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                          c.wecomUserId
                            ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'bg-[#F3F5F8] text-[#475569]'
                        }`}
                      >
                        {c.wecomUserId ? `企微通知：${c.wecomUserId}` : '未绑企微'}
                      </span>
                      <span
                        className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                          (c.onboardingStatus || 'active') === 'active'
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : c.onboardingStatus === 'plan_sent'
                              ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'bg-[#FFF1F2] text-[#E11D48]'
                        }`}
                      >
                        {(c.onboardingStatus || 'active') === 'active'
                          ? '已激活开跑'
                          : c.onboardingStatus === 'plan_sent'
                            ? '待博主确认规划'
                            : c.onboardingStatus === 'revision_requested'
                              ? '规划待微调'
                              : '待出规划'}
                      </span>
                      <span
                        className={`text-[11px] px-2.5 py-1 rounded-full font-medium ${
                          c.mpBound
                            ? 'bg-[#ECFDF5] text-[#065F46]'
                            : 'bg-[#FFFBEB] text-[#92400E]'
                        }`}
                      >
                        {c.mpBound ? `已绑微信 (${c.mpOpenIdMasked})` : '待扫码绑定'}
                      </span>
                      {c.defaultBenchmarkBlogger && (
                        <span className="text-[11px] px-2.5 py-1 rounded-full font-medium bg-[#F3F5F8] text-[#334155]">
                          默认对标：{c.defaultBenchmarkBlogger}
                        </span>
                      )}
                    </div>
                  </div>

                  {c.personaNotes && (
                    <div className="text-[12px] text-[#334155] bg-white px-3 py-1.5 rounded border border-[var(--line)]">
                      人设备注：{c.personaNotes}
                    </div>
                  )}

                  {latestNote && (
                    <div className="text-[12px] text-[#92400E] bg-[#FFFBEB] px-3 py-1.5 rounded">
                      最新复盘反哺（{latestNote.dateStr}）：{latestNote.note}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[12px] px-2.5 py-1 rounded bg-[#0F172A] text-white font-mono">
                        账号：{c.loginAccount || '-'} · 密码已加密
                      </span>
                      <span className="text-[11px] px-2 py-1 rounded bg-white border border-[var(--line)] text-[#475569] font-num">
                        备用码：{c.bindPin || '------'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyBindInvite(c)}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        复制登录指引
                      </button>
                      {c.mpBound && (
                        <button
                          type="button"
                          onClick={() => handleUnbindMp(c)}
                          className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Unlink className="w-3 h-3" />
                          解绑微信
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => loadCreatorForEdit(c)}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => onGoToDispatch(c.id)}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer"
                      >
                        去派单
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const existingPost = xhsPosts.find(
                            (p) => p.creatorId === c.id && p.dateStr === todayStr
                          );
                          onGoToXhs(c.id, existingPost);
                        }}
                        className="ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer"
                      >
                        看成稿
                      </button>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          disabled={deletingCreatorId === c.id}
                          onClick={() => handleDeleteCreator(c)}
                          className="ts-btn-secondary px-2.5 py-1 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          {deletingCreatorId === c.id ? '移除中...' : '移除档案'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Operator Accounts Management with Role-Based Access Control UI */}
      <div className="ts-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
          <h3 className="text-[15px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
            <KeyRound className="w-4 h-4 text-[#E11D48]" />
            后台管理账号（{adminUsers.length} 个 · 运营 / 机构主理人）
          </h3>
          <span className="text-[12px] text-[#475569]">
            {isSuperAdmin
              ? '主管理员可新增运营审核员或机构主理人并重置密码；操作自动留痕'
              : '当前为运营审核员权限：仅可修改本人密码，如需增删账号请联系主管理员'}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {isSuperAdmin && (
            <form onSubmit={handleCreateOperator} className="lg:col-span-5 ts-surface p-4 space-y-3">
              <div className="text-[13px] font-semibold text-[#0F172A]">新增后台管理账号</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#475569] mb-1">登录账号 *</label>
                  <input
                    required
                    value={opUsername}
                    onChange={(e) => setOpUsername(e.target.value)}
                    placeholder={opRole === 'org_manager' ? '如：boss_shanye' : '如：ops_li'}
                    className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#475569] mb-1">
                    {opRole === 'org_manager'
                      ? '机构主理人称呼'
                      : opRole === 'super_admin'
                        ? '主管理员称呼'
                        : '审核员称呼'}
                  </label>
                  <input
                    value={opDisplayName}
                    onChange={(e) => setOpDisplayName(e.target.value)}
                    placeholder={
                      opRole === 'org_manager'
                        ? '如：王总（山野肌研所）'
                        : opRole === 'super_admin'
                          ? '如：总控管理员'
                          : '如：李运营'
                    }
                    className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#475569] mb-1">初始密码（至少 6 位） *</label>
                  <input
                    required
                    type="password"
                    value={opPassword}
                    onChange={(e) => setOpPassword(e.target.value)}
                    placeholder="请设置登录密码"
                    className="ts-input w-full px-2.5 py-1.5 text-[13px] bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#475569] mb-1">账号角色</label>
                  <select
                    value={opRole}
                    onChange={(e) => {
                      const nextRole = e.target.value as 'operator' | 'super_admin' | 'org_manager';
                      setOpRole(nextRole);
                      if (nextRole === 'org_manager') {
                        setOpAllowedOrgIds((prev) => {
                          const filtered = prev.filter((id) => id !== 'org-individual');
                          return filtered.length > 0 ? [filtered[0]] : [];
                        });
                      }
                    }}
                    className="ts-input w-full px-2.5 py-2 text-[13px] bg-white"
                  >
                    <option value="operator">运营审核员（受机构范围限制）</option>
                    <option value="org_manager">机构主理人（仅看所属机构看板）</option>
                    <option value="super_admin">主管理员（全局全部权限）</option>
                  </select>
                </div>
              </div>
              {(opRole === 'operator' || opRole === 'org_manager') && organizations.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-[#475569]">
                    {opRole === 'org_manager'
                      ? '绑定所属机构（单选必选，主理人仅能看到并管理该机构的团队与品牌词库）'
                      : '可见机构范围（全不选则可管辖全部博主，勾选后仅看所选机构）'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {organizations
                      .filter((o) => opRole !== 'org_manager' || o.id !== 'org-individual')
                      .map((o) => {
                        const checked = opAllowedOrgIds.includes(o.id);
                        return (
                          <label
                            key={o.id}
                            className={`px-2.5 py-1 rounded border text-[11px] inline-flex items-center gap-1.5 cursor-pointer ${
                              checked
                                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                : 'bg-white text-[#334155] border-[var(--line)]'
                            }`}
                          >
                            <input
                              type={opRole === 'org_manager' ? 'radio' : 'checkbox'}
                              name={opRole === 'org_manager' ? 'org-manager-single-org' : undefined}
                              className="sr-only"
                              checked={checked}
                              onChange={() =>
                                setOpAllowedOrgIds((prev) =>
                                  opRole === 'org_manager'
                                    ? [o.id]
                                    : prev.includes(o.id)
                                      ? prev.filter((id) => id !== o.id)
                                      : [...prev, o.id]
                                )
                              }
                            />
                            {o.id === 'org-individual' ? '独立个人博主池' : o.orgName}
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}
              <button
                type="submit"
                disabled={savingOp}
                className="ts-btn-primary w-full py-2 text-[13px] cursor-pointer"
              >
                {savingOp ? '创建中...' : '创建运营账号'}
              </button>
            </form>
          )}

          <div className={`${isSuperAdmin ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-2.5`}>
            {adminUsers.map((u) => {
              const isSelf = currentAdmin?.id === u.id;
              const canManagePassword = isSuperAdmin || isSelf;
              return (
                <div
                  key={u.id}
                  className="ts-surface p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold text-[#0F172A]">
                        {u.displayName}
                      </span>
                      <span className="text-[12px] font-mono text-[#475569]">@{u.username}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-white border border-[var(--line)] text-[#4B5563]">
                        {u.role === 'super_admin'
                          ? '主管理员'
                          : u.role === 'org_manager'
                            ? '机构主理人'
                            : '运营审核员'}
                      </span>
                      {isSelf && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46]">
                          当前登录
                        </span>
                      )}
                      {(u.role === 'operator' || u.role === 'org_manager') &&
                        Array.isArray(u.allowedOrgIds) &&
                        u.allowedOrgIds.length > 0 && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8]">
                          {u.role === 'org_manager' ? '所属机构：' : '限定机构：'}
                          {u.allowedOrgIds.map((id) => (id === 'org-individual' ? '个人池' : orgNameMap[id] || id)).join(' / ')}
                        </span>
                      )}
                    </div>
                    {u.createdAt && (
                      <div className="text-[11px] text-[#64748B] mt-0.5 font-num">
                        创建于 {u.createdAt}
                      </div>
                    )}
                  </div>

                  {canManagePassword && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        value={resetPwdMap[u.id] || ''}
                        onChange={(e) =>
                          setResetPwdMap((prev) => ({ ...prev, [u.id]: e.target.value }))
                        }
                        placeholder="输入新密码（≥6位）"
                        className="ts-input w-40 px-2.5 py-1.5 text-[12px] bg-white"
                      />
                      <button
                        type="button"
                        disabled={updatingOpId === u.id}
                        onClick={() => handleResetOperatorPassword(u.id, u.username)}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
                      >
                        {updatingOpId === u.id
                          ? '更新中...'
                          : isSuperAdmin && !isSelf
                            ? '重置密码'
                            : '改密码'}
                      </button>
                      {isSuperAdmin && !isSelf && (
                        <button
                          type="button"
                          disabled={deletingOpId === u.id}
                          onClick={() => handleDeleteOperator(u)}
                          className="ts-btn-secondary px-2.5 py-1.5 text-[12px] text-[#BE123C] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {deletingOpId === u.id ? '删除中...' : '删除'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      </main>
    </div>
  );
};
