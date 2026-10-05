/**
 * Test Suite: SQLite Leads Database Verification
 * ===============================================
 * Validates all requirements specified by the user:
 * 1. Database folder creation and table initialization
 * 2. Creators table columns and UNIQUE(channel_id) constraint
 * 3. Strong deduplication: ONE record per channel_id, no duplicates
 * 4. Email protection: never overwrites valid email with null/unverified
 * 5. Dates: first_discovered_at is immutable, last_seen_at & last_updated_at behavior
 * 6. Historical tracking: creator_history snapshots across rescrapes
 * 7. Non-fabrication: unknown fields remain NULL/UNKNOWN
 */

import fs from 'fs';
import path from 'path';
import {
  getDatabase,
  upsertCreator,
  getCreator,
  getCreatorHistory,
  getStats,
  closeDatabase,
  resolveDatabasePath,
} from './src/services/sqlite_leads_db.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`✅ [PASS] ${testName}`);
    passed++;
  } else {
    console.error(`❌ [FAIL] ${testName}${detail ? ` - ${detail}` : ''}`);
    failed++;
  }
}

function runSuite() {
  console.log('\n--- Test Suite: SQLite Leads Database ---');

  // Use a dedicated test db path
  const testDbDir = path.join(process.cwd(), 'data', 'test_sqlite');
  if (fs.existsSync(testDbDir)) {
    fs.rmSync(testDbDir, { recursive: true, force: true });
  }
  const testDbPath = path.join(testDbDir, 'test_youtube_leads.db');

  // Test 1: Directory auto-creation and path resolution
  const resolved = resolveDatabasePath(testDbPath);
  assert(fs.existsSync(testDbDir), 'Parent directory auto-created if missing');
  assert(resolved === testDbPath, 'Database path resolved correctly');

  // Initialize DB
  const db = getDatabase(testDbPath);
  assert(db !== null, 'SQLite database initialized successfully');

  // Test 2: Table schema and unique index
  const creatorsTableInfo = db.prepare("PRAGMA table_info('creators')").all();
  const columnNames = creatorsTableInfo.map((c: any) => c.name);
  const requiredColumns = [
    'id', 'channel_id', 'channel_url', 'channel_name', 'handle',
    'subscriber_count', 'subscriber_status',
    'country', 'country_status',
    'business_email', 'email_status',
    'video_id', 'video_url', 'video_title',
    'view_count', 'view_status',
    'qualified',
    'first_discovered_at', 'last_seen_at', 'last_updated_at',
  ];

  const allColumnsPresent = requiredColumns.every((col) => columnNames.includes(col));
  assert(allColumnsPresent, 'creators table contains all required columns');

  const historyTableInfo = db.prepare("PRAGMA table_info('creator_history')").all();
  const historyColNames = historyTableInfo.map((c: any) => c.name);
  const requiredHistoryCols = ['id', 'channel_id', 'subscriber_count', 'view_count', 'business_email', 'country', 'qualified', 'observed_at'];
  assert(requiredHistoryCols.every((col) => historyColNames.includes(col)), 'creator_history table contains all required columns');

  // Test 3: Insert new creator
  const t0 = '2026-09-04T12:00:00Z';
  const insertRes = upsertCreator({
    channel_id: 'UC1234567890',
    channel_url: 'https://youtube.com/@creativevlog',
    channel_name: 'Creative Vlog',
    handle: '@creativevlog',
    subscriber_count: 12500,
    subscriberCountVerified: true,
    country: 'United States',
    countryVerified: true,
    business_email: 'hello@example.com',
    emailVerified: true,
    video_id: 'vid_001',
    video_url: 'https://youtube.com/watch?v=vid_001',
    video_title: 'My First Video',
    view_count: 45000,
    viewCountVerified: true,
    qualified: 1,
  }, t0);

  assert(insertRes.action === 'INSERT', 'First encounter triggers INSERT');
  const record1 = getCreator('UC1234567890');
  assert(record1 !== null, 'Creator record retrieved by channel_id');
  assert(record1?.subscriber_count === 12500, 'Subscriber count stored accurately');
  assert(record1?.business_email === 'hello@example.com', 'Business email stored accurately');
  assert(record1?.first_discovered_at === t0, 'first_discovered_at recorded');
  assert(record1?.last_seen_at === t0, 'last_seen_at recorded');
  assert(record1?.last_updated_at === t0, 'last_updated_at recorded');

  // Test 4: Strong Deduplication - Scrape again with same channel_id
  // Existing email: hello@example.com
  // New scrape: NULL email, updated subscribers (13,100)
  const t1 = '2026-09-10T14:30:00Z';
  const updateRes = upsertCreator({
    channel_id: 'UC1234567890',
    channel_name: 'Creative Vlog Updated',
    subscriber_count: 13100,
    subscriberCountVerified: true,
    business_email: null, // Scrape has NO email
    emailVerified: false,
    view_count: 52000,
    viewCountVerified: true,
  }, t1);

  assert(updateRes.action === 'UPDATE', 'Second encounter triggers UPDATE, not duplicate record');

  // Check total creators count in DB
  const statsAfterUpdate = getStats();
  assert(statsAfterUpdate.totalCreators === 1, 'Deduplication guarantees ONE record only for channel_id');

  const record2 = getCreator('UC1234567890');
  // Test 5: Email Protection: hello@example.com must NOT be overwritten by NULL
  assert(record2?.business_email === 'hello@example.com', 'EMAIL PROTECTION: Existing email preserved when new scrape has NULL');
  assert(record2?.email_status === 'VERIFIED', 'EMAIL PROTECTION: Email status preserved as VERIFIED');

  // Test 6: Dates Behavior
  assert(record2?.first_discovered_at === t0, 'DATES: first_discovered_at is NEVER changed');
  assert(record2?.last_seen_at === t1, 'DATES: last_seen_at updated to recent encounter');
  assert(record2?.last_updated_at === t1, 'DATES: last_updated_at updated when verified metrics change');
  assert(record2?.subscriber_count === 13100, 'Subscriber count updated to latest observation');

  // Test 7: Historical Tracking
  // Scrape a third time on 2026-09-20 with 15,400 subscribers
  const t2 = '2026-09-20T09:15:00Z';
  upsertCreator({
    channel_id: 'UC1234567890',
    subscriber_count: 15400,
    subscriberCountVerified: true,
    view_count: 65000,
    viewCountVerified: true,
  }, t2);

  const history = getCreatorHistory('UC1234567890');
  assert(history.length === 3, 'creator_history has recorded all 3 chronological snapshots');
  assert(history[0].subscriber_count === 12500 && history[0].observed_at === t0, 'Snapshot 1: 2026-09-04 -> 12,500 subs');
  assert(history[1].subscriber_count === 13100 && history[1].observed_at === t1, 'Snapshot 2: 2026-09-10 -> 13,100 subs');
  assert(history[2].subscriber_count === 15400 && history[2].observed_at === t2, 'Snapshot 3: 2026-09-20 -> 15,400 subs');

  // Check main table latest state
  const record3 = getCreator('UC1234567890');
  assert(record3?.subscriber_count === 15400, 'Main creators table holds the latest state');
  assert(record3?.first_discovered_at === t0, 'first_discovered_at remains original discovery timestamp');

  // Test 8: Non-Fabrication of Unknown Data
  const t3 = '2026-09-21T10:00:00Z';
  upsertCreator({
    channel_id: 'UC_UNKNOWN_TEST',
    channel_url: 'https://youtube.com/@unknowncreator',
    channel_name: 'Unknown Creator',
    subscriber_count: null,
    country: null,
    business_email: null,
    view_count: null,
  }, t3);

  const recordUnknown = getCreator('UC_UNKNOWN_TEST');
  assert(recordUnknown !== null, 'Created unknown channel record');
  assert(recordUnknown?.subscriber_count === null, 'Unknown subscriber count remains NULL');
  assert(recordUnknown?.country === 'Unknown' || recordUnknown?.country === null, 'Unknown country remains Unknown/NULL');
  assert(recordUnknown?.business_email === null, 'Unknown email remains NULL (no fake email)');

  // Clean up
  closeDatabase();
  if (fs.existsSync(testDbDir)) {
    fs.rmSync(testDbDir, { recursive: true, force: true });
  }

  console.log(`\n========================================`);
  console.log(`SQLITE TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log(`========================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runSuite();
