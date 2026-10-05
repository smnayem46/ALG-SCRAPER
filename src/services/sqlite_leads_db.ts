/**
 * ╔═══════════════════════════════════════════════════════════════════════════╗
 * ║   LOCAL SQLITE LEADS DATABASE ENGINE (ADDITIVE MODULE)                    ║
 * ║   Strict channel_id deduplication, email protection, ISO dates & history   ║
 * ║   Keyword tracking (creator_keywords) & Discovery events (discovery_events)║
 * ║   Transaction safety (BEGIN / COMMIT / ROLLBACK) & WAL Mode               ║
 * ╚═══════════════════════════════════════════════════════════════════════════╝
 * Target default: E:\scraper\data\youtube_leads.db
 * Backup target:  E:\scraper\data\backup\
 */

import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

export interface SqliteCreatorRow {
  id: number;
  channel_id: string;
  channel_url: string | null;
  channel_name: string | null;
  handle: string | null;
  subscriber_count: number | null;
  subscriber_status: string;
  country: string | null;
  country_status: string;
  business_email: string | null;
  email_status: string;
  video_id: string | null;
  video_url: string | null;
  video_title: string | null;
  view_count: number | null;
  view_status: string;
  qualified: number;
  first_discovered_at: string;
  last_seen_at: string;
  last_updated_at: string;
}

export interface SqliteCreatorHistoryRow {
  id: number;
  channel_id: string;
  subscriber_count: number | null;
  view_count: number | null;
  business_email: string | null;
  country: string | null;
  qualified: number;
  observed_at: string;
}

export interface SqliteSaveJobResult {
  success: boolean;
  newCreators: number;
  duplicateCreators: number;
  updatedCreators: number;
  newKeywordLinks: number;
  discoveryEvents: number;
  inserted: number;
  updated: number;
  duplicates: number;
  failed: number;
  keywordsLinked: number;
  eventsRecorded: number;
  totalProcessed: number;
  error?: string;
}

export interface SqliteSaveCreatorsResult {
  success: boolean;
  newCreators: number;
  duplicateCreators: number;
  updatedCreators: number;
  newKeywordLinks: number;
  discoveryEvents: number;
  inserted: number;
  updated: number;
  duplicates: number;
  failed: number;
  totalProcessed: number;
  error?: string;
}

export interface SqliteCreatorKeywordRow {
  id: number;
  channel_id: string;
  keyword: string;
  first_discovered_at: string;
  last_seen_at: string;
}

export interface SqliteDiscoveryEventRow {
  id: number;
  channel_id: string;
  keyword: string | null;
  video_id: string | null;
  discovered_at: string;
}

export interface SqliteDbStats {
  totalCreators: number;
  qualifiedCount: number;
  verifiedEmailsCount: number;
  totalSnapshots: number;
  totalKeywordsLinked?: number;
  totalDiscoveryEvents?: number;
  dbPath: string;
  backupDir?: string;
  driver: string;
}

export interface ScrapedJobPayload {
  keyword?: string | null;
  videoId?: string | null;
  discovered?: any[];
  excluded?: any[];
  creators?: any[];
  timestamp?: string;
}

let dbInstance: any = null;
let activeDbPath: string = '';

/**
 * Resolve the target SQLite database path with automatic folder creation.
 * Target default: E:\scraper\data\youtube_leads.db
 * On Linux/macOS or non-Windows fallback: ./data/youtube_leads.db
 */
export function resolveDatabasePath(customPath?: string): string {
  if (customPath && typeof customPath === 'string' && customPath.trim() !== '') {
    const p = customPath.trim();
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        // Ignored
      }
    }
    return p;
  }

  if (process.env.SQLITE_DB_PATH && process.env.SQLITE_DB_PATH.trim() !== '') {
    const p = process.env.SQLITE_DB_PATH.trim();
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch {
        // Ignored
      }
    }
    return p;
  }

  // Windows: E:\scraper\data\youtube_leads.db
  if (process.platform === 'win32') {
    const targetWinPath = 'E:\\scraper\\data\\youtube_leads.db';
    try {
      const winDir = path.dirname(targetWinPath);
      if (!fs.existsSync(winDir)) {
        fs.mkdirSync(winDir, { recursive: true });
      }
      return targetWinPath;
    } catch {
      // If drive E: does not exist on this machine, fallback to local data folder
      const localDataDir = path.join(process.cwd(), 'data');
      if (!fs.existsSync(localDataDir)) {
        try {
          fs.mkdirSync(localDataDir, { recursive: true });
        } catch {
          // Ignored
        }
      }
      return path.join(localDataDir, 'youtube_leads.db');
    }
  }

  // Linux / Cloud Container / macOS
  const defaultDir = path.join(process.cwd(), 'data');
  if (!fs.existsSync(defaultDir)) {
    try {
      fs.mkdirSync(defaultDir, { recursive: true });
    } catch {
      // Ignored
    }
  }
  return path.join(defaultDir, 'youtube_leads.db');
}

/**
 * Resolve the target SQLite backup directory.
 * Target default on Windows: E:\scraper\data\backup\
 * On Linux/macOS or non-Windows fallback: ./data/backup/
 */
export function resolveBackupDir(customDir?: string): string {
  if (customDir && typeof customDir === 'string' && customDir.trim() !== '') {
    const d = customDir.trim();
    if (!fs.existsSync(d)) {
      try {
        fs.mkdirSync(d, { recursive: true });
      } catch {
        // Ignored
      }
    }
    return d;
  }

  if (process.env.SQLITE_BACKUP_DIR && process.env.SQLITE_BACKUP_DIR.trim() !== '') {
    const d = process.env.SQLITE_BACKUP_DIR.trim();
    if (!fs.existsSync(d)) {
      try {
        fs.mkdirSync(d, { recursive: true });
      } catch {
        // Ignored
      }
    }
    return d;
  }

  // Windows: E:\scraper\data\backup\
  if (process.platform === 'win32') {
    const winBackupDir = 'E:\\scraper\\data\\backup';
    try {
      if (!fs.existsSync(winBackupDir)) {
        fs.mkdirSync(winBackupDir, { recursive: true });
      }
      return winBackupDir;
    } catch {
      const localBackupDir = path.join(process.cwd(), 'data', 'backup');
      if (!fs.existsSync(localBackupDir)) {
        try {
          fs.mkdirSync(localBackupDir, { recursive: true });
        } catch {
          // Ignored
        }
      }
      return localBackupDir;
    }
  }

  // Linux / Container / macOS
  const defaultBackupDir = path.join(process.cwd(), 'data', 'backup');
  if (!fs.existsSync(defaultBackupDir)) {
    try {
      fs.mkdirSync(defaultBackupDir, { recursive: true });
    } catch {
      // Ignored
    }
  }
  return defaultBackupDir;
}

/**
 * Create a timestamped backup of the database before any schema change or migration.
 * Never automatically deletes old backups.
 */
export function backupDatabase(reason: string = 'pre_migration'): { success: boolean; backupPath?: string; sizeBytes?: number; error?: string } {
  const finalDbPath = resolveDatabasePath();
  if (!fs.existsSync(finalDbPath)) {
    return { success: false, error: `Database file does not exist at ${finalDbPath}` };
  }

  const backupDir = resolveBackupDir();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 30);
  const backupFileName = `youtube_leads_backup_${timestamp}_${safeReason}.db`;
  const backupFilePath = path.join(backupDir, backupFileName);

  try {
    const db = dbInstance;
    if (db) {
      try {
        db.exec(`VACUUM INTO '${backupFilePath}';`);
        const stats = fs.statSync(backupFilePath);
        console.log(`[SQLite] 🛡️ Database backup created via VACUUM: ${backupFilePath} (${stats.size} bytes)`);
        return { success: true, backupPath: backupFilePath, sizeBytes: stats.size };
      } catch {
        // Fallback to file copy
        fs.copyFileSync(finalDbPath, backupFilePath);
        const stats = fs.statSync(backupFilePath);
        console.log(`[SQLite] 🛡️ Database backup created via file copy: ${backupFilePath} (${stats.size} bytes)`);
        return { success: true, backupPath: backupFilePath, sizeBytes: stats.size };
      }
    } else {
      fs.copyFileSync(finalDbPath, backupFilePath);
      const stats = fs.statSync(backupFilePath);
      return { success: true, backupPath: backupFilePath, sizeBytes: stats.size };
    }
  } catch (err: any) {
    console.error(`[SQLite] ❌ Backup failed: ${err.message}`);
    return { success: false, error: err.message };
  }
}

/**
 * Initialize SQLite database and ensure tables and indexes exist.
 * Never deletes or recreates existing data.
 */
export function getDatabase(targetPath?: string): any {
  if (dbInstance) {
    return dbInstance;
  }

  const finalPath = resolveDatabasePath(targetPath);
  activeDbPath = finalPath;

  // Auto-create directory if not existing
  const parentDir = path.dirname(finalPath);
  if (!fs.existsSync(parentDir)) {
    try {
      fs.mkdirSync(parentDir, { recursive: true });
    } catch {
      // Ignored
    }
  }

  // Ensure backup directory also exists
  resolveBackupDir();

  // Create an automatic safety backup before any schema check or migration if database already exists
  try {
    if (fs.existsSync(finalPath) && fs.statSync(finalPath).size > 0 && !finalPath.includes('test_sqlite')) {
      backupDatabase('startup_auto_protect');
    }
  } catch (backupErr: any) {
    console.warn(`[SQLite] Auto safety backup notice: ${backupErr.message}`);
  }

  // Use native DatabaseSync from node:sqlite
  const DatabaseSyncClass: any = DatabaseSync;

  if (!DatabaseSyncClass) {
    console.warn('[SQLite] Notice: DatabaseSync not available.');
    return null;
  }

  try {
    dbInstance = new DatabaseSyncClass(finalPath);

    // Enable WAL mode for high concurrency and crash resilience with safe durability settings
    try {
      dbInstance.exec('PRAGMA journal_mode = WAL;');
      dbInstance.exec('PRAGMA synchronous = FULL;');
      dbInstance.exec('PRAGMA foreign_keys = ON;');
    } catch {
      // Wal mode pragma is optional
    }

    // 1. CREATORS TABLE (Strict channel_id deduplication)
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS creators (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id TEXT NOT NULL UNIQUE,
        channel_url TEXT,
        channel_name TEXT,
        handle TEXT,
        subscriber_count INTEGER,
        subscriber_status TEXT DEFAULT 'UNKNOWN',
        country TEXT,
        country_status TEXT DEFAULT 'UNKNOWN',
        business_email TEXT,
        email_status TEXT DEFAULT 'UNKNOWN',
        video_id TEXT,
        video_url TEXT,
        video_title TEXT,
        view_count INTEGER,
        view_status TEXT DEFAULT 'UNKNOWN',
        qualified INTEGER DEFAULT 0,
        first_discovered_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        last_updated_at TEXT NOT NULL
      );
    `);

    // UNIQUE INDEX ON channel_id
    dbInstance.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_creators_channel_id ON creators(channel_id);
    `);

    // 2. CREATOR HISTORY TABLE (Chronological observation snapshots)
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS creator_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id TEXT NOT NULL,
        subscriber_count INTEGER,
        view_count INTEGER,
        business_email TEXT,
        country TEXT,
        qualified INTEGER DEFAULT 0,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_creator_history_channel_id ON creator_history(channel_id);
      CREATE INDEX IF NOT EXISTS idx_creator_history_observed_at ON creator_history(observed_at);
    `);

    // 3. CREATOR KEYWORDS TABLE (Keyword association & history)
    // UNIQUE constraint on channel_id + keyword
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS creator_keywords (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id TEXT NOT NULL,
        keyword TEXT NOT NULL,
        first_discovered_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        UNIQUE(channel_id, keyword)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_keywords_channel_keyword ON creator_keywords(channel_id, keyword);
      CREATE INDEX IF NOT EXISTS idx_creator_keywords_keyword ON creator_keywords(keyword);
    `);

    // 4. DISCOVERY EVENTS TABLE (Append-only log of every discovery event)
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS discovery_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id TEXT NOT NULL,
        keyword TEXT,
        video_id TEXT,
        discovered_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_discovery_events_channel_id ON discovery_events(channel_id);
      CREATE INDEX IF NOT EXISTS idx_discovery_events_keyword ON discovery_events(keyword);
      CREATE INDEX IF NOT EXISTS idx_discovery_events_discovered_at ON discovery_events(discovered_at);
    `);

    console.log(`[SQLite] ✅ Connected to SQLite database: ${finalPath}`);
    return dbInstance;
  } catch (err: any) {
    console.error(`[SQLite] ❌ Failed to initialize SQLite database at ${finalPath}:`, err.message);
    dbInstance = null;
    return null;
  }
}

/**
 * Normalizes YouTube Channel URLs for reliable deduplication.
 * - removes tracking parameters (?si=..., ?sub_confirmation=...)
 * - normalizes youtube.com/channel/...
 * - normalizes youtube.com/@handle/...
 * - removes trailing slash
 * - handles protocol/subdomain variations (m.youtube.com, youtu.be, http vs https)
 * - treats equivalent URL forms as the same channel identity
 */
export function normalizeChannelUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let url = rawUrl.trim();
  // Strip tracking parameters and anchors
  url = url.split('?')[0].split('#')[0];
  // Remove trailing slashes
  url = url.replace(/\/+$/, '');

  // 1. Channel ID URL: /channel/(UC[a-zA-Z0-9_-]+)
  const ucMatch = url.match(/(?:youtube\.com|youtu\.be)\/channel\/(UC[a-zA-Z0-9_-]+)/i);
  if (ucMatch) {
    return `https://www.youtube.com/channel/${ucMatch[1]}`;
  }

  // 2. Handle URL: /@([a-zA-Z0-9_.-]+)
  const handleMatch = url.match(/(?:youtube\.com|youtu\.be)\/@([a-zA-Z0-9_.-]+)/i);
  if (handleMatch) {
    return `https://www.youtube.com/@${handleMatch[1].toLowerCase()}`;
  }

  // 3. Custom / User URL: /c/([a-zA-Z0-9_.-]+) or /user/([a-zA-Z0-9_.-]+)
  const customMatch = url.match(/(?:youtube\.com|youtu\.be)\/(?:c|user)\/([a-zA-Z0-9_.-]+)/i);
  if (customMatch) {
    return `https://www.youtube.com/c/${customMatch[1].toLowerCase()}`;
  }

  // 4. Naked handle /@handle without domain
  if (url.startsWith('@')) {
    return `https://www.youtube.com/@${url.slice(1).toLowerCase()}`;
  }

  // 5. Generic fallback
  return url.replace(/^https?:\/\/(?:[a-zA-Z0-9-]+\.)?youtube\.com/i, 'https://www.youtube.com');
}

/**
 * Extracts canonical channel identity from any scraper format.
 * - PRIMARY IDENTITY: Canonical YouTube channel_id (UC...) if available
 * - SECONDARY IDENTITY: Normalized handle (@handle) or canonical normalized YouTube channel URL
 * - NEVER uses synthetic internal IDs (CH_...) if real UC... or @handle is available
 * - NEVER uses channel name alone, email alone, video ID alone, or keyword alone
 */
export function extractCanonicalChannelId(item: any): string | null {
  if (!item) return null;

  // If item is a string
  if (typeof item === 'string') {
    const s = item.trim();
    if (!s) return null;
    const ucMatch = s.match(/(UC[a-zA-Z0-9_-]{22})/);
    if (ucMatch) return ucMatch[1];
    if (s.startsWith('@')) {
      const cleanH = s.replace(/^[/\s]+/, '').split(/[/?#]/)[0].toLowerCase();
      if (cleanH.length > 1) return cleanH;
    }
    const handleMatch = s.match(/@([a-zA-Z0-9_.-]+)/);
    if (handleMatch) return `@${handleMatch[1].toLowerCase().split(/[/?#]/)[0]}`;
    if (s.startsWith('http')) return normalizeChannelUrl(s);
    return s;
  }

  // 1. PRIMARY UNIQUE CANONICAL IDENTITY: Real YouTube Channel ID (UC...)
  if (typeof item.youtubeChannelId === 'string' && item.youtubeChannelId.trim()) {
    const trimmed = item.youtubeChannelId.trim();
    if (/^UC[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  }
  if (typeof item.youtube_channel_id === 'string' && item.youtube_channel_id.trim()) {
    const trimmed = item.youtube_channel_id.trim();
    if (/^UC[a-zA-Z0-9_-]{10,}$/.test(trimmed)) return trimmed;
  }
  if (typeof item.channel_id === 'string' && /^UC[a-zA-Z0-9_-]{10,}$/.test(item.channel_id.trim())) {
    return item.channel_id.trim();
  }
  if (typeof item.channelId === 'string' && /^UC[a-zA-Z0-9_-]{10,}$/.test(item.channelId.trim())) {
    return item.channelId.trim();
  }

  // Check URL for /channel/(UC...)
  const rawUrl = item.channelUrl || item.channel_url;
  if (typeof rawUrl === 'string' && rawUrl.trim()) {
    const ucMatch = rawUrl.match(/\/channel\/(UC[a-zA-Z0-9_-]+)/i);
    if (ucMatch) return ucMatch[1];
  }

  // 2. SECONDARY CANONICAL IDENTITY: Normalized Handle (@handle)
  if (typeof item.handle === 'string' && item.handle.trim()) {
    const h = item.handle.trim().replace(/^@/, '').toLowerCase().split(/[/?#]/)[0];
    if (h) return `@${h}`;
  }
  if (typeof rawUrl === 'string' && rawUrl.trim()) {
    const handleMatch = rawUrl.match(/@([a-zA-Z0-9_.-]+)/);
    if (handleMatch) {
      const h = handleMatch[1].toLowerCase().split(/[/?#]/)[0];
      if (h) return `@${h}`;
    }
  }
  if (typeof item.channel_id === 'string' && item.channel_id.trim().startsWith('@')) {
    const h = item.channel_id.trim().replace(/^@/, '').toLowerCase().split(/[/?#]/)[0];
    if (h) return `@${h}`;
  }
  if (typeof item.channelId === 'string' && item.channelId.trim().startsWith('@')) {
    const h = item.channelId.trim().replace(/^@/, '').toLowerCase().split(/[/?#]/)[0];
    if (h) return `@${h}`;
  }

  // 3. TERTIARY IDENTITY: Canonical normalized YouTube URL
  if (typeof rawUrl === 'string' && rawUrl.trim()) {
    const normalized = normalizeChannelUrl(rawUrl);
    if (normalized) return normalized;
  }

  // 4. FALLBACK: Other non-synthetic channel IDs
  if (typeof item.channel_id === 'string' && item.channel_id.trim() && !item.channel_id.trim().startsWith('CH_')) {
    return item.channel_id.trim();
  }
  if (typeof item.channelId === 'string' && item.channelId.trim() && !item.channelId.trim().startsWith('CH_')) {
    return item.channelId.trim();
  }
  if (typeof item.canonicalId === 'string' && item.canonicalId.trim()) {
    return item.canonicalId.trim();
  }

  // 5. LAST RESORT: Internal Channel ID
  if (typeof item.channel_id === 'string' && item.channel_id.trim()) {
    return item.channel_id.trim();
  }
  if (typeof item.channelId === 'string' && item.channelId.trim()) {
    return item.channelId.trim();
  }
  if (typeof item.internalChannelId === 'string' && item.internalChannelId.trim()) {
    return item.internalChannelId.trim();
  }

  return null;
}

/**
 * Searches the permanent SQLite database for an existing creator record.
 * Authoritative historical lookup using canonical channel_id, handle, or channel_url.
 */
export function findExistingCreatorInSqlite(item: any, customDb?: any): SqliteCreatorRow | null {
  const db = customDb || getDatabase();
  if (!db || !item) return null;

  const canonicalId = extractCanonicalChannelId(item);
  const rawId = typeof item === 'string' ? item.trim() : (item.channel_id || item.channelId || item.youtubeChannelId || item.internalChannelId || '').trim();
  const rawUrl = typeof item === 'string' ? (item.startsWith('http') ? item.trim() : '') : (item.channelUrl || item.channel_url || '').trim();
  const normalizedUrl = rawUrl ? normalizeChannelUrl(rawUrl) : (canonicalId?.startsWith('http') ? normalizeChannelUrl(canonicalId) : null);

  let handleWithAt: string | null = null;
  let handleWithoutAt: string | null = null;
  const rawHandle = typeof item === 'string' ? (item.startsWith('@') ? item : '') : (item.handle || '');
  if (rawHandle && typeof rawHandle === 'string') {
    const clean = rawHandle.trim().toLowerCase().replace(/^@/, '').split(/[/?#]/)[0];
    if (clean) {
      handleWithAt = `@${clean}`;
      handleWithoutAt = clean;
    }
  }
  if (!handleWithAt && canonicalId && canonicalId.startsWith('@')) {
    const clean = canonicalId.trim().toLowerCase().replace(/^@/, '').split(/[/?#]/)[0];
    if (clean) {
      handleWithAt = `@${clean}`;
      handleWithoutAt = clean;
    }
  }

  // 1. Direct query by canonicalId
  if (canonicalId) {
    const row = db.prepare('SELECT * FROM creators WHERE channel_id = ?').get(canonicalId) as SqliteCreatorRow | undefined;
    if (row) return row;
  }

  // 2. Query by rawId if different
  if (rawId && rawId !== canonicalId) {
    const row = db.prepare('SELECT * FROM creators WHERE channel_id = ?').get(rawId) as SqliteCreatorRow | undefined;
    if (row) return row;
  }

  // 3. Query by handle (matches handle column OR channel_id stored as handle)
  if (handleWithAt && handleWithoutAt) {
    const row = db.prepare(`
      SELECT * FROM creators 
      WHERE handle = ? OR handle = ? OR channel_id = ? OR channel_id = ?
    `).get(handleWithAt, handleWithoutAt, handleWithAt, handleWithoutAt) as SqliteCreatorRow | undefined;
    if (row) return row;
  }

  // 4. Query by normalized channel_url
  if (normalizedUrl) {
    const row = db.prepare(`
      SELECT * FROM creators 
      WHERE channel_url = ? OR channel_id = ?
    `).get(normalizedUrl, normalizedUrl) as SqliteCreatorRow | undefined;
    if (row) return row;
  }

  // 5. If canonicalId is a UC... channel ID, check if channel_url contains it
  if (canonicalId && /^UC[a-zA-Z0-9_-]{22}$/.test(canonicalId)) {
    const row = db.prepare(`
      SELECT * FROM creators 
      WHERE channel_url LIKE '%/channel/' || ?
    `).get(canonicalId) as SqliteCreatorRow | undefined;
    if (row) return row;
  }

  // 6. If handle is known, check if channel_url contains it
  if (handleWithoutAt) {
    const row = db.prepare(`
      SELECT * FROM creators 
      WHERE channel_url LIKE '%/@' || ?
    `).get(handleWithoutAt) as SqliteCreatorRow | undefined;
    if (row) return row;
  }

  return null;
}

export interface GlobalCreatorUniquenessClaim {
  isUnique: boolean;
  status: 'UNIQUE' | 'PREVIOUSLY_DISCOVERED' | 'DUPLICATE';
  canonicalId: string;
  existingCreator?: SqliteCreatorRow | null;
}

/**
 * ATOMIC MULTI-WORKER GLOBAL DEDUPLICATION CHECK & CLAIM
 * 
 * Rules:
 * 1. Checks permanent SQLite creators table inside BEGIN IMMEDIATE write-locked transaction.
 * 2. If channel_id exists in SQLite:
 *    - NEVER classified as UNIQUE.
 *    - Returns isUnique: false, status: 'PREVIOUSLY_DISCOVERED'.
 *    - Records new observation event in creator_history and discovery_events.
 * 3. If channel_id does NOT exist in SQLite:
 *    - Classified as UNIQUE.
 *    - Persisted to SQLite creators table immediately.
 *    - Returns isUnique: true, status: 'UNIQUE'.
 * 4. Multi-worker safe: prevents Worker A and Worker B both marking channel as unique.
 */
export function checkAndClaimGlobalCreatorUniqueness(
  item: any,
  context: { keyword?: string; videoId?: string; runId?: string } = {}
): GlobalCreatorUniquenessClaim {
  const db = getDatabase();
  const canonicalId = extractCanonicalChannelId(item);
  if (!canonicalId) {
    return {
      isUnique: false,
      status: 'DUPLICATE',
      canonicalId: '',
    };
  }

  if (!db) {
    return {
      isUnique: true,
      status: 'UNIQUE',
      canonicalId,
    };
  }

  const now = new Date().toISOString();

  try {
    // ATOMIC MULTI-WORKER LOCK: BEGIN IMMEDIATE acquires exclusive write lock immediately
    db.exec('BEGIN IMMEDIATE');

    // 1. Check permanent SQLite creators table
    const existing = findExistingCreatorInSqlite(item, db);

    if (existing) {
      // RULE: If channel_id already exists in SQLite:
      // - NEVER classify it as UNIQUE.
      // - NEVER increment the Unique Channels counter.
      // - Mark it as DUPLICATE / PREVIOUSLY_DISCOVERED.
      // - Record new observation snapshot if verified info changed and link keyword/events.
      try {
        db.prepare('UPDATE creators SET last_seen_at = ? WHERE id = ?').run(now, existing.id);

        if (context.keyword && typeof context.keyword === 'string' && context.keyword.trim()) {
          const kw = context.keyword.trim().toLowerCase();
          db.prepare(`
            INSERT OR IGNORE INTO creator_keywords (channel_id, keyword, first_discovered_at, last_seen_at)
            VALUES (?, ?, ?, ?)
          `).run(existing.channel_id, kw, now, now);
        }

        if (context.videoId || context.keyword) {
          db.prepare(`
            INSERT INTO discovery_events (channel_id, keyword, video_id, discovered_at)
            VALUES (?, ?, ?, ?)
          `).run(existing.channel_id, context.keyword || null, context.videoId || null, now);
        }

        db.exec('COMMIT');
      } catch (innerErr) {
        try { db.exec('ROLLBACK'); } catch (_) {}
      }

      return {
        isUnique: false,
        status: 'PREVIOUSLY_DISCOVERED',
        canonicalId: existing.channel_id || canonicalId,
        existingCreator: existing,
      };
    }

    // 2. Channel does NOT exist in SQLite:
    // Atomically persist as UNIQUE in SQLite
    const upsertRes = upsertCreatorInternal(db, item, now);

    if (context.keyword && typeof context.keyword === 'string' && context.keyword.trim()) {
      const kw = context.keyword.trim().toLowerCase();
      db.prepare(`
        INSERT OR IGNORE INTO creator_keywords (channel_id, keyword, first_discovered_at, last_seen_at)
        VALUES (?, ?, ?, ?)
      `).run(canonicalId, kw, now, now);
    }

    if (context.videoId || context.keyword) {
      db.prepare(`
        INSERT INTO discovery_events (channel_id, keyword, video_id, discovered_at)
        VALUES (?, ?, ?, ?)
      `).run(canonicalId, context.keyword || null, context.videoId || null, now);
    }

    db.exec('COMMIT');

    const isNew = upsertRes.action === 'INSERT';

    return {
      isUnique: isNew,
      status: isNew ? 'UNIQUE' : 'PREVIOUSLY_DISCOVERED',
      canonicalId,
    };
  } catch (err: any) {
    try { db.exec('ROLLBACK'); } catch (_) {}

    // Multi-worker concurrency safety:
    // If another worker committed an INSERT with the same channel_id right as this worker started,
    // SQLite's UNIQUE(channel_id) constraint triggered. Re-query SQLite to obtain the record.
    const fallbackExisting = findExistingCreatorInSqlite(item, db);
    if (fallbackExisting) {
      return {
        isUnique: false,
        status: 'PREVIOUSLY_DISCOVERED',
        canonicalId: fallbackExisting.channel_id || canonicalId,
        existingCreator: fallbackExisting,
      };
    }

    console.error(`[SQLite Deduplication] Exception in checkAndClaimGlobalCreatorUniqueness: ${err.message}`);
    return {
      isUnique: false,
      status: 'DUPLICATE',
      canonicalId,
    };
  }
}

/**
 * Helper to extract video ID from YouTube URL.
 */
export function parseYouTubeVideoId(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const m = url.match(/(?:v=|youtu\.be\/|\/embed\/|\/shorts\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

/**
 * Internal helper to upsert a creator and insert into creator_history inside an existing transaction.
 */
function upsertCreatorInternal(db: any, item: any, now: string): { success: boolean; action: 'INSERT' | 'UPDATE' | 'DUPLICATE' | 'SKIPPED'; channelId?: string; error?: string; isNew?: boolean; verifiedInfoChanged?: boolean } {
  const channelId = extractCanonicalChannelId(item);
  if (!channelId) {
    return { success: false, action: 'SKIPPED', error: 'Missing canonical channel identity (channel_id or normalized channel_url)' };
  }

  // 1. Authoritative historical lookup using canonical channel_id, handle, or channel_url
  let existing = findExistingCreatorInSqlite(item, db);

  const rawUrl = item.channelUrl || item.channel_url;
  const normalizedUrl = rawUrl ? normalizeChannelUrl(rawUrl) : (channelId.startsWith('http') ? normalizeChannelUrl(channelId) : null);

  const channelUrl = normalizedUrl || (existing ? existing.channel_url : (rawUrl || null));
  const channelName = item.channelName || item.channel_name || (existing ? existing.channel_name : null);
  const handle = item.handle || (existing ? existing.handle : null);

  // EMAIL EXTRACTION & PROTECTION:
  const rawEmail = (item.business_email || item.publicBusinessEmail || item.email || '').trim().toLowerCase();
  const isRawEmailValid = rawEmail !== '' && rawEmail.includes('@') && !rawEmail.includes(' ') && !/^null|none|undefined|unknown$/i.test(rawEmail) && rawEmail.length >= 5;
  const isRawEmailVerified = item.emailVerified === true || item.email_status === 'VERIFIED';

  let finalEmail: string | null = null;
  let finalEmailStatus = 'UNKNOWN';

  if (isRawEmailValid && isRawEmailVerified) {
    finalEmail = rawEmail;
    finalEmailStatus = 'VERIFIED';
  } else if (existing && existing.business_email && existing.business_email.trim() !== '') {
    // PERMANENT EMAIL PROTECTION: KEEP EXISTING EMAIL
    finalEmail = existing.business_email;
    finalEmailStatus = existing.email_status || 'VERIFIED';
  } else if (isRawEmailValid) {
    finalEmail = rawEmail;
    finalEmailStatus = item.email_status || 'UNKNOWN';
  } else {
    finalEmail = null;
    finalEmailStatus = 'UNKNOWN';
  }

  // SUBSCRIBER EXTRACTION & VERIFICATION:
  const incomingSubs = (typeof item.subscriber_count === 'number' && !isNaN(item.subscriber_count))
    ? item.subscriber_count
    : (typeof item.subscriberCount === 'number' && !isNaN(item.subscriberCount))
      ? item.subscriberCount
      : null;
  const incomingSubsVerified = item.subscriberCountVerified === true || item.subscriber_status === 'VERIFIED';

  let finalSubs: number | null = null;
  let finalSubsStatus = 'UNKNOWN';

  if (incomingSubs !== null && incomingSubs !== undefined && !isNaN(incomingSubs)) {
    finalSubs = incomingSubs;
    finalSubsStatus = incomingSubsVerified ? 'VERIFIED' : (item.subscriber_status || (existing ? existing.subscriber_status : 'UNKNOWN'));
  } else if (existing && existing.subscriber_count !== null && existing.subscriber_count !== undefined) {
    finalSubs = existing.subscriber_count;
    finalSubsStatus = existing.subscriber_status || 'UNKNOWN';
  } else {
    finalSubs = null;
    finalSubsStatus = 'UNKNOWN';
  }

  // COUNTRY EXTRACTION:
  const incomingCountry = (item.country || '').trim();
  const isIncomingCountryKnown = incomingCountry !== '' && !/^unknown$/i.test(incomingCountry);
  const incomingCountryVerified = item.countryVerified === true || item.country_status === 'VERIFIED';

  let finalCountry: string | null = null;
  let finalCountryStatus = 'UNKNOWN';

  if (isIncomingCountryKnown) {
    finalCountry = incomingCountry;
    finalCountryStatus = incomingCountryVerified ? 'VERIFIED' : (item.country_status || (existing ? existing.country_status : 'UNKNOWN'));
  } else if (existing && existing.country && !/^unknown$/i.test(existing.country)) {
    finalCountry = existing.country;
    finalCountryStatus = existing.country_status || 'UNKNOWN';
  } else {
    finalCountry = existing ? existing.country : 'Unknown';
    finalCountryStatus = 'UNKNOWN';
  }

  // VIDEO & VIEWS:
  const finalVideoId = item.videoId || item.video_id || item.sourceVideoId || (item.sampleVideoUrl ? parseYouTubeVideoId(item.sampleVideoUrl) : (existing ? existing.video_id : null));
  const finalVideoUrl = item.videoUrl || item.video_url || item.sampleVideoUrl || (existing ? existing.video_url : null);
  const finalVideoTitle = item.videoTitle || item.video_title || item.sampleVideoTitle || (existing ? existing.video_title : null);

  const incomingViews = (typeof item.view_count === 'number' && !isNaN(item.view_count))
    ? item.view_count
    : (typeof item.viewCount === 'number' && !isNaN(item.viewCount))
      ? item.viewCount
      : (typeof item.averageViews === 'number' && !isNaN(item.averageViews))
        ? item.averageViews
        : null;
  const incomingViewsVerified = item.viewCountVerified === true || item.averageViewsVerified === true || item.view_status === 'VERIFIED';

  let finalViews: number | null = null;
  let finalViewsStatus = 'UNKNOWN';

  if (incomingViews !== null && incomingViews !== undefined && !isNaN(incomingViews)) {
    finalViews = incomingViews;
    finalViewsStatus = incomingViewsVerified ? 'VERIFIED' : (item.view_status || (existing ? existing.view_status : 'UNKNOWN'));
  } else if (existing && existing.view_count !== null && existing.view_count !== undefined) {
    finalViews = existing.view_count;
    finalViewsStatus = existing.view_status || 'UNKNOWN';
  } else {
    finalViews = null;
    finalViewsStatus = 'UNKNOWN';
  }

  // QUALIFIED STATUS:
  let finalQualified = 0;
  if (item.qualified !== undefined) {
    finalQualified = item.qualified ? 1 : 0;
  } else if (item.isLead !== undefined) {
    finalQualified = item.isLead ? 1 : 0;
  } else if (item.leadStatus === 'QUALIFIED') {
    finalQualified = 1;
  } else if (existing && existing.qualified !== undefined) {
    finalQualified = existing.qualified;
  }

  if (!existing) {
    // ----------------------------------------------------
    // INSERT NEW CREATOR RECORD
    // ----------------------------------------------------
    const firstDiscoveredAt = item.first_discovered_at || item.firstDiscoveredAt || now;
    const lastSeenAt = item.last_seen_at || item.lastSeenAt || now;
    const lastUpdatedAt = item.last_updated_at || item.lastUpdatedAt || now;

    const stmt = db.prepare(`
      INSERT INTO creators (
        channel_id, channel_url, channel_name, handle,
        subscriber_count, subscriber_status,
        country, country_status,
        business_email, email_status,
        video_id, video_url, video_title,
        view_count, view_status,
        qualified,
        first_discovered_at, last_seen_at, last_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      channelId, channelUrl, channelName, handle,
      finalSubs, finalSubsStatus,
      finalCountry, finalCountryStatus,
      finalEmail, finalEmailStatus,
      finalVideoId, finalVideoUrl, finalVideoTitle,
      finalViews, finalViewsStatus,
      finalQualified,
      firstDiscoveredAt, lastSeenAt, lastUpdatedAt
    );

    // Save initial snapshot in creator_history
    const historyStmt = db.prepare(`
      INSERT INTO creator_history (
        channel_id, subscriber_count, view_count, business_email, country, qualified, observed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    historyStmt.run(
      channelId, finalSubs, finalViews, finalEmail, finalCountry, finalQualified, now
    );

    return { success: true, action: 'INSERT', channelId, isNew: true };
  } else {
    // ----------------------------------------------------
    // UPDATE EXISTING CREATOR (STRONG DEDUPLICATION)
    // first_discovered_at MUST NEVER BE CHANGED
    // ----------------------------------------------------
    const lastSeenAt = now;

    // Detect if verified or key information changed
    const verifiedInfoChanged =
      (finalSubs !== null && finalSubs !== existing.subscriber_count) ||
      (finalSubsStatus === 'VERIFIED' && existing.subscriber_status !== 'VERIFIED') ||
      (finalEmail !== null && finalEmail !== existing.business_email) ||
      (finalEmailStatus === 'VERIFIED' && existing.email_status !== 'VERIFIED') ||
      (finalCountry !== null && finalCountry !== 'Unknown' && finalCountry !== existing.country) ||
      (finalCountryStatus === 'VERIFIED' && existing.country_status !== 'VERIFIED') ||
      (finalViews !== null && finalViews !== existing.view_count) ||
      (finalQualified !== existing.qualified);

    const lastUpdatedAt = verifiedInfoChanged ? now : (existing.last_updated_at || now);

    const updateStmt = db.prepare(`
      UPDATE creators SET
        channel_url = ?,
        channel_name = ?,
        handle = ?,
        subscriber_count = ?,
        subscriber_status = ?,
        country = ?,
        country_status = ?,
        business_email = ?,
        email_status = ?,
        video_id = ?,
        video_url = ?,
        video_title = ?,
        view_count = ?,
        view_status = ?,
        qualified = ?,
        last_seen_at = ?,
        last_updated_at = ?
      WHERE channel_id = ?
    `);

    updateStmt.run(
      channelUrl, channelName, handle,
      finalSubs, finalSubsStatus,
      finalCountry, finalCountryStatus,
      finalEmail, finalEmailStatus,
      finalVideoId, finalVideoUrl, finalVideoTitle,
      finalViews, finalViewsStatus,
      finalQualified,
      lastSeenAt, lastUpdatedAt,
      existing.channel_id
    );

    // Only record history snapshot if verified information actually changed (do not duplicate snapshots)
    if (verifiedInfoChanged) {
      const historyStmt = db.prepare(`
        INSERT INTO creator_history (
          channel_id, subscriber_count, view_count, business_email, country, qualified, observed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      historyStmt.run(
        existing.channel_id, finalSubs, finalViews, finalEmail, finalCountry, finalQualified, now
      );
      return { success: true, action: 'UPDATE', channelId: existing.channel_id, verifiedInfoChanged: true };
    }

    return { success: true, action: 'DUPLICATE', channelId: existing.channel_id, verifiedInfoChanged: false };
  }
}

/**
 * Deduplicate and upsert creator according to strict user directives:
 * 1. Check channel_id
 * 2. If not exists: INSERT
 * 3. If exists: UPDATE (ONE record only, NEVER duplicate)
 * 4. EMAIL PROTECTION: Never overwrite valid email with null, empty, or unverified data
 * 5. DATES: first_discovered_at is NEVER changed; last_seen_at updated; last_updated_at updated if verified info changed
 * 6. HISTORICAL TRACKING: Inserts snapshot into creator_history
 * 7. KEYWORD & EVENT TRACKING: Updates creator_keywords & discovery_events if keyword provided
 */
export function upsertCreator(item: any, customTimestamp?: string): { success: boolean; action: 'INSERT' | 'UPDATE' | 'DUPLICATE' | 'SKIPPED'; channelId?: string; error?: string; isNew?: boolean; verifiedInfoChanged?: boolean } {
  const db = getDatabase();
  if (!db) {
    return { success: false, action: 'SKIPPED', error: 'SQLite database not available' };
  }

  const channelId = extractCanonicalChannelId(item);
  if (!channelId) {
    return { success: false, action: 'SKIPPED', error: 'Missing canonical channel_id' };
  }

  const now = customTimestamp || new Date().toISOString();

  try {
    db.exec('BEGIN IMMEDIATE');

    const res = upsertCreatorInternal(db, item, now);
    if (!res.success) {
      db.exec('ROLLBACK');
      return res;
    }

    // Optional keyword association if item includes keyword
    const kws = new Set<string>();
    if (item.keyword && typeof item.keyword === 'string' && item.keyword.trim()) {
      kws.add(item.keyword.trim().toLowerCase());
    }
    if (Array.isArray(item.keywords)) {
      for (const k of item.keywords) {
        if (typeof k === 'string' && k.trim()) kws.add(k.trim().toLowerCase());
      }
    }
    if (Array.isArray(item.discoveredFromKeywords)) {
      for (const k of item.discoveredFromKeywords) {
        if (typeof k === 'string' && k.trim()) kws.add(k.trim().toLowerCase());
      }
    }

    for (const kw of kws) {
      const kwStmt = db.prepare(`
        INSERT INTO creator_keywords (
          channel_id, keyword, first_discovered_at, last_seen_at
        ) VALUES (?, ?, ?, ?)
        ON CONFLICT(channel_id, keyword) DO UPDATE SET
          last_seen_at = excluded.last_seen_at
      `);
      kwStmt.run(channelId, kw, now, now);
    }

    // Optional discovery event
    if (kws.size > 0 || item.videoId || item.video_id || item.sampleVideoUrl) {
      const evVideoId = item.videoId || item.video_id || (item.sampleVideoUrl ? parseYouTubeVideoId(item.sampleVideoUrl) : null);
      const evKeyword = kws.size > 0 ? Array.from(kws)[0] : null;
      const evStmt = db.prepare(`
        INSERT INTO discovery_events (
          channel_id, keyword, video_id, discovered_at
        ) VALUES (?, ?, ?, ?)
      `);
      evStmt.run(channelId, evKeyword, evVideoId, now);
    }

    db.exec('COMMIT');
    return res;
  } catch (err: any) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignored
    }
    console.error(`[SQLite] ❌ Error in upsertCreator for channel ${channelId}:`, err.message);
    return { success: false, action: 'SKIPPED', channelId, error: err.message };
  }
}

/**
 * Record keyword association for a creator.
 * - UNIQUE constraint on channel_id + keyword
 * - Preserves original first_discovered_at
 * - Updates last_seen_at on repeated encounters
 * - If found through multiple keywords, preserves all associations
 */
export function recordCreatorKeyword(channelId: string, keyword: string, customTimestamp?: string): boolean {
  if (!channelId || !keyword || typeof keyword !== 'string') return false;
  const cleanKeyword = keyword.trim().toLowerCase();
  if (!cleanKeyword) return false;

  const db = getDatabase();
  if (!db) return false;

  const now = customTimestamp || new Date().toISOString();

  try {
    const stmt = db.prepare(`
      INSERT INTO creator_keywords (
        channel_id, keyword, first_discovered_at, last_seen_at
      ) VALUES (?, ?, ?, ?)
      ON CONFLICT(channel_id, keyword) DO UPDATE SET
        last_seen_at = excluded.last_seen_at
    `);
    stmt.run(channelId, cleanKeyword, now, now);
    return true;
  } catch (err: any) {
    console.warn(`[SQLite] Failed to record creator keyword (${channelId}, ${cleanKeyword}):`, err.message);
    return false;
  }
}

/**
 * Record an append-only discovery event for chronological discovery analysis.
 */
export function recordDiscoveryEvent(channelId: string, keyword?: string | null, videoId?: string | null, customTimestamp?: string): boolean {
  if (!channelId) return false;

  const db = getDatabase();
  if (!db) return false;

  const now = customTimestamp || new Date().toISOString();
  const cleanKeyword = keyword && typeof keyword === 'string' ? keyword.trim().toLowerCase() : null;
  const cleanVideoId = videoId && typeof videoId === 'string' ? videoId.trim() : null;

  try {
    const stmt = db.prepare(`
      INSERT INTO discovery_events (
        channel_id, keyword, video_id, discovered_at
      ) VALUES (?, ?, ?, ?)
    `);
    stmt.run(channelId, cleanKeyword, cleanVideoId, now);
    return true;
  } catch (err: any) {
    console.warn(`[SQLite] Failed to record discovery event for ${channelId}:`, err.message);
    return false;
  }
}

/**
 * SAFE WRITE ORDER EXECUTION:
 * For every scraped job:
 * 1. Receive REAL scraped data
 * 2. Validate it
 * 3. Save/update SQLite (creators table)
 * 4. Save historical snapshot (creator_history table)
 * 5. Save keyword association (creator_keywords table)
 * 6. Record discovery event (discovery_events table)
 * 7. Return summary for subsequent server-reporting flow
 *
 * Fully protected by SQLite transaction (BEGIN IMMEDIATE / COMMIT / ROLLBACK).
 */
export function saveScrapedJob(payload: ScrapedJobPayload): SqliteSaveJobResult {
  const db = getDatabase();
  if (!db) {
    return {
      success: false,
      newCreators: 0,
      duplicateCreators: 0,
      updatedCreators: 0,
      newKeywordLinks: 0,
      discoveryEvents: 0,
      inserted: 0,
      updated: 0,
      duplicates: 0,
      failed: 0,
      keywordsLinked: 0,
      eventsRecorded: 0,
      totalProcessed: 0,
      error: 'SQLite database not available',
    };
  }

  const items = [
    ...(Array.isArray(payload.discovered) ? payload.discovered : []),
    ...(Array.isArray(payload.excluded) ? payload.excluded : []),
    ...(Array.isArray(payload.creators) ? payload.creators : []),
  ];

  if (items.length === 0) {
    return {
      success: true,
      newCreators: 0,
      duplicateCreators: 0,
      updatedCreators: 0,
      newKeywordLinks: 0,
      discoveryEvents: 0,
      inserted: 0,
      updated: 0,
      duplicates: 0,
      failed: 0,
      keywordsLinked: 0,
      eventsRecorded: 0,
      totalProcessed: 0,
    };
  }

  const now = payload.timestamp || new Date().toISOString();
  const jobKeyword = payload.keyword ? payload.keyword.trim().toLowerCase() : null;
  const jobVideoId = payload.videoId ? payload.videoId.trim() : null;

  let inserted = 0;
  let updated = 0;
  let failed = 0;
  let keywordsLinked = 0;
  let eventsRecorded = 0;
  let newCreators = 0;
  let duplicateCreators = 0;
  let updatedCreators = 0;
  let newKeywordLinks = 0;
  let discoveryEvents = 0;

  try {
    db.exec('BEGIN IMMEDIATE');

    for (const item of items) {
      // 1 & 2: Validate item and extract channel ID
      const channelId = extractCanonicalChannelId(item);
      if (!channelId) {
        failed++;
        continue;
      }

      // 3 & 4: Upsert creator & save historical snapshot
      const upsertRes = upsertCreatorInternal(db, item, now);
      if (upsertRes.action === 'INSERT') {
        newCreators++;
        inserted++;
      } else if (upsertRes.action === 'UPDATE') {
        updatedCreators++;
        duplicateCreators++;
        updated++;
      } else if (upsertRes.action === 'DUPLICATE') {
        duplicateCreators++;
      } else {
        failed++;
        continue;
      }

      const targetChannelId = upsertRes.channelId || channelId;

      // 5: Save keyword association (creator_keywords)
      const keywordsToLink = new Set<string>();
      if (jobKeyword) keywordsToLink.add(jobKeyword);
      if (item.keyword && typeof item.keyword === 'string' && item.keyword.trim()) {
        keywordsToLink.add(item.keyword.trim().toLowerCase());
      }
      if (Array.isArray(item.keywords)) {
        for (const kw of item.keywords) {
          if (typeof kw === 'string' && kw.trim()) {
            keywordsToLink.add(kw.trim().toLowerCase());
          }
        }
      }
      if (Array.isArray(item.discoveredFromKeywords)) {
        for (const kw of item.discoveredFromKeywords) {
          if (typeof kw === 'string' && kw.trim()) {
            keywordsToLink.add(kw.trim().toLowerCase());
          }
        }
      }

      for (const kw of keywordsToLink) {
        const existingKw = db.prepare('SELECT 1 FROM creator_keywords WHERE channel_id = ? AND keyword = ?').get(targetChannelId, kw);
        if (!existingKw) {
          newKeywordLinks++;
        }

        const keywordStmt = db.prepare(`
          INSERT INTO creator_keywords (
            channel_id, keyword, first_discovered_at, last_seen_at
          ) VALUES (?, ?, ?, ?)
          ON CONFLICT(channel_id, keyword) DO UPDATE SET
            last_seen_at = excluded.last_seen_at
        `);
        keywordStmt.run(targetChannelId, kw, now, now);
        keywordsLinked++;
      }

      // 6: Record discovery event (discovery_events)
      const eventVideoId = jobVideoId || item.videoId || item.video_id || (item.sampleVideoUrl ? parseYouTubeVideoId(item.sampleVideoUrl) : null);
      const eventKeyword = jobKeyword || (keywordsToLink.size > 0 ? Array.from(keywordsToLink)[0] : null);

      const eventStmt = db.prepare(`
        INSERT INTO discovery_events (
          channel_id, keyword, video_id, discovered_at
        ) VALUES (?, ?, ?, ?)
      `);
      eventStmt.run(targetChannelId, eventKeyword, eventVideoId, now);
      eventsRecorded++;
      discoveryEvents++;
    }

    db.exec('COMMIT');
    return {
      success: true,
      newCreators,
      duplicateCreators,
      updatedCreators,
      newKeywordLinks,
      discoveryEvents,
      inserted,
      updated,
      duplicates: duplicateCreators,
      failed,
      keywordsLinked,
      eventsRecorded,
      totalProcessed: items.length,
    };
  } catch (err: any) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignored
    }
    console.error(`[SQLite] ❌ Transaction rolled back during saveScrapedJob:`, err.message);
    return {
      success: false,
      newCreators: 0,
      duplicateCreators: 0,
      updatedCreators: 0,
      newKeywordLinks: 0,
      discoveryEvents: 0,
      inserted: 0,
      updated: 0,
      duplicates: 0,
      failed: items.length,
      keywordsLinked: 0,
      eventsRecorded: 0,
      totalProcessed: items.length,
      error: err.message,
    };
  }
}

/**
 * Batch save creators into SQLite in an atomic transaction.
 */
export function saveCreators(items: any[]): SqliteSaveCreatorsResult {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      success: true,
      newCreators: 0,
      duplicateCreators: 0,
      updatedCreators: 0,
      newKeywordLinks: 0,
      discoveryEvents: 0,
      inserted: 0,
      updated: 0,
      duplicates: 0,
      failed: 0,
      totalProcessed: 0,
    };
  }

  const db = getDatabase();
  if (!db) {
    return {
      success: false,
      newCreators: 0,
      duplicateCreators: 0,
      updatedCreators: 0,
      newKeywordLinks: 0,
      discoveryEvents: 0,
      inserted: 0,
      updated: 0,
      duplicates: 0,
      failed: items.length,
      totalProcessed: items.length,
      error: 'SQLite database not available',
    };
  }

  let inserted = 0;
  let updated = 0;
  let failed = 0;
  let newCreators = 0;
  let duplicateCreators = 0;
  let updatedCreators = 0;
  let newKeywordLinks = 0;
  let discoveryEvents = 0;
  const now = new Date().toISOString();

  try {
    db.exec('BEGIN IMMEDIATE');
    for (const item of items) {
      const res = upsertCreatorInternal(db, item, now);
      if (res.action === 'INSERT') {
        newCreators++;
        inserted++;
      } else if (res.action === 'UPDATE') {
        updatedCreators++;
        duplicateCreators++;
        updated++;
      } else if (res.action === 'DUPLICATE') {
        duplicateCreators++;
      } else {
        failed++;
      }
    }
    db.exec('COMMIT');
  } catch (err: any) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignored
    }
    console.error(`[SQLite] ❌ Batch saveCreators failed:`, err.message);
    failed = items.length;
  }

  return {
    success: failed === 0,
    newCreators,
    duplicateCreators,
    updatedCreators,
    newKeywordLinks,
    discoveryEvents,
    inserted,
    updated,
    duplicates: duplicateCreators,
    failed,
    totalProcessed: items.length,
  };
}

/**
 * Fetch a single creator by channel_id.
 */
export function getCreator(channelId: string): SqliteCreatorRow | null {
  const db = getDatabase();
  if (!db) return null;
  try {
    const row = db.prepare('SELECT * FROM creators WHERE channel_id = ?').get(channelId);
    return (row as SqliteCreatorRow) || null;
  } catch {
    return null;
  }
}

/**
 * Fetch historical observations for a creator.
 */
export function getCreatorHistory(channelId: string): SqliteCreatorHistoryRow[] {
  const db = getDatabase();
  if (!db) return [];
  try {
    const rows = db.prepare('SELECT * FROM creator_history WHERE channel_id = ? ORDER BY observed_at ASC').all(channelId);
    return (rows as SqliteCreatorHistoryRow[]) || [];
  } catch {
    return [];
  }
}

/**
 * Fetch keyword associations for a creator.
 */
export function getCreatorKeywords(channelId: string): SqliteCreatorKeywordRow[] {
  const db = getDatabase();
  if (!db) return [];
  try {
    const rows = db.prepare('SELECT * FROM creator_keywords WHERE channel_id = ? ORDER BY first_discovered_at ASC').all(channelId);
    return (rows as SqliteCreatorKeywordRow[]) || [];
  } catch {
    return [];
  }
}

/**
 * Fetch discovery events for a creator or keyword.
 */
export function getDiscoveryEvents(options: { channelId?: string; keyword?: string; limit?: number; offset?: number } = {}): SqliteDiscoveryEventRow[] {
  const db = getDatabase();
  if (!db) return [];
  const limit = options.limit || 50;
  const offset = options.offset || 0;

  try {
    if (options.channelId) {
      return db.prepare('SELECT * FROM discovery_events WHERE channel_id = ? ORDER BY discovered_at DESC LIMIT ? OFFSET ?').all(options.channelId, limit, offset) as SqliteDiscoveryEventRow[];
    }
    if (options.keyword) {
      return db.prepare('SELECT * FROM discovery_events WHERE keyword = ? ORDER BY discovered_at DESC LIMIT ? OFFSET ?').all(options.keyword.trim().toLowerCase(), limit, offset) as SqliteDiscoveryEventRow[];
    }
    return db.prepare('SELECT * FROM discovery_events ORDER BY discovered_at DESC LIMIT ? OFFSET ?').all(limit, offset) as SqliteDiscoveryEventRow[];
  } catch {
    return [];
  }
}

/**
 * Diagnostic database statistics.
 */
export function getStats(): SqliteDbStats {
  const db = getDatabase();
  if (!db) {
    return {
      totalCreators: 0,
      qualifiedCount: 0,
      verifiedEmailsCount: 0,
      totalSnapshots: 0,
      totalKeywordsLinked: 0,
      totalDiscoveryEvents: 0,
      dbPath: activeDbPath || 'uninitialized',
      backupDir: resolveBackupDir(),
      driver: 'none',
    };
  }

  try {
    const creatorsCountRow: any = db.prepare('SELECT COUNT(*) as count FROM creators').get();
    const qualifiedCountRow: any = db.prepare('SELECT COUNT(*) as count FROM creators WHERE qualified = 1').get();
    const emailsCountRow: any = db.prepare("SELECT COUNT(*) as count FROM creators WHERE business_email IS NOT NULL AND business_email != '' AND email_status = 'VERIFIED'").get();
    const historyCountRow: any = db.prepare('SELECT COUNT(*) as count FROM creator_history').get();
    const keywordsCountRow: any = db.prepare('SELECT COUNT(*) as count FROM creator_keywords').get();
    const eventsCountRow: any = db.prepare('SELECT COUNT(*) as count FROM discovery_events').get();

    return {
      totalCreators: creatorsCountRow?.count || 0,
      qualifiedCount: qualifiedCountRow?.count || 0,
      verifiedEmailsCount: emailsCountRow?.count || 0,
      totalSnapshots: historyCountRow?.count || 0,
      totalKeywordsLinked: keywordsCountRow?.count || 0,
      totalDiscoveryEvents: eventsCountRow?.count || 0,
      dbPath: activeDbPath,
      backupDir: resolveBackupDir(),
      driver: 'node:sqlite (built-in)',
    };
  } catch (err: any) {
    return {
      totalCreators: 0,
      qualifiedCount: 0,
      verifiedEmailsCount: 0,
      totalSnapshots: 0,
      totalKeywordsLinked: 0,
      totalDiscoveryEvents: 0,
      dbPath: activeDbPath,
      backupDir: resolveBackupDir(),
      driver: `error: ${err.message}`,
    };
  }
}

/**
 * List creators with optional filtering.
 */
export function listCreators(options: { limit?: number; offset?: number; qualifiedOnly?: boolean } = {}): SqliteCreatorRow[] {
  const db = getDatabase();
  if (!db) return [];

  const limit = options.limit || 50;
  const offset = options.offset || 0;
  const qualifiedOnly = options.qualifiedOnly || false;

  try {
    let sql = 'SELECT * FROM creators';
    if (qualifiedOnly) {
      sql += ' WHERE qualified = 1';
    }
    sql += ' ORDER BY last_seen_at DESC LIMIT ? OFFSET ?';

    const rows = db.prepare(sql).all(limit, offset);
    return (rows as SqliteCreatorRow[]) || [];
  } catch {
    return [];
  }
}

/**
 * Closes active database connection.
 */
export function closeDatabase(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignored
    }
    dbInstance = null;
  }
}

// ============================================================
// PER-SCRAPING-RUN STORAGE (E:\scraper\data\runs\YYYY-MM-DD_HH-mm-ss.csv)
// Real-time append-only CSV snapshots for every scraping campaign
// ============================================================

export interface SqliteRunMetadata {
  run_id: string;
  started_at: string;
  completed_at: string | null;
  status: 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED';
  keywords_total: number;
  keywords_processed: number;
  creators_found: number;
  new_creators: number;
  duplicates: number;
  updated_creators: number;
  emails_found: number;
  csv_path: string;
}

export const RUN_CSV_HEADERS = [
  'Run ID',
  'Timestamp',
  'Keyword',
  'Channel ID',
  'YouTube Channel',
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
  'Video ID',
  'Video URL',
  'Video Title',
] as const;

// In-memory set to prevent identical rows repeatedly written during the same run
const runWrittenDedupeMap = new Map<string, Set<string>>();

/**
 * Ensures and resolves directory for per-run CSV snapshots.
 * Target default on Windows: E:\scraper\data\runs\
 * Target default on Linux/macOS: ./data/runs/
 */
export function ensureRunsDirectory(customDir?: string): string {
  if (customDir && typeof customDir === 'string' && customDir.trim() !== '') {
    const d = path.resolve(customDir.trim());
    if (!fs.existsSync(d)) {
      try { fs.mkdirSync(d, { recursive: true }); } catch (_) {}
    }
    return d;
  }
  if (process.env.SQLITE_RUNS_DIR && process.env.SQLITE_RUNS_DIR.trim() !== '') {
    const dir = path.resolve(process.env.SQLITE_RUNS_DIR.trim());
    if (!fs.existsSync(dir)) {
      try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    }
    return dir;
  }
  if (process.platform === 'win32') {
    const winRunsDir = 'E:\\scraper\\data\\runs';
    try {
      if (!fs.existsSync(winRunsDir)) {
        fs.mkdirSync(winRunsDir, { recursive: true });
      }
      return winRunsDir;
    } catch (e) {
      // fallback to cwd
    }
  }
  const dbDir = path.dirname(resolveDatabasePath());
  const runsDir = path.join(dbDir, 'runs');
  if (!fs.existsSync(runsDir)) {
    try { fs.mkdirSync(runsDir, { recursive: true }); } catch (_) {}
  }
  return runsDir;
}

export function resolveRunsDir(customDir?: string): string {
  return ensureRunsDirectory(customDir);
}

/**
 * Generates a filesystem-safe timestamp-based run ID (e.g. 2026-09-30_12-45-10).
 */
export function formatRunId(d?: Date): string {
  const date = d instanceof Date ? d : new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const mins = pad(date.getMinutes());
  const secs = pad(date.getSeconds());
  return `${year}-${month}-${day}_${hours}-${mins}-${secs}`;
}

export function getRunFilePath(runId?: string): string {
  const safeId = String(runId || formatRunId()).replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(ensureRunsDirectory(), `${safeId}.csv`);
}

export function getRunCsvPath(runId?: string): string {
  return getRunFilePath(runId);
}

export function getRunMetadataPath(runId?: string): string {
  const safeId = String(runId || formatRunId()).replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(ensureRunsDirectory(), `${safeId}_meta.json`);
}

export function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Initializes a new run if not already present.
 */
export function initRun(runId?: string, totalKeywords?: number): SqliteRunMetadata {
  const safeId = String(runId || formatRunId()).replace(/[^a-zA-Z0-9_-]/g, '_');
  const runsDir = ensureRunsDirectory();
  const csvPath = path.join(runsDir, `${safeId}.csv`);
  const metaPath = path.join(runsDir, `${safeId}_meta.json`);

  if (!fs.existsSync(csvPath)) {
    try {
      fs.writeFileSync(csvPath, RUN_CSV_HEADERS.map(escapeCsvField).join(',') + '\n', 'utf8');
    } catch (e: any) {
      console.error(`[Runs] ❌ Failed to create run CSV ${csvPath}:`, e.message);
    }
  }

  let meta: SqliteRunMetadata | null = null;
  if (fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch (_) {}
  }

  if (!meta) {
    meta = {
      run_id: safeId,
      started_at: new Date().toISOString(),
      completed_at: null,
      status: 'RUNNING',
      keywords_total: typeof totalKeywords === 'number' ? totalKeywords : 0,
      keywords_processed: 0,
      creators_found: 0,
      new_creators: 0,
      duplicates: 0,
      updated_creators: 0,
      emails_found: 0,
      csv_path: csvPath,
    };
    try {
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
    } catch (e: any) {
      console.error(`[Runs] ❌ Failed to create run metadata ${metaPath}:`, e.message);
    }
  }

  return meta;
}

/**
 * Appends real-time creator results discovered during this run to the run CSV and updates metadata.
 * Real-time durability: synchronously writes to disk immediately after each keyword completes.
 */
export function recordRunResults(
  runId: string | undefined,
  keyword: string | undefined,
  items: any[],
  saveJobResult?: Partial<SqliteSaveJobResult>
): SqliteRunMetadata {
  const safeId = String(runId || formatRunId()).replace(/[^a-zA-Z0-9_-]/g, '_');
  const meta = initRun(safeId);
  const csvPath = getRunFilePath(safeId);
  const metaPath = getRunMetadataPath(safeId);

  if (!Array.isArray(items) || items.length === 0) {
    if (keyword) {
      meta.keywords_processed = (meta.keywords_processed || 0) + 1;
      try { fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8'); } catch (_) {}
    }
    return meta;
  }

  const now = new Date().toISOString();
  let emailsFoundInBatch = 0;
  const lines: string[] = [];

  if (!runWrittenDedupeMap.has(safeId)) {
    runWrittenDedupeMap.set(safeId, new Set());
  }
  const seenInRun = runWrittenDedupeMap.get(safeId)!;

  for (const c of items) {
    if (!c) continue;
    const channelId = c.channelId || c.youtubeChannelId || c.channel_id || '';
    const handle = c.handle || '';
    const channelName = c.channelName || c.channel_name || '';
    const ytChannel = handle || channelName || channelId || '';
    const channelUrl = c.channelUrl || c.channel_url || '';
    const country = c.country || 'Unknown';
    const countryVerified = (c.countryVerified === true || c.countryDataState === 'VERIFIED' || c.country_status === 'VERIFIED') ? 'VERIFIED' : 'UNKNOWN';
    const countrySource = c.countrySource || c.country_source || '';

    const subsRaw = c.subscriberCount !== null && c.subscriberCount !== undefined ? c.subscriberCount : (c.subscriber_count !== null && c.subscriber_count !== undefined ? c.subscriber_count : '');
    const subsVerified = (c.subscriberCountVerified === true || c.subscriberDataState === 'VERIFIED' || c.subscriber_status === 'VERIFIED') ? 'VERIFIED' : 'UNKNOWN';
    const subsSource = c.subscriberCountSource || c.subscriber_source || '';

    const viewsRaw = c.averageViews !== null && c.averageViews !== undefined ? c.averageViews : (c.view_count !== null && c.view_count !== undefined ? c.view_count : '');
    const viewsVerified = (c.averageViewsVerified === true || c.viewsDataState === 'VERIFIED' || c.view_status === 'VERIFIED') ? 'VERIFIED' : 'UNKNOWN';

    const email = (c.publicBusinessEmail || c.business_email || '').trim();
    if (email) emailsFoundInBatch++;
    const emailVerified = (c.emailVerified === true || c.emailDataState === 'VERIFIED' || c.email_status === 'VERIFIED') ? 'VERIFIED' : (email ? 'UNKNOWN' : 'NONE');
    const emailSource = c.emailSource || c.email_source || '';
    const emailSourceUrl = c.emailSourceUrl || c.email_source_url || '';

    const kw = keyword || c.keyword || '';
    let videoId = c.video_id || c.videoId || '';
    const videoUrl = c.sampleVideoUrl || c.videoUrl || c.video_url || '';
    if (!videoId && videoUrl) {
      const match = videoUrl.match(/[?&]v=([^&]+)/);
      if (match) videoId = match[1];
    }
    const videoTitle = c.sampleVideoTitle || c.videoTitle || c.video_title || '';
    const discoveryTimestamp = c.discovered_at || c.observed_at || now;

    // Deduplication within this run for identical channel + keyword
    const dedupeKey = `${channelId}:::${kw}`;
    if (channelId && seenInRun.has(dedupeKey)) {
      continue;
    }
    if (channelId) {
      seenInRun.add(dedupeKey);
    }

    const row = [
      safeId,             // Run ID
      discoveryTimestamp, // Timestamp
      kw,                 // Keyword
      channelId,          // Channel ID
      ytChannel,          // YouTube Channel
      channelName,        // Channel Name
      handle,             // Handle
      channelUrl,         // Channel URL
      country,            // Country
      countryVerified,    // Country Verified
      countrySource,      // Country Source
      subsRaw,            // Subscribers
      subsVerified,       // Subscribers Verified
      subsSource,         // Subscribers Source
      viewsRaw,           // Average Views
      viewsVerified,      // Average Views Verified
      email,              // Business Email
      emailVerified,      // Email Verified
      emailSource,        // Email Source
      emailSourceUrl,     // Email Source URL
      videoId,            // Video ID
      videoUrl,           // Video URL
      videoTitle,         // Video Title
    ];

    lines.push(row.map(escapeCsvField).join(','));
  }

  if (lines.length > 0) {
    try {
      fs.appendFileSync(csvPath, lines.join('\n') + '\n', 'utf8');
      console.log(`[Runs] 📁 Run ${safeId}: Appended ${lines.length} records to ${csvPath}`);
    } catch (e: any) {
      console.error(`[Runs] ❌ Error writing to run CSV ${csvPath}:`, e.message);
    }
  }

  // Update real-time metadata
  meta.keywords_processed = (meta.keywords_processed || 0) + 1;
  meta.creators_found = (meta.creators_found || 0) + items.length;
  meta.new_creators = (meta.new_creators || 0) + (saveJobResult && typeof saveJobResult.newCreators === 'number' ? saveJobResult.newCreators : (saveJobResult && typeof saveJobResult.inserted === 'number' ? saveJobResult.inserted : 0));
  meta.duplicates = (meta.duplicates || 0) + (saveJobResult && typeof saveJobResult.duplicateCreators === 'number' ? saveJobResult.duplicateCreators : (saveJobResult && typeof saveJobResult.duplicates === 'number' ? saveJobResult.duplicates : 0));
  meta.updated_creators = (meta.updated_creators || 0) + (saveJobResult && typeof saveJobResult.updatedCreators === 'number' ? saveJobResult.updatedCreators : (saveJobResult && typeof saveJobResult.updated === 'number' ? saveJobResult.updated : 0));
  meta.emails_found = (meta.emails_found || 0) + emailsFoundInBatch;
  meta.status = 'RUNNING';

  try {
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
  } catch (e: any) {
    console.error(`[Runs] ❌ Error updating metadata ${metaPath}:`, e.message);
  }

  return meta;
}

/**
 * Marks a run as COMPLETED, PARTIAL, or FAILED.
 */
export function completeRun(runId: string | undefined, status?: 'COMPLETED' | 'PARTIAL' | 'FAILED'): SqliteRunMetadata | null {
  if (!runId) return null;
  const safeId = String(runId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const metaPath = getRunMetadataPath(safeId);
  let meta: SqliteRunMetadata | null = null;
  if (fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch (_) {}
  }
  if (!meta) {
    meta = initRun(safeId);
  }
  meta.status = status || 'COMPLETED';
  meta.completed_at = new Date().toISOString();
  try {
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
  } catch (_) {}
  return meta;
}

export function getRunMetadata(runId: string): SqliteRunMetadata | null {
  if (!runId) return null;
  const safeId = String(runId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const metaPath = getRunMetadataPath(safeId);
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  } catch (_) {
    return null;
  }
}

export function listRuns(): SqliteRunMetadata[] {
  const runsDir = ensureRunsDirectory();
  try {
    const files = fs.readdirSync(runsDir);
    const metaFiles = files.filter((f) => f.endsWith('_meta.json'));
    const runs: SqliteRunMetadata[] = [];
    for (const mf of metaFiles) {
      try {
        const content = JSON.parse(fs.readFileSync(path.join(runsDir, mf), 'utf8'));
        runs.push(content);
      } catch (_) {}
    }
    return runs.sort((a, b) => (b.started_at || '').localeCompare(a.started_at || ''));
  } catch (_) {
    return [];
  }
}

/**
 * Bulk restores creator records belonging to a specific discovery run.
 * Reads directly from the run CSV and enriches with SQLite persistent records if available.
 * Bulk loading in a single pass without re-scraping, re-fetching YouTube, or event replay.
 */
export function restoreRunRecords(runId: string): any[] {
  const safeId = String(runId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const csvPath = getRunCsvPath(safeId);
  const creatorsMap = new Map<string, any>();

  if (fs.existsSync(csvPath)) {
    try {
      const content = fs.readFileSync(csvPath, 'utf8');
      const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
      // Skip header line
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        const cols: string[] = [];
        let curr = '';
        let inQuotes = false;
        for (let j = 0; j < line.length; j++) {
          const char = line[j];
          if (char === '"') {
            if (inQuotes && line[j + 1] === '"') {
              curr += '"';
              j++;
            } else {
              inQuotes = !inQuotes;
            }
          } else if (char === ',' && !inQuotes) {
            cols.push(curr);
            curr = '';
          } else {
            curr += char;
          }
        }
        cols.push(curr);

        const channelId = cols[3] || cols[4] || '';
        if (!channelId) continue;

        // Try getting full persistent record from SQLite first
        let fromDb: any = null;
        try {
          fromDb = getCreator(channelId);
        } catch (_) {}

        if (fromDb) {
          creatorsMap.set(channelId, {
            id: fromDb.channel_id,
            channelId: fromDb.channel_id,
            channelName: fromDb.channel_name,
            channelUrl: fromDb.channel_url,
            handle: fromDb.handle,
            country: fromDb.country || 'Unknown',
            countryVerified: fromDb.country_status === 'VERIFIED',
            subscriberCount: fromDb.subscriber_count,
            subscriberCountVerified: fromDb.subscriber_status === 'VERIFIED',
            averageViews: fromDb.view_count,
            averageViewsVerified: fromDb.view_status === 'VERIFIED',
            publicBusinessEmail: fromDb.business_email,
            emailVerified: fromDb.email_status === 'VERIFIED',
            sampleVideoTitle: fromDb.video_title || cols[22] || null,
            sampleVideoUrl: fromDb.video_url || cols[21] || null,
            sourceKeyword: cols[2] || fromDb.keywords?.[0] || '',
            keywords: fromDb.keywords || (cols[2] ? [cols[2]] : []),
            isLead: fromDb.qualified === 1,
            leadStatus: fromDb.qualified === 1 ? 'QUALIFIED' : 'DISCOVERED',
            opportunityScore: fromDb.opportunity_score || 50,
            firstDiscoveredAt: fromDb.first_discovered_at || cols[1] || new Date().toISOString(),
            lastSeenAt: fromDb.last_seen_at || cols[1] || new Date().toISOString(),
          });
        } else {
          // Construct from CSV columns
          creatorsMap.set(channelId, {
            id: channelId,
            channelId: channelId,
            channelName: cols[5] || cols[4] || channelId,
            channelUrl: cols[7] || `https://www.youtube.com/channel/${channelId}`,
            handle: cols[6] || null,
            country: cols[8] || 'Unknown',
            countryVerified: cols[9] === 'VERIFIED',
            subscriberCount: cols[11] && !isNaN(Number(cols[11])) ? Number(cols[11]) : null,
            subscriberCountVerified: cols[12] === 'VERIFIED',
            averageViews: cols[14] && !isNaN(Number(cols[14])) ? Number(cols[14]) : null,
            averageViewsVerified: cols[15] === 'VERIFIED',
            publicBusinessEmail: cols[16] || null,
            emailVerified: cols[17] === 'VERIFIED',
            sampleVideoTitle: cols[22] || null,
            sampleVideoUrl: cols[21] || null,
            sourceKeyword: cols[2] || '',
            keywords: cols[2] ? [cols[2]] : [],
            isLead: cols[9] === 'VERIFIED' && cols[12] === 'VERIFIED' && Number(cols[11]) >= 1000,
            leadStatus: (cols[9] === 'VERIFIED' && cols[12] === 'VERIFIED' && Number(cols[11]) >= 1000) ? 'QUALIFIED' : 'DISCOVERED',
            opportunityScore: 50,
            firstDiscoveredAt: cols[1] || new Date().toISOString(),
            lastSeenAt: cols[1] || new Date().toISOString(),
          });
        }
      }
    } catch (e: any) {
      console.error(`[Runs] ❌ Error restoring run CSV ${csvPath}:`, e.message);
    }
  }

  return Array.from(creatorsMap.values());
}

