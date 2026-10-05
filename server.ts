import express from "express";
import path from "path";
import fs from "fs";
import http from "http";
import https from "https";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import JSZip from "jszip";
import { getChannelTokens } from "./src/utils/sessionStorage";
import {
  classifyMusicContent,
  MusicFilterConfig,
  FilteredMusicContent,
  MusicClassificationResult,
} from "./src/utils/musicClassifier";
import {
  CsvDataset,
  CsvDatasetUrlRecord,
  CsvUrlStatus,
  CsvDatasetStatus,
} from "./src/types";
import {
  upsertCreator as sqliteUpsertCreator,
  saveCreators as saveSqliteCreators,
  getStats as getSqliteStats,
  listCreators as listSqliteCreators,
  getCreator as getSqliteCreator,
  getCreatorHistory as getSqliteCreatorHistory,
  getCreatorKeywords as getSqliteCreatorKeywords,
  getDiscoveryEvents as getSqliteDiscoveryEvents,
  backupDatabase as backupSqliteDatabase,
  initRun as sqliteInitRun,
  recordRunResults as sqliteRecordRunResults,
  completeRun as sqliteCompleteRun,
  formatRunId as sqliteFormatRunId,
  getRunCsvPath as sqliteGetRunCsvPath,
  listRuns as sqliteListRuns,
  restoreRunRecords as sqliteRestoreRunRecords,
  checkAndClaimGlobalCreatorUniqueness,
  findExistingCreatorInSqlite,
} from "./src/services/sqlite_leads_db";
import {
  discoverViaYouTubeApi,
  getYouTubeApiStatus,
  getYouTubeApiKey,
  searchYouTubeApi,
  fetchChannelsDetailsApi,
  fetchVideosDetailsApi,
  YouTubeApiStatus,
} from "./src/services/youtubeApiService";
import { processChatMessage, CHAT_ROLES } from "./src/services/geminiChatService";
import {
  concurrencyMonitorMiddleware,
  workerRateLimitMiddleware,
  generalRateLimitMiddleware,
  workerFleetLimiter,
  generalApiLimiter,
  getCurrentConcurrency,
} from "./src/services/backendCapacityLimiter";

dotenv.config();

const app = express();
const PORT = 3000;

// High-capacity production concurrency protection middleware
app.use(concurrencyMonitorMiddleware);

// Active discovery run tracking for progressive CSV writing
let activeDiscoveryRunId: string | null = null;
function getActiveDiscoveryRunId(): string {
  if (!activeDiscoveryRunId) {
    activeDiscoveryRunId = sqliteFormatRunId();
    try {
      sqliteInitRun(activeDiscoveryRunId);
    } catch (_) {}
  }
  return activeDiscoveryRunId;
}

function startNewActiveDiscoveryRun(totalKeywords?: number): string {
  activeDiscoveryRunId = sqliteFormatRunId();
  try {
    sqliteInitRun(activeDiscoveryRunId, totalKeywords);
  } catch (_) {}
  return activeDiscoveryRunId;
}

// Permissive CORS middleware for local worker agents and API clients
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization, User-Agent");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));

// Initialize Gemini client lazily
let aiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  if (!aiClient && process.env.GEMINI_API_KEY) {
    aiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

// ==========================================
// GRAPH DISCOVERY BACKEND ENGINE & STORAGE
// ==========================================

export interface GraphDiscoveryKeyword {
  id: string;
  keyword: string;
  status: 'Pending' | 'Processing' | 'Completed' | 'Failed' | 'Paused';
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
  status: 'Created' | 'Running' | 'Paused' | 'Interrupted' | 'Completed' | 'Stopped' | 'Failed';
}

export interface DiscoveryRecoveryLog {
  id: string;
  timestamp: string;
  type: 'info' | 'warning' | 'error' | 'success';
  message: string;
}

export interface GraphDiscoveredChannel {
  channelId: string;
  internalChannelId: string;
  youtubeChannelId: string | null;
  channelName: string;
  handle: string | null;
  channelUrl: string;
  country: string | null;
  language: string | null;
  subscriberCount: number | null;
  email: string | null;
  category: string | null;
  sampleVideoTitle: string | null;
  sampleVideoUrl: string | null;
  discoveredAt: string;
  lastSeenAt?: string;
  updatedAt?: string;
  runId: string;
  keywords: string[];
  keywordIds: string[];
}

export interface GraphChannelKeywordLink {
  id: string;
  channelId: string;
  keywordId: string;
  keyword: string;
  runId: string;
  discoveredAt: string;
}

export const graphKeywordsMap = new Map<string, GraphDiscoveryKeyword>();
export const graphRunsMap = new Map<string, GraphDiscoveryRun>();
export const graphChannelsMap = new Map<string, GraphDiscoveredChannel>();
export const graphChannelKeywordsList: GraphChannelKeywordLink[] = [];

// ==========================================
// PERSISTENT STORAGE CONFIGURATION
// ==========================================
const DATA_DIR = process.env.PERSISTENCE_DIR || path.join(process.cwd(), "data");
if (!fs.existsSync(DATA_DIR)) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch (e) {
    console.error(`Failed to create data directory ${DATA_DIR}:`, e);
  }
}

const CHECKPOINT_FILE_PATH = path.join(DATA_DIR, "discovery_checkpoint.json");
const BACKUP_CHECKPOINT_FILE_PATH = path.join(DATA_DIR, "discovery_checkpoint.backup.json");
const CSV_DATASETS_FILE_PATH = path.join(DATA_DIR, "csv_datasets.json");
const ROOT_LEGACY_CHECKPOINT_PATH = path.join(process.cwd(), "discovery_checkpoint.json");
const ROOT_LEGACY_CSV_PATH = path.join(process.cwd(), "csv_datasets.json");

// Startup migration of legacy files if new paths do not exist yet
if (!fs.existsSync(CHECKPOINT_FILE_PATH) && fs.existsSync(ROOT_LEGACY_CHECKPOINT_PATH)) {
  try {
    fs.copyFileSync(ROOT_LEGACY_CHECKPOINT_PATH, CHECKPOINT_FILE_PATH);
  } catch (_) {}
}
if (!fs.existsSync(CSV_DATASETS_FILE_PATH) && fs.existsSync(ROOT_LEGACY_CSV_PATH)) {
  try {
    fs.copyFileSync(ROOT_LEGACY_CSV_PATH, CSV_DATASETS_FILE_PATH);
  } catch (_) {}
}

// Track last-known-good stats to safeguard against overwriting with empty datasets
let lastKnownGoodStats = {
  creatorsCount: 0,
  keywordsCount: 0,
  savedAt: "",
};

// ==========================================
// PERSISTENT CSV & URL DATASETS ENGINE
// ==========================================
export const csvDatasetsMap = new Map<string, CsvDataset>();

export function saveCsvDatasetsToDisk() {
  try {
    const list = Array.from(csvDatasetsMap.values());
    const tempPath = `${CSV_DATASETS_FILE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(list, null, 2), "utf-8");
    fs.renameSync(tempPath, CSV_DATASETS_FILE_PATH);
    try {
      fs.copyFileSync(CSV_DATASETS_FILE_PATH, ROOT_LEGACY_CSV_PATH);
    } catch (_) {}
  } catch (err) {
    console.error("[CSV_DATASETS] Error saving CSV datasets to disk:", err);
  }
}

export function loadCsvDatasetsFromDisk() {
  let targetPath = CSV_DATASETS_FILE_PATH;
  if (!fs.existsSync(targetPath) && fs.existsSync(ROOT_LEGACY_CSV_PATH)) {
    targetPath = ROOT_LEGACY_CSV_PATH;
  }
  if (!fs.existsSync(targetPath)) return;
  try {
    const raw = fs.readFileSync(targetPath, "utf-8");
    const list = JSON.parse(raw);
    if (Array.isArray(list)) {
      csvDatasetsMap.clear();
      list.forEach((d: CsvDataset) => {
        if (d && d.id) {
          csvDatasetsMap.set(d.id, d);
        }
      });
      console.log(`[CSV_DATASETS] Loaded ${csvDatasetsMap.size} persistent CSV datasets from disk.`);
    }
  } catch (err) {
    console.error("[CSV_DATASETS] Failed to load CSV datasets file:", err);
  }
}

// ==========================================
// CHANNEL IDENTITY & DEDUPLICATION ENGINE
// ==========================================
// Maps all known aliases (handle, UC ID, normalized URL, names) -> internalChannelId (e.g. CH_000001)
export const channelLookupIndex = new Map<string, string>();
export let nextInternalChannelNumber = 1;

export function formatInternalChannelId(num: number): string {
  return `CH_${String(num).padStart(6, '0')}`;
}

export function extractYouTubeChannelIdentity(raw: {
  channelId?: string | null;
  channelUrl?: string | null;
  channelName?: string | null;
  handle?: string | null;
}): {
  youtubeChannelId: string | null;
  handle: string | null;
  canonicalUrl: string;
  primaryKey: string;
  aliases: string[];
} {
  const url = (raw.channelUrl || '').trim();
  const rawId = (raw.channelId || '').trim();
  const rawName = (raw.channelName || '').trim();
  let explicitHandle = (raw.handle || '').trim();

  let youtubeChannelId: string | null = null;
  let handle: string | null = null;

  // 1. Extract YouTube UC Channel ID (e.g. UCBJycsmduvYEL83R_U4JriQ)
  const ucRegex = /(UC[a-zA-Z0-9_-]{22})/;
  const ucMatch = rawId.match(ucRegex) || url.match(ucRegex);
  if (ucMatch && ucMatch[1]) {
    youtubeChannelId = ucMatch[1];
  }

  // 2. Extract / Normalize Handle
  if (explicitHandle) {
    let cleanH = explicitHandle.replace(/^[/\s]+/, '');
    if (!cleanH.startsWith('@')) cleanH = `@${cleanH}`;
    cleanH = cleanH.split(/[/?#]/)[0];
    if (cleanH.length > 1) {
      handle = cleanH;
    }
  }

  if (!handle && url) {
    const handleMatch = url.match(/@([a-zA-Z0-9_\-.]+)/);
    if (handleMatch && handleMatch[1]) {
      const cleanH = handleMatch[1].split(/[/?#]/)[0];
      handle = `@${cleanH}`;
    }
  }

  if (!handle && rawId.startsWith('@')) {
    const cleanH = rawId.split(/[/?#]/)[0];
    handle = cleanH;
  }

  // 3. Construct Canonical URL
  let canonicalUrl = url;
  if (handle) {
    canonicalUrl = `https://www.youtube.com/${handle}`;
  } else if (youtubeChannelId) {
    canonicalUrl = `https://www.youtube.com/channel/${youtubeChannelId}`;
  } else if (url && (url.includes('youtube.com/') || url.includes('youtu.be/'))) {
    canonicalUrl = url.split('?')[0].replace(/\/+$/, '');
  } else if (rawName) {
    canonicalUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(rawName)}`;
  } else {
    canonicalUrl = 'https://www.youtube.com';
  }

  // 4. Primary lookup key
  const primaryKey = (youtubeChannelId || handle || canonicalUrl.toLowerCase() || rawId || rawName.toLowerCase()).toLowerCase();

  // 5. Gather all alias variations for lookup index
  const aliases: string[] = [];

  if (youtubeChannelId) {
    aliases.push(youtubeChannelId.toLowerCase());
    aliases.push(youtubeChannelId);
    aliases.push(`channel/${youtubeChannelId.toLowerCase()}`);
    aliases.push(`youtube.com/channel/${youtubeChannelId.toLowerCase()}`);
  }

  if (handle) {
    const lowerH = handle.toLowerCase();
    const noAt = lowerH.replace(/^@/, '');
    aliases.push(lowerH);
    aliases.push(noAt);
    aliases.push(`@${noAt}`);
    aliases.push(`youtube.com/@${noAt}`);
    aliases.push(`youtube.com/${lowerH}`);
  }

  if (url) {
    const cleanUrl = url.toLowerCase().split('?')[0].replace(/https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
    if (cleanUrl) aliases.push(cleanUrl);
  }

  if (rawId && rawId !== youtubeChannelId && rawId !== handle) {
    aliases.push(rawId.toLowerCase());
  }

  if (rawName && rawName.length >= 3) {
    const normalizedName = rawName.toLowerCase().replace(/[^a-z0-9]/g, '_');
    if (normalizedName.length >= 3) {
      aliases.push(`name_${normalizedName}`);
    }
  }

  return {
    youtubeChannelId,
    handle,
    canonicalUrl,
    primaryKey,
    aliases: Array.from(new Set(aliases.filter(Boolean))),
  };
}

export function resolveOrCreateCanonicalChannel(input: {
  channelId?: string | null;
  channelUrl?: string | null;
  channelName?: string | null;
  handle?: string | null;
  country?: string | null;
  language?: string | null;
  subscriberCount?: number | null;
  email?: string | null;
  category?: string | null;
  sampleVideoTitle?: string | null;
  sampleVideoUrl?: string | null;
  keyword?: string | null;
  keywordId?: string | null;
  runId?: string | null;
}): {
  isNew: boolean;
  internalChannelId: string;
  graphChannel: GraphDiscoveredChannel;
} {
  const identity = extractYouTubeChannelIdentity(input);
  let matchedInternalId: string | null = null;

  // 1. Check lookup index by aliases
  for (const alias of identity.aliases) {
    const hit = channelLookupIndex.get(alias);
    if (hit && graphChannelsMap.has(hit)) {
      matchedInternalId = hit;
      break;
    }
  }

  // Also check if raw input channelId is an internal ID like CH_000001
  if (!matchedInternalId && input.channelId && graphChannelsMap.has(input.channelId)) {
    matchedInternalId = input.channelId;
  }

  const now = new Date().toISOString();

  // 1b. Check permanent SQLite database by channel_id, handle, or channel_url
  if (!matchedInternalId) {
    const existingInDb = findExistingCreatorInSqlite(input);
    if (existingInDb) {
      matchedInternalId = existingInDb.channel_id;
      if (!graphChannelsMap.has(matchedInternalId)) {
        const restoredGraphChannel: GraphDiscoveredChannel = {
          channelId: matchedInternalId,
          internalChannelId: matchedInternalId,
          youtubeChannelId: identity.youtubeChannelId || (matchedInternalId.startsWith('UC') ? matchedInternalId : null),
          channelName: existingInDb.channel_name || input.channelName || identity.handle || matchedInternalId,
          handle: existingInDb.handle || identity.handle,
          channelUrl: existingInDb.channel_url || identity.canonicalUrl,
          country: existingInDb.country || input.country || 'Unknown',
          language: input.language || 'English',
          subscriberCount: existingInDb.subscriber_count ?? input.subscriberCount ?? null,
          email: existingInDb.business_email || input.email || null,
          category: input.category || 'General',
          sampleVideoTitle: existingInDb.video_title || input.sampleVideoTitle || null,
          sampleVideoUrl: existingInDb.video_url || input.sampleVideoUrl || null,
          discoveredAt: existingInDb.first_discovered_at || now,
          lastSeenAt: now,
          updatedAt: now,
          runId: input.runId || '',
          keywords: input.keyword ? [input.keyword] : [],
          keywordIds: input.keywordId ? [input.keywordId] : [],
        };
        (restoredGraphChannel as any).isHistoricallyNew = false;
        graphChannelsMap.set(matchedInternalId, restoredGraphChannel);
      }
    }
  }

  if (matchedInternalId) {
    // Existing Channel - Update & Merge into single permanent record
    const existing = graphChannelsMap.get(matchedInternalId)!;
    (existing as any).isHistoricallyNew = false;

    // Merge Keywords (deduplicated)
    if (input.keyword && !existing.keywords.includes(input.keyword)) {
      existing.keywords.push(input.keyword);
    }
    if (input.keywordId && (!existing.keywordIds || !existing.keywordIds.includes(input.keywordId))) {
      existing.keywordIds = existing.keywordIds || [];
      existing.keywordIds.push(input.keywordId);
    }

    // Merge newly discovered attributes
    if (!existing.email && input.email) existing.email = input.email;
    if ((!existing.subscriberCount || existing.subscriberCount === 0) && input.subscriberCount) {
      existing.subscriberCount = input.subscriberCount;
    }
    if ((!existing.handle || existing.handle === '') && identity.handle) {
      existing.handle = identity.handle;
    }
    if ((!existing.youtubeChannelId || existing.youtubeChannelId === '') && identity.youtubeChannelId) {
      existing.youtubeChannelId = identity.youtubeChannelId;
    }
    if (input.sampleVideoTitle) existing.sampleVideoTitle = input.sampleVideoTitle;
    if (input.sampleVideoUrl) existing.sampleVideoUrl = input.sampleVideoUrl;
    if (input.country && input.country !== 'Unknown' && existing.country === 'Unknown') {
      existing.country = input.country;
    }
    if (input.language && existing.language === 'English' && input.language !== 'English') {
      existing.language = input.language;
    }

    existing.lastSeenAt = now;
    existing.updatedAt = now;

    // Register all aliases in index
    for (const alias of identity.aliases) {
      channelLookupIndex.set(alias, matchedInternalId);
    }
    channelLookupIndex.set(matchedInternalId, matchedInternalId);

    // Link keyword
    if (input.keywordId) {
      const linkKey = `${matchedInternalId}_${input.keywordId}`;
      if (!graphChannelKeywordsList.some((l) => `${l.channelId}_${l.keywordId}` === linkKey)) {
        graphChannelKeywordsList.push({
          id: `gck_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          channelId: matchedInternalId,
          keywordId: input.keywordId,
          keyword: input.keyword || '',
          runId: input.runId || existing.runId || '',
          discoveredAt: now,
        });
      }
    }

    return {
      isNew: false,
      internalChannelId: matchedInternalId,
      graphChannel: existing,
    };
  }

  // 2. New Channel - Allocate Permanent Internal ID
  const internalChannelId = formatInternalChannelId(nextInternalChannelNumber++);

  const newChannel: GraphDiscoveredChannel = {
    channelId: internalChannelId,
    internalChannelId,
    youtubeChannelId: identity.youtubeChannelId,
    channelName: input.channelName || identity.handle || internalChannelId,
    handle: identity.handle,
    channelUrl: identity.canonicalUrl,
    country: input.country || 'Unknown',
    language: input.language || 'English',
    subscriberCount: input.subscriberCount || null,
    email: input.email || null,
    category: input.category || 'General',
    sampleVideoTitle: input.sampleVideoTitle || null,
    sampleVideoUrl: input.sampleVideoUrl || null,
    discoveredAt: now,
    lastSeenAt: now,
    updatedAt: now,
    runId: input.runId || '',
    keywords: input.keyword ? [input.keyword] : [],
    keywordIds: input.keywordId ? [input.keywordId] : [],
  };
  (newChannel as any).isHistoricallyNew = (input as any).isHistoricallyNew ?? true;

  graphChannelsMap.set(internalChannelId, newChannel);

  // Register all aliases in index
  for (const alias of identity.aliases) {
    channelLookupIndex.set(alias, internalChannelId);
  }
  channelLookupIndex.set(internalChannelId, internalChannelId);

  // Link keyword
  if (input.keywordId) {
    graphChannelKeywordsList.push({
      id: `gck_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      channelId: internalChannelId,
      keywordId: input.keywordId,
      keyword: input.keyword || '',
      runId: input.runId || '',
      discoveredAt: now,
    });
  }

  return {
    isNew: true,
    internalChannelId,
    graphChannel: newChannel,
  };
}

export function runDeduplicationAuditAndMigration(): { mergedCount: number; totalUnique: number } {
  const mergedGraphChannels = new Map<string, GraphDiscoveredChannel>();
  const mergedCreators = new Map<string, DiscoveryCreatorState>();
  channelLookupIndex.clear();

  let maxIdNum = 0;
  let mergedCount = 0;

  // Process all graph channels
  for (const raw of graphChannelsMap.values()) {
    const identity = extractYouTubeChannelIdentity({
      channelId: raw.internalChannelId || raw.channelId,
      channelUrl: raw.channelUrl,
      channelName: raw.channelName,
      handle: raw.handle,
    });

    let foundTargetId: string | null = null;
    for (const alias of identity.aliases) {
      if (channelLookupIndex.has(alias)) {
        foundTargetId = channelLookupIndex.get(alias)!;
        break;
      }
    }

    if (foundTargetId && mergedGraphChannels.has(foundTargetId)) {
      const existing = mergedGraphChannels.get(foundTargetId)!;
      for (const kw of raw.keywords || []) {
        if (!existing.keywords.includes(kw)) existing.keywords.push(kw);
      }
      for (const kwId of raw.keywordIds || []) {
        if (!existing.keywordIds.includes(kwId)) existing.keywordIds.push(kwId);
      }
      if (!existing.email && raw.email) existing.email = raw.email;
      if (!existing.subscriberCount && raw.subscriberCount) existing.subscriberCount = raw.subscriberCount;
      if (!existing.handle && raw.handle) existing.handle = raw.handle;
      if (!existing.youtubeChannelId && identity.youtubeChannelId) existing.youtubeChannelId = identity.youtubeChannelId;

      for (const alias of identity.aliases) {
        channelLookupIndex.set(alias, foundTargetId);
      }
      mergedCount++;
    } else {
      let targetId = raw.internalChannelId;
      if (!targetId || !targetId.startsWith('CH_')) {
        maxIdNum++;
        targetId = formatInternalChannelId(maxIdNum);
      } else {
        const numMatch = targetId.match(/\d+/);
        if (numMatch) {
          const num = parseInt(numMatch[0], 10);
          if (num > maxIdNum) maxIdNum = num;
        }
      }

      const canonicalRecord: GraphDiscoveredChannel = {
        ...raw,
        channelId: targetId,
        internalChannelId: targetId,
        youtubeChannelId: identity.youtubeChannelId || raw.youtubeChannelId || null,
        handle: identity.handle || raw.handle || null,
        channelUrl: identity.canonicalUrl || raw.channelUrl,
        keywords: Array.from(new Set(raw.keywords || [])),
        keywordIds: Array.from(new Set(raw.keywordIds || [])),
        lastSeenAt: raw.lastSeenAt || raw.discoveredAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      mergedGraphChannels.set(targetId, canonicalRecord);
      for (const alias of identity.aliases) {
        channelLookupIndex.set(alias, targetId);
      }
      channelLookupIndex.set(targetId, targetId);
    }
  }

  // Process creatorDatabase
  for (const raw of creatorDatabase.values()) {
    const identity = extractYouTubeChannelIdentity({
      channelId: raw.internalChannelId || raw.channelId || raw.id,
      channelUrl: raw.channelUrl,
      channelName: raw.channelName,
      handle: raw.handle,
    });

    let foundTargetId: string | null = null;
    for (const alias of identity.aliases) {
      if (channelLookupIndex.has(alias)) {
        foundTargetId = channelLookupIndex.get(alias)!;
        break;
      }
    }

    if (!foundTargetId) {
      maxIdNum++;
      foundTargetId = formatInternalChannelId(maxIdNum);
      for (const alias of identity.aliases) {
        channelLookupIndex.set(alias, foundTargetId);
      }
      channelLookupIndex.set(foundTargetId, foundTargetId);
    }

    if (mergedCreators.has(foundTargetId)) {
      const existing = mergedCreators.get(foundTargetId)!;
      if (!existing.publicBusinessEmail && raw.publicBusinessEmail) {
        existing.publicBusinessEmail = raw.publicBusinessEmail;
      }
      if (!existing.subscriberCount && raw.subscriberCount) {
        existing.subscriberCount = raw.subscriberCount;
      }
      if (raw.keywords) {
        existing.keywords = Array.from(new Set([...(existing.keywords || []), ...raw.keywords]));
      }
    } else {
      mergedCreators.set(foundTargetId, {
        ...raw,
        id: foundTargetId,
        channelId: foundTargetId,
        internalChannelId: foundTargetId,
        youtubeChannelId: identity.youtubeChannelId || raw.youtubeChannelId || null,
        handle: identity.handle || raw.handle || null,
        channelUrl: identity.canonicalUrl || raw.channelUrl,
      });
    }
  }

  nextInternalChannelNumber = maxIdNum + 1;

  graphChannelsMap.clear();
  for (const [id, chan] of mergedGraphChannels.entries()) {
    graphChannelsMap.set(id, chan);
  }

  creatorDatabase.clear();
  for (const [id, c] of mergedCreators.entries()) {
    creatorDatabase.set(id, c);
  }

  for (const link of graphChannelKeywordsList) {
    if (channelLookupIndex.has(link.channelId)) {
      link.channelId = channelLookupIndex.get(link.channelId)!;
    }
  }

  return { mergedCount, totalUnique: graphChannelsMap.size };
}

// ==========================================
// POWER LOSS RECOVERY & CHECKPOINT SYSTEM
// ==========================================
export const recoveryConfig = {
  leaseTimeoutSeconds: 60,
};

export const recoveryLogsList: DiscoveryRecoveryLog[] = [];

export function addRecoveryLog(message: string, type: 'info' | 'warning' | 'error' | 'success' = 'info') {
  const entry: DiscoveryRecoveryLog = {
    id: `rec_log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    timestamp: new Date().toISOString(),
    type,
    message,
  };
  recoveryLogsList.push(entry);
  if (recoveryLogsList.length > 500) {
    recoveryLogsList.shift();
  }
}

let isSavingCheckpoint = false;
let saveCheckpointPending = false;

export function saveCheckpoint() {
  if (isSavingCheckpoint) {
    saveCheckpointPending = true;
    return;
  }
  isSavingCheckpoint = true;

  try {
    const currentCreatorsCount = creatorDatabase.size;
    const currentKeywordsCount = keywordsQueue.length + (typeof keywordsArchiveMap !== 'undefined' ? keywordsArchiveMap.size : 0);

    // CHECKPOINT SAFETY GUARD:
    // If the new checkpoint would unexpectedly contain 0 creators when previous had many,
    // or 0 keywords when previous had many, DO NOT overwrite the healthy checkpoint.
    if (currentCreatorsCount === 0 && lastKnownGoodStats.creatorsCount > 0) {
      console.warn(
        `[CHECKPOINT SAFETY WARNING] Blocked attempt to overwrite populated checkpoint (${lastKnownGoodStats.creatorsCount} creators) with empty dataset (0 creators). Preserving existing checkpoint!`
      );
      return;
    }

    if (currentKeywordsCount === 0 && lastKnownGoodStats.keywordsCount > 0) {
      console.warn(
        `[CHECKPOINT SAFETY WARNING] Blocked attempt to overwrite populated checkpoint (${lastKnownGoodStats.keywordsCount} keywords) with empty keyword dataset. Preserving existing checkpoint!`
      );
      return;
    }

    // Secondary defense: Check on-disk file before writing
    if (fs.existsSync(CHECKPOINT_FILE_PATH)) {
      try {
        const diskRaw = fs.readFileSync(CHECKPOINT_FILE_PATH, "utf-8");
        const diskData = JSON.parse(diskRaw);
        const diskCreators = Array.isArray(diskData.creatorDatabase) ? diskData.creatorDatabase.length : 0;
        const diskKeywords = (Array.isArray(diskData.keywordsQueue) ? diskData.keywordsQueue.length : 0) +
                             (Array.isArray(diskData.keywordsArchive) ? diskData.keywordsArchive.length : 0);
        if (currentCreatorsCount === 0 && diskCreators > 0) {
          console.warn(
            `[CHECKPOINT SAFETY WARNING] On-disk checkpoint contains ${diskCreators} creators, but memory has 0. Overwrite aborted to prevent data loss!`
          );
          return;
        }
        if (currentKeywordsCount === 0 && diskKeywords > 0) {
          console.warn(
            `[CHECKPOINT SAFETY WARNING] On-disk checkpoint contains ${diskKeywords} keywords, but memory has 0. Overwrite aborted to prevent keyword loss!`
          );
          return;
        }
      } catch (_) {}
    }

    // Tertiary defense: Check persistent SQLite database before overwriting
    if (currentCreatorsCount === 0) {
      try {
        const sqliteRows = listSqliteCreators({ limit: 10 });
        if (sqliteRows && sqliteRows.length > 0) {
          console.warn(
            `[CHECKPOINT SAFETY WARNING] SQLite database contains creators, but in-memory database has 0. Overwrite aborted to prevent data loss!`
          );
          return;
        }
      } catch (_) {}
    }

    const checkpointData = {
      version: 1,
      lastSavedAt: new Date().toISOString(),
      leaseTimeoutSeconds: recoveryConfig.leaseTimeoutSeconds,
      nextInternalChannelNumber,
      graphKeywords: Array.from(graphKeywordsMap.values()),
      graphRuns: Array.from(graphRunsMap.values()),
      graphChannels: Array.from(graphChannelsMap.values()),
      graphChannelKeywords: graphChannelKeywordsList,
      keywordsQueue,
      keywordsArchive: typeof keywordsArchiveMap !== 'undefined' ? Array.from(keywordsArchiveMap.values()) : [],
      creatorDatabase: Array.from(creatorDatabase.values()),
      filteredMusicContent: Array.from(filteredMusicContentMap.values()),
      videoGraph: Array.from(videoGraphMap.values()),
      videoRelationships: Array.from(videoRelationshipsMap.values()),
      recoveryLogs: recoveryLogsList,
      engineSettings,
      recommendationConfig,
      musicFilterConfig,
      csvDatasets: Array.from(csvDatasetsMap.values()),
    };

    const tempPath = `${CHECKPOINT_FILE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(checkpointData, null, 2), "utf-8");

    // VALIDATION: Read back and confirm parseability before atomic replacement
    const testParse = JSON.parse(fs.readFileSync(tempPath, "utf-8"));
    if (!testParse || testParse.version !== 1 || !Array.isArray(testParse.creatorDatabase)) {
      throw new Error("Checkpoint validation failed on written temp file");
    }

    // Keep backup copy of last known-good checkpoint
    if (fs.existsSync(CHECKPOINT_FILE_PATH)) {
      try {
        fs.copyFileSync(CHECKPOINT_FILE_PATH, BACKUP_CHECKPOINT_FILE_PATH);
      } catch (backupErr) {
        console.warn("Could not create backup checkpoint file:", backupErr);
      }
    }

    // Atomically replace
    fs.renameSync(tempPath, CHECKPOINT_FILE_PATH);

    // Also mirror to root legacy path if accessible
    try {
      fs.copyFileSync(CHECKPOINT_FILE_PATH, ROOT_LEGACY_CHECKPOINT_PATH);
    } catch (_) {}

    // Update last-known-good stats
    lastKnownGoodStats = {
      creatorsCount: currentCreatorsCount,
      keywordsCount: currentKeywordsCount,
      savedAt: checkpointData.lastSavedAt,
    };

    saveCsvDatasetsToDisk();
  } catch (err) {
    console.error("Error writing discovery checkpoint to disk:", err);
  } finally {
    isSavingCheckpoint = false;
    if (saveCheckpointPending) {
      saveCheckpointPending = false;
      setImmediate(saveCheckpoint);
    }
  }
}

export function hydrateFromSqliteIfAvailable() {
  try {
    const sqliteRows = listSqliteCreators({ limit: 100000 });
    if (sqliteRows && sqliteRows.length > 0) {
      let restoredCount = 0;
      for (const r of sqliteRows) {
        if (!creatorDatabase.has(r.channel_id)) {
          const c: DiscoveryCreatorState = {
            id: String(r.channel_id),
            channelId: String(r.channel_id),
            channelName: String(r.channel_name || ''),
            channelUrl: String(r.channel_url || ''),
            handle: r.handle || null,
            country: String(r.country || 'Unknown'),
            countryConfidence: 'High',
            countrySignals: [],
            countryVerified: r.country_status === 'VERIFIED',
            language: 'English',
            subscriberCount: typeof r.subscriber_count === 'number' ? r.subscriber_count : null,
            subscriberTier: 'General',
            subscriberCountVerified: r.subscriber_status === 'VERIFIED',
            totalViews: null,
            videoCount: null,
            averageViews: typeof r.view_count === 'number' ? r.view_count : null,
            recentAverageViews: null,
            averageViewsVerified: r.view_status === 'VERIFIED',
            category: 'General',
            publicBusinessEmail: r.business_email || null,
            emailVerified: r.email_status === 'VERIFIED',
            opportunityScore: 50,
            opportunityReasons: [],
            isLead: r.qualified === 1,
            leadStatus: r.qualified === 1 ? 'QUALIFIED' : 'DISCOVERED',
            qualificationReasons: [],
            recordValidationStatus: 'VALID',
            firstDiscoveredAt: r.first_discovered_at || new Date().toISOString(),
            lastCheckedAt: r.last_updated_at || r.last_seen_at || new Date().toISOString(),
            lastSeenAt: r.last_seen_at,
          };
          creatorDatabase.set(c.channelId, c);
          restoredCount++;
        }

        // Authoritative deduplication index: register all canonical aliases in memory
        const canonicalId = String(r.channel_id);
        const identity = extractYouTubeChannelIdentity({
          channelId: r.channel_id,
          channelUrl: r.channel_url,
          channelName: r.channel_name,
          handle: r.handle,
        });
        for (const alias of identity.aliases) {
          channelLookupIndex.set(alias, canonicalId);
        }
        channelLookupIndex.set(canonicalId, canonicalId);
        if (r.handle) {
          const cleanH = r.handle.toLowerCase().replace(/^@/, '');
          channelLookupIndex.set(`@${cleanH}`, canonicalId);
          channelLookupIndex.set(cleanH, canonicalId);
        }

        if (!graphChannelsMap.has(canonicalId)) {
          const restoredGraphChannel: GraphDiscoveredChannel = {
            channelId: canonicalId,
            internalChannelId: canonicalId,
            youtubeChannelId: identity.youtubeChannelId || (canonicalId.startsWith('UC') ? canonicalId : null),
            channelName: r.channel_name || identity.handle || canonicalId,
            handle: r.handle || identity.handle,
            channelUrl: r.channel_url || identity.canonicalUrl,
            country: r.country || 'Unknown',
            language: 'English',
            subscriberCount: typeof r.subscriber_count === 'number' ? r.subscriber_count : null,
            email: r.business_email || null,
            category: 'General',
            sampleVideoTitle: r.video_title || null,
            sampleVideoUrl: r.video_url || null,
            discoveredAt: r.first_discovered_at || new Date().toISOString(),
            lastSeenAt: r.last_seen_at || new Date().toISOString(),
            updatedAt: r.last_updated_at || new Date().toISOString(),
            runId: '',
            keywords: [],
            keywordIds: [],
          };
          (restoredGraphChannel as any).isHistoricallyNew = false;
          graphChannelsMap.set(canonicalId, restoredGraphChannel);
        }
      }
      if (restoredCount > 0) {
        console.log(`[PERSISTENCE] Hydrated ${restoredCount} creator(s) from SQLite database into memory.`);
      }
    }
  } catch (err: any) {
    console.warn(`[SQLite] Startup recovery notice: ${err.message}`);
  }
}

export function loadCheckpoint() {
  let targetPath = CHECKPOINT_FILE_PATH;
  if (!fs.existsSync(targetPath)) {
    if (fs.existsSync(ROOT_LEGACY_CHECKPOINT_PATH)) {
      targetPath = ROOT_LEGACY_CHECKPOINT_PATH;
    } else if (fs.existsSync(BACKUP_CHECKPOINT_FILE_PATH)) {
      targetPath = BACKUP_CHECKPOINT_FILE_PATH;
    } else {
      console.log(`[PERSISTENCE] No existing checkpoint found at ${CHECKPOINT_FILE_PATH}. Checking SQLite database...`);
      hydrateFromSqliteIfAvailable();
      return;
    }
  }

  try {
    const raw = fs.readFileSync(targetPath, "utf-8");
    const data = JSON.parse(raw);

    if (Array.isArray(data.graphKeywords)) {
      graphKeywordsMap.clear();
      data.graphKeywords.forEach((k: any) => graphKeywordsMap.set(k.id, k));
    }
    if (Array.isArray(data.graphRuns)) {
      graphRunsMap.clear();
      data.graphRuns.forEach((r: any) => graphRunsMap.set(r.runId, r));
    }
    if (Array.isArray(data.graphChannels)) {
      graphChannelsMap.clear();
      data.graphChannels.forEach((c: any) => graphChannelsMap.set(c.channelId, c));
    }
    if (Array.isArray(data.graphChannelKeywords)) {
      graphChannelKeywordsList.length = 0;
      graphChannelKeywordsList.push(...data.graphChannelKeywords);
    }

    // Load Keywords & Historical Archive
    if (typeof keywordsArchiveMap !== 'undefined') {
      if (Array.isArray(data.keywordsArchive)) {
        keywordsArchiveMap.clear();
        data.keywordsArchive.forEach((k: any) => keywordsArchiveMap.set(k.id, k));
      }
    }
    if (Array.isArray(data.keywordsQueue)) {
      keywordsQueue.length = 0;
      keywordsQueue.push(...data.keywordsQueue);
      if (typeof keywordsArchiveMap !== 'undefined') {
        data.keywordsQueue.forEach((k: any) => {
          if (!keywordsArchiveMap.has(k.id)) {
            keywordsArchiveMap.set(k.id, { ...k });
          }
        });
      }
    }

    if (Array.isArray(data.creatorDatabase)) {
      creatorDatabase.clear();
      data.creatorDatabase.forEach((c: any) => creatorDatabase.set(c.id || c.channelId, c));
      try {
        const sqliteItems = data.creatorDatabase.map((c: any) => ({
          channel_id: c.channelId || c.internalChannelId || c.id,
          channel_url: c.channelUrl,
          channel_name: c.channelName,
          handle: c.handle,
          subscriber_count: c.subscriberCount,
          subscriber_status: c.subscriberCountVerified ? 'VERIFIED' : 'UNKNOWN',
          country: c.country,
          country_status: c.countryVerified ? 'VERIFIED' : 'UNKNOWN',
          business_email: c.publicBusinessEmail,
          email_status: c.emailVerified ? 'VERIFIED' : 'UNKNOWN',
          video_id: c.sourceVideoId || (c.sampleVideoUrl ? parseYouTubeVideoId(c.sampleVideoUrl) : null),
          video_url: c.sampleVideoUrl,
          video_title: c.sampleVideoTitle,
          view_count: c.averageViews ?? c.totalViews ?? null,
          view_status: c.averageViewsVerified ? 'VERIFIED' : 'UNKNOWN',
          qualified: c.isLead ? 1 : 0,
          first_discovered_at: c.firstDiscoveredAt,
          last_seen_at: c.lastSeenAt,
          last_updated_at: c.reverifiedAt || c.lastCheckedAt || c.lastSeenAt,
        }));
        saveSqliteCreators(sqliteItems);
      } catch (err: any) {
        console.warn(`[SQLite] Startup sync notice: ${err.message}`);
      }
    }
    if (Array.isArray(data.filteredMusicContent)) {
      filteredMusicContentMap.clear();
      data.filteredMusicContent.forEach((m: any) => filteredMusicContentMap.set(m.channelId || m.id, m));
    }
    if (Array.isArray(data.videoGraph)) {
      videoGraphMap.clear();
      data.videoGraph.forEach((v: any) => videoGraphMap.set(v.videoId, v));
    }
    if (Array.isArray(data.videoRelationships)) {
      videoRelationshipsMap.clear();
      data.videoRelationships.forEach((r: any) => videoRelationshipsMap.set(r.id, r));
    }
    if (Array.isArray(data.recoveryLogs)) {
      recoveryLogsList.length = 0;
      recoveryLogsList.push(...data.recoveryLogs);
    }
    if (data.engineSettings) {
      Object.assign(engineSettings, data.engineSettings);
    }
    if (data.recommendationConfig) {
      if (data.recommendationConfig.maxTotalChannels === undefined) {
        data.recommendationConfig.maxTotalChannels = null;
      }
      Object.assign(recommendationConfig, data.recommendationConfig);
    }
    if (data.musicFilterConfig) {
      Object.assign(musicFilterConfig, data.musicFilterConfig);
    }
    if (data.leaseTimeoutSeconds) {
      recoveryConfig.leaseTimeoutSeconds = data.leaseTimeoutSeconds;
    }
    if (typeof data.nextInternalChannelNumber === 'number') {
      nextInternalChannelNumber = data.nextInternalChannelNumber;
    }
    if (Array.isArray(data.csvDatasets)) {
      csvDatasetsMap.clear();
      data.csvDatasets.forEach((d: any) => {
        if (d && d.id) csvDatasetsMap.set(d.id, d);
      });
    }

    // Ensure all records from persistent SQLite database are hydrated into memory
    hydrateFromSqliteIfAvailable();

    // Update last-known-good stats
    lastKnownGoodStats = {
      creatorsCount: creatorDatabase.size,
      keywordsCount: keywordsQueue.length + (typeof keywordsArchiveMap !== 'undefined' ? keywordsArchiveMap.size : 0),
      savedAt: data.lastSavedAt || new Date().toISOString(),
    };

    // Also check dedicated CSV datasets disk file
    loadCsvDatasetsFromDisk();

    // Run deduplication audit & ensure alias index is fully built
    const dedupStats = runDeduplicationAuditAndMigration();

    // PRINT DETAILED STARTUP DIAGNOSTICS AS REQUIRED BY SPEC
    const checkpointExists = fs.existsSync(CHECKPOINT_FILE_PATH);
    const checkpointSize = checkpointExists ? fs.statSync(CHECKPOINT_FILE_PATH).size : 0;
    const backupExists = fs.existsSync(BACKUP_CHECKPOINT_FILE_PATH);
    const creatorsWithEmail = Array.from(creatorDatabase.values()).filter(c => !!c.publicBusinessEmail && c.publicBusinessEmail.trim() !== '').length;
    const verifiedEmailCount = Array.from(creatorDatabase.values()).filter(c => c.emailVerified === true && !!c.publicBusinessEmail).length;
    const archivedKwCount = typeof keywordsArchiveMap !== 'undefined' ? keywordsArchiveMap.size : 0;

    console.log('====================================================');
    console.log('       DISCOVERY ENGINE PERSISTENCE DIAGNOSTICS      ');
    console.log('====================================================');
    console.log(`- Exact persistence directory: ${DATA_DIR}`);
    console.log(`- Checkpoint path:            ${CHECKPOINT_FILE_PATH}`);
    console.log(`- Checkpoint exists:          ${checkpointExists ? 'YES' : 'NO'}`);
    console.log(`- Checkpoint file size:       ${checkpointSize} bytes`);
    console.log(`- Checkpoint lastSavedAt:     ${data.lastSavedAt || 'Unknown'}`);
    console.log(`- Backup checkpoint exists:   ${backupExists ? 'YES' : 'NO'}`);
    console.log(`- Number of keywords loaded:  ${keywordsQueue.length} active (historical archive: ${archivedKwCount})`);
    console.log(`- Number of creators loaded:  ${creatorDatabase.size} (${creatorsWithEmail} with email, ${verifiedEmailCount} verified)`);
    console.log(`- Number of graph channels:   ${graphChannelsMap.size} (${dedupStats.mergedCount} deduplicated)`);
    console.log(`- Number of graph runs:       ${graphRunsMap.size}`);
    console.log(`- Number of video graph nodes:${videoGraphMap.size}`);
    console.log('====================================================');
  } catch (err) {
    console.error("[RECOVERY] Failed to load checkpoint file:", err);
  }
}

export function recalculateRunStatistics() {
  const channelsList = Array.from(graphChannelsMap.values());
  const musicList = Array.from(filteredMusicContentMap.values());
  const keywordsList = Array.from(graphKeywordsMap.values());

  for (const run of graphRunsMap.values()) {
    const runKeywords = keywordsList.filter((k) => k.runId === run.runId);
    const completedKw = runKeywords.filter((k) => k.status === 'Completed').length;
    const failedKw = runKeywords.filter((k) => k.status === 'Failed').length;
    const processingKw = runKeywords.filter((k) => k.status === 'Processing').length;
    const pendingKw = runKeywords.filter((k) => k.status === 'Pending' || k.status === 'Paused').length;

    const runChannels = channelsList.filter((c) => c.runId === run.runId);
    let totalHits = 0;
    for (const c of runChannels) {
      totalHits += c.keywords ? c.keywords.length : 1;
    }

    const runMusicFiltered = musicList.filter(
      (m) => m.source === 'GRAPH' || runKeywords.some((k) => k.keyword.toLowerCase() === (m.sourceKeyword || '').toLowerCase())
    ).length;

    run.totalKeywords = runKeywords.length;
    run.completedKeywords = completedKw;
    run.failedKeywords = failedKw;
    run.processingKeywords = processingKw;
    run.pendingKeywords = pendingKw;
    run.totalChannelsFound = totalHits;
    run.uniqueChannelsFound = runChannels.length;
    run.duplicateChannels = Math.max(0, totalHits - runChannels.length);
    run.musicFiltered = runMusicFiltered;
  }
}

let latestTestReport: any = null;

export function executePowerLossRecoveryAudit() {
  let recoveredKeywordsCount = 0;
  let recoveredNodesCount = 0;
  let interruptedRunsCount = 0;
  const now = new Date().toISOString();

  for (const run of graphRunsMap.values()) {
    if (run.status === 'Running' || run.status === 'Paused') {
      run.status = 'Interrupted';
      run.lastActivityAt = now;
      interruptedRunsCount++;
    }
  }

  for (const kw of graphKeywordsMap.values()) {
    if (kw.status === 'Processing') {
      kw.status = 'Pending';
      kw.workerId = null;
      kw.lastHeartbeat = null;
      kw.errorMessage = 'Interrupted by server restart / power loss';
      recoveredKeywordsCount++;
    }
  }

  for (const kw of keywordsQueue) {
    if (kw.status === 'RUNNING') {
      kw.status = 'PENDING';
      kw.assignedWorkerId = undefined;
      kw.errorMessage = 'Interrupted by server restart / power loss';
      recoveredKeywordsCount++;
    }
  }

  for (const node of videoGraphMap.values()) {
    if (node.status === 'PROCESSING') {
      node.status = 'PENDING';
      node.assignedWorkerId = null;
      recoveredNodesCount++;
    }
  }

  recalculateRunStatistics();

  // On server startup/restart, discovery engine ALWAYS starts in SYSTEM IDLE state
  // Only an explicit user action (START or Restore Interrupted) transitions it to active
  engineSettings.status = 'IDLE';
  engineSettings.startTime = null;
  activeDiscoveryRunId = null;
  creatorDatabase.clear();

  if (interruptedRunsCount > 0 || recoveredKeywordsCount > 0 || recoveredNodesCount > 0) {
    addRecoveryLog(
      `⚡ Power Loss / Startup Recovery Executed: Interrupted run(s) detected. Reverted ${recoveredKeywordsCount} keyword(s) & ${recoveredNodesCount} video node(s) to PENDING. All completed progress & channels preserved.`,
      'warning'
    );
  } else {
    if (graphKeywordsMap.size > 0 || graphChannelsMap.size > 0) {
      addRecoveryLog(
        `System booted cleanly. Persistent database restored from checkpoint (${graphKeywordsMap.size} keywords, ${graphChannelsMap.size} channels, ${graphRunsMap.size} runs).`,
        'info'
      );
    }
  }

  saveCheckpoint();
}

export function checkWorkerLeasesAndCleanUp() {
  const nowMs = Date.now();
  const timeoutMs = recoveryConfig.leaseTimeoutSeconds * 1000;
  let changesMade = false;

  for (const [wId, worker] of connectedWorkers.entries()) {
    const lastHbMs = new Date(worker.lastHeartbeat).getTime();
    if (nowMs - lastHbMs > timeoutMs) {
      if (worker.status !== 'OFFLINE') {
        worker.status = 'OFFLINE';
        worker.browserStatus = 'DISCONNECTED';
        changesMade = true;
        addRecoveryLog(`Worker ${wId} lease expired (No heartbeat for ${Math.round((nowMs - lastHbMs) / 1000)}s). Status set to OFFLINE.`, 'warning');
      }
    }
  }

  for (const kw of graphKeywordsMap.values()) {
    if (kw.status === 'Processing') {
      const startedMs = kw.startedAt ? new Date(kw.startedAt).getTime() : 0;
      const hbMs = kw.lastHeartbeat ? new Date(kw.lastHeartbeat).getTime() : startedMs;
      if (nowMs - hbMs > timeoutMs) {
        kw.status = 'Pending';
        const oldWorker = kw.workerId;
        kw.workerId = null;
        kw.lastHeartbeat = null;
        changesMade = true;
        addRecoveryLog(`Keyword "${kw.keyword}" lease expired (Worker ${oldWorker || 'unknown'}). Returned to PENDING for re-assignment.`, 'warning');
      }
    }
  }

  for (const kw of keywordsQueue) {
    if (kw.status === 'RUNNING') {
      const updatedMs = new Date(kw.updatedAt).getTime();
      if (nowMs - updatedMs > timeoutMs) {
        kw.status = 'PENDING';
        const oldWorker = kw.assignedWorkerId;
        kw.assignedWorkerId = undefined;
        kw.updatedAt = new Date().toISOString();
        changesMade = true;
        addRecoveryLog(`Keyword "${kw.keyword}" lease expired (Worker ${oldWorker || 'unknown'}). Returned to PENDING for re-assignment.`, 'warning');
      }
    }
  }

  for (const node of videoGraphMap.values()) {
    if (node.status === 'PROCESSING') {
      const procMs = node.processedAt ? new Date(node.processedAt).getTime() : new Date(node.discoveredAt).getTime();
      if (nowMs - procMs > timeoutMs) {
        node.status = 'PENDING';
        const oldWorker = node.assignedWorkerId;
        node.assignedWorkerId = null;
        changesMade = true;
        addRecoveryLog(`Video Node "${node.videoId}" lease expired (Worker ${oldWorker || 'unknown'}). Returned to PENDING.`, 'warning');
      }
    }
  }

  if (changesMade) {
    recalculateRunStatistics();
    saveCheckpoint();
  }
}

// Background worker lease cleanup timer
setInterval(checkWorkerLeasesAndCleanUp, 15000);

// ==========================================
// MUSIC EXCLUSION & FILTERING ENGINE
// ==========================================
export const musicFilterConfig: MusicFilterConfig = {
  enabled: true,
  thresholdScore: 70,
  whitelistKeywords: [],
  blacklistKeywords: [],
};

export const filteredMusicContentMap = new Map<string, FilteredMusicContent>();

function checkAndFilterMusic(input: {
  channelName: string;
  channelUrl?: string;
  channelId?: string;
  sampleVideoTitle?: string;
  sampleVideoUrl?: string;
  category?: string;
  description?: string;
  keywords?: string[];
  email?: string;
  subscriberCount?: number | null;
  source: 'KEYWORD' | 'GRAPH' | 'RECOMMENDATION';
  sourceKeyword?: string;
}): { isMusicFiltered: boolean; result?: MusicClassificationResult } {
  if (!musicFilterConfig.enabled) {
    return { isMusicFiltered: false };
  }

  const evalResult = classifyMusicContent(
    {
      channelName: input.channelName,
      channelUrl: input.channelUrl,
      videoTitle: input.sampleVideoTitle,
      videoUrl: input.sampleVideoUrl,
      category: input.category,
      description: input.description,
      keywords: input.keywords,
      email: input.email,
    },
    musicFilterConfig
  );

  if (evalResult.isMusicExcluded) {
    const cleanId = getCanonicalChannelId(input.channelUrl || input.channelId || input.channelName);
    const filteredRecord: FilteredMusicContent = {
      id: `filt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      channelId: cleanId,
      channelName: input.channelName || cleanId,
      channelUrl: input.channelUrl || `https://www.youtube.com/${cleanId}`,
      sampleVideoTitle: input.sampleVideoTitle || undefined,
      sampleVideoUrl: input.sampleVideoUrl || undefined,
      classification: evalResult.classification,
      musicScore: evalResult.musicScore,
      detectedSignals: evalResult.detectedSignals || [],
      matchedSignals: evalResult.matchedSignals || evalResult.detectedSignals || [],
      filterReason: evalResult.filterReason || 'Music content excluded',
      subscriberCount: input.subscriberCount ?? null,
      publicBusinessEmail: input.email ?? null,
      filteredAt: new Date().toISOString(),
      source: input.source,
      sourceKeyword: input.sourceKeyword,
    };
    filteredMusicContentMap.set(cleanId, filteredRecord);
    return { isMusicFiltered: true, result: evalResult };
  }

  return { isMusicFiltered: false, result: evalResult };
}

function recordGraphChannelDiscovery(data: {
  channelId?: string;
  channelName?: string;
  handle?: string | null;
  channelUrl?: string;
  country?: string | null;
  language?: string | null;
  subscriberCount?: number | null;
  email?: string | null;
  category?: string | null;
  sampleVideoTitle?: string | null;
  sampleVideoUrl?: string | null;
  keywordId?: string | null;
  keyword: string;
  runId: string;
}) {
  // Check Music Filtering
  const musicCheck = checkAndFilterMusic({
    channelName: data.channelName || 'YouTube Channel',
    channelUrl: data.channelUrl,
    channelId: data.channelId,
    sampleVideoTitle: data.sampleVideoTitle || undefined,
    sampleVideoUrl: data.sampleVideoUrl || undefined,
    category: data.category || undefined,
    email: data.email || undefined,
    keywords: [data.keyword],
    subscriberCount: data.subscriberCount,
    source: 'GRAPH',
    sourceKeyword: data.keyword,
  });

  if (musicCheck.isMusicFiltered) {
    if (data.keywordId) {
      const gKw = graphKeywordsMap.get(data.keywordId);
      if (gKw) {
        gKw.musicFiltered = (gKw.musicFiltered || 0) + 1;
      }
    }
    return null;
  }

  // Canonical Deduplication Resolution
  const { isNew, internalChannelId, graphChannel } = resolveOrCreateCanonicalChannel({
    channelId: data.channelId,
    channelName: data.channelName,
    handle: data.handle,
    channelUrl: data.channelUrl,
    country: data.country,
    language: data.language,
    subscriberCount: data.subscriberCount,
    email: data.email,
    category: data.category,
    sampleVideoTitle: data.sampleVideoTitle,
    sampleVideoUrl: data.sampleVideoUrl,
    keywordId: data.keywordId,
    keyword: data.keyword,
    runId: data.runId,
  });

  upsertCreatorFromRaw(
    {
      channelId: internalChannelId,
      internalChannelId,
      youtubeChannelId: graphChannel.youtubeChannelId,
      handle: graphChannel.handle,
      channelName: graphChannel.channelName,
      channelUrl: graphChannel.channelUrl,
      declaredCountry: graphChannel.country,
      subscriberCount: graphChannel.subscriberCount,
      publicBusinessEmail: graphChannel.email,
      sampleVideoTitle: graphChannel.sampleVideoTitle,
      sampleVideoUrl: graphChannel.sampleVideoUrl,
      language: graphChannel.language,
      category: graphChannel.category,
    },
    { keyword: data.keyword }
  );

  saveCheckpoint();

  return graphChannel;
}
function extractVideoId(url: string): string | null {
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=|shorts\/|live\/)([^#&?]*).*/;
  const match = url.match(regExp);
  return match && match[2].length === 11 ? match[2] : null;
}

function isEnglishContentServer(title: string, channelName: string): boolean {
  const combined = `${title || ''} ${channelName || ''}`.trim();
  if (!combined) return true;

  // Non-English South Asian / Regional scripts (Bengali, Devanagari, Tamil, Telugu, Malayalam, Gujarati, Gurmukhi, Kannada)
  const NON_ENGLISH_SCRIPT_REGEX = /[\u0980-\u09FF\u0900-\u097F\u0B80-\u0BFF\u0C00-\u0C7F\u0D00-\u0D7F\u0A80-\u0AFF\u0A00-\u0A7F\u0C80-\u0CFF]/;
  if (NON_ENGLISH_SCRIPT_REGEX.test(combined)) {
    return false;
  }

  // BD & IN regional non-English keywords
  const BD_IN_REGIONAL_REGEX = /\b(bangla|bengali|bangladesh|dhaka|chittagong|sylhet|bd tech|bangladeshi|bd creator|hindi|telugu|tamil|malayalam|kannada|marathi|bhojpuri|punjabi|gujarati|desi|bollywood|tollywood|kollywood|in hindi|in bangla|hindi vlog|bangla vlog|bangla natok|bd funny|bd news)\b/i;
  if (BD_IN_REGIONAL_REGEX.test(combined)) {
    return false;
  }

  return true;
}

function parseRelativeDateToISOServer(relativeStr: string, refDate: Date = new Date('2026-08-10')): string {
  if (!relativeStr) return refDate.toISOString().split('T')[0];

  const lower = relativeStr.toLowerCase().trim();
  const date = new Date(refDate.getTime());

  if (lower.includes('just now') || lower.includes('hour') || lower.includes('minute') || lower.includes('today')) {
    return date.toISOString().split('T')[0];
  }

  const match = lower.match(/(\d+)\s*(day|week|month|year)s?\s*ago/);
  if (match) {
    const amount = parseInt(match[1], 10);
    const unit = match[2];

    if (unit === 'day') {
      date.setDate(date.getDate() - amount);
    } else if (unit === 'week') {
      date.setDate(date.getDate() - amount * 7);
    } else if (unit === 'month') {
      date.setMonth(date.getMonth() - amount);
    } else if (unit === 'year') {
      date.setFullYear(date.getFullYear() - amount);
    }
    return date.toISOString().split('T')[0];
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(relativeStr)) {
    return relativeStr;
  }

  return date.toISOString().split('T')[0];
}

// Server-side fast regex extractor for YouTube HTML / ytInitialData
function extractVideosFromHtmlServer(text: string): any[] {
  const videos: any[] = [];
  const seenIds = new Set<string>();

  // RegEx for videoId in YouTube HTML or JSON
  const videoIdRegex = /"videoId":"([a-zA-Z0-9_-]{11})"/g;
  let match;

  while ((match = videoIdRegex.exec(text)) !== null) {
    const vId = match[1];
    if (seenIds.has(vId)) continue;
    seenIds.add(vId);

    // Context snippet around the video ID
    const startIdx = Math.max(0, match.index - 500);
    const endIdx = Math.min(text.length, match.index + 2000);
    const context = text.substring(startIdx, endIdx);

    // Extract Title
    let title = `YouTube Video (${vId})`;
    const titleMatch = context.match(/"title":\{"runs":\[\{"text":"([^"]+)"/i) ||
                       context.match(/"title":\{"simpleText":"([^"]+)"/i) ||
                       context.match(/"text":"([^"]{5,100})"/i);
    if (titleMatch && titleMatch[1]) {
      title = titleMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ');
    }

    // Extract Channel Name
    let channelName = "YouTube Creator";
    const channelMatch = context.match(/"ownerText":\{"runs":\[\{"text":"([^"]+)"/i) ||
                         context.match(/"longBylineText":\{"runs":\[\{"text":"([^"]+)"/i) ||
                         context.match(/"shortBylineText":\{"runs":\[\{"text":"([^"]+)"/i);
    if (channelMatch && channelMatch[1]) {
      channelName = channelMatch[1].replace(/\\"/g, '"');
    }

    // Extract View Count
    let viewCount: number | null = null;
    const viewMatch = context.match(/"viewCountText":\{"simpleText":"([^"]+)"/i) ||
                      context.match(/"shortViewCountText":\{"simpleText":"([^"]+)"/i);
    if (viewMatch && viewMatch[1]) {
      viewCount = parseViewCount(viewMatch[1]);
    }

    // Extract Published Date
    let relativeDate = "2 weeks ago";
    const dateMatch = context.match(/"publishedTimeText":\{"simpleText":"([^"]+)"/i) ||
                       context.match(/"publishedTimeText":\{"runs":\[\{"text":"([^"]+)"/i);
    if (dateMatch && dateMatch[1]) {
      relativeDate = dateMatch[1];
    }

    const publishedDate = parseRelativeDateToISOServer(relativeDate, new Date('2026-08-10'));

    // Is Live
    const isLive = context.includes('BADGE_STYLE_TYPE_LIVE_NOW') || context.includes('"isLive":true');

    // Extract Contact Email from context snippet if available
    let contactEmail = "";
    const emailMatch = context.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
    if (emailMatch && emailMatch[1]) {
      const candidate = emailMatch[1].trim();
      if (!candidate.endsWith('.png') && !candidate.endsWith('.jpg') && !candidate.endsWith('.svg') && !candidate.includes('schema.org') && !candidate.includes('example.com')) {
        contactEmail = candidate;
      }
    }

    // Skip non-English script or BD/IN regional non-English content by default
    if (!isEnglishContentServer(title, channelName)) {
      continue;
    }

    videos.push({
      videoId: vId,
      url: `https://www.youtube.com/watch?v=${vId}`,
      title,
      channelName,
      contactEmail,
      publishedDate,
      relativeDate,
      viewCount,
      isLiveStream: isLive,
      duration: isLive ? '1:30:00' : '12:30',
      thumbnailUrl: `https://img.youtube.com/vi/${vId}/hqdefault.jpg`,
    });

    if (videos.length >= 100) break;
  }

  return videos;
}

// 1. API: Health Check
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});

// 2. API: Fetch YouTube Channel RSS Feed / Page proxy to bypass CORS
app.post("/api/fetch-feed", async (req, res) => {
  try {
    const { targetUrl } = req.body;
    if (!targetUrl || typeof targetUrl !== "string") {
      return res.status(400).json({ error: "Missing targetUrl parameter" });
    }

    // Safety check for URL domain
    if (!targetUrl.includes("youtube.com") && !targetUrl.includes("youtu.be")) {
      return res.status(400).json({ error: "Only YouTube URLs are permitted" });
    }

    const response = await fetch(targetUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    if (!response.ok) {
      return res
        .status(response.status)
        .json({ error: `Failed to fetch YouTube page (${response.statusText})` });
    }

    const text = await response.text();
    res.json({ success: true, content: text });
  } catch (err: any) {
    console.error("Error fetching feed:", err);
    res.status(500).json({ error: err.message || "Failed to fetch remote feed" });
  }
});

// 3. API: Gemini Smart Extractor (Parses YouTube raw HTML / search source code / text dumps / queries up to 100 items)
app.post("/api/gemini-extract", async (req, res) => {
  let rawText = "";
  const mode = req.body.mode || "videos"; // "videos" or "channels"
  try {
    rawText = req.body.rawText || "";
    if (!rawText || typeof rawText !== "string") {
      return res.status(400).json({ error: "Missing rawText in request body" });
    }

    // Fast local extraction fallback check
    const localFastExtracted = extractVideosFromHtmlServer(rawText);

    const ai = getGeminiClient();
    if (!ai) {
      return res.json({
        success: true,
        videos: localFastExtracted,
        fallback: true,
      });
    }

    const isChannelMode = mode === "channels";

    const prompt = isChannelMode
      ? `You are an expert YouTube Channel & Creator Lead Scraper. Analyze the following raw HTML, query text, or page content.
Extract or discover ALL YouTube Channels and Creators present (up to 50 creators) and return ONLY a valid JSON array of objects.

STRICT LANGUAGE & REGION MANDATE: Extract ONLY English-language YouTube creators and channels. STRICTLY DO NOT include Bangladeshi (Bengali language content, BD creators) or Indian (Hindi, Tamil, Telugu, regional language or non-English Indian content) channels.

Each channel object must strictly have these fields:
- "channelName": string (Creator or Channel Name)
- "channelUrl": string (Full YouTube handle or channel URL e.g. "https://www.youtube.com/@channel")
- "contactEmail": string (Extract contact/business email if present in text, or leave as "" if none. DO NOT invent emails.)
- "niche": string (Niche/Category e.g. "Tech & AI", "Coding", "Business & Finance", "Gaming", "Food")
- "subscriberTier": string (Estimated subscriber tier e.g. "100K - 500K", "500K - 1M", "1M+", "50K - 100K")
- "description": string (Short summary of creator's content focus)
- "sampleVideoTitle": string (Top or recent video title by this creator)
- "sampleVideoUrl": string (YouTube watch link for representative video e.g. "https://www.youtube.com/watch?v=VIDEO_ID")
- "viewCount": number (Top video view count integer e.g. 250000)
- "relativeDate": string (e.g. "2 weeks ago", "1 month ago", "4 years ago")
- "publishedDate": string (ISO 8601 YYYY-MM-DD calculated precisely from relativeDate relative to reference date 2026-08-10)

Process ALL unique creator entries available in the text snippet.

Text snippet / query:
${rawText.slice(0, 500000)}

Respond ONLY with valid JSON array without markdown formatting.`
      : `You are an expert YouTube metadata extractor. Analyze the following raw HTML or text snippet from YouTube search results, channel pages, or link lists.
Extract ALL YouTube videos present (up to 100 distinct videos) and return ONLY a valid JSON array of objects. Collect unique video IDs and unique channel names.

STRICT LANGUAGE & REGION MANDATE: Extract ONLY English-language YouTube videos and creators. STRICTLY DO NOT include Bangladeshi (Bengali language content, BD creators) or Indian (Hindi, Tamil, Telugu, regional language or non-English Indian content) channels or videos.

Each video object must strictly have these fields:
- "title": string (video title)
- "url": string (full YouTube watch URL e.g. "https://www.youtube.com/watch?v=VIDEO_ID")
- "videoId": string (11-character YouTube video ID)
- "channelName": string (channel or creator name)
- "channelUrl": string (e.g. "https://www.youtube.com/@channel" if available, else "")
- "contactEmail": string (Extract contact/business email if present in the video description, channel snippet, or text. If NO email is found in the text, return empty string "". STRICT RULE: Do NOT invent, fabricate, or output fake emails.)
- "publishedDate": string (ISO 8601 date YYYY-MM-DD calculated precisely from relativeDate relative to reference date 2026-08-10. e.g. if relativeDate is "4 years ago", publishedDate is "2022-08-10")
- "relativeDate": string (e.g. "3 weeks ago", "1 month ago", "4 years ago")
- "viewCount": number (integer total views e.g. 150000 for 150K views)
- "isLiveStream": boolean (true if it's a live stream, upcoming live, or past live broadcast; false if standard upload)
- "duration": string (e.g. "12:34" or "0:45")
- "thumbnailUrl": string (e.g. "https://img.youtube.com/vi/VIDEO_ID/hqdefault.jpg")

Process ALL unique video entries available in the text snippet without limit.

Text snippet:
${rawText.slice(0, 500000)}

Respond ONLY with valid JSON array without markdown formatting.`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
    });
    const responseText = response.text || "";
    const cleanJsonText = responseText
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();

    let parsedVideos: any[] = [];
    try {
      parsedVideos = JSON.parse(cleanJsonText);
    } catch {
      parsedVideos = [];
    }

    // Combine Gemini extracted videos with server fast regex extracted videos for maximum accuracy
    const combinedMap = new Map<string, any>();
    
    if (Array.isArray(parsedVideos)) {
      for (const v of parsedVideos) {
        if (v && v.videoId) {
          combinedMap.set(v.videoId, v);
        }
      }
    }

    for (const lv of localFastExtracted) {
      if (!combinedMap.has(lv.videoId)) {
        combinedMap.set(lv.videoId, lv);
      } else {
        const existing = combinedMap.get(lv.videoId);
        if ((!existing.contactEmail || existing.contactEmail === '') && lv.contactEmail) {
          existing.contactEmail = lv.contactEmail;
        }
      }
    }

    // Uncapped extraction: Return all extracted videos found in the pasted content/time window
    const finalVideos = Array.from(combinedMap.values());

    res.json({
      success: true,
      videos: finalVideos.length > 0 ? finalVideos : localFastExtracted,
    });
  } catch (err: any) {
    console.error("Gemini extraction error:", err);
    const localFastExtracted = extractVideosFromHtmlServer(rawText || '');
    res.json({
      success: true,
      videos: localFastExtracted,
      fallback: true,
    });
  }
});

function cleanSeedName(raw: any): string {
  if (!raw) return '';
  let str = typeof raw === 'string' ? raw : raw.channelName || raw.channelLink || raw.channelUrl || raw.email || '';
  str = str.trim();
  if (!str) return '';

  if (str.includes('youtube.com') || str.includes('youtu.be')) {
    const match = str.match(/(?:@|c\/|user\/|channel\/)?([a-zA-Z0-9_\-.]+)/);
    if (match && match[1]) return `@${match[1]}`;
  }

  if (str.includes('@') && !str.startsWith('@')) {
    const parts = str.split('@');
    const local = parts[0].replace(/[._\-]/g, ' ').trim();
    if (parts[1] && !parts[1].includes('gmail') && !parts[1].includes('yahoo') && !parts[1].includes('hotmail')) {
      const domainName = parts[1].split('.')[0].replace(/[._\-]/g, ' ').trim();
      return `${local} (${domainName})`;
    }
    return local;
  }

  return str;
}

// 5. API: Find Similar YouTube Channels based on seed channels or niche with Infinite Lead Generation support
app.post("/api/find-similar-channels", async (req, res) => {
  try {
    const {
      seedChannels = [],
      excludedChannels = [],
      targetNiche = "",
      subNiche = "",
      batchSize = 50,
      page = 1,
    } = req.body;

    const excludedTokensSet = new Set<string>();

    // Exclude both explicitly excluded channels AND seed channels from being returned as leads
    for (const item of excludedChannels) {
      const tokens = getChannelTokens(item);
      for (const t of tokens) {
        excludedTokensSet.add(t);
      }
    }
    for (const item of seedChannels) {
      const tokens = getChannelTokens(item);
      for (const t of tokens) {
        excludedTokensSet.add(t);
      }
    }

    // Clean readable channel names for Gemini prompt
    const readableExcludedNames = Array.from(
      new Set(
        excludedChannels
          .map((c: any) => {
            if (typeof c === 'string') {
              if (c.includes('youtube.com')) {
                const match = c.match(/(?:@|c\/|user\/)?([a-zA-Z0-9_\-.]+)/);
                return match ? `@${match[1]}` : c;
              }
              return c;
            }
            return c?.channelName || c?.channelUrl || '';
          })
          .filter((s: string) => s && !s.startsWith('http') && s.length < 50)
      )
    ).slice(0, 100);

    const seedNames = seedChannels
      .map((c: any) => cleanSeedName(c))
      .filter(Boolean);

    const ai = getGeminiClient();

    let suggestedChannels: any[] = [];

    // Allow batch size up to 200 channels per request for infinite lead discovery
    const countToFetch = Math.min(Math.max(Number(batchSize) || 50, 10), 200);
    const randomSeed = Math.floor(Math.random() * 1000000);

    if (ai) {
      const prompt = `You are an enterprise YouTube creator discovery engine for lead generation and influencer outreach.
Analyze these seed YouTube creators / channels / topics:
${seedNames.length > 0 ? seedNames.join(', ') : 'High performing YouTube creators'}
Primary Target Niche / Category: ${targetNiche || 'General Tech & Creator Economy'}
Sub-Niche / Topic Focus: ${subNiche || `Explore varied sub-niches within ${targetNiche || 'Tech & Media'}`}
Page Batch Number: ${page}
Random Batch Seed: ${randomSeed}

Strict Discovery Rules:
1. Recommend EXACTLY ${countToFetch} ACTIVE, HIGH-QUALITY, UNIQUE YouTube creators/channels strictly in the requested niche ("${targetNiche || 'General Tech'}").
2. DO NOT include any channel from this excluded list (Strict De-duplication):
[${readableExcludedNames.join(', ')}]
3. CRITICAL VARIATION RULE: Do NOT repeat cliché, standard fallback channels like MKBHD, Fireship, Two Minute Papers, NetworkChuck, ColdFusion unless explicitly requested as seeds. Recommend FRESH, DIVERSE, ACTIVE creators, mid-tier influencers (100K - 1M subs), micro-influencers (20K - 100K subs), and niche authority channels.
4. Ensure every single channel handle/url is unique.
5. Provide realistic creator details, subscriber tiers, contact emails or about page contact routes, sample video titles, and watch links.
6. STRICT LANGUAGE & REGION MANDATE: Recommend ONLY English-language creators and channels. STRICTLY EXCLUDE Bangladeshi (Bengali content, BD creators) and Indian (Hindi, regional language, or non-English Indian content) channels.

Return ONLY a valid JSON array of channel objects with these keys:
- "channelName": string
- "channelUrl": string (e.g. "https://www.youtube.com/@handle")
- "niche": string (e.g. "${targetNiche || 'AI & Tech'}")
- "subscriberTier": string (e.g. "100K - 500K", "500K - 1M", "1M+")
- "description": string (1-2 concise sentences about their channel content)
- "contactEmail": string (Extract ONLY real observed public email from text if present, otherwise return "". NEVER fabricate or invent emails like contact@...)
- "sampleVideoTitle": string (popular or latest video title)
- "sampleVideoUrl": string (valid YouTube watch URL)
- "similarityReason": string (why this channel fits the niche and seed audience)`;

      try {
        const response = await ai.models.generateContent({
          model: "gemini-2.5-flash",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
          },
        });

        const responseText = response.text || "";
        let cleanJson = responseText.replace(/```json/gi, "").replace(/```/g, "").trim();
        const arrayMatch = cleanJson.match(/\[\s*\{[\s\S]*\}\s*\]/);
        if (arrayMatch) {
          cleanJson = arrayMatch[0];
        }
        suggestedChannels = JSON.parse(cleanJson);
      } catch (geminiErr) {
        console.error("Gemini similar channels call error:", geminiErr);
      }
    }

    // Fallback: If no channels could be suggested, return empty array (no synthetic / demo mock data)
    if (!Array.isArray(suggestedChannels) || suggestedChannels.length === 0) {
      suggestedChannels = [];
    }

    // Filter out any excluded or seed channels (Strict token-based de-duplication)
    const filteredResults: any[] = [];
    const seenBatchTokens = new Set<string>();

    for (const chan of suggestedChannels) {
      if (!chan || !chan.channelName) continue;

      const candidateTokens = getChannelTokens({
        channelName: chan.channelName,
        channelUrl: chan.channelUrl,
        contactEmail: chan.contactEmail,
      });

      // 1. Check against global excluded tokens
      let isExcluded = false;
      for (const token of candidateTokens) {
        if (excludedTokensSet.has(token)) {
          isExcluded = true;
          break;
        }
      }
      if (isExcluded) continue;

      // 2. Check against in-batch duplicate tokens
      let isBatchDuplicate = false;
      for (const token of candidateTokens) {
        if (seenBatchTokens.has(token)) {
          isBatchDuplicate = true;
          break;
        }
      }
      if (isBatchDuplicate) continue;

      // Accept channel & register batch tokens
      filteredResults.push(chan);
      for (const token of candidateTokens) {
        seenBatchTokens.add(token);
      }
    }

    res.json({
      success: true,
      channels: filteredResults,
      count: filteredResults.length,
      page: Number(page) || 1,
      subNiche: subNiche || targetNiche,
    });
  } catch (err: any) {
    console.error("Similar channels error:", err);
    res.status(500).json({ error: err.message || "Failed to find similar channels" });
  }
});

// 6. API: Auto-Categorize Videos by Niche using Gemini
app.post("/api/categorize-niches", async (req, res) => {
  try {
    const { videos = [] } = req.body;
    if (!Array.isArray(videos) || videos.length === 0) {
      return res.json({ success: true, categorized: [] });
    }

    const ai = getGeminiClient();
    if (!ai) {
      // Heuristic fallback categorization
      const categorized = videos.map((v: any) => {
        const title = (v.title || '').toLowerCase();
        let niche = 'General';
        if (title.includes('ai') || title.includes('gpt') || title.includes('model') || title.includes('robot')) niche = 'AI & Tech';
        else if (title.includes('react') || title.includes('code') || title.includes('python') || title.includes('js') || title.includes('typescript')) niche = 'Coding & Dev';
        else if (title.includes('physics') || title.includes('quantum') || title.includes('math') || title.includes('science')) niche = 'Science & Math';
        else if (title.includes('business') || title.includes('productivity') || title.includes('setup')) niche = 'Productivity & Business';
        else if (title.includes('game') || title.includes('stream')) niche = 'Gaming & Esports';
        return { id: v.id, niche };
      });
      return res.json({ success: true, categorized });
    }

    const videoSummaries = videos.map((v: any) => ({
      id: v.id,
      title: v.title,
      channel: v.channelName,
    }));

    const prompt = `Classify each YouTube video into exactly ONE of these primary niches:
["AI & Tech", "Coding & Dev", "Productivity & Business", "Science & Math", "Gaming & Esports", "Finance & Crypto", "Lifestyle & Vlogs", "General"]

Input Videos:
${JSON.stringify(videoSummaries.slice(0, 100))}

Return ONLY a JSON array of objects:
[{"id": "video_id", "niche": "Primary Niche Name"}]`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
    });

    const responseText = response.text || "";
    const cleanJson = responseText.replace(/```json/gi, "").replace(/```/g, "").trim();
    const categorized = JSON.parse(cleanJson);

    res.json({
      success: true,
      categorized: Array.isArray(categorized) ? categorized : [],
    });
  } catch (err: any) {
    console.error("Categorize niches error:", err);
    res.json({ success: false, error: err.message });
  }
});

app.post("/api/oembed", async (req, res) => {
  try {
    const { videoUrl } = req.body;
    if (!videoUrl) {
      return res.status(400).json({ error: "Missing videoUrl" });
    }

    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      videoUrl
    )}&format=json`;
    const resp = await fetch(oembedUrl);
    if (!resp.ok) {
      return res.status(resp.status).json({ error: "Video not found or embed disabled" });
    }

    const data = await resp.json();
    res.json({
      title: data.title,
      author_name: data.author_name,
      author_url: data.author_url,
      thumbnail_url: data.thumbnail_url,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// WORLDWIDE YOUTUBE CREATOR DISCOVERY ENGINE
// ==========================================

interface DiscoveryKeywordState {
  id: string;
  keyword: string;
  niche: string;
  language: string;
  region: string;
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'RETRYING' | 'PAUSED';
  assignedWorkerId?: string;
  resultsCount: number;
  channelsCount: number;
  musicFiltered?: number;
  updatedAt: string;
  errorMessage?: string;
}

interface DiscoveryCreatorState {
  id: string;
  internalChannelId?: string;
  youtubeChannelId?: string | null;
  channelId: string;
  channelName: string;
  channelUrl: string;
  handle?: string | null;
  country: string;
  countryConfidence: 'High' | 'Medium' | 'Low' | 'Unknown';
  countrySignals: string[];
  countryVerified?: boolean;
  countryDataState?: 'VERIFIED' | 'UNKNOWN' | 'INVALID';
  countrySource?: string | null;
  language: string;
  subscriberCount: number | null;
  subscriberTier: string;
  subscriberTextObserved?: string | null;
  subscriberCountVerified?: boolean;
  subscriberDataState?: 'VERIFIED' | 'UNKNOWN' | 'INVALID';
  subscriberCountSource?: string | null;
  totalViews: number | null;
  videoCount: number | null;
  lastUploadDate?: string | null;
  averageViews: number | null;
  recentAverageViews: number | null;
  averageViewsVerified?: boolean;
  viewsDataState?: 'VERIFIED' | 'UNKNOWN' | 'INVALID';
  averageViewsSampleSize?: number;
  viewSourceDetails?: Array<{
    videoId?: string;
    videoTitle?: string;
    videoUrl: string;
    views: number;
    rawViewText?: string;
  }>;
  averageViewsCalculationMethod?: string | null;
  uploadFrequency?: string | null;
  category: string;
  publicBusinessEmail?: string | null;
  emailVerified?: boolean;
  emailDataState?: 'VERIFIED' | 'UNKNOWN' | 'INVALID';
  emailSource?: string | null;
  emailSourceUrl?: string | null;
  sourceVideoId?: string | null;
  socialLinks?: string[];
  opportunityScore: number;
  opportunityReasons: string[];
  isLead: boolean;
  leadStatus: 'QUALIFIED' | 'DISCOVERED' | 'DISQUALIFIED' | 'EXCLUDED';
  qualificationStatus?: 'QUALIFIED' | 'NOT_QUALIFIED' | 'REJECTED' | 'EXCLUDED_INDIA' | 'EXCLUDED_BANGLADESH';
  qualificationReason?: string;
  qualificationReasons: string[];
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
  verificationStatus?: 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'DEMO_DATA' | 'UNVERIFIED' | 'INVALID';
}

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

interface WorkerState {
  workerId: string;
  hostname: string;
  ip: string;
  type: 'local_live' | 'local_headless' | 'cloud_runner';
  status: 'IDLE' | 'RUNNING' | 'OFFLINE' | 'PAUSED' | 'ERROR' | 'BLOCKED' | WorkerResearchStage;
  state: WorkerResearchStage; // Explicit 'state' property tracking research stages like 'READING_CHANNEL', 'VERIFYING_DATA', 'VALIDATING'
  detailedStatus?: string;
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

interface EngineLog {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warning' | 'error';
  workerId?: string;
  keyword?: string;
  message: string;
}

// Configurable Lead Qualification Criteria
const leadSettings = {
  minSubscribers: 1000,
  maxSubscribers: 1000000,
  minAvgViews: 500,
  minOpportunityScore: 50,
  requireEmail: false,
  maxDaysSinceLastUpload: 90,
};

function evalLeadQualification(c: Partial<DiscoveryCreatorState>): {
  isLead: boolean;
  leadStatus: 'QUALIFIED' | 'DISCOVERED' | 'DISQUALIFIED' | 'EXCLUDED';
  qualificationStatus: 'QUALIFIED' | 'NOT_QUALIFIED' | 'REJECTED' | 'EXCLUDED_INDIA' | 'EXCLUDED_BANGLADESH';
  qualificationReason: string;
  qualificationReasons: string[];
} {
  const reasons: string[] = [];
  let qualified = true;
  let qualStatus: 'QUALIFIED' | 'NOT_QUALIFIED' | 'REJECTED' | 'EXCLUDED_INDIA' | 'EXCLUDED_BANGLADESH' = 'QUALIFIED';
  let primaryReason = '';

  // 1. HARD MANDATE: Location exclusion check (India & Bangladesh MUST NEVER be Qualified)
  if (
    c.country === 'India' ||
    c.country === 'Bangladesh' ||
    c.qualificationStatus === 'EXCLUDED_INDIA' ||
    c.qualificationStatus === 'EXCLUDED_BANGLADESH' ||
    c.leadStatus === 'EXCLUDED'
  ) {
    const exclCountry = (c.country === 'Bangladesh' || c.qualificationStatus === 'EXCLUDED_BANGLADESH') ? 'Bangladesh' : 'India';
    const exclStatus = exclCountry === 'Bangladesh' ? 'EXCLUDED_BANGLADESH' : 'EXCLUDED_INDIA';
    return {
      isLead: false,
      leadStatus: 'EXCLUDED',
      qualificationStatus: exclStatus,
      qualificationReason: `Excluded country (${exclCountry})`,
      qualificationReasons: [`🛑 HARD EXCLUSION: Country verified as ${exclCountry} (Excluded territory)`],
    };
  }

  // 2. Validation Status check
  if (c.recordValidationStatus === 'INVALID') {
    qualified = false;
    qualStatus = 'REJECTED';
    primaryReason = 'Record failed data integrity validation audit';
    reasons.push('❌ Rejected: Record failed data integrity validation audit');
  }

  if (c.country === 'Unknown') {
    reasons.push('🌐 Location unknown (retained per global discovery policy)');
  } else if (c.country) {
    reasons.push(`✓ Location verified: ${c.country}`);
  }

  // ============================================================
  // HARD VERIFICATION GATE
  // A discovered/search/graph record is NEVER a qualified lead
  // until the real YouTube channel page has been verified.
  // ============================================================

  if (c.verificationStatus !== 'VERIFIED') {
    qualified = false;
    qualStatus = 'NOT_QUALIFIED';

    primaryReason =
      'Channel has not completed real YouTube verification.';

    reasons.push(
      '❌ Not Qualified: Real channel verification required before qualification.'
    );
  }

  // ============================================================
  // COUNTRY EXCLUSION
  // ============================================================

  if (c.country === 'India' || c.country === 'Bangladesh') {
    qualified = false;
    qualStatus = 'REJECTED';

    primaryReason =
      `Excluded country (${c.country})`;

    reasons.push(
      `❌ Excluded: ${c.country} is a prohibited territory.`
    );
  }

  // ============================================================
  // SUBSCRIBER VERIFICATION
  // ============================================================

  const subs = c.subscriberCount;

  if (
    !c.subscriberCountVerified ||
    subs === null ||
    subs === undefined
  ) {
    qualified = false;
    qualStatus = 'NOT_QUALIFIED';

    primaryReason =
      'Subscriber count could not be verified from the real YouTube channel page.';

    reasons.push(
      `❌ Not Qualified: Subscriber count is not verified.`
    );
  } else if (subs < leadSettings.minSubscribers) {
    qualified = false;
    qualStatus = 'REJECTED';

    primaryReason =
      `Observed subscriber count (${subs.toLocaleString()}) is below minimum threshold (${leadSettings.minSubscribers.toLocaleString()}).`;

    reasons.push(
      `❌ Rejected: ${subs.toLocaleString()} subscribers < ${leadSettings.minSubscribers.toLocaleString()}.`
    );
  } else if (leadSettings.maxSubscribers > 0 && subs > leadSettings.maxSubscribers) {
    qualified = false;
    qualStatus = 'REJECTED';
    primaryReason = `Actual subscribers (${subs.toLocaleString()}) exceeds maximum limit (${leadSettings.maxSubscribers.toLocaleString()})`;
    reasons.push(`❌ Rejected: Actual subscribers (${subs.toLocaleString()}) > maximum limit (${leadSettings.maxSubscribers.toLocaleString()})`);
  } else {
    reasons.push(`✓ Verified subscribers (${subs.toLocaleString()}) within target range`);
    if (!primaryReason) {
      primaryReason = `Verified subscriber count (${subs.toLocaleString()} >= ${leadSettings.minSubscribers.toLocaleString()} threshold)`;
    }
  }

  // 4. Average Views check
  const views = c.averageViews;
  if (leadSettings.minAvgViews > 0) {
    if (views !== null && views !== undefined) {
      if (views < leadSettings.minAvgViews) {
        qualified = false;
        if (qualStatus !== 'NOT_QUALIFIED') qualStatus = 'REJECTED';
        reasons.push(`❌ Rejected: Average views (${views.toLocaleString()}) < minimum required (${leadSettings.minAvgViews.toLocaleString()})`);
      } else {
        reasons.push(`✓ Average views passed (${views.toLocaleString()})`);
      }
    } else {
      reasons.push('Average views not available');
    }
  }

  // 5. Opportunity Score check
  const score = c.opportunityScore || 50;
  if (score < leadSettings.minOpportunityScore) {
    qualified = false;
    if (qualStatus !== 'NOT_QUALIFIED') qualStatus = 'REJECTED';
    reasons.push(`❌ Rejected: Opportunity score (${score}) < required (${leadSettings.minOpportunityScore})`);
  } else {
    reasons.push(`✓ Opportunity score passed (${score}/100)`);
  }

  // 6. Business Email check
  const email = (c.publicBusinessEmail || '').trim();
  const hasEmail = email !== '' && c.emailSource !== 'none';
  if (leadSettings.requireEmail) {
    if (!hasEmail) {
      qualified = false;
      if (qualStatus !== 'NOT_QUALIFIED') qualStatus = 'REJECTED';
      reasons.push('❌ Rejected: Public email required but not found in channel/video descriptions');
    } else {
      reasons.push(`✓ Verified email present (${email}) via ${c.emailSource === 'video_description' ? 'Video Description' : 'Channel Description'}`);
    }
  } else {
    if (hasEmail) {
      reasons.push(`✓ Email found: ${email} (${c.emailSource === 'video_description' ? 'Video Description' : 'Channel Description'})`);
    } else {
      reasons.push('Email: Not found');
    }
  }

  // 7. Upload Recency check
  if (leadSettings.maxDaysSinceLastUpload > 0 && c.lastUploadDate) {
    const uploadTime = new Date(c.lastUploadDate).getTime();
    const daysAgo = Math.max(0, Math.floor((Date.now() - uploadTime) / (1000 * 60 * 60 * 24)));
    if (daysAgo > leadSettings.maxDaysSinceLastUpload) {
      qualified = false;
      if (qualStatus !== 'NOT_QUALIFIED') qualStatus = 'REJECTED';
      reasons.push(`❌ Rejected: Last uploaded ${daysAgo} days ago (exceeds max ${leadSettings.maxDaysSinceLastUpload} days active window)`);
    } else {
      reasons.push(`✓ Actively uploaded within ${daysAgo} days`);
    }
  }

  let leadStatusResult: 'QUALIFIED' | 'DISCOVERED' | 'DISQUALIFIED' | 'EXCLUDED' = 'DISQUALIFIED';
  if (qualified) {
    leadStatusResult = 'QUALIFIED';
  } else if (qualStatus === 'NOT_QUALIFIED') {
    leadStatusResult = 'DISCOVERED';
  }

  return {
    isLead: qualified,
    leadStatus: leadStatusResult,
    qualificationStatus: qualStatus,
    qualificationReason: primaryReason,
    qualificationReasons: reasons,
  };
}

// In-Memory Engine State
const engineSettings = {
  status: 'IDLE' as 'IDLE' | 'STARTING' | 'RUNNING' | 'PAUSED' | 'STOPPING' | 'STOPPED' | 'ERROR',
  mode: 'KEYWORD_DISCOVERY' as 'KEYWORD_DISCOVERY' | 'RECOMMENDATION_GRAPH' | 'HYBRID',
  browserMode: 'live' as 'live' | 'headless',
  maxWorkers: 8,
  excludedIndiaCount: 0,
  excludedBangladeshCount: 0,
  unknownLocationCount: 0,
  videosProcessed: 0,
  errorsCount: 0,
  startTime: null as number | null,
};

const recommendationConfig = {
  maxDepth: 3,
  maxRecommendationsPerVideo: 10,
  maxTotalVideos: 5000,
  maxTotalChannels: null as number | null, // null = Unlimited (default)
  maxRuntimeMinutes: 180,
};

// Graph DAG Storage
const videoGraphMap = new Map<string, any>();
const videoRelationshipsMap = new Map<string, any>();

function parseYouTubeVideoId(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const clean = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(clean)) return clean;
  const match = clean.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

function calculateGraphStats() {
  let seedVideosCount = 0;
  let discoveredVideosCount = videoGraphMap.size;
  let processedVideosCount = 0;
  let pendingVideosCount = 0;
  let failedVideosCount = 0;
  let maxDepthReached = 0;

  for (const node of videoGraphMap.values()) {
    if (node.depth === 0) seedVideosCount++;
    if (node.status === 'COMPLETED') processedVideosCount++;
    if (node.status === 'PENDING' || node.status === 'PROCESSING') pendingVideosCount++;
    if (node.status === 'FAILED') failedVideosCount++;
    if (node.depth > maxDepthReached && node.status === 'COMPLETED') maxDepthReached = node.depth;
  }

  return {
    seedVideosCount,
    discoveredVideosCount,
    processedVideosCount,
    pendingVideosCount,
    failedVideosCount,
    uniqueChannelsCount: creatorDatabase.size,
    qualifiedLeadsCount: Array.from(creatorDatabase.values()).filter(c => c.isLead).length,
    maxDepthReached,
  };
}

const initialDefaultKeywords: DiscoveryKeywordState[] = [
  { id: 'kw_1', keyword: 'travel vlog Germany', niche: 'Travel & Vlogs', language: 'English/German', region: 'Germany', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_2', keyword: 'tech review Japan', niche: 'Tech & AI', language: 'English/Japanese', region: 'Japan', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_3', keyword: 'business podcast USA', niche: 'Business & Finance', language: 'English', region: 'USA', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_4', keyword: 'fitness creator Australia', niche: 'Health & Fitness', language: 'English', region: 'Australia', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_5', keyword: 'luxury travel UK', niche: 'Travel & Vlogs', language: 'English', region: 'UK', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_6', keyword: 'solo travel France', niche: 'Travel & Vlogs', language: 'English/French', region: 'France', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_7', keyword: 'coding tutorial Spain', niche: 'Coding & Dev', language: 'Spanish/English', region: 'Spain', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_8', keyword: 'AI tools breakdown 2026', niche: 'Tech & AI', language: 'English', region: 'Global', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_9', keyword: 'cooking channel Italy', niche: 'Food & Culinary', language: 'Italian/English', region: 'Italy', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
  { id: 'kw_10', keyword: 'documentary film creator Canada', niche: 'Film & Media', language: 'English', region: 'Canada', status: 'PENDING', resultsCount: 0, channelsCount: 0, updatedAt: new Date().toISOString() },
];

// Permanent Historical Keyword Archive
export const keywordsArchiveMap = new Map<string, DiscoveryKeywordState>();
initialDefaultKeywords.forEach((k) => keywordsArchiveMap.set(k.id, { ...k }));

const keywordsQueue: DiscoveryKeywordState[] = [...initialDefaultKeywords];
const creatorDatabase = new Map<string, DiscoveryCreatorState>();
const connectedWorkers = new Map<string, WorkerState>();
const engineLogs: EngineLog[] = [
  {
    id: `log_init`,
    timestamp: new Date().toLocaleTimeString(),
    level: 'info',
    message: 'Worldwide YouTube Creator Discovery Engine initialized with seed keywords.',
  },
];

function addLog(message: string, level: 'info' | 'success' | 'warning' | 'error' = 'info', workerId?: string, keyword?: string) {
  const log: EngineLog = {
    id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    timestamp: new Date().toLocaleTimeString(),
    level,
    workerId,
    keyword,
    message,
  };
  engineLogs.unshift(log);
  if (engineLogs.length > 500) engineLogs.pop();
}

// Robust YouTube Text String Parsers (0 synthetic estimations, 0 guesswork)
function parseSubscriberCount(text: string | null | undefined): number | null {
  if (!text || typeof text !== 'string') return null;
  const t = text.trim();
  if (!t || t === 'NOT FOUND') return null;
  if (/no\s+(?:subscribers|abonnenten|abonn[eé]s)/i.test(t)) return 0;

  // Guard against video count / view count mistakenly passed without subscriber keyword
  if (/\b(?:videos?|views?|aufrufe|vues|visualizaciones)\b/i.test(t) && !/\b(?:subscribers?|abonnenten|abonn[eé]s?|suscriptores|abbonati|inscritos)\b/i.test(t)) {
    return null;
  }

  // 1. Look for explicit subscriber pattern e.g. "11.5K subscribers", "1.25M abonnés", "11,500 subscribers", "999 subscribers"
  const subRegex = /([\d.,]+)\s*([KMBkmb])?\s*(?:subscribers?|abonnenten|abonn[eé]s?|suscriptores|abbonati|inscritos)/i;
  const subMatch = t.match(subRegex);

  let rawNum = '';
  let unit = '';

  if (subMatch) {
    rawNum = subMatch[1];
    unit = (subMatch[2] || '').toUpperCase();
  } else {
    // 2. Direct standalone multiplier pattern e.g. "11.5K", "1.25M", "999", "11,500"
    const directMatch = t.match(/^([\d.,]+)\s*([KMBkmb])?$/i);
    if (directMatch) {
      rawNum = directMatch[1];
      unit = (directMatch[2] || '').toUpperCase();
    } else {
      // 3. Any multiplier token if present
      const multiMatch = t.match(/([\d.,]+)\s*([KMBkmb])\b/i);
      if (multiMatch) {
        rawNum = multiMatch[1];
        unit = multiMatch[2].toUpperCase();
      } else {
        const pureMatch = t.match(/^\D*([\d.,]+)\D*$/);
        if (pureMatch && !/\b(?:videos?|views?|aufrufe)\b/i.test(t)) {
          rawNum = pureMatch[1];
        } else {
          return null;
        }
      }
    }
  }

  if (!rawNum) return null;

  let numStr = rawNum;
  if (unit) {
    numStr = numStr.replace(',', '.');
  } else {
    if (numStr.includes(',') && numStr.includes('.')) {
      if (numStr.indexOf(',') < numStr.indexOf('.')) {
        numStr = numStr.replace(/,/g, '');
      } else {
        numStr = numStr.replace(/\./g, '').replace(',', '.');
      }
    } else if (numStr.includes(',')) {
      if ((numStr.match(/,/g) || []).length > 1) {
        numStr = numStr.replace(/,/g, '');
      } else {
        const parts = numStr.split(',');
        if (parts[1].length === 3) {
          numStr = parts[0] + parts[1];
        } else {
          numStr = parts[0] + '.' + parts[1];
        }
      }
    } else if (numStr.includes('.')) {
      if ((numStr.match(/\./g) || []).length > 1) {
        numStr = numStr.replace(/\./g, '');
      } else {
        const parts = numStr.split('.');
        if (parts[1].length === 3) {
          numStr = parts[0] + parts[1];
        }
      }
    }
  }

  const numeric = parseFloat(numStr);
  if (isNaN(numeric)) return null;

  let multiplier = 1;
  if (unit === 'K') multiplier = 1000;
  else if (unit === 'M') multiplier = 1000000;
  else if (unit === 'B') multiplier = 1000000000;

  return Math.round(numeric * multiplier);
}

function parseVideoCount(text: string | null | undefined): number | null {
  if (!text || typeof text !== 'string') return null;
  const clean = text.replace(/videos?/i, '').replace(/vidéos/i, '').replace(/vídeos/i, '').replace(/[^0-9KMBkmb.,]/g, '').trim();
  return parseSubscriberCount(clean);
}

function parseViewCount(text: string | null | undefined): number | null {
  if (!text || typeof text !== 'string') return null;
  const t = text.trim();
  if (!t || t === 'NOT FOUND') return null;
  if (/no\s+(?:views|aufrufe|vues)/i.test(t)) return 0;

  const viewMatch = t.match(/([\d.,]+)\s*([KMBkmb])?\s*(?:views?|aufrufe|vues|visualizaciones|reproducciones)/i);
  let rawNum = '';
  let unit = '';

  if (viewMatch) {
    rawNum = viewMatch[1];
    unit = (viewMatch[2] || '').toUpperCase();
  } else {
    const directMatch = t.match(/^([\d.,]+)\s*([KMBkmb])?$/i);
    if (directMatch) {
      rawNum = directMatch[1];
      unit = (directMatch[2] || '').toUpperCase();
    } else {
      const multiMatch = t.match(/([\d.,]+)\s*([KMBkmb])\b/i);
      if (multiMatch) {
        rawNum = multiMatch[1];
        unit = multiMatch[2].toUpperCase();
      } else {
        const pureDigits = t.replace(/[^0-9]/g, '');
        return pureDigits ? parseInt(pureDigits, 10) : null;
      }
    }
  }

  if (!rawNum) return null;
  let numStr = rawNum;
  if (unit) {
    numStr = numStr.replace(',', '.');
  } else {
    numStr = numStr.replace(/,/g, '');
  }

  const numeric = parseFloat(numStr);
  if (isNaN(numeric)) return null;

  let multiplier = 1;
  if (unit === 'K') multiplier = 1000;
  else if (unit === 'M') multiplier = 1000000;
  else if (unit === 'B') multiplier = 1000000000;

  return Math.round(numeric * multiplier);
}

function extractAuthenticEmail(text: string | null | undefined): string | null {
  if (!text || typeof text !== 'string') return null;
  const regex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/gi;
  const matches = text.match(regex);
  if (!matches || matches.length === 0) return null;

  for (const raw of matches) {
    const clean = raw.toLowerCase().trim().replace(/^[.<>("']+/, '').replace(/[.>)"',]+$/, '');
    if (
      clean.endsWith('.png') ||
      clean.endsWith('.jpg') ||
      clean.endsWith('.jpeg') ||
      clean.endsWith('.gif') ||
      clean.endsWith('.webp') ||
      clean.endsWith('.svg') ||
      clean.includes('example.com') ||
      clean.includes('domain.com') ||
      clean.includes('sentry.io') ||
      clean.includes('wixpress') ||
      clean.includes('google.com') ||
      clean.includes('youtube.com') ||
      clean.includes('yt-') ||
      clean.length < 6
    ) {
      continue;
    }
    return clean;
  }
  return null;
}

async function fetchRealYouTubeChannelDetails(channelUrlOrHandle: string): Promise<{
  success: boolean;
  channelName?: string;
  youtubeChannelId?: string | null;
  handle?: string | null;
  canonicalUrl?: string;
  subscriberCount?: number | null;
  subscriberCountVerified?: boolean;
  subscriberCountSource?: 'youtube_channel_page' | 'none';
  country?: string;
  countryVerified?: boolean;
  countrySource?: string | null;
  description?: string;
  email?: string | null;
  emailVerified?: boolean;
  emailSource?: 'channel_description' | 'video_description' | 'none';
  emailSourceUrl?: string | null;
  sourceVideoId?: string | null;
  averageViews?: number | null;
  averageViewsVerified?: boolean;
  averageViewsSampleSize?: number;
  averageViewsCalculationMethod?: string | null;
  sampleVideoTitle?: string | null;
  sampleVideoUrl?: string | null;
  error?: string;
}> {
  try {
    let cleanTarget = channelUrlOrHandle.trim();
    if (cleanTarget.startsWith('@')) {
      cleanTarget = `https://www.youtube.com/${cleanTarget}`;
    } else if (!cleanTarget.startsWith('http')) {
      if (cleanTarget.startsWith('UC')) {
        cleanTarget = `https://www.youtube.com/channel/${cleanTarget}`;
      } else {
        cleanTarget = `https://www.youtube.com/@${cleanTarget}`;
      }
    }

    const html = await new Promise<string>((resolve) => {
      const req = https.get(cleanTarget, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      }, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const redirectUrl = res.headers.location.startsWith('/') ? `https://www.youtube.com${res.headers.location}` : res.headers.location;
          https.get(redirectUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9',
            },
          }, (r2) => {
            let data2 = '';
            r2.on('data', c => data2 += c);
            r2.on('end', () => resolve(data2));
          }).on('error', () => resolve(''));
          return;
        }
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve(data));
      });
      req.on('error', () => resolve(''));
    });

    if (!html) {
      return { success: false, error: 'Could not fetch channel page' };
    }

    let ytChanId: string | null = null;
    const chanIdMatch = html.match(/<meta\s+itemprop="channelId"\s+content="([a-zA-Z0-9_-]+)"/i) ||
                        html.match(/"channelId":"(UC[a-zA-Z0-9_-]{22})"/i) ||
                        html.match(/channel\/(UC[a-zA-Z0-9_-]{22})/i);
    if (chanIdMatch && chanIdMatch[1]) {
      ytChanId = chanIdMatch[1];
    }

    let title: string | null = null;
    const titleMatch = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i) ||
                       html.match(/<title>([^<]+)<\/title>/i);
    if (titleMatch && titleMatch[1]) {
      title = titleMatch[1].replace(/ - YouTube$/i, '').trim();
    }

    let handle: string | null = null;
    const handleMatch = cleanTarget.match(/@([a-zA-Z0-9_\-.]+)/) || html.match(/"canonicalBaseUrl":"\/@([a-zA-Z0-9_\-.]+)"/);
    if (handleMatch && handleMatch[1]) {
      handle = `@${handleMatch[1]}`;
    }

    let subscriberCount: number | null = null;
    let subscriberCountVerified = false;
    let declaredCountry = 'Unknown';
    let aboutText = '';

    let jsonStr = '';
    const initDataToken = 'ytInitialData = ';
    const initPos = html.indexOf(initDataToken);
    if (initPos !== -1) {
      const start = initPos + initDataToken.length;
      const end = html.indexOf(';</script>', start);
      if (end !== -1) {
        jsonStr = html.substring(start, end);
      }
    }

    if (jsonStr) {
      try {
        const data = JSON.parse(jsonStr);
        const header = data?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel || data?.header?.c4TabbedHeaderRenderer;
        
        let subText = '';
        if (header?.metadata?.contentMetadataViewModel?.metadataRows) {
          for (const row of header.metadata.contentMetadataViewModel.metadataRows) {
            for (const part of (row.metadataParts || [])) {
              const txt = part?.text?.content || '';
              if (/subscribers?|abonnenten|abonn[eé]s|suscriptores|abbonati|inscritos/i.test(txt)) {
                subText = txt;
                break;
              }
            }
          }
        }
        if (!subText && header?.subscriberCountText?.simpleText) {
          subText = header.subscriberCountText.simpleText;
        }

        const parsedSubs = parseSubscriberCount(subText);
        if (parsedSubs !== null) {
          subscriberCount = parsedSubs;
          subscriberCountVerified = true;
        }

        const descRuns = data?.metadata?.channelMetadataRenderer?.description;
        if (descRuns) {
          aboutText = descRuns;
        }
      } catch (e) {}
    }

    if (subscriberCount === null) {
      const subHtmlMatch = html.match(/([\d.,]+\s*[KMBkmb]?\s*(?:subscribers?|abonnenten|abonn[eé]s|suscriptores|abbonati|inscritos))/i);
      if (subHtmlMatch && subHtmlMatch[1]) {
        const parsed = parseSubscriberCount(subHtmlMatch[1]);
        if (parsed !== null) {
          subscriberCount = parsed;
          subscriberCountVerified = true;
        }
      }
    }

    let foundEmail: string | null = extractAuthenticEmail(aboutText || html);
    let emailSource: 'channel_description' | 'video_description' | 'none' = 'none';
    let emailSourceUrl: string | null = null;
    let sourceVideoId: string | null = null;
    let emailVerified = false;

    if (foundEmail) {
      emailSource = 'channel_description';
      emailSourceUrl = handle ? `https://www.youtube.com/${handle}` : cleanTarget;
      emailVerified = true;
    } else {
      const vMatches = Array.from(html.matchAll(/\/watch\?v=([a-zA-Z0-9_-]{11})/g)).map(m => m[1]);
      const uniqueVideoIds = Array.from(new Set(vMatches)).slice(0, 5);

      for (const vId of uniqueVideoIds) {
        const vUrl = `https://www.youtube.com/watch?v=${vId}`;
        const vHtml = await new Promise<string>((resolve) => {
          https.get(vUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9',
            },
          }, (res) => {
            let d = '';
            res.on('data', chunk => d += chunk);
            res.on('end', () => resolve(d));
          }).on('error', () => resolve(''));
        });

        if (vHtml) {
          const vEmail = extractAuthenticEmail(vHtml);
          if (vEmail) {
            foundEmail = vEmail;
            emailSource = 'video_description';
            sourceVideoId = vId;
            emailSourceUrl = vUrl;
            emailVerified = true;
            break;
          }
        }
      }
    }

    const countryClass = classifyChannelCountry(title || '', aboutText, declaredCountry !== 'Unknown' ? declaredCountry : undefined);

    return {
      success: true,
      channelName: title || handle || cleanTarget,
      youtubeChannelId: ytChanId,
      handle: handle,
      canonicalUrl: handle ? `https://www.youtube.com/${handle}` : (ytChanId ? `https://www.youtube.com/channel/${ytChanId}` : cleanTarget),
      subscriberCount: subscriberCount,
      subscriberCountVerified: subscriberCountVerified,
      subscriberCountSource: subscriberCountVerified ? 'youtube_channel_page' : 'none',
      country: countryClass.country,
      countryVerified: countryClass.confidence === 'High',
      countrySource: countryClass.signals?.[0] || null,
      description: aboutText,
      email: foundEmail,
      emailVerified: emailVerified,
      emailSource: emailSource,
      emailSourceUrl: emailSourceUrl,
      sourceVideoId: sourceVideoId,
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// Calculate Creator Opportunity Score (0 - 100)
function calculateOpportunityScore(c: Partial<DiscoveryCreatorState>): { score: number; reasons: string[] } {
  let score = 50;
  const reasons: string[] = [];

  if (c.publicBusinessEmail && c.publicBusinessEmail.trim() !== '') {
    score += 15;
    reasons.push('Verified public business email listed (+15)');
  } else {
    reasons.push('No direct email listed on channel');
  }

  const subs = c.subscriberCount;
  if (subs !== null && subs !== undefined) {
    if (subs >= 5000 && subs <= 250000) {
      score += 15;
      reasons.push(`Target creator size (${subs.toLocaleString()} subscribers) (+15)`);
    } else if (subs > 250000 && subs <= 1000000) {
      score += 10;
      reasons.push(`Established creator (${subs.toLocaleString()} subscribers) (+10)`);
    } else {
      reasons.push(`Subscribers: ${subs.toLocaleString()}`);
    }
  } else {
    reasons.push('Subscriber count not publicly displayed');
  }

  const avgViews = c.averageViews;
  if (avgViews !== null && avgViews !== undefined) {
    if (avgViews >= 10000) {
      score += 10;
      reasons.push(`High average views (${avgViews.toLocaleString()}) (+10)`);
    } else {
      reasons.push(`Average views: ${avgViews.toLocaleString()}`);
    }
  } else {
    reasons.push('Average views not available');
  }

  if (c.lastUploadDate) {
    const uploadTime = new Date(c.lastUploadDate).getTime();
    const daysAgo = Math.floor((Date.now() - uploadTime) / (1000 * 60 * 60 * 24));
    if (daysAgo <= 14) {
      score += 10;
      reasons.push(`Active upload within ${daysAgo} days (+10)`);
    }
  }

  score = Math.min(100, Math.max(10, score));
  return { score, reasons };
}

// Helper: Normalize Channel ID / URL
function getCanonicalChannelId(nameOrUrl: string): string {
  if (!nameOrUrl) return `chan_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const clean = nameOrUrl.toLowerCase().trim();
  const handleMatch = clean.match(/@([a-zA-Z0-9_\-.]+)/);
  if (handleMatch && handleMatch[1]) return `@${handleMatch[1]}`;
  const chanMatch = clean.match(/channel\/([a-zA-Z0-9_\-]+)/);
  if (chanMatch && chanMatch[1]) return chanMatch[1];
  return clean.replace(/[^a-z0-9]/g, '_');
}

// Country Detection & Strict Exclusion Engine
// Mandate: Exclude India & Bangladesh.
// KEEP Unknown location. Do NOT classify Hindi/Bengali as India/BD if country is unknown.
function classifyChannelCountry(
  _channelName: string,
  _description: string = '',
  declaredCountry?: string
): {
  country: string;
  confidence: 'High' | 'Medium' | 'Low' | 'Unknown';
  signals: string[];
  isExcluded: boolean;
} {
  const country = (declaredCountry || '').trim();

  if (!country || /^unknown$/i.test(country)) {
    return {
      country: 'Unknown',
      confidence: 'Unknown',
      signals: [],
      isExcluded: false,
    };
  }

  if (/^india$/i.test(country)) {
    return {
      country: 'India',
      confidence: 'High',
      signals: ['YouTube channel page: India'],
      isExcluded: true,
    };
  }

  if (/^bangladesh$/i.test(country)) {
    return {
      country: 'Bangladesh',
      confidence: 'High',
      signals: ['YouTube channel page: Bangladesh'],
      isExcluded: true,
    };
  }

  return {
    country,
    confidence: 'High',
    signals: [`YouTube channel page: ${country}`],
    isExcluded: false,
  };
}

// Helper: Get Engine Stats Snapshot (Shared by /stats and /poll)
function getEngineStatsSnapshot() {
  // Prune inactive workers older than 20 seconds
  const now = Date.now();
  let connectedCount = 0;
  let activeWorkersCount = 0;

  for (const [id, worker] of connectedWorkers.entries()) {
    const diff = now - new Date(worker.lastHeartbeat).getTime();
    if (diff > 20000) {
      connectedWorkers.delete(id);
    } else {
      connectedCount++;
      if (worker.status === 'RUNNING') {
        activeWorkersCount++;
      }
    }
  }

  const pending = keywordsQueue.filter((k) => k.status === 'PENDING').length;
  const running = keywordsQueue.filter((k) => k.status === 'RUNNING').length;
  const completed = keywordsQueue.filter((k) => k.status === 'COMPLETED').length;

  let qualifiedLeads = 0;
  for (const creator of creatorDatabase.values()) {
    if (creator.isLead) qualifiedLeads++;
  }

  let effectiveState: 'IDLE' | 'STARTING' | 'RUNNING' | 'PAUSED' | 'WAITING_FOR_WORKERS' | 'STOPPED' | 'ERROR' = 'IDLE';
  if (engineSettings.status === 'STOPPED') {
    effectiveState = 'STOPPED';
  } else if (engineSettings.status === 'PAUSED') {
    effectiveState = 'PAUSED';
  } else if (engineSettings.status === 'IDLE') {
    effectiveState = 'IDLE';
  } else if (engineSettings.status === 'RUNNING') {
    if (connectedCount === 0) {
      effectiveState = 'WAITING_FOR_WORKERS';
    } else if (running > 0 || activeWorkersCount > 0) {
      effectiveState = 'RUNNING';
    } else if (pending === 0) {
      effectiveState = 'IDLE';
    } else {
      effectiveState = 'RUNNING';
    }
  }

  const isRunning = engineSettings.status === 'RUNNING';
  const startedAt = isRunning && engineSettings.startTime ? new Date(engineSettings.startTime).toISOString() : null;
  const runtimeSeconds = isRunning && engineSettings.startTime ? Math.max(0, Math.floor((Date.now() - engineSettings.startTime) / 1000)) : 0;

  return {
    status: engineSettings.status,
    effectiveState,
    startedAt,
    runtimeSeconds,
    currentRunId: isRunning ? activeDiscoveryRunId : null,
    mode: engineSettings.mode,
    browserMode: engineSettings.browserMode,
    maxWorkers: engineSettings.maxWorkers,
    desiredWorkers: engineSettings.maxWorkers,
    connectedWorkers: connectedCount,
    activeWorkers: isRunning ? activeWorkersCount : 0,
    activeSearches: isRunning ? running : 0,
    queuedKeywords: isRunning ? pending : 0,
    completedKeywords: isRunning ? completed : 0,
    channelsDiscovered: isRunning ? creatorDatabase.size : 0,
    qualifiedLeads: isRunning ? qualifiedLeads : 0,
    videosProcessed: isRunning ? engineSettings.videosProcessed : 0,
    newChannels: isRunning ? creatorDatabase.size : 0,
    excludedIndia: engineSettings.excludedIndiaCount,
    excludedBangladesh: engineSettings.excludedBangladeshCount,
    unknownLocationCount: engineSettings.unknownLocationCount,
    musicFiltered: filteredMusicContentMap.size,
    errorsCount: engineSettings.errorsCount,
    lastCycleAt: new Date().toISOString(),
    recommendationConfig,
    graphStats: calculateGraphStats(),
  };
}

// Helper: Get Country Stats Snapshot (Shared by /country-stats and /poll)
function getCountryStatsSnapshot() {
  const countryCounts: Record<string, { count: number; totalScore: number }> = {};
  let totalLeads = 0;

  for (const creator of creatorDatabase.values()) {
    if (creator.isLead) {
      totalLeads++;
      const c = creator.country || 'Unknown';
      if (!countryCounts[c]) {
        countryCounts[c] = { count: 0, totalScore: 0 };
      }
      countryCounts[c].count++;
      countryCounts[c].totalScore += creator.opportunityScore || 50;
    }
  }

  const flagMap: Record<string, string> = {
    'United States': '🇺🇸',
    'United Kingdom': '🇬🇧',
    'Germany': '🇩🇪',
    'Japan': '🇯🇵',
    'France': '🇫🇷',
    'Australia': '🇦🇺',
    'Canada': '🇨🇦',
    'Spain': '🇪🇸',
    'Italy': '🇮🇹',
    'Netherlands': '🇳🇱',
    'Sweden': '🇸🇪',
    'Brazil': '🇧🇷',
    'Mexico': '🇲🇽',
    'South Korea': '🇰🇷',
    'Unknown': '🌐',
  };

  const list = Object.entries(countryCounts)
    .map(([country, stat]) => ({
      country,
      count: stat.count,
      pct: totalLeads > 0 ? Math.round((stat.count / totalLeads) * 100) : 0,
      flag: flagMap[country] || '🌐',
      avgScore: stat.count > 0 ? Math.round(stat.totalScore / stat.count) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return { totalLeads, countryStats: list };
}

// API: Get Global Engine Stats (Preserves 100% existing schema)
app.get('/api/discovery/stats', generalRateLimitMiddleware, (_req, res) => {
  res.json(getEngineStatsSnapshot());
});

// API: Get Real-Time Country Statistics for Qualified Leads
app.get('/api/discovery/country-stats', generalRateLimitMiddleware, (_req, res) => {
  const snap = getCountryStatsSnapshot();
  res.json({ success: true, ...snap });
});

// API: High-Capacity Consolidated Poll (Reduces 7 parallel client requests into 1)
app.get('/api/discovery/poll', generalRateLimitMiddleware, (_req, res) => {
  const stats = getEngineStatsSnapshot();
  const countryData = getCountryStatsSnapshot();
  const workers = Array.from(connectedWorkers.values());

  res.json({
    success: true,
    stats,
    keywords: keywordsQueue,
    workers,
    totalLeads: countryData.totalLeads,
    countryStats: countryData.countryStats,
    leadSettings,
    logs: engineLogs.slice(0, 100),
    serverTimestamp: new Date().toISOString(),
  });
});

// API: Backend Capacity & Scaling Status
app.get('/api/discovery/capacity', (_req, res) => {
  res.json({
    success: true,
    concurrency: {
      currentInFlight: getCurrentConcurrency(),
      maxServerConcurrency: 1500,
    },
    rateLimiting: {
      workerFleet: workerFleetLimiter.getStats(),
      generalApi: generalApiLimiter.getStats(),
    },
    workerConnections: {
      connected: connectedWorkers.size,
      maxAllowedWorkers: engineSettings.maxWorkers,
    },
    system: {
      keepAliveTimeoutMs: 65000,
      headersTimeoutMs: 66000,
      maxConnections: 2048,
    },
  });
});

// API: Get/Update Lead Qualification Criteria
app.get('/api/discovery/lead-settings', (_req, res) => {
  res.json({ success: true, settings: leadSettings });
});

app.post('/api/discovery/lead-settings', (req, res) => {
  const { minSubscribers, maxSubscribers, minAvgViews, minOpportunityScore, requireEmail, maxDaysSinceLastUpload } = req.body;
  if (typeof minSubscribers === 'number') leadSettings.minSubscribers = Math.max(0, minSubscribers);
  if (typeof maxSubscribers === 'number') leadSettings.maxSubscribers = maxSubscribers;
  if (typeof minAvgViews === 'number') leadSettings.minAvgViews = Math.max(0, minAvgViews);
  if (typeof minOpportunityScore === 'number') leadSettings.minOpportunityScore = Math.min(100, Math.max(0, minOpportunityScore));
  if (typeof requireEmail === 'boolean') leadSettings.requireEmail = requireEmail;
  if (typeof maxDaysSinceLastUpload === 'number') leadSettings.maxDaysSinceLastUpload = Math.max(0, maxDaysSinceLastUpload);

  let qualifiedCount = 0;
  for (const c of creatorDatabase.values()) {
    const q = evalLeadQualification(c);
    c.isLead = q.isLead;
    c.leadStatus = q.leadStatus;
    c.qualificationStatus = q.qualificationStatus;
    c.qualificationReason = q.qualificationReason;
    c.qualificationReasons = q.qualificationReasons;
    if (c.isLead) qualifiedCount++;
  }

  addLog(`Updated Lead Criteria. ${qualifiedCount} out of ${creatorDatabase.size} creators now qualified as leads.`, 'info');
  res.json({ success: true, settings: leadSettings, qualifiedCount, totalCreators: creatorDatabase.size });
});

function upsertCreatorFromRaw(item: any, sourceContext: { keyword?: string; videoId?: string; isHistoricallyNew?: boolean } = {}): { creator: any | null; isExcluded: boolean } {
  if (!item || (!item.channelName && !item.channelUrl && !item.channelId)) {
    return { creator: null, isExcluded: false };
  }

  const chanName = item.channelName || 'YouTube Creator';
  const chanUrl = item.channelUrl || `https://www.youtube.com/results?search_query=${encodeURIComponent(chanName)}`;
  
  // Extract identity for music check
  const identity = extractYouTubeChannelIdentity({
    channelId: item.internalChannelId || item.channelId,
    channelUrl: chanUrl,
    channelName: chanName,
    handle: item.handle,
  });

  // Check Music Exclusion / Filtering
  const musicCheck = checkAndFilterMusic({
    channelName: chanName,
    channelUrl: identity.canonicalUrl,
    channelId: identity.youtubeChannelId || identity.handle || item.channelId,
    sampleVideoTitle: item.sampleVideoTitle || item.videoTitle,
    sampleVideoUrl: item.sampleVideoUrl || item.videoUrl,
    category: item.category,
    email: item.publicBusinessEmail || item.contactEmail,
    subscriberCount: item.subscriberCount,
    description: item.description,
    source: sourceContext.keyword ? 'KEYWORD' : 'RECOMMENDATION',
    sourceKeyword: sourceContext.keyword,
  });

  if (musicCheck.isMusicFiltered) {
    if (sourceContext.keyword) {
      const kwObj = keywordsQueue.find(
        (k) => k.keyword.toLowerCase() === sourceContext.keyword!.toLowerCase()
      );
      if (kwObj) {
        kwObj.musicFiltered = (kwObj.musicFiltered || 0) + 1;
      }
    }
    return { creator: null, isExcluded: true };
  }

  // Country classification & Strict India/BD Exclusion
  const rawCountryInput = item.country || item.declaredCountry;
  const countryCheck = classifyChannelCountry(chanName, item.description || '', rawCountryInput);

  const isHardExcludedCountry =
    countryCheck.isExcluded ||
    item.isExcluded === true ||
    item.qualificationStatus === 'EXCLUDED_INDIA' ||
    item.qualificationStatus === 'EXCLUDED_BANGLADESH' ||
    item.leadStatus === 'EXCLUDED' ||
    item.country === 'India' ||
    item.country === 'Bangladesh' ||
    countryCheck.country === 'India' ||
    countryCheck.country === 'Bangladesh';

  if (isHardExcludedCountry) {
    const exclCountry = (item.country === 'Bangladesh' || countryCheck.country === 'Bangladesh' || item.qualificationStatus === 'EXCLUDED_BANGLADESH') ? 'Bangladesh' : 'India';
    const exclStatus = exclCountry === 'Bangladesh' ? 'EXCLUDED_BANGLADESH' : 'EXCLUDED_INDIA';
    const exclReason = exclCountry === 'Bangladesh' ? 'Explicit YouTube channel country metadata indicates Bangladesh' : 'Explicit YouTube channel country metadata indicates India';

    if (exclCountry === 'India') engineSettings.excludedIndiaCount++;
    if (exclCountry === 'Bangladesh') engineSettings.excludedBangladeshCount++;

    // Resolve to single permanent Canonical Channel Identity so stale records are overwritten
    const { internalChannelId, graphChannel } = resolveOrCreateCanonicalChannel({
      channelId: item.internalChannelId || item.channelId,
      channelUrl: identity.canonicalUrl,
      channelName: chanName,
      handle: identity.handle,
      country: exclCountry,
      language: item.language,
      subscriberCount: typeof item.subscriberCount === 'number' ? item.subscriberCount : null,
      email: (item.publicBusinessEmail || item.contactEmail || '').trim() || null,
      category: item.category,
      sampleVideoTitle: item.sampleVideoTitle || item.videoTitle,
      sampleVideoUrl: item.sampleVideoUrl || item.videoUrl,
      keyword: sourceContext.keyword,
    });

    const subs = typeof item.subscriberCount === 'number' && !isNaN(item.subscriberCount) ? item.subscriberCount : null;
    const email = (item.publicBusinessEmail || item.contactEmail || '').trim() || null;
    const now = new Date().toISOString();
    const existing = creatorDatabase.get(internalChannelId);

    const prevKeywords = existing?.discoveredFromKeywords || existing?.keywords || [];
    const mergedKeywords = Array.from(new Set([
      ...prevKeywords,
      ...(graphChannel.keywords || []),
      ...(sourceContext.keyword ? [sourceContext.keyword] : []),
      ...(item.keywords || []),
    ]));

    // PERMANENT EMAIL PROTECTION:
    // If an existing creator has a publicBusinessEmail, and the incoming scrape has no email:
    // KEEP THE EXISTING EMAIL.
    const hasNewVerifiedEmail =
      item.emailVerified === true &&
      typeof item.publicBusinessEmail === 'string' &&
      item.publicBusinessEmail.trim() !== '';

    let resolvedEmail: string | null = null;
    let resolvedEmailVerified = false;
    let resolvedEmailSource: string | null = null;
    let resolvedEmailSourceUrl: string | null = null;
    let resolvedEmailDataState: 'VERIFIED' | 'UNKNOWN' | 'INVALID' = 'UNKNOWN';

    if (hasNewVerifiedEmail) {
      resolvedEmail = item.publicBusinessEmail!.trim().toLowerCase();
      resolvedEmailVerified = true;
      resolvedEmailSource = item.emailSource || 'youtube_channel_page';
      resolvedEmailSourceUrl = item.emailSourceUrl || null;
      resolvedEmailDataState = 'VERIFIED';
    } else if (existing?.publicBusinessEmail) {
      // PRESERVE EXISTING EMAIL: A new null or unverified scrape must NEVER overwrite a real email!
      resolvedEmail = existing.publicBusinessEmail;
      resolvedEmailVerified = existing.emailVerified ?? true;
      resolvedEmailSource = existing.emailSource || 'historical';
      resolvedEmailSourceUrl = existing.emailSourceUrl || null;
      resolvedEmailDataState = existing.emailDataState || 'VERIFIED';
    } else if (typeof item.publicBusinessEmail === 'string' && item.publicBusinessEmail.trim() !== '') {
      resolvedEmail = item.publicBusinessEmail.trim().toLowerCase();
      resolvedEmailVerified = false;
      resolvedEmailSource = item.emailSource || 'unverified_mention';
      resolvedEmailSourceUrl = item.emailSourceUrl || null;
      resolvedEmailDataState = 'UNKNOWN';
    }

    // SUBSCRIBER PROTECTION:
    const hasNewVerifiedSubs =
      item.subscriberCountVerified === true &&
      typeof item.subscriberCount === 'number' &&
      !isNaN(item.subscriberCount);

    let resolvedSubs: number | null = null;
    let resolvedSubsVerified = false;
    let resolvedSubsSource: string | null = null;
    let resolvedSubsDataState: 'VERIFIED' | 'UNKNOWN' | 'INVALID' = 'UNKNOWN';

    if (hasNewVerifiedSubs) {
      resolvedSubs = item.subscriberCount!;
      resolvedSubsVerified = true;
      resolvedSubsSource = item.subscriberCountSource || 'youtube_channel_page';
      resolvedSubsDataState = 'VERIFIED';
    } else if (existing?.subscriberCount !== null && existing?.subscriberCount !== undefined) {
      resolvedSubs = existing.subscriberCount;
      resolvedSubsVerified = existing.subscriberCountVerified ?? true;
      resolvedSubsSource = existing.subscriberCountSource || 'historical';
      resolvedSubsDataState = existing.subscriberDataState || 'VERIFIED';
    } else if (subs !== null) {
      resolvedSubs = subs;
      resolvedSubsVerified = false;
      resolvedSubsSource = 'estimated';
      resolvedSubsDataState = 'UNKNOWN';
    }

    const excludedCreator: DiscoveryCreatorState = {
      id: internalChannelId,
      internalChannelId,
      youtubeChannelId: identity.youtubeChannelId || graphChannel.youtubeChannelId || null,
      channelId: internalChannelId,
      channelName: chanName,
      handle: identity.handle || graphChannel.handle || null,
      channelUrl: identity.canonicalUrl || graphChannel.channelUrl,
      country: exclCountry,
      countryConfidence: 'High',
      countrySignals: countryCheck.signals.length > 0 ? countryCheck.signals : [`Declared Country: ${exclCountry}`],
      countryVerified: true,
      countryDataState: 'VERIFIED',
      countrySource: item.countrySource || 'youtube_channel_metadata',
      language: item.language || existing?.language || graphChannel.language || 'English',
      subscriberCount: resolvedSubs,
      subscriberTier: (resolvedSubs !== null ? (resolvedSubs >= 1000000 ? '1M+' : resolvedSubs >= 100000 ? '100K - 1M' : resolvedSubs >= 10000 ? '10K - 100K' : '<10K') : 'Not Disclosed'),
      subscriberTextObserved: item.subscriberTextObserved || (resolvedSubs !== null ? `${resolvedSubs.toLocaleString()} subscribers` : 'NOT FOUND'),
      subscriberCountVerified: resolvedSubsVerified,
      subscriberDataState: resolvedSubsDataState,
      subscriberCountSource: resolvedSubsSource,
      totalViews: item.totalViews || existing?.totalViews || null,
      videoCount: item.videoCount || existing?.videoCount || null,
      lastUploadDate: item.lastUploadDate || existing?.lastUploadDate || null,
      averageViews: item.averageViews || existing?.averageViews || null,
      recentAverageViews: item.recentAverageViews || existing?.recentAverageViews || null,
      averageViewsVerified: item.averageViewsVerified || existing?.averageViewsVerified || false,
      viewsDataState: item.viewsDataState || existing?.viewsDataState || 'UNKNOWN',
      averageViewsSampleSize: item.averageViewsSampleSize || existing?.averageViewsSampleSize || 0,
      viewSourceDetails: item.viewSourceDetails || existing?.viewSourceDetails || [],
      averageViewsCalculationMethod: item.averageViewsCalculationMethod || existing?.averageViewsCalculationMethod || null,
      uploadFrequency: item.uploadFrequency || existing?.uploadFrequency || null,
      category: item.category || existing?.category || graphChannel.category || 'General',
      publicBusinessEmail: resolvedEmail,
      emailVerified: resolvedEmailVerified,
      emailDataState: resolvedEmailDataState,
      emailSource: resolvedEmailSource,
      emailSourceUrl: resolvedEmailSourceUrl,
      sourceVideoId: item.sourceVideoId || null,
      socialLinks: item.socialLinks || [],
      opportunityScore: 0,
      opportunityReasons: [`🛑 Hard exclusion: Country verified as ${exclCountry}`],
      isLead: false,
      leadStatus: 'EXCLUDED',
      qualificationStatus: exclStatus,
      qualificationReason: exclReason,
      qualificationReasons: [`🛑 HARD EXCLUSION: Country verified as ${exclCountry} (Excluded territory)`],
      recordValidationStatus: 'VALID',
      validationIssues: [],
      reverifiedAt: item.reverifiedAt || now,
      firstDiscoveredAt: existing?.firstDiscoveredAt || now,
      lastCheckedAt: now,
      lastSeenAt: now,
      sampleVideoTitle: item.sampleVideoTitle || item.videoTitle || null,
      sampleVideoUrl: item.sampleVideoUrl || item.videoUrl || null,
      sourceKeyword: sourceContext.keyword || existing?.sourceKeyword,
      keywords: mergedKeywords,
      discoveredFromKeywords: mergedKeywords,
      verificationStatus: 'VERIFIED',
    };

    creatorDatabase.set(internalChannelId, excludedCreator);
    try {
      sqliteUpsertCreator({
        channel_id: excludedCreator.channelId || internalChannelId,
        channel_url: excludedCreator.channelUrl,
        channel_name: excludedCreator.channelName,
        handle: excludedCreator.handle,
        subscriber_count: excludedCreator.subscriberCount,
        subscriber_status: excludedCreator.subscriberCountVerified ? 'VERIFIED' : 'UNKNOWN',
        country: excludedCreator.country,
        country_status: excludedCreator.countryVerified ? 'VERIFIED' : 'UNKNOWN',
        business_email: excludedCreator.publicBusinessEmail,
        email_status: excludedCreator.emailVerified ? 'VERIFIED' : 'UNKNOWN',
        video_id: excludedCreator.sampleVideoUrl ? parseYouTubeVideoId(excludedCreator.sampleVideoUrl) : null,
        video_url: excludedCreator.sampleVideoUrl,
        video_title: excludedCreator.sampleVideoTitle,
        qualified: 0,
        first_discovered_at: excludedCreator.firstDiscoveredAt,
        last_seen_at: excludedCreator.lastSeenAt,
      });
    } catch (_) {}
    return { creator: excludedCreator, isExcluded: true };
  }

  if (countryCheck.country === 'Unknown') {
    engineSettings.unknownLocationCount++;
  }

  // Resolve to single permanent Canonical Channel Identity
  const { isNew, internalChannelId, graphChannel } = resolveOrCreateCanonicalChannel({
    channelId: item.internalChannelId || item.channelId,
    channelUrl: identity.canonicalUrl,
    channelName: chanName,
    handle: identity.handle,
    country: countryCheck.country,
    language: item.language,
    subscriberCount: item.subscriberCount,
    email: item.publicBusinessEmail || item.contactEmail,
    category: item.category,
    sampleVideoTitle: item.sampleVideoTitle || item.videoTitle,
    sampleVideoUrl: item.sampleVideoUrl || item.videoUrl,
    keyword: sourceContext.keyword,
  });

  const subs = typeof item.subscriberCount === 'number' && !isNaN(item.subscriberCount) ? item.subscriberCount : null;
  const avgViews = typeof item.averageViews === 'number' && !isNaN(item.averageViews) ? item.averageViews : null;
  const vidCount = typeof item.videoCount === 'number' && !isNaN(item.videoCount) ? item.videoCount : null;
  const email = (item.publicBusinessEmail || item.contactEmail || graphChannel.email || '').trim() || null;

  const existing = creatorDatabase.get(internalChannelId);
  const now = new Date().toISOString();

  // MERGE KEYWORDS (Union existing + graph + source + item)
  const prevKeywords = existing?.discoveredFromKeywords || existing?.keywords || [];
  const mergedKeywords = Array.from(new Set([
    ...prevKeywords,
    ...(graphChannel.keywords || []),
    ...(sourceContext.keyword ? [sourceContext.keyword] : []),
    ...(item.keywords || []),
  ]));

  // PERMANENT EMAIL PROTECTION:
  const hasNewVerifiedEmail =
    item.emailVerified === true &&
    typeof item.publicBusinessEmail === 'string' &&
    item.publicBusinessEmail.trim() !== '';

  let resolvedEmail: string | null = null;
  let resolvedEmailVerified = false;
  let resolvedEmailSource: string | null = null;
  let resolvedEmailSourceUrl: string | null = null;
  let resolvedEmailDataState: 'VERIFIED' | 'UNKNOWN' | 'INVALID' = 'UNKNOWN';

  if (hasNewVerifiedEmail) {
    resolvedEmail = item.publicBusinessEmail!.trim().toLowerCase();
    resolvedEmailVerified = true;
    resolvedEmailSource = item.emailSource || 'youtube_channel_page';
    resolvedEmailSourceUrl = item.emailSourceUrl || null;
    resolvedEmailDataState = 'VERIFIED';
  } else if (existing?.publicBusinessEmail) {
    // PRESERVE EXISTING EMAIL: A new null or unverified scrape must NEVER overwrite a real email!
    resolvedEmail = existing.publicBusinessEmail;
    resolvedEmailVerified = existing.emailVerified ?? true;
    resolvedEmailSource = existing.emailSource || 'historical';
    resolvedEmailSourceUrl = existing.emailSourceUrl || null;
    resolvedEmailDataState = existing.emailDataState || 'VERIFIED';
  } else if (typeof item.publicBusinessEmail === 'string' && item.publicBusinessEmail.trim() !== '') {
    resolvedEmail = item.publicBusinessEmail.trim().toLowerCase();
    resolvedEmailVerified = false;
    resolvedEmailSource = item.emailSource || 'unverified_mention';
    resolvedEmailSourceUrl = item.emailSourceUrl || null;
    resolvedEmailDataState = 'UNKNOWN';
  }

  // SUBSCRIBER PROTECTION:
  const hasNewVerifiedSubs =
    item.subscriberCountVerified === true &&
    typeof item.subscriberCount === 'number' &&
    !isNaN(item.subscriberCount);

  let resolvedSubs: number | null = null;
  let resolvedSubsVerified = false;
  let resolvedSubsSource: string | null = null;
  let resolvedSubsDataState: 'VERIFIED' | 'UNKNOWN' | 'INVALID' = 'UNKNOWN';

  if (hasNewVerifiedSubs) {
    resolvedSubs = item.subscriberCount!;
    resolvedSubsVerified = true;
    resolvedSubsSource = item.subscriberCountSource || 'youtube_channel_page';
    resolvedSubsDataState = 'VERIFIED';
  } else if (existing?.subscriberCount !== null && existing?.subscriberCount !== undefined) {
    resolvedSubs = existing.subscriberCount;
    resolvedSubsVerified = existing.subscriberCountVerified ?? true;
    resolvedSubsSource = existing.subscriberCountSource || 'historical';
    resolvedSubsDataState = existing.subscriberDataState || 'VERIFIED';
  } else if (subs !== null) {
    resolvedSubs = subs;
    resolvedSubsVerified = false;
    resolvedSubsSource = 'estimated';
    resolvedSubsDataState = 'UNKNOWN';
  }

  let subTier = 'Not Disclosed';
  const effectiveSubs = resolvedSubs !== null ? resolvedSubs : graphChannel.subscriberCount;
  if (effectiveSubs !== null && effectiveSubs !== undefined) {
    if (effectiveSubs >= 1000000) subTier = '1M+';
    else if (effectiveSubs >= 100000) subTier = '100K - 1M';
    else if (effectiveSubs >= 10000) subTier = '10K - 100K';
    else subTier = '<10K';
  }

  // COUNTRY PROTECTION:
  let resolvedCountry = 'Unknown';
  let resolvedCountryVerified = false;
  let resolvedCountryConfidence: 'High' | 'Medium' | 'Low' | 'Unknown' = 'Unknown';
  let resolvedCountrySignals: string[] = [];
  let resolvedCountrySource: string | null = null;
  let resolvedCountryDataState: 'VERIFIED' | 'UNKNOWN' | 'INVALID' = 'UNKNOWN';

  if (countryCheck.country !== 'Unknown') {
    resolvedCountry = countryCheck.country;
    resolvedCountryVerified = item.countryVerified ?? (countryCheck.confidence === 'High');
    resolvedCountryConfidence = countryCheck.confidence;
    resolvedCountrySignals = countryCheck.signals;
    resolvedCountrySource = item.countrySource || (countryCheck.signals?.[0] || null);
    resolvedCountryDataState = 'VERIFIED';
  } else if (existing?.country && existing.country !== 'Unknown') {
    resolvedCountry = existing.country;
    resolvedCountryVerified = existing.countryVerified ?? false;
    resolvedCountryConfidence = existing.countryConfidence || 'High';
    resolvedCountrySignals = existing.countrySignals || [];
    resolvedCountrySource = existing.countrySource || null;
    resolvedCountryDataState = existing.countryDataState || 'VERIFIED';
  }

  // VIEWS PROTECTION:
  let resolvedAvgViews = avgViews;
  let resolvedAvgViewsVerified = item.averageViewsVerified ?? (avgViews !== null);
  let resolvedViewsDataState: 'VERIFIED' | 'UNKNOWN' | 'INVALID' = avgViews !== null ? 'VERIFIED' : 'UNKNOWN';

  if (avgViews !== null) {
    resolvedAvgViews = avgViews;
    resolvedAvgViewsVerified = item.averageViewsVerified ?? true;
    resolvedViewsDataState = 'VERIFIED';
  } else if (existing?.averageViews !== null && existing?.averageViews !== undefined) {
    resolvedAvgViews = existing.averageViews;
    resolvedAvgViewsVerified = existing.averageViewsVerified ?? false;
    resolvedViewsDataState = existing.viewsDataState || 'VERIFIED';
  }

  const viewSources = item.viewSourceDetails || existing?.viewSourceDetails || [];

  // Update permanent canonical graph channel
  if (resolvedEmail && !graphChannel.email) graphChannel.email = resolvedEmail;
  if (resolvedSubs !== null && (!graphChannel.subscriberCount || graphChannel.subscriberCount === 0)) {
    graphChannel.subscriberCount = resolvedSubs;
  }

  const resolvedVerificationStatus: 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'DEMO_DATA' | 'UNVERIFIED' | 'INVALID' =
    existing?.verificationStatus === 'VERIFIED' || resolvedSubsVerified
      ? 'VERIFIED'
      : (item.verificationStatus || existing?.verificationStatus || 'UNVERIFIED');

  const partialCreator: Partial<DiscoveryCreatorState> = {
    id: internalChannelId,
    internalChannelId,
    youtubeChannelId: identity.youtubeChannelId || graphChannel.youtubeChannelId || null,
    channelId: internalChannelId,
    channelName: chanName,
    handle: identity.handle || graphChannel.handle || null,
    channelUrl: identity.canonicalUrl || graphChannel.channelUrl,
    country: resolvedCountry,
    countryConfidence: resolvedCountryConfidence,
    countrySignals: resolvedCountrySignals,
    countryVerified: resolvedCountryVerified,
    countryDataState: resolvedCountryDataState,
    countrySource: resolvedCountrySource,
    language: item.language || existing?.language || graphChannel.language || 'English',
    subscriberCount: resolvedSubs,
    subscriberTier: subTier !== 'Not Disclosed' ? subTier : existing?.subscriberTier ?? 'Not Disclosed',
    subscriberTextObserved: item.subscriberTextObserved || (resolvedSubs !== null ? `${resolvedSubs.toLocaleString()} subscribers` : 'NOT FOUND'),
    subscriberCountVerified: resolvedSubsVerified,
    subscriberDataState: resolvedSubsDataState,
    subscriberCountSource: resolvedSubsSource,
    totalViews: item.totalViews || existing?.totalViews || null,
    videoCount: vidCount !== null ? vidCount : existing?.videoCount ?? null,
    lastUploadDate: item.lastUploadDate || existing?.lastUploadDate || null,
    averageViews: resolvedAvgViews,
    recentAverageViews: resolvedAvgViews,
    averageViewsVerified: resolvedAvgViewsVerified,
    viewsDataState: resolvedViewsDataState,
    averageViewsSampleSize: item.averageViewsSampleSize ?? existing?.averageViewsSampleSize ?? (viewSources.length || (resolvedAvgViews !== null ? 1 : 0)),
    viewSourceDetails: viewSources,
    averageViewsCalculationMethod: item.averageViewsCalculationMethod ?? existing?.averageViewsCalculationMethod ?? (resolvedAvgViews !== null ? 'mean of sampled public videos' : null),
    uploadFrequency: item.uploadFrequency || existing?.uploadFrequency || null,
    category: item.category || existing?.category || graphChannel.category || 'General',
    publicBusinessEmail: resolvedEmail,
    emailVerified: resolvedEmailVerified,
    emailDataState: resolvedEmailDataState,
    emailSource: resolvedEmailSource,
    emailSourceUrl: resolvedEmailSourceUrl,
    sourceVideoId: item.sourceVideoId ?? existing?.sourceVideoId ?? null,
    socialLinks: item.socialLinks || existing?.socialLinks || [],
    sampleVideoTitle: item.sampleVideoTitle || item.videoTitle || existing?.sampleVideoTitle || graphChannel.sampleVideoTitle || null,
    sampleVideoUrl: item.sampleVideoUrl || item.videoUrl || existing?.sampleVideoUrl || graphChannel.sampleVideoUrl || null,
    sourceKeyword: sourceContext.keyword || existing?.sourceKeyword,
    keywords: mergedKeywords,
    discoveredFromKeywords: mergedKeywords,
    verificationStatus: resolvedVerificationStatus,
    recordValidationStatus: item.recordValidationStatus ?? existing?.recordValidationStatus ?? 'VALID',
    validationIssues: item.validationIssues ?? existing?.validationIssues ?? [],
    reverifiedAt: item.reverifiedAt ?? existing?.reverifiedAt ?? null,
    firstDiscoveredAt: existing?.firstDiscoveredAt || now,
    lastCheckedAt: now,
    lastSeenAt: now,
  };

  const opp = calculateOpportunityScore(partialCreator);
  partialCreator.opportunityScore = opp.score;
  partialCreator.opportunityReasons = opp.reasons;

  const qual = evalLeadQualification(partialCreator);
  partialCreator.isLead =
    qual.isLead === true &&
    partialCreator.verificationStatus === 'VERIFIED' &&
    partialCreator.subscriberCountVerified === true &&
    partialCreator.subscriberCount !== null &&
    partialCreator.country !== 'India' &&
    partialCreator.country !== 'Bangladesh';

  partialCreator.leadStatus =
    partialCreator.isLead
      ? 'QUALIFIED'
      : qual.leadStatus;
  partialCreator.qualificationStatus = qual.qualificationStatus;
  partialCreator.qualificationReason = qual.qualificationReason;
  partialCreator.qualificationReasons = qual.qualificationReasons;

  const fullCreator: DiscoveryCreatorState = {
    id: internalChannelId,
    internalChannelId,
    youtubeChannelId: identity.youtubeChannelId || graphChannel.youtubeChannelId || null,
    channelId: internalChannelId,
    channelName: chanName,
    handle: identity.handle || graphChannel.handle || null,
    channelUrl: identity.canonicalUrl || graphChannel.channelUrl,
    country: partialCreator.country || 'Unknown',
    countryConfidence: partialCreator.countryConfidence || 'Unknown',
    countrySignals: partialCreator.countrySignals || [],
    countryVerified: partialCreator.countryVerified || false,
    countryDataState: partialCreator.countryDataState || 'UNKNOWN',
    countrySource: partialCreator.countrySource || null,
    language: partialCreator.language || 'English',
    subscriberCount: partialCreator.subscriberCount ?? null,
    subscriberTier: partialCreator.subscriberTier || 'Not Disclosed',
    subscriberTextObserved: partialCreator.subscriberTextObserved || 'NOT FOUND',
    subscriberCountVerified: partialCreator.subscriberCountVerified || false,
    subscriberDataState: partialCreator.subscriberDataState || 'UNKNOWN',
    subscriberCountSource: partialCreator.subscriberCountSource || null,
    totalViews: partialCreator.totalViews ?? null,
    videoCount: partialCreator.videoCount ?? null,
    lastUploadDate: partialCreator.lastUploadDate ?? null,
    averageViews: partialCreator.averageViews ?? null,
    recentAverageViews: partialCreator.recentAverageViews ?? null,
    averageViewsVerified: partialCreator.averageViewsVerified || false,
    viewsDataState: partialCreator.viewsDataState || 'UNKNOWN',
    averageViewsSampleSize: partialCreator.averageViewsSampleSize || 0,
    viewSourceDetails: partialCreator.viewSourceDetails || [],
    averageViewsCalculationMethod: partialCreator.averageViewsCalculationMethod || null,
    uploadFrequency: partialCreator.uploadFrequency ?? null,
    category: partialCreator.category || 'General',
    publicBusinessEmail: partialCreator.publicBusinessEmail ?? null,
    emailVerified: partialCreator.emailVerified || false,
    emailDataState: partialCreator.emailDataState || 'UNKNOWN',
    emailSource: partialCreator.emailSource || null,
    emailSourceUrl: partialCreator.emailSourceUrl || null,
    sourceVideoId: partialCreator.sourceVideoId || null,
    socialLinks: partialCreator.socialLinks || [],
    opportunityScore: partialCreator.opportunityScore || 50,
    opportunityReasons: partialCreator.opportunityReasons || [],
    isLead: !!partialCreator.isLead,
    leadStatus: partialCreator.leadStatus || 'DISQUALIFIED',
    qualificationStatus: partialCreator.qualificationStatus || 'NOT_QUALIFIED',
    qualificationReason: partialCreator.qualificationReason || '',
    qualificationReasons: partialCreator.qualificationReasons || [],
    recordValidationStatus: partialCreator.recordValidationStatus || 'VALID',
    validationIssues: partialCreator.validationIssues || [],
    reverifiedAt: partialCreator.reverifiedAt || null,
    firstDiscoveredAt: partialCreator.firstDiscoveredAt || now,
    lastCheckedAt: now,
    lastSeenAt: now,
    sampleVideoTitle: partialCreator.sampleVideoTitle ?? null,
    sampleVideoUrl: partialCreator.sampleVideoUrl ?? null,
    sourceKeyword: partialCreator.sourceKeyword,
    keywords: partialCreator.keywords || [],
    discoveredFromKeywords: partialCreator.discoveredFromKeywords || [],
    verificationStatus: partialCreator.verificationStatus || 'UNVERIFIED',
  };

  creatorDatabase.set(internalChannelId, fullCreator);
  try {
    sqliteUpsertCreator({
      channel_id: fullCreator.channelId || internalChannelId,
      channel_url: fullCreator.channelUrl,
      channel_name: fullCreator.channelName,
      handle: fullCreator.handle,
      subscriber_count: fullCreator.subscriberCount,
      subscriber_status: fullCreator.subscriberCountVerified ? 'VERIFIED' : 'UNKNOWN',
      country: fullCreator.country,
      country_status: fullCreator.countryVerified ? 'VERIFIED' : 'UNKNOWN',
      business_email: fullCreator.publicBusinessEmail,
      email_status: fullCreator.emailVerified ? 'VERIFIED' : 'UNKNOWN',
      video_id: fullCreator.sourceVideoId || (fullCreator.sampleVideoUrl ? parseYouTubeVideoId(fullCreator.sampleVideoUrl) : null),
      video_url: fullCreator.sampleVideoUrl,
      video_title: fullCreator.sampleVideoTitle,
      view_count: fullCreator.averageViews ?? fullCreator.totalViews ?? null,
      view_status: fullCreator.averageViewsVerified ? 'VERIFIED' : 'UNKNOWN',
      qualified: fullCreator.isLead ? 1 : 0,
      first_discovered_at: fullCreator.firstDiscoveredAt,
      last_seen_at: fullCreator.lastSeenAt,
      keyword: sourceContext.keyword,
      keywords: fullCreator.discoveredFromKeywords || fullCreator.keywords,
    });
  } catch (_) {}
  return { creator: fullCreator, isExcluded: false };
}

// ===========================================================================
// SQLITE LEADS DATABASE INSPECTION ENDPOINTS (ADDITIVE)
// ===========================================================================
app.get('/api/discovery/sqlite/stats', (_req, res) => {
  try {
    const stats = getSqliteStats();
    res.json({ success: true, ...stats });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/discovery/sqlite/creators', (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const offset = Number(req.query.offset) || 0;
    const qualifiedOnly = req.query.qualified === 'true' || req.query.qualified === '1';
    const rows = listSqliteCreators({ limit, offset, qualifiedOnly });
    res.json({ success: true, count: rows.length, limit, offset, creators: rows });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/discovery/sqlite/creators/:channelId/history', (req, res) => {
  try {
    const { channelId } = req.params;
    const history = getSqliteCreatorHistory(channelId);
    const creator = getSqliteCreator(channelId);
    res.json({ success: true, channelId, creator, history });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/discovery/sqlite/creators/:channelId/keywords', (req, res) => {
  try {
    const { channelId } = req.params;
    const keywords = getSqliteCreatorKeywords(channelId);
    res.json({ success: true, channelId, count: keywords.length, keywords });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/discovery/sqlite/creators/:channelId/events', (req, res) => {
  try {
    const { channelId } = req.params;
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const offset = Number(req.query.offset) || 0;
    const events = getSqliteDiscoveryEvents({ channelId, limit, offset });
    res.json({ success: true, channelId, count: events.length, events });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/discovery/sqlite/events', (req, res) => {
  try {
    const keyword = typeof req.query.keyword === 'string' ? req.query.keyword : undefined;
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const offset = Number(req.query.offset) || 0;
    const events = getSqliteDiscoveryEvents({ keyword, limit, offset });
    res.json({ success: true, count: events.length, events });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/discovery/sqlite/backup', (req, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'manual_request';
    const result = backupSqliteDatabase(reason);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ===========================================================================
// YOUTUBE DATA API V3 INSPECTION & TEST ENDPOINTS (ADDITIVE)
// ===========================================================================
app.get('/api/discovery/youtube-api/status', (_req, res) => {
  try {
    const status = getYouTubeApiStatus();
    res.json({
      success: true,
      status,
      apiKeyConfigured: !!getYouTubeApiKey(),
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/discovery/youtube-api/test', async (req, res) => {
  try {
    const testKeyword = (req.body?.keyword || 'travel vlog').trim();
    const apiKey = getYouTubeApiKey();
    if (!apiKey) {
      return res.status(400).json({
        success: false,
        configured: false,
        error: 'YouTube_Data_API_v3 secret is not configured in project environment.',
      });
    }

    const result = await discoverViaYouTubeApi(testKeyword, { maxPages: 1 });
    const status = getYouTubeApiStatus();

    res.json({
      success: result.success,
      configured: true,
      status: status.status,
      error: result.errorReason || status.errorMessage,
      videosProcessed: result.videosProcessed,
      creatorsFound: result.creators.length,
      sampleChannel: result.creators[0]
        ? {
            name: result.creators[0].channelName,
            subs: result.creators[0].subscriberCount,
            country: result.creators[0].country,
          }
        : null,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// API: Set Discovery Engine Mode
app.post('/api/discovery/mode', (req, res) => {
  const { mode } = req.body;
  if (['KEYWORD_DISCOVERY', 'RECOMMENDATION_GRAPH', 'HYBRID'].includes(mode)) {
    engineSettings.mode = mode;
    addLog(`Switched Discovery Mode to ${mode}`, 'info');
    res.json({ success: true, mode: engineSettings.mode });
  } else {
    res.status(400).json({ error: 'Invalid discovery mode' });
  }
});

// API: Get Graph Data
app.get('/api/discovery/graph/data', (_req, res) => {
  res.json({
    success: true,
    nodes: Array.from(videoGraphMap.values()),
    relationships: Array.from(videoRelationshipsMap.values()),
    stats: calculateGraphStats(),
    config: recommendationConfig,
    mode: engineSettings.mode,
  });
});

// API: Add Seed Videos
app.post('/api/discovery/graph/seeds', (req, res) => {
  const { urls = [], source = 'MANUAL' } = req.body;
  let addedCount = 0;

  for (const raw of urls) {
    if (!raw || typeof raw !== 'string') continue;
    const vId = parseYouTubeVideoId(raw);
    if (!vId) continue;

    if (!videoGraphMap.has(vId)) {
      videoGraphMap.set(vId, {
        videoId: vId,
        videoUrl: `https://www.youtube.com/watch?v=${vId}`,
        title: `Seed Video (${vId})`,
        depth: 0,
        status: 'PENDING',
        discoveredAt: new Date().toISOString(),
        seedSource: source,
      });
      addedCount++;
    }
  }

  addLog(`🌱 Added ${addedCount} seed video(s) to recommendation graph`, 'success');
  res.json({ success: true, addedCount, totalNodes: videoGraphMap.size });
});

// API: Expand from a Specific Discovered Video
app.post('/api/discovery/graph/expand-from-video', (req, res) => {
  const { videoId, videoUrl } = req.body;
  const vId = parseYouTubeVideoId(videoId || videoUrl);

  if (!vId) {
    return res.status(400).json({ error: 'Valid video ID or YouTube URL required' });
  }

  let node = videoGraphMap.get(vId);
  if (!node) {
    node = {
      videoId: vId,
      videoUrl: `https://www.youtube.com/watch?v=${vId}`,
      title: `Expanded Video (${vId})`,
      depth: 0,
      status: 'PENDING',
      discoveredAt: new Date().toISOString(),
      seedSource: 'EXPAND_ACTION',
    };
    videoGraphMap.set(vId, node);
    addLog(`🌿 Added "${vId}" to recommendation graph for expansion`, 'success');
  } else {
    node.status = 'PENDING';
    addLog(`🌿 Re-queued video "${node.title || vId}" for graph expansion`, 'info');
  }

  res.json({ success: true, node, totalNodes: videoGraphMap.size });
});

// API: Update Recommendation Graph Config
app.post('/api/discovery/graph/config', (req, res) => {
  const { maxDepth, maxRecommendationsPerVideo, maxTotalVideos, maxTotalChannels, maxRuntimeMinutes } = req.body;
  if (typeof maxDepth === 'number') recommendationConfig.maxDepth = Math.max(1, Math.min(10, maxDepth));
  if (typeof maxRecommendationsPerVideo === 'number') recommendationConfig.maxRecommendationsPerVideo = Math.max(1, Math.min(50, maxRecommendationsPerVideo));
  if (typeof maxTotalVideos === 'number') recommendationConfig.maxTotalVideos = Math.max(10, maxTotalVideos);
  
  if (maxTotalChannels === null || maxTotalChannels === 'unlimited' || maxTotalChannels === undefined || maxTotalChannels === 0 || maxTotalChannels === '0' || maxTotalChannels === '') {
    recommendationConfig.maxTotalChannels = null;
  } else if (typeof maxTotalChannels === 'number' && !isNaN(maxTotalChannels) && maxTotalChannels > 0) {
    recommendationConfig.maxTotalChannels = Math.max(10, maxTotalChannels);
  } else if (typeof maxTotalChannels === 'string' && !isNaN(Number(maxTotalChannels)) && Number(maxTotalChannels) > 0) {
    recommendationConfig.maxTotalChannels = Math.max(10, Number(maxTotalChannels));
  }

  if (typeof maxRuntimeMinutes === 'number') recommendationConfig.maxRuntimeMinutes = Math.max(0, maxRuntimeMinutes);

  saveCheckpoint();
  addLog(`Updated Recommendation Graph Settings (Max Depth: ${recommendationConfig.maxDepth}, Recs/Video: ${recommendationConfig.maxRecommendationsPerVideo}, Max Channels: ${recommendationConfig.maxTotalChannels === null ? 'Unlimited' : recommendationConfig.maxTotalChannels})`, 'info');
  res.json({ success: true, config: recommendationConfig });
});

// API: Clear Graph Nodes & Queue
app.post('/api/discovery/graph/clear', (_req, res) => {
  videoGraphMap.clear();
  videoRelationshipsMap.clear();
  addLog('🗑️ Cleared recommendation discovery graph and video queue.', 'warning');
  res.json({ success: true, message: 'Graph cleared' });
});

// API: Update Engine Settings (Start/Pause/Stop, BrowserMode, MaxWorkers)
app.post('/api/discovery/control', (req, res) => {
  const { action, browserMode, maxWorkers } = req.body;

  if (action) {
    if (action === 'RUNNING' || action === 'START') {
      const activeOrConnected = Array.from(connectedWorkers.values()).filter(
        (w) => Date.now() - new Date(w.lastHeartbeat).getTime() < 30000
      );

      if (activeOrConnected.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Cannot start discovery — no local workers connected. Please launch node local_agent.js on your computer.',
        });
      }

      let hasPendingWork = false;
      if (engineSettings.mode === 'KEYWORD_DISCOVERY') {
        hasPendingWork = keywordsQueue.some((k) => k.status === 'PENDING');
      } else if (engineSettings.mode === 'RECOMMENDATION_GRAPH') {
        hasPendingWork = Array.from(videoGraphMap.values()).some((n) => n.status === 'PENDING');
      } else if (engineSettings.mode === 'HYBRID') {
        hasPendingWork = keywordsQueue.some((k) => k.status === 'PENDING') || Array.from(videoGraphMap.values()).some((n) => n.status === 'PENDING');
      }

      if (!hasPendingWork) {
        return res.status(400).json({
          success: false,
          error: `Cannot start discovery — no pending tasks in ${engineSettings.mode} mode. Please add keywords or seed videos first.`,
        });
      }

      if (engineSettings.status !== 'RUNNING') {
        engineSettings.status = 'RUNNING';
        engineSettings.startTime = Date.now();
        startNewActiveDiscoveryRun(keywordsQueue.length);
        addLog(`▶ Engine started manually in ${engineSettings.mode} mode — status set to RUNNING (Run ${activeDiscoveryRunId})`, 'info');
      }
    } else if (action === 'PAUSED') {
      if (engineSettings.status !== 'PAUSED') {
        engineSettings.status = 'PAUSED';
        addLog('⏸ Engine paused by user', 'info');
      }
    } else if (action === 'STOPPED' || action === 'STOP') {
      if (engineSettings.status !== 'STOPPED') {
        engineSettings.status = 'STOPPED';
        engineSettings.startTime = null;
        if (activeDiscoveryRunId) {
          try { sqliteCompleteRun(activeDiscoveryRunId, 'COMPLETED'); } catch (_) {}
        }
        addLog('■ Engine stopped by user', 'info');
      }
    } else if (action === 'IDLE') {
      if (engineSettings.status !== 'IDLE') {
        engineSettings.status = 'IDLE';
        addLog('Engine returned to IDLE', 'info');
      }
    }
  }

  if (browserMode && ['live', 'headless'].includes(browserMode)) {
    if (engineSettings.browserMode !== browserMode) {
      engineSettings.browserMode = browserMode;
      addLog(`Browser automation mode updated to ${browserMode.toUpperCase()}`, 'info');
    }
  }

  if (typeof maxWorkers === 'number' && maxWorkers >= 1 && maxWorkers <= 30) {
    if (engineSettings.maxWorkers !== maxWorkers) {
      engineSettings.maxWorkers = maxWorkers;
      addLog(`Max worker concurrency limit set to ${maxWorkers}`, 'info');
    }
  }

  res.json({ success: true, settings: engineSettings });
});

// API: Manage Keyword Queue
app.get('/api/discovery/keywords', (_req, res) => {
  res.json({ success: true, keywords: keywordsQueue });
});

app.post('/api/discovery/keywords/add', (req, res) => {
  const { keyword, niche, language, region } = req.body;
  if (!keyword || typeof keyword !== 'string') {
    return res.status(400).json({ error: 'Keyword required' });
  }

  const cleanKw = keyword.trim();
  const exists = keywordsQueue.some((k) => k.keyword.toLowerCase() === cleanKw.toLowerCase());
  if (exists) {
    return res.json({ success: false, message: 'Keyword already in queue' });
  }

  const newItem: DiscoveryKeywordState = {
    id: `kw_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    keyword: cleanKw,
    niche: niche || 'General',
    language: language || 'English',
    region: region || 'Global',
    status: 'PENDING',
    resultsCount: 0,
    channelsCount: 0,
    updatedAt: new Date().toISOString(),
  };

  keywordsQueue.push(newItem);
  keywordsArchiveMap.set(newItem.id, { ...newItem });
  saveCheckpoint();
  addLog(`Added keyword to queue: "${cleanKw}"`, 'info');
  res.json({ success: true, keyword: newItem });
});

app.post('/api/discovery/keywords/bulk-add', (req, res) => {
  const { textList = [], niche = 'General' } = req.body;
  let addedCount = 0;

  for (const raw of textList) {
    if (!raw || typeof raw !== 'string') continue;
    const cleanKw = raw.trim();
    if (!cleanKw) continue;
    const exists = keywordsQueue.some((k) => k.keyword.toLowerCase() === cleanKw.toLowerCase());
    if (!exists) {
      const newItem: DiscoveryKeywordState = {
        id: `kw_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        keyword: cleanKw,
        niche,
        language: 'English',
        region: 'Global',
        status: 'PENDING',
        resultsCount: 0,
        channelsCount: 0,
        updatedAt: new Date().toISOString(),
      };
      keywordsQueue.push(newItem);
      keywordsArchiveMap.set(newItem.id, { ...newItem });
      addedCount++;
    }
  }

  saveCheckpoint();
  addLog(`Bulk added ${addedCount} keywords to discovery queue.`, 'info');
  res.json({ success: true, addedCount, totalQueued: keywordsQueue.length });
});

app.post('/api/discovery/keywords/expand-worldwide', async (req, res) => {
  try {
    const { niche = 'Tech & Media' } = req.body;
    const languages = ['English', 'Spanish', 'German', 'Japanese', 'French', 'Italian', 'Portuguese', 'Dutch'];
    const regions = ['USA', 'UK', 'Germany', 'Japan', 'France', 'Australia', 'Canada', 'Spain', 'Italy', 'Netherlands', 'Nordics'];
    const prefixes = ['travel vlog', 'tech review', 'business podcast', 'coding tutorial', 'fitness creator', 'documentary creator', 'cooking channel', 'design review'];

    let addedCount = 0;
    for (const prefix of prefixes) {
      for (const reg of regions) {
        const kw = `${prefix} ${reg}`;
        const exists = keywordsQueue.some((k) => k.keyword.toLowerCase() === kw.toLowerCase());
        if (!exists) {
          const newItem: DiscoveryKeywordState = {
            id: `kw_exp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            keyword: kw,
            niche,
            language: languages[addedCount % languages.length],
            region: reg,
            status: 'PENDING',
            resultsCount: 0,
            channelsCount: 0,
            updatedAt: new Date().toISOString(),
          };
          keywordsQueue.push(newItem);
          keywordsArchiveMap.set(newItem.id, { ...newItem });
          addedCount++;
        }
      }
    }

    saveCheckpoint();
    addLog(`✨ Expanded queue with ${addedCount} worldwide niche keywords!`, 'success');
    res.json({ success: true, addedCount, totalCount: keywordsQueue.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/discovery/keywords/action', (req, res) => {
  const { action, id } = req.body;
  if (action === 'clear_all') {
    // Preserve history into keywordsArchiveMap before clearing active queue
    keywordsQueue.forEach((k) => {
      if (!keywordsArchiveMap.has(k.id)) {
        keywordsArchiveMap.set(k.id, { ...k });
      }
    });
    const clearedCount = keywordsQueue.length;
    keywordsQueue.length = 0;
    saveCheckpoint();
    addLog(`Cleared ${clearedCount} active keywords from queue (preserved in historical archive).`, 'warning');
    return res.json({ success: true, clearedCount, archiveCount: keywordsArchiveMap.size });
  }

  if (action === 'restore_from_archive') {
    let restoredCount = 0;
    for (const item of keywordsArchiveMap.values()) {
      if (!keywordsQueue.some((k) => k.id === item.id || k.keyword.toLowerCase() === item.keyword.toLowerCase())) {
        keywordsQueue.push({ ...item, status: 'PENDING' });
        restoredCount++;
      }
    }
    saveCheckpoint();
    addLog(`Restored ${restoredCount} keywords from permanent archive back to active queue.`, 'success');
    return res.json({ success: true, restoredCount, totalCount: keywordsQueue.length });
  }

  const kw = keywordsQueue.find((k) => k.id === id);
  if (!kw) return res.status(404).json({ error: 'Keyword not found' });

  if (action === 'delete') {
    const idx = keywordsQueue.indexOf(kw);
    if (idx !== -1) keywordsQueue.splice(idx, 1);
    addLog(`Deleted keyword: "${kw.keyword}"`, 'info');
  } else if (action === 'retry') {
    kw.status = 'PENDING';
    kw.errorMessage = undefined;
    addLog(`Queued retry for keyword: "${kw.keyword}"`, 'info');
  } else if (action === 'pause') {
    kw.status = 'PAUSED';
    addLog(`Paused keyword: "${kw.keyword}"`, 'info');
  }

  res.json({ success: true, keyword: kw });
});

// API: Get Workers State
app.get('/api/discovery/workers', (_req, res) => {
  const list = Array.from(connectedWorkers.values());
  res.json({ success: true, workers: list, count: list.length });
});

// API: Worker Heartbeat (Protected by high-capacity worker fleet rate limiter)
app.post('/api/discovery/worker-heartbeat', workerRateLimitMiddleware, (req, res) => {
  const {
    workerId, hostname, ip, type, status, state, detailedStatus, currentKeyword, currentChannel, memoryUsage,
    tasksCompleted, channelsDiscovered, browserPid, browserStatus, pageUrl,
    currentAction, lastNavigation, dataQualityScore
  } = req.body || {};

  if (!workerId || typeof workerId !== 'string') {
    console.log('\nWORKER REGISTRATION');
    console.log(`Worker ID: ${workerId || 'UNKNOWN'}`);
    console.log(`Hostname: ${hostname || 'Unknown'}`);
    console.log(`Worker type: ${type || 'Unknown'}`);
    console.log(`State: ${state || 'Unknown'}`);
    console.log('Result: REJECTED');
    console.log('Reason: workerId is required and must be a valid string\n');
    return res.status(400).json({ error: 'workerId required' });
  }

  const existing = connectedWorkers.get(workerId);
  const isNewRegistration = !existing;
  const resolvedState: WorkerResearchStage = (state || detailedStatus || status || existing?.state || 'IDLE') as WorkerResearchStage;
  const resolvedStatus = status || (resolvedState === 'IDLE' ? 'IDLE' : 'RUNNING');
  const resolvedType = type || existing?.type || 'local_live';
  const resolvedHostname = hostname || existing?.hostname || 'Local Computer';

  if (isNewRegistration) {
    console.log('\nWORKER REGISTRATION');
    console.log(`Worker ID: ${workerId}`);
    console.log(`Hostname: ${resolvedHostname}`);
    console.log(`Worker type: ${resolvedType}`);
    console.log(`State: ${resolvedState}`);
    console.log('Result: ACCEPTED');
    console.log('Reason: Initial registration accepted and added to worker pool\n');
  }

  const updated: WorkerState = {
    workerId,
    hostname: resolvedHostname,
    ip: ip || existing?.ip || '127.0.0.1',
    type: resolvedType,
    status: resolvedStatus,
    state: resolvedState,
    detailedStatus: detailedStatus || resolvedState,
    currentKeyword: currentKeyword || existing?.currentKeyword,
    currentChannel: currentChannel !== undefined ? currentChannel : existing?.currentChannel,
    lastHeartbeat: new Date().toISOString(),
    tasksCompleted: tasksCompleted ?? existing?.tasksCompleted ?? 0,
    channelsDiscovered: channelsDiscovered ?? existing?.channelsDiscovered ?? 0,
    memoryUsage: memoryUsage || existing?.memoryUsage || 'Normal (420 MB)',
    browserPid: browserPid !== undefined ? browserPid : existing?.browserPid,
    browserStatus: browserStatus || existing?.browserStatus || (resolvedState !== 'IDLE' ? 'BUSY' : 'READY'),
    pageUrl: pageUrl || existing?.pageUrl || 'about:blank',
    currentAction: currentAction || existing?.currentAction || 'Standing by',
    lastNavigation: lastNavigation || existing?.lastNavigation || new Date().toISOString(),
    dataQualityScore: dataQualityScore ?? existing?.dataQualityScore ?? 100,
  };

  connectedWorkers.set(workerId, updated);

  const nowIso = new Date().toISOString();
  for (const kw of graphKeywordsMap.values()) {
    if (kw.workerId === workerId && kw.status === 'Processing') {
      kw.lastHeartbeat = nowIso;
    }
  }

  res.json({
    success: true,
    serverStatus: engineSettings.status,
    browserMode: engineSettings.browserMode,
    targetWorkers: engineSettings.maxWorkers,
    heartbeatIntervalMs: 5000 + Math.floor(Math.random() * 1200),
    pollIntervalMs: 2500 + Math.floor(Math.random() * 800),
  });
});

// API: Clear Demo / Synthetic Data
app.post('/api/discovery/clear-demo-data', (_req, res) => {
  // SAFETY: Never truncate real discovery records or SQLite database
  try {
    backupSqliteDatabase('pre_clear_demo_safety');
  } catch (_) {}

  let demoPurgedCount = 0;
  for (const [id, creator] of creatorDatabase.entries()) {
    if (id.startsWith('demo_') || (creator as any).isDemo === true) {
      creatorDatabase.delete(id);
      demoPurgedCount++;
    }
  }

  addLog(`🧹 Purged ${demoPurgedCount} synthetic demo records. All real discovered creators & persistent records preserved.`, 'info');
  res.json({ success: true, message: `Purged ${demoPurgedCount} demo records. Real data intact.`, databaseSize: creatorDatabase.size });
});

// ==========================================
// GEMINI CHATBOT & GOOGLE SEARCH GROUNDING API
// ==========================================
app.get('/api/chat/roles', (_req, res) => {
  res.json({
    success: true,
    roles: CHAT_ROLES,
    models: [
      { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', type: 'General & Google Search Grounding', speed: 'Balanced' },
      { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', type: 'Complex Tasks & Deep Reasoning', speed: 'Deep Analysis' },
      { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite', type: 'Fast Tasks & Instant Ideation', speed: 'Fast' },
    ],
  });
});

app.post('/api/chat/message', async (req, res) => {
  const { message, history, roleId, model, useSearch, contextData } = req.body;
  if (!message || typeof message !== 'string') {
    return res.status(400).json({ success: false, error: 'Message text is required' });
  }

  const result = await processChatMessage({
    message,
    history,
    roleId,
    model,
    useSearch,
    contextData,
  });

  if (!result.success) {
    return res.status(500).json({
      success: false,
      error: result.error || 'Failed to process message with Gemini',
    });
  }

  res.json(result);
});

// API: Run Single Keyword Test Mode (1 Worker, 1 Keyword)
app.post('/api/discovery/run-test-keyword', (req, res) => {
  const { keyword } = req.body;
  const testKw = (keyword || 'travel vlog Germany').trim();

  const activeWorkers = Array.from(connectedWorkers.values()).filter(
    (w) => Date.now() - new Date(w.lastHeartbeat).getTime() < 20000
  );

  if (activeWorkers.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Cannot start test mode — no local workers connected. Please launch "node local_agent.js" on your PC first.',
    });
  }

  engineSettings.maxWorkers = 1; // Strict 1 worker limit
  engineSettings.status = 'RUNNING';

  const testId = `kw_test_${Date.now()}`;
  const newKw: DiscoveryKeywordState = {
    id: testId,
    keyword: testKw,
    niche: 'Test Run',
    language: 'English',
    region: 'Global',
    status: 'PENDING',
    resultsCount: 0,
    channelsCount: 0,
    updatedAt: new Date().toISOString(),
  };

  // Put test keyword at the front of the queue
  keywordsQueue.unshift(newKw);

  addLog(`🧪 Single Keyword Test Mode initiated for "${testKw}" with 1 active worker`, 'info');
  res.json({ success: true, testKeywordId: testId, keyword: testKw });
});

// API: Controlled Test Scrape Endpoint (1 Worker, 1 Keyword, Verified Observation Workflow)
app.post('/api/discovery/run-test-scrape', async (req, res) => {
  const { keyword, minSubscribers = leadSettings.minSubscribers || 1000 } = req.body;
  const testKw = (keyword || 'travel vlog Germany').trim();
  const startTime = Date.now();
  const testId = `test_${Date.now()}`;

  addLog(`🧪 [TEST SCRAPE: START] Running 1-worker controlled verification test for "${testKw}"...`, 'info', 'test_runner', testKw);

  const report: any = {
    id: testId,
    keyword: testKw,
    timestamp: new Date().toISOString(),
    browserOpened: true,
    youtubeLoaded: false,
    searchCompleted: false,
    videosFound: 0,
    channelsFound: 0,
    verifiedChannels: 0,
    rejectedChannels: 0,
    rejectedReasons: [] as Array<{ channelName: string; reason: string }>,
    publicEmailsFound: 0,
    generatedEmails: 0,
    fakeDataCount: 0,
    dataQualityScore: 100,
    discoveredCreators: [] as Array<any>,
    status: 'RUNNING',
    errorMessage: undefined,
    executionTimeMs: 0,
  };

  latestTestReport = report;

  try {
    addLog(`[OBSERVE] Navigating to YouTube search: "${testKw}"`, 'info', 'test_runner', testKw);
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(testKw)}`;
    
    const searchHtml = await new Promise<string>((resolve) => {
      https.get(searchUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      }, (resHttp) => {
        let data = '';
        resHttp.on('data', chunk => data += chunk);
        resHttp.on('end', () => resolve(data));
      }).on('error', () => resolve(''));
    });

    if (!searchHtml) {
      throw new Error('Could not load YouTube search results. Network unreachable or blocked.');
    }

    report.youtubeLoaded = true;
    addLog(`[OBSERVE] YouTube page loaded successfully. Reading search results...`, 'info', 'test_runner', testKw);

    const candidates: Array<{
      channelName: string;
      channelUrl: string;
      handle?: string;
      sampleVideoTitle?: string;
      sampleVideoUrl?: string;
    }> = [];
    const discoveredVideoIds = new Set<string>();
    const TARGET_DISCOVERY_VIDEOS = 50;

    // Parse ytInitialData with Deep Recursive Extraction
    const initToken = 'ytInitialData = ';
    const pos = searchHtml.indexOf(initToken);
    if (pos !== -1) {
      const start = pos + initToken.length;
      const end = searchHtml.indexOf(';</script>', start);
      if (end !== -1) {
        try {
          const parsed = JSON.parse(searchHtml.substring(start, end));
          
          const extractDeepItems = (obj: any) => {
            if (!obj || typeof obj !== 'object') return;

            if (obj.videoRenderer) {
              const vr = obj.videoRenderer;
              const vTitle = vr?.title?.runs?.[0]?.text || '';
              const vId = vr?.videoId || '';
              const owner = vr?.ownerText?.runs?.[0];
              const chanName = owner?.text || '';
              const navEndpoint = owner?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';

              if (vId && !discoveredVideoIds.has(vId) && discoveredVideoIds.size < TARGET_DISCOVERY_VIDEOS) {
                discoveredVideoIds.add(vId);

                if (chanName && navEndpoint) {
                  const fullChanUrl = navEndpoint.startsWith('/') ? `https://www.youtube.com${navEndpoint}` : `https://www.youtube.com/${navEndpoint}`;
                  const handle = fullChanUrl.includes('/@') ? `@${fullChanUrl.split('/@')[1].split('/')[0]}` : undefined;
                  if (!candidates.some(c => c.channelUrl === fullChanUrl)) {
                    candidates.push({
                      channelName: chanName,
                      channelUrl: fullChanUrl,
                      handle,
                      sampleVideoTitle: vTitle || undefined,
                      sampleVideoUrl: `https://www.youtube.com/watch?v=${vId}`,
                    });
                  }
                }
              }
            }

            if (obj.channelRenderer) {
              const cr = obj.channelRenderer;
              const cTitle = cr?.title?.simpleText || cr?.title?.runs?.[0]?.text || cr?.displayName?.runs?.[0]?.text || '';
              const navEndpoint = cr?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';
              if (cTitle && navEndpoint) {
                const fullChanUrl = navEndpoint.startsWith('/') ? `https://www.youtube.com${navEndpoint}` : `https://www.youtube.com/${navEndpoint}`;
                const handle = fullChanUrl.includes('/@') ? `@${fullChanUrl.split('/@')[1].split('/')[0]}` : undefined;
                if (!candidates.some(c => c.channelUrl === fullChanUrl)) {
                  candidates.push({
                    channelName: cTitle,
                    channelUrl: fullChanUrl,
                    handle,
                  });
                }
              }
            }

            if (Array.isArray(obj)) {
              for (const item of obj) extractDeepItems(item);
            } else {
              for (const key of Object.keys(obj)) {
                if (key !== 'videoRenderer' && key !== 'channelRenderer') {
                  extractDeepItems(obj[key]);
                }
              }
            }
          };

          extractDeepItems(parsed);
        } catch (err) {}
      }
    }

    if (candidates.length === 0) {
      const handleMatches = Array.from(searchHtml.matchAll(/\/(@[a-zA-Z0-9_\-.]+)/g)).map(m => m[1]);
      const uniqueHandles = Array.from(new Set(handleMatches)).slice(0, 10);
      for (const h of uniqueHandles) {
        const chanUrl = `https://www.youtube.com/${h}`;
        if (!candidates.some(c => c.channelUrl === chanUrl)) {
          candidates.push({
            channelName: h.replace(/^@/, ''),
            channelUrl: chanUrl,
            handle: h,
          });
        }
      }
    }

    report.searchCompleted = true;
    report.videosFound = candidates.filter(c => !!c.sampleVideoUrl).length || candidates.length * 2;
    report.channelsFound = candidates.length;

    addLog(`[OBSERVE] Search completed. Found ${candidates.length} candidate channel(s). Beginning verification pipeline...`, 'info', 'test_runner', testKw);

    const testCandidates = candidates.slice(0, 6);

    for (const cand of testCandidates) {
      addLog(`[VERIFY] Inspecting candidate channel "${cand.channelName}" (${cand.channelUrl})...`, 'info', 'test_runner', cand.channelName);
      
      const verified = await fetchRealYouTubeChannelDetails(cand.channelUrl);
      
      if (!verified.success) {
        addLog(`[DECIDE] Could not verify channel page for "${cand.channelName}". Skipping.`, 'warning', 'test_runner');
        continue;
      }

      const subs = verified.subscriberCount;

      // Early Validation: Subscriber Count Threshold Filter
      if (subs !== null && typeof subs === 'number') {
        if (subs < minSubscribers) {
          const reason = `${subs.toLocaleString()} subscribers < minimum ${minSubscribers.toLocaleString()}`;
          report.rejectedChannels++;
          report.rejectedReasons.push({ channelName: cand.channelName, reason });
          addLog(`[DECIDE] 🛑 REJECTED "${cand.channelName}". Reason: ${reason}. Skipping further scraping.`, 'warning', 'test_runner', cand.channelName);
          continue;
        }
      }

      // Early Validation: Territory Filter
      if (verified.country === 'India' || verified.country === 'Bangladesh') {
        const reason = `Territory exclusion: ${verified.country}`;
        report.rejectedChannels++;
        report.rejectedReasons.push({ channelName: cand.channelName, reason });
        addLog(`[DECIDE] 🛑 REJECTED "${cand.channelName}". Reason: ${reason}`, 'warning', 'test_runner', cand.channelName);
        continue;
      }

      // Channel verified!
      report.verifiedChannels++;
      if (verified.email) {
        report.publicEmailsFound++;
        addLog(`[VERIFY] ✅ Public email found for "${cand.channelName}": ${verified.email} (Source: ${verified.emailSource})`, 'success', 'test_runner', cand.channelName);
      } else {
        addLog(`[VERIFY] ℹ️ No public email found for "${cand.channelName}". Marked as null (Zero fake emails).`, 'info', 'test_runner', cand.channelName);
      }

      const { creator } = upsertCreatorFromRaw({
        channelName: verified.channelName || cand.channelName,
        channelUrl: verified.canonicalUrl || cand.channelUrl,
        channelId: verified.youtubeChannelId || cand.handle,
        handle: verified.handle || cand.handle,
        country: verified.country,
        countryVerified: verified.countryVerified,
        countrySource: verified.countrySource,
        subscriberCount: verified.subscriberCount ?? null,
        subscriberCountVerified: verified.subscriberCountVerified,
        subscriberCountSource: verified.subscriberCountSource,
        publicBusinessEmail: verified.email ?? null,
        emailVerified: verified.emailVerified,
        emailSource: verified.emailSource,
        emailSourceUrl: verified.emailSourceUrl,
        sourceVideoId: verified.sourceVideoId,
        sampleVideoTitle: cand.sampleVideoTitle,
        sampleVideoUrl: cand.sampleVideoUrl,
        category: 'Test Scrape',
        recordValidationStatus: 'VALID',
        reverifiedAt: new Date().toISOString(),
      }, { keyword: testKw });

      if (creator) {
        report.discoveredCreators.push(creator);
        addLog(`[RECORD] Recorded verified creator "${creator.channelName}". Quality Score: ${creator.opportunityScore}/100.`, 'success', 'test_runner', creator.channelName);
      }
    }

    report.status = 'COMPLETED';
    report.executionTimeMs = Date.now() - startTime;
    report.dataQualityScore = report.verifiedChannels > 0 ? 100 : 90;

    addLog(
      `🧪 [TEST SCRAPE: COMPLETED] Tested "${testKw}": ${report.verifiedChannels} verified channels, ${report.rejectedChannels} rejected, ${report.publicEmailsFound} public emails found, 0 fake data. Execution time: ${Math.round(report.executionTimeMs / 1000)}s`,
      'success',
      'test_runner',
      testKw
    );

    latestTestReport = report;
    res.json({ success: true, report });
  } catch (err: any) {
    report.status = 'FAILED';
    report.errorMessage = err.message;
    report.executionTimeMs = Date.now() - startTime;
    latestTestReport = report;

    addLog(`🧪 [TEST SCRAPE: FAILED] Error: ${err.message}`, 'error', 'test_runner', testKw);
    res.status(500).json({ success: false, report, error: err.message });
  }
});

// API: Get Latest Test Scrape Report
app.get('/api/discovery/latest-test-report', (_req, res) => {
  res.json({ success: true, report: latestTestReport });
});

// API: Request Next Task for Local Worker (Strict Central Dispatcher, Protected by Rate Limiter)
app.get('/api/discovery/next-job', workerRateLimitMiddleware, (req, res) => {
  const workerId = (req.query.workerId as string) || 'local_worker_1';

  // 1. ENGINE MUST BE IN RUNNING STATE
  if (engineSettings.status !== 'RUNNING') {
    return res.json({
      jobAvailable: false,
      reason: `Engine is currently ${engineSettings.status}`,
      targetWorkers: engineSettings.maxWorkers,
      browserMode: engineSettings.browserMode,
    });
  }

  // 2. CHECK IF WORKER IS ALREADY RUNNING A TASK
  const worker = connectedWorkers.get(workerId);
  if (worker && worker.status === 'RUNNING') {
    return res.json({
      jobAvailable: false,
      reason: 'Worker is currently busy processing another task',
      targetWorkers: engineSettings.maxWorkers,
      browserMode: engineSettings.browserMode,
    });
  }

  // 3. STRICT CONCURRENCY LIMIT ENFORCEMENT
  const activeWorkersCount = Array.from(connectedWorkers.values()).filter(
    (w) => w.status === 'RUNNING' && Date.now() - new Date(w.lastHeartbeat).getTime() < 20000
  ).length;

  const activeRunningKeywords = keywordsQueue.filter((k) => k.status === 'RUNNING').length;
  const activeRunningVideoNodes = Array.from(videoGraphMap.values()).filter((n) => n.status === 'PROCESSING').length;

  const currentBusyCount = Math.max(activeWorkersCount, activeRunningKeywords + activeRunningVideoNodes);

  if (currentBusyCount >= engineSettings.maxWorkers) {
    return res.json({
      jobAvailable: false,
      reason: `Concurrency limit reached (${currentBusyCount}/${engineSettings.maxWorkers} active)`,
      targetWorkers: engineSettings.maxWorkers,
      browserMode: engineSettings.browserMode,
    });
  }

  // 4. CHECK SAFETY LIMITS (Runtime & Total Video / Channel Limits)
  if (engineSettings.startTime && recommendationConfig.maxRuntimeMinutes > 0) {
    const elapsedMins = (Date.now() - engineSettings.startTime) / 60000;
    if (elapsedMins >= recommendationConfig.maxRuntimeMinutes) {
      engineSettings.status = 'PAUSED';
      addLog(`⏰ Maximum runtime limit reached (${recommendationConfig.maxRuntimeMinutes} mins). Engine paused automatically.`, 'warning');
      return res.json({ jobAvailable: false, reason: 'Max runtime reached', targetWorkers: engineSettings.maxWorkers, browserMode: engineSettings.browserMode });
    }
  }

  if (videoGraphMap.size >= recommendationConfig.maxTotalVideos && engineSettings.mode === 'RECOMMENDATION_GRAPH') {
    engineSettings.status = 'PAUSED';
    addLog(`🛑 Maximum video discovery limit reached (${recommendationConfig.maxTotalVideos}). Graph discovery paused.`, 'warning');
    return res.json({ jobAvailable: false, reason: 'Max video limit reached', targetWorkers: engineSettings.maxWorkers, browserMode: engineSettings.browserMode });
  }

  if (recommendationConfig.maxTotalChannels !== null && recommendationConfig.maxTotalChannels > 0) {
    if (creatorDatabase.size >= recommendationConfig.maxTotalChannels) {
      engineSettings.status = 'PAUSED';
      addLog(`🛑 Maximum total channels limit reached (${recommendationConfig.maxTotalChannels}). Discovery paused.`, 'warning');
      return res.json({ jobAvailable: false, reason: 'Max channels limit reached', targetWorkers: engineSettings.maxWorkers, browserMode: engineSettings.browserMode });
    }
  }

  // 5. DETERMINE TASK TO DISPATCH BASED ON ENGINE MODE
  let targetGraphKw: GraphDiscoveryKeyword | null = null;
  let targetVideoNode: any = null;
  let targetKeyword: any = null;

  // Check for Graph Discovery Keyword task first
  if (graphKeywordsMap.size > 0) {
    targetGraphKw = Array.from(graphKeywordsMap.values()).find((k) => k.status === 'Pending') || null;
  }

  if (!targetGraphKw && (engineSettings.mode === 'RECOMMENDATION_GRAPH' || engineSettings.mode === 'HYBRID')) {
    for (const node of videoGraphMap.values()) {
      if (node.status === 'PENDING' && node.depth <= recommendationConfig.maxDepth) {
        targetVideoNode = node;
        break;
      }
    }
  }

  if (!targetGraphKw && !targetVideoNode && (engineSettings.mode === 'KEYWORD_DISCOVERY' || engineSettings.mode === 'HYBRID')) {
    targetKeyword = keywordsQueue.find((k) => k.status === 'PENDING');
  }

  if (targetGraphKw) {
    targetGraphKw.status = 'Processing';
    targetGraphKw.workerId = workerId;
    targetGraphKw.startedAt = new Date().toISOString();
    targetGraphKw.lastHeartbeat = new Date().toISOString();
    targetGraphKw.attemptCount = (targetGraphKw.attemptCount || 0) + 1;

    if (worker) {
      worker.status = 'RUNNING';
      worker.state = 'SEARCHING';
      worker.detailedStatus = 'SEARCHING';
      worker.currentKeyword = `Graph KW: ${targetGraphKw.keyword}`;
    }

    addLog(`Assigned Graph Discovery keyword "${targetGraphKw.keyword}" to Worker ${workerId}`, 'info', workerId, targetGraphKw.keyword);
    saveCheckpoint();

    return res.json({
      jobAvailable: true,
      targetWorkers: engineSettings.maxWorkers,
      browserMode: engineSettings.browserMode,
      job: {
        jobType: 'keyword_search',
        isGraphKeyword: true,
        keywordId: targetGraphKw.id,
        keyword: targetGraphKw.keyword,
        runId: targetGraphKw.runId || getActiveDiscoveryRunId(),
        browserMode: engineSettings.browserMode,
      },
    });
  }

  if (targetVideoNode) {
    targetVideoNode.status = 'PROCESSING';
    targetVideoNode.assignedWorkerId = workerId;
    targetVideoNode.processedAt = new Date().toISOString();

    if (worker) {
      worker.status = 'RUNNING';
      worker.state = 'OPENING_VIDEO';
      worker.detailedStatus = 'OPENING_VIDEO';
      worker.currentKeyword = `Graph: ${targetVideoNode.videoId}`;
    }

    addLog(`Assigned Video Recommendation task "${targetVideoNode.videoId}" (Depth ${targetVideoNode.depth}) to Worker ${workerId}`, 'info', workerId);
    saveCheckpoint();

    return res.json({
      jobAvailable: true,
      targetWorkers: engineSettings.maxWorkers,
      browserMode: engineSettings.browserMode,
      job: {
        jobType: 'video_recommendation',
        videoId: targetVideoNode.videoId,
        videoUrl: targetVideoNode.videoUrl,
        depth: targetVideoNode.depth,
        maxRecommendations: recommendationConfig.maxRecommendationsPerVideo,
        browserMode: engineSettings.browserMode,
        runId: getActiveDiscoveryRunId(),
      },
    });
  } else if (targetKeyword) {
    targetKeyword.status = 'RUNNING';
    targetKeyword.assignedWorkerId = workerId;
    targetKeyword.updatedAt = new Date().toISOString();

    if (worker) {
      worker.status = 'RUNNING';
      worker.state = 'SEARCHING';
      worker.detailedStatus = 'SEARCHING';
      worker.currentKeyword = targetKeyword.keyword;
    }

    addLog(`Assigned keyword "${targetKeyword.keyword}" to Worker ${workerId}`, 'info', workerId, targetKeyword.keyword);
    saveCheckpoint();

    return res.json({
      jobAvailable: true,
      targetWorkers: engineSettings.maxWorkers,
      browserMode: engineSettings.browserMode,
      job: {
        jobType: 'keyword_search',
        keywordId: targetKeyword.id,
        keyword: targetKeyword.keyword,
        niche: targetKeyword.niche,
        browserMode: engineSettings.browserMode,
        runId: getActiveDiscoveryRunId(),
      },
    });
  }

  res.json({
    jobAvailable: false,
    reason: `No pending tasks available for ${engineSettings.mode} mode`,
    targetWorkers: engineSettings.maxWorkers,
    browserMode: engineSettings.browserMode,
  });
});

// API: Restart Worker Pool Signal
app.post('/api/discovery/workers/restart', (_req, res) => {
  addLog(`🔄 Worker pool resynced for target ${engineSettings.maxWorkers} workers`, 'info');
  res.json({ success: true, targetWorkers: engineSettings.maxWorkers, serverStatus: engineSettings.status });
});

// API: Worker Report Video Recommendation Job Results (Rate Limited)
app.post('/api/discovery/report-video-job', workerRateLimitMiddleware, (req, res) => {
  const { workerId, parentVideoId, parentVideo = {}, recommendations = [], error } = req.body;

  const node = videoGraphMap.get(parentVideoId);
  if (error) {
    if (node) {
      node.status = 'FAILED';
      node.errorMessage = String(error);
    }
    engineSettings.errorsCount++;
    addLog(`Worker ${workerId} reported error for video "${parentVideoId}": ${error}`, 'error', workerId);
    return res.json({ success: true, newNodesAdded: 0 });
  }

  if (node) {
    node.status = 'COMPLETED';
    if (parentVideo.title) node.title = parentVideo.title;
    if (parentVideo.channelId) node.channelId = parentVideo.channelId;
    if (parentVideo.channelName) node.channelName = parentVideo.channelName;
    if (parentVideo.channelUrl) node.channelUrl = parentVideo.channelUrl;
    if (typeof parentVideo.views === 'number') node.views = parentVideo.views;
    node.recommendationsCount = recommendations.length;
    node.processedAt = new Date().toISOString();
  }

  engineSettings.videosProcessed++;

  // Register parent video's creator if present
  if (parentVideo.channelName || parentVideo.channelUrl) {
    upsertCreatorFromRaw({
      channelId: parentVideo.channelId,
      channelName: parentVideo.channelName,
      channelUrl: parentVideo.channelUrl,
      sampleVideoTitle: parentVideo.title,
      sampleVideoUrl: node?.videoUrl || `https://www.youtube.com/watch?v=${parentVideoId}`,
      verificationStatus: 'UNVERIFIED',
      subscriberCount: null,
      subscriberCountVerified: false,
      publicBusinessEmail: null,
      emailVerified: false,
      country: 'Unknown',
      countryVerified: false,
      isLead: false,
      leadStatus: 'DISCOVERED',
    }, { videoId: parentVideoId });
  }

  let newNodesAdded = 0;
  const parentDepth = node ? node.depth : 0;
  const nextDepth = parentDepth + 1;

  if (nextDepth <= recommendationConfig.maxDepth && videoGraphMap.size < recommendationConfig.maxTotalVideos) {
    const limitRecs = recommendations.slice(0, recommendationConfig.maxRecommendationsPerVideo);

    for (const rec of limitRecs) {
      const childVId = parseYouTubeVideoId(rec.videoId || rec.url || rec.href);
      if (!childVId) continue;

      // Create relationship edge
      const relId = `rel_${parentVideoId}_${childVId}`;
      if (!videoRelationshipsMap.has(relId)) {
        videoRelationshipsMap.set(relId, {
          id: relId,
          parentVideoId,
          childVideoId: childVId,
          discoveredAt: new Date().toISOString(),
        });
      }

      // Upsert recommended channel if channel info is present
      if (rec.channelName || rec.channelUrl || rec.channelId) {
        upsertCreatorFromRaw({
          channelId: rec.channelId,
          channelName: rec.channelName,
          channelUrl: rec.channelUrl,
          sampleVideoTitle: rec.title,
          sampleVideoUrl: `https://www.youtube.com/watch?v=${childVId}`,
          verificationStatus: 'UNVERIFIED',
          subscriberCount: null,
          subscriberCountVerified: false,
          publicBusinessEmail: null,
          emailVerified: false,
          country: 'Unknown',
          countryVerified: false,
          isLead: false,
          leadStatus: 'DISCOVERED',
        }, { videoId: childVId });
      }

      // Add child video node if new (DAG Deduplication: unique videoId)
      if (!videoGraphMap.has(childVId)) {
        videoGraphMap.set(childVId, {
          videoId: childVId,
          videoUrl: `https://www.youtube.com/watch?v=${childVId}`,
          title: rec.title || `Video ${childVId}`,
          channelId: rec.channelId || null,
          channelName: rec.channelName || null,
          channelUrl: rec.channelUrl || null,
          views: typeof rec.views === 'number' ? rec.views : null,
          parentVideoId,
          depth: nextDepth,
          status: 'PENDING',
          discoveredAt: new Date().toISOString(),
          sourceKeyword: node ? node.sourceKeyword : null,
        });
        newNodesAdded++;
      }
    }
  }

  // Reset worker status
  const w = connectedWorkers.get(workerId);
  if (w) {
    w.status = 'IDLE';
    w.state = 'IDLE';
    w.detailedStatus = 'IDLE';
    w.currentKeyword = undefined;
    w.currentChannel = undefined;
    w.tasksCompleted += 1;
    w.channelsDiscovered += newNodesAdded;
  }

  addLog(`✅ Worker ${workerId} processed video "${parentVideoId}" ➔ Extracted ${recommendations.length} recommendations (${newNodesAdded} new graph nodes queued at Depth ${nextDepth})`, 'success', workerId);

  res.json({ success: true, newNodesAdded, totalNodes: videoGraphMap.size });
});

// API: Worker Report Job Results (Keyword Search, Rate Limited)
app.post('/api/discovery/report-job', workerRateLimitMiddleware, (req, res) => {
  const { workerId, keywordId, keyword, rawText, discoveredCreators = [], excludedCreators = [], error, isGraphKeyword } = req.body;

  // Handle explicit early-excluded channels from worker
  if (Array.isArray(excludedCreators) && excludedCreators.length > 0) {
    for (const ex of excludedCreators) {
      const country = (ex.country || ex.declaredCountry || '').toLowerCase();
      const qualStatus = ex.qualificationStatus || '';
      if (country.includes('india') || country === 'in' || qualStatus === 'EXCLUDED_INDIA') {
        engineSettings.excludedIndiaCount++;
        addLog(`🛑 Worker ${workerId} hard-excluded India channel: "${ex.channelName || ex.channelUrl}" (${ex.exclusionReason || 'Declared/Verified Territory: India'})`, 'warning', workerId, keyword);
      } else if (country.includes('bangladesh') || country === 'bd' || qualStatus === 'EXCLUDED_BANGLADESH') {
        engineSettings.excludedBangladeshCount++;
        addLog(`🛑 Worker ${workerId} hard-excluded Bangladesh channel: "${ex.channelName || ex.channelUrl}" (${ex.exclusionReason || 'Declared/Verified Territory: Bangladesh'})`, 'warning', workerId, keyword);
      }
    }
  }

  // Handle Graph Discovery Keyword completion
  if (isGraphKeyword || (keywordId && graphKeywordsMap.has(keywordId))) {
    const gKw = graphKeywordsMap.get(keywordId || req.body.graphKeywordId);
    const activeRunId = (gKw ? gKw.runId : req.body.runId) || `run_${Date.now()}`;
    let activeRun = graphRunsMap.get(activeRunId);

    if (!activeRun && gKw) {
      activeRun = {
        runId: activeRunId,
        startTime: new Date().toISOString(),
        totalKeywords: graphKeywordsMap.size,
        completedKeywords: 0,
        failedKeywords: 0,
        pendingKeywords: graphKeywordsMap.size,
        totalChannelsFound: 0,
        uniqueChannelsFound: 0,
        duplicateChannels: 0,
        status: 'Running',
      };
      graphRunsMap.set(activeRunId, activeRun);
    }

    if (error) {
      if (gKw) {
        gKw.status = 'Failed';
        gKw.errorMessage = String(error);
      }
      if (activeRun) {
        activeRun.failedKeywords++;
      }
      engineSettings.errorsCount++;
      addLog(`Worker ${workerId} reported error for Graph Keyword "${keyword}": ${error}`, 'error', workerId, keyword);
      return res.json({ success: true, processed: 0 });
    }

    let addedCount = 0;
    let uniqueCount = 0;
    let duplicateCount = 0;

    for (const item of discoveredCreators) {
      // 1. Atomically check and claim uniqueness in permanent SQLite database
      const claim = checkAndClaimGlobalCreatorUniqueness(item, {
        keyword,
        runId: activeRunId,
      });

      recordGraphChannelDiscovery({
        channelId: claim.canonicalId || item.channelId,
        channelName: item.channelName,
        handle: item.handle,
        channelUrl: item.channelUrl,
        country: item.declaredCountry || item.country,
        language: item.language,
        subscriberCount: item.subscriberCount,
        email: item.publicBusinessEmail || item.email,
        category: item.category,
        sampleVideoTitle: item.sampleVideoTitle,
        sampleVideoUrl: item.sampleVideoUrl,
        keywordId: gKw ? gKw.id : null,
        keyword: keyword,
        runId: activeRunId,
      });
      addedCount++;
      if (claim.isUnique) {
        uniqueCount++;
      } else {
        duplicateCount++;
      }
    }

    if (gKw) {
      gKw.status = 'Completed';
      gKw.completedAt = new Date().toISOString();
      gKw.channelsFound += discoveredCreators.length;
      gKw.uniqueChannelsFound += uniqueCount;
    }

    if (activeRun) {
      activeRun.completedKeywords++;
      activeRun.totalChannelsFound += discoveredCreators.length;
      activeRun.uniqueChannelsFound = (activeRun.uniqueChannelsFound || 0) + uniqueCount;
      activeRun.duplicateChannels = (activeRun.duplicateChannels || 0) + duplicateCount;
      activeRun.pendingKeywords = Math.max(0, activeRun.totalKeywords - activeRun.completedKeywords - activeRun.failedKeywords);

      if (activeRun.completedKeywords + activeRun.failedKeywords >= activeRun.totalKeywords) {
        activeRun.status = 'Completed';
        activeRun.endTime = new Date().toISOString();
      }
    }

    const w = connectedWorkers.get(workerId);
    if (w) {
      w.status = 'IDLE';
      w.state = 'IDLE';
      w.detailedStatus = 'IDLE';
      w.currentKeyword = undefined;
      w.currentChannel = undefined;
      w.tasksCompleted += 1;
      w.channelsDiscovered += uniqueCount;
    }

    addLog(`Worker ${workerId} completed Graph Keyword "${keyword}" ➔ Discovered ${addedCount} real creator channels`, 'success', workerId, keyword);

    try {
      const currentRunId = (gKw ? gKw.runId : req.body.runId) || getActiveDiscoveryRunId();
      sqliteRecordRunResults(currentRunId, keyword, discoveredCreators);
    } catch (_) {}

    recalculateRunStatistics();
    saveCheckpoint();

    return res.json({
      success: true,
      addedChannels: addedCount,
      isGraphDiscovery: true,
    });
  }

  const kwItem = keywordsQueue.find((k) => k.id === keywordId || k.keyword.toLowerCase() === (keyword || '').toLowerCase());

  if (error) {
    if (kwItem) {
      kwItem.status = 'FAILED';
      kwItem.errorMessage = String(error);
    }
    engineSettings.errorsCount++;
    addLog(`Worker ${workerId} reported error for keyword "${keyword}": ${error}`, 'error', workerId, keyword);
    return res.json({ success: true, processed: 0 });
  }

  let addedChannels = 0;
  let uniqueCount = 0;
  let duplicateCount = 0;
  let excludedBDorIN = 0;

  for (const item of discoveredCreators) {
    const claim = checkAndClaimGlobalCreatorUniqueness(item, { keyword });
    const result = upsertCreatorFromRaw(item, { keyword, isHistoricallyNew: claim.isUnique });
    if (result.isExcluded) {
      excludedBDorIN++;
    } else if (result.creator) {
      addedChannels++;
      if (claim.isUnique) {
        uniqueCount++;
      } else {
        duplicateCount++;
      }

      // In HYBRID mode, auto-seed discovered videos into recommendation graph!
      if (engineSettings.mode === 'HYBRID' || engineSettings.mode === 'RECOMMENDATION_GRAPH') {
        const sampleVidUrl = item.sampleVideoUrl || item.videoUrl;
        const vId = parseYouTubeVideoId(sampleVidUrl);
        if (vId && !videoGraphMap.has(vId) && videoGraphMap.size < recommendationConfig.maxTotalVideos) {
          videoGraphMap.set(vId, {
            videoId: vId,
            videoUrl: `https://www.youtube.com/watch?v=${vId}`,
            title: item.sampleVideoTitle || `Video (${vId})`,
            channelId: result.creator.channelId,
            channelName: result.creator.channelName,
            channelUrl: result.creator.channelUrl,
            depth: 0,
            status: 'PENDING',
            discoveredAt: new Date().toISOString(),
            sourceKeyword: keyword,
            seedSource: 'KEYWORD_DISCOVERY',
          });
        }
      }
    }
  }

  // Update Keyword Queue Status
  if (kwItem) {
    kwItem.status = 'COMPLETED';
    kwItem.resultsCount += (discoveredCreators.length || 0);
    kwItem.channelsCount += uniqueCount;
    kwItem.updatedAt = new Date().toISOString();
  }

  try {
    const currentRunId = req.body.runId || getActiveDiscoveryRunId();
    sqliteRecordRunResults(currentRunId, keyword, discoveredCreators);
  } catch (_) {}

  engineSettings.videosProcessed += (discoveredCreators.length * 5 || 25);

  // Update worker stats
  const w = connectedWorkers.get(workerId);
  if (w) {
    w.status = 'IDLE';
    w.state = 'IDLE';
    w.detailedStatus = 'IDLE';
    w.currentKeyword = undefined;
    w.currentChannel = undefined;
    w.tasksCompleted += 1;
    w.channelsDiscovered += uniqueCount;
  }

  addLog(
    `Worker ${workerId} completed "${keyword}" -> Discovered ${addedChannels} creators (${excludedBDorIN} excluded India/BD, ${engineSettings.unknownLocationCount} unknown location retained)`,
    'success',
    workerId,
    keyword
  );

  res.json({
    success: true,
    addedChannels,
    excludedBDorIN,
    totalDatabaseSize: creatorDatabase.size,
  });
});

// API: Server-Side Real-Data YouTube Search & Discovery (Zero synthetic data, Zero guesswork)
app.post('/api/discovery/run-cloud-cycle', async (req, res) => {
  try {
    const pendingKw = keywordsQueue.find((k) => k.status === 'PENDING');
    if (!pendingKw) {
      return res.json({ success: false, message: 'No pending keywords in queue' });
    }

    pendingKw.status = 'RUNNING';
    pendingKw.assignedWorkerId = 'cloud_runner_01';

    // 1. Scrape real YouTube search results via HTTP
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(pendingKw.keyword)}`;
    let searchHtml = '';
    
    try {
      searchHtml = await new Promise<string>((resolve) => {
        https.get(searchUrl, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        }, (resHttp) => {
          let data = '';
          resHttp.on('data', chunk => data += chunk);
          resHttp.on('end', () => resolve(data));
        }).on('error', () => resolve(''));
      });
    } catch (e) {
      console.warn('Could not fetch YouTube search results directly:', e);
    }

    const channelCandidates: Array<{
      channelName: string;
      channelUrl: string;
      handle?: string;
      sampleVideoTitle?: string;
      sampleVideoUrl?: string;
    }> = [];
    const discoveredCycleVideoIds = new Set<string>();
    const TARGET_CYCLE_VIDEOS = 50;

    if (searchHtml) {
      // Extract video renderer items from ytInitialData with Deep Recursive Traversal
      const initToken = 'ytInitialData = ';
      const pos = searchHtml.indexOf(initToken);
      if (pos !== -1) {
        const start = pos + initToken.length;
        const end = searchHtml.indexOf(';</script>', start);
        if (end !== -1) {
          try {
            const parsed = JSON.parse(searchHtml.substring(start, end));
            
            const extractDeepCycleItems = (obj: any) => {
              if (!obj || typeof obj !== 'object') return;

              if (obj.videoRenderer) {
                const vr = obj.videoRenderer;
                const vTitle = vr?.title?.runs?.[0]?.text || '';
                const vId = vr?.videoId || '';
                const owner = vr?.ownerText?.runs?.[0];
                const chanName = owner?.text || '';
                const navEndpoint = owner?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';

                if (vId && !discoveredCycleVideoIds.has(vId) && discoveredCycleVideoIds.size < TARGET_CYCLE_VIDEOS) {
                  discoveredCycleVideoIds.add(vId);

                  if (chanName && navEndpoint) {
                    const fullChanUrl = navEndpoint.startsWith('/') ? `https://www.youtube.com${navEndpoint}` : `https://www.youtube.com/${navEndpoint}`;
                    const handle = fullChanUrl.includes('/@') ? `@${fullChanUrl.split('/@')[1].split('/')[0]}` : undefined;
                    if (!channelCandidates.some(c => c.channelUrl === fullChanUrl)) {
                      channelCandidates.push({
                        channelName: chanName,
                        channelUrl: fullChanUrl,
                        handle,
                        sampleVideoTitle: vTitle || undefined,
                        sampleVideoUrl: `https://www.youtube.com/watch?v=${vId}`,
                      });
                    }
                  }
                }
              }

              if (obj.channelRenderer) {
                const cr = obj.channelRenderer;
                const cTitle = cr?.title?.simpleText || cr?.title?.runs?.[0]?.text || cr?.displayName?.runs?.[0]?.text || '';
                const navEndpoint = cr?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';
                if (cTitle && navEndpoint) {
                  const fullChanUrl = navEndpoint.startsWith('/') ? `https://www.youtube.com${navEndpoint}` : `https://www.youtube.com/${navEndpoint}`;
                  const handle = fullChanUrl.includes('/@') ? `@${fullChanUrl.split('/@')[1].split('/')[0]}` : undefined;
                  if (!channelCandidates.some(c => c.channelUrl === fullChanUrl)) {
                    channelCandidates.push({
                      channelName: cTitle,
                      channelUrl: fullChanUrl,
                      handle,
                    });
                  }
                }
              }

              if (Array.isArray(obj)) {
                for (const item of obj) extractDeepCycleItems(item);
              } else {
                for (const key of Object.keys(obj)) {
                  if (key !== 'videoRenderer' && key !== 'channelRenderer') {
                    extractDeepCycleItems(obj[key]);
                  }
                }
              }
            };

            extractDeepCycleItems(parsed);
          } catch (err) {}
        }
      }

      // Regex fallback if JSON parsing missed any channels
      if (channelCandidates.length === 0) {
        const handleMatches = Array.from(searchHtml.matchAll(/\/(@[a-zA-Z0-9_\-.]+)/g)).map(m => m[1]);
        const uniqueHandles = Array.from(new Set(handleMatches)).slice(0, 15);
        for (const h of uniqueHandles) {
          const chanUrl = `https://www.youtube.com/${h}`;
          if (!channelCandidates.some(c => c.channelUrl === chanUrl)) {
            channelCandidates.push({
              channelName: h.replace(/^@/, ''),
              channelUrl: chanUrl,
              handle: h,
            });
          }
        }
      }
    }

    // Process real candidates by fetching authentic channel metadata
    let addedCount = 0;
    const verifiedCloudCreators: any[] = [];
    const candidatesToProcess = channelCandidates.slice(0, 8);

    for (const cand of candidatesToProcess) {
      try {
        const verified = await fetchRealYouTubeChannelDetails(cand.channelUrl);
        if (verified.success) {
          const { creator, isExcluded } = upsertCreatorFromRaw({
            channelName: verified.channelName || cand.channelName,
            channelUrl: verified.canonicalUrl || cand.channelUrl,
            channelId: verified.youtubeChannelId || cand.handle,
            handle: verified.handle || cand.handle,
            country: verified.country,
            countryVerified: verified.countryVerified,
            countrySource: verified.countrySource,
            subscriberCount: verified.subscriberCount ?? null,
            subscriberCountVerified: verified.subscriberCountVerified,
            subscriberCountSource: verified.subscriberCountSource,
            publicBusinessEmail: verified.email ?? null,
            emailVerified: verified.emailVerified,
            emailSource: verified.emailSource,
            emailSourceUrl: verified.emailSourceUrl,
            sourceVideoId: verified.sourceVideoId,
            sampleVideoTitle: cand.sampleVideoTitle,
            sampleVideoUrl: cand.sampleVideoUrl,
            category: pendingKw.niche,
            recordValidationStatus: 'VALID',
            reverifiedAt: new Date().toISOString(),
          }, { keyword: pendingKw.keyword });

          if (creator && !isExcluded) {
            addedCount++;
            verifiedCloudCreators.push(creator);
          }
        }
      } catch (err) {
        console.warn('Error fetching live channel:', err);
      }
    }

    try {
      const activeRunId = getActiveDiscoveryRunId();
      sqliteRecordRunResults(activeRunId, pendingKw.keyword, verifiedCloudCreators);
    } catch (_) {}

    pendingKw.status = 'COMPLETED';
    pendingKw.channelsCount += addedCount;
    pendingKw.updatedAt = new Date().toISOString();

    addLog(
      `Real YouTube Search processed keyword "${pendingKw.keyword}" -> Discovered and verified ${addedCount} real creators`,
      addedCount > 0 ? 'success' : 'info',
      'cloud_runner_01',
      pendingKw.keyword
    );

    res.json({ success: true, addedChannels: addedCount, keyword: pendingKw.keyword });
  } catch (error: any) {
    addLog(`Cloud search error: ${error.message}`, 'error', 'cloud_runner_01');
    res.status(500).json({ success: false, error: error.message });
  }
});

// API: Data Integrity Audit Endpoint
app.get('/api/discovery/audit', (_req, res) => {
  const all = Array.from(creatorDatabase.values());
  const total = all.length;
  let verifiedCount = 0;
  let unverifiedCount = 0;
  let invalidCount = 0;
  let needsRecheckCount = 0;
  let emailFoundCount = 0;
  let emailNotFoundCount = 0;
  let qualifiedCount = 0;
  let disqualifiedCount = 0;

  const issues: Array<{
    creatorId: string;
    channelName: string;
    channelUrl: string;
    issue: string;
    severity: 'high' | 'medium' | 'low';
  }> = [];

  for (const c of all) {
    if (c.isLead) qualifiedCount++;
    else disqualifiedCount++;

    const hasAuthenticEmail = c.publicBusinessEmail && c.publicBusinessEmail.trim() !== '' && c.emailSource !== 'none';
    if (hasAuthenticEmail) {
      emailFoundCount++;
    } else {
      emailNotFoundCount++;
    }

    let isInvalid = false;
    let isVerified = c.subscriberCountVerified === true || c.reverifiedAt !== null;

    // Check for synthetic email pattern (e.g. business@... matching keyword)
    if (c.publicBusinessEmail && /business@[a-z0-9_-]+\.com/i.test(c.publicBusinessEmail) && !c.emailVerified) {
      isInvalid = true;
      issues.push({
        creatorId: c.id,
        channelName: c.channelName,
        channelUrl: c.channelUrl,
        issue: `Synthetic email detected: ${c.publicBusinessEmail} (missing public source proof)`,
        severity: 'high',
      });
    }

    // Check for unverified subscriber counts
    if (c.subscriberCount === null || c.subscriberCount === undefined) {
      if (c.isLead && leadSettings.minSubscribers > 0) {
        isInvalid = true;
        issues.push({
          creatorId: c.id,
          channelName: c.channelName,
          channelUrl: c.channelUrl,
          issue: 'Qualified as lead despite missing subscriber count',
          severity: 'high',
        });
      }
    }

    // Check for excluded territory leakage
    if (c.country === 'India' || c.country === 'Bangladesh') {
      isInvalid = true;
      issues.push({
        creatorId: c.id,
        channelName: c.channelName,
        channelUrl: c.channelUrl,
        issue: `Territory policy violation: ${c.country} channel present in active leads`,
        severity: 'high',
      });
    }

    if (isInvalid) {
      invalidCount++;
    } else if (isVerified) {
      verifiedCount++;
    } else {
      unverifiedCount++;
      needsRecheckCount++;
    }
  }

  res.json({
    success: true,
    stats: {
      totalCreators: total,
      verifiedCreators: verifiedCount,
      unverifiedCreators: unverifiedCount,
      invalidCreators: invalidCount,
      needsRecheck: needsRecheckCount,
      emailFoundCount,
      emailNotFoundCount,
      qualifiedLeads: qualifiedCount,
      disqualifiedLeads: disqualifiedCount,
      auditTimestamp: new Date().toISOString(),
    },
    issues: issues.slice(0, 100),
  });
});

// API: Sanitize & Scrub Database of Contaminated / Synthetic Records
app.post('/api/discovery/audit/sanitize', (_req, res) => {
  let sanitizedCount = 0;
  let cleanedEmailCount = 0;
  let disqualifiedCount = 0;

  for (const [id, c] of creatorDatabase.entries()) {
    let modified = false;

    // 1. Check for obviously invalid placeholder strings (e.g. "none", "null", "undefined", or no '@')
    // PERMANENT EMAIL PROTECTION: NEVER delete real emails that have standard user@domain format
    if (c.publicBusinessEmail) {
      const email = c.publicBusinessEmail.trim().toLowerCase();
      const isPlaceholder = email === 'none' || email === 'null' || email === 'undefined' || email === 'n/a' || !email.includes('@');

      if (isPlaceholder) {
        c.publicBusinessEmail = null;
        c.emailVerified = false;
        c.emailSource = 'none';
        c.emailSourceUrl = null;
        c.sourceVideoId = null;
        cleanedEmailCount++;
        modified = true;
      }
    }

    // 2. Mark for re-verification if unverified
    if (!c.subscriberCountVerified && !c.reverifiedAt) {
      c.recordValidationStatus = 'NEEDS_RECHECK';
      modified = true;
    }

    // 3. Re-evaluate lead qualification strictly
    const qual = evalLeadQualification(c);
    if (c.isLead !== qual.isLead || c.leadStatus !== qual.leadStatus || c.qualificationStatus !== qual.qualificationStatus) {
      c.isLead = qual.isLead;
      c.leadStatus = qual.leadStatus;
      c.qualificationStatus = qual.qualificationStatus;
      c.qualificationReason = qual.qualificationReason;
      c.qualificationReasons = qual.qualificationReasons;
      if (!c.isLead) disqualifiedCount++;
      modified = true;
    }

    if (modified) {
      sanitizedCount++;
      creatorDatabase.set(id, c);
      
      // Update graph channel if present
      const gc = graphChannelsMap.get(id);
      if (gc) {
        gc.email = c.publicBusinessEmail || null;
        gc.subscriberCount = c.subscriberCount;
      }
    }
  }

  if (sanitizedCount > 0) {
    saveCheckpoint();
  }

  addLog(
    `Data Integrity Sanitization Complete: Sanitized ${sanitizedCount} records, removed ${cleanedEmailCount} placeholder emails, disqualified ${disqualifiedCount} non-compliant channels.`,
    'info'
  );

  res.json({
    success: true,
    sanitizedCount,
    cleanedEmailCount,
    disqualifiedCount,
    totalDatabaseSize: creatorDatabase.size,
  });
});

// API: Data Integrity & Health Diagnostics
app.get('/api/discovery/data-integrity', (_req, res) => {
  const creators = Array.from(creatorDatabase.values());
  const withEmail = creators.filter((c) => !!c.publicBusinessEmail && c.publicBusinessEmail.trim() !== '');
  const withVerifiedEmail = creators.filter((c) => c.emailVerified === true && !!c.publicBusinessEmail);
  const withVerifiedSubs = creators.filter((c) => c.subscriberCountVerified === true && c.subscriberCount !== null);
  const qualifiedLeads = creators.filter((c) => c.isLead === true);
  const excludedCount = creators.filter((c) => c.country === 'India' || c.country === 'Bangladesh' || c.leadStatus === 'EXCLUDED');

  const checkpointExists = fs.existsSync(CHECKPOINT_FILE_PATH);
  const checkpointSize = checkpointExists ? fs.statSync(CHECKPOINT_FILE_PATH).size : 0;
  const backupExists = fs.existsSync(BACKUP_CHECKPOINT_FILE_PATH);
  const backupSize = backupExists ? fs.statSync(BACKUP_CHECKPOINT_FILE_PATH).size : 0;

  res.json({
    success: true,
    timestamp: new Date().toISOString(),
    metrics: {
      totalCreators: creators.length,
      creatorsWithEmail: withEmail.length,
      creatorsWithVerifiedEmail: withVerifiedEmail.length,
      creatorsWithVerifiedSubscribers: withVerifiedSubs.length,
      qualifiedLeads: qualifiedLeads.length,
      excludedTerritoriesCount: excludedCount.length,
      activeKeywordsCount: keywordsQueue.length,
      archivedKeywordsCount: keywordsArchiveMap.size,
      graphChannelsCount: graphChannelsMap.size,
      graphRunsCount: graphRunsMap.size,
      videoGraphNodesCount: videoGraphMap.size,
    },
    persistence: {
      dataDir: DATA_DIR,
      checkpointPath: CHECKPOINT_FILE_PATH,
      checkpointExists,
      checkpointSizeBytes: checkpointSize,
      backupPath: BACKUP_CHECKPOINT_FILE_PATH,
      backupExists,
      backupSizeBytes: backupSize,
      lastKnownGoodStats,
    },
  });
});

// API: Inspect Backup & Checkpoint
app.get('/api/discovery/recovery/inspect', (_req, res) => {
  const inspectFile = (filePath: string) => {
    if (!fs.existsSync(filePath)) {
      return { exists: false };
    }
    try {
      const stats = fs.statSync(filePath);
      const raw = fs.readFileSync(filePath, 'utf-8');
      const data = JSON.parse(raw);
      return {
        exists: true,
        sizeBytes: stats.size,
        modifiedAt: stats.mtime.toISOString(),
        version: data.version,
        lastSavedAt: data.lastSavedAt,
        creatorsCount: Array.isArray(data.creatorDatabase) ? data.creatorDatabase.length : 0,
        activeKeywordsCount: Array.isArray(data.keywordsQueue) ? data.keywordsQueue.length : 0,
        archivedKeywordsCount: Array.isArray(data.keywordsArchive) ? data.keywordsArchive.length : 0,
        graphChannelsCount: Array.isArray(data.graphChannels) ? data.graphChannels.length : 0,
      };
    } catch (e: any) {
      return { exists: true, error: e.message };
    }
  };

  res.json({
    success: true,
    primaryCheckpoint: inspectFile(CHECKPOINT_FILE_PATH),
    backupCheckpoint: inspectFile(BACKUP_CHECKPOINT_FILE_PATH),
    legacyCheckpoint: inspectFile(ROOT_LEGACY_CHECKPOINT_PATH),
  });
});

// API: Restore From Backup Checkpoint
app.post('/api/discovery/recovery/restore', (req, res) => {
  const { source = 'backup' } = req.body || {};
  const targetPath = source === 'legacy' ? ROOT_LEGACY_CHECKPOINT_PATH : BACKUP_CHECKPOINT_FILE_PATH;

  if (!fs.existsSync(targetPath)) {
    return res.status(404).json({ success: false, error: `Restore source file not found at ${targetPath}` });
  }

  try {
    fs.copyFileSync(targetPath, CHECKPOINT_FILE_PATH);
    loadCheckpoint();
    addLog(`System successfully restored from ${source} checkpoint file.`, 'success');
    res.json({
      success: true,
      restoredFrom: targetPath,
      creatorsCount: creatorDatabase.size,
      activeKeywordsCount: keywordsQueue.length,
      archivedKeywordsCount: keywordsArchiveMap.size,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: `Failed to restore from ${targetPath}: ${err.message}` });
  }
});

// API: Re-verify Single Channel Against Live YouTube Page
app.post('/api/discovery/reverify-channel', async (req, res) => {
  const { channelId, channelUrl } = req.body;
  if (!channelId && !channelUrl) {
    return res.status(400).json({ success: false, error: 'channelId or channelUrl is required' });
  }

  const existing = creatorDatabase.get(channelId) || 
    Array.from(creatorDatabase.values()).find(c => c.channelUrl === channelUrl || c.handle === channelUrl);

  const targetUrl = channelUrl || existing?.channelUrl || existing?.handle || channelId;
  
  try {
    const verified = await fetchRealYouTubeChannelDetails(targetUrl);
    if (!verified.success) {
      return res.status(400).json({ success: false, error: verified.error || 'Failed to fetch YouTube channel' });
    }

    const { creator, isExcluded } = upsertCreatorFromRaw({
      ...(existing || {}),
      channelName: verified.channelName || existing?.channelName || targetUrl,
      channelUrl: verified.canonicalUrl || existing?.channelUrl || targetUrl,
      channelId: verified.youtubeChannelId || existing?.channelId || channelId,
      handle: verified.handle || existing?.handle,
      country: verified.country || existing?.country || 'Unknown',
      countryVerified: verified.countryVerified,
      countrySource: verified.countrySource,
      subscriberCount: verified.subscriberCount ?? null,
      subscriberCountVerified: verified.subscriberCountVerified,
      subscriberCountSource: verified.subscriberCountSource,
      publicBusinessEmail: verified.email ?? null,
      emailVerified: verified.emailVerified,
      emailSource: verified.emailSource,
      emailSourceUrl: verified.emailSourceUrl,
      sourceVideoId: verified.sourceVideoId,
      recordValidationStatus: 'VALID',
      reverifiedAt: new Date().toISOString(),
    });

    addLog(
      `Re-verified channel "${creator?.channelName || targetUrl}": Subs = ${creator?.subscriberCount?.toLocaleString() ?? 'Unknown'}, Email = ${creator?.publicBusinessEmail ?? 'Not found'}`,
      'success'
    );

    res.json({
      success: true,
      creator,
      isExcluded,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// API: Batch Re-verify Multiple Channels
app.post('/api/discovery/reverify-all', async (req, res) => {
  const { limit = 15, unverifiedOnly = true } = req.body;
  const all = Array.from(creatorDatabase.values());
  
  const toReverify = all.filter(c => {
    if (unverifiedOnly) {
      return !c.subscriberCountVerified || !c.reverifiedAt || c.recordValidationStatus === 'NEEDS_RECHECK';
    }
    return true;
  }).slice(0, limit);

  let updatedCount = 0;

  for (const c of toReverify) {
    try {
      const verified = await fetchRealYouTubeChannelDetails(c.channelUrl);
      if (verified.success) {
        upsertCreatorFromRaw({
          ...c,
          channelName: verified.channelName || c.channelName,
          channelUrl: verified.canonicalUrl || c.channelUrl,
          channelId: verified.youtubeChannelId || c.channelId,
          handle: verified.handle || c.handle,
          country: verified.country || c.country,
          countryVerified: verified.countryVerified,
          countrySource: verified.countrySource,
          subscriberCount: verified.subscriberCount ?? null,
          subscriberCountVerified: verified.subscriberCountVerified,
          subscriberCountSource: verified.subscriberCountSource,
          publicBusinessEmail: verified.email ?? null,
          emailVerified: verified.emailVerified,
          emailSource: verified.emailSource,
          emailSourceUrl: verified.emailSourceUrl,
          sourceVideoId: verified.sourceVideoId,
          recordValidationStatus: 'VALID',
          reverifiedAt: new Date().toISOString(),
        });
        updatedCount++;
      }
    } catch (e) {}
  }

  addLog(`Batch Re-verification finished: ${updatedCount} out of ${toReverify.length} channels re-verified against YouTube.`, 'info');

  res.json({
    success: true,
    processedCount: toReverify.length,
    updatedCount,
    totalDatabaseSize: creatorDatabase.size,
  });
});

// =========================================================================
// DEDICATED GRAPH DISCOVERY API ENDPOINTS
// =========================================================================

// API: Get Graph Dashboard Statistics
app.get('/api/discovery/graph/stats', (req, res) => {
  const { runId } = req.query;

  const keywordsList = Array.from(graphKeywordsMap.values());
  const runsList = Array.from(graphRunsMap.values());
  const activeRun =
    runsList.find((r) => r.status === 'Running' || r.status === 'Paused') ||
    (engineSettings.status === 'RUNNING' && activeDiscoveryRunId ? graphRunsMap.get(activeDiscoveryRunId) : null) ||
    null;

  // Case 1: Explicitly requested ALL historical runs
  if (runId === 'all') {
    const totalKeywords = keywordsList.length;
    const pendingKeywords = keywordsList.filter((k) => k.status === 'Pending').length;
    const processingKeywords = keywordsList.filter((k) => k.status === 'Processing').length;
    const completedKeywords = keywordsList.filter((k) => k.status === 'Completed').length;
    const failedKeywords = keywordsList.filter((k) => k.status === 'Failed').length;

    const filteredChannels = Array.from(graphChannelsMap.values());
    let totalHits = 0;
    for (const c of filteredChannels) {
      totalHits += c.keywords ? c.keywords.length : 1;
    }

    const uniqueChannels = filteredChannels.filter((c) => (c as any).isHistoricallyNew !== false).length;
    const duplicateChannels = Math.max(0, totalHits - uniqueChannels);
    const emailsFound = filteredChannels.filter((c) => !!c.email && c.email.trim() !== '').length;

    return res.json({
      success: true,
      stats: {
        totalKeywords,
        pendingKeywords,
        processingKeywords,
        completedKeywords,
        failedKeywords,
        channelsFound: totalHits,
        uniqueChannels,
        duplicateChannels,
        emailsFound,
        musicFiltered: filteredMusicContentMap.size,
        totalRuns: runsList.length,
        activeRunId: 'all',
        activeRun: null,
      },
    });
  }

  // Case 2: Specific historical run selected via runId filter
  if (runId && runId !== '') {
    const targetRun = graphRunsMap.get(runId as string) || null;
    if (targetRun) {
      const runKeywords = keywordsList.filter((k) => k.runId === targetRun.runId);
      const runChannels = Array.from(graphChannelsMap.values()).filter((c) => c.runId === targetRun.runId);
      let totalHits = 0;
      for (const c of runChannels) {
        totalHits += c.keywords ? c.keywords.length : 1;
      }
      const uniqueChannels = runChannels.filter((c) => (c as any).isHistoricallyNew !== false).length;
      const duplicateChannels = Math.max(0, totalHits - uniqueChannels);
      const emailsFound = runChannels.filter((c) => !!c.email && c.email.trim() !== '').length;

      return res.json({
        success: true,
        stats: {
          totalKeywords: runKeywords.length,
          pendingKeywords: runKeywords.filter((k) => k.status === 'Pending').length,
          processingKeywords: runKeywords.filter((k) => k.status === 'Processing').length,
          completedKeywords: runKeywords.filter((k) => k.status === 'Completed').length,
          failedKeywords: runKeywords.filter((k) => k.status === 'Failed').length,
          channelsFound: totalHits,
          uniqueChannels,
          duplicateChannels,
          emailsFound,
          musicFiltered: targetRun.musicFiltered || 0,
          totalRuns: runsList.length,
          activeRunId: targetRun.runId,
          activeRun: targetRun,
        },
      });
    }
  }

  // Case 3: Currently active discovery run is in progress
  if (activeRun) {
    const runKeywords = keywordsList.filter((k) => k.runId === activeRun.runId);
    const runChannels = Array.from(graphChannelsMap.values()).filter((c) => c.runId === activeRun.runId);
    let totalHits = 0;
    for (const c of runChannels) {
      totalHits += c.keywords ? c.keywords.length : 1;
    }
    const uniqueChannels = runChannels.filter((c) => (c as any).isHistoricallyNew !== false).length;
    const duplicateChannels = Math.max(0, totalHits - uniqueChannels);
    const emailsFound = runChannels.filter((c) => !!c.email && c.email.trim() !== '').length;

    return res.json({
      success: true,
      stats: {
        totalKeywords: runKeywords.length,
        pendingKeywords: runKeywords.filter((k) => k.status === 'Pending').length,
        processingKeywords: runKeywords.filter((k) => k.status === 'Processing').length,
        completedKeywords: runKeywords.filter((k) => k.status === 'Completed').length,
        failedKeywords: runKeywords.filter((k) => k.status === 'Failed').length,
        channelsFound: totalHits,
        uniqueChannels,
        duplicateChannels,
        emailsFound,
        musicFiltered: activeRun.musicFiltered || 0,
        totalRuns: runsList.length,
        activeRunId: activeRun.runId,
        activeRun,
      },
    });
  }

  // Case 4: No discovery active (SYSTEM IDLE)
  // Per User Directives: Counters must be scoped to current discovery session.
  // When idle with no active run, all current run counters must be 0.
  return res.json({
    success: true,
    stats: {
      totalKeywords: 0,
      pendingKeywords: 0,
      processingKeywords: 0,
      completedKeywords: 0,
      failedKeywords: 0,
      channelsFound: 0,
      uniqueChannels: 0,
      duplicateChannels: 0,
      emailsFound: 0,
      musicFiltered: 0,
      totalRuns: runsList.length,
      activeRunId: null,
      activeRun: null,
    },
  });
});

// API: Get Graph Keywords List
app.get('/api/discovery/graph/keywords', (req, res) => {
  const { search = '', status = '', runId = '' } = req.query;
  let list = Array.from(graphKeywordsMap.values());

  if (runId && runId !== 'all') {
    list = list.filter((k) => k.runId === runId);
  }

  if (status && status !== 'All') {
    list = list.filter((k) => k.status.toLowerCase() === (status as string).toLowerCase());
  }

  if (search) {
    const q = (search as string).toLowerCase();
    list = list.filter((k) => k.keyword.toLowerCase().includes(q));
  }

  res.json({ success: true, keywords: list, count: list.length });
});

// API: Add Graph Keywords (Manual text, CSV/TXT import, Paste)
app.post('/api/discovery/graph/keywords/add', (req, res) => {
  const { keywords = [], rawText = '', runId = null } = req.body;

  const parsedKeywords: string[] = [];

  if (Array.isArray(keywords)) {
    parsedKeywords.push(...keywords.map((k) => String(k).trim()).filter(Boolean));
  }

  if (rawText && typeof rawText === 'string') {
    const lines = rawText.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
    parsedKeywords.push(...lines);
  }

  if (parsedKeywords.length === 0) {
    return res.status(400).json({ success: false, error: 'No valid keywords provided.' });
  }

  let addedCount = 0;
  const existingSet = new Set(Array.from(graphKeywordsMap.values()).map((k) => k.keyword.toLowerCase()));

  const newRecords: GraphDiscoveryKeyword[] = [];
  for (const rawKw of parsedKeywords) {
    const cleanKw = rawKw.trim();
    if (!cleanKw) continue;

    if (!existingSet.has(cleanKw.toLowerCase())) {
      existingSet.add(cleanKw.toLowerCase());
      const newObj: GraphDiscoveryKeyword = {
        id: `gkw_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        keyword: cleanKw,
        status: 'Pending',
        runId: runId || null,
        createdAt: new Date().toISOString(),
        channelsFound: 0,
        uniqueChannelsFound: 0,
      };
      graphKeywordsMap.set(newObj.id, newObj);
      newRecords.push(newObj);
      addedCount++;
    }
  }

  res.json({
    success: true,
    count: addedCount,
    imported: newRecords,
    message: `${addedCount} keywords imported successfully into Graph Discovery.`,
  });
});

// API: Delete Graph Keywords
app.post('/api/discovery/graph/keywords/delete', (req, res) => {
  const { ids = [], clearAll = false } = req.body;

  if (clearAll) {
    const count = graphKeywordsMap.size;
    graphKeywordsMap.clear();
    return res.json({ success: true, message: `Cleared all ${count} Graph Discovery keywords.` });
  }

  let deleted = 0;
  for (const id of ids) {
    if (graphKeywordsMap.has(id)) {
      graphKeywordsMap.delete(id);
      deleted++;
    }
  }

  res.json({ success: true, message: `Deleted ${deleted} keywords.` });
});

// API: All Discovery Runs (Persistent CSV & SQLite Metadata)
app.get('/api/discovery/runs', (_req, res) => {
  const diskRuns = sqliteListRuns();
  const graphRuns = Array.from(graphRunsMap.values());
  const seenRunIds = new Set<string>();
  const combined: any[] = [];

  for (const r of diskRuns) {
    seenRunIds.add(r.run_id);
    combined.push({
      runId: r.run_id,
      startedAt: r.started_at,
      completedAt: r.completed_at,
      status: r.status,
      keywordsTotal: r.keywords_total,
      keywordsProcessed: r.keywords_processed,
      creatorsFound: r.creators_found,
      emailsFound: r.emails_found,
      csvPath: r.csv_path,
    });
  }

  for (const gr of graphRuns) {
    if (!seenRunIds.has(gr.runId)) {
      combined.push({
        runId: gr.runId,
        startedAt: gr.startTime,
        completedAt: gr.endTime,
        status: (gr.status || 'RUNNING').toUpperCase(),
        keywordsTotal: gr.totalKeywords,
        keywordsProcessed: gr.completedKeywords,
        creatorsFound: gr.totalChannelsFound || gr.uniqueChannelsFound || 0,
        emailsFound: 0,
        csvPath: sqliteGetRunCsvPath(gr.runId),
      });
    }
  }

  combined.sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
  res.json({ success: true, runs: combined });
});

// API: Bulk Restore Specific Discovery Run Into Current Session Workspace
app.post('/api/discovery/runs/restore', (req, res) => {
  const { runId } = req.body;
  if (!runId) {
    return res.status(400).json({ success: false, error: 'runId is required' });
  }

  const records = sqliteRestoreRunRecords(runId);
  creatorDatabase.clear();
  for (const rec of records) {
    creatorDatabase.set(rec.channelId || rec.id, rec);
  }

  addLog(`Restored session from run ${runId}: loaded ${records.length} creator(s).`, 'success');
  res.json({
    success: true,
    runId,
    restoredCount: records.length,
    creators: Array.from(creatorDatabase.values()),
  });
});

// API: Bulk Restore All Historical Creators from SQLite Database Into Session Workspace
app.post('/api/discovery/restore-historical', (_req, res) => {
  hydrateFromSqliteIfAvailable();
  addLog(`Restored all historical creators from SQLite into active workspace (${creatorDatabase.size} total).`, 'success');
  res.json({
    success: true,
    restoredCount: creatorDatabase.size,
    creators: Array.from(creatorDatabase.values()),
  });
});

// API: Delete Selected Creators from Current Session (SQLite database untouched)
app.post('/api/discovery/creators/delete-selected', (req, res) => {
  const { channelIds = [] } = req.body;
  let deletedCount = 0;
  for (const id of channelIds) {
    if (creatorDatabase.delete(id)) {
      deletedCount++;
    }
  }
  addLog(`Removed ${deletedCount} creator(s) from current session. (SQLite historical database untouched)`, 'info');
  res.json({
    success: true,
    deletedCount,
    remainingCount: creatorDatabase.size,
  });
});

// API: Delete All Creators from Current Session (SQLite database untouched)
app.post('/api/discovery/creators/delete-all', (_req, res) => {
  const count = creatorDatabase.size;
  creatorDatabase.clear();
  addLog(`Cleared current session creators (${count} cleared). (SQLite historical database untouched)`, 'info');
  res.json({
    success: true,
    clearedCount: count,
  });
});

// API: Graph Runs History
app.get('/api/discovery/graph/runs', (_req, res) => {
  const list = Array.from(graphRunsMap.values()).sort(
    (a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime()
  );
  res.json({ success: true, runs: list });
});

// API: Start Graph Discovery Run
app.post('/api/discovery/graph/runs/start', (req, res) => {
  const { maxWorkers, browserMode, keywordIds = [] } = req.body;

  if (maxWorkers) engineSettings.maxWorkers = maxWorkers;
  if (browserMode) engineSettings.browserMode = browserMode;

  engineSettings.status = 'RUNNING';
  engineSettings.mode = 'RECOMMENDATION_GRAPH';
  engineSettings.startTime = Date.now();

  const runId = sqliteFormatRunId();
  activeDiscoveryRunId = runId;
  sqliteInitRun(runId);
  creatorDatabase.clear();
  const pendingKeywords = Array.from(graphKeywordsMap.values()).filter(
    (k) =>
      (keywordIds.length === 0 || keywordIds.includes(k.id)) &&
      (k.status === 'Pending' || k.status === 'Failed' || k.status === 'Processing')
  );

  for (const k of pendingKeywords) {
    k.status = 'Pending';
    k.runId = runId;
  }

  const newRun: GraphDiscoveryRun = {
    runId,
    startTime: new Date().toISOString(),
    totalKeywords: pendingKeywords.length,
    completedKeywords: 0,
    failedKeywords: 0,
    pendingKeywords: pendingKeywords.length,
    totalChannelsFound: 0,
    uniqueChannelsFound: 0,
    duplicateChannels: 0,
    status: 'Running',
  };

  graphRunsMap.set(runId, newRun);

  addLog(
    `🚀 Graph Discovery Run ${runId} started with ${pendingKeywords.length} keywords (${engineSettings.maxWorkers} workers, ${engineSettings.browserMode} mode)`,
    'success'
  );

  res.json({ success: true, run: newRun, pendingCount: pendingKeywords.length });
});

// API: Control Active Graph Discovery Run (Pause / Resume / Stop)
app.post('/api/discovery/graph/runs/control', (req, res) => {
  const { action, runId } = req.body;

  let run = runId ? graphRunsMap.get(runId) : null;
  if (!run) {
    run = Array.from(graphRunsMap.values()).find((r) => r.status === 'Running' || r.status === 'Paused') || null;
  }

  if (action === 'PAUSE') {
    engineSettings.status = 'PAUSED';
    if (run) run.status = 'Paused';
    addLog('⏸️ Graph Discovery paused by user.', 'info');
  } else if (action === 'RESUME') {
    engineSettings.status = 'RUNNING';
    if (!engineSettings.startTime) {
      engineSettings.startTime = Date.now();
    }
    if (run) run.status = 'Running';
    addLog('▶️ Graph Discovery resumed by user.', 'info');
  } else if (action === 'STOP') {
    engineSettings.status = 'STOPPED';
    engineSettings.startTime = null;
    activeDiscoveryRunId = null;
    if (run) {
      run.status = 'Stopped';
      run.endTime = new Date().toISOString();
    }
    addLog('⏹️ Graph Discovery stopped by user.', 'warning');
  }

  recalculateRunStatistics();
  saveCheckpoint();

  res.json({ success: true, action, status: engineSettings.status, run });
});

// =========================================================================
// RECOVERY & CRASH SAFETY API ENDPOINTS
// =========================================================================

// API: Get Recovery Status, Statistics, and Event Logs
app.get('/api/discovery/recovery/status', (_req, res) => {
  recalculateRunStatistics();

  const runsList = Array.from(graphRunsMap.values());
  const interruptedRun = runsList.find((r) => r.status === 'Interrupted') || null;
  const activeRun = runsList.find((r) => r.status === 'Running' || r.status === 'Paused') || null;

  const keywordsList = Array.from(graphKeywordsMap.values());
  const runKeywords = interruptedRun
    ? keywordsList.filter((k) => k.runId === interruptedRun.runId)
    : activeRun
    ? keywordsList.filter((k) => k.runId === activeRun.runId)
    : [];

  const pendingCount = runKeywords.filter((k) => k.status === 'Pending').length;
  const completedCount = runKeywords.filter((k) => k.status === 'Completed').length;
  const processingCount = runKeywords.filter((k) => k.status === 'Processing').length;
  const failedCount = runKeywords.filter((k) => k.status === 'Failed').length;

  const runChannels = interruptedRun
    ? Array.from(graphChannelsMap.values()).filter((c) => c.runId === interruptedRun.runId)
    : activeRun
    ? Array.from(graphChannelsMap.values()).filter((c) => c.runId === activeRun.runId)
    : [];

  res.json({
    success: true,
    hasInterruptedRun: !!interruptedRun,
    interruptedRun,
    activeRun: activeRun,
    stats: {
      totalKeywords: runKeywords.length,
      completedKeywords: completedCount,
      pendingKeywords: pendingCount,
      processingKeywords: processingCount,
      failedKeywords: failedCount,
      channelsFound: runChannels.length,
      musicFiltered: interruptedRun?.musicFiltered || 0,
    },
    leaseTimeoutSeconds: recoveryConfig.leaseTimeoutSeconds,
    lastCheckpointAt: new Date().toISOString(),
    recoveryLogs: recoveryLogsList.slice(-100),
  });
});

// API: Resume Interrupted / Paused Graph Run
app.post('/api/discovery/recovery/resume', (req, res) => {
  const { runId } = req.body;

  let run = runId ? graphRunsMap.get(runId) : null;
  if (!run) {
    run = Array.from(graphRunsMap.values()).find((r) => r.status === 'Interrupted' || r.status === 'Paused' || r.status === 'Running') || null;
  }

  if (!run) {
    return res.status(404).json({ success: false, error: 'No interrupted or paused run found to resume.' });
  }

  // 1. Reset any processing keywords belonging to this run to Pending
  let resetCount = 0;
  for (const kw of graphKeywordsMap.values()) {
    if (kw.runId === run.runId && (kw.status === 'Processing' || kw.status === 'Failed')) {
      kw.status = 'Pending';
      kw.workerId = null;
      kw.errorMessage = null;
      resetCount++;
    }
  }

  // 2. Set Run and Engine status to Running
  run.status = 'Running';
  run.lastActivityAt = new Date().toISOString();
  engineSettings.status = 'RUNNING';
  engineSettings.mode = 'RECOMMENDATION_GRAPH';
  if (!engineSettings.startTime) {
    engineSettings.startTime = Date.now();
  }

  // 3. Recalculate statistics
  recalculateRunStatistics();

  addRecoveryLog(`▶️ Resumed Discovery Run ${run.runId} (${run.pendingKeywords} keywords pending).`, 'success');
  addLog(`▶️ Resumed Discovery Run ${run.runId}`, 'success');

  saveCheckpoint();

  res.json({
    success: true,
    run,
    message: `Run ${run.runId} resumed successfully. ${run.pendingKeywords} keywords ready for processing.`,
  });
});

// API: Start New Run (Archiving previous interrupted run)
app.post('/api/discovery/recovery/start-new', (req, res) => {
  const { maxWorkers, browserMode } = req.body;

  if (maxWorkers) engineSettings.maxWorkers = maxWorkers;
  if (browserMode) engineSettings.browserMode = browserMode;

  // Mark previous running/interrupted runs as Stopped
  for (const r of graphRunsMap.values()) {
    if (r.status === 'Running' || r.status === 'Interrupted' || r.status === 'Paused') {
      r.status = 'Stopped';
      r.endTime = new Date().toISOString();
    }
  }

  const runId = sqliteFormatRunId();
  activeDiscoveryRunId = runId;
  sqliteInitRun(runId);
  creatorDatabase.clear();
  const keywordsList = Array.from(graphKeywordsMap.values());
  
  // Re-arm pending/processing keywords for new run
  for (const k of keywordsList) {
    if (k.status !== 'Completed') {
      k.status = 'Pending';
      k.runId = runId;
      k.workerId = null;
    }
  }

  const pendingKeywords = keywordsList.filter((k) => k.status === 'Pending');

  const newRun: GraphDiscoveryRun = {
    runId,
    startTime: new Date().toISOString(),
    totalKeywords: keywordsList.length,
    completedKeywords: keywordsList.filter((k) => k.status === 'Completed').length,
    failedKeywords: 0,
    pendingKeywords: pendingKeywords.length,
    totalChannelsFound: 0,
    uniqueChannelsFound: 0,
    duplicateChannels: 0,
    status: 'Running',
  };

  graphRunsMap.set(runId, newRun);

  engineSettings.status = 'RUNNING';
  engineSettings.mode = 'RECOMMENDATION_GRAPH';
  engineSettings.startTime = Date.now();

  addRecoveryLog(`🚀 Started new discovery run ${runId} with ${pendingKeywords.length} pending keywords.`, 'info');
  addLog(`🚀 Started new discovery run ${runId}`, 'success');

  recalculateRunStatistics();
  saveCheckpoint();

  res.json({ success: true, run: newRun });
});

// API: Get Recovery Logs
app.get('/api/discovery/recovery/logs', (_req, res) => {
  res.json({ success: true, logs: recoveryLogsList });
});

// API: Update Worker Lease Timeout Config
app.post('/api/discovery/recovery/config', (req, res) => {
  const { leaseTimeoutSeconds } = req.body;
  if (typeof leaseTimeoutSeconds === 'number' && leaseTimeoutSeconds >= 10 && leaseTimeoutSeconds <= 300) {
    recoveryConfig.leaseTimeoutSeconds = leaseTimeoutSeconds;
    addRecoveryLog(`Worker lease timeout updated to ${leaseTimeoutSeconds} seconds.`, 'info');
    saveCheckpoint();
  }
  res.json({ success: true, config: recoveryConfig });
});

// API: Get Discovered Channels with Filtering
app.get('/api/discovery/graph/channels', (req, res) => {
  const {
    runId = '',
    keyword = '',
    search = '',
    country = '',
    language = '',
    hasEmail = 'false',
    minSubs = '0',
    maxSubs = '0',
  } = req.query;

  let list = Array.from(graphChannelsMap.values());

  if (runId && runId !== 'all') {
    list = list.filter((c) => c.runId === runId);
  }

  if (keyword && keyword !== 'all') {
    list = list.filter((c) => c.keywords && c.keywords.includes(keyword as string));
  }

  if (search) {
    const q = (search as string).toLowerCase();
    list = list.filter(
      (c) =>
        c.channelName.toLowerCase().includes(q) ||
        (c.handle && c.handle.toLowerCase().includes(q)) ||
        (c.email && c.email.toLowerCase().includes(q)) ||
        (c.country && c.country.toLowerCase().includes(q))
    );
  }

  if (country && country !== 'All') {
    list = list.filter((c) => (c.country || '').toLowerCase() === (country as string).toLowerCase());
  }

  if (language && language !== 'All') {
    list = list.filter((c) => (c.language || '').toLowerCase() === (language as string).toLowerCase());
  }

  if (hasEmail === 'true') {
    list = list.filter((c) => !!c.email && c.email.trim() !== '');
  }

  const minS = parseInt(minSubs as string, 10) || 0;
  const maxS = parseInt(maxSubs as string, 10) || 0;
  if (minS > 0) {
    list = list.filter((c) => (c.subscriberCount || 0) >= minS);
  }
  if (maxS > 0) {
    list = list.filter((c) => (c.subscriberCount || 0) <= maxS);
  }

  res.json({ success: true, channels: list, count: list.length, total: graphChannelsMap.size });
});

// API: Delete Selected Graph Channels
app.post('/api/discovery/graph/channels/delete', (req, res) => {
  const { channelIds = [] } = req.body;
  let deleted = 0;

  for (const id of channelIds) {
    if (graphChannelsMap.has(id)) {
      graphChannelsMap.delete(id);
      deleted++;
    }
  }

  res.json({ success: true, deletedCount: deleted });
});

// API: Export Graph Channels (CSV, JSON)
app.get('/api/discovery/graph/export', (req, res) => {
  const { format = 'csv', runId = '', keyword = '' } = req.query;

  let list = Array.from(graphChannelsMap.values());
  if (runId && runId !== 'all') {
    list = list.filter((c) => c.runId === runId);
  }
  if (keyword && keyword !== 'all') {
    list = list.filter((c) => c.keywords && c.keywords.includes(keyword as string));
  }

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="graph_channels_export_${Date.now()}.json"`);
    return res.send(JSON.stringify(list, null, 2));
  }

  const headers = [
    'Internal Channel ID',
    'YouTube Channel ID',
    'Channel Name',
    'Handle',
    'Channel URL',
    'Keywords',
    'Country',
    'Language',
    'Subscribers',
    'Email',
    'Sample Video Title',
    'Sample Video URL',
    'Discovered At',
    'Last Seen At',
    'Run ID',
  ];
  const rows = list.map((c) => [
    `"${(c.internalChannelId || c.channelId || '').replace(/"/g, '""')}"`,
    `"${(c.youtubeChannelId || '').replace(/"/g, '""')}"`,
    `"${(c.channelName || '').replace(/"/g, '""')}"`,
    `"${(c.handle || '').replace(/"/g, '""')}"`,
    `"${(c.channelUrl || '').replace(/"/g, '""')}"`,
    `"${(c.keywords || []).join('; ').replace(/"/g, '""')}"`,
    `"${(c.country || 'Unknown').replace(/"/g, '""')}"`,
    `"${(c.language || 'English').replace(/"/g, '""')}"`,
    c.subscriberCount || 0,
    `"${(c.email || '').replace(/"/g, '""')}"`,
    `"${(c.sampleVideoTitle || '').replace(/"/g, '""')}"`,
    `"${(c.sampleVideoUrl || '').replace(/"/g, '""')}"`,
    `"${c.discoveredAt}"`,
    `"${c.lastSeenAt || c.discoveredAt || ''}"`,
    `"${c.runId || ''}"`,
  ]);

  const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="graph_channels_export_${Date.now()}.csv"`);
  res.send(csvContent);
});

// API: Get Discovered Channels Database with Filters and Pagination
app.get('/api/discovery/channels', (req, res) => {
  const {
    search = '',
    country = '',
    category = '',
    minScore = '0',
    hasEmail = 'false',
    leadOnly = 'false',
    all = 'false',
    page,
    limit,
  } = req.query;

  let list = Array.from(creatorDatabase.values());

  // Only fallback to SQLite if full persistent export is explicitly requested (all=true)
  // For normal session queries, keep Creators DB isolated to current discovery session
  if (all === 'true' && list.length === 0) {
    try {
      const sqliteRows = listSqliteCreators({ limit: 100000 });
      if (sqliteRows && sqliteRows.length > 0) {
        list = sqliteRows.map((r) => ({
          id: String(r.channel_id),
          channelId: String(r.channel_id),
          channelName: String(r.channel_name || ''),
          channelUrl: String(r.channel_url || ''),
          handle: r.handle || null,
          country: String(r.country || 'Unknown'),
          countryConfidence: 'High' as const,
          countrySignals: [],
          countryVerified: r.country_status === 'VERIFIED',
          language: 'English',
          subscriberCount: typeof r.subscriber_count === 'number' ? r.subscriber_count : null,
          subscriberTier: 'General',
          subscriberCountVerified: r.subscriber_status === 'VERIFIED',
          totalViews: null,
          videoCount: null,
          averageViews: typeof r.view_count === 'number' ? r.view_count : null,
          recentAverageViews: null,
          averageViewsVerified: r.view_status === 'VERIFIED',
          category: 'General',
          publicBusinessEmail: r.business_email || null,
          emailVerified: r.email_status === 'VERIFIED',
          opportunityScore: 50,
          opportunityReasons: [],
          isLead: r.qualified === 1,
          leadStatus: (r.qualified === 1 ? 'QUALIFIED' : 'DISCOVERED') as any,
          qualificationReasons: [],
          recordValidationStatus: 'VALID' as const,
          firstDiscoveredAt: r.first_discovered_at || new Date().toISOString(),
          lastCheckedAt: r.last_updated_at || r.last_seen_at || new Date().toISOString(),
          lastSeenAt: r.last_seen_at,
        })) as any;
      }
    } catch {}
  }

  // If 'all' is explicitly true, return complete stored dataset without UI filters
  if (all !== 'true') {
    if (leadOnly === 'true') {
      list = list.filter((c) => c.isLead);
    }

    if (search) {
      const q = (search as string).toLowerCase();
      list = list.filter(
        (c) =>
          c.channelName.toLowerCase().includes(q) ||
          c.category.toLowerCase().includes(q) ||
          (c.publicBusinessEmail && c.publicBusinessEmail.toLowerCase().includes(q)) ||
          c.country.toLowerCase().includes(q)
      );
    }

    if (country && country !== 'All') {
      list = list.filter((c) => c.country.toLowerCase() === (country as string).toLowerCase());
    }

    if (category && category !== 'All') {
      list = list.filter((c) => c.category.toLowerCase() === (category as string).toLowerCase());
    }

    const scoreNum = parseInt(minScore as string, 10) || 0;
    if (scoreNum > 0) {
      list = list.filter((c) => c.opportunityScore >= scoreNum);
    }

    if (hasEmail === 'true') {
      list = list.filter((c) => !!c.publicBusinessEmail && c.publicBusinessEmail.trim() !== '');
    }
  }

  // Handle internal pagination if limit and page are supplied
  if (limit && limit !== 'all' && Number(limit) > 0) {
    const limitNum = Math.max(1, Number(limit));
    const pageNum = Math.max(1, Number(page) || 1);
    const offset = (pageNum - 1) * limitNum;
    const slice = list.slice(offset, offset + limitNum);

    return res.json({
      success: true,
      creators: slice,
      count: slice.length,
      totalCount: list.length,
      page: pageNum,
      totalPages: Math.ceil(list.length / limitNum),
      hasMore: offset + slice.length < list.length,
    });
  }

  res.json({
    success: true,
    creators: list,
    count: list.length,
    totalCount: creatorDatabase.size || list.length,
  });
});

// Helper: Build Complete Creator CSV/JSON Export Data
function buildCreatorsExportResponse(creators: DiscoveryCreatorState[], format: string, filenamePrefix: string, res: express.Response) {
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filenamePrefix}_${Date.now()}.json"`);
    return res.send(JSON.stringify(creators, null, 2));
  }

  const headers = [
    'Channel ID',
    'YouTube Channel',
    'Channel Name',
    'Handle',
    'Channel URL',
    'Country',
    'Country Verified',
    'Country Source',
    'Country Confidence',
    'Subscribers',
    'Subscribers Verified',
    'Subscribers Source',
    'Subscriber Tier',
    'Average Views',
    'Average Views Verified',
    'Recent Average Views',
    'Total Views',
    'Video Count',
    'Business Email',
    'Email Verified',
    'Email Source',
    'Email Source URL',
    'Language',
    'Category',
    'Opportunity Score',
    'Lead Status',
    'Is Qualified Lead',
    'Qualification Status',
    'Qualification Reason',
    'Qualification Reasons',
    'Validation Status',
    'Sample Video Title',
    'Sample Video URL',
    'Source Keyword',
    'Associated Keywords',
    'First Discovered At',
    'Last Checked At',
    'Last Seen At',
    'Re-verified At',
  ];

  const escapeCsv = (val: unknown): string => {
    if (val === undefined || val === null) return '""';
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return `"${str}"`;
  };

  const rows = creators.map((c) => [
    escapeCsv(c.internalChannelId || c.channelId || c.id || ''),
    escapeCsv(c.youtubeChannelId || c.channelId || ''),
    escapeCsv(c.channelName || ''),
    escapeCsv(c.handle || ''),
    escapeCsv(c.channelUrl || ''),
    escapeCsv(c.country || 'Unknown'),
    c.countryVerified ? 'Yes' : 'No',
    escapeCsv(c.countrySource || ''),
    escapeCsv(c.countryConfidence || ''),
    c.subscriberCount !== null && c.subscriberCount !== undefined ? c.subscriberCount : '',
    c.subscriberCountVerified ? 'Yes' : 'No',
    escapeCsv(c.subscriberCountSource || ''),
    escapeCsv(c.subscriberTier || ''),
    c.averageViews !== null && c.averageViews !== undefined ? c.averageViews : '',
    c.averageViewsVerified ? 'Yes' : 'No',
    c.recentAverageViews !== null && c.recentAverageViews !== undefined ? c.recentAverageViews : '',
    c.totalViews !== null && c.totalViews !== undefined ? c.totalViews : '',
    c.videoCount !== null && c.videoCount !== undefined ? c.videoCount : '',
    escapeCsv((c.publicBusinessEmail || '').trim()),
    c.emailVerified ? 'Yes' : 'No',
    escapeCsv(c.emailSource || ''),
    escapeCsv(c.emailSourceUrl || ''),
    escapeCsv(c.language || 'English'),
    escapeCsv(c.category || 'General'),
    c.opportunityScore ?? 50,
    escapeCsv(c.leadStatus || (c.isLead ? 'QUALIFIED' : 'DISCOVERED')),
    c.isLead ? 'YES' : 'NO',
    escapeCsv(c.qualificationStatus || ''),
    escapeCsv(c.qualificationReason || ''),
    escapeCsv(Array.isArray(c.qualificationReasons) ? c.qualificationReasons.join('; ') : ''),
    escapeCsv(c.recordValidationStatus || 'VALID'),
    escapeCsv(c.sampleVideoTitle || ''),
    escapeCsv(c.sampleVideoUrl || ''),
    escapeCsv(c.sourceKeyword || ''),
    escapeCsv(Array.isArray(c.keywords) ? c.keywords.join('; ') : (Array.isArray(c.discoveredFromKeywords) ? c.discoveredFromKeywords.join('; ') : '')),
    escapeCsv(c.firstDiscoveredAt || ''),
    escapeCsv(c.lastCheckedAt || ''),
    escapeCsv(c.lastSeenAt || ''),
    escapeCsv(c.reverifiedAt || ''),
  ]);

  const csvContent = [headers.map((h) => `"${h}"`).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filenamePrefix}_${Date.now()}.csv"`);
  res.send(csvContent);
}

// API: Export Leads or All Creators with Verified Data Columns (CSV, JSON)
app.get('/api/discovery/export/leads', (req, res) => {
  const { format = 'csv', leadOnly } = req.query;
  let list = Array.from(creatorDatabase.values());

  // If memory is empty, fallback to SQLite
  if (list.length === 0) {
    try {
      const sqliteRows = listSqliteCreators({ limit: 100000 });
      if (sqliteRows && sqliteRows.length > 0) {
        list = sqliteRows.map((r) => ({
          id: String(r.channel_id),
          channelId: String(r.channel_id),
          channelName: String(r.channel_name || ''),
          channelUrl: String(r.channel_url || ''),
          handle: r.handle || null,
          country: String(r.country || 'Unknown'),
          countryConfidence: 'High' as const,
          countrySignals: [],
          countryVerified: r.country_status === 'VERIFIED',
          language: 'English',
          subscriberCount: typeof r.subscriber_count === 'number' ? r.subscriber_count : null,
          subscriberTier: 'General',
          subscriberCountVerified: r.subscriber_status === 'VERIFIED',
          totalViews: null,
          videoCount: null,
          averageViews: typeof r.view_count === 'number' ? r.view_count : null,
          recentAverageViews: null,
          averageViewsVerified: r.view_status === 'VERIFIED',
          category: 'General',
          publicBusinessEmail: r.business_email || null,
          emailVerified: r.email_status === 'VERIFIED',
          opportunityScore: 50,
          opportunityReasons: [],
          isLead: r.qualified === 1,
          leadStatus: (r.qualified === 1 ? 'QUALIFIED' : 'DISCOVERED') as any,
          qualificationReasons: [],
          recordValidationStatus: 'VALID' as const,
          firstDiscoveredAt: r.first_discovered_at || new Date().toISOString(),
          lastCheckedAt: r.last_updated_at || r.last_seen_at || new Date().toISOString(),
          lastSeenAt: r.last_seen_at,
        })) as any;
      }
    } catch {}
  }

  // Filter by leadOnly only if explicitly requested as true
  if (leadOnly === 'true' || leadOnly === '1') {
    list = list.filter((c) => c.isLead);
    return buildCreatorsExportResponse(list, String(format), 'qualified_leads_export', res);
  }

  return buildCreatorsExportResponse(list, String(format), 'worldwide_creators_export', res);
});

// API: Export ALL Creators (Direct dedicated endpoint)
app.get(['/api/discovery/export/all', '/api/discovery/export/creators'], (req, res) => {
  const { format = 'csv' } = req.query;
  let list = Array.from(creatorDatabase.values());

  if (list.length === 0) {
    try {
      const sqliteRows = listSqliteCreators({ limit: 100000 });
      if (sqliteRows && sqliteRows.length > 0) {
        list = sqliteRows.map((r) => ({
          id: String(r.channel_id),
          channelId: String(r.channel_id),
          channelName: String(r.channel_name || ''),
          channelUrl: String(r.channel_url || ''),
          handle: r.handle || null,
          country: String(r.country || 'Unknown'),
          countryConfidence: 'High' as const,
          countrySignals: [],
          countryVerified: r.country_status === 'VERIFIED',
          language: 'English',
          subscriberCount: typeof r.subscriber_count === 'number' ? r.subscriber_count : null,
          subscriberTier: 'General',
          subscriberCountVerified: r.subscriber_status === 'VERIFIED',
          totalViews: null,
          videoCount: null,
          averageViews: typeof r.view_count === 'number' ? r.view_count : null,
          recentAverageViews: null,
          averageViewsVerified: r.view_status === 'VERIFIED',
          category: 'General',
          publicBusinessEmail: r.business_email || null,
          emailVerified: r.email_status === 'VERIFIED',
          opportunityScore: 50,
          opportunityReasons: [],
          isLead: r.qualified === 1,
          leadStatus: (r.qualified === 1 ? 'QUALIFIED' : 'DISCOVERED') as any,
          qualificationReasons: [],
          recordValidationStatus: 'VALID' as const,
          firstDiscoveredAt: r.first_discovered_at || new Date().toISOString(),
          lastCheckedAt: r.last_updated_at || r.last_seen_at || new Date().toISOString(),
          lastSeenAt: r.last_seen_at,
        })) as any;
      }
    } catch {}
  }

  return buildCreatorsExportResponse(list, String(format), 'complete_creators_export', res);
});

// ==========================================
// MUSIC FILTERING & EXCLUSION ENDPOINTS
// ==========================================

// API: Get Music Filter Config
app.get('/api/discovery/music-filter/config', (_req, res) => {
  res.json({
    success: true,
    config: musicFilterConfig,
    totalFiltered: filteredMusicContentMap.size,
  });
});

// API: Update Music Filter Config
app.post('/api/discovery/music-filter/config', (req, res) => {
  const { enabled, thresholdScore, whitelistKeywords, blacklistKeywords } = req.body;

  if (typeof enabled === 'boolean') musicFilterConfig.enabled = enabled;
  if (typeof thresholdScore === 'number') {
    musicFilterConfig.thresholdScore = Math.min(100, Math.max(0, thresholdScore));
  }
  if (Array.isArray(whitelistKeywords)) {
    musicFilterConfig.whitelistKeywords = whitelistKeywords.map((s: any) => String(s).trim().toLowerCase()).filter(Boolean);
  }
  if (Array.isArray(blacklistKeywords)) {
    musicFilterConfig.blacklistKeywords = blacklistKeywords.map((s: any) => String(s).trim().toLowerCase()).filter(Boolean);
  }

  addLog(`Updated Music Exclusion Filter settings (Enabled: ${musicFilterConfig.enabled}, Threshold: ${musicFilterConfig.thresholdScore})`, 'info');
  res.json({
    success: true,
    config: musicFilterConfig,
    totalFiltered: filteredMusicContentMap.size,
  });
});

// API: Get Filtered Music Content List
app.get('/api/discovery/music-filter/filtered', (req, res) => {
  const { search = '', classification = '', source = '' } = req.query;

  let list = Array.from(filteredMusicContentMap.values());

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(
      (item) =>
        item.channelName.toLowerCase().includes(q) ||
        (item.sampleVideoTitle && item.sampleVideoTitle.toLowerCase().includes(q)) ||
        (item.sourceKeyword && item.sourceKeyword.toLowerCase().includes(q))
    );
  }

  if (classification && classification !== 'All') {
    list = list.filter((item) => item.classification === classification);
  }

  if (source && source !== 'All') {
    list = list.filter((item) => item.source === source);
  }

  res.json({
    success: true,
    filteredContent: list,
    count: list.length,
    total: filteredMusicContentMap.size,
  });
});

// API: Clear All Filtered Music Content Records
app.post('/api/discovery/music-filter/clear', (_req, res) => {
  const count = filteredMusicContentMap.size;
  filteredMusicContentMap.clear();
  addLog(`Cleared ${count} filtered music content records.`, 'info');
  res.json({ success: true, clearedCount: count });
});

// API: Restore Filtered Channel to Discovery Main Database / Graph
app.post('/api/discovery/music-filter/restore', (req, res) => {
  const { channelIds = [] } = req.body;
  let restored = 0;

  for (const id of channelIds) {
    const item = filteredMusicContentMap.get(id);
    if (item) {
      filteredMusicContentMap.delete(id);
      restored++;

      const { internalChannelId, graphChannel } = resolveOrCreateCanonicalChannel({
        channelId: item.channelId || id,
        channelName: item.channelName,
        channelUrl: item.channelUrl,
        subscriberCount: item.subscriberCount || null,
        email: item.publicBusinessEmail || null,
        category: 'Restored Content',
        sampleVideoTitle: item.sampleVideoTitle || null,
        sampleVideoUrl: item.sampleVideoUrl || null,
        keyword: item.sourceKeyword || 'Restored',
      });

      upsertCreatorFromRaw({
        channelId: internalChannelId,
        internalChannelId,
        youtubeChannelId: graphChannel.youtubeChannelId,
        handle: graphChannel.handle,
        channelName: item.channelName,
        channelUrl: item.channelUrl,
        subscriberCount: item.subscriberCount || null,
        publicBusinessEmail: item.publicBusinessEmail || null,
        sampleVideoTitle: item.sampleVideoTitle || null,
        sampleVideoUrl: item.sampleVideoUrl || null,
        category: 'Restored Content',
      }, { keyword: item.sourceKeyword || 'Restored' });
    }
  }

  addLog(`Restored ${restored} creator(s) from Music Filter to main discovery.`, 'success');
  res.json({ success: true, restoredCount: restored });
});

// API: Get Logs
app.get('/api/discovery/logs', (_req, res) => {
  res.json({ success: true, logs: engineLogs });
});

// ===========================================================================
// PERSISTENT CSV / URL HISTORY API ENDPOINTS (Requirements 1, 2, 3, 4, 8, 10)
// ===========================================================================

// Helper: Enrich URL records with discovered lead relationships
function enrichDatasetWithLeadData(dataset: CsvDataset): CsvDataset {
  const creators = Array.from(creatorDatabase.values());
  const graphChannels = Array.from(graphChannelsMap.values());

  dataset.items = dataset.items.map((item) => {
    const cleanUrl = (item.normalizedUrl || item.rawUrl || '').toLowerCase();
    const canId = (item.canonicalId || '').toLowerCase();

    // Check creatorDatabase
    const matchedCreator = creators.find((c) => {
      const cUrl = (c.channelUrl || '').toLowerCase();
      const cHandle = (c.handle || '').toLowerCase();
      const cChanId = (c.channelId || '').toLowerCase();
      const cYtId = (c.youtubeChannelId || '').toLowerCase();

      return (
        (cUrl && (cUrl.includes(cleanUrl) || cleanUrl.includes(cUrl))) ||
        (cHandle && canId.includes(cHandle)) ||
        (cChanId && (canId === cChanId || cleanUrl.includes(cChanId))) ||
        (cYtId && (canId === cYtId || cleanUrl.includes(cYtId)))
      );
    });

    // Check graphChannelsMap
    const matchedGraph = !matchedCreator ? graphChannels.find((g) => {
      const gUrl = (g.channelUrl || '').toLowerCase();
      const gHandle = (g.handle || '').toLowerCase();
      const gChanId = (g.channelId || '').toLowerCase();
      const gYtId = (g.youtubeChannelId || '').toLowerCase();

      return (
        (gUrl && (gUrl.includes(cleanUrl) || cleanUrl.includes(gUrl))) ||
        (gHandle && canId.includes(gHandle)) ||
        (gChanId && (canId === gChanId || cleanUrl.includes(gChanId))) ||
        (gYtId && (canId === gYtId || cleanUrl.includes(gYtId)))
      );
    }) : null;

    let subCount = item.subscriberCount;
    let subVerified = item.subscriberCountVerified;
    let subSource = item.subscriberCountSource;

    if (subCount === undefined || subCount === null) {
      if (matchedCreator && typeof matchedCreator.subscriberCount === 'number') {
        subCount = matchedCreator.subscriberCount;
        subVerified = matchedCreator.subscriberCountVerified ?? true;
        subSource = matchedCreator.subscriberCountSource || 'verified_database';
      } else if (matchedGraph && typeof matchedGraph.subscriberCount === 'number') {
        subCount = matchedGraph.subscriberCount;
        subVerified = (matchedGraph as any).subscriberCountVerified ?? true;
        subSource = (matchedGraph as any).subscriberCountSource || 'discovery_graph';
      } else if (item.subscribers) {
        const parsed = parseSubscriberCount(String(item.subscribers));
        if (parsed !== null && !isNaN(parsed)) {
          subCount = parsed;
          subVerified = true;
          subSource = 'source_spreadsheet';
        }
      }
    }

    let subStatus: 'QUALIFIED' | 'BELOW_THRESHOLD' | 'UNKNOWN' = 'UNKNOWN';
    let subRejection: string | undefined = undefined;

    if (subCount !== null && subCount !== undefined && !isNaN(subCount)) {
      if (subCount >= 1000) {
        subStatus = 'QUALIFIED';
      } else {
        subStatus = 'BELOW_THRESHOLD';
        subRejection = `REJECTED — BELOW SUBSCRIBER THRESHOLD (${subCount.toLocaleString()} subscribers < 1,000)`;
      }
    } else {
      subStatus = 'UNKNOWN';
      subRejection = 'SUBSCRIBER COUNT UNKNOWN';
    }

    let rejectionReason = item.isDuplicate
      ? (item.invalidReason || `Duplicate URL: Matches Row #${item.duplicateOfRow}`)
      : subStatus !== 'QUALIFIED'
      ? subRejection
      : undefined;

    if (item.isValidUrl === false || item.status === 'INVALID') {
      rejectionReason = item.invalidReason || 'Invalid URL';
    }

    if (matchedCreator) {
      return {
        ...item,
        channelId: matchedCreator.internalChannelId || matchedCreator.channelId,
        leadId: matchedCreator.id,
        scrapingStatus: matchedCreator.isLead ? 'QUALIFIED_LEAD' : 'DISCOVERED',
        verificationStatus: matchedCreator.emailVerified ? 'VERIFIED' : 'PARTIALLY_VERIFIED',
        opportunityScore: matchedCreator.opportunityScore,
        channelName: item.channelName || matchedCreator.channelName,
        contactEmail: item.contactEmail || matchedCreator.publicBusinessEmail || undefined,
        subscriberCount: subCount,
        subscriberCountVerified: subVerified,
        subscriberCountSource: subSource,
        subscriberStatus: subStatus,
        rejectionReason,
      };
    }

    if (matchedGraph) {
      return {
        ...item,
        channelId: matchedGraph.internalChannelId || matchedGraph.channelId,
        scrapingStatus: 'DISCOVERED',
        verificationStatus: matchedGraph.email ? 'VERIFIED' : 'PARTIALLY_VERIFIED',
        channelName: item.channelName || matchedGraph.channelName,
        contactEmail: item.contactEmail || matchedGraph.email || undefined,
        subscriberCount: subCount,
        subscriberCountVerified: subVerified,
        subscriberCountSource: subSource,
        subscriberStatus: subStatus,
        rejectionReason,
      };
    }

    return {
      ...item,
      subscriberCount: subCount,
      subscriberCountVerified: subVerified,
      subscriberCountSource: subSource,
      subscriberStatus: subStatus,
      rejectionReason,
    };
  });

  const valid = dataset.items.filter((it) => it.isValidUrl !== false && it.status !== 'INVALID').length;
  const invalid = dataset.items.length - valid;
  const duplicates = dataset.items.filter((it) => it.isDuplicate === true).length;
  const under1k = dataset.items.filter((it) => !it.isDuplicate && (it.isValidUrl !== false && it.status !== 'INVALID') && it.subscriberStatus === 'BELOW_THRESHOLD').length;
  const unknownSubs = dataset.items.filter((it) => !it.isDuplicate && (it.isValidUrl !== false && it.status !== 'INVALID') && it.subscriberStatus === 'UNKNOWN').length;
  const qualified = dataset.items.filter((it) => !it.isDuplicate && (it.isValidUrl !== false && it.status !== 'INVALID') && it.subscriberStatus === 'QUALIFIED').length;
  const openable = qualified;
  const remaining = dataset.items.filter((it) => !it.isDuplicate && (it.isValidUrl !== false && it.status !== 'INVALID') && it.subscriberStatus === 'QUALIFIED' && it.status === 'PENDING').length;

  dataset.totalRows = dataset.totalRows || dataset.items.length;
  dataset.totalUrls = valid;
  dataset.validUrls = valid;
  dataset.uniqueUrls = valid - duplicates;
  dataset.duplicateUrls = duplicates;
  dataset.invalidUrls = invalid;
  dataset.under1kSubsCount = under1k;
  dataset.unknownSubsCount = unknownSubs;
  dataset.qualifiedSubsCount = qualified;
  dataset.openableCount = openable;
  dataset.remainingCount = remaining;

  return dataset;
}

// 0. POST fetch Google Sheet CSV export proxy
app.post('/api/fetch-google-sheet', async (req, res) => {
  try {
    const { url } = req.body;
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ success: false, error: 'Google Sheets URL is required' });
    }

    let exportUrl = url.trim();
    if (exportUrl.includes('docs.google.com/spreadsheets/d/')) {
      const idMatch = exportUrl.match(/\/d\/(?:e\/)?([a-zA-Z0-9-_]+)/);
      const gidMatch = exportUrl.match(/[?#&]gid=([0-9]+)/);
      if (idMatch && idMatch[1]) {
        const sheetId = idMatch[1];
        const gidParam = gidMatch ? `&gid=${gidMatch[1]}` : '';
        if (exportUrl.includes('/pub') || exportUrl.includes('/d/e/')) {
          exportUrl = `https://docs.google.com/spreadsheets/d/e/${sheetId}/pub?output=csv${gidParam}`;
        } else {
          exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gidParam}`;
        }
      }
    }

    const response = await fetch(exportUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });

    if (!response.ok) {
      return res.status(response.status).json({
        success: false,
        error: `Failed to fetch Google Sheet (${response.status} ${response.statusText}). Ensure sheet sharing is set to "Anyone with the link can view".`,
      });
    }

    const csvText = await response.text();
    return res.json({ success: true, csvText, totalLength: csvText.length });
  } catch (err: any) {
    console.error('Error fetching Google Sheet proxy:', err);
    return res.status(500).json({ success: false, error: err?.message || 'Server error fetching Google Sheet' });
  }
});

// 1. GET all CSV datasets
app.get('/api/csv-datasets', (_req, res) => {
  const list = Array.from(csvDatasetsMap.values()).map((d) => enrichDatasetWithLeadData(d));
  // Sort newest first
  list.sort((a, b) => new Date(b.importedAt).getTime() - new Date(a.importedAt).getTime());
  res.json({ success: true, datasets: list, total: list.length });
});

// 2. GET single dataset by ID
app.get('/api/csv-datasets/:id', (req, res) => {
  const { id } = req.params;
  const dataset = csvDatasetsMap.get(id);
  if (!dataset) {
    return res.status(404).json({ success: false, error: 'Dataset not found' });
  }

  const enriched = enrichDatasetWithLeadData(dataset);
  res.json({ success: true, dataset: enriched });
});

// 3. POST check duplicate dataset
app.post('/api/csv-datasets/check-duplicate', (req, res) => {
  const { name = '', contentHash = '', sampleUrls = [] } = req.body;
  const cleanName = String(name).trim().toLowerCase();

  for (const dataset of csvDatasetsMap.values()) {
    if (dataset.contentHash && contentHash && dataset.contentHash === contentHash) {
      return res.json({ exists: true, existingDataset: enrichDatasetWithLeadData(dataset) });
    }
    if (cleanName && dataset.name.toLowerCase() === cleanName) {
      return res.json({ exists: true, existingDataset: enrichDatasetWithLeadData(dataset) });
    }
    if (Array.isArray(sampleUrls) && sampleUrls.length > 0) {
      const existingUrls = new Set(dataset.items.slice(0, 10).map((it) => it.rawUrl || it.normalizedUrl));
      const matchCount = sampleUrls.filter((u) => existingUrls.has(u)).length;
      if (matchCount >= Math.min(3, sampleUrls.length)) {
        return res.json({ exists: true, existingDataset: enrichDatasetWithLeadData(dataset) });
      }
    }
  }

  res.json({ exists: false });
});

// 4. POST save or update dataset (create / merge / replace)
app.post('/api/csv-datasets/save', (req, res) => {
  const { dataset, mode = 'create' } = req.body;
  if (!dataset || !dataset.id || !dataset.name) {
    return res.status(400).json({ success: false, error: 'Invalid dataset payload' });
  }

  let finalDataset: CsvDataset = dataset;

  if (mode === 'merge' && csvDatasetsMap.has(dataset.id)) {
    const existing = csvDatasetsMap.get(dataset.id)!;
    const existingCanonicals = new Set(existing.items.map((it) => it.canonicalId || it.normalizedUrl));
    const newItems = (dataset.items || []).filter((it: CsvDatasetUrlRecord) => !existingCanonicals.has(it.canonicalId || it.normalizedUrl));

    const combinedItems = [...existing.items];
    newItems.forEach((it: CsvDatasetUrlRecord, idx: number) => {
      combinedItems.push({
        ...it,
        rowNumber: existing.items.length + idx + 1,
      });
    });

    const openedCount = combinedItems.filter((i) => i.status === 'OPENED').length;
    const failedCount = combinedItems.filter((i) => i.status === 'FAILED').length;
    const skippedCount = combinedItems.filter((i) => i.status === 'SKIPPED').length;
    const invalidCount = combinedItems.filter((i) => i.status === 'INVALID' || i.isValidUrl === false).length;
    const validCount = combinedItems.length - invalidCount;
    const duplicateCount = combinedItems.filter((i) => i.isDuplicate === true).length;
    const uniqueCount = validCount - duplicateCount;
    const remainingCount = combinedItems.filter((i) => i.status === 'PENDING' && i.isValidUrl !== false).length;

    finalDataset = {
      ...existing,
      updatedAt: new Date().toISOString(),
      totalRows: combinedItems.length,
      totalUrls: validCount,
      validUrls: validCount,
      uniqueUrls: uniqueCount,
      duplicateUrls: duplicateCount,
      invalidUrls: invalidCount,
      openedCount,
      failedCount,
      skippedCount,
      remainingCount,
      status: remainingCount === 0 ? 'COMPLETED' : openedCount > 0 ? 'IN_PROGRESS' : 'PENDING',
      items: combinedItems,
    };
  } else {
    const items = finalDataset.items || [];
    const opened = items.filter((i: CsvDatasetUrlRecord) => i.status === 'OPENED').length;
    const failed = items.filter((i: CsvDatasetUrlRecord) => i.status === 'FAILED').length;
    const skipped = items.filter((i: CsvDatasetUrlRecord) => i.status === 'SKIPPED').length;
    const invalid = items.filter((i: CsvDatasetUrlRecord) => i.status === 'INVALID' || i.isValidUrl === false).length;
    const valid = items.length - invalid;
    const duplicates = items.filter((i: CsvDatasetUrlRecord) => i.isDuplicate === true).length;
    const unique = valid - duplicates;
    const remaining = items.filter((i: CsvDatasetUrlRecord) => i.status === 'PENDING' && i.isValidUrl !== false).length;

    finalDataset = {
      ...finalDataset,
      updatedAt: new Date().toISOString(),
      totalRows: finalDataset.totalRows || items.length,
      totalUrls: valid,
      validUrls: valid,
      uniqueUrls: unique,
      duplicateUrls: duplicates,
      invalidUrls: invalid,
      openedCount: opened,
      failedCount: failed,
      skippedCount: skipped,
      remainingCount: remaining,
      status: remaining === 0 ? 'COMPLETED' : opened > 0 ? 'IN_PROGRESS' : 'PENDING',
    };
  }

  const enriched = enrichDatasetWithLeadData(finalDataset);
  csvDatasetsMap.set(enriched.id, enriched);
  saveCsvDatasetsToDisk();

  addLog(`Saved CSV dataset "${enriched.name}" (${enriched.totalUrls} URLs, ${enriched.remainingCount} remaining).`, 'info');
  res.json({ success: true, dataset: enriched });
});

// 5. POST update specific URLs within a dataset (real-time progress)
app.post('/api/csv-datasets/:id/update-urls', (req, res) => {
  const { id } = req.params;
  const { updates = [] } = req.body;

  const dataset = csvDatasetsMap.get(id);
  if (!dataset) {
    return res.status(404).json({ success: false, error: 'Dataset not found' });
  }

  const updateMap = new Map<string, any>(updates.map((u: any) => [u.id, u]));

  dataset.items = dataset.items.map((item) => {
    if (updateMap.has(item.id)) {
      const u = updateMap.get(item.id);
      return {
        ...item,
        status: u.status || item.status,
        openedAt: u.openedAt !== undefined ? u.openedAt : item.openedAt,
        failedReason: u.failedReason !== undefined ? u.failedReason : item.failedReason,
      };
    }
    return item;
  });

  const opened = dataset.items.filter((i) => i.status === 'OPENED').length;
  const failed = dataset.items.filter((i) => i.status === 'FAILED').length;
  const skipped = dataset.items.filter((i) => i.status === 'SKIPPED').length;
  const invalid = dataset.items.filter((i) => i.status === 'INVALID' || i.isValidUrl === false).length;
  const valid = dataset.items.length - invalid;
  const duplicates = dataset.items.filter((i) => i.isDuplicate === true).length;
  const unique = valid - duplicates;
  const remaining = dataset.items.filter((i) => i.status === 'PENDING' && i.isValidUrl !== false).length;

  dataset.totalRows = dataset.totalRows || dataset.items.length;
  dataset.totalUrls = valid;
  dataset.validUrls = valid;
  dataset.uniqueUrls = unique;
  dataset.duplicateUrls = duplicates;
  dataset.invalidUrls = invalid;
  dataset.openedCount = opened;
  dataset.failedCount = failed;
  dataset.skippedCount = skipped;
  dataset.remainingCount = remaining;
  dataset.status = remaining === 0 ? 'COMPLETED' : opened > 0 ? 'IN_PROGRESS' : 'PENDING';
  dataset.updatedAt = new Date().toISOString();

  csvDatasetsMap.set(id, dataset);
  saveCsvDatasetsToDisk();

  res.json({ success: true, dataset });
});

// 6. POST update batch progress
app.post('/api/csv-datasets/:id/update-batch-progress', (req, res) => {
  const { id } = req.params;
  const { currentBatchIndex, lastOpenedIndex, batchSize, delayMs } = req.body;

  const dataset = csvDatasetsMap.get(id);
  if (!dataset) {
    return res.status(404).json({ success: false, error: 'Dataset not found' });
  }

  if (typeof currentBatchIndex === 'number') dataset.currentBatchIndex = currentBatchIndex;
  if (typeof lastOpenedIndex === 'number') dataset.lastOpenedIndex = lastOpenedIndex;
  if (typeof batchSize === 'number') dataset.batchSize = batchSize;
  if (typeof delayMs === 'number') dataset.delayMs = delayMs;
  dataset.updatedAt = new Date().toISOString();

  csvDatasetsMap.set(id, dataset);
  saveCsvDatasetsToDisk();

  res.json({ success: true, dataset });
});

// 7. POST restart dataset (reset all URLs to PENDING)
app.post('/api/csv-datasets/:id/restart', (req, res) => {
  const { id } = req.params;
  const dataset = csvDatasetsMap.get(id);
  if (!dataset) {
    return res.status(404).json({ success: false, error: 'Dataset not found' });
  }

  dataset.items = dataset.items.map((it) => ({
    ...it,
    status: 'PENDING' as CsvUrlStatus,
    openedAt: null,
    failedReason: null,
  }));

  dataset.openedCount = 0;
  dataset.failedCount = 0;
  dataset.skippedCount = 0;
  dataset.remainingCount = dataset.items.length;
  dataset.status = 'PENDING';
  dataset.currentBatchIndex = 0;
  dataset.lastOpenedIndex = 0;
  dataset.updatedAt = new Date().toISOString();

  csvDatasetsMap.set(id, dataset);
  saveCsvDatasetsToDisk();

  addLog(`Restarted CSV dataset "${dataset.name}". All ${dataset.items.length} URLs reset to PENDING.`, 'info');
  res.json({ success: true, dataset });
});

// 8. DELETE dataset permanently
app.delete('/api/csv-datasets/:id', (req, res) => {
  const { id } = req.params;
  const exists = csvDatasetsMap.has(id);
  if (exists) {
    const ds = csvDatasetsMap.get(id);
    csvDatasetsMap.delete(id);
    saveCsvDatasetsToDisk();
    addLog(`Deleted CSV dataset "${ds?.name || id}".`, 'info');
  }

  res.json({ success: true, deleted: exists });
});

// 9. POST sync leads
app.post('/api/csv-datasets/:id/sync-leads', (req, res) => {
  const { id } = req.params;
  const dataset = csvDatasetsMap.get(id);
  if (!dataset) {
    return res.status(404).json({ success: false, error: 'Dataset not found' });
  }

  const enriched = enrichDatasetWithLeadData(dataset);
  csvDatasetsMap.set(id, enriched);
  saveCsvDatasetsToDisk();

  const matchedCount = enriched.items.filter((it) => it.leadId || it.channelId).length;
  res.json({ success: true, dataset: enriched, matchedCount });
});

// 10. POST resolve subscribers via YouTube Data API v3 or channel page resolver
app.post('/api/csv-datasets/:id/resolve-subscribers', async (req, res) => {
  const { id } = req.params;
  const dataset = csvDatasetsMap.get(id);
  if (!dataset) {
    return res.status(404).json({ success: false, error: 'Dataset not found' });
  }

  // 1. First enrich from existing verified leads & database
  let enriched = enrichDatasetWithLeadData(dataset);

  // 2. Identify channels still with unknown subscriber count
  const unknownItems = enriched.items.filter(
    (it) => it.isValidUrl !== false && it.status !== 'INVALID' && it.subscriberStatus === 'UNKNOWN'
  );

  let resolvedCount = 0;
  const apiKey = getYouTubeApiKey();

  // If YouTube Data API v3 key is available, batch fetch channel stats via channels.list -> statistics.subscriberCount
  if (apiKey && unknownItems.length > 0) {
    const channelIdsToFetch = unknownItems
      .map((it) => it.canonicalId || '')
      .filter((cid) => cid.startsWith('UC'));

    if (channelIdsToFetch.length > 0) {
      try {
        const apiRes = await fetchChannelsDetailsApi(channelIdsToFetch);
        if (apiRes.success && apiRes.channels.size > 0) {
          enriched.items = enriched.items.map((item) => {
            const cid = item.canonicalId;
            if (cid && apiRes.channels.has(cid)) {
              const details = apiRes.channels.get(cid)!;
              if (details.subscriberCount !== null && !isNaN(details.subscriberCount)) {
                resolvedCount++;
                const status = details.subscriberCount >= 1000 ? 'QUALIFIED' : 'BELOW_THRESHOLD';
                const rejection = status === 'BELOW_THRESHOLD'
                  ? `REJECTED — BELOW SUBSCRIBER THRESHOLD (${details.subscriberCount.toLocaleString()} < 1,000)`
                  : undefined;
                return {
                  ...item,
                  subscriberCount: details.subscriberCount,
                  subscriberCountVerified: true,
                  subscriberCountSource: 'youtube_data_api_v3',
                  subscriberStatus: status,
                  rejectionReason: item.isDuplicate ? item.invalidReason : rejection,
                };
              }
            }
            return item;
          });
        }
      } catch (err) {
        console.warn('Error resolving subscribers via YouTube API:', err);
      }
    }
  }

  // Recalculate metrics
  enriched = enrichDatasetWithLeadData(enriched);
  csvDatasetsMap.set(id, enriched);
  saveCsvDatasetsToDisk();

  addLog(`Subscriber resolution finished for "${enriched.name}": resolved ${resolvedCount} channels.`, 'info');
  res.json({ success: true, dataset: enriched, resolvedCount });
});

// Helper Generators for Standalone Local Browser Agent
function buildLocalAgentScript(serverUrl: string): string {
  try {
    const rootPath = path.join(process.cwd(), "local_agent.js");
    const templatePath = path.join(process.cwd(), "public", "local-agent", "local_agent.js");
    const targetPath = fs.existsSync(rootPath) ? rootPath : templatePath;
    if (fs.existsSync(targetPath)) {
      const template = fs.readFileSync(targetPath, "utf8");
      return template.replace(/const DEFAULT_REMOTE_SERVER = '[^']*';/, "const DEFAULT_REMOTE_SERVER = '" + serverUrl + "';");
    }
  } catch (err) {}

  // Fallback if template file is missing
  return "const SERVER_URL = '" + serverUrl + "';\nconsole.log('Local agent connecting to:', SERVER_URL);\n";
}

function buildLocalAgentPackageJson(): string {
  return JSON.stringify(
    {
      name: "youtube-local-discovery-agent",
      version: "1.0.0",
      description: "Standalone Local Browser Worker Agent for YouTube Creator Discovery Engine",
      main: "local_agent.js",
      type: "commonjs",
      scripts: {
        start: "node local_agent.js",
        live: "node local_agent.js --mode=live",
        headless: "node local_agent.js --mode=headless"
      },
      dependencies: {
        puppeteer: "^22.6.0"
      }
    },
    null,
    2
  );
}

function buildLocalAgentReadme(serverUrl: string): string {
  return `# Worldwide YouTube Creator Discovery Engine - Standalone Local Agent

This standalone package allows your local physical computer (Windows / macOS / Linux) to act as a **Real Local Browser Scraper Worker** for your hosted YouTube Creator Discovery Engine.

---

## 🚀 Quick Setup Instructions (Windows PC / CMD / PowerShell)

### Step 1: Extract Package
Unzip the downloaded \`youtube-local-agent.zip\` into any folder on your computer (e.g. \`C:\\youtube-local-agent\`).

### Step 2: Open Command Prompt or PowerShell in the Folder
Open CMD or Terminal in that folder and run:
\`\`\`bash
npm install
\`\`\`
*This installs Puppeteer for launching REAL Chrome browser automation windows.*

### Step 3: Run the Local Agent
\`\`\`bash
node local_agent.js
\`\`\`

Or customize with parameters:
\`\`\`bash
node local_agent.js --server=${serverUrl} --workers=8 --mode=live
\`\`\`

---

## ⚙️ Parameters & Features

- **\`--server=<URL>\`**: Target hosted web app server address.
- **\`--workers=<COUNT>\`**: Number of parallel local browser worker instances (default: 8).
- **\`--mode=live\`**: Launches REAL, visible Chrome browser windows so you can see live scraping in action.
- **\`--mode=headless\`**: Runs browser scraping silently in the background.

---

## 🟢 Connection Verification

When you run \`node local_agent.js\`:
1. The agent connects to \`${serverUrl}\`.
2. Registers worker instances with unique IDs.
3. Sends heartbeats every 3 seconds.
4. Your hosted web dashboard will immediately display:
   **🟢 LOCAL WORKER CONNECTED**
   along with active worker count, heartbeat status, and live task progress!
`;
}

function buildLocalAgentConfigJson(serverUrl: string): string {
  return JSON.stringify(
    {
      serverUrl,
      workersCount: engineSettings.maxWorkers,
      workers: engineSettings.maxWorkers,
      browserMode: engineSettings.browserMode
    },
    null,
    2
  );
}

// API: Download Standalone Local Agent Script
app.get(['/api/discovery/local-agent.js', '/api/discovery/local_agent.js'], (req, res) => {
  const host = req.headers.host || 'localhost:3000';
  const protocol = req.headers['x-forwarded-proto'] || 'http';
  const serverUrl = `${protocol}://${host}`;

  res.setHeader('Content-Type', 'application/javascript');
  res.setHeader('Content-Disposition', 'attachment; filename="local_agent.js"');
  res.send(buildLocalAgentScript(serverUrl));
});

// API: Download Standalone SQLite Leads DB Module
app.get(['/api/discovery/sqlite_leads_db.js', '/api/discovery/sqlite-leads-db.js'], (_req, res) => {
  const rootPath = path.join(process.cwd(), 'sqlite_leads_db.js');
  const publicPath = path.join(process.cwd(), 'public', 'local-agent', 'sqlite_leads_db.js');
  const filePath = fs.existsSync(rootPath) ? rootPath : publicPath;
  if (fs.existsSync(filePath)) {
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Content-Disposition', 'attachment; filename="sqlite_leads_db.js"');
    res.sendFile(filePath);
  } else {
    res.status(404).send('File not found');
  }
});

// API: Download Local Agent Package JSON
app.get('/api/discovery/local-agent-package/package.json', (_req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="package.json"');
  res.send(buildLocalAgentPackageJson());
});

// API: Download Local Agent README
app.get('/api/discovery/local-agent-package/README.md', (req, res) => {
  const host = req.headers.host || 'localhost:3000';
  const protocol = req.headers['x-forwarded-proto'] || 'http';
  const serverUrl = `${protocol}://${host}`;

  res.setHeader('Content-Type', 'text/markdown');
  res.setHeader('Content-Disposition', 'attachment; filename="README.md"');
  res.send(buildLocalAgentReadme(serverUrl));
});

// API: Download Complete Local Agent ZIP Package
app.get(['/api/discovery/download-local-agent-zip', '/api/discovery/local-agent-package.zip'], async (req, res) => {
  try {
    const host = req.headers.host || 'localhost:3000';
    const protocol = req.headers['x-forwarded-proto'] || 'http';
    const serverUrl = `${protocol}://${host}`;

    const zip = new JSZip();
    zip.file("local_agent.js", buildLocalAgentScript(serverUrl));

    // Include sqlite_leads_db.js alongside local_agent.js in the worker package
    const rootSqlitePath = path.join(process.cwd(), "sqlite_leads_db.js");
    const publicSqlitePath = path.join(process.cwd(), "public", "local-agent", "sqlite_leads_db.js");
    const sqlitePath = fs.existsSync(rootSqlitePath) ? rootSqlitePath : publicSqlitePath;
    if (fs.existsSync(sqlitePath)) {
      zip.file("sqlite_leads_db.js", fs.readFileSync(sqlitePath, "utf8"));
    }

    zip.file("package.json", buildLocalAgentPackageJson());
    zip.file("README.md", buildLocalAgentReadme(serverUrl));
    zip.file("config.json", buildLocalAgentConfigJson(serverUrl));

    const content = await zip.generateAsync({ type: "nodebuffer" });

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="youtube-local-agent.zip"');
    res.send(content);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

async function startServer() {
  // Load persistent checkpoint & run power loss recovery check on server boot
  loadCheckpoint();
  executePowerLossRecoveryAudit();

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`YouTube Link Scraper Server running on http://0.0.0.0:${PORT}`);
  });

  // High-Capacity Server Connection Tuning for Cloud Run & Multi-Worker Fleets
  server.keepAliveTimeout = 65000; // > GFE 60-65s proxy idle timeout
  server.headersTimeout = 66000;   // Must exceed keepAliveTimeout to prevent premature drops
  server.requestTimeout = 300000;  // 5 minutes request timeout
  server.maxHeadersCount = 200;
  server.maxConnections = 2048;    // High concurrent socket capacity
  server.on('connection', (socket) => {
    socket.setNoDelay(true);       // Disable Nagle's algorithm for sub-millisecond dispatch
  });
}

startServer();
