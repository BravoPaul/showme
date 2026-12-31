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

export type NativeSkinType =
  | 'real_photo_minimal'
  | 'light_bottle_hero'
  | 'minimal_white_table'
  | 'single_image_short';

export type AccountTier = 'L1_REAL_OLD_ACCOUNT' | 'L2_TEST_POOL';

export interface TrackGroup {
  trackId: string;
  name: string;
  groupPublicKeywords: string[];
  complianceProfile: string;
  status: 'active' | 'reserved';
}

export interface LockedSkinItem {
  skinId: string;
  nativeSkinType: NativeSkinType;
  name: string;
  learnedFrom: string;
  coverMode: string;
  fontFamily: string;
  maxCoverElements: number;
}

export interface SharedProfileExportMeta {
  snapshotPath: string;
  lastExportedAt: string;
  accountCount: number;
  trackGroupCount: number;
}

export interface SharedProfilesSnapshot {
  schema_version: string;
  exported_at: string;
  source: string;
  org_id: string;
  track_groups: Array<{
    track_id: string;
    name: string;
    group_public_keywords: string[];
    compliance_profile: string;
    status: 'active' | 'reserved';
  }>;
  account_profiles: Array<{
    account_id: string;
    blogger_id: string;
    name: string;
    xhs_handle: string;
    org_id: string;
    operator_id: string;
    account_tier: AccountTier;
    track_id: string;
    group_public_keywords: string[];
    account_unique_keywords: string[];
    effective_keywords: string[];
    benchmark_accounts: Array<{
      id: string;
      nickname: string;
      handle: string;
      xhs_user_id: string;
      weight: number;
      style_note: string;
    }>;
    locked_skins: Array<{
      skin_id: string;
      native_skin_type: NativeSkinType;
      name: string;
      learned_from: string;
      cover_mode: string;
      font_family: string;
      max_cover_elements: number;
    }>;
    hard_boundaries: string[];
    monthly_review_due: string;
  }>;
}

export interface BenchmarkAccountItem {
  id: string;
  nickname: string;
  handle?: string;
  rawInput: string;
  profileUrl?: string;
  xhsUserId?: string;
  weight?: number;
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

export type ForbiddenWordCategory =
  | 'skincare_symptom'
  | 'medical_action'
  | 'efficacy_claim'
  | 'extreme_ad_law'
  | 'traffic_diversion';

export interface ForbiddenWordCategoryMeta {
  key: ForbiddenWordCategory;
  label: string;
  description: string;
}

export interface ForbiddenWordRule {
  id: string;
  category: ForbiddenWordCategory;
  word: string;
  replacement: string;
  enabled: boolean;
  isCustom?: boolean;
}

export interface ForbiddenWordSettings {
  customRules: ForbiddenWordRule[];
  overrides: Record<
    string,
    { word?: string; replacement?: string; category?: ForbiddenWordCategory }
  >;
  disabledIds: string[];
}

export interface ForbiddenWordReplacementHit {
  word: string;
  replacement: string;
  category?: ForbiddenWordCategory | string;
  count?: number;
}

export interface ReferenceNoteStyleBreakdown {
  coreTopicAngle: string;
  titleFormula: string;
  openingHook: string;
  paragraphRhythm: string;
  toneAndEmoji: string;
  endingCta: string;
}

export interface ReferenceNoteSummary {
  noteId: string;
  title: string;
  authorNickname?: string;
  type: 'normal' | 'video';
  likes?: number;
  collected?: number;
  comments?: number;
  coverUrl?: string;
  images?: string[];
  sourceUrl?: string;
  descSnippet?: string;
  fullDesc?: string;
  contentCompleteness?: 'full' | 'title_only';
  hasFullDesc?: boolean;
  tags?: string[];
  topCommentsTop3?: string[];
  styleBreakdown: ReferenceNoteStyleBreakdown;
  fetchedAt?: string;
  isManual?: boolean;
}

export interface TopicBorrowedEvidence {
  originCorePoint: string;
  borrowedStructure: string;
  commentPainPoint: string;
  adaptationDiff: string;
  aiUpgradeNote?: string;
  ownHistoryNotesUsed?: string[];
  contentCompleteness?: 'full' | 'title_only';
}

export type ProductionPrototypeCode = 'P-A' | 'P-B' | 'P-C' | 'P-D' | 'P-E';
export type AnchorLevelCode = 'L0' | 'L1' | 'L2' | 'L3';
export type VisualTrackCode =
  | 'code_cards'
  | 'code_plus_raw'
  | 'poster_or_collage'
  | 'raw_photos'
  | 'video_frame';
export type CardTemplateId =
  | 'apple_notes_rich'
  | 'provocation_poster'
  | 'ios_memo_grey'
  | 'red_black_ingredient'
  | 'three_col_formula'
  | 'equal_quad_grid'
  | 'none';

export type VisualStylePreference = CardTemplateId | 'raw_only' | '';

export interface AccountGeneCard {
  id: string;
  xhsId: string;
  name: string;
  isPrototype?: boolean;
  prototype: ProductionPrototypeCode;
  defaultAnchorLevel: AnchorLevelCode;
  visualTrack: VisualTrackCode;
  cardTemplateId: CardTemplateId;
  zeroTextOnRawPhotos: boolean;
  targetImageCount: number;
  bodyMode: 'zero_body' | 'short' | 'full';
  bodyCharRange: [number, number];
  hashtagCount: number;
  dualTrackHashtags: boolean;
  microEntropy: {
    enabled: boolean;
    thumbLineBreaks: boolean;
    punctuationQuirks: string[];
    emojiPolicy: 'zero' | 'minimal' | 'signature';
    asymmetricLength: boolean;
  };
  bannedPhrases: string[];
  signatureOpeners: string[];
  titleFormula: string;
  commentFlywheel: {
    enabled: boolean;
    pinnedStyle: string;
    replyLengthRange: [number, number];
  };
  summary: string;
  domain: 'skincare' | 'general';
}

export interface ProductionSpec {
  prototype: ProductionPrototypeCode;
  prototypeName: string;
  anchorLevel: AnchorLevelCode;
  anchorLabel: string;
  visualTrack: VisualTrackCode;
  cardTemplateId: CardTemplateId;
  zeroTextOnRawPhotos: boolean;
  targetImageCount: number;
  bodyMode: 'zero_body' | 'short' | 'full';
  hashtagCount: number;
  domain: 'skincare' | 'general';
  geneCardId: string;
  geneCardName: string;
  requireImage: boolean;
  minImages: number;
  maxImages: number;
  requireTextOrVoice: boolean;
  creatorTaskCard: {
    photoAction: string;
    voicePrompts: string[];
    oneScreenText: string;
  };
  pseudoAnchorWarnings: Array<{
    code: string;
    label: string;
    snippet: string;
    replacementHint: string;
  }>;
  isAd: boolean;
  routedAt: string;
}

export interface FactPack {
  domain: 'skincare' | 'general';
  quantitativeParams: string[];
  counterIntuitiveTips: string[];
  safetyBoundaries: string[];
  productImageUrls: string[];
  matchedSkuNames: string[];
  filingCodes: string[];
  sourceSummary: string;
}

export interface SkuAsset {
  id: string;
  orgId: string;
  brandName: string;
  productName: string;
  aliases: string[];
  category: string;
  filingCode: string;
  quantitativeParams: string[];
  counterIntuitiveTips: string[];
  sellingPoints: string[];
  imageUrls: string[];
  createdAt: string;
  updatedAt: string;
}

export interface VisualItemMeta {
  slideId?: string;
  url: string;
  source: 'raw_photo' | 'raw_collage' | 'code_card' | 'ai_generated';
  isAiGenerated?: boolean;
  aiModel?: string;
  aiNote?: string;
  templateId?: string;
  renderer?: string;
  role?: 'cover' | 'detail_card' | 'raw_photo' | 'ai_atmosphere' | string;
  directorReason?: string;
  rawSourceUrl?: string;
  cardPayload?: {
    title?: string;
    subtitle?: string;
    lines?: string[];
    listStyle?: 'bullets' | 'steps';
    photoCaption?: string;
    quantChips?: string[];
    imageUrls?: string[];
  };
  revisionHistory?: Array<{
    id: string;
    at: string;
    actor: string;
    instruction: string;
    prevTemplateId: string;
    nextTemplateId: string;
    revisedBy: string;
  }>;
}

export interface AiContentMaterialSection {
  heading: string;
  points: string[];
}

export interface AiContentMaterialRevision {
  id: string;
  version: number;
  at: string;
  actor: string;
  instruction: string;
  generatedBy: string;
  llmProvider?: string;
  summaryPreview?: string;
  charCount?: number;
}

export interface AiContentMaterial {
  agentName: string;
  status: 'pending' | 'generating' | 'ready' | 'approved' | 'failed';
  version: number;
  depthType: 'deep_guide' | 'comparison' | 'review_experience';
  generatedBy: string;
  llmProvider?: string;
  summary: string;
  fullResearchText: string;
  sections: AiContentMaterialSection[];
  keyDataPoints: string[];
  faqAnswers: Array<{ q: string; a: string }>;
  safetyNotes: string[];
  updatedAt: string;
  revisionHistory: AiContentMaterialRevision[];
}

export interface AiRevisionHistoryEntry {
  id: string;
  at: string;
  actor: string;
  agentName: string;
  targetSection: string;
  instruction: string;
  rewrittenBy: string;
  llmProvider?: string;
  prevTitle?: string;
  nextTitle?: string;
  prevBodyLen?: number;
  nextBodyLen?: number;
  prevBodyPreview?: string;
}

export interface VisualStoryboard {
  agentName: string;
  coverTemplateId: string;
  lockedByCreatorPreference?: boolean;
  directorRationale: string;
  bodyDepthMode: 'deep_guide' | 'balanced' | 'card_led_concise';
  targetBodyCharRange: [number, number];
  writerStyleCue: string;
  slides: Array<{
    slideId: string;
    role: string;
    source: string;
    templateId: string;
    directorReason?: string;
    title?: string;
    subtitle?: string;
    lines?: string[];
  }>;
}

export interface HarnessCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'repaired' | 'warn';
  detail: string;
}

export interface HarnessReport {
  overall: 'pass' | 'repaired' | 'warn';
  autoRepairCount: number;
  repairedBy: 'none' | 'deterministic' | 'llm_surgical';
  prototype: string;
  anchorLevel: string;
  geneCardName: string;
  checks: HarnessCheckItem[];
  summary: string;
}

export interface CommentFlywheelAssets {
  pinnedComment: string;
  quickReplies: Array<{ question: string; reply: string }>;
}

export interface PostStyleCandidate {
  id: string;
  styleId: string;
  kind:
    | 'self_style'
    | 'benchmark_style'
    | 'ai_fusion'
    | 'reference_note_style'
    | 'reference_note_ai_upgrade';
  styleLabel: string;
  targetName: string;
  knowledgeHit: boolean;
  sourceLabel: string;
  geneCardId?: string;
  title: string;
  coverHeadline: string;
  body: string;
  tags: string[];
  imageUrls: string[];
  visualItems?: VisualItemMeta[];
  harnessReport?: HarnessReport;
  commentFlywheel?: CommentFlywheelAssets;
  videoScript?: VideoScriptData | null;
  generatedBy: 'llm' | 'rule_fallback';
  llmProvider?: string;
  generatedAt: string;
  complianceReplacements?: ForbiddenWordReplacementHit[];
  referenceNoteId?: string;
  referenceNoteTitle?: string;
  referenceNoteSnapshot?: ReferenceNoteSummary | null;
  styleBreakdown?: ReferenceNoteStyleBreakdown | null;
  originalityScore?: number;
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
  productImageUrls?: string[];
  quantitativeParams?: string[];
  counterIntuitiveTips?: string[];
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

export interface TopicNoteGoalCard {
  contentFormat: 'image_post' | 'video_script';
  noteGoal: string;
  titleDraft: string;
  angle: string;
  outlinePoints: string[];
  coverDirection: string;
  generatedAt?: string;
  usedLlm?: boolean;
  llmProvider?: string;
  editedAt?: string;
  editedBy?: string;
}

export interface TopicReferenceLink {
  noteId?: string;
  title: string;
  noteUrl?: string;
  authorNickname?: string;
  sourceLabel?: string;
  noteType?: 'normal' | 'video';
  likes?: number;
  summary?: string;
  coverUrl?: string;
}

export interface FuxiBenchmarkRef {
  evId: string;
  title: string;
  noteUrl: string;
  likes: number;
  slr: number | null;
  whyRef: string;
}

export interface FuxiTopicData {
  schemaVersion?: string;
  topicId: string;
  date: string;
  outboxDateDir?: string;
  bloggerId: string;
  bloggerName: string;
  trackId?: string;
  priority?: string;
  slotRole?: string;
  effectiveKeywords?: string[];
  dynamicKeywordsUsed?: string[];
  assetCompleteness?: Record<string, unknown> | string | null;
  adRiskLevel?: 'clean' | 'gray_zone' | 'hard_ad_rejected';
  adRiskScore?: number;
  adSignals?: string[];
  grayZoneReason?: string;
  requiresManualReview?: boolean;
  contentArchetype?: string;
  interactionGoal?: string;
  coreThesis?: string;
  ctrHook?: {
    triggerType?: string;
    coreHook: string;
    subHook?: string;
    mustShowEntities?: string[];
    noFaceAdapted?: boolean;
    sourceHookPattern?: string;
  };
  vbsTotal?: number | null;
  titleDirections: string[];
  angleStance: string;
  coreAngle: string;
  primarySkuId: string;
  primarySkuName: string;
  secondarySkus: string[];
  secondarySkuItems?: Array<{ skuId: string | null; name: string; role: string }>;
  searchCoreQuery: string;
  benchmarkRefs: FuxiBenchmarkRef[];
  rawBriefV3?: Record<string, unknown>;
  outboxEnvelope?: Record<string, unknown>;
}

export interface TopicHumanRating {
  grade: 'good' | 'pass' | 'fail';
  priorityCode: 'P0' | 'P1' | 'SKIP';
  note: string;
  ratedBy: string;
  ratedById?: string;
  ratedAt: string;
}

export interface HermesNoteMeta {
  noteId: string;
  externalNoteKey: string;
  batchId: string;
  publishDate: string;
  generatedDate: string;
  versionTag: string;
  runTag: string;
  batchStatus: string;
  topicId: string;
  bloggerId: string;
  bloggerName: string;
  bloggerCode: string;
  variantRole: string;
  visualTemplate: string;
  subVariant?: string;
  styleLabel?: string;
  benchmarkNickname?: string;
  coverVisualType: string;
  slideBand: string;
  hookType: string;
  suggestedSlot: string;
  trafficThesis: string;
  commentPlaybook: string;
  aiSkuCount: number;
  qaPassed: boolean;
  noteJsonSha256: string;
}

export interface NoteHumanRating {
  grade: 'pass' | 'fail';
  reason: string;
  ratedBy: string;
  ratedById?: string;
  ratedAt: string;
  source?: string;
}

export interface NoteRegenerationRequest {
  requestId: string;
  postId: string;
  topicId: string | null;
  externalTopicId: string;
  creatorId: string;
  bloggerName: string;
  previousBatchId?: string;
  previousNoteId?: string;
  previousNoteJsonSha256?: string;
  feedback: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  stage?: 'queued' | 'fetching_ir' | 'patching' | 'rendering' | 'uploading' | 'completed' | 'failed';
  progress?: number;
  progressMessage?: string;
  unsupportedNotes?: string[];
  droppedPaths?: string[];
  error?: string;
  requestedBy: string;
  requestedById?: string;
  requestedAt: string;
  requestedAtIso?: string;
  startedAt?: string;
  updatedAt?: string;
  completedAt?: string;
  completedByNoteId?: string;
  completedByBatchId?: string;
  completedByPostId?: string;
  cancelledAt?: string;
  cancelledBy?: string;
}

export interface TopicSelectionMeta {
  isTop1: boolean;
  topicRank: number;
  totalInGroup: number;
  top1TopicId: string;
  hasPreGeneratedNote: boolean;
  preGeneratedCount: number;
  waitNotice: string;
}

export interface ExternalSyncMeta {
  fuxiOutboxDir: string;
  hermesOutboxDir: string;
  lastSyncAt: string;
  lastSyncStatus: 'idle' | 'ok' | 'partial_error' | 'error';
  lastError: string;
  fuxi: {
    datesScanned: number;
    topicsImported: number;
    topicsUpdated: number;
    topicsPruned?: number;
    qaSkippedDates?: string[];
    syncedGeneratedAtByDate?: Record<string, string>;
    unmatchedBloggers: Array<{ bloggerId: string; bloggerName: string }>;
  };
  hermes: {
    batchesScanned: number;
    notesImported: number;
    notesUpdated: number;
    revokedRemoved?: number;
    skippedDeleted: number;
    shaErrors: Array<{ batchId: string; noteId: string; file: string; reason: string }>;
    syncedBatches?: Record<
      string,
      { contentSha256: string; status: string; hadErrors?: boolean; hasUnmatched?: boolean }
    >;
    unmatchedBloggers: Array<{ bloggerId: string; bloggerName: string }>;
  };
}

export interface ContentTopic {
  id: string;
  externalTopicId?: string;
  bloggerName?: string;
  orgId: string;
  creatorId: string;
  sourceType:
    | 'fuxi_outbox'
    | 'internal_review'
    | 'external_viral'
    | 'ad_task'
    | 'manual'
    | 'ai_comprehensive'
    | 'ai_chat';
  fuxiData?: FuxiTopicData;
  humanRating?: TopicHumanRating | null;
  preferredStyle?: TopicPreferredStyle | null;
  status: 'candidate' | 'selected' | 'in_progress' | 'completed' | 'archived';
  title: string;
  summary: string;
  angleType: string;
  suggestedTitleHook?: string;
  whyThisWorks?: string;
  duplicateWarning?: TopicDuplicateWarning | null;
  priority: 'normal' | 'urgent' | 'P0' | 'P1' | 'P2' | string;
  trackId?: string;
  effectiveKeywords?: string[];
  assetCompleteness?: Record<string, unknown> | string | null;
  adRiskLevel?: 'clean' | 'gray_zone' | 'hard_ad_rejected';
  adRiskScore?: number;
  adSignals?: string[];
  grayZoneReason?: string;
  adReviewStatus?: 'pending' | 'excluded' | 'kept';
  adReviewReason?: string;
  adReviewedBy?: string;
  adReviewedAt?: string;
  isAd: boolean;
  approvedAt?: string;
  opsSkipped?: boolean;
  opsSkippedAt?: string;
  opsSkippedBy?: string;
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
  referenceNoteId?: string;
  referenceNoteSnapshot?: ReferenceNoteSummary | null;
  referenceLinks?: TopicReferenceLink[];
  borrowedEvidence?: TopicBorrowedEvidence | null;
  borrowPairId?: string;
  borrowRole?: 'aligned' | 'ai_optimized';
  isPrimaryReferenceTopic?: boolean;
  noteGoalCard?: TopicNoteGoalCard;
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
  videoTranscript?: string;
  tags?: string[];
  detailSynced?: boolean;
  contentCompleteness?: 'full' | 'title_only';
  topCommentsCount?: number;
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

export type TopicWeightPreset =
  | 'benchmark_launch'
  | 'balanced_growth'
  | 'mature_deepen'
  | 'external_breakout'
  | 'custom';

export interface TopicWeightsConfig {
  preset: TopicWeightPreset | string;
  benchmark: number;
  keyword: number;
  own: number;
}

export interface InspirationWallItem {
  noteId: string;
  title: string;
  type: 'normal' | 'video';
  likes: number;
  collected: number;
  comments: number;
  coverUrl: string;
  images?: string[];
  descSnippet?: string;
  fullDesc?: string;
  videoTranscript?: string;
  tags?: string[];
  detailSynced?: boolean;
  contentCompleteness?: 'full' | 'title_only';
  topCommentsCount?: number;
  authorNickname?: string;
  publishDateStr?: string;
  timeDesc?: string;
  noteUrl?: string;
  topComments?: CreatorRecentNoteComment[];
  rank?: number;
  sourceQuery?: string;
}

export interface InspirationWallResponse {
  ok: boolean;
  kind: 'keyword' | 'benchmark' | 'own';
  query: string;
  syncStatus: 'empty' | 'fetching' | 'ready' | 'failed' | 'pending_t1';
  fromGlobalCache: boolean;
  justOneBatchEnabled?: boolean;
  lastSyncedAt: string;
  error?: string;
  totalCount: number;
  items: InspirationWallItem[];
}

export interface CrawlKeywordStatus {
  keyword: string;
  matchedKey?: string;
  status: 'empty' | 'fetching' | 'ready' | 'failed' | 'pending_t1';
  count: number;
  lastSyncedAt: string;
  lastSyncedMs?: number;
  hitCount?: number;
  error?: string;
}

export interface CrawlBenchmarkStatus {
  id: string;
  nickname: string;
  rawInput: string;
  status: 'empty' | 'fetching' | 'ready' | 'failed' | 'pending_t1';
  count: number;
  lastSyncedAt: string;
}

export interface XhsCacheCatalogAccount {
  xhsUserId: string;
  redId: string;
  nickname: string;
  bio: string;
  followersText: string;
  avatarUrl: string;
  noteCount: number;
  richNoteCount: number;
  cachedAt: string;
}

export interface XhsCacheCatalogKeyword {
  keyword: string;
  displayLabel: string;
  itemCount: number;
  lastSyncedAt: string;
}

export interface XhsCacheCatalogResponse {
  ok: boolean;
  available: boolean;
  justOneBatchEnabled: boolean;
  lastSyncedAt: string;
  accounts: XhsCacheCatalogAccount[];
  keywords: XhsCacheCatalogKeyword[];
}

export interface CreatorTopicPitch {
  id: string;
  orgId: string;
  creatorId: string;
  creatorName?: string;
  creatorXhsHandle?: string;
  text: string;
  audioUrl?: string;
  audioDurationSec?: number;
  audioTranscript?: string;
  images?: string[];
  status: 'pending' | 'converted' | 'ignored';
  convertedTopicId?: string;
  convertedTopicTitle?: string;
  opsReply?: string;
  handledBy?: string;
  handledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreatorProfile {
  id: string;
  bloggerId?: string;
  name: string;
  trackId?: string;
  operatorId?: string;
  accountTier?: AccountTier;
  groupPublicKeywords?: string[];
  accountUniqueKeywords?: string[];
  effectiveKeywords?: string[];
  lockedSkins?: LockedSkinItem[];
  hardBoundaries?: string[];
  monthlyReviewDue?: string;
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
  geneCardId?: string;
  preferredCoverTemplate?: VisualStylePreference;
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
  mpSubjectCode?: string;
  mpSubjectAccountCount?: number;
  mpSubjectSiblingNames?: string[];
  notesSyncStatus?: 'not_synced' | 'syncing' | 'synced' | 'failed' | 'pending_t1';
  notesSyncCount?: number;
  notesSyncSource?: string;
  notesLastSyncedAt?: string;
  topicWeights?: TopicWeightsConfig;
  pendingPitchCount?: number;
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
  justOneBatchEnabled?: boolean;
  imageGenEnabled?: boolean;
  imageGenBaseUrl?: string;
  imageGenModel?: string;
  imageGenApiKey?: string;
  hasImageGenApiKey?: boolean;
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
  maxImages?: number;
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
  productionSpec?: ProductionSpec;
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
  aiContentMaterial?: AiContentMaterial | null;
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
  sourceType?: 'hermes_outbox' | 'legacy';
  externalTopicId?: string;
  hermesMeta?: HermesNoteMeta;
  humanRating?: NoteHumanRating | null;
  regenerationRequest?: NoteRegenerationRequest | null;
  regenerationHistory?: NoteRegenerationRequest[];
  selectedSkinId?: string;
  selectedNativeSkinType?: NativeSkinType | string;
  activeSkin?: Partial<LockedSkinItem> | null;
  orgId?: string;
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
  productionSpec?: ProductionSpec;
  bodyMode?: 'zero_body' | 'short' | 'full';
  factPack?: FactPack;
  visualItems?: VisualItemMeta[];
  visualStoryboard?: VisualStoryboard | null;
  aiContentMaterial?: AiContentMaterial | null;
  aiRevisionHistory?: AiRevisionHistoryEntry[];
  harnessReport?: HarnessReport;
  commentFlywheel?: CommentFlywheelAssets;
  complianceReplacements?: ForbiddenWordReplacementHit[];
  referenceNoteId?: string;
  referenceNoteTitle?: string;
  referenceNoteSnapshot?: ReferenceNoteSummary | null;
  styleBreakdown?: ReferenceNoteStyleBreakdown | null;
  originalityScore?: number;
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
  monitorSummary?: NoteMonitorPostSummary | null;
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

export interface AiEvolutionReviewReport {
  beforeAfterComparisons: Array<{
    stageLabel: string;
    beforeBehavior: string;
    afterBehavior: string;
    sampleBasis: string;
  }>;
  directionShifts: string[];
  improvements: string[];
  potentialRisks: string[];
  recommendation: 'recommend_publish' | 'cautious_review' | 'wait_more_samples';
  recommendationReason: string;
}

export interface AiEvolutionCadence {
  cadenceDays: number;
  recommendedMinSamples: number;
  lastEvaluatedAt: string;
  daysSinceLastWindow: number;
  daysRemaining: number;
  freshSampleCount: number;
  weeklyReady: boolean;
  weeklyAuditDue: boolean;
  statusHint: string;
}

export interface AiEvolutionVersionMeta {
  version: string;
  major: number;
  minor: number;
  kind:
    | 'baseline'
    | 'minor_auto'
    | 'minor_pending_review'
    | 'minor_approved'
    | 'major_pending_review'
    | 'major_approved';
  status: 'active' | 'pending_review' | 'archived' | 'rolled_back' | 'rejected';
  parentVersion: string | null;
  createdAt: string;
  createdBy: string;
  summary: string;
  changelog: string[];
  reviewReport?: AiEvolutionReviewReport | null;
  metrics?: {
    samplesAnalyzed?: number;
    usedLlm?: boolean;
    llmProvider?: string;
    rulesAdded?: number;
    rulesRemoved?: number;
  };
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
  rejectedBy?: string;
  rejectedAt?: string;
  rejectReason?: string;
  rollbackReason?: string;
  rolledBackAt?: string;
}

export interface AiEvolutionSnapshot extends AiEvolutionVersionMeta {
  layers: {
    researchMaterialRules: string[];
    noteWriterRules: string[];
    taskReviewRules: string[];
    taskDispatchRules: string[];
    fewShotSelectors?: {
      enableReviewFewShot?: boolean;
      enableResearchFewShot?: boolean;
      enableNoteFewShot?: boolean;
      maxExamplesPerPrompt?: number;
    };
  };
  orgScopedRules?: Record<string, Record<string, string[]>>;
  creatorScopedRules?: Record<string, Record<string, string[]>>;
  sampleIdsUsed?: string[];
}

export interface AiEvolutionBackupItem {
  id: string;
  fileName: string;
  reason: string;
  version: string;
  actor: string;
  createdAt: string;
}

export interface AiEvolutionSampleItem {
  id: string;
  at: string;
  stage: string;
  editType: string;
  orgId: string;
  creatorId: string;
  creatorName: string;
  entityId: string;
  actor: string;
  evolutionVersionAtRun: string;
  inputContext?: unknown;
  aiOriginal?: unknown;
  before?: unknown;
  userInstruction: string;
  after?: unknown;
}

export interface AiEvolutionStatus {
  ok?: boolean;
  enabled: boolean;
  activeVersion: string;
  activeSnapshot: AiEvolutionSnapshot;
  versions: AiEvolutionVersionMeta[];
  backups: AiEvolutionBackupItem[];
  sampleCount: number;
  reviewLearningSampleCount: number;
  countsByStage: Record<string, number>;
  pendingReviewCount: number;
  cadence?: AiEvolutionCadence;
  updatedAt: string;
}

export type NoteMonitorMilestoneKey =
  | 'T+6h'
  | 'T+12h'
  | 'T+24h'
  | 'T+48h'
  | 'T+72h'
  | 'T+7d'
  | 'T+14d'
  | 'T+30d';

export interface NoteMonitorMilestoneMeta {
  key: NoteMonitorMilestoneKey;
  hours: number;
  label: string;
}

export interface NoteMonitorMilestoneCell {
  capturedAt: string;
  huitunUpdateTime: string | null;
  freshness: 'fresh' | 'pending_huitun_refresh';
  likes: number;
  saves: number;
  comments: number;
  shares: number;
  estimatedReads: number | null;
  slr: number | null;
  wcm: number | null;
  pcqi: number | null;
}

export interface NoteMonitorSnapshot {
  capturedAt: string;
  huitunUpdateTime: string | null;
  milestoneKey: NoteMonitorMilestoneKey | null;
  freshness: 'fresh' | 'pending_huitun_refresh';
  likes: number;
  saves: number;
  comments: number;
  shares: number;
  estimatedReads: number | null;
  isDeleted: boolean;
}

export interface NoteMonitorPostSummary {
  trackedNoteId: string;
  huitunNoteId: string;
  trackingStatus: 'active' | 'archived_30d' | 'deleted';
  likes: number;
  saves: number;
  comments: number;
  shares: number;
  estimatedReads: number | null;
  manualExposure: number | null;
  manualCtr: number | null;
  slr: number | null;
  wcm: number | null;
  pcqi: number | null;
  latestMilestone: NoteMonitorMilestoneKey | null;
  huitunUpdateTime: string | null;
  capturedAt: string | null;
}

export interface NoteMonitorAttribution {
  bloggerId: string;
  bloggerName: string;
  trackId: string;
  topicId: string;
  fuxiTemplateCode: string;
  fuxiMixBucket: string;
  fuxiPrimarySku: string;
  hermesNoteId: string;
  hermesBatchId: string;
  visualTemplate: string;
  subVariant: string;
  styleLabel: string;
  benchmarkNickname: string;
  coverVisualType: string;
  slideBand: string;
  hookType: string;
  postTitle: string;
  postDateStr: string;
}

export interface NoteMonitorManualMetrics {
  exposure: number | null;
  ctr: number | null;
  fansGained: number | null;
  note: string;
  updatedAt: string | null;
}

export interface NoteMonitorRecord {
  trackedNoteId: string;
  huitunNoteId: string;
  xhsHexNoteId: string;
  noteUrl: string;
  creatorId: string;
  creatorName: string;
  title: string;
  coverUrl: string;
  noteType: string;
  isCommercial: boolean;
  publishedAt: string | null;
  publishedDateStr: string;
  ageHours?: number | null;
  sourceKind: 'pipeline' | 'organic';
  xhsPostId: string | null;
  matchedBy: string | null;
  attribution: NoteMonitorAttribution | null;
  trackingStatus: 'active' | 'archived_30d' | 'deleted';
  milestones: Record<NoteMonitorMilestoneKey, NoteMonitorMilestoneCell | null>;
  latest: {
    likes: number;
    saves: number;
    comments: number;
    shares: number;
    estimatedReads: number | null;
    isDeleted?: boolean;
    capturedAt: string | null;
    huitunUpdateTime: string | null;
    slr: number | null;
    wcm: number | null;
    pcqi: number | null;
  };
  manualMetrics: NoteMonitorManualMetrics;
  exportHistory?: {
    lastExportedFuxiAt: string | null;
    lastExportedHermesAt: string | null;
  };
  snapshotCount?: number;
  hasCommentInsights?: boolean;
  snapshots?: NoteMonitorSnapshot[];
  commentInsights?: {
    hotWords: Array<{ word: string; count: number }>;
    emotion: Record<string, number | string> | null;
    milestonesFetched: string[];
    updatedAt: string | null;
  };
  updatedAt: string;
}

export interface NoteMonitorHealth {
  status: 'idle' | 'ok' | 'auth_expired' | 'error';
  lastPollAt: string | null;
  lastSuccessAt: string | null;
  lastError: string;
  lastErrorCode: string;
  lastSummary: {
    polledAt: string;
    bootstrapBaseline: boolean;
    creatorsEligible: number;
    creatorsResolved: number;
    creatorsMissed: number;
    anchorsPolled: number;
    notesSeen: number;
    newNotesAdded: number;
    milestonesFrozen: number;
    milestonesUpgraded: number;
    autoLinkedPosts: number;
    commentsFetched: number;
    warningsCount: number;
    warnings: string[];
  } | null;
}

export interface NoteMonitorAuthStatus {
  configured: boolean;
  mode: string;
  statePath: string;
  stateExists?: boolean;
  cookieCount: number;
  hasAesKey: boolean;
  mtimeIso: string | null;
  error?: string;
}

export interface NoteMonitorGroupStats {
  count: number;
  avgLikes: number | null;
  avgSaves: number | null;
  avgComments: number | null;
  avgSlr: number | null;
  avgWcm: number | null;
}

export interface CreatorBaselineSummary {
  creatorId: string;
  creatorName: string;
  huitunAnchorId: string;
  huitunNick: string;
  fans: number | null;
  medianLikes30d: number | null;
  medianLikes90d: number | null;
  notes30dCount: number;
  lastPolledAt: string | null;
}

export interface NoteMonitorOverviewResponse {
  ok: boolean;
  huitunAuth: NoteMonitorAuthStatus;
  huitunHealth: NoteMonitorHealth;
  milestonesMeta: NoteMonitorMilestoneMeta[];
  kpi: {
    totalTracked: number;
    activeTracked: number;
    archivedTracked: number;
    deletedTracked: number;
    pipelineCount: number;
    organicCount: number;
    t7dReadyUnexported: number;
    baselinesResolved: number;
    baselinesTotal: number;
    comparison: {
      pipeline: NoteMonitorGroupStats;
      organic: NoteMonitorGroupStats;
    };
  };
  baselines: CreatorBaselineSummary[];
  notes: NoteMonitorRecord[];
}

export interface NoteMonitorDetailResponse {
  ok: boolean;
  note: NoteMonitorRecord;
  baseline: CreatorBaselineSummary | null;
  milestonesMeta: NoteMonitorMilestoneMeta[];
  candidatePosts: Array<{
    id: string;
    title: string;
    dateStr: string;
    publishStatus: string;
    topicId: string;
    styleLabel: string;
  }>;
}

export interface TopicPreferredStyle {
  styleId: string;
  styleName: string;
  shortLabel: string;
  benchmarkXhsUserId: string;
  benchmarkNickname: string;
  requiresSku: boolean;
  coverPreviewUrl: string;
  selectedBy: string;
  selectedAt: string;
}

export interface AssetFacetCount {
  value: string;
  count: number;
}

export interface FuxiSkuCatalogItem {
  skuId: string;
  brand: string;
  canonicalName: string;
  aliases: string[];
  trackId: string;
  categoryL2: string;
  priceCny: number | null;
  priceRange: string;
  priceTier: string;
  keyIngredients: string[];
  hasAcid: boolean;
  mechanismDomains: string[];
  skinTypeFit: string[];
  seasonality: string;
  metrics30d: Record<string, number | null>;
  evidenceTier: string;
  verifiedPainPoints: string[];
  versionControversy: string[];
  realBuyingQuestions: string[];
  status: string;
  refreshTier: string;
  localAssetStatus: string;
  hot1000Rank: number | null;
  discoveredFrom: string;
  lastRefreshedAt: string | null;
}

export interface FuxiSkuCatalogResponse {
  ok: boolean;
  sourcePath: string;
  updatedAt: string | null;
  totalCount: number;
  filteredCount: number;
  facets: {
    categories: AssetFacetCount[];
    brands: AssetFacetCount[];
    priceTiers: AssetFacetCount[];
    refreshTiers: AssetFacetCount[];
    statuses: AssetFacetCount[];
    assetStatuses: AssetFacetCount[];
    hasAcidCount: number;
    assetReadyCount: number;
  };
  items: FuxiSkuCatalogItem[];
}

export interface HermesTemplateExampleNote {
  noteId: string;
  noteUrl: string;
  authorNickname: string;
  title: string;
  body: string;
  tags: string[];
  likes: number;
  collected: number;
  comments: number;
  createDate: string;
  slideCount: number;
  slideUrls: string[];
}

export interface HermesTemplateAssetItem {
  styleId: string;
  routeId: string;
  name: string;
  shortLabel: string;
  summary: string;
  benchmarkXhsUserId: string;
  benchmarkNickname: string;
  topicArchetypes: string[];
  archetypeLabels: string[];
  coverLayoutKind: string;
  coverLayoutLabel: string;
  innerLayoutKind: string;
  innerLayoutLabel: string;
  requiresSku: boolean;
  slideCountRange: [number, number] | number[];
  coverPreviewUrl: string;
  innerPreviewUrl: string;
  contactSheetUrl: string;
  previewUrls: string[];
  exampleNote?: HermesTemplateExampleNote | null;
  isCreatorBenchmark?: boolean;
}

export interface HermesTemplateCatalogResponse {
  ok: boolean;
  sourceDir: string;
  generatedAt: string | null;
  manifestUsed: boolean;
  totalCount: number;
  filteredCount: number;
  bloggers: Array<{
    benchmarkXhsUserId: string;
    nickname: string;
    styleCount: number;
    styleIds: string[];
  }>;
  archetypes: Array<{ value: string; label: string }>;
  items: HermesTemplateAssetItem[];
}
