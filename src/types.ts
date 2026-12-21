export type UserRole = 'guest' | 'creator' | 'org' | 'admin';

export type AccountType = 'org_member' | 'individual' | 'platform_ai';

export type OwnershipType =
  | 'company_asset'
  | 'employee_personal'
  | 'individual_owned'
  | 'platform_owned';

export type PublishStrategy = 'auto_full' | 'review_then_auto' | 'mvp_assist';

export type TaskGenerationMode = 'ai_auto' | 'material_task';

export type TaskStatus = 'pending_input' | 'draft_ready' | 'scheduled' | 'published';

export type LifecycleStage = 'cold_start' | 'growth' | 'monetization';

export interface TokenRules {
  dailyFree: number;
  generate: number;
  publish: number;
  replyComment: number;
  compilePlan: number;
  materialReward: number;
  inviteReward: number;
  registerBonus: number;
}

export interface TokenLedgerItem {
  id: string;
  time: string;
  delta: number;
  reason: string;
  pool: 'personal' | 'org' | 'platform';
}

export interface WorkLogItem {
  id: string;
  time: string;
  type: 'publish' | 'comment' | 'generate';
  summary: string;
  impact: string;
}

export interface BenchmarkAccountItem {
  id: string;
  nickname: string;
  rawInput: string;
  xhsUserId?: string;
  styleNote?: string;
  lastSyncedAt?: string;
  addedAt?: string;
  lockedUntil?: string;
}

export interface StyleBlueprintCandidate {
  id: string;
  kind: 'self_style' | 'benchmark_style';
  label: string;
  targetName: string;
  targetXhsId?: string;
  enabled: boolean;
  lockedRequired?: boolean;
  knowledgeHit: boolean;
  sourceLabel: string;
  styleSummary: string;
}

export interface AiPreReviewCheckItem {
  item: string;
  passed: boolean;
  note: string;
}

export interface AiPreReviewResult {
  status: 'pending' | 'ready';
  suggestedDecision: 'approve' | 'reject';
  score: number;
  summary: string;
  opinion: string;
  checklist: AiPreReviewCheckItem[];
  visionReserved: boolean;
  usedLlm: boolean;
  llmProvider: string;
  submissionAt?: string;
  generatedAt: string;
}

export interface ReviewConsistencyStats {
  total: number;
  agreed: number;
  agreementRate: number;
  recentTotal: number;
  recentAgreed: number;
  recentAgreementRate: number;
  opinionEditedCount: number;
}

export interface PostStyleCandidate {
  id: string;
  styleId: string;
  kind: 'self_style' | 'benchmark_style';
  styleLabel: string;
  targetName: string;
  knowledgeHit: boolean;
  sourceLabel: string;
  title: string;
  coverHeadline: string;
  body: string;
  tags: string[];
  imageUrls: string[];
  videoScript?: VideoScriptData | null;
  generatedBy: 'llm' | 'rule_fallback';
  llmProvider?: string;
  generatedAt: string;
}

export interface AdBrief {
  brandName: string;
  productName: string;
  sellingPoints: string[];
  mustIncludeKeywords: string[];
  forbiddenWords: string[];
  adTone: string;
  draftDeadline?: string;
  publishDeadline?: string;
}

export interface ViralFormula {
  emotionHook: string;
  titleTemplate: string;
  structureSteps: string[];
  saveCommentTrigger: string;
}

export interface OrgInviteAssets {
  ok: boolean;
  orgId: string;
  orgName: string;
  inviteToken: string;
  inviteCopyText: string;
  urlLink: string;
  urlLinkEnvVersion?: string;
  expiresInDays?: number;
  urlLinkWarning?: string;
  wxaCodeUrl: string;
  wxaCodeScene?: string;
  wxaCodeWarning?: string;
}

export interface TopicDuplicateWarning {
  isDuplicate: boolean;
  matchedTitle: string;
  matchedSource: '历史笔记' | '历史已确认选题';
  matchedDate?: string;
  matchedTerms?: string[];
  reason: string;
}

export interface ContentTopic {
  id: string;
  orgId: string;
  creatorId: string;
  sourceType:
    | 'internal_review'
    | 'external_viral'
    | 'ad_task'
    | 'manual'
    | 'ai_comprehensive'
    | 'ai_chat';
  status: 'candidate' | 'selected' | 'in_progress' | 'completed' | 'archived';
  title: string;
  summary: string;
  angleType: string;
  suggestedTitleHook?: string;
  whyThisWorks?: string;
  duplicateWarning?: TopicDuplicateWarning | null;
  priority: 'normal' | 'urgent';
  isAd: boolean;
  topicDateStr?: string;
  confirmedDateStr?: string;
  confirmedAt?: string;
  expiresAt?: string;
  startDate?: string;
  endDate?: string;
  durationDays?: number;
  batchId?: string;
  inspirationSources?: string[];
  adCampaignId?: string;
  adBrief?: AdBrief;
  sourceEvidence?: {
    originNoteId?: string;
    originNoteTitle: string;
    metricsSnapshot?: { likes: number; collected: number; comments: number };
    quotes: string[];
  };
  viralRef?: {
    sourceNoteId: string;
    noteUrl?: string;
    originTitle: string;
    authorNickname?: string;
    likes?: number;
    viralFormula: ViralFormula;
    differentiationNote?: string;
  };
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdCampaign {
  id: string;
  orgId: string;
  brandName: string;
  productName: string;
  rawBriefText: string;
  adBrief: AdBrief;
  assignedCreatorIds: string[];
  topicIds: string[];
  status: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalViralItem {
  id: string;
  orgId: string;
  creatorId: string;
  sourceKind: 'keyword' | 'benchmark_account' | 'manual_url';
  sourceQuery: string;
  xhsNoteId: string;
  noteUrl?: string;
  authorNickname?: string;
  title: string;
  descSnippet?: string;
  coverUrl?: string;
  noteType?: 'normal' | 'video';
  metrics?: { likes: number; collected: number; comments: number };
  viralFormula?: ViralFormula;
  createTime?: number;
  timeDesc?: string;
  inRecent30Days?: boolean;
  fetchedAt: string;
  expiresAt?: string;
}

export interface CreatorRecentNoteComment {
  content: string;
  likes: number;
  authorNickname?: string;
  createTime?: string;
}

export interface CreatorRecentNoteItem {
  noteId: string;
  title: string;
  type: 'normal' | 'video';
  likes: number;
  collected: number;
  comments: number;
  coverUrl?: string;
  images?: string[];
  descSnippet?: string;
  fullDesc?: string;
  tags?: string[];
  noteUrl?: string;
  ipLocation?: string;
  createTime?: number;
  timeDesc?: string;
  publishDateStr?: string;
  inLast30Days?: boolean;
  topComments: CreatorRecentNoteComment[];
}

export interface CreatorRecentNotesResponse {
  ok: boolean;
  source: string;
  days: number;
  totalNotes: number;
  notesWithCommentsCount: number;
  groupedByDate: Array<{
    dateStr: string;
    label: string;
    notes: CreatorRecentNoteItem[];
  }>;
  notes: CreatorRecentNoteItem[];
}

export interface TopicChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface VideoScriptSegment {
  durationSec?: number;
  spokenText: string;
  visualTip: string;
}

export interface VideoScriptData {
  hook3s: string;
  segments: VideoScriptSegment[];
  endingCta: string;
}

export interface AdComplianceCheck {
  passed: boolean;
  checkedAt: string;
  missingKeywords: string[];
  missingSellingPoints: string[];
  hitForbiddenWords: string[];
  hitPlatformRiskWords: string[];
  titleTooLong?: boolean;
}

export interface ClientReviewMeta {
  shareToken: string;
  tokenCreatedAt: string;
  expiresAt?: string;
  status: 'pending' | 'approved' | 'revision_requested';
  note?: string;
  confirmedAt?: string;
  confirmedBy?: string;
}

export interface PublicPostPreviewData {
  title: string;
  contentFormat: 'image_post' | 'video_script';
  coverHeadline?: string;
  body: string;
  tags: string[];
  coverUrl: string;
  imageUrls: string[];
  videoScript?: VideoScriptData | null;
  authorDisplayName: string;
  authorAvatarText: string;
  brandName?: string;
  productName?: string;
  publishDeadline?: string;
  reviewStatus: string;
  tokenCreatedAt?: string;
  expiresAt?: string;
}

export interface AgentMemoryItem {
  id: string;
  category: '人设标签' | '表达习惯' | '真实经历' | '商业偏好';
  content: string;
  source: string;
  originTaskId?: string;
  learnedAt: string;
}

export interface CommentReplyPair {
  question: string;
  reply: string;
}

export interface XhsNoteDraft {
  strategyNote?: string;
  title: string;
  alternativeTitles?: string[];
  coverHeadline: string;
  coverSubline: string;
  coverTheme: 'rose' | 'indigo' | 'emerald' | 'amber';
  body: string;
  tags: string[];
  methodologyName: string;
  humanScore: number;
  seoScore: number;
  imageUrl?: string;
  commentReplies?: CommentReplyPair[];
}

export interface QaStageItem {
  stage: 'vision' | 'compliance' | 'human_voice' | 'dedup';
  label: string;
  status: 'green' | 'yellow' | 'red';
  summary: string;
  detail: string;
}

export interface QaReport {
  passed: boolean;
  overallStatus: 'green' | 'yellow' | 'red';
  humanScore: number;
  similarityPct: number;
  replacedCount: number;
  stages: QaStageItem[];
}

export interface ContentTask {
  id: string;
  creatorId: string;
  archetypeId?: string;
  lifecycleStage?: LifecycleStage;
  dateLabel: string;
  dayShort: string;
  title: string;
  generationMode: TaskGenerationMode;
  status: TaskStatus;
  methodologyTag: string;
  promptForUser?: string;
  sampleUserInput?: string;
  userInputText?: string;
  userImageUrl?: string;
  userImageUrls?: string[];
  posterUrl?: string;
  qaReport?: QaReport;
  publishedNoteUrl?: string;
  publishedAt?: string;
  publishedDate?: string;
  memoryGain?: string;
  draft: XhsNoteDraft;
  metrics?: {
    views: number;
    likes: number;
    saves: number;
    comments: number;
  };
}

export type AdminRole = 'super_admin' | 'operator' | 'org_manager';

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  role: AdminRole;
  allowedOrgIds?: string[];
  canOperateWorkspace?: boolean;
  createdAt?: string;
}

export type CreatorOnboardingStatus =
  | 'pending_org_approval'
  | 'pending_plan'
  | 'plan_sent'
  | 'revision_requested'
  | 'active';

export interface OnboardingBoundaries {
  canShowFace: boolean;
  canRecordVoice: boolean;
  canShootWorkplace: boolean;
}

export interface BloggerGoals {
  targetFollowers: string;
  targetMonthlyAdIncome: string;
  liveStreamPlan: string;
}

export interface OnboardingProfile {
  mode?: 'standard' | 'mcn_blogger_goals';
  occupationCategory: string;
  occupationDetail: string;
  strengths: string[];
  boundaries: OnboardingBoundaries;
  bloggerGoals?: BloggerGoals | null;
  submittedAt?: string;
}

export interface ViralNoteTemplate {
  id: string;
  name: string;
  applicableIndustries: string;
  hookFormula: string;
  structureGuide: string;
  enabled: boolean;
}

export interface OperatorKnowledgeBase {
  updatedAt?: string;
  operatorSopText: string;
  viralTemplates: ViralNoteTemplate[];
}

export interface XhsDiagnosisReport {
  status: 'fetching' | 'completed' | 'not_found' | 'pending_token' | 'failed';
  source?: 'justoneapi' | 'local_knowledge_corpus' | 'xhs_notes_cache' | 'manual_paste' | 'zero_start_eval';
  fetchedAt?: string;
  auntieTitle?: string;
  overallScore?: number;
  scoreAvailable?: boolean;
  headlineVerdict?: string;
  rawInput?: string;
  xhsUserId?: string;
  error?: string;
  profileSnapshot?: {
    nickname?: string;
    redId?: string;
    bio?: string;
    avatarUrl?: string;
    followersText?: string;
    likedCount?: number;
    collectedCount?: number;
    ipLocation?: string;
    officialVerify?: string;
  } | null;
  recentNotesSample?: Array<{
    noteId: string;
    title: string;
    type: 'normal' | 'video';
    likes: number;
    collected: number;
    comments: number;
    coverUrl?: string;
    descSnippet?: string;
  }>;
  metrics?: {
    sampledNotesCount: number;
    avgLikes: number;
    avgCollected: number;
    avgComments: number;
    imageNoteRatio: number;
  };
  pastStyleSummary?: string;
  weaknesses?: string[];
  improvementSuggestions?: string[];
  accountDecision?: 'upgrade_existing' | 'pivot_existing' | 'recommend_new';
  accountDecisionLabel?: string;
}

export interface AccountPlanRevisionItem {
  id: string;
  planVersion: number;
  fieldKey: string;
  fieldLabel: string;
  aiOriginalValue: unknown;
  previousValue: unknown;
  revisedValue: unknown;
  editedBy: string;
  editedAt: string;
  source: 'human_edit';
}

export interface AccountPositioningPlan {
  planVersion: number;
  mode: 'existing_account' | 'new_account';
  status: 'draft' | 'sent' | 'revision_requested' | 'confirmed';
  auntieHeader?: string;
  currentDiagnosisSummary?: string;
  matrixRole?: string;
  orgBrandCard?: {
    honorTitle: string;
    roleBadge: string;
    dutyVision: string;
    incentiveRule: string;
  } | null;
  positioningTitle: string;
  whatWeBuild: string;
  visualFormat: string;
  contentPillars: Array<{
    ratio: string;
    title: string;
    example: string;
  }>;
  highlightBullets?: Array<{
    prefix: string;
    highlight: string;
    suffix: string;
  }>;
  timelineStages?: Array<{
    stageNo: string;
    period: string;
    title: string;
    desc: string;
    badgeText: string;
  }>;
  whyThisDirection: string;
  growthAndIncomeHope?: {
    day30Target: string;
    day90Target: string;
    monthlyIncomeRange: string;
    incomeBreakdown: string;
  } | null;
  expectedNickname?: string;
  expectedBio?: string;
  collaborationPact?: {
    whatYouDoDaily: string[];
    whatShowMeDoesForYou: string[];
  };
  oldAccountSection?: {
    pastStyleSummary: string;
    weaknesses: string[];
    improvementSuggestions: string[];
    accountDecisionLabel: string;
  } | null;
  starterKit?: {
    suggestedNicknames: string[];
    avatarDirection: string;
    bioLines: string[];
  };
  dailyCollaborationGuide: string[];
  generatedAt?: string;
  sentAt?: string;
  confirmedAt?: string;
  activatedByAdmin?: string;
  activatedAt?: string;
  revisionRequestNote?: string;
  revisionRequestedAt?: string;
  updatedBy?: string;
  updatedAt?: string;
  wecomNotify?: {
    sent: boolean;
    channel: string;
    target?: string;
    sentAt?: string;
    urlLink?: string;
    note: string;
    preview?: string;
  };
  aiOriginalSnapshot?: Record<string, unknown> | null;
  planRevisions?: AccountPlanRevisionItem[];
}

export interface CreatorInboxNotification {
  id: string;
  type: 'persona_update' | 'account_plan_update' | 'profile_drift' | 'ops_notice';
  title: string;
  content: string;
  actionTarget: 'plan' | 'profile' | 'none';
  actionLabel?: string;
  autoPopup: boolean;
  popupDismissed?: boolean;
  read: boolean;
  createdBy?: string;
  createdAt: string;
  readAt?: string;
}

export interface CreatorProfile {
  id: string;
  name: string;
  wecomUserId?: string;
  wecomExternalUserId?: string;
  wechatFriendAdded?: boolean;
  wechatFriendAddedAt?: string;
  inboxNotifications?: CreatorInboxNotification[];
  bindPin?: string;
  loginAccount?: string;
  loginPassword?: string;
  hasLoginPassword?: boolean;
  avatarText: string;
  avatarBg: string;
  roleTitle: string;
  accountType: AccountType;
  ownershipType: OwnershipType;
  orgId?: string;
  orgName?: string;
  agentName: string;
  agentSlogan: string;
  understandingScore: number;
  xhsHandle: string;
  xhsAccountId?: string;
  contactInfo?: string;
  niche?: string;
  personaNotes?: string;
  defaultBenchmarkBlogger?: string;
  defaultBenchmarkStyle?: string;
  defaultKeywords?: string[];
  monitorKeywords?: string[];
  benchmarkAccounts?: BenchmarkAccountItem[];
  defaultReviewMode?: 'ai_auto' | 'manual';
  autoReleaseXhsPost?: boolean;
  opsFeedbackNotes?: Array<{
    id: string;
    dateStr: string;
    postId?: string;
    note: string;
    createdAt: string;
  }>;
  mpBound?: boolean;
  mpOpenIdMasked?: string;
  profileCompleted?: boolean;
  onboardingStatus?: CreatorOnboardingStatus;
  entryType?: 'org' | 'individual';
  orgAdmissionStatus?: 'approved' | 'pending_approval' | 'removed';
  orgRemovedNotice?: {
    orgId?: string;
    orgName: string;
    reasonType?: 'application_declined' | 'removed_from_org';
    removedAt?: string;
    message: string;
  } | null;
  extraPersonaRefineCredits?: number;
  pointRedemptions?: Array<{
    id: string;
    perkKey: string;
    title: string;
    cost: number;
    status: 'fulfilled' | 'pending_fulfill';
    createdAt: string;
  }>;
  profileDriftAlert?: {
    detectedAt?: string;
    detectedLabel?: string;
    changedFields?: string[];
    currentNickname?: string;
    expectedNickname?: string;
    signature?: string;
    message: string;
  } | null;
  monthlyPersonaOptimizeMonth?: string;
  personaOptimizeRequest?: {
    requestedAt?: string;
    month?: string;
    note?: string;
    status?: 'pending' | 'completed';
  } | null;
  materialPoolCount?: number;
  lastDepletionNudgeDate?: string;
  lastXhsInspectedAt?: string;
  hasXhsAccount?: boolean;
  wecomMobile?: string;
  onboardingProfile?: OnboardingProfile | null;
  xhsDiagnosis?: XhsDiagnosisReport | null;
  accountPlan?: AccountPositioningPlan | null;
  xhsFollowers: number;
  xhsBoundQr: boolean;
  publishStrategy: PublishStrategy;
  inviteCode: string;
  invitedCount: number;
  tokenBalance: number;
  dailyFreeClaimedDate?: string;
  orgTokenQuota: number;
  orgTokenUsed: number;
  tokenLedger: TokenLedgerItem[];
  revenueBreakdown: {
    orgCommission: number;
    externalAdsNet: number;
    totalMonthly: number;
  };
  taskExecution: {
    weeklyAssigned: number;
    weeklyCompleted: number;
    lastActive: string;
  };
  weeklyWorkLogs: WorkLogItem[];
  publicPitch: {
    monthlyIncomeText: string;
    whatAgentDoes: string;
    whatHumanDoes: string;
    dailyMinutes: string;
    ownerBio: string;
  };
  memories: AgentMemoryItem[];
}

export interface CommentInsight {
  id: string;
  creatorName: string;
  noteTitle: string;
  commenter: string;
  content: string;
  intent: string;
  sentiment: 'positive' | 'neutral' | 'negative';
  time: string;
  replied: boolean;
}

export interface OrgContract {
  contractNo: string;
  tierName: string;
  billingModel: 'subscription_only' | 'subscription_plus_revshare';
  seatLimit: number;
  monthlyFee: number;
  monthlyTokenPool: number;
  remainingTokenPool: number;
  defaultOwnership: 'company_asset' | 'employee_personal';
  revShare: {
    creator: number;
    org: number;
    platform: number;
  };
  startDate: string;
  endDate: string;
  status: 'active' | 'paused';
  monthlyGmvEstimate: number;
  platformSettleAmount: number;
  settlementStatus: 'pending' | 'settled';
}

export interface WecomConfig {
  enabled: boolean;
  webhookUrl: string;
  morningTime: string;
  eveningTime: string;
  notifyOnPublish: boolean;
  lastMorningPushDate?: string;
  lastEveningPushDate?: string;
  lastPushPreview?: string;
  lastPushAt?: string;
}

export interface Organization {
  id: string;
  orgName: string;
  inviteToken: string;
  industry: string;
  orgType?: 'mcn' | 'enterprise_kos';
  onboardingConfig?: {
    mode: 'standard' | 'mcn_blogger_goals';
    defaultNiche?: string;
  };
  mcnFeatures?: {
    disableLegacyFiller: boolean;
    allowDualRolePortal: boolean;
    instantDraftOnApprove: boolean;
    enableClientReview: boolean;
    showBriefHintToggle: boolean;
  };
  coreSellingPoints: string[];
  seoKeywords: string[];
  forbiddenWords: string[];
  competitorWords: string[];
  incentiveNote?: string;
  brandTone?: string;
  contentRatio: {
    personaDaily: number;
    knowledgeGain: number;
    softSeeding: number;
  };
  contract: OrgContract;
  commentInsights: CommentInsight[];
  wecomConfig?: WecomConfig;
}

export interface LifecyclePlaybook {
  stage: LifecycleStage;
  label: string;
  followerRange: string;
  goal: string;
  materialCadence: string;
  preferredArchetypes: string[];
  ratio: {
    interaction: number;
    authority: number;
    seeding: number;
  };
}

export interface NoteArchetype {
  id: string;
  name: string;
  vertical: string;
  source: string;
  requiresMaterial: boolean;
  materialPromptTemplate: string;
  hookPattern: string;
  coverStyle: string;
  structureSteps: string[];
  weightScore: number;
  usageCount: number;
  avgEngagementRate: number;
  enabled: boolean;
}

export interface LexiconRule {
  id: string;
  category: string;
  badPrWord: string;
  humanReplacements: string[];
}

export interface CommentPlaybookItem {
  intent: string;
  examples: string[];
}

export interface EvolutionLog {
  id: string;
  version: string;
  date: string;
  source: string;
  summary: string;
}

export interface MethodologyState {
  version: string;
  name: string;
  updatedAt: string;
  lifecyclePlaybooks: LifecyclePlaybook[];
  archetypes: NoteArchetype[];
  lexicon: LexiconRule[];
  bannedWords: string[];
  commentPlaybook: CommentPlaybookItem[];
  evolutionLogs: EvolutionLog[];
}

export interface RedTeamIssue {
  type: string;
  severity: 'high' | 'medium' | 'low';
  word: string;
  message: string;
  suggestion: string;
}

export interface RedTeamResult {
  passed: boolean;
  humanScore: number;
  issues: RedTeamIssue[];
  autoFixedText: string;
}

export interface LlmConfig {
  enabled: boolean;
  primaryProvider?: 'gemini' | 'deepseek';
  geminiBaseUrl?: string;
  geminiModel?: string;
  geminiApiKey?: string;
  hasGeminiApiKey?: boolean;
  fallbackEnabled?: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  hasApiKey?: boolean;
  enableBlueprintLlm?: boolean;
}

export interface LlmProviderTestResult {
  configured: boolean;
  ok: boolean;
  baseUrl: string;
  model: string;
  latencyMs: number;
  preview?: string;
  error?: string;
}

export interface LocalAsrStatus {
  ready: boolean;
  engine: string;
  scriptPath: string;
  pythonReady: boolean;
  modelReady: boolean;
}

export interface IntegrationConfig {
  wxAppId: string;
  wxAppSecret: string;
  hasWxAppSecret?: boolean;
  asrEnabled: boolean;
  asrBaseUrl: string;
  asrModel: string;
  asrApiKey: string;
  hasAsrApiKey?: boolean;
  vlmEnabled: boolean;
  vlmBaseUrl: string;
  vlmModel: string;
  vlmApiKey: string;
  hasVlmApiKey?: boolean;
  justOneApiBaseUrl?: string;
  justOneApiToken?: string;
  hasJustOneApiToken?: boolean;
}

export interface WecomAppConfig {
  enabled: boolean;
  corpId: string;
  agentId: string;
  secret: string;
  hasSecret?: boolean;
  contactsSecret?: string;
  hasContactsSecret?: boolean;
  creatorDeptId?: number;
  token: string;
  encodingAESKey: string;
  dailyPushTime: string;
  lastDailyPushDate?: string;
  pluginQrUrl?: string;
  contactQrUrl?: string;
  showMpBindCard?: boolean;
  mpBindTitle?: string;
  mpBindDesc?: string;
  mpBindButtonText?: string;
  serverPublicIp?: string;
  callbackUrl?: string;
}

export interface MicroTaskRequirements {
  requireImage: boolean;
  minImages: number;
  maxImages: number;
  requireTextOrVoice: boolean;
  minChars: number;
}

export interface MicroTaskReviewRule {
  mode: 'ai_auto' | 'manual';
  criteriaPrompt: string;
  mustContainAny?: string[];
}

export interface TaskBriefLayers {
  topic: string;
  contentDirection: string;
  targetStyleBlogger: string;
  styleNotes?: string;
  targetKeywords: string[];
}

export interface TaskExamples {
  text: string;
  imageUrls: string[];
}

export interface BenchmarkStylePreset {
  id: string;
  handle: string;
  displayName: string;
  nicheGroup: 'skincare' | 'general';
  styleLabel: string;
  formatSummary: string;
  defaultKeywords: string[];
  sourceRef: string;
}

export interface XhsMarketRecommendationStub {
  status: 'reserved_stub';
  dataSource: string;
  todoRef: string;
  message: string;
  suggestions: {
    activeBenchmark: string;
    topics: string[];
    benchmarkBloggers: Array<{
      handle: string;
      styleLabel: string;
      note: string;
    }>;
    keywords: string[];
  };
  generatedAt: string;
}

export interface TaskOrchestrationStep {
  stepNo: number;
  title: string;
  action: string;
  deliverable: string;
}

export interface TaskAcceptanceCriterion {
  id: string;
  category: 'image' | 'feeling' | 'compliance' | 'other';
  title: string;
  requirement: string;
  aiCheckable: boolean;
}

export interface TaskOrchestrationContextNote {
  noteId?: string;
  title: string;
  likes?: number;
  commentSample?: string;
}

export interface TaskOrchestrationCacheMeta {
  contextCacheHit: boolean;
  resultCacheHit: boolean;
  compressedBy: 'llm' | 'rule';
  rawContextChars: number;
  cachedContextChars: number;
  savedPercent: number;
  updatedAt: string;
  providerCachedTokens?: number;
}

export interface TaskOrchestrationPlan {
  contentFormat: 'image_post' | 'video_script';
  contextSummary: string;
  pastNotesUsed: TaskOrchestrationContextNote[];
  boundariesApplied: string[];
  noteGoal: string;
  gapAnalysis: string;
  complexity: 'simple' | 'orchestrated';
  complexityReason: string;
  acceptanceCriteria: TaskAcceptanceCriterion[];
  orchestratedSteps?: TaskOrchestrationStep[];
  angle: string;
  outlinePoints: string[];
  coverDirection: string;
  targetStyleBlogger: string;
  targetKeywords: string[];
  titleDraft: string;
  taskTitle: string;
  taskInstruction: string;
  requireImage: boolean;
  minImages: number;
  requireTextOrVoice: boolean;
  rewardTokens: number;
  usedLlm: boolean;
  llmProvider:
    | 'gemini'
    | 'deepseek'
    | 'deepseek_fallback'
    | 'deepseek_fast_fallback'
    | 'rule_fallback';
  llmWarning?: string;
  generatedAt?: string;
  cacheMeta?: TaskOrchestrationCacheMeta;
  styleCandidatesPlan?: StyleBlueprintCandidate[];
}

export interface TaskRevisionItem {
  id: string;
  fieldKey: string;
  fieldLabel: string;
  aiOriginalValue: string;
  previousValue: string;
  revisedValue: string;
  editedBy: string;
  editedAt: string;
  stage: 'dispatch_confirm' | 'post_dispatch_edit';
}

export interface MicroTask {
  id: string;
  creatorId: string;
  dateStr: string;
  seqNo: number;
  taskKind?: 'topic_production' | 'persona_discovery';
  personaDimension?: string;
  topicId?: string | null;
  plannedPostId?: string | null;
  isAd?: boolean;
  deadlineAt?: string;
  briefContextForCreator?: {
    topicTitle: string;
    contentDirection: string;
    keyReminder?: string;
  };
  title: string;
  instruction: string;
  briefLayers?: TaskBriefLayers;
  examples?: TaskExamples;
  rawOperatorBrief?: string;
  requirements: MicroTaskRequirements;
  rewardTokens: number;
  reviewRule?: MicroTaskReviewRule;
  status: 'pending' | 'reviewing' | 'approved' | 'rejected' | 'skipped';
  consumedByPostId?: string | null;
  rewardGranted?: boolean;
  resubmitCount?: number;
  revisionHistory?: Array<{
    round: number;
    previousSubmission: {
      imageUrls: string[];
      inputText: string;
      audioUrl?: string;
      audioDurationSec?: number;
      asrTranscript?: string;
      submittedAt: string;
    };
    rejectedReason: string;
    reviewerName?: string;
    reviewedAt?: string;
    feedbackAudioUrl?: string;
  }>;
  submission?: {
    imageUrls: string[];
    inputText: string;
    audioUrl?: string;
    audioDurationSec?: number;
    asrTranscript?: string;
    creatorNote?: string;
    submittedAt: string;
  };
  reviewResult?: {
    passed: boolean;
    statusText: string;
    internalNote?: string;
    reviewedBy: 'ai' | 'expert';
    reviewerName?: string;
    feedbackAudioUrl?: string;
    opsReview?: OpsReviewRecord | null;
    wecomNotify?: {
      sent: boolean;
      channel: string;
      target?: string;
      sentAt?: string;
      urlLink?: string;
      note: string;
      preview?: string;
    };
    reviewedAt: string;
    rewardedTokens: number;
  };
  createdBy?: 'ai' | 'expert';
  createdAt: string;
  orchestration?: Pick<
    TaskOrchestrationPlan,
    | 'contextSummary'
    | 'pastNotesUsed'
    | 'boundariesApplied'
    | 'noteGoal'
    | 'gapAnalysis'
    | 'complexity'
    | 'complexityReason'
    | 'acceptanceCriteria'
    | 'orchestratedSteps'
    | 'usedLlm'
    | 'llmProvider'
    | 'llmWarning'
    | 'styleCandidatesPlan'
  >;
  aiPreReview?: AiPreReviewResult;
  aiOriginalSnapshot?: Record<string, any>;
  taskRevisions?: TaskRevisionItem[];
}

export interface OpsStructuredFeedback {
  headline: string;
  aiTracePoints: string[];
  actionItems: string[];
  gentleBloggerTip?: string;
  organizedBy?: 'llm' | 'rule_fallback';
}

export interface OpsReviewRecord {
  decision: 'approve' | 'needs_revision' | 'reject';
  reviewerName?: string;
  reviewedAt: string;
  source?: 'miniprogram' | 'web';
  feedbackAudioUrl?: string;
  audioDurationSec?: number;
  rawTranscript?: string;
  aiStructured?: OpsStructuredFeedback | null;
  resolvedBy?: string;
  resolvedAt?: string;
}

export interface DailyXhsPost {
  id: string;
  creatorId: string;
  dateStr: string;
  postMode?: 'ready_post' | 'guided_write';
  writingGuide?: string;
  headlineNotice: string;
  title: string;
  alternativeTitles: string[];
  coverHeadline?: string;
  body: string;
  tags: string[];
  coverUrl: string;
  rawCoverImageUrl?: string;
  imageUrls: string[];
  candidateAssets?: string[];
  sourceTaskIds?: string[];
  sourceTaskId?: string | null;
  topicId?: string | null;
  contentFormat?: 'image_post' | 'video_script';
  contentPlan?: {
    angle: string;
    outlinePoints: string[];
    coverDirection?: string;
    targetStyleBlogger?: string;
    targetKeywords?: string[];
    styleCandidatesPlan?: StyleBlueprintCandidate[];
  };
  styleCandidates?: PostStyleCandidate[];
  selectedCandidateId?: string;
  candidateGenerationStatus?: 'idle' | 'generating' | 'ready';
  candidateGenerationError?: string;
  videoScript?: VideoScriptData | null;
  isAd?: boolean;
  adCampaignId?: string;
  adBriefSnapshot?: AdBrief;
  adComplianceCheck?: AdComplianceCheck;
  clientReview?: ClientReviewMeta;
  publishStatus:
    | 'planned'
    | 'pending_confirm'
    | 'client_reviewing'
    | 'client_approved'
    | 'ready'
    | 'claimed'
    | 'monitored_published';
  aiGeneratedAt?: string;
  confirmedAt?: string;
  recalledAt?: string;
  claimedAt?: string;
  monitoredPublishedAt?: string;
  publishedAt?: string;
  publishedNoteUrl?: string;
  verifiedBy?: string;
  reviewNote?: string;
  reviewedAt?: string;
  opsReview?: OpsReviewRecord | null;
  wecomNotify?: {
    sent: boolean;
    channel: string;
    target?: string;
    sentAt?: string;
    urlLink?: string;
    note: string;
    preview?: string;
  };
  updatedAt: string;
}
