import assert from 'node:assert';
import {
  COMPLETE_CREATOR_EXPORT_HEADERS,
  generateCompleteCreatorsCsv,
  generateCompleteCreatorsTsv,
  mapCreatorToRowValues,
  escapeCsvField,
  escapeTsvField,
} from './src/services/completeDatasetExporter';
import { DiscoveryCreator } from './src/types';

console.log('--- Starting Complete Dataset Export Verification Suite ---');

// 1. Verify all requested fields exist in headers
const REQUIRED_USER_FIELDS = [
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
];

for (const field of REQUIRED_USER_FIELDS) {
  assert(
    COMPLETE_CREATOR_EXPORT_HEADERS.includes(field as any),
    `Missing required header: ${field}`
  );
}
console.log(`✅ [PASS] All ${REQUIRED_USER_FIELDS.length} required fields are present in COMPLETE_CREATOR_EXPORT_HEADERS`);

// 2. Test mock creator with full and partial values
const sampleCreator: DiscoveryCreator = {
  id: 'UC_test_123',
  channelId: 'UC_test_123',
  youtubeChannelId: 'UC_test_123',
  channelName: 'Nomad "World" Explorer, Ltd.',
  handle: '@nomadworld',
  channelUrl: 'https://youtube.com/@nomadworld',
  country: 'Germany',
  countryConfidence: 'High',
  countryVerified: true,
  countrySource: 'about_tab_details',
  language: 'English',
  subscriberCount: 45000,
  subscriberTier: 'Mid-Tier',
  subscriberCountVerified: true,
  subscriberCountSource: 'channel_header_render',
  averageViews: 12500,
  averageViewsVerified: true,
  recentAverageViews: 11000,
  totalViews: 5400000,
  videoCount: 120,
  category: 'Travel & Events',
  publicBusinessEmail: 'contact@nomadworld.de',
  emailVerified: true,
  emailSource: 'about_page',
  emailSourceUrl: 'https://youtube.com/@nomadworld/about',
  opportunityScore: 92,
  isLead: true,
  leadStatus: 'QUALIFIED',
  qualificationStatus: 'APPROVED',
  qualificationReason: 'Exceeds 10k subscribers with verified European country and business email',
  qualificationReasons: ['High subscriber reach', 'Verified German country', 'Direct business email found'],
  recordValidationStatus: 'VALID',
  sampleVideoTitle: 'Solo 4K Hiking across Bavaria',
  sampleVideoUrl: 'https://youtube.com/watch?v=sample123',
  sourceKeyword: 'travel vlog germany',
  keywords: ['travel vlog germany', 'bavaria hiking'],
  firstDiscoveredAt: '2026-03-01T10:00:00.000Z',
  lastCheckedAt: '2026-03-22T08:00:00.000Z',
  lastSeenAt: '2026-03-22T08:00:00.000Z',
  reverifiedAt: '2026-03-22T08:15:00.000Z',
};

const rowValues = mapCreatorToRowValues(sampleCreator);
assert.strictEqual(rowValues.length, COMPLETE_CREATOR_EXPORT_HEADERS.length, 'Row value count must equal header count');
console.log(`✅ [PASS] mapCreatorToRowValues outputs exactly ${rowValues.length} columns matching headers`);

// 3. Test CSV escaping of special characters and commas
const csvOutput = generateCompleteCreatorsCsv([sampleCreator]);
assert(csvOutput.includes('"Nomad ""World"" Explorer, Ltd."'), 'Double quotes in channel name must be escaped');
assert(csvOutput.includes('"contact@nomadworld.de"'), 'Email must be included');
assert(csvOutput.includes('"travel vlog germany; bavaria hiking"'), 'Associated keywords must be formatted cleanly');
console.log('✅ [PASS] CSV escaping correctly handles quotes, commas, and semi-colons');

// 4. Test empty / missing field formatting (e.g. no email, no subscribers)
const emptyCreator: DiscoveryCreator = {
  id: 'UC_empty_456',
  channelId: 'UC_empty_456',
  channelName: 'Silent Channel',
  channelUrl: 'https://youtube.com/@silent',
  country: 'Unknown',
  countryConfidence: 'Low',
  countryVerified: false,
  language: 'English',
  subscriberCount: null,
  subscriberTier: '',
  subscriberCountVerified: false,
  averageViews: null,
  averageViewsVerified: false,
  category: 'General',
  publicBusinessEmail: null,
  emailVerified: false,
  opportunityScore: 50,
  isLead: false,
  leadStatus: 'DISCOVERED',
  firstDiscoveredAt: '2026-03-20T00:00:00.000Z',
  lastCheckedAt: '2026-03-20T00:00:00.000Z',
};

const emptyRow = mapCreatorToRowValues(emptyCreator);
const emailIndex = COMPLETE_CREATOR_EXPORT_HEADERS.indexOf('Business Email');
assert.strictEqual(emptyRow[emailIndex], '', 'Missing email must output empty string, not "Not found"');
const subsIndex = COMPLETE_CREATOR_EXPORT_HEADERS.indexOf('Subscribers');
assert.strictEqual(emptyRow[subsIndex], '', 'Missing subscribers must output empty string, not null/text');
console.log('✅ [PASS] Clean formatting for missing email and subscribers (empty string, not placeholder text)');

// 5. Test TSV generation for clipboard pasting
const tsvOutput = generateCompleteCreatorsTsv([sampleCreator]);
const tsvLines = tsvOutput.split('\n');
assert.strictEqual(tsvLines.length, 2, 'TSV should have 1 header line and 1 data line');
assert(tsvLines[0].includes('\t'), 'TSV header must be tab-delimited');
assert(tsvLines[1].includes('contact@nomadworld.de'), 'TSV row must contain business email');
console.log('✅ [PASS] TSV output properly tab-separated for direct Google Sheets / Excel clipboard paste');

// 6. Test massive dataset simulation (1,153 creators)
console.log('Simulating complete dataset export with 1,153 unique creators...');
const largeDataset: DiscoveryCreator[] = [];
for (let i = 1; i <= 1153; i++) {
  largeDataset.push({
    ...sampleCreator,
    id: `UC_channel_${i}`,
    channelId: `UC_channel_${i}`,
    channelName: `Creator #${i}`,
    publicBusinessEmail: i % 6 === 0 ? `creator${i}@domain.com` : null,
    isLead: i % 4 === 0,
  });
}

const largeCsv = generateCompleteCreatorsCsv(largeDataset);
const lines = largeCsv.split('\r\n');
assert.strictEqual(lines.length, 1154, 'CSV must contain exactly 1 header + 1,153 creator rows = 1,154 lines');
console.log(`✅ [PASS] Successfully generated full CSV for all ${largeDataset.length} unique channels without row loss`);

console.log('======================================================');
console.log('ALL COMPLETE DATASET EXPORT CHECKS PASSED (6/6)');
console.log('======================================================');
