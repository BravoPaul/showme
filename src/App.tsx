import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, X } from 'lucide-react';
import {
  AccountGeneCard,
  AdCampaign,
  AdminUser,
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  ExternalViralItem,
  ForbiddenWordRule,
  IntegrationConfig,
  LlmConfig,
  LlmProviderTestResult,
  LocalAsrStatus,
  MicroTask,
  OperatorKnowledgeBase,
  Organization,
  SkuAsset,
  WecomAppConfig,
} from './types';
import {
  api,
  clearAdminToken,
  detectWebPortal,
  getAdminToken,
  handoffTokenToPortal,
  WebPortalKind,
} from './api';
import { AdminLogin } from './components/AdminLogin';
import { OrgManagerPortal } from './components/OrgManagerPortal';
import { TaskOpsStudio } from './components/TaskOpsStudio';
import { ClientPostPreviewPage } from './components/ClientPostPreviewPage';
import { ForbiddenWordsManager } from './components/ops/ForbiddenWordsManager';

export default function App() {
  const previewMatch =
    typeof window !== 'undefined'
      ? /^\/preview\/([^/]+)$/.exec(window.location.pathname)
      : null;
  if (previewMatch) {
    return <ClientPostPreviewPage shareToken={decodeURIComponent(previewMatch[1])} />;
  }
  return <AdminApp />;
}

function AdminApp() {
  const [activePortal] = useState<WebPortalKind>(() => detectWebPortal());
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [currentAdmin, setCurrentAdmin] = useState<AdminUser | null>(null);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [reviewLearningSampleCount, setReviewLearningSampleCount] = useState(0);

  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [creators, setCreators] = useState<CreatorProfile[]>([]);
  const [microTasks, setMicroTasks] = useState<MicroTask[]>([]);
  const [xhsPosts, setXhsPosts] = useState<DailyXhsPost[]>([]);
  const [contentTopics, setContentTopics] = useState<ContentTopic[]>([]);
  const [adCampaigns, setAdCampaigns] = useState<AdCampaign[]>([]);
  const [externalViralPool, setExternalViralPool] = useState<ExternalViralItem[]>([]);
  const [forbiddenWordRules, setForbiddenWordRules] = useState<ForbiddenWordRule[]>([]);
  const [geneCards, setGeneCards] = useState<AccountGeneCard[]>([]);
  const [skuAssets, setSkuAssets] = useState<SkuAsset[]>([]);
  const [testingImageGen, setTestingImageGen] = useState(false);
  const [imageGenTestResult, setImageGenTestResult] = useState<string>('');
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
    justOneBatchEnabled: false,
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
    contactQrUrl: '',
    showMpBindCard: true,
    mpBindTitle: '添加专属内容官，进度随时同步',
    mpBindDesc: '关联手机号并长按识别专属顾问企业微信二维码，笔记就绪与调整建议随时沟通',
    mpBindButtonText: '点开二维码长按 1 秒添加专属顾问',
  });

  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'llm' | 'xhs_asr' | 'wecom' | 'forbidden_words'>('llm');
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
    () =>
      microTasks.filter(
        (t) => t.status === 'reviewing' && t.taskKind !== 'persona_discovery'
      ).length,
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
    const portalLabel =
      activePortal === 'admin'
        ? 'ShowMe 平台管理后台'
        : activePortal === 'org'
          ? 'ShowMe 机构主理人看板'
          : 'ShowMe 机构运营工作台';
    if (!currentAdmin) {
      document.title = portalLabel;
      prevPendingCountRef.current = null;
      return;
    }
    document.title =
      activePortal !== 'org' && pendingReviewCount > 0
        ? `(${pendingReviewCount} 待审核) ${portalLabel}`
        : portalLabel;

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
      if (Array.isArray(data.contentTopics)) setContentTopics(data.contentTopics);
      if (Array.isArray(data.adCampaigns)) setAdCampaigns(data.adCampaigns);
      if (Array.isArray(data.externalViralPool)) setExternalViralPool(data.externalViralPool);
      if (Array.isArray(data.forbiddenWordRules)) setForbiddenWordRules(data.forbiddenWordRules);
      if (Array.isArray(data.geneCards)) setGeneCards(data.geneCards);
      if (Array.isArray(data.skuAssets)) setSkuAssets(data.skuAssets);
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
    const token = getAdminToken(activePortal);
    if (!token) {
      if (window.location.pathname === '/') {
        window.history.replaceState(null, '', '/ops');
      }
      setCheckingAuth(false);
      return;
    }
    api
      .bootstrap()
      .then((data) => {
        applyBootstrapData(data);
        const user = data.currentAdmin;
        if (window.location.pathname === '/' && user) {
          const dest: WebPortalKind =
            user.role === 'super_admin'
              ? 'admin'
              : user.role === 'org_manager' && !user.canOperateWorkspace
                ? 'org'
                : 'ops';
          handoffTokenToPortal(dest);
          window.history.replaceState(null, '', `/${dest}`);
        }
      })
      .catch(() => {
        clearAdminToken(activePortal);
        setCurrentAdmin(null);
      })
      .finally(() => setCheckingAuth(false));
  }, [activePortal, applyBootstrapData]);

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
      const data = await api.bootstrap();
      applyBootstrapData(data);
      const user = data.currentAdmin || adminUser;
      const isMcnDual =
        user.role === 'org_manager' &&
        Boolean(user.canOperateWorkspace) &&
        (data.organizations || []).some((o) => o.orgType === 'mcn');
      if (activePortal === 'admin' && user.role !== 'super_admin') {
        const dest: WebPortalKind =
          user.role === 'operator' || isMcnDual ? 'ops' : 'org';
        handoffTokenToPortal(dest);
        window.location.replace(`/${dest}`);
        return;
      }
      if (activePortal === 'ops' && user.role === 'org_manager' && !isMcnDual) {
        handoffTokenToPortal('org');
        window.location.replace('/org');
        return;
      }
      if (activePortal === 'org' && user.role === 'operator') {
        handoffTokenToPortal('ops');
        window.location.replace('/ops');
        return;
      }
      if (window.location.pathname === '/') {
        const dest: WebPortalKind =
          user.role === 'super_admin'
            ? 'admin'
            : user.role === 'org_manager' && !isMcnDual
              ? 'org'
              : 'ops';
        handoffTokenToPortal(dest);
        window.location.replace(`/${dest}`);
        return;
      }
      notify(`欢迎回来，${user.displayName}`);
    } finally {
      setCheckingAuth(false);
    }
  };

  const handleLogout = () => {
    clearAdminToken(activePortal);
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
      <div className="min-h-screen flex items-center justify-center bg-[#F3F5F8] text-[#475569] text-[13px]">
        正在载入 ShowMe 工作台...
      </div>
    );
  }

  if (!currentAdmin) {
    return (
      <>
        <AdminLogin portal={activePortal} onSuccess={handleLoginSuccess} />
        {toast && (
          <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[60] pointer-events-none max-w-md w-[calc(100%-2rem)] flex justify-center">
            <div className="pointer-events-auto bg-[#0F172A] text-white px-4 py-2.5 rounded-[8px] border border-white/10 shadow-lg text-[12.5px] flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#E11D48] shrink-0" />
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
          </div>
        )}
      </>
    );
  }

  const isOrgManager = currentAdmin.role === 'org_manager';
  const canEnterOpsWorkspace = Boolean(
    isOrgManager &&
      currentAdmin.canOperateWorkspace &&
      organizations.some((o) => o.orgType === 'mcn')
  );
  const effectivePortal: WebPortalKind =
    activePortal === 'admin'
      ? currentAdmin.role === 'super_admin'
        ? 'admin'
        : currentAdmin.role === 'operator' || canEnterOpsWorkspace
          ? 'ops'
          : 'org'
      : activePortal === 'org'
        ? currentAdmin.role === 'operator'
          ? 'ops'
          : 'org'
        : isOrgManager && !canEnterOpsWorkspace
          ? 'org'
          : 'ops';
  const showWarmBossPortal = effectivePortal === 'org';

  return (
    <div
      data-theme={showWarmBossPortal ? 'warm' : undefined}
      className={
        showWarmBossPortal
          ? 'min-h-screen flex flex-col bg-[#FCF8F2] text-[#2B211B]'
          : 'min-h-screen flex bg-[#F3F5F8] text-[#0F172A]'
      }
    >
      {showWarmBossPortal ? (
        <OrgManagerPortal
          currentAdmin={currentAdmin}
          organizations={organizations}
          creators={creators}
          microTasks={microTasks}
          xhsPosts={xhsPosts}
          contentTopics={contentTopics}
          adCampaigns={adCampaigns}
          todayDateStr={todayDateStr}
          lastSyncedAt={lastSyncedAt}
          canEnterOpsWorkspace={canEnterOpsWorkspace || currentAdmin.role === 'super_admin'}
          onEnterOpsWorkspace={() => {
            handoffTokenToPortal('ops');
            window.location.assign('/ops');
          }}
          onOrganizationsChange={setOrganizations}
          onCreatorsChange={setCreators}
          onRefresh={() => refreshBootstrap(true)}
          onLogout={handleLogout}
          onNotify={notify}
        />
      ) : (
        <TaskOpsStudio
          organizations={organizations}
          creators={creators}
          microTasks={microTasks}
          xhsPosts={xhsPosts}
          contentTopics={contentTopics}
          adCampaigns={adCampaigns}
          externalViralPool={externalViralPool}
          adminUsers={adminUsers}
          currentAdmin={currentAdmin}
          reviewLearningSampleCount={reviewLearningSampleCount}
          todayDateStr={todayDateStr}
          tomorrowDateStr={tomorrowDateStr}
          onMicroTasksChange={setMicroTasks}
          onXhsPostsChange={setXhsPosts}
          onContentTopicsChange={setContentTopics}
          onAdCampaignsChange={setAdCampaigns}
          onExternalViralPoolChange={setExternalViralPool}
          onCreatorsChange={setCreators}
          onOrganizationsChange={setOrganizations}
          knowledgeBase={knowledgeBase}
          onKnowledgeBaseChange={setKnowledgeBase}
          onAdminUsersChange={setAdminUsers}
          onLearningSampleCountChange={setReviewLearningSampleCount}
          forbiddenWordRules={forbiddenWordRules}
          onForbiddenWordRulesChange={setForbiddenWordRules}
          geneCards={geneCards}
          skuAssets={skuAssets}
          onSkuAssetsChange={setSkuAssets}
          onRefresh={() => refreshBootstrap(true)}
          lastSyncedAt={lastSyncedAt}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSoundEnabled}
          onOpenSettings={
            currentAdmin.role === 'super_admin' ? () => setShowSettingsModal(true) : undefined
          }
          onBackToOrgPortal={
            canEnterOpsWorkspace || currentAdmin.role === 'super_admin'
              ? () => {
                  handoffTokenToPortal('org');
                  window.location.assign('/org');
                }
              : undefined
          }
          onLogout={handleLogout}
          onNotify={notify}
        />
      )}

      {/* Super Admin 3-Tab Settings Modal (Direction C) */}
      {showSettingsModal && currentAdmin.role === 'super_admin' && (
        <div
          onClick={() => setShowSettingsModal(false)}
          className="fixed inset-0 z-50 bg-[#0F172A]/45 modal-backdrop-contain flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveApiSettings}
            onClick={(e) => e.stopPropagation()}
            className={`bg-white rounded-[10px] border border-[#E2E8F0] shadow-xl ${
              settingsTab === 'forbidden_words' ? 'max-w-3xl' : 'max-w-xl'
            } w-full max-h-[86vh] flex flex-col overflow-hidden modal-panel-contain`}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E8F0] shrink-0">
              <div>
                <h3 className="text-[15px] font-bold text-[#0F172A]">
                  系统高级配置（仅主管理员可见）
                </h3>
                <p className="text-[12px] text-[#475569] mt-0.5">
                  分模块配置 AI 大模型、小红书诊断与语音转写、企业微信通道
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                aria-label="关闭配置"
                className="text-[#475569] hover:text-[#0F172A] p-1 rounded-[4px] hover:bg-[#F3F5F8] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-2 border-b border-[#E2E8F0] bg-[#F3F5F8] flex gap-1.5 shrink-0">
              {[
                { key: 'llm' as const, label: 'AI 大模型' },
                { key: 'xhs_asr' as const, label: '小红书与语音' },
                { key: 'wecom' as const, label: '企微通道' },
                { key: 'forbidden_words' as const, label: '违禁词词表' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSettingsTab(t.key)}
                  className={`px-3 py-1.5 rounded-[5px] text-[12px] font-semibold cursor-pointer transition-colors ${
                    settingsTab === t.key
                      ? 'bg-[#0F172A] text-white'
                      : 'bg-white text-[#475569] border border-[#E2E8F0] hover:text-[#0F172A]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto thin-scroll px-5 py-4 space-y-4">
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

                  <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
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

                  <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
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
                                : 'bg-[#F3F5F8] text-[#475569]'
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
                                : 'bg-[#F3F5F8] text-[#475569]'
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
                  <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#111315]">
                        小红书老号抓取诊断（JustOneAPI）
                      </span>
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#3A3F47] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(integrationConfig.justOneBatchEnabled)}
                            onChange={(e) =>
                              setIntegrationConfig((p) => ({
                                ...p,
                                justOneBatchEnabled: e.target.checked,
                              }))
                            }
                          />
                          启用批量/定时抓取
                        </label>
                        <span className="text-[11px] text-[#616773]">
                          {integrationConfig.hasJustOneApiToken ? '已配置密钥' : '未配置'}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-[#616773] leading-relaxed">
                      默认关闭（账号/对标/关键词改读 T+1 本地缓存，零额度消耗）；单篇小红书链接对标模仿不受影响，未命中本地缓存时仍可按需实时拉取。
                    </p>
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

                  <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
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
                        ? '本机离线语音模型已就绪，无需配置云端 Key 即可自动转写，且不消耗 Gemini / OpenRouter 额度。'
                        : '本机离线语音转写模型尚未就绪（可联系运维启用离线转写，或在此配置外部 Whisper 接口；未配置时审单页可直接 1.0x 试听原声）。'}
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

                  <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-semibold text-[#111315]">
                        AI 生图兜底通道（OpenAI 兼容 Images API）
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-[12px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(integrationConfig.imageGenEnabled)}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({
                              ...p,
                              imageGenEnabled: e.target.checked,
                            }))
                          }
                        />
                        启用
                      </label>
                    </div>
                    <p className="text-[11px] text-[#616773]">
                      仅用于非商单且无实拍图时的氛围/漫画兜底（图面绝不印「AI 生图」水印，仅审核台外侧显示黄标提醒）
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">Base URL</label>
                        <input
                          value={integrationConfig.imageGenBaseUrl || 'https://api.pytn.blog/v1'}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({ ...p, imageGenBaseUrl: e.target.value }))
                          }
                          placeholder="https://api.pytn.blog/v1"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#616773] mb-1">模型名</label>
                        <input
                          value={integrationConfig.imageGenModel || 'gpt-image-2.5-sunburst'}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({ ...p, imageGenModel: e.target.value }))
                          }
                          placeholder="gpt-image-2.5-sunburst"
                          className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="relative flex-1 min-w-[200px]">
                        <label className="block text-[11px] text-[#616773] mb-1">API Key</label>
                        <input
                          type={visibleSecrets.imgGen ? 'text' : 'password'}
                          value={integrationConfig.imageGenApiKey || ''}
                          onChange={(e) =>
                            setIntegrationConfig((p) => ({ ...p, imageGenApiKey: e.target.value }))
                          }
                          placeholder={
                            integrationConfig.hasImageGenApiKey
                              ? '已配置（保持星号不覆盖）'
                              : '粘贴 AI 生图 API Key'
                          }
                          className="ts-input w-full pl-3 pr-9 py-1.5 text-[12px] bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setVisibleSecrets((p) => ({ ...p, imgGen: !p.imgGen }))}
                          className="absolute right-2.5 bottom-2 text-[#9CA3AF] hover:text-[#3A3F47] cursor-pointer"
                        >
                          {visibleSecrets.imgGen ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={testingImageGen}
                        onClick={async () => {
                          setTestingImageGen(true);
                          setImageGenTestResult('');
                          try {
                            const r = await api.testImageGenConfig({
                              imageGenBaseUrl: integrationConfig.imageGenBaseUrl,
                              imageGenModel: integrationConfig.imageGenModel,
                              imageGenApiKey: integrationConfig.imageGenApiKey,
                            });
                            setImageGenTestResult(
                              r.ok
                                ? `连通成功（${r.model} · ${r.latencyMs}ms）`
                                : `失败：${r.error || '未知错误'}`
                            );
                          } catch (err: any) {
                            setImageGenTestResult(`失败：${err?.message || '请求异常'}`);
                          } finally {
                            setTestingImageGen(false);
                          }
                        }}
                        className="ts-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
                      >
                        {testingImageGen ? '测试中…' : '测试生图连接'}
                      </button>
                    </div>
                    {imageGenTestResult && (
                      <div className="text-[11px] text-[#334155]">{imageGenTestResult}</div>
                    )}
                  </div>
                </div>
              )}

              {settingsTab === 'wecom' && (
                <div className="rounded-[8px] bg-[#F3F5F8] border border-[#E2E8F0] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#111315]">
                      专属顾问好友码 + 企微通知配置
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
                  <div className="space-y-2.5 pt-2 border-t border-[var(--line)]">
                    <label className="flex items-center gap-2 text-[12px] font-medium text-[#0F172A] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={wecomAppConfig.showMpBindCard !== false}
                        onChange={(e) =>
                          setWecomAppConfig((p) => ({ ...p, showMpBindCard: e.target.checked }))
                        }
                      />
                      在小程序端展示「添加专属顾问微信」卡片（提审期间可先关闭，过审后一键开启）
                    </label>
                    {wecomAppConfig.showMpBindCard !== false &&
                      !(wecomAppConfig.contactQrUrl || wecomAppConfig.pluginQrUrl) && (
                        <div className="text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-2.5 py-1.5">
                          当前已勾选展示卡片，但尚未上传二维码，小程序端将暂不显示该卡片。
                        </div>
                      )}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-[11px] text-[#616773]">
                          专属顾问企业微信好友码（联系我 / 个人对外名片二维码）
                        </label>
                        <div className="flex items-center gap-3">
                          {(wecomAppConfig.contactQrUrl || wecomAppConfig.pluginQrUrl) && (
                            <button
                              type="button"
                              className="text-[11px] text-[#616773] hover:text-[#BE123C] cursor-pointer"
                              onClick={() =>
                                setWecomAppConfig((p) => ({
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
                                  setWecomAppConfig(res.wecomAppConfig);
                                  notify('已上传并更新企业微信好友二维码');
                                } catch (err: any) {
                                  notify(err?.message || '上传二维码失败');
                                }
                              }}
                            />
                          </label>
                        </div>
                      </div>
                      <input
                        value={wecomAppConfig.contactQrUrl || wecomAppConfig.pluginQrUrl || ''}
                        onChange={(e) =>
                          setWecomAppConfig((p) => ({
                            ...p,
                            contactQrUrl: e.target.value,
                            pluginQrUrl: e.target.value,
                          }))
                        }
                        placeholder="https://... 或点击右上角上传企业微信好友码"
                        className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                      />
                      <div className="mt-1.5 text-[11px] text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-2.5 py-1.5">
                        请上传企微「客户联系 → 联系我」或顾问 App「我 → 二维码名片」好友码；切勿上传「我的企业 → 微信插件」企业关注码（扫后者会进入「进入企业」工作台，无法直接加好友）。
                      </div>
                      {(wecomAppConfig.contactQrUrl || wecomAppConfig.pluginQrUrl) && (
                        <div className="mt-2 flex items-center gap-3">
                          <img
                            src={wecomAppConfig.contactQrUrl || wecomAppConfig.pluginQrUrl}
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
                        小程序绑定卡片标题（后端动态下发，无需重新发版）
                      </label>
                      <input
                        value={wecomAppConfig.mpBindTitle || ''}
                        onChange={(e) =>
                          setWecomAppConfig((p) => ({ ...p, mpBindTitle: e.target.value }))
                        }
                        placeholder="添加专属内容官，进度随时同步"
                        className="ts-input w-full px-3 py-1.5 text-[12px] bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {settingsTab === 'forbidden_words' && (
                <ForbiddenWordsManager
                  initialRules={forbiddenWordRules}
                  canEdit={currentAdmin.role === 'super_admin' || currentAdmin.role === 'operator'}
                  onRulesChange={setForbiddenWordRules}
                  onNotify={notify}
                />
              )}
            </div>

            <div className="flex justify-end gap-2 px-6 py-3.5 border-t border-[var(--line)] bg-white shrink-0">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="ts-btn-secondary px-4 py-2 text-[13px] cursor-pointer"
              >
                {settingsTab === 'forbidden_words' ? '关闭' : '取消'}
              </button>
              {settingsTab !== 'forbidden_words' && (
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="ts-btn-accent px-5 py-2 text-[13px] cursor-pointer"
                >
                  {savingSettings ? '保存中...' : '保存配置'}
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {toast && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[60] pointer-events-none max-w-md w-[calc(100%-2rem)] flex justify-center">
          <div
            role="status"
            className={`pointer-events-auto px-4 py-2.5 shadow-lg text-[12.5px] flex items-center gap-2.5 ${
              isOrgManager
                ? 'bg-[#2B211B] text-[#FCF8F2] rounded-full'
                : 'bg-[#0F172A] text-white rounded-[8px] border border-white/10'
            }`}
          >
            <CheckCircle2
              className={`w-4 h-4 shrink-0 ${isOrgManager ? 'text-[#E6F3ED]' : 'text-[#E11D48]'}`}
            />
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
        </div>
      )}
    </div>
  );
}
