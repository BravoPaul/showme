import React, { useRef, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, User } from 'lucide-react';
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
      window.setTimeout(() => {
        passwordInputRef.current?.focus();
        passwordInputRef.current?.select();
      }, 20);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F6F8] flex items-center justify-center p-4">
      <div className="w-full max-w-[400px] bg-white rounded-2xl border border-[var(--line)] shadow-sm p-8 space-y-6">
        <div className="space-y-2 text-center">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-[#FFF1F0] text-[#E62E2D] mx-auto">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="text-[20px] font-bold text-[#111315] tracking-tight">
            ShowMe 任务派发与审核工作台
          </h1>
          <p className="text-[13px] text-[#616773]">
            请使用运营账号登录，进入全人工把关审单、成稿确认与博主账号管理
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-[#3A3F47] mb-1.5">
              运营登录账号
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入运营登录账号"
                className="ts-input w-full pl-9 pr-3 py-2.5 text-[14px]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[#3A3F47] mb-1.5">
              登录密码
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={passwordInputRef}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                className="ts-input w-full pl-9 pr-10 py-2.5 text-[14px]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#9CA3AF] hover:text-[#3A3F47] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="text-[12px] text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="ts-btn-accent w-full py-2.5 text-[14px] font-medium cursor-pointer"
          >
            {submitting ? '正在验证登录...' : '进入任务派发与审核工作台'}
          </button>
        </form>

        <div className="text-[12px] text-[#9CA3AF] text-center pt-2 border-t border-[var(--line)]">
          如需开通或重置运营审核员账号，请联系团队主管理员
        </div>
      </div>
    </div>
  );
};
