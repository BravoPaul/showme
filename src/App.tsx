import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import {
  AccountGeneCard,
  AdCampaign,
  AdminUser,
  ContentTopic,
  CreatorProfile,
  DailyXhsPost,
  ExternalSyncMeta,
  ExternalViralItem,
  ForbiddenWordRule,
  IntegrationConfig,
  LlmConfig,
  LocalAsrStatus,
  MicroTask,
  OperatorKnowledgeBase,
  Organization,
  SharedProfileExportMeta,
  SkuAsset,
  TrackGroup,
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
import { SuperAdminConsole } from './components/SuperAdminConsole';
import { TaskOpsStudio } from './components/TaskOpsStudio';
import { ClientPostPreviewPage } from './components/ClientPostPreviewPage';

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
  const [externalSyncMeta, setExternalSyncMeta] = useState<ExternalSyncMeta | null>(null);
  const [forbiddenWordRules, setForbiddenWordRules] = useState<ForbiddenWordRule[]>([]);
  const [geneCards, setGeneCards] = useState<AccountGeneCard[]>([]);
  const [skuAssets, setSkuAssets] = useState<SkuAsset[]>([]);
  const [trackGroups, setTrackGroups] = useState<TrackGroup[]>([]);
  const [sharedProfileMeta, setSharedProfileMeta] = useState<SharedProfileExportMeta | null>(null);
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
  const syncingRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const initialAuthCheckedRef = useRef<boolean>(false);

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
      if (data.externalSyncMeta !== undefined) setExternalSyncMeta(data.externalSyncMeta || null);
      if (Array.isArray(data.forbiddenWordRules)) setForbiddenWordRules(data.forbiddenWordRules);
      if (Array.isArray(data.geneCards)) setGeneCards(data.geneCards);
      if (Array.isArray(data.skuAssets)) setSkuAssets(data.skuAssets);
      if (Array.isArray(data.trackGroups)) setTrackGroups(data.trackGroups);
      if (data.sharedProfileMeta !== undefined) setSharedProfileMeta(data.sharedProfileMeta || null);
      if (data.knowledgeBase) setKnowledgeBase(data.knowledgeBase);
      if (!options?.preserveSettings) {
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
  const showSuperAdminPortal = effectivePortal === 'admin' && currentAdmin.role === 'super_admin';

  return (
    <div
      data-theme={showWarmBossPortal ? 'warm' : undefined}
      className={
        showWarmBossPortal
          ? 'min-h-screen flex flex-col bg-[#FCF8F2] text-[#2B211B]'
          : 'min-h-screen flex bg-[#F3F5F8] text-[#0F172A]'
      }
    >
      {showSuperAdminPortal ? (
        <SuperAdminConsole
          currentAdmin={currentAdmin}
          adminUsers={adminUsers}
          organizations={organizations}
          humanCreators={creators.filter((c) => c.accountType !== 'platform_ai')}
          externalSyncMeta={externalSyncMeta}
          integrationConfig={integrationConfig}
          wecomAppConfig={wecomAppConfig}
          onAdminUsersChange={setAdminUsers}
          onOrganizationsChange={setOrganizations}
          onCreatorsChange={setCreators}
          onExternalSyncMetaChange={setExternalSyncMeta}
          onContentTopicsChange={setContentTopics}
          onXhsPostsChange={setXhsPosts}
          onIntegrationConfigChange={setIntegrationConfig}
          onWecomAppConfigChange={setWecomAppConfig}
          onEnterOpsWorkspace={() => {
            handoffTokenToPortal('ops');
            window.location.assign('/ops');
          }}
          onLogout={handleLogout}
          onNotify={notify}
        />
      ) : showWarmBossPortal ? (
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
          externalSyncMeta={externalSyncMeta}
          adCampaigns={adCampaigns}
          externalViralPool={externalViralPool}
          currentAdmin={currentAdmin}
          reviewLearningSampleCount={reviewLearningSampleCount}
          todayDateStr={todayDateStr}
          tomorrowDateStr={tomorrowDateStr}
          onMicroTasksChange={setMicroTasks}
          onXhsPostsChange={setXhsPosts}
          onContentTopicsChange={setContentTopics}
          onExternalSyncMetaChange={setExternalSyncMeta}
          onAdCampaignsChange={setAdCampaigns}
          onExternalViralPoolChange={setExternalViralPool}
          onCreatorsChange={setCreators}
          onOrganizationsChange={setOrganizations}
          knowledgeBase={knowledgeBase}
          onKnowledgeBaseChange={setKnowledgeBase}
          onLearningSampleCountChange={setReviewLearningSampleCount}
          forbiddenWordRules={forbiddenWordRules}
          onForbiddenWordRulesChange={setForbiddenWordRules}
          geneCards={geneCards}
          skuAssets={skuAssets}
          trackGroups={trackGroups}
          onTrackGroupsChange={setTrackGroups}
          sharedProfileMeta={sharedProfileMeta}
          onSharedProfileMetaChange={setSharedProfileMeta}
          onSkuAssetsChange={setSkuAssets}
          onRefresh={() => refreshBootstrap(true)}
          lastSyncedAt={lastSyncedAt}
          soundEnabled={soundEnabled}
          onToggleSound={toggleSoundEnabled}
          onOpenSuperAdmin={
            currentAdmin.role === 'super_admin'
              ? () => {
                  handoffTokenToPortal('admin');
                  window.location.assign('/admin');
                }
              : undefined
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
