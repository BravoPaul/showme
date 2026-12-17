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

export interface AgentMemoryItem {
  id: string;
  category: '人设标签' | '表达习惯' | '真实经历' | '商业偏好';
  content: string;
  source: string;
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

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  role: 'super_admin' | 'operator';
  createdAt?: string;
}

export interface CreatorProfile {
  id: string;
  name: string;
  wecomUserId?: string;
  bindPin?: string;
  loginAccount?: string;
  loginPassword?: string;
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
  coreSellingPoints: string[];
  seoKeywords: string[];
  forbiddenWords: string[];
  competitorWords: string[];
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
  baseUrl: string;
  model: string;
  apiKey: string;
  hasApiKey?: boolean;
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
}

export interface WecomAppConfig {
  enabled: boolean;
  corpId: string;
  agentId: string;
  secret: string;
  hasSecret?: boolean;
  token: string;
  encodingAESKey: string;
  dailyPushTime: string;
  lastDailyPushDate?: string;
  pluginQrUrl?: string;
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

export interface MicroTask {
  id: string;
  creatorId: string;
  dateStr: string;
  seqNo: number;
  title: string;
  instruction: string;
  requirements: MicroTaskRequirements;
  rewardTokens: number;
  reviewRule?: MicroTaskReviewRule;
  status: 'pending' | 'reviewing' | 'approved' | 'rejected';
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
    submittedAt: string;
  };
  reviewResult?: {
    passed: boolean;
    statusText: string;
    internalNote?: string;
    reviewedBy: 'ai' | 'expert';
    reviewerName?: string;
    feedbackAudioUrl?: string;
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
  imageUrls: string[];
  candidateAssets?: string[];
  sourceTaskIds?: string[];
  publishStatus: 'pending_confirm' | 'ready' | 'claimed' | 'monitored_published';
  aiGeneratedAt?: string;
  confirmedAt?: string;
  claimedAt?: string;
  monitoredPublishedAt?: string;
  reviewNote?: string;
  reviewedAt?: string;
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
