import { CsvDatasetUrlRecord, CsvUrlStatus } from '../types';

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
}

export function normalizeYouTubeUrl(rawInput: string): NormalizedYouTubeUrl {
  if (!rawInput || typeof rawInput !== 'string') {
    return {
      isValid: false,
      rawUrl: '',
      normalizedUrl: '',
      canonicalId: '',
      type: 'other',
    };
  }

  let clean = rawInput.trim();
  if (!clean) {
    return {
      isValid: false,
      rawUrl: rawInput,
      normalizedUrl: '',
      canonicalId: '',
      type: 'other',
    };
  }

  // Prepend https:// if protocol missing
  if (!/^https?:\/\//i.test(clean)) {
    clean = `https://${clean}`;
  }

  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    // Is it a YouTube domain?
    const isYouTube = host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be';

    if (!isYouTube) {
      // General web URL
      const normalized = parsed.origin + parsed.pathname.replace(/\/+$/, '') + (parsed.search ? parsed.search : '');
      return {
        isValid: true,
        rawUrl: rawInput,
        normalizedUrl: normalized,
        canonicalId: normalized.toLowerCase(),
        type: 'other',
      };
    }

    const pathname = parsed.pathname;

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
    return {
      isValid: true,
      rawUrl: rawInput,
      normalizedUrl: `https://www.youtube.com${cleanPath}`,
      canonicalId: `yt_${cleanPath.toLowerCase()}`,
      type: 'other',
    };
  } catch {
    // If URL constructor fails, simple string cleanup
    let fallback = clean.replace(/\/+$/, '');
    return {
      isValid: fallback.includes('youtube.com') || fallback.includes('youtu.be') || fallback.startsWith('http'),
      rawUrl: rawInput,
      normalizedUrl: fallback,
      canonicalId: fallback.toLowerCase(),
      type: 'other',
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
  const headers = ['URL', 'Canonical ID', 'Type'];
  const rows: string[][] = [];
  const records: CsvDatasetUrlRecord[] = [];

  const seenCanonicalIds = new Set<string>();

  lines.forEach((line) => {
    // Check if line has commas/tabs, if so take first item that looks like a URL or line itself
    const parts = line.split(/[,\t\s]+/);
    const candidate = parts.find((p) => p.includes('youtube.com') || p.includes('youtu.be') || p.startsWith('http')) || line;
    
    const norm = normalizeYouTubeUrl(candidate);
    if (!norm.isValid) return;

    // Duplicate URL within same paste prevention
    if (seenCanonicalIds.has(norm.canonicalId)) return;
    seenCanonicalIds.add(norm.canonicalId);

    const rowNumber = records.length + 1;
    const rowId = `url_${datasetId}_${rowNumber}_${Math.random().toString(36).substring(2, 6)}`;

    let title: string | undefined;
    let channelName: string | undefined;

    if (norm.type === 'handle' && norm.channelHandle) {
      channelName = norm.channelHandle;
    } else if (norm.type === 'video') {
      title = `YouTube Video (${norm.videoId})`;
    }

    records.push({
      id: rowId,
      datasetId,
      rowNumber,
      rawUrl: candidate,
      normalizedUrl: norm.normalizedUrl,
      canonicalId: norm.canonicalId,
      status: 'PENDING',
      openedAt: null,
      failedReason: null,
      title,
      channelName,
      rawFields: [candidate, norm.canonicalId, norm.type],
    });

    rows.push([candidate, norm.canonicalId, norm.type]);
  });

  return { headers, rows, records };
}

// ---------------------------------------------------------------------------
// 3. Extract Structured Dataset URL Records with Normalization
// ---------------------------------------------------------------------------
export function extractDatasetUrlRecords(
  headers: string[],
  rows: string[][],
  urlColIndex: number,
  datasetId: string
): CsvDatasetUrlRecord[] {
  const records: CsvDatasetUrlRecord[] = [];
  const seenCanonical = new Set<string>();

  // Helper column detector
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
      const foundInRow = row.find((cell) => cell.includes('http://') || cell.includes('https://') || cell.includes('youtube.com') || cell.includes('youtu.be'));
      if (foundInRow) url = foundInRow.trim();
    }

    if (!url) return; // Skip rows without any URL

    const norm = normalizeYouTubeUrl(url);

    // Duplicate canonical protection across import
    if (norm.canonicalId && seenCanonical.has(norm.canonicalId)) {
      return; // Skip duplicate canonical resource
    }
    if (norm.canonicalId) seenCanonical.add(norm.canonicalId);

    const title = titleCol >= 0 && row[titleCol] ? row[titleCol].trim() : undefined;
    const channelName = channelCol >= 0 && row[channelCol] ? row[channelCol].trim() : undefined;
    const contactEmail = emailCol >= 0 && row[emailCol] ? row[emailCol].trim() : undefined;
    const niche = nicheCol >= 0 && row[nicheCol] ? row[nicheCol].trim() : undefined;
    const subscribers = subCol >= 0 && row[subCol] ? row[subCol].trim() : undefined;

    records.push({
      id: `url_${datasetId}_${records.length + 1}_${Math.random().toString(36).substring(2, 6)}`,
      datasetId,
      rowNumber: records.length + 1,
      rawUrl: url,
      normalizedUrl: norm.normalizedUrl || url,
      canonicalId: norm.canonicalId,
      status: 'PENDING',
      openedAt: null,
      failedReason: null,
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
  const lines: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        cur += '"';
        i++; // skip escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++; // handle \r\n
      }
      lines.push(cur);
      cur = '';
    } else {
      cur += char;
    }
  }
  if (cur.length > 0) {
    lines.push(cur);
  }

  // Filter out empty lines
  const nonEmpties = lines.filter((l) => l.trim().length > 0);
  if (nonEmpties.length === 0) {
    return { headers: [], rows: [] };
  }

  // Determine delimiter: comma or tab or semicolon
  const sampleLine = nonEmpties[0];
  let delimiter = ',';
  if (sampleLine.includes('\t')) {
    delimiter = '\t';
  } else if (!sampleLine.includes(',') && sampleLine.includes(';')) {
    delimiter = ';';
  }

  const parseLine = (line: string): string[] => {
    const fields: string[] = [];
    let field = '';
    let inside = false;

    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      const nc = line[i + 1];

      if (c === '"') {
        if (inside && nc === '"') {
          field += '"';
          i++;
        } else {
          inside = !inside;
        }
      } else if (c === delimiter && !inside) {
        fields.push(field.trim());
        field = '';
      } else {
        field += c;
      }
    }
    fields.push(field.trim());
    return fields;
  };

  const parsedLines = nonEmpties.map(parseLine);
  if (parsedLines.length === 0) return { headers: [], rows: [] };

  // Check if first line is a header
  const firstLine = parsedLines[0];
  const hasUrlInFirstLine = firstLine.some((f) => f.includes('http://') || f.includes('https://') || f.includes('youtube.com') || f.includes('youtu.be'));

  let headers: string[] = [];
  let rows: string[][] = [];

  if (!hasUrlInFirstLine) {
    headers = firstLine;
    rows = parsedLines.slice(1);
  } else {
    headers = firstLine.map((_, idx) => `Column ${String.fromCharCode(65 + (idx % 26))}`);
    rows = parsedLines;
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
