export type ViewTierId = 'mega' | 'high' | 'mid' | 'micro';

export interface ViewTier {
  id: ViewTierId;
  label: string;
  minViews: number;
  maxViews: number;
  colorClass: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  description: string;
}

export interface YouTubeVideo {
  id: string; // 11-char video ID
  url: string;
  title: string;
  channelName: string;
  channelUrl?: string;
  channelId?: string;
  contactEmail?: string;
  subscribers?: string;
  publishedDate: string; // YYYY-MM-DD
  relativeDate: string; // e.g., "3 weeks ago"
  viewCount: number;
  formattedViews: string;
  isLiveStream: boolean;
  isShort: boolean;
  duration: string;
  thumbnailUrl: string;
  categoryTier: ViewTierId;
  selected: boolean;
  niche?: string;
  filterStatus?: {
    passedDate: boolean;
    passedChannel: boolean;
    passedLiveCheck: boolean;
    passedViews: boolean;
    rejectReason?: string;
  };
}

export interface FilterConfig {
  presetRange: '2months' | '1month' | '3months' | '6months' | '1year' | 'all' | 'custom';
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  excludeLiveStreams: boolean;
  uniqueChannel: boolean;
  uniqueChannelStrategy: 'highest_views' | 'newest' | 'oldest';
  englishOnly: boolean; // Default true: English language only, exclude BD & IN content
  excludePreviouslyScraped: boolean; // Default true: remember & exclude channels scraped in past sessions
  selectedTiers: ViewTierId[];
  minViews: number;
  maxViews: number;
  searchKeyword: string;
  selectedNiche: string; // 'All' or specific niche name
}

export interface TabOpenerConfig {
  batchSize: number; // e.g. 20, 30, 40, 50
  delayMs: number; // e.g. 600ms
  autoOpenNext: boolean;
}

// --- Persistent CSV & URL History Types ---
export type CsvUrlStatus = 'PENDING' | 'OPENED' | 'FAILED' | 'SKIPPED' | 'INVALID';
export type CsvDatasetStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'PAUSED';

export interface CsvDatasetUrlRecord {
  id: string; // Unique URL item ID (e.g. `url_${datasetId}_${idx}`)
  datasetId: string;
  rowNumber: number; // 1-based sequential lead row index
  sourceRowIndex?: number; // 1-based index in the original source spreadsheet
  rawUrl: string;
  normalizedUrl: string;
  canonicalId?: string; // canonical channel ID / handle / video ID
  status: CsvUrlStatus;
  openedAt?: string | null;
  failedReason?: string | null;
  title?: string;
  channelName?: string;
  contactEmail?: string;
  niche?: string;
  subscribers?: string | number;
  subscriberCount?: number | null; // Exact verified subscriber count
  subscriberCountVerified?: boolean;
  subscriberCountSource?: string;
  subscriberStatus?: 'QUALIFIED' | 'BELOW_THRESHOLD' | 'UNKNOWN';
  rejectionReason?: string;
  rawFields?: string[];
  // Validation, Diagnostics & Deduplication:
  isValidUrl?: boolean;
  isDuplicate?: boolean;
  duplicateOfRow?: number;
  invalidReason?: string; // 'Missing URL' | 'Malformed / Invalid URL' | 'Duplicate URL' | etc.
  // Linking to scraping / lead verification (Requirement 10):
  channelId?: string;
  scrapingStatus?: 'NOT_SCRAPED' | 'DISCOVERED' | 'QUALIFIED_LEAD' | 'VERIFIED';
  verificationStatus?: string;
  leadId?: string;
  opportunityScore?: number;
}

export interface CsvDataset {
  id: string;
  name: string; // e.g. "outreach_august.csv"
  importSource: 'file_upload' | 'pasted_csv' | 'pasted_urls' | 'google_sheets';
  importedAt: string; // ISO date
  updatedAt: string;
  headers: string[];
  totalRows: number; // Complete source rows loaded from spreadsheet (e.g. 2949)
  totalUrls: number; // Total openable valid URLs (e.g. 2934)
  validUrls: number; // Valid URLs count (e.g. 2934)
  uniqueUrls?: number; // Unique URLs count (e.g. 2934)
  duplicateUrls?: number; // Duplicate source rows count
  invalidUrls?: number; // Invalid or missing URLs count (e.g. 15)
  under1kSubsCount?: number; // Rejected: subscriber_count < 1000
  unknownSubsCount?: number; // Excluded: subscriber count unknown or unverified
  qualifiedSubsCount?: number; // Channels with subscriber_count >= 1000
  openableCount?: number; // Valid, qualified, non-duplicate channels in open queue
  openedCount: number;
  remainingCount: number;
  failedCount: number;
  skippedCount: number;
  status: CsvDatasetStatus;
  currentBatchIndex?: number;
  lastOpenedIndex?: number;
  batchSize?: number;
  delayMs?: number;
  urlColumnIndex: number;
  contentHash: string; // For duplicate dataset detection (Requirement 3)
  items: CsvDatasetUrlRecord[]; // ALL source rows preserved
}

export interface CsvDatasetSummary {
  id: string;
  name: string;
  importSource: 'file_upload' | 'pasted_csv' | 'pasted_urls' | 'google_sheets';
  importedAt: string;
  updatedAt: string;
  totalRows: number;
  totalUrls: number;
  validUrls: number;
  uniqueUrls?: number;
  duplicateUrls?: number;
  invalidUrls?: number;
  under1kSubsCount?: number;
  unknownSubsCount?: number;
  qualifiedSubsCount?: number;
  openableCount?: number;
  openedCount: number;
  remainingCount: number;
  failedCount: number;
  skippedCount: number;
  status: CsvDatasetStatus;
  lastOpenedIndex?: number;
  contentHash: string;
}

export interface ScrapingStats {
  totalScraped: number;
  filteredOutDate: number;
  filteredOutDuplicateChannel: number;
  filteredOutLiveStream: number;
  filteredOutViews: number;
  finalCount: number;
}

export interface ImportedChannel {
  id: string;
  channelName: string;
  channelUrl: string;
  email?: string;
  niche?: string;
  notes?: string;
  rawTextRow?: string;
}

export interface SimilarChannel {
  id: string;
  channelName: string;
  channelUrl: string;
  niche: string;
  subscriberTier: string;
  description: string;
  contactEmail?: string;
  sampleVideoTitle?: string;
  sampleVideoUrl?: string;
  similarityReason: string;
  isDuplicate: boolean; // True if already in seed/extracted list
}

export interface ActivityLogItem {
  id: string;
  timestamp: string;
  type: 'scrape' | 'filter' | 'similar_find' | 'export' | 'open_tabs' | 'reset' | 'system';
  title: string;
  details: string;
  badgeColor?: string;
}

// --- Worldwide Creator Discovery Engine Types ---

export type {
  MusicClassification,
  FilteredMusicContent,
  MusicFilterConfig,
  MusicClassificationResult,
} from './utils/musicClassifier';

export type KeywordStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'RETRYING' | 'PAUSED';

export interface DiscoveryKeyword {
  id: string;
  keyword: string;
  niche: string;
  language: string;
  region: string;
  status: KeywordStatus;
  assignedWorkerId?: string;
  resultsCount: number;
  channelsCount: number;
  musicFiltered?: number;
  updatedAt: string;
  errorMessage?: string;
}

export type WorkerType = 'local_live' | 'local_headless' | 'cloud_runner';

export type WorkerResearchStage =
  | 'IDLE'
  | 'OPENING_PAGE'
  | 'LOADING'
  | 'SEARCHING'
  | 'READING_RESULTS'
  | 'OPENING_VIDEO'
  | 'VERIFYING_CHANNEL'
  | 'READING_CHANNEL'
  | 'CHECKING_DESCRIPTION'
  | 'CHECKING_VIDEOS'
  | 'EXTRACTING_DATA'
  | 'VERIFYING_DATA'
  | 'VALIDATING'
  | 'VALIDATING_DATA'
  | 'QUALIFYING'
  | 'SAVING'
  | 'RECORDING'
  | 'COMPLETED'
  | 'WAITING'
  | 'ERROR'
  | 'BLOCKED'
  | 'OFFLINE'
  | 'PAUSED'
  | 'RUNNING';

export type WorkerDetailedStatus = WorkerResearchStage;
export type WorkerState = WorkerResearchStage;

export type WorkerStatus = 'IDLE' | 'RUNNING' | 'OFFLINE' | 'PAUSED' | 'ERROR' | 'BLOCKED' | WorkerResearchStage;

export interface DiscoveryWorker {
  workerId: string;
  hostname: string;
  ip: string;
  type: WorkerType;
  status: WorkerStatus;
  state: WorkerState; // Explicit 'state' property tracking real-time stages (e.g. 'READING_CHANNEL', 'VERIFYING_DATA', 'VALIDATING')
  detailedStatus?: WorkerDetailedStatus;
  currentKeyword?: string;
  currentChannel?: string;
  lastHeartbeat: string;
  tasksCompleted: number;
  channelsDiscovered: number;
  memoryUsage?: string;
  systemInfo?: string;
  browserPid?: number | null;
  browserStatus?: string;
  pageUrl?: string;
  currentAction?: string;
  lastNavigation?: string;
  dataQualityScore?: number;
}

export interface TestScrapeReport {
  id: string;
  keyword: string;
  timestamp: string;
  browserOpened: boolean;
  youtubeLoaded: boolean;
  searchCompleted: boolean;
  videosFound: number;
  channelsFound: number;
  verifiedChannels: number;
  rejectedChannels: number;
  rejectedReasons: { channelName: string; reason: string }[];
  publicEmailsFound: number;
  generatedEmails: 0; // Strictly 0 per data-integrity rules
  fakeDataCount: 0; // Strictly 0 per data-integrity rules
  dataQualityScore: number; // 0 - 100%
  discoveredCreators: Partial<DiscoveryCreator>[];
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  errorMessage?: string;
  executionTimeMs?: number;
}

export interface QualityScoreBreakdown {
  score: number;
  rating: 'HIGH' | 'PARTIAL' | 'INVALID';
  verifiedCount: number;
  totalFields: number;
  breakdown: { field: string; label: string; verified: boolean; value?: string | number | null; source?: string }[];
}

export type CountryConfidence = 'High' | 'Medium' | 'Low' | 'Unknown';
export type DataVerificationBadge = 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'DEMO_DATA';
export type DataFieldState = 'VERIFIED' | 'UNKNOWN' | 'INVALID';
export type QualificationStatus = 'QUALIFIED' | 'NOT_QUALIFIED' | 'REJECTED' | 'EXCLUDED_INDIA' | 'EXCLUDED_BANGLADESH';
export type CriterionStatus = 'PASS' | 'FAIL' | 'UNKNOWN' | 'NOT_CONFIGURED';

export interface ExcludedChannelRecord {
  channelId: string;
  channelUrl: string;
  channelName: string;
  handle?: string | null;
  country: string;
  countryVerified: boolean;
  countrySource: string | null;
  exclusionStatus: 'EXCLUDED_INDIA' | 'EXCLUDED_BANGLADESH';
  excludedReason: string;
  excludedAt: string;
  sourceKeyword?: string | null;
  sourceVideoId?: string | null;
}

export interface ViewSourceDetail {
  videoId?: string;
  videoTitle?: string;
  videoUrl: string;
  views?: number | null; // numeric views if verified
  viewCount: number | null; // explicit view count
  viewCountVerified: boolean;
  viewCountDataState: DataFieldState; // 'VERIFIED' | 'UNKNOWN' | 'INVALID'
  viewCountSource: string | null; // 'youtube_video_page' | 'youtube_search_result' | null
  viewCountObservedText: string;
  rawViewText?: string;
  isExcludedFromAverage: boolean;
  exclusionReason?: string | null;
}

export interface LeadScoreComponent {
  name: string;
  score: number;
  maxScore: number;
  verified: boolean;
  reason: string;
}

export interface LeadScoreBreakdown {
  subscriberScore: number;
  viewScore: number;
  activityScore: number;
  emailScore: number;
  totalScore: number;
  components: LeadScoreComponent[];
}

export interface QualificationCriterionResult {
  name: string;
  label: string;
  required: boolean;
  observedValue: string | number | boolean | null;
  thresholdOrTarget?: string | number | boolean | null;
  status: CriterionStatus;
  reason: string;
}

export interface DiscoveryCreator {
  id: string;
  internalChannelId?: string; // e.g. 'CH_000001'
  youtubeChannelId?: string | null; // e.g. 'UC...'
  channelId: string;
  channelName: string;
  channelUrl: string;
  handle?: string | null;
  country: string; // e.g., 'United States', 'Germany', 'Japan', 'Unknown'
  countryConfidence: CountryConfidence;
  countrySignals?: string[]; // e.g. ['Channel About text', 'Top TLD']
  countryVerified?: boolean;
  countryDataState?: DataFieldState;
  countrySource?: string | null;
  language: string; // e.g. 'English', 'Spanish', 'Japanese', 'Unknown'
  subscriberCount: number | null;
  subscriberTextObserved?: string | null;
  subscriberTier: string; // e.g. '100K - 500K' or 'Not Disclosed'
  subscriberCountVerified?: boolean;
  subscriberDataState?: DataFieldState;
  subscriberCountSource?: 'youtube_channel_page' | 'youtube_search_result' | 'none' | string | null;
  totalViews: number | null;
  videoCount: number | null;
  lastUploadDate?: string | null; // YYYY-MM-DD
  averageViews: number | null;
  recentAverageViews: number | null;
  averageViewsVerified?: boolean;
  viewsDataState?: DataFieldState;
  averageViewsSampleSize?: number;
  verifiedViewSamplesCount?: number;
  excludedViewSamplesCount?: number;
  totalViewSamplesCount?: number;
  viewSourceDetails?: ViewSourceDetail[];
  averageViewsCalculationMethod?: string | null;
  uploadFrequency?: string | null; // e.g., '3 uploads/week'
  category: string; // e.g., 'Tech & AI', 'Travel Vlog'
  publicBusinessEmail?: string | null;
  emailVerified?: boolean;
  emailDataState?: DataFieldState;
  emailSource?: 'channel_description' | 'video_description' | 'none' | string | null;
  emailSourceUrl?: string | null;
  sourceVideoId?: string | null;
  socialLinks?: string[];
  opportunityScore: number; // 0 - 100
  opportunityReasons?: string[];
  leadScoreBreakdown?: LeadScoreBreakdown;
  isLead: boolean;
  leadStatus: 'QUALIFIED' | 'DISCOVERED' | 'DISQUALIFIED' | 'EXCLUDED';
  qualificationStatus?: QualificationStatus;
  qualificationReason?: string;
  qualificationReasons?: string[];
  qualificationCriteria?: QualificationCriterionResult[];
  recordValidationStatus?: 'VALID' | 'INVALID' | 'NEEDS_RECHECK';
  validationIssues?: string[];
  reverifiedAt?: string | null;
  firstDiscoveredAt: string;
  lastCheckedAt: string;
  lastSeenAt?: string;
  sampleVideoTitle?: string | null;
  sampleVideoUrl?: string | null;
  sourceKeyword?: string;
  keywords?: string[];
  discoveredFromKeywords?: string[];
  verificationStatus?: DataVerificationBadge;
}

export interface DataAuditStats {
  totalDiscovered: number;
  totalVerified: number;
  totalUnverified: number;
  totalInvalid: number;
  totalNeedsRecheck: number;
  totalRejected: number;
  totalQualifiedLeads: number;
  emailsFound: number;
  emailsFromChannelDesc: number;
  emailsFromVideoDesc: number;
  emailsNotFound: number;
  countriesVerified: number;
  countriesUnknown: number;
  avgSubscribers: number;
  avgViewsSampled: number;
  // UI compatibility aliases
  totalCreators?: number;
  qualifiedLeads?: number;
  verifiedCreators?: number;
  emailFoundCount?: number;
  invalidCreators?: number;
}

export interface LeadSettings {
  minSubscribers: number;
  maxSubscribers: number;
  minAvgViews: number;
  minViewSampleSize?: number;
  minOpportunityScore: number;
  requireEmail: boolean;
  maxDaysSinceLastUpload: number;
  excludedCountries?: string[];
}

export type EngineDiscoveryMode = 'KEYWORD_DISCOVERY' | 'RECOMMENDATION_GRAPH' | 'HYBRID';
export type DiscoveryEngineMode = EngineDiscoveryMode;
export type VideoNodeStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'SKIPPED' | 'FAILED';

export type GraphKeywordStatus = 'Pending' | 'Processing' | 'Completed' | 'Failed' | 'Paused';
export type GraphRunStatus = 'Created' | 'Running' | 'Paused' | 'Interrupted' | 'Completed' | 'Stopped' | 'Failed';

export interface GraphDiscoveryKeyword {
  id: string;
  keyword: string;
  status: GraphKeywordStatus;
  runId: string | null;
  workerId?: string | null;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  lastHeartbeat?: string | null;
  attemptCount?: number;
  channelsFound: number;
  uniqueChannelsFound: number;
  musicFiltered?: number;
  errorMessage?: string | null;
}

export interface GraphDiscoveryRun {
  runId: string;
  name?: string;
  startTime: string;
  endTime?: string | null;
  lastActivityAt?: string | null;
  totalKeywords: number;
  completedKeywords: number;
  processingKeywords?: number;
  failedKeywords: number;
  pendingKeywords: number;
  totalChannelsFound: number;
  uniqueChannelsFound: number;
  duplicateChannels: number;
  musicFiltered?: number;
  status: GraphRunStatus;
}

export interface DiscoveryRecoveryLog {
  id: string;
  timestamp: string;
  type: 'info' | 'warning' | 'error' | 'success';
  message: string;
}

export interface GraphDiscoveredChannel {
  channelId: string;
  internalChannelId?: string; // e.g. 'CH_000001'
  youtubeChannelId?: string | null; // e.g. 'UC...'
  channelName: string;
  handle?: string | null;
  channelUrl: string;
  country?: string | null;
  countryVerified?: boolean;
  countrySource?: string | null;
  language?: string | null;
  subscriberCount?: number | null;
  subscriberCountVerified?: boolean;
  subscriberCountSource?: 'youtube_channel_page' | 'youtube_search_result' | 'none';
  email?: string | null;
  emailVerified?: boolean;
  emailSource?: 'channel_description' | 'video_description' | 'none';
  emailSourceUrl?: string | null;
  category?: string | null;
  sampleVideoTitle?: string | null;
  sampleVideoUrl?: string | null;
  discoveredAt: string;
  lastSeenAt?: string;
  updatedAt?: string;
  runId: string;
  keywords: string[];
  keywordIds?: string[];
}

export interface GraphDashboardStats {
  totalKeywords: number;
  pendingKeywords: number;
  processingKeywords: number;
  completedKeywords: number;
  failedKeywords: number;
  channelsFound: number;
  uniqueChannels: number;
  duplicateChannels: number;
  emailsFound: number;
  musicFiltered?: number;
  totalRuns: number;
  activeRunId?: string | null;
}

export interface DiscoveryVideoNode {
  videoId: string; // 11-character YouTube video ID
  videoUrl: string;
  title?: string | null;
  channelId?: string | null;
  channelName?: string | null;
  channelUrl?: string | null;
  views?: number | null;
  publishedAt?: string | null;
  duration?: string | null;
  parentVideoId?: string | null;
  depth: number; // 0 = seed
  status: VideoNodeStatus;
  assignedWorkerId?: string | null;
  recommendationsCount?: number;
  discoveredAt: string;
  processedAt?: string | null;
  sourceKeyword?: string | null;
  seedSource?: string | null;
  errorMessage?: string | null;
}

export interface VideoRelationship {
  id: string;
  parentVideoId: string;
  childVideoId: string;
  discoveredAt: string;
}

export interface RecommendationGraphConfig {
  maxDepth: number; // default 3
  maxRecommendationsPerVideo: number; // default 10
  maxTotalVideos: number; // default 5000
  maxTotalChannels: number | null; // null = Unlimited (default null)
  maxRuntimeMinutes: number; // default 180 (0 = unlimited)
}

export interface GraphStats {
  seedVideosCount: number;
  discoveredVideosCount: number;
  processedVideosCount: number;
  pendingVideosCount: number;
  failedVideosCount: number;
  uniqueChannelsCount: number;
  qualifiedLeadsCount: number;
  maxDepthReached: number;
}

export type EffectiveEngineState =
  | 'IDLE'
  | 'STARTING'
  | 'RUNNING'
  | 'PAUSED'
  | 'WAITING_FOR_WORKER'
  | 'STOPPED'
  | 'ERROR';

export interface EngineStats {
  status: 'IDLE' | 'RUNNING' | 'PAUSED' | 'STOPPED' | 'STARTING';
  effectiveState: EffectiveEngineState;
  startedAt?: string | null;
  runtimeSeconds?: number;
  currentRunId?: string | null;
  mode: EngineDiscoveryMode;
  browserMode: 'live' | 'headless';
  maxWorkers: number;
  activeWorkers: number;
  activeSearches: number;
  queuedKeywords: number;
  completedKeywords: number;
  channelsDiscovered: number;
  qualifiedLeads: number;
  videosProcessed: number;
  newChannels: number;
  excludedIndia: number;
  excludedBangladesh: number;
  unknownLocationCount: number;
  otherCountriesCount?: number;
  musicFiltered?: number;
  errorsCount: number;
  lastCycleAt: string;
  recommendationConfig?: RecommendationGraphConfig;
  graphStats?: GraphStats;
  connectedWorkers?: number;
  desiredWorkers?: number;
}

export interface CountryLeadStat {
  country: string;
  count: number;
  pct: number;
  flag: string;
  avgScore: number;
}

export interface DiscoveryLog {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warning' | 'error';
  workerId?: string;
  keyword?: string;
  message: string;
}



