import { CsvDatasetUrlRecord, CsvUrlStatus } from '../types';
import { parseSubscriberCount } from './youtubeParser';

export interface ImportedCsvRow {
  id: string;
  rowNumber: number;
  url: string;
  normalizedUrl?: string;
  canonicalId?: string;
  title?: string;
  channelName?: string;
  contactEmail?: string;
  niche?: string;
  subscribers?: string;
  rawFields: string[];
}

export interface ParsedCsvResult {
  headers: string[];
  rows: string[][];
  detectedUrlColumnIndex: number;
  importedItems: ImportedCsvRow[];
}

// ---------------------------------------------------------------------------
// 1. YouTube URL Normalization & Duplicate Protection Engine (Requirement 6)
// ---------------------------------------------------------------------------
export interface NormalizedYouTubeUrl {
  isValid: boolean;
  rawUrl: string;
  normalizedUrl: string;
  canonicalId: string;
  type: 'handle' | 'channel_id' | 'video' | 'custom_url' | 'other';
  videoId?: string;
  channelHandle?: string;
  channelId?: string;
  invalidReason?: string;
}

/**
 * Extracts a candidate URL or channel handle from a cell value.
 * Handles Excel/Google Sheets =HYPERLINK("...", "..."), Markdown [text](url),
 * embedded links in text, bare @handles, angle brackets <...>, and removes zero-width spaces.
 */
export function extractUrlFromCell(rawCell: unknown): string {
  if (rawCell === null || rawCell === undefined) return '';
  let str = String(rawCell).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!str) return '';

  // Extract from Google Sheets empty string formula ="" or =''
  if (/^=(?:""|'')$/.test(str)) {
    return '';
  }

  // If formula result is string literal like ="https://..."
  const formulaStrMatch = str.match(/^=\s*["']([^"']*)["']$/);
  if (formulaStrMatch) {
    const inner = formulaStrMatch[1].trim();
    if (!inner) return '';
    str = inner;
  }

  // Extract from Google Sheets / Excel =HYPERLINK("https://...", "...")
  const hyperlinkMatch = str.match(/=HYPERLINK\(\s*["']([^"']*)["']/i);
  if (hyperlinkMatch) {
    const target = hyperlinkMatch[1].trim();
    if (!target) return '';
    return target;
  }

  // Extract from Markdown [text](https://...)
  const mdMatch = str.match(/\[.*?\]\((https?:\/\/[^\)]+)\)/i);
  if (mdMatch && mdMatch[1]) {
    return mdMatch[1].trim();
  }

  // Strip surrounding quotes or angle brackets
  str = str.replace(/^["'<]+|['">]+$/g, '').trim();

  // If cell contains embedded URL within text (e.g. "YouTube: https://www.youtube.com/@mkbhd")
  const urlInTextMatch = str.match(/(https?:\/\/[^\s"',]+)/i);
  if (urlInTextMatch && urlInTextMatch[1]) {
    return urlInTextMatch[1].trim();
  }

  // If cell is a standalone handle like @channel
  if (/^@[a-zA-Z0-9_\-.]+$/.test(str)) {
    return `https://www.youtube.com/${str}`;
  }

  // If cell starts with youtube.com or youtu.be without protocol
  if (/^(?:www\.)?(?:youtube\.com|youtu\.be)\//i.test(str)) {
    return `https://${str}`;
  }

  return str;
}

export function normalizeYouTubeUrl(rawInput: string): NormalizedYouTubeUrl {
  if (!rawInput || typeof rawInput !== 'string') {
    return {
      isValid: false,
      rawUrl: '',
      normalizedUrl: '',
      canonicalId: '',
      type: 'other',
      invalidReason: 'Missing URL: Empty URL cell in source row',
    };
  }

  const extracted = extractUrlFromCell(rawInput);
  let clean = extracted.trim();
  if (!clean) {
    return {
      isValid: false,
      rawUrl: rawInput,
      normalizedUrl: '',
      canonicalId: '',
      type: 'other',
      invalidReason: 'Missing URL: Empty URL cell in source row',
    };
  }

  // Reject malformed protocols like httppp:// or ftp://
  if (/^[a-zA-Z0-9+.-]+:\/\//i.test(clean) && !/^https?:\/\//i.test(clean)) {
    return {
      isValid: false,
      rawUrl: rawInput,
      normalizedUrl: clean,
      canonicalId: '',
      type: 'other',
      invalidReason: `Malformed URL: Unsupported or broken protocol "${clean.split('://')[0]}://"`,
    };
  }

  // Reject malformed URL syntax with triple slash without host like https:///
  if (/^https?:\/\/\//i.test(clean)) {
    return {
      isValid: false,
      rawUrl: rawInput,
      normalizedUrl: clean,
      canonicalId: '',
      type: 'other',
      invalidReason: 'Malformed URL: Invalid syntax with empty host (https:///)',
    };
  }

  // Prepend https:// if protocol missing
  if (!/^https?:\/\//i.test(clean)) {
    clean = `https://${clean}`;
  }

  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    if (!host) {
      return {
        isValid: false,
        rawUrl: rawInput,
        normalizedUrl: clean,
        canonicalId: '',
        type: 'other',
        invalidReason: 'Malformed URL: Hostname is missing',
      };
    }

    // Is it a YouTube domain?
    const isYouTube = host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be';

    if (!isYouTube) {
      return {
        isValid: false,
        rawUrl: rawInput,
        normalizedUrl: clean,
        canonicalId: clean.toLowerCase(),
        type: 'other',
        invalidReason: `Non-YouTube domain: "${host}" (expected youtube.com or youtu.be)`,
      };
    }

    const pathname = parsed.pathname;

    // Reject bare YouTube root domain without creator/video path
    if (pathname === '/' || pathname === '') {
      return {
        isValid: false,
        rawUrl: rawInput,
        normalizedUrl: clean,
        canonicalId: '',
        type: 'other',
        invalidReason: 'Incomplete YouTube URL: Root domain without channel handle or video ID',
      };
    }

    // Reject search results URL
    if (pathname.startsWith('/results')) {
      return {
        isValid: false,
        rawUrl: rawInput,
        normalizedUrl: clean,
        canonicalId: '',
        type: 'other',
        invalidReason: 'Search query URL: Not a direct channel or video link',
      };
    }

    // A. youtu.be shortlinks (e.g. youtu.be/dQw4w9WgXcQ)
    if (host === 'youtu.be') {
      const vid = pathname.replace(/^\/+/, '').split('/')[0];
      if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
        return {
          isValid: true,
          rawUrl: rawInput,
          normalizedUrl: `https://www.youtube.com/watch?v=${vid}`,
          canonicalId: `video_${vid}`,
          type: 'video',
          videoId: vid,
        };
      }
    }

    // B. Watch URLs: /watch?v=dQw4w9WgXcQ
    if (pathname.startsWith('/watch')) {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) {
        return {
          isValid: true,
          rawUrl: rawInput,
          normalizedUrl: `https://www.youtube.com/watch?v=${v}`,
          canonicalId: `video_${v}`,
          type: 'video',
          videoId: v,
        };
      }
    }

    // C. Shorts: /shorts/VIDEO_ID
    if (pathname.startsWith('/shorts/')) {
      const vid = pathname.split('/shorts/')[1]?.split(/[/?#]/)[0];
      if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
        return {
          isValid: true,
          rawUrl: rawInput,
          normalizedUrl: `https://www.youtube.com/watch?v=${vid}`,
          canonicalId: `video_${vid}`,
          type: 'video',
          videoId: vid,
        };
      }
    }

    // D. Handles: /@Example (or /@Example/videos, /@Example/about)
    const handleMatch = pathname.match(/@([a-zA-Z0-9_\-.]+)/);
    if (handleMatch && handleMatch[1]) {
      const rawHandle = handleMatch[1].toLowerCase().split(/[/?#]/)[0];
      const canonicalHandle = `@${rawHandle}`;
      return {
        isValid: true,
        rawUrl: rawInput,
        normalizedUrl: `https://www.youtube.com/${canonicalHandle}`,
        canonicalId: canonicalHandle,
        type: 'handle',
        channelHandle: canonicalHandle,
      };
    }

    // E. Channel ID: /channel/UC...
    const ucMatch = pathname.match(/channel\/(UC[a-zA-Z0-9_-]{22})/i);
    if (ucMatch && ucMatch[1]) {
      const channelId = ucMatch[1];
      return {
        isValid: true,
        rawUrl: rawInput,
        normalizedUrl: `https://www.youtube.com/channel/${channelId}`,
        canonicalId: channelId,
        type: 'channel_id',
        channelId,
      };
    }

    // F. /c/CustomName or /user/UserName
    const customMatch = pathname.match(/\/(?:c|user)\/([a-zA-Z0-9_\-.]+)/i);
    if (customMatch && customMatch[1]) {
      const customName = customMatch[1].toLowerCase();
      return {
        isValid: true,
        rawUrl: rawInput,
        normalizedUrl: `https://www.youtube.com/c/${customName}`,
        canonicalId: `c_${customName}`,
        type: 'custom_url',
      };
    }

    // Fallback YouTube generic
    const cleanPath = pathname.replace(/\/+$/, '');
    if (cleanPath.length > 1) {
      return {
        isValid: true,
        rawUrl: rawInput,
        normalizedUrl: `https://www.youtube.com${cleanPath}`,
        canonicalId: `yt_${cleanPath.toLowerCase()}`,
        type: 'other',
      };
    }

    return {
      isValid: false,
      rawUrl: rawInput,
      normalizedUrl: clean,
      canonicalId: '',
      type: 'other',
      invalidReason: 'Malformed YouTube URL: Unrecognized path structure',
    };
  } catch {
    return {
      isValid: false,
      rawUrl: rawInput,
      normalizedUrl: clean,
      canonicalId: clean.toLowerCase(),
      type: 'other',
      invalidReason: 'Malformed URL: Failed URL constructor parsing',
    };
  }
}

// Simple fast content hash for detecting duplicate datasets
export function generateContentHash(content: string): string {
  if (!content) return 'empty_hash';
  let hash = 5381;
  const str = content.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
    hash = hash & hash; // Convert to 32bit integer
  }
  return `hash_${Math.abs(hash).toString(16)}_${content.length}`;
}

// ---------------------------------------------------------------------------
// 2. Parse Raw Pasted URLs (Requirement 1 & 14)
// ---------------------------------------------------------------------------
export function parseRawPastedUrls(text: string, datasetId: string): {
  headers: string[];
  rows: string[][];
  records: CsvDatasetUrlRecord[];
} {
  const lines = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  const headers = ['URL', 'Canonical ID', 'Type', 'Status'];
  const rows: string[][] = [];
  const records: CsvDatasetUrlRecord[] = [];

  const seenCanonicalIds = new Set<string>();
  const seenCanonicalFirstRow = new Map<string, number>();

  lines.forEach((line, idx) => {
    const rowNumber = idx + 1; // Strictly sequential 1-based index
    const parts = line.split(/[,\t\s]+/);
    const candidate = parts.find((p) => p.includes('youtube.com') || p.includes('youtu.be') || p.startsWith('http') || p.startsWith('@')) || line;

    const extracted = extractUrlFromCell(candidate);
    const norm = normalizeYouTubeUrl(extracted);

    let status: CsvUrlStatus = 'PENDING';
    let isDup = false;
    let dupRow: number | undefined;
    let invReason: string | undefined;

    if (!norm.isValid) {
      status = 'INVALID';
      invReason = norm.invalidReason || 'Invalid URL';
    } else {
      const canonicalKey = norm.canonicalId || norm.normalizedUrl;
      if (seenCanonicalIds.has(canonicalKey)) {
        isDup = true;
        dupRow = seenCanonicalFirstRow.get(canonicalKey);
        invReason = `Duplicate URL: Matches Row #${dupRow}`;
      } else {
        seenCanonicalIds.add(canonicalKey);
        seenCanonicalFirstRow.set(canonicalKey, rowNumber);
      }
    }

    const rowId = `url_${datasetId}_row_${rowNumber}`;
    records.push({
      id: rowId,
      datasetId,
      rowNumber,
      sourceRowIndex: rowNumber,
      rawUrl: candidate,
      normalizedUrl: norm.normalizedUrl || candidate,
      canonicalId: norm.canonicalId || undefined,
      status,
      openedAt: null,
      failedReason: norm.isValid ? null : invReason,
      isValidUrl: norm.isValid,
      isDuplicate: isDup,
      duplicateOfRow: dupRow,
      invalidReason: invReason,
      subscriberCount: null,
      subscriberCountVerified: false,
      subscriberCountSource: undefined,
      subscriberStatus: 'UNKNOWN',
      rejectionReason: isDup ? `Duplicate URL: Matches Row #${dupRow}` : 'SUBSCRIBER COUNT UNKNOWN: Live verification needed',
      channelName: norm.channelHandle || (norm.type === 'video' ? `Video (${norm.videoId})` : `Row #${rowNumber}`),
      rawFields: [candidate, norm.canonicalId || '', norm.type, status],
    });

    rows.push([candidate, norm.canonicalId || '', norm.type, status]);
  });

  return { headers, rows, records };
}

// ---------------------------------------------------------------------------
// 3. Extract Structured Dataset URL Records with Normalization & Strict Serial Order
// ---------------------------------------------------------------------------
export function extractDatasetUrlRecords(
  headers: string[],
  rows: string[][],
  urlColIndex: number,
  datasetId: string
): CsvDatasetUrlRecord[] {
  const records: CsvDatasetUrlRecord[] = [];
  const seenCanonical = new Set<string>();
  const seenCanonicalFirstRow = new Map<string, number>();

  // Helper column detector with comprehensive column alias matching
  let titleCol = -1;
  let channelCol = -1;
  let emailCol = -1;
  let nicheCol = -1;
  let subCol = -1;

  headers.forEach((h, idx) => {
    const lower = h.toLowerCase().trim();
    const clean = lower.replace(/[\s_-]+/g, '');
    if (lower.includes('title') || lower.includes('video')) titleCol = idx;
    else if (lower.includes('channel') || lower.includes('creator') || lower.includes('author') || lower.includes('name')) channelCol = idx;
    else if (lower.includes('email') || lower.includes('contact')) emailCol = idx;
    else if (lower.includes('niche') || lower.includes('category')) nicheCol = idx;
    else if (
      clean.includes('subscriber') ||
      clean.includes('subs') ||
      clean.includes('followers') ||
      clean.includes('audience')
    ) {
      subCol = idx;
    }
  });

  rows.forEach((row, rowIdx) => {
    const sourceRowIndex = rowIdx + 2; // Account for header row in original sheet
    const rowNumber = rowIdx + 1; // 1-based sequential lead row index (immutable source spreadsheet order)

    const rawUrlCell = row[urlColIndex] !== undefined ? String(row[urlColIndex]) : '';

    // Check if valid URL or line
    let url = extractUrlFromCell(rawUrlCell);

    if (!url) {
      // Look across all other columns in this row for any YouTube URL, @handle, or web link
      for (let cIdx = 0; cIdx < row.length; cIdx++) {
        if (cIdx === urlColIndex) continue;
        const cellCandidate = extractUrlFromCell(row[cIdx]);
        if (cellCandidate && (cellCandidate.includes('youtube.com') || cellCandidate.includes('youtu.be') || cellCandidate.startsWith('@'))) {
          url = cellCandidate;
          break;
        }
      }
    }

    const title = titleCol >= 0 && row[titleCol] ? String(row[titleCol]).trim() : undefined;
    const channelName = channelCol >= 0 && row[channelCol] ? String(row[channelCol]).trim() : undefined;
    const contactEmail = emailCol >= 0 && row[emailCol] ? String(row[emailCol]).trim() : undefined;
    const niche = nicheCol >= 0 && row[nicheCol] ? String(row[nicheCol]).trim() : undefined;
    const subscribers = subCol >= 0 && row[subCol] ? String(row[subCol]).trim() : undefined;

    // Subscriber Count Parsing & Classification (Part 2: Threshold >= 1000)
    let parsedSubs: number | null = null;
    let subscriberCountVerified = false;
    let subscriberStatus: 'QUALIFIED' | 'BELOW_THRESHOLD' | 'UNKNOWN' = 'UNKNOWN';
    let subscriberRejectionReason: string | undefined = undefined;

    if (subscribers) {
      const parsed = parseSubscriberCount(subscribers);
      if (parsed !== null && !isNaN(parsed)) {
        parsedSubs = parsed;
        subscriberCountVerified = true;
        if (parsed >= 1000) {
          subscriberStatus = 'QUALIFIED';
        } else {
          subscriberStatus = 'BELOW_THRESHOLD';
          subscriberRejectionReason = `REJECTED — BELOW SUBSCRIBER THRESHOLD (${parsed.toLocaleString()} subscribers < 1,000)`;
        }
      } else {
        subscriberStatus = 'UNKNOWN';
        subscriberRejectionReason = 'SUBSCRIBER COUNT UNKNOWN: Non-numeric subscriber value';
      }
    } else {
      subscriberStatus = 'UNKNOWN';
      subscriberRejectionReason = 'SUBSCRIBER COUNT UNKNOWN: No subscriber count column/value';
    }

    const rowId = `url_${datasetId}_row_${rowNumber}`;

    // 1. Missing / Blank URL
    if (!url) {
      records.push({
        id: rowId,
        datasetId,
        rowNumber,
        sourceRowIndex,
        rawUrl: '',
        normalizedUrl: '',
        status: 'INVALID',
        openedAt: null,
        failedReason: 'Missing URL: Empty URL cell in source row',
        isValidUrl: false,
        isDuplicate: false,
        invalidReason: 'Missing URL',
        subscriberCount: parsedSubs,
        subscriberCountVerified,
        subscriberCountSource: parsedSubs !== null ? 'source_spreadsheet' : undefined,
        subscriberStatus,
        rejectionReason: 'Missing URL',
        title,
        channelName: channelName || (title ? title : `Lead Row #${rowNumber}`),
        contactEmail,
        niche,
        subscribers,
        rawFields: row,
      });
      return;
    }

    // 2. Normalize and Validate URL
    const norm = normalizeYouTubeUrl(url);

    if (!norm.isValid) {
      records.push({
        id: rowId,
        datasetId,
        rowNumber,
        sourceRowIndex,
        rawUrl: url,
        normalizedUrl: norm.normalizedUrl || url,
        canonicalId: norm.canonicalId || undefined,
        status: 'INVALID',
        openedAt: null,
        failedReason: norm.invalidReason || 'Invalid URL format',
        isValidUrl: false,
        isDuplicate: false,
        invalidReason: norm.invalidReason || 'Invalid URL',
        subscriberCount: parsedSubs,
        subscriberCountVerified,
        subscriberCountSource: parsedSubs !== null ? 'source_spreadsheet' : undefined,
        subscriberStatus,
        rejectionReason: norm.invalidReason || 'Invalid URL',
        title,
        channelName: channelName || (title ? title : `Lead Row #${rowNumber}`),
        contactEmail,
        niche,
        subscribers,
        rawFields: row,
      });
      return;
    }

    // 3. Valid URL - Check Duplicate (First occurrence survives based on spreadsheet order)
    const canonicalKey = norm.canonicalId || norm.normalizedUrl;
    const isDup = seenCanonical.has(canonicalKey);
    let duplicateOfRow: number | undefined;

    if (isDup) {
      duplicateOfRow = seenCanonicalFirstRow.get(canonicalKey);
    } else {
      seenCanonical.add(canonicalKey);
      seenCanonicalFirstRow.set(canonicalKey, rowNumber);
    }

    const finalRejectionReason = isDup
      ? `Duplicate URL: Matches Row #${duplicateOfRow}`
      : subscriberStatus !== 'QUALIFIED'
      ? subscriberRejectionReason
      : undefined;

    records.push({
      id: rowId,
      datasetId,
      rowNumber,
      sourceRowIndex,
      rawUrl: url,
      normalizedUrl: norm.normalizedUrl,
      canonicalId: norm.canonicalId,
      status: 'PENDING',
      openedAt: null,
      failedReason: null,
      isValidUrl: true,
      isDuplicate: isDup,
      duplicateOfRow,
      invalidReason: isDup ? `Duplicate URL: Matches Row #${duplicateOfRow}` : undefined,
      subscriberCount: parsedSubs,
      subscriberCountVerified,
      subscriberCountSource: parsedSubs !== null ? 'source_spreadsheet' : undefined,
      subscriberStatus,
      rejectionReason: finalRejectionReason,
      title,
      channelName: channelName || (norm.channelHandle ? norm.channelHandle : undefined),
      contactEmail,
      niche,
      subscribers,
      rawFields: row,
    });
  });

  return records;
}

// Simple robust CSV parser handling quoted fields, commas, tabs, and line breaks
export function parseCsvContent(csvText: string): { headers: string[]; rows: string[][] } {
  if (!csvText || !csvText.trim()) {
    return { headers: [], rows: [] };
  }

  // Strip BOM if present
  let text = csvText;
  if (text.charCodeAt(0) === 0xFEFF) {
    text = text.slice(1);
  }

  // Normalize line endings to \n
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Determine delimiter: comma or tab or semicolon from first sample lines
  let delimiter = ',';
  const sampleLines = text.split('\n').filter((l) => l.trim().length > 0).slice(0, 5);
  if (sampleLines.length > 0) {
    const commaCount = sampleLines.reduce((acc, l) => acc + (l.match(/,/g) || []).length, 0);
    const tabCount = sampleLines.reduce((acc, l) => acc + (l.match(/\t/g) || []).length, 0);
    const semiCount = sampleLines.reduce((acc, l) => acc + (l.match(/;/g) || []).length, 0);
    if (tabCount > commaCount && tabCount > semiCount) delimiter = '\t';
    else if (semiCount > commaCount && semiCount > tabCount) delimiter = ';';
  }

  const allRows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentField += '"';
        i++; // skip escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delimiter && !inQuotes) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (char === '\n' && !inQuotes) {
      currentRow.push(currentField.trim());
      currentField = '';
      allRows.push(currentRow);
      currentRow = [];
    } else {
      currentField += char;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    allRows.push(currentRow);
  }

  // Remove completely empty trailing rows produced by a final newline at EOF
  while (allRows.length > 0) {
    const lastRow = allRows[allRows.length - 1];
    const isAllEmpty = lastRow.length === 0 || (lastRow.length === 1 && lastRow[0] === '');
    if (isAllEmpty) {
      allRows.pop();
    } else {
      break;
    }
  }

  if (allRows.length === 0) {
    return { headers: [], rows: [] };
  }

  // Check if first line is a header
  const firstRow = allRows[0];
  const hasUrlInFirstRow = firstRow.some((cell) => {
    const c = cell.toLowerCase();
    return c.includes('youtube.com/') || c.includes('youtu.be/') || c.startsWith('http://') || c.startsWith('https://');
  });

  let headers: string[] = [];
  let rows: string[][] = [];

  if (!hasUrlInFirstRow && allRows.length > 1) {
    headers = firstRow;
    rows = allRows.slice(1);
  } else {
    headers = firstRow.map((_, idx) => `Column ${String.fromCharCode(65 + (idx % 26))}`);
    rows = allRows;
  }

  return { headers, rows };
}

// Automatically detect which column index contains the target video or channel URLs
export function detectUrlColumnIndex(rows: string[][]): number {
  if (rows.length === 0) return 0;

  const colCount = Math.max(...rows.map((r) => r.length));
  const colScores: number[] = new Array(colCount).fill(0);

  rows.forEach((row) => {
    row.forEach((cell, colIdx) => {
      const text = cell.toLowerCase();
      if (text.includes('youtube.com/watch') || text.includes('youtu.be/')) {
        colScores[colIdx] += 10;
      } else if (text.includes('youtube.com/@') || text.includes('youtube.com/channel/')) {
        colScores[colIdx] += 8;
      } else if (text.startsWith('http://') || text.startsWith('https://')) {
        colScores[colIdx] += 5;
      }
    });
  });

  let maxScore = -1;
  let bestCol = 0;
  colScores.forEach((score, idx) => {
    if (score > maxScore) {
      maxScore = score;
      bestCol = idx;
    }
  });

  return bestCol;
}

// Convert parsed CSV rows into structured ImportedCsvRow objects
export function extractImportedRows(
  headers: string[],
  rows: string[][],
  urlColIndex: number
): ImportedCsvRow[] {
  const result: ImportedCsvRow[] = [];

  // Try to find helper column indices for title, channel, email, niche, subscribers
  let titleCol = -1;
  let channelCol = -1;
  let emailCol = -1;
  let nicheCol = -1;
  let subCol = -1;

  headers.forEach((h, idx) => {
    const lower = h.toLowerCase();
    if (lower.includes('title')) titleCol = idx;
    else if (lower.includes('channel') || lower.includes('creator') || lower.includes('author')) channelCol = idx;
    else if (lower.includes('email') || lower.includes('contact')) emailCol = idx;
    else if (lower.includes('niche') || lower.includes('category')) nicheCol = idx;
    else if (lower.includes('subscriber') || lower.includes('subs')) subCol = idx;
  });

  rows.forEach((row, rowIdx) => {
    const rawUrl = row[urlColIndex] || '';

    // Check if valid URL or line
    let url = rawUrl.trim();
    if (!url) {
      // Find any URL in any field of this row if target column cell is empty
      const foundInRow = row.find((cell) => cell.includes('http://') || cell.includes('https://') || cell.includes('youtube.com'));
      if (foundInRow) url = foundInRow.trim();
    }

    if (!url) return; // Skip rows without valid URL

    // Ensure http prefix if it's a youtube link
    if (url.startsWith('youtube.com') || url.startsWith('www.youtube.com') || url.startsWith('youtu.be')) {
      url = `https://${url}`;
    }

    const title = titleCol >= 0 && row[titleCol] ? row[titleCol] : undefined;
    const channelName = channelCol >= 0 && row[channelCol] ? row[channelCol] : undefined;
    const contactEmail = emailCol >= 0 && row[emailCol] ? row[emailCol] : undefined;
    const niche = nicheCol >= 0 && row[nicheCol] ? row[nicheCol] : undefined;
    const subscribers = subCol >= 0 && row[subCol] ? row[subCol] : undefined;

    result.push({
      id: `csv_row_${rowIdx + 1}_${Math.random().toString(36).substring(2, 6)}`,
      rowNumber: rowIdx + 1,
      url,
      title,
      channelName,
      contactEmail,
      niche,
      subscribers,
      rawFields: row,
    });
  });

  return result;
}
