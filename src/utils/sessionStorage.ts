import { YouTubeVideo, FilterConfig, ActivityLogItem } from '../types';

export interface SavedSessionData {
  videos: YouTubeVideo[];
  filterConfig: FilterConfig;
  activityLogs: ActivityLogItem[];
  savedAt: string;
}

export interface RememberedChannel {
  channelName: string;
  channelUrl?: string;
  addedAt: string;
}

const STORAGE_KEY = 'yt_scraper_saved_session_v1';
const REMEMBERED_CHANNELS_KEY = 'yt_scraper_remembered_channels_v2';

export function loadSavedSession(): SavedSessionData | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.videos)) {
      return parsed as SavedSessionData;
    }
    return null;
  } catch (err) {
    console.error('Failed to load saved session from localStorage:', err);
    return null;
  }
}

export function saveCurrentSession(
  videos: YouTubeVideo[],
  filterConfig: FilterConfig,
  activityLogs: ActivityLogItem[]
): void {
  try {
    if (!videos || videos.length === 0) return;
    const session: SavedSessionData = {
      videos,
      filterConfig,
      activityLogs,
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    
    // Automatically register all video channels into remembered channels memory
    addChannelsToMemory(videos);
  } catch (err) {
    console.error('Failed to save session to localStorage:', err);
  }
}

export function clearSavedSessionStorage(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    console.error('Failed to clear saved session:', err);
  }
}

// ==========================================
// REMEMBERED SCRAPED CHANNELS HISTORY ENGINE
// ==========================================

export function normalizeChannelKey(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\/(www\.)?youtube\.com\//, '')
    .replace(/^@/, '')
    .replace(/\/.*$/, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Extracts comprehensive brand, handle, name, and email tokens for a channel item.
 */
export function getChannelTokens(
  item:
    | {
        channelName?: string;
        channelUrl?: string;
        contactEmail?: string;
        email?: string;
      }
    | string
): Set<string> {
  const tokens = new Set<string>();
  if (!item) return tokens;

  let name = '';
  let url = '';
  let email = '';

  if (typeof item === 'string') {
    if (item.includes('@') && item.includes('.')) {
      email = item;
    } else if (item.includes('http') || item.includes('youtube.com')) {
      url = item;
    } else {
      name = item;
    }
  } else {
    name = item.channelName || '';
    url = item.channelUrl || '';
    email = item.contactEmail || item.email || '';
  }

  const cleanString = (s: string) => s.toLowerCase().trim();

  // 1. Raw lowercased strings
  if (name) tokens.add(cleanString(name));
  if (url) tokens.add(cleanString(url));
  if (email) tokens.add(cleanString(email));

  // 2. Alphanumeric compacted string (e.g. "MKBHD Tech Studio" -> "mkbhdtechstudio")
  if (name) {
    const compacted = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (compacted && compacted.length >= 2) tokens.add(compacted);
  }

  // 3. Extract handle / slug from YouTube URL or @handle
  const rawUrlOrHandle = url || (name.startsWith('@') ? name : '');
  if (rawUrlOrHandle) {
    const match = rawUrlOrHandle.match(/(?:youtube\.com\/(?:@|c\/|user\/|channel\/)?|@)([a-zA-Z0-9_\-.]+)/i);
    if (match && match[1]) {
      const handle = match[1].toLowerCase().replace(/[^a-z0-9]/g, '');
      if (handle && handle.length >= 2) {
        tokens.add(handle);
      }
    }
  }

  // 4. Extract custom domain / brand token from Email
  if (email && email.includes('@')) {
    const parts = email.toLowerCase().split('@');
    if (parts[0]) {
      const uname = parts[0].replace(/[^a-z0-9]/g, '');
      if (uname && uname.length >= 3) tokens.add(uname);
    }
    const domain = parts[1] || '';
    const genericDomains = [
      'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com',
      'protonmail.com', 'icloud.com', 'aol.com', 'zoho.com',
      'mail.com', 'gmx.com', 'yandex.com', 'googlemail.com'
    ];
    if (domain && !genericDomains.includes(domain)) {
      tokens.add(domain);
      const domainPrefix = domain.split('.')[0].replace(/[^a-z0-9]/g, '');
      if (domainPrefix && domainPrefix.length >= 3) {
        tokens.add(domainPrefix);
      }
    }
  }

  // 5. Word tokens from Channel Name (skipping common generic words)
  if (name) {
    const genericWords = new Set([
      'tech', 'studio', 'podcast', 'gaming', 'official', 'channel', 'tv', 'vlogs',
      'media', 'news', 'show', 'network', 'daily', 'clips', 'live', 'video', 'videos',
      'the', 'and', 'inc', 'llc', 'com', 'org', 'net', 'yt', 'youtube', 'co', 'ca', 'uk', 'us',
      'world', 'hub', 'zone', 'box', 'lab', 'labs', 'pro', 'plus', 'review', 'reviews',
      'guide', 'guides', 'central', 'spot', 'corner', 'space', 'station', 'club', 'house'
    ]);
    const words = name.toLowerCase().split(/[^a-z0-9]+/);
    for (const w of words) {
      if (w.length >= 3 && !genericWords.has(w)) {
        tokens.add(w);
      }
    }
  }

  return tokens;
}

export function areChannelsDuplicate(itemA: any, itemB: any): boolean {
  const tokensA = getChannelTokens(itemA);
  const tokensB = getChannelTokens(itemB);

  for (const t of tokensA) {
    if (tokensB.has(t)) return true;
  }
  return false;
}

export function getRememberedChannels(): RememberedChannel[] {
  try {
    const raw = localStorage.getItem(REMEMBERED_CHANNELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getRememberedChannelKeysSet(): Set<string> {
  const list = getRememberedChannels();
  const keysSet = new Set<string>();

  for (const item of list) {
    const tokens = getChannelTokens(item);
    for (const t of tokens) {
      keysSet.add(t);
    }
  }

  return keysSet;
}

export function addChannelsToMemory(
  items: { channelName: string; channelUrl?: string; contactEmail?: string; email?: string }[]
): { addedCount: number; totalCount: number } {
  try {
    const existing = getRememberedChannels();
    const existingKeys = getRememberedChannelKeysSet();
    const nowIso = new Date().toISOString();
    let addedCount = 0;

    const updatedList = [...existing];

    for (const item of items) {
      if (!item.channelName || !item.channelName.trim()) continue;

      const tokens = getChannelTokens(item);
      let isDuplicate = false;
      for (const t of tokens) {
        if (existingKeys.has(t)) {
          isDuplicate = true;
          break;
        }
      }

      if (!isDuplicate) {
        updatedList.push({
          channelName: item.channelName.trim(),
          channelUrl: item.channelUrl,
          addedAt: nowIso,
        });

        for (const t of tokens) {
          existingKeys.add(t);
        }
        addedCount++;
      }
    }

    if (addedCount > 0) {
      localStorage.setItem(REMEMBERED_CHANNELS_KEY, JSON.stringify(updatedList));
    }

    return { addedCount, totalCount: updatedList.length };
  } catch (err) {
    console.error('Failed to update remembered channels memory:', err);
    return { addedCount: 0, totalCount: 0 };
  }
}

export function isChannelInMemory(
  channelName: string,
  channelUrl?: string,
  contactEmail?: string,
  memorySet?: Set<string>
): boolean {
  const set = memorySet || getRememberedChannelKeysSet();
  const tokens = getChannelTokens({ channelName, channelUrl, contactEmail });

  for (const t of tokens) {
    if (set.has(t)) return true;
  }
  return false;
}

export function clearRememberedChannelsHistory(): void {
  try {
    localStorage.removeItem(REMEMBERED_CHANNELS_KEY);
  } catch (err) {
    console.error('Failed to clear remembered channels:', err);
  }
}

