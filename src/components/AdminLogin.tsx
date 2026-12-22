import React, { useRef, useState } from 'react';
import { Eye, EyeOff, Keyboard, LayoutDashboard, Network, ShieldCheck, Smartphone, Users } from 'lucide-react';
import { api, setAdminToken, WebPortalKind } from '../api';
import { AdminUser } from '../types';

interface Props {
  portal?: WebPortalKind;
  onSuccess: (adminUser: AdminUser) => void;
}

export const AdminLogin: React.FC<Props> = ({ portal = 'ops', onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const usernameInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const isWarmOrg = portal === 'org';
  const isSuperPortal = portal === 'admin';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('请输入登录账号与密码');
      if (!username.trim()) {
        usernameInputRef.current?.focus();
      } else {
        passwordInputRef.current?.focus();
      }
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const res = await api.adminLogin({
        username: username.trim(),
        password,
      });
      setAdminToken(res.token, portal);
      onSuccess(res.adminUser);
    } catch (err: any) {
      setError(err?.message || '登录失败，请检查账号和密码');
      setPassword('');
      window.setTimeout(() => {
        passwordInputRef.current?.focus();
      }, 20);
    } finally {
      setSubmitting(false);
    }
  };

  const title = isWarmOrg
    ? 'ShowMe 机构主理人看板'
    : isSuperPortal
      ? 'ShowMe 平台管理后台'
      : 'ShowMe 机构运营工作台';

  const subtitle = isWarmOrg
    ? '查看团队矩阵进度、准入审批与成员成稿成果'
    : isSuperPortal
      ? '全局合作机构配置、模型与通道管理、跨机构总览'
      : '选题策划 · 任务派发 · 人工审稿 · 今日笔记下发';

  const submitLabel = isWarmOrg
    ? '进入机构主理人看板'
    : isSuperPortal
      ? '进入平台管理后台'
      : '进入机构运营工作台';

  return (
    <div
      data-theme={isWarmOrg ? 'warm' : undefined}
      className={`min-h-screen w-full flex items-center justify-center p-4 sm:p-8 ${
        isWarmOrg ? 'bg-[#FCF8F2]' : 'bg-[#F3F5F8]'
      }`}
    >
      <div
        data-enter
        className={`w-full max-w-[920px] rounded-[12px] overflow-hidden grid grid-cols-1 md:grid-cols-12 shadow-sm border ${
          isWarmOrg ? 'border-[#EFE5DC] bg-[#FFFDF9]' : 'border-[#E2E8F0] bg-white'
        }`}
      >
        <section
          className={`md:col-span-6 p-7 sm:p-8 flex flex-col justify-between gap-8 ${
            isWarmOrg
              ? 'bg-[#F6EDE4] text-[#2B211B]'
              : 'bg-[#0F172A] text-white'
          }`}
        >
          <div className="flex flex-col gap-6">
            <div className="flex items-center gap-3">
              <span
                className={`w-9 h-9 rounded-[6px] text-white flex items-center justify-center text-[15px] font-bold shrink-0 ${
                  isWarmOrg ? 'bg-[#9A5B3E]' : 'bg-[#E11D48]'
                }`}
              >
                S
              </span>
              <span
                className={`font-num text-[11px] font-semibold px-2.5 py-1 rounded-[4px] border ${
                  isWarmOrg
                    ? 'bg-white/70 text-[#6F4E37] border-[#E3D3C3]'
                    : 'bg-[#1E293B] text-[#E2E8F0] border-white/10'
                }`}
              >
                在线同步 · v5.0
              </span>
            </div>

            <div className="flex flex-col gap-2.5">
              <h1
                className={`text-[24px] lg:text-[26px] font-bold leading-snug tracking-tight ${
                  isWarmOrg ? 'text-[#2B211B]' : 'text-white'
                }`}
              >
                {title}
              </h1>
              <p
                className={`text-[13px] leading-relaxed ${
                  isWarmOrg ? 'text-[#6F5A4D]' : 'text-[#CBD5E1]'
                }`}
              >
                {subtitle}
              </p>
            </div>
          </div>

          <div
            className={`flex flex-col gap-3 border-t pt-6 ${
              isWarmOrg ? 'border-[#E3D3C3]' : 'border-white/10'
            }`}
          >
            {isWarmOrg ? (
              <>
                <div className="flex items-center gap-2.5">
                  <LayoutDashboard className="w-[17px] h-[17px] text-[#9A5B3E] shrink-0" />
                  <span className="text-[12.5px]">一眼掌握成员席位、待准入申请与发布进度</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Users className="w-[17px] h-[17px] text-[#9A5B3E] shrink-0" />
                  <span className="text-[12.5px]">白名单邀请员工扫码入驻，品牌红线统一把控</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Smartphone className="w-[17px] h-[17px] text-[#9A5B3E] shrink-0" />
                  <span className="text-[12.5px]">随时预览成员 1:1 待发成稿，成果透明可追踪</span>
                </div>
              </>
            ) : isSuperPortal ? (
              <>
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
                  <span className="text-[12.5px] text-[#E2E8F0]">多机构隔离管理、席位套餐与账号权限分配</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Network className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
                  <span className="text-[12.5px] text-[#E2E8F0]">统一维护 AI 大模型、语音转写与企微好友通道</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Smartphone className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
                  <span className="text-[12.5px] text-[#E2E8F0]">跨机构素材审核、成稿抽检与运营跟进</span>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2.5">
                  <Smartphone className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
                  <span className="text-[12.5px] text-[#E2E8F0]">左审素材右看 1:1 真机效果，所见即所得</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Keyboard className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
                  <span className="text-[12.5px] text-[#E2E8F0]">Q / J / K / R / Enter 快捷键极速审单</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Network className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
                  <span className="text-[12.5px] text-[#E2E8F0]">MCN 主理人与运营直达工作台，无需绕道看板</span>
                </div>
              </>
            )}
          </div>
        </section>

        <section
          className={`md:col-span-6 p-7 sm:p-8 flex flex-col justify-between gap-6 ${
            isWarmOrg ? 'bg-[#FFFDF9]' : 'bg-white'
          }`}
        >
          <div className="flex flex-col gap-1.5">
            <h2
              className={`text-[20px] font-bold tracking-tight ${
                isWarmOrg ? 'text-[#2B211B]' : 'text-[#0F172A]'
              }`}
            >
              {isWarmOrg ? '主理人登录' : isSuperPortal ? '平台超管登录' : '运营工作台登录'}
            </h2>
            <p className={`text-[12.5px] ${isWarmOrg ? 'text-[#7C675A]' : 'text-[#475569]'}`}>
              {isWarmOrg
                ? '使用机构主理人账号登录，查看团队看板与成员进度。'
                : isSuperPortal
                  ? '仅限平台超级管理员登录使用。'
                  : '平台运营与 MCN 操盘团队直达入口，刷新保持留在工作台。'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="ops-account"
                className={`text-[12px] font-semibold ${
                  isWarmOrg ? 'text-[#2B211B]' : 'text-[#0F172A]'
                }`}
              >
                登录账号
              </label>
              <input
                id="ops-account"
                ref={usernameInputRef}
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入登录账号"
                className={`ts-input w-full px-3 py-2.5 font-num text-[13.5px] ${
                  isWarmOrg ? 'bg-[#F8F1EA] text-[#2B211B]' : 'bg-[#F3F5F8] text-[#0F172A]'
                }`}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="ops-password"
                className={`text-[12px] font-semibold ${
                  isWarmOrg ? 'text-[#2B211B]' : 'text-[#0F172A]'
                }`}
              >
                登录密码
              </label>
              <div className="relative flex items-center">
                <input
                  id="ops-password"
                  ref={passwordInputRef}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  className={`ts-input w-full px-3 py-2.5 pr-10 font-num text-[13.5px] ${
                    isWarmOrg ? 'bg-[#F8F1EA] text-[#2B211B]' : 'bg-[#F3F5F8] text-[#0F172A]'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className="absolute right-2.5 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="text-[12px] text-[#BE123C] bg-[#FFF1F2] border border-[#FECDD3] rounded-[6px] px-3 py-2"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className={`w-full py-2.5 px-4 text-[13.5px] font-semibold text-center whitespace-nowrap cursor-pointer disabled:opacity-60 mt-1 rounded-[6px] text-white transition-colors ${
                isWarmOrg
                  ? 'bg-[#9A5B3E] hover:bg-[#824B31]'
                  : 'ts-btn-accent'
              }`}
            >
              {submitting ? '正在验证登录...' : submitLabel}
            </button>
          </form>

          <div
            className={`pt-4 border-t flex flex-wrap items-center justify-between gap-2 text-[12px] ${
              isWarmOrg ? 'border-[#EFE5DC] text-[#7C675A]' : 'border-[#E2E8F0] text-[#64748B]'
            }`}
          >
            <span>切换入口：</span>
            <div className="flex items-center gap-3">
              {portal !== 'ops' && (
                <a href="/ops" className="font-medium hover:underline text-[#BE123C]">
                  机构运营工作台
                </a>
              )}
              {portal !== 'org' && (
                <a href="/org" className="font-medium hover:underline text-[#9A5B3E]">
                  机构主理人看板
                </a>
              )}
              {portal !== 'admin' && (
                <a href="/admin" className="font-medium hover:underline text-[#475569]">
                  平台超管后台
                </a>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
