import React, { useState } from 'react';
import { MessageSquare, ArrowRight, Send, X, Building2 } from 'lucide-react';
import { CreatorProfile, Organization, TokenRules } from '../types';
import { api } from '../api';

interface Props {
  organizations: Organization[];
  creators: CreatorProfile[];
  tokenRules: TokenRules;
  onStartRegister: (prefillInviteCode?: string) => void;
}

interface ChatMessage {
  role: 'agent' | 'user';
  text: string;
  inviteCode?: string;
}

export const GuestPlaza: React.FC<Props> = ({
  organizations,
  creators,
  onStartRegister,
}) => {
  const [filter, setFilter] = useState<'all' | 'creator' | 'org' | 'ai'>('all');
  const [activeTarget, setActiveTarget] = useState<
    | { type: 'creator'; item: CreatorProfile }
    | { type: 'org'; item: Organization }
    | null
  >(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [customInput, setCustomInput] = useState('');
  const [loadingChat, setLoadingChat] = useState(false);

  const openChat = async (
    target: { type: 'creator'; item: CreatorProfile } | { type: 'org'; item: Organization }
  ) => {
    setActiveTarget(target);
    const welcome =
      target.type === 'creator'
        ? `你好，我是「${target.item.agentName}」。点下面问题，看看我平时怎么帮主人打理账号。`
        : `你好，我是「${target.item.orgName}」的品牌助理。点下面问题，了解我们团队怎么用 ShowMe。`;
    setMessages([{ role: 'agent', text: welcome }]);
  };

  const askAgent = async (intent?: string, label?: string) => {
    if (!activeTarget || loadingChat) return;
    const questionText = label || customInput.trim();
    if (!questionText) return;

    setMessages((prev) => [...prev, { role: 'user', text: questionText }]);
    setCustomInput('');
    setLoadingChat(true);
    try {
      const res = await api.guestAgentChat({
        targetType: activeTarget.type,
        targetId: activeTarget.item.id,
        intent,
        customQuestion: intent ? undefined : questionText,
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'agent',
          text: res.reply,
          inviteCode:
            intent === 'invite' || /邀请码|注册/.test(questionText) ? res.inviteCode : undefined,
        },
      ]);
    } finally {
      setLoadingChat(false);
    }
  };

  const showOrgs = filter === 'all' || filter === 'org';
  const filteredCreators = creators.filter((c) => {
    if (filter === 'all') return true;
    if (filter === 'ai') return c.accountType === 'platform_ai';
    if (filter === 'creator') return c.accountType !== 'platform_ai';
    return false;
  });

  return (
    <div className="space-y-16">
      {/* Screen 1: Clean Value-First Hero (Zero internal token/pricing leakage) */}
      <section data-enter className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center pt-4 pb-6">
        <div className="lg:col-span-6 space-y-6">
          <div className="text-[13px] font-medium text-[#616773]">
            个人智能助理
          </div>

          <h1 className="ts-h1">
            替你持续发声，
            <span className="ts-muted">把影响力变成收入。</span>
          </h1>

          <p className="text-[16px] leading-relaxed text-[#3A3F47] max-w-[500px]">
            把你的日常和专业交给个人智能助理，自动完成内容整理、多平台发布与互动，每天只需 3 分钟，帮你持续涨粉并承接商业合作。
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              onClick={() => onStartRegister()}
              className="ts-btn-accent px-5 py-3 text-[14px] inline-flex items-center gap-2 cursor-pointer"
            >
              免费领养我的助理 <ArrowRight className="w-4 h-4" />
            </button>
            <a
              href="#directory"
              className="ts-btn-secondary px-5 py-3 text-[14px] inline-flex items-center cursor-pointer"
            >
              看看大家怎么做
            </a>
          </div>
        </div>

        {/* Clean Workflow Diagram */}
        <div className="lg:col-span-6">
          <div className="ts-surface p-6 sm:p-7">
            <div className="flex items-center justify-between text-[13px] text-[#616773] mb-5">
              <span className="font-medium text-[#111315]">个人智能助理工作流程</span>
              <span className="font-num">轻松日更</span>
            </div>

            <svg
              viewBox="0 0 560 220"
              className="w-full h-auto"
              role="img"
              aria-label="个人智能助理工作流程：你来灵感投喂，个人智能助理帮你发小红书、回评论、接合作"
            >
              <path d="M 136 110 L 210 110" stroke="rgba(17,19,21,0.14)" strokeWidth="2" fill="none" />
              <path d="M 346 110 C 382 110, 382 42, 412 42" stroke="rgba(17,19,21,0.14)" strokeWidth="2" fill="none" />
              <path d="M 346 110 L 412 110" stroke="rgba(17,19,21,0.14)" strokeWidth="2" fill="none" />
              <path d="M 346 110 C 382 110, 382 178, 412 178" stroke="rgba(17,19,21,0.14)" strokeWidth="2" fill="none" />

              <path d="M 136 110 L 210 110" stroke="#E62E2D" strokeWidth="2" fill="none" className="ts-pulse-line" />
              <path d="M 346 110 C 382 110, 382 42, 412 42" stroke="#111315" strokeWidth="2" fill="none" className="ts-pulse-line" />
              <path d="M 346 110 L 412 110" stroke="#E62E2D" strokeWidth="2" fill="none" className="ts-pulse-line" />
              <path d="M 346 110 C 382 110, 382 178, 412 178" stroke="#157F4B" strokeWidth="2" fill="none" className="ts-pulse-line" />

              <rect x="8" y="76" width="128" height="68" rx="10" fill="#FFFFFF" stroke="rgba(17,19,21,0.15)" />
              <text x="22" y="104" fill="#111315" fontSize="13" fontWeight="600">你来灵感投喂</text>
              <text x="22" y="124" fill="#616773" fontSize="11">随手拍 / 说1句实话</text>

              <rect x="210" y="68" width="136" height="84" rx="10" fill="#111315" />
              <circle cx="228" cy="90" r="4" fill="#E62E2D" />
              <text x="238" y="94" fill="#FFFFFF" fontSize="13" fontWeight="600">个人智能助理</text>
              <text x="224" y="116" fill="rgba(255,255,255,0.72)" fontSize="11">套用起号心法</text>
              <text x="224" y="134" fill="rgba(255,255,255,0.72)" fontSize="11">开启活人滤镜</text>

              <rect x="412" y="16" width="140" height="52" rx="8" fill="#FFFFFF" stroke="rgba(17,19,21,0.14)" />
              <text x="426" y="38" fill="#111315" fontSize="12" fontWeight="600">多平台按点发布</text>
              <text x="426" y="55" fill="#616773" fontSize="11">本机直发 / 审后代发</text>

              <rect x="412" y="84" width="140" height="52" rx="8" fill="#FFFFFF" stroke="rgba(17,19,21,0.14)" />
              <text x="426" y="106" fill="#111315" fontSize="12" fontWeight="600">评论区帮答疑</text>
              <text x="426" y="123" fill="#616773" fontSize="11">短句回复接住询价</text>

              <rect x="412" y="152" width="140" height="52" rx="8" fill="#FFFFFF" stroke="rgba(17,19,21,0.14)" />
              <text x="426" y="174" fill="#157F4B" fontSize="12" fontWeight="600">持续接合作</text>
              <text x="426" y="191" fill="#616773" fontSize="11">把好内容变成收益</text>
            </svg>
          </div>
        </div>
      </section>

      {/* Screen 2: Assistant Directory */}
      <section id="directory" className="pt-10 border-t border-[var(--line)] space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <h2 className="ts-h2">
            看看大家用助理做出了什么成绩。
            <span className="ts-muted">点开直接和 TA 的助理聊。</span>
          </h2>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'all', label: '全部助理' },
              { id: 'creator', label: '博主助理' },
              { id: 'org', label: '品牌机构' },
              { id: 'ai', label: '官方示范号' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilter(tab.id as typeof filter)}
                className={`px-3.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                  filter === tab.id
                    ? 'bg-[#111315] text-white'
                    : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {showOrgs &&
            organizations.map((org) => {
              const memberCount = creators.filter((c) => c.orgId === org.id).length;
              return (
                <article
                  key={org.id}
                  className="ts-card ts-card-interactive p-6 flex flex-col justify-between gap-6"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-[#111315] text-white flex items-center justify-center shrink-0">
                          <Building2 className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-[15px] font-semibold text-[#111315]">{org.orgName}</h3>
                          <p className="text-[13px] text-[#616773]">{org.industry}</p>
                        </div>
                      </div>
                      <span className="text-[12px] font-medium px-2.5 py-0.5 rounded-md bg-[#F5F6F8] text-[#3A3F47]">
                        品牌机构
                      </span>
                    </div>

                    <p className="text-[14px] text-[#3A3F47] leading-relaxed">
                      团队 <span className="font-num font-semibold text-[#111315]">{memberCount}</span> 位成员正在使用，本月参考带动转化约{' '}
                      <span className="font-num font-semibold text-[#157F4B]">
                        ¥{org.contract.monthlyGmvEstimate.toLocaleString()}
                      </span>
                      。
                    </p>
                  </div>

                  <button
                    onClick={() => openChat({ type: 'org', item: org })}
                    className="ts-btn-secondary w-full py-2.5 text-[13px] inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <MessageSquare className="w-4 h-4" /> 和品牌助理聊聊
                  </button>
                </article>
              );
            })}

          {filteredCreators.map((creator) => {
            const isDemo = creator.accountType === 'platform_ai';
            return (
              <article
                key={creator.id}
                className="ts-card ts-card-interactive p-6 flex flex-col justify-between gap-6"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-10 h-10 rounded-lg font-semibold text-sm flex items-center justify-center shrink-0 ${
                          isDemo
                            ? 'bg-[#111315] text-white'
                            : 'bg-[#F5F6F8] text-[#111315] border border-[var(--line)]'
                        }`}
                      >
                        {creator.avatarText}
                      </div>
                      <div>
                        <h3 className="text-[15px] font-semibold text-[#111315]">{creator.agentName}</h3>
                        <p className="text-[13px] text-[#616773]">
                          {creator.xhsHandle} · <span className="font-num">{creator.xhsFollowers.toLocaleString()}</span> 粉
                        </p>
                      </div>
                    </div>
                    <span className="text-[12px] font-medium px-2.5 py-0.5 rounded-md bg-[#F5F6F8] text-[#3A3F47] shrink-0">
                      {isDemo ? '官方示范号' : creator.accountType === 'org_member' ? '品牌员工' : '个人博主'}
                    </span>
                  </div>

                  <p className="text-[14px] text-[#3A3F47] leading-relaxed line-clamp-2">
                    {creator.publicPitch.ownerBio}
                  </p>

                  <div className="pt-4 border-t border-[var(--line)] grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-[12px] text-[#616773]">参考月变现</div>
                      <div className="font-num text-[16px] font-semibold text-[#157F4B] mt-0.5">
                        ¥{creator.revenueBreakdown.totalMonthly.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[12px] text-[#616773]">平时耗时</div>
                      <div className="text-[14px] font-medium text-[#111315] mt-0.5 truncate">
                        {creator.publicPitch.dailyMinutes}
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => openChat({ type: 'creator', item: creator })}
                  className="ts-btn-primary w-full py-2.5 text-[13px] inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" /> 和 TA 聊聊
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* Guided Chat Modal */}
      {activeTarget && (
        <div className="fixed inset-0 z-50 bg-[#111315]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full border border-[var(--line)] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-[var(--line)] flex items-center justify-between bg-white">
              <div>
                <div className="text-[15px] font-semibold text-[#111315]">
                  {activeTarget.type === 'org'
                    ? activeTarget.item.orgName
                    : activeTarget.item.agentName}
                </div>
                <div className="text-[13px] text-[#616773]">点下方问题快速了解</div>
              </div>
              <button
                aria-label="关闭对话"
                onClick={() => setActiveTarget(null)}
                className="p-2 rounded-lg hover:bg-[#F5F6F8] text-[#616773] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#F5F6F8] min-h-[240px]">
              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-lg px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-line ${
                      m.role === 'user'
                        ? 'bg-[#111315] text-white'
                        : 'bg-white border border-[var(--line)] text-[#111315]'
                    }`}
                  >
                    {m.text}
                  </div>

                  {m.inviteCode && (
                    <div className="mt-2.5 max-w-[85%] rounded-lg bg-white border border-[#E62E2D] p-3.5 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[12px] font-medium text-[#E62E2D]">专属邀请码</div>
                        <div className="font-num text-[16px] font-bold text-[#111315] mt-0.5">
                          {m.inviteCode}
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          setActiveTarget(null);
                          onStartRegister(m.inviteCode);
                        }}
                        className="ts-btn-accent px-4 py-2 text-[13px] cursor-pointer shrink-0"
                      >
                        带码注册
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {loadingChat && <div className="text-[13px] text-[#616773]">正在回复...</div>}
            </div>

            <div className="p-4 bg-white border-t border-[var(--line)] space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { intent: 'income', label: '参考收益怎么样？' },
                  { intent: 'capabilities', label: '平时帮主人做什么？' },
                  { intent: 'effort', label: '每天要花几分钟？' },
                  { intent: 'bio', label: '介绍一下主人' },
                  { intent: 'invite', label: '给我邀请码注册' },
                ].map((q) => (
                  <button
                    key={q.intent}
                    onClick={() => askAgent(q.intent, q.label)}
                    className="px-3 py-1.5 rounded-md bg-[#F5F6F8] hover:bg-[#ECEEF2] text-[13px] font-medium text-[#111315] transition-colors cursor-pointer"
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  askAgent();
                }}
                className="flex gap-2"
              >
                <input
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder="也可以直接提问..."
                  className="ts-input flex-1 px-3.5 py-2 text-[14px]"
                />
                <button
                  type="submit"
                  aria-label="发送"
                  className="ts-btn-primary px-4 py-2 text-[13px] inline-flex items-center cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
