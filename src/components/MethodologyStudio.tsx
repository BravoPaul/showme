import React, { useState } from 'react';
import {
  Plus,
  CheckCircle2,
  AlertTriangle,
  GitBranch,
  Copy,
  RefreshCw,
  Send,
  MessageSquare,
  Upload,
} from 'lucide-react';
import {
  ContentTask,
  CreatorProfile,
  IntegrationConfig,
  LlmConfig,
  MethodologyState,
  Organization,
  RedTeamResult,
  WecomAppConfig,
} from '../types';
import { InfoTip } from './InfoTip';
import { api } from '../api';

interface Props {
  methodology: MethodologyState;
  creators: CreatorProfile[];
  llmConfig: LlmConfig;
  integrationConfig: IntegrationConfig;
  wecomAppConfig: WecomAppConfig;
  onMethodologyChange: (m: MethodologyState) => void;
  onLlmConfigChange: (c: LlmConfig) => void;
  onIntegrationConfigChange: (c: IntegrationConfig) => void;
  onWecomAppConfigChange: (c: WecomAppConfig) => void;
  onCreatorsChange: (creators: CreatorProfile[]) => void;
  onTasksChange: (tasks: ContentTask[]) => void;
  onOrganizationsChange: (orgs: Organization[]) => void;
  onNotify: (msg: string) => void;
}

export const MethodologyStudio: React.FC<Props> = ({
  methodology,
  creators,
  llmConfig,
  integrationConfig,
  wecomAppConfig,
  onMethodologyChange,
  onLlmConfigChange,
  onIntegrationConfigChange,
  onWecomAppConfigChange,
  onCreatorsChange,
  onTasksChange,
  onOrganizationsChange,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'archetypes' | 'lexicon' | 'evolve' | 'llm' | 'wecom'>('wecom');

  const [showAddArch, setShowAddArch] = useState(false);
  const [archName, setArchName] = useState('');
  const [archHook, setArchHook] = useState('');
  const [archCover, setArchCover] = useState('白底黑字大标题');
  const [archRequiresMat, setArchRequiresMat] = useState(true);
  const [archMatPrompt, setArchMatPrompt] = useState('');

  const [badPrWord, setBadPrWord] = useState('');
  const [humanRep, setHumanRep] = useState('');
  const [newBanned, setNewBanned] = useState('');

  const [sandboxText, setSandboxText] = useState(
    '姐妹们冲！这款精华采用首创活性成分，强效维稳舒缓，卓越控油力，略显厚重但真的值得入手~ 长期主义赋能你的肌肤稳态！'
  );
  const [redTeamResult, setRedTeamResult] = useState<RedTeamResult | null>(null);

  const [viralTitle, setViralTitle] = useState('');
  const [viralBody, setViralBody] = useState('');
  const [viralInsight, setViralInsight] = useState<string | null>(null);

  const [llmForm, setLlmForm] = useState<LlmConfig>(llmConfig);
  const [intForm, setIntForm] = useState<IntegrationConfig>(integrationConfig);
  const [wecomAppForm, setWecomAppForm] = useState<WecomAppConfig>(wecomAppConfig);
  const [wecomConnResult, setWecomConnResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingWecom, setTestingWecom] = useState(false);

  const humanCreators = creators.filter((c) => c.accountType !== 'platform_ai');
  const [simCreatorId, setSimCreatorId] = useState<string>(humanCreators[0]?.id || 'c-1');
  const [simInput, setSimInput] = useState('');
  const [simSending, setSimSending] = useState(false);
  const [simMessages, setSimMessages] = useState<
    Array<{ from: 'user' | 'bot'; type: 'text' | 'image'; content?: string; imageUrl?: string; time: string }>
  >([]);

  const handleToggleArchetype = async (id: string, enabled: boolean) => {
    const res = await api.updateArchetype(id, { enabled });
    onMethodologyChange(res.methodology);
    onNotify(enabled ? '已启用该模板' : '已停用该模板');
  };

  const handleWeightChange = async (id: string, weightScore: number) => {
    const res = await api.updateArchetype(id, { weightScore });
    onMethodologyChange(res.methodology);
  };

  const handleCreateArchetype = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!archName.trim()) return;
    const res = await api.addArchetype({
      name: archName.trim(),
      vertical: '皮肤号自定义',
      requiresMaterial: archRequiresMat,
      materialPromptTemplate: archMatPrompt.trim(),
      hookPattern: archHook.trim() || '先抛反差再留评论缺口',
      coverStyle: archCover.trim(),
      weightScore: 90,
    });
    onMethodologyChange(res.methodology);
    setArchName('');
    setArchHook('');
    setArchMatPrompt('');
    setShowAddArch(false);
    onNotify(`已沉淀新模板，心法库升级至 ${res.methodology.version}`);
  };

  const handleAddLexicon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!badPrWord.trim() || !humanRep.trim()) return;
    const res = await api.addLexiconRule({
      category: '皮肤号大白话',
      badPrWord: badPrWord.trim(),
      humanReplacement: humanRep.trim(),
    });
    onMethodologyChange(res.methodology);
    setBadPrWord('');
    setHumanRep('');
    onNotify(`已写入大白话词典（${res.methodology.version}）`);
  };

  const handleAddBanned = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBanned.trim()) return;
    const res = await api.addBannedWord(newBanned.trim());
    onMethodologyChange(res.methodology);
    setNewBanned('');
    onNotify(`已加入活人滤镜拦截词（${res.methodology.version}）`);
  };

  const handleRunRedTeam = async () => {
    const res = await api.redTeamCheck(sandboxText);
    setRedTeamResult(res);
  };

  const handleExtractViral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viralBody.trim()) return;
    const res = await api.extractViral({ title: viralTitle, content: viralBody });
    onMethodologyChange(res.methodology);
    setViralInsight(res.insight.summary);
    setViralTitle('');
    setViralBody('');
    onNotify(`爆文结构已沉淀进心法库（${res.methodology.version}）`);
  };

  const handleSaveLlm = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.saveLlmConfig(llmForm);
    onLlmConfigChange(res.llmConfig);
    onNotify('模型配置已保存');
  };

  const handleSaveIntegration = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.saveIntegrationConfig(intForm);
    onIntegrationConfigChange(res.integrationConfig);
    setIntForm(res.integrationConfig);
    onNotify('小程序与语音/视觉多模态接入配置已热生效');
  };

  const handleSaveWecomApp = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.saveWecomAppConfig(wecomAppForm);
      onWecomAppConfigChange(res.wecomAppConfig);
      setWecomAppForm(res.wecomAppConfig);
      onNotify('企微自建应用与微信插件回调配置已保存');
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  const handleGenWecomKeys = async () => {
    const res = await api.generateWecomAppKeys();
    onWecomAppConfigChange(res.wecomAppConfig);
    setWecomAppForm(res.wecomAppConfig);
    onNotify('已一键生成并保存合规 Token 与 43 位 EncodingAESKey');
  };

  const handleUploadPluginQr = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadWecomPluginQr(file);
      onWecomAppConfigChange(res.wecomAppConfig);
      setWecomAppForm(res.wecomAppConfig);
      onNotify('微信插件关注二维码已上传，小程序端已同步展示');
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  const handleTestWecomAppConn = async () => {
    setTestingWecom(true);
    try {
      await api.saveWecomAppConfig(wecomAppForm);
      const res = await api.testWecomAppConnection();
      setWecomConnResult(res);
      onNotify(res.message);
    } catch (err) {
      const msg = (err as Error).message;
      setWecomConnResult({ ok: false, message: msg });
      onNotify(msg);
    } finally {
      setTestingWecom(false);
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    onNotify(`已复制${label}`);
  };

  const runWecomSim = async (payload: { msgType: 'text' | 'image'; content?: string; imageUrl?: string }) => {
    if (simSending) return;
    setSimSending(true);
    const now = new Date().toTimeString().slice(0, 5);
    setSimMessages((prev) => [
      ...prev,
      {
        from: 'user',
        type: payload.msgType,
        content: payload.content || (payload.msgType === 'image' ? '发送了 1 张实拍图' : ''),
        imageUrl: payload.imageUrl,
        time: now,
      },
    ]);
    try {
      const res = await api.simulateWecom1v1({
        creatorId: simCreatorId,
        msgType: payload.msgType,
        content: payload.content,
        imageUrl: payload.imageUrl,
      });
      onCreatorsChange(res.creators);
      onTasksChange(res.tasks);
      onOrganizationsChange(res.organizations);
      setSimMessages((prev) => [
        ...prev,
        ...res.replies.map((r) => ({
          from: 'bot' as const,
          type: r.type,
          content: r.content,
          imageUrl: r.imageUrl,
          time: r.time || now,
        })),
      ]);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSimSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="ts-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--line)]">
          <div>
            <div className="flex items-center gap-2 text-[13px]">
              <span className="font-num font-semibold text-[#E62E2D] inline-flex items-center gap-1">
                <GitBranch className="w-4 h-4" /> {methodology.version}
              </span>
              <span className="text-[#616773]">更新于 {methodology.updatedAt}</span>
            </div>
            <h2 className="text-[18px] font-semibold text-[#111315] mt-1">{methodology.name}</h2>
          </div>
          <InfoTip
            align="right"
            title="起号心法如何变成博主任务？"
            lines={[
              '1. 按博主粉丝数匹配冷启动 / 涨粉 / 变现阶段',
              '2. 按权重抽取模板，区分「灵感投喂」与「助理直出」',
              '3. 发布数据回流后自动微调模板权重',
            ]}
          />
        </div>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
          {[
            { step: '01', title: '起号阶段节奏', desc: '按粉丝数自动匹配配比' },
            { step: '02', title: `爆文模板 (${methodology.archetypes.length})`, desc: '区分投喂与助理直出' },
            { step: '03', title: '活人滤镜词典', desc: `${methodology.lexicon.length} 组替换 · ${methodology.bannedWords.length} 拦截词` },
            { step: '04', title: '数据自动调权', desc: '高互动模板自动加权' },
          ].map((item) => (
            <div key={item.step} className="ts-surface p-3.5">
              <div className="font-num text-[12px] font-semibold text-[#E62E2D]">{item.step}</div>
              <div className="font-semibold text-[#111315] mt-0.5">{item.title}</div>
              <div className="text-[12px] text-[#616773] mt-1">{item.desc}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'wecom', label: '企微 1v1 个人微信互通' },
          { id: 'archetypes', label: '阶段节奏与 8 大模板' },
          { id: 'lexicon', label: '活人滤镜与大白话词典' },
          { id: 'evolve', label: '爆文拆解与迭代日志' },
          { id: 'llm', label: '外部模型与多模态接入' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setSubTab(tab.id as typeof subTab)}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer ${
              subTab === tab.id
                ? 'bg-[#111315] text-white'
                : 'bg-[#F5F6F8] text-[#3A3F47] hover:bg-[#ECEEF2]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab === 'archetypes' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {methodology.lifecyclePlaybooks.map((pb) => (
              <div key={pb.stage} className="ts-card p-5">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-semibold text-[#111315]">{pb.label}</span>
                  <span className="font-num text-[12px] text-[#616773]">{pb.followerRange}</span>
                </div>
                <p className="text-[13px] text-[#3A3F47] mt-2 leading-relaxed">{pb.goal}</p>
                <div className="mt-3 pt-3 border-t border-[var(--line)] text-[12px] text-[#616773]">
                  {pb.materialCadence}
                </div>
              </div>
            ))}
          </div>

          <div className="ts-card p-6">
            <div className="flex items-center justify-between pb-4 mb-5 border-b border-[var(--line)]">
              <h3 className="text-[16px] font-semibold text-[#111315]">皮肤号高互动模板</h3>
              <button
                onClick={() => setShowAddArch((v) => !v)}
                className="ts-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] cursor-pointer"
              >
                <Plus className="w-4 h-4" /> 新增模板
              </button>
            </div>

            {showAddArch && (
              <form onSubmit={handleCreateArchetype} className="ts-surface p-4 mb-5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input required value={archName} onChange={(e) => setArchName(e.target.value)} placeholder="模板名称" className="ts-input px-3 py-2 text-[14px]" />
                  <input value={archCover} onChange={(e) => setArchCover(e.target.value)} placeholder="封面构图" className="ts-input px-3 py-2 text-[14px]" />
                </div>
                <input value={archHook} onChange={(e) => setArchHook(e.target.value)} placeholder="互动钩子与结构" className="ts-input w-full px-3 py-2 text-[14px]" />
                <label className="inline-flex items-center gap-2 text-[13px] text-[#111315] cursor-pointer">
                  <input type="checkbox" checked={archRequiresMat} onChange={(e) => setArchRequiresMat(e.target.checked)} />
                  需要博主灵感投喂（不勾选 = 支持助理直出与示范号排期）
                </label>
                {archRequiresMat && (
                  <input value={archMatPrompt} onChange={(e) => setArchMatPrompt(e.target.value)} placeholder="给博主的投喂提示" className="ts-input w-full px-3 py-2 text-[14px]" />
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowAddArch(false)} className="ts-btn-secondary px-3.5 py-1.5 text-[13px] cursor-pointer">取消</button>
                  <button type="submit" className="ts-btn-accent px-4 py-1.5 text-[13px] cursor-pointer">保存模板</button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {methodology.archetypes.map((arch) => (
                <div
                  key={arch.id}
                  className={`p-4 rounded-lg border ${
                    arch.enabled ? 'border-[var(--line)] bg-[#F5F6F8]' : 'border-[var(--line)] bg-white opacity-60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold text-[#111315]">{arch.name}</span>
                        <span className="text-[12px] font-medium text-[#3A3F47] px-2 py-0.5 rounded bg-white border border-[var(--line)]">
                          {arch.requiresMaterial ? '灵感投喂' : '助理直出'}
                        </span>
                      </div>
                      <div className="font-num text-[12px] text-[#616773] mt-1">
                        已用 {arch.usageCount} 次 · 均互动率{' '}
                        <span className="text-[#157F4B] font-semibold">{arch.avgEngagementRate}%</span>
                      </div>
                    </div>
                    <button
                      onClick={() => handleToggleArchetype(arch.id, !arch.enabled)}
                      className="ts-btn-secondary px-2.5 py-1 text-[12px] cursor-pointer"
                    >
                      {arch.enabled ? '已启用' : '已停用'}
                    </button>
                  </div>
                  <p className="text-[13px] text-[#3A3F47] mt-2.5 leading-relaxed">{arch.hookPattern}</p>
                  <div className="mt-3.5 pt-3 border-t border-[var(--line)] flex items-center justify-between gap-3">
                    <span className="text-[12px] text-[#616773]">推荐权重</span>
                    <div className="flex items-center gap-2 flex-1 max-w-[190px]">
                      <input
                        type="range"
                        min={60}
                        max={99}
                        value={arch.weightScore}
                        onChange={(e) => handleWeightChange(arch.id, Number(e.target.value))}
                        className="w-full accent-[#111315] cursor-pointer"
                      />
                      <span className="font-num text-[13px] font-bold text-[#111315] w-7 text-right">
                        {arch.weightScore}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'lexicon' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <div className="ts-card p-6">
              <h3 className="text-[16px] font-semibold text-[#111315] mb-3.5">大白话替换词典</h3>
              <form onSubmit={handleAddLexicon} className="grid grid-cols-1 sm:grid-cols-5 gap-2 mb-4">
                <input value={badPrWord} onChange={(e) => setBadPrWord(e.target.value)} placeholder="生硬宣传词" className="ts-input sm:col-span-2 px-3 py-2 text-[13px]" />
                <input value={humanRep} onChange={(e) => setHumanRep(e.target.value)} placeholder="换成大白话" className="ts-input sm:col-span-2 px-3 py-2 text-[13px]" />
                <button type="submit" className="ts-btn-primary sm:col-span-1 text-[13px] py-2 cursor-pointer">添加</button>
              </form>
              <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                {methodology.lexicon.map((rule) => (
                  <div key={rule.id} className="flex items-center justify-between p-3 rounded-lg bg-[#F5F6F8] text-[13px]">
                    <div className="flex items-center gap-2">
                      <span className="text-[#E62E2D] line-through font-medium">{rule.badPrWord}</span>
                      <span className="text-[#616773]">→</span>
                      <span className="text-[#157F4B] font-semibold">{rule.humanReplacements.join(' / ')}</span>
                    </div>
                    <span className="text-[12px] text-[#616773]">{rule.category}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="ts-card p-6">
              <h3 className="text-[16px] font-semibold text-[#111315] mb-3">活人滤镜拦截词</h3>
              <div className="flex flex-wrap gap-2 mb-3.5">
                {methodology.bannedWords.map((w) => (
                  <span key={w} className="px-2.5 py-1 rounded-md bg-[#FFF5F5] border border-[#E62E2D]/20 text-[#E62E2D] text-[13px]">
                    {w}
                  </span>
                ))}
              </div>
              <form onSubmit={handleAddBanned} className="flex gap-2">
                <input value={newBanned} onChange={(e) => setNewBanned(e.target.value)} placeholder="新增拦截词..." className="ts-input flex-1 px-3 py-2 text-[13px]" />
                <button type="submit" className="ts-btn-accent px-4 py-2 text-[13px] cursor-pointer">加入</button>
              </form>
            </div>
          </div>

          <div className="lg:col-span-5 ts-card p-6 flex flex-col">
            <h3 className="text-[16px] font-semibold text-[#111315] mb-1">活人滤镜测试台</h3>
            <p className="text-[13px] text-[#616773] mb-3.5">粘贴任意草稿，测试口语润色效果</p>
            <textarea value={sandboxText} onChange={(e) => setSandboxText(e.target.value)} rows={5} className="ts-input w-full p-3.5 text-[14px] leading-relaxed" />
            <button onClick={handleRunRedTeam} className="ts-btn-accent mt-3.5 w-full py-2.5 text-[14px] cursor-pointer">
              运行活人滤镜
            </button>

            {redTeamResult && (
              <div className="mt-4 space-y-3">
                <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#F5F6F8] text-[13px]">
                  <span className="font-semibold text-[#111315]">
                    口语自然度 <span className="font-num">{redTeamResult.humanScore}</span> 分
                  </span>
                  <span className={`font-semibold inline-flex items-center gap-1 ${redTeamResult.passed ? 'text-[#157F4B]' : 'text-[#E62E2D]'}`}>
                    {redTeamResult.passed ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                    {redTeamResult.passed ? '表达自然' : `发现 ${redTeamResult.issues.length} 处套话`}
                  </span>
                </div>
                <div className="p-3.5 rounded-lg bg-[#E9F7EF] text-[14px] text-[#111315] whitespace-pre-line leading-relaxed">
                  {redTeamResult.autoFixedText}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'evolve' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 ts-card p-6">
            <h3 className="text-[16px] font-semibold text-[#111315] mb-3.5">爆文结构拆解</h3>
            <form onSubmit={handleExtractViral} className="space-y-3.5">
              <input value={viralTitle} onChange={(e) => setViralTitle(e.target.value)} placeholder="高互动笔记标题" className="ts-input w-full px-3.5 py-2 text-[14px]" />
              <textarea required value={viralBody} onChange={(e) => setViralBody(e.target.value)} rows={6} placeholder="粘贴正文，自动拆解开头钩子与结尾互动结构..." className="ts-input w-full p-3.5 text-[14px]" />
              <button type="submit" className="ts-btn-primary w-full py-2.5 text-[14px] cursor-pointer">提炼结构存入心法库</button>
            </form>
            {viralInsight && (
              <div className="mt-4 p-3.5 rounded-lg bg-[#E9F7EF] text-[13px] text-[#111315]">
                {viralInsight}
              </div>
            )}
          </div>

          <div className="lg:col-span-6 ts-card p-6">
            <h3 className="text-[16px] font-semibold text-[#111315] mb-3.5">心法库迭代日志</h3>
            <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
              {methodology.evolutionLogs.map((log) => (
                <div key={log.id} className="ts-surface p-3.5 text-[13px]">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-num font-semibold text-[#E62E2D]">{log.version} · {log.source}</span>
                    <span className="font-num text-[12px] text-[#616773]">{log.date}</span>
                  </div>
                  <p className="text-[#3A3F47] leading-relaxed">{log.summary}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'wecom' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 ts-card p-6 space-y-5">
            <div>
              <h3 className="text-[16px] font-semibold text-[#111315]">
                企微自建应用 + 微信插件（免装企微 App，个人微信直接交作业）
              </h3>
              <p className="text-[13px] text-[#616773] mt-1">
                按下方 4 步填入企业微信后台参数即可打通；博主用普通微信扫码关注插件后，每天 1v1 收任务、发图说大实话、拿 3:4 封面图并实时同步小程序。
              </p>
            </div>

            <div className="ts-surface p-3.5 space-y-2 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#616773]">接收消息回调 URL：</span>
                <button
                  type="button"
                  onClick={() =>
                    copyText(
                      wecomAppForm.callbackUrl || 'https://showme.datapartage.com/api/wecom/callback',
                      '回调 URL'
                    )
                  }
                  className="inline-flex items-center gap-1 font-medium text-[#111315] hover:text-[#E62E2D] cursor-pointer"
                >
                  <code className="bg-white px-2 py-0.5 rounded border border-[var(--line)]">
                    {wecomAppForm.callbackUrl || 'https://showme.datapartage.com/api/wecom/callback'}
                  </code>
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#616773]">企微「企业可信 IP」必填：</span>
                <button
                  type="button"
                  onClick={() => copyText(wecomAppForm.serverPublicIp || '115.190.215.189', '火山云可信 IP')}
                  className="inline-flex items-center gap-1 font-num font-semibold text-[#E62E2D] cursor-pointer"
                >
                  <code className="bg-white px-2 py-0.5 rounded border border-[var(--line)]">
                    {wecomAppForm.serverPublicIp || '115.190.215.189'}
                  </code>
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveWecomApp} className="space-y-3 text-[13px]">
              <label className="flex items-center gap-2 font-medium text-[#111315] cursor-pointer">
                <input
                  type="checkbox"
                  checked={wecomAppForm.enabled}
                  onChange={(e) => setWecomAppForm({ ...wecomAppForm, enabled: e.target.checked })}
                />
                启用每日定时 1v1 推送任务到个人微信
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  value={wecomAppForm.corpId}
                  onChange={(e) => setWecomAppForm({ ...wecomAppForm, corpId: e.target.value })}
                  placeholder="企业 ID (CorpID)"
                  className="ts-input px-3 py-2"
                />
                <input
                  value={wecomAppForm.agentId}
                  onChange={(e) => setWecomAppForm({ ...wecomAppForm, agentId: e.target.value })}
                  placeholder="自建应用 AgentId（数字）"
                  className="ts-input font-num px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="password"
                  value={wecomAppForm.secret}
                  onChange={(e) => setWecomAppForm({ ...wecomAppForm, secret: e.target.value })}
                  placeholder="自建应用 Secret"
                  className="ts-input sm:col-span-2 px-3 py-2"
                />
                <input
                  type="time"
                  value={wecomAppForm.dailyPushTime}
                  onChange={(e) =>
                    setWecomAppForm({ ...wecomAppForm, dailyPushTime: e.target.value })
                  }
                  className="ts-input font-num px-3 py-2"
                />
              </div>

              <div className="ts-surface p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#111315]">
                    API 接收消息回调密钥（先点保存，再去企微后台粘贴）
                  </span>
                  <button
                    type="button"
                    onClick={handleGenWecomKeys}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-[#E62E2D] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> 随机生成
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    value={wecomAppForm.token}
                    onChange={(e) => setWecomAppForm({ ...wecomAppForm, token: e.target.value })}
                    placeholder="Token"
                    className="ts-input font-num flex-1 px-3 py-1.5 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => copyText(wecomAppForm.token, 'Token')}
                    className="ts-btn-secondary px-2.5 py-1.5 text-[12px] cursor-pointer"
                  >
                    复制
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    value={wecomAppForm.encodingAESKey}
                    onChange={(e) =>
                      setWecomAppForm({ ...wecomAppForm, encodingAESKey: e.target.value })
                    }
                    placeholder="EncodingAESKey（43位）"
                    className="ts-input font-num flex-1 px-3 py-1.5 text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={() => copyText(wecomAppForm.encodingAESKey, 'EncodingAESKey')}
                    className="ts-btn-secondary px-2.5 py-1.5 text-[12px] cursor-pointer"
                  >
                    复制
                  </button>
                </div>
              </div>

              <div className="ts-surface p-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[#111315]">微信插件「邀请关注二维码」</div>
                  <div className="text-[12px] text-[#616773] mt-0.5">
                    上传后将同步展示在 ShowMe 微信小程序里，方便博主个人微信一键关注
                  </div>
                </div>
                <label className="ts-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] cursor-pointer shrink-0">
                  <Upload className="w-3.5 h-3.5" /> 上传二维码
                  <input type="file" accept="image/*" className="hidden" onChange={handleUploadPluginQr} />
                </label>
              </div>
              {wecomAppForm.pluginQrUrl && (
                <div className="flex items-center gap-3 text-[12px] text-[#157F4B]">
                  <img
                    src={`.${wecomAppForm.pluginQrUrl}`}
                    alt="微信插件二维码"
                    className="w-16 h-16 rounded-lg border border-[var(--line)] object-cover"
                  />
                  <span>已上传微信插件关注码，小程序端已自动生效</span>
                </div>
              )}

              <div className="flex flex-wrap gap-2.5 pt-2">
                <button type="submit" className="ts-btn-primary px-4 py-2 text-[13px] cursor-pointer">
                  保存企微应用配置
                </button>
                <button
                  type="button"
                  disabled={testingWecom}
                  onClick={handleTestWecomAppConn}
                  className="ts-btn-secondary px-4 py-2 text-[13px] cursor-pointer"
                >
                  {testingWecom ? '检测中...' : '一键检测企微连通性'}
                </button>
              </div>

              {wecomConnResult && (
                <div
                  className={`p-3 rounded-lg text-[12px] ${
                    wecomConnResult.ok
                      ? 'bg-[#E9F7EF] text-[#157F4B]'
                      : 'bg-[#FFF0F0] text-[#E62E2D]'
                  }`}
                >
                  {wecomConnResult.message}
                </div>
              )}
            </form>
          </div>

          {/* Right: 1v1 Personal WeChat Full-Loop Live Simulator */}
          <div className="lg:col-span-6 ts-card p-6 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 mb-3.5 border-b border-[var(--line)]">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#E62E2D]" />
                <h3 className="text-[16px] font-semibold text-[#111315]">
                  个人微信 1v1 对话全闭环实测台
                </h3>
              </div>
              <select
                value={simCreatorId}
                onChange={(e) => {
                  setSimCreatorId(e.target.value);
                  setSimMessages([]);
                }}
                className="ts-input px-2.5 py-1 text-[12px]"
              >
                {humanCreators.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}（{c.wecomUserId || `PIN:${c.bindPin || '未生成'}`}）
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap gap-1.5 mb-3">
              {[
                { label: '1. 查今日任务', payload: { msgType: 'text' as const, content: '任务' } },
                {
                  label: '2. 说句含违禁词大实话',
                  payload: {
                    msgType: 'text' as const,
                    content: '今天店里实测这款洁面，根治痘痘100%有效，洗完超级清爽不拔干！',
                  },
                },
                { label: '3. 回复 2 换标题重出封面', payload: { msgType: 'text' as const, content: '2' } },
                {
                  label: '4. 丢小红书链接完成打卡',
                  payload: {
                    msgType: 'text' as const,
                    content: `58 发布了一篇小红书笔记 😆 http://xhslink.com/a/sim${String(Date.now()).slice(-5)}`,
                  },
                },
                { label: '5. 加更一篇', payload: { msgType: 'text' as const, content: '加更' } },
              ].map((btn) => (
                <button
                  key={btn.label}
                  disabled={simSending}
                  onClick={() => runWecomSim(btn.payload)}
                  className="px-2.5 py-1 rounded-md bg-[#F5F6F8] hover:bg-[#ECEEF2] text-[#111315] text-[12px] font-medium cursor-pointer"
                >
                  {btn.label}
                </button>
              ))}
            </div>

            <div className="flex-1 min-h-[340px] max-h-[460px] overflow-y-auto ts-surface p-3.5 space-y-3">
              {simMessages.length === 0 ? (
                <div className="text-center text-[13px] text-[#616773] py-16">
                  点上方快捷步骤或直接发消息，体验博主在「个人微信聊天框」里的 3 分钟全闭环（操作实时同步至微信小程序）
                </div>
              ) : (
                simMessages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`flex ${m.from === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                        m.from === 'user'
                          ? 'bg-[#111315] text-white'
                          : 'bg-white border border-[var(--line)] text-[#111315]'
                      }`}
                    >
                      {m.type === 'image' && m.imageUrl ? (
                        <div className="space-y-1.5">
                          <img
                            src={`.${m.imageUrl}`}
                            alt="服务端合成 3:4 封面"
                            className="w-48 rounded-lg border border-[var(--line)]"
                          />
                          <div className="text-[11px] text-[#616773]">
                            服务端实时合成 900×1200 中文 3:4 首图封面
                          </div>
                        </div>
                      ) : (
                        <div className="whitespace-pre-line">{m.content}</div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!simInput.trim()) return;
                const val = simInput.trim();
                setSimInput('');
                runWecomSim({ msgType: 'text', content: val });
              }}
              className="mt-3 flex gap-2"
            >
              <input
                value={simInput}
                onChange={(e) => setSimInput(e.target.value)}
                placeholder="模拟博主在个人微信输入消息（如大实话、绑定码、小红书链接）..."
                className="ts-input flex-1 px-3 py-2 text-[13px]"
              />
              <button
                type="submit"
                disabled={simSending}
                className="ts-btn-accent inline-flex items-center gap-1 px-4 py-2 text-[13px] cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" /> {simSending ? '处理中' : '发送'}
              </button>
            </form>
          </div>
        </div>
      )}

      {subTab === 'llm' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="ts-card p-6">
            <h3 className="text-[16px] font-semibold text-[#111315] mb-3.5">文本大模型接入（可选）</h3>
            <form onSubmit={handleSaveLlm} className="space-y-3.5">
              <label className="flex items-center gap-2 text-[13px] font-medium text-[#111315] cursor-pointer">
                <input type="checkbox" checked={llmForm.enabled} onChange={(e) => setLlmForm({ ...llmForm, enabled: e.target.checked })} />
                启用外部大模型 API（关闭时默认走内置零延迟引擎）
              </label>
              <input value={llmForm.baseUrl} onChange={(e) => setLlmForm({ ...llmForm, baseUrl: e.target.value })} placeholder="Base URL（如 https://api.deepseek.com/v1）" className="ts-input w-full px-3.5 py-2 text-[14px]" />
              <input value={llmForm.model} onChange={(e) => setLlmForm({ ...llmForm, model: e.target.value })} placeholder="Model（如 deepseek-chat）" className="ts-input w-full px-3.5 py-2 text-[14px]" />
              <input type="password" value={llmForm.apiKey} onChange={(e) => setLlmForm({ ...llmForm, apiKey: e.target.value })} placeholder="API Key" className="ts-input w-full px-3.5 py-2 text-[14px]" />
              <button type="submit" className="ts-btn-primary px-5 py-2.5 text-[14px] cursor-pointer">保存文本模型配置</button>
            </form>
          </div>

          <div className="ts-card p-6">
            <h3 className="text-[16px] font-semibold text-[#111315] mb-3.5">微信小程序 & 语音/视觉多模态接入</h3>
            <form onSubmit={handleSaveIntegration} className="space-y-4">
              <div className="ts-surface p-3.5 space-y-2.5">
                <div className="text-[13px] font-semibold text-[#111315]">1. 微信小程序主体（线上真实 wx.login）</div>
                <input value={intForm.wxAppId} onChange={(e) => setIntForm({ ...intForm, wxAppId: e.target.value })} placeholder="AppID（未填时本地默认开发态登录）" className="ts-input w-full px-3 py-2 text-[13px]" />
                <input type="password" value={intForm.wxAppSecret} onChange={(e) => setIntForm({ ...intForm, wxAppSecret: e.target.value })} placeholder="AppSecret" className="ts-input w-full px-3 py-2 text-[13px]" />
              </div>

              <div className="ts-surface p-3.5 space-y-2.5">
                <label className="flex items-center gap-2 text-[13px] font-semibold text-[#111315] cursor-pointer">
                  <input type="checkbox" checked={intForm.asrEnabled} onChange={(e) => setIntForm({ ...intForm, asrEnabled: e.target.checked })} />
                  2. 启用按住说话语音转文字（ASR · OpenAI/豆包兼容）
                </label>
                <input value={intForm.asrBaseUrl} onChange={(e) => setIntForm({ ...intForm, asrBaseUrl: e.target.value })} placeholder="ASR Base URL" className="ts-input w-full px-3 py-2 text-[13px]" />
                <div className="grid grid-cols-2 gap-2">
                  <input value={intForm.asrModel} onChange={(e) => setIntForm({ ...intForm, asrModel: e.target.value })} placeholder="ASR Model（whisper-1）" className="ts-input px-3 py-2 text-[13px]" />
                  <input type="password" value={intForm.asrApiKey} onChange={(e) => setIntForm({ ...intForm, asrApiKey: e.target.value })} placeholder="ASR API Key" className="ts-input px-3 py-2 text-[13px]" />
                </div>
              </div>

              <div className="ts-surface p-3.5 space-y-2.5">
                <label className="flex items-center gap-2 text-[13px] font-semibold text-[#111315] cursor-pointer">
                  <input type="checkbox" checked={intForm.vlmEnabled} onChange={(e) => setIntForm({ ...intForm, vlmEnabled: e.target.checked })} />
                  3. 启用实拍图多模态视觉初审（VLM 查二维码与竞品）
                </label>
                <input value={intForm.vlmBaseUrl} onChange={(e) => setIntForm({ ...intForm, vlmBaseUrl: e.target.value })} placeholder="VLM Base URL" className="ts-input w-full px-3 py-2 text-[13px]" />
                <div className="grid grid-cols-2 gap-2">
                  <input value={intForm.vlmModel} onChange={(e) => setIntForm({ ...intForm, vlmModel: e.target.value })} placeholder="VLM Model（gpt-4o-mini）" className="ts-input px-3 py-2 text-[13px]" />
                  <input type="password" value={intForm.vlmApiKey} onChange={(e) => setIntForm({ ...intForm, vlmApiKey: e.target.value })} placeholder="VLM API Key" className="ts-input px-3 py-2 text-[13px]" />
                </div>
              </div>

              <button type="submit" className="ts-btn-accent px-5 py-2.5 text-[14px] cursor-pointer">保存小程序与多模态配置</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
