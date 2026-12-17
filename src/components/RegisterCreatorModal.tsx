import React, { useState } from 'react';
import { X } from 'lucide-react';

interface Props {
  initialInviteCode?: string;
  onClose: () => void;
  onRegister: (payload: {
    name: string;
    agentName?: string;
    niche: string;
    xhsHandle: string;
    followers: number;
    inviteCode?: string;
  }) => Promise<void>;
}

export const RegisterCreatorModal: React.FC<Props> = ({
  initialInviteCode,
  onClose,
  onRegister,
}) => {
  const [name, setName] = useState('');
  const [agentName, setAgentName] = useState('');
  const [niche, setNiche] = useState('油痘肌护肤 / 成分避坑');
  const [handle, setHandle] = useState('');
  const [followers, setFollowers] = useState('120');
  const [inviteCode, setInviteCode] = useState(initialInviteCode || '');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onRegister({
        name: name.trim(),
        agentName: agentName.trim() || `${name.trim()}的个人智能助理`,
        niche: niche.trim(),
        xhsHandle: handle.trim() || `@${name.trim()}的护肤日记`,
        followers: Number(followers) || 0,
        inviteCode: inviteCode.trim() || undefined,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#111315]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[var(--line)] shadow-2xl">
        <div className="flex items-start justify-between pb-4 border-b border-[var(--line)]">
          <div>
            <h3 className="text-[18px] font-semibold text-[#111315]">
              领养你的个人智能助理
            </h3>
            <p className="text-[13px] text-[#616773] mt-0.5">
              1 分钟建档，马上拥有你的专属内容搭子
            </p>
          </div>
          <button
            aria-label="关闭注册弹窗"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F5F6F8] text-[#616773] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 mt-5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-medium text-[#111315] mb-1">你的昵称</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：阿梨"
                className="ts-input w-full px-3 py-2 text-[14px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[#111315] mb-1">
                给助理起个名字
              </label>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="例如：阿梨的写作搭子"
                className="ts-input w-full px-3 py-2 text-[14px]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[#111315] mb-1">
              你想分享什么方向
            </label>
            <input
              type="text"
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              className="ts-input w-full px-3 py-2 text-[14px]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-medium text-[#111315] mb-1">小红书昵称</label>
              <input
                type="text"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="@阿梨聊成分"
                className="ts-input w-full px-3 py-2 text-[14px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[#111315] mb-1">当前粉丝数</label>
              <input
                type="number"
                value={followers}
                onChange={(e) => setFollowers(e.target.value)}
                className="ts-input font-num w-full px-3 py-2 text-[14px]"
              />
            </div>
          </div>

          <div className="ts-surface p-3.5">
            <label className="block text-[13px] font-medium text-[#111315] mb-1.5">
              邀请码 / 团队口令（选填）
            </label>
            <input
              type="text"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="有好友或团队邀请码可填入，没有可留空"
              className="ts-input font-num w-full px-3 py-2 text-[13px] font-semibold"
            />
          </div>

          <div className="pt-2 flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="ts-btn-secondary flex-1 py-2.5 text-[14px] cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="ts-btn-accent flex-1 py-2.5 text-[14px] cursor-pointer"
            >
              {submitting ? '正在准备...' : '确认领养'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
