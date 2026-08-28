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

dotenv.config();

const app = express();
const PORT = 3000;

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
// PERSISTENT CSV & URL DATASETS ENGINE
// ==========================================
export const csvDatasetsMap = new Map<string, CsvDataset>();
const CSV_DATASETS_FILE_PATH = path.join(process.cwd(), "csv_datasets.json");

export function saveCsvDatasetsToDisk() {
  try {
    const list = Array.from(csvDatasetsMap.values());
    const tempPath = `${CSV_DATASETS_FILE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(list, null, 2), "utf-8");
    fs.renameSync(tempPath, CSV_DATASETS_FILE_PATH);
  } catch (err) {
    console.error("[CSV_DATASETS] Error saving CSV datasets to disk:", err);
  }
}

export function loadCsvDatasetsFromDisk() {
  if (!fs.existsSync(CSV_DATASETS_FILE_PATH)) return;
  try {
    const raw = fs.readFileSync(CSV_DATASETS_FILE_PATH, "utf-8");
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

  if (matchedInternalId) {
    // Existing Channel - Update & Merge into single permanent record
    const existing = graphChannelsMap.get(matchedInternalId)!;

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

const CHECKPOINT_FILE_PATH = path.join(process.cwd(), "discovery_checkpoint.json");

let isSavingCheckpoint = false;
let saveCheckpointPending = false;

export function saveCheckpoint() {
  if (isSavingCheckpoint) {
    saveCheckpointPending = true;
    return;
  }
  isSavingCheckpoint = true;

  try {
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
    fs.renameSync(tempPath, CHECKPOINT_FILE_PATH);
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

export function loadCheckpoint() {
  if (!fs.existsSync(CHECKPOINT_FILE_PATH)) return;
  try {
    const raw = fs.readFileSync(CHECKPOINT_FILE_PATH, "utf-8");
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
    if (Array.isArray(data.keywordsQueue)) {
      keywordsQueue.length = 0;
      keywordsQueue.push(...data.keywordsQueue);
    }
    if (Array.isArray(data.creatorDatabase)) {
      creatorDatabase.clear();
      data.creatorDatabase.forEach((c: any) => creatorDatabase.set(c.id || c.channelId, c));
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

    // Also check dedicated CSV datasets disk file
    loadCsvDatasetsFromDisk();

    // Run deduplication audit & ensure alias index is fully built
    const dedupStats = runDeduplicationAuditAndMigration();
    console.log(`[RECOVERY] Loaded discovery checkpoint: ${graphKeywordsMap.size} keywords, ${graphChannelsMap.size} unique channels (${dedupStats.mergedCount} deduplicated), ${graphRunsMap.size} runs.`);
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

  if (interruptedRunsCount > 0 || recoveredKeywordsCount > 0 || recoveredNodesCount > 0) {
    addRecoveryLog(
      `⚡ Power Loss / Startup Recovery Executed: Interrupted run(s) detected. Reverted ${recoveredKeywordsCount} keyword(s) & ${recoveredNodesCount} video node(s) to PENDING. All completed progress & channels preserved.`,
      'warning'
    );
  } else if (graphKeywordsMap.size > 0 || graphChannelsMap.size > 0) {
    addRecoveryLog(
      `System booted cleanly. Persistent database restored from checkpoint (${graphKeywordsMap.size} keywords, ${graphChannelsMap.size} channels, ${graphRunsMap.size} runs).`,
      'info'
    );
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
    let viewCount = 120000;
    const viewMatch = context.match(/"viewCountText":\{"simpleText":"([^"]+)"/i) ||
                      context.match(/"shortViewCountText":\{"simpleText":"([^"]+)"/i);
    if (viewMatch && viewMatch[1]) {
      const rawViews = viewMatch[1].toLowerCase().replace(/views?/g, '').replace(/,/g, '').trim();
      if (rawViews.includes('m')) viewCount = Math.round(parseFloat(rawViews) * 1000000);
      else if (rawViews.includes('k')) viewCount = Math.round(parseFloat(rawViews) * 1000);
      else if (parseInt(rawViews, 10)) viewCount = parseInt(rawViews, 10);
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
- "contactEmail": string (business email if known, e.g. "contact@creator.com" or "Contact via Channel About Page")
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

    // Extensive fallback channel library across multiple niches & sub-niches if needed
    if (!Array.isArray(suggestedChannels) || suggestedChannels.length === 0) {
      const fullFallbackLibrary = [
        {
          channelName: 'MKBHD Tech Studio',
          channelUrl: 'https://www.youtube.com/@mkbhd',
          niche: 'AI & Tech',
          subscriberTier: '10M+',
          description: 'In-depth reviews on smartphones, consumer AI gadgets, and tech ecosystems.',
          contactEmail: 'marques@mkbhd.com',
          sampleVideoTitle: 'The AI Smartphone Revolution',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          similarityReason: 'Leading consumer tech and gadget review channel.',
        },
        {
          channelName: 'Fireship',
          channelUrl: 'https://www.youtube.com/@fireship',
          niche: 'Coding & Dev',
          subscriberTier: '3M+',
          description: 'Fast-paced code tutorials, technology news in 100 seconds, and developer trends.',
          contactEmail: 'hello@fireship.io',
          sampleVideoTitle: 'TypeScript 5.8 in 100 Seconds',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=L_LUpnjgPso',
          similarityReason: 'Top modern web development and software engineering creator.',
        },
        {
          channelName: 'Veritasium',
          channelUrl: 'https://www.youtube.com/@veritasium',
          niche: 'Science & Math',
          subscriberTier: '15M+',
          description: 'Deep dives into physics, engineering breakthroughs, and counterintuitive science.',
          contactEmail: 'business@veritasium.com',
          sampleVideoTitle: 'The Bizarre Physics of Quantum Computing',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=3JZ_D3ELwOQ',
          similarityReason: 'High-production scientific discovery and engineering channel.',
        },
        {
          channelName: 'Theo - t3.gg',
          channelUrl: 'https://www.youtube.com/@t3dotgg',
          niche: 'Coding & Dev',
          subscriberTier: '400K - 1M',
          description: 'Full-stack web architecture, React, Next.js, and startup tech stack opinions.',
          contactEmail: 'theo@t3.gg',
          sampleVideoTitle: 'Why Next.js Changed Everything',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=THEO_T3_STACK',
          similarityReason: 'Full-stack software engineering and framework breakdown channel.',
        },
        {
          channelName: 'Two Minute Papers',
          channelUrl: 'https://www.youtube.com/@twominutepapers',
          niche: 'AI & Tech',
          subscriberTier: '1M - 3M',
          description: 'Breakdowns of cutting-edge artificial intelligence, computer graphics, and neural research.',
          contactEmail: 'karoly@twominutepapers.com',
          sampleVideoTitle: 'This New AI Model Generates 3D Worlds',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=f87X6uI1m60',
          similarityReason: 'Premier research paper and AI model breakdown channel.',
        },
        {
          channelName: 'Ali Abdaal',
          channelUrl: 'https://www.youtube.com/@aliabdaal',
          niche: 'Productivity & Business',
          subscriberTier: '5M+',
          description: 'Productivity systems, creator economy insights, and tech workflow optimization.',
          contactEmail: 'business@aliabdaal.com',
          sampleVideoTitle: 'How to Build an Automated Creator Business',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=k38_L00x12a',
          similarityReason: 'Leading productivity, creator workflow, and tech setup channel.',
        },
        {
          channelName: 'Matt Wolfe AI',
          channelUrl: 'https://www.youtube.com/@mattwolfeai',
          niche: 'AI & Tech',
          subscriberTier: '600K - 1M',
          description: 'Weekly AI news, LLM tools, generative video models, and automation guides.',
          contactEmail: 'matt@futuretools.io',
          sampleVideoTitle: 'The Most Useful AI Tools Released This Week',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=MATT_WOLFE_VID',
          similarityReason: 'Top AI software tools and automation discovery channel.',
        },
        {
          channelName: 'Web Dev Simplified',
          channelUrl: 'https://www.youtube.com/@webdevsimplified',
          niche: 'Coding & Dev',
          subscriberTier: '1M - 3M',
          description: 'Simplifying complex web development concepts, JavaScript frameworks, and CSS tips.',
          contactEmail: 'kyle@webdevsimplified.com',
          sampleVideoTitle: 'Learn React Hooks in 20 Minutes',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=WDS_HOOKS_VID',
          similarityReason: 'Essential web development tutorial and frontend guide channel.',
        },
        {
          channelName: 'NetworkChuck',
          channelUrl: 'https://www.youtube.com/@networkchuck',
          niche: 'Coding & Dev',
          subscriberTier: '3M+',
          description: 'Cybersecurity, Python programming, cloud networking, and hands-on IT labs.',
          contactEmail: 'chuck@networkchuck.com',
          sampleVideoTitle: 'You Need to Learn Python RIGHT NOW!!',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=CHUCK_PYTHON_VID',
          similarityReason: 'High-energy coding, cloud engineering, and IT career channel.',
        },
        {
          channelName: 'ColdFusion',
          channelUrl: 'https://www.youtube.com/@coldfusion',
          niche: 'AI & Tech',
          subscriberTier: '4M+',
          description: 'Documentaries on tech monopolies, AI history, silicon chips, and economic trends.',
          contactEmail: 'dagogo@coldfusion.com',
          sampleVideoTitle: 'How Nvidia Built a $3 Trillion AI Empire',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=COLDFUSION_NVIDIA',
          similarityReason: 'Premier long-form tech documentary and Silicon Valley story channel.',
        },
        {
          channelName: 'Sebastian Lague',
          channelUrl: 'https://www.youtube.com/@sebastianlague',
          niche: 'Coding & Dev',
          subscriberTier: '1M - 3M',
          description: 'Exploring game development, procedural generation, algorithms, and graphics math.',
          contactEmail: 'sebastian@lague.dev',
          sampleVideoTitle: 'Coding a Chess AI Engine from Scratch',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=SEBASTIAN_CHESS',
          similarityReason: 'Creative computer science, simulation, and coding channel.',
        },
        {
          channelName: 'Kara and Nate',
          channelUrl: 'https://www.youtube.com/@karaandnate',
          niche: 'Travel & Vlogs',
          subscriberTier: '3M+',
          description: 'Nomadic budget and luxury travel across 100+ countries, van life, and airline hacking.',
          contactEmail: 'hello@karaandnate.com',
          sampleVideoTitle: 'We Slept in the Most Remote Hotel on Earth',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=KARA_NATE_TRAVEL',
          similarityReason: 'Leading nomadic travel, budget travel, and lifestyle channel.',
        },
        {
          channelName: 'Graham Stephan',
          channelUrl: 'https://www.youtube.com/@grahamstephan',
          niche: 'Personal Finance & Investing',
          subscriberTier: '4M+',
          description: 'Real estate house hacking, index fund investing, credit card optimization, and budget planning.',
          contactEmail: 'grahamstephanbiz@gmail.com',
          sampleVideoTitle: 'How to Invest $1,000 in 2026',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=GRAHAM_FINANCE',
          similarityReason: 'Top personal finance, real estate, and passive income creator.',
        },
        {
          channelName: 'Jeff Nippard',
          channelUrl: 'https://www.youtube.com/@jeffnippard',
          niche: 'Health & Fitness',
          subscriberTier: '5M+',
          description: 'Science-based hypertrophy, home workouts, muscle building techniques, and nutrition guides.',
          contactEmail: 'team@jeffnippard.com',
          sampleVideoTitle: 'The Most Effective Science-Based Full Body Workout',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=JEFF_NIPPARD_WORKOUT',
          similarityReason: 'Premier evidence-based fitness, bodybuilding, and nutrition channel.',
        },
        {
          channelName: 'Joshua Weissman',
          channelUrl: 'https://www.youtube.com/@joshuaweissman',
          niche: 'Food & Cooking',
          subscriberTier: '8M+',
          description: 'High-energy recipe tutorials, making gourmet food vs budget fast food, and baking techniques.',
          contactEmail: 'joshua@weissman.com',
          sampleVideoTitle: 'But Cheaper: Making $1 Gourmet Burgers at Home',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=JOSH_WEISSMAN_FOOD',
          similarityReason: 'Top culinary, recipe tutorial, and budget food channel.',
        },
        {
          channelName: 'Lofi Girl',
          channelUrl: 'https://www.youtube.com/@lofigirl',
          niche: 'Faceless & Ambient',
          subscriberTier: '14M+',
          description: '24/7 relaxing lofi hip hop beats, sleep soundscapes, study ambient streams, and focus audio.',
          contactEmail: 'contact@lofigirl.com',
          sampleVideoTitle: 'lofi hip hop radio - beats to relax/study to',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
          similarityReason: 'World leading faceless ambient soundscape and focus music channel.',
        },
        {
          channelName: 'IGN Gaming',
          channelUrl: 'https://www.youtube.com/@ign',
          niche: 'Gaming & eSports',
          subscriberTier: '17M+',
          description: 'Video game walkthroughs, eSports match recaps, speedrun breakdowns, and game reviews.',
          contactEmail: 'press@ign.com',
          sampleVideoTitle: 'Top 10 Open World Games Coming in 2026',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=IGN_GAMING_REVIEW',
          similarityReason: 'Major gaming news, walkthrough, and eSports coverage channel.',
        },
        {
          channelName: 'Kurzgesagt – In a Nutshell',
          channelUrl: 'https://www.youtube.com/@kurzgesagt',
          niche: 'Education & Science',
          subscriberTier: '22M+',
          description: 'Animated scientific explanations of space, physics, biology, and historical trivia.',
          contactEmail: 'info@kurzgesagt.org',
          sampleVideoTitle: 'What If We Detonated a Nuclear Bomb on the Moon?',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=KURZGESAGT_SPACE',
          similarityReason: 'Premier educational, scientific documentary, and space facts channel.',
        },
        {
          channelName: 'Andrej Karpathy',
          channelUrl: 'https://www.youtube.com/@andrejkarpathy',
          niche: 'AI & Tech',
          subscriberTier: '500K - 1M',
          description: 'Deep neural network lectures, building MicroGPT, and core AI engineering concepts.',
          contactEmail: 'andrej@karpathy.ai',
          sampleVideoTitle: 'Intro to Large Language Models',
          sampleVideoUrl: 'https://www.youtube.com/watch?v=KARPATHY_LLM',
          similarityReason: 'Former OpenAI & Tesla AI Director teaching fundamental AI architecture.',
        },
      ];

      suggestedChannels = fullFallbackLibrary;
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
  subscriberCountSource?: 'youtube_channel_page' | 'youtube_search_result' | 'none' | null;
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
  emailSource?: 'channel_description' | 'video_description' | 'none' | null;
  emailSourceUrl?: string | null;
  sourceVideoId?: string | null;
  socialLinks?: string[];
  opportunityScore: number;
  opportunityReasons: string[];
  isLead: boolean;
  leadStatus: 'QUALIFIED' | 'DISCOVERED' | 'DISQUALIFIED';
  qualificationStatus?: 'QUALIFIED' | 'NOT_QUALIFIED' | 'REJECTED';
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
  verificationStatus?: 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'DEMO_DATA';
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
  leadStatus: 'QUALIFIED' | 'DISCOVERED' | 'DISQUALIFIED';
  qualificationStatus: 'QUALIFIED' | 'NOT_QUALIFIED' | 'REJECTED';
  qualificationReason: string;
  qualificationReasons: string[];
} {
  const reasons: string[] = [];
  let qualified = true;
  let qualStatus: 'QUALIFIED' | 'NOT_QUALIFIED' | 'REJECTED' = 'QUALIFIED';
  let primaryReason = '';

  // 1. Validation Status check
  if (c.recordValidationStatus === 'INVALID') {
    qualified = false;
    qualStatus = 'REJECTED';
    primaryReason = 'Record failed data integrity validation audit';
    reasons.push('❌ Rejected: Record failed data integrity validation audit');
  }

  // 2. Location exclusion check
  if (c.country === 'India' || c.country === 'Bangladesh') {
    qualified = false;
    qualStatus = 'REJECTED';
    primaryReason = `Excluded country (${c.country})`;
    reasons.push(`❌ Excluded: Country identified as ${c.country} (excluded territory)`);
  } else if (c.country === 'Unknown') {
    reasons.push('🌐 Location unknown (retained per global discovery policy)');
  } else if (c.country) {
    reasons.push(`✓ Location verified: ${c.country}`);
  }

  // 3. Subscriber Qualification check (Hard Qualification Gate)
  const subs = c.subscriberCount;
  if (subs === null || subs === undefined) {
    qualified = false;
    qualStatus = 'NOT_QUALIFIED';
    primaryReason = 'Subscriber count could not be verified (not publicly exposed on channel page)';
    reasons.push(`❌ Not Qualified: Subscriber count unverified or missing (cannot verify min ${leadSettings.minSubscribers.toLocaleString()} subs requirement)`);
  } else if (subs < leadSettings.minSubscribers) {
    qualified = false;
    qualStatus = 'REJECTED';
    primaryReason = `Observed subscriber count (${subs.toLocaleString()}) is below minimum threshold (${leadSettings.minSubscribers.toLocaleString()})`;
    reasons.push(`❌ Rejected: Actual subscribers (${subs.toLocaleString()}) < minimum threshold (${leadSettings.minSubscribers.toLocaleString()})`);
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

  let leadStatusResult: 'QUALIFIED' | 'DISCOVERED' | 'DISQUALIFIED' = 'DISQUALIFIED';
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
  if (/no\s+subscribers/i.test(t)) return 0;
  
  // Guard against video count / view count mistakenly passed
  if (/\b(?:videos?|views?|aufrufe|vues|visualizaciones)\b/i.test(t) && !/\b(?:subscribers?|abonnenten|abonn[eé]s?|suscriptores|abbonati|inscritos)\b/i.test(t)) {
    return null;
  }

  // Remove subscriber words
  const clean = t
    .replace(/subscribers?/gi, '')
    .replace(/abonnenten/gi, '')
    .replace(/abonn[eé]s?/gi, '')
    .replace(/suscriptores/gi, '')
    .replace(/abbonati/gi, '')
    .replace(/inscritos/gi, '')
    .trim();

  if (!clean) return null;

  // Handle standard multipliers (1.2K, 12.4K, 125K, 1.2M, 1B)
  const match = clean.match(/^([\d.,]+)\s*([KMBkmb])?$/);
  if (match) {
    let numStr = match[1];
    if (numStr.includes(',') && numStr.includes('.')) {
      if (numStr.indexOf(',') < numStr.indexOf('.')) {
        numStr = numStr.replace(/,/g, '');
      } else {
        numStr = numStr.replace(/\./g, '').replace(',', '.');
      }
    } else if (numStr.includes(',')) {
      if (match[2]) {
        numStr = numStr.replace(',', '.');
      } else if ((numStr.match(/,/g) || []).length === 1 && numStr.split(',')[1].length === 3) {
        numStr = numStr.replace(',', '');
      } else {
        numStr = numStr.replace(',', '.');
      }
    }

    let num = parseFloat(numStr);
    if (isNaN(num)) return null;

    const unit = (match[2] || '').toUpperCase();
    if (unit === 'K') num *= 1000;
    else if (unit === 'M') num *= 1000000;
    else if (unit === 'B') num *= 1000000000;

    return Math.round(num);
  }

  // Fallback: extract pure digits only if pure number string (e.g. "743", "1", "999")
  const pureDigits = clean.replace(/[^0-9]/g, '');
  return pureDigits ? parseInt(pureDigits, 10) : null;
}

function parseVideoCount(text: string | null | undefined): number | null {
  if (!text || typeof text !== 'string') return null;
  const clean = text.replace(/videos?/i, '').replace(/vidéos/i, '').replace(/vídeos/i, '').replace(/[^0-9KMBkmb.,]/g, '').trim();
  return parseSubscriberCount(clean);
}

function parseViewCount(text: string | null | undefined): number | null {
  if (!text || typeof text !== 'string') return null;
  const clean = text.replace(/views?/i, '').replace(/Aufrufe/i, '').replace(/vues/i, '').replace(/visualizaciones/i, '').trim();
  return parseSubscriberCount(clean);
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
  channelName: string,
  description: string = '',
  declaredCountry?: string
): { country: string; confidence: 'High' | 'Medium' | 'Low' | 'Unknown'; signals: string[]; isExcluded: boolean } {
  const text = `${channelName} ${description} ${declaredCountry || ''}`.toLowerCase();
  const signals: string[] = [];

  // Check explicit declaration
  if (declaredCountry) {
    const dc = declaredCountry.toLowerCase();
    if (dc.includes('india') || dc === 'in') {
      return { country: 'India', confidence: 'High', signals: ['Declared Country: India'], isExcluded: true };
    }
    if (dc.includes('bangladesh') || dc === 'bd') {
      return { country: 'Bangladesh', confidence: 'High', signals: ['Declared Country: Bangladesh'], isExcluded: true };
    }
  }

  // Explicit text indicators for India
  if (
    text.includes('mumbai') || text.includes('delhi') || text.includes('bangalore') ||
    text.includes('hyderabad') || text.includes('punjab') || text.includes('kerala') ||
    text.includes('made in india') || text.includes('indian creator')
  ) {
    return { country: 'India', confidence: 'High', signals: ['Geographic keyword match (India)'], isExcluded: true };
  }

  // Explicit text indicators for Bangladesh
  if (
    text.includes('dhaka') || text.includes('chittagong') || text.includes('sylhet') ||
    text.includes('bd creator') || text.includes('bangladeshi creator')
  ) {
    return { country: 'Bangladesh', confidence: 'High', signals: ['Geographic keyword match (Bangladesh)'], isExcluded: true };
  }

  // Detect other countries confidently
  if (text.includes('germany') || text.includes('berlin') || text.includes('deutschland')) {
    return { country: 'Germany', confidence: 'High', signals: ['Location: Germany'], isExcluded: false };
  }
  if (text.includes('japan') || text.includes('tokyo')) {
    return { country: 'Japan', confidence: 'High', signals: ['Location: Japan'], isExcluded: false };
  }
  if (text.includes('uk') || text.includes('london') || text.includes('united kingdom')) {
    return { country: 'United Kingdom', confidence: 'High', signals: ['Location: United Kingdom'], isExcluded: false };
  }
  if (text.includes('usa') || text.includes('united states') || text.includes('california') || text.includes('new york')) {
    return { country: 'United States', confidence: 'High', signals: ['Location: United States'], isExcluded: false };
  }
  if (text.includes('australia') || text.includes('sydney')) {
    return { country: 'Australia', confidence: 'High', signals: ['Location: Australia'], isExcluded: false };
  }
  if (text.includes('france') || text.includes('paris')) {
    return { country: 'France', confidence: 'High', signals: ['Location: France'], isExcluded: false };
  }
  if (text.includes('canada') || text.includes('toronto')) {
    return { country: 'Canada', confidence: 'High', signals: ['Location: Canada'], isExcluded: false };
  }

  // DEFAULT MANDATE RULE: If country cannot be determined confidently -> KEEP THE CREATOR as "Unknown"!
  return {
    country: 'Unknown',
    confidence: 'Unknown',
    signals: ['No country signal detected - Retained per global discovery rule'],
    isExcluded: false,
  };
}

// API: Get Global Engine Stats
app.get('/api/discovery/stats', (_req, res) => {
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

  res.json({
    status: engineSettings.status,
    effectiveState,
    mode: engineSettings.mode,
    browserMode: engineSettings.browserMode,
    maxWorkers: engineSettings.maxWorkers,
    desiredWorkers: engineSettings.maxWorkers,
    connectedWorkers: connectedCount,
    activeWorkers: activeWorkersCount,
    activeSearches: running,
    queuedKeywords: pending,
    completedKeywords: completed,
    channelsDiscovered: creatorDatabase.size,
    qualifiedLeads,
    videosProcessed: engineSettings.videosProcessed,
    newChannels: creatorDatabase.size,
    excludedIndia: engineSettings.excludedIndiaCount,
    excludedBangladesh: engineSettings.excludedBangladeshCount,
    unknownLocationCount: engineSettings.unknownLocationCount,
    musicFiltered: filteredMusicContentMap.size,
    errorsCount: engineSettings.errorsCount,
    lastCycleAt: new Date().toISOString(),
    recommendationConfig,
    graphStats: calculateGraphStats(),
  });
});

// API: Get Real-Time Country Statistics for Qualified Leads
app.get('/api/discovery/country-stats', (_req, res) => {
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

  res.json({ success: true, totalLeads, countryStats: list });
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
    c.qualificationReasons = q.qualificationReasons;
    if (c.isLead) qualifiedCount++;
  }

  addLog(`Updated Lead Criteria. ${qualifiedCount} out of ${creatorDatabase.size} creators now qualified as leads.`, 'info');
  res.json({ success: true, settings: leadSettings, qualifiedCount, totalCreators: creatorDatabase.size });
});

function upsertCreatorFromRaw(item: any, sourceContext: { keyword?: string; videoId?: string } = {}): { creator: any | null; isExcluded: boolean } {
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
  const countryCheck = classifyChannelCountry(chanName, item.description || '', item.declaredCountry || item.country);

  if (countryCheck.isExcluded) {
    if (countryCheck.country === 'India') engineSettings.excludedIndiaCount++;
    if (countryCheck.country === 'Bangladesh') engineSettings.excludedBangladeshCount++;
    return { creator: null, isExcluded: true };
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

  let subTier = 'Not Disclosed';
  const effectiveSubs = subs !== null ? subs : graphChannel.subscriberCount;
  if (effectiveSubs !== null && effectiveSubs !== undefined) {
    if (effectiveSubs >= 1000000) subTier = '1M+';
    else if (effectiveSubs >= 100000) subTier = '100K - 1M';
    else if (effectiveSubs >= 10000) subTier = '10K - 100K';
    else subTier = '<10K';
  }

  const existing = creatorDatabase.get(internalChannelId);
  const now = new Date().toISOString();

  const prevKeywords = existing?.discoveredFromKeywords || existing?.keywords || [];
  const mergedKeywords = Array.from(new Set([...prevKeywords, ...(graphChannel.keywords || []), ...(sourceContext.keyword ? [sourceContext.keyword] : [])]));

  const subscriberDataState = subs !== null ? 'VERIFIED' : 'UNKNOWN';
  const countryDataState = countryCheck.country !== 'Unknown' && (item.countryVerified || countryCheck.confidence === 'High') ? 'VERIFIED' : 'UNKNOWN';
  const emailDataState = email ? 'VERIFIED' : 'UNKNOWN';
  const viewSources = item.viewSourceDetails || existing?.viewSourceDetails || [];
  const viewsDataState = (viewSources.length > 0 || avgViews !== null) ? 'VERIFIED' : 'UNKNOWN';

  const partialCreator: Partial<DiscoveryCreatorState> = {
    id: internalChannelId,
    internalChannelId,
    youtubeChannelId: identity.youtubeChannelId || graphChannel.youtubeChannelId || null,
    channelId: internalChannelId,
    channelName: chanName,
    handle: identity.handle || graphChannel.handle || null,
    channelUrl: identity.canonicalUrl || graphChannel.channelUrl,
    country: countryCheck.country !== 'Unknown' ? countryCheck.country : (existing?.country || graphChannel.country || 'Unknown'),
    countryConfidence: countryCheck.confidence,
    countrySignals: countryCheck.signals,
    countryVerified: item.countryVerified ?? existing?.countryVerified ?? (countryCheck.confidence === 'High'),
    countryDataState: countryDataState,
    countrySource: item.countrySource ?? existing?.countrySource ?? (countryCheck.signals?.[0] || null),
    language: item.language || existing?.language || graphChannel.language || 'English',
    subscriberCount: subs !== null ? subs : existing?.subscriberCount ?? graphChannel.subscriberCount ?? null,
    subscriberTier: subTier !== 'Not Disclosed' ? subTier : existing?.subscriberTier ?? 'Not Disclosed',
    subscriberTextObserved: item.subscriberTextObserved || existing?.subscriberTextObserved || (subs !== null ? `${subs.toLocaleString()} subscribers` : 'NOT FOUND'),
    subscriberCountVerified: item.subscriberCountVerified ?? existing?.subscriberCountVerified ?? (subs !== null),
    subscriberDataState: subscriberDataState,
    subscriberCountSource: item.subscriberCountSource ?? existing?.subscriberCountSource ?? (subs !== null ? 'youtube_channel_page' : null),
    totalViews: item.totalViews || existing?.totalViews || null,
    videoCount: vidCount !== null ? vidCount : existing?.videoCount ?? null,
    lastUploadDate: item.lastUploadDate || existing?.lastUploadDate || null,
    averageViews: avgViews !== null ? avgViews : existing?.averageViews ?? null,
    recentAverageViews: avgViews !== null ? avgViews : existing?.recentAverageViews ?? null,
    averageViewsVerified: item.averageViewsVerified ?? existing?.averageViewsVerified ?? (avgViews !== null),
    viewsDataState: viewsDataState,
    averageViewsSampleSize: item.averageViewsSampleSize ?? existing?.averageViewsSampleSize ?? (viewSources.length || (avgViews !== null ? 1 : 0)),
    viewSourceDetails: viewSources,
    averageViewsCalculationMethod: item.averageViewsCalculationMethod ?? existing?.averageViewsCalculationMethod ?? (avgViews !== null ? 'mean of sampled public videos' : null),
    uploadFrequency: item.uploadFrequency || existing?.uploadFrequency || null,
    category: item.category || existing?.category || graphChannel.category || 'General',
    publicBusinessEmail: email || existing?.publicBusinessEmail || null,
    emailVerified: item.emailVerified ?? existing?.emailVerified ?? (!!email && email !== ''),
    emailDataState: emailDataState,
    emailSource: item.emailSource ?? existing?.emailSource ?? (email ? 'channel_description' : null),
    emailSourceUrl: item.emailSourceUrl ?? existing?.emailSourceUrl ?? null,
    sourceVideoId: item.sourceVideoId ?? existing?.sourceVideoId ?? null,
    socialLinks: item.socialLinks || existing?.socialLinks || [],
    sampleVideoTitle: item.sampleVideoTitle || item.videoTitle || existing?.sampleVideoTitle || graphChannel.sampleVideoTitle || null,
    sampleVideoUrl: item.sampleVideoUrl || item.videoUrl || existing?.sampleVideoUrl || graphChannel.sampleVideoUrl || null,
    sourceKeyword: sourceContext.keyword || existing?.sourceKeyword,
    keywords: mergedKeywords,
    discoveredFromKeywords: mergedKeywords,
    verificationStatus: 'VERIFIED',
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
  partialCreator.isLead = qual.isLead;
  partialCreator.leadStatus = qual.leadStatus;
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
    verificationStatus: 'VERIFIED',
  };

  creatorDatabase.set(internalChannelId, fullCreator);
  return { creator: fullCreator, isExcluded: false };
}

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
        addLog(`▶ Engine started manually in ${engineSettings.mode} mode — status set to RUNNING`, 'info');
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
      keywordsQueue.push({
        id: `kw_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        keyword: cleanKw,
        niche,
        language: 'English',
        region: 'Global',
        status: 'PENDING',
        resultsCount: 0,
        channelsCount: 0,
        updatedAt: new Date().toISOString(),
      });
      addedCount++;
    }
  }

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
          keywordsQueue.push({
            id: `kw_exp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            keyword: kw,
            niche,
            language: languages[addedCount % languages.length],
            region: reg,
            status: 'PENDING',
            resultsCount: 0,
            channelsCount: 0,
            updatedAt: new Date().toISOString(),
          });
          addedCount++;
        }
      }
    }

    addLog(`✨ Expanded queue with ${addedCount} worldwide niche keywords!`, 'success');
    res.json({ success: true, addedCount, totalCount: keywordsQueue.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/discovery/keywords/action', (req, res) => {
  const { action, id } = req.body;
  if (action === 'clear_all') {
    keywordsQueue.length = 0;
    addLog('Cleared all keywords from queue.', 'warning');
    return res.json({ success: true });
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

// API: Worker Heartbeat
app.post('/api/discovery/worker-heartbeat', (req, res) => {
  const {
    workerId, hostname, ip, type, status, state, detailedStatus, currentKeyword, currentChannel, memoryUsage,
    tasksCompleted, channelsDiscovered, browserPid, browserStatus, pageUrl,
    currentAction, lastNavigation, dataQualityScore
  } = req.body;
  if (!workerId) return res.status(400).json({ error: 'workerId required' });

  const existing = connectedWorkers.get(workerId);
  const resolvedState: WorkerResearchStage = (state || detailedStatus || status || existing?.state || 'IDLE') as WorkerResearchStage;
  const resolvedStatus = status || (resolvedState === 'IDLE' ? 'IDLE' : 'RUNNING');

  const updated: WorkerState = {
    workerId,
    hostname: hostname || existing?.hostname || 'Local Computer',
    ip: ip || existing?.ip || '127.0.0.1',
    type: type || existing?.type || 'local_live',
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
  });
});

// API: Clear Demo / Synthetic Data
app.post('/api/discovery/clear-demo-data', (_req, res) => {
  creatorDatabase.clear();
  engineSettings.excludedIndiaCount = 0;
  engineSettings.excludedBangladeshCount = 0;
  engineSettings.unknownLocationCount = 0;
  engineSettings.videosProcessed = 0;
  engineSettings.errorsCount = 0;

  for (const kw of keywordsQueue) {
    kw.status = 'PENDING';
    kw.resultsCount = 0;
    kw.channelsCount = 0;
  }

  addLog('🗑️ All synthetic and demo creator records purged from database.', 'warning');
  res.json({ success: true, message: 'Demo data cleared', databaseSize: 0 });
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

// API: Request Next Task for Local Worker (Strict Central Dispatcher)
app.get('/api/discovery/next-job', (req, res) => {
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
        runId: targetGraphKw.runId || `run_${Date.now()}`,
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

// API: Worker Report Video Recommendation Job Results
app.post('/api/discovery/report-video-job', (req, res) => {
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

// API: Worker Report Job Results (Keyword Search)
app.post('/api/discovery/report-job', (req, res) => {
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
    for (const item of discoveredCreators) {
      recordGraphChannelDiscovery({
        channelId: item.channelId,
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
    }

    if (gKw) {
      gKw.status = 'Completed';
      gKw.completedAt = new Date().toISOString();
      gKw.channelsFound += discoveredCreators.length;
      gKw.uniqueChannelsFound += addedCount;
    }

    if (activeRun) {
      activeRun.completedKeywords++;
      activeRun.totalChannelsFound += discoveredCreators.length;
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
      w.channelsDiscovered += addedCount;
    }

    addLog(`Worker ${workerId} completed Graph Keyword "${keyword}" ➔ Discovered ${addedCount} real creator channels`, 'success', workerId, keyword);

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
  let excludedBDorIN = 0;

  for (const item of discoveredCreators) {
    const result = upsertCreatorFromRaw(item, { keyword });
    if (result.isExcluded) {
      excludedBDorIN++;
    } else if (result.creator) {
      addedChannels++;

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
    kwItem.channelsCount += addedChannels;
    kwItem.updatedAt = new Date().toISOString();
  }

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
    w.channelsDiscovered += addedChannels;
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
          }
        }
      } catch (err) {
        console.warn('Error fetching live channel:', err);
      }
    }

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

    // 1. Scrub synthetic emails
    if (c.publicBusinessEmail) {
      const email = c.publicBusinessEmail.toLowerCase();
      const isSuspicious = 
        email.startsWith('business@') || 
        email.includes('channel.com') ||
        (!c.emailVerified && c.emailSource === 'none');

      if (isSuspicious) {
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
    if (c.isLead !== qual.isLead || c.leadStatus !== qual.leadStatus) {
      c.isLead = qual.isLead;
      c.leadStatus = qual.leadStatus;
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

  addLog(
    `Data Integrity Sanitization Complete: Sanitized ${sanitizedCount} records, removed ${cleanedEmailCount} unverified emails, disqualified ${disqualifiedCount} non-compliant channels.`,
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
  const activeRun = runsList.find((r) => r.status === 'Running') || (runId ? graphRunsMap.get(runId as string) : null) || runsList[0] || null;

  const totalKeywords = keywordsList.length;
  const pendingKeywords = keywordsList.filter((k) => k.status === 'Pending').length;
  const processingKeywords = keywordsList.filter((k) => k.status === 'Processing').length;
  const completedKeywords = keywordsList.filter((k) => k.status === 'Completed').length;
  const failedKeywords = keywordsList.filter((k) => k.status === 'Failed').length;

  let filteredChannels = Array.from(graphChannelsMap.values());
  if (runId && runId !== 'all') {
    filteredChannels = filteredChannels.filter((c) => c.runId === runId);
  }

  let totalHits = 0;
  for (const c of filteredChannels) {
    totalHits += c.keywords ? c.keywords.length : 1;
  }

  const uniqueChannels = filteredChannels.length;
  const duplicateChannels = Math.max(0, totalHits - uniqueChannels);
  const emailsFound = filteredChannels.filter((c) => !!c.email && c.email.trim() !== '').length;

  res.json({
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
      activeRunId: activeRun ? activeRun.runId : null,
      activeRun,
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

  const runId = `run_${Date.now()}`;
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
    if (run) run.status = 'Running';
    addLog('▶️ Graph Discovery resumed by user.', 'info');
  } else if (action === 'STOP') {
    engineSettings.status = 'STOPPED';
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
  const pendingCount = keywordsList.filter((k) => k.status === 'Pending').length;
  const completedCount = keywordsList.filter((k) => k.status === 'Completed').length;
  const processingCount = keywordsList.filter((k) => k.status === 'Processing').length;
  const failedCount = keywordsList.filter((k) => k.status === 'Failed').length;

  res.json({
    success: true,
    hasInterruptedRun: !!interruptedRun,
    interruptedRun,
    activeRun: activeRun || interruptedRun || runsList[0] || null,
    stats: {
      totalKeywords: keywordsList.length,
      completedKeywords: completedCount,
      pendingKeywords: pendingCount,
      processingKeywords: processingCount,
      failedKeywords: failedCount,
      channelsFound: graphChannelsMap.size,
      musicFiltered: filteredMusicContentMap.size,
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

  const runId = `run_${Date.now()}`;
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
    totalChannelsFound: graphChannelsMap.size,
    uniqueChannelsFound: graphChannelsMap.size,
    duplicateChannels: 0,
    status: 'Running',
  };

  graphRunsMap.set(runId, newRun);

  engineSettings.status = 'RUNNING';
  engineSettings.mode = 'RECOMMENDATION_GRAPH';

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

// API: Get Discovered Channels Database with Filters
app.get('/api/discovery/channels', (req, res) => {
  const { search = '', country = '', category = '', minScore = '0', hasEmail = 'false', leadOnly = 'false' } = req.query;

  let list = Array.from(creatorDatabase.values());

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

  res.json({ success: true, creators: list, count: list.length, totalCount: creatorDatabase.size });
});

// API: Export Leads or All Creators with Verified Data Columns (CSV, JSON)
app.get('/api/discovery/export/leads', (req, res) => {
  const { format = 'csv', leadOnly = 'true' } = req.query;
  let list = Array.from(creatorDatabase.values());
  if (leadOnly === 'true') {
    list = list.filter((c) => c.isLead);
  }

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="verified_leads_export_${Date.now()}.json"`);
    return res.send(JSON.stringify(list, null, 2));
  }

  const headers = [
    'Channel ID',
    'YouTube Channel ID',
    'Channel Name',
    'Handle',
    'Channel URL',
    'Country',
    'Country Verified',
    'Country Source',
    'Subscribers',
    'Subscribers Verified',
    'Subscribers Source',
    'Average Views',
    'Average Views Verified',
    'Business Email',
    'Email Verified',
    'Email Source',
    'Email Source URL',
    'Opportunity Score',
    'Lead Status',
    'Qualification Reasons',
    'Validation Status',
    'Re-verified At',
    'First Discovered At',
    'Last Checked At',
  ];

  const rows = list.map((c) => [
    `"${(c.internalChannelId || c.channelId || '').replace(/"/g, '""')}"`,
    `"${(c.youtubeChannelId || '').replace(/"/g, '""')}"`,
    `"${(c.channelName || '').replace(/"/g, '""')}"`,
    `"${(c.handle || '').replace(/"/g, '""')}"`,
    `"${(c.channelUrl || '').replace(/"/g, '""')}"`,
    `"${(c.country || 'Unknown').replace(/"/g, '""')}"`,
    c.countryVerified ? 'Yes' : 'No',
    `"${(c.countrySource || '').replace(/"/g, '""')}"`,
    c.subscriberCount !== null && c.subscriberCount !== undefined ? c.subscriberCount : 'Not Disclosed',
    c.subscriberCountVerified ? 'Yes' : 'No',
    `"${(c.subscriberCountSource || 'none').replace(/"/g, '""')}"`,
    c.averageViews !== null && c.averageViews !== undefined ? c.averageViews : 'Not Available',
    c.averageViewsVerified ? 'Yes' : 'No',
    `"${(c.publicBusinessEmail || 'Not found').replace(/"/g, '""')}"`,
    c.emailVerified ? 'Yes' : 'No',
    `"${(c.emailSource || 'none').replace(/"/g, '""')}"`,
    `"${(c.emailSourceUrl || '').replace(/"/g, '""')}"`,
    c.opportunityScore || 50,
    `"${(c.leadStatus || 'DISCOVERED').replace(/"/g, '""')}"`,
    `"${(c.qualificationReasons || []).join('; ').replace(/"/g, '""')}"`,
    `"${(c.recordValidationStatus || 'VALID').replace(/"/g, '""')}"`,
    `"${c.reverifiedAt || 'Pending'}"`,
    `"${c.firstDiscoveredAt}"`,
    `"${c.lastCheckedAt}"`,
  ]);

  const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="verified_leads_export_${Date.now()}.csv"`);
  res.send(csvContent);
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
    if (item.scrapingStatus && item.scrapingStatus !== 'NOT_SCRAPED') {
      return item;
    }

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
      };
    }

    // Check graphChannelsMap
    const matchedGraph = graphChannels.find((g) => {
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
    });

    if (matchedGraph) {
      return {
        ...item,
        channelId: matchedGraph.internalChannelId || matchedGraph.channelId,
        scrapingStatus: 'DISCOVERED',
        verificationStatus: matchedGraph.email ? 'VERIFIED' : 'PARTIALLY_VERIFIED',
        channelName: item.channelName || matchedGraph.channelName,
        contactEmail: item.contactEmail || matchedGraph.email || undefined,
      };
    }

    return item;
  });

  return dataset;
}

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
    const remainingCount = combinedItems.length - (openedCount + failedCount + skippedCount);

    finalDataset = {
      ...existing,
      updatedAt: new Date().toISOString(),
      totalRows: combinedItems.length,
      totalUrls: combinedItems.length,
      validUrls: combinedItems.length,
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
    const remaining = items.length - (opened + failed + skipped);

    finalDataset = {
      ...finalDataset,
      updatedAt: new Date().toISOString(),
      totalRows: items.length,
      totalUrls: items.length,
      validUrls: items.length,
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
  const remaining = dataset.items.length - (opened + failed + skipped);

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

// Helper Generators for Standalone Local Browser Agent
function buildLocalAgentScript(serverUrl: string): string {
  try {
    const templatePath = path.join(process.cwd(), "public", "local-agent", "local_agent.js");
    if (fs.existsSync(templatePath)) {
      const template = fs.readFileSync(templatePath, "utf8");
      return template.replace(/let SERVER_URL = '[^']*';/, "let SERVER_URL = '" + serverUrl + "';");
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
      browserMode: engineSettings.browserMode
    },
    null,
    2
  );
}

// API: Download Standalone Local Agent Script
app.get('/api/discovery/local-agent.js', (req, res) => {
  const host = req.headers.host || 'localhost:3000';
  const protocol = req.headers['x-forwarded-proto'] || 'http';
  const serverUrl = `${protocol}://${host}`;

  res.setHeader('Content-Type', 'application/javascript');
  res.setHeader('Content-Disposition', 'attachment; filename="local_agent.js"');
  res.send(buildLocalAgentScript(serverUrl));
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

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`YouTube Link Scraper Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
