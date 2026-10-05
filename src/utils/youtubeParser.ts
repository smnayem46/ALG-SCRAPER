import { YouTubeVideo, ViewTier, ViewTierId, FilterConfig, ScrapingStats } from '../types';

export const VIEW_TIERS: ViewTier[] = [
  {
    id: 'mega',
    label: 'Mega Viral (> 1M)',
    minViews: 1000000,
    maxViews: Infinity,
    colorClass: 'bg-[#D1FF00]/10 text-[#D1FF00] border-[#D1FF00]/30',
    badgeBg: 'bg-[#D1FF00]',
    badgeText: 'text-black font-bold',
    badgeBorder: 'border-[#D1FF00]',
    description: '1,000,000+ views',
  },
  {
    id: 'high',
    label: 'High Performer (100K - 1M)',
    minViews: 100000,
    maxViews: 999999,
    colorClass: 'bg-white/10 text-white border-white/20',
    badgeBg: 'bg-white',
    badgeText: 'text-black font-bold',
    badgeBorder: 'border-white/40',
    description: '100,000 – 1,000,000 views',
  },
  {
    id: 'mid',
    label: 'Mid-Tier Growth (10K - 100K)',
    minViews: 10000,
    maxViews: 99999,
    colorClass: 'bg-neutral-800 text-neutral-300 border-neutral-700',
    badgeBg: 'bg-neutral-800',
    badgeText: 'text-neutral-300 font-mono',
    badgeBorder: 'border-neutral-700',
    description: '10,000 – 100,000 views',
  },
  {
    id: 'micro',
    label: 'Emerging / Micro (< 10K)',
    minViews: 0,
    maxViews: 9999,
    colorClass: 'bg-neutral-900 text-neutral-500 border-neutral-800',
    badgeBg: 'bg-neutral-900',
    badgeText: 'text-neutral-500 font-mono',
    badgeBorder: 'border-neutral-800',
    description: 'Under 10,000 views',
  },
];

export function getViewTier(views: number): ViewTierId {
  if (views >= 1000000) return 'mega';
  if (views >= 100000) return 'high';
  if (views >= 10000) return 'mid';
  return 'micro';
}

export function formatViewCount(views: number): string {
  if (isNaN(views) || views === null || views === undefined) return '0 views';
  if (views >= 1000000) {
    return `${(views / 1000000).toFixed(1).replace(/\.0$/, '')}M views`;
  }
  if (views >= 1000) {
    return `${(views / 1000).toFixed(1).replace(/\.0$/, '')}K views`;
  }
  return `${views} views`;
}

export function parseSubscriberCount(text: string | null | undefined): number | null {
  if (!text || typeof text !== 'string') return null;
  const t = text.trim();
  if (!t || t === 'NOT FOUND') return null;
  if (/no\s+(?:subscribers|abonnenten|abonn[eé]s)/i.test(t)) return 0;

  if (/\b(?:videos?|views?|aufrufe|vues|visualizaciones)\b/i.test(t) && !/\b(?:subscribers?|abonnenten|abonn[eé]s?|suscriptores|abbonati|inscritos)\b/i.test(t)) {
    return null;
  }

  const subRegex = /([\d.,]+)\s*([KMBkmb])?\s*(?:subscribers?|abonnenten|abonn[eé]s?|suscriptores|abbonati|inscritos)/i;
  const subMatch = t.match(subRegex);

  let rawNum = '';
  let unit = '';

  if (subMatch) {
    rawNum = subMatch[1];
    unit = (subMatch[2] || '').toUpperCase();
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

export function parseViewCount(text: string | null | undefined): number | null {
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

export function extractVideoId(url: string): string | null {
  if (!url) return null;
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=|shorts\/|live\/)([^#&?]*).*/;
  const match = url.match(regExp);
  return match && match[2].length === 11 ? match[2] : null;
}

export function isEnglishContent(title: string, channelName: string, niche?: string): boolean {
  const combined = `${title || ''} ${channelName || ''} ${niche || ''}`.trim();
  if (!combined) return true;

  // 1. Check for Non-English South Asian / Regional scripts (Bengali, Devanagari, Tamil, Telugu, Malayalam, Gujarati, Gurmukhi, Kannada)
  const NON_ENGLISH_SCRIPT_REGEX = /[\u0980-\u09FF\u0900-\u097F\u0B80-\u0BFF\u0C00-\u0C7F\u0D00-\u0D7F\u0A80-\u0AFF\u0A00-\u0A7F\u0C80-\u0CFF]/;
  if (NON_ENGLISH_SCRIPT_REGEX.test(combined)) {
    return false;
  }

  // 2. Check for explicit non-English BD and IN regional language / localized markers
  const BD_IN_REGIONAL_REGEX = /\b(bangla|bengali|bangladesh|dhaka|chittagong|sylhet|bd tech|bangladeshi|bd creator|hindi|telugu|tamil|malayalam|kannada|marathi|bhojpuri|punjabi|gujarati|desi|bollywood|tollywood|kollywood|in hindi|in bangla|hindi vlog|bangla vlog|bangla natok|bd funny|bd news)\b/i;
  if (BD_IN_REGIONAL_REGEX.test(combined)) {
    return false;
  }

  return true;
}

// Convert relative strings like "2 weeks ago", "1 month ago", "4 years ago" to ISO Date string (YYYY-MM-DD)
// Current reference date: 2026-08-10
export function parseRelativeDateToISO(relativeStr: string, refDate: Date = new Date('2026-08-10')): string {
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

  // Check for direct YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(relativeStr)) {
    return relativeStr;
  }

  return date.toISOString().split('T')[0];
}

export function getRelativeDateFromISO(isoStr: string, refDate: Date = new Date('2026-08-10')): string {
  if (!isoStr) return 'Recently';
  if (/^\d+\s*(day|week|month|year)s?\s*ago$/i.test(isoStr.trim())) {
    return isoStr;
  }
  const targetDate = new Date(isoStr);
  if (isNaN(targetDate.getTime())) return isoStr;

  const diffMs = refDate.getTime() - targetDate.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) return 'Today';
  if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? '' : 's'} ago`;
  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks < 4) return `${diffWeeks} week${diffWeeks === 1 ? '' : 's'} ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths} month${diffMonths === 1 ? '' : 's'} ago`;
  const diffYears = Math.floor(diffDays / 365);
  return `${diffYears} year${diffYears === 1 ? '' : 's'} ago`;
}

// Helper to compute 2 months ago from today (2026-08-10)
export function getDefaultDateRange(): { startDate: string; endDate: string } {
  const refDate = new Date('2026-08-10');
  const endDate = refDate.toISOString().split('T')[0];

  const startDateObj = new Date(refDate);
  startDateObj.setMonth(startDateObj.getMonth() - 2);
  const startDate = startDateObj.toISOString().split('T')[0];

  return { startDate, endDate };
}

// Parse view count from strings like "1.2M views", "450K views", "12,430 views", "1.5 million"
export function parseViewCountString(rawViews: string): number {
  if (!rawViews) return 0;
  const clean = rawViews.toLowerCase().replace(/views?/g, '').replace(/,/g, '').trim();

  if (clean.includes('m')) {
    const val = parseFloat(clean.replace('m', ''));
    return Math.round(val * 1000000);
  }
  if (clean.includes('k')) {
    const val = parseFloat(clean.replace('k', ''));
    return Math.round(val * 1000);
  }
  if (clean.includes('b')) {
    const val = parseFloat(clean.replace('b', ''));
    return Math.round(val * 1000000000);
  }

  const num = parseInt(clean, 10);
  return isNaN(num) ? 0 : num;
}

// Parse unformatted text / pasted URLs or lines
export function parsePastedTextToVideos(text: string): YouTubeVideo[] {
  if (!text) return [];

  const lines = text.split(/\r?\n/);
  const videos: YouTubeVideo[] = [];
  const seenIds = new Set<string>();

  // RegEx for youtube URLs
  const urlRegex = /(https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/|live\/)|youtu\.be\/)[a-zA-Z0-9_-]{11})/gi;
  const foundUrls = text.match(urlRegex) || [];

  for (let i = 0; i < foundUrls.length; i++) {
    const url = foundUrls[i];
    const videoId = extractVideoId(url);
    if (!videoId || seenIds.has(videoId)) continue;
    seenIds.add(videoId);

    // Look for surrounding text for title/channel/views context
    const isLive = url.includes('/live/') || text.toLowerCase().includes('live stream') || text.toLowerCase().includes('streamed');
    const isShort = url.includes('/shorts/');

    // Look for contact email in text
    let contactEmail = "";
    const emailMatch = text.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
    if (emailMatch && emailMatch[1]) {
      const cand = emailMatch[1].trim();
      if (!cand.endsWith('.png') && !cand.endsWith('.jpg') && !cand.endsWith('.svg') && !cand.includes('schema.org') && !cand.includes('example.com')) {
        contactEmail = cand;
      }
    }

    const relativeDate = '3 weeks ago';
    const publishedDate = parseRelativeDateToISO(relativeDate);

    videos.push({
      id: videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: `YouTube Video (${videoId})`,
      channelName: 'Extracted Channel',
      contactEmail,
      publishedDate,
      relativeDate,
      viewCount: 0,
      formattedViews: 'Views pending',
      isLiveStream: isLive,
      isShort: isShort,
      duration: isShort ? '0:55' : '14:20',
      thumbnailUrl: `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
      categoryTier: getViewTier(0),
      selected: true,
    });
  }

  return videos;
}

// Main Filter Pipeline
export function filterVideos(
  videos: YouTubeVideo[],
  config: FilterConfig
): { filtered: YouTubeVideo[]; stats: ScrapingStats } {
  let filteredOutDate = 0;
  let filteredOutDuplicateChannel = 0;
  let filteredOutLiveStream = 0;
  let filteredOutViews = 0;

  const startDateObj = new Date(config.startDate);
  const endDateObj = new Date(config.endDate);
  // Set end date time to end of day
  endDateObj.setHours(23, 59, 59, 999);

  // Step 1: Filter Date & Live Stream & View Range
  const step1List = videos.filter((v) => {
    // Check Live Stream
    if (config.excludeLiveStreams && v.isLiveStream) {
      filteredOutLiveStream++;
      return false;
    }

    // Check Date Range
    const videoDate = new Date(v.publishedDate);
    if (videoDate < startDateObj || videoDate > endDateObj) {
      filteredOutDate++;
      return false;
    }

    // Check View Count Tier & Range
    const tier = getViewTier(v.viewCount);
    if (config.selectedTiers.length > 0 && !config.selectedTiers.includes(tier)) {
      filteredOutViews++;
      return false;
    }

    if (v.viewCount < config.minViews || v.viewCount > config.maxViews) {
      filteredOutViews++;
      return false;
    }

    // Check English Language & Non-South Asian regional content
    if (config.englishOnly && !isEnglishContent(v.title, v.channelName, v.niche)) {
      return false;
    }

    // Keyword Search Filter
    if (config.searchKeyword.trim()) {
      const q = config.searchKeyword.toLowerCase();
      const matchTitle = v.title.toLowerCase().includes(q);
      const matchChannel = v.channelName.toLowerCase().includes(q);
      if (!matchTitle && !matchChannel) {
        return false;
      }
    }

    // Niche Category Filter
    if (config.selectedNiche && config.selectedNiche !== 'All') {
      const vNiche = (v.niche || '').toLowerCase();
      const selNiche = config.selectedNiche.toLowerCase();
      if (vNiche && !vNiche.includes(selNiche) && !selNiche.includes(vNiche)) {
        return false;
      }
    }

    return true;
  });

  // Step 2: Apply Unique Channel Constraint ("it should not get the same video channel")
  let step2List: YouTubeVideo[] = [];
  if (config.uniqueChannel) {
    const channelMap = new Map<string, YouTubeVideo[]>();

    for (const v of step1List) {
      const channelKey = v.channelName.trim().toLowerCase();
      if (!channelMap.has(channelKey)) {
        channelMap.set(channelKey, []);
      }
      channelMap.get(channelKey)!.push(v);
    }

    for (const [_, channelVideos] of channelMap.entries()) {
      if (channelVideos.length > 1) {
        filteredOutDuplicateChannel += channelVideos.length - 1;
      }

      // Sort channel videos according to strategy
      if (config.uniqueChannelStrategy === 'highest_views') {
        channelVideos.sort((a, b) => b.viewCount - a.viewCount);
      } else if (config.uniqueChannelStrategy === 'newest') {
        channelVideos.sort(
          (a, b) => new Date(b.publishedDate).getTime() - new Date(a.publishedDate).getTime()
        );
      } else {
        channelVideos.sort(
          (a, b) => new Date(a.publishedDate).getTime() - new Date(b.publishedDate).getTime()
        );
      }

      // Pick top video for this channel
      step2List.push(channelVideos[0]);
    }
  } else {
    step2List = [...step1List];
  }

  // Sort final list by view count descending by default
  step2List.sort((a, b) => b.viewCount - a.viewCount);

  return {
    filtered: step2List,
    stats: {
      totalScraped: videos.length,
      filteredOutDate,
      filteredOutDuplicateChannel,
      filteredOutLiveStream,
      filteredOutViews,
      finalCount: step2List.length,
    },
  };
}
