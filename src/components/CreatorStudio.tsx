import React, { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Send,
  QrCode,
  ShieldCheck,
  Wand2,
  Copy,
  Check,
  Smartphone,
  Upload,
  Lock,
  RefreshCw,
  BarChart3,
  AlertTriangle,
  X,
  Pencil,
} from 'lucide-react';
import {
  ContentTask,
  CreatorProfile,
  MethodologyState,
  Organization,
  PublishStrategy,
  RedTeamResult,
  TokenRules,
} from '../types';
import { XhsPhonePreview } from './XhsPhonePreview';
import { InfoTip } from './InfoTip';
import { api } from '../api';

interface Props {
  creator: CreatorProfile;
  tasks: ContentTask[];
  tokenRules: TokenRules;
  methodologyVersion: string;
  onTaskUpdated: (
    task: ContentTask,
    updatedCreator?: CreatorProfile,
    orgs?: Organization[]
  ) => void;
  onTasksPrepended: (
    newTasks: ContentTask[],
    updatedCreator?: CreatorProfile,
    orgs?: Organization[]
  ) => void;
  onCreatorUpdated: (creator: CreatorProfile, orgs?: Organization[]) => void;
  onMethodologyUpdated: (m: MethodologyState) => void;
  onNotify: (msg: string) => void;
}

export const CreatorStudio: React.FC<Props> = ({
  creator,
  tasks,
  tokenRules,
  methodologyVersion,
  onTaskUpdated,
  onTasksPrepended,
  onCreatorUpdated,
  onMethodologyUpdated,
  onNotify,
}) => {
  const [selectedTaskId, setSelectedTaskId] = useState<string>(tasks[0]?.id ?? '');
  const [inputText, setInputText] = useState<string>(tasks[0]?.userInputText || '');
  const [uploadedPreview, setUploadedPreview] = useState<string | undefined>(
    tasks[0]?.userImageUrl
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [isCompilingPlan, setIsCompilingPlan] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showLedgerModal, setShowLedgerModal] = useState(false);
  const [qrScanning, setQrScanning] = useState(false);
  const [redTeamReport, setRedTeamReport] = useState<RedTeamResult | null>(null);
  const [repliedIdx, setRepliedIdx] = useState<number[]>([]);

  // Inline custom assistant naming
  const [editingName, setEditingName] = useState(false);
  const [draftAgentName, setDraftAgentName] = useState(creator.agentName);

  const [showMetricsForm, setShowMetricsForm] = useState(false);
  const [mViews, setMViews] = useState('12500');
  const [mLikes, setMLikes] = useState('460');
  const [mSaves, setMSaves] = useState('680');
  const [mComments, setMComments] = useState('145');

  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? tasks[0];
  const isOrgMember = creator.accountType === 'org_member';
  const orgQuotaRemaining = Math.max(0, (creator.orgTokenQuota || 0) - (creator.orgTokenUsed || 0));

  const lifecycleLabel =
    creator.xhsFollowers < 500
      ? '冷启动破冰期'
      : creator.xhsFollowers < 5000
        ? '垂直涨粉期'
        : '信任变现期';

  const ownershipLabel =
    creator.ownershipType === 'employee_personal'
      ? '员工私有号'
      : creator.ownershipType === 'company_asset'
        ? '公司资产号'
        : creator.ownershipType === 'platform_owned'
          ? '官方示范号'
          : '个人独立号';

  const handleSaveAgentName = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const nextName = draftAgentName.trim();
    if (!nextName || nextName === creator.agentName) {
      setEditingName(false);
      setDraftAgentName(creator.agentName);
      return;
    }
    const res = await api.updateCreator(creator.id, { agentName: nextName });
    onCreatorUpdated(res.creator);
    setEditingName(false);
    onNotify(`你的个人智能助理已改名为「${nextName}」`);
  };

  const handleClaimDailyToken = async () => {
    try {
      const res = await api.claimDailyToken(creator.id);
      onCreatorUpdated(res.creator);
      onNotify(`已领今日 +${tokenRules.dailyFree} 能量点`);
    } catch (e) {
      onNotify((e as Error).message);
    }
  };

  const handleCopyInviteCode = () => {
    navigator.clipboard?.writeText(creator.inviteCode).catch(() => {});
    onNotify(`已复制邀请码「${creator.inviteCode}」，好友注册后你立得 +${tokenRules.inviteReward} 能量点`);
  };

  const handleCompileNewPlan = async () => {
    setIsCompilingPlan(true);
    try {
      const res = await api.compilePlan(creator.id, 3);
      onTasksPrepended(res.tasks, res.creator, res.organizations);
      if (res.tasks[0]) {
        setSelectedTaskId(res.tasks[0].id);
        setInputText('');
        setUploadedPreview(undefined);
        setRedTeamReport(null);
      }
      onNotify(`已排好未来 3 天笔记（-${tokenRules.compilePlan} 能量点）`);
    } catch (e) {
      onNotify((e as Error).message);
    } finally {
      setIsCompilingPlan(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setUploadedPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleGenerateDraft = async () => {
    if (!selectedTask) return;
    setIsGenerating(true);
    try {
      const res = await api.updateTask(selectedTask.id, {
        triggerAgentCompile: true,
        userInputText: inputText.trim() || selectedTask.sampleUserInput || '',
        userImageUrl: uploadedPreview,
      });
      onTaskUpdated(res.task, res.creator, res.organizations);
      setRedTeamReport(null);
      const rewardHint =
        creator.accountType === 'individual' &&
        selectedTask.generationMode === 'material_task' &&
        selectedTask.status === 'pending_input'
          ? `，完成投喂奖 +${tokenRules.materialReward} 点`
          : '';
      onNotify(`助理写好了（-${tokenRules.generate} 点${rewardHint}）`);
    } catch (e) {
      onNotify((e as Error).message);
    } finally {
      setIsGenerating(false);
    }
  };

  const handlePublish = async (modeLabel: string) => {
    if (!selectedTask) return;
    if (creator.publishStrategy !== 'mvp_assist' && !creator.xhsBoundQr) {
      setShowQrModal(true);
      return;
    }
    try {
      const res = await api.updateTask(selectedTask.id, {
        triggerPublish: true,
        dateLabel: `刚刚 · ${modeLabel}`,
      });
      onTaskUpdated(res.task, res.creator, res.organizations);
      if (creator.publishStrategy === 'mvp_assist') {
        const fullText = `${selectedTask.draft.title}\n\n${selectedTask.draft.body}\n\n${selectedTask.draft.tags.join(' ')}`;
        navigator.clipboard?.writeText(fullText).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
      onNotify(`已发布（-${tokenRules.publish} 能量点），记入 7 天工作日志`);
    } catch (e) {
      onNotify((e as Error).message);
    }
  };

  const handleAgentReplyComment = async (idx: number, question: string, reply: string) => {
    if (!selectedTask) return;
    try {
      const res = await api.replyComment(selectedTask.id, { question, reply });
      onCreatorUpdated(res.creator, res.organizations);
      setRepliedIdx((prev) => [...prev, idx]);
      onNotify(`助理已回复该评论（-${tokenRules.replyComment} 点）`);
    } catch (e) {
      onNotify((e as Error).message);
    }
  };

  const handleSwitchPublishStrategy = async (strategy: PublishStrategy) => {
    if (strategy !== 'mvp_assist' && !creator.xhsBoundQr) {
      setShowQrModal(true);
      return;
    }
    const res = await api.updateCreator(creator.id, { publishStrategy: strategy });
    onCreatorUpdated(res.creator);
    onNotify('发布方式已更新');
  };

  const handleConfirmQrScan = () => {
    setQrScanning(true);
    setTimeout(async () => {
      const res = await api.updateCreator(creator.id, {
        xhsBoundQr: true,
        publishStrategy: 'review_then_auto',
      });
      onCreatorUpdated(res.creator);
      setQrScanning(false);
      setShowQrModal(false);
      onNotify('扫码绑定成功');
    }, 800);
  };

  const handleRunRedTeamOnDraft = async () => {
    if (!selectedTask) return;
    const res = await api.redTeamCheck(selectedTask.draft.body);
    setRedTeamReport(res);
  };

  const handleApplyRedTeamFix = async () => {
    if (!selectedTask || !redTeamReport) return;
    const res = await api.updateTask(selectedTask.id, {
      draft: {
        ...selectedTask.draft,
        body: redTeamReport.autoFixedText,
        humanScore: Math.max(selectedTask.draft.humanScore, redTeamReport.humanScore),
      },
    });
    onTaskUpdated(res.task);
    setRedTeamReport(null);
    onNotify('已按活人滤镜完成口语润色');
  };

  const handleSubmitMetrics = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask) return;
    const res = await api.submitTaskMetrics(selectedTask.id, {
      views: Number(mViews) || 0,
      likes: Number(mLikes) || 0,
      saves: Number(mSaves) || 0,
      comments: Number(mComments) || 0,
    });
    onTaskUpdated(res.task);
    onMethodologyUpdated(res.methodology);
    setShowMetricsForm(false);
    onNotify(res.evolutionNote || '数据已记录，助理会越写越懂你');
  };

  return (
    <div data-enter className="space-y-8">
      {/* Top Personal Assistant Card */}
      <section className="ts-card p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-lg bg-[#111315] text-white text-lg font-semibold flex items-center justify-center shrink-0">
              {creator.avatarText}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                {editingName ? (
                  <form onSubmit={handleSaveAgentName} className="flex items-center gap-1.5">
                    <input
                      autoFocus
                      value={draftAgentName}
                      onChange={(e) => setDraftAgentName(e.target.value)}
                      onBlur={() => handleSaveAgentName()}
                      className="ts-input px-2.5 py-1 text-[16px] font-semibold w-52"
                      placeholder="给助理起个名字"
                    />
                    <button type="submit" className="ts-btn-primary px-2.5 py-1 text-[12px] cursor-pointer">
                      保存
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <h1 className="text-[20px] font-semibold tracking-tight text-[#111315]">
                      {creator.agentName}
                    </h1>
                    <button
                      type="button"
                      aria-label="自定义个人智能助理名称"
                      onClick={() => {
                        setDraftAgentName(creator.agentName);
                        setEditingName(true);
                      }}
                      className="p-1 rounded hover:bg-[#F5F6F8] text-[#616773] hover:text-[#111315] cursor-pointer"
                      title="给你的助理改个名字"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <span className="text-[12px] font-medium px-2.5 py-0.5 rounded-md bg-[#F5F6F8] text-[#3A3F47]">
                  {lifecycleLabel}
                </span>
                <span className="inline-flex items-center gap-1 text-[12px] font-medium px-2.5 py-0.5 rounded-md border border-[var(--line)] text-[#616773]">
                  {ownershipLabel}
                  <InfoTip
                    title="账号归属"
                    lines={[
                      '员工私有号：归你个人所有，离职后仍可继续使用助理与历史记忆',
                      '公司资产号：由所属品牌团队统一管理',
                    ]}
                  />
                </span>
              </div>

              <p className="text-[14px] text-[#616773] mt-1">{creator.agentSlogan}</p>

              <div className="mt-3 flex flex-wrap items-center gap-5 text-[13px] text-[#3A3F47]">
                <span>{creator.xhsHandle}</span>
                <span>
                  粉丝 <strong className="font-num text-[#111315]">{creator.xhsFollowers.toLocaleString()}</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  本月参考收益{' '}
                  <strong className="font-num text-[#157F4B]">
                    ¥{creator.revenueBreakdown.totalMonthly.toLocaleString()}
                  </strong>
                  <InfoTip
                    title="本月收益明细"
                    lines={[
                      `自营带货/引流提成：¥${creator.revenueBreakdown.orgCommission.toLocaleString()}`,
                      `外部合规合作到手：¥${creator.revenueBreakdown.externalAdsNet.toLocaleString()}`,
                    ]}
                  />
                </span>
              </div>
            </div>
          </div>

          {/* Energy Points Panel */}
          <div className="ts-surface p-4 min-w-[290px] space-y-2.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-medium text-[#3A3F47]">
                {isOrgMember ? '团队分配配额' : '我的能量点'}
              </span>
              <button
                onClick={() => setShowLedgerModal(true)}
                className="text-[#111315] font-medium hover:underline cursor-pointer"
              >
                明细
              </button>
            </div>

            {isOrgMember ? (
              <div>
                <div className="flex items-baseline justify-between">
                  <span className="font-num text-[22px] font-bold text-[#111315]">
                    {orgQuotaRemaining.toLocaleString()}
                    <span className="text-[13px] font-normal text-[#616773] ml-1">
                      / {creator.orgTokenQuota.toLocaleString()} 点
                    </span>
                  </span>
                  <span className="text-[12px] text-[#616773]">团队配额</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-black/10 mt-2 overflow-hidden">
                  <div
                    className="h-full bg-[#111315] rounded-full"
                    style={{
                      width: `${
                        creator.orgTokenQuota > 0
                          ? Math.min(100, (orgQuotaRemaining / creator.orgTokenQuota) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="font-num text-[22px] font-bold text-[#111315]">
                  {creator.tokenBalance} <span className="text-[13px] font-normal text-[#616773]">点</span>
                </span>
                <button
                  onClick={handleClaimDailyToken}
                  className="ts-btn-primary px-3 py-1.5 text-[12px] cursor-pointer"
                >
                  领今日能量点
                </button>
              </div>
            )}

            <div className="pt-2.5 border-t border-[var(--line)] flex items-center justify-between text-[12px]">
              <span className="text-[#616773]">
                邀请码 <strong className="font-num text-[#111315]">{creator.inviteCode}</strong> · 已邀 {creator.invitedCount} 人
              </span>
              <button
                onClick={handleCopyInviteCode}
                className="text-[#E62E2D] font-semibold hover:underline cursor-pointer"
              >
                邀请好友
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Main 3-Column Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Schedule + 7-Day Log + Memory (3 cols) */}
        <div className="xl:col-span-3 space-y-6">
          <div className="ts-card p-4">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--line)]">
              <h2 className="text-[14px] font-semibold text-[#111315]">本周笔记排期</h2>
              <button
                onClick={handleCompileNewPlan}
                disabled={isCompilingPlan}
                className="text-[12px] font-semibold text-[#E62E2D] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCompilingPlan ? 'animate-spin' : ''}`} />
                排新笔记 (-{tokenRules.compilePlan})
              </button>
            </div>
            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {tasks.map((task) => {
                const isSelected = selectedTask?.id === task.id;
                return (
                  <button
                    key={task.id}
                    onClick={() => {
                      setSelectedTaskId(task.id);
                      setInputText(task.userInputText || '');
                      setUploadedPreview(task.userImageUrl);
                      setRedTeamReport(null);
                      setRepliedIdx([]);
                    }}
                    className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#111315] bg-[#F5F6F8]'
                        : 'border-[var(--line)] hover:border-[var(--line-strong)] bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span
                        className={`text-[12px] font-medium ${
                          task.generationMode === 'ai_auto' ? 'text-[#3A3F47]' : 'text-[#B26B00]'
                        }`}
                      >
                        {task.generationMode === 'ai_auto' ? '助理直出' : '灵感投喂'}
                      </span>
                      <span className="font-num text-[12px] text-[#616773]">{task.dayShort}</span>
                    </div>
                    <div className="text-[13px] font-medium text-[#111315] line-clamp-2 leading-snug">
                      {task.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="ts-card p-4">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--line)]">
              <h2 className="text-[14px] font-semibold text-[#111315]">近 7 天助理帮干的活</h2>
              <span className="font-num text-[12px] text-[#616773]">{creator.weeklyWorkLogs.length} 项</span>
            </div>
            <div className="space-y-3 max-h-[230px] overflow-y-auto pr-1">
              {creator.weeklyWorkLogs.map((log) => (
                <div key={log.id} className="pb-3 border-b border-[var(--line)] last:border-0 last:pb-0 text-[13px]">
                  <div className="flex items-center justify-between text-[12px] text-[#616773] mb-0.5">
                    <span className="font-semibold text-[#111315]">
                      {log.type === 'publish' ? '已发帖' : log.type === 'comment' ? '已回评' : '已写稿'}
                    </span>
                    <span className="font-num">{log.time}</span>
                  </div>
                  <div className="text-[#3A3F47] leading-snug">{log.summary}</div>
                  <div className="text-[12px] text-[#157F4B] font-medium mt-0.5">{log.impact}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="ts-card p-4">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--line)]">
              <h2 className="text-[14px] font-semibold text-[#111315] inline-flex items-center gap-1">
                <span>助理记住了什么</span>
                <InfoTip
                  title="什么是默契度？"
                  lines={[
                    '你每次灵感投喂，助理都会记住你的经历和说话习惯',
                    '默契度越高，助理直出的笔记越像你本人写的',
                  ]}
                />
              </h2>
              <span className="font-num text-[12px] font-semibold text-[#111315]">
                默契度 {creator.understandingScore}%
              </span>
            </div>
            <div className="space-y-2 max-h-[190px] overflow-y-auto pr-1">
              {creator.memories.map((mem) => (
                <div key={mem.id} className="p-3 rounded-lg bg-[#F5F6F8] text-[13px]">
                  <span className="text-[12px] font-medium text-[#616773]">{mem.category}</span>
                  <p className="text-[#111315] leading-relaxed mt-0.5">{mem.content}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Center: Task Execution & Publish (5 cols) */}
        <div className="xl:col-span-5">
          {selectedTask && (
            <div className="ts-card p-6 space-y-5">
              <div className="pb-4 border-b border-[var(--line)]">
                <div className="flex items-center justify-between text-[13px]">
                  <span
                    className={`font-medium ${
                      selectedTask.generationMode === 'ai_auto' ? 'text-[#3A3F47]' : 'text-[#B26B00]'
                    }`}
                  >
                    {selectedTask.generationMode === 'ai_auto' ? '助理直出 · 免打扰' : '灵感投喂 · 1 分钟'}
                  </span>
                  <span className="font-num text-[#616773]">{selectedTask.dateLabel}</span>
                </div>
                <h2 className="text-[18px] font-semibold text-[#111315] mt-1.5 leading-snug">
                  {selectedTask.title}
                </h2>
              </div>

              {selectedTask.draft.strategyNote && (
                <div className="ts-surface px-4 py-3 text-[13px] text-[#3A3F47] leading-relaxed">
                  <span className="font-semibold text-[#111315]">选题思路：</span>
                  {selectedTask.draft.strategyNote}
                </div>
              )}

              {selectedTask.generationMode === 'material_task' ? (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-lg bg-[#FFF8EB] border border-[#F0D9B5] text-[13px] text-[#5C3D00]">
                    <div className="font-semibold flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5">
                        <Camera className="w-4 h-4" /> 给助理投喂素材
                      </span>
                      {!isOrgMember && (
                        <span className="font-num text-[12px] font-semibold text-[#B26B00]">
                          奖 +{tokenRules.materialReward} 点
                        </span>
                      )}
                    </div>
                    <p className="mt-1 leading-relaxed">{selectedTask.promptForUser}</p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="sm:col-span-1 border border-dashed border-[var(--line-strong)] hover:border-[#111315] rounded-lg p-3 flex flex-col items-center justify-center text-center cursor-pointer bg-[#F5F6F8] min-h-[100px]">
                      {uploadedPreview ? (
                        <img src={uploadedPreview} alt="实拍素材" className="w-full h-20 object-cover rounded" />
                      ) : (
                        <>
                          <Upload className="w-4 h-4 text-[#616773] mb-1" />
                          <span className="text-[12px] font-medium text-[#3A3F47]">上传随手拍</span>
                        </>
                      )}
                      <input type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
                    </label>
                    <textarea
                      value={inputText}
                      onChange={(e) => setInputText(e.target.value)}
                      rows={3}
                      placeholder="随口说 1 句真实感受或吐槽..."
                      className="ts-input sm:col-span-2 p-3 text-[14px] resize-none"
                    />
                  </div>

                  <div className="flex items-center justify-between">
                    <button
                      onClick={() => {
                        setInputText(selectedTask.sampleUserInput || '真实体验很不错');
                        onNotify('已填入示例素材');
                      }}
                      className="text-[13px] text-[#616773] hover:text-[#111315] underline underline-offset-2 cursor-pointer"
                    >
                      用示例试试
                    </button>
                    <button
                      onClick={handleGenerateDraft}
                      disabled={isGenerating}
                      className="ts-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-[13px] cursor-pointer disabled:opacity-60"
                    >
                      <Wand2 className={`w-4 h-4 ${isGenerating ? 'animate-spin' : ''}`} />
                      {isGenerating ? '正在写稿...' : `让助理写好 (-${tokenRules.generate} 点)`}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="ts-surface p-3.5 flex items-center justify-between text-[13px]">
                  <span className="text-[#3A3F47]">助理已写好成稿，看一眼就能发</span>
                  <button
                    onClick={handleGenerateDraft}
                    className="text-[#111315] font-semibold hover:underline cursor-pointer"
                  >
                    重写一版 (-{tokenRules.generate} 点)
                  </button>
                </div>
              )}

              {/* Draft Editor + Living Filter */}
              <div className="pt-4 border-t border-[var(--line)] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-semibold text-[#111315]">笔记正文</span>
                  <div className="inline-flex items-center gap-1">
                    <button
                      onClick={handleRunRedTeamOnDraft}
                      className="inline-flex items-center gap-1 text-[13px] font-medium text-[#E62E2D] hover:underline cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4" /> 开启活人滤镜
                    </button>
                    <InfoTip
                      align="right"
                      title="什么是活人滤镜？"
                      lines={[
                        '自动挑出僵硬书面语和广告套话',
                        '一键换成朋友聊天的口语大白话与短句排版',
                      ]}
                    />
                  </div>
                </div>
                <input
                  value={selectedTask.draft.title}
                  onChange={async (e) => {
                    const res = await api.updateTask(selectedTask.id, {
                      draft: { ...selectedTask.draft, title: e.target.value },
                    });
                    onTaskUpdated(res.task);
                  }}
                  className="ts-input w-full px-3.5 py-2 text-[14px] font-semibold"
                />
                <textarea
                  value={selectedTask.draft.body}
                  onChange={async (e) => {
                    const res = await api.updateTask(selectedTask.id, {
                      draft: { ...selectedTask.draft, body: e.target.value },
                    });
                    onTaskUpdated(res.task);
                  }}
                  rows={5}
                  className="ts-input w-full px-3.5 py-2.5 text-[14px] leading-relaxed"
                />

                {redTeamReport && (
                  <div className="p-3.5 rounded-lg border border-[#E62E2D]/30 bg-[#FFF5F5] flex items-center justify-between text-[13px]">
                    <span className="font-semibold text-[#111315] inline-flex items-center gap-1.5">
                      {redTeamReport.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-[#157F4B]" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-[#E62E2D]" />
                      )}
                      口语自然度 <span className="font-num">{redTeamReport.humanScore}</span> 分
                    </span>
                    {redTeamReport.issues.length > 0 && (
                      <button
                        onClick={handleApplyRedTeamFix}
                        className="ts-btn-accent px-3 py-1.5 text-[12px] cursor-pointer"
                      >
                        一键转为口语
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Comment Replies */}
              {selectedTask.draft.commentReplies && selectedTask.draft.commentReplies.length > 0 && (
                <div className="pt-4 border-t border-[var(--line)]">
                  <div className="text-[14px] font-semibold text-[#111315] mb-2.5">
                    评论区快捷回复（每条 <span className="font-num">-{tokenRules.replyComment}</span> 点）
                  </div>
                  <div className="space-y-2">
                    {selectedTask.draft.commentReplies.map((pair, idx) => {
                      const done = repliedIdx.includes(idx);
                      return (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-3 p-3 rounded-lg bg-[#F5F6F8] text-[13px]"
                        >
                          <div className="min-w-0">
                            <div className="text-[12px] text-[#616773] truncate">
                              网友：{pair.question}
                            </div>
                            <div className="text-[#111315] font-medium mt-0.5">
                              回复：{pair.reply}
                            </div>
                          </div>
                          <button
                            disabled={done}
                            onClick={() => handleAgentReplyComment(idx, pair.question, pair.reply)}
                            className={`px-3 py-1.5 rounded-md text-[12px] font-semibold shrink-0 cursor-pointer ${
                              done ? 'bg-[#E9F7EF] text-[#157F4B]' : 'ts-btn-primary'
                            }`}
                          >
                            {done ? '已回复' : `帮我回 (-${tokenRules.replyComment})`}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3-Tier Publish Mode with InfoTip */}
              <div className="pt-4 border-t border-[var(--line)] space-y-3">
                <div className="flex items-center gap-1.5 text-[14px] font-semibold text-[#111315]">
                  <span>发布方式</span>
                  <InfoTip
                    title="三种发布方式有什么区别？"
                    lines={[
                      '本机直发：一键复制图文，打开手机小红书点发布，最稳妥',
                      '审后代发：你点头确认后，由助理在独立安全会话里发出',
                      '定时托管：按排期时间自动发出，适合完全没空看手机时',
                    ]}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  {[
                    { id: 'mvp_assist', label: '本机直发' },
                    { id: 'review_then_auto', label: '审后代发' },
                    { id: 'auto_full', label: '定时托管' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => handleSwitchPublishStrategy(opt.id as PublishStrategy)}
                      className={`py-2.5 px-3 rounded-lg border text-center text-[13px] font-semibold transition-colors cursor-pointer ${
                        creator.publishStrategy === opt.id
                          ? 'border-[#111315] bg-[#F5F6F8] text-[#111315]'
                          : 'border-[var(--line)] bg-white text-[#616773] hover:border-[var(--line-strong)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  onClick={() =>
                    handlePublish(
                      creator.publishStrategy === 'auto_full'
                        ? '定时托管发布'
                        : creator.publishStrategy === 'review_then_auto'
                          ? '审后代发'
                          : '本机直发'
                    )
                  }
                  className="ts-btn-accent w-full py-3 text-[14px] flex items-center justify-center gap-2 cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-4 h-4" />
                  ) : creator.publishStrategy === 'mvp_assist' ? (
                    <Smartphone className="w-4 h-4" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  {creator.publishStrategy === 'mvp_assist'
                    ? `复制图文去小红书发布 (-${tokenRules.publish} 点)`
                    : `确认发布到小红书 (-${tokenRules.publish} 点)`}
                </button>

                <button
                  onClick={() => setShowMetricsForm((v) => !v)}
                  className="ts-btn-secondary w-full py-2.5 text-[13px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <BarChart3 className="w-4 h-4" />
                  记录这篇笔记数据
                </button>

                {showMetricsForm && (
                  <form onSubmit={handleSubmitMetrics} className="ts-surface p-3.5 space-y-2.5">
                    <div className="grid grid-cols-4 gap-2 text-[13px]">
                      <input type="number" value={mViews} onChange={(e) => setMViews(e.target.value)} placeholder="曝光" className="ts-input font-num px-2.5 py-1.5" />
                      <input type="number" value={mLikes} onChange={(e) => setMLikes(e.target.value)} placeholder="点赞" className="ts-input font-num px-2.5 py-1.5" />
                      <input type="number" value={mSaves} onChange={(e) => setMSaves(e.target.value)} placeholder="收藏" className="ts-input font-num px-2.5 py-1.5" />
                      <input type="number" value={mComments} onChange={(e) => setMComments(e.target.value)} placeholder="评论" className="ts-input font-num px-2.5 py-1.5" />
                    </div>
                    <button type="submit" className="ts-btn-primary w-full py-2 text-[13px] cursor-pointer">
                      提交数据
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: XHS Phone Preview (4 cols) */}
        <div className="xl:col-span-4">
          <div className="ts-card p-6 flex flex-col items-center">
            <div className="w-full flex items-center justify-between pb-3 mb-5 border-b border-[var(--line)]">
              <span className="text-[14px] font-semibold text-[#111315]">小红书效果预览</span>
              <button
                onClick={() => {
                  if (!selectedTask) return;
                  navigator.clipboard
                    ?.writeText(`${selectedTask.draft.title}\n\n${selectedTask.draft.body}`)
                    .catch(() => {});
                  onNotify('已复制笔记文案');
                }}
                className="inline-flex items-center gap-1 text-[13px] text-[#616773] hover:text-[#111315] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> 复制
              </button>
            </div>
            {selectedTask && (
              <XhsPhonePreview
                draft={selectedTask.draft}
                authorHandle={creator.xhsHandle}
                avatarText={creator.avatarText}
                avatarBg={creator.avatarBg}
                customImageUrl={uploadedPreview || selectedTask.userImageUrl}
              />
            )}
          </div>
        </div>
      </div>

      {/* Energy Points Ledger Modal */}
      {showLedgerModal && (
        <div className="fixed inset-0 z-50 bg-[#111315]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 border border-[var(--line)] shadow-2xl">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--line)]">
              <h3 className="text-[16px] font-semibold text-[#111315]">能量点收支明细</h3>
              <button aria-label="关闭明细" onClick={() => setShowLedgerModal(false)} className="text-[#616773] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 max-h-[300px] overflow-y-auto">
              {creator.tokenLedger.length === 0 ? (
                <p className="text-[13px] text-[#616773] py-6 text-center">暂无记录</p>
              ) : (
                creator.tokenLedger.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between p-3 rounded-lg bg-[#F5F6F8] text-[13px]"
                  >
                    <div>
                      <div className="font-medium text-[#111315]">{item.reason}</div>
                      <div className="font-num text-[12px] text-[#616773]">{item.time}</div>
                    </div>
                    <span
                      className={`font-num font-bold ${
                        item.delta > 0 ? 'text-[#157F4B]' : 'text-[#E62E2D]'
                      }`}
                    >
                      {item.delta > 0 ? `+${item.delta}` : item.delta}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* QR Code Auth Modal */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-[#111315]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 border border-[var(--line)] shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
              <h3 className="text-[16px] font-semibold text-[#111315]">扫码绑定代发通道</h3>
              <button aria-label="关闭弹窗" onClick={() => setShowQrModal(false)} className="text-[#616773] cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="my-5 flex flex-col items-center">
              <div className="w-40 h-40 rounded-lg border border-[var(--line)] bg-[#F5F6F8] flex items-center justify-center relative overflow-hidden">
                <QrCode className="w-24 h-24 text-[#111315]" />
                {qrScanning && (
                  <div className="absolute inset-0 bg-[#111315]/85 text-white flex items-center justify-center text-[13px] font-medium">
                    正在绑定...
                  </div>
                )}
              </div>
              <div className="mt-2.5 inline-flex items-center gap-1 text-[12px] text-[#616773]">
                <Lock className="w-3.5 h-3.5 text-[#157F4B]" /> 独立安全会话 · 随时一键解绑
              </div>
            </div>
            <div className="flex gap-2.5">
              <button onClick={() => setShowQrModal(false)} className="ts-btn-secondary flex-1 py-2 text-[13px] cursor-pointer">
                取消
              </button>
              <button onClick={handleConfirmQrScan} className="ts-btn-primary flex-1 py-2 text-[13px] cursor-pointer">
                模拟扫码确认
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
