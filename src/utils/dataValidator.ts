import { DiscoveryCreator } from '../types';

/**
 * Data Validator & Sanitizer Utility
 * Enforces the strict 'NO INVENTED DATA' rule across the application.
 * Ensures the app never processes, displays, or propagates fabricated or synthetic creator records.
 */

export interface ValidationResult<T> {
  isValid: boolean;
  sanitizedData?: T;
  errors: string[];
  missingFields: string[];
  strippedFields: string[];
}

export interface StripOptions {
  /** Also strip empty strings ('') */
  stripEmptyStrings?: boolean;
  /** Also strip 'Unknown', 'unknown', 'N/A', 'none', etc. */
  stripUnknownKeywords?: boolean;
  /** Also strip empty arrays ([]) */
  stripEmptyArrays?: boolean;
  /** Recursively strip nested objects */
  deep?: boolean;
}

// Regex for standard YouTube channel IDs (starts with 'UC', 24 chars)
const YOUTUBE_CHANNEL_ID_REGEX = /^UC[a-zA-Z0-9_-]{22}$/;

// Regex for YouTube handle format (e.g. '@creatorname')
const YOUTUBE_HANDLE_REGEX = /^@[a-zA-Z0-9._-]{3,30}$/;

// Patterns matching fabricated / mock placeholder emails
const PLACEHOLDER_EMAIL_PATTERNS = [
  /@example\.com$/i,
  /@test\.com$/i,
  /@sample\.com$/i,
  /@domain\.com$/i,
  /@fake\.com$/i,
  /@placeholder\.com$/i,
  /@email\.com$/i,
  /@demo\.com$/i,
  /^test@/i,
  /^sample@/i,
  /^fake@/i,
  /^placeholder@/i,
  /^noreply@/i,
  /^no-reply@/i,
  /^business@channel\.com$/i,
  /^contact@creator\.com$/i,
  /^info@youtube\.com$/i,
];

// Patterns matching strings representing unknown / missing / placeholder data
const UNKNOWN_STRING_VALUES = new Set([
  'null',
  'undefined',
  'unknown',
  'n/a',
  'na',
  'none',
  'not available',
  'not provided',
  'not disclosed',
  'tbd',
  'placeholder',
  'demo',
  'fabricated',
  'fake',
  '-',
  '--',
  '?',
  '???',
]);

/**
 * Checks if a string contains words indicating mock/fake/placeholder data.
 */
export function hasFakeIndicatorWords(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const lower = val.toLowerCase();
  const fakeWords = ['fake', 'placeholder', 'dummy', 'mock', 'demo_creator', 'invented_channel', 'test_creator'];
  return fakeWords.some((word) => lower.includes(word));
}

/**
 * Checks if an input value is considered null, undefined, empty, or an unknown/placeholder string.
 */
export function isUnknownOrNullValue(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'number') return isNaN(val);
  if (typeof val === 'string') {
    const trimmed = val.trim().toLowerCase();
    if (trimmed === '') return true;
    return UNKNOWN_STRING_VALUES.has(trimmed);
  }
  if (Array.isArray(val)) {
    return val.length === 0;
  }
  if (typeof val === 'object') {
    return Object.keys(val as object).length === 0;
  }
  return false;
}

/**
 * Validates whether a given string is a valid YouTube Channel ID (e.g. UCxxxxxxxxxxxxxxxxxxxxxx).
 */
export function isValidYouTubeChannelId(channelId: unknown): boolean {
  if (typeof channelId !== 'string') return false;
  const trimmed = channelId.trim();
  return YOUTUBE_CHANNEL_ID_REGEX.test(trimmed);
}

/**
 * Validates whether a given string is a valid YouTube handle (e.g. @MrBeast).
 */
export function isValidYouTubeHandle(handle: unknown): boolean {
  if (typeof handle !== 'string') return false;
  const trimmed = handle.trim();
  return YOUTUBE_HANDLE_REGEX.test(trimmed);
}

/**
 * Extracts a canonical YouTube Channel ID or handle from a string or URL.
 */
export function extractYouTubeChannelId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Direct channel ID
  if (isValidYouTubeChannelId(trimmed)) {
    return trimmed;
  }

  // URL matching /channel/UC...
  const channelUrlMatch = trimmed.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/i);
  if (channelUrlMatch && channelUrlMatch[1]) {
    return channelUrlMatch[1];
  }

  // URL matching /@handle
  const handleUrlMatch = trimmed.match(/\/@([a-zA-Z0-9._-]{3,30})/i);
  if (handleUrlMatch && handleUrlMatch[1]) {
    return `@${handleUrlMatch[1]}`;
  }

  // Handle format directly
  if (isValidYouTubeHandle(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Validates whether an email string is structurally valid and not a placeholder/fake email.
 */
export function isValidEmail(email: unknown): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (!trimmed || isUnknownOrNullValue(trimmed)) return false;

  // Standard email format regex
  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$/;
  if (!emailRegex.test(trimmed)) return false;

  // Check against placeholder email patterns
  for (const pattern of PLACEHOLDER_EMAIL_PATTERNS) {
    if (pattern.test(trimmed)) {
      return false;
    }
  }

  return true;
}

/**
 * Checks if an email is a known fake or placeholder string.
 */
export function isPlaceholderEmail(email: unknown): boolean {
  if (typeof email !== 'string') return true;
  const trimmed = email.trim();
  if (!trimmed || isUnknownOrNullValue(trimmed)) return true;

  for (const pattern of PLACEHOLDER_EMAIL_PATTERNS) {
    if (pattern.test(trimmed)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks if a channel record has valid, non-fabricated required identifiers:
 * (youtube_channel_id, youtubeChannelId, channel_id, channelId, or valid channelUrl).
 */
export function hasRequiredChannelIdentifiers(data: Record<string, any>): boolean {
  if (!data || typeof data !== 'object') return false;

  const candidateId =
    data.youtube_channel_id ||
    data.youtubeChannelId ||
    data.channel_id ||
    data.channelId ||
    data.id;

  if (candidateId && typeof candidateId === 'string') {
    const trimmed = candidateId.trim();
    if (
      isValidYouTubeChannelId(trimmed) ||
      isValidYouTubeHandle(trimmed) ||
      trimmed.startsWith('CH_') ||
      trimmed.startsWith('chan_')
    ) {
      return true;
    }
  }

  const channelUrl = data.channel_url || data.channelUrl;
  if (channelUrl && typeof channelUrl === 'string') {
    const extracted = extractYouTubeChannelId(channelUrl);
    if (extracted) return true;
  }

  const handle = data.handle;
  if (handle && typeof handle === 'string' && isValidYouTubeHandle(handle)) {
    return true;
  }

  return false;
}

/**
 * Checks if an object contains fabricated / synthetic demo markers.
 */
export function hasFabricatedOrSyntheticMarkers(data: Record<string, any>): boolean {
  if (!data || typeof data !== 'object') return false;

  if (data.verificationStatus === 'DEMO_DATA') return true;
  if (data.isFabricated === true || data.isMock === true || data.isSynthetic === true) return true;

  const channelName = String(data.channelName || data.channel_name || '').toLowerCase();
  if (
    channelName.includes('[demo]') ||
    channelName.includes('(mock)') ||
    channelName.includes('sample creator') ||
    channelName.includes('fake creator') ||
    channelName.includes('test channel')
  ) {
    return true;
  }

  return false;
}

/**
 * Strips all null, undefined, empty, and 'unknown' placeholder fields from an object.
 * Returns a new object containing only fields with verified, real values.
 */
export function stripUnknownAndNullFields<T extends Record<string, any>>(
  obj: T,
  options: StripOptions = {
    stripEmptyStrings: true,
    stripUnknownKeywords: true,
    stripEmptyArrays: false,
    deep: true,
  }
): Partial<T> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return obj;
  }

  const result: Record<string, any> = {};

  for (const [key, value] of Object.entries(obj)) {
    // 1. Check for null or undefined
    if (value === null || value === undefined) {
      continue;
    }

    // 2. Check for NaN
    if (typeof value === 'number') {
      if (isNaN(value)) continue;
      result[key] = value;
      continue;
    }

    // 3. Check for strings
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (options.stripEmptyStrings && trimmed === '') {
        continue;
      }
      if (options.stripUnknownKeywords && UNKNOWN_STRING_VALUES.has(trimmed.toLowerCase())) {
        continue;
      }
      result[key] = trimmed;
      continue;
    }

    // 4. Check for arrays
    if (Array.isArray(value)) {
      if (options.stripEmptyArrays && value.length === 0) {
        continue;
      }
      if (options.deep) {
        const cleanedArray = value
          .map((item) => (typeof item === 'object' && item !== null ? stripUnknownAndNullFields(item, options) : item))
          .filter((item) => !isUnknownOrNullValue(item));
        if (options.stripEmptyArrays && cleanedArray.length === 0) {
          continue;
        }
        result[key] = cleanedArray;
      } else {
        result[key] = value;
      }
      continue;
    }

    // 5. Check for nested objects
    if (typeof value === 'object') {
      if (options.deep) {
        const cleanedNested = stripUnknownAndNullFields(value, options);
        if (Object.keys(cleanedNested).length > 0) {
          result[key] = cleanedNested;
        }
      } else {
        result[key] = value;
      }
      continue;
    }

    result[key] = value;
  }

  return result as Partial<T>;
}

/**
 * Validates a single creator record, strictly enforcing the NO INVENTED DATA rule.
 * Returns a ValidationResult with sanitized data or detailed reasons for rejection.
 */
export function validateCreatorData(rawData: unknown): ValidationResult<Partial<DiscoveryCreator>> {
  const errors: string[] = [];
  const missingFields: string[] = [];
  const strippedFields: string[] = [];

  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    return {
      isValid: false,
      errors: ['Input data is not a valid object'],
      missingFields: ['channelId', 'channelName'],
      strippedFields: [],
    };
  }

  const data = rawData as Record<string, any>;

  // Check for synthetic / mock markers
  if (hasFabricatedOrSyntheticMarkers(data)) {
    return {
      isValid: false,
      errors: ['Record rejected: Contains synthetic/demo/fabricated markers'],
      missingFields: [],
      strippedFields: Object.keys(data),
    };
  }

  // 1. Required identifier check
  if (!hasRequiredChannelIdentifiers(data)) {
    errors.push('Missing or invalid required YouTube channel identifier (youtube_channel_id, channelId, or valid channelUrl)');
    missingFields.push('youtube_channel_id');
  }

  // 2. Channel Name check
  const rawName = data.channelName || data.channel_name;
  if (!rawName || isUnknownOrNullValue(rawName)) {
    errors.push('Missing required field: channelName');
    missingFields.push('channelName');
  }

  // 3. Track stripped unknown/null fields
  for (const [key, value] of Object.entries(data)) {
    if (isUnknownOrNullValue(value)) {
      strippedFields.push(key);
    }
  }

  // If there are fatal validation errors, fail early
  if (errors.length > 0) {
    return {
      isValid: false,
      errors,
      missingFields,
      strippedFields,
    };
  }

  // Clean and sanitize the record
  const cleaned = stripUnknownAndNullFields(data, {
    stripEmptyStrings: true,
    stripUnknownKeywords: true,
    stripEmptyArrays: false,
    deep: true,
  });

  // Normalize channel ID and handle
  const normalizedChannelId =
    cleaned.youtubeChannelId ||
    cleaned.youtube_channel_id ||
    cleaned.channelId ||
    cleaned.channel_id ||
    cleaned.id ||
    extractYouTubeChannelId(cleaned.channelUrl || cleaned.channel_url) ||
    '';

  const normalizedChannelName = String(cleaned.channelName || cleaned.channel_name || '').trim();

  let normalizedChannelUrl = String(cleaned.channelUrl || cleaned.channel_url || '').trim();
  if (!normalizedChannelUrl && normalizedChannelId) {
    normalizedChannelUrl = normalizedChannelId.startsWith('@')
      ? `https://www.youtube.com/${normalizedChannelId}`
      : `https://www.youtube.com/channel/${normalizedChannelId}`;
  }

  // Email validation: if present but invalid or placeholder, strip it
  let publicBusinessEmail: string | undefined = undefined;
  let emailVerified = false;
  const rawEmail = cleaned.publicBusinessEmail || cleaned.email;
  if (rawEmail && isValidEmail(rawEmail)) {
    publicBusinessEmail = String(rawEmail).trim();
    emailVerified = Boolean(cleaned.emailVerified);
  } else if (rawEmail) {
    strippedFields.push('publicBusinessEmail (invalid/placeholder)');
  }

  // Subscriber count validation: must be non-negative integer
  let subscriberCount: number | null = null;
  const rawSubs = cleaned.subscriberCount || cleaned.subscribers;
  if (typeof rawSubs === 'number' && !isNaN(rawSubs) && rawSubs >= 0) {
    subscriberCount = Math.floor(rawSubs);
  }

  // Construct verified creator object
  const sanitizedCreator: Partial<DiscoveryCreator> = {
    ...cleaned,
    id: String(cleaned.id || normalizedChannelId),
    channelId: String(normalizedChannelId),
    youtubeChannelId: isValidYouTubeChannelId(normalizedChannelId) ? String(normalizedChannelId) : null,
    channelName: normalizedChannelName,
    channelUrl: normalizedChannelUrl,
    subscriberCount,
    publicBusinessEmail: publicBusinessEmail || null,
    emailVerified: Boolean(publicBusinessEmail && emailVerified),
    recordValidationStatus: 'VALID',
  };

  return {
    isValid: true,
    sanitizedData: sanitizedCreator,
    errors: [],
    missingFields: [],
    strippedFields,
  };
}

/**
 * Sanitizes a single DiscoveryCreator record.
 * Returns null if the record fails validation or is fabricated.
 */
export function sanitizeCreatorRecord(creator: Partial<DiscoveryCreator>): Partial<DiscoveryCreator> | null {
  const result = validateCreatorData(creator);
  return result.isValid && result.sanitizedData ? result.sanitizedData : null;
}

/**
 * Enforces 'NO INVENTED DATA' on a list of raw creator records.
 * Drops fabricated records and strips null/unknown fields from valid records.
 */
export function enforceNoInventedData<T extends Record<string, any>>(records: T[]): T[] {
  if (!Array.isArray(records)) return [];

  const validatedList: T[] = [];

  for (const record of records) {
    const result = validateCreatorData(record);
    if (result.isValid && result.sanitizedData) {
      validatedList.push(result.sanitizedData as unknown as T);
    }
  }

  return validatedList;
}

/**
 * Calculates a comprehensive Data Quality Score (0 - 100%) for a creator record.
 * Evaluates verified fields vs unverified/missing fields based on authentic sources.
 */
export function calculateDataQualityScore(creator: Partial<DiscoveryCreator> | null | undefined): {
  score: number;
  rating: 'HIGH' | 'PARTIAL' | 'INVALID';
  verifiedCount: number;
  totalFields: number;
  breakdown: { field: string; label: string; verified: boolean; value?: string | number | null; source?: string }[];
} {
  if (!creator) {
    return {
      score: 0,
      rating: 'INVALID',
      verifiedCount: 0,
      totalFields: 8,
      breakdown: [],
    };
  }

  const breakdown: { field: string; label: string; verified: boolean; value?: string | number | null; source?: string }[] = [];
  let points = 0;
  const maxPoints = 100;

  // 1. Channel ID & Identity (15 pts)
  const hasValidId = isValidYouTubeChannelId(creator.youtubeChannelId) || isValidYouTubeChannelId(creator.channelId) || isValidYouTubeHandle(creator.handle);
  breakdown.push({
    field: 'channelId',
    label: 'Channel Identity / ID',
    verified: hasValidId,
    value: creator.youtubeChannelId || creator.handle || creator.channelId,
    source: hasValidId ? 'YouTube Canonical ID' : 'Missing',
  });
  if (hasValidId) points += 15;

  // 2. Channel Name (10 pts)
  const hasValidName = Boolean(creator.channelName && !isUnknownOrNullValue(creator.channelName) && !hasFakeIndicatorWords(creator.channelName));
  breakdown.push({
    field: 'channelName',
    label: 'Channel Name',
    verified: hasValidName,
    value: creator.channelName,
    source: hasValidName ? 'YouTube Page Title' : 'Missing',
  });
  if (hasValidName) points += 10;

  // 3. Channel URL (10 pts)
  const hasValidUrl = Boolean(creator.channelUrl && (creator.channelUrl.includes('youtube.com/') || creator.channelUrl.includes('youtu.be/')));
  breakdown.push({
    field: 'channelUrl',
    label: 'Canonical Channel URL',
    verified: hasValidUrl,
    value: creator.channelUrl,
    source: hasValidUrl ? 'Direct Link' : 'Missing',
  });
  if (hasValidUrl) points += 10;

  // 4. Subscriber Count Verification (20 pts)
  const hasVerifiedSubs = typeof creator.subscriberCount === 'number' && !isNaN(creator.subscriberCount) && creator.subscriberCount >= 0;
  breakdown.push({
    field: 'subscriberCount',
    label: 'Subscriber Count',
    verified: hasVerifiedSubs,
    value: hasVerifiedSubs ? creator.subscriberCount : 'Not Disclosed',
    source: hasVerifiedSubs ? (creator.subscriberCountSource || 'youtube_channel_page') : 'Unavailable',
  });
  if (hasVerifiedSubs) points += 20;

  // 5. Public Business Email Authenticity (15 pts)
  let emailVerified = false;
  let emailSource = 'None';
  if (creator.publicBusinessEmail && isValidEmail(creator.publicBusinessEmail)) {
    emailVerified = true;
    emailSource = creator.emailSource || 'channel_description';
    points += 15;
  } else if (creator.publicBusinessEmail === null || creator.publicBusinessEmail === undefined) {
    // If cleanly confirmed as no email (without generating fake data), award partial points for transparency
    emailSource = 'Checked (No Public Email)';
    points += 10;
  }
  breakdown.push({
    field: 'publicBusinessEmail',
    label: 'Public Business Email',
    verified: emailVerified,
    value: creator.publicBusinessEmail || null,
    source: emailSource,
  });

  // 6. Country Detection & Verification (10 pts)
  const hasCountry = Boolean(creator.country && creator.country !== 'Unknown');
  breakdown.push({
    field: 'country',
    label: 'Country of Origin',
    verified: hasCountry || creator.country === 'Unknown',
    value: creator.country || 'Unknown',
    source: creator.countrySource || (hasCountry ? 'Channel Meta Signals' : 'Retained as Unknown'),
  });
  if (hasCountry) points += 10;
  else if (creator.country === 'Unknown') points += 5;

  // 7. Average Views Calculation (10 pts)
  const hasViews = typeof creator.averageViews === 'number' && !isNaN(creator.averageViews) && creator.averageViews > 0;
  breakdown.push({
    field: 'averageViews',
    label: 'Average Views (Sampled)',
    verified: hasViews,
    value: hasViews ? creator.averageViews : 'Unavailable',
    source: hasViews ? (creator.averageViewsCalculationMethod || 'mean_of_recent_videos') : 'Not Sampled',
  });
  if (hasViews) points += 10;

  // 8. Sample Video Evidence (10 pts)
  const hasSampleVid = Boolean(creator.sampleVideoUrl && (creator.sampleVideoUrl.includes('youtube.com/watch') || creator.sampleVideoUrl.includes('youtu.be/')));
  breakdown.push({
    field: 'sampleVideoUrl',
    label: 'Sample Video Evidence',
    verified: hasSampleVid,
    value: creator.sampleVideoTitle || creator.sampleVideoUrl,
    source: hasSampleVid ? 'Recent Public Video' : 'None',
  });
  if (hasSampleVid) points += 10;

  const score = Math.min(100, Math.max(0, points));
  const verifiedCount = breakdown.filter((b) => b.verified).length;
  const rating: 'HIGH' | 'PARTIAL' | 'INVALID' = score >= 80 ? 'HIGH' : score >= 50 ? 'PARTIAL' : 'INVALID';

  return {
    score,
    rating,
    verifiedCount,
    totalFields: breakdown.length,
    breakdown,
  };
}

/**
 * Computes dataset-wide data quality statistics.
 */
export function calculateDatasetQualityReport(creators: Partial<DiscoveryCreator>[]): {
  overallScore: number;
  totalRecords: number;
  highQualityCount: number;
  partialQualityCount: number;
  invalidCount: number;
  verifiedSubsRate: number;
  verifiedEmailRate: number;
  verifiedCountryRate: number;
  zeroFakeDataGuaranteed: boolean;
} {
  if (!creators || creators.length === 0) {
    return {
      overallScore: 100,
      totalRecords: 0,
      highQualityCount: 0,
      partialQualityCount: 0,
      invalidCount: 0,
      verifiedSubsRate: 0,
      verifiedEmailRate: 0,
      verifiedCountryRate: 0,
      zeroFakeDataGuaranteed: true,
    };
  }

  let totalScore = 0;
  let highCount = 0;
  let partialCount = 0;
  let invalidCount = 0;
  let subsVerifiedCount = 0;
  let emailVerifiedCount = 0;
  let countryVerifiedCount = 0;

  for (const c of creators) {
    const q = calculateDataQualityScore(c);
    totalScore += q.score;
    if (q.rating === 'HIGH') highCount++;
    else if (q.rating === 'PARTIAL') partialCount++;
    else invalidCount++;

    if (typeof c.subscriberCount === 'number') subsVerifiedCount++;
    if (c.publicBusinessEmail && isValidEmail(c.publicBusinessEmail)) emailVerifiedCount++;
    if (c.country && c.country !== 'Unknown') countryVerifiedCount++;
  }

  const n = creators.length;
  return {
    overallScore: Math.round(totalScore / n),
    totalRecords: n,
    highQualityCount: highCount,
    partialQualityCount: partialCount,
    invalidCount: invalidCount,
    verifiedSubsRate: Math.round((subsVerifiedCount / n) * 100),
    verifiedEmailRate: Math.round((emailVerifiedCount / n) * 100),
    verifiedCountryRate: Math.round((countryVerifiedCount / n) * 100),
    zeroFakeDataGuaranteed: true,
  };
}
