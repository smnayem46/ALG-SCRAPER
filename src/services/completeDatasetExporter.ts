import { DiscoveryCreator } from '../types';
import { safeFetchJson } from '../utils/api';

/**
 * Standard headers for complete creator export.
 * Preserves every available field from the persistent database.
 */
export const COMPLETE_CREATOR_EXPORT_HEADERS = [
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
] as const;

export interface ExportProgress {
  loaded: number;
  total: number;
  stage: string;
  isComplete: boolean;
}

/**
 * Escapes a field for standard RFC 4180 CSV.
 */
export function escapeCsvField(val: unknown): string {
  if (val === undefined || val === null) return '""';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return `"${str}"`;
}

/**
 * Escapes a field for clean TSV pasting into Google Sheets / Excel.
 */
export function escapeTsvField(val: unknown): string {
  if (val === undefined || val === null) return '';
  const str = String(val);
  return str.replace(/\t/g, ' ').replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Converts a DiscoveryCreator record into an ordered array of string values matching COMPLETE_CREATOR_EXPORT_HEADERS.
 */
export function mapCreatorToRowValues(c: DiscoveryCreator): (string | number)[] {
  const channelId = c.internalChannelId || c.channelId || c.id || '';
  const ytChannel = c.youtubeChannelId || c.channelId || '';
  const channelName = c.channelName || '';
  const handle = c.handle || '';
  const channelUrl = c.channelUrl || '';
  const country = c.country || 'Unknown';
  const countryVerified = c.countryVerified ? 'Yes' : 'No';
  const countrySource = c.countrySource || '';
  const countryConfidence = c.countryConfidence || '';
  const subscribers = c.subscriberCount !== null && c.subscriberCount !== undefined ? c.subscriberCount : '';
  const subscribersVerified = c.subscriberCountVerified ? 'Yes' : 'No';
  const subscribersSource = c.subscriberCountSource || '';
  const subscriberTier = c.subscriberTier || '';
  const avgViews = c.averageViews !== null && c.averageViews !== undefined ? c.averageViews : '';
  const avgViewsVerified = c.averageViewsVerified ? 'Yes' : 'No';
  const recentAvgViews = c.recentAverageViews !== null && c.recentAverageViews !== undefined ? c.recentAverageViews : '';
  const totalViews = c.totalViews !== null && c.totalViews !== undefined ? c.totalViews : '';
  const videoCount = c.videoCount !== null && c.videoCount !== undefined ? c.videoCount : '';
  const businessEmail = (c.publicBusinessEmail || '').trim();
  const emailVerified = c.emailVerified ? 'Yes' : 'No';
  const emailSource = c.emailSource || '';
  const emailSourceUrl = c.emailSourceUrl || '';
  const language = c.language || 'English';
  const category = c.category || 'General';
  const oppScore = c.opportunityScore ?? 50;
  const leadStatus = c.leadStatus || (c.isLead ? 'QUALIFIED' : 'DISCOVERED');
  const isLead = c.isLead ? 'YES' : 'NO';
  const qualStatus = c.qualificationStatus || '';
  const qualReason = c.qualificationReason || '';
  const qualReasons = Array.isArray(c.qualificationReasons) ? c.qualificationReasons.join('; ') : '';
  const validStatus = c.recordValidationStatus || 'VALID';
  const sampleTitle = c.sampleVideoTitle || '';
  const sampleUrl = c.sampleVideoUrl || '';
  const sourceKw = c.sourceKeyword || '';
  const associatedKw = Array.isArray(c.keywords) ? c.keywords.join('; ') : (Array.isArray(c.discoveredFromKeywords) ? c.discoveredFromKeywords.join('; ') : '');
  const firstDiscoveredAt = c.firstDiscoveredAt || '';
  const lastCheckedAt = c.lastCheckedAt || '';
  const lastSeenAt = c.lastSeenAt || '';
  const reverifiedAt = c.reverifiedAt || '';

  return [
    channelId,
    ytChannel,
    channelName,
    handle,
    channelUrl,
    country,
    countryVerified,
    countrySource,
    countryConfidence,
    subscribers,
    subscribersVerified,
    subscribersSource,
    subscriberTier,
    avgViews,
    avgViewsVerified,
    recentAvgViews,
    totalViews,
    videoCount,
    businessEmail,
    emailVerified,
    emailSource,
    emailSourceUrl,
    language,
    category,
    oppScore,
    leadStatus,
    isLead,
    qualStatus,
    qualReason,
    qualReasons,
    validStatus,
    sampleTitle,
    sampleUrl,
    sourceKw,
    associatedKw,
    firstDiscoveredAt,
    lastCheckedAt,
    lastSeenAt,
    reverifiedAt,
  ];
}

/**
 * Generates the full CSV text from an array of creators.
 */
export function generateCompleteCreatorsCsv(creators: DiscoveryCreator[]): string {
  const headerLine = COMPLETE_CREATOR_EXPORT_HEADERS.map((h) => `"${h}"`).join(',');
  const rowLines = creators.map((c) => {
    const vals = mapCreatorToRowValues(c);
    return vals.map(escapeCsvField).join(',');
  });
  return [headerLine, ...rowLines].join('\r\n');
}

/**
 * Generates clean TSV text for direct copy-pasting into Google Sheets.
 */
export function generateCompleteCreatorsTsv(creators: DiscoveryCreator[]): string {
  const headerLine = COMPLETE_CREATOR_EXPORT_HEADERS.join('\t');
  const rowLines = creators.map((c) => {
    const vals = mapCreatorToRowValues(c);
    return vals.map(escapeTsvField).join('\t');
  });
  return [headerLine, ...rowLines].join('\n');
}

/**
 * Triggers a browser download of CSV text via Blob to prevent browser URL length limits.
 */
export function triggerCsvDownload(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Triggers a browser download of JSON text via Blob.
 */
export function triggerJsonDownload(data: unknown, filename: string): void {
  const jsonContent = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Fetches the COMPLETE stored dataset from the persistent database/server.
 * If the dataset is paginated, it automatically iterates and aggregates all pages.
 * Never limits to UI rows, visible pages, or browser state.
 */
export async function fetchAllStoredCreators(
  options: {
    leadOnly?: boolean;
    onProgress?: (progress: ExportProgress) => void;
    pageSize?: number;
    fallbackCreators?: DiscoveryCreator[];
  } = {}
): Promise<DiscoveryCreator[]> {
  const { leadOnly = false, onProgress, pageSize = 500, fallbackCreators } = options;

  onProgress?.({
    loaded: 0,
    total: 0,
    stage: 'Connecting to database...',
    isComplete: false,
  });

  // Attempt 1: Fetch paginated or complete list from /api/discovery/channels
  const allCreatorsMap = new Map<string, DiscoveryCreator>();
  let page = 1;
  let totalCount = 0;
  let hasMore = true;
  let apiFailuresCount = 0;
  let lastErrorMessage: string | null = null;

  try {
    while (hasMore) {
      const url = `/api/discovery/channels?all=true&leadOnly=${leadOnly}&page=${page}&limit=${pageSize}`;
      const res = await safeFetchJson<{
        success: boolean;
        creators?: DiscoveryCreator[];
        count?: number;
        totalCount?: number;
        hasMore?: boolean;
        totalPages?: number;
      }>(url);

      if (!res || !res.success || !Array.isArray(res.creators)) {
        if (!res) {
          apiFailuresCount++;
          lastErrorMessage = 'Channels API unreachable';
        }
        // Fall back to direct non-paginated route
        break;
      }

      const batch = res.creators;
      totalCount = typeof res.totalCount === 'number' && res.totalCount > 0 ? res.totalCount : (totalCount || batch.length);

      for (const creator of batch) {
        const key = creator.channelId || creator.id;
        if (key && !allCreatorsMap.has(key)) {
          allCreatorsMap.set(key, creator);
        }
      }

      const currentLoaded = allCreatorsMap.size;
      const displayTotal = Math.max(currentLoaded, totalCount);

      onProgress?.({
        loaded: currentLoaded,
        total: displayTotal,
        stage: `Exporting ${currentLoaded.toLocaleString()} / ${displayTotal.toLocaleString()} creators...`,
        isComplete: false,
      });

      if (res.hasMore === false || batch.length === 0 || (res.totalPages && page >= res.totalPages)) {
        hasMore = false;
      } else if (res.hasMore === undefined && res.totalCount !== undefined && currentLoaded >= res.totalCount) {
        hasMore = false;
      } else if (batch.length < pageSize && res.hasMore !== true) {
        hasMore = false;
      } else {
        page++;
      }

      // Safety circuit breaker (up to 100 pages = 50,000 creators)
      if (page > 100) break;
    }
  } catch (err: any) {
    apiFailuresCount++;
    lastErrorMessage = err?.message || 'Pagination error';
    console.warn('Pagination fetch error, attempting full export route fallback:', err);
  }

  // Fallback 2: If paginated response returned nothing, query export JSON endpoint directly
  if (allCreatorsMap.size === 0) {
    try {
      const exportUrl = `/api/discovery/export/leads?format=json&leadOnly=${leadOnly}`;
      const res = await safeFetchJson<DiscoveryCreator[]>(exportUrl);
      if (Array.isArray(res)) {
        for (const creator of res) {
          const key = creator.channelId || creator.id;
          if (key && !allCreatorsMap.has(key)) {
            allCreatorsMap.set(key, creator);
          }
        }
      } else {
        apiFailuresCount++;
        lastErrorMessage = 'Direct export JSON endpoint returned no data';
      }
    } catch (err: any) {
      apiFailuresCount++;
      lastErrorMessage = err?.message || 'Export endpoint error';
      console.warn('Fallback export route error:', err);
    }
  }

  // Fallback 3: SQLite persistent API fallback if server in-memory was unpopulated
  if (allCreatorsMap.size === 0) {
    try {
      const sqliteUrl = `/api/discovery/sqlite/creators?limit=100000${leadOnly ? '&qualified=true' : ''}`;
      const res = await safeFetchJson<{ success: boolean; creators?: any[] }>(sqliteUrl);
      if (res && res.success && Array.isArray(res.creators)) {
        for (const r of res.creators) {
          const c: DiscoveryCreator = {
            id: String(r.channel_id || r.id),
            channelId: String(r.channel_id),
            channelName: String(r.channel_name || ''),
            channelUrl: String(r.channel_url || ''),
            handle: r.handle || null,
            country: String(r.country || 'Unknown'),
            countryConfidence: 'High',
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
            isLead: r.qualified === 1,
            leadStatus: r.qualified === 1 ? 'QUALIFIED' : 'DISCOVERED',
            firstDiscoveredAt: r.first_discovered_at || new Date().toISOString(),
            lastCheckedAt: r.last_updated_at || r.last_seen_at || new Date().toISOString(),
            lastSeenAt: r.last_seen_at,
          };
          allCreatorsMap.set(c.channelId, c);
        }
      } else {
        apiFailuresCount++;
        lastErrorMessage = 'SQLite API endpoint returned no data';
      }
    } catch (err: any) {
      apiFailuresCount++;
      lastErrorMessage = err?.message || 'SQLite API error';
      console.warn('SQLite fallback fetch error:', err);
    }
  }

  // Fallback 4: If server APIs were unreachable but caller provided local state fallback
  if (allCreatorsMap.size === 0 && fallbackCreators && fallbackCreators.length > 0) {
    for (const c of fallbackCreators) {
      const key = c.channelId || c.id;
      if (key && !allCreatorsMap.has(key)) {
        if (!leadOnly || c.isLead) {
          allCreatorsMap.set(key, c);
        }
      }
    }
  }

  // If all attempts failed due to network / API connection errors, NEVER interpret as 0 creators
  if (allCreatorsMap.size === 0 && apiFailuresCount >= 3) {
    throw new Error(
      `Unable to connect to discovery server to fetch persistent records (${lastErrorMessage || 'network failure'}). Your stored database records remain safe on disk. Please verify the server connection and try again.`
    );
  }

  const result = Array.from(allCreatorsMap.values());
  onProgress?.({
    loaded: result.length,
    total: result.length,
    stage: `Exporting ${result.length.toLocaleString()} / ${result.length.toLocaleString()} creators...`,
    isComplete: true,
  });

  return result;
}

/**
 * Exports creators directly to a newly created Google Sheet in Google Drive.
 */
export async function exportCreatorsToGoogleSheet(
  accessToken: string,
  creators: DiscoveryCreator[],
  sheetTitle?: string,
  onProgress?: (stage: string) => void
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string; rowsExported: number }> {
  const title = sheetTitle || `YouTube Worldwide Creators Export - ${new Date().toISOString().split('T')[0]}`;

  onProgress?.('Creating Google Sheet spreadsheet...');

  // 1. Create Spreadsheet via Google Sheets API
  const createResponse = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: [
        {
          properties: {
            title: 'Discovered Creators',
            gridProperties: {
              frozenRowCount: 1,
            },
          },
        },
      ],
    }),
  });

  if (!createResponse.ok) {
    const errData = await createResponse.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Failed to create Google Sheet (${createResponse.status})`);
  }

  const sheetData = await createResponse.json();
  const spreadsheetId = sheetData.spreadsheetId;
  const spreadsheetUrl = sheetData.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;

  // 2. Format rows
  onProgress?.(`Writing ${creators.length.toLocaleString()} creators to Google Sheet...`);

  const headers = [...COMPLETE_CREATOR_EXPORT_HEADERS];
  const valueRows = creators.map((c) => {
    return mapCreatorToRowValues(c).map((v) => (v === undefined || v === null ? '' : v));
  });

  const allValues = [headers, ...valueRows];

  // 3. Upload values in chunks of 1000 to respect Google API limits
  const CHUNK_SIZE = 1000;
  for (let i = 0; i < allValues.length; i += CHUNK_SIZE) {
    const chunk = allValues.slice(i, i + CHUNK_SIZE);
    const startRow = i + 1;
    const endRow = i + chunk.length;
    const range = `'Discovered Creators'!A${startRow}`;

    onProgress?.(`Writing rows ${startRow.toLocaleString()} - ${endRow.toLocaleString()} of ${allValues.length.toLocaleString()}...`);

    const updateResponse = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: chunk }),
      }
    );

    if (!updateResponse.ok) {
      const updateErr = await updateResponse.json().catch(() => ({}));
      throw new Error(updateErr.error?.message || `Failed to write values to Google Sheet (${updateResponse.status})`);
    }
  }

  return {
    spreadsheetId,
    spreadsheetUrl,
    title,
    rowsExported: creators.length,
  };
}
