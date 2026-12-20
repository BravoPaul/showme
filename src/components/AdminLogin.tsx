import React, { useRef, useState } from 'react';
import { Eye, EyeOff, Keyboard, Network, Smartphone } from 'lucide-react';
import { api, setAdminToken } from '../api';
import { AdminUser } from '../types';

interface Props {
  onSuccess: (adminUser: AdminUser) => void;
}

export const AdminLogin: React.FC<Props> = ({ onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError('请输入运营账号与登录密码');
      if (!password) passwordInputRef.current?.focus();
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const res = await api.adminLogin({
        username: username.trim(),
        password,
      });
      setAdminToken(res.token);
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

  return (
    <div className="min-h-screen w-full bg-[#F3F5F8] flex items-center justify-center p-4 sm:p-8">
      <div
        data-enter
        className="w-full max-w-[920px] rounded-[10px] border border-[#E2E8F0] bg-white shadow-sm overflow-hidden grid grid-cols-1 md:grid-cols-12"
      >
        {/* 左侧深石板黑品牌与实时运营能力概览区（方案 C） */}
        <section className="md:col-span-6 bg-[#0F172A] text-white p-7 sm:p-8 flex flex-col justify-between gap-8">
          <div className="flex flex-col gap-6">
            <div className="flex items-center gap-3">
              <span className="w-9 h-9 rounded-[6px] bg-[#E11D48] text-white flex items-center justify-center text-[15px] font-bold shrink-0">
                S
              </span>
              <span className="font-num text-[11px] font-semibold bg-[#1E293B] text-[#E2E8F0] px-2.5 py-1 rounded-[4px] border border-white/10">
                在线同步 · v3.0
              </span>
            </div>

            <div className="flex flex-col gap-2.5">
              <h1 className="text-[24px] lg:text-[26px] font-bold text-white leading-snug tracking-tight">
                ShowMe 任务派发
                <br />
                与审核工作台
              </h1>
              <p className="text-[13px] text-[#CBD5E1] leading-relaxed">
                全人工把关审单 · 1:1 实时预览 · 矩阵闭环运营
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t border-white/10 pt-6">
            <div className="flex items-center gap-2.5">
              <Smartphone className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
              <span className="text-[12.5px] text-[#E2E8F0]">
                58:42 左审右真机 1:1 预览，所见即所得
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <Keyboard className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
              <span className="text-[12.5px] text-[#E2E8F0]">
                Q / J / K / R / Enter 全键盘盲操极速切单
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <Network className="w-[17px] h-[17px] text-[#E11D48] shrink-0" />
              <span className="text-[12.5px] text-[#E2E8F0]">
                矩阵博主每日素材、成稿与发帖闭环追踪
              </span>
            </div>
          </div>
        </section>

        {/* 右侧纯净白登录表单卡 */}
        <section className="md:col-span-6 p-7 sm:p-8 bg-white flex flex-col justify-between gap-6">
          <div className="flex flex-col gap-1.5">
            <h2 className="text-[20px] font-bold text-[#0F172A] tracking-tight">工作台登录</h2>
            <p className="text-[12.5px] text-[#475569]">
              运营审核员与机构主理人统一入口，登录后自动跳转。
            </p>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ops-account" className="text-[12px] font-semibold text-[#0F172A]">
                运营 / 主理人登录账号
              </label>
              <input
                id="ops-account"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入登录账号"
                className="ts-input w-full bg-[#F3F5F8] px-3 py-2.5 font-num text-[13.5px] text-[#0F172A]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="ops-password" className="text-[12px] font-semibold text-[#0F172A]">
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
                  className="ts-input w-full bg-[#F3F5F8] px-3 py-2.5 pr-10 font-num text-[13.5px] text-[#0F172A]"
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
              className="ts-btn-accent w-full py-2.5 px-4 text-[13.5px] font-semibold text-center whitespace-nowrap cursor-pointer disabled:opacity-60 mt-1"
            >
              {submitting ? '正在验证登录...' : '进入任务派发与审核工作台'}
            </button>
          </form>

          <div className="pt-4 border-t border-[#E2E8F0]">
            <p className="text-[12px] text-[#64748B]">
              如需开通或重置运营审核员 / 机构主理人账号，请联系团队主管理员
            </p>
          </div>
        </section>
      </div>
    </div>
  );
};
