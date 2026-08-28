import { YouTubeVideo } from '../types';

function escapeCsvField(field: string | number | boolean | undefined | null): string {
  if (field === undefined || field === null) return '""';
  const str = String(field);
  // If field contains comma, double quote, or newline, enclose in double quotes and escape quotes
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return `"${str}"`;
}

function escapeTsvField(field: string | number | boolean | undefined | null): string {
  if (field === undefined || field === null) return '';
  const str = String(field);
  // Remove tabs and newlines for clean Google Sheets direct clipboard pasting
  return str.replace(/\t/g, ' ').replace(/[\r\n]+/g, ' ');
}

export function generateCsvString(videos: YouTubeVideo[]): string {
  // Column A: Channel Link, Column B: Channel Name, Column C: Contact Email, Column D: Niche, Column E: Subscribers, etc.
  const headers = [
    'Channel Link (Col A)',
    'Channel Name (Col B)',
    'Contact Email (Col C)',
    'Niche (Col D)',
    'Subscribers (Col E)',
    'Video Title (Col F)',
    'Video URL (Col G)',
    'View Count (Col H)',
    'View Category Tier (Col I)',
    'Published Date (Col J)',
    'Relative Date (Col K)',
    'Format / Live (Col L)',
    'Duration (Col M)',
    'Video ID (Col N)',
    'Thumbnail URL (Col O)',
  ];

  const rows = videos.map((v) => {
    const channelLink = v.channelUrl || `https://www.youtube.com/results?search_query=${encodeURIComponent(v.channelName)}`;
    return [
      escapeCsvField(channelLink),
      escapeCsvField(v.channelName),
      escapeCsvField(v.contactEmail || ''),
      escapeCsvField(v.niche || 'General'),
      escapeCsvField(v.subscribers || ''),
      escapeCsvField(v.title),
      escapeCsvField(v.url),
      escapeCsvField(v.viewCount),
      escapeCsvField(v.categoryTier ? v.categoryTier.toUpperCase() : 'MID'),
      escapeCsvField(v.publishedDate),
      escapeCsvField(v.relativeDate),
      escapeCsvField(v.isLiveStream ? 'Live Stream' : 'Standard Video'),
      escapeCsvField(v.duration || '10:00'),
      escapeCsvField(v.id),
      escapeCsvField(v.thumbnailUrl),
    ];
  });

  return [headers.map((h) => `"${h}"`).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}

export function generateTsvString(videos: YouTubeVideo[]): string {
  // Tab-Separated Values for instant copy-pasting directly into Google Sheets
  const headers = [
    'Channel Link',
    'Channel Name',
    'Contact Email',
    'Niche',
    'Subscribers',
    'Video Title',
    'Video URL',
    'View Count',
    'View Category Tier',
    'Published Date',
    'Relative Date',
    'Format',
    'Duration',
    'Video ID',
    'Thumbnail URL',
  ];

  const rows = videos.map((v) => {
    const channelLink = v.channelUrl || `https://www.youtube.com/results?search_query=${encodeURIComponent(v.channelName)}`;
    return [
      escapeTsvField(channelLink),
      escapeTsvField(v.channelName),
      escapeTsvField(v.contactEmail || ''),
      escapeTsvField(v.niche || 'General'),
      escapeTsvField(v.subscribers || ''),
      escapeTsvField(v.title),
      escapeTsvField(v.url),
      escapeTsvField(v.viewCount),
      escapeTsvField(v.categoryTier ? v.categoryTier.toUpperCase() : 'MID'),
      escapeTsvField(v.publishedDate),
      escapeTsvField(v.relativeDate),
      escapeTsvField(v.isLiveStream ? 'Live Stream' : 'Standard Video'),
      escapeTsvField(v.duration || '10:00'),
      escapeTsvField(v.id),
      escapeTsvField(v.thumbnailUrl),
    ];
  });

  return [headers.join('\t'), ...rows.map((r) => r.join('\t'))].join('\n');
}

export function downloadCsvFile(videos: YouTubeVideo[], filename = 'google_sheets_youtube_export.csv') {
  const csvContent = generateCsvString(videos);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function generateMarkdownLinks(videos: YouTubeVideo[]): string {
  return videos
    .map(
      (v) =>
        `- **Channel:** [${v.channelName}](${v.channelUrl || v.url}) | **Video:** [${v.title}](${v.url}) (${v.formattedViews} | ${v.relativeDate})`
    )
    .join('\n');
}

