import { YouTubeVideo } from '../types';

export interface CreateSheetResult {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  rowsExported: number;
}

export async function createGoogleSheetWithVideos(
  accessToken: string,
  videos: YouTubeVideo[],
  sheetTitleName?: string
): Promise<CreateSheetResult> {
  const title = sheetTitleName || `YouTube Scraper Export - ${new Date().toISOString().split('T')[0]}`;

  // 1. Prepare raw values matrix
  // Column A: Channel Link, B: Channel Name, C: Contact Email, D: Niche, E: Subscribers, etc.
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
    'Format / Live',
    'Duration',
    'Video ID',
    'Thumbnail URL',
  ];

  const valueRows = videos.map((v) => {
    const channelUrl = v.channelUrl || `https://www.youtube.com/results?search_query=${encodeURIComponent(v.channelName)}`;
    return [
      channelUrl,
      v.channelName,
      v.contactEmail || '',
      v.niche || 'General',
      v.subscribers || '',
      v.title,
      v.url,
      v.viewCount,
      v.categoryTier ? v.categoryTier.toUpperCase() : 'MID',
      v.publishedDate,
      v.relativeDate,
      v.isLiveStream ? 'Live Stream' : 'Standard Video',
      v.duration || '10:00',
      v.id,
      v.thumbnailUrl,
    ];
  });

  const valuesData = [headers, ...valueRows];

  // 2. Create Spreadsheet via Google Sheets REST API v4
  const createResponse = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title,
      },
      sheets: [
        {
          properties: {
            title: 'YouTube Export',
            gridProperties: {
              frozenRowCount: 1,
            },
          },
        },
      ],
    }),
  });

  if (!createResponse.ok) {
    const errorData = await createResponse.json().catch(() => ({}));
    throw new Error(
      errorData.error?.message || `Failed to create Google Sheet (${createResponse.status})`
    );
  }

  const sheetData = await createResponse.json();
  const spreadsheetId = sheetData.spreadsheetId;
  const spreadsheetUrl = sheetData.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}`;

  // 3. Populate Data using spreadsheets.values.update
  const updateValuesResponse = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/'YouTube Export'!A1?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        values: valuesData,
      }),
    }
  );

  if (!updateValuesResponse.ok) {
    const errText = await updateValuesResponse.text();
    console.error('Error writing values to Google Sheet:', errText);
  }

  // 4. Batch update formatting for clean UI (Header background, text styling)
  const firstSheetId = sheetData.sheets?.[0]?.properties?.sheetId || 0;
  try {
    await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          // Format Header Row (Dark background, white bold text)
          {
            repeatCell: {
              range: {
                sheetId: firstSheetId,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: headers.length,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.08, green: 0.08, blue: 0.08 },
                  textFormat: {
                    foregroundColor: { red: 0.82, green: 1.0, blue: 0.0 }, // Neon Lime accent
                    bold: true,
                    fontSize: 10,
                  },
                  horizontalAlignment: 'LEFT',
                },
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment)',
            },
          },
          // Auto-resize columns
          {
            autoResizeDimensions: {
              dimensions: {
                sheetId: firstSheetId,
                dimension: 'COLUMNS',
                startIndex: 0,
                endIndex: headers.length,
              },
            },
          },
        ],
      }),
    });
  } catch (err) {
    console.warn('Batch formatting non-fatal warning:', err);
  }

  return {
    spreadsheetId,
    spreadsheetUrl,
    title,
    rowsExported: videos.length,
  };
}
