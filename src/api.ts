import {
  AccountGeneCard,
  AccountPlanRevisionItem,
  AccountPositioningPlan,
  AdBrief,
  AdCampaign,
  AdComplianceCheck,
  AdminUser,
  AiEvolutionBackupItem,
  AiEvolutionSampleItem,
  AiEvolutionSnapshot,
  AiEvolutionStatus,
  AgentMemoryItem,
  BenchmarkAccountItem,
  BenchmarkStylePreset,
  ContentTask,
  ContentTopic,
  CrawlBenchmarkStatus,
  CrawlKeywordStatus,
  CreatorProfile,
  CreatorRecentNoteItem,
  CreatorRecentNotesResponse,
  CreatorTopicPitch,
  InspirationWallItem,
  InspirationWallResponse,
  XhsCacheCatalogResponse,
  TopicReferenceLink,
  TopicWeightsConfig,
  DailyXhsPost,
  ExternalSyncMeta,
  ExternalViralItem,
  NoteHumanRating,
  NoteRegenerationRequest,
  TopicHumanRating,
  TopicSelectionMeta,
  ForbiddenWordCategoryMeta,
  ForbiddenWordReplacementHit,
  ForbiddenWordRule,
  ForbiddenWordSettings,
  FuxiSkuCatalogResponse,
  HermesTemplateCatalogResponse,
  IntegrationConfig,
  LlmConfig,
  LlmProviderTestResult,
  LocalAsrStatus,
  LockedSkinItem,
  MethodologyState,
  MicroTask,
  NoteMonitorDetailResponse,
  NoteMonitorOverviewResponse,
  NoteMonitorRecord,
  OperatorKnowledgeBase,
  Organization,
  SharedProfileExportMeta,
  SharedProfilesSnapshot,
  TrackGroup,
  OrgContract,
  PostStyleCandidate,
  PublicPostPreviewData,
  RedTeamResult,
  ReferenceNoteSummary,
  ReviewConsistencyStats,
  SkuAsset,
  TaskBriefLayers,
  TaskExamples,
  TaskOrchestrationPlan,
  TaskRevisionItem,
  TokenRules,
  TopicChatMessage,
  TopicNoteGoalCard,
  VideoScriptData,
  WecomAppConfig,
  WecomConfig,
  XhsDiagnosisReport,
  XhsMarketRecommendationStub,
} from './types';

export type WebPortalKind = 'admin' | 'ops' | 'org';

const LEGACY_ADMIN_TOKEN_KEY = 'showme_admin_token';

export function detectWebPortal(pathname?: string): WebPortalKind {
  const path =
    typeof pathname === 'string'
      ? pathname
      : typeof window !== 'undefined'
        ? window.location.pathname
        : '/ops';
  if (/^\/admin(\/|$)/.test(path)) return 'admin';
  if (/^\/org(\/|$)/.test(path)) return 'org';
  return 'ops';
}

export function getAdminTokenKey(portal: WebPortalKind = detectWebPortal()): string {
  return `showme_admin_token_${portal}`;
}

export function getAdminToken(portal: WebPortalKind = detectWebPortal()): string {
  try {
    return (
      window.localStorage.getItem(getAdminTokenKey(portal)) ||
      window.localStorage.getItem(LEGACY_ADMIN_TOKEN_KEY) ||
      ''
    );
  } catch {
    return '';
  }
}

export function setAdminToken(token: string, portal: WebPortalKind = detectWebPortal()) {
  try {
    window.localStorage.setItem(getAdminTokenKey(portal), token);
  } catch {
    // ignore storage quota errors
  }
}

export function handoffTokenToPortal(targetPortal: WebPortalKind) {
  try {
    const token = getAdminToken();
    if (token) {
      window.localStorage.setItem(getAdminTokenKey(targetPortal), token);
    }
  } catch {
    // ignore
  }
}

export function clearAdminToken(portal: WebPortalKind = detectWebPortal()) {
  try {
    window.localStorage.removeItem(getAdminTokenKey(portal));
    window.localStorage.removeItem(LEGACY_ADMIN_TOKEN_KEY);
  } catch {
    // ignore
  }
}

async function request<T>(url: string, options?: RequestInit, timeoutMs = 30_000): Promise<T> {
  const resolvedUrl = url.startsWith('/') ? `.${url}` : url;
  const token = getAdminToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  const controller = new AbortController();
  const externalSignal = options?.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(resolvedUrl, {
      ...options,
      headers,
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('请求超时，请检查网络或重试');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
  if (res.status === 401 && url !== '/api/auth/admin-login') {
    clearAdminToken();
    window.dispatchEvent(new CustomEvent('showme:unauthorized'));
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: '请求失败' }));
    const thrown = new Error(err.error || `HTTP ${res.status}`) as Error & { status?: number };
    thrown.status = res.status;
    throw thrown;
  }
  return res.json();
}

export const api = {
  adminLogin: (payload: { username: string; password: string }) =>
    request<{ token: string; adminUser: AdminUser }>('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminMe: () => request<{ adminUser: AdminUser }>('/api/auth/admin-me'),

  adminCreateUser: (payload: {
    username: string;
    password: string;
    displayName: string;
    role?: 'super_admin' | 'operator' | 'org_manager';
    allowedOrgIds?: string[];
    canOperateWorkspace?: boolean;
  }) =>
    request<{ adminUser: AdminUser; adminUsers: AdminUser[] }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateUser: (
    userId: string,
    patch: {
      displayName?: string;
      password?: string;
      role?: 'super_admin' | 'operator' | 'org_manager';
      allowedOrgIds?: string[];
      canOperateWorkspace?: boolean;
    }
  ) =>
    request<{ adminUser: AdminUser; adminUsers: AdminUser[] }>(`/api/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  adminDeleteUser: (userId: string) =>
    request<{ ok: boolean; deletedId: string; adminUsers: AdminUser[] }>(
      `/api/admin/users/${userId}`,
      { method: 'DELETE' }
    ),

  bootstrap: () =>
    request<{
      schemaVersion?: number;
      todayDateStr?: string;
      tomorrowDateStr?: string;
      currentAdmin?: AdminUser;
      adminUsers?: AdminUser[];
      reviewLearningSampleCount?: number;
      organizations: Organization[];
      methodology: MethodologyState;
      knowledgeBase?: OperatorKnowledgeBase;
      creators: CreatorProfile[];
      tasks: ContentTask[];
      microTasks?: MicroTask[];
      xhsPosts?: DailyXhsPost[];
      contentTopics?: ContentTopic[];
      adCampaigns?: AdCampaign[];
      externalViralPool?: ExternalViralItem[];
      tokenRules: TokenRules;
      forbiddenWordRules?: ForbiddenWordRule[];
      geneCards?: AccountGeneCard[];
      skuAssets?: SkuAsset[];
      trackGroups?: TrackGroup[];
      sharedProfileMeta?: SharedProfileExportMeta | null;
      externalSyncMeta?: ExternalSyncMeta | null;
      llmConfig?: LlmConfig | null;
      localAsrStatus?: LocalAsrStatus | null;
      integrationConfig?: IntegrationConfig | null;
      wecomAppConfig?: WecomAppConfig | null;
    }>('/api/bootstrap'),

  guestAgentChat: (payload: {
    targetType: 'creator' | 'org';
    targetId: string;
    intent?: string;
    customQuestion?: string;
  }) =>
    request<{ reply: string; inviteCode: string; isOrgInvite: boolean }>(
      '/api/public/agent-chat',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  registerCreator: (payload: {
    name: string;
    agentName?: string;
    niche: string;
    xhsHandle: string;
    followers?: number;
    inviteCode?: string;
  }) =>
    request<{
      creator: CreatorProfile;
      tasks: ContentTask[];
      organizations: Organization[];
      creators: CreatorProfile[];
      rewardMessage: string;
    }>('/api/creators/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  claimDailyToken: (creatorId: string) =>
    request<{ creator: CreatorProfile }>(`/api/creators/${creatorId}/claim-daily-token`, {
      method: 'POST',
    }),

  updateCreator: (id: string, patch: Partial<CreatorProfile>) =>
    request<{ creator: CreatorProfile; creators?: CreatorProfile[] }>(`/api/creators/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  compilePlan: (creatorId: string, count = 3) =>
    request<{
      tasks: ContentTask[];
      creator: CreatorProfile;
      organizations: Organization[];
    }>(`/api/creators/${creatorId}/compile-plan`, {
      method: 'POST',
      body: JSON.stringify({ count }),
    }),

  updateTask: (
    taskId: string,
    payload: Partial<ContentTask> & {
      triggerAgentCompile?: boolean;
      triggerPublish?: boolean;
    }
  ) =>
    request<{
      task: ContentTask;
      creator?: CreatorProfile;
      organizations: Organization[];
    }>(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  replyComment: (taskId: string, payload: { question: string; reply: string }) =>
    request<{ creator: CreatorProfile; organizations: Organization[] }>(
      `/api/tasks/${taskId}/reply-comment`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  submitTaskMetrics: (
    taskId: string,
    metrics: { views: number; likes: number; saves: number; comments: number }
  ) =>
    request<{
      task: ContentTask;
      methodology: MethodologyState;
      evolutionNote: string;
    }>(`/api/tasks/${taskId}/metrics`, {
      method: 'POST',
      body: JSON.stringify(metrics),
    }),

  // Org APIs
  inviteOrgMember: (
    orgId: string,
    payload: {
      name: string;
      roleTitle: string;
      xhsHandle: string;
      ownershipType: 'company_asset' | 'employee_personal';
      wecomUserId?: string;
    }
  ) =>
    request<{
      creator: CreatorProfile;
      tasks: ContentTask[];
      creators: CreatorProfile[];
    }>(`/api/org/${orgId}/invite`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateOrgStrategy: (orgId: string, patch: Partial<Organization>) =>
    request<{ organizations: Organization[] }>(`/api/org/${orgId}/strategy`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  allocateOrgQuotas: (
    orgId: string,
    payload: { mode: 'even' | 'custom'; quotas?: Record<string, number> }
  ) =>
    request<{ creators: CreatorProfile[] }>(`/api/org/${orgId}/allocate-quotas`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  detachOrgMember: (orgId: string, creatorId: string) =>
    request<{ creators: CreatorProfile[]; message: string }>(
      `/api/org/${orgId}/detach-member/${creatorId}`,
      { method: 'POST' }
    ),

  updateOrgWecom: (orgId: string, patch: Partial<WecomConfig>) =>
    request<{ organizations: Organization[]; wecomConfig: WecomConfig }>(
      `/api/org/${orgId}/wecom`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  testOrgWecomPush: (orgId: string, type: 'morning' | 'evening', webhookUrl?: string) =>
    request<{
      ok: boolean;
      dryRun: boolean;
      markdown: string;
      note: string;
      pushType: 'morning' | 'evening';
      organizations: Organization[];
    }>(`/api/org/${orgId}/wecom/test-push`, {
      method: 'POST',
      body: JSON.stringify({ type, webhookUrl }),
    }),

  // Platform Admin APIs
  adminCreateOrg: (payload: {
    orgName: string;
    industry: string;
    tierKey: 'seed' | 'standard' | 'flagship';
    billingModel: 'subscription_only' | 'subscription_plus_revshare';
    defaultOwnership: 'company_asset' | 'employee_personal';
    orgType?: 'mcn' | 'enterprise_kos';
    mcnFeatures?: Organization['mcnFeatures'];
  }) =>
    request<{ organizations: Organization[]; org: Organization }>(
      '/api/admin/organizations',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  adminUpdateOrganization: (
    orgId: string,
    patch: {
      orgName?: string;
      industry?: string;
      orgType?: 'mcn' | 'enterprise_kos';
      mcnFeatures?: Partial<NonNullable<Organization['mcnFeatures']>>;
    }
  ) =>
    request<{ org: Organization; organizations: Organization[] }>(
      `/api/admin/organizations/${orgId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  adminDeleteOrg: (orgId: string) =>
    request<{ organizations: Organization[]; creators: CreatorProfile[] }>(
      `/api/admin/organizations/${orgId}`,
      { method: 'DELETE' }
    ),

  adminUpdateOrgProfile: (
    orgId: string,
    patch: {
      orgName?: string;
      industry?: string;
      coreSellingPoints?: string[] | string;
      seoKeywords?: string[] | string;
      forbiddenWords?: string[] | string;
      incentiveNote?: string;
      brandTone?: string;
    }
  ) =>
    request<{
      ok: boolean;
      org: Organization;
      organizations: Organization[];
      creators: CreatorProfile[];
    }>(`/api/admin/organizations/${orgId}/profile`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  adminUpdateContract: (orgId: string, patch: Partial<OrgContract>) =>
    request<{ organizations: Organization[] }>(
      `/api/admin/organizations/${orgId}/contract`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  adminSpawnPlatformAi: (payload: { name: string; niche: string }) =>
    request<{
      creator: CreatorProfile;
      tasks: ContentTask[];
      creators: CreatorProfile[];
    }>('/api/admin/platform-ai-accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Methodology APIs
  addArchetype: (payload: {
    name: string;
    vertical: string;
    requiresMaterial: boolean;
    materialPromptTemplate: string;
    hookPattern: string;
    coverStyle: string;
    weightScore: number;
  }) =>
    request<{ methodology: MethodologyState }>('/api/methodology/archetypes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateArchetype: (id: string, patch: { enabled?: boolean; weightScore?: number }) =>
    request<{ methodology: MethodologyState }>(`/api/methodology/archetypes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  addLexiconRule: (payload: {
    category: string;
    badPrWord: string;
    humanReplacement: string;
  }) =>
    request<{ methodology: MethodologyState }>('/api/methodology/lexicon', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  addBannedWord: (word: string) =>
    request<{ methodology: MethodologyState }>('/api/methodology/banned-words', {
      method: 'POST',
      body: JSON.stringify({ word }),
    }),

  redTeamCheck: (text: string) =>
    request<RedTeamResult>('/api/methodology/redteam-check', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  extractViral: (payload: { title: string; content: string }) =>
    request<{
      insight: {
        matchedArchetypeName: string;
        extractedHook: string;
        endingHook: string;
        summary: string;
      };
      methodology: MethodologyState;
    }>('/api/methodology/extract-viral', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveLlmConfig: (cfg: LlmConfig) =>
    request<{ llmConfig: LlmConfig }>('/api/settings/llm', {
      method: 'POST',
      body: JSON.stringify(cfg),
    }),

  testLlmConfig: (cfg?: Partial<LlmConfig>) =>
    request<{
      ok: boolean;
      result: { primary: LlmProviderTestResult; fallback: LlmProviderTestResult };
    }>('/api/settings/llm/test', {
      method: 'POST',
      body: JSON.stringify(cfg || {}),
    }),

  saveIntegrationConfig: (cfg: IntegrationConfig) =>
    request<{ integrationConfig: IntegrationConfig }>('/api/settings/integrations', {
      method: 'POST',
      body: JSON.stringify(cfg),
    }),

  saveWecomAppConfig: (cfg: Partial<WecomAppConfig>) =>
    request<{ wecomAppConfig: WecomAppConfig }>('/api/settings/wecom-app', {
      method: 'POST',
      body: JSON.stringify(cfg),
    }),

  generateWecomAppKeys: () =>
    request<{ wecomAppConfig: WecomAppConfig }>('/api/wecom/app/generate-keys', {
      method: 'POST',
    }),

  uploadWecomPluginQr: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const token = getAdminToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 30_000);
    let res: Response;
    try {
      res = await fetch('./api/wecom/app/upload-qr', {
        method: 'POST',
        headers,
        body: form,
        signal: controller.signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error('上传超时，请检查网络或重试');
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
    if (res.status === 401) {
      clearAdminToken();
      window.dispatchEvent(new CustomEvent('showme:unauthorized'));
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: '上传失败' }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    return res.json() as Promise<{ url: string; wecomAppConfig: WecomAppConfig }>;
  },

  testWecomAppConnection: () =>
    request<{ ok: boolean; message: string; agentName?: string }>(
      '/api/wecom/app/test-connection',
      { method: 'POST' }
    ),

  simulateWecom1v1: (payload: {
    creatorId?: string;
    wecomUserId?: string;
    msgType?: 'text' | 'image';
    content?: string;
    imageUrl?: string;
    alsoSendRealWecom?: boolean;
  }) =>
    request<{
      ok: boolean;
      wecomUserId: string;
      replies: Array<{ type: 'text' | 'image'; content?: string; imageUrl?: string; time: string }>;
      creator: CreatorProfile | null;
      task: ContentTask | null;
      creators: CreatorProfile[];
      tasks: ContentTask[];
      organizations: Organization[];
    }>('/api/wecom/app/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  pushWecom1v1ToMember: (creatorId: string) =>
    request<{ ok: boolean; dryRun: boolean; preview: string; note: string }>(
      `/api/wecom/app/push-member/${creatorId}`,
      { method: 'POST' }
    ),

  adminCreateCreator: (payload: {
    name: string;
    xhsHandle?: string;
    xhsAccountId?: string;
    contactInfo?: string;
    wecomUserId?: string;
    loginAccount?: string;
    loginPassword?: string;
    niche?: string;
    personaNotes?: string;
    defaultBenchmarkBlogger?: string;
    geneCardId?: string;
    preferredCoverTemplate?: string;
    defaultBenchmarkStyle?: string;
    defaultKeywords?: string[] | string;
    orgId?: string;
    pendingPlan?: boolean;
    defaultReviewMode?: 'ai_auto' | 'manual';
    autoReleaseXhsPost?: boolean;
  }) =>
    request<{
      creator: CreatorProfile;
      initialPassword?: string;
      creators: CreatorProfile[];
      microTasks: MicroTask[];
      xhsPosts: DailyXhsPost[];
    }>('/api/admin/creators', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminDeleteCreator: (creatorId: string) =>
    request<{
      ok: boolean;
      deletedId: string;
      creators: CreatorProfile[];
      microTasks: MicroTask[];
      xhsPosts: DailyXhsPost[];
    }>(`/api/admin/creators/${creatorId}`, {
      method: 'DELETE',
    }),

  adminUpdateCreator: (
    creatorId: string,
    patch: {
      name?: string;
      xhsHandle?: string;
      xhsAccountId?: string;
      contactInfo?: string;
      wecomUserId?: string;
      wechatFriendAdded?: boolean;
      loginAccount?: string;
      loginPassword?: string;
      niche?: string;
      personaNotes?: string;
      defaultBenchmarkBlogger?: string;
      geneCardId?: string;
      preferredCoverTemplate?: string;
      defaultBenchmarkStyle?: string;
      defaultKeywords?: string[] | string;
      orgId?: string;
      defaultReviewMode?: 'ai_auto' | 'manual';
      autoReleaseXhsPost?: boolean;
      trackId?: string;
      operatorId?: string;
      accountTier?: 'L1_REAL_OLD_ACCOUNT' | 'L2_TEST_POOL';
      accountUniqueKeywords?: string[] | string;
      lockedSkins?: LockedSkinItem[];
      hardBoundaries?: string[] | string;
      monthlyReviewDue?: string;
      benchmarkAccounts?: BenchmarkAccountItem[];
    }
  ) =>
    request<{
      creator: CreatorProfile;
      creators: CreatorProfile[];
      microTasks: MicroTask[];
    }>(`/api/admin/creators/${creatorId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  adminUnbindCreatorMp: (creatorId: string) =>
    request<{ ok: boolean; removed: number; creators: CreatorProfile[] }>(
      `/api/admin/creators/${creatorId}/unbind-mp`,
      { method: 'POST' }
    ),

  adminNudgeCreatorWecom: (creatorId: string, pendingReason?: string) =>
    request<{
      ok: boolean;
      wecomNotify: {
        sent: boolean;
        channel: string;
        target?: string;
        sentAt?: string;
        urlLink?: string;
        note: string;
        preview?: string;
      };
    }>(`/api/admin/creators/${creatorId}/nudge-wecom`, {
      method: 'POST',
      body: JSON.stringify({ pendingReason }),
    }),

  adminUploadImage: (payload: { base64Data: string; filename?: string }) =>
    request<{ ok: boolean; url: string; filename: string; size: number; mimeType: string }>(
      '/api/admin/upload/image',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  adminUploadAudio: (payload: { base64Data: string; filename?: string; mimeType?: string }) =>
    request<{
      ok: boolean;
      url: string;
      filename: string;
      size: number;
      mimeType: string;
      transcript: string;
      asrConfigured: boolean;
      hint: string;
    }>('/api/admin/upload/audio', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminBulkSetReviewMode: (payload: { mode: 'manual' | 'ai_auto'; creatorId?: string }) =>
    request<{
      ok: boolean;
      mode: 'manual' | 'ai_auto';
      updatedCreators: number;
      updatedTasks: number;
      creators: CreatorProfile[];
      microTasks: MicroTask[];
    }>('/api/admin/micro-tasks/bulk-review-mode', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminAiDraftMicroTask: (payload: {
    creatorId?: string;
    orgId?: string;
    topicHint?: string;
    dateStr?: string;
  }) =>
    request<{
      draft: {
        title: string;
        instruction: string;
        rewardTokens: number;
        requirements: MicroTask['requirements'];
        reviewRule: NonNullable<MicroTask['reviewRule']>;
        contextUsed?: {
          dateStr: string;
          niche: string;
          personaNotes: string;
          lastReviewNote: string;
        };
      };
    }>('/api/admin/micro-tasks/ai-draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminGetBenchmarkStyles: () =>
    request<{ ok: boolean; styles: BenchmarkStylePreset[] }>('/api/admin/benchmark-styles'),

  adminGetXhsMarketRecommendations: (payload: {
    creatorId?: string;
    orgId?: string;
    niche?: string;
    benchmarkBlogger?: string;
  }) =>
    request<{ ok: boolean } & XhsMarketRecommendationStub>(
      '/api/admin/recommendations/xhs-market',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  adminPolishMicroTaskBrief: (payload: {
    creatorId?: string;
    orgId?: string;
    rawBrief?: string;
    topic?: string;
    contentDirection?: string;
    targetStyleBlogger?: string;
    styleNotes?: string;
    targetKeywords?: string[] | string;
  }) =>
    request<{
      ok: boolean;
      draft: {
        topic: string;
        contentDirection: string;
        targetStyleBlogger: string;
        styleNotes: string;
        targetKeywords: string[];
        title: string;
        instruction: string;
        exampleText: string;
        criteriaPrompt: string;
        polishedBy: 'llm' | 'rule_fallback';
        provider: string;
      };
    }>('/api/admin/micro-tasks/ai-polish-brief', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminCreateMicroTask: (payload: {
    targetScope: 'creator' | 'org';
    creatorId?: string;
    orgId?: string;
    dateStr?: string;
    title: string;
    instruction: string;
    briefLayers?: Partial<TaskBriefLayers>;
    examples?: Partial<TaskExamples>;
    rawOperatorBrief?: string;
    saveBenchmarkAsDefault?: boolean;
    rewardTokens: number;
    prioritizeFirst?: boolean;
    requirements: MicroTask['requirements'];
    reviewRule: {
      mode: 'ai_auto' | 'manual';
      criteriaPrompt: string;
      mustContainAnyText?: string;
    };
  }) =>
    request<{
      createdCount: number;
      created: MicroTask[];
      creators?: CreatorProfile[];
      microTasks: MicroTask[];
    }>('/api/admin/micro-tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateMicroTask: (
    taskId: string,
    patch: {
      title?: string;
      instruction?: string;
      briefLayers?: Partial<TaskBriefLayers> | null;
      examples?: Partial<TaskExamples> | null;
      rawOperatorBrief?: string;
      saveBenchmarkAsDefault?: boolean;
      rewardTokens?: number;
      prioritizeFirst?: boolean;
      requirements?: Partial<MicroTask['requirements']>;
      reviewRule?: Partial<NonNullable<MicroTask['reviewRule']>>;
      orchestration?: Partial<NonNullable<MicroTask['orchestration']>>;
    }
  ) =>
    request<{ task: MicroTask; creators?: CreatorProfile[]; microTasks: MicroTask[] }>(
      `/api/admin/micro-tasks/${taskId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  adminDeleteMicroTask: (taskId: string) =>
    request<{
      ok: boolean;
      deletedId: string;
      microTasks: MicroTask[];
      contentTopics?: ContentTopic[];
      xhsPosts?: DailyXhsPost[];
    }>(`/api/admin/micro-tasks/${taskId}`, { method: 'DELETE' }),

  adminReviewMicroTask: (
    taskId: string,
    payload: {
      decision: 'approve' | 'reject';
      publicFeedback?: string;
      internalNote?: string;
      feedbackAudioUrl?: string;
    }
  ) =>
    request<{
      task: MicroTask;
      generatedPost?: DailyXhsPost | null;
      wecomNotify?: {
        sent: boolean;
        channel: string;
        target?: string;
        sentAt?: string;
        note: string;
        preview?: string;
      } | null;
      microTasks: MicroTask[];
      creators: CreatorProfile[];
      xhsPosts: DailyXhsPost[];
      reviewLearningSampleCount?: number;
      consistencyStats?: ReviewConsistencyStats;
      candidateCount?: number;
    }>(`/api/admin/micro-tasks/${taskId}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminRunTaskAiPreReview: (taskId: string) =>
    request<{
      ok: boolean;
      task: MicroTask;
      microTasks: MicroTask[];
    }>(
      `/api/admin/micro-tasks/${taskId}/ai-pre-review`,
      { method: 'POST', body: JSON.stringify({}) },
      60_000
    ),

  adminGetReviewConsistencyStats: (params?: { creatorId?: string; orgId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.creatorId) qs.set('creatorId', params.creatorId);
    if (params?.orgId) qs.set('orgId', params.orgId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      ok: boolean;
      stats: ReviewConsistencyStats;
    }>(`/api/admin/review-consistency-stats${suffix}`);
  },

  adminGetXhsPost: (postId: string) =>
    request<{ ok: boolean; post: DailyXhsPost }>(`/api/admin/xhs-posts/${postId}`),

  adminSelectPostStyleCandidate: (postId: string, candidateId: string) =>
    request<{
      ok: boolean;
      post: DailyXhsPost;
      xhsPosts: DailyXhsPost[];
    }>(`/api/admin/xhs-posts/${postId}/select-candidate`, {
      method: 'POST',
      body: JSON.stringify({ candidateId }),
    }),

  adminRegeneratePostStyleCandidates: (postId: string) =>
    request<{
      ok: boolean;
      post: DailyXhsPost;
      xhsPosts: DailyXhsPost[];
    }>(
      `/api/admin/xhs-posts/${postId}/regenerate-candidates`,
      { method: 'POST', body: JSON.stringify({}) },
      165_000
    ),

  adminAiGenerateXhsPost: (payload: {
    creatorId: string;
    dateStr?: string;
    sourceTaskId?: string;
    plannedPostId?: string;
  }) =>
    request<{
      post: DailyXhsPost;
      xhsPosts: DailyXhsPost[];
      microTasks?: MicroTask[];
      contentTopics?: ContentTopic[];
    }>(
      '/api/admin/xhs-posts/ai-generate',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      165_000
    ),

  adminUpsertXhsPost: (payload: {
    id?: string;
    creatorId: string;
    dateStr?: string;
    postMode?: 'ready_post' | 'guided_write';
    writingGuide?: string;
    headlineNotice?: string;
    title: string;
    alternativeTitles?: string[];
    coverHeadline?: string;
    body: string;
    tagsText?: string;
    imageUrls?: string[];
    sourceTaskIds?: string[];
    topicId?: string | null;
    contentFormat?: 'image_post' | 'video_script';
    contentPlan?: DailyXhsPost['contentPlan'];
    videoScript?: VideoScriptData | null;
    isAd?: boolean;
    adCampaignId?: string;
    adBriefSnapshot?: AdBrief;
    notifyWecom?: boolean;
    rerenderCover?: boolean;
    coverTemplateId?: string;
    restoreRawCover?: boolean;
    forceCreateNew?: boolean;
    publishStatus?: DailyXhsPost['publishStatus'];
  }) =>
    request<{
      post: DailyXhsPost;
      wecomNotify?: DailyXhsPost['wecomNotify'] | null;
      xhsPosts: DailyXhsPost[];
      microTasks?: MicroTask[];
    }>('/api/admin/xhs-posts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateXhsPost: (
    postId: string,
    patch: Partial<
      Pick<
        DailyXhsPost,
        | 'title'
        | 'body'
        | 'headlineNotice'
        | 'tags'
        | 'imageUrls'
        | 'sourceTaskIds'
        | 'topicId'
        | 'contentFormat'
        | 'contentPlan'
        | 'videoScript'
        | 'publishStatus'
        | 'reviewNote'
        | 'publishedNoteUrl'
      >
    > & {
      tagsText?: string;
      rerenderCover?: boolean;
      restoreRawCover?: boolean;
      coverHeadline?: string;
      coverTemplateId?: string;
      selectedSkinId?: string;
      pinnedComment?: string;
      notifyWecom?: boolean;
    }
  ) =>
    request<{
      post: DailyXhsPost;
      wecomNotify?: DailyXhsPost['wecomNotify'] | null;
      nextPostQueued?: boolean;
      nextPost?: DailyXhsPost | null;
      xhsPosts: DailyXhsPost[];
      microTasks?: MicroTask[];
      creators?: CreatorProfile[];
    }>(`/api/admin/xhs-posts/${postId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // Onboarding Diagnosis, Reverse Account Plan & Org Matrix APIs (v2.0.0)
  adminUpdateOrgInviteToken: (orgId: string, payload: { inviteToken?: string; regenerate?: boolean }) =>
    request<{ ok: boolean; org: Organization; organizations: Organization[] }>(
      `/api/admin/organizations/${orgId}/invite-token`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  adminGenerateOrgMatrixPlans: (orgId: string, payload: { includeActive?: boolean } = {}) =>
    request<{
      ok: boolean;
      updatedCount: number;
      plannedCount?: number;
      skippedPendingApprovalCount?: number;
      skippedActiveCount?: number;
      updatedIds: string[];
      creators: CreatorProfile[];
    }>(
      `/api/admin/organizations/${orgId}/generate-matrix-plans`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      165_000
    ),

  adminDiagnoseCreatorXhs: (
    creatorId: string,
    payload: { xhsAccountInput?: string; manualBio?: string; manualNotesText?: string } = {}
  ) =>
    request<{
      ok: boolean;
      diagnosis: XhsDiagnosisReport;
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(`/api/admin/creators/${creatorId}/diagnose-xhs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminGenerateCreatorPlan: (creatorId: string) =>
    request<{
      ok: boolean;
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(
      `/api/admin/creators/${creatorId}/generate-plan`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
      120_000
    ),

  adminSaveCreatorAccountPlan: (
    creatorId: string,
    payload: Partial<AccountPositioningPlan> & {
      dispatchToCreator?: boolean;
      activateDirectly?: boolean;
      notifyCreatorPopup?: boolean;
      notifyTitle?: string;
      notifyMessage?: string;
    }
  ) =>
    request<{
      ok: boolean;
      activatedDirectly?: boolean;
      wecomNotify?: AccountPositioningPlan['wecomNotify'] | null;
      inboxNotification?: any;
      addedRevisionsCount?: number;
      addedRevisions?: AccountPlanRevisionItem[];
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(`/api/admin/creators/${creatorId}/account-plan`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminSendCreatorNotification: (
    creatorId: string,
    payload: {
      type?: 'persona_update' | 'account_plan_update' | 'ops_notice';
      title: string;
      content: string;
      actionTarget?: 'plan' | 'profile' | 'none';
      actionLabel?: string;
      autoPopup?: boolean;
    }
  ) =>
    request<{
      ok: boolean;
      notification: any;
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(`/api/admin/creators/${creatorId}/notifications`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminGetPlanRevisions: (params?: { creatorId?: string; orgId?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.creatorId) qs.set('creatorId', params.creatorId);
    if (params?.orgId) qs.set('orgId', params.orgId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      ok: boolean;
      total: number;
      items: Array<
        AccountPlanRevisionItem & {
          creatorId: string;
          creatorName: string;
          orgId: string;
          orgName: string;
          onboardingMode: string;
        }
      >;
    }>(`/api/admin/plan-revisions${suffix}`);
  },

  adminSaveKnowledgeBase: (payload: Partial<OperatorKnowledgeBase>) =>
    request<{ ok: boolean; knowledgeBase: OperatorKnowledgeBase }>('/api/admin/knowledge-base', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // v2.4.0 Org Member Admission, Note Recall, XHS Monitor Sync & Material Depletion Nudge
  approveOrgMember: (orgId: string, creatorId: string) =>
    request<{ ok: boolean; creator: CreatorProfile; creators: CreatorProfile[] }>(
      `/api/admin/organizations/${orgId}/members/${creatorId}/approve`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  removeOrgMember: (orgId: string, creatorId: string) =>
    request<{ ok: boolean; removedCreatorId: string; creators: CreatorProfile[] }>(
      `/api/admin/organizations/${orgId}/members/${creatorId}/remove`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  recallXhsPost: (postId: string) =>
    request<{ ok: boolean; post: DailyXhsPost; xhsPosts: DailyXhsPost[] }>(
      `/api/admin/xhs-posts/${postId}/recall`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  syncCreatorXhsMonitor: (creatorId: string) =>
    request<{
      ok: boolean;
      result: {
        driftDetected: boolean;
        autoPublishedPost?: DailyXhsPost | null;
        nextGeneratedPost?: DailyXhsPost | null;
        materialPoolCount: number;
      };
      creator: CreatorProfile;
      creators: CreatorProfile[];
      xhsPosts: DailyXhsPost[];
    }>(`/api/admin/creators/${creatorId}/sync-xhs-monitor`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  nudgeCreatorDepletion: (creatorId: string) =>
    request<{
      ok: boolean;
      nudge: { sent: boolean; channel: string; note: string; preview: string };
      creator: CreatorProfile;
    }>(`/api/admin/creators/${creatorId}/nudge-depletion`, {
      method: 'POST',
      body: JSON.stringify({ force: true }),
    }),

  opsReviewDecidePost: (
    postId: string,
    payload: {
      decision: 'approve' | 'needs_revision' | 'reset_pending';
      source?: 'web' | 'miniprogram';
      rawTranscript?: string;
      feedbackAudioUrl?: string;
      audioDurationSec?: number;
      title?: string;
    }
  ) =>
    request<{
      ok: boolean;
      decision: string;
      post: DailyXhsPost;
      xhsPosts: DailyXhsPost[];
      creators?: CreatorProfile[];
    }>(`/api/admin/ops-review/posts/${postId}/decide`, {
      method: 'POST',
      body: JSON.stringify({ source: 'web', ...payload }),
    }),

  opsReviewDecideTask: (
    taskId: string,
    payload: {
      decision: 'approve' | 'reject' | 'reset_pending';
      source?: 'web' | 'miniprogram';
      rawTranscript?: string;
      publicFeedback?: string;
      feedbackAudioUrl?: string;
      audioDurationSec?: number;
    }
  ) =>
    request<{
      ok: boolean;
      decision: string;
      task: MicroTask;
      microTasks: MicroTask[];
      xhsPosts: DailyXhsPost[];
      creators?: CreatorProfile[];
    }>(
      `/api/admin/ops-review/tasks/${taskId}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({ source: 'web', ...payload }),
      },
      90_000
    ),

  // v3.1.0 / v3.3.0 Content Pipeline APIs
  adminUpdateCreatorMonitoring: (
    creatorId: string,
    payload: {
      monitorKeywords?: string[];
      benchmarkAccounts?: BenchmarkAccountItem[];
      autoSyncBenchmarks?: boolean;
      asyncCrawl?: boolean;
    }
  ) =>
    request<{
      creator: CreatorProfile;
      creators: CreatorProfile[];
      externalViralPool?: ExternalViralItem[];
      syncWarnings?: string[];
      syncedBenchmarkCount?: number;
      crawlingKeywords?: string[];
      crawlingBenchmarks?: string[];
      pendingT1Keywords?: string[];
      pendingT1Benchmarks?: string[];
      justOneBatchEnabled?: boolean;
      keywordStatuses?: CrawlKeywordStatus[];
      benchmarkStatuses?: CrawlBenchmarkStatus[];
    }>(`/api/admin/creators/${creatorId}/monitoring`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminSyncCreatorHistoryNotes: (creatorId: string, forceRefresh = false) =>
    request<{
      ok: boolean;
      result: {
        ok: boolean;
        cacheHit?: boolean;
        pendingT1?: boolean;
        cooldownSkipped?: boolean;
        source?: string;
        noteCount?: number;
        commentNotesCount?: number;
        error?: string;
        message?: string;
      };
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(`/api/admin/creators/${creatorId}/sync-history-notes`, {
      method: 'POST',
      body: JSON.stringify({ forceRefresh }),
    }),

  adminBatchSyncOrgHistoryNotes: (orgId: string, creatorIds: string[] = [], forceRefresh = false) =>
    request<{
      ok: boolean;
      syncedCount: number;
      cacheHits: number;
      pendingT1Count?: number;
      failedCount: number;
      creators: CreatorProfile[];
    }>(`/api/admin/organizations/${orgId}/members/batch-sync-history`, {
      method: 'POST',
      body: JSON.stringify({ creatorIds, forceRefresh }),
    }),

  adminUpdateCreatorTopicWeights: (creatorId: string, weights: Partial<TopicWeightsConfig>) =>
    request<{
      ok: boolean;
      topicWeights: TopicWeightsConfig;
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(`/api/admin/creators/${creatorId}/topic-weights`, {
      method: 'PATCH',
      body: JSON.stringify(weights),
    }),

  adminGetInspirationWall: (params: {
    creatorId: string;
    kind: 'keyword' | 'benchmark' | 'own';
    query?: string;
    noteType?: 'all' | 'video' | 'normal';
  }) => {
    const usp = new URLSearchParams({
      creatorId: params.creatorId,
      kind: params.kind,
      ...(params.query ? { query: params.query } : {}),
      ...(params.noteType ? { noteType: params.noteType } : {}),
    });
    return request<InspirationWallResponse>(`/api/admin/topics/inspiration-wall?${usp.toString()}`);
  },

  adminGetTopicCrawlStatus: (creatorId: string) =>
    request<{
      ok: boolean;
      anyFetching: boolean;
      justOneBatchEnabled?: boolean;
      keywordStatuses: CrawlKeywordStatus[];
      benchmarkStatuses: CrawlBenchmarkStatus[];
    }>(`/api/admin/topics/crawl-status?creatorId=${encodeURIComponent(creatorId)}`),

  adminGetXhsCacheCatalog: (refresh = false) =>
    request<XhsCacheCatalogResponse>(
      `/api/admin/xhs-cache/catalog${refresh ? '?refresh=1' : ''}`
    ),

  adminGetJustOneUsage: () =>
    request<{
      ok: boolean;
      todayStr: string;
      justOneBatchEnabled?: boolean;
      externalCacheAccountCount?: number;
      externalCacheKeywordCount?: number;
      externalCacheLastSyncedAt?: string;
      usage: { daily: Record<string, any>; recentLogs: any[] };
      dailySyncMeta: { lastRunDateStr: string; lastRunAt: string; lastSummary: any };
      keywordCacheCount: number;
      accountCacheCount: number;
    }>('/api/admin/justone-usage'),

  adminGetTopicPitches: (params: { creatorId?: string; orgId?: string; status?: string } = {}) => {
    const usp = new URLSearchParams();
    if (params.creatorId) usp.set('creatorId', params.creatorId);
    if (params.orgId) usp.set('orgId', params.orgId);
    if (params.status) usp.set('status', params.status);
    const qs = usp.toString();
    return request<{ ok: boolean; pitches: CreatorTopicPitch[] }>(
      `/api/admin/topic-pitches${qs ? `?${qs}` : ''}`
    );
  },

  adminPolishTopicPitch: (
    pitchId: string,
    payload: { saveAs?: 'candidate' | 'selected'; isAd?: boolean; startDate?: string; durationDays?: number } = {}
  ) =>
    request<{
      ok: boolean;
      pitch: CreatorTopicPitch;
      created: ContentTopic[];
      contentTopics: ContentTopic[];
      pitches: CreatorTopicPitch[];
    }>(`/api/admin/topic-pitches/${pitchId}/polish`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // v5.0 Gene Cards, Org-Shared SKU Assets & AI Image Gen Test
  getGeneCards: () =>
    request<{
      ok: boolean;
      geneCards: AccountGeneCard[];
      prototypes: Record<string, any>;
      cardTemplates: Array<{ id: string; label: string; description: string }>;
    }>('/api/gene-cards'),

  listSkuAssets: () =>
    request<{ ok: boolean; skuAssets: SkuAsset[] }>('/api/sku-assets'),

  createSkuAsset: (payload: Partial<SkuAsset>) =>
    request<{ ok: boolean; skuAsset: SkuAsset; skuAssets: SkuAsset[] }>('/api/sku-assets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSkuAsset: (id: string, payload: Partial<SkuAsset>) =>
    request<{ ok: boolean; skuAsset: SkuAsset; skuAssets: SkuAsset[] }>(`/api/sku-assets/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteSkuAsset: (id: string) =>
    request<{ ok: boolean; deletedId: string; skuAssets: SkuAsset[] }>(`/api/sku-assets/${id}`, {
      method: 'DELETE',
    }),

  parseSkuFacts: (rawText: string) =>
    request<{
      ok: boolean;
      quantitativeParams: string[];
      counterIntuitiveTips: string[];
      sellingPoints: string[];
      filingCode: string;
    }>('/api/sku-assets/parse-facts', {
      method: 'POST',
      body: JSON.stringify({ rawText }),
    }),

  testImageGenConfig: (payload: {
    imageGenBaseUrl?: string;
    imageGenModel?: string;
    imageGenApiKey?: string;
  }) =>
    request<{
      ok: boolean;
      latencyMs: number;
      model: string;
      baseUrl: string;
      sampleUrl?: string;
      error?: string;
    }>('/api/settings/image-gen/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateTopicPitch: (
    pitchId: string,
    payload: { status?: 'ignored' | 'pending' | 'converted'; opsReply?: string }
  ) =>
    request<{
      ok: boolean;
      pitch: CreatorTopicPitch;
      pitches: CreatorTopicPitch[];
    }>(`/api/admin/topic-pitches/${pitchId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // v4.0 Forbidden Words Graded Replacement Dictionary
  getForbiddenWordRules: () =>
    request<{
      ok: boolean;
      categories: ForbiddenWordCategoryMeta[];
      rules: ForbiddenWordRule[];
      settings: ForbiddenWordSettings;
      totalCount: number;
      activeCount: number;
      customCount: number;
      disabledCount: number;
    }>('/api/settings/forbidden-words'),

  saveForbiddenWordRules: (payload: Partial<ForbiddenWordSettings>) =>
    request<{
      ok: boolean;
      categories: ForbiddenWordCategoryMeta[];
      rules: ForbiddenWordRule[];
      settings: ForbiddenWordSettings;
      totalCount: number;
      activeCount: number;
      customCount: number;
      disabledCount: number;
    }>('/api/settings/forbidden-words', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  resetForbiddenWordRules: () =>
    request<{
      ok: boolean;
      categories: ForbiddenWordCategoryMeta[];
      rules: ForbiddenWordRule[];
      settings: ForbiddenWordSettings;
      totalCount: number;
      activeCount: number;
      customCount: number;
      disabledCount: number;
    }>('/api/settings/forbidden-words/reset', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  replaceForbiddenWordsInPost: (payload: {
    postId?: string;
    creatorId?: string;
    title?: string;
    coverHeadline?: string;
    body?: string;
    videoScript?: VideoScriptData | null;
    tags?: string[];
    adBrief?: AdBrief | null;
  }) =>
    request<{
      ok: boolean;
      title: string;
      coverHeadline: string;
      body: string;
      videoScript?: VideoScriptData;
      replacements: ForbiddenWordReplacementHit[];
      replacedCount: number;
      titleExceededLimit?: boolean;
      titleLength?: number;
    }>('/api/admin/xhs-posts/replace-forbidden', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // v4.0 Single Reference Note Link Parse / Topic Fission / Style Imitation
  parseReferenceNote: (payload: {
    inputUrl?: string;
    noteId?: string;
    manualTitle?: string;
    manualBody?: string;
    manualType?: 'normal' | 'video';
    manualAuthor?: string;
    forceRefresh?: boolean;
  }) =>
    request<{
      ok: boolean;
      fromCache?: boolean;
      needManualFallback?: boolean;
      shareTitleHint?: string;
      error?: string;
      note?: ReferenceNoteSummary & { fullDesc?: string; tags?: string[] };
    }>('/api/admin/topics/reference-note/parse', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  fissionTopicsFromReferenceNote: (payload: {
    creatorId: string;
    inputUrl?: string;
    noteId?: string;
    manualTitle?: string;
    manualBody?: string;
    manualType?: 'normal' | 'video';
    manualAuthor?: string;
    count?: number;
    isAd?: boolean;
    adBrief?: AdBrief | null;
    startDate?: string;
    durationDays?: number;
    forceRefresh?: boolean;
  }) =>
    request<{
      ok: boolean;
      fromCache?: boolean;
      needManualFallback?: boolean;
      error?: string;
      referenceNote?: ReferenceNoteSummary;
      created?: ContentTopic[];
      quota?: { used: number; limit: number; remaining: number };
      contentTopics?: ContentTopic[];
    }>(
      '/api/admin/topics/reference-note/fission',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      135_000
    ),

  adminBorrowNoteToTopics: (payload: {
    creatorId: string;
    noteId?: string;
    noteUrl?: string;
    sourceKind?: 'keyword' | 'benchmark' | 'own';
    sourceQuery?: string;
    noteSnapshot?: Partial<InspirationWallItem & CreatorRecentNoteItem>;
    count?: number;
    isAd?: boolean;
    adBrief?: AdBrief | null;
    startDate?: string;
    durationDays?: number;
  }) =>
    request<{
      ok: boolean;
      borrowMode?: string;
      quotaDegradedToOne?: boolean;
      borrowPairId?: string;
      contentCompleteness: 'full' | 'title_only';
      fetchedViaJustOne: boolean;
      fromCache: boolean;
      usedLlm?: boolean;
      llmProvider?: string;
      referenceNote?: ReferenceNoteSummary;
      created: ContentTopic[];
      quota: { used: number; limit: number; remaining: number };
      contentTopics: ContentTopic[];
    }>(
      '/api/admin/topics/borrow-note',
      {
        method: 'POST',
        body: JSON.stringify({ count: 2, ...payload }),
      },
      135_000
    ),

  generatePostFromReferenceNote: (payload: {
    creatorId: string;
    postId?: string;
    mode?: 'append_candidate' | 'standalone';
    contentFormat?: 'image_post' | 'video_script' | '';
    extraNotes?: string;
    inputUrl?: string;
    noteId?: string;
    manualTitle?: string;
    manualBody?: string;
    manualType?: 'normal' | 'video';
    manualAuthor?: string;
    forceRefresh?: boolean;
    dualVersions?: boolean;
  }) =>
    request<{
      ok: boolean;
      fromCache?: boolean;
      needManualFallback?: boolean;
      shareTitleHint?: string;
      error?: string;
      mode?: 'append_candidate' | 'standalone';
      referenceNote?: ReferenceNoteSummary;
      candidate?: PostStyleCandidate;
      candidates?: PostStyleCandidate[];
      post?: DailyXhsPost;
      xhsPosts?: DailyXhsPost[];
    }>(
      '/api/admin/xhs-posts/reference-note/generate',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      165_000
    ),

  adminAddCreatorMemory: (
    creatorId: string,
    payload: {
      category: AgentMemoryItem['category'];
      content: string;
      source?: string;
    }
  ) =>
    request<{
      memory: AgentMemoryItem;
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(`/api/admin/creators/${creatorId}/memories`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateCreatorMemory: (
    creatorId: string,
    memId: string,
    payload: {
      category?: AgentMemoryItem['category'];
      content?: string;
    }
  ) =>
    request<{
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(`/api/admin/creators/${creatorId}/memories/${memId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeleteCreatorMemory: (creatorId: string, memId: string) =>
    request<{
      creator: CreatorProfile;
      creators: CreatorProfile[];
    }>(`/api/admin/creators/${creatorId}/memories/${memId}`, {
      method: 'DELETE',
    }),

  adminListTopics: () =>
    request<{
      contentTopics: ContentTopic[];
      adCampaigns: AdCampaign[];
      externalViralPool: ExternalViralItem[];
    }>('/api/admin/topics'),

  adminCreateTopic: (payload: {
    creatorId: string;
    title: string;
    summary?: string;
    angleType?: string;
    suggestedTitleHook?: string;
    priority?: 'normal' | 'urgent';
    sourceType?: 'manual' | 'ad_task' | 'ai_comprehensive' | 'ai_chat';
    status?: 'candidate' | 'selected';
    isAd?: boolean;
    adBrief?: Partial<AdBrief>;
    startDate?: string;
    durationDays?: number;
    topicDateStr?: string;
  }) =>
    request<{
      topic: ContentTopic;
      contentTopics: ContentTopic[];
    }>('/api/admin/topics', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateTopic: (
    topicId: string,
    patch: Partial<
      Pick<
        ContentTopic,
        | 'status'
        | 'title'
        | 'summary'
        | 'angleType'
        | 'priority'
        | 'suggestedTitleHook'
        | 'startDate'
        | 'durationDays'
      >
    >
  ) =>
    request<{
      topic: ContentTopic;
      contentTopics: ContentTopic[];
    }>(`/api/admin/topics/${topicId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  adminAdoptTopic: (
    topicId: string,
    payload: {
      startDate?: string;
      durationDays?: number;
      creatorIds?: string[];
      differentiateAngles?: boolean;
      contentFormat?: 'image_post' | 'video_script';
    } = {}
  ) =>
    request<{
      topic: ContentTopic;
      created: ContentTopic[];
      contentTopics: ContentTopic[];
    }>(`/api/admin/topics/${topicId}/adopt`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateTopicGoalCard: (topicId: string, payload: Partial<TopicNoteGoalCard>) =>
    request<{
      ok: boolean;
      topic: ContentTopic;
      contentTopics: ContentTopic[];
    }>(`/api/admin/topics/${topicId}/goal-card`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminRegenerateTopicGoalCard: (
    topicId: string,
    contentFormat?: 'image_post' | 'video_script'
  ) =>
    request<{
      ok: boolean;
      topic: ContentTopic;
      contentTopics: ContentTopic[];
    }>(
      `/api/admin/topics/${topicId}/goal-card/regenerate`,
      {
        method: 'POST',
        body: JSON.stringify(contentFormat ? { contentFormat } : {}),
      },
      90_000
    ),

  adminSyncTopicInspirations: (payload: {
    creatorId: string;
    scope?: 'all' | 'benchmarks' | 'keywords';
    targetQuery?: string;
    noteTypeFilter?: 'all' | 'video';
    forceRefresh?: boolean;
    bypassCooldown?: boolean;
  }) =>
    request<{
      addedCount: number;
      cacheHits: number;
      localCorpusHits?: number;
      warnings: string[];
      pool: ExternalViralItem[];
      externalViralPool: ExternalViralItem[];
      creators?: CreatorProfile[];
    }>('/api/admin/topics/sync-inspirations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminGenerateComprehensiveTopics: (payload: {
    creatorId: string;
    isAd?: boolean;
    count?: number;
    adBrief?: Partial<AdBrief>;
    rawBriefText?: string;
    noteTypeFilter?: 'all' | 'video';
    weights?: Partial<TopicWeightsConfig>;
    tempReferences?: TopicReferenceLink[];
  }) =>
    request<{
      created: ContentTopic[];
      quota: { dateStr: string; isAd: boolean; limit: number; used: number; remaining: number };
      appliedWeights?: {
        requested: TopicWeightsConfig;
        effective: TopicWeightsConfig;
        redistributed: boolean;
        redistributedNote: string;
        slots: { benchmark: number; keyword: number; own: number };
      };
      inspirationSummary: {
        ownNotesCount: number;
        ownCommentsCount: number;
        benchmarkNotesCount: number;
        keywordNotesCount: number;
      };
      contentTopics: ContentTopic[];
      externalViralPool: ExternalViralItem[];
    }>(
      '/api/admin/topics/ai-comprehensive',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      135_000
    ),

  adminTempSearchKeywordTopics: (payload: {
    creatorId?: string;
    keyword: string;
    noteTypeFilter?: 'all' | 'video' | 'normal';
    maxItems?: number;
  }) =>
    request<{
      ok: boolean;
      keyword: string;
      source: string;
      fromCache: boolean;
      items: TopicReferenceLink[];
      error?: string;
    }>(
      '/api/admin/topics/temp-keyword-search',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      45_000
    ),

  adminAttachTopicReferences: (topicId: string, references: TopicReferenceLink[]) =>
    request<{
      ok: boolean;
      topic: ContentTopic;
      contentTopics: ContentTopic[];
    }>(`/api/admin/topics/${topicId}/attach-references`, {
      method: 'POST',
      body: JSON.stringify({ references }),
    }),

  adminTopicChat: (payload: {
    creatorId: string;
    isAd?: boolean;
    messages: TopicChatMessage[];
    adBrief?: Partial<AdBrief>;
  }) =>
    request<{
      reply: string;
    }>(
      '/api/admin/topics/ai-chat',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      90_000
    ),

  adminPolishTopicFromChat: (payload: {
    creatorId: string;
    creatorIds?: string[];
    isAd?: boolean;
    messages?: TopicChatMessage[];
    draftText?: string;
    adBrief?: Partial<AdBrief>;
    rawBriefText?: string;
    startDate?: string;
    durationDays?: number;
    differentiateAngles?: boolean;
    saveAs?: 'candidate' | 'selected';
  }) =>
    request<{
      created: ContentTopic[];
      contentTopics: ContentTopic[];
      adCampaigns?: AdCampaign[];
    }>(
      '/api/admin/topics/ai-polish',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      120_000
    ),

  adminGetTopicHistory: (params?: {
    creatorId?: string;
    orgId?: string;
    dateStr?: string;
    type?: 'all' | 'normal' | 'ad';
  }) => {
    const qs = new URLSearchParams();
    if (params?.creatorId) qs.set('creatorId', params.creatorId);
    if (params?.orgId) qs.set('orgId', params.orgId);
    if (params?.dateStr) qs.set('dateStr', params.dateStr);
    if (params?.type) qs.set('type', params.type);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      items: ContentTopic[];
      availableDates: string[];
      total: number;
    }>(`/api/admin/topics/history${suffix}`);
  },

  adminGetCreatorRecentNotes: (creatorId: string, days = 30) =>
    request<CreatorRecentNotesResponse>(
      `/api/admin/creators/${creatorId}/recent-notes?days=${days}`
    ),

  adminDeleteTopic: (topicId: string) =>
    request<{ ok: boolean; contentTopics: ContentTopic[] }>(`/api/admin/topics/${topicId}`, {
      method: 'DELETE',
    }),

  adminGenerateInternalTopics: (payload: {
    creatorId: string;
    manualNotesText?: string;
    manualCommentsText?: string;
    syncFromApi?: boolean;
    maxCommentNotes?: number;
  }) =>
    request<{
      created: ContentTopic[];
      source?: string;
      warning?: string;
      sampledNotesCount?: number;
      contentTopics: ContentTopic[];
    }>('/api/admin/topics/internal-review/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminSyncExternalViralPool: (payload: {
    creatorId: string;
    manualNoteUrl?: string;
    manualTitle?: string;
    manualSnippet?: string;
    forceRefresh?: boolean;
    cacheHours?: number;
  }) =>
    request<{
      addedCount: number;
      cacheHits: number;
      localCorpusHits?: number;
      warnings: string[];
      pool: ExternalViralItem[];
      externalViralPool: ExternalViralItem[];
    }>('/api/admin/topics/external-viral/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminGenerateExternalTopics: (payload: {
    creatorId: string;
    viralItemIds?: string[];
  }) =>
    request<{
      created: ContentTopic[];
      pool: ExternalViralItem[];
      contentTopics: ContentTopic[];
      externalViralPool: ExternalViralItem[];
    }>('/api/admin/topics/external-viral/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminParseAdBrief: (rawBriefText: string) =>
    request<{ adBrief: AdBrief }>('/api/admin/ad-campaigns/parse-brief', {
      method: 'POST',
      body: JSON.stringify({ rawBriefText }),
    }),

  adminCreateAdCampaign: (payload: {
    orgId: string;
    creatorIds: string[];
    rawBriefText?: string;
    adBrief: Partial<AdBrief>;
  }) =>
    request<{
      campaign: AdCampaign;
      topics: ContentTopic[];
      contentTopics: ContentTopic[];
      adCampaigns: AdCampaign[];
    }>('/api/admin/ad-campaigns', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminSuggestTopicContentPlan: (
    topicId: string,
    payload: {
      contentFormat?: 'image_post' | 'video_script';
      anchorLevelOverride?: 'L0' | 'L1' | 'L2' | 'L3' | '';
      geneCardIdOverride?: string;
      forceRefresh?: boolean;
    } = {}
  ) =>
    request<{
      suggestion: TaskOrchestrationPlan;
      topic?: ContentTopic;
    }>(
      `/api/admin/topics/${topicId}/ai-suggest-plan`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      120_000
    ),

  adminRefreshCreatorContextCache: (creatorId: string) =>
    request<{
      ok: boolean;
      entry: {
        creatorId: string;
        sourceFingerprint: string;
        compactContextText: string;
        compressedBy: 'llm' | 'rule';
        rawContextChars: number;
        cachedContextChars: number;
        savedPercent: number;
        updatedAt: string;
      } | null;
    }>(
      `/api/admin/creators/${creatorId}/context-cache/refresh`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
      60_000
    ),

  adminPlanPostFromTopic: (
    topicId: string,
    payload: {
      existingPostId?: string;
      dateStr?: string;
      contentFormat: 'image_post' | 'video_script';
      title?: string;
      contentPlan?: DailyXhsPost['contentPlan'];
      needTask: boolean;
      enforceOneToOne?: boolean;
      generateDraftNow?: boolean;
      taskTitle?: string;
      taskInstruction?: string;
      requireImage?: boolean;
      minImages?: number;
      productionSpec?: MicroTask['orchestration'] extends undefined ? Record<string, any> : Record<string, any>;
      anchorLevelOverride?: string;
      geneCardIdOverride?: string;
      requireTextOrVoice?: boolean;
      rewardTokens?: number;
      criteriaPrompt?: string;
      examples?: { text?: string; imageUrls?: string[] };
      orchestration?: MicroTask['orchestration'];
      aiOriginalSnapshot?: Record<string, any>;
    }
  ) =>
    request<{
      post: DailyXhsPost;
      task?: MicroTask | null;
      topic: ContentTopic;
      addedRevisionsCount?: number;
      addedRevisions?: TaskRevisionItem[];
      contentTopics: ContentTopic[];
      xhsPosts: DailyXhsPost[];
      microTasks: MicroTask[];
    }>(
      `/api/admin/topics/${topicId}/plan-post`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      165_000
    ),

  adminGetTaskRevisions: (params?: {
    creatorId?: string;
    orgId?: string;
    topicId?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.creatorId) qs.set('creatorId', params.creatorId);
    if (params?.orgId) qs.set('orgId', params.orgId);
    if (params?.topicId) qs.set('topicId', params.topicId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      ok: boolean;
      total: number;
      items: Array<
        TaskRevisionItem & {
          creatorId: string;
          creatorName: string;
          orgId: string;
          orgName: string;
          topicId?: string;
          topicTitle?: string;
          taskId?: string;
          plannedPostId?: string;
          usedLlm?: boolean;
          llmProvider?: string;
          complexity?: 'simple' | 'orchestrated';
        }
      >;
    }>(`/api/admin/task-revisions${suffix}`);
  },

  adminAiRewriteXhsPost: (
    postId: string,
    payload: {
      instruction: string;
      targetSection: 'body' | 'title' | 'video_script' | 'all';
    }
  ) =>
    request<{
      post: DailyXhsPost;
      provider?: string;
      rewrittenBy?: string;
      xhsPosts: DailyXhsPost[];
    }>(
      `/api/admin/xhs-posts/${postId}/ai-rewrite`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      150_000
    ),

  adminRegenerateTaskResearchMaterial: (
    taskId: string,
    payload: { instruction?: string; ifMissingOnly?: boolean } = {}
  ) =>
    request<{
      ok: boolean;
      cached?: boolean;
      task: MicroTask;
      aiContentMaterial: NonNullable<MicroTask['aiContentMaterial']>;
      microTasks: MicroTask[];
    }>(
      `/api/admin/ops-review/tasks/${taskId}/research-material/regenerate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      165_000
    ),

  adminUpdateTaskResearchMaterial: (
    taskId: string,
    payload: { fullResearchText: string }
  ) =>
    request<{
      ok: boolean;
      task: MicroTask;
      aiContentMaterial: NonNullable<MicroTask['aiContentMaterial']>;
      microTasks: MicroTask[];
    }>(
      `/api/admin/ops-review/tasks/${taskId}/research-material`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
      30_000
    ),

  adminRevisePostVisualSlide: (
    postId: string,
    slideIndex: number,
    payload: {
      instruction?: string;
      templateId?: string;
      embedPhotoUrls?: string[];
    }
  ) =>
    request<{
      ok: boolean;
      post: DailyXhsPost;
      slide: NonNullable<DailyXhsPost['visualItems']>[number];
      slideIndex: number;
      revisedBy: string;
      xhsPosts: DailyXhsPost[];
    }>(
      `/api/admin/xhs-posts/${postId}/visual-slides/${slideIndex}/revise`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      120_000
    ),

  adminGetAiEvolutionStatus: () =>
    request<AiEvolutionStatus>('/api/admin/ai-evolution/status'),

  adminGetAiEvolutionVersion: (version: string) =>
    request<{
      ok: boolean;
      snapshot: AiEvolutionSnapshot;
      diffAgainstActive: {
        perLayer: Record<string, { added: string[]; removed: string[] }>;
        totalAdded: number;
        totalRemoved: number;
        totalChanges: number;
      } | null;
      activeVersion: string;
    }>(`/api/admin/ai-evolution/versions/${encodeURIComponent(version)}`),

  adminListAiEvolutionSamples: (params: { stage?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.stage) qs.set('stage', params.stage);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{
      ok: boolean;
      total: number;
      filteredTotal: number;
      countsByStage: Record<string, number>;
      items: AiEvolutionSampleItem[];
    }>(`/api/admin/ai-evolution/samples${suffix}`);
  },

  adminRunAiEvolution: (payload: {
    level?: 'auto' | 'minor' | 'major';
    autoActivateMinor?: boolean;
    dryRun?: boolean;
  } = {}) =>
    request<{
      ok: boolean;
      version: string;
      isMajor: boolean;
      status: string;
      statusSnapshot?: AiEvolutionStatus;
    }>(
      '/api/admin/ai-evolution/evolve',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      120_000
    ),

  adminApproveAiEvolutionVersion: (version: string, note = '') =>
    request<{
      ok: boolean;
      version: string;
      statusSnapshot?: AiEvolutionStatus;
    }>(`/api/admin/ai-evolution/versions/${encodeURIComponent(version)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),

  adminRejectAiEvolutionVersion: (version: string, reason = '') =>
    request<{
      ok: boolean;
      version: string;
      statusSnapshot?: AiEvolutionStatus;
    }>(`/api/admin/ai-evolution/versions/${encodeURIComponent(version)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  adminRollbackAiEvolution: (targetVersion: string, reason = '') =>
    request<{
      ok: boolean;
      activeVersion: string;
      previousVersion: string;
      statusSnapshot?: AiEvolutionStatus;
    }>('/api/admin/ai-evolution/rollback', {
      method: 'POST',
      body: JSON.stringify({ targetVersion, reason }),
    }),

  adminBackupAiEvolution: (reason = 'manual') =>
    request<{
      ok: boolean;
      backup: AiEvolutionBackupItem;
      statusSnapshot?: AiEvolutionStatus;
    }>('/api/admin/ai-evolution/backup', {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  adminToggleAiEvolution: (enabled: boolean) =>
    request<{
      ok: boolean;
      enabled: boolean;
      statusSnapshot?: AiEvolutionStatus;
    }>('/api/admin/ai-evolution/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),

  adminIssueClientReviewShare: (
    postId: string,
    payload: { expiresInHours?: number; reissue?: boolean } = {}
  ) =>
    request<{
      post: DailyXhsPost;
      shareToken: string;
      sharePath: string;
      adComplianceCheck: AdComplianceCheck;
      xhsPosts: DailyXhsPost[];
    }>(`/api/admin/xhs-posts/${postId}/client-review/share`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminClientReviewDecision: (
    postId: string,
    payload: {
      action: 'approve' | 'approve_and_release' | 'request_revision' | 'revoke_link';
      note?: string;
    }
  ) =>
    request<{
      post: DailyXhsPost;
      wecomNotify?: DailyXhsPost['wecomNotify'] | null;
      xhsPosts: DailyXhsPost[];
    }>(`/api/admin/xhs-posts/${postId}/client-review/decision`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminGetOrgInviteAssets: (
    orgId: string,
    payload: {
      envVersion?: 'release' | 'trial' | 'develop';
      forceRefresh?: boolean;
      includeUrlLink?: boolean;
      includeWxaCode?: boolean;
    } = {}
  ) =>
    request<import('./types').OrgInviteAssets>(
      `/api/admin/organizations/${orgId}/invite-assets`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  adminBatchApproveOrgMembers: (orgId: string, creatorIds: string[] = []) =>
    request<{
      ok: boolean;
      approvedCount: number;
      approvedIds: string[];
      creators: CreatorProfile[];
    }>(`/api/admin/organizations/${orgId}/members/batch-approve`, {
      method: 'POST',
      body: JSON.stringify({ creatorIds }),
    }),

  adminBatchDeleteMicroTasks: (taskIds: string[]) =>
    request<{
      ok: boolean;
      deletedCount: number;
      skippedCount: number;
      microTasks: MicroTask[];
      xhsPosts: DailyXhsPost[];
      contentTopics: ContentTopic[];
    }>('/api/admin/micro-tasks/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ taskIds }),
    }),

  getExternalSyncStatus: () =>
    request<{
      ok: boolean;
      syncMeta: ExternalSyncMeta | null;
      config: {
        fuxiOutboxDir: string;
        hermesOutboxDir: string;
        fuxiDirExists: boolean;
        hermesDirExists: boolean;
        intervalMs: number;
      };
    }>('/api/admin/external-sync/status'),

  runExternalSync: () =>
    request<{
      ok: boolean;
      mutated: boolean;
      error?: string;
      syncMeta: ExternalSyncMeta;
      contentTopics: ContentTopic[];
      xhsPosts: DailyXhsPost[];
    }>('/api/admin/external-sync/run', { method: 'POST' }),

  rateTopic: (topicId: string, payload: { grade: 'good' | 'pass' | 'fail'; note?: string }) =>
    request<{
      ok: boolean;
      topic: ContentTopic;
      contentTopics: ContentTopic[];
      selectionMeta?: TopicSelectionMeta | null;
    }>(
      `/api/admin/topics/${encodeURIComponent(topicId)}/rate`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  approveTopic: (
    topicId: string,
    payload: { priority?: 'P0' | 'P1'; note?: string; preferredStyleId?: string | null } = {}
  ) =>
    request<{
      ok: boolean;
      topic: ContentTopic;
      contentTopics: ContentTopic[];
      selectionMeta?: TopicSelectionMeta | null;
    }>(
      `/api/admin/topics/${encodeURIComponent(topicId)}/approve`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  unapproveTopic: (topicId: string) =>
    request<{ ok: boolean; topic: ContentTopic; contentTopics: ContentTopic[] }>(
      `/api/admin/topics/${encodeURIComponent(topicId)}/unapprove`,
      { method: 'POST' }
    ),

  skipTopic: (topicId: string, skipped = true) =>
    request<{ ok: boolean; topic: ContentTopic; contentTopics: ContentTopic[] }>(
      `/api/admin/topics/${encodeURIComponent(topicId)}/skip`,
      { method: 'POST', body: JSON.stringify({ skipped }) }
    ),

  restoreSkippedTopics: (payload: { creatorId: string; date?: string }) =>
    request<{ ok: boolean; restoredCount: number; contentTopics: ContentTopic[] }>(
      '/api/admin/topics/restore-skipped',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  setTopicPreferredStyle: (topicId: string, styleId: string | null) =>
    request<{ ok: boolean; topic: ContentTopic; contentTopics: ContentTopic[] }>(
      `/api/admin/topics/${encodeURIComponent(topicId)}/preferred-style`,
      { method: 'PATCH', body: JSON.stringify({ styleId }) }
    ),

  getAssetLibrarySkus: (
    params: {
      search?: string;
      category?: string;
      brand?: string;
      priceTier?: string;
      refreshTier?: string;
      status?: string;
      hasAcid?: string;
      assetStatus?: string;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString();
    return request<FuxiSkuCatalogResponse>(
      `/api/admin/asset-library/skus${suffix ? `?${suffix}` : ''}`
    );
  },

  getAssetLibraryTemplates: (
    params: {
      creatorId?: string;
      benchmarkXhsUserId?: string;
      archetype?: string;
      requiresSku?: string;
      search?: string;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString();
    return request<HermesTemplateCatalogResponse>(
      `/api/admin/asset-library/templates${suffix ? `?${suffix}` : ''}`
    );
  },

  getApprovedTopicsOutbox: (params: { date?: string; bloggerId?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.date) qs.set('date', params.date);
    if (params.bloggerId) qs.set('bloggerId', params.bloggerId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<Record<string, unknown>>(`/api/admin/topics/approved-outbox${suffix}`);
  },

  adReviewTopic: (
    topicId: string,
    payload: { decision: 'exclude' | 'keep'; reason?: string }
  ) =>
    request<{ ok: boolean; topic: ContentTopic; contentTopics: ContentTopic[] }>(
      `/api/admin/topics/${encodeURIComponent(topicId)}/ad-review`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  batchExcludeGrayTopics: (
    payload: {
      topicIds?: string[];
      date?: string;
      bloggerId?: string;
      trackId?: string;
      reason?: string;
    } = {}
  ) =>
    request<{
      ok: boolean;
      excludedCount: number;
      excludedIds: string[];
      contentTopics: ContentTopic[];
    }>('/api/admin/topics/ad-review/batch-exclude-gray', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getTrackGroups: () =>
    request<{ ok: boolean; trackGroups: TrackGroup[] }>('/api/admin/track-groups'),

  updateTrackGroups: (trackGroups: TrackGroup[]) =>
    request<{ ok: boolean; trackGroups: TrackGroup[]; creators: CreatorProfile[] }>(
      '/api/admin/track-groups',
      { method: 'PUT', body: JSON.stringify({ trackGroups }) }
    ),

  getSharedProfiles: (orgId?: string) =>
    request<{
      ok: boolean;
      snapshotPath: string;
      fileExists: boolean;
      exportMeta: SharedProfileExportMeta | null;
      snapshot: SharedProfilesSnapshot;
    }>(`/api/admin/shared-profiles${orgId ? `?orgId=${encodeURIComponent(orgId)}` : ''}`),

  exportSharedProfiles: (orgId?: string) =>
    request<{
      ok: boolean;
      snapshotPath: string;
      exportedAt: string;
      exportMeta: SharedProfileExportMeta;
      snapshot: SharedProfilesSnapshot;
    }>('/api/admin/shared-profiles/export', {
      method: 'POST',
      body: JSON.stringify(orgId ? { orgId } : {}),
    }),

  dispatchXhsPost: (postId: string, payload: { notifyWecom?: boolean } = {}) =>
    request<{
      ok: boolean;
      post: DailyXhsPost;
      wecomNotify?: DailyXhsPost['wecomNotify'] | null;
      xhsPosts: DailyXhsPost[];
    }>(`/api/admin/xhs-posts/${encodeURIComponent(postId)}/dispatch`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteXhsPost: (postId: string) =>
    request<{ ok: boolean; deletedId: string; xhsPosts: DailyXhsPost[] }>(
      `/api/admin/xhs-posts/${encodeURIComponent(postId)}`,
      { method: 'DELETE' }
    ),

  rateXhsPost: (postId: string, payload: { grade: 'pass' | 'fail'; reason: string }) =>
    request<{ ok: boolean; post: DailyXhsPost; xhsPosts: DailyXhsPost[] }>(
      `/api/admin/xhs-posts/${encodeURIComponent(postId)}/rate`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  requestRegenerateXhsPost: (postId: string, feedback: string) =>
    request<{
      ok: boolean;
      request: NoteRegenerationRequest;
      post: DailyXhsPost;
      xhsPosts: DailyXhsPost[];
    }>(`/api/admin/xhs-posts/${encodeURIComponent(postId)}/request-regenerate`, {
      method: 'POST',
      body: JSON.stringify({ feedback }),
    }),

  cancelRegenerateXhsPost: (postId: string) =>
    request<{ ok: boolean; post: DailyXhsPost; xhsPosts: DailyXhsPost[] }>(
      `/api/admin/xhs-posts/${encodeURIComponent(postId)}/cancel-regenerate`,
      { method: 'POST' }
    ),

  getRegenerationQueue: (
    params: {
      status?: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'all';
      bloggerId?: string;
      topicId?: string;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.bloggerId) qs.set('bloggerId', params.bloggerId);
    if (params.topicId) qs.set('topicId', params.topicId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ ok: boolean; items: NoteRegenerationRequest[] }>(
      `/api/admin/regeneration-queue${suffix}`
    );
  },

  updateRegenerationProgress: (
    requestId: string,
    payload: {
      status?: 'pending' | 'running' | 'failed';
      stage?: NoteRegenerationRequest['stage'];
      progress?: number;
      progressMessage?: string;
      error?: string;
    }
  ) =>
    request<{ ok: boolean; item: NoteRegenerationRequest }>(
      `/api/admin/regeneration-queue/${encodeURIComponent(requestId)}/progress`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  exportRatingsJson: (params: { type?: 'topics' | 'notes' | 'all'; date?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.type) qs.set('type', params.type);
    if (params.date) qs.set('date', params.date);
    qs.set('format', 'json');
    return request<{
      exportedAt: string;
      dateFilter: string | null;
      topics?: Array<Record<string, unknown>>;
      notes?: Array<Record<string, unknown>>;
    }>(`/api/admin/ratings/export?${qs.toString()}`);
  },

  downloadRatingsFile: async (params: {
    type: 'topics' | 'notes';
    format: 'json' | 'csv';
    date?: string;
  }) => {
    const qs = new URLSearchParams();
    qs.set('type', params.type);
    qs.set('format', params.format);
    if (params.date) qs.set('date', params.date);
    const token = getAdminToken();
    const res = await fetch(`./api/admin/ratings/export?${qs.toString()}`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: '导出失败' }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `showme-${params.type === 'topics' ? 'topic' : 'note'}-ratings-${params.date || 'all'}.${params.format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  // Internal Blogger Note Monitoring (Huitun dual-track + 8 milestones + weekly manual export)
  getNoteMonitorOverview: (
    params: {
      creatorId?: string;
      sourceKind?: 'all' | 'pipeline' | 'organic';
      trackingStatus?: 'all' | 'active' | 'archived_30d' | 'deleted';
      search?: string;
    } = {}
  ) => {
    const qs = new URLSearchParams();
    if (params.creatorId) qs.set('creatorId', params.creatorId);
    if (params.sourceKind && params.sourceKind !== 'all') qs.set('sourceKind', params.sourceKind);
    if (params.trackingStatus && params.trackingStatus !== 'all') {
      qs.set('trackingStatus', params.trackingStatus);
    }
    if (params.search) qs.set('search', params.search);
    const suffix = qs.toString();
    return request<NoteMonitorOverviewResponse>(
      `/api/admin/note-monitor/overview${suffix ? `?${suffix}` : ''}`
    );
  },

  getNoteMonitorDetail: (trackedNoteId: string) =>
    request<NoteMonitorDetailResponse>(
      `/api/admin/note-monitor/notes/${encodeURIComponent(trackedNoteId)}`
    ),

  triggerNoteMonitorPoll: (
    payload: { creatorId?: string; bootstrapBaseline?: boolean; forceAnchorDetail?: boolean } = {}
  ) =>
    request<{
      ok: boolean;
      skipped?: boolean;
      authExpired?: boolean;
      reason?: string;
      error?: string;
      summary?: NoteMonitorOverviewResponse['huitunHealth']['lastSummary'];
      overview: NoteMonitorOverviewResponse;
    }>('/api/admin/note-monitor/poll', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateNoteMonitorManualMetrics: (
    trackedNoteId: string,
    payload: {
      exposure?: number | string | null;
      ctr?: number | string | null;
      fansGained?: number | string | null;
      note?: string;
    }
  ) =>
    request<{ ok: boolean; note: NoteMonitorRecord; dbMutated: boolean }>(
      `/api/admin/note-monitor/notes/${encodeURIComponent(trackedNoteId)}/manual-metrics`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  linkNoteMonitorPost: (trackedNoteId: string, xhsPostId: string | null) =>
    request<{ ok: boolean; note: NoteMonitorRecord; dbMutated: boolean }>(
      `/api/admin/note-monitor/notes/${encodeURIComponent(trackedNoteId)}/link-post`,
      {
        method: 'POST',
        body: JSON.stringify({ xhsPostId }),
      }
    ),

  downloadNoteMonitorExport: async (params: {
    format: 'fuxi_jsonl' | 'hermes_jsonl' | 'csv';
    milestone?: string;
    sourceKind?: 'all' | 'pipeline' | 'organic';
    since?: string;
    until?: string;
    onlyUnexported?: boolean;
    markExported?: boolean;
  }) => {
    const qs = new URLSearchParams();
    qs.set('format', params.format);
    if (params.milestone) qs.set('milestone', params.milestone);
    if (params.sourceKind) qs.set('sourceKind', params.sourceKind);
    if (params.since) qs.set('since', params.since);
    if (params.until) qs.set('until', params.until);
    if (params.onlyUnexported) qs.set('onlyUnexported', '1');
    if (params.markExported) qs.set('markExported', '1');
    const token = getAdminToken();
    const res = await fetch(`./api/admin/note-monitor/export?${qs.toString()}`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: '导出失败' }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    const count = Number(res.headers.get('X-ShowMe-Export-Count') || '0');
    const disp = res.headers.get('Content-Disposition') || '';
    const fnMatch = disp.match(/filename="([^"]+)"/);
    const filename =
      fnMatch?.[1] ||
      `showme-note-monitor.${params.format === 'csv' ? 'csv' : 'jsonl'}`;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { count, filename };
  },

  // Login-free root-absolute fetch so /preview/:shareToken never resolves to /preview/api/...
  getPublicPostPreview: async (shareToken: string): Promise<PublicPostPreviewData> => {
    const res = await fetch(`/api/public/post-preview/${encodeURIComponent(shareToken)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: '预览链接无效或已失效' }));
      const thrown = new Error(err.error || `HTTP ${res.status}`) as Error & { status?: number };
      thrown.status = res.status;
      throw thrown;
    }
    return res.json() as Promise<PublicPostPreviewData>;
  },
};
