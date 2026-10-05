/**
 * ===========================================================================
 * YOUTUBE DATA API V3 SERVICE (ADDITIVE DATA LAYER)
 * ===========================================================================
 * Integrates official YouTube Data API v3 using the project's existing secret:
 * `YouTube_Data_API_v3` (or YOUTUBE_DATA_API_V3).
 *
 * Directives:
 * - Never log or print the raw API key.
 * - Never expose the secret to client/browser.
 * - Additive pipeline: Search -> Channels Batch -> Videos Batch -> Dedupe & Validation.
 * - Explicitly handle 401, 403 (blocked/restricted), 429, and quota exceeded.
 * - If API is unavailable, blocked, or quota-exhausted, signal fallback to browser scraper.
 * - Never generate fake views, fake subscriber counts, or fake emails.
 */

export interface YouTubeSearchItem {
  videoId: string;
  videoTitle: string;
  channelId: string;
  channelTitle: string;
  publishedAt: string;
  description: string;
}

export interface YouTubeChannelDetails {
  channelId: string;
  channelTitle: string;
  description: string;
  customUrl?: string; // handle, e.g. @wanderlust
  country?: string; // Declared country from snippet.country
  subscriberCount: number | null;
  videoCount: number | null;
  totalViews: number | null;
  hiddenSubscriberCount: boolean;
}

export interface YouTubeVideoDetails {
  videoId: string;
  title: string;
  channelId: string;
  channelTitle: string;
  publishedAt: string;
  description: string;
  viewCount: number | null;
}

export interface DiscoveredCreatorFromApi {
  channelId: string;
  channelName: string;
  channelUrl: string;
  handle?: string;
  country?: string;
  declaredCountry?: string;
  countrySource?: string;
  subscriberCount: number | null;
  subscriberCountVerified: boolean;
  subscriberCountSource?: string;
  totalViews: number | null;
  videoCount: number | null;
  description?: string;
  publicBusinessEmail: string | null;
  emailVerified: boolean;
  emailSource?: string;
  sampleVideoTitle?: string;
  sampleVideoUrl?: string;
  averageViews?: number | null;
  averageViewsVerified?: boolean;
}

export interface YouTubeApiStatus {
  configured: boolean;
  lastCheckedAt: string | null;
  status: 'READY' | 'BLOCKED_403' | 'UNAUTHORIZED_401' | 'QUOTA_EXCEEDED_429' | 'ERROR' | 'UNCONFIGURED';
  errorMessage: string | null;
  quotaExceeded: boolean;
  isBlocked: boolean;
  totalCalls: number;
}

// In-memory status tracker (server-side only)
const apiStatus: YouTubeApiStatus = {
  configured: false,
  lastCheckedAt: null,
  status: 'UNCONFIGURED',
  errorMessage: null,
  quotaExceeded: false,
  isBlocked: false,
  totalCalls: 0,
};

/**
 * Securely retrieve the YouTube Data API key from environment secrets.
 * Reads existing project secret: `YouTube_Data_API_v3`
 */
export function getYouTubeApiKey(): string {
  const key = (
    process.env.YouTube_Data_API_v3 ||
    process.env.YOUTUBE_DATA_API_V3 ||
    process.env.YOUTUBE_API_KEY ||
    ''
  ).trim();
  apiStatus.configured = key.length > 0;
  return key;
}

export function getYouTubeApiStatus(): YouTubeApiStatus {
  const hasKey = getYouTubeApiKey().length > 0;
  return {
    ...apiStatus,
    configured: hasKey,
  };
}

/**
 * Extract authentic public email from description text without guessing or synthesizing.
 */
export function extractAuthenticEmailFromText(text?: string | null): string | null {
  if (!text || typeof text !== 'string') return null;

  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
  if (!matches) return null;

  for (const raw of matches) {
    const email = raw
      .trim()
      .toLowerCase()
      .replace(/^[<("'`]+/, '')
      .replace(/[>),."'`]+$/, '');

    if (!email) continue;

    // Filter out common system/placeholder/file extensions
    if (
      email.endsWith('@youtube.com') ||
      email.endsWith('@google.com') ||
      email.endsWith('.png') ||
      email.endsWith('.jpg') ||
      email.endsWith('.jpeg') ||
      email.includes('example.com') ||
      email.includes('domain.com')
    ) {
      continue;
    }

    return email;
  }

  return null;
}

/**
 * Execute YouTube Data API search.list for a given keyword
 */
export async function searchYouTubeApi(
  keyword: string,
  maxPages: number = 1
): Promise<{
  success: boolean;
  items: YouTubeSearchItem[];
  error?: { code: number; message: string; isQuota: boolean; isBlocked: boolean };
}> {
  const apiKey = getYouTubeApiKey();
  if (!apiKey) {
    apiStatus.status = 'UNCONFIGURED';
    apiStatus.errorMessage = 'YouTube_Data_API_v3 secret is not configured in environment.';
    return {
      success: false,
      items: [],
      error: { code: 400, message: 'API key not configured', isQuota: false, isBlocked: false },
    };
  }

  const results: YouTubeSearchItem[] = [];
  let nextPageToken: string | null = null;
  let pageCount = 0;

  try {
    while (pageCount < Math.max(1, maxPages)) {
      pageCount++;
      apiStatus.totalCalls++;
      apiStatus.lastCheckedAt = new Date().toISOString();

      let url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=50&q=${encodeURIComponent(
        keyword
      )}&key=${encodeURIComponent(apiKey)}`;

      if (nextPageToken) {
        url += `&pageToken=${encodeURIComponent(nextPageToken)}`;
      }

      const res = await fetch(url);
      const data = await res.json();

      if (!res.ok || data.error) {
        const code = data.error?.code || res.status;
        const msg = data.error?.message || `HTTP ${res.status}`;
        const isQuota =
          code === 429 ||
          msg.toLowerCase().includes('quota') ||
          msg.toLowerCase().includes('rate limit');
        const isBlocked =
          code === 403 &&
          (msg.toLowerCase().includes('blocked') || msg.toLowerCase().includes('forbidden'));

        apiStatus.errorMessage = msg;
        apiStatus.lastCheckedAt = new Date().toISOString();

        if (code === 401) {
          apiStatus.status = 'UNAUTHORIZED_401';
        } else if (isQuota) {
          apiStatus.status = 'QUOTA_EXCEEDED_429';
          apiStatus.quotaExceeded = true;
        } else if (isBlocked) {
          apiStatus.status = 'BLOCKED_403';
          apiStatus.isBlocked = true;
        } else {
          apiStatus.status = 'ERROR';
        }

        return {
          success: false,
          items: results,
          error: { code, message: msg, isQuota, isBlocked },
        };
      }

      apiStatus.status = 'READY';
      apiStatus.errorMessage = null;

      if (Array.isArray(data.items)) {
        for (const item of data.items) {
          const videoId = item.id?.videoId;
          if (videoId) {
            results.push({
              videoId,
              videoTitle: item.snippet?.title || '',
              channelId: item.snippet?.channelId || '',
              channelTitle: item.snippet?.channelTitle || '',
              publishedAt: item.snippet?.publishedAt || '',
              description: item.snippet?.description || '',
            });
          }
        }
      }

      nextPageToken = data.nextPageToken || null;
      if (!nextPageToken) break;
    }

    return { success: true, items: results };
  } catch (err: any) {
    apiStatus.status = 'ERROR';
    apiStatus.errorMessage = err.message || 'Network error connecting to YouTube Data API';
    return {
      success: false,
      items: results,
      error: { code: 500, message: err.message, isQuota: false, isBlocked: false },
    };
  }
}

/**
 * Batch fetch channel details via channels.list (up to 50 channel IDs per call)
 */
export async function fetchChannelsDetailsApi(
  channelIds: string[]
): Promise<{
  success: boolean;
  channels: Map<string, YouTubeChannelDetails>;
  error?: { code: number; message: string };
}> {
  const apiKey = getYouTubeApiKey();
  const resultMap = new Map<string, YouTubeChannelDetails>();
  if (!apiKey || channelIds.length === 0) {
    return { success: apiKey ? true : false, channels: resultMap };
  }

  // Filter unique valid channel IDs
  const uniqueIds = Array.from(new Set(channelIds.filter((id) => id && id.startsWith('UC'))));
  if (uniqueIds.length === 0) {
    return { success: true, channels: resultMap };
  }

  // Chunk in batches of 50
  const BATCH_SIZE = 50;
  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    const chunk = uniqueIds.slice(i, i + BATCH_SIZE);
    apiStatus.totalCalls++;

    try {
      const url = `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&id=${encodeURIComponent(
        chunk.join(',')
      )}&key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(url);
      const data = await res.json();

      if (!res.ok || data.error) {
        const code = data.error?.code || res.status;
        const msg = data.error?.message || `HTTP ${res.status}`;
        return { success: false, channels: resultMap, error: { code, message: msg } };
      }

      if (Array.isArray(data.items)) {
        for (const item of data.items) {
          const cId = item.id;
          const snippet = item.snippet || {};
          const stats = item.statistics || {};

          let subs: number | null = null;
          if (stats.hiddenSubscriberCount !== true && stats.subscriberCount !== undefined) {
            const parsed = parseInt(stats.subscriberCount, 10);
            if (!isNaN(parsed) && Number.isFinite(parsed)) {
              subs = parsed;
            }
          }

          let vCount: number | null = null;
          if (stats.videoCount !== undefined) {
            const parsed = parseInt(stats.videoCount, 10);
            if (!isNaN(parsed)) vCount = parsed;
          }

          let tViews: number | null = null;
          if (stats.viewCount !== undefined) {
            const parsed = parseInt(stats.viewCount, 10);
            if (!isNaN(parsed)) tViews = parsed;
          }

          resultMap.set(cId, {
            channelId: cId,
            channelTitle: snippet.title || '',
            description: snippet.description || '',
            customUrl: snippet.customUrl || undefined,
            country: snippet.country || undefined, // Real declared country e.g. "US", "DE"
            subscriberCount: subs,
            videoCount: vCount,
            totalViews: tViews,
            hiddenSubscriberCount: !!stats.hiddenSubscriberCount,
          });
        }
      }
    } catch (err: any) {
      return { success: false, channels: resultMap, error: { code: 500, message: err.message } };
    }
  }

  return { success: true, channels: resultMap };
}

/**
 * Batch fetch video details and view statistics via videos.list
 */
export async function fetchVideosDetailsApi(
  videoIds: string[]
): Promise<{
  success: boolean;
  videos: Map<string, YouTubeVideoDetails>;
  error?: { code: number; message: string };
}> {
  const apiKey = getYouTubeApiKey();
  const resultMap = new Map<string, YouTubeVideoDetails>();
  if (!apiKey || videoIds.length === 0) {
    return { success: apiKey ? true : false, videos: resultMap };
  }

  const uniqueIds = Array.from(new Set(videoIds.filter((id) => id && id.length > 5)));
  if (uniqueIds.length === 0) {
    return { success: true, videos: resultMap };
  }

  const BATCH_SIZE = 50;
  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    const chunk = uniqueIds.slice(i, i + BATCH_SIZE);
    apiStatus.totalCalls++;

    try {
      const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${encodeURIComponent(
        chunk.join(',')
      )}&key=${encodeURIComponent(apiKey)}`;

      const res = await fetch(url);
      const data = await res.json();

      if (!res.ok || data.error) {
        const code = data.error?.code || res.status;
        const msg = data.error?.message || `HTTP ${res.status}`;
        return { success: false, videos: resultMap, error: { code, message: msg } };
      }

      if (Array.isArray(data.items)) {
        for (const item of data.items) {
          const vId = item.id;
          const snippet = item.snippet || {};
          const stats = item.statistics || {};

          let views: number | null = null;
          if (stats.viewCount !== undefined) {
            const parsed = parseInt(stats.viewCount, 10);
            if (!isNaN(parsed) && Number.isFinite(parsed)) {
              views = parsed;
            }
          }

          resultMap.set(vId, {
            videoId: vId,
            title: snippet.title || '',
            channelId: snippet.channelId || '',
            channelTitle: snippet.channelTitle || '',
            publishedAt: snippet.publishedAt || '',
            description: snippet.description || '',
            viewCount: views,
          });
        }
      }
    } catch (err: any) {
      return { success: false, videos: resultMap, error: { code: 500, message: err.message } };
    }
  }

  return { success: true, videos: resultMap };
}

/**
 * Standard country code ISO mapping for declared YouTube API snippet.country
 */
const COUNTRY_CODE_MAP: Record<string, string> = {
  IN: 'India',
  BD: 'Bangladesh',
  US: 'United States',
  GB: 'United Kingdom',
  UK: 'United Kingdom',
  CA: 'Canada',
  AU: 'Australia',
  DE: 'Germany',
  FR: 'France',
  JP: 'Japan',
  KR: 'South Korea',
  BR: 'Brazil',
  MX: 'Mexico',
  IT: 'Italy',
  ES: 'Spain',
  NL: 'Netherlands',
  SE: 'Sweden',
  CH: 'Switzerland',
  PL: 'Poland',
  TR: 'Turkey',
  ID: 'Indonesia',
  PH: 'Philippines',
  VN: 'Vietnam',
  TH: 'Thailand',
  NG: 'Nigeria',
  ZA: 'South Africa',
  PK: 'Pakistan',
  EG: 'Egypt',
  SA: 'Saudi Arabia',
  AE: 'United Arab Emirates',
  NZ: 'New Zealand',
  SG: 'Singapore',
  IE: 'Ireland',
  NO: 'Norway',
  DK: 'Denmark',
  FI: 'Finland',
  AT: 'Austria',
  BE: 'Belgium',
  PT: 'Portugal',
  GR: 'Greece',
  CZ: 'Czech Republic',
  RO: 'Romania',
  HU: 'Hungary',
  IL: 'Israel',
  CO: 'Colombia',
  AR: 'Argentina',
  CL: 'Chile',
  PE: 'Peru',
};

export function resolveCountryFromApiCode(code?: string): { country: string; isVerified: boolean } {
  if (!code || typeof code !== 'string') {
    return { country: 'Unknown', isVerified: false };
  }
  const clean = code.trim().toUpperCase();
  if (COUNTRY_CODE_MAP[clean]) {
    return { country: COUNTRY_CODE_MAP[clean], isVerified: true };
  }
  return { country: clean, isVerified: true };
}

/**
 * Master Discovery via YouTube Data API v3
 * 1. search.list
 * 2. channels.list (batch)
 * 3. videos.list (batch)
 * 4. Structured Mapping for upsertCreatorFromRaw
 */
export async function discoverViaYouTubeApi(
  keyword: string,
  options: { maxPages?: number } = {}
): Promise<{
  success: boolean;
  creators: DiscoveredCreatorFromApi[];
  videosProcessed: number;
  apiUsed: boolean;
  fallbackRequired: boolean;
  errorReason?: string;
}> {
  const maxPages = options.maxPages || parseInt(process.env.YOUTUBE_API_MAX_PAGES || '1', 10) || 1;

  // 1. Search YouTube Data API
  const searchResult = await searchYouTubeApi(keyword, maxPages);

  if (!searchResult.success) {
    return {
      success: false,
      creators: [],
      videosProcessed: 0,
      apiUsed: true,
      fallbackRequired: true,
      errorReason: searchResult.error
        ? `[YouTube API Error ${searchResult.error.code}] ${searchResult.error.message}`
        : 'Search API failed',
    };
  }

  const searchItems = searchResult.items;
  if (searchItems.length === 0) {
    return {
      success: true,
      creators: [],
      videosProcessed: 0,
      apiUsed: true,
      fallbackRequired: true, // Empty results -> fallback to browser to ensure thoroughness
      errorReason: 'No video results returned by search.list',
    };
  }

  // 2. Collect unique Channel IDs & Video IDs
  const channelIds = Array.from(new Set(searchItems.map((s) => s.channelId).filter(Boolean)));
  const videoIds = Array.from(new Set(searchItems.map((s) => s.videoId).filter(Boolean)));

  // 3. Batch fetch Channel & Video details
  const [channelsRes, videosRes] = await Promise.all([
    fetchChannelsDetailsApi(channelIds),
    fetchVideosDetailsApi(videoIds),
  ]);

  const channelMap = channelsRes.channels;
  const videoMap = videosRes.videos;

  // 4. Map into Discovered Creators
  const creatorsMap = new Map<string, DiscoveredCreatorFromApi>();

  for (const item of searchItems) {
    const chanDetails = channelMap.get(item.channelId);
    const vidDetails = videoMap.get(item.videoId);

    const channelName = chanDetails?.channelTitle || item.channelTitle || 'YouTube Creator';
    const channelId = item.channelId;
    const channelUrl = chanDetails?.customUrl
      ? `https://www.youtube.com/${chanDetails.customUrl}`
      : `https://www.youtube.com/channel/${channelId}`;
    const handle = chanDetails?.customUrl || undefined;

    // Resolve real declared country from snippet.country
    const countryRes = resolveCountryFromApiCode(chanDetails?.country);

    // Extract email from authentic descriptions
    const descText = `${chanDetails?.description || ''}\n${vidDetails?.description || ''}\n${item.description || ''}`;
    const email = extractAuthenticEmailFromText(descText);

    // Real Subscriber Count
    const subs = chanDetails?.subscriberCount ?? null;
    const subsVerified = subs !== null && typeof subs === 'number';

    // Sample video details
    const sampleTitle = vidDetails?.title || item.videoTitle || undefined;
    const sampleUrl = `https://www.youtube.com/watch?v=${item.videoId}`;
    const views = vidDetails?.viewCount ?? null;

    if (!creatorsMap.has(channelId)) {
      creatorsMap.set(channelId, {
        channelId,
        channelName,
        channelUrl,
        handle,
        country: countryRes.country,
        declaredCountry: countryRes.country !== 'Unknown' ? countryRes.country : undefined,
        countrySource: countryRes.isVerified ? 'youtube_data_api_v3_declared' : undefined,
        subscriberCount: subs,
        subscriberCountVerified: subsVerified,
        subscriberCountSource: subsVerified ? 'youtube_data_api_v3' : undefined,
        totalViews: chanDetails?.totalViews ?? null,
        videoCount: chanDetails?.videoCount ?? null,
        description: chanDetails?.description || item.description || undefined,
        publicBusinessEmail: email,
        emailVerified: !!email,
        emailSource: email ? 'youtube_data_api_v3_description' : undefined,
        sampleVideoTitle: sampleTitle,
        sampleVideoUrl: sampleUrl,
        averageViews: views,
        averageViewsVerified: views !== null,
      });
    }
  }

  const creators = Array.from(creatorsMap.values());

  return {
    success: true,
    creators,
    videosProcessed: searchItems.length,
    apiUsed: true,
    fallbackRequired: false,
  };
}
