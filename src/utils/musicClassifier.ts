export type MusicClassification =
  | 'NOT_MUSIC'
  | 'LIKELY_MUSIC'
  | 'MUSIC_VIDEO'
  | 'MUSIC_CHANNEL'
  | 'RECORD_LABEL'
  | 'OFFICIAL_ARTIST'
  | 'MUSIC_PRODUCER'
  | 'REVIEW';

export interface FilteredMusicContent {
  id: string;
  videoId?: string | null;
  videoUrl?: string | null;
  videoTitle?: string | null;
  sampleVideoTitle?: string | null;
  sampleVideoUrl?: string | null;
  channelId?: string | null;
  channelName: string;
  channelUrl?: string | null;
  handle?: string | null;
  keyword?: string | null;
  sourceKeyword?: string | null;
  discoveryRunId?: string | null;
  musicScore: number;
  classification: MusicClassification;
  musicClassification?: MusicClassification;
  detectedSignals: string[];
  matchedSignals: string[];
  filterReason: string;
  filteredAt: string;
  subscriberCount?: number | null;
  email?: string | null;
  publicBusinessEmail?: string | null;
  country?: string | null;
  source?: 'KEYWORD' | 'GRAPH' | 'RECOMMENDATION' | string;
}

export interface MusicFilterConfig {
  enabled: boolean;
  filterMusicVideos?: boolean;
  filterMusicChannels?: boolean;
  filterOfficialArtists?: boolean;
  filterRecordLabels?: boolean;
  filterMusicProducers?: boolean;
  musicScoreThreshold?: number; // default 5
  channelMusicRatioThreshold?: number; // default 0.70
  thresholdScore?: number;
  whitelistKeywords?: string[];
  blacklistKeywords?: string[];
}

export interface MusicClassificationResult {
  isMusic: boolean;
  isMusicExcluded?: boolean;
  musicScore: number;
  classification: MusicClassification;
  detectedSignals: string[];
  matchedSignals?: string[];
  filterReason: string;
}

// Strong signals (+5 points each)
const STRONG_MUSIC_KEYWORDS = [
  'official music video',
  'official video',
  'official audio',
  'official lyric video',
  'lyric video',
  'lyrics video',
  'official music',
  'official release',
  'new single',
  'new song',
  'new album',
  'full album',
  'official track',
  'song release',
  'music release',
  'vevo',
  'official artist channel',
  'record label',
  'music records',
  'entertainment records',
  'soundtrack',
  'live in concert',
  'remix audio',
  'remastered audio',
  'cover song',
  'vocal cover',
  'type beat',
  'instrumental beat',
  'music video'
];

// Medium signals (+3 points each)
const MEDIUM_MUSIC_KEYWORDS = [
  'singer',
  'rapper',
  'musician',
  'band',
  'songwriter',
  'composer',
  'dj',
  'music producer',
  'beatmaker',
  'recording artist',
  'vocalist',
  'hip hop producer',
  'trap beat',
  'buy beats',
  'fl studio beat',
  'ableton beat',
  'audio release',
  'ep',
  'mixtape',
  'karaoke',
  'song',
  'tracks',
  'singles',
  'discography',
  'album',
  'music performance'
];

// Weak signals (+1 point each)
const WEAK_MUSIC_KEYWORDS = [
  'music',
  'song',
  'track',
  'audio',
  'sound',
  'beat',
  'melody',
  'rhythm',
  'vocal',
  'instrumental'
];

// Educational / Review / Tutorial overrides (Subtract 8 points or mark as REVIEW)
const EXEMPTION_KEYWORDS = [
  'tutorial',
  'how to edit',
  'premiere pro',
  'after effects',
  'davinci resolve',
  'editing tutorial',
  'video editing',
  'camera review',
  'mic review',
  'microphone',
  'gear review',
  'software review',
  'plugin review',
  'vst review',
  'ableton tutorial',
  'logic pro tutorial',
  'fl studio tutorial',
  'how to grow',
  'channel review',
  'youtube tips',
  'breakdown',
  'editing breakdown',
  'music video breakdown',
  'case study',
  'reaction & review',
  'documentary',
  'course',
  'lesson',
  'industry breakdown',
  'how i edit',
  'tech review',
  'unboxing'
];

// Record label indicators
const RECORD_LABEL_INDICATORS = [
  'record label',
  'records',
  'music label',
  'entertainment label',
  'music group',
  'sound records',
  'recordings'
];

// Official artist indicators
const OFFICIAL_ARTIST_INDICATORS = [
  'vevo',
  'official artist channel',
  'official artist',
  'topic', // YouTube Music Topic channels e.g. "Artist - Topic"
  'official channel of',
  'singer & songwriter',
  'recording artist'
];

// Producer indicators
const PRODUCER_INDICATORS = [
  'music producer',
  'beatmaker',
  'beat producer',
  'making beats',
  'buy beats',
  'type beat producer',
  'hip hop producer'
];

export function classifyMusicContent(
  input: {
    title?: string | null;
    videoTitle?: string | null;
    videoUrl?: string | null;
    channelName?: string | null;
    channelUrl?: string | null;
    description?: string | null;
    handle?: string | null;
    category?: string | null;
    tags?: string[];
    email?: string | null;
    keywords?: string[];
  },
  config: MusicFilterConfig = {
    enabled: true,
    filterMusicVideos: true,
    filterMusicChannels: true,
    filterOfficialArtists: true,
    filterRecordLabels: true,
    filterMusicProducers: true,
    musicScoreThreshold: 5,
    channelMusicRatioThreshold: 0.70,
  }
): MusicClassificationResult {
  if (!config.enabled) {
    return {
      isMusic: false,
      musicScore: 0,
      classification: 'NOT_MUSIC',
      detectedSignals: [],
      filterReason: 'Music filter is currently disabled',
    };
  }

  const titleText = (input.videoTitle || input.title || '').toLowerCase();
  const channelText = (input.channelName || '').toLowerCase();
  const descText = (input.description || '').toLowerCase();
  const handleText = (input.handle || '').toLowerCase();
  const kwText = (input.keywords || []).join(' ').toLowerCase();
  const fullText = `${titleText} ${channelText} ${descText} ${handleText} ${kwText}`;

  const detectedSignals: string[] = [];
  let score = 0;

  // 1. Check Exemption / Educational / Review Keywords first
  let isReviewOrTutorial = false;
  for (const ex of EXEMPTION_KEYWORDS) {
    if (fullText.includes(ex)) {
      detectedSignals.push(`Educational/Review Signal: "${ex}"`);
      isReviewOrTutorial = true;
    }
  }

  // 2. Strong signals (+5)
  for (const kw of STRONG_MUSIC_KEYWORDS) {
    if (fullText.includes(kw)) {
      score += 5;
      detectedSignals.push(`Strong Signal: "${kw}" (+5)`);
    }
  }

  // 3. Medium signals (+3)
  for (const kw of MEDIUM_MUSIC_KEYWORDS) {
    if (fullText.includes(kw)) {
      score += 3;
      detectedSignals.push(`Medium Signal: "${kw}" (+3)`);
    }
  }

  // 4. Weak signals (+1)
  for (const kw of WEAK_MUSIC_KEYWORDS) {
    // Only match whole words for weak signals to avoid false positives
    const regex = new RegExp(`\\b${kw}\\b`, 'i');
    if (regex.test(fullText)) {
      score += 1;
      detectedSignals.push(`Weak Signal: "${kw}" (+1)`);
    }
  }

  // 5. Special Patterns:
  // "ft.", "feat.", "prod. by", "x" in song context e.g. "Artist A x Artist B"
  if (/\b(ft\.|feat\.|prod\.\s*by)\b/i.test(titleText)) {
    score += 4;
    detectedSignals.push('Featured Artist / Producer Tag (ft./feat./prod. by) (+4)');
  }

  // Check channel handle e.g. @vevo, @records, @music
  if (handleText.includes('vevo')) {
    score += 10;
    detectedSignals.push('Handle contains VEVO (+10)');
  }

  // 6. Apply Exemption Deduction
  if (isReviewOrTutorial) {
    // If it's explicitly a review or tutorial, deduct 8 points
    score = Math.max(0, score - 8);
    detectedSignals.push('Deducted -8 points due to Tutorial/Review/Educational context');
  }

  // 7. Check specific classification types
  let classification: MusicClassification = 'NOT_MUSIC';

  if (isReviewOrTutorial && score < config.musicScoreThreshold) {
    classification = 'REVIEW';
  } else if (score >= config.musicScoreThreshold) {
    // Check for Record Label
    let isRecordLabel = false;
    for (const ind of RECORD_LABEL_INDICATORS) {
      if (channelText.includes(ind) || descText.includes(ind)) {
        isRecordLabel = true;
        detectedSignals.push(`Record Label Match: "${ind}"`);
        break;
      }
    }

    // Check for Official Artist
    let isOfficialArtist = false;
    for (const ind of OFFICIAL_ARTIST_INDICATORS) {
      if (channelText.includes(ind) || descText.includes(ind) || handleText.includes(ind)) {
        isOfficialArtist = true;
        detectedSignals.push(`Official Artist Match: "${ind}"`);
        break;
      }
    }

    // Check for Music Producer
    let isProducer = false;
    // Exclude video/film producer
    if (
      !channelText.includes('video producer') &&
      !channelText.includes('film producer') &&
      !channelText.includes('content producer')
    ) {
      for (const ind of PRODUCER_INDICATORS) {
        if (channelText.includes(ind) || descText.includes(ind)) {
          isProducer = true;
          detectedSignals.push(`Music Producer Match: "${ind}"`);
          break;
        }
      }
    }

    if (isRecordLabel && config.filterRecordLabels) {
      classification = 'RECORD_LABEL';
    } else if (isOfficialArtist && config.filterOfficialArtists) {
      classification = 'OFFICIAL_ARTIST';
    } else if (isProducer && config.filterMusicProducers) {
      classification = 'MUSIC_PRODUCER';
    } else if (titleText.includes('official music video') || titleText.includes('official audio') || titleText.includes('lyric video') || titleText.includes('full album')) {
      classification = 'MUSIC_VIDEO';
    } else if (score >= 8) {
      classification = 'MUSIC_CHANNEL';
    } else {
      classification = 'LIKELY_MUSIC';
    }
  }

  const effectiveThreshold = config.thresholdScore ?? config.musicScoreThreshold ?? 5;
  const isMusic = score >= effectiveThreshold && classification !== 'NOT_MUSIC' && classification !== 'REVIEW';

  let filterReason = 'Passed music filter (Non-music content)';
  if (isMusic) {
    filterReason = `Classified as ${classification} (Music Score: ${score}/${effectiveThreshold}). Primary intent identified as music/song content.`;
  }

  return {
    isMusic,
    isMusicExcluded: isMusic,
    musicScore: score,
    classification,
    detectedSignals,
    matchedSignals: detectedSignals,
    filterReason,
  };
}
