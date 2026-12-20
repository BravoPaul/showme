import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, LogOut, Settings, Volume2, VolumeX, X } from 'lucide-react';
import {
  AdminUser,
  CreatorProfile,
  DailyXhsPost,
  IntegrationConfig,
  LlmConfig,
  LlmProviderTestResult,
  LocalAsrStatus,
  MicroTask,
  OperatorKnowledgeBase,
  Organization,
  WecomAppConfig,
} from './types';
import { api, clearAdminToken, getAdminToken } from './api';
import { AdminLogin } from './components/AdminLogin';
import { OrgManagerPortal } from './components/OrgManagerPortal';
import { TaskOpsStudio } from './components/TaskOpsStudio';

export default function App() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [currentAdmin, setCurrentAdmin] = useState<AdminUser | null>(null);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [reviewLearningSampleCount, setReviewLearningSampleCount] = useState(0);

  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [creators, setCreators] = useState<CreatorProfile[]>([]);
  const [microTasks, setMicroTasks] = useState<MicroTask[]>([]);
  const [xhsPosts, setXhsPosts] = useState<DailyXhsPost[]>([]);
  const [knowledgeBase, setKnowledgeBase] = useState<OperatorKnowledgeBase>({
    operatorSopText: '',
    viralTemplates: [],
  });
  const [llmConfig, setLlmConfig] = useState<LlmConfig>({
    enabled: false,
    primaryProvider: 'gemini',
    geminiBaseUrl: 'https://openrouter.ai/api/v1',
    geminiModel: '~google/gemini-helium-latest',
    geminiApiKey: '',
    fallbackEnabled: true,
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-v4-pro',
    apiKey: '',
    enableBlueprintLlm: false,
  });
  const [localAsrStatus, setLocalAsrStatus] = useState<LocalAsrStatus | null>(null);
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<{
    primary: LlmProviderTestResult;
    fallback: LlmProviderTestResult;
  } | null>(null);
  const [integrationConfig, setIntegrationConfig] = useState<IntegrationConfig>({
    wxAppId: '',
    wxAppSecret: '',
    asrEnabled: false,
    asrBaseUrl: 'https://api.openai.com/v1',
    asrModel: 'whisper-1',
    asrApiKey: '',
    vlmEnabled: false,
    vlmBaseUrl: 'https://api.openai.com/v1',
    vlmModel: 'gpt-4o-mini',
    vlmApiKey: '',
    justOneApiBaseUrl: 'https://api.justoneapi.com',
    justOneApiToken: '',
  });
  const [wecomAppConfig, setWecomAppConfig] = useState<WecomAppConfig>({
    enabled: false,
    corpId: '',
    agentId: '',
    secret: '',
    contactsSecret: '',
    creatorDeptId: 1,
    token: '',
    encodingAESKey: '',
    dailyPushTime: '10:00',
    pluginQrUrl: '',
  });

  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'llm' | 'xhs_asr' | 'wecom'>('llm');
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, boolean>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [todayDateStr, setTodayDateStr] = useState<string>('');
  const [tomorrowDateStr, setTomorrowDateStr] = useState<string>('');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('showme_sound_enabled') !== '0';
    } catch {
      return true;
    }
  });
  const prevPendingCountRef = useRef<number | null>(null);
  const showSettingsModalRef = useRef<boolean>(false);
  const syncingRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const initialAuthCheckedRef = useRef<boolean>(false);
  const llmTestResultRef = useRef<HTMLDivElement | null>(null);

  showSettingsModalRef.current = showSettingsModal;

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, 4200);
  }, []);

  const pendingReviewCount = useMemo(
    () => microTasks.filter((t) => t.status === 'reviewing').length,
    [microTasks]
  );

  const playNotificationChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [660, 880];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.13);
        gain.gain.setValueAtTime(0.001, now + i * 0.13);
        gain.gain.exponentialRampToValueAtTime(0.09, now + i * 0.13 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.13 + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.13);
        osc.stop(now + i * 0.13 + 0.2);
      });
      window.setTimeout(() => ctx.close().catch(() => {}), 600);
    } catch {
      // ignore audio autoplay restriction
    }
  }, []);

  const toggleSoundEnabled = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('showme_sound_enabled', next ? '1' : '0');
      } catch {
        // ignore
      }
      if (next) playNotificationChime();
      return next;
    });
  };

  useEffect(() => {
    if (!currentAdmin) {
      document.title = 'ShowMe 运营工作台';
      prevPendingCountRef.current = null;
      return;
    }
    document.title =
      pendingReviewCount > 0
        ? `(${pendingReviewCount} 待审核) ShowMe 工作台`
        : 'ShowMe 任务派发与审核工作台';

    if (prevPendingCountRef.current !== null && pendingReviewCount > prevPendingCountRef.current) {
      if (soundEnabled) {
        playNotificationChime();
      }
      notify(`有 ${pendingReviewCount - prevPendingCountRef.current} 条新提交进入待审核队列`);
    }
    prevPendingCountRef.current = pendingReviewCount;
  }, [currentAdmin, pendingReviewCount, soundEnabled, playNotificationChime, notify]);

  const applyBootstrapData = useCallback(
    (data: Awaited<ReturnType<typeof api.bootstrap>>, options?: { preserveSettings?: boolean }) => {
      if (data.todayDateStr) setTodayDateStr(data.todayDateStr);
      if (data.tomorrowDateStr) setTomorrowDateStr(data.tomorrowDateStr);
      if (data.currentAdmin) setCurrentAdmin(data.currentAdmin);
      if (Array.isArray(data.adminUsers)) setAdminUsers(data.adminUsers);
      if (typeof data.reviewLearningSampleCount === 'number') {
        setReviewLearningSampleCount(data.reviewLearningSampleCount);
      }
      setOrganizations(data.organizations || []);
      setCreators(data.creators || []);
      setMicroTasks(data.microTasks || []);
      setXhsPosts(data.xhsPosts || []);
      if (data.knowledgeBase) setKnowledgeBase(data.knowledgeBase);
      const shouldPreserveSettings = Boolean(
        options?.preserveSettings && showSettingsModalRef.current
      );
      if (!shouldPreserveSettings) {
        if (data.llmConfig) setLlmConfig(data.llmConfig);
        if (data.integrationConfig) setIntegrationConfig(data.integrationConfig);
        if (data.wecomAppConfig) setWecomAppConfig(data.wecomAppConfig);
      }
      if (data.localAsrStatus !== undefined) {
        setLocalAsrStatus(data.localAsrStatus);
      }

      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      setLastSyncedAt(`${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`);
    },
    []
  );

  const refreshBootstrap = useCallback(
    async (showToast = false) => {
      if (!showToast && syncingRef.current) return;
      syncingRef.current = true;
      try {
        const data = await api.bootstrap();
        applyBootstrapData(data, { preserveSettings: !showToast });
        if (showToast) notify('已同步最新博主提交与审批状态');
      } catch (err: any) {
        if (showToast) notify(`同步失败：${err?.message || '请稍后重试'}`);
      } finally {
        syncingRef.current = false;
      }
    },
    [applyBootstrapData, notify]
  );

  // Initial auth check on load (deduplicated under React StrictMode)
  useEffect(() => {
    if (initialAuthCheckedRef.current) return;
    initialAuthCheckedRef.current = true;
    const token = getAdminToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    api
      .bootstrap()
      .then((data) => {
        applyBootstrapData(data);
      })
      .catch(() => {
        clearAdminToken();
        setCurrentAdmin(null);
      })
      .finally(() => setCheckingAuth(false));
  }, [applyBootstrapData]);

  useEffect(() => {
    if (llmTestResult && llmTestResultRef.current) {
      llmTestResultRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [llmTestResult]);

  // Auto-logout on 401
  useEffect(() => {
    const onUnauthorized = () => {
      setCurrentAdmin(null);
      notify('登录态已失效，请重新登录运营工作台');
    };
    window.addEventListener('showme:unauthorized', onUnauthorized);
    return () => window.removeEventListener('showme:unauthorized', onUnauthorized);
  }, [notify]);

  // 5-second silent auto-refresh when logged in
  useEffect(() => {
    if (!currentAdmin) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshBootstrap(false);
      }
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshBootstrap(false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [currentAdmin, refreshBootstrap]);

  const handleLoginSuccess = async (adminUser: AdminUser) => {
    setCurrentAdmin(adminUser);
    setCheckingAuth(true);
    try {
      await refreshBootstrap(false);
      notify(`欢迎回来，${adminUser.displayName}`);
    } finally {
      setCheckingAuth(false);
    }
  };

  const handleLogout = () => {
    clearAdminToken();
    setCurrentAdmin(null);
    setShowSettingsModal(false);
  };

  const handleSaveApiSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const [llmRes, intRes, wecomRes] = await Promise.all([
        api.saveLlmConfig(llmConfig),
        api.saveIntegrationConfig(integrationConfig),
        api.saveWecomAppConfig(wecomAppConfig),
      ]);
      setLlmConfig(llmRes.llmConfig);
      setIntegrationConfig(intRes.integrationConfig);
      setWecomAppConfig(wecomRes.wecomAppConfig);
      setShowSettingsModal(false);
      notify('系统高级配置（模型 / JustOneAPI / 企微通讯录）已保存');
    } catch (err: any) {
      notify(err?.message || '保存配置失败');
    } finally {
      setSavingSettings(false);
    }
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F5F6F8] text-[#616773] text-sm">
        正在载入 ShowMe 任务派发与审核工作台...
      </div>
    );
  }

  if (!currentAdmin) {
    return (
      <>
        <AdminLogin onSuccess={handleLoginSuccess} />
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 bg-[#111315] text-white px-4 py-2.5 rounded-xl shadow-lg text-[13px] flex items-center gap-2.5 max-w-md">
            <CheckCircle2 className="w-4 h-4 text-[#E62E2D] shrink-0" />
            <span className="leading-snug">{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="关闭提示"
              className="text-white/60 hover:text-white ml-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F6F8]">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-[var(--line)]">
        <div className="ts-wrap h-[64px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold tracking-tight text-[#111315] flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#E62E2D]" />
              ShowMe
            </span>
            <span className="hidden sm:inline-block h-4 w-[1px] bg-[var(--line)]" />
            <span className="text-[13px] font-medium text-[#3A3F47] hidden sm:inline">
              {currentAdmin.role === 'org_manager' ? '机构主理人专属看板' : '任务派发与审核工作台'}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="text-[12px] px-2.5 py-1 rounded-full bg-[#F5F6F8] text-[#3A3F47] border border-[var(--line)]">
              {currentAdmin.role === 'org_manager' ? '机构主理人：' : '当前审核员：'}
              <strong className="text-[#111315]">{currentAdmin.displayName}</strong>
            </span>
            {currentAdmin.role !== 'org_manager' && (
              <button
                type="button"
                onClick={toggleSoundEnabled}
                title={soundEnabled ? '新待审提示音：已开启（点击静音）' : '新待审提示音：已静音（点击开启）'}
                className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
              >
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-[#15803D]" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-[#9CA3AF]" />
                )}
                <span className="hidden md:inline">{soundEnabled ? '提示音开' : '已静音'}</span>
              </button>
            )}
            {currentAdmin.role === 'super_admin' && (
              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                className="ts-btn-secondary px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">语音 / 模型配置</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="ts-btn-secondary px-2.5 py-1.5 text-[12px] text-[#616773] hover:text-[#DC2626] inline-flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              退出
            </button>
          </div>
        </div>
      </header>

      <main className="ts-wrap py-6 flex-1 w-full">
        {currentAdmin.role === 'org_manager' ? (
          <OrgManagerPortal
            currentAdmin={currentAdmin}
            organizations={organizations}
            creators={creators}
            microTasks={microTasks}
            xhsPosts={xhsPosts}
            todayDateStr={todayDateStr}
            lastSyncedAt={lastSyncedAt}
            onOrganizationsChange={setOrganizations}
            onCreatorsChange={setCreators}
            onRefresh={() => refreshBootstrap(true)}
            onNotify={notify}
          />
        ) : (
          <TaskOpsStudio
            organizations={organizations}
            creators={creators}
            microTasks={microTasks}
            xhsPosts={xhsPosts}
            adminUsers={adminUsers}
            currentAdmin={currentAdmin}
            reviewLearningSampleCount={reviewLearningSampleCount}
            todayDateStr={todayDateStr}
            tomorrowDateStr={tomorrowDateStr}
            onMicroTasksChange={setMicroTasks}
            onXhsPostsChange={setXhsPosts}
            onCreatorsChange={setCreators}
            onOrganizationsChange={setOrganizations}
            knowledgeBase={knowledgeBase}
            onKnowledgeBaseChange={setKnowledgeBase}
            onAdminUsersChange={setAdminUsers}
            onLearningSampleCountChange={setReviewLearningSampleCount}
            onRefresh={() => refreshBootstrap(true)}
            lastSyncedAt={lastSyncedAt}
            onNotify={notify}
          />
        )}
      </main>

      {/* Super Admin 3-Tab Settings Modal */}
      {showSettingsModal && currentAdmin.role === 'super_admin' && (
        <div
          onClick={() => setShowSettingsModal(false)}
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveApiSettings}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-[var(--line)] shadow-xl max-w-xl w-full max-h-[86vh] flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--line)] shrink-0">
              <div>
                <h3 className="text-[16px] font-semibold text-[#111315]">
                  系统高级配置（仅主管理员可见）
                </h3>
                <p className="text-[12px] text-[#616773] mt-0.5">
                  分模块配置 AI 大模型、小红书诊断与语音转写、企业微信通道
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="text-[#616773] hover:text-[#111315] p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 pt-3 pb-2 border-b border-[var(--line)] bg-[#F9FAFB] flex gap-2 shrink-0">
              {[
                { key: 'llm' as const, label: 'AI 大模型' },
                { key: 'xhs_asr' as const, label: '小红书与语音' },
                { key: 'wecom' as const, label: '企微通道' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSettingsTab(t.key)}
                  className={`px-3.5 py-1.5 rounded-lg text-[12px] font-medium cursor-pointer transition-colors ${
                    settingsTab === t.key
                      ? 'bg-[#111315] text-white'
                      : 'bg-white text-[#616773] border border-[var(--line)] hover:text-[#111315]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              {settingsTab === 'llm' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[#111315]">
                      双模型自动容灾（OpenRouter / Gemini 主 → DeepSeek V4 Pro 兜底）
                    </span>
                    <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={llmConfig.enabled}
                        onChange={(e) => setLlmConfig((p) => ({ ...p, enabled: e.target.checked }))}
                      />
                      启用日常 AI（派单 / 审稿 / 改写）
                    </label>
                  </div>

                  <label className="flex items-center gap-2 rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-[12px] text-[#3A3F47] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(llmConfig.enableBlueprintLlm)}
                      onChange={(e) =>
                        setLlmConfig((p) => ({ ...p, enableBlueprintLlm: e.target.checked }))
                      }
                    />
                    <span>新号蓝图 / 老号诊断启用 AI 润色（默认关闭，仅走本地规则与人工编辑省 Token）</span>
                  </label>

                  <div className="rounded-xl bg-[#F5F6F8] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <span className="font-semibold text-[#111315]">
                        主模型：OpenRouter BYOK（Gemini Helium Latest）
                      </span>
                      <span className="text-[#616773]">
                        {llmConfig.hasGeminiApiKey
                          ? '已配置密钥（15s 超时自动降级）'
                          : '未配置（暂直走 DeepSeek 兜底）'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#616773] leading-relaxed">
                      建议在 OpenRouter 绑定 Google Vertex AI BYOK（消耗 GCP $300 + $40/月赠金）并关闭公共余额回退。固定版本可填 <code className="font-mono">google/gemini-helium</code>。
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">OpenRouter / Gemini Base URL</label>
                        <input
                          value={llmConfig.geminiBaseUrl || 'https://openrouter.ai/api/v1'}
                          onChange={(e) =>
                            setLlmConfig((p) => ({ ...p, geminiBaseUrl: e.target.value }))
                          }
                          placeholder="https://openrouter.ai/api/v1"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">主模型 ID</label>
                        <input
                          value={llmConfig.geminiModel || '~google/gemini-helium-latest'}
                          onChange={(e) => setLlmConfig((p) => ({ ...p, geminiModel: e.target.value }))}
                          placeholder="~google/gemini-helium-latest"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#616773] mb-1">OpenRouter / Gemini API Key</label>
                      <div className="relative">
                        <input
                          type={visibleSecrets.gemini ? 'text' : 'password'}
                          value={llmConfig.geminiApiKey || ''}
                          onChange={(e) => setLlmConfig((p) => ({ ...p, geminiApiKey: e.target.value }))}
                          placeholder={
                            llmConfig.hasGeminiApiKey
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
                          {visibleSecrets.gemini ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#F5F6F8] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <span className="font-semibold text-[#111315]">
                        自动降级兜底模型：DeepSeek V4 Pro（官网国内直连）
                      </span>
                      <span
                        className={
                          llmConfig.hasApiKey ? 'text-[#15803D] font-medium' : 'text-[#616773]'
                        }
                      >
                        {llmConfig.hasApiKey ? '已配置（国内直连兜底）' : '未配置'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">兜底 API Base URL</label>
                        <input
                          value={llmConfig.baseUrl}
                          onChange={(e) => setLlmConfig((p) => ({ ...p, baseUrl: e.target.value }))}
                          placeholder="https://api.deepseek.com/v1"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">兜底模型名</label>
                        <input
                          value={llmConfig.model}
                          onChange={(e) => setLlmConfig((p) => ({ ...p, model: e.target.value }))}
                          placeholder="deepseek-v4-pro"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#616773] mb-1">DeepSeek API Key</label>
                      <div className="relative">
                        <input
                          type={visibleSecrets.deepseek ? 'text' : 'password'}
                          value={llmConfig.apiKey}
                          onChange={(e) => setLlmConfig((p) => ({ ...p, apiKey: e.target.value }))}
                          placeholder={
                            llmConfig.hasApiKey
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
                          {visibleSecrets.deepseek ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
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
                            const res = await api.testLlmConfig(llmConfig);
                            setLlmTestResult(res.result);
                          } catch (err: any) {
                            notify(err?.message || '连通性测试失败');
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
                                : 'bg-[#F5F6F8] text-[#616773]'
                          }`}
                        >
                          <div className="font-semibold">
                            主模型：{llmTestResult.primary.ok ? `已连通 (${llmTestResult.primary.latencyMs}ms)` : llmTestResult.primary.configured ? '连接失败' : '未配置'}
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
                                : 'bg-[#F5F6F8] text-[#616773]'
                          }`}
                        >
                          <div className="font-semibold">
                            兜底：{llmTestResult.fallback.ok ? `已连通 (${llmTestResult.fallback.latencyMs}ms)` : llmTestResult.fallback.configured ? '连接失败' : '未配置'}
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

              {settingsTab === 'xhs_asr' && (
                <div className="space-y-4">
                  <div className="rounded-xl bg-[#F5F6F8] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-[#111315]">
                        小红书老号抓取诊断（JustOneAPI）
                      </span>
                      <span className="text-[11px] text-[#616773]">
                        {integrationConfig.hasJustOneApiToken ? '已配置密钥' : '未配置'}
                      </span>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#616773] mb-1">服务地址 Base URL</label>
                      <input
                        value={integrationConfig.justOneApiBaseUrl || 'https://api.justoneapi.com'}
                        onChange={(e) =>
                          setIntegrationConfig((p) => ({ ...p, justOneApiBaseUrl: e.target.value }))
                        }
                        placeholder="https://api.justoneapi.com"
                        className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#616773] mb-1">JustOneAPI Token</label>
                      <div className="relative">
                        <input
                          type={visibleSecrets.justone ? 'text' : 'password'}
                          value={integrationConfig.justOneApiToken || ''}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({ ...p, justOneApiToken: e.target.value }))
                          }
                          placeholder={
                            integrationConfig.hasJustOneApiToken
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
                          {visibleSecrets.justone ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#F5F6F8] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-[#111315]">
                        后端语音转写 ASR（优先外部 Whisper，默认走本机离线 SenseVoice）
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={integrationConfig.asrEnabled}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({ ...p, asrEnabled: e.target.checked }))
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
                        ? '本机离线语音模型（SenseVoice int8）已就绪，无需配置云端 Key 即可自动转写，且不消耗 Gemini / OpenRouter 额度。'
                        : '本机离线语音模型未就绪（可配置外部 Whisper 接口或完成 /opt/showme-asr 模型安装）。'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">ASR API Base URL</label>
                        <input
                          value={integrationConfig.asrBaseUrl}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({ ...p, asrBaseUrl: e.target.value }))
                          }
                          placeholder="https://api.openai.com/v1"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">ASR 模型名</label>
                        <input
                          value={integrationConfig.asrModel}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({ ...p, asrModel: e.target.value }))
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
                          value={integrationConfig.asrApiKey}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({ ...p, asrApiKey: e.target.value }))
                          }
                          placeholder={
                            integrationConfig.hasAsrApiKey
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
                          {visibleSecrets.asr ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {settingsTab === 'wecom' && (
                <div className="rounded-xl bg-[#F5F6F8] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#111315]">
                      企业微信零绑定码通知（通讯录同步 + 微信插件码）
                    </span>
                    <span className="text-[11px] text-[#616773]">
                      {wecomAppConfig.hasContactsSecret ? '已配通讯录密钥' : '可选配'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#616773] mb-1">通讯录同步 Secret</label>
                      <div className="relative">
                        <input
                          type={visibleSecrets.wecom ? 'text' : 'password'}
                          value={wecomAppConfig.contactsSecret || ''}
                          onChange={(e) =>
                            setWecomAppConfig((p) => ({ ...p, contactsSecret: e.target.value }))
                          }
                          placeholder={
                            wecomAppConfig.hasContactsSecret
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
                          {visibleSecrets.wecom ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#616773] mb-1">博主部门 ID</label>
                      <input
                        type="number"
                        min={1}
                        value={wecomAppConfig.creatorDeptId || 1}
                        onChange={(e) =>
                          setWecomAppConfig((p) => ({
                            ...p,
                            creatorDeptId: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                        placeholder="默认 1"
                        className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#616773] mb-1">
                      企业微信「微信插件」关注二维码图片 URL
                    </label>
                    <input
                      value={wecomAppConfig.pluginQrUrl || ''}
                      onChange={(e) =>
                        setWecomAppConfig((p) => ({ ...p, pluginQrUrl: e.target.value }))
                      }
                      placeholder="https://...（博主扫码免输绑定码）"
                      className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 px-6 py-3.5 border-t border-[var(--line)] bg-white shrink-0">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="ts-btn-secondary px-4 py-2 text-[13px] cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={savingSettings}
                className="ts-btn-accent px-5 py-2 text-[13px] cursor-pointer"
              >
                {savingSettings ? '保存中...' : '保存配置'}
              </button>
            </div>
          </form>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#111315] text-white px-4 py-2.5 rounded-xl shadow-lg text-[13px] flex items-center gap-2.5 max-w-md">
          <CheckCircle2 className="w-4 h-4 text-[#E62E2D] shrink-0" />
          <span className="leading-snug">{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="关闭提示"
            className="text-white/60 hover:text-white ml-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
